# Anciens essais de réglages

Ce dossier est hors leçon. Il n'est ni compilé, ni testé, ni vérifié par `pnpm typecheck`.

Les fichiers `.md` datés sont les résultats d'essais du 22 septembre 2025 : quatre réglages comparés avec un autre modèle, d'après l'avis d'un modèle. Ils sont gardés tels quels.

- **Leurs conclusions ne valent pas pour DeepSeek.** Le réglage dit « optimal » n'a pas été mesuré avec le modèle de ce projet. DeepSeek ignore aussi `frequency_penalty` et `presence_penalty`, que ces essais font varier.
- **Les scripts `.ts` ne marchent plus sur cette branche.** Ils importent des fonctions et des réglages qui ont changé : `generateDailyMeals`, `generateCourseList`, `config.openai_api_key`, et le paramètre `preset` des outils. Pour les lire dans leur contexte, reviens au commit `c1a6ef0`.
