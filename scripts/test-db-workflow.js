#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * End-to-end DB workflow test for stories/scenes/home/slots.
 *
 * Usage:
 *   npm run test:workflow:db
 *
 * Optional env:
 *   TOUCH_BASE_URL=http://localhost:5502
 *   TOUCH_TEST_EMAIL=qa_workflow@example.com
 *   TOUCH_TEST_PASSWORD=supersecret123
 */

const crypto = require('crypto');

const BASE_URL = String(process.env.TOUCH_BASE_URL || 'http://localhost:5502').replace(/\/+$/, '');
const TEST_EMAIL =
  String(process.env.TOUCH_TEST_EMAIL || `qa_${Date.now()}_${Math.random().toString(36).slice(2, 8)}@example.com`).toLowerCase();
const TEST_PASSWORD = String(process.env.TOUCH_TEST_PASSWORD || 'supersecret123');

let cookieHeader = '';

function logStep(name) {
  console.log(`\n[STEP] ${name}`);
}

function pass(msg) {
  console.log(`  PASS: ${msg}`);
}

function fail(msg) {
  throw new Error(msg);
}

function base32Decode(input) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = String(input || '').toUpperCase().replace(/=+$/, '').replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) continue;
    bits += idx.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

function totpCode(secretBase32, digits = 6, stepSeconds = 30, nowMs = Date.now()) {
  const key = base32Decode(secretBase32);
  const counter = Math.floor((nowMs / 1000) / stepSeconds);
  const msg = Buffer.alloc(8);
  let c = counter;
  for (let i = 7; i >= 0; i -= 1) {
    msg[i] = c & 0xff;
    c = Math.floor(c / 256);
  }
  const hmac = crypto.createHmac('sha1', key).update(msg).digest();
  const off = hmac[hmac.length - 1] & 0x0f;
  const bin = ((hmac[off] & 0x7f) << 24)
    | ((hmac[off + 1] & 0xff) << 16)
    | ((hmac[off + 2] & 0xff) << 8)
    | (hmac[off + 3] & 0xff);
  const mod = 10 ** Number(digits || 6);
  return String(bin % mod).padStart(Number(digits || 6), '0');
}

function extractCookies(headers) {
  if (!headers) return [];
  const getter = headers.getSetCookie;
  if (typeof getter === 'function') return getter.call(headers) || [];
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

function mergeCookieHeader(setCookieList) {
  const jar = new Map();
  if (cookieHeader) {
    cookieHeader.split(';').forEach((part) => {
      const idx = part.indexOf('=');
      if (idx > 0) jar.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
    });
  }
  setCookieList.forEach((sc) => {
    const first = String(sc || '').split(';')[0];
    const idx = first.indexOf('=');
    if (idx > 0) jar.set(first.slice(0, idx).trim(), first.slice(idx + 1).trim());
  });
  cookieHeader = Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

async function api(path, init = {}) {
  const headers = Object.assign({ 'Content-Type': 'application/json' }, init.headers || {});
  if (cookieHeader) headers.Cookie = cookieHeader;
  const res = await fetch(`${BASE_URL}${path}`, Object.assign({}, init, { headers }));
  mergeCookieHeader(extractCookies(res.headers));
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data };
}

function expectStatus(resp, expectedStatuses, context) {
  const ok = expectedStatuses.includes(resp.status);
  if (!ok) {
    fail(`${context} failed: expected status ${expectedStatuses.join('/')} got ${resp.status} body=${JSON.stringify(resp.data)}`);
  }
}

async function run() {
  console.log(`[INFO] Base URL: ${BASE_URL}`);
  console.log(`[INFO] Test user: ${TEST_EMAIL}`);

  logStep('Register / Login + complete mandatory TOTP setup');
  const reg = await api('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      email: TEST_EMAIL,
      password: TEST_PASSWORD,
      displayName: 'QA Workflow'
    })
  });
  expectStatus(reg, [201, 409], 'Register');
  let pendingTotpSecret = '';
  if (reg.status === 409) {
    const login = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: TEST_EMAIL, password: TEST_PASSWORD })
    });
    expectStatus(login, [200], 'Login');
    pass('Logged in existing user');
    pendingTotpSecret = String(login.data && login.data.totpEnrollment && login.data.totpEnrollment.secret || '');
  } else {
    pass('Registered new user');
    pendingTotpSecret = String(reg.data && reg.data.totpEnrollment && reg.data.totpEnrollment.secret || '');
  }

  const meBeforeTotp = await api('/api/auth/me', { method: 'GET' });
  expectStatus(meBeforeTotp, [200], 'Auth me (before TOTP completion)');
  if (meBeforeTotp.data && meBeforeTotp.data.authenticated) {
    pass('Account already had completed TOTP');
  } else {
    if (!pendingTotpSecret) {
      const startTotp = await api('/api/auth/totp/setup/start', { method: 'POST', body: JSON.stringify({}) });
      expectStatus(startTotp, [200], 'Start TOTP setup');
      pendingTotpSecret = String(startTotp.data && startTotp.data.secret || '');
    }
    if (!pendingTotpSecret) fail('Missing TOTP enrollment secret for setup confirmation');
    const confirmTotp = await api('/api/auth/totp/setup/confirm', {
      method: 'POST',
      body: JSON.stringify({ totpCode: totpCode(pendingTotpSecret) })
    });
    expectStatus(confirmTotp, [200], 'Confirm TOTP setup');
    pass('Completed mandatory TOTP setup');
  }

  const me = await api('/api/auth/me', { method: 'GET' });
  expectStatus(me, [200], 'Auth me');
  if (!me.data || !me.data.user || !me.data.user.id) fail('Auth me did not return a user');
  pass('Authenticated session is valid');

  logStep('Create story (broadcast)');
  const createStory = await api('/api/broadcasts', {
    method: 'POST',
    body: JSON.stringify({
      name: `QA Workflow Story ${Date.now()}`,
      payload: { visibleSlotCount: 6 }
    })
  });
  expectStatus(createStory, [200], 'Create story');
  const storyId = String(createStory.data && createStory.data.id || '').trim();
  if (!storyId) fail('Create story did not return story id');
  const autoHome = createStory.data && createStory.data.home_scene_id;
  if (autoHome != null && String(autoHome).trim() !== '') {
    fail('Create story should not auto-create a Home scene');
  }
  pass(`Created story ${storyId} (no default Home)`);

  logStep('Verify list broadcasts includes new story');
  const list1 = await api('/api/broadcasts', { method: 'GET' });
  expectStatus(list1, [200], 'List broadcasts');
  const storyRow = Array.isArray(list1.data) ? list1.data.find((r) => String(r.id) === storyId) : null;
  if (!storyRow) fail('Created story not found in list broadcasts');
  pass('Story is listed');

  logStep('Create scenes + duplicate create guard');
  const sceneAName = 'Scene Alpha';
  const sceneBName = 'Scene Beta';
  const createA = await api(`/api/broadcasts/${encodeURIComponent(storyId)}/scenes`, {
    method: 'POST',
    body: JSON.stringify({ name: sceneAName, payload: { id: 'alpha_payload' } })
  });
  expectStatus(createA, [200], 'Create scene A');
  const sceneAId = String(createA.data && createA.data.scene && createA.data.scene.id || '').trim();
  if (!sceneAId) fail('Create scene A did not return id');
  pass(`Created ${sceneAName}`);

  const createB = await api(`/api/broadcasts/${encodeURIComponent(storyId)}/scenes`, {
    method: 'POST',
    body: JSON.stringify({ name: sceneBName, payload: { id: 'beta_payload' } })
  });
  expectStatus(createB, [200], 'Create scene B');
  const sceneBId = String(createB.data && createB.data.scene && createB.data.scene.id || '').trim();
  if (!sceneBId) fail('Create scene B did not return id');
  pass(`Created ${sceneBName}`);

  const createDup = await api(`/api/broadcasts/${encodeURIComponent(storyId)}/scenes`, {
    method: 'POST',
    body: JSON.stringify({ name: sceneAName, payload: {} })
  });
  expectStatus(createDup, [409], 'Duplicate scene create');
  pass('Duplicate scene create blocked');

  logStep('Rename scene + duplicate rename guard');
  const renameA = await api(`/api/broadcasts/${encodeURIComponent(storyId)}/scenes/${encodeURIComponent(sceneAId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ name: 'Scene Gamma' })
  });
  expectStatus(renameA, [200], 'Rename scene A');
  pass('Scene rename works');

  const renameDup = await api(`/api/broadcasts/${encodeURIComponent(storyId)}/scenes/${encodeURIComponent(sceneAId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ name: sceneBName })
  });
  expectStatus(renameDup, [409], 'Duplicate scene rename');
  pass('Duplicate rename blocked');

  logStep('Legacy POST /home clears home_scene_id; list scenes has no is_home');
  const setHome = await api(`/api/broadcasts/${encodeURIComponent(storyId)}/home`, {
    method: 'POST',
    body: JSON.stringify({ sceneId: sceneBId })
  });
  expectStatus(setHome, [200], 'POST /home (legacy no-op for product home)');
  const homeInResp = setHome.data && setHome.data.homeSceneId;
  if (homeInResp != null && String(homeInResp).trim() !== '') {
    fail('Expected legacy /home response to omit home scene id');
  }
  pass('POST /home returns ok without assigning a home scene');

  const scenesAfterHome = await api(`/api/broadcasts/${encodeURIComponent(storyId)}/scenes`, { method: 'GET' });
  expectStatus(scenesAfterHome, [200], 'List scenes');
  const anyHome = Array.isArray(scenesAfterHome.data) && scenesAfterHome.data.some((s) => s && s.is_home);
  if (anyHome) fail('Expected is_home false for every scene');
  pass('List scenes never marks a dedicated home');

  logStep('Quick slots save/get');
  const setSlots = await api(`/api/broadcasts/${encodeURIComponent(storyId)}/quick-slots`, {
    method: 'POST',
    body: JSON.stringify({ slots: { '1': sceneAId } })
  });
  expectStatus(setSlots, [200], 'Set quick slots');
  const getSlots = await api(`/api/broadcasts/${encodeURIComponent(storyId)}/quick-slots`, { method: 'GET' });
  expectStatus(getSlots, [200], 'Get quick slots');
  if (!getSlots.data || String(getSlots.data['1'] || '') !== sceneAId) fail('Quick slots did not persist expected mapping');
  pass('Quick slots persist and round-trip');

  logStep('Active story set/get');
  const setActive = await api('/api/broadcasts/active', {
    method: 'POST',
    body: JSON.stringify({ broadcastId: storyId })
  });
  expectStatus(setActive, [200], 'Set active broadcast');
  const getActive = await api('/api/broadcasts/active', { method: 'GET' });
  expectStatus(getActive, [200], 'Get active broadcast');
  const activeId = String((getActive.data && getActive.data.broadcastId) || '');
  if (activeId !== storyId) fail(`Expected active broadcast ${storyId}, got ${activeId || '(empty)'}`);
  pass('Active story persisted');

  logStep('Delete scenes');
  const delB = await api(`/api/broadcasts/${encodeURIComponent(storyId)}/scenes/${encodeURIComponent(sceneBId)}`, {
    method: 'DELETE'
  });
  expectStatus(delB, [200], 'Delete scene B');
  pass('Scene B deleted');

  const delA = await api(`/api/broadcasts/${encodeURIComponent(storyId)}/scenes/${encodeURIComponent(sceneAId)}`, {
    method: 'DELETE'
  });
  expectStatus(delA, [200], 'Delete remaining scene');
  pass('Remaining scene delete works');

  logStep('Delete story + post-delete verification');
  const delStory = await api(`/api/broadcasts/${encodeURIComponent(storyId)}`, { method: 'DELETE' });
  expectStatus(delStory, [200], 'Delete story');
  pass('Story delete succeeded');

  const listAfterDelete = await api('/api/broadcasts', { method: 'GET' });
  expectStatus(listAfterDelete, [200], 'List broadcasts after delete');
  const existsAfterDelete = Array.isArray(listAfterDelete.data)
    && listAfterDelete.data.some((r) => String(r && r.id) === storyId);
  if (existsAfterDelete) fail('Deleted story still appears in list broadcasts');
  pass('Deleted story is removed from broadcasts list');

  const activeAfterDelete = await api('/api/broadcasts/active', { method: 'GET' });
  expectStatus(activeAfterDelete, [200], 'Get active after delete');
  const activeAfterDeleteId = String((activeAfterDelete.data && activeAfterDelete.data.broadcastId) || '');
  if (activeAfterDeleteId === storyId) fail('Deleted story still set as active');
  pass('Active broadcast no longer references deleted story');

  console.log('\n✅ DB workflow test completed successfully.');
}

run().catch((err) => {
  console.error('\n❌ DB workflow test failed.');
  console.error(err && err.stack ? err.stack : String(err));
  process.exitCode = 1;
});

