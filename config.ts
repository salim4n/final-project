import * as dotenv from "dotenv";
dotenv.config({ quiet: true }); // lit .env ; une variable déjà définie dans le terminal reste prioritaire

// Le vrai client ChatOpenAI parle à tous les fournisseurs. « faux » répond sans clé ni réseau (lib/faux-modele.ts).
export type LLMProvider = "deepseek" | "openai" | "faux";

export interface LLMTarget {
  provider: LLMProvider;
  model: string;
  apiKey: string;
  apiKeyEnv: string; // nom de la variable à remplir si la clé manque
  baseURL: string;
  // Champs ajoutés tels quels à la requête
  modelKwargs?: Record<string, unknown>;
}

const PROVIDERS: Record<LLMProvider, Omit<LLMTarget, "provider" | "apiKey">> = {
  deepseek: {
    model: "deepseek-flash",
    apiKeyEnv: "DEEPSEEK_API_KEY",
    baseURL: "https://api.deepseek.com",
    modelKwargs: { thinking: { type: "disabled" } }, // raisonnement coupé : le texte arrive tout de suite
  },
  openai: { model: "gpt-4.1-mini", apiKeyEnv: "OPENAI_API_KEY", baseURL: "https://api.openai.com/v1" },
  faux: { model: "faux-modele", apiKeyEnv: "", baseURL: "http://faux-modele.invalid/v1" },
};

const read = (name: string) => process.env[name]?.trim() ?? "";

// Une valeur d'exemple comme ---deepseek_api_key--- n'est pas une clé
function readKey(name: string): string {
  const value = read(name);
  return /^---.*---$/.test(value) ? "" : value;
}

function readProvider(): LLMProvider {
  if (process.argv.includes("--faux")) return "faux";
  const name = read("LLM_PROVIDER").toLowerCase() || "deepseek";
  if (Object.hasOwn(PROVIDERS, name)) return name as LLMProvider;
  console.warn(`[config] LLM_PROVIDER="${name}" inconnu (attendu : ${Object.keys(PROVIDERS).join(", ")}), "deepseek" utilisé.`);
  return "deepseek";
}

function readTarget(): LLMTarget {
  const provider = readProvider();
  const defaults = PROVIDERS[provider];
  if (provider === "faux") return { provider, ...defaults, apiKey: "faux" };
  return {
    provider,
    ...defaults,
    model: read("LLM_MODEL") || defaults.model,
    baseURL: read("LLM_BASE_URL") || defaults.baseURL,
    apiKey: readKey(defaults.apiKeyEnv),
  };
}

// Aucune erreur ici : importer ce fichier marche sans clé. On vérifie au moment de l'usage.
export const config = {
  llm: readTarget(),
  host: read("HOST") || "127.0.0.1", // ta machine seulement
  port: read("PORT") || "3000",
};
