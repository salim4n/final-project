import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { GROCERY_PRESET, MEALS_PRESET } from "../config/presets.js";
import { COURSE_LIST_PROMPT } from "../prompt/course-list.js";
import { DAILY_MEALS_PROMPT } from "../prompt/daily-meals.js";
import { askJson } from "./ask-json.js";
import { calculMetabolism, calculNutrition, calculRepartition } from "./lib.js";
import { checkDailyMeals, checkGroceryList, DailyMeals, DailyMealsInput, DIET_WARNING, GroceryList, GroceryListInput } from "./meals.js";
import { Calories, HeightCm, Objective, Profile, WeightKg } from "./types.js";

// `schema` sert deux fois : le modèle y lit les arguments attendus, et LangChain refuse une entrée invalide
// avant d'exécuter la fonction.

export const calculBmiTool = tool(
  async ({ weightKg, heightCm }) => {
    const h = heightCm / 100;
    const bmi = weightKg / (h * h);
    let category = "obese";
    if (bmi < 18.5) category = "underweight";
    else if (bmi < 25) category = "normal";
    else if (bmi < 30) category = "overweight";
    return { bmi, category };
  },
  {
    name: "calculBmi",
    description: "Calcule l'IMC et sa catégorie à partir du poids et de la taille.",
    schema: z.object({ weightKg: WeightKg, heightCm: HeightCm }),
  },
);

export const calculMetabolismTool = tool(
  async ({ gender, age, weight, height }) => ({ calories: Math.round(calculMetabolism(gender, age, weight, height)) }),
  {
    name: "calculMetabolism",
    description: "Calcule le métabolisme de base (kcal par jour) à partir du sexe, de l'âge, du poids et de la taille.",
    schema: Profile.pick({ gender: true, age: true, weight: true, height: true }),
  },
);

export const calculRepartitionTool = tool(async ({ objective, calories }) => calculRepartition(objective, calories), {
  name: "calculRepartition",
  description: "Répartit des calories en protéines, lipides et glucides (grammes) selon l'objectif.",
  schema: z.object({ objective: Objective, calories: Calories }),
});

export const calculNutritionTool = tool(async (profile) => calculNutrition(profile), {
  name: "calculNutrition",
  description: "Calcule les calories et la répartition complète à partir d'un profil complet.",
  schema: Profile,
});

// Les deux outils suivants appellent eux-mêmes un modèle. Leur réponse est contrôlée avant de revenir à l'agent.

export const generateDailyMealsTool = tool(
  async (input) => {
    const meals = await askJson(DAILY_MEALS_PROMPT, input, MEALS_PRESET, {
      schema: DailyMeals,
      check: (value) => checkDailyMeals(value, input),
    });
    return { ...meals, warning: DIET_WARNING };
  },
  {
    name: "generateDailyMeals",
    description: "Propose les repas d'une journée à partir des calories, des macronutriments, du régime et des intolérances.",
    schema: DailyMealsInput,
  },
);

export const generateGroceryListTool = tool(
  async (input) => askJson(COURSE_LIST_PROMPT, input, GROCERY_PRESET, { schema: GroceryList, check: checkGroceryList }),
  {
    name: "generateGroceryList",
    description: "Écrit la liste de courses de repas déjà choisis, rangée par catégories.",
    schema: GroceryListInput,
  },
);
