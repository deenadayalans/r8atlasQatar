'use strict';

/**
 * Microsoft Entra ID (Azure AD) OAuth2 / OIDC — optional SSO when env vars are set.
 *
 * Required for SSO:
 *   TOUCH_ENTRA_TENANT_ID   — Directory (tenant) ID
 *   TOUCH_ENTRA_CLIENT_ID   — Application (client) ID
 *   TOUCH_ENTRA_CLIENT_SECRET — Client secret (confidential app; server-side auth code flow)
 *
 * Optional:
 *   TOUCH_ENTRA_REDIRECT_URI — Must match Entra app registration (default: {TOUCH_PUBLIC_BASE_URL}/api/auth/entra/callback)
 *   TOUCH_PUBLIC_BASE_URL    — e.g. https://app.example.com (no trailing slash); used if REDIRECT_URI unset
 */

function trim(s) {
  return String(s == null ? '' : s).trim();
}

function isConfigured() {
  return !!(trim(process.env.TOUCH_ENTRA_TENANT_ID) && trim(process.env.TOUCH_ENTRA_CLIENT_ID) && trim(process.env.TOUCH_ENTRA_CLIENT_SECRET));
}

function getTenantId() {
  return trim(process.env.TOUCH_ENTRA_TENANT_ID);
}

function getClientId() {
  return trim(process.env.TOUCH_ENTRA_CLIENT_ID);
}

function getClientSecret() {
  return trim(process.env.TOUCH_ENTRA_CLIENT_SECRET);
}

function getRedirectUri() {
  const explicit = trim(process.env.TOUCH_ENTRA_REDIRECT_URI);
  if (explicit) return explicit;
  const base = trim(process.env.TOUCH_PUBLIC_BASE_URL);
  if (base) return `${base.replace(/\/+$/, '')}/api/auth/entra/callback`;
  const port = trim(process.env.PORT) || '5502';
  return `http://127.0.0.1:${port}/api/auth/entra/callback`;
}

function authorizeEndpoint() {
  const t = getTenantId();
  return `https://login.microsoftonline.com/${encodeURIComponent(t)}/oauth2/v2.0/authorize`;
}

function tokenEndpoint() {
  const t = getTenantId();
  return `https://login.microsoftonline.com/${encodeURIComponent(t)}/oauth2/v2.0/token`;
}

/**
 * @param {string} state — CSRF value (store in cookie and verify on callback)
 * @returns {string}
 */
function buildAuthorizeUrl(state) {
  const u = new URL(authorizeEndpoint());
  u.searchParams.set('client_id', getClientId());
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('redirect_uri', getRedirectUri());
  u.searchParams.set('response_mode', 'query');
  u.searchParams.set('scope', 'openid profile email offline_access');
  u.searchParams.set('state', state);
  return u.toString();
}

module.exports = {
  isConfigured,
  getTenantId,
  getClientId,
  getRedirectUri,
  buildAuthorizeUrl,
  tokenEndpoint,
  getClientSecret
};
