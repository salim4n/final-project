import type { DailyMeals, Meal } from "../tools/meals.js";

const meal = (name: string, calories: number): Meal => ({
  name,
  description: "Préparation et cuisson en deux ou trois phrases.",
  calories,
  macros: { proteinGrams: 30, carbohydrateGrams: 60, fatGrams: 20 },
  ingredients: ["80 g de riz", "150 g de courgettes"],
});

export const dailyMealsExample: DailyMeals = {
  dailyPlan: { breakfast: meal("Nom du petit-déjeuner", 400), lunch: meal("Nom du déjeuner", 600), dinner: meal("Nom du dîner", 600) },
};

export const DAILY_MEALS_PROMPT = `Tu composes les repas d'une journée, en français, à partir des données du message suivant.
- Le total des calories des repas doit être proche de totalCalories. Vise aussi les grammes de protéines, de glucides et de lipides.
- Déjeuner et dîner sont obligatoires. Ajoute "breakfast" seulement si includeBreakfast vaut true. "snack" (collation) est facultatif.
- Suis dietType et écarte tout ce qui est dans intolerances. Ne reprends aucun plat de mealsAlreadyUsed.
- Si theme est donné, inspire-t'en pour les plats.
- Donne une quantité pour chaque ingrédient. Les calories et les grammes sont des nombres, sans guillemets ni unité.

Réponds seulement avec un objet JSON de cette forme (les valeurs sont des exemples) :
${JSON.stringify(dailyMealsExample)}`;
