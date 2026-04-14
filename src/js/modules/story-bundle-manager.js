/**
 * Story bundles: basemap envelope + embedded home/slot preset payloads (for export) and their ids.
 * Apply bundle links existing library presets by those ids—no duplicate scene files.
 * API: GET/POST /api/story-bundles, GET/PATCH/DELETE /api/story-bundles/:id
 */
(function () {
  const BUNDLE_VERSION = 1;
  const SLOT_COUNT = 12;
  const MAX_STORY_SCENE_NAME_LEN = 200;

  function _validateDisplayNameInput(raw, label) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) return { ok: false, message: String(label || 'Name') + ' is required.' };
    if (s.length > MAX_STORY_SCENE_NAME_LEN) {
      return {
        ok: false,
        message: String(label || 'Name') + ' must be at most ' + MAX_STORY_SCENE_NAME_LEN + ' characters.'
      };
    }
    return { ok: true, name: s };
  }

  /** Drop trailing null/undefined entries (saves smaller bundles; middle gaps preserved). */
  function _trimTrailingNullSlots(slotsArr) {
    const s = Array.isArray(slotsArr) ? slotsArr.slice() : [];
    while (s.length > 0 && (s[s.length - 1] == null || s[s.length - 1] === undefined)) s.pop();
    return s;
  }

  function _postgresStoryMode() {
    const st = window.TOUCH_CONFIG && window.TOUCH_CONFIG.stories;
    return !!(st && st.postgresMode);
  }

  function _maxScenesPerStory() {
    if (typeof window.TOUCH_getEffectiveMaxScenesPerStory === 'function') {
      return window.TOUCH_getEffectiveMaxScenesPerStory();
    }
    const mapCfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
    return Math.max(2, Math.min(12, parseInt(mapCfg && mapCfg.maxScenesPerStory, 10) || 12));
  }

  const EXTENDED_LS_KEYS = [
    'touch_preset_fly_duration_sec',
    'touch_preset_fly_use_fixed',
    'touch_preset_scene_transition_speed_pct',
    'touch_preset_fade_out_ms',
    'touch_preset_fade_in_ms',
    'touch_preset_zoomout_enabled',
    'touch_preset_zoomout_mode',
    'touch_preset_zoomout_country_zoom',
    'touch_preset_min_wide_zoom',
    'touch_preset_zoomout_min_zoom_delta',
    'touch_preset_cam_out_pct',
    'touch_preset_cam_travel_pct',
    'touch_preset_cam_in_pct',
    'touch_transition_effect',
    'touch_preset_markers_fade_parallel'
  ];

  function _fetchJson(url, opts) {
    return fetch(url, Object.assign({ credentials: 'same-origin' }, opts || {})).then((r) =>
      r.json().then((data) => ({ ok: r.ok, status: r.status, data }))
    );
  }

  /** Slug from display name — used as the start of bundle id / on-disk filename (see server safeId). */
  function _slugFromStoryName(name) {
    let s = String(name || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (!s) s = 'story';
    if (s.length > 36) s = s.slice(0, 36).replace(/_+$/g, '');
    return s;
  }

  /** Unique id: `{slug}_{time36}_{rand}` → `assets/stories/{id}.json` (Story Manager library). */
  function _newBundleId(name) {
    const slug = _slugFromStoryName(name);
    const suffix = Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
    let id = slug + '_' + suffix;
    if (id.length > 64) id = id.slice(0, 64).replace(/_+$/g, '');
    return id;
  }

  /** Scene Maker groups presets under this story when set (file + list API). */
  function _attachStoryBundleMeta(preset, bundle, role) {
    if (!preset || typeof preset !== 'object' || !bundle) return preset;
    const bid = bundle.id != null ? String(bundle.id).trim() : '';
    const bn = bundle.name != null ? String(bundle.name).trim() : '';
    if (bid) preset.touchStoryBundleId = bid;
    if (bn) preset.touchStoryBundleName = bn;
    if (role) preset.touchStoryRole = String(role).toLowerCase();
    return preset;
  }

  function _captureBasemapEnvelope() {
    try {
      const app = window._appInstance || window.app;
      if (app && typeof app._saveBasemapSettings === 'function') {
        app._saveBasemapSettings();
      }
    } catch (_) {}
    let touchBasemapSettings = {};
    try {
      const raw = localStorage.getItem('touch_basemap_settings');
      if (raw) touchBasemapSettings = JSON.parse(raw) || {};
    } catch (_) {}
    try {
      const bm = touchBasemapSettings.basemap;
      const MC = window.MapCore;
      if (bm && typeof bm === 'object' && MC && typeof MC.syncBasemapCanonicalFields === 'function') {
        MC.syncBasemapCanonicalFields(bm);
      }
      if (bm && typeof bm === 'object' && MC && typeof MC.normalizeBasemapProvider === 'function') {
        const eng = MC.normalizeBasemapProvider(
          (window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.basemapProvider) || 'leaflet'
        );
        bm.basemapProvider = MC.normalizeBasemapProvider(bm.basemapProvider || eng);
      }
    } catch (_) {}
    const extendedLocalStorage = {};
    EXTENDED_LS_KEYS.forEach((k) => {
      try {
        const v = localStorage.getItem(k);
        if (v != null) extendedLocalStorage[k] = v;
      } catch (_) {}
    });
    return { touchBasemapSettings, extendedLocalStorage };
  }

  function _applyBasemapEnvelope(env, app) {
    if (!env || typeof env !== 'object') return;
    try {
      if (env.touchBasemapSettings && typeof env.touchBasemapSettings === 'object') {
        const bm0 = env.touchBasemapSettings.basemap;
        if (bm0 && typeof bm0 === 'object' && window.MapCore && typeof window.MapCore.syncBasemapCanonicalFields === 'function') {
          window.MapCore.syncBasemapCanonicalFields(bm0);
        }
        localStorage.setItem('touch_basemap_settings', JSON.stringify(env.touchBasemapSettings));
        const bm = env.touchBasemapSettings.basemap;
        if (
          window.TOUCH_CONFIG &&
          window.TOUCH_CONFIG.map &&
          bm &&
          typeof bm === 'object' &&
          bm.basemapProvider != null &&
          String(bm.basemapProvider).trim() !== ''
        ) {
          const MC = window.MapCore;
          if (MC && typeof MC.normalizeBasemapProvider === 'function') {
            window.TOUCH_CONFIG.map.basemapProvider = MC.normalizeBasemapProvider(String(bm.basemapProvider).trim());
          }
        }
      }
    } catch (_) {}
    if (env.extendedLocalStorage && typeof env.extendedLocalStorage === 'object') {
      Object.keys(env.extendedLocalStorage).forEach((k) => {
        try {
          localStorage.setItem(k, String(env.extendedLocalStorage[k]));
        } catch (_) {}
      });
    }
    if (app && typeof app._applyBasemapStyleFromStorage === 'function') {
      try {
        app._applyBasemapStyleFromStorage();
      } catch (e) {
        console.warn('[StoryBundle] apply basemap:', e);
      }
    }
  }

  function _applyStoryPayload(payload, app) {
    if (!payload || typeof payload !== 'object') {
      try {
        window.__touchStoryBroadcastBasemap = null;
      } catch (_) {}
      return;
    }
    try {
      window.__touchStoryBroadcastBasemap = null;
      const raw =
        payload.defaultBasemap != null && String(payload.defaultBasemap).trim() !== ''
          ? String(payload.defaultBasemap).trim().toLowerCase()
          : payload.payload &&
              typeof payload.payload === 'object' &&
              payload.payload.defaultBasemap != null &&
              String(payload.payload.defaultBasemap).trim() !== ''
            ? String(payload.payload.defaultBasemap).trim().toLowerCase()
            : '';
      if (raw !== '') {
        window.__touchStoryBroadcastBasemap = { defaultBasemap: 'basemap' };
      }
    } catch (_) {}
    if (payload.basemapEnvelope && typeof payload.basemapEnvelope === 'object') {
      _applyBasemapEnvelope(payload.basemapEnvelope, app);
    }
  }

  async function _applyBroadcastPayloadById(broadcastId, app) {
    if (!broadcastId) return;
    const bid = String(broadcastId);
    try {
      if (_postgresStoryMode() && window.touchBroadcastApi) {
        const gr = await window.touchBroadcastApi.getBroadcast(bid);
        if (gr.ok && gr.data) {
          _applyStoryPayload(gr.data.payload, app);
          return;
        }
      }
      const bundle = await getBundle(bid);
      if (bundle && bundle.basemapEnvelope && typeof bundle.basemapEnvelope === 'object') {
        _applyBasemapEnvelope(bundle.basemapEnvelope, app);
      }
    } catch (_) {}
  }

  /**
   * Applies `basemapEnvelope` from a disk story bundle. Pass `preloadedBundle` when the caller
   * already fetched the bundle to avoid a second GET.
   */
  async function _applyStoryBundleBasemapFromDisk(storyId, app, preloadedBundle) {
    const sid = String(storyId || '').trim();
    if (!sid) return;
    const appRef = app || _appRef || window.app || window._appInstance;
    try {
      let bundle = preloadedBundle;
      if (bundle === undefined) {
        bundle = await getBundle(sid);
      }
      if (bundle && bundle.basemapEnvelope && typeof bundle.basemapEnvelope === 'object') {
        _applyBasemapEnvelope(bundle.basemapEnvelope, appRef);
      }
    } catch (_) {}
  }

  async function applyActiveStoryBasemapFromBundle(app) {
    const sid = String(window.__touchActiveBroadcastId || window.__touchActiveStoryId || '').trim();
    if (!sid) return;
    await _applyBroadcastPayloadById(sid, app || _appRef || window.app || window._appInstance);
  }

  async function _fetchPreset(storyId) {
    if (!storyId) return null;
    const r = await fetch('/api/stories/' + encodeURIComponent(storyId), { credentials: 'same-origin' });
    if (!r.ok) return null;
    return r.json();
  }

  async function _assertPresetInLibrary(presetId, label) {
    const id = presetId != null ? String(presetId).trim() : '';
    if (!id) throw new Error((label || 'Preset') + ' has no id in this story bundle.');
    const p = await _fetchPreset(id);
    if (!p || typeof p !== 'object') {
      throw new Error(
        'Preset "' +
          id +
          '" is not in this device\'s library. Apply only wires Home and slots to presets that already exist here (same ids as when the story was composed). Copy or import those scene files first, or compose this story on this device.'
      );
    }
  }

  /** Legacy preset tagging path is retired; scenes are now the source of truth. */
  async function _mergeStoryBundleTagsOntoPreset(presetId, bundle, role) {
    void presetId;
    void bundle;
    void role;
    throw new Error('Legacy preset tagging is disabled. Use story/scene APIs instead.');
  }

  /**
   * Build bundle object from current home, slots, and basemap (embedded preset copies).
   */
  async function buildBundleFromCurrent(name) {
    const sm = window.storyManager;
    if (!sm || typeof sm.loadSlots !== 'function') throw new Error('Story manager not ready');
    await sm.loadSlots();
    const slotRows = sm.getSlots() || [];
    const slots = Array.from({ length: SLOT_COUNT }, (_, i) => null);
    const bySlot = {};
    slotRows.forEach((row) => {
      const n = row && row.slot != null ? parseInt(row.slot, 10) : 0;
      if (n >= 1 && n <= SLOT_COUNT) bySlot[n] = row;
    });
    for (let i = 1; i <= SLOT_COUNT; i++) {
      const row = bySlot[i];
      if (row && row.storyId) {
        const pj = await _fetchPreset(row.storyId);
        if (pj) slots[i - 1] = pj;
      }
    }
    const basemapEnvelope = _captureBasemapEnvelope();
    const displayName = String(name || 'Untitled story').trim() || 'Untitled story';
    return {
      touchStoryBundleVersion: BUNDLE_VERSION,
      id: _newBundleId(displayName),
      name: displayName,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      basemapEnvelope,
      home: null,
      slots: _trimTrailingNullSlots(slots)
    };
  }

  /**
   * Toolbar home id + P1–P12 preset ids (null = empty slot). For composer defaults.
   */
  async function getToolbarPresetSelection() {
    const sm = window.storyManager;
    if (!sm || typeof sm.loadSlots !== 'function') throw new Error('Story manager not ready');
    await sm.loadSlots();
    const homeId = null;
    const slotRows = sm.getSlots() || [];
    const bySlot = {};
    slotRows.forEach((row) => {
      const n = row && row.slot != null ? parseInt(row.slot, 10) : 0;
      if (n >= 1 && n <= SLOT_COUNT) bySlot[n] = row;
    });
    const slotIds = [];
    for (let i = 1; i <= SLOT_COUNT; i++) {
      const row = bySlot[i];
      slotIds.push(row && row.storyId ? String(row.storyId) : null);
    }
    return { homeId, slotIds };
  }

  /**
   * Build bundle from optional legacy home + slot preset ids (fetches full JSON each). Basemap from current device settings.
   */
  async function buildBundleFromSelection(displayName, homeId, slotIds) {
    const hid = homeId != null && String(homeId).trim() !== '' ? String(homeId).trim() : '';
    const home = hid ? await _fetchPreset(hid) : null;
    if (hid && (!home || typeof home !== 'object')) throw new Error('Could not load preset.');
    const ids = Array.isArray(slotIds) ? slotIds : [];
    const slots = Array.from({ length: SLOT_COUNT }, (_, i) => null);
    for (let i = 0; i < SLOT_COUNT; i++) {
      const sid = ids[i] != null && String(ids[i]).trim() !== '' ? String(ids[i]).trim() : '';
      if (!sid) continue;
      const pj = await _fetchPreset(sid);
      if (pj && typeof pj === 'object') slots[i] = pj;
    }
    const basemapEnvelope = _captureBasemapEnvelope();
    const name = String(displayName || 'Untitled story').trim() || 'Untitled story';
    return {
      touchStoryBundleVersion: BUNDLE_VERSION,
      id: _newBundleId(name),
      name,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      basemapEnvelope,
      home: home && typeof home === 'object' ? home : null,
      slots: _trimTrailingNullSlots(slots)
    };
  }

  function _presetSelectOptionsHtml(list, selectedId) {
    const sel = selectedId != null ? String(selectedId) : '';
    let html =
      '<option value="">' +
      _esc('— None —') +
      '</option>';
    (Array.isArray(list) ? list : []).forEach((row) => {
      if (!row || !row.id) return;
      const id = String(row.id);
      const label = _esc((row.name || id) + ' (' + id + ')');
      html +=
        '<option value="' +
        _esc(id) +
        '"' +
        (id === sel ? ' selected' : '') +
        '>' +
        label +
        '</option>';
    });
    return html;
  }

  /**
   * Full-screen style composer: library presets → P1–P12, then Save or Export JSON.
   */
  function openStoryComposer() {
    return new Promise((resolve) => {
      document.getElementById('sbc-compose-overlay')?.remove();
      document.getElementById('sbc-compose-modal')?.remove();

      const overlay = document.createElement('div');
      overlay.id = 'sbc-compose-overlay';
      overlay.className = 'sm-save-overlay sbc-compose-overlay';
      overlay.setAttribute('aria-hidden', 'true');

      const modal = document.createElement('div');
      modal.id = 'sbc-compose-modal';
      modal.className = 'sm-save-modal sbc-compose-modal';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-labelledby', 'sbc-compose-title');

      modal.innerHTML =
        '<div id="sbc-compose-title" class="sm-save-title sbc-compose-title">Compose story</div>' +
        '<p class="sbc-compose-hint">Basemap and transition settings come from <strong>this device</strong>. Assign at least <strong>one</strong> preset to <strong>P1–P12</strong> (up to 12 quick slots). Leave higher P-slots empty—they are not saved. After you <strong>apply the bundle</strong>, the toolbar shows only those quick slots (no extra empty P buttons).</p>' +
        '<label class="sbc-compose-label" for="sbc-compose-name">Story name</label>' +
        '<input id="sbc-compose-name" type="text" class="sm-save-input" placeholder="Story name…" maxlength="200" autocomplete="off" />' +
        '<div class="sbc-compose-toolbar">' +
        '<button type="button" id="sbc-compose-fill-toolbar" class="scene-story-bundle-btn">Use current toolbar slots</button>' +
        '</div>' +
        '<div class="sbc-compose-slots-head">Toolbar slots</div>' +
        '<div id="sbc-compose-slots" class="sbc-compose-slots"></div>' +
        '<p id="sbc-compose-err" class="sbc-compose-err" role="alert" hidden></p>' +
        '<div class="sbc-compose-actions sm-save-btns">' +
        '<button type="button" id="sbc-compose-cancel" class="sm-save-btn sm-save-btn--cancel">Cancel</button>' +
        '<button type="button" id="sbc-compose-export" class="scene-story-bundle-btn">Export JSON</button>' +
        '<button type="button" id="sbc-compose-save" class="sm-save-btn sm-save-btn--ok">Save to library</button>' +
        '</div>';

      document.body.appendChild(overlay);
      document.body.appendChild(modal);

      const modalMaxW = Math.min(560, window.innerWidth - 32);
      modal.style.position = 'fixed';
      modal.style.width = modalMaxW + 'px';
      modal.style.maxWidth = '96vw';
      modal.style.maxHeight = 'min(88vh, 720px)';
      modal.style.overflowY = 'auto';
      modal.style.boxSizing = 'border-box';
      modal.style.top = '50%';
      modal.style.left = '50%';
      modal.style.transform = 'translate(-50%, -50%)';

      const nameInput = modal.querySelector('#sbc-compose-name');
      const slotsEl = modal.querySelector('#sbc-compose-slots');
      const errEl = modal.querySelector('#sbc-compose-err');

      const slotSelects = [];
      for (let i = 1; i <= SLOT_COUNT; i++) {
        const wrap = document.createElement('div');
        wrap.className = 'sbc-compose-slot';
        const lab = document.createElement('label');
        lab.className = 'sbc-compose-slot-label';
        lab.setAttribute('for', 'sbc-compose-p' + i);
        lab.textContent = 'P' + i;
        const sel = document.createElement('select');
        sel.id = 'sbc-compose-p' + i;
        sel.className = 'sm-save-input sbc-compose-select';
        wrap.appendChild(lab);
        wrap.appendChild(sel);
        slotsEl.appendChild(wrap);
        slotSelects.push(sel);
      }

      let presetList = [];

      function showErr(msg) {
        if (!msg) {
          errEl.hidden = true;
          errEl.textContent = '';
          return;
        }
        errEl.hidden = false;
        errEl.textContent = msg;
      }

      async function loadPresetsAndDefaults() {
        const sm = window.storyManager;
        if (!sm || typeof sm.loadList !== 'function') {
          showErr('Story manager not ready.');
          return;
        }
        showErr('');
        try {
          await sm.loadList();
          presetList = sm.getList() || [];
          presetList = presetList.slice().sort((a, b) => {
            const an = String((a && a.name) || '').localeCompare(String((b && b.name) || ''));
            return an || String((a && a.id) || '').localeCompare(String((b && b.id) || ''));
          });
        } catch (e) {
          presetList = [];
          showErr(e.message || 'Could not load preset list.');
          return;
        }
        if (!presetList.length) {
          showErr('No scene presets found. Save presets in Scene Maker first.');
        }
        let slotIds = Array.from({ length: SLOT_COUNT }, () => null);
        try {
          const t = await getToolbarPresetSelection();
          slotIds = t.slotIds || slotIds;
        } catch (_) {}
        slotSelects.forEach((sel, i) => {
          sel.innerHTML = _presetSelectOptionsHtml(presetList, slotIds[i] || '');
        });
      }

      function finish(value) {
        document.removeEventListener('keydown', onDocKey);
        overlay.remove();
        modal.remove();
        resolve(value);
      }

      const onDocKey = (e) => {
        if (e.key === 'Escape') finish(null);
      };
      document.addEventListener('keydown', onDocKey);

      overlay.addEventListener('click', () => finish(null));
      modal.querySelector('#sbc-compose-cancel').addEventListener('click', () => finish(null));

      modal.querySelector('#sbc-compose-fill-toolbar').addEventListener('click', async () => {
        showErr('');
        try {
          const t = await getToolbarPresetSelection();
          (t.slotIds || []).forEach((id, i) => {
            if (slotSelects[i]) slotSelects[i].value = id ? String(id) : '';
          });
        } catch (e) {
          showErr(e.message || String(e));
        }
      });

      async function readFormBundle() {
        const cv = _validateDisplayNameInput((nameInput.value || '').trim(), 'Story name');
        if (!cv.ok) {
          nameInput.focus();
          throw new Error(cv.message);
        }
        const displayName = cv.name;
        const slotIds = slotSelects.map((s) => {
          const v = (s.value || '').trim();
          return v || null;
        });
        const filledP = slotIds.filter(Boolean).length;
        if (filledP < 1) {
          throw new Error('Pick at least one quick-slot preset (P1–P12).');
        }
        return buildBundleFromSelection(displayName, null, slotIds);
      }

      modal.querySelector('#sbc-compose-export').addEventListener('click', async () => {
        showErr('');
        const btn = modal.querySelector('#sbc-compose-export');
        btn.disabled = true;
        try {
          const bundle = await readFormBundle();
          const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = (bundle.name || bundle.id).replace(/[^a-zA-Z0-9_-]+/g, '_') + '.touch-story.json';
          a.click();
          URL.revokeObjectURL(a.href);
        } catch (e) {
          showErr(e.message || String(e));
        } finally {
          btn.disabled = false;
        }
      });

      modal.querySelector('#sbc-compose-save').addEventListener('click', async () => {
        showErr('');
        const btn = modal.querySelector('#sbc-compose-save');
        btn.disabled = true;
        try {
          const bundle = await readFormBundle();
          const lib = await listBundles();
          const nameNorm = String(bundle.name || '').trim().toLowerCase();
          const matchByName = lib.find((b) => String(b.name || '').trim().toLowerCase() === nameNorm);
          if (matchByName) {
            if (!(await _confirmDialog('Replace existing story "' + (matchByName.name || matchByName.id) + '" in the library?'))) {
              return;
            }
            bundle.id = matchByName.id;
          }
          try {
            const prev = await getBundle(bundle.id);
            if (prev && prev.createdAt) bundle.createdAt = prev.createdAt;
          } catch (_) { /* new */ }
          await saveBundle(bundle);
          await refreshList();
          window.alert('Story saved. Use Apply bundle to set it active and fill toolbar slots.');
          finish(true);
        } catch (e) {
          console.error(e);
          showErr(e.message || String(e));
        } finally {
          btn.disabled = false;
        }
      });

      nameInput.focus();
      loadPresetsAndDefaults();
    });
  }

  /**
   * Apply bundle: basemap, then file mode (link preset ids). Not supported when using PostgreSQL.
   */
  async function applyBundle(bundle, app) {
    const sm = window.storyManager;
    if (!sm) throw new Error('Story manager not ready');
    if (!bundle || bundle.touchStoryBundleVersion !== BUNDLE_VERSION) {
      throw new Error('Unsupported or invalid story bundle');
    }
    if (typeof sm.loadList === 'function') await sm.loadList();
    if (typeof sm.loadSlots === 'function') await sm.loadSlots();

    _applyBasemapEnvelope(bundle.basemapEnvelope, app);

    if (_postgresStoryMode()) {
      throw new Error(
        'Apply bundle is not available in database mode. Set the active show in Story Manager and build scenes in Scene Maker (or run without DATABASE_URL to use file-based bundles).'
      );
    }

    const slotAssignments = [];
    const slots = Array.isArray(bundle.slots) ? bundle.slots : [];
    for (let i = 0; i < SLOT_COUNT; i++) {
      const pj = i < slots.length ? slots[i] : null;
      if (pj && typeof pj === 'object') {
        const sid = pj.id != null ? String(pj.id).trim() : '';
        await _assertPresetInLibrary(sid, 'P' + (i + 1));
        slotAssignments.push({ slot: i + 1, storyId: sid, name: pj.name || null });
      }
    }
    if (!slotAssignments.length) {
      throw new Error('Bundle has no quick-slot presets (P1–P12).');
    }

    let activateId = '';
    if (bundle.home && typeof bundle.home === 'object' && bundle.home.id != null) {
      activateId = String(bundle.home.id).trim();
    }
    if (!activateId) {
      for (let i = 0; i < slots.length; i++) {
        const pj = slots[i];
        if (pj && typeof pj === 'object' && pj.id != null) {
          activateId = String(pj.id).trim();
          break;
        }
      }
    }
    if (!activateId) throw new Error('Bundle has no scene to activate.');
    await _assertPresetInLibrary(activateId, 'scene');

    const resp = await fetch('/api/stories/slots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(slotAssignments)
    });
    if (!resp.ok) throw new Error('Failed to assign toolbar slots');
    await sm.loadSlots();
    if (typeof sm.loadList === 'function') await sm.loadList();
    if (typeof sm.applyStory === 'function') {
      await sm.applyStory(activateId);
    }
    if (app && typeof app._refreshSlotIndicators === 'function') {
      try {
        app._refreshSlotIndicators(null);
      } catch (_) {}
    }
    return { sceneId: activateId };
  }

  async function saveBundle(bundle) {
    bundle.updatedAt = new Date().toISOString();
    const r = await fetch('/api/story-bundles/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(bundle)
    });
    const text = (await r.text().catch(() => '')) || '';
    if (!r.ok) {
      let msg = text.trim() || 'HTTP ' + r.status;
      try {
        const j = JSON.parse(text);
        if (j && j.error) msg = String(j.error);
      } catch (_) {}
      if (r.status === 404) {
        throw new Error(
          msg +
            ' — The story-bundle API is not active. Restart the Node server (npm start) so it loads the latest server.js with /api/story-bundles routes.'
        );
      }
      throw new Error(msg || 'Save failed');
    }
    return text ? JSON.parse(text) : {};
  }

  async function listBundles() {
    const { ok, data } = await _fetchJson('/api/story-bundles');
    return ok && Array.isArray(data) ? data : [];
  }

  async function getBundle(id) {
    const r = await fetch('/api/story-bundles/' + encodeURIComponent(id), { credentials: 'same-origin' });
    if (!r.ok) throw new Error('Not found');
    return r.json();
  }

  let _storyLiveToolbarFlagLoadedSid = null;

  function invalidateStoryShowLiveToolbarCache() {
    _storyLiveToolbarFlagLoadedSid = null;
  }

  /**
   * Loads `showLiveToolbarMarkers` for the active story into `window.__touchStoryShowLiveToolbarMarkers`
   * (file: bundle root; DB: broadcast payload). Clears when no active story.
   */
  async function ensureStoryShowLiveToolbarLoaded() {
    const sid = String(window.__touchActiveBroadcastId || window.__touchActiveStoryId || '').trim();
    if (!sid) {
      _storyLiveToolbarFlagLoadedSid = null;
      try {
        window.__touchStoryShowLiveToolbarMarkers = undefined;
      } catch (_) {}
      return;
    }
    if (_storyLiveToolbarFlagLoadedSid === sid && typeof window.__touchStoryShowLiveToolbarMarkers === 'boolean') {
      return;
    }
    try {
      if (_postgresStoryMode() && window.touchBroadcastApi && typeof window.touchBroadcastApi.getBroadcast === 'function') {
        const br = await window.touchBroadcastApi.getBroadcast(sid);
        if (br && br.ok && br.data) {
          const p = typeof br.data.payload === 'object' ? br.data.payload : {};
          window.__touchStoryShowLiveToolbarMarkers = p.showLiveToolbarMarkers === false ? false : true;
        } else {
          const bundle = await getBundle(sid);
          const b = bundle && bundle.showLiveToolbarMarkers;
          window.__touchStoryShowLiveToolbarMarkers = b === false ? false : true;
        }
      } else {
        const bundle = await getBundle(sid);
        const b = bundle && bundle.showLiveToolbarMarkers;
        window.__touchStoryShowLiveToolbarMarkers = b === false ? false : true;
      }
    } catch (_) {
      window.__touchStoryShowLiveToolbarMarkers = true;
    }
    _storyLiveToolbarFlagLoadedSid = sid;
  }

  async function persistActiveStoryShowLiveToolbarMarkers(want) {
    const sid = String(window.__touchActiveBroadcastId || window.__touchActiveStoryId || '').trim();
    if (!sid) return { ok: false, reason: 'no-active-story' };
    const v = !!want;
    try {
      window.__touchStoryShowLiveToolbarMarkers = v;
      _storyLiveToolbarFlagLoadedSid = sid;
      if (_postgresStoryMode() && window.touchBroadcastApi && typeof window.touchBroadcastApi.getBroadcast === 'function'
        && typeof window.touchBroadcastApi.patchBroadcast === 'function') {
        const br = await window.touchBroadcastApi.getBroadcast(sid);
        if (br && br.ok && br.data) {
          const prev = typeof br.data.payload === 'object' ? br.data.payload : {};
          const pr = await window.touchBroadcastApi.patchBroadcast(sid, {
            payload: Object.assign({}, prev, { showLiveToolbarMarkers: v })
          });
          if (!pr || !pr.ok) return { ok: false, error: (pr && pr.data && pr.data.error) || 'patch failed' };
        } else {
          const bundle = await getBundle(sid);
          bundle.showLiveToolbarMarkers = v;
          await saveBundle(bundle);
        }
      } else {
        const bundle = await getBundle(sid);
        bundle.showLiveToolbarMarkers = v;
        await saveBundle(bundle);
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) };
    }
  }

  async function deleteBundle(id) {
    const r = await fetch('/api/story-bundles/' + encodeURIComponent(id), {
      method: 'DELETE',
      credentials: 'same-origin'
    });
    if (!r.ok && r.status !== 404) throw new Error('Delete failed');
  }

  const _expandedStoryIds = new Set();
  const _sceneCacheByStoryId = Object.create(null);
  /** Bumped when scene data for a story must be refetched; stale in-flight loads skip writing cache. */
  const _sceneCacheGen = Object.create(null);
  let _refreshListChain = Promise.resolve();
  let _sceneOrderDropHandled = false;
  const _quickSlotsByStoryId = Object.create(null);
  const _storyOrderIndex = Object.create(null);
  let _storyOrderSeed = 0;
  let _pendingSceneDeleteKey = '';
  let _lastBroadcastRows = [];
  let _lastFileRows = [];

  function _rowIsFileOnlyStory(storyId) {
    const id = String(storyId || '').trim();
    if (!id) return false;
    const row = _lastBroadcastRows.find((r) => String(r && r.id) === id);
    return !!(row && row.touchFileOnlyStory);
  }

  /** On-disk stories (e.g. duplicates) not in Postgres — merge into Story Manager when DB mode is on. */
  function _mergeFileOnlyIntoBroadcastRows(dbRows, fileRows) {
    const db = Array.isArray(dbRows) ? dbRows.slice() : [];
    const had = new Set(db.map((r) => String(r && r.id)));
    const files = Array.isArray(fileRows) ? fileRows : [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const fid = f && f.id != null ? String(f.id).trim() : '';
      if (!fid || had.has(fid)) continue;
      const sc = f.sceneCount != null ? Number(f.sceneCount) || 0 : 0;
      db.push({
        id: fid,
        name: f.name != null ? String(f.name) : fid,
        scene_count: sc,
        touchFileOnlyStory: true,
        updatedAt: f.updatedAt || null
      });
      had.add(fid);
    }
    return db;
  }

  let _storySearchQueryLower = '';
  let _storySearchIndexToken = 0;
  let _storySearchDebounceTimer = null;
  const _storySearchSceneNames = Object.create(null);
  const _storySearchInflight = Object.create(null);

  function _resetStorySearchSceneIndex() {
    Object.keys(_storySearchSceneNames).forEach((k) => delete _storySearchSceneNames[k]);
    Object.keys(_storySearchInflight).forEach((k) => delete _storySearchInflight[k]);
  }

  function _rerenderStoryListFromCache() {
    if (_postgresStoryMode()) _renderBroadcastList(_lastBroadcastRows);
    else _renderList(_lastFileRows);
  }

  function _sceneSearchBlobFromScene(sc) {
    const nm = String(sc && sc.name != null ? sc.name : '').toLowerCase();
    const sid = String(sc && sc.id != null ? sc.id : '').toLowerCase();
    return (nm + ' ' + sid).trim();
  }

  function _sceneNamesFromSceneCache(rawId) {
    const c = _sceneCacheByStoryId[rawId];
    if (!c || c.loading || !Array.isArray(c.scenes)) return null;
    return c.scenes.map((sc) => _sceneSearchBlobFromScene(sc));
  }

  function _prefillStorySearchIndexFromCaches(fullRows, qLower) {
    if (!qLower || !Array.isArray(fullRows)) return;
    for (let i = 0; i < fullRows.length; i++) {
      const row = fullRows[i];
      const id = row && row.id != null ? String(row.id) : '';
      if (!id) continue;
      const title = String(row.name || '').toLowerCase();
      if (title.includes(qLower)) continue;
      if (id.toLowerCase().includes(qLower)) continue;
      if (Object.prototype.hasOwnProperty.call(_storySearchSceneNames, id)) continue;
      const from = _sceneNamesFromSceneCache(id);
      if (from) _storySearchSceneNames[id] = from;
    }
  }

  function _storyHasSceneNameMatch(rawId, qLower) {
    if (!qLower) return true;
    const fromCache = _sceneNamesFromSceneCache(rawId);
    if (fromCache) {
      for (let i = 0; i < fromCache.length; i++) {
        if (fromCache[i].includes(qLower)) return true;
      }
    }
    const indexed = _storySearchSceneNames[rawId];
    if (Array.isArray(indexed)) {
      for (let j = 0; j < indexed.length; j++) {
        if (indexed[j].includes(qLower)) return true;
      }
    }
    return false;
  }

  function _filterStoryRowsForSearch(fullRows, qLower) {
    if (!qLower) return fullRows;
    const out = [];
    for (let i = 0; i < fullRows.length; i++) {
      const row = fullRows[i];
      const rawId = row && row.id != null ? String(row.id) : '';
      if (!rawId) continue;
      const title = String(row.name || '').toLowerCase();
      const titleHit = title.includes(qLower);
      const idHit = rawId.toLowerCase().includes(qLower);
      if (titleHit || idHit || _storyHasSceneNameMatch(rawId, qLower)) {
        if (!titleHit) _expandedStoryIds.add(rawId);
        out.push(row);
      }
    }
    return out;
  }

  function _filterScenesForSearchRow(orderedScenes, qLower, titleHit) {
    if (!qLower || titleHit) return orderedScenes.slice();
    return orderedScenes.filter((sc) => _sceneSearchBlobFromScene(sc).includes(qLower));
  }

  async function _fetchStorySceneNamesForSearch(storyId) {
    const id = String(storyId || '');
    if (!id) return;
    if (Object.prototype.hasOwnProperty.call(_storySearchSceneNames, id)) return;
    if (_storySearchInflight[id]) return _storySearchInflight[id];
    _storySearchInflight[id] = (async () => {
      try {
        let names = [];
        if (_postgresStoryMode() && window.touchBroadcastApi) {
          const r = await window.touchBroadcastApi.listScenes(id);
          if (r.ok && Array.isArray(r.data)) {
            names = r.data.map((s) => _sceneSearchBlobFromScene(s));
          }
          if (!names.length) {
            const r2 = await _fetchJson('/api/story-bundles/' + encodeURIComponent(id) + '/scenes');
            if (r2.ok && Array.isArray(r2.data)) {
              names = r2.data.map((s) => _sceneSearchBlobFromScene(s));
            }
          }
        } else {
          const r = await _fetchJson('/api/story-bundles/' + encodeURIComponent(id) + '/scenes');
          if (r.ok && Array.isArray(r.data)) {
            names = r.data.map((s) => _sceneSearchBlobFromScene(s));
          }
        }
        if (!Object.prototype.hasOwnProperty.call(_storySearchSceneNames, id)) _storySearchSceneNames[id] = names;
      } catch (_) {
        if (!Object.prototype.hasOwnProperty.call(_storySearchSceneNames, id)) _storySearchSceneNames[id] = [];
      } finally {
        delete _storySearchInflight[id];
      }
    })();
    return _storySearchInflight[id];
  }

  async function _runStorySearchIndexPass(fullRows, qLower, token) {
    if (!qLower || !Array.isArray(fullRows)) return;
    _prefillStorySearchIndexFromCaches(fullRows, qLower);
    _rerenderStoryListFromCache();
    const need = [];
    for (let i = 0; i < fullRows.length; i++) {
      const row = fullRows[i];
      const id = row && row.id != null ? String(row.id) : '';
      if (!id) continue;
      const title = String(row.name || '').toLowerCase();
      if (title.includes(qLower)) continue;
      if (id.toLowerCase().includes(qLower)) continue;
      if (Object.prototype.hasOwnProperty.call(_storySearchSceneNames, id)) continue;
      need.push(id);
    }
    const chunk = 6;
    for (let c = 0; c < need.length; c += chunk) {
      if (token !== _storySearchIndexToken) return;
      const slice = need.slice(c, c + chunk);
      await Promise.all(slice.map((id) => _fetchStorySceneNamesForSearch(id)));
      if (token !== _storySearchIndexToken) return;
      _rerenderStoryListFromCache();
    }
  }

  function _scheduleStorySearchUpdate() {
    if (_storySearchDebounceTimer) clearTimeout(_storySearchDebounceTimer);
    _storySearchDebounceTimer = setTimeout(() => {
      _storySearchDebounceTimer = null;
      const searchEl = document.getElementById('scene-story-bundle-search');
      const raw = searchEl ? String(searchEl.value || '').trim().toLowerCase() : '';
      if (raw === _storySearchQueryLower) return;
      _storySearchQueryLower = raw;
      _storySearchIndexToken += 1;
      const token = _storySearchIndexToken;
      _resetStorySearchSceneIndex();
      _rerenderStoryListFromCache();
      if (raw) {
        const rows = _postgresStoryMode() ? _lastBroadcastRows : _lastFileRows;
        _runStorySearchIndexPass(rows, raw, token).catch((e) => console.warn('[StoryBundle] search index:', e));
      }
    }, 320);
  }

  /**
   * After the active story/show is removed, clear map content (fills, markers) and show blank default framing.
   */
  async function _resetMapAfterActiveStoryGone(deletedStoryId) {
    const app = _appRef || window._appInstance || window.app;
    const sm = window.storyManager;
    try {
      const ctx = window.__touchStorySceneEdit;
      if (ctx && String(ctx.storyId || '') === String(deletedStoryId || '')) {
        window.__touchStorySceneEdit = null;
      }
    } catch (_) {}
    if (sm && typeof sm.clearStory === 'function') sm.clearStory();
    if (app && typeof app._clearSceneDirty === 'function') app._clearSceneDirty();
    if (app && typeof app._pmClearEditing === 'function') app._pmClearEditing();
    if (app && typeof app._withSceneDirtyMuted === 'function' && typeof app._applyHomeOrFreshView === 'function') {
      try {
        await app._withSceneDirtyMuted(() => app._applyHomeOrFreshView());
      } catch (e) {
        console.warn('[StoryBundle] map reset after story delete:', e);
      }
    } else if (app && typeof app._resetToBaseMap === 'function') {
      app._resetToBaseMap();
    }
    try {
      if (window.countryHighlight && typeof window.countryHighlight._populateStories === 'function') {
        window.countryHighlight._populateStories();
      }
    } catch (_) {}
  }

  /**
   * When the scene currently on the map is deleted (story still exists), clear map content and
   * default framing — same UX as deleting the whole show.
   */
  async function _resetMapAfterActiveSceneDeleted(storyId, sceneId) {
    const app = _appRef || window._appInstance || window.app;
    const sm = window.storyManager;
    try {
      const ctx = window.__touchStorySceneEdit;
      if (ctx
        && String(ctx.storyId || '') === String(storyId || '')
        && String(ctx.sceneId || '') === String(sceneId || '')) {
        window.__touchStorySceneEdit = null;
      }
    } catch (_) {}
    if (sm && typeof sm.clearStory === 'function') sm.clearStory();
    if (app && typeof app._clearSceneDirty === 'function') app._clearSceneDirty();
    if (app && typeof app._pmClearEditing === 'function') app._pmClearEditing();
    if (app && typeof app._withSceneDirtyMuted === 'function' && typeof app._applyHomeOrFreshView === 'function') {
      try {
        await app._withSceneDirtyMuted(() => app._applyHomeOrFreshView());
      } catch (e) {
        console.warn('[StoryBundle] map reset after scene delete:', e);
      }
    } else if (app && typeof app._resetToBaseMap === 'function') {
      app._resetToBaseMap();
    }
    try {
      if (window.countryHighlight && typeof window.countryHighlight._populateStories === 'function') {
        window.countryHighlight._populateStories();
      }
    } catch (_) {}
  }

  function _activeSlotFromStoryManager() {
    const sm = window.storyManager;
    if (!sm || typeof sm.getSlots !== 'function' || typeof sm.getActiveId !== 'function') return null;
    const activeSceneId = String(sm.getActiveId() || '').trim();
    if (!activeSceneId) return null;
    const slots = sm.getSlots();
    const hit = Array.isArray(slots)
      ? slots.find((s) => s && String(s.storyId || '').trim() === activeSceneId)
      : null;
    return hit && hit.slot ? Number(hit.slot) : null;
  }

  function _refreshToolbarSlotHighlight() {
    const app = _appRef || window._appInstance || window.app;
    if (!app || typeof app._refreshSlotIndicators !== 'function') return;
    app._refreshSlotIndicators(_activeSlotFromStoryManager());
  }

  function _dummyScenes(n) {
    const out = [];
    const count = Math.max(0, Number(n) || 0);
    for (let i = 0; i < count; i++) {
      out.push({ id: 'dummy-' + (i + 1), name: 'Scene ' + (i + 1) });
    }
    return out;
  }

  function _bumpSceneCacheGen(storyId) {
    const k = String(storyId || '');
    if (!k) return;
    _sceneCacheGen[k] = (_sceneCacheGen[k] | 0) + 1;
    delete _sceneCacheByStoryId[k];
  }

  async function _loadScenesForBroadcast(broadcastId, fallbackCount) {
    const id = String(broadcastId || '');
    if (!id) return;
    const genAtStart = _sceneCacheGen[id] | 0;
    _sceneCacheByStoryId[id] = { loading: true, scenes: [] };
    _renderBroadcastList(_lastBroadcastRows);
    let scenes = [];
    try {
      if (window.touchBroadcastApi && typeof window.touchBroadcastApi.listScenes === 'function') {
        const r = await window.touchBroadcastApi.listScenes(id);
        if (r.ok && Array.isArray(r.data)) {
          scenes = r.data.map((s) => ({
            id: s && s.id != null ? String(s.id) : '',
            name: s && s.name != null ? String(s.name) : 'Scene',
            isHome: false
          }));
        }
      }
    } catch (_) {
      scenes = [];
    }
    if (!scenes.length) {
      try {
        const fr = await fetch('/api/story-bundles/' + encodeURIComponent(id) + '/scenes', {
          credentials: 'same-origin',
          cache: 'no-store'
        });
        const data = await fr.json().catch(() => []);
        if (fr.ok && Array.isArray(data) && data.length) {
          scenes = data.map((s) => ({
            id: s && s.id != null ? String(s.id) : '',
            name: s && s.name != null ? String(s.name) : 'Scene',
            isHome: false
          }));
        }
      } catch (_) {
        scenes = [];
      }
    }
    if (!scenes.length) scenes = _dummyScenes(fallbackCount);
    if ((_sceneCacheGen[id] | 0) !== genAtStart) {
      _renderBroadcastList(_lastBroadcastRows);
      return;
    }
    _sceneCacheByStoryId[id] = { loading: false, scenes };
    _renderBroadcastList(_lastBroadcastRows);
  }

  async function _getSceneByStory(storyId, sceneId) {
    if (_postgresStoryMode() && window.touchBroadcastApi && !_rowIsFileOnlyStory(storyId)) {
      return window.touchBroadcastApi.getScene(storyId, sceneId);
    }
    const r = await fetch(
      '/api/story-bundles/' + encodeURIComponent(storyId) + '/scenes/' + encodeURIComponent(sceneId),
      { credentials: 'same-origin' }
    );
    const data = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data };
  }

  async function _patchSceneByStory(storyId, sceneId, body) {
    if (_postgresStoryMode() && window.touchBroadcastApi && !_rowIsFileOnlyStory(storyId)) {
      return window.touchBroadcastApi.patchScene(storyId, sceneId, body || {});
    }
    const r = await fetch(
      '/api/story-bundles/' + encodeURIComponent(storyId) + '/scenes/' + encodeURIComponent(sceneId),
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(body || {})
      }
    );
    const data = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data };
  }

  async function _patchStoryById(storyId, body) {
    const sid = String(storyId || '').trim();
    if (!sid) return { ok: false, status: 400, data: { error: 'Missing story id' } };
    if (_postgresStoryMode() && window.touchBroadcastApi && !_rowIsFileOnlyStory(sid)) {
      return window.touchBroadcastApi.patchBroadcast(sid, body || {});
    }
    const r = await fetch('/api/story-bundles/' + encodeURIComponent(sid), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body || {})
    });
    const data = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data };
  }

  async function _deleteSceneByStory(storyId, sceneId) {
    if (_postgresStoryMode() && window.touchBroadcastApi && !_rowIsFileOnlyStory(storyId)) {
      return window.touchBroadcastApi.deleteScene(storyId, sceneId);
    }
    const r = await fetch(
      '/api/story-bundles/' + encodeURIComponent(storyId) + '/scenes/' + encodeURIComponent(sceneId),
      { method: 'DELETE', credentials: 'same-origin' }
    );
    const data = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data };
  }

  async function _createSceneByStory(storyId, body) {
    if (_postgresStoryMode() && window.touchBroadcastApi && !_rowIsFileOnlyStory(storyId)) {
      return window.touchBroadcastApi.createScene(storyId, body || {});
    }
    const headers = { 'Content-Type': 'application/json' };
    try {
      if (typeof window.TOUCH_getClientMaxScenesPerStoryForApi === 'function') {
        headers['X-Touch-Max-Scenes-Per-Story'] = window.TOUCH_getClientMaxScenesPerStoryForApi();
      }
    } catch (_) {}
    const r = await fetch('/api/story-bundles/' + encodeURIComponent(storyId) + '/scenes', {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      body: JSON.stringify(body || {})
    });
    const data = await r.json().catch(() => null);
    return { ok: r.ok, status: r.status, data };
  }

  function _normalizeSceneName(name) {
    return String(name == null ? '' : name).trim().toLowerCase();
  }

  function _normalizeStoryTitle(name) {
    return String(name == null ? '' : name).trim().toLowerCase();
  }

  function _storyDisplayNameExistsGlobally(nextName, excludeStoryId) {
    const norm = _normalizeStoryTitle(nextName);
    const ex = String(excludeStoryId || '').trim();
    if (!norm) return false;
    const rows = _postgresStoryMode() ? _lastBroadcastRows : _lastFileRows;
    if (!Array.isArray(rows)) return false;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r) continue;
      const rid = String(r.id != null ? r.id : '').trim();
      if (ex && rid === ex) continue;
      if (_normalizeStoryTitle(r.name) === norm) return true;
    }
    return false;
  }

  async function _sceneNameExistsInStory(storyId, sceneName, excludeSceneId) {
    const sid = String(storyId || '').trim();
    const norm = _normalizeSceneName(sceneName);
    if (!sid || !norm) return false;
    let rows = [];
    try {
      if (_postgresStoryMode() && window.touchBroadcastApi && typeof window.touchBroadcastApi.listScenes === 'function') {
        const r = await window.touchBroadcastApi.listScenes(sid);
        if (r && r.ok && Array.isArray(r.data)) rows = r.data;
        if (!rows.length) {
          const r2 = await fetch('/api/story-bundles/' + encodeURIComponent(sid) + '/scenes', {
            credentials: 'same-origin',
            cache: 'no-store'
          });
          const data = await r2.json().catch(() => []);
          if (r2.ok && Array.isArray(data)) rows = data;
        }
      } else {
        const r = await fetch('/api/story-bundles/' + encodeURIComponent(sid) + '/scenes', {
          credentials: 'same-origin',
          cache: 'no-store'
        });
        const data = await r.json().catch(() => []);
        if (r.ok && Array.isArray(data)) rows = data;
      }
    } catch (_) {
      rows = [];
    }
    const exid = String(excludeSceneId || '').trim();
    return rows.some((s) => {
      if (!s) return false;
      const sid2 = String(s.id == null ? '' : s.id).trim();
      if (exid && sid2 === exid) return false;
      return _normalizeSceneName(s.name == null ? sid2 : s.name) === norm;
    });
  }

  async function _setHomeSceneByStory(storyId, sceneId) {
    const sid = String(storyId || '').trim();
    const scid = String(sceneId || '').trim();
    if (!sid || !scid) return { ok: false, status: 400, data: { error: 'Missing story or scene id' } };
    if (_postgresStoryMode() && window.touchBroadcastApi && typeof window.touchBroadcastApi.postHome === 'function'
      && !_rowIsFileOnlyStory(sid)) {
      return window.touchBroadcastApi.postHome(sid, scid);
    }
    try {
      const bundle = await getBundle(sid);
      if (!bundle || typeof bundle !== 'object') return { ok: false, status: 404, data: { error: 'Story not found' } };
      bundle.homeSceneId = scid;
      bundle.sceneIds = Array.isArray(bundle.sceneIds) ? bundle.sceneIds.map((x) => String(x)) : [];
      if (bundle.homeSceneId && !bundle.sceneIds.includes(bundle.homeSceneId)) bundle.sceneIds.unshift(bundle.homeSceneId);
      const saveResp = await fetch('/api/story-bundles/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(bundle)
      });
      const data = await saveResp.json().catch(() => null);
      return { ok: saveResp.ok, status: saveResp.status, data };
    } catch (e) {
      return { ok: false, status: 500, data: { error: e && e.message ? e.message : 'Could not set Home scene' } };
    }
  }

  async function saveCurrentEditedSceneFromMap() {
    let ctx = window.__touchStorySceneEdit;
    if (!ctx || !ctx.storyId || !ctx.sceneId) {
      const storySel = document.getElementById('scene-story-select');
      const sceneSel = document.getElementById('scene-scene-select');
      let storyId = String(
        (storySel && storySel.value) ||
        window.__touchActiveBroadcastId ||
        window.__touchActiveStoryId ||
        ''
      ).trim();
      let sceneId = String((sceneSel && sceneSel.value) || '').trim();
      const sm = window.storyManager;
      const onMapSceneId = sm && typeof sm.getActiveId === 'function' ? String(sm.getActiveId() || '').trim() : '';
      // Story Manager tab can leave scene dropdowns unset even though the map shows a scene (e.g. Home from Set active).
      if (storyId && !sceneId && onMapSceneId) sceneId = onMapSceneId;
      if (!storyId && onMapSceneId) {
        const fb = String(window.__touchActiveBroadcastId || window.__touchActiveStoryId || '').trim();
        if (fb) {
          storyId = fb;
          sceneId = onMapSceneId;
        }
      }
      if (!storyId || !sceneId) return { ok: false, skipped: true };
      const storyName =
        storySel && storySel.selectedOptions && storySel.selectedOptions[0]
          ? String(storySel.selectedOptions[0].textContent || storyId).trim()
          : storyId;
      const sceneName =
        sceneSel && sceneSel.selectedOptions && sceneSel.selectedOptions[0]
          ? String(sceneSel.selectedOptions[0].textContent || sceneId).trim()
          : sceneId;
      ctx = { storyId, sceneId, storyName, sceneName };
      window.__touchStorySceneEdit = ctx;
    }
    const sm = window.storyManager;
    if (!sm || typeof sm.buildStoryPayload !== 'function') return { ok: false, skipped: true };
    const payload = await sm.buildStoryPayload(String(ctx.sceneName || 'Scene'), String(ctx.sceneId));
    if (!payload) {
      const err = sm.getLastSaveError ? sm.getLastSaveError() : '';
      return { ok: false, error: err || 'Could not build scene payload' };
    }
    const patchBody = { payload, name: String(ctx.sceneName || payload.name || 'Scene') };
    const pr = await _patchSceneByStory(String(ctx.storyId), String(ctx.sceneId), patchBody);
    if (!pr.ok) {
      return { ok: false, error: (pr.data && pr.data.error) || 'Save failed' };
    }
    if (typeof sm.setStoryCacheEntry === 'function') {
      sm.setStoryCacheEntry(String(ctx.sceneId), payload);
    }
    _bumpSceneCacheGen(String(ctx.storyId));
    return { ok: true };
  }

  function _sceneActionButtons(storyId, sceneId) {
    const deleteKey = String(storyId || '') + '::' + String(sceneId || '');
    const confirmDelete = _pendingSceneDeleteKey === deleteKey;
    const openBtn =
      '<button type="button" class="scene-story-tree-scene-btn" data-scene-action="open" data-story-id="' +
      _esc(storyId) +
      '" data-scene-id="' +
      _esc(sceneId) +
      '" data-scene-home="0">Open</button>';
    const deleteBtn = confirmDelete
      ? '<span class="scene-story-tree-delete-confirm">' +
        '<button type="button" class="scene-story-tree-scene-btn scene-story-tree-scene-btn--danger" data-scene-action="delete-confirm" data-story-id="' +
        _esc(storyId) +
        '" data-scene-id="' +
        _esc(sceneId) +
        '">Yes</button>' +
        '<button type="button" class="scene-story-tree-scene-btn" data-scene-action="delete-cancel" data-story-id="' +
        _esc(storyId) +
        '" data-scene-id="' +
        _esc(sceneId) +
        '">No</button>' +
        '</span>'
      : '<button type="button" class="scene-story-tree-scene-btn scene-story-tree-scene-btn--danger" data-scene-action="delete" data-story-id="' +
        _esc(storyId) +
        '" data-scene-id="' +
        _esc(sceneId) +
        '" data-scene-home="0">Delete</button>';
    return '<span class="scene-story-tree-scene-actions">' + openBtn + deleteBtn + '</span>';
  }

  function _computeNextAutoSceneName(scenes) {
    const used = new Set();
    (Array.isArray(scenes) ? scenes : []).forEach((sc) => {
      const n = String(sc && sc.name ? sc.name : '').trim();
      const m = /^scene\s*(\d+)$/i.exec(n);
      if (m) used.add(parseInt(m[1], 10));
    });
    let i = 1;
    while (used.has(i) && i < 10000) i += 1;
    return 'Scene ' + String(i);
  }

  async function _nextAutoSceneName(storyId, fallbackCount) {
    const sid = String(storyId || '');
    const cached = _sceneCacheByStoryId[sid];
    if (cached && Array.isArray(cached.scenes)) return _computeNextAutoSceneName(cached.scenes);
    try {
      if (_postgresStoryMode()) await _loadScenesForBroadcast(sid, Number(fallbackCount) || 0);
      else await _loadScenesForBundle(sid);
      const re = _sceneCacheByStoryId[sid];
      if (re && Array.isArray(re.scenes)) return _computeNextAutoSceneName(re.scenes);
    } catch (_) {}
    return 'Scene 1';
  }

  async function _shouldCreateSceneFromCurrentMap() {
    return new Promise((resolve) => {
      const oldOverlay = document.getElementById('scene-add-source-overlay');
      const oldModal = document.getElementById('scene-add-source-modal');
      if (oldOverlay) oldOverlay.remove();
      if (oldModal) oldModal.remove();

      const overlay = document.createElement('div');
      overlay.id = 'scene-add-source-overlay';
      overlay.style.position = 'fixed';
      overlay.style.inset = '0';
      overlay.style.background = 'rgba(0, 0, 0, 0.35)';
      overlay.style.zIndex = '100100';
      document.body.appendChild(overlay);

      const modal = document.createElement('div');
      modal.id = 'scene-add-source-modal';
      modal.style.position = 'fixed';
      modal.style.zIndex = '100101';
      modal.style.width = 'min(420px, calc(100vw - 32px))';
      modal.style.top = '50%';
      modal.style.left = '50%';
      modal.style.transform = 'translate(-50%, -50%)';
      modal.style.background = '#ffffff';
      modal.style.color = '#111111';
      modal.style.border = '1px solid #d7d7d7';
      modal.style.borderRadius = '8px';
      modal.style.padding = '14px 14px 12px';
      modal.style.boxShadow = '0 12px 28px rgba(0,0,0,0.22)';
      modal.innerHTML =
        '<div style="font-size:16px;font-weight:700;margin-bottom:10px;">Add Scene</div>' +
        '<div style="font-size:13px;line-height:1.45;margin-bottom:14px;">' +
          'Add scene from current map state?<br><br>' +
          'Yes = copy current view/fills/markers<br>' +
          'No = start with an empty scene' +
        '</div>' +
        '<div style="display:flex;gap:8px;justify-content:flex-end;">' +
          '<button type="button" id="scene-add-source-no" style="height:30px;padding:0 12px;border:1px solid #b8b8b8;background:#fff;color:#111;border-radius:4px;cursor:pointer;">No</button>' +
          '<button type="button" id="scene-add-source-yes" style="height:30px;padding:0 12px;border:1px solid #1b5fd1;background:#2f72e5;color:#fff;border-radius:4px;cursor:pointer;">Yes</button>' +
        '</div>';
      document.body.appendChild(modal);

      const done = (v) => {
        overlay.remove();
        modal.remove();
        resolve(!!v);
      };

      modal.querySelector('#scene-add-source-yes').addEventListener('click', () => done(true));
      modal.querySelector('#scene-add-source-no').addEventListener('click', () => done(false));
      overlay.addEventListener('click', () => done(false));
    });
  }

  /**
   * "Copy current map vs empty" prompt only when the story already has at least one scene
   * (user is branching from existing work). First scene uses the current map without asking.
   */
  async function _shouldCreateSceneFromCurrentMapIfStoryHasScenes(existingSceneCount) {
    const n = Math.max(0, Number(existingSceneCount) || 0);
    if (n < 1) return true;
    return _shouldCreateSceneFromCurrentMap();
  }

  async function _canCreateSceneForStory(storyId, fallbackCount) {
    const sid = String(storyId || '');
    if (!sid) return { ok: false, count: 0 };
    const cached = _sceneCacheByStoryId[sid];
    if (cached && Array.isArray(cached.scenes)) {
      return { ok: cached.scenes.length < _maxScenesPerStory(), count: cached.scenes.length };
    }
    try {
      if (_postgresStoryMode()) await _loadScenesForBroadcast(sid, Number(fallbackCount) || 0);
      else await _loadScenesForBundle(sid);
      const re = _sceneCacheByStoryId[sid];
      const c = re && Array.isArray(re.scenes) ? re.scenes.length : (Number(fallbackCount) || 0);
      return { ok: c < _maxScenesPerStory(), count: c };
    } catch (_) {
      const c = Number(fallbackCount) || 0;
      return { ok: c < _maxScenesPerStory(), count: c };
    }
  }

  async function _startInlineSceneRename(nameEl) {
    const sceneEl = nameEl && nameEl.closest ? nameEl.closest('.scene-story-tree-scene') : null;
    if (!sceneEl) return false;
    const storyId = sceneEl.getAttribute('data-story-id');
    const sceneId = sceneEl.getAttribute('data-scene-id');
    if (!storyId || !sceneId) return false;
    if (sceneEl.querySelector('.scene-story-tree-scene-name-edit')) return true;
    const oldName = String(nameEl.textContent || '').trim() || 'Scene';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'scene-story-tree-scene-name-edit';
    input.value = oldName;
    nameEl.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
      const finish = async (commit) => {
      if (done) return;
      done = true;
      const nextSpan = document.createElement('span');
      nextSpan.className = 'scene-story-tree-scene-name';
      const nextName = String(input.value || '').trim();
      if (!commit) {
        nextSpan.textContent = oldName;
        input.replaceWith(nextSpan);
        return;
      }
      if (!nextName) {
        window.alert('Scene name is required.');
        nextSpan.textContent = oldName;
        input.replaceWith(nextSpan);
        return;
      }
      if (nextName.length > MAX_STORY_SCENE_NAME_LEN) {
        window.alert('Scene name must be at most ' + MAX_STORY_SCENE_NAME_LEN + ' characters.');
        nextSpan.textContent = oldName;
        input.replaceWith(nextSpan);
        return;
      }
      if (nextName === oldName) {
        nextSpan.textContent = oldName;
        input.replaceWith(nextSpan);
        return;
      }
      const duplicate = await _sceneNameExistsInStory(storyId, nextName, sceneId);
      if (duplicate) {
        window.alert('A scene named "' + nextName + '" already exists in this story.');
        nextSpan.textContent = oldName;
        input.replaceWith(nextSpan);
        return;
      }
      const rr = await _patchSceneByStory(storyId, sceneId, { name: nextName });
      if (!rr.ok) {
        window.alert((rr.data && rr.data.error) || 'Rename failed');
        nextSpan.textContent = oldName;
        input.replaceWith(nextSpan);
        return;
      }
      nextSpan.textContent = nextName;
      input.replaceWith(nextSpan);
      _bumpSceneCacheGen(storyId);
      if (_postgresStoryMode()) await _loadScenesForBroadcast(storyId, 0);
      else await _loadScenesForBundle(storyId);
      await refreshList();
    };
    input.addEventListener('keydown', (ke) => {
      if (ke.key === 'Enter') finish(true);
      if (ke.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    return true;
  }

  async function _startInlineStoryRename(nameEl) {
    const row = nameEl && nameEl.closest ? nameEl.closest('.scene-story-bundle-row') : null;
    if (!row) return false;
    const storyId =
      row.getAttribute('data-broadcast-id') || row.getAttribute('data-bundle-id') || '';
    if (!storyId) return false;
    if (row.querySelector('.scene-story-bundle-row__name-edit')) return true;
    const oldName = String(nameEl.textContent || '').trim() || 'Story';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'scene-story-bundle-row__name-edit';
    input.value = oldName;
    nameEl.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = async (commit) => {
      if (done) return;
      done = true;
      const nextDiv = document.createElement('div');
      nextDiv.className = 'scene-story-bundle-row__name';
      const nextName = String(input.value || '').trim();
      if (!commit) {
        nextDiv.textContent = oldName;
        input.replaceWith(nextDiv);
        return;
      }
      if (!nextName) {
        window.alert('Story name is required.');
        nextDiv.textContent = oldName;
        input.replaceWith(nextDiv);
        return;
      }
      if (nextName.length > MAX_STORY_SCENE_NAME_LEN) {
        window.alert('Story name must be at most ' + MAX_STORY_SCENE_NAME_LEN + ' characters.');
        nextDiv.textContent = oldName;
        input.replaceWith(nextDiv);
        return;
      }
      if (nextName === oldName) {
        nextDiv.textContent = oldName;
        input.replaceWith(nextDiv);
        return;
      }
      if (_storyDisplayNameExistsGlobally(nextName, storyId)) {
        window.alert('A story named "' + nextName + '" already exists.');
        nextDiv.textContent = oldName;
        input.replaceWith(nextDiv);
        return;
      }
      const rr = await _patchStoryById(storyId, { name: nextName });
      if (!rr.ok) {
        window.alert((rr.data && rr.data.error) || 'Rename failed');
        nextDiv.textContent = oldName;
        input.replaceWith(nextDiv);
        return;
      }
      nextDiv.textContent = nextName;
      input.replaceWith(nextDiv);
      await refreshList();
    };
    input.addEventListener('keydown', (ke) => {
      if (ke.key === 'Enter') finish(true);
      if (ke.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    return true;
  }

  function _sceneVisibilityEyeControl(storyId, sceneId) {
    const sid = String(storyId || '');
    const scid = String(sceneId || '');
    const slotMap = _quickSlotsByStoryId[sid] || {};
    const slotN = slotMap[scid] ? Number(slotMap[scid]) : 0;
    const eyeOpenSvg =
      '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false">' +
      '<path d="M12 5C6.5 5 2.1 8.4 1 12c1.1 3.6 5.5 7 11 7s9.9-3.4 11-7c-1.1-3.6-5.5-7-11-7zm0 12c-2.8 0-5-2.2-5-5s2.2-5 5-5 5 2.2 5 5-2.2 5-5 5zm0-8.2A3.2 3.2 0 1 0 12 15.2 3.2 3.2 0 0 0 12 8.8z" fill="currentColor"/>' +
      '</svg>';
    const eyeClosedSvg =
      '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false">' +
      '<path d="M2.7 3.9 1.3 5.3l3.1 3.1C2.9 9.5 1.6 10.9 1 12c1.1 3.6 5.5 7 11 7 2.1 0 4-.5 5.7-1.4l4 4 1.4-1.4L2.7 3.9zm9.3 13.1c-2.8 0-5-2.2-5-5 0-.7.1-1.3.4-1.9l2.1 2.1a3.2 3.2 0 0 0 4.3 4.3l1.7 1.7c-.9.5-2 .8-3.5.8zm0-10c5.5 0 9.9 3.4 11 7-.4 1.3-1.4 2.7-2.8 3.8L18.7 16c.8-1 .3-2.7-.7-3.7s-2.7-1.5-3.7-.7L11.8 9.1c.1 0 .1-.1.2-.1z" fill="currentColor"/>' +
      '</svg>';
    const icon = slotN ? eyeOpenSvg : eyeClosedSvg;
    return (
      '<button type="button" class="scene-story-tree-scene-btn scene-story-tree-scene-btn--eye scene-story-tree-scene-eye-left' +
      (slotN ? ' is-on' : '') +
      '" data-scene-action="toggle-visible" data-story-id="' +
      _esc(storyId) +
      '" data-scene-id="' +
      _esc(sceneId) +
      '" data-scene-home="0" title="' +
      (slotN ? 'Hide from toolbar' : 'Show on toolbar') +
      '">' +
      icon +
      '</button>'
    );
  }

  async function _fileStoryApplyToolbarSlots(storyId) {
    const sid = String(storyId || '');
    if (!sid) return;
    const bundle = await getBundle(sid);
    const visible = (typeof window.TOUCH_getEffectiveMaxScenesPerStory === 'function' ? window.TOUCH_getEffectiveMaxScenesPerStory() : 12);
    const quick = bundle && bundle.quickSlots && typeof bundle.quickSlots === 'object' ? bundle.quickSlots : {};
    let sceneRows = [];
    try {
      const r = await _fetchJson('/api/story-bundles/' + encodeURIComponent(sid) + '/scenes');
      if (r.ok && Array.isArray(r.data)) sceneRows = r.data;
    } catch (_) {}
    const nameById = Object.create(null);
    sceneRows.forEach((s) => {
      if (s && s.id) nameById[String(s.id)] = String(s.name || s.id);
    });
    const payload = [];
    for (let i = 1; i <= visible; i++) {
      const sceneIdRaw = quick && quick[String(i)] ? String(quick[String(i)]) : null;
      const sceneId = sceneIdRaw && nameById[sceneIdRaw] ? sceneIdRaw : null;
      payload.push({ slot: i, storyId: sceneId, name: sceneId ? nameById[sceneId] : null });
    }
    await fetch('/api/stories/slots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(payload)
    }).catch(() => null);
  }

  async function _setSceneSlotForStory(storyId, sceneId, sceneName, slotN) {
    const sid = String(storyId || '');
    const scid = String(sceneId || '');
    if (!sid || !scid) return false;
    const n = Math.max(1, Math.min(12, parseInt(slotN, 10) || 0));
    if (!n) return false;
    if (_postgresStoryMode() && window.touchBroadcastApi) {
      const qs = await window.touchBroadcastApi.getQuickSlots(sid);
      const slots = qs.ok && qs.data && typeof qs.data === 'object' ? { ...qs.data } : {};
      Object.keys(slots).forEach((k) => {
        if (String(slots[k]) === scid && Number(k) !== n) delete slots[k];
      });
      slots[String(n)] = scid;
      const pr = await window.touchBroadcastApi.postQuickSlots(sid, slots);
      if (pr && pr.ok) {
        const map = {};
        Object.keys(slots).forEach((k) => {
          const v = slots[k];
          if (v) map[String(v)] = Number(k);
        });
        _quickSlotsByStoryId[sid] = map;
      }
      return !!pr.ok;
    }
    const bundle = await getBundle(sid);
    if (!bundle || typeof bundle !== 'object') return false;
    if (!bundle.quickSlots || typeof bundle.quickSlots !== 'object') bundle.quickSlots = {};
    Object.keys(bundle.quickSlots).forEach((k) => {
      if (String(bundle.quickSlots[k]) === scid && Number(k) !== n) delete bundle.quickSlots[k];
    });
    bundle.quickSlots[String(n)] = scid;
    bundle.updatedAt = new Date().toISOString();
    await saveBundle(bundle);
    const map = {};
    Object.keys(bundle.quickSlots || {}).forEach((k) => {
      const v = bundle.quickSlots[k];
      if (v) map[String(v)] = Number(k);
    });
    _quickSlotsByStoryId[sid] = map;
    if (window.__touchActiveStoryId === sid) await _fileStoryApplyToolbarSlots(sid);
    return true;
  }

  async function _saveQuickSlotMapForStory(storyId, sceneToSlotMap) {
    const sid = String(storyId || '');
    if (!sid) return false;
    const map = sceneToSlotMap && typeof sceneToSlotMap === 'object' ? sceneToSlotMap : {};
    const slotObj = {};
    Object.keys(map).forEach((sceneId) => {
      const sc = String(sceneId || '');
      const n = Math.max(1, Math.min(12, parseInt(map[sceneId], 10) || 0));
      if (n) slotObj[String(n)] = sc;
    });
    const mapCopy = Object.assign({}, map);
    if (_postgresStoryMode() && window.touchBroadcastApi) {
      const pr = await window.touchBroadcastApi.postQuickSlots(sid, slotObj);
      if (!pr || !pr.ok) return false;
      _quickSlotsByStoryId[sid] = mapCopy;
      return true;
    }
    const bundle = await getBundle(sid);
    if (!bundle || typeof bundle !== 'object') return false;
    bundle.quickSlots = slotObj;
    bundle.updatedAt = new Date().toISOString();
    await saveBundle(bundle);
    _quickSlotsByStoryId[sid] = mapCopy;
    if (window.__touchActiveStoryId === sid) await _fileStoryApplyToolbarSlots(sid);
    return true;
  }

  async function _clearSceneSlotForStory(storyId, sceneId) {
    const sid = String(storyId || '');
    const scid = String(sceneId || '');
    if (!sid || !scid) return false;
    if (_postgresStoryMode() && window.touchBroadcastApi) {
      const qs = await window.touchBroadcastApi.getQuickSlots(sid);
      const slots = qs.ok && qs.data && typeof qs.data === 'object' ? { ...qs.data } : {};
      let changed = false;
      Object.keys(slots).forEach((k) => {
        if (String(slots[k]) === scid) {
          delete slots[k];
          changed = true;
        }
      });
      if (!changed) return true;
      const pr = await window.touchBroadcastApi.postQuickSlots(sid, slots);
      if (pr && pr.ok) {
        const map = {};
        Object.keys(slots).forEach((k) => {
          const v = slots[k];
          if (v) map[String(v)] = Number(k);
        });
        _quickSlotsByStoryId[sid] = map;
      }
      return !!pr.ok;
    }
    const bundle = await getBundle(sid);
    if (!bundle || typeof bundle !== 'object') return false;
    if (!bundle.quickSlots || typeof bundle.quickSlots !== 'object') bundle.quickSlots = {};
    let changed = false;
    Object.keys(bundle.quickSlots).forEach((k) => {
      if (String(bundle.quickSlots[k]) === scid) {
        delete bundle.quickSlots[k];
        changed = true;
      }
    });
    if (!changed) return true;
    bundle.updatedAt = new Date().toISOString();
    await saveBundle(bundle);
    const map = {};
    Object.keys(bundle.quickSlots || {}).forEach((k) => {
      const v = bundle.quickSlots[k];
      if (v) map[String(v)] = Number(k);
    });
    _quickSlotsByStoryId[sid] = map;
    if (window.__touchActiveStoryId === sid) await _fileStoryApplyToolbarSlots(sid);
    return true;
  }

  async function _loadQuickSlotsForStory(storyId) {
    const sid = String(storyId || '');
    if (!sid) return;
    try {
      if (_postgresStoryMode() && window.touchBroadcastApi) {
        const qs = await window.touchBroadcastApi.getQuickSlots(sid);
        const slots = qs.ok && qs.data && typeof qs.data === 'object' ? qs.data : {};
        const map = {};
        Object.keys(slots).forEach((k) => {
          const v = slots[k];
          if (v) map[String(v)] = Number(k);
        });
        _quickSlotsByStoryId[sid] = map;
        return;
      }
      const b = await getBundle(sid);
      const q = b && b.quickSlots && typeof b.quickSlots === 'object' ? b.quickSlots : {};
      const map = {};
      Object.keys(q).forEach((k) => {
        const v = q[k];
        if (v) map[String(v)] = Number(k);
      });
      _quickSlotsByStoryId[sid] = map;
    } catch (_) {}
  }

  function _buildOrderedQuickSlotMap(storyId, orderedSceneIds) {
    const sid = String(storyId || '');
    const current = _quickSlotsByStoryId[sid] || {};
    const selected = new Set();
    Object.keys(current).forEach((sceneId) => {
      if (current[sceneId]) selected.add(String(sceneId));
    });
    const out = Object.create(null);
    let slot = 1;
    (Array.isArray(orderedSceneIds) ? orderedSceneIds : []).forEach((sceneId) => {
      const scid = String(sceneId || '');
      if (!scid || !selected.has(scid)) return;
      if (slot <= 12) out[scid] = slot++;
    });
    return out;
  }

  async function _autoAssignNewSceneSlot(storyId, sceneId, sceneName) {
    const sid = String(storyId || '');
    const scid = String(sceneId || '');
    if (!sid || !scid) return;
    if (_postgresStoryMode() && window.touchBroadcastApi) {
      const gr = await window.touchBroadcastApi.getBroadcast(sid);
      const visible = (typeof window.TOUCH_getEffectiveMaxScenesPerStory === 'function' ? window.TOUCH_getEffectiveMaxScenesPerStory() : 12);
      const qs = await window.touchBroadcastApi.getQuickSlots(sid);
      const slots = qs.ok && qs.data && typeof qs.data === 'object' ? { ...qs.data } : {};
      let pick = 0;
      for (let i = 1; i <= visible; i++) {
        if (!slots[String(i)]) { pick = i; break; }
      }
      if (!pick) return;
      slots[String(pick)] = scid;
      const pr = await window.touchBroadcastApi.postQuickSlots(sid, slots);
      if (pr && pr.ok) {
        const map = {};
        Object.keys(slots).forEach((k) => {
          const v = slots[k];
          if (v) map[String(v)] = Number(k);
        });
        _quickSlotsByStoryId[sid] = map;
      }
      return;
    }
    const bundle = await getBundle(sid);
    if (!bundle || typeof bundle !== 'object') return;
    if (!bundle.quickSlots || typeof bundle.quickSlots !== 'object') bundle.quickSlots = {};
    const visible = (typeof window.TOUCH_getEffectiveMaxScenesPerStory === 'function' ? window.TOUCH_getEffectiveMaxScenesPerStory() : 12);
    let pick = 0;
    for (let i = 1; i <= visible; i++) {
      if (!bundle.quickSlots[String(i)]) { pick = i; break; }
    }
    if (!pick) return;
    bundle.quickSlots[String(pick)] = scid;
    bundle.updatedAt = new Date().toISOString();
    await saveBundle(bundle);
    const map = {};
    Object.keys(bundle.quickSlots || {}).forEach((k) => {
      const v = bundle.quickSlots[k];
      if (v) map[String(v)] = Number(k);
    });
    _quickSlotsByStoryId[sid] = map;
    if (window.__touchActiveStoryId === sid) await _fileStoryApplyToolbarSlots(sid);
  }

  async function autoAssignNewSceneSlot(storyId, sceneId, sceneName) {
    return _autoAssignNewSceneSlot(storyId, sceneId, sceneName);
  }

  async function _loadScenesForBundle(bundleId) {
    const id = String(bundleId || '');
    if (!id) return;
    const genAtStart = _sceneCacheGen[id] | 0;
    _sceneCacheByStoryId[id] = { loading: true, scenes: [] };
    _renderList(_lastFileRows);
    let scenes = [];
    try {
      const r = await _fetchJson('/api/story-bundles/' + encodeURIComponent(id) + '/scenes');
      if (r.ok && Array.isArray(r.data)) {
        scenes = r.data.map((s) => ({
          id: s && s.id != null ? String(s.id) : '',
          name: s && s.name != null ? String(s.name) : 'Scene',
          isHome: false
        }));
      }
    } catch (_) { scenes = []; }
    if ((_sceneCacheGen[id] | 0) !== genAtStart) {
      _renderList(_lastFileRows);
      return;
    }
    _sceneCacheByStoryId[id] = { loading: false, scenes };
    _renderList(_lastFileRows);
  }

  function _scenePayloadBasemapValue(baseType) {
    const t = String(baseType || '').toLowerCase();
    if (t === 'satellite' || t === 'sat') return 'satellite';
    if (t === 'dark') return 'dark';
    if (t === 'light') return 'light';
    return 'custom';
  }

  async function syncActiveStoryBasemap(baseType) {
    const sid = String(window.__touchActiveBroadcastId || window.__touchActiveStoryId || '').trim();
    if (!sid) return { ok: false, reason: 'no-active-story' };
    const env = _captureBasemapEnvelope();
    const sceneBase = _scenePayloadBasemapValue(baseType);

    try {
      if (_postgresStoryMode() && window.touchBroadcastApi) {
        const br = await window.touchBroadcastApi.getBroadcast(sid);
        if (br && br.ok && br.data) {
          const prevPayload = typeof br.data.payload === 'object' ? br.data.payload : {};
          const nextPayload = Object.assign({}, prevPayload, { basemapEnvelope: env });
          await window.touchBroadcastApi.patchBroadcast(sid, { payload: nextPayload });
        } else {
          const bundle = await getBundle(sid);
          if (bundle && typeof bundle === 'object') {
            bundle.basemapEnvelope = env;
            bundle.updatedAt = new Date().toISOString();
            await saveBundle(bundle);
          }
        }
      } else {
        const bundle = await getBundle(sid);
        if (bundle && typeof bundle === 'object') {
          bundle.basemapEnvelope = env;
          bundle.updatedAt = new Date().toISOString();
          await saveBundle(bundle);
        }
      }
    } catch (e) {
      return { ok: false, reason: 'story-save-failed', error: e && e.message ? e.message : String(e) };
    }

    let sceneRows = [];
    try {
      if (_postgresStoryMode() && window.touchBroadcastApi) {
        const lr = await window.touchBroadcastApi.listScenes(sid);
        sceneRows = lr && lr.ok && Array.isArray(lr.data) ? lr.data : [];
        if (!sceneRows.length) {
          const lr2 = await _fetchJson('/api/story-bundles/' + encodeURIComponent(sid) + '/scenes');
          sceneRows = lr2 && lr2.ok && Array.isArray(lr2.data) ? lr2.data : [];
        }
      } else {
        const lr = await _fetchJson('/api/story-bundles/' + encodeURIComponent(sid) + '/scenes');
        sceneRows = lr && lr.ok && Array.isArray(lr.data) ? lr.data : [];
      }
    } catch (_) {
      sceneRows = [];
    }

    for (let i = 0; i < sceneRows.length; i++) {
      const row = sceneRows[i];
      const scid = row && row.id ? String(row.id) : '';
      if (!scid) continue;
      try {
        const gr = await _getSceneByStory(sid, scid);
        const payload = gr && gr.ok && gr.data && typeof gr.data.payload === 'object' ? gr.data.payload : null;
        if (!payload) continue;
        const nextPayload = Object.assign({}, payload, { basemap: sceneBase });
        await _patchSceneByStory(sid, scid, { payload: nextPayload });
      } catch (_) {}
    }
    return { ok: true };
  }

  function _isActiveSceneInStory(storyId, sceneId) {
    const sid = String(storyId || '').trim();
    const scid = String(sceneId || '').trim();
    if (!sid || !scid) return false;
    const activeStoryId = String(window.__touchActiveBroadcastId || window.__touchActiveStoryId || '').trim();
    if (!activeStoryId || activeStoryId !== sid) return false;
    const ctx = window.__touchStorySceneEdit;
    if (ctx && String(ctx.storyId || '').trim() === sid && String(ctx.sceneId || '').trim() === scid) return true;
    const sm = window.storyManager;
    const activeSceneId = sm && typeof sm.getActiveId === 'function' ? String(sm.getActiveId() || '').trim() : '';
    return !!(activeSceneId && activeSceneId === scid);
  }

  function _isStoryBasemapLockEnabled() {
    try {
      const raw = localStorage.getItem('touch_story_basemap_lock');
      if (raw === 'true') return true;
      if (raw === 'false') return false;
    } catch (_) {}
    const cb = document.getElementById('scene-lock-story-basemap-cb');
    if (cb) return !!cb.checked;
    const st = window.TOUCH_CONFIG && window.TOUCH_CONFIG.stories;
    if (st && typeof st.lockBasemapPerStory === 'boolean') return !!st.lockBasemapPerStory;
    return false;
  }

  function _renderBroadcastList(rows) {
    const el = document.getElementById('scene-story-bundle-list');
    if (!el) return;
    const fullRows = Array.isArray(rows) ? rows.slice() : [];
    _lastBroadcastRows = fullRows;
    const q = _storySearchQueryLower;
    const displayRows = _filterStoryRowsForSearch(fullRows, q);
    const activeId = window.__touchActiveStoryId || window.__touchActiveBroadcastId || null;
    if (!fullRows.length) {
      el.innerHTML =
        '<p class="scene-story-bundle-empty">No stories yet.</p>';
      return;
    }
    if (q && !displayRows.length) {
      el.innerHTML =
        '<p class="scene-story-bundle-empty">No matches for <strong>' +
        _esc(q) +
        '</strong>.</p>';
      return;
    }
    el.innerHTML = displayRows
      .map((row) => {
        const id = _esc(row.id);
        const name = _esc(row.name);
        const rawId = row.id != null ? String(row.id) : '';
        const titleHit = !q || String(row.name || '').toLowerCase().includes(q);
        const sceneCount = row.scene_count != null ? Number(row.scene_count) || 0 : 0;
        const expanded = _expandedStoryIds.has(rawId);
        const sceneState = _sceneCacheByStoryId[rawId];
        const isActive = activeId && row.id === activeId;
        const meta = (row.scene_count != null ? row.scene_count + ' scenes' : '') + (isActive ? ' · active' : '');
        const toggle = expanded ? '&#9662;' : '&#9656;';
        let treeHtml = '';
        if (expanded) {
          if (sceneState && sceneState.loading) {
            treeHtml = '<div class="scene-story-tree-loading">Loading scenes…</div>';
          } else if (sceneState && Array.isArray(sceneState.scenes) && sceneState.scenes.length) {
            const orderedScenes = _filterScenesForSearchRow(sceneState.scenes, q, titleHit);
            if (!orderedScenes.length) {
              treeHtml =
                '<div class="scene-story-tree-empty">No matching scenes.</div>';
            } else {
              treeHtml =
                '<ul class="scene-story-tree-scenes">' +
                orderedScenes
                  .map(
                    (sc, idx) =>
                      '<li class="scene-story-tree-scene' +
                      (_isActiveSceneInStory(rawId, sc && sc.id ? String(sc.id) : ('scene-' + (idx + 1))) ? ' scene-story-tree-scene--active' : '') +
                      '" role="treeitem" aria-level="2" data-scene-action="preview" data-story-id="' +
                      _esc(rawId) +
                      '" data-scene-id="' +
                      _esc(sc && sc.id ? String(sc.id) : ('scene-' + (idx + 1))) +
                      '" data-scene-home="0" draggable="true">' +
                      '<span class="scene-story-tree-scene-main">' +
                      '<button type="button" class="scene-story-tree-drag-handle" data-scene-drag-handle="1" title="Drag to reorder">⋮⋮</button>' +
                      _sceneVisibilityEyeControl(rawId, sc && sc.id ? String(sc.id) : ('scene-' + (idx + 1))) +
                      '<button type="button" class="scene-story-tree-scene-open" data-scene-action="preview" data-story-id="' +
                      _esc(rawId) +
                      '" data-scene-id="' +
                      _esc(sc && sc.id ? String(sc.id) : ('scene-' + (idx + 1))) +
                      '">' +
                      '<span class="scene-story-tree-scene-name">' +
                      _esc(sc && sc.name ? sc.name : 'Scene ' + (idx + 1)) +
                      '</span></button>' +
                      '</span>' +
                      _sceneActionButtons(rawId, sc && sc.id ? String(sc.id) : ('scene-' + (idx + 1))) +
                      '</li>'
                  )
                  .join('') +
                '</ul>';
            }
          } else {
            treeHtml = '<div class="scene-story-tree-empty">No scenes yet.</div>';
          }
        }
        const activeBtn = isActive
          ? '<button type="button" class="scene-story-active-toggle scene-story-active-toggle--on" data-broadcast-action="inactive" data-broadcast-id="' +
            id +
            '" aria-pressed="true" title="Set this story inactive"><span class="scene-story-active-toggle__track"><span class="scene-story-active-toggle__thumb"></span></span></button>'
          : '<button type="button" class="scene-story-active-toggle scene-story-active-toggle--off" data-broadcast-action="active" data-broadcast-id="' +
            id +
            '" aria-pressed="false" title="Make this story active"><span class="scene-story-active-toggle__track"><span class="scene-story-active-toggle__thumb"></span></span></button>';
        const canAddScene = !!(isActive && sceneCount < _maxScenesPerStory());
        const createSceneBtn =
          '<button type="button" class="scene-story-bundle-btn scene-story-bundle-btn--primary" data-broadcast-action="create-scene" data-broadcast-id="' +
          id +
          '" data-broadcast-scenes="' +
          String(sceneCount) +
          '"' +
          (canAddScene ? '' : ' disabled') +
          ' title="' +
          (canAddScene ? 'Add scene' : (!isActive ? 'Set this story active to add scenes' : ('Scene limit reached (max ' + String(_maxScenesPerStory()) + ')'))) +
          '">Add scene</button>';
        if (isActive) window.__touchStoryVisibleSlots = (typeof window.TOUCH_getEffectiveMaxScenesPerStory === 'function' ? window.TOUCH_getEffectiveMaxScenesPerStory() : 12);
        return (
          '<div class="scene-story-bundle-row ' + (isActive ? 'scene-story-bundle-row--active' : 'scene-story-bundle-row--inactive') + '" role="listitem" data-broadcast-id="' +
          id +
          '">' +
          '<div class="scene-story-bundle-row__main">' +
          '<div class="scene-story-tree-head">' +
          '<button type="button" class="scene-story-tree-toggle" data-broadcast-action="toggle" data-broadcast-id="' +
          id +
          '" data-broadcast-scenes="' +
          String(sceneCount) +
          '" aria-expanded="' +
          (expanded ? 'true' : 'false') +
          '" title="' +
          (expanded ? 'Collapse scenes' : 'Expand scenes') +
          '">' +
          '<span class="scene-story-tree-toggle-caret">' +
          toggle +
          '</span></button>' +
          '<div class="scene-story-bundle-row__name">' +
          name +
          '</div></div>' +
          (meta ? '<div class="scene-story-bundle-row__meta">' + _esc(meta) + '</div>' : '') +
          '</div>' +
          '<div class="scene-story-bundle-row__actions">' +
          createSceneBtn +
          activeBtn +
          '<button type="button" class="scene-story-bundle-btn scene-story-bundle-btn--danger" data-broadcast-action="delete" data-broadcast-id="' +
          id +
          '">Delete</button>' +
          '</div>' +
          '<div class="scene-story-tree-wrap">' + treeHtml + '</div></div>'
        );
      })
      .join('');
  }

  function _renderList(rows) {
    const el = document.getElementById('scene-story-bundle-list');
    if (!el) return;
    const fullRows = Array.isArray(rows) ? rows.slice() : [];
    _lastFileRows = fullRows;
    const q = _storySearchQueryLower;
    const displayRows = _filterStoryRowsForSearch(fullRows, q);
    if (!fullRows.length) {
      el.innerHTML =
        '<p class="scene-story-bundle-empty">No stories yet.</p>';
      return;
    }
    if (q && !displayRows.length) {
      el.innerHTML =
        '<p class="scene-story-bundle-empty">No matches for <strong>' +
        _esc(q) +
        '</strong>.</p>';
      return;
    }
    const activeId = window.__touchActiveStoryId || window.__touchActiveBroadcastId || null;
    el.innerHTML = displayRows
      .map((row) => {
        const id = _esc(row.id);
        const name = _esc(row.name);
        const rawId = row.id != null ? String(row.id) : '';
        const titleHit = !q || String(row.name || '').toLowerCase().includes(q);
        const expanded = _expandedStoryIds.has(rawId);
        const sceneState = _sceneCacheByStoryId[rawId];
        const sceneCount = row.sceneCount != null ? Number(row.sceneCount) || 0 : 0;
        const toggle = expanded ? '&#9662;' : '&#9656;';
        const meta = [sceneCount + ' scenes']
          .filter(Boolean)
          .join(' · ');
        const isActive = activeId && row.id === activeId;
        const activeBtn = isActive
          ? '<button type="button" class="scene-story-active-toggle scene-story-active-toggle--on" data-action="set-inactive" data-id="' +
            id +
            '" aria-pressed="true" title="Set this story inactive"><span class="scene-story-active-toggle__track"><span class="scene-story-active-toggle__thumb"></span></span></button>'
          : '<button type="button" class="scene-story-active-toggle scene-story-active-toggle--off" data-action="set-active" data-id="' +
            id +
            '" aria-pressed="false" title="Make this story active"><span class="scene-story-active-toggle__track"><span class="scene-story-active-toggle__thumb"></span></span></button>';
        if (isActive) window.__touchStoryVisibleSlots = (typeof window.TOUCH_getEffectiveMaxScenesPerStory === 'function' ? window.TOUCH_getEffectiveMaxScenesPerStory() : 12);
        let treeHtml = '';
        if (expanded) {
          if (sceneState && sceneState.loading) {
            treeHtml = '<div class="scene-story-tree-loading">Loading scenes…</div>';
          } else if (sceneState && Array.isArray(sceneState.scenes) && sceneState.scenes.length) {
            const orderedScenes = _filterScenesForSearchRow(sceneState.scenes, q, titleHit);
            if (!orderedScenes.length) {
              treeHtml =
                '<div class="scene-story-tree-empty">No matching scenes.</div>';
            } else {
              treeHtml =
                '<ul class="scene-story-tree-scenes">' +
                orderedScenes
                  .map(
                    (sc) =>
                      '<li class="scene-story-tree-scene' +
                      (_isActiveSceneInStory(rawId, sc && sc.id ? String(sc.id) : '') ? ' scene-story-tree-scene--active' : '') +
                      '" role="treeitem" aria-level="2" data-scene-action="preview" data-story-id="' +
                      _esc(rawId) +
                      '" data-scene-id="' +
                      _esc(sc && sc.id ? String(sc.id) : '') +
                      '" data-scene-home="0" draggable="true">' +
                      '<span class="scene-story-tree-scene-main">' +
                      '<button type="button" class="scene-story-tree-drag-handle" data-scene-drag-handle="1" title="Drag to reorder">⋮⋮</button>' +
                      _sceneVisibilityEyeControl(rawId, sc && sc.id ? String(sc.id) : '') +
                      '<button type="button" class="scene-story-tree-scene-open" data-scene-action="preview" data-story-id="' +
                      _esc(rawId) +
                      '" data-scene-id="' +
                      _esc(sc && sc.id ? String(sc.id) : '') +
                      '">' +
                      '<span class="scene-story-tree-scene-name">' +
                      _esc(sc && sc.name ? sc.name : 'Scene') +
                      '</span></button>' +
                      '</span>' +
                      _sceneActionButtons(rawId, sc && sc.id ? String(sc.id) : '') +
                      '</li>'
                  )
                  .join('') +
                '</ul>';
            }
          } else {
            treeHtml = '<div class="scene-story-tree-empty">No scenes yet.</div>';
          }
        }
        return (
          '<div class="scene-story-bundle-row ' + (isActive ? 'scene-story-bundle-row--active' : 'scene-story-bundle-row--inactive') + '" role="listitem" data-bundle-id="' +
          id +
          '">' +
          '<div class="scene-story-bundle-row__main">' +
          '<div class="scene-story-tree-head">' +
          '<button type="button" class="scene-story-tree-toggle" data-action="toggle" data-id="' +
          id +
          '" data-scenes="' +
          String(sceneCount) +
          '" aria-expanded="' +
          (expanded ? 'true' : 'false') +
          '" title="' +
          (expanded ? 'Collapse scenes' : 'Expand scenes') +
          '">' +
          '<span class="scene-story-tree-toggle-caret">' +
          toggle +
          '</span></button>' +
          '<div class="scene-story-bundle-row__name">' +
          name +
          '</div></div>' +
          (meta ? '<div class="scene-story-bundle-row__meta">' + meta + '</div>' : '') +
          '</div>' +
          '<div class="scene-story-bundle-row__actions">' +
          '<button type="button" class="scene-story-bundle-btn scene-story-bundle-btn--primary" data-action="create-scene" data-id="' +
          id +
          '" data-scenes="' +
          String(sceneCount) +
          '"' +
          ((isActive && sceneCount < _maxScenesPerStory()) ? '' : ' disabled') +
          ' title="' +
          ((isActive && sceneCount < _maxScenesPerStory()) ? 'Add scene' : (!isActive ? 'Set this story active to add scenes' : ('Scene limit reached (max ' + String(_maxScenesPerStory()) + ')'))) +
          '">Add scene</button>' +
          activeBtn +
          '<button type="button" class="scene-story-bundle-btn scene-story-bundle-btn--danger" data-action="delete" data-id="' +
          id +
          '">Delete</button>' +
          '</div>' +
          '<div class="scene-story-tree-wrap">' + treeHtml + '</div></div>'
        );
      })
      .join('');
  }

  function _esc(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/"/g, '&quot;');
  }

  async function _confirmDialog(message, title) {
    if (window.touchDialogs && typeof window.touchDialogs.confirm === 'function') {
      return !!(await window.touchDialogs.confirm(String(message || ''), title || 'Confirm'));
    }
    return window.confirm(String(message || ''));
  }

  async function _promptDialog(message, defaultValue, title) {
    if (window.touchDialogs && typeof window.touchDialogs.prompt === 'function') {
      return window.touchDialogs.prompt(String(message || ''), String(defaultValue == null ? '' : defaultValue), title || 'Input');
    }
    return window.prompt(String(message || ''), String(defaultValue == null ? '' : defaultValue));
  }

  /** Story name entry: inline validation in-modal when touchDialogs.promptValidated exists. */
  async function _promptStoryName() {
    if (window.touchDialogs && typeof window.touchDialogs.promptValidated === 'function') {
      return window.touchDialogs.promptValidated({
        title: 'New story',
        message: 'Name for this story',
        defaultValue: '',
        okText: 'Create',
        cancelText: 'Cancel',
        validate: (t) => {
          const vn = _validateDisplayNameInput(t, 'Story name');
          return vn.ok ? null : vn.message;
        }
      });
    }
    const name = await _promptDialog('Name for this story', '', 'Input');
    if (name == null) return null;
    const vn = _validateDisplayNameInput(name, 'Story name');
    if (!vn.ok) {
      window.alert(vn.message);
      return null;
    }
    return vn.name;
  }

  function _friendlyApiError(resp, fallback, loginMessage) {
    const code = resp && typeof resp.status === 'number' ? resp.status : 0;
    if (code === 401) return loginMessage || 'Login to continue.';
    return (resp && resp.data && resp.data.error) || fallback || 'Request failed';
  }

  let _appRef = null;

  function _stabilizeStoryOrder(rows) {
    const list = Array.isArray(rows) ? rows.slice() : [];
    list.forEach((row) => {
      const id = row && row.id != null ? String(row.id) : '';
      if (!id) return;
      if (!Object.prototype.hasOwnProperty.call(_storyOrderIndex, id)) {
        _storyOrderIndex[id] = _storyOrderSeed++;
      }
    });
    return list.sort((a, b) => {
      const ai = _storyOrderIndex[String((a && a.id) || '')];
      const bi = _storyOrderIndex[String((b && b.id) || '')];
      return (Number.isFinite(ai) ? ai : 1e9) - (Number.isFinite(bi) ? bi : 1e9);
    });
  }

  async function _refreshListBody() {
    const createBtn = document.getElementById('scene-story-bundle-create');
    const canWrite = !window.storyManager || typeof window.storyManager.canWritePresets !== 'function'
      ? true
      : !!window.storyManager.canWritePresets();
    if (createBtn) {
      createBtn.disabled = !canWrite;
      createBtn.title = canWrite ? 'Create a new story' : 'Login to create stories.';
    }
    if (_postgresStoryMode() && window.touchBroadcastApi) {
      const r = await window.touchBroadcastApi.listBroadcasts();
      const fromDb = r.ok && Array.isArray(r.data) ? r.data : [];
      let fileList = [];
      try {
        fileList = await listBundles();
      } catch (_) {
        fileList = [];
      }
      const rows = _stabilizeStoryOrder(_mergeFileOnlyIntoBroadcastRows(fromDb, fileList));
      _renderBroadcastList(rows);
      const expanded = Array.from(_expandedStoryIds);
      for (let i = 0; i < expanded.length; i++) {
        const bid = expanded[i];
        const row = rows.find((x) => String(x && x.id) === String(bid));
        const fc = row && row.scene_count != null ? Number(row.scene_count) || 0 : 0;
        await _loadScenesForBroadcast(bid, fc);
      }
      if (expanded.length) _renderBroadcastList(rows);
    } else {
      const list = _stabilizeStoryOrder(await listBundles());
      _renderList(list);
      const expanded = Array.from(_expandedStoryIds);
      for (let j = 0; j < expanded.length; j++) {
        await _loadScenesForBundle(expanded[j]);
      }
      if (expanded.length) _renderList(list);
    }
    const sm = window.storyManager;
    const app = _appRef || window._appInstance || window.app;
    if (sm && typeof sm.loadSlots === 'function') {
      await sm.loadSlots();
      if (app && typeof app._renderLocationSlotButtons === 'function') app._renderLocationSlotButtons();
      _refreshToolbarSlotHighlight();
    }
  }

  async function refreshList() {
    _refreshListChain = _refreshListChain.then(
      () => _refreshListBody(),
      () => _refreshListBody()
    );
    try {
      await _refreshListChain;
    } catch (e) {
      console.warn('[StoryBundle] list:', e);
      if (_postgresStoryMode()) _renderBroadcastList([]);
      else _renderList([]);
    }
  }

  function init(app) {
    _appRef = app;
    let _openSceneByIdsHook = null;
    const listEl = document.getElementById('scene-story-bundle-list');
    const createBtn = document.getElementById('scene-story-bundle-create');
    const fileInput = document.getElementById('scene-story-bundle-import');

    async function _activateStoryForFirstScene(sid) {
      const id = String(sid || '').trim();
      if (!id) return;
      const appRef = _appRef || window._appInstance || window.app;
      try {
        localStorage.setItem('touch_active_story_id', id);
      } catch (_) {}
      window.__touchActiveStoryId = id;
      if (_postgresStoryMode() && window.touchBroadcastApi) {
        const gr = await window.touchBroadcastApi.getBroadcast(id);
        if (gr.ok && gr.data) {
          window.__touchActiveBroadcastId = id;
          await window.touchBroadcastApi.setActiveBroadcast(id);
          _applyStoryPayload(gr.data.payload, appRef);
          window.__touchStoryVisibleSlots =
            typeof window.TOUCH_getEffectiveMaxScenesPerStory === 'function'
              ? window.TOUCH_getEffectiveMaxScenesPerStory()
              : 12;
        } else {
          window.__touchActiveBroadcastId = null;
          try {
            const bundle = await getBundle(id);
            window.__touchStoryVisibleSlots =
              typeof window.TOUCH_getEffectiveMaxScenesPerStory === 'function'
                ? window.TOUCH_getEffectiveMaxScenesPerStory()
                : 12;
            await _fileStoryApplyToolbarSlots(id);
            await _applyStoryBundleBasemapFromDisk(id, appRef, bundle);
          } catch (_) {}
        }
      } else {
        try {
          const bundle = await getBundle(id);
          window.__touchStoryVisibleSlots =
            typeof window.TOUCH_getEffectiveMaxScenesPerStory === 'function'
              ? window.TOUCH_getEffectiveMaxScenesPerStory()
              : 12;
          await _fileStoryApplyToolbarSlots(id);
          await _applyStoryBundleBasemapFromDisk(id, appRef, bundle);
        } catch (_) {}
      }
      const sm = window.storyManager;
      if (sm && typeof sm.loadSlots === 'function') await sm.loadSlots();
      if (sm && typeof sm.loadHomeDefault === 'function') await sm.loadHomeDefault();
      if (window.sceneManagerUi && typeof window.sceneManagerUi.refresh === 'function') {
        await window.sceneManagerUi.refresh();
      }
      if (appRef && typeof appRef._renderLocationSlotButtons === 'function') appRef._renderLocationSlotButtons();
      if (appRef && typeof appRef._refreshSlotIndicators === 'function') appRef._refreshSlotIndicators(null);
    }

    async function _offerFirstSceneAfterStoryCreate(newStoryId) {
      const sid = String(newStoryId || '').trim();
      if (!sid) return;
      const sceneNm = 'Scene1';
      const sm = window.storyManager;
      let payload = null;
      if (sm && typeof sm.buildStoryPayload === 'function') {
        payload = await sm.buildStoryPayload(sceneNm, '');
      }
      if (!payload && sm && typeof sm.buildFreshEmptyStoryPayload === 'function') {
        payload = sm.buildFreshEmptyStoryPayload(sceneNm);
      }
      if (!payload) {
        window.alert(
          (sm && sm.getLastSaveError && sm.getLastSaveError()) || 'Story manager is not ready — could not create Scene1.'
        );
        return;
      }
      let sceneObj = null;
      if (_postgresStoryMode() && window.touchBroadcastApi) {
        const cr = await window.touchBroadcastApi.createScene(sid, {
          name: sceneNm,
          payload
        });
        if (!cr || !cr.ok) {
          window.alert(_friendlyApiError(cr, 'Create scene failed', 'Login to create scenes.'));
          return;
        }
        sceneObj = cr && cr.data && cr.data.scene ? cr.data.scene : null;
      } else {
        const headers = { 'Content-Type': 'application/json' };
        try {
          if (typeof window.TOUCH_getClientMaxScenesPerStoryForApi === 'function') {
            headers['X-Touch-Max-Scenes-Per-Story'] = window.TOUCH_getClientMaxScenesPerStoryForApi();
          }
        } catch (_) {}
        const r = await fetch('/api/story-bundles/' + encodeURIComponent(sid) + '/scenes', {
          method: 'POST',
          headers,
          credentials: 'same-origin',
          body: JSON.stringify({ name: sceneNm, payload })
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) {
          window.alert((data && data.error) || 'Create scene failed');
          return;
        }
        sceneObj = data && data.scene ? data.scene : null;
      }
      if (!sceneObj || !sceneObj.id) {
        window.alert('Create scene failed: invalid response');
        return;
      }
      const appRef = _appRef || window._appInstance || window.app;
      const run = async () => {
        await _activateStoryForFirstScene(sid);
        _expandedStoryIds.add(sid);
        try {
          await _autoAssignNewSceneSlot(sid, String(sceneObj.id), sceneObj.name || sceneNm);
        } catch (_) {}
        _bumpSceneCacheGen(sid);
        if (_postgresStoryMode()) await _loadScenesForBroadcast(sid, 1);
        else await _loadScenesForBundle(sid);
        await refreshList();
        if (sm && typeof sm.loadSlots === 'function') await sm.loadSlots();
        if (typeof _openSceneByIdsHook === 'function') {
          await _openSceneByIdsHook(sid, String(sceneObj.id), null, false);
        }
        _refreshToolbarSlotHighlight();
        if (appRef && typeof appRef._notifySceneContextChanged === 'function') appRef._notifySceneContextChanged();
      };
      if (appRef && typeof appRef._withSceneDirtyMuted === 'function') {
        await appRef._withSceneDirtyMuted(run, 2200);
      } else {
        await run();
      }
    }
    if (_postgresStoryMode()) {
      const impLbl = document.querySelector('.scene-story-bundle-import-lbl');
      if (impLbl) impLbl.style.display = 'none';
    }
    if (createBtn) createBtn.textContent = 'New story…';

    const storySearchEl = document.getElementById('scene-story-bundle-search');
    if (storySearchEl) {
      storySearchEl.addEventListener('input', _scheduleStorySearchUpdate);
      storySearchEl.addEventListener('search', _scheduleStorySearchUpdate);
    }

    if (createBtn) {
      createBtn.addEventListener('click', async () => {
        if (window.storyManager && typeof window.storyManager.canWritePresets === 'function' && !window.storyManager.canWritePresets()) {
          window.alert('Login to create stories.');
          return;
        }
        const app = _appRef;
        if (app && typeof app._promptUnsavedBeforeStoryBundleCreate === 'function') {
          const proceed = await app._promptUnsavedBeforeStoryBundleCreate();
          if (!proceed) return;
        }
        if (_postgresStoryMode() && window.touchBroadcastApi) {
          const name = await _promptStoryName();
          if (name == null) return;
          createBtn.disabled = true;
          try {
            const cr = await window.touchBroadcastApi.createBroadcast({
              name: name,
              payload: {
                showLiveToolbarMarkers: true,
                basemapEnvelope: _captureBasemapEnvelope()
              }
            });
            if (!cr.ok) {
              window.alert(_friendlyApiError(cr, 'Create failed', 'Login to create stories.'));
              return;
            }
            const createdId = String((cr.data && cr.data.id) || '').trim();
            window.__touchStoryVisibleSlots = (typeof window.TOUCH_getEffectiveMaxScenesPerStory === 'function' ? window.TOUCH_getEffectiveMaxScenesPerStory() : 12);
            await refreshList();
            await _offerFirstSceneAfterStoryCreate(createdId);
          } finally {
            createBtn.disabled = false;
          }
          return;
        }
        const name = await _promptStoryName();
        if (name == null) return;
        createBtn.disabled = true;
        try {
          const displayName = name;
          if (_storyDisplayNameExistsGlobally(displayName, '')) {
            window.alert('A story with this name already exists. Choose a different name.');
            return;
          }
          const bundle = {
            touchStoryBundleVersion: BUNDLE_VERSION,
            id: _newBundleId(displayName),
            name: displayName,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            sceneIds: [],
            homeSceneId: null,
            basemapEnvelope: _captureBasemapEnvelope(),
            showLiveToolbarMarkers: true,
            home: null,
            slots: Array.from({ length: 12 }, () => null)
          };
          await saveBundle(bundle);
          window.__touchActiveBroadcastId = null;
          window.__touchStoryVisibleSlots = (typeof window.TOUCH_getEffectiveMaxScenesPerStory === 'function' ? window.TOUCH_getEffectiveMaxScenesPerStory() : 12);
          await refreshList();
          await _offerFirstSceneAfterStoryCreate(bundle.id);
        } catch (e) {
          window.alert(e.message || String(e));
        } finally {
          createBtn.disabled = false;
        }
      });
    }

    if (fileInput) {
      fileInput.addEventListener('change', () => {
        const f = fileInput.files && fileInput.files[0];
        fileInput.value = '';
        if (!f) return;
        const reader = new FileReader();
        reader.onload = async () => {
          try {
            const bundle = JSON.parse(String(reader.result || ''));
            const slotArr = Array.isArray(bundle.slots) ? bundle.slots : [];
            const hasSlotPreset = slotArr.some((pj) => pj && typeof pj === 'object' && pj.id != null);
            if (!bundle.touchStoryBundleVersion || (!(bundle.home && typeof bundle.home === 'object') && !hasSlotPreset)) {
              window.alert('Invalid story bundle file (need version and at least one P-slot or legacy home preset).');
              return;
            }
            if (!bundle.name) bundle.name = 'Imported story';
            const lib = await listBundles();
            const nameNorm = String(bundle.name || '').trim().toLowerCase();
            const idTrim = bundle.id != null && String(bundle.id).trim() !== '' ? String(bundle.id).trim() : '';
            const matchById = idTrim ? lib.find((b) => b.id === idTrim) : null;
            const matchByName = lib.find((b) => String(b.name || '').trim().toLowerCase() === nameNorm);
            if (matchById) {
              bundle.id = matchById.id;
            } else if (matchByName) {
              bundle.id = matchByName.id;
            } else if (idTrim) {
              bundle.id = idTrim;
            } else {
              bundle.id = _newBundleId(bundle.name);
            }
            const existedOnDisk = lib.some((b) => b.id === bundle.id);
            if (existedOnDisk) {
              if (
                !(await _confirmDialog(
                  'This story is already in your library. Importing again will replace the saved bundle definition. Continue?'
                ))
              ) {
                return;
              }
            }
            try {
              const prev = await getBundle(bundle.id);
              if (prev && prev.createdAt) bundle.createdAt = prev.createdAt;
            } catch (_) { /* new id */ }
            await saveBundle(bundle);
            await refreshList();
            window.alert(existedOnDisk ? 'Story imported (library entry updated).' : 'Story imported and saved.');
          } catch (e) {
            console.error(e);
            window.alert(e.message || 'Import failed');
          }
        };
        reader.readAsText(f);
      });
    }

    if (listEl) {
      const openSceneByIds = async (storyId, sceneId, sourceEl, openPanel, storyApplyExtras) => {
        const sid = String(storyId || '').trim();
        const scid = String(sceneId || '').trim();
        const activeSceneId = window.storyManager && typeof window.storyManager.getActiveId === 'function'
          ? String(window.storyManager.getActiveId() || '').trim()
          : '';
        const activeStoryId = String(window.__touchActiveBroadcastId || window.__touchActiveStoryId || '').trim();
        const appRef = _appRef || window._appInstance || window.app;
        const isDirty = !!(appRef && typeof appRef._isSceneUnsavedDirty === 'function' && appRef._isSceneUnsavedDirty());
        // Same scene in same story: do not re-apply (prevents fade flicker / timer races on no-op clicks).
        if (sid && scid && sid === activeStoryId && scid === activeSceneId && !isDirty) {
          if (openPanel) {
            const app = _appRef || window._appInstance || window.app;
            if (app && typeof app.openScenePanel === 'function') app.openScenePanel('fills');
          }
          return;
        }
        const gr = await _getSceneByStory(storyId, sceneId);
        if (!gr.ok || !gr.data || typeof gr.data.payload !== 'object') {
          window.alert(_friendlyApiError(gr, 'Could not open scene', 'Login to view scenes.'));
          return;
        }
        const storyNameEl = sourceEl && sourceEl.closest('.scene-story-bundle-row')?.querySelector('.scene-story-bundle-row__name');
        const sceneNameEl = sourceEl && sourceEl.closest('.scene-story-tree-scene')?.querySelector('.scene-story-tree-scene-name');
        const storySelEl = document.getElementById('scene-story-select');
        const storyOptFromPanel =
          storySelEl && String(storySelEl.value || '').trim() === String(storyId || '').trim()
            ? storySelEl.selectedOptions && storySelEl.selectedOptions[0]
            : null;
        const storyNameResolved = storyNameEl
          ? String(storyNameEl.textContent || '').trim()
          : storyOptFromPanel
            ? String(storyOptFromPanel.textContent || '').trim()
            : String(storyId);
        window.__touchStorySceneEdit = {
          storyId: String(storyId),
          storyName: storyNameResolved,
          sceneId: String(sceneId),
          sceneName: sceneNameEl ? String(sceneNameEl.textContent || '').trim() : String(gr.data.name || sceneId)
        };
        const sm = window.storyManager;
        if (sm && typeof sm.applyStory === 'function') {
          const merged = Object.assign({}, gr.data.payload, { id: sceneId, name: gr.data.name || sceneId });
          const applyOpts = Object.assign(
            {
              preloadedStory: merged,
              keepCurrentBasemap: _isStoryBasemapLockEnabled()
            },
            storyApplyExtras && typeof storyApplyExtras === 'object' ? storyApplyExtras : {}
          );
          const appRef = _appRef || window._appInstance || window.app;
          if (appRef && typeof appRef._withSceneDirtyMuted === 'function') {
            await appRef._withSceneDirtyMuted(() => sm.applyStory(sceneId, applyOpts), 2200);
            if (typeof appRef._clearSceneDirty === 'function') appRef._clearSceneDirty();
          } else {
            await sm.applyStory(sceneId, applyOpts);
          }
        }
        try {
          if (sm && typeof sm.loadSlots === 'function') await sm.loadSlots();
          const appRef = _appRef || window._appInstance || window.app;
          if (appRef && typeof appRef._refreshSlotIndicators === 'function') {
            const slots = sm && typeof sm.getSlots === 'function' ? sm.getSlots() : [];
            const hit = Array.isArray(slots)
              ? slots.find((s) => s && String(s.storyId || '') === String(sceneId || ''))
              : null;
            const activeSlot = hit && hit.slot ? Number(hit.slot) : null;
            appRef._refreshSlotIndicators(activeSlot);
            if (appRef.buttonManager && typeof appRef.buttonManager.setActiveButton === 'function') {
              const slotBtn = activeSlot
                ? document.querySelector('#location-slot-buttons .location-btn[data-slot="' + String(activeSlot) + '"]')
                : null;
              if (slotBtn) appRef.buttonManager.setActiveButton('location', slotBtn);
            }
          }
          if (appRef && typeof appRef._syncSceneMakerSelectorsToContext === 'function') {
            await appRef._syncSceneMakerSelectorsToContext(String(storyId), String(sceneId), String(gr.data.name || sceneId));
          }
          if (appRef && typeof appRef._notifySceneContextChanged === 'function') {
            appRef._notifySceneContextChanged();
          }
        } catch (_) {}
        if (openPanel) {
          const app = _appRef || window._appInstance || window.app;
          if (app && typeof app.openScenePanel === 'function') app.openScenePanel('fills');
        }
      };
      _openSceneByIdsHook = openSceneByIds;
      if (window.storyBundleManager) window.storyBundleManager.openSceneByIds = openSceneByIds;
      const openStoryHomeOrClear = async (storyId, sourceEl) => {
        const sid = String(storyId || '').trim();
        if (!sid) return;
        let rows = [];
        try {
          if (_postgresStoryMode() && window.touchBroadcastApi && typeof window.touchBroadcastApi.listScenes === 'function') {
            const lr = await window.touchBroadcastApi.listScenes(sid);
            rows = lr && lr.ok && Array.isArray(lr.data) ? lr.data : [];
            if (!rows.length) {
              const r = await fetch('/api/story-bundles/' + encodeURIComponent(sid) + '/scenes', {
                credentials: 'same-origin',
                cache: 'no-store'
              });
              const data = await r.json().catch(() => []);
              rows = r.ok && Array.isArray(data) ? data : [];
            }
          } else {
            const r = await fetch('/api/story-bundles/' + encodeURIComponent(sid) + '/scenes', {
              credentials: 'same-origin',
              cache: 'no-store'
            });
            const data = await r.json().catch(() => []);
            rows = r.ok && Array.isArray(data) ? data : [];
          }
        } catch (_) {}
        const first = rows[0];
        if (first && first.id) {
          await openSceneByIds(sid, String(first.id), sourceEl || null, false);
          return;
        }
        const app = _appRef || window._appInstance || window.app;
        if (app && typeof app._applyHomeOrFreshView === 'function') {
          if (typeof app._withSceneDirtyMuted === 'function') {
            await app._withSceneDirtyMuted(() => app._applyHomeOrFreshView(), 1500);
          } else {
            await app._applyHomeOrFreshView();
          }
          window.__touchStorySceneEdit = null;
          if (typeof app._notifySceneContextChanged === 'function') app._notifySceneContextChanged();
        }
        if (app && typeof app._flashSceneMakerSaveFeedback === 'function') {
          app._flashSceneMakerSaveFeedback('This story has no scenes yet — add a scene to save a map view.', 'warn');
        }
      };
      let _pendingSceneOpenTimer = null;
      let _pendingSceneOpen = null;
      let _suppressSceneClickUntil = 0;
      const clearDropHints = (root) => {
        if (!root || !root.querySelectorAll) return;
        root.querySelectorAll('.scene-story-tree-scene--drop-before, .scene-story-tree-scene--drop-after')
          .forEach((el) => el.classList.remove('scene-story-tree-scene--drop-before', 'scene-story-tree-scene--drop-after'));
      };
      const markDropHint = (targetRow, before) => {
        if (!targetRow) return;
        const root = targetRow.closest('.scene-story-tree-scenes');
        clearDropHints(root);
        targetRow.classList.add(before ? 'scene-story-tree-scene--drop-before' : 'scene-story-tree-scene--drop-after');
      };
      const persistSceneOrderToSlots = async (storyId, rootEl) => {
        const sid = String(storyId || '');
        if (!sid || !rootEl) return false;
        const ids = Array.from(rootEl.querySelectorAll('.scene-story-tree-scene[data-scene-id]'))
          .map((el) => String(el.getAttribute('data-scene-id') || '').trim())
          .filter(Boolean);
        if (_postgresStoryMode() && window.touchBroadcastApi && typeof window.touchBroadcastApi.patchBroadcast === 'function'
          && !_rowIsFileOnlyStory(sid)) {
          const pr = await window.touchBroadcastApi.patchBroadcast(sid, { scene_ids: ids });
          if (!pr || !pr.ok) return false;
        } else {
          try {
            const bundle = await getBundle(sid);
            if (!bundle || typeof bundle !== 'object') return false;
            bundle.sceneIds = ids;
            bundle.updatedAt = new Date().toISOString();
            const saveResp = await fetch('/api/story-bundles/save', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'same-origin',
              body: JSON.stringify(bundle)
            });
            if (!saveResp.ok) return false;
          } catch (_) {
            return false;
          }
        }
        await _loadQuickSlotsForStory(sid);
        const nextMap = _buildOrderedQuickSlotMap(sid, ids);
        const ok = await _saveQuickSlotMapForStory(sid, nextMap);
        if (!ok) return false;
        const sm = window.storyManager;
        if (sm && typeof sm.loadSlots === 'function') await sm.loadSlots();
        const app = _appRef || window._appInstance || window.app;
        if (app && typeof app._renderLocationSlotButtons === 'function') app._renderLocationSlotButtons();
        if (app && typeof app._refreshSlotIndicators === 'function') app._refreshSlotIndicators(null);
        await refreshList();
        return true;
      };

      listEl.addEventListener('click', async (ev) => {
        if (ev.target && ev.target.closest && ev.target.closest('[data-scene-drag-handle]')) return;
        if (Date.now() < _suppressSceneClickUntil) return;
        const sceneBtn = ev.target && ev.target.closest && ev.target.closest('[data-scene-action]');
        if (sceneBtn) {
          const action = sceneBtn.getAttribute('data-scene-action');
          const storyId = sceneBtn.getAttribute('data-story-id');
          const sceneId = sceneBtn.getAttribute('data-scene-id');
          if (!action || !storyId || !sceneId) return;
          sceneBtn.disabled = true;
          try {
            if (action === 'rename') return;
            if (action === 'preview') {
              if (_pendingSceneOpenTimer) clearTimeout(_pendingSceneOpenTimer);
              const preserveLiveMapboxTilt = sceneBtn.getAttribute('data-scene-home') !== '1';
              _pendingSceneOpen = { storyId, sceneId, sourceEl: sceneBtn, preserveLiveMapboxTilt };
              _pendingSceneOpenTimer = setTimeout(async () => {
                const p = _pendingSceneOpen;
                _pendingSceneOpen = null;
                _pendingSceneOpenTimer = null;
                if (!p) return;
                await openSceneByIds(p.storyId, p.sceneId, p.sourceEl, false, {
                  preserveLiveMapboxTilt: !!p.preserveLiveMapboxTilt
                });
              }, 230);
              return;
            }
            if (action === 'open') {
              await openSceneByIds(storyId, sceneId, sceneBtn, true);
              return;
            }
            if (action === 'toggle-visible') {
              const sm = window.storyManager;
              const sid = String(storyId);
              const scid = String(sceneId);
              await _loadQuickSlotsForStory(sid);
              const current = Object.assign({}, _quickSlotsByStoryId[sid] || {});
              const hasSlot = !!(current[scid] && Number(current[scid]) > 0);
              let nextMap = Object.assign({}, current);
              if (hasSlot) {
                delete nextMap[scid];
                const ordered = Object.keys(nextMap).sort((a, b) => (Number(nextMap[a]) || 999) - (Number(nextMap[b]) || 999));
                const compact = Object.create(null);
                ordered.forEach((id, idx) => {
                  if (idx < 12) compact[String(id)] = idx + 1;
                });
                nextMap = compact;
              } else {
                let pick = 0;
                for (let i = 1; i <= 12; i++) {
                  const used = Object.keys(nextMap).some((id) => Number(nextMap[id]) === i);
                  if (!used) {
                    pick = i;
                    break;
                  }
                }
                if (!pick) {
                  window.alert('All 12 quick slots are already used.');
                  return;
                }
                nextMap[scid] = pick;
              }
              const ok = await _saveQuickSlotMapForStory(sid, nextMap);
              if (!ok) {
                window.alert('Could not update quick slots.');
                return;
              }
              if (sm && typeof sm.loadSlots === 'function') await sm.loadSlots();
              const app = _appRef || window._appInstance || window.app;
              if (app && typeof app._renderLocationSlotButtons === 'function') app._renderLocationSlotButtons();
              if (app && typeof app._refreshSlotIndicators === 'function') app._refreshSlotIndicators(null);
              await refreshList();
              return;
            }
            if (action === 'delete') {
              _pendingSceneDeleteKey = String(storyId) + '::' + String(sceneId);
              await refreshList();
              return;
            }
            if (action === 'delete-cancel') {
              _pendingSceneDeleteKey = '';
              await refreshList();
              return;
            }
            if (action === 'delete-confirm') {
              _pendingSceneDeleteKey = '';
              const smPre = window.storyManager;
              const actScBefore =
                smPre && typeof smPre.getActiveId === 'function' ? String(smPre.getActiveId() || '').trim() : '';
              const actStBefore = String(window.__touchActiveBroadcastId || window.__touchActiveStoryId || '').trim();
              const dSc = String(sceneId || '').trim();
              const dSt = String(storyId || '').trim();
              const wasActiveSceneDelete = !!(dSc && dSt && actScBefore === dSc && actStBefore === dSt);
              const sceneNameEl =
                sceneBtn && sceneBtn.closest
                  ? sceneBtn.closest('.scene-story-tree-scene')?.querySelector('.scene-story-tree-scene-name')
                  : null;
              const deletingSceneName = sceneNameEl ? String(sceneNameEl.textContent || '').trim() : dSc;
              try { await _clearSceneSlotForStory(storyId, sceneId); } catch (_) {}
              const dr = await _deleteSceneByStory(storyId, sceneId);
              if (!dr.ok) {
                window.alert(_friendlyApiError(dr, 'Delete failed', 'Login to edit stories.'));
                return;
              }
              _bumpSceneCacheGen(storyId);
              if (_postgresStoryMode()) await _loadScenesForBroadcast(storyId, 0);
              else await _loadScenesForBundle(storyId);
              if (wasActiveSceneDelete) {
                try {
                  window.__touchDeletedSceneDraft = {
                    storyId: dSt,
                    previousSceneId: dSc,
                    previousSceneName: deletingSceneName || dSc
                  };
                } catch (_) {}
                if (smPre && typeof smPre.detachActiveScenePreserveMap === 'function') {
                  smPre.detachActiveScenePreserveMap();
                }
                try {
                  window.__touchStorySceneEdit = null;
                } catch (_) {}
                const appFlash = _appRef || window._appInstance || window.app;
                if (appFlash && typeof appFlash._markSceneDirty === 'function') {
                  appFlash._markSceneDirty(true);
                }
                if (appFlash && typeof appFlash.refreshStorySceneSelectors === 'function') {
                  appFlash.refreshStorySceneSelectors().catch(() => {});
                }
                if (appFlash && typeof appFlash._flashSceneMakerSaveFeedback === 'function') {
                  appFlash._flashSceneMakerSaveFeedback(
                    'Scene removed — map kept as draft. Use Save as… to create a new scene.',
                    'ok'
                  );
                }
                if (appFlash && typeof appFlash._updateSceneMakerSaveBar === 'function') {
                  appFlash._updateSceneMakerSaveBar();
                }
                if (appFlash && typeof appFlash._updateStorySceneActiveIndicator === 'function') {
                  appFlash._updateStorySceneActiveIndicator();
                }
                if (appFlash && typeof appFlash._notifySceneContextChanged === 'function') {
                  appFlash._notifySceneContextChanged();
                }
              }
              await refreshList();
              return;
            }
          } finally {
            sceneBtn.disabled = false;
          }
          return;
        }

        const bcast = ev.target && ev.target.closest && ev.target.closest('[data-broadcast-action]');
        if (bcast && _postgresStoryMode() && window.touchBroadcastApi) {
          const action = bcast.getAttribute('data-broadcast-action');
          const id = bcast.getAttribute('data-broadcast-id');
          if (!id || !action) return;
          if (action === 'toggle') {
            const fallbackCount = parseInt(bcast.getAttribute('data-broadcast-scenes') || '0', 10) || 0;
            if (_expandedStoryIds.has(id)) {
              _expandedStoryIds.delete(id);
              _renderBroadcastList(_lastBroadcastRows);
            } else {
              _expandedStoryIds.add(id);
              _renderBroadcastList(_lastBroadcastRows);
              _loadQuickSlotsForStory(id).then(() => _renderBroadcastList(_lastBroadcastRows)).catch(() => {});
              _loadScenesForBroadcast(id, fallbackCount).catch(() => {});
            }
            return;
          }
          if (action === 'active') {
            bcast.disabled = true;
            try {
              if (_rowIsFileOnlyStory(id)) {
                try {
                  localStorage.setItem('touch_active_story_id', id);
                } catch (_) {}
                window.__touchActiveStoryId = id;
                window.__touchActiveBroadcastId = null;
                try {
                  const bundle = await getBundle(id);
                  window.__touchStoryVisibleSlots =
                    typeof window.TOUCH_getEffectiveMaxScenesPerStory === 'function'
                      ? window.TOUCH_getEffectiveMaxScenesPerStory()
                      : 12;
                  await _fileStoryApplyToolbarSlots(id);
                  const appB = _appRef || window._appInstance || window.app;
                  await _applyStoryBundleBasemapFromDisk(id, appB, bundle);
                } catch (_) {}
                const sm = window.storyManager;
                if (sm) {
                  if (typeof sm.loadSlots === 'function') await sm.loadSlots();
                  if (typeof sm.loadHomeDefault === 'function') await sm.loadHomeDefault();
                }
                if (window.sceneManagerUi && typeof window.sceneManagerUi.refresh === 'function') {
                  await window.sceneManagerUi.refresh();
                }
                const app = _appRef || window._appInstance;
                if (app && typeof app._renderLocationSlotButtons === 'function') app._renderLocationSlotButtons();
                if (app && typeof app._refreshSlotIndicators === 'function') app._refreshSlotIndicators(null);
                await openStoryHomeOrClear(id, bcast);
                await refreshList();
                return;
              }
              const r = await window.touchBroadcastApi.setActiveBroadcast(id);
              if (!r.ok) {
                window.alert('Could not set active show');
                return;
              }
              window.__touchActiveBroadcastId = id;
              window.__touchActiveStoryId = id;
              await _applyBroadcastPayloadById(id, _appRef || window.app || window._appInstance);
              const sm = window.storyManager;
              if (sm) {
                if (typeof sm.loadSlots === 'function') await sm.loadSlots();
                if (typeof sm.loadHomeDefault === 'function') await sm.loadHomeDefault();
              }
              if (window.sceneManagerUi && typeof window.sceneManagerUi.refresh === 'function') {
                await window.sceneManagerUi.refresh();
              }
              const app = _appRef || window._appInstance;
              if (app && typeof app._renderLocationSlotButtons === 'function') app._renderLocationSlotButtons();
              if (app && typeof app._refreshSlotIndicators === 'function') app._refreshSlotIndicators(null);
              await openStoryHomeOrClear(id, bcast);
              await refreshList();
            } finally {
              bcast.disabled = false;
            }
            return;
          }
          if (action === 'inactive') {
            bcast.disabled = true;
            try {
              const r = await window.touchBroadcastApi.setActiveBroadcast(null);
              if (!r.ok) {
                window.alert('Could not set story inactive');
                return;
              }
              window.__touchActiveBroadcastId = null;
              window.__touchActiveStoryId = null;
              try { localStorage.removeItem('touch_active_story_id'); } catch (_) {}
              const sm = window.storyManager;
              if (sm) {
                if (typeof sm.clearStory === 'function') sm.clearStory();
                if (typeof sm.loadSlots === 'function') await sm.loadSlots();
                if (typeof sm.loadHomeDefault === 'function') await sm.loadHomeDefault();
              }
              const app = _appRef || window._appInstance || window.app;
              if (app && typeof app._clearSceneDirty === 'function') app._clearSceneDirty();
              if (app && typeof app._pmClearEditing === 'function') app._pmClearEditing();
              if (app && typeof app._renderLocationSlotButtons === 'function') app._renderLocationSlotButtons();
              if (app && typeof app._refreshSlotIndicators === 'function') app._refreshSlotIndicators(null);
              if (window.sceneManagerUi && typeof window.sceneManagerUi.refresh === 'function') {
                await window.sceneManagerUi.refresh();
              }
              if (app && typeof app._withSceneDirtyMuted === 'function' && typeof app._applyHomeOrFreshView === 'function') {
                await app._withSceneDirtyMuted(() => app._applyHomeOrFreshView(), 1500);
              }
              window.__touchStorySceneEdit = null;
              await refreshList();
            } finally {
              bcast.disabled = false;
            }
            return;
          }
          if (action === 'create-scene') {
            const appRef = _appRef || window._appInstance || window.app;
            if (appRef && typeof appRef._promptUnsavedSceneBeforeLeave === 'function') {
              const proceed = await appRef._promptUnsavedSceneBeforeLeave();
              if (!proceed) return;
            }
            const fallbackCount = parseInt(bcast.getAttribute('data-broadcast-scenes') || '0', 10) || 0;
            const can = await _canCreateSceneForStory(id, fallbackCount);
            if (!can.ok) {
              window.alert('Scene limit reached for this story (max ' + String(_maxScenesPerStory()) + ' scenes).');
              return;
            }
            const name = await _nextAutoSceneName(id, fallbackCount);
            if (window.storyManager && typeof window.storyManager.canWritePresets === 'function' && !window.storyManager.canWritePresets()) {
              window.alert('Sign in to create scenes.');
              return;
            }
            bcast.disabled = true;
            try {
              let payload = {};
              const sm = window.storyManager;
              const fromCurrent = await _shouldCreateSceneFromCurrentMapIfStoryHasScenes(can.count);
              if (fromCurrent) {
                if (sm && typeof sm.buildStoryPayload === 'function') {
                  const built = await sm.buildStoryPayload(String(name).trim());
                  if (!built) {
                    const err = sm.getLastSaveError ? sm.getLastSaveError() : '';
                    window.alert(err || 'Could not build scene payload');
                    return;
                  }
                  payload = built;
                }
              } else if (sm && typeof sm.buildFreshEmptyStoryPayload === 'function') {
                payload = sm.buildFreshEmptyStoryPayload(String(name).trim());
              }
              const cr = await _createSceneByStory(id, {
                name: String(name).trim(),
                payload
              });
              if (!cr.ok) {
                window.alert(_friendlyApiError(cr, 'Create scene failed', 'Login to create scenes.'));
                return;
              }
              _expandedStoryIds.add(id);
              const sceneObj = cr && cr.data && cr.data.scene ? cr.data.scene : null;
              try {
                if (sceneObj && sceneObj.id) await _autoAssignNewSceneSlot(id, sceneObj.id, sceneObj.name || String(name).trim());
              } catch (_) {}
              _bumpSceneCacheGen(id);
              await _loadScenesForBroadcast(id, fallbackCount + 1);
              await refreshList();
              if (sm && typeof sm.loadSlots === 'function') await sm.loadSlots();
              if (sceneObj && sceneObj.id) {
                await openSceneByIds(id, String(sceneObj.id), bcast, false);
              }
              _refreshToolbarSlotHighlight();
            } finally {
              bcast.disabled = false;
            }
            return;
          }
          if (action === 'delete') {
            if (!(await _confirmDialog('Delete this show and all its scenes?'))) return;
            if (_rowIsFileOnlyStory(id)) {
              try {
                await deleteBundle(id);
              } catch (e) {
                window.alert('Delete failed');
                return;
              }
            } else {
              const dr = await window.touchBroadcastApi.deleteBroadcast(id);
              if (!dr.ok) {
                window.alert('Delete failed');
                return;
              }
            }
            _expandedStoryIds.delete(id);
            _bumpSceneCacheGen(id);
            if (window.__touchActiveBroadcastId === id || window.__touchActiveStoryId === id) {
              window.__touchActiveBroadcastId = null;
              window.__touchActiveStoryId = null;
              try {
                localStorage.removeItem('touch_active_story_id');
              } catch (_) {}
              await window.touchBroadcastApi.setActiveBroadcast(null);
              const sm = window.storyManager;
              if (sm) {
                if (typeof sm.loadSlots === 'function') await sm.loadSlots();
                if (typeof sm.loadHomeDefault === 'function') await sm.loadHomeDefault();
              }
              await _resetMapAfterActiveStoryGone(id);
            }
            await refreshList();
            if (window.sceneManagerUi && typeof window.sceneManagerUi.refresh === 'function') {
              await window.sceneManagerUi.refresh();
            }
            const app = _appRef || window._appInstance;
            if (app && typeof app._refreshSlotIndicators === 'function') app._refreshSlotIndicators(null);
            return;
          }
          return;
        }
        const btn = ev.target && ev.target.closest && ev.target.closest('[data-action]');
        if (!btn) return;
        const id = btn.getAttribute('data-id');
        const action = btn.getAttribute('data-action');
        if (!id || !action) return;
        if (action === 'toggle') {
          if (_expandedStoryIds.has(id)) {
            _expandedStoryIds.delete(id);
            if (_postgresStoryMode()) _renderBroadcastList(_lastBroadcastRows);
            else _renderList(_lastFileRows);
          } else {
            _expandedStoryIds.add(id);
            if (_postgresStoryMode()) {
              const fallbackCount = parseInt(btn.getAttribute('data-scenes') || '0', 10) || 0;
              _renderBroadcastList(_lastBroadcastRows);
              _loadQuickSlotsForStory(id).then(() => _renderBroadcastList(_lastBroadcastRows)).catch(() => {});
              _loadScenesForBroadcast(id, fallbackCount).catch(() => {});
            } else {
              _renderList(_lastFileRows);
              _loadQuickSlotsForStory(id).then(() => _renderList(_lastFileRows)).catch(() => {});
              _loadScenesForBundle(id).catch(() => {});
            }
          }
          return;
        }
        if (action === 'set-active') {
          try {
            const app = _appRef || window._appInstance;
            // Basemap/story application triggers map move/zoom; those fire moveend/zoomend which call
            // _markSceneDirty. Mute during the whole async chain + short tail so we don't look "unsaved"
            // when the user only switched active story (Scene Maker still shows "All changes saved").
            const doSetActive = async () => {
              localStorage.setItem('touch_active_story_id', id);
              window.__touchActiveStoryId = id;
              if (_postgresStoryMode() && window.touchBroadcastApi) {
                const gr = await window.touchBroadcastApi.getBroadcast(id);
                if (gr.ok && gr.data) {
                  window.__touchActiveBroadcastId = id;
                  await window.touchBroadcastApi.setActiveBroadcast(id);
                  _applyStoryPayload(gr.data.payload, _appRef || window.app || window._appInstance);
                  window.__touchStoryVisibleSlots = (typeof window.TOUCH_getEffectiveMaxScenesPerStory === 'function' ? window.TOUCH_getEffectiveMaxScenesPerStory() : 12);
                } else {
                  window.__touchActiveBroadcastId = null;
                  try {
                    const bundle = await getBundle(id);
                    window.__touchStoryVisibleSlots = (typeof window.TOUCH_getEffectiveMaxScenesPerStory === 'function' ? window.TOUCH_getEffectiveMaxScenesPerStory() : 12);
                    await _fileStoryApplyToolbarSlots(id);
                    await _applyStoryBundleBasemapFromDisk(id, _appRef || window.app || window._appInstance, bundle);
                  } catch (_) {}
                }
              } else {
                try {
                  const bundle = await getBundle(id);
                  window.__touchStoryVisibleSlots = (typeof window.TOUCH_getEffectiveMaxScenesPerStory === 'function' ? window.TOUCH_getEffectiveMaxScenesPerStory() : 12);
                  await _fileStoryApplyToolbarSlots(id);
                  await _applyStoryBundleBasemapFromDisk(id, _appRef || window.app || window._appInstance, bundle);
                } catch (_) {}
              }
              const sm = window.storyManager;
              if (sm) {
                if (typeof sm.loadSlots === 'function') await sm.loadSlots();
                if (typeof sm.loadHomeDefault === 'function') await sm.loadHomeDefault();
              }
              if (window.sceneManagerUi && typeof window.sceneManagerUi.refresh === 'function') {
                await window.sceneManagerUi.refresh();
              }
              // Switching active story only updates context; clear stale edit/dirty from a previous scene.
              window.__touchStorySceneEdit = null;
              if (app && typeof app._clearSceneDirty === 'function') app._clearSceneDirty();
              if (app && typeof app._pmClearEditing === 'function') app._pmClearEditing();
              if (app && typeof app._renderLocationSlotButtons === 'function') app._renderLocationSlotButtons();
              if (app && typeof app._refreshSlotIndicators === 'function') app._refreshSlotIndicators(null);
              await openStoryHomeOrClear(id, btn);
              await refreshList();
            };
            if (app && typeof app._withSceneDirtyMuted === 'function') {
              await app._withSceneDirtyMuted(doSetActive, 2200);
            } else {
              await doSetActive();
            }
          } catch (e) {
            console.warn('[StoryBundle] set-active:', e);
          }
          return;
        }
        if (action === 'set-inactive') {
          try {
            const app = _appRef || window._appInstance || window.app;
            const doSetInactive = async () => {
              try { localStorage.removeItem('touch_active_story_id'); } catch (_) {}
              window.__touchActiveStoryId = null;
              if (_postgresStoryMode() && window.touchBroadcastApi && typeof window.touchBroadcastApi.setActiveBroadcast === 'function') {
                await window.touchBroadcastApi.setActiveBroadcast(null);
              }
              window.__touchActiveBroadcastId = null;
              const sm = window.storyManager;
              if (sm) {
                if (typeof sm.clearStory === 'function') sm.clearStory();
                if (typeof sm.loadSlots === 'function') await sm.loadSlots();
                if (typeof sm.loadHomeDefault === 'function') await sm.loadHomeDefault();
              }
              if (window.sceneManagerUi && typeof window.sceneManagerUi.refresh === 'function') {
                await window.sceneManagerUi.refresh();
              }
              window.__touchStorySceneEdit = null;
              if (app && typeof app._clearSceneDirty === 'function') app._clearSceneDirty();
              if (app && typeof app._pmClearEditing === 'function') app._pmClearEditing();
              if (app && typeof app._renderLocationSlotButtons === 'function') app._renderLocationSlotButtons();
              if (app && typeof app._refreshSlotIndicators === 'function') app._refreshSlotIndicators(null);
              if (app && typeof app._applyHomeOrFreshView === 'function') await app._applyHomeOrFreshView();
              await refreshList();
            };
            if (app && typeof app._withSceneDirtyMuted === 'function') {
              await app._withSceneDirtyMuted(doSetInactive, 2200);
            } else {
              await doSetInactive();
            }
          } catch (e) {
            console.warn('[StoryBundle] set-inactive:', e);
          }
          return;
        }
        if (action === 'create-scene' && !_postgresStoryMode()) {
          const appRef = _appRef || window._appInstance || window.app;
          if (appRef && typeof appRef._promptUnsavedSceneBeforeLeave === 'function') {
            const proceed = await appRef._promptUnsavedSceneBeforeLeave();
            if (!proceed) return;
          }
          const fallbackCount = parseInt(btn.getAttribute('data-scenes') || '0', 10) || 0;
          const can = await _canCreateSceneForStory(id, fallbackCount);
          if (!can.ok) {
            window.alert('Scene limit reached for this story (max ' + String(_maxScenesPerStory()) + ' scenes).');
            return;
          }
          const name = await _nextAutoSceneName(id, fallbackCount);
          btn.disabled = true;
          try {
            let payload = {};
            const sm = window.storyManager;
            const fromCurrent = await _shouldCreateSceneFromCurrentMapIfStoryHasScenes(can.count);
            if (fromCurrent) {
              if (sm && typeof sm.buildStoryPayload === 'function') {
                const built = await sm.buildStoryPayload(String(name).trim());
                if (!built) {
                  const err = sm.getLastSaveError ? sm.getLastSaveError() : '';
                  window.alert(err || 'Could not build scene payload');
                  return;
                }
                payload = built;
              }
            } else if (sm && typeof sm.buildFreshEmptyStoryPayload === 'function') {
              payload = sm.buildFreshEmptyStoryPayload(String(name).trim());
            }
            const headers = { 'Content-Type': 'application/json' };
            try {
              if (typeof window.TOUCH_getClientMaxScenesPerStoryForApi === 'function') {
                headers['X-Touch-Max-Scenes-Per-Story'] = window.TOUCH_getClientMaxScenesPerStoryForApi();
              }
            } catch (_) {}
            const r = await fetch('/api/story-bundles/' + encodeURIComponent(id) + '/scenes', {
              method: 'POST',
              headers,
              credentials: 'same-origin',
              body: JSON.stringify({ name: String(name).trim(), payload })
            });
            const data = await r.json().catch(() => ({}));
            if (!r.ok) {
              const baseErr = (data && data.error) || 'Create scene failed';
              if (r.status === 404) {
                window.alert(baseErr + ' — restart the server so it picks up /api/story-bundles/:id/scenes endpoints.');
              } else {
                window.alert(baseErr);
              }
              return;
            }
            _expandedStoryIds.add(id);
            const sceneObj = data && data.scene ? data.scene : null;
            try {
              if (sceneObj && sceneObj.id) await _autoAssignNewSceneSlot(id, sceneObj.id, sceneObj.name || String(name).trim());
            } catch (_) {}
            _bumpSceneCacheGen(id);
            await _loadScenesForBundle(id);
            await refreshList();
            if (sm && typeof sm.loadSlots === 'function') await sm.loadSlots();
            if (sceneObj && sceneObj.id) {
              await openSceneByIds(id, String(sceneObj.id), btn, false);
            }
            _refreshToolbarSlotHighlight();
          } finally {
            btn.disabled = false;
          }
          return;
        }
        if (action === 'delete') {
          if (
            !(await _confirmDialog(
              _postgresStoryMode()
                ? 'Delete this story from the library? The broadcast show (if any) and its scenes are removed.'
                : 'Delete this story file? Your scene preset files stay on disk unless you delete them in Scene Maker.'
            ))
          )
            return;
          try {
            await deleteBundle(id);
            try {
              if (window.__touchActiveStoryId === id) {
                localStorage.removeItem('touch_active_story_id');
                window.__touchActiveStoryId = null;
                const sm = window.storyManager;
                if (sm) {
                  if (typeof sm.loadSlots === 'function') await sm.loadSlots();
                  if (typeof sm.loadHomeDefault === 'function') await sm.loadHomeDefault();
                }
                await _resetMapAfterActiveStoryGone(id);
              }
              if (window.__touchActiveBroadcastId === id) {
                window.__touchActiveBroadcastId = null;
                if (_postgresStoryMode() && window.touchBroadcastApi) {
                  await window.touchBroadcastApi.setActiveBroadcast(null);
                }
              }
            } catch (_) {}
            await refreshList();
            if (window.sceneManagerUi && typeof window.sceneManagerUi.refresh === 'function') {
              await window.sceneManagerUi.refresh();
            }
            const app = _appRef || window._appInstance;
            if (app && typeof app._refreshSlotIndicators === 'function') app._refreshSlotIndicators(null);
          } catch (e) {
            window.alert(e.message || String(e));
          }
          return;
        }
        if (action === 'export') {
          try {
            const bundle = await getBundle(id);
            const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = (bundle.name || id).replace(/[^a-zA-Z0-9_-]+/g, '_') + '.touch-story.json';
            a.click();
            URL.revokeObjectURL(a.href);
          } catch (e) {
            window.alert(e.message || String(e));
          }
          return;
        }
        if (action === 'apply') {
          if (
            !(await _confirmDialog(
              _postgresStoryMode()
                ? 'Apply this story? This rebuilds the database show (broadcast scenes + quick slots) from the bundle and applies basemap settings.'
                : 'Apply this story? This sets Home and quick slots to the preset ids saved in the story (no new scene files), and applies basemap settings from the bundle.'
            ))
          )
            return;
          btn.disabled = true;
          try {
            const bundle = await getBundle(id);
            await applyBundle(bundle, _appRef || window.app || window._appInstance);
          } catch (e) {
            console.error(e);
            window.alert(e.message || String(e));
          } finally {
            btn.disabled = false;
          }
        }
      });
      let _dragSceneEl = null;
      let _htmlDragMoved = false;
      let _htmlDragImageEl = null;
      listEl.addEventListener('dragstart', (ev) => {
        const row = ev.target && ev.target.closest && ev.target.closest('.scene-story-tree-scene');
        if (!row) return;
        const dragHandle = ev.target && ev.target.closest && ev.target.closest('[data-scene-drag-handle]');
        if (!dragHandle) {
          ev.preventDefault();
          return;
        }
        _sceneOrderDropHandled = false;
        _dragSceneEl = row;
        _htmlDragMoved = false;
        row.classList.add('is-dragging');
        if (ev.dataTransfer) {
          ev.dataTransfer.effectAllowed = 'move';
          // Show a full-row drag ghost for mouse drags (native HTML DnD).
          try {
            const rect = row.getBoundingClientRect();
            _htmlDragImageEl = row.cloneNode(true);
            _htmlDragImageEl.classList.remove('is-dragging');
            _htmlDragImageEl.classList.add('scene-story-tree-scene--drag-ghost');
            _htmlDragImageEl.style.position = 'fixed';
            _htmlDragImageEl.style.left = '-9999px';
            _htmlDragImageEl.style.top = '-9999px';
            _htmlDragImageEl.style.width = rect.width + 'px';
            document.body.appendChild(_htmlDragImageEl);
            ev.dataTransfer.setDragImage(_htmlDragImageEl, Math.max(12, rect.width * 0.15), 12);
          } catch (_) {}
          try { ev.dataTransfer.setData('text/plain', row.getAttribute('data-scene-id') || ''); } catch (_) {}
        }
      });
      listEl.addEventListener('dragover', (ev) => {
        const target = ev.target && ev.target.closest && ev.target.closest('.scene-story-tree-scene');
        if (!_dragSceneEl || !target || target === _dragSceneEl) return;
        if (target.getAttribute('data-story-id') !== _dragSceneEl.getAttribute('data-story-id')) return;
        ev.preventDefault();
        const rect = target.getBoundingClientRect();
        const before = (ev.clientY - rect.top) < (rect.height / 2);
        markDropHint(target, before);
        const parent = target.parentNode;
        if (!parent) return;
        _htmlDragMoved = true;
        if (before) parent.insertBefore(_dragSceneEl, target);
        else parent.insertBefore(_dragSceneEl, target.nextSibling);
      });
      listEl.addEventListener('drop', async (ev) => {
        if (!_dragSceneEl) return;
        ev.preventDefault();
        clearDropHints(listEl);
        const storyId = _dragSceneEl.getAttribute('data-story-id');
        const ul = _dragSceneEl.closest('.scene-story-tree-scenes');
        if (!storyId || !ul) return;
        _sceneOrderDropHandled = true;
        _suppressSceneClickUntil = Date.now() + 300;
        const ok = await persistSceneOrderToSlots(storyId, ul);
        if (!ok) {
          window.alert('Could not save scene order.');
          return;
        }
      });
      listEl.addEventListener('dragend', () => {
        const row = _dragSceneEl;
        const moved = _htmlDragMoved;
        _htmlDragMoved = false;
        if (row) row.classList.remove('is-dragging');
        if (_htmlDragImageEl && _htmlDragImageEl.parentNode) _htmlDragImageEl.parentNode.removeChild(_htmlDragImageEl);
        _htmlDragImageEl = null;
        clearDropHints(listEl);
        if (row && moved && !_sceneOrderDropHandled) {
          _suppressSceneClickUntil = Date.now() + 300;
          const storyId = row.getAttribute('data-story-id');
          const ul = row.closest('.scene-story-tree-scenes');
          if (storyId && ul) {
            persistSceneOrderToSlots(storyId, ul).catch((e) => console.warn('[StoryBundle] scene order save:', e));
          }
        }
        _sceneOrderDropHandled = false;
        _dragSceneEl = null;
      });
      // Touch/pointer reorder fallback (HTML5 drag/drop is unreliable on touch devices).
      let _ptrDragEl = null;
      let _ptrDragStarted = false;
      let _ptrStartY = 0;
      let _ptrStartX = 0;
      let _ptrGhostEl = null;
      let _ptrGrabOffsetY = 0;
      let _ptrGrabOffsetX = 0;
      listEl.addEventListener('pointerdown', (ev) => {
        if (!ev.isPrimary) return;
        const row = ev.target && ev.target.closest && ev.target.closest('.scene-story-tree-scene');
        if (!row) return;
        const dragHandle = ev.target && ev.target.closest && ev.target.closest('[data-scene-drag-handle]');
        if (!dragHandle) return;
        _ptrDragEl = row;
        _ptrDragStarted = false;
        _ptrStartY = Number(ev.clientY) || 0;
        _ptrStartX = Number(ev.clientX) || 0;
      }, { passive: true });
      listEl.addEventListener('pointermove', (ev) => {
        if (!_ptrDragEl) return;
        const y = Number(ev.clientY) || 0;
        const x = Number(ev.clientX) || 0;
        if (!_ptrDragStarted) {
          if (Math.abs(y - _ptrStartY) < 8 && Math.abs(x - _ptrStartX) < 8) return;
          _ptrDragStarted = true;
          _ptrDragEl.classList.add('is-dragging');
          const rect = _ptrDragEl.getBoundingClientRect();
          _ptrGrabOffsetY = y - rect.top;
          _ptrGrabOffsetX = x - rect.left;
          _ptrGhostEl = _ptrDragEl.cloneNode(true);
          _ptrGhostEl.classList.remove('is-dragging');
          _ptrGhostEl.classList.add('scene-story-tree-scene--drag-ghost');
          _ptrGhostEl.style.width = rect.width + 'px';
          _ptrGhostEl.style.left = rect.left + 'px';
          _ptrGhostEl.style.top = rect.top + 'px';
          document.body.appendChild(_ptrGhostEl);
          _ptrDragEl.classList.add('scene-story-tree-scene--placeholder');
        }
        if (_ptrGhostEl) {
          _ptrGhostEl.style.left = (x - _ptrGrabOffsetX) + 'px';
          _ptrGhostEl.style.top = (y - _ptrGrabOffsetY) + 'px';
        }
        const target = document.elementFromPoint(Number(ev.clientX) || 0, y);
        const row = target && target.closest ? target.closest('.scene-story-tree-scene') : null;
        if (!row || row === _ptrDragEl) return;
        if (row.getAttribute('data-story-id') !== _ptrDragEl.getAttribute('data-story-id')) return;
        const rect = row.getBoundingClientRect();
        const before = (y - rect.top) < (rect.height / 2);
        markDropHint(row, before);
        const parent = row.parentNode;
        if (!parent) return;
        if (before) parent.insertBefore(_ptrDragEl, row);
        else parent.insertBefore(_ptrDragEl, row.nextSibling);
      }, { passive: true });
      const finishPointerDrag = async () => {
        if (!_ptrDragEl) return;
        const row = _ptrDragEl;
        const didDrag = _ptrDragStarted;
        _ptrDragEl = null;
        _ptrDragStarted = false;
        row.classList.remove('is-dragging');
        row.classList.remove('scene-story-tree-scene--placeholder');
        if (_ptrGhostEl && _ptrGhostEl.parentNode) _ptrGhostEl.parentNode.removeChild(_ptrGhostEl);
        _ptrGhostEl = null;
        _ptrGrabOffsetY = 0;
        _ptrGrabOffsetX = 0;
        clearDropHints(listEl);
        if (!didDrag) return;
        _suppressSceneClickUntil = Date.now() + 350;
        const storyId = row.getAttribute('data-story-id');
        const ul = row.closest('.scene-story-tree-scenes');
        if (!storyId || !ul) return;
        const ok = await persistSceneOrderToSlots(storyId, ul);
        if (!ok) window.alert('Could not save scene order.');
      };
      listEl.addEventListener('pointerup', finishPointerDrag, { passive: true });
      window.addEventListener('pointerup', finishPointerDrag, { passive: true });
      listEl.addEventListener('pointercancel', () => {
        if (_ptrDragEl) _ptrDragEl.classList.remove('is-dragging');
        if (_ptrDragEl) _ptrDragEl.classList.remove('scene-story-tree-scene--placeholder');
        if (_ptrGhostEl && _ptrGhostEl.parentNode) _ptrGhostEl.parentNode.removeChild(_ptrGhostEl);
        _ptrDragEl = null;
        _ptrDragStarted = false;
        _ptrGhostEl = null;
        _ptrGrabOffsetY = 0;
        _ptrGrabOffsetX = 0;
        clearDropHints(listEl);
      }, { passive: true });
      listEl.addEventListener('dblclick', async (ev) => {
        if (_pendingSceneOpenTimer) {
          clearTimeout(_pendingSceneOpenTimer);
          _pendingSceneOpenTimer = null;
          _pendingSceneOpen = null;
        }
        if (ev.target && ev.target.closest && ev.target.closest('.scene-story-tree-scene-name-edit')) return;
        if (ev.target && ev.target.closest && ev.target.closest('.scene-story-bundle-row__name-edit')) return;
        const storyTitleEl =
          ev.target && ev.target.closest && ev.target.closest('.scene-story-bundle-row__name');
        if (
          storyTitleEl &&
          (!ev.target.closest || !ev.target.closest('.scene-story-tree-scene'))
        ) {
          ev.preventDefault();
          ev.stopPropagation();
          await _startInlineStoryRename(storyTitleEl);
          return;
        }
        const sceneEl = ev.target && ev.target.closest && ev.target.closest('.scene-story-tree-scene');
        if (!sceneEl) return;
        if (ev.target && ev.target.closest && ev.target.closest('.scene-story-tree-scene-actions')) return;
        const nameEl = sceneEl.querySelector('.scene-story-tree-scene-name');
        if (!nameEl) return;
        ev.preventDefault();
        ev.stopPropagation();
        await _startInlineSceneRename(nameEl);
      });
    }

    {
      const app = _appRef || window.app || window._appInstance;
      const activeId = String(window.__touchActiveBroadcastId || window.__touchActiveStoryId || '').trim();
      if (activeId && app) {
        _applyBroadcastPayloadById(activeId, app).catch(() => {});
      }
    }
  }

  window.storyBundleManager = {
    /** Set in init() when Story Manager list is present — opens a scene by story + scene id (same as tree clicks). */
    openSceneByIds: null,
    init,
    refreshList,
    buildBundleFromCurrent,
    buildBundleFromSelection,
    getToolbarPresetSelection,
    openStoryComposer,
    applyBundle,
    saveCurrentEditedSceneFromMap,
    autoAssignNewSceneSlot,
    /** Same snapshot as file-mode bundles: label colours, borders, telestration, extended LS keys. */
    captureBasemapEnvelope: _captureBasemapEnvelope,
    syncActiveStoryBasemap,
    syncLegacySlotsFromBundle: _fileStoryApplyToolbarSlots,
    saveBundle,
    listBundles,
    getBundle,
    deleteBundle,
    /** Applies active story/broadcast basemap envelope (file bundle or DB payload). */
    applyActiveStoryBasemapFromBundle,
    resetMapAfterActiveSceneDeleted: _resetMapAfterActiveSceneDeleted,
    ensureStoryShowLiveToolbarLoaded,
    persistActiveStoryShowLiveToolbarMarkers,
    invalidateStoryShowLiveToolbarCache
  };
})();
