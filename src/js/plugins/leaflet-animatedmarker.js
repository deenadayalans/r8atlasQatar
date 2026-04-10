L.AnimatedMarker = L.Marker.extend({
  options: {
    // meters
    distance: 200,
    // ms
    interval: 1000,
    // animate on add?
    autoStart: true,
    // callback onend
    onEnd: function(){},
    clickable: false,
    // seamless infinite loop (used for circular paths)
    loop: false,
    // called on every step: onProgress(currentIndex, totalLength)
    onProgress: null
  },

  initialize: function (latlngs, options) {
    this.setLine(latlngs);
    L.Marker.prototype.initialize.call(this, latlngs[0], options);
  },

  // Breaks the line up into tiny chunks (see options) ONLY if CSS3 animations
  // are not supported.
  _chunk: function(latlngs) {
    var i,
        len = latlngs.length,
        chunkedLatLngs = [];

    for (i=1;i<len;i++) {
      var cur = latlngs[i-1],
          next = latlngs[i],
          dist = cur.distanceTo(next),
          factor = this.options.distance / dist,
          dLat = factor * (next.lat - cur.lat),
          dLng = factor * (next.lng - cur.lng);

      if (dist > this.options.distance) {
        while (dist > this.options.distance) {
          cur = new L.LatLng(cur.lat + dLat, cur.lng + dLng);
          dist = cur.distanceTo(next);
          chunkedLatLngs.push(cur);
        }
      } else {
        chunkedLatLngs.push(cur);
      }
    }
    chunkedLatLngs.push(latlngs[len-1]);

    return chunkedLatLngs;
  },

  onAdd: function (map) {
    L.Marker.prototype.onAdd.call(this, map);

    // Start animating when added to the map
    if (this.options.autoStart) {
      this.start();
    }
  },

  // Time-based smooth animation: interpolate position every frame (video-like, no jitter)
  _tick: function() {
    var self = this;
    if (!this._latlngs || this._latlngs.length < 2) return;

    var len = this._latlngs.length;
    var interval = this.options.interval;
    // Total duration: (len - 1) segments × interval ms each (same as step-based timing)
    var totalDuration = (len - 1) * Math.max(1, interval);
    var elapsed = (performance.now ? performance.now() : Date.now()) - this._startTime;
    var progress = Math.min(elapsed / totalDuration, 1);

    if (progress >= 1) {
      this.setLatLng(this._latlngs[len - 1]);
      if (typeof this.rotateIcon === 'function' && len >= 2) {
        this.rotateIcon(this.calculateBearing(this._latlngs[len - 2], this._latlngs[len - 1]));
      }
      if (typeof this.options.onProgress === 'function') {
        this.options.onProgress(len - 1, len);
      }
      if (this.options.loop) {
        var iconEl = this._icon;
        if (iconEl) {
          var allEls = [iconEl].concat(Array.prototype.slice.call(iconEl.querySelectorAll('*')));
          for (var j = 0; j < allEls.length; j++) {
            allEls[j].style.transition = 'none';
            allEls[j].style.webkitTransition = 'none';
          }
        }
        this._startTime = performance.now ? performance.now() : Date.now();
        this._rafId = requestAnimationFrame(function() { self._tick(); });
      } else {
        this.options.onEnd.apply(this, Array.prototype.slice.call(arguments));
      }
      return;
    }

    // Interpolate position within current segment (smooth like video)
    var segmentProgress = progress * (len - 1);
    var segIdx = Math.min(Math.floor(segmentProgress), len - 2);
    var t = segmentProgress - segIdx;
    var a = this._latlngs[segIdx];
    var b = this._latlngs[segIdx + 1];
    var lat = a.lat + (b.lat - a.lat) * t;
    var lng = a.lng + (b.lng - a.lng) * t;
    this.setLatLng(L.latLng(lat, lng));

    if (typeof this.rotateIcon === 'function') {
      this.rotateIcon(this.calculateBearing(a, b));
    }

    var effectiveIndex = Math.min(Math.floor(segmentProgress + 0.5), len - 1);
    if (typeof this.options.onProgress === 'function') {
      this.options.onProgress(effectiveIndex, len);
    }

    this._rafId = requestAnimationFrame(function() { self._tick(); });
  },

  animate: function() {
    // Legacy entry: start time-based tick (smooth animation)
    this._startTime = performance.now ? performance.now() : Date.now();
    this._rafId = requestAnimationFrame(function() { this._tick(); }.bind(this));
  },

  // Calculate bearing between two points in degrees
  calculateBearing: function(point1, point2) {
    var lat1 = point1.lat * Math.PI / 180;
    var lat2 = point2.lat * Math.PI / 180;
    var deltaLng = (point2.lng - point1.lng) * Math.PI / 180;
    
    var x = Math.sin(deltaLng) * Math.cos(lat2);
    var y = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLng);
    
    var bearing = Math.atan2(x, y) * 180 / Math.PI;
    return (bearing + 360) % 360; // Normalize to 0-360 degrees
  },

  // Rotate the marker icon to face the direction of movement
  rotateIcon: function(bearing) {
    if (this._icon && this._icon.children && this._icon.children[0]) {
      // Apply rotation to the icon IMAGE element, not the container
      var iconImg = this._icon.children[0];
      
      // Add 90° to orient the jet correctly
      var rotation = bearing + 90;
      
      // Use more efficient transform without conflicting transitions
      iconImg.style.transform = 'rotate(' + rotation + 'deg)';
      iconImg.style.transformOrigin = 'center center';
      // Remove transition to prevent flickering during rapid updates
      iconImg.style.transition = 'none';
      
      // Apply transform immediately to prevent visual lag
      iconImg.style.willChange = 'transform';
    }
  },

  // Start the animation (smooth time-based interpolation, no jitter)
  start: function() {
    if (!this._latlngs || this._latlngs.length < 2) {
      console.error('❌ Cannot start animation - insufficient path points');
      return;
    }
    this._i = 0;
    // No CSS transition: position/rotation updated every frame for video-like smoothness
    if (this._icon) {
      this._icon.style.transition = 'none';
      this._icon.style.webkitTransition = 'none';
    }
    if (this._shadow) {
      this._shadow.style.transition = 'none';
      this._shadow.style.webkitTransition = 'none';
    }
    this._startTime = performance.now ? performance.now() : Date.now();
    this._rafId = requestAnimationFrame(function() { this._tick(); }.bind(this));
  },

  // Stop the animation in place
  stop: function() {
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    if (this._tid) {
      clearTimeout(this._tid);
      this._tid = null;
    }
  },

  setLine: function(latlngs){
    if (L.DomUtil.TRANSITION) {
      // No need to to check up the line if we can animate using CSS3
      this._latlngs = latlngs;
    } else {
      // Chunk up the lines into options.distance bits
      this._latlngs = this._chunk(latlngs);
      this.options.distance = 10;
      this.options.interval = 30;
    }
    this._i = 0;
  }

});

L.animatedMarker = function (latlngs, options) {
  return new L.AnimatedMarker(latlngs, options);
};