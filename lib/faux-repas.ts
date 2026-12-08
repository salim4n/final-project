import type { FakeAnswer, FakeMessage } from "./faux-scenarios.js";
import type { DailyMeals, GroceryList, Meal } from "./tools/meals.js";

// Leçons 8.5 et 8.6 : les repas du faux modèle. Les plats sont écrits d'avance ; seules les calories suivent la demande.

// Un message à l'agent qui contient ce mot obtient des repas sans dîner : le contrôle les refuse.
// Dans les intolérances d'un profil (8.6), il fait échouer le jeudi seulement.
export const INCOMPLETE_WORD = "INCOMPLET";

// Durées simulées du graphe, différentes par jour pour que le parallèle se voie
const DAY_DELAYS: Record<string, number> = { lundi: 900, mardi: 600, mercredi: 800, jeudi: 300, vendredi: 700, samedi: 500, dimanche: 1000 };

// L'agent : il demande les repas, puis les courses si le message en parle
export function answerAboutMeals(messages: FakeMessage[]): FakeAnswer | undefined {
  const last = messages.at(-1)!;
  const question = messages.findLast(({ role }) => role === "user")?.content ?? "";
  if (!/repas/i.test(question)) return undefined;

  if (last.role === "user") {
    const read = (pattern: RegExp) => Number(pattern.exec(question)?.[1]) || undefined;
    const totalCalories = read(/(\d+) kcal/) ?? 2000;
    const args = {
      totalCalories,
      proteinGrams: read(/(\d+) g de protéines/) ?? Math.round((totalCalories * 0.3) / 4),
      carbohydrateGrams: read(/(\d+) g de glucides/) ?? Math.round((totalCalories * 0.4) / 4),
      fatGrams: read(/(\d+) g de lipides/) ?? Math.round((totalCalories * 0.3) / 9),
      dietType: /vegan/i.test(question) ? "vegan" : /végétarien/i.test(question) ? "vegetarian" : "none",
      intolerances: ["lactose", "gluten"].filter((food) => question.includes(`sans ${food}`)),
      includeBreakfast: !/sans petit-déjeuner/i.test(question),
      mealsAlreadyUsed: question.includes(INCOMPLETE_WORD) ? [INCOMPLETE_WORD] : [],
    };
    return { toolCalls: [{ name: "generateDailyMeals", args }] };
  }

  const result = last.content.startsWith("{") ? (JSON.parse(last.content) as Partial<DailyMeals & GroceryList>) : undefined;
  if (result?.dailyPlan) {
    const meals = Object.values(result.dailyPlan).filter((meal) => meal != null);
    if (/courses/i.test(question)) {
      const mealPlan = meals.map(({ name, ingredients }) => ({ name, ingredients }));
      return { toolCalls: [{ name: "generateGroceryList", args: { mealPlan } }] };
    }
    return { text: `[Faux modèle] Repas proposés : ${meals.map(({ name }) => name).join(", ")}. Le régime et les allergies ne sont pas vérifiés.` };
  }
  if (result?.groceryList) {
    const items = Object.values(result.groceryList).flat();
    return { text: `[Faux modèle] Liste de courses : ${items.map(({ name, quantity, unit }) => `${name} (${quantity} ${unit})`).join(", ")}.` };
  }
  return { text: `[Faux modèle] L'outil n'a pas donné de résultat. ${last.content}` };
}

// L'appel interne d'un outil : il rend du JSON
export function answerInJson(content: string): FakeAnswer {
  const data = JSON.parse(content.replace(/^<donnees>|<\/donnees>$/g, ""));
  if (data.mealPlan) return { text: JSON.stringify(makeGroceryList(Math.ceil(data.mealPlan.length / 3))) };

  const [day, theme] = (data.theme ?? "").split(", "); // le graphe donne « lundi, cuisine française »
  const meal = (name: string, share: number, ingredients: string[]): Meal => ({
    name: `${name}${theme ? `, ${theme}` : ""} (faux modèle)`,
    description: "Cuire les ingrédients, assaisonner, servir.",
    calories: Math.round(data.totalCalories * share),
    macros: {
      proteinGrams: Math.round(data.proteinGrams * share),
      carbohydrateGrams: Math.round(data.carbohydrateGrams * share),
      fatGrams: Math.round(data.fatGrams * share),
    },
    ingredients,
  });
  const breakfast = data.includeBreakfast ? meal("Compote et amandes", 0.2, ["200 g de pommes", "30 g d'amandes"]) : undefined;
  const lunch = meal("Riz aux lentilles", breakfast ? 0.4 : 0.5, ["80 g de riz", "100 g de lentilles"]);
  const dinner = meal("Tofu aux courgettes", breakfast ? 0.4 : 0.5, ["150 g de tofu", "250 g de courgettes"]);
  const incomplete = data.mealsAlreadyUsed.includes(INCOMPLETE_WORD) || (day === "jeudi" && data.intolerances.includes(INCOMPLETE_WORD));
  return { text: JSON.stringify({ dailyPlan: { breakfast, lunch, dinner: incomplete ? undefined : dinner } }), delayMs: DAY_DELAYS[day] };
}

// Les quantités d'un jour, multipliées par le nombre de jours (trois repas par jour)
const makeGroceryList = (days: number): GroceryList => ({
  groceryList: {
    fruitsEtLegumes: [{ name: "courgettes", quantity: 250 * days, unit: "g" }, { name: "pommes", quantity: 200 * days, unit: "g" }],
    viandesEtPoissons: [],
    produitsLaitiers: [],
    feculentsEtCereales: [{ name: "riz", quantity: 80 * days, unit: "g" }, { name: "lentilles", quantity: 100 * days, unit: "g" }],
    epicerie: [{ name: "tofu", quantity: 150 * days, unit: "g" }, { name: "amandes", quantity: 30 * days, unit: "g" }],
    condimentsEtEpices: [],
  },
});
