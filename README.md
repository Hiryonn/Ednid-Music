# Ednid Music

Ednid Music est un lecteur de musique local façon Spotify, fait pour la suite Ednid Factory.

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
- Le logiciel est livré avec « Shadow is the Light » de THE SIXTH LIE (opening de *A Certain Scientific Accelerator*), en MP3 et avec son clip MP4.
- Le morceau est ajouté automatiquement au premier lancement. Si tu le retires, il ne revient pas.
- Pour en livrer d'autres, dépose-les dans `assets/music/` avant de lancer `construire-exe.bat`.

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
- Dans Ednid Music, clique sur **Ajouter des musiques → Depuis Spotify** et choisis le zip. Pas besoin de le dézipper.
- Ce que tu obtiens :
  - Tes playlists et une playlist « Titres likés ». Les titres sont reliés à tes fichiers quand tu les as. Les autres sont affichés comme « absents ».
  - Ton historique ajouté à **Mes tops**. Les titres que tu n'as pas encore en fichier y apparaissent avec un badge *Spotify*.
- Dès que tu ajoutes le MP3 ou le MP4 d'un titre, il rejoint ses playlists et récupère son historique automatiquement.
- Tu peux refaire l'import plus tard avec un nouvel export : les playlists sont mises à jour, et seule l'écoute plus récente est ajoutée, sans doublons.

**Partager une playlist**
- Le bouton **Partager** propose deux choix :
  - *Playlist seule* : un petit fichier `.efplaylist` avec les titres, les pochettes et ton pseudo. Ton ami doit déjà avoir les musiques.
  - *Avec les musiques* : un dossier avec le `.efplaylist` et une copie des MP3 et des clips. Zippe-le et envoie-le.
- Pour **importer**, clique sur la flèche à côté de « Playlists ». Si les musiques sont dans le dossier, elles sont ajoutées à ta bibliothèque. Les morceaux que tu n'as pas restent affichés en « absents ». Dès que tu ajoutes le bon fichier, ils rejoignent la playlist tout seuls.

## Raccourcis

| Touche | Action |
|---|---|
| Espace | Lecture / pause |
| ← / → | Reculer / avancer de 5 s |
| Ctrl + ← / → | Morceau précédent / suivant |
| C | Ouvrir / fermer le clip |
| Échap | Fermer le clip ou la fenêtre ouverte |

## Où sont stockées les données

Les fichiers de musique ne sont jamais copiés ni modifiés : Ednid Music garde seulement leur chemin. Les données sont dans le dossier utilisateur de l'application, sous-dossier `data/` :

- Windows : `%APPDATA%\Ednid Music\data\`
- macOS : `~/Library/Application Support/Ednid Music/data/`
- Linux : `~/.config/Ednid Music/data/`

| Fichier | Contenu |
|---|---|
| `library.json` | Morceaux, chemins, infos, clips associés |
| `stats.json` | Temps d'écoute par morceau et par jour |
| `playlists.json` | Tes playlists |
| `settings.json` | Volume, pseudo |
| `covers/` | Pochettes extraites ou choisies |

Si tu déplaces tes musiques, ré-ajoute le dossier. Les morceaux introuvables sont sautés pendant la lecture.

## Structure du code

```
main.js            processus principal : fenêtres, fichiers, stockage, protocole media://
preload.js         pont sécurisé entre l'interface et main.js
src/metadata.js    lecture des tags MP3/MP4 et des pochettes (sans dépendance)
src/spotify.js     lecture de l'export de données Spotify (zip ou .json)
renderer/          interface (HTML/CSS/JS sans framework)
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
