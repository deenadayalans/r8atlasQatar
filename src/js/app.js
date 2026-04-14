// ===== MAIN APPLICATION =====
// Initializes and coordinates all modules

const MAX_PRESET_BUTTONS = 12;
const MIN_PRESET_BUTTONS = 3;

class BroadcastTelestrationApp {
  constructor() {
    this.mapCore = null;
    this.telestrationTools = null;
    this.markerSystem = null;
    this.locationSystem = null;
    this.animationSystem = null;
    this.unifiedToolManager = null;
    this.buttonManager = null;
    this._sceneDirty = false;
    this._sceneDirtyIsBasemap = false;
    this._sceneDirtyMute = 0;
    this._sceneDirtySuppressUntil = 0;
    this._sceneDirtyUserIntentUntil = 0;
    this._scenePanelActiveTab = 'basemap';
    /** How the map story was last loaded: 'fresh' | 'home' | 'library' | slot index 1–N */
    this._sceneLoadSource = 'fresh';
    /** First visit to Scene Maker tab after panel open; used to run base-map reset once for new-scene workflow */
    this._sceneScenemakerVisitedThisPanel = false;
    /** Modular: left column “Traffic & planning” strip (opened from Traffic tab, not the SCENES column). */
    this._modularTrafficPanelOpen = false;
    /** Modular: left column map placement icons (opened from « Vehicles & personnel », same column as Traffic). */
    this._modularVehiclesPersonnelPanelOpen = false;

    // Prevent overlapping Mapbox tile prewarm runs when toggling the Scene panel quickly.
    this._mapboxStyleTilePrewarmInFlight = false;
    
    this.initialize();
  }

  _t(key, vars) {
    const i18n = window.TOUCH_I18N;
    if (i18n && typeof i18n.t === 'function') return i18n.t(key, vars);
    return key;
  }

  _initLanguageSystem() {
    const i18n = window.TOUCH_I18N;
    if (!i18n) return;
    try { i18n.applyStaticTranslations(); } catch (_) {}
    const btn = document.getElementById('scene-lang-toggle');
    if (btn && !btn._touchLangBound) {
      btn._touchLangBound = true;
      let lastLangTapTs = 0;
      const onLangToggle = (e) => {
        if (e && e.type === 'touchend') e.preventDefault();
        const now = Date.now();
        if (now - lastLangTapTs < 250) return;
        lastLangTapTs = now;
        if (window.TOUCH_I18N && typeof window.TOUCH_I18N.toggleLang === 'function') {
          window.TOUCH_I18N.toggleLang();
        }
      };
      btn.addEventListener('click', onLangToggle);
      btn.addEventListener('touchend', onLangToggle, { passive: false });
    }
    // Map label EN/AR button is bound in i18n.applyStaticTranslations().
    // Keep a single handler there to avoid double-toggle races.
    if (!this._langUnsub && typeof i18n.onChange === 'function') {
      this._langUnsub = i18n.onChange(() => {
        try { i18n.applyStaticTranslations(); } catch (_) {}
        try { this._setBroadcastMode(this._broadcastMode === 'offline' ? 'offline' : 'onair'); } catch (_) {}
        if (this.mapCore && typeof this.mapCore.setLanguage === 'function') {
          const mapLang = (typeof i18n.getMapLang === 'function') ? i18n.getMapLang() : i18n.getLang();
          try { this.mapCore.setLanguage(mapLang); } catch (_) {}
          // Defensive second-pass: some map label layers can finish rendering just after toggle.
          setTimeout(() => { try { this.mapCore.setLanguage(mapLang); } catch (_) {} }, 0);
          setTimeout(() => { try { this.mapCore.setLanguage(mapLang); } catch (_) {} }, 140);
        }
        try { this._syncAuthWriteGateToStoryManager(); } catch (_) {}
        try { this._updateSceneActivePresetStatus(); } catch (_) {}
        try { if (typeof this._pmRefresh === 'function') this._pmRefresh(); } catch (_) {}
        setTimeout(() => { try { i18n.applyStaticTranslations(); } catch (_) {} }, 0);
        setTimeout(() => { try { i18n.applyStaticTranslations(); } catch (_) {} }, 120);
      });
    }
  }

  /**
   * First app load on a new UTC day (Mapbox provider): reload once so Mapbox GL drops in-memory tiles.
   * Set map.dailyMapboxBasemapRefresh false to skip (e.g. kiosk stability).
   */
  _maybeDailyMapboxBasemapRefresh() {
    try {
      const mapCfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
      if (!mapCfg || mapCfg.dailyMapboxBasemapRefresh === false) return;
      const provider = String(mapCfg.basemapProvider || '').toLowerCase();
      if (provider !== 'mapbox') return;
      const k = 'touch_mapbox_tile_day_utc';
      const today = new Date().toISOString().slice(0, 10);
      const prev = localStorage.getItem(k);
      if (prev && prev !== today) {
        localStorage.setItem(k, today);
        window.location.reload();
        return;
      }
      if (!prev || prev !== today) localStorage.setItem(k, today);
    } catch (_) {}
  }

  /**
   * Off-air Mapbox custom-style tile prewarm.
   * Cycles through Home + slot presets' views so Mapbox GL / browser HTTP cache warm common areas.
   * (sw.js does not cache Mapbox; local /tiles/ still use the SW as before.)
   */
  async _maybePrewarmMapboxStyleTilesOffAir() {
    if (this._mapboxStyleTilePrewarmInFlight) return;
    try {
      const mapCfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map ? window.TOUCH_CONFIG.map : {};
      const pre = mapCfg.mapboxStyleTilePrewarm;
      if (!pre || pre.enabled === false) return;

      // Only run off-air (OFFLINE mode == Scene panel open)
      if (!document.body || !document.body.classList || !document.body.classList.contains('mode-offline')) return;

      const provider = String(mapCfg.basemapProvider || '').toLowerCase();
      if (provider !== 'mapbox') return;

      const cacheKey = String(pre.cacheKey || 'touch_mapbox_style_prewarm_day_utc');
      const today = new Date().toISOString().slice(0, 10);
      const prev = (() => {
        try { return localStorage.getItem(cacheKey); } catch (_) { return null; }
      })();
      if (prev && prev === today) return;

      const sm = window.storyManager;
      if (!sm || typeof sm.getSlots !== 'function' || typeof sm.loadSlots !== 'function') return;
      if (!this.mapCore || typeof this.mapCore.getMap !== 'function') return;

      const map = this.mapCore.getMap();
      if (!map || typeof map.setView !== 'function') return;

      // Collect assigned quick-slot scenes for prewarm.
      await sm.loadSlots().catch(() => {});
      const slots = typeof sm.getSlots === 'function' ? sm.getSlots() : [];
      const slotIds = Array.isArray(slots) ? slots.map(s => s && s.storyId).filter(Boolean) : [];
      const ids = Array.from(new Set(slotIds)).slice(0, Math.max(1, Number(pre.maxViews) || 5));
      if (!ids.length) return;

      // Mark run as started so multiple toggles don't trigger repeated work.
      this._mapboxStyleTilePrewarmInFlight = true;

      // Avoid disrupting whatever view the user is currently looking at.
      const origCenter = map.getCenter ? map.getCenter() : null;
      const origZoom = map.getZoom ? map.getZoom() : null;

      const waitForMapboxIdle = (idleMs) => {
        const ch = window.countryHighlight;
        const glMap = ch && typeof ch._getActiveMapboxMap === 'function' ? ch._getActiveMapboxMap() : null;
        const limitMs = Number.isFinite(idleMs) ? idleMs : 2500;
        if (!glMap || typeof glMap.once !== 'function') return Promise.resolve();
        return new Promise((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            resolve();
          };
          try { glMap.once('idle', finish); } catch (_) { finish(); }
          setTimeout(finish, limitMs);
        });
      };

      const waitForMoveEnd = (moveMs) => {
        const limitMs = Number.isFinite(moveMs) ? moveMs : 3000;
        return new Promise((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            resolve();
          };
          const t = setTimeout(() => { clearTimeout(t); finish(); }, limitMs);
          try {
            map.once('moveend', () => { clearTimeout(t); finish(); });
          } catch (_) {
            clearTimeout(t);
            finish();
          }
        });
      };

      // Ensure we only record success once we at least tried to prewarm.
      // (Even if fetch fails for some story ids, caching partial results can still help.)
      const finishAndRecord = () => {
        try { localStorage.setItem(cacheKey, today); } catch (_) {}
      };

      const maxMsPerView = Number.isFinite(pre.maxMsPerView) ? pre.maxMsPerView : 3000;
      const idleMs = Number.isFinite(pre.idleMs) ? pre.idleMs : 2500;

      for (const id of ids) {
        let story = null;
        try {
          const resp = await fetch('/api/stories/' + encodeURIComponent(id), { cache: 'no-store' });
          if (!resp.ok) continue;
          story = await resp.json();
        } catch (_) {
          continue;
        }

        const v = story && story.view ? story.view : null;
        const lat = v && v.lat != null ? Number(v.lat) : null;
        const lng = v && v.lng != null ? Number(v.lng) : null;
        const zoom = v && v.zoom != null ? Number(v.zoom) : null;
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(zoom)) continue;

        // Trigger Mapbox style + vector tile requests for this saved view.
        try {
          map.setView([lat, lng], zoom, { animate: false });
        } catch (_) {}

        await waitForMoveEnd(Math.min(maxMsPerView, 3500));
        await waitForMapboxIdle(idleMs);
      }

      // Restore original camera view.
      try {
        if (origCenter && Number.isFinite(origZoom)) {
          map.setView([origCenter.lat, origCenter.lng], origZoom, { animate: false });
        }
      } catch (_) {}

      finishAndRecord();
    } catch (e) {
      console.warn('[App] Mapbox tile prewarm failed:', e && e.message ? e.message : e);
    } finally {
      this._mapboxStyleTilePrewarmInFlight = false;
    }
  }

  async initialize() {
    document.body.classList.add('touch-app-hydrating');
    try {
      this._plainMapExploreEntry = this._computePlainMapExploreEntry();
      try {
        if (this._plainMapExploreEntry) {
          try { sessionStorage.removeItem('touch_present_from_home'); } catch (_) {}
          try { document.body.classList.remove('touch-presentation-from-home'); } catch (_) {}
          try { document.documentElement.classList.remove('touch-layout-scene-edit'); } catch (_) {}
          try { document.documentElement.classList.add('touch-map-explore-only'); } catch (_) {}
        } else {
          try { document.documentElement.classList.remove('touch-map-explore-only'); } catch (_) {}
          const qs = new URLSearchParams(window.location.search || '');
          if (qs.get('present') === '1') {
            sessionStorage.setItem('touch_present_from_home', '1');
          }
          if (sessionStorage.getItem('touch_present_from_home') === '1') {
            document.body.classList.add('touch-presentation-from-home');
          }
        }
      } catch (_) {}
      try {
        this._syncTouchPresentationFromHomeBodyClass();
      } catch (_) {}
      try {
        if (typeof window.TOUCH_syncModularScenesSlotDom === 'function') {
          window.TOUCH_syncModularScenesSlotDom();
        }
      } catch (_) {}
      // Initialize modules in smaller chunks using requestAnimationFrame to prevent blocking
      await this.initializeModulesAsync();
      // setupGlobalEvents() also calls setupDraggableToolbar() and initializeCacheWidget() —
      // don't call them again here to avoid duplicate event listeners and intervals.
      this.setupGlobalEvents();
      try {
        if (typeof window.TOUCH_initTrafficPlanningToolbarExtension === 'function') {
          window.TOUCH_initTrafficPlanningToolbarExtension(this);
        }
      } catch (_) {}
      try {
        this.initializeToolbarMarkerColorControls();
      } catch (_) {}

      this._initLanguageSystem();
      this._applyScenePanelWidthFromConfig();
      this._setLabelPanesStartupLocked(true);
      // Enforce immutable startup base state: grayscale satellite, no tint, no markers/fills.
      this._resetToBaseMap();
      // Optional: load Home preset so refresh does not leave the map at last session's camera only.
      await this._goToHomePresetOnStartup();
      // News RSS dots can attach before basemap/GC settles; re-draw after startup preset + reset.
      try {
        const lp = window.layersPanel;
        if (lp && typeof lp.reapplyCheckedNewsLayers === 'function') {
          lp.reapplyCheckedNewsLayers();
          setTimeout(() => { try { lp.reapplyCheckedNewsLayers(); } catch (_) {} }, 350);
          setTimeout(() => { try { lp.reapplyCheckedNewsLayers(); } catch (_) {} }, 1100);
        }
      } catch (_) {}
      // Re-apply persisted basemap visual settings once map style settles.
      // If Home preset was just applied, keep its label visibility/filters to avoid startup blink.
      this._schedulePersistedBasemapStyleReapply();
      this._initOnAirMinimap();
      this._initPresentationExitBar();
      this._initMapExploreHomeBar();
    } finally {
      // Reveal startup-sensitive controls only after auth/storage hydration settles.
      document.body.classList.remove('touch-app-hydrating');
      try {
        if (typeof window.TOUCH_syncModularScenesSlotDom === 'function') {
          window.TOUCH_syncModularScenesSlotDom();
        }
      } catch (_) {}
      try {
        if (typeof window.TOUCH_syncModularTelestrationDom === 'function') {
          window.TOUCH_syncModularTelestrationDom();
        }
      } catch (_) {}
      try {
        if (typeof this.syncModularLeftPanelFromState === 'function') {
          this.syncModularLeftPanelFromState();
        }
      } catch (_) {}
    }
  }

  _setLabelPanesStartupLocked(locked) {
    const map = this.mapCore && this.mapCore.getMap ? this.mapCore.getMap() : null;
    if (!map) return;
    const hide = !!locked;
    ['countryLabels', 'cityLabels', 'seaLabels', 'customLabels'].forEach((paneId) => {
      const pane = map.getPane && map.getPane(paneId);
      if (!pane || !pane.style) return;
      pane.style.visibility = hide ? 'hidden' : '';
    });
    this._startupLabelPanesLocked = hide;
  }

  _syncScenePanelCopyForStorageMode(useDatabaseStories) {
    const login = document.getElementById('scene-login-link');
    const sceneBtn = document.getElementById('scene-panel-btn');
    if (login && login.dataset.touchTitleOriginal == null) {
      login.dataset.touchTitleOriginal = login.getAttribute('title') || '';
    }
    if (sceneBtn && sceneBtn.dataset.touchAriaOriginal == null) {
      sceneBtn.dataset.touchAriaOriginal = sceneBtn.getAttribute('aria-label') || '';
    }
    if (useDatabaseStories) {
      if (login) login.setAttribute('title', 'Log in to save scenes and shows');
      if (sceneBtn) sceneBtn.setAttribute('aria-label', 'Scene panel — basemap, Scene Maker, scenes');
    } else {
      if (login && login.dataset.touchTitleOriginal != null) login.setAttribute('title', login.dataset.touchTitleOriginal);
      if (sceneBtn && sceneBtn.dataset.touchAriaOriginal != null) {
        sceneBtn.setAttribute('aria-label', sceneBtn.dataset.touchAriaOriginal);
      }
    }
  }

  /**
   * True when this load should be map-only: no story / present / scene-edit in the URL, and we should
   * clear stale "Ready to Present" session + last active story (e.g. Home "Open map").
   * Refresh during Present keeps the session when referrer is still this basemap page.
   */
  _computePlainMapExploreEntry() {
    try {
      const qs = new URLSearchParams(window.location.search || '');
      if (qs.get('account_bg') === '1') return false;
      if (String(qs.get('storyId') || qs.get('activeStory') || '').trim()) return false;
      if (qs.get('present') === '1') return false;
      if (qs.get('layout') === 'scene-edit') return false;
      if (qs.get('scene') === '1') return false;
      if (String(qs.get('panel') || '').toLowerCase() === 'scene') return false;
      // Ready-to-Present must win over ?explore=1 and "from home" — otherwise a bookmarked
      // basemap?explore=1 clears the session and strips SCENES / markers chrome during Present.
      try {
        if (sessionStorage.getItem('touch_present_from_home') === '1') return false;
      } catch (_) {}

      if (qs.get('explore') === '1') return true;

      try {
        const ref = document.referrer || '';
        const fromHome =
          /\/pages\/home\.html/i.test(ref) ||
          /(^|\/)home\.html/i.test(ref) ||
          /\/home\/?(?:\?|#|$)/i.test(ref);
        if (fromHome) return true;
      } catch (_) {}

      if (!document.referrer) return true;

      return true;
    } catch (_) {
      return false;
    }
  }

  /**
   * Re-read persisted active story: PostgreSQL `user_active_story` (per user) or file-mode localStorage.
   * Does not clear server state on refresh; stale ids are cleared server-side only when the story no longer exists.
   */
  async _hydratePersistedActiveStory({ storiesUseDatabase, canWrite }) {
    window.__touchActiveBroadcastId = null;
    window.__touchActiveStoryId = null;
    if (this._plainMapExploreEntry) {
      try { localStorage.removeItem('touch_active_story_id'); } catch (_) {}
      if (storiesUseDatabase && canWrite && window.touchBroadcastApi && typeof window.touchBroadcastApi.setActiveBroadcast === 'function') {
        try { await window.touchBroadcastApi.setActiveBroadcast(null); } catch (_) {}
      }
      return;
    }
    if (storiesUseDatabase && canWrite && window.touchBroadcastApi) {
      const api = window.touchBroadcastApi;
      try {
        const ar = await api.getActiveBroadcast();
        const bid =
          ar && ar.ok && ar.data && ar.data.broadcastId != null && String(ar.data.broadcastId).trim() !== ''
            ? String(ar.data.broadcastId).trim()
            : '';
        if (!bid) {
          try { localStorage.removeItem('touch_active_story_id'); } catch (_) {}
          return;
        }
        const gr = await api.getBroadcast(bid);
        if (gr && gr.ok && gr.data) {
          window.__touchActiveBroadcastId = bid;
          window.__touchActiveStoryId = bid;
          try { localStorage.setItem('touch_active_story_id', bid); } catch (_) {}
        } else {
          try { localStorage.removeItem('touch_active_story_id'); } catch (_) {}
          try {
            if (typeof api.setActiveBroadcast === 'function') await api.setActiveBroadcast(null);
          } catch (_) {}
        }
      } catch (_) {
        try { localStorage.removeItem('touch_active_story_id'); } catch (_) {}
      }
      return;
    }
    if (storiesUseDatabase && !canWrite) {
      try { localStorage.removeItem('touch_active_story_id'); } catch (_) {}
      return;
    }
    // File-based stories: last active id in localStorage (validated against disk API).
    let fid = '';
    try {
      fid = String(localStorage.getItem('touch_active_story_id') || '').trim();
    } catch (_) {}
    window.__touchActiveBroadcastId = null;
    if (fid) {
      try {
        const br = await fetch('/api/story-bundles/' + encodeURIComponent(fid), {
          credentials: 'same-origin',
          cache: 'no-store'
        });
        if (br.ok) window.__touchActiveStoryId = fid;
        else {
          window.__touchActiveStoryId = null;
          try { localStorage.removeItem('touch_active_story_id'); } catch (_) {}
        }
      } catch (_) {
        window.__touchActiveStoryId = null;
      }
    } else {
      window.__touchActiveStoryId = null;
    }
  }

  /**
   * Home / deep links: ?storyId=… or ?activeStory=… selects the active story on load
   * (overrides touch_active_story_id from localStorage). Validated via GET /api/story-bundles/:id.
   */
  async _applyActiveStoryFromUrlQuery() {
    try {
      const qs = new URLSearchParams(window.location.search || '');
      if (qs.get('present') === '1') {
        try {
          sessionStorage.setItem('touch_present_from_home', '1');
        } catch (_) {}
      }
      const raw = String(qs.get('storyId') || qs.get('activeStory') || '').trim();
      if (!raw) {
        try {
          const u = new URL(window.location.href);
          let changed = false;
          if (u.searchParams.has('present')) {
            u.searchParams.delete('present');
            changed = true;
          }
          if (u.searchParams.get('explore') === '1') {
            u.searchParams.delete('explore');
            changed = true;
          }
          if (changed) {
            window.history.replaceState({}, '', u.pathname + (u.search || '') + (u.hash || ''));
          }
        } catch (_) {}
        return;
      }
      const r = await fetch('/api/story-bundles/' + encodeURIComponent(raw), {
        credentials: 'same-origin',
        cache: 'no-store'
      });
      if (!r.ok) return;
      const useDb = !!window.__touchStoriesUseDatabase;
      if (useDb && window.touchBroadcastApi && typeof window.touchBroadcastApi.setActiveBroadcast === 'function') {
        try {
          await window.touchBroadcastApi.setActiveBroadcast(raw);
        } catch (_) {}
        window.__touchActiveBroadcastId = raw;
        window.__touchActiveStoryId = raw;
      } else {
        window.__touchActiveBroadcastId = null;
        window.__touchActiveStoryId = raw;
      }
      try {
        localStorage.setItem('touch_active_story_id', raw);
      } catch (_) {}
      try {
        this._touchStartupForceFirstScene = true;
      } catch (_) {}
      try {
        const u = new URL(window.location.href);
        u.searchParams.delete('storyId');
        u.searchParams.delete('activeStory');
        u.searchParams.delete('present');
        const next = u.pathname + (u.search || '') + (u.hash || '');
        window.history.replaceState({}, '', next);
      } catch (_) {}
      try {
        if (typeof this._refreshPresentationExitStoryLabel === 'function') {
          this._refreshPresentationExitStoryLabel();
        }
      } catch (_) {}
    } catch (_) {}
  }

  /**
   * True when basemap was entered for Ready to Present (?present=1 / Story Build flow).
   * Story name on the exit bar is shown only in this context — not when editing from Basemap with a
   * persisted last-selected story (touch_active_story_id).
   */
  _isPresentationFromHomeSession() {
    try {
      return (
        document.body.classList.contains('touch-presentation-from-home') ||
        sessionStorage.getItem('touch_present_from_home') === '1'
      );
    } catch (_) {
      return false;
    }
  }

  /**
   * Keep body.touch-presentation-from-home aligned with the present session so modular CSS and
   * TOUCH_syncModularScenesSlotDom (presentHome) agree with the Live exit bar.
   */
  _syncTouchPresentationFromHomeBodyClass() {
    try {
      if (this._plainMapExploreEntry) return;
      if (this._isPresentationFromHomeSession()) {
        document.body.classList.add('touch-presentation-from-home');
      }
    } catch (_) {}
  }

  /**
   * Live + power exit bar: only during Ready to Present (?present=1 / touch-presentation-from-home).
   * Hidden for normal basemap editing and for login/settings background (`?account_bg=1` iframe).
   */
  _initPresentationExitBar() {
    try {
      try {
        this._syncTouchPresentationFromHomeBodyClass();
      } catch (_) {}
      let accountBg = false;
      try {
        accountBg = new URLSearchParams(window.location.search || '').get('account_bg') === '1';
      } catch (_) {}
      const bar = document.getElementById('presentation-exit-bar');
      const btn = document.getElementById('presentation-exit-btn');
      if (!bar || !btn) return;
      const show = !accountBg && this._isPresentationFromHomeSession();
      bar.hidden = !show;
      try {
        if (typeof window.TOUCH_syncModularScenesSlotDom === 'function') {
          window.TOUCH_syncModularScenesSlotDom();
        }
      } catch (_) {}
      if (!show) return;
      if (!bar.dataset.touchPresentationExitWired) {
        bar.dataset.touchPresentationExitWired = '1';
        btn.addEventListener('click', async () => {
          try {
            sessionStorage.removeItem('touch_present_from_home');
          } catch (_) {}
          try {
            document.body.classList.remove('touch-presentation-from-home');
          } catch (_) {}
          try {
            window.__touchActiveStoryId = null;
            window.__touchActiveBroadcastId = null;
            localStorage.removeItem('touch_active_story_id');
          } catch (_) {}
          try {
            if (
              window.__touchStoriesUseDatabase &&
              window.touchBroadcastApi &&
              typeof window.touchBroadcastApi.setActiveBroadcast === 'function'
            ) {
              await window.touchBroadcastApi.setActiveBroadcast(null);
            }
          } catch (_) {}
          window.location.href = '/pages/home.html';
        });
      }
      this._refreshPresentationExitStoryLabel();
      setTimeout(() => { try { this._refreshPresentationExitStoryLabel(); } catch (_) {} }, 600);
      setTimeout(() => { try { this._refreshPresentationExitStoryLabel(); } catch (_) {} }, 2200);
    } catch (_) {}
  }

  /**
   * Explore-only map (Home → Open map): show bottom-left “Back to home” — not the Live + power present bar.
   */
  _initMapExploreHomeBar() {
    try {
      let accountBg = false;
      try {
        accountBg = new URLSearchParams(window.location.search || '').get('account_bg') === '1';
      } catch (_) {}
      const bar = document.getElementById('map-explore-home-bar');
      if (!bar) return;
      const show =
        !accountBg &&
        (document.documentElement.classList.contains('touch-map-explore-only') || !!this._plainMapExploreEntry);
      bar.hidden = !show;
    } catch (_) {}
  }

  /** Show story name above exit bar only during Ready-to-Present session; requires active story id. */
  async _refreshPresentationExitStoryLabel() {
    try {
      const wrap = document.getElementById('presentation-exit-story-wrap');
      const el = document.getElementById('presentation-exit-story-label');
      if (!wrap || !el) return;
      if (!this._isPresentationFromHomeSession()) {
        wrap.hidden = true;
        el.textContent = '';
        return;
      }
      const sid = String(
        window.__touchActiveBroadcastId || window.__touchActiveStoryId || ''
      ).trim();
      if (!sid) {
        wrap.hidden = true;
        el.textContent = '';
        return;
      }
      const r = await fetch('/api/story-bundles/' + encodeURIComponent(sid), {
        credentials: 'same-origin',
        cache: 'no-store'
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        wrap.hidden = true;
        el.textContent = '';
        return;
      }
      const name = String(j.name || j.title || j.label || '').trim();
      el.textContent = name || sid;
      wrap.hidden = false;
    } catch (_) {
      try {
        if (!this._isPresentationFromHomeSession()) {
          const wrap = document.getElementById('presentation-exit-story-wrap');
          const el = document.getElementById('presentation-exit-story-label');
          if (wrap) wrap.hidden = true;
          if (el) el.textContent = '';
          return;
        }
        const wrap = document.getElementById('presentation-exit-story-wrap');
        const el = document.getElementById('presentation-exit-story-label');
        const sid = String(window.__touchActiveBroadcastId || window.__touchActiveStoryId || '').trim();
        if (wrap && el && sid) {
          el.textContent = sid;
          wrap.hidden = false;
        }
      } catch (__) {}
    }
  }

  _installPersistActiveStoryOnLeave() {
    if (this._touchPersistActiveStoryOnLeaveInstalled) return;
    this._touchPersistActiveStoryOnLeaveInstalled = true;
    const persist = () => {
      try {
        if (window.__touchStoriesUseDatabase) {
          const id = String(window.__touchActiveBroadcastId || '').trim();
          if (id) {
            fetch('/api/broadcasts/active', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'same-origin',
              body: JSON.stringify({ broadcastId: id }),
              keepalive: true
            });
          }
        } else {
          const fid = String(window.__touchActiveStoryId || '').trim();
          if (fid) try { localStorage.setItem('touch_active_story_id', fid); } catch (_) {}
        }
      } catch (_) {}
    };
    window.addEventListener('pagehide', persist);
  }

  async _syncAuthWriteGateToStoryManager() {
    const sm = window.storyManager;
    if (!sm || typeof sm.setCanWritePresets !== 'function') return;
    const logoutBtn = document.getElementById('pm-logout-btn');
    const sceneAuthWrap = document.getElementById('scene-panel-auth-actions');
    const sceneLoginLink = document.getElementById('scene-login-link');
    const sceneLogoutBtn = document.getElementById('scene-logout-btn');
    const sceneUserChip = document.getElementById('scene-user-chip');
    try {
      const r = await fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      // File-based mode allows preset writes without auth.
      if (j && j.storiesUseDatabase) {
        document.body.classList.add('touch-db-stories');
        window.__touchStoriesUseDatabase = true;
        window.__touchAuthenticated = !!j.authenticated;
        try {
          if (window.TOUCH_CONFIG && window.TOUCH_CONFIG.stories) window.TOUCH_CONFIG.stories.postgresMode = true;
        } catch (_) {}
        const canWrite = !!j.authenticated;
        sm.setCanWritePresets(canWrite);
        await this._hydratePersistedActiveStory({ storiesUseDatabase: true, canWrite });
        await this._applyActiveStoryFromUrlQuery();
        try {
          if (typeof sm.loadSlots === 'function') await sm.loadSlots();
          if (typeof sm.loadHomeDefault === 'function') await sm.loadHomeDefault();
        } catch (_) {}
        try {
          if (typeof this._renderLocationSlotButtons === 'function') this._renderLocationSlotButtons();
        } catch (_) {}
        try {
          if (window.sceneManagerUi && typeof window.sceneManagerUi.init === 'function') window.sceneManagerUi.init();
          if (window.sceneManagerUi && typeof window.sceneManagerUi.refresh === 'function') await window.sceneManagerUi.refresh();
        } catch (_) {}
        try {
          if (window.storyBundleManager && typeof window.storyBundleManager.refreshList === 'function') {
            await window.storyBundleManager.refreshList();
          }
        } catch (_) {}
        this._syncScenePanelCopyForStorageMode(true);
        if (logoutBtn) logoutBtn.style.display = (canWrite && !!j.user) ? 'block' : 'none';
        if (sceneAuthWrap) sceneAuthWrap.hidden = false;
        if (sceneLoginLink) sceneLoginLink.style.display = canWrite ? 'none' : 'inline-flex';
        if (sceneLogoutBtn) sceneLogoutBtn.style.display = canWrite ? 'inline-flex' : 'none';
        if (sceneUserChip) {
          if (canWrite && j.user) {
            const raw = String(j.user.displayName || j.user.email || '').trim();
            sceneUserChip.textContent = raw ? this._t('signedInAs', { name: raw }) : this._t('signedIn');
            sceneUserChip.hidden = false;
          } else {
            sceneUserChip.hidden = true;
            sceneUserChip.textContent = '';
          }
        }
        if (canWrite && j.user && j.user.maxScenesPerStory != null) {
          window.__touchUserMaxScenesPerStory = Math.max(2, Math.min(12, Number(j.user.maxScenesPerStory)));
          try {
            localStorage.setItem('touch_max_scenes_per_story', String(window.__touchUserMaxScenesPerStory));
          } catch (_) {}
        } else {
          try { delete window.__touchUserMaxScenesPerStory; } catch (_) {}
        }
        try { window.__touchFileAuthMode = false; } catch (_) {}
      } else if (j && j.fileAuthMode && j.authAvailable) {
        document.body.classList.add('touch-db-stories');
        window.__touchStoriesUseDatabase = false;
        try { window.__touchFileAuthMode = true; } catch (_) {}
        window.__touchAuthenticated = !!j.authenticated;
        try {
          if (window.TOUCH_CONFIG && window.TOUCH_CONFIG.stories) window.TOUCH_CONFIG.stories.postgresMode = false;
        } catch (_) {}
        try { delete window.__touchUserMaxScenesPerStory; } catch (_) {}
        const canWrite = !!j.authenticated;
        sm.setCanWritePresets(canWrite);
        await this._hydratePersistedActiveStory({ storiesUseDatabase: false, canWrite });
        await this._applyActiveStoryFromUrlQuery();
        try {
          if (typeof sm.loadSlots === 'function') await sm.loadSlots();
          if (typeof sm.loadHomeDefault === 'function') await sm.loadHomeDefault();
        } catch (_) {}
        try {
          if (typeof this._renderLocationSlotButtons === 'function') this._renderLocationSlotButtons();
        } catch (_) {}
        try {
          if (window.sceneManagerUi && typeof window.sceneManagerUi.init === 'function') window.sceneManagerUi.init();
          if (window.sceneManagerUi && typeof window.sceneManagerUi.refresh === 'function') await window.sceneManagerUi.refresh();
        } catch (_) {}
        try {
          if (window.storyBundleManager && typeof window.storyBundleManager.refreshList === 'function') {
            await window.storyBundleManager.refreshList();
          }
        } catch (_) {}
        this._syncScenePanelCopyForStorageMode(true);
        if (logoutBtn) logoutBtn.style.display = (canWrite && !!j.user) ? 'block' : 'none';
        if (sceneAuthWrap) sceneAuthWrap.hidden = false;
        if (sceneLoginLink) sceneLoginLink.style.display = canWrite ? 'none' : 'inline-flex';
        if (sceneLogoutBtn) sceneLogoutBtn.style.display = canWrite ? 'inline-flex' : 'none';
        if (sceneUserChip) {
          if (canWrite && j.user) {
            const raw = String(j.user.displayName || j.user.email || '').trim();
            sceneUserChip.textContent = raw ? this._t('signedInAs', { name: raw }) : this._t('signedIn');
            sceneUserChip.hidden = false;
          } else {
            sceneUserChip.hidden = true;
            sceneUserChip.textContent = '';
          }
        }
      } else {
        document.body.classList.remove('touch-db-stories');
        window.__touchStoriesUseDatabase = false;
        window.__touchAuthenticated = false;
        try { window.__touchFileAuthMode = false; } catch (_) {}
        try { delete window.__touchUserMaxScenesPerStory; } catch (_) {}
        await this._hydratePersistedActiveStory({ storiesUseDatabase: false, canWrite: true });
        await this._applyActiveStoryFromUrlQuery();
        try {
          if (window.TOUCH_CONFIG && window.TOUCH_CONFIG.stories) window.TOUCH_CONFIG.stories.postgresMode = false;
        } catch (_) {}
        this._syncScenePanelCopyForStorageMode(false);
        sm.setCanWritePresets(true);
        try {
          if (typeof sm.loadSlots === 'function') await sm.loadSlots();
          if (typeof sm.loadHomeDefault === 'function') await sm.loadHomeDefault();
        } catch (_) {}
        try {
          if (typeof this._renderLocationSlotButtons === 'function') this._renderLocationSlotButtons();
        } catch (_) {}
        try {
          if (window.sceneManagerUi && typeof window.sceneManagerUi.init === 'function') window.sceneManagerUi.init();
          if (window.sceneManagerUi && typeof window.sceneManagerUi.refresh === 'function') await window.sceneManagerUi.refresh();
        } catch (_) {}
        try {
          if (window.storyBundleManager && typeof window.storyBundleManager.refreshList === 'function') {
            await window.storyBundleManager.refreshList();
          }
        } catch (_) {}
        if (logoutBtn) logoutBtn.style.display = 'none';
        if (sceneAuthWrap) sceneAuthWrap.hidden = true;
        if (sceneUserChip) {
          sceneUserChip.hidden = true;
          sceneUserChip.textContent = '';
        }
      }
      try {
        if (typeof this._reloadBasemapTemplatesFromServerOrLocal === 'function') {
          await this._reloadBasemapTemplatesFromServerOrLocal();
        }
      } catch (_) {}
    } catch (_) {
      document.body.classList.remove('touch-db-stories');
      window.__touchStoriesUseDatabase = false;
      window.__touchAuthenticated = false;
      try { window.__touchFileAuthMode = false; } catch (_) {}
      try { delete window.__touchUserMaxScenesPerStory; } catch (_) {}
      window.__touchActiveBroadcastId = null;
      window.__touchActiveStoryId = null;
      this._syncScenePanelCopyForStorageMode(false);
      // On any error, keep writes enabled to avoid locking out users.
      sm.setCanWritePresets(true);
      if (logoutBtn) logoutBtn.style.display = 'none';
      if (sceneAuthWrap) sceneAuthWrap.hidden = true;
      if (sceneUserChip) {
        sceneUserChip.hidden = true;
        sceneUserChip.textContent = '';
      }
      try {
        await this._applyActiveStoryFromUrlQuery();
      } catch (_) {}
      try {
        if (typeof this._reloadBasemapTemplatesFromServerOrLocal === 'function') {
          await this._reloadBasemapTemplatesFromServerOrLocal();
        }
      } catch (_) {}
    }
  }

  async initializeModulesAsync() {
    // Initialize core modules with frame breaks to prevent blocking
    this._maybeDailyMapboxBasemapRefresh();
    await this.nextFrame();
    // Preload Mapbox token before map init so first paint can start on vector
    // basemap directly (avoids raster->vector startup flash).
    try {
      const chCfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.countryHighlights;
      if (chCfg && !chCfg.mapboxToken) {
        const tokResp = await fetch('/api/mapbox-token', { cache: 'no-store' });
        if (tokResp.ok) {
          const tokData = await tokResp.json();
          if (tokData && tokData.token) chCfg.mapboxToken = tokData.token;
        }
      }
    } catch (_) {}
    this.mapCore = new MapCore();
    window.mapCore = this.mapCore;   // expose for cross-module access
    // countryHighlight.initialize() runs inside MapCore() before window.mapCore is set,
    // so switchBasemap there is a no-op — call it here after window.mapCore is ready.
    const startupBase = this._getPersistedDefaultBasemapType();
    if (window.countryHighlight) window.countryHighlight.switchBasemap(startupBase, undefined, { skipViewTransition: true });

    // Load global custom label style first, then labels (Start tab) so they show on map before panel is opened
    try {
      const styleRaw = localStorage.getItem('touch_custom_map_label_style');
      if (styleRaw && this.mapCore.setCustomLabelStyle) {
        const style = JSON.parse(styleRaw);
        if (style && typeof style === 'object') this.mapCore.setCustomLabelStyle(style);
      }
      const raw = localStorage.getItem('touch_custom_map_labels');
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr) && arr.length && this.mapCore.setCustomLabels) {
          this.mapCore.setCustomLabels(arr);
        }
      }
    } catch (_) {}

    window.__touchPresetsStartEmpty = true;
    // Initialize StoryManager — gives countryHighlight the story preset panel data
    if (window.storyManager && window.countryHighlight && this.mapCore) {
      // Set auth gating early so preset mutation buttons start disabled.
      // (Even if StoryManager init triggers a read that 401s, writes are blocked.)
      try { await this._syncAuthWriteGateToStoryManager(); } catch (_) {}
      try {
        await window.storyManager.initialize(
          this.mapCore.map,
          window.countryHighlight,
          {
            onChange: () => {
              try {
                this._syncActiveSceneSelectorsFromMapState();
                this._refreshSlotIndicators();
                this._notifySceneContextChanged();
              } catch (_) {}
            },
            onDraftChange: () => {
              if (typeof this._pmRenderDraftMarkers === 'function') this._pmRenderDraftMarkers();
              if (this._isSceneEditModeActive()) this._markSceneDirty(true);
            }
          }
        );
      } catch (e) {
        console.warn('[App] StoryManager initialize failed:', e);
      }

      // GeoJSON may have already loaded and _populateStories() returned early
      // because window.storyManager wasn't set yet — trigger it now.
      if (window.countryHighlight && window.countryHighlight._populateStories) {
        window.countryHighlight._populateStories();
      }
      this._refreshSlotIndicators();
      try {
        if (window.storyBundleManager && typeof window.storyBundleManager.applyActiveStoryBasemapFromBundle === 'function') {
          await window.storyBundleManager.applyActiveStoryBasemapFromBundle(this);
        }
      } catch (_) {}
    } else {
      try {
        await this._applyActiveStoryFromUrlQuery();
      } catch (_) {}
      try {
        if (window.storyBundleManager && typeof window.storyBundleManager.applyActiveStoryBasemapFromBundle === 'function') {
          await window.storyBundleManager.applyActiveStoryBasemapFromBundle(this);
        }
      } catch (_) {}
    }
    
    await this.nextFrame();
    this.telestrationTools = new TelestrationTools(this.mapCore);
    
    await this.nextFrame();
    this.markerSystem = new MarkerSystem(this.mapCore);
    
    await this.nextFrame();
    this.locationSystem = new LocationSystem(this.mapCore);
    
    await this.nextFrame();
    this.animationSystem = new AnimationSystem(this.mapCore);
    
    await this.nextFrame();
    this.unifiedToolManager = new UnifiedToolManager(this.mapCore, this.telestrationTools, this.markerSystem);
    
    await this.nextFrame();
    this.buttonManager = new ButtonManager();
    
    await this.nextFrame();
    // Initialize simple media overlay
    if (window.SimpleMediaOverlay) {
      window.simpleMediaOverlay = new SimpleMediaOverlay();
      this.mediaOverlay = window.simpleMediaOverlay;
    }
    
    await this.nextFrame();
    // Set navigate tool as default
    if (this.telestrationTools) {
      this.telestrationTools.setTool('navigate');
    }
    
    await this.nextFrame();
    // Initialize debug panel
    if (window.DebugPanel) {
      this.debugPanel = new DebugPanel(this);
      window.debugPanel = this.debugPanel;
      window.logger && window.logger.log('🔧 Debug panel initialized - click debug button in bottom-left corner', 'system');
    }
    
    // Make this app instance globally available
    window.app = this;

    // POI panel is handled entirely by initializePoiBtn() in setupGlobalEvents()
  }

  nextFrame() {
    return new Promise(resolve => requestAnimationFrame(resolve));
  }

  /**
   * Single source of truth for which base layer to use on cold start / reset.
   * Prefer touch_basemap_settings (Scene panel / label panel) so satellite + greyscale
   * stay in sync with what was saved; then touch_default_basemap; then config.
   */
  _getPersistedDefaultBasemapType() {
    return typeof window.TOUCH_getPersistedDefaultBasemapType === 'function'
      ? window.TOUCH_getPersistedDefaultBasemapType()
      : ((window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.defaultBasemap) || 'basemap');
  }

  /** Sets CSS --scene-panel-width-max from TOUCH_CONFIG.map.scenePanelWidthPx (fallback :root --scene-panel-width-max in main.css). */
  _applyScenePanelWidthFromConfig() {
    try {
      const px = window.TOUCH_CONFIG?.map?.scenePanelWidthPx;
      if (Number.isFinite(px) && px >= 260 && px <= 720) {
        document.documentElement.style.setProperty('--scene-panel-width-max', px + 'px');
      }
    } catch (_) {}
  }

  /** After Scene panel open/close or viewport change: Leaflet must remeasure #map. */
  _syncMapLayoutForScenePanel() {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        try {
          const m = this.mapCore && this.mapCore.getMap && this.mapCore.getMap();
          if (m && typeof m.invalidateSize === 'function') m.invalidateSize({ animate: false });
        } catch (_) {}
        if (typeof this.updateZoomControlsPosition === 'function') this.updateZoomControlsPosition();
        // Scene edit: toolbar may mount after first init or sit above a wide panel — re-wire zoom delegates.
        if (typeof this._setupMapToolbarZoomSlots === 'function') this._setupMapToolbarZoomSlots();
      });
    });
  }

  /**
   * Story workspace URLs (?layout=scene-edit, ?scene=1, ?panel=scene) dock the Scene panel on the LEFT
   * (scene-edit-layout.css). Closing the panel removes touch-layout-scene-edit for presentation-style map;
   * re-opening must restore the class from the URL so the panel docks left again (e.g. Debug "Open Scene Panel").
   */
  _ensureStoryWorkspaceLayoutClassFromUrl() {
    try {
      const qs = new URLSearchParams(window.location.search || '');
      const inStoryWorkspace =
        qs.get('layout') === 'scene-edit' ||
        qs.get('scene') === '1' ||
        String(qs.get('panel') || '').toLowerCase() === 'scene';
      if (inStoryWorkspace) {
        document.documentElement.classList.add('touch-layout-scene-edit');
      }
    } catch (_) {}
  }

  /**
   * After map style loads, re-apply touch_basemap_settings so satellite greyscale
   * (CSS + mapCore.setNewsStyle) is not lost to early init / deferred sync timing.
   */
  _schedulePersistedBasemapStyleReapply() {
    let done = false;
    const run = () => {
      if (done) return;
      done = true;
      if (typeof this._applyBasemapStyleFromStorage === 'function') {
        try {
          this._applyBasemapStyleFromStorage();
        } catch (_) {}
      }
      // Release startup label-pane lock after all startup state is applied.
      requestAnimationFrame(() => this._setLabelPanesStartupLocked(false));
    };
    const mc = this.mapCore;
    const gl = mc && mc._glLayer;
    const glMap = gl && typeof gl.getMapboxMap === 'function' ? gl.getMapboxMap() : null;
    if (glMap && typeof glMap.once === 'function') {
      try {
        if (typeof glMap.isStyleLoaded === 'function' && glMap.isStyleLoaded()) {
          requestAnimationFrame(run);
        } else {
          glMap.once('load', run);
        }
      } catch (_) {
        setTimeout(run, 400);
      }
    } else {
      setTimeout(run, 400);
    }
    // Backup if 'load' already fired before we subscribed, or slow network
    setTimeout(run, 1500);
  }

  /**
   * Mark scene preset as having unsaved changes (prompt on Scene panel close, etc.).
   * @param {boolean} [force] - When true, mark dirty even on the Basemap tab. Use for markers, fills,
   *   map view, and anything that is part of the saved preset. Omit for Basemap-tab-only chrome
   *   (greyscale, brightness) that autosaves globally and historically did not set preset dirty.
   */
  _markSceneDirty(force) {
    if (this._sceneDirtyMute > 0) return;
    if (Date.now() < (this._sceneDirtySuppressUntil || 0)) return;
    if (!force && this._scenePanelActiveTab === 'basemap') return;
    this._sceneDirty = true;
    if (typeof this._updateSceneActivePresetStatus === 'function') this._updateSceneActivePresetStatus();
    if (typeof this._updateSceneMakerSaveBar === 'function') this._updateSceneMakerSaveBar();
  }

  _clearSceneDirty() {
    this._sceneDirty = false;
    if (typeof this._updateSceneActivePresetStatus === 'function') this._updateSceneActivePresetStatus();
    if (typeof this._updateSceneMakerSaveBar === 'function') this._updateSceneMakerSaveBar();
  }

  _withSceneDirtyMuted(fn, tailSuppressMs) {
    this._sceneDirtyMute++;
    const tailMs = Math.max(0, parseInt(tailSuppressMs, 10) || 0);
    const applyTail = () => {
      if (tailMs <= 0) return;
      this._sceneDirtySuppressUntil = Math.max(this._sceneDirtySuppressUntil || 0, Date.now() + tailMs);
    };
    let out;
    try {
      out = fn();
    } catch (e) {
      this._sceneDirtyMute = Math.max(0, this._sceneDirtyMute - 1);
      applyTail();
      throw e;
    }
    if (out && typeof out.then === 'function') {
      return out.finally(() => {
        this._sceneDirtyMute = Math.max(0, this._sceneDirtyMute - 1);
        applyTail();
      });
    }
    this._sceneDirtyMute = Math.max(0, this._sceneDirtyMute - 1);
    applyTail();
    return out;
  }

  _isSceneEditModeActive() {
    const panel = document.getElementById('scene-panel');
    return !!(panel && panel.classList.contains('scene-panel--edit-mode'));
  }

  _isSceneUnsavedDirty() {
    return !!this._sceneDirty;
  }

  /** No stories in library → nothing to save into (sandbox / practice); skip unsaved prompts on close. */
  _hasAnyStoriesInLibrary() {
    const sm = window.storyManager;
    if (!sm || typeof sm.getList !== 'function') return false;
    const list = sm.getList();
    return Array.isArray(list) && list.length > 0;
  }

  _resolveActiveSceneLabel(fallback = 'Scene') {
    const ctx = window.__touchStorySceneEdit;
    if (ctx && ctx.sceneName && String(ctx.sceneName).trim()) return String(ctx.sceneName).trim();
    const sceneSel = document.getElementById('scene-scene-select');
    const opt = sceneSel && sceneSel.selectedOptions && sceneSel.selectedOptions[0];
    if (opt && String(opt.textContent || '').trim()) return String(opt.textContent || '').trim();
    const sm = window.storyManager;
    const activeId = sm && typeof sm.getActiveId === 'function' ? sm.getActiveId() : null;
    if (activeId != null && String(activeId).trim()) return String(activeId).trim();
    return String(fallback || 'Scene');
  }

  _updateStorySceneActiveIndicator() {
    const chip = document.getElementById('scene-panel-preset-chip');
    if (!chip) return;
    const draft = window.__touchDeletedSceneDraft;
    const ctx = window.__touchStorySceneEdit || {};
    const storySel = document.getElementById('scene-story-select');
    const sceneSel = document.getElementById('scene-scene-select');
    if (draft && String(draft.storyId || '').trim()) {
      const sid = String(storySel && storySel.value ? storySel.value : draft.storyId || '').trim();
      if (sid === String(draft.storyId || '').trim()) {
        const storyOpt = storySel && storySel.selectedOptions && storySel.selectedOptions[0];
        const storyName = String(
          (storyOpt && String(storyOpt.textContent || '').trim()) ||
            (ctx.storyName && String(ctx.storyName).trim()) ||
            sid
        );
        chip.textContent = 'Active: ' + storyName + ' / Draft (scene removed)';
        chip.hidden = false;
        this._refreshStorySceneActiveIndicatorFromSource().catch(() => {});
        return;
      }
    }
    const storyOpt = storySel && storySel.selectedOptions && storySel.selectedOptions[0];
    const sceneOpt = sceneSel && sceneSel.selectedOptions && sceneSel.selectedOptions[0];
    const storyName = String(
      (storyOpt && String(storyOpt.textContent || '').trim()) ||
      (ctx.storyName && String(ctx.storyName).trim()) ||
      (ctx.storyId && String(ctx.storyId).trim()) ||
      ''
    );
    const sceneName = String(
      (sceneOpt && String(sceneOpt.textContent || '').trim()) ||
      (ctx.sceneName && String(ctx.sceneName).trim()) ||
      (ctx.sceneId && String(ctx.sceneId).trim()) ||
      ''
    );
    if (!storyName || !sceneName) {
      chip.textContent = '';
      chip.hidden = true;
      this._refreshStorySceneActiveIndicatorFromSource().catch(() => {});
      return;
    }
    chip.textContent = 'Active: ' + storyName + ' / ' + sceneName;
    chip.hidden = false;
    this._refreshStorySceneActiveIndicatorFromSource().catch(() => {});
  }

  async _refreshStorySceneActiveIndicatorFromSource() {
    const chip = document.getElementById('scene-panel-preset-chip');
    if (!chip) return;
    const ctx = window.__touchStorySceneEdit || {};
    const sm = window.storyManager;
    const storySel = document.getElementById('scene-story-select');
    const sceneSel = document.getElementById('scene-scene-select');
    const sid = String(
      (storySel && String(storySel.value || '').trim()) ||
      (ctx.storyId && String(ctx.storyId).trim()) ||
      (window.__touchActiveBroadcastId && String(window.__touchActiveBroadcastId).trim()) ||
      (window.__touchActiveStoryId && String(window.__touchActiveStoryId).trim()) ||
      ''
    );
    const scid = String(
      (sceneSel && String(sceneSel.value || '').trim()) ||
      (ctx.sceneId && String(ctx.sceneId).trim()) ||
      (sm && typeof sm.getActiveId === 'function' ? String(sm.getActiveId() || '').trim() : '') ||
      ''
    );
    const draftInd = window.__touchDeletedSceneDraft;
    if (
      sid &&
      draftInd &&
      String(draftInd.storyId || '').trim() === String(sid).trim() &&
      !String(scid || '').trim()
    ) {
      const reqIdDraft = (this._storySceneIndicatorReqId || 0) + 1;
      this._storySceneIndicatorReqId = reqIdDraft;
      let storyNameD = String(ctx.storyName || sid).trim();
      try {
        if (window.__touchStoriesUseDatabase && window.touchBroadcastApi && typeof window.touchBroadcastApi.getBroadcast === 'function') {
          const br = await window.touchBroadcastApi.getBroadcast(sid);
          if (br && br.ok && br.data && br.data.name != null) storyNameD = String(br.data.name).trim();
        } else {
          const br = await fetch('/api/story-bundles/' + encodeURIComponent(sid), {
            credentials: 'same-origin',
            cache: 'no-store'
          });
          const bj = await br.json().catch(() => null);
          if (br.ok && bj && bj.name != null) storyNameD = String(bj.name).trim();
        }
      } catch (_) {}
      if (this._storySceneIndicatorReqId !== reqIdDraft) return;
      chip.textContent = 'Active: ' + (storyNameD || sid) + ' / Draft (scene removed)';
      chip.hidden = false;
      return;
    }
    if (!sid || !scid) {
      chip.textContent = '';
      chip.hidden = true;
      return;
    }

    const reqId = (this._storySceneIndicatorReqId || 0) + 1;
    this._storySceneIndicatorReqId = reqId;

    let storyName = String(ctx.storyName || '').trim();
    let sceneName = String(ctx.sceneName || '').trim();
    const needsStoryLookup = !storyName || storyName === sid;
    const needsSceneLookup = !sceneName || sceneName === scid;

    try {
      if (window.__touchStoriesUseDatabase && window.touchBroadcastApi) {
        if (needsStoryLookup && typeof window.touchBroadcastApi.getBroadcast === 'function') {
          const br = await window.touchBroadcastApi.getBroadcast(sid);
          if (br && br.ok && br.data && br.data.name != null) storyName = String(br.data.name).trim();
        }
        if (needsSceneLookup && typeof window.touchBroadcastApi.getScene === 'function') {
          const sr = await window.touchBroadcastApi.getScene(sid, scid);
          if (sr && sr.ok && sr.data && sr.data.name != null) sceneName = String(sr.data.name).trim();
        }
      } else {
        if (needsStoryLookup) {
          const br = await fetch('/api/story-bundles/' + encodeURIComponent(sid), { credentials: 'same-origin', cache: 'no-store' });
          const bj = await br.json().catch(() => null);
          if (br.ok && bj && bj.name != null) storyName = String(bj.name).trim();
        }
        if (needsSceneLookup) {
          const sr = await fetch(
            '/api/story-bundles/' + encodeURIComponent(sid) + '/scenes/' + encodeURIComponent(scid),
            { credentials: 'same-origin', cache: 'no-store' }
          );
          const sj = await sr.json().catch(() => null);
          if (sr.ok && sj && sj.name != null) sceneName = String(sj.name).trim();
        }
      }
    } catch (_) {}

    if (this._storySceneIndicatorReqId !== reqId) return;

    storyName = storyName || sid;
    sceneName = sceneName || scid;
    chip.textContent = 'Active: ' + storyName + ' / ' + sceneName;
    chip.hidden = false;
  }

  async _syncSceneMakerSelectorsToContext(storyId, sceneId, sceneNameFallback) {
    const storySel = document.getElementById('scene-story-select');
    const sceneSel = document.getElementById('scene-scene-select');
    if (!storySel || !sceneSel) return;
    const sidStr = String(storyId || '').trim();
    const scidStr = String(sceneId || '').trim();
    if (!sidStr || !scidStr) return;

    let storyOpt = Array.from(storySel.options || []).find((o) => String(o.value || '') === sidStr);
    if (!storyOpt) {
      storyOpt = document.createElement('option');
      storyOpt.value = sidStr;
      storyOpt.textContent = sidStr;
      storySel.appendChild(storyOpt);
    }
    storySel.value = sidStr;

    let sceneRows = [];
    try {
      if (window.__touchStoriesUseDatabase && window.touchBroadcastApi) {
        const sr = await window.touchBroadcastApi.listScenes(sidStr);
        if (sr && sr.ok && Array.isArray(sr.data)) {
          sceneRows = sr.data.map((s) => ({
            id: String(s && s.id != null ? s.id : ''),
            name: String(s && s.name != null ? s.name : (s && s.id != null ? s.id : 'Scene'))
          }));
        }
      } else {
        const rr = await fetch('/api/story-bundles/' + encodeURIComponent(sidStr) + '/scenes', {
          credentials: 'same-origin',
          cache: 'no-store'
        });
        const jj = await rr.json().catch(() => []);
        if (rr.ok && Array.isArray(jj)) {
          sceneRows = jj.map((s) => ({
            id: String(s && s.id != null ? s.id : ''),
            name: String(s && s.name != null ? s.name : (s && s.id != null ? s.id : 'Scene'))
          }));
        }
      }
    } catch (_) {}

    if (sceneRows.length) {
      sceneSel.innerHTML = sceneRows
        .map((s) => '<option value="' + String(s.id) + '">' + String(s.name) + '</option>')
        .join('');
    }
    let sceneOpt = Array.from(sceneSel.options || []).find((o) => String(o.value || '') === scidStr);
    if (!sceneOpt) {
      sceneOpt = document.createElement('option');
      sceneOpt.value = scidStr;
      sceneOpt.textContent = String(sceneNameFallback || scidStr);
      sceneSel.appendChild(sceneOpt);
    }
    sceneSel.value = scidStr;
  }

  _notifySceneContextChanged() {
    this._syncActiveSceneSelectorsFromMapState();
    this._updateStorySceneActiveIndicator();
    if (typeof this._renderToolbarActiveStoryScenes === 'function') {
      this._renderToolbarActiveStoryScenes().catch(() => {});
    }
    if (this._storyContextRefreshTimer) clearTimeout(this._storyContextRefreshTimer);
    this._storyContextRefreshTimer = setTimeout(() => {
      try {
        if (window.storyBundleManager && typeof window.storyBundleManager.refreshList === 'function') {
          window.storyBundleManager.refreshList();
        }
      } catch (_) {}
    }, 0);
  }

  _syncActiveSceneSelectorsFromMapState() {
    const sm = window.storyManager;
    if (!sm || typeof sm.getActiveId !== 'function') return;
    const activeSceneId = String(sm.getActiveId() || '').trim();
    if (!activeSceneId) return;
    const sceneSel = document.getElementById('scene-scene-select');
    if (!sceneSel) return;
    const hasActiveSceneOpt = Array.from(sceneSel.options || []).some((o) => String(o.value || '') === activeSceneId);
    if (!hasActiveSceneOpt) return;
    if (String(sceneSel.value || '') !== activeSceneId) sceneSel.value = activeSceneId;
    const ctx = window.__touchStorySceneEdit || {};
    const sceneOpt = sceneSel.selectedOptions && sceneSel.selectedOptions[0];
    if (!ctx.sceneId || String(ctx.sceneId) !== activeSceneId) {
      window.__touchStorySceneEdit = Object.assign({}, ctx, {
        sceneId: activeSceneId,
        sceneName: sceneOpt ? String(sceneOpt.textContent || '').trim() : activeSceneId
      });
    }
  }

  _isStoryBasemapLockEnabled() {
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

  async _confirmDialog(message, title) {
    if (window.touchDialogs && typeof window.touchDialogs.confirm === 'function') {
      return !!(await window.touchDialogs.confirm(String(message || ''), title || 'Confirm'));
    }
    return window.confirm(String(message || ''));
  }

  async _promptDialog(message, defaultValue, title) {
    if (window.touchDialogs && typeof window.touchDialogs.prompt === 'function') {
      return window.touchDialogs.prompt(String(message || ''), String(defaultValue == null ? '' : defaultValue), title || 'Input');
    }
    return window.prompt(String(message || ''), String(defaultValue == null ? '' : defaultValue));
  }

  /**
   * Warn before switching map type (CUSTOM / SAT / etc.): cross-fade can look uneven;
   * mixed types across stories hurt seamless transitions.
   */
  async _confirmCrossFamilyBasemapSwitch(wantUiType) {
    const norm = {
      sat: 'satellite', satellite: 'satellite', mb_satellite: 'satellite',
      basemap: 'basemap', mb_basemap: 'basemap',
      dark: 'dark', mb_dark: 'dark',
      light: 'light', mb_light: 'light'
    };
    const want = norm[String(wantUiType || '').toLowerCase()] || 'basemap';
    const ch = window.countryHighlight;
    if (!ch) return true;
    const internal = typeof ch._currentBase === 'function' ? ch._currentBase() : ch._currentBase;
    const current = norm[String(internal || '').toLowerCase()] || 'basemap';
    if (current === want) return true;
    try {
      const isAr = !!(window.TOUCH_I18N && window.TOUCH_I18N.getLang && window.TOUCH_I18N.getLang() === 'ar');
      return await this._confirmDialog(
        isAr
          ? ('التبديل بين أنماط الخريطة يستخدم تلاشيا بين الطبقات وقد يبدو غير متساوٍ أحيانا.\n\n' +
             'خلط أنواع خرائط مختلفة بين القصص أو الإعدادات المحفوظة قد يجعل الانتقال بين المشاهد أقل سلاسة.\n\n' +
             'ملاحظة: لأفضل مظهر بصري، اجعل كل القصص التي تتنقل بينها على نفس نوع الخريطة (مثلا كلها قمر صناعي أو كلها مخصصة).\n\n' +
             'هل تتابع هذا التغيير؟')
          : ('Switching map type uses a cross-fade between layers and can look uneven.\n\n' +
             'Mixing different map types across saved stories or presets can also make scene switches feel less seamless.\n\n' +
             'Note: for the best visuals, use the same map type for all stories you switch between often ' +
             '(for example all Satellite or all Custom).\n\n' +
             'Continue with this map style change?')
      );
    } catch (_) {
      return true;
    }
  }

  /**
   * Preset to overwrite when user chooses "Save" (not "Save as…").
   * Uses StoryManager.getActiveId() — same story shown on the map — regardless of
   * hidden START FROM radios (e.g. preset loaded from FILLS library / slot without syncing meta).
   */
  _resolvePresetSaveTarget() {
    const sm = window.storyManager;
    if (!sm || typeof sm.getActiveId !== 'function') return null;
    const id = sm.getActiveId();
    if (!id) return null;
    const meta = typeof this._pmGetEditingMeta === 'function' ? this._pmGetEditingMeta() : null;
    if (meta && meta.id === id) return { id, name: (meta.name && String(meta.name).trim()) ? meta.name : id };
    const list = sm.getList && sm.getList();
    const found = Array.isArray(list) ? list.find(m => m.id === id) : null;
    return { id, name: (found && found.name) || id };
  }

  /** Ensures preset list is loaded so save uses the correct display name (matches toolbar / JSON). */
  async _resolvePresetSaveTargetAsync() {
    const sm = window.storyManager;
    if (!sm || typeof sm.getActiveId !== 'function') return null;
    const id = sm.getActiveId();
    if (!id) return null;
    const meta = typeof this._pmGetEditingMeta === 'function' ? this._pmGetEditingMeta() : null;
    if (meta && meta.id === id && meta.name && String(meta.name).trim()) {
      return { id, name: String(meta.name).trim() };
    }
    try {
      const list = sm.getList && sm.getList().length ? sm.getList() : await sm.loadList();
      const found = Array.isArray(list) ? list.find(m => m.id === id) : null;
      return { id, name: (found && found.name) || id };
    } catch (_) {
      return { id, name: id };
    }
  }

  /** Keep Scene Maker preset dropdown in sync with the story on the map (toolbar / library / home). */
  async _syncScenePresetPickerFromMap() {
    const sm = window.storyManager;
    const wrap = document.getElementById('scene-preset-pick-wrap');
    const sel = document.getElementById('scene-load-preset');
    const startNew = document.getElementById('scene-start-new');
    const startEdit = document.getElementById('scene-start-edit');
    if (!sel || !wrap || !sm || typeof sm.getActiveId !== 'function') return;
    const id = sm.getActiveId();
    if (id) {
      wrap.style.display = 'block';
      if (startEdit) startEdit.checked = true;
      if (startNew) startNew.checked = false;
      if (typeof this._pmPopulateScenePresetSelect === 'function') {
        await this._pmPopulateScenePresetSelect(sel);
      }
      const opt = Array.from(sel.options).find(o => o.value === id);
      if (opt) sel.value = id;
    } else {
      wrap.style.display = 'none';
      if (startNew) startNew.checked = true;
      if (startEdit) startEdit.checked = false;
      sel.value = '';
    }
  }

  /** Banner: which preset is on the map + edit / unsaved hints (all Scene Maker subtabs). */
  _updateSceneActivePresetStatus() {
    const box = document.getElementById('scene-active-preset-status');
    const line1 = document.getElementById('scene-active-preset-line1');
    const line2 = document.getElementById('scene-active-preset-line2');
    if (!box || !line1 || !line2) return;
    // Story/Scene dropdowns already show current context; hide this legacy status banner.
    box.style.display = 'none';
    line1.textContent = '';
    line2.textContent = '';
    return;
    const sm = window.storyManager;
    const id = sm && typeof sm.getActiveId === 'function' ? sm.getActiveId() : null;
    const homeId = sm && typeof sm.getHomeDefault === 'function' ? sm.getHomeDefault() : null;
    const editMeta = typeof this._pmGetEditingMeta === 'function' ? this._pmGetEditingMeta() : null;
    const dirty = typeof this._isSceneUnsavedDirty === 'function' && this._isSceneUnsavedDirty();
    line1.textContent = '';
    line2.textContent = '';
    if (!id) {
      box.style.display = 'block';
      line1.appendChild(document.createTextNode(this._t('noPresetOnMap')));
      line2.textContent = this._t('noPresetHelp');
      return;
    }
    const target = typeof this._resolvePresetSaveTarget === 'function' ? this._resolvePresetSaveTarget() : null;
    const displayName = (target && target.name) || id;
    const isHome = id === homeId;
    const isEditingTracked = !!(editMeta && editMeta.id === id);
    box.style.display = 'block';
    line1.appendChild(document.createTextNode(this._t('onMapPrefix')));
    const nameSpan = document.createElement('span');
    nameSpan.className = 'scene-active-preset-name';
    nameSpan.textContent = displayName;
    line1.appendChild(nameSpan);
    if (isHome) {
      const b = document.createElement('span');
      b.className = 'scene-active-preset-badge scene-active-preset-badge--home';
      b.textContent = this._t('home');
      line1.appendChild(b);
    }
    if (isEditingTracked) {
      const b = document.createElement('span');
      b.className = 'scene-active-preset-badge scene-active-preset-badge--editing';
      b.textContent = this._t('editing');
      line1.appendChild(b);
    }
    if (dirty) {
      const d = document.createElement('span');
      d.className = 'scene-active-preset-dirty';
      d.textContent = this._t('unsavedChanges');
      line1.appendChild(d);
    }
    line2.textContent = this._t('saveBehavior');

    const chip = document.getElementById('scene-panel-preset-chip');
    if (chip) {
      if (!id) {
        chip.textContent = '';
        chip.hidden = true;
      } else {
        chip.textContent = this._t('presetPrefix') + displayName;
        chip.hidden = false;
      }
    }
  }

  _setBroadcastMode(mode) {
    const offline = mode === 'offline';
    this._broadcastMode = offline ? 'offline' : 'onair';
    document.body.classList.toggle('mode-offline', offline);
    document.body.classList.toggle('mode-onair', !offline);
    document.body.setAttribute('data-broadcast-mode', this._broadcastMode);
    const badge = document.getElementById('broadcast-mode-badge');
    if (badge) {
      const i18n = window.TOUCH_I18N;
      const mapLang = (i18n && typeof i18n.getMapLang === 'function') ? i18n.getMapLang() : 'en';
      const useArabicBadge = mapLang === 'ar';
      badge.textContent = offline
        ? (useArabicBadge ? 'غير مباشر' : this._t('offline'))
        : (useArabicBadge ? 'مباشر' : this._t('onAir'));
      badge.classList.toggle('broadcast-mode-badge--offline', offline);
      badge.classList.toggle('broadcast-mode-badge--onair', !offline);
    }
    this._updateMapStyleNavLockState();
    // Disable marker/label movement when ON AIR; re-enable when OFFLINE (Scene panel).
    if (window.storyManager && typeof window.storyManager.setAppliedMarkersDraggable === 'function') {
      window.storyManager.setAppliedMarkersDraggable(!!offline);
    } else {
      if (window.countryHighlight && typeof window.countryHighlight.setFillOverlayLabelsDraggable === 'function') {
        window.countryHighlight.setFillOverlayLabelsDraggable(!!offline);
      }
      if (this.mapCore && typeof this.mapCore.setBasemapLabelsDraggable === 'function') {
        this.mapCore.setBasemapLabelsDraggable(!!offline);
      }
    }
    if (this.mapCore && typeof this.mapCore.setCustomLabelsDraggable === 'function') {
      this.mapCore.setCustomLabelsDraggable(!!offline);
    }
    // Yellow dashed country bbox is for Scene panel edit mode only — remove when going ON AIR.
    if (!offline && window.countryHighlight && typeof window.countryHighlight._clearCountrySelectionFocus === 'function') {
      window.countryHighlight._clearCountrySelectionFocus();
    }
    if (this._onAirMinimap && typeof this._onAirMinimap.setVisible === 'function') {
      this._onAirMinimap.setVisible(!offline);
    }
    // Rehearse (OFFLINE): flat map for overlay alignment. ON AIR: allow tilt for viewers.
    if (this.mapCore && typeof this.mapCore.syncCameraToBroadcastIfConfigured === 'function') {
      try { this.mapCore.syncCameraToBroadcastIfConfigured(); } catch (_) {}
    }
    if (typeof this._updateOnAirToolbarRestrictions === 'function') this._updateOnAirToolbarRestrictions();
  }

  /**
   * OFF AIR (offline / rehearse): vessel path tool disabled. ON AIR: enabled unless scene-edit lock.
   * Call after broadcast mode changes and after scene-edit toolbar lock updates.
   */
  _updateOnAirToolbarRestrictions() {
    const vesselBtn = document.getElementById('anim-vessel');
    const panel = document.getElementById('scene-panel');
    const sceneLock = !!(panel && panel.classList.contains('scene-panel--open') && panel.classList.contains('scene-panel--edit-mode'));
    const offAir = this._broadcastMode === 'offline';
    if (!vesselBtn) {
      if (offAir && this.animationSystem) {
        const t = this.animationSystem.currentAnimationType;
        if (t && String(t).startsWith('vessel_')) {
          this.animationSystem.setAnimationType(null);
          this.animationSystem.deactivate();
        }
      }
      return;
    }
    if (offAir) {
      vesselBtn.disabled = true;
      vesselBtn.setAttribute('aria-disabled', 'true');
      if (this.animationSystem) {
        const t = this.animationSystem.currentAnimationType;
        if (t && String(t).startsWith('vessel_')) {
          this.animationSystem.setAnimationType(null);
          this.animationSystem.deactivate();
          vesselBtn.classList.remove('active');
        }
      }
    } else if (!sceneLock) {
      vesselBtn.disabled = false;
      vesselBtn.removeAttribute('aria-disabled');
    }
  }

  _setMapNavigationLockedByStyle(lock) {
    const map = this.mapCore && this.mapCore.getMap ? this.mapCore.getMap() : null;
    if (!map) return;
    this._installMapNavigationLockGuards(map);
    const shouldLock = !!lock;
    if (this._mapNavLockedByStyle === shouldLock) return;
    this._mapNavLockedByStyle = shouldLock;

    const handlers = ['dragging', 'touchZoom', 'doubleClickZoom', 'scrollWheelZoom', 'boxZoom', 'keyboard', 'tap'];
    handlers.forEach((key) => {
      const h = map[key];
      if (!h) return;
      try {
        if (shouldLock) h.disable();
        else h.enable();
      } catch (_) {}
    });
  }

  _installMapNavigationLockGuards(map) {
    if (!map || this._mapNavGuardsInstalled) return;
    this._mapNavGuardsInstalled = true;
    const handlers = ['dragging', 'touchZoom', 'doubleClickZoom', 'scrollWheelZoom', 'boxZoom', 'keyboard', 'tap'];
    handlers.forEach((key) => {
      const h = map[key];
      if (!h || typeof h.enable !== 'function') return;
      const originalEnable = h.enable.bind(h);
      h._touchOriginalEnable = originalEnable;
      h.enable = (...args) => {
        // Keep style-lock authoritative in ON AIR mode even if tools
        // attempt to re-enable navigation (navigate tool, animation modules, etc.).
        if (this._mapNavLockedByStyle) return h;
        return originalEnable(...args);
      };
    });
  }

  _updateMapStyleNavLockState() {
    const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
    const lockWhenTint = cfg && typeof cfg.lockMapWhenTintActiveInOnAir !== 'undefined'
      ? !!cfg.lockMapWhenTintActiveInOnAir
      : true;
    if (!lockWhenTint) {
      this._setMapNavigationLockedByStyle(false);
      return;
    }
    // OFFLINE (Scene panel open): always allow pan/zoom.
    const isOnAir = this._broadcastMode !== 'offline';
    if (!isOnAir) {
      this._setMapNavigationLockedByStyle(false);
      return;
    }
    const waterOpacityInp = document.getElementById('news-water-opacity');
    const landOpacityInp = document.getElementById('news-land-opacity');
    const waterPct = waterOpacityInp ? parseInt(waterOpacityInp.value, 10) : 0;
    const landPct = landOpacityInp ? parseInt(landOpacityInp.value, 10) : 0;
    const styleActive = (Number.isFinite(waterPct) && waterPct > 0) || (Number.isFinite(landPct) && landPct > 0);
    // ON AIR only: lock pan/zoom when tint is on (sea or land opacity > 0).
    this._setMapNavigationLockedByStyle(styleActive);
  }

  _getSceneEditLockButtons() {
    // Scene panel is open in edit mode: keep toolbar map markers + telestration usable (story/scene workflow).
    // Only gate duplicate floating panels that mirror Scene content (POI / label table).
    // (Previously we also disabled tool-draw… and map-svg-* unless showLiveToolbarMarkers — that greyed out the whole strip.)
    return ['poi-btn', 'label-colors-btn'].map((id) => document.getElementById(id)).filter(Boolean);
  }

  _updateSceneEditToolbarLock() {
    const panel = document.getElementById('scene-panel');
    const lock = !!(panel && panel.classList.contains('scene-panel--open') && panel.classList.contains('scene-panel--edit-mode'));
    document.body.classList.toggle('scene-edit-toolbar-lock', lock);
    this._getSceneEditLockButtons().forEach(btn => {
      if (lock) {
        if (!btn.dataset.lockPrevDisabled) btn.dataset.lockPrevDisabled = btn.disabled ? '1' : '0';
        if (btn.dataset.lockPrevTitle == null) btn.dataset.lockPrevTitle = btn.title || '';
        btn.disabled = true;
        btn.setAttribute('aria-disabled', 'true');
        if (!btn.title.includes('Use Scene panel')) btn.title = (btn.title ? (btn.title + ' — ') : '') + 'Use Scene panel while editing';
      } else {
        const prev = btn.dataset.lockPrevDisabled === '1';
        btn.disabled = prev;
        btn.removeAttribute('aria-disabled');
        if (btn.dataset.lockPrevTitle != null) btn.title = btn.dataset.lockPrevTitle;
        delete btn.dataset.lockPrevDisabled;
        delete btn.dataset.lockPrevTitle;
      }
    });
    if (typeof this._updateOnAirToolbarRestrictions === 'function') this._updateOnAirToolbarRestrictions();
  }

  // Helper function to add optimized touch events (still needed for dragging and zoom)
  addTouchEvent(element, eventType, handler, needsPreventDefault = true) {
    const options = needsPreventDefault ? { passive: false } : { passive: true };
    element.addEventListener(eventType, handler, options);
  }

  // Initialize and update cache status widget
  initializeCacheWidget() {
    if (this._cacheWidgetInit) return;  // guard against double-init
    this._cacheWidgetInit = true;
    this.updateCacheStatus();

    // Poll more frequently while pre-warm is running, then slow down
    const pollInterval = () => {
      this.updateCacheStatus().then(() => {
        const bar = document.getElementById('precache-progress-wrap');
        const isRunning = bar && bar.style.display !== 'none';
        this._cacheWidgetTimeout = setTimeout(pollInterval, isRunning ? 3000 : 30000);
      });
    };
    this._cacheWidgetTimeout = setTimeout(pollInterval, 2000);
  }

  async updateCacheStatus() {
    try {
      // Get storage usage
      let storageUsed = 'N/A';
      if ('storage' in navigator && 'estimate' in navigator.storage) {
        const estimate = await navigator.storage.estimate();
        const usedMB = (estimate.usage / (1024 * 1024)).toFixed(1);
        storageUsed = `${usedMB} MB`;
      }

      // Check SW cache status
      let cacheStatus = 'N/A';
      let filesCached = '0';
      if ('serviceWorker' in navigator) {
        const registration = await navigator.serviceWorker.getRegistration();
        cacheStatus = registration ? 'Active' : 'None';
        if ('caches' in window) {
          try {
            const cacheNames = await caches.keys();
            const appCache = cacheNames.find(n => n.includes('touch-app'));
            if (appCache) {
              const cache = await caches.open(appCache);
              const requests = await cache.keys();
              filesCached = requests.length.toString();
            } else {
              filesCached = cacheNames.length + ' caches';
            }
          } catch (e) { filesCached = 'N/A'; }
        }
      }

      // Query server tile cache status
      try {
        const tileStatus = await fetch('/api/tiles/status').then(r => r.json());
        const tileSpan = document.getElementById('tile-cache-count');
        const precacheBar = document.getElementById('precache-progress-wrap');
        if (tileSpan) {
          tileSpan.textContent = tileStatus.cached.toLocaleString() + ' tiles';
        }
        // Show/hide pre-warm progress bar
        if (precacheBar) {
          const pc = tileStatus.precache;
          if (pc.running && pc.total > 0) {
            const pct = Math.round((pc.done / pc.total) * 100);
            precacheBar.style.display = 'block';
            const bar = document.getElementById('precache-progress-bar');
            const lbl = document.getElementById('precache-progress-lbl');
            if (bar) bar.style.width = pct + '%';
            if (lbl) lbl.textContent = `Caching maps… ${pc.done.toLocaleString()}/${pc.total.toLocaleString()} (${pct}%)`;
          } else {
            precacheBar.style.display = 'none';
          }
        }
      } catch (_) {}

      // Update UI
      const storageSpan = document.getElementById('storage-used');
      const cacheSpan   = document.getElementById('cache-status');
      const filesSpan   = document.getElementById('files-cached');
      if (storageSpan) storageSpan.textContent = storageUsed;
      if (cacheSpan)   cacheSpan.textContent   = cacheStatus;
      if (filesSpan)   filesSpan.textContent   = filesCached;

    } catch (error) {
      window.logger && window.logger.error('Cache status update failed:', 'system', error);
    }
  }

  /** Modular toolbar: palette swatches delegate to color-btn or telestration color. */
  setupModularToolbarSwatches() {
    const root = document.getElementById('broadcast-toolbar');
    if (!root || root._touchModularSwatchesBound) return;
    root._touchModularSwatchesBound = true;
    root.addEventListener('click', (e) => {
      const sw = e.target && e.target.closest && e.target.closest('.toolbar-modular-swatch');
      if (!sw || !root.contains(sw)) return;
      const trig = sw.getAttribute('data-touch-trigger');
      if (trig) {
        const t = document.getElementById(trig);
        if (t && typeof t.click === 'function') t.click();
        return;
      }
      const hex = sw.getAttribute('data-touch-swatch');
      if (!hex || hex.indexOf('#') !== 0) return;
      const app = window.app;
      if (!app || typeof app.selectColor !== 'function') return;
      const match = document.querySelector('.color-btn[data-color="' + hex + '"]');
      if (match) {
        app.selectColor(hex, match);
        return;
      }
      app.currentTelestrationColor = hex;
      if (app.telestrationTools && typeof app.telestrationTools.setCurrentColor === 'function') {
        app.telestrationTools.setCurrentColor(hex);
      }
      document.querySelectorAll('.color-btn').forEach((btn) => {
        btn.classList.remove('selected');
      });
      app.syncModularPaletteSelection();
    });
  }

  /** @deprecated Use syncModularLeftPanelFromState — kept for older call sites. */
  syncModularContextPanel(_mode) {
    this.syncModularLeftPanelFromState();
  }

  _readModularToolbarTab() {
    /* In-memory only: every full reload starts on Live Data so the telestration column stays closed until the user taps Drawing (الرسم). */
    return 'livedata';
  }

  _setModularToolbarTab(tab) {
    this._modularToolbarTab = tab === 'livedata' ? 'livedata' : 'drawing';
    const drawingBtn = document.querySelector('.toolbar-modular-tabs [data-toolbar-modular-tab="drawing"]');
    if (drawingBtn) {
      const on = this._modularToolbarTab === 'drawing';
      drawingBtn.classList.toggle('toolbar-modular-tab--active', on);
      drawingBtn.classList.toggle('toolbar-modular-tab--muted', !on);
      drawingBtn.setAttribute('aria-selected', on ? 'true' : 'false');
    }
  }

  /** Path animation types that use the vessel variation strip (dock in modular column). */
  _isVesselAnimationType(at) {
    if (at == null) return false;
    const s = String(at);
    return s === 'vessel' || s.startsWith('vessel_');
  }

  /** Which marker-variation strip to show in the modular left column. Only on Live Data tab; Drawing tab always uses colours + telestration. */
  _modularMarkerVariationsMode() {
    if (!document.documentElement.classList.contains('touch-toolbar-layout-modular')) return null;
    if (this._modularToolbarTab === 'drawing') return null;
    const at = this.animationSystem && this.animationSystem.currentAnimationType;
    if (at && this._isVesselAnimationType(at)) return null;
    if (at) return null;
    const t = this.telestrationTools && this.telestrationTools.currentTool;
    const flagSlot = (typeof window !== 'undefined' && window.TOUCH_FLAG_MAP_SVG_SLOT) || 'map-svg-20';
    const isFlagMapTool =
      (typeof window.TOUCH_isFlagPickerMapSvgTool === 'function' && window.TOUCH_isFlagPickerMapSvgTool(t)) ||
      t === flagSlot;
    if (t === 'flag' || t === 'marker-flag' || isFlagMapTool) return 'flag';
    if (t === 'radar' || t === 'marker-radar') return 'radar';
    return null;
  }

  /** Open modular context column: Drawing tab always opens left (palette + telestration); Live Data opens for flag/radar variations only. */
  _modularLeftPanelShouldOpen() {
    if (!document.documentElement.classList.contains('touch-toolbar-layout-modular')) return false;
    const animSys = this.animationSystem;
    if (animSys && animSys._isDrawing) return false;
    const at = animSys && animSys.currentAnimationType;
    const atStr = at != null ? String(at) : '';
    if (atStr === 'jet' || atStr === 'missile' || atStr === 'airstrike') return false;
    if (this._modularTrafficPanelOpen) return true;
    if (this._modularVehiclesPersonnelPanelOpen) return true;
    const varMode = this._modularMarkerVariationsMode();
    if (varMode) return true;
    if (this._modularToolbarTab === 'drawing') return true;
    return false;
  }

  _openModularTrafficPlanningPanel() {
    if (!document.documentElement.classList.contains('touch-toolbar-layout-modular')) return;
    if (this._modularVehiclesPersonnelPanelOpen) {
      this._modularVehiclesPersonnelPanelOpen = false;
      const vehiclesTab = document.getElementById('touch-toolbar-vehicles-personnel-btn');
      if (vehiclesTab) {
        vehiclesTab.classList.remove('toolbar-modular-tab--active');
        vehiclesTab.setAttribute('aria-selected', 'false');
      }
    }
    this._modularTrafficPanelOpen = true;
    this._setModularToolbarTab('livedata');
    if (typeof this.setLiveDataModalOpen === 'function') this.setLiveDataModalOpen(false);
    if (this.animationSystem && typeof this.animationSystem.deactivate === 'function') {
      this.animationSystem.deactivate();
    }
    if (this.telestrationTools && typeof this.telestrationTools.setTool === 'function') {
      this.telestrationTools.setTool('navigate');
    }
    const trafficTab = document.getElementById('touch-toolbar-traffic-btn');
    if (trafficTab) {
      trafficTab.classList.add('toolbar-modular-tab--active');
      trafficTab.setAttribute('aria-selected', 'true');
    }
    this.syncModularLeftPanelFromState();
    try {
      if (typeof this.updateZoomControlsPosition === 'function') this.updateZoomControlsPosition();
    } catch (_) {}
  }

  /**
   * @param {boolean} [clearTpTool=true] When true, return to navigate if a tp-* placement tool is active.
   */
  _closeModularTrafficPlanningPanel(clearTpTool) {
    const clear = clearTpTool !== false;
    this._modularTrafficPanelOpen = false;
    const trafficTab = document.getElementById('touch-toolbar-traffic-btn');
    if (trafficTab) {
      trafficTab.classList.remove('toolbar-modular-tab--active');
      trafficTab.setAttribute('aria-selected', 'false');
    }
    if (clear && this.telestrationTools && typeof this.telestrationTools.setTool === 'function') {
      const t = this.telestrationTools.currentTool;
      if (t && typeof t === 'string' && t.startsWith('tp-')) {
        this.telestrationTools.setTool('navigate');
      }
    }
    this.syncModularLeftPanelFromState();
    try {
      if (typeof this.updateZoomControlsPosition === 'function') this.updateZoomControlsPosition();
    } catch (_) {}
  }

  _openModularVehiclesPersonnelPanel() {
    if (!document.documentElement.classList.contains('touch-toolbar-layout-modular')) return;
    if (this._modularTrafficPanelOpen) {
      this._modularTrafficPanelOpen = false;
      const trafficTab = document.getElementById('touch-toolbar-traffic-btn');
      if (trafficTab) {
        trafficTab.classList.remove('toolbar-modular-tab--active');
        trafficTab.setAttribute('aria-selected', 'false');
      }
    }
    this._modularVehiclesPersonnelPanelOpen = true;
    this._setModularToolbarTab('livedata');
    if (typeof this.setLiveDataModalOpen === 'function') this.setLiveDataModalOpen(false);
    if (this.animationSystem && typeof this.animationSystem.deactivate === 'function') {
      this.animationSystem.deactivate();
    }
    if (this.telestrationTools && typeof this.telestrationTools.setTool === 'function') {
      this.telestrationTools.setTool('navigate');
    }
    const vehiclesTab = document.getElementById('touch-toolbar-vehicles-personnel-btn');
    if (vehiclesTab) {
      vehiclesTab.classList.add('toolbar-modular-tab--active');
      vehiclesTab.setAttribute('aria-selected', 'true');
    }
    this.syncModularLeftPanelFromState();
    try {
      if (typeof this.updateZoomControlsPosition === 'function') this.updateZoomControlsPosition();
    } catch (_) {}
  }

  _closeModularVehiclesPersonnelPanel() {
    this._modularVehiclesPersonnelPanelOpen = false;
    const vehiclesTab = document.getElementById('touch-toolbar-vehicles-personnel-btn');
    if (vehiclesTab) {
      vehiclesTab.classList.remove('toolbar-modular-tab--active');
      vehiclesTab.setAttribute('aria-selected', 'false');
    }
    this.syncModularLeftPanelFromState();
    try {
      if (typeof this.updateZoomControlsPosition === 'function') this.updateZoomControlsPosition();
    } catch (_) {}
  }

  /**
   * Modular: placement map icons live only under `#touch-vehicles-personnel-mount` (left extension).
   * The center markers card keeps tabs, marker colour, and zoom / undo / clear — not the 16 placement slots.
   * Classic layout keeps placement inside `#touch-toolbar-map-icons` with utilities.
   */
  _relocateMapPlacementForModularToolbar() {
    const modular = document.documentElement.classList.contains('touch-toolbar-layout-modular');
    const placement = document.getElementById('touch-toolbar-map-icons-placement');
    const mapIcons = document.getElementById('touch-toolbar-map-icons');
    const mount = document.getElementById('touch-vehicles-personnel-mount');
    if (!placement || !mapIcons) return;
    if (!modular || !mount) {
      if (placement.parentElement !== mapIcons) {
        mapIcons.insertBefore(placement, mapIcons.firstChild);
      }
      return;
    }
    mount.appendChild(placement);
  }

  /** Move flag/radar/vessel pickers into the modular column or back to body for classic positioning. */
  _applyModularMarkerPickersDocking(varMode, open) {
    const modular = document.documentElement.classList.contains('touch-toolbar-layout-modular');
    const host = document.getElementById('touch-marker-pickers-host-modular');
    const flagEl = document.getElementById('flag-picker');
    const radarEl = document.getElementById('radar-picker');
    const all = [flagEl, radarEl].filter(Boolean);

    const undockAll = () => {
      all.forEach((el) => {
        el.classList.remove('toolbar-modular-picker--docked');
        if (el.parentElement !== document.body) document.body.appendChild(el);
      });
    };

    if (!modular || !host) {
      undockAll();
      all.forEach((el) => el.style.removeProperty('display'));
      return;
    }

    undockAll();

    if (!open || !varMode) {
      if (modular) {
        all.forEach((el) => {
          el.style.display = 'none';
        });
      }
      return;
    }

    const map = { flag: flagEl, radar: radarEl };
    const active = map[varMode];
    if (!active) return;

    host.appendChild(active);
    active.classList.add('toolbar-modular-picker--docked');
    active.style.display = 'flex';
    all.forEach((el) => {
      if (el !== active) el.style.display = 'none';
    });
  }

  /**
   * Shared path for main toolbar telestration buttons and modular left “mirror” buttons.
   */
  _applyTelestrationToolActivation(toolOrButtonId) {
    window.logger && window.logger.log(`Activated telestration tool: ${toolOrButtonId}`, 'telestration');
    this.handleFlagPickerVisibility('telestration');
    this.handleRadarPickerVisibility('telestration');
    this.handleVesselPickerVisibility('telestration');
    const isNav = toolOrButtonId === 'navigate' || toolOrButtonId === 'tool-navigate';
    if (this.animationSystem && !isNav) {
      this.animationSystem.deactivate();
    }
    if (document.documentElement.classList.contains('touch-toolbar-layout-modular') && !isNav) {
      if (this._modularTrafficPanelOpen) {
        this._closeModularTrafficPlanningPanel(true);
      }
      if (this._modularVehiclesPersonnelPanelOpen) {
        this._closeModularVehiclesPersonnelPanel();
      }
      this._setModularToolbarTab('drawing');
    }
    this.telestrationTools.setTool(toolOrButtonId);
  }

  _setupTelestrationMirrorButtons() {
    document.querySelectorAll('.touch-tele-mirror[data-mirror-target]').forEach((mirror) => {
      if (mirror._touchMirrorBound) return;
      mirror._touchMirrorBound = true;
      mirror.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const targetId = mirror.getAttribute('data-mirror-target');
        if (!targetId) return;
        const cfg = (window.TOUCH_CONFIG && window.TOUCH_CONFIG.telestration && window.TOUCH_CONFIG.telestration.mirrorTargetToEngine) || {};
        const mapped = Object.prototype.hasOwnProperty.call(cfg, targetId) ? cfg[targetId] : null;
        if (mapped != null && mapped !== '') {
          this._applyTelestrationToolActivation(mapped);
          return;
        }
        const real = document.getElementById(targetId);
        if (real) real.click();
      });
    });
  }

  /**
   * Keep modular left mirror buttons’ .active in sync with telestration.setTool (mirrors are not .tool-btn).
   */
  syncTelestrationMirrorActiveState(tool, skipMirror) {
    document.querySelectorAll('.touch-tele-mirror').forEach((m) => m.classList.remove('active'));
    if (skipMirror) return;
    const tt = this.telestrationTools;
    const tid =
      tt && typeof tt.getToolbarButtonIdForTool === 'function' ? tt.getToolbarButtonIdForTool(tool) : null;
    if (!tid || !tid.startsWith('tool-')) return;
    const mirrorable = new Set([
      'tool-circle_solid',
      'tool-circle_hollow',
      'tool-region',
      'tool-square',
      'tool-square_hollow',
      'tool-draw',
      'tool-arrow',
      'tool-ruler',
      'tool-polyregion',
      'tool-patharrow',
      'tool-navigate'
    ]);
    if (!mirrorable.has(tid)) return;
    document.querySelectorAll(`.touch-tele-mirror[data-mirror-target="${tid}"]`).forEach((m) => m.classList.add('active'));
  }

  _relocateTelestrationForModularToolbar() {
    const section = document.getElementById('telestration-section');
    const left = document.getElementById('touch-telestration-host-modular-left');
    const middle = document.getElementById('touch-telestration-host-middle');
    const drawingDock = document.getElementById('touch-toolbar-drawing-tools');
    const mapIcons = document.getElementById('touch-toolbar-map-icons');
    if (!section || !left || !middle || !drawingDock) return;

    const tab = this._modularToolbarTab || 'livedata';
    const animSys = this.animationSystem;
    const animDrawing = !!(animSys && animSys._isDrawing);
    const atStr = animSys && animSys.currentAnimationType != null ? String(animSys.currentAnimationType) : '';
    const hideDrawingDock =
      tab !== 'drawing' ||
      animDrawing ||
      atStr === 'jet' ||
      atStr === 'missile' ||
      atStr === 'airstrike' ||
      !!this._modularMarkerVariationsMode() ||
      !!this._modularTrafficPanelOpen ||
      !!this._modularVehiclesPersonnelPanelOpen;

    const modular = document.documentElement.classList.contains('touch-toolbar-layout-modular');

    if (!modular) {
      middle.appendChild(section);
      if (mapIcons && mapIcons.parentElement !== section) section.insertBefore(mapIcons, section.firstChild);
      if (drawingDock.parentElement !== section) section.appendChild(drawingDock);
      drawingDock.style.display = '';
      section.style.display = '';
      middle.classList.toggle('touch-telestration-host-middle--vacant', middle.children.length === 0);
      return;
    }

    middle.appendChild(section);
    if (mapIcons && mapIcons.parentElement !== section) section.insertBefore(mapIcons, section.firstChild);

    if (drawingDock.parentElement !== left) {
      left.appendChild(drawingDock);
    }
    section.style.display = '';
    drawingDock.style.display = hideDrawingDock ? 'none' : '';
  }

  /** Modular: left column = colours + telestration, or flag/radar/vessel variations, or closed. */
  syncModularLeftPanelFromState() {
    const cell = document.getElementById('toolbar-modular-context');
    if (!document.documentElement.classList.contains('touch-toolbar-layout-modular')) {
      this._applyModularMarkerPickersDocking(null, false);
      this._relocateTelestrationForModularToolbar();
      this._relocateMapPlacementForModularToolbar();
      return;
    }
    if (!cell) return;

    const varMode = this._modularMarkerVariationsMode();
    const open = this._modularLeftPanelShouldOpen();

    cell.classList.toggle('toolbar-modular-context-cell--open', open);
    cell.setAttribute('aria-hidden', open ? 'false' : 'true');

    this._relocateTelestrationForModularToolbar();

    const inner = cell.querySelector('.toolbar-modular-context-inner');
    const mTab = this._modularToolbarTab || 'livedata';
    if (inner) {
      inner.classList.toggle('toolbar-modular-context-inner--variations-only', !!(open && varMode));
      inner.classList.toggle(
        'toolbar-modular-context-inner--traffic-only',
        !!(open && this._modularTrafficPanelOpen && !varMode && mTab !== 'drawing')
      );
      inner.classList.toggle(
        'toolbar-modular-context-inner--vehicles-personnel-only',
        !!(open && this._modularVehiclesPersonnelPanelOpen && !varMode && mTab !== 'drawing')
      );
    }
    const palette = document.getElementById('toolbar-modular-palette');
    const backBtn = document.getElementById('toolbar-modular-draw-back');
    const trafficBack = document.getElementById('toolbar-modular-traffic-back');
    const trafficHost = document.getElementById('touch-traffic-planning-host-modular');
    const vehiclesBack = document.getElementById('toolbar-modular-vehicles-back');
    const vehiclesHost = document.getElementById('touch-vehicles-personnel-host-modular');
    if (palette) palette.style.display = open && !varMode && mTab === 'drawing' ? 'flex' : 'none';
    if (backBtn) {
      backBtn.style.display = open && mTab === 'drawing' ? 'flex' : 'none';
    }
    if (trafficBack) {
      trafficBack.style.display = open && this._modularTrafficPanelOpen ? 'flex' : 'none';
    }
    if (trafficHost) {
      const showTraffic = !!(open && this._modularTrafficPanelOpen);
      trafficHost.style.display = showTraffic ? 'flex' : 'none';
      trafficHost.setAttribute('aria-hidden', showTraffic ? 'false' : 'true');
    }
    if (vehiclesBack) {
      vehiclesBack.style.display = open && this._modularVehiclesPersonnelPanelOpen ? 'flex' : 'none';
    }
    if (vehiclesHost) {
      const showVehicles = !!(open && this._modularVehiclesPersonnelPanelOpen);
      vehiclesHost.style.display = showVehicles ? 'flex' : 'none';
      vehiclesHost.setAttribute('aria-hidden', showVehicles ? 'false' : 'true');
    }

    this._relocateMapPlacementForModularToolbar();

    const markerHost = document.getElementById('touch-marker-pickers-host-modular');
    if (markerHost) markerHost.setAttribute('aria-hidden', open && varMode ? 'false' : 'true');

    this._applyModularMarkerPickersDocking(varMode, open);

    if (open && !varMode && mTab === 'drawing') this.syncModularPaletteSelection();

    if (this._liveDataModalOpen && typeof this._positionLiveDataModalBesideToolbar === 'function') {
      requestAnimationFrame(() => this._positionLiveDataModalBesideToolbar());
    }
  }

  syncModularContextPanelFromState() {
    this.syncModularLeftPanelFromState();
  }

  setupModularToolbarTabs() {
    const tabsRoot = document.querySelector('.toolbar-modular-tabs');
    if (!tabsRoot || tabsRoot._touchModularTabsBound) return;
    tabsRoot._touchModularTabsBound = true;
    this._modularToolbarTab = this._readModularToolbarTab();
    this._setModularToolbarTab(this._modularToolbarTab);
    const onPick = (tab) => {
      if (!document.documentElement.classList.contains('touch-toolbar-layout-modular')) return;
      if (tab === 'drawing' && this._modularTrafficPanelOpen) {
        this._closeModularTrafficPlanningPanel(true);
      }
      if (tab === 'drawing' && this._modularVehiclesPersonnelPanelOpen) {
        this._closeModularVehiclesPersonnelPanel();
      }
      this._setModularToolbarTab(tab);
      if (tab === 'drawing' && typeof this.setLiveDataModalOpen === 'function') {
        this.setLiveDataModalOpen(false);
      }
      if (tab === 'livedata' && this.telestrationTools && typeof this.telestrationTools.setTool === 'function') {
        this.telestrationTools.setTool('navigate');
        if (this.animationSystem && typeof this.animationSystem.deactivate === 'function') {
          this.animationSystem.deactivate();
        }
      }
      if (tab === 'livedata' && this._modularTrafficPanelOpen) {
        this._closeModularTrafficPlanningPanel(false);
      }
      if (tab === 'livedata' && this._modularVehiclesPersonnelPanelOpen) {
        this._closeModularVehiclesPersonnelPanel();
      }
      if (tab === 'drawing') {
        if (this.animationSystem && typeof this.animationSystem.deactivate === 'function') {
          this.animationSystem.deactivate();
        }
        if (this.telestrationTools && typeof this.telestrationTools.setTool === 'function') {
          const t = this.telestrationTools.currentTool;
          const isMapOrLegacyMarker =
            (t && typeof t === 'string' && t.startsWith('map-svg-')) ||
            (t && typeof t === 'string' && t.startsWith('tp-')) ||
            (t && typeof t === 'string' && (t.startsWith('marker-') || t.startsWith('anim-'))) ||
            (t && ['pin', 'radar', 'explosion', 'flag', 'soldier'].includes(t));
          if (isMapOrLegacyMarker) {
            this.telestrationTools.setTool('navigate');
          }
        }
      }
      this.syncModularLeftPanelFromState();
      try {
        if (typeof this.updateZoomControlsPosition === 'function') this.updateZoomControlsPosition();
      } catch (_) {}
    };
    tabsRoot.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest && e.target.closest('[data-toolbar-modular-tab]');
      if (!btn || !tabsRoot.contains(btn)) return;
      const tab = btn.getAttribute('data-toolbar-modular-tab');
      if (tab !== 'drawing') return;
      e.preventDefault();
      onPick(tab);
    });
    const drawBack = document.getElementById('toolbar-modular-draw-back');
    if (drawBack && !drawBack._touchModularDrawBackBound) {
      drawBack._touchModularDrawBackBound = true;
      drawBack.addEventListener('click', (e) => {
        e.preventDefault();
        onPick('livedata');
      });
    }
    const trafficBack = document.getElementById('toolbar-modular-traffic-back');
    if (trafficBack && !trafficBack._touchModularTrafficBackBound) {
      trafficBack._touchModularTrafficBackBound = true;
      trafficBack.addEventListener('click', (e) => {
        e.preventDefault();
        this._closeModularTrafficPlanningPanel(true);
      });
    }
    const trafficTab = document.getElementById('touch-toolbar-traffic-btn');
    if (trafficTab && !trafficTab._touchModularTrafficTabBound) {
      trafficTab._touchModularTrafficTabBound = true;
      trafficTab.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!document.documentElement.classList.contains('touch-toolbar-layout-modular')) return;
        if (this._modularTrafficPanelOpen) {
          this._closeModularTrafficPlanningPanel(true);
        } else {
          this._openModularTrafficPlanningPanel();
        }
      });
    }
    const vehiclesBack = document.getElementById('toolbar-modular-vehicles-back');
    if (vehiclesBack && !vehiclesBack._touchModularVehiclesBackBound) {
      vehiclesBack._touchModularVehiclesBackBound = true;
      vehiclesBack.addEventListener('click', (e) => {
        e.preventDefault();
        this._closeModularVehiclesPersonnelPanel();
      });
    }
    const vehiclesTab = document.getElementById('touch-toolbar-vehicles-personnel-btn');
    if (vehiclesTab && !vehiclesTab._touchModularVehiclesTabBound) {
      vehiclesTab._touchModularVehiclesTabBound = true;
      vehiclesTab.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!document.documentElement.classList.contains('touch-toolbar-layout-modular')) return;
        if (this._modularVehiclesPersonnelPanelOpen) {
          this._closeModularVehiclesPersonnelPanel();
        } else {
          this._openModularVehiclesPersonnelPanel();
        }
      });
    }
    this.setupLiveDataModal();
    this.syncModularLeftPanelFromState();
  }

  /**
   * Live Data layers panel (modular): toggled from « Live Data » on the marker column.
   * Non-modal: no full-screen backdrop, map and other toolbar controls stay usable.
   */
  setupLiveDataModal() {
    if (this._liveDataModalSetup) return;
    const modal = document.getElementById('touch-live-data-modal');
    const toggle = document.getElementById('touch-live-data-modal-toggle');
    if (!modal || !toggle) return;
    this._liveDataModalSetup = true;
    this._liveDataModalOpen = false;

    const close = () => this.setLiveDataModalOpen(false);
    modal.querySelectorAll('[data-touch-live-data-close]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        close();
      });
    });

    if (!toggle._touchLiveDataToggleBound) {
      toggle._touchLiveDataToggleBound = true;
      toggle.addEventListener('click', (e) => {
        if (!document.documentElement.classList.contains('touch-toolbar-layout-modular')) return;
        e.preventDefault();
        e.stopPropagation();
        this.setLiveDataModalOpen(!this._liveDataModalOpen);
      });
    }

    modal.addEventListener('click', (e) => {
      const news = e.target && e.target.closest && e.target.closest('.touch-live-data-modal__news-row');
      if (news && modal.contains(news)) {
        e.preventDefault();
        const on = news.classList.toggle('touch-live-data-modal__news-row--on');
        news.setAttribute('aria-pressed', on ? 'true' : 'false');
        this._updateLiveDataModalFooter();
        return;
      }
      const geo = e.target && e.target.closest && e.target.closest('.touch-live-data-modal__geo-row');
      if (geo && modal.contains(geo)) {
        e.preventDefault();
        const pressed = geo.getAttribute('aria-pressed') === 'true';
        geo.setAttribute('aria-pressed', pressed ? 'false' : 'true');
        this._updateLiveDataModalFooter();
      }
    });

    modal.addEventListener('change', (e) => {
      const t = e.target;
      if (t && t.classList && t.classList.contains('touch-live-data-modal__cb')) {
        this._updateLiveDataModalFooter();
      }
    });

    const clearBtn = document.getElementById('touch-live-data-clear-all');
    if (clearBtn && !clearBtn._touchLiveDataClearBound) {
      clearBtn._touchLiveDataClearBound = true;
      clearBtn.addEventListener('click', (e) => {
        e.preventDefault();
        modal.querySelectorAll('.touch-live-data-modal__cb').forEach((c) => {
          c.checked = false;
        });
        modal.querySelectorAll('.touch-live-data-modal__news-row').forEach((r) => {
          r.classList.remove('touch-live-data-modal__news-row--on');
          r.setAttribute('aria-pressed', 'false');
        });
        modal.querySelectorAll('.touch-live-data-modal__geo-row').forEach((r) => {
          r.setAttribute('aria-pressed', 'false');
        });
        this._updateLiveDataModalFooter();
      });
    }

    if (!this._liveDataModalEscapeBound) {
      this._liveDataModalEscapeBound = true;
      document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || !this._liveDataModalOpen) return;
        this.setLiveDataModalOpen(false);
      });
    }

    if (!this._liveDataModalResizeBound) {
      this._liveDataModalResizeBound = true;
      const onResize = () => {
        if (this._liveDataModalOpen && typeof this._positionLiveDataModalBesideToolbar === 'function') {
          this._positionLiveDataModalBesideToolbar();
        }
      };
      window.addEventListener('resize', onResize);
      if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);
    }

    this._updateLiveDataModalFooter();
  }

  /** Align Live Data sheet just left of the modular `#broadcast-toolbar` cluster (marker column on the right). */
  _positionLiveDataModalBesideToolbar() {
    const modal = document.getElementById('touch-live-data-modal');
    const tb = document.getElementById('broadcast-toolbar');
    if (!modal || !tb || !document.documentElement.classList.contains('touch-toolbar-layout-modular')) return;
    const r = tb.getBoundingClientRect();
    if (!Number.isFinite(r.left)) return;
    const vw = window.visualViewport ? window.visualViewport.width : window.innerWidth;
    const gap = 10;
    const raw = vw - r.left + gap;
    const inset = Math.max(12, Math.min(raw, vw - 100));
    modal.style.setProperty('padding-right', `${inset}px`);
  }

  setLiveDataModalOpen(open) {
    if (!document.documentElement.classList.contains('touch-toolbar-layout-modular')) return;
    const modal = document.getElementById('touch-live-data-modal');
    const toggle = document.getElementById('touch-live-data-modal-toggle');
    if (!modal || !toggle) return;
    this._liveDataModalOpen = !!open;
    modal.classList.toggle('touch-live-data-modal--open', this._liveDataModalOpen);
    modal.setAttribute('aria-hidden', this._liveDataModalOpen ? 'false' : 'true');
    toggle.setAttribute('aria-expanded', this._liveDataModalOpen ? 'true' : 'false');
    toggle.classList.toggle('toolbar-modular-live-data-toggle--open', this._liveDataModalOpen);
    if (this._liveDataModalOpen) {
      if (typeof this._updateLiveDataModalFooter === 'function') {
        this._updateLiveDataModalFooter();
      }
      requestAnimationFrame(() => {
        if (typeof this._positionLiveDataModalBesideToolbar === 'function') {
          this._positionLiveDataModalBesideToolbar();
        }
      });
    } else {
      modal.style.removeProperty('padding-right');
    }
  }

  _updateLiveDataModalFooter() {
    const modal = document.getElementById('touch-live-data-modal');
    const summary = document.getElementById('touch-live-data-active-summary');
    const badge = document.getElementById('touch-live-data-modal-title-badge');
    if (!modal || !summary) return;
    const boxes = modal.querySelectorAll('.touch-live-data-modal__cb');
    const news = modal.querySelectorAll('.touch-live-data-modal__news-row');
    const geos = modal.querySelectorAll('.touch-live-data-modal__geo-row');
    let active = 0;
    boxes.forEach((c) => {
      if (c.checked) active++;
    });
    news.forEach((r) => {
      if (r.classList.contains('touch-live-data-modal__news-row--on')) active++;
    });
    geos.forEach((r) => {
      if (r.getAttribute('aria-pressed') === 'true') active++;
    });
    const total = boxes.length + news.length + geos.length;
    summary.textContent = `${active} of ${total} active`;
    if (badge) badge.textContent = String(total);
  }

  setupGlobalEvents() {
    this._installPersistActiveStoryOnLeave();

    // No keyboard shortcuts - touch-only interface

    // Location: slot buttons (dynamic, delegation)
    // Toolbar slot buttons: use body delegation so clicks always work (dynamic buttons, touch + click)
    const handleSlotButtonClick = async (e) => {
      let btn = e.target && e.target.closest && e.target.closest('#location-slot-buttons .location-btn[data-slot]');
      // Touch: resolve from touch position in case touchend target is wrong (e.g. after scroll)
      if (!btn && e.changedTouches && e.changedTouches.length) {
        const t = e.changedTouches[0];
        const el = document.elementFromPoint(t.clientX, t.clientY);
        btn = el && el.closest && el.closest('#location-slot-buttons .location-btn[data-slot]');
      }
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      if (window.simpleMediaOverlay && window.simpleMediaOverlay.isVisible) {
        try {
          await window.simpleMediaOverlay.hide();
        } catch (_) {}
      }
      const app = window.app;
      const sm = window.storyManager;
      if (!app || !sm) return;
      const loadHomeOrClear = async () => {
        sm.clearStory();
        window.__touchStorySceneEdit = null;
        app._sceneLoadSource = 'fresh';
        app._refreshSlotIndicators(null);
        app._notifySceneContextChanged();
      };
      const slotN = parseInt(btn.dataset.slot, 10);
      const slots = await sm.loadSlots();
      const slot = slots.find(s => s.slot === slotN);
      if (slot && slot.storyId) {
        // Quick slots store scene ids. Resolve scene by active story context and apply directly.
        const sceneId = String(slot.storyId);
        console.debug('[Slots] click', {
          slot: slotN,
          sceneId,
          activeStoryId: window.__touchActiveStoryId || null,
          activeBroadcastId: window.__touchActiveBroadcastId || null,
          useDb: !!window.__touchStoriesUseDatabase
        });
        const resolveStoryIdForScene = async (candidateStoryId, sid) => {
          const sceneIdStr = String(sid || '');
          const tryStory = async (storyId) => {
            const tid = String(storyId || '');
            if (!tid) return null;
            if (window.__touchStoriesUseDatabase && window.touchBroadcastApi) {
              const gr = await window.touchBroadcastApi.getScene(tid, sceneIdStr);
              return gr && gr.ok && gr.data && typeof gr.data.payload === 'object' ? tid : null;
            }
            const rr = await fetch('/api/story-bundles/' + encodeURIComponent(tid) + '/scenes/' + encodeURIComponent(sceneIdStr), {
              credentials: 'same-origin',
              cache: 'no-store'
            });
            const jj = await rr.json().catch(() => null);
            return rr.ok && jj && typeof jj.payload === 'object' ? tid : null;
          };
          const direct = await tryStory(candidateStoryId);
          if (direct) return direct;
          // Fallback: scan stories to find scene owner.
          if (window.__touchStoriesUseDatabase && window.touchBroadcastApi) {
            const lr = await window.touchBroadcastApi.listBroadcasts();
            const rows = lr && lr.ok && Array.isArray(lr.data) ? lr.data : [];
            for (let i = 0; i < rows.length; i++) {
              const id = rows[i] && rows[i].id ? String(rows[i].id) : '';
              if (!id) continue;
              const hit = await tryStory(id);
              if (hit) return hit;
            }
            return null;
          }
          const sr = await fetch('/api/story-bundles', { credentials: 'same-origin', cache: 'no-store' });
          const ss = await sr.json().catch(() => []);
          const rows = Array.isArray(ss) ? ss : [];
          for (let i = 0; i < rows.length; i++) {
            const id = rows[i] && rows[i].id ? String(rows[i].id) : '';
            if (!id) continue;
            const hit = await tryStory(id);
            if (hit) return hit;
          }
          return null;
        };
        let storyId = String(window.__touchActiveBroadcastId || window.__touchActiveStoryId || '');
        if (!storyId && window.__touchStoriesUseDatabase && window.touchBroadcastApi && typeof window.touchBroadcastApi.getActiveBroadcast === 'function') {
          try {
            const ar = await window.touchBroadcastApi.getActiveBroadcast();
            storyId = ar && ar.ok && ar.data && ar.data.broadcastId ? String(ar.data.broadcastId) : '';
            if (storyId) {
              window.__touchActiveBroadcastId = storyId;
              window.__touchActiveStoryId = storyId;
            }
          } catch (_) {}
        }
        storyId = (await resolveStoryIdForScene(storyId, sceneId)) || '';
        console.debug('[Slots] resolved story for scene', { sceneId, storyId: storyId || null });
        if (storyId) {
          window.__touchActiveStoryId = storyId;
          if (window.__touchStoriesUseDatabase) window.__touchActiveBroadcastId = storyId;
        }
        // Optimistic UI sync: update selectors/chips immediately on slot click
        // so active scene indicators do not visibly lag behind slot highlight.
        if (storyId) {
          const preSceneName = String(slot.name || sceneId);
          window.__touchStorySceneEdit = {
            storyId: String(storyId || ''),
            storyName: String(storyId || ''),
            sceneId: String(sceneId),
            sceneName: preSceneName
          };
          app._sceneLoadSource = slotN;
          app._refreshSlotIndicators(slotN);
          app._notifySceneContextChanged();
          app._syncSceneMakerSelectorsToContext(storyId, sceneId, preSceneName).catch(() => {});
        }
        let loaded = null;
        let sceneRow = null;
        if (storyId) {
          try {
            if (window.__touchStoriesUseDatabase && window.touchBroadcastApi) {
              const gr = await window.touchBroadcastApi.getScene(storyId, sceneId);
              if (gr.ok && gr.data && typeof gr.data.payload === 'object') sceneRow = gr.data;
            } else {
              const rr = await fetch('/api/story-bundles/' + encodeURIComponent(storyId) + '/scenes/' + encodeURIComponent(sceneId), {
                credentials: 'same-origin',
                cache: 'no-store'
              });
              const jj = await rr.json().catch(() => null);
              if (rr.ok && jj && typeof jj.payload === 'object') sceneRow = jj;
            }
            if (sceneRow) {
              const merged = Object.assign({}, sceneRow.payload, { id: sceneId, name: sceneRow.name || sceneId });
              const homeId0 = typeof sm.getHomeDefault === 'function' ? String(sm.getHomeDefault() || '') : '';
              const preserveLiveMapboxTilt = !homeId0 || String(sceneId) !== homeId0;
              loaded = await app._withSceneDirtyMuted(
                () => sm.applyStory(sceneId, {
                  preloadedStory: merged,
                  preserveLiveMapboxTilt,
                  keepCurrentBasemap: app._isStoryBasemapLockEnabled()
                }),
                1200
              );
              if (typeof app._clearSceneDirty === 'function') app._clearSceneDirty();
            }
          } catch (_) {}
        }
        if (loaded === null) {
          await loadHomeOrClear();
          return;
        }
        const storySel = document.getElementById('scene-story-select');
        const storyOpt = storySel && storySel.selectedOptions && storySel.selectedOptions[0];
        const sceneName = String((sceneRow && sceneRow.name) || slot.name || sceneId);
        window.__touchStorySceneEdit = {
          storyId: String(storyId || ''),
          storyName: storyOpt ? String(storyOpt.textContent || '').trim() : String(storyId || ''),
          sceneId: String(sceneId),
          sceneName
        };
        await app._syncSceneMakerSelectorsToContext(storyId, sceneId, sceneName);
        app._sceneLoadSource = slotN;
        app._refreshSlotIndicators(slotN);
        app._notifySceneContextChanged();
        if (app.buttonManager) app.buttonManager.setActiveButton('location', btn);
        return;
      }
      await loadHomeOrClear();
      if (app.buttonManager) app.buttonManager.setActiveButton('location', btn);
    };
    const handleSlotButtonContextMenu = (e) => {
      const btn = e.target.closest('#location-slot-buttons .location-btn[data-slot]');
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      const app = window.app;
      if (app) app._openSlotPickerForBtn(parseInt(btn.dataset.slot, 10), btn);
    };
    if (!document.body._pmSlotButtonsDelegationBound) {
      document.body._pmSlotButtonsDelegationBound = true;
      document.body.addEventListener('click', handleSlotButtonClick, true);
      document.body.addEventListener('touchend', handleSlotButtonClick, { capture: true, passive: false });
      document.body.addEventListener('contextmenu', handleSlotButtonContextMenu, true);
    }

    // Delete all presets: bind early in capture phase (click + touchend for touchscreens)
    if (!document.body._pmClearAllDelegationBound) {
      document.body._pmClearAllDelegationBound = true;
      const handleDeleteAllPresets = async (e) => {
        let hit = e.target;
        if (e.changedTouches && e.changedTouches.length) {
          const el = document.elementFromPoint(e.changedTouches[0].clientX, e.changedTouches[0].clientY);
          if (el) hit = el;
        }
        if (!hit || !hit.closest || !hit.closest('#pm-clear-all')) return;
        e.preventDefault();
        e.stopPropagation();
        if (!(await this._confirmDialog(this._t('deleteAllPresetsConfirm')))) return;
        const app = window.app;
        const sm = window.storyManager;
        if (!sm) {
          alert('Presets not ready. Try again in a moment.');
          return;
        }
        const canWrite = typeof sm.canWritePresets === 'function' ? sm.canWritePresets() : true;
        if (!canWrite) {
          if (typeof sm.showAuthRequiredToast === 'function') sm.showAuthRequiredToast();
          return;
        }
        try {
          await sm.deleteAllStories();
          if (sm.clearStory) sm.clearStory();
          if (app && typeof app._pmClearEditing === 'function') app._pmClearEditing();
          await sm.loadSlots();
          if (app && typeof app._renderLocationSlotButtons === 'function') app._renderLocationSlotButtons();
          if (app && typeof app._pmRefresh === 'function') app._pmRefresh();
          if (app && typeof app._refreshSlotIndicators === 'function') app._refreshSlotIndicators(null);
          if (app) app._sceneLoadSource = 'fresh';
          if (window.countryHighlight && typeof window.countryHighlight._populateStories === 'function') {
            window.countryHighlight._populateStories();
          }
        } catch (err) {
          console.error('[App] Delete all presets failed:', err);
          alert('Failed to delete presets: ' + (err.message || String(err)));
        }
      };
      document.body.addEventListener('click', handleDeleteAllPresets, true);
      document.body.addEventListener('touchend', handleDeleteAllPresets, { capture: true, passive: false });
    }

    // Load slots and render preset buttons (dynamic from server); refresh indicators
    Promise.resolve().then(async () => {
      const sm = window.storyManager;
      if (sm) {
        try {
          await sm.loadSlots();
          this._renderLocationSlotButtons();
        } catch (_) {}
      }
      this._refreshSlotIndicators();
    });

    // Map icons panel: map-svg-01 … map-svg-22 (all icon_svgs files). map-svg-01 / map-svg-22 = zoom (see index grid order).
    const mapSvgIds = Array.isArray(window.TOUCH_MAP_SVG_TOOLBAR_IDS) ? window.TOUCH_MAP_SVG_TOOLBAR_IDS : [];
    mapSvgIds.forEach((buttonId) => {
      if (
        buttonId === 'map-svg-01' ||
        buttonId === 'map-svg-22' ||
        buttonId === 'map-svg-11' ||
        buttonId === 'map-svg-12'
      ) {
        return;
      }
      const element = document.getElementById(buttonId);
      if (!element) return;
      this.buttonManager.setupButtonPair(element, {
        category: 'marker',
        colorPickerAction: 'marker',
        handler: () => {
          window.logger && window.logger.log(`Activated map toolbar slot: ${buttonId}`, 'markers');
          if (this._modularTrafficPanelOpen) {
            this._closeModularTrafficPlanningPanel(true);
          }
          /* Keep « Vehicles & personnel » left strip open after picking a marker (same idea as Traffic + tp-* tools). */
          if (document.documentElement.classList.contains('touch-toolbar-layout-modular')) {
            this._setModularToolbarTab('livedata');
            if (typeof this.setLiveDataModalOpen === 'function') this.setLiveDataModalOpen(false);
          }
          this.telestrationTools.setTool(buttonId);
          this.handleFlagPickerVisibility(buttonId);
          this.handleRadarPickerVisibility(buttonId);
          this.handleVesselPickerVisibility('marker');
          this.syncModularLeftPanelFromState();
        }
      });
    });
    this._setupMapToolbarZoomSlots();
    this._setupMapToolbarUndoClearSlots();

    // Telestration tool button events - unified handler
    const telestrationTools = ['draw', 'arrow', 'region', 'ruler', 'polyregion', 'patharrow', 'circle_solid', 'circle_hollow', 'square', 'square_hollow', 'navigate'];
    telestrationTools.forEach(tool => {
      const buttonId = `tool-${tool}`;
      const element = document.getElementById(buttonId);
      
      if (element) {
        this.buttonManager.setupButtonPair(element, {
          category: 'tool',
          colorPickerAction: tool,
          handler: (e) => {
            this._applyTelestrationToolActivation(buttonId);
          }
        });
      }
    });

    this._setupTelestrationMirrorButtons();

    // Color picker button events
    this.setupColorPickerEvents();
    
    // Initialize color picker with blue color selected
    this.initializeColorPickerSelection();

    // Flag and radar picker button events
    this.setupFlagPickerEvents();
    this.setupRadarPickerEvents();
    this.setupVesselPickerEvents();

    this._syncFlagPickerThumbUrls();
    // Initialize flag picker with Iran flag selected
    this.initializeFlagPickerSelection();
    
    // Initialize radar picker with green radar selected
    this.initializeRadarPickerSelection();
    this.initializeVesselPickerSelection();

    // Media buttons are now handled by MediaManager with proper touch events
    // No need for manual setup here

    // Dev Tools - Force refresh button
    document.getElementById('dev-force-refresh')?.addEventListener('click', (e) => {
      e.preventDefault();
      this.forceRefresh();
    });

    // Dev Tools - Clear cache button
    document.getElementById('dev-clear-cache')?.addEventListener('click', (e) => {
      e.preventDefault();
      this.clearAppCache();
    });

    // Dev Tools - Clear storage button
    document.getElementById('dev-clear-storage')?.addEventListener('click', (e) => {
      e.preventDefault();
      this.clearStorage();
    });

    // Initialize cache status widget
    this.initializeCacheWidget();

    // Prevent context menu on right click for better touch experience
    document.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    // Handle window resize
    window.addEventListener('resize', () => {
      if (this.mapCore) {
        setTimeout(() => {
          this.mapCore.getMap().invalidateSize();
        }, 100);
      }
    });

    // Close all floating panels when the user clicks/taps the map
    if (this.mapCore) {
      this.mapCore.getMap().on('click', () => {
        const lcPanel  = document.getElementById('label-colors-panel');
        const chPanel  = document.getElementById('ch-panel');
        const poiPanel = document.getElementById('poi-panel');
        const lcBtn    = document.getElementById('label-colors-btn');
        const msBtn    = document.getElementById('map-style-btn');
        const poiBtn   = document.getElementById('poi-btn');
        lcPanel  && lcPanel.classList.remove('lcp-open');
        lcBtn    && lcBtn.classList.remove('lcp-active');
        chPanel  && chPanel.classList.remove('ch-panel--open');
        msBtn    && msBtn.classList.remove('ms-active');
        poiPanel && poiPanel.classList.remove('poi-panel--open');
        poiBtn   && poiBtn.classList.remove('poi-active');
        const pmPanel = document.getElementById('pm-panel');
        const pmBtn   = document.getElementById('pm-btn');
        pmPanel  && pmPanel.classList.remove('pm-panel--open');
        pmBtn    && pmBtn.classList.remove('pm-active');
      });
    }

    // Make toolbar draggable with multitouch support
    this.setupDraggableToolbar();
    this._migrateModularPanelFloatState();

    // Label colour picker panel
    this.initializeLabelColorPicker();

    // Map Style panel button
    this.initializeMapStyleBtn();

    // POI / Locations panel button
    this.initializePoiBtn();

    // Preset Manager panel
    this.initializePresetManager();
    // Combined Scene panel (Style + Labels + Presets + Locations + Markers + POI)
    this.initializeScenePanel();

    // Scene panel button (toggle: open when closed, close when open)
    // Match Home / slot pattern: touchend + click on touch devices (capture + debounce avoids double toggle).
    const sceneBtn = document.getElementById('scene-panel-btn');
    const scenePanelEl = document.getElementById('scene-panel');
    if (sceneBtn && scenePanelEl) {
      let sceneToolbarTapAt = 0;
      const onSceneToolbarToggle = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (Date.now() - sceneToolbarTapAt < 450) return;
        sceneToolbarTapAt = Date.now();
        if (scenePanelEl.classList.contains('scene-panel--open')) {
          if (typeof this.closeScenePanel === 'function') this.closeScenePanel();
        } else if (typeof this.openScenePanel === 'function') {
          this.openScenePanel('storymanager');
        }
      };
      ['click', 'touchend'].forEach((ev) => {
        sceneBtn.addEventListener(ev, onSceneToolbarToggle, { passive: false, capture: true });
      });
    }
    // Hide toolbar Scene button when debug pref is off (runs even if DebugPanel UI was not created).
    if (typeof window.applySceneToolbarBtnVisibility === 'function') {
      window.applySceneToolbarBtnVisibility();
    }
    const pmBtn = document.getElementById('pm-btn');
    if (pmBtn) {
      let pmToolbarTapAt = 0;
      const onPmToolbarOpen = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (Date.now() - pmToolbarTapAt < 450) return;
        pmToolbarTapAt = Date.now();
        if (typeof this.openScenePanel === 'function') this.openScenePanel('presets');
      };
      ['click', 'touchend'].forEach((ev) => {
        pmBtn.addEventListener(ev, onPmToolbarOpen, { passive: false, capture: true });
      });
    }
    this.setupModularToolbarSwatches();
    this.setupModularToolbarTabs();
    if (typeof this.syncModularLeftPanelFromState === 'function') {
      this.syncModularLeftPanelFromState();
    }
    this._setBroadcastMode('onair');
  }


  initializeScenePanel() {
    const scenePanel = document.getElementById('scene-panel');
    if (!scenePanel) return;
    const tabBasemap = document.getElementById('scene-tab-basemap');
    const tabScenemaker = document.getElementById('scene-tab-scenemaker');
    const subpaneFills = document.getElementById('scene-subpane-fills');
    const subpanePresets = document.getElementById('scene-subpane-presets');
    if (!tabBasemap || !tabScenemaker || !subpaneFills || !subpanePresets) return;
    const resolveScenePanelTheme = (uiBasemap) => {
      const m = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
      const purpleSat = !!(m && m.scenePanelPurpleThemeForSatellite);
      return (uiBasemap === 'satellite' && purpleSat) ? 'satellite' : 'custom';
    };
    const globeWrap = document.getElementById('scene-mapbox-globe-wrap');
    const globeCb = document.getElementById('scene-mapbox-globe-cb');
    const terrainWrap = document.getElementById('scene-mapbox-terrain-wrap');
    const terrainCb = document.getElementById('scene-mapbox-terrain-cb');
    const syncGlobeProjectionUi = () => {
      if (!globeWrap || !globeCb) return;
      const mapCfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
      const provider = (mapCfg && mapCfg.basemapProvider || 'leaflet').toLowerCase();
      const mc = window.mapCore;
      const show = provider === 'mapbox' && mc && mc._glLayer;
      globeWrap.hidden = !show;
      if (terrainWrap) terrainWrap.hidden = !show;
      if (!show) {
        try { document.body.classList.remove('touch-mapbox-globe'); } catch (_) {}
        return;
      }
      const MC = window.MapCore;
      const wantGlobe = MC && typeof MC.getPreferredMapboxProjection === 'function'
        ? MC.getPreferredMapboxProjection() === 'globe'
        : false;
      globeCb.checked = wantGlobe;
      try { document.body.classList.toggle('touch-mapbox-globe', wantGlobe); } catch (_) {}
      if (terrainCb) {
        try {
          const raw = localStorage.getItem('touch_basemap_settings');
          const p = raw ? JSON.parse(raw) : {};
          const bm = p && p.basemap;
          if (bm && Object.prototype.hasOwnProperty.call(bm, 'terrain3d')) {
            terrainCb.checked = !!bm.terrain3d;
          } else {
            terrainCb.checked = (window.TOUCH_CONFIG?.map?.mapboxTerrain?.enabled !== false);
          }
        } catch (_) {
          terrainCb.checked = (window.TOUCH_CONFIG?.map?.mapboxTerrain?.enabled !== false);
        }
      }
    };
    this._syncGlobeProjectionUi = syncGlobeProjectionUi;
    if (globeCb && !globeCb.dataset.touchGlobeBound) {
      globeCb.dataset.touchGlobeBound = '1';
      globeCb.addEventListener('change', () => {
        const appInst = window.app || window._appInstance;
        if (appInst && typeof appInst._saveBasemapSettings === 'function') appInst._saveBasemapSettings();
        if (window.mapCore && typeof window.mapCore.applyStoredMapboxProjection === 'function') {
          window.mapCore.applyStoredMapboxProjection();
        }
      });
    }
    if (terrainCb && !terrainCb.dataset.touchTerrainBound) {
      terrainCb.dataset.touchTerrainBound = '1';
      terrainCb.addEventListener('change', () => {
        const appInst = window.app || window._appInstance;
        const on = !!terrainCb.checked;
        if (window.mapCore && typeof window.mapCore.setBasemapTerrainUiEnabled === 'function') {
          window.mapCore.setBasemapTerrainUiEnabled(on);
        }
        if (appInst && typeof appInst._saveBasemapSettings === 'function') appInst._saveBasemapSettings();
        if (appInst && typeof appInst._isSceneEditModeActive === 'function' && appInst._isSceneEditModeActive()
          && typeof appInst._markSceneDirty === 'function') {
          appInst._markSceneDirty();
        }
      });
    }
    const showLiveToolbarCb = document.getElementById('scene-show-live-toolbar-markers-cb');
    if (showLiveToolbarCb && !showLiveToolbarCb.dataset.touchShowLiveToolbarBound) {
      showLiveToolbarCb.dataset.touchShowLiveToolbarBound = '1';
      showLiveToolbarCb.addEventListener('change', () => {
        const sm = window.storyManager;
        if (sm && typeof sm.setShowLiveToolbarMarkersFromUi === 'function') {
          sm.setShowLiveToolbarMarkersFromUi(!!showLiveToolbarCb.checked);
        }
      });
    }
    /** Sync #scene-panel data-scene-basemap for CSS: custom → black chrome; satellite → purple only if config. */
    const syncScenePanelBasemapTheme = () => {
      if (!scenePanel) return;
      const ch = window.countryHighlight;
      if (!ch) {
        let fb = scenePanel.dataset.sceneBasemap || 'custom';
        if (fb === 'satellite') fb = resolveScenePanelTheme('satellite');
        else fb = 'custom';
        scenePanel.dataset.sceneBasemap = fb;
        document.documentElement.dataset.sceneBasemap = fb;
        syncGlobeProjectionUi();
        if (typeof this._syncSceneEngineStyleWraps === 'function') this._syncSceneEngineStyleWraps();
        return;
      }
      const internal = (typeof ch._currentBase === 'function') ? ch._currentBase() : ch._currentBase;
      const toAlias = { mb_basemap: 'basemap', mb_satellite: 'satellite', mb_dark: 'dark', mb_light: 'light' };
      const current = internal ? (toAlias[internal] || internal) : 'basemap';
      const theme = resolveScenePanelTheme(current);
      scenePanel.dataset.sceneBasemap = theme;
      // Edit-marker box is fixed on body (not inside #scene-panel); mirror theme for CSS variables.
      document.documentElement.dataset.sceneBasemap = theme;
      syncGlobeProjectionUi();
      if (typeof this._syncSceneEngineStyleWraps === 'function') this._syncSceneEngineStyleWraps();
    };
    this._syncScenePanelBasemapTheme = syncScenePanelBasemapTheme;
    // Pill padding: 0–20, even only (0,2,4,…,20). Used by custom label and marker/label defaults.
    const snapPillPadding = (x) => Math.max(0, Math.min(20, Math.round((Number(x) || 0) / 2) * 2));
    // Label size: 12–48, step 4 (12,16,20,24,28,32,36,40,44,48).
    const snapLabelSize = (x) => Math.min(48, Math.max(12, Math.round((Number(x) || 12) / 4) * 4));
    const updateSceneMakerSaveBar = () => {
      const saveBtn = document.getElementById('scene-maker-btn-save');
      const saveAsBtn = document.getElementById('scene-maker-btn-saveas');
      const dirtyStateEl = document.getElementById('scene-maker-dirty-state');
      const captionEl = document.querySelector('#scene-maker-save-bar .scene-maker-save-bar-caption');
      if (!saveAsBtn) return;
      const sm = window.storyManager;
      const startEdit = document.getElementById('scene-start-edit');
      const meta = typeof this._pmGetEditingMeta === 'function' ? this._pmGetEditingMeta() : null;
      const activeId = sm && typeof sm.getActiveId === 'function' ? sm.getActiveId() : null;
      const sceneCtx = window.__touchStorySceneEdit;
      const deletedSceneDraft = !!(window.__touchDeletedSceneDraft && window.__touchDeletedSceneDraft.storyId);
      const sceneEditMode = !!(sceneCtx && sceneCtx.storyId && sceneCtx.sceneId);
      const needsApplyFirst = !!(startEdit && startEdit.checked && !(meta && meta.id) && !activeId);
      const canWrite = sceneEditMode
        ? true
        : (sm && typeof sm.canWritePresets === 'function' ? sm.canWritePresets() : true);
      const canWriteSaveAs = sm && typeof sm.canWritePresets === 'function' ? sm.canWritePresets() : true;
      const dirty = typeof this._isSceneUnsavedDirty === 'function' && this._isSceneUnsavedDirty();
      if (dirtyStateEl) {
        dirtyStateEl.textContent = dirty ? 'Unsaved changes' : 'All changes saved';
        dirtyStateEl.classList.toggle('scene-maker-dirty-state--dirty', !!dirty);
      }
      if (captionEl) {
        captionEl.textContent = deletedSceneDraft
          ? 'Draft — Save as… only'
          : sceneEditMode
            ? 'Save scene'
            : 'Save preset';
      }
      if (saveBtn) {
        saveBtn.style.display = '';
        saveBtn.hidden = false;
        const saveOff = deletedSceneDraft || needsApplyFirst || !canWrite;
        saveBtn.disabled = saveOff;
        saveBtn.classList.toggle('scene-maker-save-btn--muted', saveOff);
      }
      saveAsBtn.disabled = deletedSceneDraft ? !canWriteSaveAs : needsApplyFirst || !canWrite;
      const clearAllBtn = document.getElementById('pm-clear-all');
      if (clearAllBtn) {
        const presetsPane = document.getElementById('scene-subpane-presets');
        const onPresets = !!(presetsPane && presetsPane.classList.contains('scene-subpane--active'));
        clearAllBtn.hidden = !onPresets;
        if (onPresets) clearAllBtn.removeAttribute('aria-hidden');
        else clearAllBtn.setAttribute('aria-hidden', 'true');
      }
      if (sm && typeof sm.syncLiveToolbarMarkersSceneCheckbox === 'function') {
        sm.syncLiveToolbarMarkersSceneCheckbox();
      }
    };
    this._updateSceneMakerSaveBar = updateSceneMakerSaveBar;
    const syncStorySceneEditMode = () => {
      const ctx = window.__touchStorySceneEdit;
      const inEdit = !!(ctx && ctx.storyId && ctx.sceneId);
      scenePanel.classList.toggle('scene-panel--story-scene-edit', inEdit);
      let head = document.getElementById('scene-story-edit-head');
      if (head) head.remove();
      if (!inEdit) return;
    };
    let _storySceneSelectorsSyncing = false;
    const fetchStoryRowsForSelectors = async () => {
      if (window.__touchStoriesUseDatabase && window.touchBroadcastApi) {
        const r = await window.touchBroadcastApi.listBroadcasts();
        return r.ok && Array.isArray(r.data) ? r.data.map((x) => ({ id: String(x.id), name: String(x.name || x.id) })) : [];
      }
      const r = await fetch('/api/story-bundles', { credentials: 'same-origin', cache: 'no-store' });
      const data = await r.json().catch(() => []);
      return Array.isArray(data) ? data.map((x) => ({ id: String(x.id), name: String(x.name || x.id) })) : [];
    };
    const fetchSceneRowsForSelectors = async (storyId) => {
      if (!storyId) return [];
      if (window.__touchStoriesUseDatabase && window.touchBroadcastApi) {
        const r = await window.touchBroadcastApi.listScenes(storyId);
        return r.ok && Array.isArray(r.data)
          ? r.data.map((x) => ({ id: String(x.id), name: String(x.name || x.id), isHome: !!(x && x.is_home) }))
          : [];
      }
      const r = await fetch('/api/story-bundles/' + encodeURIComponent(storyId) + '/scenes', {
        credentials: 'same-origin',
        cache: 'no-store'
      });
      const data = await r.json().catch(() => []);
      return Array.isArray(data)
        ? data.map((x) => ({
          id: String(x.id),
          name: String(x.name || x.id),
          isHome: false
        }))
        : [];
    };
    const setActiveStoryForSelectors = async (storyId) => {
      if (!storyId) return;
      if (window.__touchStoriesUseDatabase && window.touchBroadcastApi) {
        await window.touchBroadcastApi.setActiveBroadcast(storyId);
        window.__touchActiveBroadcastId = storyId;
        window.__touchActiveStoryId = storyId;
      } else {
        try { localStorage.setItem('touch_active_story_id', storyId); } catch (_) {}
        window.__touchActiveStoryId = storyId;
        window.__touchActiveBroadcastId = null;
      }
    };
    const openSceneFromSelectors = async (storyId, sceneId) => {
      if (!storyId || !sceneId) return;
      const sid = String(storyId || '').trim();
      const scid = String(sceneId || '').trim();
      const sm0 = window.storyManager;
      const activeSceneId = sm0 && typeof sm0.getActiveId === 'function' ? String(sm0.getActiveId() || '').trim() : '';
      const activeStoryId = String(window.__touchActiveBroadcastId || window.__touchActiveStoryId || '').trim();
      // Same scene selected again with no unsaved edits: no-op to avoid unnecessary fade/reapply.
      if (sid && scid && sid === activeStoryId && scid === activeSceneId && !this._isSceneUnsavedDirty()) return;
      let data = null;
      if (window.__touchStoriesUseDatabase && window.touchBroadcastApi) {
        const gr = await window.touchBroadcastApi.getScene(storyId, sceneId);
        if (!gr.ok || !gr.data || typeof gr.data.payload !== 'object') return;
        data = gr.data;
      } else {
        const r = await fetch(
          '/api/story-bundles/' + encodeURIComponent(storyId) + '/scenes/' + encodeURIComponent(sceneId),
          { credentials: 'same-origin', cache: 'no-store' }
        );
        const j = await r.json().catch(() => null);
        if (!r.ok || !j || typeof j.payload !== 'object') return;
        data = j;
      }
      const storySel = document.getElementById('scene-story-select');
      const sceneSel = document.getElementById('scene-scene-select');
      window.__touchStorySceneEdit = {
        storyId: String(storyId),
        storyName: storySel && storySel.selectedOptions && storySel.selectedOptions[0] ? storySel.selectedOptions[0].textContent : String(storyId),
        sceneId: String(sceneId),
        sceneName: sceneSel && sceneSel.selectedOptions && sceneSel.selectedOptions[0] ? sceneSel.selectedOptions[0].textContent : String(data.name || sceneId)
      };
      const sm = window.storyManager;
      if (sm && typeof sm.applyStory === 'function') {
        const merged = Object.assign({}, data.payload, { id: sceneId, name: data.name || sceneId });
        const homeId = typeof sm.getHomeDefault === 'function' ? String(sm.getHomeDefault() || '') : '';
        const preserveLiveMapboxTilt = !homeId || String(sceneId) !== homeId;
        await this._withSceneDirtyMuted(() =>
          sm.applyStory(sceneId, {
            preloadedStory: merged,
            preserveLiveMapboxTilt,
            keepCurrentBasemap: this._isStoryBasemapLockEnabled()
          })
        , 2200);
        // Scene switch is a load operation, not an edit. Keep dirty state clean after apply.
        this._clearSceneDirty();
        // Keep toolbar slot highlight in sync with Scene Maker selectors.
        try {
          if (typeof sm.loadSlots === 'function') await sm.loadSlots();
          const slots = typeof sm.getSlots === 'function' ? sm.getSlots() : [];
          const hit = Array.isArray(slots)
            ? slots.find((s) => s && String(s.storyId || '') === String(sceneId || ''))
            : null;
          const slotN = hit && hit.slot ? Number(hit.slot) : null;
          if (typeof this._refreshSlotIndicators === 'function') this._refreshSlotIndicators(slotN);
          if (this.buttonManager && typeof this.buttonManager.setActiveButton === 'function') {
            const slotBtn = slotN
              ? document.querySelector('#location-slot-buttons .location-btn[data-slot="' + String(slotN) + '"]')
              : null;
            if (slotBtn) this.buttonManager.setActiveButton('location', slotBtn);
          }
          this._sceneLoadSource = 'library';
        } catch (_) {}
      }
      this._notifySceneContextChanged();
    };
    const syncStorySceneSelectors = async () => {
      const wrap = document.getElementById('scene-story-scene-selectors');
      const storySel = document.getElementById('scene-story-select');
      const sceneSel = document.getElementById('scene-scene-select');
      if (!wrap || !storySel || !sceneSel) return;
      _storySceneSelectorsSyncing = true;
      try {
        const stories = await fetchStoryRowsForSelectors();
        const activeStoryId = (window.__touchStorySceneEdit && window.__touchStorySceneEdit.storyId)
          || window.__touchActiveBroadcastId
          || window.__touchActiveStoryId
          || (stories[0] && stories[0].id)
          || '';
        storySel.innerHTML = stories.map((s) => '<option value="' + String(s.id) + '">' + String(s.name) + '</option>').join('');
        storySel.value = activeStoryId;
        const scenes = await fetchSceneRowsForSelectors(activeStoryId);
        const smSel = window.storyManager;
        const mapSceneId = smSel && typeof smSel.getActiveId === 'function'
          ? String(smSel.getActiveId() || '').trim()
          : '';
        const ctxSceneId = (window.__touchStorySceneEdit && window.__touchStorySceneEdit.sceneId)
          ? String(window.__touchStorySceneEdit.sceneId).trim()
          : '';
        const sceneIdInList = (id) => !!(id && scenes.some((s) => String(s.id) === String(id)));
        const draftRef = window.__touchDeletedSceneDraft;
        const storyDraftDelete =
          draftRef &&
          String(draftRef.storyId || '').trim() === String(activeStoryId || '').trim();
        let activeSceneId = '';
        if (!storyDraftDelete) {
          if (sceneIdInList(mapSceneId)) activeSceneId = mapSceneId;
          else if (sceneIdInList(ctxSceneId)) activeSceneId = ctxSceneId;
          else if (scenes[0] && scenes[0].id) activeSceneId = String(scenes[0].id);
        }
        const sceneOpts = scenes
          .map((s) => '<option value="' + String(s.id) + '">' + String(s.name) + '</option>')
          .join('');
        if (storyDraftDelete) {
          sceneSel.innerHTML =
            '<option value="">Draft — scene removed (use Save as…)</option>' + sceneOpts;
          sceneSel.value = '';
          const sOpt0 = storySel.selectedOptions && storySel.selectedOptions[0];
          window.__touchStorySceneEdit = {
            storyId: String(activeStoryId),
            storyName: sOpt0 ? String(sOpt0.textContent || '').trim() : String(activeStoryId),
            sceneId: '',
            sceneName: ''
          };
        } else {
          sceneSel.innerHTML = sceneOpts;
          sceneSel.value = activeSceneId;
        }
        wrap.hidden = false;
        // If the map already shows this scene (e.g. after Story Manager → Set active) but __touchStorySceneEdit
        // was cleared, align edit context + clear stray "dirty" from pan/zoom moveend without a full reload.
        const sm = window.storyManager;
        const sid = String(storySel.value || '').trim();
        const scid = String(sceneSel.value || '').trim();
        const onMap = sm && typeof sm.getActiveId === 'function' ? sm.getActiveId() : null;
        if (!storyDraftDelete && sid && scid && onMap != null && String(onMap) === scid) {
          const sOpt = storySel.selectedOptions && storySel.selectedOptions[0];
          const cOpt = sceneSel.selectedOptions && sceneSel.selectedOptions[0];
          window.__touchStorySceneEdit = {
            storyId: sid,
            storyName: sOpt ? String(sOpt.textContent || '').trim() : sid,
            sceneId: scid,
            sceneName: cOpt ? String(cOpt.textContent || '').trim() : scid
          };
          this._withSceneDirtyMuted(() => this._clearSceneDirty(), 1500);
        }
        this._updateStorySceneActiveIndicator();
      } finally {
        _storySceneSelectorsSyncing = false;
      }
    };
    this.refreshStorySceneSelectors = () => syncStorySceneSelectors();
    const storySelEl = document.getElementById('scene-story-select');
    const sceneSelEl = document.getElementById('scene-scene-select');
    if (storySelEl) {
      storySelEl.addEventListener('change', async () => {
        if (_storySceneSelectorsSyncing) return;
        try {
          window.__touchDeletedSceneDraft = null;
        } catch (_) {}
        const sid = storySelEl.value;
        await setActiveStoryForSelectors(sid);
        window.__touchStorySceneEdit = null;
        await syncStorySceneSelectors();
        this._updateStorySceneActiveIndicator();
        this._notifySceneContextChanged();
      });
    }
    if (sceneSelEl) {
      sceneSelEl.addEventListener('change', async () => {
        if (_storySceneSelectorsSyncing) return;
        const scidRaw = String(sceneSelEl.value || '').trim();
        if (scidRaw) {
          try {
            window.__touchDeletedSceneDraft = null;
          } catch (_) {}
        }
        const sid = storySelEl ? storySelEl.value : '';
        const scid = sceneSelEl.value;
        if (!scidRaw) {
          this._updateStorySceneActiveIndicator();
          if (typeof this._updateSceneMakerSaveBar === 'function') this._updateSceneMakerSaveBar();
          return;
        }
        await openSceneFromSelectors(sid, scid);
        this._updateStorySceneActiveIndicator();
        this._notifySceneContextChanged();
        switchTo('scenemaker', 'fills');
      });
    }
    const switchToSubTab = (subTabName) => {
      if (subTabName === 'presets' || subTabName === 'export') {
        subTabName = 'fills';
      }
      tabScenemaker.querySelectorAll('.scene-subtab').forEach(t => t.classList.remove('scene-subtab--active'));
      tabScenemaker.querySelectorAll('.scene-subpane').forEach(p => p.classList.remove('scene-subpane--active'));
      const subBtn = tabScenemaker.querySelector('.scene-subtab[data-subtab="' + subTabName + '"]');
      const subPane = tabScenemaker.querySelector('.scene-subpane[data-subpane="' + subTabName + '"]');
      if (subBtn) subBtn.classList.add('scene-subtab--active');
      if (subPane) subPane.classList.add('scene-subpane--active');
      if (subTabName === 'markers') {
        const sm = window.storyManager || window.StoryManager;
        if (sm && typeof sm.setMarkersTabActive === 'function') sm.setMarkersTabActive(true);
        if (typeof this._syncMarkerAndLabelStylesUI === 'function') this._syncMarkerAndLabelStylesUI();
      } else {
        const sm = window.storyManager || window.StoryManager;
        if (sm && typeof sm.setMarkersTabActive === 'function') sm.setMarkersTabActive(false);
        if (sm && typeof sm.closeEditMarkerBox === 'function') sm.closeEditMarkerBox();
      }
      if (subTabName === 'presets') {
        if (typeof this._pmRefresh === 'function') this._pmRefresh();
        this._pmUpdateSaveButtonLabel();
      }
      if (subTabName === 'export') {
        if (typeof this._pmRefresh === 'function') this._pmRefresh();
      }
      const saveBarWrapSub = document.getElementById('scene-panel-save-bar-wrap');
      if (saveBarWrapSub) saveBarWrapSub.style.display = subTabName === 'export' ? 'none' : '';
      if (typeof this._updateSceneMakerSaveBar === 'function') this._updateSceneMakerSaveBar();
    };
    const switchTo = (tabName, subTabName) => {
      if (tabName === 'fills' || tabName === 'markers' || tabName === 'presets' || tabName === 'export') {
        switchTo('scenemaker', tabName);
        return;
      }
      this._scenePanelActiveTab = tabName;
      scenePanel.querySelectorAll('.scene-tab').forEach(t => t.classList.remove('scene-tab--active'));
      scenePanel.querySelectorAll('.scene-tab-pane').forEach(p => p.classList.remove('scene-tab-pane--active'));
      const tabBtn = scenePanel.querySelector('.scene-tab[data-tab="' + tabName + '"]');
      const pane = scenePanel.querySelector('.scene-tab-pane[data-pane="' + tabName + '"]');
      if (tabBtn) tabBtn.classList.add('scene-tab--active');
      if (pane) pane.classList.add('scene-tab-pane--active');
      if (tabName === 'basemap') {
        const row = document.getElementById('scene-basemap-row');
        const ch = window.countryHighlight;
        const internal = ch && (ch._currentBase || (typeof ch._currentBase === 'function' ? ch._currentBase() : null));
        const toAlias = { mb_basemap: 'basemap', mb_satellite: 'satellite', mb_dark: 'dark', mb_light: 'light' };
        const current = internal ? (toAlias[internal] || internal) : 'basemap';
        if (row) {
          row.querySelectorAll('.scene-base-btn').forEach(b => b.classList.remove('scene-base-btn--active'));
          const one = row.querySelector('.scene-base-btn[data-base="' + current + '"]');
          if (one) one.classList.add('scene-base-btn--active');
        }
        if (typeof this._syncSceneGreyscaleAvailability === 'function') {
          this._syncSceneGreyscaleAvailability(current);
        }
        if (typeof this._syncGlobeProjectionUi === 'function') this._syncGlobeProjectionUi();
        if (typeof this._syncSceneEngineStyleWraps === 'function') this._syncSceneEngineStyleWraps();
        if (typeof this._populateSceneMapboxStyleSelect === 'function') this._populateSceneMapboxStyleSelect();
      }
      if (tabName === 'scenemaker') {
        syncStorySceneSelectors().catch(() => {});
        const sub = subTabName || 'fills';
        switchToSubTab(sub);
        const firstScenemakerThisPanel = !this._sceneScenemakerVisitedThisPanel;
        this._sceneScenemakerVisitedThisPanel = true;
        // Opening Scene Maker after refresh/home load is not an edit action.
        // Keep dirty state clean until the user actually changes map/scene controls.
        if (firstScenemakerThisPanel && !window.__touchStorySceneEdit) {
          this._withSceneDirtyMuted(() => this._clearSceneDirty(), 800);
        }
        Promise.resolve()
          .then(() => syncSceneStartStateOnOpen({ isFirstScenemakerOpen: firstScenemakerThisPanel }))
          .catch(() => {});
      }
      if (tabName === 'storymanager' && window.storyBundleManager && typeof window.storyBundleManager.refreshList === 'function') {
        syncStorySceneEditMode();
        window.storyBundleManager.refreshList();
      }
      if (tabName === 'mediamanager' && window.mediaManager && typeof window.mediaManager.refreshPanel === 'function') {
        window.mediaManager.refreshPanel().catch(() => {});
      }
      if (tabName !== 'scenemaker') {
        const wrap = document.getElementById('scene-story-scene-selectors');
        if (wrap) wrap.hidden = true;
      }
      const saveBarWrap = document.getElementById('scene-panel-save-bar-wrap');
      if (saveBarWrap) {
        if (tabName === 'storymanager') {
          saveBarWrap.style.display = '';
        } else if (tabName === 'scenemaker') {
          const subBtn = tabScenemaker.querySelector('.scene-subtab.scene-subtab--active');
          const sub = subBtn && subBtn.getAttribute('data-subtab');
          saveBarWrap.style.display = sub === 'export' ? 'none' : '';
        } else {
          saveBarWrap.style.display = 'none';
        }
      }
      this._updateStorySceneActiveIndicator();
      syncStorySceneEditMode();
      syncScenePanelBasemapTheme();
      if (typeof this._updateSceneMakerSaveBar === 'function') this._updateSceneMakerSaveBar();
    };
    const syncSceneStartStateOnOpen = async (opts) => {
      const isFirstScenemakerOpen = !opts || opts.isFirstScenemakerOpen !== false;
      const sm = window.storyManager;
      const startNew = document.getElementById('scene-start-new');
      const startEdit = document.getElementById('scene-start-edit');
      const presetPickWrap = document.getElementById('scene-preset-pick-wrap');
      const presetSelect = document.getElementById('scene-load-preset');
      if (!startNew || !startEdit || !presetPickWrap || !presetSelect) return;

      if (!isFirstScenemakerOpen) {
        if (typeof this._syncScenePresetPickerFromMap === 'function') {
          try { await this._syncScenePresetPickerFromMap(); } catch (_) {}
        }
        if (typeof this._updateSceneActivePresetStatus === 'function') this._updateSceneActivePresetStatus();
        if (typeof this._updateSceneMakerSaveBar === 'function') this._updateSceneMakerSaveBar();
        if (typeof this._updateSceneWorkflowStatus === 'function') this._updateSceneWorkflowStatus();
        return;
      }

      if (sm && typeof sm.loadHomeDefault === 'function') {
        try { await sm.loadHomeDefault(); } catch (_) { /* use cache */ }
      }

      const activeId = sm && typeof sm.getActiveId === 'function' ? sm.getActiveId() : null;

      if (activeId) {
        startNew.checked = false;
        startEdit.checked = true;
        presetPickWrap.style.display = 'block';
        if (typeof this._pmPopulateScenePresetSelect === 'function') {
          await this._pmPopulateScenePresetSelect(presetSelect);
        }
        presetSelect.value = activeId;
        let editingName = activeId;
        if (sm) {
          const list = sm.getList && sm.getList().length ? sm.getList() : await sm.loadList();
          const meta = Array.isArray(list) ? list.find(m => m.id === activeId) : null;
          editingName = (meta && meta.name) || activeId;
        }
        if (typeof this._pmSetEditing === 'function') this._pmSetEditing(activeId, editingName);
      } else {
        startNew.checked = true;
        startEdit.checked = false;
        presetPickWrap.style.display = 'none';
        presetSelect.value = '';
        if (typeof this._pmClearEditing === 'function') this._pmClearEditing();
        this._withSceneDirtyMuted(() => this._clearPresetStoryContentOnly());
        if (typeof this._pmRefresh === 'function') this._pmRefresh();
      }
      if (typeof this._updateSceneWorkflowStatus === 'function') this._updateSceneWorkflowStatus();
      this._clearSceneDirty();
      if (typeof this._updateSceneActivePresetStatus === 'function') this._updateSceneActivePresetStatus();
    };

    const openScenePanel = (tabName) => {
      if (typeof this._ensureStoryWorkspaceLayoutClassFromUrl === 'function') {
        this._ensureStoryWorkspaceLayoutClassFromUrl();
      }
      movePanels();
      scenePanel.style.left = '';
      scenePanel.style.top = '';
      scenePanel.style.right = '';
      scenePanel.style.bottom = '';
      document.documentElement.classList.add('scene-panel-open');
      scenePanel.classList.add('scene-panel--open');
      scenePanel.classList.add('scene-panel--edit-mode'); // Always edit mode when panel is open
      this._sceneScenemakerVisitedThisPanel = false;
      const tab = tabName || 'storymanager';
      let mapped = (tab === 'style' || tab === 'labels')
        ? 'basemap'
        : (tab === 'presets'
          ? ['scenemaker', 'presets']
          : (tab === 'poi' || tab === 'markers' ? ['scenemaker', 'markers'] : (tab === 'storymanager' || tab === 'story' ? 'storymanager' : tab)));
      if (window.__touchStorySceneEdit) mapped = ['scenemaker', 'fills'];
      if (Array.isArray(mapped)) switchTo(mapped[0], mapped[1]);
      else switchTo(mapped);
      if (typeof this._syncMapLayoutForScenePanel === 'function') this._syncMapLayoutForScenePanel();
      document.getElementById('map-style-btn')?.classList.add('ms-active');
      document.getElementById('label-colors-btn')?.classList.add('lcp-active');
      document.getElementById('pm-btn')?.classList.add('pm-active');
      document.getElementById('poi-btn')?.classList.add('poi-active');
      this._setBroadcastMode('offline');
      // Off-air prewarm: keeps your most common Gulf presets' Mapbox tiles hot in sw.js.
      // Ensure we never leak an unhandled promise rejection.
      this._maybePrewarmMapboxStyleTilesOffAir().catch(() => {});
      this._updateSceneEditToolbarLock();
      if (typeof this._updateSceneMakerSaveBar === 'function') this._updateSceneMakerSaveBar();
    };
    const closeScenePanel = () => {
      const finishClose = () => {
        const wasSceneEditWorkspace = document.documentElement.classList.contains('touch-layout-scene-edit');
        const visitedSceneMakerThisPanel = !!this._sceneScenemakerVisitedThisPanel;
        document.documentElement.classList.remove('scene-panel-open');
        scenePanel.style.left = '';
        scenePanel.style.top = '';
        scenePanel.style.right = '';
        scenePanel.style.bottom = '';
        this._clearSceneDirty();
        scenePanel.classList.remove('scene-panel--open');
        document.getElementById('map-style-btn')?.classList.remove('ms-active');
        document.getElementById('label-colors-btn')?.classList.remove('lcp-active');
        document.getElementById('pm-btn')?.classList.remove('pm-active');
        document.getElementById('poi-btn')?.classList.remove('poi-active');
        const chPanel = document.getElementById('ch-panel');
        chPanel?.classList.remove('ch-panel--open');
        if (chPanel && chPanel.parentNode !== document.body) document.body.appendChild(chPanel);
        document.getElementById('label-colors-panel')?.classList.remove('lcp-open');
        document.getElementById('pm-panel')?.classList.remove('pm-panel--open');
        document.getElementById('poi-panel')?.classList.remove('poi-panel--open');
        if (window.countryHighlight && typeof window.countryHighlight.setActive === 'function') {
          window.countryHighlight.setActive(false);
        }
        const sm = window.storyManager || window.StoryManager;
        if (sm && typeof sm.setMarkersTabActive === 'function') sm.setMarkersTabActive(false);
        if (sm && typeof sm.closeEditMarkerBox === 'function') sm.closeEditMarkerBox();
        this._sceneScenemakerVisitedThisPanel = false;
        window.__touchStorySceneEdit = null;
        syncStorySceneEditMode();
        this._setBroadcastMode('onair');
        this._updateSceneEditToolbarLock();
        if (typeof this._syncMapLayoutForScenePanel === 'function') this._syncMapLayoutForScenePanel();
        // Story workspace (?layout=scene-edit) or Scene Maker tab visit: closing → Ready to Present (Live + power bar).
        let accountBgClose = false;
        try {
          accountBgClose = new URLSearchParams(window.location.search || '').get('account_bg') === '1';
        } catch (_) {}
        const enterPresentationAfterScenePanel =
          (wasSceneEditWorkspace || visitedSceneMakerThisPanel) &&
          !this._plainMapExploreEntry &&
          !accountBgClose;
        if (enterPresentationAfterScenePanel) {
          try {
            sessionStorage.setItem('touch_present_from_home', '1');
            document.body.classList.add('touch-presentation-from-home');
            document.documentElement.classList.remove('touch-layout-scene-edit');
          } catch (_) {}
          try {
            if (typeof window.TOUCH_syncModularScenesSlotDom === 'function') window.TOUCH_syncModularScenesSlotDom();
          } catch (_) {}
          try {
            if (typeof this._refreshPresentationExitStoryLabel === 'function') this._refreshPresentationExitStoryLabel();
          } catch (_) {}
          try {
            if (typeof this._renderToolbarActiveStoryScenes === 'function') this._renderToolbarActiveStoryScenes().catch(() => {});
          } catch (_) {}
          try {
            const u = new URL(window.location.href);
            let changed = false;
            if (u.searchParams.get('layout') === 'scene-edit') {
              u.searchParams.delete('layout');
              changed = true;
            }
            if (u.searchParams.get('scene') === '1') {
              u.searchParams.delete('scene');
              changed = true;
            }
            if (changed) {
              window.history.replaceState({}, '', u.pathname + (u.search || '') + (u.hash || ''));
            }
          } catch (_) {}
          try {
            if (typeof this._initPresentationExitBar === 'function') this._initPresentationExitBar();
          } catch (_) {}
          try {
            if (typeof this._initMapExploreHomeBar === 'function') this._initMapExploreHomeBar();
          } catch (_) {}
          try {
            const app = this;
            if (typeof app.updateZoomControlsPosition === 'function') {
              requestAnimationFrame(() => app.updateZoomControlsPosition());
            }
          } catch (_) {}
        }
      };
      const doClose = () => {
        const lockStoryBasemap = (typeof this._isStoryBasemapLockEnabled === 'function')
          ? this._isStoryBasemapLockEnabled()
          : true;
        // 1. Autosave: persist BASEMAP form state (labels, basemap type, etc.) so it survives close.
        if (typeof this._saveBasemapSettings === 'function') this._saveBasemapSettings();
        // 2. In locked-story mode, enforce shared basemap from persisted settings.
        if (lockStoryBasemap) {
          this._withSceneDirtyMuted(() => {
            if (typeof this._applyBasemapStyleFromStorage === 'function') this._applyBasemapStyleFromStorage();
          });
        }
        // 3. Active preset: re-apply it so map matches saved story + BASEMAP. No active preset: go Home (or fresh default)
        //    so draft fills/markers from "new scene" are cleared when the panel closes.
        const sm = window.storyManager || window.StoryManager;
        const sceneCtx = window.__touchStorySceneEdit;
        const activeId = sm && typeof sm.getActiveId === 'function' ? sm.getActiveId() : null;
        const afterMap = () => {
          if (lockStoryBasemap && typeof this._applyBasemapStyleFromStorage === 'function') {
            this._applyBasemapStyleFromStorage();
          }
          finishClose();
        };
        if (sceneCtx && sceneCtx.storyId && sceneCtx.sceneId && typeof openSceneFromSelectors === 'function') {
          // In scene-edit mode, re-apply the persisted scene payload (not legacy preset cache)
          // so newly saved markers/fills remain visible immediately after closing.
          openSceneFromSelectors(String(sceneCtx.storyId), String(sceneCtx.sceneId)).then(afterMap).catch(() => {
            if (activeId && sm && typeof sm.applyStory === 'function') sm.applyStory(activeId).then(afterMap).catch(finishClose);
            else finishClose();
          });
        } else if (activeId && sm && typeof sm.applyStory === 'function') {
          sm.applyStory(activeId).then(afterMap).catch(finishClose);
        } else if (typeof this._applyHomeOrFreshView === 'function') {
          this._applyHomeOrFreshView().then(afterMap).catch(finishClose);
        } else {
          finishClose();
        }
      };
      const tryClose = async () => {
        if (!this._isSceneUnsavedDirty()) { doClose(); return; }
        if (!this._hasAnyStoriesInLibrary()) { doClose(); return; }
        const saveTarget = typeof this._resolvePresetSaveTarget === 'function' ? this._resolvePresetSaveTarget() : null;
        const sceneCtx = window.__touchStorySceneEdit;
        const storySel = document.getElementById('scene-story-select');
        const sceneSel = document.getElementById('scene-scene-select');
        const sm = window.storyManager;
        const onMapSceneId = sm && typeof sm.getActiveId === 'function' ? String(sm.getActiveId() || '').trim() : '';
        const hasActiveStoryAndSceneOnMap = !!(
          onMapSceneId &&
          (window.__touchActiveBroadcastId || window.__touchActiveStoryId)
        );
        const hasSelectorSceneTarget = !!(
          storySel &&
          sceneSel &&
          String(storySel.value || '').trim() &&
          String(sceneSel.value || '').trim()
        );
        const canSaveSceneDirect = !!(
          window.storyBundleManager &&
          typeof window.storyBundleManager.saveCurrentEditedSceneFromMap === 'function' &&
          (
            (sceneCtx && sceneCtx.storyId && sceneCtx.sceneId) ||
            hasSelectorSceneTarget ||
            hasActiveStoryAndSceneOnMap
          )
        );
        const canSaveOverwrite = !!saveTarget || canSaveSceneDirect;
        const action = await this._showUnsavedSceneModal({ canSaveOverwrite });
        if (action === 'cancel') return;
        if (action === 'discard') { doClose(); return; }
        if (!sm) return;
        if (action === 'save' && canSaveSceneDirect) {
          const saved = await window.storyBundleManager.saveCurrentEditedSceneFromMap();
          if (saved && saved.ok) {
            this._clearSceneDirty();
            if (typeof this._showPresetSavedToast === 'function') {
              this._showPresetSavedToast(this._resolveActiveSceneLabel('Scene'), 'updated');
            }
            doClose();
          } else {
            alert('Save failed: ' + ((saved && saved.error) || 'Could not save scene'));
          }
          return;
        }
        if (action === 'save' && saveTarget) {
          const activeNow = sm.getActiveId && sm.getActiveId();
          const overwriteId = (activeNow != null && String(activeNow).trim() !== '')
            ? String(activeNow).trim()
            : String(saveTarget.id || '').trim();
          if (!overwriteId) {
            alert(this._t('noActivePresetOnMap'));
            return;
          }
          const story = await sm.captureState(saveTarget.name, overwriteId);
          if (story) {
            this._clearSceneDirty();
            if (typeof this._showPresetSavedToast === 'function') {
              this._showPresetSavedToast(story.name || saveTarget.name, 'updated');
            }
            doClose();
          } else {
            alert(this._formatPresetSaveFailureMessage(sm));
          }
          return;
        }
        if (action === 'saveas') {
          this._pmShowSaveModal(null, () => {
            this._clearSceneDirty();
            doClose();
          });
        }
      };
      tryClose();
    };
    // Bind so close works when invoked from button (this would otherwise be undefined)
    const boundCloseScenePanel = closeScenePanel.bind(this);
    scenePanel.querySelectorAll('.scene-tab').forEach(btn => {
      btn.addEventListener('click', () => switchTo(btn.dataset.tab));
    });
    tabScenemaker.querySelectorAll('.scene-subtab').forEach(btn => {
      btn.addEventListener('click', () => switchToSubTab(btn.dataset.subtab));
    });
    const handleCloseClick = (e) => {
      const closeBtn = document.getElementById('scene-panel-close');
      const hit = closeBtn && (e.target === closeBtn || (e.target && typeof e.target.closest === 'function' && e.target.closest('#scene-panel-close')));
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      boundCloseScenePanel();
    };
    // Delegate from body so close is reliable (e.g. touch, panel moved in DOM)
    document.body.addEventListener('click', handleCloseClick, true);
    document.body.addEventListener('touchend', handleCloseClick, { capture: true, passive: false });
    // Direct listener on the button as fallback
    const closeBtnEl = document.getElementById('scene-panel-close');
    if (closeBtnEl) {
      closeBtnEl.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); boundCloseScenePanel(); });
      closeBtnEl.addEventListener('touchend', (e) => { e.preventDefault(); e.stopPropagation(); boundCloseScenePanel(); }, { passive: false });
    }
    this.openScenePanel = openScenePanel;
    this.closeScenePanel = boundCloseScenePanel;
    this.switchScenePanelTab = switchTo;
    if (window.storyBundleManager && typeof window.storyBundleManager.init === 'function') {
      window.storyBundleManager.init(this);
    }
    try {
      if (typeof this._renderToolbarActiveStoryScenes === 'function') {
        setTimeout(() => this._renderToolbarActiveStoryScenes().catch(() => {}), 0);
      }
    } catch (_) {}
    try {
      const qs = new URLSearchParams(window.location.search || '');
      const wantScene = qs.get('scene') === '1' || qs.get('panel') === 'scene';
      if (wantScene && typeof this.openScenePanel === 'function') {
        const tab = String(qs.get('sceneTab') || 'storymanager').toLowerCase();
        setTimeout(() => {
          try {
            this.openScenePanel(tab);
          } catch (_) {}
        }, 0);
      }
      if (qs.get('layout') === 'scene-edit') {
        const dohaMs = 1200;
        setTimeout(() => {
          try {
            const mc = this.mapCore;
            if (mc && typeof mc.flyToLocation === 'function') {
              mc.flyToLocation(25.285, 51.531, 11.25);
            }
          } catch (_) {}
        }, dohaMs);
      }
    } catch (_) {}
    document.getElementById('scene-maker-btn-saveas')?.addEventListener('click', () => {
      if (typeof this._pmShowSaveModal === 'function') this._pmShowSaveModal(null);
    });
    // Tab 1 Basemap: wire scene-basemap-row buttons to switchBasemap + persist as default
    const basemapRow = document.getElementById('scene-basemap-row');
    const lockStoryBasemapCb = document.getElementById('scene-lock-story-basemap-cb');
    const STORY_BASEMAP_LOCK_KEY = 'touch_story_basemap_lock';
    const isStoryBasemapLockEnabled = () => {
      try {
        const raw = localStorage.getItem(STORY_BASEMAP_LOCK_KEY);
        if (raw === 'true') return true;
        if (raw === 'false') return false;
      } catch (_) {}
      if (lockStoryBasemapCb) return !!lockStoryBasemapCb.checked;
      const st = window.TOUCH_CONFIG && window.TOUCH_CONFIG.stories;
      if (st && typeof st.lockBasemapPerStory === 'boolean') return !!st.lockBasemapPerStory;
      return false;
    };
    if (lockStoryBasemapCb) {
      lockStoryBasemapCb.checked = isStoryBasemapLockEnabled();
      lockStoryBasemapCb.addEventListener('change', () => {
        try { localStorage.setItem(STORY_BASEMAP_LOCK_KEY, lockStoryBasemapCb.checked ? 'true' : 'false'); } catch (_) {}
      });
    }
    const toAlias = { mb_basemap: 'basemap', mb_satellite: 'satellite', mb_dark: 'dark', mb_light: 'light' };
    const syncSceneBasemapRowFromCh = () => {
      const ch = window.countryHighlight;
      if (!basemapRow || !ch) return;
      const internal = (typeof ch._currentBase === 'function') ? ch._currentBase() : ch._currentBase;
      const current = internal ? (toAlias[internal] || internal) : 'basemap';
      basemapRow.querySelectorAll('.scene-base-btn').forEach(b => b.classList.remove('scene-base-btn--active'));
      const one = basemapRow.querySelector('.scene-base-btn[data-base="' + current + '"]');
      if (one) one.classList.add('scene-base-btn--active');
      syncScenePanelBasemapTheme();
    };
    /** Sync basemap buttons + panel theme from intent (not ch._currentBase — switchBasemap updates base async on style load). */
    const syncSceneBasemapRowFromType = (type) => {
      if (!basemapRow) return;
      void type;
      const want = 'basemap';
      basemapRow.querySelectorAll('.scene-base-btn').forEach(b => b.classList.remove('scene-base-btn--active'));
      const one = basemapRow.querySelector('.scene-base-btn[data-base="' + want + '"]');
      if (one) one.classList.add('scene-base-btn--active');
      const sp = document.getElementById('scene-panel');
      const theme = resolveScenePanelTheme(want);
      if (sp) sp.dataset.sceneBasemap = theme;
      document.documentElement.dataset.sceneBasemap = theme;
      try { localStorage.setItem('touch_default_basemap', want); } catch (_) {}
    };
    this._syncSceneBasemapRowFromType = syncSceneBasemapRowFromType;
    this._syncSceneBasemapRowFromCh = syncSceneBasemapRowFromCh;

    const BASEMAP_LS_KEY = 'touch_basemap_settings';
    const resolveBasemapEngine = () =>
      window.MapCore && typeof window.MapCore.getEffectiveBasemapProvider === 'function'
        ? window.MapCore.getEffectiveBasemapProvider()
        : 'leaflet';
    const mergeBasemapLocal = (partialBasemap) => {
      try {
        const raw = localStorage.getItem(BASEMAP_LS_KEY);
        const o = raw ? JSON.parse(raw) : {};
        const base = o && typeof o === 'object' ? o : {};
        const bm0 = base.basemap && typeof base.basemap === 'object' ? base.basemap : {};
        const nextBm = { ...bm0, ...partialBasemap };
        if (partialBasemap && Object.prototype.hasOwnProperty.call(partialBasemap, 'mapboxStyleUrl')
          && (partialBasemap.mapboxStyleUrl == null || String(partialBasemap.mapboxStyleUrl).trim() === '')) {
          delete nextBm.mapboxStyleUrl;
          delete nextBm.basemapUri;
        }
        if (partialBasemap && Object.prototype.hasOwnProperty.call(partialBasemap, 'basemapUri')
          && (partialBasemap.basemapUri == null || String(partialBasemap.basemapUri).trim() === '')) {
          delete nextBm.basemapUri;
          delete nextBm.mapboxStyleUrl;
        }
        if (partialBasemap && Object.prototype.hasOwnProperty.call(partialBasemap, 'basemapName')
          && (partialBasemap.basemapName == null || String(partialBasemap.basemapName).trim() === '')) {
          delete nextBm.basemapName;
          delete nextBm.basemapStyleName;
        }
        if (partialBasemap && Object.prototype.hasOwnProperty.call(partialBasemap, 'basemapStyleName')
          && (partialBasemap.basemapStyleName == null || String(partialBasemap.basemapStyleName).trim() === '')) {
          delete nextBm.basemapStyleName;
          delete nextBm.basemapName;
        }
        if (partialBasemap && Object.prototype.hasOwnProperty.call(partialBasemap, 'basemapProvider')
          && (partialBasemap.basemapProvider == null || String(partialBasemap.basemapProvider).trim() === '')) {
          delete nextBm.basemapProvider;
        }
        const MCm = window.MapCore;
        if (MCm && typeof MCm.syncBasemapCanonicalFields === 'function') {
          MCm.syncBasemapCanonicalFields(nextBm);
        }
        localStorage.setItem(BASEMAP_LS_KEY, JSON.stringify({ ...base, basemap: nextBm }));
      } catch (_) {}
    };

    const readAtlasHomeBasemapStyleItems = () => {
      try {
        const d = window.__ATLAS_HOME_BASEMAP_STYLES_DOC__;
        if (d && d.version === 2 && Array.isArray(d.items)) {
          return d.items.filter((it) => it && !it.hidden && String(it.url || '').trim());
        }
      } catch (_) {}
      return [];
    };

    const syncAtlasHomePresetUrlForSceneBase = (_sceneBase, url) => {
      const u = String(url || '').trim();
      if (!u) return;
      try {
        const d = window.__ATLAS_HOME_BASEMAP_STYLES_DOC__;
        if (!d || d.version !== 2 || !Array.isArray(d.items)) return;
        let it = d.selectedId ? d.items.find((x) => x && x.id === d.selectedId) : null;
        if (!it) it = d.items.find((x) => x && String(x.id || '').indexOf('bm_') === 0);
        if (!it) it = d.items[0];
        if (!it) return;
        it.url = u;
        it.modified = Date.now();
        const doc = {
          version: 2,
          selectedId: d.selectedId || '',
          items: d.items
        };
        if (typeof window.__ATLAS_HOME_SAVE_BASEMAP_STYLES_DOC__ === 'function') {
          window.__ATLAS_HOME_SAVE_BASEMAP_STYLES_DOC__(doc);
        } else {
          const putUrl =
            typeof window !== 'undefined' && window.__ATLAS_STORIES_USE_DATABASE__ === true
              ? '/api/user/home-basemap-styles'
              : '/api/project/basemap-styles';
          fetch(putUrl, {
            method: 'PUT',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ document: doc })
          }).catch(() => {});
        }
      } catch (_) {}
    };

    const getActiveSceneBasemapBase = () => 'basemap';

    const getActiveSceneBasemapSlot = () => {
      const base = getActiveSceneBasemapBase();
      return window.MapCore && typeof window.MapCore.esriSlotFromSceneBase === 'function'
        ? window.MapCore.esriSlotFromSceneBase(base)
        : 'basemap';
    };

    const isMapboxStyleUrl = (u) => /^mapbox:\/\/styles\//i.test(String(u || '').trim());
    const isLikelyEsriTileUrl = (u) => {
      const s = String(u || '').trim();
      if (!/^https:\/\//i.test(s)) return false;
      return /\{[zyx]\}/i.test(s) || /\/tile\//i.test(s) || /MapServer/i.test(s);
    };

    const savedBasemapSelect = document.getElementById('scene-saved-basemap-select');
    const savedBasemapApplyBtn = document.getElementById('scene-saved-basemap-apply');
    const savedBasemapStatus = document.getElementById('scene-saved-basemap-status');

    const setSavedBasemapStatus = (text, isErr) => {
      if (!savedBasemapStatus) return;
      savedBasemapStatus.textContent = text || '';
      savedBasemapStatus.classList.toggle('scene-saved-basemap-status--err', !!isErr);
      savedBasemapStatus.hidden = !String(text || '').trim();
    };

    const syncSceneSavedBasemapSelectValue = () => {
      if (!savedBasemapSelect) return;
      const eng = resolveBasemapEngine();
      const base = getActiveSceneBasemapBase();
      let cur = '';
      try {
        const raw = localStorage.getItem(BASEMAP_LS_KEY);
        const p = raw ? JSON.parse(raw) : {};
        const bm = p && p.basemap && typeof p.basemap === 'object' ? p.basemap : {};
        const urlFromBm = String(bm.basemapUri || bm.mapboxStyleUrl || '').trim();
        if (eng === 'mapbox') {
          if (urlFromBm && /^mapbox:\/\//i.test(urlFromBm)) cur = urlFromBm;
        } else if (eng === 'esri') {
          const slot = getActiveSceneBasemapSlot();
          const U = window.TOUCH_esriBasemapCatalog;
          cur = U && typeof U.getResolvedEsriTileUrlForSlot === 'function'
            ? String(U.getResolvedEsriTileUrlForSlot(slot) || '').trim()
            : '';
        }
      } catch (_) {}
      const items = readAtlasHomeBasemapStyleItems();
      let hit = '';
      if (cur) {
        const found = items.find((it) => String(it.url || '').trim() === cur);
        if (found && found.id) hit = String(found.id);
      }
      savedBasemapSelect.value = hit || '';
    };

    const populateSceneSavedBasemapSelect = () => {
      if (!savedBasemapSelect) return;
      const items = readAtlasHomeBasemapStyleItems();
      savedBasemapSelect.innerHTML = '';
      const z = document.createElement('option');
      z.value = '';
      z.textContent = items.length ? 'Select a design…' : 'No saved designs (add on Home → Basemap settings)';
      savedBasemapSelect.appendChild(z);
      items.forEach((it) => {
        const o = document.createElement('option');
        o.value = String(it.id || '');
        o.textContent = String(it.name || 'Basemap').slice(0, 120);
        o.title = String(it.url || '').slice(0, 280);
        savedBasemapSelect.appendChild(o);
      });
      syncSceneSavedBasemapSelectValue();
    };

    window.__ATLAS_REFRESH_SCENE_SAVED_BASEMAP__ = function () {
      populateSceneSavedBasemapSelect();
    };

    (function prefetchAtlasHomeBasemapStylesFromServer() {
      const catalogUrl = () =>
        typeof window !== 'undefined' && window.__ATLAS_STORIES_USE_DATABASE__ === true
          ? '/api/user/home-basemap-styles'
          : '/api/project/basemap-styles';
      fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' })
        .then((r) => r.json().catch(() => ({})))
        .then((j) => {
          try {
            window.__ATLAS_STORIES_USE_DATABASE__ = !!j.storiesUseDatabase;
          } catch (_) {}
          return fetch(catalogUrl(), { credentials: 'same-origin', cache: 'no-store' });
        })
        .then((r) =>
          r.text().then((text) => {
            if (!r.ok) return { ok: false, doc: null };
            try {
              const j = text ? JSON.parse(text) : {};
              const doc = j && j.document;
              if (doc && doc.version === 2 && Array.isArray(doc.items) && doc.items.length) {
                return { ok: true, doc };
              }
            } catch (_) {}
            return { ok: r.ok, doc: null };
          })
        )
        .then((pack) => {
          if (pack && pack.doc) {
            window.__ATLAS_HOME_BASEMAP_STYLES_DOC__ = pack.doc;
            if (typeof window.__ATLAS_REFRESH_SCENE_SAVED_BASEMAP__ === 'function') {
              try {
                window.__ATLAS_REFRESH_SCENE_SAVED_BASEMAP__();
              } catch (_) {}
            }
          }
        })
        .catch(() => {});
    })();

    const basemapProviderFromCatalogItem = (it, urlStr, fallbackEng) => {
      const u = String(urlStr || '').trim();
      if (/^mapbox:\/\//i.test(u)) return 'mapbox';
      if (/^https:\/\//i.test(u)) return 'esri';
      const p = String(it && it.basemapProvider != null ? it.basemapProvider : '').trim().toLowerCase();
      if (p === 'mapbox' || p === 'esri' || p === 'leaflet') return p;
      return fallbackEng === 'mapbox' ? 'mapbox' : 'esri';
    };

    const applySceneSavedBasemapDesign = (itemId) => {
      const ch = window.countryHighlight;
      if (!ch || typeof ch.switchBasemap !== 'function') return;
      const items = readAtlasHomeBasemapStyleItems();
      const item = items.find((it) => String(it.id) === String(itemId));
      if (!item) {
        setSavedBasemapStatus('Choose a saved design from the list.', true);
        return;
      }
      const url = String(item.url || '').trim();
      const eng = resolveBasemapEngine();
      const catalogProv = basemapProviderFromCatalogItem(item, url, eng);
      if (eng === 'leaflet') {
        setSavedBasemapStatus('Choose Mapbox or Esri on Home → Basemap settings, reload the page, then apply again.', true);
        return;
      }
      const app = this;
      if (eng === 'mapbox') {
        if (!isMapboxStyleUrl(url)) {
          setSavedBasemapStatus('This design URL is not Mapbox (mapbox://styles/…). For raster tiles use Esri on Home, reload, then apply.', true);
          return;
        }
        const dispName = String(item.name || '').trim();
        mergeBasemapLocal(
          Object.assign(
            { type: 'basemap', mapboxStyleUrl: url, basemapUri: url, basemapProvider: catalogProv },
            dispName ? { basemapName: dispName, basemapStyleName: dispName } : { basemapName: '', basemapStyleName: '' }
          )
        );
        syncSceneBasemapRowFromType('basemap');
        ch.switchBasemap('basemap', (err) => {
          if (err) {
            syncSceneBasemapRowFromCh();
            console.warn('[Scene] Apply basemap design failed:', err && err.message ? err.message : err);
            setSavedBasemapStatus((err && err.message) ? String(err.message) : String(err || 'Apply failed'), true);
            return;
          }
          syncSceneBasemapRowFromCh();
          if (typeof app._syncSceneGreyscaleAvailability === 'function') app._syncSceneGreyscaleAvailability('basemap');
          try { localStorage.setItem('touch_default_basemap', 'basemap'); } catch (_) {}
          if (typeof app._saveBasemapSettings === 'function') app._saveBasemapSettings();
          if (isStoryBasemapLockEnabled() && window.storyBundleManager && typeof window.storyBundleManager.syncActiveStoryBasemap === 'function') {
            window.storyBundleManager.syncActiveStoryBasemap('basemap').catch(() => {});
          }
          syncAtlasHomePresetUrlForSceneBase('basemap', url);
          syncSceneSavedBasemapSelectValue();
          setSavedBasemapStatus('Applied basemap design.', false);
        }, { skipViewTransition: true });
        return;
      }
      if (eng === 'esri') {
        if (!isLikelyEsriTileUrl(url)) {
          setSavedBasemapStatus('Use an Esri/ArcGIS tile URL ({z}/{x}/{y}) on this design, or switch to Mapbox on Home for vector styles.', true);
          return;
        }
        const slot = getActiveSceneBasemapSlot();
        if (window.MapCore && typeof window.MapCore.persistEsriTileOverride === 'function') {
          window.MapCore.persistEsriTileOverride(slot, url);
        }
        const dispNameEs = String(item.name || '').trim();
        mergeBasemapLocal(
          Object.assign(
            { type: 'basemap', basemapUri: url, mapboxStyleUrl: url, basemapProvider: catalogProv },
            dispNameEs ? { basemapName: dispNameEs, basemapStyleName: dispNameEs } : { basemapName: '', basemapStyleName: '' }
          )
        );
        syncSceneBasemapRowFromType('basemap');
        ch.switchBasemap('basemap', (err) => {
          if (err) {
            syncSceneBasemapRowFromCh();
            console.warn('[Scene] Apply Esri design failed:', err && err.message ? err.message : err);
            setSavedBasemapStatus((err && err.message) ? String(err.message) : String(err || 'Apply failed'), true);
            return;
          }
          syncSceneBasemapRowFromCh();
          if (typeof app._syncSceneGreyscaleAvailability === 'function') app._syncSceneGreyscaleAvailability('basemap');
          try { localStorage.setItem('touch_default_basemap', 'basemap'); } catch (_) {}
          if (typeof app._saveBasemapSettings === 'function') app._saveBasemapSettings();
          if (isStoryBasemapLockEnabled() && window.storyBundleManager && typeof window.storyBundleManager.syncActiveStoryBasemap === 'function') {
            window.storyBundleManager.syncActiveStoryBasemap('basemap').catch(() => {});
          }
          syncAtlasHomePresetUrlForSceneBase('basemap', url);
          syncSceneSavedBasemapSelectValue();
          setSavedBasemapStatus('Applied basemap design.', false);
        }, { skipViewTransition: true });
      }
    };

    const syncSceneEngineStyleWraps = () => {
      syncSceneSavedBasemapSelectValue();
    };

    const syncSceneBasemapEngineRadios = () => {};

    if (savedBasemapApplyBtn && !savedBasemapApplyBtn.dataset.touchSavedBmBound) {
      savedBasemapApplyBtn.dataset.touchSavedBmBound = '1';
      savedBasemapApplyBtn.addEventListener('click', () => {
        if (!savedBasemapSelect) return;
        applySceneSavedBasemapDesign(savedBasemapSelect.value);
      });
    }

    this._syncSceneBasemapEngineRadios = syncSceneBasemapEngineRadios;
    this._syncSceneEngineStyleWraps = syncSceneEngineStyleWraps;
    this._populateSceneEsriStyleSelect = async () => { populateSceneSavedBasemapSelect(); };
    this._syncSceneEsriStyleSelect = () => { syncSceneSavedBasemapSelectValue(); };
    this._populateSceneMapboxStyleSelect = () => { populateSceneSavedBasemapSelect(); };
    this._syncSceneSavedBasemapSelect = syncSceneSavedBasemapSelectValue;
    this._populateSceneSavedBasemapSelect = populateSceneSavedBasemapSelect;

    if (basemapRow && window.countryHighlight) {
      basemapRow.addEventListener('click', async (e) => {
        const btn = e.target && e.target.closest('.scene-base-btn');
        if (!btn) return;
        const base = btn.getAttribute('data-base');
        if (base !== 'basemap') return;
        const app = this;
        if (typeof app._confirmCrossFamilyBasemapSwitch === 'function' && !(await app._confirmCrossFamilyBasemapSwitch('basemap'))) {
          syncSceneBasemapRowFromCh();
          return;
        }
        basemapRow.querySelectorAll('.scene-base-btn').forEach(b => b.classList.remove('scene-base-btn--active'));
        btn.classList.add('scene-base-btn--active');
        syncSceneBasemapRowFromType('basemap');
        window.countryHighlight.switchBasemap('basemap', (err) => {
          if (err) {
            syncSceneBasemapRowFromCh();
            console.warn('[Scene] Basemap switch failed:', err && err.message ? err.message : err);
            const msg = (err && err.message) ? String(err.message) : String(err);
            const lower = msg.toLowerCase();
            if (lower.indexOf('token') !== -1) {
              alert('Mapbox token is required for this map style switch. Check server configuration (e.g. .env MAPBOX_TOKEN).');
            } else {
              alert('Basemap switch failed: ' + msg);
            }
            return;
          }
          syncSceneBasemapRowFromCh();
          if (typeof app._syncSceneGreyscaleAvailability === 'function') {
            app._syncSceneGreyscaleAvailability('basemap');
          }
          try { localStorage.setItem('touch_default_basemap', 'basemap'); } catch (_) {}
          if (typeof app._saveBasemapSettings === 'function') app._saveBasemapSettings();
          if (isStoryBasemapLockEnabled() && window.storyBundleManager && typeof window.storyBundleManager.syncActiveStoryBasemap === 'function') {
            window.storyBundleManager.syncActiveStoryBasemap('basemap').catch(() => {});
          }
          if (typeof app._syncSceneEsriStyleSelect === 'function') app._syncSceneEsriStyleSelect();
        });
      });
    }

    syncScenePanelBasemapTheme();
    syncSceneBasemapEngineRadios();
    syncSceneEngineStyleWraps();
    populateSceneSavedBasemapSelect();
    // Scene Maker START FROM: new vs edit is derived from _sceneLoadSource (toolbar P1–P4 / library vs home & fresh page).
    const startNew = document.getElementById('scene-start-new');
    const startEdit = document.getElementById('scene-start-edit');
    const presetPickWrap = document.getElementById('scene-preset-pick-wrap');
    const presetSelect = document.getElementById('scene-load-preset');
    const openFillsBtn = document.getElementById('scene-open-fills-btn');
    const openMarkersBtn = document.getElementById('scene-open-markers-btn');
    const openSaveBtn = document.getElementById('scene-open-save-btn');
    const updateSceneWorkflowStatus = () => { /* banner removed; radios still drive save flow */ };
    this._updateSceneWorkflowStatus = updateSceneWorkflowStatus;
    if (startNew && startEdit && presetPickWrap && presetSelect) {
      presetSelect.addEventListener('input', () => updateSceneWorkflowStatus());
      presetSelect.addEventListener('change', async () => {
        const id = presetSelect.value;
        if (!id) return;
        const sm = window.storyManager;
        if (!sm) return;
        this._sceneLoadSource = 'library';
        const list = sm.getList().length ? sm.getList() : await sm.loadList();
        const meta = list.find(m => m.id === id);
        await this._withSceneDirtyMuted(() => sm.applyStory(id));
        if (typeof this._pmSetEditing === 'function') this._pmSetEditing(id, (meta && meta.name) || id);
        this._clearSceneDirty();
        this._pmRefresh();
        updateSceneWorkflowStatus();
      });
      updateSceneWorkflowStatus();
    }
    if (openFillsBtn) openFillsBtn.addEventListener('click', () => switchTo('scenemaker', 'fills'));
    if (openMarkersBtn) openMarkersBtn.addEventListener('click', () => switchTo('scenemaker', 'markers'));
    if (openSaveBtn) openSaveBtn.addEventListener('click', () => switchTo('scenemaker', 'presets'));
    // Tab 3 Markers: show StoryManager marker types and allow drag-drop placement on map.
    const markersGrid = document.getElementById('scene-markers-grid');
    const clearMarkersInMarkersTabBtn = document.getElementById('scene-markers-clear-all');
    const showAllMarkersToggleEl = document.getElementById('scene-markers-show-all-toggle');
    const markersListEl = document.getElementById('scene-markers-list');
    const markersSearchEl = document.getElementById('scene-markers-search');
    const renderMarkersListInPanel = () => {
      const sm = window.storyManager;
      if (!markersListEl || !showAllMarkersToggleEl) return;
      const on = !!showAllMarkersToggleEl.checked;
      markersListEl.style.display = on ? 'block' : 'none';
      if (!on) return;
      const placed = (sm && typeof sm.getPlacedMarkersList === 'function') ? (sm.getPlacedMarkersList() || []) : [];
      markersListEl.innerHTML = '';
      if (!placed.length) {
        const empty = document.createElement('div');
        empty.className = 'scene-markers-list-empty';
        empty.textContent = 'No markers placed.';
        markersListEl.appendChild(empty);
        return;
      }
      placed.forEach((m) => {
        const row = document.createElement('div');
        row.className = 'scene-markers-list-row';
        row.title = 'Go to marker on map';
        const left = document.createElement('div');
        left.className = 'scene-markers-list-main';
        const txt = document.createElement('div');
        txt.className = 'scene-markers-list-name';
        const name = (m && m.type === 'text')
          ? (((m.text || m.name || 'Text Label').split('\n')[0] || '').trim() || 'Text Label')
          : String((m && (m.name || m.type)) || 'Marker');
        const lat = Number(m && m.lat);
        const lng = Number(m && m.lng);
        const llText = (Number.isFinite(lat) && Number.isFinite(lng))
          ? (lat.toFixed(4) + ', ' + lng.toFixed(4))
          : '—';
        txt.textContent = name + ' - ' + llText;
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'scene-markers-list-remove';
        del.textContent = '✕';
        del.title = 'Remove marker';
        del.addEventListener('click', (e) => {
          if (e) e.stopPropagation();
          const smNow = window.storyManager;
          if (smNow && typeof smNow.removePlacedMarker === 'function') smNow.removePlacedMarker(m.ref);
          this._pmRenderDraftMarkers();
          renderMarkersListInPanel();
        });
        row.addEventListener('click', () => {
          const map = this.mapCore && this.mapCore.getMap ? this.mapCore.getMap() : null;
          const latNow = Number(m && m.lat);
          const lngNow = Number(m && m.lng);
          if (!map || !Number.isFinite(latNow) || !Number.isFinite(lngNow)) return;
          try {
            const z = Number(map.getZoom && map.getZoom());
            const nextZoom = Number.isFinite(z) ? Math.max(z, 6) : 6;
            map.flyTo([latNow, lngNow], nextZoom, { duration: 0.6 });
          } catch (_) {
            try { map.panTo([latNow, lngNow]); } catch (_) {}
          }
        });
        left.appendChild(txt);
        row.appendChild(left);
        row.appendChild(del);
        markersListEl.appendChild(row);
      });
    };
    const clearAllSceneMarkers = () => {
      const sm = window.storyManager;
      const map = this.mapCore && this.mapCore.getMap && this.mapCore.getMap();
      if (map) map.closePopup();
      if (sm && typeof sm.clearAllMarkers === 'function') sm.clearAllMarkers();
      else if (sm) { sm.clearDraft(); sm.clearStory(); }
      this._pmRenderDraftMarkers();
      this._refreshSlotIndicators(null);
      this._pmRefresh();
      renderMarkersListInPanel();
    };
    if (clearMarkersInMarkersTabBtn) {
      clearMarkersInMarkersTabBtn.addEventListener('click', () => {
        clearAllSceneMarkers();
      });
    }
    if (showAllMarkersToggleEl && !showAllMarkersToggleEl._touchBound) {
      showAllMarkersToggleEl._touchBound = true;
      showAllMarkersToggleEl.addEventListener('change', () => {
        renderMarkersListInPanel();
      });
    }
    this._renderMarkersListInPanel = renderMarkersListInPanel;
    renderMarkersListInPanel();
    if (markersGrid) {
      let poiIconMap = null;
      let poiIconMapPromise = null;
      const normalizeMarkerTypeKey = (name) => String(name || '')
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 48);
      const titleFromTypeKey = (key) => String(key || '')
        .split(/[_-]+/)
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ') || 'Marker';
      const loadPoiIconMap = () => {
        if (poiIconMapPromise) return poiIconMapPromise;
        poiIconMapPromise = fetch('/api/poi-icons')
          .then(r => r.json())
          .then(list => {
            const m = {};
            if (Array.isArray(list)) {
              list.forEach(({ name, url }) => {
                const key = normalizeMarkerTypeKey(name);
                if (!key || !url) return;
                m[key] = String(url);
              });
            }

            // Friendly aliases so one file can cover multiple built-in marker types.
            if (m.refugeecamp) {
              if (!m.refugee) m.refugee = m.refugeecamp;
              if (!m.camp) m.camp = m.refugeecamp;
            }
            if (m.militarybase) {
              if (!m.base) m.base = m.militarybase;
              if (!m.military) m.military = m.militarybase;
            }

            // Industry alias: industry.png can be used for factory/industry marker type.
            if (m.industry) {
              if (!m.factory) m.factory = m.industry;
            }

            poiIconMap = m;
            return m;
          })
          .catch(() => {
            poiIconMap = {};
            return {};
          });
        return poiIconMapPromise;
      };

      const renderSceneMarkers = () => {
        const i18n = window.TOUCH_I18N;
        const builtIn = (window.storyManager && window.storyManager.BUILT_IN) ||
          (window.StoryManager && window.StoryManager.BUILT_IN) || {};
        const entries = Object.entries(builtIn);
        const query = String((markersSearchEl && markersSearchEl.value) || '').trim().toLowerCase();
        const aliasToCanonical = {
          refugeecamp: 'refugee',
          militarybase: 'base',
          industry: 'factory',
          factoryindustry: 'factory'
        };
        if (poiIconMap && typeof poiIconMap === 'object') {
          Object.keys(poiIconMap).forEach((typeKey) => {
            if (!typeKey || typeKey === 'text' || typeKey === 'arrow') return;
            if (!Object.prototype.hasOwnProperty.call(builtIn, typeKey)) {
              entries.push([typeKey, { bg: '#FFFFFF', sym: '●', label: titleFromTypeKey(typeKey) }]);
            }
          });
        }
        if (!entries.length) return;
        const presentTypes = new Set(entries.map(([type]) => String(type || '').toLowerCase()));
        markersGrid.innerHTML = '';
        entries.forEach(([type, preset]) => {
          const typeKeyRaw = String(type || '').toLowerCase();
          if (typeKeyRaw === 'arrow') return; // hide arrow marker from palette
          const canonical = aliasToCanonical[typeKeyRaw];
          if (canonical && presentTypes.has(canonical)) return; // avoid duplicate aliases in palette
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'scene-marker-btn';
          btn.draggable = true;
          btn.dataset.type = type;
          btn.title = (preset && preset.label) || type;
          const bg = (preset && preset.bg) ? preset.bg : '#546E7A';
          const baseLabel = (preset && preset.label) ? preset.label : type;
          const label = (i18n && typeof i18n.markerTypeLabel === 'function')
            ? i18n.markerTypeLabel(type, baseLabel)
            : baseLabel;
          const haystack = (String(type || '') + ' ' + String(baseLabel || '') + ' ' + String(label || '')).toLowerCase();
          if (query && !haystack.includes(query)) return;

          const typeKey = typeKeyRaw;
          const iconUrl = poiIconMap && poiIconMap[typeKey] ? poiIconMap[typeKey] : null;
          if (iconUrl) {
            btn.innerHTML =
              '<span class="scene-marker-ico">' +
                '<img src="' + iconUrl + '" alt="' + label + '"' +
                ' style="width:100%;height:100%;object-fit:contain;display:block;border-radius:50%;" />' +
              '</span>' +
              '<span>' + label + '</span>';
          } else {
            const sym = (preset && preset.sym) ? preset.sym : '●';
            btn.innerHTML =
              '<span class="scene-marker-ico" style="background:' + bg + '">' + sym + '</span><span>' +
                label + '</span>';
          }
          btn.addEventListener('dragstart', (e) => {
            if (!e.dataTransfer) return;
            e.dataTransfer.setData('application/x-touch-marker-type', type);
            e.dataTransfer.setData('text/plain', type);
            e.dataTransfer.effectAllowed = 'copy';
            btn.classList.add('scene-marker-btn--active');
          });
          btn.addEventListener('dragend', () => {
            btn.classList.remove('scene-marker-btn--active');
          });
          markersGrid.appendChild(btn);
        });
      };

      renderSceneMarkers();
      setTimeout(renderSceneMarkers, 600);
      window.addEventListener('touch-language-changed', renderSceneMarkers);
      if (markersSearchEl && !markersSearchEl._touchBound) {
        markersSearchEl._touchBound = true;
        markersSearchEl.addEventListener('input', () => renderSceneMarkers());
      }
      // If custom icons exist, re-render the markers tab so the buttons match map markers.
      loadPoiIconMap().then(() => renderSceneMarkers());

      // Global map drop target (bind once)
      const map = this.mapCore && this.mapCore.getMap ? this.mapCore.getMap() : null;
      const mapContainer = map && map.getContainer ? map.getContainer() : null;
      if (map && mapContainer && !mapContainer._sceneMarkerDropBound) {
        const onDragOver = (e) => {
          const panel = document.getElementById('scene-panel');
          const editMode = !!(panel && panel.classList.contains('scene-panel--edit-mode'));
          if (!editMode) return;
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
        };
        const onDrop = (e) => {
          const panel = document.getElementById('scene-panel');
          const editMode = !!(panel && panel.classList.contains('scene-panel--edit-mode'));
          if (!editMode) return;
          const sm = window.storyManager;
          if (!sm || !e.dataTransfer) return;
          const markerType = e.dataTransfer.getData('application/x-touch-marker-type') || e.dataTransfer.getData('text/plain');
          if (!markerType || !sm.BUILT_IN || !sm.BUILT_IN[markerType]) return;
          e.preventDefault();
          const rect = mapContainer.getBoundingClientRect();
          const point = L.point(e.clientX - rect.left, e.clientY - rect.top);
          const latlng = map.containerPointToLatLng(point);
          if (!latlng || !Number.isFinite(latlng.lat) || !Number.isFinite(latlng.lng)) return;
          if (markerType === 'text') {
            sm.showTextLabelForm(latlng);
            return;
          }
          const preset = sm.BUILT_IN[markerType] || {};
          const label = preset.label || markerType;
          sm.addDraftMarker(latlng.lat, latlng.lng, label, markerType, preset.bg || null, null, { openEditor: true });
          this._markSceneDirty(true);
          if (typeof this._pmRenderDraftMarkers === 'function') this._pmRenderDraftMarkers();
          renderMarkersListInPanel();
        };
        mapContainer.addEventListener('dragover', onDragOver);
        mapContainer.addEventListener('drop', onDrop);
        mapContainer._sceneMarkerDropBound = true;
      }
    }

    // Custom labels (Start tab; global for all maps/presets; add text then drag on map to position)
    const CUSTOM_LABELS_LS = 'touch_custom_map_labels';
    const CUSTOM_LABEL_STYLE_LS = 'touch_custom_map_label_style';
    const customLabelsListEl = document.getElementById('scene-custom-labels-list');
    const addCustomLabelBtn = document.getElementById('scene-add-custom-label-btn');
    const customLabelFormWrap = document.getElementById('scene-custom-label-form-wrap');
    const customLabelTextEl = document.getElementById('scene-custom-label-text');
    const customLabelCancelBtn = document.getElementById('scene-custom-label-cancel');
    const customLabelSaveBtn = document.getElementById('scene-custom-label-save');
    const customLabelFillEl = document.getElementById('scene-custom-label-fill');
    const customLabelTextColorEl = document.getElementById('scene-custom-label-text-color');
    const customLabelSizeEl = document.getElementById('scene-custom-label-size');
    const customLabelSizeValEl = document.getElementById('scene-custom-label-size-val');
    const customLabelShowPillEl = document.getElementById('scene-custom-label-show-pill');
    const customLabelPillPaddingVEl = document.getElementById('scene-custom-label-pill-padding-v');
    const customLabelPillPaddingVValEl = document.getElementById('scene-custom-label-pill-padding-v-val');
    const customLabelPillPaddingHEl = document.getElementById('scene-custom-label-pill-padding-h');
    const customLabelPillPaddingHValEl = document.getElementById('scene-custom-label-pill-padding-h-val');
    if (this.mapCore && customLabelsListEl && addCustomLabelBtn && customLabelFormWrap && customLabelSaveBtn && !this._customLabelsBound) {
      this._customLabelsBound = true;
      const loadCustomLabelStyleFromStorage = () => {
        try {
          const raw = localStorage.getItem(CUSTOM_LABEL_STYLE_LS);
          if (raw) {
            const style = JSON.parse(raw);
            if (style && typeof style === 'object') {
              this.mapCore.setCustomLabelStyle(style);
              if (this.mapCore.refreshCustomLabelIcons) this.mapCore.refreshCustomLabelIcons();
              if (customLabelFillEl && style.fillColor != null) customLabelFillEl.value = style.fillColor;
              if (customLabelTextColorEl) customLabelTextColorEl.value = style.textColor != null ? style.textColor : '#1565C0';
              if (customLabelSizeEl && style.fontSize != null) {
                const px = snapLabelSize(style.fontSize);
                customLabelSizeEl.value = String(px);
                if (customLabelSizeValEl) customLabelSizeValEl.textContent = px + 'px';
              }
              if (customLabelShowPillEl) customLabelShowPillEl.checked = style.showPill !== false;
              const padParts = (style.pillPadding && style.pillPadding.trim().split(/\s+/).map(p => parseInt(p, 10)).filter(n => !isNaN(n) && n >= 0)) || [];
              const v = snapPillPadding(padParts[0] ?? 2);
              const h = snapPillPadding(padParts[1] ?? 10);
              if (customLabelPillPaddingVEl) customLabelPillPaddingVEl.value = v;
              if (customLabelPillPaddingVValEl) customLabelPillPaddingVValEl.textContent = v + 'px';
              if (customLabelPillPaddingHEl) customLabelPillPaddingHEl.value = h;
              if (customLabelPillPaddingHValEl) customLabelPillPaddingHValEl.textContent = h + 'px';
            }
          } else {
            const current = this.mapCore.getCustomLabelStyle ? this.mapCore.getCustomLabelStyle() : {};
            if (customLabelFillEl) customLabelFillEl.value = current.fillColor || '#ffffff';
            if (customLabelTextColorEl) customLabelTextColorEl.value = current.textColor || '#1565C0';
            if (customLabelSizeEl) {
            const px = snapLabelSize(current.fontSize ?? 14);
            customLabelSizeEl.value = String(px);
            if (customLabelSizeValEl) customLabelSizeValEl.textContent = px + 'px';
          }
            if (customLabelShowPillEl) customLabelShowPillEl.checked = current.showPill !== false;
            const padParts = (current.pillPadding && current.pillPadding.trim().split(/\s+/).map(p => parseInt(p, 10)).filter(n => !isNaN(n) && n >= 0)) || [];
            const v = snapPillPadding(padParts[0] ?? 2);
            const h = snapPillPadding(padParts[1] ?? 10);
            if (customLabelPillPaddingVEl) customLabelPillPaddingVEl.value = v;
            if (customLabelPillPaddingVValEl) customLabelPillPaddingVValEl.textContent = v + 'px';
            if (customLabelPillPaddingHEl) customLabelPillPaddingHEl.value = h;
            if (customLabelPillPaddingHValEl) customLabelPillPaddingHValEl.textContent = h + 'px';
          }
        } catch (_) {}
      };
      const saveCustomLabelStyleToStorage = () => {
        try {
          const style = this.mapCore.getCustomLabelStyle ? this.mapCore.getCustomLabelStyle() : {};
          localStorage.setItem(CUSTOM_LABEL_STYLE_LS, JSON.stringify(style));
        } catch (_) {}
      };
      const applyCustomLabelStyleFromInputs = () => {
        const fillColor = customLabelFillEl ? customLabelFillEl.value : '#ffffff';
        const textColor = customLabelTextColorEl ? customLabelTextColorEl.value : '#1565C0';
        const fontSize = customLabelSizeEl ? snapLabelSize(customLabelSizeEl.value) : 28;
        if (customLabelSizeEl) customLabelSizeEl.value = String(fontSize);
        if (customLabelSizeValEl) customLabelSizeValEl.textContent = fontSize + 'px';
        const showPill = customLabelShowPillEl ? customLabelShowPillEl.checked : true;
        const v = snapPillPadding(customLabelPillPaddingVEl && customLabelPillPaddingVEl.value || 4);
        const h = snapPillPadding(customLabelPillPaddingHEl && customLabelPillPaddingHEl.value || 10);
        const pillPadding = v + ' ' + h;
        this.mapCore.setCustomLabelStyle({ fillColor, textColor, fontSize, showPill, pillPadding });
        if (this.mapCore.refreshCustomLabelIcons) this.mapCore.refreshCustomLabelIcons();
        saveCustomLabelStyleToStorage();
      };
      const loadCustomLabelsFromStorage = () => {
        try {
          const raw = localStorage.getItem(CUSTOM_LABELS_LS);
          if (raw) {
            const arr = JSON.parse(raw);
            if (Array.isArray(arr) && arr.length) this.mapCore.setCustomLabels(arr);
          }
        } catch (_) {}
      };
      const saveCustomLabelsToStorage = () => {
        try {
          const list = this.mapCore.getCustomLabels ? this.mapCore.getCustomLabels() : [];
          localStorage.setItem(CUSTOM_LABELS_LS, JSON.stringify(list));
        } catch (_) {}
      };
      const renderCustomLabelsList = () => {
        customLabelsListEl.innerHTML = '';
        const list = this.mapCore.getCustomLabels ? this.mapCore.getCustomLabels() : [];
        list.forEach((o) => {
          const row = document.createElement('div');
          row.className = 'scene-custom-label-item';
          row.dataset.id = o.id;
          const safeText = (o.text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
          row.innerHTML =
            '<span class="scene-custom-label-item-text" title="' + safeText + '">' + safeText + '</span>' +
            '<div class="scene-custom-label-item-actions">' +
              '<button type="button" class="scene-custom-label-edit" data-id="' + (o.id || '') + '">Edit</button>' +
              '<button type="button" class="scene-custom-label-del" data-id="' + (o.id || '') + '">Delete</button>' +
            '</div>';
          customLabelsListEl.appendChild(row);
        });
        customLabelsListEl.querySelectorAll('.scene-custom-label-edit').forEach(btn => {
          btn.addEventListener('click', () => {
            const id = btn.dataset.id;
            const list = this.mapCore.getCustomLabels ? this.mapCore.getCustomLabels() : [];
            const o = list.find(x => x.id === id);
            if (!o) return;
            customLabelTextEl.value = o.text || '';
            customLabelFormWrap.dataset.editId = id;
            customLabelFormWrap.style.display = 'flex';
          });
        });
        customLabelsListEl.querySelectorAll('.scene-custom-label-del').forEach(btn => {
          btn.addEventListener('click', () => {
            const id = btn.dataset.id;
            if (!id) return;
            this.mapCore.removeCustomLabel(id);
            saveCustomLabelsToStorage();
            renderCustomLabelsList();
          });
        });
      };
      addCustomLabelBtn.addEventListener('click', () => {
        customLabelTextEl.value = '';
        delete customLabelFormWrap.dataset.editId;
        customLabelFormWrap.style.display = 'flex';
      });
      customLabelCancelBtn.addEventListener('click', () => {
        customLabelFormWrap.style.display = 'none';
      });
      if (customLabelTextEl) {
        customLabelTextEl.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            customLabelSaveBtn.click();
          }
        });
      }
      customLabelSaveBtn.addEventListener('click', () => {
        const text = (customLabelTextEl.value || '').trim() || 'Label';
        const editId = customLabelFormWrap.dataset.editId;
        if (editId) {
          this.mapCore.updateCustomLabel(editId, { text });
          delete customLabelFormWrap.dataset.editId;
        } else {
          const center = this.mapCore.getCenter ? this.mapCore.getCenter() : null;
          const lat = center && Number.isFinite(center.lat) ? center.lat : 0;
          const lng = center && Number.isFinite(center.lng) ? center.lng : 0;
          this.mapCore.addCustomLabel({ text, lat, lng });
        }
        saveCustomLabelsToStorage();
        renderCustomLabelsList();
        customLabelFormWrap.style.display = 'none';
      });
      const map = this.mapCore.getMap ? this.mapCore.getMap() : null;
      if (map) {
        map.on('customlabelmoved', () => {
          saveCustomLabelsToStorage();
          renderCustomLabelsList();
        });
      }
      loadCustomLabelStyleFromStorage();
      loadCustomLabelsFromStorage();
      renderCustomLabelsList();
      if (customLabelFillEl) customLabelFillEl.addEventListener('input', applyCustomLabelStyleFromInputs);
      if (customLabelFillEl) customLabelFillEl.addEventListener('change', applyCustomLabelStyleFromInputs);
      if (customLabelTextColorEl) customLabelTextColorEl.addEventListener('input', applyCustomLabelStyleFromInputs);
      if (customLabelTextColorEl) customLabelTextColorEl.addEventListener('change', applyCustomLabelStyleFromInputs);
      if (customLabelSizeEl) customLabelSizeEl.addEventListener('input', applyCustomLabelStyleFromInputs);
      if (customLabelSizeEl) customLabelSizeEl.addEventListener('change', applyCustomLabelStyleFromInputs);
      if (customLabelShowPillEl) customLabelShowPillEl.addEventListener('change', applyCustomLabelStyleFromInputs);
      const updateCustomLabelPaddingVals = () => {
        if (customLabelPillPaddingVValEl && customLabelPillPaddingVEl) customLabelPillPaddingVValEl.textContent = customLabelPillPaddingVEl.value + 'px';
        if (customLabelPillPaddingHValEl && customLabelPillPaddingHEl) customLabelPillPaddingHValEl.textContent = customLabelPillPaddingHEl.value + 'px';
      };
      if (customLabelPillPaddingVEl) customLabelPillPaddingVEl.addEventListener('input', () => { updateCustomLabelPaddingVals(); applyCustomLabelStyleFromInputs(); });
      if (customLabelPillPaddingHEl) customLabelPillPaddingHEl.addEventListener('input', () => { updateCustomLabelPaddingVals(); applyCustomLabelStyleFromInputs(); });
    }

    // Marker styles + Label styles (separate sections in Build markers tab). Square pills (sharp edges) are always used.
    const sm = window.storyManager || window.StoryManager;
    const showPillEl = document.getElementById('scene-marker-show-pill');
    const pillColorEl = document.getElementById('scene-marker-pill-color');
    const textColorEl = document.getElementById('scene-marker-text-color');
    const sizeEl = document.getElementById('scene-marker-size');
    const sizeValEl = document.getElementById('scene-marker-size-val');
    const iconScaleEl = document.getElementById('scene-marker-scale');
    const iconScaleValEl = document.getElementById('scene-marker-scale-val');
    const markerPillPaddingVEl = document.getElementById('scene-marker-pill-padding-v');
    const markerPillPaddingVValEl = document.getElementById('scene-marker-pill-padding-v-val');
    const markerPillPaddingHEl = document.getElementById('scene-marker-pill-padding-h');
    const markerPillPaddingHValEl = document.getElementById('scene-marker-pill-padding-h-val');
    const markerIconBgColorEl = document.getElementById('scene-marker-box-bg-color');
    const markerIconBorderColorEl = document.getElementById('scene-marker-box-border-color');
    const markerIconBorderWidthEl = document.getElementById('scene-marker-box-border-width');
    const markerIconBorderWidthValEl = document.getElementById('scene-marker-box-border-width-val');
    const markerIconGlyphColorEl = document.getElementById('scene-marker-box-glyph-color');
    const markerIconPillEl = document.getElementById('scene-marker-box-stroke-only');
    const markerLabelDistanceEl = document.getElementById('scene-marker-label-distance');
    const markerLabelDistanceValEl = document.getElementById('scene-marker-label-distance-val');
    const graphicsOpacityEl = document.getElementById('scene-graphics-opacity');
    const graphicsOpacityValEl = document.getElementById('scene-graphics-opacity-val');
    const graphicsOpMarkersEl = document.getElementById('scene-graphics-op-markers');
    const graphicsOpMarkerLabelsEl = document.getElementById('scene-graphics-op-marker-labels');
    const graphicsOpTextLabelsEl = document.getElementById('scene-graphics-op-text-labels');
    const graphicsOpCountryEl = document.getElementById('scene-graphics-op-country');
    const graphicsOpCityEl = document.getElementById('scene-graphics-op-city');
    const graphicsOpCapitalEl = document.getElementById('scene-graphics-op-capital');
    const graphicsOpCustomEl = document.getElementById('scene-graphics-op-custom');
    const labelShowPillEl = document.getElementById('scene-label-show-pill');
    const labelPillColorEl = document.getElementById('scene-label-pill-color');
    const labelPillPaddingVEl = document.getElementById('scene-label-pill-padding-v');
    const labelPillPaddingVValEl = document.getElementById('scene-label-pill-padding-v-val');
    const labelPillPaddingHEl = document.getElementById('scene-label-pill-padding-h');
    const labelPillPaddingHValEl = document.getElementById('scene-label-pill-padding-h-val');
    const labelTextColorEl = document.getElementById('scene-label-text-color');
    const labelSizeEl = document.getElementById('scene-label-size');
    const labelSizeValEl = document.getElementById('scene-label-size-val');
    if (sm && textColorEl && sizeEl && sizeValEl && !this._sceneMarkerDefaultsBound) {
      this._sceneMarkerDefaultsBound = true;
      const LS_BUILD_LABEL_PILL_PADDING = 'touch_build_label_pill_padding';
      const savedPad = localStorage.getItem(LS_BUILD_LABEL_PILL_PADDING);
      if (savedPad !== null && savedPad !== '') {
        const parts = String(savedPad).trim().split(/\s+/).map(p => parseInt(p, 10)).filter(n => !isNaN(n) && n >= 0);
        const v = (parts.length >= 2 ? parts[0] + ' ' + parts[1] : parts.length === 1 ? parts[0] + ' ' + parts[0] : '2 10');
        sm.setTextLabelDefaults({ labelPillPadding: v });
      }
      const applyGlobalGraphicsOpacity = (defIn) => {
        const def = defIn || (sm.getMarkerLabelDefaults ? sm.getMarkerLabelDefaults() : {});
        const pctRaw = Number(def && def.graphicsOpacityPct);
        const pct = Math.max(0, Math.min(100, Number.isFinite(pctRaw) ? pctRaw : 100));
        const op = pct / 100;
        const t = (def && def.graphicsOpacityTargets && typeof def.graphicsOpacityTargets === 'object') ? def.graphicsOpacityTargets : {};
        const ch = (k) => t[k] !== false;
        const root = document.documentElement;
        root.style.setProperty('--touch-op-markers', ch('markers') ? String(op) : '1');
        root.style.setProperty('--touch-op-marker-labels', ch('markerLabels') ? String(op) : '1');
        root.style.setProperty('--touch-op-text-labels', ch('textLabels') ? String(op) : '1');
        root.style.setProperty('--touch-op-country', ch('country') ? String(op) : '1');
        root.style.setProperty('--touch-op-city', ch('city') ? String(op) : '1');
        root.style.setProperty('--touch-op-capital', ch('capital') ? String(op) : '1');
        root.style.setProperty('--touch-op-custom', ch('custom') ? String(op) : '1');
      };
      const applyMarkerDefaults = () => {
        const showPill = showPillEl ? showPillEl.checked : true;
        const pillColor = (pillColorEl && pillColorEl.value) ? pillColorEl.value : '#ffffff';
        const textColor = textColorEl.value || '#000000';
        const fontSize = Math.max(10, Math.min(48, parseInt(sizeEl.value, 10) || 12));
        let iconRaw = iconScaleEl ? parseInt(iconScaleEl.value, 10) || 100 : 100;
        iconRaw = Math.max(75, Math.min(300, iconRaw));
        const iconScalePct = 75 + Math.round((iconRaw - 75) / 5) * 5;
        if (iconScaleEl && String(iconScalePct) !== iconScaleEl.value) iconScaleEl.value = String(iconScalePct);
        const iconScale = iconScalePct / 100;
        const mpv = snapPillPadding(markerPillPaddingVEl && markerPillPaddingVEl.value || 4);
        const mph = snapPillPadding(markerPillPaddingHEl && markerPillPaddingHEl.value || 8);
        const markerPillPadding = mpv + ' ' + mph;
        const iconBgColor = (markerIconBgColorEl && markerIconBgColorEl.value) ? markerIconBgColorEl.value : '#ffffff';
        const iconBorderColor = (markerIconBorderColorEl && markerIconBorderColorEl.value) ? markerIconBorderColorEl.value : '#ffffff';
        const iconBorderRaw = Number.parseInt(markerIconBorderWidthEl && markerIconBorderWidthEl.value, 10);
        const iconBorderWidth = Math.max(0, Math.min(6, Number.isFinite(iconBorderRaw) ? iconBorderRaw : 2));
        const iconGlyphColor = (markerIconGlyphColorEl && markerIconGlyphColorEl.value) ? markerIconGlyphColorEl.value : '#ffffff';
        const iconBgMode = (!markerIconPillEl || markerIconPillEl.checked) ? 'fill' : 'stroke';
        const maxDist = Number(window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.markerLabelDragMaxPixels);
        const maxDistance = Number.isFinite(maxDist) && maxDist >= 0 ? Math.min(500, maxDist) : 25;
        const labelDistancePx = Math.max(0, Math.min(maxDistance, Number(markerLabelDistanceEl && markerLabelDistanceEl.value) || 0));
        const graphicsOpacityPct = Math.max(0, Math.min(100, graphicsOpacityEl && graphicsOpacityEl.value !== '' ? Number(graphicsOpacityEl.value) : 100));
        const graphicsOpacityTargets = {
          markers: !graphicsOpMarkersEl || !!graphicsOpMarkersEl.checked,
          markerLabels: !graphicsOpMarkerLabelsEl || !!graphicsOpMarkerLabelsEl.checked,
          textLabels: !graphicsOpTextLabelsEl || !!graphicsOpTextLabelsEl.checked,
          country: !graphicsOpCountryEl || !!graphicsOpCountryEl.checked,
          city: !graphicsOpCityEl || !!graphicsOpCityEl.checked,
          capital: !graphicsOpCapitalEl || !!graphicsOpCapitalEl.checked,
          custom: !graphicsOpCustomEl || !!graphicsOpCustomEl.checked
        };
        sm.setMarkerLabelDefaults({
          labelSquarer: true,
          labelBg: showPill,
          labelFillColor: pillColor,
          labelTextColor: textColor,
          labelFontSize: fontSize,
          labelPosition: 'below',
          iconScale: iconScale,
          labelPillPadding: markerPillPadding,
          iconBgColor: iconBgColor,
          iconBgMode: iconBgMode,
          iconBorderColor: iconBorderColor,
          iconBorderWidth: iconBorderWidth,
          iconGlyphColor: iconGlyphColor,
          labelDistancePx: labelDistancePx,
          graphicsOpacityPct: graphicsOpacityPct,
          graphicsOpacityTargets: graphicsOpacityTargets
        });
        const def = sm.getMarkerLabelDefaults ? sm.getMarkerLabelDefaults() : {};
        const markers = sm.getDraftMarkers ? sm.getDraftMarkers() : [];
        markers.forEach((m) => {
          if (m.type === 'text') {
            sm.updateDraftMarker(m.id, {});
          } else {
            sm.updateDraftMarker(m.id, {
              labelSquarer: def.labelSquarer,
              labelBg: def.labelBg,
              labelTextColor: def.labelTextColor,
              labelFillColor: def.labelFillColor,
              fontSize: def.labelFontSize,
              iconScale: def.iconScale,
              labelPillPadding: def.labelPillPadding,
              iconBgColor: def.iconBgColor,
              iconBgMode: def.iconBgMode,
              iconBorderColor: def.iconBorderColor,
              iconBorderWidth: def.iconBorderWidth,
              iconGlyphColor: def.iconGlyphColor
            });
          }
        });
        if (typeof sm.applyMarkerLabelDefaultsToAppliedMarkers === 'function') {
          sm.applyMarkerLabelDefaultsToAppliedMarkers();
        }
        applyGlobalGraphicsOpacity(def);
        if (typeof sm.refreshAppliedTextMarkerIcons === 'function') sm.refreshAppliedTextMarkerIcons();
        if (typeof this._pmRenderDraftMarkers === 'function') this._pmRenderDraftMarkers();
        if (typeof this._markSceneDirty === 'function' && this._isSceneEditModeActive()) this._markSceneDirty(true);
      };
      const applyLabelDefaults = () => {
        const showPill = labelShowPillEl ? labelShowPillEl.checked : true;
        const pillColor = (labelPillColorEl && labelPillColorEl.value) ? labelPillColorEl.value : '#ffffff';
        const pv = snapPillPadding(labelPillPaddingVEl && labelPillPaddingVEl.value || 2);
        const ph = snapPillPadding(labelPillPaddingHEl && labelPillPaddingHEl.value || 10);
        const pillPadding = pv + ' ' + ph;
        const textColor = (labelTextColorEl && labelTextColorEl.value) ? labelTextColorEl.value : '#000000';
        const fontSize = labelSizeEl ? Math.max(10, Math.min(48, parseInt(labelSizeEl.value, 10) || 14)) : 14;
        sm.setTextLabelDefaults({
          labelSquarer: true,
          labelBg: showPill,
          labelFillColor: pillColor,
          labelTextColor: textColor,
          labelFontSize: fontSize,
          labelPillPadding: pillPadding
        });
        try { localStorage.setItem(LS_BUILD_LABEL_PILL_PADDING, pillPadding); } catch (_) {}
        const def = sm.getTextLabelDefaults ? sm.getTextLabelDefaults() : {};
        const markers = sm.getDraftMarkers ? sm.getDraftMarkers() : [];
        markers.forEach((m) => {
          if (m.type === 'text') {
            sm.updateDraftMarker(m.id, {
              labelSquarer: def.labelSquarer,
              labelBg: def.labelBg,
              labelTextColor: def.labelTextColor,
              labelFillColor: def.labelFillColor,
              fontSize: def.labelFontSize,
              labelPillPadding: def.labelPillPadding
            });
          }
        });
        if (typeof sm.applyTextLabelDefaultsToAppliedMarkers === 'function') {
          sm.applyTextLabelDefaultsToAppliedMarkers();
        }
        const gdef = sm.getMarkerLabelDefaults ? sm.getMarkerLabelDefaults() : {};
        applyGlobalGraphicsOpacity(gdef);
        if (typeof this._pmRenderDraftMarkers === 'function') this._pmRenderDraftMarkers();
        if (typeof this._markSceneDirty === 'function' && this._isSceneEditModeActive()) this._markSceneDirty(true);
      };
      const syncMarkerStylesFromSM = () => {
        const def = sm.getMarkerLabelDefaults ? sm.getMarkerLabelDefaults() : {};
        if (showPillEl) showPillEl.checked = def.labelBg !== false;
        if (pillColorEl) pillColorEl.value = def.labelFillColor || '#ffffff';
        textColorEl.value = def.labelTextColor || '#000000';
        const fz = Math.max(10, Math.min(48, parseInt(def.labelFontSize, 10) || 12));
        sizeEl.value = String(fz);
        sizeValEl.textContent = String(fz);
        if (iconScaleEl && iconScaleValEl) {
          const sc = Math.max(0.75, Math.min(3, Number(def.iconScale) || 1));
          let pct = Math.round(sc * 100);
          pct = Math.max(75, Math.min(300, pct));
          pct = 75 + Math.round((pct - 75) / 5) * 5;
          iconScaleEl.value = String(pct);
          iconScaleValEl.textContent = pct + '%';
        }
        const mPadParts = (def.labelPillPadding && def.labelPillPadding.trim().split(/\s+/).map(p => parseInt(p, 10)).filter(n => !isNaN(n) && n >= 0)) || [];
        const mpv0 = snapPillPadding(mPadParts[0] ?? 4);
        const mph0 = snapPillPadding(mPadParts[1] ?? 8);
        if (markerPillPaddingVEl) markerPillPaddingVEl.value = mpv0;
        if (markerPillPaddingVValEl) markerPillPaddingVValEl.textContent = mpv0 + 'px';
        if (markerPillPaddingHEl) markerPillPaddingHEl.value = mph0;
        if (markerPillPaddingHValEl) markerPillPaddingHValEl.textContent = mph0 + 'px';
        if (markerIconBgColorEl) markerIconBgColorEl.value = def.iconBgColor || '#ffffff';
        if (markerIconBorderColorEl) markerIconBorderColorEl.value = def.iconBorderColor || '#ffffff';
        const borderRaw = Number.parseInt(def.iconBorderWidth, 10);
        const bw = Math.max(0, Math.min(6, Number.isFinite(borderRaw) ? borderRaw : 2));
        if (markerIconBorderWidthEl) markerIconBorderWidthEl.value = String(bw);
        if (markerIconBorderWidthValEl) markerIconBorderWidthValEl.textContent = bw + 'px';
        if (markerIconGlyphColorEl) markerIconGlyphColorEl.value = def.iconGlyphColor || '#ffffff';
        if (markerIconPillEl) markerIconPillEl.checked = def.iconBgMode !== 'stroke';
        if (markerLabelDistanceEl) {
          const maxDist = Number(window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.markerLabelDragMaxPixels);
          const maxDistance = Number.isFinite(maxDist) && maxDist >= 0 ? Math.min(500, maxDist) : 25;
          const stepDist = Number(window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.markerLabelDragSnapStepPixels);
          const step = Number.isFinite(stepDist) && stepDist > 0 ? Math.max(1, Math.min(500, stepDist)) : 4;
          const d = Math.max(0, Math.min(maxDistance, Math.round((Number(def.labelDistancePx) || 0) / step) * step));
          markerLabelDistanceEl.min = '0';
          markerLabelDistanceEl.max = String(maxDistance);
          markerLabelDistanceEl.step = String(step);
          markerLabelDistanceEl.value = String(d);
          if (markerLabelDistanceValEl) markerLabelDistanceValEl.textContent = d + 'px';
        }
        if (graphicsOpacityEl) {
          const go = Math.max(0, Math.min(100, Number(def.graphicsOpacityPct) || 100));
          graphicsOpacityEl.value = String(go);
          if (graphicsOpacityValEl) graphicsOpacityValEl.textContent = go + '%';
        }
        const targets = (def.graphicsOpacityTargets && typeof def.graphicsOpacityTargets === 'object') ? def.graphicsOpacityTargets : {};
        if (graphicsOpMarkersEl) graphicsOpMarkersEl.checked = targets.markers !== false;
        if (graphicsOpMarkerLabelsEl) graphicsOpMarkerLabelsEl.checked = targets.markerLabels !== false;
        if (graphicsOpTextLabelsEl) graphicsOpTextLabelsEl.checked = targets.textLabels !== false;
        if (graphicsOpCountryEl) graphicsOpCountryEl.checked = targets.country !== false;
        if (graphicsOpCityEl) graphicsOpCityEl.checked = targets.city !== false;
        if (graphicsOpCapitalEl) graphicsOpCapitalEl.checked = targets.capital !== false;
        if (graphicsOpCustomEl) graphicsOpCustomEl.checked = targets.custom !== false;
        applyGlobalGraphicsOpacity(def);
      };
      const syncLabelStylesFromSM = () => {
        const def = sm.getTextLabelDefaults ? sm.getTextLabelDefaults() : {};
        if (labelShowPillEl) labelShowPillEl.checked = def.labelBg !== false;
        if (labelPillColorEl) labelPillColorEl.value = def.labelFillColor || '#ffffff';
        const padParts = (def.labelPillPadding && def.labelPillPadding.trim().split(/\s+/).map(p => parseInt(p, 10)).filter(n => !isNaN(n) && n >= 0)) || [];
        const pv = snapPillPadding(padParts[0] ?? 2);
        const ph = snapPillPadding(padParts[1] ?? 10);
        if (labelPillPaddingVEl) labelPillPaddingVEl.value = pv;
        if (labelPillPaddingVValEl) labelPillPaddingVValEl.textContent = pv + 'px';
        if (labelPillPaddingHEl) labelPillPaddingHEl.value = ph;
        if (labelPillPaddingHValEl) labelPillPaddingHValEl.textContent = ph + 'px';
        if (labelTextColorEl) labelTextColorEl.value = def.labelTextColor || '#000000';
        const fz = Math.max(10, Math.min(48, parseInt(def.labelFontSize, 10) || 14));
        if (labelSizeEl) labelSizeEl.value = String(fz);
        if (labelSizeValEl) labelSizeValEl.textContent = String(fz);
      };
      const syncMarkerAndLabelStylesUI = () => {
        syncMarkerStylesFromSM();
        syncLabelStylesFromSM();
        if (typeof this._refreshScenePanelRangeFill === 'function') {
          const mRoot = document.getElementById('scene-subpane-markers');
          if (mRoot) mRoot.querySelectorAll('input.scene-mstyle-range').forEach((inp) => this._refreshScenePanelRangeFill(inp));
          if (graphicsOpacityEl) this._refreshScenePanelRangeFill(graphicsOpacityEl);
        }
      };
      syncMarkerAndLabelStylesUI();
      if (showPillEl) showPillEl.addEventListener('change', applyMarkerDefaults);
      if (pillColorEl) {
        pillColorEl.addEventListener('input', applyMarkerDefaults);
        pillColorEl.addEventListener('change', applyMarkerDefaults);
      }
      textColorEl.addEventListener('input', applyMarkerDefaults);
      textColorEl.addEventListener('change', applyMarkerDefaults);
      sizeEl.addEventListener('input', () => {
        sizeValEl.textContent = sizeEl.value;
        applyMarkerDefaults();
      });
      if (iconScaleEl && iconScaleValEl) {
        iconScaleEl.addEventListener('input', () => {
          iconScaleValEl.textContent = iconScaleEl.value + '%';
          applyMarkerDefaults();
        });
      }
      if (labelShowPillEl) labelShowPillEl.addEventListener('change', applyLabelDefaults);
      if (labelPillColorEl) {
        labelPillColorEl.addEventListener('input', applyLabelDefaults);
        labelPillColorEl.addEventListener('change', applyLabelDefaults);
      }
      const updateLabelPaddingVals = () => {
        if (labelPillPaddingVValEl && labelPillPaddingVEl) labelPillPaddingVValEl.textContent = labelPillPaddingVEl.value + 'px';
        if (labelPillPaddingHValEl && labelPillPaddingHEl) labelPillPaddingHValEl.textContent = labelPillPaddingHEl.value + 'px';
      };
      const updateMarkerPaddingVals = () => {
        if (markerPillPaddingVValEl && markerPillPaddingVEl) markerPillPaddingVValEl.textContent = markerPillPaddingVEl.value + 'px';
        if (markerPillPaddingHValEl && markerPillPaddingHEl) markerPillPaddingHValEl.textContent = markerPillPaddingHEl.value + 'px';
      };
      if (labelPillPaddingVEl) labelPillPaddingVEl.addEventListener('input', () => { updateLabelPaddingVals(); applyLabelDefaults(); });
      if (labelPillPaddingHEl) labelPillPaddingHEl.addEventListener('input', () => { updateLabelPaddingVals(); applyLabelDefaults(); });
      if (markerPillPaddingVEl) markerPillPaddingVEl.addEventListener('input', () => { updateMarkerPaddingVals(); applyMarkerDefaults(); });
      if (markerPillPaddingHEl) markerPillPaddingHEl.addEventListener('input', () => { updateMarkerPaddingVals(); applyMarkerDefaults(); });
      if (markerIconBgColorEl) markerIconBgColorEl.addEventListener('input', applyMarkerDefaults);
      if (markerIconBorderColorEl) markerIconBorderColorEl.addEventListener('input', applyMarkerDefaults);
      if (markerIconGlyphColorEl) markerIconGlyphColorEl.addEventListener('input', applyMarkerDefaults);
      if (markerIconPillEl) markerIconPillEl.addEventListener('change', applyMarkerDefaults);
      if (markerIconBorderWidthEl) {
        markerIconBorderWidthEl.addEventListener('input', () => {
          if (markerIconBorderWidthValEl) markerIconBorderWidthValEl.textContent = (parseInt(markerIconBorderWidthEl.value, 10) || 0) + 'px';
          applyMarkerDefaults();
        });
      }
      if (markerLabelDistanceEl) {
        markerLabelDistanceEl.addEventListener('input', () => {
          if (markerLabelDistanceValEl) markerLabelDistanceValEl.textContent = (parseInt(markerLabelDistanceEl.value, 10) || 0) + 'px';
          applyMarkerDefaults();
        });
      }
      if (graphicsOpacityEl) {
        graphicsOpacityEl.addEventListener('input', () => {
          if (graphicsOpacityValEl) graphicsOpacityValEl.textContent = (parseInt(graphicsOpacityEl.value, 10) || 0) + '%';
          applyMarkerDefaults();
        });
      }
      [graphicsOpMarkersEl, graphicsOpMarkerLabelsEl, graphicsOpTextLabelsEl, graphicsOpCountryEl, graphicsOpCityEl, graphicsOpCapitalEl, graphicsOpCustomEl]
        .forEach((el) => { if (el) el.addEventListener('change', applyMarkerDefaults); });
      if (labelTextColorEl) {
        labelTextColorEl.addEventListener('input', applyLabelDefaults);
        labelTextColorEl.addEventListener('change', applyLabelDefaults);
      }
      if (labelSizeEl) {
        labelSizeEl.addEventListener('input', () => {
          if (labelSizeValEl) labelSizeValEl.textContent = labelSizeEl.value;
          applyLabelDefaults();
        });
      }
      this._syncMarkerAndLabelStylesUI = syncMarkerAndLabelStylesUI;
    }
    if (this.mapCore && this.mapCore.getMap && !this._sceneDirtyMoveBound) {
      const map = this.mapCore.getMap();
      if (map) {
        const mapContainer = map.getContainer ? map.getContainer() : null;
        const markUserViewIntent = () => {
          // Small window to associate ensuing move/zoom events with explicit user interaction.
          this._sceneDirtyUserIntentUntil = Date.now() + 2500;
        };
        if (mapContainer && !mapContainer._sceneDirtyIntentBound) {
          mapContainer.addEventListener('pointerdown', markUserViewIntent, { passive: true });
          mapContainer.addEventListener('mousedown', markUserViewIntent, { passive: true });
          mapContainer.addEventListener('touchstart', markUserViewIntent, { passive: true });
          mapContainer.addEventListener('wheel', markUserViewIntent, { passive: true });
          mapContainer._sceneDirtyIntentBound = true;
        }
        const onUserViewChange = () => {
          const sceneOpen = scenePanel.classList.contains('scene-panel--open');
          const hasRecentUserIntent = Date.now() < (this._sceneDirtyUserIntentUntil || 0);
          if (sceneOpen && this._isSceneEditModeActive() && hasRecentUserIntent) this._markSceneDirty(true);
        };
        // dragend catches tiny pans that may not reliably trigger a visible status change path.
        map.on('dragend', onUserViewChange);
        map.on('moveend', onUserViewChange);
        map.on('zoomend', onUserViewChange);
        this._sceneDirtyMoveBound = true;
      }
    }
    // Country fill edits mark dirty via country-highlight UI (not addHighlight/clearAll —
    // those run during applyStory and would false-trigger “unsaved”).
    const movePanels = () => {
      try {
        const ch = document.getElementById('ch-panel');
        const lc = document.getElementById('label-colors-panel');
        const pm = document.getElementById('pm-panel');
        const beforeLcp = document.getElementById('scene-basemap-custom-labels-heading');
        if (lc && beforeLcp && beforeLcp.parentNode) {
          beforeLcp.parentNode.insertBefore(lc, beforeLcp);
        } else if (lc && tabBasemap && !tabBasemap.contains(lc)) {
          const inner = tabBasemap.querySelector('.scene-basemap-extended__inner');
          if (inner) inner.appendChild(lc);
          else tabBasemap.appendChild(lc);
        }
        if (ch && subpaneFills) subpaneFills.appendChild(ch);
        if (pm && subpanePresets) subpanePresets.appendChild(pm);
        if (pm) pm.classList.add('touch-pm-drafts-only');
      } catch (err) {
        console.warn('[Scene panel] movePanels failed:', err && err.message ? err.message : err);
      }
    };
    this._moveScenePanelsIntoTabs = movePanels;
    movePanels();
    setTimeout(movePanels, 500);
    setTimeout(movePanels, 1500);
    // Scene panel sliders: filled-track gradient (WebKit) — Dribbble-style progress bar
    const updateScenePanelRangeFill = (input) => {
      if (!input) return;
      // Always sync --sp-fill-pct to value (even when disabled) so the painted track matches the thumb.
      const min = input.min !== '' && input.min != null ? Number(input.min) : 0;
      const max = input.max !== '' && input.max != null ? Number(input.max) : 100;
      const val = Number(input.value);
      let pct = 50;
      if (Number.isFinite(min) && Number.isFinite(max) && max > min && Number.isFinite(val)) {
        pct = ((val - min) / (max - min)) * 100;
      }
      pct = Math.max(0, Math.min(100, pct));
      input.style.setProperty('--sp-fill-pct', pct + '%');
      // Thumb “rolls” along the rail (2¼ turns across min→max)
      const rolls = 2.25;
      input.style.setProperty('--sp-thumb-rotate', ((pct / 100) * 360 * rolls) + 'deg');
    };
    this._refreshScenePanelRangeFill = updateScenePanelRangeFill;
    const bindRangeFillsInRoot = (root) => {
      if (!root) return;
      root.querySelectorAll('input[type="range"]').forEach((input) => {
        if (input.dataset.spRangeFillBound) return;
        input.dataset.spRangeFillBound = '1';
        const go = () => updateScenePanelRangeFill(input);
        input.addEventListener('input', go);
        input.addEventListener('change', go);
        go();
        input.addEventListener('pointerdown', () => {
          if (input.disabled) return;
          input.classList.add('sp-range--dragging');
          const end = () => {
            input.classList.remove('sp-range--dragging');
            document.removeEventListener('pointerup', end);
            document.removeEventListener('pointercancel', end);
          };
          document.addEventListener('pointerup', end);
          document.addEventListener('pointercancel', end);
        });
      });
    };
    this._bindRangeFillsInRoot = bindRangeFillsInRoot;
    const bindScenePanelRangeFills = () => {
      bindRangeFillsInRoot(document.getElementById('scene-panel'));
      bindRangeFillsInRoot(document.getElementById('sm-edit-marker-box'));
    };
    bindScenePanelRangeFills();
    const mSubMarkers = document.getElementById('scene-subpane-markers');
    if (mSubMarkers) mSubMarkers.querySelectorAll('input[type="range"]').forEach(updateScenePanelRangeFill);
    if (typeof this._refreshLcpLabelRangeFills === 'function') this._refreshLcpLabelRangeFills();
    setTimeout(bindScenePanelRangeFills, 600);
    setTimeout(bindScenePanelRangeFills, 1600);
    // Do not auto-close Scene panel on map click.
    // Panel closes only via explicit "X" button.
    this.initializeNewsGrayscaleCheckbox();
    this._syncNewsTilePaneGrayscaleFilter();
    this.initializeMapBrightnessControl();
    this.initializeMaxScenesPerStoryControl();
    this.initializePresetFlyDurationControl();
    this.initializeSceneTransitionSpeedControl();
    this.initializePresetZoomOutControls();
    this.initializePresetFadeTimingControls();
    this.initializePresetMarkersFadeParallelControl();
    this._wireScenePanelDrag(scenePanel);
    window.addEventListener('resize', () => {
      if (document.documentElement.classList.contains('scene-panel-open') &&
          typeof this._syncMapLayoutForScenePanel === 'function') {
        this._syncMapLayoutForScenePanel();
      }
    });
  }

  /**
   * Legacy: we used to set `#map.map-news-skip-tile-filter` to avoid CSS filters when land borders were on
   * (same canvas as imagery). That made satellite greyscale never apply whenever borders were visible.
   * Greyscale now always runs when `map-style-news` is on; border hues may shift slightly on the canvas.
   */
  _syncNewsTilePaneGrayscaleFilter() {
    const mapEl = document.getElementById('map');
    if (!mapEl) return;
    mapEl.classList.remove('map-news-skip-tile-filter');
  }

  initializeNewsGrayscaleCheckbox() {
    const cb = document.getElementById('news-grayscale-cb');
    const mapEl = document.getElementById('map');
    const LS_KEY = 'touch_news_grayscale';
    const LS_GRAY_AMOUNT = 'touch_news_grayscale_amount';
    const grayAmountInp = document.getElementById('news-grayscale-amount');
    const grayAmountVal = document.getElementById('news-grayscale-amount-val');
    if (!cb || !mapEl) return;
    const applyGrayAmount = (pct) => {
      const v = Math.max(0, Math.min(100, parseInt(pct, 10)));
      const ratio = (v / 100).toFixed(2);
      mapEl.style.setProperty('--news-grayscale-amount', ratio);
      if (grayAmountInp) grayAmountInp.value = String(v);
      if (grayAmountVal) grayAmountVal.textContent = v + '%';
      if (grayAmountInp && typeof this._refreshScenePanelRangeFill === 'function') {
        this._refreshScenePanelRangeFill(grayAmountInp);
      }
    };
    const apply = (on) => {
      if (on) mapEl.classList.add('map-style-news'); else mapEl.classList.remove('map-style-news');
      const mc = window.app?.mapCore || window.mapCore;
      if (mc && mc.setNewsStyle) mc.setNewsStyle(on);
      if (mc?.landBordersLayer && mc._landBordersVisible) mc.landBordersLayer.setStyle({ color: '#ffffff', weight: 1.2, opacity: 0.7 });
      if (typeof this._syncNewsTilePaneGrayscaleFilter === 'function') this._syncNewsTilePaneGrayscaleFilter();
    };
    const syncGrayAvailabilityForBase = (baseName) => {
      const base = (baseName || '').toLowerCase();
      const isSat = base === 'satellite' || base === 'sat';
      if (cb) cb.disabled = !isSat;
      if (grayAmountInp) grayAmountInp.disabled = !isSat;
      // CUSTOM: no greyscale on the map. SATELLITE: use checkbox + strength only when checked.
      if (!isSat) {
        apply(false);
      } else {
        apply(!!cb.checked);
      }
      this._updateMapStyleNavLockState();
      if (grayAmountInp && typeof this._refreshScenePanelRangeFill === 'function') {
        this._refreshScenePanelRangeFill(grayAmountInp);
      }
      if (typeof this._syncNewsTilePaneGrayscaleFilter === 'function') this._syncNewsTilePaneGrayscaleFilter();
    };
    this._syncSceneGreyscaleAvailability = syncGrayAvailabilityForBase;
    try {
      let on = false;
      let amount = grayAmountInp ? grayAmountInp.value : 82;
      const basemapRaw = localStorage.getItem('touch_basemap_settings');
      if (basemapRaw) {
        const b = JSON.parse(basemapRaw);
        if (b && b.basemap) {
          on = !!b.basemap.grayscale;
          amount = b.basemap.grayscaleAmount != null ? b.basemap.grayscaleAmount : 82;
        }
      }
      if (basemapRaw == null) {
        const saved = localStorage.getItem(LS_KEY);
        on = saved === 'true';
        const savedAmount = localStorage.getItem(LS_GRAY_AMOUNT);
        amount = savedAmount != null ? savedAmount : amount;
      }
      cb.checked = on;
      applyGrayAmount(amount);
      apply(on);
      const ch = window.countryHighlight;
      const currentBase = ch && (typeof ch._currentBase === 'function' ? ch._currentBase() : ch._currentBase);
      const toAliasMap = { mb_basemap: 'basemap', mb_satellite: 'satellite', mb_dark: 'dark', mb_light: 'light' };
      const alias = currentBase ? (toAliasMap[currentBase] || currentBase) : 'basemap';
      syncGrayAvailabilityForBase(alias);
    } catch (_) {}
    cb.addEventListener('change', () => {
      const on = !!cb.checked;
      apply(on);
      if (typeof this._saveBasemapSettings === 'function') this._saveBasemapSettings();
      this._updateMapStyleNavLockState();
      if (this._isSceneEditModeActive()) this._markSceneDirty();
    });
    if (grayAmountInp) {
      grayAmountInp.addEventListener('input', () => {
        applyGrayAmount(grayAmountInp.value);
        if (typeof this._saveBasemapSettings === 'function') this._saveBasemapSettings();
        if (this._isSceneEditModeActive()) this._markSceneDirty();
      });
    }

    // Ensure control availability stays correct after deferred base map changes.
    setTimeout(() => {
      const ch = window.countryHighlight;
      const currentBase = ch && (typeof ch._currentBase === 'function' ? ch._currentBase() : ch._currentBase);
      if (currentBase) {
        const toAliasMap = { mb_basemap: 'basemap', mb_satellite: 'satellite', mb_dark: 'dark', mb_light: 'light' };
        syncGrayAvailabilityForBase(toAliasMap[currentBase] || currentBase);
      }
      this._updateMapStyleNavLockState();
    }, 200);
  }

  /** Global basemap brightness (40–160%, 100 = neutral). Persists in touch_basemap_settings; CSS --map-brightness on #map. */
  initializeMapBrightnessControl() {
    if (this._mapBrightnessControlBound) return;
    const mapEl = document.getElementById('map');
    const inp = document.getElementById('map-brightness-amount');
    const valEl = document.getElementById('map-brightness-amount-val');
    if (!mapEl || !inp) return;
    this._mapBrightnessControlBound = true;
    const clamp = (n) => {
      const x = Math.round(Number(n));
      return Number.isFinite(x) ? Math.max(40, Math.min(160, x)) : 100;
    };
    const applyPct = (pct) => {
      const v = clamp(pct);
      mapEl.style.setProperty('--map-brightness', (v / 100).toFixed(3));
      inp.value = String(v);
      if (valEl) valEl.textContent = v + '%';
      if (typeof this._refreshScenePanelRangeFill === 'function') this._refreshScenePanelRangeFill(inp);
    };
    inp.addEventListener('input', () => {
      applyPct(inp.value);
      if (typeof this._saveBasemapSettings === 'function') this._saveBasemapSettings();
      if (this._isSceneEditModeActive()) this._markSceneDirty();
    });
    applyPct(inp.value);
  }

  /**
   * Max scenes per story (2–12) + toolbar quick-slot count.
   * Postgres + signed in: saved per user via /api/user/max-scenes-per-story; file mode: localStorage + config only.
   */
  initializeMaxScenesPerStoryControl() {
    if (this._maxScenesControlBound) return;
    const inp = document.getElementById('scene-max-scenes-per-story');
    const valEl = document.getElementById('scene-max-scenes-per-story-val');
    if (!inp) return;
    this._maxScenesControlBound = true;
    const mapCfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map ? window.TOUCH_CONFIG.map : {};
    const fromCfg = Math.max(2, Math.min(12, parseInt(mapCfg.maxScenesPerStory, 10) || 12));
    let stored = null;
    try {
      const raw = localStorage.getItem('touch_max_scenes_per_story');
      if (raw != null && raw !== '') {
        const n = parseInt(raw, 10);
        if (!isNaN(n)) stored = Math.max(2, Math.min(12, n));
      }
    } catch (_) {}
    let serverN = null;
    try {
      if (window.__touchUserMaxScenesPerStory != null) {
        const x = Number(window.__touchUserMaxScenesPerStory);
        if (Number.isFinite(x)) serverN = Math.max(2, Math.min(12, x));
      }
    } catch (_) {}
    const v = serverN != null ? serverN : (stored != null ? stored : fromCfg);
    inp.value = String(v);
    if (valEl) valEl.textContent = String(v);
    let saveTimer = null;
    inp.addEventListener('input', () => {
      const n = Math.max(2, Math.min(12, parseInt(inp.value, 10) || fromCfg));
      try {
        localStorage.setItem('touch_max_scenes_per_story', String(n));
      } catch (_) {}
      if (valEl) valEl.textContent = String(n);
      if (typeof this._refreshScenePanelRangeFill === 'function') this._refreshScenePanelRangeFill(inp);
      const sm = window.storyManager;
      const canDbSave = !!(
        window.__touchStoriesUseDatabase &&
        sm &&
        typeof sm.canWritePresets === 'function' &&
        sm.canWritePresets()
      );
      if (!canDbSave) return;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(async () => {
        try {
          const r = await fetch('/api/user/max-scenes-per-story', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ maxScenesPerStory: n })
          });
          const data = await r.json().catch(() => ({}));
          if (r.ok && data && data.maxScenesPerStory != null) {
            window.__touchUserMaxScenesPerStory = Math.max(2, Math.min(12, Number(data.maxScenesPerStory)));
          }
          if (sm && typeof sm.loadSlots === 'function') await sm.loadSlots();
          if (typeof this._renderLocationSlotButtons === 'function') this._renderLocationSlotButtons();
        } catch (_) {}
      }, 400);
    });
    if (typeof this._refreshScenePanelRangeFill === 'function') this._refreshScenePanelRangeFill(inp);
  }

  /**
   * BASEMAP: camera fly duration 0.5–6.0 s (slider stores tenths 5–60 in `#preset-fly-duration-sec`).
   */
  initializePresetFlyDurationControl() {
    if (this._presetFlyDurationBound) return;
    const range = document.getElementById('preset-fly-duration-sec');
    const valEl = document.getElementById('preset-fly-duration-sec-val');
    if (!range) return;
    this._presetFlyDurationBound = true;
    const LS_SEC = 'touch_preset_fly_duration_sec';
    const i18n = window.TOUCH_I18N;
    const isAr = !!(i18n && typeof i18n.getLang === 'function' && i18n.getLang() === 'ar');
    const tr = (en, ar) => (isAr ? ar : en);

    const tenthsFromSec = (sec) => {
      const t = Math.round(Number(sec) * 10);
      return Math.max(5, Math.min(60, t));
    };
    const secFromTenths = (t) => Math.max(0.5, Math.min(6, Number(t) / 10));

    const loadValue = () => {
      const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
      const secSaved = parseFloat(localStorage.getItem(LS_SEC), 10);
      if (Number.isFinite(secSaved)) range.value = String(tenthsFromSec(secSaved));
      else {
        const a = cfg && typeof cfg.presetFlyDurationSeconds === 'number' ? cfg.presetFlyDurationSeconds : null;
        const b = cfg && typeof cfg.presetFlyFixedDurationSeconds === 'number' ? cfg.presetFlyFixedDurationSeconds : null;
        const csec = Number.isFinite(Number(a)) && Number(a) > 0 ? Number(a) : (Number.isFinite(Number(b)) && Number(b) > 0 ? Number(b) : 2);
        range.value = String(tenthsFromSec(csec));
      }
    };

    const applyUi = () => {
      const sec = secFromTenths(range.value);
      if (valEl) valEl.textContent = sec.toFixed(1) + ' s';
      range.title = tr('Camera fly when switching scenes (0.5–6.0 s)', 'طيران الكاميرا عند تبديل المشاهد (0.5–6.0 ث)');
      range.setAttribute('aria-label', tr('Scene fly duration in seconds', 'مدة طيران المشهد بالثواني'));
      if (typeof this._refreshScenePanelRangeFill === 'function') this._refreshScenePanelRangeFill(range);
    };

    const persist = () => {
      try {
        localStorage.setItem(LS_SEC, String(secFromTenths(range.value)));
        localStorage.setItem('touch_preset_fly_use_fixed', 'true');
      } catch (_) {}
    };

    loadValue();
    applyUi();
    range.addEventListener('input', () => {
      applyUi();
      persist();
    });
  }

  /** Legacy Basemap “transition speed” slider removed; story-manager uses multiplier 1. */
  initializeSceneTransitionSpeedControl() {
    if (this._presetSceneTransitionSpeedBound) return;
    this._presetSceneTransitionSpeedBound = true;
  }

  /** BASEMAP: optional two-stage fly (advanced) + fade-in lead (main row; shared with single-stage). */
  initializePresetZoomOutControls() {
    if (this._presetZoomOutControlsBound) return;
    const cb = document.getElementById('preset-zoomout-first-cb');
    const modeSel = document.getElementById('preset-zoomout-mode');
    const modeVal = document.getElementById('preset-zoomout-mode-val');
    const zoomRange = document.getElementById('preset-zoomout-country-zoom');
    const zoomVal = document.getElementById('preset-zoomout-country-zoom-val');
    const minWideRange = document.getElementById('preset-min-wide-zoom');
    const minWideVal = document.getElementById('preset-min-wide-zoom-val');
    const leadRange = document.getElementById('preset-zoomout-fadein-lead-ms');
    const leadVal = document.getElementById('preset-zoomout-fadein-lead-ms-val');
    if (!cb || !modeSel || !zoomRange || !minWideRange || !leadRange) return;
    this._presetZoomOutControlsBound = true;

    const LS_ENABLED = 'touch_preset_zoomout_enabled';
    const LS_MODE = 'touch_preset_zoomout_mode';
    const LS_COUNTRY_ZOOM = 'touch_preset_zoomout_country_zoom';
    const LS_MIN_WIDE_ZOOM = 'touch_preset_min_wide_zoom';
    const LS_FADEIN_LEAD_MS = 'touch_preset_zoomout_fadein_lead_ms';
    const LS_CAM_OUT_PCT = 'touch_preset_cam_out_pct';
    const LS_CAM_TRAVEL_PCT = 'touch_preset_cam_travel_pct';
    const LS_CAM_IN_PCT = 'touch_preset_cam_in_pct';

    const mapCfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
    const zCfg = mapCfg && mapCfg.presetZoomOutFirst ? mapCfg.presetZoomOutFirst : {};

    const clampZoom = (v) => {
      const n = Number(v);
      if (!Number.isFinite(n)) return 6;
      return Math.max(3, Math.min(8, n));
    };
    const clampMinWideZoom = (v) => {
      const n = Number(v);
      if (!Number.isFinite(n)) return 6.15;
      return Math.round(Math.max(4, Math.min(7, n)) * 100) / 100;
    };
    const clampLeadMs = (v) => {
      const n = Math.round(Number(v));
      if (!Number.isFinite(n)) return 250;
      return Math.max(0, Math.min(1000, n));
    };
    const clampPct = (v, lo, hi, def) => {
      if (v === null || v === undefined || v === '') return def;
      const n = Math.round(Number(v));
      if (!Number.isFinite(n)) return def;
      return Math.max(lo, Math.min(hi, n));
    };
    const normMode = (m) => (String(m || '').toLowerCase() === 'distance' ? 'distance' : 'midpoint-country');

    /** Legacy camera % keys (no UI sliders): read + normalize to 100% for localStorage. */
    const readCamSplitForPersist = () => {
      const defO = zCfg && Number.isFinite(zCfg.camOutPct) ? Math.round(zCfg.camOutPct) : 25;
      const defT = zCfg && Number.isFinite(zCfg.camTravelPct) ? Math.round(zCfg.camTravelPct) : 45;
      const defI = zCfg && Number.isFinite(zCfg.camInPct) ? Math.round(zCfg.camInPct) : 30;
      let out = clampPct(localStorage.getItem(LS_CAM_OUT_PCT), 10, 70, defO);
      let travel = clampPct(localStorage.getItem(LS_CAM_TRAVEL_PCT), 10, 80, defT);
      let inPct = clampPct(localStorage.getItem(LS_CAM_IN_PCT), 10, 70, defI);
      const sum = out + travel + inPct;
      if (sum !== 100) {
        const k = 100 / sum;
        out = Math.max(10, Math.min(70, Math.round(out * k)));
        travel = Math.max(10, Math.min(80, Math.round(travel * k)));
        inPct = 100 - out - travel;
        inPct = Math.max(10, Math.min(70, inPct));
        const s2 = out + travel + inPct;
        if (s2 !== 100) inPct += 100 - s2;
      }
      return { out, travel, inPct };
    };

    const applyUi = () => {
      const mode = normMode(modeSel.value);
      modeSel.value = mode;
      const z = clampZoom(zoomRange.value);
      zoomRange.value = String(z);
      const midpoint = mode === 'midpoint-country';
      zoomRange.disabled = !midpoint;
      minWideRange.disabled = midpoint;
      if (modeVal) modeVal.textContent = midpoint ? 'Midpoint' : 'Distance';
      if (zoomVal) zoomVal.textContent = z.toFixed(1);
      const mw = clampMinWideZoom(minWideRange.value);
      minWideRange.value = String(mw);
      if (minWideVal) minWideVal.textContent = mw.toFixed(2);
      const leadMs = clampLeadMs(leadRange.value);
      leadRange.value = String(leadMs);
      if (leadVal) leadVal.textContent = leadMs + ' ms';
      if (typeof this._refreshScenePanelRangeFill === 'function') this._refreshScenePanelRangeFill(zoomRange);
      if (typeof this._refreshScenePanelRangeFill === 'function') this._refreshScenePanelRangeFill(leadRange);
      if (typeof this._refreshScenePanelRangeFill === 'function') this._refreshScenePanelRangeFill(minWideRange);
    };

    try {
      const s = localStorage.getItem(LS_ENABLED);
      if (s === 'true' || s === 'false') cb.checked = s === 'true';
      else cb.checked = !!(zCfg && zCfg.enabled === true);
    } catch (_) {
      cb.checked = !!(zCfg && zCfg.enabled === true);
    }
    try {
      const s = localStorage.getItem(LS_MODE);
      if (s) modeSel.value = normMode(s);
      else modeSel.value = normMode(zCfg && zCfg.mode);
    } catch (_) {
      modeSel.value = normMode(zCfg && zCfg.mode);
    }
    try {
      const s = localStorage.getItem(LS_COUNTRY_ZOOM);
      if (s != null) zoomRange.value = String(clampZoom(s));
      else zoomRange.value = String(clampZoom(zCfg && zCfg.countryZoom != null ? zCfg.countryZoom : 6));
    } catch (_) {
      zoomRange.value = String(clampZoom(zCfg && zCfg.countryZoom != null ? zCfg.countryZoom : 6));
    }
    try {
      const s = localStorage.getItem(LS_MIN_WIDE_ZOOM);
      const defMw = zCfg && Number.isFinite(Number(zCfg.minWideZoom)) ? Number(zCfg.minWideZoom) : 6.15;
      if (s != null) minWideRange.value = String(clampMinWideZoom(s));
      else minWideRange.value = String(clampMinWideZoom(defMw));
    } catch (_) {
      const defMw = zCfg && Number.isFinite(Number(zCfg.minWideZoom)) ? Number(zCfg.minWideZoom) : 6.15;
      minWideRange.value = String(clampMinWideZoom(defMw));
    }
    try {
      const s = localStorage.getItem(LS_FADEIN_LEAD_MS);
      if (s != null) leadRange.value = String(clampLeadMs(s));
      else leadRange.value = '250';
    } catch (_) {
      leadRange.value = '250';
    }
    applyUi();
    try {
      const s0 = localStorage.getItem(LS_ENABLED);
      if (s0 !== 'true' && s0 !== 'false') {
        localStorage.setItem(LS_ENABLED, cb.checked ? 'true' : 'false');
      }
    } catch (_) {}

    const persist = () => {
      try {
        const split = readCamSplitForPersist();
        localStorage.setItem(LS_ENABLED, cb.checked ? 'true' : 'false');
        localStorage.setItem(LS_MODE, normMode(modeSel.value));
        localStorage.setItem(LS_COUNTRY_ZOOM, String(clampZoom(zoomRange.value)));
        localStorage.setItem(LS_MIN_WIDE_ZOOM, String(clampMinWideZoom(minWideRange.value)));
        localStorage.setItem(LS_FADEIN_LEAD_MS, String(clampLeadMs(leadRange.value)));
        localStorage.setItem(LS_CAM_OUT_PCT, String(split.out));
        localStorage.setItem(LS_CAM_TRAVEL_PCT, String(split.travel));
        localStorage.setItem(LS_CAM_IN_PCT, String(split.inPct));
      } catch (_) {}
    };

    cb.addEventListener('change', persist);
    modeSel.addEventListener('change', () => { applyUi(); persist(); });
    zoomRange.addEventListener('input', () => { applyUi(); persist(); });
    minWideRange.addEventListener('input', () => { applyUi(); persist(); });
    leadRange.addEventListener('input', () => { applyUi(); persist(); });
  }

  /** BASEMAP: preset transition fade out / fade in (ms); localStorage overrides config. */
  initializePresetFadeTimingControls() {
    if (this._presetFadeTimingBound) return;
    const outRange = document.getElementById('preset-fade-out-ms');
    const outVal = document.getElementById('preset-fade-out-ms-val');
    const inRange = document.getElementById('preset-fade-in-ms');
    const inVal = document.getElementById('preset-fade-in-ms-val');
    if (!outRange || !inRange) return;
    this._presetFadeTimingBound = true;
    const LS_OUT = 'touch_preset_fade_out_ms';
    const LS_IN = 'touch_preset_fade_in_ms';
    const mapCfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
    const defFadeOut = mapCfg && typeof mapCfg.presetTransitionFadeOutMs === 'number' ? mapCfg.presetTransitionFadeOutMs : 350;
    const defFadeIn = mapCfg && typeof mapCfg.presetTransitionFadeInMs === 'number' ? mapCfg.presetTransitionFadeInMs : 400;
    const clamp = (n, def) => {
      const x = Math.round(Number(n));
      if (!Number.isFinite(x)) return def;
      return Math.min(5000, Math.max(200, x));
    };
    const wire = (range, valEl, lsKey, cfgKey, defVal) => {
      const applyUi = () => {
        const ms = clamp(range.value, defVal);
        range.value = String(ms);
        if (valEl) valEl.textContent = ms + ' ms';
        if (typeof this._refreshScenePanelRangeFill === 'function') this._refreshScenePanelRangeFill(range);
      };
      const persist = () => {
        try { localStorage.setItem(lsKey, String(clamp(range.value, defVal))); } catch (_) {}
      };
      try {
        const saved = parseInt(localStorage.getItem(lsKey), 10);
        if (Number.isFinite(saved)) range.value = String(clamp(saved, defVal));
        else {
          const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
          const c = cfg && typeof cfg[cfgKey] === 'number' ? cfg[cfgKey] : null;
          if (c != null) range.value = String(clamp(c, defVal));
        }
      } catch (_) {}
      applyUi();
      range.addEventListener('input', () => {
        applyUi();
        persist();
      });
    };
    wire(outRange, outVal, LS_OUT, 'presetTransitionFadeOutMs', defFadeOut);
    wire(inRange, inVal, LS_IN, 'presetTransitionFadeInMs', defFadeIn);
  }

  /** BASEMAP: fade in all new markers together on same-basemap preset switches (localStorage overrides config). */
  initializePresetMarkersFadeParallelControl() {
    if (this._presetMarkersFadeParallelBound) return;
    const cb = document.getElementById('preset-markers-fade-parallel-cb');
    if (!cb) return;
    this._presetMarkersFadeParallelBound = true;
    const LS = 'touch_preset_markers_fade_parallel';
    try {
      const s = localStorage.getItem(LS);
      if (s === 'true') cb.checked = true;
      else if (s === 'false') cb.checked = false;
      else {
        const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
        cb.checked = !!(cfg && cfg.presetMarkersFadeInParallel);
      }
    } catch (_) {}
    cb.addEventListener('change', () => {
      try { localStorage.setItem(LS, cb.checked ? 'true' : 'false'); } catch (_) {}
    });
  }

  /**
   * Reset preset fly / crossfade / marker-fade UI + localStorage to TOUCH_CONFIG.map defaults
   * (used by “Reset to defaults” in the label panel).
   */
  _resetPresetMotionControlsToDefaults() {
    const i18n = window.TOUCH_I18N;
    const isAr = !!(i18n && typeof i18n.getLang === 'function' && i18n.getLang() === 'ar');
    const tr = (en, ar) => (isAr ? ar : en);
    const mapCfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
    const fadeOutMs = (() => {
      const c = mapCfg && mapCfg.presetTransitionFadeOutMs;
      const x = Math.round(Number(c));
      if (Number.isFinite(x)) return Math.min(5000, Math.max(200, x));
      return 350;
    })();
    const fadeInMs = (() => {
      const c = mapCfg && mapCfg.presetTransitionFadeInMs;
      const x = Math.round(Number(c));
      if (Number.isFinite(x)) return Math.min(5000, Math.max(200, x));
      return 400;
    })();
    let flySec = mapCfg && typeof mapCfg.presetFlyDurationSeconds === 'number' ? mapCfg.presetFlyDurationSeconds : null;
    if (!Number.isFinite(Number(flySec)) || Number(flySec) <= 0) {
      const fb = mapCfg && typeof mapCfg.presetFlyFixedDurationSeconds === 'number' ? mapCfg.presetFlyFixedDurationSeconds : null;
      flySec = Number.isFinite(Number(fb)) && Number(fb) > 0 ? Number(fb) : 2;
    }
    flySec = Math.max(0.5, Math.min(6, Number(flySec)));
    const tenthsFromSec = (sec) => {
      const t = Math.round(Number(sec) * 10);
      return Math.max(5, Math.min(60, t));
    };

    const zDef = mapCfg && mapCfg.presetZoomOutFirst ? mapCfg.presetZoomOutFirst : {};
    const zoomOutOn = !!(zDef && zDef.enabled);

    try {
      localStorage.setItem('touch_preset_fly_use_fixed', 'true');
      localStorage.setItem('touch_preset_fly_duration_sec', String(flySec));
      localStorage.setItem('touch_preset_scene_transition_speed_pct', '100');
      localStorage.setItem('touch_preset_zoomout_enabled', zoomOutOn ? 'true' : 'false');
      localStorage.setItem('touch_preset_zoomout_mode', 'distance');
      localStorage.setItem('touch_preset_zoomout_country_zoom', '8');
      localStorage.setItem('touch_preset_min_wide_zoom', '6.15');
      localStorage.setItem('touch_preset_zoomout_stage1_ratio', '60');
      localStorage.setItem('touch_preset_zoomout_fadein_lead_ms', '250');
      localStorage.setItem('touch_preset_cam_out_pct', '25');
      localStorage.setItem('touch_preset_cam_travel_pct', '45');
      localStorage.setItem('touch_preset_cam_in_pct', '30');
      localStorage.setItem('touch_preset_fade_out_ms', String(fadeOutMs));
      localStorage.setItem('touch_preset_fade_in_ms', String(fadeInMs));
      localStorage.setItem('touch_preset_markers_fade_parallel', 'true');
      localStorage.removeItem('touch_preset_zoomout_min_zoom_delta');
    } catch (_) {}

    const flyRange = document.getElementById('preset-fly-duration-sec');
    const flyVal = document.getElementById('preset-fly-duration-sec-val');
    if (flyRange) {
      flyRange.value = String(tenthsFromSec(flySec));
      if (flyVal) flyVal.textContent = flySec.toFixed(1) + ' s';
      flyRange.title = tr('Camera fly when switching scenes (0.5–6.0 s)', 'طيران الكاميرا عند تبديل المشاهد (0.5–6.0 ث)');
      flyRange.setAttribute('aria-label', tr('Scene fly duration in seconds', 'مدة طيران المشهد بالثواني'));
      if (typeof this._refreshScenePanelRangeFill === 'function') this._refreshScenePanelRangeFill(flyRange);
    }

    const zCb = document.getElementById('preset-zoomout-first-cb');
    const zMode = document.getElementById('preset-zoomout-mode');
    const zModeVal = document.getElementById('preset-zoomout-mode-val');
    const zRange = document.getElementById('preset-zoomout-country-zoom');
    const zVal = document.getElementById('preset-zoomout-country-zoom-val');
    const mwRange = document.getElementById('preset-min-wide-zoom');
    const mwVal = document.getElementById('preset-min-wide-zoom-val');
    const zLead = document.getElementById('preset-zoomout-fadein-lead-ms');
    const zLeadVal = document.getElementById('preset-zoomout-fadein-lead-ms-val');
    if (zCb) zCb.checked = zoomOutOn;
    if (zMode) zMode.value = 'distance';
    if (zModeVal) zModeVal.textContent = tr('Distance', 'المسافة');
    if (zRange) {
      zRange.value = '8';
      zRange.disabled = true;
      if (zVal) zVal.textContent = '8.0';
      if (typeof this._refreshScenePanelRangeFill === 'function') this._refreshScenePanelRangeFill(zRange);
    }
    if (mwRange) {
      mwRange.value = '6.15';
      mwRange.disabled = false;
      if (mwVal) mwVal.textContent = '6.15';
      if (typeof this._refreshScenePanelRangeFill === 'function') this._refreshScenePanelRangeFill(mwRange);
    }
    if (zLead) {
      zLead.value = '250';
      if (zLeadVal) zLeadVal.textContent = '250 ms';
      if (typeof this._refreshScenePanelRangeFill === 'function') this._refreshScenePanelRangeFill(zLead);
    }

    const outR = document.getElementById('preset-fade-out-ms');
    const outV = document.getElementById('preset-fade-out-ms-val');
    const inR = document.getElementById('preset-fade-in-ms');
    const inV = document.getElementById('preset-fade-in-ms-val');
    if (outR) {
      outR.value = String(fadeOutMs);
      if (outV) outV.textContent = fadeOutMs + ' ms';
      if (typeof this._refreshScenePanelRangeFill === 'function') this._refreshScenePanelRangeFill(outR);
    }
    if (inR) {
      inR.value = String(fadeInMs);
      if (inV) inV.textContent = fadeInMs + ' ms';
      if (typeof this._refreshScenePanelRangeFill === 'function') this._refreshScenePanelRangeFill(inR);
    }

    const parCb = document.getElementById('preset-markers-fade-parallel-cb');
    if (parCb) parCb.checked = true;
  }

  /**
   * After writing preset-motion keys to localStorage (e.g. basemap template apply), refresh
   * the Scene panel controls to match without reloading the page.
   */
  _syncPresetMotionUiFromLocalStorage() {
    const i18n = window.TOUCH_I18N;
    const isAr = !!(i18n && typeof i18n.getLang === 'function' && i18n.getLang() === 'ar');
    const tr = (en, ar) => (isAr ? ar : en);
    const tenthsFromSec = (sec) => {
      const t = Math.round(Number(sec) * 10);
      return Math.max(5, Math.min(60, t));
    };
    const secFromTenths = (t) => Math.max(0.5, Math.min(6, Number(t) / 10));

    const flyRange = document.getElementById('preset-fly-duration-sec');
    const flyVal = document.getElementById('preset-fly-duration-sec-val');
    if (flyRange) {
      const mapCfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
      const secSaved = parseFloat(localStorage.getItem('touch_preset_fly_duration_sec'), 10);
      if (Number.isFinite(secSaved)) flyRange.value = String(tenthsFromSec(secSaved));
      else {
        const a = mapCfg && typeof mapCfg.presetFlyDurationSeconds === 'number' ? mapCfg.presetFlyDurationSeconds : null;
        const b = mapCfg && typeof mapCfg.presetFlyFixedDurationSeconds === 'number' ? mapCfg.presetFlyFixedDurationSeconds : null;
        const csec = Number.isFinite(Number(a)) && Number(a) > 0 ? Number(a) : (Number.isFinite(Number(b)) && Number(b) > 0 ? Number(b) : 2);
        flyRange.value = String(tenthsFromSec(csec));
      }
      const sec = secFromTenths(flyRange.value);
      if (flyVal) flyVal.textContent = sec.toFixed(1) + ' s';
      flyRange.title = tr('Camera fly when switching scenes (0.5–6.0 s)', 'طيران الكاميرا عند تبديل المشاهد (0.5–6.0 ث)');
      flyRange.setAttribute('aria-label', tr('Scene fly duration in seconds', 'مدة طيران المشهد بالثواني'));
      if (typeof this._refreshScenePanelRangeFill === 'function') this._refreshScenePanelRangeFill(flyRange);
    }

    const zCb = document.getElementById('preset-zoomout-first-cb');
    const modeSel = document.getElementById('preset-zoomout-mode');
    const modeVal = document.getElementById('preset-zoomout-mode-val');
    const zoomRange = document.getElementById('preset-zoomout-country-zoom');
    const zoomVal = document.getElementById('preset-zoomout-country-zoom-val');
    const minWideRange = document.getElementById('preset-min-wide-zoom');
    const minWideVal = document.getElementById('preset-min-wide-zoom-val');
    const leadRange = document.getElementById('preset-zoomout-fadein-lead-ms');
    const leadVal = document.getElementById('preset-zoomout-fadein-lead-ms-val');
    const fadeOutRange = document.getElementById('preset-fade-out-ms');
    const fadeOutVal = document.getElementById('preset-fade-out-ms-val');
    const fadeInRange = document.getElementById('preset-fade-in-ms');
    const fadeInVal = document.getElementById('preset-fade-in-ms-val');
    if (zCb && modeSel && zoomRange && minWideRange && leadRange) {
      const mapCfgZ = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
      const zCfg = mapCfgZ && mapCfgZ.presetZoomOutFirst ? mapCfgZ.presetZoomOutFirst : {};
      const clampZoom = (v) => {
        const n = Number(v);
        if (!Number.isFinite(n)) return 6;
        return Math.max(3, Math.min(8, n));
      };
      const clampMinWideZoom = (v) => {
        const n = Number(v);
        if (!Number.isFinite(n)) return 6.15;
        return Math.round(Math.max(4, Math.min(7, n)) * 100) / 100;
      };
      const clampLeadMs = (v) => {
        const n = Math.round(Number(v));
        if (!Number.isFinite(n)) return 250;
        return Math.max(0, Math.min(1000, n));
      };
      const normMode = (m) => (String(m || '').toLowerCase() === 'distance' ? 'distance' : 'midpoint-country');
      try {
        const s = localStorage.getItem('touch_preset_zoomout_enabled');
        if (s === 'true' || s === 'false') zCb.checked = s === 'true';
        else zCb.checked = !!(zCfg && zCfg.enabled === true);
      } catch (_) {
        zCb.checked = !!(zCfg && zCfg.enabled === true);
      }
      try {
        const s = localStorage.getItem('touch_preset_zoomout_mode');
        if (s) modeSel.value = normMode(s);
        else modeSel.value = normMode(zCfg && zCfg.mode);
      } catch (_) {
        modeSel.value = normMode(zCfg && zCfg.mode);
      }
      try {
        const s = localStorage.getItem('touch_preset_zoomout_country_zoom');
        if (s != null) zoomRange.value = String(clampZoom(s));
        else zoomRange.value = String(clampZoom(zCfg && zCfg.countryZoom != null ? zCfg.countryZoom : 6));
      } catch (_) {
        zoomRange.value = String(clampZoom(zCfg && zCfg.countryZoom != null ? zCfg.countryZoom : 6));
      }
      try {
        const s = localStorage.getItem('touch_preset_min_wide_zoom');
        const defMw = zCfg && Number.isFinite(Number(zCfg.minWideZoom)) ? Number(zCfg.minWideZoom) : 6.15;
        if (s != null) minWideRange.value = String(clampMinWideZoom(s));
        else minWideRange.value = String(clampMinWideZoom(defMw));
      } catch (_) {
        const defMw = zCfg && Number.isFinite(Number(zCfg.minWideZoom)) ? Number(zCfg.minWideZoom) : 6.15;
        minWideRange.value = String(clampMinWideZoom(defMw));
      }
      try {
        const s = localStorage.getItem('touch_preset_zoomout_fadein_lead_ms');
        if (s != null) leadRange.value = String(clampLeadMs(s));
        else leadRange.value = '250';
      } catch (_) {
        leadRange.value = '250';
      }
      const mode = normMode(modeSel.value);
      modeSel.value = mode;
      const midpoint = mode === 'midpoint-country';
      zoomRange.disabled = !midpoint;
      minWideRange.disabled = midpoint;
      if (modeVal) modeVal.textContent = midpoint ? tr('Midpoint', 'منتصف') : tr('Distance', 'المسافة');
      const z = clampZoom(zoomRange.value);
      zoomRange.value = String(z);
      if (zoomVal) zoomVal.textContent = z.toFixed(1);
      const mw = clampMinWideZoom(minWideRange.value);
      minWideRange.value = String(mw);
      if (minWideVal) minWideVal.textContent = mw.toFixed(2);
      const leadMs = clampLeadMs(leadRange.value);
      leadRange.value = String(leadMs);
      if (leadVal) leadVal.textContent = leadMs + ' ms';
      [zoomRange, leadRange, minWideRange].forEach((el) => {
        if (el && typeof this._refreshScenePanelRangeFill === 'function') this._refreshScenePanelRangeFill(el);
      });
    }

    const mapCfgFade = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
    const defFadeOut = mapCfgFade && typeof mapCfgFade.presetTransitionFadeOutMs === 'number' ? mapCfgFade.presetTransitionFadeOutMs : 350;
    const defFadeIn = mapCfgFade && typeof mapCfgFade.presetTransitionFadeInMs === 'number' ? mapCfgFade.presetTransitionFadeInMs : 400;
    const clampFade = (n, def) => {
      const x = Math.round(Number(n));
      if (!Number.isFinite(x)) return def;
      return Math.min(5000, Math.max(200, x));
    };
    if (fadeOutRange && fadeOutVal) {
      try {
        const saved = parseInt(localStorage.getItem('touch_preset_fade_out_ms'), 10);
        fadeOutRange.value = String(clampFade(Number.isFinite(saved) ? saved : defFadeOut, defFadeOut));
      } catch (_) {
        fadeOutRange.value = String(defFadeOut);
      }
      fadeOutVal.textContent = clampFade(fadeOutRange.value, defFadeOut) + ' ms';
      if (typeof this._refreshScenePanelRangeFill === 'function') this._refreshScenePanelRangeFill(fadeOutRange);
    }
    if (fadeInRange && fadeInVal) {
      try {
        const saved = parseInt(localStorage.getItem('touch_preset_fade_in_ms'), 10);
        fadeInRange.value = String(clampFade(Number.isFinite(saved) ? saved : defFadeIn, defFadeIn));
      } catch (_) {
        fadeInRange.value = String(defFadeIn);
      }
      fadeInVal.textContent = clampFade(fadeInRange.value, defFadeIn) + ' ms';
      if (typeof this._refreshScenePanelRangeFill === 'function') this._refreshScenePanelRangeFill(fadeInRange);
    }

    const parCb = document.getElementById('preset-markers-fade-parallel-cb');
    if (parCb) {
      try {
        const s = localStorage.getItem('touch_preset_markers_fade_parallel');
        if (s === 'true') parCb.checked = true;
        else if (s === 'false') parCb.checked = false;
        else {
          const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
          parCb.checked = !!(cfg && cfg.presetMarkersFadeInParallel);
        }
      } catch (_) {}
    }
  }

  /** @deprecated Scene panel is viewport-docked; kept for callers that still invoke it. */
  updateScenePanelPosition() {
    if (typeof this._syncMapLayoutForScenePanel === 'function') this._syncMapLayoutForScenePanel();
  }

  /** @deprecated Drag positioning removed — panel is fixed to the right edge. */
  restoreScenePanelPosition() {}

  /** @deprecated */
  _clampScenePanelStrict(_panel) {}

  /** @deprecated */
  _clampScenePanelLoose(_panel) {}

  clampOpenScenePanelToViewport() {}

  /** Scene panel is fixed full-height on the right; header drag disabled. */
  _wireScenePanelDrag(panel) {
    const header = panel && panel.querySelector('.scene-panel-header');
    if (header && !header.dataset.dragWired) header.dataset.dragWired = '1';
  }

  // ── Map Style button (in zoom panel, below Aa) ──────────────────────────
  initializeMapStyleBtn() {
    const btn   = document.getElementById('map-style-btn');
    const panel = document.getElementById('ch-panel');
    const close = document.getElementById('ch-close');
    if (!btn) return;

    // Country-highlight may not be ready yet — wait up to 3 s for the panel
    const wire = () => {
      const p = document.getElementById('ch-panel');
      if (!p) { setTimeout(wire, 300); return; }

      btn.addEventListener('click', () => {
        const isOpen = p.classList.toggle('ch-panel--open');
        btn.classList.toggle('ms-active', isOpen);
        if (isOpen) {
          this.updateMapStylePanelPosition();
          // Refresh scene library each time panel opens (catches first-open timing edge case)
          if (window.countryHighlight && window.countryHighlight._populateStories) {
            window.countryHighlight._populateStories();
          }
          // Close other panels
          const lcPanel = document.getElementById('label-colors-panel');
          const lcBtn   = document.getElementById('label-colors-btn');
          lcPanel && lcPanel.classList.remove('lcp-open');
          lcBtn   && lcBtn.classList.remove('lcp-active');
          const poiPanel = document.getElementById('poi-panel');
          const poiBtn   = document.getElementById('poi-btn');
          poiPanel && poiPanel.classList.remove('poi-panel--open');
          poiBtn   && poiBtn.classList.remove('poi-active');
        }
      });

      const closeEl = p.querySelector('#ch-close');
      closeEl && closeEl.addEventListener('click', () => {
        btn.classList.remove('ms-active');
      });
    };
    wire();
  }

  /** Modular Live Data column: tint for SVG markers on the map (localStorage + scene JSON `iconColor`). */
  initializeToolbarMarkerColorControls() {
    const inp = document.getElementById('toolbar-marker-icon-color');
    const reset = document.getElementById('toolbar-marker-icon-color-reset');
    if (!inp) return;
    const KEY = 'touch_toolbar_marker_icon_color';
    const norm =
      window.MarkerSystem && typeof window.MarkerSystem._normalizeIconColor === 'function'
        ? (v) => window.MarkerSystem._normalizeIconColor(v)
        : () => null;
    const syncFromStorage = () => {
      let c = null;
      try {
        c = norm(localStorage.getItem(KEY));
      } catch (_) {}
      inp.value = c || '#6b6560';
    };
    syncFromStorage();
    let tmr;
    const scheduleRefresh = () => {
      clearTimeout(tmr);
      tmr = setTimeout(() => {
        const ms = this.getMarkerSystem && this.getMarkerSystem();
        if (ms && typeof ms.refreshLiveToolbarMarkerAppearance === 'function') {
          ms.refreshLiveToolbarMarkerAppearance();
        }
      }, 140);
    };
    const onPick = () => {
      try {
        localStorage.setItem(KEY, inp.value);
      } catch (_) {}
      scheduleRefresh();
    };
    inp.addEventListener('input', onPick);
    inp.addEventListener('change', onPick);
    if (reset) {
      reset.addEventListener('click', () => {
        try {
          localStorage.removeItem(KEY);
        } catch (_) {}
        syncFromStorage();
        scheduleRefresh();
      });
    }
  }

  /** Render one toolbar preset button per slot (from storyManager slots). Two columns: 1–6 left, 7–12 right. */
  _renderLocationSlotButtons() {
    const container = document.getElementById('location-slot-buttons');
    if (!container) return;
    const sm = window.storyManager;
    const slots = sm ? sm.getSlots() : [];
    container.innerHTML = '';
    const col1 = document.createElement('div');
    col1.className = 'location-slot-col';
    const col2 = document.createElement('div');
    col2.className = 'location-slot-col';
    const assigned = Array.isArray(slots)
      ? slots
          .filter((s) => s && s.storyId)
          .sort((a, b) => (Number(a && a.slot) || 0) - (Number(b && b.slot) || 0))
      : [];
    assigned.forEach((s, index) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tool-btn location-btn';
      btn.dataset.slot = String(s.slot);
      btn.dataset.lat = '0';
      btn.dataset.lng = '0';
      btn.dataset.zoom = '2';
      btn.dataset.origLabel = 'P' + s.slot;
      btn.dataset.slotLabel = 'P' + s.slot;
      const hasValid = !!(s.storyId);
      const label = hasValid ? String(s.name || s.storyId) : ('P' + s.slot);
      btn.textContent = label;
      btn.setAttribute('aria-label', hasValid ? `Scene slot ${s.slot}: ${s.name || s.storyId}. Right-click to reassign.` : `Preset slot ${s.slot}. Right-click to assign scene.`);
      if (index < 6) col1.appendChild(btn);
      else col2.appendChild(btn);
    });
    if (col1.childNodes.length) container.appendChild(col1);
    if (col2.childNodes.length) container.appendChild(col2);
    const locGrid = document.querySelector('.locations-cell .single-column-grid');
    if (locGrid) locGrid.classList.toggle('has-toolbar-scenes', assigned.length > 0);
  }

  /**
   * List scenes of the active story in the modular SCENES card (story-edit workspace or Ready-to-Present).
   */
  async _renderToolbarActiveStoryScenes() {
    const root = document.getElementById('toolbar-active-story-scenes');
    if (!root) return;
    let sceneEdit = false;
    try {
      sceneEdit = document.documentElement.classList.contains('touch-layout-scene-edit');
    } catch (_) {}
    /* Scene list lives in the SCENES card for story-edit *and* Ready-to-Present (panel closed). */
    let presentHomeList = false;
    try {
      presentHomeList = typeof this._isPresentationFromHomeSession === 'function' && this._isPresentationFromHomeSession();
    } catch (_) {}
    if (!sceneEdit && !presentHomeList) {
      root.innerHTML = '';
      root.hidden = true;
      return;
    }
    try {
      if (typeof window.TOUCH_syncModularScenesSlotDom === 'function') window.TOUCH_syncModularScenesSlotDom();
    } catch (_) {}

    const gen = (this._toolbarStoryScenesGen = (this._toolbarStoryScenesGen || 0) + 1);
    root.hidden = false;

    const storyId = String(window.__touchActiveBroadcastId || window.__touchActiveStoryId || '').trim();
    const sm = window.storyManager;
    const activeSceneId = sm && typeof sm.getActiveId === 'function' ? String(sm.getActiveId() || '').trim() : '';

    const fetchRows = async () => {
      if (!storyId) return [];
      if (window.__touchStoriesUseDatabase && window.touchBroadcastApi && typeof window.touchBroadcastApi.listScenes === 'function') {
        const r = await window.touchBroadcastApi.listScenes(storyId);
        let rows = r && r.ok && Array.isArray(r.data)
          ? r.data.map((x) => ({ id: String(x.id), name: String(x.name || x.id) }))
          : [];
        if (!rows.length) {
          const fr = await fetch('/api/story-bundles/' + encodeURIComponent(storyId) + '/scenes', {
            credentials: 'same-origin',
            cache: 'no-store'
          });
          const data = await fr.json().catch(() => []);
          rows = Array.isArray(data) ? data.map((x) => ({ id: String(x.id), name: String(x.name || x.id) })) : [];
        }
        return rows;
      }
      const r = await fetch('/api/story-bundles/' + encodeURIComponent(storyId) + '/scenes', {
        credentials: 'same-origin',
        cache: 'no-store'
      });
      const data = await r.json().catch(() => []);
      return Array.isArray(data) ? data.map((x) => ({ id: String(x.id), name: String(x.name || x.id) })) : [];
    };

    let rows;
    try {
      rows = await fetchRows();
    } catch (_) {
      rows = [];
    }
    if (gen !== this._toolbarStoryScenesGen) return;

    const seenSceneIds = new Set();
    rows = rows.filter((r) => {
      const id = String(r && r.id || '').trim();
      if (!id || seenSceneIds.has(id)) return false;
      seenSceneIds.add(id);
      return true;
    });

    if (!storyId) {
      root.innerHTML = '<div class="toolbar-active-story-scenes__hint">No active story — use Story Manager.</div>';
      return;
    }
    if (!rows.length) {
      root.innerHTML = '<div class="toolbar-active-story-scenes__hint">No scenes yet — add scenes in Story Manager.</div>';
      return;
    }

    root.innerHTML = '';
    const frag = document.createDocumentFragment();
    rows.forEach((row) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toolbar-story-scene-btn';
      if (String(row.id) === activeSceneId) btn.classList.add('toolbar-story-scene-btn--active');
      btn.textContent = row.name || row.id;
      btn.setAttribute('aria-pressed', String(row.id) === activeSceneId ? 'true' : 'false');
      btn.setAttribute('aria-label', 'Open scene ' + (row.name || row.id));
      btn.addEventListener('click', async () => {
        const open = window.storyBundleManager && typeof window.storyBundleManager.openSceneByIds === 'function'
          ? window.storyBundleManager.openSceneByIds
          : null;
        if (open) {
          await open(storyId, row.id, btn, false);
        }
        if (typeof this._renderToolbarActiveStoryScenes === 'function') {
          this._renderToolbarActiveStoryScenes().catch(() => {});
        }
      });
      frag.appendChild(btn);
    });
    root.appendChild(frag);
  }

  // ── Slot indicator helpers ───────────────────────────────────────────────────
  // Update preset buttons: show full preset name (small, up to 2 lines). Light by default,
  // dark only for the currently active slot.
  _refreshSlotIndicators(activeSlotN) {
    const sm = window.storyManager;
    let resolvedActiveSlot = activeSlotN;
    // When caller passes undefined, auto-resolve from currently active scene on map.
    // (null is an explicit "clear active slot" signal used in a few edit contexts.)
    if (resolvedActiveSlot === undefined && sm && typeof sm.getActiveId === 'function') {
      const activeSceneId = String(sm.getActiveId() || '').trim();
      if (activeSceneId) {
        const slotsAuto = typeof sm.getSlots === 'function' ? sm.getSlots() : [];
        const hit = Array.isArray(slotsAuto)
          ? slotsAuto.find((s) => s && String(s.storyId || '').trim() === activeSceneId)
          : null;
        resolvedActiveSlot = hit && hit.slot ? Number(hit.slot) : null;
      } else {
        resolvedActiveSlot = null;
      }
    }
    document.querySelectorAll('.location-btn[data-slot]').forEach(btn => {
      const slotN = parseInt(btn.dataset.slot);
      const orig = btn.dataset.origLabel || ('P' + slotN);

      // Reset inline overrides
      btn.style.whiteSpace = '';
      btn.style.lineHeight = '';
      btn.style.fontSize   = '';

      if (!sm) { btn.textContent = orig; btn.classList.remove('loc-btn--has-scene', 'loc-btn--active'); return; }
      const slots = sm.getSlots();
      const slot  = slots.find(s => s.slot === slotN);
      const slotOk = !!(slot && slot.storyId);

      if (slotOk) {
        const fullName = slot.name || slot.storyId;
        btn.textContent = fullName;
        btn.setAttribute('aria-label', `${fullName}. Preset slot ${slotN}. Right-click to reassign.`);
        btn.classList.add('loc-btn--has-scene');
      } else {
        btn.textContent = orig;
        btn.setAttribute('aria-label', `Preset slot ${slotN}. Right-click to assign scene.`);
        btn.classList.remove('loc-btn--has-scene');
      }

      // Only the active slot is dark; all others are light
      btn.classList.toggle('loc-btn--active', slotN === resolvedActiveSlot);
    });
    try {
      let ph = false;
      try {
        ph = typeof this._isPresentationFromHomeSession === 'function' && this._isPresentationFromHomeSession();
      } catch (_) {}
      if (
        (document.documentElement.classList.contains('touch-layout-scene-edit') || ph) &&
        typeof this._renderToolbarActiveStoryScenes === 'function'
      ) {
        clearTimeout(this._toolbarStoryScenesDebounceTimer);
        this._toolbarStoryScenesDebounceTimer = setTimeout(() => {
          this._renderToolbarActiveStoryScenes().catch(() => {});
        }, 120);
      }
    } catch (_) {}
  }

  // Open a floating scene-picker anchored to a toolbar location button
  async _openSlotPickerForBtn(slotN, btn) {
    const sm = window.storyManager;
    if (sm && typeof sm.canWritePresets === 'function' && !sm.canWritePresets()) {
      if (typeof sm.showAuthRequiredToast === 'function') sm.showAuthRequiredToast();
      return;
    }
    const existingPicker = document.getElementById('slot-picker-popup');
    if (existingPicker) { existingPicker.remove(); return; }

    let list = sm ? sm.getList() : [];
    if (sm) {
      try { list = await sm.loadList(); } catch (_) {}
    }
    if (!list.length) {
      // Offer to open the Map Style panel instead
      const panel = document.getElementById('ch-panel');
      if (panel) panel.classList.add('ch-panel--open');
      return;
    }

    const picker = document.createElement('div');
    picker.id        = 'slot-picker-popup';
    picker.className = 'ch-slot-picker';

    const title = document.createElement('div');
    title.className   = 'ch-slot-picker-title';
    title.textContent = this._t('assignToSlot') + ' ' + slotN;
    picker.appendChild(title);

    const clearOpt = document.createElement('div');
    clearOpt.className   = 'ch-slot-picker-item ch-slot-picker-item--clear';
    clearOpt.textContent = '— ' + this._t('clearSlot') + ' —';
    clearOpt.addEventListener('click', async () => {
      picker.remove();
      if (sm) { await sm.clearSlot(slotN); this._refreshSlotIndicators(); if (window.countryHighlight && window.countryHighlight._populateStories) window.countryHighlight._populateStories(); }
    });
    picker.appendChild(clearOpt);

    list.forEach(meta => {
      const item = document.createElement('div');
      item.className   = 'ch-slot-picker-item';
      item.textContent = meta.name || meta.id;
      item.addEventListener('click', async () => {
        picker.remove();
        if (sm) { await sm.assignSlot(slotN, meta.id, meta.name); this._refreshSlotIndicators(); if (window.countryHighlight && window.countryHighlight._populateStories) window.countryHighlight._populateStories(); }
      });
      picker.appendChild(item);
    });

    // Position above the button
    document.body.appendChild(picker);
    const rect = btn.getBoundingClientRect();
    const pw   = 200;
    let left = rect.left;
    if (left + pw > window.innerWidth) left = window.innerWidth - pw - 4;
    picker.style.top  = (rect.top - picker.offsetHeight - 4) + 'px';
    picker.style.left = left + 'px';
    // Reposition after render (height not available on first frame)
    requestAnimationFrame(() => {
      picker.style.top = (rect.top - picker.offsetHeight - 4) + 'px';
    });

    setTimeout(() => {
      document.addEventListener('mousedown', function outside(e) {
        if (!picker.contains(e.target)) { picker.remove(); document.removeEventListener('mousedown', outside); }
      });
    }, 100);
  }

  // ── Preset Manager ─────────────────────────────────────────────────────────
  initializePresetManager() {
    const btn   = document.getElementById('pm-btn');
    const panel = document.getElementById('pm-panel');
    const close = document.getElementById('pm-close');
    const logoutBtn = document.getElementById('pm-logout-btn');
    const sceneLogoutBtn = document.getElementById('scene-logout-btn');
    const sceneLoginLink = document.getElementById('scene-login-link');
    const sceneUserChip = document.getElementById('scene-user-chip');
    let _accountModalEl = null;
    let _sceneUserMenuEl = null;
    const closeAccountModal = () => {
      if (_accountModalEl && _accountModalEl._touchEscHandler) {
        try {
          document.removeEventListener('keydown', _accountModalEl._touchEscHandler);
        } catch (_) {}
        _accountModalEl._touchEscHandler = null;
      }
      if (_accountModalEl && _accountModalEl.parentNode) _accountModalEl.parentNode.removeChild(_accountModalEl);
      _accountModalEl = null;
      document.body.style.overflow = '';
    };
    const openAccountModal = (hash) => {
      closeAccountModal();
      const rawHash = typeof hash === 'string' ? hash.replace(/^#/, '').trim() : '';
      if (rawHash === 'register') {
        (async () => {
          try {
            const r = await fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' });
            const me = await r.json().catch(() => ({}));
            if (!me.authAvailable) {
              window.location.replace('/pages/home.html');
              return;
            }
          } catch (_) {}
          window.location.assign('/login.html#register');
        })();
        return;
      }
      // Password / TOTP / profile: full settings page — no iframe.
      if (rawHash && rawHash !== 'login') {
        (async () => {
          try {
            const r = await fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' });
            const me = await r.json().catch(() => ({}));
            if (!me.authAvailable) {
              window.location.replace('/pages/home.html');
              return;
            }
            if (me.fileAuthMode) {
              window.location.replace('/pages/login.html');
              return;
            }
          } catch (_) {}
          window.location.assign('/settings.html#' + rawHash);
        })();
        return;
      }

      (async () => {
        let me = {};
        try {
          const r = await fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' });
          me = await r.json().catch(() => ({}));
        } catch (_) {
          return;
        }
        if (!me.authAvailable) return;
        if (me.authenticated && me.user) return;

      const shell = document.createElement('div');
      shell.className = 'touch-inline-login-shell';
      const card = document.createElement('div');
      card.className = 'touch-inline-login-card';

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'touch-inline-login-close';
      closeBtn.textContent = '×';
      closeBtn.setAttribute('aria-label', 'Close');
      closeBtn.addEventListener('click', closeAccountModal);

      const titleRow = document.createElement('div');
      titleRow.className = 'touch-inline-login-title-row';
      const moiLogo = document.createElement('img');
      moiLogo.src = '/logos/moi-primary.svg';
      moiLogo.alt = 'Ministry of Interior';
      moiLogo.className = 'touch-brand-moi-img';
      moiLogo.width = 248;
      moiLogo.height = 72;
      const title = document.createElement('h1');
      title.textContent = 'Account';
      titleRow.appendChild(moiLogo);
      titleRow.appendChild(title);

      const hint = document.createElement('p');
      hint.className = 'touch-inline-login-mode-hint';
      hint.textContent = 'Use this page for login and account security.';

      const nav = document.createElement('div');
      nav.className = 'touch-inline-login-nav';
      const tabSignIn = document.createElement('button');
      tabSignIn.type = 'button';
      tabSignIn.className = 'touch-inline-login-tab--login';
      tabSignIn.textContent = 'Sign in';
      tabSignIn.addEventListener('click', () => {
        try {
          emailEl.focus();
        } catch (_) {}
      });
      const tabRegister = document.createElement('button');
      tabRegister.type = 'button';
      tabRegister.className = 'secondary';
      tabRegister.textContent = 'Register';
      tabRegister.addEventListener('click', () => {
        closeAccountModal();
        window.location.assign('/login.html#register');
      });
      nav.appendChild(tabSignIn);
      nav.appendChild(tabRegister);

      const view = document.createElement('div');
      view.className = 'touch-inline-login-view';
      const subTitle = document.createElement('h2');
      subTitle.textContent = 'Login';

      const mkLabel = (text, htmlFor) => {
        const lb = document.createElement('label');
        lb.htmlFor = htmlFor;
        lb.textContent = text;
        return lb;
      };
      const emailEl = document.createElement('input');
      emailEl.type = 'email';
      emailEl.id = 'touch-inline-login-email';
      emailEl.autocomplete = 'username';
      const passEl = document.createElement('input');
      passEl.type = 'password';
      passEl.id = 'touch-inline-login-pass';
      passEl.autocomplete = 'current-password';

      const totpWrap = document.createElement('div');
      totpWrap.id = 'touch-inline-login-totp-wrap';
      totpWrap.className = 'touch-inline-login-totp-wrap hidden';
      const totpEl = document.createElement('input');
      totpEl.type = 'text';
      totpEl.id = 'touch-inline-login-totp';
      totpEl.inputMode = 'numeric';
      totpEl.autocomplete = 'one-time-code';
      totpEl.placeholder = '123456';
      totpWrap.appendChild(mkLabel('OTP code', 'touch-inline-login-totp'));
      totpWrap.appendChild(totpEl);

      const msgEl = document.createElement('p');
      msgEl.className = 'msg';

      const submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.className = 'touch-inline-login-submit';
      submitBtn.textContent = 'Login';

      const backMap = document.createElement('a');
      backMap.href = '#';
      backMap.className = 'top-link touch-inline-login-dismiss';
      backMap.textContent = 'Back to map';

      const footerNote = document.createElement('p');
      footerNote.className = 'touch-inline-login-footer-note';
      footerNote.innerHTML =
        '<a href="/settings.html" class="touch-inline-login-external">Password, TOTP &amp; profile</a> — opens settings';

      const cardClick = (e) => {
        if (e.target.closest && e.target.closest('a.touch-inline-login-dismiss')) {
          e.preventDefault();
          closeAccountModal();
          return;
        }
        const a = e.target.closest && e.target.closest('a.touch-inline-login-external');
        if (!a) return;
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        closeAccountModal();
        window.location.assign(a.getAttribute('href') || '/settings.html');
      };
      card.addEventListener('click', cardClick);

      const doLogin = async () => {
        msgEl.textContent = '';
        msgEl.classList.remove('ok');
        const email = String(emailEl.value || '').trim();
        const password = passEl.value;
        const totpCode = String(totpEl.value || '').trim();
        if (!email || !password) {
          msgEl.textContent = 'Enter email and password.';
          return;
        }
        const needTotp = !totpWrap.classList.contains('hidden');
        if (needTotp && !totpCode) {
          msgEl.textContent = 'Enter your OTP code.';
          return;
        }
        const payload = needTotp ? { email, password, totpCode } : { email, password };
        submitBtn.disabled = true;
        try {
          const r = await fetch('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            credentials: 'same-origin',
            cache: 'no-store'
          });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) {
            msgEl.textContent = j.error || 'Login failed';
            return;
          }
          if (j.totpSetupRequired) {
            closeAccountModal();
            window.location.assign('/login.html');
            return;
          }
          closeAccountModal();
          try {
            await this._syncAuthWriteGateToStoryManager();
          } catch (_) {}
        } finally {
          submitBtn.disabled = false;
        }
      };
      submitBtn.addEventListener('click', doLogin);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') doLogin();
      });

      view.appendChild(subTitle);
      view.appendChild(mkLabel('Email', 'touch-inline-login-email'));
      view.appendChild(emailEl);
      view.appendChild(mkLabel('Password', 'touch-inline-login-pass'));
      view.appendChild(passEl);
      view.appendChild(totpWrap);
      view.appendChild(msgEl);
      view.appendChild(submitBtn);

      card.appendChild(closeBtn);
      card.appendChild(titleRow);
      card.appendChild(hint);
      card.appendChild(nav);
      card.appendChild(view);
      card.appendChild(backMap);
      card.appendChild(footerNote);
      shell.appendChild(card);

      shell.addEventListener('click', (e) => {
        if (e.target === shell) closeAccountModal();
      });
      const onEsc = (e) => {
        if (e.key === 'Escape') closeAccountModal();
      };
      document.addEventListener('keydown', onEsc);
      shell._touchEscHandler = onEsc;

      document.body.appendChild(shell);
      _accountModalEl = shell;
      document.body.style.overflow = 'hidden';

      try {
        const reqTotp = !!(me.auth && me.auth.totpRequiredDuringLogin);
        totpWrap.classList.toggle('hidden', !reqTotp);
        if (me.signupDisabled) tabRegister.style.display = 'none';
      } catch (_) {
        msgEl.textContent = 'Could not reach server.';
      }
      try {
        emailEl.focus();
      } catch (_) {}
      })();
    };
    const closeSceneUserMenu = () => {
      if (_sceneUserMenuEl && _sceneUserMenuEl.parentNode) _sceneUserMenuEl.parentNode.removeChild(_sceneUserMenuEl);
      _sceneUserMenuEl = null;
    };
    const openSceneUserMenu = (btn) => {
      if (!btn) return;
      closeSceneUserMenu();
      const menu = document.createElement('div');
      menu.className = 'scene-user-chip-menu';
      menu.innerHTML = [
        '<button type="button" class="scene-user-chip-menu-btn" data-action="change-password">Change password</button>',
        '<button type="button" class="scene-user-chip-menu-btn" data-action="settings">Settings</button>'
      ].join('');
      menu.addEventListener('click', (e) => {
        const item = e.target && e.target.closest ? e.target.closest('.scene-user-chip-menu-btn') : null;
        if (!item) return;
        const action = String(item.getAttribute('data-action') || '');
        if (action === 'change-password') {
          openAccountModal('security-panel');
        } else if (action === 'settings') {
          openAccountModal('settings');
        }
        closeSceneUserMenu();
      });
      document.body.appendChild(menu);
      const rect = btn.getBoundingClientRect();
      const w = Math.max(180, menu.offsetWidth || 180);
      const h = menu.offsetHeight || 96;
      let left = rect.left;
      if (left + w > window.innerWidth - 6) left = window.innerWidth - w - 6;
      left = Math.max(6, left);
      let top = rect.bottom + 6;
      if (top + h > window.innerHeight - 6) top = Math.max(6, rect.top - h - 6);
      menu.style.left = left + 'px';
      menu.style.top = top + 'px';
      _sceneUserMenuEl = menu;
      setTimeout(() => {
        const onDocDown = (evt) => {
          if (!menu.contains(evt.target) && evt.target !== btn) {
            document.removeEventListener('mousedown', onDocDown);
            closeSceneUserMenu();
          }
        };
        document.addEventListener('mousedown', onDocDown);
      }, 0);
    };

    window.TOUCH_openAccountModal = function (hash) {
      openAccountModal(typeof hash === 'string' ? hash : '');
    };

    if (sceneLoginLink) {
      sceneLoginLink.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        openAccountModal('');
      });
    }

    // Preset UI lives in #pm-panel (often embedded in Scene Maker). Legacy toolbar used #pm-btn;
    // that element may be absent — still wire Save, slots, and library so Scene Maker works.
    if (!panel) return;

    // State
    let _editingId   = null;   // scene currently being edited
    let _editingName = '';

    // ── Panel open/close (optional floating toolbar button) ────────────────
    if (btn) {
      btn.addEventListener('click', () => {
        const isOpen = panel.classList.toggle('pm-panel--open');
        btn.classList.toggle('pm-active', isOpen);
        if (isOpen) {
          this._positionPanel(panel, btn);
          this._pmRefresh();
          // Close other panels
          ['ch-panel','label-colors-panel','poi-panel'].forEach(id => {
            const el = document.getElementById(id);
            if (el) { el.classList.remove('ch-panel--open','lcp-open','poi-panel--open'); }
          });
          document.getElementById('map-style-btn')?.classList.remove('ms-active');
          document.getElementById('label-colors-btn')?.classList.remove('lcp-active');
          document.getElementById('poi-btn')?.classList.remove('poi-active');
        }
      });
    }
    close && close.addEventListener('click', () => {
      panel.classList.remove('pm-panel--open');
      btn && btn.classList.remove('pm-active');
    });

    // ── Logout (DB mode only) ────────────────────────────────────────────
    // Logout is only relevant when presets are stored per account in PostgreSQL.
    const handleLogout = async () => {
      try {
        await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin', cache: 'no-store' });
      } catch (e) {
        console.warn('[App] Logout failed:', e && e.message ? e.message : e);
      }
      try { await this._syncAuthWriteGateToStoryManager(); } catch (_) {}
      // Reload to avoid showing previously loaded per-user preset UI after session changes.
      window.location.reload();
    };
    logoutBtn?.addEventListener('click', handleLogout);
    sceneLogoutBtn?.addEventListener('click', handleLogout);
    sceneUserChip?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (_sceneUserMenuEl) {
        closeSceneUserMenu();
      } else {
        openSceneUserMenu(sceneUserChip);
      }
    });

    // Prevent Scene panel drag when tapping auth controls in header.
    [sceneLogoutBtn, sceneLoginLink, sceneUserChip].forEach(el => {
      if (!el) return;
      ['pointerdown', 'mousedown', 'touchstart'].forEach(ev => {
        el.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
      });
    });

    // ── Primary save action (single workflow button) ─────────────────────
    this._pmHandlePrimarySaveAction = async () => {
      const sm = window.storyManager;
      const sceneSaveBtn = document.getElementById('scene-maker-btn-save');
      const sceneCtx = window.__touchStorySceneEdit;
      const storySel = document.getElementById('scene-story-select');
      const sceneSel = document.getElementById('scene-scene-select');
      const hasDeletedSceneDraft = !!(
        window.__touchDeletedSceneDraft &&
        String(window.__touchDeletedSceneDraft.storyId || '').trim()
      );
      const onMapSceneId = sm && typeof sm.getActiveId === 'function' ? String(sm.getActiveId() || '').trim() : '';
      const hasActiveStoryAndSceneOnMap = !!(
        onMapSceneId &&
        (window.__touchActiveBroadcastId || window.__touchActiveStoryId)
      );
      const hasSelectorSceneTarget = !!(
        storySel &&
        sceneSel &&
        String(storySel.value || '').trim() &&
        String(sceneSel.value || '').trim()
      );
      const canSaveSceneDirect = !!(
        !hasDeletedSceneDraft &&
        window.storyBundleManager &&
        typeof window.storyBundleManager.saveCurrentEditedSceneFromMap === 'function' &&
        (
          (sceneCtx && sceneCtx.storyId && sceneCtx.sceneId) ||
          hasSelectorSceneTarget ||
          hasActiveStoryAndSceneOnMap
        )
      );
      if (!sm) {
        if (typeof this._flashSceneMakerSaveFeedback === 'function') {
          this._flashSceneMakerSaveFeedback('Scenes not ready — wait for map load', 'warn');
        }
        alert('Scenes not ready yet. Wait for the map to load, then try again.');
        return;
      }
      if (hasDeletedSceneDraft) {
        if (typeof this._flashSceneMakerSaveFeedback === 'function') {
          this._flashSceneMakerSaveFeedback('Scene was removed — use Save as… to keep this map.', 'warn');
        }
        return;
      }
      if (!canSaveSceneDirect && typeof sm.canWritePresets === 'function' && !sm.canWritePresets()) {
        if (typeof sm.showAuthRequiredToast === 'function') sm.showAuthRequiredToast();
        if (typeof this._flashSceneMakerSaveFeedback === 'function') {
          this._flashSceneMakerSaveFeedback('Sign in to save presets.', 'warn');
        }
        return;
      }
      const startEdit = document.getElementById('scene-start-edit');
      const meta = this._pmGetEditingMeta ? this._pmGetEditingMeta() : null;
      const activeId = sm.getActiveId ? sm.getActiveId() : null;
      const needsApplyFirst = !!(startEdit && startEdit.checked && !(meta && meta.id) && !activeId);

      if (needsApplyFirst) {
        if (typeof this._flashSceneMakerSaveFeedback === 'function') {
          this._flashSceneMakerSaveFeedback('Choose a preset from the list or dropdown first', 'warn');
        }
        alert('Choose a preset from the dropdown under START FROM, or load a preset from the list below.');
        return;
      }

      let saveTarget = typeof this._resolvePresetSaveTarget === 'function' ? this._resolvePresetSaveTarget() : null;
      if (!saveTarget && activeId && typeof this._resolvePresetSaveTargetAsync === 'function') {
        saveTarget = await this._resolvePresetSaveTargetAsync();
      }
      if (!saveTarget && activeId) {
        saveTarget = { id: activeId, name: activeId };
      }

      if (canSaveSceneDirect) {
        const originalScene = sceneSaveBtn ? sceneSaveBtn.textContent : '';
        const restoreSaveLabels = () => {
          if (sceneSaveBtn) sceneSaveBtn.textContent = originalScene || 'Save';
        };
        if (sceneSaveBtn) sceneSaveBtn.textContent = 'Saving…';
        try {
          const saved = await window.storyBundleManager.saveCurrentEditedSceneFromMap();
          if (saved && saved.ok) {
            this._clearSceneDirty();
            if (typeof this._showPresetSavedToast === 'function') {
              this._showPresetSavedToast(this._resolveActiveSceneLabel('Scene'), 'updated');
            }
            if (typeof this._updateSceneActivePresetStatus === 'function') this._updateSceneActivePresetStatus();
          } else {
            const detail = (saved && saved.error) || 'Could not save scene';
            if (typeof this._flashSceneMakerSaveFeedback === 'function') {
              this._flashSceneMakerSaveFeedback('Not saved: ' + String(detail).slice(0, 120), 'warn');
            }
            alert('Save failed: ' + detail);
          }
        } catch (err) {
          console.error('[Scene save] Save threw:', err);
          alert((err && err.message) ? ('Save failed: ' + err.message) : 'Save failed.');
        } finally {
          restoreSaveLabels();
          this._pmUpdateSaveButtonLabel();
          if (typeof this._updateSceneMakerSaveBar === 'function') this._updateSceneMakerSaveBar();
        }
        return;
      }

      if (saveTarget) {
        // Always overwrite the preset StoryManager considers active (avoids stale saveTarget.id).
        const activeNow = sm.getActiveId && sm.getActiveId();
        const overwriteId = (activeNow != null && String(activeNow).trim() !== '')
          ? String(activeNow).trim()
          : String(saveTarget.id || '').trim();
        if (!overwriteId) {
          if (typeof this._flashSceneMakerSaveFeedback === 'function') {
            this._flashSceneMakerSaveFeedback('No active preset — use Save as…', 'warn');
          }
          alert(this._t('noActivePresetLoadOrSaveAs'));
          this._pmUpdateSaveButtonLabel();
          if (typeof this._updateSceneMakerSaveBar === 'function') this._updateSceneMakerSaveBar();
          return;
        }
        const originalScene = sceneSaveBtn ? sceneSaveBtn.textContent : '';
        const restoreSaveLabels = () => {
          if (sceneSaveBtn) sceneSaveBtn.textContent = originalScene || 'Save';
        };
        if (sceneSaveBtn) sceneSaveBtn.textContent = 'Saving…';
        try {
          const story = await sm.captureState(saveTarget.name, overwriteId);
          if (story) {
            this._clearSceneDirty();
            this._pmRefresh();
            if (typeof this._showPresetSavedToast === 'function') {
              this._showPresetSavedToast(story.name || saveTarget.name, 'updated');
            }
            if (typeof this._updateSceneActivePresetStatus === 'function') this._updateSceneActivePresetStatus();
          } else {
            const detail = sm.getLastSaveError && sm.getLastSaveError();
            if (typeof this._flashSceneMakerSaveFeedback === 'function') {
              this._flashSceneMakerSaveFeedback(
                detail ? ('Not saved: ' + String(detail).slice(0, 120)) : 'Not saved — see alert',
                'warn'
              );
            }
            alert(this._formatPresetSaveFailureMessage(sm));
          }
        } catch (err) {
          console.error('[PresetManager] Save threw:', err);
          if (typeof this._flashSceneMakerSaveFeedback === 'function') {
            this._flashSceneMakerSaveFeedback('Save error — check console', 'warn');
          }
          alert((err && err.message) ? ('Save failed: ' + err.message) : 'Save failed.');
        } finally {
          restoreSaveLabels();
        }
        this._pmUpdateSaveButtonLabel();
        if (typeof this._updateSceneMakerSaveBar === 'function') this._updateSceneMakerSaveBar();
        return;
      }

      this._pmShowSaveModal(null);
    };

    // Primary save: bubble delegation (same as early Scene Maker work — no capture/touchend on the button;
    // those can swallow clicks or fight with nested panels on touch UIs).
    if (!document.body._pmSaveDelegationBound) {
      document.body._pmSaveDelegationBound = true;
      document.body.addEventListener('click', (e) => {
        const sceneHit = e.target.closest && e.target.closest('#scene-maker-btn-save');
        if (!sceneHit) return;
        const btn = sceneHit;
        if (btn.disabled) return;
        const app = window._appInstance || window.app;
        if (!app || typeof app._pmHandlePrimarySaveAction !== 'function') return;
        e.preventDefault();
        const p = app._pmHandlePrimarySaveAction();
        if (p && typeof p.catch === 'function') {
          p.catch((err) => console.error('[Primary save]', err));
        }
      });
    }

    // Add preset button: body delegation in capture phase so it runs first (Scene Maker Save tab)
    if (!document.body._pmAddSlotDelegationBound) {
      document.body._pmAddSlotDelegationBound = true;
      document.body.addEventListener('click', async (e) => {
        const addBtn = e.target && e.target.closest ? e.target.closest('#pm-add-slot-btn') : null;
        if (!addBtn) return;
        e.preventDefault();
        e.stopPropagation();
        const app = window.app;
        if (!app || !window.storyManager) return;
        const sm = window.storyManager;
        if (typeof sm.canWritePresets === 'function' && !sm.canWritePresets()) {
          if (typeof sm.showAuthRequiredToast === 'function') sm.showAuthRequiredToast();
          return;
        }
        let slots = sm.getSlots();
        if (!slots.length) slots = await sm.loadSlots();
        const maxSlot = slots.reduce((m, s) => Math.max(m, (s && s.slot) || 0), 0);
        if (maxSlot >= MAX_PRESET_BUTTONS) {
          alert('Maximum ' + MAX_PRESET_BUTTONS + ' preset buttons.');
          return;
        }
        try {
          await sm.assignSlot(maxSlot + 1, null, null);
          await sm.loadSlots();
          app._renderLocationSlotButtons();
          app._pmRefresh();
          app._refreshSlotIndicators();
        } catch (err) {
          console.warn('[PresetManager] Add slot failed:', err);
          alert('Could not add preset button. Try again.');
        }
      }, true);
    }

    // Delete preset button: remove the last quick-slot button.
    if (!document.body._pmRemoveSlotDelegationBound) {
      document.body._pmRemoveSlotDelegationBound = true;
      document.body.addEventListener('click', async (e) => {
        const removeBtn = e.target && e.target.closest ? e.target.closest('#pm-remove-slot-btn') : null;
        if (!removeBtn) return;
        e.preventDefault();
        e.stopPropagation();
        const app = window.app;
        if (!app || !window.storyManager) return;
        const sm = window.storyManager;
        if (typeof sm.canWritePresets === 'function' && !sm.canWritePresets()) {
          if (typeof sm.showAuthRequiredToast === 'function') sm.showAuthRequiredToast();
          return;
        }
        let slots = sm.getSlots();
        if (!slots.length) slots = await sm.loadSlots();
        if (slots.length <= MIN_PRESET_BUTTONS) {
          alert('At least ' + MIN_PRESET_BUTTONS + ' preset button must remain.');
          return;
        }
        try {
          const res = await sm.removeLastSlot(MIN_PRESET_BUTTONS);
          if (!res || !res.ok) {
            alert('Could not delete preset button. Try again.');
            return;
          }
          app._renderLocationSlotButtons();
          app._pmRefresh();
          app._refreshSlotIndicators();
        } catch (err) {
          console.warn('[PresetManager] Remove slot failed:', err);
          alert('Could not delete preset button. Try again.');
        }
      }, true);
    }

    // Clear quick slots: unassign P1–Pn only; preset files and Home stay as-is.
    if (!document.body._pmClearSlotsDelegationBound) {
      document.body._pmClearSlotsDelegationBound = true;
      document.body.addEventListener('click', async (e) => {
        const clearBtn = e.target && e.target.closest ? e.target.closest('#pm-clear-slots-btn') : null;
        if (!clearBtn) return;
        e.preventDefault();
        e.stopPropagation();
        const app = window.app;
        if (!app || !window.storyManager) return;
        const sm = window.storyManager;
        if (typeof sm.canWritePresets === 'function' && !sm.canWritePresets()) {
          if (typeof sm.showAuthRequiredToast === 'function') sm.showAuthRequiredToast();
          return;
        }
        const i18n = window.TOUCH_I18N;
        const isAr = !!(i18n && typeof i18n.getLang === 'function' && i18n.getLang() === 'ar');
        const msg = isAr
          ? 'إزالة كل الإعدادات من الاختصارات السريعة؟ تبقى المشاهد في المكتبة أدناه. شريط الأدوات يعرض P1–P4 فارغة. إعداد الرئيسية لا يتغير.'
          : 'Clear all quick slot assignments? Your scenes stay in the library below; the toolbar will show empty P1–P4. Home preset is not changed.';
        if (!(await this._confirmDialog(msg))) return;
        if (typeof sm.clearQuickSlotsToDefault !== 'function') {
          alert('Clear slots is not available.');
          return;
        }
        try {
          const ok = await sm.clearQuickSlotsToDefault();
          if (!ok) {
            alert(isAr ? 'تعذر مسح الاختصارات.' : 'Could not clear quick slots.');
            return;
          }
          app._renderLocationSlotButtons();
          app._pmRefresh();
          app._refreshSlotIndicators(null);
          if (window.countryHighlight && typeof window.countryHighlight._populateStories === 'function') {
            window.countryHighlight._populateStories();
          }
        } catch (err) {
          console.warn('[PresetManager] Clear quick slots failed:', err);
          alert(isAr ? 'تعذر مسح الاختصارات.' : 'Could not clear quick slots.');
        }
      }, true);
    }

    // ── Cancel edit (back to view mode) ───────────────────────────────────
    document.getElementById('pm-cancel-edit')?.addEventListener('click', () => {
      const startNew = document.getElementById('scene-start-new');
      const startEdit = document.getElementById('scene-start-edit');
      const presetPickWrap = document.getElementById('scene-preset-pick-wrap');
      const presetSelect = document.getElementById('scene-load-preset');
      _editingId = null; _editingName = '';
      this._sceneLoadSource = 'fresh';
      this._pmSetEditBanner(null, null);
      if (startNew) startNew.checked = true;
      if (startEdit) startEdit.checked = false;
      if (presetPickWrap) presetPickWrap.style.display = 'none';
      if (presetSelect) presetSelect.value = '';
      this._withSceneDirtyMuted(() => this._clearPresetStoryContentOnly());
      this._clearSceneDirty();
      this._pmRefresh();
      if (typeof this._updateSceneWorkflowStatus === 'function') this._updateSceneWorkflowStatus();
    });

    // ── Expose helpers to class ──────────────────────────────────────────
    this._pmEditingId   = () => _editingId;
    this._pmSetEditing  = (id, name) => {
      _editingId = id; _editingName = name || id || '';
      this._clearSceneDirty();
      this._pmSetEditBanner(id, name);
      this._pmRefresh();
    };
    this._pmClearEditing = () => {
      _editingId = null; _editingName = '';
      this._clearSceneDirty();
      this._pmSetEditBanner(null, null);
      if (typeof this._updateSceneMakerSaveBar === 'function') this._updateSceneMakerSaveBar();
    };
    this._pmGetEditingMeta = () => _editingId ? { id: _editingId, name: _editingName || _editingId } : null;

    // Initial render after story manager loads
    setTimeout(() => this._pmRefresh(), 500);
  }

  _positionPanel(panel, btn) {
    // Open to the right of the main toolbar so it does not cover toolbar menus
    const toolbar = document.getElementById('broadcast-toolbar');
    const margin = 10;
    if (toolbar) {
      const tr = toolbar.getBoundingClientRect();
      panel.style.left  = (tr.right + margin) + 'px';
      panel.style.right = '';
      panel.style.top   = Math.max(margin, tr.top) + 'px';
    } else {
      const r = btn.getBoundingClientRect();
      panel.style.left  = (r.right + margin) + 'px';
      panel.style.right = '';
      panel.style.top   = (r.bottom + 4) + 'px';
    }
  }

  async _pmPopulateScenePresetSelect(selectEl) {
    if (!selectEl) return;
    const sm = window.storyManager;
    if (!sm) return;
    const list = sm.getList().length ? sm.getList() : await sm.loadList();
    const isAr = !!(window.TOUCH_I18N && window.TOUCH_I18N.getLang && window.TOUCH_I18N.getLang() === 'ar');
    selectEl.innerHTML = '<option value="">' + (isAr ? '— اختر إعدادا —' : '— Select preset —') + '</option>';
    list.forEach(meta => {
      const opt = document.createElement('option');
      opt.value = meta.id;
      opt.textContent = meta.name || meta.id;
      selectEl.appendChild(opt);
    });
  }

  /**
   * Story → main copy: main library already has this display name.
   * @param {string} displayName preset name in conflict
   * @param {string} suggestedNewName default for rename field
   * @param {(en: string, ar: string) => string} tr i18n helper
   * @returns {Promise<'overwrite'|'cancel'|{ newName: string }>}
   */
  _pmPromptPresetNameConflict(displayName, suggestedNewName, tr) {
    return new Promise((resolve) => {
      document.getElementById('pm-preset-name-conflict-overlay')?.remove();
      document.getElementById('pm-preset-name-conflict-modal')?.remove();

      const overlay = document.createElement('div');
      overlay.id = 'pm-preset-name-conflict-overlay';
      overlay.className = 'sm-save-overlay';
      overlay.setAttribute('aria-hidden', 'true');

      const modal = document.createElement('div');
      modal.id = 'pm-preset-name-conflict-modal';
      modal.className = 'sm-save-modal';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-labelledby', 'pm-preset-name-conflict-title');

      const title = document.createElement('div');
      title.id = 'pm-preset-name-conflict-title';
      title.className = 'sm-save-title';
      title.textContent = tr('Name already in use', 'الاسم مستخدم مسبقاً');

      const msg = document.createElement('p');
      msg.className = 'pm-preset-conflict-msg';
      msg.appendChild(document.createTextNode(
        tr('There is already a preset named ', 'يوجد إعداد باسم ')
      ));
      const strong = document.createElement('strong');
      strong.textContent = displayName;
      msg.appendChild(strong);
      msg.appendChild(document.createTextNode(
        tr(
          ' in the main library. Do you want to overwrite it, or rename this copy?',
          ' في المكتبة الرئيسية. هل تريد استبداله، أم حفظ النسخة باسم جديد؟'
        )
      ));

      const actions = document.createElement('div');
      actions.className = 'pm-preset-conflict-actions';

      const renameWrap = document.createElement('div');
      renameWrap.className = 'pm-preset-conflict-rename';
      renameWrap.hidden = true;
      const renLabel = document.createElement('label');
      renLabel.setAttribute('for', 'pm-preset-conflict-input');
      renLabel.textContent = tr('New name for the copy in main library', 'اسم جديد للنسخة في المكتبة الرئيسية');
      const input = document.createElement('input');
      input.id = 'pm-preset-conflict-input';
      input.type = 'text';
      input.className = 'sm-save-input';
      input.maxLength = 200;
      input.value = suggestedNewName || '';
      renameWrap.appendChild(renLabel);
      renameWrap.appendChild(input);

      function finish(value) {
        document.removeEventListener('keydown', onDocKey);
        overlay.remove();
        modal.remove();
        resolve(value);
      }

      const onDocKey = (e) => {
        if (e.key === 'Escape') finish('cancel');
      };
      document.addEventListener('keydown', onDocKey);

      const btnCancel = document.createElement('button');
      btnCancel.type = 'button';
      btnCancel.className = 'sm-save-btn sm-save-btn--cancel';
      btnCancel.textContent = tr('Cancel', 'إلغاء');
      btnCancel.addEventListener('click', () => finish('cancel'));

      const btnRename = document.createElement('button');
      btnRename.type = 'button';
      btnRename.className = 'sm-save-btn';
      btnRename.textContent = tr('Rename…', 'إعادة تسمية…');
      btnRename.addEventListener('click', () => {
        renameWrap.hidden = false;
        input.focus();
        input.select();
      });

      const tryRenameSubmit = () => {
        const n = (input.value || '').trim();
        if (!n) {
          input.focus();
          return;
        }
        finish({ newName: n });
      };

      const btnRenameOk = document.createElement('button');
      btnRenameOk.type = 'button';
      btnRenameOk.className = 'sm-save-btn sm-save-btn--ok';
      btnRenameOk.textContent = tr('Save as new name', 'حفظ بالاسم الجديد');
      btnRenameOk.style.marginTop = '8px';
      btnRenameOk.addEventListener('click', tryRenameSubmit);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          tryRenameSubmit();
        }
      });
      renameWrap.appendChild(btnRenameOk);

      const btnOverwrite = document.createElement('button');
      btnOverwrite.type = 'button';
      btnOverwrite.className = 'sm-save-btn sm-save-btn--ok';
      btnOverwrite.textContent = tr('Overwrite', 'استبدال');
      btnOverwrite.addEventListener('click', () => finish('overwrite'));

      actions.appendChild(btnCancel);
      actions.appendChild(btnRename);
      actions.appendChild(btnOverwrite);

      modal.appendChild(title);
      modal.appendChild(msg);
      modal.appendChild(actions);
      modal.appendChild(renameWrap);

      document.body.appendChild(overlay);
      document.body.appendChild(modal);

      modal.style.position = 'fixed';
      modal.style.left = '50%';
      modal.style.top = '50%';
      modal.style.transform = 'translate(-50%, -50%)';
      modal.style.boxSizing = 'border-box';

      overlay.addEventListener('click', () => finish('cancel'));
      modal.addEventListener('click', (e) => e.stopPropagation());
    });
  }

  async _pmRefresh() {
    if (window.sceneManagerUi && typeof window.sceneManagerUi.refresh === 'function') {
      try {
        await window.sceneManagerUi.refresh();
      } catch (e) {
        console.warn('[SceneManager] refresh failed:', e);
      }
      try {
        const sm = window.storyManager;
        if (sm && typeof sm.loadSlots === 'function') await sm.loadSlots();
        if (sm && typeof sm.loadHomeDefault === 'function') await sm.loadHomeDefault();
      } catch (_) {}
      try {
        this._refreshSlotIndicators(this._pmEditingId ? null : undefined);
      } catch (_) {}
      if (typeof this._updateSceneMakerSaveBar === 'function') this._updateSceneMakerSaveBar();
      try {
        if (typeof this._syncScenePresetPickerFromMap === 'function') await this._syncScenePresetPickerFromMap();
      } catch (_) {}
      if (typeof this._updateSceneActivePresetStatus === 'function') this._updateSceneActivePresetStatus();
      try {
        if (typeof this._pmRenderDraftMarkers === 'function') this._pmRenderDraftMarkers();
      } catch (_) {}
      return;
    }
    const container = document.getElementById('pm-scenes');
    const sm = window.storyManager;
    if (!sm) {
      if (container) container.innerHTML = '<span class="pm-no-scenes">Loading presets…</span>';
      // Retry when StoryManager becomes available (e.g. script load delay)
      const maxAttempts = 40;
      let attempts = 0;
      const self = this;
      const retry = () => {
        attempts++;
        if (window.storyManager) {
          self._pmRefresh();
          return;
        }
        if (attempts < maxAttempts) setTimeout(retry, 250);
        else if (container) {
          const msg = document.createElement('span');
          msg.className = 'pm-no-scenes';
          msg.textContent = 'Presets unavailable. ';
          const a = document.createElement('a');
          a.href = '#';
          a.textContent = 'Retry';
          a.onclick = (e) => { e.preventDefault(); self._pmRefresh(); };
          msg.appendChild(a);
          container.innerHTML = '';
          container.appendChild(msg);
        }
      };
      setTimeout(retry, 250);
      return;
    }
    try {
      let list  = sm.getList();  if (!list.length)  list  = await sm.loadList();
      // Always sync slots from server so quick slots stay accurate after deletes / other clients
      let slots = await sm.loadSlots();
      await sm.loadHomeDefault();
      this._pmRenderSlots(slots, list);
      this._pmRenderLibrary(list, slots);
      this._pmRenderDraftMarkers();
      this._pmUpdateViewEditBanners();
      this._refreshSlotIndicators(this._pmEditingId ? null : undefined);
      if (typeof this._updateSceneMakerSaveBar === 'function') this._updateSceneMakerSaveBar();
      try {
        if (typeof this._syncScenePresetPickerFromMap === 'function') await this._syncScenePresetPickerFromMap();
      } catch (_) {}
      if (typeof this._updateSceneActivePresetStatus === 'function') this._updateSceneActivePresetStatus();
    } catch (e) {
      console.warn('[PresetManager] refresh failed:', e);
      if (container) container.innerHTML = '<span class="pm-no-scenes">' + this._t('couldNotLoadScenes') + '</span>';
    }
  }

  _pmSetEditBanner(id, name) {
    const banner = document.getElementById('pm-edit-banner');
    const label  = document.getElementById('pm-edit-label');
    if (!banner) return;
    if (id) {
      banner.style.display = 'flex';
      if (label) label.textContent = this._t('editing') + ': ' + (name || id);
    } else {
      banner.style.display = 'none';
    }
    this._pmUpdateViewEditBanners();
    this._pmUpdateSaveButtonLabel();
    if (typeof this._updateSceneMakerSaveBar === 'function') this._updateSceneMakerSaveBar();
    if (typeof this._updateSceneActivePresetStatus === 'function') this._updateSceneActivePresetStatus();
  }

  _pmUpdateViewEditBanners() {
    const editBanner = document.getElementById('pm-edit-banner');
    const scenePanel = document.getElementById('scene-panel');
    const editingId = this._pmEditingId ? this._pmEditingId() : null;
    // When panel is open we are always in edit mode.
    if (scenePanel && scenePanel.classList.contains('scene-panel--open')) {
      scenePanel.classList.add('scene-panel--edit-mode');
    }
    if (editingId) {
      if (editBanner) editBanner.style.display = 'flex';
    } else {
      if (editBanner) editBanner.style.display = 'none';
    }
    if (typeof this._updateSceneWorkflowStatus === 'function') this._updateSceneWorkflowStatus();
    this._updateSceneEditToolbarLock();
  }

  _pmUpdateSaveButtonLabel() {
    // Primary save UI lives on the Scene Maker save bar (#scene-maker-btn-save / saveas).
    if (typeof this._updateSceneMakerSaveBar === 'function') this._updateSceneMakerSaveBar();
  }

  _pmRenderSlots(slots, list) {
    const app = this;
    const wrap = document.getElementById('pm-slots');
    if (!wrap) return;
    wrap.innerHTML = '';
    const sm = window.storyManager;
    const listIds = list && list.length ? new Set(list.map(m => m.id)) : new Set();
    slots.forEach(s => {
      const row = document.createElement('div');
      row.className = 'pm-slot-row';

      const isValid = s.storyId && listIds.has(s.storyId);
      const btn = document.createElement('button');
      btn.className = 'pm-slot-btn' + (isValid ? '' : ' pm-slot-btn--empty');
      btn.title = isValid ? ('Active: ' + (s.name || s.storyId)) : (s.storyId ? 'Preset removed — click to clear slot' : ('Slot P' + s.slot + ' — assign a scene'));
      btn.innerHTML = isValid
        ? '<span class="pm-slot-name">' + (s.name || s.storyId) + '</span>'
        : '<span class="pm-slot-empty">P' + s.slot + '</span>';

      if (s.storyId && sm) {
        btn.addEventListener('click', async () => {
          wrap.querySelectorAll('.pm-slot-btn--active').forEach(b => b.classList.remove('pm-slot-btn--active'));
          btn.classList.add('pm-slot-btn--active');
          if (!isValid) {
            await sm.clearSlot(s.slot);
            app._sceneLoadSource = 'fresh';
            app._pmRefresh();
            app._refreshSlotIndicators(null);
            return;
          }
          const loaded = await sm.applyStory(s.storyId);
          if (loaded === null) {
            await sm.clearSlot(s.slot);
            sm.clearStory();
            window.__touchStorySceneEdit = null;
            app._sceneLoadSource = 'fresh';
            app._pmRefresh();
            app._refreshSlotIndicators(null);
            app._notifySceneContextChanged();
          } else {
            app._sceneLoadSource = s.slot;
            const metaRow = list.find(m => m.id === s.storyId);
            if (typeof app._pmSetEditing === 'function') {
              app._pmSetEditing(s.storyId, (metaRow && metaRow.name) || s.name || s.storyId);
            }
            app._pmRefresh();
            app._refreshSlotIndicators(s.slot);
          }
        });
      }

      const assignBtn = document.createElement('button');
      assignBtn.className = 'pm-slot-assign';
      assignBtn.title = 'Assign scene to slot';
      assignBtn.textContent = '▾';
      assignBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const freshList = sm ? (await sm.loadList()) : list;
        app._pmShowSlotPicker(s.slot, freshList && freshList.length ? freshList : list, assignBtn);
      });

      row.appendChild(btn);
      row.appendChild(assignBtn);
      wrap.appendChild(row);
    });
  }

  _pmRenderLibrary(list, slots) {
    const app = this;
    const i18n = window.TOUCH_I18N;
    const isAr = !!(i18n && typeof i18n.getLang === 'function' && i18n.getLang() === 'ar');
    const tr = (en, ar) => (isAr ? ar : en);
    const container = document.getElementById('pm-scenes');
    if (!container) return;
    container.innerHTML = '';
    const editingId = app._pmEditingId ? app._pmEditingId() : null;
    const smLib = window.storyManager;
    const activeOnMapId = smLib && typeof smLib.getActiveId === 'function' ? smLib.getActiveId() : null;
    const canWrite = smLib && typeof smLib.canWritePresets === 'function' ? smLib.canWritePresets() : true;
    function _parseStoryUnpackPresetId(presetId) {
      const s = String(presetId || '');
      const m = s.match(/^([a-z0-9_]+)-(home|p(?:[1-9]|1[0-2]))_(.+)$/i);
      if (!m) return null;
      return { slug: m[1].toLowerCase(), role: m[2].toLowerCase() };
    }
    function _storyUnpackRoleOrder(role) {
      const r = String(role || '').toLowerCase();
      if (r === 'home') return 0;
      if (r === 'misc') return 98;
      const n = parseInt(r.slice(1), 10);
      return n >= 1 && n <= 12 ? n : 99;
    }
    function _titleFromStoryUnpackSlug(slug) {
      return String(slug || '').split(/_+/).filter(Boolean).map((w) =>
        w.length ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : ''
      ).join(' ') || slug;
    }
    const PM_SCENES_GROUP_KEY = 'touch_pm_scene_groups_open';
    let sceneGroupOpen = {};
    try { sceneGroupOpen = JSON.parse(sessionStorage.getItem(PM_SCENES_GROUP_KEY) || '{}'); } catch (e) { sceneGroupOpen = {}; }

    const appendSceneRow = (parentEl, meta) => {
      const usedIn = (slots || []).filter(s => s.storyId === meta.id).map(s => 'P' + s.slot);
      const row = document.createElement('div');
      row.className = 'pm-scene-row' +
        (meta.id === editingId ? ' pm-scene-row--editing' : '') +
        (meta.id === activeOnMapId ? ' pm-scene-row--on-map' : '');

      const info = document.createElement('div');
      info.className = 'pm-scene-info';
      const homeBadge = '';
      const baseRaw = String(meta && meta.basemap ? meta.basemap : 'basemap').toLowerCase();
      const baseNorm = (baseRaw === 'sat' || baseRaw === 'satellite') ? 'satellite'
        : (baseRaw === 'dark') ? 'dark'
          : (baseRaw === 'light') ? 'light'
            : 'basemap';
      const baseLabel = baseNorm === 'satellite' ? 'SAT' : (baseNorm === 'dark' ? 'DARK' : (baseNorm === 'light' ? 'LIGHT' : 'CUSTOM'));
      const baseBadge = '<span class="pm-slot-badge pm-style-badge pm-style-badge--' + baseNorm + '">' + baseLabel + '</span>';
      const badges = baseBadge + usedIn.map(p => '<span class="pm-slot-badge">' + p + '</span>').join('') + homeBadge;
      info.innerHTML = '<span class="pm-scene-name">' + meta.name + '</span>' + badges;

      const actions = document.createElement('div');
      actions.className = 'pm-scene-actions';

      const loadBtn = document.createElement('button');
      loadBtn.className = 'pm-scene-act pm-scene-act--load';
      loadBtn.textContent = '▶';
      loadBtn.title = 'Active';
      loadBtn.addEventListener('click', async () => {
        const sm = window.storyManager;
        app._sceneLoadSource = 'library';
        if (sm) await sm.applyStory(meta.id);
        if (typeof app._pmSetEditing === 'function') app._pmSetEditing(meta.id, meta.name || meta.id);
        app._pmRefresh();
        const slotsNow = sm ? sm.getSlots() : [];
        const slot = slotsNow.find(s => s.storyId === meta.id);
        app._refreshSlotIndicators(slot ? slot.slot : null);
        container.querySelectorAll('.pm-scene-row').forEach(r => r.classList.remove('pm-scene-row--active'));
        row.classList.add('pm-scene-row--active');
      });

      const editBtn = document.createElement('button');
      editBtn.className = 'pm-scene-act pm-scene-act--edit';
      editBtn.textContent = meta.id === editingId ? '✏ Editing' : '✏';
      editBtn.title = 'Edit this scene';
      editBtn.addEventListener('click', async () => {
        const sm = window.storyManager;
        app._sceneLoadSource = 'library';
        if (sm) await sm.applyStory(meta.id);
        app._pmSetEditing(meta.id, meta.name);
        app._pmRefresh();
        document.getElementById('pm-panel')?.classList.remove('pm-panel--open');
        document.getElementById('pm-btn')?.classList.remove('pm-active');
      });

      const delBtn = document.createElement('button');
      delBtn.className = 'pm-scene-act pm-scene-act--del';
      delBtn.textContent = '✕';
      delBtn.title = tr('Delete scene', 'حذف المشهد');
      delBtn.disabled = !canWrite;
      if (!canWrite) delBtn.title = 'Sign in to delete presets.';
      delBtn.addEventListener('click', async () => {
        if (!(await this._confirmDialog(tr('Delete scene "', 'حذف المشهد "') + meta.name + '"?'))) return;
        const sm = window.storyManager;
        if (sm) await sm.deleteStory(meta.id);
        app._pmRefresh();
        if (window.countryHighlight?._populateStories) window.countryHighlight._populateStories();
      });

      actions.appendChild(loadBtn);
      actions.appendChild(editBtn);
      actions.appendChild(delBtn);
      row.appendChild(info);
      row.appendChild(actions);
      parentEl.appendChild(row);
    };

    const groups = new Map();
    const assignedIds = new Set();

    function _ensureSceneGroup(gkey, title) {
      if (!groups.has(gkey)) {
        groups.set(gkey, { title: title || gkey, roleMap: new Map() });
      }
      return groups.get(gkey);
    }

    list.forEach((meta) => {
      const bid = meta.touchStoryBundleId && String(meta.touchStoryBundleId).trim();
      if (bid) {
        const g = _ensureSceneGroup(
          'b:' + bid,
          String(meta.touchStoryBundleName || '').trim() || bid
        );
        let role = meta.touchStoryRole ? String(meta.touchStoryRole).toLowerCase() : '';
        if (!role) {
          const p = _parseStoryUnpackPresetId(meta.id);
          role = p ? p.role : 'misc';
        }
        g.roleMap.set(role, meta);
        assignedIds.add(meta.id);
        return;
      }
      const parsed = _parseStoryUnpackPresetId(meta.id);
      if (parsed) {
        const slug = parsed.slug;
        const g = _ensureSceneGroup('s:' + slug, _titleFromStoryUnpackSlug(slug));
        g.roleMap.set(parsed.role, meta);
        assignedIds.add(meta.id);
      }
    });

    const ungrouped = list.filter((m) => !assignedIds.has(m.id));

    const keys = Array.from(groups.keys());
    const bundleKeys = keys.filter((k) => k.startsWith('b:')).sort((a, b) =>
      groups.get(a).title.localeCompare(groups.get(b).title)
    );
    const slugKeys = keys.filter((k) => k.startsWith('s:')).sort((a, b) =>
      groups.get(a).title.localeCompare(groups.get(b).title)
    );
    const orderedGroupKeys = bundleKeys.concat(slugKeys);

    function _metasForSceneGroup(g) {
      const roles = Array.from(g.roleMap.keys()).sort(
        (a, b) => _storyUnpackRoleOrder(a) - _storyUnpackRoleOrder(b)
      );
      return roles.map((r) => g.roleMap.get(r)).filter(Boolean);
    }

    orderedGroupKeys.forEach((gkey) => {
      const g = groups.get(gkey);
      const metas = _metasForSceneGroup(g);
      if (!metas.length) return;

      const details = document.createElement('details');
      details.className = 'pm-scene-group';
      const hasHighlight = metas.some((m) => m.id === editingId || m.id === activeOnMapId);
      details.open = hasHighlight || sceneGroupOpen[gkey] === true;

      const summary = document.createElement('summary');
      summary.className = 'pm-scene-group-summary';
      const titleEsc = String(g.title).replace(/&/g, '&amp;').replace(/</g, '&lt;');
      summary.innerHTML =
        '<span class="pm-scene-group-title">' + titleEsc + '</span>' +
        '<span class="pm-scene-group-count">' + String(metas.length) + ' · ' + tr('presets', 'إعدادات') + '</span>' +
        '<span class="pm-scene-group-chevron" aria-hidden="true"></span>';

      const body = document.createElement('div');
      body.className = 'pm-scene-group-body';
      metas.forEach((m) => appendSceneRow(body, m));

      details.appendChild(summary);
      details.appendChild(body);
      details.addEventListener('toggle', () => {
        sceneGroupOpen[gkey] = details.open;
        try { sessionStorage.setItem(PM_SCENES_GROUP_KEY, JSON.stringify(sceneGroupOpen)); } catch (err) { /* ignore */ }
      });
      container.appendChild(details);
    });

    if (ungrouped.length) {
      const other = document.createElement('details');
      other.className = 'pm-scene-group pm-scene-group--standalone';
      const uHi = ungrouped.some((m) => m.id === editingId || m.id === activeOnMapId);
      other.open = uHi || sceneGroupOpen.__standalone__ === true;

      const sum = document.createElement('summary');
      sum.className = 'pm-scene-group-summary';
      const oTitle = tr('Other scenes', 'مشاهد أخرى');
      sum.innerHTML =
        '<span class="pm-scene-group-title">' + oTitle.replace(/&/g, '&amp;') + '</span>' +
        '<span class="pm-scene-group-count">' + String(ungrouped.length) + '</span>' +
        '<span class="pm-scene-group-chevron" aria-hidden="true"></span>';

      const obody = document.createElement('div');
      obody.className = 'pm-scene-group-body';
      ungrouped.forEach((meta) => appendSceneRow(obody, meta));
      other.appendChild(sum);
      other.appendChild(obody);
      other.addEventListener('toggle', () => {
        sceneGroupOpen.__standalone__ = other.open;
        try { sessionStorage.setItem(PM_SCENES_GROUP_KEY, JSON.stringify(sceneGroupOpen)); } catch (err) { /* ignore */ }
      });
      container.appendChild(other);
    }
    this._renderSceneExportPanel(list, tr);
    if (!list.length) {
      const noScenes = document.createElement('span');
      noScenes.className = 'pm-no-scenes';
      noScenes.innerHTML = tr('No scenes saved yet.<br>Set fills, zoom, add markers, then Save.', 'لا توجد مشاهد محفوظة بعد.<br>اضبط التعبئات والتكبير وأضف العلامات ثم اضغط حفظ.');
      container.appendChild(noScenes);
    }
  }

  _pmRenderDraftMarkers() {
    const wrap = document.getElementById('pm-draft-markers');
    if (!wrap) return;
    const sm = window.storyManager;
    const drafts = sm ? sm.getDraftMarkers() : [];
    const expandedId = wrap.getAttribute('data-expanded-id') || '';
    wrap.innerHTML = '';
    const b = (window.StoryManager && window.StoryManager.BUILT_IN) || {};
    drafts.forEach(m => {
      const preset = b[m.type] || { sym: '●', bg: '#546E7A' };
      const fontSize = Math.max(10, Math.min(48, parseInt(m.fontSize, 10) || 12));
      const lat = Number(m.lat);
      const lng = Number(m.lng);
      const isExpanded = m.id === expandedId;

      const row = document.createElement('div');
      row.className = 'pm-draft-row' + (isExpanded ? ' pm-draft-row--expanded' : '');
      const listLabel = m.type === 'text' ? ((m.text || m.name || 'Text Label').split('\n')[0] || '').trim() || 'Text Label' : (m.name || m.type);
      row.innerHTML =
        '<span class="pm-draft-dot" style="background:' + (m.color || preset.bg) + '">' + preset.sym + '</span>' +
        '<span class="pm-draft-lbl">' + listLabel + '</span>' +
        '<button type="button" class="pm-draft-toggle" title="Edit font size and position">' + (isExpanded ? '▲' : '▼') + '</button>' +
        '<button type="button" class="pm-draft-del" data-id="' + m.id + '">✕</button>';
      const toggleBtn = row.querySelector('.pm-draft-toggle');
      const delBtn = row.querySelector('.pm-draft-del');

      const detail = document.createElement('div');
      detail.className = 'pm-draft-detail';
      const textValue = (m.type === 'text' ? (m.text || m.name || '') : '');
      detail.innerHTML =
        (m.type === 'text'
          ? '<div class="pm-draft-detail-row">' +
              '<label>Label text</label>' +
              '<textarea class="pm-draft-text-content smf-textarea" placeholder="Plain text (Shift+Enter for new line)" rows="3"></textarea>' +
            '</div>' +
            '<div class="pm-draft-detail-row">' +
              '<label>Font size</label>' +
              '<input type="range" class="pm-draft-font" min="10" max="48" value="' + fontSize + '">' +
              '<span class="pm-draft-font-val">' + fontSize + 'px</span>' +
            '</div>'
          : '<div class="pm-draft-detail-row">' +
              '<label>Font size</label>' +
              '<input type="range" class="pm-draft-font" min="10" max="48" value="' + fontSize + '">' +
              '<span class="pm-draft-font-val">' + fontSize + 'px</span>' +
            '</div>') +
        '<div class="pm-draft-detail-row">' +
          '<label>Lat, Lng</label>' +
          '<input type="text" class="pm-draft-latlon" placeholder="e.g. 13.08, 80.27" value="' + (Number.isFinite(lat) && Number.isFinite(lng) ? (lat.toFixed(4) + ', ' + lng.toFixed(4)) : '') + '">' +
        '</div>';
      row.appendChild(detail);

      const textContentInput = detail.querySelector('.pm-draft-text-content');
      if (textContentInput && m.type === 'text') {
        textContentInput.value = textValue;
        textContentInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            textContentInput.blur();
          }
        });
      }

      if (isExpanded) {
        const fontInput = detail.querySelector('.pm-draft-font');
        const fontVal = detail.querySelector('.pm-draft-font-val');
        const latlonInput = detail.querySelector('.pm-draft-latlon');
        if (textContentInput && m.type === 'text') {
          const applyText = () => {
            const val = (textContentInput.value || '').trim();
            if (sm) sm.updateDraftMarker(m.id, { text: val, name: (val.split('\n')[0] || '').trim() || 'Text Label' });
            const lbl = row.querySelector('.pm-draft-lbl');
            if (lbl) lbl.textContent = (val.split('\n')[0] || '').trim() || 'Text Label';
          };
          textContentInput.addEventListener('input', applyText);
          textContentInput.addEventListener('change', applyText);
          textContentInput.addEventListener('blur', applyText);
        }
        if (fontInput) {
          fontInput.addEventListener('input', () => {
            const v = Math.max(10, Math.min(48, parseInt(fontInput.value, 10) || 12));
            if (fontVal) fontVal.textContent = v + 'px';
            if (sm) sm.updateDraftMarker(m.id, { fontSize: v });
          });
        }
        if (latlonInput) {
          const applyLatLng = () => {
            const s = (latlonInput.value || '').trim();
            const parts = s.split(/[\s,]+/).map(p => parseFloat(p)).filter(n => Number.isFinite(n));
            if (parts.length >= 2 && sm) sm.updateDraftMarker(m.id, { lat: parts[0], lng: parts[1] });
          };
          latlonInput.addEventListener('change', applyLatLng);
          latlonInput.addEventListener('blur', applyLatLng);
        }
      }

      toggleBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        wrap.setAttribute('data-expanded-id', isExpanded ? '' : m.id);
        this._pmRenderDraftMarkers();
      });
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (sm) sm.removeDraftMarker(m.id);
        this._pmRenderDraftMarkers();
      });
      wrap.appendChild(row);
    });
    try {
      if (typeof this._renderMarkersListInPanel === 'function') this._renderMarkersListInPanel();
    } catch (_) {}
  }

  _getExportSequence(list) {
    const orderKey = 'touch_autoplay_order';
    let orderedIds = (list || []).map((m) => m.id);
    try {
      const raw = JSON.parse(localStorage.getItem(orderKey) || '[]');
      if (Array.isArray(raw) && raw.length) {
        const known = new Set(orderedIds);
        const valid = raw.filter((id) => known.has(id));
        const missing = orderedIds.filter((id) => !valid.includes(id));
        orderedIds = valid.concat(missing);
      }
    } catch (_) {}
    const sm = window.storyManager;
    const slots = sm && typeof sm.getSlots === 'function' ? sm.getSlots() : [];
    const byId = new Map((list || []).map((m) => [m.id, m]));
    return orderedIds
      .map((id) => byId.get(id))
      .filter(Boolean)
      .filter((meta) => {
        try { return (localStorage.getItem('touch_autoplay_enabled_' + meta.id) || '1') !== '0'; } catch (_) { return true; }
      })
      .map((meta) => {
        let sec = 15;
        try {
          const raw = parseInt(localStorage.getItem('touch_autoplay_sec_' + meta.id) || '15', 10);
          if (Number.isFinite(raw)) sec = Math.max(1, Math.min(600, raw));
        } catch (_) {}
        const slot = Array.isArray(slots) ? slots.find((s) => s && s.storyId === meta.id) : null;
        return { id: meta.id, name: meta.name || meta.id, holdSec: sec, slot: slot ? Number(slot.slot) : null };
      });
  }

  _renderSceneExportPanel(list, tr) {
    const host = document.getElementById('scene-export-panel');
    if (!host) return;
    host.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'pm-autoplay-wrap';
    const title = document.createElement('div');
    title.className = 'pm-autoplay-title';
    title.textContent = tr('Export playlist', 'قائمة التصدير');
    wrap.appendChild(title);
    const timelineList = document.createElement('div');
    timelineList.className = 'pm-autoplay-list';
    let orderedIds = (list || []).map((m) => m.id);
    try {
      const raw = JSON.parse(localStorage.getItem('touch_autoplay_order') || '[]');
      if (Array.isArray(raw) && raw.length) {
        const known = new Set(orderedIds);
        const valid = raw.filter((id) => known.has(id));
        const missing = orderedIds.filter((id) => !valid.includes(id));
        orderedIds = valid.concat(missing);
      }
    } catch (_) {}
    const persistOrder = () => { try { localStorage.setItem('touch_autoplay_order', JSON.stringify(orderedIds)); } catch (_) {} };
    const listById = new Map((list || []).map((m) => [m.id, m]));
    const renderRows = () => {
      timelineList.innerHTML = '';
      orderedIds.forEach((id, idx) => {
        const meta = listById.get(id);
        if (!meta) return;
        const row = document.createElement('div');
        row.className = 'pm-autoplay-row';
        const enabled = document.createElement('input');
        enabled.type = 'checkbox';
        enabled.className = 'pm-autoplay-enable';
        enabled.checked = (localStorage.getItem('touch_autoplay_enabled_' + id) || '1') !== '0';
        enabled.addEventListener('change', () => {
          try { localStorage.setItem('touch_autoplay_enabled_' + id, enabled.checked ? '1' : '0'); } catch (_) {}
        });
        const name = document.createElement('span');
        name.className = 'pm-autoplay-name';
        name.textContent = meta.name || meta.id;
        const move = document.createElement('div');
        move.className = 'pm-autoplay-move';
        const up = document.createElement('button');
        up.type = 'button'; up.className = 'pm-autoplay-move-btn'; up.textContent = '↑'; up.disabled = idx === 0;
        up.addEventListener('click', () => {
          if (idx <= 0) return;
          const a = orderedIds[idx - 1];
          orderedIds[idx - 1] = orderedIds[idx];
          orderedIds[idx] = a;
          persistOrder();
          renderRows();
        });
        const down = document.createElement('button');
        down.type = 'button'; down.className = 'pm-autoplay-move-btn'; down.textContent = '↓'; down.disabled = idx >= orderedIds.length - 1;
        down.addEventListener('click', () => {
          if (idx >= orderedIds.length - 1) return;
          const a = orderedIds[idx + 1];
          orderedIds[idx + 1] = orderedIds[idx];
          orderedIds[idx] = a;
          persistOrder();
          renderRows();
        });
        move.appendChild(up); move.appendChild(down);
        const sec = document.createElement('input');
        sec.type = 'number'; sec.min = '1'; sec.max = '600'; sec.step = '1'; sec.className = 'pm-autoplay-sec';
        let v = 15;
        try { const raw = parseInt(localStorage.getItem('touch_autoplay_sec_' + meta.id) || '15', 10); if (Number.isFinite(raw)) v = Math.max(1, Math.min(600, raw)); } catch (_) {}
        sec.value = String(v);
        sec.addEventListener('change', () => {
          const n = Math.max(1, Math.min(600, parseInt(sec.value || '15', 10) || 15));
          sec.value = String(n);
          try { localStorage.setItem('touch_autoplay_sec_' + meta.id, String(n)); } catch (_) {}
        });
        const unit = document.createElement('span');
        unit.className = 'pm-autoplay-unit';
        unit.textContent = tr('sec', 'ث');
        row.appendChild(enabled); row.appendChild(name); row.appendChild(move); row.appendChild(sec); row.appendChild(unit);
        timelineList.appendChild(row);
      });
    };
    renderRows();
    wrap.appendChild(timelineList);
    const renderCfg = document.createElement('div');
    renderCfg.className = 'pm-export-render-grid';
    renderCfg.innerHTML =
      '<label>' + tr('Orientation', 'الاتجاه') + '<select id="pm-export-orientation"><option value="landscape">Landscape</option><option value="portrait">Portrait</option></select></label>' +
      '<label>' + tr('Aspect', 'نسبة الأبعاد') + '<select id="pm-export-aspect"><option value="16:9">16:9</option><option value="4:3">4:3</option><option value="3:4">3:4</option><option value="9:16">9:16</option><option value="1:1">1:1</option></select></label>' +
      '<label>' + tr('Resolution', 'الدقة') + '<select id="pm-export-resolution"><option value="1920x1080">1920x1080</option><option value="2560x1440">2560x1440</option><option value="2048x1536">2048x1536</option><option value="1536x2048">1536x2048</option><option value="1080x1920">1080x1920</option><option value="1080x1080">1080x1080</option></select></label>' +
      '<label>' + tr('Fit', 'الملاءمة') + '<select id="pm-export-fit"><option value="contain">Contain</option><option value="cover">Cover</option></select></label>';
    wrap.appendChild(renderCfg);
    const setSel = (id, key, fallback) => {
      const el = renderCfg.querySelector('#' + id);
      if (!el) return;
      el.value = localStorage.getItem(key) || fallback;
      el.addEventListener('change', () => { try { localStorage.setItem(key, el.value); } catch (_) {} });
    };
    setSel('pm-export-orientation', 'touch_export_orientation', 'landscape');
    setSel('pm-export-aspect', 'touch_export_aspect', '16:9');
    setSel('pm-export-resolution', 'touch_export_resolution', '1920x1080');
    setSel('pm-export-fit', 'touch_export_fit', 'contain');
    const actions = document.createElement('div');
    actions.className = 'pm-autoplay-actions';
    const previewBtn = document.createElement('button');
    previewBtn.type = 'button'; previewBtn.className = 'pm-scene-act'; previewBtn.textContent = tr('Preview loop', 'معاينة حلقة');
    const stopBtn = document.createElement('button');
    stopBtn.type = 'button'; stopBtn.className = 'pm-scene-act'; stopBtn.textContent = tr('Stop', 'إيقاف');
    const exportBtn = document.createElement('button');
    exportBtn.type = 'button'; exportBtn.className = 'pm-scene-act pm-scene-act--save'; exportBtn.textContent = tr('Export video', 'تصدير فيديو');
    actions.appendChild(previewBtn); actions.appendChild(stopBtn); actions.appendChild(exportBtn);
    wrap.appendChild(actions);
    const exportOpts = document.createElement('div');
    exportOpts.className = 'pm-autoplay-export-opts';
    const hideToolbarChk = document.createElement('input');
    hideToolbarChk.type = 'checkbox';
    hideToolbarChk.checked = (localStorage.getItem('touch_export_hide_toolbar') || '1') !== '0';
    hideToolbarChk.addEventListener('change', () => { try { localStorage.setItem('touch_export_hide_toolbar', hideToolbarChk.checked ? '1' : '0'); } catch (_) {} });
    const hLbl = document.createElement('label'); hLbl.className = 'pm-autoplay-opt'; hLbl.appendChild(hideToolbarChk); hLbl.appendChild(document.createTextNode(' ' + tr('Hide toolbar while recording', 'إخفاء الشريط أثناء التسجيل')));
    const forceOnAirChk = document.createElement('input');
    forceOnAirChk.type = 'checkbox';
    forceOnAirChk.checked = (localStorage.getItem('touch_export_force_onair') || '1') !== '0';
    forceOnAirChk.addEventListener('change', () => { try { localStorage.setItem('touch_export_force_onair', forceOnAirChk.checked ? '1' : '0'); } catch (_) {} });
    const aLbl = document.createElement('label'); aLbl.className = 'pm-autoplay-opt'; aLbl.appendChild(forceOnAirChk); aLbl.appendChild(document.createTextNode(' ' + tr('Force ON AIR while recording', 'تفعيل مباشر أثناء التسجيل')));
    exportOpts.appendChild(hLbl); exportOpts.appendChild(aLbl);
    wrap.appendChild(exportOpts);
    const status = document.createElement('div');
    status.className = 'pm-autoplay-status';
    wrap.appendChild(status);
    const getCfg = () => {
      const res = String((renderCfg.querySelector('#pm-export-resolution') || {}).value || '1920x1080');
      const fit = String((renderCfg.querySelector('#pm-export-fit') || {}).value || 'contain');
      const m = res.match(/^(\d+)x(\d+)$/);
      const width = m ? Math.max(320, parseInt(m[1], 10)) : 1920;
      const height = m ? Math.max(320, parseInt(m[2], 10)) : 1080;
      return { width, height, fit };
    };
    previewBtn.addEventListener('click', async () => {
      if (this._autoplayRunning) return;
      const sequence = this._getExportSequence(list);
      if (!sequence.length) return;
      // Ensure export/preview uses the latest transition controls from Basemap tab.
      if (typeof this._saveBasemapSettings === 'function') {
        try { this._saveBasemapSettings(); } catch (_) {}
      }
      this._autoplayStop = false;
      this._autoplayRunning = true;
      status.textContent = tr('Running preview loop…', 'تشغيل المعاينة…');
      try {
        await this._runPresetAutoplay(sequence, { loop: true, onStep: (s) => { status.textContent = tr('Now playing: ', 'يتم التشغيل: ') + s.name; } });
      } finally {
        this._autoplayRunning = false;
        status.textContent = tr('Stopped.', 'تم الإيقاف.');
      }
    });
    stopBtn.addEventListener('click', () => {
      this._autoplayStop = true;
      status.textContent = tr('Stopping…', 'جارٍ الإيقاف…');
    });
    exportBtn.addEventListener('click', async () => {
      if (this._autoplayRunning) return;
      const sequence = this._getExportSequence(list);
      if (!sequence.length) {
        status.textContent = tr('No presets selected.', 'لا توجد إعدادات محددة.');
        return;
      }
      // Ensure export uses the latest transition controls from Basemap tab.
      if (typeof this._saveBasemapSettings === 'function') {
        try { this._saveBasemapSettings(); } catch (_) {}
      }
      this._autoplayStop = false;
      this._autoplayRunning = true;
      status.textContent = tr('Select app window in share picker…', 'اختر نافذة التطبيق في نافذة المشاركة…');
      const prevMode = this._broadcastMode === 'offline' ? 'offline' : 'onair';
      const toolbarEl = document.getElementById('broadcast-toolbar');
      const prevToolbarVisibility = toolbarEl ? toolbarEl.style.visibility : '';
      const prevToolbarPointerEvents = toolbarEl ? toolbarEl.style.pointerEvents : '';
      try {
        if (forceOnAirChk.checked) this._setBroadcastMode('onair');
        if (hideToolbarChk.checked && toolbarEl) {
          toolbarEl.style.visibility = 'hidden';
          toolbarEl.style.pointerEvents = 'none';
        }
        await this._recordMapViewportFromDisplay(
          () => this._runPresetAutoplay(sequence, { loop: false, onStep: (s) => { status.textContent = tr('Recording: ', 'جارٍ التسجيل: ') + s.name; } }),
          'touch-preset-timeline',
          getCfg()
        );
        status.textContent = tr('Export complete.', 'اكتمل التصدير.');
      } catch (e) {
        this._autoplayStop = true;
        status.textContent = tr('Export failed: ', 'فشل التصدير: ') + ((e && e.message) ? String(e.message) : 'export_failed');
      } finally {
        if (toolbarEl) {
          toolbarEl.style.visibility = prevToolbarVisibility;
          toolbarEl.style.pointerEvents = prevToolbarPointerEvents;
        }
        this._setBroadcastMode(prevMode);
        this._autoplayRunning = false;
      }
    });
    host.appendChild(wrap);
  }

  _estimatePresetTransitionMs() {
    let flyMs = 2400;
    let fadeOut = 350;
    let fadeIn = 450;
    try { flyMs = Math.max(300, Math.min(12000, Math.round((parseFloat(localStorage.getItem('touch_preset_fly_duration_sec')) || 2.4) * 1000))); } catch (_) {}
    try { fadeOut = Math.max(100, Math.min(5000, parseInt(localStorage.getItem('touch_preset_fade_out_ms') || '350', 10) || 350)); } catch (_) {}
    try { fadeIn = Math.max(100, Math.min(5000, parseInt(localStorage.getItem('touch_preset_fade_in_ms') || '450', 10) || 450)); } catch (_) {}
    return Math.max(flyMs, fadeOut + fadeIn) + 120;
  }

  async _runPresetAutoplay(sequence, opts) {
    const sm = window.storyManager;
    if (!sm || !Array.isArray(sequence) || !sequence.length) return;
    const loop = !!(opts && opts.loop);
    const onStep = opts && typeof opts.onStep === 'function' ? opts.onStep : null;
    const highlightToolbar = !(opts && opts.highlightToolbar === false);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const transitionMs = this._estimatePresetTransitionMs();
    do {
      for (const step of sequence) {
        if (this._autoplayStop) return;
        if (onStep) { try { onStep(step); } catch (_) {} }
        await sm.applyStory(step.id);
        if (highlightToolbar && typeof this._refreshSlotIndicators === 'function') {
          const slotN = Number.isFinite(Number(step.slot)) ? Number(step.slot) : null;
          this._refreshSlotIndicators(slotN);
        }
        await sleep(transitionMs);
        if (this._autoplayStop) return;
        const hold = Math.max(1, Math.min(600, Number(step.holdSec) || 15));
        await sleep(hold * 1000);
      }
    } while (loop && !this._autoplayStop);
  }

  async _recordMapViewportFromDisplay(runAction, filenameBase, renderOpts) {
    const map = this.mapCore && this.mapCore.getMap ? this.mapCore.getMap() : null;
    const mapEl = map && map.getContainer ? map.getContainer() : null;
    if (!mapEl || !navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia || typeof MediaRecorder === 'undefined') {
      throw new Error('recording_unavailable');
    }
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false });
    const [videoTrack] = stream.getVideoTracks();
    const chunks = [];
    let rec = null;
    let outStream = stream;
    let video = null;
    let canvas = null;
    let raf = 0;
    video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    const rect = mapEl.getBoundingClientRect();
    const outW = Math.max(1, parseInt((renderOpts && renderOpts.width) || 0, 10) || Math.round(rect.width * dpr));
    const outH = Math.max(1, parseInt((renderOpts && renderOpts.height) || 0, 10) || Math.round(rect.height * dpr));
    const fitMode = (renderOpts && renderOpts.fit) === 'cover' ? 'cover' : 'contain';
    canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d', { alpha: false });
    outStream = canvas.captureStream(30);
    const draw = () => {
      if (!ctx) return;
      const rr = mapEl.getBoundingClientRect();
      const vpW = Math.max(1, (window.visualViewport && window.visualViewport.width) || window.innerWidth);
      const vpH = Math.max(1, (window.visualViewport && window.visualViewport.height) || window.innerHeight);
      const sxScale = video.videoWidth / vpW;
      const syScale = video.videoHeight / vpH;
      const sx = Math.max(0, rr.left * sxScale);
      const sy = Math.max(0, rr.top * syScale);
      const sw = Math.max(1, rr.width * sxScale);
      const sh = Math.max(1, rr.height * syScale);
      const srcRatio = sw / sh;
      const dstRatio = canvas.width / canvas.height;
      let dw = canvas.width;
      let dh = canvas.height;
      let dx = 0;
      let dy = 0;
      if (fitMode === 'contain') {
        if (srcRatio > dstRatio) {
          dw = canvas.width;
          dh = Math.round(dw / srcRatio);
          dy = Math.round((canvas.height - dh) / 2);
        } else {
          dh = canvas.height;
          dw = Math.round(dh * srcRatio);
          dx = Math.round((canvas.width - dw) / 2);
        }
      }
      try {
        if (fitMode === 'contain') {
          ctx.fillStyle = '#000';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        ctx.drawImage(video, sx, sy, sw, sh, dx, dy, dw, dh);
      } catch (_) {}
      raf = requestAnimationFrame(draw);
    };
    draw();
    try {
      rec = new MediaRecorder(outStream, { mimeType: 'video/webm;codecs=vp9' });
    } catch (_) {
      rec = new MediaRecorder(outStream);
    }
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    const done = new Promise((resolve) => { rec.onstop = () => resolve(); });
    rec.start(250);
    try {
      if (typeof runAction === 'function') await runAction();
      else await Promise.resolve(runAction);
    } finally {
      cancelAnimationFrame(raf);
      try { rec.stop(); } catch (_) {}
      await done;
      stream.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} });
      const blob = new Blob(chunks, { type: 'video/webm' });
      if (!blob || !blob.size) throw new Error('empty_recording');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = (filenameBase || 'touch-recording') + '-' + Date.now() + '.webm';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        try { URL.revokeObjectURL(a.href); } catch (_) {}
        try { a.remove(); } catch (_) {}
      }, 1000);
    }
  }

  async _pmShowSlotPicker(slotN, list, triggerBtn) {
    const i18n = window.TOUCH_I18N;
    const isAr = !!(i18n && typeof i18n.getLang === 'function' && i18n.getLang() === 'ar');
    const tr = (en, ar) => (isAr ? ar : en);
    const existing = document.getElementById('pm-slot-picker');
    if (existing) { existing.remove(); return; }
    const sm = window.storyManager;
    if (sm && typeof sm.canWritePresets === 'function' && !sm.canWritePresets()) {
      if (typeof sm.showAuthRequiredToast === 'function') sm.showAuthRequiredToast();
      return;
    }
    let useList = list && list.length ? list.slice() : [];
    if (!useList.length) {
      alert(tr('No scenes saved yet. Save a scene first with "Save as New Scene…".', 'لا توجد مشاهد محفوظة بعد. احفظ مشهدا أولا باستخدام "حفظ باسم مشهد جديد...".'));
      return;
    }
    const picker = document.createElement('div');
    picker.id = 'pm-slot-picker';
    picker.className = 'ch-slot-picker';
    picker.style.position = 'fixed';
    picker.style.zIndex = '100003';
    picker.style.background = '#fff';
    picker.style.border = '1.5px solid #111';
    picker.style.padding = '8px 0';
    picker.style.minWidth = '200px';
    picker.style.boxShadow = '0 6px 20px rgba(0,0,0,0.2)';
    picker.style.maxHeight = '280px';
    picker.style.overflowY = 'auto';

    const title = document.createElement('div');
    title.className = 'ch-slot-picker-title';
    title.textContent = tr('Assign to Slot ', 'تعيين إلى خانة ') + slotN;
    title.style.padding = '4px 12px 8px';
    title.style.fontWeight = '700';
    title.style.fontSize = '12px';
    picker.appendChild(title);

    const clearOpt = document.createElement('div');
    clearOpt.className = 'ch-slot-picker-item ch-slot-picker-item--clear';
    clearOpt.textContent = tr('— Clear slot —', '— مسح الخانة —');
    clearOpt.style.padding = '8px 12px';
    clearOpt.style.cursor = 'pointer';
    clearOpt.addEventListener('click', async () => {
      picker.remove();
      if (sm) { await sm.clearSlot(slotN); this._pmRefresh(); this._refreshSlotIndicators(null); }
    });
    picker.appendChild(clearOpt);

    useList.forEach(meta => {
      const item = document.createElement('div');
      item.className = 'ch-slot-picker-item';
      item.textContent = meta.name || meta.id;
      item.style.padding = '8px 12px';
      item.style.cursor = 'pointer';
      item.style.borderBottom = '1px solid #eee';
      item.addEventListener('click', async () => {
        picker.remove();
        if (sm) { await sm.assignSlot(slotN, meta.id, meta.name || meta.id); this._pmRefresh(); this._refreshSlotIndicators(); }
      });
      picker.appendChild(item);
    });

    document.body.appendChild(picker);
    if (triggerBtn) {
      const r = triggerBtn.getBoundingClientRect();
      let left = r.right - 200; if (left < 4) left = 4;
      let top = r.bottom + 2;
      if (top + 280 > window.innerHeight) top = r.top - 280;
      if (top < 4) top = 4;
      picker.style.top = top + 'px';
      picker.style.left = left + 'px';
    }
    setTimeout(() => {
      document.addEventListener('mousedown', function outside(e) {
        if (!picker.contains(e.target)) { picker.remove(); document.removeEventListener('mousedown', outside); }
      });
    }, 100);
  }

  _pmShowSaveModal(existingMeta, onSaved, onCancel, opts) {
    const i18n = window.TOUCH_I18N;
    const isAr = !!(i18n && typeof i18n.getLang === 'function' && i18n.getLang() === 'ar');
    const tr = (en, ar) => (isAr ? ar : en);
    const existingModal = document.getElementById('pm-save-modal');
    if (existingModal) existingModal.remove();

    const sceneSaveOpts = opts && typeof opts === 'object' ? opts : {};
    const modal = document.createElement('div');
    modal.id = 'pm-save-modal';
    modal.className = 'sm-save-modal';
    const sceneCtxForSaveAs = window.__touchStorySceneEdit;
    const implicitStoryIdForSave = String(
      (sceneCtxForSaveAs && sceneCtxForSaveAs.storyId) ||
        (window.__touchDeletedSceneDraft && window.__touchDeletedSceneDraft.storyId) ||
        window.__touchActiveBroadcastId ||
        window.__touchActiveStoryId ||
        ''
    ).trim();
    const forceSceneSaveAs = !!(sceneSaveOpts && sceneSaveOpts.forceSceneSaveAs);
    const sceneSaveAsMode = !!(forceSceneSaveAs || implicitStoryIdForSave);
    const initialName = sceneSaveAsMode
      ? ''
      : (existingMeta ? (existingMeta.name || '') + ' copy' : '');
    modal.innerHTML =
      '<div class="sm-save-title">' + (existingMeta ? tr('Save As Copy', 'حفظ كنسخة') : tr('New Scene Name', 'اسم المشهد الجديد')) + '</div>' +
      (sceneSaveAsMode
        ? ('<label for="pm-save-story" class="sm-save-label">' + tr('Story', 'القصة') + '</label>' +
           '<div class="sm-save-story-row">' +
             '<select id="pm-save-story" class="sm-save-input sm-save-select"></select>' +
             '<button id="pm-save-story-new" class="sm-save-btn sm-save-btn--secondary" type="button">' + tr('New story', 'قصة جديدة') + '</button>' +
           '</div>')
        : '') +
      '<input id="pm-save-name" class="sm-save-input" placeholder="' + tr('Scene name…', 'اسم المشهد...') + '" autocomplete="off" value="' +
        String(initialName || '') + '">' +
      '<div class="sm-save-btns">' +
        '<button id="pm-save-modal-cancel" class="sm-save-btn sm-save-btn--cancel">' + tr('Cancel', 'إلغاء') + '</button>' +
        '<button id="pm-save-modal-ok" class="sm-save-btn sm-save-btn--ok">' + tr('Save', 'حفظ') + '</button>' +
      '</div>';
    document.body.appendChild(modal);

    var modalWidth = 280;
    var modalHeight = sceneSaveAsMode ? 210 : 150;
    var top = Math.max(40, (window.innerHeight - modalHeight) / 2);
    var left = Math.max(20, (window.innerWidth - modalWidth) / 2);
    modal.style.position = 'fixed';
    modal.style.zIndex = '100002';
    modal.style.top = top + 'px';
    modal.style.left = left + 'px';
    modal.querySelector('#pm-save-name').focus();
    modal.querySelector('#pm-save-name').select();

    var self = this;
    const storySelect = sceneSaveAsMode ? modal.querySelector('#pm-save-story') : null;
    const newStoryBtn = sceneSaveAsMode ? modal.querySelector('#pm-save-story-new') : null;
    let _storyRowsForSaveAs = [];
    if (sceneSaveAsMode && storySelect) {
      const loadStoryRows = async () => {
        let rows = [];
        if (window.__touchStoriesUseDatabase && window.touchBroadcastApi && typeof window.touchBroadcastApi.listBroadcasts === 'function') {
          const r = await window.touchBroadcastApi.listBroadcasts();
          if (r.ok && Array.isArray(r.data)) {
            rows = r.data.map((x) => ({ id: String(x.id), name: String(x.name || x.id) }));
          }
        } else {
          const r = await fetch('/api/story-bundles', { credentials: 'same-origin', cache: 'no-store' });
          const data = await r.json().catch(() => []);
          if (r.ok && Array.isArray(data)) {
            rows = data.map((x) => ({ id: String(x.id), name: String(x.name || x.id) }));
          }
        }
        return rows;
      };
      const preferredStoryId = String(
        sceneSaveOpts.storyId ||
          (sceneCtxForSaveAs && sceneCtxForSaveAs.storyId) ||
          implicitStoryIdForSave ||
          ''
      ).trim();
      const renderStoryOptions = (rows, wantedId) => {
        _storyRowsForSaveAs = Array.isArray(rows) ? rows.slice() : [];
        storySelect.innerHTML = rows
          .map((s) => '<option value="' + String(s.id) + '">' + String(s.name) + '</option>')
          .join('');
        if (wantedId) storySelect.value = wantedId;
        else if (preferredStoryId) storySelect.value = preferredStoryId;
        if (!storySelect.value && rows[0] && rows[0].id) storySelect.value = String(rows[0].id);
      };
      Promise.resolve().then(async () => {
        const rows = await loadStoryRows();
        renderStoryOptions(rows, '');
      }).catch(() => {
        storySelect.innerHTML =
          '<option value="' + String((sceneCtxForSaveAs && sceneCtxForSaveAs.storyId) || '') + '">' +
          String((sceneCtxForSaveAs && sceneCtxForSaveAs.storyName) || (sceneCtxForSaveAs && sceneCtxForSaveAs.storyId) || '') +
          '</option>';
      });
      if (newStoryBtn) {
        newStoryBtn.addEventListener('click', async () => {
          let displayName = null;
          if (window.touchDialogs && typeof window.touchDialogs.promptValidated === 'function') {
            displayName = await window.touchDialogs.promptValidated({
              title: tr('New story', 'قصة جديدة'),
              message: tr('Name for this story', 'اسم القصة'),
              defaultValue: '',
              okText: tr('Create', 'إنشاء'),
              cancelText: tr('Cancel', 'إلغاء'),
              validate: (t) => {
                const s = String(t == null ? '' : t).trim();
                if (!s) return tr('Story name is required.', 'اسم القصة مطلوب.');
                if (s.length > 200) {
                  return tr('Story name is too long (max 200 characters).', 'اسم القصة طويل جدا (حد أقصى 200 حرف).');
                }
                return null;
              }
            });
          } else {
            const storyName = await self._promptDialog(tr('Name for this story', 'اسم القصة'), '');
            if (storyName == null) return;
            displayName = String(storyName).trim();
            if (!displayName) {
              alert(tr('Story name is required.', 'اسم القصة مطلوب.'));
              return;
            }
            if (displayName.length > 200) {
              alert(tr('Story name is too long (max 200 characters).', 'اسم القصة طويل جدا (حد أقصى 200 حرف).'));
              return;
            }
          }
          if (displayName == null) return;
          newStoryBtn.disabled = true;
          try {
            let createdId = '';
            if (window.__touchStoriesUseDatabase && window.touchBroadcastApi && typeof window.touchBroadcastApi.createBroadcast === 'function') {
              const cap = window.storyBundleManager && typeof window.storyBundleManager.captureBasemapEnvelope === 'function'
                ? window.storyBundleManager.captureBasemapEnvelope()
                : { touchBasemapSettings: {}, extendedLocalStorage: {} };
              const cr = await window.touchBroadcastApi.createBroadcast({
                name: displayName,
                payload: {
                  showLiveToolbarMarkers: true,
                  basemapEnvelope: cap
                }
              });
              if (!cr || !cr.ok) throw new Error((cr && cr.data && cr.data.error) || 'Create failed');
              createdId = String((cr.data && cr.data.id) || '').trim();
            } else {
              const rowsForDup = await loadStoryRows();
              const wantName = String(displayName || '')
                .trim()
                .toLowerCase();
              if (
                wantName &&
                rowsForDup.some((row) => String(row && row.name != null ? row.name : '')
                  .trim()
                  .toLowerCase() === wantName)
              ) {
                throw new Error(
                  tr(
                    'A story with this name already exists. Choose a different name.',
                    'توجد قصة بهذا الاسم بالفعل. اختر اسماً مختلفاً.'
                  )
                );
              }
              const safeStem = displayName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'story';
              const id = safeStem + '_' + Date.now().toString(36);
              const env =
                window.storyBundleManager && typeof window.storyBundleManager.captureBasemapEnvelope === 'function'
                  ? window.storyBundleManager.captureBasemapEnvelope()
                  : { touchBasemapSettings: {}, extendedLocalStorage: {} };
              const bundle = {
                touchStoryBundleVersion: 1,
                id,
                name: displayName,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
                sceneIds: [],
                homeSceneId: null,
                basemapEnvelope: env,
                showLiveToolbarMarkers: true,
                home: null,
                slots: Array.from({ length: 12 }, () => null)
              };
              const resp = await fetch('/api/story-bundles/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify(bundle)
              });
              const data = await resp.json().catch(() => ({}));
              if (!resp.ok) throw new Error((data && data.error) || ('HTTP ' + resp.status));
              createdId = String((data && data.id) || id);
            }
            const rows = await loadStoryRows();
            renderStoryOptions(rows, createdId);
            if (window.storyBundleManager && typeof window.storyBundleManager.refreshList === 'function') {
              window.storyBundleManager.refreshList().catch(() => {});
            }
          } catch (e) {
            alert((e && e.message) || 'Could not create story');
          } finally {
            newStoryBtn.disabled = false;
          }
        });
      }
    }
    const normalizeSceneName = (v) => String(v == null ? '' : v).trim().toLowerCase();
    async function findDuplicateSceneNameInStory(storyId, sceneName, excludeSceneId) {
      const sid = String(storyId || '').trim();
      const norm = normalizeSceneName(sceneName);
      if (!sid || !norm) return null;
      let rows = [];
      if (window.__touchStoriesUseDatabase && window.touchBroadcastApi && typeof window.touchBroadcastApi.listScenes === 'function') {
        const r = await window.touchBroadcastApi.listScenes(sid);
        if (r && r.ok && Array.isArray(r.data)) rows = r.data;
      } else {
        const r = await fetch('/api/story-bundles/' + encodeURIComponent(sid) + '/scenes', {
          credentials: 'same-origin',
          cache: 'no-store'
        });
        const data = await r.json().catch(() => []);
        if (r.ok && Array.isArray(data)) rows = data;
      }
      const exid = String(excludeSceneId || '').trim();
      const hit = rows.find((x) => {
        if (!x) return false;
        const xid = String(x.id == null ? '' : x.id).trim();
        if (exid && xid === exid) return false;
        const n = normalizeSceneName(x.name == null ? xid : x.name);
        return n === norm;
      });
      return hit || null;
    }
    async function resolveSaveConflict(name, baseExistingId) {
      const sm = window.storyManager;
      if (!sm) return { action: 'save-new', name };
      const list = sm.getList && sm.getList().length ? sm.getList() : await sm.loadList();
      const norm = String(name || '').trim().toLowerCase();
      const duplicate = (list || []).find((m) => {
        if (!m) return false;
        const sameName = String(m.name || '').trim().toLowerCase() === norm;
        if (!sameName) return false;
        if (baseExistingId && String(m.id) === String(baseExistingId)) return false;
        return true;
      });
      if (!duplicate) return { action: 'save-new', name };

      const okOverride = await this._confirmDialog(
        isAr
          ? (sceneSaveAsMode
            ? ('يوجد مشهد باسم "' + duplicate.name + '" بالفعل.\n\n' +
                'نعم = استبدال المشهد الموجود\n' +
                'لا = إلغاء (استخدم "حفظ باسم..." لاسم جديد)')
            : ('يوجد إعداد باسم "' + duplicate.name + '" بالفعل.\n\n' +
                'نعم = استبدال الإعداد الموجود\n' +
                'لا = إلغاء (استخدم "حفظ باسم..." لاسم جديد)'))
          : (sceneSaveAsMode
            ? ('A scene named "' + duplicate.name + '" already exists.\n\n' +
                'Yes = Override existing scene\n' +
                'No = Cancel (use Save as… for a new name)')
            : ('A preset named "' + duplicate.name + '" already exists.\n\n' +
                'Yes = Override existing preset\n' +
                'No = Cancel (use Save as… for a new name)'))
      );
      if (okOverride) {
        return { action: 'override', name: duplicate.name || name, overwriteId: duplicate.id };
      }
      return { action: 'cancel', name };
    }

    function doSave() {
      var name = (modal.querySelector('#pm-save-name').value || '').trim();
      var nmEl = modal.querySelector('#pm-save-name');
      if (!name) {
        alert(tr('Name is required.', 'الاسم مطلوب.'));
        if (nmEl) nmEl.focus();
        return;
      }
      if (name.length > 200) {
        alert(tr('Name is too long (max 200 characters).', 'الاسم طويل جدا (حد أقصى 200 حرف).'));
        if (nmEl) nmEl.focus();
        return;
      }
      var sm = window.storyManager;
      var saveAsBtn = document.getElementById('scene-maker-btn-saveas');
      var resetSaveAsLabel = function() {
        if (saveAsBtn) saveAsBtn.textContent = tr('Save as…', 'حفظ باسم...');
      };
      if (!sm) {
        resetSaveAsLabel();
        return;
      }
      const sceneCtx = window.__touchStorySceneEdit;
      const canSaveSceneAs = !!(sceneSaveAsMode && typeof sm.buildStoryPayload === 'function');
      if (saveAsBtn) saveAsBtn.textContent = tr('Saving…', 'جارٍ الحفظ...');
      if (canSaveSceneAs) {
        Promise.resolve().then(async function() {
          const targetStoryId = String(
            (storySelect && storySelect.value) ||
            (sceneCtx && sceneCtx.storyId) ||
            window.__touchActiveBroadcastId ||
            window.__touchActiveStoryId ||
            ''
          ).trim();
          if (!targetStoryId) {
            alert('Choose a story first.');
            return;
          }
          const duplicateScene = await findDuplicateSceneNameInStory(targetStoryId, name, '');
          if (duplicateScene) {
            const dupName = String((duplicateScene && duplicateScene.name) || name || '').trim() || String(name || '');
            alert('A scene named "' + dupName + '" already exists in this story. Choose a different scene name.');
            try {
              const nm = modal.querySelector('#pm-save-name');
              if (nm) {
                nm.focus();
                nm.select();
              }
            } catch (_) {}
            return;
          }
          const payload = await sm.buildStoryPayload(name, '');
          if (!payload) {
            alert(self._formatPresetSaveFailureMessage(sm));
            return;
          }
          let respOk = false;
          let data = {};
          if (window.__touchStoriesUseDatabase && window.touchBroadcastApi && typeof window.touchBroadcastApi.createScene === 'function') {
            const cr = await window.touchBroadcastApi.createScene(targetStoryId, { name: String(name), payload });
            respOk = !!(cr && cr.ok);
            data = (cr && cr.data) || {};
          } else {
            const hdr = { 'Content-Type': 'application/json' };
            try {
              if (typeof window.TOUCH_getClientMaxScenesPerStoryForApi === 'function') {
                hdr['X-Touch-Max-Scenes-Per-Story'] = window.TOUCH_getClientMaxScenesPerStoryForApi();
              }
            } catch (_) {}
            const resp = await fetch('/api/story-bundles/' + encodeURIComponent(targetStoryId) + '/scenes', {
              method: 'POST',
              headers: hdr,
              credentials: 'same-origin',
              body: JSON.stringify({ name: String(name), payload })
            });
            data = await resp.json().catch(() => ({}));
            respOk = resp.ok;
          }
          const created = data && data.scene && typeof data.scene === 'object' ? data.scene : data;
          if (!respOk || !created || !created.id || !created.payload) {
            const detail = (data && data.error) || 'Create failed';
            alert('Scene save failed: ' + detail);
            return;
          }
          // Make sure app-level active story context follows the selected target story.
          try {
            window.__touchActiveStoryId = String(targetStoryId);
            if (window.__touchStoriesUseDatabase && window.touchBroadcastApi && typeof window.touchBroadcastApi.setActiveBroadcast === 'function') {
              const ar = await window.touchBroadcastApi.setActiveBroadcast(String(targetStoryId));
              if (!ar || !ar.ok) throw new Error((ar && ar.data && ar.data.error) || 'Set active story failed');
              window.__touchActiveBroadcastId = String(targetStoryId);
            } else {
              window.__touchActiveBroadcastId = null;
              try { localStorage.setItem('touch_active_story_id', String(targetStoryId)); } catch (_) {}
            }
          } catch (e) {
            console.warn('[Scene] Save-as set active story failed:', e && e.message ? e.message : e);
          }
          modal.remove();
          const merged = Object.assign({}, created.payload, { id: created.id, name: created.name || name });
          window.__touchStorySceneEdit = Object.assign({}, sceneCtx || {}, {
            storyId: String(targetStoryId),
            sceneId: String(created.id),
            sceneName: String(created.name || name)
          });
          try {
            window.__touchDeletedSceneDraft = null;
          } catch (_) {}
          if (typeof sm.applyStory === 'function') {
            await sm.applyStory(String(created.id), { preloadedStory: merged });
          }
          self._withSceneDirtyMuted(() => {
            self._clearSceneDirty();
            if (typeof self._pmClearEditing === 'function') self._pmClearEditing();
            if (typeof self._pmSetEditing === 'function') self._pmSetEditing(String(created.id), String(created.name || name));
            if (typeof self._pmRefresh === 'function') self._pmRefresh();
          });
          if (window.storyBundleManager && typeof window.storyBundleManager.refreshList === 'function') {
            if (typeof window.storyBundleManager.autoAssignNewSceneSlot === 'function') {
              await window.storyBundleManager.autoAssignNewSceneSlot(
                String(targetStoryId),
                String(created.id),
                String(created.name || name)
              );
            }
            await window.storyBundleManager.refreshList();
          }
          try {
            const storySel = document.getElementById('scene-story-select');
            const sceneSel = document.getElementById('scene-scene-select');
            const sid = String(targetStoryId || '');
            const scid = String(created.id || '');
            if (storySel && sid) storySel.value = sid;
            if (sceneSel && sid) {
              let sceneRows = [];
              if (window.__touchStoriesUseDatabase && window.touchBroadcastApi && typeof window.touchBroadcastApi.listScenes === 'function') {
                const lr = await window.touchBroadcastApi.listScenes(sid);
                if (lr.ok && Array.isArray(lr.data)) {
                  sceneRows = lr.data.map((x) => ({ id: String(x.id), name: String(x.name || x.id) }));
                }
              } else {
                const rr = await fetch('/api/story-bundles/' + encodeURIComponent(sid) + '/scenes', {
                  credentials: 'same-origin',
                  cache: 'no-store'
                });
                const jj = await rr.json().catch(() => []);
                if (rr.ok && Array.isArray(jj)) {
                  sceneRows = jj.map((x) => ({
                    id: String(x.id),
                    name: String(x.name || x.id)
                  }));
                }
              }
              if (sceneRows.length) {
                sceneSel.innerHTML = sceneRows
                  .map((s) => '<option value="' + String(s.id) + '">' + String(s.name) + '</option>')
                  .join('');
                sceneSel.value = scid;
              }
            }
          } catch (_) {}
          if (typeof self._showPresetSavedToast === 'function') self._showPresetSavedToast(created.name || name, 'new');
          if (typeof onSaved === 'function') onSaved(created);
        }).catch(function(err) {
          console.error('[Scene] Save as scene failed:', err);
          alert((err && err.message) ? ('Save failed: ' + err.message) : 'Save failed.');
        }).finally(resetSaveAsLabel);
        return;
      }
      resolveSaveConflict(name, null).then(function(conflictRes) {
        if (!conflictRes || conflictRes.action === 'cancel') {
          resetSaveAsLabel();
          modal.querySelector('#pm-save-name').focus();
          modal.querySelector('#pm-save-name').select();
          return null;
        }
        modal.remove();
        if (conflictRes.action === 'override' && conflictRes.overwriteId) {
          return sm.captureState(conflictRes.name || name, conflictRes.overwriteId);
        }
        return sm.captureState(conflictRes.name || name);
      }).then(function(story) {
        if (story === null) return;
        if (typeof self._pmUpdateSaveButtonLabel === 'function') self._pmUpdateSaveButtonLabel();
        if (story) {
          // Keep dirty-state muted during save housekeeping; clearDraft triggers onDraftChange.
          self._withSceneDirtyMuted(() => {
            self._clearSceneDirty();
            if (typeof self._pmClearEditing === 'function') self._pmClearEditing();
            if (typeof self._pmRefresh === 'function') self._pmRefresh();
            if (window.countryHighlight && window.countryHighlight._populateStories) window.countryHighlight._populateStories();
            sm.clearDraft();
          });
          // Final clear in case any async UI refresh touched dirty state.
          self._clearSceneDirty();
          // Load the new preset as active so closing the Scene panel re-applies it instead of resetting to Home.
          var doneUi = function() {
            if (typeof self._pmRenderDraftMarkers === 'function') self._pmRenderDraftMarkers();
            if (typeof self._showPresetSavedToast === 'function') self._showPresetSavedToast(story.name || name, 'new');
            if (typeof onSaved === 'function') onSaved(story);
          };
          if (story.id && typeof sm.applyStory === 'function') {
            sm.applyStory(story.id).then(function() {
              if (typeof self._isStoryBasemapLockEnabled === 'function' && self._isStoryBasemapLockEnabled()) {
                if (typeof self._applyBasemapStyleFromStorage === 'function') self._applyBasemapStyleFromStorage();
              }
              if (typeof self._pmSetEditing === 'function') self._pmSetEditing(story.id, story.name || name);
              if (typeof self._refreshSlotIndicators === 'function') self._refreshSlotIndicators(null);
              doneUi();
            }).catch(function(e) {
              console.warn('[Scene] applyStory after Save as…:', e);
              doneUi();
            });
          } else {
            doneUi();
          }
        } else {
          alert(self._formatPresetSaveFailureMessage(sm));
        }
      }).catch(function(err) {
        if (typeof self._pmUpdateSaveButtonLabel === 'function') self._pmUpdateSaveButtonLabel();
        console.error('[Scene] Save failed:', err);
        var msg = (err && err.message) ? err.message : 'Unknown error';
        if (msg.indexOf('Failed to fetch') !== -1 || msg.indexOf('NetworkError') !== -1) {
          msg = 'Cannot reach server. Run the app with the Node server (npm start or node server.js) so save works.';
        } else if (msg.indexOf('HTTP') !== -1) {
          msg = 'Server error: ' + msg;
        }
        alert('Save failed. ' + msg);
      }).finally(resetSaveAsLabel);
    }

    const dismissModal = function (cancelled) {
      modal.remove();
      if (cancelled && typeof onCancel === 'function') onCancel();
    };
    modal.querySelector('#pm-save-modal-cancel').addEventListener('click', function() { dismissModal(true); });
    modal.querySelector('#pm-save-modal-ok').addEventListener('click', doSave);
    modal.querySelector('#pm-save-name').addEventListener('keydown', function(e) {
      if (e.key === 'Enter') doSave();
      if (e.key === 'Escape') dismissModal(true);
    });
    setTimeout(function() {
      document.addEventListener('mousedown', function outside(e) {
        if (!modal.parentNode) return;
        if (!modal.contains(e.target)) { dismissModal(true); document.removeEventListener('mousedown', outside); }
      });
    }, 100);
  }

  _showUnsavedSceneModal(opts) {
    const canSaveOverwrite = !!(opts && opts.canSaveOverwrite);
    const sm = window.storyManager;
    const sceneCtx = window.__touchStorySceneEdit;
    const allowSceneSave = !!(
      sceneCtx &&
      sceneCtx.storyId &&
      sceneCtx.sceneId &&
      window.storyBundleManager &&
      typeof window.storyBundleManager.saveCurrentEditedSceneFromMap === 'function'
    );
    const allowPresetSaves = allowSceneSave || (sm && typeof sm.canWritePresets === 'function' ? sm.canWritePresets() : true);
    return new Promise((resolve) => {
      const oldOverlay = document.getElementById('scene-unsaved-overlay');
      const oldModal = document.getElementById('scene-unsaved-modal');
      if (oldOverlay) oldOverlay.remove();
      if (oldModal) oldModal.remove();

      const overlay = document.createElement('div');
      overlay.id = 'scene-unsaved-overlay';
      overlay.className = 'sm-save-overlay';
      document.body.appendChild(overlay);

      const modal = document.createElement('div');
      modal.id = 'scene-unsaved-modal';
      modal.className = 'sm-save-modal sm-save-modal--unsaved';
      const saveRow = allowPresetSaves
        ? (allowSceneSave
          ? '<button type="button" id="scene-unsaved-save" class="sm-save-btn sm-save-btn--ok">' + this._t('save') + '</button>'
          : (canSaveOverwrite
            ? '<button type="button" id="scene-unsaved-save" class="sm-save-btn sm-save-btn--ok">' + this._t('save') + '</button>' +
              '<button type="button" id="scene-unsaved-saveas" class="sm-save-btn sm-save-btn--secondary">' + this._t('saveAs') + '</button>'
            : '<button type="button" id="scene-unsaved-saveas-only" class="sm-save-btn sm-save-btn--ok">' + this._t('saveAsPreset') + '</button>'))
        : '';
      const modalTitle = allowSceneSave ? this._t('saveSceneQuestion') : (allowPresetSaves ? this._t('savePresetQuestion') : this._t('signInToSavePresets'));
      const modalDesc = allowPresetSaves
        ? (allowSceneSave ? this._t('unsavedSceneChangesPrompt') : this._t('unsavedChangesPrompt'))
        : this._t('previewChangesAccount');
      modal.innerHTML =
        '<div class="sm-save-title">' + modalTitle + '</div>' +
        '<div class="sm-save-desc">' + modalDesc + '</div>' +
        '<div class="sm-save-btns sm-save-btns--wrap">' +
          '<button type="button" id="scene-unsaved-cancel" class="sm-save-btn sm-save-btn--cancel">' + this._t('cancel') + '</button>' +
          '<button type="button" id="scene-unsaved-discard" class="sm-save-btn sm-save-btn--cancel">' + this._t('dontSave') + '</button>' +
          saveRow +
        '</div>';
      document.body.appendChild(modal);

      modal.style.top = Math.max(40, (window.innerHeight - 200) / 2) + 'px';
      modal.style.left = Math.max(16, (window.innerWidth - Math.min(380, window.innerWidth - 32)) / 2) + 'px';
      modal.style.width = Math.min(380, window.innerWidth - 32) + 'px';

      const done = (action) => {
        overlay.remove();
        modal.remove();
        resolve(action);
      };
      modal.querySelector('#scene-unsaved-cancel').addEventListener('click', () => done('cancel'));
      modal.querySelector('#scene-unsaved-discard').addEventListener('click', () => done('discard'));
      if (allowSceneSave) {
        modal.querySelector('#scene-unsaved-save').addEventListener('click', () => done('save'));
      } else if (allowPresetSaves && canSaveOverwrite) {
        modal.querySelector('#scene-unsaved-save').addEventListener('click', () => done('save'));
        modal.querySelector('#scene-unsaved-saveas').addEventListener('click', () => done('saveas'));
      } else if (allowPresetSaves) {
        modal.querySelector('#scene-unsaved-saveas-only').addEventListener('click', () => done('saveas'));
      }
      overlay.addEventListener('click', () => done('cancel'));
    });
  }

  /**
   * If the map has unsaved scene edits, prompt Save / Don't save / Cancel (same as closing Scene panel).
   * @returns {Promise<boolean>} true = caller may proceed; false = user cancelled
   */
  /**
   * Before creating a new story from Story Manager: same save/discard flow as leaving the Scene panel.
   * Refreshes the save bar first so the dirty flag matches what Scene Maker shows.
   * (False positives from pan/zoom alone are handled in syncStorySceneSelectors + muted clear, not here.)
   */
  async _promptUnsavedBeforeStoryBundleCreate() {
    if (typeof this._updateSceneMakerSaveBar === 'function') this._updateSceneMakerSaveBar();
    return this._promptUnsavedSceneBeforeLeave();
  }

  async _promptUnsavedSceneBeforeLeave() {
    if (!this._isSceneUnsavedDirty()) return true;
    if (!this._hasAnyStoriesInLibrary()) return true;
    const saveTarget = typeof this._resolvePresetSaveTarget === 'function' ? this._resolvePresetSaveTarget() : null;
    const sceneCtx = window.__touchStorySceneEdit;
    const storySel = document.getElementById('scene-story-select');
    const sceneSel = document.getElementById('scene-scene-select');
    const sm = window.storyManager;
    const onMapSceneId = sm && typeof sm.getActiveId === 'function' ? String(sm.getActiveId() || '').trim() : '';
    const hasActiveStoryAndSceneOnMap = !!(
      onMapSceneId &&
      (window.__touchActiveBroadcastId || window.__touchActiveStoryId)
    );
    const hasSelectorSceneTarget = !!(
      storySel &&
      sceneSel &&
      String(storySel.value || '').trim() &&
      String(sceneSel.value || '').trim()
    );
    const canSaveSceneDirect = !!(
      window.storyBundleManager &&
      typeof window.storyBundleManager.saveCurrentEditedSceneFromMap === 'function' &&
      (
        (sceneCtx && sceneCtx.storyId && sceneCtx.sceneId) ||
        hasSelectorSceneTarget ||
        hasActiveStoryAndSceneOnMap
      )
    );
    const canSaveOverwrite = !!saveTarget || canSaveSceneDirect;
    const action = await this._showUnsavedSceneModal({ canSaveOverwrite });
    if (action === 'cancel') return false;
    if (action === 'discard') {
      this._clearSceneDirty();
      return true;
    }
    if (action === 'save' && canSaveSceneDirect) {
      const saved = await window.storyBundleManager.saveCurrentEditedSceneFromMap();
      if (saved && saved.ok) {
        this._clearSceneDirty();
        if (typeof this._showPresetSavedToast === 'function') {
          this._showPresetSavedToast(this._resolveActiveSceneLabel('Scene'), 'updated');
        }
        return true;
      }
      window.alert('Save failed: ' + ((saved && saved.error) || 'Could not save scene'));
      return false;
    }
    if (action === 'save' && saveTarget) {
      if (!sm) return false;
      const activeNow = sm.getActiveId && sm.getActiveId();
      const overwriteId = (activeNow != null && String(activeNow).trim() !== '')
        ? String(activeNow).trim()
        : String(saveTarget.id || '').trim();
      if (!overwriteId) {
        window.alert(this._t('noActivePresetOnMap'));
        return false;
      }
      const story = await sm.captureState(saveTarget.name, overwriteId);
      if (story) {
        this._clearSceneDirty();
        if (typeof this._showPresetSavedToast === 'function') {
          this._showPresetSavedToast(story.name || saveTarget.name, 'updated');
        }
        return true;
      }
      window.alert(this._formatPresetSaveFailureMessage(sm));
      return false;
    }
    if (action === 'saveas') {
      return await new Promise((resolve) => {
        this._pmShowSaveModal(
          null,
          () => {
            this._clearSceneDirty();
            resolve(true);
          },
          () => resolve(false)
        );
      });
    }
    return true;
  }

  _formatPresetSaveFailureMessage(sm) {
    const detail = sm && typeof sm.getLastSaveError === 'function' ? sm.getLastSaveError() : null;
    const d = detail && String(detail).trim();
    const sceneCtx = window.__touchStorySceneEdit;
    if (sceneCtx && sceneCtx.storyId && sceneCtx.sceneId) {
      if (d) return this._t('sceneSaveFailedWithDetail', { detail: d });
      return this._t('sceneSaveFailedSimple');
    }
    const hint = this._t('saveFailedHint');
    if (d) return this._t('saveFailedWithDetail', { detail: d, hint });
    return this._t('saveFailedSimple', { hint });
  }

  /** In-panel confirmation (always visible; toast can sit under some fullscreen/toolbar layers). */
  _flashSceneMakerSaveFeedback(message, variant = 'ok') {
    const el = document.getElementById('scene-maker-save-feedback');
    if (!el) return;
    el.textContent = message || '';
    el.classList.toggle('scene-maker-save-feedback--warn', variant === 'warn');
    if (this._sceneMakerSaveFeedbackTimer) clearTimeout(this._sceneMakerSaveFeedbackTimer);
    if (!message) return;
    this._sceneMakerSaveFeedbackTimer = setTimeout(() => {
      el.textContent = '';
      el.classList.remove('scene-maker-save-feedback--warn');
    }, 6000);
  }

  _showPresetSavedToast(displayName, variant = 'updated') {
    const name = (displayName && String(displayName).trim()) || 'Preset';
    const sceneCtx = window.__touchStorySceneEdit;
    const sceneMode = !!(sceneCtx && sceneCtx.storyId && sceneCtx.sceneId);
    const okLine = sceneMode
      ? (variant === 'new'
        ? this._t('sceneSaveSuccessNew', { name })
        : this._t('sceneSaveSuccessUpdated', { name }))
      : (variant === 'new'
        ? this._t('saveSuccessNew', { name })
        : this._t('saveSuccessUpdated', { name }));
    if (typeof this._flashSceneMakerSaveFeedback === 'function') {
      this._flashSceneMakerSaveFeedback(okLine, 'ok');
    }
    const existing = document.getElementById('touch-preset-saved-toast');
    if (existing) existing.remove();
    const el = document.createElement('div');
    el.id = 'touch-preset-saved-toast';
    el.className = 'touch-preset-saved-toast' + (variant === 'new' ? ' touch-preset-saved-toast--new' : '');
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.textContent = okLine;
    el.style.zIndex = '2147483000';
    document.body.appendChild(el);
    requestAnimationFrame(() => { el.classList.add('touch-preset-saved-toast--show'); });
    if (this._presetSavedToastTimer) clearTimeout(this._presetSavedToastTimer);
    this._presetSavedToastTimer = setTimeout(() => {
      el.classList.remove('touch-preset-saved-toast--show');
      setTimeout(() => { el.remove(); }, 300);
    }, 3800);
  }

  _pmShowResetPrompt(sceneName) {
    const existing = document.getElementById('pm-reset-prompt');
    if (existing) existing.remove();

    const prompt = document.createElement('div');
    prompt.id = 'pm-reset-prompt';
    prompt.className = 'pm-reset-prompt';
    prompt.innerHTML =
      '<div class="pm-reset-msg">✓ <strong>' + (sceneName || 'Scene') + '</strong> saved.</div>' +
      '<div class="pm-reset-msg pm-reset-sub">Reset to base map now? (So the next preset does not carry over fills, labels, or markers.)</div>' +
      '<div class="pm-reset-btns">' +
        '<button id="pm-reset-yes" class="pm-reset-btn pm-reset-btn--yes">Reset to base map</button>' +
        '<button id="pm-reset-no"  class="pm-reset-btn pm-reset-btn--no">Keep current view</button>' +
      '</div>';

    // Position in bottom-right of map
    const mapEl = document.getElementById('map');
    if (mapEl) {
      const r = mapEl.getBoundingClientRect();
      prompt.style.bottom = (window.innerHeight - r.bottom + 12) + 'px';
      prompt.style.right  = (window.innerWidth  - r.right  + 12) + 'px';
    }
    document.body.appendChild(prompt);

    const close = () => prompt.remove();
    prompt.querySelector('#pm-reset-yes').addEventListener('click', () => {
      close();
      this._resetToBaseMap();
    });
    prompt.querySelector('#pm-reset-no').addEventListener('click', close);
    setTimeout(close, 15000);   // auto-dismiss after 15s
  }

  /**
   * Remove preset/scene content only: highlights, applied story, drafts, POI overlays.
   * Does not change basemap type, greyscale, border toggles, or map label layers (countries/cities/seas)
   * — so BASEMAP + Labels / LAYERS choices stay as-is when opening the Scene panel or canceling edit.
   */
  _clearPresetStoryContentOnly() {
    if (window.countryHighlight?.clearAll) window.countryHighlight.clearAll();
    if (window.countryHighlight?.setActive) window.countryHighlight.setActive(false);
    if (window.storyManager?.clearStory) window.storyManager.clearStory();
    if (window.storyManager?.clearDraft) window.storyManager.clearDraft();
    if (typeof this._clearPoiOverlays === 'function') this._clearPoiOverlays();
    this._pmRenderDraftMarkers();
    this._refreshSlotIndicators(null);
  }

  /** ON AIR: small world overview with orange rectangle = main map bounds (broadcast context). */
  _initOnAirMinimap() {
    try {
      const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
      if (cfg && cfg.onAirMinimapEnabled === false) return;
      const qOnly = cfg && cfg.qatarOnlyMap;
      if (qOnly && qOnly.enabled && qOnly.hideOnAirMinimap !== false) return;
      const map = this.mapCore && this.mapCore.getMap && this.mapCore.getMap();
      if (!map || typeof window.OnAirMinimap !== 'function') return;
      if (this._onAirMinimap) return;
      this._onAirMinimap = new window.OnAirMinimap(map, {
        tileUrl: cfg && cfg.onAirMinimapTileUrl,
      });
      this._onAirMinimap.init();
      this._onAirMinimap.setVisible(this._broadcastMode !== 'offline');
    } catch (e) {
      console.warn('[App] On-air minimap:', e);
    }
  }

  /**
   * When TOUCH_CONFIG.map.startupFlyToHomePreset is true: after cold load, apply the first scene of the
   * active story and sync the matching quick-slot toolbar highlight. When false (default): skip — map stays
   * as after _resetToBaseMap() until the user taps a scene slot.
   */
  /**
   * Same idea as the Home toolbar button: apply saved Home preset, or reset to fresh base map + default framing.
   * Used when closing the Scene panel while no preset is active (new/draft scene — discard map content visually).
   */
  async _applyHomeOrFreshView() {
    const sm = window.storyManager;
    if (!sm) return;
    this._sceneLoadSource = 'fresh';
    this._resetToBaseMap();
    const map = this.mapCore && this.mapCore.getMap();
    if (map) {
      const v =
        typeof window.TOUCH_getStartupMapView === 'function'
          ? window.TOUCH_getStartupMapView()
          : { lat: 25.3, lng: 51.02, zoom: 9.25 };
      map.flyTo([v.lat, v.lng], v.zoom, { animate: true, duration: 1.5 });
    }
    if (typeof this._refreshSlotIndicators === 'function') this._refreshSlotIndicators(null);
  }

  async _goToHomePresetOnStartup() {
    const mapCfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
    const cfgStartupOff = mapCfg && mapCfg.startupFlyToHomePreset === false;
    let presentFromHome = false;
    try {
      presentFromHome =
        sessionStorage.getItem('touch_present_from_home') === '1' ||
        (document.body && document.body.classList.contains('touch-presentation-from-home'));
    } catch (_) {}
    const forceFirstScene =
      !!this._touchStartupForceFirstScene ||
      presentFromHome ||
      (mapCfg && mapCfg.startupFlyToHomePreset === true);
    if (cfgStartupOff && !forceFirstScene) return;
    const sm = window.storyManager;
    if (!sm || typeof sm.applyStory !== 'function') return;
    const activeStoryId = String(window.__touchActiveBroadcastId || window.__touchActiveStoryId || '').trim();
    if (!activeStoryId) return;
    let rows = [];
    try {
      if (window.__touchStoriesUseDatabase && window.touchBroadcastApi) {
        const lr = await window.touchBroadcastApi.listScenes(activeStoryId);
        rows = lr && lr.ok && Array.isArray(lr.data) ? lr.data : [];
      } else {
        const resp = await fetch('/api/story-bundles/' + encodeURIComponent(activeStoryId) + '/scenes', {
          credentials: 'same-origin',
          cache: 'no-store'
        });
        const data = await resp.json().catch(() => []);
        rows = resp.ok && Array.isArray(data) ? data : [];
      }
    } catch (_) {}
    const first = rows[0];
    if (!first || !first.id) return;
    const keepCurrentBasemap = (typeof this._isStoryBasemapLockEnabled === 'function')
      ? this._isStoryBasemapLockEnabled()
      : true;
    try {
      await this._withSceneDirtyMuted(() => sm.applyStory(String(first.id), { keepCurrentBasemap }));
      this._sceneLoadSource = 'library';
      if (keepCurrentBasemap && typeof this._applyBasemapStyleFromStorage === 'function') {
        try { this._applyBasemapStyleFromStorage(); } catch (_) {}
        setTimeout(() => { try { this._applyBasemapStyleFromStorage(); } catch (_) {} }, 80);
      }
      if (typeof sm.loadSlots === 'function') await sm.loadSlots();
      const slots = typeof sm.getSlots === 'function' ? sm.getSlots() : [];
      const hit = Array.isArray(slots)
        ? slots.find((s) => s && String(s.storyId || '') === String(first.id))
        : null;
      const slotN = hit && hit.slot ? Number(hit.slot) : null;
      // Highlight the quick slot that matches this scene (or infer from getActiveId).
      if (typeof this._refreshSlotIndicators === 'function') {
        this._refreshSlotIndicators(slotN != null && Number.isFinite(slotN) ? slotN : undefined);
      }
      const slotBtn = slotN
        ? document.querySelector('#location-slot-buttons .location-btn[data-slot="' + String(slotN) + '"]')
        : null;
      if (this.buttonManager && slotBtn) {
        this.buttonManager.handleMediaOverlay(slotBtn, 'location');
        this.buttonManager.setActiveButton('location', slotBtn);
      }
    } catch (e) {
      console.warn('[App] startup first scene:', e);
    } finally {
      try {
        this._touchStartupForceFirstScene = false;
      } catch (_) {}
    }
  }

  _resetToBaseMap() {
    const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
    const base = this._getPersistedDefaultBasemapType();
    if (window.countryHighlight?.switchBasemap) window.countryHighlight.switchBasemap(base, undefined, { skipViewTransition: true });

    // Grayscale: use persisted BASEMAP state (localStorage or consolidated settings)
    let grayOn = false;
    let grayAmount = 82;
    try {
      const raw = localStorage.getItem('touch_basemap_settings');
      if (raw) {
        const b = JSON.parse(raw);
        if (b && b.basemap) {
          grayOn = !!b.basemap.grayscale;
          if (b.basemap.grayscaleAmount != null) grayAmount = Math.max(0, Math.min(100, Number(b.basemap.grayscaleAmount) || 82));
        }
      }
      if (grayAmount === 82) {
        const amt = localStorage.getItem('touch_news_grayscale_amount');
        if (amt != null) grayAmount = Math.max(0, Math.min(100, parseInt(amt, 10) || 82));
      }
      if (!grayOn) grayOn = localStorage.getItem('touch_news_grayscale') === 'true';
    } catch (_) {}

    // Greyscale applies only on SATELLITE; CUSTOM ignores it
    const satelliteActive = base === 'satellite';
    const greyOnMap = satelliteActive && grayOn;

    // Base style defaults from config (tint disabled)
    if (cfg) {
      cfg.newsStyle = greyOnMap;
      cfg.newsStyleWaterOpacity = 0;
      cfg.newsStyleLandOpacity = 0;
    }
    const mapEl = document.getElementById('map');
    if (mapEl) {
      if (greyOnMap) mapEl.classList.add('map-style-news'); else mapEl.classList.remove('map-style-news');
    }
    const grayCb = document.getElementById('news-grayscale-cb');
    if (grayCb) grayCb.checked = grayOn;
    const baseForSync = satelliteActive ? 'satellite' : 'basemap';
    if (typeof this._syncSceneGreyscaleAvailability === 'function') {
      this._syncSceneGreyscaleAvailability(baseForSync);
    }
    this._updateMapStyleNavLockState();
    try { localStorage.setItem('touch_news_grayscale', grayOn ? 'true' : 'false'); } catch (_) {}
    const grayAmountInp = document.getElementById('news-grayscale-amount');
    const grayAmountVal = document.getElementById('news-grayscale-amount-val');
    if (grayAmountInp) grayAmountInp.value = String(grayAmount);
    if (grayAmountVal) grayAmountVal.textContent = grayAmount + '%';
    if (grayAmountInp && typeof this._refreshScenePanelRangeFill === 'function') {
      this._refreshScenePanelRangeFill(grayAmountInp);
    }
    if (mapEl) mapEl.style.setProperty('--news-grayscale-amount', String((grayAmount / 100).toFixed(2)));
    try { localStorage.setItem('touch_news_grayscale_amount', String(grayAmount)); } catch (_) {}
    const mc = window.mapCore || window.app?.mapCore;
    if (mc && mc.setNewsStyle) mc.setNewsStyle(greyOnMap);

    if (mc && mc.setNewsStyleWaterStyle) mc.setNewsStyleWaterStyle('#0a1628', 0);
    if (mc && mc.setLandTintStyle) mc.setLandTintStyle('#000000', 0);

    const mapCfg = window.TOUCH_CONFIG?.map || {};
    const showBordersDefault = !!(mapCfg.enableLandBorders === true || mapCfg.showBorders === true);
    if (mc && mc.toggleLandBorders) mc.toggleLandBorders(showBordersDefault);
    if (mc && mc.toggleCoastlines) mc.toggleCoastlines(false);
    const lcpBordersCb = document.getElementById('lcp-show-borders');
    if (lcpBordersCb) lcpBordersCb.checked = showBordersDefault;
    try {
      localStorage.setItem('touch_show_borders', showBordersDefault ? 'true' : 'false');
    } catch (_) {}
    if (typeof this._syncNewsTilePaneGrayscaleFilter === 'function') this._syncNewsTilePaneGrayscaleFilter();

    // Clear fills
    if (window.countryHighlight?.clearAll) window.countryHighlight.clearAll();
    if (window.countryHighlight?.setActive) window.countryHighlight.setActive(false);
    // Clear story markers
    if (window.storyManager?.clearStory) window.storyManager.clearStory();
    // Clear draft markers
    if (window.storyManager?.clearDraft) window.storyManager.clearDraft();
    // Clear labels
    if (mc) {
      mc.setShowCountryLabels && mc.setShowCountryLabels(false);
      mc.setShowSeaLabels     && mc.setShowSeaLabels(false);
      mc.setShowCapitals      && mc.setShowCapitals(false);
      mc.toggleOtherCities    && mc.toggleOtherCities(false);
      mc.setVisibleCountryNames  && mc.setVisibleCountryNames(null);
      mc.setVisibleCityNames     && mc.setVisibleCityNames(null);
      mc.setVisibleCountryRegions && mc.setVisibleCountryRegions(null);
    }
    if (typeof this._clearPoiOverlays === 'function') this._clearPoiOverlays();
    if (this._setCountryPicks) this._setCountryPicks([]);
    if (this._setCityPicks)    this._setCityPicks([]);
    // Reset label checkboxes in the label panel
    ['lcp-show-country','lcp-show-capitals','lcp-show-cities'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.checked = false;
    });
    this._pmRenderDraftMarkers();
    this._refreshSlotIndicators(null);
    // Re-apply saved BASEMAP settings (labels, borders, etc.) so they persist after refresh
    if (typeof this._applyBasemapStyleFromStorage === 'function') {
      this._applyBasemapStyleFromStorage();
    }
  }

  initializePoiBtn() {
    const btn = document.getElementById('poi-btn');
    if (!btn) return;

    const PALETTE = ['#E53935','#1565C0','#2E7D32','#E65100','#6A1B9A','#01579B','#558B2F','#AD1457'];

    // SVG icon paths (Material Design 24x24 viewbox) keyed by POI type name.
    const TYPE_ICONS = {
      airport:    '<path d="M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z"/>',
      hospital:   '<path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-2 10h-4v4h-2v-4H7v-2h4V7h2v4h4v2z"/>',
      base:       '<path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4z"/>',
      military:   '<path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4z"/>',
      port:       '<path d="M12 2a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm8 16H4v-1l8-4 8 4v1zm-8-6l-7 3.5v.5h14v-.5L12 12zm1-5V5h-2v2H9v2h2v1h2V9h2V7h-2z"/>',
      checkpoint: '<path d="M11.5 1L2 6v2h19V6l-9.5-5zm6 8h-2v5h2v-5zm-6 0h-2v5h2v-5zm-6 0h-2v5h2v-5zM2 19v2h19v-2H2zm19-2H2v-1.5h19V17z"/>',
      crossing:   '<path d="M11.5 1L2 6v2h19V6l-9.5-5zm6 8h-2v5h2v-5zm-6 0h-2v5h2v-5zm-6 0h-2v5h2v-5zM2 19v2h19v-2H2zm19-2H2v-1.5h19V17z"/>',
      fire:       '<path d="M13.5.67s.74 2.65.74 4.8c0 2.06-1.35 3.73-3.41 3.73-2.07 0-3.63-1.67-3.63-3.73l.03-.36C5.21 7.51 4 10.62 4 14c0 4.42 3.58 8 8 8s8-3.58 8-8C20 8.61 17.41 3.8 13.5.67zM11.71 19c-1.78 0-3.22-1.4-3.22-3.14 0-1.62 1.05-2.76 2.81-3.12 1.77-.36 3.6-1.21 4.62-2.58.39 1.29.59 2.65.59 4.04 0 2.65-2.15 4.8-4.8 4.8z"/>',
      target:     '<path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm0-12.5c-2.49 0-4.5 2.01-4.5 4.5s2.01 4.5 4.5 4.5 4.5-2.01 4.5-4.5-2.01-4.5-4.5-4.5zm0 5.5c-.55 0-1-.45-1-1s.45-1 1-1 1 .45 1 1-.45 1-1 1z"/>',
      location:   '<path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z"/>',
      building:   '<path d="M17 11V3H7v4H3v14h8v-4h2v4h8V11h-4zM7 19H5v-2h2v2zm0-4H5v-2h2v2zm0-4H5v-2h2v2zm4 4H9v-2h2v2zm0-4H9v-2h2v2zm0-4H9V5h2v2zm4 8h-2v-2h2v2zm0-4h-2v-2h2v2zm0-4h-2V5h2v2zm4 8h-2v-2h2v2zm0-4h-2v-2h2v2z"/>',
      refugee:    '<path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/>',
      camp:       '<path d="M12 3L2 12h3v8h6v-5h2v5h6v-8h3L12 3z"/>',
      explosion:  '<path d="M7 2v11h3v9l7-12h-4l4-8z"/>',
    };

    // Custom icon index: name (lowercase stem) → full URL from assets/pois/icons/
    // Populated by _loadPoiIconIndex() before markers are built.
    let _customIconIndex = {};  // e.g. { hospital: '/assets/pois/icons/hospital.svg' }

    // Fetch the list of files in assets/pois/icons/ from the server once.
    const _loadPoiIconIndex = () =>
      fetch('/api/poi-icons')
        .then(r => r.json())
        .then(list => {
          _customIconIndex = {};
          list.forEach(({ name, url }) => { _customIconIndex[name.toLowerCase()] = url; });
        })
        .catch(() => {});  // non-fatal — fall back to built-in SVGs

    // Build the HTML for a POI marker dot.
    // Resolution order:
    //  1. loc.icon is a full URL (http/https or absolute /) → use as <img>
    //  2. loc.icon name matches a file in assets/pois/icons/  → use as <img>
    //  3. loc.type  name matches a file in assets/pois/icons/ → use as <img>
    //  4. loc.icon name matches a built-in TYPE_ICONS SVG     → inline SVG
    //  5. loc.type  name matches a built-in TYPE_ICONS SVG    → inline SVG
    //  6. loc.icon is an emoji (short, no match above)        → emoji badge
    //  7. Fallback: plain colored circle
    const _buildPoiDot = (loc, storyColor) => {
      const dotColor  = loc.color || storyColor;
      const iconName  = (loc.icon  || '').toLowerCase();
      const typeName  = (loc.type  || '').toLowerCase();

      // 1. Absolute / external URL
      if (loc.icon && (loc.icon.startsWith('http') || loc.icon.startsWith('/'))) {
        return _imgDot(loc.icon, dotColor);
      }
      // 2. Custom file matching icon name
      if (iconName && _customIconIndex[iconName]) {
        return _imgDot(_customIconIndex[iconName], dotColor);
      }
      // 3. Custom file matching type name
      if (typeName && _customIconIndex[typeName]) {
        return _imgDot(_customIconIndex[typeName], dotColor);
      }
      // 4 & 5. Built-in SVG
      const svgPath = TYPE_ICONS[iconName] || TYPE_ICONS[typeName] || null;
      if (svgPath) {
        return '<div class="poi-dot" style="background:' + dotColor + '">' +
          '<svg viewBox="0 0 24 24" width="11" height="11" fill="#fff">' +
          svgPath + '</svg></div>';
      }
      // 6. Emoji badge (≤2 grapheme clusters, not a type key)
      if (loc.icon && [...loc.icon].length <= 2) {
        return '<div class="poi-dot poi-dot--emoji" style="border-color:' + dotColor + '">' +
          loc.icon + '</div>';
      }
      // 7. Default: plain circle
      return '<div class="poi-dot poi-dot--plain" style="background:' + dotColor + '"></div>';
    };

    const _imgDot = (src, dotColor) =>
      '<div class="poi-dot poi-dot--img" style="border-color:' + dotColor + '">' +
      '<img src="' + src + '" width="16" height="16" style="object-fit:contain">' +
      '</div>';

    // Map of filename → Leaflet layerGroup so checkboxes can show/hide
    const _poiGroups = {};
    this._clearPoiOverlays = () => {
      const map = this.mapCore && this.mapCore.getMap ? this.mapCore.getMap() : null;
      if (!map) return;
      Object.values(_poiGroups).forEach(grp => {
        try { map.removeLayer(grp); } catch (_) {}
      });
      const storiesEl = document.getElementById('poi-stories');
      if (storiesEl) {
        storiesEl.querySelectorAll('input[type="checkbox"]').forEach(cb => { cb.checked = false; });
      }
    };

    const _addMarkersForStory = (filename, locations, color, map, addToMap = false) => {
      if (_poiGroups[filename]) return; // already added
      const group = addToMap ? L.layerGroup().addTo(map) : L.layerGroup();
      _poiGroups[filename] = group;
      locations.forEach(loc => {
        if (typeof loc.lat !== 'number' || typeof loc.lng !== 'number') return;
        const dotHtml = _buildPoiDot(loc, color);
        const icon = L.divIcon({
          className:  'poi-marker-icon',
          html:        dotHtml,
          iconSize:   [20, 20],
          iconAnchor: [10, 10]
        });
        const marker = L.marker([loc.lat, loc.lng], { icon });
        const typeLabel = loc.type ? loc.type.charAt(0).toUpperCase() + loc.type.slice(1) : '';
        const popupHtml = '<strong>' + (loc.name || '') + '</strong>' +
          (typeLabel       ? '<br><em style="opacity:0.7">' + typeLabel + '</em>' : '') +
          (loc.description ? '<br>' + loc.description                              : '');
        marker.bindPopup(popupHtml, { maxWidth: 220, className: 'poi-popup' });
        group.addLayer(marker);
      });
    };

    const loadPanelData = () => {
      const storiesEl = document.getElementById('poi-stories');
      const typesEl   = document.getElementById('poi-types');
      if (!storiesEl) return;

      // Skip if already populated
      if (!storiesEl.querySelector('.poi-loading')) return;

      const map = this.mapCore && this.mapCore.getMap();

      _loadPoiIconIndex().then(() => {
        return fetch('/api/pois')
          .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
          .then(list => {
            if (!list || list.length === 0) {
              storiesEl.innerHTML = '<div class="poi-loading">No POI files in assets/pois/</div>';
              return;
            }

            // Fetch all story files in parallel
            return Promise.all(list.map((item, i) =>
              fetch('/api/pois/' + item.filename)
                .then(r => r.json())
                .then(data => ({ item, data, color: PALETTE[i % PALETTE.length] }))
                .catch(() => null)
            ));
          })
          .then(results => {
            if (!results) return;
            storiesEl.innerHTML = '';
            results.filter(Boolean).forEach(({ item, data, color }) => {
              // Pre-build the layer group (not on map yet — user must tick the checkbox)
              if (map && Array.isArray(data.locations)) {
                _addMarkersForStory(item.filename, data.locations, color, map, false);
              }
              // Render panel row — unchecked by default
              const row = document.createElement('label');
              row.className = 'poi-story-row';
              const cb = document.createElement('input');
              cb.type    = 'checkbox';
              cb.checked = false;
              cb.addEventListener('change', () => {
                const grp = _poiGroups[item.filename];
                if (!grp || !map) return;
                if (cb.checked) { map.addLayer(grp); } else { map.removeLayer(grp); }
              });
              row.appendChild(cb);
              row.insertAdjacentHTML('beforeend',
                '<span class="poi-story-dot" style="background:' + color + '"></span>' +
                '<span class="poi-story-name">' + (item.story || item.filename) + '</span>' +
                '<span class="poi-count">' + (item.count || 0) + '</span>');
              storiesEl.appendChild(row);
            });
            if (typesEl) typesEl.innerHTML = '';
          })
          .catch(e => {
            storiesEl.innerHTML = '<div class="poi-loading">Error: ' + e.message + '</div>';
          });
      });
    };

    const toggle = () => {
      const p = document.getElementById('poi-panel');
      if (!p) return;
      const isOpen = p.classList.toggle('poi-panel--open');
      btn.classList.toggle('poi-active', isOpen);
      if (isOpen) {
        this.updatePoiPanelPosition();
        loadPanelData();
        const lcPanel = document.getElementById('label-colors-panel');
        const lcBtn   = document.getElementById('label-colors-btn');
        lcPanel && lcPanel.classList.remove('lcp-open');
        lcBtn   && lcBtn.classList.remove('lcp-active');
        const msPanel = document.getElementById('ch-panel');
        const msBtn   = document.getElementById('map-style-btn');
        msPanel && msPanel.classList.remove('ch-panel--open');
        msBtn   && msBtn.classList.remove('ms-active');
      }
    };

    // Touch: fire on touchend so it works on tablets/touchscreens
    let _poiTouchMoved = false;
    btn.addEventListener('touchstart', () => { _poiTouchMoved = false; }, { passive: true });
    btn.addEventListener('touchmove',  () => { _poiTouchMoved = true;  }, { passive: true });
    btn.addEventListener('touchend', (e) => {
      if (_poiTouchMoved) return;
      e.preventDefault();
      toggle();
    });

    // Mouse / desktop click
    btn.addEventListener('click', toggle);

    // Wire up close + reload buttons on the static panel
    const p = document.getElementById('poi-panel');
    if (p) {
      const closeBtn = p.querySelector('#poi-close');
      closeBtn && closeBtn.addEventListener('click', () => {
        p.classList.remove('poi-panel--open');
        btn.classList.remove('poi-active');
      });
      const reloadBtn = p.querySelector('#poi-reload');
      reloadBtn && reloadBtn.addEventListener('click', () => {
        const s = document.getElementById('poi-stories');
        const t = document.getElementById('poi-types');
        if (s) s.innerHTML = '<div class="poi-loading">Loading…</div>';
        if (t) t.innerHTML = '';
        loadPanelData();
      });
    }
  }

  updatePoiPanelPosition() {
    const panel      = document.getElementById('poi-panel');
    const debugPanel = document.getElementById('debug-panel');
    if (!panel) return;

    const margin = 10;

    if (debugPanel && debugPanel.style.display !== 'none') {
      const r = debugPanel.getBoundingClientRect();
      const left = r.right + margin;
      const top  = Math.max(10, r.top + 40); // nudge slightly below Debug header
      panel.style.left  = left + 'px';
      panel.style.right = '';
      panel.style.top   = top + 'px';
    } else {
      // Fallback: right edge of screen
      const top  = 60;
      panel.style.right = margin + 'px';
      panel.style.left  = '';
      panel.style.top   = top + 'px';
    }
  }

  // Position Map Style panel relative to the Debug panel (to its right)
  updateMapStylePanelPosition() {
    const panel      = document.getElementById('ch-panel');
    const debugPanel = document.getElementById('debug-panel');
    if (!panel) return;

    const margin = 10;

    if (debugPanel && debugPanel.style.display !== 'none') {
      const r = debugPanel.getBoundingClientRect();
      const left = r.right + margin;
      const top  = Math.max(10, r.top);
      panel.style.left  = left + 'px';
      panel.style.right = '';
      panel.style.top   = top + 'px';
    } else {
      // Fallback: right edge of screen
      const top  = 60;
      panel.style.right = margin + 'px';
      panel.style.left  = '';
      panel.style.top   = top + 'px';
    }
  }

  initializeLabelColorPicker() {
    const BASEMAP_SETTINGS_KEY = 'touch_basemap_settings';
    const mapCfgLabels = window.TOUCH_CONFIG?.mapLabels || {};
    const getDefaultBasemapSettings = () => {
      const defBright = Math.max(40, Math.min(160, parseInt(window.TOUCH_CONFIG?.map?.defaultMapBrightness, 10) || 100));
      const mt = window.TOUCH_CONFIG?.map?.mapboxTerrain;
      const terrain3dDefault = !mt || mt.enabled !== false;
      return {
      version: 1,
      basemap: { type: 'basemap', grayscale: false, grayscaleAmount: 82, brightness: defBright, globeProjection: false, terrain3d: terrain3dDefault },
      labelColors: {
        country: mapCfgLabels.countryColor ?? '#ffffff',
        capital: mapCfgLabels.capitalColor ?? '#000000'
      },
      countryNames: { enabled: false, showPill: true, pillColor: '#000000', pillPaddingV: 4, pillPaddingH: 10, textColor: '#ffffff', fontSize: 28 },
      capitalNames: { enabled: false, showPill: true, pillColor: '#ffffff', pillPaddingV: 4, pillPaddingH: 10, textColor: '#000000', fontSize: 20 },
      cityLabels: { enabled: false, showPill: true, pillColor: '#ffffff', pillPaddingV: 4, pillPaddingH: 10, textColor: '#000000', fontSize: 20 },
      seaLabels: { enabled: false, textColor: '#2d6ba3', fontSize: 16 },
      landBorders: { enabled: true, color: '#1c1c2e', thickness: 2.8 },
      coastlines: { enabled: false, color: '#1c1c2e', thickness: 0.5, linkToBorders: false },
      customMapLabels: { visible: true },
      telestration: { rulerColor: '#ffbb00' },
      regions: null
    };
    };
    const loadBasemapSettings = () => {
      try {
        const raw = localStorage.getItem(BASEMAP_SETTINGS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') return { ...getDefaultBasemapSettings(), ...parsed };
        }
      } catch (_) {}
      // Migrate from old keys into one object
      const def = getDefaultBasemapSettings();
      try {
        const bm = localStorage.getItem('touch_default_basemap');
        if (bm === 'satellite' || bm === 'sat') def.basemap.type = 'satellite';
        else if (bm === 'dark') def.basemap.type = 'dark';
        else if (bm === 'light') def.basemap.type = 'light';
        else if (bm === 'basemap') def.basemap.type = 'basemap';
      } catch (_) {}
      try {
        def.basemap.grayscale = localStorage.getItem('touch_news_grayscale') === 'true';
        const amt = localStorage.getItem('touch_news_grayscale_amount');
        if (amt != null) def.basemap.grayscaleAmount = Math.max(0, Math.min(100, parseInt(amt, 10) || 82));
      } catch (_) {}
      try {
        const lc = localStorage.getItem('touch_label_colors');
        if (lc) { const o = JSON.parse(lc); if (o) { def.labelColors.country = o.country || def.labelColors.country; def.labelColors.capital = o.capital || def.labelColors.capital; } }
      } catch (_) {}
      ['touch_country_show_pill','touch_country_pill_color','touch_country_pill_padding','touch_country_label_size'].forEach(() => {});
      try {
        def.countryNames.showPill = localStorage.getItem('touch_country_show_pill') !== 'false';
        def.countryNames.pillColor = localStorage.getItem('touch_country_pill_color') || def.countryNames.pillColor;
        const pad = (localStorage.getItem('touch_country_pill_padding') || '6 10').trim().split(/\s+/).map(p => parseInt(p, 10)).filter(n => !isNaN(n));
        if (pad[0] != null) def.countryNames.pillPaddingV = pad[0]; if (pad[1] != null) def.countryNames.pillPaddingH = pad[1];
        const sz = parseInt(localStorage.getItem('touch_country_label_size'), 10);
        if (!isNaN(sz)) def.countryNames.fontSize = sz;
      } catch (_) {}
      try {
        def.capitalNames.showPill = localStorage.getItem('touch_capital_show_pill') !== 'false';
        def.capitalNames.pillColor = localStorage.getItem('touch_capital_pill_color') || def.capitalNames.pillColor;
        const pad = (localStorage.getItem('touch_capital_pill_padding') || '4 8').trim().split(/\s+/).map(p => parseInt(p, 10)).filter(n => !isNaN(n));
        if (pad[0] != null) def.capitalNames.pillPaddingV = pad[0]; if (pad[1] != null) def.capitalNames.pillPaddingH = pad[1];
        const sz = parseInt(localStorage.getItem('touch_capital_label_size'), 10);
        if (!isNaN(sz)) def.capitalNames.fontSize = sz;
      } catch (_) {}
      try {
        def.cityLabels.showPill = localStorage.getItem('touch_city_show_pill') !== 'false';
        def.cityLabels.pillColor = localStorage.getItem('touch_city_pill_color') || def.cityLabels.pillColor;
        def.cityLabels.textColor = localStorage.getItem('touch_city_text_color') || def.cityLabels.textColor;
        const pad = (localStorage.getItem('touch_city_pill_padding') || '4 8').trim().split(/\s+/).map(p => parseInt(p, 10)).filter(n => !isNaN(n));
        if (pad[0] != null) def.cityLabels.pillPaddingV = pad[0]; if (pad[1] != null) def.cityLabels.pillPaddingH = pad[1];
        const sz = parseInt(localStorage.getItem('touch_city_label_size'), 10);
        if (!isNaN(sz)) def.cityLabels.fontSize = sz;
      } catch (_) {}
      try {
        def.seaLabels.textColor = localStorage.getItem('touch_sea_label_color') || def.seaLabels.textColor;
        def.seaLabels.enabled = localStorage.getItem('touch_show_seas') === 'true';
      } catch (_) {}
      try {
        const sb = localStorage.getItem('touch_show_borders');
        if (sb !== null) def.landBorders.enabled = sb === 'true';
        def.landBorders.color = localStorage.getItem('touch_border_coastline_color') || def.landBorders.color;
        const t = parseFloat(localStorage.getItem('touch_border_thickness'));
        if (!isNaN(t)) def.landBorders.thickness = t;
      } catch (_) {}
      try {
        const sc = localStorage.getItem('touch_show_coastlines');
        if (sc !== null) def.coastlines.enabled = sc === 'true';
      } catch (_) {}
      try {
        def.countryNames.enabled = localStorage.getItem('touch_show_country') === 'true';
        def.capitalNames.enabled = localStorage.getItem('touch_show_capitals') === 'true';
        def.cityLabels.enabled = localStorage.getItem('touch_show_cities') === 'true';
      } catch (_) {}
      try {
        const r = localStorage.getItem('touch_label_regions');
        if (r) { const arr = JSON.parse(r); if (Array.isArray(arr)) def.regions = arr; }
      } catch (_) {}
      return def;
    };

    const LS_REGIONS_KEY = 'touch_label_regions';
    const loadedBasemapSettings = loadBasemapSettings();
    let saveBasemapSettings = () => {}; // assigned after getBasemapSettingsFromUI is defined

    const defaults = {
      country: loadedBasemapSettings.labelColors.country,
      capital: loadedBasemapSettings.labelColors.capital
    };
    // Pill padding: 0–20, even numbers only (0, 2, 4, …, 20). 0 = completely tight.
    const snapPillPadding = (x) => Math.max(0, Math.min(20, Math.round((Number(x) || 0) / 2) * 2));
    // Label size: 12–48, step 4.
    const snapLabelSize = (x) => Math.min(48, Math.max(12, Math.round((Number(x) || 12) / 4) * 4));
    // Sea label size: 8–48, step 4.
    const snapSeaLabelSize = (x) => Math.min(48, Math.max(8, Math.round((Number(x) || 16) / 4) * 4));

    // ── Colour picker ──────────────────────────────────────────────────────
    const applyColors = ({ country, capital }) => {
      const root = document.documentElement;
      root.style.setProperty('--label-country-color', country);
      root.style.setProperty('--label-capital-color', capital);
    };
    applyColors(defaults);

    const inp = {
      country: document.getElementById('lcp-country'),
      capital: document.getElementById('lcp-capital')
    };
    if (!inp.country) return;

    inp.country.value = defaults.country;
    inp.capital.value = defaults.capital;

    const saveColors = () => {
      const current = { country: inp.country.value, capital: inp.capital.value };
      applyColors(current);
      if (typeof saveBasemapSettings === 'function') saveBasemapSettings();
    };
    inp.country.addEventListener('input', saveColors);
    inp.capital.addEventListener('input', saveColors);

    // ── Country label pill colour + show pill ───────────────────────────────
    const LS_PILL = 'touch_country_pill_color';
    const LS_COUNTRY_SHOW_PILL = 'touch_country_show_pill';
    const pillInp = document.getElementById('lcp-country-pill');
    const countryShowPillCb = document.getElementById('lcp-country-show-pill');

    const hexToRgba = (hex, alpha) => {
      const r = parseInt(hex.slice(1, 3), 16);
      const g = parseInt(hex.slice(3, 5), 16);
      const b = parseInt(hex.slice(5, 7), 16);
      return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
    };

    const applyCountryPill = () => {
      const show = !countryShowPillCb || countryShowPillCb.checked;
      const hex = (pillInp && pillInp.value) ? pillInp.value : '#000000';
      document.documentElement.style.setProperty('--country-label-bg', show ? hexToRgba(hex, 0.82) : 'transparent');
      const mapEl = document.getElementById('map');
      if (mapEl) mapEl.classList.toggle('map-country-labels-no-pill', !show);
      if (countryShowPillCb) countryShowPillCb.checked = show;
      if (pillInp) pillInp.value = hex;
    };

    const cn = loadedBasemapSettings.countryNames;
    if (pillInp) pillInp.value = cn.pillColor || '#000000';
    if (countryShowPillCb) countryShowPillCb.checked = cn.showPill !== false;
    applyCountryPill();

    if (pillInp) {
      pillInp.addEventListener('input', () => { applyCountryPill(); saveBasemapSettings(); });
    }
    if (countryShowPillCb) {
      countryShowPillCb.addEventListener('change', () => { applyCountryPill(); saveBasemapSettings(); });
    }

    // ── Sea label colour + size ────────────────────────────────────────────
    const LS_SEA = 'touch_sea_label_color';
    const seaInp = document.getElementById('lcp-sea-color');
    const seaSizeSlider = document.getElementById('lcp-sea-size');
    const seaSizeVal = document.getElementById('lcp-sea-size-val');
    const applySeaColor = (hex) => {
      document.documentElement.style.setProperty('--sea-label-color', hex || '#2d6ba3');
      if (seaInp) seaInp.value = hex || '#2d6ba3';
    };
    const applySeaSize = (px) => {
      const snapped = snapSeaLabelSize(px);
      document.documentElement.style.setProperty('--sea-label-size', snapped + 'px');
      if (seaSizeSlider) seaSizeSlider.value = snapped;
      if (seaSizeVal) seaSizeVal.textContent = snapped + 'px';
    };
    applySeaColor(loadedBasemapSettings.seaLabels.textColor);
    if (seaInp) seaInp.value = loadedBasemapSettings.seaLabels.textColor;
    applySeaSize(snapSeaLabelSize(loadedBasemapSettings.seaLabels.fontSize) || 16);
    if (seaInp) {
      seaInp.addEventListener('input', () => { applySeaColor(seaInp.value); saveBasemapSettings(); });
    }
    if (seaSizeSlider) {
      seaSizeSlider.addEventListener('input', () => { applySeaSize(parseInt(seaSizeSlider.value, 10)); saveBasemapSettings(); });
    }

    // ── Capital label: show pill + pill (name) colour ───────────────────────
    const LS_CAPITAL_SHOW_PILL = 'touch_capital_show_pill';
    const LS_CAPITAL_PILL = 'touch_capital_pill_color';
    const capitalShowPillCb = document.getElementById('lcp-capital-show-pill');
    const capitalPillInp = document.getElementById('lcp-capital-pill');
    const applyCapitalPill = () => {
      const show = !capitalShowPillCb || capitalShowPillCb.checked;
      const hex = (capitalPillInp && capitalPillInp.value) ? capitalPillInp.value : '#ffffff';
      const root = document.documentElement;
      root.style.setProperty('--capital-label-bg', show ? (hex || '#ffffff') : 'transparent');
      root.style.setProperty('--capital-label-border', show ? '1px solid rgba(255,255,255,0.5)' : 'none');
      root.style.setProperty('--capital-label-box-shadow', show ? '0 1px 3px rgba(0,0,0,0.2)' : 'none');
      if (show) {
        const capV = document.getElementById('lcp-capital-pill-padding-v');
        const capH = document.getElementById('lcp-capital-pill-padding-h');
        const v = snapPillPadding(capV?.value ?? 4);
        const h = snapPillPadding(capH?.value ?? 8);
        const val = v + 'px ' + h + 'px';
        root.style.setProperty('--capital-label-padding', val);
        const mapEl = document.getElementById('map');
        if (mapEl) mapEl.style.setProperty('--capital-label-padding', val);
      } else {
        root.style.setProperty('--capital-label-padding', '0');
        const mapEl = document.getElementById('map');
        if (mapEl) mapEl.style.setProperty('--capital-label-padding', '0');
      }
      if (capitalPillInp) capitalPillInp.value = hex || '#ffffff';
    };
    const cap = loadedBasemapSettings.capitalNames;
    if (capitalShowPillCb) capitalShowPillCb.checked = cap.showPill !== false;
    if (capitalPillInp) capitalPillInp.value = cap.pillColor || '#ffffff';
    applyCapitalPill();
    if (capitalShowPillCb) capitalShowPillCb.addEventListener('change', () => { applyCapitalPill(); saveBasemapSettings(); });
    if (capitalPillInp) capitalPillInp.addEventListener('input', () => { applyCapitalPill(); saveBasemapSettings(); });

    // ── City label: show pill + pill colour + text colour ─────────────────────
    const LS_CITY_SHOW_PILL = 'touch_city_show_pill';
    const LS_CITY_PILL = 'touch_city_pill_color';
    const LS_CITY_COLOR = 'touch_city_text_color';
    const cityShowPillCb = document.getElementById('lcp-city-show-pill');
    const cityPillInp = document.getElementById('lcp-city-pill');
    const cityColorInp = document.getElementById('lcp-city-color');
    const applyCityPillAndColor = () => {
      const show = !cityShowPillCb || cityShowPillCb.checked;
      const root = document.documentElement;
      root.style.setProperty('--city-label-bg', show ? (cityPillInp && cityPillInp.value ? cityPillInp.value : '#ffffff') : 'transparent');
      root.style.setProperty('--city-label-border', show ? '1px solid rgba(255,255,255,0.5)' : 'none');
      root.style.setProperty('--city-label-box-shadow', show ? '0 1px 3px rgba(0,0,0,0.2)' : 'none');
      if (show) root.style.removeProperty('--city-label-padding'); else root.style.setProperty('--city-label-padding', '0');
      if (cityColorInp) root.style.setProperty('--city-label-color', cityColorInp.value || '#000000');
    };
    const city = loadedBasemapSettings.cityLabels;
    if (cityShowPillCb) cityShowPillCb.checked = city.showPill !== false;
    if (cityPillInp) cityPillInp.value = city.pillColor || '#ffffff';
    if (cityColorInp) cityColorInp.value = city.textColor || '#000000';
    applyCityPillAndColor();
    if (cityShowPillCb) cityShowPillCb.addEventListener('change', () => { applyCityPillAndColor(); saveBasemapSettings(); });
    if (cityPillInp) cityPillInp.addEventListener('input', () => { applyCityPillAndColor(); saveBasemapSettings(); });
    if (cityColorInp) cityColorInp.addEventListener('input', () => { applyCityPillAndColor(); saveBasemapSettings(); });

    // ── Country / capital / city pill padding (V and H sliders 0–20, even only) ─────────
    const countryPaddingV = document.getElementById('lcp-country-pill-padding-v');
    const countryPaddingVVal = document.getElementById('lcp-country-pill-padding-v-val');
    const countryPaddingH = document.getElementById('lcp-country-pill-padding-h');
    const countryPaddingHVal = document.getElementById('lcp-country-pill-padding-h-val');
    const capitalPaddingV = document.getElementById('lcp-capital-pill-padding-v');
    const capitalPaddingVVal = document.getElementById('lcp-capital-pill-padding-v-val');
    const capitalPaddingH = document.getElementById('lcp-capital-pill-padding-h');
    const capitalPaddingHVal = document.getElementById('lcp-capital-pill-padding-h-val');
    const cityPaddingV = document.getElementById('lcp-city-pill-padding-v');
    const cityPaddingVVal = document.getElementById('lcp-city-pill-padding-v-val');
    const cityPaddingH = document.getElementById('lcp-city-pill-padding-h');
    const cityPaddingHVal = document.getElementById('lcp-city-pill-padding-h-val');
    const applyCountryPillPadding = (v, h) => {
      const vn = snapPillPadding(v ?? 2);
      const hn = snapPillPadding(h ?? 10);
      document.documentElement.style.setProperty('--country-label-padding', vn + 'px ' + hn + 'px');
      if (countryPaddingV) countryPaddingV.value = vn;
      if (countryPaddingVVal) countryPaddingVVal.textContent = vn + 'px';
      if (countryPaddingH) countryPaddingH.value = hn;
      if (countryPaddingHVal) countryPaddingHVal.textContent = hn + 'px';
    };
    const applyCapitalPillPadding = (v, h) => {
      const vn = snapPillPadding(v ?? 2);
      const hn = snapPillPadding(h ?? 10);
      const val = vn + 'px ' + hn + 'px';
      document.documentElement.style.setProperty('--capital-label-padding', val);
      const mapEl = document.getElementById('map');
      if (mapEl) mapEl.style.setProperty('--capital-label-padding', val);
      if (capitalPaddingV) capitalPaddingV.value = vn;
      if (capitalPaddingVVal) capitalPaddingVVal.textContent = vn + 'px';
      if (capitalPaddingH) capitalPaddingH.value = hn;
      if (capitalPaddingHVal) capitalPaddingHVal.textContent = hn + 'px';
    };
    const applyCityPillPadding = (v, h) => {
      const vn = snapPillPadding(v ?? 2);
      const hn = snapPillPadding(h ?? 10);
      document.documentElement.style.setProperty('--city-label-padding', vn + 'px ' + hn + 'px');
      if (cityPaddingV) cityPaddingV.value = vn;
      if (cityPaddingVVal) cityPaddingVVal.textContent = vn + 'px';
      if (cityPaddingH) cityPaddingH.value = hn;
      if (cityPaddingHVal) cityPaddingHVal.textContent = hn + 'px';
    };
    (() => {
      const c = loadedBasemapSettings.countryNames;
      applyCountryPillPadding(c.pillPaddingV, c.pillPaddingH);
    })();
    (() => {
      const c = loadedBasemapSettings.capitalNames;
      applyCapitalPillPadding(c.pillPaddingV, c.pillPaddingH);
    })();
    (() => {
      const c = loadedBasemapSettings.cityLabels;
      applyCityPillPadding(c.pillPaddingV, c.pillPaddingH);
    })();
    if (countryPaddingV) countryPaddingV.addEventListener('input', () => { applyCountryPillPadding(countryPaddingV.value, countryPaddingH && countryPaddingH.value); saveBasemapSettings(); });
    if (countryPaddingH) countryPaddingH.addEventListener('input', () => { applyCountryPillPadding(countryPaddingV && countryPaddingV.value, countryPaddingH.value); saveBasemapSettings(); });
    if (capitalPaddingV) capitalPaddingV.addEventListener('input', () => { applyCapitalPillPadding(capitalPaddingV.value, capitalPaddingH && capitalPaddingH.value); saveBasemapSettings(); });
    if (capitalPaddingH) capitalPaddingH.addEventListener('input', () => { applyCapitalPillPadding(capitalPaddingV && capitalPaddingV.value, capitalPaddingH.value); saveBasemapSettings(); });
    if (cityPaddingV) cityPaddingV.addEventListener('input', () => { applyCityPillPadding(cityPaddingV.value, cityPaddingH && cityPaddingH.value); saveBasemapSettings(); });
    if (cityPaddingH) cityPaddingH.addEventListener('input', () => { applyCityPillPadding(cityPaddingV && cityPaddingV.value, cityPaddingH.value); saveBasemapSettings(); });

    // ── Country label size slider (12–48, step 4) ───────────────────────────
    const sizeSlider       = document.getElementById('lcp-country-size');
    const sizeVal          = document.getElementById('lcp-country-size-val');

    const applyLabelSize = (px) => {
      const snapped = snapLabelSize(px);
      document.documentElement.style.setProperty('--country-label-size', snapped + 'px');
      if (sizeSlider) sizeSlider.value    = snapped;
      if (sizeVal)    sizeVal.textContent = snapped + 'px';
    };
    applyLabelSize(snapLabelSize(loadedBasemapSettings.countryNames.fontSize) || 28);

    if (sizeSlider) {
      sizeSlider.addEventListener('input', () => { applyLabelSize(parseInt(sizeSlider.value, 10)); saveBasemapSettings(); });
    }

    // ── Capital label size slider (12–48, step 4) ────────────────────────
    const capitalSizeSlider = document.getElementById('lcp-capital-size');
    const capitalSizeVal    = document.getElementById('lcp-capital-size-val');
    const applyCapitalSize = (px) => {
      const snapped = snapLabelSize(px);
      document.documentElement.style.setProperty('--capital-label-size', snapped + 'px');
      if (capitalSizeSlider) capitalSizeSlider.value = snapped;
      if (capitalSizeVal) capitalSizeVal.textContent = snapped + 'px';
    };
    applyCapitalSize(snapLabelSize(loadedBasemapSettings.capitalNames.fontSize) || 20);
    if (capitalSizeSlider) {
      capitalSizeSlider.addEventListener('input', () => { applyCapitalSize(parseInt(capitalSizeSlider.value, 10)); saveBasemapSettings(); });
    }

    // ── City label size slider (12–48, step 4) ──────────────────────────
    const citySizeSlider = document.getElementById('lcp-city-size');
    const citySizeVal    = document.getElementById('lcp-city-size-val');
    const applyCitySize = (px) => {
      const snapped = snapLabelSize(px);
      document.documentElement.style.setProperty('--city-label-size', snapped + 'px');
      if (citySizeSlider) citySizeSlider.value = snapped;
      if (citySizeVal) citySizeVal.textContent = snapped + 'px';
    };
    applyCitySize(snapLabelSize(loadedBasemapSettings.cityLabels.fontSize) || 16);
    if (citySizeSlider) {
      citySizeSlider.addEventListener('input', () => { applyCitySize(parseInt(citySizeSlider.value, 10)); saveBasemapSettings(); });
    }

    // ── Region checkboxes ──────────────────────────────────────────────────
    const LABEL_REGIONS = [
      { id: 'gulf',     label: 'Gulf' },
      { id: 'mideast',  label: 'Middle East' },
      { id: 'nafr',     label: 'North Africa' },
      { id: 'africa',   label: 'Africa' },
      { id: 'europe',   label: 'Europe' },
      { id: 'casia',    label: 'Central Asia' },
      { id: 'sasia',    label: 'South Asia' },
      { id: 'easia',    label: 'East & SE Asia' },
      { id: 'namerica', label: 'North America' },
      { id: 'lamerica', label: 'Latin America' },
      { id: 'oceania',  label: 'Oceania' },
    ];

    const savedRegions = loadedBasemapSettings.regions ? new Set(loadedBasemapSettings.regions) : null;

    const grid = document.getElementById('lcp-regions-grid');
    if (grid) {
      grid.innerHTML = LABEL_REGIONS.map(r => `
        <label>
          <input type="checkbox" class="lcr-cb" data-rid="${r.id}"
            ${!savedRegions || savedRegions.has(r.id) ? 'checked' : ''}>
          ${r.label}
        </label>`).join('');

      const applyRegions = () => {
        const checked = [...grid.querySelectorAll('.lcr-cb:checked')].map(cb => cb.dataset.rid);
        const allChecked = checked.length === LABEL_REGIONS.length;
        const regionIds  = allChecked ? null : checked;
        saveBasemapSettings();
        const mc = window.app?.mapCore || window.mapCore;
        if (mc && mc.setVisibleCountryRegions) mc.setVisibleCountryRegions(regionIds);
      };

      grid.addEventListener('change', applyRegions);
      // Don't apply saved regions on load — base map starts clean.
      // Presets restore region visibility via _applyLabels.
    }

    // ── Label type toggles (Country Names / Capitals / Other Cities) ─────────
    const getMapCore = () => (window.app?.mapCore || window.mapCore);

    const mapCfg = window.TOUCH_CONFIG?.map || {};
    const typeMap = [
      { id: 'lcp-show-country',  key: 'countryNames.enabled',  default: false, fn: (mc, v) => mc.setShowCountryLabels && mc.setShowCountryLabels(v) },
      { id: 'lcp-show-capitals', key: 'capitalNames.enabled',   default: false, fn: (mc, v) => mc.setShowCapitals     && mc.setShowCapitals(v)      },
      { id: 'lcp-show-cities',   key: 'cityLabels.enabled',     default: false, fn: (mc, v) => mc.toggleOtherCities  && mc.toggleOtherCities(v)    },
      { id: 'lcp-show-seas',     key: 'seaLabels.enabled',     default: false, fn: (mc, v) => mc.setShowSeaLabels   && mc.setShowSeaLabels(v)     },
      { id: 'lcp-show-borders',  key: 'landBorders.enabled',    default: true, configKey: 'enableLandBorders', fn: (mc, v) => mc.toggleLandBorders  && mc.toggleLandBorders(v),    applyOnLoad: true },
      { id: 'lcp-show-coastlines', key: 'coastlines.enabled', default: false, fn: (mc, v) => mc.toggleCoastlines && mc.toggleCoastlines(v), applyOnLoad: true },
    ];

    typeMap.forEach(({ id, key, default: def, configKey, fn, applyOnLoad }) => {
      const cb = document.getElementById(id);
      if (!cb) return;
      const [section, prop] = key.split('.');
      const loadedVal = loadedBasemapSettings[section] && loadedBasemapSettings[section][prop];
      const defVal = configKey != null ? (mapCfg[configKey] === true) : def;
      cb.checked = loadedVal !== undefined ? !!loadedVal : defVal;
      if (applyOnLoad) {
        const mc = getMapCore();
        if (mc) fn(mc, cb.checked);
        if (window.countryHighlight && typeof window.countryHighlight.syncLandBordersStyle === 'function') {
          window.countryHighlight.syncLandBordersStyle();
        }
      } else {
        setTimeout(() => { const mc = getMapCore(); if (mc) fn(mc, cb.checked); }, 100);
      }
      cb.addEventListener('change', () => {
        const mc = getMapCore();
        if (mc) fn(mc, cb.checked);
        saveBasemapSettings();
        if (id === 'lcp-show-borders' && cb.checked && window.countryHighlight && typeof window.countryHighlight.syncLandBordersStyle === 'function') {
          window.countryHighlight.syncLandBordersStyle();
        }
        if (typeof this._syncNewsTilePaneGrayscaleFilter === 'function') this._syncNewsTilePaneGrayscaleFilter();
      });
    });

    const showCustomLabelsCb = document.getElementById('lcp-show-custom-labels');
    if (showCustomLabelsCb) {
      const cml = loadedBasemapSettings.customMapLabels;
      showCustomLabelsCb.checked = !cml || cml.visible !== false;
      const applyCustomLabelsVisibility = () => {
        const mc = getMapCore();
        if (mc && typeof mc.setCustomLabelsGloballyVisible === 'function') {
          mc.setCustomLabelsGloballyVisible(!!showCustomLabelsCb.checked);
        }
      };
      setTimeout(applyCustomLabelsVisibility, 100);
      showCustomLabelsCb.addEventListener('change', () => {
        applyCustomLabelsVisibility();
        saveBasemapSettings();
      });
    }

    // ── Borders colour ─
    // Two inputs: lcp-border-coastline-color (label panel) and scene-border-coastline-color (Scene panel Basemap extended)
    const LS_BORDER_COASTLINE = 'touch_border_coastline_color';
    const borderCoastlineInp = document.getElementById('lcp-border-coastline-color');
    const sceneBorderCoastlineInp = document.getElementById('scene-border-coastline-color');
    const applyBorderCoastlineColor = (hex) => {
      const v = hex || '#ffffff';
      const mc = getMapCore();
      const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.mapLabels;
      if (cfg) cfg.borderCoastlineColor = v;
      if (borderCoastlineInp && borderCoastlineInp.value !== v) borderCoastlineInp.value = v;
      if (sceneBorderCoastlineInp && sceneBorderCoastlineInp.value !== v) sceneBorderCoastlineInp.value = v;
      if (mc && mc.setBorderCoastlineColor) mc.setBorderCoastlineColor(v);
      if (window.countryHighlight && typeof window.countryHighlight.syncLandBordersStyle === 'function') {
        window.countryHighlight.syncLandBordersStyle();
      }
    };
    const syncBorderCoastlineInputs = (sourceValue) => {
      applyBorderCoastlineColor(sourceValue);
      saveBasemapSettings();
    };
    const lb = loadedBasemapSettings.landBorders;
    const savedBorderColor = lb.color || (window.TOUCH_CONFIG && window.TOUCH_CONFIG.mapLabels && window.TOUCH_CONFIG.mapLabels.borderCoastlineColor) || '#ffffff';
    if (borderCoastlineInp) borderCoastlineInp.value = savedBorderColor;
    if (sceneBorderCoastlineInp) sceneBorderCoastlineInp.value = savedBorderColor;
    const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.mapLabels;
    if (cfg) cfg.borderCoastlineColor = savedBorderColor;
    applyBorderCoastlineColor(savedBorderColor);
    if (borderCoastlineInp) {
      borderCoastlineInp.addEventListener('input', () => syncBorderCoastlineInputs(borderCoastlineInp.value));
      borderCoastlineInp.addEventListener('change', () => saveBasemapSettings());
    }
    if (sceneBorderCoastlineInp) {
      sceneBorderCoastlineInp.addEventListener('input', () => syncBorderCoastlineInputs(sceneBorderCoastlineInp.value));
      sceneBorderCoastlineInp.addEventListener('change', () => saveBasemapSettings());
    }

    // ── Ruler / distance measure colour (Scene extended only) ────────────────
    const sceneRulerColorInp = document.getElementById('scene-ruler-color');
    const applyRulerMeasureColor = (hex) => {
      const v = (hex && /^#[0-9A-Fa-f]{6}$/.test(String(hex).trim())) ? String(hex).trim() : '#ffbb00';
      if (sceneRulerColorInp && sceneRulerColorInp.value !== v) sceneRulerColorInp.value = v;
      const tt = window.app && window.app.telestrationTools;
      if (tt && typeof tt.setRulerColor === 'function') tt.setRulerColor(v);
    };
    const savedRulerColor = (loadedBasemapSettings.telestration && loadedBasemapSettings.telestration.rulerColor) || '#ffbb00';
    if (sceneRulerColorInp) sceneRulerColorInp.value = savedRulerColor;
    applyRulerMeasureColor(savedRulerColor);
    if (sceneRulerColorInp) {
      sceneRulerColorInp.addEventListener('input', () => {
        applyRulerMeasureColor(sceneRulerColorInp.value);
        saveBasemapSettings();
      });
      sceneRulerColorInp.addEventListener('change', () => saveBasemapSettings());
    }

    // ── Border thickness (land borders) ────────────────────────────────────
    const LS_BORDER_THICKNESS = 'touch_border_thickness';
    const borderThicknessInp = document.getElementById('lcp-border-thickness');
    const borderThicknessValEl = document.getElementById('lcp-border-thickness-val');
    const sceneBorderThicknessInp = document.getElementById('scene-border-thickness');
    const sceneBorderThicknessValEl = document.getElementById('scene-border-thickness-val');
    const clampBorderThickness = (v) => Math.max(0.5, Math.min(5, Number(v) || 1.2));
    const applyBorderThickness = (val) => {
      const v = clampBorderThickness(val);
      const str = String(v);
      const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.mapLabels;
      if (cfg) cfg.landBorderThickness = v;
      if (borderThicknessInp && borderThicknessInp.value !== str) borderThicknessInp.value = str;
      if (sceneBorderThicknessInp && sceneBorderThicknessInp.value !== str) sceneBorderThicknessInp.value = str;
      if (borderThicknessValEl) borderThicknessValEl.textContent = str;
      if (sceneBorderThicknessValEl) sceneBorderThicknessValEl.textContent = str;
      if (typeof this._refreshScenePanelRangeFill === 'function') {
        if (borderThicknessInp) this._refreshScenePanelRangeFill(borderThicknessInp);
        if (sceneBorderThicknessInp) this._refreshScenePanelRangeFill(sceneBorderThicknessInp);
      }
      if (window.countryHighlight && typeof window.countryHighlight.syncLandBordersStyle === 'function') {
        window.countryHighlight.syncLandBordersStyle();
      }
    };
    const syncBorderThicknessInputs = (sourceValue) => {
      applyBorderThickness(sourceValue);
      saveBasemapSettings();
    };
    const defaultT = (window.TOUCH_CONFIG && window.TOUCH_CONFIG.mapLabels && window.TOUCH_CONFIG.mapLabels.landBorderThickness) != null
      ? clampBorderThickness(window.TOUCH_CONFIG.mapLabels.landBorderThickness)
      : 1.2;
    const valT = clampBorderThickness(loadedBasemapSettings.landBorders.thickness ?? defaultT);
    const strT = String(valT);
    if (borderThicknessInp) borderThicknessInp.value = strT;
    if (sceneBorderThicknessInp) sceneBorderThicknessInp.value = strT;
    const cfgLabel = window.TOUCH_CONFIG && window.TOUCH_CONFIG.mapLabels;
    if (cfgLabel) cfgLabel.landBorderThickness = valT;
    applyBorderThickness(strT);
    if (borderThicknessInp) {
      borderThicknessInp.addEventListener('input', () => syncBorderThicknessInputs(borderThicknessInp.value));
      borderThicknessInp.addEventListener('change', () => saveBasemapSettings());
    }
    if (sceneBorderThicknessInp) {
      sceneBorderThicknessInp.addEventListener('input', () => syncBorderThicknessInputs(sceneBorderThicknessInp.value));
      sceneBorderThicknessInp.addEventListener('change', () => saveBasemapSettings());
    }
    const coastColorInp = document.getElementById('lcp-coastline-color');
    const coastThicknessInp = document.getElementById('lcp-coastline-thickness');
    const coastThicknessVal = document.getElementById('lcp-coastline-thickness-val');
    const coastToggleCb = document.getElementById('lcp-show-coastlines');
    const coastLinkBordersCb = document.getElementById('lcp-coast-link-borders');
    const isCoastLinkedToBorders = () => !!(coastLinkBordersCb && coastLinkBordersCb.checked);
    const syncCoastFromBorders = () => {
      if (!isCoastLinkedToBorders()) return;
      const borderColor = (borderCoastlineInp && borderCoastlineInp.value) || (sceneBorderCoastlineInp && sceneBorderCoastlineInp.value) || '#ffffff';
      const borderW = clampBorderThickness((borderThicknessInp && borderThicknessInp.value) || (sceneBorderThicknessInp && sceneBorderThicknessInp.value) || 1.2);
      if (coastColorInp) coastColorInp.value = borderColor;
      if (coastThicknessInp) coastThicknessInp.value = String(borderW);
      if (coastThicknessVal) coastThicknessVal.textContent = String(borderW);
      if (typeof this._refreshScenePanelRangeFill === 'function' && coastThicknessInp) {
        this._refreshScenePanelRangeFill(coastThicknessInp);
      }
      const ch = window.countryHighlight;
      if (ch && typeof ch.setCoastlineStyle === 'function') ch.setCoastlineStyle(borderColor, borderW);
    };
    const refreshCoastLinkUi = () => {
      const linked = isCoastLinkedToBorders();
      if (coastColorInp) coastColorInp.disabled = linked;
      if (coastThicknessInp) coastThicknessInp.disabled = linked;
      if (linked) syncCoastFromBorders();
    };
    if (borderCoastlineInp) borderCoastlineInp.addEventListener('input', () => { if (isCoastLinkedToBorders()) syncCoastFromBorders(); });
    if (sceneBorderCoastlineInp) sceneBorderCoastlineInp.addEventListener('input', () => { if (isCoastLinkedToBorders()) syncCoastFromBorders(); });
    if (borderThicknessInp) borderThicknessInp.addEventListener('input', () => { if (isCoastLinkedToBorders()) syncCoastFromBorders(); });
    if (sceneBorderThicknessInp) sceneBorderThicknessInp.addEventListener('input', () => { if (isCoastLinkedToBorders()) syncCoastFromBorders(); });
    refreshCoastLinkUi();
    if (coastColorInp) {
      coastColorInp.addEventListener('input', () => {
        if (isCoastLinkedToBorders()) { syncCoastFromBorders(); saveBasemapSettings(); return; }
        const ch = window.countryHighlight;
        const w = coastThicknessInp ? clampBorderThickness(coastThicknessInp.value) : 1.2;
        if (ch && typeof ch.setCoastlineStyle === 'function') ch.setCoastlineStyle(coastColorInp.value, w);
        saveBasemapSettings();
      });
      coastColorInp.addEventListener('change', () => saveBasemapSettings());
    }
    if (coastThicknessInp) {
      const applyCoastThickness = () => {
        if (isCoastLinkedToBorders()) { syncCoastFromBorders(); return; }
        const w = clampBorderThickness(coastThicknessInp.value);
        coastThicknessInp.value = String(w);
        if (coastThicknessVal) coastThicknessVal.textContent = String(w);
        if (typeof this._refreshScenePanelRangeFill === 'function') this._refreshScenePanelRangeFill(coastThicknessInp);
        const ch = window.countryHighlight;
        if (ch && typeof ch.setCoastlineStyle === 'function') {
          const color = coastColorInp ? coastColorInp.value : '#ffffff';
          ch.setCoastlineStyle(color, w);
        }
      };
      coastThicknessInp.addEventListener('input', () => { applyCoastThickness(); saveBasemapSettings(); });
      coastThicknessInp.addEventListener('change', () => { applyCoastThickness(); saveBasemapSettings(); });
    }
    if (coastLinkBordersCb) {
      coastLinkBordersCb.addEventListener('change', () => {
        refreshCoastLinkUi();
        saveBasemapSettings();
      });
    }
    if (coastToggleCb) {
      coastToggleCb.addEventListener('change', () => {
        const mc = getMapCore();
        if (mc && mc.toggleCoastlines) mc.toggleCoastlines(!!coastToggleCb.checked);
        saveBasemapSettings();
      });
    }

    // ── Persist all BASEMAP settings as one JSON (autosave) ─────────────────
    const getBasemapSettingsFromUI = () => {
      const activeBase = document.querySelector('#scene-basemap-row .scene-base-btn--active');
      const rawBase = (activeBase && activeBase.dataset.base) || (window.countryHighlight && (typeof window.countryHighlight._currentBase === 'function' ? window.countryHighlight._currentBase() : window.countryHighlight._currentBase)) || 'basemap';
      const baseType = 'basemap';
      void rawBase;
      const greyCb = document.getElementById('news-grayscale-cb');
      const greyAmt = document.getElementById('news-grayscale-amount');
      const snapP = (x) => Math.max(0, Math.min(20, Math.round((Number(x) || 0) / 2) * 2));
      const snapS = (x) => Math.min(48, Math.max(12, Math.round((Number(x) || 12) / 4) * 4));
      const snapSea = (x) => Math.min(48, Math.max(8, Math.round((Number(x) || 16) / 4) * 4));
      const s = getDefaultBasemapSettings();
      s.basemap.type = baseType;
      s.basemap.grayscale = !!(greyCb && greyCb.checked);
      s.basemap.grayscaleAmount = greyAmt ? Math.max(0, Math.min(100, parseInt(greyAmt.value, 10) || 82)) : 82;
      const brightInp = document.getElementById('map-brightness-amount');
      s.basemap.brightness = brightInp ? Math.max(40, Math.min(160, parseInt(brightInp.value, 10) || 100)) : 100;
      const globeCbSave = document.getElementById('scene-mapbox-globe-cb');
      s.basemap.globeProjection = !!(globeCbSave && globeCbSave.checked);
      const terrainCbSave = document.getElementById('scene-mapbox-terrain-cb');
      s.basemap.terrain3d = !!(terrainCbSave && terrainCbSave.checked);
      s.labelColors = { country: inp.country.value, capital: inp.capital.value };
      s.countryNames = {
        enabled: !!document.getElementById('lcp-show-country')?.checked,
        showPill: !!countryShowPillCb?.checked,
        pillColor: pillInp?.value || '#000000',
        pillPaddingV: snapP(countryPaddingV?.value ?? 6),
        pillPaddingH: snapP(countryPaddingH?.value ?? 10),
        textColor: inp.country.value,
        fontSize: snapS(sizeSlider?.value ?? 28)
      };
      s.capitalNames = {
        enabled: !!document.getElementById('lcp-show-capitals')?.checked,
        showPill: !!capitalShowPillCb?.checked,
        pillColor: capitalPillInp?.value || '#ffffff',
        pillPaddingV: snapP(capitalPaddingV?.value ?? 4),
        pillPaddingH: snapP(capitalPaddingH?.value ?? 8),
        textColor: inp.capital.value,
        fontSize: snapS(capitalSizeSlider?.value ?? 20)
      };
      s.cityLabels = {
        enabled: !!document.getElementById('lcp-show-cities')?.checked,
        showPill: !!cityShowPillCb?.checked,
        pillColor: cityPillInp?.value || '#ffffff',
        pillPaddingV: snapP(cityPaddingV?.value ?? 4),
        pillPaddingH: snapP(cityPaddingH?.value ?? 8),
        textColor: cityColorInp?.value || '#000000',
        fontSize: snapS(citySizeSlider?.value ?? 16)
      };
      s.seaLabels = { enabled: !!document.getElementById('lcp-show-seas')?.checked, textColor: seaInp?.value || '#2d6ba3', fontSize: snapSea(seaSizeSlider?.value ?? 16) };
      s.landBorders = {
        enabled: !!document.getElementById('lcp-show-borders')?.checked,
        color: (borderCoastlineInp || sceneBorderCoastlineInp)?.value || '#ffffff',
        thickness: clampBorderThickness((borderThicknessInp || sceneBorderThicknessInp)?.value ?? 1.2)
      };
      s.coastlines = {
        enabled: !!document.getElementById('lcp-show-coastlines')?.checked,
        color: document.getElementById('lcp-coastline-color')?.value || '#ffffff',
        thickness: clampBorderThickness(document.getElementById('lcp-coastline-thickness')?.value ?? 1.2),
        linkToBorders: !!document.getElementById('lcp-coast-link-borders')?.checked
      };
      s.customMapLabels = { visible: !!document.getElementById('lcp-show-custom-labels')?.checked };
      const sceneRulerColorEl = document.getElementById('scene-ruler-color');
      s.telestration = {
        rulerColor: (sceneRulerColorEl && sceneRulerColorEl.value) ? sceneRulerColorEl.value : '#ffbb00'
      };
      if (grid) {
        const checked = [...grid.querySelectorAll('.lcr-cb:checked')].map(cb => cb.dataset.rid);
        s.regions = checked.length === LABEL_REGIONS.length ? null : checked;
      }
      const mcOffSave = getMapCore();
      if (mcOffSave && typeof mcOffSave.getBasemapLabelOffsetsForSave === 'function') {
        const blo = mcOffSave.getBasemapLabelOffsetsForSave();
        if (blo && typeof mcOffSave.isBasemapLabelOffsetsPayloadEmpty === 'function' && !mcOffSave.isBasemapLabelOffsetsPayloadEmpty(blo)) {
          s.basemapLabelOffsets = blo;
        } else {
          delete s.basemapLabelOffsets;
        }
      }
      try {
        const rawPrev = localStorage.getItem(BASEMAP_SETTINGS_KEY);
        if (rawPrev) {
          const prev = JSON.parse(rawPrev);
          const prevBm = prev && prev.basemap && typeof prev.basemap === 'object' ? prev.basemap : {};
          const MCn = window.MapCore;
          const prevNorm = MCn && typeof MCn.normalizePersistedSceneBasemapType === 'function'
            ? MCn.normalizePersistedSceneBasemapType(prevBm.type)
            : 'basemap';
          const purl = String(prevBm.basemapUri || prevBm.mapboxStyleUrl || '').trim();
          if (purl && prevNorm === baseType) {
            s.basemap.mapboxStyleUrl = purl;
            s.basemap.basemapUri = purl;
          } else {
            delete s.basemap.mapboxStyleUrl;
            delete s.basemap.basemapUri;
          }
          const nm = String(prevBm.basemapName || prevBm.basemapStyleName || '').trim();
          if (nm) {
            s.basemap.basemapName = nm;
            s.basemap.basemapStyleName = nm;
          }
          if (prevBm.esriTileByType && typeof prevBm.esriTileByType === 'object') {
            s.basemap.esriTileByType = { ...prevBm.esriTileByType };
          }
          if (prevBm.basemapProvider && MCn && typeof MCn.normalizeBasemapProvider === 'function') {
            s.basemap.basemapProvider = MCn.normalizeBasemapProvider(prevBm.basemapProvider);
          }
        }
      } catch (_) {}
      const MCs = window.MapCore;
      if (s.basemap && MCs && typeof MCs.syncBasemapCanonicalFields === 'function') {
        MCs.syncBasemapCanonicalFields(s.basemap);
      }
      try {
        const mgr = window.MapCore;
        const engNow = mgr && typeof mgr.normalizeBasemapProvider === 'function'
          ? mgr.normalizeBasemapProvider((window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.basemapProvider) || 'leaflet')
          : 'leaflet';
        if (s.basemap) {
          s.basemap.basemapProvider = mgr && typeof mgr.normalizeBasemapProvider === 'function'
            ? mgr.normalizeBasemapProvider(s.basemap.basemapProvider || engNow)
            : 'leaflet';
        }
      } catch (_) {
        if (s.basemap) s.basemap.basemapProvider = 'leaflet';
      }
      return s;
    };
    const applyBasemapSettings = (settings, opts) => {
      const applyOpts = opts || {};
      const skipLabelVisibility = !!applyOpts.skipLabelVisibility;
      if (!settings || typeof settings !== 'object') return;
      const s = { ...getDefaultBasemapSettings(), ...settings };
      if (s.basemap) {
        try {
          const rawBm = localStorage.getItem(BASEMAP_SETTINGS_KEY);
          const curBm = rawBm ? JSON.parse(rawBm) : {};
          const baseBm = curBm && typeof curBm === 'object' ? curBm : {};
          const prevBasemap = baseBm.basemap && typeof baseBm.basemap === 'object' ? baseBm.basemap : {};
          const mergedBm = { ...prevBasemap, ...s.basemap };
          const MCa = window.MapCore;
          if (MCa && typeof MCa.syncBasemapCanonicalFields === 'function') {
            MCa.syncBasemapCanonicalFields(mergedBm);
          }
          localStorage.setItem(BASEMAP_SETTINGS_KEY, JSON.stringify({
            ...baseBm,
            basemap: mergedBm
          }));
          s.basemap = mergedBm;
        } catch (_) {}
        const ch = window.countryHighlight;
        const bType = String(s.basemap.type || '').toLowerCase();
        const wantBase = (bType === 'satellite' || bType === 'sat')
          ? 'satellite'
          : (bType === 'dark')
            ? 'dark'
            : (bType === 'light')
              ? 'light'
              : 'basemap';
        const isSat = wantBase === 'satellite';
        if (ch && ch.switchBasemap) ch.switchBasemap(wantBase, undefined, { skipViewTransition: true });
        const gc = document.getElementById('news-grayscale-cb');
        const ga = document.getElementById('news-grayscale-amount');
        if (gc) gc.checked = !!s.basemap.grayscale;
        const gAmt = Math.max(0, Math.min(100, s.basemap.grayscaleAmount ?? 82));
        if (ga) ga.value = String(gAmt);
        const grayAmountVal = document.getElementById('news-grayscale-amount-val');
        if (grayAmountVal) grayAmountVal.textContent = gAmt + '%';
        if (ga && typeof this._refreshScenePanelRangeFill === 'function') {
          this._refreshScenePanelRangeFill(ga);
        }
        try { localStorage.setItem('touch_news_grayscale', s.basemap.grayscale ? 'true' : 'false'); } catch (_) {}
        try { localStorage.setItem('touch_news_grayscale_amount', String(gAmt)); } catch (_) {}
        if (typeof this._syncSceneBasemapRowFromType === 'function') {
          this._syncSceneBasemapRowFromType(wantBase);
        }
        const mapEl = document.getElementById('map');
        const greyOnMap = isSat && !!s.basemap.grayscale;
        if (mapEl) {
          if (greyOnMap) { mapEl.classList.add('map-style-news'); mapEl.style.setProperty('--news-grayscale-amount', ((s.basemap.grayscaleAmount ?? 82) / 100).toFixed(2)); } else mapEl.classList.remove('map-style-news');
          const mc = window.app?.mapCore || window.mapCore;
          if (mc && mc.setNewsStyle) mc.setNewsStyle(greyOnMap);
        }
        if (window.app && typeof window.app._syncSceneGreyscaleAvailability === 'function') {
          window.app._syncSceneGreyscaleAvailability(wantBase);
        }
        if (typeof this._syncNewsTilePaneGrayscaleFilter === 'function') this._syncNewsTilePaneGrayscaleFilter();
        let brightAmt = Number(s.basemap.brightness);
        if (!Number.isFinite(brightAmt)) brightAmt = 100;
        brightAmt = Math.max(40, Math.min(160, brightAmt));
        const bBright = document.getElementById('map-brightness-amount');
        const bBrightVal = document.getElementById('map-brightness-amount-val');
        if (bBright) bBright.value = String(Math.round(brightAmt));
        if (bBrightVal) bBrightVal.textContent = Math.round(brightAmt) + '%';
        if (mapEl) mapEl.style.setProperty('--map-brightness', (brightAmt / 100).toFixed(3));
        if (bBright && typeof this._refreshScenePanelRangeFill === 'function') {
          this._refreshScenePanelRangeFill(bBright);
        }
        const globeCbApply = document.getElementById('scene-mapbox-globe-cb');
        if (globeCbApply) globeCbApply.checked = !!s.basemap.globeProjection;
        if (window.mapCore && typeof window.mapCore.applyStoredMapboxProjection === 'function') {
          window.mapCore.applyStoredMapboxProjection();
        }
        const terrainCbApply = document.getElementById('scene-mapbox-terrain-cb');
        if (terrainCbApply) {
          const bm = s.basemap || {};
          if (Object.prototype.hasOwnProperty.call(bm, 'terrain3d')) {
            terrainCbApply.checked = !!bm.terrain3d;
          } else {
            terrainCbApply.checked = (window.TOUCH_CONFIG?.map?.mapboxTerrain?.enabled !== false);
          }
        }
        const mcTerrUi = window.mapCore;
        if (mcTerrUi && typeof mcTerrUi.setBasemapTerrainUiEnabled === 'function') {
          const bm = s.basemap || {};
          if (Object.prototype.hasOwnProperty.call(bm, 'terrain3d')) {
            mcTerrUi.setBasemapTerrainUiEnabled(!!bm.terrain3d);
          } else {
            mcTerrUi.setBasemapTerrainUiEnabled(undefined);
          }
        }
      }
      if (s.labelColors) { inp.country.value = s.labelColors.country; inp.capital.value = s.labelColors.capital; applyColors(s.labelColors); }
      if (s.countryNames) { if (pillInp) pillInp.value = s.countryNames.pillColor; if (countryShowPillCb) countryShowPillCb.checked = s.countryNames.showPill !== false; applyCountryPill(); applyCountryPillPadding(s.countryNames.pillPaddingV, s.countryNames.pillPaddingH); applyLabelSize(snapLabelSize(s.countryNames.fontSize)); }
      if (s.capitalNames) { if (capitalPillInp) capitalPillInp.value = s.capitalNames.pillColor; if (capitalShowPillCb) capitalShowPillCb.checked = s.capitalNames.showPill !== false; applyCapitalPill(); applyCapitalPillPadding(s.capitalNames.pillPaddingV, s.capitalNames.pillPaddingH); applyCapitalSize(snapLabelSize(s.capitalNames.fontSize)); }
      if (s.cityLabels) { if (cityPillInp) cityPillInp.value = s.cityLabels.pillColor; if (cityColorInp) cityColorInp.value = s.cityLabels.textColor; if (cityShowPillCb) cityShowPillCb.checked = s.cityLabels.showPill !== false; applyCityPillAndColor(); applyCityPillPadding(s.cityLabels.pillPaddingV, s.cityLabels.pillPaddingH); applyCitySize(snapLabelSize(s.cityLabels.fontSize)); }
      if (s.seaLabels) { applySeaColor(s.seaLabels.textColor); if (seaInp) seaInp.value = s.seaLabels.textColor; applySeaSize(snapSeaLabelSize(s.seaLabels.fontSize) || 16); }
      typeMap.forEach(({ id, key, fn }) => {
        const cb = document.getElementById(id);
        if (!cb) return;
        const [sec, prop] = key.split('.');
        const v = s[sec] && s[sec][prop];
        if (v !== undefined) cb.checked = !!v;
        // During startup-after-home reapply, keep preset-driven label visibility stable.
        if (skipLabelVisibility && ['lcp-show-country', 'lcp-show-capitals', 'lcp-show-cities', 'lcp-show-seas'].includes(id)) return;
        const mc = getMapCore();
        if (mc && fn) fn(mc, cb.checked);
      });
      if (s.landBorders) { applyBorderCoastlineColor(s.landBorders.color); applyBorderThickness(s.landBorders.thickness); if (borderCoastlineInp) borderCoastlineInp.value = s.landBorders.color; if (sceneBorderCoastlineInp) sceneBorderCoastlineInp.value = s.landBorders.color; if (borderThicknessInp) borderThicknessInp.value = String(s.landBorders.thickness); if (sceneBorderThicknessInp) sceneBorderThicknessInp.value = String(s.landBorders.thickness); }
      if (s.coastlines) {
        const coastCb = document.getElementById('lcp-show-coastlines');
        const coastColor = document.getElementById('lcp-coastline-color');
        const coastThickness = document.getElementById('lcp-coastline-thickness');
        const coastThicknessVal = document.getElementById('lcp-coastline-thickness-val');
        const coastLinkCb = document.getElementById('lcp-coast-link-borders');
        if (coastCb) coastCb.checked = !!s.coastlines.enabled;
        const linked = s.coastlines.linkToBorders !== false;
        if (coastLinkCb) coastLinkCb.checked = linked;
        const linkedColor = (s.landBorders && s.landBorders.color) || '#ffffff';
        const linkedThickness = clampBorderThickness((s.landBorders && s.landBorders.thickness) ?? 1.2);
        const coastColorVal = linked ? linkedColor : (s.coastlines.color || '#ffffff');
        const coastThicknessValNum = linked ? linkedThickness : clampBorderThickness(s.coastlines.thickness);
        if (coastColor) coastColor.value = coastColorVal;
        if (coastThickness) coastThickness.value = String(coastThicknessValNum);
        if (coastThicknessVal) coastThicknessVal.textContent = String(coastThicknessValNum);
        const mcCoast = getMapCore();
        const ch = window.countryHighlight;
        if (ch && typeof ch.setCoastlineStyle === 'function') ch.setCoastlineStyle(coastColorVal, coastThicknessValNum);
        if (mcCoast && mcCoast.toggleCoastlines) mcCoast.toggleCoastlines(!!s.coastlines.enabled);
        refreshCoastLinkUi();
      }
      if (grid && !skipLabelVisibility) {
        if (s.regions == null) {
          grid.querySelectorAll('.lcr-cb').forEach(cb => { cb.checked = true; });
          const mcR = getMapCore();
          if (mcR && mcR.setVisibleCountryRegions) mcR.setVisibleCountryRegions(null);
        } else {
          grid.querySelectorAll('.lcr-cb').forEach(cb => {
            cb.checked = s.regions.length === LABEL_REGIONS.length || s.regions.includes(cb.dataset.rid);
          });
          const checked = [...grid.querySelectorAll('.lcr-cb:checked')].map(cb => cb.dataset.rid);
          const mcR = getMapCore();
          if (mcR && mcR.setVisibleCountryRegions) mcR.setVisibleCountryRegions(checked.length === LABEL_REGIONS.length ? null : checked);
        }
      }
      if (s.customMapLabels && !skipLabelVisibility) {
        const cml = document.getElementById('lcp-show-custom-labels');
        const vis = s.customMapLabels.visible !== false;
        if (cml) cml.checked = vis;
        const mcC = getMapCore();
        if (mcC && typeof mcC.setCustomLabelsGloballyVisible === 'function') mcC.setCustomLabelsGloballyVisible(vis);
      }
      if (s.telestration && s.telestration.rulerColor) {
        const rcInp = document.getElementById('scene-ruler-color');
        const v = s.telestration.rulerColor;
        if (rcInp) rcInp.value = v;
        const tt = window.app && window.app.telestrationTools;
        if (tt && typeof tt.setRulerColor === 'function') tt.setRulerColor(v);
      }
      const mcLabelGeom = getMapCore();
      if (mcLabelGeom && typeof mcLabelGeom.applyBasemapLabelOffsetsFromStory === 'function') {
        if (s.basemapLabelOffsets != null) {
          mcLabelGeom.applyBasemapLabelOffsetsFromStory(s.basemapLabelOffsets);
        } else if (typeof mcLabelGeom.clearBasemapLabelOffsets === 'function') {
          mcLabelGeom.clearBasemapLabelOffsets();
        }
      }
      if (window.countryHighlight && typeof window.countryHighlight.syncLandBordersStyle === 'function') window.countryHighlight.syncLandBordersStyle();
      if (typeof this._refreshLcpLabelRangeFills === 'function') this._refreshLcpLabelRangeFills();
      if (typeof this._updateSceneEditToolbarLock === 'function') this._updateSceneEditToolbarLock();
    };
    saveBasemapSettings = () => {
      try {
        localStorage.setItem(BASEMAP_SETTINGS_KEY, JSON.stringify(getBasemapSettingsFromUI()));
      } catch (_) {}
    };
    this._saveBasemapSettings = saveBasemapSettings;
    this._getBasemapSettingsFromUI = getBasemapSettingsFromUI;
    this._mergeBasemapLabelOffsetsIntoStorage = (offsets) => {
      try {
        const raw = localStorage.getItem(BASEMAP_SETTINGS_KEY);
        const prev = raw ? JSON.parse(raw) : {};
        const base = prev && typeof prev === 'object' ? prev : {};
        const mcM = getMapCore();
        const empty = !mcM || typeof mcM.isBasemapLabelOffsetsPayloadEmpty !== 'function' || mcM.isBasemapLabelOffsetsPayloadEmpty(offsets);
        const next = { ...base };
        if (empty) delete next.basemapLabelOffsets;
        else next.basemapLabelOffsets = offsets;
        localStorage.setItem(BASEMAP_SETTINGS_KEY, JSON.stringify(next));
      } catch (_) {}
    };
    this._reapplyBasemapLabelOffsetsFromStorage = (legacyLabels) => {
      const mcR = getMapCore();
      if (!mcR || typeof mcR.applyBasemapLabelOffsetsFromStory !== 'function') return;
      let payload;
      try {
        const raw = localStorage.getItem(BASEMAP_SETTINGS_KEY);
        if (raw) {
          const p = JSON.parse(raw);
          if (p && p.basemapLabelOffsets != null) payload = p.basemapLabelOffsets;
        }
      } catch (_) {}
      if (payload === undefined && legacyLabels && legacyLabels.basemapLabelOffsets != null) {
        payload = legacyLabels.basemapLabelOffsets;
        if (typeof this._mergeBasemapLabelOffsetsIntoStorage === 'function') {
          this._mergeBasemapLabelOffsetsIntoStorage(payload);
        }
      }
      mcR.applyBasemapLabelOffsetsFromStory(payload != null ? payload : {});
    };
    this._applyBasemapStyleFromStorage = (opts) => {
      try {
        const raw = localStorage.getItem(BASEMAP_SETTINGS_KEY);
        if (raw) {
          const s = JSON.parse(raw);
          if (s && typeof s === 'object') applyBasemapSettings(s, opts);
        }
      } catch (_) {}
    };

    // ── Country picker ─────────────────────────────────────────────────────
    const LS_CNTRY_KEY  = 'touch_country_picks';
    const searchEl      = document.getElementById('lcp-cntry-search');
    const suggestEl     = document.getElementById('lcp-cntry-suggestions');
    const chipsEl       = document.getElementById('lcp-cntry-chips');

    // Set of currently selected country names
    let selectedCountries = new Set();
    try {
      const raw = localStorage.getItem(LS_CNTRY_KEY);
      if (raw) selectedCountries = new Set(JSON.parse(raw));
    } catch (_) {}

    const applyCountryFilter = () => {
      const mc = getMapCore();
      if (mc && mc.setVisibleCountryNames) {
        mc.setVisibleCountryNames(selectedCountries.size ? new Set(selectedCountries) : null);
      }
      try { localStorage.setItem(LS_CNTRY_KEY, JSON.stringify([...selectedCountries])); } catch (_) {}
    };

    const renderChips = () => {
      if (!chipsEl) return;
      chipsEl.innerHTML = '';
      selectedCountries.forEach(name => {
        const chip = document.createElement('span');
        chip.className = 'lcp-chip';
        chip.innerHTML = name + '<button class="lcp-chip-x" aria-label="Remove">&#x2715;</button>';
        chip.querySelector('.lcp-chip-x').addEventListener('click', (e) => {
          e.stopPropagation();
          selectedCountries.delete(name);
          renderChips();
          applyCountryFilter();
        });
        chipsEl.appendChild(chip);
      });
    };

    const addCountry = (name) => {
      selectedCountries.add(name);
      renderChips();
      applyCountryFilter();
      if (searchEl) { searchEl.value = ''; }
      if (suggestEl) { suggestEl.innerHTML = ''; suggestEl.style.display = 'none'; }
    };

    const showSuggestions = (query) => {
      if (!suggestEl) return;
      const mc = getMapCore();
      const names = mc && mc.getCountryNames ? mc.getCountryNames() : [];
      const q = query.trim().toLowerCase();
      if (!q) { suggestEl.innerHTML = ''; suggestEl.style.display = 'none'; return; }
      const matches = names.filter(n => n.toLowerCase().includes(q) && !selectedCountries.has(n)).slice(0, 8);
      if (!matches.length) { suggestEl.innerHTML = ''; suggestEl.style.display = 'none'; return; }
      suggestEl.innerHTML = '';
      matches.forEach(name => {
        const item = document.createElement('div');
        item.className = 'lcp-suggest-item';
        item.textContent = name;
        item.addEventListener('mousedown', (e) => { e.preventDefault(); addCountry(name); });
        suggestEl.appendChild(item);
      });
      suggestEl.style.display = 'block';
    };

    if (searchEl) {
      searchEl.addEventListener('input', () => showSuggestions(searchEl.value));
      searchEl.addEventListener('blur',  () => setTimeout(() => { if (suggestEl) { suggestEl.innerHTML = ''; suggestEl.style.display = 'none'; } }, 150));
      searchEl.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { searchEl.value = ''; suggestEl && (suggestEl.style.display = 'none'); }
      });
    }

    // Start clean — no country picks on load. Presets restore via _setCountryPicks.
    selectedCountries.clear();
    renderChips();
    // applyCountryFilter(); — intentionally skipped on load

    // ── City picker ────────────────────────────────────────────────────────
    const LS_CITY_KEY   = 'touch_city_picks';
    const citySearchEl  = document.getElementById('lcp-city-search');
    const citySuggestEl = document.getElementById('lcp-city-suggestions');
    const cityChipsEl   = document.getElementById('lcp-city-chips');

    let selectedCities = new Set();
    try {
      const raw = localStorage.getItem(LS_CITY_KEY);
      if (raw) selectedCities = new Set(JSON.parse(raw));
    } catch (_) {}

    const applyCityFilter = () => {
      const mc = getMapCore();
      if (mc && mc.setVisibleCityNames) {
        mc.setVisibleCityNames(selectedCities.size ? new Set(selectedCities) : null);
      }
      try { localStorage.setItem(LS_CITY_KEY, JSON.stringify([...selectedCities])); } catch (_) {}
    };

    const renderCityChips = () => {
      if (!cityChipsEl) return;
      cityChipsEl.innerHTML = '';
      selectedCities.forEach(name => {
        const chip = document.createElement('span');
        chip.className = 'lcp-chip';
        chip.innerHTML = name + '<button class="lcp-chip-x" aria-label="Remove">&#x2715;</button>';
        chip.querySelector('.lcp-chip-x').addEventListener('click', (e) => {
          e.stopPropagation();
          selectedCities.delete(name);
          renderCityChips();
          applyCityFilter();
        });
        cityChipsEl.appendChild(chip);
      });
    };

    const addCity = (name) => {
      selectedCities.add(name);
      renderCityChips();
      applyCityFilter();
      if (citySearchEl) { citySearchEl.value = ''; }
      if (citySuggestEl) { citySuggestEl.innerHTML = ''; citySuggestEl.style.display = 'none'; }
    };

    let citySuggestReqSeq = 0;
    const renderCitySuggestions = (matches) => {
      if (!citySuggestEl) return;
      if (!matches.length) { citySuggestEl.innerHTML = ''; citySuggestEl.style.display = 'none'; return; }
      citySuggestEl.innerHTML = '';
      matches.forEach((row) => {
        const name = String((row && row.name) || '').trim();
        if (!name) return;
        const admin2 = String((row && row.admin2) || '').trim();
        const admin1 = String((row && row.admin1) || '').trim();
        const country = String((row && row.country) || '').trim();
        const suffix = [admin2, admin1, country].filter(Boolean).join(', ');
        const item = document.createElement('div');
        item.className = 'lcp-suggest-item';
        item.textContent = suffix ? (name + ', ' + suffix) : name;
        item.addEventListener('mousedown', (e) => { e.preventDefault(); addCity(name); });
        citySuggestEl.appendChild(item);
      });
      citySuggestEl.style.display = 'block';
    };
    const showCitySuggestions = async (query) => {
      if (!citySuggestEl) return;
      const qRaw = String(query || '').trim();
      const q = qRaw.toLowerCase();
      if (!q) { citySuggestEl.innerHTML = ''; citySuggestEl.style.display = 'none'; return; }

      // Local map-label names first (instant).
      const mc = getMapCore();
      const localEntries = (mc && typeof mc.getCityEntries === 'function') ? mc.getCityEntries() : [];
      const localNames = (!localEntries || !localEntries.length) && mc
        ? ((typeof mc.getCityNamesForSearch === 'function')
          ? mc.getCityNamesForSearch()
          : (mc.getCityNames ? mc.getCityNames() : []))
        : [];
      const combined = [];
      const seen = new Set();
      localEntries.forEach((row) => {
        const name = String((row && row.name) || '').trim();
        const nameEn = String((row && row.nameEn) || name).trim();
        const hit = name && (name.toLowerCase().includes(q) || nameEn.toLowerCase().includes(q));
        if (!name || selectedCities.has(name) || !hit) return;
        const existingIdx = combined.findIndex((x) => x && x.name === name);
        if (existingIdx >= 0) {
          const existing = combined[existingIdx];
          if (!existing.admin2) existing.admin2 = String((row && row.admin2) || '').trim();
          if (!existing.admin1) existing.admin1 = String((row && row.admin1) || '').trim();
          if (!existing.country) existing.country = String((row && row.country) || '').trim();
          return;
        }
        seen.add(name);
        combined.push({
          name,
          admin2: String((row && row.admin2) || '').trim(),
          admin1: String((row && row.admin1) || '').trim(),
          country: String((row && row.country) || '').trim()
        });
      });
      localNames.forEach((n) => {
        const name = String(n || '').trim();
        if (!name || selectedCities.has(name) || !name.toLowerCase().includes(q) || seen.has(name)) return;
        seen.add(name);
        combined.push({ name, admin2: '', admin1: '', country: '' });
      });
      renderCitySuggestions(combined.slice(0, 10));

      // Broader global lookup for smaller/alias names.
      const reqId = ++citySuggestReqSeq;
      try {
        const i18n = window.TOUCH_I18N;
        const mapLang = (i18n && typeof i18n.getMapLang === 'function') ? i18n.getMapLang() : 'en';
        const queryUsesArabicScript = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(qRaw);
        const geoLang = queryUsesArabicScript ? 'ar' : (mapLang === 'ar' ? 'ar' : 'en');
        const resp = await fetch('/api/cities/search?q=' + encodeURIComponent(qRaw) + '&limit=20&lang=' + encodeURIComponent(geoLang), { cache: 'no-store' });
        const data = await resp.json();
        if (reqId !== citySuggestReqSeq) return; // stale response
        const list = (data && Array.isArray(data.cities)) ? data.cities : [];
        list.forEach((row) => {
          const name = String((row && row.name) || '').trim();
          if (!name || selectedCities.has(name)) return;
          const existingIdx = combined.findIndex((x) => x && x.name === name);
          if (existingIdx >= 0) {
            const existing = combined[existingIdx];
            if (!existing.admin2) existing.admin2 = String((row && row.admin2) || '').trim();
            if (!existing.admin1) existing.admin1 = String((row && row.admin1) || '').trim();
            if (!existing.country) existing.country = String((row && row.country) || '').trim();
            return;
          }
          seen.add(name);
          combined.push({
            name,
            admin2: String((row && row.admin2) || '').trim(),
            admin1: String((row && row.admin1) || '').trim(),
            country: String((row && row.country) || '').trim()
          });
        });
        renderCitySuggestions(combined.slice(0, 20));
      } catch (_) {
        // Keep local suggestions if remote lookup fails.
      }
    };

    if (citySearchEl) {
      citySearchEl.addEventListener('input',   () => showCitySuggestions(citySearchEl.value));
      citySearchEl.addEventListener('blur',    () => setTimeout(() => { if (citySuggestEl) { citySuggestEl.innerHTML = ''; citySuggestEl.style.display = 'none'; } }, 150));
      citySearchEl.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { citySearchEl.value = ''; citySuggestEl && (citySuggestEl.style.display = 'none'); }
      });
    }

    // Expose helpers for preset save/restore
    this._getCityPicks    = () => new Set(selectedCities);
    this._setCityPicks    = (names) => {
      selectedCities = new Set(names || []);
      renderCityChips();
      applyCityFilter();
      try { localStorage.setItem(LS_CITY_KEY, JSON.stringify([...selectedCities])); } catch (_) {}
    };
    // Also expose country picks helpers
    this._getCountryPicks = () => new Set(selectedCountries);
    this._setCountryPicks = (names) => {
      selectedCountries = new Set(names || []);
      renderChips();
      applyCountryFilter();
      try { localStorage.setItem(LS_CNTRY_KEY, JSON.stringify([...selectedCountries])); } catch (_) {}
    };

    // Start clean — no city picks on load. Presets restore via _setCityPicks.
    selectedCities.clear();
    renderCityChips();
    // applyCityFilter(); — intentionally skipped on load

    // ── Panel open / close ─────────────────────────────────────────────────
    const btn   = document.getElementById('label-colors-btn');
    const panel = document.getElementById('label-colors-panel');
    const close = document.getElementById('label-colors-close');
    const reset = document.getElementById('lcp-reset');

    btn   && btn.addEventListener('click',   () => {
      panel.classList.toggle('lcp-open');
      const nowOpen = panel.classList.contains('lcp-open');
      btn.classList.toggle('lcp-active', nowOpen);
      if (nowOpen) {
        this.updateLabelPanelPosition();
        // Close other panels
        const msPanel = document.getElementById('ch-panel');
        const msBtn   = document.getElementById('map-style-btn');
        msPanel && msPanel.classList.remove('ch-panel--open');
        msBtn   && msBtn.classList.remove('ms-active');
        const poiPanel2 = document.getElementById('poi-panel');
        const poiBtn2   = document.getElementById('poi-btn');
        poiPanel2 && poiPanel2.classList.remove('poi-panel--open');
        poiBtn2   && poiBtn2.classList.remove('poi-active');
      }
    });
    close && close.addEventListener('click', () => { panel.classList.remove('lcp-open'); btn && btn.classList.remove('lcp-active'); });

    reset && reset.addEventListener('click', () => {
      applyBasemapSettings(getDefaultBasemapSettings());
      saveBasemapSettings();
      if (typeof this._resetPresetMotionControlsToDefaults === 'function') this._resetPresetMotionControlsToDefaults();
      selectedCountries.clear();
      renderChips();
      applyCountryFilter();
      selectedCities.clear();
      renderCityChips();
      applyCityFilter();
      try { localStorage.removeItem('touch_build_label_pill_padding'); } catch (_) {}
      const sm = window.storyManager;
      if (sm && typeof sm.resetLabelStyleDefaultsToBuiltIn === 'function') {
        sm.resetLabelStyleDefaultsToBuiltIn();
      }
      if (typeof this._syncMarkerAndLabelStylesUI === 'function') this._syncMarkerAndLabelStylesUI();
    });

    document.addEventListener('click', e => {
      if (panel && panel.classList.contains('lcp-open') &&
          !panel.contains(e.target) && e.target !== btn) {
        panel.classList.remove('lcp-open');
      }
    });

    // ── Basemap templates: DB + signed in → shared list (apply any; delete own only) + localStorage fallback
    const BASEMAP_TEMPLATES_KEY = 'touch_basemap_templates';
    const PRESET_MOTION_LS_KEYS = [
      'touch_preset_fly_use_fixed', 'touch_preset_fly_duration_sec', 'touch_preset_fly_variable_mult',
      'touch_preset_scene_transition_speed_pct',
      'touch_preset_zoomout_enabled', 'touch_preset_zoomout_mode', 'touch_preset_zoomout_country_zoom',
      'touch_preset_min_wide_zoom', 'touch_preset_zoomout_stage1_ratio', 'touch_preset_zoomout_fadein_lead_ms',
      'touch_preset_cam_out_pct', 'touch_preset_cam_travel_pct', 'touch_preset_cam_in_pct',
      'touch_transition_effect', 'touch_preset_fade_out_ms', 'touch_preset_fade_in_ms', 'touch_preset_markers_fade_parallel'
    ];
    const deepClone = (o) => {
      try { return JSON.parse(JSON.stringify(o)); } catch (_) { return o; }
    };
    const useBasemapTemplatesApi = () => !!(window.__touchStoriesUseDatabase && window.__touchAuthenticated);
    /** True when Node did not mount basemap-templates (old deploy, wrong proxy) or DB mode is off. */
    const basemapTemplatesApiUnreachable = (status) => status === 404 || status === 503 || status === 502;
    const loadBasemapTemplatesFromStorage = () => {
      try {
        const raw = localStorage.getItem(BASEMAP_TEMPLATES_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr : [];
      } catch (_) {
        return [];
      }
    };
    const saveBasemapTemplatesToStorage = (arr) => {
      try { localStorage.setItem(BASEMAP_TEMPLATES_KEY, JSON.stringify(arr)); } catch (_) {}
    };
    let basemapTemplatesCache = loadBasemapTemplatesFromStorage().map((t) => (t && typeof t === 'object' ? { ...t, isMine: true } : t));
    const mergeBasemapForTemplateApply = (curUi, savedData, inc) => {
      const def = getDefaultBasemapSettings();
      const cur = { ...def, ...curUi };
      const sav = { ...def, ...(savedData && typeof savedData === 'object' ? savedData : {}) };
      const out = deepClone(cur);
      if (!inc) return out;
      if (inc.basemapType && sav.basemap && sav.basemap.type != null) {
        out.basemap = { ...out.basemap, type: sav.basemap.type };
        if (Object.prototype.hasOwnProperty.call(sav.basemap, 'globeProjection')) {
          out.basemap.globeProjection = !!sav.basemap.globeProjection;
        }
      }
      if (inc.mapAppearance && sav.basemap) {
        out.basemap.grayscale = sav.basemap.grayscale;
        out.basemap.grayscaleAmount = sav.basemap.grayscaleAmount;
        out.basemap.brightness = sav.basemap.brightness;
      }
      if (inc.extendedBasemap) {
        ['labelColors', 'countryNames', 'capitalNames', 'cityLabels', 'seaLabels', 'landBorders', 'coastlines', 'customMapLabels', 'telestration', 'regions'].forEach((k) => {
          if (sav[k] !== undefined) out[k] = deepClone(sav[k]);
        });
        if (sav.basemapLabelOffsets !== undefined) {
          if (sav.basemapLabelOffsets == null) delete out.basemapLabelOffsets;
          else out.basemapLabelOffsets = deepClone(sav.basemapLabelOffsets);
        }
      }
      return out;
    };
    const captureBasemapTemplatePayload = () => {
      const sm = window.storyManager;
      const presetMotion = {};
      PRESET_MOTION_LS_KEYS.forEach((k) => {
        try {
          const v = localStorage.getItem(k);
          if (v != null) presetMotion[k] = v;
        } catch (_) {}
      });
      const zWideCb = document.getElementById('preset-zoomout-first-cb');
      if (zWideCb) {
        presetMotion.touch_preset_zoomout_enabled = zWideCb.checked ? 'true' : 'false';
      }
      return {
        basemapSettings: getBasemapSettingsFromUI(),
        markerLabelDefaults: sm && sm.getMarkerLabelDefaults ? deepClone(sm.getMarkerLabelDefaults()) : null,
        textLabelDefaults: sm && sm.getTextLabelDefaults ? deepClone(sm.getTextLabelDefaults()) : null,
        lockStoryBasemap: !!document.getElementById('scene-lock-story-basemap-cb')?.checked,
        maxScenesPerStory: Math.max(2, Math.min(12, parseInt(document.getElementById('scene-max-scenes-per-story')?.value, 10) || 12)),
        presetMotion
      };
    };
    const readIncludeFromModal = () => ({
      basemapType: !!document.getElementById('scene-basemap-tpl-inc-type')?.checked,
      mapAppearance: !!document.getElementById('scene-basemap-tpl-inc-appearance')?.checked,
      extendedBasemap: !!document.getElementById('scene-basemap-tpl-inc-extended')?.checked,
      markerGraphics: !!document.getElementById('scene-basemap-tpl-inc-marker-graphics')?.checked,
      markerBuildDefaults: !!document.getElementById('scene-basemap-tpl-inc-marker-build')?.checked,
      textLabelDefaults: !!document.getElementById('scene-basemap-tpl-inc-text-labels')?.checked,
      lockStoryBasemap: !!document.getElementById('scene-basemap-tpl-inc-lock')?.checked,
      maxScenesPerStory: !!document.getElementById('scene-basemap-tpl-inc-max-scenes')?.checked,
      presetMotion: !!document.getElementById('scene-basemap-tpl-inc-preset-motion')?.checked
    });
    const readSharedFromModal = () => !!document.getElementById('scene-basemap-tpl-shared')?.checked;
    const applyIncludeToModalCheckboxes = (inc) => {
      if (!inc || typeof inc !== 'object') return;
      const setCb = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.checked = !!v;
      };
      setCb('scene-basemap-tpl-inc-type', inc.basemapType);
      setCb('scene-basemap-tpl-inc-appearance', inc.mapAppearance);
      setCb('scene-basemap-tpl-inc-extended', inc.extendedBasemap);
      setCb('scene-basemap-tpl-inc-marker-graphics', inc.markerGraphics);
      setCb('scene-basemap-tpl-inc-marker-build', inc.markerBuildDefaults);
      setCb('scene-basemap-tpl-inc-text-labels', inc.textLabelDefaults);
      setCb('scene-basemap-tpl-inc-lock', inc.lockStoryBasemap);
      setCb('scene-basemap-tpl-inc-max-scenes', inc.maxScenesPerStory);
      setCb('scene-basemap-tpl-inc-preset-motion', inc.presetMotion);
    };
    const applyBasemapTemplate = (tpl) => {
      if (!tpl || tpl.schemaVersion !== 1 || !tpl.data || typeof tpl.data !== 'object') return false;
      const inc = tpl.include && typeof tpl.include === 'object' ? tpl.include : {};
      const data = tpl.data;
      const sm = window.storyManager;
      if (inc.basemapType || inc.mapAppearance || inc.extendedBasemap) {
        const cur = getBasemapSettingsFromUI();
        const merged = mergeBasemapForTemplateApply(cur, data.basemapSettings, inc);
        applyBasemapSettings(merged);
        saveBasemapSettings();
      }
      if (sm && data.markerLabelDefaults && typeof data.markerLabelDefaults === 'object') {
        if (inc.markerBuildDefaults) {
          sm.setMarkerLabelDefaults(deepClone(data.markerLabelDefaults));
        } else if (inc.markerGraphics) {
          const curDef = sm.getMarkerLabelDefaults ? sm.getMarkerLabelDefaults() : {};
          const sav = data.markerLabelDefaults;
          sm.setMarkerLabelDefaults({
            ...curDef,
            graphicsOpacityPct: sav.graphicsOpacityPct != null ? sav.graphicsOpacityPct : curDef.graphicsOpacityPct,
            graphicsOpacityTargets: {
              ...(curDef.graphicsOpacityTargets && typeof curDef.graphicsOpacityTargets === 'object' ? curDef.graphicsOpacityTargets : {}),
              ...(sav.graphicsOpacityTargets && typeof sav.graphicsOpacityTargets === 'object' ? sav.graphicsOpacityTargets : {})
            }
          });
        }
        if (inc.markerGraphics || inc.markerBuildDefaults) {
          if (typeof sm.applyMarkerLabelDefaultsToAppliedMarkers === 'function') sm.applyMarkerLabelDefaultsToAppliedMarkers();
          if (typeof sm.refreshAppliedTextMarkerIcons === 'function') sm.refreshAppliedTextMarkerIcons();
          if (typeof this._syncMarkerAndLabelStylesUI === 'function') this._syncMarkerAndLabelStylesUI();
          if (typeof this._pmRenderDraftMarkers === 'function') this._pmRenderDraftMarkers();
        }
      }
      if (sm && inc.textLabelDefaults && data.textLabelDefaults && typeof data.textLabelDefaults === 'object') {
        sm.setTextLabelDefaults(deepClone(data.textLabelDefaults));
        if (typeof sm.applyTextLabelDefaultsToAppliedMarkers === 'function') sm.applyTextLabelDefaultsToAppliedMarkers();
        if (typeof this._syncMarkerAndLabelStylesUI === 'function') this._syncMarkerAndLabelStylesUI();
        if (typeof this._pmRenderDraftMarkers === 'function') this._pmRenderDraftMarkers();
      }
      if (inc.lockStoryBasemap && data.lockStoryBasemap !== undefined) {
        const cbLock = document.getElementById('scene-lock-story-basemap-cb');
        if (cbLock) {
          cbLock.checked = !!data.lockStoryBasemap;
          try { localStorage.setItem('touch_story_basemap_lock', cbLock.checked ? 'true' : 'false'); } catch (_) {}
        }
      }
      if (inc.maxScenesPerStory && data.maxScenesPerStory != null) {
        const inpMs = document.getElementById('scene-max-scenes-per-story');
        const n = Math.max(2, Math.min(12, Number(data.maxScenesPerStory) || 12));
        if (inpMs) {
          inpMs.value = String(n);
          inpMs.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
      if (inc.presetMotion && data.presetMotion && typeof data.presetMotion === 'object') {
        Object.entries(data.presetMotion).forEach(([k, v]) => {
          try { if (v != null) localStorage.setItem(k, String(v)); } catch (_) {}
        });
        if (typeof this._syncPresetMotionUiFromLocalStorage === 'function') this._syncPresetMotionUiFromLocalStorage();
      }
      return true;
    };
    const tplSelect = document.getElementById('scene-basemap-template-select');
    const tplModal = document.getElementById('scene-basemap-template-modal');
    const tplNameInp = document.getElementById('scene-basemap-template-name');
    const tplModalTitleEl = document.getElementById('scene-basemap-template-modal-title');
    const tplModalConfirmBtn = document.getElementById('scene-basemap-template-modal-confirm');
    const tplSharedWrap = document.getElementById('scene-basemap-template-shared-wrap');
    const tplBtnSave = document.getElementById('scene-basemap-template-save');
    const tplBtnDelete = document.getElementById('scene-basemap-template-delete');
    const tplBtnDuplicate = document.getElementById('scene-basemap-template-duplicate');
    let templateModalDuplicateSource = null;
    let templateModalUpdateId = null;
    const tplT = (k, fb) => {
      const i18n = window.TOUCH_I18N;
      return (i18n && typeof i18n.t === 'function') ? i18n.t(k) : fb;
    };
    const syncTplSharedWrapVisibility = () => {
      if (tplSharedWrap) tplSharedWrap.hidden = !useBasemapTemplatesApi();
    };
    const resetTplModalChrome = () => {
      templateModalDuplicateSource = null;
      templateModalUpdateId = null;
      if (tplNameInp) {
        tplNameInp.readOnly = false;
        tplNameInp.classList.remove('scene-basemap-template-modal__input--readonly');
      }
      if (tplModalConfirmBtn) {
        tplModalConfirmBtn.textContent = tplT('basemapTemplateModalConfirm', 'Save template');
      }
    };
    const openTplModalNew = () => {
      resetTplModalChrome();
      if (tplModalTitleEl) tplModalTitleEl.textContent = tplT('basemapTemplateModalTitle', 'Save basemap template');
      if (!tplModal || !tplNameInp) return;
      tplNameInp.value = '';
      const sh = document.getElementById('scene-basemap-tpl-shared');
      if (sh) sh.checked = false;
      syncTplSharedWrapVisibility();
      tplModal.hidden = false;
      tplNameInp.focus();
    };
    const openTplModalUpdate = () => {
      const sel = getSelectedTemplate();
      if (!sel || !templateIsMine(sel)) return;
      resetTplModalChrome();
      templateModalUpdateId = sel.id;
      if (tplModalTitleEl) tplModalTitleEl.textContent = tplT('basemapTemplateUpdateModalTitle', 'Update basemap template');
      if (!tplModal || !tplNameInp) return;
      tplNameInp.value = String(sel.name || '').trim();
      tplNameInp.readOnly = true;
      tplNameInp.classList.add('scene-basemap-template-modal__input--readonly');
      applyIncludeToModalCheckboxes(sel.include || {});
      const sh = document.getElementById('scene-basemap-tpl-shared');
      if (sh) sh.checked = !!sel.isShared;
      if (tplModalConfirmBtn) tplModalConfirmBtn.textContent = tplT('basemapTemplateModalUpdate', 'Update template');
      syncTplSharedWrapVisibility();
      tplModal.hidden = false;
    };
    const openTplModalDuplicateFrom = (srcTpl) => {
      if (!srcTpl || !srcTpl.data) return;
      resetTplModalChrome();
      templateModalDuplicateSource = srcTpl;
      if (tplModalTitleEl) tplModalTitleEl.textContent = tplT('basemapTemplateDuplicateModalTitle', 'Save a copy to my templates');
      if (!tplModal || !tplNameInp) return;
      tplNameInp.value = '';
      applyIncludeToModalCheckboxes(srcTpl.include || {});
      const sh = document.getElementById('scene-basemap-tpl-shared');
      if (sh) sh.checked = false;
      syncTplSharedWrapVisibility();
      tplModal.hidden = false;
      tplNameInp.focus();
    };
    const closeTplModal = () => {
      resetTplModalChrome();
      if (tplModal) tplModal.hidden = true;
    };
    const templateIsMine = (t) => {
      if (!t) return false;
      if (!useBasemapTemplatesApi()) return true;
      return t.isMine === true;
    };
    const getSelectedTemplate = () => {
      const id = tplSelect && tplSelect.value;
      if (!id) return null;
      return basemapTemplatesCache.find((x) => x && x.id === id) || null;
    };
    const syncBasemapTemplateActionButtons = () => {
      const sel = getSelectedTemplate();
      const hasSel = !!sel;
      if (tplBtnDuplicate) tplBtnDuplicate.disabled = !hasSel;
      if (tplBtnDelete) tplBtnDelete.disabled = !hasSel || !templateIsMine(sel);
      if (tplBtnSave) {
        tplBtnSave.disabled = !!(useBasemapTemplatesApi() && hasSel && !templateIsMine(sel));
      }
    };
    const refreshBasemapTemplateSelect = () => {
      if (!tplSelect) return;
      const prev = tplSelect.value;
      tplSelect.innerHTML = '';
      const opt0 = document.createElement('option');
      opt0.value = '';
      const i18n = window.TOUCH_I18N;
      const pickPh = (i18n && i18n.t) ? i18n.t('basemapTemplatePick') : 'Select template…';
      opt0.textContent = pickPh;
      tplSelect.appendChild(opt0);
      basemapTemplatesCache.forEach((t) => {
        if (!t || !t.id) return;
        const o = document.createElement('option');
        o.value = t.id;
        const nm = (t.name && String(t.name).trim()) || t.id;
        const mine = templateIsMine(t);
        const owner = String(t.ownerLabel || '').trim();
        o.textContent = (!useBasemapTemplatesApi() || mine || !owner) ? nm : (nm + ' · ' + owner);
        tplSelect.appendChild(o);
      });
      if (prev && [...tplSelect.options].some((o) => o.value === prev)) tplSelect.value = prev;
      syncBasemapTemplateActionButtons();
    };
    const reloadBasemapTemplatesFromServerOrLocal = async () => {
      if (useBasemapTemplatesApi()) {
        try {
          const r = await fetch('/api/user/basemap-templates', { credentials: 'same-origin', cache: 'no-store' });
          const j = await r.json().catch(() => ({}));
          if (r.ok && j.templates && Array.isArray(j.templates)) {
            basemapTemplatesCache = j.templates.filter((t) => t && t.id && t.schemaVersion === 1 && t.data);
            refreshBasemapTemplateSelect();
            return;
          }
        } catch (_) {}
      }
      basemapTemplatesCache = loadBasemapTemplatesFromStorage().map((t) => (t && typeof t === 'object' ? { ...t, isMine: true } : t));
      refreshBasemapTemplateSelect();
    };
    refreshBasemapTemplateSelect();
    document.getElementById('scene-basemap-template-apply')?.addEventListener('click', () => {
      const t = getSelectedTemplate();
      if (!t) return;
      applyBasemapTemplate(t);
    });
    document.getElementById('scene-basemap-template-save')?.addEventListener('click', () => {
      if (useBasemapTemplatesApi()) {
        const sel = getSelectedTemplate();
        if (sel && templateIsMine(sel)) {
          openTplModalUpdate();
          return;
        }
      }
      openTplModalNew();
    });
    document.getElementById('scene-basemap-template-duplicate')?.addEventListener('click', () => {
      openTplModalDuplicateFrom(getSelectedTemplate());
    });
    tplSelect?.addEventListener('change', () => syncBasemapTemplateActionButtons());
    document.getElementById('scene-basemap-template-modal-cancel')?.addEventListener('click', () => closeTplModal());
    document.getElementById('scene-basemap-template-modal-backdrop')?.addEventListener('click', () => closeTplModal());
    document.getElementById('scene-basemap-template-modal-confirm')?.addEventListener('click', async () => {
      const updateId = templateModalUpdateId;
      const dupSrc = templateModalDuplicateSource;
      const name = (tplNameInp && tplNameInp.value || '').trim();
      if (!name) return;
      const include = readIncludeFromModal();
      const isShared = readSharedFromModal();
      const data = dupSrc && dupSrc.data
        ? deepClone(dupSrc.data)
        : captureBasemapTemplatePayload();
      if (useBasemapTemplatesApi()) {
        let savedOnServer = false;
        try {
          const url = updateId
            ? ('/api/user/basemap-templates/' + encodeURIComponent(updateId))
            : '/api/user/basemap-templates';
          const method = updateId ? 'PUT' : 'POST';
          const r = await fetch(url, {
            method,
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, schemaVersion: 1, include, data, isShared })
          });
          const j = await r.json().catch(() => ({}));
          if (r.ok && j.template && j.template.id) {
            await reloadBasemapTemplatesFromServerOrLocal();
            if (tplSelect) tplSelect.value = j.template.id;
            closeTplModal();
            savedOnServer = true;
          } else if (basemapTemplatesApiUnreachable(r.status)) {
            const i18n = window.TOUCH_I18N;
            const msg = (i18n && i18n.t)
              ? i18n.t('basemapTemplateSaveFallbackLocal')
              : ('Could not save to the server (HTTP ' + r.status + '). Saving on this device only. '
                + 'Redeploy the app server with the latest code, or fix the proxy so /api/user/basemap-templates reaches Node.js.');
            window.alert(msg);
            if (updateId) {
              const idx = basemapTemplatesCache.findIndex((x) => x && x.id === updateId);
              if (idx >= 0) {
                basemapTemplatesCache[idx] = {
                  ...basemapTemplatesCache[idx],
                  name,
                  include,
                  data,
                  isShared,
                  isMine: true
                };
                saveBasemapTemplatesToStorage(basemapTemplatesCache);
                refreshBasemapTemplateSelect();
                if (tplSelect) tplSelect.value = updateId;
                closeTplModal();
                return;
              }
            }
          } else {
            const err = (j && j.error) ? String(j.error) : ('HTTP ' + r.status);
            window.alert(err);
            return;
          }
        } catch (e) {
          window.alert('Could not save template.');
          return;
        }
        if (savedOnServer) return;
      }
      if (updateId && !dupSrc) {
        const idx = basemapTemplatesCache.findIndex((x) => x && x.id === updateId);
        if (idx >= 0) {
          basemapTemplatesCache[idx] = {
            ...basemapTemplatesCache[idx],
            name,
            include,
            data,
            isShared,
            isMine: true
          };
          saveBasemapTemplatesToStorage(basemapTemplatesCache);
          refreshBasemapTemplateSelect();
          if (tplSelect) tplSelect.value = updateId;
          closeTplModal();
          return;
        }
      }
      const id = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : ('tpl_' + Date.now() + '_' + Math.random().toString(16).slice(2));
      const tpl = {
        schemaVersion: 1,
        id,
        name,
        createdAt: new Date().toISOString(),
        include,
        data,
        isShared,
        isMine: true
      };
      basemapTemplatesCache = [...basemapTemplatesCache, tpl];
      saveBasemapTemplatesToStorage(basemapTemplatesCache);
      refreshBasemapTemplateSelect();
      if (tplSelect) tplSelect.value = id;
      closeTplModal();
    });
    document.getElementById('scene-basemap-template-delete')?.addEventListener('click', async () => {
      const id = tplSelect && tplSelect.value;
      if (!id) return;
      if (useBasemapTemplatesApi()) {
        try {
          const r = await fetch('/api/user/basemap-templates/' + encodeURIComponent(id), {
            method: 'DELETE',
            credentials: 'same-origin'
          });
          if (r.ok) {
            await reloadBasemapTemplatesFromServerOrLocal();
            return;
          }
          if (basemapTemplatesApiUnreachable(r.status)) {
            basemapTemplatesCache = basemapTemplatesCache.filter((x) => x && x.id !== id);
            saveBasemapTemplatesToStorage(basemapTemplatesCache);
            refreshBasemapTemplateSelect();
            const i18n = window.TOUCH_I18N;
            const msg = (i18n && i18n.t)
              ? i18n.t('basemapTemplateDeleteFallbackLocal')
              : ('Server could not delete the template (HTTP ' + r.status + '). Removed from this device if it was stored here.');
            window.alert(msg);
            return;
          }
          const j = await r.json().catch(() => ({}));
          window.alert((j && j.error) ? String(j.error) : ('HTTP ' + r.status));
        } catch (_) {
          window.alert('Could not delete template.');
        }
        return;
      }
      basemapTemplatesCache = basemapTemplatesCache.filter((x) => x && x.id !== id);
      saveBasemapTemplatesToStorage(basemapTemplatesCache);
      refreshBasemapTemplateSelect();
    });
    this._applyBasemapTemplate = applyBasemapTemplate;
    this._refreshBasemapTemplateSelect = refreshBasemapTemplateSelect;
    this._reloadBasemapTemplatesFromServerOrLocal = reloadBasemapTemplatesFromServerOrLocal;
    window.addEventListener('touch-language-changed', () => refreshBasemapTemplateSelect());

    this._refreshLcpLabelRangeFills = () => {
      const lcp = document.getElementById('label-colors-panel');
      if (!lcp || typeof this._refreshScenePanelRangeFill !== 'function') return;
      lcp.querySelectorAll('input[type="range"]').forEach((inp) => this._refreshScenePanelRangeFill(inp));
    };
    setTimeout(() => {
      if (typeof this._refreshLcpLabelRangeFills === 'function') this._refreshLcpLabelRangeFills();
      if (typeof this._reloadBasemapTemplatesFromServerOrLocal === 'function') {
        this._reloadBasemapTemplatesFromServerOrLocal().catch(() => {});
      }
    }, 0);
  }

  setupDraggableToolbar() {
    const toolbar = document.getElementById('broadcast-toolbar');
    if (!toolbar) {
      window.logger.error('system', 'Toolbar element not found!');
      return;
    }
    
    // Initialize color picker position relative to toolbar
    this.initializeColorPickerPosition();

    // Initialize flag picker position relative to toolbar
    this.initializeFlagPickerPosition();
    
    // Initialize radar picker position relative to toolbar
    this.initializeRadarPickerPosition();
    // Initialize vessel picker position relative to toolbar
    this.initializeVesselPickerPosition();

    if (typeof window.TOUCH_relocateZoomForToolbarLayout === 'function') {
      window.TOUCH_relocateZoomForToolbarLayout();
    }
    
    // Initialize zoom controls position and events
    this.initializeZoomControlsPosition();
    this.initializeZoomControls();

    // Second pass after layout/fonts without a visible 200ms jump; keeps alignment if toolbar height shifts
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        this.updateZoomControlsPosition();
        window.logger && window.logger.log('🔍 Controls re-positioned after layout', 'system');
      });
    });

    if (typeof ResizeObserver === 'function') {
      if (this._toolbarZoomResizeObserver) {
        try {
          this._toolbarZoomResizeObserver.disconnect();
        } catch (_) {}
      }
      let zoomRoRaf = null;
      this._toolbarZoomResizeObserver = new ResizeObserver(() => {
        if (zoomRoRaf) cancelAnimationFrame(zoomRoRaf);
        zoomRoRaf = requestAnimationFrame(() => {
          zoomRoRaf = null;
          this.updateZoomControlsPosition();
          this.updateVesselPickerPosition();
        });
      });
      try {
        this._toolbarZoomResizeObserver.observe(toolbar);
      } catch (_) {}
    }
    
    let dragging = false, startX, startY, origX, origY;
    let animationId;
    let touchMoveHandler, touchEndHandler; // Store handlers for removal
    
    // Touch events for multitouch displays - optimized for performance
    this.addTouchEvent(toolbar, 'touchstart', (e) => {
      if (document.documentElement.classList.contains('touch-toolbar-layout-modular')) return;
      if (e.touches.length !== 1) return;
      // Don't start drag when touch is on a button/control (same as mousedown) — prevents toolbar following finger after tapping a preset/button
      const target = e.target && e.target.closest ? e.target.closest('button, input, select, a, label') : null;
      if (target) return;
      e.preventDefault();
      e.stopPropagation();
      dragging = true;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      const rect = toolbar.getBoundingClientRect();
      origX = rect.left;
      origY = rect.top;
      toolbar.style.transition = 'none';
      toolbar.style.cursor = 'grabbing';
      // Close label panel on drag
      document.getElementById('label-colors-panel')?.classList.remove('lcp-open');
      document.getElementById('label-colors-btn')?.classList.remove('lcp-active');
      
      // Only add document listeners when actually dragging (performance optimization)
      touchMoveHandler = (e) => {
        if (!dragging || e.touches.length !== 1) return;
        e.preventDefault();
        e.stopPropagation();
        
        const dx = e.touches[0].clientX - startX;
        const dy = e.touches[0].clientY - startY;
        
        // Use requestAnimationFrame for smooth movement
        cancelAnimationFrame(animationId);
        animationId = requestAnimationFrame(() => {
          // Move toolbar
          toolbar.style.left = (origX + dx) + 'px';
          toolbar.style.top = (origY + dy) + 'px';
          
          // Move color picker to stay in sync with proper gap
          const colorPicker = document.getElementById('color-picker');
          if (colorPicker) this.updateColorPickerPosition(origX + dx, origY + dy);

          // Move flag picker to stay in sync with proper gap
          const flagPicker = document.getElementById('flag-picker');
          if (flagPicker) {
            this.updateFlagPickerPosition(origX + dx, origY + dy);
          }
          
          // Move radar picker to stay in sync with proper gap
          const radarPicker = document.getElementById('radar-picker');
          if (radarPicker) {
            this.updateRadarPickerPosition(origX + dx, origY + dy);
          }
          const vesselPicker = document.getElementById('vessel-picker');
          if (vesselPicker) {
            this.updateVesselPickerPosition(origX + dx, origY + dy);
          }
          
          // Move zoom controls to stay in sync with proper gap
          const zoomControls = document.getElementById('zoom-controls');
          if (zoomControls) {
            this.updateZoomControlsPosition(origX + dx, origY + dy);
          }
        });
      };
      
      touchEndHandler = (e) => {
        if (dragging) {
          dragging = false;
          toolbar.style.transition = 'transform 0.1s ease-out';
          toolbar.style.cursor = 'grab';
          
          // Clean up document listeners (performance optimization)
          if (touchMoveHandler) {
            document.removeEventListener('touchmove', touchMoveHandler);
            document.removeEventListener('touchend', touchEndHandler);
          }
        }
      };
      
      // Add document listeners only when dragging starts
      document.addEventListener('touchmove', touchMoveHandler, { passive: false });
      document.addEventListener('touchend', touchEndHandler, { passive: false });
    });
    
    // Fallback mouse events (for development)
    toolbar.addEventListener('mousedown', (e) => {
      if (document.documentElement.classList.contains('touch-toolbar-layout-modular')) return;
      if (e.target.closest('button, input, select, a, label')) return;
      e.preventDefault();
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      const rect = toolbar.getBoundingClientRect();
      origX = rect.left;
      origY = rect.top;
      toolbar.style.transition = 'none';
      toolbar.style.cursor = 'grabbing';
    });
    
    document.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      e.preventDefault();
      let dx = e.clientX - startX;
      let dy = e.clientY - startY;
      
      // Use requestAnimationFrame for smooth movement
      cancelAnimationFrame(animationId);
      animationId = requestAnimationFrame(() => {
        // Move toolbar
        toolbar.style.left = (origX + dx) + 'px';
        toolbar.style.top = (origY + dy) + 'px';
        
        // Move color picker to stay in sync with proper gap
        const colorPicker = document.getElementById('color-picker');
        if (colorPicker) this.updateColorPickerPosition(origX + dx, origY + dy);

        // Move flag picker to stay in sync with proper gap
        const flagPicker = document.getElementById('flag-picker');
        if (flagPicker) {
          this.updateFlagPickerPosition(origX + dx, origY + dy);
        }
        
        // Move radar picker to stay in sync with proper gap
        const radarPicker = document.getElementById('radar-picker');
        if (radarPicker) {
          this.updateRadarPickerPosition(origX + dx, origY + dy);
        }
        const vesselPicker = document.getElementById('vessel-picker');
        if (vesselPicker) {
          this.updateVesselPickerPosition(origX + dx, origY + dy);
        }
        
        // Move zoom controls to stay in sync with proper gap
        const zoomControls = document.getElementById('zoom-controls');
        if (zoomControls) {
          this.updateZoomControlsPosition(origX + dx, origY + dy);
        }
      });
    });
    
    document.addEventListener('mouseup', () => {
      if (dragging) {
        dragging = false;
        toolbar.style.transition = 'transform 0.1s ease-out';
        toolbar.style.cursor = 'grab';
      }
    });
    
    // Set initial cursor style
    toolbar.style.cursor = 'grab';
  }

  /**
   * Modular markers/SCENES panels used to be draggable (grip + localStorage). That flow left panels
   * floating off-screen or invisible on touch until site data was cleared. Drag was removed; strip any
   * leftover float state and persisted positions (localStorage, not cookies).
   */
  _migrateModularPanelFloatState() {
    if (!document.documentElement.classList.contains('touch-toolbar-layout-modular')) return;
    try {
      localStorage.removeItem('touch_modular_panel_pos_markers');
      localStorage.removeItem('touch_modular_panel_pos_scenes');
    } catch (_) {}
    ['touch-modular-markers-panel', 'touch-modular-scenes-panel'].forEach((id) => {
      const panel = document.getElementById(id);
      if (!panel) return;
      panel.classList.remove('touch-modular-drag-panel--floating');
      panel.style.left = '';
      panel.style.top = '';
      panel.style.width = '';
      panel.style.right = '';
      panel.style.bottom = '';
      const td = panel.closest('td');
      if (td) td.classList.remove('touch-modular-td--floated');
    });
    try {
      if (typeof window.TOUCH_relocateZoomForToolbarLayout === 'function') {
        window.TOUCH_relocateZoomForToolbarLayout();
      }
    } catch (_) {}
    requestAnimationFrame(() => {
      try {
        if (typeof this.updateZoomControlsPosition === 'function') this.updateZoomControlsPosition();
      } catch (_) {}
      try {
        if (typeof this._syncMapLayoutForScenePanel === 'function') this._syncMapLayoutForScenePanel();
      } catch (_) {}
    });
  }

  clearAll() {
    // Check if media is open - if so, only clear media drawings (NOT animations)
    if (window.simpleMediaOverlay && window.simpleMediaOverlay.isVisible) {
      // Store current active media button before clearing
      const currentActiveMedia = window.currentActiveMediaButton;
      
      // ONLY clear media drawings when media is visible - preserve animations
      window.simpleMediaOverlay.clearDrawing();
      // Keep drawing tool active when media is displayed
      if (this.telestrationTools) {
        this.telestrationTools.setTool('draw');
      }
      
      // Restore active media button state after tool change
      if (currentActiveMedia) {
        currentActiveMedia.classList.add('active');
        window.currentActiveMediaButton = currentActiveMedia;
      }
    } else {
      // Clear both telestration drawings AND animation triangles when media is NOT open
      if (this.animationSystem) {
        this.animationSystem.clearAnimations();
        // Also clear debug waypoints
        this.animationSystem.clearAllDebugWaypoints();
      }
      
      // Clear map drawings
      if (this.mapCore) {
        this.mapCore.clearAllDrawings();
      }
      // Reset tool to navigate only when not on media
      if (this.telestrationTools) {
        this.telestrationTools.setTool('navigate');
      }
      
      // CRITICAL: Also deactivate animation system when clearing
      if (this.animationSystem) {
        window.logger && window.logger.log('🧹 DEBUG: Deactivating animation system after clear', 'system');
        this.animationSystem.setAnimationType(null);
      }
    }
  }

  // Separate method for clearing animations - only call this when specifically needed
  clearAnimations() {
    if (this.animationSystem) {
      this.animationSystem.clearAnimations();
    }
  }

  undoLast() {
    const timestamp = Date.now();
    window.logger && window.logger.log(`🔄 UNDO FUNCTION CALLED at ${timestamp}`, 'system', new Error().stack?.split('\n')[1]?.trim());
    
    // If media is open, undo media drawings, otherwise undo map drawings
    if (window.simpleMediaOverlay && window.simpleMediaOverlay.isVisible) {
      window.simpleMediaOverlay.undoLastStroke();
    } else {
      // Let mapCore handle the undo - it will automatically remove associated waypoints
      if (this.mapCore) {
        this.mapCore.undoLastDrawing();
      }
    }
  }

  // Force refresh the entire application
  forceRefresh() {
    console.log('ðŸ”„ Force refreshing application...');
    
    // Add timestamp to URL to bypass all caching
    const timestamp = Date.now();
    const currentUrl = window.location.href.split('?')[0];
    const newUrl = `${currentUrl}?cacheBust=${timestamp}`;
    
    // Force reload with new URL
    window.location.href = newUrl;
  }

  // Clear application cache programmatically
  async clearAppCache() {
    console.log('ðŸ’¾ Clearing application cache...');
    
    try {
      // Clear service worker cache if it exists
      if ('serviceWorker' in navigator) {
        const registration = await navigator.serviceWorker.getRegistration();
        if (registration) {
          window.logger && window.logger.log('Clearing service worker cache...', 'system');
          const cacheNames = await caches.keys();
          await Promise.all(
            cacheNames.map(cacheName => caches.delete(cacheName))
          );
        }
      }
      
      // Clear local storage
      localStorage.clear();
      sessionStorage.clear();
      
      // Force refresh after cache clear
      setTimeout(() => {
        this.forceRefresh();
      }, 500);
      
      console.log('âœ… Cache cleared successfully');
      
    } catch (error) {
      console.error('âŒ Error clearing cache:', error);
      // Fallback to force refresh
      this.forceRefresh();
    }
  }

  // Clear only localStorage and sessionStorage (lighter operation)
  clearStorage() {
    console.log('ðŸ—‘ï¸ Clearing application storage...');
    
    try {
      // Clear local and session storage
      localStorage.clear();
      sessionStorage.clear();
      
      console.log('âœ… Storage cleared successfully');
      
      // Update cache status after clearing
      setTimeout(() => {
        this.updateCacheStatus();
      }, 500);
      
    } catch (error) {
      console.error('âŒ Error clearing storage:', error);
    }
  }

  showVideoDirectly() {
    // Disabled - using new simple media system
    window.logger && window.logger.log('Old media system disabled - using simple-media.js', 'system');
  }

  showMediaFullscreen(type, src) {
    // Hide color picker when media is opened
    this.handleColorPickerVisibility('media');
    
    // Hide flag picker when media is opened
    this.handleFlagPickerVisibility('media');
    this.handleRadarPickerVisibility('media');
    this.handleVesselPickerVisibility('media');
    
    // OLD SYSTEM DISABLED - Redirecting to new simple media system
    if (window.simpleMediaOverlay) {
      return window.simpleMediaOverlay.show(type, src);
    } else {
      console.error('❌ Media system not loaded');
    }
  }

  // Media convenience methods for HTML onclick
  showMedia(type, src) {
    return this.showMediaFullscreen(type, src);
  }

  // Public API methods
  getMapCore() {
    return this.mapCore;
  }

  getTelestrationTools() {
    return this.telestrationTools;
  }

  getMarkerSystem() {
    return this.markerSystem;
  }

  getLocationSystem() {
    return this.locationSystem;
  }

  getAnimationSystem() {
    return this.animationSystem;
  }

  // Utility methods for broadcast use
  takeScreenshot() {
    // TODO: Implement screenshot functionality
    return null;
  }

  exportSession() {
    // TODO: Implement export functionality
    return null;
  }

  importSession(data) {
    // TODO: Implement import functionality
    return false;
  }

  // ===== COLOR PICKER METHODS =====
  
  // Initialize current color (blue matching our color picker)
  currentTelestrationColor = '#0066ff';

  // Initialize current flag (default to Iran)
  currentFlagType = 'flag_iran';

  // Initialize current radar (default to green)
  currentRadarType = 'radar_green';
  // Initialize current vessel (default to war vessel)
  currentVesselType = 'vessel_war';

  // Show/hide color picker based on selected tool
  handleColorPickerVisibility(tool) {
    const colorPicker = document.getElementById('color-picker');
    if (!colorPicker) return;

    const modular = document.documentElement.classList.contains('touch-toolbar-layout-modular');
    const usesTelestrationColor = ['draw', 'arrow', 'region', 'ruler', 'polyregion', 'patharrow', 'circle_solid', 'circle_hollow', 'square', 'square_hollow'].includes(tool);

    if (modular) {
      colorPicker.style.display = 'none';
      if (usesTelestrationColor) this.syncModularPaletteSelection();
      return;
    }

    if (usesTelestrationColor) {
      colorPicker.style.display = 'flex';
      this.restoreColorPickerSelection();
    } else {
      colorPicker.style.display = 'none';
    }
  }

  // Show/hide flag picker based on selected marker
  handleFlagPickerVisibility(markerType) {
    const flagPicker = document.getElementById('flag-picker');
    if (!flagPicker) return;

    const flagSlot = (typeof window !== 'undefined' && window.TOUCH_FLAG_MAP_SVG_SLOT) || 'map-svg-20';
    // Show flag picker for legacy flag tools and any map cell that places on-map flag art (see TOUCH_isFlagPickerMapSvgTool).
    if (
      markerType === 'flag' ||
      markerType === 'marker-flag' ||
      markerType === flagSlot ||
      (typeof window.TOUCH_isFlagPickerMapSvgTool === 'function' && window.TOUCH_isFlagPickerMapSvgTool(markerType))
    ) {
      this._syncFlagPickerThumbUrls();
      flagPicker.style.display = 'flex';
      
      // Ensure proper selection state is maintained when showing flag picker
      this.restoreFlagPickerSelection();
      
    } else {
      flagPicker.style.display = 'none';
    }
  }

  // Show/hide radar picker based on selected marker
  handleRadarPickerVisibility(markerType) {
    const radarPicker = document.getElementById('radar-picker');
    if (!radarPicker) return;

    // Show radar picker only for radar marker
    if (markerType === 'radar' || markerType === 'marker-radar') {
      radarPicker.style.display = 'flex';
      
      // Ensure proper selection state is maintained when showing radar picker
      this.restoreRadarPickerSelection();
      
    } else {
      radarPicker.style.display = 'none';
    }
  }

  // Show/hide vessel picker based on selected animation
  handleVesselPickerVisibility(animationType) {
    void animationType;
  }

  // Set up color picker button events
  setupColorPickerEvents() {
    const colorButtons = document.querySelectorAll('.color-btn');
    
    colorButtons.forEach(btn => {
      this.buttonManager.setupButtonPair(btn, {
        category: 'color',
        preventMedia: false,
        handler: (e) => {
          const color = btn.getAttribute('data-color');
          this.selectColor(color, btn);
        }
      });
    });
  }

  /**
   * FLAGS strip: same WebP sprite sheets as map markers, but first frame only (no animation).
   * Map markers use `MarkerSystem.createFlagIcon`; wave motion follows `TOUCH_CONFIG.map.flagSprite.animateWave`.
   */
  _syncFlagPickerThumbUrls() {
    const MS = window.MarkerSystem;
    const map = MS && (MS.ONMAP_FLAG_IMAGE || MS.ONMAP_FLAG_WEBP);
    if (!map || typeof window === 'undefined' || !window.location) return;
    if (!Array.isArray(this._touchFlagThumbObjectUrls)) this._touchFlagThumbObjectUrls = [];
    this._touchFlagThumbObjectUrls.forEach((u) => {
      try {
        URL.revokeObjectURL(u);
      } catch (_) {}
    });
    this._touchFlagThumbObjectUrls = [];
    /** Same resolution as `MarkerSystem.absRootAssetUrl` (handles file: and origin "null"). */
    const absRoot = (rel) =>
      MS && typeof MS.absRootAssetUrl === 'function'
        ? MS.absRootAssetUrl(rel)
        : (() => {
            const rel0 = String(rel).replace(/^\/+/, '');
            const path = '/' + rel0.split('/').map((s) => encodeURIComponent(s)).join('/');
            try {
              return new URL(path, window.location.href).href;
            } catch (_) {
              return path;
            }
          })();
    const v = window.TOUCH_FLAG_ASSET_V != null ? String(window.TOUCH_FLAG_ASSET_V) : '8';
    const modular = document.documentElement.classList.contains('touch-toolbar-layout-modular');
    const thumbPx = modular ? 40 : 32;
    const applySprite = (sel, rel) => {
      const el = document.querySelector(sel);
      if (!el || !rel || !MS || typeof MS.styleFlagSpriteElement !== 'function') return;
      const url = `${absRoot(rel)}${rel.includes('?') ? '&' : '?'}touchFlag=${encodeURIComponent(v)}`;
      MS.styleFlagSpriteElement(el, url, thumbPx, false);
    };
    applySprite('#flag-iran .flag-btn-thumb', map.flag_iran);
    applySprite('#flag-usa .flag-btn-thumb', map.flag_usa);
  }

  // Set up flag picker button events
  setupFlagPickerEvents() {
    const flagButtons = document.querySelectorAll('.flag-btn');
    
    flagButtons.forEach(btn => {
      // Don't use buttonManager - handle directly to avoid conflicts with main flag button
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const flag = btn.getAttribute('data-flag');
        
        // Direct flag selection without going through button manager
        this.currentFlagType = `flag_${flag}`;
        window.logger && window.logger.log(`🏴 Selected flag: ${this.currentFlagType}`, 'markers');
        
        // Update visual selection state of flag picker buttons only
        document.querySelectorAll('.flag-btn').forEach(flagBtn => {
          flagBtn.classList.remove('selected');
        });
        btn.classList.add('selected');
        
        // Update marker system with new flag type
        if (this.markerSystem) {
          this.markerSystem.currentMarkerType = this.currentFlagType;
          window.logger && window.logger.log(`🏴 Updated marker system to use: ${this.currentFlagType}`, 'markers');
        }
      });
      
      // Add touch events for better mobile support
      this.addTouchEvent(btn, 'touchend', (e) => {
        e.preventDefault();
        e.stopPropagation();
        btn.click(); // Trigger the click event
      });
    });
  }

  // Set up radar picker button events
  setupRadarPickerEvents() {
    const radarButtons = document.querySelectorAll('.radar-btn');
    
    radarButtons.forEach(btn => {
      // Don't use buttonManager - handle directly to avoid conflicts with main radar button
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const radar = btn.getAttribute('data-radar');
        
        // Direct radar selection without going through button manager
        this.currentRadarType = `radar_${radar}`;
        window.logger && window.logger.log(`📡 Selected radar: ${this.currentRadarType}`, 'markers');
        
        // Update visual selection state of radar picker buttons only
        document.querySelectorAll('.radar-btn').forEach(radarBtn => {
          radarBtn.classList.remove('selected');
        });
        btn.classList.add('selected');
        
        // Update marker system with new radar type
        if (this.markerSystem) {
          this.markerSystem.currentMarkerType = this.currentRadarType;
          window.logger && window.logger.log(`📡 Updated marker system to use: ${this.currentRadarType}`, 'markers');
        }
      });
      
      // Add touch events for better mobile support
      this.addTouchEvent(btn, 'touchend', (e) => {
        e.preventDefault();
        e.stopPropagation();
        btn.click(); // Trigger the click event
      });
    });
  }

  // Set up vessel picker button events
  setupVesselPickerEvents() {}

  // Initialize color picker with default color selection
  initializeColorPickerSelection() {
    // Find the button that matches the current color (#0066ff - blue)
    const blueButton = document.querySelector(`.color-btn[data-color="#0066ff"]`);
    if (blueButton) {
      this.selectColor('#0066ff', blueButton);
      window.logger && window.logger.log('🎨 Color picker initialized with blue color selected', 'telestration');
    } else {
      window.logger && window.logger.warn('🎨 Could not find blue color button for initialization', 'telestration');
    }
  }

  // Initialize flag picker with default flag selection
  initializeFlagPickerSelection() {
    // Find the button that matches the current flag (iran - default)
    const iranButton = document.querySelector(`.flag-btn[data-flag="iran"]`);
    if (iranButton) {
      // Only update the internal state and picker selection, don't activate main flag button
      this.currentFlagType = 'flag_iran';
      iranButton.classList.add('selected');
      window.logger && window.logger.log('🏴 Flag picker initialized with Iran flag selected (passive mode)', 'markers');
    } else {
      window.logger && window.logger.warn('🏴 Could not find Iran flag button for initialization', 'markers');
    }
  }

  // Initialize radar picker with default radar selection
  initializeRadarPickerSelection() {
    // Find the button that matches the current radar (green - default)
    const greenButton = document.querySelector(`.radar-btn[data-radar="green"]`);
    if (greenButton) {
      // Only update the internal state and picker selection, don't activate main radar button
      this.currentRadarType = 'radar_green';
      greenButton.classList.add('selected');
      window.logger && window.logger.log('📡 Radar picker initialized with green radar selected (passive mode)', 'markers');
    } else {
      window.logger && window.logger.warn('📡 Could not find green radar button for initialization', 'markers');
    }
  }

  // Initialize vessel picker with default vessel selection
  initializeVesselPickerSelection() {
    this.currentVesselType = 'vessel_war';
  }

  _normalizeTelestrationHex(c) {
    if (c == null || typeof c !== 'string') return '';
    const s = c.trim().toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(s)) return s;
    return s;
  }

  /** Modular palette: mark the swatch that matches currentTelestrationColor (incl. color-red / color-blue triggers). */
  syncModularPaletteSelection() {
    const root = document.getElementById('broadcast-toolbar');
    if (!root) return;
    const hex = this._normalizeTelestrationHex(this.currentTelestrationColor);
    root.querySelectorAll('.toolbar-modular-swatch').forEach((s) => s.classList.remove('toolbar-modular-swatch--selected'));
    if (!hex) return;

    const swatches = root.querySelectorAll('.toolbar-modular-swatch');
    swatches.forEach((sw) => {
      const ds = sw.getAttribute('data-touch-swatch');
      if (ds && this._normalizeTelestrationHex(ds) === hex) {
        sw.classList.add('toolbar-modular-swatch--selected');
        return;
      }
      const trig = sw.getAttribute('data-touch-trigger');
      if (trig) {
        const btn = document.getElementById(trig);
        const dc = btn && btn.getAttribute('data-color');
        if (dc && this._normalizeTelestrationHex(dc) === hex) {
          sw.classList.add('toolbar-modular-swatch--selected');
        }
      }
    });
  }

  // Restore proper color picker selection state
  restoreColorPickerSelection() {
    // Clear all selections first
    document.querySelectorAll('.color-btn').forEach(btn => {
      btn.classList.remove('selected');
    });
    
    // Find and select the button that matches the current color
    const currentButton = document.querySelector(`.color-btn[data-color="${this.currentTelestrationColor}"]`);
    if (currentButton) {
      currentButton.classList.add('selected');
      window.logger && window.logger.log(`🎨 Color picker selection restored: ${this.currentTelestrationColor}`, 'telestration');
    } else {
      window.logger && window.logger.warn(`🎨 Could not find button for current color: ${this.currentTelestrationColor}`, 'telestration');
    }
    this.syncModularPaletteSelection();
  }

  // Restore proper flag picker selection state
  restoreFlagPickerSelection() {
    // Clear all selections first
    document.querySelectorAll('.flag-btn').forEach(btn => {
      btn.classList.remove('selected');
    });
    
    // Find and select the button that matches the current flag
    const currentButton = document.querySelector(`.flag-btn[data-flag="${this.currentFlagType.replace('flag_', '')}"]`);
    if (currentButton) {
      currentButton.classList.add('selected');
      window.logger && window.logger.log(`🏴 Flag picker selection restored: ${this.currentFlagType}`, 'markers');
    } else {
      window.logger && window.logger.warn(`🏴 Could not find button for current flag: ${this.currentFlagType}`, 'markers');
    }
  }

  // Restore proper radar picker selection state
  restoreRadarPickerSelection() {
    // Clear all selections first
    document.querySelectorAll('.radar-btn').forEach(btn => {
      btn.classList.remove('selected');
    });
    
    // Find and select the button that matches the current radar
    const currentRadarType = this.currentRadarType || 'radar_green'; // Default to green
    const currentButton = document.querySelector(`.radar-btn[data-radar="${currentRadarType.replace('radar_', '')}"]`);
    if (currentButton) {
      currentButton.classList.add('selected');
      window.logger && window.logger.log(`📡 Radar picker selection restored: ${currentRadarType}`, 'markers');
    } else {
      window.logger && window.logger.warn(`📡 Could not find button for current radar: ${currentRadarType}`, 'markers');
    }
  }

  // Restore proper vessel picker selection state
  restoreVesselPickerSelection() {}

  // Select a color and update UI
  selectColor(color, buttonElement) {
    // Update current color
    this.currentTelestrationColor = color;
    window.logger && window.logger.log(`🎨 Selected color: ${color}`, 'telestration');
    
    // Update visual selection state
    document.querySelectorAll('.color-btn').forEach(btn => {
      btn.classList.remove('selected');
    });
    buttonElement.classList.add('selected');
    
    // Update telestration tools with new color
    if (this.telestrationTools) {
      this.telestrationTools.setCurrentColor(color);
    }
    this.syncModularPaletteSelection();
  }

  // Select a flag and update UI
  selectFlag(flag, buttonElement) {
    // Update current flag type with flag_ prefix
    this.currentFlagType = `flag_${flag}`;
    window.logger && window.logger.log(`🏴 Selected flag: ${this.currentFlagType}`, 'markers');
    
    // Update visual selection state of flag picker buttons
    document.querySelectorAll('.flag-btn').forEach(btn => {
      btn.classList.remove('selected');
    });
    buttonElement.classList.add('selected');
    
    // IMPORTANT: Keep main flag button active when selecting flag type
    // Don't touch other marker buttons - let button manager handle that
    const mainFlagButton = document.getElementById('marker-flag');
    if (mainFlagButton && !mainFlagButton.classList.contains('active')) {
      mainFlagButton.classList.add('active');
    }
    
    // Update marker system with new flag type
    if (this.markerSystem) {
      this.markerSystem.currentMarkerType = this.currentFlagType;
      window.logger && window.logger.log(`🏴 Updated marker system to use: ${this.currentFlagType}`, 'markers');
    }
  }

  // Get current telestration color (for external access)
  getCurrentColor() {
    return this.currentTelestrationColor;
  }

  // ===== COLOR PICKER METHODS =====

  // Position the label panel the same way as Map Style (right of Debug, or right edge)
  updateLabelPanelPosition() {
    const panel      = document.getElementById('label-colors-panel');
    const debugPanel = document.getElementById('debug-panel');
    if (!panel) return;

    const margin = 10;

    if (debugPanel && debugPanel.style.display !== 'none') {
      const r = debugPanel.getBoundingClientRect();
      const left = r.right + margin;
      const top  = Math.max(10, r.top);
      panel.style.left  = left + 'px';
      panel.style.right = '';
      panel.style.top   = top + 'px';
    } else {
      const top = 60;
      panel.style.right = margin + 'px';
      panel.style.left  = '';
      panel.style.top   = top + 'px';
    }
  }

  updateFlagPickerPosition(toolbarX = null, toolbarY = null) {
    const toolbar = document.getElementById('broadcast-toolbar');
    const flagPicker = document.getElementById('flag-picker');
    
    if (!toolbar || !flagPicker) return;
    if (flagPicker.classList.contains('toolbar-modular-picker--docked')) return;

    const toolbarStyle = window.getComputedStyle(toolbar);

    const currentToolbarLeft = toolbarX !== null ? toolbarX : (parseInt(toolbarStyle.left) || 76);
    const currentToolbarTop = toolbarY !== null ? toolbarY : (parseInt(toolbarStyle.top) || 80);

    // X: match color/vessel/zoom — measured width, 1px overlap with toolbar
    let pickerW = flagPicker.offsetWidth;
    if (!pickerW) {
      const prev = flagPicker.style.display;
      flagPicker.style.display = 'flex';
      flagPicker.style.visibility = 'hidden';
      pickerW = flagPicker.offsetWidth || 52;
      flagPicker.style.display = prev;
      flagPicker.style.visibility = '';
    }
    const flagPickerLeft = currentToolbarLeft - pickerW + 1;
    
    // Y: Calculate offset to align with flag button (4th button in first section)
    const border = 0;
    const topPadding = 6;
    const buttonRow = 1; // Flag is on 2nd row (buttons 3 and 4)
    const flagButtonOffset = (buttonRow * 48) + (buttonRow * 5); // row * button height + gaps
    
    const flagPickerTop = currentToolbarTop + border + topPadding + flagButtonOffset;
    
    // Apply positioning
    flagPicker.style.left = flagPickerLeft + 'px';
    flagPicker.style.top = flagPickerTop + 'px';
  }

  initializeFlagPickerPosition() {
    this.updateFlagPickerPosition();
  }

  updateRadarPickerPosition(toolbarX = null, toolbarY = null) {
    const toolbar = document.getElementById('broadcast-toolbar');
    const radarPicker = document.getElementById('radar-picker');
    
    if (!toolbar || !radarPicker) return;
    if (radarPicker.classList.contains('toolbar-modular-picker--docked')) return;

    const toolbarStyle = window.getComputedStyle(toolbar);

    const currentToolbarLeft = toolbarX !== null ? toolbarX : (parseInt(toolbarStyle.left) || 76);
    const currentToolbarTop = toolbarY !== null ? toolbarY : (parseInt(toolbarStyle.top) || 80);

    let pickerW = radarPicker.offsetWidth;
    if (!pickerW) {
      const prev = radarPicker.style.display;
      radarPicker.style.display = 'flex';
      radarPicker.style.visibility = 'hidden';
      pickerW = radarPicker.offsetWidth || 52;
      radarPicker.style.display = prev;
      radarPicker.style.visibility = '';
    }
    const radarPickerLeft = currentToolbarLeft - pickerW + 1;
    
    // Y: Calculate offset to align with radar button (2nd button in first section)
    const border = 0;
    const topPadding = 6;
    const buttonRow = 0; // Radar is on 1st row (button 2)
    const radarButtonOffset = (buttonRow * 48) + (buttonRow * 5) + 48; // row offset + 1 button width
    
    const radarPickerTop = currentToolbarTop + border + topPadding + radarButtonOffset;
    
    // Apply positioning
    radarPicker.style.left = radarPickerLeft + 'px';
    radarPicker.style.top = radarPickerTop + 'px';
  }

  initializeRadarPickerPosition() {
    this.updateRadarPickerPosition();
  }

  updateVesselPickerPosition() {}

  initializeVesselPickerPosition() {}

  // ===== COLOR PICKER POSITION METHODS =====

  updateColorPickerPosition(toolbarX = null, toolbarY = null) {
    const toolbar     = document.getElementById('broadcast-toolbar');
    const colorPicker = document.getElementById('color-picker');
    if (!toolbar || !colorPicker) return;
    if (document.documentElement.classList.contains('touch-toolbar-layout-modular')) return;

    const toolbarStyle = window.getComputedStyle(toolbar);
    const toolbarRect  = toolbar.getBoundingClientRect();

    const currentLeft = toolbarX !== null ? toolbarX : toolbarRect.left;

    // X: just to the left of the toolbar, with 1px overlap (same as zoom panel)
    // Measure actual width; if hidden (display:none) offsetWidth is 0, so force a quick measure
    let pickerW = colorPicker.offsetWidth;
    if (!pickerW) {
      const prev = colorPicker.style.display;
      colorPicker.style.display = 'flex';
      colorPicker.style.visibility = 'hidden';
      pickerW = colorPicker.offsetWidth || 45;
      colorPicker.style.display = prev;
      colorPicker.style.visibility = '';
    }
    colorPicker.style.left = (currentLeft - pickerW + 1) + 'px';

    // Y: align with the #tool-draw (pencil) button
    const drawBtn = document.getElementById('tool-draw');
    if (drawBtn) {
      const drawRect = drawBtn.getBoundingClientRect();
      colorPicker.style.top = drawRect.top + 'px';
    } else {
      // Fallback: use toolbar top + a fixed offset
      const currentTop = toolbarY !== null ? toolbarY : (parseInt(toolbarStyle.top) || 30);
      colorPicker.style.top = (currentTop + 6) + 'px';
    }
  }

  initializeColorPickerPosition() {
    this.updateColorPickerPosition();
  }

  // ===== ZOOM CONTROLS METHODS =====
  
  // Centralized zoom controls positioning function
  updateZoomControlsPosition(toolbarX = null, toolbarY = null) {
    const toolbar        = document.getElementById('broadcast-toolbar');
    const zoomControls   = document.getElementById('zoom-controls');
    const settingsPanel  = document.getElementById('settings-controls');

    if (!toolbar || !zoomControls) return;

    if (document.documentElement.classList.contains('touch-toolbar-layout-modular')) {
      zoomControls.style.left = '';
      zoomControls.style.top = '';
      zoomControls.style.visibility = 'hidden';
      zoomControls.style.pointerEvents = 'none';
      if (settingsPanel) {
        const tr = toolbar.getBoundingClientRect();
        const settRect = settingsPanel.getBoundingClientRect();
        const settH = settRect.height < 10 ? 78 : settRect.height;
        let settW = settingsPanel.offsetWidth;
        if (!settW || settW < 10) settW = 44;
        settingsPanel.style.left = `${Math.max(8, tr.right - settW - 12)}px`;
        settingsPanel.style.top = `${Math.max(8, tr.top - settH - 4)}px`;
        settingsPanel.style.visibility = 'visible';
      }
      if (typeof this.clampOpenScenePanelToViewport === 'function') this.clampOpenScenePanelToViewport();
      return;
    }

    const toolbarRect = toolbar.getBoundingClientRect();
    const currentLeft  = toolbarX !== null ? toolbarX : toolbarRect.left;
    const currentTop   = toolbarY !== null ? toolbarY : toolbarRect.top;
    const toolbarH     = toolbarRect.height;

    const zoomRect = zoomControls.getBoundingClientRect();
    let zoomW = zoomRect.width  < 10 ? 52 : zoomRect.width;
    let zoomH = zoomRect.height < 10 ? 68 : zoomRect.height;

    // X: left-align with toolbar (1px overlap to hide double border)
    const panelLeft = currentLeft - zoomW + 1;

    // Zoom (+/-): bottom-align with toolbar bottom
    const toolbarBottom = currentTop + toolbarH;
    const zoomTop = toolbarBottom - zoomH + 5;

    zoomControls.style.left       = panelLeft + 'px';
    zoomControls.style.top        = zoomTop   + 'px';
    zoomControls.style.visibility = 'visible'; // Reveal after correct position is set

    // Settings (Aa + ⊞): sit just above the zoom panel
    if (settingsPanel) {
      const settRect = settingsPanel.getBoundingClientRect();
      const settH    = settRect.height < 10 ? 78 : settRect.height;
      settingsPanel.style.left       = panelLeft + 'px';
      settingsPanel.style.top        = (zoomTop - settH - 4) + 'px';
      settingsPanel.style.visibility = 'visible'; // Reveal after correct position is set
    }
    if (typeof this.clampOpenScenePanelToViewport === 'function') this.clampOpenScenePanelToViewport();
  }

  // Initialize zoom controls position relative to toolbar
  initializeZoomControlsPosition() {
    this.updateZoomControlsPosition();
  }

  /**
   * Modular map strip: map-svg-01 (+) and map-svg-22 (−) — zoom only (not marker placement).
   * Uses event delegation on `#broadcast-toolbar` so Scene panel edit / layout shifts (same as after
   * presentation-style `_syncMapLayoutForScenePanel`) still receive taps; re-runs replace listeners safely.
   */
  _setupMapToolbarZoomSlots() {
    const root = document.getElementById('broadcast-toolbar');
    if (!root) return;
    if (!root.querySelector('#map-svg-01') || !root.querySelector('#map-svg-22')) return;

    const prev = root._touchToolbarZoomHandlers;
    if (prev) {
      try {
        root.removeEventListener('touchstart', prev.onTouchStart, true);
        root.removeEventListener('touchend', prev.onTouchEnd, true);
        root.removeEventListener('touchcancel', prev.onTouchCancel, true);
        root.removeEventListener('click', prev.onClick, true);
      } catch (_) {}
      root._touchToolbarZoomHandlers = null;
    }

    const app = this;
    const zoomSel = '#map-svg-01, #map-svg-22';
    const resolveSign = (target) => {
      const btn = target && target.closest && target.closest(zoomSel);
      if (!btn || !root.contains(btn)) return 0;
      return btn.id === 'map-svg-22' ? -1 : 1;
    };
    const clearPressed = () => {
      try {
        root.querySelectorAll(`${zoomSel}.touch-pressed`).forEach((b) => b.classList.remove('touch-pressed'));
      } catch (_) {}
    };

    const onTouchStart = (e) => {
      const s = resolveSign(e.target);
      if (!s) return;
      e.preventDefault();
      e.stopPropagation();
      const btn = e.target.closest(zoomSel);
      if (btn) btn.classList.add('touch-pressed');
      app._lastToolbarZoomPointerMs = Date.now();
      try {
        if (s === 1) app.handleZoomIn();
        else app.handleZoomOut();
      } catch (_) {}
    };
    const onTouchEnd = () => {
      clearPressed();
    };
    const onTouchCancel = () => {
      clearPressed();
    };
    const onClick = (e) => {
      if (Date.now() - (app._lastToolbarZoomPointerMs || 0) < 450) return;
      const s = resolveSign(e.target);
      if (!s) return;
      e.preventDefault();
      e.stopPropagation();
      try {
        if (s === 1) app.handleZoomIn();
        else app.handleZoomOut();
      } catch (_) {}
    };

    root.addEventListener('touchstart', onTouchStart, { capture: true, passive: false });
    root.addEventListener('touchend', onTouchEnd, { capture: true, passive: true });
    root.addEventListener('touchcancel', onTouchCancel, { capture: true, passive: true });
    root.addEventListener('click', onClick, true);
    root._touchToolbarZoomHandlers = {
      onTouchStart,
      onTouchEnd,
      onTouchCancel,
      onClick
    };
  }

  /** Last row: map-svg-12 = files[11] Button_margin-1 (undo); map-svg-11 = files[10] Button_margin (trash). */
  _setupMapToolbarUndoClearSlots() {
    const undoBtn = document.getElementById('map-svg-12');
    const clearBtn = document.getElementById('map-svg-11');
    if (!undoBtn || !clearBtn) return;
    const bind = (el, fn) => {
      this.addTouchEvent(
        el,
        'touchstart',
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          el.classList.add('touch-pressed');
          fn.call(this);
        },
        true
      );
      this.addTouchEvent(el, 'touchend', () => el.classList.remove('touch-pressed'), true);
      this.addTouchEvent(el, 'touchcancel', () => el.classList.remove('touch-pressed'), true);
      el.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        fn.call(this);
      });
    };
    bind(undoBtn, this.undoLast);
    bind(clearBtn, this.clearAll);
  }

  // Initialize zoom controls event handlers
  initializeZoomControls() {
    window.logger && window.logger.log('🔍 Initializing zoom controls...', 'system');
    
    const zoomInBtn = document.getElementById('zoom-in');
    const zoomOutBtn = document.getElementById('zoom-out');
    
    window.logger && window.logger.log('Zoom In Button:', 'system', zoomInBtn);
    window.logger && window.logger.log('Zoom Out Button:', 'system', zoomOutBtn);
    
    if (!zoomInBtn || !zoomOutBtn) {
      console.error('❌ Zoom control buttons not found!');
      return;
    }
    
    window.logger && window.logger.log('✅ Both zoom buttons found, adding events...', 'system');
    
    // Add touch and mouse event handlers with visual feedback
    this.addTouchEvent(zoomInBtn, 'touchstart', (e) => {
      e.preventDefault();
      zoomInBtn.classList.add('touch-pressed');
      window.logger && window.logger.log('📱 Zoom In Touch Event', 'system');
      this.handleZoomIn();
    }, true);
    
    this.addTouchEvent(zoomInBtn, 'touchend', (e) => {
      zoomInBtn.classList.remove('touch-pressed');
    }, true);
    
    this.addTouchEvent(zoomInBtn, 'touchcancel', (e) => {
      zoomInBtn.classList.remove('touch-pressed');
    }, true);
    
    this.addTouchEvent(zoomOutBtn, 'touchstart', (e) => {
      e.preventDefault();
      zoomOutBtn.classList.add('touch-pressed');
      window.logger && window.logger.log('📱 Zoom Out Touch Event', 'system');
      this.handleZoomOut();
    }, true);
    
    this.addTouchEvent(zoomOutBtn, 'touchend', (e) => {
      zoomOutBtn.classList.remove('touch-pressed');
    }, true);
    
    this.addTouchEvent(zoomOutBtn, 'touchcancel', (e) => {
      zoomOutBtn.classList.remove('touch-pressed');
    }, true);
    
    // Mouse fallbacks
    zoomInBtn.addEventListener('click', (e) => {
      window.logger && window.logger.log('🖱️ Zoom In Click Event', 'system');
      this.handleZoomIn();
    });
    
    zoomOutBtn.addEventListener('click', (e) => {
      window.logger && window.logger.log('🖱️ Zoom Out Click Event', 'system');
      this.handleZoomOut();
    });
    
    window.logger && window.logger.log('🔍 Zoom controls initialized successfully', 'system');
  }

  // Handle zoom in — discrete setZoom (not flyTo); flyTo blanks mapbox-gl-leaflet until pan.
  handleZoomIn() {
    if (!this.mapCore || typeof this.mapCore.applyStepZoomForButtons !== 'function') {
      console.error('❌ MapCore or map instance not available');
      return;
    }
    try {
      this.mapCore.applyStepZoomForButtons(1);
    } catch (error) {
      console.error('❌ Error with zoomIn:', error);
    }
  }

  // Handle zoom out — discrete setZoom (not flyTo); flyTo blanks mapbox-gl-leaflet until pan.
  handleZoomOut() {
    if (!this.mapCore || typeof this.mapCore.applyStepZoomForButtons !== 'function') {
      console.error('❌ MapCore or map instance not available');
      return;
    }
    try {
      this.mapCore.applyStepZoomForButtons(-1);
    } catch (error) {
      console.error('❌ Error with zoomOut:', error);
    }
  }
}

// Global app instance
let app;

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  app = new BroadcastTelestrationApp();
  
  // Make app globally accessible for debugging
  window.app = app;
  window._appInstance = app;   // used by story-manager for label pick helpers
});

// Global functions for media buttons
window.showImageDirect = (imageNumber) => {
  // Hide color picker when media button is pressed
  if (window.app) {
    window.app.handleColorPickerVisibility('media');
    window.app.handleFlagPickerVisibility('media');
    window.app.handleRadarPickerVisibility('media');
    window.app.handleVesselPickerVisibility('media');
  }
  
  const imageFiles = [
    'media/images/wild_1.jpeg',    // i1
    'media/images/boat_2.jpg'      // i2
  ];
  
  if (imageNumber >= 1 && imageNumber <= imageFiles.length) {
    const src = imageFiles[imageNumber - 1];
    if (window.app) {
      window.app.showMediaFullscreen('image', src);
      // Ensure the button state is updated after media is shown
      setTimeout(() => {
        if (window.simpleMediaOverlay) {
          window.simpleMediaOverlay.updateMediaButtonStates('image', src);
        }
      }, 100);
    }
  }
};

// Global function for clip buttons
window.showClipDirect = (clipNumber) => {
  // Hide color picker when media button is pressed
  if (window.app) {
    window.app.handleColorPickerVisibility('media');
    window.app.handleFlagPickerVisibility('media');
    window.app.handleRadarPickerVisibility('media');
    window.app.handleVesselPickerVisibility('media');
  }
  
  const clipFiles = [
    'media/clips/Boat_1.mp4',      // c1
    'media/clips/Wildlife_2.mp4'   // c2
  ];
  
  if (clipNumber >= 1 && clipNumber <= clipFiles.length) {
    const src = clipFiles[clipNumber - 1];
    if (window.app) {
      window.app.showMediaFullscreen('video', src);
      // Ensure the button state is updated after media is shown
      setTimeout(() => {
        if (window.simpleMediaOverlay) {
          window.simpleMediaOverlay.updateMediaButtonStates('video', src);
        }
      }, 100);
    }
  }
};

// Legacy function for backward compatibility
window.showVideoDirect = () => {
  // Hide color picker when media button is pressed
  if (window.app) {
    window.app.handleColorPickerVisibility('media');
    window.app.handleFlagPickerVisibility('media');
    window.app.handleRadarPickerVisibility('media');
    window.app.handleVesselPickerVisibility('media');
  }
  
  showClipDirect(1); // Default to first clip
};

// Debug function to test media overlay directly
window.testMediaOverlay = () => {  // Hide color picker when media is tested
  if (window.app) {
    window.app.handleColorPickerVisibility('media');
    window.app.handleFlagPickerVisibility('media');
    window.app.handleRadarPickerVisibility('media');
    window.app.handleVesselPickerVisibility('media');
  }
    if (window.simpleMediaOverlay) {
    window.simpleMediaOverlay.show('image', 'media/images/Sample_1.png');
  } else {
    console.error('âŒ No simpleMediaOverlay found');
  }
};

// Export for external use
window.BroadcastTelestrationApp = BroadcastTelestrationApp;
