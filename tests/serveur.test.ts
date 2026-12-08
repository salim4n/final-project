import { readFileSync } from "node:fs";
import { parse } from "dotenv";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../config.js";
import { fakeCalls } from "../lib/faux-modele.js";
import { createChatModel, describeModel } from "../lib/model.js";
import { parsePort, startServer } from "../lib/server.js";
import { app } from "../src/index.js";
import { freePort, noStack, run } from "./outils.js";

const fakeTarget = config.llm;
const deepseek = {
  provider: "deepseek" as const,
  model: "deepseek-flash",
  apiKey: "cle-de-test",
  apiKeyEnv: "DEEPSEEK_API_KEY",
  baseURL: "https://api.deepseek.com",
  modelKwargs: { thinking: { type: "disabled" } },
};

beforeEach(() => void (fakeCalls.length = 0));
afterEach(() => void (config.llm = fakeTarget));

describe("8.1 : les routes", () => {
  it("GET / répond sans appeler le modèle", async () => {
    const response = await app.request("/");
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("/invoke");
    expect(fakeCalls).toHaveLength(0);
  });

  it("/ping reste à écrire : c'est l'exercice", async () => {
    expect((await app.request("/ping")).status).toBe(404);
  });

  it("GET /invoke rend du texte simple, même si la réponse contient du HTML", async () => {
    const response = await app.request(`/invoke?q=${encodeURIComponent("<img src=x>")}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/^text\/plain/);
    const text = await response.text();
    expect(text).toContain("[Faux modèle]");
    expect(text).toContain("<img src=x>");
    expect(fakeCalls).toHaveLength(1);
  });

  it.each(["/invoke", "/stream", "/sse"])("%s : q vide ou trop long donne 400, sans appel au modèle", async (route) => {
    for (const q of ["", "%20%20", "a".repeat(2001)]) {
      const response = await app.request(`${route}?q=${q}`);
      expect(response.status).toBe(400);
      expect(await response.text()).toContain("paramètre q");
    }
    expect(fakeCalls).toHaveLength(0);
  });

  it("q absent garde la question par défaut, et 2000 caractères passent", async () => {
    expect(await (await app.request("/invoke")).text()).toContain("napoleon");
    expect((await app.request(`/invoke?q=${"a".repeat(2000)}`)).status).toBe(200);
  });

  it("panne du fournisseur : 502, message simple pour le client, détail au journal", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await app.request("/invoke?q=PANNE");
    expect(response.status).toBe(502);
    expect(await response.text()).not.toMatch(/simulée|\.ts|node_modules/);
    expect(String(log.mock.calls)).toContain("panne simulée");
  });
});

describe("8.1 : le modèle", () => {
  it("envoie à DeepSeek le bon modèle, raisonnement coupé", async () => {
    config.llm = deepseek;
    const requests: { url: string; body: any }[] = [];
    vi.stubGlobal("fetch", async (url: any, init: RequestInit) => {
      requests.push({ url: String(url), body: JSON.parse(String(init.body)) });
      return Response.json({ id: "1", choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] });
    });
    expect(await (await app.request("/invoke?q=a")).text()).toBe("ok");
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe("https://api.deepseek.com/chat/completions");
    expect(requests[0].body).toMatchObject({ model: "deepseek-flash", thinking: { type: "disabled" } });
    expect(requests[0].body.stream).not.toBe(true);
  });

  it("sans clé : 503 et le nom de la variable", async () => {
    config.llm = { ...deepseek, apiKey: "" };
    const response = await app.request("/invoke?q=a");
    expect(response.status).toBe(503);
    expect(await response.text()).toContain("DEEPSEEK_API_KEY");
  });

  it("chaque réponse du faux modèle a son identifiant", async () => {
    const [a, b] = await Promise.all([createChatModel().invoke("a"), createChatModel().invoke("a")]);
    expect(a.id).toBeTruthy();
    expect(a.id).not.toBe(b.id);
  });

  it(".env.exemple : les valeurs d'exemple ne sont pas des clés, le traçage est coupé", async () => {
    const example = parse(readFileSync(".env.exemple"));
    expect(example.LANGSMITH_TRACING).toBe("false");
    for (const provider of ["deepseek", "openai"]) {
      for (const [name, value] of Object.entries({ ...example, LLM_PROVIDER: provider })) vi.stubEnv(name, value);
      vi.resetModules();
      const fresh = await import("../config.js");
      expect(fresh.config.llm).toMatchObject({ provider, apiKey: "" });
    }
    vi.unstubAllEnvs();
  });

  it("LLM_MODEL, LLM_BASE_URL et HOST changent la configuration", async () => {
    const env = { LLM_PROVIDER: "openai", LLM_MODEL: "autre", LLM_BASE_URL: "http://127.0.0.1:1/v1", OPENAI_API_KEY: "k", HOST: "0.0.0.0" };
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    vi.resetModules();
    const fresh = await import("../config.js");
    expect(fresh.config).toMatchObject({ host: "0.0.0.0", llm: { model: "autre", baseURL: "http://127.0.0.1:1/v1", apiKey: "k" } });
    expect(fresh.config.llm.modelKwargs).toBeUndefined(); // thinking ne part que chez DeepSeek
    vi.unstubAllEnvs();
  });

  it("le terminal n'affiche jamais la clé", () => {
    config.llm = deepseek;
    expect(describeModel()).toContain("deepseek-flash");
    expect(describeModel()).not.toContain(deepseek.apiKey);
  });
});

describe("8.1 : le démarrage", () => {
  it("parsePort refuse ce qui n'est pas un port", () => {
    expect(parsePort("3000")).toBe(3000);
    for (const value of ["abc", "0", "-1", "65536", "30.5", "3e3"]) expect(() => parsePort(value)).toThrow("PORT");
  });

  it("pnpm m8:serveur:faux démarre, se présente et répond", async () => {
    const port = await freePort();
    const server = run(["pnpm", "m8:serveur:faux"], { LLM_PROVIDER: "", PORT: String(port) });
    try {
      await server.waitFor("Modèle :");
      expect(server.output()).toContain(`http://127.0.0.1:${port}`);
      expect(server.output()).toContain("faux modèle");
      const response = await fetch(`http://127.0.0.1:${port}/invoke?q=bonjour`);
      expect(await response.text()).toContain("« bonjour »");
    } finally {
      await server.stop();
    }
  });

  it("pnpm m8:serveur sans clé démarre et le dit", async () => {
    const port = await freePort();
    const server = run(["pnpm", "m8:serveur"], { LLM_PROVIDER: "", PORT: String(port) });
    try {
      await server.waitFor("clé absente : mets DEEPSEEK_API_KEY");
      expect((await fetch(`http://127.0.0.1:${port}/`)).status).toBe(200);
      expect((await fetch(`http://127.0.0.1:${port}/invoke?q=a`)).status).toBe(503);
    } finally {
      await server.stop();
    }
  });

  it("port occupé ou invalide : message clair, code 1, pas de pile", async () => {
    const { server, url } = await startServer(app, 0, "127.0.0.1");
    try {
      for (const [port, message] of [[new URL(url).port, "déjà utilisé"], ["abc", "invalide"]]) {
        const command = run(["pnpm", "m8:serveur:faux"], { PORT: port });
        expect(await command.code).toBe(1);
        expect(command.output()).toContain(message);
        expect(command.output()).not.toMatch(noStack);
      }
    } finally {
      server.close();
    }
  });
});
