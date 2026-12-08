# Projet final : un serveur Hono et un agent nutritionnel

Branche `feat/agent-road`, leçons 8.1 à 8.4.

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
| `pnpm m8:agent` | Leçon 8.3 : deux conversations avec l'agent, dans le terminal (trois appels au vrai modèle) |
| `pnpm m8:agent:faux` | Les mêmes conversations avec le faux modèle |
| `pnpm m8:approbation` | Leçon 8.4 : une conversation avec approbations et refus, par les routes HTTP (plusieurs appels au vrai modèle) |
| `pnpm m8:approbation:faux` | Le même parcours avec le faux modèle |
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

## L'agent

`agent.ts` contient `CoachAgent`, un coach nutritionnel de démonstration. Il ne remplace pas un professionnel de santé.

`invoke(message, threadId)` et `decide(threadId, decisions)` rendent un de ces deux résultats :

- `{ status: "response", text }` : l'agent a répondu.
- `{ status: "approval", toolCalls }` : il demande un ou plusieurs outils et attend. Rien n'est exécuté.

Le plus simple pour l'essayer : `pnpm m8:serveur:faux`, puis ouvre `http://127.0.0.1:3000/chat` et écris « femme, 34 ans, 62 kg, 168 cm, je veux perdre du poids ».

### Routes de l'agent

| Route | Corps JSON | Réponse |
|---|---|---|
| `POST /stream-agent-sse` | `{ message }` | Crée une conversation, puis un flux |
| `POST /continue-stream-agent-sse` | `{ threadId, message }` | Un flux |
| `POST /approve-tools` | `{ threadId, decisions }` | Un flux : la suite, après approbation ou refus |
| `GET /agent-state?threadId=` | aucun | `{ threadId, status, messages, pending }` en JSON |
| `GET /chat` | aucun | Une page pour parler à l'agent |

`decisions` contient une décision pour chaque appel en attente, avec l'identifiant reçu. Un même envoi peut approuver un appel et en refuser un autre :

```json
[
  { "id": "call_1", "type": "approve" },
  { "id": "call_2", "type": "reject", "reason": "Pas maintenant" }
]
```

`status` vaut `running` (en cours), `approval` (approbation attendue) ou `ready` (prête pour un message).

### Événements d'un flux

| Événement | Contenu |
|---|---|
| `thread-id` | L'identifiant de la conversation, toujours en premier |
| `response` | La réponse complète, en texte |
| `needs-approval` | La liste JSON des appels demandés : `id`, `name`, `args` |
| `done` | Ce flux est fini. Contenu : `response`, ou `approval` si la conversation attend ta décision |
| `error` | Une panne, avec un message simple. Le flux se ferme sans `done` |

Après une approbation, l'agent peut demander un autre outil : tu reçois alors un nouveau `needs-approval`.

### Erreurs avant le flux

| Statut | Cause |
|---|---|
| 400 | Corps invalide, message vide ou trop long, deux décisions pour le même appel |
| 404 | Conversation inconnue |
| 409 | Message pendant une attente, décision périmée ou incomplète, conversation déjà en cours |
| 503 | Clé absente |

Si deux requêtes arrivent presque ensemble, la seconde peut recevoir son refus dans un événement `error`. Dans tous les cas, un outil approuvé n'est exécuté qu'une fois.

### Panne et départ du client

- **Panne du modèle après une approbation :** l'outil a déjà tourné et son résultat est gardé. Envoie un nouveau message pour continuer. L'outil n'est pas rejoué.
- **Client parti :** le tour en cours finit sur le serveur, outils déjà approuvés compris. Un outil non approuvé n'est jamais exécuté. Relis la conversation avec `/agent-state`.

### Limites

- Il n'y a pas d'authentification. L'identifiant de conversation n'est pas une autorisation : qui le connaît peut lire la conversation, la continuer et approuver des outils.
- La mémoire est dans le programme : elle disparaît au redémarrage.

Les outils sont dans `lib/tools/`. Les bornes du profil (âge, poids, taille, activité) sont dans `lib/tools/types.ts`. Elles écartent les erreurs de saisie, ce ne sont pas des seuils médicaux.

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
