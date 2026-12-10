import { AIMessage } from "langchain";
import { z } from "zod";
import { CoachAgent } from "../agent.js";
import { config } from "../config.js";
import { PublicError } from "../lib/errors.js";
import { describeModel } from "../lib/model.js";
import { runIfMain } from "../lib/server.js";

// Leçon 8.3 : l'agent, sa mémoire par conversation, et sa pause avant d'exécuter un outil.
//   pnpm m8:agent:faux   sans clé, réponses écrites d'avance
//   pnpm m8:agent        trois appels au vrai modèle ; c'est lui qui choisit de répondre ou de demander un outil

// Deux personnes fictives, deux fils
const NORA = "fil-nora";
const KARIM = "fil-karim";

const step = (title: string) => console.log(`\n--- ${title}`);
const show = (name: string, args: object) => `${name}(${JSON.stringify(args)})`;

// Envoie un message et affiche ce qui arrive : réponse, approbation attendue ou refus
async function send(agent: CoachAgent, threadId: string, message: string) {
  console.log(`[${threadId}] message : ${message}`);
  try {
    const result = await agent.invoke(message, threadId);
    if (result.status === "response") return console.log(`[${threadId}] RÉPONSE : ${result.text}`);
    console.log(`[${threadId}] APPROBATION ATTENDUE, outils demandés :`);
    for (const { name, args } of result.toolCalls) console.log(`  ${show(name, args)}`);
  } catch (error) {
    if (!(error instanceof PublicError && error.status === 409)) throw error;
    console.log(`[${threadId}] REFUSÉ (409) : ${error.message}`);
  }
}

// Affiche ce que la mémoire contient vraiment pour ce fil
async function showState(agent: CoachAgent, threadId: string) {
  const { messages, toolCalls } = await agent.getState(threadId);
  console.log(`[${threadId}] état enregistré :`);
  for (const message of messages) {
    const calls = AIMessage.isInstance(message) ? (message.tool_calls ?? []).map(({ name }) => `demande ${name}`) : [];
    console.log(`  ${message.type.padEnd(6)}${[message.text, ...calls].filter(Boolean).join(", ")}`);
  }
  const results = messages.filter(({ type }) => type === "tool").length;
  console.log(`  appels en attente : ${toolCalls.length}, résultats d'outils : ${results}`);
}

runIfMain(import.meta.url, async () => {
  if (!config.llm.apiKey) throw new Error(describeModel());
  console.log(`Modèle : ${describeModel()}`);
  const agent = CoachAgent.getInstance();

  step("1. Les outils et leurs arguments");
  for (const { name, schema } of agent.getTools()) {
    console.log(`${name} : ${Object.keys(z.toJSONSchema(schema).properties ?? {}).join(", ")}`);
  }

  step("2. Demande complète");
  await send(agent, NORA, "Calcule mon IMC et mon métabolisme : femme, 34 ans, 62 kg, 168 cm.");
  await showState(agent, NORA);

  step("3. Un nouveau message dans le même fil");
  // Si le modèle n'a pas demandé d'outil, il n'y a pas d'attente : on n'envoie rien de plus
  if ((await agent.getState(NORA)).toolCalls.length > 0) await send(agent, NORA, "Alors ?");
  else console.log("Pas d'approbation en attente cette fois.");

  step("4. Demande incomplète, dans un autre fil");
  await send(agent, KARIM, "Calcule mon métabolisme de base : je pèse 80 kg.");

  step("5. Ce que le second fil connaît");
  await send(agent, KARIM, "Que sais-tu de moi ?");
  await showState(agent, KARIM);
});
