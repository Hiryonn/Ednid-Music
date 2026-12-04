'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (ch, ...a) => ipcRenderer.invoke(ch, ...a);

// Launcher Ednid Factory : compte, thème, présence, « Reprendre », compteurs (src/ednid-link.js)
contextBridge.exposeInMainWorld('ednid', {
  prefs: () => call('ednid:prefs'),
  account: () => call('ednid:account'),
  presence: a => call('ednid:presence', a || null),
  resume: r => call('ednid:resume', r || null),
  stat: (key, amount, item) => call('ednid:stat', key, amount, item || null),
  takeResume: () => call('ednid:take-resume'),
  takeJoin: () => call('ednid:take-join'),
  on: (ch, cb) => {
    if (!['prefs', 'account', 'resume-open', 'join'].includes(ch)) return;
    ipcRenderer.on('ednid:' + ch, (_e, d) => cb(d));
  },
});

contextBridge.exposeInMainWorld('api', {
  fileUrl: p => 'media://local/' + encodeURIComponent(p),
  pathForFile: f => { try { return webUtils.getPathForFile(f); } catch { return null; } },

  getState: () => call('state:get'),
  addFiles: () => call('library:addFiles'),
  addFolder: () => call('library:addFolder'),
  addPaths: paths => call('library:addPaths', paths),

  updateTrack: (id, patch) => call('track:update', id, patch),
  removeTrack: id => call('track:remove', id),
  revealTrack: id => call('track:reveal', id),

  chooseCover: id => call('cover:choose', id),
  setCoverData: (id, dataUrl, auto) => call('cover:setData', id, dataUrl, !!auto),
  removeCover: id => call('cover:remove', id),
  chooseClip: id => call('clip:choose', id),
  removeClip: id => call('clip:remove', id),

  addStats: (date, entries) => call('stats:add', date, entries),
  setSettings: patch => call('settings:set', patch),

  pickSpotifyExport: () => call('spotify:pick'),
  openSpotifyPrivacy: () => call('open:spotifyPrivacy'),
  importExternalStats: payload => call('stats:importExternal', payload),
  mergeStats: pairs => call('stats:merge', pairs),

  // Serveur Navidrome
  serverInfo: () => call('server:get'),
  saveServer: cfg => call('server:save', cfg),
  testSftp: cfg => call('server:testSftp', cfg),
  disconnectServer: removeTracks => call('server:disconnect', !!removeTracks),
  syncServer: () => call('server:sync'),
  scrobble: songId => call('server:scrobble', songId),
  uploadTracks: (ids, opts) => call('server:upload', ids, opts),
  deleteServerTracks: ids => call('server:deleteTracks', ids),
  syncPlaylists: list => call('playlists:syncRemote', list),
  deleteRemotePlaylist: id => call('playlists:deleteRemote', id),
  cacheStatus: () => call('cache:status'),
  cacheSetMax: gb => call('cache:setMax', gb),
  cacheClear: () => call('cache:clear'),
  cacheRemove: ids => call('cache:remove', ids),
  cachePin: ids => call('cache:pin', ids),
  cacheUnpin: ids => call('cache:unpin', ids),
  on: (channel, cb) => {
    if (!['server:progress', 'cache:changed', 'cache:progress', 'upload:progress'].includes(channel)) return;
    ipcRenderer.on(channel, (_e, data) => cb(data));
  },

  savePlaylists: list => call('playlists:save', list),
  exportPlaylist: (id, withFiles) => call('playlist:export', id, !!withFiles),
  importPlaylist: () => call('playlist:import'),
  choosePlaylistCover: id => call('playlist:chooseCover', id),
  deletePlaylistCover: p => call('playlist:deleteCover', p),
});
