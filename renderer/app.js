'use strict';
/* global api, icon, hydrateIcons */

/* ================================ État ================================= */
const S = {
  tracks: [],
  stats: { tracks: {}, daily: {} },
  playlists: [],
  settings: { volume: 0.8, pseudo: '' },
  view: 'library',
  query: '',
  sort: 'added',
  queue: [],
  unshuffled: null,
  qi: -1,
  shuffle: false,
  repeat: 'off', // off | all | one
  clipOpen: false,
  clipMode: false, // lecture du fichier clip à la place du .mp3
  topsPeriod: '30',
  plSel: null,
  source: 'all', // all | local | server
  server: null, // infos du serveur Navidrome
  cache: {}, // songId -> cached | pinned | downloading
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const view = $('#view');
const player = $('#player');
const probe = $('#probe');

/* =============================== Outils ================================ */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const byId = id => S.tracks.find(t => t.id === id);
const cur = () => byId(S.queue[S.qi]);
const pad = n => String(n).padStart(2, '0');
const dateKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2));

function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return '–';
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}
function fmtListen(sec) {
  sec = Math.round(sec || 0);
  if (sec < 60) return sec ? `${sec} s` : '0 min';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return h ? `${h} h ${pad(m)}` : `${m} min`;
}
const fmtHoursBig = sec => {
  const h = (sec || 0) / 3600;
  return h >= 10 ? Math.round(h).toLocaleString('fr-FR') : h.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
};

function hue(str) {
  let h = 0;
  for (const c of String(str)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 360;
}
function placeholderStyle(seed) {
  const h = hue(seed);
  return `background-image:linear-gradient(135deg,hsl(${h} 55% 42%),hsl(${(h + 50) % 360} 60% 26%))`;
}
const coverUrlOf = t => (t ? (t.cover ? api.fileUrl(t.cover) : t.coverUrl || null) : null);
const isRemote = t => !!(t && t.remote);
function coverHTML(t, cls = '', { editable = true, src } = {}) {
  const url = src || coverUrlOf(t);
  if (url) return `<div class="cover ${cls}" style="background-image:url(&quot;${url}&quot;)"></div>`;
  const seed = (t && (t.album || t.title)) || '?';
  const letter = esc(((t && t.title) || '?').trim().charAt(0).toUpperCase());
  const miss = editable && t && t.id ? `missing" data-action="cover-choose" data-id="${t.id}" title="Choisir une pochette` : '';
  return `<div class="cover ${cls} ${miss}" style="${placeholderStyle(seed)}">${letter}</div>`;
}

function splitArtists(str) {
  return String(str || 'Artiste inconnu').split(/\s*(?:,|;|\/|&|\bfeat\.?|\bft\.?|\bfeaturing\b)\s*/i).map(s => s.trim()).filter(Boolean);
}
// minuscules, sans accents ni ponctuation — en gardant les caractères japonais, coréens, etc.
const norm = s => String(s || '').normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

function replaceTrack(t) {
  const i = S.tracks.findIndex(x => x.id === t.id);
  if (i >= 0) S.tracks[i] = t;
  if (cur() && cur().id === t.id) updateNow();
  scheduleRefresh();
}

let refreshTimer;
function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    if (S.view === 'library') renderLibList();
    updateSideStats();
  }, 250);
}

/* =============================== Modales ================================ */
function modal(html, { wide = false } = {}) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `<div class="modal ${wide ? 'wide' : ''}">${html}</div>`;
  $('#modalRoot').appendChild(back);
  hydrateIcons(back);
  const close = () => back.remove();
  back.addEventListener('mousedown', e => { if (e.target === back) close(); });
  $$('[data-close]', back).forEach(b => (b.onclick = close));
  const first = $('input[type=text]', back);
  if (first) setTimeout(() => { first.focus(); first.select(); }, 30);
  return { el: back.firstElementChild, close };
}

function confirmModal(text, ok = 'Confirmer') {
  return new Promise(res => {
    const m = modal(`<h3>${esc(text)}</h3><div class="foot"><button class="btn ghost" data-close>Annuler</button><button class="btn primary" id="mOk">${esc(ok)}</button></div>`);
    $('#mOk', m.el).onclick = () => { m.close(); res(true); };
    $$('[data-close]', m.el).forEach(b => b.addEventListener('click', () => res(false)));
  });
}

function promptModal(title, fields, okLabel = 'Valider') {
  return new Promise(res => {
    const m = modal(`<h3>${esc(title)}</h3>
      ${fields.map((f, i) => `<div class="field"><label>${esc(f.label)}</label><input type="text" data-i="${i}" value="${esc(f.value || '')}" placeholder="${esc(f.placeholder || '')}"></div>`).join('')}
      <div class="foot"><button class="btn ghost" data-close>Annuler</button><button class="btn primary" id="mOk">${esc(okLabel)}</button></div>`);
    const submit = () => { const vals = $$('input', m.el).map(i => i.value.trim()); m.close(); res(vals); };
    $('#mOk', m.el).onclick = submit;
    $$('input', m.el).forEach(i => i.addEventListener('keydown', e => { if (e.key === 'Enter') submit(); }));
    $$('[data-close]', m.el).forEach(b => b.addEventListener('click', () => res(null)));
  });
}

/* ============================ Menu contextuel ============================ */
function showCtx(x, y, items) {
  const m = $('#ctxMenu');
  m.innerHTML = items.map((it, i) => (it === '-' ? '<hr>' : `<button data-i="${i}" class="${it.danger ? 'danger' : ''}"><span class="ico" data-icon="${it.icon}"></span>${esc(it.label)}</button>`)).join('');
  hydrateIcons(m);
  m.classList.remove('hidden');
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  m.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
  m.onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    hideCtx();
    items[+b.dataset.i].run();
  };
}
const hideCtx = () => $('#ctxMenu').classList.add('hidden');
document.addEventListener('mousedown', e => { if (!e.target.closest('#ctxMenu')) hideCtx(); });

function trackMenu(t, x, y, ctx = {}) {
  const hasClip = t.hasVideo || t.clipPath;
  const pl = ctx.playlistId && S.playlists.find(p => p.id === ctx.playlistId);
  showCtx(x, y, [
    { icon: 'play', label: 'Lire', run: () => playFrom([t.id], 0) },
    { icon: 'queue', label: 'Lire ensuite', run: () => playNext(t.id) },
    { icon: 'plus', label: 'Ajouter à une playlist…', run: () => addToPlaylistModal([t.id]) },
    ...(pl ? [{ icon: 'close', label: 'Retirer de cette playlist', run: () => removeFromPlaylist(pl, ctx.index) }] : []),
    '-',
    { icon: 'image', label: 'Choisir une pochette…', run: () => chooseCover(t.id) },
    ...(hasClip ? [{ icon: 'camera', label: 'Pochette depuis une image du clip…', run: () => frameModal(t) }] : []),
    ...(t.cover ? [{ icon: 'trash', label: 'Retirer la pochette', run: async () => replaceTrack(await api.removeCover(t.id)) }] : []),
    '-',
    ...(!t.hasVideo ? [{ icon: 'link', label: t.clipPath ? 'Changer le clip associé…' : 'Associer un clip vidéo…', run: () => chooseClip(t.id) }] : []),
    ...(t.clipPath ? [{ icon: 'close', label: 'Dissocier le clip', run: async () => replaceTrack(await api.removeClip(t.id)) }] : []),
    { icon: 'edit', label: 'Modifier les infos…', run: () => editInfo(t) },
    ...(t.remote ? [] : [{ icon: 'folder', label: 'Afficher dans le dossier', run: () => api.revealTrack(t.id) }]),
    ...serverTrackItems(t),
    '-',
    ...(t.remote
      ? [{ icon: 'trash', label: 'Supprimer du serveur…', danger: true, run: () => deleteFromServer([t.id]) }]
      : [{ icon: 'trash', label: 'Retirer de la bibliothèque', danger: true, run: () => removeTrack(t) }]),
  ]);
}

/* ============================ Actions morceaux =========================== */
async function chooseCover(id) {
  const t = await api.chooseCover(id);
  if (t) { replaceTrack(t); toast('Pochette mise à jour'); }
}
async function chooseClip(id) {
  const t = await api.chooseClip(id);
  if (t) { replaceTrack(t); toast('Clip associé'); }
}
async function editInfo(t) {
  const vals = await promptModal('Modifier les infos', [
    { label: 'Titre', value: t.title },
    { label: 'Artiste(s)', value: t.artist, placeholder: 'Séparés par une virgule ou « feat. »' },
    { label: 'Album', value: t.album },
  ], 'Enregistrer');
  if (!vals) return;
  const u = await api.updateTrack(t.id, { title: vals[0], artist: vals[1], album: vals[2] });
  if (u) replaceTrack(u);
}
async function removeTrack(t) {
  if (!(await confirmModal(`Retirer « ${t.title} » de la bibliothèque ?`, 'Retirer'))) return;
  await api.removeTrack(t.id);
  S.tracks = S.tracks.filter(x => x.id !== t.id);
  for (const p of S.playlists) p.items = p.items.filter(x => x !== t.id);
  savePlaylists();
  const qi = S.queue.indexOf(t.id);
  if (qi >= 0) {
    S.queue.splice(qi, 1);
    if (qi < S.qi) S.qi--;
    else if (qi === S.qi) { player.pause(); player.removeAttribute('src'); S.qi = Math.min(S.qi, S.queue.length - 1); updateNow(); }
  }
  render();
}

function grabFrame(video, size = 600) {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!w || !h) return null;
  const side = Math.min(w, h);
  const c = document.createElement('canvas');
  c.width = c.height = Math.min(size, side);
  c.getContext('2d').drawImage(video, (w - side) / 2, (h - side) / 2, side, side, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.88);
}

function frameModal(t) {
  const src = t.hasVideo ? t.path : t.clipPath;
  const m = modal(`<h3>Pochette depuis le clip</h3>
    <div class="frame-stage"><video crossorigin="anonymous" muted preload="auto" src="${api.fileUrl(src)}"></video>
    <input type="range" min="0" max="1000" value="250"></div>
    <p class="hero-sub" style="margin:8px 0 0">Déplace le curseur pour choisir l'image (recadrée en carré).</p>
    <div class="foot"><button class="btn ghost" data-close>Annuler</button><button class="btn primary" id="mOk"><span class="ico" data-icon="camera"></span>Utiliser cette image</button></div>`, { wide: true });
  const v = $('video', m.el);
  const range = $('input[type=range]', m.el);
  v.addEventListener('loadedmetadata', () => { v.currentTime = v.duration * 0.25; });
  range.addEventListener('input', () => { if (v.duration) v.currentTime = (range.value / 1000) * v.duration; });
  $('#mOk', m.el).onclick = async () => {
    try {
      const url = grabFrame(v);
      if (!url) return toast("Impossible de lire l'image du clip");
      const u = await api.setCoverData(t.id, url, false);
      if (u) replaceTrack(u);
      m.close();
      toast('Pochette mise à jour');
    } catch { toast("Impossible de lire l'image du clip"); }
  };
}

/* ================================ Lecteur ================================ */
function shuffleArr(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function playFrom(ids, idx) {
  if (!ids.length) return;
  S.playCtx = S.view === 'playlist' && S.plSel ? S.plSel : null; // pour « Reprendre » dans le launcher
  if (S.shuffle) {
    const first = ids[idx];
    S.unshuffled = ids.slice();
    S.queue = [first, ...shuffleArr(ids.filter((_, i) => i !== idx))];
    S.qi = 0;
  } else {
    S.unshuffled = null;
    S.queue = ids.slice();
    S.qi = idx;
  }
  loadCurrent(true);
}

function playNext(id) {
  if (S.qi < 0 || !cur()) return playFrom([id], 0);
  S.queue.splice(S.qi + 1, 0, id);
  toast('Ajouté à la suite');
}

// Adresse à lire : le clip, le fichier local, ou le serveur (servi depuis le cache quand il y est)
function mediaUrl(t) {
  if (S.clipMode && t.clipPath && !t.hasVideo) return api.fileUrl(t.clipPath);
  if (t.remote) return 'media://nd/stream/' + encodeURIComponent(t.remote.id);
  return api.fileUrl(t.path);
}

function loadCurrent(autoplay) {
  const t = cur();
  flushStats();
  session = { id: t ? t.id : null, sec: 0, counted: false };
  lastT = null;
  if (!t) { player.removeAttribute('src'); updateNow(); return; }
  if (S.clipOpen && !(t.hasVideo || t.clipPath)) closeClip(true);
  else if (S.clipOpen) S.clipMode = !!(t.clipPath && !t.hasVideo);
  player.src = mediaUrl(t);
  if (autoplay) player.play().catch(() => {});
  updateNow();
  ednidResume(t);
}

function switchSource() {
  const t = cur();
  if (!t) return;
  const want = mediaUrl(t);
  if (player.src === want) return;
  const time = player.currentTime;
  const playing = !player.paused;
  lastT = null;
  player.src = want;
  player.addEventListener('loadedmetadata', () => {
    player.currentTime = Math.min(time, player.duration || time);
    if (playing) player.play().catch(() => {});
  }, { once: true });
}

function next(auto = false) {
  if (!S.queue.length) return;
  if (auto && S.repeat === 'one') { player.currentTime = 0; player.play(); return; }
  if (S.qi < S.queue.length - 1) S.qi++;
  else if (S.repeat === 'all') S.qi = 0;
  else { if (auto) { player.pause(); updateNow(); } return; }
  loadCurrent(true);
}
function prev() {
  if (player.currentTime > 3 || S.qi <= 0) { player.currentTime = 0; return; }
  S.qi--;
  loadCurrent(true);
}
function togglePlay() {
  if (!cur()) {
    const list = filteredTracks();
    if (list.length) playFrom(list.map(t => t.id), 0);
    return;
  }
  if (player.paused) player.play().catch(() => {});
  else player.pause();
}

function toggleShuffle() {
  S.shuffle = !S.shuffle;
  const id = S.queue[S.qi];
  if (S.shuffle && S.queue.length) {
    S.unshuffled = S.queue.slice();
    S.queue = [id, ...shuffleArr(S.queue.filter((_, i) => i !== S.qi))];
    S.qi = 0;
  } else if (!S.shuffle && S.unshuffled) {
    S.queue = S.unshuffled;
    S.unshuffled = null;
    S.qi = Math.max(0, S.queue.indexOf(id));
  }
  updateNow();
}
function toggleRepeat() {
  S.repeat = { off: 'all', all: 'one', one: 'off' }[S.repeat];
  updateNow();
  toast({ off: 'Répétition désactivée', all: 'Répéter la liste', one: 'Répéter ce morceau' }[S.repeat]);
}

function openClip() {
  const t = cur();
  if (!t || !(t.hasVideo || t.clipPath)) return;
  S.clipOpen = true;
  if (t.clipPath && !t.hasVideo) { S.clipMode = true; switchSource(); }
  $('#clipView').classList.remove('hidden');
  $('#clipTitle').textContent = `${t.title} — ${t.artist}`;
  updateNow();
}
function closeClip(silent) {
  S.clipOpen = false;
  $('#clipView').classList.add('hidden');
  if (S.clipMode) { S.clipMode = false; if (!silent) switchSource(); }
  updateNow();
}

function updateNow() {
  const t = cur();
  $('#nowCover').innerHTML = t ? coverHTML(t, '', { editable: false }) : '';
  $('#nowTitle').textContent = t ? t.title : 'Rien en lecture';
  $('#nowArtist').textContent = t ? t.artist : 'Choisis un morceau dans ta bibliothèque';
  const playing = t && !player.paused;
  $('#btnPlay .ico').dataset.icon = playing ? 'pause' : 'play';
  $('#btnShuffle').classList.toggle('on', S.shuffle);
  $('#btnRepeat').classList.toggle('on', S.repeat !== 'off');
  $('#btnRepeat').title = { off: 'Répéter', all: 'Répéter la liste', one: 'Répéter ce morceau' }[S.repeat];
  $('#btnRepeat').style.position = 'relative';
  $('#btnRepeat').dataset.one = S.repeat === 'one' ? '1' : '';
  const clipable = t && (t.hasVideo || t.clipPath);
  $('#btnClip').disabled = !clipable;
  $('#btnClip').classList.toggle('on', S.clipOpen);
  if (S.clipOpen && t) $('#clipTitle').textContent = `${t.title} — ${t.artist}`;
  hydrateIcons($('.playerbar'));
  $$('.tracks tr.row').forEach(r => r.classList.toggle('playing', !!t && r.dataset.id === t.id));
  document.title = t ? `${t.title} · ${t.artist} — Spot-On` : 'Spot-On';
  ednidPresence(t, playing);

  if ('mediaSession' in navigator && t) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title, artist: t.artist, album: t.album || '',
      artwork: coverUrlOf(t) ? [{ src: coverUrlOf(t), sizes: '512x512' }] : [],
    });
  }
}

if ('mediaSession' in navigator) {
  navigator.mediaSession.setActionHandler('play', () => player.play());
  navigator.mediaSession.setActionHandler('pause', () => player.pause());
  navigator.mediaSession.setActionHandler('nexttrack', () => next());
  navigator.mediaSession.setActionHandler('previoustrack', () => prev());
}

player.addEventListener('play', () => { lastT = player.currentTime; updateNow(); });
player.addEventListener('pause', () => { flushStats(); updateNow(); });
player.addEventListener('ended', () => next(true));
player.addEventListener('error', () => {
  const t = cur();
  if (!t || !player.getAttribute('src')) return;
  toast(`Lecture impossible : ${t.title} (fichier déplacé ou format non pris en charge)`);
  setTimeout(() => next(true), 1200);
});
player.addEventListener('loadedmetadata', async () => {
  const t = cur();
  if (t && !S.clipMode && Number.isFinite(player.duration) && Math.abs((t.duration || 0) - player.duration) > 1) {
    const u = await api.updateTrack(t.id, { duration: player.duration });
    if (u) replaceTrack(u);
  }
});

/* ---- barre de progression & volume ---- */
function bindBar(bar, onSet) {
  const ratio = e => { const r = bar.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
  bar.addEventListener('pointerdown', e => {
    bar.setPointerCapture(e.pointerId);
    bar.classList.add('drag');
    onSet(ratio(e), false);
    const move = ev => onSet(ratio(ev), false);
    const up = ev => { onSet(ratio(ev), true); bar.classList.remove('drag'); bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', up); };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up);
  });
}
let seeking = null;
bindBar($('#seekBar'), (r, final) => {
  if (!player.duration) return;
  seeking = final ? null : r;
  paintSeek(r);
  if (final) player.currentTime = r * player.duration;
});
function paintSeek(r) {
  $('#seekFill').style.width = r * 100 + '%';
  $('#seekKnob').style.left = r * 100 + '%';
  $('#timeCur').textContent = fmtTime(r * (player.duration || 0)) === '–' ? '0:00' : fmtTime(r * player.duration);
}
player.addEventListener('timeupdate', () => {
  if (seeking === null) paintSeek(player.duration ? player.currentTime / player.duration : 0);
  $('#timeDur').textContent = player.duration ? fmtTime(player.duration) : '0:00';
});

let lastVol = 0.8;
function setVolume(v, persist) {
  player.volume = v;
  $('#volFill').style.width = v * 100 + '%';
  $('#volKnob').style.left = v * 100 + '%';
  $('#btnMute .ico').dataset.icon = v === 0 ? 'mute' : 'volume';
  hydrateIcons($('#btnMute'));
  if (persist) { S.settings.volume = v; api.setSettings({ volume: v }); }
}
bindBar($('#volBar'), (r, final) => setVolume(r, final));
$('#btnMute').onclick = () => {
  if (player.volume > 0) { lastVol = player.volume; setVolume(0, true); } else setVolume(lastVol || 0.8, true);
};

$('#btnPlay').onclick = togglePlay;
$('#btnNext').onclick = () => next();
$('#btnPrev').onclick = prev;
$('#btnShuffle').onclick = toggleShuffle;
$('#btnRepeat').onclick = toggleRepeat;
$('#btnClip').onclick = () => (S.clipOpen ? closeClip() : openClip());
$('#clipClose').onclick = () => closeClip();
$('#nowCover').onclick = () => openClip();

/* ======================= Comptage du temps d'écoute ====================== */
let lastT = null;
let session = { id: null, sec: 0, counted: false };
let pending = {};

player.addEventListener('timeupdate', () => {
  const t = player.currentTime;
  if (lastT !== null && !player.paused && !player.seeking) {
    const d = t - lastT;
    if (d > 0 && d < 2) credit(d);
  }
  lastT = t;
});
player.addEventListener('seeking', () => { lastT = null; });
player.addEventListener('seeked', () => { lastT = player.currentTime; });

function credit(d) {
  const id = session.id;
  if (!id) return;
  const p = (pending[id] ||= { id, seconds: 0, plays: 0 });
  p.seconds += d;
  const st = (S.stats.tracks[id] ||= { seconds: 0, plays: 0, lastPlayed: 0 });
  st.seconds += d;
  st.lastPlayed = Date.now();
  const day = (S.stats.daily[dateKey()] ||= {});
  day[id] = (day[id] || 0) + d;
  session.sec += d;
  ednidSeconds += d;
  ednidByTrack[id] = (ednidByTrack[id] || 0) + d; // morceaux les plus écoutés (Ednid Wrapped)
  // comme Spotify : une écoute compte après 30 s (ou la moitié d'un morceau très court)
  const t = byId(id);
  const need = Math.min(30, ((t && t.duration) || 60) * 0.5);
  if (!session.counted && session.sec >= need) {
    session.counted = true;
    p.plays++;
    st.plays++;
    if (t && t.remote) api.scrobble(t.remote.id); // l'écoute est aussi comptée sur le serveur
  }
}
function flushStats() {
  // temps d'écoute pour les succès Ednid (« 100 h de musique »), les défis de la saison
  // et le récap Ednid Wrapped (chaque morceau envoyé avec son titre pour le top de l'année)
  if (ednidSeconds >= 1 && window.ednid) {
    let rest = ednidSeconds;
    for (const [tid, sec] of Object.entries(ednidByTrack)) {
      const t = byId(tid);
      const n = Math.round(sec);
      if (!t || n < 1) continue;
      window.ednid.stat('music_seconds', n, `${t.title} — ${t.artist}`);
      rest -= n;
    }
    if (Math.round(rest) >= 1) window.ednid.stat('music_seconds', Math.round(rest));
    ednidSeconds = 0;
    ednidByTrack = {};
  }
  const entries = Object.values(pending).filter(e => e.seconds > 0 || e.plays > 0);
  pending = {};
  if (entries.length) api.addStats(dateKey(), entries);
}
setInterval(() => { flushStats(); updateSideStats(); }, 15000);
window.addEventListener('beforeunload', flushStats);

/* ========== Analyse en arrière-plan : durée, vidéo, image du clip ========== */
let probing = false;
function queueProbe() {
  if (probing) return;
  const t = S.tracks.find(x => !x.probed);
  if (!t) return;
  probing = true;
  probeOne(t).finally(() => { probing = false; setTimeout(queueProbe, 30); });
}
function probeOne(t) {
  return new Promise(resolve => {
    let done = false;
    const finish = async patch => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      probe.onloadedmetadata = probe.onseeked = probe.onerror = null;
      probe.removeAttribute('src');
      probe.load();
      const u = await api.updateTrack(t.id, { ...patch, probed: true });
      if (u) replaceTrack(u);
      resolve();
    };
    const timer = setTimeout(() => finish({}), 12000);
    probe.onerror = () => finish({});
    probe.onloadedmetadata = () => {
      const dur = probe.duration;
      const hasVideo = probe.videoWidth > 0;
      const patch = { hasVideo: hasVideo || t.hasVideo };
      if (Number.isFinite(dur)) patch.duration = dur;
      if (hasVideo && !t.cover) {
        // pas de pochette : on prend automatiquement une image du clip
        probe.onseeked = async () => {
          try {
            const url = grabFrame(probe);
            if (url) { const u = await api.setCoverData(t.id, url, true); if (u) replaceTrack(u); }
          } catch { /* ignoré */ }
          finish(patch);
        };
        probe.currentTime = Math.min((dur || 4) * 0.25, 25);
      } else finish(patch);
    };
    probe.src = api.fileUrl(t.path);
  });
}

/* ============================ Barre latérale ============================ */
function updateSideStats() {
  const total = Object.values(S.stats.tracks).reduce((a, s) => a + (s.seconds || 0), 0);
  const clips = S.tracks.filter(t => t.hasVideo || t.clipPath).length;
  const big = total < 3600 ? fmtListen(total) : `${fmtHoursBig(total)} h`;
  $('#sideStats').innerHTML = `<div class="big">${big}</div><div class="lbl">écoutées au total</div>
    <div class="lbl" style="margin-top:8px">${S.tracks.length} morceau${S.tracks.length > 1 ? 'x' : ''} · ${clips} clip${clips > 1 ? 's' : ''}</div>`;
}

$$('.nav-item').forEach(b => (b.onclick = () => go(b.dataset.view)));
function go(v, plId) {
  S.view = v;
  if (plId) S.plSel = plId;
  $$('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  renderSidePlaylists();
  if (S.clipOpen) closeClip();
  render();
  view.scrollTop = 0;
}

async function addVia(fn) {
  const r = await fn();
  if (!r) return;
  S.tracks = r.tracks;
  resolveMissing();
  mergeGhosts();
  const msg = r.added ? `${r.added} morceau${r.added > 1 ? 'x' : ''} ajouté${r.added > 1 ? 's' : ''}` : 'Aucun nouveau morceau';
  toast(r.clips ? `${msg} · ${r.clips} clip${r.clips > 1 ? 's' : ''} associé${r.clips > 1 ? 's' : ''}` : msg);
  render();
  queueProbe();
}
document.addEventListener('click', e => {
  const a = e.target.closest('[data-action="add-files"], [data-action="add-folder"]');
  if (a) addVia(a.dataset.action === 'add-files' ? api.addFiles : api.addFolder);
});

/* ---- glisser-déposer de fichiers depuis l'explorateur ---- */
let dragDepth = 0;
const hasFiles = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
window.addEventListener('dragenter', e => { if (!hasFiles(e)) return; dragDepth++; $('#dropOverlay').classList.remove('hidden'); });
window.addEventListener('dragleave', e => { if (!hasFiles(e)) return; if (--dragDepth <= 0) { dragDepth = 0; $('#dropOverlay').classList.add('hidden'); } });
window.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
window.addEventListener('drop', e => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  $('#dropOverlay').classList.add('hidden');
  const paths = [...e.dataTransfer.files].map(f => api.pathForFile(f)).filter(Boolean);
  if (paths.length) addVia(() => api.addPaths(paths));
});

/* ============================== Bibliothèque ============================== */
function filteredTracks() {
  const q = norm(S.query);
  let list = S.tracks.filter(t => (S.source === 'all' || (S.source === 'server') === isRemote(t)) && (!q || norm(`${t.title} ${t.artist} ${t.album}`).includes(q)));
  const sec = id => (S.stats.tracks[id] || {}).seconds || 0;
  const cmp = (a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' });
  switch (S.sort) {
    case 'title': list.sort((a, b) => cmp(a.title, b.title)); break;
    case 'artist': list.sort((a, b) => cmp(a.artist, b.artist) || cmp(a.album, b.album) || cmp(a.title, b.title)); break;
    case 'listened': list.sort((a, b) => sec(b.id) - sec(a.id)); break;
    default: list.sort((a, b) => b.addedAt - a.addedAt);
  }
  return list;
}

function renderLibrary() {
  if (!S.tracks.length) {
    view.innerHTML = `<div class="page"><div class="empty">
      <div class="empty-art"><span class="ico" data-icon="library"></span></div>
      <h2>Ta bibliothèque est vide</h2>
      <p>Ajoute tes .mp3 et .mp4. Les pochettes intégrées sont récupérées automatiquement,<br>et un .mp4 qui porte le même nom qu'un .mp3 devient son clip.</p>
      <div class="actions"><button class="btn primary" data-action="add-files"><span class="ico" data-icon="file"></span>Ajouter des fichiers</button>
      <button class="btn" data-action="add-folder"><span class="ico" data-icon="folder"></span>Ajouter un dossier</button></div>
    </div></div>`;
    return;
  }
  const total = S.tracks.reduce((a, t) => a + (t.duration || 0), 0);
  const clips = S.tracks.filter(t => t.hasVideo || t.clipPath).length;
  view.innerHTML = `<div class="page">
    <div class="hero">
      <div>
        <div class="hero-kicker">Ta collection</div>
        <h1>Bibliothèque</h1>
        <div class="hero-sub">${S.tracks.length} morceaux · ${clips} clip${clips > 1 ? 's' : ''} · ${fmtListen(total)} de musique</div>
      </div>
    </div>
    <div class="toolbar">
      <button class="big-play" data-action="play-all" title="Tout lire"><span class="ico" data-icon="play"></span></button>
      <button class="icon-btn" data-action="shuffle-all" title="Lecture aléatoire"><span class="ico" data-icon="shuffle"></span></button>
      <div class="spacer"></div>
      <label class="search"><span class="ico" data-icon="search"></span><input id="libSearch" type="text" placeholder="Titre, artiste, album…" value="${esc(S.query)}"></label>
      ${S.server && S.server.configured ? `<select class="select" id="libSource">
        <option value="all">Tout</option><option value="local">Sur ce PC</option><option value="server">Serveur</option>
      </select>` : ''}
      <select class="select" id="libSort">
        <option value="added">Ajout récent</option><option value="title">Titre</option>
        <option value="artist">Artiste</option><option value="listened">Les plus écoutés</option>
      </select>
    </div>
    <table class="tracks">
      <thead><tr><th class="col-n">#</th><th>Titre</th><th>Album</th><th class="col-num">Écouté</th><th class="col-num">Durée</th><th class="col-more"></th></tr></thead>
      <tbody id="libList"></tbody>
    </table>
  </div>`;
  $('#libSort').value = S.sort;
  if ($('#libSource')) {
    $('#libSource').value = S.source;
    $('#libSource').addEventListener('change', e => { S.source = e.target.value; renderLibList(); });
  }
  $('#libSearch').addEventListener('input', e => { S.query = e.target.value; renderLibList(); });
  $('#libSort').addEventListener('change', e => { S.sort = e.target.value; renderLibList(); });
  renderLibList();
}

function remoteBadge(t) {
  if (!t.remote) return '';
  const st = S.cache[t.remote.id];
  if (st === 'pinned') return '<span class="badge cloud off" title="Gardé hors ligne sur ce PC">⬇ Hors ligne</span>';
  if (st === 'cached') return '<span class="badge cloud ok" title="Sur le serveur, déjà en cache sur ce PC">☁ ✓</span>';
  if (st === 'downloading') return '<span class="badge cloud" title="Téléchargement en cours">☁ …</span>';
  return '<span class="badge cloud" title="Sur le serveur (streaming)">☁</span>';
}

function rowHTML(t, i, playing) {
  return `
    <tr class="row ${playing && playing.id === t.id ? 'playing' : ''}" draggable="true" data-id="${t.id}" data-i="${i}">
      <td class="col-n"><span class="n-idx">${i + 1}</span><button class="n-play" data-action="play-row"><span class="ico" data-icon="play"></span></button></td>
      <td><div class="t-cell">${coverHTML(t)}<div class="t-text">
        <div class="t-title">${esc(t.title)}${t.hasVideo || t.clipPath ? '<span class="badge">Clip</span>' : ''}${remoteBadge(t)}</div>
        <div class="t-artist">${esc(t.artist)}</div></div></div></td>
      <td><div class="t-album">${esc(t.album || '—')}</div></td>
      <td class="col-num">${fmtListen((S.stats.tracks[t.id] || {}).seconds)}</td>
      <td class="col-num">${fmtTime(t.duration)}</td>
      <td class="col-more"><button class="icon-btn small more" data-action="row-menu"><span class="ico" data-icon="more"></span></button></td>
    </tr>`;
}

function renderLibList() {
  const body = $('#libList');
  if (!body) return;
  const list = filteredTracks();
  view._ids = list.map(t => t.id);
  view._pl = null;
  const playing = cur();
  body.innerHTML = list.length ? list.map((t, i) => rowHTML(t, i, playing)).join('')
    : `<tr><td colspan="6" class="empty" style="padding:40px">Aucun résultat pour « ${esc(S.query)} »</td></tr>`;
  hydrateIcons(body);
}

/* ================================== Tops ================================== */
function periodRange(p) {
  const now = new Date();
  if (p === 'all') return null;
  if (p === 'year') return dateKey(new Date(now.getFullYear(), 0, 1));
  const d = new Date(now);
  d.setDate(d.getDate() - (+p - 1));
  return dateKey(d);
}

function computeTops(p) {
  const from = periodRange(p);
  const perTrack = {};
  if (!from) {
    for (const [id, s] of Object.entries(S.stats.tracks)) perTrack[id] = s.seconds || 0;
  } else {
    for (const [day, m] of Object.entries(S.stats.daily)) {
      if (day < from) continue;
      for (const [id, sec] of Object.entries(m)) perTrack[id] = (perTrack[id] || 0) + sec;
    }
  }
  const tracks = Object.entries(perTrack)
    .map(([id, sec]) => ({ t: byId(id) || ghostTrack(id), sec }))
    .filter(x => x.t && x.sec >= 1)
    .sort((a, b) => b.sec - a.sec);
  const artists = new Map();
  for (const { t, sec } of tracks) {
    for (const name of splitArtists(t.artist)) {
      const key = norm(name) || name;
      const a = artists.get(key) || { name, sec: 0, count: 0, best: null, bestSec: 0 };
      a.sec += sec;
      a.count++;
      // les morceaux sont triés : le premier est le plus écouté ; on préfère un morceau avec pochette pour l'image
      if (!a.best || (!coverUrlOf(a.best) && coverUrlOf(t))) a.best = t;
      artists.set(key, a);
    }
  }
  const total = tracks.reduce((a, x) => a + x.sec, 0);
  return { tracks, artists: [...artists.values()].sort((a, b) => b.sec - a.sec), total };
}

function activityBuckets(p) {
  const out = [];
  const now = new Date();
  if (p === '7' || p === '30') {
    for (let i = +p - 1; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const k = dateKey(d);
      const sec = Object.values(S.stats.daily[k] || {}).reduce((a, b) => a + b, 0);
      out.push({ label: d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }), sec });
    }
  } else {
    const months = p === 'year' ? now.getMonth() + 1 : 12;
    for (let i = months - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const prefix = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
      let sec = 0;
      for (const [k, m] of Object.entries(S.stats.daily)) if (k.startsWith(prefix)) sec += Object.values(m).reduce((a, b) => a + b, 0);
      out.push({ label: d.toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' }), sec });
    }
  }
  return out;
}

function renderTops() {
  const P = S.topsPeriod;
  const { tracks, artists, total } = computeTops(P);
  const periods = [['7', '7 derniers jours'], ['30', '30 derniers jours'], ['year', 'Cette année'], ['all', 'Depuis toujours']];
  const buckets = activityBuckets(P);
  const maxB = Math.max(1, ...buckets.map(b => b.sec));
  const activeDays = Object.entries(S.stats.daily).filter(([k, m]) => (!periodRange(P) || k >= periodRange(P)) && Object.values(m).some(v => v > 0)).length;
  const topT = tracks.slice(0, 50);
  const maxT = topT.length ? topT[0].sec : 1;

  view.innerHTML = `<div class="page">
    <div class="hero"><div>
      <div class="hero-kicker">Tes statistiques</div>
      <h1>Mes tops</h1>
      <div class="hero-sub">Le temps est compté seconde par seconde pendant la lecture, clips compris.</div>
    </div></div>
    <div class="toolbar">
      <div class="chips">${periods.map(([k, l]) => `<button class="chip ${P === k ? 'on' : ''}" data-action="period" data-p="${k}">${l}</button>`).join('')}</div>
      <div class="spacer"></div>
      ${tracks.length ? '<button class="btn ghost" data-action="pl-from-top"><span class="ico" data-icon="sparkle"></span>Créer une playlist depuis ce top</button>' : ''}
    </div>
    ${!tracks.length ? `<div class="empty"><div class="empty-art"><span class="ico" data-icon="chart"></span></div><h2>Pas encore d'écoute sur cette période</h2><p>Lance quelques morceaux, tes tops se rempliront tout seuls.</p></div>` : `
    <div class="kpis">
      <div class="kpi accent"><div class="v">${total < 3600 ? fmtListen(total) : fmtHoursBig(total) + ' h'}</div><div class="l">d'écoute${total >= 3600 ? ` (${fmtListen(total)})` : ''}</div></div>
      <div class="kpi"><div class="v">${tracks.length}</div><div class="l">morceaux différents</div></div>
      <div class="kpi"><div class="v">${artists.length}</div><div class="l">artistes</div></div>
      <div class="kpi"><div class="v">${activeDays}</div><div class="l">jour${activeDays > 1 ? 's' : ''} d'écoute</div></div>
    </div>

    <div class="section-title">Top artistes <small>par temps d'écoute</small></div>
    <div class="artists">${artists.slice(0, 10).map((a, i) => `
      <button class="artist-card" data-action="artist" data-name="${esc(a.name)}" style="text-align:left">
        <div class="rank">${i + 1}</div>
        ${coverHTML(a.best, 'round', { editable: false })}
        <div class="name">${esc(a.name)}</div>
        <div class="sub">${fmtListen(a.sec)} · ${a.count} titre${a.count > 1 ? 's' : ''}</div>
      </button>`).join('')}</div>

    <div class="section-title">Top morceaux <small>${topT.length} premiers</small></div>
    <div id="topList">${topT.map((x, i) => `
      <div class="top-row" data-action="play-top" data-i="${i}">
        <div class="top-rank">${i + 1}</div>
        <div class="t-cell">${coverHTML(x.t, '', { editable: false })}<div class="t-text"><div class="t-title">${esc(x.t.title)}${x.t.ghost ? '<span class="badge sp" title="Écouté sur Spotify, pas encore dans ta bibliothèque">Spotify</span>' : ''}</div><div class="t-artist">${esc(x.t.artist)}</div></div></div>
        <div class="meter"><div style="width:${(x.sec / maxT) * 100}%"></div></div>
        <div class="top-time">${fmtListen(x.sec)}${P === 'all' ? `<div style="font-size:11px;color:var(--faint)">${(S.stats.tracks[x.t.id] || {}).plays || 0} écoute${((S.stats.tracks[x.t.id] || {}).plays || 0) > 1 ? 's' : ''}</div>` : ''}</div>
      </div>`).join('')}</div>

    <div class="section-title">Activité</div>
    <div class="activity">${buckets.map(b => `<div class="col ${b.sec ? '' : 'zero'}" title="${esc(b.label)} : ${fmtListen(b.sec)}"><div style="height:${Math.max(2, (b.sec / maxB) * 100)}%"></div></div>`).join('')}</div>
    <div class="activity-axis"><span>${esc(buckets[0].label)}</span><span>${esc(buckets[buckets.length - 1].label)}</span></div>
    `}
  </div>`;
  view._topIds = topT.map(x => x.t.id);
}

/* =============================== Playlists =============================== */
// Une playlist : { id, name, description, cover, items: [trackId], missing: [{title, artist, album, duration, cover}], author, createdAt }
// « missing » = morceaux d'une playlist importée qui ne sont pas (encore) dans ta bibliothèque.
const selPl = () => S.playlists.find(p => p.id === S.plSel);

let savePlTimer;
function savePlaylists() {
  plVersion++;
  clearTimeout(savePlTimer);
  savePlTimer = setTimeout(() => api.savePlaylists(S.playlists), 250);
  schedulePlaylistSync();
}

// Retrouver un titre dans ta bibliothèque malgré les petites différences
// (« (feat. X) », « - Remastered 2011 », accents, artistes multiples…)
const cleanTitle = s => norm(String(s || '').replace(/\s*[([].*?[)\]]/g, '').replace(/\s+[-–—]\s+.*$/, ''));
function localIndex() {
  const exact = new Map();
  const byTitle = new Map();
  for (const t of S.tracks) {
    for (const tt of new Set([norm(t.title), cleanTitle(t.title)])) {
      for (const a of new Set([norm(t.artist), ...splitArtists(t.artist).map(norm)])) if (!exact.has(tt + '|' + a)) exact.set(tt + '|' + a, t);
      if (!byTitle.has(tt)) byTitle.set(tt, []);
      byTitle.get(tt).push(t);
    }
  }
  return { exact, byTitle };
}
function findLocal(idx, it) {
  const titles = new Set([norm(it.title), cleanTitle(it.title)]);
  const artists = new Set([norm(it.artist), ...splitArtists(it.artist).map(norm)]);
  for (const tt of titles) for (const a of artists) { const hit = idx.exact.get(tt + '|' + a); if (hit) return hit; }
  if (!it.artist) for (const tt of titles) { const c = idx.byTitle.get(tt); if (c && c.length === 1) return c[0]; }
  return null;
}
function hash64(str) {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619) >>> 0; h2 = Math.imul(h2 ^ c, 2246822519) >>> 0; }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}
const ghostId = it => 'sp:' + hash64(cleanTitle(it.title) + '|' + norm(splitArtists(it.artist)[0] || ''));
const ghostTrack = id => { const g = (S.stats.ghosts || {})[id]; return g ? { id, title: g.title, artist: g.artist || 'Artiste inconnu', album: g.album, cover: null, ghost: true } : null; };

// Quand un titre écouté sur Spotify arrive enfin en fichier, son historique le rejoint
async function mergeGhosts() {
  const ghosts = S.stats.ghosts || {};
  if (!Object.keys(ghosts).length || !S.tracks.length) return;
  const idx = localIndex();
  const pairs = [];
  for (const [id, g] of Object.entries(ghosts)) { const l = findLocal(idx, g); if (l) pairs.push({ from: id, to: l.id }); }
  if (!pairs.length) return;
  const st = await api.mergeStats(pairs);
  if (st) S.stats = { tracks: {}, daily: {}, ghosts: {}, ...st };
  scheduleRefresh();
}

// Quand tu ajoutes enfin un morceau qui manquait, il rejoint automatiquement sa playlist
function resolveMissing() {
  const idx = localIndex();
  let changed = false;
  for (const p of S.playlists) {
    if (!p.missing || !p.missing.length) continue;
    p.missing = p.missing.filter(it => {
      const l = findLocal(idx, it);
      if (!l) return true;
      if (!p.items.includes(l.id)) p.items.push(l.id);
      changed = true;
      return false;
    });
  }
  if (changed) savePlaylists();
}

function newPlaylist(name, items = []) {
  const p = { id: uid(), name: name || 'Ma playlist', description: '', cover: null, items, missing: [], createdAt: Date.now() };
  S.playlists.unshift(p);
  savePlaylists();
  return p;
}

function playlistCover(p, cls = 'lg') {
  if (p.cover) return `<div class="cover ${cls}" style="background-image:url(&quot;${p.cover.startsWith('data:') ? p.cover : api.fileUrl(p.cover)}&quot;)"></div>`;
  const covers = [];
  for (const id of p.items) {
    const u = coverUrlOf(byId(id));
    if (u && !covers.includes(u)) covers.push(u);
    if (covers.length === 4) break;
  }
  if (covers.length >= 4) return `<div class="cover mosaic ${cls}">${covers.map(c => `<i style="background-image:url(&quot;${c}&quot;)"></i>`).join('')}</div>`;
  if (covers.length) return `<div class="cover ${cls}" style="background-image:url(&quot;${covers[0]}&quot;)"></div>`;
  return `<div class="cover ${cls}" style="${placeholderStyle(p.name)}"><span class="ico" data-icon="music"></span></div>`;
}

function renderSidePlaylists() {
  const box = $('#sidePlaylists');
  box.innerHTML = S.playlists.length ? S.playlists.map(p => `
    <button class="pl-item ${S.view === 'playlist' && S.plSel === p.id ? 'active' : ''}" data-pl="${p.id}" title="${esc(p.name)}">
      ${playlistCover(p, 'xs')}<span class="pl-text"><span class="pl-name">${esc(p.name)}</span><span class="pl-sub">${p.items.length} morceau${p.items.length > 1 ? 'x' : ''}</span></span>
    </button>`).join('') : '<p class="side-hint">Aucune playlist. Crée-en une avec le +.</p>';
  hydrateIcons(box);
}

function renderPlaylist() {
  const p = selPl();
  if (!p) return go('library');
  const tracks = p.items.map(byId).filter(Boolean);
  view._ids = tracks.map(t => t.id);
  view._pl = p.id;
  const dur = tracks.reduce((a, t) => a + (t.duration || 0), 0);
  const playing = cur();
  view.innerHTML = `<div class="page">
    <div class="hero">
      <button class="hero-cover" data-action="pl-cover" title="Changer la couverture">${playlistCover(p)}</button>
      <div style="min-width:0">
        <div class="hero-kicker">Playlist${p.author ? ' · reçue de ' + esc(p.author) : ''}${p.syncRemote ? ' · <span class="sync-tag">☁ synchronisée</span>' : ''}</div>
        <h1 class="pl-title" data-action="pl-edit" title="Modifier">${esc(p.name)}</h1>
        ${p.description ? `<div class="hero-sub">${esc(p.description)}</div>` : ''}
        <div class="hero-sub">${tracks.length} morceau${tracks.length > 1 ? 'x' : ''}${dur ? ' · ' + fmtListen(dur) : ''}${p.missing && p.missing.length ? ` · ${p.missing.length} absent${p.missing.length > 1 ? 's' : ''} de ta bibliothèque` : ''}</div>
      </div>
    </div>
    <div class="toolbar">
      <button class="big-play" data-action="play-all" title="Lire la playlist" ${tracks.length ? '' : 'disabled'}><span class="ico" data-icon="play"></span></button>
      <button class="icon-btn" data-action="shuffle-all" title="Lecture aléatoire"><span class="ico" data-icon="shuffle"></span></button>
      <button class="icon-btn" data-action="pl-menu" title="Plus d'options"><span class="ico" data-icon="more"></span></button>
      <div class="spacer"></div>
      <button class="btn ghost" data-action="pl-export"><span class="ico" data-icon="download"></span>Partager</button>
    </div>
    ${tracks.length ? `<table class="tracks">
      <thead><tr><th class="col-n">#</th><th>Titre</th><th>Album</th><th class="col-num">Écouté</th><th class="col-num">Durée</th><th class="col-more"></th></tr></thead>
      <tbody id="plList">${tracks.map((t, i) => rowHTML(t, i, playing)).join('')}</tbody>
    </table>
    <p class="side-hint" style="padding:12px 10px">Glisse les lignes pour changer l'ordre.</p>` : `<div class="empty" style="padding:50px 20px">
      <div class="empty-art"><span class="ico" data-icon="music"></span></div><h2>Playlist vide</h2>
      <p>Dans la bibliothèque, fais un clic droit sur un morceau → <b>Ajouter à une playlist</b>,<br>ou glisse-le directement sur la playlist dans la barre de gauche.</p>
      <div class="actions"><button class="btn primary" data-action="nav-library">Aller à la bibliothèque</button></div></div>`}
    ${p.missing && p.missing.length ? `
      <div class="section-title">Absents de ta bibliothèque <small>ils seront ajoutés automatiquement quand tu auras ces fichiers</small></div>
      <div class="missing-list">${p.missing.map(it => `<div class="missing">
        ${coverHTML(it, '', { editable: false, src: it.cover })}
        <div class="t-text"><div class="t-title">${esc(it.title)}</div><div class="t-artist">${esc(it.artist || '')}</div></div>
        <div class="col-num">${fmtTime(it.duration)}</div></div>`).join('')}</div>` : ''}
  </div>`;
}

function addToPlaylistModal(ids) {
  const m = modal(`<h3>Ajouter à une playlist</h3>
    <div class="pl-pick">${S.playlists.map(p => `<button class="pl-item" data-pl="${p.id}">${playlistCover(p, 'xs')}<span class="pl-text"><span class="pl-name">${esc(p.name)}</span><span class="pl-sub">${p.items.length} morceaux</span></span></button>`).join('') || '<p class="hero-sub">Tu n\'as pas encore de playlist.</p>'}</div>
    <div class="field" style="margin-top:16px"><label>Ou crée une nouvelle playlist</label>
      <div style="display:flex;gap:8px"><input type="text" id="plNew" placeholder="Nom de la playlist" style="flex:1"><button class="btn primary" id="plCreate">Créer</button></div></div>
    <div class="foot"><button class="btn ghost" data-close>Fermer</button></div>`);
  const add = p => {
    const fresh = ids.filter(id => !p.items.includes(id));
    p.items.push(...fresh);
    savePlaylists();
    m.close();
    toast(fresh.length ? `Ajouté à « ${p.name} »` : `Déjà dans « ${p.name} »`);
    renderSidePlaylists();
    if (S.view === 'playlist' && S.plSel === p.id) render();
  };
  $$('.pl-pick .pl-item', m.el).forEach(b => (b.onclick = () => add(S.playlists.find(p => p.id === b.dataset.pl))));
  const create = () => add(newPlaylist($('#plNew', m.el).value.trim() || 'Ma playlist'));
  $('#plCreate', m.el).onclick = create;
  $('#plNew', m.el).addEventListener('keydown', e => { if (e.key === 'Enter') create(); });
  setTimeout(() => $('#plNew', m.el).blur(), 40);
}

function removeFromPlaylist(p, index) {
  p.items.splice(index, 1);
  savePlaylists();
  render();
}

async function createPlaylistFlow() {
  const v = await promptModal('Nouvelle playlist', [
    { label: 'Nom', placeholder: 'ex. Openings préférés' },
    { label: 'Description (facultatif)' },
  ], 'Créer');
  if (!v) return;
  const p = newPlaylist(v[0] || 'Ma playlist');
  p.description = v[1] || '';
  go('playlist', p.id);
}

async function editPlaylist(p) {
  const v = await promptModal('Modifier la playlist', [
    { label: 'Nom', value: p.name },
    { label: 'Description', value: p.description },
  ], 'Enregistrer');
  if (!v) return;
  p.name = v[0] || p.name;
  p.description = v[1];
  savePlaylists();
  render();
}

async function deletePlaylist(p) {
  if (!(await confirmModal(`Supprimer la playlist « ${p.name} » ?`, 'Supprimer'))) return;
  if (p.cover && !p.cover.startsWith('data:')) api.deletePlaylistCover(p.cover);
  if (p.remoteId && p.syncRemote) api.deleteRemotePlaylist(p.remoteId);
  S.playlists = S.playlists.filter(x => x !== p);
  savePlaylists();
  go('library');
  toast('Playlist supprimée (les musiques restent dans ta bibliothèque)');
}

async function choosePlaylistCover(p) {
  const file = await api.choosePlaylistCover(p.id);
  if (!file) return;
  if (p.cover && !p.cover.startsWith('data:')) api.deletePlaylistCover(p.cover);
  p.cover = file;
  savePlaylists();
  render();
}

function playlistMenu(p, x, y) {
  showCtx(x, y, [
    { icon: 'edit', label: 'Renommer / description…', run: () => editPlaylist(p) },
    { icon: 'image', label: 'Changer la couverture…', run: () => choosePlaylistCover(p) },
    ...(p.cover ? [{ icon: 'trash', label: 'Couverture automatique', run: () => { if (!p.cover.startsWith('data:')) api.deletePlaylistCover(p.cover); p.cover = null; savePlaylists(); render(); } }] : []),
    { icon: 'download', label: 'Partager (exporter)…', run: () => exportPlaylist(p) },
    ...(serverOn() ? [
      '-',
      p.syncRemote
        ? { icon: 'close', label: 'Ne plus synchroniser avec le serveur', run: () => { p.syncRemote = false; p.remoteId = null; savePlaylists(); toast('Synchro désactivée (la playlist reste sur le serveur)'); } }
        : { icon: 'sync', label: 'Synchroniser avec le serveur', run: () => { p.syncRemote = true; savePlaylists(); syncPlaylistsNow(); } },
      { icon: 'download', label: 'Garder hors ligne', run: () => pinTracks(p.items) },
      ...(p.items.some(id => byId(id) && !isRemote(byId(id))) ? [{ icon: 'upload', label: 'Envoyer les morceaux locaux sur le serveur…', run: () => uploadModal(p.items) }] : []),
    ] : []),
    '-',
    { icon: 'trash', label: 'Supprimer la playlist', danger: true, run: () => deletePlaylist(p) },
  ]);
}

async function exportPlaylist(p) {
  const tracks = p.items.map(byId).filter(Boolean);
  const size = tracks.length;
  const m = modal(`<h3>Partager « ${esc(p.name)} »</h3>
    <div class="field"><label>Ton pseudo (affiché chez la personne qui la reçoit)</label><input type="text" id="exPseudo" value="${esc(S.settings.pseudo)}" placeholder="ex. Ednid" maxlength="40"></div>
    <div class="export-choices">
      <button class="export-choice" data-files="0"><span class="ico" data-icon="file"></span><b>Playlist seule</b>
        <span>Un petit fichier .efplaylist avec les titres et les pochettes. Ton ami doit déjà avoir les musiques.</span></button>
      <button class="export-choice" data-files="1"><span class="ico" data-icon="folder"></span><b>Avec les musiques</b>
        <span>Un dossier avec le fichier .efplaylist et les ${size} fichier${size > 1 ? 's' : ''} audio et clips. À zipper et envoyer.</span></button>
    </div>
    <div class="foot"><button class="btn ghost" data-close>Annuler</button></div>`);
  $$('.export-choice', m.el).forEach(b => (b.onclick = async () => {
    const pseudo = $('#exPseudo', m.el).value.trim();
    S.settings.pseudo = pseudo;
    await api.setSettings({ pseudo });
    clearTimeout(savePlTimer);
    await api.savePlaylists(S.playlists);
    m.close();
    const withFiles = b.dataset.files === '1';
    if (withFiles) toast('Copie des fichiers…');
    const r = await api.exportPlaylist(p.id, withFiles);
    if (r) toast(withFiles ? `Dossier créé : ${r.copied} fichier${r.copied > 1 ? 's' : ''} copiés` : 'Playlist exportée — envoie le fichier .efplaylist');
  }));
}

async function importPlaylist() {
  const r = await api.importPlaylist();
  if (!r) return;
  S.tracks = r.tracks;
  if (r.errors.length) toast('Import refusé : ' + r.errors[0]);
  let last = null;
  for (const d of r.imported) {
    const idx = localIndex();
    const items = [];
    const missing = [];
    for (const it of d.tracks) {
      const l = findLocal(idx, it);
      if (l) { if (!items.includes(l.id)) items.push(l.id); } else missing.push(it);
    }
    last = { id: uid(), name: d.name, description: d.description, author: d.author, cover: d.cover, items, missing, createdAt: Date.now() };
    S.playlists.unshift(last);
    toast(`« ${d.name} » importée · ${items.length}/${d.tracks.length} morceaux disponibles${r.added ? ` · ${r.added} ajoutés à ta bibliothèque` : ''}`);
  }
  savePlaylists();
  queueProbe();
  if (last) go('playlist', last.id);
  else render();
}

function playlistFromTop() {
  const { tracks } = computeTops(S.topsPeriod);
  const label = { 7: 'de la semaine', 30: 'du mois', year: "de l'année", all: 'de tous les temps' }[S.topsPeriod];
  const p = newPlaylist(`Mon top ${label}`, tracks.slice(0, 50).map(x => x.t.id));
  p.description = `Généré depuis tes tops le ${new Date().toLocaleDateString('fr-FR')}`;
  go('playlist', p.id);
  toast('Playlist créée depuis ton top');
}

/* ---- glisser-déposer : vers une playlist, ou réordonner ---- */
let dragId = null;
let dragFrom = null;
view.addEventListener('dragstart', e => {
  const row = e.target.closest('tr.row');
  if (!row) return;
  dragId = row.dataset.id;
  dragFrom = view._pl ? +row.dataset.i : null;
  e.dataTransfer.setData('application/x-ednid-track', dragId);
  e.dataTransfer.effectAllowed = 'copyMove';
  requestAnimationFrame(() => row.classList.add('dragging'));
});
document.addEventListener('dragend', () => {
  dragId = null;
  dragFrom = null;
  $$('.dragging, .drop-above, .drop-below, .drop-target').forEach(x => x.classList.remove('dragging', 'drop-above', 'drop-below', 'drop-target'));
});
view.addEventListener('dragover', e => {
  if (!dragId || dragFrom === null) return;
  const row = e.target.closest('#plList tr.row');
  $$('.drop-above, .drop-below').forEach(x => x.classList.remove('drop-above', 'drop-below'));
  if (!row) return;
  e.preventDefault();
  const r = row.getBoundingClientRect();
  row.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-above' : 'drop-below');
});
view.addEventListener('drop', e => {
  if (!dragId || dragFrom === null) return;
  const row = e.target.closest('#plList tr.row');
  const p = selPl();
  if (!row || !p) return;
  e.preventDefault();
  const r = row.getBoundingClientRect();
  let to = +row.dataset.i + (e.clientY < r.top + r.height / 2 ? 0 : 1);
  const [moved] = p.items.splice(dragFrom, 1);
  if (to > dragFrom) to--;
  p.items.splice(to, 0, moved);
  savePlaylists();
  render();
});
const sideBox = $('#sidePlaylists');
sideBox.addEventListener('dragover', e => {
  const it = e.target.closest('.pl-item');
  if (!dragId || !it) return;
  e.preventDefault();
  $$('.drop-target').forEach(x => x !== it && x.classList.remove('drop-target'));
  it.classList.add('drop-target');
});
sideBox.addEventListener('dragleave', e => { const it = e.target.closest('.pl-item'); if (it && !it.contains(e.relatedTarget)) it.classList.remove('drop-target'); });
sideBox.addEventListener('drop', e => {
  const it = e.target.closest('.pl-item');
  if (!dragId || !it) return;
  e.preventDefault();
  const p = S.playlists.find(x => x.id === it.dataset.pl);
  if (!p.items.includes(dragId)) { p.items.push(dragId); savePlaylists(); toast(`Ajouté à « ${p.name} »`); } else toast(`Déjà dans « ${p.name} »`);
  it.classList.remove('drop-target');
  renderSidePlaylists();
});

/* =========================== Serveur Navidrome =========================== */
const serverOn = () => !!(S.server && S.server.configured);
const fmtBytes = b => (b >= 1024 ** 3 ? (b / 1024 ** 3).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' Go' : Math.round((b || 0) / 1024 ** 2) + ' Mo');

function serverTrackItems(t) {
  if (!serverOn()) return [];
  if (!t.remote) return [{ icon: 'upload', label: 'Envoyer sur le serveur…', run: () => uploadModal([t.id]) }];
  const st = S.cache[t.remote.id];
  return [
    st === 'pinned'
      ? { icon: 'close', label: 'Ne plus garder hors ligne', run: () => unpinTracks([t.id]) }
      : { icon: 'download', label: 'Garder hors ligne', run: () => pinTracks([t.id]) },
    ...(st === 'cached' || st === 'pinned' ? [{ icon: 'trash', label: 'Retirer du cache', run: async () => { const r = await api.cacheRemove([t.remote.id]); applyCache(r.status); } }] : []),
  ];
}

function applyCache(status) {
  S.cache = status || {};
  scheduleRefresh();
}

async function pinTracks(ids) {
  const songIds = ids.map(byId).filter(isRemote).map(t => t.remote.id);
  if (!songIds.length) return toast("Aucun morceau du serveur à garder hors ligne");
  toast(`Téléchargement de ${songIds.length} morceau${songIds.length > 1 ? 'x' : ''} pour l'écoute hors ligne…`);
  const r = await api.cachePin(songIds);
  if (r.error) return toast(r.error);
  applyCache(r.status);
  toast(r.failed ? `${r.done - r.failed} morceaux hors ligne, ${r.failed} en échec` : 'Disponible hors ligne ✓');
}
async function unpinTracks(ids) {
  const r = await api.cacheUnpin(ids.map(byId).filter(isRemote).map(t => t.remote.id));
  applyCache(r.status);
}

async function syncServerNow({ silent = false } = {}) {
  if (!serverOn()) return;
  if (!silent) toast('Synchronisation avec le serveur…');
  const r = await api.syncServer();
  if (r.error) return toast('Serveur : ' + r.error);
  S.tracks = r.tracks;
  S.server = r.info;
  applyCache(r.cache);
  resolveMissing();
  mergeGhosts();
  await syncPlaylistsNow({ silent: true });
  render();
  if (!silent) toast(`${r.count} morceau${r.count > 1 ? 'x' : ''} sur le serveur${r.removed ? ` · ${r.removed} retiré${r.removed > 1 ? 's' : ''}` : ''}`);
}

/* ---- playlists synchronisées ---- */
let plSyncTimer;
let plSyncing = false;
let plVersion = 0;
function schedulePlaylistSync() {
  if (!serverOn() || !S.playlists.some(p => p.syncRemote || p.remoteId)) return;
  clearTimeout(plSyncTimer);
  plSyncTimer = setTimeout(() => syncPlaylistsNow({ silent: true }), 3000);
}
async function syncPlaylistsNow({ silent = false } = {}) {
  if (!serverOn() || plSyncing) return;
  plSyncing = true;
  const startVersion = plVersion;
  try {
    clearTimeout(savePlTimer);
    await api.savePlaylists(S.playlists);
    const r = await api.syncPlaylists(JSON.parse(JSON.stringify(S.playlists)));
    if (r.playlists) {
      if (plVersion === startVersion) S.playlists = r.playlists;
      else {
        // des modifications ont eu lieu pendant la synchro : on ne reprend que les liens avec le serveur
        for (const rp of r.playlists) {
          const lp = S.playlists.find(x => x.id === rp.id);
          if (!lp) S.playlists.push(rp);
          else Object.assign(lp, { remoteId: rp.remoteId, syncRemote: rp.syncRemote, syncedChanged: rp.syncedChanged });
        }
        schedulePlaylistSync();
      }
      renderSidePlaylists();
      if (S.view === 'playlist') render();
    }
    if (r.error && !silent) toast('Playlists : ' + r.error);
    else if (!silent) toast(`Playlists synchronisées${r.pulled ? ` · ${r.pulled} reçue${r.pulled > 1 ? 's' : ''}` : ''}${r.pushed + r.created ? ` · ${r.pushed + r.created} envoyée${r.pushed + r.created > 1 ? 's' : ''}` : ''}`);
  } finally { plSyncing = false; }
}

/* ---- réglages du serveur ---- */
async function serverModal() {
  S.server = await api.serverInfo();
  const sv = S.server;
  const sftp = sv.sftp || {};
  const nServer = S.tracks.filter(isRemote).length;
  const c = sv.cache || { bytes: 0, pinnedBytes: 0, count: 0 };
  const max = sv.cacheMaxGB || 2;
  const m = modal(`<h3><span class="ico" data-icon="cloud"></span> Serveur de musique (Navidrome)</h3>
    ${sv.configured ? `
      <div class="srv-status"><span class="dot-ok"></span><div><b>${esc(sv.url)}</b><div class="hero-sub">${esc(sv.user)} · ${nServer} morceau${nServer > 1 ? 'x' : ''} · synchronisé ${sv.lastSync ? new Date(sv.lastSync).toLocaleString('fr-FR') : 'jamais'}</div></div></div>
      <div class="srv-actions">
        <button class="btn primary" id="svSync"><span class="ico" data-icon="sync"></span>Synchroniser</button>
        <button class="btn" id="svUpload" ${sftp.host ? '' : 'disabled title="Configure l\'accès SFTP plus bas"'}><span class="ico" data-icon="upload"></span>Envoyer ma musique locale…</button>
      </div>
      <div class="srv-section"><div class="srv-title">Cache sur ce PC</div>
        <div class="meter"><div style="width:${Math.min(100, (c.bytes / (max * 1024 ** 3)) * 100)}%"></div></div>
        <div class="hero-sub" style="margin:6px 0 10px">${fmtBytes(c.bytes)} utilisés sur ${max} Go · ${c.count} morceau${c.count > 1 ? 'x' : ''}${c.pinnedBytes ? ` · dont ${fmtBytes(c.pinnedBytes)} gardés hors ligne` : ''}</div>
        <div style="display:flex;gap:8px;align-items:center">
          <label class="hero-sub">Taille maximale</label>
          <select class="select" id="svMax">${[0.5, 1, 2, 5, 10, 20, 50].map(v => `<option value="${v}" ${v === max ? 'selected' : ''}>${v} Go</option>`).join('')}</select>
          <div class="spacer"></div>
          <button class="btn ghost" id="svClear">Vider le cache</button>
        </div>
      </div>` : `
      <p class="hero-sub" style="margin-top:0">Connecte ton serveur Navidrome (par exemple un pod <b>PikaPods</b>) pour écouter ta musique en streaming, sans la stocker sur ce PC.</p>`}
    <details class="srv-section" ${sv.configured ? '' : 'open'}><summary class="srv-title">${sv.configured ? 'Modifier la connexion' : 'Connexion'}</summary>
      <div class="field"><label>Adresse du serveur</label><input type="text" id="svUrl" value="${esc(sv.url)}" placeholder="https://ton-pod.pikapod.net"></div>
      <div class="grid2">
        <div class="field"><label>Identifiant Navidrome</label><input type="text" id="svUser" value="${esc(sv.user)}"></div>
        <div class="field"><label>Mot de passe</label><input type="password" id="svPass" placeholder="${sv.hasPassword ? '•••••• (inchangé)' : ''}"></div>
      </div>
      <div class="srv-title" style="margin-top:6px">Accès SFTP <small>(pour envoyer tes fichiers — sur PikaPods : réglages du pod → Files)</small></div>
      <div class="grid2">
        <div class="field"><label>Hôte SFTP</label><input type="text" id="sfHost" value="${esc(sftp.host || '')}" placeholder="ex. eu.pikapod.net"></div>
        <div class="field"><label>Port</label><input type="text" id="sfPort" value="${esc(sftp.port || 22)}"></div>
        <div class="field"><label>Utilisateur SFTP</label><input type="text" id="sfUser" value="${esc(sftp.user || '')}"></div>
        <div class="field"><label>Mot de passe SFTP</label><input type="password" id="sfPass" placeholder="${sftp.hasPassword ? '•••••• (inchangé)' : ''}"></div>
      </div>
      <div class="field"><label>Dossier de la musique sur le serveur</label><input type="text" id="sfDir" value="${esc(sftp.remoteDir || '/music')}"></div>
      <div style="display:flex;gap:8px"><button class="btn ghost" id="sfTest">Tester le SFTP</button><div class="spacer"></div><button class="btn primary" id="svSave">${sv.configured ? 'Enregistrer' : 'Se connecter'}</button></div>
    </details>
    <div class="foot" style="justify-content:space-between">
      ${sv.configured ? '<button class="btn ghost danger" id="svOff">Se déconnecter</button>' : '<span></span>'}
      <button class="btn ghost" data-close>Fermer</button>
    </div>`, { wide: true });
  const val = id => ($('#' + id, m.el) ? $('#' + id, m.el).value.trim() : '');
  const sftpCfg = () => ({ host: val('sfHost'), port: val('sfPort'), user: val('sfUser'), password: $('#sfPass', m.el).value, remoteDir: val('sfDir') });
  $('#svSave', m.el).onclick = async () => {
    if (!val('svUrl') || !val('svUser')) return toast("Indique l'adresse et l'identifiant");
    $('#svSave', m.el).disabled = true;
    const r = await api.saveServer({ url: val('svUrl'), user: val('svUser'), password: $('#svPass', m.el).value, sftp: sftpCfg() });
    $('#svSave', m.el).disabled = false;
    if (r.error) return toast('Connexion impossible : ' + r.error);
    S.server = r.info;
    m.close();
    toast('Connecté au serveur ✓');
    await syncServerNow();
  };
  $('#sfTest', m.el).onclick = async () => {
    toast('Test SFTP…');
    const r = await api.testSftp(sftpCfg());
    toast(r.ok ? 'SFTP OK ✓' : 'SFTP : ' + r.error);
  };
  if (sv.configured) {
    $('#svSync', m.el).onclick = () => { m.close(); syncServerNow(); };
    $('#svUpload', m.el).onclick = () => { m.close(); uploadModal(S.tracks.filter(t => !t.remote).map(t => t.id)); };
    $('#svMax', m.el).onchange = async e => { const r = await api.cacheSetMax(+e.target.value); applyCache(r.status); toast(`Cache limité à ${e.target.value} Go`); };
    $('#svClear', m.el).onclick = async () => { const r = await api.cacheClear(); applyCache(r.status); m.close(); toast('Cache vidé (les morceaux gardés hors ligne sont conservés)'); };
    $('#svOff', m.el).onclick = async () => {
      m.close();
      const remove = await confirmModal('Se déconnecter et retirer les morceaux du serveur de la bibliothèque ? (tes stats sont conservées)', 'Se déconnecter');
      if (!remove) return;
      const r = await api.disconnectServer(true);
      S.tracks = r.tracks;
      S.server = await api.serverInfo();
      render();
    };
  }
}

/* ---- envoi de fichiers ---- */
function uploadModal(ids) {
  const list = ids.map(byId).filter(t => t && !t.remote);
  if (!list.length) return toast('Aucun morceau local à envoyer');
  const ff = S.server && S.server.ffmpeg;
  const totalSize = list.length;
  const m = modal(`<h3><span class="ico" data-icon="upload"></span> Envoyer sur le serveur</h3>
    <p class="hero-sub" style="margin-top:0"><b>${totalSize}</b> morceau${totalSize > 1 ? 'x' : ''} à envoyer.</p>
    <div class="field"><label>Compression</label>
      <select class="select" id="upComp" ${ff ? '' : 'disabled'}>
        <option value="0">Aucune (fichiers d'origine)</option>
        <option value="96" ${ff ? 'selected' : ''}>Opus 96 kbps — ~2,5 Mo par morceau, recommandé</option>
        <option value="128">Opus 128 kbps — ~3,4 Mo par morceau</option>
        <option value="160">Opus 160 kbps — qualité maximale</option>
      </select>
      ${ff ? '' : '<small class="hero-sub">ffmpeg introuvable : relance npm install pour activer la compression.</small>'}
    </div>
    <label class="check-line"><span><input type="checkbox" id="upRep" checked> Remplacer les morceaux envoyés par leur version serveur</span>
      <small>Tes stats, playlists et clips suivent. Les fichiers restent sur ton PC : tu pourras les supprimer pour libérer de la place.</small></label>
    <div id="upProg" class="hidden"><div class="meter"><div id="upBar" style="width:0%"></div></div><div class="hero-sub" id="upText" style="margin-top:6px"></div></div>
    <div class="foot"><button class="btn ghost" data-close>Annuler</button><button class="btn primary" id="upGo">Envoyer</button></div>`);
  $('#upGo', m.el).onclick = async () => {
    const opts = { compress: +$('#upComp', m.el).value || false, replace: $('#upRep', m.el).checked };
    $('#upGo', m.el).disabled = true;
    $('#upProg', m.el).classList.remove('hidden');
    uploadUi = { bar: $('#upBar', m.el), text: $('#upText', m.el) };
    const r = await api.uploadTracks(list.map(t => t.id), opts);
    uploadUi = null;
    m.close();
    if (r.error) return toast('Envoi impossible : ' + r.error);
    S.tracks = r.tracks;
    if (r.stats) S.stats = { tracks: {}, daily: {}, ghosts: {}, ...r.stats };
    if (r.playlists) S.playlists = r.playlists;
    const ok = r.results.filter(x => x.ok).length;
    const ko = r.results.filter(x => !x.ok);
    render();
    const mm = modal(`<h3>Envoi terminé</h3>
      <ul class="report"><li><b>${ok}</b> morceau${ok > 1 ? 'x' : ''} envoyé${ok > 1 ? 's' : ''}${opts.replace ? `, dont <b>${r.pairs.length}</b> remplacé${r.pairs.length > 1 ? 's' : ''} par leur version serveur` : ''}</li>
      ${ok > r.pairs.length ? `<li>${ok - r.pairs.length} pas encore visible${ok - r.pairs.length > 1 ? 's' : ''} sur le serveur : ils apparaîtront à la prochaine synchro</li>` : ''}
      ${ko.length ? `<li>${ko.length} en échec : ${esc(ko[0].error || '')}</li>` : ''}</ul>
      ${opts.replace && r.pairs.length ? '<p class="hero-sub">Les fichiers d\'origine sont toujours sur ton PC. Tu peux maintenant les supprimer pour libérer de la place.</p>' : ''}
      <div class="foot"><button class="btn primary" data-close>OK</button></div>`);
    void mm;
  };
}
let uploadUi = null;
api.on('upload:progress', d => {
  if (!uploadUi) return;
  uploadUi.bar.style.width = (d.total ? (d.done / d.total) * 100 : 0) + '%';
  uploadUi.text.textContent = d.status === 'scan' ? 'Le serveur analyse les nouveaux fichiers…'
    : `${d.done}/${d.total} · ${d.status === 'compression' ? 'Compression' : 'Envoi'} : ${d.title || ''}`;
});
api.on('cache:changed', status => applyCache(status));

async function deleteFromServer(ids) {
  const list = ids.map(byId).filter(isRemote);
  if (!list.length) return;
  const label = list.length === 1 ? `« ${list[0].title} »` : `${list.length} morceaux`;
  if (!(await confirmModal(`Supprimer définitivement ${label} du serveur ?`, 'Supprimer'))) return;
  const r = await api.deleteServerTracks(list.map(t => t.id));
  if (r.error) return toast(r.error);
  S.tracks = r.tracks;
  render();
  toast(`${r.removed} morceau${r.removed > 1 ? 'x' : ''} supprimé${r.removed > 1 ? 's' : ''} du serveur`);
}

/* ============================ Import Spotify ============================ */
function spotifyModal() {
  const m = modal(`<h3><span class="sp-dot"></span>Importer depuis Spotify</h3>
    <p class="hero-sub" style="margin:0 0 14px">Spotify ne laisse pas télécharger sa musique (elle est protégée). Par contre, tu peux récupérer
      <b>tes playlists, tes titres likés et ton historique d'écoute</b>. Ils seront reliés à tes propres fichiers MP3 / MP4.</p>
    <ol class="steps">
      <li>Sur Spotify, va dans <b>Compte → Confidentialité</b> et demande tes <b>données du compte</b>. <button class="link-btn" id="spOpen">Ouvrir la page</button><br>
        <small>Coche aussi « Historique de streaming étendu » si tu veux tout ton historique depuis la création du compte (plus long à recevoir).</small></li>
      <li>Spotify t'envoie un e-mail avec le fichier <b>my_spotify_data.zip</b> (en général sous quelques jours).</li>
      <li>Choisis ce zip ci-dessous. Pas besoin de le dézipper.</li>
    </ol>
    <div class="checks">
      <label><input type="checkbox" id="spPl" checked> Playlists et titres likés</label>
      <label><input type="checkbox" id="spHist" checked> Historique d'écoute → ajouté à <b>Mes tops</b></label>
    </div>
    <div class="foot"><button class="btn ghost" data-close>Annuler</button><button class="btn sp" id="spPick"><span class="ico" data-icon="upload"></span>Choisir my_spotify_data.zip…</button></div>`);
  $('#spOpen', m.el).onclick = () => api.openSpotifyPrivacy();
  $('#spPick', m.el).onclick = async () => {
    const opts = { playlists: $('#spPl', m.el).checked, history: $('#spHist', m.el).checked };
    if (!opts.playlists && !opts.history) return toast('Coche au moins une option');
    const r = await api.pickSpotifyExport();
    if (!r) return;
    if (r.error) return toast('Import impossible : ' + r.error);
    m.close();
    await applySpotify(r.data, opts);
  };
}

async function applySpotify(data, opts) {
  const idx = localIndex();
  const report = [];

  if (opts.playlists) {
    const lists = [...data.playlists];
    if (data.liked.length) lists.unshift({ name: 'Titres likés', description: 'Tes titres likés sur Spotify', tracks: data.liked });
    let total = 0;
    let found = 0;
    for (const sp of lists) {
      const items = [];
      const missing = [];
      for (const it of sp.tracks) {
        total++;
        const l = findLocal(idx, it);
        if (l) { found++; if (!items.includes(l.id)) items.push(l.id); } else missing.push({ title: it.title, artist: it.artist, album: it.album, duration: 0, cover: null });
      }
      // ré-importer met à jour la playlist existante au lieu d'en créer une deuxième
      let p = S.playlists.find(x => x.source === 'spotify' && x.name === sp.name);
      if (!p) { p = { id: uid(), name: sp.name, description: sp.description || 'Importée de Spotify', cover: null, createdAt: Date.now(), source: 'spotify' }; S.playlists.push(p); }
      p.items = items;
      p.missing = missing;
    }
    savePlaylists();
    if (lists.length) report.push(`<b>${lists.length}</b> playlist${lists.length > 1 ? 's' : ''} (${total} titres, dont <b>${found}</b> déjà dans ta bibliothèque)`);
  }

  if (opts.history && data.history.length) {
    const since = S.stats.spotifyUntil || 0;
    const daily = {};
    const plays = {};
    const last = {};
    const ghosts = {};
    let sec = 0;
    let n = 0;
    let until = since;
    for (const e of data.history) {
      if (e.ts <= since) continue; // déjà importé lors d'un import précédent
      const l = findLocal(idx, e);
      const id = l ? l.id : ghostId(e);
      if (!l) ghosts[id] ||= { title: e.title, artist: e.artist, album: e.album };
      const k = dateKey(new Date(e.ts));
      const s = e.ms / 1000;
      (daily[k] ||= {})[id] = ((daily[k] || {})[id] || 0) + s;
      if (e.ms >= 30000) plays[id] = (plays[id] || 0) + 1;
      last[id] = Math.max(last[id] || 0, e.ts);
      sec += s;
      n++;
      until = Math.max(until, e.ts);
    }
    if (n) {
      const st = await api.importExternalStats({ daily, plays, last, ghosts, until });
      if (st) S.stats = { tracks: {}, daily: {}, ghosts: {}, ...st };
      report.push(`<b>${fmtHoursBig(sec)} h</b> d'écoute ajoutées à tes tops (${n.toLocaleString('fr-FR')} écoutes)`);
    } else report.push("Historique déjà importé, rien de nouveau");
  } else if (opts.history) report.push("Pas d'historique dans ce fichier");

  render();
  const m = modal(`<h3><span class="sp-dot"></span>Import Spotify terminé</h3>
    <ul class="report">${report.map(r => `<li>${r}</li>`).join('')}</ul>
    <p class="hero-sub">Les titres que tu n'as pas encore en fichier apparaissent comme « absents » dans les playlists, et avec un badge Spotify dans tes tops.
      Dès que tu ajoutes le fichier MP3 / MP4 correspondant, ils sont reliés automatiquement.</p>
    <div class="foot"><button class="btn ghost" data-close>Fermer</button><button class="btn primary" id="spTops">Voir mes tops</button></div>`);
  $('#spTops', m.el).onclick = () => { m.close(); S.topsPeriod = 'all'; go('tops'); };
}

/* ========================= Clics : barre latérale ========================= */
$('.sidebar').addEventListener('click', e => {
  const it = e.target.closest('.pl-item');
  if (it) return go('playlist', it.dataset.pl);
  const a = e.target.closest('[data-action]');
  if (!a) return;
  if (a.dataset.action === 'pl-new') createPlaylistFlow();
  else if (a.dataset.action === 'pl-import') importPlaylist();
  else if (a.dataset.action === 'spotify-import') spotifyModal();
  else if (a.dataset.action === 'server') serverModal();
});
$('.sidebar').addEventListener('contextmenu', e => {
  const it = e.target.closest('.pl-item');
  if (!it) return;
  e.preventDefault();
  playlistMenu(S.playlists.find(p => p.id === it.dataset.pl), e.clientX, e.clientY);
});

/* ======================== Clics dans la vue principale ======================== */
view.addEventListener('click', e => {
  const a = e.target.closest('[data-action]');
  if (!a) return;
  const act = a.dataset.action;
  const row = e.target.closest('tr.row');
  const p = selPl();
  switch (act) {
    case 'cover-choose': e.stopPropagation(); return chooseCover(a.dataset.id);
    case 'play-row': return playFrom(view._ids, +row.dataset.i);
    case 'row-menu': { const r = a.getBoundingClientRect(); return trackMenu(byId(row.dataset.id), r.left - 200, r.bottom + 4, view._pl ? { playlistId: view._pl, index: +row.dataset.i } : {}); }
    case 'play-all': return view._ids && view._ids.length && playFrom(view._ids, 0);
    case 'shuffle-all': {
      const ids = view._ids || [];
      if (!ids.length) return;
      S.shuffle = true;
      return playFrom(ids, Math.floor(Math.random() * ids.length));
    }
    case 'period': S.topsPeriod = a.dataset.p; return render();
    case 'play-top': {
      const id = view._topIds[+a.dataset.i];
      if (!byId(id)) return toast("Ce titre vient de ton historique Spotify : ajoute le fichier pour l'écouter ici");
      const ids = view._topIds.filter(x => byId(x));
      return playFrom(ids, ids.indexOf(id));
    }
    case 'artist': S.query = a.dataset.name; S.sort = 'listened'; return go('library');
    case 'pl-from-top': return playlistFromTop();
    case 'nav-library': return go('library');
    case 'pl-cover': return p && choosePlaylistCover(p);
    case 'pl-edit': return p && editPlaylist(p);
    case 'pl-export': return p && exportPlaylist(p);
    case 'pl-menu': { const r = a.getBoundingClientRect(); return p && playlistMenu(p, r.left, r.bottom + 4); }
  }
});
view.addEventListener('dblclick', e => {
  const row = e.target.closest('tr.row');
  if (!row || e.target.closest('button, .cover.missing')) return;
  playFrom(view._ids, +row.dataset.i);
});
view.addEventListener('contextmenu', e => {
  const row = e.target.closest('tr.row');
  const top = e.target.closest('.top-row');
  if (!row && !top) return;
  e.preventDefault();
  if (row) trackMenu(byId(row.dataset.id), e.clientX, e.clientY, view._pl ? { playlistId: view._pl, index: +row.dataset.i } : {});
  else if (byId(view._topIds[+top.dataset.i])) trackMenu(byId(view._topIds[+top.dataset.i]), e.clientX, e.clientY);
});

/* ================================ Clavier ================================ */
document.addEventListener('keydown', e => {
  if (e.target.matches('input, select, textarea')) {
    if (e.key === 'Escape') {
      const back = e.target.closest('.modal-back');
      if (back) back.remove(); else e.target.blur();
    }
    return;
  }
  if (e.key === 'Escape') {
    const back = $('#modalRoot .modal-back:last-child');
    if (back) return back.remove();
    hideCtx();
    if (S.clipOpen) closeClip();
    return;
  }
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  else if (e.key === 'ArrowRight' && (e.ctrlKey || e.metaKey)) next();
  else if (e.key === 'ArrowLeft' && (e.ctrlKey || e.metaKey)) prev();
  else if (e.key === 'ArrowRight' && player.duration) player.currentTime = Math.min(player.duration, player.currentTime + 5);
  else if (e.key === 'ArrowLeft' && player.duration) player.currentTime = Math.max(0, player.currentTime - 5);
  else if (e.key.toLowerCase() === 'c') S.clipOpen ? closeClip() : openClip();
});

/* ================================ Rendu ================================ */
/* ===================== Launcher Ednid Factory (ednid-ui.js) ===================== */
let ednidSeconds = 0;
let ednidByTrack = {}; // id du morceau -> secondes écoutées depuis le dernier envoi
let ednidPresenceKey = '';
// Ce que tes amis voient : « Écoute Shadow is the Light »
function ednidPresence(t, playing, force) {
  if (!window.ednid) return;
  // Écouter ensemble (listen.js) : quand je partage, mes amis ont « Écouter avec »
  const follow = typeof LST !== 'undefined' && LST.follow;
  const key = t && playing ? t.id + (follow ? ':f' : '') : '';
  if (key === ednidPresenceKey && !force) return;
  ednidPresenceKey = key;
  if (!key) return window.ednid.presence(null);
  const a = { details: `Écoute ${t.title}`, state: follow ? `Avec ${follow.name || 'un ami'}` : t.artist || '', startedAt: Date.now() - Math.round((player.currentTime || 0) * 1000) };
  if (!follow && typeof listenSecret === 'function') a.join = { secret: listenSecret(), label: 'Écouter avec' };
  window.ednid.presence(a);
}
function ednidPresenceRefresh() { ednidPresence(cur(), !player.paused, true); }
// Carte « Reprendre » sur l'accueil du launcher : la playlist ou le morceau en cours
function ednidResume(t) {
  if (!window.ednid || !t) return;
  const p = S.playCtx && S.playlists.find(x => x.id === S.playCtx);
  const img = p && p.cover ? p.cover : t.cover;
  const item = p
    ? { title: p.name, subtitle: `Playlist · ${t.title}`, resume: `playlist:${p.id}:${t.id}` }
    : { title: t.title, subtitle: t.artist || '', resume: `track:${t.id}` };
  if (img && img.startsWith('data:')) item.image = img;
  else if (img) item.imagePath = img;
  window.ednid.resume(item);
}
// Ouvert par « Reprendre » : on relance la playlist (au bon morceau) ou le morceau
function ednidOpen(token) {
  const m = /^(playlist|track):([^:]+)(?::(.+))?$/.exec(token || '');
  if (!m) return;
  if (m[1] === 'track') {
    if (byId(m[2])) playFrom([m[2]], 0);
    return;
  }
  const p = S.playlists.find(x => x.id === m[2]);
  if (!p) return toast('Cette playlist n’existe plus.');
  const ids = p.items.filter(id => byId(id));
  if (!ids.length) return;
  go('playlist', p.id);
  playFrom(ids, Math.max(0, ids.indexOf(m[3])));
}

function render() {
  if (S.view === 'library') renderLibrary();
  else if (S.view === 'tops') renderTops();
  else renderPlaylist();
  hydrateIcons(view);
  updateSideStats();
  renderSidePlaylists();
}

(async function init() {
  hydrateIcons();
  const st = await api.getState();
  S.tracks = st.library.tracks || [];
  S.stats = { tracks: {}, daily: {}, ghosts: {}, ...st.stats };
  S.playlists = (st.playlists && st.playlists.list) || [];
  S.settings = { volume: 0.8, pseudo: '', ...st.settings };
  resolveMissing();
  mergeGhosts();
  setVolume(S.settings.volume, false);
  S.server = await api.serverInfo();
  applyCache((await api.cacheStatus()).status);
  render();
  updateNow();
  queueProbe();
  if (serverOn()) syncServerNow({ silent: true }); // met à jour la bibliothèque du serveur au démarrage
  // Launcher Ednid Factory : thème commun, compte (le pseudo des playlists partagées), « Reprendre »
  if (window.ednid && window.EdnidUI) {
    EdnidUI.init({
      accentVars: ['--accent'],
      softVar: '--accent-soft',
      accountEl: $('#ednidAccount'),
      onAccount: async acc => {
        const name = acc && acc.signedIn && acc.user && (acc.user.displayName || acc.user.username);
        if (name && !S.settings.pseudo) { S.settings.pseudo = name; await api.setSettings({ pseudo: name }); }
      },
    });
    window.ednid.on('resume-open', ednidOpen);
    const tok = await window.ednid.takeResume();
    if (tok) ednidOpen(tok);
  }
  // Bibliothèque prête : « Écouter avec » (listen.js) peut chercher les morceaux
  S.ready = true;
  window.dispatchEvent(new Event('spoton-ready'));
})();
