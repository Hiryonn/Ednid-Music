// Client minimal pour l'API Subsonic, utilisée par Navidrome.
// Doc : https://www.subsonic.org/pages/api.jsp et https://www.navidrome.org/docs/developers/subsonic-api/
'use strict';
const crypto = require('crypto');

const CLIENT = 'EdnidMusic';
const API_VERSION = '1.16.1';

class SubsonicError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

class Subsonic {
  constructor({ url, user, password }) {
    this.base = String(url || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(this.base)) this.base = 'https://' + this.base;
    this.user = user;
    this.password = password;
  }

  // Authentification par jeton : le mot de passe ne circule jamais en clair
  authParams() {
    const salt = crypto.randomBytes(8).toString('hex');
    const token = crypto.createHash('md5').update(this.password + salt).digest('hex');
    return { u: this.user, t: token, s: salt, v: API_VERSION, c: CLIENT };
  }

  url(method, params = {}) {
    const q = new URLSearchParams(this.authParams());
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null) continue;
      if (Array.isArray(v)) v.forEach(x => q.append(k, String(x)));
      else q.append(k, String(v));
    }
    return `${this.base}/rest/${method}?${q}`;
  }

  async call(method, params = {}) {
    let res;
    try {
      res = await fetch(this.url(method, { ...params, f: 'json' }), { signal: AbortSignal.timeout(30000) });
    } catch (err) {
      throw new SubsonicError(`serveur injoignable (${err.cause?.code || err.message})`, 'network');
    }
    if (!res.ok) throw new SubsonicError(`le serveur a répondu HTTP ${res.status}`, 'http');
    let data;
    try { data = await res.json(); } catch { throw new SubsonicError("ce n'est pas un serveur Navidrome / Subsonic", 'format'); }
    const r = data && data['subsonic-response'];
    if (!r) throw new SubsonicError("ce n'est pas un serveur Navidrome / Subsonic", 'format');
    if (r.status !== 'ok') {
      const e = r.error || {};
      const msg = e.code === 40 ? 'identifiant ou mot de passe incorrect' : e.message || 'erreur du serveur';
      throw new SubsonicError(msg, e.code);
    }
    return r;
  }

  ping() { return this.call('ping'); }

  // Tous les morceaux : Navidrome accepte une recherche vide, parcourue page par page
  async allSongs(onProgress) {
    const out = [];
    const size = 500;
    for (let offset = 0; offset < 200000; offset += size) {
      const r = await this.call('search3', { query: '', songCount: size, songOffset: offset, artistCount: 0, albumCount: 0 });
      const songs = (r.searchResult3 && r.searchResult3.song) || [];
      out.push(...songs);
      if (onProgress) onProgress(out.length);
      if (songs.length < size) break;
    }
    return out;
  }

  async playlists() {
    const r = await this.call('getPlaylists');
    return (r.playlists && r.playlists.playlist) || [];
  }

  async playlist(id) {
    const r = await this.call('getPlaylist', { id });
    return r.playlist || { entry: [] };
  }

  // Avec playlistId : remplace entièrement la liste des morceaux de la playlist existante
  async savePlaylist({ playlistId, name, songIds }) {
    const r = await this.call('createPlaylist', playlistId ? { playlistId, songId: songIds } : { name, songId: songIds });
    return r.playlist || null;
  }

  renamePlaylist(playlistId, name) { return this.call('updatePlaylist', { playlistId, name }); }
  deletePlaylist(id) { return this.call('deletePlaylist', { id }); }
  scrobble(id) { return this.call('scrobble', { id, submission: true, time: Date.now() }); }
  startScan() { return this.call('startScan'); }
  async scanStatus() { const r = await this.call('getScanStatus'); return r.scanStatus || {}; }

  streamUrl(id) { return this.url('stream', { id, format: 'raw' }); }
  downloadUrl(id) { return this.url('download', { id }); }
  coverUrl(id, size = 300) { return this.url('getCoverArt', { id, size }); }
}

module.exports = { Subsonic, SubsonicError };
