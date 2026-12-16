<!-- Titre PR : `<type>(<zone>): <résumé>` (Conventional Commits) — ex : `feat(prospection): module unique des statuts` -->

## Contexte

<!-- Pourquoi ce changement ? Quel problème métier / technique résout-il ?
     Liens : ticket · discussion · incident -->

## Changements

<!-- Liste concise des changements fonctionnels ET techniques -->

-
-

## Tests

<!-- Comment as-tu vérifié ? Cocher ce qui s'applique -->

- [ ] Tests unitaires ajoutés / mis à jour
- [ ] Testé en local (cas nominal + cas limites)
- [ ] `build-check` vert
- [ ] N/A — justification : …

## Risques & rollback

<!-- Quels risques sur la prod ? Comment revenir en arrière ?
     Mention obligatoire si : migration DB (Supabase), changement de secret / variable d'env,
     webhook, écriture dans HubSpot -->

-

## Checklist

- [ ] Le titre suit Conventional Commits
- [ ] Pas de secret commité (vérifier `.env*`)
- [ ] Migration Supabase incluse si le schéma change
- [ ] Doc / README mis à jour si le comportement change
- [ ] Review d'un autre développeur demandée (requise avant merge)
