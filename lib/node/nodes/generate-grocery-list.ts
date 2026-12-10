import type { LangGraphRunnableConfig } from "@langchain/langgraph";
import { WEEKLY_GROCERY_PRESET } from "../../config/presets.js";
import { createGroceryList } from "../../tools/generate.js";
import { need, planError, type NutritionStateType } from "../state.js";
import { listMeals } from "../types.js";

// Nœud 3 : un appel au modèle, avec les ingrédients de toute la semaine.
// Le code vérifie la forme de la liste. Il ne vérifie pas qu'aucun ingrédient ni aucune quantité n'est oublié.
export async function generateGroceryListNode({ weeklyMealPlan }: NutritionStateType, config: LangGraphRunnableConfig) {
  const mealPlan = listMeals(need(weeklyMealPlan, "weeklyMealPlan")).map(({ name, ingredients }) => ({ name, ingredients }));
  try {
    const { groceryList } = await createGroceryList({ mealPlan }, WEEKLY_GROCERY_PRESET, config.signal);
    return { groceryList };
  } catch (error) {
    if (config.signal?.aborted) throw error;
    throw planError("liste de courses", error);
  }
}
