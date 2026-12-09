# Frigolo

Frigolo est une PWA pour choisir les menus d’un foyer, préparer les courses et planifier les repas à cuisiner.

## Démarrage local

Avec Node.js 24 ou une version ultérieure, installe les dépendances et démarre le serveur de développement.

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

- **Menus** · filtre par catégorie, cuisson, calories, durée ou régime végétarien. Choisis le moment et les portions avant d’ajouter un repas au panier de la semaine. Le bouton **Personnaliser** ouvre un fil pour poser une question et enregistrer une variante dans cette semaine.
- **Produits** · compare les conditionnements, le prix et le prix au kilo ou au litre lorsqu’il est disponible. La recherche Auchan est paginée. Tu peux trier par pertinence, prix, prix à la mesure ou délai de livraison. Les semaines passées ou dont l’achat est confirmé sont en consultation.
- **Commande** · prépare la liste de courses à partir des menus et des produits supplémentaires. Frigolo regroupe les besoins équivalents quand tu prépares la liste ou que tu cliques sur **Vérifier**. Tu peux ajuster le stock et les formats. La vérification contrôle les offres Auchan et te propose les changements à valider. Passe en mode courses pour cocher les articles par rayon ou transfère la liste vers Auchan. Si le panier Auchan contient déjà des articles, la fenêtre te laisse le consulter, le vider après confirmation ou ajouter la nouvelle liste à son contenu. Confirme ensuite l’achat dans Frigolo pour retrouver les repas dans **À cuisiner**.
- **À cuisiner** · planifie les repas sur dix jours glissants, par glisser-déposer sur ordinateur ou avec le sélecteur de jour fixe sur téléphone. Les créneaux sont **Matin**, **Midi**, **Goûter** et **Soir**. Les repas réalisés restent visibles avec une coche. Les repas non réalisés reviennent dans **À planifier** deux jours après leur date prévue.

Dans la fiche plein écran, coche les étapes au fil de la préparation. **Aide** ouvre un fil pour poser des questions, signaler un ingrédient manquant et appliquer une adaptation au repas en cours. **Recette en direct** propose un plat à partir des ingrédients disponibles et l’ajoute au créneau choisi pour aujourd’hui après confirmation. **Batch cooking** permet de préparer plusieurs plats ensemble avec les ingrédients communs, les prochaines étapes et un minuteur par plat.

Sur téléphone et tablette compatibles, Frigolo garde l’écran allumé pendant la préparation d’une recette, une séance de batch cooking ou la consultation de la liste de courses. La veille reprend quand tu quittes la vue ou passes dans une autre application.

La semaine choisie est conservée au changement d’onglet. Le pied de page affiche la version, le journal des mises à jour et l’état de la connexion Auchan. Dans **Administration → Paramètres**, choisis le nombre de personnes proposé à l’ajout d’un menu et dans **Recette en direct**. L’administration permet aussi de consulter les habitudes d’achat et de gérer les équivalences apprises après confirmation des achats.

## Docker sur Unraid

Construis et lance le service avec `docker compose up -d --build`. Le volume `frigolo-data` conserve SQLite et les photos des recettes. Utilise une sauvegarde SQLite cohérente pendant que le service tourne.

Le fichier Compose écoute sur localhost par défaut. Pour servir la PWA via un proxy dans un autre conteneur, raccorde Frigolo au réseau Docker privé du proxy et dirige le proxy vers le port 3000 du conteneur. Protège **l’ensemble** de l’application et de son API derrière Authentik et HTTPS. Une installation correspond à un foyer et partage son panier entre les utilisateurs autorisés. HTTPS permet l’installation PWA. Hors connexion, la PWA affiche un écran de reconnexion.

## Intégrations

### Catalogue Auchan

Configure `AUCHAN_SELLER_ID` avec l’identifiant du vendeur Auchan pour la livraison. Pour Auchan Épagny, utilise `bd3a8704-718d-4b8d-b4c7-62aa205a479f`. Frigolo affiche les offres de livraison de ce vendeur et les articles expédiés séparément. Pour les expéditions, il indique le délai et le vendeur quand Auchan les fournit. Il classe les favoris correspondants avant les produits déjà achetés. Quand Auchan est configuré, la recherche utilise son catalogue.

Le volume privé `frigolo-auchan` conserve le profil de connexion et le cookie. Crée un fichier `credentials.json` dans ce volume, avec les champs JSON `email` et `password`. Donne-lui le mode `0600` et l’utilisateur du conteneur comme propriétaire. `AUCHAN_CREDENTIALS_FILE` désigne ce fichier et `AUCHAN_SESSION_DIR` désigne le volume. Les identifiants restent sur Unraid.

Tu peux aussi gérer la connexion dans **Administration → Enseignes → Auchan**. Après avoir enregistré les identifiants, lance une recherche dans **Produits** pour ouvrir une session avec le compte renseigné. La configuration enregistrée dans l’administration prend la priorité sur les fichiers historiques du serveur. Supprimer la connexion dans Frigolo désactive également ces fichiers pour l’application.

À la première recherche ou quand la session expire, Chromium ouvre la page de connexion officielle Auchan. Après connexion, Frigolo vérifie les offres du magasin avant d’enregistrer la session. Si Auchan exige un code, Frigolo affiche une fenêtre de vérification et reprend la recherche une fois la session enregistrée. Le code est transmis au navigateur côté serveur pour la connexion en cours. Pour réutiliser une session autorisée existante, monte un fichier privé contenant son en-tête Cookie et configure `AUCHAN_SEED_COOKIE_FILE`.

### Catalogue Carrefour

Frigolo utilise la recherche en lecture seule de [Carrefour Agent Connect](https://www.carrefour.fr/services/carrefour-agent-connect). Une fois l’accès partenaire obtenu, configure ces variables côté serveur dans le conteneur :

- `CARREFOUR_MCP_URL` · URL MCP HTTPS fournie par Carrefour.
- `CARREFOUR_FACILITY_SERVICE_ID` · Identifiant du service pour le magasin ou le centre de livraison.
- `CARREFOUR_SERVICE_TYPE` · `LAD` pour la livraison ou `DRIVE` pour le retrait.
- `CARREFOUR_STORE_NAME` · Nom affiché avec les prix.
- `CARREFOUR_MCP_TOKEN_FILE` · Chemin vers un secret monté en lecture seule, si Carrefour fournit un jeton Bearer pour cet accès.

Le magasin et le service doivent correspondre à la zone de livraison ou au Drive sélectionné. Les favoris sont rapprochés par EAN pour les produits Carrefour, et par nom et format pour les anciens favoris. Sans accès configuré, les résultats du catalogue de démonstration sont identifiés comme tels. La validation du panier reste locale.

Tu peux renseigner ces mêmes paramètres dans **Administration → Enseignes → Carrefour**. Quand Auchan et Carrefour sont configurés, choisis le catalogue de l’onglet **Produits** dans cette rubrique. Les secrets saisis dans l’administration sont stockés sur Unraid dans des fichiers privés sous `FRIGOLO_DATA_DIR/enseignes`. Ils ne sont jamais renvoyés au navigateur. Les sauvegardes de ce répertoire doivent rester privées.

### Génération des menus avec Codex

Le conteneur inclut Codex CLI. Pour activer la génération, connecte ton compte ChatGPT une seule fois dans le conteneur dédié.

```sh
docker compose exec frigolo codex login --device-auth
```

Autorise au préalable la connexion par code d’appareil dans les paramètres de sécurité ChatGPT. Ouvre le lien affiché par le terminal et saisis le code sur le site OpenAI. Le volume `frigolo-codex` conserve cette connexion. Il doit rester privé et séparé du volume de n’importe quelle autre installation Codex.

Avec `FRIGOLO_WEEKLY_MENUS=1`, Frigolo prépare 30 idées pour chacune des trois semaines affichées par la génération automatique, de **Cette semaine** à **Dans deux semaines**. La sélection couvre les petits déjeuners, les entrées, les repas, les desserts et les goûters. Elle privilégie les ingrédients de saison et s’inspire des traditions culinaires aux dates qui s’y prêtent.

Les suggestions sont enregistrées par semaine dans SQLite. La première semaine du cycle est calculée dans le fuseau Europe/Paris. Après une erreur, le serveur reprend les lots manquants.

Avec `FRIGOLO_RECIPE_IMAGES=1`, Codex CLI illustre les recettes et les variantes enregistrées en arrière-plan avec le compte ChatGPT connecté. Les photos WebP sont conservées dans le sous-répertoire `recipe-images` des données, à côté de la base SQLite.

Dans **Menus**, clique sur **Générer des menus** pour choisir le nombre de propositions et donner tes consignes pour la semaine sélectionnée. Les filtres actifs s’appliquent à la génération. La personnalisation, l’aide en cuisine et la recette en direct utilisent aussi le compte ChatGPT connecté à l’instance. Les calories générées sont indicatives.

## Images Docker et mises à jour de Codex CLI

La dépendance Codex CLI est verrouillée dans `codex-cli/package-lock.json` et Dependabot vérifie chaque jour sa version. Le workflow construit l’image pour les pull requests et les mises à jour de `main`, vérifie la version et les options de Codex, puis teste le démarrage de Frigolo dans un conteneur isolé. Sur `main`, l’archive de l’image vérifiée reste téléchargeable pendant 30 jours dans les artefacts de l’exécution. [Vérifier et publier l’image](https://github.com/maxhugit/frigolo/actions/workflows/image.yml)

Pour l’installer sur Unraid, importe l’archive avec `docker load -i frigolo-<commit-court>.tar.gz`. Référence ensuite l’image `local/frigolo:<commit-court>` dans le fichier Compose et relance Frigolo avec les volumes `frigolo-data`, `frigolo-codex` et `frigolo-auchan` existants. Le suffixe correspond aux 12 premiers caractères du commit.
