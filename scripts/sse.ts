import { setTimeout as sleep } from "node:timers/promises";
import { config } from "../config.js";
import { BREAK_WORD, fakeCalls } from "../lib/faux-modele.js";
import { describeModel } from "../lib/model.js";
import { runIfMain, startServer } from "../lib/server.js";
import { app } from "../src/index.js";

// Leçon 8.2 : la même question sur les trois routes, puis un flux qui casse.
//   pnpm m8:sse:faux   sans clé, durées simulées
//   pnpm m8:sse        trois appels au vrai modèle

const QUESTION = "Explique en deux phrases ce qu'est un flux HTTP.";

// Appelle une route et mesure, côté client, le premier morceau reçu et la fin
async function measure(url: string) {
  const start = performance.now();
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} : ${await response.text()}`);
  const decoder = new TextDecoder();
  let firstMs: number | undefined;
  let text = "";
  for await (const chunk of response.body!) {
    firstMs ??= performance.now() - start;
    text += decoder.decode(chunk, { stream: true });
  }
  if (/^(event: error$|\[flux interrompu\])/m.test(text)) throw new Error(`Flux interrompu :\n${text}`);
  return { firstMs: firstMs ?? NaN, totalMs: performance.now() - start, text };
}

async function compareRoutes(url: string) {
  console.log(`\nQuestion : ${QUESTION}\n`);
  console.log("route     premier morceau       total");
  let raw = "";
  for (const route of ["/invoke", "/stream", "/sse"]) {
    const { firstMs, totalMs, text } = await measure(`${url}${route}?q=${encodeURIComponent(QUESTION)}`);
    console.log(`${route.padEnd(10)}${firstMs.toFixed(0).padStart(12)} ms${totalMs.toFixed(0).padStart(9)} ms`);
    raw = text; // la dernière route est /sse
  }
  console.log("\nÀ comparer : l'attente avant le premier morceau. Le flux ne rend pas le modèle plus rapide.");

  const events = raw.trimEnd().split("\n\n");
  console.log(`\nPremiers événements bruts de /sse, puis le dernier (${events.length} en tout) :\n`);
  console.log([...events.slice(0, 3), "[...]", events.at(-1)].join("\n\n"));
}

// Le même client que la page /test : il ferme sur done et sur error
async function showBreak(url: string) {
  console.log("\nUn flux qui casse au deuxième fragment :\n");
  const before = fakeCalls.length;
  const es = new EventSource(`${url}/sse?q=${BREAK_WORD}`);
  await new Promise<void>((resolve) => {
    const finish = () => (es.close(), resolve());
    es.addEventListener("token", (e) => console.log("token :", JSON.stringify(e.data)));
    es.addEventListener("done", () => (console.log("done"), finish()));
    es.addEventListener("error", (e) => (console.log("error :", (e as MessageEvent).data ?? "connexion coupée"), finish()));
  });
  console.log("\nOn attend 5 secondes : un EventSource resté ouvert se reconnecterait.");
  await sleep(5000);
  console.log(`Appels au modèle pour ce flux : ${fakeCalls.length - before}`);
}

runIfMain(import.meta.url, async () => {
  if (!config.llm.apiKey) throw new Error(describeModel());
  const { server, url } = await startServer(app, 0, "127.0.0.1");
  try {
    console.log(`Serveur : ${url}\nModèle : ${describeModel()}`);
    const fake = config.llm.provider === "faux";
    if (fake) console.log("Durées simulées : le faux modèle attend un temps fixe avant chaque fragment.");
    await compareRoutes(url);
    if (fake) await showBreak(url);
  } finally {
    server.close();
  }
});
