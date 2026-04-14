/**
 * Relational DB (PostgreSQL or Oracle 23ai): users, sessions, broadcasts + scenes (and legacy-shaped /api/stories shims).
 * Enabled when DATABASE_URL is set or ORACLE_USER + ORACLE_PASSWORD + ORACLE_CONNECT_STRING are set (see lib/db-driver.js).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const vm = require('vm');
const argon2 = require('argon2');
const dbDriver = require('./db-driver');
const {
  MAX_HOME_BASEMAP_STYLES_BODY_BYTES,
  validateHomeBasemapStylesV2Payload
} = require('./home-basemap-styles-payload');
const { computeStoryCardThumbnailUrl } = require('./story-card-thumbnail');

function _entraSsoEnvConfigured() {
  try {
    const e = require('./touch-entra-config');
    return !!(e && typeof e.isConfigured === 'function' && e.isConfigured());
  } catch (_) {
    return false;
  }
}

const SESSION_COOKIE = 'touch_sid';
const SESSION_DAYS = 14;
const DEFAULT_SLOTS = 4;
const MAX_SLOTS = 24;
const MAX_STORY_SAVE_BODY_BYTES = 200000;
const MAX_SLOTS_BODY_BYTES = 50000;
const MAX_SLOT_ASSIGN_BODY_BYTES = 20000;
const MAX_HOME_BODY_BYTES = 10000;
const MAX_AUTH_BODY_BYTES = 12000;
const MAX_BROADCAST_META_BYTES = 12000;
const MAX_BROADCAST_BODY_BYTES = 500000;
const MAX_SCENE_PAYLOAD_BYTES = 4 * 1024 * 1024;
const MAX_QUICK_SLOTS_BODY_BYTES = 32000;
const MAX_BASEMAP_TEMPLATE_BODY_BYTES = 512000;
const MAX_BASEMAP_TEMPLATES_PER_USER = 100;
const TOTP_STEP_SECONDS = Math.max(15, Math.min(120, parseInt(process.env.TOTP_STEP_SECONDS || '30', 10) || 30));
const TOTP_DIGITS = Math.max(6, Math.min(8, parseInt(process.env.TOTP_DIGITS || '6', 10) || 6));
const TOTP_REQUIRED_DURING_LOGIN = String(process.env.TOTP_REQUIRED_LOGIN || 'false').toLowerCase() === 'true';
/** When true, POST /api/auth/register returns 403 and the account page hides Register. */
function isTouchSignupDisabled() {
  const v = process.env.TOUCH_DISABLE_SIGNUP;
  if (v == null || String(v).trim() === '') return false;
  const s = String(v).toLowerCase().trim();
  return s === '1' || s === 'true' || s === 'yes' || s === 'on';
}
const TOTP_SECRET_KEY = String(process.env.AUTH_TOTP_SECRET_KEY || process.env.TOTP_SECRET_KEY || '').trim();
const ADMIN_BOOTSTRAP_EMAIL = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
function _configuredMaxScenesPerStory() {
  try {
    const cfgPath = path.join(__dirname, '..', 'src', 'js', 'config.js');
    const cfgSrc = fs.readFileSync(cfgPath, 'utf8');
    const ctx = { window: {} };
    vm.runInNewContext(cfgSrc, ctx);
    const mapCfg = (ctx.window && ctx.window.TOUCH_CONFIG && ctx.window.TOUCH_CONFIG.map) || {};
    return Math.max(2, Math.min(12, parseInt(mapCfg.maxScenesPerStory, 10) || 12));
  } catch (_) {
    return 12;
  }
}
const MAX_SCENES_PER_STORY = _configuredMaxScenesPerStory();

function _getAllowedRegistrationEmailDomains() {
  try {
    const cfgPath = path.join(__dirname, '..', 'src', 'js', 'config.js');
    const cfgSrc = fs.readFileSync(cfgPath, 'utf8');
    const ctx = { window: {} };
    vm.runInNewContext(cfgSrc, ctx);
    const auth = (ctx.window && ctx.window.TOUCH_CONFIG && ctx.window.TOUCH_CONFIG.auth) || {};
    const raw = auth.allowedRegistrationEmailDomains;
    if (!Array.isArray(raw)) return [];
    return raw.map((d) => String(d || '').trim().toLowerCase().replace(/^@/, '')).filter(Boolean);
  } catch (_) {
    return [];
  }
}

function _emailDomainAllowedForRegistration(email, domains) {
  if (!domains.length) return true;
  const lower = String(email || '').trim().toLowerCase();
  const at = lower.lastIndexOf('@');
  if (at < 1) return false;
  const host = lower.slice(at + 1);
  return domains.some((d) => host === d);
}

/** Story and scene display names (trimmed); enforced on create/rename APIs. */
const MAX_TOUCH_DISPLAY_NAME_LEN = 200;

/** Non-empty trimmed string, max length. Used for story/scene create and renames. */
function validatedDisplayName(raw) {
  const name = String(raw == null ? '' : raw).trim();
  if (!name) return { ok: false, error: 'Name is required' };
  if (name.length > MAX_TOUCH_DISPLAY_NAME_LEN) {
    return { ok: false, error: 'Name is too long (max ' + String(MAX_TOUCH_DISPLAY_NAME_LEN) + ' characters)' };
  }
  return { ok: true, name };
}

function maxScenesAllowedForDbUser(user) {
  const n = user && user.max_scenes_per_story != null ? parseInt(user.max_scenes_per_story, 10) : NaN;
  if (Number.isFinite(n)) return Math.max(2, Math.min(12, n));
  return MAX_SCENES_PER_STORY;
}

function isEnabled() {
  return dbDriver.isEnabled();
}

function getPool() {
  return dbDriver.getPool();
}

async function init() {
  if (!isEnabled()) return;
  await dbDriver.applySchema();
  const p = getPool();
  if (!p) return;
  await p.query('DELETE FROM sessions WHERE expires_at < CURRENT_TIMESTAMP');
  if (ADMIN_BOOTSTRAP_EMAIL) {
    try {
      await p.query('UPDATE users SET role = $2 WHERE lower(email) = $1', [ADMIN_BOOTSTRAP_EMAIL, 'admin']);
      console.log('[auth] Admin bootstrap check complete for:', ADMIN_BOOTSTRAP_EMAIL);
    } catch (e) {
      console.warn('[auth] Admin bootstrap failed:', e.message);
    }
  }
  console.log(dbDriver.isOracle() ? '[db] Oracle connected and schema checked.' : '[db] PostgreSQL connected and schema checked.');
}

function addSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-XSS-Protection', '1; mode=block');
}

function parseCookies(req) {
  const h = req.headers.cookie;
  if (!h) return {};
  const out = {};
  h.split(';').forEach(part => {
    const i = part.indexOf('=');
    if (i === -1) return;
    const k = part.slice(0, i).trim();
    const v = decodeURIComponent(part.slice(i + 1).trim());
    out[k] = v;
  });
  return out;
}

function readJsonBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let body = '';
    let rejected = false;
    req.on('data', chunk => {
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
      } catch (e) {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function _decodeJwtPayload(jwt) {
  try {
    const parts = String(jwt || '').split('.');
    if (parts.length < 2) return null;
    const b = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b.length % 4 === 2 ? '==' : b.length % 4 === 3 ? '=' : '';
    const json = Buffer.from(b + pad, 'base64').toString('utf8');
    return JSON.parse(json);
  } catch (_) {
    return null;
  }
}

async function getSessionUser(req) {
  const p = getPool();
  if (!p) return null;
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token || token.length > 200) return null;
  const r = await p.query(
    `SELECT u.id, u.email, u.display_name, COALESCE(u.role, 'user') AS role,
            COALESCE(u.auth_provider, 'password') AS auth_provider,
            u.entra_oid,
            COALESCE(u.totp_enabled, false) AS totp_enabled,
            COALESCE(u.totp_setup_done, false) AS totp_setup_done,
            COALESCE(u.max_scenes_per_story, 12) AS max_scenes_per_story
     FROM users u
     INNER JOIN sessions s ON s.user_id = u.id
     WHERE s.token = $1 AND s.expires_at > now()`,
    [token]
  );
  return r.rows[0] || null;
}

function setSessionCookie(res, token) {
  const maxAge = SESSION_DAYS * 86400;
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`
  ];
  if (process.env.NODE_ENV === 'production') parts.push('Secure');
  const v = parts.join('; ');
  if (typeof res.appendHeader === 'function') res.appendHeader('Set-Cookie', v);
  else res.setHeader('Set-Cookie', v);
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

async function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const exp = new Date(Date.now() + SESSION_DAYS * 86400000);
  const sid = crypto.randomUUID();
  await getPool().query(
    'INSERT INTO sessions (id, token, user_id, expires_at) VALUES ($1, $2, $3, $4)',
    // Bind Date for Oracle; ISO strings are not reliably parsed as timestamps (ORA-01843).
    [sid, token, userId, exp]
  );
  return token;
}

function json(res, status, obj) {
  addSecurityHeaders(res);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

/** Safe subset of driver errors for JSON responses (operators / self-serve debugging). */
function safeDbErrorDetail(e) {
  const d = {};
  if (e && typeof e.code === 'string' && e.code.length > 0 && e.code.length <= 24) d.code = e.code;
  const msg = e && e.message ? String(e.message) : '';
  if (msg) d.detail = msg.length > 400 ? msg.slice(0, 400) + '…' : msg;
  return d;
}

function requireUser(res, user) {
  if (!user) {
    json(res, 401, { error: 'Unauthorized', authRequired: true });
    return false;
  }
  const isEntra = user && user.auth_provider === 'entra';
  const setupDone = !!(user && (isEntra || (user.totp_enabled && user.totp_setup_done)));
  if (!setupDone) {
    json(res, 401, {
      error: 'TOTP setup required',
      authRequired: true,
      totpSetupRequired: true
    });
    return false;
  }
  return true;
}

function requireSessionUser(res, user) {
  if (!user) {
    json(res, 401, { error: 'Unauthorized', authRequired: true });
    return false;
  }
  return true;
}

function requireAdmin(res, user) {
  if (!requireUser(res, user)) return false;
  if (!user || String(user.role || 'user') !== 'admin') {
    json(res, 403, { error: 'Forbidden' });
    return false;
  }
  return true;
}

function _hasTotpCryptoKey() {
  return TOTP_SECRET_KEY.length >= 32;
}

function _base32Decode(input) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = String(input || '').toUpperCase().replace(/=+$/g, '').replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (let i = 0; i < clean.length; i++) {
    const idx = alphabet.indexOf(clean[i]);
    if (idx < 0) continue;
    bits += idx.toString(2).padStart(5, '0');
  }
  const out = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    out.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(out);
}

function _base32Encode(buf) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || []);
  let bits = '';
  for (let i = 0; i < b.length; i++) bits += b[i].toString(2).padStart(8, '0');
  let out = '';
  for (let i = 0; i < bits.length; i += 5) {
    const chunk = bits.slice(i, i + 5).padEnd(5, '0');
    out += alphabet[parseInt(chunk, 2)];
  }
  return out;
}

function _encryptTotpSecret(secretPlain) {
  if (!_hasTotpCryptoKey()) throw new Error('AUTH_TOTP_SECRET_KEY is required');
  const key = crypto.createHash('sha256').update(TOTP_SECRET_KEY).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(secretPlain || ''), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

function _decryptTotpSecret(secretEnc) {
  if (!_hasTotpCryptoKey()) throw new Error('AUTH_TOTP_SECRET_KEY is required');
  const raw = String(secretEnc || '');
  const parts = raw.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('Invalid encrypted secret format');
  const key = crypto.createHash('sha256').update(TOTP_SECRET_KEY).digest();
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const enc = Buffer.from(parts[3], 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
}

function _totpCodeForCounter(secretBuf, counter) {
  const ctr = Buffer.alloc(8);
  ctr.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  ctr.writeUInt32BE(counter >>> 0, 4);
  const h = crypto.createHmac('sha1', secretBuf).update(ctr).digest();
  const off = h[h.length - 1] & 0x0f;
  const bin =
    ((h[off] & 0x7f) << 24) |
    ((h[off + 1] & 0xff) << 16) |
    ((h[off + 2] & 0xff) << 8) |
    (h[off + 3] & 0xff);
  const mod = 10 ** TOTP_DIGITS;
  return String(bin % mod).padStart(TOTP_DIGITS, '0');
}

function _verifyTotp(secretBase32, codeInput, nowMs) {
  const code = String(codeInput || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(code)) return false;
  const sec = _base32Decode(secretBase32);
  if (!sec || !sec.length) return false;
  const now = Number(nowMs) || Date.now();
  const ctr = Math.floor(now / 1000 / TOTP_STEP_SECONDS);
  for (let skew = -1; skew <= 1; skew++) {
    if (_totpCodeForCounter(sec, ctr + skew) === code) return true;
  }
  return false;
}

function _newRecoveryCode() {
  const raw = crypto.randomBytes(5).toString('hex').toUpperCase();
  return raw.slice(0, 5) + '-' + raw.slice(5);
}

async function _ensurePendingTotpEnrollment(userId, email) {
  const r = await getPool().query('SELECT totp_secret_enc FROM users WHERE id = $1', [userId]);
  const row = r.rows[0] || {};
  let secret = '';
  if (row.totp_secret_enc) {
    try {
      secret = _decryptTotpSecret(row.totp_secret_enc);
    } catch (_) {
      secret = '';
    }
  }
  if (!secret) {
    secret = _base32Encode(crypto.randomBytes(20));
    await getPool().query(
      'UPDATE users SET totp_secret_enc = $2, updated_at = now() WHERE id = $1',
      [userId, _encryptTotpSecret(secret)]
    );
  }
  const issuer = encodeURIComponent('TOUCH');
  const account = encodeURIComponent(String(email || 'user'));
  const otpauthUri = `otpauth://totp/${issuer}:${account}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_STEP_SECONDS}`;
  const qrCodeUrl = 'https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=' + encodeURIComponent(otpauthUri);
  return { secret, otpauthUri, qrCodeUrl };
}

// ── Auth API ───────────────────────────────────────────────────────────────

async function handleAuthMe(req, res) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  let authSettings = {
    totpConfigured: false,
    totpSetupRequired: false,
    totpRequiredDuringLogin: TOTP_REQUIRED_DURING_LOGIN,
    totpDigits: TOTP_DIGITS,
    totpStepSeconds: TOTP_STEP_SECONDS
  };
  const isEntra = user && user.auth_provider === 'entra';
  const setupDoneForSessionUser = !!(user && (isEntra || (user.totp_enabled && user.totp_setup_done)));
  if (user && user.id) {
    try {
      const r = await getPool().query(
        'SELECT totp_enabled, totp_setup_done FROM users WHERE id = $1',
        [user.id]
      );
      const row = r.rows[0];
      const setupDone = !!(row && row.totp_setup_done && row.totp_enabled);
      authSettings = {
        totpConfigured: !!(row && row.totp_enabled),
        totpSetupRequired: !setupDoneForSessionUser,
        totpRequiredDuringLogin: TOTP_REQUIRED_DURING_LOGIN,
        totpDigits: TOTP_DIGITS,
        totpStepSeconds: TOTP_STEP_SECONDS
      };
    } catch (_) {}
  }
  let basemapTemplateIds = [];
  if (user && user.id && setupDoneForSessionUser) {
    try {
      const t = await getPool().query(
        'SELECT id FROM user_basemap_templates WHERE user_id = $1 ORDER BY updated_at DESC',
        [user.id]
      );
      basemapTemplateIds = t.rows.map((r) => String(r.id));
    } catch (_) {
      basemapTemplateIds = [];
    }
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    storiesUseDatabase: true,
    authAvailable: true,
    signupDisabled: isTouchSignupDisabled(),
    entraSsoAvailable: !!(isEnabled() && _entraSsoEnvConfigured()),
    authenticated: !!(user && setupDoneForSessionUser),
    user: (user && setupDoneForSessionUser)
      ? {
          id: user.id,
          email: user.email,
          displayName: user.display_name || null,
          maxScenesPerStory: maxScenesAllowedForDbUser(user),
          authProvider: user.auth_provider || 'password',
          basemapTemplateIds
        }
      : null,
    role: (user && setupDoneForSessionUser) ? String(user.role || 'user') : null,
    auth: authSettings
  }));
}

/**
 * Completes Entra OIDC sign-in: upserts user by entra_oid / email, issues session cookie, redirects to app.
 * PostgreSQL only (see schema.sql: auth_provider, entra_oid).
 */
async function completeEntraSignInFromIdToken(res, idToken) {
  addSecurityHeaders(res);
  if (!isEnabled()) {
    json(res, 503, { error: 'Database auth is not enabled' });
    return;
  }
  if (dbDriver.isOracle()) {
    json(res, 501, {
      error:
        'Entra SSO is not enabled for Oracle in this build. Use PostgreSQL (DATABASE_URL) or sign in with email and password.'
    });
    return;
  }
  const payload = _decodeJwtPayload(idToken);
  if (!payload) {
    json(res, 400, { error: 'Invalid id_token' });
    return;
  }
  const entraOid = String(payload.oid || payload.sub || '').trim();
  let email = String(payload.email || '').trim().toLowerCase();
  if (!email && payload.preferred_username && String(payload.preferred_username).includes('@')) {
    email = String(payload.preferred_username).trim().toLowerCase();
  }
  const displayName = payload.name != null ? String(payload.name).trim().slice(0, 120) : null;
  if (!entraOid || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    json(res, 400, { error: 'Sign-in token did not include a valid email and directory id.' });
    return;
  }
  const allowDomains = _getAllowedRegistrationEmailDomains();
  if (allowDomains.length && !_emailDomainAllowedForRegistration(email, allowDomains)) {
    json(res, 403, { error: 'Sign-in is restricted to approved organization email domains.' });
    return;
  }
  const p = getPool();
  let userId;
  try {
    const byOid = await p.query(
      `SELECT id, COALESCE(auth_provider, 'password') AS auth_provider, entra_oid FROM users WHERE entra_oid = $1`,
      [entraOid]
    );
    if (byOid.rows[0]) {
      userId = byOid.rows[0].id;
      await p.query(
        `UPDATE users SET auth_provider = 'entra', entra_oid = $1,
           display_name = COALESCE($2::text, display_name), updated_at = now()
         WHERE id = $3`,
        [entraOid, displayName, userId]
      );
    } else {
      const byEmail = await p.query(
        `SELECT id, COALESCE(auth_provider, 'password') AS auth_provider, entra_oid FROM users WHERE lower(email) = $1`,
        [email]
      );
      const er = byEmail.rows[0];
      if (er && er.auth_provider === 'password' && !er.entra_oid) {
        json(res, 409, {
          error:
            'This email already has a password account. Sign in with your password, or contact an administrator.'
        });
        return;
      }
      if (er) {
        userId = er.id;
        await p.query(
          `UPDATE users SET auth_provider = 'entra', entra_oid = $1,
             display_name = COALESCE($2::text, display_name), updated_at = now()
           WHERE id = $3`,
          [entraOid, displayName, userId]
        );
      } else {
        const uid = crypto.randomUUID();
        const dummyHash = await argon2.hash(crypto.randomBytes(48), { type: argon2.argon2id });
        await p.query(
          `INSERT INTO users (id, email, password_hash, display_name, auth_provider, entra_oid, totp_enabled, totp_setup_done, role)
           VALUES ($1, $2, $3, $4, 'entra', $5, false, false, 'user')`,
          [uid, email, dummyHash, displayName, entraOid]
        );
        userId = uid;
      }
    }
    const token = await createSession(userId);
    setSessionCookie(res, token);
    res.writeHead(302, { Location: '/pages/home.html' });
    res.end();
  } catch (e) {
    if (dbDriver.isUniqueViolation(e)) {
      json(res, 409, { error: 'Account could not be created (duplicate). Try again or contact support.' });
      return;
    }
    console.error('[auth] entra sign-in:', e.message);
    json(res, 500, { error: 'Sign-in failed' });
  }
}

/** POST|PUT /api/user/max-scenes-per-story  body: { maxScenesPerStory: 2..12 } — Postgres mode; per-user scene cap + toolbar slots. */
async function handleUserMaxScenesPost(req, res) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'POST' && req.method !== 'PUT') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  let body;
  try {
    body = await readJsonBody(req, MAX_AUTH_BODY_BYTES);
  } catch (e) {
    if (e.message === 'PAYLOAD_TOO_LARGE') return json(res, 413, { error: 'Payload too large' });
    return json(res, 400, { error: 'Invalid JSON' });
  }
  const raw = body.maxScenesPerStory != null ? body.maxScenesPerStory : body.value;
  const n = parseInt(String(raw), 10);
  if (!Number.isFinite(n)) return json(res, 400, { error: 'Invalid maxScenesPerStory' });
  const clamped = Math.max(2, Math.min(12, n));
  try {
    await getPool().query(
      'UPDATE users SET max_scenes_per_story = $1, updated_at = now() WHERE id = $2',
      [clamped, user.id]
    );
  } catch (e) {
    console.error('[user] max-scenes-per-story:', e.message);
    return json(res, 500, { error: 'Save failed' });
  }
  return json(res, 200, { ok: true, maxScenesPerStory: clamped });
}

function safeBasemapTemplateUuid(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s)) return null;
  return s.toLowerCase();
}

function basemapTemplateRowToClient(row, currentUserId) {
  if (!row) return null;
  const inc = row.include;
  const dat = row.data;
  const ownerId = row.user_id != null ? String(row.user_id) : '';
  const curr = currentUserId != null ? String(currentUserId) : '';
  const isMine = !!(ownerId && curr && ownerId === curr);
  let ownerLabel = 'User';
  const dn = String(row.owner_display_name || '').trim();
  if (dn) ownerLabel = dn.slice(0, 80);
  else {
    const em = String(row.owner_email || '').trim();
    if (em) {
      const at = em.indexOf('@');
      ownerLabel = (at > 0 ? em.slice(0, at) : em).slice(0, 80) || 'User';
    }
  }
  return {
    schemaVersion: row.schema_version,
    id: String(row.id),
    name: row.name,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : undefined,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : undefined,
    include: inc && typeof inc === 'object' ? inc : {},
    data: dat && typeof dat === 'object' ? dat : {},
    isShared: !!row.is_shared,
    isMine,
    ownerLabel
  };
}

/** GET /api/user/basemap-templates — own templates + other users' templates marked is_shared. */
async function handleUserBasemapTemplatesList(req, res) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  try {
    const r = await getPool().query(
      `SELECT t.id, t.user_id, t.name, t.schema_version, t.include, t.data, t.is_shared, t.created_at, t.updated_at,
              u.display_name AS owner_display_name, u.email AS owner_email
       FROM user_basemap_templates t
       INNER JOIN users u ON u.id = t.user_id
       WHERE t.user_id = $1::uuid OR t.is_shared = true
       ORDER BY t.updated_at DESC
       LIMIT 500`,
      [user.id]
    );
    const templates = r.rows.map((row) => basemapTemplateRowToClient(row, user.id)).filter(Boolean);
    return json(res, 200, { templates });
  } catch (e) {
    console.error('[user] basemap-templates list:', e.message);
    return json(res, 500, { error: 'List failed' });
  }
}

/** POST /api/user/basemap-templates  body: { name, schemaVersion?, include, data, isShared? } */
async function handleUserBasemapTemplatesCreate(req, res) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  let body;
  try {
    body = await readJsonBody(req, MAX_BASEMAP_TEMPLATE_BODY_BYTES);
  } catch (e) {
    if (e.message === 'PAYLOAD_TOO_LARGE') return json(res, 413, { error: 'Payload too large' });
    return json(res, 400, { error: 'Invalid JSON' });
  }
  const nameCheck = validatedDisplayName(body.name);
  if (!nameCheck.ok) return json(res, 400, { error: nameCheck.error });
  const sv = parseInt(String(body.schemaVersion != null ? body.schemaVersion : 1), 10);
  if (!Number.isFinite(sv) || sv !== 1) return json(res, 400, { error: 'Unsupported schemaVersion' });
  const include = body.include;
  const data = body.data;
  if (!include || typeof include !== 'object' || Array.isArray(include)) {
    return json(res, 400, { error: 'include must be an object' });
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return json(res, 400, { error: 'data must be an object' });
  }
  const isShared = body.isShared === true;
  try {
    const cnt = await getPool().query(
      'SELECT COUNT(*) AS c FROM user_basemap_templates WHERE user_id = $1',
      [user.id]
    );
    const n = cnt.rows[0] && cnt.rows[0].c != null ? parseInt(cnt.rows[0].c, 10) : 0;
    if (Number.isFinite(n) && n >= MAX_BASEMAP_TEMPLATES_PER_USER) {
      return json(res, 400, { error: 'Template limit reached (max ' + String(MAX_BASEMAP_TEMPLATES_PER_USER) + ')' });
    }
    const tplId = crypto.randomUUID();
    await getPool().query(
      `INSERT INTO user_basemap_templates (id, user_id, name, schema_version, include, data, is_shared)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)`,
      [tplId, user.id, nameCheck.name, sv, JSON.stringify(include), JSON.stringify(data), isShared]
    );
    const sel = await getPool().query(
      `SELECT t.id, t.user_id, t.name, t.schema_version, t.include, t.data, t.is_shared, t.created_at, t.updated_at,
              u.display_name AS owner_display_name, u.email AS owner_email
       FROM user_basemap_templates t
       INNER JOIN users u ON u.id = t.user_id
       WHERE t.id = $1`,
      [tplId]
    );
    const tpl = basemapTemplateRowToClient({
      ...sel.rows[0],
      owner_display_name: user.display_name,
      owner_email: user.email
    }, user.id);
    return json(res, 201, { template: tpl });
  } catch (e) {
    console.error('[user] basemap-templates create:', e.message);
    return json(res, 500, { error: 'Save failed' });
  }
}

/** PUT|PATCH|DELETE /api/user/basemap-templates/:id */
async function handleUserBasemapTemplatesOne(req, res, idRaw) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  const id = safeBasemapTemplateUuid(idRaw);
  if (!id) return json(res, 400, { error: 'Invalid template id' });
  if (req.method === 'DELETE') {
    try {
      const del = await getPool().query(
        'DELETE FROM user_basemap_templates WHERE user_id = $1 AND id = $2::uuid',
        [user.id, id]
      );
      if (del.rowCount) return json(res, 200, { ok: true });
      const exists = await getPool().query('SELECT 1 FROM user_basemap_templates WHERE id = $1::uuid', [id]);
      if (exists.rowCount) return json(res, 403, { error: 'You can only delete templates you created' });
      return json(res, 404, { error: 'Not found' });
    } catch (e) {
      console.error('[user] basemap-templates delete:', e.message);
      return json(res, 500, { error: 'Delete failed' });
    }
  }
  if (req.method !== 'PUT' && req.method !== 'PATCH') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  let body;
  try {
    body = await readJsonBody(req, MAX_BASEMAP_TEMPLATE_BODY_BYTES);
  } catch (e) {
    if (e.message === 'PAYLOAD_TOO_LARGE') return json(res, 413, { error: 'Payload too large' });
    return json(res, 400, { error: 'Invalid JSON' });
  }
  const nameCheck = validatedDisplayName(body.name);
  if (!nameCheck.ok) return json(res, 400, { error: nameCheck.error });
  const sv = parseInt(String(body.schemaVersion != null ? body.schemaVersion : 1), 10);
  if (!Number.isFinite(sv) || sv !== 1) return json(res, 400, { error: 'Unsupported schemaVersion' });
  const include = body.include;
  const data = body.data;
  if (!include || typeof include !== 'object' || Array.isArray(include)) {
    return json(res, 400, { error: 'include must be an object' });
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return json(res, 400, { error: 'data must be an object' });
  }
  const isShared = body.isShared === true;
  try {
    const upd = await getPool().query(
      `UPDATE user_basemap_templates
       SET name = $3, schema_version = $4, include = $5::jsonb, data = $6::jsonb, is_shared = $7, updated_at = now()
       WHERE user_id = $1 AND id = $2::uuid`,
      [user.id, id, nameCheck.name, sv, JSON.stringify(include), JSON.stringify(data), isShared]
    );
    if (!upd.rowCount) {
      const exists = await getPool().query('SELECT 1 FROM user_basemap_templates WHERE id = $1::uuid', [id]);
      if (exists.rowCount) return json(res, 403, { error: 'You can only edit templates you created' });
      return json(res, 404, { error: 'Not found' });
    }
    const sel = await getPool().query(
      `SELECT t.id, t.user_id, t.name, t.schema_version, t.include, t.data, t.is_shared, t.created_at, t.updated_at,
              u.display_name AS owner_display_name, u.email AS owner_email
       FROM user_basemap_templates t
       INNER JOIN users u ON u.id = t.user_id
       WHERE t.user_id = $1 AND t.id = $2`,
      [user.id, id]
    );
    const rowOut = { ...sel.rows[0], owner_display_name: user.display_name, owner_email: user.email };
    return json(res, 200, { template: basemapTemplateRowToClient(rowOut, user.id) });
  } catch (e) {
    console.error('[user] basemap-templates update:', e.message);
    return json(res, 500, { error: 'Update failed' });
  }
}

function _coerceLegacyHomeBasemapDoc(blob) {
  if (!blob) return null;
  let o = blob;
  if (typeof o === 'string') {
    try {
      o = JSON.parse(o);
    } catch (_) {
      return null;
    }
  }
  if (!o || typeof o !== 'object' || Array.isArray(o) || o.version !== 2 || !Array.isArray(o.items)) return null;
  return o;
}

function _homeBasemapRowUpdatedMs(row) {
  const v = row && row.updated_at != null ? row.updated_at : row && row.UPDATED_AT;
  if (v == null) return Date.now();
  if (v instanceof Date) return v.getTime();
  const n = Date.parse(String(v));
  return Number.isFinite(n) ? n : Date.now();
}

function _homeBasemapRowHidden(row) {
  const h = row && row.hidden != null ? row.hidden : row && row.HIDDEN;
  return h === true || h === 1 || h === '1';
}

/** One-time: users.home_basemap_styles JSON → user_home_basemap_styles rows. */
async function _migrateLegacyHomeBasemapJsonToRows(userId, legacyDoc) {
  const doc = _coerceLegacyHomeBasemapDoc(legacyDoc);
  if (!doc || !doc.items.length) return;
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM user_home_basemap_styles WHERE user_id = $1', [userId]);
    for (let i = 0; i < doc.items.length; i++) {
      const it = doc.items[i];
      const id = String(it.id || '').slice(0, 128);
      if (!id) continue;
      const name = String(it.name != null ? it.name : 'Basemap').slice(0, 120);
      const url = String(it.url || '').trim().slice(0, 4000);
      const hidden = !!it.hidden;
      const hiddenBind = dbDriver.isOracle() ? (hidden ? 1 : 0) : hidden;
      const modified = typeof it.modified === 'number' && Number.isFinite(it.modified) ? it.modified : Date.now();
      // eslint-disable-next-line no-await-in-loop
      await client.query(
        `INSERT INTO user_home_basemap_styles (user_id, id, name, url, hidden, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [userId, id, name, url, hiddenBind, new Date(modified)]
      );
    }
    const selRaw = doc.selectedId != null ? String(doc.selectedId).trim() : '';
    const sel = selRaw && doc.items.some((x) => x && String(x.id) === selRaw)
      ? selRaw.slice(0, 128)
      : String(doc.items[0].id || '').slice(0, 128);
    await client.query(
      'UPDATE users SET home_basemap_selected_id = $2, home_basemap_styles = NULL, updated_at = now() WHERE id = $1',
      [userId, sel || null]
    );
    await client.query('COMMIT');
  } catch (e) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {}
    throw e;
  } finally {
    client.release();
  }
}

/**
 * Older deployments may have skipped part of schema.sql; ensure table + user columns exist (PostgreSQL only).
 */
async function ensureUserHomeBasemapStylesSchemaPg() {
  if (!isEnabled() || dbDriver.isOracle()) return;
  const p = getPool();
  if (!p) return;
  await p.query(`
    CREATE TABLE IF NOT EXISTS user_home_basemap_styles (
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      hidden BOOLEAN NOT NULL DEFAULT false,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, id)
    )
  `);
  await p.query(
    'CREATE INDEX IF NOT EXISTS idx_user_home_basemap_styles_user_updated ON user_home_basemap_styles (user_id, updated_at DESC)'
  );
  await p.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS home_basemap_selected_id TEXT');
  await p.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS home_basemap_styles JSONB');
}

/** Idempotent DDL for Oracle DBs that predate user_home_basemap_styles (matches db/schema-oracle.sql). */
async function ensureUserHomeBasemapStylesSchemaOracle() {
  if (!isEnabled() || !dbDriver.isOracle()) return;
  const p = getPool();
  if (!p) return;
  const ignoreExists = async (sql) => {
    try {
      await p.query(sql);
    } catch (e) {
      const n = e && e.errorNum != null ? Number(e.errorNum) : NaN;
      if (n === 955 || n === 2260 || n === 2261 || n === 2262 || n === 1430 || n === 2275 || n === 2276) return;
      const msg = String((e && e.message) || '');
      if (/ORA-00955|ORA-01430|ORA-02260|ORA-02261|ORA-02262|ORA-02275|ORA-02276/i.test(msg)) return;
      throw e;
    }
  };
  await ignoreExists(
    `CREATE TABLE user_home_basemap_styles (
      user_id VARCHAR2(36) NOT NULL,
      id VARCHAR2(128) NOT NULL,
      name VARCHAR2(400) NOT NULL,
      url VARCHAR2(4000) NOT NULL,
      hidden NUMBER(1) DEFAULT 0 NOT NULL,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
      CONSTRAINT uhbms_pk PRIMARY KEY (user_id, id),
      CONSTRAINT uhbms_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
      CONSTRAINT uhbms_hidden_ck CHECK (hidden IN (0, 1))
    )`
  );
  await ignoreExists(
    'CREATE INDEX idx_user_home_basemap_styles_user_updated ON user_home_basemap_styles (user_id, updated_at DESC)'
  );
  await ignoreExists('ALTER TABLE users ADD (home_basemap_selected_id VARCHAR2(128))');
  await ignoreExists('ALTER TABLE users ADD (home_basemap_styles JSON)');
}

async function ensureUserHomeBasemapStylesSchema() {
  if (!isEnabled()) return;
  if (dbDriver.isOracle()) return ensureUserHomeBasemapStylesSchemaOracle();
  return ensureUserHomeBasemapStylesSchemaPg();
}

/** GET /api/user/home-basemap-styles — signed-in user's Home → Basemap style list (v2 document from rows). */
async function handleUserHomeBasemapStylesGet(req, res) {
  addSecurityHeaders(res);
  if (req.method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  try {
    await ensureUserHomeBasemapStylesSchema();
    const selRow = await getPool().query(
      'SELECT home_basemap_selected_id FROM users WHERE id = $1',
      [user.id]
    );
    const selectedIdRaw = selRow.rows[0] && selRow.rows[0].home_basemap_selected_id != null
      ? String(selRow.rows[0].home_basemap_selected_id).trim()
      : '';

    let rowsRes = await getPool().query(
      'SELECT id, name, url, hidden, updated_at FROM user_home_basemap_styles WHERE user_id = $1 ORDER BY updated_at ASC',
      [user.id]
    );
    let rows = rowsRes.rows || [];

    if (!rows.length) {
      try {
        const leg = await getPool().query('SELECT home_basemap_styles FROM users WHERE id = $1', [user.id]);
        const blob = leg.rows[0] && leg.rows[0].home_basemap_styles;
        if (blob != null) {
          await _migrateLegacyHomeBasemapJsonToRows(user.id, blob);
          rowsRes = await getPool().query(
            'SELECT id, name, url, hidden, updated_at FROM user_home_basemap_styles WHERE user_id = $1 ORDER BY updated_at ASC',
            [user.id]
          );
          rows = rowsRes.rows || [];
        }
      } catch (_) {
        /* legacy column may be absent */
      }
    }

    const items = rows.map((row) => ({
      id: String(row.id != null ? row.id : row.ID),
      name: String(row.name != null ? row.name : row.NAME != null ? row.NAME : 'Basemap').slice(0, 120),
      url: String(row.url != null ? row.url : row.URL || '').trim(),
      hidden: _homeBasemapRowHidden(row),
      modified: _homeBasemapRowUpdatedMs(row)
    }));
    let selectedId = selectedIdRaw && items.some((x) => x.id === selectedIdRaw) ? selectedIdRaw : '';
    if (!selectedId && items[0]) selectedId = items[0].id;
    const document = items.length ? { version: 2, selectedId, items } : null;
    return json(res, 200, {
      document,
      storage: 'database',
      table: 'user_home_basemap_styles'
    });
  } catch (e) {
    console.error('[user] home-basemap-styles get:', e.message);
    return json(res, 500, Object.assign({ error: 'Read failed' }, safeDbErrorDetail(e)));
  }
}

/** PUT /api/user/home-basemap-styles — body `{ document: { version, selectedId, items } }`. */
async function handleUserHomeBasemapStylesPut(req, res) {
  addSecurityHeaders(res);
  if (req.method !== 'PUT') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  let body;
  try {
    body = await readJsonBody(req, MAX_HOME_BASEMAP_STYLES_BODY_BYTES);
  } catch (e) {
    if (e.message === 'PAYLOAD_TOO_LARGE') return json(res, 413, { error: 'Payload too large' });
    return json(res, 400, { error: 'Invalid JSON' });
  }
  const rawDoc = body && typeof body.document === 'object' ? body.document : body;
  const v = validateHomeBasemapStylesV2Payload(rawDoc);
  if (!v.ok) return json(res, 400, { error: v.error });
  try {
    await ensureUserHomeBasemapStylesSchema();
  } catch (e0) {
    console.error('[user] home-basemap-styles ensure schema:', e0.message);
    return json(res, 500, Object.assign({ error: 'Save failed' }, safeDbErrorDetail(e0)));
  }
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM user_home_basemap_styles WHERE user_id = $1', [user.id]);
    for (let i = 0; i < v.value.items.length; i++) {
      const it = v.value.items[i];
      const hiddenBind = dbDriver.isOracle() ? (it.hidden ? 1 : 0) : it.hidden;
      // eslint-disable-next-line no-await-in-loop
      await client.query(
        `INSERT INTO user_home_basemap_styles (user_id, id, name, url, hidden, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [user.id, it.id, it.name, it.url, hiddenBind, new Date(it.modified)]
      );
    }
    await client.query(
      'UPDATE users SET home_basemap_selected_id = $2, home_basemap_styles = NULL, updated_at = now() WHERE id = $1',
      [user.id, v.value.selectedId || null]
    );
    await client.query('COMMIT');
    return json(res, 200, { ok: true, storage: 'database', table: 'user_home_basemap_styles' });
  } catch (e) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {}
    console.error('[user] home-basemap-styles put:', e.message);
    return json(res, 500, Object.assign({ error: 'Save failed' }, safeDbErrorDetail(e)));
  } finally {
    client.release();
  }
}

async function handleAuthRegister(req, res) {
  addSecurityHeaders(res);
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'POST only' }));
  }
  if (isTouchSignupDisabled()) {
    return json(res, 403, { error: 'Registration is disabled on this server.' });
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
  const displayName = data.displayName != null ? String(data.displayName).trim().slice(0, 120) : null;
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json(res, 400, { error: 'Valid email required' });
  }
  if (password.length < 8) {
    return json(res, 400, { error: 'Password must be at least 8 characters' });
  }
  const allowDomains = _getAllowedRegistrationEmailDomains();
  if (allowDomains.length && !_emailDomainAllowedForRegistration(email, allowDomains)) {
    return json(res, 403, { error: 'Registration is only available for approved organization email addresses.' });
  }
  let hash;
  try {
    hash = await argon2.hash(password, { type: argon2.argon2id });
  } catch (e) {
    console.error('[auth] argon2 hash failed:', e.message);
    return json(res, 500, { error: 'Registration failed' });
  }
  try {
    const userId = crypto.randomUUID();
    await getPool().query(
      `INSERT INTO users (id, email, password_hash, display_name)
       VALUES ($1, $2, $3, $4)`,
      [userId, email, hash, displayName]
    );
    const row = { id: userId, email, display_name: displayName };
    const token = await createSession(row.id);
    setSessionCookie(res, token);
    let enrollment = null;
    if (_hasTotpCryptoKey()) {
      try {
        enrollment = await _ensurePendingTotpEnrollment(row.id, row.email);
      } catch (_) {
        enrollment = null;
      }
    }
    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      user: { id: row.id, email: row.email, displayName: row.display_name },
      totpSetupRequired: true,
      totpEnrollment: enrollment
    }));
  } catch (e) {
    if (dbDriver.isUniqueViolation(e)) {
      return json(res, 409, { error: 'Email already registered' });
    }
    console.error('[auth] register:', e.message);
    return json(res, 500, { error: 'Registration failed' });
  }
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
  const r = await getPool().query(
    `SELECT id, email, display_name, password_hash, totp_enabled, totp_setup_done, totp_secret_enc
     FROM users WHERE lower(email) = $1`,
    [email]
  );
  const row = r.rows[0];
  const fail = () => json(res, 401, { error: 'Invalid email or password' });
  if (!row) return fail();
  let ok = false;
  try {
    ok = await argon2.verify(row.password_hash, password);
  } catch (_) {
    ok = false;
  }
  if (!ok) return fail();
  if (row.totp_setup_done && row.totp_enabled && TOTP_REQUIRED_DURING_LOGIN) {
    const code = String(data.totpCode || '').trim();
    if (!code) return json(res, 401, { error: 'TOTP code required', totpRequired: true });
    try {
      const secret = _decryptTotpSecret(row.totp_secret_enc || '');
      if (!_verifyTotp(secret, code, Date.now())) return json(res, 401, { error: 'Invalid TOTP code', totpRequired: true });
    } catch (_) {
      return json(res, 500, { error: 'TOTP verification failed' });
    }
  }
  const token = await createSession(row.id);
  setSessionCookie(res, token);
  const needsSetup = !(row.totp_setup_done && row.totp_enabled);
  let enrollment = null;
  if (needsSetup && _hasTotpCryptoKey()) {
    try {
      enrollment = await _ensurePendingTotpEnrollment(row.id, row.email);
    } catch (_) {
      enrollment = null;
    }
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    ok: true,
    user: { id: row.id, email: row.email, displayName: row.display_name },
    totpSetupRequired: needsSetup,
    totpEnrollment: enrollment
  }));
}

async function handleAuthLogout(req, res) {
  addSecurityHeaders(res);
  const token = parseCookies(req)[SESSION_COOKIE];
  if (token) {
    try {
      await getPool().query('DELETE FROM sessions WHERE token = $1', [token]);
    } catch (_) {}
  }
  clearSessionCookie(res);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true }));
}

async function _replaceRecoveryCodes(userId, count) {
  const n = Math.max(4, Math.min(20, Number(count) || 10));
  const plain = [];
  const hashes = [];
  for (let i = 0; i < n; i++) {
    const code = _newRecoveryCode();
    plain.push(code);
    // Recovery code verification is infrequent; use argon2 for at-rest hash parity with passwords.
    // eslint-disable-next-line no-await-in-loop
    hashes.push(await argon2.hash(code, { type: argon2.argon2id }));
  }
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM user_totp_recovery_codes WHERE user_id = $1', [userId]);
    for (let i = 0; i < hashes.length; i++) {
      // eslint-disable-next-line no-await-in-loop
      await client.query(
        'INSERT INTO user_totp_recovery_codes (id, user_id, code_hash, used_at) VALUES ($1, $2, $3, NULL)',
        [crypto.randomUUID(), userId, hashes[i]]
      );
    }
    await client.query('COMMIT');
    return plain;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    throw e;
  } finally {
    client.release();
  }
}

async function _consumeRecoveryCode(userId, codeInput) {
  const code = String(codeInput || '').trim().toUpperCase();
  if (!code) return false;
  const r = await getPool().query(
    'SELECT id, code_hash FROM user_totp_recovery_codes WHERE user_id = $1 AND used_at IS NULL ORDER BY created_at ASC',
    [userId]
  );
  for (let i = 0; i < r.rows.length; i++) {
    const row = r.rows[i];
    let ok = false;
    try {
      // eslint-disable-next-line no-await-in-loop
      ok = await argon2.verify(row.code_hash, code);
    } catch (_) {
      ok = false;
    }
    if (!ok) continue;
    await getPool().query('UPDATE user_totp_recovery_codes SET used_at = now() WHERE id = $1', [row.id]);
    return true;
  }
  return false;
}

async function _clearUserSessionsExcept(userId, keepToken) {
  if (keepToken) {
    await getPool().query('DELETE FROM sessions WHERE user_id = $1 AND token <> $2', [userId, keepToken]);
  } else {
    await getPool().query('DELETE FROM sessions WHERE user_id = $1', [userId]);
  }
}

async function handleAuthChangePassword(req, res) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireSessionUser(res, user)) return;
  if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
  let data;
  try {
    data = await readJsonBody(req, MAX_AUTH_BODY_BYTES);
  } catch (_) {
    return json(res, 400, { error: 'Invalid JSON' });
  }
  const currentPassword = String(data.currentPassword || '');
  const newPassword = String(data.newPassword || '');
  const totpCode = String(data.totpCode || '').trim();
  if (!currentPassword || !newPassword) return json(res, 400, { error: 'Current and new password required' });
  if (newPassword.length < 8) return json(res, 400, { error: 'Password must be at least 8 characters' });
  const r = await getPool().query(
    'SELECT password_hash, totp_enabled, totp_setup_done, totp_secret_enc FROM users WHERE id = $1',
    [user.id]
  );
  const row = r.rows[0];
  if (!row) return json(res, 404, { error: 'User not found' });
  let ok = false;
  try { ok = await argon2.verify(row.password_hash, currentPassword); } catch (_) { ok = false; }
  if (!ok) return json(res, 401, { error: 'Current password is incorrect' });
  if (row.totp_setup_done && row.totp_enabled) {
    if (!totpCode) return json(res, 400, { error: 'OTP code required' });
    try {
      const secret = _decryptTotpSecret(row.totp_secret_enc || '');
      if (!_verifyTotp(secret, totpCode, Date.now())) return json(res, 400, { error: 'Invalid OTP code' });
    } catch (_) {
      return json(res, 500, { error: 'OTP verification failed' });
    }
  }
  const nextHash = await argon2.hash(newPassword, { type: argon2.argon2id });
  await getPool().query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [user.id, nextHash]);
  const token = parseCookies(req)[SESSION_COOKIE] || '';
  await _clearUserSessionsExcept(user.id, token);
  return json(res, 200, { ok: true });
}

async function handleAuthTotpSetupStart(req, res) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireSessionUser(res, user)) return;
  if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
  if (!_hasTotpCryptoKey()) return json(res, 503, { error: 'TOTP is not configured on server (set AUTH_TOTP_SECRET_KEY)' });
  const secret = _base32Encode(crypto.randomBytes(20));
  const issuer = encodeURIComponent('TOUCH');
  const account = encodeURIComponent(String(user.email || 'user'));
  const otpauthUri = `otpauth://totp/${issuer}:${account}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_STEP_SECONDS}`;
  await getPool().query(
    'UPDATE users SET totp_secret_enc = $2, totp_enabled = false, totp_setup_done = false, updated_at = now() WHERE id = $1',
    [user.id, _encryptTotpSecret(secret)]
  );
  const qrCodeUrl = 'https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=' + encodeURIComponent(otpauthUri);
  return json(res, 200, { ok: true, secret, otpauthUri, qrCodeUrl });
}

async function handleAuthTotpSetupConfirm(req, res) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireSessionUser(res, user)) return;
  if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
  let data;
  try { data = await readJsonBody(req, MAX_AUTH_BODY_BYTES); } catch (_) { return json(res, 400, { error: 'Invalid JSON' }); }
  const code = String(data.totpCode || '').trim();
  if (!code) return json(res, 400, { error: 'TOTP code required' });
  const r = await getPool().query('SELECT totp_secret_enc FROM users WHERE id = $1', [user.id]);
  const row = r.rows[0];
  if (!row || !row.totp_secret_enc) return json(res, 400, { error: 'Start TOTP setup first' });
  let secret = '';
  try { secret = _decryptTotpSecret(row.totp_secret_enc); } catch (_) { return json(res, 500, { error: 'Stored TOTP secret is invalid' }); }
  if (!_verifyTotp(secret, code, Date.now())) return json(res, 400, { error: 'Invalid TOTP code' });
  await getPool().query('UPDATE users SET totp_enabled = true, totp_setup_done = true, updated_at = now() WHERE id = $1', [user.id]);
  const recoveryCodes = await _replaceRecoveryCodes(user.id, 10);
  return json(res, 200, { ok: true, recoveryCodes });
}

async function handleAuthTotpSetLoginRequired(req, res) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireSessionUser(res, user)) return;
  if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
  // Kept for backward compatibility: login OTP requirement is app-wide via env.
  return json(res, 200, { ok: true, required: TOTP_REQUIRED_DURING_LOGIN, appWide: true });
}

async function handleAuthTotpRecoveryRegenerate(req, res) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireSessionUser(res, user)) return;
  if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
  let data;
  try { data = await readJsonBody(req, MAX_AUTH_BODY_BYTES); } catch (_) { return json(res, 400, { error: 'Invalid JSON' }); }
  const password = String(data.password || '');
  if (!password) return json(res, 400, { error: 'Password required' });
  const r = await getPool().query('SELECT password_hash, totp_enabled FROM users WHERE id = $1', [user.id]);
  const row = r.rows[0];
  if (!row || !row.totp_enabled) return json(res, 400, { error: 'TOTP is not enabled' });
  let ok = false;
  try { ok = await argon2.verify(row.password_hash, password); } catch (_) { ok = false; }
  if (!ok) return json(res, 401, { error: 'Invalid password' });
  const recoveryCodes = await _replaceRecoveryCodes(user.id, 10);
  return json(res, 200, { ok: true, recoveryCodes });
}

async function handleAuthResetWithTotp(req, res) {
  addSecurityHeaders(res);
  if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
  let data;
  try { data = await readJsonBody(req, MAX_AUTH_BODY_BYTES); } catch (_) { return json(res, 400, { error: 'Invalid JSON' }); }
  const email = String(data.email || '').trim().toLowerCase();
  const newPassword = String(data.newPassword || '');
  const totpCode = String(data.totpCode || '').trim();
  const recoveryCode = String(data.recoveryCode || '').trim();
  if (!email || !newPassword) return json(res, 400, { error: 'Email and new password required' });
  if (newPassword.length < 8) return json(res, 400, { error: 'Password must be at least 8 characters' });
  const r = await getPool().query(
    `SELECT id, totp_enabled, totp_secret_enc
     FROM users WHERE lower(email) = $1`,
    [email]
  );
  const row = r.rows[0];
  // Keep response generic for user enumeration resistance.
  if (!row || !row.totp_enabled) return json(res, 400, { error: 'Reset verification failed' });
  let verified = false;
  if (totpCode) {
    try {
      const secret = _decryptTotpSecret(row.totp_secret_enc || '');
      verified = _verifyTotp(secret, totpCode, Date.now());
    } catch (_) {
      verified = false;
    }
  }
  if (!verified && recoveryCode) {
    verified = await _consumeRecoveryCode(row.id, recoveryCode);
  }
  if (!verified) return json(res, 400, { error: 'Reset verification failed' });
  const nextHash = await argon2.hash(newPassword, { type: argon2.argon2id });
  await getPool().query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [row.id, nextHash]);
  await _clearUserSessionsExcept(row.id, '');
  return json(res, 200, { ok: true });
}

async function handleAdminUserResetTotp(req, res, targetUserIdRaw) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireAdmin(res, user)) return;
  if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
  const targetUserId = String(targetUserIdRaw || '').trim();
  if (!targetUserId || !isSceneUuid(targetUserId)) return json(res, 400, { error: 'Invalid user id' });
  const targetR = await getPool().query('SELECT id, email FROM users WHERE id = $1', [targetUserId]);
  const target = targetR.rows[0];
  if (!target) return json(res, 404, { error: 'User not found' });
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE users
       SET totp_enabled = false,
           totp_setup_done = false,
           totp_secret_enc = NULL,
           updated_at = now()
       WHERE id = $1`,
      [target.id]
    );
    await client.query('DELETE FROM user_totp_recovery_codes WHERE user_id = $1', [target.id]);
    await client.query('DELETE FROM sessions WHERE user_id = $1', [target.id]);
    await client.query(
      `INSERT INTO admin_audit_log (id, admin_user_id, action, target_user_id, metadata)
       VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [crypto.randomUUID(), user.id, 'reset_user_totp', target.id, JSON.stringify({ targetEmail: target.email })]
    );
    await client.query('COMMIT');
    return json(res, 200, { ok: true, targetUserId: target.id, targetEmail: target.email });
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    console.error('[admin] reset user totp failed:', e.message);
    return json(res, 500, { error: 'Reset failed' });
  } finally {
    client.release();
  }
}

// ── Legacy-shaped /api/stories/* (PostgreSQL): list scenes for the active show; UUID = scene id ──

function isSceneUuid(s) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(s || ''));
}

async function handleStoriesList(req, res) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  const activeR = await getPool().query('SELECT story_id FROM user_active_story WHERE user_id = $1', [user.id]);
  const bid = activeR.rows[0] && activeR.rows[0].story_id ? activeR.rows[0].story_id : null;
  if (!bid) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify([]));
  }
  const r = await getPool().query(
    `SELECT id, name, payload, updated_at FROM scenes
     WHERE user_id = $1 AND story_id = $2
     ORDER BY created_at ASC`,
    [user.id, bid]
  );
  const list = r.rows.map((row) => {
    const data = row.payload || {};
    return {
      id: row.id,
      name: row.name || data.name || row.id,
      description: data.description || '',
      order: typeof data.order === 'number' ? data.order : 99,
      filename: row.id + '.json',
      basemap: data.basemap || 'basemap',
      fillCount: Array.isArray(data.fills) ? data.fills.length : 0,
      cityFillCount: Array.isArray(data.cityFills) ? data.cityFills.length : 0,
      markerCount: Array.isArray(data.markers) ? data.markers.length : 0,
      presetStorage: 'database',
      touchStoryBundleId: bid,
      touchStoryBundleName: null,
      touchStoryRole: data.touchStoryRole || null
    };
  });
  list.sort((a, b) => a.order - b.order || String(a.name).localeCompare(String(b.name)));
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(list));
}

async function handleStoryFile(req, res, id) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (!id || id.includes('..') || id.includes('/')) {
    return json(res, 400, { error: 'Invalid id' });
  }
  if (!isSceneUuid(id)) {
    return json(res, 400, { error: 'Invalid id' });
  }
  const r = await getPool().query(
    'SELECT id, name, payload FROM scenes WHERE user_id = $1 AND id = $2',
    [user.id, id]
  );
  if (!r.rows.length) {
    return json(res, 404, { error: 'Not found' });
  }
  const row = r.rows[0];
  const data = row.payload || {};
  const out = Object.assign({}, data, { id: row.id, name: row.name || data.name });
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(out));
}

async function handleStorySave(req, res) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'POST only' }));
  }
  let story;
  try {
    story = await readJsonBody(req, MAX_STORY_SAVE_BODY_BYTES);
  } catch (e) {
    if (e.message === 'PAYLOAD_TOO_LARGE') {
      res.writeHead(413, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Payload too large' }));
    }
    return json(res, 400, { error: 'Invalid JSON' });
  }
  if (!story.id || !story.name) {
    return json(res, 400, { error: 'Missing id or name' });
  }
  const sid = String(story.id).trim();
  if (!isSceneUuid(sid)) {
    return json(res, 501, {
      error: 'In database mode, save presets via Scene Maker (scene UUIDs only).'
    });
  }
  delete story.touchPresetStorage;
  const ex = await getPool().query(
    'SELECT story_id FROM scenes WHERE user_id = $1 AND id = $2',
    [user.id, sid]
  );
  if (!ex.rows.length) {
    return json(res, 404, { error: 'Not found' });
  }
  const bid = ex.rows[0].story_id;
  try {
    await getPool().query(
      `UPDATE scenes SET name = $1, payload = $2::jsonb, updated_at = now()
       WHERE user_id = $3 AND id = $4`,
      [String(story.name), JSON.stringify(story), user.id, sid]
    );
    await getPool().query('UPDATE stories SET updated_at = now() WHERE user_id = $1 AND id = $2', [
      user.id,
      bid
    ]);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, id: sid, filename: sid + '.json' }));
  } catch (e) {
    console.error('[stories] save:', e.message);
    return json(res, 500, { error: 'Save failed' });
  }
}

async function handleStoryDelete(req, res, id) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (!id || !isSceneUuid(String(id))) {
    return json(res, 400, { error: 'Invalid id' });
  }
  const sceneId = String(id);
  const ex = await getPool().query(
    'SELECT story_id FROM scenes WHERE user_id = $1 AND id = $2',
    [user.id, sceneId]
  );
  if (!ex.rows.length) {
    return json(res, 404, { error: 'Not found' });
  }
  const bid = ex.rows[0].story_id;
  const homeR = await getPool().query('SELECT home_scene_id FROM stories WHERE user_id = $1 AND id = $2', [user.id, bid]);
  const homeId = homeR.rows[0] && homeR.rows[0].home_scene_id ? homeR.rows[0].home_scene_id : null;
  if (homeId && String(homeId) === String(sceneId)) {
    await getPool().query('UPDATE stories SET home_scene_id = NULL, updated_at = now() WHERE user_id = $1 AND id = $2', [
      user.id,
      bid
    ]);
  }
  const r = await getPool().query(
    'DELETE FROM scenes WHERE user_id = $1 AND id = $2',
    [user.id, sceneId]
  );
  if (!r.rowCount) {
    return json(res, 404, { error: 'Not found' });
  }
  await getPool().query('UPDATE stories SET updated_at = now() WHERE user_id = $1 AND id = $2', [
    user.id,
    bid
  ]);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true }));
}

async function handleStoriesDeleteAll(req, res) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  await getPool().query('UPDATE stories SET home_scene_id = NULL WHERE user_id = $1', [user.id]);
  await getPool().query('DELETE FROM scenes WHERE user_id = $1', [user.id]);
  await getPool().query("UPDATE stories SET scene_ids = '[]'::jsonb, updated_at = now() WHERE user_id = $1", [user.id]);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, deleted: 'all' }));
}

function _emptyLegacySlots() {
  return Array.from({ length: DEFAULT_SLOTS }, (_, i) => ({
    slot: i + 1,
    storyId: null,
    name: null
  }));
}

async function handleSlotsGet(req, res) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(_emptyLegacySlots()));
}

async function handleSlotsPost(req, res) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  try {
    await readJsonBody(req, MAX_SLOTS_BODY_BYTES);
  } catch (e) {
    if (e.message === 'PAYLOAD_TOO_LARGE') {
      res.writeHead(413, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Payload too large' }));
    }
    return json(res, 400, { error: 'Invalid JSON' });
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true }));
}

async function handleSlotAssign(req, res, slotN) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  try {
    await readJsonBody(req, MAX_SLOT_ASSIGN_BODY_BYTES);
  } catch (e) {
    if (e.message === 'PAYLOAD_TOO_LARGE') {
      res.writeHead(413, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Payload too large' }));
    }
    return json(res, 400, { error: 'Invalid JSON' });
  }
  const n = parseInt(slotN, 10);
  if (n < 1 || n > MAX_SLOTS) {
    return json(res, 400, { error: 'Invalid slot' });
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, slot: n, storyId: null, name: null }));
}

async function handleHomeGet(req, res) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  try {
    const ar = await getPool().query('SELECT story_id FROM user_active_story WHERE user_id = $1', [user.id]);
    const activeStoryId = ar.rows[0] && ar.rows[0].story_id ? ar.rows[0].story_id : null;
    if (!activeStoryId) return json(res, 200, { storyId: null });
    const hr = await getPool().query('SELECT home_scene_id FROM stories WHERE user_id = $1 AND id = $2', [
      user.id,
      activeStoryId
    ]);
    const homeId = hr.rows[0] && hr.rows[0].home_scene_id ? hr.rows[0].home_scene_id : null;
    return json(res, 200, { storyId: homeId });
  } catch (_) {}
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ storyId: null }));
}

async function handleHomePost(req, res) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  let body;
  try {
    body = await readJsonBody(req, MAX_HOME_BODY_BYTES);
  } catch (e) {
    if (e.message === 'PAYLOAD_TOO_LARGE') {
      res.writeHead(413, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Payload too large' }));
    }
    return json(res, 400, { error: 'Invalid JSON' });
  }
  try {
    const ar = await getPool().query('SELECT story_id FROM user_active_story WHERE user_id = $1', [user.id]);
    const activeStoryId = ar.rows[0] && ar.rows[0].story_id ? ar.rows[0].story_id : null;
    if (!activeStoryId) return json(res, 200, { ok: true, storyId: null });
    const sceneId = body && body.storyId != null ? String(body.storyId).trim() : '';
    if (!sceneId) {
      await getPool().query('UPDATE stories SET home_scene_id = NULL, updated_at = now() WHERE user_id = $1 AND id = $2', [
        user.id,
        activeStoryId
      ]);
      return json(res, 200, { ok: true, storyId: null });
    }
    const inStory = await assertSceneInBroadcast(user.id, activeStoryId, sceneId);
    if (!inStory) return json(res, 400, { error: 'Scene is not part of active story' });
    await getPool().query('UPDATE stories SET home_scene_id = $3, updated_at = now() WHERE user_id = $1 AND id = $2', [
      user.id,
      activeStoryId,
      sceneId
    ]);
    return json(res, 200, { ok: true, storyId: sceneId });
  } catch (_) {
    return json(res, 500, { error: 'Save failed' });
  }
}

async function handleStoryPromote(req, res) {
  addSecurityHeaders(res);
  return json(res, 501, {
    error: 'Moving presets between folders applies to file storage only (run without DATABASE_URL).'
  });
}

// ── Broadcast stories v2 (show + owned scenes + quick slots) ─────────────────

function safeBroadcastId(raw) {
  return String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
}

function newBroadcastId() {
  return 'bs_' + Date.now().toString(36) + '_' + crypto.randomBytes(4).toString('hex');
}

async function assertBroadcast(userId, broadcastId) {
  const r = await getPool().query(
    'SELECT id, name, payload, scene_ids, home_scene_id, updated_at FROM stories WHERE user_id = $1 AND id = $2',
    [userId, broadcastId]
  );
  return r.rows[0] || null;
}

async function assertSceneInBroadcast(userId, broadcastId, sceneId) {
  const r = await getPool().query(
    `SELECT id, name, payload, created_at, updated_at FROM scenes
     WHERE user_id = $1 AND story_id = $2 AND id = $3`,
    [userId, broadcastId, sceneId]
  );
  return r.rows[0] || null;
}

async function syncBroadcastSceneIds(userId, broadcastId, client) {
  const q = client || getPool();
  const row = await q.query('SELECT scene_ids FROM stories WHERE user_id = $1 AND id = $2', [userId, broadcastId]);
  let prev = [];
  try {
    const raw = row.rows[0] && row.rows[0].scene_ids;
    if (Array.isArray(raw)) prev = raw.map((x) => String(x));
    else if (raw && typeof raw === 'string') prev = JSON.parse(raw);
  } catch (_) {
    prev = [];
  }
  if (!Array.isArray(prev)) prev = [];
  const { rows: idRows } = await q.query(
    'SELECT id AS id FROM scenes WHERE user_id = $1 AND story_id = $2',
    [userId, broadcastId]
  );
  const existing = new Set(idRows.map((r) => String(r.id)));
  const ordered = [];
  const seen = new Set();
  prev.forEach((id) => {
    const sid = String(id);
    if (existing.has(sid) && !seen.has(sid)) {
      ordered.push(sid);
      seen.add(sid);
    }
  });
  idRows.forEach((r) => {
    const sid = String(r.id);
    if (!seen.has(sid)) {
      ordered.push(sid);
      seen.add(sid);
    }
  });
  await q.query(
    `UPDATE stories SET scene_ids = $3::jsonb, updated_at = now() WHERE user_id = $1 AND id = $2`,
    [userId, broadcastId, JSON.stringify(ordered)]
  );
}

/** GET /api/broadcasts */
async function handleBroadcastList(req, res) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  const r = await getPool().query(
    `SELECT s.id, s.name, s.payload, s.scene_ids, s.home_scene_id, s.updated_at,
            (SELECT COUNT(*) FROM scenes c WHERE c.user_id = s.user_id AND c.story_id = s.id) AS scene_count
     FROM stories s WHERE s.user_id = $1 ORDER BY s.updated_at DESC`,
    [user.id]
  );
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(r.rows));
}

/** POST /api/broadcasts  body: { name, id?, payload? } */
async function handleBroadcastCreate(req, res) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  let body;
  try {
    body = await readJsonBody(req, MAX_BROADCAST_BODY_BYTES);
  } catch (e) {
    return json(res, 400, { error: 'Invalid JSON' });
  }
  const vn = validatedDisplayName(body.name);
  if (!vn.ok) return json(res, 400, { error: vn.error });
  const name = vn.name;
  const id = body.id && String(body.id).trim() ? safeBroadcastId(body.id) : newBroadcastId();
  const payload = body.payload != null && typeof body.payload === 'object' ? body.payload : {};
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO stories (id, user_id, name, payload, scene_ids, home_scene_id, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, '[]'::jsonb, NULL, now())`,
      [id, user.id, name, JSON.stringify(payload)]
    );
    await syncBroadcastSceneIds(user.id, id, client);
    await client.query('COMMIT');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, id, name, payload, scene_ids: [], home_scene_id: null }));
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    if (dbDriver.isUniqueViolation(e)) return json(res, 409, { error: 'Story id already exists' });
    console.error('[broadcasts] create:', e.message);
    return json(res, 500, { error: 'Save failed' });
  } finally {
    client.release();
  }
}

/** GET /api/broadcasts/:id */
async function handleBroadcastGet(req, res, broadcastIdRaw) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  const bid = safeBroadcastId(broadcastIdRaw);
  const row = await assertBroadcast(user.id, bid);
  if (!row) return json(res, 404, { error: 'Not found' });
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(row));
}

/** PATCH /api/broadcasts/:id  body: { name?, payload? } */
async function handleBroadcastPatch(req, res, broadcastIdRaw) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'PATCH' && req.method !== 'PUT') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  const bid = safeBroadcastId(broadcastIdRaw);
  const row = await assertBroadcast(user.id, bid);
  if (!row) return json(res, 404, { error: 'Not found' });
  let body;
  try {
    body = await readJsonBody(req, MAX_BROADCAST_BODY_BYTES);
  } catch (e) {
    return json(res, 400, { error: 'Invalid JSON' });
  }
  const hasName = body.name != null;
  let name = null;
  if (hasName) {
    const vn = validatedDisplayName(body.name);
    if (!vn.ok) return json(res, 400, { error: vn.error });
    name = vn.name;
  }
  const hasPayload = body.payload != null;
  const payload = hasPayload && typeof body.payload === 'object' ? body.payload : null;
  const hasSceneIds = body.scene_ids != null;
  let sceneIdsJson = null;
  if (hasSceneIds) {
    const arr = Array.isArray(body.scene_ids) ? body.scene_ids : null;
    if (!arr) return json(res, 400, { error: 'scene_ids must be an array' });
    const cnt = await getPool().query('SELECT id AS id FROM scenes WHERE user_id = $1 AND story_id = $2', [
      user.id,
      bid
    ]);
    const set = new Set(cnt.rows.map((r) => String(r.id)));
    if (arr.length !== set.size)
      return json(res, 400, { error: 'scene_ids must include every scene exactly once' });
    for (let i = 0; i < arr.length; i++) {
      if (!set.has(String(arr[i]))) return json(res, 400, { error: 'Invalid scene id in scene_ids' });
    }
    sceneIdsJson = JSON.stringify(arr.map((x) => String(x)));
  }
  if (hasPayload && payload == null) return json(res, 400, { error: 'Invalid payload' });
  if (!hasName && !hasPayload && !hasSceneIds) return json(res, 400, { error: 'Nothing to update' });
  if (hasName) {
    const dup = await getPool().query(
      `SELECT 1 FROM stories
       WHERE user_id = $1 AND id <> $2 AND lower(trim(name)) = lower(trim($3))
       LIMIT 1`,
      [user.id, bid, name]
    );
    if (dup.rows.length) return json(res, 409, { error: 'A story with this name already exists' });
  }
  let payloadJson = null;
  if (hasPayload) {
    const prev = row.payload && typeof row.payload === 'object' ? row.payload : {};
    payloadJson = JSON.stringify(Object.assign({}, prev, payload));
  }
  const r = await getPool().query(
    `UPDATE stories SET
       name = COALESCE($2, name),
       payload = COALESCE($3::jsonb, payload),
       scene_ids = COALESCE($5::jsonb, scene_ids),
       updated_at = now()
     WHERE user_id = $1 AND id = $4`,
    [user.id, hasName ? name : null, payloadJson, bid, sceneIdsJson]
  );
  if (!r.rowCount) return json(res, 404, { error: 'Not found' });
  const out = await getPool().query(
    `SELECT id, name, payload, scene_ids, home_scene_id, updated_at FROM stories WHERE user_id = $1 AND id = $2`,
    [user.id, bid]
  );
  if (!out.rows.length) return json(res, 404, { error: 'Not found' });
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, ...out.rows[0] }));
}

/** DELETE /api/broadcasts/:id */
async function handleBroadcastDelete(req, res, broadcastIdRaw) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'DELETE') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  const bid = safeBroadcastId(broadcastIdRaw);
  await getPool().query('UPDATE user_active_story SET story_id = NULL WHERE user_id = $1 AND story_id = $2', [
    user.id,
    bid
  ]);
  const r = await getPool().query('DELETE FROM stories WHERE user_id = $1 AND id = $2', [user.id, bid]);
  if (!r.rowCount) return json(res, 404, { error: 'Not found' });
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true }));
}

/** GET /api/broadcasts/:id/scenes */
async function handleBroadcastScenesList(req, res, broadcastIdRaw) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  const bid = safeBroadcastId(broadcastIdRaw);
  const storyRow = await assertBroadcast(user.id, bid);
  if (!storyRow) return json(res, 404, { error: 'Not found' });
  const r = await getPool().query(
    `SELECT c.id, c.name, c.payload, c.created_at, c.updated_at, false AS is_home
     FROM scenes c
     WHERE c.user_id = $1 AND c.story_id = $2`,
    [user.id, bid]
  );
  let order = [];
  try {
    const raw = storyRow.scene_ids;
    if (Array.isArray(raw)) order = raw.map((x) => String(x));
    else if (raw && typeof raw === 'string') order = JSON.parse(raw);
  } catch (_) {
    order = [];
  }
  if (!Array.isArray(order)) order = [];
  const index = new Map();
  order.forEach((id, i) => index.set(String(id), i));
  const rows = r.rows.slice().sort((a, b) => {
    const ia = index.has(String(a.id)) ? index.get(String(a.id)) : 1e9;
    const ib = index.has(String(b.id)) ? index.get(String(b.id)) : 1e9;
    if (ia !== ib) return ia - ib;
    const ta = a.created_at ? new Date(a.created_at).getTime() : 0;
    const tb = b.created_at ? new Date(b.created_at).getTime() : 0;
    return ta - tb;
  });
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(rows));
}

/** POST /api/broadcasts/:id/scenes  body: { name, payload? } */
async function handleBroadcastSceneCreate(req, res, broadcastIdRaw) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  const bid = safeBroadcastId(broadcastIdRaw);
  if (!(await assertBroadcast(user.id, bid))) return json(res, 404, { error: 'Not found' });
  let body;
  try {
    body = await readJsonBody(req, MAX_SCENE_PAYLOAD_BYTES);
  } catch (e) {
    if (e.message === 'PAYLOAD_TOO_LARGE') return json(res, 413, { error: 'Payload too large' });
    return json(res, 400, { error: 'Invalid JSON' });
  }
  const vn = validatedDisplayName(body.name);
  if (!vn.ok) return json(res, 400, { error: vn.error });
  const name = vn.name;
  const dupCreate = await getPool().query(
    `SELECT 1 FROM scenes
     WHERE user_id = $1 AND story_id = $2 AND lower(trim(name)) = lower(trim($3))
     LIMIT 1`,
    [user.id, bid, name]
  );
  if (dupCreate.rows.length) return json(res, 409, { error: 'A scene with this name already exists in this story' });
  const payload = body.payload != null && typeof body.payload === 'object' ? body.payload : {};
  const cnt = await getPool().query(
    'SELECT COUNT(*) AS n FROM scenes WHERE user_id = $1 AND story_id = $2',
    [user.id, bid]
  );
  const totalScenes = cnt.rows[0] && Number(cnt.rows[0].n) ? Number(cnt.rows[0].n) : 0;
  const maxScenes = maxScenesAllowedForDbUser(user);
  if (totalScenes >= maxScenes) {
    return json(res, 400, {
      error: 'Scene limit reached (max ' + String(maxScenes) + ' scenes per story)'
    });
  }
  const sceneId = crypto.randomUUID();
  await getPool().query(
    `INSERT INTO scenes (id, user_id, story_id, name, payload, updated_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, now())`,
    [sceneId, user.id, bid, name, JSON.stringify(payload)]
  );
  await syncBroadcastSceneIds(user.id, bid);
  const ins = await getPool().query(
    `SELECT id, name, payload, created_at, updated_at FROM scenes WHERE user_id = $1 AND id = $2`,
    [user.id, sceneId]
  );
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, scene: ins.rows[0] }));
}

/** GET /api/broadcasts/:bid/scenes/:sid */
async function handleBroadcastSceneGet(req, res, broadcastIdRaw, sceneIdRaw) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  const bid = safeBroadcastId(broadcastIdRaw);
  const sceneId = String(sceneIdRaw || '').trim();
  if (!sceneId) return json(res, 400, { error: 'Invalid scene' });
  const row = await assertSceneInBroadcast(user.id, bid, sceneId);
  if (!row) return json(res, 404, { error: 'Not found' });
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(Object.assign({}, row, { is_home: false })));
}

/** PATCH /api/broadcasts/:bid/scenes/:sid */
async function handleBroadcastScenePatch(req, res, broadcastIdRaw, sceneIdRaw) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'PATCH' && req.method !== 'PUT') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  const bid = safeBroadcastId(broadcastIdRaw);
  const sceneId = String(sceneIdRaw || '').trim();
  if (!sceneId) return json(res, 400, { error: 'Invalid scene' });
  if (!(await assertSceneInBroadcast(user.id, bid, sceneId))) return json(res, 404, { error: 'Not found' });
  let body;
  try {
    body = await readJsonBody(req, MAX_SCENE_PAYLOAD_BYTES);
  } catch (e) {
    if (e.message === 'PAYLOAD_TOO_LARGE') return json(res, 413, { error: 'Payload too large' });
    return json(res, 400, { error: 'Invalid JSON' });
  }
  let name = null;
  if (body.name != null) {
    const vn = validatedDisplayName(body.name);
    if (!vn.ok) return json(res, 400, { error: vn.error });
    name = vn.name;
  }
  const payload = body.payload != null && typeof body.payload === 'object' ? body.payload : null;
  if (name == null && !payload) return json(res, 400, { error: 'Nothing to update' });
  if (name != null) {
    const dupPatch = await getPool().query(
      `SELECT 1 FROM scenes
       WHERE user_id = $1 AND story_id = $2 AND id <> $3
         AND lower(trim(name)) = lower(trim($4))
       LIMIT 1`,
      [user.id, bid, sceneId, name]
    );
    if (dupPatch.rows.length) return json(res, 409, { error: 'A scene with this name already exists in this story' });
  }
  const r = await getPool().query(
    `UPDATE scenes SET
       name = COALESCE($2, name),
       payload = COALESCE($3::jsonb, payload),
       updated_at = now()
     WHERE user_id = $1 AND story_id = $4 AND id = $5`,
    [user.id, name, payload != null ? JSON.stringify(payload) : null, bid, sceneId]
  );
  await getPool().query('UPDATE stories SET updated_at = now() WHERE user_id = $1 AND id = $2', [
    user.id,
    bid
  ]);
  if (!r.rowCount) return json(res, 404, { error: 'Not found' });
  const sel = await getPool().query(
    `SELECT id, name, payload, created_at, updated_at FROM scenes WHERE user_id = $1 AND id = $2`,
    [user.id, sceneId]
  );
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, scene: sel.rows[0] }));
}

/** DELETE /api/broadcasts/:bid/scenes/:sid */
async function handleBroadcastSceneDelete(req, res, broadcastIdRaw, sceneIdRaw) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'DELETE') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  const bid = safeBroadcastId(broadcastIdRaw);
  const sceneId = String(sceneIdRaw || '').trim();
  if (!sceneId) return json(res, 400, { error: 'Invalid scene' });
  const homeR = await getPool().query('SELECT home_scene_id FROM stories WHERE user_id = $1 AND id = $2', [user.id, bid]);
  const homeId = homeR.rows[0] && homeR.rows[0].home_scene_id ? homeR.rows[0].home_scene_id : null;
  if (homeId && String(homeId) === String(sceneId)) {
    await getPool().query('UPDATE stories SET home_scene_id = NULL, updated_at = now() WHERE user_id = $1 AND id = $2', [
      user.id,
      bid
    ]);
  }
  const r = await getPool().query(
    'DELETE FROM scenes WHERE user_id = $1 AND story_id = $2 AND id = $3',
    [user.id, bid, sceneId]
  );
  if (!r.rowCount) return json(res, 404, { error: 'Not found' });
  await getPool().query(
    'DELETE FROM story_quick_slots WHERE user_id = $1 AND story_id = $2 AND scene_id = $3',
    [user.id, bid, sceneId]
  );
  await syncBroadcastSceneIds(user.id, bid);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true }));
}

/** POST /api/broadcasts/:id/home — legacy; product no longer uses a dedicated home scene (clears DB column). */
async function handleBroadcastHomePost(req, res, broadcastIdRaw) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  const bid = safeBroadcastId(broadcastIdRaw);
  if (!(await assertBroadcast(user.id, bid))) return json(res, 404, { error: 'Not found' });
  await getPool().query('UPDATE stories SET home_scene_id = NULL, updated_at = now() WHERE user_id = $1 AND id = $2', [
    user.id,
    bid
  ]);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, homeSceneId: null }));
}

/** GET /api/broadcasts/:id/quick-slots → { "1": uuid, ... } */
async function handleBroadcastQuickSlotsGet(req, res, broadcastIdRaw) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  const bid = safeBroadcastId(broadcastIdRaw);
  if (!(await assertBroadcast(user.id, bid))) return json(res, 404, { error: 'Not found' });
  const r = await getPool().query(
    'SELECT slot_index, scene_id FROM story_quick_slots WHERE user_id = $1 AND story_id = $2 ORDER BY slot_index',
    [user.id, bid]
  );
  const out = {};
  r.rows.forEach((row) => {
    out[String(row.slot_index)] = row.scene_id;
  });
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(out));
}

/** POST /api/broadcasts/:id/quick-slots  body: { slots: { "1": "uuid", "2": null } } */
async function handleBroadcastQuickSlotsPost(req, res, broadcastIdRaw) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  const bid = safeBroadcastId(broadcastIdRaw);
  if (!(await assertBroadcast(user.id, bid))) return json(res, 404, { error: 'Not found' });
  let body;
  try {
    body = await readJsonBody(req, MAX_QUICK_SLOTS_BODY_BYTES);
  } catch (e) {
    return json(res, 400, { error: 'Invalid JSON' });
  }
  const slots = body.slots != null && typeof body.slots === 'object' ? body.slots : null;
  if (!slots) return json(res, 400, { error: 'Missing slots object' });
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM story_quick_slots WHERE user_id = $1 AND story_id = $2', [user.id, bid]);
    for (let i = 1; i <= 12; i++) {
      const key = String(i);
      const sid = slots[key] != null && slots[key] !== '' ? String(slots[key]).trim() : '';
      if (!sid) continue;
      const scene = await assertSceneInBroadcast(user.id, bid, sid);
      if (!scene) {
        await client.query('ROLLBACK');
        return json(res, 400, { error: 'Invalid scene id for slot ' + key });
      }
      await client.query(
        `INSERT INTO story_quick_slots (user_id, story_id, slot_index, scene_id)
         VALUES ($1, $2, $3, $4)`,
        [user.id, bid, i, sid]
      );
    }
    await client.query('UPDATE stories SET updated_at = now() WHERE user_id = $1 AND id = $2', [
      user.id,
      bid
    ]);
    await client.query('COMMIT');
  } catch (e) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {}
    console.error('[broadcasts] quick-slots:', e.message);
    return json(res, 500, { error: 'Save failed' });
  } finally {
    client.release();
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true }));
}

/** GET /api/broadcasts/active */
async function handleActiveBroadcastGet(req, res) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  const r = await getPool().query('SELECT story_id FROM user_active_story WHERE user_id = $1', [user.id]);
  const bid = r.rows.length && r.rows[0].story_id ? r.rows[0].story_id : null;
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ broadcastId: bid }));
}

/** POST /api/broadcasts/active  body: { broadcastId: string | null } */
async function handleActiveBroadcastPost(req, res) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  let body;
  try {
    body = await readJsonBody(req, MAX_BROADCAST_META_BYTES);
  } catch (e) {
    return json(res, 400, { error: 'Invalid JSON' });
  }
  const raw = body.broadcastId;
  if (raw == null || raw === '') {
    if (dbDriver.isOracle()) {
      await getPool().query(
        `MERGE INTO user_active_story t
         USING (SELECT $1 AS user_id FROM dual) s
         ON (t.user_id = s.user_id)
         WHEN MATCHED THEN UPDATE SET t.story_id = NULL
         WHEN NOT MATCHED THEN INSERT (user_id, story_id) VALUES ($1, NULL)`,
        [user.id]
      );
    } else {
      await getPool().query(
        `INSERT INTO user_active_story (user_id, story_id) VALUES ($1, NULL)
         ON CONFLICT (user_id) DO UPDATE SET story_id = NULL`,
        [user.id]
      );
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, broadcastId: null }));
  }
  const bid = safeBroadcastId(raw);
  if (!(await assertBroadcast(user.id, bid))) return json(res, 404, { error: 'Story not found' });
  if (dbDriver.isOracle()) {
    await getPool().query(
      `MERGE INTO user_active_story t
       USING (SELECT $1 AS user_id, $2 AS story_id FROM dual) s
       ON (t.user_id = s.user_id)
       WHEN MATCHED THEN UPDATE SET t.story_id = s.story_id
       WHEN NOT MATCHED THEN INSERT (user_id, story_id) VALUES (s.user_id, s.story_id)`,
      [user.id, bid]
    );
  } else {
    await getPool().query(
      `INSERT INTO user_active_story (user_id, story_id) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET story_id = EXCLUDED.story_id`,
      [user.id, bid]
    );
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, broadcastId: bid }));
}

// ── /api/story-bundles (PostgreSQL/Oracle): same JSON shape as file routes; scoped to session user. ──

function parseSceneIdsColumn(raw) {
  if (raw == null) return [];
  if (Array.isArray(raw)) return raw.map((x) => String(x));
  if (typeof raw === 'string') {
    try {
      const j = JSON.parse(raw);
      return Array.isArray(j) ? j.map((x) => String(x)) : [];
    } catch (_) {
      return [];
    }
  }
  return [];
}

function _uuidLooksValid(s) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(s || '').trim());
}

function normalizeHomeSceneIdForDb(homeSceneId, sceneIds) {
  if (homeSceneId == null || String(homeSceneId).trim() === '') return null;
  const s = String(homeSceneId).trim();
  if (!_uuidLooksValid(s)) return null;
  if (sceneIds.length && !sceneIds.includes(s)) return null;
  return s;
}

/** Oracle (and some drivers) return JSON columns as string or Buffer; PG often returns objects. */
function dbJsonToObject(val) {
  if (val == null) return {};
  if (typeof val === 'object' && !Buffer.isBuffer(val)) return val;
  const s = Buffer.isBuffer(val) ? val.toString('utf8') : String(val);
  try {
    const j = JSON.parse(s);
    return j && typeof j === 'object' ? j : {};
  } catch (_) {
    return {};
  }
}

function storyRowToBundleJson(row) {
  const base = Object.assign({}, dbJsonToObject(row.payload));
  const sceneIds = parseSceneIdsColumn(row.scene_ids);
  const updatedAt = row.updated_at
    ? row.updated_at instanceof Date
      ? row.updated_at.toISOString()
      : String(row.updated_at)
    : null;
  return Object.assign({}, base, {
    id: row.id,
    name: row.name,
    sceneIds,
    homeSceneId: row.home_scene_id != null ? String(row.home_scene_id) : null,
    updatedAt
  });
}

function splitIncomingBundleForStoryTable(bundle) {
  if (!bundle || typeof bundle !== 'object') throw new Error('Invalid bundle');
  const id = safeBroadcastId(bundle.id);
  const vn = validatedDisplayName(bundle.name);
  if (!vn.ok) throw new Error(vn.error);
  const sceneIds = Array.isArray(bundle.sceneIds)
    ? bundle.sceneIds.map((x) => String(x).trim()).filter(Boolean)
    : [];
  let homeSceneId = null;
  if (bundle.homeSceneId != null && String(bundle.homeSceneId).trim() !== '') {
    homeSceneId = String(bundle.homeSceneId).trim();
  }
  const skip = new Set(['id', 'name', 'sceneIds', 'homeSceneId', 'updatedAt', 'createdAt']);
  const payload = {};
  Object.keys(bundle).forEach((k) => {
    if (!skip.has(k)) payload[k] = bundle[k];
  });
  return { id, name: vn.name, sceneIds, homeSceneId, payload };
}

function storyRowToListItem(row) {
  const payload = dbJsonToObject(row.payload);
  const slots = Array.isArray(payload.slots) ? payload.slots : [];
  const filled = slots.filter((x) => x && typeof x === 'object').length;
  const sceneCount = row.scene_count != null ? Number(row.scene_count) || 0 : 0;
  const updatedAt = row.updated_at
    ? row.updated_at instanceof Date
      ? row.updated_at.toISOString()
      : String(row.updated_at)
    : null;
  const vis = Math.max(1, Math.min(12, Number(payload.visibleSlotCount) || 12));
  const storyForThumb = Object.assign({}, payload, {
    id: row.id,
    sceneIds: parseSceneIdsColumn(row.scene_ids)
  });
  let thumbnailUrl = null;
  try {
    const thumbObj = dbJsonToObject(row.thumb_scene_payload);
    const thumbForUrl = Object.keys(thumbObj).length ? thumbObj : null;
    thumbnailUrl = computeStoryCardThumbnailUrl(storyForThumb, thumbForUrl);
  } catch (_) {
    thumbnailUrl = null;
  }
  return {
    id: row.id,
    name: row.name,
    updatedAt,
    homeSceneId: row.home_scene_id != null ? String(row.home_scene_id) : null,
    thumbnailSceneId:
      payload.thumbnailSceneId != null && String(payload.thumbnailSceneId).trim() !== ''
        ? String(payload.thumbnailSceneId).trim()
        : null,
    visibleSlotCount: vis,
    homeName: payload.home && payload.home.name ? String(payload.home.name) : '',
    slotCount: filled,
    sceneCount,
    thumbnailUrl
  };
}

async function handleStoryBundlesListDb(req, res) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  const sqlOracle = `SELECT s.id, s.name, s.payload, s.scene_ids, s.home_scene_id, s.updated_at,
            (SELECT COUNT(*) FROM scenes c WHERE c.user_id = s.user_id AND c.story_id = s.id) AS scene_count,
            COALESCE(
              (SELECT c.payload FROM scenes c
               WHERE c.user_id = s.user_id AND c.story_id = s.id
                 AND NULLIF(TRIM(JSON_VALUE(s.payload, '$.thumbnailSceneId'
                   RETURNING VARCHAR2(4000) NULL ON ERROR NULL ON EMPTY)), '') IS NOT NULL
                 AND c.id = NULLIF(TRIM(JSON_VALUE(s.payload, '$.thumbnailSceneId'
                   RETURNING VARCHAR2(4000) NULL ON ERROR NULL ON EMPTY)), '')
               FETCH FIRST 1 ROWS ONLY),
              (SELECT c.payload FROM scenes c
               WHERE c.user_id = s.user_id AND c.story_id = s.id
                 AND NULLIF(TRIM(JSON_VALUE(s.payload, '$.quickSlots."1"'
                   RETURNING VARCHAR2(4000) NULL ON ERROR NULL ON EMPTY)), '') IS NOT NULL
                 AND c.id = NULLIF(TRIM(JSON_VALUE(s.payload, '$.quickSlots."1"'
                   RETURNING VARCHAR2(4000) NULL ON ERROR NULL ON EMPTY)), '')
               FETCH FIRST 1 ROWS ONLY),
              (SELECT c.payload FROM scenes c
               WHERE c.user_id = s.user_id AND c.story_id = s.id
                 AND JSON_EXISTS(s.scene_ids, '$[0]')
                 AND c.id = JSON_VALUE(s.scene_ids, '$[0]'
                   RETURNING VARCHAR2(4000) NULL ON ERROR NULL ON EMPTY)
               FETCH FIRST 1 ROWS ONLY),
              (SELECT c.payload FROM scenes c
               WHERE c.user_id = s.user_id AND c.story_id = s.id
               ORDER BY c.updated_at DESC NULLS LAST
               FETCH FIRST 1 ROWS ONLY)
            ) AS thumb_scene_payload
     FROM stories s WHERE s.user_id = $1 ORDER BY s.updated_at DESC`;
  const sqlPg = `SELECT s.id, s.name, s.payload, s.scene_ids, s.home_scene_id, s.updated_at,
            (SELECT COUNT(*) FROM scenes c WHERE c.user_id = s.user_id AND c.story_id = s.id) AS scene_count,
            COALESCE(
              (SELECT c.payload FROM scenes c
               WHERE c.user_id = s.user_id AND c.story_id = s.id
                 AND NULLIF(BTRIM(s.payload->>'thumbnailSceneId'), '') IS NOT NULL
                 AND c.id::text = NULLIF(BTRIM(s.payload->>'thumbnailSceneId'), '')
               LIMIT 1),
              (SELECT c.payload FROM scenes c
               WHERE c.user_id = s.user_id AND c.story_id = s.id
                 AND NULLIF(BTRIM(s.payload#>>'{quickSlots,1}'), '') IS NOT NULL
                 AND c.id::text = NULLIF(BTRIM(s.payload#>>'{quickSlots,1}'), '')
               LIMIT 1),
              (SELECT c.payload FROM scenes c
               WHERE c.user_id = s.user_id AND c.story_id = s.id
                 AND jsonb_typeof(COALESCE(s.scene_ids, '[]'::jsonb)) = 'array'
                 AND jsonb_array_length(COALESCE(s.scene_ids, '[]'::jsonb)) > 0
                 AND c.id::text = (s.scene_ids->>0)
               LIMIT 1),
              (SELECT c.payload FROM scenes c
               WHERE c.user_id = s.user_id AND c.story_id = s.id
               ORDER BY c.updated_at DESC NULLS LAST
               LIMIT 1)
            ) AS thumb_scene_payload
     FROM stories s WHERE s.user_id = $1 ORDER BY s.updated_at DESC`;
  const r = await getPool().query(dbDriver.isOracle() ? sqlOracle : sqlPg, [user.id]);
  const out = r.rows.map((row) => storyRowToListItem(row));
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(out));
}

async function handleStoryBundleGetDb(req, res, idRaw) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  const bid = safeBroadcastId(idRaw);
  const row = await assertBroadcast(user.id, bid);
  if (!row) return json(res, 404, { error: 'Not found' });
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(storyRowToBundleJson(row)));
}

async function handleStoryBundleSaveDb(req, res) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'POST only' }));
  }
  let bundle;
  try {
    bundle = await readJsonBody(req, MAX_BROADCAST_BODY_BYTES);
  } catch (e) {
    if (e.message === 'PAYLOAD_TOO_LARGE') return json(res, 413, { error: 'Payload too large' });
    return json(res, 400, { error: 'Invalid JSON' });
  }
  let split;
  try {
    split = splitIncomingBundleForStoryTable(bundle);
  } catch (e) {
    return json(res, 400, { error: e.message || 'Invalid bundle' });
  }
  const bid = split.id;
  const existing = await assertBroadcast(user.id, bid);
  const homeUuid = normalizeHomeSceneIdForDb(split.homeSceneId, split.sceneIds);
  const sceneIdsJson = JSON.stringify(split.sceneIds);
  const payloadJson = JSON.stringify(split.payload);

  if (!existing) {
    const dup = await getPool().query(
      `SELECT 1 FROM stories WHERE user_id = $1 AND lower(trim(name)) = lower(trim($2)) LIMIT 1`,
      [user.id, split.name]
    );
    if (dup.rows.length) return json(res, 409, { error: 'A story with this name already exists' });
    try {
      await getPool().query(
        `INSERT INTO stories (id, user_id, name, payload, scene_ids, home_scene_id, updated_at)
         VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, now())`,
        [bid, user.id, split.name, payloadJson, sceneIdsJson, homeUuid]
      );
    } catch (e) {
      if (dbDriver.isUniqueViolation(e)) return json(res, 409, { error: 'Story id already exists' });
      console.error('[story-bundle save]', e.message);
      return json(res, 500, { error: 'Save failed' });
    }
    await syncBroadcastSceneIds(user.id, bid);
    return json(res, 200, { ok: true, id: bid });
  }

  const dup2 = await getPool().query(
    `SELECT 1 FROM stories WHERE user_id = $1 AND id <> $2 AND lower(trim(name)) = lower(trim($3)) LIMIT 1`,
    [user.id, bid, split.name]
  );
  if (dup2.rows.length) return json(res, 409, { error: 'A story with this name already exists' });
  await getPool().query(
    `UPDATE stories SET name = $2, payload = $3::jsonb, scene_ids = $4::jsonb, home_scene_id = $5, updated_at = now()
     WHERE user_id = $1 AND id = $6`,
    [user.id, split.name, payloadJson, sceneIdsJson, homeUuid, bid]
  );
  await syncBroadcastSceneIds(user.id, bid);
  return json(res, 200, { ok: true, id: bid });
}

async function handleStoryBundlePatchDb(req, res, idRaw) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'PATCH' && req.method !== 'PUT') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  const bid = safeBroadcastId(idRaw);
  const row = await assertBroadcast(user.id, bid);
  if (!row) return json(res, 404, { error: 'Not found' });
  let body;
  try {
    body = await readJsonBody(req, MAX_BROADCAST_BODY_BYTES);
  } catch (e) {
    if (e.message === 'PAYLOAD_TOO_LARGE') return json(res, 413, { error: 'Payload too large' });
    return json(res, 400, { error: 'Invalid JSON' });
  }
  const hasName = body.name != null;
  const hasThumb = Object.prototype.hasOwnProperty.call(body, 'thumbnailSceneId');
  if (!hasName && !hasThumb) return json(res, 400, { error: 'Nothing to update' });
  let nextPayload = row.payload && typeof row.payload === 'object' ? Object.assign({}, row.payload) : {};
  let nextName = row.name;
  if (hasName) {
    const vn = validatedDisplayName(body.name);
    if (!vn.ok) return json(res, 400, { error: vn.error });
    const dup = await getPool().query(
      `SELECT 1 FROM stories WHERE user_id = $1 AND id <> $2 AND lower(trim(name)) = lower(trim($3)) LIMIT 1`,
      [user.id, bid, vn.name]
    );
    if (dup.rows.length) return json(res, 409, { error: 'A story with this name already exists' });
    nextName = vn.name;
  }
  if (hasThumb) {
    if (body.thumbnailSceneId == null || body.thumbnailSceneId === '') {
      delete nextPayload.thumbnailSceneId;
    } else {
      const ts = String(body.thumbnailSceneId).trim();
      const scene = await assertSceneInBroadcast(user.id, bid, ts);
      if (!scene) return json(res, 400, { error: 'Invalid thumbnail scene' });
      nextPayload.thumbnailSceneId = ts;
    }
  }
  await getPool().query(
    `UPDATE stories SET name = $2, payload = $3::jsonb, updated_at = now() WHERE user_id = $1 AND id = $4`,
    [user.id, nextName, JSON.stringify(nextPayload), bid]
  );
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(
    JSON.stringify({
      ok: true,
      id: bid,
      name: nextName,
      thumbnailSceneId: nextPayload.thumbnailSceneId != null ? nextPayload.thumbnailSceneId : null
    })
  );
}

async function handleStoryBundleDeleteDb(req, res, idRaw) {
  return handleBroadcastDelete(req, res, idRaw);
}

async function handleStoryBundleScenesListDb(req, res, storyIdRaw) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  const bid = safeBroadcastId(storyIdRaw);
  const storyRow = await assertBroadcast(user.id, bid);
  if (!storyRow) return json(res, 404, { error: 'Not found' });
  const r = await getPool().query(
    `SELECT c.id, c.name, c.payload, c.created_at, c.updated_at
     FROM scenes c
     WHERE c.user_id = $1 AND c.story_id = $2`,
    [user.id, bid]
  );
  let order = parseSceneIdsColumn(storyRow.scene_ids);
  const index = new Map();
  order.forEach((id, i) => index.set(String(id), i));
  const rows = r.rows.slice().sort((a, b) => {
    const ia = index.has(String(a.id)) ? index.get(String(a.id)) : 1e9;
    const ib = index.has(String(b.id)) ? index.get(String(b.id)) : 1e9;
    if (ia !== ib) return ia - ib;
    const ta = a.created_at ? new Date(a.created_at).getTime() : 0;
    const tb = b.created_at ? new Date(b.created_at).getTime() : 0;
    return ta - tb;
  });
  const out = rows.map((row) => ({
    id: String(row.id),
    name: row.name,
    is_home: false,
    updated_at: row.updated_at
      ? row.updated_at instanceof Date
        ? row.updated_at.toISOString()
        : String(row.updated_at)
      : null
  }));
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(out));
}

async function handleStoryBundleSceneCreateDb(req, res, storyIdRaw) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  const bid = safeBroadcastId(storyIdRaw);
  if (!(await assertBroadcast(user.id, bid))) return json(res, 404, { error: 'Not found' });
  let body;
  try {
    body = await readJsonBody(req, MAX_SCENE_PAYLOAD_BYTES);
  } catch (e) {
    if (e.message === 'PAYLOAD_TOO_LARGE') return json(res, 413, { error: 'Payload too large' });
    return json(res, 400, { error: 'Invalid JSON' });
  }
  const vn = validatedDisplayName(body.name);
  if (!vn.ok) return json(res, 400, { error: vn.error });
  const name = vn.name;
  const dupCreate = await getPool().query(
    `SELECT 1 FROM scenes
     WHERE user_id = $1 AND story_id = $2 AND lower(trim(name)) = lower(trim($3))
     LIMIT 1`,
    [user.id, bid, name]
  );
  if (dupCreate.rows.length) return json(res, 409, { error: 'A scene with this name already exists in this story' });
  const payload = body.payload != null && typeof body.payload === 'object' ? body.payload : {};
  const cnt = await getPool().query(
    'SELECT COUNT(*) AS n FROM scenes WHERE user_id = $1 AND story_id = $2',
    [user.id, bid]
  );
  const totalScenes = cnt.rows[0] && Number(cnt.rows[0].n) ? Number(cnt.rows[0].n) : 0;
  const maxScenes = maxScenesAllowedForDbUser(user);
  if (totalScenes >= maxScenes) {
    return json(res, 400, {
      error: 'Scene limit reached (max ' + String(maxScenes) + ' scenes per story)'
    });
  }
  const sceneId = crypto.randomUUID();
  await getPool().query(
    `INSERT INTO scenes (id, user_id, story_id, name, payload, updated_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, now())`,
    [sceneId, user.id, bid, name, JSON.stringify(payload)]
  );
  await syncBroadcastSceneIds(user.id, bid);
  const ins = await getPool().query(
    `SELECT id, name, payload FROM scenes WHERE user_id = $1 AND id = $2`,
    [user.id, sceneId]
  );
  const s = ins.rows[0];
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(
    JSON.stringify({
      ok: true,
      scene: { id: String(s.id), name: s.name, payload: s.payload || {} }
    })
  );
}

async function handleStoryBundleSceneGetDb(req, res, storyIdRaw, sceneIdRaw) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  const bid = safeBroadcastId(storyIdRaw);
  const sceneId = String(sceneIdRaw || '').trim();
  if (!sceneId) return json(res, 400, { error: 'Invalid scene' });
  const row = await assertSceneInBroadcast(user.id, bid, sceneId);
  if (!row) return json(res, 404, { error: 'Not found' });
  const updatedAt = row.updated_at
    ? row.updated_at instanceof Date
      ? row.updated_at.toISOString()
      : String(row.updated_at)
    : null;
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(
    JSON.stringify({
      id: String(row.id),
      name: row.name,
      payload: row.payload || {},
      updated_at: updatedAt
    })
  );
}

async function handleStoryBundleScenePatchDb(req, res, storyIdRaw, sceneIdRaw) {
  await handleBroadcastScenePatch(req, res, storyIdRaw, sceneIdRaw);
}

async function handleStoryBundleSceneDeleteDb(req, res, storyIdRaw, sceneIdRaw) {
  await handleBroadcastSceneDelete(req, res, storyIdRaw, sceneIdRaw);
}

async function handleStoryBundleDuplicateDb(req, res, sourceIdRaw) {
  addSecurityHeaders(res);
  const user = await getSessionUser(req);
  if (!requireUser(res, user)) return;
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'POST only' }));
  }
  const sourceBid = safeBroadcastId(sourceIdRaw);
  const storyRow = await assertBroadcast(user.id, sourceBid);
  if (!storyRow) return json(res, 404, { error: 'Not found' });
  let body = {};
  try {
    body = await readJsonBody(req, MAX_BROADCAST_BODY_BYTES);
  } catch (e) {
    if (e.message === 'PAYLOAD_TOO_LARGE') return json(res, 413, { error: 'Payload too large' });
    return json(res, 400, { error: 'Invalid JSON' });
  }
  let requestedName = null;
  let requestedDefaultBasemap = null;
  let requestedMapboxStyleUrl = null;
  if (body && body.name != null && String(body.name).trim() !== '') requestedName = String(body.name).trim();
  if (body && body.defaultBasemap != null && String(body.defaultBasemap).trim() !== '') {
    const d = String(body.defaultBasemap).trim().toLowerCase();
    const allowed = new Set(['basemap', 'satellite', 'dark', 'light']);
    if (!allowed.has(d)) return json(res, 400, { error: 'Invalid defaultBasemap' });
    requestedDefaultBasemap = d;
  }
  if (body && body.mapboxStyleUrl != null && String(body.mapboxStyleUrl).trim() !== '') {
    const u = String(body.mapboxStyleUrl).trim();
    if (u.indexOf('mapbox://') === 0 || u.indexOf('https://') === 0) {
      requestedMapboxStyleUrl = u.slice(0, 2048);
    }
  }
  const newId = safeBroadcastId(
    'st_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10)
  );
  const fallbackBase = 'Copy of ' + String(storyRow.name || 'Story').trim();
  const baseLabel = requestedName || fallbackBase;
  let dupName = baseLabel;
  let n = 2;
  let resolvedDupName = '';
  for (;;) {
    const vn = validatedDisplayName(dupName);
    if (!vn.ok) return json(res, 400, { error: vn.error });
    const dup = await getPool().query(
      `SELECT 1 FROM stories WHERE user_id = $1 AND lower(trim(name)) = lower(trim($2)) LIMIT 1`,
      [user.id, vn.name]
    );
    if (!dup.rows.length) {
      resolvedDupName = vn.name;
      break;
    }
    dupName = baseLabel + ' (' + n + ')';
    n++;
  }

  const scenes = await getPool().query(
    `SELECT id, name, payload FROM scenes WHERE user_id = $1 AND story_id = $2`,
    [user.id, sourceBid]
  );
  const order = parseSceneIdsColumn(storyRow.scene_ids);
  const byId = new Map(scenes.rows.map((r) => [String(r.id), r]));
  const orderedRows = [];
  order.forEach((id) => {
    const r0 = byId.get(String(id));
    if (r0) orderedRows.push(r0);
  });
  scenes.rows.forEach((r0) => {
    if (!orderedRows.find((x) => String(x.id) === String(r0.id))) orderedRows.push(r0);
  });

  const idMap = {};
  const newSceneIds = [];
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const payloadSrc = storyRow.payload && typeof storyRow.payload === 'object' ? Object.assign({}, storyRow.payload) : {};
    payloadSrc.slots = Array.from({ length: 12 }, () => null);
    delete payloadSrc.homeScenePayload;
    if (requestedDefaultBasemap) {
      Object.assign(payloadSrc, { defaultBasemap: requestedDefaultBasemap });
      const d = String(requestedDefaultBasemap).trim().toLowerCase();
      const type =
        d === 'satellite' || d === 'sat'
          ? 'satellite'
          : d === 'dark'
            ? 'dark'
            : d === 'light'
              ? 'light'
              : 'basemap';
      const prevEnv =
        payloadSrc.basemapEnvelope && typeof payloadSrc.basemapEnvelope === 'object' ? payloadSrc.basemapEnvelope : {};
      const prevTbs =
        prevEnv.touchBasemapSettings && typeof prevEnv.touchBasemapSettings === 'object'
          ? prevEnv.touchBasemapSettings
          : {};
      const prevBm = prevTbs.basemap && typeof prevTbs.basemap === 'object' ? prevTbs.basemap : {};
      const nextBm = Object.assign({}, prevBm, { type });
      if (type === 'basemap' && requestedMapboxStyleUrl) {
        nextBm.mapboxStyleUrl = requestedMapboxStyleUrl;
      } else if (type !== 'basemap') {
        delete nextBm.mapboxStyleUrl;
      }
      payloadSrc.basemapEnvelope = Object.assign({}, prevEnv, {
        touchBasemapSettings: Object.assign({}, prevTbs, {
          basemap: nextBm
        })
      });
    }
    await client.query(
      `INSERT INTO stories (id, user_id, name, payload, scene_ids, home_scene_id, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, '[]'::jsonb, NULL, now())`,
      [newId, user.id, resolvedDupName, JSON.stringify(payloadSrc)]
    );
    for (let i = 0; i < orderedRows.length; i++) {
      const sr = orderedRows[i];
      const newScid = crypto.randomUUID();
      idMap[String(sr.id)] = newScid;
      newSceneIds.push(newScid);
      await client.query(
        `INSERT INTO scenes (id, user_id, story_id, name, payload, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, now())`,
        [newScid, user.id, newId, sr.name, JSON.stringify(sr.payload || {})]
      );
    }
    await client.query(
      `UPDATE stories SET scene_ids = $3::jsonb, updated_at = now() WHERE user_id = $1 AND id = $2`,
      [user.id, newId, JSON.stringify(newSceneIds)]
    );
    let newHome = null;
    if (storyRow.home_scene_id && idMap[String(storyRow.home_scene_id)]) {
      newHome = idMap[String(storyRow.home_scene_id)];
    } else if (newSceneIds.length) {
      newHome = newSceneIds[0];
    }
    await client.query(
      `UPDATE stories SET home_scene_id = $3, updated_at = now() WHERE user_id = $1 AND id = $2`,
      [user.id, newId, newHome]
    );
    const qs = await client.query(
      'SELECT slot_index, scene_id FROM story_quick_slots WHERE user_id = $1 AND story_id = $2 ORDER BY slot_index',
      [user.id, sourceBid]
    );
    for (let i = 0; i < qs.rows.length; i++) {
      const slot = qs.rows[i];
      const nu = idMap[String(slot.scene_id)];
      if (!nu) continue;
      await client.query(
        `INSERT INTO story_quick_slots (user_id, story_id, slot_index, scene_id) VALUES ($1, $2, $3, $4)`,
        [user.id, newId, slot.slot_index, nu]
      );
    }
    const nextPayload = Object.assign({}, payloadSrc);
    if (storyRow.payload && storyRow.payload.quickSlots && typeof storyRow.payload.quickSlots === 'object') {
      const qsNew = {};
      Object.keys(storyRow.payload.quickSlots).forEach((k) => {
        const old = storyRow.payload.quickSlots[k];
        if (old == null || String(old).trim() === '') return;
        const nu = idMap[String(old)];
        if (nu) qsNew[k] = nu;
      });
      nextPayload.quickSlots = qsNew;
    }
    if (storyRow.payload && storyRow.payload.thumbnailSceneId && idMap[String(storyRow.payload.thumbnailSceneId)]) {
      nextPayload.thumbnailSceneId = idMap[String(storyRow.payload.thumbnailSceneId)];
    } else {
      delete nextPayload.thumbnailSceneId;
    }
    await client.query(
      `UPDATE stories SET payload = $3::jsonb, updated_at = now() WHERE user_id = $1 AND id = $2`,
      [user.id, newId, JSON.stringify(nextPayload)]
    );
    await client.query('COMMIT');
  } catch (e) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {}
    console.error('[story-bundle duplicate]', e.message);
    return json(res, 500, { error: 'Duplicate failed' });
  } finally {
    client.release();
  }
  return json(res, 200, { ok: true, id: newId, name: resolvedDupName });
}

/**
 * When the database is enabled, /api/story-bundles mirrors the file API but uses stories/scenes
 * for the logged-in user only (home page + scene panel file paths).
 */
function routeStoryBundleDbIfApplicable(req, res, bundleApiPath) {
  if (!bundleApiPath.startsWith('/api/story-bundles')) return false;

  if (bundleApiPath === '/api/story-bundles' && req.method === 'GET') {
    handleStoryBundlesListDb(req, res);
    return true;
  }
  if (bundleApiPath === '/api/story-bundles/save' && req.method === 'POST') {
    handleStoryBundleSaveDb(req, res);
    return true;
  }
  const storyBundleScenesMatch = bundleApiPath.match(/^\/api\/story-bundles\/([^/]+)\/scenes$/);
  if (storyBundleScenesMatch) {
    const sid = storyBundleScenesMatch[1];
    if (req.method === 'GET') {
      handleStoryBundleScenesListDb(req, res, sid);
      return true;
    }
    if (req.method === 'POST') {
      handleStoryBundleSceneCreateDb(req, res, sid);
      return true;
    }
  }
  const storyBundleSceneOneMatch = bundleApiPath.match(/^\/api\/story-bundles\/([^/]+)\/scenes\/([^/]+)$/);
  if (storyBundleSceneOneMatch) {
    const sid = storyBundleSceneOneMatch[1];
    const scid = storyBundleSceneOneMatch[2];
    if (req.method === 'GET') {
      handleStoryBundleSceneGetDb(req, res, sid, scid);
      return true;
    }
    if (req.method === 'PATCH' || req.method === 'PUT') {
      handleStoryBundleScenePatchDb(req, res, sid, scid);
      return true;
    }
    if (req.method === 'DELETE') {
      handleStoryBundleSceneDeleteDb(req, res, sid, scid);
      return true;
    }
  }
  const storyBundleDuplicateMatch = bundleApiPath.match(/^\/api\/story-bundles\/([^/]+)\/duplicate$/);
  if (storyBundleDuplicateMatch && req.method === 'POST') {
    handleStoryBundleDuplicateDb(req, res, storyBundleDuplicateMatch[1]);
    return true;
  }
  const storyBundleOneMatch = bundleApiPath.match(/^\/api\/story-bundles\/([^/]+)$/);
  if (storyBundleOneMatch) {
    const id = storyBundleOneMatch[1];
    if (req.method === 'GET') {
      handleStoryBundleGetDb(req, res, id);
      return true;
    }
    if (req.method === 'DELETE') {
      handleStoryBundleDeleteDb(req, res, id);
      return true;
    }
    if (req.method === 'PATCH' || req.method === 'PUT') {
      handleStoryBundlePatchDb(req, res, id);
      return true;
    }
  }

  json(res, 404, { error: 'Not found' });
  return true;
}

module.exports = {
  isEnabled,
  isTouchSignupDisabled,
  init,
  getPool,
  getSessionUser,
  requireUser,
  completeEntraSignInFromIdToken,
  handleAuthMe,
  handleUserMaxScenesPost,
  handleUserBasemapTemplatesList,
  handleUserBasemapTemplatesCreate,
  handleUserBasemapTemplatesOne,
  handleUserHomeBasemapStylesGet,
  handleUserHomeBasemapStylesPut,
  handleAuthRegister,
  handleAuthLogin,
  handleAuthLogout,
  handleAuthChangePassword,
  handleAuthTotpSetupStart,
  handleAuthTotpSetupConfirm,
  handleAuthTotpSetLoginRequired,
  handleAuthTotpRecoveryRegenerate,
  handleAuthResetWithTotp,
  handleAdminUserResetTotp,
  handleStoriesList,
  handleStoryFile,
  handleStorySave,
  handleStoryPromote,
  handleStoryDelete,
  handleStoriesDeleteAll,
  handleSlotsGet,
  handleSlotsPost,
  handleSlotAssign,
  handleHomeGet,
  handleHomePost,
  handleBroadcastList,
  handleBroadcastCreate,
  handleBroadcastGet,
  handleBroadcastPatch,
  handleBroadcastDelete,
  handleBroadcastScenesList,
  handleBroadcastSceneCreate,
  handleBroadcastSceneGet,
  handleBroadcastScenePatch,
  handleBroadcastSceneDelete,
  handleBroadcastHomePost,
  handleBroadcastQuickSlotsGet,
  handleBroadcastQuickSlotsPost,
  handleActiveBroadcastGet,
  handleActiveBroadcastPost,
  routeStoryBundleDbIfApplicable
};
