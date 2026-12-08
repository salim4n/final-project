import { afterEach, beforeEach, vi } from "vitest";

// Aucun réseau : fetch n'accepte que cette machine
const realFetch = globalThis.fetch;

beforeEach(() => {
  vi.stubGlobal("fetch", (url: any, init?: RequestInit) => {
    const { hostname } = new URL(String(url?.url ?? url));
    if (hostname !== "127.0.0.1") throw new Error(`appel externe interdit : ${hostname}`);
    return realFetch(url, init);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
