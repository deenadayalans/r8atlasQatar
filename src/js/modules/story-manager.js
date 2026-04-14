/**
 * StoryManager — Broadcast Scene Presets (interactive save/load)
 *
 * Workflow:
 *   1. Set fills on map (click-to-fill in Map Style panel)
 *   2. Pan/zoom to desired view
 *   3. Optionally: click "Add Marker" → click map → name it
 *   4. Click "Save Preset" → enter name → saved instantly
 *   5. Button appears; one click restores everything
 *
 * Public API
 *   StoryManager.initialize(map, countryHighlight)
 *   StoryManager.applyStory(id)        load a saved story
 *   StoryManager.captureState(name)    save current map state
 *   StoryManager.deleteStory(id)       remove saved story
 *   StoryManager.startAddMarker()      enter interactive marker placement
 *   StoryManager.stopAddMarker()       exit placement mode
 *   StoryManager.getDraftMarkers()     draft marker list
 *   StoryManager.removeDraftMarker(id)
 *   StoryManager.clearDraft()          wipe draft markers
 *   StoryManager.getList()             metadata list (loaded stories)
 *   StoryManager.loadList()            re-fetch from server
 */

const StoryManager = (() => {

  /** Preset API + session cookie (PostgreSQL / auth mode on server). */
  const _storyApiFetch = (url, opts = {}) => fetch(url, { credentials: 'same-origin', ...opts });

  function _configuredVisibleSlotCount() {
    return typeof window.TOUCH_getEffectiveMaxScenesPerStory === 'function'
      ? window.TOUCH_getEffectiveMaxScenesPerStory()
      : 12;
  }

  let _authRequiredToastShown = false;
  function _maybeShowAuthRequiredToast(status, data) {
    // Account modal uses an embedded signed-out background map; suppress auth toast there.
    try {
      const qs = new URLSearchParams(window.location.search || '');
      if (qs.get('account_bg') === '1') return;
    } catch (_) {}
    if (status !== 401 || !data || !data.authRequired) return;
    const existing = document.getElementById('touch-auth-required-toast');
    // If a previous toast was dismissed/removed, allow showing again.
    if (_authRequiredToastShown && !existing) _authRequiredToastShown = false;
    if (_authRequiredToastShown) return;
    _authRequiredToastShown = true;
    if (existing) existing.remove();
    const el = document.createElement('div');
    el.id = 'touch-auth-required-toast';
    el.className = 'touch-auth-required-toast';
    el.setAttribute('role', 'alert');
    el.innerHTML =
      'Presets are stored per account. <a href="/login/" class="touch-auth-toast-signin">Sign in</a> to load and save yours.';
    el.style.zIndex = '2147483000';
    el.title = 'Click to dismiss';
    const signIn = el.querySelector('.touch-auth-toast-signin');
    if (signIn) {
      signIn.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        try { el.remove(); } catch (_) {}
        _authRequiredToastShown = false;
        if (typeof window.TOUCH_openAccountModal === 'function') {
          window.TOUCH_openAccountModal('');
        } else {
          window.location.assign('/login/');
        }
      });
    }
    el.addEventListener('click', () => {
      try { el.remove(); } catch (_) {}
      _authRequiredToastShown = false;
    });
    document.body.appendChild(el);
    requestAnimationFrame(() => { el.classList.add('touch-auth-required-toast--show'); });
  }

  // When server stores presets per-account (DB mode), writes require auth.
  // UI can still allow preview/editing locally, but all persistence mutations
  // must be blocked when unauthenticated.
  let _canWritePresets = true;
  function setCanWritePresets(canWrite) { _canWritePresets = !!canWrite; }
  function canWritePresets() { return _canWritePresets; }
  function _showAuthRequiredToast() { _maybeShowAuthRequiredToast(401, { authRequired: true }); }

  async function _storyFetchJson(url, opts) {
    const r = await _storyApiFetch(url, opts);
    const data = await r.json().catch(() => ({}));
    _maybeShowAuthRequiredToast(r.status, data);
    return { ok: r.ok, status: r.status, data };
  }

  // ── State ──────────────────────────────────────────────────────────────────
  let _map              = null;
  let _ch               = null;
  let _storyMarkerLayers = [];    // primary layers (icon for split, or single for text/arrow) for reconcile
  let _storyMarkerEntries = [];  // { id, iconMarker, labelMarker } for split build markers only
  let _draftLayer       = null;   // interactive draft markers
  let _list             = [];
  let _activeId         = null;
  /** Effective visibility: story-level `showLiveToolbarMarkers` when a story is active; else from standalone preset JSON. */
  let _showLiveToolbarMarkersEffective = false;
  let _iconMap          = null;
  let _placingMarker    = false;
  let _draftMarkers     = [];     // [{id,name,type,color,lat,lng,leaflet}]
  let _onChangeCallback = null;
  let _onDraftChangeCb  = null;   // called when draft markers change
  let _editingDraftMarker = null; // when a draft marker popup is open
  let _markersTabActive   = false; // Build markers tab is selected (show defaults in edit box when no marker)
  let _editMarkerBox     = null;  // DOM: right-side Edit marker box (like Edit fill)
  // Defaults for marker label (icon markers: hospital, pin, etc. — label under/beside icon)
  let _markerLabelDefaults = {
    labelFillColor:   '#ffffff',
    labelTextColor:   '#000000',
    labelSquarer:     true,
    labelBg:          true,
    labelFontSize:    14,
    labelPosition:    'below',
    labelDistancePx:  0,       // global split-label edge distance from marker (px)
    iconScale:        1.5,     // 0.75–3: marker icon size scale
    labelPillPadding: '2 6',   // vertical horizontal px (icon marker label pill)
    iconBgColor:      '#ffffff',
    iconBgMode:       'stroke',  // fill | stroke
    iconBorderColor:  '#000000',
    iconBorderWidth:  0,
    iconGlyphColor:   '#ffffff',
    graphicsOpacityPct: 100,
    graphicsOpacityTargets: {
      markers: true,
      markerLabels: true,
      textLabels: true,
      country: true,
      city: true,
      capital: true,
      custom: true
    }
  };
  // Defaults for text-only labels (drag "Text Label" onto map) — separate so you can highlight labels differently
  let _textLabelDefaults = {
    labelFillColor:   '#ffffff',
    labelTextColor:   '#000000',
    labelSquarer:     true,
    labelBg:          true,
    labelFontSize:    14,
    labelPosition:    'below',
    labelPillPadding: '2 6'
  };
  // Guards against race conditions when switching scenes quickly
  let _applyRunId = 0;
  /** Preset two-stage fly: timer to start leg B slightly before leg A ends (avoids full stop). */
  let _twoStageFlyOverlapTimer = null;
  let _pendingRevealMoveendHandler = null;
  let _pendingRevealTimer = null;
  let _pendingTransitionDone = null;
  let _pendingRemoveStoryMarkers = [];
  // Cache full story by id so repeat preset clicks (no fly) start immediately
  let _storyCache = new Map();
  /** Set on captureState failure; cleared on success. Use getLastSaveError() for UI. */
  let _lastSaveError = null;

  function _assertCanWriteOrToast() {
    if (_canWritePresets) return true;
    _lastSaveError = 'Sign in to load and save presets for your account.';
    _showAuthRequiredToast();
    return false;
  }
  /** Fingerprint of last applied preset’s fills + city fills + labels (excludes view/markers); skips label crossfade when unchanged. */
  let _lastAppliedPresetContentFingerprint = null;


  // ── Icon definitions ───────────────────────────────────────────────────────
  const BUILT_IN = {
    // ── People & Civilian ─────────────────────────────────────────────────
    hospital:   { bg: '#FFFFFF', sym: '✚', label: 'Hospital' },
    school:     { bg: '#FFFFFF', sym: '🎓', label: 'School' },
    camp:       { bg: '#FFFFFF', sym: '⛺', label: 'Camp' },
    // ── Transport & Infrastructure ────────────────────────────────────────
    airport:    { bg: '#FFFFFF', sym: '✈', label: 'Airport' },
    port:       { bg: '#FFFFFF', sym: '⚓', label: 'Port' },
    checkpoint: { bg: '#FFFFFF', sym: '⊞', label: 'Checkpoint' },
    // ── Military & Security ───────────────────────────────────────────────
    military:   { bg: '#FFFFFF', sym: '★', label: 'Military' },
    // ── Strike & Incident ─────────────────────────────────────────────────
    explosion:  { bg: '#FFFFFF', sym: '✸', label: 'Explosion' },
    bridge:     { bg: '#FFFFFF', sym: '🌉', label: 'Bridge' },
    factory:    { bg: '#FFFFFF', sym: '🏭', label: 'Factory / Industry' },
    fire:       { bg: '#FFFFFF', sym: '🔥', label: 'Fire Incident' },
    // ── Annotation ───────────────────────────────────────────────────────
    text:       { bg: 'transparent', sym: 'T', label: 'Text Label' },
    arrow:      { bg: '#111111', sym: '➤', label: 'Arrow' },
  };
  const TYPE_NAMES = Object.keys(BUILT_IN);

  function _titleFromTypeKey(key) {
    return String(key || '')
      .split(/[_-]+/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ') || 'Marker';
  }

  function _normalizeDynamicTypeKey(name) {
    return String(name || '')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48);
  }

  function _registerDynamicMarkerTypes(iconMap) {
    if (!iconMap || typeof iconMap !== 'object') return;
    Object.keys(iconMap).forEach((rawKey) => {
      const typeKey = _normalizeDynamicTypeKey(rawKey);
      if (!typeKey || typeKey === 'text' || typeKey === 'arrow') return;
      if (!Object.prototype.hasOwnProperty.call(BUILT_IN, typeKey)) {
        BUILT_IN[typeKey] = {
          bg: '#FFFFFF',
          sym: '●',
          label: _titleFromTypeKey(typeKey)
        };
      } else if (!BUILT_IN[typeKey].label) {
        BUILT_IN[typeKey].label = _titleFromTypeKey(typeKey);
      }
      if (TYPE_NAMES.indexOf(typeKey) === -1) TYPE_NAMES.push(typeKey);
    });
  }

  function _esc(s) {
    return String(s || '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /** Stable fingerprint for `story.labels` — when unchanged across presets, basemap name markers skip fade out/in. */
  function _labelsTransitionFingerprint(labels) {
    if (!labels || typeof labels !== 'object') return '\0labels';
    const regions = Array.isArray(labels.regions) ? labels.regions.slice().sort().join('\u001f') : '';
    let cp = '';
    let cityP = '';
    try {
      cp = JSON.stringify(labels.countryPicks || []);
      cityP = JSON.stringify(labels.cityPicks || []);
    } catch (_) { cp = 'err'; cityP = 'err'; }
    return JSON.stringify({
      sc: !!labels.showCountry,
      scap: !!labels.showCapitals,
      scit: !!labels.showCities,
      regions,
      cp,
      cityP,
    });
  }

  /**
   * applyFadeInsOnly / applyFadeOutsOnly use marker ids in a Set. Missing ids → empty Set → reconcile
   * treats every layer as "not in preset" and strips markers right after they are added.
   */
  function _normalizeStoryMarkerIds(story) {
    if (!story || !Array.isArray(story.markers) || story.markers.length === 0) return;
    story.markers.forEach((m, i) => {
      if (!m || typeof m !== 'object') return;
      const raw = m.id;
      if (raw != null && String(raw).trim() !== '') return;
      const la = Number(m.lat);
      const ln = Number(m.lng);
      const t = String(m.type || 'location').replace(/[^a-z0-9_-]/gi, '').slice(0, 32) || 'loc';
      m.id = 'sm_auto_' + i + '_' + t + '_' +
        (Number.isFinite(la) ? la.toFixed(5) : '0') + '_' +
        (Number.isFinite(ln) ? ln.toFixed(5) : '0');
    });
  }

  function _markerLayerIdKey(layer) {
    const id = layer && layer._storyMarkerId;
    if (id == null || String(id).trim() === '') return '';
    return String(id);
  }

  async function _loadIconMap() {
    if (_iconMap) return;
    try {
      const list = await fetch('/api/poi-icons').then(r => r.json());
      _iconMap = {};
      list.forEach(o => {
        const key = _normalizeDynamicTypeKey(o && o.name);
        if (!key || !o || !o.url) return;
        _iconMap[key] = o.url;
      });

      // Friendly aliases so one file can cover multiple built-in marker types.
      // Example: refugeecamp.png can be used for both "refugee" and "camp".
      // Example: militarybase.png can be used for "base" (Military Base).
      if (_iconMap.refugeecamp) {
        if (!_iconMap.refugee) _iconMap.refugee = _iconMap.refugeecamp;
        if (!_iconMap.camp) _iconMap.camp = _iconMap.refugeecamp;
      }
      if (_iconMap.militarybase) {
        if (!_iconMap.base) _iconMap.base = _iconMap.militarybase;
        // If users prefer "military.png" for Military (★) but only provide militarybase,
        // allow it as a fallback too.
        if (!_iconMap.military) _iconMap.military = _iconMap.militarybase;
      }

      // Industry alias: if you provide industry.png, use it for the factory/industry marker.
      if (_iconMap.industry) {
        if (!_iconMap.factory) _iconMap.factory = _iconMap.industry;
      }
      _registerDynamicMarkerTypes(_iconMap);
    } catch (_) { _iconMap = {}; }
  }

  function _iconBorderWidthOrDefault(v, fallback) {
    const n = Number(v);
    const fb = Number(fallback);
    const d = Number.isFinite(fb) ? fb : 2;
    return Math.max(0, Math.min(6, Number.isFinite(n) ? n : d));
  }

  function _isSvgIconUrl(url) {
    const s = String(url || '').toLowerCase();
    return s.endsWith('.svg') || s.includes('.svg?') || s.includes('.svg#');
  }

  function _markerInnerIconHtml(type, px, glyphColor, sym) {
    const src = _iconMap && _iconMap[type] ? String(_iconMap[type]) : '';
    if (!src) return '<span style="font-size:' + Math.round(px * 0.6) + 'px;line-height:1;color:' + glyphColor + ';">' + sym + '</span>';
    if (_isSvgIconUrl(src)) {
      return '<span style="display:block;width:' + px + 'px;height:' + px + 'px;background:' + glyphColor + ';-webkit-mask-image:url(\'' + src + '\');-webkit-mask-repeat:no-repeat;-webkit-mask-position:center;-webkit-mask-size:contain;mask-image:url(\'' + src + '\');mask-repeat:no-repeat;mask-position:center;mask-size:contain;"></span>';
    }
    return '<img src="' + src + '" style="width:' + px + 'px;height:' + px + 'px;display:block;">';
  }

  function _graphicsOpacityFor(targetKey) {
    const pctRaw = Number(_markerLabelDefaults && _markerLabelDefaults.graphicsOpacityPct);
    const pct = Math.max(0, Math.min(100, Number.isFinite(pctRaw) ? pctRaw : 100));
    const t = (_markerLabelDefaults && _markerLabelDefaults.graphicsOpacityTargets && typeof _markerLabelDefaults.graphicsOpacityTargets === 'object')
      ? _markerLabelDefaults.graphicsOpacityTargets
      : {};
    if (t[targetKey] === false) return 1;
    return pct / 100;
  }

  function _withAlpha(color, alpha) {
    const a = Math.max(0, Math.min(1, Number(alpha)));
    const c = String(color || '').trim();
    if (!c) return color;
    const mHex = c.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (mHex) {
      const h = mHex[1];
      const full = h.length === 3 ? h.split('').map(ch => ch + ch).join('') : h;
      const r = parseInt(full.slice(0, 2), 16);
      const g = parseInt(full.slice(2, 4), 16);
      const b = parseInt(full.slice(4, 6), 16);
      return 'rgba(' + r + ',' + g + ',' + b + ',' + a.toFixed(3) + ')';
    }
    const mRgb = c.match(/^rgba?\(([^)]+)\)$/i);
    if (mRgb) {
      const parts = mRgb[1].split(',').map(s => s.trim());
      if (parts.length >= 3) return 'rgba(' + parts[0] + ',' + parts[1] + ',' + parts[2] + ',' + a.toFixed(3) + ')';
    }
    return c;
  }

  function _resolveLabelTextAlign(m, fallback) {
    const j = String(m && m.labelJustify || '').toLowerCase();
    if (j === 'left' || j === 'right' || j === 'center') return j;
    return fallback;
  }

  function _normalizeTextLabelJustify(j) {
    const x = String(j == null ? '' : j).toLowerCase();
    return (x === 'left' || x === 'right' || x === 'center') ? x : '';
  }

  /** Text-only markers: left / center / right (not split-marker arrow directions). */
  function _buildTextLabelJustifyControlsHtml(m) {
    const pos = (m && m.labelPosition != null ? m.labelPosition : _textLabelDefaults.labelPosition) || 'below';
    const fallback = pos === 'left' ? 'right' : (pos === 'right' ? 'left' : 'center');
    const cur = _normalizeTextLabelJustify(m && m.labelJustify);
    const j = cur || fallback;
    const btn = (key, label) =>
      '<button type="button" class="sm-edit-justify-btn' + (key === j ? ' is-active' : '') + '" data-justify="' + key + '" aria-pressed="' + (key === j ? 'true' : 'false') + '">' + label + '</button>';
    return '' +
      '<div class="sm-edit-justify-wrap">' +
        '<div class="sm-edit-lbl">Text alignment</div>' +
        '<div class="sm-edit-justify-row" role="group" aria-label="Text alignment">' +
          btn('left', 'Left') + btn('center', 'Center') + btn('right', 'Right') +
        '</div>' +
      '</div>';
  }

  function _makeIcon(m, isDraft) {
    const type   = ((m.type || 'location') + '').toLowerCase();
    const preset = BUILT_IN[type] || BUILT_IN.location;
    const color  = m.color || preset.bg;
    const labelDefaults = type === 'text' ? _textLabelDefaults : _markerLabelDefaults;
    const fontSize = Math.max(10, Math.min(48, parseInt(m.fontSize, 10) || labelDefaults.labelFontSize));
    const labelBold = (typeof m.labelBold === 'boolean') ? m.labelBold : false;
    const labelItalic = (typeof m.labelItalic === 'boolean') ? m.labelItalic : false;
    const labelBg = (typeof m.labelBg === 'boolean') ? m.labelBg : (labelDefaults.labelBg !== false);
    const fillColor = m.labelFillColor != null ? m.labelFillColor : labelDefaults.labelFillColor;
    const textColor = m.labelTextColor != null ? m.labelTextColor : labelDefaults.labelTextColor;
    const pillRadius = '0px';  // always square pills with sharp edges
    const padVH = (str) => {
      const parts = (str || '4 8').trim().split(/\s+/).map(p => parseInt(p, 10)).filter(n => !isNaN(n) && n >= 0);
      return (parts.length >= 2 ? parts[0] + 'px ' + parts[1] + 'px' : parts.length === 1 ? parts[0] + 'px' : '4px 8px');
    };
    const pillPad = padVH(m.labelPillPadding != null ? m.labelPillPadding : labelDefaults.labelPillPadding);
    const iconBgMode = (m.iconBgMode === 'stroke') ? 'stroke' : ((labelDefaults.iconBgMode === 'stroke') ? 'stroke' : 'fill');
    const iconBgColor = m.iconBgColor != null ? m.iconBgColor : (labelDefaults.iconBgColor || color || '#ffffff');
    const iconBgColorAlpha = _withAlpha(iconBgColor, _graphicsOpacityFor('markers'));
    const iconBorderColor = m.iconBorderColor != null ? m.iconBorderColor : (labelDefaults.iconBorderColor || 'rgba(255,255,255,0.85)');
    const iconBorderColorAlpha = _withAlpha(iconBorderColor, _graphicsOpacityFor('markers'));
    const iconBorderWidth = _iconBorderWidthOrDefault((m.iconBorderWidth != null ? m.iconBorderWidth : labelDefaults.iconBorderWidth), 2);
    const iconGlyphColor = m.iconGlyphColor != null ? m.iconGlyphColor : (labelDefaults.iconGlyphColor || '#ffffff');
    const iconGlyphColorAlpha = _withAlpha(iconGlyphColor, _graphicsOpacityFor('markers'));
    const borderStroke = iconBorderWidth <= 0
      ? 'none'
      : (isDraft
        ? Math.max(1.5, iconBorderWidth + 0.5) + 'px dashed ' + iconBorderColorAlpha
        : iconBorderWidth + 'px solid ' + iconBorderColorAlpha);
    const labelWeight = labelBold ? '700' : '500';
    // line-height:1 keeps pill height tight when V padding is 0 (default 1.2 adds invisible vertical slack)
    const labelStyleBase = 'font-family:\'Montserrat\',sans-serif;font-size:' + fontSize + 'px;font-weight:' + labelWeight + ';font-style:' + (labelItalic ? 'italic' : 'normal') + ';line-height:1;';

    const markerLabelText = (src) => {
      const raw = String(src == null ? '' : src);
      return m && m.labelCaps ? raw.toUpperCase() : raw;
    };

    // ── Text-only label: marker location is the fixed point; pill moves below/left/right per labelPosition ─────────────
    if (type === 'text') {
      const txt = markerLabelText(m.text || m.name || '');
      const pos = (m.labelPosition != null ? m.labelPosition : labelDefaults.labelPosition) || 'below';
      const fallbackAlign = pos === 'left' ? 'right' : (pos === 'right' ? 'left' : 'center');
      const textAlign = _resolveLabelTextAlign(m, fallbackAlign);
      const textLabelStyle = labelStyleBase +
        'color:' + textColor + ';white-space:pre;text-align:' + textAlign + ';' +
        (labelBg
          ? 'background:' + _withAlpha(fillColor, _graphicsOpacityFor('markerLabels')) + ';padding:' + pillPad + ';border-radius:' + pillRadius + ';border:none;box-sizing:border-box;'
          : 'text-shadow:0 1px 2px rgba(0,0,0,0.75);') +
        'display:inline-block;box-sizing:border-box;';
      const iconW = 240;
      const iconH = 48;
      let wrapStyle = 'display:flex;width:100%;height:100%;box-sizing:border-box;';
      let iconAnchor;
      if (pos === 'left') {
        wrapStyle += 'flex-direction:row;justify-content:flex-start;align-items:flex-end;';
        iconAnchor = [iconW, iconH / 2];  // marker point at right center; pill to the left
      } else if (pos === 'right') {
        wrapStyle += 'flex-direction:row;justify-content:flex-end;align-items:flex-end;';
        iconAnchor = [0, iconH / 2];  // marker point at left center; pill to the right
      } else {
        wrapStyle += 'flex-direction:column;justify-content:flex-end;align-items:center;';
        iconAnchor = [iconW / 2, 0];  // marker point at top center; pill below
      }
      const html = '<div class="touch-gl-tilt-nudge"><div class="sm-text-label-wrap" style="' + wrapStyle + '">' +
        '<div class="sm-text-label" style="' + textLabelStyle + '">' + _esc(txt) + '</div></div></div>';
      return L.divIcon({ html, className: '', iconSize: [iconW, iconH], iconAnchor, popupAnchor: [0, pos === 'below' ? -iconH : -iconH / 2] });
    }

    // ── Arrow annotation ──────────────────────────────────────────────────
    if (type === 'arrow') {
      const arrowLabelStyle = labelStyleBase +
        'white-space:pre;' +
        (labelBg
          ? 'background:' + _withAlpha(fillColor, _graphicsOpacityFor('textLabels')) + ';padding:' + pillPad + ';border-radius:' + pillRadius + ';color:' + textColor + ';border:1px solid ' + _withAlpha('rgba(255,255,255,0.6)', _graphicsOpacityFor('textLabels')) + ';'
          : 'color:' + textColor + ';text-shadow:0 1px 2px rgba(0,0,0,0.75);');
      const html = '<div class="touch-gl-tilt-nudge"><div class="sm-arrow-label" style="color:' + color + ';' + (isDraft ? 'opacity:0.8;' : '') + '">' +
        '<span class="sm-arrow-sym">➤</span>' +
        (m.name ? '<span class="sm-arrow-lbl" style="' + arrowLabelStyle + '">' + _esc(markerLabelText(m.name)) + '</span>' : '') +
        '</div></div>';
      return L.divIcon({ html, className: '', iconSize: [0, 0], iconAnchor: [0, 10], popupAnchor: [0, -14] });
    }

    // ── Standard icon with circle: pill centered under or beside marker; position + icon scale ─────────────────────────────────────────
    const pos = (m.labelPosition != null ? m.labelPosition : _markerLabelDefaults.labelPosition) || 'below';
    const scale = Math.max(0.75, Math.min(3, Number(m.iconScale != null ? m.iconScale : _markerLabelDefaults.iconScale) || 1));
    const posClass = (pos === 'left' || pos === 'right') ? ('sm-mwrap--' + pos) : 'sm-mwrap--below';
    const iconPx = Math.round(28 * scale);
    const innerPx = Math.round(24 * scale);
    const inner  = _markerInnerIconHtml(type, innerPx, iconGlyphColorAlpha, preset.sym);

    const lblTextAlign = _resolveLabelTextAlign(m, pos === 'left' ? 'right' : (pos === 'right' ? 'left' : 'center'));
    const lblStyle = labelStyleBase +
      'white-space:pre;text-align:' + lblTextAlign + ';' +
      (labelBg
        ? 'background:' + _withAlpha(fillColor, _graphicsOpacityFor('markerLabels')) + ';padding:' + pillPad + ';border-radius:' + pillRadius + ';color:' + textColor + ';border:none;box-sizing:border-box;'
        : 'color:' + textColor + ';text-shadow:0 1px 2px rgba(0,0,0,0.75);');

    const html =
      '<div class="touch-gl-tilt-nudge"><div class="sm-mwrap ' + posClass + '" title="' + _esc(markerLabelText(m.name)) + '">' +
        '<div class="sm-micon" style="width:' + iconPx + 'px;height:' + iconPx + 'px;min-width:' + iconPx + 'px;min-height:' + iconPx + 'px;background:' + (iconBgMode === 'stroke' ? 'transparent' : iconBgColorAlpha) + ';border:' + borderStroke + ';">' + inner + '</div>' +
        '<div class="sm-mlbl" style="' + lblStyle + '">' + _esc(markerLabelText(m.name || '')) + '</div>' +
      '</div></div>';

    const anc = Math.round(iconPx / 2);
    let iconSize = [220, 84];
    let iconAnchor = [anc, anc];
    if (pos === 'right') {
      iconSize = [280, 68];
      iconAnchor = [anc, anc];
    } else if (pos === 'left') {
      iconSize = [280, 68];
      iconAnchor = [280 - anc, anc];
    }
    return L.divIcon({ html: html, className: 'sprite-marker build-marker', iconSize: iconSize, iconAnchor: iconAnchor, popupAnchor: [0, -18] });
  }

  /** Icon-only divIcon (box size scales with iconScale) so it stays at lat/lng like radar. Used for build markers when split. */
  function _makeIconOnly(m) {
    const type = ((m.type || 'location') + '').toLowerCase();
    const preset = BUILT_IN[type] || BUILT_IN.location;
    const color = m.color || preset.bg;
    const scale = Math.max(0.75, Math.min(3, Number(m.iconScale != null ? m.iconScale : _markerLabelDefaults.iconScale) || 1));
    const boxPx = Math.round(28 * scale);   // box size scales with marker size
    const innerPx = Math.max(14, Math.round(boxPx * (20 / 24)));  // inner content proportional to box
    const iconBgMode = (m.iconBgMode === 'stroke') ? 'stroke' : ((_markerLabelDefaults.iconBgMode === 'stroke') ? 'stroke' : 'fill');
    const iconBgColor = m.iconBgColor != null ? m.iconBgColor : (_markerLabelDefaults.iconBgColor || color || '#ffffff');
    const iconBgColorAlpha = _withAlpha(iconBgColor, _graphicsOpacityFor('markers'));
    const iconBorderColor = m.iconBorderColor != null ? m.iconBorderColor : (_markerLabelDefaults.iconBorderColor || 'rgba(255,255,255,0.85)');
    const iconBorderColorAlpha = _withAlpha(iconBorderColor, _graphicsOpacityFor('markers'));
    const iconBorderWidth = _iconBorderWidthOrDefault((m.iconBorderWidth != null ? m.iconBorderWidth : _markerLabelDefaults.iconBorderWidth), 2);
    const iconGlyphColor = m.iconGlyphColor != null ? m.iconGlyphColor : (_markerLabelDefaults.iconGlyphColor || '#ffffff');
    const iconGlyphColorAlpha = _withAlpha(iconGlyphColor, _graphicsOpacityFor('markers'));
    const border = iconBorderWidth <= 0 ? 'none' : (iconBorderWidth + 'px solid ' + iconBorderColorAlpha);
    const inner = _markerInnerIconHtml(type, innerPx, iconGlyphColorAlpha, preset.sym);
    const html = '<div class="touch-gl-tilt-nudge"><div style="width:' + boxPx + 'px;height:' + boxPx + 'px;display:flex;align-items:center;justify-content:center;background:' + (iconBgMode === 'stroke' ? 'transparent' : iconBgColorAlpha) + ';border:' + border + ';border-radius:0px;box-sizing:border-box;">' + inner + '</div></div>';
    return L.divIcon({ html: html, className: 'sprite-marker build-marker-icon', iconSize: [boxPx, boxPx], iconAnchor: [boxPx / 2, boxPx / 2] });
  }

  /** Label-only divIcon (pill) for split icon+label markers; anchor is center; offset from icon is pixel-based (drag). */
  const LABEL_W = 120;
  const LABEL_H = 28;
  const LABEL_GAP_PX = 6;
  let _splitLabelMeasureCtx = null;
  function _splitLabelDimsPx(m) {
    const fontSize = Math.max(10, Math.min(48, parseInt(m && m.fontSize, 10) || _markerLabelDefaults.labelFontSize || 12));
    const fontWeight = (m && m.labelBold) ? 700 : 600;
    const fontStyle = (m && m.labelItalic) ? 'italic' : 'normal';
    const rawPad = String((m && m.labelPillPadding) || _markerLabelDefaults.labelPillPadding || '4 8').trim();
    const parts = rawPad.split(/\s+/).map((p) => parseInt(p, 10)).filter((n) => Number.isFinite(n) && n >= 0);
    const pv = parts.length >= 2 ? parts[0] : (parts.length === 1 ? parts[0] : 4);
    const ph = parts.length >= 2 ? parts[1] : (parts.length === 1 ? parts[0] : 8);
    const textRaw = String((m && m.name) || '');
    const lines = textRaw.split(/\r?\n/);
    try {
      if (!_splitLabelMeasureCtx && typeof document !== 'undefined') {
        const c = document.createElement('canvas');
        _splitLabelMeasureCtx = c && c.getContext ? c.getContext('2d') : null;
      }
    } catch (_) {}
    let maxTextW = 0;
    if (_splitLabelMeasureCtx) {
      try {
        _splitLabelMeasureCtx.font = fontStyle + ' ' + String(fontWeight) + ' ' + String(fontSize) + 'px Montserrat, sans-serif';
        lines.forEach((ln) => {
          const w = _splitLabelMeasureCtx.measureText(String(ln || '')).width;
          if (Number.isFinite(w)) maxTextW = Math.max(maxTextW, w);
        });
      } catch (_) {}
    }
    if (!Number.isFinite(maxTextW) || maxTextW <= 0) {
      const maxChars = lines.reduce((mx, ln) => Math.max(mx, String(ln || '').length), 0);
      maxTextW = fontSize * 0.58 * Math.max(1, maxChars);
    }
    // Keep split-label box tight to rendered pill so offset/gap is based on box edge consistently.
    const h = Math.max(14, Math.ceil((fontSize * 1 * Math.max(1, lines.length)) + (pv * 2)));
    const w = Math.max(16, Math.ceil(maxTextW + (ph * 2)));
    return { w, h };
  }

  function _makeLabelOnly(m) {
    const labelDefaults = _markerLabelDefaults;
    const fontSize = Math.max(10, Math.min(48, parseInt(m.fontSize, 10) || labelDefaults.labelFontSize));
    const labelBold = (typeof m.labelBold === 'boolean') ? m.labelBold : false;
    const labelItalic = (typeof m.labelItalic === 'boolean') ? m.labelItalic : false;
    const labelBg = (typeof m.labelBg === 'boolean') ? m.labelBg : (labelDefaults.labelBg !== false);
    const fillColor = m.labelFillColor != null ? m.labelFillColor : labelDefaults.labelFillColor;
    const textColor = m.labelTextColor != null ? m.labelTextColor : labelDefaults.labelTextColor;
    const pillRadius = '0px';  // always square pills with sharp edges
    const padVH = (str) => {
      const parts = (str || '4 8').trim().split(/\s+/).map(p => parseInt(p, 10)).filter(n => !isNaN(n) && n >= 0);
      return (parts.length >= 2 ? parts[0] + 'px ' + parts[1] + 'px' : parts.length === 1 ? parts[0] + 'px' : '4px 8px');
    };
    const pillPad = padVH(m.labelPillPadding != null ? m.labelPillPadding : labelDefaults.labelPillPadding);
    const labelWeight = labelBold ? '700' : '500';
    const scale = Math.max(0.75, Math.min(3, Number(m && m.iconScale) || 1));
    const boxPx = Math.round(28 * scale);
    const dirKey = _splitLabelDirectionKeyFromStoredOffset(m && m.labelOffsetDx, m && m.labelOffsetDy, boxPx, m);
    const textAlign = _resolveLabelTextAlign(m, dirKey === 'w' ? 'right' : (dirKey === 'e' ? 'left' : 'center'));
    const justify = textAlign === 'right' ? 'flex-end' : (textAlign === 'left' ? 'flex-start' : 'center');
    const labelStyle = 'font-family:\'Montserrat\',sans-serif;font-size:' + fontSize + 'px;font-weight:' + labelWeight + ';font-style:' + (labelItalic ? 'italic' : 'normal') + ';text-align:' + textAlign + ';' +
      (labelBg ? 'background:' + _withAlpha(fillColor, _graphicsOpacityFor('markerLabels')) + ';padding:' + pillPad + ';border-radius:' + pillRadius + ';color:' + textColor + ';border:none;' : 'color:' + textColor + ';text-shadow:0 1px 2px rgba(0,0,0,0.75);') +
      'display:inline-block;white-space:pre;line-height:1;box-sizing:border-box;';
    const labelText = m && m.labelCaps ? String(m.name || '').toUpperCase() : String(m.name || '');
    const html = '<div class="touch-gl-tilt-nudge" style="width:100%;height:100%;min-width:0;"><div style="display:flex;justify-content:' + justify + ';align-items:flex-end;width:100%;height:100%;min-width:0;"><div style="' + labelStyle + '">' + _esc(labelText) + '</div></div></div>';
    // Split icon+label: center anchor keeps marker↔label alignment consistent in every direction.
    const dims = _splitLabelDimsPx(m);
    const iconAnchor = [dims.w / 2, dims.h / 2];
    return L.divIcon({ html: html, className: 'build-marker-label', iconSize: [dims.w, dims.h], iconAnchor: iconAnchor });
  }

  /** Pixel offset (dx, dy) from icon center to label anchor for given position and icon box size. */
  function _getLabelOffset(pos, boxPx) {
    if (pos === 'left') return { dx: -(boxPx / 2 + LABEL_GAP_PX), dy: 0 };
    if (pos === 'right') return { dx: (boxPx / 2) + LABEL_GAP_PX, dy: 0 };
    return { dx: 0, dy: (boxPx / 2) + LABEL_GAP_PX };
  }

  /** Split icon+label: default anchor is below icon center (label anchored at its visual center). */
  function _getSplitLabelBaseOffset(boxPx, m) {
    const dims = _splitLabelDimsPx(m);
    return { dx: 0, dy: (boxPx / 2) + (dims.h / 2) };
  }

  function _getSplitLabelSideBottomAlignDy(boxPx, m) {
    const dims = _splitLabelDimsPx(m);
    const mode = (m && m.iconBgMode === 'stroke')
      ? 'stroke'
      : ((_markerLabelDefaults && _markerLabelDefaults.iconBgMode === 'stroke') ? 'stroke' : 'fill');
    // Align to visible marker image, not container box, so marker scale changes stay aligned.
    const innerPx = Math.max(14, Math.round(boxPx * (20 / 24)));
    const markerVisualHalfH = mode === 'stroke' ? (innerPx / 2) : (boxPx / 2);
    // Tiny upward nudge for visual baseline match.
    const symbolBottomTweak = 2;
    return markerVisualHalfH - (dims.h / 2) - symbolBottomTweak;
  }

  /** Max |dx| and |dy| (screen px) for split marker label pill vs default anchor (`map.markerLabelDragMaxPixels`, default 25). */
  function _getMarkerLabelDragMaxPx() {
    const v = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.markerLabelDragMaxPixels;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.min(500, n) : 25;
  }

  /** Snap ring spacing for split-label drag (`map.markerLabelDragSnapStepPixels`, default 4). */
  function _getMarkerLabelDragSnapStepPx() {
    const v = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.markerLabelDragSnapStepPixels;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.max(1, Math.min(500, n)) : 4;
  }

  function _getGlobalSplitLabelDistancePx() {
    const max = _getMarkerLabelDragMaxPx();
    const step = _getMarkerLabelDragSnapStepPx();
    const raw = Number(_markerLabelDefaults && _markerLabelDefaults.labelDistancePx);
    const dist = Number.isFinite(raw) ? raw : 0;
    return Math.max(0, Math.min(max, Math.round(dist / step) * step));
  }

  const _SPLIT_LABEL_DIRS = [
    { key: 'e', angle: 0 },
    { key: 's', angle: Math.PI / 2 },
    { key: 'w', angle: Math.PI }
  ];

  function _splitLabelUnitFromAngle(a) {
    return { ux: Math.cos(a), uy: Math.sin(a) };
  }

  function _splitLabelHalfExtentAlongUnit(ux, uy, m) {
    const dims = _splitLabelDimsPx(m);
    return (Math.abs(ux) * (dims.w / 2)) + (Math.abs(uy) * (dims.h / 2));
  }

  function _getSplitLabelMinRadiusPxForUnit(boxPx, ux, uy, m) {
    // Slider distance is the full edge gap; at 0, label edge touches marker edge.
    // For E/W use half label width; for N/S use half label height.
    return (boxPx / 2) + _splitLabelHalfExtentAlongUnit(ux, uy, m);
  }

  function _splitLabelStoredToAbsolute(dx, dy, boxPx, m) {
    const base = _getSplitLabelBaseOffset(boxPx, m);
    return {
      dx: base.dx + (Number(dx) || 0),
      dy: base.dy + (Number(dy) || 0)
    };
  }

  function _splitLabelAbsoluteToStored(dx, dy, boxPx, m) {
    const base = _getSplitLabelBaseOffset(boxPx, m);
    return {
      dx: (Number(dx) || 0) - base.dx,
      dy: (Number(dy) || 0) - base.dy
    };
  }

  function _splitLabelCardinalAngleFromVector(x, y) {
    const ax = Math.abs(Number(x) || 0);
    const ay = Math.abs(Number(y) || 0);
    if (ay >= ax) return Math.PI / 2;
    return (Number(x) || 0) >= 0 ? 0 : Math.PI;
  }

  /** Direction + distance snap around marker center with equal edge gap on all directions. */
  function _snapSplitLabelAbsoluteVector(dx, dy, boxPx, distancePx, m) {
    const x = Number(dx) || 0;
    const y = Number(dy) || 0;
    const step = _getMarkerLabelDragSnapStepPx();
    const a = _splitLabelCardinalAngleFromVector(x, y || 1);
    const u = _splitLabelUnitFromAngle(a);
    const minR = _getSplitLabelMinRadiusPxForUnit(boxPx, u.ux, u.uy, m);
    const maxExtra = _getMarkerLabelDragMaxPx();
    const wanted = (distancePx == null) ? _getGlobalSplitLabelDistancePx() : Number(distancePx);
    const snappedExtra = Math.max(0, Math.min(maxExtra, Math.round((Number.isFinite(wanted) ? wanted : 0) / step) * step));
    const sr = minR + snappedExtra;
    const outDx = u.ux * sr;
    let outDy = u.uy * sr;
    // For side placements, keep label baseline aligned to marker bottom.
    if (Math.abs(u.ux) > 0.5 && Math.abs(u.uy) < 0.5) outDy = _getSplitLabelSideBottomAlignDy(boxPx, m);
    return {
      dx: Math.round(outDx * 10) / 10,
      dy: Math.round(outDy * 10) / 10
    };
  }

  function _normalizeSplitLabelStoredOffsetPair(dx, dy, boxPx, m) {
    const abs = _splitLabelStoredToAbsolute(dx, dy, boxPx, m);
    const snappedAbs = _snapSplitLabelAbsoluteVector(abs.dx, abs.dy, boxPx, null, m);
    return _splitLabelAbsoluteToStored(snappedAbs.dx, snappedAbs.dy, boxPx, m);
  }

  function _splitLabelDirectionKeyFromStoredOffset(dx, dy, boxPx, m) {
    const abs = _splitLabelStoredToAbsolute(dx, dy, boxPx, m);
    const a = _splitLabelCardinalAngleFromVector(abs.dx, abs.dy || 1);
    if (a === 0) return 'e';
    if (a === Math.PI) return 'w';
    return 's';
  }

  function _splitLabelStoredOffsetFromDirectionDistance(dirKey, distancePx, boxPx, m) {
    const dir = _SPLIT_LABEL_DIRS.find(d => d.key === dirKey) || _SPLIT_LABEL_DIRS[1];
    const u = _splitLabelUnitFromAngle(dir.angle);
    const minR = _getSplitLabelMinRadiusPxForUnit(boxPx, u.ux, u.uy, m);
    const step = _getMarkerLabelDragSnapStepPx();
    const maxExtra = _getMarkerLabelDragMaxPx();
    const dist = Math.max(0, Math.min(maxExtra, Number(distancePx) || 0));
    const snappedDist = Math.max(0, Math.min(maxExtra, Math.round(dist / step) * step));
    const r = minR + snappedDist;
    const abs = { dx: u.ux * r, dy: u.uy * r };
    if (dirKey === 'e' || dirKey === 'w') abs.dy = _getSplitLabelSideBottomAlignDy(boxPx, m);
    const st = _splitLabelAbsoluteToStored(abs.dx, abs.dy, boxPx, m);
    return {
      dx: Math.round(st.dx * 10) / 10,
      dy: Math.round(st.dy * 10) / 10
    };
  }

  function _buildSplitLabelDirectionControlsHtml(m) {
    const t = ((m && m.type) || 'location').toLowerCase();
    if (t === 'text' || t === 'arrow') return '';
    const scale = Math.max(0.75, Math.min(3, Number(m && m.iconScale) || 1));
    const boxPx = Math.round(28 * scale);
    const dir = _splitLabelDirectionKeyFromStoredOffset(m && m.labelOffsetDx, m && m.labelOffsetDy, boxPx, m);
    const btn = (k, arrow, label) =>
      '<button type="button" class="sm-edit-dir-btn' + (k === dir ? ' is-active' : '') + '" data-dir="' + k + '" aria-label="' + label + '" title="' + label + '" aria-pressed="' + (k === dir ? 'true' : 'false') + '">' + arrow + '</button>';
    return '' +
      '<div class="sm-edit-dir-wrap">' +
        '<div class="sm-edit-lbl">Label Direction</div>' +
        '<div class="sm-edit-dir-grid">' +
          btn('w', '←', 'West') + '<span class="sm-edit-dir-center">•</span>' + btn('e', '→', 'East') +
          '<span></span>' + btn('s', '↓', 'South') + '<span></span>' +
        '</div>' +
      '</div>';
  }

  function _normalizeSplitMarkerLabelOffsetsInPlace(m) {
    if (!m) return;
    const t = ((m.type || 'location') + '').toLowerCase();
    if (t === 'text' || t === 'arrow') return;
    const scale = Math.max(0.75, Math.min(3, Number(m.iconScale) || 1));
    const boxPx = Math.round(28 * scale);
    const c = _normalizeSplitLabelStoredOffsetPair(m.labelOffsetDx, m.labelOffsetDy, boxPx, m);
    m.labelOffsetDx = c.dx;
    m.labelOffsetDy = c.dy;
  }

  /** While dragging split label: keep pill within allowed pixel offset from default below-icon anchor. */
  function _constrainSplitLabelDragPosition(labelMarker, iconMarker, map, data) {
    if (!labelMarker || !iconMarker || !map || !data) return;
    const scale = Math.max(0.75, Math.min(3, Number(data.iconScale) || 1));
    const boxPx = Math.round(28 * scale);
    const iconPt = map.latLngToContainerPoint(iconMarker.getLatLng());
    const labelPt = map.latLngToContainerPoint(labelMarker.getLatLng());
    const absDx = labelPt.x - iconPt.x;
    const absDy = labelPt.y - iconPt.y;
    const s = _snapSplitLabelAbsoluteVector(absDx, absDy, boxPx, null, data);
    if (Math.abs(s.dx - absDx) < 0.01 && Math.abs(s.dy - absDy) < 0.01) return;
    const clampedPt = L.point(iconPt.x + s.dx, iconPt.y + s.dy);
    try { labelMarker.setLatLng(map.containerPointToLatLng(clampedPt)); } catch (_) {}
  }

  /**
   * Split-marker label position in map container pixels: base "below" + optional manual drag offset.
   * Migrates legacy labelPosition left/right into labelOffsetDx/Dy once.
   */
  function _effectiveSplitLabelPixelOffset(m, boxPx) {
    const base = _getSplitLabelBaseOffset(boxPx, m);
    const hasStored = m && (Number.isFinite(m.labelOffsetDx) || Number.isFinite(m.labelOffsetDy));
    if (m && !hasStored && (m.labelPosition === 'left' || m.labelPosition === 'right')) {
      const old = _getLabelOffset(m.labelPosition, boxPx);
      m.labelOffsetDx = old.dx - base.dx;
      m.labelOffsetDy = old.dy - base.dy;
      m.labelPosition = 'below';
    }
    if (m) _normalizeSplitMarkerLabelOffsetsInPlace(m);
    const dir = _splitLabelDirectionKeyFromStoredOffset(m && m.labelOffsetDx, m && m.labelOffsetDy, boxPx, m);
    const globalDist = _getGlobalSplitLabelDistancePx();
    const st = _splitLabelStoredOffsetFromDirectionDistance(dir, globalDist, boxPx, m);
    return { dx: base.dx + st.dx, dy: base.dy + st.dy };
  }

  function _splitLabelLatLngFromIcon(map, iconLatLng, m) {
    const scale = Math.max(0.75, Math.min(3, Number(m && m.iconScale) || 1));
    const boxPx = Math.round(28 * scale);
    const off = _effectiveSplitLabelPixelOffset(m, boxPx);
    const iconPt = map.latLngToContainerPoint(iconLatLng);
    const labelPt = L.point(iconPt.x + off.dx, iconPt.y + off.dy);
    return map.containerPointToLatLng(labelPt);
  }

  function _commitSplitLabelOffsetFromDrag(labelMarker, iconMarker, map, data) {
    if (!labelMarker || !iconMarker || !map || !data) return;
    const scale = Math.max(0.75, Math.min(3, Number(data.iconScale) || 1));
    const boxPx = Math.round(28 * scale);
    const iconPt = map.latLngToContainerPoint(iconMarker.getLatLng());
    const labelPt = map.latLngToContainerPoint(labelMarker.getLatLng());
    const absDx = labelPt.x - iconPt.x;
    const absDy = labelPt.y - iconPt.y;
    const snappedAbs = _snapSplitLabelAbsoluteVector(absDx, absDy, boxPx, null, data);
    const st = _splitLabelAbsoluteToStored(snappedAbs.dx, snappedAbs.dy, boxPx, data);
    data.labelOffsetDx = Math.round(st.dx * 10) / 10;
    data.labelOffsetDy = Math.round(st.dy * 10) / 10;
    data.labelPosition = 'below';
  }

  function _buildDraftPopupHtml(m) {
    const prettyType = (() => {
      const raw = String((m && (m.baseLabel || m.type)) || 'Marker').trim();
      if (!raw) return 'Marker';
      return raw.charAt(0).toUpperCase() + raw.slice(1);
    })();
    const popupTitle = 'Marker Type: ' + prettyType;
    const isText = (m.type || '') === 'text';
    let body = '';
    const lat = Number(m && m.lat);
    const lng = Number(m && m.lng);
    const latVal = Number.isFinite(lat) ? String(Number(lat.toFixed(6))) : '';
    const lngVal = Number.isFinite(lng) ? String(Number(lng.toFixed(6))) : '';
    const draftTextVal = isText
      ? String(m.text != null && String(m.text) !== '' ? m.text : (m.name || ''))
      : String(m.name || '');
    body += '<div class="sm-edit-title">' + _esc(popupTitle) + '</div>';
    body += '<label class="sm-edit-lbl">' + (isText ? 'Text' : 'Label (optional)') + '</label>' +
      '<textarea class="sm-edit-name-input sm-edit-name-input--multiline" rows="2" placeholder="' + (isText ? 'Type label text' : 'e.g. School name (Shift+Enter for new line)') + '" autocomplete="off">' + _esc(draftTextVal) + '</textarea>';
    if (!isText) {
      body += '<div class="sm-edit-name-actions">' +
        '<button type="button" class="sm-edit-no-label">No label</button>' +
      '</div>';
    }
    body +=
      '<div class="sm-edit-latlng" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:6px 0;">' +
        '<label class="sm-edit-lbl" style="margin:0;">Lat<input type="text" class="sm-edit-lat-input" inputmode="decimal" autocomplete="off" value="' + _esc(latVal) + '"></label>' +
        '<label class="sm-edit-lbl" style="margin:0;">Lng<input type="text" class="sm-edit-lng-input" inputmode="decimal" autocomplete="off" value="' + _esc(lngVal) + '"></label>' +
      '</div>';
    if (isText) body += _buildTextLabelJustifyControlsHtml(m);
    body += _buildSplitLabelDirectionControlsHtml(m);
    body +=
      '<div class="sm-edit-footer-row">' +
        '<label class="sm-edit-check-line" style="display:flex;align-items:center;gap:6px;margin:0;">' +
          '<input type="checkbox" class="sm-edit-caps-toggle" ' + (m && m.labelCaps ? 'checked' : '') + '>' +
          '<span>ALL CAPS</span>' +
        '</label>' +
        '<div class="sm-edit-actions"><button type="button" class="sm-edit-delete">Delete</button></div>' +
      '</div>';
    return '' +
      '<div class="sm-edit-popup sm-edit-popup--minimal" data-marker-id="' + _esc(m.id || '') + '">' + body + '</div>';
  }

  function _storyMarkerEntryByMarkerId(id) {
    if (id == null) return null;
    const sid = String(id);
    return _storyMarkerEntries.find(e => e.id != null && String(e.id) === sid) || null;
  }

  /** Draft markers attach _labelLeaflet on the model; applied preset markers keep split state on _storyMarkerEntries only. */
  function _markerHasSplitLabel(m) {
    if (!m) return false;
    if (m._labelLeaflet) return true;
    const ent = _storyMarkerEntryByMarkerId(m.id);
    return !!(ent && ent.labelMarker);
  }

  function _getMapForStoryMarkers() {
    return (window.mapCore && window.mapCore.getMap) ? window.mapCore.getMap() : _map;
  }

  /** Remove fixed-position add-marker / text-label forms (not Leaflet popups). */
  function _dismissFloatingMarkerFormsOnly() {
    try {
      const t = document.getElementById('sm-text-label-form');
      if (t) t.remove();
    } catch (_) {}
    try {
      const r = document.getElementById('sm-marker-form');
      if (r) r.remove();
    } catch (_) {}
    try {
      const c = document.getElementById('sm-ctx-menu');
      if (c) c.remove();
    } catch (_) {}
  }

  /** Close floating forms and any open marker popup — only one marker editor at a time. */
  function _closeAllMarkerEditorUi() {
    _dismissFloatingMarkerFormsOnly();
    try {
      const map = _getMapForStoryMarkers();
      if (map && typeof map.closePopup === 'function') map.closePopup();
    } catch (_) {}
  }

  /** Apply edit-box updates to a marker that lives on the map as an applied story layer (not in _draftMarkers). */
  function _applyEditsToAppliedStoryMarker(m, updates) {
    if (!m || m.id == null || !updates || typeof updates !== 'object') return;
    const map = _getMapForStoryMarkers();
    if (!map) return;
    const entry = _storyMarkerEntryByMarkerId(m.id);

    if (updates.lat !== undefined || updates.lng !== undefined) {
      const curLa = Number(m.lat);
      const curLn = Number(m.lng);
      const lat = updates.lat !== undefined ? Number(updates.lat) : curLa;
      const lng = updates.lng !== undefined ? Number(updates.lng) : curLn;
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        const clat = Math.max(-85.05112878, Math.min(85.05112878, lat));
        const clng = Math.max(-180, Math.min(180, lng));
        m.lat = clat;
        m.lng = clng;
        if (entry && entry.iconMarker) {
          try { entry.iconMarker.setLatLng([clat, clng]); } catch (_) {}
          _updateStoryMarkerLabels();
        } else {
          const layer = _storyMarkerLayers.find(l => l && l._storyMarkerData === m);
          if (layer && typeof layer.setLatLng === 'function') {
            try { layer.setLatLng([clat, clng]); } catch (_) {}
          }
        }
      }
    }

    if (updates.fontSize !== undefined) {
      m.fontSize = Math.max(10, Math.min(48, parseInt(updates.fontSize, 10) || 12));
    }
    if (updates.name !== undefined) {
      m.name = String(updates.name);
      if (((m.type || '') + '').toLowerCase() === 'text' && updates.text === undefined) {
        m.text = m.name;
      }
      if (entry && entry.labelMarker && entry.iconMarker) {
        if (m.name) {
          try { entry.labelMarker.setIcon(_makeLabelOnly(m)); } catch (_) {}
          if (!_storyMarkerLayerOnMap(map, entry.labelMarker)) entry.labelMarker.addTo(map);
        } else {
          if (_storyMarkerLayerOnMap(map, entry.labelMarker)) {
            if (entry.labelMarker._touchMbStoryCompat) {
              try { entry.labelMarker.removeFrom(); } catch (_) {}
            } else {
              try { map.removeLayer(entry.labelMarker); } catch (_) {}
            }
          }
        }
      }
    }
    if (updates.text !== undefined) {
      m.text = String(updates.text);
      if (((m.type || '') + '').toLowerCase() === 'text') {
        const raw = String(updates.text);
        const first = (raw.split('\n')[0] || '').trim();
        m.name = raw.trim() === '' ? '' : (first || m.name || 'Text Label');
      }
    }
    if (updates.color !== undefined) m.color = updates.color;
    if (updates.labelFillColor !== undefined) m.labelFillColor = updates.labelFillColor;
    if (updates.labelTextColor !== undefined) m.labelTextColor = updates.labelTextColor;
    if (updates.labelSquarer !== undefined) m.labelSquarer = !!updates.labelSquarer;
    if (updates.labelBg !== undefined) m.labelBg = !!updates.labelBg;
    if (updates.labelCaps !== undefined) m.labelCaps = !!updates.labelCaps;
    if (updates.labelJustify !== undefined && ((m.type || '') + '').toLowerCase() === 'text') {
      const lj = _normalizeTextLabelJustify(updates.labelJustify);
      m.labelJustify = lj || 'center';
    }
    if (updates.labelPosition !== undefined && !_markerHasSplitLabel(m)) {
      m.labelPosition = (updates.labelPosition === 'left' || updates.labelPosition === 'right') ? updates.labelPosition : 'below';
    }
    if (updates.labelOffsetDx !== undefined) m.labelOffsetDx = Number(updates.labelOffsetDx);
    if (updates.labelOffsetDy !== undefined) m.labelOffsetDy = Number(updates.labelOffsetDy);
    if (updates.labelOffsetDx !== undefined || updates.labelOffsetDy !== undefined) {
      _normalizeSplitMarkerLabelOffsetsInPlace(m);
    }
    if (updates.iconScale !== undefined) m.iconScale = Math.max(0.75, Math.min(3, Number(updates.iconScale) || 1));
    if (updates.iconBgColor !== undefined) m.iconBgColor = updates.iconBgColor;
    if (updates.iconBgMode !== undefined) m.iconBgMode = (updates.iconBgMode === 'stroke') ? 'stroke' : 'fill';
    if (updates.iconBorderColor !== undefined) m.iconBorderColor = updates.iconBorderColor;
    if (updates.iconBorderWidth !== undefined) m.iconBorderWidth = _iconBorderWidthOrDefault(updates.iconBorderWidth, m.iconBorderWidth);
    if (updates.iconGlyphColor !== undefined) m.iconGlyphColor = updates.iconGlyphColor;
    if (updates.labelPillPadding !== undefined) m.labelPillPadding = String(updates.labelPillPadding).trim() || undefined;

    if (entry && entry.iconMarker) {
      try { entry.iconMarker.setIcon(_makeIconOnly(m)); } catch (_) {}
      if (entry.labelMarker && _storyMarkerLayerOnMap(map, entry.labelMarker)) {
        try { entry.labelMarker.setIcon(_makeLabelOnly(m)); } catch (_) {}
      }
      _updateStoryMarkerLabels();
    } else {
      const layer = _storyMarkerLayers.find(l => l._storyMarkerData === m);
      if (layer && layer.setIcon) {
        try { layer.setIcon(_makeIcon(m, false)); } catch (_) {}
      }
    }
    syncAppliedStoryMarkersFillGeometryVisibility();
    if (typeof _onDraftChangeCb === 'function') _onDraftChangeCb();
  }

  /** Popup for markers loaded from a saved preset (not drafts): always includes Delete. */
  function _buildAppliedStoryMarkerPopupHtml(m) {
    const parts = [];
    const prettyType = (() => {
      const raw = String((m && (m.baseLabel || m.type)) || 'Marker').trim();
      if (!raw) return 'Marker';
      return raw.charAt(0).toUpperCase() + raw.slice(1);
    })();
    const popupTitle = 'Marker Type: ' + prettyType;
    parts.push('<div class="sm-edit-title">' + _esc(popupTitle) + '</div>');
    const lat = Number(m && m.lat);
    const lng = Number(m && m.lng);
    const latVal = Number.isFinite(lat) ? String(Number(lat.toFixed(6))) : '';
    const lngVal = Number.isFinite(lng) ? String(Number(lng.toFixed(6))) : '';
    const isTextApplied = ((m && m.type) || '').toLowerCase() === 'text';
    const appliedTextVal = isTextApplied
      ? String(m.text != null && String(m.text) !== '' ? m.text : (m.name || ''))
      : String(m.name || '');
    parts.push('<label class="sm-edit-lbl">' + (isTextApplied ? 'Text' : 'Label (optional)') + '</label>');
    parts.push('<textarea class="sm-edit-name-input sm-edit-name-input--multiline" rows="2" placeholder="' + (isTextApplied ? 'Type label text' : 'Edit label text') + '" autocomplete="off">' + _esc(appliedTextVal) + '</textarea>');
    parts.push(
      '<div class="sm-edit-latlng" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:6px 0;">' +
        '<label class="sm-edit-lbl" style="margin:0;">Lat<input type="text" class="sm-edit-lat-input" inputmode="decimal" autocomplete="off" value="' + _esc(latVal) + '"></label>' +
        '<label class="sm-edit-lbl" style="margin:0;">Lng<input type="text" class="sm-edit-lng-input" inputmode="decimal" autocomplete="off" value="' + _esc(lngVal) + '"></label>' +
      '</div>'
    );
    if (isTextApplied) parts.push(_buildTextLabelJustifyControlsHtml(m));
    parts.push(_buildSplitLabelDirectionControlsHtml(m));
    parts.push(
      '<div class="sm-edit-footer-row">' +
        '<label class="sm-edit-check-line" style="display:flex;align-items:center;gap:6px;margin:0;">' +
        '<input type="checkbox" class="sm-edit-caps-toggle" ' + (m && m.labelCaps ? 'checked' : '') + '>' +
        '<span>ALL CAPS</span>' +
        '</label>' +
        '<div class="sm-edit-actions"><button type="button" class="sm-edit-delete">Delete</button></div>' +
      '</div>'
    );
    return '<div class="sm-edit-popup sm-edit-popup--minimal" data-marker-id="' + _esc(m.id || '') + '">' + parts.join('') + '</div>';
  }

  /** Wire Delete (OFFLINE / Scene panel edit mode only) for an applied preset marker layer. */
  function _wireAppliedStoryMarkerPopup(markerLayer) {
    if (!markerLayer || !markerLayer._storyMarkerData) return;
    const data = markerLayer._storyMarkerData;
    if (_isOnAir()) {
      try {
        if (markerLayer._smAppliedPopupOpenHandler) markerLayer.off('popupopen', markerLayer._smAppliedPopupOpenHandler);
        if (markerLayer._smAppliedPopupCloseHandler) markerLayer.off('popupclose', markerLayer._smAppliedPopupCloseHandler);
      } catch (_) {}
      try { if (typeof markerLayer.unbindPopup === 'function') markerLayer.unbindPopup(); } catch (_) {}
      return;
    }
    markerLayer.bindPopup(_buildAppliedStoryMarkerPopupHtml(data), { className: 'sm-draft-popup', closeButton: true });
    // Must use event type "popupopen" only — Leaflet fires fire("popupopen", …) and does NOT invoke
    // namespaced listeners like "popupopen._smAppliedDel" (those are separate _events keys), so Delete
    // never bound and the button appeared to do nothing.
    if (markerLayer._smAppliedPopupOpenHandler) {
      try { markerLayer.off('popupopen', markerLayer._smAppliedPopupOpenHandler); } catch (_) {}
    }
    markerLayer._smAppliedPopupOpenHandler = function onAppliedStoryPopupOpen() {
      const bindUi = () => {
        _dismissFloatingMarkerFormsOnly();
        const popup = typeof markerLayer.getPopup === 'function' ? markerLayer.getPopup() : null;
        const wrap = popup && typeof popup.getElement === 'function' ? popup.getElement() : null;
        const content = wrap && wrap.querySelector('.leaflet-popup-content');
        const delBtn = content && content.querySelector('.sm-edit-delete');
        const nameInput = content && content.querySelector('.sm-edit-name-input');
        const latInput = content && content.querySelector('.sm-edit-lat-input');
        const lngInput = content && content.querySelector('.sm-edit-lng-input');
        const capsToggle = content && content.querySelector('.sm-edit-caps-toggle');
        const isTxtMarker = ((data && data.type) || '').toLowerCase() === 'text';
        const justifyBtns = (content && isTxtMarker)
          ? Array.from(content.querySelectorAll('.sm-edit-justify-btn[data-justify]'))
          : [];
        const dirBtns = content ? Array.from(content.querySelectorAll('.sm-edit-dir-btn[data-dir]')) : [];
        // Re-hydrate popup fields from live marker data on each open.
        if (nameInput) {
          const isTxt = ((data && data.type) || '').toLowerCase() === 'text';
          nameInput.value = isTxt
            ? String(data.text != null ? data.text : data.name != null ? data.name : '')
            : String(data && data.name != null ? data.name : '');
        }
        if (latInput) {
          const curLat = Number(data && data.lat);
          latInput.value = Number.isFinite(curLat) ? String(Number(curLat.toFixed(6))) : '';
        }
        if (lngInput) {
          const curLng = Number(data && data.lng);
          lngInput.value = Number.isFinite(curLng) ? String(Number(curLng.toFixed(6))) : '';
        }
        if (capsToggle) capsToggle.checked = !!(data && data.labelCaps);
        const refreshSplitUi = () => {
          const scale = Math.max(0.75, Math.min(3, Number(data && data.iconScale) || 1));
          const boxPx = Math.round(28 * scale);
          const dir = _splitLabelDirectionKeyFromStoredOffset(data && data.labelOffsetDx, data && data.labelOffsetDy, boxPx, data);
          currentDir = dir;
          dirBtns.forEach((btn) => {
            const on = String(btn.getAttribute('data-dir') || '') === dir;
            btn.classList.toggle('is-active', on);
            btn.setAttribute('aria-pressed', on ? 'true' : 'false');
          });
        };
        const parseCoord = (v) => {
          const t = String(v == null ? '' : v).trim().replace(/,/g, '.');
          if (!t) return NaN;
          return parseFloat(t);
        };
        if (nameInput) {
          const isTxt = ((data && data.type) || '').toLowerCase() === 'text';
          const applyName = () => {
            const v = nameInput.value;
            if (isTxt) _applyEditsToAppliedStoryMarker(data, { text: v });
            else _applyEditsToAppliedStoryMarker(data, { name: v });
          };
          nameInput.addEventListener('input', applyName);
          nameInput.addEventListener('change', applyName);
          nameInput.addEventListener('blur', applyName);
          nameInput.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter' && !ev.shiftKey) {
              ev.preventDefault();
              applyName();
            }
          });
        }
        const applyLatLng = () => {
          const lat = parseCoord(latInput && latInput.value);
          const lng = parseCoord(lngInput && lngInput.value);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
          _applyEditsToAppliedStoryMarker(data, { lat, lng });
        };
        if (latInput) {
          latInput.addEventListener('change', applyLatLng);
          latInput.addEventListener('blur', applyLatLng);
          latInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); applyLatLng(); } });
        }
        if (lngInput) {
          lngInput.addEventListener('change', applyLatLng);
          lngInput.addEventListener('blur', applyLatLng);
          lngInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); applyLatLng(); } });
        }
        if (capsToggle) {
          capsToggle.addEventListener('change', () => {
            _applyEditsToAppliedStoryMarker(data, { labelCaps: !!capsToggle.checked });
          });
        }
        if (justifyBtns.length) {
          const pos = (data.labelPosition != null ? data.labelPosition : _textLabelDefaults.labelPosition) || 'below';
          const fallback = pos === 'left' ? 'right' : (pos === 'right' ? 'left' : 'center');
          const refreshJustifyUi = () => {
            const cur = _normalizeTextLabelJustify(data.labelJustify) || fallback;
            justifyBtns.forEach((btn) => {
              const on = String(btn.getAttribute('data-justify') || '') === cur;
              btn.classList.toggle('is-active', on);
              btn.setAttribute('aria-pressed', on ? 'true' : 'false');
            });
          };
          justifyBtns.forEach((btn) => {
            btn.addEventListener('click', (ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              const jj = _normalizeTextLabelJustify(btn.getAttribute('data-justify'));
              if (!jj) return;
              _applyEditsToAppliedStoryMarker(data, { labelJustify: jj });
              refreshJustifyUi();
            });
          });
          refreshJustifyUi();
        }
        if (dirBtns.length) {
          let currentDir = 's';
          const scale = Math.max(0.75, Math.min(3, Number(data && data.iconScale) || 1));
          const boxPx = Math.round(28 * scale);
          currentDir = _splitLabelDirectionKeyFromStoredOffset(data && data.labelOffsetDx, data && data.labelOffsetDy, boxPx, data);
          const applyDirDistance = (dirKey) => {
            const scale2 = Math.max(0.75, Math.min(3, Number(data && data.iconScale) || 1));
            const boxPx2 = Math.round(28 * scale2);
            const distPx = _getGlobalSplitLabelDistancePx();
            const st = _splitLabelStoredOffsetFromDirectionDistance(dirKey, distPx, boxPx2, data);
            _applyEditsToAppliedStoryMarker(data, { labelOffsetDx: st.dx, labelOffsetDy: st.dy });
            refreshSplitUi();
          };
          dirBtns.forEach((btn) => {
            btn.addEventListener('click', (ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              const dirKey = String(btn.getAttribute('data-dir') || '');
              if (!dirKey) return;
              currentDir = dirKey;
              applyDirDistance(currentDir);
            });
          });
          refreshSplitUi();
        }
        if (!delBtn) return;
        if (typeof L !== 'undefined' && L.DomEvent && content) {
          try {
            L.DomEvent.disableClickPropagation(content);
            L.DomEvent.disableScrollPropagation(content);
          } catch (_) {}
        }
        const runDelete = (e) => {
          if (e) {
            try { e.preventDefault(); } catch (_) {}
            try { e.stopPropagation(); } catch (_) {}
            if (typeof L !== 'undefined' && L.DomEvent) L.DomEvent.stop(e);
          }
          if (_isOnAir()) return;
          _removeStoryMarkerLayer(markerLayer);
          try { if (typeof markerLayer.closePopup === 'function') markerLayer.closePopup(); } catch (_) {}
          try { _map && _map.closePopup(); } catch (_) {}
          closeEditMarkerBox();
          if (typeof _onDraftChangeCb === 'function') _onDraftChangeCb();
        };
        delBtn.onclick = runDelete;
      };
      requestAnimationFrame(bindUi);
      setTimeout(bindUi, 0);
    };
    markerLayer.on('popupopen', markerLayer._smAppliedPopupOpenHandler);
    if (markerLayer._smAppliedPopupCloseHandler) {
      try { markerLayer.off('popupclose', markerLayer._smAppliedPopupCloseHandler); } catch (_) {}
    }
    markerLayer._smAppliedPopupCloseHandler = function onAppliedStoryPopupClose() {};
    markerLayer.on('popupclose', markerLayer._smAppliedPopupCloseHandler);
  }

  function _bindDraftPopupHandlers(m) {
    if (!m || !m._leaflet) return;
    const leaflet = m._leaflet;
    if (_isOnAir()) {
      try {
        if (leaflet._smDraftPopupOpen) leaflet.off('popupopen', leaflet._smDraftPopupOpen);
        if (leaflet._smDraftPopupClose) leaflet.off('popupclose', leaflet._smDraftPopupClose);
      } catch (_) {}
      try { leaflet.unbindPopup(); } catch (_) {}
      return;
    }
    if (leaflet._smDraftPopupOpen) {
      try { leaflet.off('popupopen', leaflet._smDraftPopupOpen); } catch (_) {}
    }
    if (leaflet._smDraftPopupClose) {
      try { leaflet.off('popupclose', leaflet._smDraftPopupClose); } catch (_) {}
    }
    leaflet._smDraftPopupOpen = function onDraftPopupOpen(e) {
      if (_isOnAir()) return;
      _dismissFloatingMarkerFormsOnly();
      const popupEl = e && e.popup && e.popup.getElement ? e.popup.getElement() : null;
      if (!popupEl) return;
      const isTextMarker = ((m.type || '') + '').toLowerCase() === 'text';
      const nameInput = popupEl.querySelector('.sm-edit-name-input');
      if (nameInput) {
        nameInput.value = isTextMarker ? String(m.text != null ? m.text : m.name || '') : String(m.name || '');
        nameInput.focus();
        const applyName = () => {
          const v = nameInput.value;
          if (isTextMarker) updateDraftMarker(m.id, { text: v });
          else updateDraftMarker(m.id, { name: v });
        };
        nameInput.addEventListener('input', applyName);
        nameInput.addEventListener('change', applyName);
        nameInput.addEventListener('blur', applyName);
        nameInput.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' && !ev.shiftKey) {
            // Keep Shift+Enter for newline in marker labels.
            ev.preventDefault();
            applyName();
          }
        });
      }
      const noLabelBtn = popupEl.querySelector('.sm-edit-no-label');
      if (noLabelBtn) {
        noLabelBtn.addEventListener('click', function() {
          if (isTextMarker) updateDraftMarker(m.id, { name: '', text: '' });
          else updateDraftMarker(m.id, { name: '' });
          if (nameInput) nameInput.value = '';
        });
      }
      const delBtn = popupEl.querySelector('.sm-edit-delete');
      const latInput = popupEl.querySelector('.sm-edit-lat-input');
      const lngInput = popupEl.querySelector('.sm-edit-lng-input');
      const capsToggle = popupEl.querySelector('.sm-edit-caps-toggle');
      const justifyBtns = isTextMarker ? Array.from(popupEl.querySelectorAll('.sm-edit-justify-btn[data-justify]')) : [];
      const dirBtns = Array.from(popupEl.querySelectorAll('.sm-edit-dir-btn[data-dir]'));
      const parseCoord = (v) => {
        const t = String(v == null ? '' : v).trim().replace(/,/g, '.');
        if (!t) return NaN;
        return parseFloat(t);
      };
      const applyLatLng = () => {
        const lat = parseCoord(latInput && latInput.value);
        const lng = parseCoord(lngInput && lngInput.value);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
        updateDraftMarker(m.id, { lat, lng });
      };
      if (latInput) {
        latInput.addEventListener('change', applyLatLng);
        latInput.addEventListener('blur', applyLatLng);
        latInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); applyLatLng(); } });
      }
      if (lngInput) {
        lngInput.addEventListener('change', applyLatLng);
        lngInput.addEventListener('blur', applyLatLng);
        lngInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); applyLatLng(); } });
      }
      if (capsToggle) {
        capsToggle.checked = !!m.labelCaps;
        capsToggle.addEventListener('change', () => {
          updateDraftMarker(m.id, { labelCaps: !!capsToggle.checked });
        });
      }
      if (justifyBtns.length) {
        const pos = (m.labelPosition != null ? m.labelPosition : _textLabelDefaults.labelPosition) || 'below';
        const fallback = pos === 'left' ? 'right' : (pos === 'right' ? 'left' : 'center');
        const refreshJustifyUi = () => {
          const cur = _normalizeTextLabelJustify(m.labelJustify) || fallback;
          justifyBtns.forEach((btn) => {
            const on = String(btn.getAttribute('data-justify') || '') === cur;
            btn.classList.toggle('is-active', on);
            btn.setAttribute('aria-pressed', on ? 'true' : 'false');
          });
        };
        justifyBtns.forEach((btn) => {
          btn.addEventListener('click', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            const jj = _normalizeTextLabelJustify(btn.getAttribute('data-justify'));
            if (!jj) return;
            updateDraftMarker(m.id, { labelJustify: jj });
            refreshJustifyUi();
          });
        });
        refreshJustifyUi();
      }
      if (dirBtns.length) {
        let currentDir = 's';
        const refreshSplitUi = () => {
          const scale = Math.max(0.75, Math.min(3, Number(m && m.iconScale) || 1));
          const boxPx = Math.round(28 * scale);
          const dir = _splitLabelDirectionKeyFromStoredOffset(m && m.labelOffsetDx, m && m.labelOffsetDy, boxPx, m);
          currentDir = dir;
          dirBtns.forEach((btn) => {
            const on = String(btn.getAttribute('data-dir') || '') === dir;
            btn.classList.toggle('is-active', on);
            btn.setAttribute('aria-pressed', on ? 'true' : 'false');
          });
        };
        const applyDirDistance = (dirKey) => {
          const scale = Math.max(0.75, Math.min(3, Number(m && m.iconScale) || 1));
          const boxPx = Math.round(28 * scale);
          const distPx = _getGlobalSplitLabelDistancePx();
          const st = _splitLabelStoredOffsetFromDirectionDistance(dirKey, distPx, boxPx, m);
          updateDraftMarker(m.id, { labelOffsetDx: st.dx, labelOffsetDy: st.dy });
          refreshSplitUi();
        };
        dirBtns.forEach((btn) => {
          btn.addEventListener('click', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            const dirKey = String(btn.getAttribute('data-dir') || '');
            if (!dirKey) return;
            currentDir = dirKey;
            applyDirDistance(currentDir);
          });
        });
        refreshSplitUi();
      }
      if (delBtn) {
        delBtn.addEventListener('click', function() {
          removeDraftMarker(m.id);
          try { _map && _map.closePopup(); } catch (_) {}
        });
      }
    };
    leaflet._smDraftPopupClose = function onDraftPopupClose() {};
    leaflet.on('popupopen', leaflet._smDraftPopupOpen);
    leaflet.on('popupclose', leaflet._smDraftPopupClose);
  }

  // ── Edit marker box (right side, like Edit fill) ───────────────────────────
  function _createEditMarkerBox() {
    if (_editMarkerBox) return _editMarkerBox;
    const box = document.createElement('div');
    box.id = 'sm-edit-marker-box';
    box.className = 'sm-edit-marker-box';
    box.innerHTML =
      '<div class="sm-edit-marker-title" id="sm-edit-marker-title">Edit marker</div>' +
      '<div class="sm-edit-marker-block" id="sm-edit-marker-block">' +
        '<div class="sm-edit-marker-latlng">' +
          '<div class="sm-edit-latlng-cell">' +
            '<label id="sm-edit-lat-lbl" for="sm-edit-lat">Latitude</label>' +
            '<input type="text" id="sm-edit-lat" class="sm-edit-latlng-input" inputmode="decimal" autocomplete="off" placeholder="24.5">' +
          '</div>' +
          '<div class="sm-edit-latlng-cell">' +
            '<label id="sm-edit-lng-lbl" for="sm-edit-lng">Longitude</label>' +
            '<input type="text" id="sm-edit-lng" class="sm-edit-latlng-input" inputmode="decimal" autocomplete="off" placeholder="54.3">' +
          '</div>' +
        '</div>' +
        '<p id="sm-edit-latlng-hint" class="sm-edit-latlng-hint">Icon position (decimal degrees). Label pill keeps its offset.</p>' +
        '<div class="sm-edit-marker-row sm-edit-marker-row--checks-inline">' +
          '<label class="sm-edit-check-line" for="sm-edit-show-pill">' +
            '<input type="checkbox" id="sm-edit-show-pill" checked>' +
            '<span id="sm-edit-show-pill-lbl">Show pill</span>' +
          '</label>' +
          '<div class="sm-edit-check-slot sm-edit-marker-row--icon-box">' +
            '<label class="sm-edit-check-line" for="sm-edit-icon-stroke-only">' +
              '<input type="checkbox" id="sm-edit-icon-stroke-only" checked>' +
              '<span id="sm-edit-border-only-lbl">Marker pill</span>' +
            '</label>' +
          '</div>' +
        '</div>' +
        '<div class="sm-edit-marker-row sm-edit-marker-row--pill-dual">' +
          '<label id="sm-edit-pill-lbl" for="sm-edit-pill-color">Pill BG</label>' +
          '<input type="color" id="sm-edit-pill-color" value="#ffffff" title="Pill background">' +
          '<label id="sm-edit-pill-text-color-lbl" for="sm-edit-text-color">Text color</label>' +
          '<input type="color" id="sm-edit-text-color" value="#000000" title="Label text color">' +
        '</div>' +
        '<div class="sm-edit-marker-row sm-edit-marker-row--pill-dual sm-edit-marker-row--icon-box">' +
          '<label id="sm-edit-box-fill-lbl" for="sm-edit-icon-bg-color">Box fill</label>' +
          '<input type="color" id="sm-edit-icon-bg-color" value="#ffffff" title="Box fill">' +
          '<label id="sm-edit-box-border-lbl" for="sm-edit-icon-border-color">Box border</label>' +
          '<input type="color" id="sm-edit-icon-border-color" value="#ffffff" title="Box border">' +
        '</div>' +
        '<div class="sm-edit-marker-slider-group">' +
          '<div class="sm-edit-marker-row">' +
            '<label id="sm-edit-size-lbl" for="sm-edit-size">Label size</label>' +
            '<input type="range" id="sm-edit-size" class="scene-mstyle-range" min="10" max="48" value="12" step="1">' +
            '<span id="sm-edit-size-val" class="sm-edit-val">12</span>' +
          '</div>' +
          '<div class="sm-edit-marker-row sm-edit-marker-row--icon-scale">' +
            '<label id="sm-edit-markersize-lbl" for="sm-edit-icon-scale">Marker size</label>' +
            '<input type="range" id="sm-edit-icon-scale" class="scene-mstyle-range" min="75" max="300" value="100" step="5">' +
            '<span id="sm-edit-icon-scale-val" class="sm-edit-val">100%</span>' +
          '</div>' +
          '<div class="sm-edit-marker-row sm-edit-marker-row--icon-box">' +
            '<label id="sm-edit-borderpx-lbl" for="sm-edit-icon-border-width">Border px</label>' +
            '<input type="range" id="sm-edit-icon-border-width" class="scene-mstyle-range" min="0" max="6" value="2" step="1">' +
            '<span id="sm-edit-icon-border-width-val" class="sm-edit-val">2</span>' +
          '</div>' +
          '<div class="sm-edit-marker-row sm-edit-marker-row--label-distance">' +
            '<label id="sm-edit-labeldist-lbl" for="sm-edit-label-distance">Label distance</label>' +
            '<input type="range" id="sm-edit-label-distance" class="scene-mstyle-range" min="0" max="' + _getMarkerLabelDragMaxPx() + '" value="' + _getGlobalSplitLabelDistancePx() + '" step="' + _getMarkerLabelDragSnapStepPx() + '">' +
            '<span id="sm-edit-label-distance-val" class="sm-edit-val">' + _getGlobalSplitLabelDistancePx() + 'px</span>' +
          '</div>' +
        '</div>' +
        '<div class="sm-edit-marker-row sm-edit-marker-row--color-only sm-edit-marker-row--icon-box sm-edit-marker-row--glyph-color">' +
          '<label id="sm-edit-iconcolor-lbl" for="sm-edit-icon-glyph-color">Icon color</label>' +
          '<input type="color" id="sm-edit-icon-glyph-color" value="#ffffff" title="Icon glyph color (symbol markers; PNG icons ignore this for now)">' +
        '</div>' +
        '<div class="sm-edit-marker-row sm-edit-marker-row--label-position"><label id="sm-edit-pos-lbl">Pos</label><select id="sm-edit-position"><option value="below">Below</option><option value="left">Left</option><option value="right">Right</option></select></div>' +
        '<div class="sm-edit-marker-row sm-edit-marker-row--label-position-hint" style="display:none"><span class="sm-edit-hint-inline">Drag the label on the map to position it.</span></div>' +
        '<div class="sm-edit-marker-row sm-edit-marker-row--name"><label id="sm-edit-textarea-lbl">Text</label><textarea id="sm-edit-name" rows="2" placeholder="Label (optional, Shift+Enter for new line)" autocomplete="off"></textarea></div>' +
      '</div>';
    box.style.display = 'none';
    document.body.appendChild(box);
    const appRef = window.app || window._appInstance;
    if (appRef && typeof appRef._bindRangeFillsInRoot === 'function') {
      appRef._bindRangeFillsInRoot(box);
    }

    const applyFromMarkerBox = () => {
      if (!_editingDraftMarker) return;
      const m = _editingDraftMarker;
      const showPill = box.querySelector('#sm-edit-show-pill');
      const pillColor = box.querySelector('#sm-edit-pill-color');
      const textColor = box.querySelector('#sm-edit-text-color');
      const sizeEl = box.querySelector('#sm-edit-size');
      const positionEl = box.querySelector('#sm-edit-position');
      const iconScaleEl = box.querySelector('#sm-edit-icon-scale');
      const iconBgColorEl = box.querySelector('#sm-edit-icon-bg-color');
      const iconBorderColorEl = box.querySelector('#sm-edit-icon-border-color');
      const iconBorderWidthEl = box.querySelector('#sm-edit-icon-border-width');
      const iconGlyphColorEl = box.querySelector('#sm-edit-icon-glyph-color');
      const iconPillEl = box.querySelector('#sm-edit-icon-stroke-only');
      const labelDistanceEl = box.querySelector('#sm-edit-label-distance');
      const nameEl = box.querySelector('#sm-edit-name');
      const updates = {
        labelBg: showPill ? showPill.checked : true,
        labelFillColor: (pillColor && pillColor.value) ? pillColor.value : '#ffffff',
        labelTextColor: textColor ? textColor.value : '#000000',
        fontSize: sizeEl ? Math.max(10, Math.min(48, parseInt(sizeEl.value, 10) || 12)) : 12,
        name: nameEl ? nameEl.value.trim() : m.name
      };
      if (m.type !== 'text' && m.type !== 'arrow') {
        updates.iconBgColor = (iconBgColorEl && iconBgColorEl.value) ? iconBgColorEl.value : '#ffffff';
        updates.iconBorderColor = (iconBorderColorEl && iconBorderColorEl.value) ? iconBorderColorEl.value : '#ffffff';
        updates.iconBorderWidth = iconBorderWidthEl ? _iconBorderWidthOrDefault(parseInt(iconBorderWidthEl.value, 10), 2) : 2;
        updates.iconGlyphColor = (iconGlyphColorEl && iconGlyphColorEl.value) ? iconGlyphColorEl.value : '#ffffff';
        updates.iconBgMode = (!iconPillEl || iconPillEl.checked) ? 'fill' : 'stroke';
      }
      if (!_markerHasSplitLabel(m) && positionEl) {
        updates.labelPosition = (positionEl.value === 'left' || positionEl.value === 'right') ? positionEl.value : 'below';
      }
      if (m.type !== 'text' && iconScaleEl) {
        const pct = Math.max(75, Math.min(300, parseInt(iconScaleEl.value, 10) || 100));
        updates.iconScale = pct / 100;
      }
      const labelDistancePx = labelDistanceEl ? Math.max(0, Math.min(_getMarkerLabelDragMaxPx(), Number(labelDistanceEl.value) || 0)) : _getGlobalSplitLabelDistancePx();
      setMarkerLabelDefaults({ labelDistancePx });
      const isDraft = _draftMarkers.some(dm => dm.id === m.id);
      if (isDraft) {
        updateDraftMarker(m.id, updates);
      } else {
        _applyEditsToAppliedStoryMarker(m, updates);
      }
      refreshDraftMarkerIcons();
      applyMarkerLabelDefaultsToAppliedMarkers();
    };

    box.querySelector('#sm-edit-show-pill')?.addEventListener('change', applyFromMarkerBox);
    box.querySelector('#sm-edit-pill-color')?.addEventListener('input', applyFromMarkerBox);
    box.querySelector('#sm-edit-pill-color')?.addEventListener('change', applyFromMarkerBox);
    box.querySelector('#sm-edit-text-color')?.addEventListener('input', applyFromMarkerBox);
    box.querySelector('#sm-edit-text-color')?.addEventListener('change', applyFromMarkerBox);
    box.querySelector('#sm-edit-size')?.addEventListener('input', function() {
      const v = box.querySelector('#sm-edit-size-val');
      if (v) v.textContent = this.value;
      applyFromMarkerBox();
    });
    box.querySelector('#sm-edit-position')?.addEventListener('change', applyFromMarkerBox);
    box.querySelector('#sm-edit-icon-scale')?.addEventListener('input', function() {
      const v = box.querySelector('#sm-edit-icon-scale-val');
      if (v) v.textContent = (this.value || 100) + '%';
      applyFromMarkerBox();
    });
    box.querySelector('#sm-edit-icon-border-width')?.addEventListener('input', function() {
      const v = box.querySelector('#sm-edit-icon-border-width-val');
      if (v) v.textContent = String(parseInt(this.value, 10) || 0);
      applyFromMarkerBox();
    });
    box.querySelector('#sm-edit-label-distance')?.addEventListener('input', function() {
      const v = box.querySelector('#sm-edit-label-distance-val');
      const n = Math.max(0, Math.min(_getMarkerLabelDragMaxPx(), Number(this.value) || 0));
      if (v) v.textContent = String(Math.round(n)) + 'px';
      applyFromMarkerBox();
    });
    box.querySelector('#sm-edit-icon-bg-color')?.addEventListener('input', applyFromMarkerBox);
    box.querySelector('#sm-edit-icon-border-color')?.addEventListener('input', applyFromMarkerBox);
    box.querySelector('#sm-edit-icon-glyph-color')?.addEventListener('input', applyFromMarkerBox);
    box.querySelector('#sm-edit-icon-stroke-only')?.addEventListener('change', applyFromMarkerBox);
    box.querySelector('#sm-edit-name')?.addEventListener('input', applyFromMarkerBox);
    box.querySelector('#sm-edit-name')?.addEventListener('change', applyFromMarkerBox);
    box.querySelector('#sm-edit-name')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        // Keep Enter as quick-apply while Shift+Enter inserts a new line.
        e.preventDefault();
        applyFromMarkerBox();
      }
    });

    const parseCoordInput = (v) => {
      const t = String(v == null ? '' : v).trim().replace(/,/g, '.');
      if (!t) return NaN;
      return parseFloat(t);
    };
    const applyLatLngFromEditBox = () => {
      if (!_editingDraftMarker) return;
      const latEl = box.querySelector('#sm-edit-lat');
      const lngEl = box.querySelector('#sm-edit-lng');
      const lat = parseCoordInput(latEl && latEl.value);
      const lng = parseCoordInput(lngEl && lngEl.value);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      const clat = Math.max(-85.05112878, Math.min(85.05112878, lat));
      const clng = Math.max(-180, Math.min(180, lng));
      const m = _editingDraftMarker;
      const updates = { lat: clat, lng: clng };
      const isDraft = _draftMarkers.some(dm => dm.id === m.id);
      if (isDraft) {
        updateDraftMarker(m.id, updates);
      } else {
        _applyEditsToAppliedStoryMarker(m, updates);
      }
    };
    box.querySelector('#sm-edit-lat')?.addEventListener('change', applyLatLngFromEditBox);
    box.querySelector('#sm-edit-lng')?.addEventListener('change', applyLatLngFromEditBox);
    box.querySelector('#sm-edit-lat')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); applyLatLngFromEditBox(); }
    });
    box.querySelector('#sm-edit-lng')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); applyLatLngFromEditBox(); }
    });

    _editMarkerBox = box;
    return box;
  }

  function _syncEditMarkerBoxLatLngFields(m) {
    if (!_editMarkerBox || !m || _editingDraftMarker !== m) return;
    const latEl = _editMarkerBox.querySelector('#sm-edit-lat');
    const lngEl = _editMarkerBox.querySelector('#sm-edit-lng');
    const la = Number(m.lat);
    const ln = Number(m.lng);
    const fmt = (n) => (Number.isFinite(n) ? String(Number(n.toFixed(6))) : '');
    if (latEl) latEl.value = fmt(la);
    if (lngEl) lngEl.value = fmt(ln);
  }

  function _fillEditMarkerBoxFromMarker(m) {
    if (!_editMarkerBox || !m) return;
    const title = _editMarkerBox.querySelector('#sm-edit-marker-title');
    if (title) title.textContent = 'Edit marker';
    const showPill = _editMarkerBox.querySelector('#sm-edit-show-pill');
    const pillColor = _editMarkerBox.querySelector('#sm-edit-pill-color');
    const textColor = _editMarkerBox.querySelector('#sm-edit-text-color');
    const sizeEl = _editMarkerBox.querySelector('#sm-edit-size');
    const sizeVal = _editMarkerBox.querySelector('#sm-edit-size-val');
    const positionEl = _editMarkerBox.querySelector('#sm-edit-position');
    const iconScaleEl = _editMarkerBox.querySelector('#sm-edit-icon-scale');
    const iconScaleVal = _editMarkerBox.querySelector('#sm-edit-icon-scale-val');
    const iconBgColorEl = _editMarkerBox.querySelector('#sm-edit-icon-bg-color');
    const iconBorderColorEl = _editMarkerBox.querySelector('#sm-edit-icon-border-color');
    const iconBorderWidthEl = _editMarkerBox.querySelector('#sm-edit-icon-border-width');
    const iconBorderWidthVal = _editMarkerBox.querySelector('#sm-edit-icon-border-width-val');
    const iconGlyphColorEl = _editMarkerBox.querySelector('#sm-edit-icon-glyph-color');
    const iconPillEl = _editMarkerBox.querySelector('#sm-edit-icon-stroke-only');
    const labelDistanceEl = _editMarkerBox.querySelector('#sm-edit-label-distance');
    const labelDistanceVal = _editMarkerBox.querySelector('#sm-edit-label-distance-val');
    const nameEl = _editMarkerBox.querySelector('#sm-edit-name');
    if (showPill) showPill.checked = (typeof m.labelBg === 'boolean') ? m.labelBg : true;
    if (pillColor) pillColor.value = m.labelFillColor || '#ffffff';
    if (textColor) textColor.value = m.labelTextColor || '#000000';
    const fz = Math.max(10, Math.min(48, parseInt(m.fontSize, 10) || 12));
    if (sizeEl) sizeEl.value = String(fz);
    if (sizeVal) sizeVal.textContent = String(fz);
    const posRow = _editMarkerBox.querySelector('.sm-edit-marker-row--label-position');
    const posHintRow = _editMarkerBox.querySelector('.sm-edit-marker-row--label-position-hint');
    const hasSplitLabel = _markerHasSplitLabel(m);
    if (posRow) posRow.style.display = hasSplitLabel ? 'none' : '';
    if (posHintRow) posHintRow.style.display = hasSplitLabel ? '' : 'none';
    if (positionEl && !hasSplitLabel) positionEl.value = (m.labelPosition === 'left' || m.labelPosition === 'right') ? m.labelPosition : 'below';
    const scale = Math.max(0.75, Math.min(3, Number(m.iconScale) || 1));
    let scalePct = Math.round(scale * 100);
    scalePct = Math.max(75, Math.min(300, scalePct));
    scalePct = 75 + Math.round((scalePct - 75) / 5) * 5;
    if (iconScaleEl) { iconScaleEl.value = String(scalePct); iconScaleEl.closest('.sm-edit-marker-row--icon-scale')?.classList.toggle('sm-edit-marker-row--hidden', m.type === 'text'); }
    if (iconScaleVal) iconScaleVal.textContent = scalePct + '%';
    const iconRowsHidden = (m.type === 'text' || m.type === 'arrow');
    if (iconBgColorEl) {
      iconBgColorEl.value = m.iconBgColor || _markerLabelDefaults.iconBgColor || '#ffffff';
      iconBgColorEl.closest('.sm-edit-marker-row--icon-box')?.classList.toggle('sm-edit-marker-row--hidden', iconRowsHidden);
    }
    if (iconBorderColorEl) {
      iconBorderColorEl.value = m.iconBorderColor || _markerLabelDefaults.iconBorderColor || '#ffffff';
      iconBorderColorEl.closest('.sm-edit-marker-row--icon-box')?.classList.toggle('sm-edit-marker-row--hidden', iconRowsHidden);
    }
    if (iconBorderWidthEl) {
      const bw = _iconBorderWidthOrDefault(parseInt(m.iconBorderWidth, 10), _markerLabelDefaults.iconBorderWidth);
      iconBorderWidthEl.value = String(bw);
      iconBorderWidthEl.closest('.sm-edit-marker-row--icon-box')?.classList.toggle('sm-edit-marker-row--hidden', iconRowsHidden);
      if (iconBorderWidthVal) iconBorderWidthVal.textContent = String(bw);
    }
    if (iconGlyphColorEl) {
      iconGlyphColorEl.value = m.iconGlyphColor || _markerLabelDefaults.iconGlyphColor || '#ffffff';
      const typeKey = ((m.type || 'location') + '').toLowerCase();
      const iconUrl = _iconMap && _iconMap[typeKey] ? String(_iconMap[typeKey]) : '';
      const usesImageIcon = !!iconUrl;
      const tintableSvg = usesImageIcon && _isSvgIconUrl(iconUrl);
      const disableGlyph = iconRowsHidden || (usesImageIcon && !tintableSvg);
      iconGlyphColorEl.disabled = disableGlyph;
      iconGlyphColorEl.setAttribute('title', disableGlyph && !iconRowsHidden
        ? 'PNG icon: glyph color is disabled. SVG and symbol markers support marker color.'
        : 'Marker icon color');
      iconGlyphColorEl.closest('.sm-edit-marker-row--glyph-color')?.classList.toggle('sm-edit-marker-row--glyph-disabled', disableGlyph && !iconRowsHidden);
      iconGlyphColorEl.closest('.sm-edit-marker-row--icon-box')?.classList.toggle('sm-edit-marker-row--hidden', iconRowsHidden);
    }
    if (iconPillEl) {
      iconPillEl.checked = (m.iconBgMode || _markerLabelDefaults.iconBgMode) !== 'stroke';
      iconPillEl.closest('.sm-edit-marker-row--icon-box')?.classList.toggle('sm-edit-marker-row--hidden', iconRowsHidden);
    }
    if (labelDistanceEl) {
      labelDistanceEl.min = '0';
      labelDistanceEl.max = String(_getMarkerLabelDragMaxPx());
      labelDistanceEl.step = String(_getMarkerLabelDragSnapStepPx());
      labelDistanceEl.value = String(_getGlobalSplitLabelDistancePx());
      if (labelDistanceVal) labelDistanceVal.textContent = String(Math.round(_getGlobalSplitLabelDistancePx())) + 'px';
      labelDistanceEl.closest('.sm-edit-marker-row--label-distance')?.classList.toggle('sm-edit-marker-row--hidden', iconRowsHidden);
    }
    if (nameEl) { nameEl.value = m.name || ''; _editMarkerBox.querySelector('.sm-edit-marker-row--name')?.classList.toggle('sm-edit-marker-row--hidden', m.type === 'text'); }
    _syncEditMarkerBoxLatLngFields(m);
    const appRef = window.app || window._appInstance;
    if (appRef && typeof appRef._refreshScenePanelRangeFill === 'function') {
      if (sizeEl) appRef._refreshScenePanelRangeFill(sizeEl);
      if (iconScaleEl) appRef._refreshScenePanelRangeFill(iconScaleEl);
      if (iconBorderWidthEl) appRef._refreshScenePanelRangeFill(iconBorderWidthEl);
      if (labelDistanceEl) appRef._refreshScenePanelRangeFill(labelDistanceEl);
    }
  }

  function openEditMarkerBox(markerOrNull) {
    _editingDraftMarker = markerOrNull || null;
    if (_editMarkerBox) _editMarkerBox.style.display = 'none';
  }

  function closeEditMarkerBox() {
    _editingDraftMarker = null;
    if (_editMarkerBox) _editMarkerBox.style.display = 'none';
  }

  function setMarkersTabActive(active) {
    _markersTabActive = !!active;
    if (!_markersTabActive && _editMarkerBox && !_editingDraftMarker) _editMarkerBox.style.display = 'none';
  }

  // ── Click-to-place marker on map ───────────────────────────────────────────
  let _mapClickHandler = null;

  function startAddMarker() {
    if (!_map || _placingMarker) return;
    _placingMarker = true;
    const container = _map.getContainer();
    container.style.cursor = 'crosshair';
    container.title = 'Click map to place marker';

    _mapClickHandler = function(e) {
      stopAddMarker();
      _showMarkerForm(e.latlng);
    };
    _map.once('click', _mapClickHandler);
  }

  function stopAddMarker() {
    _placingMarker = false;
    if (_map) {
      const container = _map.getContainer();
      container.style.cursor = '';
      container.title = '';
      if (_mapClickHandler) {
        _map.off('click', _mapClickHandler);
        _mapClickHandler = null;
      }
    }
    // Call the place-done callback (resets the "Add Marker" button in the panel)
    if (typeof StoryManager._onPlaceDone === 'function') { StoryManager._onPlaceDone(); StoryManager._onPlaceDone = null; }
    if (typeof _onDraftChangeCb === 'function') _onDraftChangeCb();
  }

  // ── Rich marker form with visual type grid ────────────────────────────────
  /** options: { preselectType: 'text', focusLabelText: true } for adding text labels with custom text */
  function _showMarkerForm(latlng, options) {
    _closeAllMarkerEditorUi();

    const opts = options || {};
    let selectedType  = opts.preselectType === 'text' ? 'text' : 'location';
    let selectedColor = (BUILT_IN[selectedType] && BUILT_IN[selectedType].bg && BUILT_IN[selectedType].bg !== 'transparent')
      ? BUILT_IN[selectedType].bg
      : (_markerLabelDefaults.labelFillColor || BUILT_IN.location.bg);
    const currentLatLng = { lat: latlng.lat, lng: latlng.lng };

    const form = document.createElement('div');
    form.id        = 'sm-marker-form';
    form.className = 'sm-marker-form sm-marker-form--rich';

    const renderGrid = () => {
      const groups = [
        { label: 'Civilian',       types: ['hospital','school','refugee','camp'] },
        { label: 'Infrastructure', types: ['airport','port','crossing','checkpoint','building','bridge','factory'] },
        { label: 'Military',       types: ['base','military','bunker','radar'] },
        { label: 'Incident',       types: ['target','explosion','fire'] },
        { label: 'Annotation',     types: ['location','text'] },
      ];
      let html = '<div class="smf-title">Add Marker</div>';
      html += '<div class="smf-latlon-row">' +
        '<input id="smf-latlon" class="smf-name-input smf-latlon-input" placeholder="Lat, Lng (e.g. 13.0827, 80.2707)" autocomplete="off">' +
        '<button type="button" id="smf-goto-latlon" class="smf-btn smf-btn--goto">Go</button>' +
        '</div>';
      html += '<input id="smf-name" class="smf-name-input" placeholder="Name (optional)" autocomplete="off">';

      // Text-specific textarea (only visible when text type selected); Shift+Enter = new line
      html += '<textarea id="smf-text-content" class="smf-name-input smf-text-content smf-textarea" placeholder="Label text (Shift+Enter for new line)" rows="3" autocomplete="off" style="display:none"></textarea>';

      html += '<div class="smf-type-scroll">';
      groups.forEach(g => {
        html += '<div class="smf-group-label">' + g.label + '</div>';
        html += '<div class="smf-type-grid">';
        g.types.forEach(t => {
          const b = BUILT_IN[t] || BUILT_IN.location;
          const sel = t === selectedType ? ' smf-type-item--sel' : '';
          const bgStyle = t === 'text' ? 'background:#fff;border:2px solid #ccc;color:#111'
            : 'background:' + b.bg + ';color:#fff';
          html += '<button class="smf-type-item' + sel + '" data-type="' + t + '" title="' + b.label + '">' +
            '<span class="smf-type-sym" style="' + bgStyle + '">' + b.sym + '</span>' +
            '<span class="smf-type-lbl">' + b.label + '</span>' +
            '</button>';
        });
        html += '</div>';
      });
      html += '</div>';

      html += '<div class="smf-color-row">' +
        '<label class="smf-color-lbl">Colour</label>' +
        '<input type="color" id="smf-color" class="smf-color-pick" value="' + selectedColor + '">' +
        '</div>';
      html += '<div class="smf-btns">' +
        '<button id="smf-cancel" class="smf-btn smf-btn--cancel">Cancel</button>' +
        '<button id="smf-ok" class="smf-btn smf-btn--ok">Add Marker</button>' +
        '</div>';
      return html;
    };

    form.innerHTML = renderGrid();
    document.body.appendChild(form);

    const syncColor = () => {
      const b = BUILT_IN[selectedType] || BUILT_IN.location;
      if (selectedType !== 'text' && selectedType !== 'arrow') {
        form.querySelector('#smf-color').value = b.bg;
        selectedColor = b.bg;
      }
      const textInput = form.querySelector('#smf-text-content');
      if (textInput) textInput.style.display = selectedType === 'text' ? 'block' : 'none';
    };
    syncColor(); // show text input when opened with preselectType 'text'

    // Position so popup is fully visible; prefer near click but move up if needed so Add Marker button is visible
    const mapRect = _map.getContainer().getBoundingClientRect();
    const pt = _map.latLngToContainerPoint(latlng);
    const formW = 280;
    const margin = 8;
    let left = mapRect.left + pt.x + 16;
    let top  = mapRect.top  + pt.y - 40;
    if (left + formW > window.innerWidth - margin)  left = window.innerWidth - formW - margin;
    if (left < margin) left = margin;
    form.style.left = left + 'px';
    form.style.top  = top + 'px';
    // After layout, ensure full popup (including Add Marker button) is on screen
    requestAnimationFrame(() => {
      const formHeight = form.offsetHeight;
      const maxTop = window.innerHeight - formHeight - margin;
      if (top > maxTop) {
        form.style.top = Math.max(margin, maxTop) + 'px';
      } else if (top < margin) {
        form.style.top = margin + 'px';
      }
    });

    form.addEventListener('click', (e) => {
      const btn = e.target.closest('.smf-type-item');
      if (!btn) return;
      selectedType = btn.dataset.type;
      form.querySelectorAll('.smf-type-item').forEach(b => b.classList.remove('smf-type-item--sel'));
      btn.classList.add('smf-type-item--sel');
      syncColor();
    });

    form.querySelector('#smf-color').addEventListener('input', (e) => { selectedColor = e.target.value; });
    form.querySelector('#smf-cancel').addEventListener('click', () => form.remove());
    form.querySelector('#smf-goto-latlon').addEventListener('click', () => {
      const raw = (form.querySelector('#smf-latlon').value || '').trim();
      const parts = raw.split(/[\s,]+/).map(s => parseFloat(s)).filter(n => !isNaN(n));
      if (parts.length >= 2) {
        const lat = parts[0], lng = parts[1];
        if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
          currentLatLng.lat = lat;
          currentLatLng.lng = lng;
          if (_map) _map.flyTo([lat, lng], _map.getZoom(), { animate: true, duration: 0.5 });
        }
      }
    });
    form.querySelector('#smf-latlon').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') form.querySelector('#smf-goto-latlon').click();
    });
    const textContentEl = form.querySelector('#smf-text-content');
    if (textContentEl) {
      textContentEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          form.querySelector('#smf-ok').click();
        }
      });
    }

    form.querySelector('#smf-ok').addEventListener('click', () => {
      const nameEl = form.querySelector('#smf-name');
      const textEl = form.querySelector('#smf-text-content');
      let name = (nameEl ? nameEl.value : '').trim();
      const textContent = textEl && textEl.style.display !== 'none' ? (textEl.value || '').trim() : '';
      if (!name) name = (textContent.split('\n')[0] || '').trim() || (BUILT_IN[selectedType] || BUILT_IN.location).label;
      const color = form.querySelector('#smf-color').value;
      form.remove();
      addDraftMarker(currentLatLng.lat, currentLatLng.lng, name, selectedType, color, selectedType === 'text' ? textContent : null);
    });

    setTimeout(() => {
      if (opts.focusLabelText && selectedType === 'text') {
        const textInp = form.querySelector('#smf-text-content');
        if (textInp) textInp.focus();
      } else {
        const n = form.querySelector('#smf-name');
        if (n) n.focus();
      }
    }, 80);
  }

  // ── New text label: same fields as edit popup (title, Text, Lat / Lng) ─
  function _showTextLabelForm(latlng) {
    _closeAllMarkerEditorUi();

    const lat0 = Number(latlng && latlng.lat);
    const lng0 = Number(latlng && latlng.lng);
    const latStr = Number.isFinite(lat0) ? String(Number(lat0.toFixed(6))) : '';
    const lngStr = Number.isFinite(lng0) ? String(Number(lng0.toFixed(6))) : '';

    const form = document.createElement('div');
    form.id = 'sm-text-label-form';
    form.className = 'sm-marker-form sm-marker-form--text-only sm-marker-form--text-latlng';
    form.innerHTML =
      '<div class="sm-edit-title sm-tl-popup-title">Marker Type: Text</div>' +
      '<label class="sm-tl-lbl" for="smtlf-text">Text</label>' +
      '<textarea id="smtlf-text" class="smf-name-input smf-textarea" placeholder="Type label text (Shift+Enter for new line)" rows="3" autocomplete="off"></textarea>' +
      '<div class="sm-tl-latlng-row">' +
        '<label class="sm-tl-coord"><span class="sm-tl-coord-lbl">Lat</span>' +
        '<input type="text" id="smtlf-lat" class="smf-name-input sm-tl-coord-input" inputmode="decimal" autocomplete="off" value="' + _esc(latStr) + '"></label>' +
        '<label class="sm-tl-coord"><span class="sm-tl-coord-lbl">Lng</span>' +
        '<input type="text" id="smtlf-lng" class="smf-name-input sm-tl-coord-input" inputmode="decimal" autocomplete="off" value="' + _esc(lngStr) + '"></label>' +
      '</div>' +
      '<div class="sm-edit-justify-wrap sm-tl-justify-wrap">' +
        '<div class="sm-tl-lbl">Text alignment</div>' +
        '<div class="sm-edit-justify-row" role="group" aria-label="Text alignment">' +
          '<button type="button" class="sm-edit-justify-btn" data-justify="left">Left</button>' +
          '<button type="button" class="sm-edit-justify-btn is-active" data-justify="center">Center</button>' +
          '<button type="button" class="sm-edit-justify-btn" data-justify="right">Right</button>' +
        '</div>' +
      '</div>' +
      '<label class="sm-tl-caps-line" for="smtlf-caps"><input type="checkbox" id="smtlf-caps"> ALL CAPS</label>' +
      '<div class="smf-hint">Shift+Enter: new line · Enter: Add</div>' +
      '<div class="smf-btns">' +
        '<button type="button" id="smtlf-cancel" class="smf-btn smf-btn--cancel">Cancel</button>' +
        '<button type="button" id="smtlf-ok" class="smf-btn smf-btn--ok">Add</button>' +
      '</div>';
    document.body.appendChild(form);

    const mapRect = _map.getContainer().getBoundingClientRect();
    const pt = _map.latLngToContainerPoint(latlng);
    const formW = 300;
    const margin = 8;
    let left = mapRect.left + pt.x + 16;
    let top = mapRect.top + pt.y - 40;
    if (left + formW > window.innerWidth - margin) left = window.innerWidth - formW - margin;
    if (left < margin) left = margin;
    form.style.left = left + 'px';
    form.style.top = top + 'px';
    requestAnimationFrame(() => {
      const formHeight = form.offsetHeight;
      const maxTop = window.innerHeight - formHeight - margin;
      if (top > maxTop) form.style.top = Math.max(margin, maxTop) + 'px';
      else if (top < margin) form.style.top = margin + 'px';
    });

    const parseCoord = (v) => {
      const t = String(v == null ? '' : v).trim().replace(/,/g, '.');
      if (!t) return NaN;
      return parseFloat(t);
    };
    const pillColor = _textLabelDefaults.labelFillColor || '#ffffff';
    const tryAdd = () => {
      const lat = parseCoord(form.querySelector('#smtlf-lat') && form.querySelector('#smtlf-lat').value);
      const lng = parseCoord(form.querySelector('#smtlf-lng') && form.querySelector('#smtlf-lng').value);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      const clat = Math.max(-85.05112878, Math.min(85.05112878, lat));
      const clng = Math.max(-180, Math.min(180, lng));
      const raw = (form.querySelector('#smtlf-text').value || '').trim();
      const textContent = raw || 'Text Label';
      const name = (raw.split('\n')[0] || '').trim() || 'Text Label';
      const capsEl = form.querySelector('#smtlf-caps');
      const labelCaps = !!(capsEl && capsEl.checked);
      const activeJ = form.querySelector('.sm-edit-justify-btn.is-active');
      const labelJustify = _normalizeTextLabelJustify(activeJ && activeJ.getAttribute('data-justify')) || 'center';
      form.remove();
      addDraftMarker(clat, clng, name, 'text', pillColor, raw ? textContent : null, { labelCaps, labelJustify });
    };
    const justifyRow = form.querySelector('.sm-edit-justify-row');
    if (justifyRow) {
      justifyRow.querySelectorAll('.sm-edit-justify-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          justifyRow.querySelectorAll('.sm-edit-justify-btn').forEach((b) => b.classList.remove('is-active'));
          btn.classList.add('is-active');
        });
      });
    }
    form.querySelector('#smtlf-cancel').addEventListener('click', () => form.remove());
    form.querySelector('#smtlf-ok').addEventListener('click', tryAdd);
    form.querySelector('#smtlf-text').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        tryAdd();
      }
    });

    setTimeout(() => {
      const inp = form.querySelector('#smtlf-text');
      if (inp) inp.focus();
    }, 50);
  }

  // ── Right-click context menu on map ───────────────────────────────────────
  let _contextHandler = null;
  function _initContextMenu() {
    if (!_map || _contextHandler) return;
    _contextHandler = function(e) {
      // Don't show when already in placing mode
      if (_placingMarker) return;
      L.DomEvent.preventDefault(e.originalEvent);
      _showContextMenu(e.latlng, e.containerPoint);
    };
    _map.on('contextmenu', _contextHandler);
  }

  function _showContextMenu(latlng, containerPt) {
    _closeAllMarkerEditorUi();

    const menu = document.createElement('div');
    menu.id        = 'sm-ctx-menu';
    menu.className = 'sm-ctx-menu';
    menu.innerHTML =
      '<div class="sm-ctx-item" id="sm-ctx-add-marker">+ Add Marker Here</div>' +
      '<div class="sm-ctx-item sm-ctx-item--text" id="sm-ctx-add-text">+ Add Text Label</div>' +
      '<div class="sm-ctx-sep"></div>' +
      '<div class="sm-ctx-item sm-ctx-item--dim" id="sm-ctx-coords">📍 ' +
        latlng.lat.toFixed(4) + ', ' + latlng.lng.toFixed(4) + '</div>';

    const mapRect = _map.getContainer().getBoundingClientRect();
    const menuW = 270, menuH = 88;
    let left = mapRect.left + containerPt.x;
    let top  = mapRect.top  + containerPt.y;
    if (left + menuW > window.innerWidth)  left -= menuW;
    if (top  + menuH > window.innerHeight) top  -= menuH;
    menu.style.left = left + 'px';
    menu.style.top  = top  + 'px';
    document.body.appendChild(menu);

    menu.querySelector('#sm-ctx-add-marker').addEventListener('click', () => {
      menu.remove();
      _showMarkerForm(latlng);
    });
    menu.querySelector('#sm-ctx-add-text').addEventListener('click', () => {
      menu.remove();
      _showTextLabelForm(latlng);
    });
    menu.querySelector('#sm-ctx-coords').addEventListener('click', () => {
      try { navigator.clipboard.writeText(latlng.lat.toFixed(5) + ',' + latlng.lng.toFixed(5)); } catch (_) {}
      menu.remove();
    });

    setTimeout(() => {
      document.addEventListener('mousedown', function closeCtx(e) {
        if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('mousedown', closeCtx); }
      });
    }, 50);
  }

  // ── Draft marker management ────────────────────────────────────────────────
  function addDraftMarker(lat, lng, name, type, color, textContent, opts) {
    const id = 'dm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    const markerType = type || 'location';
    const isText = markerType === 'text';
    const styleDefaults = isText ? _textLabelDefaults : _markerLabelDefaults;
    let storyIdForDraft = _activeId;
    try {
      const ctx = window.__touchStorySceneEdit;
      const sc = ctx && ctx.sceneId != null ? String(ctx.sceneId).trim() : '';
      const st = ctx && ctx.storyId != null ? String(ctx.storyId).trim() : '';
      const activeStory = String(window.__touchActiveBroadcastId || window.__touchActiveStoryId || '').trim();
      const cur = storyIdForDraft != null ? String(storyIdForDraft).trim() : '';
      // If the map "active" id is the story/broadcast id, tag drafts with the scene UUID from Scene
      // Maker so save (tid = scene id) does not drop them.
      if (sc && activeStory && st === activeStory && (!cur || cur === activeStory)) {
        storyIdForDraft = sc;
      } else if (storyIdForDraft == null || String(storyIdForDraft).trim() === '') {
        if (sc) storyIdForDraft = sc;
      }
    } catch (_) {}
    const m = {
      id,
      name,
      type: markerType,
      color: color || null,
      lat,
      lng,
      text: isText ? (textContent || name || '') : undefined,
      fontSize: styleDefaults.labelFontSize,
      labelBg: styleDefaults.labelBg !== false,
      labelFillColor:  styleDefaults.labelFillColor,
      labelTextColor:  styleDefaults.labelTextColor,
      labelSquarer:    styleDefaults.labelSquarer,
      labelPosition:   styleDefaults.labelPosition || 'below',
      iconScale:       _markerLabelDefaults.iconScale != null ? _markerLabelDefaults.iconScale : 1,
      iconBgColor:     _markerLabelDefaults.iconBgColor || (color || null),
      iconBgMode:      _markerLabelDefaults.iconBgMode === 'stroke' ? 'stroke' : 'fill',
      iconBorderColor: _markerLabelDefaults.iconBorderColor || '#ffffff',
      iconBorderWidth: Number.isFinite(Number(_markerLabelDefaults.iconBorderWidth)) ? Math.max(0, Math.min(6, Number(_markerLabelDefaults.iconBorderWidth))) : 2,
      iconGlyphColor:  _markerLabelDefaults.iconGlyphColor || '#ffffff',
      storyId: storyIdForDraft,
      labelCaps: !!(opts && opts.labelCaps)
    };
    if (isText) {
      m.labelJustify = _normalizeTextLabelJustify(opts && opts.labelJustify) || 'center';
    }
    const useSplit = !isText && markerType !== 'arrow';
    const map = (window.mapCore && window.mapCore.getMap) ? window.mapCore.getMap() : _map;
    if (useSplit && _draftLayer && map) {
      const iconIcon = _makeIconOnly(m);
      const labelIcon = _makeLabelOnly(m);
      const iconMarker = L.marker([lat, lng], { icon: iconIcon, draggable: true });
      iconMarker.addTo(_draftLayer);
      const labelLatLng = _splitLabelLatLngFromIcon(map, [lat, lng], m);
      const labelMarker = L.marker(labelLatLng, { icon: labelIcon, draggable: true });
      if (m.name) labelMarker.addTo(_draftLayer);
      iconMarker.bindPopup(_buildDraftPopupHtml(m), { className: 'sm-draft-popup', closeButton: true });
      iconMarker.on('drag', syncAppliedStoryMarkersFillGeometryVisibility);
      iconMarker.on('dragend', function() {
        const pos = iconMarker.getLatLng();
        m.lat = pos.lat;
        m.lng = pos.lng;
        syncAppliedStoryMarkersFillGeometryVisibility();
        _syncEditMarkerBoxLatLngFields(m);
        if (typeof _onDraftChangeCb === 'function') _onDraftChangeCb();
      });
      labelMarker.on('dragstart', function() { labelMarker._smDraggingSplitLabel = true; });
      labelMarker.on('drag', function() {
        _constrainSplitLabelDragPosition(labelMarker, iconMarker, map, m);
        syncAppliedStoryMarkersFillGeometryVisibility();
      });
      labelMarker.on('dragend', function() {
        labelMarker._smDraggingSplitLabel = false;
        _constrainSplitLabelDragPosition(labelMarker, iconMarker, map, m);
        _commitSplitLabelOffsetFromDrag(labelMarker, iconMarker, map, m);
        syncAppliedStoryMarkersFillGeometryVisibility();
        if (typeof _onDraftChangeCb === 'function') _onDraftChangeCb();
      });
      m._leaflet = iconMarker;
      m._labelLeaflet = labelMarker;
    } else {
      const icon = _makeIcon(m, true);
      const lm = L.marker([lat, lng], { icon: icon, draggable: true });
      lm.addTo(_draftLayer);
      lm.bindPopup(_buildDraftPopupHtml(m), { className: 'sm-draft-popup', closeButton: true });
      lm.on('dragend', function() {
        const pos = lm.getLatLng();
        m.lat = pos.lat;
        m.lng = pos.lng;
        _syncEditMarkerBoxLatLngFields(m);
        if (typeof _onDraftChangeCb === 'function') _onDraftChangeCb();
      });
      m._leaflet = lm;
    }
    _bindDraftPopupHandlers(m);
    _draftMarkers.push(m);
    if (typeof _onDraftChangeCb === 'function') _onDraftChangeCb();
    const openEditor = opts && opts.openEditor === true;
    const primary = m._leaflet;
    if (openEditor && primary) setTimeout(() => { try { primary.openPopup(); } catch (_) {} }, 40);
    return m;
  }

  function updateDraftMarker(id, updates) {
    const m = _draftMarkers.find(mk => mk.id === id);
    if (!m) return;
    if (updates.fontSize !== undefined) {
      const fz = Math.max(10, Math.min(48, parseInt(updates.fontSize, 10) || 12));
      m.fontSize = fz;
    }
    if (updates.lat !== undefined) m.lat = Number(updates.lat);
    if (updates.lng !== undefined) m.lng = Number(updates.lng);
    if (updates.name !== undefined) {
      m.name = String(updates.name);
      if (((m.type || '') + '').toLowerCase() === 'text' && updates.text === undefined) {
        m.text = m.name;
      }
      if (m._labelLeaflet && _draftLayer) {
        if (m.name) {
          m._labelLeaflet.setIcon(_makeLabelOnly(m));
          if (!_draftLayer.hasLayer(m._labelLeaflet)) m._labelLeaflet.addTo(_draftLayer);
          _updateDraftMarkerLabels();
        } else {
          if (_draftLayer.hasLayer(m._labelLeaflet)) _draftLayer.removeLayer(m._labelLeaflet);
        }
      }
    }
    if (updates.text !== undefined) {
      m.text = String(updates.text);
      if (((m.type || '') + '').toLowerCase() === 'text') {
        const raw = String(updates.text);
        const first = (raw.split('\n')[0] || '').trim();
        m.name = raw.trim() === '' ? '' : (first || 'Text Label');
      }
    }
    if (updates.color !== undefined) m.color = updates.color;
    if (updates.labelFillColor !== undefined) m.labelFillColor = updates.labelFillColor;
    if (updates.labelTextColor !== undefined) m.labelTextColor = updates.labelTextColor;
    if (updates.labelSquarer !== undefined) m.labelSquarer = !!updates.labelSquarer;
    if (updates.labelBg !== undefined) m.labelBg = !!updates.labelBg;
    if (updates.labelCaps !== undefined) m.labelCaps = !!updates.labelCaps;
    if (updates.labelJustify !== undefined && ((m.type || '') + '').toLowerCase() === 'text') {
      const lj = _normalizeTextLabelJustify(updates.labelJustify);
      m.labelJustify = lj || 'center';
    }
    if (updates.labelPosition !== undefined && !m._labelLeaflet) {
      m.labelPosition = (updates.labelPosition === 'left' || updates.labelPosition === 'right') ? updates.labelPosition : 'below';
    }
    if (updates.labelOffsetDx !== undefined) m.labelOffsetDx = Number(updates.labelOffsetDx);
    if (updates.labelOffsetDy !== undefined) m.labelOffsetDy = Number(updates.labelOffsetDy);
    if (updates.labelOffsetDx !== undefined || updates.labelOffsetDy !== undefined) {
      _normalizeSplitMarkerLabelOffsetsInPlace(m);
    }
    if (updates.iconScale !== undefined) m.iconScale = Math.max(0.75, Math.min(3, Number(updates.iconScale) || 1));
    if (updates.iconBgColor !== undefined) m.iconBgColor = updates.iconBgColor;
    if (updates.iconBgMode !== undefined) m.iconBgMode = (updates.iconBgMode === 'stroke') ? 'stroke' : 'fill';
    if (updates.iconBorderColor !== undefined) m.iconBorderColor = updates.iconBorderColor;
    if (updates.iconBorderWidth !== undefined) m.iconBorderWidth = _iconBorderWidthOrDefault(updates.iconBorderWidth, m.iconBorderWidth);
    if (updates.iconGlyphColor !== undefined) m.iconGlyphColor = updates.iconGlyphColor;
    if (updates.labelBold !== undefined) m.labelBold = !!updates.labelBold;
    if (updates.labelItalic !== undefined) m.labelItalic = !!updates.labelItalic;
    if (updates.labelPillPadding !== undefined) m.labelPillPadding = String(updates.labelPillPadding).trim() || undefined;
    if (m._labelLeaflet) {
      m._leaflet.setIcon(_makeIconOnly(m));
      m._labelLeaflet.setIcon(_makeLabelOnly(m));
      if (m.lat !== undefined && m.lng !== undefined) m._leaflet.setLatLng([m.lat, m.lng]);
      _updateDraftMarkerLabels();
    } else if (m._leaflet) {
      m._leaflet.setIcon(_makeIcon(m, true));
      if (m.lat !== undefined && m.lng !== undefined) m._leaflet.setLatLng([m.lat, m.lng]);
    }
    if (typeof _onDraftChangeCb === 'function') _onDraftChangeCb();
  }

  function removeDraftMarker(id) {
    const idx = _draftMarkers.findIndex(m => m.id === id);
    if (idx === -1) return;
    const m = _draftMarkers[idx];
    if (m._labelLeaflet) { try { _draftLayer.removeLayer(m._labelLeaflet); } catch (_) {} }
    if (m._leaflet) { try { _draftLayer.removeLayer(m._leaflet); } catch (_) {} }
    _draftMarkers.splice(idx, 1);
    if (typeof _onDraftChangeCb === 'function') _onDraftChangeCb();
  }

  function clearDraft() {
    if (_draftLayer) _draftLayer.clearLayers();
    _draftMarkers = [];
    if (typeof _onDraftChangeCb === 'function') _onDraftChangeCb();
  }

  function clearAllMarkers() {
    if (_map) _map.closePopup();
    _clearStoryMarkersOnly();
    if (_draftLayer) _draftLayer.clearLayers();
    _draftMarkers = [];
    // Keep _activeId — user is still on the same preset; Save must keep overwriting it.
    _refreshDraftLayerVisibility();
    if (typeof _onDraftChangeCb === 'function') _onDraftChangeCb();
  }

  function getDraftMarkers() { return _draftMarkers; }

  function getAllMarkerLatLngs() {
    const out = [];
    const seen = new Set();
    const pushLatLng = (lat, lng) => {
      const la = Number(lat);
      const ln = Number(lng);
      if (!Number.isFinite(la) || !Number.isFinite(ln)) return;
      const key = la.toFixed(6) + '|' + ln.toFixed(6);
      if (seen.has(key)) return;
      seen.add(key);
      out.push([la, ln]);
    };
    _storyMarkerLayers.forEach((layer) => {
      if (!layer || typeof layer.getLatLng !== 'function') return;
      try {
        const ll = layer.getLatLng();
        if (ll) pushLatLng(ll.lat, ll.lng);
      } catch (_) {}
    });
    _draftMarkers.forEach((m) => {
      if (!m) return;
      if (m.lat != null && m.lng != null) {
        pushLatLng(m.lat, m.lng);
        return;
      }
      if (m._leaflet && typeof m._leaflet.getLatLng === 'function') {
        try {
          const ll = m._leaflet.getLatLng();
          if (ll) pushLatLng(ll.lat, ll.lng);
        } catch (_) {}
      }
    });
    return out;
  }

  function getPlacedMarkersList() {
    const out = [];
    const seen = new Set();
    _storyMarkerLayers.forEach((layer) => {
      if (!layer || !layer._storyMarkerData) return;
      const d = layer._storyMarkerData || {};
      const id = (d.id != null) ? String(d.id) : '';
      if (!id || seen.has('applied|' + id)) return;
      seen.add('applied|' + id);
      let lat = Number(d.lat);
      let lng = Number(d.lng);
      if ((!Number.isFinite(lat) || !Number.isFinite(lng)) && typeof layer.getLatLng === 'function') {
        try {
          const ll = layer.getLatLng();
          lat = ll && Number(ll.lat);
          lng = ll && Number(ll.lng);
        } catch (_) {}
      }
      out.push({
        ref: 'applied|' + id,
        id,
        name: d.name || d.type || 'Marker',
        type: d.type || 'marker',
        source: 'applied',
        lat: Number.isFinite(lat) ? lat : null,
        lng: Number.isFinite(lng) ? lng : null
      });
    });
    (_draftMarkers || []).forEach((m) => {
      if (!m || m.id == null) return;
      const id = String(m.id);
      if (seen.has('draft|' + id)) return;
      seen.add('draft|' + id);
      out.push({
        ref: 'draft|' + id,
        id,
        name: m.name || m.type || 'Marker',
        type: m.type || 'marker',
        source: 'draft',
        lat: Number.isFinite(Number(m.lat)) ? Number(m.lat) : null,
        lng: Number.isFinite(Number(m.lng)) ? Number(m.lng) : null
      });
    });
    return out;
  }

  function removePlacedMarker(ref) {
    const key = String(ref || '');
    if (!key) return false;
    if (key.indexOf('draft|') === 0) {
      removeDraftMarker(key.slice(6));
      return true;
    }
    if (key.indexOf('applied|') === 0) {
      const id = key.slice(8);
      const layer = _storyMarkerLayers.find((l) => l && l._storyMarkerData && String(l._storyMarkerData.id) === id);
      if (!layer) return false;
      _removeStoryMarkerLayer(layer);
      if (typeof _onDraftChangeCb === 'function') _onDraftChangeCb();
      return true;
    }
    return false;
  }

  function _refreshDraftLayerVisibility() {
    if (!_draftLayer) return;
    _draftMarkers.forEach(m => {
      if (!m._leaflet) return;
      const belongs = m.storyId === _activeId;
      const onLayer = _draftLayer.hasLayer(m._leaflet);
      if (belongs && !onLayer) {
        m._leaflet.addTo(_draftLayer);
        if (m.name && m._labelLeaflet && !_draftLayer.hasLayer(m._labelLeaflet)) m._labelLeaflet.addTo(_draftLayer);
      }
      if (!belongs && onLayer) {
        if (m._labelLeaflet && _draftLayer.hasLayer(m._labelLeaflet)) _draftLayer.removeLayer(m._labelLeaflet);
        _draftLayer.removeLayer(m._leaflet);
      }
    });
  }

  // ── Save current map state as a preset ────────────────────────────────────
  /** Serialize a draft or applied marker for preset save. All marker-specific style fields are persisted so they round-trip correctly. */
  function _serializeMarkerForSave(m) {
    const lat = typeof m.lat === 'number' ? m.lat : (m._leaflet && m._leaflet.getLatLng && m._leaflet.getLatLng().lat);
    const lng = typeof m.lng === 'number' ? m.lng : (m._leaflet && m._leaflet.getLatLng && m._leaflet.getLatLng().lng);
    const fontSize = Number.isFinite(parseInt(m.fontSize, 10)) ? parseInt(m.fontSize, 10) : undefined;
    const markerType = m.type || 'location';
    const isText = markerType === 'text';
    const useSplitOffsets = !isText && markerType !== 'arrow';
    const labelPosition = isText && (m.labelPosition === 'left' || m.labelPosition === 'right' || m.labelPosition === 'below')
      ? m.labelPosition
      : 'below';
    const iconScale = typeof m.iconScale === 'number' ? Math.max(0.75, Math.min(3, m.iconScale)) : 1;
    const round1 = (n) => Math.round(Number(n) * 10) / 10;
    let mid = m.id;
    if (mid == null || String(mid).trim() === '') {
      mid = 'sm_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
      m.id = mid;
    }
    const out = {
      id:            mid,
      name:          m.name != null ? String(m.name) : '',
      lat:           Number.isFinite(lat) ? parseFloat(Number(lat).toFixed(5)) : 0,
      lng:           Number.isFinite(lng) ? parseFloat(Number(lng).toFixed(5)) : 0,
      type:          markerType,
      color:         m.color || null,
      text:          m.text || '',
      fontSize,
      labelBold:     !!m.labelBold,
      labelItalic:   !!m.labelItalic,
      labelPillPadding: m.labelPillPadding ? String(m.labelPillPadding).trim() : undefined,
      labelBg:       (typeof m.labelBg === 'boolean') ? m.labelBg : true,
      labelCaps:     !!m.labelCaps,
      labelFillColor: m.labelFillColor || undefined,
      labelTextColor: m.labelTextColor || undefined,
      labelSquarer:   !!m.labelSquarer,
      labelPosition:  isText && labelPosition !== 'below' ? labelPosition : undefined,
      iconScale:     iconScale === 1 ? undefined : iconScale,
      iconBgColor: m.iconBgColor || undefined,
      iconBgMode: m.iconBgMode === 'stroke' ? 'stroke' : undefined,
      iconBorderColor: m.iconBorderColor || undefined,
      iconBorderWidth: Number.isFinite(Number(m.iconBorderWidth)) ? Math.max(0, Math.min(6, Number(m.iconBorderWidth))) : undefined,
      iconGlyphColor: m.iconGlyphColor || undefined,
      description:   m.description || ''
    };
    const sideDirFromPos = (pos) => (pos === 'left' || pos === 'right') ? pos : 'bottom';
    const justifyFromDir = (dir) => (dir === 'left') ? 'right' : (dir === 'right' ? 'left' : 'center');
    if (useSplitOffsets) {
      _normalizeSplitMarkerLabelOffsetsInPlace(m);
      if (Number.isFinite(m.labelOffsetDx) && m.labelOffsetDx !== 0) out.labelOffsetDx = round1(m.labelOffsetDx);
      if (Number.isFinite(m.labelOffsetDy) && m.labelOffsetDy !== 0) out.labelOffsetDy = round1(m.labelOffsetDy);
      const scaleForDir = Math.max(0.75, Math.min(3, Number(m.iconScale) || 1));
      const boxPxForDir = Math.round(28 * scaleForDir);
      const dirKey = _splitLabelDirectionKeyFromStoredOffset(m.labelOffsetDx, m.labelOffsetDy, boxPxForDir, m);
      const dirWord = dirKey === 'w' ? 'left' : (dirKey === 'e' ? 'right' : 'bottom');
      out.labelDirection = dirWord;
      out.labelJustify = justifyFromDir(dirWord);
    } else if (isText) {
      const dirWord = sideDirFromPos(labelPosition);
      out.labelDirection = dirWord;
      const lj = _normalizeTextLabelJustify(m.labelJustify);
      out.labelJustify = lj || justifyFromDir(dirWord);
    }
    return out;
  }

  function _getGraphicsStyleDefaultsForSave() {
    const def = getMarkerLabelDefaults();
    return {
      opacityPct: Math.max(0, Math.min(100, Number(def.graphicsOpacityPct) || 100)),
      targets: {
        markers:      !(def.graphicsOpacityTargets && def.graphicsOpacityTargets.markers === false),
        markerLabels: !(def.graphicsOpacityTargets && def.graphicsOpacityTargets.markerLabels === false),
        textLabels:   !(def.graphicsOpacityTargets && def.graphicsOpacityTargets.textLabels === false),
        country:      !(def.graphicsOpacityTargets && def.graphicsOpacityTargets.country === false),
        city:         !(def.graphicsOpacityTargets && def.graphicsOpacityTargets.city === false),
        capital:      !(def.graphicsOpacityTargets && def.graphicsOpacityTargets.capital === false),
        custom:       !(def.graphicsOpacityTargets && def.graphicsOpacityTargets.custom === false)
      }
    };
  }

  function _captureLabels() {
    const mc = window.mapCore;
    if (!mc) return null;
    const app = window._appInstance;
    return {
      showCountry:    !!mc._showCountryLabels,
      showCapitals:   !!mc._showCapitals,
      showCities:     !!mc._showOtherCities,
      regions:        mc._visibleCountryRegions ? [...mc._visibleCountryRegions] : null,
      countryPicks:   app && app._getCountryPicks ? [...app._getCountryPicks()] : [],
      cityPicks:      app && app._getCityPicks    ? [...app._getCityPicks()]    : []
    };
  }

  /** Standalone preset (no active story): honor explicit `showLiveToolbarMarkers`; otherwise default on. */
  function _coerceShowLiveToolbarMarkersFromScenePayload(story) {
    if (!story || typeof story !== 'object') return true;
    if (typeof story.showLiveToolbarMarkers === 'boolean') return story.showLiveToolbarMarkers;
    return true;
  }

  /** Story-level flag applies only when this scene is the one selected in Story Manager (not e.g. a P-slot preset while a story id lingers in memory). */
  function _useStoryLevelLiveToolbarFlagForScene(sceneId) {
    const ctx = window.__touchStorySceneEdit;
    const sid = String(window.__touchActiveBroadcastId || window.__touchActiveStoryId || '').trim();
    if (!ctx || !sid) return false;
    if (String(ctx.storyId || '').trim() !== sid) return false;
    const sc = String(ctx.sceneId || '').trim();
    const id = String(sceneId || '').trim();
    return !!sc && !!id && sc === id;
  }

  function _effectiveLiveToolbarVisible(appliedStory) {
    const sceneId = appliedStory && appliedStory.id != null ? String(appliedStory.id).trim() : '';
    if (_useStoryLevelLiveToolbarFlagForScene(sceneId)) {
      // Prefer explicit per-scene flag (saved with scene JSON since buildStoryPayload includes it).
      if (typeof appliedStory.showLiveToolbarMarkers === 'boolean') {
        return appliedStory.showLiveToolbarMarkers;
      }
      // Legacy scenes: only `liveToolbarMarkers` was saved; bundle-level hide made restore skip entirely.
      const rows = Array.isArray(appliedStory.liveToolbarMarkers) ? appliedStory.liveToolbarMarkers : [];
      if (rows.length > 0) return true;
      return window.__touchStoryShowLiveToolbarMarkers !== false;
    }
    return _coerceShowLiveToolbarMarkersFromScenePayload(appliedStory);
  }

  function showLiveToolbarMarkersEffective() {
    return !!_showLiveToolbarMarkersEffective;
  }

  /**
   * Scene Maker checkbox: show/hide live toolbar markers. When hiding after they were shown, snapshot map → cache
   * so Save keeps positions in JSON without drawing them. Does not run when no active preset/scene id.
   */
  function setShowLiveToolbarMarkersFromUi(on) {
    if (!_activeId || String(_activeId).trim() === '') return;
    const want = !!on;
    let cur = _storyCache.get(_activeId);
    if (!want && _showLiveToolbarMarkersEffective) {
      const snap = _captureLiveToolbarMarkersSnapshot();
      if (!cur || typeof cur !== 'object') {
        cur = { id: String(_activeId) };
        _storyCache.set(String(_activeId), cur);
      }
      if (snap.length > 0) {
        cur.liveToolbarMarkers = snap.slice();
      }
    }
    if (_useStoryLevelLiveToolbarFlagForScene(_activeId)) {
      window.__touchStoryShowLiveToolbarMarkers = want;
      _showLiveToolbarMarkersEffective = want;
      void (async () => {
        try {
          if (window.storyBundleManager && typeof window.storyBundleManager.persistActiveStoryShowLiveToolbarMarkers === 'function') {
            await window.storyBundleManager.persistActiveStoryShowLiveToolbarMarkers(want);
          }
        } catch (_) {}
      })();
    } else if (cur && typeof cur === 'object') {
      cur.showLiveToolbarMarkers = want;
      _showLiveToolbarMarkersEffective = want;
    } else {
      _showLiveToolbarMarkersEffective = want;
    }
    if (want) {
      _clearLiveToolbarMarkersFromMap();
      const st = Object.assign({}, cur || {}, { showLiveToolbarMarkers: true });
      Promise.resolve(_restoreLiveToolbarMarkersFromStory(st, 0, _applyRunId)).catch(() => {});
    } else {
      _clearLiveToolbarMarkersFromMap();
    }
    _syncLiveToolbarMarkersSceneCheckbox();
    const app = window.app || window._appInstance;
    if (app && typeof app._updateSceneEditToolbarLock === 'function') app._updateSceneEditToolbarLock();
    if (app && typeof app._markSceneDirty === 'function' && typeof app._isSceneEditModeActive === 'function'
      && app._isSceneEditModeActive()) {
      app._markSceneDirty(true);
    }
  }

  function _syncLiveToolbarMarkersSceneCheckbox() {
    const cb = document.getElementById('scene-show-live-toolbar-markers-cb');
    if (!cb) return;
    const hasScene = !!(_activeId && String(_activeId).trim());
    cb.disabled = !hasScene;
    if (!hasScene) {
      cb.checked = false;
      return;
    }
    // Reflect effective visibility (per-scene JSON + legacy rows), not only the story bundle cache.
    cb.checked = !!_showLiveToolbarMarkersEffective;
  }

  /** Toolbar “live” markers (pin / radar / flag / …) — distinct from Scene Maker `story.markers`. */
  const _LIVE_TOOLBAR_KIND_FALLBACK = new Set([
    'pin', 'radar_green', 'radar_red', 'explosion', 'flag', 'flag_iran', 'flag_usa', 'soldier'
  ]);

  function _isPersistedLiveToolbarKind(kind) {
    const k = String(kind || '').trim();
    if (!k) return false;
    const app = window.app || window._appInstance;
    const ms = app && typeof app.getMarkerSystem === 'function' ? app.getMarkerSystem() : null;
    if (ms && typeof ms.hasMarkerType === 'function' && ms.hasMarkerType(k)) return true;
    return _LIVE_TOOLBAR_KIND_FALLBACK.has(k);
  }

  function _captureLiveToolbarMarkersSnapshot() {
    const mc = window.mapCore || (window.app && window.app.mapCore);
    if (!mc || typeof mc.getAllDrawings !== 'function') return [];
    const out = [];
    const seen = new Set();
    mc.getAllDrawings().forEach((d) => {
      if (!d || !d._touchLiveMarkerKind || typeof d.getLatLng !== 'function') return;
      const k = String(d._touchLiveMarkerKind || '').trim();
      if (!_isPersistedLiveToolbarKind(k)) return;
      let ll;
      try {
        ll = d.getLatLng();
      } catch (_) {
        return;
      }
      if (!ll || !Number.isFinite(ll.lat) || !Number.isFinite(ll.lng)) return;
      const lat = Math.round(ll.lat * 1e5) / 1e5;
      const lng = Math.round(ll.lng * 1e5) / 1e5;
      const key = k + '\t' + lat + '\t' + lng;
      if (seen.has(key)) return;
      seen.add(key);
      const row = { kind: k, lat, lng };
      try {
        const norm =
          window.MarkerSystem && typeof window.MarkerSystem._normalizeIconColor === 'function'
            ? window.MarkerSystem._normalizeIconColor(d._touchLiveMarkerIconColor)
            : null;
        if (norm) row.iconColor = norm;
      } catch (_) {}
      out.push(row);
    });
    return out;
  }

  function _captureLiveToolbarMarkersForSave() {
    return _captureLiveToolbarMarkersSnapshot();
  }

  /**
   * Scene panel basemap row reflects user intent while Mapbox GL style is still loading
   * (`deferCurrentBase` keeps `countryHighlight._currentBase` stale until `style.load`).
   */
  function _scenePanelActiveBasemapKey() {
    try {
      const btn = document.querySelector('#scene-basemap-row .scene-base-btn--active');
      const b = btn && btn.getAttribute('data-base');
      if (b === 'satellite' || b === 'dark' || b === 'light' || b === 'basemap') return b;
    } catch (_) {}
    return null;
  }

  function _basemapUiKeyForStoryPayload(ch) {
    const fromScene = _scenePanelActiveBasemapKey();
    if (fromScene) return fromScene;
    const raw = ch && (typeof ch._currentBase === 'function' ? ch._currentBase() : ch._currentBase);
    const toUi = { mb_basemap: 'basemap', mb_satellite: 'satellite', mb_dark: 'dark', mb_light: 'light' };
    return toUi[raw] || 'basemap';
  }

  function _basemapStoryFieldFromUiKey(uiKey) {
    return uiKey === 'basemap' ? 'custom' : uiKey;
  }

  function _normalizeLiveToolbarRowsForSave(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
      .map((x) => {
        if (!x || typeof x !== 'object') return null;
        const kind = String(x.kind || '').trim();
        const lat = Number(x.lat);
        const lng = Number(x.lng);
        if (!kind || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        let iconColor = null;
        try {
          if (window.MarkerSystem && typeof window.MarkerSystem._normalizeIconColor === 'function') {
            iconColor = window.MarkerSystem._normalizeIconColor(x.iconColor);
          }
        } catch (_) {}
        const row = { kind, lat, lng };
        if (iconColor) row.iconColor = iconColor;
        return row;
      })
      .filter(Boolean);
  }

  /** When toolbar markers are hidden in UI, the map may be cleared but prior JSON still has rows — or the user may have added markers while the checkbox state lags. Prefer a non-empty live map snapshot over stale cache. */
  function _liveToolbarRowsForSavePreferringMap(fromMapNorm, priorNorm) {
    const fromM = Array.isArray(fromMapNorm) ? fromMapNorm : [];
    const prior = Array.isArray(priorNorm) ? priorNorm : [];
    if (fromM.length > 0) return fromM;
    return prior;
  }

  /** Re-read scene payload from bundle/DB so Save can keep liveToolbarMarkers when story-level hide left cache empty. */
  async function _fetchSceneLiveToolbarMarkersFromBundle(sceneId) {
    const sid = String(window.__touchActiveBroadcastId || window.__touchActiveStoryId || '').trim();
    const scid = String(sceneId || '').trim();
    if (!sid || !scid) return [];
    try {
      if (window.__touchStoriesUseDatabase && window.touchBroadcastApi && typeof window.touchBroadcastApi.getScene === 'function') {
        const gr = await window.touchBroadcastApi.getScene(sid, scid);
        const p = gr && gr.ok && gr.data && gr.data.payload && gr.data.payload.liveToolbarMarkers;
        return _normalizeLiveToolbarRowsForSave(p);
      }
      const r = await _storyApiFetch(
        '/api/story-bundles/' + encodeURIComponent(sid) + '/scenes/' + encodeURIComponent(scid),
        { cache: 'no-store' }
      );
      if (!r.ok) return [];
      const j = await r.json().catch(() => null);
      const p = j && j.payload && j.payload.liveToolbarMarkers;
      return _normalizeLiveToolbarRowsForSave(p);
    } catch (_) {
      return [];
    }
  }

  function _clearLiveToolbarMarkersFromMap() {
    const mc = window.mapCore || (window.app && window.app.mapCore);
    if (!mc || !mc.map || typeof mc.getAllDrawings !== 'function') return;
    const map = mc.map;
    const drawings = mc.getAllDrawings().slice();
    for (let i = drawings.length - 1; i >= 0; i--) {
      const d = drawings[i];
      if (!d || !d._touchLiveMarkerKind) continue;
      try {
        if (map.hasLayer(d)) map.removeLayer(d);
      } catch (_) {}
      const ix = mc.allDrawings.indexOf(d);
      if (ix >= 0) mc.allDrawings.splice(ix, 1);
    }
  }

  /** Same easing as preset story markers (smootherstep); stops if apply is superseded. */
  function _fadeLeafletMarkerIconOpacity(layer, targetOpacity, durationMs, applyRunId) {
    return new Promise((resolve) => {
      const el = layer && (layer._icon || (typeof layer.getElement === 'function' && layer.getElement()));
      if (!el || !el.style) {
        resolve();
        return;
      }
      if (durationMs <= 0) {
        el.style.opacity = String(targetOpacity);
        resolve();
        return;
      }
      const start = parseFloat(el.style.opacity);
      if (Number.isNaN(start)) el.style.opacity = '1';
      const startVal = Number.isNaN(start) ? 1 : start;
      const startTime = performance.now();
      const tick = (now) => {
        if (applyRunId != null && applyRunId !== _applyRunId) {
          resolve();
          return;
        }
        const t = Math.min(1, (now - startTime) / durationMs);
        const eased = t * t * t * (t * (t * 6 - 15) + 10);
        const op = startVal + (targetOpacity - startVal) * eased;
        el.style.opacity = String(op);
        if (t < 1) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
  }

  async function _restoreLiveToolbarMarkersFromStory(story, fadeInMs, applyRunId) {
    if (!_effectiveLiveToolbarVisible(story)) return;
    if (!story || typeof story !== 'object' || story.append) return;
    const rows = Array.isArray(story.liveToolbarMarkers) ? story.liveToolbarMarkers : [];
    const app = window.app || window._appInstance;
    const ms = app && typeof app.getMarkerSystem === 'function' ? app.getMarkerSystem() : null;
    if (!ms || typeof ms.placeMarker !== 'function') return;
    const placeFn =
      typeof ms.placeLiveToolbarMarker === 'function' ? ms.placeLiveToolbarMarker.bind(ms) : ms.placeMarker.bind(ms);
    const placed = [];
    const placeAll = () => {
      rows.forEach((row) => {
        const kind = row && row.kind != null ? String(row.kind).trim() : '';
        if (!_isPersistedLiveToolbarKind(kind)) return;
        const lat = Number(row.lat);
        const lng = Number(row.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
        try {
          const restoreOpts = { fromSceneToolbarRestore: true };
          if (row && Object.prototype.hasOwnProperty.call(row, 'iconColor')) {
            restoreOpts.iconColor = row.iconColor;
          }
          const m = placeFn(kind, L.latLng(lat, lng), restoreOpts);
          if (m) placed.push(m);
        } catch (_) {}
      });
    };
    if (app && typeof app._withSceneDirtyMuted === 'function') {
      app._withSceneDirtyMuted(placeAll, 0);
    } else {
      placeAll();
    }
    const dur = Math.max(0, parseInt(fadeInMs, 10) || 0);
    if (dur <= 0 || placed.length === 0) return;
    placed.forEach((m) => {
      const el = m._icon || (typeof m.getElement === 'function' && m.getElement());
      if (el && el.style) {
        el.style.transition = 'none';
        el.style.opacity = '0';
      }
    });
    await Promise.all(placed.map((m) => _fadeLeafletMarkerIconOpacity(m, 1, dur, applyRunId)));
  }

  /**
   * Build scene payload JSON from the current map state.
   * Does not write to the server. Caller should enforce canWrite if needed.
   */
  async function buildStoryPayload(name, existingId) {
    _lastSaveError = null;
    const map = _map || (window.mapCore && window.mapCore.getMap && window.mapCore.getMap());
    const ch = _ch || window.countryHighlight;
    if (!map || !ch) {
      _lastSaveError = 'Map or country highlight is not ready. Reload the page and try again.';
      console.error('[StoryManager] buildStoryPayload: missing map or countryHighlight', { hasMap: !!map, hasCh: !!ch });
      return null;
    }

    let resolvedName = (name != null && String(name).trim()) ? String(name).trim() : '';
    if (!resolvedName && existingId) {
      const cached = _storyCache.get(existingId);
      if (cached && String(cached.name || '').trim()) resolvedName = String(cached.name).trim();
    }
    if (!resolvedName && existingId && Array.isArray(_list)) {
      const meta = _list.find(m => m.id === existingId);
      if (meta && String(meta.name || '').trim()) resolvedName = String(meta.name).trim();
    }
    if (!resolvedName && existingId) {
      try {
        const r = await _storyApiFetch('/api/stories/' + encodeURIComponent(existingId));
        if (r.ok) {
          const full = await r.json();
          if (full && String(full.name || '').trim()) resolvedName = String(full.name).trim();
        }
      } catch (_) { /* ignore */ }
    }
    if (!resolvedName && existingId) resolvedName = String(existingId);
    if (!resolvedName) resolvedName = 'Untitled';

    // Use existing id (overwrite) only when non-empty; `''` is falsy and used to wrongly create a NEW preset.
    const hasExistingId = existingId != null && String(existingId).trim() !== '';
    const id = hasExistingId
      ? String(existingId).trim()
      : (resolvedName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48)
         + '_' + Date.now().toString(36));

    const sourceStoryId = hasExistingId ? id : (_activeId || id);
    const priorSnapshot = _storyCache.get(id);
    const showLiveCb = document.getElementById('scene-show-live-toolbar-markers-cb');
    const activeStorySid = String(window.__touchActiveBroadcastId || window.__touchActiveStoryId || '').trim();
    const prior = priorSnapshot || {};
    let showLiveToolbarMarkers;
    if (_useStoryLevelLiveToolbarFlagForScene(id)) {
      showLiveToolbarMarkers = window.__touchStoryShowLiveToolbarMarkers !== false;
    } else if (showLiveCb && !showLiveCb.disabled) {
      showLiveToolbarMarkers = !!showLiveCb.checked;
    } else if (typeof prior.showLiveToolbarMarkers === 'boolean') {
      showLiveToolbarMarkers = prior.showLiveToolbarMarkers;
    } else if (activeStorySid) {
      // New scene ids often do not match __touchStorySceneEdit.sceneId yet, so the story-level branch above
      // does not run; still inherit bundle/story preference (default on) instead of false from an empty cache.
      showLiveToolbarMarkers = window.__touchStoryShowLiveToolbarMarkers !== false;
    } else {
      showLiveToolbarMarkers = _coerceShowLiveToolbarMarkersFromScenePayload(prior);
    }
    const fromMapNorm = _normalizeLiveToolbarRowsForSave(_captureLiveToolbarMarkersSnapshot());
    const priorNorm = _normalizeLiveToolbarRowsForSave(priorSnapshot && priorSnapshot.liveToolbarMarkers);
    let liveToolbarRowsForSave;
    if (_useStoryLevelLiveToolbarFlagForScene(id)) {
      if (showLiveToolbarMarkers) {
        liveToolbarRowsForSave = fromMapNorm;
      } else {
        // Story-level hide clears the map but we still need new placements from this session when the map has markers.
        liveToolbarRowsForSave = _liveToolbarRowsForSavePreferringMap(fromMapNorm, priorNorm);
        if (liveToolbarRowsForSave.length === 0 && hasExistingId) {
          const fromDisk = await _fetchSceneLiveToolbarMarkersFromBundle(id);
          if (fromDisk.length > 0) {
            liveToolbarRowsForSave = fromDisk;
            const curSync = _storyCache.get(id);
            if (curSync && typeof curSync === 'object') {
              curSync.liveToolbarMarkers = fromDisk.map((r) => ({ ...r }));
            }
          }
        }
      }
    } else if (showLiveToolbarMarkers) {
      liveToolbarRowsForSave = fromMapNorm;
    } else {
      liveToolbarRowsForSave = _liveToolbarRowsForSavePreferringMap(fromMapNorm, priorNorm);
    }
    const center = map.getCenter();
    const mc = window.mapCore || (window.app && window.app.mapCore);
    const glMap = mc && typeof mc.getMapboxGlMap === 'function' ? mc.getMapboxGlMap() : null;
    let viewExtra = (glMap && typeof glMap.getPitch === 'function' && typeof glMap.getBearing === 'function')
      ? {
        pitch: Math.round(glMap.getPitch() * 100) / 100,
        bearing: Math.round(glMap.getBearing() * 100) / 100
      }
      : {};

    let terrainForSave = (mc && typeof mc.getSceneTerrainSnapshotForSave === 'function')
      ? mc.getSceneTerrainSnapshotForSave()
      : { enabled: false, exaggeration: 1 };

    // OFFLINE/rehearse uses graphics camera mode: Mapbox pitch is flattened and DEM may be stripped,
    // so a naive snapshot would wipe on-air 3D. Preserve pitch/bearing/terrain from the last cached
    // copy of this scene when overwriting. Opt out: localStorage touch_save_map_3d_in_graphics === 'true'.
    let forceLive3dInGraphics = false;
    try {
      forceLive3dInGraphics = localStorage.getItem('touch_save_map_3d_in_graphics') === 'true';
    } catch (_) {}
    const inGraphics = !forceLive3dInGraphics && mc && typeof mc.getMapCameraMode === 'function'
      && mc.getMapCameraMode() === 'graphics';
    const priorFor3d = (inGraphics && hasExistingId) ? (_storyCache.get(id) || null) : null;
    if (priorFor3d && priorFor3d.view && typeof priorFor3d.view === 'object') {
      const pv = priorFor3d.view;
      if (Object.prototype.hasOwnProperty.call(pv, 'pitch') && Number.isFinite(Number(pv.pitch))) {
        viewExtra.pitch = Math.round(Number(pv.pitch) * 100) / 100;
      }
      if (Object.prototype.hasOwnProperty.call(pv, 'bearing') && Number.isFinite(Number(pv.bearing))) {
        viewExtra.bearing = Math.round(Number(pv.bearing) * 100) / 100;
      }
    }
    if (priorFor3d && priorFor3d.terrain && typeof priorFor3d.terrain === 'object') {
      const pt = priorFor3d.terrain;
      const ex = Number(pt.exaggeration);
      terrainForSave = {
        enabled: !!pt.enabled,
        exaggeration: Number.isFinite(ex) ? Math.round(ex * 1000) / 1000 : 1
      };
      if (pt.keepTerrainInGraphicsMode !== undefined) {
        terrainForSave.keepTerrainInGraphicsMode = !!pt.keepTerrainInGraphicsMode;
      }
    }
    const grayAmountEl = document.getElementById('news-grayscale-amount');
    const grayAmount = grayAmountEl ? parseInt(grayAmountEl.value, 10) : 82;
    const waterColorEl = document.getElementById('news-water-color');
    const waterOpacityEl = document.getElementById('news-water-opacity');
    const landColorEl = document.getElementById('news-land-color');
    const landOpacityEl = document.getElementById('news-land-opacity');
    const waterOpacityPct = waterOpacityEl ? parseInt(waterOpacityEl.value, 10) : 0;
    const landOpacityPct = landOpacityEl ? parseInt(landOpacityEl.value, 10) : 0;
    const uiBase = _basemapUiKeyForStoryPayload(ch);
    const fixedBasemap = _basemapStoryFieldFromUiKey(uiBase);
    let story;
    try {
      const round1FillLabel = (n) => Math.round(Number(n) * 10) / 10;
      story = {
      id,
      name: resolvedName,
      description: '',
      order: 90,
      // "custom" = Scene panel CUSTOM (mapboxStyleUrl); still loads via switchBasemap('basemap').
      basemap: fixedBasemap,
      newsStyle: !!(mc && mc._newsStyleActive),
      newsStyleAmount: Number.isFinite(grayAmount) ? Math.max(0, Math.min(100, grayAmount)) : 82,
      newsWaterColor: (waterColorEl && waterColorEl.value) || '#0a1628',
      newsWaterOpacity: Number.isFinite(waterOpacityPct) ? Math.max(0, Math.min(100, waterOpacityPct)) / 100 : 0,
      newsLandColor: (landColorEl && landColorEl.value) || '#000000',
      newsLandOpacity: Number.isFinite(landOpacityPct) ? Math.max(0, Math.min(100, landOpacityPct)) / 100 : 0,
      view: {
        lat:     parseFloat(center.lat.toFixed(4)),
        lng:     parseFloat(center.lng.toFixed(4)),
        zoom:    map.getZoom(),
        animate: true,
        ...viewExtra
      },
      fills: Object.entries(ch._highlighted || {}).map(([iso2, h]) => {
        const row = {
          iso: iso2,
          name: (h && h.name) || iso2,
          color: (h && h.color) || '#E53935',
          opacity: (h && typeof h.opacity === 'number') ? h.opacity : undefined,
          showLabel: h ? (h.showLabel !== false) : true
        };
        const hLa = h && Number(h.labelAnchorLat);
        const hLn = h && Number(h.labelAnchorLng);
        if (Number.isFinite(hLa) && Number.isFinite(hLn)) {
          row.labelAnchorLat = parseFloat(hLa.toFixed(5));
          row.labelAnchorLng = parseFloat(hLn.toFixed(5));
        } else {
          const edx = h && Number(h.labelOffsetDx);
          const edy = h && Number(h.labelOffsetDy);
          const dx = Number.isFinite(edx) ? edx : 0;
          const dy = Number.isFinite(edy) ? edy : 0;
          if (dx !== 0 || dy !== 0) {
            row.labelOffsetDx = round1FillLabel(dx);
            row.labelOffsetDy = round1FillLabel(dy);
          }
        }
        return row;
      }),
      fillWithFlag: !!(typeof ch.getFillCountryWithFlag === 'function' ? ch.getFillCountryWithFlag() : ch._fillCountryWithFlag),
      cityFills: ((ch && ch._cityHighlights) || []).map((c) => {
        const row = {
          id: c.id,
          name: c.name,
          lat: c.lat != null ? parseFloat(Number(c.lat).toFixed(5)) : c.lat,
          lng: c.lng != null ? parseFloat(Number(c.lng).toFixed(5)) : c.lng,
          color: c.color || '#E53935',
          opacity: typeof c.opacity === 'number' ? c.opacity : undefined,
          showLabel: c.showLabel !== false,
          showDot: c.showDot !== false,
          isCapital: !!c.isCapital,
          rank: typeof c.rank === 'number' && !Number.isNaN(c.rank) ? c.rank : 10
        };
        const cLa = c && Number(c.labelAnchorLat);
        const cLn = c && Number(c.labelAnchorLng);
        if (Number.isFinite(cLa) && Number.isFinite(cLn)) {
          row.labelAnchorLat = parseFloat(cLa.toFixed(5));
          row.labelAnchorLng = parseFloat(cLn.toFixed(5));
        } else {
          const cdx = Number(c.labelOffsetDx);
          const cdy = Number(c.labelOffsetDy);
          if (Number.isFinite(cdx) && cdx !== 0) row.labelOffsetDx = round1FillLabel(cdx);
          if (Number.isFinite(cdy) && cdy !== 0) row.labelOffsetDy = round1FillLabel(cdy);
        }
        return row;
      }),
      labels: _captureLabels(),
      markerStyle: (() => {
        const ms = getMarkerLabelDefaults();
        // Persist graphics styling in story.graphicsStyle (not markerStyle).
        try {
          delete ms.graphicsOpacityPct;
          delete ms.graphicsOpacityTargets;
        } catch (_) {}
        return ms;
      })(),
      graphicsStyle: _getGraphicsStyleDefaultsForSave(),
      labelStyle: getTextLabelDefaults(),
      markers: (() => {
        // Draft markers store storyId: _activeId when placed. If no preset was active, storyId stays
        // null while sourceStoryId for a *new* save is the generated id — strict === would drop every
        // draft and save markers: [] even though markerStyle (defaults) still serializes.
        const tid = String(sourceStoryId || '');
        const tidTrim = tid.trim();
        const activeStr = String(_activeId || '');
        const ctxScid = String((window.__touchStorySceneEdit && window.__touchStorySceneEdit.sceneId) || '').trim();
        const activeStoryTrim = String(window.__touchActiveBroadcastId || window.__touchActiveStoryId || '').trim();
        const fromLayer = _getStoryMarkerLayers();
        const layerMarkers = fromLayer
          .filter(l => l._storyMarkerData)
          .map(l => _serializeMarkerForSave(l._storyMarkerData));
        const draftList = _draftMarkers.filter(m => {
          const sid = (m.storyId != null && m.storyId !== '') ? String(m.storyId) : '';
          if (sid && sid === tid) return true;
          // Older sessions: drafts were tagged with the broadcast/story id instead of the scene UUID.
          if (
            tidTrim &&
            ctxScid &&
            tidTrim === ctxScid &&
            sid &&
            activeStoryTrim &&
            sid === activeStoryTrim
          ) {
            return true;
          }
          // Scene Maker: include drafts for the scene being saved even if storyId was not set yet.
          if (tidTrim && ctxScid && tidTrim === ctxScid && (!sid || sid === ctxScid)) return true;
          // Orphan drafts (no scene when placed): attach to the preset file being written now.
          if (!sid && !hasExistingId) return true;
          // Overwrite active preset: include orphans / stale-null (same session edge cases).
          if (!sid && hasExistingId && tid === activeStr && activeStr) return true;
          return false;
        });
        const draftMarkers = draftList.map(m => _serializeMarkerForSave(m));
        const seen = new Set(layerMarkers.map(x => x && x.id).filter(Boolean));
        const merged = layerMarkers.slice();
        draftMarkers.forEach(dm => {
          if (dm && dm.id && seen.has(dm.id)) return;
          if (dm && dm.id) seen.add(dm.id);
          merged.push(dm);
        });
        return merged;
      })(),
      showLiveToolbarMarkers: !!showLiveToolbarMarkers,
      liveToolbarMarkers: liveToolbarRowsForSave,
      terrain: terrainForSave
    };
    } catch (buildErr) {
      _lastSaveError = 'Could not build preset data: ' + (buildErr && buildErr.message ? buildErr.message : String(buildErr));
      console.error('[StoryManager] buildStoryPayload failed:', buildErr);
      return null;
    }

    return story;
  }

  /**
   * Minimal scene JSON for a brand-new story Home (no map snapshot, no fills/markers).
   * Matches buildStoryPayload shape so applyStory loads cleanly.
   * When the map is available, basemap / news / view match the current map (same as buildStoryPayload);
   * otherwise falls back to TOUCH_CONFIG + startup view (legacy).
   */
  function buildFreshEmptyStoryPayload(name) {
    const resolvedName = (name != null && String(name).trim()) ? String(name).trim() : 'Home';
    const id =
      resolvedName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) +
      '_' + Date.now().toString(36);
    const cfg = (window.TOUCH_CONFIG || {}).map || {};
    const cfgBase = (cfg.defaultBasemap || 'basemap').toLowerCase();
    let uiBase = cfgBase;
    if (uiBase === 'custom') uiBase = 'basemap';
    let fixedBasemap = uiBase === 'basemap' ? 'custom' : uiBase;
    let newsStyle = !!cfg.newsStyle;
    let grayAmount = Number.isFinite(cfg.defaultGreyscaleAmount)
      ? Math.max(0, Math.min(100, cfg.defaultGreyscaleAmount))
      : 82;
    let newsWaterColor = cfg.newsStyleWaterColor || '#0a1628';
    let newsWaterOpacity = typeof cfg.newsStyleWaterOpacity === 'number' ? cfg.newsStyleWaterOpacity : 0;
    let newsLandColor = cfg.newsStyleLandColor || '#000000';
    let newsLandOpacity = typeof cfg.newsStyleLandOpacity === 'number' ? cfg.newsStyleLandOpacity : 0;
    let view = (function () {
      const v =
        typeof window.TOUCH_getStartupMapView === 'function'
          ? window.TOUCH_getStartupMapView()
          : { lat: 25.3, lng: 51.02, zoom: 9.25 };
      return {
        lat: v.lat,
        lng: v.lng,
        zoom: v.zoom,
        animate: true
      };
    })();

    const map = _map || (window.mapCore && window.mapCore.getMap && window.mapCore.getMap());
    const ch = _ch || window.countryHighlight;
    const mc = window.mapCore || (window.app && window.app.mapCore);
    if (map && ch) {
      const uiFromMap = _basemapUiKeyForStoryPayload(ch);
      fixedBasemap = _basemapStoryFieldFromUiKey(uiFromMap);
      const grayAmountEl = document.getElementById('news-grayscale-amount');
      if (grayAmountEl) {
        const g = parseInt(grayAmountEl.value, 10);
        if (Number.isFinite(g)) grayAmount = Math.max(0, Math.min(100, g));
      }
      const waterColorEl = document.getElementById('news-water-color');
      const waterOpacityEl = document.getElementById('news-water-opacity');
      const landColorEl = document.getElementById('news-land-color');
      const landOpacityEl = document.getElementById('news-land-opacity');
      if (waterColorEl && waterColorEl.value) newsWaterColor = waterColorEl.value;
      if (landColorEl && landColorEl.value) newsLandColor = landColorEl.value;
      const waterOpacityPct = waterOpacityEl ? parseInt(waterOpacityEl.value, 10) : 0;
      const landOpacityPct = landOpacityEl ? parseInt(landOpacityEl.value, 10) : 0;
      if (Number.isFinite(waterOpacityPct)) {
        newsWaterOpacity = Math.max(0, Math.min(100, waterOpacityPct)) / 100;
      }
      if (Number.isFinite(landOpacityPct)) {
        newsLandOpacity = Math.max(0, Math.min(100, landOpacityPct)) / 100;
      }
      newsStyle = !!(mc && mc._newsStyleActive);
      const center = map.getCenter();
      const glMap = mc && typeof mc.getMapboxGlMap === 'function' ? mc.getMapboxGlMap() : null;
      const viewExtra =
        glMap && typeof glMap.getPitch === 'function' && typeof glMap.getBearing === 'function'
          ? {
            pitch: Math.round(glMap.getPitch() * 100) / 100,
            bearing: Math.round(glMap.getBearing() * 100) / 100
          }
          : {};
      view = {
        lat: parseFloat(center.lat.toFixed(4)),
        lng: parseFloat(center.lng.toFixed(4)),
        zoom: map.getZoom(),
        animate: true,
        ...viewExtra
      };
    }

    return {
      id,
      name: resolvedName,
      description: '',
      order: 90,
      basemap: fixedBasemap,
      newsStyle,
      newsStyleAmount: grayAmount,
      newsWaterColor,
      newsWaterOpacity,
      newsLandColor,
      newsLandOpacity,
      view,
      fills: [],
      fillWithFlag: false,
      cityFills: [],
      labels: [],
      markerStyle: getMarkerLabelDefaults(),
      labelStyle: getTextLabelDefaults(),
      markers: [],
      showLiveToolbarMarkers: true,
      liveToolbarMarkers: []
      // Omit `terrain` so Mapbox DEM follows TOUCH_CONFIG.map.mapboxTerrain (see map-core _syncMapboxTerrainFromConfig).
    };
  }

  async function captureState(name, existingId) {
    _lastSaveError = null;
    if (window.storyBundleManager && typeof window.storyBundleManager.saveCurrentEditedSceneFromMap === 'function') {
      const sr = await window.storyBundleManager.saveCurrentEditedSceneFromMap();
      if (sr && sr.ok) {
        const ctx = window.__touchStorySceneEdit || {};
        return { id: String(ctx.sceneId || ''), name: String(ctx.sceneName || name || '') };
      }
      if (sr && sr.skipped) {
        _lastSaveError =
          'Could not resolve which story scene to save. Open Scene Maker once so story and scene are selected, or use Save map in Scene Manager.';
        return null;
      }
      if (sr && sr.error) {
        _lastSaveError = sr.error;
        return null;
      }
    }
    if (!_assertCanWriteOrToast()) return null;
    _lastSaveError = 'Preset file saves are disabled. Open a scene from Story Manager and save it as a scene.';
    return null;
  }

  function getLastSaveError() {
    return _lastSaveError;
  }

  /** Keep applyStory cache aligned with disk after scene save (avoids stale fills when switching scenes). */
  function setStoryCacheEntry(id, storyObj) {
    const k = id != null ? String(id).trim() : '';
    if (!k || !storyObj || typeof storyObj !== 'object') return;
    const row = { ...storyObj };
    row.id = row.id != null ? String(row.id).trim() : k;
    _storyCache.set(k, row);
  }

  function invalidateStoryCache(id) {
    const k = id != null ? String(id).trim() : '';
    if (k) _storyCache.delete(k);
  }

  // ── Delete a story ─────────────────────────────────────────────────────────
  async function deleteStory(id) {
    if (!_assertCanWriteOrToast()) return;
    try {
      const resp = await _storyApiFetch('/api/stories/' + encodeURIComponent(id), { method: 'DELETE' });
      if (!resp.ok && resp.status !== 404) throw new Error('HTTP ' + resp.status);
      _storyCache.delete(id);
    } catch (e) {
      console.error('[StoryManager] Delete failed:', e.message);
    }
    await loadList();
    await loadSlots();
    try {
      await loadHomeDefault();
    } catch (_) {}
    if (_activeId === id) {
      _activeId = null;
      _clearStoryMarkersOnly();
    }
    if (typeof _onChangeCallback === 'function') _onChangeCallback('deleted', { id });
  }

  async function deleteAllStories() {
    if (!_assertCanWriteOrToast()) return 0;
    const resp = await _storyApiFetch('/api/stories/all', { method: 'DELETE' });
    if (!resp.ok) {
      const msg = await resp.text().catch(() => '');
      throw new Error('Server returned ' + resp.status + (msg ? ': ' + msg : ''));
    }
    _storyCache.clear();
    _list = [];
    _activeId = null;
    _clearStoryMarkersOnly();
    await loadSlots();
    await loadHomeDefault();
    await loadList();
    if (typeof _onChangeCallback === 'function') _onChangeCallback('deletedAll', {});
    return _list.length;
  }

  /**
   * Legacy file mode: copy preset from presetsfromstories → presets (promote UI removed; new saves use assets/presets only).
   * Optional `extra`: { force: 'overwriteId'|'overwriteTarget'|'copyAs', targetId?, newName?, newId? }
   * Returns { ok: true, id } or { ok: false, code?, error?, existingId?, status? }.
   */
  async function promotePresetFromStory(id, extra) {
    if (!_assertCanWriteOrToast()) return { ok: false, error: 'Cannot write presets' };
    try {
      const body = Object.assign({ id }, extra && typeof extra === 'object' ? extra : {});
      const resp = await _storyApiFetch('/api/stories/promote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        _maybeShowAuthRequiredToast(resp.status, data);
        return {
          ok: false,
          status: resp.status,
          code: data.code,
          error: data.error || ('HTTP ' + resp.status),
          existingId: data.existingId
        };
      }
      _storyCache.delete(id);
      const outId = data.id || id;
      if (outId && outId !== id) _storyCache.delete(outId);
      await loadList();
      return { ok: true, id: outId, presetStorage: data.presetStorage };
    } catch (e) {
      console.error('[StoryManager] promote preset:', e.message);
      return { ok: false, error: e.message };
    }
  }

  // ── Layer transition: overlay only for DOM/flow; kept invisible to avoid map darken on preset switch ──
  function _showLayerTransitionOverlay() {
    if (!_map) return () => {};
    const container = _map.getContainer();
    if (!container || container.querySelector('.sm-layer-transition-overlay')) return () => {};
    const overlay = document.createElement('div');
    overlay.className = 'sm-layer-transition-overlay';
    overlay.style.opacity = '0';
    overlay.style.pointerEvents = 'none';
    container.appendChild(overlay);
    // Do not add --in so overlay stays invisible (no "map darkens then comes back")
    return function done() {
      overlay.classList.remove('sm-layer-transition-overlay--in');
      overlay.classList.add('sm-layer-transition-overlay--out');
      const removeOverlay = () => {
        try { overlay.remove(); } catch (_) {}
      };
      overlay.addEventListener('transitionend', removeOverlay, { once: true });
      setTimeout(removeOverlay, 320);
    };
  }

  function _cancelPendingApplyWork() {
    if (_twoStageFlyOverlapTimer != null) {
      try { clearTimeout(_twoStageFlyOverlapTimer); } catch (_) {}
      _twoStageFlyOverlapTimer = null;
    }
    if (_map && _pendingRevealMoveendHandler) {
      try { _map.off('moveend', _pendingRevealMoveendHandler); } catch (_) {}
    }
    _pendingRevealMoveendHandler = null;
    if (_pendingRevealTimer) {
      clearTimeout(_pendingRevealTimer);
      _pendingRevealTimer = null;
    }
    if (typeof _pendingTransitionDone === 'function') {
      try { _pendingTransitionDone(); } catch (_) {}
    }
    _pendingTransitionDone = null;
    try {
      const mapEl = document.getElementById('map');
      if (mapEl) mapEl.classList.remove('map-flying');
    } catch (_) {}
    if (window.countryHighlight && typeof window.countryHighlight.cancelPendingVectorFillSync === 'function') {
      window.countryHighlight.cancelPendingVectorFillSync();
    }
  }

  /**
   * Preset `fills[].iso` may be ISO2 ("SA") or ISO3 ("SAU", "ARE"). Story code used to take
   * slice(0,2) only — wrong for many ISO3 codes (e.g. ARE → AR instead of AE). Use the same
   * map as country-highlight so older presets still match highlights and reconcile correctly.
   */
  function normalizeFillIsoForStory(iso) {
    const s = (iso != null && iso !== '') ? String(iso).toUpperCase().trim() : '';
    if (!s) return '';
    if (s.length === 2 && /^[A-Z]{2}$/.test(s)) return s;
    if (s.length >= 3 && /^[A-Z]{3}$/.test(s.slice(0, 3))) {
      const iso3 = s.slice(0, 3);
      const ch = window.countryHighlight;
      if (ch && typeof ch.getIso2FromIso3 === 'function') {
        const iso2 = ch.getIso2FromIso3(iso3);
        if (iso2 && /^[A-Z]{2}$/.test(iso2)) return iso2;
      }
      return s.slice(0, 2);
    }
    return s.length >= 2 ? s.slice(0, 2) : '';
  }

  /** View-independent fingerprint of country fills (for skipping label crossfade on camera-only preset changes). */
  function _fillsContentFingerprint(fills) {
    if (!Array.isArray(fills) || fills.length === 0) return '\0fills';
    const rows = fills.map((f) => {
      if (!f) return null;
      const iso2 = normalizeFillIsoForStory(f.iso);
      if (!iso2 || iso2.length !== 2) return null;
      const fa = f.labelAnchorLat != null ? Number(f.labelAnchorLat) : NaN;
      const fo = f.labelAnchorLng != null ? Number(f.labelAnchorLng) : NaN;
      return {
        iso: iso2,
        name: String(f.name != null ? f.name : '').trim(),
        color: String(f.color || '').trim().toLowerCase(),
        opacity: typeof f.opacity === 'number' ? f.opacity : null,
        showLabel: f.showLabel !== false,
        alat: Number.isFinite(fa) ? fa.toFixed(5) : '',
        alng: Number.isFinite(fo) ? fo.toFixed(5) : '',
        dx: f.labelOffsetDx != null ? Number(f.labelOffsetDx) || 0 : 0,
        dy: f.labelOffsetDy != null ? Number(f.labelOffsetDy) || 0 : 0,
      };
    }).filter(Boolean).sort((a, b) => a.iso.localeCompare(b.iso));
    return JSON.stringify(rows);
  }

  function _cityFillsContentFingerprint(cityFills) {
    if (!Array.isArray(cityFills) || cityFills.length === 0) return '\0cities';
    const row = (f) => {
      const fa = f.labelAnchorLat != null ? Number(f.labelAnchorLat) : NaN;
      const fo = f.labelAnchorLng != null ? Number(f.labelAnchorLng) : NaN;
      return {
        id: String(f.id || '').trim(),
        name: String(f.name || '').trim(),
        lat: f.lat != null && Number.isFinite(Number(f.lat)) ? Number(f.lat).toFixed(6) : '',
        lng: f.lng != null && Number.isFinite(Number(f.lng)) ? Number(f.lng).toFixed(6) : '',
        color: String(f.color || '').trim().toLowerCase(),
        opacity: typeof f.opacity === 'number' ? f.opacity : null,
        isCapital: !!f.isCapital,
        rank: typeof f.rank === 'number' && !Number.isNaN(f.rank) ? f.rank : 10,
        showLabel: f.showLabel !== false,
        showDot: f.showDot !== false,
        alat: Number.isFinite(fa) ? fa.toFixed(5) : '',
        alng: Number.isFinite(fo) ? fo.toFixed(5) : '',
        dx: f.labelOffsetDx != null ? Number(f.labelOffsetDx) || 0 : 0,
        dy: f.labelOffsetDy != null ? Number(f.labelOffsetDy) || 0 : 0,
      };
    };
    const arr = cityFills.map(row).sort((a, b) => {
      const ka = a.id || (a.name + '\t' + a.lat + '\t' + a.lng);
      const kb = b.id || (b.name + '\t' + b.lat + '\t' + b.lng);
      return ka.localeCompare(kb);
    });
    return JSON.stringify(arr);
  }

  function _liveToolbarMarkersFingerprint(arr) {
    if (!Array.isArray(arr) || arr.length === 0) return '';
    const rows = arr
      .map((x) => ({
        kind: String((x && x.kind) || ''),
        lat: x && x.lat,
        lng: x && x.lng,
        iconColor: x && x.iconColor != null ? String(x.iconColor) : ''
      }))
      .filter((x) => x.kind && Number.isFinite(Number(x.lat)) && Number.isFinite(Number(x.lng)))
      .sort((a, b) => {
        const ka = a.kind + '\t' + a.lat + '\t' + a.lng + '\t' + (a.iconColor || '');
        const kb = b.kind + '\t' + b.lat + '\t' + b.lng + '\t' + (b.iconColor || '');
        return ka.localeCompare(kb);
      });
    return JSON.stringify(rows);
  }

  function _presetMapContentFingerprint(story) {
    if (!story || typeof story !== 'object') return '\0story';
    const l = _labelsTransitionFingerprint(story.labels);
    const f = _fillsContentFingerprint(story.fills);
    const c = _cityFillsContentFingerprint(story.cityFills);
    const fwf = story.fillWithFlag ? '1' : '0';
    const liveShow = _effectiveLiveToolbarVisible(story) ? '1' : '0';
    const tbm = _effectiveLiveToolbarVisible(story) ? _liveToolbarMarkersFingerprint(story.liveToolbarMarkers) : '';
    const sceneIdFp = story && story.id != null ? String(story.id).trim() : '';
    const storyFlag = _useStoryLevelLiveToolbarFlagForScene(sceneIdFp)
      ? (window.__touchStoryShowLiveToolbarMarkers === true ? '1' : (window.__touchStoryShowLiveToolbarMarkers === false ? '0' : 'u'))
      : 'n';
    return l + '\u001e' + f + '\u001e' + c + '\u001e' + fwf + '\u001e' + liveShow + '\u001e' + storyFlag + '\u001e' + tbm;
  }

  function _clampPresetFlyDurationSec(s) {
    const x = Number(s);
    if (!Number.isFinite(x)) return 2;
    return Math.min(6, Math.max(0.5, x));
  }

  /**
   * Legacy: was Basemap “Scene transition speed” (25–250%). Kept for API compatibility; always 1 —
   * fly length and fades are set directly (fly duration slider + fade ms + fade-in lead).
   */
  function getPresetSceneTransitionSpeedMult() {
    return 1;
  }

  /** × on (zoom×zc + dist×dc) from BASEMAP slider when variable fly, or config presetFlyVariableSpeedMultiplier. */
  function getPresetFlyVariableSpeedMultiplier() {
    try {
      const v = parseFloat(localStorage.getItem('touch_preset_fly_variable_mult'));
      if (Number.isFinite(v)) return Math.min(2.5, Math.max(0.25, v));
    } catch (_) {}
    const m = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
    const c = m && typeof m.presetFlyVariableSpeedMultiplier === 'number' ? m.presetFlyVariableSpeedMultiplier : null;
    if (c != null && Number.isFinite(c) && c > 0) return Math.min(2.5, Math.max(0.25, c));
    return 1;
  }

  /** Variable preset fly seconds: clamp(min,max, (zoom×zc + dist×dc) × speedMultiplier). */
  function getPresetFlyVariableDurationSec(zoomDelta, dist) {
    const m = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
    const minS = (m && typeof m.presetFlyVariableMinSec === 'number') ? m.presetFlyVariableMinSec : 0.25;
    const maxS = (m && typeof m.presetFlyVariableMaxSec === 'number') ? m.presetFlyVariableMaxSec : 6;
    const zc = (m && typeof m.presetFlyVariableZoomCoeff === 'number') ? m.presetFlyVariableZoomCoeff : 0.25;
    const dc = (m && typeof m.presetFlyVariableDistCoeff === 'number') ? m.presetFlyVariableDistCoeff : 0.05;
    const lo = Math.min(minS, maxS);
    const hi = Math.max(minS, maxS);
    const raw = (zoomDelta * zc + dist * dc) * getPresetFlyVariableSpeedMultiplier();
    return Math.min(hi, Math.max(lo, raw));
  }

  /**
   * Preset apply: single Leaflet flyTo duration in seconds (Basemap → Fly duration slider, 0.5–6 s).
   * Ignores zoom/distance so scene switches feel consistent.
   */
  function getPresetFlyDurationSeconds(_zoomDelta, _dist) {
    try {
      const v = parseFloat(localStorage.getItem('touch_preset_fly_duration_sec'));
      if (Number.isFinite(v)) return _clampPresetFlyDurationSec(v);
    } catch (_) {}
    const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
    const a = cfg && typeof cfg.presetFlyDurationSeconds === 'number' ? cfg.presetFlyDurationSeconds : null;
    const b = cfg && typeof cfg.presetFlyFixedDurationSeconds === 'number' ? cfg.presetFlyFixedDurationSeconds : null;
    const sec = Number.isFinite(Number(a)) && Number(a) > 0 ? Number(a) : (Number.isFinite(Number(b)) && Number(b) > 0 ? Number(b) : 2);
    return _clampPresetFlyDurationSec(sec);
  }

  /** Two-stage fly uses the same user duration as single-stage (no variable stretch). */
  function isPresetFlyDurationFixed() {
    return true;
  }

  /**
   * Leaflet flyTo easeLinearity. Two-stage preset fly uses `single` for both legs so out and in share the same easing.
   * @returns {{ legA: number, legB: number, single: number }} legA/legB kept for pinned config / future use; single = one-shot flyTo.
   */
  function getPresetFlyEaseLinearities() {
    const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
    const pin = cfg && cfg.presetFlyEaseLinearity;
    if (typeof pin === 'number' && Number.isFinite(pin)) {
      const v = Math.min(1, Math.max(0.05, pin));
      return { legA: v, legB: v, single: v };
    }
    try {
      const fx = String(localStorage.getItem('touch_transition_effect') || '').toLowerCase();
      if (fx === 'snappy') {
        return { legA: 0.19, legB: 0.30, single: 0.26 };
      }
      if (fx === 'cinematic') {
        return { legA: 0.12, legB: 0.22, single: 0.20 };
      }
      if (fx === 'balanced') {
        return { legA: 0.16, legB: 0.27, single: 0.22 };
      }
    } catch (_) {}
    return { legA: 0.16, legB: 0.27, single: 0.22 };
  }

  function _clampPresetFadeMs(n, fallback) {
    const x = Math.round(Number(n));
    if (!Number.isFinite(x)) return fallback;
    return Math.min(5000, Math.max(200, x));
  }

  /** Preset transition: fade-out duration (fills, markers, labels, fill pills). */
  function getPresetTransitionFadeOutMs() {
    try {
      const v = parseInt(localStorage.getItem('touch_preset_fade_out_ms'), 10);
      if (Number.isFinite(v)) return _clampPresetFadeMs(v, 350);
    } catch (_) {}
    const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
    const c = cfg && typeof cfg.presetTransitionFadeOutMs === 'number' ? cfg.presetTransitionFadeOutMs : null;
    if (c != null) return _clampPresetFadeMs(c, 350);
    return 350;
  }

  /** Preset transition: fade-in (fills, story markers, basemap/fill label names). */
  function getPresetTransitionFadeInMs() {
    try {
      const v = parseInt(localStorage.getItem('touch_preset_fade_in_ms'), 10);
      if (Number.isFinite(v)) return _clampPresetFadeMs(v, 400);
    } catch (_) {}
    const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
    const c = cfg && typeof cfg.presetTransitionFadeInMs === 'number' ? cfg.presetTransitionFadeInMs : null;
    if (c != null) return _clampPresetFadeMs(c, 400);
    return 400;
  }

  /** Same-basemap preset: fade new markers in parallel vs one-by-one (BASEMAP checkbox). */
  function getPresetMarkersFadeInParallel() {
    try {
      const s = localStorage.getItem('touch_preset_markers_fade_parallel');
      if (s === 'true') return true;
      if (s === 'false') return false;
    } catch (_) {}
    const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
    return !!(cfg && cfg.presetMarkersFadeInParallel);
  }

  // ── Apply a saved story ────────────────────────────────────────────────────
  async function applyStory(id, opts) {
    const storyOpts = opts || {};
    const requestedId = id != null ? String(id).trim() : '';
    // Avoid full re-apply (fill fade out/in, camera) when the map already shows this scene and
    // nothing is unsaved — applies to any scene (Home or regular), across all UI entry points.
    if (
      requestedId &&
      _activeId != null &&
      String(_activeId) === requestedId &&
      !storyOpts.force
    ) {
      let appDirty = false;
      try {
        const app = window.app || window._appInstance;
        if (app && typeof app._isSceneUnsavedDirty === 'function') appDirty = !!app._isSceneUnsavedDirty();
      } catch (_) {}
      if (!appDirty) {
        const cached = _storyCache.get(requestedId);
        if (cached) {
          const ch = window.countryHighlight || _ch;
          const cachedHasFills = Array.isArray(cached.fills) && cached.fills.length > 0;
          const mapHasFills = !!(ch && ch._highlighted && Object.keys(ch._highlighted).length > 0);
          // Saved preset has country fills but the map lost vector highlights (style reload, race, etc.).
          if (cachedHasFills && !mapHasFills) {
            return applyStory(requestedId, Object.assign({}, storyOpts, { force: true, preloadedStory: cached }));
          }
          return cached;
        }
        return { id: requestedId };
      }
    }

    _cancelPendingApplyWork();
    _restoreMapContentVisibility();
    _pendingRemoveStoryMarkers = [];
    const runId = ++_applyRunId;

    // Cancel in-flight fill/city fade animations so zoom-jump transitions don't get stuck.
    if (window.countryHighlight && typeof window.countryHighlight.setFillAnimRunToken === 'function') {
      window.countryHighlight.setFillAnimRunToken(runId);
    }

    let quickSceneSwitch;
    if (storyOpts.quickSceneSwitch === true) quickSceneSwitch = true;
    else if (storyOpts.quickSceneSwitch === false) quickSceneSwitch = false;
    else {
      quickSceneSwitch = !!(window.TOUCH_CONFIG?.map?.toolbarSlotUsesQuickSceneTransition);
    }
    const looksLikeSceneId = /^sc[_-]/i.test(requestedId);
    let preserveLiveMapboxTilt;
    if (storyOpts.preserveLiveMapboxTilt === true) preserveLiveMapboxTilt = true;
    else if (storyOpts.preserveLiveMapboxTilt === false) preserveLiveMapboxTilt = false;
    else preserveLiveMapboxTilt = quickSceneSwitch;
    const sceneTransitionSpeedMult = quickSceneSwitch ? 1 : getPresetSceneTransitionSpeedMult();
    let story;
    if (storyOpts.preloadedStory && typeof storyOpts.preloadedStory === 'object') {
      story = storyOpts.preloadedStory;
      const normId = id != null && String(id).trim() !== '' ? String(id).trim() : (story.id || '');
      if (normId) {
        story = { ...story, id: normId };
        // Do not cache preloaded scene payloads by plain scene id (e.g. repeated "Home" across stories).
        // Caching here can cause cross-story collisions and wrong scene content on quick switches.
      }
    } else {
      story = _storyCache.get(id);
      if (!story) {
        // In story+scene workflows, ids are often scene ids. Try scene endpoints first to avoid
        // noisy /api/stories/:sceneId 404s, then fall back to legacy story endpoint.
        let loaded = null;
        if (window.__touchStoriesUseDatabase && (window.__touchActiveBroadcastId || window.__touchActiveStoryId) && window.touchBroadcastApi) {
          try {
            const activeBid = String(window.__touchActiveBroadcastId || window.__touchActiveStoryId);
            const gr = await window.touchBroadcastApi.getScene(activeBid, id);
            if (gr.ok && gr.data && gr.data.payload && typeof gr.data.payload === 'object') {
              const row = gr.data;
              loaded = Object.assign({}, row.payload, { id: row.id, name: row.name || row.payload.name });
            }
          } catch (_) { /* ignore */ }
        } else if (!window.__touchStoriesUseDatabase && window.__touchActiveStoryId) {
          try {
            const sid = String(window.__touchActiveStoryId);
            const r2 = await _storyApiFetch(
              '/api/story-bundles/' + encodeURIComponent(sid) + '/scenes/' + encodeURIComponent(id),
              { credentials: 'same-origin' }
            );
            const row2 = r2.ok ? await r2.json() : null;
            if (row2 && row2.payload && typeof row2.payload === 'object') {
              loaded = Object.assign({}, row2.payload, { id: row2.id || id, name: row2.name || row2.payload.name || id });
            }
          } catch (_) { /* ignore */ }
        }
        if (loaded) {
          story = loaded;
          _storyCache.set(id, story);
        } else {
        if (looksLikeSceneId) {
          console.debug('[StoryManager] applyStory scene-id fallback blocked /api/stories call', {
            id: requestedId,
            activeStoryId: window.__touchActiveStoryId || null,
            activeBroadcastId: window.__touchActiveBroadcastId || null,
            useDb: !!window.__touchStoriesUseDatabase
          });
          return null;
        }
        try {
          console.debug('[StoryManager] applyStory hitting /api/stories/:id', {
            id: requestedId,
            activeStoryId: window.__touchActiveStoryId || null,
            activeBroadcastId: window.__touchActiveBroadcastId || null,
            useDb: !!window.__touchStoriesUseDatabase
          });
          const resp = await _storyApiFetch('/api/stories/' + encodeURIComponent(id));
          if (!resp.ok) throw new Error('HTTP ' + resp.status);
          story = await resp.json();
          _storyCache.set(id, story);
        } catch (e) {
          loaded = null;
          if (window.__touchStoriesUseDatabase && window.__touchActiveBroadcastId && window.touchBroadcastApi) {
            try {
              const gr = await window.touchBroadcastApi.getScene(window.__touchActiveBroadcastId, id);
              if (gr.ok && gr.data && gr.data.payload && typeof gr.data.payload === 'object') {
                const row = gr.data;
                loaded = Object.assign({}, row.payload, { id: row.id, name: row.name || row.payload.name });
              }
            } catch (_) { /* ignore */ }
          } else if (!window.__touchStoriesUseDatabase && window.__touchActiveStoryId) {
            try {
              const sid = String(window.__touchActiveStoryId);
              const r2 = await _storyApiFetch(
                '/api/story-bundles/' + encodeURIComponent(sid) + '/scenes/' + encodeURIComponent(id),
                { credentials: 'same-origin' }
              );
              const row2 = r2.ok ? await r2.json() : null;
              if (row2 && row2.payload && typeof row2.payload === 'object') {
                loaded = Object.assign({}, row2.payload, { id: row2.id || id, name: row2.name || row2.payload.name || id });
              }
            } catch (_) { /* ignore */ }
          }
          if (loaded) {
            story = loaded;
            _storyCache.set(id, story);
          } else {
            console.error('[StoryManager] load "' + id + '" failed:', e.message);
            return null;
          }
        }
        }
      }
    }

    // A newer apply request started while this one was loading.
    if (runId !== _applyRunId) return null;

    try {
      if (window.storyBundleManager && typeof window.storyBundleManager.ensureStoryShowLiveToolbarLoaded === 'function') {
        await window.storyBundleManager.ensureStoryShowLiveToolbarLoaded();
      }
    } catch (_) {}

    _activeId = story.id || id;
    // Keep __touchStorySceneEdit.sceneId aligned with the scene we are applying when the user
    // is still on the same story. Otherwise _useStoryLevelLiveToolbarFlagForScene(story.id) stays
    // false (ctx.sceneId !== applied id), story-level show-live-toolbar is ignored, and restore skips.
    try {
      const sid = String(window.__touchActiveBroadcastId || window.__touchActiveStoryId || '').trim();
      const ctx = window.__touchStorySceneEdit;
      const activeScid = String(_activeId || '').trim();
      if (sid && activeScid && ctx && String(ctx.storyId || '').trim() === sid) {
        const ctxScid = String(ctx.sceneId || '').trim();
        if (ctxScid && ctxScid !== activeScid) {
          const nameFromStory = story && story.name != null ? String(story.name).trim() : '';
          window.__touchStorySceneEdit = Object.assign({}, ctx, {
            sceneId: activeScid,
            sceneName: nameFromStory || String(ctx.sceneName || '').trim() || activeScid
          });
        }
      }
    } catch (_) { /* ignore */ }
    _normalizeStoryMarkerIds(story);
    _showLiveToolbarMarkersEffective = _effectiveLiveToolbarVisible(story);
    // Keep story-level session flag aligned with what we actually applied (per-scene JSON vs legacy rows).
    try {
      const sid = story && story.id != null ? String(story.id).trim() : '';
      if (sid && _useStoryLevelLiveToolbarFlagForScene(sid)) {
        window.__touchStoryShowLiveToolbarMarkers = !!_showLiveToolbarMarkersEffective;
      }
    } catch (_) {}

    // ON AIR: disable dragging on any existing applied markers immediately so they cannot be moved during load
    if (_isOnAir()) setAppliedMarkersDraggable(false);

    // Markers are per-scene: clear any draft markers from other scenes so they never carry forward
    clearDraft();
    if (!story.append) {
      _clearLiveToolbarMarkersFromMap();
    }

    // Restore marker and label style defaults from saved story (includes per-row pill padding)
    if (story.markerStyle && typeof story.markerStyle === 'object') {
      setMarkerLabelDefaults(story.markerStyle);
    }
    if (story.graphicsStyle && typeof story.graphicsStyle === 'object') {
      setMarkerLabelDefaults({
        graphicsOpacityPct: story.graphicsStyle.opacityPct,
        graphicsOpacityTargets: story.graphicsStyle.targets
      });
    } else if (story.markerStyle && typeof story.markerStyle === 'object') {
      // Backward compatibility: older stories stored graphics fields in markerStyle.
      setMarkerLabelDefaults({
        graphicsOpacityPct: story.markerStyle.graphicsOpacityPct,
        graphicsOpacityTargets: story.markerStyle.graphicsOpacityTargets
      });
    }
    if (story.labelStyle && typeof story.labelStyle === 'object') {
      setTextLabelDefaults(story.labelStyle);
    }

    const chFillFlag = window.countryHighlight || _ch;
    if (chFillFlag && typeof chFillFlag.setFillCountryWithFlag === 'function') {
      chFillFlag.setFillCountryWithFlag(!!story.fillWithFlag, { skipSync: true });
    }

    const keepCurrentBasemap = !!storyOpts.keepCurrentBasemap;
    const skipPresetLabels = !!storyOpts.skipPresetLabels;
    const fixedBasemap = 'basemap';
    const currentBase = _ch && (typeof _ch._currentBase === 'function' ? _ch._currentBase() : _ch._currentBase);
    const toInternal = { basemap: 'mb_basemap', satellite: 'mb_satellite', dark: 'mb_dark', light: 'mb_light' };
    const toUi = { mb_basemap: 'basemap', mb_satellite: 'satellite', mb_dark: 'dark', mb_light: 'light' };
    const activeBasemap = toUi[currentBase] || 'basemap';
    const targetBasemap = keepCurrentBasemap ? activeBasemap : fixedBasemap;
    const sameBasemap = currentBase === (toInternal[targetBasemap] || targetBasemap);
    const incomingPresetContentFp = _presetMapContentFingerprint(story);
    const skipFullLabelCrossfade = sameBasemap && _lastAppliedPresetContentFingerprint === incomingPresetContentFp;
    /** When true, basemap/fill HTML labels were opacity-snapped before pitch/fly (tilt path); applyFadeOutsOnly skips their out-fade. */
    let tiltPresetLabelsSnapHiddenEarly = false;
    const transitionDone = !story.append && !sameBasemap ? _showLayerTransitionOverlay() : () => {};
    _pendingTransitionDone = transitionDone;

    // ── 0. When basemap changes, do NOT clear map yet — let applyFadeOutsOnly fade content first to avoid blank.
    // Same-basemap: no clear. Different basemap: switch first, then fade out in applyFadeOutsOnly, then remove.
    const targetHasFills = Array.isArray(story.fills) && story.fills.length > 0;
    if (!story.append && !sameBasemap) {
      // Only reset label toggles/UI so new preset's labels apply cleanly; do not clear markers or highlights.
      _resetLabelAndPicksStateOnly();
    }

    // ── 1. Switch basemap immediately ────────────────────────────────────────
    if (!keepCurrentBasemap && _ch && typeof _ch.switchBasemap === 'function') {
      _ch.switchBasemap(targetBasemap, undefined, { skipViewTransition: true });
    }
    // Presets did not update touch_basemap_settings; if that storage still says e.g. satellite while
    // the map is custom (basemap), _applyBasemapStyleFromStorage / startup reapply can briefly force SAT.
    if (!keepCurrentBasemap) {
      try {
        const KEY = 'touch_basemap_settings';
        const raw = localStorage.getItem(KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        const base = parsed && typeof parsed === 'object' ? parsed : {};
        const prevBm = base.basemap && typeof base.basemap === 'object' ? base.basemap : {};
        localStorage.setItem(KEY, JSON.stringify({ ...base, basemap: { ...prevBm, type: targetBasemap } }));
        localStorage.setItem('touch_default_basemap', targetBasemap);
      } catch (_) {}
      // Scene panel BASEMAP row + chrome follow story intent (switchBasemap may defer _currentBase until Mapbox style loads).
      try {
        const appRef = window._appInstance || window.app;
        if (appRef && typeof appRef._syncSceneBasemapRowFromType === 'function') {
          appRef._syncSceneBasemapRowFromType(targetBasemap);
        }
      } catch (_) {}
    }

    // ── 1b. News/grayscale style (preset can request grayscale or normal) ────
    if (typeof story.newsStyle === 'boolean') {
      const mapEl = document.getElementById('map');
      const cb = document.getElementById('news-grayscale-cb');
      const grayAmountEl = document.getElementById('news-grayscale-amount');
      const grayAmountValEl = document.getElementById('news-grayscale-amount-val');
      const waterColorEl = document.getElementById('news-water-color');
      const waterOpacityEl = document.getElementById('news-water-opacity');
      const waterOpacityValEl = document.getElementById('news-water-opacity-val');
      const landColorEl = document.getElementById('news-land-color');
      const landOpacityEl = document.getElementById('news-land-opacity');
      const landOpacityValEl = document.getElementById('news-land-opacity-val');
      const mc = window.mapCore || (window.app && window.app.mapCore);
      const grayAllowed = true;
      const effectiveNewsStyle = grayAllowed ? !!story.newsStyle : false;
      if (mapEl) {
        if (effectiveNewsStyle) mapEl.classList.add('map-style-news'); else mapEl.classList.remove('map-style-news');
      }
      const grayAmount = (typeof story.newsStyleAmount === 'number')
        ? Math.max(0, Math.min(100, parseInt(story.newsStyleAmount, 10)))
        : 82;
      if (mapEl) mapEl.style.setProperty('--news-grayscale-amount', (grayAmount / 100).toFixed(2));
      if (grayAmountEl) grayAmountEl.value = String(grayAmount);
      if (grayAmountValEl) grayAmountValEl.textContent = grayAmount + '%';
      const appRef = window._appInstance || window.app;
      if (grayAmountEl && appRef && typeof appRef._refreshScenePanelRangeFill === 'function') {
        appRef._refreshScenePanelRangeFill(grayAmountEl);
      }
      if (mc && mc.setNewsStyle) mc.setNewsStyle(effectiveNewsStyle);
      if (cb) cb.checked = effectiveNewsStyle;
      const app = window._appInstance || window.app;
      if (app && typeof app._syncSceneGreyscaleAvailability === 'function') {
        app._syncSceneGreyscaleAvailability(targetBasemap);
      }
      if (app && typeof app._syncNewsTilePaneGrayscaleFilter === 'function') {
        app._syncNewsTilePaneGrayscaleFilter();
      }
      try { localStorage.setItem('touch_news_grayscale', effectiveNewsStyle ? 'true' : 'false'); } catch (_) {}
      try { localStorage.setItem('touch_news_grayscale_amount', String(grayAmount)); } catch (_) {}

      if (mc && mc.setNewsStyleWaterStyle) mc.setNewsStyleWaterStyle('#0a1628', 0);
      if (mc && mc.setLandTintStyle) mc.setLandTintStyle('#000000', 0);
      const appInst = window._appInstance || window.app;
      if (appInst && typeof appInst._updateMapStyleNavLockState === 'function') {
        appInst._updateMapStyleNavLockState();
      }
    }

    // ── 2. Fly to saved view (zoom + center) ─────────────────────────────────
    let didAnimatedFly = false;
    let flyStages = 1; // 1 = single flyTo; 2 = zoom out then zoom in
    let smallFly = false;
    let flyDurationMs = 0;
    /** performance.now() when flyTo starts — used so fade-lead aligns with real camera motion (not script scheduling lag). */
    let flyScheduleT0 = 0;
    let effectivelySameView = false;
    let presetZoomDelta = 0;
    let presetViewDist = 0;
    if (story.view && story.view.lat != null && story.view.lng != null) {
      const targetZoom = story.view.zoom != null ? story.view.zoom : _map.getZoom();
      const zoomDelta = Math.abs(targetZoom - _map.getZoom());
      const currC = _map.getCenter();
      const latDiff = Math.abs(story.view.lat - currC.lat);
      const lngDiff = Math.abs(story.view.lng - currC.lng);
      const dist = Math.sqrt(latDiff * latDiff + lngDiff * lngDiff);
      presetZoomDelta = zoomDelta;
      presetViewDist = dist;
      // Exact/same view: no fly, no setView — avoid any view update to prevent map flicker/repaint.
      effectivelySameView = zoomDelta < 0.5 && dist < 0.08;
      (function snapHideTiltSensitiveHtmlLabelsBeforeCameraAndPitch() {
        if (skipFullLabelCrossfade) return;
        const mc = window.mapCore || (window.app && window.app.mapCore);
        const gl = mc && typeof mc.getMapboxGlMap === 'function' ? mc.getMapboxGlMap() : null;
        if (!gl || typeof gl.getPitch !== 'function') return;
        let curPitch = 0;
        try { curPitch = Number(gl.getPitch()); } catch (_) {}
        if (!Number.isFinite(curPitch)) curPitch = 0;
        let tgtPitch = 0;
        let hasTgtPitch = false;
        if (story.view && Object.prototype.hasOwnProperty.call(story.view, 'pitch')) {
          const p = Number(story.view.pitch);
          if (Number.isFinite(p)) {
            tgtPitch = p;
            hasTgtPitch = true;
          }
        }
        const TILT_SNAP_DEG = 2;
        const tiltedNow = curPitch > TILT_SNAP_DEG;
        const tiltedNext = hasTgtPitch && tgtPitch > TILT_SNAP_DEG;
        const pitchWillChange =
          !preserveLiveMapboxTilt &&
          hasTgtPitch &&
          Math.abs(curPitch - tgtPitch) > 0.75;
        if (!(tiltedNow || tiltedNext || pitchWillChange)) return;
        const snapEl = (el) => {
          if (!el || !el.style) return;
          el.style.transition = 'none';
          el.style.opacity = '0';
        };
        if (mc && mc.getVisibleCountryLabelMarkers && mc.getVisibleCityLabelMarkers) {
          [...mc.getVisibleCountryLabelMarkers(), ...mc.getVisibleCityLabelMarkers()].forEach((m) => {
            if (m && m._icon) snapEl(m._icon);
          });
        }
        const chSnap = window.countryHighlight || _ch;
        if (chSnap && chSnap._fillLabelMarkers && chSnap._fillLabelLayer) {
          Object.values(chSnap._fillLabelMarkers).forEach((m) => {
            if (m && m._icon && chSnap._fillLabelLayer.hasLayer(m)) snapEl(m._icon);
          });
        }
        tiltPresetLabelsSnapHiddenEarly = true;
      })();
      if (story.view.animate !== false && !effectivelySameView) {
        const mcPrefetch = window.mapCore || (window.app && window.app.mapCore);
        if (
          mcPrefetch &&
          typeof mcPrefetch.prefetchMapViewForTiles === 'function' &&
          window.TOUCH_CONFIG?.map?.prefetchTilesBeforePresetFly !== false
        ) {
          try {
            await mcPrefetch.prefetchMapViewForTiles(story.view.lat, story.view.lng, targetZoom);
          } catch (_) { /* prefetch is best-effort */ }
        }
        const mapCfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map ? window.TOUCH_CONFIG.map : {};
        const preCfg = mapCfg && mapCfg.presetZoomOutFirst ? mapCfg.presetZoomOutFirst : null;
        // Two-stage fly is opt-in only (`enabled === true`). Omitting `enabled` or setting false keeps
        // scene switches to one Leaflet flyTo (no zoom-out → zoom-in chain that reads as stop-then-go).
        let zoomOutEnabled = !!(preCfg && preCfg.enabled === true);
        if (quickSceneSwitch) zoomOutEnabled = false;
        try {
          const lsEnabled = localStorage.getItem('touch_preset_zoomout_enabled');
          if (lsEnabled === 'true' || lsEnabled === 'false') zoomOutEnabled = (lsEnabled === 'true');
        } catch (_) {}
        // Two-stage: (A) zooming in a lot to destination, or (B) long pan at similar zoom (city→city across region).
        // Previously only (A) ran — Doha→Oman at ~same zoom skipped two-stage and felt like a single flash fly.
        let minZoomDeltaForTwoStage = Number.isFinite(preCfg && preCfg.minZoomDeltaForTwoStage)
          ? preCfg.minZoomDeltaForTwoStage
          : 2.5;
        let minPanDegForTwoStage = Number.isFinite(preCfg && preCfg.minPanDegForTwoStage)
          ? preCfg.minPanDegForTwoStage
          : 1.0;
        let minZoomForPanTwoStage = Number.isFinite(preCfg && preCfg.minZoomForPanTwoStage)
          ? preCfg.minZoomForPanTwoStage
          : 8;
        try {
          const lsMinDelta = parseFloat(localStorage.getItem('touch_preset_zoomout_min_zoom_delta'));
          if (Number.isFinite(lsMinDelta)) minZoomDeltaForTwoStage = lsMinDelta;
        } catch (_) {}
        try {
          const lsPan = parseFloat(localStorage.getItem('touch_preset_zoomout_min_pan_deg'));
          if (Number.isFinite(lsPan) && lsPan > 0) minPanDegForTwoStage = lsPan;
        } catch (_) {}
        try {
          const lsZ = parseFloat(localStorage.getItem('touch_preset_zoomout_min_zoom_pan_two_stage'));
          if (Number.isFinite(lsZ)) minZoomForPanTwoStage = lsZ;
        } catch (_) {}
        const currZoomForTwoStage = _map.getZoom();
        const zoomPullInCase =
          targetZoom > currZoomForTwoStage &&
          zoomDelta >= minZoomDeltaForTwoStage;
        // Symmetric to zoom-in: large zoom-OUT moves (e.g. city → regional) also get context pull-back,
        // otherwise reverse scene switches felt like a hard jump while the opposite direction was smooth.
        const zoomPullOutCase =
          targetZoom < currZoomForTwoStage &&
          zoomDelta >= minZoomDeltaForTwoStage;
        const farPanSimilarZoomCase =
          dist >= minPanDegForTwoStage &&
          Math.min(targetZoom, currZoomForTwoStage) >= minZoomForPanTwoStage;
        const wantZoomOutFirst = !!(
          zoomOutEnabled &&
          (zoomPullInCase || zoomPullOutCase || farPanSimilarZoomCase)
        );

        const mapEl = document.getElementById('map');
        if (mapEl) mapEl.classList.add('map-flying');

        const targetLatLng = [story.view.lat, story.view.lng];
        const currentLatLng = [_map.getCenter().lat, _map.getCenter().lng];

        // Constant (config / slider) or distance+zoom-based; see getPresetFlyDurationSeconds.
        // sceneTransitionSpeedMult: higher = shorter fly (Basemap “Scene transition speed” slider).
        let flyDuration = quickSceneSwitch
          ? Math.max(0.25, Math.min(0.65, getPresetFlyDurationSeconds(zoomDelta, dist)))
          : getPresetFlyDurationSeconds(zoomDelta, dist);
        if (!quickSceneSwitch && sceneTransitionSpeedMult !== 1) {
          flyDuration = _clampPresetFlyDurationSec(flyDuration / sceneTransitionSpeedMult);
        }
        const flyUsesFixedDuration = !quickSceneSwitch && isPresetFlyDurationFixed();
        const flyEaseLin = getPresetFlyEaseLinearities();

        // Intermediate stage (stage 1) camera target.
        // Wide leg should not sit on the destination first (felt like “on top of country then creep in”);
        // use the chord midpoint so pan runs during fly-out and fly-in (distance mode only differed on zoom blend).
        let intermediateZoom = null;
        let intermediateLatLng = targetLatLng;
        if (wantZoomOutFirst) {
          // Some machines may enable two-stage via localStorage even when
          // `presetZoomOutFirst` config is missing (preCfg === null).
          // Use safe defaults so we never dereference `null`.
          const pre = preCfg || {};
          const cfgMode = pre.mode ? pre.mode : 'midpoint-country';
          let mode = String(cfgMode).toLowerCase() || 'midpoint-country';
          try {
            const lsMode = localStorage.getItem('touch_preset_zoomout_mode');
            if (lsMode === 'distance' || lsMode === 'midpoint-country') mode = lsMode;
          } catch (_) {}
          const minDelta = Number.isFinite(pre.minIntermediateZoomDelta) ? pre.minIntermediateZoomDelta : 0.75;
          const normLon = (lon) => {
            let x = Number(lon);
            if (!Number.isFinite(x)) return 0;
            while (x > 180) x -= 360;
            while (x < -180) x += 360;
            return x;
          };
          const midpointLng = (a, b) => {
            const A = normLon(a);
            const B = normLon(b);
            let d = B - A;
            if (d > 180) d -= 360;
            if (d < -180) d += 360;
            return normLon(A + d / 2);
          };
          const chordMidLatLng = [
            (currentLatLng[0] + targetLatLng[0]) / 2,
            midpointLng(currentLatLng[1], targetLatLng[1])
          ];
          if (mode === 'midpoint-country') {
            intermediateLatLng = chordMidLatLng;
            let countryZoom = Number.isFinite(pre.countryZoom) ? pre.countryZoom : 6;
            try {
              const lsCountryZoom = parseFloat(localStorage.getItem('touch_preset_zoomout_country_zoom'));
              if (Number.isFinite(lsCountryZoom)) countryZoom = lsCountryZoom;
            } catch (_) {}
            intermediateZoom = countryZoom;
          } else {
            intermediateLatLng = chordMidLatLng;
            const gulfDistDeg = Number.isFinite(pre.gulfDistDeg) ? pre.gulfDistDeg : 20;
            const worldDistDeg = Number.isFinite(pre.worldDistDeg) ? pre.worldDistDeg : 70;
            const gulfZoom = Number.isFinite(pre.gulfZoom) ? pre.gulfZoom : 6.15;
            const worldZoom = Number.isFinite(pre.worldZoom) ? pre.worldZoom : 4.5;
            // Avoid divide-by-zero: if thresholds are broken, fall back to gulf.
            const denom = (worldDistDeg - gulfDistDeg);
            const rawScore = denom !== 0 ? ((dist - gulfDistDeg) / denom) : 0;
            const score = Math.max(0, Math.min(1, rawScore));
            intermediateZoom = gulfZoom + (worldZoom - gulfZoom) * score; // worldZoom < gulfZoom, so this decreases with score
          }

          // Distance mode: cap how far out we zoom (e.g. stay Gulf-scale instead of world).
          if (mode === 'distance') {
            let minWide = Number(pre.minWideZoom);
            if (!Number.isFinite(minWide)) minWide = Number.NaN;
            try {
              const lsMw = parseFloat(localStorage.getItem('touch_preset_min_wide_zoom'));
              if (Number.isFinite(lsMw)) minWide = lsMw;
            } catch (_) {}
            if (Number.isFinite(minWide)) {
              intermediateZoom = Math.max(intermediateZoom, minWide);
            }
          }

          const currZoom = _map.getZoom();
          // Pull wider than current. When the preset zooms IN, cap by curr only (classic path).
          // When the preset zooms OUT, also stay wider than the target so leg A is visibly “context” then leg B settles.
          if (targetZoom > currZoom) {
            intermediateZoom = Math.min(intermediateZoom, currZoom - minDelta);
          } else if (targetZoom < currZoom) {
            intermediateZoom = Math.min(intermediateZoom, currZoom - minDelta, targetZoom - minDelta);
          } else {
            intermediateZoom = Math.min(intermediateZoom, currZoom - minDelta);
          }
        }

        // Viewport-based "same area" heuristic:
        // If the destination center is still within (or very near) the current viewport,
        // skip the intermediate zoom-out leg.
        let halfSpanDeg = 0;
        try {
          const b = _map.getBounds && _map.getBounds();
          if (b && typeof b.getNorth === 'function' && typeof b.getSouth === 'function' &&
              typeof b.getEast === 'function' && typeof b.getWest === 'function') {
            const latSpan = Math.abs(b.getNorth() - b.getSouth());
            const lngSpan = Math.abs(b.getEast() - b.getWest());
            halfSpanDeg = Math.max(latSpan, lngSpan) / 2;
          }
        } catch (_) {}
        const pre = preCfg || {};
        const minMoveByViewport = halfSpanDeg > 0
          ? halfSpanDeg * (Number.isFinite(pre.minIntermediateMoveViewportFraction) ? pre.minIntermediateMoveViewportFraction : 0.6)
          : 0;
        const minMoveByAbs = Number.isFinite(pre.minIntermediateMoveDeg) ? pre.minIntermediateMoveDeg : 0;

        const canDoTwoStage = !!(
          wantZoomOutFirst &&
          intermediateZoom != null &&
          Number.isFinite(intermediateZoom) &&
          dist >= Math.max(minMoveByAbs, minMoveByViewport) &&
          intermediateZoom < targetZoom - 0.05 &&
          intermediateZoom < _map.getZoom() - 0.05
        );

        if (canDoTwoStage) {
          flyStages = 2;
          let minTwoStageTotalSec = Number.isFinite(pre.minTwoStageFlySec) ? pre.minTwoStageFlySec : 6;
          let maxTwoStageTotalSec = Number.isFinite(pre.maxTwoStageFlySec) ? pre.maxTwoStageFlySec : 12;
          try {
            const lsMin2 = parseFloat(localStorage.getItem('touch_preset_two_stage_min_fly_sec'));
            if (Number.isFinite(lsMin2) && lsMin2 >= 0.5) minTwoStageTotalSec = Math.min(12, lsMin2);
          } catch (_) {}
          try {
            const lsMax2 = parseFloat(localStorage.getItem('touch_preset_two_stage_max_fly_sec'));
            if (Number.isFinite(lsMax2) && lsMax2 >= 1) maxTwoStageTotalSec = Math.min(12, Math.max(minTwoStageTotalSec, lsMax2));
          } catch (_) {}
          if (!quickSceneSwitch && sceneTransitionSpeedMult !== 1) {
            minTwoStageTotalSec = Math.max(0.35, minTwoStageTotalSec / sceneTransitionSpeedMult);
            maxTwoStageTotalSec = Math.max(minTwoStageTotalSec + 0.2, maxTwoStageTotalSec / sceneTransitionSpeedMult);
          }
          // Fixed fly duration must win: variable mode keeps a floor so long two-stage moves don’t feel rushed.
          const twoStageFlyDuration = flyUsesFixedDuration
            ? Math.min(maxTwoStageTotalSec, Math.max(0.25, flyDuration))
            : Math.min(maxTwoStageTotalSec, Math.max(flyDuration, minTwoStageTotalSec));
          const minStageSec = Number.isFinite(pre.minStage2Sec) ? pre.minStage2Sec : 0.25;
          // Split total two-stage time by motion “effort” per Leaflet leg so zoom-out and zoom-in
          // feel like the same speed (old out/travel/in % + travel split gave uneven leg durations).
          const legEffortPresetFly = (fromLL, fromZ, toLL, toZ) => {
            const dLat = toLL[0] - fromLL[0];
            const dLng = toLL[1] - fromLL[1];
            const pan = Math.sqrt(dLat * dLat + dLng * dLng);
            const dz = Math.abs(toZ - fromZ);
            const zoomWeight = 0.45;
            return pan + zoomWeight * dz;
          };
          const z0 = _map.getZoom();
          let effortA = legEffortPresetFly(currentLatLng, z0, intermediateLatLng, intermediateZoom);
          let effortB = legEffortPresetFly(intermediateLatLng, intermediateZoom, targetLatLng, targetZoom);
          if (!Number.isFinite(effortA) || effortA < 0) effortA = 0;
          if (!Number.isFinite(effortB) || effortB < 0) effortB = 0;
          const effSum = effortA + effortB;
          let stageALegSec;
          let stageBLegSec;
          if (effSum <= 1e-8) {
            stageALegSec = twoStageFlyDuration / 2;
            stageBLegSec = twoStageFlyDuration / 2;
          } else {
            stageALegSec = twoStageFlyDuration * (effortA / effSum);
            stageBLegSec = twoStageFlyDuration * (effortB / effSum);
          }
          if (stageALegSec < minStageSec) stageALegSec = minStageSec;
          if (stageBLegSec < minStageSec) stageBLegSec = minStageSec;
          const stageLegTotal = stageALegSec + stageBLegSec;
          if (stageLegTotal > twoStageFlyDuration) {
            const scaleLegs = twoStageFlyDuration / stageLegTotal;
            stageALegSec *= scaleLegs;
            stageBLegSec *= scaleLegs;
          }

          // Two Leaflet flyTo legs. Start leg B well before leg A would finish so Leaflet interrupts
          // the first ease instead of coming to rest (small overlap still felt like fly → stop → fly).

          const overlapSec = Math.min(0.55, Math.max(0.22, stageALegSec * 0.32));
          const legAms = Math.max(80, stageALegSec * 1000);
          const scheduleLegBMs = Math.max(40, legAms - overlapSec * 1000);

          const onLegBEnd = () => {
            _map.off('moveend', onLegBEnd);
            if (mapEl) mapEl.classList.remove('map-flying');
          };

          const startLegB = () => {
            _twoStageFlyOverlapTimer = null;
            if (runId !== _applyRunId) {
              if (mapEl) mapEl.classList.remove('map-flying');
              return;
            }
            _map.once('moveend', onLegBEnd);
            _map.flyTo(targetLatLng, targetZoom, {
              animate:       true,
              duration:      stageBLegSec,
              easeLinearity: flyEaseLin.single,
              noMoveStart:   true
            });
          };

          _twoStageFlyOverlapTimer = window.setTimeout(startLegB, scheduleLegBMs);

          flyScheduleT0 = performance.now();
          _map.flyTo(intermediateLatLng, intermediateZoom, {
            animate:       true,
            duration:      stageALegSec,
            easeLinearity: flyEaseLin.single,
            noMoveStart:   true
          });

          didAnimatedFly = true;
          // Wall-clock until final moveend ≈ leg B start + leg B duration (leg B overlaps end of leg A).
          flyDurationMs = Math.round(scheduleLegBMs + stageBLegSec * 1000);
          smallFly = zoomDelta < 1.5 && dist < 0.2;
        } else {
          const onFlyEnd = () => {
            _map.off('moveend', onFlyEnd);
            if (mapEl) mapEl.classList.remove('map-flying');
          };
          _map.once('moveend', onFlyEnd);
          const singleFlySec = flyUsesFixedDuration
            ? flyDuration
            : Math.min(6, flyDuration * 1.12);
          flyScheduleT0 = performance.now();
          _map.flyTo(targetLatLng, targetZoom, {
            animate:       true,
            duration:      singleFlySec,
            easeLinearity: flyEaseLin.single,
            noMoveStart:   true
          });
          didAnimatedFly = true;
          flyDurationMs = Math.round(singleFlySec * 1000);
          smallFly = zoomDelta < 1.5 && dist < 0.2;
        }
      } else if (!effectivelySameView) {
        _map.setView([story.view.lat, story.view.lng], targetZoom);
      }
    }

    // Mapbox GL: apply pitch/bearing + DEM as soon as the scene is applied — not after Leaflet flyTo ends.
    // Deferring left the previous scene’s GL tilt active while Leaflet moved to the new view, so
    // gl.project() vs Leaflet label positions diverged for the whole transition (“flying” labels).
    (function applySceneMapbox3dAndLabelSync() {
      if (runId !== _applyRunId) return;
      const mc = window.mapCore || (window.app && window.app.mapCore);
      if (mc && typeof mc.applySceneMapbox3DFromStory === 'function') {
        try {
          // Snap Mapbox pitch/bearing immediately during preset apply. A long gl.easeTo in parallel with
          // Leaflet flyTo can finish on a different curve and read as “map stopped, then tilt kept going”
          // or a second motion; one animated handoff is the Leaflet flyTo only.
          const pitchBearingDurationMs = 0;
          mc.applySceneMapbox3DFromStory(story, {
            preserveLivePitchBearing: preserveLiveMapboxTilt,
            pitchBearingDurationMs
          });
        } catch (e) {
          console.warn('[StoryManager] applySceneMapbox3DFromStory:', e);
        }
      }
      if (mc && typeof mc.syncAllMapboxTiltMarkerNudges === 'function') {
        try { mc.syncAllMapboxTiltMarkerNudges(); } catch (_) {}
      }
    })();
    if (didAnimatedFly && flyDurationMs > 0) {
      window.setTimeout(() => {
        if (runId !== _applyRunId) return;
        const mc = window.mapCore || (window.app && window.app.mapCore);
        if (mc && typeof mc.syncAllMapboxTiltMarkerNudges === 'function') {
          try { mc.syncAllMapboxTiltMarkerNudges(); } catch (_) {}
        }
      }, flyDurationMs + 120);
    }

    // Scale crossfade durations to the camera transition length: long fly → full user fade settings;
    // short fly or no fly → shorter out+in so both phases complete in roughly one “transition beat”.
    const baseFadeOutMs = quickSceneSwitch
      ? 120
      : Math.max(100, Math.round(getPresetTransitionFadeOutMs() / sceneTransitionSpeedMult));
    const baseFadeInMs = quickSceneSwitch
      ? 140
      : Math.max(100, Math.round(getPresetTransitionFadeInMs() / sceneTransitionSpeedMult));
    const baseFadePairSum = Math.max(1, baseFadeOutMs + baseFadeInMs);
    const SCALED_MIN_FADE_MS = 55;
    let cameraTransitionBudgetMs = (didAnimatedFly && flyDurationMs > 0) ? flyDurationMs : 0;
    if (cameraTransitionBudgetMs <= 0) {
      // Same view, instant setView, or missing view: synthetic budget so fills/markers still crossfade quickly.
      cameraTransitionBudgetMs = Math.min(baseFadePairSum, Math.max(200, Math.round(baseFadePairSum * 0.42)));
    }
    const fadePairScale = Math.min(1, cameraTransitionBudgetMs / baseFadePairSum);
    const FADE_OUT_MS = Math.max(SCALED_MIN_FADE_MS, Math.round(baseFadeOutMs * fadePairScale));
    const FADE_IN_MS = Math.max(SCALED_MIN_FADE_MS, Math.round(baseFadeInMs * fadePairScale));
    const FILL_FADE_IN_MS = FADE_IN_MS;
    const MARKER_FADE_IN_MS = FADE_IN_MS;
    const LABEL_FADE_IN_MS = FADE_IN_MS;
    // When camera change is tiny, skip fill crossfade only if fillsAppearanceUnchanged (see applyFadeOutsOnly).
    // - Same view (no fly), or
    // - Same zoom level but small pan (“minimal fly”), or
    // - Legacy “smallFly” short hop (zoom+pan both small).
    const MINIMAL_FLY_MS = 800;
    const SAME_ZOOM_SKIP_CROSSFADE_EPS = 0.12; // treat |Δzoom| below this as same zoom level
    /** Max camera pan (degrees) at the same zoom for regional skip / crossfade rules. */
    const MAX_PAN_DEG_SAME_ZOOM = 5;
    const MAX_PAN_FOR_SAME_ZOOM_SKIP = MAX_PAN_DEG_SAME_ZOOM;
    const MAX_PAN_DEG_FOR_PER_FILL_SKIP = MAX_PAN_DEG_SAME_ZOOM;
    const sameZoomLevel = presetZoomDelta < SAME_ZOOM_SKIP_CROSSFADE_EPS;
    const minimalFlySameZoom = didAnimatedFly
      && flyDurationMs > 0
      && flyDurationMs <= MINIMAL_FLY_MS
      && sameZoomLevel
      && presetViewDist < MAX_PAN_FOR_SAME_ZOOM_SKIP;
    /** Same zoom + moderate pan: enough to skip opacity crossfade per country when colour/style matches (see fillCrossfadeRedundant). */
    const cameraQualifiesForPerFillSkip = effectivelySameView
      || (didAnimatedFly && flyDurationMs > 0 && flyDurationMs <= MINIMAL_FLY_MS
        && sameZoomLevel && presetViewDist < MAX_PAN_DEG_FOR_PER_FILL_SKIP);
    const minimalOrSameView = effectivelySameView
      || minimalFlySameZoom
      || (didAnimatedFly && smallFly && flyDurationMs > 0 && flyDurationMs <= MINIMAL_FLY_MS
        && presetZoomDelta < 1.35 && presetViewDist < 0.24);

    function animateMarkerOpacity(layer, targetOpacity, durationMs, applyRunId) {
      const run = applyRunId != null ? applyRunId : runId;
      return new Promise((resolve) => {
        const el = layer._icon || (typeof layer.getElement === 'function' && layer.getElement());
        if (!el || !el.style) { resolve(); return; }
        if (durationMs <= 0) {
          el.style.opacity = String(targetOpacity);
          resolve();
          return;
        }
        const start = parseFloat(el.style.opacity);
        if (Number.isNaN(start)) el.style.opacity = '1';
        const startVal = Number.isNaN(start) ? 1 : start;
        const startTime = performance.now();
        const tick = (now) => {
          if (run !== _applyRunId) { resolve(); return; }
          const t = Math.min(1, (now - startTime) / durationMs);
          // smootherstep: softer start/stop than smoothstep (less perceptual jerk)
          const eased = t * t * t * (t * (t * 6 - 15) + 10);
          const op = startVal + (targetOpacity - startVal) * eased;
          el.style.opacity = String(op);
          if (t < 1) requestAnimationFrame(tick);
          else resolve();
        };
        requestAnimationFrame(tick);
      });
    }

    /** Fade out story markers (icon + label) using CSS transition. Use current opacity as start so we never re-show already-faded markers. */
    function animateStoryMarkerFadeOut(layer, durationMs) {
      const el = layer._icon;
      if (!el || !el.style) return Promise.resolve();
      const dur = Math.max(SCALED_MIN_FADE_MS, durationMs || FADE_OUT_MS);
      const shadow = layer._shadow;
      const elements = [el];
      if (shadow && shadow.style) elements.push(shadow);
      const currentOp = parseFloat(el.style.opacity);
      const startOp = Number.isNaN(currentOp) ? 1 : Math.max(0, Math.min(1, currentOp));
      if (startOp < 0.02) {
        elements.forEach(e => { e.style.transition = 'none'; e.style.opacity = '0'; });
        return Promise.resolve();
      }
      elements.forEach(e => { e.style.transition = 'none'; e.style.opacity = String(startOp); });
      el.offsetHeight; // reflow
      elements.forEach(e => {
        e.style.transition = 'opacity ' + (dur / 1000) + 's cubic-bezier(0.22, 1, 0.36, 1)';
        e.style.opacity = '0';
      });
      return new Promise((resolve) => setTimeout(resolve, dur));
    }

    function toFillKey(iso) {
      const k = normalizeFillIsoForStory(iso);
      return (k && k.length === 2) ? k : '';
    }

    /** True if preset fill `f` should replace current highlight `h` (smooth fade out → fade in, like markers). */
    function fillAppearanceDiffers(f, h, defaultOpacity) {
      if (!f || !h) return true;
      const fo = typeof f.opacity === 'number' ? f.opacity : defaultOpacity;
      const ho = typeof h.opacity === 'number' ? h.opacity : defaultOpacity;
      const fc = String(f.color || '#E53935').trim().toLowerCase();
      const hc = String(h.color || '').trim().toLowerCase();
      const fn = String(f.name != null ? f.name : '').trim();
      const hn = String(h.name != null ? h.name : '').trim();
      const fLa = f.labelAnchorLat != null ? Number(f.labelAnchorLat) : NaN;
      const fLo = f.labelAnchorLng != null ? Number(f.labelAnchorLng) : NaN;
      const hLa = h.labelAnchorLat != null ? Number(h.labelAnchorLat) : NaN;
      const hLo = h.labelAnchorLng != null ? Number(h.labelAnchorLng) : NaN;
      const fGeo = Number.isFinite(fLa) && Number.isFinite(fLo);
      const hGeo = Number.isFinite(hLa) && Number.isFinite(hLo);
      if (fGeo !== hGeo) return true;
      if (fGeo && hGeo) {
        if (Math.abs(fLa - hLa) > 1e-5 || Math.abs(fLo - hLo) > 1e-5) return true;
      } else {
        const fdx = f.labelOffsetDx != null ? Number(f.labelOffsetDx) || 0 : 0;
        const fdy = f.labelOffsetDy != null ? Number(f.labelOffsetDy) || 0 : 0;
        const hdx = h.labelOffsetDx != null ? Number(h.labelOffsetDx) || 0 : 0;
        const hdy = h.labelOffsetDy != null ? Number(h.labelOffsetDy) || 0 : 0;
        if (fdx !== hdx || fdy !== hdy) return true;
      }
      return Math.abs(fo - ho) > 0.0005
        || fc !== hc
        || (f.showLabel !== false) !== (h.showLabel !== false)
        || fn !== hn;
    }

    /** Every target fill matches the map highlight (and no extra highlights) — safe to skip opacity crossfade. */
    function fillsAppearanceUnchanged(ch, targetFills, targetFillKeys, defOp, targetFillWithFlag) {
      const wantFlag = !!targetFillWithFlag;
      const haveFlag = !!(ch && typeof ch.getFillCountryWithFlag === 'function' && ch.getFillCountryWithFlag());
      if (wantFlag !== haveFlag) return false;
      if (!targetFillKeys.size) return true;
      if (!ch || !ch._highlighted) return false;
      const curKeys = Object.keys(ch._highlighted);
      for (let i = 0; i < curKeys.length; i++) {
        const key = toFillKey(curKeys[i]);
        if (key.length !== 2) continue;
        if (!targetFillKeys.has(key)) return false;
      }
      for (let i = 0; i < targetFills.length; i++) {
        const f = targetFills[i];
        if (!f) continue;
        const key = toFillKey(f.iso);
        if (key.length !== 2) continue;
        const h = ch._highlighted[key];
        if (!h || fillAppearanceDiffers(f, h, defOp)) return false;
      }
      return true;
    }

    /** Same hex + same style fields; opacity may differ slightly (no visible “flash” vs full replace). */
    function fillCrossfadeRedundant(f, h, defaultOpacity) {
      if (!f || !h) return false;
      const fc = String(f.color || '#E53935').trim().toLowerCase();
      const hc = String(h.color || '').trim().toLowerCase();
      if (fc !== hc) return false;
      if ((f.showLabel !== false) !== (h.showLabel !== false)) return false;
      const fn = String(f.name != null ? f.name : '').trim();
      const hn = String(h.name != null ? h.name : '').trim();
      if (fn !== hn) return false;
      const fLa = f.labelAnchorLat != null ? Number(f.labelAnchorLat) : NaN;
      const fLo = f.labelAnchorLng != null ? Number(f.labelAnchorLng) : NaN;
      const hLa = h.labelAnchorLat != null ? Number(h.labelAnchorLat) : NaN;
      const hLo = h.labelAnchorLng != null ? Number(h.labelAnchorLng) : NaN;
      const fGeo = Number.isFinite(fLa) && Number.isFinite(fLo);
      const hGeo = Number.isFinite(hLa) && Number.isFinite(hLo);
      if (fGeo !== hGeo) return false;
      if (fGeo && hGeo) {
        if (Math.abs(fLa - hLa) > 1e-5 || Math.abs(fLo - hLo) > 1e-5) return false;
      } else {
        const fdx = f.labelOffsetDx != null ? Number(f.labelOffsetDx) || 0 : 0;
        const fdy = f.labelOffsetDy != null ? Number(f.labelOffsetDy) || 0 : 0;
        const hdx = h.labelOffsetDx != null ? Number(h.labelOffsetDx) || 0 : 0;
        const hdy = h.labelOffsetDy != null ? Number(h.labelOffsetDy) || 0 : 0;
        if (fdx !== hdx || fdy !== hdy) return false;
      }
      const fo = typeof f.opacity === 'number' ? f.opacity : defaultOpacity;
      const ho = typeof h.opacity === 'number' ? h.opacity : defaultOpacity;
      if (Math.abs(fo - ho) > 0.42) return false;
      return true;
    }

    function hasRemovedCountryFills(ch, targetFillKeys) {
      if (!ch || !ch._highlighted) return false;
      const curKeys = Object.keys(ch._highlighted);
      for (let i = 0; i < curKeys.length; i++) {
        const key = toFillKey(curKeys[i]);
        if (key.length !== 2) continue;
        if (!targetFillKeys.has(key)) return true;
      }
      return false;
    }

    /** Skip basemap name / aggregate fill opacity crossfade when no removals and every on-map target is redundant. */
    function shouldSkipAggregateFillCrossfade(ch, targetFills, targetFillKeys, defOp) {
      if (!targetFillKeys.size || !ch || !ch._highlighted) return false;
      if (hasRemovedCountryFills(ch, targetFillKeys)) return false;
      for (let i = 0; i < targetFills.length; i++) {
        const f = targetFills[i];
        if (!f) continue;
        const key = toFillKey(f.iso);
        if (key.length !== 2) continue;
        const h = ch._highlighted[key];
        if (!h) continue;
        if (!fillCrossfadeRedundant(f, h, defOp)) return false;
      }
      return true;
    }

    function applyFillFromStoryInPlace(ch, f, isoKey) {
      if (!ch || !ch._highlighted || !f) return;
      const h = ch._highlighted[isoKey];
      if (!h) return;
      const defOp = (ch && typeof ch._opacity === 'number') ? ch._opacity : 0.55;
      h.color = f.color || h.color;
      h.opacity = typeof f.opacity === 'number' ? f.opacity : defOp;
      h.showLabel = f.showLabel !== false;
      if (f.name != null) h.name = f.name;
      const alat = f.labelAnchorLat != null ? Number(f.labelAnchorLat) : NaN;
      const alng = f.labelAnchorLng != null ? Number(f.labelAnchorLng) : NaN;
      if (Number.isFinite(alat) && Number.isFinite(alng)) {
        h.labelAnchorLat = alat;
        h.labelAnchorLng = alng;
        h.labelOffsetDx = 0;
        h.labelOffsetDy = 0;
      } else {
        try {
          delete h.labelAnchorLat;
          delete h.labelAnchorLng;
        } catch (_) {
          h.labelAnchorLat = undefined;
          h.labelAnchorLng = undefined;
        }
        h.labelOffsetDx = f.labelOffsetDx != null ? Number(f.labelOffsetDx) || 0 : 0;
        h.labelOffsetDy = f.labelOffsetDy != null ? Number(f.labelOffsetDy) || 0 : 0;
      }
      if (typeof ch._syncVectorCountryFills === 'function') ch._syncVectorCountryFills();
      if (typeof ch._syncFilledCountryLabelsLayer === 'function') ch._syncFilledCountryLabelsLayer();
    }

    // ── 3. Fade out then fade in (fade-in only after fly completes when there is a fly)
    // All fade-outs run in parallel: fills, markers, labels together.
    async function applyFadeOutsOnly() {
      if (runId !== _applyRunId) return;
      const ch = window.countryHighlight || _ch;
      const targetFills = Array.isArray(story.fills) ? story.fills : [];
      const targetFillMap = new Map();
      const targetFillKeys = new Set();
      targetFills.forEach(f => {
        const iso2 = toFillKey(f.iso);
        if (iso2.length === 2) {
          targetFillMap.set(iso2, f);
          targetFillKeys.add(iso2);
        }
      });
      const currentFillKeys = ch && ch._highlighted ? Object.keys(ch._highlighted) : [];
      const defOpEarly = (ch && typeof ch._opacity === 'number') ? ch._opacity : 0.55;
      const skipFillOpacityCrossfade = !!(targetFillKeys.size > 0 && ch && (
        (minimalOrSameView && fillsAppearanceUnchanged(ch, targetFills, targetFillKeys, defOpEarly, !!story.fillWithFlag))
        || (cameraQualifiesForPerFillSkip && shouldSkipAggregateFillCrossfade(ch, targetFills, targetFillKeys, defOpEarly))
      ));

      const targetMarkerIds = new Set(
        (Array.isArray(story.markers) ? story.markers : [])
          .map(m => (m && m.id != null ? String(m.id) : ''))
          .filter(s => s.length > 0)
      );
      const currentLayers = _getStoryMarkerLayers();
      const toRemoveMarkers = sameBasemap && _map
        ? currentLayers.filter(l => {
          const k = _markerLayerIdKey(l);
          return k === '' || !targetMarkerIds.has(k);
        })
        : [];

      const promises = [];
      const fillKeysMustBeGone = new Set();

      const targetCityKeys = new Set();
      if (ch && typeof ch.cityFillKey === 'function') {
        (Array.isArray(story.cityFills) ? story.cityFills : []).forEach(f => {
          const ck = ch.cityFillKey(f);
          if (ck) targetCityKeys.add(ck);
        });
      }
      const cityIdsToFadeOut = (ch && Array.isArray(ch._cityHighlights) && typeof ch.animateCityHighlightFadeOut === 'function')
        ? ch._cityHighlights.slice().filter(c => {
          const ck = typeof ch.cityFillKey === 'function' ? ch.cityFillKey(c) : '';
          return !ck || !targetCityKeys.has(ck);
        }).map(c => c.id)
        : [];

      const forceClearFillsNow = () => {
        if (!ch || !ch._highlighted) return;
        if (typeof ch.forceClearAllFillVisuals === 'function') {
          ch.forceClearAllFillVisuals();
          return;
        }
        const keys = Object.keys(ch._highlighted);
        keys.forEach((iso2) => {
          try {
            if (typeof ch._removeHighlight === 'function') ch._removeHighlight(iso2);
          } catch (_) {}
        });
        try {
          if (typeof ch.cancelPendingVectorFillSync === 'function') ch.cancelPendingVectorFillSync();
          if (typeof ch._syncVectorCountryFills === 'function') ch._syncVectorCountryFills();
          if (typeof ch._syncFilledCountryLabelsLayer === 'function') ch._syncFilledCountryLabelsLayer();
        } catch (_) {}
      };

      // When the target preset has fills: fade out (a) countries not in target, and (b) countries that
      // stay but change colour/opacity/etc. — then fade-in adds them fresh (same pattern as markers).
      if (targetFillKeys.size > 0 && ch) {
        const defOp = (ch && typeof ch._opacity === 'number') ? ch._opacity : 0.55;
        currentFillKeys.forEach(iso2 => {
          const key = toFillKey(iso2);
          if (!key) return;
          const h = ch._highlighted[iso2];
          if (!targetFillKeys.has(key)) {
            fillKeysMustBeGone.add(iso2);
            if (typeof ch.animateFillOut === 'function') {
              promises.push(ch.animateFillOut(iso2, FADE_OUT_MS));
            } else if (typeof ch._removeHighlight === 'function') {
              ch._removeHighlight(iso2);
            }
            return;
          }
          const f = targetFillMap.get(key);
          if (f && h && fillAppearanceDiffers(f, h, defOp)) {
            const skipThisCountryFade = cameraQualifiesForPerFillSkip && fillCrossfadeRedundant(f, h, defOp);
            if (!skipThisCountryFade) {
              fillKeysMustBeGone.add(iso2);
              if (typeof ch.animateFillOut === 'function') {
                promises.push(ch.animateFillOut(iso2, FADE_OUT_MS));
              } else if (typeof ch._removeHighlight === 'function') {
                ch._removeHighlight(iso2);
              }
              const m = ch._fillLabelMarkers && ch._fillLabelMarkers[iso2];
              if (m && ch._fillLabelLayer && ch._fillLabelLayer.hasLayer(m)) {
                promises.push(animateMarkerOpacity(m, 0, FADE_OUT_MS));
              }
            }
          }
        });
      } else if (ch) {
        if (typeof ch._clearCountrySelectionFocus === 'function') ch._clearCountrySelectionFocus();
        const allIso = ch._highlighted ? Object.keys(ch._highlighted) : [];
        if (typeof ch.animateFillOut === 'function') {
          allIso.forEach(iso2 => promises.push(ch.animateFillOut(iso2, FADE_OUT_MS)));
        } else if (typeof ch.clearAll === 'function') {
          ch.clearAll();
        }
        // Deterministic cleanup fallback: if fade-outs lag (common on heavy vector/style work),
        // hard-clear any remaining fills right after fade-out duration.
        setTimeout(() => {
          if (runId !== _applyRunId) return;
          forceClearFillsNow();
        }, Math.max(200, Math.min(2000, FADE_OUT_MS + 120)));
      }

      // Deterministic cleanup for "remove/replace these fills" paths as well.
      // If animation/sync lags, force-remove only the fills that should be gone by fade-out deadline.
      if (ch && fillKeysMustBeGone.size > 0) {
        setTimeout(() => {
          if (runId !== _applyRunId) return;
          fillKeysMustBeGone.forEach((iso2) => {
            try {
              if (ch._highlighted && ch._highlighted[iso2] && typeof ch._removeHighlight === 'function') {
                ch._removeHighlight(iso2);
              }
            } catch (_) {}
          });
          try {
            if (typeof ch.cancelPendingVectorFillSync === 'function') ch.cancelPendingVectorFillSync();
            if (typeof ch._syncVectorCountryFills === 'function') ch._syncVectorCountryFills();
            if (typeof ch._syncFilledCountryLabelsLayer === 'function') ch._syncFilledCountryLabelsLayer();
          } catch (_) {}
        }, Math.max(200, Math.min(2000, FADE_OUT_MS + 120)));
      }


      if (sameBasemap && _map && toRemoveMarkers.length > 0) {
        toRemoveMarkers.forEach(layer => {
          const k = _markerLayerIdKey(layer);
          if (k && targetMarkerIds.has(k)) return;
          promises.push(animateStoryMarkerFadeOut(layer, FADE_OUT_MS));
          const entry = _storyMarkerEntries.find(e => e.iconMarker === layer);
          if (entry && entry.labelMarker) promises.push(animateStoryMarkerFadeOut(entry.labelMarker, FADE_OUT_MS));
        });
      }
      // Markers that stay on the next scene were not faded above; hide them too so fills/labels can lead on fade-in.
      if (sameBasemap && _map && targetMarkerIds.size > 0 && Array.isArray(story.markers) && story.markers.length > 0) {
        const persistedInTarget = currentLayers.filter((l) => {
          const k = _markerLayerIdKey(l);
          return k && targetMarkerIds.has(k);
        });
        persistedInTarget.forEach((layer) => {
          promises.push(animateStoryMarkerFadeOut(layer, FADE_OUT_MS));
          const entry = _storyMarkerEntries.find((e) => e.iconMarker === layer);
          if (entry && entry.labelMarker) promises.push(animateStoryMarkerFadeOut(entry.labelMarker, FADE_OUT_MS));
        });
      }
      if (!sameBasemap && _map && currentLayers.length > 0) {
        currentLayers.forEach(layer => {
          promises.push(animateStoryMarkerFadeOut(layer, FADE_OUT_MS));
          const entry = _storyMarkerEntries.find(e => e.iconMarker === layer);
          if (entry && entry.labelMarker) promises.push(animateStoryMarkerFadeOut(entry.labelMarker, FADE_OUT_MS));
        });
      } else if (!sameBasemap && _map) {
        _clearStoryMarkersOnly();
      }

      const mc = window.mapCore || (window.app && window.app.mapCore);
      // Basemap country/city name markers: skip opacity flash when camera barely moves and country fills are unchanged.
      if (mc && !skipFullLabelCrossfade && !skipFillOpacityCrossfade) {
        const countryLabelMarkers = mc.getVisibleCountryLabelMarkers ? mc.getVisibleCountryLabelMarkers() : [];
        const cityLabelMarkers = mc.getVisibleCityLabelMarkers ? mc.getVisibleCityLabelMarkers() : [];
        if (tiltPresetLabelsSnapHiddenEarly) {
          [...countryLabelMarkers, ...cityLabelMarkers].forEach(() => promises.push(Promise.resolve()));
        } else {
          [...countryLabelMarkers, ...cityLabelMarkers].forEach(m => promises.push(animateMarkerOpacity(m, 0, FADE_OUT_MS)));
        }
      }
      if (targetFillKeys.size > 0 && ch && ch._fillLabelMarkers && ch._fillLabelLayer) {
        currentFillKeys.forEach(iso2 => {
          const key = toFillKey(iso2);
          if (!key || targetFillKeys.has(key)) return;
          const m = ch._fillLabelMarkers[iso2];
          if (m && ch._fillLabelLayer.hasLayer(m)) {
            promises.push(tiltPresetLabelsSnapHiddenEarly ? Promise.resolve() : animateMarkerOpacity(m, 0, FADE_OUT_MS));
          }
        });
      } else if (ch && ch._fillLabelMarkers && typeof ch._fillLabelLayer !== 'undefined') {
        Object.values(ch._fillLabelMarkers).forEach(m => {
          if (ch._fillLabelLayer.hasLayer(m)) {
            promises.push(tiltPresetLabelsSnapHiddenEarly ? Promise.resolve() : animateMarkerOpacity(m, 0, FADE_OUT_MS));
          }
        });
      }

      // FILLS city dots + city labels (not the Labels-tab city names): reconcile used to remove these
      // only at fade-in — fade here so they disappear with country fills and fill pills.
      cityIdsToFadeOut.forEach(cid => {
        if (ch && typeof ch.animateCityHighlightFadeOut === 'function') {
          promises.push(ch.animateCityHighlightFadeOut(cid, FADE_OUT_MS));
        }
      });

      await Promise.all(promises);
      if (runId !== _applyRunId) {
        _restoreMapContentVisibility();
        _pendingRemoveStoryMarkers = [];
        return;
      }
      if (sameBasemap && _map && toRemoveMarkers.length > 0) {
        _pendingRemoveStoryMarkers = toRemoveMarkers.slice();
      } else {
        _pendingRemoveStoryMarkers = [];
        if (!sameBasemap && _map) _clearStoryMarkersOnly();
      }
    }

    async function applyFadeInsOnly() {
      if (runId !== _applyRunId) return;
      const ch = window.countryHighlight || _ch;
      const targetFills = Array.isArray(story.fills) ? story.fills : [];
      const targetFillMap = new Map();
      const targetFillKeysSet = new Set();
      targetFills.forEach(f => {
        const iso2 = toFillKey(f.iso);
        if (iso2.length === 2) {
          targetFillMap.set(iso2, f);
          targetFillKeysSet.add(iso2);
        }
      });
      const defOpSkip = (ch && typeof ch._opacity === 'number') ? ch._opacity : 0.55;
      const skipFillOpacityCrossfadeIn = !!(targetFillKeysSet.size > 0 && ch && (
        (minimalOrSameView && fillsAppearanceUnchanged(ch, targetFills, targetFillKeysSet, defOpSkip, !!story.fillWithFlag))
        || (cameraQualifiesForPerFillSkip && shouldSkipAggregateFillCrossfade(ch, targetFills, targetFillKeysSet, defOpSkip))
      ));
      if (ch && !skipFullLabelCrossfade && !skipFillOpacityCrossfadeIn) ch._deferFillLabelPillFadeIn = true;
      try {
      let currentFillKeysLive = ch && ch._highlighted ? Object.keys(ch._highlighted) : [];
      let currentFillKeysNormalized = new Set(currentFillKeysLive.map(k => toFillKey(k)).filter(Boolean));

      if (ch && targetFillKeysSet.size > 0) {
        const defOpIn = (ch && typeof ch._opacity === 'number') ? ch._opacity : 0.55;
        // Same view / short fly: out-fade may be cancelled (fill anim token) or Mapbox paint may lag,
        // leaving the previous preset's colour on an ISO still in _highlighted. Force out → then toAdd.
        const staleFills = targetFills.filter(f => {
          const iso2 = toFillKey(f.iso);
          if (iso2.length !== 2) return false;
          const h = ch._highlighted && ch._highlighted[iso2];
          if (!f || !h || !fillAppearanceDiffers(f, h, defOpIn)) return false;
          if (cameraQualifiesForPerFillSkip && fillCrossfadeRedundant(f, h, defOpIn)) return false;
          return true;
        });
        if (staleFills.length > 0) {
          const outPromises = [];
          staleFills.forEach(f => {
            const iso2 = toFillKey(f.iso);
            if (iso2.length !== 2) return;
            if (typeof ch.animateFillOut === 'function') {
              outPromises.push(ch.animateFillOut(iso2, FADE_OUT_MS));
            } else if (typeof ch._removeHighlight === 'function') {
              ch._removeHighlight(iso2);
            }
          });
          if (outPromises.length > 0) await Promise.all(outPromises);
          if (runId !== _applyRunId) return;
          currentFillKeysLive = ch && ch._highlighted ? Object.keys(ch._highlighted) : [];
          currentFillKeysNormalized = new Set(currentFillKeysLive.map(k => toFillKey(k)).filter(Boolean));
        }

        if (cameraQualifiesForPerFillSkip && ch) {
          targetFills.forEach(f => {
            const iso2 = toFillKey(f.iso);
            if (iso2.length !== 2) return;
            const h = ch._highlighted && ch._highlighted[iso2];
            if (h && fillCrossfadeRedundant(f, h, defOpIn) && fillAppearanceDiffers(f, h, defOpIn)) {
              applyFillFromStoryInPlace(ch, f, iso2);
            }
          });
        }

        const toAdd = targetFills.filter(f => {
          const iso2 = toFillKey(f.iso);
          return iso2.length === 2 && !currentFillKeysNormalized.has(iso2);
        });
        // Changing fills for the same ISO were faded out in applyFadeOutsOnly; they appear only in toAdd here.
        if (toAdd.length > 0) {
          if (typeof ch.animateFillIn === 'function') {
            await Promise.all(toAdd.map(f => {
              const iso2 = toFillKey(f.iso);
              if (iso2.length !== 2 || currentFillKeysNormalized.has(iso2)) return Promise.resolve();
              const opacity = typeof f.opacity === 'number' ? f.opacity : undefined;
              return ch.animateFillIn(iso2, f.name || f.iso, f.color || '#E53935', opacity, f.showLabel !== false, FILL_FADE_IN_MS, false, f);
            }));
            if (runId !== _applyRunId) return;
            if (ch._syncFilledCountryLabelsLayer) ch._syncFilledCountryLabelsLayer();
          } else {
            toAdd.forEach(f => {
              const iso2 = toFillKey(f.iso);
              if (iso2.length !== 2 || currentFillKeysNormalized.has(iso2)) return;
              const opacity = typeof f.opacity === 'number' ? f.opacity : undefined;
              ch.addHighlight(iso2, f.name || f.iso, null, f.color || '#E53935', opacity, f.showLabel !== false, false);
            });
          }
        }
        // Nothing queued for toAdd but targets exist: either all in sync, or highlights still wrong (only sync path is not enough — must animateFillIn).
        if (toAdd.length === 0 && targetFillKeysSet.size > 0) {
          const defOpSync = (ch && typeof ch._opacity === 'number') ? ch._opacity : 0.55;
          const needFadeIn = targetFills.filter(f => {
            const iso2 = toFillKey(f.iso);
            if (iso2.length !== 2) return false;
            const h = ch._highlighted && ch._highlighted[iso2];
            if (!h) return true;
            if (cameraQualifiesForPerFillSkip && fillCrossfadeRedundant(f, h, defOpSync)) return false;
            return fillAppearanceDiffers(f, h, defOpSync);
          });
          if (needFadeIn.length > 0 && typeof ch.animateFillIn === 'function') {
            await Promise.all(needFadeIn.map(f => {
              const iso2 = toFillKey(f.iso);
              if (iso2.length !== 2) return Promise.resolve();
              const opacity = typeof f.opacity === 'number' ? f.opacity : undefined;
              return ch.animateFillIn(iso2, f.name || f.iso, f.color || '#E53935', opacity, f.showLabel !== false, FILL_FADE_IN_MS, false, f);
            }));
            if (runId !== _applyRunId) return;
            if (ch._syncFilledCountryLabelsLayer) ch._syncFilledCountryLabelsLayer();
          } else {
            if (typeof ch._syncVectorCountryFills === 'function') ch._syncVectorCountryFills();
            if (typeof ch._syncFilledCountryLabelsLayer === 'function') ch._syncFilledCountryLabelsLayer();
          }
        }
        // Use live keys — stale currentFillKeysLive (from before toAdd fade-ins) could wrongly animateFillOut
        // countries that were just added, causing a red flash then disappearance.
        const reconcileFillKeys = (ch && ch._highlighted ? Object.keys(ch._highlighted) : []).filter(
          (iso2) => !targetFillKeysSet.has(toFillKey(iso2))
        );
        if (reconcileFillKeys.length > 0) {
          if (typeof ch.animateFillOut === 'function') {
            await Promise.all(reconcileFillKeys.map(iso2 => ch.animateFillOut(iso2, FADE_OUT_MS)));
          } else {
            reconcileFillKeys.forEach(iso2 => ch._removeHighlight(iso2));
          }
        }
        if (ch._refreshList) ch._refreshList();
      } else if (Array.isArray(story.fills) && (ch || _ch)) {
        const highlight = ch || _ch;
        if (typeof highlight.animateFillIn === 'function') {
          await Promise.all(story.fills.map(fill => {
            if (!fill.iso) return Promise.resolve();
            const iso2 = normalizeFillIsoForStory(fill.iso);
            if (iso2.length !== 2) return Promise.resolve();
            const opacity = (typeof fill.opacity === 'number') ? fill.opacity : undefined;
            return highlight.animateFillIn(iso2, fill.name || fill.iso, fill.color || '#E53935', opacity, fill.showLabel !== false, FILL_FADE_IN_MS, false, fill);
          }));
          if (runId !== _applyRunId) return;
          if (highlight._syncFilledCountryLabelsLayer) highlight._syncFilledCountryLabelsLayer();
        } else if (typeof highlight.addHighlight === 'function') {
          story.fills.forEach(fill => {
            if (!fill.iso) return;
            const iso2 = normalizeFillIsoForStory(fill.iso);
            if (iso2.length !== 2) return;
            const opacity = (typeof fill.opacity === 'number') ? fill.opacity : undefined;
            highlight.addHighlight(iso2, fill.name || fill.iso, null, fill.color || '#E53935', opacity, fill.showLabel !== false, false);
          });
        }
      }

      const chForFillLabelOffsets = window.countryHighlight || _ch;
      if (runId === _applyRunId && chForFillLabelOffsets
          && typeof chForFillLabelOffsets.applyCountryFillLabelOffsetsFromStory === 'function'
          && Array.isArray(story.fills) && story.fills.length > 0) {
        chForFillLabelOffsets.applyCountryFillLabelOffsetsFromStory(story.fills);
      }

      const chForCities = window.countryHighlight || _ch;
      if (chForCities && typeof chForCities.reconcileCityFillsFromStory === 'function') {
        if (runId !== _applyRunId) return;
        chForCities.reconcileCityFillsFromStory(Array.isArray(story.cityFills) ? story.cityFills : []);
      }

      const targetMarkerIds = new Set(
        (Array.isArray(story.markers) ? story.markers : [])
          .map(m => (m && m.id != null ? String(m.id) : ''))
          .filter(s => s.length > 0)
      );
      const currentLayers = _getStoryMarkerLayers();
      const currentMarkerIds = new Set(
        currentLayers.map(l => (l._storyMarkerId != null ? String(l._storyMarkerId) : '')).filter(s => s.length > 0)
      );

      if (sameBasemap && _map) {
        const targetMarkersById = new Map(
          (Array.isArray(story.markers) ? story.markers : [])
            .filter((m) => m && m.id != null)
            .map((m) => [String(m.id), m])
        );
        if (targetMarkersById.size > 0) {
          const map = (window.mapCore && window.mapCore.getMap) ? window.mapCore.getMap() : _map;
          _getStoryMarkerLayers().forEach((layer) => {
            const markerId = _markerLayerIdKey(layer);
            if (!markerId || !targetMarkersById.has(markerId)) return;
            const next = targetMarkersById.get(markerId);
            if (!next) return;
            const nextData = { ...next };
            _normalizeSplitMarkerLabelOffsetsInPlace(nextData);
            layer._storyMarkerData = nextData;
            if (next.lat != null && next.lng != null && typeof layer.setLatLng === 'function') {
              try { layer.setLatLng([next.lat, next.lng]); } catch (_) {}
            }
            const entry = _storyMarkerEntries.find((e) => e && e.iconMarker === layer);
            if (entry && entry.labelMarker && map) {
              try { entry.labelMarker.setIcon(_makeLabelOnly(nextData)); } catch (_) {}
              try {
                const ll = _splitLabelLatLngFromIcon(map, [nextData.lat, nextData.lng], nextData);
                entry.labelMarker.setLatLng(ll);
              } catch (_) {}
            }
          });
          syncAppliedStoryMarkersFillGeometryVisibility();
        }
        _storyMarkerLayers.forEach(lm => { if (typeof lm._update === 'function') lm._update(); });
        let reconcileMarkers = _getStoryMarkerLayers().filter(l => {
          const k = _markerLayerIdKey(l);
          return k === '' || !targetMarkerIds.has(k);
        });
        if (!Array.isArray(story.markers) || story.markers.length === 0) {
          reconcileMarkers = _getStoryMarkerLayers();
        } else if (targetMarkerIds.size === 0) {
          // Safety: never strip all markers if id set is empty (bad JSON / race)
          reconcileMarkers = [];
        }
        if (reconcileMarkers.length > 0) {
          const reconcilePromises = [];
          reconcileMarkers.forEach(layer => {
            const k = _markerLayerIdKey(layer);
            if (k && targetMarkerIds.has(k)) return;
            reconcilePromises.push(animateStoryMarkerFadeOut(layer, FADE_OUT_MS));
            const entry = _storyMarkerEntries.find(e => e.iconMarker === layer);
            if (entry && entry.labelMarker) reconcilePromises.push(animateStoryMarkerFadeOut(entry.labelMarker, FADE_OUT_MS));
          });
          await Promise.all(reconcilePromises);
          if (runId !== _applyRunId) return;
          reconcileMarkers.forEach(layer => {
            const k = _markerLayerIdKey(layer);
            if (k && targetMarkerIds.has(k)) return;
            _removeStoryMarkerLayer(layer);
          });
        }
        if (_pendingRemoveStoryMarkers.length > 0) {
          _pendingRemoveStoryMarkers.forEach(layer => _removeStoryMarkerLayer(layer));
          _pendingRemoveStoryMarkers = [];
        }
      }

      const chPreLabelFade = window.countryHighlight || _ch;
      if (chPreLabelFade && typeof chPreLabelFade.cancelPendingVectorFillSync === 'function') {
        chPreLabelFade.cancelPendingVectorFillSync();
        if (typeof chPreLabelFade._syncVectorCountryFills === 'function') chPreLabelFade._syncVectorCountryFills();
      }
      if (chPreLabelFade && typeof chPreLabelFade._syncFilledCountryLabelsLayer === 'function') {
        chPreLabelFade._syncFilledCountryLabelsLayer();
      }

      const mc = window.mapCore || (window.app && window.app.mapCore);
      const chForFillFade = window.countryHighlight || _ch;
      function collectFillLabelFadeTargets() {
        const targets = [];
        const chx = chForFillFade;
        if (!chx || !chx._fillLabelLayer || !chx.map || !chx.map.hasLayer(chx._fillLabelLayer)) return targets;
        Object.values(chx._fillLabelMarkers || {}).forEach((m) => {
          if (m && m._icon && chx._fillLabelLayer.hasLayer(m)) targets.push(m);
        });
        (chx._cityHighlights || []).forEach((c) => {
          if (c && c.showLabel !== false && c.labelMarker && c.labelMarker._icon && chx._fillLabelLayer.hasLayer(c.labelMarker)) {
            targets.push(c.labelMarker);
          }
        });
        return targets;
      }
      /** Pills that were faded out (or created at 0) need fade-in; unchanged pills stay at ~1 and must not flash. */
      function fillLabelMarkerNeedsFadeIn(m) {
        const el = m && m._icon;
        if (!el || !el.style) return false;
        const op = parseFloat(el.style.opacity);
        if (Number.isNaN(op)) return false;
        return op < 0.95;
      }
      const useLabelFadeInMode = mc && typeof mc.setLabelMarkersFadeInMode === 'function' && !skipFullLabelCrossfade && !skipFillOpacityCrossfadeIn;
      if (useLabelFadeInMode) mc.setLabelMarkersFadeInMode(true);
      try {
        if (!skipPresetLabels) _applyLabels(story.labels);
        _reapplyGlobalBasemapLabelOffsets(story && story.labels ? story.labels : null);
        let fillFadeTargets = [];
        if (!skipFullLabelCrossfade && !skipFillOpacityCrossfadeIn) {
          const fillFadeCandidates = collectFillLabelFadeTargets();
          fillFadeTargets = fillFadeCandidates.filter(fillLabelMarkerNeedsFadeIn);
          fillFadeTargets.forEach((m) => {
            try {
              if (m._icon) {
                m._icon.style.transition = 'none';
                m._icon.style.opacity = '0';
              }
            } catch (_) {}
          });
        }
        if (mc) {
          const newCountryMarkers = mc.getVisibleCountryLabelMarkers ? mc.getVisibleCountryLabelMarkers() : [];
          const newCityMarkers = mc.getVisibleCityLabelMarkers ? mc.getVisibleCityLabelMarkers() : [];
          const fadeBasemapNames = !skipFullLabelCrossfade && !skipFillOpacityCrossfadeIn;
          if (fadeBasemapNames) {
            [...newCountryMarkers, ...newCityMarkers].forEach(m => {
              if (m._icon) m._icon.style.opacity = '0';
            });
          }
          const basemapFadePromises = fadeBasemapNames
            ? [
              ...newCountryMarkers.map(m => animateMarkerOpacity(m, 1, LABEL_FADE_IN_MS)),
              ...newCityMarkers.map(m => animateMarkerOpacity(m, 1, LABEL_FADE_IN_MS))
            ]
            : [];
          await Promise.all([
            ...basemapFadePromises,
            ...fillFadeTargets.map(m => animateMarkerOpacity(m, 1, LABEL_FADE_IN_MS))
          ]);
        } else if (fillFadeTargets.length > 0 && runId === _applyRunId) {
          await Promise.all(fillFadeTargets.map(m => animateMarkerOpacity(m, 1, LABEL_FADE_IN_MS)));
        }
      } finally {
        if (mc && typeof mc.setLabelMarkersFadeInMode === 'function') mc.setLabelMarkersFadeInMode(false);
      }

      // Story markers fade in last: fills first, then map/fill labels, then scene markers (School, etc.).
      if (runId === _applyRunId) {
        if (sameBasemap && _map) {
          const toAddMarkers = Array.isArray(story.markers)
            ? story.markers.filter(m => m && !currentMarkerIds.has(String(m.id)))
            : [];
          const primaryInTarget = _getStoryMarkerLayers().filter((layer) => {
            const k = _markerLayerIdKey(layer);
            return k && targetMarkerIds.has(k);
          });
          const fadeInOnePrimaryMarker = (layer) => {
            const entry = _storyMarkerEntries.find((e) => e && e.iconMarker === layer);
            const fps = [animateMarkerOpacity(layer, 1, MARKER_FADE_IN_MS)];
            if (entry && entry.labelMarker) fps.push(animateMarkerOpacity(entry.labelMarker, 1, MARKER_FADE_IN_MS));
            return Promise.all(fps);
          };
          if (toAddMarkers.length > 0) {
            await _loadIconMap();
            if (runId !== _applyRunId) return;
          }
          const map = (window.mapCore && window.mapCore.getMap) ? window.mapCore.getMap() : _map;
          const markersFadeParallel = getPresetMarkersFadeInParallel();
          const pendingMarkerFades = [];
          if (markersFadeParallel) {
            primaryInTarget.forEach((layer) => pendingMarkerFades.push(fadeInOnePrimaryMarker(layer)));
          } else {
            for (let pi = 0; pi < primaryInTarget.length; pi++) {
              await fadeInOnePrimaryMarker(primaryInTarget[pi]);
              syncAppliedStoryMarkersFillGeometryVisibility();
            }
          }
          for (let i = 0; i < toAddMarkers.length; i++) {
              const m = toAddMarkers[i];
              if (m.lat == null || m.lng == null) continue;
              const type = ((m.type || 'location') + '').toLowerCase();
              const useSplit = type !== 'text' && type !== 'arrow';
              if (useSplit) {
                const iconIcon = _makeIconOnly(m);
                const iconMarker = _addStoryMarkerToMap([m.lat, m.lng], iconIcon);
                if (!iconMarker || !map) continue;
                let labelMarker = null;
                if (m.name) {
                  const labelIcon = _makeLabelOnly(m);
                  const labelLatLng = _splitLabelLatLngFromIcon(map, [m.lat, m.lng], m);
                  labelMarker = _addStoryMarkerToMap(labelLatLng, labelIcon);
                }
                _storyMarkerEntries.push({ id: m.id, iconMarker, labelMarker });
                _storyMarkerLayers.push(iconMarker);
                if (_isOnAir()) setAppliedMarkersDraggable(false);
                iconMarker._storyMarkerId = m.id;
                const smData = { ...m };
                _normalizeSplitMarkerLabelOffsetsInPlace(smData);
                iconMarker._storyMarkerData = smData;
                iconMarker.on('drag', syncAppliedStoryMarkersFillGeometryVisibility);
                iconMarker.on('dragend', function() { _onStoryMarkerDragEnd(iconMarker); });
                if (labelMarker) {
                  labelMarker.on('dragstart', function() { labelMarker._smDraggingSplitLabel = true; });
                  labelMarker.on('drag', function() {
                    _constrainSplitLabelDragPosition(labelMarker, iconMarker, map, iconMarker._storyMarkerData);
                    syncAppliedStoryMarkersFillGeometryVisibility();
                  });
                  labelMarker.on('dragend', function() {
                    labelMarker._smDraggingSplitLabel = false;
                    _constrainSplitLabelDragPosition(labelMarker, iconMarker, map, iconMarker._storyMarkerData);
                    _commitSplitLabelOffsetFromDrag(labelMarker, iconMarker, map, iconMarker._storyMarkerData);
                    _afterAppliedStoryMarkerGeometryChange();
                  });
                }
                _wireAppliedStoryMarkerPopup(iconMarker);
                if (typeof iconMarker._update === 'function') iconMarker._update();
                if (iconMarker._icon) iconMarker._icon.style.opacity = '0';
                if (labelMarker && labelMarker._icon) labelMarker._icon.style.opacity = '0';
                const fadePromises = [animateMarkerOpacity(iconMarker, 1, MARKER_FADE_IN_MS)];
                if (labelMarker) fadePromises.push(animateMarkerOpacity(labelMarker, 1, MARKER_FADE_IN_MS));
                const fadeP = Promise.all(fadePromises);
                if (markersFadeParallel) pendingMarkerFades.push(fadeP);
                else {
                  await fadeP;
                  syncAppliedStoryMarkersFillGeometryVisibility();
                }
              } else {
                const icon = _makeIcon(m, false);
                const lm = _addStoryMarkerToMap([m.lat, m.lng], icon);
                if (!lm) continue;
                lm._storyMarkerId = m.id;
                const lmData = { ...m };
                _normalizeSplitMarkerLabelOffsetsInPlace(lmData);
                lm._storyMarkerData = lmData;
                lm.on('dragend', function() { _onStoryMarkerDragEnd(lm); });
                _wireAppliedStoryMarkerPopup(lm);
                _storyMarkerLayers.push(lm);
                if (_isOnAir()) setAppliedMarkersDraggable(false);
                if (typeof lm._update === 'function') lm._update();
                if (lm._icon) lm._icon.style.opacity = '0';
                const fadeP = animateMarkerOpacity(lm, 1, MARKER_FADE_IN_MS);
                if (markersFadeParallel) pendingMarkerFades.push(fadeP);
                else await fadeP;
              }
          }
          if (markersFadeParallel && pendingMarkerFades.length > 0) {
            await Promise.all(pendingMarkerFades);
            if (runId !== _applyRunId) return;
            syncAppliedStoryMarkersFillGeometryVisibility();
          }
          _storyMarkerLayers.forEach(lm => { if (typeof lm._update === 'function') lm._update(); });
        } else if (Array.isArray(story.markers) && story.markers.length > 0 && _map) {
          await _loadIconMap();
          if (runId !== _applyRunId) return;
          const map = (window.mapCore && window.mapCore.getMap) ? window.mapCore.getMap() : _map;
          const toFadeIn = [];
          story.markers.forEach(m => {
            if (m.lat == null || m.lng == null) return;
            const type = ((m.type || 'location') + '').toLowerCase();
            const useSplit = type !== 'text' && type !== 'arrow';
            if (useSplit) {
              const iconIcon = _makeIconOnly(m);
              const iconMarker = _addStoryMarkerToMap([m.lat, m.lng], iconIcon);
              if (!iconMarker || !map) return;
              let labelMarker = null;
              if (m.name) {
                const labelIcon = _makeLabelOnly(m);
                const labelLatLng = _splitLabelLatLngFromIcon(map, [m.lat, m.lng], m);
                labelMarker = _addStoryMarkerToMap(labelLatLng, labelIcon);
              }
              _storyMarkerEntries.push({ id: m.id, iconMarker, labelMarker });
              _storyMarkerLayers.push(iconMarker);
              if (_isOnAir()) setAppliedMarkersDraggable(false);
              iconMarker._storyMarkerId = m.id;
              const smData2 = { ...m };
              _normalizeSplitMarkerLabelOffsetsInPlace(smData2);
              iconMarker._storyMarkerData = smData2;
              iconMarker.on('drag', syncAppliedStoryMarkersFillGeometryVisibility);
              iconMarker.on('dragend', function() { _onStoryMarkerDragEnd(iconMarker); });
              if (labelMarker) {
                labelMarker.on('dragstart', function() { labelMarker._smDraggingSplitLabel = true; });
                labelMarker.on('drag', function() {
                  _constrainSplitLabelDragPosition(labelMarker, iconMarker, map, iconMarker._storyMarkerData);
                  syncAppliedStoryMarkersFillGeometryVisibility();
                });
                labelMarker.on('dragend', function() {
                  labelMarker._smDraggingSplitLabel = false;
                  _constrainSplitLabelDragPosition(labelMarker, iconMarker, map, iconMarker._storyMarkerData);
                  _commitSplitLabelOffsetFromDrag(labelMarker, iconMarker, map, iconMarker._storyMarkerData);
                  _afterAppliedStoryMarkerGeometryChange();
                });
              }
              _wireAppliedStoryMarkerPopup(iconMarker);
              if (iconMarker._icon) iconMarker._icon.style.opacity = '0';
              if (labelMarker && labelMarker._icon) labelMarker._icon.style.opacity = '0';
              toFadeIn.push(iconMarker);
              if (labelMarker) toFadeIn.push(labelMarker);
            } else {
              const icon = _makeIcon(m, false);
              const lm = _addStoryMarkerToMap([m.lat, m.lng], icon);
              if (!lm) return;
              lm._storyMarkerId = m.id;
              const lmData2 = { ...m };
              _normalizeSplitMarkerLabelOffsetsInPlace(lmData2);
              lm._storyMarkerData = lmData2;
              lm.on('dragend', function() { _onStoryMarkerDragEnd(lm); });
              _wireAppliedStoryMarkerPopup(lm);
              _storyMarkerLayers.push(lm);
              if (_isOnAir()) setAppliedMarkersDraggable(false);
              if (lm._icon) lm._icon.style.opacity = '0';
              toFadeIn.push(lm);
            }
          });
          _storyMarkerLayers.forEach(lm => { if (typeof lm._update === 'function') lm._update(); });
          syncAppliedStoryMarkersFillGeometryVisibility();
          if (toFadeIn.length > 0) {
            await Promise.all(toFadeIn.map(l => animateMarkerOpacity(l, 1, MARKER_FADE_IN_MS)));
          }
        }
      }

      } finally {
        if (ch) ch._deferFillLabelPillFadeIn = false;
      }
      if (runId === _applyRunId) {
        const chAfter = window.countryHighlight || _ch;
        if (chAfter && typeof chAfter.cancelPendingVectorFillSync === 'function') {
          chAfter.cancelPendingVectorFillSync();
          if (typeof chAfter._syncVectorCountryFills === 'function') chAfter._syncVectorCountryFills();
        }
        if (chAfter && typeof chAfter._syncFilledCountryLabelsLayer === 'function') {
          chAfter._syncFilledCountryLabelsLayer();
        }
        await _restoreLiveToolbarMarkersFromStory(story, MARKER_FADE_IN_MS, runId);
        _refreshDraftLayerVisibility();
      }
    }

    function invokeTransitionDone() {
      if (runId !== _applyRunId) return;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (runId !== _applyRunId) return;
          _pendingRevealTimer = setTimeout(() => {
            if (runId !== _applyRunId) return;
            if (typeof _pendingTransitionDone === 'function') {
              try { _pendingTransitionDone(); } catch (_) {}
            }
            _pendingTransitionDone = null;
            _pendingRevealTimer = null;
          }, 60);
        });
      });
    }

    // Fade lead (ms): user expects fade-in to begin this long before camera motion ends. Parsed once for fly + same-view paths.
    let leadMs = 250;
    try {
      const v = parseInt(localStorage.getItem('touch_preset_zoomout_fadein_lead_ms'), 10);
      if (Number.isFinite(v)) leadMs = v;
    } catch (_) {}
    leadMs = Number.isFinite(leadMs) ? Math.max(0, leadMs) : 250;
    if (!quickSceneSwitch && sceneTransitionSpeedMult !== 1) {
      leadMs = Math.round(leadMs / sceneTransitionSpeedMult);
    }

    // Fade-out starts when this runs (shortly after fly starts). Fade-in begins when BOTH are true:
    // (1) fade-out finished (or race timeout), and (2) wall time reached flyScheduleT0 + revealDelayMs
    // so “fade lead” is not swallowed by a long fade-out finishing after the camera has already stopped.
    const fadeOutPromise = applyFadeOutsOnly();
    const waitFadeOutOrTimeout = () =>
      Promise.race([
        fadeOutPromise.catch(() => undefined),
        new Promise((resolve) => setTimeout(resolve, Math.max(220, FADE_OUT_MS + 160)))
      ]);

    const scheduleVectorFillResyncs = () => {
      const chSync = window.countryHighlight || _ch;
      if (!Array.isArray(story.fills) || story.fills.length === 0 || !chSync || typeof chSync._syncVectorCountryFills !== 'function') {
        return;
      }
      setTimeout(() => { chSync._syncVectorCountryFills(); }, 100);
      setTimeout(() => { chSync._syncVectorCountryFills(); }, 600);
      const extraMs = Math.min(Math.max(leadMs + 120, 450), 1500);
      if (extraMs > 620) {
        setTimeout(() => { chSync._syncVectorCountryFills(); }, extraMs);
      }
    };

    if (didAnimatedFly) {
      let revealed = false;
      let fadeOutOk = false;
      let flyLeadOk = false;

      const flyMs = Math.max(0, flyDurationMs);
      const scheduleLeadMs = Math.min(leadMs, flyMs);
      const revealAfterFlyMs = Math.max(0, flyMs - scheduleLeadMs);
      const leadOverflowPadMs = (flyMs > 0 && leadMs > flyMs) ? (leadMs - flyMs) : 0;
      const revealDelayMs = revealAfterFlyMs + leadOverflowPadMs;

      const finishRevealChain = () => {
        if (runId !== _applyRunId) return;
        _lastAppliedPresetContentFingerprint = incomingPresetContentFp;
        setAppliedMarkersDraggable(!_isOnAir());
        invokeTransitionDone();
        _refreshSceneMarkersListPanel();
        scheduleVectorFillResyncs();
      };

      const tryRunFadeIn = () => {
        if (revealed || runId !== _applyRunId) return;
        if (!fadeOutOk || !flyLeadOk) return;
        revealed = true;
        if (_pendingRevealTimer) {
          try { clearTimeout(_pendingRevealTimer); } catch (_) {}
          _pendingRevealTimer = null;
        }
        Promise.resolve(applyFadeInsOnly())
          .then(() => {
            if (runId !== _applyRunId) return;
            finishRevealChain();
          })
          .catch(() => {});
      };

      _pendingRevealMoveendHandler = null;
      waitFadeOutOrTimeout().then(() => {
        if (runId !== _applyRunId) return;
        fadeOutOk = true;
        tryRunFadeIn();
      });

      const msToFlyLead =
        flyScheduleT0 > 0
          ? Math.max(0, flyScheduleT0 + revealDelayMs - performance.now())
          : revealDelayMs;
      if (_pendingRevealTimer) {
        try { clearTimeout(_pendingRevealTimer); } catch (_) {}
        _pendingRevealTimer = null;
      }
      _pendingRevealTimer = setTimeout(() => {
        _pendingRevealTimer = null;
        if (runId !== _applyRunId) return;
        flyLeadOk = true;
        tryRunFadeIn();
      }, msToFlyLead);
    } else {
      // No camera fly: give vector layer time to match user fade-lead when fills exist (same-view switches were instant + missing fills).
      const sameViewFillSchedulePadMs = (targetHasFills && leadMs > 0)
        ? Math.min(leadMs, 1200)
        : 0;
      waitFadeOutOrTimeout().then(() => {
        if (runId !== _applyRunId) return;
        if (sameViewFillSchedulePadMs <= 0) return applyFadeInsOnly();
        return new Promise((resolve) => setTimeout(resolve, sameViewFillSchedulePadMs)).then(() => {
          if (runId !== _applyRunId) return;
          return applyFadeInsOnly();
        });
      }).then(() => {
        if (runId !== _applyRunId) return;
        _lastAppliedPresetContentFingerprint = incomingPresetContentFp;
        setAppliedMarkersDraggable(!_isOnAir());
        invokeTransitionDone();
        _refreshSceneMarkersListPanel();
        scheduleVectorFillResyncs();
      }).catch(() => {});
    }

    if (typeof _onChangeCallback === 'function') _onChangeCallback(_activeId, story);
    _syncLiveToolbarMarkersSceneCheckbox();
    const appAfterApply = window.app || window._appInstance;
    if (appAfterApply && typeof appAfterApply._updateSceneEditToolbarLock === 'function') {
      appAfterApply._updateSceneEditToolbarLock();
    }
    return story;
  }

  /** Reset only label visibility and picks UI (for basemap change). Does not clear markers or highlights. */
  function _resetLabelAndPicksStateOnly() {
    const mc = window.mapCore || (window.app && window.app.mapCore);
    if (mc) {
      if (mc.setShowCountryLabels) mc.setShowCountryLabels(false);
      if (mc.setShowCapitals) mc.setShowCapitals(false);
      if (mc.toggleOtherCities) mc.toggleOtherCities(false);
      if (mc.setVisibleCountryNames) mc.setVisibleCountryNames(null);
      if (mc.setVisibleCityNames) mc.setVisibleCityNames(null);
      if (mc.setVisibleCountryRegions) mc.setVisibleCountryRegions(null);
    }
    const app = window._appInstance || window.app;
    if (app) {
      if (app._setCountryPicks) app._setCountryPicks([]);
      if (app._setCityPicks) app._setCityPicks([]);
    }
    ['lcp-show-country', 'lcp-show-capitals', 'lcp-show-cities'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.checked = false;
    });
    document.querySelectorAll('.lcp-region-cb').forEach(cb => { cb.checked = true; });
  }

  function _clearAllPresetState(skipHighlightClear) {
    const ch = window.countryHighlight || _ch;
    if (ch && typeof ch.clearAll === 'function' && !skipHighlightClear) ch.clearAll();
    _clearStoryMarkersOnly();
    _clearLiveToolbarMarkersFromMap();
    _resetLabelAndPicksStateOnly();
  }

  function _applyLabels(labels) {
    if (!labels) return;
    const app = window._appInstance || window.app;
    const mc = window.mapCore || (app && app.mapCore);
    if (app) {
      if (app._setCountryPicks) app._setCountryPicks(labels.countryPicks || []);
      if (app._setCityPicks) app._setCityPicks(labels.cityPicks || []);
    }
    if (mc) {
      if (typeof labels.showCountry === 'boolean' && mc.setShowCountryLabels) mc.setShowCountryLabels(labels.showCountry);
      if (typeof labels.showCapitals === 'boolean' && mc.setShowCapitals) mc.setShowCapitals(labels.showCapitals);
      if (typeof labels.showCities === 'boolean' && mc.toggleOtherCities) mc.toggleOtherCities(labels.showCities);
      if (labels.regions !== undefined && mc.setVisibleCountryRegions) mc.setVisibleCountryRegions(labels.regions && labels.regions.length ? labels.regions : null);
    }
    _syncLabelCheckboxes(labels);
  }

  /** Basemap label pixel nudges are global (touch_basemap_settings); optional legacy preset payload migrates once into LS. */
  function _reapplyGlobalBasemapLabelOffsets(legacyLabels) {
    const app = window._appInstance || window.app;
    if (app && typeof app._reapplyBasemapLabelOffsetsFromStorage === 'function') {
      app._reapplyBasemapLabelOffsetsFromStorage(legacyLabels || null);
    }
  }

  function _syncLabelCheckboxes(labels) {
    // Region checkboxes
    if (Array.isArray(labels.regions)) {
      const regionSet = new Set(labels.regions);
      document.querySelectorAll('.lcp-region-cb').forEach(cb => {
        const id = cb.dataset.regionId || cb.value;
        if (id) cb.checked = regionSet.has(id);
      });
    }
    // Show/hide checkboxes
    const cbMap = {
      'lcp-show-country':  labels.showCountry,
      'lcp-show-capitals': labels.showCapitals,
      'lcp-show-cities':   labels.showCities
    };
    Object.entries(cbMap).forEach(([id, val]) => {
      const el = document.getElementById(id);
      if (el && typeof val === 'boolean') el.checked = val;
    });
  }

  function clearStory() {
    _activeId = null;
    _lastAppliedPresetContentFingerprint = null;
    _showLiveToolbarMarkersEffective = false;
    try {
      window.__touchStoryShowLiveToolbarMarkers = undefined;
    } catch (_) {}
    if (window.storyBundleManager && typeof window.storyBundleManager.invalidateStoryShowLiveToolbarCache === 'function') {
      window.storyBundleManager.invalidateStoryShowLiveToolbarCache();
    }
    _clearStoryMarkersOnly();
    clearDraft();
    _clearLiveToolbarMarkersFromMap();
    _syncLiveToolbarMarkersSceneCheckbox();
  }

  /** Drop active scene/preset id without clearing map layers, fills, or drafts (scene file was deleted). */
  function detachActiveScenePreserveMap() {
    _activeId = null;
    _lastAppliedPresetContentFingerprint = null;
    _showLiveToolbarMarkersEffective = false;
    _syncLiveToolbarMarkersSceneCheckbox();
  }

  // ── Slots ─────────────────────────────────────────────────────────────────
  let _slots = [];   // [{slot:1, storyId:'id', name:'Name'}, ...]

  // ── Legacy home id (unused; quick slots only — no dedicated home scene) ───
  let _homeId = null;

  async function loadHomeDefault() {
    _homeId = null;
    return null;
  }

  function getHomeDefault() {
    return null;
  }

  async function setHomeDefault() {
    _homeId = null;
    return null;
  }

  async function loadSlots() {
    try {
      const visibleSlots = _configuredVisibleSlotCount();
      async function slotsFromFileBundle(activeStoryId) {
        const br = await _storyFetchJson('/api/story-bundles/' + encodeURIComponent(activeStoryId));
        const bundle = br && br.ok && br.data && typeof br.data === 'object' ? br.data : null;
        if (!bundle) return null;
        const quick = bundle && bundle.quickSlots && typeof bundle.quickSlots === 'object' ? bundle.quickSlots : {};
        const sr = await _storyFetchJson('/api/story-bundles/' + encodeURIComponent(activeStoryId) + '/scenes');
        const rows = sr && sr.ok && Array.isArray(sr.data) ? sr.data : [];
        const nameById = {};
        rows.forEach((s) => {
          if (s && s.id) nameById[String(s.id)] = String((s.name && s.name.trim()) || s.id);
        });
        const out = [];
        for (let i = 1; i <= visibleSlots; i++) {
          const sidRaw = quick && quick[String(i)] ? String(quick[String(i)]) : null;
          const sid = sidRaw && nameById[sidRaw] ? sidRaw : null;
          out.push({ slot: i, storyId: sid || null, name: sid ? nameById[sid] : null });
        }
        const allEmpty = out.every((row) => !row || !row.storyId);
        const hadQuickSlotRefs =
          quick &&
          typeof quick === 'object' &&
          Object.keys(quick).some((k) => {
            const v = quick[k];
            return v != null && String(v).trim() !== '';
          });
        // quickSlots pointed at scene ids that are not in this story (e.g. bad duplicate / hand edit).
        if (allEmpty && rows.length && hadQuickSlotRefs) {
          for (let j = 0; j < Math.min(visibleSlots, rows.length); j++) {
            const s = rows[j];
            if (s && s.id) {
              out[j] = {
                slot: j + 1,
                storyId: String(s.id),
                name: String((s.name && s.name.trim()) || s.id)
              };
            }
          }
        }
        return out;
      }
      if (window.__touchStoriesUseDatabase && window.touchBroadcastApi) {
        let bid = String(window.__touchActiveBroadcastId || window.__touchActiveStoryId || '');
        if (!bid) {
          _slots = Array.from({ length: visibleSlots }, (_, i) => ({ slot: i + 1, storyId: null, name: null }));
          return _slots;
        }
        if (bid) {
        const qs = await window.touchBroadcastApi.getQuickSlots(bid);
        const slotMap = (qs.ok && qs.data && typeof qs.data === 'object') ? qs.data : {};
        const sc = await window.touchBroadcastApi.listScenes(bid);
        const nameById = {};
        if (sc.ok && Array.isArray(sc.data)) {
          sc.data.forEach((s) => {
            if (s && s.id) nameById[s.id] = (s.name && String(s.name).trim()) ? String(s.name).trim() : s.id;
          });
        }
        const out = [];
        for (let i = 1; i <= visibleSlots; i++) {
          const sidRaw = slotMap[String(i)] != null && slotMap[String(i)] !== '' ? String(slotMap[String(i)]) : null;
          const sid = sidRaw && nameById[sidRaw] ? sidRaw : null;
          out.push({ slot: i, storyId: sid || null, name: sid ? nameById[sid] : null });
        }
        const allEmpty = out.every((row) => !row || !row.storyId);
        if (allEmpty) {
          try {
            const fileOut = await slotsFromFileBundle(bid);
            if (fileOut && fileOut.length && fileOut.some((row) => row && row.storyId)) {
              _slots = fileOut;
              return _slots;
            }
          } catch (_) {}
        }
        _slots = out;
        return _slots;
        }
      }
      // File mode: derive quick slots from active story bundle (source of truth).
      const activeStoryId = String(window.__touchActiveStoryId || '').trim();
      if (activeStoryId) {
        try {
          const fileOut = await slotsFromFileBundle(activeStoryId);
          if (fileOut && fileOut.length) {
            _slots = fileOut;
            return _slots;
          }
        } catch (_) {
          // fallback to legacy slots endpoint below
        }
      }
      _slots = Array.from({ length: visibleSlots }, (_, i) => ({ slot: i + 1, storyId: null, name: null }));
    } catch (e) { console.warn('[StoryManager] slots load failed:', e.message); _slots = []; }
    return _slots;
  }

  function getSlots() { return _slots; }

  async function assignSlot(slotN, storyId, name) {
    if (!_assertCanWriteOrToast()) return;
    try {
      let storyIdUse = storyId != null && String(storyId).trim() !== '' ? String(storyId).trim() : null;
      let nameUse = name != null && String(name).trim() !== '' ? String(name).trim() : null;
      const n = Math.max(1, parseInt(slotN, 10) || 0);
      if (!n) return;

      if (window.__touchStoriesUseDatabase && window.touchBroadcastApi) {
        const bid = String(window.__touchActiveBroadcastId || window.__touchActiveStoryId || '');
        if (!bid) throw new Error('No active story');
        const qs = await window.touchBroadcastApi.getQuickSlots(bid);
        const slots = (qs.ok && qs.data && typeof qs.data === 'object') ? { ...qs.data } : {};
        const k = String(n);
        if (storyIdUse) slots[k] = String(storyIdUse);
        else delete slots[k];
        const pr = await window.touchBroadcastApi.postQuickSlots(bid, slots);
        if (!pr.ok) throw new Error('HTTP ' + pr.status);
        await loadSlots();
        return;
      }

      const activeStoryId = String(window.__touchActiveStoryId || '').trim();
      if (activeStoryId) {
        const br = await _storyFetchJson('/api/story-bundles/' + encodeURIComponent(activeStoryId));
        const bundle = br && br.ok && br.data && typeof br.data === 'object' ? br.data : null;
        if (!bundle) throw new Error('Story bundle not found');
        if (!bundle.quickSlots || typeof bundle.quickSlots !== 'object') bundle.quickSlots = {};
        const k = String(n);
        if (storyIdUse) {
          Object.keys(bundle.quickSlots).forEach((qk) => {
            if (String(bundle.quickSlots[qk]) === String(storyIdUse) && qk !== k) delete bundle.quickSlots[qk];
          });
          bundle.quickSlots[k] = String(storyIdUse);
        } else {
          delete bundle.quickSlots[k];
        }
        bundle.updatedAt = new Date().toISOString();
        const saveResp = await _storyApiFetch('/api/story-bundles/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bundle)
        });
        if (!saveResp.ok) throw new Error('HTTP ' + saveResp.status);
        if (window.storyBundleManager && typeof window.storyBundleManager.syncLegacySlotsFromBundle === 'function') {
          await window.storyBundleManager.syncLegacySlotsFromBundle(activeStoryId);
        }
        await loadSlots();
        return;
      }

      const resp = await _storyApiFetch('/api/stories/slots/' + n, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ storyId: storyIdUse || null, name: nameUse || null })
      });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      await loadSlots();
    } catch (e) { console.error('[StoryManager] assignSlot failed:', e.message); }
  }

  async function clearSlot(slotN) {
    return assignSlot(slotN, null, null);
  }

  /**
   * Unassign every quick slot and reset to P1–P4 empty placeholders. Does not delete preset JSON files
   * (only `_slots.json` / DB user_slots bulk replace).
   */
  async function clearQuickSlotsToDefault() {
    if (!_assertCanWriteOrToast()) return false;
    try {
      if (window.__touchStoriesUseDatabase && window.__touchActiveBroadcastId && window.touchBroadcastApi) {
        const pr = await window.touchBroadcastApi.postQuickSlots(String(window.__touchActiveBroadcastId), {});
        if (!pr.ok) throw new Error('HTTP ' + pr.status);
        await loadSlots();
        return true;
      }
      const count = 4; // keep in sync with server DEFAULT_SLOTS
      const payload = Array.from({ length: count }, (_, i) => ({
        slot: i + 1,
        storyId: null,
        name: null
      }));
      const resp = await _storyApiFetch('/api/stories/slots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!resp.ok) {
        const t = await resp.text().catch(() => '');
        throw new Error(t || 'HTTP ' + resp.status);
      }
      await loadSlots();
      return true;
    } catch (e) {
      console.error('[StoryManager] clearQuickSlotsToDefault failed:', e.message);
      return false;
    }
  }

  /**
   * Remove the last quick slot button (shrinks slot array), keeping at least minSlots.
   * Returns { ok: boolean, reason?: 'min' }.
   */
  async function removeLastSlot(minSlots) {
    const min = Math.max(1, parseInt(minSlots, 10) || 1);
    try {
      if (!_assertCanWriteOrToast()) return { ok: false };
      let slots = Array.isArray(_slots) ? _slots.slice() : [];
      if (!slots.length) slots = await loadSlots();
      if (!Array.isArray(slots) || slots.length <= min) return { ok: false, reason: 'min' };
      const maxSlot = Math.max(0, ...slots.map((s) => (s && s.slot) || 0));
      if (maxSlot < 1) return { ok: false, reason: 'min' };
      await assignSlot(maxSlot, null, null);
      await loadSlots();
      return { ok: true };
    } catch (e) {
      console.error('[StoryManager] removeLastSlot failed:', e.message);
      return { ok: false };
    }
  }

  function _isOnAir() {
    return document.body.classList.contains('mode-onair');
  }

  /** ON AIR: no edit/delete popups or floating edit box. OFFLINE (Scene panel): restore bindings. */
  function _syncMarkerEditPopupsEnabled(editEnabled) {
    const map = _getMapForStoryMarkers();
    if (!editEnabled) {
      try { if (map) map.closePopup(); } catch (_) {}
      closeEditMarkerBox();
      _storyMarkerLayers.forEach((layer) => {
        if (!layer) return;
        try {
          if (layer._smAppliedPopupOpenHandler) layer.off('popupopen', layer._smAppliedPopupOpenHandler);
          if (layer._smAppliedPopupCloseHandler) layer.off('popupclose', layer._smAppliedPopupCloseHandler);
        } catch (_) {}
        try { if (typeof layer.unbindPopup === 'function') layer.unbindPopup(); } catch (_) {}
      });
      _draftMarkers.forEach((dm) => {
        const leaflet = dm._leaflet;
        if (!leaflet) return;
        try {
          if (leaflet._smDraftPopupOpen) leaflet.off('popupopen', leaflet._smDraftPopupOpen);
          if (leaflet._smDraftPopupClose) leaflet.off('popupclose', leaflet._smDraftPopupClose);
        } catch (_) {}
        try { leaflet.unbindPopup(); } catch (_) {}
      });
      return;
    }
    _storyMarkerLayers.forEach((layer) => {
      if (layer && layer._storyMarkerData) _wireAppliedStoryMarkerPopup(layer);
    });
    _draftMarkers.forEach((dm) => {
      if (!dm._leaflet) return;
      try {
        dm._leaflet.bindPopup(_buildDraftPopupHtml(dm), { className: 'sm-draft-popup', closeButton: true });
      } catch (_) {}
      _bindDraftPopupHandlers(dm);
    });
  }

  /** Add a story marker to the map using same path as toolbar markers (MarkerSystem.addMarkerToMap). */
  function _addStoryMarkerToMap(latLng, icon) {
    const mc = window.mapCore || (window.app && window.app.mapCore);
    if (mc && typeof mc.createStoryHtmlLeafletCompatMarker === 'function') {
      try {
        const c = mc.createStoryHtmlLeafletCompatMarker(latLng, icon, { draggable: true });
        if (c) {
          const map0 = (window.mapCore && window.mapCore.getMap) ? window.mapCore.getMap() : _map;
          if (map0) c.addTo(map0);
          return c;
        }
      } catch (e) {
        console.warn('[StoryManager] Mapbox story marker:', e && e.message ? e.message : e);
      }
    }
    const ms = window.app && typeof window.app.getMarkerSystem === 'function' && window.app.getMarkerSystem();
    if (ms && typeof ms.addMarkerToMap === 'function') {
      return ms.addMarkerToMap(latLng, icon);
    }
    const map = (window.mapCore && window.mapCore.getMap) ? window.mapCore.getMap() : _map;
    if (!map) return null;
    const lm = L.marker(latLng, { icon: icon, draggable: true });
    lm.addTo(map);
    return lm;
  }

  function _removeStoryMarkerFromMap(layer, map) {
    if (!layer) return;
    if (layer._touchMbStoryCompat && typeof layer.remove === 'function') {
      try { layer.remove(); } catch (_) {}
      return;
    }
    if (map && typeof map.hasLayer === 'function' && map.hasLayer(layer)) {
      try { map.removeLayer(layer); } catch (_) {}
    }
  }

  function _storyMarkerLayerOnMap(map, layer) {
    if (!layer || !map) return false;
    if (layer._touchMbStoryCompat) return !!layer._touchMbOnMap;
    return !!map.hasLayer(layer);
  }

  /** Enable or disable dragging on all applied story markers (e.g. disable when ON AIR). */
  function setAppliedMarkersDraggable(enable) {
    const fn = enable ? 'enable' : 'disable';
    _storyMarkerLayers.forEach(layer => {
      if (layer.dragging && typeof layer.dragging[fn] === 'function') {
        try { layer.dragging[fn](); } catch (_) {}
      }
    });
    _storyMarkerEntries.forEach(entry => {
      const lm = entry.labelMarker;
      if (lm && lm.dragging && typeof lm.dragging[fn] === 'function') {
        try { lm.dragging[fn](); } catch (_) {}
      }
    });
    const ch = window.countryHighlight || _ch;
    if (ch && typeof ch.setFillOverlayLabelsDraggable === 'function') {
      try { ch.setFillOverlayLabelsDraggable(!!enable); } catch (_) {}
    }
    const mapCore = window.mapCore || (window.app && window.app.mapCore);
    if (mapCore && typeof mapCore.setBasemapLabelsDraggable === 'function') {
      try { mapCore.setBasemapLabelsDraggable(!!enable); } catch (_) {}
    }
    _syncMarkerEditPopupsEnabled(!!enable);
  }

  /** On pan/zoom, reposition split label markers from icon center + pixel offset (and base below). */
  function _updateStoryMarkerLabels() {
    const map = (window.mapCore && window.mapCore.getMap) ? window.mapCore.getMap() : _map;
    if (!map || _storyMarkerEntries.length === 0) return;
    // During zoom animation Leaflet already transforms marker layers; recomputing pixel-derived
    // lat/lng every frame causes apparent drift. Recompute after zoom settles (moveend).
    if (map._animatingZoom) return;
    _storyMarkerEntries.forEach(entry => {
      if (!entry.labelMarker || !entry.iconMarker) return;
      if (entry.labelMarker._smDraggingSplitLabel) return;
      const data = entry.iconMarker._storyMarkerData || {};
      const iconLatLng = entry.iconMarker.getLatLng();
      entry.labelMarker.setLatLng(_splitLabelLatLngFromIcon(map, iconLatLng, data));
    });
  }

  /** Reposition draft marker labels (split build markers) on pan/zoom. */
  function _updateDraftMarkerLabels() {
    const map = (window.mapCore && window.mapCore.getMap) ? window.mapCore.getMap() : _map;
    if (!map || !_draftLayer) return;
    if (map._animatingZoom) return;
    _draftMarkers.forEach(m => {
      if (!m._labelLeaflet || !m._leaflet || !_draftLayer.hasLayer(m._labelLeaflet)) return;
      if (m._labelLeaflet._smDraggingSplitLabel) return;
      const iconLatLng = m._leaflet.getLatLng();
      m._labelLeaflet.setLatLng(_splitLabelLatLngFromIcon(map, iconLatLng, m));
    });
  }

  function _updateAllMarkerLabels() {
    _updateStoryMarkerLabels();
    _updateDraftMarkerLabels();
  }

  /**
   * Hide applied story marker icons/labels (and draft split markers) when their lat/lng leaves the
   * active country-fill polygon; restore when inside or when no fills. Fill-layer pills are handled in country-highlight.
   * Uses anchor point-in-fill only (not divIcon footprint corners) so large icons or split labels are not
   * incorrectly hidden when the placement is still inside the relevant fill.
   * When zooming back, marker visibility is applied after two animation frames so fill labels show first.
   * Refreshes split-label lat/lng from pixel offsets first so callers (e.g. country-highlight zoom/move) see current geometry.
   * @param {boolean} [fillSuppressWasBeforeOpt] When boolean, caller is country-highlight (suppress state before this pass).
   */
  function syncAppliedStoryMarkersFillGeometryVisibility(fillSuppressWasBeforeOpt) {
    const ch = window.countryHighlight || _ch;
    const invokedFromCountrySync = typeof fillSuppressWasBeforeOpt === 'boolean';
    const wasSuppressedBefore = invokedFromCountrySync
      ? fillSuppressWasBeforeOpt
      : (ch && typeof ch.fillOverlayGeometrySuppressesStoryMarkers === 'function'
        ? !!ch.fillOverlayGeometrySuppressesStoryMarkers()
        : false);

    if (!invokedFromCountrySync && ch && typeof ch.syncFillOverlayLabelsInsideCountryGeometry === 'function') {
      ch._fillOverlaySyncSkipStoryMarkerPass = true;
      try {
        ch.syncFillOverlayLabelsInsideCountryGeometry();
      } finally {
        ch._fillOverlaySyncSkipStoryMarkerPass = false;
      }
    }

    const suppressedNow = ch && typeof ch.fillOverlayGeometrySuppressesStoryMarkers === 'function'
      ? !!ch.fillOverlayGeometrySuppressesStoryMarkers()
      : false;
    const deferReveal = wasSuppressedBefore && !suppressedNow
      && ch && typeof ch.hasActiveCountryFills === 'function' && ch.hasActiveCountryFills();

    const runPass = () => {
      _updateStoryMarkerLabels();
      _updateDraftMarkerLabels();
      const setGeomHidden = (el, hidden) => {
        if (!el) return;
        const chFade = window.countryHighlight;
        if (chFade && typeof chFade.applyFillGeometryVisibilityFade === 'function') {
          chFade.applyFillGeometryVisibilityFade(el, hidden);
          return;
        }
        if (!el.style) return;
        if (hidden) {
          el.style.visibility = 'hidden';
          el.setAttribute('aria-hidden', 'true');
        } else {
          el.style.visibility = '';
          el.removeAttribute('aria-hidden');
        }
      };
      const clearStoryApplied = () => {
        _storyMarkerEntries.forEach((entry) => {
          setGeomHidden(entry.iconMarker && entry.iconMarker._icon, false);
          setGeomHidden(entry.labelMarker && entry.labelMarker._icon, false);
        });
        _storyMarkerLayers.forEach((layer) => setGeomHidden(layer && layer._icon, false));
      };
      const clearDrafts = () => {
        _draftMarkers.forEach((m) => {
          setGeomHidden(m._leaflet && m._leaflet._icon, false);
          setGeomHidden(m._labelLeaflet && m._labelLeaflet._icon, false);
        });
      };
      if (!ch || typeof ch.isOverlayLatLngInsideRelevantFillGeometry !== 'function' || typeof ch.hasActiveCountryFills !== 'function') {
        clearStoryApplied();
        clearDrafts();
        return;
      }
      if (!ch.hasActiveCountryFills()) {
        clearStoryApplied();
        clearDrafts();
        return;
      }
      /** Point-in-fill only (no divIcon corner sampling). Footprint majority hid markers whose anchor was still
       * inside a fill — same class of bug as FILLS country pills on small states (country-highlight). */
      const insideRel = (labelLat, labelLng, anchorLat, anchorLng) =>
        ch.isOverlayLatLngInsideRelevantFillGeometry(labelLat, labelLng, anchorLat, anchorLng);

      const entryIcons = new Set();
      _storyMarkerEntries.forEach((entry) => {
        if (!entry.iconMarker || typeof entry.iconMarker.getLatLng !== 'function') return;
        entryIcons.add(entry.iconMarker);
        const i = entry.iconMarker.getLatLng();
        const iLat = i.lat;
        const iLng = i.lng;
        setGeomHidden(entry.iconMarker._icon, !insideRel(iLat, iLng, iLat, iLng));
        if (entry.labelMarker && typeof entry.labelMarker.getLatLng === 'function') {
          const l = entry.labelMarker.getLatLng();
          setGeomHidden(entry.labelMarker._icon, !insideRel(l.lat, l.lng, iLat, iLng));
        }
      });

      _storyMarkerLayers.forEach((layer) => {
        if (!layer || entryIcons.has(layer) || typeof layer.getLatLng !== 'function') return;
        const p = layer.getLatLng();
        setGeomHidden(layer._icon, !insideRel(p.lat, p.lng, p.lat, p.lng));
      });

      _draftMarkers.forEach((m) => {
        if (!m._leaflet || typeof m._leaflet.getLatLng !== 'function') return;
        const i = m._leaflet.getLatLng();
        const iLat = i.lat;
        const iLng = i.lng;
        setGeomHidden(m._leaflet._icon, !insideRel(iLat, iLng, iLat, iLng));
        if (m._labelLeaflet && typeof m._labelLeaflet.getLatLng === 'function') {
          const l = m._labelLeaflet.getLatLng();
          setGeomHidden(m._labelLeaflet._icon, !insideRel(l.lat, l.lng, iLat, iLng));
        }
      });
    };

    if (deferReveal) {
      requestAnimationFrame(() => {
        requestAnimationFrame(runPass);
      });
      return;
    }
    runPass();
  }

  /** Leaflet markers on map for story + drafts (deduped). */
  function _collectMarkersForMapboxTiltSync() {
    const out = [];
    const seen = new Set();
    const add = (mk) => {
      if (!mk || mk._touchMbStoryCompat || typeof mk.getLatLng !== 'function' || seen.has(mk)) return;
      seen.add(mk);
      out.push(mk);
    };
    _storyMarkerEntries.forEach((e) => {
      add(e.iconMarker);
      add(e.labelMarker);
    });
    _storyMarkerLayers.forEach((layer) => add(layer));
    _draftMarkers.forEach((m) => {
      add(m._leaflet);
      add(m._labelLeaflet);
    });
    return out;
  }

  /** @see mapCore.clearAllMapboxTiltMarkerNudges */
  function clearMapboxTiltMarkerNudge() {
    const mc = window.mapCore || (window.app && window.app.mapCore);
    if (mc && typeof mc.clearAllMapboxTiltMarkerNudges === 'function') mc.clearAllMapboxTiltMarkerNudges();
  }

  /** @see mapCore.syncAllMapboxTiltMarkerNudges */
  function syncMapboxTiltMarkerNudge() {
    const mc = window.mapCore || (window.app && window.app.mapCore);
    if (mc && typeof mc.syncAllMapboxTiltMarkerNudges === 'function') mc.syncAllMapboxTiltMarkerNudges();
  }

  /** Story + draft markers for Mapbox tilt sync (map-core merges with basemap labels, fills, etc.). */
  function collectMarkersForMapboxTiltNudge() {
    return _collectMarkersForMapboxTiltSync();
  }

  /** When a preset apply is superseded (user switched again), restore visibility so the map doesn't stay blank. */
  function _restoreMapContentVisibility() {
    const showIcon = (icon) => {
      if (!icon || !icon.style) return;
      icon.style.transition = 'none';
      icon.style.opacity = '1';
      icon.style.visibility = '';
      icon.removeAttribute('aria-hidden');
    };
    _storyMarkerLayers.forEach(layer => {
      showIcon(layer._icon);
      const shadow = layer._shadow;
      if (shadow && shadow.style) { shadow.style.transition = 'none'; shadow.style.opacity = '1'; }
    });
    _storyMarkerEntries.forEach(entry => {
      showIcon(entry.iconMarker && entry.iconMarker._icon);
      if (entry.labelMarker && entry.labelMarker._icon && entry.labelMarker._icon.style) {
        entry.labelMarker._icon.style.transition = 'none';
        entry.labelMarker._icon.style.opacity = '1';
        entry.labelMarker._icon.style.visibility = '';
        entry.labelMarker._icon.removeAttribute('aria-hidden');
      }
    });
    _draftMarkers.forEach((m) => {
      showIcon(m._leaflet && m._leaflet._icon);
      showIcon(m._labelLeaflet && m._labelLeaflet._icon);
    });
    const mc = window.mapCore || (window.app && window.app.mapCore);
    if (mc) {
      const countryLabels = mc.getVisibleCountryLabelMarkers ? mc.getVisibleCountryLabelMarkers() : [];
      const cityLabels = mc.getVisibleCityLabelMarkers ? mc.getVisibleCityLabelMarkers() : [];
      [...countryLabels, ...cityLabels].forEach(m => {
        if (m && m._icon && m._icon.style) m._icon.style.opacity = '1';
      });
    }
    const ch = window.countryHighlight || _ch;
    if (ch && ch._fillLabelMarkers && ch._fillLabelLayer) {
      Object.values(ch._fillLabelMarkers).forEach(m => {
        if (m && m._icon && m._icon.style && ch._fillLabelLayer.hasLayer(m)) m._icon.style.opacity = '1';
      });
    }
    syncAppliedStoryMarkersFillGeometryVisibility();
  }

  /** Scene panel "Show all markers list" reads getPlacedMarkersList(); refresh after preset apply finishes fading markers. */
  function _refreshSceneMarkersListPanel() {
    const app = window._appInstance || window.app;
    if (app && typeof app._renderMarkersListInPanel === 'function') {
      try { app._renderMarkersListInPanel(); } catch (_) {}
    }
  }

  /** After icon drag or split-label pill drag on an applied preset marker: sync labels, then ONAIR auto-save or OFFLINE dirty. */
  function _afterAppliedStoryMarkerGeometryChange() {
    syncAppliedStoryMarkersFillGeometryVisibility();
    if (document.body.classList.contains('mode-onair') && _activeId) {
      _saveCurrentPresetFromMap();
    } else if (!_isOnAir() && typeof _onDraftChangeCb === 'function') {
      _onDraftChangeCb();
    }
  }

  /** Called when an applied story marker is dragged: update data, labels, and auto-save preset in ONAIR. */
  function _onStoryMarkerDragEnd(markerLayer) {
    const data = markerLayer._storyMarkerData;
    if (data) {
      const pos = markerLayer.getLatLng();
      data.lat = pos.lat;
      data.lng = pos.lng;
      _syncEditMarkerBoxLatLngFields(data);
    }
    _afterAppliedStoryMarkerGeometryChange();
  }

  /** Persist current map state after marker drag; in scene-edit mode this saves the active scene, not legacy presets. */
  async function _saveCurrentPresetFromMap() {
    const hasSceneEditCtx = !!(window.__touchStorySceneEdit && window.__touchStorySceneEdit.sceneId && window.__touchStorySceneEdit.storyId);
    if (window.storyBundleManager && typeof window.storyBundleManager.saveCurrentEditedSceneFromMap === 'function') {
      const sr = await window.storyBundleManager.saveCurrentEditedSceneFromMap();
      if (sr && sr.ok) return;
      if (hasSceneEditCtx) return;
    }
    const story = _list.find(s => s.id === _activeId) || _storyCache.get(_activeId);
    if (!story || !_activeId || !story.name) return;
    try {
      await captureState(story.name, _activeId);
    } catch (e) {
      console.warn('[StoryManager] Auto-save preset after marker move failed:', e.message);
    }
  }

  /** Remove all story markers from the map (same pattern as MarkerSystem: markers added with .addTo(map)). */
  function _clearStoryMarkersOnly() {
    const map = (window.app && window.app.getMarkerSystem && window.app.getMarkerSystem().map) || _map;
    if (!map) return;
    _storyMarkerEntries.forEach(entry => {
      _removeStoryMarkerFromMap(entry.labelMarker, map);
      _removeStoryMarkerFromMap(entry.iconMarker, map);
    });
    _storyMarkerEntries = [];
    _storyMarkerLayers.forEach((l) => {
      _removeStoryMarkerFromMap(l, map);
    });
    _storyMarkerLayers = [];
  }

  /** Remove a single story marker from the map and tracking array. */
  function _removeStoryMarkerLayer(layer) {
    const map = (window.app && window.app.getMarkerSystem && window.app.getMarkerSystem().map) || _map;
    if (!map || !layer) return;
    const entry = _storyMarkerEntries.find(e => e.iconMarker === layer);
    if (entry) {
      _removeStoryMarkerFromMap(entry.labelMarker, map);
      _storyMarkerEntries = _storyMarkerEntries.filter(e => e !== entry);
    }
    _removeStoryMarkerFromMap(layer, map);
    _storyMarkerLayers = _storyMarkerLayers.filter(l => l !== layer);
  }

  /** Layers that are story markers (Build marker panel; same placement as toolbar markers). */
  function _getStoryMarkerLayers() {
    return _storyMarkerLayers.slice();
  }

  // ── Initialize ─────────────────────────────────────────────────────────────
  function initialize(map, countryHighlight, opts) {
    _map  = map;
    _ch   = countryHighlight;
    _onChangeCallback = (opts && opts.onChange)     || null;
    _onDraftChangeCb  = (opts && opts.onDraftChange) || null;
    _storyMarkerLayers = [];  // story markers added with .addTo(_map) like MarkerSystem.placeMarker()
    _storyMarkerEntries = [];
    _draftLayer  = L.layerGroup().addTo(_map);
    _map.on('moveend', syncAppliedStoryMarkersFillGeometryVisibility);
    _map.on('move', _updateAllMarkerLabels);
    _loadIconMap();
    // Right-click add-marker menu removed; markers are managed from the Scene panel (Scene Maker tab).
    if (_contextHandler && _map) {
      try { _map.off('contextmenu', _contextHandler); } catch (_) {}
      _contextHandler = null;
    }
    const existingCtx = document.getElementById('sm-ctx-menu');
    if (existingCtx) existingCtx.remove();
    loadSlots();
    loadHomeDefault();
    _syncLiveToolbarMarkersSceneCheckbox();
    return loadList();
  }

  async function loadList() {
    if (typeof window !== 'undefined' && window.__touchPresetsStartEmpty) {
      _list = [];
      return _list;
    }
    try {
      const { ok, data } = await _storyFetchJson('/api/stories');
      _list = ok && Array.isArray(data) ? data : [];
    } catch (e) { console.warn('[StoryManager] list failed:', e.message); _list = []; }
    return _list;
  }

  function getList()    { return _list; }
  function getActiveId(){ return _activeId; }
  function isPlacing()  { return _placingMarker; }

  function getMarkerLabelDefaults() { return { ..._markerLabelDefaults }; }
  function setMarkerLabelDefaults(updates) {
    if (!updates || typeof updates !== 'object') return;
    if (updates.labelFillColor != null) _markerLabelDefaults.labelFillColor = String(updates.labelFillColor);
    if (updates.labelTextColor != null) _markerLabelDefaults.labelTextColor = String(updates.labelTextColor);
    if (updates.labelSquarer != null) _markerLabelDefaults.labelSquarer = !!updates.labelSquarer;
    if (updates.labelFontSize != null) _markerLabelDefaults.labelFontSize = Math.max(10, Math.min(48, parseInt(updates.labelFontSize, 10) || 12));
    if (updates.labelPosition != null) _markerLabelDefaults.labelPosition = (updates.labelPosition === 'left' || updates.labelPosition === 'right') ? updates.labelPosition : 'below';
    if (updates.labelDistancePx != null) _markerLabelDefaults.labelDistancePx = Math.max(0, Math.min(_getMarkerLabelDragMaxPx(), Number(updates.labelDistancePx) || 0));
    if (updates.iconScale != null) _markerLabelDefaults.iconScale = Math.max(0.75, Math.min(3, Number(updates.iconScale) || 1));
    if (updates.labelBg != null) _markerLabelDefaults.labelBg = !!updates.labelBg;
    if (updates.labelPillPadding != null) _markerLabelDefaults.labelPillPadding = String(updates.labelPillPadding).trim() || '4 8';
    if (updates.iconBgColor != null) _markerLabelDefaults.iconBgColor = String(updates.iconBgColor);
    if (updates.iconBgMode != null) _markerLabelDefaults.iconBgMode = (updates.iconBgMode === 'stroke') ? 'stroke' : 'fill';
    if (updates.iconBorderColor != null) _markerLabelDefaults.iconBorderColor = String(updates.iconBorderColor);
    if (updates.iconBorderWidth != null) _markerLabelDefaults.iconBorderWidth = _iconBorderWidthOrDefault(updates.iconBorderWidth, _markerLabelDefaults.iconBorderWidth);
    if (updates.iconGlyphColor != null) _markerLabelDefaults.iconGlyphColor = String(updates.iconGlyphColor);
    if (updates.graphicsOpacityPct != null) {
      const n = Number(updates.graphicsOpacityPct);
      _markerLabelDefaults.graphicsOpacityPct = Math.max(0, Math.min(100, Number.isFinite(n) ? n : 100));
    }
    if (updates.graphicsOpacityTargets && typeof updates.graphicsOpacityTargets === 'object') {
      const t = updates.graphicsOpacityTargets;
      const prev = (_markerLabelDefaults.graphicsOpacityTargets && typeof _markerLabelDefaults.graphicsOpacityTargets === 'object')
        ? _markerLabelDefaults.graphicsOpacityTargets
        : {};
      _markerLabelDefaults.graphicsOpacityTargets = {
        markers:      t.markers != null ? !!t.markers : !!prev.markers,
        markerLabels: t.markerLabels != null ? !!t.markerLabels : !!prev.markerLabels,
        textLabels:   t.textLabels != null ? !!t.textLabels : !!prev.textLabels,
        country:      t.country != null ? !!t.country : !!prev.country,
        city:         t.city != null ? !!t.city : !!prev.city,
        capital:      t.capital != null ? !!t.capital : !!prev.capital,
        custom:       t.custom != null ? !!t.custom : !!prev.custom
      };
    }
  }

  function getTextLabelDefaults() { return { ..._textLabelDefaults }; }
  /** Restore marker + text-label defaults (Build markers tab) to built-in values. */
  function resetLabelStyleDefaultsToBuiltIn() {
    _markerLabelDefaults = {
      labelFillColor:   '#ffffff',
      labelTextColor:   '#000000',
      labelSquarer:     true,
      labelBg:          true,
      labelFontSize:    14,
      labelPosition:    'below',
      labelDistancePx:  0,
      iconScale:        1.5,
      labelPillPadding: '2 6',
      iconBgColor:      '#ffffff',
      iconBgMode:       'stroke',
      iconBorderColor:  '#000000',
      iconBorderWidth:  0,
      iconGlyphColor:   '#ffffff',
      graphicsOpacityPct: 100,
      graphicsOpacityTargets: {
        markers: true,
        markerLabels: true,
        textLabels: true,
        country: true,
        city: true,
        capital: true,
        custom: true
      }
    };
    _textLabelDefaults = {
      labelFillColor:   '#ffffff',
      labelTextColor:   '#000000',
      labelSquarer:     true,
      labelBg:          true,
      labelFontSize:    14,
      labelPosition:    'below',
      labelPillPadding: '2 6'
    };
    refreshDraftMarkerIcons();
  }
  function setTextLabelDefaults(updates) {
    if (!updates || typeof updates !== 'object') return;
    if (updates.labelFillColor != null) _textLabelDefaults.labelFillColor = String(updates.labelFillColor);
    if (updates.labelTextColor != null) _textLabelDefaults.labelTextColor = String(updates.labelTextColor);
    if (updates.labelSquarer != null) _textLabelDefaults.labelSquarer = !!updates.labelSquarer;
    if (updates.labelFontSize != null) _textLabelDefaults.labelFontSize = Math.max(10, Math.min(48, parseInt(updates.labelFontSize, 10) || 14));
    if (updates.labelPosition != null) _textLabelDefaults.labelPosition = (updates.labelPosition === 'left' || updates.labelPosition === 'right') ? updates.labelPosition : 'below';
    if (updates.labelBg != null) _textLabelDefaults.labelBg = !!updates.labelBg;
    if (updates.labelPillPadding != null) _textLabelDefaults.labelPillPadding = String(updates.labelPillPadding).trim() || '2 6';
  }

  /** Call after changing defaults to refresh all draft markers with new default style (optional). */
  function refreshDraftMarkerIcons() {
    _draftMarkers.forEach(m => {
      if (m._labelLeaflet) {
        if (m._leaflet) m._leaflet.setIcon(_makeIconOnly(m));
        m._labelLeaflet.setIcon(_makeLabelOnly(m));
      } else if (m._leaflet) m._leaflet.setIcon(_makeIcon(m, true));
    });
    _updateDraftMarkerLabels();
    syncAppliedStoryMarkersFillGeometryVisibility();
  }

  /** Rebuild icons for applied text-only markers (e.g. graphics opacity lives on marker defaults, not on m). */
  function refreshAppliedTextMarkerIcons() {
    _storyMarkerLayers.forEach((layer) => {
      const m = layer._storyMarkerData;
      if (!m || ((m.type || '').toLowerCase() !== 'text')) return;
      if (!layer.setIcon) return;
      try { layer.setIcon(_makeIcon(m, false)); } catch (_) {}
    });
    _updateStoryMarkerLabels();
    syncAppliedStoryMarkersFillGeometryVisibility();
  }

  /**
   * Scene Maker tab: marker-row defaults apply to draft markers only in app.js — after applyStory,
   * visible markers live on the map as applied story layers with empty drafts. Push current
   * marker label defaults onto those layers so sliders / colors update the map.
   */
  function applyMarkerLabelDefaultsToAppliedMarkers() {
    const def = _markerLabelDefaults;
    _storyMarkerLayers.forEach((layer) => {
      const m = layer._storyMarkerData;
      if (!m) return;
      const type = ((m.type || 'location') + '').toLowerCase();
      if (type === 'text') return;
      m.fontSize = def.labelFontSize;
      m.labelBg = def.labelBg !== false;
      m.labelFillColor = def.labelFillColor;
      m.labelTextColor = def.labelTextColor;
      m.labelSquarer = def.labelSquarer !== false;
      m.labelPosition = (def.labelPosition === 'left' || def.labelPosition === 'right') ? def.labelPosition : 'below';
      m.iconScale = def.iconScale != null ? def.iconScale : 1;
      m.labelPillPadding = def.labelPillPadding || '4 8';
      m.iconBgColor = def.iconBgColor || '#ffffff';
      m.iconBgMode = def.iconBgMode === 'stroke' ? 'stroke' : 'fill';
      m.iconBorderColor = def.iconBorderColor || '#ffffff';
      m.iconBorderWidth = _iconBorderWidthOrDefault(def.iconBorderWidth, 2);
      m.iconGlyphColor = def.iconGlyphColor || '#ffffff';
      const entry = _storyMarkerEntries.find(e => e.iconMarker === layer);
      if (entry && entry.labelMarker) {
        try { layer.setIcon(_makeIconOnly(m)); } catch (_) {}
        try { entry.labelMarker.setIcon(_makeLabelOnly(m)); } catch (_) {}
      } else if (entry && !entry.labelMarker) {
        try { layer.setIcon(_makeIconOnly(m)); } catch (_) {}
      } else if (layer.setIcon) {
        try { layer.setIcon(_makeIcon(m, false)); } catch (_) {}
      }
    });
    syncAppliedStoryMarkersFillGeometryVisibility();
  }

  function applyTextLabelDefaultsToAppliedMarkers() {
    const def = _textLabelDefaults;
    _storyMarkerLayers.forEach((layer) => {
      const m = layer._storyMarkerData;
      if (!m) return;
      const type = ((m.type || 'location') + '').toLowerCase();
      if (type !== 'text') return;
      m.fontSize = def.labelFontSize;
      m.labelBg = def.labelBg !== false;
      m.labelFillColor = def.labelFillColor;
      m.labelTextColor = def.labelTextColor;
      m.labelSquarer = def.labelSquarer !== false;
      /* Preserve each marker's labelPosition (set by JSON / drag); table no longer edits it. */
      m.labelPillPadding = def.labelPillPadding || '2 6';
      if (layer.setIcon) {
        try { layer.setIcon(_makeIcon(m, false)); } catch (_) {}
      }
    });
    syncAppliedStoryMarkersFillGeometryVisibility();
  }

  return {
    initialize, loadList, getList, getActiveId,
    getLastSaveError,
    setCanWritePresets, canWritePresets,
    showAuthRequiredToast: _showAuthRequiredToast,
    getPresetFlyDurationSeconds,
    getPresetFlyVariableSpeedMultiplier,
    getPresetSceneTransitionSpeedMult,
    getPresetTransitionFadeOutMs,
    getPresetTransitionFadeInMs,
    applyStory, clearStory, detachActiveScenePreserveMap, setAppliedMarkersDraggable,
    showLiveToolbarMarkersEffective, setShowLiveToolbarMarkersFromUi, syncLiveToolbarMarkersSceneCheckbox: _syncLiveToolbarMarkersSceneCheckbox,
    captureState, buildStoryPayload, buildFreshEmptyStoryPayload, setStoryCacheEntry, invalidateStoryCache,
    deleteStory, deleteAllStories, promotePresetFromStory,
    loadSlots, getSlots, assignSlot, clearSlot, clearQuickSlotsToDefault, removeLastSlot,
    loadHomeDefault, getHomeDefault, setHomeDefault,
    startAddMarker, stopAddMarker, isPlacing,
    addDraftMarker, updateDraftMarker, removeDraftMarker, clearDraft, clearAllMarkers, getDraftMarkers, getAllMarkerLatLngs, getPlacedMarkersList, removePlacedMarker,
    showMarkerForm: _showMarkerForm,
    showTextLabelForm: _showTextLabelForm,
    getMarkerLabelDefaults, setMarkerLabelDefaults, getTextLabelDefaults, setTextLabelDefaults, resetLabelStyleDefaultsToBuiltIn, refreshDraftMarkerIcons, refreshAppliedTextMarkerIcons,
    applyMarkerLabelDefaultsToAppliedMarkers, applyTextLabelDefaultsToAppliedMarkers,
    syncAppliedStoryMarkersFillGeometryVisibility,
    syncMapboxTiltMarkerNudge, clearMapboxTiltMarkerNudge, collectMarkersForMapboxTiltNudge,
    openEditMarkerBox, closeEditMarkerBox, setMarkersTabActive,
    TYPE_NAMES, BUILT_IN
  };
})();

window.storyManager = StoryManager;
if (typeof module !== 'undefined') module.exports = StoryManager;
