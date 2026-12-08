import { Hono } from "hono";
import { stream, streamSSE } from "hono/streaming";
import { config } from "../config.js";
import { PublicError, toPublicError } from "../lib/errors.js";
import { createChatModel, describeModel } from "../lib/model.js";
import { parsePort, runIfMain, startServer } from "../lib/server.js";
import { testPage } from "../lib/test-page.js";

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
const MAX_LENGTH = 2000;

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
