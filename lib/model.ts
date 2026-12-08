import { ChatOpenAI, type ChatOpenAIFields } from "@langchain/openai";
import { config } from "../config.js";
import { PublicError } from "./errors.js";
import { fakeFetch } from "./faux-modele.js";

// Toutes les requêtes envoyées au modèle par ce programme, nouvelles tentatives comprises
export const modelCalls = { count: 0 };

// Sans clé : une erreur claire, avant de commencer un travail qui a besoin du modèle
export function requireApiKey() {
  if (!config.llm.apiKey) throw new PublicError(describeModel(), 503);
}

// Un seul endroit pour créer le client. Fournisseur, modèle, clé et adresse viennent de config.ts.
export function createChatModel(options: ChatOpenAIFields = {}): ChatOpenAI {
  const { provider, model, apiKey, baseURL, modelKwargs } = config.llm;
  requireApiKey();
  const send = provider === "faux" ? fakeFetch : fetch;
  const countedFetch: typeof fetch = (url, init) => {
    modelCalls.count++;
    return send(url, init);
  };
  return new ChatOpenAI({
    model,
    apiKey,
    modelKwargs,
    maxRetries: 2, // la valeur par défaut, 6, fait attendre longtemps en cas de panne
    ...options,
    configuration: { baseURL, fetch: countedFetch },
  });
}

// Pour le terminal : quel modèle va répondre ?
export function describeModel(): string {
  const { provider, model, apiKey, apiKeyEnv } = config.llm;
  if (provider === "faux") return "faux modèle (réponses écrites d'avance, sans clé ni réseau)";
  if (!apiKey) return `clé absente : mets ${apiKeyEnv} dans .env, ou utilise une commande qui finit par :faux`;
  return `${model} (${provider})`;
}
