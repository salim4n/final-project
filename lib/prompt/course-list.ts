import type { GroceryList } from "../tools/meals.js";

export const groceryListExample: GroceryList = {
  groceryList: {
    fruitsEtLegumes: [{ name: "courgettes", quantity: 300, unit: "g" }],
    viandesEtPoissons: [],
    produitsLaitiers: [],
    feculentsEtCereales: [{ name: "riz", quantity: 160, unit: "g" }],
    epicerie: [],
    condimentsEtEpices: [],
  },
};

export const COURSE_LIST_PROMPT = `Tu écris une liste de courses, en français, à partir des repas du message suivant.
- Prends seulement les ingrédients de ces repas, et additionne ceux qui reviennent.
- Range chaque article dans une des six catégories. Une catégorie sans article reste une liste vide.
- "quantity" est un nombre, sans guillemets.

Réponds seulement avec un objet JSON de cette forme (les valeurs sont des exemples) :
${JSON.stringify(groceryListExample)}`;
