// ===== TELESTRATION MODULE =====
// Handles drawing tools: lines, arrows, regions, ruler

class TelestrationTools {
  constructor(mapCore) {
    this.mapCore = mapCore;
    this.map = mapCore.getMap();
    this.currentTool = 'navigate';
    
    // Color management
    this.currentColor = '#00a8ff'; // Default blue
    /** Line, endpoints, and label background for the distance (ruler) tool. Set from Scene → Basemap extended. */
    this.rulerColor = '#ffbb00';
    
    // Drawing state variables
    this.drawingLine = null;
    this.drawPolyline = null;
    this.isDrawing = false; // Track touch drawing state
    this.arrowStart = null;
    this.currentArrow = null;
    this.regionStart = null;
    this.currentRegion = null;
    this.rulerStart = null;
    this.currentRuler = null;
    this.currentRulerLabel = null;
    this.currentRulerStartMarker = null;
    this.currentRulerEndMarker = null;
    this.squareStart = null;
    this.currentSquare = null;
    /** Preview arrow head while drawing patharrow */
    this.pathArrowHeadMarker = null;

    // Stroke-based telestration tools (shared move handlers)
    this._strokeTools = () => ['draw', 'polyregion', 'patharrow'];
    this._regionLikeTools = () => ['region', 'circle_solid', 'circle_hollow'];
    this._squareTools = () => ['square', 'square_hollow'];
    this._telestrationDrawTools = () => [
      'draw', 'arrow', 'region', 'ruler', 'polyregion', 'patharrow',
      'circle_solid', 'circle_hollow', 'square', 'square_hollow'
    ];

    /** True when currentTool is a geometry telestration mode (short names: draw, circle_solid, …). Never marker/anim SVG placement. */
    this._usesTelestrationDrawingEngine = () => {
      const t = this.currentTool;
      if (!t || typeof t !== 'string') return false;
      if (t.startsWith('marker-') || t.startsWith('anim-')) return false;
      if (t === 'navigate') return false;
      return this._telestrationDrawTools().includes(t);
    };
    
    // Marker touch tracking
    this.markerTouchStart = null;

    // Stable handler refs (avoid bind/off mismatch leaks)
    this._onDrawMoveBound = this.onDrawMove.bind(this);
    this._onArrowMoveBound = this.onArrowMove.bind(this);
    this._onRegionMoveBound = this.onRegionMove.bind(this);
    this._onSquareMoveBound = this.onSquareMove.bind(this);
    this._onRulerMoveBound = this.onRulerMove.bind(this);
    this._onDrawTouchMoveBound = this.onDrawTouchMove.bind(this);
    this._onArrowTouchMoveBound = this.onArrowTouchMove.bind(this);
    this._onRegionTouchMoveBound = this.onRegionTouchMove.bind(this);
    this._onSquareTouchMoveBound = this.onSquareTouchMove.bind(this);
    this._onRulerTouchMoveBound = this.onRulerTouchMove.bind(this);
    
    // Performance throttling - adaptive based on zoom level
    this.lastDrawTime = 0;
    this.lastArrowTime = 0;
    this.lastRegionTime = 0;
    this.lastSquareTime = 0;
    this.lastRulerTime = 0;
    
    // Dynamic throttling based on zoom level
    this.getDrawThrottle = () => {
      const zoom = this.map.getZoom();
      if (zoom > 15) return 33; // ~30fps for very high zoom
      if (zoom > 12) return 25; // ~40fps for high zoom
      return 16; // ~60fps for normal zoom
    };
    
    this.getPreviewThrottle = () => {
      const zoom = this.map.getZoom();
      if (zoom > 15) return 50; // ~20fps for very high zoom
      if (zoom > 12) return 40; // ~25fps for high zoom
      return 32; // ~30fps for normal zoom
    };

    // Calculate text width for mixed font sizes in distance measurements
    this.calculateTextWidth = (wholeNumber, decimal, unit) => {
      // Approximate character widths for Al Jazeera Bold font
      const charWidth20px = 12; // Increased from 10px to prevent wrapping
      const charWidth14px = 8; // Increased from 7px
      
      // Calculate widths: whole number (20px) + dot + decimal (14px) + space + unit (14px)
      const wholeWidth = wholeNumber.length * charWidth20px;
      const dotWidth = decimal ? 5 : 0; // Only add dot if there's decimal
      const decimalWidth = decimal ? decimal.length * charWidth14px : 0;
      const unitWidth = unit.length * charWidth14px; // "M" = 1 char, "KM" = 2 chars
      const spaceWidth = 4; // Slightly larger space
      
      const totalWidth = wholeWidth + dotWidth + decimalWidth + spaceWidth + unitWidth;
      
      // Add padding (1px + 2px + 1px + 1px = 5px total horizontal padding)
      // Add minimal safety margin
      const finalWidth = Math.max(totalWidth + 5 + 8, 50); // Increased safety margin to prevent wrapping
      
      return finalWidth;
    };

    this.setupEventHandlers();
  }

  setupEventHandlers() {
    // Leaflet doesn't have touchstart/touchmove events - we need to attach to the container
    const mapContainer = this.map.getContainer();
    
    // Touch events on the map container (DOM level) - optimized for performance
    mapContainer.addEventListener('touchstart', (e) => this.handleTouchStart(e), { passive: true });
    mapContainer.addEventListener('touchmove', (e) => this.handleTouchMove(e), { passive: true }); // Passive for better performance - preventDefault handled inside if needed
    mapContainer.addEventListener('touchend', (e) => this.handleTouchEnd(e), { passive: true });
    
    // Leaflet mouse events (these work fine)
    this.map.on('mousedown', (e) => this.onMouseDown(e));
    this.map.on('mousemove', (e) => this.onMouseMove(e));
    this.map.on('mouseup', (e) => this.onMouseUp(e));
    
    // Map click for both markers and telestration (like original)
    this.map.on('click', async (e) => await this.onMapClick(e));
    
    window.logger && window.logger.log('telestration', '🖊️ Telestration touch events set up on map container');
  }

  /** Map click / touch placement: right-column `map-svg-*` + `marker-*` + `anim-*` + legacy short marker names only — not telestration `tool-*`. */
  isToolbarSvgPlacementTool(t) {
    if (!t || typeof t !== 'string') return false;
    if (t === 'navigate' || t === 'tool-navigate') return false;
    if (t === 'undo-last' || t === 'clear-all') return false;
    /* Zoom / undo / clear slots — wired in app.js, not placement. */
    if (t === 'map-svg-01' || t === 'map-svg-22' || t === 'map-svg-11' || t === 'map-svg-12') return false;
    if (t.startsWith('map-svg-')) return true;
    if (t.startsWith('tp-')) return true;
    if (t.startsWith('marker-') || t.startsWith('anim-')) return true;
    return ['pin', 'radar', 'radar_green', 'radar_red', 'explosion', 'flag', 'soldier'].includes(t);
  }

  getToolbarButtonIdForTool(t) {
    if (!t || typeof t !== 'string') return null;
    if (t === 'navigate') return 'tool-navigate';
    if (/^map-svg-\d{2}$/.test(t)) return t;
    if (t.startsWith('tp-')) return t;
    if (t.startsWith('marker-') || t.startsWith('tool-') || t.startsWith('anim-')) return t;
    const markerShort = ['pin', 'radar', 'explosion', 'flag', 'soldier'];
    if (markerShort.includes(t)) return `marker-${t}`;
    return `tool-${t}`;
  }

  placeToolbarMarkerAtLatLng(latlng, opts) {
    const ms = window.app && window.app.getMarkerSystem();
    if (!ms || !latlng || isNaN(latlng.lat) || isNaN(latlng.lng)) return;
    const ct = this.currentTool;
    if (!this.isToolbarSvgPlacementTool(ct)) return;
    if (typeof ct === 'string' && ct.startsWith('map-svg-')) {
      const useFlagArt =
        (typeof window.TOUCH_isFlagPickerMapSvgTool === 'function' && window.TOUCH_isFlagPickerMapSvgTool(ct)) ||
        ct === ((typeof window !== 'undefined' && window.TOUCH_FLAG_MAP_SVG_SLOT) || 'map-svg-20');
      if (useFlagArt) {
        ms.placeMarker((window.app && window.app.currentFlagType) || 'flag_iran', latlng, opts);
        return;
      }
      ms.placeToolbarIconMarker(ct, latlng, opts);
      return;
    }
    if (ct === 'marker-radar') {
      ms.placeMarker((window.app && window.app.currentRadarType) || 'radar_green', latlng, opts);
      return;
    }
    if (ct === 'marker-flag') {
      ms.placeMarker((window.app && window.app.currentFlagType) || 'flag_iran', latlng, opts);
      return;
    }
    if (ct.startsWith('marker-')) {
      ms.placeMarker(ct.slice('marker-'.length), latlng, opts);
      return;
    }
    if (['pin', 'explosion', 'soldier'].includes(ct)) {
      ms.placeMarker(ct, latlng, opts);
      return;
    }
    if (ct === 'flag') {
      ms.placeMarker((window.app && window.app.currentFlagType) || 'flag_iran', latlng, opts);
      return;
    }
    if (ct === 'radar') {
      ms.placeMarker((window.app && window.app.currentRadarType) || 'radar_green', latlng, opts);
      return;
    }
    if (ct === 'radar_green' || ct === 'radar_red') {
      ms.placeMarker(ct, latlng, opts);
      return;
    }
    if (typeof ct === 'string' && ct.startsWith('tp-')) {
      ms.placeMarker(ct, latlng, opts);
      return;
    }
    if (ct.startsWith('anim-')) {
      ms.placeToolbarIconMarker(ct, latlng, opts);
    }
  }

  async onMapClick(e) {
    const animSys = window.app && window.app.animationSystem;
    if (animSys && animSys.currentAnimationType) {
      // Path-animation mode blocks map clicks — unless user picked a marker placement tool (stale type / missed deactivate).
      if (!this.isToolbarSvgPlacementTool(this.currentTool)) {
        return;
      }
      try {
        animSys.deactivate();
      } catch (_) {}
    }
    
    // CRITICAL: Don't interfere with marker interactions
    if (e.originalEvent && e.originalEvent.target) {
      const target = e.originalEvent.target;
      // Check if clicking on a marker icon
      if (target.classList.contains('leaflet-marker-icon') || 
          target.closest('.leaflet-marker-icon') ||
          target.classList.contains('leaflet-marker-shadow') ||
          target.closest('.leaflet-marker-shadow')) {
        return; // Don't interfere with marker interactions
      }
    }
    
    const currentTool = this.currentTool;

    if (this.isToolbarSvgPlacementTool(currentTool)) {
      if (!e.latlng || isNaN(e.latlng.lat) || isNaN(e.latlng.lng)) {
        console.warn('Invalid LatLng in marker placement, skipping');
        return;
      }
      this.placeToolbarMarkerAtLatLng(e.latlng);
      return;
    }

    if (currentTool === 'navigate') {
      return;
    }
  }

  setTool(tool) {
    // Clear any active drawing state
    this.clearActiveDrawing();
    
    // If switching from marker mode to telestration tool, clear marker
    if (window.app && window.app.getMarkerSystem() && window.app.getMarkerSystem().getActiveMarker()) {
      window.app.getMarkerSystem().clearActiveMarker({ syncToolbar: false });
    }
    
    // If switching from animation mode to telestration tool, deactivate animation
    if (window.app && window.app.animationSystem && window.app.animationSystem.currentAnimationType) {
      window.app.animationSystem.deactivate();
    }

    let normalized = tool;
    if (tool === 'tool-navigate') normalized = 'navigate';
    else if (typeof tool === 'string' && tool.startsWith('tool-') && tool !== 'tool-navigate') {
      normalized = tool.slice(5);
    }
    this.currentTool = normalized;
    
    // Configure map interaction - only disable during drawing, not tool selection
    if (normalized === 'navigate') {
      this.map.dragging.enable();
      this.map.scrollWheelZoom.enable();
      this.map.doubleClickZoom.enable();
      this.map.boxZoom.enable();
    } else {
      // Keep map interactive until user starts drawing
      this.map.dragging.enable();
      this.map.scrollWheelZoom.enable();
      this.map.doubleClickZoom.enable();
      this.map.boxZoom.enable();
    }

    const toolbarBtnId = this.getToolbarButtonIdForTool(normalized);
    const isPlacementTool = this.isToolbarSvgPlacementTool(normalized);

    document.querySelectorAll('.tool-btn:not(.location-btn)').forEach((btn) => {
      const bid = btn.id || '';
      const isMediaToolbarBtn =
        btn.classList.contains('media-btn') ||
        /^(img|vid|limg|lvid|eimg|evid)/.test(bid);
      if (window.simpleMediaOverlay && window.simpleMediaOverlay.isVisible && isMediaToolbarBtn) {
        return;
      }
      if (window.simpleMediaOverlay && window.simpleMediaOverlay.isVisible && btn.id.startsWith('tool-')) {
        if (toolbarBtnId && btn.id === toolbarBtnId) {
          btn.classList.add('active');
        } else if (
          [
            'tool-draw',
            'tool-arrow',
            'tool-region',
            'tool-ruler',
            'tool-polyregion',
            'tool-patharrow',
            'tool-circle_solid',
            'tool-circle_hollow',
            'tool-square',
            'tool-square_hollow',
            'tool-navigate'
          ].includes(btn.id)
        ) {
          btn.classList.remove('active');
        }
        return;
      }
      btn.classList.remove('active');
    });

    if (toolbarBtnId) {
      const el = document.getElementById(toolbarBtnId);
      if (el) el.classList.add('active');
    }
    if (window.app && window.app.getMarkerSystem()) {
      if (isPlacementTool && toolbarBtnId) {
        window.app.getMarkerSystem().setActiveMarker(toolbarBtnId);
      } else {
        window.app.getMarkerSystem().clearActiveMarker({ syncToolbar: false });
      }
    }

    if (window.simpleMediaOverlay && window.simpleMediaOverlay.isVisible) {
      document.querySelectorAll('.location-btn').forEach((el) => {
        el.classList.remove('active', 'loc-btn--active');
      });
    }

    if (window.app && typeof window.app.syncModularLeftPanelFromState === 'function') {
      window.app.syncModularLeftPanelFromState();
    }

    if (window.app && typeof window.app.syncTelestrationMirrorActiveState === 'function') {
      const skipTeleMirror =
        normalized.startsWith('map-svg-') ||
        normalized.startsWith('tp-') ||
        normalized.startsWith('marker-') ||
        normalized.startsWith('anim-') ||
        ['pin', 'radar', 'radar_green', 'radar_red', 'explosion', 'flag', 'soldier'].includes(normalized);
      window.app.syncTelestrationMirrorActiveState(normalized, skipTeleMirror);
    }
  }

  clearActiveDrawing() {
    // Remove event listeners (both touch and mouse based)
    this.map.off('touchmove', this._onDrawTouchMoveBound);
    this.map.off('touchmove', this._onArrowTouchMoveBound);
    this.map.off('touchmove', this._onRegionTouchMoveBound);
    this.map.off('touchmove', this._onSquareTouchMoveBound);
    this.map.off('touchmove', this._onRulerTouchMoveBound);
    
    // CRITICAL: Also remove mouse move listeners
    this.map.off('mousemove', this._onDrawMoveBound);
    this.map.off('mousemove', this._onArrowMoveBound);
    this.map.off('mousemove', this._onRegionMoveBound);
    this.map.off('mousemove', this._onSquareMoveBound);
    this.map.off('mousemove', this._onRulerMoveBound);

    if (this.pathArrowHeadMarker && this.map.hasLayer(this.pathArrowHeadMarker)) {
      this.map.removeLayer(this.pathArrowHeadMarker);
    }
    this.pathArrowHeadMarker = null;
    if (this.drawPolyline && this.map.hasLayer(this.drawPolyline)) {
      const idx = this.mapCore.allDrawings.indexOf(this.drawPolyline);
      if (idx > -1) this.mapCore.allDrawings.splice(idx, 1);
      this.map.removeLayer(this.drawPolyline);
    }
    if (this.currentRegion && this.map.hasLayer(this.currentRegion)) {
      this.map.removeLayer(this.currentRegion);
    }
    this.currentRegion = null;
    if (this.currentArrow && this.map.hasLayer(this.currentArrow)) {
      this.map.removeLayer(this.currentArrow);
    }
    this.currentArrow = null;

    // Reset state
    this.drawingLine = null;
    this.drawPolyline = null;
    this.arrowStart = null;
    this.regionStart = null;
    this.rulerStart = null;
    if (this.currentSquare && this.map.hasLayer(this.currentSquare)) {
      this.map.removeLayer(this.currentSquare);
    }
    this.currentSquare = null;
    this.squareStart = null;
  }
  
  clearToolButtons() {
    // Clear visual tool button states without changing internal tool (preserve location buttons)
    document.querySelectorAll('.tool-btn:not(.location-btn)').forEach(btn => btn.classList.remove('active'));
  }

  onMouseDown(e) {
    // CRITICAL: Don't interfere if animation system is active
    if (window.app && window.app.animationSystem && window.app.animationSystem.currentAnimationType) {
      return; // Let animation system handle it
    }
    
    if (!this._usesTelestrationDrawingEngine()) {
      return;
    }
    
    // CRITICAL: Don't interfere with marker interactions (including moving markers)
    if (e.originalEvent && e.originalEvent.target) {
      const target = e.originalEvent.target;
      // Check if clicking on a marker icon or if a marker is currently being dragged
      if (target.classList.contains('leaflet-marker-icon') || 
          target.closest('.leaflet-marker-icon') ||
          target.classList.contains('leaflet-marker-shadow') ||
          target.closest('.leaflet-marker-shadow') ||
          target.classList.contains('leaflet-div-icon') ||
          target.closest('.leaflet-div-icon')) {
        return; // Don't interfere with marker interactions
      }
    }
    
    // Check if any marker is currently active (being dragged)
    if (window.app && window.app.getMarkerSystem && window.app.getMarkerSystem()) {
      const markerSystem = window.app.getMarkerSystem();
      if (markerSystem.isDragging && markerSystem.isDragging()) {
        return; // Marker is being dragged, don't interfere
      }
    }
    
    // Validate coordinates to prevent NaN errors
    if (!e.latlng || isNaN(e.latlng.lat) || isNaN(e.latlng.lng)) {
      console.warn('Invalid LatLng in mouse down event, skipping telestration');
      return;
    }
    
    // NOW disable map dragging since we're starting to draw
    this.map.dragging.disable();
    this.map.doubleClickZoom.disable();
    
    if (this._strokeTools().includes(this.currentTool)) {
      this.drawingLine = [e.latlng];
      this.drawPolyline = L.polyline([e.latlng], this.getStrokeStyle()).addTo(this.map);
      this.mapCore.allDrawings.push(this.drawPolyline);
      this.map.on('mousemove', this._onDrawMoveBound);
      if (this.currentTool === 'patharrow') this._updatePathArrowHead();
    } else if (this.currentTool === 'arrow') {
      this.arrowStart = e.latlng;
      this.map.on('mousemove', this._onArrowMoveBound);
    } else if (this._regionLikeTools().includes(this.currentTool)) {
      this.regionStart = e.latlng;
      this.map.on('mousemove', this._onRegionMoveBound);
    } else if (this._squareTools().includes(this.currentTool)) {
      this.squareStart = e.latlng;
      this.map.on('mousemove', this._onSquareMoveBound);
    } else if (this.currentTool === 'ruler') {
      this.rulerStart = e.latlng;
      this.map.on('mousemove', this._onRulerMoveBound);
    }
  }

  onMouseUp(e) {
    this.finishCurrentTool();
  }

  onTouchStart(e) {
    // CRITICAL: Don't interfere if animation system is active
    if (window.app && window.app.animationSystem && window.app.animationSystem.currentAnimationType) {
      return; // Let animation system handle it
    }
    
    if (!this._usesTelestrationDrawingEngine()) {
      return;
    }
    
    window.logger.log('telestration', '🖊️ Touch start for telestration:', this.currentTool);
    
    // Leaflet touch events provide latlng directly
    let latlng = e.latlng;
    
    // If no latlng, try to extract from originalEvent (raw DOM event)
    if (!latlng && e.originalEvent && e.originalEvent.touches && e.originalEvent.touches.length === 1) {
      const touch = e.originalEvent.touches[0];
      const rect = this.map.getContainer().getBoundingClientRect();
      const x = touch.clientX - rect.left;
      const y = touch.clientY - rect.top;
      latlng = this.map.containerPointToLatLng([x, y]);
      window.logger.log('telestration', '🖊️ Converted touch coordinates to latlng:', latlng);
    }
    
    // Validate coordinates to prevent NaN errors
    if (!latlng || isNaN(latlng.lat) || isNaN(latlng.lng)) {
      window.logger.warn('telestration', 'Invalid coordinates detected, skipping telestration');
      return;
    }
    
    window.logger.log('telestration', '🖊️ Starting telestration at:', latlng);
    
    // Handle different tools
    if (this._strokeTools().includes(this.currentTool)) {
      this.drawingLine = [latlng];
      this.drawPolyline = L.polyline([latlng], this.getStrokeStyle()).addTo(this.map);
      this.mapCore.allDrawings.push(this.drawPolyline);
      this.map.on('touchmove', this._onDrawTouchMoveBound);
      if (this.currentTool === 'patharrow') this._updatePathArrowHead();
      window.logger.log('telestration', '🖊️ Stroke tool started:', this.currentTool);
    } else if (this.currentTool === 'arrow') {
      this.arrowStart = latlng;
      this.map.on('touchmove', this._onArrowTouchMoveBound);
      window.logger.log('telestration', '🖊️ Arrow started');
    } else if (this._regionLikeTools().includes(this.currentTool)) {
      this.regionStart = latlng;
      this.map.on('touchmove', this._onRegionTouchMoveBound);
      window.logger.log('telestration', '🖊️ Region/circle started');
    } else if (this._squareTools().includes(this.currentTool)) {
      this.squareStart = latlng;
      this.map.on('touchmove', this._onSquareTouchMoveBound);
      window.logger.log('telestration', '🖊️ Square started');
    } else if (this.currentTool === 'ruler') {
      this.rulerStart = latlng;
      this.map.on('touchmove', this._onRulerTouchMoveBound);
      window.logger.log('telestration', '🖊️ Ruler started');
    }
  }

  // DOM-level touch handlers (not Leaflet events)
  handleTouchStart(e) {
    // CRITICAL: Don't interfere if animation system is active
    if (window.app && window.app.animationSystem && window.app.animationSystem.currentAnimationType) {
      return; // Let animation system handle it
    }
    
    // Check if touch is starting on an existing marker (for dragging)
    if (e.touches && e.touches.length === 1) {
      const touch = e.touches[0];
      const elementAtPoint = document.elementFromPoint(touch.clientX, touch.clientY);
      
      // If touching a marker, let Leaflet handle the drag - don't interfere
      if (elementAtPoint && (elementAtPoint.closest('.leaflet-marker-icon') || 
                            elementAtPoint.classList.contains('leaflet-marker-icon'))) {
        console.log('🎯 Touch on existing marker detected - allowing marker drag');
        return; // Let Leaflet marker dragging work
      }
    }
    
    if (this.isToolbarSvgPlacementTool(this.currentTool)) {
      const anim = window.app && window.app.animationSystem;
      if (anim && anim.currentAnimationType) {
        try {
          anim.deactivate();
        } catch (_) {}
      }
      // Handle marker placement via touch - only start tracking, don't place yet
      if (e.touches && e.touches.length === 1) {
        const touch = e.touches[0];
        const rect = this.map.getContainer().getBoundingClientRect();
        const x = touch.clientX - rect.left;
        const y = touch.clientY - rect.top;
        const latlng = this.map.containerPointToLatLng([x, y]);
        
        if (latlng && !isNaN(latlng.lat) && !isNaN(latlng.lng)) {
          // Store touch start info but don't place marker yet
          this.markerTouchStart = {
            latlng: latlng,
            time: Date.now(),
            x: touch.clientX,
            y: touch.clientY
          };
        }
      }
      return; // Don't continue to telestration handling
    }
    
    if (!this._usesTelestrationDrawingEngine()) {
      return;
    }
    
    if (e.touches && e.touches.length === 1) {
      // Map interactions already disabled during drawing, no preventDefault needed
      e.stopPropagation();
      
      const touch = e.touches[0];
      const rect = this.map.getContainer().getBoundingClientRect();
      const x = touch.clientX - rect.left;
      const y = touch.clientY - rect.top;
      const latlng = this.map.containerPointToLatLng([x, y]);
      
      // Validate coordinates to prevent NaN errors
      if (!latlng || isNaN(latlng.lat) || isNaN(latlng.lng)) {
        console.warn('Invalid coordinates detected, skipping telestration');
        return;
      }
      
      if (this._strokeTools().includes(this.currentTool)) {
        this.drawingLine = [latlng];
        this.drawPolyline = L.polyline([latlng], this.getStrokeStyle()).addTo(this.map);
        this.mapCore.allDrawings.push(this.drawPolyline);
        this.isDrawing = true;
        if (this.currentTool === 'patharrow') this._updatePathArrowHead();
      } else if (this.currentTool === 'arrow') {
        this.arrowStart = latlng;
        this.isDrawing = true;
      } else if (this._regionLikeTools().includes(this.currentTool)) {
        this.regionStart = latlng;
        this.isDrawing = true;
      } else if (this._squareTools().includes(this.currentTool)) {
        this.squareStart = latlng;
        this.isDrawing = true;
      } else if (this.currentTool === 'ruler') {
        this.rulerStart = latlng;
        this.isDrawing = true;
      }
    }
  }

  handleTouchMove(e) {
    // Fast path: if not drawing and no marker interaction, return immediately
    if (!this.isDrawing && !this.markerTouchStart) {
      return; // Let map handle normal touch scrolling without delay
    }
    
    // Check if we're dragging an existing marker - let Leaflet handle it
    if (window.app && window.app.markerSystem && window.app.markerSystem.isDragging()) {
      return; // Don't interfere with marker dragging
    }
    
    // Handle marker touch move (check if touch has moved significantly)
    if (this.markerTouchStart && e.touches && e.touches.length === 1) {
      const touch = e.touches[0];
      const deltaX = Math.abs(touch.clientX - this.markerTouchStart.x);
      const deltaY = Math.abs(touch.clientY - this.markerTouchStart.y);
      const moveDistance = Math.sqrt(deltaX * deltaX + deltaY * deltaY);
      
      // If moved more than 10 pixels, cancel marker placement (it's a drag/pan)
      if (moveDistance > 10) {
        console.log('🎯 Touch moved too much, canceling marker placement');
        this.markerTouchStart = null;
        return; // Let map handle the panning
      }
    }

    if (this.isDrawing && e.touches && e.touches.length === 1) {
      // Map interactions already disabled during drawing, no preventDefault needed for passive events
      e.stopPropagation();
      
      const touch = e.touches[0];
      const rect = this.map.getContainer().getBoundingClientRect();
      const x = touch.clientX - rect.left;
      const y = touch.clientY - rect.top;
      const latlng = this.map.containerPointToLatLng([x, y]);
      
      // Validate coordinates
      if (!latlng || isNaN(latlng.lat) || isNaN(latlng.lng)) {
        return;
      }
      
      if (this._strokeTools().includes(this.currentTool) && this.drawingLine && this.drawPolyline) {
        const now = Date.now();
        if (now - this.lastDrawTime < this.getDrawThrottle()) return; // Throttle
        this.lastDrawTime = now;
        
        // Skip points that are too close together
        const zoom = this.map.getZoom();
        if (zoom > 15 && this.drawingLine.length > 0) {
          const lastPoint = this.drawingLine[this.drawingLine.length - 1];
          const distance = this.map.distance(lastPoint, latlng);
          if (distance < 5) return;
        }
        
        this.drawingLine.push(latlng);
        this.drawPolyline.setLatLngs(this.drawingLine);
        if (this.currentTool === 'patharrow') this._updatePathArrowHead();
        
      } else if (this.currentTool === 'arrow' && this.arrowStart) {
        const now = Date.now();
        if (now - this.lastArrowTime < this.getPreviewThrottle()) return;
        this.lastArrowTime = now;
        
        // Remove previous preview and create new one
        if (this.currentArrow) {
          this.map.removeLayer(this.currentArrow);
        }
        this.currentArrow = this.createArrow(this.arrowStart, latlng);
        this.currentArrow.addTo(this.map);
        
      } else if (this._regionLikeTools().includes(this.currentTool) && this.regionStart) {
        const now = Date.now();
        if (now - this.lastRegionTime < this.getPreviewThrottle()) return;
        this.lastRegionTime = now;
        
        if (this.currentRegion) {
          this.map.removeLayer(this.currentRegion);
        }
        this.currentRegion = this.buildCircleShape(this.regionStart, latlng, this.currentTool);
        this.currentRegion.addTo(this.map);
        
      } else if (this._squareTools().includes(this.currentTool) && this.squareStart) {
        const now = Date.now();
        if (now - this.lastSquareTime < this.getPreviewThrottle()) return;
        this.lastSquareTime = now;
        if (this.currentSquare) {
          this.map.removeLayer(this.currentSquare);
        }
        this.currentSquare = this.buildSquareShape(this.squareStart, latlng, this.currentTool);
        this.currentSquare.addTo(this.map);
        
      } else if (this.currentTool === 'ruler' && this.rulerStart) {
        const now = Date.now();
        if (now - this.lastRulerTime < this.getPreviewThrottle()) return;
        this.lastRulerTime = now;
        
        // Remove previous preview and create new one
        if (this.currentRuler) {
          this.map.removeLayer(this.currentRuler);
        }
        if (this.currentRulerLabel) {
          this.map.removeLayer(this.currentRulerLabel);
        }
        if (this.currentRulerStartMarker) {
          this.map.removeLayer(this.currentRulerStartMarker);
        }
        if (this.currentRulerEndMarker) {
          this.map.removeLayer(this.currentRulerEndMarker);
        }
        
        const rulerResult = this.createRuler(this.rulerStart, latlng);
        this.currentRuler = rulerResult.line;
        this.currentRulerLabel = rulerResult.label;
        this.currentRulerStartMarker = rulerResult.startMarker;
        this.currentRulerEndMarker = rulerResult.endMarker;
        this.currentRuler.addTo(this.map);
        this.currentRulerLabel.addTo(this.map);
        this.currentRulerStartMarker.addTo(this.map);
        this.currentRulerEndMarker.addTo(this.map);
      }
    }
  }

  async handleTouchEnd(e) {
    // Check if we were dragging a marker - let Leaflet handle it
    if (window.app && window.app.markerSystem && window.app.markerSystem.isDragging()) {
      console.log('🎯 Marker drag ended - letting Leaflet handle it');
      return; // Don't interfere with marker drag end
    }
    
    // Handle marker placement on touch end (like mouse click)
    if (this.markerTouchStart) {
      const anim2 = window.app && window.app.animationSystem;
      if (anim2 && anim2.currentAnimationType) {
        try {
          anim2.deactivate();
        } catch (_) {}
      }
      const touchDuration = Date.now() - this.markerTouchStart.time;
      
      // Only place marker if it was a quick touch (not a long hold) and didn't move much
      if (touchDuration < 500) {
        this.placeToolbarMarkerAtLatLng(this.markerTouchStart.latlng);
      }
      
      // Clear marker touch state
      this.markerTouchStart = null;
      return;
    }

    if (this.isDrawing) {
      
      if (this.currentTool === 'draw' || this.currentTool === 'polyregion' || this.currentTool === 'patharrow') {
        // Stroke tools: finalize in finishCurrentTool()
      } else if (this.currentTool === 'arrow' && this.currentArrow) {
        // Arrow preview is already created, just save it to mapCore
        // NOTE: Arrow will be saved in finishCurrentTool() - don't double-add here
        
      } else if (this._regionLikeTools().includes(this.currentTool) && this.currentRegion) {
        window.logger && window.logger.log('telestration', '⭕ Saving circle/region to mapCore');
        
      } else if (this._squareTools().includes(this.currentTool) && this.currentSquare) {
        window.logger && window.logger.log('telestration', '▢ Saving square to mapCore');
        
      } else if (this.currentTool === 'ruler' && this.currentRuler) {
        // Ruler preview is already created, will be saved in finishCurrentTool() with proper grouping
      }
      
      this.isDrawing = false;
      this.finishCurrentTool();
    }
  }

  onTouchMove(e) {
    // This method delegates to specific tool handlers
    // Individual tools set up their own touchmove handlers in onTouchStart
  }

  onTouchEnd(e) {
    this.finishCurrentTool();
  }

  onMouseMove(e) {
    // This method delegates to specific tool handlers
    // Individual tools set up their own mousemove handlers in onMouseDown
  }

  // Drawing tool methods - optimized for performance with adaptive throttling
  onDrawMove = (e) => {
    const now = Date.now();
    if (now - this.lastDrawTime < this.getDrawThrottle()) return; // Dynamic throttle based on zoom
    this.lastDrawTime = now;
    
    if (this._strokeTools().includes(this.currentTool) && this.drawingLine && this.drawPolyline) {
      this.drawingLine.push(e.latlng);
      this.drawPolyline.setLatLngs(this.drawingLine);
      if (this.currentTool === 'patharrow') this._updatePathArrowHead();
    }
  }

  onDrawTouchMove = (e) => {
    const now = Date.now();
    if (now - this.lastDrawTime < this.getDrawThrottle()) return; // Dynamic throttle based on zoom
    this.lastDrawTime = now;
    
    if (this._strokeTools().includes(this.currentTool) && this.drawingLine && this.drawPolyline) {
      // Leaflet touch events provide latlng directly
      let latlng = e.latlng;
      
      // If no latlng, try to extract from originalEvent (raw DOM event)
      if (!latlng && e.originalEvent && e.originalEvent.touches && e.originalEvent.touches.length === 1) {
        const touch = e.originalEvent.touches[0];
        const rect = this.map.getContainer().getBoundingClientRect();
        const x = touch.clientX - rect.left;
        const y = touch.clientY - rect.top;
        latlng = this.map.containerPointToLatLng([x, y]);
      }
      
      // Validate coordinates to prevent NaN errors
      if (!latlng || isNaN(latlng.lat) || isNaN(latlng.lng)) {
        console.warn('Invalid coordinates detected in move handler, skipping');
        return;
      }
      
      // Skip points that are too close together at high zoom levels
      const zoom = this.map.getZoom();
      if (zoom > 15 && this.drawingLine.length > 0) {
        const lastPoint = this.drawingLine[this.drawingLine.length - 1];
        const distance = this.map.distance(lastPoint, latlng);
        if (distance < 5) return; // Skip points closer than 5 meters at high zoom
      }
      
      window.logger.log('telestration', '🖊️ Drawing touch move to:', latlng);
      this.drawingLine.push(latlng);
      this.drawPolyline.setLatLngs(this.drawingLine);
      if (this.currentTool === 'patharrow') this._updatePathArrowHead();
    }
  }

  // Arrow tool methods - separate timer for arrows
  onArrowMove = (e) => {
    const now = Date.now();
    if (now - this.lastArrowTime < this.getPreviewThrottle()) return; // Dynamic throttle for arrow preview
    this.lastArrowTime = now;
    
    if (this.arrowStart) {
      if (this.currentArrow) {
        this.map.removeLayer(this.currentArrow);
      }
      this.currentArrow = this.createArrow(this.arrowStart, e.latlng);
      this.currentArrow.addTo(this.map);
    }
  }

  onArrowTouchMove = (e) => {
    const now = Date.now();
    if (now - this.lastArrowTime < this.getPreviewThrottle()) return; // Dynamic throttle for arrow
    this.lastArrowTime = now;
    if (e.touches && e.touches.length === 1 && this.arrowStart) {
      e.preventDefault(); // Prevent scrolling
      const touch = e.touches[0];
      const rect = this.map.getContainer().getBoundingClientRect();
      const x = touch.clientX - rect.left;
      const y = touch.clientY - rect.top;
      const latlng = this.map.containerPointToLatLng([x, y]);
      if (this.currentArrow) {
        this.map.removeLayer(this.currentArrow);
      }
      this.currentArrow = this.createArrow(this.arrowStart, latlng);
      this.currentArrow.addTo(this.map);
    }
  }

  /** Arrowhead marker at `end`, pointing from `prev` → `end` (same geometry as straight arrow). */
  createArrowHeadOnly(end, prev) {
    const deltaLat = end.lat - prev.lat;
    const deltaLng = end.lng - prev.lng;
    const angle = Math.atan2(deltaLng, deltaLat) * (180 / Math.PI);
    const svgArrow = `
      <svg width="36" height="36" style="transform: rotate(${angle}deg); filter: none;">
        <polygon points="18,4 28,28 18,22 8,28"
                 fill="${this.currentColor}"
                 stroke="${this.currentColor}"
                 stroke-width="2"
                 style="filter: none;"/>
      </svg>
    `;
    return L.marker(end, {
      icon: L.divIcon({
        html: `<div class="touch-gl-tilt-nudge">${svgArrow}</div>`,
        iconSize: [36, 36],
        iconAnchor: [18, 18],
        className: 'telestration-arrow'
      })
    });
  }

  _updatePathArrowHead() {
    if (this.pathArrowHeadMarker && this.map.hasLayer(this.pathArrowHeadMarker)) {
      this.map.removeLayer(this.pathArrowHeadMarker);
    }
    this.pathArrowHeadMarker = null;
    if (this.currentTool !== 'patharrow' || !this.drawingLine || this.drawingLine.length < 2) return;
    const pts = this.drawingLine;
    const end = pts[pts.length - 1];
    const prev = pts[pts.length - 2];
    this.pathArrowHeadMarker = this.createArrowHeadOnly(end, prev);
    this.pathArrowHeadMarker.addTo(this.map);
  }

  createArrow(start, end) {
    const arrowLine = L.polyline([start, end], this.getStrokeStyle());
    const triangleMarker = this.createArrowHeadOnly(end, start);
    return L.layerGroup([arrowLine, triangleMarker]);
  }

  buildCircleShape(start, endLatLng, tool) {
    const radius = Math.max(this.map.distance(start, endLatLng), 1);
    const c = this.currentColor;
    const base = { radius, color: c, weight: 2, className: 'telestration-region' };
    if (tool === 'region') {
      return L.circle(start, { ...base, dashArray: '5,5', fillColor: c, fillOpacity: 0.3 });
    }
    if (tool === 'circle_solid') {
      return L.circle(start, { ...base, fillColor: c, fillOpacity: 0.42 });
    }
    if (tool === 'circle_hollow') {
      return L.circle(start, { ...base, fillOpacity: 0, fillColor: c });
    }
    return L.circle(start, { ...base, dashArray: '5,5', fillColor: c, fillOpacity: 0.3 });
  }

  buildSquareShape(cornerA, cornerB, tool) {
    const b = L.latLngBounds(cornerA, cornerB);
    const c = this.currentColor;
    if (tool === 'square_hollow') {
      return L.rectangle(b, { color: c, weight: 2, fillOpacity: 0, fillColor: c, className: 'telestration-region' });
    }
    return L.rectangle(b, { color: c, weight: 2, fillColor: c, fillOpacity: 0.38, className: 'telestration-region' });
  }

  // Region / circle tools — shared drag preview
  onRegionMove = (e) => {
    const now = Date.now();
    if (now - this.lastRegionTime < this.getPreviewThrottle()) return;
    this.lastRegionTime = now;

    if (this.regionStart && this._regionLikeTools().includes(this.currentTool)) {
      if (this.currentRegion) {
        this.map.removeLayer(this.currentRegion);
      }
      this.currentRegion = this.buildCircleShape(this.regionStart, e.latlng, this.currentTool);
      this.currentRegion.addTo(this.map);
    }
  }

  onRegionTouchMove = (e) => {
    const now = Date.now();
    if (now - this.lastRegionTime < this.getPreviewThrottle()) return;
    this.lastRegionTime = now;

    if (e.touches && e.touches.length === 1 && this.regionStart && this._regionLikeTools().includes(this.currentTool)) {
      const touch = e.touches[0];
      const mapContainer = this.map.getContainer();
      const mapRect = mapContainer.getBoundingClientRect();
      const containerPoint = [touch.clientX - mapRect.left, touch.clientY - mapRect.top];
      const latlng = this.map.containerPointToLatLng(containerPoint);
      if (this.currentRegion) {
        this.map.removeLayer(this.currentRegion);
      }
      this.currentRegion = this.buildCircleShape(this.regionStart, latlng, this.currentTool);
      this.currentRegion.addTo(this.map);
    }
  }

  onSquareMove = (e) => {
    const now = Date.now();
    if (now - this.lastSquareTime < this.getPreviewThrottle()) return;
    this.lastSquareTime = now;

    if (this.squareStart && this._squareTools().includes(this.currentTool)) {
      if (this.currentSquare) {
        this.map.removeLayer(this.currentSquare);
      }
      this.currentSquare = this.buildSquareShape(this.squareStart, e.latlng, this.currentTool);
      this.currentSquare.addTo(this.map);
    }
  }

  onSquareTouchMove = (e) => {
    const now = Date.now();
    if (now - this.lastSquareTime < this.getPreviewThrottle()) return;
    this.lastSquareTime = now;

    if (e.touches && e.touches.length === 1 && this.squareStart && this._squareTools().includes(this.currentTool)) {
      const touch = e.touches[0];
      const mapContainer = this.map.getContainer();
      const mapRect = mapContainer.getBoundingClientRect();
      const containerPoint = [touch.clientX - mapRect.left, touch.clientY - mapRect.top];
      const latlng = this.map.containerPointToLatLng(containerPoint);
      if (this.currentSquare) {
        this.map.removeLayer(this.currentSquare);
      }
      this.currentSquare = this.buildSquareShape(this.squareStart, latlng, this.currentTool);
      this.currentSquare.addTo(this.map);
    }
  }

  // Ruler tool methods - simplified like original
  onRulerMove = (e) => {
    const now = Date.now();
    if (now - this.lastRulerTime < this.getPreviewThrottle()) return; // Ruler-specific throttle
    this.lastRulerTime = now;
    
    if (this.rulerStart) {
      if (this.currentRuler) {
        this.map.removeLayer(this.currentRuler);
      }
      if (this.currentRulerLabel) {
        this.map.removeLayer(this.currentRulerLabel);
      }
      if (this.currentRulerStartMarker) {
        this.map.removeLayer(this.currentRulerStartMarker);
      }
      if (this.currentRulerEndMarker) {
        this.map.removeLayer(this.currentRulerEndMarker);
      }
      
      // Use unified ruler creation
      const rulerResult = this.createRuler(this.rulerStart, e.latlng);
      this.currentRuler = rulerResult.line;
      this.currentRulerLabel = rulerResult.label;
      this.currentRulerStartMarker = rulerResult.startMarker;
      this.currentRulerEndMarker = rulerResult.endMarker;
      this.currentRuler.addTo(this.map);
      this.currentRulerLabel.addTo(this.map);
      this.currentRulerStartMarker.addTo(this.map);
      this.currentRulerEndMarker.addTo(this.map);
    }
  }

  onRulerTouchMove = (e) => {
    const now = Date.now();
    if (now - this.lastRulerTime < this.getPreviewThrottle()) return; // Ruler-specific throttle
    this.lastRulerTime = now;
    
    if (e.touches && e.touches.length === 1 && this.rulerStart) {
      const touch = e.touches[0];
      const mapContainer = this.map.getContainer();
      const rect = mapContainer.getBoundingClientRect();
      const containerX = touch.clientX - rect.left;
      const containerY = touch.clientY - rect.top;
      const latlng = this.map.containerPointToLatLng([containerX, containerY]);
      if (this.currentRuler) {
        this.map.removeLayer(this.currentRuler);
      }
      if (this.currentRulerLabel) {
        this.map.removeLayer(this.currentRulerLabel);
      }
      if (this.currentRulerStartMarker) {
        this.map.removeLayer(this.currentRulerStartMarker);
      }
      if (this.currentRulerEndMarker) {
        this.map.removeLayer(this.currentRulerEndMarker);
      }
      
      // Use unified ruler creation
      const rulerResult = this.createRuler(this.rulerStart, latlng);
      this.currentRuler = rulerResult.line;
      this.currentRulerLabel = rulerResult.label;
      this.currentRulerStartMarker = rulerResult.startMarker;
      this.currentRulerEndMarker = rulerResult.endMarker;
      this.currentRuler.addTo(this.map);
      this.currentRulerLabel.addTo(this.map);
      this.currentRulerStartMarker.addTo(this.map);
      this.currentRulerEndMarker.addTo(this.map);
    }
  }

  finishCurrentTool() {
    // Re-enable map dragging after drawing
    this.map.dragging.enable();
    this.map.doubleClickZoom.enable();
    
    if (this.currentTool === 'draw') {
      this.map.off('mousemove', this._onDrawMoveBound);
      this.map.off('touchmove', this._onDrawTouchMoveBound);
      this.drawingLine = null;
      this.drawPolyline = null;
    } else if (this.currentTool === 'polyregion') {
      this.map.off('mousemove', this._onDrawMoveBound);
      this.map.off('touchmove', this._onDrawTouchMoveBound);
      if (this.drawPolyline) {
        const idx = this.mapCore.allDrawings.indexOf(this.drawPolyline);
        if (idx > -1) this.mapCore.allDrawings.splice(idx, 1);
        if (this.map.hasLayer(this.drawPolyline)) this.map.removeLayer(this.drawPolyline);
      }
      if (this.drawingLine && this.drawingLine.length >= 3) {
        const poly = L.polygon(this.drawingLine, {
          color: this.currentColor,
          weight: 2,
          dashArray: '5,5',
          fillColor: this.currentColor,
          fillOpacity: 0.3,
          className: 'telestration-region'
        });
        poly.addTo(this.map);
        this.mapCore.addDrawing(poly);
      }
      this.drawingLine = null;
      this.drawPolyline = null;
    } else if (this.currentTool === 'patharrow') {
      this.map.off('mousemove', this._onDrawMoveBound);
      this.map.off('touchmove', this._onDrawTouchMoveBound);
      if (this.pathArrowHeadMarker && this.map.hasLayer(this.pathArrowHeadMarker)) {
        this.map.removeLayer(this.pathArrowHeadMarker);
      }
      this.pathArrowHeadMarker = null;
      if (this.drawPolyline) {
        const idx = this.mapCore.allDrawings.indexOf(this.drawPolyline);
        if (idx > -1) this.mapCore.allDrawings.splice(idx, 1);
        if (this.map.hasLayer(this.drawPolyline)) this.map.removeLayer(this.drawPolyline);
      }
      if (this.drawingLine && this.drawingLine.length >= 2) {
        const points = this.drawingLine.slice();
        const line = L.polyline(points, this.getStrokeStyle());
        const end = points[points.length - 1];
        const prev = points[points.length - 2];
        const head = this.createArrowHeadOnly(end, prev);
        const grp = L.layerGroup([line, head]);
        grp.addTo(this.map);
        this.mapCore.addDrawing(grp);
      }
      this.drawingLine = null;
      this.drawPolyline = null;
    } else if (this.currentTool === 'arrow') {
      this.map.off('mousemove', this._onArrowMoveBound);
      this.map.off('touchmove', this._onArrowTouchMoveBound);
      if (this.currentArrow) {
        this.mapCore.addDrawing(this.currentArrow);
        this.currentArrow = null;
      }
      this.arrowStart = null;
    } else if (this._regionLikeTools().includes(this.currentTool)) {
      this.map.off('mousemove', this._onRegionMoveBound);
      this.map.off('touchmove', this._onRegionTouchMoveBound);
      if (this.currentRegion) {
        this.mapCore.addDrawing(this.currentRegion);
        this.currentRegion = null;
      }
      this.regionStart = null;
    } else if (this._squareTools().includes(this.currentTool)) {
      this.map.off('mousemove', this._onSquareMoveBound);
      this.map.off('touchmove', this._onSquareTouchMoveBound);
      if (this.currentSquare) {
        this.mapCore.addDrawing(this.currentSquare);
        this.currentSquare = null;
      }
      this.squareStart = null;
    } else if (this.currentTool === 'ruler') {
      this.map.off('mousemove', this._onRulerMoveBound);
      this.map.off('touchmove', this._onRulerTouchMoveBound);
      
      // Mark as compound object with group ID (for consistent undo)
      if (this.currentRuler || this.currentRulerLabel || this.currentRulerStartMarker || this.currentRulerEndMarker) {
        const rulerGroupId = Date.now() + Math.random();
        
        if (this.currentRuler) {
          this.currentRuler._rulerGroup = rulerGroupId;
          this.mapCore.addDrawing(this.currentRuler);
          this.currentRuler = null;
        }
        if (this.currentRulerLabel) {
          this.currentRulerLabel._rulerGroup = rulerGroupId;
          this.mapCore.addDrawing(this.currentRulerLabel);
          this.currentRulerLabel = null;
        }
        if (this.currentRulerStartMarker) {
          this.currentRulerStartMarker._rulerGroup = rulerGroupId;
          this.mapCore.addDrawing(this.currentRulerStartMarker);
          this.currentRulerStartMarker = null;
        }
        if (this.currentRulerEndMarker) {
          this.currentRulerEndMarker._rulerGroup = rulerGroupId;
          this.mapCore.addDrawing(this.currentRulerEndMarker);
          this.currentRulerEndMarker = null;
        }
      }
      this.rulerStart = null;
    }
  }

  setRulerColor(hex) {
    const h = typeof hex === 'string' && /^#[0-9A-Fa-f]{6}$/.test(hex.trim())
      ? hex.trim()
      : '#ffbb00';
    this.rulerColor = h;
  }

  getRulerColor() {
    return this.rulerColor || '#ffbb00';
  }

  /** Readable label text on top of ruler colour background. */
  _rulerLabelTextColor(hex) {
    const h = (hex || '#ffbb00').replace('#', '');
    if (h.length !== 6) return '#000000';
    const r = parseInt(h.slice(0, 2), 16) / 255;
    const g = parseInt(h.slice(2, 4), 16) / 255;
    const b = parseInt(h.slice(4, 6), 16) / 255;
    const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return L > 0.55 ? '#000000' : '#ffffff';
  }

  _hexToRgba(hex, alpha) {
    const h = (hex || '#ffbb00').replace('#', '');
    if (h.length !== 6) return `rgba(255,187,0,${alpha})`;
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${alpha})`;
  }

  // Create ruler/distance measurement line with label
  createRuler(start, end) {
    const distance = this.map.distance(start, end);
    const rc = this.getRulerColor();
    const labelText = this._rulerLabelTextColor(rc);
    const labelBg = this._hexToRgba(rc, 0.9);

    let formattedDistance, dynamicWidth, whole, decimal, unit;
    
    if (distance < 1000) {
      // Show in meters for distances under 1 km
      const distanceM = Math.round(distance);
      whole = distanceM.toString();
      decimal = null;
      unit = 'M';
      
      // Format distance in meters
      formattedDistance = `<span style="font-size: 20px; font-weight: bold;">${whole}</span> <span style="font-size: 14px;">${unit}</span>`;
      
      // Calculate dynamic width based on text content
      dynamicWidth = this.calculateTextWidth(whole, decimal, unit);
    } else {
      // Show in kilometers for distances 1 km and above
      const distanceKm = (distance / 1000).toFixed(2);
      [whole, decimal] = distanceKm.split('.');
      unit = 'KM';
      
      // Format distance with mixed font sizing
      formattedDistance = `<span style="font-size: 20px; font-weight: bold;">${whole}</span><span style="font-size: 14px; font-weight: bold;">.${decimal}</span> <span style="font-size: 14px;">${unit}</span>`;
      
      // Calculate dynamic width based on text content
      dynamicWidth = this.calculateTextWidth(whole, decimal, unit);
    }

    // Create measurement line
    const line = L.polyline([start, end], {
      color: rc,
      weight: 4,
      dashArray: '8,10',
      opacity: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      className: 'telestration-ruler'
    });

    // Create start point marker
    const startMarker = L.circleMarker(start, {
      radius: 4,
      color: rc,
      weight: 2,
      fillColor: rc,
      fillOpacity: 0.8
    });

    // Create end point marker  
    const endMarker = L.circleMarker(end, {
      radius: 4,
      color: rc,
      weight: 2,
      fillColor: rc,
      fillOpacity: 0.8
    });

    // Calculate midpoint for label
    const midLat = (start.lat + end.lat) / 2;
    const midLng = (start.lng + end.lng) / 2;

    // Create distance label with dynamic width
    const label = L.marker([midLat, midLng], {
      icon: L.divIcon({
        html: `<div class="touch-gl-tilt-nudge"><div style="background: ${labelBg}; color: ${labelText}; padding: 0px 2px 0px 1px; font-family: 'Al Jazeera', 'Helvetica Neue', 'Arial', sans-serif; font-weight: bold; text-shadow: none; text-align: center; line-height: 1.2;">${formattedDistance}</div></div>`,
        iconSize: [dynamicWidth, 25],
        iconAnchor: [dynamicWidth / 2, 12],
        className: ''
      })
    });

    return { line, label, startMarker, endMarker };
  }

  /** @deprecated Use buildCircleShape — kept for any external callers */
  createRegion(start, end) {
    return this.buildCircleShape(start, end, 'region');
  }

  // ===== COLOR MANAGEMENT =====
  
  // Get stroke style based on color (dashed for primary blue + modular light-blue swatch)
  getStrokeStyle() {
    const c = String(this.currentColor || '').toLowerCase();
    const dashedBlues = new Set(['#0066ff', '#b3dfff']);
    const isDashedBlue = dashedBlues.has(c);
    return {
      color: this.currentColor,
      weight: 6,
      opacity: 0.9,
      className: isDashedBlue ? 'telestration-line telestration-animated-dash' : 'telestration-line',
      ...(isDashedBlue && { dashArray: '8,14' })
    };
  }
  
  // Set current color for telestration tools
  setCurrentColor(color) {
    this.currentColor = color;
    window.logger && window.logger.log('telestration', `🎨 Telestration color updated to: ${color}`);
  }

  // Get current color
  getCurrentColor() {
    return this.currentColor;
  }
}

// Export for global use
window.TelestrationTools = TelestrationTools;
