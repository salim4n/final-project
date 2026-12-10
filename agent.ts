import { Command, MemorySaver } from "@langchain/langgraph";
import { AIMessage, createAgent, humanInTheLoopMiddleware, type BaseMessage, type HITLResponse, type InterruptOnConfig } from "langchain";
import { PublicError } from "./lib/errors.js";
import { createChatModel } from "./lib/model.js";
import type { Decision } from "./lib/requests.js";
import {
  calculBmiTool,
  calculMetabolismTool,
  calculNutritionTool,
  calculRepartitionTool,
  generateDailyMealsTool,
  generateGroceryListTool,
} from "./lib/tools/agent-tools.js";
import { toolErrorsMiddleware } from "./lib/tools/tool-errors.js";

const SYSTEM_PROMPT = `Tu es un coach nutritionnel de démonstration. Réponds en français, en phrases courtes.
Fais les calculs avec les outils, jamais de tête. S'il manque une donnée, demande-la : ne l'invente pas.
Propose des repas et des courses seulement avec les outils. Si un outil échoue, dis pourquoi et n'invente pas de résultat.
Après des repas, rappelle que le respect du régime et des allergies n'est pas vérifié.
Ne donne pas de conseil médical : pour une question de santé, renvoie vers un professionnel.`;

const tools = [
  calculBmiTool,
  calculMetabolismTool,
  calculRepartitionTool,
  calculNutritionTool,
  generateDailyMealsTool,
  generateGroceryListTool,
];
const toolNames: string[] = tools.map(({ name }) => name);

// Chaque outil attend une décision humaine : approuver ou refuser
const decision: InterruptOnConfig = { allowedDecisions: ["approve", "reject"] };
const interruptOn = Object.fromEntries(toolNames.map((name) => [name, decision]));

export interface ToolCallRequest {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

// Soit l'agent a répondu, soit il attend une approbation
export type AgentResult = { status: "response"; text: string } | { status: "approval"; toolCalls: ToolCallRequest[] };

// Ce qu'une interface a besoin de savoir d'une conversation
export interface Conversation {
  threadId: string;
  status: "running" | "approval" | "ready"; // en cours, approbation attendue, prête pour un message
  messages: { role: "user" | "assistant" | "tool"; text: string; toolCalls?: ToolCallRequest[] }[];
  pending: ToolCallRequest[];
}

export class CoachAgent {
  private static instance?: CoachAgent;
  private readonly running = new Set<string>();

  private readonly graph = createAgent({
    model: createChatModel({ temperature: 0.7 }),
    tools,
    systemPrompt: SYSTEM_PROMPT,
    checkpointer: new MemorySaver(), // en mémoire : tout disparaît au redémarrage
    middleware: [humanInTheLoopMiddleware({ interruptOn }), toolErrorsMiddleware],
  });

  // Créé au premier appel : importer ce fichier ne demande pas de clé
  static getInstance(): CoachAgent {
    return (CoachAgent.instance ??= new CoachAgent());
  }

  getTools() {
    return tools;
  }

  async invoke(message: string, threadId: string): Promise<AgentResult> {
    return this.exclusive(threadId, async () => {
      refuseIfWaiting((await this.getState(threadId)).toolCalls);
      await this.graph.invoke({ messages: [{ role: "user", content: message }] }, this.thread(threadId));
      return this.readResult(threadId);
    });
  }

  // Reprend après la pause. Si le modèle demande encore un outil, le résultat est de nouveau « approval ».
  async decide(threadId: string, decisions: Decision[]): Promise<AgentResult> {
    return this.exclusive(threadId, async () => {
      const resume = toResume((await this.getState(threadId)).toolCalls, decisions);
      await this.graph.invoke(new Command({ resume }), this.thread(threadId));
      return this.readResult(threadId);
    });
  }

  // À appeler avant d'ouvrir un flux : une erreur connue part alors avec un vrai statut HTTP.
  // invoke et decide vérifient encore, car une autre requête peut passer entre les deux.
  async check(threadId: string, decisions?: Decision[]) {
    const { status, pending } = await this.getConversation(threadId);
    if (status === "running") throw busy();
    if (decisions) toResume(pending, decisions);
    else refuseIfWaiting(pending);
  }

  async getConversation(threadId: string): Promise<Conversation> {
    const { messages, toolCalls } = await this.getState(threadId);
    const running = this.running.has(threadId);
    if (messages.length === 0 && !running) throw new PublicError("Conversation inconnue.", 404);
    return {
      threadId,
      status: running ? "running" : toolCalls.length > 0 ? "approval" : "ready",
      messages: messages.map((message) => {
        if (message.type === "human") return { role: "user", text: message.text };
        if (message.type === "tool") return { role: "tool", text: message.text };
        return { role: "assistant", text: message.text, toolCalls: readToolCalls(message) };
      }),
      pending: running ? [] : toolCalls,
    };
  }

  // L'état enregistré du fil : ses messages, et les appels d'outils qui attendent une décision
  async getState(threadId: string) {
    const { values, tasks } = await this.graph.graph.getState(this.thread(threadId));
    const messages: BaseMessage[] = values.messages ?? []; // vide pour un fil inconnu
    const paused = tasks.some(({ interrupts }) => interrupts.length > 0);
    // Un outil inventé par le modèle n'est pas soumis à approbation : LangChain lui renvoie une erreur
    const toolCalls = paused ? readToolCalls(messages.at(-1)).filter(({ name }) => toolNames.includes(name)) : [];
    return { messages, toolCalls };
  }

  private async readResult(threadId: string): Promise<AgentResult> {
    const { messages, toolCalls } = await this.getState(threadId);
    if (toolCalls.length > 0) return { status: "approval", toolCalls };
    return { status: "response", text: messages.at(-1)?.text ?? "" };
  }

  // Le fil sépare les conversations
  private thread(threadId: string) {
    if (!threadId.trim()) throw new PublicError("L'identifiant de conversation est vide.", 400);
    return { configurable: { thread_id: threadId } };
  }

  // Une seule exécution à la fois par fil : deux messages envoyés ensemble mélangeraient l'historique
  private async exclusive<T>(threadId: string, work: () => Promise<T>): Promise<T> {
    if (this.running.has(threadId)) throw busy();
    this.running.add(threadId);
    try {
      return await work();
    } finally {
      this.running.delete(threadId);
    }
  }
}

const busy = () => new PublicError("Cette conversation est déjà en cours de traitement.", 409);

function refuseIfWaiting(pending: ToolCallRequest[]) {
  if (pending.length === 0) return;
  throw new PublicError("Une approbation est en attente dans cette conversation : réponds-y avant d'envoyer un message.", 409);
}

function readToolCalls(message?: BaseMessage): ToolCallRequest[] {
  if (!AIMessage.isInstance(message)) return [];
  return (message.tool_calls ?? []).map(({ id, name, args }) => ({ id: id ?? "", name, args }));
}

// Associe chaque décision à son appel. LangChain attend une liste dans l'ordre des appels, sans identifiant.
function toResume(pending: ToolCallRequest[], decisions: Decision[]): HITLResponse {
  if (pending.length === 0) throw new PublicError("Aucune approbation n'est en attente dans cette conversation.", 409);
  const byId = new Map(decisions.map((decision) => [decision.id, decision]));
  if (byId.size !== decisions.length) throw new PublicError("Un appel a reçu plusieurs décisions.", 400);
  if (byId.size !== pending.length || pending.some(({ id }) => !byId.has(id))) {
    throw new PublicError("Il faut une décision pour chaque appel en attente, et pour eux seulement. Relis l'état de la conversation.", 409);
  }
  return {
    decisions: pending.map(({ id }) => {
      const decision = byId.get(id)!;
      if (decision.type === "approve") return { type: "approve" };
      const reason = decision.reason ? ` Raison : ${decision.reason}` : "";
      return { type: "reject", message: `L'utilisateur a refusé cet outil. Il n'a pas été exécuté.${reason}` };
    }),
  };
}
