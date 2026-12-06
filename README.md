# Frigolo

Frigolo est une PWA pour choisir les menus, préparer les courses d’une semaine et suivre les recettes qu’il reste à cuisiner.

## Démarrage local

Avec Node.js 24 ou une version ultérieure :

```sh
npm ci
npm run dev
```

Ouvre http://localhost:3000. Le serveur stocke les paniers dans `data/frigolo.sqlite`. Tu peux définir `FRIGOLO_DATA_DIR` pour changer ce répertoire.

```sh
npm run build
npm run check
```

## Parcours

- **Menus** · filtre les recettes par catégorie, cuisson, calories, durée ou régime. Choisis ensuite le moment et les portions pour la semaine.
- **Produits** · compare les conditionnements illustrés ou saisis un produit. Les favoris correspondant à la recherche passent en premier, suivis des produits déjà achetés.
- **Commande** · vérifie la liste consolidée, valide le panier, puis télécharge les courses. **Confirmer l’achat** ajoute son contenu à l’historique, accessible depuis cet onglet quelle que soit la semaine sélectionnée.
- **À cuisiner** · ouvre une recette achetée pour voir les quantités et la préparation. Marque-la comme réalisée pour la retirer des repas à faire. Les produits achetés restent consultables pour la semaine sélectionnée.

Les recettes ajoutées au panier sont conservées dans SQLite.

## Docker sur Unraid

Construis et lance le service avec `docker compose up -d --build`. Le volume `frigolo-data` conserve SQLite. Pour une sauvegarde à chaud, utilise une sauvegarde SQLite cohérente plutôt qu’une copie isolée du fichier pendant les écritures.

Le fichier Compose écoute sur localhost par défaut. Pour servir la PWA via un proxy dans un autre conteneur, raccorde Frigolo au réseau Docker privé du proxy et dirige le proxy vers le port 3000 du conteneur. Protège **l’ensemble** de l’application et de son API derrière Authentik et HTTPS. Une installation correspond à un foyer et partage son panier entre les utilisateurs autorisés. HTTPS permet l’installation PWA. Hors connexion, la PWA affiche un écran de reconnexion.

## Intégrations

### Catalogue Auchan

Configure `AUCHAN_SELLER_ID` avec l’identifiant du vendeur Auchan pour la livraison. Pour Auchan Épagny, utilise `bd3a8704-718d-4b8d-b4c7-62aa205a479f`. Frigolo affiche les offres de livraison de ce vendeur et les articles expédiés séparément. Pour les expéditions, il indique le délai et le vendeur quand Auchan les fournit. Il classe les favoris correspondants avant les produits déjà achetés. Quand Auchan est configuré, la recherche utilise son catalogue.

Le volume privé `frigolo-auchan` conserve le profil de connexion et le cookie. Crée un fichier `credentials.json` dans ce volume, avec les champs JSON `email` et `password`. Donne-lui le mode `0600` et l’utilisateur du conteneur comme propriétaire. `AUCHAN_CREDENTIALS_FILE` désigne ce fichier et `AUCHAN_SESSION_DIR` désigne le volume. Les identifiants restent sur Unraid.

À la première recherche ou quand la session expire, Chromium ouvre la page de connexion officielle Auchan. Après connexion, Frigolo vérifie les offres du magasin avant d’enregistrer la session. Si Auchan exige une vérification par code ou bloque la connexion, Frigolo indique que la session doit être reconnectée. Pour réutiliser une session autorisée existante, monte un fichier privé contenant son en-tête Cookie et configure `AUCHAN_SEED_COOKIE_FILE`. Pour vérifier l’ouverture de session depuis le conteneur, utilise `docker compose exec frigolo node scripts/auchan-login.mjs`.

### Catalogue Carrefour

Frigolo utilise la recherche en lecture seule de [Carrefour Agent Connect](https://www.carrefour.fr/services/carrefour-agent-connect). Une fois l’accès partenaire obtenu, configure ces variables côté serveur dans le conteneur :

- `CARREFOUR_MCP_URL` · URL MCP HTTPS fournie par Carrefour.
- `CARREFOUR_FACILITY_SERVICE_ID` · Identifiant du service pour le magasin ou le centre de livraison.
- `CARREFOUR_SERVICE_TYPE` · `LAD` pour la livraison ou `DRIVE` pour le retrait.
- `CARREFOUR_STORE_NAME` · Nom affiché avec les prix.
- `CARREFOUR_MCP_TOKEN_FILE` · Chemin vers un secret monté en lecture seule, si Carrefour fournit un jeton Bearer pour cet accès.

Le magasin et le service doivent correspondre à la zone de livraison ou au Drive sélectionné. Les favoris sont rapprochés par EAN pour les produits Carrefour, et par nom et format pour les anciens favoris. Sans accès configuré, les résultats du catalogue de démonstration sont identifiés comme tels. La validation du panier reste locale.

### Génération des menus avec Codex

Le conteneur inclut Codex CLI. Pour activer la génération, connecte ton compte ChatGPT une seule fois dans le conteneur dédié.

```sh
docker compose exec frigolo codex login --device-auth
```

Autorise au préalable la connexion par code d’appareil dans les paramètres de sécurité ChatGPT. Ouvre le lien affiché par le terminal et saisis le code sur le site OpenAI. Le volume `frigolo-codex` conserve cette connexion. Il doit rester privé et séparé du volume de n’importe quelle autre installation Codex.

Avec `FRIGOLO_WEEKLY_MENUS=1`, Frigolo prépare automatiquement 20 suggestions chaque semaine, réparties entre petits déjeuners, repas, entrées et desserts. La sélection comprend au moins trois recettes rapides pour le Bosch Cookit. La catégorie sert à filtrer les suggestions. Le moment du repas se choisit dans le panier.

Les suggestions sont enregistrées par semaine dans SQLite. Le serveur prépare la semaine suivante dès le lundi, dans le fuseau Europe/Paris, et complète aussi la semaine en cours au premier démarrage. Après une erreur, il reprend les lots manquants.

Avec `FRIGOLO_RECIPE_IMAGES=1`, Codex CLI illustre les recettes en arrière-plan avec le compte ChatGPT connecté. Les photos WebP sont conservées dans le sous-répertoire `recipe-images` des données, à côté de la base SQLite. Une photo est supprimée lorsqu’au moins quatre semaines se sont écoulées depuis la fin de la semaine du panier et que le repas a été marqué comme réalisé.

Dans **Menus**, clique sur **Générer des menus** pour obtenir trois autres idées selon tes filtres et exclusions. L’application protégée doit rester réservée au titulaire qui autorise la génération avec son compte ChatGPT. Les calories générées sont indicatives.

### Mises à jour de Codex CLI

La dépendance est verrouillée dans `codex-cli/package-lock.json`. Dependabot vérifie chaque jour les nouvelles versions et ouvre une pull request. Le workflow **Vérifier et publier l’image** reconstruit Frigolo, vérifie la version et les options Codex utilisées, puis teste le démarrage de l’application. Après fusion sur `main`, l’image vérifiée reste téléchargeable pendant 30 jours dans les artefacts du workflow.

Pour l’installer sur Unraid, importe l’archive avec `docker load -i frigolo-<commit-court>.tar.gz`, puis utilise l’image `local/frigolo:<commit-court>` dans le fichier Compose et relance le service Frigolo.

Les pull requests sont à fusionner après validation. Le conteneur Unraid peut être mis à jour en choisissant une image vérifiée tout en gardant ses deux volumes de données et de connexion.
