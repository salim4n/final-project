import { spawn } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";

// Lance une commande du projet dans un vrai processus
export function run(args: string[], env: Record<string, string> = {}) {
  const child = spawn(args[0], args.slice(1), { env: { ...process.env, ...env }, detached: true });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (output += data));
  const code = new Promise<number | null>((resolve) => child.on("close", resolve));
  return {
    code,
    output: () => output,
    async waitFor(text: string) {
      for (let i = 0; i < 600 && !output.includes(text); i++) await new Promise((r) => setTimeout(r, 50));
      if (!output.includes(text)) throw new Error(`« ${text} » absent de la sortie :\n${output}`);
    },
    // pnpm lance tsx, qui lance node : on arrête tout le groupe
    async stop() {
      try {
        process.kill(-child.pid!, "SIGTERM");
      } catch {} // déjà arrêté
      await code;
    },
  };
}

export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

export const noStack = /^\s+at /m;
