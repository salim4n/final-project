// Page servie par GET /chat : parler à l'agent, puis approuver ou refuser ses outils
export const chatPage = String.raw`<!DOCTYPE html>
<html lang="fr">
<head><meta charset="utf-8"><title>Coach nutritionnel</title></head>
<body>
<p>Démonstration. Le respect d'un régime ou d'une allergie n'est pas vérifié : contrôle chaque ingrédient.</p>
<p>État : <strong id="status">prêt</strong></p>
<div id="log" style="white-space: pre-wrap"></div>
<div id="approval" hidden>
  Outils demandés : <pre id="calls"></pre>
  <button id="approve">Approuver</button> <button id="reject">Refuser</button>
</div>
<form id="form"><input id="message" size="80" maxlength="2000" required> <button id="send">Envoyer</button></form>
<script>
const $ = (id) => document.getElementById(id);
let threadId;
let pending = []; // appels d'outils qui attendent une décision

// Du texte, jamais du HTML : la réponse du modèle ne doit pas s'exécuter
const write = (text) => $('log').append(text + '\n');

function show(status, busy = false) {
  $('status').textContent = status;
  $('approval').hidden = pending.length === 0;
  $('calls').textContent = pending.map(({ name, args }) => name + ' ' + JSON.stringify(args)).join('\n');
  $('approve').disabled = $('reject').disabled = busy;
  $('message').disabled = $('send').disabled = busy || pending.length > 0;
}

// EventSource ne sait pas envoyer un POST : on lit le flux avec fetch
async function* readEvents(response) {
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    const blocks = (buffer + part.value).split('\n\n');
    buffer = blocks.pop(); // un événement finit par une ligne vide : le dernier morceau est peut-être incomplet
    for (const block of blocks) {
      const read = (field) => block.split('\n').filter((l) => l.startsWith(field + ': ')).map((l) => l.slice(field.length + 2));
      yield { event: read('event')[0], data: read('data').join('\n') };
    }
  }
}

async function post(path, body) {
  show('en cours', true);
  try {
    const response = await fetch(path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ threadId, ...body }),
    });
    if (!response.ok) throw new Error(await response.text());
    pending = [];
    for await (const { event, data } of readEvents(response)) {
      if (event === 'thread-id') threadId = data;
      if (event === 'response') write('agent : ' + data);
      if (event === 'needs-approval') pending = JSON.parse(data);
      if (event === 'error') throw new Error(data);
      if (event === 'done') return show(data === 'approval' ? 'approbation attendue' : 'terminé');
    }
    throw new Error('connexion coupée');
  } catch (error) {
    // On ne renvoie rien tout seul. On relit l'état : le serveur a peut-être avancé.
    const state = threadId && await fetch('/agent-state?threadId=' + threadId).then((r) => r.json()).catch(() => null);
    if (state) pending = state.pending ?? [];
    show('erreur : ' + error.message);
  }
}

// La même décision pour tous les appels affichés. La route accepte aussi une décision différente par appel.
function decide(type) {
  write('toi : ' + (type === 'approve' ? 'approuvé, ' : 'refusé, ') + pending.map(({ name }) => name).join(', '));
  post('/approve-tools', { decisions: pending.map(({ id }) => ({ id, type })) });
}
$('approve').addEventListener('click', () => decide('approve'));
$('reject').addEventListener('click', () => decide('reject'));
$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const message = $('message').value;
  $('message').value = '';
  write('toi : ' + message);
  post(threadId ? '/continue-stream-agent-sse' : '/stream-agent-sse', { message });
});
</script>
</body>
</html>`;
