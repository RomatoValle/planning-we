# 🗓️ Nos week-ends

Une petite appli (web, installable sur iPhone) pour noter ce qui est prévu **le samedi et le dimanche**, à deux.

- Seulement les week-ends, en gros, faciles à lire.
- Touchez un jour → écrivez → « Ajouter ». Touchez un truc prévu pour le modifier ou le supprimer.
- « ＋ jour en semaine » entre deux week-ends pour ajouter un pont, un congé… Les jours fériés en semaine s'affichent tout seuls.
- Vacances scolaires officielles (zone A, B, C ou Corse) chargées automatiquement depuis data.education.gouv.fr, plus vos propres vacances ajoutées à la main (⚙︎ Réglages).
- Fonctionne hors ligne, se synchronise dès que le réseau revient.

Adresse de l'appli : **https://romatovalle.github.io/planning-we/**

---

## 1. Installer sur l'iPhone

1. Ouvrir l'adresse ci-dessus dans **Safari**.
2. Bouton **Partager** (carré avec une flèche) → **Sur l'écran d'accueil** → **Ajouter**.
3. L'icône « Week-ends » apparaît sur l'écran d'accueil, elle s'ouvre comme une vraie appli.

## 2. Partager le planning à deux (Firebase, gratuit, ~5 minutes, une seule fois)

Sans cette étape, l'appli marche mais chaque téléphone a son propre planning.

1. Aller sur <https://console.firebase.google.com> avec un compte Google → **Créer un projet** (nom : `planning-we`, Google Analytics : désactivé).
2. Dans le menu de gauche : **Créer** → **Firestore Database** → **Créer une base de données** → emplacement `eur3 (europe-west)` → **Démarrer en mode production**.
3. Onglet **Règles** de Firestore : remplacer tout le texte par celui-ci, puis **Publier** :

   ```
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /plannings/{code}/items/{item} {
         allow read, write: if code.size() >= 16;
       }
     }
   }
   ```

   (Seules les personnes qui ont le lien secret du planning peuvent le lire ou le modifier.)
4. Retour à l'accueil du projet (⚙︎ **Paramètres du projet**) → en bas « Vos applications » → icône **`</>`** (Web) → surnom `planning` → **Enregistrer l'application** (ne pas cocher Hosting).
5. Firebase affiche un bloc `const firebaseConfig = { apiKey: "...", ... };`. Copier ce bloc et :
   - soit l'envoyer à Claude, qui l'ajoutera,
   - soit ouvrir le fichier [`config.js`](config.js) sur GitHub → crayon ✏️ → remplacer `null` par le bloc `{ ... }` → **Commit changes**.

   Exemple de `config.js` rempli :

   ```js
   export const firebaseConfig = {
     apiKey: "AIza…",
     authDomain: "planning-we-xxxx.firebaseapp.com",
     projectId: "planning-we-xxxx",
     storageBucket: "planning-we-xxxx.firebasestorage.app",
     messagingSenderId: "1234567890",
     appId: "1:1234567890:web:abcdef"
   };
   ```

   Ces valeurs ne sont pas des mots de passe : c'est normal qu'elles soient visibles.

## 3. Inviter l'autre personne

1. Sur ton iPhone, ouvre l'appli → **✨ Créer notre planning**.
2. ⚙︎ **Réglages** → **Partager le lien** → envoie-le par Messages / WhatsApp.
3. Sur son iPhone, elle ouvre le lien **dans Safari**, puis l'ajoute à l'écran d'accueil (étape 1).
   Si l'appli de l'écran d'accueil affiche « Bienvenue », elle touche **🔗 J'ai reçu un lien** et colle le lien.

Le point en haut à côté du titre indique l'état : 🟢 synchronisé, 🟠 hors ligne (les modifs partiront plus tard), ⚪ sur ce téléphone uniquement.

---

### Fichiers

| Fichier | Rôle |
|---|---|
| `index.html`, `style.css`, `app.js` | l'appli |
| `config.js` | configuration Firebase (partage) |
| `manifest.webmanifest`, `sw.js`, icônes `.png` | installation sur l'écran d'accueil et mode hors ligne |
