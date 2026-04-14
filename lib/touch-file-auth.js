/**
 * Optional JSON-backed users when DATABASE_URL is unset (file-based stories).
 * Data file: assets/common/_users.json (override with TOUCH_FILE_USERS_PATH).
 *
 * Schema (see _users.sample.json):
 *   { "version": 1, "users": [{ "id", "email", "passwordHash", "displayName?", "storyIds"? }] }
 * - passwordHash: argon2 string (use scripts/hash-file-auth-password.js)
 * - storyIds: omit or null = access all stories; array = only those bundle ids
 *
 * TOUCH_FILE_AUTH_OPTIONAL=1 — anonymous clients keep full story API access; logged-in users see filtered lists.
 * Otherwise (default when this file exists): login required for story APIs.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const argon2 = require('argon2');

const SESSION_COOKIE = 'touch_sid';
const SESSION_DAYS = 14;
const MAX_AUTH_BODY_BYTES = 12000;

let cached = { mtimeMs: -1, data: null };
const sessions = new Map();

function usersFilePath() {
  return process.env.TOUCH_FILE_USERS_PATH
    ? path.resolve(process.env.TOUCH_FILE_USERS_PATH)
    : path.join(__dirname, '..', 'assets', 'common', '_users.json');
}

function loadUsersRaw() {
  const p = usersFilePath();
  if (!fs.existsSync(p)) {
    cached = { mtimeMs: -1, data: null };
    return null;
  }
  let st;
  try {
    st = fs.statSync(p);
  } catch (_) {
    return null;
  }
  if (cached.data && st.mtimeMs === cached.mtimeMs) return cached.data;
  try {
    const raw = fs.readFileSync(p, 'utf8');
    const data = JSON.parse(raw);
    cached = { mtimeMs: st.mtimeMs, data };
    return data;
  } catch (e) {
    console.warn('[file-auth] Could not read users file:', e.message);
    cached = { mtimeMs: st.mtimeMs, data: null };
    return null;
  }
}

function isEnabled() {
  const d = loadUsersRaw();
  return !!(d && Array.isArray(d.users));
}

function isOptional() {
  const v = String(process.env.TOUCH_FILE_AUTH_OPTIONAL || '').toLowerCase().trim();
  return v === '1' || v === 'true' || v === 'yes';
}

function parseCookies(req) {
  const h = req.headers.cookie;
  if (!h) return {};
  const out = {};
  h.split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i === -1) return;
    const k = part.slice(0, i).trim();
    const v = decodeURIComponent(part.slice(i + 1).trim());
    out[k] = v;
  });
  return out;
}

function pruneSessions() {
  const now = Date.now();
  for (const [t, s] of sessions) {
    if (!s || s.exp < now) sessions.delete(t);
  }
}
setInterval(pruneSessions, 60000);

function getUserByEmail(email) {
  const d = loadUsersRaw();
  if (!d || !Array.isArray(d.users)) return null;
  const e = String(email || '').trim().toLowerCase();
  return d.users.find((u) => String(u.email || '').trim().toLowerCase() === e) || null;
}

function getUserById(id) {
  const d = loadUsersRaw();
  if (!d || !Array.isArray(d.users)) return null;
  return d.users.find((u) => String(u.id) === String(id)) || null;
}

/** Public session shape (no password hash). */
function publicUserFromRecord(u) {
  if (!u) return null;
  const storyIds = u.storyIds;
  const normalized =
    storyIds == null
      ? null
      : Array.isArray(storyIds)
        ? storyIds.map((x) => String(x))
        : null;
  return {
    id: String(u.id),
    email: String(u.email || '').trim().toLowerCase(),
    displayName: u.displayName != null ? String(u.displayName) : null,
    storyIds: normalized
  };
}

function getSessionUser(req) {
  if (!isEnabled()) return null;
  pruneSessions();
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token || token.length > 200) return null;
  const s = sessions.get(token);
  if (!s || s.exp < Date.now()) return null;
  const u = getUserById(s.userId);
  return publicUserFromRecord(u);
}

function storyAccessAllowed(user, storyId) {
  const sid = String(storyId || '').trim();
  if (!user) return isOptional();
  if (user.storyIds == null) return true;
  return user.storyIds.includes(sid);
}

function filterStoryBundleList(list, user) {
  if (!user || user.storyIds == null) return list;
  const allow = new Set(user.storyIds);
  return list.filter((item) => item && allow.has(String(item.id)));
}

function canCreateOrWriteStory(user, safeStoryId) {
  if (!user) return isOptional();
  if (user.storyIds == null) return true;
  return user.storyIds.includes(String(safeStoryId));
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

function gateListRequest(req, res) {
  if (!isEnabled()) return { ok: true, user: null };
  const user = getSessionUser(req);
  if (isOptional()) return { ok: true, user };
  if (!user) {
    json(res, 401, { error: 'Unauthorized', authRequired: true, fileAuthMode: true });
    return { ok: false, user: null };
  }
  return { ok: true, user };
}

function gateStoryRequest(req, res, safeStoryId) {
  if (!isEnabled()) return { ok: true, user: null };
  const user = getSessionUser(req);
  if (isOptional()) {
    if (!user) return { ok: true, user: null };
    if (!storyAccessAllowed(user, safeStoryId)) {
      json(res, 403, { error: 'Forbidden', fileAuthMode: true });
      return { ok: false, user: null };
    }
    return { ok: true, user };
  }
  if (!user) {
    json(res, 401, { error: 'Unauthorized', authRequired: true, fileAuthMode: true });
    return { ok: false, user: null };
  }
  if (!storyAccessAllowed(user, safeStoryId)) {
    json(res, 403, { error: 'Forbidden', fileAuthMode: true });
    return { ok: false, user: null };
  }
  return { ok: true, user };
}

function setSessionCookie(res, token) {
  const maxAge = SESSION_DAYS * 86400;
  const parts = [`${SESSION_COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`];
  if (process.env.NODE_ENV === 'production') parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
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

async function handleAuthMe(req, res) {
  addSecurityHeaders(res);
  const user = getSessionUser(req);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(
    JSON.stringify({
      storiesUseDatabase: false,
      authAvailable: true,
      fileAuthMode: true,
      signupDisabled: true,
      authenticated: !!user,
      user: user
        ? {
            id: user.id,
            email: user.email,
            displayName: user.displayName,
            storyIds: user.storyIds
          }
        : null,
      role: user ? 'user' : null,
      auth: {
        totpConfigured: false,
        totpSetupRequired: false,
        totpRequiredDuringLogin: false,
        totpDigits: 6,
        totpStepSeconds: 30
      },
      entraSsoAvailable: false
    })
  );
}

async function handleAuthLogin(req, res) {
  addSecurityHeaders(res);
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'POST only' }));
  }
  let data;
  try {
    data = await readJsonBody(req, MAX_AUTH_BODY_BYTES);
  } catch (e) {
    if (e.message === 'PAYLOAD_TOO_LARGE') {
      res.writeHead(413, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Payload too large' }));
    }
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Invalid JSON' }));
  }
  const email = String(data.email || '').trim().toLowerCase();
  const password = String(data.password || '');
  if (!email || !password) {
    return json(res, 400, { error: 'Email and password required' });
  }
  const row = getUserByEmail(email);
  if (!row || !row.passwordHash) {
    return json(res, 401, { error: 'Invalid email or password' });
  }
  let ok = false;
  try {
    ok = await argon2.verify(String(row.passwordHash), password);
  } catch (_) {
    ok = false;
  }
  if (!ok) return json(res, 401, { error: 'Invalid email or password' });
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { userId: row.id, exp: Date.now() + SESSION_DAYS * 86400000 });
  setSessionCookie(res, token);
  const pub = publicUserFromRecord(row);
  return json(res, 200, {
    ok: true,
    user: { id: pub.id, email: pub.email, displayName: pub.displayName },
    totpSetupRequired: false,
    fileAuthMode: true
  });
}

function handleAuthLogout(req, res) {
  addSecurityHeaders(res);
  const token = parseCookies(req)[SESSION_COOKIE];
  if (token) sessions.delete(token);
  clearSessionCookie(res);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true }));
}

module.exports = {
  SESSION_COOKIE,
  isEnabled,
  isOptional,
  getSessionUser,
  filterStoryBundleList,
  canCreateOrWriteStory,
  gateListRequest,
  gateStoryRequest,
  readJsonBody,
  handleAuthMe,
  handleAuthLogin,
  handleAuthLogout
};
