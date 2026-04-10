/**
 * Scenes for the active story: database (broadcast_scenes) or files (presets tagged with touchStoryBundleId).
 */
(function (global) {
  let _selectedSceneId = null;
  function _maxQuickSlotsNow() {
    try {
      if (typeof global.TOUCH_getEffectiveMaxScenesPerStory === 'function') {
        return Math.max(1, Math.min(12, global.TOUCH_getEffectiveMaxScenesPerStory()));
      }
    } catch (_) {}
    return 12;
  }

  function _status(msg) {
    const el = document.getElementById('scene-manager-status');
    if (el) el.textContent = msg || '';
  }

  function _esc(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/"/g, '&quot;');
  }

  function _activeStoryId() {
    if (global.__touchStoriesUseDatabase) return global.__touchActiveBroadcastId || global.__touchActiveStoryId || null;
    return global.__touchActiveStoryId || null;
  }

  async function _fetchBundleName(storyId) {
    if (!storyId) return '';
    try {
      if (global.__touchStoriesUseDatabase && global.touchBroadcastApi && typeof global.touchBroadcastApi.getBroadcast === 'function') {
        const r = await global.touchBroadcastApi.getBroadcast(storyId);
        if (r.ok && r.data && r.data.name != null) return String(r.data.name);
        return '';
      }
      const r = await fetch('/api/story-bundles/' + encodeURIComponent(storyId), { credentials: 'same-origin' });
      if (!r.ok) return '';
      const b = await r.json();
      return b && b.name ? String(b.name) : '';
    } catch (_) {
      return '';
    }
  }

  async function _saveSceneByStory(storyId, sceneId, payload, name) {
    if (!storyId || !sceneId) return { ok: false, status: 400, data: { error: 'Missing story/scene id' } };
    const resp = await fetch('/api/story-bundles/' + encodeURIComponent(storyId) + '/scenes/' + encodeURIComponent(sceneId), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ name: String(name || payload && payload.name || sceneId), payload })
    });
    const data = await resp.json().catch(() => ({}));
    return { ok: resp.ok, status: resp.status, data };
  }

  /** One row per touchStoryRole when the same bundle was applied more than once (legacy duplicates). */
  function _dedupeSceneRowsByRole(rows) {
    const sm = global.storyManager;
    const slots = typeof sm.getSlots === 'function' ? sm.getSlots() : [];
    const slotByNum = {};
    slots.forEach((r) => {
      const n = r && r.slot != null ? parseInt(r.slot, 10) : 0;
      if (n >= 1 && n <= _maxQuickSlotsNow() && r.storyId) slotByNum[n] = String(r.storyId);
    });
    function pickBetter(a, b, role) {
      if (/^p\d+$/.test(role)) {
        const n = parseInt(role.slice(1), 10);
        const want = slotByNum[n];
        if (want) {
          const am = String(a.id) === want;
          const bm = String(b.id) === want;
          if (am !== bm) return am ? a : b;
        }
      }
      return String(a.id) >= String(b.id) ? a : b;
    }
    const groups = new Map();
    const noRole = [];
    rows.forEach((row) => {
      const role = row.touchStoryRole ? String(row.touchStoryRole).toLowerCase() : '';
      if (!role) {
        noRole.push(row);
        return;
      }
      if (!groups.has(role)) groups.set(role, []);
      groups.get(role).push(row);
    });
    const byRole = new Map();
    groups.forEach((list, role) => {
      let w = list[0];
      for (let i = 1; i < list.length; i++) w = pickBetter(w, list[i], role);
      byRole.set(role, w);
    });
    const order = [];
    for (let i = 1; i <= _maxQuickSlotsNow(); i++) order.push('p' + i);
    const out = [];
    order.forEach((r) => {
      const row = byRole.get(r);
      if (row) out.push(row);
    });
    byRole.forEach((row, r) => {
      if (order.indexOf(r) < 0) out.push(row);
    });
    return out.concat(noRole);
  }

  async function refreshFile() {
    const root = document.getElementById('scene-manager-root');
    const sm = global.storyManager;
    if (!root || !sm) return;

    const sid = _activeStoryId();
    if (!sid) {
      root.innerHTML =
        '<p class="scene-mgr-empty">No active story. Open <strong>Story Manager</strong>, then tap <strong>Set active</strong> on a story.</p>';
      _status('');
      return;
    }

    try {
      await sm.loadList();
    } catch (_) {}
    try {
      if (typeof sm.loadSlots === 'function') await sm.loadSlots();
    } catch (_) {}

    const fullList = typeof sm.getList === 'function' ? sm.getList() : [];
    let rows = fullList.filter((p) => p && String(p.touchStoryBundleId || '') === String(sid));
    rows = _dedupeSceneRowsByRole(rows);
    const showName = (await _fetchBundleName(sid)) || sid;

    root.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'scene-mgr-show-line';
    head.innerHTML =
      '<span class="scene-mgr-show-label">Active story</span> <span class="scene-mgr-show-name">' + _esc(showName) + '</span>' +
      '<span class="scene-mgr-storage-badge">Files</span>';
    root.appendChild(head);

    rows.forEach((row) => {
      const wrap = document.createElement('div');
      wrap.className = 'scene-mgr-row' + (_selectedSceneId === row.id ? ' scene-mgr-row--selected' : '');

      const nameEl = document.createElement('div');
      nameEl.className = 'scene-mgr-row-name';
      nameEl.innerHTML = _esc(row.name || row.id);

      const actions = document.createElement('div');
      actions.className = 'scene-mgr-row-actions';

      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'scene-mgr-btn scene-mgr-btn--primary';
      loadBtn.textContent = 'Active';
      loadBtn.title = 'Make this scene active on the map';
      loadBtn.onclick = async () => {
        const prevActive = typeof sm.getActiveId === 'function' ? sm.getActiveId() : null;
        const switchingScene = prevActive != null && String(prevActive) !== String(row.id);
        const loaded = await sm.applyStory(
          row.id,
          switchingScene ? { preserveLiveMapboxTilt: true } : {}
        );
        if (loaded === null) {
          _status('Could not activate scene');
          return;
        }
        _selectedSceneId = row.id;
        const app = global._appInstance;
        if (app && typeof app._refreshSlotIndicators === 'function') app._refreshSlotIndicators(null);
        await refresh();
        _status('');
      };

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'scene-mgr-btn';
      saveBtn.textContent = 'Save map';
      saveBtn.title = 'Overwrite this scene with the current map';
      saveBtn.onclick = async () => {
        if (typeof sm.canWritePresets === 'function' && !sm.canWritePresets()) {
          _status('Cannot save (read-only).');
          return;
        }
        const payload = await sm.buildStoryPayload(row.name, row.id);
        if (!payload) {
          _status(sm.getLastSaveError ? sm.getLastSaveError() : 'Could not build scene');
          return;
        }
        const pr = await _saveSceneByStory(sid, row.id, payload, row.name);
        if (!pr.ok) {
          _status((pr.data && pr.data.error) || 'Save failed');
          return;
        }
        if (typeof sm.setStoryCacheEntry === 'function') {
          sm.setStoryCacheEntry(String(row.id), payload);
        }
        try {
          await sm.loadList();
        } catch (_) {}
        _status('Saved.');
        await refresh();
      };

      const slotWrap = document.createElement('span');
      slotWrap.className = 'scene-mgr-slot-assign';
      const slotSel = document.createElement('select');
      slotSel.className = 'scene-mgr-slot-select';
      slotSel.setAttribute('aria-label', 'Quick slot');
      const opt0 = document.createElement('option');
      opt0.value = '';
      opt0.textContent = 'Slot…';
      slotSel.appendChild(opt0);
      for (let i = 1; i <= _maxQuickSlotsNow(); i++) {
        const o = document.createElement('option');
        o.value = String(i);
        o.textContent = 'P' + i;
        slotSel.appendChild(o);
      }
      const assignBtn = document.createElement('button');
      assignBtn.type = 'button';
      assignBtn.className = 'scene-mgr-btn scene-mgr-btn--small';
      assignBtn.textContent = 'Assign';
      assignBtn.onclick = async () => {
        const v = slotSel.value;
        if (!v) return;
        if (typeof sm.canWritePresets === 'function' && !sm.canWritePresets()) return;
        await sm.assignSlot(parseInt(v, 10), row.id, row.name);
        const app = global._appInstance;
        if (app && typeof app._refreshSlotIndicators === 'function') app._refreshSlotIndicators(null);
        _status('Assigned to P' + v + '.');
      };
      slotWrap.appendChild(slotSel);
      slotWrap.appendChild(assignBtn);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'scene-mgr-btn scene-mgr-btn--danger';
      delBtn.textContent = 'Delete';
      delBtn.onclick = async () => {
        if (!global.confirm('Delete scene "' + (row.name || row.id) + '"?')) return;
        if (typeof sm.deleteStory === 'function') await sm.deleteStory(row.id);
        else return;
        if (_selectedSceneId === row.id) _selectedSceneId = null;
        await refresh();
        _status('Deleted.');
      };

      actions.appendChild(loadBtn);
      actions.appendChild(saveBtn);
      actions.appendChild(slotWrap);
      actions.appendChild(delBtn);
      wrap.appendChild(nameEl);
      wrap.appendChild(actions);
      root.appendChild(wrap);
    });

    const newRow = document.createElement('div');
    newRow.className = 'scene-mgr-new';
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'scene-mgr-input';
    inp.placeholder = 'New scene name';
    inp.setAttribute('aria-label', 'New scene name');
    const createBtn = document.createElement('button');
    createBtn.type = 'button';
    createBtn.className = 'scene-mgr-btn scene-mgr-btn--primary';
    createBtn.textContent = 'Add scene';
    createBtn.onclick = async () => {
      const name = String(inp.value || '').trim();
      if (!name) {
        _status('Enter a scene name.');
        return;
      }
      if (name.length > 200) {
        _status('Scene name is too long (max 200 characters).');
        return;
      }
      if (typeof sm.canWritePresets === 'function' && !sm.canWritePresets()) return;
      const payload = await sm.buildStoryPayload(name, '');
      if (!payload) {
        _status(sm.getLastSaveError ? sm.getLastSaveError() : 'Could not create scene');
        return;
      }
      payload.touchStoryBundleId = sid;
      payload.touchStoryBundleName = showName;
      const pr = await _saveFilePreset(payload);
      if (!pr.ok) {
        _status((pr.data && pr.data.error) || 'Create failed');
        return;
      }
      if (typeof sm.setStoryCacheEntry === 'function' && payload.id) {
        sm.setStoryCacheEntry(String(payload.id), payload);
      }
      inp.value = '';
      try {
        await sm.loadList();
      } catch (_) {}
      await refresh();
      _status('Scene created. Style the map, then Save map on this row if needed.');
    };
    newRow.appendChild(inp);
    newRow.appendChild(createBtn);
    root.appendChild(newRow);
  }

  async function refreshDatabase() {
    const root = document.getElementById('scene-manager-root');
    const api = global.touchBroadcastApi;
    const sm = global.storyManager;
    if (!root || !api || !sm) return;

    const bid = global.__touchActiveBroadcastId;
    if (!bid) {
      root.innerHTML =
        '<p class="scene-mgr-empty">No active story. Open <strong>Story Manager</strong> and tap <strong>Set active</strong>.</p>';
      _status('');
      return;
    }

    const br = await api.getBroadcast(bid);
    const showName = br.ok && br.data && br.data.name ? String(br.data.name) : bid;

    const scenesRes = await api.listScenes(bid);
    const rows = scenesRes.ok && Array.isArray(scenesRes.data) ? scenesRes.data : [];
    if (!scenesRes.ok) {
      root.innerHTML = '<p class="scene-mgr-empty">Could not load scenes.</p>';
      _status('HTTP ' + scenesRes.status);
      return;
    }

    root.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'scene-mgr-show-line';
    head.innerHTML =
      '<span class="scene-mgr-show-label">Active story</span> <span class="scene-mgr-show-name">' +
      _esc(showName) +
      '</span><span class="scene-mgr-storage-badge scene-mgr-storage-badge--db">Database</span>';
    root.appendChild(head);

    rows.forEach((row) => {
      const wrap = document.createElement('div');
      wrap.className = 'scene-mgr-row' + (_selectedSceneId === row.id ? ' scene-mgr-row--selected' : '');

      const nameEl = document.createElement('div');
      nameEl.className = 'scene-mgr-row-name';
      nameEl.innerHTML = _esc(row.name || row.id);

      const actions = document.createElement('div');
      actions.className = 'scene-mgr-row-actions';

      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'scene-mgr-btn scene-mgr-btn--primary';
      loadBtn.textContent = 'Active';
      loadBtn.title = 'Make this scene active on the map';
      loadBtn.onclick = async () => {
        const gr = await api.getScene(bid, row.id);
        if (!gr.ok || !gr.data || !gr.data.payload || typeof gr.data.payload !== 'object') {
          _status('Could not activate scene');
          return;
        }
        const merged = Object.assign({}, gr.data.payload, { id: row.id, name: row.name || gr.data.payload.name });
        const prevActive = typeof sm.getActiveId === 'function' ? sm.getActiveId() : null;
        const switchingScene = prevActive != null && String(prevActive) !== String(row.id);
        await sm.applyStory(
          row.id,
          switchingScene
            ? { preloadedStory: merged, preserveLiveMapboxTilt: true }
            : { preloadedStory: merged }
        );
        _selectedSceneId = row.id;
        const app = global._appInstance;
        if (app && typeof app._refreshSlotIndicators === 'function') app._refreshSlotIndicators(null);
        await refresh();
        _status('');
      };

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'scene-mgr-btn';
      saveBtn.textContent = 'Save map';
      saveBtn.title = 'Overwrite this scene with the current map';
      saveBtn.onclick = async () => {
        if (typeof sm.canWritePresets === 'function' && !sm.canWritePresets()) {
          _status('Sign in to save.');
          return;
        }
        const payload = await sm.buildStoryPayload(row.name, row.id);
        if (!payload) {
          _status(sm.getLastSaveError ? sm.getLastSaveError() : 'Could not build scene');
          return;
        }
        const pr = await api.patchScene(bid, row.id, { payload });
        if (!pr.ok) {
          _status((pr.data && pr.data.error) || 'Save failed');
          return;
        }
        _status('Saved.');
        await refresh();
      };

      const slotWrap = document.createElement('span');
      slotWrap.className = 'scene-mgr-slot-assign';
      const slotSel = document.createElement('select');
      slotSel.className = 'scene-mgr-slot-select';
      slotSel.setAttribute('aria-label', 'Quick slot');
      const opt0 = document.createElement('option');
      opt0.value = '';
      opt0.textContent = 'Slot…';
      slotSel.appendChild(opt0);
      for (let i = 1; i <= _maxQuickSlotsNow(); i++) {
        const o = document.createElement('option');
        o.value = String(i);
        o.textContent = 'P' + i;
        slotSel.appendChild(o);
      }
      const assignBtn = document.createElement('button');
      assignBtn.type = 'button';
      assignBtn.className = 'scene-mgr-btn scene-mgr-btn--small';
      assignBtn.textContent = 'Assign';
      assignBtn.onclick = async () => {
        const v = slotSel.value;
        if (!v) return;
        if (typeof sm.canWritePresets === 'function' && !sm.canWritePresets()) {
          _status('Sign in to assign slots.');
          return;
        }
        await sm.assignSlot(parseInt(v, 10), row.id, row.name);
        const app = global._appInstance;
        if (app && typeof app._refreshSlotIndicators === 'function') app._refreshSlotIndicators(null);
        _status('Assigned to P' + v + '.');
      };
      slotWrap.appendChild(slotSel);
      slotWrap.appendChild(assignBtn);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'scene-mgr-btn scene-mgr-btn--danger';
      delBtn.textContent = 'Delete';
      delBtn.onclick = async () => {
        if (!global.confirm('Delete scene "' + (row.name || row.id) + '"?')) return;
        if (typeof sm.canWritePresets === 'function' && !sm.canWritePresets()) {
          _status('Sign in to delete.');
          return;
        }
        const dr = await api.deleteScene(bid, row.id);
        if (!dr.ok) {
          _status((dr.data && dr.data.error) || 'Delete failed');
          return;
        }
        if (_selectedSceneId === row.id) _selectedSceneId = null;
        const actSc = typeof sm.getActiveId === 'function' ? String(sm.getActiveId() || '').trim() : '';
        const actSt = String(global.__touchActiveBroadcastId || global.__touchActiveStoryId || '').trim();
        if (actSc && actSc === String(row.id) && actSt === String(bid)) {
          const sbm = global.storyBundleManager;
          if (sbm && typeof sbm.resetMapAfterActiveSceneDeleted === 'function') {
            await sbm.resetMapAfterActiveSceneDeleted(bid, row.id);
          }
        }
        await refresh();
        _status('Deleted.');
      };

      actions.appendChild(loadBtn);
      actions.appendChild(saveBtn);
      actions.appendChild(slotWrap);
      actions.appendChild(delBtn);
      wrap.appendChild(nameEl);
      wrap.appendChild(actions);
      root.appendChild(wrap);
    });

    const newRow = document.createElement('div');
    newRow.className = 'scene-mgr-new';
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'scene-mgr-input';
    inp.placeholder = 'New scene name';
    inp.setAttribute('aria-label', 'New scene name');
    const createBtn = document.createElement('button');
    createBtn.type = 'button';
    createBtn.className = 'scene-mgr-btn scene-mgr-btn--primary';
    createBtn.textContent = 'Add scene';
    createBtn.onclick = async () => {
      const name = String(inp.value || '').trim();
      if (!name) {
        _status('Enter a scene name.');
        return;
      }
      if (name.length > 200) {
        _status('Scene name is too long (max 200 characters).');
        return;
      }
      if (typeof sm.canWritePresets === 'function' && !sm.canWritePresets()) {
        _status('Sign in to create scenes.');
        return;
      }
      const cr = await api.createScene(bid, { name, payload: {} });
      if (!cr.ok) {
        _status((cr.data && cr.data.error) || 'Create failed');
        return;
      }
      inp.value = '';
      await refresh();
      _status('New scene added. Use Save map after styling the map.');
    };
    newRow.appendChild(inp);
    newRow.appendChild(createBtn);
    root.appendChild(newRow);
  }

  async function refresh() {
    const root = document.getElementById('scene-manager-root');
    const sm = global.storyManager;
    if (!root || !sm) return;
    if (global.__touchStoriesUseDatabase) await refreshDatabase();
    else await refreshFile();
  }

  function init() {
    const panel = document.getElementById('scene-manager-panel');
    if (!panel) return;
    panel.hidden = false;
  }

  global.sceneManagerUi = {
    init,
    refresh
  };
})(typeof window !== 'undefined' ? window : globalThis);
