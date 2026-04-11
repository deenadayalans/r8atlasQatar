/**
 * ON AIR overview: fixed landscape inset, full-world map, orange rectangle = main viewport.
 * Viewport shape updates with main map bounds (portrait vs landscape screen). BASEMAP: idle auto-hide.
 */
(function (global) {
  'use strict';

  const CARTO_LIGHT =
    'https://{s}.basemaps.cartocdn.com/light_nolabels/{z}/{x}/{y}{r}.png';

  const LS_KEY = 'touch_onair_overview';
  const LS_AUTOHIDE = 'touch_onair_overview_autohide';
  const LS_AUTOHIDE_SEC = 'touch_onair_overview_autohide_sec';

  const DEF_AUTOHIDE_SEC = 20;
  /** Fade duration for locator show/hide (keep in sync with `.onair-minimap-wrap` transition in main.css). */
  const WRAP_FADE_MS = 520;

  /** Whole-world bounds (Web Mercator–friendly); overview framing stays fixed. */
  const WORLD_BOUNDS = L.latLngBounds([-85, -180], [85, 180]);

  function OnAirMinimap(mainMap, options) {
    this.mainMap = mainMap;
    this.opts = options || {};
    this.wrap = document.getElementById('onair-minimap-wrap');
    this.map = null;
    this._rectGroup = null;
    this._userDisabled = false;
    this._syncQueued = false;
    this._boundSync = this.sync.bind(this);
    this._boundScheduleSync = this._scheduleSync.bind(this);
    this._boundResize = this._onResize.bind(this);
    this._boundToggle = this._onToggleChange.bind(this);
    this._boundOrientation = this._onOrientationChange.bind(this);
    this._boundAutohideStart = this._onAutohideActivityStart.bind(this);
    this._boundAutohideEnd = this._onAutohideActivityEnd.bind(this);
    /** ON AIR vs Scene (offline); overview box only shows when this is true AND user left Overview on. */
    this._broadcastWantsVisible = false;
    this._autohideEnabled = false;
    this._autohideSec = DEF_AUTOHIDE_SEC;
    this._idleHidden = false;
    this._autohideTimer = null;
    this._wrapFadeEndTimer = null;
    this._wrapTransitionEndHandler = null;
    this._optionsBound = false;
    this._inited = false;
  }

  OnAirMinimap.prototype._readLsBool = function (key, defaultVal) {
    try {
      var v = global.localStorage.getItem(key);
      if (v === '1') return true;
      if (v === '0') return false;
    } catch (_) {}
    return defaultVal;
  };

  OnAirMinimap.prototype._readLsInt = function (key, def, min, max) {
    try {
      var n = parseInt(global.localStorage.getItem(key), 10);
      if (!Number.isFinite(n)) return def;
      return Math.max(min, Math.min(max, n));
    } catch (_) {}
    return def;
  };

  OnAirMinimap.prototype._loadPersistedOptions = function () {
    this._autohideEnabled = this._readLsBool(LS_AUTOHIDE, false);
    this._autohideSec = this._readLsInt(LS_AUTOHIDE_SEC, DEF_AUTOHIDE_SEC, 3, 600);
  };

  OnAirMinimap.prototype._syncOptionsFormFromState = function () {
    var ah = global.document.getElementById('onair-overview-autohide');
    var sec = global.document.getElementById('onair-overview-autohide-sec');
    if (ah) ah.checked = !!this._autohideEnabled;
    if (sec) {
      sec.value = String(this._autohideSec);
      sec.disabled = !this._autohideEnabled;
    }
  };

  OnAirMinimap.prototype._clearAutohideTimer = function () {
    if (this._autohideTimer) {
      clearTimeout(this._autohideTimer);
      this._autohideTimer = null;
    }
  };

  OnAirMinimap.prototype._scheduleAutohide = function () {
    this._clearAutohideTimer();
    if (!this._autohideEnabled) return;
    var offline = global.document.body && global.document.body.classList.contains('mode-offline');
    if (this._userDisabled || (!this._broadcastWantsVisible && !offline)) return;
    var sec = Math.max(3, Math.min(600, parseInt(this._autohideSec, 10) || DEF_AUTOHIDE_SEC));
    var self = this;
    this._autohideTimer = setTimeout(function () {
      self._autohideTimer = null;
      self._idleHidden = true;
      self._applyWrapVisibility();
    }, sec * 1000);
  };

  OnAirMinimap.prototype._clearIdleHide = function () {
    if (!this._idleHidden) return;
    this._idleHidden = false;
    this._applyWrapVisibility();
    var self = this;
    requestAnimationFrame(function () {
      try {
        if (self.map) self.map.invalidateSize({ animate: false });
      } catch (_) {}
      self._applyWorldView();
      self.sync();
    });
  };

  OnAirMinimap.prototype._onAutohideActivityStart = function () {
    if (!this._autohideEnabled) return;
    this._clearAutohideTimer();
    this._clearIdleHide();
  };

  OnAirMinimap.prototype._onAutohideActivityEnd = function () {
    if (!this._autohideEnabled) return;
    var offline = global.document.body && global.document.body.classList.contains('mode-offline');
    if (this._userDisabled || (!this._broadcastWantsVisible && !offline)) return;
    this._scheduleAutohide();
  };

  OnAirMinimap.prototype._bindOverviewOptionControls = function () {
    if (this._optionsBound) return;
    var ah = global.document.getElementById('onair-overview-autohide');
    var sec = global.document.getElementById('onair-overview-autohide-sec');
    if (!ah && !sec) return;
    var self = this;

    if (ah) {
      ah.addEventListener('change', function () {
        self._autohideEnabled = !!ah.checked;
        try {
          global.localStorage.setItem(LS_AUTOHIDE, self._autohideEnabled ? '1' : '0');
        } catch (_) {}
        if (sec) sec.disabled = !self._autohideEnabled;
        if (!self._autohideEnabled) {
          self._clearAutohideTimer();
          self._idleHidden = false;
        }
        self._applyWrapVisibility();
        if (self._autohideEnabled && self._broadcastWantsVisible && !self._userDisabled) {
          self._scheduleAutohide();
        }
      });
    }
    if (sec) {
      var applySec = function () {
        var n = parseInt(sec.value, 10);
        if (!Number.isFinite(n)) n = DEF_AUTOHIDE_SEC;
        n = Math.max(3, Math.min(600, n));
        sec.value = String(n);
        self._autohideSec = n;
        try {
          global.localStorage.setItem(LS_AUTOHIDE_SEC, String(n));
        } catch (_) {}
        if (self._autohideEnabled) {
          self._clearAutohideTimer();
          self._scheduleAutohide();
        }
      };
      sec.addEventListener('change', applySec);
      sec.addEventListener('blur', applySec);
    }
    this._optionsBound = true;
  };

  OnAirMinimap.prototype._cancelWrapFade = function () {
    if (this._wrapFadeEndTimer) {
      clearTimeout(this._wrapFadeEndTimer);
      this._wrapFadeEndTimer = null;
    }
    if (this._wrapTransitionEndHandler && this.wrap) {
      this.wrap.removeEventListener('transitionend', this._wrapTransitionEndHandler);
      this._wrapTransitionEndHandler = null;
    }
    if (this.wrap) {
      this.wrap.classList.remove('onair-minimap-wrap--fade-out');
    }
  };

  OnAirMinimap.prototype._finalizeWrapHidden = function () {
    if (!this.wrap) return;
    this.wrap.classList.remove('onair-minimap-wrap--fade-out');
    this.wrap.style.opacity = '';
    this.wrap.hidden = true;
    this.wrap.style.display = 'none';
  };

  /** Fade out, then remove from layout (no thin bar). */
  OnAirMinimap.prototype._hideWrapWithFade = function () {
    var self = this;
    if (!this.wrap) return;
    if (this.wrap.hidden && this.wrap.style.display === 'none') return;

    this._cancelWrapFade();

    this.wrap.hidden = false;
    this.wrap.style.display = 'block';
    this.wrap.style.opacity = '';
    this.wrap.classList.remove('onair-minimap-wrap--fade-out');
    try {
      this.wrap.offsetHeight;
    } catch (_) {}

    this._wrapTransitionEndHandler = function (e) {
      if (!e || e.propertyName !== 'opacity') return;
      if (!self.wrap) return;
      self.wrap.removeEventListener('transitionend', self._wrapTransitionEndHandler);
      self._wrapTransitionEndHandler = null;
      self._finalizeWrapHidden();
    };
    this.wrap.addEventListener('transitionend', this._wrapTransitionEndHandler);

    requestAnimationFrame(function () {
      if (!self.wrap) return;
      self.wrap.classList.add('onair-minimap-wrap--fade-out');
    });

    this._wrapFadeEndTimer = setTimeout(function () {
      self._wrapFadeEndTimer = null;
      if (self._wrapTransitionEndHandler && self.wrap) {
        self.wrap.removeEventListener('transitionend', self._wrapTransitionEndHandler);
        self._wrapTransitionEndHandler = null;
      }
      if (self.wrap && self.wrap.classList.contains('onair-minimap-wrap--fade-out')) {
        self._finalizeWrapHidden();
      }
    }, WRAP_FADE_MS + 200);
  };

  /** Fade in when becoming visible. */
  OnAirMinimap.prototype._showWrapWithFade = function () {
    var self = this;
    if (!this.wrap) return;
    this._cancelWrapFade();

    var needFadeIn =
      this.wrap.hidden ||
      this.wrap.style.display === 'none' ||
      this.wrap.classList.contains('onair-minimap-wrap--fade-out');

    this.wrap.hidden = false;
    this.wrap.style.display = 'block';
    this.wrap.classList.remove('onair-minimap-wrap--fade-out');

    var inner = this.wrap.querySelector('.onair-minimap-inner');
    if (inner) inner.style.display = 'block';

    if (!needFadeIn) {
      this.wrap.style.opacity = '';
      return;
    }

    this.wrap.style.opacity = '0';
    try {
      this.wrap.offsetHeight;
    } catch (_) {}
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        if (!self.wrap) return;
        self.wrap.style.opacity = '';
      });
    });
  };

  /** Locator enabled + (ON AIR broadcast or OFFLINE/rehearse scene work). */
  OnAirMinimap.prototype._shouldSyncOverview = function () {
    if (this._userDisabled) return false;
    var offline = global.document.body && global.document.body.classList.contains('mode-offline');
    return !!this._broadcastWantsVisible || !!offline;
  };

  /**
   * Hide/show entire #onair-minimap-wrap (fade when hiding so padding/border don’t pop off abruptly).
   */
  OnAirMinimap.prototype._applyWrapVisibility = function () {
    if (!this.wrap) return;
    var logicalOn = this._shouldSyncOverview();
    if (!logicalOn) {
      this._clearAutohideTimer();
      this._idleHidden = false;
      this._hideWrapWithFade();
      return;
    }
    if (this._autohideEnabled && this._idleHidden) {
      this._hideWrapWithFade();
      return;
    }
    this._showWrapWithFade();
  };

  OnAirMinimap.prototype._onOrientationChange = function () {
    var self = this;
    [120, 400].forEach(function (ms) {
      setTimeout(function () {
        self._onResize();
      }, ms);
    });
  };

  /** Fixed world view on the overview map (not tied to main map pan/zoom). */
  OnAirMinimap.prototype._applyWorldView = function () {
    if (!this.map) return;
    try {
      this.map.fitBounds(WORLD_BOUNDS, {
        animate: false,
        padding: [4, 4],
        maxZoom: 2,
      });
    } catch (_) {
      try {
        this.map.setView([20, 0], 1);
      } catch (_) {}
    }
  };

  OnAirMinimap.prototype._scheduleSync = function () {
    if (this._userDisabled || !this._rectGroup) return;
    if (this._syncQueued) return;
    this._syncQueued = true;
    var self = this;
    requestAnimationFrame(function () {
      self._syncQueued = false;
      self.sync();
    });
  };

  OnAirMinimap.prototype._onResize = function () {
    if (this.map && this.wrap && !this.wrap.hidden && !this._userDisabled && !this._idleHidden) {
      try {
        this.map.invalidateSize({ animate: false });
      } catch (_) {}
      this._applyWorldView();
      this.sync();
    }
  };

  OnAirMinimap.prototype._bindMainListeners = function (on) {
    if (!this.mainMap) return;
    var fn = on ? 'on' : 'off';
    this.mainMap[fn]('moveend', this._boundSync);
    this.mainMap[fn]('zoomend', this._boundSync);
    this.mainMap[fn]('move', this._boundScheduleSync);
    this.mainMap[fn]('zoom', this._boundScheduleSync);
    /* Main map container aspect changes (rotate, split view) → new getBounds() shape for the orange box */
    this.mainMap[fn]('resize', this._boundSync);
    this.mainMap[fn]('movestart', this._boundAutohideStart);
    this.mainMap[fn]('zoomstart', this._boundAutohideStart);
    this.mainMap[fn]('moveend', this._boundAutohideEnd);
    this.mainMap[fn]('zoomend', this._boundAutohideEnd);
  };

  OnAirMinimap.prototype._onToggleChange = function () {
    var cb = global.document.getElementById('onair-minimap-enabled');
    var on = !!(cb && cb.checked);
    this._userDisabled = !on;
    try {
      global.localStorage.setItem(LS_KEY, on ? '1' : '0');
    } catch (_) {}
    if (!on) {
      this._clearAutohideTimer();
      this._idleHidden = false;
    }
    this._applyWrapVisibility();
    if (this._shouldSyncOverview()) {
      this._bindMainListeners(true);
      var self = this;
      requestAnimationFrame(function () {
        try {
          self.map.invalidateSize({ animate: false });
        } catch (_) {}
        self._applyWorldView();
        self.sync();
        if (self._autohideEnabled) self._scheduleAutohide();
      });
    } else {
      this._bindMainListeners(false);
      if (this._rectGroup) this._rectGroup.clearLayers();
    }
  };

  OnAirMinimap.prototype.init = function () {
    if (this._inited || !this.wrap || !this.mainMap) return;
    var inner = this.wrap.querySelector('.onair-minimap-inner');
    if (!inner) return;

    this._loadPersistedOptions();

    var cb = global.document.getElementById('onair-minimap-enabled');
    try {
      var stored = global.localStorage.getItem(LS_KEY);
      if (stored === '0' && cb) {
        cb.checked = false;
        this._userDisabled = true;
        inner.style.display = 'none';
      }
    } catch (_) {}

    this._syncOptionsFormFromState();
    this._bindOverviewOptionControls();

    this.map = L.map(inner, {
      attributionControl: false,
      zoomControl: false,
      dragging: false,
      touchZoom: false,
      scrollWheelZoom: false,
      doubleClickZoom: false,
      boxZoom: false,
      keyboard: false,
      tap: false,
      preferCanvas: true,
      zoomSnap: 0.25,
      minZoom: 0,
      maxZoom: 5,
    });

    var layer = L.tileLayer(this.opts.tileUrl || CARTO_LIGHT, {
      subdomains: 'abcd',
      maxZoom: 20,
    });
    layer.on('tileerror', function () {
      try {
        inner.style.background = '#e8eef4';
      } catch (_) {}
    });
    layer.addTo(this.map);

    this._rectGroup = L.layerGroup().addTo(this.map);
    this._applyWorldView();
    this._inited = true;

    if (cb) {
      cb.addEventListener('change', this._boundToggle);
    }

    global.addEventListener('resize', this._boundResize);
    global.addEventListener('orientationchange', this._boundOrientation);
  };

  OnAirMinimap.prototype.setVisible = function (show) {
    if (!this.wrap) return;
    this._broadcastWantsVisible = !!show;
    if (!show) {
      this._clearAutohideTimer();
      this._idleHidden = false;
    }
    this._applyWrapVisibility();
    if (!this._inited) return;
    if (this._shouldSyncOverview()) {
      this._bindMainListeners(true);
      var self = this;
      requestAnimationFrame(function () {
        try {
          self.map.invalidateSize({ animate: false });
        } catch (_) {}
        self._applyWorldView();
        self.sync();
        if (self._autohideEnabled) self._scheduleAutohide();
      });
    } else {
      this._bindMainListeners(false);
    }
  };

  OnAirMinimap.prototype.sync = function () {
    if (!this.map || !this._rectGroup || !this.mainMap) return;
    if (this._userDisabled) return;
    if (this._idleHidden) return;

    var b;
    try {
      b = this.mainMap.getBounds();
    } catch (_) {
      return;
    }
    if (!b || !b.isValid || !b.isValid()) return;

    this._rectGroup.clearLayers();

    var r = L.rectangle(b, {
      color: '#ea580c',
      weight: 2,
      opacity: 1,
      fillColor: '#f97316',
      fillOpacity: 0.24,
      interactive: false,
      pane: 'overlayPane',
    });
    this._rectGroup.addLayer(r);
  };

  OnAirMinimap.prototype.destroy = function () {
    global.removeEventListener('resize', this._boundResize);
    global.removeEventListener('orientationchange', this._boundOrientation);
    this._clearAutohideTimer();
    this._cancelWrapFade();
    if (this.wrap) {
      this._finalizeWrapHidden();
    }
    var cb = global.document.getElementById('onair-minimap-enabled');
    if (cb) cb.removeEventListener('change', this._boundToggle);
    this._bindMainListeners(false);
    if (this.map) {
      try {
        this.map.remove();
      } catch (_) {}
      this.map = null;
    }
    this._inited = false;
  };

  global.OnAirMinimap = OnAirMinimap;
})(typeof window !== 'undefined' ? window : this);
