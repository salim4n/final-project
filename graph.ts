import { createNutritionPlanningGraph } from "./lib/node/nutrition-graph.js";

// Compilé une seule fois, au chargement. Aucun client n'est créé ici : importer ce fichier marche sans clé.
export const nutritionGraph = createNutritionPlanningGraph();
