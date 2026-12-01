'use strict';
/* global S, player, cur, byId, playFrom, loadCurrent, next, ednidPresenceRefresh, localIndex, findLocal, toast, esc, hydrateIcons, EdnidLive, $ */
/* =====================================================================
 *  Spot-On — Écouter ensemble
 *
 *  Quand tu écoutes un morceau, tes amis voient « Écouter avec » (carte de
 *  profil Midcord, launcher). S'ils cliquent, leur Spot-On s'ouvre et suit ta
 *  lecture : même morceau (cherché dans LEUR bibliothèque), même moment,
 *  lecture / pause en même temps.
 *  Le lien passe par un salon temps réel secret (renderer/live.js).
 * ===================================================================== */

const LST = {
  sid: EdnidLive.newId(),  // mon salon (je partage)
  host: null,              // salon qui diffuse ma lecture
  listeners: new Map(),    // auditeurs : id -> { name, at }
  follow: null,            // salon que je suis : { sid, room, name, last, state, missing, pausedByMe }
  applying: false,         // changement fait par la synchro (pas par moi)
  idx: null,
};
const listenSecret = () => 'listen.' + LST.sid;

/* ------------------------------ Je partage ------------------------------ */
function hostRoom() {
  if (!LST.host) {
    LST.host = EdnidLive.room('spoton-listen-' + LST.sid, {
      onMessage: (ev, p) => {
        if (ev === 'hello' || ev === 'here') {
          const id = String(p.id || '').slice(0, 40);
          if (!id) return;
          const isNew = !LST.listeners.has(id);
          LST.listeners.set(id, { name: String(p.name || 'Un ami').slice(0, 40), at: Date.now() });
          if (ev === 'hello') broadcastState();
          if (isNew) { toast(`${LST.listeners.get(id).name} écoute avec toi`); renderListenBadge(); }
        } else if (ev === 'bye') {
          LST.listeners.delete(String(p.id || ''));
          renderListenBadge();
        }
      },
    });
  }
  return LST.host;
}

function stateOf() {
  const t = cur();
  if (!t) return { v: 1, name: S.settings.pseudo || 'Un ami', none: true };
  return {
    v: 1,
    name: S.settings.pseudo || 'Un ami',
    title: t.title, artist: t.artist || '', album: t.album || '',
    duration: player.duration || t.duration || 0,
    pos: player.currentTime || 0,
    playing: !player.paused,
    key: t.id,
  };
}
function broadcastState() {
  if (LST.follow) return; // je suis quelqu'un : je ne diffuse pas
  if (!LST.host && !(cur() && !player.paused)) return;
  hostRoom().send('state', stateOf());
}

// Auditeurs partis sans dire au revoir (PC éteint…) : oubliés après 45 s
setInterval(() => {
  let changed = false;
  for (const [id, l] of LST.listeners) if (Date.now() - l.at > 45000) { LST.listeners.delete(id); changed = true; }
  if (changed) renderListenBadge();
  if (LST.listeners.size) broadcastState(); // rattrape les petits décalages
}, 10000);

for (const ev of ['play', 'pause', 'seeked']) player.addEventListener(ev, () => { if (!LST.applying) setTimeout(broadcastState, 0); });
player.addEventListener('loadedmetadata', () => setTimeout(broadcastState, 0));

/* ------------------------------ Je suis un ami ------------------------------ */
function startListen(secret) {
  const m = /^listen\.([a-z0-9]{8,32})$/.exec(String(secret || ''));
  if (!m) return;
  const sid = m[1];
  if (sid === LST.sid) return toast('C’est ta propre écoute.');
  if (LST.follow && LST.follow.sid === sid) return;
  stopListen();
  const me = S.myId || (S.myId = EdnidLive.newId(10));
  const f = { sid, name: '', last: Date.now(), state: null, missing: null, pausedByMe: false };
  f.room = EdnidLive.room('spoton-listen-' + sid, {
    onMessage: (ev, p) => { if (ev === 'state' && LST.follow === f) applyState(p); },
    onStatus: st => { if (st === 'joined') f.room.send('hello', { id: me, name: S.settings.pseudo || 'Un ami' }); },
  });
  f.timer = setInterval(() => {
    if (Date.now() - f.last > 45000) { stopListen(`${f.name || 'Ton ami'} ne partage plus sa musique.`); return; }
    f.room.send('here', { id: me, name: S.settings.pseudo || 'Un ami' });
  }, 15000);
  LST.follow = f;
  LST.idx = localIndex();
  if (LST.host) { LST.host.close(); LST.host = null; LST.listeners.clear(); }
  if (typeof ednidPresenceRefresh === 'function') ednidPresenceRefresh();
  renderListenBadge();
  toast('Connexion à l’écoute de ton ami…');
}

function stopListen(msg) {
  const f = LST.follow;
  if (!f) return;
  LST.follow = null;
  clearInterval(f.timer);
  try { f.room.send('bye', { id: S.myId }); } catch { /* */ }
  setTimeout(() => f.room.close(), 100);
  renderListenBadge();
  if (typeof ednidPresenceRefresh === 'function') ednidPresenceRefresh();
  if (msg) toast(msg);
}

function withApply(fn) {
  LST.applying = true;
  try { fn(); } finally { setTimeout(() => { LST.applying = false; }, 400); }
}

const LAT = 0.25; // temps de trajet du message (s), à peu près
function applyState(p) {
  const f = LST.follow;
  f.last = Date.now();
  f.name = String(p.name || f.name || 'Ton ami').slice(0, 40);
  f.state = p;
  if (p.none) { withApply(() => player.pause()); f.missing = null; return renderListenBadge(); }
  // Le morceau dans MA bibliothèque (titre + artiste, en tolérant « feat. », accents…)
  let t = byId(f.trackId);
  if (!t || f.key !== p.key) {
    t = findLocal(LST.idx || (LST.idx = localIndex()), { title: p.title, artist: p.artist });
    f.key = p.key;
    f.trackId = t ? t.id : null;
  }
  if (!t) {
    f.missing = { title: p.title, artist: p.artist };
    if (!player.paused) withApply(() => player.pause());
    return renderListenBadge();
  }
  f.missing = null;
  renderListenBadge();
  if (f.pausedByMe) return; // j'ai mis en pause : je reprendrai quand je veux
  const target = p.pos + (p.playing ? LAT : 0);
  const seek = () => {
    if (Math.abs(player.currentTime - target) > 1.5) player.currentTime = Math.max(0, Math.min(target, (player.duration || target + 1) - 0.5));
    if (p.playing && player.paused) player.play().catch(() => {});
    if (!p.playing && !player.paused) player.pause();
  };
  withApply(() => {
    if (!cur() || cur().id !== t.id) {
      playFrom([t.id], 0);
      player.addEventListener('loadedmetadata', () => withApply(seek), { once: true });
    } else seek();
  });
}

// Mes propres gestes pendant que je suis quelqu'un
const loadCurrentSync = loadCurrent;
// eslint-disable-next-line no-global-assign
loadCurrent = function (autoplay) {
  if (LST.follow && !LST.applying) stopListen(`Tu as changé de morceau : tu n’écoutes plus avec ${LST.follow.name || 'ton ami'}.`);
  return loadCurrentSync(autoplay);
};
// Fin du morceau chez moi : on attend le suivant de mon ami au lieu d'enchaîner
const nextSync = next;
// eslint-disable-next-line no-global-assign
next = function (auto) {
  if (LST.follow && auto) return;
  return nextSync(auto);
};
player.addEventListener('pause', () => {
  if (player.ended) return;
  if (LST.follow && !LST.applying && LST.follow.state && LST.follow.state.playing) { LST.follow.pausedByMe = true; renderListenBadge(); }
});
player.addEventListener('play', () => {
  const f = LST.follow;
  if (f && !LST.applying && f.pausedByMe) { f.pausedByMe = false; if (f.state) applyState(f.state); renderListenBadge(); }
});

/* ------------- Ouvert par « Écouter avec » (launcher, Midcord) ------------- */
function whenReady(fn) {
  if (S.ready) fn(); else window.addEventListener('spoton-ready', fn, { once: true });
}
if (window.ednid && window.ednid.takeJoin) {
  window.ednid.on('join', s => whenReady(() => startListen(s)));
  whenReady(async () => {
    const s = await window.ednid.takeJoin();
    if (s) startListen(s);
  });
}

/* ------------------------------ Bandeau ------------------------------ */
function renderListenBadge() {
  let el = document.getElementById('listenBadge');
  if (!el) {
    el = document.createElement('div');
    el.id = 'listenBadge';
    el.className = 'listen-badge hidden';
    const bar = document.querySelector('.playerbar');
    (bar || document.body).prepend(el);
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-listen]');
      if (!b) return;
      if (b.dataset.listen === 'stop') stopListen(`Tu n’écoutes plus avec ${LST.follow ? LST.follow.name || 'ton ami' : 'ton ami'}.`);
      if (b.dataset.listen === 'resync' && LST.follow) { LST.follow.pausedByMe = false; if (LST.follow.state) applyState(LST.follow.state); }
    });
  }
  const f = LST.follow;
  let html = '';
  if (f) {
    const who = esc(f.name || 'ton ami');
    let sub = f.state ? 'Synchronisé' : 'Connexion…';
    if (f.missing) sub = `« ${esc(f.missing.title)} »${f.missing.artist ? ' de ' + esc(f.missing.artist) : ''} n’est pas dans ta bibliothèque`;
    else if (f.pausedByMe) sub = 'En pause chez toi';
    else if (f.state && !f.state.playing) sub = `${who} a mis en pause`;
    html = `<span class="ico" data-icon="headphones"></span><span class="lb-text"><b>Tu écoutes avec ${who}</b><small>${sub}</small></span>`
      + (f.pausedByMe ? '<button class="lb-btn" data-listen="resync">Reprendre la synchro</button>' : '')
      + '<button class="lb-btn" data-listen="stop">Arrêter</button>';
  } else if (LST.listeners.size) {
    const names = [...LST.listeners.values()].map(l => esc(l.name));
    html = `<span class="ico" data-icon="headphones"></span><span class="lb-text"><b>${names.length === 1 ? names[0] + ' écoute' : names.length + ' amis écoutent'} avec toi</b><small>${names.join(', ')}</small></span>`;
  }
  el.innerHTML = html;
  el.classList.toggle('hidden', !html);
  el.classList.toggle('following', !!f);
  if (html && typeof hydrateIcons === 'function') hydrateIcons(el);
}
