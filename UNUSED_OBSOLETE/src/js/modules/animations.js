// ===== ANIMATIONS MODULE =====
// Handles moving objects along drawn paths

class AnimationSystem {
  constructor(mapCore) {
    this.mapCore = mapCore;
    this.map = mapCore.getMap();
    this.currentAnimationType = null;
    this.animationPath = [];
    this.currentAnimationLine = null;
    this.activeAnimations = [];
    
    // Flag to prevent animation interference with marker dragging
    this._markerBeingDragged = false;
    
    this.setupEventHandlers();
  }

  setupEventHandlers() {
    // Animation will be triggered when path drawing is complete
    console.log('ðŸŽ¬ Animation system initialized');
  }

  setAnimationType(type) {
    // If same type is clicked OR null is passed, deselect/deactivate
    if (this.currentAnimationType === type || type === null) {
      console.log('ðŸŽ¬ Deactivating animation system, current type was:', this.currentAnimationType);
      this.currentAnimationType = null;
      this.updateButtonStates('');
      
      // Re-enable all map interactions
      this.map.dragging.enable();
      this.map.scrollWheelZoom.enable();
      this.map.doubleClickZoom.enable();
      this.map.boxZoom.enable();
      
      // Clear any current path
      if (this.currentAnimationLine) {
        this.map.removeLayer(this.currentAnimationLine);
        this.currentAnimationLine = null;
      }
      this.animationPath = [];
      
      // Remove ALL animation event listeners using new pattern
      this.map.off('mousedown', this.onMouseDown);
      this.map.off('mousemove', this.onMouseMove);
      this.map.off('mouseup', this.onMouseUp);
      
      // Remove DOM touch events
      const mapContainer = this.map.getContainer();
      if (this.onTouchStart) {
        mapContainer.removeEventListener('touchstart', this.onTouchStart);
      }
      if (this.onTouchMove) {
        mapContainer.removeEventListener('touchmove', this.onTouchMove);
      }
      if (this.onTouchEnd) {
        mapContainer.removeEventListener('touchend', this.onTouchEnd);
      }
      return;
    }
    
    console.log('ðŸŽ¬ Animation type set to:', type);    console.log('🎬 About to attach mouse events...');    
    // IMPORTANT: Clear telestration tools when switching to animation mode
    if (window.app && window.app.getTelestrationTools()) {
      window.app.getTelestrationTools().clearActiveDrawing();
      window.app.getTelestrationTools().setTool('navigate'); // Reset to navigate
      window.app.getTelestrationTools().clearToolButtons(); // Clear visual button states
    }
    
    // Clear any active markers
    if (window.app && window.app.getMarkerSystem() && window.app.getMarkerSystem().getActiveMarker()) {
      window.app.getMarkerSystem().clearActiveMarker();
    }
    
    this.currentAnimationType = type;
    
    // Clear any existing animation path
    if (this.currentAnimationLine) {
      this.map.removeLayer(this.currentAnimationLine);
      this.currentAnimationLine = null;
    }
    this.animationPath = [];
    
    // Update button states
    this.updateButtonStates(type);
    
    // Remove existing event listeners to avoid duplicates
    this.map.off('mousedown', this.onMouseDown);
    this.map.off('mousemove', this.onMouseMove); 
    this.map.off('mouseup', this.onMouseUp);
    
    // Remove DOM touch events if they exist
    const mapContainer = this.map.getContainer();
    if (this.onTouchStart) {
      mapContainer.removeEventListener('touchstart', this.onTouchStart);
    }
    if (this.onTouchMove) {
      mapContainer.removeEventListener('touchmove', this.onTouchMove);
    }
    if (this.onTouchEnd) {
      mapContainer.removeEventListener('touchend', this.onTouchEnd);
    }
    
    // Store bound functions for proper removal later (telestration pattern)
    this.onMouseDown = (e) => this.onPathStart(e);
    this.onMouseMove = (e) => this.onPathMove(e);
    this.onMouseUp = (e) => this.onPathEnd(e);
    this.onTouchStart = (e) => this.handleTouchStart(e);
    this.onTouchMove = (e) => this.handleTouchMove(e);
    this.onTouchEnd = (e) => this.handleTouchEnd(e);
    
    // Add Leaflet mouse events (arrow function syntax like telestration)
    this.map.on('mousedown', this.onMouseDown);
    // Add DOM touch events (like telestration)
    mapContainer.addEventListener('touchstart', this.onTouchStart, { passive: false });
  }

  updateButtonStates(activeType) {
    // Update visual states of animation buttons - use dynamic selector for any animation
    const buttons = document.querySelectorAll('[id^="anim-"]');
    buttons.forEach(btn => {
      btn.classList.remove('active');
    });
    
    // Set active button based on animation type
    if (activeType) {
      const activeButtonId = `anim-${activeType}`;
      const activeButton = document.getElementById(activeButtonId);
      if (activeButton) {
        activeButton.classList.add('active');
        console.log(`ðŸŽ¬ Button ${activeButtonId} set to active`);
      }
    }
  }

  onPathStart(e) {
    if (!this.currentAnimationType) return;
    

    // CRITICAL: Check if a marker is being dragged
    if (this._markerBeingDragged) {
      console.log('ðŸŽ¬ Ignoring path start - marker is being dragged');
      return;
    }
    
    // CRITICAL: Check if the event is coming from a marker drag operation
    if (this.isMarkerDragEvent(e)) {
      console.log('ðŸŽ¬ Ignoring path start - marker drag detected');
      return;
    }
    
    // Check if user is trying to drag an existing marker
    if (this.isClickingOnMarker(e)) {
      console.log('ðŸŽ¬ Ignoring path start - clicking on existing marker');
      return;
    }
    
    console.log('ðŸŽ¬ Path drawing started for type:', this.currentAnimationType);
    
    // NOW disable map dragging since we're starting to draw (like telestration) 
    this.map.dragging.disable();
    this.map.doubleClickZoom.disable(); 
    this.map.scrollWheelZoom.disable();
    this.map.boxZoom.disable();
    
    // Get starting position
    const latlng = this.getLatLng(e);
    if (!latlng) {
      console.warn('ðŸŽ¬ Could not get valid starting coordinates');
      return;
    }

    console.log('ðŸŽ¬ Path start at:', latlng);
    this.animationPath = [latlng];
    
    // Create dotted line for path preview
    this.currentAnimationLine = L.polyline([latlng], {
      color: '#ff0000',
      weight: 3,
      opacity: 0.8,
      dashArray: '10, 10'
    }).addTo(this.map);
    
    // Touch events added to container for move/end (mouse events already registered upfront)
    const mapContainer = this.map.getContainer();
    mapContainer.addEventListener('touchmove', this.onTouchMove, { passive: false });
    mapContainer.addEventListener('touchend', this.onTouchEnd, { passive: false });
  }

  onPathMove(e) {
    if (!this.currentAnimationType || !this.currentAnimationLine) return;
    
    // CRITICAL: Don't draw path if marker is being dragged
    if (this._markerBeingDragged) {
      return;
    }
    
    const latlng = this.getLatLng(e);
    if (!latlng) {
      console.warn('ðŸŽ¬ Could not get valid move coordinates');
      return;
    }
    
    // Add point to path and update line
    this.animationPath.push(latlng);
    this.currentAnimationLine.addLatLng(latlng);
    
    console.log('ðŸŽ¬ Path extended to:', latlng, 'Total points:', this.animationPath.length);
  }

  onPathEnd(e) {
    if (!this.currentAnimationType) return;
    

    console.log('ðŸŽ¬ Path drawing ended');
    
    // Re-enable map interactions (like telestration)
    this.map.dragging.enable();
    this.map.doubleClickZoom.enable();
    this.map.scrollWheelZoom.enable();
    this.map.boxZoom.enable();
    
    // Only remove DOM touch events that were added for this specific path
    const mapContainer = this.map.getContainer();
    mapContainer.removeEventListener('touchmove', this.onTouchMove);
    mapContainer.removeEventListener('touchend', this.onTouchEnd);
    
    // Start animation if we have a path
    if (this.animationPath.length >= 2) {
      console.log('ðŸŽ¬ Starting animation with', this.animationPath.length, 'points');
      this.startAnimation();
    } else {
      // If no valid path, clear everything but keep button active
      console.log('ðŸŽ¬ Path too short, clearing');
      if (this.currentAnimationLine) {
        this.map.removeLayer(this.currentAnimationLine);
        this.currentAnimationLine = null;
      }
      this.animationPath = [];
    }
    
    // Don't clear animation type here - let it stay active for multiple paths
    // this.currentAnimationType = null;
    // this.updateButtonStates('');
  }

  // DOM-level touch handlers (like telestration - convert DOM events to map events)
  handleTouchStart(e) {
    if (!this.currentAnimationType) return;
    
    if (e.touches && e.touches.length === 1) {
      const touch = e.touches[0];
      const rect = this.map.getContainer().getBoundingClientRect();
      const x = touch.clientX - rect.left;
      const y = touch.clientY - rect.top;
      const latlng = this.map.containerPointToLatLng([x, y]);
      
      if (latlng && !isNaN(latlng.lat) && !isNaN(latlng.lng)) {
        // Create a synthetic event object like Leaflet mouse events
        const syntheticEvent = {
          latlng: latlng,
          originalEvent: e
        };
        this.onPathStart(syntheticEvent);
      }
    }
  }

  handleTouchMove(e) {
    if (!this.currentAnimationType || !this.currentAnimationLine) return;
    
    if (e.touches && e.touches.length === 1) {
      const touch = e.touches[0];
      const rect = this.map.getContainer().getBoundingClientRect();
      const x = touch.clientX - rect.left;
      const y = touch.clientY - rect.top;
      const latlng = this.map.containerPointToLatLng([x, y]);
      
      if (latlng && !isNaN(latlng.lat) && !isNaN(latlng.lng)) {
        // Create a synthetic event object like Leaflet mouse events
        const syntheticEvent = {
          latlng: latlng,
          originalEvent: e
        };
        this.onPathMove(syntheticEvent);
      }
    }
  }

  handleTouchEnd(e) {
    if (!this.currentAnimationType) return;
    
    // Create a synthetic event object
    const syntheticEvent = {
      originalEvent: e
    };
    this.onPathEnd(syntheticEvent);
  }

  getLatLng(e) {
    let latlng = null;
    
    if (e.latlng) {
      latlng = e.latlng;
    }
    // Handle touch events
    else if (e.originalEvent && e.originalEvent.touches && e.originalEvent.touches.length > 0) {
      const touch = e.originalEvent.touches[0];
      const containerPoint = this.map.mouseEventToContainerPoint({
        clientX: touch.clientX,
        clientY: touch.clientY
      });
      latlng = this.map.containerPointToLatLng(containerPoint);
    }
    // Handle mouse events without latlng
    else if (e.containerPoint) {
      latlng = this.map.containerPointToLatLng(e.containerPoint);
    }
    
    // Validate the coordinates before returning
    if (latlng && this.isValidLatLng(latlng)) {
      return latlng;
    } else {
      console.warn('ðŸŽ¬ Invalid coordinates detected:', latlng);
      return null;
    }
  }

  // Helper method to validate lat/lng coordinates
  isValidLatLng(latlng) {
    return latlng && 
           typeof latlng.lat === 'number' && 
           typeof latlng.lng === 'number' && 
           !isNaN(latlng.lat) && 
           !isNaN(latlng.lng) &&
           latlng.lat >= -90 && 
           latlng.lat <= 90 && 
           latlng.lng >= -180 && 
           latlng.lng <= 180;
  }

  // Helper method to detect if event is from marker drag
  isMarkerDragEvent(e) {
    // Check if the original target is a marker element
    if (e.originalEvent && e.originalEvent.target) {
      const target = e.originalEvent.target;
      
      // Look for common marker class names and elements
      if (target.closest('.leaflet-marker-icon') || 
          target.closest('.leaflet-div-icon') ||
          target.closest('.marker-icon') ||
          target.classList.contains('leaflet-marker-icon') ||
          target.classList.contains('leaflet-div-icon')) {
        return true;
      }
    }
    
    return false;
  }

  // Helper method to detect if clicking on existing marker
  isClickingOnMarker(e) {
    // Check if there are any markers at this position
    const point = this.map.latLngToContainerPoint(this.getLatLng(e));
    const tolerance = 20; // 20 pixel tolerance
    
    // Get all markers from the map
    this.map.eachLayer((layer) => {
      if (layer instanceof L.Marker) {
        const markerPoint = this.map.latLngToContainerPoint(layer.getLatLng());
        const distance = Math.sqrt(
          Math.pow(point.x - markerPoint.x, 2) + 
          Math.pow(point.y - markerPoint.y, 2)
        );
        
        if (distance <= tolerance) {
          return true; // Clicking near a marker
        }
      }
    });
    
    return false;
  }

  startAnimation() {
    // Check if MovingMarker plugin is loaded
    if (typeof L.MovingMarker === 'undefined' && typeof L.movingMarker === 'undefined') {
      console.error('ðŸŽ¬ L.MovingMarker plugin not loaded! Using fallback animation');
    } else {
      console.log('ðŸŽ¬ L.MovingMarker plugin is available');
    }
    
    if (this.animationPath.length < 2) {
      console.warn('ðŸŽ¬ Path too short for animation:', this.animationPath.length);
      return;
    }

    // Validate all path coordinates
    const validPath = this.animationPath.filter(point => this.isValidLatLng(point));
    if (validPath.length < 2) {
      console.error('ðŸŽ¬ Not enough valid coordinates in path:', validPath.length);
      return;
    }
    
    // Use the valid path
    this.animationPath = validPath;

    console.log('ðŸŽ¬ Starting animation with path:', this.animationPath);

    // Create animated object marker
    const objectIcon = this.getObjectIcon(this.currentAnimationType);
    
    // Use L.movingMarker for smooth animation
    if (L.movingMarker) {
      const movingMarker = L.movingMarker(this.animationPath, {
        icon: objectIcon,
        autostart: true
      }).addTo(this.map);
      
      // Start the animation
      movingMarker.start();
      
      console.log('ðŸŽ¬ MovingMarker animation started');
      
      // Store animation data
      const animationData = {
        object: movingMarker,
        path: [...this.animationPath],
        pathLine: this.currentAnimationLine,
        type: this.currentAnimationType,
        plugin: 'MovingMarker'
      };

      this.activeAnimations.push(animationData);
      this.mapCore.allDrawings.push(this.currentAnimationLine);
      this.mapCore.allDrawings.push(movingMarker);
      
    } else {
      console.error('ðŸŽ¬ MovingMarker plugin not available, falling back to basic animation');
      this.fallbackAnimation();
    }
    
    // Reset path data for next animation (but keep animation type active)
    this.currentAnimationLine = null;
    this.animationPath = [];
  }

  calculateRealisticDuration() {
    // Calculate duration based on path length for realistic speed
    // Assume average speed: planes ~500km/h, tanks ~50km/h, rockets ~1000km/h
    let totalDistance = 0;
    
    for (let i = 1; i < this.animationPath.length; i++) {
      totalDistance += this.map.distance(this.animationPath[i-1], this.animationPath[i]);
    }
    
    // Speed in meters per second
    const speeds = {
      plane: 139,    // ~500 km/h
      tank: 14,      // ~50 km/h  
      rocket: 278    // ~1000 km/h
    };
    
    const speed = speeds[this.currentAnimationType] || speeds.plane;
    const duration = (totalDistance / speed) * 1000; // Convert to milliseconds
    
    // Clamp duration between 2-10 seconds for good UX
    return Math.max(2000, Math.min(10000, duration));
  }

  calculateCustomAnimationDuration() {
    // Calculate total distance
    let totalDistance = 0;
    for (let i = 1; i < this.animationPath.length; i++) {
      totalDistance += this.map.distance(this.animationPath[i-1], this.animationPath[i]);
    }
    
    // Base speed: 10ms per pixel for realistic broadcast timing
    const baseTimePerPixel = 10; // milliseconds
    return Math.max(2000, totalDistance * baseTimePerPixel); // Minimum 2 seconds
  }

  fallbackAnimation() {
    // Enhanced fallback animation without plugin
    console.log('ðŸŽ¬ Using enhanced fallback animation');
    console.log('ðŸŽ¬ Animation path:', this.animationPath);
    console.log('ðŸŽ¬ First point:', this.animationPath[0]);
    console.log('ðŸŽ¬ Point type:', typeof this.animationPath[0]);
    console.log('ðŸŽ¬ Point keys:', Object.keys(this.animationPath[0] || {}));
    
    if (!this.animationPath || this.animationPath.length === 0) {
      console.error('ðŸŽ¬ No animation path available');
      return;
    }
    
    const objectIcon = this.getObjectIcon(this.currentAnimationType);
    
    // Simple approach - use the coordinate directly if it's a LatLng
    let startCoord = this.animationPath[0];
    if (startCoord && typeof startCoord === 'object') {
      // Try different coordinate formats
      if (startCoord.lat !== undefined && startCoord.lng !== undefined) {
        startCoord = [startCoord.lat, startCoord.lng];
      } else if (Array.isArray(startCoord) && startCoord.length >= 2) {
        startCoord = [startCoord[0], startCoord[1]];
      } else {
        console.error('ðŸŽ¬ Unknown coordinate format:', startCoord);
        return;
      }
    }
    
    console.log('ðŸŽ¬ Using start coordinate:', startCoord);
    
    const animatedObject = L.marker(startCoord, {
      icon: objectIcon,
      zIndexOffset: 1000
    }).addTo(this.map);

    // Simple step-by-step animation (safer approach)
    let currentIndex = 0;
    const stepTime = 200; // 200ms per step
    
    const animateStep = () => {
      if (currentIndex < this.animationPath.length - 1) {
        currentIndex++;
        let nextCoord = this.animationPath[currentIndex];
        
        // Convert coordinate format
        if (nextCoord && typeof nextCoord === 'object') {
          if (nextCoord.lat !== undefined && nextCoord.lng !== undefined) {
            nextCoord = [nextCoord.lat, nextCoord.lng];
          } else if (Array.isArray(nextCoord) && nextCoord.length >= 2) {
            nextCoord = [nextCoord[0], nextCoord[1]];
          }
        }
        
        animatedObject.setLatLng(nextCoord);
        setTimeout(animateStep, stepTime);
      } else {
        console.log('ðŸŽ¬ Fallback animation completed');
      }
    };
    
    setTimeout(animateStep, stepTime);
    
    // Store animation data
    const animationData = {
      object: animatedObject,
      path: [...this.animationPath],
      pathLine: this.currentAnimationLine,
      type: this.currentAnimationType,
      fallback: true
    };

    this.activeAnimations.push(animationData);
    this.mapCore.allDrawings.push(this.currentAnimationLine);
    this.mapCore.allDrawings.push(animatedObject);
  }

  getObjectIcon(type) {
    // Different colors for different animation types
    const colors = {
      plane: '#1e90ff',    // Blue for aircraft
      rocket: '#ff4444',   // Red for rockets/missiles  
      drone: '#00aa00',    // Green for drones
      tank: '#8b4513',     // Brown for ground vehicles
      ship: '#4169e1',     // Navy blue for naval vessels
      helicopter: '#ff8c00' // Orange for helicopters
    };
    
    const color = colors[type] || '#00a8ff'; // Default blue
    
    const arrowSvg = `
      <svg width="36" height="36" style="transform: rotate(0deg); filter: none;">
        <polygon points="18,4 28,28 18,22 8,28" 
                 fill="${color}" 
                 stroke="${color}" 
                 stroke-width="2"
                 style="filter: drop-shadow(2px 2px 4px rgba(0,0,0,0.5));"/>
      </svg>`;

    return L.divIcon({
      className: 'telestration-arrow animated-arrow',
      html: arrowSvg,
      iconSize: [36, 36],
      iconAnchor: [18, 18]  // Exact same as telestration arrow
    });
  }

  calculateAnimationDuration() {
    // Calculate total distance and set duration (adjust speed as needed)
    let totalDistance = 0;
    for (let i = 1; i < this.animationPath.length; i++) {
      totalDistance += this.map.distance(this.animationPath[i-1], this.animationPath[i]);
    }
    
    // Speed: 1000 meters per second (adjust as needed)
    const speed = 1000; // m/s
    return Math.max(2000, totalDistance / speed * 1000); // minimum 2 seconds
  }

  animateObject(animationData) {
    const { object, path, duration, startTime } = animationData;
    const elapsed = Date.now() - startTime;
    const progress = Math.min(elapsed / duration, 1);

    if (progress >= 1) {
      // Animation complete
      object.setLatLng(path[path.length - 1]);
      return;
    }

    // Calculate current position along path
    const position = this.getPositionAlongPath(path, progress);
    const rotation = this.getRotationAlongPath(path, progress);
    
    // Update object position
    object.setLatLng(position.latlng);
    
    // Update rotation
    const iconElement = object.getElement();
    if (iconElement) {
      iconElement.style.transform = `rotate(${rotation}deg)`;
      iconElement.style.transition = 'none';
    }

    // Continue animation
    requestAnimationFrame(() => this.animateObject(animationData));
  }

  getPositionAlongPath(path, progress) {
    if (path.length < 2) return { latlng: path[0], index: 0 };

    // Calculate total path length
    let totalLength = 0;
    const segments = [];
    
    for (let i = 1; i < path.length; i++) {
      const segmentLength = this.map.distance(path[i-1], path[i]);
      segments.push({
        start: path[i-1],
        end: path[i],
        length: segmentLength,
        cumulativeLength: totalLength + segmentLength
      });
      totalLength += segmentLength;
    }

    // Find which segment we're in
    const targetLength = progress * totalLength;
    let currentLength = 0;
    
    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i];
      if (targetLength <= segment.cumulativeLength) {
        // We're in this segment
        const segmentProgress = (targetLength - currentLength) / segment.length;
        const lat = segment.start.lat + (segment.end.lat - segment.start.lat) * segmentProgress;
        const lng = segment.start.lng + (segment.end.lng - segment.start.lng) * segmentProgress;
        
        return { 
          latlng: L.latLng(lat, lng),
          index: i 
        };
      }
      currentLength = segment.cumulativeLength;
    }

    // If we get here, return the last point
    return { latlng: path[path.length - 1], index: path.length - 1 };
  }

  getRotationAlongPath(path, progress) {
    const position = this.getPositionAlongPath(path, progress);
    const currentIndex = position.index;
    
    if (currentIndex >= path.length - 1) {
      // Use last segment direction
      const prevPoint = path[path.length - 2];
      const currPoint = path[path.length - 1];
      return this.calculateBearing(prevPoint, currPoint);
    }

    const currentPoint = path[currentIndex];
    const nextPoint = path[currentIndex + 1];
    return this.calculateBearing(currentPoint, nextPoint);
  }

  calculateBearing(point1, point2) {
    const lat1 = point1.lat * Math.PI / 180;
    const lat2 = point2.lat * Math.PI / 180;
    const deltaLng = (point2.lng - point1.lng) * Math.PI / 180;

    const y = Math.sin(deltaLng) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLng);

    const bearing = Math.atan2(y, x) * 180 / Math.PI;
    return (bearing + 360) % 360; // Normalize to 0-360
  }

  clearAnimations() {
    // Stop all active animations
    this.activeAnimations.forEach(anim => {
      if (anim.object) {
        this.map.removeLayer(anim.object);
      }
    });
    this.activeAnimations = [];
  }

  // Deactivate animation system but keep completed animations visible
  deactivate() {
    this.setAnimationType(null);
  }

  cleanup() {
    // Clear all animations
    this.clearAnimations();
    
    // Remove any active path drawing
    if (this.currentAnimationLine) {
      this.map.removeLayer(this.currentAnimationLine);
      this.currentAnimationLine = null;
    }
    
    // Remove event listeners using new pattern
    this.map.off('mousedown', this.onMouseDown);
    this.map.off('mousemove', this.onMouseMove);
    this.map.off('mouseup', this.onMouseUp);
    
    // Remove DOM touch events
    const mapContainer = this.map.getContainer();
    if (this.onTouchStart) {
      mapContainer.removeEventListener('touchstart', this.onTouchStart);
    }
    if (this.onTouchMove) {
      mapContainer.removeEventListener('touchmove', this.onTouchMove);
    }
    if (this.onTouchEnd) {
      mapContainer.removeEventListener('touchend', this.onTouchEnd);
    }
    
    // Re-enable all map interactions
    this.map.dragging.enable();
    this.map.scrollWheelZoom.enable();
    this.map.doubleClickZoom.enable();
    this.map.boxZoom.enable();
    
    // Reset state
    this.currentAnimationType = null;
    this.animationPath = [];
    this.updateButtonStates('');
  }
}

// Make AnimationSystem available globally
window.AnimationSystem = AnimationSystem;
