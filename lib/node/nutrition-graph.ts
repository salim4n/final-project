import { END, START, StateGraph } from "@langchain/langgraph";
import { assembleFinalResponseNode } from "./nodes/assemble-final-response.js";
import { calculateMacrosNode } from "./nodes/calculate-macros.js";
import { generateGroceryListNode } from "./nodes/generate-grocery-list.js";
import { generateWeeklyMealsNode } from "./nodes/generate-weekly-meals.js";
import { NutritionState } from "./state.js";

// L'ordre est fixé ici, par le code. Avec l'agent, c'est le modèle qui choisit la suite.
export function createNutritionPlanningGraph() {
  return new StateGraph(NutritionState)
    .addNode("calculateMacros", calculateMacrosNode)
    .addNode("generateWeeklyMeals", generateWeeklyMealsNode)
    .addNode("generateGroceryList", generateGroceryListNode)
    .addNode("assembleFinalResponse", assembleFinalResponseNode)
    .addEdge(START, "calculateMacros")
    .addEdge("calculateMacros", "generateWeeklyMeals")
    .addEdge("generateWeeklyMeals", "generateGroceryList")
    .addEdge("generateGroceryList", "assembleFinalResponse")
    .addEdge("assembleFinalResponse", END)
    .compile();
}
