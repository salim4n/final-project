# Projet final : un serveur Hono qui parle à un modèle

Branche `startup`, leçons 8.1 et 8.2.

## Installer

Il faut Node 22 et pnpm.

```bash
pnpm install
cp .env.exemple .env
```

Mets ta clé dans `.env` (`DEEPSEEK_API_KEY` par défaut). Pas de clé ? Utilise les commandes qui finissent par `:faux` : un faux modèle répond avec un texte écrit d'avance, sans réseau.

## Commandes

| Commande | Ce qu'elle fait |
|---|---|
| `pnpm m8:serveur` | Leçon 8.1 : lance le serveur avec le vrai modèle |
| `pnpm m8:serveur:faux` | Le même serveur, avec le faux modèle |
| `pnpm m8:sse` | Leçon 8.2 : compare `/invoke`, `/stream` et `/sse` (trois appels au vrai modèle) |
| `pnpm m8:sse:faux` | La même comparaison avec le faux modèle, puis un flux qui casse |
| `pnpm dev` | Lance le serveur et le relance à chaque changement du code |
| `pnpm build`, puis `pnpm start` | Compile dans `dist/`, puis lance la version compilée |
| `pnpm test` | Lance les tests, sans clé ni réseau |
| `pnpm typecheck` | Vérifie les types de tout le projet |

## Routes

Le serveur écoute sur `http://127.0.0.1:3000`. `Ctrl+C` l'arrête.

| Route | Réponse |
|---|---|
| `GET /` | Un texte fixe, sans appel au modèle |
| `GET /invoke?q=` | La réponse complète, en texte |
| `GET /stream?q=` | La réponse en flux, en texte |
| `GET /sse?q=` | Des événements `token`, puis `done` ou `error` |
| `GET /test` | Une page qui lit `/sse` ; `/test?q=ta question` change la question |

Sans `q`, une question par défaut est envoyée. Un `q` vide ou de plus de 2 000 caractères donne une erreur 400.

Avec le faux modèle, une question qui contient `PANNE` casse le flux : essaie `/test?q=PANNE`.

`SSE-Guide.md` explique le format SSE et les pièges de `EventSource`.

## Variables

| Variable | Par défaut | Rôle |
|---|---|---|
| `LLM_PROVIDER` | `deepseek` | `deepseek`, `openai` ou `faux` |
| `DEEPSEEK_API_KEY`, `OPENAI_API_KEY` | aucune | La clé du fournisseur choisi |
| `LLM_MODEL` | `deepseek-flash` ou `gpt-4.1-mini` | Un autre modèle du fournisseur |
| `LLM_BASE_URL` | celle du fournisseur | Une autre adresse compatible avec l'API OpenAI |
| `PORT` | `3000` | Le port du serveur |
| `HOST` | `127.0.0.1` | L'adresse d'écoute |
| `LANGSMITH_TRACING` | `false` | `true` envoie les questions et les réponses à LangSmith |

Le serveur n'a pas d'authentification. Avec `HOST=0.0.0.0`, toute personne qui peut joindre ta machine peut utiliser ta clé.
