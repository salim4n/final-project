import { z } from "zod";

// Les réglages d'un appel interne. C'est le code qui les fixe, pas le modèle principal.
// Pas de frequencyPenalty ni de presencePenalty : DeepSeek les ignore. Pas de topP : on règle la température ou topP, pas les deux.
export const Preset = z.object({
  temperature: z.number().min(0).max(2),
  maxTokens: z.number().int().min(100).max(8000),
});
export type Preset = z.infer<typeof Preset>;

// Des valeurs de départ, pas des valeurs optimales : mesure-les avec ton modèle.
export const MEALS_PRESET: Preset = Preset.parse({ temperature: 0.6, maxTokens: 4000 }); // un peu de variété
export const GROCERY_PRESET: Preset = Preset.parse({ temperature: 0.2, maxTokens: 4000 }); // on recopie et on range
// Une semaine peut donner plus de cent articles, à une vingtaine de tokens chacun : on double la limite
export const WEEKLY_GROCERY_PRESET: Preset = Preset.parse({ ...GROCERY_PRESET, maxTokens: 8000 });
