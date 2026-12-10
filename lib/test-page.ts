// Page servie par GET /test. Essaie aussi /test?q=ta question
export const testPage = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="utf-8"><title>Test SSE</title></head>
<body>
<p>État : <strong id="status"></strong> <button id="restart">Relancer</button></p>
<div id="output" style="white-space: pre-wrap"></div>
<script>
const statusText = document.getElementById('status');
const restart = document.getElementById('restart');
const output = document.getElementById('output');
const question = new URLSearchParams(location.search).get('q') ?? 'Raconte une histoire de science-fiction';

function start() {
  output.textContent = '';
  statusText.textContent = 'en cours';
  restart.disabled = true;
  const es = new EventSource('/sse?q=' + encodeURIComponent(question));

  // Sans close(), le navigateur se reconnecte seul : un nouvel appel payant à chaque fois
  function finish(text) {
    es.close();
    statusText.textContent = text;
    restart.disabled = false;
  }

  // Du texte, jamais du HTML : la réponse du modèle ne doit pas s'exécuter
  es.addEventListener('token', (e) => output.insertAdjacentText('beforeend', e.data));
  es.addEventListener('done', () => finish('terminé'));
  // Un seul écouteur pour deux cas : l'événement error du serveur (avec data) et la coupure réseau (sans data)
  es.addEventListener('error', (e) => finish('interrompu : ' + (e.data ?? 'connexion coupée')));
}

restart.addEventListener('click', start);
start();
</script>
</body>
</html>`;
