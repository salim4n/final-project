import { MemorySaver } from "@langchain/langgraph";
import { AIMessage, createAgent, humanInTheLoopMiddleware, type BaseMessage, type InterruptOnConfig } from "langchain";
import { PublicError } from "./lib/errors.js";
import { createChatModel } from "./lib/model.js";
import { calculBmiTool, calculMetabolismTool, calculNutritionTool, calculRepartitionTool } from "./lib/tools/agent-tools.js";
import { toolErrorsMiddleware } from "./lib/tools/tool-errors.js";

const SYSTEM_PROMPT = `Tu es un coach nutritionnel de démonstration. Réponds en français, en phrases courtes.
Fais les calculs avec les outils, jamais de tête. S'il manque une donnée, demande-la : ne l'invente pas.
Ne donne pas de conseil médical : pour une question de santé, renvoie vers un professionnel.`;

const tools = [calculBmiTool, calculMetabolismTool, calculRepartitionTool, calculNutritionTool];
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
      const { toolCalls } = await this.getState(threadId);
      if (toolCalls.length > 0) {
        throw new PublicError("Une approbation est en attente dans cette conversation : réponds-y avant d'envoyer un message.", 409);
      }
      await this.graph.invoke({ messages: [{ role: "user", content: message }] }, this.thread(threadId));
      return this.readResult(threadId);
    });
  }

  // L'état enregistré du fil : ses messages, et les appels d'outils qui attendent une décision
  async getState(threadId: string) {
    const { values, tasks } = await this.graph.graph.getState(this.thread(threadId));
    const messages: BaseMessage[] = values.messages ?? []; // vide pour un fil inconnu
    const last = messages.at(-1);
    const paused = tasks.some(({ interrupts }) => interrupts.length > 0);
    const requested = paused && AIMessage.isInstance(last) ? (last.tool_calls ?? []) : [];
    const toolCalls: ToolCallRequest[] = requested
      .filter(({ name }) => toolNames.includes(name)) // un outil inventé par le modèle n'est pas soumis à approbation
      .map(({ id, name, args }) => ({ id: id ?? "", name, args }));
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
    if (this.running.has(threadId)) throw new PublicError("Cette conversation traite déjà un message.", 409);
    this.running.add(threadId);
    try {
      return await work();
    } finally {
      this.running.delete(threadId);
    }
  }
}
