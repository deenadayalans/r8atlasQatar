// ===== PATH ANIMATIONS MODULE - LIGHTWEIGHT =====
// Clean, efficient path animation system for moving objects along drawn paths
//
// 📋 DOCUMENTATION: See /documentation/MARKER_SYSTEM_ARCHITECTURE.md
// 🎯 MARKER ALIGNMENT: Configuration structure aligned with normal markers for future 
//    animated WebP sprite sheet support (grid, frames, duration, anchor, pauseDuration)
// ⚠️  IMPORTANT: Update documentation when modifying animation configurations,
//     asset paths, or the animation generation process.

// Helper: read a value from TOUCH_CONFIG with a hardcoded fallback.
function _cfg(path, fallback) {
  try {
    return path.split('.').reduce((o, k) => o[k], window.TOUCH_CONFIG) ?? fallback;
  } catch (_) {
    return fallback;
  }
}

// Debug style — solid orange line, fully opaque.
// Used when the debug panel path toggle is ON.
function _debugLineStyle() {
  return {
    color:        '#ff6600',
    weight:       5,
    opacity:      0.8,
    dashArray:    null,
    smoothFactor: 1.5,
    noClip:       false,
    className:    ''
  };
}

// Tube / ghost style — colourless, semi-transparent, softly blurred.
// Used when the debug panel path toggle is OFF.
// Values are driven from config.js → pathLine so they can be tuned
// without touching this file.
function _tubeStyle() {
  const weight  = _cfg('pathLine.weight',  6);
  const opacity = _cfg('pathLine.opacity', 0.12);
  const blur    = _cfg('pathLine.blur',    4);
  return {
    color:        '#ffffff',
    weight,
    opacity,
    lineCap:      'round',
    lineJoin:     'round',
    smoothFactor: _cfg('pathLine.tubeSmoothFactor', 1.5),
    className:    'anim-path-tube',
    _glowFilter:  `blur(${blur}px)`
  };
}

/** Leaflet SVG path, or GL-projected overlay <path> when globe/tilt sync is active. */
function _polylineGlOrLeafletPathEl(polyline) {
  if (!polyline) return null;
  if (polyline._touchGlPathSvg && polyline._touchGlPathSvg.parentNode) return polyline._touchGlPathSvg;
  return polyline.getElement && polyline.getElement();
}

// Apply / remove the blur filter on the underlying SVG <path> element.
function _applyTubeGlow(polyline, enable) {
  try {
    const el = _polylineGlOrLeafletPathEl(polyline);
    if (!el) return;
    el.style.filter = enable ? (polyline.options._glowFilter || '') : '';
  } catch (_) {}
}

// Contrail dash motion is driven in JS (rAF), not CSS @keyframes: Leaflet calls
// setLatLngs every animation tick, which resets CSS animations on the SVG path.
function _trailLineDomPathEl(trailLine) {
  return _polylineGlOrLeafletPathEl(trailLine);
}

function _contrailDashPeriodPx(trailLine) {
  const el = _trailLineDomPathEl(trailLine);
  if (!el) return 50;
  try {
    const cs = getComputedStyle(el);
    const dash = parseFloat(cs.getPropertyValue('--contrail-dash')) || 34;
    const gap = parseFloat(cs.getPropertyValue('--contrail-gap')) || 16;
    return Math.max(1, dash + gap);
  } catch (_) {
    return 50;
  }
}

function _contrailFlowPps() {
  let pps = Number(_cfg('pathLine.contrailFlowPps', 120));
  if (!Number.isFinite(pps) || pps <= 0) pps = 120;
  try {
    if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) {
      pps *= 0.35;
    }
  } catch (_) {}
  return pps;
}

function _stopContrailDashMotion(trailLine) {
  if (!trailLine) return;
  trailLine._contrailDashStop = true;
  if (trailLine._contrailRaf != null) {
    cancelAnimationFrame(trailLine._contrailRaf);
    trailLine._contrailRaf = null;
  }
  try {
    const el = _trailLineDomPathEl(trailLine);
    if (el) el.style.strokeDashoffset = '';
  } catch (_) {}
}

function _startContrailDashMotion(trailLine) {
  if (!trailLine) return;
  _stopContrailDashMotion(trailLine);
  trailLine._contrailDashStop = false;
  const t0 = performance.now();
  const tick = () => {
    if (trailLine._contrailDashStop) return;
    if (!trailLine._map) return;
    const el = _trailLineDomPathEl(trailLine);
    if (!el) {
      trailLine._contrailRaf = requestAnimationFrame(tick);
      return;
    }
    const period = _contrailDashPeriodPx(trailLine);
    const pps = _contrailFlowPps();
    const travel = ((performance.now() - t0) / 1000) * pps;
    const off = travel - Math.floor(travel / period) * period;
    el.style.strokeDashoffset = String(-off);
    trailLine._contrailRaf = requestAnimationFrame(tick);
  };
  trailLine._contrailRaf = requestAnimationFrame(tick);
}

// Flowing directional trail — white dashes that scroll forward along the path,
// making the direction of flight readable at a glance.
// Uses the same blur glow as the tube style.
function _trailFlowStyle() {
  const weight = _cfg('pathLine.weight', 6);
  const blur   = _cfg('pathLine.blur',   4);
  return {
    color:        '#ffffff',
    weight:       weight + 1,
    opacity:      0.3,
    lineCap:      'round',
    lineJoin:     'round',
    smoothFactor: _cfg('pathLine.trailSmoothFactor', 1.75),
    className:    'anim-path-tube anim-path-flow',
    _glowFilter:  `blur(${blur}px)`
  };
}

// Faded orange — used both while drawing (debug OFF) and as the "ahead"
// (unflown) portion of the path once the jet starts moving.
// Slightly thicker + more opaque than the white trail so it reads as
// "the route still to travel" without dominating the map.
function _aheadLineStyle() {
  const weight = _cfg('pathLine.weight', 6);
  const blur   = _cfg('pathLine.blur',   4);
  return {
    color:        '#ff8844',
    weight:       weight + 2,
    opacity:      0.28,
    lineCap:      'round',
    lineJoin:     'round',
    smoothFactor: _cfg('pathLine.aheadSmoothFactor', 1.5),
    className:    'anim-path-tube',
    _glowFilter:  `blur(${blur}px)`
  };
}

class AnimationSystem {
  constructor(mapCore) {
    this.mapCore = mapCore;
    this.map = mapCore.getMap();
    this.currentAnimationType = null;
    this.animationPath = [];
    this.currentAnimationLine = null;
    this.activeAnimations = [];
    this._trailLines      = []; // tracks all white contrail polylines for cleanup
    this._impactFxMarkers = []; // missile impact FX markers, keyed by group id
    this._airstrikeEndIdx          = -1;   // airstrike: drawn endpoint B (100%)
    this._airstrikeDropIdx         = -1;   // airstrike: 70% — where missile appears
    this._airstrikeDropTriggerIdx  = -1;   // airstrike: 80% — when jet crosses this, missile spawns
    this._airstrikeMissileMarker   = null;
    this._airstrikeDropped         = false; // guard — missile spawned only once
    this._airstrikeExploded        = false;
    
    // Initialize smooth interpolation
    this.optimizedSmoother = new OptimizedSmoothPath(); // Optimized smoother
    
    // Debug features
    this.debugPointMarkers = [];
    this.debugPointGroups = []; // Store debug point groups per path like drawnPaths
    // Read initial debug state from config (defaults to false = broadcast mode)
    const startDebug = _cfg('debugMode', false);
    this.showDebugPoints = startDebug;
    if (_cfg('pathAnimations.mapDebugToggle', false)) {
      this.createDebugToggle();
    }
    
    // State management
    this._isInitialized = false;
    this._isDrawing = false;
    this._eventListenersActive = false;
    this._touchListenersActive = false; // Track touch-specific listeners
    this._pathsVisible = _cfg('debugMode', false); // Track path visibility for debug
    this.drawnPaths = []; // Store all drawn paths for show/hide
    this.debugPointMarkers = []; // Track debug point markers
    
    // Drawing optimization (similar to telestration)
    this.lastDrawTime = 0;
    this.lastTouchTime = 0;
    
    // Zoom-relative scaling for path animation markers (jet, missile, airstrike, vessels)
    this._bindPathAnimationZoomScaleListener();

    // Mapbox GL–projected SVG paths when globe or pitch breaks flat Leaflet polylines
    this._glPathSvgRoot = null;
    this._glPathPolylines = new Set();
    
    // Animation configurations - aligned with normal markers structure for future sprite sheet support
    this.ANIMATION_CONFIGS = {
      jet: {
        file: 'assets/onmap_assets/4_pathanimmarkers/1_jet.webp',
        grid: { rows: 1, cols: 1 },
        frames: 1,
        duration: 0,
        displaySize: 98,
        anchor: null,
        pauseDuration: 0,
        // Values read from src/js/config.js (TOUCH_CONFIG.pathAnimations.jet)
        get loop()          { return _cfg('pathAnimations.jet.loop',          false); },
        get closedLoop()    { return _cfg('pathAnimations.jet.closedLoop',    true);  },
        get fade()          { return _cfg('pathAnimations.jet.fade',          false); },
        get scale()         { return _cfg('pathAnimations.jet.scale',         false); },
        get speed()         { return _cfg('pathAnimations.jet.speed',         2);     },
        get loopDelay()     { return _cfg('pathAnimations.jet.loopDelay',     2000);  },
        get loopFadeOut()   { return _cfg('pathAnimations.jet.loopFadeOut',   20);    },
        get loopFadeIn()    { return _cfg('pathAnimations.jet.loopFadeIn',    20);    },
        get loopScaleOut()  { return _cfg('pathAnimations.jet.loopScaleOut',  20);    },
        get loopScaleIn()   { return _cfg('pathAnimations.jet.loopScaleIn',   20);    },
        shadow: { enabled: true, distance: 60, opacity: 0.4, blur: 2 }
      },
      missile: {
        file: 'assets/onmap_assets/4_pathanimmarkers/2_missile.webp',
        grid: { rows: 1, cols: 1 },
        frames: 1,
        duration: 0,
        displaySize: 120,
        anchor: null,
        pauseDuration: 0,
        // Values read from src/js/config.js (TOUCH_CONFIG.pathAnimations.missile)
        get loop()          { return _cfg('pathAnimations.missile.loop',          true);  },
        get closedLoop()    { return _cfg('pathAnimations.missile.closedLoop',    true);  },
        get fade()          { return _cfg('pathAnimations.missile.fade',          true);  },
        get scale()         { return _cfg('pathAnimations.missile.scale',         true);  },
        get speed()         { return _cfg('pathAnimations.missile.speed',         4);     },
        get loopDelay()     { return _cfg('pathAnimations.missile.loopDelay',     2000);  },
        get loopFadeOut()   { return _cfg('pathAnimations.missile.loopFadeOut',   20);    },
        get loopFadeIn()    { return _cfg('pathAnimations.missile.loopFadeIn',    20);    },
        get loopScaleOut()  { return _cfg('pathAnimations.missile.loopScaleOut',  20);    },
        get loopScaleIn()   { return _cfg('pathAnimations.missile.loopScaleIn',   20);    },
        shadow: { enabled: true, distance: 30, opacity: 0.7, blur: 3 }
      },
      airstrike: {
        // Jet makes a single pass (A→B), drops a bomb at B, flies past and fades.
        // Loops by default — each pass repeats after loopDelay ms.
        // Tweak via config.js → pathAnimations.airstrike.*
        file: 'assets/onmap_assets/4_pathanimmarkers/3_airstrike.webp',
        grid: { rows: 1, cols: 1 },
        frames: 1,
        duration: 0,
        displaySize: 98,
        anchor: null,
        pauseDuration: 0,
        closedLoop:   false,
        fade:         true,
        scale:        true,
        loopFadeOut:  30,
        loopFadeIn:   0,
        loopScaleOut: 30,
        loopScaleIn:  0,
        shadow: { enabled: true, distance: 60, opacity: 0.4, blur: 2 },
        get loop()      { return _cfg('pathAnimations.airstrike.loop',      true);  },
        get loopDelay() { return _cfg('pathAnimations.airstrike.loopDelay', 3000);  },
        get speed()     { return _cfg('pathAnimations.airstrike.speed',     3.5);   },
        /** Fixed ms for bomb scale-down (2→0); same for all path lengths so fall speed is consistent. */
        get bombFallMs() {
          const v = _cfg('pathAnimations.airstrike.bombFallMs', 800);
          const n = Number(v);
          return Number.isFinite(n) ? Math.max(350, Math.min(5000, n)) : 800;
        }
      },
      // Vessels: on-map sprite follows path (WebP). Picker thumbnails = toolbar SVGs (toolbar.css).
      vessel_war: {
        file: 'assets/onmap_assets/4_pathanimmarkers/4_vessels/1v_war.webp',
        grid: { rows: 1, cols: 1 },
        frames: 1,
        duration: 0,
        displaySize: 98,
        anchor: null,
        pauseDuration: 0,
        closedLoop: false,
        fade: false,
        scale: false,
        loop: false,
        loopDelay: 2000,
        speed: 0.2,
        shadow: { enabled: true, distance: 10, opacity: 0.6, blur: 2 }
      },
      vessel_cargo: {
        file: 'assets/onmap_assets/4_pathanimmarkers/4_vessels/2v_cargo.webp',
        grid: { rows: 1, cols: 1 },
        frames: 1,
        duration: 0,
        displaySize: 120,
        anchor: null,
        pauseDuration: 0,
        closedLoop: false,
        fade: false,
        scale: false,
        loop: false,
        loopDelay: 2000,
        speed: 0.15,
        shadow: { enabled: true, distance: 10, opacity: 0.6, blur: 2 }
      },
      vessel_oil: {
        file: 'assets/onmap_assets/4_pathanimmarkers/4_vessels/3v_oil.webp',
        grid: { rows: 1, cols: 1 },
        frames: 1,
        duration: 0,
        displaySize: 120,
        anchor: null,
        pauseDuration: 0,
        closedLoop: false,
        fade: false,
        scale: false,
        loop: false,
        loopDelay: 2000,
        speed: 0.1,
        shadow: { enabled: true, distance: 10, opacity: 0.6, blur: 2 }
      },
      vessel_jetcarrier: {
        file: 'assets/onmap_assets/4_pathanimmarkers/4_vessels/4v_jetcarrier.webp',
        grid: { rows: 1, cols: 1 },
        frames: 1,
        duration: 0,
        displaySize: 120,
        anchor: null,
        pauseDuration: 0,
        closedLoop: false,
        fade: false,
        scale: false,
        loop: false,
        loopDelay: 2000,
        speed: 0.12,
        shadow: { enabled: true, distance: 10, opacity: 0.6, blur: 2 }
      },
      vessel_navyboat: {
        file: 'assets/onmap_assets/4_pathanimmarkers/4_vessels/5v_navyboat.webp',
        grid: { rows: 1, cols: 1 },
        frames: 1,
        duration: 0,
        displaySize: 56,
        anchor: null,
        pauseDuration: 0,
        closedLoop: false,
        fade: false,
        scale: false,
        loop: false,
        loopDelay: 2000,
        speed: 0.22,
        shadow: { enabled: true, distance: 10, opacity: 0.6, blur: 2 }
      }
    };

    this.setupEventHandlers();
    this._isInitialized = true;
    
    // Debug helpers
    window.debugAnimations = () => this.debugInfo();
  }

  debugInfo() {
    if (!window.logger || !window.logger.enabled) {
      console.log('🎬 Debug logging is disabled. Enable it in the debug panel to see animation system status.');
      return;
    }
    
    window.logger.log('🎬 Animation System Status:', 'animation');
    window.logger.log('- Active Animations: ' + this.activeAnimations.length, 'animation');
    window.logger.log('- Drawn Paths: ' + this.drawnPaths.length, 'animation');
    window.logger.log('- Current Type: ' + this.currentAnimationType, 'animation');
    window.logger.log('- Path Points: ' + this.animationPath.length, 'animation');
    window.logger.log('- Drawing Active: ' + this._isDrawing, 'animation');
    window.logger.log('- Paths Visible: ' + this._pathsVisible, 'animation');
  }

  setupEventHandlers() {
    if (!this.map || this._eventListenersActive) return;
    
    // Setup mouse events for click-and-drag behavior
    this.map.on('mousedown', this.onPathStart.bind(this));
    this.map.on('mousemove', this.onPathMove.bind(this));
    this.map.on('mouseup', this.onPathEnd.bind(this));
    
    this._eventListenersActive = true;
    // Touch events will be added/removed dynamically when tools are activated
  }

  addTouchEventListeners() {
    if (this._touchListenersActive) return;
    
    const mapContainer = this.map.getContainer();
    // Store bound functions for proper removal later
    this._boundTouchStart = (e) => this.handleTouchStart(e);
    this._boundTouchMove = (e) => this.handleTouchMove(e);
    this._boundTouchEnd = (e) => this.handleTouchEnd(e);
    
    // Non-passive listeners so we can preventDefault when needed
    mapContainer.addEventListener('touchstart', this._boundTouchStart, { passive: false });
    mapContainer.addEventListener('touchmove', this._boundTouchMove, { passive: false });
    mapContainer.addEventListener('touchend', this._boundTouchEnd, { passive: false });
    
    this._touchListenersActive = true;
    window.logger && window.logger.log('🎬 Touch event listeners activated for animation drawing', 'animation');
  }

  removeTouchEventListeners() {
    if (!this._touchListenersActive) return;
    
    const mapContainer = this.map.getContainer();
    if (this._boundTouchStart) {
      mapContainer.removeEventListener('touchstart', this._boundTouchStart);
      mapContainer.removeEventListener('touchmove', this._boundTouchMove);
      mapContainer.removeEventListener('touchend', this._boundTouchEnd);
    }
    
    this._touchListenersActive = false;
    this._boundTouchStart = null;
    this._boundTouchMove = null;
    this._boundTouchEnd = null;
    window.logger && window.logger.log('🎬 Touch event listeners deactivated for performance', 'animation');
  }

  _bindPathAnimationZoomScaleListener() {
    if (!this.map) return;
    this.map.on('zoomend', () => this._updatePathAnimationMarkerScales());
  }

  _applyPathAnimationMarkerScale(marker) {
    if (!marker || !marker._pathAnimationScaleWithZoom) return;
    const el = typeof marker.getElement === 'function' ? marker.getElement() : null;
    if (!el) return;
    const zoom = this.map.getZoom();
    const refZoom = typeof marker._placementZoom === 'number' ? marker._placementZoom : zoom;
    let scale = Math.pow(2, zoom - refZoom);
    scale = Math.max(0.15, Math.min(4, scale));
    const anchor = marker._iconAnchor || [0, 0];
    el.style.transformOrigin = `${anchor[0]}px ${anchor[1]}px`;
    el.style.transform = `scale(${scale.toFixed(4)})`;
  }

  _updatePathAnimationMarkerScales() {
    const drawings = this.mapCore.getDrawings && this.mapCore.getDrawings();
    if (!drawings || !drawings.length) return;
    for (let i = 0; i < drawings.length; i++) {
      const m = drawings[i];
      if (m && m._pathAnimationScaleWithZoom) this._applyPathAnimationMarkerScale(m);
    }
  }

  setAnimationType(type) {
    if (!this._isInitialized) return;
    
    // Deactivate current animation if switching
    if (this.currentAnimationType === type || type === null) {
      this.deactivate();
      return;
    }
    
    // Validate animation type
    if (!this.ANIMATION_CONFIGS[type]) {
      window.logger && window.logger.error('🎬 Unknown animation type: ' + type, 'animation');
      return;
    }
    
    // CRITICAL: Properly deactivate other tools and disable their event handlers
    if (window.app) {
      const telTools = window.app.getTelestrationTools();
      if (telTools) {
        window.logger && window.logger.log(`🎬 Before animation activation - telestration currentTool was: ${telTools.currentTool}`, 'animation');
        // Directly set currentTool to null to deactivate (without calling setTool which re-enables dragging)
        telTools.currentTool = null;
        // Clear any active drawing
        if (telTools.clearActiveDrawing) {
          telTools.clearActiveDrawing();
        }
        // Clear telestration button states manually
        document.querySelectorAll('[id^="tool-"]').forEach(btn => {
          btn.classList.remove('active');
        });
        window.logger && window.logger.log('🎬 Telestration tool set to null and all tool buttons cleared', 'animation');
      }
      
      const markers = window.app.getMarkerSystem();
      if (markers) {
        // Clear active marker to deactivate marker buttons
        markers.clearActiveMarker();
      }
    }
    
    // Disable ALL map interactions while animation mode is active
    // This prevents ANY map manipulation when drawing animation paths
    this.map.dragging.disable();
    this.map.scrollWheelZoom.disable();
    this.map.doubleClickZoom.disable();
    this.map.boxZoom.disable();
    this.map.keyboard.disable();
    
    this.currentAnimationType = type;
    this.animationPath = [];
    this.updateButtonStates(type);
    
    // Add touch event listeners now that we have an active animation type
    this.addTouchEventListeners();
    
    window.logger && window.logger.log(`✅ Animation type set to: ${type} - Map dragging disabled for path drawing`, 'animation');
  }

  updateButtonStates(activeType) {
    // Only clear animation button states - let other systems handle their own buttons
    document.querySelectorAll('[id^="anim-"]').forEach(btn => {
      btn.classList.remove('active');
    });
    
    // Activate the selected animation button if specified
    if (activeType) {
      const btnType = String(activeType).startsWith('vessel_') ? 'vessel' : activeType;
      const activeButton = document.querySelector(`#anim-${btnType}`);
      if (activeButton) activeButton.classList.add('active');
    }
  }

  onPathStart(e) {
    // Only handle mouse events when animation system is active
    if (!this.currentAnimationType) {
      window.logger && window.logger.log('🎬 onPathStart ignored - no animation type active', 'animation');
      return;
    }
    
    window.logger && window.logger.log(`🎬 onPathStart triggered with animation type: ${this.currentAnimationType}`, 'animation');
    
    // Prevent default behavior
    if (e.originalEvent) {
      e.originalEvent.preventDefault();
      e.originalEvent.stopPropagation();
    }
    
    const latlng = e.latlng;
    if (!this.isValidLatLng(latlng)) return;
    
    if (!this._isDrawing) {
      // Start new path
      this._isDrawing = true;
      this.animationPath = [latlng];
      
      // Disable map interactions during drawing (already disabled on tool activation)
      this.disableMapInteractions();
      
      // Debug ON  → solid orange while drawing.
      // Debug OFF → faded orange ahead-style while drawing; becomes the
      //             split ahead/trail contrail once the jet starts.
      const mouseLineStyle = this._pathsVisible ? _debugLineStyle() : _aheadLineStyle();
      this.currentAnimationLine = L.polyline([latlng], mouseLineStyle).addTo(this.map);
      this._registerGlPathPoly(this.currentAnimationLine);
      if (!this._pathsVisible) _applyTubeGlow(this.currentAnimationLine, true);
      window.logger && window.logger.log('🎬 Started drawing animation path (mouse)', 'animation');
    }
  }

  onPathMove(e) {
    if (!this._isDrawing || !this.currentAnimationLine) return;
    
    // Prevent default behavior
    if (e.originalEvent) {
      e.originalEvent.preventDefault();
      e.originalEvent.stopPropagation();
    }
    
    const latlng = e.latlng;
    if (!this.isValidLatLng(latlng)) return;
    
    // Apply drawing throttling similar to telestration
    const now = Date.now();
    if (now - this.lastDrawTime < this.getDrawThrottle()) return;
    this.lastDrawTime = now;
    
    // Skip points that are too close together (distance filtering)
    if (this.animationPath.length > 0) {
      const lastPoint = this.animationPath[this.animationPath.length - 1];
      const distance = this.map.distance(lastPoint, latlng);
      const zoom = this.map.getZoom();
      
      // MINIMAL filtering - capture almost all points to preserve curves
      const minDistance = 2; // Only skip if < 2 meters (capture everything!)
      if (distance < minDistance) return;
    }
    
    // Update preview line
    this.animationPath.push(latlng);
    this.currentAnimationLine.setLatLngs(this.animationPath);
  }

  onPathEnd(e) {
    if (!this._isDrawing) return;
    
    // Prevent default behavior
    if (e.originalEvent) {
      e.originalEvent.preventDefault();
      e.originalEvent.stopPropagation();
    }
    
    this._isDrawing = false;
    
    // Don't re-enable map interactions yet - keep them disabled while in animation mode
    // User can switch tools or click navigate to re-enable
    
    if (this.animationPath.length < 2) {
      window.logger && window.logger.warn('🎬 Path too short for animation', 'animation');
      this.cleanupCurrentPath();
      return;
    }
    
    window.logger && window.logger.log('🎬 Path completed, starting animation', 'animation');
    
    // Start animation
    this.startAnimation();
  }

  // Touch event handlers for mobile/tablet (now with proper non-passive events)
  handleTouchStart(e) {
    // Only handle if we have an active animation type
    if (!this.currentAnimationType) {
      return; // Not our tool, don't interfere with default behavior
    }
    
    // Check if touch is starting on an existing marker (for dragging)
    if (e.touches && e.touches.length === 1) {
      const touch = e.touches[0];
      const elementAtPoint = document.elementFromPoint(touch.clientX, touch.clientY);
      
      // If touching a marker, let Leaflet handle the drag - don't interfere
      if (elementAtPoint && (elementAtPoint.closest('.leaflet-marker-icon') || 
                            elementAtPoint.classList.contains('leaflet-marker-icon'))) {
        return; // Let Leaflet marker dragging work
      }
    }

    if (e.touches && e.touches.length === 1) {
      // Now we can properly prevent default since we're not passive
      try {
        e.preventDefault(); // Prevent map panning
        e.stopPropagation();
      } catch (preventError) {
        // Ignore preventDefault errors that might cause STATUS_BREAKPOINT
        window.logger && window.logger.warn('🎬 Touch start prevention failed (safe to ignore)', 'animation');
      }
      
      const touch = e.touches[0];
      const rect = this.map.getContainer().getBoundingClientRect();
      const x = touch.clientX - rect.left;
      const y = touch.clientY - rect.top;
      const latlng = this.map.containerPointToLatLng([x, y]);
      
      // Validate coordinates to prevent NaN errors
      if (!latlng || isNaN(latlng.lat) || isNaN(latlng.lng)) {
        return;
      }
      
      if (!this._isDrawing) {
        // Start new path
        this._isDrawing = true;
        this.animationPath = [latlng];
        
        // Disable map interactions during drawing
        this.disableMapInteractions();
        
        // Debug ON  → solid orange while drawing.
        // Debug OFF → faded orange ahead-style while drawing.
        const touchLineStyle = this._pathsVisible ? _debugLineStyle() : _aheadLineStyle();
        this.currentAnimationLine = L.polyline([latlng], touchLineStyle).addTo(this.map);
        this._registerGlPathPoly(this.currentAnimationLine);
        if (!this._pathsVisible) _applyTubeGlow(this.currentAnimationLine, true);
        window.logger && window.logger.log('🎬 Started drawing animation path (touch)', 'animation');
      }
    }
  }

  handleTouchMove(e) {
    if (!this._isDrawing || !this.currentAnimationLine) return;
    
    if (e.touches && e.touches.length === 1) {
      // Safer preventDefault - only when actually drawing
      try {
        e.preventDefault(); // Prevent map panning - works properly now
        e.stopPropagation();
      } catch (preventError) {
        // Ignore preventDefault errors that might cause STATUS_BREAKPOINT
        window.logger && window.logger.warn('🎬 Touch event prevention failed (safe to ignore)', 'animation');
      }
      
      // Apply touch throttling
      const now = Date.now();
      if (now - this.lastTouchTime < this.getDrawThrottle()) return;
      this.lastTouchTime = now;
      
      const touch = e.touches[0];
      const rect = this.map.getContainer().getBoundingClientRect();
      const x = touch.clientX - rect.left;
      const y = touch.clientY - rect.top;
      const latlng = this.map.containerPointToLatLng([x, y]);
      
      // Validate coordinates
      if (!latlng || isNaN(latlng.lat) || isNaN(latlng.lng)) {
        return;
      }
      
      // Skip points that are too close together (distance filtering)
      if (this.animationPath.length > 0) {
        const lastPoint = this.animationPath[this.animationPath.length - 1];
        const distance = this.map.distance(lastPoint, latlng);
        const zoom = this.map.getZoom();
        
        // Adaptive distance threshold based on zoom
        const minDistance = zoom > 15 ? 3 : zoom > 12 ? 5 : 8;
        if (distance < minDistance) return;
      }
      
      // Update preview line
      this.animationPath.push(latlng);
      this.currentAnimationLine.setLatLngs(this.animationPath);
    }
  }

  handleTouchEnd(e) {
    if (!this._isDrawing) return;
    
    try {
      e.preventDefault();
      e.stopPropagation();
    } catch (preventError) {
      // Ignore preventDefault errors that might cause STATUS_BREAKPOINT
      window.logger && window.logger.warn('🎬 Touch end prevention failed (safe to ignore)', 'animation');
    }
    
    this._isDrawing = false;
    
    // Don't re-enable map interactions - keep in animation mode
    // User needs to switch tools or click navigate to get map control back
    
    if (this.animationPath.length < 2) {
      window.logger && window.logger.warn('🎬 Touch path too short for animation', 'animation');
      this.cleanupCurrentPath();
      return;
    }
    
    window.logger && window.logger.log('🎬 Touch path completed, starting animation', 'animation');
    
    // Start animation
    this.startAnimation();
  }

  disableMapInteractions() {
    this.map.dragging.disable();
    this.map.touchZoom.disable();
    this.map.doubleClickZoom.disable();
    this.map.scrollWheelZoom.disable();
    this.map.boxZoom.disable();
    this.map.keyboard.disable();
  }

  enableMapInteractions() {
    this.map.dragging.enable();
    this.map.touchZoom.enable();
    this.map.doubleClickZoom.enable();
    this.map.scrollWheelZoom.enable();
    this.map.boxZoom.enable();
    this.map.keyboard.enable();
  }

  startAnimation() {
    if (!this.currentAnimationType || this.animationPath.length < 2) return;
    
    try {
      // ── Circular detection ────────────────────────────────────────────────
      // BOTH conditions must pass:
      //   1. Winding angle ≈ ±360° — the path actually curves all the way round
      //   2. Pixel gap is small    — the user physically closed the loop
      // This prevents a path that winds a full turn but leaves a large open gap
      // (like the left example) from being treated as circular.
      const rawPath = this.animationPath.slice(); // keep raw points for circle fitting

      const { isCircular, totalTurn } = (() => {
        const pts = rawPath;
        if (pts.length < 4) return { isCircular: false, totalTurn: 0 };

        // Geographic bearing p1 → p2 in degrees
        const brng = (p1, p2) => {
          const lat1 = p1.lat * Math.PI / 180;
          const lat2 = p2.lat * Math.PI / 180;
          const dLng = (p2.lng - p1.lng) * Math.PI / 180;
          const x = Math.sin(dLng) * Math.cos(lat2);
          const y = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
          return Math.atan2(x, y) * 180 / Math.PI;
        };

        // Sum all signed bearing changes along the path
        let totalTurn = 0;
        for (let i = 1; i < pts.length - 1; i++) {
          let delta = brng(pts[i], pts[i + 1]) - brng(pts[i - 1], pts[i]);
          delta = ((delta + 180) % 360 + 360) % 360 - 180; // normalise to [-180, 180]
          totalTurn += delta;
        }

        // Condition 1: winding within tolerance of a full 360° turn
        const tolerance   = _cfg('pathAnimations.circularAngleTolerance', 60);
        const windingPass = Math.abs(Math.abs(totalTurn) - 360) < tolerance;

        // Condition 2: closing gap check — works in screen pixel space.
        // Convert all points once so we can reuse them for the radius estimate.
        const pixPts = pts.map(p => this.map.latLngToContainerPoint(p));

        // Estimate the drawn circle's radius (mean distance from centroid).
        // This lets us express the gap as a fraction of the circle's size so
        // that large circles don't require pixel-perfect closure.
        let cx = 0, cy = 0;
        for (const p of pixPts) { cx += p.x; cy += p.y; }
        cx /= pixPts.length; cy /= pixPts.length;
        let estimatedRadius = 0;
        for (const p of pixPts) {
          estimatedRadius += Math.sqrt((p.x - cx) ** 2 + (p.y - cy) ** 2);
        }
        estimatedRadius /= pixPts.length;

        const p0 = pixPts[0];
        const pN = pixPts[pixPts.length - 1];
        const pixelGap = Math.sqrt((p0.x - pN.x) ** 2 + (p0.y - pN.y) ** 2);
        const gapRatio = estimatedRadius > 0 ? pixelGap / estimatedRadius : Infinity;

        // Accept if gap is small in absolute pixels OR small relative to the radius.
        // Relative check: handles large circles where 100 px is a tiny fraction.
        const absolutePass = pixelGap  < _cfg('pathAnimations.circularPixelThreshold',    150);
        const relativePass = gapRatio  < _cfg('pathAnimations.circularRelativeGapThreshold', 0.5);
        const pixelPass    = absolutePass || relativePass;

        // Winding must ALSO pass — gap alone could falsely match a short open path
        const isCircular = windingPass && pixelPass;
        if (window.TOUCH_CONFIG && window.TOUCH_CONFIG.debugMode) { console.log(`🔄 Circular check: winding=${totalTurn.toFixed(1)}° (${windingPass ? '✓' : '✗'})  gap=${pixelGap.toFixed(0)}px / ratio=${gapRatio.toFixed(2)} (${pixelPass ? '✓' : '✗'}) → ${isCircular ? 'CIRCULAR ✓' : 'linear'}`); }
        window.logger && window.logger.log(`🔄 Circular: winding=${totalTurn.toFixed(1)}° gap=${pixelGap.toFixed(0)}px ratio=${gapRatio.toFixed(2)} → ${isCircular ? 'CIRCULAR' : 'linear'}`, 'animation');
        return { isCircular, totalTurn };
      })();

      const config = this.ANIMATION_CONFIGS[this.currentAnimationType];
      const shouldCloseLoop = isCircular && config.closedLoop;

      if (shouldCloseLoop) {
        // Replace the hand-drawn path with a geometrically perfect circle
        // fitted to the user's drawing — same center and scale, proper direction.
        // Smoothing is skipped; the fitted circle is already perfectly smooth.
        this.animationPath = this.fitCirclePath(rawPath, totalTurn);
        if (this.currentAnimationLine) {
          if (this._pathsVisible) {
            this.currentAnimationLine.setLatLngs(this.animationPath);
          } else {
            // Fade the drawn circular line immediately on lift, same as linear
            this._fadeOut(this.currentAnimationLine, 500);
          }
        }
        window.logger && window.logger.log(`🔄 Circular → fitted perfect circle (${this.animationPath.length} pts)`, 'animation');
      } else {
        // Smooth the linear path with cubic spline interpolation
        window.logger && window.logger.log('🔍 Starting animation - About to smooth path with ' + this.animationPath.length + ' points', 'animation');
        const originalPoints = this.animationPath.length;
        this.animationPath = this.smoothPath(this.animationPath);
        window.logger && window.logger.log(`📈 Path smoothing: ${originalPoints} → ${this.animationPath.length} points`, 'animation');
        // Debug ON: snap the orange line to the smooth path so it matches the dots
        if (this.currentAnimationLine && this._pathsVisible) {
          this.currentAnimationLine.setLatLngs(this.animationPath);
        }
        // Debug OFF: fade the drawn line out immediately on finger lift,
        // before the jet starts. The white contrail then grows as the jet flies.
        if (this.currentAnimationLine && !this._pathsVisible) {
          this._fadeOut(this.currentAnimationLine, 500);
        }
      }

      // Resample to evenly-spaced points BEFORE indices are calculated —
      // keeps airstrikeState.endIdx / dropIdx accurate after resampling.
      this.animationPath = this._resamplePath(this.animationPath);

      // ── Airstrike path setup ──────────────────────────────────────────────
      // Each airstrike gets its own state object so that multiple concurrent
      // airstrikes don't share dropped/exploded flags (fixes parallel airstrikes
      // where only the first one showed a missile).
      let airstrikeState = null;
      if (this.currentAnimationType === 'airstrike') {
        const origLen = this.animationPath.length;
        airstrikeState = {
          endIdx:        origLen - 1,   // B (100%) — drawn endpoint
          dropIdx:       origLen - 1,   // missile spawns exactly at B
          triggerIdx:    origLen - 1,   // trigger when jet reaches B
          dropped:       false,         // guard — missile spawned only once per animation
          exploded:      false,
          missileMarker: null
        };
        this.animationPath = this._extendPath(this.animationPath, 0.50, 3);
        window.logger && window.logger.log(
          `✈️ Airstrike: endIdx=${airstrikeState.endIdx}, dropIdx=${airstrikeState.dropIdx}, triggerIdx=${airstrikeState.triggerIdx}, total=${this.animationPath.length}`, 'animation');
      }

      // Create animation group ID FIRST for undo functionality
      const animationGroupId = Date.now() + Math.random();
      window.logger && window.logger.log(`🎬 Creating animation group: ${animationGroupId}`, 'animation');

      // ── Contrail setup (debug OFF only) ────────────────────────────────
      // The original drawn line stays put (faded orange, raw drawn coords).
      // A single white ghost trailLine grows behind the jet along the SMOOTH
      // path.  As the jet progresses the drawn line fades to nothing, creating
      // the illusion that the jet is redrawing the route with a clean contrail.
      let trailRefs = null;
      if (!this._pathsVisible) {
        const trailLine = L.polyline([], _trailFlowStyle()).addTo(this.map);
        this._registerGlPathPoly(trailLine);
        // No blur on contrail: filter: blur() breaks stroke-dash motion on the same <path>.
        // Dash scroll uses rAF (see _startContrailDashMotion) — CSS keyframes reset every setLatLngs.
        trailLine._animationGroup = animationGroupId;
        requestAnimationFrame(() => _startContrailDashMotion(trailLine));

        trailRefs = {
          trailLine,
          trailPath: this.animationPath.slice(),
          // For airstrike: contrail stops at the drawn endpoint B, not the
          // extended exit point.  undefined = grow to full path (normal).
          contrailEndIdx: airstrikeState ? airstrikeState.endIdx : undefined
        };

        // Track for clearAnimations cleanup and register for undo
        this._trailLines.push(trailLine);
        if (this.mapCore && this.mapCore.allDrawings) {
          this.mapCore.allDrawings.push(trailLine);
        }
      }

      // Create animated marker
      const marker = this.createAnimatedMarker(config);
      
      if (!marker) {
        window.logger && window.logger.error('🎬 Failed to create animated marker', 'animation');
        this.cleanupCurrentPath(); // Clean up the path line if marker creation fails
        return;
      }
      
      // Assign group ID to static marker (will be passed to animated marker)
      marker._animationGroup = animationGroupId;
      
      // Calculate duration based on path length and speed
      const duration = this.calculateDuration(config.speed);
      
      // Start custom animation (pass group ID + optional trail refs)
      const animatedMarker = this.animateMarker(marker, duration, config, animationGroupId, shouldCloseLoop, trailRefs, airstrikeState);

      // Store the path line for debug visibility control and future animation
      if (this.currentAnimationLine) {
        if (this._pathsVisible) {
          // Debug ON: keep orange line
          this.currentAnimationLine.setStyle(_debugLineStyle());
        }
        // Debug OFF: drawn line stays at its current opacity — it will be
        // faded out gradually by _updateTrailSplit as the jet progresses.
        
        // Assign group ID to path line
        this.currentAnimationLine._animationGroup = animationGroupId;
        
        // Add debug points to the same animation group for undo
        this.debugPointMarkers.forEach(debugMarker => {
          debugMarker._animationGroup = animationGroupId;
        });
        
        // Add all components (path line, ANIMATED marker, debug points) to allDrawings for undo
        if (this.mapCore && this.mapCore.allDrawings) {
          // Only add valid, non-null objects to prevent undo errors
          if (this.currentAnimationLine) {
            this.mapCore.allDrawings.push(this.currentAnimationLine);
          }
          // Add the ANIMATED marker (not the static marker)
          if (animatedMarker) {
            this.mapCore.allDrawings.push(animatedMarker);
            window.logger && window.logger.log(`✅ Added animated marker to allDrawings for undo`, 'animation');
          }
          // Add debug points to allDrawings so they undo together
          this.debugPointMarkers.forEach(debugMarker => {
            this.mapCore.allDrawings.push(debugMarker);
          });
        }
        
        // Note: drawnPaths will be updated after animation setup is complete
      }
      
      // Store reference to current animation line before clearing
      const finishedAnimationLine = this.currentAnimationLine;
      
      // Clean up current path reference (but keep the line on map)
      this.currentAnimationLine = null;
      
      // Store the finished line in drawnPaths for visibility control
      if (finishedAnimationLine) {
        this.drawnPaths.push(finishedAnimationLine);
      }
      
      // Store debug points group for this path (same pattern as drawnPaths)
      // NOTE: debugPointMarkers should have been moved to debugPointGroups already in addDebugPoints
      if (this.debugPointMarkers.length > 0) {
        // Final storage - move any remaining current markers to groups
        const debugPointsForThisPath = [...this.debugPointMarkers];
        this.debugPointGroups.push(debugPointsForThisPath);
        
        window.logger && window.logger.log('🔍 Final storage - moved ' + debugPointsForThisPath.length + ' markers to group ' + this.debugPointGroups.length, 'debug');
        
        // Clear current markers for next path
        this.debugPointMarkers = [];
      }
      
      // Verify all debug groups are properly visible
      window.logger && window.logger.log('📍=== BEFORE FINAL STORAGE ===', 'debug');
      this.verifyAllGroupsOnMap();
      this.ensureAllDebugGroupsVisible();
      this.ensureAllDebugGroupsVisible();
      
      window.logger && window.logger.log(`✅ Animation started: ${this.animationPath.length} points, ${duration}ms`, 'animation');
      
    } catch (error) {
      window.logger && window.logger.error('❌ Animation failed: ' + error.message, 'animation');
      this.cleanupCurrentPath();
    }
  }

  createAnimatedMarker(config) {
    if (!this.animationPath.length) return null;
    
    // Calculate initial rotation based on first two points to avoid flicker
    // Use the same formula as setupAnimatedMarkerRotation for consistency
    let initialRotation = 90; // Default to pointing right
    if (this.animationPath.length >= 2) {
      const start = this.animationPath[0];
      const next = this.animationPath[1];
      const dx = next.lng - start.lng;
      const dy = next.lat - start.lat;
      const bearing = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
      // Apply same adjustment as in setupAnimatedMarkerRotation: bearing + 90
      initialRotation = bearing + 90;
      window.logger && window.logger.log(`🎯 Pre-calculated initial rotation: bearing=${bearing}deg → ${initialRotation}deg`, 'animation');
    }

    // Determine icon anchor - use config anchor or default to center
    const iconAnchor = config.anchor || [config.displaySize/2, config.displaySize/2];
    
    // Calculate sprite sheet dimensions (future: will be used for animated sprites)
    const spriteSize = config.displaySize * config.grid.cols; // Total sprite sheet width
    
    // Future sprite animation support: Generate CSS animation if frames > 1
    const animationStyle = config.frames > 1 ? this.generateSpriteAnimation(config) : '';
    
    // Shadow is OUTSIDE rotatable-group but gets same rotation
    // This way it matches icon shape BUT is always offset south (downward)
    const shadowHtml = config.shadow.enabled ? 
      `<div class="marker-shadow-rotator" style="
        position: absolute;
        width: ${config.displaySize}px;
        height: ${config.displaySize}px;
        left: 0px;
        top: ${config.shadow.distance}px;
        transform-origin: center center;
        transform: rotate(${initialRotation}deg);
        will-change: transform;
        z-index: 0;
        pointer-events: none;
      ">
        <div class="marker-shadow" style="
          position: absolute;
          width: ${config.displaySize}px;
          height: ${config.displaySize}px;
          background-image: url('${config.file}');
          background-size: ${spriteSize}px ${spriteSize}px;
          filter: brightness(0) blur(${config.shadow.blur}px);
          opacity: ${config.shadow.opacity};
          pointer-events: none;
          left: 0px;
          top: 0px;
          ${animationStyle}
        "></div>
      </div>` : '';

    // `.touch-gl-tilt-nudge` lets map-core sync HTML markers with Mapbox GL project() on globe/tilt.
    const iconHtml = `<div class="touch-gl-tilt-nudge"><div class="animation-container" style="
      position: relative;
      width: ${config.displaySize}px;
      height: ${config.displaySize}px;
    ">
      ${shadowHtml}
      <div class="rotatable-group" style="
        position: absolute;
        width: ${config.displaySize}px;
        height: ${config.displaySize}px;
        left: 0px;
        top: 0px;
        transform-origin: center center;
        transform: rotate(${initialRotation}deg);
        will-change: transform;
        z-index: 1;
      ">
        <div class="main-icon" style="
          position: relative;
          width: ${config.displaySize}px;
          height: ${config.displaySize}px;
          background-image: url('${config.file}');
          background-size: ${spriteSize}px ${spriteSize}px;
          background-repeat: no-repeat;
          ${animationStyle}
        "></div>
      </div>
    </div></div>`;

    const icon = L.divIcon({
      html: iconHtml,
      iconSize: [config.displaySize, config.displaySize], 
      iconAnchor: iconAnchor,
      className: `animated-marker ${this.currentAnimationType}-marker`
    });
    
    return L.marker(this.animationPath[0], { icon }).addTo(this.map);
  }

  animateMarker(marker, duration, config, animationGroupId, isCircular = false, trailRefs = null, airstrikeState = null) {
    const path = this.animationPath;
    // Capture animation type NOW so onEnd closure uses the correct value
    // even if this.currentAnimationType changes before the animation finishes.
    const capturedAnimationType = this.currentAnimationType;

    // Remove the static marker created earlier
    this.map.removeLayer(marker);
    
    const intervalPerPoint = Math.max(8, Math.floor(duration / path.length));
    // Actual travel time may differ from `duration` when the minimum 8ms interval
    // clamps the per-point interval upward (short / fast paths).  All timed
    // effects (exit fade/scale) must use this value, not `duration`.
    const actualDuration = path.length * intervalPerPoint;
    if (window.TOUCH_CONFIG && window.TOUCH_CONFIG.debugMode) { console.log(`🎬 Path: ${path.length} pts, calculated: ${duration}ms, actual: ${actualDuration}ms, interval: ${intervalPerPoint}ms/pt`); }
    window.logger && window.logger.log(`🎬 Creating animated marker — ${path.length} pts, actual:${actualDuration}ms, speed:${config.speed}x, group:${animationGroupId}`, 'animation');

    // ── Convert percentage configs to point-index boundaries ─────────────
    // Effects are driven by onProgress(index) — perfectly tied to path
    // position regardless of speed, path size, or rAF timing overhead.
    const pctToIdx = (pct) => Math.max(1, Math.floor(path.length * Math.min(pct, 50) / 100));

    const scaleInEndIdx    = config.scale ? pctToIdx(config.loopScaleIn  ?? 20) : 0;
    const scaleOutStartIdx = config.scale ? path.length - pctToIdx(config.loopScaleOut ?? 20) : path.length;
    const fadeInEndIdx     = config.fade  ? pctToIdx(config.loopFadeIn   ?? 20) : 0;
    const fadeOutStartIdx  = config.fade  ? path.length - pctToIdx(config.loopFadeOut  ?? 20) : path.length;

    const hasEntrance = scaleInEndIdx > 0 || fadeInEndIdx > 0;
    const hasExit     = config.scale || config.fade;

    if (window.TOUCH_CONFIG && window.TOUCH_CONFIG.debugMode) { console.log(`🎬 Effects (index): scaleIn 0→${scaleInEndIdx}, scaleOut ${scaleOutStartIdx}→${path.length-1}, fadeIn 0→${fadeInEndIdx}, fadeOut ${fadeOutStartIdx}→${path.length-1}`); }

    // ── Helpers (use `animatedMarker` via closure; assigned below) ────────
    let animatedMarker;

    // .animation-container is safe from the plugin's per-frame transition reset
    const getContainer = () => {
      const iconEl = animatedMarker.getElement();
      return iconEl ? iconEl.querySelector('.animation-container') : null;
    };

    // Set starting state synchronously before start() — first frame is invisible
    const primeEntrance = (el) => {
      if (!el) return;
      el.style.transition = 'none';
      // Airstrike manages its own per-frame visibility in onProgress;
      // do not pre-hide the jet or it flashes invisible at frame 0.
      if (capturedAnimationType === 'airstrike') return;
      if (config.scale) el.style.transform = 'scale(0)';
      if (config.fade)  el.style.opacity   = '0';
    };

    // Per-frame progress handler: interpolates scale/opacity directly from
    // point index.  No CSS transition durations — perfectly position-accurate
    // regardless of speed, path length, or rAF timing overhead.
    const onProgressHandler = (i, total) => {
      // Trail split runs every tick regardless of scale/fade config
      if (trailRefs) this._updateTrailSplit(i, trailRefs);

      const el = getContainer();
      if (!el) return;
      el.style.transition = 'none';

      // ── Airstrike: jet visibility + missile drop trigger ─────────────────
      if (capturedAnimationType === 'airstrike' && airstrikeState) {
        const endIdx  = airstrikeState.endIdx;
        const dropIdx = airstrikeState.dropIdx;

        // Jet: full opacity A→B, fade only (no scale-down) past B into extension
        if (i <= endIdx) {
          el.style.transform = 'scale(1)';
          el.style.opacity   = '1';
        } else {
          const span     = (total - 1) - endIdx;
          const progress = span > 0 ? (i - endIdx) / span : 1;
          el.style.transform = 'scale(1)';
          el.style.opacity   = Math.max(0, 1 - progress).toFixed(4);
        }

        // When jet reaches the endpoint, spawn missile at that position.
        // Each animation has its own dropped flag so parallel airstrikes work independently.
        const triggerIdx = airstrikeState.triggerIdx;
        if (i >= triggerIdx && !airstrikeState.dropped) {
          airstrikeState.dropped = true;
          const spawnIdx = airstrikeState.dropIdx;
          const dropPos  = path[spawnIdx];
          // Fixed duration (config bombFallMs), not tied to remaining jet path — keeps bomb fall speed
          // consistent whether the approach path is long or short.
          const dropDurationMs = config.bombFallMs;
          const prevPt         = path[Math.max(0, spawnIdx - 1)];
          const nextPt         = path[Math.min(spawnIdx + 1, total - 1)];
          const bearing        = this.calculateRotation(prevPt, nextPt);
          this._spawnDroppingMissile(dropPos, animationGroupId, dropDurationMs, bearing, airstrikeState);
        }
        return;
      }
      // ── Standard entrance / exit (jet, missile) ───────────────────────────
      if (!hasEntrance && !hasExit) return;

      if (config.scale) {
        let sv = 1;
        if (i <= scaleInEndIdx) {
          sv = scaleInEndIdx > 0 ? i / scaleInEndIdx : 1;
        } else if (!isCircular && i >= scaleOutStartIdx) {
          const span = (total - 1) - scaleOutStartIdx;
          sv = span > 0 ? ((total - 1) - i) / span : 0;
        }
        el.style.transform = `scale(${sv.toFixed(4)})`;
      }

      if (config.fade) {
        let ov = 1;
        if (i <= fadeInEndIdx) {
          ov = fadeInEndIdx > 0 ? i / fadeInEndIdx : 1;
        } else if (!isCircular && i >= fadeOutStartIdx) {
          const span = (total - 1) - fadeOutStartIdx;
          ov = span > 0 ? ((total - 1) - i) / span : 0;
        }
        el.style.opacity = ov.toFixed(4);
      }
    };
    // ─────────────────────────────────────────────────────────────────────

    animatedMarker = L.animatedMarker(path, {
      interval: intervalPerPoint,
      autoStart: false,
      icon: marker.options.icon,
      loop: isCircular,  // isCircular already incorporates config.closedLoop (passed as shouldCloseLoop)
      onProgress: onProgressHandler,
      onEnd: () => {
        window.logger && window.logger.log('🎬 Animation completed', 'animation');

        const animIndex = this.activeAnimations.findIndex(a => a.marker === animatedMarker);
        if (animIndex === -1) return;

        // ── Missile impact FX ─────────────────────────────────────
        const isMissile    = capturedAnimationType === 'missile';
        const isAirstrike  = capturedAnimationType === 'airstrike';
        const impactPt     = path[path.length - 1];

        if (isMissile && impactPt) {
          this._spawnImpactFx(impactPt, animationGroupId);
        }
        // Airstrike missile drop is triggered in onProgress (at the drawn endpoint),
        // not here — the jet continues flying past the drop point.

        if (!config.loop) {
          this.activeAnimations[animIndex].completed = true;

          // For airstrike: once the jet finishes its fade-out, auto-clean the
          // contrail trail and the (now invisible) jet marker so nothing lingers.
          // Undo still works — if it fires before these timers, it removes them
          // instantly via allDrawings; the timers then become safe no-ops.
          if (capturedAnimationType === 'airstrike' && trailRefs && trailRefs.trailLine) {
            setTimeout(() => {
              _stopContrailDashMotion(trailRefs.trailLine);
              this._fadeOut(trailRefs.trailLine, 600);
              setTimeout(() => {
                // Remove trail from map and tracking arrays
                try { this.map.removeLayer(trailRefs.trailLine); } catch(_) {}
                this._trailLines = this._trailLines.filter(t => t !== trailRefs.trailLine);
                if (this.mapCore && this.mapCore.allDrawings) {
                  const ti = this.mapCore.allDrawings.indexOf(trailRefs.trailLine);
                  if (ti > -1) this.mapCore.allDrawings.splice(ti, 1);
                }
                // Remove the invisible jet marker from map and tracking
                try { this.map.removeLayer(animatedMarker); } catch(_) {}
                this.activeAnimations = this.activeAnimations.filter(a => a.marker !== animatedMarker);
                if (this.mapCore && this.mapCore.allDrawings) {
                  const mi = this.mapCore.allDrawings.indexOf(animatedMarker);
                  if (mi > -1) this.mapCore.allDrawings.splice(mi, 1);
                }
              }, 700);
            }, 400); // small delay — explosion already fired from onProgress
          }

          window.logger && window.logger.log('🔚 Loop disabled — marker resting at end', 'animation');
          return;
        }

        // Wait loopDelay (marker is already invisible from onProgress exit),
        // then prime entrance and restart — onProgress drives the fade/scale-in.
        const loopTimer = setTimeout(() => {
          const idx = this.activeAnimations.findIndex(a => a.marker === animatedMarker);
          if (idx === -1) return;

          // For airstrike loops: reset per-pass state so the missile drop and
          // contrail both replay correctly on the next pass.
          if (capturedAnimationType === 'airstrike' && airstrikeState) {
            airstrikeState.dropped       = false;
            airstrikeState.exploded      = false;
            airstrikeState.missileMarker = null;
            if (trailRefs) {
              trailRefs.firstPassComplete = false;
              try { trailRefs.trailLine.setLatLngs([]); } catch(_) {}
            }
          }

          this.activeAnimations[idx].completed = false;
          this.activeAnimations[idx].loopTimer = null;

          const el = getContainer();
          primeEntrance(el);
          animatedMarker.start();
          window.logger && window.logger.log('🔄 Animation looped — restarted', 'animation');
        }, config.loopDelay || 2000);

        this.activeAnimations[animIndex].loopTimer = loopTimer;
        this.activeAnimations[animIndex].completed = true;
      }
    });

    animatedMarker._animationGroup = animationGroupId;
    window.logger && window.logger.log(`🎬 Assigned group ${animationGroupId} to animated marker`, 'animation');

    animatedMarker.addTo(this.map);
    // Zoom-relative scaling: path animation markers scale with zoom (smaller when zoomed out)
    const iconOpts = animatedMarker.getIcon && animatedMarker.getIcon().options;
    if (iconOpts && iconOpts.iconSize) {
      const sz = iconOpts.iconSize;
      const [w, h] = Array.isArray(sz) ? sz : [sz, sz];
      animatedMarker._placementZoom = this.map.getZoom();
      animatedMarker._pathAnimationScaleWithZoom = true;
      animatedMarker._iconAnchor = iconOpts.iconAnchor || [w / 2, h / 2];
      animatedMarker._iconSize = iconOpts.iconSize;
      this._applyPathAnimationMarkerScale(animatedMarker);
    }
    this.setupAnimatedMarkerRotation(animatedMarker, config);

    // Prime entrance state synchronously BEFORE start() — first frame is invisible
    const containerEl = getContainer();
    primeEntrance(containerEl);

    animatedMarker.start();
    window.logger && window.logger.log('🎬 Animation started', 'animation');

    // Missile is now spawned inside onProgressHandler when the jet passes the
    // drop point — see _spawnDroppingMissile(). No second L.animatedMarker needed.

    const animationData = {
      marker: animatedMarker,
      animationFrame: null,
      startTime: Date.now(),
      type: this.currentAnimationType,
      completed: false,
      loopTimer: null,
      id: Date.now() + Math.random()
    };

    this.activeAnimations.push(animationData);
    window.logger && window.logger.log(`🎬 Tracked: type=${this.currentAnimationType}, id=${animationData.id}, total=${this.activeAnimations.length}`, 'animation');
    
    window.logger && window.logger.log(`🎬 Animation tracked: type=${this.currentAnimationType}, id=${animationData.id}, groupId=${animationGroupId}, total=${this.activeAnimations.length}`, 'animation');
    
    // Return the animated marker so it can be added to allDrawings
    return animatedMarker;
  }
  
  setupAnimatedMarkerRotation(animatedMarker, config) {
    window.logger && window.logger.log('🎬 Setting up rotation system for animated marker', 'animation');
    
    // Override the plugin's rotateIcon immediately (before element is fully ready)
    animatedMarker.rotateIcon = (bearing) => {
      const element = animatedMarker.getElement();
      if (!element) {
        window.logger && window.logger.warn('🎬 No element during rotation attempt', 'animation');
        return;
      }
      
      // Find both the icon and shadow rotators
      const rotatableGroup = element.querySelector('.rotatable-group');
      const shadowRotator = element.querySelector('.marker-shadow-rotator');
      
      if (!rotatableGroup) {
        window.logger && window.logger.warn('🎬 No rotatable-group found during rotation', 'animation');
        return;
      }
      
      // The plugin calculates bearing where:
      // 0deg = North (up), 90deg = East (right), 180deg = South (down), 270deg = West (left)
      // Icons naturally point right (east), so add 90deg to align them with path direction
      const adjustedBearing = bearing + 90;
      
      // Apply rotation to BOTH icon and shadow so they match shape
      // Icon rotates in place
      rotatableGroup.style.transform = `rotate(${adjustedBearing}deg)`;
      rotatableGroup.style.transformOrigin = 'center center';
      rotatableGroup.style.transition = 'none';
      rotatableGroup.style.willChange = 'transform';
      
      // Shadow rotates the same way but stays offset to the south
      if (shadowRotator && config.shadow.enabled) {
        shadowRotator.style.transform = `rotate(${adjustedBearing}deg)`;
        shadowRotator.style.transformOrigin = 'center center';
        shadowRotator.style.transition = 'none';
        shadowRotator.style.willChange = 'transform';
      }
      
      window.logger && window.logger.log(`🎯 Icon & shadow rotated: bearing=${bearing}deg → adjusted=${adjustedBearing}deg`, 'animation');
    };
    
    window.logger && window.logger.log('✅ Rotation override installed (icon + shadow)', 'animation');
  }

  calculateRotation(current, next) {
    const dx = next.lng - current.lng;
    const dy = next.lat - current.lat;
    
    // Calculate bearing from current to next point
    // atan2 gives angle from east, we want angle from north for aircraft heading
    let bearing = Math.atan2(dx, dy) * 180 / Math.PI;
    
    // Normalize to 0-360 degrees
    if (bearing < 0) bearing += 360;
    
    return bearing;
  }

  rotateMarker(marker, rotation, shadowConfig) {
    const element = marker.getElement();
    if (!element) return;
    
    const rotatableGroup = element.querySelector('.rotatable-group');
    if (!rotatableGroup) return;
    
    // Rotate the marker - now with improved accuracy
    rotatableGroup.style.transform = `rotate(${rotation}deg)`;
    rotatableGroup.style.transformOrigin = 'center center';
    
    // Position shadow correctly - always south of aircraft regardless of rotation
    if (shadowConfig.enabled) {
      const shadow = rotatableGroup.querySelector('.marker-shadow');
      if (shadow) {
        // Fixed south-pointing shadow (world coordinates, not relative to aircraft)
        const shadowDistance = shadowConfig.distance;
        shadow.style.left = '0px';
        shadow.style.top = `${shadowDistance}px`;
        shadow.style.transformOrigin = 'center center';
      }
    }
  }

  // Future sprite animation support - generates CSS keyframes for animated WebP sprites
  // (Adapted from normal markers system for consistency)
  generateSpriteAnimation(config) {
    if (config.frames <= 1) return '';
    
    const animationName = `pathSprite-${this.currentAnimationType}-${Date.now()}`;
    const totalDuration = config.duration + config.pauseDuration;
    
    // Generate CSS keyframes for sprite animation
    let keyframes = `@keyframes ${animationName} {\n`;
    
    // Calculate animation portion (exclude pause)
    const animationPortion = totalDuration > 0 ? (config.duration / totalDuration) * 100 : 100;
    
    // Generate frame positions
    for (let frame = 0; frame < config.frames; frame++) {
      const row = Math.floor(frame / config.grid.cols);
      const col = frame % config.grid.cols;
      const x = col * -config.displaySize;
      const y = row * -config.displaySize;
      
      const percentage = (frame / config.frames) * animationPortion;
      keyframes += `  ${percentage.toFixed(2)}% { background-position: ${x}px ${y}px; }\n`;
    }
    
    // Hold last frame for pause duration (if specified)
    if (config.pauseDuration) {
      const lastFrameRow = Math.floor((config.frames - 1) / config.grid.cols);
      const lastFrameCol = (config.frames - 1) % config.grid.cols;
      const lastFrameX = lastFrameCol * -config.displaySize;
      const lastFrameY = lastFrameRow * -config.displaySize;
      
      keyframes += `  ${animationPortion.toFixed(2)}% { background-position: ${lastFrameX}px ${lastFrameY}px; }\n`;
      keyframes += `  100% { background-position: ${lastFrameX}px ${lastFrameY}px; }\n`;
    } else {
      // Loop back to start for seamless animation
      keyframes += `  100% { background-position: 0px 0px; }\n`;
    }
    
    keyframes += '}';
    
    // Inject CSS into document
    const style = document.createElement('style');
    style.textContent = keyframes;
    document.head.appendChild(style);
    
    // Return animation CSS property
    return `animation: ${animationName} ${totalDuration}s step-start infinite;`;
  }

  // ── Fit a geometrically perfect circle to hand-drawn points ─────────────
  // Works in screen-pixel space so the result looks circular at the current
  // zoom regardless of map projection.  Preserves the user's drawn direction
  // (CW vs CCW) and approximate scale (mean radius from centroid).
  fitCirclePath(rawPts, totalTurn) {
    const map = this.map;
    const N = 180; // points on the generated circle (smooth + enough for onProgress)

    // Convert to screen pixels
    const pixels = rawPts.map(p => map.latLngToContainerPoint(p));

    // Centroid
    let cx = 0, cy = 0;
    for (const p of pixels) { cx += p.x; cy += p.y; }
    cx /= pixels.length;
    cy /= pixels.length;

    // Mean radius — average distance from centroid
    let r = 0;
    for (const p of pixels) {
      r += Math.sqrt((p.x - cx) ** 2 + (p.y - cy) ** 2);
    }
    r /= pixels.length;

    // Angle from center to the first drawn point (animation starts here)
    const startAngle = Math.atan2(pixels[0].y - cy, pixels[0].x - cx);

    // Direction: totalTurn > 0 → clockwise on screen (y-axis down)
    const dir = totalTurn > 0 ? 1 : -1;

    // Generate evenly-spaced points around the circle, closing back to start
    const circlePts = [];
    for (let i = 0; i <= N; i++) {
      const angle = startAngle + dir * (2 * Math.PI * i / N);
      const px = cx + r * Math.cos(angle);
      const py = cy + r * Math.sin(angle);
      circlePts.push(map.containerPointToLatLng(L.point(px, py)));
    }

    return circlePts;
  }

  // Resample a lat/lng path to evenly-spaced points so every animation
  // segment covers the same geographic distance — giving consistent visual speed
  // regardless of how carefully/quickly the user drew the path.
  _resamplePath(points) {
    if (points.length < 2) return points;

    // Build cumulative distance array
    const dists = [0];
    for (let i = 1; i < points.length; i++) {
      dists.push(dists[i - 1] + this.map.distance(points[i - 1], points[i]));
    }
    const totalDist = dists[dists.length - 1];
    if (totalDist === 0) return points;

    // Convert to screen pixels to decide target resolution
    const zoom          = this.map.getZoom();
    const lat0          = points[0].lat;
    const metersPerPixel = 40075000 * Math.cos(lat0 * Math.PI / 180) / Math.pow(2, zoom + 8);
    const totalPx       = totalDist / metersPerPixel;

    // ~1 point every 2.5px along the path — denser polyline so chords don’t read as sharp corners
    // after smoothing (linear lat/lng steps between vertices).
    const pxStep = _cfg('pathAnimations.resamplePixelsPerPoint', 2.5);
    const targetCount = Math.max(points.length, Math.min(1600, Math.round(totalPx / pxStep)));

    const result = [];
    for (let j = 0; j < targetCount; j++) {
      const t = (j / (targetCount - 1)) * totalDist;
      // Binary-search for the segment
      let lo = 0, hi = dists.length - 2;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (dists[mid] <= t) lo = mid; else hi = mid - 1;
      }
      const segLen = dists[lo + 1] - dists[lo];
      const alpha  = segLen > 0 ? (t - dists[lo]) / segLen : 0;
      const p0 = points[lo];
      const p1 = points[lo + 1] || p0;
      result.push(L.latLng(
        p0.lat + alpha * (p1.lat - p0.lat),
        p0.lng + alpha * (p1.lng - p0.lng)
      ));
    }
    return result;
  }

    calculateDuration(speed) {
    // Calculate path length based on GEOGRAPHIC distance, not point count
    // This ensures speed is consistent regardless of how many interpolation points we add
    let totalDistance = 0;
    for (let i = 1; i < this.animationPath.length; i++) {
      totalDistance += this.map.distance(this.animationPath[i-1], this.animationPath[i]);
    }
    
    // Convert meters to screen pixels at current zoom for visual speed
    const zoom = this.map.getZoom();
    const metersPerPixel = 40075000 * Math.cos(this.animationPath[0].lat * Math.PI / 180) / Math.pow(2, zoom + 8);
    const pixelDistance = totalDistance / metersPerPixel;
    
    // Base speed: 5ms per pixel (faster than before), modified by speed multiplier
    const baseDuration = pixelDistance * 5;
    const finalDuration = baseDuration / speed;
    
    window.logger && window.logger.log(`⏱️ Duration calc: ${totalDistance.toFixed(0)}m (${pixelDistance.toFixed(0)}px) at zoom ${zoom} = ${finalDuration.toFixed(0)}ms (speed ${speed}x)`, 'animation');
    
    // Allow much faster animations - limit between 0.2-120 seconds for high speed support
    return Math.max(200, Math.min(120000, finalDuration));
  }

  // Get draw throttling (similar to telestration)
  getDrawThrottle() {
    const zoom = this.map.getZoom();
    if (zoom > 15) return 25;  // ~40fps for high zoom
    if (zoom > 12) return 20;  // ~50fps for medium zoom
    return 16; // ~60fps for normal zoom
  }

  smoothPath(path) {
    if (path.length < 3) {
      window.logger && window.logger.log('🔍 Path too short for smoothing: ' + path.length + ' points', 'path');
      return path;
    }
    
    window.logger && window.logger.log('🔍 SMOOTHING DEBUG - Original path: points=' + path.length + 
      ' first=[' + path[0].lat + ',' + path[0].lng + ']' + 
      ' last=[' + path[path.length-1].lat + ',' + path[path.length-1].lng + ']', 'path');
    
    try {
      // Get current zoom level for zoom-aware smoothing
      const currentZoom = this.map.getZoom();
      
      // Convert LatLng objects to coordinate arrays for optimized smoothing
      const coordArray = path.map(point => [point.lat, point.lng]);
      
      // Use NEW optimized smoothing algorithm (fewer points, better curves)
      // Pass zoom level for city-level curve handling
      const optimizedCoords = this.optimizedSmoother.generateOptimizedPath(coordArray, currentZoom);
      
      // Convert back to LatLng objects
      const smoothedPath = optimizedCoords.map(coord => L.latLng(coord[0], coord[1]));
      
      window.logger && window.logger.log('🎯 OPTIMIZED SMOOTHING: ' + path.length + 
        ' → ' + smoothedPath.length + ' points (was generating 70+, now much fewer)', 'path');
      
      // Add visual debugging markers
      this.addDebugPoints(path, smoothedPath);
      
      return smoothedPath;
    } catch (error) {
      window.logger && window.logger.warn('🚨 Optimized smoothing failed: ' + error.message, 'path');
      return this.fallbackSmoothing(path);
    }
  }

  fallbackSmoothing(path) {
    window.logger && window.logger.log('🔍 Using fallback smoothing (weighted average)', 'path');
    
    // Enhanced fallback with interpolation
    const smoothed = [];
    
    // Keep first point exactly
    smoothed.push(path[0]);
    
    // Apply gentle smoothing to middle points
    for (let i = 1; i < path.length - 1; i++) {
      const prev = path[i - 1];
      const current = path[i];
      const next = path[i + 1];
      
      // Simple weighted average for smooth curves
      const smoothLat = 0.25 * prev.lat + 0.5 * current.lat + 0.25 * next.lat;
      const smoothLng = 0.25 * prev.lng + 0.5 * current.lng + 0.25 * next.lng;
      
      smoothed.push(L.latLng(smoothLat, smoothLng));
    }
    
    // Keep last point exactly
    smoothed.push(path[path.length - 1]);
    
    // Add intermediate points for smoother animation
    const enhanced = this.addInterpolatedPoints(smoothed);
    
    window.logger && window.logger.log('🔍 Fallback result: original=' + path.length + 
      ' smoothed=' + smoothed.length + ' enhanced=' + enhanced.length + ' method=weighted_average', 'path');
    
    return enhanced;
  }

  addInterpolatedPoints(path) {
    if (path.length < 2) return path;
    
    window.logger && window.logger.log('🔗 Adding interpolated points to path with ' + path.length + ' points', 'path');
    const enhanced = [];
    let totalInterpolated = 0;
    
    for (let i = 0; i < path.length - 1; i++) {
      const current = path[i];
      const next = path[i + 1];
      
      // Add current point
      enhanced.push(current);
      
      // Calculate distance between points
      const distance = this.map.distance(current, next);
      
      // Only add interpolated points for longer segments
      if (distance > 50) { // meters
        const steps = Math.min(3, Math.floor(distance / 30)); // Max 3 intermediate points
        
        for (let j = 1; j <= steps; j++) {
          const ratio = j / (steps + 1);
          const interpLat = current.lat + (next.lat - current.lat) * ratio;
          const interpLng = current.lng + (next.lng - current.lng) * ratio;
          
          enhanced.push(L.latLng(interpLat, interpLng));
          totalInterpolated++;
        }
      }
    }
    
    // Add final point
    enhanced.push(path[path.length - 1]);
    
    window.logger && window.logger.log('🔍 Point interpolation: original=' + path.length + 
      ' enhanced=' + enhanced.length + ' interpolatedPoints=' + totalInterpolated, 'path');
    
    return enhanced;
  }

  removeAnimation(marker, animationFrame) {
    // Cancel any pending timers
    const animData = this.activeAnimations.find(a => a.marker === marker);
    if (animData && animData.loopTimer) {
      clearTimeout(animData.loopTimer);
      animData.loopTimer = null;
    }

    // Stop L.AnimatedMarker if it has a stop method
    if (marker && typeof marker.stop === 'function') {
      marker.stop();
    }
    
    // Legacy RAF cleanup (for backward compatibility)
    if (animationFrame) {
      cancelAnimationFrame(animationFrame);
    }
    
    // Remove from active animations
    this.activeAnimations = this.activeAnimations.filter(anim => anim.marker !== marker);
    
    // NOTE: Marker and path line are already added to allDrawings during animation start
    // No need to add them again here - they're grouped for proper undo
  }
  
  // ===== DEBUG VISUALIZATION METHODS =====
  
  addDebugPoints(originalPath, smoothedPath) {
    if (!this.showDebugPoints) return; // Check debug enabled first
    
    if (window.TOUCH_CONFIG && window.TOUCH_CONFIG.debugMode) { console.log('�=== STARTING DEBUG POINT CREATION ==='); }
    window.logger && window.logger.log('📍 Before creation: currentMarkers=' + this.debugPointMarkers.length + 
      ' existingGroups=' + this.debugPointGroups.length + 
      ' totalGroupedMarkers=' + this.debugPointGroups.reduce((total, group) => total + group.length, 0), 'points');
    
    // Store any current debug markers to groups FIRST (if they exist from previous path)
    if (this.debugPointMarkers.length > 0) {
      window.logger && window.logger.log('📍 STORING current ' + this.debugPointMarkers.length + ' markers from previous path', 'points');
      
      // Verify markers are still on map
      const validMarkers = this.debugPointMarkers.filter(marker => this.map.hasLayer(marker));
      window.logger && window.logger.log('📍 Valid markers on map: ' + validMarkers.length + ' of ' + this.debugPointMarkers.length, 'points');
      
      this.debugPointGroups.push([...this.debugPointMarkers]);
      window.logger && window.logger.log('📍 Stored to groups. New group count: ' + this.debugPointGroups.length, 'points');
    }
    
    // Create NEW path debug markers (completely separate from existing)
    const newPathMarkers = [];
    
    // Determine visibility for new markers based on current state
    const shouldBeVisible = this.showDebugPoints && this._pathsVisible;
    const newOpacity = shouldBeVisible ? 0.9 : 0;
    const newFillOpacity = shouldBeVisible ? 0.9 : 0;
    
    window.logger && window.logger.log('📍 Creating NEW markers with visibility: ' + shouldBeVisible + ' opacity: ' + newOpacity, 'points');
    
    // Add red markers for original points
    originalPath.forEach((point, index) => {
      const marker = L.circleMarker([point.lat, point.lng], {
        radius: 6,
        color: '#ff0000',
        fillColor: '#ff0000',
        fillOpacity: newFillOpacity,
        weight: 3,
        opacity: newOpacity
      }).bindTooltip(`Path ${this.debugPointGroups.length + 1} - Original #${index}<br>Lat: ${point.lat.toFixed(6)}<br>Lng: ${point.lng.toFixed(6)}`);
      
      this.map.addLayer(marker);
      newPathMarkers.push(marker);
    });
    
    // Add blue markers for smoothed points
    smoothedPath.forEach((point, index) => {
      if (index % 3 === 0) {
        const marker = L.circleMarker([point.lat, point.lng], {
          radius: 3,
          color: '#0066ff',
          fillColor: '#0066ff',
          fillOpacity: newFillOpacity * 0.8,
          weight: 2,
          opacity: newOpacity
        }).bindTooltip(`Path ${this.debugPointGroups.length + 1} - Smoothed #${index}<br>Lat: ${point.lat.toFixed(6)}<br>Lng: ${point.lng.toFixed(6)}`);
        
        this.map.addLayer(marker);
        newPathMarkers.push(marker);
      }
    });

    // Add yellow line to visualize the smoothed path
    const yellowSmoothLine = L.polyline(smoothedPath, {
      color: '#ffcc00',
      weight: 3,
      opacity: newOpacity * 0.9,
      dashArray: '5, 5', // Dashed line to distinguish from orange preview
      smoothFactor: 1.0
    }).bindTooltip(`Path ${this.debugPointGroups.length + 1} - Smoothed Animation Path<br>Points: ${smoothedPath.length}`);
    
    this.map.addLayer(yellowSmoothLine);
    this._registerGlPathPoly(yellowSmoothLine);
    newPathMarkers.push(yellowSmoothLine); // Include in debug markers for visibility control
    
    window.logger && window.logger.log('🟡 Added yellow smoothed path line with ' + smoothedPath.length + ' points', 'points');
    
    // Set as current markers for THIS path
    this.debugPointMarkers = newPathMarkers;
    
    window.logger && window.logger.log('📍=== DEBUG POINT CREATION COMPLETE ===', 'points');
    window.logger && window.logger.log('📍 After creation: newMarkersCreated=' + newPathMarkers.length + 
      ' currentMarkers=' + this.debugPointMarkers.length + 
      ' totalGroups=' + this.debugPointGroups.length, 'points');
    
    // Verify all existing groups are still visible
    this.verifyAllGroupsOnMap();
  }
  
  createDebugToggle() {
    // Create debug toggle button
    const debugBtn = L.control({ position: 'topright' });
    debugBtn.onAdd = () => {
      const div = L.DomUtil.create('div', 'leaflet-bar leaflet-control');
      const button = L.DomUtil.create('a', '', div);
      button.innerHTML = '🔍';
      button.href = '#';
      button.title = 'Toggle Debug Points';
      button.style.backgroundColor = this.showDebugPoints ? '#4CAF50' : '#f44336';
      button.style.width = '30px';
      button.style.height = '30px';
      button.style.lineHeight = '30px';
      button.style.textAlign = 'center';
      
      button.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.showDebugPoints = !this.showDebugPoints;
        button.style.backgroundColor = this.showDebugPoints ? '#4CAF50' : '#f44336';
        
        if (!this.showDebugPoints) {
          this.hideDebugPoints();
        } else {
          this.showAllDebugPoints();
        }
        window.logger && window.logger.log('🔍 Debug points: ' + (this.showDebugPoints ? 'ENABLED' : 'DISABLED'), 'debug');
        return false;
      };
      
      return div;
    };
    
    debugBtn.addTo(this.map);
  }

  showAllDebugPoints() {
    window.logger && window.logger.log('🔍 Showing debug points for ' + this.debugPointGroups.length + ' path groups + current markers: ' + this.debugPointMarkers.length, 'points');
    
    // Show all stored debug point groups
    this.debugPointGroups.forEach((pointGroup, groupIndex) => {
      let visibleCount = 0;
      pointGroup.forEach(marker => {
        if (marker && marker.setStyle) {
          if (marker.options.fillOpacity !== undefined) {
            // Circle marker (has fillOpacity)
            marker.setStyle({
              opacity: 0.9,
              fillOpacity: marker.options.color === '#ff0000' ? 0.9 : 0.7
            });
          } else {
            // Polyline (yellow smoothed path)
            marker.setStyle({
              opacity: 0.8
            });
          }
          visibleCount++;
        }
      });
      window.logger && window.logger.log('🔍 Showed group ' + (groupIndex + 1) + ': ' + visibleCount + ' markers', 'points');
    });
    
    // Show current debug markers being drawn
    if (this.debugPointMarkers.length > 0) {
      let currentVisibleCount = 0;
      this.debugPointMarkers.forEach(marker => {
        if (marker && marker.setStyle) {
          if (marker.options.fillOpacity !== undefined) {
            // Circle marker (has fillOpacity)
            marker.setStyle({
              opacity: 0.9,
              fillOpacity: marker.options.color === '#ff0000' ? 0.9 : 0.7
            });
          } else {
            // Polyline (yellow smoothed path)
            marker.setStyle({
              opacity: 0.8
            });
          }
          currentVisibleCount++;
        }
      });
      window.logger && window.logger.log('🔍 Showed current: ' + currentVisibleCount + ' markers', 'points');
    }
  }

  hideDebugPoints() {
    window.logger && window.logger.log('🔍 Hiding debug points for ' + this.debugPointGroups.length + ' path groups', 'points');
    
    // Hide all stored debug point groups
    this.debugPointGroups.forEach(pointGroup => {
      pointGroup.forEach(marker => {
        if (marker && marker.setStyle) {
          marker.setStyle({
            opacity: 0,
            fillOpacity: 0
          });
        }
      });
    });
    
    // Also hide current debug markers being drawn
    this.debugPointMarkers.forEach(marker => {
      if (marker && marker.setStyle) {
        marker.setStyle({
          opacity: 0,
          fillOpacity: 0
        });
      }
    });
    
    window.logger && window.logger.log('🔍 All debug points hidden', 'points');
  }

  verifyAllGroupsOnMap() {
    window.logger && window.logger.log('📍=== VERIFYING ALL DEBUG GROUPS ON MAP ===', 'debug');
    
    this.debugPointGroups.forEach((group, groupIndex) => {
      // Filter out any markers that are no longer on the map (graceful cleanup)
      const validMarkersInGroup = group.filter(marker => {
        try {
          return marker && this.map.hasLayer(marker);
        } catch (error) {
          return false; // Marker is invalid/destroyed
        }
      });
      
      const visibleCount = validMarkersInGroup.filter(marker => {
        try {
          const style = marker.options;
          return style && style.opacity > 0;
        } catch (error) {
          return false;
        }
      }).length;
      
      // Update group to only contain valid markers (cleanup)
      this.debugPointGroups[groupIndex] = validMarkersInGroup;
      
      window.logger && window.logger.log(`📍 Group ${groupIndex + 1}: ${validMarkersInGroup.length}/${group.length} valid on map, ${visibleCount}/${validMarkersInGroup.length} visible`, 'debug');
      
      // Only warn if we have a significant number of missing markers
      if (validMarkersInGroup.length < group.length / 2) {
        window.logger && window.logger.warn(`🚨 Group ${groupIndex + 1} has many missing markers - cleaned up automatically`, 'debug');
      }
    });
    
    // Clean up current markers array too
    this.debugPointMarkers = this.debugPointMarkers.filter(marker => {
      try {
        return marker && this.map.hasLayer(marker);
      } catch (error) {
        return false;
      }
    });
    
    const currentVisible = this.debugPointMarkers.filter(marker => {
      try {
        const style = marker.options;
        return style && style.opacity > 0;
      } catch (error) {
        return false;
      }
    }).length;
    
    window.logger && window.logger.log(`📍 Current markers: ${this.debugPointMarkers.length} valid on map, ${currentVisible}/${this.debugPointMarkers.length} visible`, 'debug');
  }

  ensureAllDebugGroupsVisible() {
    // Make sure all stored debug groups have correct visibility
    const shouldBeVisible = this.showDebugPoints && this._pathsVisible;
    const targetOpacity = shouldBeVisible ? 0.9 : 0;
    
    window.logger && window.logger.log('🔍 Ensuring visibility for ' + this.debugPointGroups.length + ' debug groups, shouldBeVisible: ' + shouldBeVisible, 'debug');
    
    this.debugPointGroups.forEach((pointGroup, groupIndex) => {
      const groupVisibleCount = pointGroup.filter(marker => {
        if (marker && marker.setStyle) {
          if (marker.options.fillOpacity !== undefined) {
            // Circle marker (has fillOpacity)
            marker.setStyle({
              opacity: targetOpacity,
              fillOpacity: marker.options.color === '#ff0000' ? targetOpacity : targetOpacity * 0.8
            });
          } else {
            // Polyline (yellow smoothed path)
            marker.setStyle({
              opacity: targetOpacity * 0.8
            });
          }
          return targetOpacity > 0;
        }
        return false;
      }).length;
      
      window.logger && window.logger.log('🔍 Group ' + (groupIndex + 1) + ': ' + groupVisibleCount + '/' + pointGroup.length + ' markers ' + (shouldBeVisible ? 'visible' : 'hidden'), 'debug');
    });
  }

  clearDebugPoints() {
    window.logger && window.logger.log('🔍 Clearing debug markers - current: ' + this.debugPointMarkers.length + ' groups: ' + this.debugPointGroups.length, 'points');
    
    // Clear all debug point groups from map (like clearAnimations clears drawnPaths)
    this.debugPointGroups.forEach(pointGroup => {
      pointGroup.forEach(marker => {
        try {
          this.map.removeLayer(marker);
          // Remove from allDrawings if present (same pattern as orange lines)
          if (this.mapCore && this.mapCore.allDrawings) {
            const index = this.mapCore.allDrawings.indexOf(marker);
            if (index > -1) {
              this.mapCore.allDrawings.splice(index, 1);
            }
          }
        } catch (error) {
          // Ignore removal errors
        }
      });
    });
    
    // Clear current debug markers (like cleaning currentAnimationLine)
    this.debugPointMarkers.forEach(marker => {
      try {
        this.map.removeLayer(marker);
      } catch (error) {
        // Ignore removal errors  
      }
    });
    
    this.debugPointMarkers = [];
    this.debugPointGroups = [];
    
    window.logger && window.logger.log('🔍 All debug markers cleared', 'points');
  }

  // ── Trail helpers ──────────────────────────────────────────────────────────

  // Called every animation step.
  //   trailLine (white ghost) — grows along the smooth path behind the jet.
  //   drawnLine (original drawn line) — fades to 0 opacity as the jet progresses,
  //     making it look like the jet is replacing the rough drawing with a clean contrail.
  // On loop restart (i === 0) the trail resets and the drawn line fades back in.
  _updateTrailSplit(i, trailRefs) {
    const { trailLine, trailPath } = trailRefs;
    if (!trailLine || !trailPath) return;

    // Airstrike: contrail is capped at the drawn endpoint (contrailEndIdx).
    // The jet flies silently past it — no white trail beyond the drawn path.
    const maxIdx   = (trailRefs.contrailEndIdx != null)
                     ? trailRefs.contrailEndIdx
                     : trailPath.length - 1;
    const splitIdx = Math.min(i, maxIdx);

    // Once the contrail has reached maxIdx, freeze it there forever.
    if (trailRefs.firstPassComplete) return;

    if (splitIdx >= maxIdx) {
      trailRefs.firstPassComplete = true;
      try { trailLine.setLatLngs(trailPath.slice(0, maxIdx + 1)); } catch (_) {}
      return;
    }

    // Grow the white contrail behind the jet
    try {
      trailLine.setLatLngs(splitIdx > 0 ? trailPath.slice(0, splitIdx + 1) : []);
    } catch (_) {}
  }

  // Smoothly animate a polyline's opacity to 0 over `duration` ms.
  _fadeOut(polyline, duration) {
    if (!polyline) return;
    const startOpacity = polyline.options.opacity ?? 0.3;
    const startTime    = Date.now();
    const tick = () => {
      try {
        const t = Math.min((Date.now() - startTime) / duration, 1);
        polyline.setStyle({ opacity: startOpacity * (1 - t) });
        if (t < 1) requestAnimationFrame(tick);
      } catch (_) {}
    };
    requestAnimationFrame(tick);
  }

  cleanupCurrentPath() {
    if (this.currentAnimationLine) {
      this.map.removeLayer(this.currentAnimationLine);
      this.currentAnimationLine = null;
    }
    this.animationPath = [];
  }

  deactivate() {
    this.currentAnimationType = null;
    this._isDrawing = false;
    
    // Re-enable ALL map interactions when deactivating
    this.map.dragging.enable();
    this.map.scrollWheelZoom.enable();
    this.map.doubleClickZoom.enable();
    this.map.boxZoom.enable();
    this.map.keyboard.enable();
    this.map.touchZoom.enable();
    
    this.cleanupCurrentPath();
    this.updateButtonStates(null);
    
    // Remove touch event listeners for performance
    this.removeTouchEventListeners();
    
    window.logger && window.logger.log('🎬 Animation system deactivated - All map interactions restored', 'animation');
  }

  _getMapboxGlIfVector() {
    try {
      const mc = this.mapCore;
      if (mc && typeof mc.getMapboxGlMap === 'function') return mc.getMapboxGlMap();
    } catch (_) {}
    return null;
  }

  _needsGlPathProjection() {
    const gl = this._getMapboxGlIfVector();
    if (!gl || typeof gl.project !== 'function') return false;
    const mc = this.mapCore;
    const mapCfg = (window.TOUCH_CONFIG && window.TOUCH_CONFIG.map) || {};
    let globe = false;
    try {
      if (mc && typeof mc._isGlobeProjectionActive === 'function') globe = !!mc._isGlobeProjectionActive(gl);
    } catch (_) {}
    if (!globe && mc && mc._tiltNudgeSuppressForLeafletZoom) return false;
    let pitch = 0;
    try {
      pitch = typeof gl.getPitch === 'function' ? Number(gl.getPitch()) : 0;
    } catch (_) {}
    if (!Number.isFinite(pitch)) pitch = 0;
    const rawNudgeMin = mapCfg.htmlMarkerTiltNudgeMinPitch;
    let minPitchDeg = (rawNudgeMin != null && rawNudgeMin !== '') ? Number(rawNudgeMin) : NaN;
    if (!Number.isFinite(minPitchDeg) || minPitchDeg < 0) {
      if (mapCfg.hideLabelsWhenTilted === false) {
        minPitchDeg = 0.5;
      } else {
        minPitchDeg = Math.max(0, Number(mapCfg.tiltLabelHideMinPitch) || 5);
      }
    }
    return globe || Math.abs(pitch) >= minPitchDeg;
  }

  _glPathFlattenRings(latlngs) {
    const rings = [];
    const walk = (arr) => {
      if (!arr || !arr.length) return;
      const first = arr[0];
      if (first && typeof first.lat === 'number' && typeof first.lng === 'number') {
        rings.push(arr);
        return;
      }
      arr.forEach(walk);
    };
    walk(latlngs);
    return rings;
  }

  _glPathRingToD(ring, gl, off) {
    const parts = [];
    for (let i = 0; i < ring.length; i++) {
      const ll = ring[i];
      try {
        const p = gl.project([ll.lng, ll.lat]);
        const x = (Number.isFinite(p.x) ? p.x : 0) + off.x;
        const y = (Number.isFinite(p.y) ? p.y : 0) + off.y;
        parts.push((i === 0 ? 'M' : 'L') + x.toFixed(2) + ' ' + y.toFixed(2));
      } catch (_) {}
    }
    return parts.join(' ');
  }

  _glPathBuildD(latlngs, gl, off) {
    return this._glPathFlattenRings(latlngs)
      .map((r) => this._glPathRingToD(r, gl, off))
      .filter(Boolean)
      .join(' ');
  }

  _registerGlPathPoly(poly) {
    if (!poly || typeof poly.getLatLngs !== 'function') return;
    if (this._glPathPolylines.has(poly)) return;
    this._glPathPolylines.add(poly);
    poly._touchGlPathOnRemove = () => this._unregisterGlPathPoly(poly);
    poly.on('remove', poly._touchGlPathOnRemove);
  }

  _unregisterGlPathPoly(poly) {
    if (!poly || !this._glPathPolylines.has(poly)) return;
    if (poly._touchGlPathOnRemove) {
      try { poly.off('remove', poly._touchGlPathOnRemove); } catch (_) {}
      poly._touchGlPathOnRemove = null;
    }
    this._disposeGlPathSvgForPoly(poly);
    this._glPathPolylines.delete(poly);
    if (this._glPathPolylines.size === 0 && this._glPathSvgRoot && this._glPathSvgRoot.parentNode) {
      try { this._glPathSvgRoot.parentNode.removeChild(this._glPathSvgRoot); } catch (_) {}
      this._glPathSvgRoot = null;
    }
  }

  _disposeGlPathSvgForPoly(poly) {
    try {
      const svgPath = poly._touchGlPathSvg;
      if (svgPath && svgPath.parentNode) svgPath.parentNode.removeChild(svgPath);
    } catch (_) {}
    poly._touchGlPathSvg = null;
    try {
      const el = poly.getElement && poly.getElement();
      if (el) {
        el.style.display = '';
        el.style.visibility = '';
      }
    } catch (_) {}
  }

  _ensureGlPathSvgRoot() {
    if (this._glPathSvgRoot && this._glPathSvgRoot.parentNode) return this._glPathSvgRoot;
    const container = this.map && this.map.getContainer();
    if (!container) return null;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'touch-path-anim-gl-overlay');
    svg.setAttribute('aria-hidden', 'true');
    Object.assign(svg.style, {
      position: 'absolute',
      left: '0',
      top: '0',
      width: '100%',
      height: '100%',
      overflow: 'visible',
      pointerEvents: 'none',
      zIndex: '450'
    });
    container.appendChild(svg);
    this._glPathSvgRoot = svg;
    return svg;
  }

  _glPathApplyOptionsToSvgPath(pathEl, poly) {
    const o = poly.options || {};
    const cls = o.className && String(o.className).trim();
    if (cls) pathEl.setAttribute('class', cls);
    else pathEl.removeAttribute('class');
    const w = Number(o.weight);
    const strokeW = Number.isFinite(w) && w > 0 ? w : 3;
    pathEl.setAttribute('fill', 'none');
    pathEl.setAttribute('stroke', o.color || '#3388ff');
    pathEl.setAttribute('stroke-width', String(strokeW));
    pathEl.setAttribute('stroke-opacity', String(o.opacity != null ? o.opacity : 1));
    pathEl.setAttribute('stroke-linecap', o.lineCap || 'round');
    pathEl.setAttribute('stroke-linejoin', o.lineJoin || 'round');
    const da = o.dashArray;
    if (da == null || da === '') {
      pathEl.removeAttribute('stroke-dasharray');
    } else if (Array.isArray(da)) {
      pathEl.setAttribute('stroke-dasharray', da.join(' '));
    } else {
      pathEl.setAttribute('stroke-dasharray', String(da).replace(/,/g, ' '));
    }
    pathEl.style.filter = o._glowFilter || '';
    pathEl.style.pointerEvents = 'none';
  }

  _glPathUpdatePoly(poly, gl, off) {
    if (!poly || !this.map.hasLayer(poly)) {
      this._unregisterGlPathPoly(poly);
      return;
    }
    const svgRoot = this._ensureGlPathSvgRoot();
    if (!svgRoot) return;
    let pathEl = poly._touchGlPathSvg;
    if (!pathEl || pathEl.parentNode !== svgRoot) {
      if (pathEl && pathEl.parentNode) pathEl.parentNode.removeChild(pathEl);
      pathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      svgRoot.appendChild(pathEl);
      poly._touchGlPathSvg = pathEl;
    }
    let latlngs;
    try {
      latlngs = poly.getLatLngs();
    } catch (_) {
      return;
    }
    const d = this._glPathBuildD(latlngs, gl, off);
    pathEl.setAttribute('d', d || 'M0 0');
    this._glPathApplyOptionsToSvgPath(pathEl, poly);
    try {
      const leafletPath = poly.getElement && poly.getElement();
      if (leafletPath) leafletPath.style.display = 'none';
    } catch (_) {}
  }

  /**
   * Redraw registered animation polylines in Mapbox screen space (globe / tilt).
   * Called from map-core on each GL `render` (same cadence as HTML marker nudges).
   */
  syncPathOverlaysWithMapboxGL() {
    if (!this.map || !this.mapCore) return;
    const need = this._needsGlPathProjection();
    if (!need) {
      this._glPathPolylines.forEach((poly) => {
        if (!this.map.hasLayer(poly)) {
          this._unregisterGlPathPoly(poly);
          return;
        }
        this._disposeGlPathSvgForPoly(poly);
      });
      if (this._glPathSvgRoot && this._glPathSvgRoot.parentNode && this._glPathSvgRoot.childNodes.length === 0) {
        try { this._glPathSvgRoot.parentNode.removeChild(this._glPathSvgRoot); } catch (_) {}
        this._glPathSvgRoot = null;
      }
      return;
    }
    const gl = this._getMapboxGlIfVector();
    if (!gl || typeof gl.project !== 'function') return;
    let off = { x: 0, y: 0 };
    try {
      if (typeof this.mapCore._getMapboxGlContainerOffsetInMapPixels === 'function') {
        off = this.mapCore._getMapboxGlContainerOffsetInMapPixels(gl, this.map);
      }
    } catch (_) {}
    this._glPathPolylines.forEach((poly) => {
      if (!this.map.hasLayer(poly)) {
        this._unregisterGlPathPoly(poly);
        return;
      }
      this._glPathUpdatePoly(poly, gl, off);
    });
  }

  clearAnimations() {
    window.logger && window.logger.log('🧹 ========== STARTING CLEAR ANIMATIONS ==========', 'animation');
    window.logger && window.logger.log(`🧹 Tracked animations: ${this.activeAnimations.length}`, 'animation');
    window.logger && window.logger.log(`🧹 Drawn paths: ${this.drawnPaths.length}`, 'animation');
    
    // STEP 1: Stop and remove all tracked active animations
    this.activeAnimations.forEach((anim, index) => {
      window.logger && window.logger.log(`🧹 Processing animation ${index + 1}/${this.activeAnimations.length}: type=${anim.type}, completed=${anim.completed}`, 'animation');
      // Cancel any pending timers
      if (anim.loopTimer) {
        clearTimeout(anim.loopTimer);
        anim.loopTimer = null;
      }
      // Stop L.AnimatedMarker if available
      if (anim.marker) {
        if (typeof anim.marker.stop === 'function') {
          anim.marker.stop();
          window.logger && window.logger.log(`🛑 Stopped animation ${index}`, 'animation');
        }
        
        // Remove marker from map
        try {
          this.map.removeLayer(anim.marker);
          window.logger && window.logger.log(`✅ Removed marker ${index} from map`, 'animation');
        } catch (error) {
          window.logger && window.logger.warn(`⚠️ Error removing marker ${index}: ${error.message}`, 'animation');
        }
        
        // Remove from allDrawings if present
        if (this.mapCore && this.mapCore.allDrawings) {
          const idx = this.mapCore.allDrawings.indexOf(anim.marker);
          if (idx > -1) {
            this.mapCore.allDrawings.splice(idx, 1);
            window.logger && window.logger.log(`🗑️ Removed marker from allDrawings`, 'animation');
          }
        }
      }
      
      // Legacy RAF cleanup
      if (anim.animationFrame) {
        cancelAnimationFrame(anim.animationFrame);
      }
    });

    // STEP 2: Aggressive cleanup - find ALL animated markers on the map
    // This catches any markers that weren't properly tracked
    let foundMarkersCount = 0;
    this.map.eachLayer((layer) => {
      // Check if it's a marker with our animation classes
      if (layer instanceof L.Marker) {
        const element = layer.getElement();
        if (element) {
          // Check for our custom animation marker classes
          if (element.classList.contains('jet-marker') || 
              element.classList.contains('missile-marker') ||
              element.classList.contains('animated-marker')) {
            
            // Stop if it has a stop method
            if (typeof layer.stop === 'function') {
              layer.stop();
            }
            
            // Remove from map
            this.map.removeLayer(layer);
            foundMarkersCount++;
            window.logger && window.logger.log(`🔍 Found and removed untracked animated marker`, 'animation');
          }
        }
      }
    });
    
    if (foundMarkersCount > 0) {
      window.logger && window.logger.log(`🔍 Aggressive cleanup found ${foundMarkersCount} additional markers`, 'animation');
    }

    // STEP 3: Clear path lines
    this.drawnPaths.forEach((pathLine, index) => {
      try {
        this.map.removeLayer(pathLine);
        window.logger && window.logger.log(`🗑️ Removed path line ${index}`, 'animation');
        
        // Remove from allDrawings if present
        if (this.mapCore && this.mapCore.allDrawings) {
          const idx = this.mapCore.allDrawings.indexOf(pathLine);
          if (idx > -1) {
            this.mapCore.allDrawings.splice(idx, 1);
          }
        }
      } catch (error) {
        window.logger && window.logger.warn(`⚠️ Error removing path line ${index}`, 'animation');
      }
    });
    
    // STEP 3b: Clear white contrail trail lines
    this._trailLines.forEach(trailLine => {
      try {
        _stopContrailDashMotion(trailLine);
        this.map.removeLayer(trailLine);
        if (this.mapCore && this.mapCore.allDrawings) {
          const idx = this.mapCore.allDrawings.indexOf(trailLine);
          if (idx > -1) this.mapCore.allDrawings.splice(idx, 1);
        }
      } catch (_) {}
    });
    this._trailLines = [];

    // STEP 3c: Clear the live airstrike trailing missile marker (if any)
    if (this._airstrikeMissileMarker) {
      try { this.map.removeLayer(this._airstrikeMissileMarker); } catch(_) {}
      this._airstrikeMissileMarker = null;
    }
    this._airstrikeExploded = false;

    // STEP 3d: Clear any lingering missile impact FX markers
    Object.values(this._impactFxMarkers).forEach(markers => {
      markers.forEach(m => { try { this.map.removeLayer(m); } catch(_){} });
    });
    this._impactFxMarkers = [];

    // STEP 4: Clear arrays
    this.activeAnimations = [];
    this.drawnPaths = [];
    
    // STEP 5: Clear debug point groups
    this.clearDebugPoints();
    
    window.logger && window.logger.log('✅ All animations and paths cleared completely', 'animation');
  }

  // ===== PATH VISIBILITY METHODS (for debug) =====
  togglePathVisibility() {
    this._pathsVisible = !this._pathsVisible;

    // Switch all path lines between debug (orange) and ghost (tube) styles
    const applyLineStyle = (polyline) => {
      if (!polyline || !polyline.setStyle) return;
      if (this._pathsVisible) {
        polyline.setStyle(_debugLineStyle());
        _applyTubeGlow(polyline, false);
      } else {
        polyline.setStyle(_tubeStyle());
        _applyTubeGlow(polyline, true);
      }
    };

    this.drawnPaths.forEach(applyLineStyle);
    applyLineStyle(this.currentAnimationLine);
    
    // Also control debug points visibility (same pattern as orange lines)
    if (this._pathsVisible) {
      this.showAllDebugPoints();
    } else {
      this.hideDebugPoints();
    }
    
    // This only controls orange debug paths for animation testing

    window.logger && window.logger.log(`🛩️ Debug paths (${this.drawnPaths.length} orange paths) ${this._pathsVisible ? 'shown' : 'hidden'}`, 'animation');
    return this._pathsVisible;
  }

  isValidLatLng(latlng) {
    if (!latlng || typeof latlng !== 'object') return false;
    const lat = typeof latlng.lat === 'function' ? latlng.lat() : latlng.lat;
    const lng = typeof latlng.lng === 'function' ? latlng.lng() : latlng.lng;
    return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
  }

  // Compatibility method for app.js clear functionality
  clearAllDebugWaypoints() {
    // Lightweight version - just log that debug paths are managed separately
    window.logger && window.logger.log('🟡 Debug waypoints cleared (lightweight version uses debug paths instead)', 'animation');
  }

  // Compatibility methods for map-core.js undo functionality  
  removeWaypointsForAnimationGroup(animationGroupId) {
    // Lightweight version doesn't use waypoints - no action needed
    window.logger && window.logger.log(`🟡 Waypoint removal skipped for group ${animationGroupId} (lightweight version)`, 'animation');
  }

  // ── Missile impact explosion FX ─────────────────────────────────────────────
  // Plays 2_missile_fx.webp as a CSS sprite-sheet animation at the impact point.
  // Same technique used by markers.js for explosion/radar/flag sprites.
  //
  // ── Extends a smoothed path in the same direction (for airstrike jet fly-past)
  // fraction: how much extra to add, relative to current path length (0.30 = 30%)
  // stepMult: how much bigger each extension step is vs the drawn path step.
  // stepMult=1 → same speed, stepMult=3 → 3× faster in the extension.
  _extendPath(path, fraction, stepMult = 1) {
    const n = path.length;
    const extra = Math.max(8, Math.round(n * fraction));
    // Average direction over last few points for stability
    const lookback = Math.max(1, Math.min(5, n - 1));
    const p1 = path[n - 1 - lookback];
    const p2 = path[n - 1];
    // Per-step delta scaled by stepMult so the jet covers more ground per tick
    const stepLat = (p2.lat - p1.lat) / lookback * stepMult;
    const stepLng = (p2.lng - p1.lng) / lookback * stepMult;
    const result = path.slice();
    for (let i = 1; i <= extra; i++) {
      result.push(L.latLng(p2.lat + stepLat * i,
                            p2.lng + stepLng * i));
    }
    return result;
  }

  // Sprite sheet:  1280×1280px,  10 cols × 10 rows = 100 frames, 128px/frame
  // ── Dropping missile — spawned at jet's position when it reaches the drop point ──
  // A static marker is placed at `latLng` (the jet's exact position at drop time).
  // It is rotated to match the jet's heading, then scaled 1→0 over `durationMs`
  // via rAF — giving the top-down visual of a bomb falling away from altitude.
  // When scale reaches 0 the explosion FX fires.
  _spawnDroppingMissile(latLng, groupId, durationMs, bearing, airstrikeState = null) {
    const MS_FILE = 'assets/onmap_assets/4_pathanimmarkers/3airstrike_bomb.webp';
    const MS_SIZE = 52;
    const rotation = bearing + 90; // same +90 adjustment as the jet

    const icon = L.divIcon({
      html: `<div class="touch-gl-tilt-nudge"><div class="_ms-drop" style="
        width:${MS_SIZE}px;height:${MS_SIZE}px;
        background:url('${MS_FILE}') center/contain no-repeat;
        transform-origin:center;
        transform:rotate(${rotation}deg) scale(2);
        opacity:1;"></div></div>`,
      className:  '',
      iconSize:   [MS_SIZE, MS_SIZE],
      iconAnchor: [MS_SIZE / 2, MS_SIZE / 2]
    });

    const marker = L.marker([latLng.lat, latLng.lng], { icon, interactive: false })
                    .addTo(this.map);

    // Track in the per-animation state object so parallel airstrikes are independent.
    if (airstrikeState) {
      airstrikeState.missileMarker = marker;
    } else {
      this._airstrikeMissileMarker = marker; // legacy fallback
    }

    if (!this._impactFxMarkers[groupId]) this._impactFxMarkers[groupId] = [];
    this._impactFxMarkers[groupId].push(marker);

    // Animate scale 2 → 0 over durationMs; add slow rotation during fall for realism
    const startTime = Date.now();
    const spinDegreesPerFall = 45;   // very slow rotation during the drop
    const tick = () => {
      // Abort if marker was cleared externally (e.g. clearAnimations)
      const currentMarker = airstrikeState ? airstrikeState.missileMarker : this._airstrikeMissileMarker;
      if (currentMarker !== marker) return;

      const inner = marker.getElement()?.querySelector('._ms-drop');
      if (!inner) return;

      const t  = Math.min((Date.now() - startTime) / durationMs, 1);
      const sv = Math.max(0, 2 * (1 - t)).toFixed(4);  // scale 2 → 0
      const spin = t * spinDegreesPerFall;            // slow rotation as it falls
      inner.style.transform = `rotate(${rotation + spin}deg) scale(${sv})`;

      if (t < 1) {
        requestAnimationFrame(tick);
      } else {
        // Missile reached ground — fire explosion
        try { this.map.removeLayer(marker); } catch(_) {}
        if (airstrikeState) {
          airstrikeState.missileMarker = null;
          if (!airstrikeState.exploded) {
            airstrikeState.exploded = true;
            this._spawnImpactFx(latLng, groupId, 'airstrike');
          }
        } else {
          this._airstrikeMissileMarker = null;
          if (!this._airstrikeExploded) {
            this._airstrikeExploded = true;
            this._spawnImpactFx(latLng, groupId, 'airstrike');
          }
        }
      }
    };
    requestAnimationFrame(tick);

    window.logger && window.logger.log(`💣 Airstrike bomb dropped at jet position, fall time=${durationMs}ms`, 'animation');
  }

  // ── Airstrike missile drop ───────────────────────────────────────────────
  // Spawns a small missile icon above the target that CSS-animates downward,
  // then triggers the full explosion FX on landing.
  _spawnMissileDrop(latLng, groupId, DROP_MS = 700) {
    const MISSILE_FILE = 'assets/onmap_assets/4_pathanimmarkers/3airstrike_bomb.webp';
    const SIZE = 40;   // missile icon size (px)
    // DROP_MS: how long the missile "falls" before explosion.
    // When called from airstrike, this is synced to the jet's extension travel time.

    // The missile appears exactly where the jet released it (drop point).
    // It scales down from full size to near-zero, giving the top-down perspective
    // of a bomb falling away from the viewer toward its target below.
    const iconHtml = `
      <div class="touch-gl-tilt-nudge"><div style="
        width:${SIZE}px; height:${SIZE}px;
        background-image:url('${MISSILE_FILE}');
        background-size:${SIZE}px ${SIZE}px;
        background-repeat:no-repeat;
        transform-origin:center;
        animation: airstrike-fall ${DROP_MS}ms ease-in forwards;
      "></div></div>`;

    const icon = L.divIcon({
      html:       iconHtml,
      className:  '',
      iconSize:   [SIZE, SIZE],
      iconAnchor: [SIZE / 2, SIZE / 2]
    });

    const marker = L.marker([latLng.lat, latLng.lng], { icon, interactive: false })
                    .addTo(this.map);

    // Track for undo/clear
    if (!this._impactFxMarkers[groupId]) this._impactFxMarkers[groupId] = [];
    this._impactFxMarkers[groupId].push(marker);

    // After the fall animation completes, remove missile and trigger explosion
    setTimeout(() => {
      try { this.map.removeLayer(marker); } catch(_) {}
      const idx = (this._impactFxMarkers[groupId] || []).indexOf(marker);
      if (idx !== -1) this._impactFxMarkers[groupId].splice(idx, 1);
      this._spawnImpactFx(latLng, groupId, 'airstrike');
    }, DROP_MS);
  }

  // Display size:  200px (scaled up for map visibility)
  // Duration:      1.5 s (one-shot, forwards fill, then self-destructs)
  // fxVariant: 'missile' → 2_missile_fx.webp, 'airstrike' → 3_airstrike_fx.webp
  _spawnImpactFx(latLng, groupId, fxVariant = 'missile') {
    const FX_FILE    = fxVariant === 'airstrike'
      ? 'assets/onmap_assets/4_pathanimmarkers/3_airstrike_fx.webp'
      : 'assets/onmap_assets/4_pathanimmarkers/2_missile_fx.webp';
    const COLS       = 14;
    const ROWS       = 6;
    const FRAMES     = 84;          // COLS × ROWS
    const FRAME_SRC  = 128;          // px per frame in the source sheet (1280/10)
    const DISPLAY    = 200;          // displayed frame size (px) — scaled up on map
    const DURATION   = 4;          // seconds for full animation
    
    // Anchor calibration: center the explosion on the drop lat/lng so the
    // bomb effect appears exactly where the missile lands (no offset).
    const paCfg = (((window.TOUCH_CONFIG || {}).pathAnimations || {}).impactFx || {});
    const anchorXRatio = (typeof paCfg.anchorXRatio === 'number') ? paCfg.anchorXRatio : 0.5;
    const anchorYRatio = (typeof paCfg.anchorYRatio === 'number') ? paCfg.anchorYRatio : 0.5;
    const ANCHOR_X   = Math.round(DISPLAY * Math.max(0, Math.min(1, anchorXRatio)));
    const ANCHOR_Y   = Math.round(DISPLAY * Math.max(0, Math.min(1, anchorYRatio)));

    // Full sprite sheet size at display scale
    const SHEET_W    = DISPLAY * COLS;   // 2000px
    const SHEET_H    = DISPLAY * ROWS;   // 2000px

    // ── Build one-shot CSS keyframes ───────────────────────────────
    const animName = 'ifx_' + Date.now() + '_' + Math.random().toString(36).slice(2);
    let kf = `@keyframes ${animName} {
`;
    for (let f = 0; f < FRAMES; f++) {
      const pct = ((f / FRAMES) * 100).toFixed(2);
      const col = f % COLS;
      const row = Math.floor(f / COLS);
      kf += `  ${pct}% { background-position: ${-(col * DISPLAY)}px ${-(row * DISPLAY)}px; }
`;
    }
    // Hold last frame
    const lc = (FRAMES - 1) % COLS;
    const lr = Math.floor((FRAMES - 1) / COLS);
    kf += `  100% { background-position: ${-(lc * DISPLAY)}px ${-(lr * DISPLAY)}px; }
`;
    kf += '}';

    const styleEl = document.createElement('style');
    styleEl.textContent = kf;
    document.head.appendChild(styleEl);

    // ── Create Leaflet marker with sprite div ──────────────────────
    const icon = L.divIcon({
      className: '',
      html: `<div class="touch-gl-tilt-nudge"><div style="
        width:${DISPLAY}px; height:${DISPLAY}px;
        background-image: url('${FX_FILE}');
        background-size: ${SHEET_W}px ${SHEET_H}px;
        background-repeat: no-repeat;
        background-position: 0px 0px;
        animation: ${animName} ${DURATION}s step-start 1 forwards;
        pointer-events: none;
        transform-origin: center;
      "></div></div>`,
      iconSize:   [DISPLAY, DISPLAY],
      iconAnchor: [ANCHOR_X, ANCHOR_Y]   // Configurable anchor - currently centered at [64, 64]
    });

    const fxMarker = L.marker(latLng, { icon, interactive: false, zIndexOffset: 2000 });
    fxMarker.addTo(this.map);

    // Track per group for cleanup on undo/clear
    if (!this._impactFxMarkers[groupId]) this._impactFxMarkers[groupId] = [];
    this._impactFxMarkers[groupId].push(fxMarker);

    // Remove marker + style tag after animation finishes
    const removeSelf = () => {
      try { this.map.removeLayer(fxMarker); } catch(_) {}
      try { document.head.removeChild(styleEl); } catch(_) {}
      if (this._impactFxMarkers[groupId]) {
        this._impactFxMarkers[groupId] =
          this._impactFxMarkers[groupId].filter(m => m !== fxMarker);
      }
    };

    setTimeout(removeSelf, (DURATION * 1000) + 200);
  }

  cleanupAnimationsForGroup(animationGroupId) {
    window.logger && window.logger.log(`🔄 ========== UNDO: CLEANUP ANIMATION GROUP ==========`, 'animation');
    window.logger && window.logger.log(`🔄 UNDO: Looking for group ID: ${animationGroupId}`, 'animation');
    window.logger && window.logger.log(`🔄 UNDO: Total active animations to check: ${this.activeAnimations.length}`, 'animation');
    
    // Log all animation group IDs for debugging
    this.activeAnimations.forEach((anim, idx) => {
      window.logger && window.logger.log(`🔄 UNDO: Animation ${idx}: groupId=${anim.marker?._animationGroup}, type=${anim.type}`, 'animation');
    });
    
    // Clean up any active animations for this group
    let foundCount = 0;
    this.activeAnimations = this.activeAnimations.filter(anim => {
      if (anim.marker && anim.marker._animationGroup === animationGroupId) {
        foundCount++;
        window.logger && window.logger.log(`🔄 UNDO: ✓ Found marker ${foundCount} for group ${animationGroupId}, stopping and removing`, 'animation');
        
        // Cancel any pending timers
        if (anim.loopTimer) {
          clearTimeout(anim.loopTimer);
          anim.loopTimer = null;
        }

        // Stop L.AnimatedMarker if available
        if (typeof anim.marker.stop === 'function') {
          anim.marker.stop();
          window.logger && window.logger.log('🛑 Stopped animation', 'animation');
        }
        
        // CRITICAL: Remove the marker from the map
        try {
          this.map.removeLayer(anim.marker);
          window.logger && window.logger.log('✅ Removed marker from map during undo', 'animation');
        } catch (error) {
          window.logger && window.logger.warn(`⚠️ Error removing marker: ${error.message}`, 'animation');
        }
        
        // Legacy RAF cleanup
        if (anim.animationFrame) {
          cancelAnimationFrame(anim.animationFrame);
        }
        
        window.logger && window.logger.log(`🧹 Cleaned up animation for group ${animationGroupId}`, 'animation');
        return false; // Remove this animation from tracking
      }
      return true; // Keep this animation
    });
    
    if (foundCount === 0) {
      window.logger && window.logger.warn(`⚠️ UNDO: NO markers found with group ID ${animationGroupId}!`, 'animation');
      window.logger && window.logger.warn(`⚠️ UNDO: Attempting fallback - searching map layers directly`, 'animation');
      
      // FALLBACK: Search through map layers for markers with this group ID
      let fallbackFound = 0;
      this.map.eachLayer((layer) => {
        if (layer instanceof L.Marker && layer._animationGroup === animationGroupId) {
          window.logger && window.logger.log(`🔍 FALLBACK: Found marker with group ${animationGroupId} in map layers`, 'animation');
          
          // Stop if it has a stop method
          if (typeof layer.stop === 'function') {
            layer.stop();
          }
          
          // Remove from map
          this.map.removeLayer(layer);
          fallbackFound++;
          
          window.logger && window.logger.log(`✅ FALLBACK: Removed marker via layer search`, 'animation');
        }
      });
      
      if (fallbackFound > 0) {
        window.logger && window.logger.log(`✅ FALLBACK: Removed ${fallbackFound} marker(s) via layer search`, 'animation');
      } else {
        window.logger && window.logger.error(`❌ FALLBACK FAILED: Could not find any markers with group ID ${animationGroupId}`, 'animation');
      }
    } else {
      window.logger && window.logger.log(`✅ UNDO: Successfully removed ${foundCount} marker(s)`, 'animation');
    }
    
    // Remove any trail lines belonging to this group
    this._trailLines = this._trailLines.filter(trailLine => {
      if (trailLine._animationGroup === animationGroupId) {
        try {
          _stopContrailDashMotion(trailLine);
          this.map.removeLayer(trailLine);
        } catch (_) {}
        return false;
      }
      return true;
    });

    // Also remove from drawnPaths if somehow present
    this.drawnPaths = this.drawnPaths.filter(p => p._animationGroup !== animationGroupId);

    // Remove any missile impact FX for this group
    if (this._impactFxMarkers[animationGroupId]) {
      this._impactFxMarkers[animationGroupId].forEach(m => {
        try { this.map.removeLayer(m); } catch(_) {}
      });
      delete this._impactFxMarkers[animationGroupId];
    }

    window.logger && window.logger.log(`🔄 UNDO: Remaining active animations: ${this.activeAnimations.length}`, 'animation');
    window.logger && window.logger.log(`🔄 ========== UNDO: CLEANUP COMPLETE ==========`, 'animation');
  }
  
  // ===== CLEAR METHODS =====
  
  clearAll() {
    window.logger && window.logger.log('🧹 AnimationSystem: Clearing all animations and paths', 'animation');
    
    // Stop all active animations (including L.AnimatedMarker)
    this.activeAnimations.forEach(animation => {
      // Cancel any pending timers
      if (animation.loopTimer) {
        clearTimeout(animation.loopTimer);
        animation.loopTimer = null;
      }
      // Stop L.AnimatedMarker if available
      if (animation.marker && typeof animation.marker.stop === 'function') {
        animation.marker.stop();
      }
      // Remove marker from map
      if (animation.marker) {
        this.map.removeLayer(animation.marker);
      }
      // Legacy cleanup
      if (animation.intervalId) {
        clearInterval(animation.intervalId);
      }
      if (animation.animationFrame) {
        cancelAnimationFrame(animation.animationFrame);
      }
    });
    this.activeAnimations = [];
    
    // Clear current drawing path
    this.animationPath = [];
    if (this.currentAnimationLine) {
      this.map.removeLayer(this.currentAnimationLine);
      this.currentAnimationLine = null;
    }
    
    // Clear all drawn paths
    this.drawnPaths.forEach(pathLine => {
      if (this.map.hasLayer(pathLine)) {
        this.map.removeLayer(pathLine);
      }
    });
    this.drawnPaths = [];
    
    // Clear debug points
    this.clearDebugPoints();
    
    window.logger && window.logger.log('✅ Animation system: All animations and paths cleared', 'animation');
  }
}

// Export for module loading
if (typeof module !== 'undefined' && module.exports) {
  module.exports = AnimationSystem;
}
