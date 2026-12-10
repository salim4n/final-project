import { Annotation } from "@langchain/langgraph";
import type { z } from "zod";
import { PublicError, toPublicError } from "../errors.js";
import type { GroceryList } from "../tools/meals.js";
import type { MacronutrientRatios, Profile } from "../tools/types.js";
import type { FinalResponse, WeeklyMealPlan } from "./types.js";

// L'état partagé. Chaque nœud remplit une case, et lit celles des nœuds précédents.
export const NutritionState = Annotation.Root({
  input: Annotation<z.infer<typeof Profile>>(),
  macroRatio: Annotation<z.infer<typeof MacronutrientRatios> | undefined>(),
  weeklyMealPlan: Annotation<WeeklyMealPlan | undefined>(),
  groceryList: Annotation<GroceryList["groceryList"] | undefined>(),
  finalResponse: Annotation<FinalResponse | undefined>(),
});
export type NutritionStateType = typeof NutritionState.State;

// Une case vide veut dire que l'ordre des nœuds est faux : c'est une erreur du programme
export function need<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw new Error(`${name} manque dans l'état du graphe`);
  return value;
}

// Nomme l'étape qui a échoué. Le plan entier est refusé : rien de partiel ne sort du graphe.
export function planError(step: string, error: unknown): PublicError {
  const { message, status } = toPublicError(error);
  return new PublicError(`Le plan n'a pas été créé. Étape en échec : ${step}. ${message}`, status);
}
