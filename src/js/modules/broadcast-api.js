/**
 * PostgreSQL "broadcast" (show) + scene REST helpers. Server routes exist only when DATABASE_URL is set.
 */
(function (global) {
  const BASE = '/api/broadcasts';

  function fetchJson(path, init) {
    return fetch(path, Object.assign({ credentials: 'same-origin', cache: 'no-store' }, init || {}));
  }

  function sceneCreateHeaders() {
    const headers = { 'Content-Type': 'application/json' };
    try {
      if (typeof global.TOUCH_getClientMaxScenesPerStoryForApi === 'function') {
        headers['X-Touch-Max-Scenes-Per-Story'] = global.TOUCH_getClientMaxScenesPerStoryForApi();
      }
    } catch (_) {}
    return headers;
  }

  async function listBroadcasts() {
    const r = await fetchJson(BASE);
    const data = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data };
  }

  async function createBroadcast(body) {
    const r = await fetchJson(BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    });
    const data = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data };
  }

  async function getBroadcast(id) {
    const r = await fetchJson(BASE + '/' + encodeURIComponent(id));
    const data = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data };
  }

  async function patchBroadcast(id, body) {
    const r = await fetchJson(BASE + '/' + encodeURIComponent(id), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    });
    const data = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data };
  }

  async function deleteBroadcast(id) {
    const r = await fetchJson(BASE + '/' + encodeURIComponent(id), { method: 'DELETE' });
    const data = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data };
  }

  async function listScenes(broadcastId) {
    const r = await fetchJson(BASE + '/' + encodeURIComponent(broadcastId) + '/scenes');
    const data = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data };
  }

  async function createScene(broadcastId, body) {
    const r = await fetchJson(BASE + '/' + encodeURIComponent(broadcastId) + '/scenes', {
      method: 'POST',
      headers: sceneCreateHeaders(),
      body: JSON.stringify(body || {})
    });
    const data = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data };
  }

  async function getScene(broadcastId, sceneId) {
    const r = await fetchJson(BASE + '/' + encodeURIComponent(broadcastId) + '/scenes/' + encodeURIComponent(sceneId));
    const data = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data };
  }

  async function patchScene(broadcastId, sceneId, body) {
    const r = await fetchJson(BASE + '/' + encodeURIComponent(broadcastId) + '/scenes/' + encodeURIComponent(sceneId), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    });
    const data = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data };
  }

  async function deleteScene(broadcastId, sceneId) {
    const r = await fetchJson(BASE + '/' + encodeURIComponent(broadcastId) + '/scenes/' + encodeURIComponent(sceneId), {
      method: 'DELETE'
    });
    const data = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data };
  }

  async function postHome(broadcastId, sceneId) {
    const r = await fetchJson(BASE + '/' + encodeURIComponent(broadcastId) + '/home', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sceneId: sceneId == null || sceneId === '' ? null : sceneId })
    });
    const data = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data };
  }

  async function getQuickSlots(broadcastId) {
    const r = await fetchJson(BASE + '/' + encodeURIComponent(broadcastId) + '/quick-slots');
    const data = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data };
  }

  async function postQuickSlots(broadcastId, slots) {
    const r = await fetchJson(BASE + '/' + encodeURIComponent(broadcastId) + '/quick-slots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slots: slots || {} })
    });
    const data = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data };
  }

  async function getActiveBroadcast() {
    const r = await fetchJson(BASE + '/active');
    const data = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data };
  }

  async function setActiveBroadcast(broadcastId) {
    const r = await fetchJson(BASE + '/active', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ broadcastId: broadcastId == null ? null : broadcastId })
    });
    const data = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data };
  }

  global.touchBroadcastApi = {
    listBroadcasts,
    createBroadcast,
    getBroadcast,
    patchBroadcast,
    deleteBroadcast,
    listScenes,
    createScene,
    getScene,
    patchScene,
    deleteScene,
    postHome,
    getQuickSlots,
    postQuickSlots,
    getActiveBroadcast,
    setActiveBroadcast
  };
})(typeof window !== 'undefined' ? window : globalThis);
