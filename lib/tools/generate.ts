import type { z } from "zod";
import { GROCERY_PRESET, MEALS_PRESET, type Preset } from "../config/presets.js";
import { COURSE_LIST_PROMPT } from "../prompt/course-list.js";
import { DAILY_MEALS_PROMPT } from "../prompt/daily-meals.js";
import { askJson } from "./ask-json.js";
import { checkDailyMeals, checkGroceryList, DailyMeals, type DailyMealsInput, GroceryList, type GroceryListInput } from "./meals.js";

// Les deux générations, communes aux outils de l'agent (8.5) et aux nœuds du graphe (8.6). Un appel au modèle chacune.

type DailyInput = z.infer<typeof DailyMealsInput> & { theme?: string };

export const createDailyMeals = (input: DailyInput, signal?: AbortSignal) =>
  askJson(DAILY_MEALS_PROMPT, input, MEALS_PRESET, { schema: DailyMeals, check: (meals) => checkDailyMeals(meals, input) }, signal);

export const createGroceryList = (input: z.infer<typeof GroceryListInput>, preset: Preset = GROCERY_PRESET, signal?: AbortSignal) =>
  askJson(COURSE_LIST_PROMPT, input, preset, { schema: GroceryList, check: checkGroceryList }, signal);
