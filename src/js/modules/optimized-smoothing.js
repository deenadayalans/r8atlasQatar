// ===== OPTIMIZED PATH SMOOTHING - FEWER POINTS, SMOOTHER CURVES =====
// Based on Stack Overflow smooth curve algorithms and adaptive sampling

class OptimizedSmoothPath {
  constructor() {
    // Smoothing parameters for broadcast quality - optimized for natural flow
    this.simplificationTolerance = 0.5; // Douglas-Peucker tolerance (lower = smoother)
    this.maxCurvatureAngle = 20; // Degrees - when to add extra curve points
    this.minSegmentLength = 5; // Minimum meters between points
    this.maxSegmentLength = 30; // Maximum meters before forced interpolation (shorter = smoother)
  }

  /**
   * Generate optimized smooth path with minimal points - ZOOM AWARE
   * @param {Array} originalPoints - Original path points [[lat, lng], ...]
   * @param {Number} zoomLevel - Current map zoom level (optional)
   * @returns {Array} Optimized smooth path with fewer points
   */
  generateOptimizedPath(originalPoints, zoomLevel = null) {
    if (originalPoints.length < 2) {
      window.logger && window.logger.log('🎯 Optimized: Path too short', 'path');
      return originalPoints;
    }

    window.logger && window.logger.log(`🎯 Optimized: Starting with ${originalPoints.length} input points (zoom: ${zoomLevel})`, 'path');

    try {
      // UNIFIED APPROACH FOR ALL ZOOM LEVELS
      // Follow user's drawn path shape, then apply smooth curves with rounded corners
      
      // Step 1: Remove only very close duplicates (keep the path shape)
      const minDistance = 2; // 2 meters for all zoom levels
      const cleanedPoints = [originalPoints[0]];
      for (let i = 1; i < originalPoints.length; i++) {
        const prev = cleanedPoints[cleanedPoints.length - 1];
        const curr = originalPoints[i];
        const dist = this.calculateDistance(prev, curr);
        
        if (dist >= minDistance) {
          cleanedPoints.push(curr);
        }
      }
      
      window.logger && window.logger.log(`🎯 Cleaned: ${originalPoints.length} → ${cleanedPoints.length} points`, 'path');
      
      // Step 2: Apply AGGRESSIVE smoothing to create very smooth, flowing curves
      // Multiple passes with strong weighting for ultra-smooth rounded paths
      let smoothed = cleanedPoints;
      for (let pass = 0; pass < 6; pass++) {
        const temp = [smoothed[0]]; // Keep start point
        
        for (let i = 1; i < smoothed.length - 1; i++) {
          const prev = smoothed[i - 1];
          const curr = smoothed[i];
          const next = smoothed[i + 1];
          
          // AGGRESSIVE smoothing: 40% prev + 20% current + 40% next
          // Strong weighting on neighbors creates very smooth, flowing curves
          const lat = 0.40 * prev[0] + 0.20 * curr[0] + 0.40 * next[0];
          const lng = 0.40 * prev[1] + 0.20 * curr[1] + 0.40 * next[1];
          
          temp.push([lat, lng]);
        }
        temp.push(smoothed[smoothed.length - 1]); // Keep end point
        smoothed = temp;
      }
      
      window.logger && window.logger.log(`🎯 Pre-smoothed: ${cleanedPoints.length} → ${smoothed.length} points (6 passes, aggressive)`, 'path');
      
      // Step 3: Generate smooth BEZIER/Catmull-Rom curves
      // This creates ultra-smooth rounded corners at ALL zoom levels
      const smoothPath = this.generateBezierSegments(smoothed);
      window.logger && window.logger.log(`🎯 Bezier smooth path: ${smoothed.length} → ${smoothPath.length} points`, 'path');
      
      // Step 4: Only decimate very dense Bezier output — aggressive caps (e.g. 80 pts) turned
      // long curves into straight chords and looked “sharp”. Keep more vertices for curvy trails.
      let finalPath = smoothPath;
      const decimateAbove = 320;
      const targetCap = 220;
      if (smoothPath.length > decimateAbove) {
        const targetPoints = Math.min(targetCap, Math.max(140, Math.round(smoothPath.length * 0.55)));
        const step = (smoothPath.length - 1) / (targetPoints - 1);
        finalPath = [smoothPath[0]];
        for (let i = 1; i < targetPoints - 1; i++) {
          const index = Math.round(i * step);
          finalPath.push(smoothPath[index]);
        }
        finalPath.push(smoothPath[smoothPath.length - 1]);
        window.logger && window.logger.log(`🎯 Decimated: ${smoothPath.length} → ${finalPath.length} points (curves preserved)`, 'path');
      }
      
      return finalPath;

    } catch (error) {
      window.logger && window.logger.warn('🚨 Optimized smoothing failed: ' + error.message, 'path');
      // Fallback to simple interpolation
      return this.simpleAdaptiveInterpolation(originalPoints);
    }
  }

  /**
   * Catmull-Rom interpolation for smooth curves at city zoom
   * Adds interpolation points between user's drawn points
   */
  catmullRomInterpolation(points) {
    if (points.length < 2) return points;
    
    const result = [];
    const numPointsBetween = 10; // Add 10 points between each pair
    
    for (let i = 0; i < points.length - 1; i++) {
      // Get 4 control points (p0, p1, p2, p3)
      const p0 = i > 0 ? points[i - 1] : points[i];
      const p1 = points[i];
      const p2 = points[i + 1];
      const p3 = i < points.length - 2 ? points[i + 2] : points[i + 1];
      
      // Add the current point
      result.push(p1);
      
      // Interpolate between p1 and p2
      for (let t = 1; t <= numPointsBetween; t++) {
        const t_norm = t / (numPointsBetween + 1); // 0.0 to 1.0
        const t2 = t_norm * t_norm;
        const t3 = t2 * t_norm;
        
        // Catmull-Rom formula
        const lat = 0.5 * (
          (2 * p1[0]) +
          (-p0[0] + p2[0]) * t_norm +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3
        );
        
        const lng = 0.5 * (
          (2 * p1[1]) +
          (-p0[1] + p2[1]) * t_norm +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3
        );
        
        result.push([lat, lng]);
      }
    }
    
    // Add the last point
    result.push(points[points.length - 1]);
    
    return result;
  }

  /**
   * Douglas-Peucker line simplification algorithm
   * Removes points that don't significantly contribute to the shape
   */
  douglasPeucker(points, tolerance) {
    if (points.length <= 2) return points;

    // Find the point with the maximum distance from line between first and last
    let maxDistance = 0;
    let maxIndex = 0;
    
    const first = points[0];
    const last = points[points.length - 1];

    for (let i = 1; i < points.length - 1; i++) {
      const distance = this.pointToLineDistance(points[i], first, last);
      if (distance > maxDistance) {
        maxDistance = distance;
        maxIndex = i;
      }
    }

    // If max distance is greater than tolerance, recursively simplify
    if (maxDistance > tolerance) {
      // Recursive call for left and right segments
      const leftSegment = this.douglasPeucker(points.slice(0, maxIndex + 1), tolerance);
      const rightSegment = this.douglasPeucker(points.slice(maxIndex), tolerance);
      
      // Combine results (remove duplicate point at junction)
      return leftSegment.slice(0, -1).concat(rightSegment);
    } else {
      // If distance is less than tolerance, return just endpoints
      return [first, last];
    }
  }

  /**
   * Calculate perpendicular distance from point to line segment
   */
  pointToLineDistance(point, lineStart, lineEnd) {
    const [x, y] = point;
    const [x1, y1] = lineStart;
    const [x2, y2] = lineEnd;

    const A = x - x1;
    const B = y - y1;
    const C = x2 - x1;
    const D = y2 - y1;

    const dot = A * C + B * D;
    const lenSq = C * C + D * D;
    
    if (lenSq === 0) return Math.sqrt(A * A + B * B); // lineStart == lineEnd

    let param = dot / lenSq;
    param = Math.max(0, Math.min(1, param)); // Clamp to segment

    const xx = x1 + param * C;
    const yy = y1 + param * D;

    const dx = x - xx;
    const dy = y - yy;
    
    return Math.sqrt(dx * dx + dy * dy);
  }

  /**
   * Identify key points based on curvature analysis
   * These become control points for Bezier curves
   * ZOOM AWARE - tighter thresholds at city zoom to catch gentle curves
   */
  identifyKeyPoints(points, zoomLevel = null) {
    if (points.length <= 2) return points;

    // Adjust thresholds based on zoom level
    // City zoom needs to catch EVERY curve, even gentle ones
    const angleThreshold = (zoomLevel >= 12) ? 8 : 20; // Much lower for city zoom
    const maxSegment = (zoomLevel >= 12) ? 10 : 30; // Shorter segments for city zoom

    window.logger && window.logger.log(`🎯 Key point thresholds: angle>${angleThreshold}°, maxSegment=${maxSegment}m (zoom: ${zoomLevel})`, 'path');

    const keyPoints = [points[0]]; // Always include start point

    for (let i = 1; i < points.length - 1; i++) {
      const prev = points[i - 1];
      const current = points[i];
      const next = points[i + 1];

      // Calculate angle between segments
      const angle = this.calculateAngle(prev, current, next);
      
      // If significant direction change, mark as key point
      if (angle > angleThreshold) {
        keyPoints.push(current);
        window.logger && window.logger.log('🎯 Curve detected at point ' + i + ', angle: ' + angle.toFixed(1) + '°', 'path');
      }
      
      // Also check distance - prevent segments that are too long
      const distanceFromLast = this.calculateDistance(keyPoints[keyPoints.length - 1], current);
      if (distanceFromLast > maxSegment) {
        keyPoints.push(current);
        window.logger && window.logger.log('🎯 Long segment split at ' + distanceFromLast.toFixed(1) + 'm', 'path');
      }
    }

    keyPoints.push(points[points.length - 1]); // Always include end point
    return keyPoints;
  }

  /**
   * Calculate angle between three points (in degrees)
   */
  calculateAngle(p1, p2, p3) {
    const [x1, y1] = p1;
    const [x2, y2] = p2;
    const [x3, y3] = p3;

    // Vectors from p2 to p1 and p2 to p3
    const v1x = x1 - x2;
    const v1y = y1 - y2;
    const v2x = x3 - x2;
    const v2y = y3 - y2;

    // Calculate angle using dot product
    const dot = v1x * v2x + v1y * v2y;
    const mag1 = Math.sqrt(v1x * v1x + v1y * v1y);
    const mag2 = Math.sqrt(v2x * v2x + v2y * v2y);
    
    if (mag1 === 0 || mag2 === 0) return 0;

    const cosAngle = dot / (mag1 * mag2);
    const clampedCos = Math.max(-1, Math.min(1, cosAngle)); // Clamp for numerical stability
    const angleRad = Math.acos(clampedCos);
    
    return (angleRad * 180) / Math.PI;
  }

  /**
   * Calculate distance between two geographic points
   */
  calculateDistance(p1, p2) {
    const [lat1, lng1] = p1;
    const [lat2, lng2] = p2;
    
    // Simple Euclidean distance for small distances (good enough for our use case)
    const dlat = lat2 - lat1;
    const dlng = lng2 - lng1;
    
    // Approximate conversion to meters (111km per degree at equator)
    const latMeters = dlat * 111000;
    const lngMeters = dlng * 111000 * Math.cos((lat1 * Math.PI) / 180);
    
    return Math.sqrt(latMeters * latMeters + lngMeters * lngMeters);
  }

  /**
   * Generate smooth Bezier segments between key points
   * This creates smooth curves with minimal point count
   */
  generateBezierSegments(keyPoints) {
    if (keyPoints.length < 2) return keyPoints;

    const smoothPath = [];
    
    for (let i = 0; i < keyPoints.length - 1; i++) {
      const p0 = keyPoints[Math.max(0, i - 1)];           // Previous point (or current)
      const p1 = keyPoints[i];                             // Start of segment
      const p2 = keyPoints[i + 1];                         // End of segment  
      const p3 = keyPoints[Math.min(keyPoints.length - 1, i + 2)]; // Next point (or current)

      // Generate smooth segment using Catmull-Rom spline control points
      const segment = this.generateCatmullRomSegment(p0, p1, p2, p3);
      
      // Add to path (avoid duplicate points at segment boundaries)
      if (i === 0) {
        smoothPath.push(...segment);
      } else {
        smoothPath.push(...segment.slice(1)); // Skip duplicate start point
      }
    }

    window.logger && window.logger.log('🎯 Bezier generation: ' + keyPoints.length + ' key points → ' + smoothPath.length + ' smooth points', 'path');
    return smoothPath;
  }

  /**
   * Generate Catmull-Rom spline segment with adaptive point count
   * Balanced point count for smooth curves and smooth animation
   */
  generateCatmullRomSegment(p0, p1, p2, p3) {
    // Calculate optimal number of points based on segment length
    const segmentDistance = this.calculateDistance(p1, p2);
    // BALANCED density: 6-10 points per segment for smooth curves
    const basePoints = Math.max(6, Math.min(10, Math.ceil(segmentDistance / 8))); // Medium density
    
    const points = [];
    
    for (let i = 0; i <= basePoints; i++) {
      const t = i / basePoints;
      const point = this.catmullRomInterpolate(p0, p1, p2, p3, t);
      points.push(point);
    }
    
    return points;
  }

  /**
   * Catmull-Rom spline interpolation
   * Creates smooth curves that pass through all control points
   */
  catmullRomInterpolate(p0, p1, p2, p3, t) {
    const t2 = t * t;
    const t3 = t2 * t;

    // Catmull-Rom basis functions
    const b0 = -0.5 * t3 + t2 - 0.5 * t;
    const b1 = 1.5 * t3 - 2.5 * t2 + 1;
    const b2 = -1.5 * t3 + 2 * t2 + 0.5 * t;
    const b3 = 0.5 * t3 - 0.5 * t2;

    const lat = b0 * p0[0] + b1 * p1[0] + b2 * p2[0] + b3 * p3[0];
    const lng = b0 * p0[1] + b1 * p1[1] + b2 * p2[1] + b3 * p3[1];

    return [lat, lng];
  }

  /**
   * Simple adaptive interpolation fallback
   * Used when advanced algorithms fail
   */
  simpleAdaptiveInterpolation(points) {
    window.logger && window.logger.log('🎯 Using simple adaptive fallback', 'path');
    
    const smoothed = [];
    
    for (let i = 0; i < points.length - 1; i++) {
      const current = points[i];
      const next = points[i + 1];
      
      smoothed.push(current);
      
      // Add intermediate point only for longer segments
      const distance = this.calculateDistance(current, next);
      if (distance > this.maxSegmentLength) {
        const midPoint = [
          (current[0] + next[0]) / 2,
          (current[1] + next[1]) / 2
        ];
        smoothed.push(midPoint);
      }
    }
    
    smoothed.push(points[points.length - 1]); // Add final point
    return smoothed;
  }
}

// Export for use in animation system
window.OptimizedSmoothPath = OptimizedSmoothPath;