import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    setupFiles: ["tests/setup.ts"],
    testTimeout: 60_000, // certains tests lancent pnpm dans un vrai processus
    pool: "forks",
    poolOptions: { forks: { execArgv: ["--experimental-eventsource", "--disable-warning=UNDICI-ES"] } },
    // Définies ici, ces variables passent avant ton .env : aucun test ne lit ta clé
    env: {
      LLM_PROVIDER: "faux",
      LLM_MODEL: "",
      LLM_BASE_URL: "",
      DEEPSEEK_API_KEY: "",
      OPENAI_API_KEY: "",
      HOST: "",
      PORT: "",
      LANGSMITH_TRACING: "false",
      LANGSMITH_TRACING_V2: "false",
      LANGCHAIN_TRACING: "false",
      LANGCHAIN_TRACING_V2: "false",
    },
  },
});
