'use strict';

const entra = require('./touch-entra-config');
const touchDb = require('./touch-db');

const STATE_COOKIE = 'touch_entra_oauth_state';
const STATE_MAX_AGE_SEC = 600;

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

function addSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
}

function clearStateCookie(res) {
  const parts = [`${STATE_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (process.env.NODE_ENV === 'production') parts.push('Secure');
  const v = parts.join('; ');
  if (typeof res.appendHeader === 'function') res.appendHeader('Set-Cookie', v);
  else res.setHeader('Set-Cookie', v);
}

function setStateCookie(res, state) {
  const parts = [
    `${STATE_COOKIE}=${encodeURIComponent(state)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${STATE_MAX_AGE_SEC}`
  ];
  if (process.env.NODE_ENV === 'production') parts.push('Secure');
  const v = parts.join('; ');
  if (typeof res.appendHeader === 'function') res.appendHeader('Set-Cookie', v);
  else res.setHeader('Set-Cookie', v);
}

/**
 * GET /api/auth/entra/start — redirect to Microsoft login.
 */
function handleEntraStart(req, res) {
  addSecurityHeaders(res);
  if (!touchDb.isEnabled()) {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Database authentication is not enabled (set DATABASE_URL).' }));
  }
  if (!entra.isConfigured()) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Entra SSO is not configured on this server.' }));
  }
  const crypto = require('crypto');
  const state = crypto.randomBytes(24).toString('hex');
  setStateCookie(res, state);
  res.writeHead(302, { Location: entra.buildAuthorizeUrl(state) });
  res.end();
}

/**
 * GET /api/auth/entra/callback?code=&state=
 */
async function handleEntraCallback(req, res) {
  addSecurityHeaders(res);
  if (!touchDb.isEnabled()) {
    res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end('<p>Database authentication is not enabled.</p>');
  }
  if (!entra.isConfigured()) {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end('<p>Entra SSO is not configured.</p>');
  }

  const host = req.headers.host || 'localhost';
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || 'http';
  const u = new URL(req.url || '/', `${proto}://${host}`);
  const code = u.searchParams.get('code');
  const state = u.searchParams.get('state');
  const err = u.searchParams.get('error');
  const errDesc = u.searchParams.get('error_description');

  if (err) {
    clearStateCookie(res);
    res.writeHead(302, {
      Location: '/pages/login.html?sso_error=' + encodeURIComponent(errDesc || err || 'access_denied')
    });
    return res.end();
  }

  const cookies = parseCookies(req);
  const expected = cookies[STATE_COOKIE];
  if (!state || !expected || state !== expected) {
    clearStateCookie(res);
    res.writeHead(302, { Location: '/pages/login.html?sso_error=' + encodeURIComponent('invalid_state') });
    return res.end();
  }

  if (!code) {
    clearStateCookie(res);
    res.writeHead(302, { Location: '/pages/login.html?sso_error=' + encodeURIComponent('missing_code') });
    return res.end();
  }

  const body = new URLSearchParams({
    client_id: entra.getClientId(),
    client_secret: entra.getClientSecret(),
    grant_type: 'authorization_code',
    code,
    redirect_uri: entra.getRedirectUri()
  });

  let tok;
  try {
    const tr = await fetch(entra.tokenEndpoint(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    });
    tok = await tr.json().catch(() => ({}));
    if (!tr.ok || !tok.id_token) {
      const msg = (tok && (tok.error_description || tok.error)) || 'token_exchange_failed';
      res.writeHead(302, { Location: '/pages/login.html?sso_error=' + encodeURIComponent(String(msg).slice(0, 200)) });
      return res.end();
    }
  } catch (e) {
    res.writeHead(302, {
      Location: '/pages/login.html?sso_error=' + encodeURIComponent('network_error')
    });
    return res.end();
  }

  clearStateCookie(res);
  await touchDb.completeEntraSignInFromIdToken(res, tok.id_token);
}

module.exports = {
  handleEntraStart,
  handleEntraCallback
};
