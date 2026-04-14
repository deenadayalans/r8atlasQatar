/**
 * Single JSON file for browser-equivalent persistence of keys prefixed with `touch_`.
 * Replaces storing those keys in the browser's localStorage (see touch-localstorage-file-bridge.js).
 * Path: assets/touch-app-state.json (override with TOUCH_PROJECT_APP_STATE_FILE).
 */
'use strict';

const fs = require('fs');
const path = require('path');

const MAX_BODY_BYTES = 1024 * 1024;
const MAX_KEY_LEN = 220;
const MAX_VALUE_BYTES = 800 * 1024;

let touchFileAuth = null;
try {
  touchFileAuth = require('./touch-file-auth');
} catch (_) {
  touchFileAuth = null;
}

function stateFilePath() {
  if (process.env.TOUCH_PROJECT_APP_STATE_FILE) {
    return path.resolve(process.env.TOUCH_PROJECT_APP_STATE_FILE);
  }
  return path.join(__dirname, '..', 'assets', 'touch-app-state.json');
}

function addSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-XSS-Protection', '1; mode=block');
}

function json(res, status, obj) {
  addSecurityHeaders(res);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

function readStateFile() {
  const fp = stateFilePath();
  try {
    if (!fs.existsSync(fp)) return { version: 1, entries: {} };
    const o = JSON.parse(fs.readFileSync(fp, 'utf8'));
    if (!o || typeof o !== 'object') return { version: 1, entries: {} };
    const ent = o.entries && typeof o.entries === 'object' ? o.entries : {};
    return { version: 1, entries: ent };
  } catch (_) {
    return { version: 1, entries: {} };
  }
}

function atomicWriteJson(filePath, obj) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = filePath + '.tmp.' + process.pid + '.' + Date.now();
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function validTouchKey(k) {
  const s = String(k || '');
  if (s.length < 7 || s.length > MAX_KEY_LEN) return false;
  if (s.slice(0, 6) !== 'touch_') return false;
  return /^touch_[a-zA-Z0-9_.-]+$/.test(s);
}

function gateWrite(req, res) {
  if (!touchFileAuth || !touchFileAuth.isEnabled()) return true;
  if (touchFileAuth.isOptional()) return true;
  const user = touchFileAuth.getSessionUser(req);
  if (!user) {
    json(res, 401, { error: 'Unauthorized', authRequired: true, fileAuthMode: true });
    return false;
  }
  return true;
}

function readJsonBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let body = '';
    let rejected = false;
    req.on('data', (chunk) => {
      if (rejected) return;
      body += chunk;
      if (body.length > maxBytes) {
        rejected = true;
        reject(new Error('PAYLOAD_TOO_LARGE'));
      }
    });
    req.on('end', () => {
      if (rejected) return;
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (_) {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

async function handleGet(req, res) {
  if (req.method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  try {
    const doc = readStateFile();
    return json(res, 200, {
      ...doc,
      storage: 'project-files',
      file: 'assets/touch-app-state.json'
    });
  } catch (e) {
    console.error('[project] touch-app-state get:', e.message);
    return json(res, 500, { error: 'Read failed', detail: String(e.message || '').slice(0, 400) });
  }
}

async function handlePut(req, res) {
  if (req.method !== 'PUT') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  if (!gateWrite(req, res)) return;
  let body;
  try {
    body = await readJsonBody(req, MAX_BODY_BYTES);
  } catch (e) {
    if (e && e.message === 'PAYLOAD_TOO_LARGE') {
      return json(res, 413, { error: 'Payload too large' });
    }
    return json(res, 400, { error: 'Invalid JSON' });
  }
  const incoming = body && body.entries && typeof body.entries === 'object' ? body.entries : null;
  if (!incoming) {
    return json(res, 400, { error: 'Missing entries object' });
  }
  const nextEntries = {};
  for (const k of Object.keys(incoming)) {
    if (!validTouchKey(k)) {
      return json(res, 400, { error: 'Invalid key', key: String(k).slice(0, 120) });
    }
    const v = incoming[k];
    if (v === null || v === undefined) continue;
    const str = typeof v === 'string' ? v : JSON.stringify(v);
    if (Buffer.byteLength(str, 'utf8') > MAX_VALUE_BYTES) {
      return json(res, 400, { error: 'Value too large', key: k });
    }
    nextEntries[k] = str;
  }
  const out = { version: 1, entries: nextEntries };
  try {
    atomicWriteJson(stateFilePath(), out);
    return json(res, 200, { ok: true, storage: 'project-files', file: 'assets/touch-app-state.json' });
  } catch (e) {
    console.error('[project] touch-app-state put:', e.message);
    return json(res, 500, { error: 'Save failed', detail: String(e.message || '').slice(0, 400) });
  }
}

module.exports = { handleGet, handlePut, stateFilePath, readStateFile };
