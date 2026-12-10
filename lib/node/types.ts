import { z } from "zod";
import { DailyMeals, GroceryList } from "../tools/meals.js";
import { MacronutrientRatios } from "../tools/types.js";

// Les jours, et un thème par jour pour aider la variété. Le modèle peut quand même proposer deux plats proches.
export const DAYS = {
  monday: { label: "lundi", theme: "cuisine française" },
  tuesday: { label: "mardi", theme: "cuisine italienne" },
  wednesday: { label: "mercredi", theme: "cuisine japonaise" },
  thursday: { label: "jeudi", theme: "cuisine libanaise" },
  friday: { label: "vendredi", theme: "cuisine grecque" },
  saturday: { label: "samedi", theme: "cuisine indienne" },
  sunday: { label: "dimanche", theme: "cuisine mexicaine" },
};

// Les repas et la liste de courses ont une seule définition : celle de la leçon 8.5
const DailyPlan = DailyMeals.shape.dailyPlan;
export const WeeklyMealPlanSchema = z.object({
  monday: DailyPlan,
  tuesday: DailyPlan,
  wednesday: DailyPlan,
  thursday: DailyPlan,
  friday: DailyPlan,
  saturday: DailyPlan,
  sunday: DailyPlan,
});
export type WeeklyMealPlan = z.infer<typeof WeeklyMealPlanSchema>;

export const FinalResponseSchema = z.object({
  macronutrients: MacronutrientRatios, // la cible de chaque jour
  weeklyMealPlan: WeeklyMealPlanSchema,
  groceryList: GroceryList.shape.groceryList,
  repeatedMeals: z.array(z.string()), // les noms de plats qui reviennent à l'identique
  summary: z.string().min(1),
  warning: z.string().min(1),
});
export type FinalResponse = z.infer<typeof FinalResponseSchema>;

// Tous les repas de la semaine, sans les repas absents
export const listMeals = (week: WeeklyMealPlan) =>
  Object.values(week).flatMap((day) => Object.values(day).filter((meal) => meal != null));
