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

- **Menus** · filtre les recettes par moment suggéré, calories, durée ou régime. Choisis ensuite le moment et les portions pour la semaine.
- **Produits** · compare les conditionnements illustrés du catalogue de démonstration ou saisis un produit.
- **Commande** · vérifie la liste consolidée, valide le panier, puis télécharge les courses. Après avoir passé commande, clique sur **Confirmer l’achat** pour enregistrer son contenu et remettre le panier courant à disposition.
- **À cuisiner** · ouvre une recette achetée pour voir les quantités et la préparation. Marque-la comme réalisée pour la retirer des repas à faire. Les produits achetés restent consultables pour la semaine sélectionnée.

La page Menus accepte aussi des recettes JSON via **Importer des recettes**. Elle affiche un exemple de format. Les quantités du JSON sont exprimées pour une portion. Les recettes ajoutées au panier sont conservées dans SQLite.

## Docker sur Unraid

Construis et lance le service avec `docker compose up -d --build`. Le volume `frigolo-data` conserve SQLite. Pour une sauvegarde à chaud, utilise une sauvegarde SQLite cohérente plutôt qu’une copie isolée du fichier pendant les écritures.

Le fichier Compose écoute sur localhost par défaut. Pour servir la PWA via un proxy dans un autre conteneur, raccorde Frigolo au réseau Docker privé du proxy et dirige le proxy vers le port 3000 du conteneur. Protège **l’ensemble** de l’application et de son API derrière Authentik et HTTPS. Une installation correspond à un foyer et partage son panier entre les utilisateurs autorisés. HTTPS permet l’installation PWA. Hors connexion, la PWA affiche un écran de reconnexion.

## Intégrations

Les suggestions initiales et le catalogue sont des exemples intégrés. Les prix de démonstration ne sont pas un devis. Le flux réel Carrefour dépend d’un accès Agent Connect. La génération automatique dépend d’une autorisation IA dédiée au service hébergé. La validation du panier est enregistrée localement.
