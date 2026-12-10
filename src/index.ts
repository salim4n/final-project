import { randomUUID } from "node:crypto";
import { Hono, type Context } from "hono";
import { stream, streamSSE } from "hono/streaming";
import { z } from "zod";
import { CoachAgent, type AgentResult } from "../agent.js";
import { config } from "../config.js";
import { nutritionGraph } from "../graph.js";
import { chatPage } from "../lib/chat-page.js";
import { PublicError, toPublicError } from "../lib/errors.js";
import { createChatModel, describeModel, requireApiKey } from "../lib/model.js";
import { ContinueBody, CreateBody, DecisionsBody, MAX_LENGTH, readBody, readProfile } from "../lib/requests.js";
import { parsePort, runIfMain, startServer } from "../lib/server.js";
import { testPage } from "../lib/test-page.js";
import { Profile } from "../lib/tools/types.js";

export const app = new Hono();

// --- Le modèle -------------------------------------------------------------
// Le client est créé à l'usage : le serveur démarre même sans clé.
// Le signal annule l'appel au modèle quand le client part.

export async function callLLM(prompt: string, signal?: AbortSignal): Promise<string> {
  const llm = createChatModel({ temperature: 0.7 });
  const res = await llm.invoke(prompt, { signal });
  return res.text;
}

export async function* streamLLM(prompt: string, signal?: AbortSignal): AsyncGenerator<string> {
  const llm = createChatModel({ temperature: 0.7 });
  for await (const chunk of await llm.stream(prompt, { signal })) {
    if (chunk.text) yield chunk.text; // le premier et le dernier fragment sont souvent vides
  }
}

// --- La question -----------------------------------------------------------

const DEFAULT_QUESTION = "Réponds en français, qui est napoleon, raconte moi son histoire";

function readQuestion(q: string = DEFAULT_QUESTION): string {
  if (!q.trim()) throw new PublicError("Le paramètre q est vide : écris une question.", 400);
  if (q.length > MAX_LENGTH) throw new PublicError(`Le paramètre q dépasse ${MAX_LENGTH} caractères.`, 400);
  return q;
}

// --- Les routes ------------------------------------------------------------

// Aucun appel au modèle ici : cette route dit seulement que le serveur répond
app.get("/", (c) =>
  c.text(`Serveur prêt.

GET /invoke?q=...  réponse complète, en texte
GET /stream?q=...  réponse en flux, en texte
GET /sse?q=...     réponse en flux, en événements SSE
GET /test          page HTML qui lit /sse
GET /chat          page HTML pour parler à l'agent

POST /stream-agent-sse           nouvelle conversation
POST /continue-stream-agent-sse  message suivant
POST /approve-tools              décisions sur les outils demandés
GET  /agent-state?threadId=...   état d'une conversation

POST /nutrition-plan          plan d'une semaine, en JSON (peut durer plus d'une minute)
GET  /nutrition-plan/example  un profil d'exemple et les limites
`),
);

// Réponse complète : le client attend que le modèle ait tout écrit
app.get("/invoke", async (c) => {
  const q = readQuestion(c.req.query("q"));
  const message = await callLLM(q, c.req.raw.signal);
  return c.text(message);
});

// Flux HTTP : le texte part au fur et à mesure
app.get("/stream", (c) => {
  const q = readQuestion(c.req.query("q"));
  const signal = c.req.raw.signal;
  c.header("Content-Type", "text/plain; charset=utf-8");
  return stream(c, async (stream) => {
    try {
      for await (const token of streamLLM(q, signal)) {
        await stream.write(token);
      }
    } catch (error) {
      if (signal.aborted) return; // client parti : plus personne à prévenir
      // Le statut 200 est déjà parti : on ne peut plus annoncer une erreur HTTP.
      // On l'écrit donc dans le texte. Un programme la distingue mal de la réponse : /sse règle ce problème.
      await stream.write(`\n[flux interrompu] ${toPublicError(error).message}\n`);
    }
  });
});

// Server-Sent Events : chaque message a un nom. Le flux finit par done ou par error, jamais les deux.
app.get("/sse", (c) => {
  const q = readQuestion(c.req.query("q"));
  const signal = c.req.raw.signal;
  return streamSSE(c, async (stream) => {
    try {
      for await (const token of streamLLM(q, signal)) {
        await stream.writeSSE({ event: "token", data: token });
      }
      await stream.writeSSE({ event: "done", data: "" });
    } catch (error) {
      if (signal.aborted) return;
      await stream.writeSSE({ event: "error", data: toPublicError(error).message });
    }
  });
});

app.get("/test", (c) => c.html(testPage));

// --- L'agent ----------------------------------------------------------------

// Un flux par tour : thread-id, puis response ou needs-approval, puis done. En cas de panne : error, sans done.
// done veut dire « ce flux est fini ». Son contenu dit où en est la conversation : response ou approval.
// Si le client part, le tour en cours finit quand même : l'historique reste complet, et la pause protège
// les outils non approuvés. Le client retrouve le résultat avec /agent-state.
function agentSSE(c: Context, threadId: string, turn: () => Promise<AgentResult>) {
  return streamSSE(c, async (stream) => {
    try {
      await stream.writeSSE({ event: "thread-id", data: threadId });
      const result = await turn();
      if (result.status === "response") await stream.writeSSE({ event: "response", data: result.text });
      else await stream.writeSSE({ event: "needs-approval", data: JSON.stringify(result.toolCalls) });
      await stream.writeSSE({ event: "done", data: result.status });
    } catch (error) {
      await stream.writeSSE({ event: "error", data: toPublicError(error).message });
    }
  });
}

// Nouvelle conversation : le serveur choisit l'identifiant
app.post("/stream-agent-sse", async (c) => {
  const { message } = await readBody(c, CreateBody);
  const agent = CoachAgent.getInstance();
  const threadId = randomUUID();
  return agentSSE(c, threadId, () => agent.invoke(message, threadId));
});

// Message suivant dans la même conversation
app.post("/continue-stream-agent-sse", async (c) => {
  const { threadId, message } = await readBody(c, ContinueBody);
  const agent = CoachAgent.getInstance();
  await agent.check(threadId);
  return agentSSE(c, threadId, () => agent.invoke(message, threadId));
});

// Une décision par appel en attente : approve ou reject. Un même envoi peut mélanger les deux.
app.post("/approve-tools", async (c) => {
  const { threadId, decisions } = await readBody(c, DecisionsBody);
  const agent = CoachAgent.getInstance();
  await agent.check(threadId, decisions);
  return agentSSE(c, threadId, () => agent.decide(threadId, decisions));
});

app.get("/agent-state", async (c) => {
  const threadId = c.req.query("threadId");
  if (!threadId) throw new PublicError("Le paramètre threadId est obligatoire.", 400);
  return c.json(await CoachAgent.getInstance().getConversation(threadId));
});

app.get("/chat", (c) => c.html(chatPage));

// --- Le graphe nutritionnel ---------------------------------------------------

// Huit appels au modèle. La réponse part seulement quand le plan est complet et validé.
// Si le client part, le signal arrête le graphe et les appels en cours.
app.post("/nutrition-plan", async (c) => {
  const input = await readProfile(c);
  requireApiKey();
  const { finalResponse } = await nutritionGraph.invoke({ input }, { signal: c.req.raw.signal });
  return c.json(finalResponse);
});

app.get("/nutrition-plan/example", (c) => {
  const example: z.infer<typeof Profile> = {
    gender: "male",
    age: 30,
    weight: 75,
    height: 180,
    activityLevel: 1.5,
    objective: "muscleGain",
    dietType: "none",
    intolerances: "lactose",
  };
  return c.json({ usage: "Envoie example en JSON à POST /nutrition-plan", example, limits: z.toJSONSchema(Profile).properties });
});

// Erreur avant l'envoi de la réponse : un vrai statut HTTP et un message simple
app.onError((error, c) => {
  if (c.req.raw.signal.aborted) return c.body(null); // client parti : personne ne lira cette réponse
  const { message, status } = toPublicError(error);
  return c.text(message, status);
});

// --- Le démarrage ----------------------------------------------------------

runIfMain(import.meta.url, async () => {
  const { url } = await startServer(app, parsePort(config.port), config.host);
  console.log(`Serveur prêt : ${url}`);
  console.log(`Modèle : ${describeModel()}`);
});
