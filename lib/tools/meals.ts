import { z } from "zod";
import { Calories, DietType, MAX_INTOLERANCES } from "./types.js";

// Ce que les outils acceptent, ce que le modèle interne doit rendre, et les contrôles du code.

const ShortText = z.string().trim().min(1).max(200);
const Grams = z.number().min(0).max(2000);
const Ingredients = z.array(ShortText).min(1).max(40);

// --- Les entrées -------------------------------------------------------------

export const DailyMealsInput = z.object({
  totalCalories: Calories,
  proteinGrams: Grams.describe("Protéines du jour, en grammes"),
  carbohydrateGrams: Grams.describe("Glucides du jour, en grammes"),
  fatGrams: Grams.describe("Lipides du jour, en grammes"),
  dietType: DietType,
  intolerances: z.array(ShortText).max(MAX_INTOLERANCES).describe("Aliments à éviter, liste vide s'il n'y en a pas"),
  includeBreakfast: z.boolean(),
  mealsAlreadyUsed: z.array(ShortText).max(50).describe("Plats à ne pas reproposer, liste vide s'il n'y en a pas"),
});

export const GroceryListInput = z.object({
  mealPlan: z
    .array(z.object({ name: ShortText, ingredients: Ingredients }))
    .min(1)
    .max(28) // une semaine, quatre repas par jour
    .describe("Les repas, avec leurs ingrédients et quantités, recopiés tels quels"),
});

// --- Les réponses du modèle interne --------------------------------------------

const Meal = z.object({
  name: ShortText,
  description: z.string().trim().min(1).max(2000),
  calories: z.number().positive(),
  macros: z.object({ proteinGrams: Grams, carbohydrateGrams: Grams, fatGrams: Grams }),
  ingredients: Ingredients,
});
export type Meal = z.infer<typeof Meal>;

const OptionalMeal = Meal.nullish(); // un modèle écrit parfois null pour « absent »
export const DailyMeals = z.object({
  dailyPlan: z.object({ breakfast: OptionalMeal, lunch: Meal, dinner: Meal, snack: OptionalMeal }),
});
export type DailyMeals = z.infer<typeof DailyMeals>;

const Items = z.array(z.object({ name: ShortText, quantity: z.number().positive(), unit: ShortText }));
export const GroceryList = z.object({
  groceryList: z.object({
    fruitsEtLegumes: Items,
    viandesEtPoissons: Items,
    produitsLaitiers: Items,
    feculentsEtCereales: Items,
    epicerie: Items,
    condimentsEtEpices: Items,
  }),
});
export type GroceryList = z.infer<typeof GroceryList>;

// --- Les contrôles métier ------------------------------------------------------
// Ils rendent la liste des problèmes. Une forme correcte ne suffit pas : le contenu doit répondre à la demande.

export const CALORIE_TOLERANCE = 0.15; // 15 % d'écart accepté avec la cible

export function checkDailyMeals({ dailyPlan }: DailyMeals, input: { totalCalories: number; includeBreakfast: boolean }): string[] {
  const problems: string[] = [];
  if (input.includeBreakfast && !dailyPlan.breakfast) problems.push("le petit-déjeuner demandé est absent");
  if (!input.includeBreakfast && dailyPlan.breakfast) problems.push("un petit-déjeuner est présent alors qu'il n'est pas demandé");
  const total = Object.values(dailyPlan).reduce((sum, meal) => sum + (meal?.calories ?? 0), 0);
  if (Math.abs(total - input.totalCalories) > input.totalCalories * CALORIE_TOLERANCE) {
    problems.push(`les repas font ${Math.round(total)} kcal pour une cible de ${input.totalCalories} kcal`);
  }
  return problems;
}

export function checkGroceryList({ groceryList }: GroceryList): string[] {
  return Object.values(groceryList).every((items) => items.length === 0) ? ["la liste de courses est vide"] : [];
}

// Chercher des mots interdits raterait « beurre » pour le lactose, ou « semoule » pour le gluten.
// On ne fait donc pas semblant de vérifier : ce texte accompagne chaque résultat.
export const DIET_WARNING =
  "Le régime et les intolérances ont été transmis au modèle, mais le résultat n'est pas vérifié. En cas d'allergie, contrôle chaque ingrédient.";
