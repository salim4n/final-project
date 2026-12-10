import type { z } from "zod";
import { config } from "../config.js";
import { nutritionGraph } from "../graph.js";
import { INCOMPLETE_WORD } from "../lib/faux-repas.js";
import { describeModel, modelCalls, requireApiKey } from "../lib/model.js";
import { DAYS, type FinalResponse, WeeklyMealPlanSchema } from "../lib/node/types.js";
import { runIfMain, startServer } from "../lib/server.js";
import type { Profile } from "../lib/tools/types.js";
import { app } from "../src/index.js";

// Leçon 8.6 : un graphe dont l'ordre est fixé par le code, puis ses erreurs par la vraie route.
//   pnpm m8:plan:faux   sans clé, durées simulées, et un jour qui échoue
//   pnpm m8:plan        huit appels au vrai modèle, plus d'une minute si le modèle est lent

// Un profil fictif
const PROFILE: z.infer<typeof Profile> = {
  gender: "female",
  age: 34,
  weight: 62,
  height: 168,
  activityLevel: 1.5,
  objective: "maintenance",
  dietType: "vegetarian",
  intolerances: "",
};

const step = (title: string) => console.log(`\n--- ${title}`);
const ms = (value: number) => `${value.toFixed(0)} ms`;

// Suit les arêtes du graphe compilé, de __start__ à __end__
async function readOrder() {
  const { edges } = await nutritionGraph.getGraphAsync();
  const order = ["__start__"];
  for (let edge = edges.find(({ source }) => source === "__start__"); edge; ) {
    const { target } = edge;
    order.push(target);
    edge = edges.find(({ source }) => source === target);
  }
  return order.join(" -> ");
}

// Lance le graphe et affiche chaque étape quand elle finit
async function runGraph(): Promise<FinalResponse> {
  let finalResponse: FinalResponse | undefined;
  let last = performance.now();
  let daysTotal = 0;
  let weekMs = 0;
  // « updates » : un message par nœud fini. « custom » : ce que le nœud des repas écrit à chaque jour fini.
  for await (const [mode, chunk] of await nutritionGraph.stream({ input: PROFILE }, { streamMode: ["updates", "custom"] })) {
    if (mode === "custom") {
      daysTotal += chunk.ms;
      console.log(`    ${chunk.day.padEnd(9)} ${ms(chunk.ms)}`);
      continue;
    }
    const now = performance.now();
    for (const node of Object.keys(chunk)) console.log(`${node} : ${ms(now - last)}`);
    if (chunk.generateWeeklyMeals) weekMs = now - last;
    if (chunk.assembleFinalResponse) finalResponse = chunk.assembleFinalResponse.finalResponse;
    last = now;
  }
  if (!finalResponse) throw new Error("Le graphe n'a pas rendu de plan.");
  console.log(`\nNœud des sept jours : ${ms(weekMs)}. Somme des durées des jours : ${ms(daysTotal)}.`);
  return finalResponse;
}

function showPlan({ weeklyMealPlan, groceryList, summary, warning }: FinalResponse) {
  for (const day of WeeklyMealPlanSchema.keyof().options) {
    const meals = Object.values(weeklyMealPlan[day]).filter((meal) => meal != null);
    const calories = meals.reduce((sum, meal) => sum + meal.calories, 0);
    console.log(`${DAYS[day].label.padEnd(9)} ${calories.toFixed(0)} kcal : ${meals.map(({ name }) => name).join(" | ")}`);
  }
  console.log(`Articles dans la liste de courses : ${Object.values(groceryList).flat().length}`);
  console.log(`Résumé : ${summary}\nAttention : ${warning}`);
}

// Envoie un profil à la route et affiche le statut, le message et les appels au modèle
async function showError(url: string, title: string, change: object) {
  const before = modelCalls.count;
  const response = await fetch(`${url}/nutrition-plan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...PROFILE, ...change }),
  });
  console.log(`${title}\n  ${response.status} : ${await response.text()}\n  appels au modèle : ${modelCalls.count - before}`);
}

runIfMain(import.meta.url, async () => {
  requireApiKey();
  const fake = config.llm.provider === "faux";
  console.log(`Modèle : ${describeModel()}`);
  if (fake) console.log("Durées simulées : le faux modèle attend un temps fixe, différent pour chaque jour.");

  step("1. Le graphe : l'ordre est écrit dans le code");
  console.log(await readOrder());
  console.log("");
  const plan = await runGraph();

  step("2. Le plan");
  showPlan(plan);
  console.log(`Requêtes envoyées au modèle : ${modelCalls.count}`);

  step("3. Les erreurs, par la route POST /nutrition-plan");
  const { server, url } = await startServer(app, 0, "127.0.0.1");
  try {
    await showError(url, "Profil hors limites", { age: 12, height: 1.68 });
    if (fake) await showError(url, "Le jeudi échoue : pas de plan partiel, pas de liste de courses", { intolerances: INCOMPLETE_WORD });
  } finally {
    server.close();
  }
});
