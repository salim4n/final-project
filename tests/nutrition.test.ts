import { describe, expect, it } from "vitest";
import { calculBmiTool, calculMetabolismTool, calculNutritionTool, calculRepartitionTool } from "../lib/tools/agent-tools.js";
import { calculMetabolism } from "../lib/tools/lib.js";
import { Calories, Profile } from "../lib/tools/types.js";

const woman = {
  gender: "female", age: 30, weight: 60, height: 165, activityLevel: 1.4,
  objective: "maintenance", dietType: "vegan", intolerances: "lactose",
} as const;
const man = {
  gender: "male", age: 45, weight: 82.5, height: 180, activityLevel: 1.7,
  objective: "weightLoss", dietType: "none", intolerances: "",
} as const;

// Valeurs obtenues en exécutant les outils d'origine (commit 57a4387)
describe("8.3 : les calculs n'ont pas changé", () => {
  it.each([
    [50, 16.3265306122449, "underweight"],
    [70, 22.857142857142858, "normal"],
    [80, 26.122448979591837, "overweight"],
    [100, 32.6530612244898, "obese"],
  ])("calculBmi : %d kg pour 175 cm", async (weightKg, bmi, category) => {
    expect(await calculBmiTool.invoke({ weightKg, heightCm: 175 })).toEqual({ bmi, category });
  });

  it("calculMetabolism", async () => {
    expect(await calculMetabolismTool.invoke(woman)).toEqual({ calories: 1356 });
    expect(await calculMetabolismTool.invoke(man)).toEqual({ calories: 1760 });
  });

  it.each([
    ["weightLoss", { calories: 1800, protein: 113, fat: 50, carbohydrates: 225 }],
    ["muscleGain", { calories: 2240, protein: 168, fat: 62, carbohydrates: 252 }],
    ["maintenance", { calories: 2000, protein: 150, fat: 67, carbohydrates: 200 }],
  ] as const)("calculRepartition : %s", async (objective, expected) => {
    expect(await calculRepartitionTool.invoke({ objective, calories: 2000 })).toEqual(expected);
  });

  it("calculNutrition", async () => {
    expect(await calculNutritionTool.invoke(woman)).toEqual({ calories: 1898, protein: 142, fat: 63, carbohydrates: 190 });
    expect(await calculNutritionTool.invoke(man)).toEqual({ calories: 2693, protein: 168, fat: 75, carbohydrates: 337 });
    expect(await calculNutritionTool.invoke({ ...man, objective: "muscleGain" })).toEqual({ calories: 3351, protein: 251, fat: 93, carbohydrates: 377 });
  });
});

describe("8.3 : les bornes", () => {
  it.each([
    ["age", 18, 100, 1],
    ["weight", 30, 300, 0.1],
    ["height", 120, 230, 0.1],
    ["activityLevel", 1.2, 2.4, 0.1],
  ])("%s : de %d à %d", (field, min, max, step) => {
    const accepts = (value: number) => Profile.safeParse({ ...woman, [field]: value }).success;
    expect([min, max].map(accepts)).toEqual([true, true]);
    expect([min - step, max + step, NaN].map(accepts)).toEqual([false, false, false]);
  });

  it("les outils refusent une taille en mètres et un âge à virgule", async () => {
    await expect(calculBmiTool.invoke({ weightKg: 70, heightCm: 1.75 })).rejects.toThrow("heightCm");
    await expect(calculMetabolismTool.invoke({ ...woman, age: 30.5 })).rejects.toThrow("age");
    await expect(calculNutritionTool.invoke({ ...woman, activityLevel: 1000 })).rejects.toThrow("activityLevel");
    await expect(calculRepartitionTool.invoke({ objective: "maintenance", calories: -1 })).rejects.toThrow("calories");
  });

  it("calculRepartition accepte les calories de tout profil permis", () => {
    const extremes = [calculMetabolism("female", 100, 30, 120), calculMetabolism("male", 18, 300, 230) * 2.4];
    for (const calories of extremes) expect(Calories.safeParse(calories).success).toBe(true);
  });
});
