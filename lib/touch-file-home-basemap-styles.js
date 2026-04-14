/**
 * File-mode (no DATABASE_URL / ORACLE_*): persist Home → Basemap catalog per signed-in file-auth user.
 * One JSON document per user under assets/common/home-basemap-styles/ (override with TOUCH_FILE_HOME_BASEMAP_STYLES_DIR).
 * Requires lib/touch-file-auth.js enabled (_users.json).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const touchFileAuth = require('./touch-file-auth');
const {
  MAX_HOME_BASEMAP_STYLES_BODY_BYTES,
  validateHomeBasemapStylesV2Payload
} = require('./home-basemap-styles-payload');

function stylesDir() {
  return process.env.TOUCH_FILE_HOME_BASEMAP_STYLES_DIR
    ? path.resolve(process.env.TOUCH_FILE_HOME_BASEMAP_STYLES_DIR)
    : path.join(__dirname, '..', 'assets', 'common', 'home-basemap-styles');
}

/** Safe single-segment filename stem (no path traversal). */
function safeUserFileBase(userId) {
  const s = String(userId || '').trim();
  if (!s || s.length > 128 || !/^[a-zA-Z0-9._-]+$/.test(s)) return null;
  return s;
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

function atomicWriteJson(filePath, obj) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = filePath + '.tmp.' + process.pid + '.' + Date.now();
  fs.writeFileSync(tmp, JSON.stringify(obj), 'utf8');
  fs.renameSync(tmp, filePath);
}

async function handleGet(req, res) {
  addSecurityHeaders(res);
  if (req.method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  if (!touchFileAuth.isEnabled()) {
    return json(res, 503, {
      error: 'File auth is not configured.',
      code: 'home_basemap_styles_file_auth_disabled'
    });
  }
  const user = touchFileAuth.getSessionUser(req);
  if (!user) {
    return json(res, 401, { error: 'Unauthorized', authRequired: true, fileAuthMode: true });
  }
  const base = safeUserFileBase(user.id);
  if (!base) return json(res, 400, { error: 'Invalid user id' });
  const filePath = path.join(stylesDir(), base + '.json');
  try {
    if (!fs.existsSync(filePath)) {
      return json(res, 200, {
        document: null,
        storage: 'file',
        fileAuthMode: true
      });
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    const v = validateHomeBasemapStylesV2Payload(parsed);
    if (!v.ok) {
      return json(res, 200, {
        document: null,
        storage: 'file',
        fileAuthMode: true,
        warning: 'Stored basemap document was invalid; ignored.'
      });
    }
    return json(res, 200, {
      document: { version: 2, selectedId: v.value.selectedId, items: v.value.items },
      storage: 'file',
      fileAuthMode: true
    });
  } catch (e) {
    console.error('[file] home-basemap-styles get:', e.message);
    const detail = e && e.message ? String(e.message).slice(0, 400) : '';
    return json(res, 500, { error: 'Read failed', detail });
  }
}

async function handlePut(req, res) {
  addSecurityHeaders(res);
  if (req.method !== 'PUT') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  if (!touchFileAuth.isEnabled()) {
    return json(res, 503, {
      error: 'File auth is not configured.',
      code: 'home_basemap_styles_file_auth_disabled'
    });
  }
  const user = touchFileAuth.getSessionUser(req);
  if (!user) {
    return json(res, 401, { error: 'Unauthorized', authRequired: true, fileAuthMode: true });
  }
  const base = safeUserFileBase(user.id);
  if (!base) return json(res, 400, { error: 'Invalid user id' });
  let body;
  try {
    body = await touchFileAuth.readJsonBody(req, MAX_HOME_BASEMAP_STYLES_BODY_BYTES);
  } catch (e) {
    if (e.message === 'PAYLOAD_TOO_LARGE') return json(res, 413, { error: 'Payload too large' });
    return json(res, 400, { error: 'Invalid JSON' });
  }
  const rawDoc = body && typeof body.document === 'object' ? body.document : body;
  const v = validateHomeBasemapStylesV2Payload(rawDoc);
  if (!v.ok) return json(res, 400, { error: v.error });
  const out = { version: 2, selectedId: v.value.selectedId, items: v.value.items };
  const filePath = path.join(stylesDir(), base + '.json');
  try {
    atomicWriteJson(filePath, out);
    return json(res, 200, { ok: true, storage: 'file', fileAuthMode: true });
  } catch (e) {
    console.error('[file] home-basemap-styles put:', e.message);
    const detail = e && e.message ? String(e.message).slice(0, 400) : '';
    return json(res, 500, { error: 'Save failed', detail });
  }
}

module.exports = { handleGet, handlePut };
