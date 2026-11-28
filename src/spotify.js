// Lecture de l'export « Télécharger tes données » de Spotify (zip ou fichiers .json).
// Ce n'est jamais de l'audio : juste les playlists, les titres likés et l'historique d'écoute.
'use strict';
const fsp = require('fs').promises;
const path = require('path');
const zlib = require('zlib');

/* --------------------- Lecteur zip minimal (sans dépendance) --------------------- */
function readZip(buf, keep) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("ce fichier n'est pas un zip valide");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let i = 0; i < count && p + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    p += 46 + nlen + elen + clen;
    if (!keep(name)) continue;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + csize);
    if (method === 0) out.push({ name, text: data.toString('utf8') });
    else if (method === 8) out.push({ name, text: zlib.inflateRawSync(data).toString('utf8') });
  }
  return out;
}

const KIND = name => {
  const b = path.basename(name);
  if (/^Playlist\d*\.json$/i.test(b)) return 'playlist';
  if (/^YourLibrary\.json$/i.test(b)) return 'library';
  if (/^(Streaming_History_Audio|endsong).*\.json$/i.test(b)) return 'extended';
  if (/^StreamingHistory(_music)?_?\d*\.json$/i.test(b)) return 'history';
  return null;
};

/* ------------------------------- Interprétation ------------------------------- */
const str = v => (typeof v === 'string' ? v.trim().slice(0, 300) : '');

// « spotify:local:Artiste:Album:Titre:durée » (fichiers locaux ajoutés dans Spotify)
function parseLocalUri(uri) {
  const parts = String(uri || '').split(':');
  if (parts[1] !== 'local' || parts.length < 5) return null;
  const dec = s => { try { return decodeURIComponent(String(s).replace(/\+/g, ' ')); } catch { return s; } };
  return { artist: dec(parts[2]), album: dec(parts[3]), title: dec(parts[4]) };
}

function parsePlaylistItem(it) {
  if (!it || it.episode) return null;
  if (it.track) {
    const t = it.track;
    const title = str(t.trackName || t.name);
    if (!title) return null;
    return { title, artist: str(t.artistName || t.artist), album: str(t.albumName || t.album) };
  }
  if (it.localTrack) {
    const l = parseLocalUri(it.localTrack.uri);
    if (l && l.title) return l;
  }
  return null;
}

function interpret(files) {
  const playlists = [];
  let liked = [];
  const basic = [];
  const extended = [];
  for (const f of files) {
    let d;
    try { d = JSON.parse(f.text); } catch { continue; }
    switch (KIND(f.name)) {
      case 'playlist':
        for (const pl of (d && d.playlists) || []) {
          const tracks = (pl.items || []).map(parsePlaylistItem).filter(Boolean);
          playlists.push({ name: str(pl.name) || 'Playlist Spotify', description: str(pl.description), tracks });
        }
        break;
      case 'library':
        liked = ((d && d.tracks) || []).map(t => ({ title: str(t.track || t.trackName), artist: str(t.artist || t.artistName), album: str(t.album || t.albumName) })).filter(t => t.title);
        break;
      case 'history':
        for (const e of Array.isArray(d) ? d : []) {
          const title = str(e.trackName);
          const ts = Date.parse(String(e.endTime || '').replace(' ', 'T') + 'Z');
          if (title && Number.isFinite(ts) && e.msPlayed > 0) basic.push({ ts, title, artist: str(e.artistName), album: '', ms: e.msPlayed });
        }
        break;
      case 'extended':
        for (const e of Array.isArray(d) ? d : []) {
          const title = str(e.master_metadata_track_name);
          const ts = Date.parse(e.ts);
          if (title && Number.isFinite(ts) && e.ms_played > 0) {
            extended.push({ ts, title, artist: str(e.master_metadata_album_artist_name), album: str(e.master_metadata_album_album_name), ms: e.ms_played });
          }
        }
        break;
    }
  }
  // l'historique étendu (plus complet) remplace l'historique simple s'il est présent
  const history = (extended.length ? extended : basic).sort((a, b) => a.ts - b.ts);
  return { playlists, liked, history, historyKind: extended.length ? 'extended' : basic.length ? 'basic' : null };
}

async function readSpotifyExport(paths) {
  const files = [];
  for (const p of paths) {
    const buf = await fsp.readFile(p);
    if (buf.length > 1024 * 1024 * 1024) throw new Error('fichier trop lourd');
    if (/\.zip$/i.test(p)) files.push(...readZip(buf, n => !!KIND(n)));
    else if (KIND(p)) files.push({ name: p, text: buf.toString('utf8') });
  }
  if (!files.length) throw new Error("aucune donnée Spotify trouvée (choisis le fichier my_spotify_data.zip ou les fichiers .json qu'il contient)");
  return interpret(files);
}

module.exports = { readSpotifyExport, interpret, readZip };
