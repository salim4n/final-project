import { createAgent } from "langchain";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CoachAgent } from "../agent.js";
import { config } from "../config.js";
import { fakeCalls } from "../lib/faux-modele.js";
import { createChatModel } from "../lib/model.js";
import * as nutrition from "../lib/tools/lib.js";
import { toolErrorsMiddleware } from "../lib/tools/tool-errors.js";
import { noStack, run } from "./outils.js";

const COMPLETE = "Calcule : femme, 34 ans, 62 kg, 168 cm";
const fakeTarget = config.llm;

let agent: CoachAgent;
beforeEach(() => {
  fakeCalls.length = 0;
  agent = new CoachAgent(); // une mémoire neuve par test
});
afterEach(() => void (config.llm = fakeTarget));

describe("8.3 : réponse ou approbation", () => {
  it("demande complète : pause, les deux appels sont visibles, aucun outil n'est exécuté", async () => {
    const executed = agent.getTools().map((tool) => vi.spyOn(tool, "func"));
    const result = await agent.invoke(COMPLETE, "a");
    if (result.status !== "approval") throw new Error("pause attendue");
    expect(result.toolCalls).toEqual([
      { id: expect.stringMatching(/^call_/), name: "calculBmi", args: { weightKg: 62, heightCm: 168 } },
      { id: expect.stringMatching(/^call_/), name: "calculMetabolism", args: { gender: "female", age: 34, weight: 62, height: 168 } },
    ]);
    expect(result.toolCalls[0].id).not.toBe(result.toolCalls[1].id);

    const state = await agent.getState("a");
    expect(state.toolCalls).toEqual(result.toolCalls);
    expect(state.messages.map(({ type }) => type)).toEqual(["human", "ai"]);
    for (const func of executed) expect(func).not.toHaveBeenCalled();
    expect(fakeCalls).toHaveLength(1);
  });

  it("demande incomplète : une question en texte, puis la donnée manquante complète le profil du fil", async () => {
    const first = await agent.invoke("Calcule : je suis une femme, 34 ans, 62 kg", "a");
    expect(first).toEqual({ status: "response", text: expect.stringContaining("ta taille") });
    expect((await agent.getState("a")).toolCalls).toEqual([]);
    expect((await agent.invoke("168 cm", "a")).status).toBe("approval");
  });

  it("message pendant une attente : refus 409, état intact, aucun appel au modèle", async () => {
    await agent.invoke(COMPLETE, "a");
    const before = await agent.getState("a");
    await expect(agent.invoke("Alors ?", "a")).rejects.toMatchObject({ name: "Error", status: 409 });
    expect(await agent.getState("a")).toEqual(before);
    expect(fakeCalls).toHaveLength(1);
  });

  it("deux messages envoyés ensemble : un seul passe, les autres fils ne sont pas bloqués", async () => {
    const results = await Promise.allSettled([agent.invoke(COMPLETE, "a"), agent.invoke("Alors ?", "a"), agent.invoke("Alors ?", "b")]);
    expect(results.map(({ status }) => status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
    expect((results[1] as PromiseRejectedResult).reason.status).toBe(409);
    expect((await agent.getState("a")).messages).toHaveLength(2);
  });

  it("une panne du modèle ne bloque pas le fil", async () => {
    await expect(agent.invoke("PANNE", "a")).rejects.toThrow("panne simulée");
    expect((await agent.invoke("Bonjour", "a")).status).toBe("response");
  });
});

describe("8.3 : la mémoire par fil", () => {
  it("chaque fil connaît ses messages, pas ceux de l'autre", async () => {
    await agent.invoke("Je pèse 80 kg", "a");
    expect(await agent.invoke("Que sais-tu de moi ?", "a")).toMatchObject({ text: expect.stringContaining("80 kg") });
    expect(await agent.invoke("Que sais-tu de moi ?", "b")).toMatchObject({ text: expect.stringContaining("rien") });
    expect((await agent.getState("b")).messages).toHaveLength(2);
  });

  it("un fil en attente ne bloque pas un autre fil", async () => {
    await agent.invoke(COMPLETE, "a");
    expect((await agent.invoke("Bonjour", "b")).status).toBe("response");
  });

  it("fil vide refusé, fil inconnu vide", async () => {
    for (const threadId of ["", "  "]) {
      await expect(agent.invoke("Bonjour", threadId)).rejects.toMatchObject({ status: 400 });
    }
    expect(fakeCalls).toHaveLength(0);
    expect(await agent.getState("inconnu")).toEqual({ messages: [], toolCalls: [] });
  });
});

describe("8.3 : les outils et le modèle", () => {
  it("le modèle reçoit la consigne, les outils et leurs bornes", async () => {
    config.llm = { ...fakeTarget, provider: "deepseek", baseURL: "https://api.deepseek.com" };
    let body: any;
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return Response.json({ id: "1", choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] });
    });
    expect(await new CoachAgent().invoke("Bonjour", "a")).toEqual({ status: "response", text: "ok" });
    expect(body.messages.map(({ role }: { role: string }) => role)).toEqual(["system", "user"]);
    expect(body.tools.map((tool: any) => tool.function.name)).toEqual([
      "calculBmi", "calculMetabolism", "calculRepartition", "calculNutrition", "generateDailyMeals", "generateGroceryList",
    ]);
    expect(body.tools[0].function.parameters.properties.heightCm).toMatchObject({ minimum: 120, maximum: 230 });
  });

  it("une entrée hors bornes revient au modèle comme une erreur d'outil, et l'agent continue", async () => {
    // Même agent, sans la pause : l'approbation arrive en 8.4
    const calcul = vi.spyOn(nutrition, "calculMetabolism");
    const free = createAgent({ model: createChatModel(), tools: agent.getTools(), middleware: [toolErrorsMiddleware] });
    const { messages } = await free.invoke({ messages: [{ role: "user", content: "femme, 12 ans, 62 kg, 168 cm" }] });
    expect(messages.map(({ type }) => type)).toEqual(["human", "ai", "tool", "tool", "ai"]);
    expect(messages[2].text).toContain('"category":"normal"');
    expect(messages[3]).toMatchObject({ status: "error", name: "calculMetabolism" });
    expect(messages[3].text).toMatch(/age/);
    expect(messages[3].text).toMatch(/18/);
    expect(messages[3].text).not.toMatch(/node_modules|file:/); // ni pile ni chemin du serveur
    expect(calcul).not.toHaveBeenCalled();
  });

  it("un outil qui plante : message simple pour le modèle, détail au journal", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(agent.getTools()[0], "func").mockRejectedValue(new Error("détail interne"));
    const free = createAgent({ model: createChatModel(), tools: agent.getTools(), middleware: [toolErrorsMiddleware] });
    const { messages } = await free.invoke({ messages: [{ role: "user", content: COMPLETE }] });
    expect(messages[2]).toMatchObject({ status: "error", name: "calculBmi" });
    expect(messages[2].text).not.toContain("interne");
    expect(messages).toHaveLength(5);
    expect(String(log.mock.calls)).toContain("détail interne");
  });

  it("le faux modèle demande les mêmes outils en flux", async () => {
    const model = createChatModel().bindTools(agent.getTools());
    let full;
    for await (const chunk of await model.stream(COMPLETE)) full = full ? full.concat(chunk) : chunk;
    const withoutIds = (calls?: { name: string; args: object }[]) => calls?.map(({ name, args }) => ({ name, args }));
    expect(withoutIds(full?.tool_calls)).toHaveLength(2);
    expect(withoutIds(full?.tool_calls)).toEqual(withoutIds((await model.invoke(COMPLETE)).tool_calls));
  });
});

describe("8.3 : la commande", () => {
  it("importer agent.ts marche sans clé ; créer l'agent nomme la variable", () => {
    config.llm = { ...fakeTarget, provider: "deepseek", apiKey: "", apiKeyEnv: "DEEPSEEK_API_KEY" };
    expect(() => CoachAgent.getInstance()).toThrow("DEEPSEEK_API_KEY");
    config.llm = fakeTarget;
    expect(CoachAgent.getInstance()).toBe(CoachAgent.getInstance());
  });

  it("pnpm m8:agent:faux montre la pause, le refus et l'isolement", async () => {
    const command = run(["pnpm", "m8:agent:faux"], { LLM_PROVIDER: "" });
    expect(await command.code).toBe(0);
    const output = command.output();
    expect(output).toContain("faux modèle");
    expect(output).toContain("[fil-nora] APPROBATION ATTENDUE");
    expect(output).toContain("appels en attente : 2, résultats d'outils : 0");
    expect(output).toContain("[fil-nora] REFUSÉ (409)");
    const karim = output.slice(output.indexOf("--- 5."));
    expect(karim).toContain("80 kg");
    expect(karim).not.toMatch(/62 kg|168 cm|34 ans/);
  });

  it("pnpm m8:agent sans clé : message clair, code 1, pas de pile", async () => {
    const command = run(["pnpm", "m8:agent"], { LLM_PROVIDER: "" });
    expect(await command.code).toBe(1);
    expect(command.output()).toContain("DEEPSEEK_API_KEY");
    expect(command.output()).not.toMatch(noStack);
  });
});
