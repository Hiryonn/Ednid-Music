// Cache des morceaux du serveur : un morceau écouté est gardé sur le PC pour les écoutes suivantes.
// Taille maximale réglable ; les morceaux les moins récemment écoutés partent en premier.
// Les morceaux « gardés hors ligne » (épinglés) ne sont jamais supprimés automatiquement.
'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

class AudioCache {
  constructor(dir, maxBytes) {
    this.dir = dir;
    this.maxBytes = maxBytes;
    this.indexFile = path.join(dir, 'index.json');
    this.downloads = new Map(); // songId -> Promise
    fs.mkdirSync(dir, { recursive: true });
    try { this.index = JSON.parse(fs.readFileSync(this.indexFile, 'utf8')); } catch { this.index = {}; }
    // nettoyage : entrées dont le fichier a disparu
    for (const [id, e] of Object.entries(this.index)) if (!fs.existsSync(path.join(dir, e.file))) delete this.index[id];
    this.saveTimer = null;
  }

  save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveNow(), 500);
  }
  saveNow() {
    clearTimeout(this.saveTimer);
    fs.writeFileSync(this.indexFile + '.tmp', JSON.stringify(this.index));
    fs.renameSync(this.indexFile + '.tmp', this.indexFile);
  }

  safeId(id) { return String(id).replace(/[^\w.-]/g, '_').slice(0, 120); }

  pathFor(id) {
    const e = this.index[id];
    if (!e) return null;
    e.lastUsed = Date.now();
    this.save();
    return path.join(this.dir, e.file);
  }

  has(id) { return !!this.index[id]; }
  isDownloading(id) { return this.downloads.has(id); }

  usage() {
    let bytes = 0;
    let pinnedBytes = 0;
    for (const e of Object.values(this.index)) { bytes += e.size; if (e.pinned) pinnedBytes += e.size; }
    return { bytes, pinnedBytes, count: Object.keys(this.index).length, maxBytes: this.maxBytes };
  }

  status() {
    const out = {};
    for (const [id, e] of Object.entries(this.index)) out[id] = e.pinned ? 'pinned' : 'cached';
    for (const id of this.downloads.keys()) if (!out[id]) out[id] = 'downloading';
    return out;
  }

  // Télécharge le fichier complet en tâche de fond (une seule fois par morceau)
  download(id, url, suffix, { pinned = false } = {}) {
    if (this.index[id]) {
      if (pinned && !this.index[id].pinned) { this.index[id].pinned = true; this.save(); }
      return Promise.resolve(path.join(this.dir, this.index[id].file));
    }
    if (this.downloads.has(id)) return this.downloads.get(id).then(p => { if (pinned && this.index[id]) { this.index[id].pinned = true; this.save(); } return p; });
    const file = `${this.safeId(id)}.${String(suffix || 'mp3').replace(/[^\w]/g, '').slice(0, 8) || 'mp3'}`;
    const tmp = path.join(this.dir, file + '.part');
    const job = (async () => {
      const res = await fetch(url, { signal: AbortSignal.timeout(10 * 60 * 1000) });
      if (!res.ok || !res.body) throw new Error(`téléchargement impossible (HTTP ${res.status})`);
      await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmp));
      const { size } = await fsp.stat(tmp);
      await fsp.rename(tmp, path.join(this.dir, file));
      this.index[id] = { file, size, lastUsed: Date.now(), pinned };
      this.save();
      await this.evict();
      return path.join(this.dir, file);
    })().finally(() => this.downloads.delete(id)).catch(async err => { await fsp.rm(tmp, { force: true }); throw err; });
    this.downloads.set(id, job);
    return job;
  }

  async evict() {
    let { bytes } = this.usage();
    if (bytes <= this.maxBytes) return 0;
    const victims = Object.entries(this.index).filter(([, e]) => !e.pinned).sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    let removed = 0;
    for (const [id, e] of victims) {
      if (bytes <= this.maxBytes) break;
      await fsp.rm(path.join(this.dir, e.file), { force: true });
      bytes -= e.size;
      delete this.index[id];
      removed++;
    }
    this.save();
    return removed;
  }

  setMax(bytes) { this.maxBytes = bytes; return this.evict(); }

  async unpin(ids) {
    for (const id of ids) if (this.index[id]) this.index[id].pinned = false;
    this.save();
    await this.evict();
  }

  async remove(ids) {
    for (const id of ids) {
      const e = this.index[id];
      if (!e) continue;
      await fsp.rm(path.join(this.dir, e.file), { force: true });
      delete this.index[id];
    }
    this.save();
  }

  async clear({ keepPinned = true } = {}) {
    await this.remove(Object.entries(this.index).filter(([, e]) => !(keepPinned && e.pinned)).map(([id]) => id));
  }
}

module.exports = { AudioCache };
