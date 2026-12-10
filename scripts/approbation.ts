import type { Conversation, ToolCallRequest } from "../agent.js";
import { config } from "../config.js";
import { describeModel } from "../lib/model.js";
import type { Decision } from "../lib/requests.js";
import { runIfMain, startServer } from "../lib/server.js";
import { app } from "../src/index.js";
import { parseEvents } from "./lire-sse.js";

// Leçon 8.4 : création, pause, approbation ou refus, puis suite, par les vraies routes HTTP.
//   pnpm m8:approbation:faux   sans clé, réponses écrites d'avance
//   pnpm m8:approbation        plusieurs appels au vrai modèle ; on suit ce qu'il demande

const MAX_TURNS = 4; // un vrai modèle pourrait redemander des outils sans fin

const step = (title: string) => console.log(`\n--- ${title}`);

// Envoie une requête, affiche les événements reçus et rend ce qu'il faut pour la suite
async function post(url: string, path: string, body: object) {
  console.log(`\nPOST ${path}`);
  const response = await fetch(url + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  if (response.status >= 500) throw new Error(text);
  let threadId = "";
  let pending: ToolCallRequest[] = [];
  if (!response.ok) console.log(`  ${response.status} : ${text}`);
  else {
    for (const { event, data } of parseEvents(text)) {
      console.log(`  ${event.padEnd(15)}${data}`);
      if (event === "error") throw new Error("Le flux s'est arrêté sur une erreur.");
      if (event === "thread-id") threadId = data;
      if (event === "needs-approval") pending = JSON.parse(data);
    }
  }
  return { threadId, pending };
}

// Répond à chaque demande d'outil, tant qu'il y en a
async function answerAll(url: string, threadId: string, pending: ToolCallRequest[], answer: (id: string) => Decision) {
  for (let turn = 1; pending.length > 0; turn++) {
    if (turn > MAX_TURNS) throw new Error(`Le modèle demande encore un outil après ${MAX_TURNS} décisions : on s'arrête.`);
    const decisions = pending.map(({ id }) => answer(id));
    console.log(`Décision : ${pending.map(({ name }, i) => `${decisions[i].type} ${name}`).join(", ")}`);
    ({ pending } = await post(url, "/approve-tools", { threadId, decisions }));
  }
}

runIfMain(import.meta.url, async () => {
  if (!config.llm.apiKey) throw new Error(describeModel());
  const { server, url } = await startServer(app, 0, "127.0.0.1");
  try {
    console.log(`Serveur : ${url}\nModèle : ${describeModel()}`);

    step("1. Nouvelle conversation : on approuve chaque demande");
    const message =
      "Calcule mon métabolisme de base, puis répartis ces calories selon mon objectif : femme, 34 ans, 62 kg, 168 cm, je veux perdre du poids.";
    const { threadId, pending } = await post(url, "/stream-agent-sse", { message });
    await answerAll(url, threadId, pending, (id) => ({ id, type: "approve" }));

    step("2. Même conversation : on refuse la nouvelle demande");
    const next = await post(url, "/continue-stream-agent-sse", { threadId, message: "Refais le calcul du métabolisme avec 65 kg." });
    await answerAll(url, threadId, next.pending, (id) => ({ id, type: "reject", reason: "Je préfère attendre." }));

    step("3. L'état de la conversation");
    const state = (await (await fetch(`${url}/agent-state?threadId=${threadId}`)).json()) as Conversation;
    console.log(`statut : ${state.status}, appels en attente : ${state.pending.length}`);
    for (const { role, text, toolCalls = [] } of state.messages) {
      console.log(`  ${role.padEnd(10)}${[text, ...toolCalls.map(({ name }) => `demande ${name}`)].filter(Boolean).join(", ")}`);
    }

    step("4. Un identifiant inventé ne crée pas de conversation");
    await post(url, "/continue-stream-agent-sse", { threadId: "inconnu", message: "Bonjour" });
  } finally {
    server.close();
  }
});
