import { CoachAgent } from "../agent.js";
import { config } from "../config.js";
import { describeModel, modelCalls } from "../lib/model.js";
import { dailyMealsExample } from "../lib/prompt/daily-meals.js";
import { readJson } from "../lib/tools/ask-json.js";
import { checkDailyMeals, DailyMeals, GroceryList } from "../lib/tools/meals.js";
import { runIfMain } from "../lib/server.js";

// Leçon 8.5 : contrôler ce qu'un modèle rend, puis donner à l'agent deux outils qui appellent un modèle.
//   pnpm m8:outils:faux   sans clé, réponses écrites d'avance
//   pnpm m8:outils        plusieurs appels au vrai modèle, comptés à la fin

const MAX_TURNS = 5; // un vrai modèle pourrait demander des outils sans fin
const THREAD = "fil-repas";
const MESSAGE =
  "Propose mes repas pour aujourd'hui : 1800 kcal, 135 g de protéines, 180 g de glucides, 60 g de lipides, végétarien, " +
  "aucune intolérance, avec petit-déjeuner, aucun plat à éviter. Fais ensuite la liste de courses de ces repas.";

const shorten = (text: string) => (text.length > 300 ? `${text.slice(0, 300)} [...]` : text);
const step = (title: string) => console.log(`\n--- ${title}`);

// Trois réponses écrites ici, pour voir ce que le contrôle accepte et refuse
function showChecks() {
  const { breakfast, lunch } = dailyMealsExample.dailyPlan;
  const answers = {
    "JSON complet": JSON.stringify(dailyMealsExample),
    "JSON incomplet": JSON.stringify({ dailyPlan: { breakfast, lunch } }),
    "texte libre": "Voici une belle journée : du riz à midi, une soupe le soir.",
  };
  const target = { totalCalories: 1600, includeBreakfast: true };
  for (const [name, text] of Object.entries(answers)) {
    try {
      readJson({ text }, { schema: DailyMeals, check: (meals) => checkDailyMeals(meals, target) });
      console.log(`${name.padEnd(15)} ACCEPTÉ`);
    } catch (error) {
      console.log(`${name.padEnd(15)} REFUSÉ : ${(error as Error).message}`);
    }
  }
}

// Un résumé du résultat d'un outil, ou son message d'erreur
function summarize(text: string): string {
  let result: unknown;
  try {
    result = JSON.parse(text);
  } catch {
    return text;
  }
  const meals = DailyMeals.safeParse(result);
  if (meals.success) {
    return Object.values(meals.data.dailyPlan).flatMap((meal) => (meal ? `${meal.name}, ${meal.calories} kcal` : [])).join("\n  ");
  }
  const groceries = GroceryList.safeParse(result);
  if (groceries.success) return `${Object.values(groceries.data.groceryList).flat().length} articles dans la liste de courses`;
  return shorten(text);
}

runIfMain(import.meta.url, async () => {
  step("1. Contrôle de trois réponses écrites d'avance, sans aucun modèle");
  showChecks();
  console.log(`Appels au modèle : ${modelCalls.count}`);

  if (!config.llm.apiKey) throw new Error(`\n${describeModel()}`);
  step("2. L'agent et ses nouveaux outils");
  console.log(`Modèle : ${describeModel()}`);
  console.log(`Message : ${MESSAGE}`);
  const agent = CoachAgent.getInstance();
  let result = await agent.invoke(MESSAGE, THREAD);

  for (let turn = 1; result.status === "approval"; turn++) {
    if (turn > MAX_TURNS) throw new Error(`Le modèle demande encore un outil après ${MAX_TURNS} approbations : on s'arrête.`);
    console.log("\nAPPROBATION ATTENDUE");
    for (const { name, args } of result.toolCalls) console.log(`  ${name} ${shorten(JSON.stringify(args))}`);

    const callsBefore = modelCalls.count;
    const messagesBefore = (await agent.getState(THREAD)).messages.length;
    result = await agent.decide(THREAD, result.toolCalls.map(({ id }) => ({ id, type: "approve" })));
    const added = (await agent.getState(THREAD)).messages.slice(messagesBefore);
    console.log("Approuvé. Résultat :");
    for (const message of added.filter(({ type }) => type === "tool")) console.log(`  ${summarize(message.text)}`);
    console.log(`Appels au modèle pendant ce tour : ${modelCalls.count - callsBefore}`);
  }
  console.log(`\nRÉPONSE : ${result.text}`);

  step("3. Le coût");
  console.log(`Requêtes envoyées au modèle : ${modelCalls.count}`);
  console.log("Un outil qui génère ajoute un appel interne à celui de l'agent. Un calcul n'en ajoute pas.");
});
