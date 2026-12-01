# Spot-On

*(anciennement Ednid Music)*

Spot-On est un lecteur de musique local façon Spotify, fait pour la suite Ednid Factory.

## Lancer le logiciel

1. Installe [Node.js](https://nodejs.org) (version LTS).
2. Dans ce dossier, ouvre un terminal et tape :

```bash
npm install
npm start
```

Pour fabriquer un vrai exécutable (installateur `.exe` + version portable sous Windows) :

```bash
npm run dist
```

Le résultat arrive dans le dossier `dist/`. C'est ce fichier-là que ton launcher Ednid Factory pourra installer et lancer.

## Fonctions

**Musique fournie**
- Les fichiers déposés dans `assets/music/` sont livrés avec le logiciel et ajoutés à la bibliothèque au premier lancement. Si tu en retires un, il ne revient pas.
- Ce dossier n'est **pas envoyé sur GitHub** (voir `.gitignore`), car le dépôt est public. Remets-y tes fichiers (par exemple « Shadow is the Light » en MP3 et MP4) avant de construire le logiciel sur ton PC.

**Bibliothèque**
- Ajout de fichiers ou d'un dossier entier (sous-dossiers compris), ou glisser-déposer dans la fenêtre.
- Formats : `.mp3`, `.mp4`, ainsi que `.m4a`, `.wav`, `.flac`, `.ogg`, `.opus`, `.webm`, `.mov`.
- Le titre, l'artiste et l'album sont lus dans les tags (ID3 pour les MP3, métadonnées iTunes pour les MP4/M4A). Sans tag, ils sont déduits du nom du fichier (`Artiste - Titre.mp3`).
- Recherche, et tri par date d'ajout, titre, artiste ou nombre d'écoutes.

**Pochettes**
- La pochette intégrée au fichier est récupérée automatiquement.
- Pour un clip sans pochette, une image du clip est prise automatiquement.
- Sinon, clique sur le carré coloré (ou clic droit → *Choisir une pochette…*) pour choisir une image.
- *Pochette depuis une image du clip…* : tu choisis toi-même l'image du clip qui servira de pochette.

**Clips**
- Un `.mp4` qui contient de la vidéo se joue comme clip (bouton **Clip** en bas, ou touche `C`).
- Un `.mp3` et un `.mp4` qui portent le même nom dans le même dossier deviennent un seul morceau : le MP3 pour l'écoute, le MP4 comme clip. Ça marche aussi à la main avec clic droit → *Associer un clip vidéo…*.

**Statistiques et tops**
- Le temps d'écoute est compté seconde par seconde, seulement quand la musique joue vraiment. Avancer dans le morceau ou faire pause ne compte pas.
- Comme sur Spotify, une écoute compte après 30 secondes.
- La page **Mes tops** affiche les heures d'écoute, les meilleurs artistes, les meilleurs morceaux et ton activité, sur 7 jours, 30 jours, l'année ou depuis toujours.
- Les featurings (`feat.`, `,`, `&`, `/`) sont crédités à chaque artiste.

**Playlists**
- Le **+** à côté de « Playlists », dans la barre de gauche, crée une playlist.
- Pour ajouter un morceau : fais un clic droit dessus → *Ajouter à une playlist…*, ou glisse-le de la bibliothèque sur la playlist à gauche.
- Pour changer l'ordre, glisse les lignes dans la playlist.
- La couverture est faite automatiquement avec les 4 premières pochettes. Tu peux aussi choisir une image en cliquant sur la couverture.
- Le bouton *Créer une playlist depuis ce top* (page Mes tops) fait une playlist avec ton classement.

**Importer depuis Spotify**
- La musique de Spotify est protégée et ne peut pas être téléchargée. Ce que tu récupères, c'est **tes données** : playlists, titres likés et historique d'écoute.
- Sur spotify.com, va dans **Compte → Confidentialité** et demande tes données du compte. Coche aussi « Historique de streaming étendu » si tu veux l'historique depuis la création de ton compte.
- Spotify t'envoie `my_spotify_data.zip` par e-mail, en général sous quelques jours. L'historique étendu peut prendre plus longtemps.
- Dans Spot-On, clique sur **Ajouter des musiques → Depuis Spotify** et choisis le zip. Pas besoin de le dézipper.
- Ce que tu obtiens :
  - Tes playlists et une playlist « Titres likés ». Les titres sont reliés à tes fichiers quand tu les as. Les autres sont affichés comme « absents ».
  - Ton historique ajouté à **Mes tops**. Les titres que tu n'as pas encore en fichier y apparaissent avec un badge *Spotify*.
- Dès que tu ajoutes le MP3 ou le MP4 d'un titre, il rejoint ses playlists et récupère son historique automatiquement.
- Tu peux refaire l'import plus tard avec un nouvel export : les playlists sont mises à jour, et seule l'écoute plus récente est ajoutée, sans doublons.

**Serveur de musique (Navidrome)**
Avec un serveur, tu écoutes ta musique en streaming sans la stocker sur ton PC. PikaPods en propose un tout prêt pour environ 2 € par mois, avec 5 $ offerts à l'inscription.

- *Connexion* : **Ajouter des musiques → Serveur Navidrome**, puis l'adresse de ton serveur, ton identifiant et ton mot de passe. Le mot de passe est chiffré avec le coffre de Windows.
- *Bibliothèque* : les morceaux du serveur apparaissent avec un badge ☁. Le filtre **Tout / Sur ce PC / Serveur** les sépare. La bibliothèque se resynchronise à chaque lancement, ou avec le bouton **Synchroniser**.
- *Cache* : un morceau écouté est téléchargé une fois, puis lu depuis le PC (badge ☁ ✓). Le cache a une taille maximale réglable (2 Go par défaut). Au-delà, les morceaux écoutés le moins récemment sont supprimés.
- *Hors ligne* : clic droit → **Garder hors ligne** sur un morceau ou une playlist. Ces morceaux restent sur le PC (badge ⬇) et ne sont jamais supprimés automatiquement.
- *Envoyer ta musique* : configure l'accès **SFTP** dans les réglages du serveur (sur PikaPods : réglages du pod → Files). Ensuite :
  - clic droit sur un morceau → **Envoyer sur le serveur**, ou **Envoyer ma musique locale** pour tout envoyer ;
  - compression **Opus** en option (96 kbps ≈ 2,5 Mo par morceau), avec les tags conservés et la pochette envoyée dans le dossier de l'album ;
  - option **Remplacer par la version serveur** : les stats, les playlists et les clips passent sur le morceau du serveur. Tes fichiers d'origine restent sur ton PC, tu peux ensuite les supprimer toi-même pour libérer de la place ;
  - un `.mp4` avec vidéo n'envoie que son son, et le clip reste sur le PC.
- *Playlists* : celles du serveur arrivent automatiquement. Clic droit sur une playlist → **Synchroniser avec le serveur** pour l'y envoyer. Les modifications passent dans les deux sens. Si les deux côtés ont changé, c'est Spot-On qui gagne. Les morceaux qui ne sont que sur ton PC restent dans la playlist locale.
- *Écoutes* : chaque écoute est aussi signalée au serveur, pour que le nombre d'écoutes soit le même dans tes autres applis.
- *Supprimer* : clic droit sur un morceau du serveur → **Supprimer du serveur** (par SFTP).

**Partager une playlist**
- Le bouton **Partager** propose deux choix :
  - *Playlist seule* : un petit fichier `.efplaylist` avec les titres, les pochettes et ton pseudo. Ton ami doit déjà avoir les musiques.
  - *Avec les musiques* : un dossier avec le `.efplaylist` et une copie des MP3 et des clips. Zippe-le et envoie-le.
- Pour **importer**, clique sur la flèche à côté de « Playlists ». Si les musiques sont dans le dossier, elles sont ajoutées à ta bibliothèque. Les morceaux que tu n'as pas restent affichés en « absents ». Dès que tu ajoutes le bon fichier, ils rejoignent la playlist tout seuls.

## Avec le launcher Ednid Factory

Lancé depuis le launcher (code dans `src/ednid-link.js` et `renderer/ednid-ui.js`) :
- ton compte Ednid s'affiche sous le logo, et ton nom sert de pseudo pour les playlists partagées si tu n'en avais pas choisi ;
- le thème (sombre ou clair) et la couleur d'accent suivent *Paramètres → Apparence* du launcher, en direct ;
- tes amis voient « Écoute *titre* » ;
- **Écouter ensemble** : tes amis ont un bouton « Écouter avec » (carte de profil Midcord, launcher). Leur Spot-On s'ouvre et suit ta lecture : même morceau, pris dans **leur** bibliothèque (le titre et l'artiste suffisent, « feat. » et « Remastered » compris), même moment, pause et reprise en même temps. Un bandeau au-dessus du lecteur dit qui écoute avec toi. Si l'ami n'a pas le morceau, Spot-On le lui dit et attend le suivant. S'il change de morceau lui-même, il arrête de suivre ;
- la playlist (ou le morceau) en cours apparaît dans « Reprendre » sur l'accueil du launcher : un clic la relance au bon morceau ;
- le temps d'écoute compte pour les succès Ednid (« 100 h de musique »).

Sans launcher, rien ne change.

## Raccourcis

| Touche | Action |
|---|---|
| Espace | Lecture / pause |
| ← / → | Reculer / avancer de 5 s |
| Ctrl + ← / → | Morceau précédent / suivant |
| C | Ouvrir / fermer le clip |
| Échap | Fermer le clip ou la fenêtre ouverte |

## Où sont stockées les données

Les fichiers de musique ne sont jamais copiés ni modifiés : Spot-On garde seulement leur chemin. Les données sont dans le dossier utilisateur de l'application, sous-dossier `data/` :

- Windows : `%APPDATA%\Ednid Music\data\`
- macOS : `~/Library/Application Support/Ednid Music/data/`
- Linux : `~/.config/Ednid Music/data/`

| Fichier | Contenu |
|---|---|
| `library.json` | Morceaux, chemins, infos, clips associés |
| `stats.json` | Temps d'écoute par morceau et par jour |
| `playlists.json` | Tes playlists |
| `settings.json` | Volume, pseudo, connexion au serveur (mots de passe chiffrés) |
| `../cache/` | Morceaux du serveur gardés sur le PC |
| `covers/` | Pochettes extraites ou choisies |

Si tu déplaces tes musiques, ré-ajoute le dossier. Les morceaux introuvables sont sautés pendant la lecture.

## Structure du code

```
main.js            processus principal : fenêtres, fichiers, stockage, protocole media://
preload.js         pont sécurisé entre l'interface et main.js
src/metadata.js    lecture des tags MP3/MP4 et des pochettes (sans dépendance)
src/spotify.js     lecture de l'export de données Spotify (zip ou .json)
src/subsonic.js    client de l'API Subsonic (Navidrome)
src/cache.js       cache des morceaux du serveur (taille max, hors ligne)
src/uploader.js    envoi SFTP + compression Opus (ffmpeg)
renderer/          interface (HTML/CSS/JS sans framework)
renderer/live.js   salon temps réel entre amis (Supabase Realtime, sans dépendance)
renderer/listen.js Écouter ensemble
assets/icon.png    icône de la fenêtre
assets/music/      musiques livrées avec le logiciel
build/             icônes de l'exécutable et de l'installateur (icon.ico, icon.png, icon.svg)
construire-exe.bat double-clic pour fabriquer le .exe sous Windows
```

## Format `.efplaylist`

C'est un fichier JSON lisible. Les champs `file` et `clip` n'existent que dans un export *avec les musiques*.

```json
{
  "format": "ednid-playlist",
  "version": 1,
  "name": "Openings",
  "description": "Mes openings préférés",
  "author": "Ednid",
  "exportedAt": "2026-11-28T19:00:00.000Z",
  "cover": "data:image/jpeg;base64,…",
  "tracks": [
    { "title": "Shadow is the Light", "artist": "THE SIXTH LIE", "album": "…", "duration": 87,
      "cover": "data:image/jpeg;base64,…",
      "file": "THE SIXTH LIE - Shadow is the Light.mp3", "clip": "THE SIXTH LIE - Shadow is the Light.mp4" }
  ]
}
```

## Publier une nouvelle version

Double-clique sur `publier-logiciel.bat` : il demande le type de version et ce qui change, envoie le tag sur GitHub, attend que le zip soit dans la Release, puis met à jour le catalogue du launcher (version, lien, empreinte SHA-256). Le dossier `ednid-factory` doit être à côté de celui-ci.
