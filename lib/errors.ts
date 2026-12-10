import { OpenAIClient } from "@langchain/openai";

type ErrorStatus = 400 | 404 | 409 | 500 | 502 | 503;

// Une erreur dont le message est écrit pour le client
export class PublicError extends Error {
  constructor(message: string, readonly status: ErrorStatus) {
    super(message);
  }
}

// Toute autre erreur : le détail va au journal du serveur, le client reçoit un message simple
export function toPublicError(error: unknown): PublicError {
  if (error instanceof PublicError) return error;
  console.error("[erreur]", error instanceof Error ? error.stack : error);
  // 502 : la panne vient du fournisseur. LangChain remplace l'erreur de délai d'OpenAI par une erreur nommée TimeoutError.
  const fromProvider = error instanceof OpenAIClient.APIError || (error instanceof Error && error.name === "TimeoutError");
  const status = fromProvider ? 502 : 500;
  return new PublicError("La réponse n'a pas pu être produite. Le détail est dans le journal du serveur.", status);
}
