// Envoi de fichiers sur le serveur par SFTP (PikaPods et la plupart des hébergeurs le proposent),
// avec compression Opus optionnelle grâce à ffmpeg.
'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

/* ---------------------------------- ffmpeg ---------------------------------- */
function ffmpegPath() {
  try {
    let p = require('ffmpeg-static');
    if (!p) return null;
    p = p.replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep); // dans l'appli construite
    return fs.existsSync(p) ? p : null;
  } catch { return null; }
}

// Convertit en Opus (.opus) en gardant les tags et la pochette quand c'est possible
function toOpus(input, output, bitrate = 128) {
  const bin = ffmpegPath();
  if (!bin) return Promise.reject(new Error('ffmpeg non disponible'));
  return new Promise((resolve, reject) => {
    const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', input,
      '-map', '0:a:0', '-map_metadata', '0', '-c:a', 'libopus', '-b:a', `${bitrate}k`, '-vbr', 'on', output];
    const p = spawn(bin, args, { windowsHide: true });
    let err = '';
    p.stderr.on('data', d => { err += d; });
    p.on('error', reject);
    p.on('close', code => (code === 0 ? resolve(output) : reject(new Error(err.trim().split('\n').pop() || `ffmpeg a échoué (${code})`))));
  });
}

/* ----------------------------------- SFTP ----------------------------------- */
function connect({ host, port, username, password }) {
  let ssh2;
  try { ssh2 = require('ssh2'); } catch { return Promise.reject(new Error('module ssh2 manquant (relance npm install)')); }
  return new Promise((resolve, reject) => {
    const conn = new ssh2.Client();
    conn.on('ready', () => conn.sftp((err, sftp) => (err ? reject(err) : resolve({ conn, sftp }))));
    conn.on('error', err => reject(new Error(err.level === 'client-authentication' ? 'identifiants SFTP refusés' : err.message)));
    conn.connect({ host, port: Number(port) || 22, username, password, readyTimeout: 20000 });
  });
}

const sftpCall = (sftp, fn, ...args) => new Promise((resolve, reject) => sftp[fn](...args, (err, res) => (err ? reject(err) : resolve(res))));

async function mkdirp(sftp, dir) {
  const parts = dir.split('/').filter(Boolean);
  let cur = dir.startsWith('/') ? '' : '.';
  for (const part of parts) {
    cur = `${cur}/${part}`;
    try { await sftpCall(sftp, 'stat', cur); } catch { await sftpCall(sftp, 'mkdir', cur).catch(() => {}); }
  }
}

const safeName = s => String(s || '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Inconnu';

async function testSftp(cfg) {
  const { conn, sftp } = await connect(cfg);
  try {
    await mkdirp(sftp, cfg.remoteDir || '/music');
    return true;
  } finally { conn.end(); }
}

/**
 * Envoie une liste de morceaux.
 * items : [{ id, path, title, artist, album, cover }]
 * opts  : { compress: false | 96 | 128, onProgress(done, total, item, status) }
 * Retour : [{ id, ok, remotePath?, error? }]
 */
async function uploadTracks(cfg, items, opts = {}) {
  const { conn, sftp } = await connect(cfg);
  const results = [];
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ednid-upload-'));
  try {
    const root = (cfg.remoteDir || '/music').replace(/\/+$/, '');
    let done = 0;
    for (const it of items) {
      opts.onProgress && opts.onProgress(done, items.length, it, 'envoi');
      try {
        let src = it.path;
        let ext = path.extname(src).toLowerCase();
        if (opts.compress && ext !== '.opus') {
          opts.onProgress && opts.onProgress(done, items.length, it, 'compression');
          src = await toOpus(it.path, path.join(tmpDir, `${done}.opus`), opts.compress);
          ext = '.opus';
        }
        const dir = `${root}/${safeName(it.artist)}/${safeName(it.album || 'Singles')}`;
        await mkdirp(sftp, dir);
        const remotePath = `${dir}/${safeName(`${it.artist} - ${it.title}`)}${ext}`;
        await sftpCall(sftp, 'fastPut', src, remotePath);
        // pochette du dossier : Navidrome l'utilise pour l'album (une seule fois par dossier)
        if (it.cover && fs.existsSync(it.cover)) {
          const coverPath = `${dir}/cover${path.extname(it.cover).toLowerCase() === '.png' ? '.png' : '.jpg'}`;
          const exists = await sftpCall(sftp, 'stat', coverPath).then(() => true, () => false);
          if (!exists) await sftpCall(sftp, 'fastPut', it.cover, coverPath).catch(() => {});
        }
        results.push({ id: it.id, ok: true, remotePath });
      } catch (err) {
        results.push({ id: it.id, ok: false, error: err.message });
      }
      done++;
      opts.onProgress && opts.onProgress(done, items.length, it, 'ok');
    }
  } finally {
    conn.end();
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
  return results;
}

async function deleteRemote(cfg, remotePaths) {
  const { conn, sftp } = await connect(cfg);
  try { for (const p of remotePaths) await sftpCall(sftp, 'unlink', p).catch(() => {}); } finally { conn.end(); }
}

module.exports = { uploadTracks, testSftp, deleteRemote, ffmpegPath, toOpus };
