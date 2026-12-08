# Guide SSE (Server-Sent Events)

SSE permet à un serveur d'envoyer des événements à un client, un par un, dans une seule réponse HTTP. Les exemples viennent du code de ce projet : `src/index.ts` et `lib/test-page.ts`.

## Trois façons de répondre

| Route | Ce que le client reçoit | Comment il connaît la fin |
|---|---|---|
| `/invoke` | Toute la réponse d'un coup | La réponse HTTP est complète |
| `/stream` | Des morceaux de texte | La connexion se ferme, même après une erreur |
| `/sse` | Des événements nommés | Un événement `done` ou `error` |

Le flux réduit l'attente avant le premier morceau. Il ne rend pas le modèle plus rapide.

## Le format

Un événement est un petit bloc de texte. Une ligne vide le termine.

```
event: token
data: Bonjour

event: done
data:

```

- `event:` donne le nom. Sans lui, le nom est `message`.
- `data:` donne le contenu. Un texte de plusieurs lignes prend plusieurs lignes `data:`.
- `id:` et `retry:` sont facultatifs. Ce projet ne les utilise pas.

## Côté serveur

```typescript
app.get("/sse", (c) => {
  const q = readQuestion(c.req.query("q"));
  const signal = c.req.raw.signal;
  return streamSSE(c, async (stream) => {
    try {
      for await (const token of streamLLM(q, signal)) {
        await stream.writeSSE({ event: "token", data: token });
      }
      await stream.writeSSE({ event: "done", data: "" });
    } catch (error) {
      if (signal.aborted) return;
      await stream.writeSSE({ event: "error", data: toPublicError(error).message });
    }
  });
});
```

- **La fin est dite.** Le client reçoit `done` ou `error`, jamais les deux.
- **L'erreur passe par un événement.** Le statut 200 est déjà parti, on ne peut plus le changer.
- **Le message est simple.** Le détail reste dans le journal du serveur.
- **Le client peut partir.** `signal` annule alors l'appel au modèle. Les fragments suivants ne sont pas demandés pour rien.

`streamSSE` ajoute ces en-têtes :

```
Content-Type: text/event-stream
Cache-Control: no-cache
Connection: keep-alive
Transfer-Encoding: chunked
```

Il n'ajoute **pas** d'en-tête CORS. Une page servie par une autre adresse ou un autre port ne peut donc pas lire `/sse`. Si tu en as besoin, utilise le middleware `cors` de Hono et autorise seulement l'adresse de ta page, pas `*`.

## Côté navigateur

```javascript
const es = new EventSource('/sse?q=' + encodeURIComponent(question));

function finish(text) {
  es.close();
  statusText.textContent = text;
  restart.disabled = false;
}

es.addEventListener('token', (e) => output.insertAdjacentText('beforeend', e.data));
es.addEventListener('done', () => finish('terminé'));
es.addEventListener('error', (e) => finish('interrompu : ' + (e.data ?? 'connexion coupée')));
```

### Le piège : la reconnexion automatique

Quand la connexion se ferme, `EventSource` se reconnecte seul. C'est utile pour des notifications. Ici, chaque reconnexion renvoie la question au modèle : un nouvel appel payant, puis un autre.

Appelle donc `es.close()` sur `done` et sur `error`. Pour recommencer, l'utilisateur clique sur un bouton.

### Un seul écouteur `error`

Le nom `error` sert à deux choses :

- l'événement `error` envoyé par le serveur, avec un texte dans `e.data` ;
- la coupure signalée par le navigateur, sans `e.data`.

Le même écouteur reçoit les deux. Dans les deux cas, il ferme.

Si le serveur répond 400, le navigateur signale aussi une erreur sans `e.data`. Ouvre l'adresse de `/sse` directement pour lire le message.

### Du texte, pas du HTML

`insertAdjacentText` et `textContent` affichent du texte. N'utilise pas `innerHTML` avec la réponse d'un modèle : elle peut contenir du code qui s'exécute dans la page.

## Les limites

- `EventSource` envoie seulement des requêtes GET, sans en-tête choisi par toi. La question est donc dans l'adresse, et peut finir dans des journaux : n'y mets rien de privé. Les routes de l'agent utilisent POST : la page `/chat` (`lib/chat-page.ts`) lit leur flux avec `fetch`.
- SSE va du serveur vers le client. Pour parler dans les deux sens sur la même connexion, il existe WebSocket.
- En HTTP/1.1, un navigateur limite le nombre de connexions ouvertes vers un même site, souvent à six. Un flux oublié en occupe une.
- Un proxy peut garder les morceaux et les livrer d'un coup. Si le flux marche en local mais pas en ligne, regarde là.

## À essayer

```bash
pnpm m8:serveur:faux
curl -N "http://127.0.0.1:3000/sse?q=bonjour"
curl -N "http://127.0.0.1:3000/sse?q=PANNE"
```

Puis ouvre `http://127.0.0.1:3000/test` et `http://127.0.0.1:3000/test?q=PANNE`.
