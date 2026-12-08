# Projet final : un serveur Hono et un agent nutritionnel

Branche `feat/graph-nutrition`, leçons 8.1 à 8.6.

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
| `pnpm m8:outils` | Leçon 8.5 : contrôle de trois réponses, puis repas et liste de courses par l'agent (plusieurs appels au vrai modèle) |
| `pnpm m8:outils:faux` | Le même parcours avec le faux modèle |
| `pnpm m8:plan` | Leçon 8.6 : le graphe nutritionnel, étape par étape (huit appels au vrai modèle) |
| `pnpm m8:plan:faux` | Le même parcours avec le faux modèle, aux durées simulées, puis un jour qui échoue |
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

## Les outils

Chaque outil attend ton approbation.

| Outil | Rôle | Appelle un modèle |
|---|---|---|
| `calculBmi`, `calculMetabolism`, `calculRepartition`, `calculNutrition` | Des calculs | Non |
| `generateDailyMeals` | Les repas d'une journée | Oui, une fois |
| `generateGroceryList` | La liste de courses de ces repas | Oui, une fois |

Les bornes du profil (âge, poids, taille, activité) sont dans `lib/tools/types.ts`. Elles écartent les erreurs de saisie, ce ne sont pas des seuils médicaux.

### Le contrôle des réponses

`lib/tools/ask-json.ts` fait l'appel interne et contrôle la réponse, dans cet ordre :

1. Elle est entière : pas coupée par la limite de tokens, pas vide.
2. C'est du JSON. On demande `response_format: { type: "json_object" }`, que DeepSeek et OpenAI acceptent.
3. Elle a la bonne forme (Zod).
4. Son contenu répond à la demande (`lib/tools/meals.ts`) : petit-déjeuner présent ou absent comme demandé, calories à 15 % près de la cible, liste de courses non vide.

Sinon, l'outil échoue avec la raison. Le code ne répare pas la réponse et n'invente pas de plan.

Pour le voir dans `/chat` avec le faux modèle, écris « Mes repas du jour INCOMPLET », puis approuve.

### Ce qui n'est pas vérifié

- **Le régime et les allergies.** Ils sont transmis au modèle, mais le code ne contrôle pas les ingrédients. Une recherche de mots en raterait. En cas d'allergie, contrôle chaque ingrédient.
- **Les calories de chaque plat.** Le code additionne les nombres donnés par le modèle. Il ne les recalcule pas depuis les ingrédients.

### Le nombre d'appels

Approuver un outil qui génère coûte un appel interne, puis un appel de l'agent pour lire le résultat. L'appel interne n'est jamais relancé tout seul (`maxRetries: 0`). Les appels de l'agent peuvent l'être deux fois en cas de panne du fournisseur (`maxRetries: 2` dans `lib/model.ts`). `pnpm m8:outils` compte les requêtes réellement envoyées.

`research/` contient d'anciens essais de réglages, hors leçon : lis `research/README.md`.

## Le graphe nutritionnel

Avec l'agent, le modèle choisit la suite. Ici, l'ordre est fixé par le code, dans `lib/node/nutrition-graph.ts`.

```mermaid
flowchart LR
  A[calculateMacros<br/>calcul] --> B[generateWeeklyMeals<br/>7 appels en parallèle]
  B --> C[generateGroceryList<br/>1 appel]
  C --> D[assembleFinalResponse<br/>validation]
```

Les nœuds et les outils de l'agent utilisent les mêmes fonctions (`lib/tools/generate.ts`), donc les mêmes contrôles.

| Route | Réponse |
|---|---|
| `GET /nutrition-plan/example` | Un profil d'exemple et les limites de chaque champ |
| `POST /nutrition-plan` | Le plan en JSON : `macronutrients`, `weeklyMealPlan`, `groceryList`, `repeatedMeals`, `summary`, `warning` |

```bash
curl http://127.0.0.1:3000/nutrition-plan -H "Content-Type: application/json" -d '{
  "gender": "male", "age": 30, "weight": 75, "height": 180, "activityLevel": 1.5,
  "objective": "muscleGain", "dietType": "none", "intolerances": "lactose"
}'
```

Les erreurs sont du texte, comme sur les autres routes :

| Statut | Cause |
|---|---|
| 400 | Profil invalide (les champs sont nommés, sans leurs valeurs), ou cible hors de 1 200 à 5 000 kcal par jour |
| 502 | Modèle en panne ou réponse refusée. L'étape est nommée, par exemple « jeudi » |
| 503 | Clé absente |
| 500 | Erreur du programme |

La plage de 1 200 à 5 000 kcal est une prudence du programme, pas un avis médical.

### Quand un jour échoue

Le plan entier est refusé. Le code arrête les autres jours et ne demande pas la liste de courses. Rien n'est relancé tout seul. Les appels déjà partis peuvent être facturés.

Pour le voir avec le faux modèle, mets `INCOMPLET` dans `intolerances`.

### La durée

- La réponse part d'un coup, à la fin. Elle peut prendre plus d'une minute.
- Chaque appel au modèle a 120 secondes au plus. Les jours partent ensemble, puis vient la liste : environ 4 minutes au pire.
- Le serveur Node ne coupe pas une réponse lente. Le `fetch` de Node attend les en-têtes 5 minutes par défaut. Un proxy ou un hébergeur peut couper plus tôt : vérifie son délai.
- Si le client part, le graphe et les appels en cours s'arrêtent. C'est l'inverse de l'agent, qui finit son tour pour garder un historique cohérent.

### Ce que le plan ne garantit pas

- **La variété.** Les sept jours partent ensemble : aucun ne connaît les plats des autres. Le code donne une cuisine différente à chaque jour, ce qui aide sans rien garantir. `repeatedMeals` liste seulement les noms de plats identiques.
- **La liste de courses.** Le code vérifie sa forme. Un ingrédient ou une quantité oubliés ne sont pas détectés.
- **Le régime et les allergies.** Même limite que pour les outils, rappelée dans `warning`.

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
