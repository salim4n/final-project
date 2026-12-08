import { setTimeout as sleep } from "node:timers/promises";
import type { ServerType } from "@hono/node-server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../config.js";
import { fakeCalls } from "../lib/faux-modele.js";
import { startServer } from "../lib/server.js";
import { testPage } from "../lib/test-page.js";
import { app } from "../src/index.js";
import { noStack, run } from "./outils.js";

const fakeTarget = config.llm;
let server: ServerType;
let url: string;

beforeAll(async () => void ({ server, url } = await startServer(app, 0, "127.0.0.1")));
afterAll(() => void server.close());
beforeEach(() => void (fakeCalls.length = 0));
afterEach(() => void (config.llm = fakeTarget));

const get = async (path: string) => (await fetch(url + path)).text();

// Découpe le texte brut de /sse en événements
const parseEvents = (raw: string) =>
  raw.trimEnd().split("\n\n").map((block) => ({
    event: /^event: (.*)$/m.exec(block)?.[1],
    data: [...block.matchAll(/^data: ?(.*)$/gm)].map((match) => match[1]).join("\n"),
  }));

describe("8.2 : /stream et /sse", () => {
  it("les trois routes donnent le même texte", async () => {
    const full = await get("/invoke?q=bonjour");
    expect(await get("/stream?q=bonjour")).toBe(full);
    const events = parseEvents(await get("/sse?q=bonjour"));
    expect(events.at(-1)).toEqual({ event: "done", data: "" });
    const tokens = events.slice(0, -1);
    expect(tokens.every(({ event }) => event === "token")).toBe(true);
    expect(tokens.map(({ data }) => data).join("")).toBe(full); // espaces et retours à la ligne compris
  });

  it("le premier fragment arrive avant que le modèle ait fini", async () => {
    for (const route of ["/stream", "/sse"]) {
      const reader = (await fetch(`${url}${route}?q=a`)).body!.getReader();
      await reader.read();
      const call = fakeCalls.at(-1)!;
      expect(call.sent).toBeLessThan(call.total);
      await reader.cancel();
    }
  });

  it("panne pendant le flux : un error simple, pas de done, un seul appel", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const events = parseEvents(await get("/sse?q=PANNE"));
    expect(events.map(({ event }) => event)).toEqual(["token", "error"]);
    expect(events[1].data).not.toMatch(/simulée|\.ts/);
    expect(fakeCalls).toHaveLength(1);
    expect(await get("/stream?q=PANNE")).toMatch(/\n\[flux interrompu\] .+\n$/);
    expect(String(log.mock.calls)).toContain("panne simulée");
  });

  it("panne avant le flux, clé absente : un error qui nomme la variable", async () => {
    config.llm = { ...fakeTarget, provider: "deepseek", apiKey: "", apiKeyEnv: "DEEPSEEK_API_KEY" };
    const events = parseEvents(await get("/sse?q=a"));
    expect(events.map(({ event }) => event)).toEqual(["error"]);
    expect(events[0].data).toContain("DEEPSEEK_API_KEY");
    expect(await get("/stream?q=a")).toContain("DEEPSEEK_API_KEY");
  });

  it.each(["/invoke", "/stream", "/sse"])("%s : le client part, l'appel au modèle est annulé", async (route) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const client = new AbortController();
    const response = fetch(`${url}${route}?q=a`, { signal: client.signal }).then((r) => r.text());
    response.catch(() => {});
    await vi.waitFor(() => expect(fakeCalls).toHaveLength(1));
    await sleep(200);
    client.abort();
    await vi.waitFor(() => expect(fakeCalls[0].cancelled).toBe(true));
    const { sent, total } = fakeCalls[0];
    await sleep(200);
    expect(fakeCalls[0].sent).toBe(sent);
    expect(sent).toBeLessThan(total);
    expect(log).not.toHaveBeenCalled(); // un départ n'est pas une panne
  });
});

// Exécute le vrai script de la page, avec l'EventSource de Node et trois éléments simulés
function openPage(search = "") {
  const element = () => ({
    textContent: "",
    disabled: false,
    click: () => {},
    addEventListener(_type: string, listener: () => void) { this.click = listener; },
    insertAdjacentText(_position: string, text: string) { this.textContent += text; },
  });
  const elements = { status: element(), restart: element(), output: element() };
  const sources: EventSource[] = [];
  class PageEventSource extends EventSource {
    constructor(path: string) {
      super(url + path);
      sources.push(this);
    }
  }
  const script = /<script>([\s\S]*)<\/script>/.exec(testPage)![1];
  new Function("document", "location", "EventSource", script)(
    { getElementById: (id: keyof typeof elements) => elements[id] }, { search }, PageEventSource,
  );
  return { ...elements, sources };
}

describe("8.2 : la page /test", () => {
  it("est servie en HTML", async () => {
    expect((await app.request("/test")).headers.get("content-type")).toMatch(/^text\/html/);
  });

  it("fin normale : terminé, flux fermé ; le bouton relance un seul appel", async () => {
    const page = openPage("?q=bonjour");
    expect(page.status.textContent).toBe("en cours");
    expect(page.restart.disabled).toBe(true);
    await vi.waitFor(() => expect(page.status.textContent).toBe("terminé"), 10_000);
    expect(page.output.textContent).toContain("« bonjour »");
    expect(page.sources[0].readyState).toBe(EventSource.CLOSED);

    page.restart.click();
    expect(page.output.textContent).toBe("");
    await vi.waitFor(() => expect(page.status.textContent).toBe("terminé"), 10_000);
    expect(fakeCalls).toHaveLength(2);
  });

  it("erreur du serveur puis coupure réseau : interrompu, et aucun nouvel appel", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = openPage("?q=PANNE");
    await vi.waitFor(() => expect(broken.status.textContent).toMatch(/^interrompu : La réponse/), 5000);

    const cut = openPage("?q=bonjour");
    await vi.waitFor(() => expect(cut.output.textContent).not.toBe(""), 5000);
    (server as import("node:http").Server).closeAllConnections();
    await vi.waitFor(() => expect(cut.status.textContent).toBe("interrompu : connexion coupée"), 5000);

    await sleep(4000); // EventSource se reconnecte après 3 secondes s'il reste ouvert
    expect(fakeCalls).toHaveLength(2);
    expect(cut.restart.disabled).toBe(false);
  });
});

describe("8.2 : la commande", () => {
  it("pnpm m8:sse:faux compare les routes, puis montre une panne sans nouvel appel", async () => {
    const command = run(["pnpm", "m8:sse:faux"], { LLM_PROVIDER: "" });
    expect(await command.code).toBe(0);
    const output = command.output();
    expect(output).toContain("Durées simulées");
    const row = (route: string) => new RegExp(`^${route} +(\\d+) ms +(\\d+) ms$`, "m").exec(output)!.slice(1).map(Number);
    for (const route of ["/stream", "/sse"]) expect(row(route)[0]).toBeLessThan(row("/invoke")[0]);
    expect(output).toMatch(/^event: done$/m);
    expect(output).toMatch(/^error : La réponse/m);
    expect(output).toContain("Appels au modèle pour ce flux : 1");
  });

  it("pnpm m8:sse sans clé : message clair, code 1, pas de pile", async () => {
    const command = run(["pnpm", "m8:sse"], { LLM_PROVIDER: "" });
    expect(await command.code).toBe(1);
    expect(command.output()).toContain("DEEPSEEK_API_KEY");
    expect(command.output()).not.toMatch(noStack);
  });
});
