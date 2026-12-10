// Ce que le faux modèle répond. Tout est écrit d'avance et choisi avec des règles simples, d'après la conversation.

export interface FakeMessage {
  role: string;
  content: string;
}

export type FakeAnswer = { text: string } | { toolCalls: { name: string; args: object }[] };

export function chooseAnswer(messages: FakeMessage[], hasTools: boolean): FakeAnswer {
  return hasTools ? answerAsCoach(messages) : answerSimply(messages.at(-1)!.content);
}

// Leçons 8.1 et 8.2 : un modèle sans outil
function answerSimply(question: string): FakeAnswer {
  return {
    text:
      "[Faux modèle] Cette réponse est écrite d'avance.\n" +
      `Ta question : « ${question.slice(0, 80)} ».\n` +
      "Un vrai modèle te répondrait ici. Le parcours reste le même : requête, route, fonction, modèle, réponse.",
  };
}

// Leçon 8.3 : l'agent. Il lit tout l'historique reçu, comme un vrai modèle.
function answerAsCoach(messages: FakeMessage[]): FakeAnswer {
  const last = messages.at(-1)!;
  if (last.role === "tool") {
    const results = messages.slice(messages.findLastIndex(({ role }) => role === "assistant") + 1);
    return { text: `[Faux modèle] Résultats des outils : ${results.map(({ content }) => content).join(" ; ")}` };
  }

  const userTexts = messages.filter(({ role }) => role === "user").map(({ content }) => content);
  const known = readProfile(userTexts.join("\n"));

  // Aucune donnée dans ce message : il dit ce que le fil lui a appris
  if (Object.keys(readProfile(last.content)).length === 0) {
    const facts = Object.values(known).map(({ text }) => text).join(", ");
    return { text: `[Faux modèle] Ce que je sais de toi dans cette conversation : ${facts || "rien"}.` };
  }

  const { gender, age, weight, height } = known;
  if (gender && age && weight && height) {
    return {
      toolCalls: [
        { name: "calculBmi", args: { weightKg: weight.value, heightCm: height.value } },
        { name: "calculMetabolism", args: { gender: gender.value, age: age.value, weight: weight.value, height: height.value } },
      ],
    };
  }
  const missing = [!gender && "ton sexe", !age && "ton âge", !weight && "ton poids", !height && "ta taille"].filter(Boolean);
  return { text: `[Faux modèle] Il me manque : ${missing.join(", ")}.` };
}

// Lit « femme », « 34 ans », « 62,5 kg » et « 168 cm ». La dernière valeur donnée compte.
function readProfile(text: string) {
  const find = <T>(pattern: RegExp, convert: (match: string) => T) => {
    const match = [...text.matchAll(pattern)].at(-1);
    return match && { text: match[0], value: convert(match[1]) };
  };
  const toNumber = (match: string) => Number(match.replace(",", "."));
  const profile = {
    gender: find(/\b(femme|homme)\b/gi, (match) => (match.toLowerCase() === "femme" ? "female" : "male")),
    age: find(/(\d+) ans\b/g, toNumber),
    weight: find(/(\d+(?:[.,]\d+)?) kg\b/g, toNumber),
    height: find(/(\d+(?:[.,]\d+)?) cm\b/g, toNumber),
  };
  return Object.fromEntries(Object.entries(profile).filter(([, found]) => found)) as Partial<typeof profile>;
}
