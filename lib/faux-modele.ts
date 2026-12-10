import { randomUUID } from "node:crypto";
import { ReadableStream } from "node:stream/web";
import { setTimeout as sleep } from "node:timers/promises";
import { chooseAnswer } from "./faux-scenarios.js";

// Faux modèle : une fonction fetch locale qui répond au format OpenAI. Aucun port, aucun réseau.
// Le vrai client ChatOpenAI l'appelle comme il appellerait le fournisseur. Les réponses sont dans faux-scenarios.ts.

const DELAY_MS = 40; // attente simulée avant chaque fragment

// Une question qui contient ce mot casse le flux au deuxième fragment. Un vrai modèle ne connaît pas ce mot.
export const BREAK_WORD = "PANNE";

// Ce que le faux modèle a vu passer : sert à compter les appels et à vérifier l'annulation
export const fakeCalls: { sent: number; total: number; cancelled: boolean }[] = [];

export async function fakeFetch(_url: unknown, init?: RequestInit): Promise<Response> {
  const body = JSON.parse(String(init?.body));
  const signal = init?.signal ?? undefined;
  const answer = chooseAnswer(body);

  // Identifiants uniques : LangGraph remplace un message qui a le même
  const text = "text" in answer ? answer.text : null;
  const toolCalls =
    "toolCalls" in answer
      ? answer.toolCalls.map(({ name, args }) => ({
          id: `call_faux_${randomUUID()}`,
          type: "function",
          function: { name, arguments: JSON.stringify(args) },
        }))
      : undefined;
  const finish = toolCalls ? "tool_calls" : "stop";
  const base = { id: `chatcmpl-faux-${randomUUID()}`, created: Math.floor(Date.now() / 1000), model: body.model };

  // En flux : un fragment par appel d'outil, ou un fragment par mot
  const parts: object[] =
    toolCalls?.map((call, index) => ({ tool_calls: [{ index, ...call }] })) ??
    (text?.match(/\s*\S+/g) ?? []).map((content) => ({ content }));

  const call = { sent: 0, total: parts.length, cancelled: false };
  fakeCalls.push(call);
  signal?.addEventListener("abort", () => (call.cancelled = call.sent < call.total));
  const broken = String(body.messages.at(-1).content).includes(BREAK_WORD);

  if (!body.stream) {
    const delayMs = "delayMs" in answer ? answer.delayMs : undefined;
    await sleep(delayMs ?? DELAY_MS * parts.length, undefined, { signal });
    if (broken) return Response.json({ error: { message: "panne simulée" } }, { status: 400 });
    call.sent = parts.length;
    const message = { role: "assistant", content: text, tool_calls: toolCalls };
    const usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
    return Response.json({ ...base, object: "chat.completion", usage, choices: [{ index: 0, message, finish_reason: finish }] });
  }

  async function* events() {
    const encode = (data: string) => new TextEncoder().encode(`data: ${data}\n\n`);
    const event = (delta: object, finish_reason: string | null = null) =>
      encode(JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason }] }));
    for (const part of parts) {
      await sleep(DELAY_MS, undefined, { signal });
      if (broken && call.sent === 1) throw new Error("panne simulée au deuxième fragment");
      call.sent++;
      yield event({ role: "assistant", ...part });
    }
    yield event({}, finish);
    yield encode("[DONE]");
  }
  return new Response(ReadableStream.from(events()) as BodyInit, { headers: { "content-type": "text/event-stream" } });
}
