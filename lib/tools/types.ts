import { z } from "zod";

export const Gender = z.enum(["male", "female"]);
export const Objective = z.enum(["muscleGain", "weightLoss", "maintenance"]);
export const DietType = z.enum(["vegetarian", "vegan", "noPork", "none"]);

// Les bornes, définies une seule fois. Elles écartent les erreurs de saisie (1,75 au lieu de 175, par exemple).
// Ce ne sont pas des seuils médicaux. Le modèle les reçoit avec la description de chaque outil.
export const Age = z.number().int().min(18).max(100).describe("Âge en années, adultes seulement (18 à 100)");
export const WeightKg = z.number().min(30).max(300).describe("Poids en kg (30 à 300)");
export const HeightCm = z.number().min(120).max(230).describe("Taille en cm (120 à 230)");
export const ActivityLevel = z.number().min(1.2).max(2.4).describe("Niveau d'activité, de 1.2 (sédentaire) à 2.4 (très intense)");
// Assez large pour accepter le résultat de tout profil permis ci-dessus
export const Calories = z.number().min(500).max(12000).describe("Calories par jour, en kcal (500 à 12000)");

// Le profil donne les intolérances en texte libre, les repas les veulent en liste : « lactose, gluten » fait deux éléments
export const MAX_INTOLERANCES = 20;
export const splitIntolerances = (text: string) => text.split(/[,;\n]/).map((item) => item.trim()).filter(Boolean);

export const Profile = z.object({
  gender: Gender,
  age: Age,
  weight: WeightKg,
  height: HeightCm,
  activityLevel: ActivityLevel,
  objective: Objective,
  dietType: DietType,
  intolerances: z
    .string()
    .max(200)
    .refine((text) => splitIntolerances(text).length <= MAX_INTOLERANCES)
    .describe("Intolérances en texte libre, séparées par des virgules, vide s'il n'y en a pas (200 caractères, 20 éléments)"),
});

export const MacronutrientRatios = z.object({
  calories: z.number(),
  protein: z.number(),
  fat: z.number(),
  carbohydrates: z.number(),
});
