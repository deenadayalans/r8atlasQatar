/*
 * Leaflet.MovingMarker - Smooth Continuous Animation
 * Optimized for super smooth marker motion along paths
 */
L.MovingMarker = L.Marker.extend({
  options: {
    autostart: false,
    loop: false,
    loopPause: 0,     // Pause time between loops in milliseconds (internal)
    duration: 2000,   // Total animation duration in ms
    easing: true,     // Enable gentle ease-in and ease-out
    autoSmooth: true  // Enable automatic path smoothing between waypoints
  },

  initialize: function (latlngs, options) {

    L.Marker.prototype.initialize.call(this, latlngs[0], options);
    this._latlngs = latlngs;
    this._animationId = null;
    this._startTime = null;
    this._isAnimating = false;
    
    // Rotation smoothing variables
    this._currentRotation = 0;
    this._targetRotation = 0;
    this._rotationSmooth = 0.04; // Ultra-aggressive smoothing to eliminate micro-flicker
    
    // Position smoothing to eliminate micro-stutters
    this._lastPosition = null;
    this._positionSmooth = 0.85; // Position smoothing factor
    
    this.setLatLng(latlngs[0]);
  },

  start: function() {
    if (!this._latlngs || this._latlngs.length < 2) return;
    if (this._isAnimating) return;
    
    // Reset final bearing phase flag for new animation
    this._finalBearingPhase = false;
    
    // window.logger.log('🚀 Starting SUPER SMOOTH animation with', this._latlngs.length, 'points', 'animation');
    // window.logger.log(`🎯 MovingMarker using duration: ${this.options.duration}ms (${(this.options.duration/1000).toFixed(1)}s)`, 'animation');
    this._isAnimating = true;
    this._startTime = performance.now();
    
    // Pre-calculate path segments for smooth interpolation
    this._preparePathData();
    
    // Initialize smooth rotation with the first segment bearing to prevent initial jump
    if (this._segments.length > 0) {
      const firstBearing = this._segments[0].bearing;
      // Get baseDirection from animation config if available
      let baseDirection = 270; // Default west-facing
      if (window.app && window.app.pathAnimations && window.app.pathAnimations.PATH_ANIMATION_CONFIGS) {
        const currentType = window.app.pathAnimations.currentAnimationType;
        const config = window.app.pathAnimations.PATH_ANIMATION_CONFIGS[currentType];
        if (config && config.baseDirection !== undefined) {
          baseDirection = config.baseDirection;
        }
      }
      
      let initialRotation = firstBearing - baseDirection;
      while (initialRotation > 180) initialRotation -= 360;
      while (initialRotation < -180) initialRotation += 360;
      
      // Set initial rotation DIRECTLY - bypass anti-flicker for proper first frame
      this._currentRotation = initialRotation;
      this._targetRotation = initialRotation;
      this.setRotation(initialRotation); // Direct application for perfect first frame
    }
    
    // Start smooth continuous animation
    this._animate();
  },

  _preparePathData: function() {
    this._segments = [];
    this._totalDistance = 0;
    
    // Apply auto smoothing if enabled
    const pathPoints = this.options.autoSmooth ? this._createSmoothedPath(this._latlngs) : this._latlngs;
    
    for (let i = 0; i < pathPoints.length - 1; i++) {
      const start = L.latLng(pathPoints[i]);
      const end = L.latLng(pathPoints[i + 1]);
      const distance = start.distanceTo(end);
      
      this._segments.push({
        start: start,
        end: end,
        distance: distance,
        bearing: this.calculateBearing(start, end)
      });
      
      this._totalDistance += distance;
    }
  },

  // Create smooth curves between waypoints using Catmull-Rom interpolation
  _createSmoothedPath: function(waypoints) {
    if (waypoints.length <= 2) return waypoints;
    
    const smoothedPath = [];
    
    // Add first waypoint
    smoothedPath.push(waypoints[0]);
    
    // Create smooth curves between each pair of waypoints
    for (let i = 0; i < waypoints.length - 1; i++) {
      const p0 = i > 0 ? L.latLng(waypoints[i - 1]) : L.latLng(waypoints[i]);
      const p1 = L.latLng(waypoints[i]);
      const p2 = L.latLng(waypoints[i + 1]);
      const p3 = i < waypoints.length - 2 ? L.latLng(waypoints[i + 2]) : L.latLng(waypoints[i + 1]);
      
      // Generate smooth curve between p1 and p2 (pass total waypoints for smart smoothing)
      const curvePoints = this._generateCatmullRomSegment(p0, p1, p2, p3, waypoints.length);
      
      // Add curve points (skip first to avoid duplicates)
      for (let j = 1; j < curvePoints.length; j++) {
        smoothedPath.push(curvePoints[j]);
      }
    }
    
    return smoothedPath;
  },

  // Generate smooth curve segment using Catmull-Rom spline
  _generateCatmullRomSegment: function(p0, p1, p2, p3, totalWaypoints) {
    const points = [];
    // For ultra-short paths with few waypoints, use minimal smoothing
    let numPoints = 6; // Default moderate smoothing
    if (totalWaypoints <= 2) {
      numPoints = 2; // Minimal smoothing for tiny paths
    } else if (totalWaypoints <= 4) {
      numPoints = 3; // Light smoothing for short paths
    }
    
    for (let i = 0; i <= numPoints; i++) {
      const t = i / numPoints;
      const t2 = t * t;
      const t3 = t2 * t;
      
      // Catmull-Rom basis functions
      const b0 = -0.5 * t3 + t2 - 0.5 * t;
      const b1 = 1.5 * t3 - 2.5 * t2 + 1;
      const b2 = -1.5 * t3 + 2 * t2 + 0.5 * t;
      const b3 = 0.5 * t3 - 0.5 * t2;
      
      const lat = b0 * p0.lat + b1 * p1.lat + b2 * p2.lat + b3 * p3.lat;
      const lng = b0 * p0.lng + b1 * p1.lng + b2 * p2.lng + b3 * p3.lng;
      
      points.push({ lat: lat, lng: lng });
    }
    
    return points;
  },

  _animate: function() {
    if (!this._isAnimating) return;
    
    const currentTime = performance.now();
    const elapsed = currentTime - this._startTime;
    const linearProgress = Math.min(elapsed / this.options.duration, 1);
    
    // Apply easing if enabled
    const progress = this.options.easing ? this._applyEasing(linearProgress) : linearProgress;
    
    // Get current position along the path using eased progress
    const position = this._getPositionAtProgress(progress);
    
    if (position) {
      // Store previous position for accurate bearing calculation
      const previousPosition = this.getLatLng();
      
      this.setLatLng(position.latlng);
      
      // Calculate bearing based on actual movement direction for accurate path following
      let movementBearing = position.bearing;
      
      // If we have moved significantly, calculate bearing from actual movement
      if (previousPosition) {
        const distance = previousPosition.distanceTo(position.latlng);
        if (distance > 1) { // Only calculate bearing if we've moved meaningfully
          movementBearing = this.calculateBearing(previousPosition, position.latlng);
        }
      }
      
      // Use proper rotation system for path following
      this._updatePathFollowingRotation(movementBearing);
      
      // Apply dynamic scaling if configured (4-point scale: start, early, mid, end)
      if (this.options.scale && Array.isArray(this.options.scale) && this.options.scale.length === 4) {
        const [startScale, earlyScale, midScale, endScale] = this.options.scale;
        let currentScale;
        
        if (progress <= 0.333) {
          // First third: interpolate from start to early
          const segmentProgress = progress * 3; // 0.0 to 1.0
          currentScale = startScale + (earlyScale - startScale) * segmentProgress;
        } else if (progress <= 0.667) {
          // Second third: interpolate from early to mid
          const segmentProgress = (progress - 0.333) * 3; // 0.0 to 1.0
          currentScale = earlyScale + (midScale - earlyScale) * segmentProgress;
        } else {
          // Final third: interpolate from mid to end
          const segmentProgress = (progress - 0.667) * 3; // 0.0 to 1.0
          currentScale = midScale + (endScale - midScale) * segmentProgress;
        }
        
        // Store scale for rotation function to combine transforms
        this._currentScale = currentScale;
      } else if (this.options.scale && Array.isArray(this.options.scale) && this.options.scale.length === 3) {
        // Fallback to 3-point system for backward compatibility
        const [startScale, middleScale, endScale] = this.options.scale;
        let currentScale;
        
        if (progress <= 0.5) {
          // First half: interpolate from start to middle
          const halfProgress = progress * 2; // 0.0 to 1.0
          currentScale = startScale + (middleScale - startScale) * halfProgress;
        } else {
          // Second half: interpolate from middle to end  
          const halfProgress = (progress - 0.5) * 2; // 0.0 to 1.0
          currentScale = middleScale + (endScale - middleScale) * halfProgress;
        }
        
        // Store scale for rotation function to combine transforms
        this._currentScale = currentScale;
      } else {
        // Fallback to old startScale/endScale system or default
        if (this.options.startScale !== undefined && this.options.endScale !== undefined) {
          const currentScale = this.options.startScale + 
            (this.options.endScale - this.options.startScale) * progress;
          this._currentScale = currentScale;
        } else {
          this._currentScale = 1.0; // Default scale
        }
      }
      
      // Apply dynamic opacity if configured (4-point opacity: start, early, mid, end)
      if (this.options.opacity && Array.isArray(this.options.opacity) && this.options.opacity.length === 4) {
        const [startOpacity, earlyOpacity, midOpacity, endOpacity] = this.options.opacity;
        let currentOpacity;
        
        if (progress <= 0.333) {
          // First third: interpolate from start to early
          const segmentProgress = progress * 3; // 0.0 to 1.0
          currentOpacity = startOpacity + (earlyOpacity - startOpacity) * segmentProgress;
        } else if (progress <= 0.667) {
          // Second third: interpolate from early to mid
          const segmentProgress = (progress - 0.333) * 3; // 0.0 to 1.0
          currentOpacity = earlyOpacity + (midOpacity - earlyOpacity) * segmentProgress;
        } else {
          // Final third: interpolate from mid to end
          const segmentProgress = (progress - 0.667) * 3; // 0.0 to 1.0
          currentOpacity = midOpacity + (endOpacity - midOpacity) * segmentProgress;
        }
        
        // Store opacity for rotation function to combine styles
        this._currentOpacity = currentOpacity;
      } else if (this.options.opacity && Array.isArray(this.options.opacity) && this.options.opacity.length === 3) {
        // Fallback to 3-point system for backward compatibility
        const [startOpacity, middleOpacity, endOpacity] = this.options.opacity;
        let currentOpacity;
        
        if (progress <= 0.5) {
          // First half: interpolate from start to middle
          const halfProgress = progress * 2; // 0.0 to 1.0
          currentOpacity = startOpacity + (middleOpacity - startOpacity) * halfProgress;
        } else {
          // Second half: interpolate from middle to end
          const halfProgress = (progress - 0.5) * 2; // 0.0 to 1.0
          currentOpacity = middleOpacity + (endOpacity - middleOpacity) * halfProgress;
        }
        
        // Store opacity for rotation function to combine styles
        this._currentOpacity = currentOpacity;
      } else {
        this._currentOpacity = 1.0; // Default opacity
      }
    }
    
    // Continue animation if not complete
    if (progress < 1) {
      this._animationId = requestAnimationFrame(() => this._animate());
    } else {
      window.logger && window.logger.log('✅ Animation completed!', 'animation');
      this._isAnimating = false;
      
      // Disable final bearing adjustment entirely to prevent any final frame twist
      // The smooth rotation system already handles path direction perfectly
      window.logger && window.logger.log('✅ Skipping final bearing adjustment - smooth rotation system handles this', 'animation');
      
      // Only preserve scale for missiles that need to disappear
      if (this.options.scale && Array.isArray(this.options.scale) && this.options.scale.length === 3) {
        const [startScale, middleScale, endScale] = this.options.scale;
        this._currentScale = endScale;
        window.logger && window.logger.log(`🎯 Preserving final scale: ${endScale}`, 'animation');
      }
      
      // Fire completion event for custom handlers
      this.fire('ended', { marker: this });
      
      // Handle looping if enabled
      if (this.options.loop) {
        if (this.options.loopPause && this.options.loopPause > 0) {
          // Pause before restarting
          setTimeout(() => {
            if (this.options.loop) { // Check again in case loop was disabled during pause
              this.start();
            }
          }, this.options.loopPause);
        } else {
          // Restart immediately
          this.start();
        }
      }
    }
  },

  _getPositionAtProgress: function(progress) {
    if (!this._segments || this._segments.length === 0) return null;
    
    const targetDistance = progress * this._totalDistance;
    let currentDistance = 0;
    
    // Find which segment we're on
    for (let i = 0; i < this._segments.length; i++) {
      const segment = this._segments[i];
      
      if (currentDistance + segment.distance >= targetDistance) {
        // We're on this segment - interpolate position
        const segmentProgress = (targetDistance - currentDistance) / segment.distance;
        
        const lat = segment.start.lat + (segment.end.lat - segment.start.lat) * segmentProgress;
        const lng = segment.start.lng + (segment.end.lng - segment.start.lng) * segmentProgress;
        const currentPos = L.latLng(lat, lng);
        
        // Calculate smooth bearing by looking ahead slightly
        const smoothBearing = this._calculateSmoothBearing(progress, currentPos);
        
        return {
          latlng: currentPos,
          bearing: smoothBearing
        };
      }
      
      currentDistance += segment.distance;
    }
    
    // Return last point if we've gone beyond
    const lastSegment = this._segments[this._segments.length - 1];
    return {
      latlng: lastSegment.end,
      bearing: lastSegment.bearing
    };
  },
  
  _calculateSmoothBearing: function(progress, currentPos) {
    // Fix last frame twist: For final frames, use the last segment bearing directly
    // This prevents look-ahead calculations that can cause erratic final rotation
    if (progress > 0.95) {
      // Only log once when entering final bearing phase to avoid spam
      if (!this._finalBearingPhase) {
        this._finalBearingPhase = true;
        window.logger && window.logger.log(`🎯 Final frame bearing fix: Using last segment bearing (progress: ${progress.toFixed(3)})`, 'animation');
      }
      return this._segments[this._segments.length - 1].bearing;
    }
    
    // Enhanced look ahead with increased distance and multi-point smoothing for ultra-smoothness
    const lookAheadDistance = 0.12; // 12% ahead - increased for even smoother rotation prediction  
    const lookAheadProgress = Math.min(progress + lookAheadDistance, 1.0);
    
    // Calculate multiple look-ahead points for averaged bearing prediction - increased points for ultra-smooth
    const lookAheadPoints = [];
    const stepSize = lookAheadDistance / 5; // 5 intermediate points for better averaging
    
    for (let step = 1; step <= 5; step++) {
      const stepProgress = Math.min(progress + stepSize * step, 1.0);
      const stepDistance = stepProgress * this._totalDistance;
      let runningDistance = 0;
      
      for (let i = 0; i < this._segments.length; i++) {
        const segment = this._segments[i];
        
        if (runningDistance + segment.distance >= stepDistance) {
          const segmentProgress = (stepDistance - runningDistance) / segment.distance;
          const stepLat = segment.start.lat + (segment.end.lat - segment.start.lat) * segmentProgress;
          const stepLng = segment.start.lng + (segment.end.lng - segment.start.lng) * segmentProgress;
          lookAheadPoints.push(L.latLng(stepLat, stepLng));
          break;
        }
        runningDistance += segment.distance;
      }
    }
    
    // Average the bearings to multiple look-ahead points for ultra-smooth direction prediction
    if (lookAheadPoints.length > 0) {
      let totalBearing = 0;
      let validBearings = 0;
      
      for (const point of lookAheadPoints) {
        const bearing = this.calculateBearing(currentPos, point);
        totalBearing += bearing;
        validBearings++;
      }
      
      if (validBearings > 0) {
        return totalBearing / validBearings;
      }
    }
    
    // Fallback: single look-ahead point
    const targetDistance = lookAheadProgress * this._totalDistance;
    let runningDistance = 0;
    
    for (let i = 0; i < this._segments.length; i++) {
      const segment = this._segments[i];
      
      if (runningDistance + segment.distance >= targetDistance) {
        const segmentProgress = (targetDistance - runningDistance) / segment.distance;
        const lookAheadLat = segment.start.lat + (segment.end.lat - segment.start.lat) * segmentProgress;
        const lookAheadLng = segment.start.lng + (segment.end.lng - segment.start.lng) * segmentProgress;
        const lookAheadPos = L.latLng(lookAheadLat, lookAheadLng);
        
        return this.calculateBearing(currentPos, lookAheadPos);
      }
      
      runningDistance += segment.distance;
    }
    
    // Final fallback to current segment bearing
    const targetDistanceForSegment = progress * this._totalDistance;
    runningDistance = 0;
    
    for (let i = 0; i < this._segments.length; i++) {
      const segment = this._segments[i];
      if (runningDistance + segment.distance >= targetDistanceForSegment) {
        return segment.bearing;
      }
      runningDistance += segment.distance;
    }
    
    return this._segments[this._segments.length - 1].bearing;
  },

  _setFinalBearing: function() {
    if (!this._latlngs || this._latlngs.length < 2) return;
    
    // Calculate overall path direction from start to end for final bearing
    const startPoint = L.latLng(this._latlngs[0]);
    const endPoint = L.latLng(this._latlngs[this._latlngs.length - 1]);
    
    // If path is too short, look at the last significant segment
    let finalBearing;
    if (this._segments && this._segments.length > 0) {
      // Use the last meaningful segment's bearing instead of tiny extensions
      let meaningfulSegmentIndex = this._segments.length - 1;
      
      // Look backwards for a segment with meaningful distance
      while (meaningfulSegmentIndex > 0 && this._segments[meaningfulSegmentIndex].distance < 5) {
        meaningfulSegmentIndex--;
      }
      
      finalBearing = this._segments[meaningfulSegmentIndex].bearing;
    } else {
      // Fallback: calculate bearing from start to end
      finalBearing = this.calculateBearing(startPoint, endPoint);
    }
    
    // CRITICAL: Calculate and preserve final scale for missiles that should disappear
    if (this.options.scale && Array.isArray(this.options.scale) && this.options.scale.length === 3) {
      const [startScale, middleScale, endScale] = this.options.scale;
      this._currentScale = endScale; // Set final scale (0.0 for missiles)
      window.logger && window.logger.log(`🎯 Preserving final scale: ${endScale}`, 'animation');
    }
    
    // Set the final rotation with preserved scale - but only if significantly different to avoid flicker
    this._setSmoothFinalBearing(finalBearing);
    window.logger && window.logger.log(`🎯 Set final bearing to ${finalBearing.toFixed(1)}°`, 'animation');
  },
  
  _setSmoothFinalBearing: function(finalBearing) {
    // Get baseDirection from animation config if available
    let baseDirection = 270; // Default west-facing
    if (window.app && window.app.pathAnimations && window.app.pathAnimations.PATH_ANIMATION_CONFIGS) {
      const currentType = window.app.pathAnimations.currentAnimationType;
      const config = window.app.pathAnimations.PATH_ANIMATION_CONFIGS[currentType];
      if (config && config.baseDirection !== undefined) {
        baseDirection = config.baseDirection;
      }
    }
    
    // Calculate what the target rotation should be
    let targetRotation = finalBearing - baseDirection;
    while (targetRotation > 180) targetRotation -= 360;
    while (targetRotation < -180) targetRotation += 360;
    
    // Calculate difference from current rotation
    let rotationDifference = targetRotation - this._currentRotation;
    if (rotationDifference > 180) rotationDifference -= 360;
    if (rotationDifference < -180) rotationDifference += 360;
    
    // Apply final bearing directly for perfect last frame - bypass anti-flicker
    if (Math.abs(rotationDifference) > 1) { // Reduced threshold for final bearing
      window.logger && window.logger.log(`🔄 Final bearing adjustment: ${rotationDifference.toFixed(1)}° difference`, 'animation');
      
      // Direct application for perfect final frame - no smoothing delay
      this._currentRotation = targetRotation;
      this._targetRotation = targetRotation;
      this.setRotation(targetRotation); // Direct application for perfect last frame
    } else {
      window.logger && window.logger.log(`✅ Final bearing already accurate, no adjustment needed (${rotationDifference.toFixed(1)}° diff)`, 'animation');
    }
  },

  // Gentle ease-in-out function for subtle acceleration/deceleration  
  _applyEasing: function(t) {
    // Gentle sine-based easing: much more subtle than cubic
    return 0.5 * (1 - Math.cos(Math.PI * t));
  },

  calculateBearing: function(start, end) {
    const startLat = start.lat * Math.PI / 180;
    const startLng = start.lng * Math.PI / 180;
    const endLat = end.lat * Math.PI / 180;
    const endLng = end.lng * Math.PI / 180;
    
    const dLng = endLng - startLng;
    const y = Math.sin(dLng) * Math.cos(endLat);
    const x = Math.cos(startLat) * Math.sin(endLat) - Math.sin(startLat) * Math.cos(endLat) * Math.cos(dLng);
    
    const bearing = Math.atan2(y, x) * 180 / Math.PI;
    return (bearing + 360) % 360;
  },

  setRotation: function(angle) {
    if (this._icon) {
      // Get current scale (default to 1.0 if not set) - handle 0.0 scale correctly
      const scale = this._currentScale !== undefined ? this._currentScale : 1.0;
      // Get current opacity (default to 1.0 if not set)
      const opacity = this._currentOpacity !== undefined ? this._currentOpacity : 1.0;
      
      // Debug: Log when applying zero scale (missile disappearing)
      if (scale === 0.0) {
        window.logger && window.logger.log('🚀 Applying zero scale - missile disappearing', 'animation');
      }
      
      // Combine rotation and scale transforms
      const transform = `rotate(${angle}deg) scale(${scale})`;
      
      // Handle SVG icons
      const svg = this._icon.querySelector('svg');
      if (svg) {
        svg.style.transform = transform;
        svg.style.transformOrigin = 'center center';
        svg.style.opacity = opacity;
        return;
      }
      
      // Handle divIcon (like our simple arrow) - look for inner div or apply to icon itself
      const innerDiv = this._icon.querySelector('div');
      if (innerDiv) {
        innerDiv.style.transform = transform;
        innerDiv.style.transformOrigin = 'center center';
        innerDiv.style.opacity = opacity;
        return;
      }
      
      // Fallback: apply to the icon element itself
      this._icon.style.transform = transform;
      this._icon.style.transformOrigin = 'center center';
      this._icon.style.opacity = opacity;
    }
  },

  setRotationWithBaseDirection: function(bearing) {
    // Get baseDirection from animation config if available
    let baseDirection = 270; // Default west-facing
    
    // Try to get baseDirection from path animation system
    if (window.app && window.app.pathAnimations && window.app.pathAnimations.PATH_ANIMATION_CONFIGS) {
      const currentType = window.app.pathAnimations.currentAnimationType;
      const config = window.app.pathAnimations.PATH_ANIMATION_CONFIGS[currentType];
      if (config && config.baseDirection !== undefined) {
        baseDirection = config.baseDirection;
      }
    }
    
    // Calculate corrected rotation
    let targetRotation = bearing - baseDirection;
    
    // Normalize target rotation to -180 to +180 range
    while (targetRotation > 180) targetRotation -= 360;
    while (targetRotation < -180) targetRotation += 360;
    
    // Store target rotation for smooth interpolation
    this._targetRotation = targetRotation;
    
    // Apply smooth rotation interpolation
    this._applySmoothRotation();
  },
  
  _updatePathFollowingRotation: function(bearing) {
    if (!bearing && bearing !== 0) return; // Skip if no valid bearing
    
    // Get baseDirection from animation config if available
    let baseDirection = 270; // Default west-facing
    if (window.app && window.app.pathAnimations && window.app.pathAnimations.PATH_ANIMATION_CONFIGS) {
      const currentType = window.app.pathAnimations.currentAnimationType;
      const config = window.app.pathAnimations.PATH_ANIMATION_CONFIGS[currentType];
      if (config && config.baseDirection !== undefined) {
        baseDirection = config.baseDirection;
      }
    }

    // Calculate target rotation - bearing represents the direction of movement
    let targetRotation = bearing - baseDirection;
    
    // Normalize target rotation to prevent large jumps
    while (targetRotation > 180) targetRotation -= 360;
    while (targetRotation < -180) targetRotation += 360;
    
    // Initialize current rotation if not set
    if (this._currentRotation === undefined) {
      this._currentRotation = targetRotation;
      this.setRotation(this._currentRotation);
      return;
    }
    
    // Calculate the shortest angular difference for smooth transitions
    let angleDifference = targetRotation - this._currentRotation;
    if (angleDifference > 180) {
      angleDifference -= 360;
    } else if (angleDifference < -180) {
      angleDifference += 360;
    }
    
    // Ultra-smooth adaptive smoothing with rotation momentum for seamless transitions
    const absAngleDiff = Math.abs(angleDifference);
    let smoothingFactor;
    
    // Even smaller smoothing factors to eliminate any visible cuts
    if (absAngleDiff < 0.3) {
      smoothingFactor = 0.03; // Extremely smooth for micro adjustments
    } else if (absAngleDiff < 1) {
      smoothingFactor = 0.04; // Ultra-smooth for tiny adjustments  
    } else if (absAngleDiff < 3) {
      smoothingFactor = 0.05; // Extra smooth for small changes
    } else if (absAngleDiff < 8) {
      smoothingFactor = 0.06; // Very smooth for medium-small changes
    } else if (absAngleDiff < 15) {
      smoothingFactor = 0.07; // Smooth for medium changes
    } else if (absAngleDiff < 30) {
      smoothingFactor = 0.08; // Balanced for larger changes
    } else {
      smoothingFactor = 0.09; // Still smooth for major direction changes
    }
    
    // Add rotation momentum - carry forward some of the previous rotation velocity
    if (this._lastRotationVelocity === undefined) this._lastRotationVelocity = 0;
    const currentRotationVelocity = angleDifference * smoothingFactor;
    const momentumFactor = 0.15; // Light momentum to smooth out transitions
    const blendedVelocity = currentRotationVelocity + (this._lastRotationVelocity * momentumFactor);
    this._lastRotationVelocity = currentRotationVelocity;
    
    // Apply momentum-blended smooth rotation for seamless transitions
    this._currentRotation += blendedVelocity;
    
    // Normalize current rotation
    while (this._currentRotation > 180) this._currentRotation -= 360;
    while (this._currentRotation < -180) this._currentRotation += 360;
    
    // Apply the rotation to the marker
    this.setRotation(this._currentRotation);
  },
  
  enableLoop: function(enabled, pauseTimeSeconds) {
    this.options.loop = enabled;
    if (pauseTimeSeconds !== undefined) {
      this.options.loopPause = pauseTimeSeconds * 1000; // Convert seconds to milliseconds
    }
  }
});

L.movingMarker = function (latlngs, options) {
  return new L.MovingMarker(latlngs, options);
};