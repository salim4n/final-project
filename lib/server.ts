import { realpathSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { serve, type ServerType } from "@hono/node-server";
import type { Hono } from "hono";

// Lit PORT : un nombre entier entre 1 et 65535
export function parsePort(value: string): number {
  const port = Number(value);
  if (!/^\d+$/.test(value) || port < 1 || port > 65535) {
    throw new Error(`PORT="${value}" est invalide : choisis un nombre entier entre 1 et 65535.`);
  }
  return port;
}

// Ouvre le port et rend l'adresse. Le port 0 demande un port libre au système.
export function startServer(app: Hono, port: number, hostname: string): Promise<{ server: ServerType; url: string }> {
  return new Promise((resolve, reject) => {
    const server = serve({ fetch: app.fetch, port, hostname }, (info: AddressInfo) => {
      resolve({ server, url: `http://${hostname.includes(":") ? `[${hostname}]` : hostname}:${info.port}` });
    });
    server.once("error", (error: NodeJS.ErrnoException) => {
      const busy = `Le port ${port} est déjà utilisé. Arrête l'autre programme, ou change PORT dans .env.`;
      reject(new Error(error.code === "EADDRINUSE" ? busy : `Impossible d'écouter sur ${hostname}:${port} (${error.code}).`));
    });
  });
}

// Lance main seulement si le fichier est exécuté directement : l'importer ne lance rien.
// Une erreur donne un message clair et le code 1.
export function runIfMain(moduleUrl: string, main: () => Promise<void>) {
  if (!process.argv[1] || fileURLToPath(moduleUrl) !== realpathSync(process.argv[1])) return;
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
