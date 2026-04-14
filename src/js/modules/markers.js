// ===== MARKERS MODULE =====
// Toolbar / map markers: `assets/icon_svgs` for generic slots; `flag_iran` / `flag_usa` use animated WebP sheets (ONMAP_FLAG_IMAGE).

class MarkerSystem {
  /** Animated WebP sprite sheets (see `TOUCH_CONFIG.map.flagSprite` for grid + frame size). */
  static ONMAP_FLAG_IMAGE = {
    flag_iran: 'assets/onmap_assets/1_markers/4_Flags/1_Iran.webp',
    flag_usa: 'assets/onmap_assets/1_markers/4_Flags/2_USA.webp'
  };

  /** @deprecated use ONMAP_FLAG_IMAGE */
  static get ONMAP_FLAG_WEBP() {
    return MarkerSystem.ONMAP_FLAG_IMAGE;
  }

  /** @returns {{ cols: number, rows: number, cellPx: number, fps: number, mapCellStep: number, animateWave: boolean }} */
  static getFlagSpriteLayout() {
    const s = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.flagSprite;
    return {
      cols: Math.max(1, parseInt(s && s.cols, 10) || 12),
      rows: Math.max(1, parseInt(s && s.rows, 10) || 12),
      cellPx: Math.max(1, parseInt(s && s.cellPx, 10) || 192),
      fps: Math.max(1, parseInt(s && s.fps, 10) || 12),
      mapCellStep: Math.max(8, parseInt(s && s.mapCellStep, 10) || 52),
      animateWave: !!(s && s.animateWave === true)
    };
  }

  /**
   * Fractional insets inside each sprite cell (trim pole / padding). Visible area = (1-l-r) × (1-t-b).
   * @returns {{ left: number, top: number, right: number, bottom: number, cropW: number, cropH: number }}
   */
  static getFlagSpriteCrop() {
    const s = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.flagSprite;
    const c = s && s.frameCrop;
    let left = c && Number(c.left);
    let top = c && Number(c.top);
    let right = c && Number(c.right);
    let bottom = c && Number(c.bottom);
    if (!Number.isFinite(left)) left = 0;
    if (!Number.isFinite(top)) top = 0;
    if (!Number.isFinite(right)) right = 0;
    if (!Number.isFinite(bottom)) bottom = 0;
    left = Math.min(Math.max(left, 0), 0.48);
    top = Math.min(Math.max(top, 0), 0.48);
    right = Math.min(Math.max(right, 0), 0.48);
    bottom = Math.min(Math.max(bottom, 0), 0.48);
    let cropW = 1 - left - right;
    let cropH = 1 - top - bottom;
    if (cropW < 0.06) cropW = 0.06;
    if (cropH < 0.06) cropH = 0.06;
    return { left, top, right, bottom, cropW, cropH };
  }

  /** Stable id fragment: letters/digits/underscore only (avoids fragile @keyframes / id parsing). */
  static _flagSpriteKeyframeIdSuffix(cellStep) {
    const { cols, rows } = MarkerSystem.getFlagSpriteLayout();
    const { left, top, right, bottom } = MarkerSystem.getFlagSpriteCrop();
    const L = Math.round(left * 100);
    const T = Math.round(top * 100);
    const R = Math.round(right * 100);
    const B = Math.round(bottom * 100);
    return `s${cellStep}_g${cols}_${rows}_L${L}T${T}R${R}B${B}`;
  }

  static flagSpriteAnimationName(cellStep) {
    return `touchfs_anim_${MarkerSystem._flagSpriteKeyframeIdSuffix(cellStep)}`;
  }

  /**
   * Absolute asset URL from site root (avoids wrong resolution when the page URL has extra path segments).
   * @param {string} rel e.g. `assets/onmap_assets/...`
   */
  static absRootAssetUrl(rel) {
    if (typeof window === 'undefined' || !window.location) return String(rel || '');
    const rel0 = String(rel || '').replace(/^\/+/, '');
    const encoded = rel0.split('/').map((s) => encodeURIComponent(s)).join('/');
    try {
      // file: and some embedded contexts report origin as the string "null" — that breaks `new URL(path, origin)`.
      if (String(window.location.protocol || '').toLowerCase() === 'file:') {
        return new URL(encoded, window.location.href).href;
      }
      const path = '/' + encoded;
      const o = window.location.origin;
      if (o && o !== 'null' && o !== 'undefined') {
        return new URL(path, o).href;
      }
      return new URL(path, window.location.href).href;
    } catch (_) {
      try {
        return new URL(encoded, window.location.href).href;
      } catch (__) {
        return '/' + encoded;
      }
    }
  }

  /**
   * Injects @keyframes for stepping the sprite sheet. `cellStep` = CSS px for one full source cell.
   * `frameCrop` offsets background-position so only the cloth (not pole/margins) sits in the viewport.
   */
  static ensureFlagSpriteKeyframes(cellStep) {
    const step = Math.max(8, Math.round(Number(cellStep) || 32));
    const { cols, rows } = MarkerSystem.getFlagSpriteLayout();
    const { left, top } = MarkerSystem.getFlagSpriteCrop();
    const styleId = `touchfs_kf_style_${MarkerSystem._flagSpriteKeyframeIdSuffix(step)}`;
    if (typeof document === 'undefined' || document.getElementById(styleId)) return;
    const frames = cols * rows;
    const name = MarkerSystem.flagSpriteAnimationName(step);
    const ox = left * step;
    const oy = top * step;
    let css = `@keyframes ${name} {\n`;
    for (let f = 0; f < frames; f++) {
      const col = f % cols;
      const row = Math.floor(f / cols);
      const x = -(col * step + ox);
      const y = -(row * step + oy);
      const bp = `background-position: ${x}px ${y}px`;
      const t0 = (f / frames) * 100;
      const t1 = ((f + 1) / frames) * 100 - 0.00005;
      css += `  ${t0.toFixed(5)}%, ${t1.toFixed(5)}% { ${bp}; }\n`;
    }
    css += `  100% { background-position: ${-ox}px ${-oy}px; }\n}\n`;
    const st = document.createElement('style');
    st.id = styleId;
    st.textContent = css;
    document.head.appendChild(st);
  }

  /**
   * Apply WebP sprite as CSS background. `animated` false = first frame only (e.g. loading placeholder).
   * @param {HTMLElement} el
   * @param {string} bgUrl absolute URL to .webp
   * @param {number} displayPx width/height of one frame on screen
   * @param {boolean} [animated=true]
   */
  static styleFlagSpriteElement(el, bgUrl, displayPx, animated = true) {
    if (!el || !bgUrl) return;
    const thumbMax = Math.max(8, Math.round(Number(displayPx) || 32));
    const layout0 = MarkerSystem.getFlagSpriteLayout();
    const { cols, rows } = layout0;
    const { left, top, cropW, cropH } = MarkerSystem.getFlagSpriteCrop();
    // Fit cropped rect inside the thumb box (max dimension ~= thumbMax).
    const cellStep = Math.max(8, Math.round(thumbMax / Math.max(cropW, cropH, 0.01)));
    const viewW = Math.max(8, Math.round(cellStep * cropW));
    const viewH = Math.max(8, Math.round(cellStep * cropH));
    const bgW = `${cols * cellStep}px`;
    const bgH = `${rows * cellStep}px`;
    const ox = Math.round(left * cellStep);
    const oy = Math.round(top * cellStep);
    const url = JSON.stringify(String(bgUrl));
    el.style.setProperty('background-image', `url(${url})`, 'important');
    el.style.setProperty('background-repeat', 'no-repeat', 'important');
    el.style.setProperty('background-size', `${bgW} ${bgH}`, 'important');
    el.style.setProperty('background-position', `${-ox}px ${-oy}px`, 'important');
    el.style.setProperty('width', `${viewW}px`, 'important');
    el.style.setProperty('height', `${viewH}px`, 'important');
    el.style.setProperty('min-width', `${viewW}px`, 'important');
    el.style.setProperty('min-height', `${viewH}px`, 'important');
    el.style.setProperty('max-width', `${viewW}px`, 'important');
    el.style.setProperty('max-height', `${viewH}px`, 'important');
    el.style.setProperty('box-sizing', 'border-box', 'important');
    el.style.setProperty('flex-shrink', '0', 'important');
    el.style.setProperty('overflow', 'hidden', 'important');
    el.style.pointerEvents = 'none';
    el.style.display = 'block';
    const wave = !!(animated && layout0.animateWave);
    if (wave) {
      MarkerSystem.ensureFlagSpriteKeyframes(cellStep);
      const { fps } = layout0;
      const frames = cols * rows;
      const dur = frames / fps;
      const name = MarkerSystem.flagSpriteAnimationName(cellStep);
      el.style.setProperty('animation', `${name} ${dur}s linear infinite`, 'important');
    } else {
      el.style.setProperty('animation', 'none', 'important');
    }
  }

  /**
   * On-map size multiplier for markers placed from the Live Data / map toolbar (1 = 100%, 3 = 300%).
   * Optional: `TOUCH_CONFIG.map.toolbarMarkerPlacementScale` (number, clamped 0.5–5).
   */
  static toolbarPlacementScale() {
    try {
      const m = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
      const v = Number(m && m.toolbarMarkerPlacementScale);
      if (Number.isFinite(v) && v > 0) return Math.min(5, Math.max(0.5, v));
    } catch (_) {}
    return 3;
  }

  /**
   * Visual scale + visibility for Live Data markers at map zoom `z` (Leaflet zoom: lower = further out).
   * @returns {{ scale: number, visible: boolean }}
   */
  static liveToolbarZoomVisuals(z) {
    let enabled = true;
    let zRef = 12;
    let grow = 1.11;
    let sMin = 0.14;
    let sMax = 1.12;
    let hideBelow = null;
    try {
      const m = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
      if (m && m.liveToolbarMarkerZoomEnabled === false) return { scale: 1, visible: true };
      if (m) {
        const er = Number(m.liveToolbarMarkerZoomReference);
        const eg = Number(m.liveToolbarMarkerZoomGrowFactor);
        const emn = Number(m.liveToolbarMarkerZoomScaleMin);
        const emx = Number(m.liveToolbarMarkerZoomScaleMax);
        if (Number.isFinite(er)) zRef = er;
        if (Number.isFinite(eg) && eg > 1) grow = eg;
        if (Number.isFinite(emn) && emn > 0) sMin = emn;
        if (Number.isFinite(emx) && emx > 0) sMax = Math.max(sMin, emx);
        const hz = m.liveToolbarMarkerHideBelowZoom;
        if (hz != null && Number.isFinite(Number(hz))) hideBelow = Number(hz);
      }
    } catch (_) {}
    const zz = Number(z);
    if (!Number.isFinite(zz)) return { scale: 1, visible: true };
    if (hideBelow != null && zz < hideBelow) return { scale: 1, visible: false };
    let scale = Math.pow(grow, zz - zRef);
    scale = Math.min(sMax, Math.max(sMin, scale));
    return { scale, visible: true };
  }

  /** Inner node for zoom transform (Leaflet owns translate on `.leaflet-marker-icon`). */
  static _liveToolbarZoomContentEl(markerIconEl) {
    if (!markerIconEl || !markerIconEl.querySelector) return null;
    return (
      markerIconEl.querySelector('.touch-map-marker-toolbar-svg') ||
      markerIconEl.querySelector('.touch-map-marker-onmap-flag') ||
      markerIconEl.querySelector('.generic-marker-icon')
    );
  }

  static _liveToolbarZoomTransformOrigin(marker) {
    try {
      const icon = marker.options && marker.options.icon;
      const o = icon && icon.options;
      const sz = o && o.iconSize;
      const an = o && o.iconAnchor;
      if (sz && an && Array.isArray(sz) && Array.isArray(an)) {
        const h = Number(sz[1]);
        const ay = Number(an[1]);
        if (Number.isFinite(h) && Number.isFinite(ay) && ay >= h - 1) return '50% 100%';
      }
    } catch (_) {}
    return '50% 50%';
  }

  static _TOOLBAR_MARKER_ICON_COLOR_LS = 'touch_toolbar_marker_icon_color';

  /** @param {*} c */
  static _normalizeIconColor(c) {
    if (c == null) return null;
    const s = String(c).trim();
    if (!s || /^original$/i.test(s)) return null;
    if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
    if (/^#[0-9a-f]{3}$/i.test(s)) {
      return (
        '#' +
        s[1].toLowerCase() +
        s[1].toLowerCase() +
        s[2].toLowerCase() +
        s[2].toLowerCase() +
        s[3].toLowerCase() +
        s[3].toLowerCase()
      );
    }
    return null;
  }

  /** Saved tint for Live Data / toolbar SVG markers on the map (null = original asset colors). */
  static toolbarIconFillColor() {
    try {
      const m = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
      const cfg = m && m.toolbarMarkerIconColor != null ? MarkerSystem._normalizeIconColor(m.toolbarMarkerIconColor) : null;
      if (cfg) return cfg;
      const raw = localStorage.getItem(MarkerSystem._TOOLBAR_MARKER_ICON_COLOR_LS);
      return MarkerSystem._normalizeIconColor(raw);
    } catch (_) {
      return null;
    }
  }

  /**
   * @param {{ iconColor?: *, fromSceneToolbarRestore?: boolean }} [opts]
   * @returns {string|null}
   */
  static _resolveToolbarIconColorForPlace(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    if (Object.prototype.hasOwnProperty.call(o, 'iconColor')) {
      return MarkerSystem._normalizeIconColor(o.iconColor);
    }
    if (o.fromSceneToolbarRestore) return null;
    return MarkerSystem.toolbarIconFillColor();
  }

  /**
   * CSS `url('…')` safe to embed inside `style="..."` on HTML (double-quoted attr).
   * Do not use JSON.stringify — its double quotes break the attribute and markers vanish on tint.
   */
  static _toolbarMaskUrlCssFragment(url) {
    let s = String(url || '');
    s = s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    s = s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    return `url('${s}')`;
  }

  /** @type {Map<string, string>|null} */
  static _toolbarSvgSourceTextByUrl = null;

  static _toolbarSvgSourceMap() {
    if (!MarkerSystem._toolbarSvgSourceTextByUrl) MarkerSystem._toolbarSvgSourceTextByUrl = new Map();
    return MarkerSystem._toolbarSvgSourceTextByUrl;
  }

  /** Canonical cache key for absolute SVG asset URLs. */
  static _toolbarSvgCacheKey(url) {
    try {
      const u = new URL(String(url || '').trim());
      u.hash = '';
      return u.href;
    } catch (_) {
      return String(url || '').trim();
    }
  }

  /**
   * Toolbar art uses fill `#6B6560`; swap to the chosen tint for solid-colored on-map icons.
   * @param {string} svgText
   * @param {string} hexNorm `#rrggbb` lowercase
   */
  static _tintToolbarSvgMarkup(svgText, hexNorm) {
    return String(svgText || '').replace(/#6b6560/gi, hexNorm);
  }

  /**
   * `data:image/svg+xml,...` when markup for `url` is cached; otherwise null (caller uses mask fallback).
   */
  static _toolbarTintedSvgDataUrl(url, hexNorm) {
    const key = MarkerSystem._toolbarSvgCacheKey(url);
    const raw = MarkerSystem._toolbarSvgSourceMap().get(key);
    if (!raw || !hexNorm) return null;
    const tinted = MarkerSystem._tintToolbarSvgMarkup(raw, hexNorm);
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(tinted);
  }

  /** @type {Promise<void>|null} */
  static _toolbarSvgPreloadPromise = null;

  /**
   * Prefetch `assets/icon_svgs` sources so tinted markers can use `<img data:…>` (solid fills).
   * Safe to call multiple times; refreshes marker icons when finished.
   */
  static preloadToolbarMapSvgSources() {
    if (MarkerSystem._toolbarSvgPreloadPromise) return MarkerSystem._toolbarSvgPreloadPromise;
    MarkerSystem._toolbarSvgPreloadPromise = (async () => {
      const svgTextByUrl = MarkerSystem._toolbarSvgSourceMap();
      const urls = new Set();
      try {
        for (let i = 1; i <= 22; i++) {
          const id = `map-svg-${String(i).padStart(2, '0')}`;
          const u =
            typeof window.TOUCH_resolveToolbarIconUrl === 'function' ? window.TOUCH_resolveToolbarIconUrl(id) : null;
          if (u) urls.add(MarkerSystem._toolbarSvgCacheKey(u));
        }
      } catch (_) {}
      try {
        const files = MarkerSystem.TOOLBAR_MARKER_SVG_FILES || {};
        for (const f of Object.values(files)) {
          urls.add(MarkerSystem._toolbarSvgCacheKey(MarkerSystem.absRootAssetUrl(`assets/icon_svgs/${f}`)));
        }
      } catch (_) {}
      try {
        try {
          if (typeof window.TOUCH_trafficPlanningMarkers === 'function') {
            window.TOUCH_trafficPlanningMarkers().forEach((m) => {
              const rel = m && m.svg ? String(m.svg) : '';
              if (!rel) return;
              urls.add(MarkerSystem._toolbarSvgCacheKey(MarkerSystem.absRootAssetUrl(rel)));
            });
          }
        } catch (_) {}
      } catch (_) {}
      await Promise.all(
        [...urls].map(async (key) => {
          if (!key || svgTextByUrl.has(key)) return;
          try {
            const r = await fetch(key, { cache: 'force-cache' });
            if (!r.ok) return;
            const t = await r.text();
            if (t && /<svg[\s>]/i.test(t)) svgTextByUrl.set(key, t);
          } catch (_) {}
        })
      );
      try {
        const app = window._appInstance || window.app;
        const ms = app && typeof app.getMarkerSystem === 'function' && app.getMarkerSystem();
        if (ms && typeof ms.refreshLiveToolbarMarkerAppearance === 'function') ms.refreshLiveToolbarMarkerAppearance();
      } catch (_) {}
    })();
    return MarkerSystem._toolbarSvgPreloadPromise;
  }

  /**
   * Inner HTML for toolbar SVG: solid fill via CSS mask when `colorHex` is set, else `<img>`.
   * @param {string} url
   * @param {number} innerPx
   * @param {string|null} colorHex
   */
  static _toolbarSvgInnerHtml(url, innerPx, colorHex) {
    const color = MarkerSystem._normalizeIconColor(colorHex);
    if (!color) {
      const src = String(url || '').replace(/"/g, '&quot;');
      return (
        `<img src="${src}" alt="" width="${innerPx}" height="${innerPx}" draggable="false" ` +
        `style="width:${innerPx}px;height:${innerPx}px;object-fit:contain;display:block;pointer-events:none;" />`
      );
    }
    const dataUrl = MarkerSystem._toolbarTintedSvgDataUrl(url, color);
    if (dataUrl) {
      const src = dataUrl.replace(/"/g, '&quot;');
      return (
        `<img class="touch-marker-toolbar-svg-fill touch-marker-toolbar-svg-fill--data" src="${src}" alt="" ` +
        `width="${innerPx}" height="${innerPx}" draggable="false" ` +
        `style="width:${innerPx}px;height:${innerPx}px;object-fit:contain;display:block;pointer-events:none;" />`
      );
    }
    const mask = MarkerSystem._toolbarMaskUrlCssFragment(url);
    return (
      `<div class="touch-marker-toolbar-svg-fill" style="width:${innerPx}px;height:${innerPx}px;background-color:${color};` +
      `-webkit-mask-image:${mask};mask-image:${mask};-webkit-mask-source-type:alpha;mask-mode:alpha;` +
      `-webkit-mask-size:contain;mask-size:contain;` +
      `-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;-webkit-mask-position:center;mask-position:center;` +
      `pointer-events:none;box-sizing:border-box;"></div>`
    );
  }

  /** Same filenames as toolbar icon map (marker types → SVG under assets/icon_svgs). */
  static TOOLBAR_MARKER_SVG_FILES = {
    pin: 'Button.svg',
    radar_green: 'Button 2.svg',
    radar_red: 'Button 2.svg',
    explosion: 'Button 3.svg',
    flag: 'Button_margin 9.svg',
    flag_iran: 'Button_margin 9.svg',
    flag_usa: 'Button_margin 9.svg',
    soldier: 'Button 5.svg'
  };

  constructor(mapCore) {
    this.mapCore = mapCore;
    this.map = mapCore.getMap();
    
    if (!this.map) {
      window.logger.error('markers', '❌ Map not available in MarkerSystem constructor');
      return;
    }
    
    this.activeMarker = null;
    this.dragging = false; // Flag to track if any marker is being dragged

    this.setupMarkerEvents();

    this._liveToolbarZoomRaf = null;
    if (!this._liveToolbarZoomListenerBound) {
      this._liveToolbarZoomListenerBound = true;
      this._boundLiveToolbarZoomSync = () => {
        if (this._liveToolbarZoomRaf != null) return;
        this._liveToolbarZoomRaf = requestAnimationFrame(() => {
          this._liveToolbarZoomRaf = null;
          try {
            this.syncLiveToolbarMarkersZoomVisuals();
          } catch (_) {}
        });
      };
      this.map.on('zoom zoomend', this._boundLiveToolbarZoomSync);
    }
    setTimeout(() => {
      try {
        this.syncLiveToolbarMarkersZoomVisuals();
      } catch (_) {}
    }, 0);

    try {
      MarkerSystem.preloadToolbarMapSvgSources().catch(() => {});
    } catch (_) {}
  }

  setupMarkerEvents() {
    // Marker placement events are now handled by telestration.js onMapClick
    // This method kept for compatibility but events handled elsewhere
  }

  setActiveMarker(markerType) {
    this.activeMarker = markerType;
    // `telestration.setTool` toggles `.active`, but reinforce map icon slots here: those
    // buttons use `<img>` assets (currentColor does nothing) and other code can race DOM.
    this._syncMapSvgToolbarActive(markerType);
  }

  /** Placement + utility map-svg buttons (placement may reparent into modular left column). */
  _syncMapSvgToolbarActive(markerType) {
    const placement = document.getElementById('touch-toolbar-map-icons-placement');
    const utilities = document.getElementById('touch-toolbar-map-icons-utilities');
    const id = markerType && String(markerType);
    [placement, utilities].filter(Boolean).forEach((root) => {
      root.querySelectorAll('.tool-btn.svg-btn').forEach((btn) => btn.classList.remove('active'));
    });
    if (id && id.startsWith('map-svg-')) {
      const button = document.getElementById(id);
      if (button) button.classList.add('active');
    }
  }

  /**
   * Clear stored active marker id. By default also strips `.active` from all
   * `.touch-toolbar-tool-grid` buttons (legacy callers). Telestration `setTool`
   * repaints toolbar state immediately after — pass `{ syncToolbar: false }` so
   * we do not remove the `.active` class that was just applied to the new tool.
   * @param {{ syncToolbar?: boolean }} [options]
   */
  clearActiveMarker(options) {
    const syncToolbar = !options || options.syncToolbar !== false;
    this.activeMarker = null;
    if (syncToolbar) this.updateMarkerButtons();
    else this._syncMapSvgToolbarActive(null);
  }

  hasMarkerType(markerType) {
    const k = String(markerType || '').trim();
    if (!k) return false;
    if (k === 'tool-navigate' || k === 'undo-last' || k === 'clear-all') return false;
    if (k === 'map-svg-01' || k === 'map-svg-22' || k === 'map-svg-11' || k === 'map-svg-12') return false; /* zoom / undo / clear strip */
    if (k.startsWith('map-svg-')) return true;
    if (k.startsWith('tp-')) return true;
    if (k.startsWith('tool-') || k.startsWith('marker-') || k.startsWith('anim-')) return true;
    if (window.TOOLBAR_CONFIG && window.TOOLBAR_CONFIG.markers) {
      const configuredMarkers = Object.keys(window.TOOLBAR_CONFIG.markers.items);
      if (configuredMarkers.includes(k)) return true;
    }
    const markerTypes = ['pin', 'radar_green', 'radar_red', 'explosion', 'flag', 'flag_iran', 'flag_usa', 'soldier'];
    return markerTypes.includes(k);
  }

  getActiveMarker() {
    return this.activeMarker;
  }
  
  isDragging() {
    return this.dragging;
  }

  updateMarkerButtons() {
    document.querySelectorAll('.touch-toolbar-tool-grid .tool-btn').forEach((btn) => btn.classList.remove('active'));
    if (this.activeMarker) {
      const button = document.getElementById(this.activeMarker);
      if (button) button.classList.add('active');
    }
  }

  /**
   * @param {string} type
   * @param {L.LatLng} latlng
   * @param {{ fromSceneToolbarRestore?: boolean }} [opts] When true (story apply restore only), Undo skips this marker so live telestration/pins stay reversible.
   */
  placeMarker(type, latlng, opts) {
    const options = opts && typeof opts === 'object' ? opts : {};
    const io = { iconColor: MarkerSystem._resolveToolbarIconColorForPlace(options) };
    let markerIcon;

    switch (type) {
      case 'pin':
        markerIcon = this.createPinIcon(io);
        break;
      case 'radar_green':
      case 'radar_red':
        markerIcon = this.createRadarIcon(type, io);
        break;
      case 'soldier':
        markerIcon = this.createSoldierIcon(io);
        break;
      case 'explosion':
        markerIcon = this.createExplosionIcon(io);
        break;
      case 'flag':
      case 'flag_iran':
      case 'flag_usa':
        markerIcon = this.createFlagIcon(type, io);
        break;
      default:
        if (String(type || '').startsWith('tp-')) {
          markerIcon = this.createTrafficPlanningDivIcon(type, io);
        } else {
          markerIcon = this.createGenericIcon(type);
        }
    }

    const marker = L.marker(latlng, {
      icon: markerIcon,
      draggable: true // Enable dragging for all markers
    }).addTo(this.map);

    window.logger && window.logger.log('✅ Marker placed on map:', 'markers', type, marker);
    const sm = window.storyManager;
    const toolbarInScenes = !!(
      sm &&
      typeof sm.showLiveToolbarMarkersEffective === 'function' &&
      sm.showLiveToolbarMarkersEffective()
    );
    // Always tag toolbar markers so clear / snapshot can tell them from telestration layers.
    // Persistence in JSON still follows showLiveToolbarMarkers (see story-manager buildStoryPayload).
    marker._touchLiveMarkerKind = type;
    marker._touchLiveMarkerIconColor = io.iconColor;
    if (options.fromSceneToolbarRestore) marker._touchLiveMarkerFromSceneRestore = true;

    // Add drag event handlers
    marker.on('dragstart', () => {
      // Set dragging flag
      this.dragging = true;
      
      // Temporarily disable map panning while dragging marker
      this.map.dragging.disable();
      
      // CRITICAL: Temporarily disable animation path drawing during marker drag
      if (window.app && window.app.getAnimationSystem()) {
        window.app.getAnimationSystem()._markerBeingDragged = true;
      }
    });
    
    marker.on('drag', () => {
      // Ensure dragging flag stays true during drag
      this.dragging = true;
    });
    
    marker.on('dragend', (e) => {
      // Clear dragging flag
      this.dragging = false;
      
      // Re-enable map panning after dragging
      this.map.dragging.enable();
      
      // CRITICAL: Re-enable animation path drawing after marker drag
      if (window.app && window.app.getAnimationSystem()) {
        window.app.getAnimationSystem()._markerBeingDragged = false;
      }
      const appInst = window._appInstance || window.app;
      if (toolbarInScenes && appInst && typeof appInst._isSceneEditModeActive === 'function' && appInst._isSceneEditModeActive()
        && typeof appInst._markSceneDirty === 'function') {
        appInst._markSceneDirty(true);
      }
    });
    
    this.mapCore.addDrawing(marker);
    
    // Re-enable map interactions after placing marker
    if (this.mapCore.enableMapInteraction) {
      this.mapCore.enableMapInteraction();
    }

    const appInst2 = window._appInstance || window.app;
    if (toolbarInScenes && appInst2 && typeof appInst2._isSceneEditModeActive === 'function' && appInst2._isSceneEditModeActive()
      && typeof appInst2._markSceneDirty === 'function') {
      appInst2._markSceneDirty(true);
    }

    try {
      this.syncLiveToolbarMarkersZoomVisuals();
    } catch (_) {}

    return marker;
  }

  /**
   * Map marker using the same SVG URL as a main-toolbar button id (tool-*, anim-*, etc.).
   */
  createDivIconFromToolbarButtonId(buttonId, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const url =
      typeof window.TOUCH_resolveToolbarIconUrl === 'function' ? window.TOUCH_resolveToolbarIconUrl(buttonId) : null;
    if (!url) return null;
    const sc = MarkerSystem.toolbarPlacementScale();
    const box = Math.max(16, Math.round(52 * sc));
    const inner = Math.max(12, Math.round(40 * sc));
    const ax = Math.round(box / 2);
    const ay = Math.round(box / 2);
    const safeCls = String(buttonId).replace(/[^a-z0-9_-]/gi, '_');
    const innerHtml = MarkerSystem._toolbarSvgInnerHtml(url, inner, o.iconColor);
    const html = `<div class="touch-gl-tilt-nudge touch-map-marker-toolbar-svg touch-marker-tb-icon" style="width:${box}px;height:${box}px;display:flex;align-items:center;justify-content:center;pointer-events:none;">
      ${innerHtml}
    </div>`;
    return L.divIcon({
      html,
      iconSize: [box, box],
      iconAnchor: [ax, ay],
      className: `touch-toolbar-placement-marker touch-tb-${safeCls}`
    });
  }

  placeToolbarIconMarker(buttonId, latlng, opts) {
    const options = opts && typeof opts === 'object' ? opts : {};
    const iconColor = MarkerSystem._resolveToolbarIconColorForPlace(options);
    const markerIcon = this.createDivIconFromToolbarButtonId(buttonId, { iconColor });
    if (!markerIcon) {
      window.logger && window.logger.warn('markers', 'No toolbar SVG for button id', buttonId);
      return null;
    }
    const marker = L.marker(latlng, {
      icon: markerIcon,
      draggable: true
    }).addTo(this.map);

    window.logger && window.logger.log('✅ Toolbar SVG marker placed:', 'markers', buttonId, marker);
    const sm = window.storyManager;
    const toolbarInScenes = !!(
      sm &&
      typeof sm.showLiveToolbarMarkersEffective === 'function' &&
      sm.showLiveToolbarMarkersEffective()
    );
    marker._touchLiveMarkerKind = buttonId;
    marker._touchLiveMarkerIconColor = iconColor;
    if (options.fromSceneToolbarRestore) marker._touchLiveMarkerFromSceneRestore = true;

    marker.on('dragstart', () => {
      this.dragging = true;
      this.map.dragging.disable();
      if (window.app && window.app.getAnimationSystem()) {
        window.app.getAnimationSystem()._markerBeingDragged = true;
      }
    });
    marker.on('drag', () => {
      this.dragging = true;
    });
    marker.on('dragend', () => {
      this.dragging = false;
      this.map.dragging.enable();
      if (window.app && window.app.getAnimationSystem()) {
        window.app.getAnimationSystem()._markerBeingDragged = false;
      }
      const appInst = window._appInstance || window.app;
      if (
        toolbarInScenes &&
        appInst &&
        typeof appInst._isSceneEditModeActive === 'function' &&
        appInst._isSceneEditModeActive() &&
        typeof appInst._markSceneDirty === 'function'
      ) {
        appInst._markSceneDirty(true);
      }
    });

    this.mapCore.addDrawing(marker);
    if (this.mapCore.enableMapInteraction) {
      this.mapCore.enableMapInteraction();
    }
    const appInst2 = window._appInstance || window.app;
    if (
      toolbarInScenes &&
      appInst2 &&
      typeof appInst2._isSceneEditModeActive === 'function' &&
      appInst2._isSceneEditModeActive() &&
      typeof appInst2._markSceneDirty === 'function'
    ) {
      appInst2._markSceneDirty(true);
    }
    try {
      this.syncLiveToolbarMarkersZoomVisuals();
    } catch (_) {}
    return marker;
  }

  /**
   * Restore or place a live toolbar marker from stored `kind` (short marker types or full `tool-*` / `anim-*` ids).
   */
  placeLiveToolbarMarker(kind, latlng, opts) {
    const k = String(kind || '').trim();
    if (!k) return null;
    if (k.startsWith('tool-') || k.startsWith('anim-')) {
      return this.placeToolbarIconMarker(k, latlng, opts);
    }
    if (k.startsWith('map-svg-')) {
      const useFlagArt =
        (typeof window.TOUCH_isFlagPickerMapSvgTool === 'function' && window.TOUCH_isFlagPickerMapSvgTool(k)) ||
        k === ((typeof window !== 'undefined' && window.TOUCH_FLAG_MAP_SVG_SLOT) || 'map-svg-20');
      if (useFlagArt) {
        const ft = (window.app && window.app.currentFlagType) || 'flag_iran';
        return this.placeMarker(ft, latlng, opts);
      }
      return this.placeToolbarIconMarker(k, latlng, opts);
    }
    return this.placeMarker(k, latlng, opts);
  }

  /**
   * Rebuild icons for all live toolbar markers using the current tint in localStorage.
   */
  refreshLiveToolbarMarkerAppearance() {
    if (!this.mapCore || typeof this.mapCore.getAllDrawings !== 'function') return;
    const fill = MarkerSystem.toolbarIconFillColor();
    const drawings = this.mapCore.getAllDrawings();
    drawings.forEach((d) => {
      if (!d || !d._touchLiveMarkerKind || typeof d.setIcon !== 'function') return;
      if (!this.hasMarkerType(d._touchLiveMarkerKind)) return;
      d._touchLiveMarkerIconColor = fill;
      const icon = this.makeLiveToolbarDivIcon(String(d._touchLiveMarkerKind), fill);
      if (icon) {
        try {
          d.setIcon(icon);
        } catch (e) {
          try {
            window.logger && window.logger.warn('markers', 'setIcon failed', e);
          } catch (_) {}
        }
      }
    });
    try {
      this.syncLiveToolbarMarkersZoomVisuals();
    } catch (_) {}
  }

  /**
   * Shrink (or hide) Live Data markers when zoomed out — applies `transform` on inner content so Leaflet
   * icon positioning is unchanged.
   */
  syncLiveToolbarMarkersZoomVisuals() {
    if (!this.map || !this.mapCore || typeof this.mapCore.getAllDrawings !== 'function') return;
    let enabled = true;
    try {
      const m = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
      if (m && m.liveToolbarMarkerZoomEnabled === false) enabled = false;
    } catch (_) {}
    const z = this.map.getZoom();
    const vis = enabled ? MarkerSystem.liveToolbarZoomVisuals(z) : { scale: 1, visible: true };
    const drawings = this.mapCore.getAllDrawings();
    for (let i = 0; i < drawings.length; i++) {
      const d = drawings[i];
      if (!d || !d._touchLiveMarkerKind) continue;
      const el = typeof d.getElement === 'function' ? d.getElement() : null;
      if (!el) continue;
      const inner = MarkerSystem._liveToolbarZoomContentEl(el);
      if (!inner) continue;
      if (!enabled) {
        inner.style.removeProperty('transform');
        inner.style.removeProperty('transform-origin');
        inner.style.removeProperty('opacity');
        inner.style.removeProperty('pointer-events');
        continue;
      }
      inner.style.transformOrigin = MarkerSystem._liveToolbarZoomTransformOrigin(d);
      inner.style.opacity = vis.visible ? '1' : '0';
      if (!vis.visible) {
        inner.style.removeProperty('transform');
      } else if (Math.abs(vis.scale - 1) > 0.0005) {
        inner.style.transform = `scale(${vis.scale.toFixed(4)})`;
      } else {
        inner.style.removeProperty('transform');
      }
    }
  }

  /**
   * Leaflet DivIcon for a persisted toolbar marker kind (no map side effects).
   * @param {string} kind
   * @param {string|null} iconColor
   */
  makeLiveToolbarDivIcon(kind, iconColor) {
    const k = String(kind || '').trim();
    const io = { iconColor };
    if (k.startsWith('tool-') || k.startsWith('anim-')) {
      return this.createDivIconFromToolbarButtonId(k, io);
    }
    if (k.startsWith('map-svg-')) {
      const useFlagArt =
        (typeof window.TOUCH_isFlagPickerMapSvgTool === 'function' && window.TOUCH_isFlagPickerMapSvgTool(k)) ||
        k === ((typeof window !== 'undefined' && window.TOUCH_FLAG_MAP_SVG_SLOT) || 'map-svg-20');
      if (useFlagArt) {
        const ft = (window.app && window.app.currentFlagType) || 'flag_iran';
        return this.createFlagIcon(ft, io);
      }
      return this.createDivIconFromToolbarButtonId(k, io);
    }
    if (k === 'pin') return this.createPinIcon(io);
    if (k === 'radar_green' || k === 'radar_red') return this.createRadarIcon(k, io);
    if (k === 'soldier') return this.createSoldierIcon(io);
    if (k === 'explosion') return this.createExplosionIcon(io);
    if (k === 'flag' || k === 'flag_iran' || k === 'flag_usa') return this.createFlagIcon(k, io);
    if (k.startsWith('tp-')) return this.createTrafficPlanningDivIcon(k, io);
    return this.createGenericIcon(k);
  }

  /**
   * Add a marker layer to the map (same as placeMarker but no drag handlers / addDrawing).
   * Used by StoryManager so Build marker panel markers use the same map/pane as toolbar markers.
   * Markers are created draggable: true; ON AIR disables dragging via setAppliedMarkersDraggable.
   */
  addMarkerToMap(latlng, icon) {
    if (!this.map) return null;
    const mk = L.marker(latlng, { icon: icon, draggable: true }).addTo(this.map);
    try {
      this.syncLiveToolbarMarkersZoomVisuals();
    } catch (_) {}
    return mk;
  }

  // Backwards compatibility
  createLocationIcon() {
    return this.createPinIcon();
  }

  /**
   * Leaflet icon from `assets/icon_svgs` (same art as the toolbar).
   * @param {string} markerType e.g. pin, explosion, soldier
   * @param {{ iconColor?: string|null }} [opts]
   * @returns {L.DivIcon|null}
   */
  createToolbarSvgDivIcon(markerType, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const file = MarkerSystem.TOOLBAR_MARKER_SVG_FILES[markerType];
    if (!file || typeof window === 'undefined' || !window.location) return null;
    let src;
    try {
      src = MarkerSystem.absRootAssetUrl(`assets/icon_svgs/${file}`);
    } catch (_) {
      return null;
    }
    const sc = MarkerSystem.toolbarPlacementScale();
    const box = Math.max(16, Math.round(52 * sc));
    const inner = Math.max(12, Math.round(40 * sc));
    const centerAnchored = markerType === 'radar_green' || markerType === 'radar_red' || markerType === 'explosion';
    const ax = Math.round(box / 2);
    const ay = centerAnchored ? Math.round(box / 2) : box;
    const innerHtml = MarkerSystem._toolbarSvgInnerHtml(src, inner, o.iconColor);
    const html = `<div class="touch-gl-tilt-nudge touch-map-marker-toolbar-svg" style="width:${box}px;height:${box}px;display:flex;align-items:center;justify-content:center;pointer-events:none;">
      ${innerHtml}
    </div>`;
    return L.divIcon({
      html,
      iconSize: [box, box],
      iconAnchor: [ax, ay],
      className: `touch-toolbar-svg-marker touch-marker-${markerType}`
    });
  }

  // ===== INDIVIDUAL MARKER METHODS =====
  createPinIcon(opts) {
    return this.createToolbarSvgDivIcon('pin', opts) || this.createGenericIcon('pin');
  }

  createFlagIcon(flagType, opts) {
    const ft = flagType === 'flag' ? 'flag_iran' : flagType;
    const rel = MarkerSystem.ONMAP_FLAG_IMAGE[ft];
    if (rel && typeof window !== 'undefined' && window.location) {
      try {
        const src = MarkerSystem.absRootAssetUrl(rel);
        const layout = MarkerSystem.getFlagSpriteLayout();
        const { cols, rows, fps, mapCellStep, animateWave } = layout;
        const { left, top, cropW, cropH } = MarkerSystem.getFlagSpriteCrop();
        const sc = MarkerSystem.toolbarPlacementScale();
        const cellStep = Math.max(8, Math.round(mapCellStep * sc));
        const viewW = Math.max(8, Math.round(cellStep * cropW));
        const viewH = Math.max(8, Math.round(cellStep * cropH));
        const ax = Math.round(viewW / 2);
        const ay = Math.round(viewH / 2);
        const short = String(ft).replace(/^flag_/, '');
        const markerPaneClass = `flag-marker flag_${short}-marker`;
        const bgW = cols * cellStep;
        const bgH = rows * cellStep;
        const ox = left * cellStep;
        const oy = top * cellStep;
        const el = document.createElement('div');
        el.className = 'touch-gl-tilt-nudge touch-map-marker-onmap-flag touch-onmap-flag-sprite';
        el.style.boxSizing = 'border-box';
        el.style.width = `${viewW}px`;
        el.style.height = `${viewH}px`;
        el.style.overflow = 'hidden';
        el.style.borderRadius = '4px';
        el.style.boxShadow = '0 1px 3px rgba(0,0,0,0.25)';
        el.style.backgroundColor = 'transparent';
        el.style.backgroundImage = `url(${JSON.stringify(src)})`;
        el.style.backgroundRepeat = 'no-repeat';
        el.style.backgroundSize = `${bgW}px ${bgH}px`;
        el.style.backgroundPosition = `${-ox}px ${-oy}px`;
        el.style.backgroundOrigin = 'border-box';
        el.style.pointerEvents = 'none';
        if (animateWave) {
          MarkerSystem.ensureFlagSpriteKeyframes(cellStep);
          const frames = cols * rows;
          const dur = frames / fps;
          const animName = MarkerSystem.flagSpriteAnimationName(cellStep);
          el.style.setProperty('animation', `${animName} ${dur}s linear infinite`, 'important');
        } else {
          el.style.setProperty('animation', 'none', 'important');
        }
        return L.divIcon({
          html: el,
          iconSize: [viewW, viewH],
          iconAnchor: [ax, ay],
          className: `touch-onmap-flag-marker ${markerPaneClass} touch-marker-${String(ft).replace(/[^a-z0-9_-]/gi, '_')}`
        });
      } catch (err) {
        try {
          const msg = (err && err.message) ? String(err.message) : String(err);
          window.logger && window.logger.log('markers', 'createFlagIcon failed: ' + msg);
        } catch (_) {}
      }
    }
    return this.createToolbarSvgDivIcon(ft, opts) || this.createGenericIcon(ft);
  }

  createSoldierIcon(opts) {
    return this.createToolbarSvgDivIcon('soldier', opts) || this.createGenericIcon('soldier');
  }

  createRadarIcon(radarType, opts) {
    const t = radarType === 'radar_red' || radarType === 'radar_green' ? radarType : 'radar_green';
    return this.createToolbarSvgDivIcon(t, opts) || this.createGenericIcon(t);
  }

  createExplosionIcon(opts) {
    return this.createToolbarSvgDivIcon('explosion', opts) || this.createGenericIcon('explosion');
  }

  /**
   * Traffic / city-planning markers (`tp-*`): monochrome SVG from assets/traffic-planning (tinted like toolbar SVGs).
   * @param {string} tpId e.g. tp-signal
   * @param {{ iconColor?: string|null }} [opts]
   */
  createTrafficPlanningDivIcon(tpId, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const def = typeof window.TOUCH_trafficPlanningMarkerDef === 'function' ? window.TOUCH_trafficPlanningMarkerDef(tpId) : null;
    const rel = (def && def.svg) ? def.svg : `assets/traffic-planning/${String(tpId || '').trim()}.svg`;
    let url = '';
    try {
      url = MarkerSystem.absRootAssetUrl(rel);
    } catch (_) {
      url = '/' + String(rel).replace(/^\/+/, '');
    }
    const io = { iconColor: MarkerSystem._resolveToolbarIconColorForPlace(o) };
    const sc = MarkerSystem.toolbarPlacementScale();
    const box = Math.max(14, Math.round(44 * sc));
    const inner = Math.max(10, Math.round(28 * sc));
    const ax = Math.round(box / 2);
    const ay = box;
    const innerHtml = url ? MarkerSystem._toolbarSvgInnerHtml(url, inner, io.iconColor) : '';
    const html = `<div class="touch-gl-tilt-nudge touch-map-marker-toolbar-svg touch-tp-map-wrap" style="width:${box}px;height:${box}px;display:flex;align-items:center;justify-content:center;pointer-events:none;">
      ${innerHtml}
    </div>`;
    const safeClass = String(tpId).replace(/[^a-z0-9_-]/gi, '_');
    return L.divIcon({
      html,
      iconSize: [box, box],
      iconAnchor: [ax, ay],
      className: `touch-marker-tp touch-marker-${safeClass}`
    });
  }

  createGenericIcon(type) {
    window.logger && window.logger.log(`🔄 FALLBACK: createGenericIcon called for type: ${type}`, 'markers');
    // Get emoji from configuration or use default
    let emoji = '📍'; // default
    if (window.TOOLBAR_CONFIG && window.TOOLBAR_CONFIG.markers && window.TOOLBAR_CONFIG.markers.items[type]) {
      emoji = window.TOOLBAR_CONFIG.markers.items[type].emoji;
    }
    const sc = MarkerSystem.toolbarPlacementScale();
    const box = Math.max(24, Math.round(48 * sc));
    const fs = Math.max(18, Math.round(36 * sc));
    const ax = Math.round(box / 2);
    return L.divIcon({
      html:
        `<div class="touch-gl-tilt-nudge"><div class="generic-marker-icon" style="width:${box}px;height:${box}px;">` +
        `<div class="marker-body" style="font-size:${fs}px">${emoji}</div></div></div>`,
      iconSize: [box, box],
      iconAnchor: [ax, box],
      className: ''
    });
  }
}

// Export for global use
window.MarkerSystem = MarkerSystem;