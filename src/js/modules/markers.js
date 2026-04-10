// ===== MARKERS MODULE =====
// Handles animated markers and marker placement
//
// 📋 DOCUMENTATION: See /documentation/MARKER_SYSTEM_ARCHITECTURE.md
// ⚠️  IMPORTANT: Update documentation when modifying marker configurations,
//     asset paths, or the marker generation process.

class MarkerSystem {
  constructor(mapCore) {
    this.mapCore = mapCore;
    this.map = mapCore.getMap();
    
    if (!this.map) {
      window.logger.error('markers', '❌ Map not available in MarkerSystem constructor');
      return;
    }
    
    this.activeMarker = null;
    this.dragging = false; // Flag to track if any marker is being dragged
    
    // Animated marker configurations with new 5-category asset paths
    // Icon anchor (Leaflet): pixel in the display box pinned to lat/lng.
    // - Pin / soldier: default bottom-center [w/2, h] (tip/feet on ground).
    // - Radar / explosion: center [w/2, h/2] — rings and blast read as centered in the cell;
    //   bottom-center made them look like they slide on zoom.
    // - Flags: explicit [26, 72] (pole/base in art).
    this.MARKER_CONFIGS = {
      // Category 1: Static Markers (all with radar-based animation config)
      pin: {
        file: 'assets/onmap_assets/1_markers/1_pin.webp',
        grid: { rows: 1, cols: 1 },
        frames: 1,
        duration: 0,
        displaySize: 54,
        anchor: [23, 40],        
        pauseDuration: 0
      },
      // Individual radar types - similar to flags
      radar_green: {
        file: 'assets/onmap_assets/1_markers/2_radars/1_r_green.webp',
        grid: { rows: 8, cols: 8 },
        frames: 64,
        duration: 4,
        displaySize: 173,
        anchor: null,
        pauseDuration: 0
      },
      radar_red: {
        file: 'assets/onmap_assets/1_markers/2_radars/1_r_red.webp',
        grid: { rows: 12, cols: 12 },
        frames: 144,
        duration: 12, // Even slower animation - increased from 8 to 12 seconds
        displaySize: 173,
        anchor: null,
        pauseDuration: 0
      },
      explosion: {
        file: 'assets/onmap_assets/1_markers/3_explosion.webp',
        grid: { rows: 10, cols: 10 },
        frames: 100,
        duration: 8,
        displaySize: 128,
        anchor: [64, 100],
        pauseDuration: 2
      },
      flag: {
        file: 'assets/onmap_assets/1_markers/4_flag.webp', // Default fallback
        grid: { rows: 9, cols: 9 },
        frames: 81,
        duration: 10,
        displaySize: 76,
        anchor: [26, 72],
        pauseDuration: 0
      },
      // Individual flag types - assuming similar sprite sheet structure
      flag_iran: {
        file: 'assets/onmap_assets/1_markers/4_Flags/1_Iran.webp',
        grid: { rows: 9, cols: 9 },
        frames: 81,
        duration: 10,
        displaySize: 76,
        anchor: [26, 66],
        pauseDuration: 0
      },
      flag_usa: {
        file: 'assets/onmap_assets/1_markers/4_Flags/2_USA.webp',
        grid: { rows: 9, cols: 9 },
        frames: 81,
        duration: 10,
        displaySize: 76,
        anchor: [26, 66],
        pauseDuration: 0
      },
      
      // Category 2: Directional Markers
      soldier: {
        file: 'assets/onmap_assets/2_directional_markers/1_soldier/1_soldier.webp',
        grid: { rows: 6, cols: 6 },
        frames: 35,
        duration: 2,
        displaySize: 78,
        anchor: [50, 56],
        pauseDuration: 0
      }
    };
    
    this.setupMarkerEvents();
  }

  setupMarkerEvents() {
    // Marker placement events are now handled by telestration.js onMapClick
    // This method kept for compatibility but events handled elsewhere
  }

  setActiveMarker(markerType) {
    this.activeMarker = markerType;
    // Active marker type; toolbar .active state is updated from app.js / telestration flows
  }

  clearActiveMarker() {
    this.activeMarker = null;
    this.updateMarkerButtons();
  }

  hasMarkerType(markerType) {
    // Get marker types from configuration if available
    if (window.TOOLBAR_CONFIG && window.TOOLBAR_CONFIG.markers) {
      const configuredMarkers = Object.keys(window.TOOLBAR_CONFIG.markers.items);
      return configuredMarkers.includes(markerType);
    }
    // Fallback to 5-category marker list
    const markerTypes = ['pin', 'radar_green', 'radar_red', 'explosion', 'flag', 'flag_iran', 'flag_usa', 'soldier'];
    return markerTypes.includes(markerType);
  }

  getActiveMarker() {
    return this.activeMarker;
  }
  
  isDragging() {
    return this.dragging;
  }

  updateMarkerButtons() {
    // Clear all active states
    document.querySelectorAll('[id^="marker-"]').forEach(btn => {
      btn.classList.remove('active');
    });
    
    // Set active state
    if (this.activeMarker) {
      const button = document.getElementById(`marker-${this.activeMarker}`);
      if (button) {
        button.classList.add('active');
      }
    }
  }

  /**
   * @param {string} type
   * @param {L.LatLng} latlng
   * @param {{ fromSceneToolbarRestore?: boolean }} [opts] When true (story apply restore only), Undo skips this marker so live telestration/pins stay reversible.
   */
  placeMarker(type, latlng, opts) {
    const options = opts && typeof opts === 'object' ? opts : {};
    let markerIcon;
    
    switch(type) {
      case 'pin':
        markerIcon = this.createPinIcon();
        break;
      case 'radar_green':
      case 'radar_red':
        markerIcon = this.createRadarIcon(type);
        break;
      case 'soldier':
        markerIcon = this.createSoldierIcon();
        break;
      case 'explosion':
        markerIcon = this.createExplosionIcon();
        break;
      case 'flag':
      case 'flag_iran':
      case 'flag_usa':
        markerIcon = this.createFlagIcon(type);
        break;
      default:
        markerIcon = this.createGenericIcon(type);
    }

    const marker = L.marker(latlng, { 
      icon: markerIcon,
      draggable: true  // Enable dragging for all markers
    }).addTo(this.map);
    
    window.logger && window.logger.log('✅ Marker placed on map:', 'markers', type, marker);
    const sm = window.storyManager;
    const toolbarInScenes = !!(sm && typeof sm.showLiveToolbarMarkersEffective === 'function'
      && sm.showLiveToolbarMarkersEffective());
    // Always tag toolbar markers so clear / snapshot can tell them from telestration layers.
    // Persistence in JSON still follows showLiveToolbarMarkers (see story-manager buildStoryPayload).
    marker._touchLiveMarkerKind = type;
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

    return marker;
  }

  /**
   * Add a marker layer to the map (same as placeMarker but no drag handlers / addDrawing).
   * Used by StoryManager so Build marker panel markers use the same map/pane as toolbar markers.
   * Markers are created draggable: true; ON AIR disables dragging via setAppliedMarkersDraggable.
   */
  addMarkerToMap(latlng, icon) {
    if (!this.map) return null;
    return L.marker(latlng, { icon: icon, draggable: true }).addTo(this.map);
  }

  // Backwards compatibility
  createLocationIcon() {
    return this.createPinIcon();
  }

  // ===== UNIFIED ANIMATED MARKER ENGINE =====
  createAnimatedIcon(type) {
    window.logger && window.logger.log(`🎬 createAnimatedIcon called for type: ${type}`, 'markers');
    const config = this.MARKER_CONFIGS[type];
    
    if (!config) {
      window.logger && window.logger.warn(`❌ No animation config found for marker type: ${type}`, 'markers');
      return this.createGenericIcon(type);
    }
    
    window.logger && window.logger.log(`✅ Found config for ${type}:`, 'markers', config);
    
    // Handle static markers
    if (config.static) {
      return L.divIcon({
        html: `<div class="touch-gl-tilt-nudge"><div style="
          width: 48px;
          height: 48px;
          background-image: url('${config.file}');
          background-size: contain;
          background-repeat: no-repeat;
          background-position: center;
          display: block;
        "></div></div>`,
        iconSize: [48, 48],
        iconAnchor: [24, 48],
        className: `static-marker ${type}-marker`
      });
    }
    
    // Create unique animation name
    const animationName = `${type}Animation` + Date.now();
    
    // Calculate total duration including pause
    const totalDuration = config.duration + (config.pauseDuration || 0);
    const animationPortion = config.pauseDuration ? (config.duration / totalDuration) * 100 : 100;
    
    // Generate CSS keyframes
    const style = document.createElement('style');
    let keyframes = `@keyframes ${animationName} {\n`;
    
    // Generate frame positions for animation portion
    for (let i = 0; i < config.frames; i++) {
      const row = Math.floor(i / config.grid.cols);
      const col = i % config.grid.cols;
      const x = col * -config.displaySize;
      const y = row * -config.displaySize;
      const percentage = (i / config.frames * animationPortion).toFixed(2);
      
      keyframes += `  ${percentage}% { background-position: ${x}px ${y}px; }\n`;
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
    
    style.textContent = keyframes;
    document.head.appendChild(style);
    
    // Calculate total sprite size
    const spriteSize = config.displaySize * config.grid.cols;
    
    // Optional per-asset anchor; else bottom-center (grounded markers).
    const iconAnchor = config.anchor || [config.displaySize / 2, config.displaySize / 2];
    
    return L.divIcon({
      html: `<div class="touch-gl-tilt-nudge"><div style="
        width: ${config.displaySize}px;
        height: ${config.displaySize}px;
        background-image: url('${config.file}');
        background-size: ${spriteSize}px ${spriteSize}px;
        background-repeat: no-repeat;
        background-position: 0px 0px;
        animation: ${animationName} ${totalDuration}s step-start infinite;
        display: block;
        overflow: hidden;
      "></div></div>`,
      iconSize: [config.displaySize, config.displaySize],
      iconAnchor: iconAnchor,
      className: `sprite-marker ${type}-marker`
    });
  }

  // ===== INDIVIDUAL MARKER METHODS =====
  createPinIcon() {
    return this.createAnimatedIcon('pin');
  }

  createFlagIcon(flagType = 'flag') {
    return this.createAnimatedIcon(flagType);
  }

  createSoldierIcon() {
    return this.createAnimatedIcon('soldier');
  }

  createRadarIcon(radarType = 'radar') {
    return this.createAnimatedIcon(radarType);
  }

  createExplosionIcon() {
    return this.createAnimatedIcon('explosion');
  }

  createGenericIcon(type) {
    window.logger && window.logger.log(`🔄 FALLBACK: createGenericIcon called for type: ${type}`, 'markers');
    // Get emoji from configuration or use default
    let emoji = '📍'; // default
    if (window.TOOLBAR_CONFIG && window.TOOLBAR_CONFIG.markers && window.TOOLBAR_CONFIG.markers.items[type]) {
      emoji = window.TOOLBAR_CONFIG.markers.items[type].emoji;
    }
    
    return L.divIcon({
      html: `<div class="touch-gl-tilt-nudge"><div class="generic-marker-icon">
               <div class="marker-body">${emoji}</div>
             </div></div>`,
      iconSize: [48, 48],
      iconAnchor: [24, 48],
      className: ''
    });
  }
}

// Export for global use
window.MarkerSystem = MarkerSystem;