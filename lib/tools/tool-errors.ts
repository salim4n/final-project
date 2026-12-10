import { isGraphBubbleUp } from "@langchain/langgraph";
import { createMiddleware, ToolInvocationError, ToolMessage } from "langchain";
import { toPublicError } from "../errors.js";

// Un outil qui échoue ne fait pas tomber l'agent : le modèle reçoit un message et peut corriger.
// Sans ce middleware, LangChain 1.6.9 envoie aussi la pile d'erreur au modèle, avec les chemins du serveur.
export const toolErrorsMiddleware = createMiddleware({
  name: "ToolErrors",
  wrapToolCall: async (request, handler) => {
    try {
      return await handler(request);
    } catch (error) {
      if (isGraphBubbleUp(error)) throw error; // une pause de LangGraph n'est pas une panne
      const refused = ToolInvocationError.isInstance(error); // entrée refusée par Zod : le message dit quoi corriger
      const content = refused ? error.toolError.message : toPublicError(error).message;
      return new ToolMessage({ content, name: request.toolCall.name, tool_call_id: request.toolCall.id ?? "", status: "error" });
    }
  },
});
