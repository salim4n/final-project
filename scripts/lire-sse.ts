// Découpe le texte complet d'un flux SSE en événements
export function parseEvents(raw: string) {
  return raw.trimEnd().split("\n\n").map((block) => ({
    event: /^event: (.*)$/m.exec(block)?.[1] ?? "message",
    data: [...block.matchAll(/^data: ?(.*)$/gm)].map((match) => match[1]).join("\n"),
  }));
}
