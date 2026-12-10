import { PublicError } from "../../errors.js";
import { calculNutrition } from "../../tools/lib.js";
import type { NutritionStateType } from "../state.js";

// Hors de cette plage, le programme ne compose pas de menu. C'est une prudence, pas un avis médical.
// Les profils permis donnent des cibles d'environ 770 à 11 200 kcal.
const MIN_CALORIES = 1200;
const MAX_CALORIES = 5000;

// Nœud 1 : un calcul, sans modèle
export function calculateMacrosNode({ input }: NutritionStateType) {
  const macroRatio = calculNutrition(input);
  if (macroRatio.calories < MIN_CALORIES || macroRatio.calories > MAX_CALORIES) {
    throw new PublicError(
      `Ce profil donne une cible hors de la plage acceptée (${MIN_CALORIES} à ${MAX_CALORIES} kcal par jour). Vérifie les données, ou demande l'avis d'un professionnel.`,
      400,
    );
  }
  return { macroRatio };
}
