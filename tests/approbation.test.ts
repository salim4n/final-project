import type { Server } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CoachAgent, type Conversation, type ToolCallRequest } from "../agent.js";
import { config } from "../config.js";
import { chatPage } from "../lib/chat-page.js";
import { fakeCalls } from "../lib/faux-modele.js";
import { startServer } from "../lib/server.js";
import { parseEvents } from "../scripts/lire-sse.js";
import { app } from "../src/index.js";
import { noStack, run } from "./outils.js";

const TWO_TOOLS = "femme, 34 ans, 62 kg, 168 cm"; // calculBmi et calculMetabolism ensemble
const TWO_STEPS = `${TWO_TOOLS}, je veux perdre du poids`; // calculMetabolism, puis calculRepartition

let server: Server;
let url: string;
// Les vraies exécutions des outils, dans l'ordre
let executed: { name: string; args: unknown }[] = [];
const fakeTarget = config.llm;

beforeAll(async () => {
  const started = await startServer(app, 0, "127.0.0.1");
  server = started.server as Server;
  url = started.url;
});
afterAll(() => void server.close());
beforeEach(() => {
  fakeCalls.length = 0;
  executed = [];
  for (const tool of CoachAgent.getInstance().getTools()) {
    const original = tool.func as (...args: unknown[]) => Promise<unknown>;
    vi.spyOn(tool, "func").mockImplementation((async (...args: unknown[]) => {
      executed.push({ name: tool.name, args: args[0] });
      return original(...args);
    }) as never);
  }
});
afterEach(() => void (config.llm = fakeTarget));

const names = () => executed.map(({ name }) => name);

async function post(path: string, body: unknown) {
  const response = await fetch(url + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  const text = await response.text();
  const events = response.ok ? parseEvents(text) : [];
  const data = (name: string) => events.find(({ event }) => event === name)?.data;
  return {
    status: response.status,
    text,
    events: events.map(({ event }) => event),
    data,
    threadId: data("thread-id") ?? "",
    pending: JSON.parse(data("needs-approval") ?? "[]") as ToolCallRequest[],
  };
}
const create = (message: string) => post("/stream-agent-sse", { message });
const send = (threadId: string, message: string) => post("/continue-stream-agent-sse", { threadId, message });
const decide = (threadId: string, decisions: object[]) => post("/approve-tools", { threadId, decisions });
const all = (calls: ToolCallRequest[], type: string, reason?: string) => calls.map(({ id }) => ({ id, type, reason }));
const readState = async (threadId: string) => (await (await fetch(`${url}/agent-state?threadId=${threadId}`)).json()) as Conversation;

describe("8.4 : le parcours", () => {
  it("création, pause, approbation, deuxième demande visible, approbation, réponse", async () => {
    const first = await create(TWO_STEPS);
    expect(first.events).toEqual(["thread-id", "needs-approval", "done"]);
    expect(first.data("done")).toBe("approval");
    expect(first.pending.map(({ name }) => name)).toEqual(["calculMetabolism"]);
    expect(executed).toEqual([]);
    expect(await readState(first.threadId)).toMatchObject({ status: "approval", pending: first.pending });

    const second = await decide(first.threadId, all(first.pending, "approve"));
    expect(second.events).toEqual(["thread-id", "needs-approval", "done"]);
    expect(second.pending).toMatchObject([{ name: "calculRepartition", args: { objective: "weightLoss", calories: 1367 } }]);
    expect(names()).toEqual(["calculMetabolism"]);

    const third = await decide(first.threadId, all(second.pending, "approve"));
    expect(third.events).toEqual(["thread-id", "response", "done"]);
    expect(third.data("done")).toBe("response");
    expect(third.threadId).toBe(first.threadId);
    expect(names()).toEqual(["calculMetabolism", "calculRepartition"]);

    const state = await readState(first.threadId);
    expect(state).toMatchObject({ status: "ready", pending: [] });
    expect(state.messages.map(({ role }) => role)).toEqual(["user", "assistant", "tool", "assistant", "tool", "assistant"]);
  });

  it("refus : l'outil n'est pas exécuté, le modèle reçoit la raison et répond", async () => {
    const { threadId, pending } = await create(TWO_STEPS);
    const answer = await decide(threadId, all(pending, "reject", "Pas maintenant"));
    expect(answer.events).toEqual(["thread-id", "response", "done"]);
    expect(answer.data("response")).toContain("Pas maintenant");
    expect(executed).toEqual([]);
    expect((await send(threadId, "Bonjour")).data("done")).toBe("response");
  });

  it.each([
    ["calculBmi", "calculMetabolism"],
    ["calculMetabolism", "calculBmi"],
  ])("lot mixte, dans le désordre : %s approuvé, %s refusé", async (approved, rejected) => {
    const { threadId, pending } = await create(TWO_TOOLS);
    const decisions = pending.map(({ id, name }) => ({ id, type: name === approved ? "approve" : "reject", reason: name }));
    expect((await decide(threadId, decisions.reverse())).data("done")).toBe("response");
    expect(names()).toEqual([approved]);
    const results = (await readState(threadId)).messages.filter(({ role }) => role === "tool").map(({ text }) => text);
    expect(results).toHaveLength(2);
    expect(results.filter((text) => text.includes("refusé"))).toEqual([expect.stringContaining(rejected)]);
  });
});

describe("8.4 : les décisions invalides ne changent rien", () => {
  it("identifiant inconnu, manquant, en double ou en trop", async () => {
    const { threadId, pending } = await create(TWO_TOOLS);
    const [a, b] = all(pending, "approve");
    const before = await readState(threadId);
    expect((await decide(threadId, [a])).status).toBe(409);
    expect((await decide(threadId, [a, { ...b, id: "call_invente" }])).status).toBe(409);
    expect((await decide(threadId, [a, b, { ...b, id: "call_invente" }])).status).toBe(409);
    expect((await decide(threadId, [a, b, { ...b, type: "reject" }])).status).toBe(400);
    expect(await readState(threadId)).toEqual(before);
    expect(executed).toEqual([]);
    expect(fakeCalls).toHaveLength(1);
    expect((await decide(threadId, [a, b])).status).toBe(200);
  });

  it("décision périmée ou répétée : 409, l'outil n'est pas rejoué", async () => {
    const first = await create(TWO_STEPS);
    const old = all(first.pending, "approve");
    const second = await decide(first.threadId, old);
    expect((await decide(first.threadId, old)).status).toBe(409); // une autre demande est en attente
    await decide(first.threadId, all(second.pending, "approve"));
    expect((await decide(first.threadId, old)).status).toBe(409); // plus rien en attente
    expect(names()).toEqual(["calculMetabolism", "calculRepartition"]);
  });

  it("deux approbations simultanées : une seule passe", async () => {
    const { threadId, pending } = await create(TWO_TOOLS);
    const both = await Promise.all([1, 2].map(() => decide(threadId, all(pending, "approve"))));
    expect(both.filter((answer) => answer.events.includes("done"))).toHaveLength(1);
    expect(names().sort()).toEqual(["calculBmi", "calculMetabolism"]);

    const agent = CoachAgent.getInstance();
    const other = await agent.invoke(TWO_TOOLS, "direct");
    const decisions = other.status === "approval" ? other.toolCalls.map(({ id }) => ({ id, type: "approve" as const })) : [];
    const results = await Promise.allSettled([agent.decide("direct", decisions), agent.decide("direct", decisions)]);
    expect(results.map(({ status }) => status)).toEqual(["fulfilled", "rejected"]);
    expect(executed).toHaveLength(4);
  });

  it("message pendant l'attente : 409", async () => {
    const { threadId } = await create(TWO_TOOLS);
    expect((await send(threadId, "Alors ?")).status).toBe(409);
    expect((await readState(threadId)).messages).toHaveLength(2);
  });

  it("fil inconnu : 404 partout, et aucune conversation n'est créée", async () => {
    for (let i = 0; i < 2; i++) {
      expect((await send("inconnu", "Bonjour")).status).toBe(404);
      expect((await decide("inconnu", [{ id: "a", type: "approve" }])).status).toBe(404);
      expect((await fetch(`${url}/agent-state?threadId=inconnu`)).status).toBe(404);
    }
    expect((await fetch(`${url}/agent-state`)).status).toBe(400);
    expect(fakeCalls).toHaveLength(0);
  });

  it.each([
    ["/stream-agent-sse", "pas du json"],
    ["/stream-agent-sse", "[]"],
    ["/stream-agent-sse", {}],
    ["/stream-agent-sse", { message: "  " }],
    ["/stream-agent-sse", { message: "a".repeat(2001) }],
    ["/continue-stream-agent-sse", { message: "a" }],
    ["/approve-tools", { threadId: "a" }],
    ["/approve-tools", { threadId: "a", decisions: [] }],
    ["/approve-tools", { threadId: "a", decisions: [{ id: "a", type: "edit" }] }],
    ["/approve-tools", { threadId: "a", decisions: [{ type: "approve" }] }],
    ["/approve-tools", { threadId: "a", decisions: [{ id: "a", type: "reject", reason: "a".repeat(201) }] }],
  ])("corps invalide %#, %s : 400 et un message en français", async (path, body) => {
    const answer = await post(path, body);
    expect(answer.status).toBe(400);
    expect(answer.text).not.toMatch(/Invalid|expected/);
    expect(fakeCalls).toHaveLength(0);
  });
});

describe("8.4 : pannes et départ du client", () => {
  it("panne du modèle à la création : error dans le flux, la conversation continue", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = await create("PANNE");
    expect(broken.events).toEqual(["thread-id", "error"]);
    expect(broken.text).not.toMatch(/simulée|\.ts/);
    expect((await send(broken.threadId, "Bonjour")).data("done")).toBe("response");
  });

  it("panne pendant la reprise : le résultat de l'outil est gardé, rien n'est rejoué", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { threadId, pending } = await create(TWO_STEPS);
    const metabolism = CoachAgent.getInstance().getTools()[1];
    vi.mocked(metabolism.func).mockImplementationOnce((async () => {
      executed.push({ name: metabolism.name, args: {} });
      return "PANNE"; // le faux modèle casse en lisant ce résultat
    }) as never);
    expect((await decide(threadId, all(pending, "approve"))).events).toEqual(["thread-id", "error"]);

    expect(await readState(threadId)).toMatchObject({ status: "ready", pending: [] });
    expect((await decide(threadId, all(pending, "approve"))).status).toBe(409);
    expect((await send(threadId, "Bonjour")).data("done")).toBe("response");
    expect(names()).toEqual(["calculMetabolism"]);
    expect((await readState(threadId)).messages.map(({ role }) => role)).toEqual(["user", "assistant", "tool", "user", "assistant"]);
  });

  it("client parti : le tour finit, la pause tient, et l'état se relit", async () => {
    const client = new AbortController();
    const response = await fetch(`${url}/stream-agent-sse`, { method: "POST", body: JSON.stringify({ message: TWO_TOOLS }), signal: client.signal });
    const chunk = await response.body!.getReader().read();
    const threadId = parseEvents(new TextDecoder().decode(chunk.value))[0].data;
    expect((await readState(threadId)).status).toBe("running");
    expect((await send(threadId, "Alors ?")).status).toBe(409);
    client.abort();
    await vi.waitFor(async () => expect((await readState(threadId)).status).toBe("approval"), 5000);
    expect(executed).toEqual([]);
    const { pending } = await readState(threadId);
    expect((await decide(threadId, all(pending, "approve"))).data("done")).toBe("response");
  });

  it("sans clé : 503 avant le flux", async () => {
    config.llm = { ...fakeTarget, provider: "deepseek", apiKey: "", apiKeyEnv: "DEEPSEEK_API_KEY" };
    vi.spyOn(CoachAgent, "getInstance").mockImplementation(() => new CoachAgent());
    const answer = await create("Bonjour");
    expect(answer.status).toBe(503);
    expect(answer.text).toContain("DEEPSEEK_API_KEY");
  });
});

// Exécute le vrai script de la page avec des éléments simulés. write() ne reçoit que du texte.
function openPage() {
  const element = () => ({
    textContent: "", value: "", hidden: false, disabled: false,
    listeners: {} as Record<string, (event: object) => void>,
    addEventListener(type: string, listener: (event: object) => void) { this.listeners[type] = listener; },
    append(text: string) { this.textContent += text; },
  });
  const elements = Object.fromEntries(["status", "log", "approval", "calls", "approve", "reject", "form", "message", "send"].map((id) => [id, element()]));
  const requests: string[] = [];
  const script = /<script>([\s\S]*)<\/script>/.exec(chatPage)![1];
  new Function("document", "fetch", script)(
    { getElementById: (id: string) => elements[id] },
    (path: string, init?: RequestInit) => (requests.push(path.split("?")[0]), fetch(url + path, init)),
  );
  const status = (text: string | RegExp) => vi.waitFor(() => expect(elements.status.textContent).toMatch(text), 5000);
  const submit = (message: string) => {
    elements.message.value = message;
    elements.form.listeners.submit({ preventDefault() {} });
  };
  const { log, approval, calls, approve, reject, message } = elements;
  return { log, approval, calls, approve, reject, message, requests, status, submit };
}

describe("8.4 : la page /chat", () => {
  it("est servie en HTML et n'insère que du texte", async () => {
    expect((await app.request("/chat")).headers.get("content-type")).toMatch(/^text\/html/);
    expect(chatPage).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write/);
  });

  it("demande, approbation, deuxième demande, refus", async () => {
    const page = openPage();
    const html = "<img src=x onerror=alert(1)>";
    page.submit(`${html} ${TWO_STEPS}`);
    await page.status("en cours");
    expect([page.approve.disabled, page.message.disabled]).toEqual([true, true]);
    await page.status("approbation attendue");
    expect(page.log.textContent).toContain(html);
    expect(page.calls.textContent).toContain('calculMetabolism {"gender":"female"');
    expect([page.approval.hidden, page.approve.disabled, page.message.disabled]).toEqual([false, false, true]);
    expect(executed).toEqual([]);

    page.approve.listeners.click({});
    expect(page.approve.disabled).toBe(true);
    await vi.waitFor(() => expect(page.calls.textContent).toContain("calculRepartition"), 5000);
    page.reject.listeners.click({});
    await page.status("terminé");
    expect([page.approval.hidden, page.message.disabled]).toEqual([true, false]);
    expect(names()).toEqual(["calculMetabolism"]);

    page.submit("Bonjour");
    await page.status("en cours");
    await page.status("terminé");
    expect(page.requests).toEqual(["/stream-agent-sse", "/approve-tools", "/approve-tools", "/continue-stream-agent-sse"]);
  });

  it("panne du modèle, puis coupure réseau : erreur affichée, aucun renvoi automatique", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const page = openPage();
    page.submit("PANNE");
    await page.status(/^erreur : La réponse/);
    page.submit("Bonjour");
    await vi.waitFor(() => expect(fakeCalls).toHaveLength(2));
    server.closeAllConnections();
    await page.status(/^erreur : /);
    await sleep(1500);
    expect(page.requests.filter((path) => path !== "/agent-state")).toEqual(["/stream-agent-sse", "/continue-stream-agent-sse"]);
    expect(fakeCalls).toHaveLength(2);
  });
});

describe("8.4 : la page /chat après une coupure", () => {
  it("retrouve les appels en attente avant de proposer une décision", async () => {
    const page = openPage();
    page.submit(TWO_TOOLS);
    await vi.waitFor(() => expect(fakeCalls).toHaveLength(1));
    server.closeAllConnections();
    await page.status(/^erreur/);
    await sleep(500); // le serveur finit son tour et attend une décision
    page.submit("Alors ?");
    await page.status(/^erreur : Une approbation est en attente/);
    expect(page.approval.hidden).toBe(false);
    expect(page.calls.textContent).toMatch(/calculBmi .*\ncalculMetabolism /);
    page.approve.listeners.click({});
    await page.status("terminé");
    expect(names()).toEqual(["calculBmi", "calculMetabolism"]);
  });
});

describe("8.4 : la commande", () => {
  it("/invoke et /stream rendent toujours du texte, pas du HTML", async () => {
    for (const route of ["/", "/invoke?q=%3Cimg%3E", "/stream?q=%3Cimg%3E"]) {
      expect((await app.request(route)).headers.get("content-type")).toMatch(/^text\/plain/);
    }
  });

  it("pnpm m8:approbation:faux suit tout le parcours", async () => {
    const command = run(["pnpm", "m8:approbation:faux"], { LLM_PROVIDER: "" });
    expect(await command.code).toBe(0);
    const decisions = [...command.output().matchAll(/^Décision : (.*)$/gm)].map((match) => match[1]);
    expect(decisions).toEqual(["approve calculMetabolism", "approve calculRepartition", "reject calculMetabolism"]);
    expect(command.output()).toContain("statut : ready, appels en attente : 0");
    expect(command.output()).toContain("404 : Conversation inconnue.");
  });

  it("pnpm m8:approbation sans clé : message clair, code 1, pas de pile", async () => {
    const command = run(["pnpm", "m8:approbation"], { LLM_PROVIDER: "" });
    expect(await command.code).toBe(1);
    expect(command.output()).toContain("DEEPSEEK_API_KEY");
    expect(command.output()).not.toMatch(noStack);
  });
});
