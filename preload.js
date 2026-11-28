'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (ch, ...a) => ipcRenderer.invoke(ch, ...a);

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

  savePlaylists: list => call('playlists:save', list),
  exportPlaylist: (id, withFiles) => call('playlist:export', id, !!withFiles),
  importPlaylist: () => call('playlist:import'),
  choosePlaylistCover: id => call('playlist:chooseCover', id),
  deletePlaylistCover: p => call('playlist:deleteCover', p),
});
