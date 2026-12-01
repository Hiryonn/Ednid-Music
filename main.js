'use strict';
const { app, BrowserWindow, ipcMain, dialog, protocol, nativeImage, shell, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const crypto = require('crypto');
const { Readable } = require('stream');
const { readMetadata, fromFilename, SUPPORTED_EXT, VIDEO_EXT } = require('./src/metadata');
const { readSpotifyExport } = require('./src/spotify');
const { Subsonic } = require('./src/subsonic');
const { AudioCache } = require('./src/cache');
const uploader = require('./src/uploader');
const ednidLink = require('./src/ednid-link'); // compte, thème, présence, « Reprendre » (launcher Ednid Factory)

// Le logiciel s'appelait « Ednid Music » : on garde le même dossier de données
// pour ne perdre ni la bibliothèque, ni les playlists, ni les réglages après le renommage.
app.setPath('userData', path.join(app.getPath('appData'), 'Ednid Music'));
let ednid = null;

protocol.registerSchemesAsPrivileged([{
  scheme: 'media',
  privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true, bypassCSP: true },
}]);

let win;
let DATA_DIR;
let COVERS_DIR;
const store = {
  library: { tracks: [] },
  stats: { tracks: {}, daily: {}, ghosts: {}, spotifyUntil: 0 },
  playlists: { list: [] },
  settings: { volume: 0.8, pseudo: '', server: null, cacheMaxGB: 2 },
};
const FILES = { library: 'library.json', stats: 'stats.json', playlists: 'playlists.json', settings: 'settings.json' };

/* ------------------------------- Stockage -------------------------------- */
function loadAll() {
  for (const [key, file] of Object.entries(FILES)) {
    try { store[key] = { ...store[key], ...JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8')) }; } catch { /* premier lancement */ }
  }
}
const timers = {};
function writeNow(key) {
  clearTimeout(timers[key]);
  delete timers[key];
  const file = path.join(DATA_DIR, FILES[key]);
  fs.writeFileSync(file + '.tmp', JSON.stringify(store[key]));
  fs.renameSync(file + '.tmp', file);
}
function save(key) {
  clearTimeout(timers[key]);
  timers[key] = setTimeout(() => writeNow(key), 400);
}
function flushAll() { for (const key of Object.keys(timers)) writeNow(key); }

const tracks = () => store.library.tracks;
const byId = id => tracks().find(t => t.id === id);
const hashId = p => crypto.createHash('sha1').update(path.resolve(p).toLowerCase()).digest('hex').slice(0, 16);

/* ------------------- Protocole media:// (lecture + seek) ------------------- */
const MIME = {
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav', '.flac': 'audio/flac',
  '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm',
  '.mov': 'video/quicktime', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
};

function isAllowed(p) {
  const n = path.resolve(p);
  if (n.startsWith(path.resolve(COVERS_DIR) + path.sep)) return true;
  return tracks().some(t => (t.path && path.resolve(t.path) === n) || (t.clipPath && path.resolve(t.clipPath) === n));
}

function registerMediaProtocol() {
  protocol.handle('media', async req => {
    const u = new URL(req.url);
    if (u.host === 'nd') return handleServerMedia(u, req);
    const p = decodeURIComponent(u.pathname.slice(1));
    if (!isAllowed(p)) return new Response('Forbidden', { status: 403 });
    return serveFile(p, req);
  });
}

// Sert un fichier local avec prise en charge du « Range » (avance rapide dans la musique)
async function serveFile(p, req) {
    let st;
    try { st = await fsp.stat(p); } catch { return new Response('Not found', { status: 404 }); }
    const size = st.size;
    const headers = {
      'Content-Type': MIME[path.extname(p).toLowerCase()] || 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache',
    };
    const range = req.headers.get('range');
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range) || [];
      let start = m[1] ? parseInt(m[1], 10) : 0;
      let end = m[2] ? parseInt(m[2], 10) : size - 1;
      if (!m[1] && m[2]) { start = Math.max(0, size - parseInt(m[2], 10)); end = size - 1; }
      end = Math.min(end, size - 1);
      if (start >= size || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
      return new Response(Readable.toWeb(fs.createReadStream(p, { start, end })), {
        status: 206,
        headers: { ...headers, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}` },
      });
    }
    return new Response(Readable.toWeb(fs.createReadStream(p)), { status: 200, headers: { ...headers, 'Content-Length': String(size) } });
}

/* ------------------------------ Serveur Navidrome ------------------------------ */
let CACHE;
let clientCache = null;

// Mots de passe chiffrés avec le coffre de Windows (DPAPI) quand c'est disponible
function seal(str) {
  if (!str) return '';
  if (safeStorage.isEncryptionAvailable()) return 'enc:' + safeStorage.encryptString(str).toString('base64');
  return 'plain:' + Buffer.from(str, 'utf8').toString('base64');
}
function unseal(v) {
  if (!v) return '';
  try {
    if (v.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(v.slice(4), 'base64'));
    if (v.startsWith('plain:')) return Buffer.from(v.slice(6), 'base64').toString('utf8');
  } catch { /* coffre indisponible */ }
  return '';
}

function client() {
  const s = store.settings.server;
  if (!s || !s.url || !s.user) return null;
  const key = `${s.url}|${s.user}|${s.password}`;
  if (!clientCache || clientCache.key !== key) clientCache = { key, c: new Subsonic({ url: s.url, user: s.user, password: unseal(s.password) }) };
  return clientCache.c;
}

const send = (ch, data) => { if (win && !win.isDestroyed()) win.webContents.send(ch, data); };
const safeFile = id => String(id).replace(/[^\w.-]/g, '_').slice(0, 120);
const withTimeout = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);

async function handleServerMedia(u, req) {
  const [, kind, raw] = u.pathname.split('/');
  const id = decodeURIComponent(raw || '');
  const c = client();
  if (!c || !id) return new Response('Serveur non configuré', { status: 503 });
  try {
    if (kind === 'cover') {
      const f = path.join(COVERS_DIR, `nd-${safeFile(id)}.jpg`);
      if (fs.existsSync(f)) return serveFile(f, req);
      const r = await fetch(c.coverUrl(id, 400), { signal: AbortSignal.timeout(20000) });
      if (!r.ok) return new Response('Not found', { status: 404 });
      const buf = Buffer.from(await r.arrayBuffer());
      await fsp.writeFile(f, buf);
      return new Response(buf, { headers: { 'Content-Type': r.headers.get('content-type') || 'image/jpeg', 'Access-Control-Allow-Origin': '*' } });
    }
    if (kind === 'stream') {
      const cached = CACHE.pathFor(id);
      if (cached) return serveFile(cached, req);
      const t = tracks().find(x => x.remote && x.remote.id === id);
      // On télécharge le morceau entier une fois (pour le cache) ; s'il arrive vite, on le lit depuis le disque
      const job = CACHE.download(id, c.downloadUrl(id), t && t.remote.suffix);
      job.then(() => send('cache:changed', CACHE.status())).catch(() => {});
      const file = await withTimeout(job.catch(() => null), 5000);
      if (file) return serveFile(file, req);
      // fichier lourd ou connexion lente : lecture directe depuis le serveur pendant le téléchargement
      const headers = {};
      const range = req.headers.get('range');
      if (range) headers.Range = range;
      const r = await fetch(c.streamUrl(id), { headers });
      const h = { 'Access-Control-Allow-Origin': '*' };
      for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges']) if (r.headers.get(k)) h[k] = r.headers.get(k);
      return new Response(r.body, { status: r.status, headers: h });
    }
  } catch (err) {
    return new Response(String(err.message || err), { status: 502 });
  }
  return new Response('Not found', { status: 404 });
}

function songToTrack(s, prev) {
  const o = (prev && prev.overrides) || {};
  return {
    id: 'nd:' + s.id,
    path: null,
    remote: { id: String(s.id), coverArt: s.coverArt || null, suffix: s.suffix || 'mp3', size: s.size || 0, serverPath: s.path || '' },
    title: o.title || s.title || 'Sans titre',
    artist: o.artist || s.artist || s.displayArtist || 'Artiste inconnu',
    album: o.album || s.album || '',
    overrides: prev && prev.overrides,
    duration: s.duration || 0,
    hasVideo: false,
    clipPath: (prev && prev.clipPath) || null,
    cover: prev && prev.coverSource && prev.cover ? prev.cover : null, // pochette choisie dans Spot-On
    coverSource: prev && prev.cover ? prev.coverSource : null,
    coverUrl: s.coverArt ? 'media://nd/cover/' + encodeURIComponent(s.coverArt) : null,
    addedAt: (prev && prev.addedAt) || Date.parse(s.created) || Date.now(),
    probed: true,
  };
}

async function syncServer() {
  const c = client();
  if (!c) throw new Error('aucun serveur configuré');
  const songs = await c.allSongs(n => send('server:progress', { phase: 'songs', n }));
  const prev = new Map(tracks().filter(t => t.remote).map(t => [t.remote.id, t]));
  const remote = songs.map(s => songToTrack(s, prev.get(String(s.id))));
  const keep = new Set(remote.map(t => t.remote.id));
  const removed = [...prev.keys()].filter(id => !keep.has(id)).length;
  store.library.tracks = [...tracks().filter(t => !t.remote), ...remote];
  store.settings.server.lastSync = Date.now();
  save('library');
  save('settings');
  return { count: remote.length, removed };
}

// Transfère l'historique d'écoute d'un morceau à un autre (fantôme Spotify → fichier, fichier local → serveur…)
function mergeStatsInto(from, to) {
  const st = store.stats;
  const a = st.tracks[from];
  if (a) {
    const b = (st.tracks[to] ||= { seconds: 0, plays: 0, lastPlayed: 0 });
    b.seconds += a.seconds || 0;
    b.plays += a.plays || 0;
    b.lastPlayed = Math.max(b.lastPlayed || 0, a.lastPlayed || 0);
    delete st.tracks[from];
  }
  for (const day of Object.values(st.daily)) if (day[from]) { day[to] = (day[to] || 0) + day[from]; delete day[from]; }
  if (st.ghosts) delete st.ghosts[from];
}

function serverInfo() {
  const s = store.settings.server;
  const usage = CACHE ? CACHE.usage() : null;
  return {
    configured: !!(s && s.url),
    url: s ? s.url : '',
    user: s ? s.user : '',
    hasPassword: !!(s && s.password),
    lastSync: s ? s.lastSync || 0 : 0,
    sftp: s && s.sftp ? { host: s.sftp.host, port: s.sftp.port, user: s.sftp.user, remoteDir: s.sftp.remoteDir, hasPassword: !!s.sftp.password } : null,
    ffmpeg: !!uploader.ffmpegPath(),
    cacheMaxGB: store.settings.cacheMaxGB,
    cache: usage,
  };
}

function sftpConfig() {
  const s = store.settings.server;
  if (!s || !s.sftp || !s.sftp.host) return null;
  return { host: s.sftp.host, port: s.sftp.port || 22, username: s.sftp.user, password: unseal(s.sftp.password), remoteDir: s.sftp.remoteDir || '/music' };
}

/* ------------------------------ Bibliothèque ------------------------------ */
async function walk(dir, out) {
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await walk(full, out);
    else if (SUPPORTED_EXT.includes(path.extname(e.name).toLowerCase())) out.push(full);
  }
}

async function writeCover(rawId, mime, data) {
  const id = String(rawId).replace(/[^\w-]/g, '_'); // « nd:123 » → nom de fichier valide sous Windows
  for (const old of await fsp.readdir(COVERS_DIR)) if (old.startsWith(id + '.') || old.startsWith(id + '-')) await fsp.rm(path.join(COVERS_DIR, old), { force: true });
  const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
  // nom unique pour casser le cache d'image du navigateur
  const file = path.join(COVERS_DIR, `${id}-${Date.now().toString(36)}.${ext}`);
  await fsp.writeFile(file, data);
  return file;
}

async function buildTrack(p) {
  const meta = await readMetadata(p).catch(() => ({}));
  const fb = fromFilename(p);
  const id = hashId(p);
  const t = {
    id,
    path: p,
    title: meta.title || fb.title,
    artist: meta.artist || fb.artist || 'Artiste inconnu',
    album: meta.album || '',
    duration: meta.duration || 0,
    hasVideo: !!meta.hasVideo,
    clipPath: null,
    cover: null,
    coverSource: null,
    addedAt: Date.now(),
    probed: false,
  };
  if (meta.picture) {
    t.cover = await writeCover(id, meta.picture.mime, meta.picture.data);
    t.coverSource = 'embedded';
  }
  return t;
}

// Un .mp3 et un .mp4 de même nom dans le même dossier = un morceau + son clip.
async function importPaths(paths) {
  const known = new Map(tracks().map(t => [path.resolve(t.path), t]));
  const groups = new Map();
  for (const p of paths) {
    const key = path.join(path.dirname(p), path.basename(p, path.extname(p))).toLowerCase();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  let added = 0;
  let clips = 0;
  for (const files of groups.values()) {
    const audio = files.filter(f => !VIDEO_EXT.includes(path.extname(f).toLowerCase()));
    const video = files.filter(f => VIDEO_EXT.includes(path.extname(f).toLowerCase()));
    const items = audio.length && video.length ? [[audio[0], video[0]], ...audio.slice(1).map(a => [a, null])] : files.map(f => [f, null]);
    for (const [main, clip] of items) {
      let t = known.get(path.resolve(main));
      if (!t) {
        t = await buildTrack(main);
        tracks().push(t);
        known.set(path.resolve(main), t);
        added++;
      }
      if (clip && !t.clipPath) { t.clipPath = clip; clips++; }
    }
  }
  save('library');
  return { added, clips };
}

/* ---------------------------------- IPC ---------------------------------- */
function sanitizeStr(s, max = 200) { return typeof s === 'string' ? s.slice(0, max) : ''; }
const IMG_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

function thumbDataUrl(p, size = 200) {
  if (!p) return null;
  try {
    let img = nativeImage.createFromPath(p);
    if (img.isEmpty()) return null;
    if (img.getSize().width > size) img = img.resize({ width: size, quality: 'good' });
    return 'data:image/jpeg;base64,' + img.toJPEG(82).toString('base64');
  } catch { return null; }
}

function registerIpc() {
  ipcMain.handle('state:get', () => ({ ...store, coversDir: COVERS_DIR }));

  ipcMain.handle('library:addFiles', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Ajouter des musiques',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Musiques et clips', extensions: SUPPORTED_EXT.map(e => e.slice(1)) }],
    });
    if (r.canceled) return null;
    return { ...(await importPaths(r.filePaths)), tracks: tracks() };
  });

  ipcMain.handle('library:addFolder', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Ajouter un dossier', properties: ['openDirectory'] });
    if (r.canceled) return null;
    const found = [];
    await walk(r.filePaths[0], found);
    return { ...(await importPaths(found)), tracks: tracks() };
  });

  ipcMain.handle('library:addPaths', async (_e, paths) => {
    const found = [];
    for (const p of paths || []) {
      try {
        const st = await fsp.stat(p);
        if (st.isDirectory()) await walk(p, found);
        else if (SUPPORTED_EXT.includes(path.extname(p).toLowerCase())) found.push(p);
      } catch { /* ignoré */ }
    }
    return { ...(await importPaths(found)), tracks: tracks() };
  });

  ipcMain.handle('track:update', (_e, id, patch) => {
    const t = byId(id);
    if (!t) return null;
    for (const k of ['title', 'artist', 'album']) {
      if (!(k in patch)) continue;
      t[k] = sanitizeStr(patch[k]) || t[k];
      if (t.remote) (t.overrides ||= {})[k] = t[k]; // gardé lors des prochaines synchros du serveur
    }
    for (const k of ['duration']) if (typeof patch[k] === 'number' && Number.isFinite(patch[k])) t[k] = patch[k];
    for (const k of ['hasVideo', 'probed']) if (k in patch) t[k] = !!patch[k];
    save('library');
    return t;
  });

  ipcMain.handle('track:remove', async (_e, id) => {
    const t = byId(id);
    if (!t) return false;
    if (t.cover) await fsp.rm(t.cover, { force: true });
    store.library.tracks = tracks().filter(x => x.id !== id);
    for (const pl of store.playlists.list) pl.items = (pl.items || []).filter(x => x !== id);
    save('library');
    save('playlists');
    return true;
  });

  ipcMain.handle('track:reveal', (_e, id) => { const t = byId(id); if (t && t.path) shell.showItemInFolder(t.path); });

  ipcMain.handle('cover:choose', async (_e, id) => {
    const t = byId(id);
    if (!t) return null;
    const r = await dialog.showOpenDialog(win, {
      title: 'Choisir une pochette',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
    });
    if (r.canceled) return null;
    const src = r.filePaths[0];
    t.cover = await writeCover(id, MIME[path.extname(src).toLowerCase()] || 'image/jpeg', await fsp.readFile(src));
    t.coverSource = 'custom';
    save('library');
    return t;
  });

  ipcMain.handle('cover:setData', async (_e, id, dataUrl, auto) => {
    const t = byId(id);
    if (!t || !IMG_RE.test(dataUrl)) return null;
    if (auto && t.cover) return t; // ne jamais écraser une pochette existante automatiquement
    const [, kind, b64] = /^data:image\/(\w+);base64,(.*)$/.exec(dataUrl);
    t.cover = await writeCover(id, 'image/' + kind, Buffer.from(b64, 'base64'));
    t.coverSource = auto ? 'frame-auto' : 'frame';
    save('library');
    return t;
  });

  ipcMain.handle('cover:remove', async (_e, id) => {
    const t = byId(id);
    if (!t) return null;
    if (t.cover) await fsp.rm(t.cover, { force: true });
    t.cover = null;
    t.coverSource = null;
    save('library');
    return t;
  });

  ipcMain.handle('clip:choose', async (_e, id) => {
    const t = byId(id);
    if (!t) return null;
    const r = await dialog.showOpenDialog(win, {
      title: 'Associer un clip vidéo',
      properties: ['openFile'],
      filters: [{ name: 'Vidéos', extensions: VIDEO_EXT.map(e => e.slice(1)) }],
    });
    if (r.canceled) return null;
    t.clipPath = r.filePaths[0];
    save('library');
    return t;
  });

  ipcMain.handle('clip:remove', (_e, id) => {
    const t = byId(id);
    if (!t) return null;
    t.clipPath = null;
    save('library');
    return t;
  });

  // entries : [{ id, seconds, plays }] ; date : 'AAAA-MM-JJ' (date locale du lecteur)
  ipcMain.handle('stats:add', (_e, date, entries) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const day = (store.stats.daily[date] ||= {});
    for (const { id, seconds, plays } of entries || []) {
      if (!byId(id)) continue;
      const s = (store.stats.tracks[id] ||= { seconds: 0, plays: 0, lastPlayed: 0 });
      const sec = Math.max(0, Math.min(Number(seconds) || 0, 3600));
      s.seconds += sec;
      s.plays += Math.max(0, Math.min(Number(plays) || 0, 10));
      s.lastPlayed = Date.now();
      day[id] = (day[id] || 0) + sec;
    }
    save('stats');
  });

  /* ---------------------------- Import Spotify ---------------------------- */
  ipcMain.handle('spotify:pick', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Choisir ton export Spotify (my_spotify_data.zip)',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Export Spotify', extensions: ['zip', 'json'] }],
    });
    if (r.canceled) return null;
    try { return { data: await readSpotifyExport(r.filePaths) }; } catch (err) { return { error: err.message }; }
  });

  ipcMain.handle('open:spotifyPrivacy', () => shell.openExternal('https://www.spotify.com/account/privacy/'));

  // Historique importé : ids de la bibliothèque, ou « fantômes » sp:… pour les titres que tu n'as pas en fichier
  const GHOST_RE = /^sp:[a-f0-9]{16}$/;
  const validId = id => !!byId(id) || GHOST_RE.test(id);
  ipcMain.handle('stats:importExternal', (_e, payload) => {
    const st = store.stats;
    st.ghosts ||= {};
    for (const [id, g] of Object.entries(payload.ghosts || {})) {
      if (GHOST_RE.test(id)) st.ghosts[id] = { title: sanitizeStr(g.title), artist: sanitizeStr(g.artist), album: sanitizeStr(g.album) };
    }
    for (const [date, m] of Object.entries(payload.daily || {})) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      const day = (st.daily[date] ||= {});
      for (const [id, sec] of Object.entries(m)) {
        if (!validId(id) || !(sec > 0)) continue;
        day[id] = (day[id] || 0) + sec;
        const t = (st.tracks[id] ||= { seconds: 0, plays: 0, lastPlayed: 0 });
        t.seconds += sec;
      }
    }
    for (const [id, n] of Object.entries(payload.plays || {})) if (validId(id) && st.tracks[id]) st.tracks[id].plays += Math.max(0, n | 0);
    for (const [id, ts] of Object.entries(payload.last || {})) if (st.tracks[id]) st.tracks[id].lastPlayed = Math.max(st.tracks[id].lastPlayed || 0, +ts || 0);
    if (Number.isFinite(payload.until)) st.spotifyUntil = Math.max(st.spotifyUntil || 0, payload.until);
    save('stats');
    return st;
  });

  // Un titre « fantôme » vient d'arriver dans la bibliothèque : on lui transfère son historique
  ipcMain.handle('stats:merge', (_e, pairs) => {
    const st = store.stats;
    for (const { from, to } of pairs || []) {
      if (!GHOST_RE.test(from) || !byId(to)) continue;
      mergeStatsInto(from, to);
    }
    save('stats');
    return st;
  });

  /* ----------------------------- Serveur Navidrome ----------------------------- */
  ipcMain.handle('server:get', () => serverInfo());

  ipcMain.handle('server:save', async (_e, cfg) => {
    const prev = store.settings.server || {};
    const password = cfg.password ? cfg.password : unseal(prev.password);
    const test = new Subsonic({ url: cfg.url, user: cfg.user, password });
    try { await test.ping(); } catch (err) { return { error: err.message }; }
    const sftpPass = cfg.sftp && cfg.sftp.password ? cfg.sftp.password : prev.sftp ? unseal(prev.sftp.password) : '';
    store.settings.server = {
      url: test.base,
      user: sanitizeStr(cfg.user, 100),
      password: seal(password),
      lastSync: prev.url === test.base ? prev.lastSync || 0 : 0,
      sftp: cfg.sftp && cfg.sftp.host ? {
        host: sanitizeStr(cfg.sftp.host, 200),
        port: Number(cfg.sftp.port) || 22,
        user: sanitizeStr(cfg.sftp.user, 100),
        password: seal(sftpPass),
        remoteDir: sanitizeStr(cfg.sftp.remoteDir, 300) || '/music',
      } : null,
    };
    clientCache = null;
    save('settings');
    return { info: serverInfo() };
  });

  ipcMain.handle('server:testSftp', async (_e, cfg) => {
    const prev = (store.settings.server && store.settings.server.sftp) || {};
    try {
      await uploader.testSftp({ host: cfg.host, port: cfg.port, username: cfg.user, password: cfg.password || unseal(prev.password), remoteDir: cfg.remoteDir || '/music' });
      return { ok: true };
    } catch (err) { return { error: err.message }; }
  });

  ipcMain.handle('server:disconnect', (_e, removeTracks) => {
    store.settings.server = null;
    clientCache = null;
    if (removeTracks) store.library.tracks = tracks().filter(t => !t.remote);
    save('settings');
    save('library');
    return { tracks: tracks() };
  });

  ipcMain.handle('server:sync', async () => {
    try {
      const r = await syncServer();
      return { ...r, tracks: tracks(), info: serverInfo(), cache: CACHE.status() };
    } catch (err) { return { error: err.message }; }
  });

  ipcMain.handle('server:scrobble', async (_e, songId) => {
    const c = client();
    if (c) await c.scrobble(songId).catch(() => {});
  });

  ipcMain.handle('cache:status', () => ({ status: CACHE.status(), usage: CACHE.usage() }));
  ipcMain.handle('cache:setMax', async (_e, gb) => {
    const v = Math.max(0.25, Math.min(500, Number(gb) || 2));
    store.settings.cacheMaxGB = v;
    save('settings');
    await CACHE.setMax(v * 1024 ** 3);
    return { status: CACHE.status(), usage: CACHE.usage() };
  });
  ipcMain.handle('cache:clear', async () => { await CACHE.clear({ keepPinned: true }); return { status: CACHE.status(), usage: CACHE.usage() }; });
  ipcMain.handle('cache:remove', async (_e, songIds) => { await CACHE.remove(songIds || []); return { status: CACHE.status(), usage: CACHE.usage() }; });
  ipcMain.handle('cache:unpin', async (_e, songIds) => { await CACHE.unpin(songIds || []); return { status: CACHE.status(), usage: CACHE.usage() }; });

  // « Garder hors ligne » : téléchargement en tâche de fond, avec progression
  ipcMain.handle('cache:pin', async (_e, songIds) => {
    const c = client();
    if (!c) return { error: 'aucun serveur configuré' };
    let done = 0;
    let failed = 0;
    const ids = (songIds || []).slice(0, 5000);
    for (const id of ids) {
      const t = tracks().find(x => x.remote && x.remote.id === id);
      try { await CACHE.download(id, c.downloadUrl(id), t && t.remote.suffix, { pinned: true }); } catch { failed++; }
      done++;
      send('cache:progress', { done, total: ids.length });
    }
    send('cache:changed', CACHE.status());
    return { done, failed, status: CACHE.status(), usage: CACHE.usage() };
  });

  // Envoi de morceaux locaux sur le serveur
  ipcMain.handle('server:upload', async (_e, trackIds, opts = {}) => {
    const cfg = sftpConfig();
    const c = client();
    if (!cfg || !c) return { error: "configure d'abord l'accès SFTP dans les réglages du serveur" };
    const ffmpeg = !!uploader.ffmpegPath();
    const compress = ffmpeg && [96, 128, 160].includes(opts.compress) ? opts.compress : false;
    const items = [];
    const skipped = [];
    for (const id of trackIds || []) {
      const t = byId(id);
      if (!t || t.remote || !t.path) continue;
      // un .mp4 avec vidéo : on n'envoie que le son, ce qui demande la compression
      if (t.hasVideo && !compress) { skipped.push({ id, error: 'clip vidéo : active la compression Opus pour envoyer seulement le son' }); continue; }
      items.push({ id, path: t.path, title: t.title, artist: t.artist, album: t.album, cover: t.cover });
    }
    let results;
    try {
      results = await uploader.uploadTracks(cfg, items, {
        compress,
        onProgress: (done, total, it, status) => send('upload:progress', { done, total, title: it.title, status }),
      });
    } catch (err) { return { error: err.message }; }
    results.push(...skipped.map(x => ({ ...x, ok: false })));
    const sent = results.filter(r => r.ok);
    if (!sent.length) return { results, pairs: [], tracks: tracks() };

    // Navidrome repère les nouveaux fichiers, puis on met la bibliothèque à jour
    send('upload:progress', { done: items.length, total: items.length, status: 'scan' });
    await c.startScan().catch(() => {});
    const started = Date.now();
    await new Promise(r => setTimeout(r, 2000));
    while (Date.now() - started < 120000) {
      const st = await c.scanStatus().catch(() => ({ scanning: false }));
      if (!st.scanning) break;
      await new Promise(r => setTimeout(r, 2000));
    }
    await syncServer().catch(() => {});

    // On relie chaque fichier envoyé à sa version serveur
    const root = cfg.remoteDir.replace(/\/+$/, '');
    const norm = s => String(s || '').replace(/\\/g, '/').toLowerCase();
    const pairs = [];
    for (const r of sent) {
      const rel = norm(r.remotePath.startsWith(root + '/') ? r.remotePath.slice(root.length + 1) : r.remotePath);
      const remote = tracks().find(t => t.remote && t.remote.serverPath && (norm(t.remote.serverPath) === rel || rel.endsWith('/' + norm(t.remote.serverPath)) || norm(t.remote.serverPath).endsWith(rel)));
      if (remote) pairs.push({ from: r.id, to: remote.id, remotePath: r.remotePath });
      else r.pending = true; // pas encore vu par le serveur : il apparaîtra à la prochaine synchro
    }
    if (opts.replace) {
      for (const { from, to } of pairs) {
        const local = byId(from);
        const remote = byId(to);
        if (!local || !remote) continue;
        mergeStatsInto(from, to);
        // le clip reste sur le PC et suit le morceau
        remote.clipPath = local.hasVideo ? local.path : local.clipPath || null;
        if (!remote.coverUrl && local.cover) { remote.cover = local.cover; remote.coverSource = 'custom'; }
        store.library.tracks = tracks().filter(t => t.id !== from);
      }
      for (const pl of store.playlists.list) pl.items = (pl.items || []).map(id => (pairs.find(p => p.from === id) || {}).to || id);
      save('library');
      save('stats');
      save('playlists');
    }
    return { results, pairs, tracks: tracks(), stats: store.stats, playlists: store.playlists.list };
  });

  ipcMain.handle('server:deleteTracks', async (_e, trackIds) => {
    const cfg = sftpConfig();
    if (!cfg) return { error: "configure d'abord l'accès SFTP dans les réglages du serveur" };
    const root = cfg.remoteDir.replace(/\/+$/, '');
    const list = (trackIds || []).map(byId).filter(t => t && t.remote && t.remote.serverPath);
    try { await uploader.deleteRemote(cfg, list.map(t => `${root}/${t.remote.serverPath.replace(/\\/g, '/')}`)); } catch (err) { return { error: err.message }; }
    await CACHE.remove(list.map(t => t.remote.id));
    const c = client();
    if (c) await c.startScan().catch(() => {});
    store.library.tracks = tracks().filter(t => !list.includes(t));
    save('library');
    return { tracks: tracks(), removed: list.length };
  });

  /* ------------------------- Synchro des playlists ------------------------- */
  // Règle simple : la dernière modification gagne ; si les deux côtés ont changé, Spot-On gagne.
  ipcMain.handle('playlists:syncRemote', async (_e, list) => {
    const c = client();
    if (!c) return { error: 'aucun serveur configuré' };
    const known = new Set(tracks().filter(t => t.remote).map(t => t.remote.id));
    const ndIds = p => (p.items || []).filter(id => id.startsWith('nd:')).map(id => id.slice(3)).filter(id => known.has(id));
    const sig = p => JSON.stringify([p.name, ndIds(p)]);
    let remote;
    try { remote = await c.playlists(); } catch (err) { return { error: err.message }; }
    const byRemote = new Map(remote.map(r => [String(r.id), r]));
    let pushed = 0;
    let pulled = 0;
    let created = 0;
    try {
      for (const p of list) {
        if (!p.remoteId) continue;
        const r = byRemote.get(String(p.remoteId));
        byRemote.delete(String(p.remoteId));
        if (!r) { p.remoteId = null; p.syncRemote = false; continue; } // supprimée sur le serveur
        const localChanged = sig(p) !== p.syncedSig;
        const serverChanged = r.changed !== p.syncedChanged;
        if (localChanged) {
          if (r.name !== p.name) await c.renamePlaylist(r.id, p.name);
          await c.savePlaylist({ playlistId: r.id, songIds: ndIds(p) });
          const fresh = await c.playlist(r.id);
          p.syncedChanged = fresh.changed;
          p.syncedSig = sig(p);
          pushed++;
        } else if (serverChanged) {
          const full = await c.playlist(r.id);
          const localOnly = (p.items || []).filter(id => !id.startsWith('nd:'));
          p.items = [...(full.entry || []).map(e => 'nd:' + e.id), ...localOnly];
          p.name = full.name || p.name;
          p.syncedChanged = full.changed;
          p.syncedSig = sig(p);
          pulled++;
        }
      }
      for (const p of list) {
        if (!p.syncRemote || p.remoteId) continue;
        let made = await c.savePlaylist({ name: p.name, songIds: ndIds(p) });
        if (!made || !made.id) made = (await c.playlists()).filter(r => r.name === p.name).sort((a, b) => String(b.created).localeCompare(String(a.created)))[0];
        if (made) {
          const fresh = await c.playlist(made.id);
          p.remoteId = String(made.id);
          p.syncedChanged = fresh.changed;
          p.syncedSig = sig(p);
          created++;
        }
      }
      for (const r of byRemote.values()) {
        const full = await c.playlist(r.id);
        const p = {
          id: crypto.randomUUID(), name: r.name || 'Playlist', description: r.comment || '', cover: null,
          items: (full.entry || []).map(e => 'nd:' + e.id), missing: [], createdAt: Date.now(),
          source: 'navidrome', remoteId: String(r.id), syncRemote: true, syncedChanged: full.changed,
        };
        p.syncedSig = sig(p);
        list.push(p);
        pulled++;
      }
    } catch (err) {
      store.playlists.list = list;
      save('playlists');
      return { error: err.message, playlists: list };
    }
    store.playlists.list = list;
    save('playlists');
    return { playlists: list, pushed, pulled, created };
  });

  ipcMain.handle('playlists:deleteRemote', async (_e, remoteId) => {
    const c = client();
    if (c && remoteId) await c.deletePlaylist(remoteId).catch(() => {});
  });

  ipcMain.handle('settings:set', (_e, patch) => {
    if (typeof patch.volume === 'number') store.settings.volume = Math.max(0, Math.min(1, patch.volume));
    if (typeof patch.pseudo === 'string') store.settings.pseudo = sanitizeStr(patch.pseudo, 40);
    save('settings');
  });

  ipcMain.handle('playlists:save', (_e, list) => {
    if (!Array.isArray(list)) return;
    store.playlists.list = list;
    save('playlists');
  });

  ipcMain.handle('playlist:chooseCover', async (_e, plId) => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Couverture de la playlist',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
    });
    if (r.canceled) return null;
    const src = r.filePaths[0];
    const file = path.join(COVERS_DIR, `pl-${String(plId).replace(/[^\w-]/g, '')}-${Date.now().toString(36)}${path.extname(src).toLowerCase()}`);
    await fsp.copyFile(src, file);
    return file;
  });

  ipcMain.handle('playlist:deleteCover', async (_e, p) => {
    if (typeof p === 'string' && path.resolve(p).startsWith(path.resolve(COVERS_DIR) + path.sep)) await fsp.rm(p, { force: true });
  });

  // Export : soit un simple fichier .efplaylist, soit un dossier avec le fichier + les musiques/clips
  ipcMain.handle('playlist:export', async (_e, plId, withFiles) => {
    const pl = store.playlists.list.find(x => x.id === plId);
    if (!pl) return null;
    const safe = str => String(str || '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120) || 'playlist';
    const list = (pl.items || []).map(byId).filter(Boolean);
    const payload = {
      format: 'ednid-playlist',
      version: 1,
      name: pl.name,
      description: pl.description || '',
      author: store.settings.pseudo || '',
      exportedAt: new Date().toISOString(),
      cover: pl.cover && !String(pl.cover).startsWith('data:') ? thumbDataUrl(pl.cover, 400) : null,
      tracks: list.map(t => ({ title: t.title, artist: t.artist, album: t.album, duration: Math.round(t.duration || 0), cover: thumbDataUrl(t.cover) })),
    };

    if (!withFiles) {
      const r = await dialog.showSaveDialog(win, {
        title: 'Exporter la playlist',
        defaultPath: safe(pl.name) + '.efplaylist',
        filters: [{ name: 'Playlist Spot-On', extensions: ['efplaylist'] }],
      });
      if (r.canceled || !r.filePath) return null;
      await fsp.writeFile(r.filePath, JSON.stringify(payload, null, 1));
      return { file: r.filePath, copied: 0 };
    }

    const r = await dialog.showOpenDialog(win, {
      title: 'Où créer le dossier de la playlist ?',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (r.canceled) return null;
    let dir = path.join(r.filePaths[0], safe(pl.name));
    for (let n = 2; fs.existsSync(dir); n++) dir = path.join(r.filePaths[0], `${safe(pl.name)} (${n})`);
    await fsp.mkdir(dir, { recursive: true });
    const bases = new Set();
    let copied = 0;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      // même nom de base pour l'audio et son clip, pour qu'ils soient réassociés à l'import
      let base = safe(`${t.artist} - ${t.title}`);
      for (let n = 2; bases.has(base.toLowerCase()); n++) base = safe(`${t.artist} - ${t.title} (${n})`);
      bases.add(base.toLowerCase());
      try {
        const f = base + path.extname(t.path).toLowerCase();
        await fsp.copyFile(t.path, path.join(dir, f));
        payload.tracks[i].file = f;
        copied++;
        if (t.clipPath) {
          const c = base + path.extname(t.clipPath).toLowerCase();
          await fsp.copyFile(t.clipPath, path.join(dir, c));
          payload.tracks[i].clip = c;
          copied++;
        }
      } catch { /* fichier introuvable : la playlist garde au moins le titre */ }
    }
    await fsp.writeFile(path.join(dir, safe(pl.name) + '.efplaylist'), JSON.stringify(payload, null, 1));
    shell.openPath(dir);
    return { file: dir, copied };
  });

  ipcMain.handle('playlist:import', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Importer une playlist',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Playlist Spot-On', extensions: ['efplaylist', 'json'] }],
    });
    if (r.canceled) return null;
    const imported = [];
    const errors = [];
    let added = 0;
    const cleanImg = c => (typeof c === 'string' && c.length < 800000 && IMG_RE.test(c) ? c : null);
    for (const f of r.filePaths) {
      try {
        const raw = await fsp.readFile(f, 'utf8');
        if (raw.length > 80 * 1024 * 1024) throw new Error('fichier trop lourd');
        const d = JSON.parse(raw);
        if (d.format !== 'ednid-playlist' || !Array.isArray(d.tracks)) throw new Error("ce n'est pas une playlist Spot-On");
        const dir = path.dirname(f);
        const items = d.tracks.slice(0, 5000);
        // musiques livrées avec la playlist (export « avec les musiques ») : on les ajoute à la bibliothèque
        const files = [];
        for (const it of items) {
          for (const key of ['file', 'clip']) {
            if (typeof it[key] !== 'string') continue;
            const full = path.join(dir, path.basename(it[key])); // jamais en dehors du dossier de la playlist
            if (SUPPORTED_EXT.includes(path.extname(full).toLowerCase()) && fs.existsSync(full)) files.push(full);
          }
        }
        if (files.length) added += (await importPaths(files)).added;
        let cover = null;
        const c = cleanImg(d.cover);
        if (c) {
          const [, kind, b64] = /^data:image\/(\w+);base64,(.*)$/.exec(c);
          cover = path.join(COVERS_DIR, `pl-import-${Date.now().toString(36)}-${imported.length}.${kind === 'png' ? 'png' : kind === 'webp' ? 'webp' : 'jpg'}`);
          await fsp.writeFile(cover, Buffer.from(b64, 'base64'));
        }
        imported.push({
          name: sanitizeStr(d.name, 80) || 'Playlist reçue',
          description: sanitizeStr(d.description, 300),
          author: sanitizeStr(d.author, 40),
          cover,
          tracks: items.map(it => ({
            title: sanitizeStr(it.title) || 'Sans titre',
            artist: sanitizeStr(it.artist),
            album: sanitizeStr(it.album),
            duration: Number.isFinite(it.duration) ? it.duration : 0,
            cover: cleanImg(it.cover),
          })),
        });
      } catch (err) {
        errors.push(`${path.basename(f)} : ${err.message}`);
      }
    }
    return { imported, errors, added, tracks: tracks() };
  });
}

/* -------------------------------- Fenêtre -------------------------------- */
function createWindow() {
  win = new BrowserWindow({
    width: 1320,
    height: 820,
    minWidth: 980,
    minHeight: 620,
    backgroundColor: process.env.EDNID_THEME === 'light' ? '#f6f6fa' : '#0b0b10',
    title: 'Spot-On',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

// Musiques fournies avec le logiciel : ajoutées une seule fois, au premier lancement
async function seedBundledMusic() {
  if (store.settings.seeded) return;
  const dir = app.isPackaged ? path.join(process.resourcesPath, 'music') : path.join(__dirname, 'assets', 'music');
  const found = [];
  await walk(dir, found);
  if (found.length) await importPaths(found);
  store.settings.seeded = true;
  save('settings');
}

// Une seule fenêtre à la fois : un deuxième lancement remet simplement la première au premier plan
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', (_e, argv) => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
  if (ednid) ednid.handleArgv(argv); // « Reprendre » cliqué dans le launcher alors qu'on est déjà ouvert
});

app.whenReady().then(async () => {
  if (process.platform === 'win32') app.setAppUserModelId('com.ednidfactory.music');
  DATA_DIR = path.join(app.getPath('userData'), 'data');
  COVERS_DIR = path.join(DATA_DIR, 'covers');
  fs.mkdirSync(COVERS_DIR, { recursive: true });
  loadAll();
  CACHE = new AudioCache(path.join(app.getPath('userData'), 'cache'), (store.settings.cacheMaxGB || 2) * 1024 ** 3);
  await seedBundledMusic().catch(err => console.error('Musiques fournies :', err));
  registerMediaProtocol();
  registerIpc();
  ednid = ednidLink.bindElectron({ ipcMain, getWindow: () => win, nativeImage });
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('before-quit', () => { flushAll(); if (CACHE) CACHE.saveNow(); });
app.on('window-all-closed', () => { flushAll(); if (process.platform !== 'darwin') app.quit(); });
