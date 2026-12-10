import type { LangGraphRunnableConfig } from "@langchain/langgraph";
import { createDailyMeals } from "../../tools/generate.js";
import { splitIntolerances } from "../../tools/types.js";
import { need, planError, type NutritionStateType } from "../state.js";
import { DAYS, WeeklyMealPlanSchema } from "../types.js";

// Nœud 2 : sept appels au modèle en parallèle, un par jour
export async function generateWeeklyMealsNode({ input, macroRatio }: NutritionStateType, config: LangGraphRunnableConfig) {
  const macros = need(macroRatio, "macroRatio");
  const stop = new AbortController();
  const signal = config.signal ? AbortSignal.any([stop.signal, config.signal]) : stop.signal;
  const failures: { label: string; error: unknown }[] = [];

  const generateDay = async ([day, { label, theme }]: [string, { label: string; theme: string }]) => {
    const start = performance.now();
    try {
      const request = {
        totalCalories: macros.calories,
        proteinGrams: macros.protein,
        carbohydrateGrams: macros.carbohydrates,
        fatGrams: macros.fat,
        dietType: input.dietType,
        intolerances: splitIntolerances(input.intolerances),
        includeBreakfast: true,
        mealsAlreadyUsed: [], // les jours partent ensemble : aucun ne connaît les plats des autres
        theme: `${label}, ${theme}`,
      };
      const { dailyPlan } = await createDailyMeals(request, signal);
      config.writer?.({ day: label, ms: performance.now() - start }); // pour suivre l'avancement
      return [day, dailyPlan];
    } catch (error) {
      failures.push({ label, error });
      stop.abort(); // un jour manque, le plan est perdu : on arrête les autres appels au lieu de les payer pour rien
      return [day, undefined];
    }
  };

  // Aucune de ces promesses ne rejette : quand on continue, tous les appels sont finis ou arrêtés
  const days = await Promise.all(Object.entries(DAYS).map(generateDay));
  if (config.signal?.aborted) throw new Error("Demande annulée");
  if (failures.length > 0) throw planError(failures[0].label, failures[0].error); // la première est la cause, les autres suivent l'arrêt
  return { weeklyMealPlan: WeeklyMealPlanSchema.parse(Object.fromEntries(days)) };
}
