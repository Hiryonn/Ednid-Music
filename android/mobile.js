'use strict';
// Spot-On sur téléphone : onglets, petit lecteur qui s'ouvre en grand, un appui pour écouter, touche Retour d'Android.
(() => {
  const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const bar = document.querySelector('.playerbar');
  const body = document.body.classList;
  const TABS = [
    ['library', 'Bibliothèque', '<path d="M5 4v16M10 4v16M14.500 4.500l5 15"/>'],
    ['playlists', 'Playlists', '<path d="M4 6h12M4 11h12M4 16h7M19 9v8"/><circle cx="16.800" cy="17.500" r="2.300"/>'],
    ['tops', 'Mes tops', '<path d="M5 20v-7M12 20V5M19 20v-10"/>'],
    ['ajouter', 'Ajouter', '<circle cx="12" cy="12" r="8.500"/><path d="M12 8v8M8 12h8"/>'],
  ];
  const tabs = document.createElement('div');
  tabs.className = 'm-tabs';
  tabs.innerHTML = TABS.map(([id, nom, d]) => `<button data-tab="${id}">${svg(d)}${nom}</button>`).join('');
  bar.after(tabs);
  // Playlists et Ajouter recouvrent la page, pas le lecteur
  document.querySelector('.main').append(document.querySelector('.sidebar'));

  const paint = () => {
    const now = body.contains('m-ajouter') ? 'ajouter' : body.contains('m-playlists') || S.view === 'playlist' ? 'playlists' : S.view;
    for (const b of tabs.children) b.classList.toggle('on', b.dataset.tab === now);
  };
  const side = (id) => {
    body.toggle('m-playlists', id === 'playlists');
    body.toggle('m-ajouter', id === 'ajouter');
    paint();
  };
  const goPage = go;
  window.go = (...a) => {
    side(null);
    goPage(...a);
    paint();
  };
  tabs.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    if (b.dataset.tab === 'playlists' || b.dataset.tab === 'ajouter') side(b.dataset.tab);
    else window.go(b.dataset.tab);
  });
  // Après un ajout, on voit la bibliothèque
  document.querySelector('.sidebar').addEventListener('click', (e) => {
    if (e.target.closest('[data-action="add-files"], [data-action="add-folder"]')) window.go('library');
  });
  paint();

  // Un appui sur un morceau le lance (double-clic sur PC)
  view.addEventListener('click', (e) => {
    const row = e.target.closest('tr.row');
    if (row && !e.target.closest('button')) playFrom(view._ids, +row.dataset.i);
  });
  // « + » de la pochette : par le menu du morceau ; au doigt, l'appui doit lancer la musique
  view.addEventListener('click', (e) => {
    if (e.target.closest('tr.row .cover.missing')) e.target.closest('.cover').removeAttribute('data-action');
  }, true);
  // Tenir appuyé ouvre le menu, pas le déplacement de la ligne
  view.addEventListener('dragstart', (e) => { e.preventDefault(); e.stopImmediatePropagation(); }, true);

  // Pas d'explorateur de fichiers à ouvrir depuis une application Android
  const ctx = document.getElementById('ctxMenu');
  new MutationObserver(() => {
    for (const b of ctx.querySelectorAll('button')) if (b.textContent.trim() === 'Afficher dans le dossier') b.remove();
  }).observe(ctx, { childList: true });

  // Grand lecteur
  const close = document.createElement('button');
  close.className = 'm-fermer';
  close.title = 'Réduire';
  close.innerHTML = svg('<path d="M6 9l6 6 6-6"/>');
  bar.append(close);
  const big = (on) => bar.classList.toggle('m-grand', on);
  close.addEventListener('click', (e) => { e.stopPropagation(); big(false); });
  document.getElementById('nowCover').onclick = null;
  bar.addEventListener('click', (e) => {
    if (!bar.classList.contains('m-grand') && cur() && !e.target.closest('button')) big(true);
  });
  let y = null;
  bar.addEventListener('touchstart', (e) => { y = e.target.closest('.bar') ? null : e.touches[0].clientY; }, { passive: true });
  bar.addEventListener('touchend', (e) => {
    if (y == null) return;
    const d = e.changedTouches[0].clientY - y;
    if (d > 80) big(false);
    else if (d < -40 && cur()) big(true);
  });

  window.ednidRetour = () => {
    const box = document.querySelector('.modal-back');
    if (box) {
      const b = box.querySelector('[data-close]');
      if (b) b.click();
      else box.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      return true;
    }
    if (!document.getElementById('ctxMenu').classList.contains('hidden')) { hideCtx(); return true; }
    if (S.clipOpen) { closeClip(); return true; }
    if (bar.classList.contains('m-grand')) { big(false); return true; }
    if (body.contains('m-playlists') || body.contains('m-ajouter')) { side(null); if (S.view === 'playlist') window.go('library'); return true; }
    if (S.view === 'playlist') { side('playlists'); return true; }
    if (S.view !== 'library') { window.go('library'); return true; }
    return false;
  };
})();
