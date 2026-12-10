import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../config.js";
import { nutritionGraph } from "../graph.js";
import { fakeFetch } from "../lib/faux-modele.js";
import { modelCalls } from "../lib/model.js";
import { assembleFinalResponseNode } from "../lib/node/nodes/assemble-final-response.js";
import { DAYS, FinalResponseSchema } from "../lib/node/types.js";
import { startServer } from "../lib/server.js";
import { Profile, splitIntolerances } from "../lib/tools/types.js";
import { app } from "../src/index.js";
import { noStack, run } from "./outils.js";

const profile = {
  gender: "female" as const, age: 37, weight: 62.5, height: 168.5, activityLevel: 1.55,
  objective: "maintenance" as const, dietType: "vegan" as const, intolerances: "lactose, arachide-secrete",
};
const privateValues = /62\.5|168\.5|1\.55|arachide-secrete/;
const labels = Object.values(DAYS).map(({ label }) => label);
const post = (change: object = {}, signal?: AbortSignal) =>
  app.request("/nutrition-plan", { method: "POST", body: JSON.stringify({ ...profile, ...change }), signal });

const fakeTarget = config.llm;
let logs: ReturnType<typeof vi.spyOn>[];
const logged = () => logs.flatMap(({ mock }) => mock.calls.flat()).join("\n");
beforeEach(() => {
  modelCalls.count = 0;
  logs = (["log", "warn", "error"] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => {}));
});
afterEach(() => void (config.llm = fakeTarget));

// Un fournisseur simulé. Chaque appel arrive avec son nom (« lundi »… ou « courses ») ; sans réponse choisie, le faux modèle répond.
function provider(answer: (step: string, signal: AbortSignal) => Promise<Response | void> | Response | void) {
  config.llm = { ...fakeTarget, provider: "deepseek", baseURL: "https://api.deepseek.com" };
  const calls: { step: string; body: any; data: any; signal: AbortSignal }[] = [];
  vi.stubGlobal("fetch", async (url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    const data = JSON.parse(body.messages[1].content.slice("<donnees>".length, -"</donnees>".length));
    const step = data.mealPlan ? "courses" : data.theme.split(",")[0];
    const signal = init.signal!;
    calls.push({ step, body, data, signal });
    return (await answer(step, signal)) ?? fakeFetch(url, init);
  });
  return calls;
}
const completion = (content: string, finish_reason = "stop") =>
  Response.json({ id: "1", choices: [{ index: 0, message: { role: "assistant", content }, finish_reason }] });
const untilAborted = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
// Une porte qui s'ouvre quand sept appels attendent ensemble
function gate() {
  let waiting = 0;
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, arrive: () => void (++waiting === 7 && open()) };
}

describe("8.6 : le graphe", () => {
  it("quatre nœuds dans l'ordre du code, puis un plan complet", async () => {
    const order: string[] = [];
    for await (const update of await nutritionGraph.stream({ input: profile }, { streamMode: "updates" })) order.push(...Object.keys(update));
    expect(order).toEqual(["calculateMacros", "generateWeeklyMeals", "generateGroceryList", "assembleFinalResponse"]);
    expect(modelCalls.count).toBe(8);
  });

  it("les sept jours sont en vol ensemble, la liste de courses part après", async () => {
    const { opened, arrive } = gate();
    let finished = 0;
    const calls = provider(async (step) => {
      if (step === "courses") return void expect(finished).toBe(7);
      arrive();
      await opened; // l'un après l'autre, les appels resteraient bloqués ici
      finished++;
    });
    expect((await post()).status).toBe(200);
    expect(calls.map(({ step }) => step)).toEqual([...labels, "courses"]);
    expect(modelCalls.count).toBe(8);
  });

  it("chaque jour reçoit un thème différent, le régime et la liste des intolérances", async () => {
    const calls = provider(() => {});
    await post();
    const days = calls.slice(0, 7);
    expect(new Set(days.map(({ data }) => data.theme)).size).toBe(7);
    for (const { data } of days) expect(data).toMatchObject({ dietType: "vegan", intolerances: ["lactose", "arachide-secrete"] });
    expect(calls[7].data.mealPlan).toHaveLength(21);
    expect(calls[7].body.max_tokens).toBe(8000);
  });

  it("l'assemblage valide le plan et compte les plats au nom identique", async () => {
    const state = await nutritionGraph.invoke({ input: profile });
    expect(state.finalResponse!.repeatedMeals).toEqual([]);
    const { monday } = state.weeklyMealPlan!;
    const repeated = assembleFinalResponseNode({ ...state, weeklyMealPlan: { ...state.weeklyMealPlan!, tuesday: monday, sunday: monday } });
    expect(repeated.finalResponse.repeatedMeals).toHaveLength(3);
    expect(() => assembleFinalResponseNode({ ...state, groceryList: undefined })).toThrow("groceryList");
    expect(() => assembleFinalResponseNode({ ...state, weeklyMealPlan: { ...state.weeklyMealPlan!, sunday: {} as never } })).toThrow("sunday");
  });
});

describe("8.6 : un échec ne donne jamais de plan", () => {
  it("un jour refusé : jour nommé, autres appels arrêtés, aucune liste de courses", async () => {
    const { opened, arrive } = gate();
    const calls = provider(async (step, signal) => {
      arrive();
      if (step !== "jeudi") return untilAborted(signal);
      await opened;
      return completion('{"dailyPlan": {}}');
    });
    const response = await post();
    expect(response.status).toBe(502);
    const text = await response.text();
    expect(text).toContain("jeudi");
    expect(text).toContain("dailyPlan.lunch");
    expect(text).not.toMatch(/lundi|ingredients/);
    expect(calls.map(({ step }) => step)).toEqual(labels);
    expect(calls.filter(({ step }) => step !== "jeudi").every(({ signal }) => signal.aborted)).toBe(true);
    expect(modelCalls.count).toBe(7);
  });

  it("panne du fournisseur : 502, aucune nouvelle tentative, aucun détail pour le client", async () => {
    const calls = provider((step) => (step === "mardi" ? Response.json({ error: { message: "détail interne" } }, { status: 500 }) : undefined));
    const response = await post();
    expect(response.status).toBe(502);
    const text = await response.text();
    expect(text).toContain("mardi");
    expect(text).not.toMatch(/détail interne/);
    expect(text).not.toMatch(noStack);
    expect(calls.filter(({ step }) => step === "mardi")).toHaveLength(1);
    expect(logged()).toContain("détail interne");
    expect(logged()).not.toMatch(privateValues);
  });

  it("liste de courses refusée : 502, l'étape est nommée, aucun repas servi", async () => {
    provider((step) => (step === "courses" ? completion('{"groceryList": {', "length") : undefined));
    const response = await post();
    expect(response.status).toBe(502);
    const text = await response.text();
    expect(text).toMatch(/liste de courses.*limite de tokens/);
    expect(text).not.toContain("faux modèle");
    expect(modelCalls.count).toBe(8);
  });

  it("profil vegan sans lactose et réponse invalide : une erreur, pas un menu", async () => {
    provider(() => completion("Voici un menu : poulet à la crème"));
    const response = await post({ dietType: "vegan", intolerances: "lactose" });
    expect(response.status).toBe(502);
    expect(await response.text()).not.toMatch(/poulet|crème/);
  });

  it.each([["pendant les jours", "lundi", 7], ["pendant les courses", "courses", 8]])("client parti %s : tout s'arrête", async (_when, held, count) => {
    let started = () => {};
    const reached = new Promise<void>((resolve) => (started = resolve));
    const calls = provider((step, signal) => {
      if (step !== held) return;
      setImmediate(started); // après le départ des sept jours
      return untilAborted(signal);
    });
    const { server, url } = await startServer(app, 0, "127.0.0.1");
    try {
      // Un vrai client HTTP : fetch est remplacé par le fournisseur simulé
      const { request } = await import("node:http");
      const client = request(`${url}/nutrition-plan`, { method: "POST" });
      client.on("error", () => {});
      client.end(JSON.stringify(profile));
      await reached;
      client.destroy();
      await vi.waitFor(() => expect(calls.find(({ step }) => step === held)!.signal.aborted).toBe(true));
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(modelCalls.count).toBe(count);
      expect(logged()).toBe("");
    } finally {
      server.close();
    }
  });
});

describe("8.6 : les routes", () => {
  it("l'exemple est accepté et donne un plan validé, avec l'avertissement", async () => {
    const { example, limits } = await (await app.request("/nutrition-plan/example")).json();
    expect(limits.age).toMatchObject({ minimum: 18, maximum: 100 });
    const response = await post(example);
    expect(response.status).toBe(200);
    const plan = FinalResponseSchema.parse(await response.json());
    expect(plan.warning).toContain("n'est pas vérifié");
    expect(logged()).toBe("");
  });

  it.each([
    [{ age: 12 }, "age"],
    [{ weight: 1234.5, height: 1.68 }, "weight, height"],
    [{ activityLevel: "1.5" }, "activityLevel"],
    [{ dietType: "secret-diet" }, "dietType"],
    [{ intolerances: "z".repeat(201) }, "intolerances"],
    [{ intolerances: Array(21).fill("a").join(",") }, "intolerances"],
    [{ objective: undefined }, "objective"],
  ])("profil invalide %#: 400, les champs sans les valeurs, aucun appel", async (change, fields) => {
    const response = await post(change);
    expect(response.status).toBe(400);
    const text = await response.text();
    expect(text).toContain(`Champs en cause : ${fields}.`);
    expect(text).not.toMatch(/1234|1\.68|secret-diet|zzz/);
    expect(modelCalls.count).toBe(0);
    expect(logged()).toBe("");
  });

  it("corps qui n'est pas un objet JSON : 400", async () => {
    for (const body of ["{", "[]", "null"]) {
      expect((await app.request("/nutrition-plan", { method: "POST", body })).status).toBe(400);
    }
  });

  it("cible de calories hors plage : 400 avant tout appel", async () => {
    const smallest = { gender: "female", age: 100, weight: 30, height: 120, activityLevel: 1.2, objective: "weightLoss" };
    const largest = { gender: "male", age: 18, weight: 300, height: 230, activityLevel: 2.4, objective: "muscleGain" };
    for (const extreme of [smallest, largest]) {
      expect(Profile.safeParse({ ...profile, ...extreme }).success).toBe(true);
      const response = await post(extreme);
      expect(response.status).toBe(400);
      expect(await response.text()).toContain("1200 à 5000 kcal");
    }
    expect(modelCalls.count).toBe(0);
  });

  it("sans clé : 503 et le nom de la variable. Erreur du programme : 500 sans détail", async () => {
    config.llm = { ...fakeTarget, provider: "deepseek", apiKey: "", apiKeyEnv: "DEEPSEEK_API_KEY" };
    const missing = await post();
    expect(missing.status).toBe(503);
    expect(await missing.text()).toContain("DEEPSEEK_API_KEY");

    config.llm = fakeTarget;
    vi.spyOn(nutritionGraph, "invoke").mockRejectedValue(new Error("bogue interne"));
    const broken = await post();
    expect(broken.status).toBe(500);
    expect(await broken.text()).not.toMatch(/bogue|at /);
  });

  it("les intolérances en texte deviennent une liste", () => {
    expect(splitIntolerances(" lactose, gluten ;\nœuf,, ")).toEqual(["lactose", "gluten", "œuf"]);
    expect(splitIntolerances("")).toEqual([]);
  });
});

describe("8.6 : la commande", () => {
  it("pnpm m8:plan:faux montre l'ordre, le plan et les erreurs", async () => {
    const command = run(["pnpm", "m8:plan:faux"], { LLM_PROVIDER: "" });
    expect(await command.code).toBe(0);
    const output = command.output();
    expect(output).toContain("calculateMacros -> generateWeeklyMeals -> generateGroceryList -> assembleFinalResponse");
    expect(output).toMatch(/Durées simulées/);
    for (const label of labels) expect(output).toMatch(new RegExp(`^${label} +\\d+ kcal`, "m"));
    expect(output).toContain("Requêtes envoyées au modèle : 8");
    expect(output).toMatch(/400 : .*age, height.*\n.*appels au modèle : 0/);
    expect(output).toMatch(/502 : .*jeudi.*\n.*appels au modèle : 7/);
    expect(output).not.toMatch(noStack);
  });

  it("pnpm m8:plan sans clé : un message clair et le code 1", async () => {
    const command = run(["pnpm", "m8:plan"], { LLM_PROVIDER: "" });
    expect(await command.code).toBe(1);
    expect(command.output()).toContain("DEEPSEEK_API_KEY");
    expect(command.output()).not.toMatch(noStack);
  });
});
