'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const { DATA_DIR } = require('./db');
const { ValidationError } = require('./security');
const C = require('./crypto');

const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const NAME_RE = /^(?:a_)?[a-f0-9]{32}\.(jpg|png|webp)$/;
const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024, files: 4, fields: 30, fieldSize: 10000 },
});
const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 5 },
});

// Verify real file type from magic bytes — never trust the client-supplied name or MIME.
function sniff(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 12 && buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'webp';
  return null;
}

/** Remove metadata (EXIF incl. GPS location, comments, text chunks) so photos can't leak personal data. */
function stripMetadata(buf, ext) {
  try {
    if (ext === 'jpg') {
      const out = [buf.subarray(0, 2)];
      let i = 2;
      while (i + 4 <= buf.length && buf[i] === 0xff) {
        const marker = buf[i + 1];
        if (marker === 0xda) { out.push(buf.subarray(i)); return Buffer.concat(out); } // start of scan: copy the rest
        const len = buf.readUInt16BE(i + 2);
        const seg = buf.subarray(i, i + 2 + len);
        const isAppN = marker >= 0xe1 && marker <= 0xef; // APP1..APP15 (EXIF, XMP, ...); keep APP0 (JFIF)
        if (!isAppN && marker !== 0xfe) out.push(seg); // drop comments too
        i += 2 + len;
      }
      return buf;
    }
    if (ext === 'png') {
      const out = [buf.subarray(0, 8)];
      let i = 8;
      while (i + 12 <= buf.length) {
        const len = buf.readUInt32BE(i);
        const type = buf.subarray(i + 4, i + 8).toString('latin1');
        const chunk = buf.subarray(i, i + 12 + len);
        if (!['tEXt', 'iTXt', 'zTXt', 'eXIf', 'tIME'].includes(type)) out.push(chunk);
        i += 12 + len;
        if (type === 'IEND') break;
      }
      return Buffer.concat(out);
    }
  } catch { /* fall through: keep the original bytes */ }
  return buf;
}

function writeEncrypted(buf, prefix = '') {
  const ext = sniff(buf);
  if (!ext) throw new ValidationError('Images must be JPG, PNG or WebP files');
  const name = `${prefix}${crypto.randomBytes(16).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, name), C.encFile(stripMetadata(buf, ext)), { flag: 'wx', mode: 0o600 });
  return name;
}

function saveImages(files = []) {
  return files.map(f => `/uploads/${writeEncrypted(f.buffer)}`);
}

function saveAvatar(file) {
  if (!file) throw new ValidationError('Choose an image to upload');
  return writeEncrypted(file.buffer, 'a_');
}

function removeFile(name) {
  if (name && NAME_RE.test(name)) fs.rm(path.join(UPLOAD_DIR, name), { force: true }, () => {});
}

/** Express handler: decrypt and stream an upload. Mounted behind authentication. */
function serveUpload(req, res) {
  const name = String(req.params.name || '');
  if (!NAME_RE.test(name)) return res.status(404).end();
  let buf;
  try { buf = C.decFile(fs.readFileSync(path.join(UPLOAD_DIR, name))); } catch { return res.status(404).end(); }
  res.set({
    'Content-Type': TYPES[name.split('.').pop()],
    'Cache-Control': 'private, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'",
    'Cross-Origin-Resource-Policy': 'same-origin',
  });
  res.end(buf);
}

/** Encrypt any upload left in plain form by earlier versions. */
function encryptExistingUploads() {
  let n = 0;
  for (const name of fs.readdirSync(UPLOAD_DIR)) {
    if (!NAME_RE.test(name)) continue;
    const p = path.join(UPLOAD_DIR, name);
    const buf = fs.readFileSync(p);
    if (C.isEncFile(buf)) continue;
    fs.writeFileSync(p, C.encFile(stripMetadata(buf, name.split('.').pop())), { mode: 0o600 });
    n++;
  }
  if (n) console.log(`[crypto] encrypted ${n} existing uploads`);
}

module.exports = { upload, avatarUpload, saveImages, saveAvatar, removeFile, serveUpload, encryptExistingUploads, UPLOAD_DIR };
