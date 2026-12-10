import { DIET_WARNING } from "../../tools/meals.js";
import { need, type NutritionStateType } from "../state.js";
import { FinalResponseSchema, listMeals } from "../types.js";

// Nœud 4 : assemble et valide, sans modèle. Si une partie manque ou est mal formée, rien ne sort.
export function assembleFinalResponseNode({ macroRatio, weeklyMealPlan, groceryList }: NutritionStateType) {
  const macronutrients = need(macroRatio, "macroRatio");
  const week = need(weeklyMealPlan, "weeklyMealPlan");
  const names = listMeals(week).map(({ name }) => name.toLowerCase());
  const repeatedMeals = [...new Set(names.filter((name, index) => names.indexOf(name) !== index))];
  const summary =
    `7 jours, ${names.length} repas, cible de ${macronutrients.calories} kcal par jour. ` +
    `Plats au nom identique : ${repeatedMeals.length}. La liste de courses est écrite par le modèle : relis les quantités.`;
  return {
    finalResponse: FinalResponseSchema.parse({
      macronutrients,
      weeklyMealPlan: week,
      groceryList,
      repeatedMeals,
      summary,
      warning: DIET_WARNING,
    }),
  };
}
