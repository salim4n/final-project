import { randomUUID } from "node:crypto";
import { ReadableStream } from "node:stream/web";
import { setTimeout as sleep } from "node:timers/promises";

// Faux modèle : une fonction fetch locale qui répond au format OpenAI. Aucun port, aucun réseau.
// Le vrai client ChatOpenAI l'appelle comme il appellerait le fournisseur.

const DELAY_MS = 40; // attente simulée avant chaque fragment

// Une question qui contient ce mot casse le flux au deuxième fragment. Un vrai modèle ne connaît pas ce mot.
export const BREAK_WORD = "PANNE";

// Ce que le faux modèle a vu passer : sert à compter les appels et à vérifier l'annulation
export const fakeCalls: { sent: number; total: number; cancelled: boolean }[] = [];

function writeAnswer(question: string): string[] {
  const text =
    "[Faux modèle] Cette réponse est écrite d'avance.\n" +
    `Ta question : « ${question.slice(0, 80)} ».\n` +
    "Un vrai modèle te répondrait ici. Le parcours reste le même : requête, route, fonction, modèle, réponse.";
  return text.match(/\s*\S+/g) ?? []; // un fragment par mot
}

export async function fakeFetch(_url: unknown, init?: RequestInit): Promise<Response> {
  const body = JSON.parse(String(init?.body));
  const signal = init?.signal ?? undefined;
  const question = String(body.messages.at(-1).content);
  const parts = writeAnswer(question);
  const call = { sent: 0, total: parts.length, cancelled: false };
  fakeCalls.push(call);
  signal?.addEventListener("abort", () => (call.cancelled = call.sent < call.total));

  const broken = question.includes(BREAK_WORD);
  // Identifiant unique : LangGraph remplace un message qui a le même
  const base = { id: `chatcmpl-faux-${randomUUID()}`, created: Math.floor(Date.now() / 1000), model: body.model };
  const usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };

  if (!body.stream) {
    await sleep(DELAY_MS * parts.length, undefined, { signal });
    if (broken) return Response.json({ error: { message: "panne simulée" } }, { status: 400 });
    call.sent = parts.length;
    const message = { role: "assistant", content: parts.join("") };
    return Response.json({ ...base, object: "chat.completion", usage, choices: [{ index: 0, message, finish_reason: "stop" }] });
  }

  async function* events() {
    const encode = (data: string) => new TextEncoder().encode(`data: ${data}\n\n`);
    const event = (delta: object, finish_reason: string | null = null) =>
      encode(JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason }] }));
    for (const content of parts) {
      await sleep(DELAY_MS, undefined, { signal });
      if (broken && call.sent === 1) throw new Error("panne simulée au deuxième fragment");
      call.sent++;
      yield event({ role: "assistant", content });
    }
    yield event({}, "stop");
    yield encode("[DONE]");
  }
  return new Response(ReadableStream.from(events()) as BodyInit, { headers: { "content-type": "text/event-stream" } });
}
