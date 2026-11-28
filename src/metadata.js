// Lecture des métadonnées sans dépendance externe :
//  - ID3v2.2 / 2.3 / 2.4 (MP3) : titre, artiste, album, pochette (APIC/PIC)
//  - MP4 / M4A / MOV : titre, artiste, album, pochette (covr), durée, piste vidéo
'use strict';
const fsp = require('fs').promises;
const path = require('path');

const AUDIO_EXT = ['.mp3', '.m4a', '.aac', '.wav', '.flac', '.ogg', '.opus'];
const VIDEO_EXT = ['.mp4', '.m4v', '.webm', '.mov'];
const SUPPORTED_EXT = [...AUDIO_EXT, ...VIDEO_EXT];

async function readRange(fh, pos, len) {
  const b = Buffer.alloc(len);
  const { bytesRead } = await fh.read(b, 0, len, pos);
  return b.subarray(0, bytesRead);
}

async function readMetadata(file) {
  const fh = await fsp.open(file, 'r');
  try {
    const head = await readRange(fh, 0, 12);
    if (head.length >= 10 && head.toString('latin1', 0, 3) === 'ID3') return await parseID3(fh, head);
    if (head.length >= 8 && head.toString('latin1', 4, 8) === 'ftyp') return await parseMP4(fh);
    return {};
  } finally {
    await fh.close();
  }
}

/* ---------------------------------- ID3 ---------------------------------- */
const syncsafe = (b, o) => ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);

function unsync(buf) {
  const out = Buffer.alloc(buf.length);
  let j = 0;
  for (let i = 0; i < buf.length; i++) {
    out[j++] = buf[i];
    if (buf[i] === 0xff && buf[i + 1] === 0x00) i++;
  }
  return out.subarray(0, j);
}

function utf16be(buf) {
  const b = Buffer.from(buf.subarray(0, buf.length - (buf.length % 2)));
  return b.swap16().toString('utf16le');
}

function decodeStr(buf, enc) {
  switch (enc) {
    case 0: return buf.toString('latin1');
    case 3: return buf.toString('utf8');
    case 2: return utf16be(buf);
    case 1:
      if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
      if (buf[0] === 0xfe && buf[1] === 0xff) return utf16be(buf.subarray(2));
      return buf.toString('utf16le');
    default: return buf.toString('latin1');
  }
}

function textFrame(data) {
  const s = decodeStr(data.subarray(1), data[0]);
  // v2.4 : plusieurs valeurs séparées par \0 (et les BOM répétés en UTF-16)
  return s.split('\0').map(x => x.replace(/^﻿/, '').trim()).filter(Boolean).join(', ');
}

function sniffMime(img) {
  if (img[0] === 0x89 && img[1] === 0x50) return 'image/png';
  if (img[0] === 0x52 && img[1] === 0x49) return 'image/webp';
  return 'image/jpeg';
}

function pictureFrame(data, v22) {
  const enc = data[0];
  let p = 1;
  let mime;
  if (v22) {
    mime = data.toString('latin1', 1, 4).toUpperCase() === 'PNG' ? 'image/png' : 'image/jpeg';
    p = 4;
  } else {
    const z = data.indexOf(0, p);
    if (z < 0) return null;
    mime = data.toString('latin1', p, z).toLowerCase();
    p = z + 1;
  }
  const type = data[p++];
  if (enc === 1 || enc === 2) {
    while (p + 1 < data.length && !(data[p] === 0 && data[p + 1] === 0)) p += 2;
    p += 2;
  } else {
    const z = data.indexOf(0, p);
    if (z < 0) return null;
    p = z + 1;
  }
  const img = data.subarray(p);
  if (img.length < 32) return null;
  if (!mime.startsWith('image/') || mime === 'image/jpg') mime = sniffMime(img);
  return { mime, type, data: Buffer.from(img) };
}

async function parseID3(fh, head) {
  const ver = head[3];
  const flags = head[5];
  const size = syncsafe(head, 6);
  let tag = await readRange(fh, 10, size);
  if ((flags & 0x80) && ver < 4) tag = unsync(tag);

  let pos = 0;
  if (flags & 0x40) pos = ver === 3 ? 4 + tag.readUInt32BE(0) : ver === 4 ? syncsafe(tag, 0) : 0;

  const out = {};
  const idLen = ver === 2 ? 3 : 4;
  const hdrLen = ver === 2 ? 6 : 10;

  while (pos + hdrLen <= tag.length) {
    const id = tag.toString('latin1', pos, pos + idLen);
    if (!/^[A-Z0-9]+$/.test(id)) break; // padding
    let fsize;
    if (ver === 2) fsize = tag.readUIntBE(pos + 3, 3);
    else if (ver === 4) fsize = syncsafe(tag, pos + 4);
    else fsize = tag.readUInt32BE(pos + 4);
    const fflags = ver === 2 ? 0 : tag.readUInt16BE(pos + 8);
    const start = pos + hdrLen;
    const end = start + fsize;
    if (fsize <= 0 || end > tag.length) break;
    pos = end;

    let data = tag.subarray(start, end);
    if (ver === 3 && (fflags & 0x00c0)) continue; // compressé / chiffré
    if (ver === 4) {
      if (fflags & 0x000c) continue;
      if (fflags & 0x0040) data = data.subarray(1);
      if (fflags & 0x0001) data = data.subarray(4);
      if (fflags & 0x0002) data = unsync(data);
    }

    try {
      switch (id) {
        case 'TIT2': case 'TT2': out.title = textFrame(data); break;
        case 'TPE1': case 'TP1': out.artist = textFrame(data); break;
        case 'TALB': case 'TAL': out.album = textFrame(data); break;
        case 'APIC': case 'PIC': {
          const pic = pictureFrame(data, id === 'PIC');
          // on garde la première image, sauf si une « couverture avant » (type 3) arrive ensuite
          if (pic && (!out.picture || (pic.type === 3 && out.picture.type !== 3))) out.picture = pic;
          break;
        }
      }
    } catch { /* cadre illisible : on ignore */ }
  }
  return out;
}

/* ---------------------------------- MP4 ---------------------------------- */
function eachBox(buf, cb) {
  let p = 0;
  while (p + 8 <= buf.length) {
    let s = buf.readUInt32BE(p);
    const t = buf.toString('latin1', p + 4, p + 8);
    let h = 8;
    if (s === 1) { s = Number(buf.readBigUInt64BE(p + 8)); h = 16; } else if (s === 0) s = buf.length - p;
    if (s < h || p + s > buf.length) break;
    cb(t, buf.subarray(p + h, p + s));
    p += s;
  }
}

async function parseMP4(fh) {
  const { size: fileSize } = await fh.stat();
  let pos = 0;
  let moov = null;
  while (pos + 8 <= fileSize) {
    const h = await readRange(fh, pos, 16);
    let size = h.readUInt32BE(0);
    const type = h.toString('latin1', 4, 8);
    let hdr = 8;
    if (size === 1) { size = Number(h.readBigUInt64BE(8)); hdr = 16; } else if (size === 0) size = fileSize - pos;
    if (size < hdr) break;
    if (type === 'moov') {
      if (size > 256 * 1024 * 1024) break;
      moov = await readRange(fh, pos + hdr, size - hdr);
      break;
    }
    pos += size;
  }
  if (!moov) return {};

  const out = {};
  eachBox(moov, (t, b) => {
    if (t === 'mvhd') {
      if (b[0] === 1) out.duration = Number(b.readBigUInt64BE(24)) / b.readUInt32BE(20);
      else out.duration = b.readUInt32BE(16) / b.readUInt32BE(12);
    } else if (t === 'trak') {
      eachBox(b, (t2, b2) => {
        if (t2 === 'mdia') eachBox(b2, (t3, b3) => {
          if (t3 === 'hdlr' && b3.toString('latin1', 8, 12) === 'vide') out.hasVideo = true;
        });
      });
    } else if (t === 'udta') {
      eachBox(b, (t2, b2) => {
        if (t2 !== 'meta') return;
        // « meta » est un FullBox (4 octets version/flags), sauf dans certains fichiers QuickTime
        const body = b2.toString('latin1', 4, 8) === 'hdlr' ? b2 : b2.subarray(4);
        eachBox(body, (t3, b3) => { if (t3 === 'ilst') parseIlst(b3, out); });
      });
    }
  });
  if (!Number.isFinite(out.duration)) delete out.duration;
  return out;
}

function parseIlst(buf, out) {
  eachBox(buf, (name, item) => {
    eachBox(item, (dt, d) => {
      if (dt !== 'data' || d.length < 8) return;
      const type = d.readUInt32BE(0) & 0xffffff;
      const val = d.subarray(8);
      switch (name) {
        case '©nam': out.title = val.toString('utf8').trim(); break;
        case '©ART': out.artist = val.toString('utf8').trim(); break;
        case 'aART': if (!out.artist) out.artist = val.toString('utf8').trim(); break;
        case '©alb': out.album = val.toString('utf8').trim(); break;
        case 'covr':
          if (!out.picture && val.length > 32) out.picture = { mime: type === 14 ? 'image/png' : sniffMime(val), type: 3, data: Buffer.from(val) };
          break;
      }
    });
  });
}

/* ------------------------- Repli : nom de fichier ------------------------- */
function fromFilename(file) {
  let base = path.basename(file, path.extname(file)).replace(/_/g, ' ').trim();
  base = base.replace(/^\d{1,3}[\s.\-_)]+/, ''); // « 01 - », « 03. »
  const m = base.split(/\s+[-–—]\s+/);
  if (m.length >= 2) return { artist: m[0].trim(), title: m.slice(1).join(' - ').trim() };
  return { title: base };
}

module.exports = { readMetadata, fromFilename, AUDIO_EXT, VIDEO_EXT, SUPPORTED_EXT };
