// ===== MAP DOTS – alert-level dot renderer =====
// window.mapDots.showLayer(def, points)  → render all dots for a layer
// window.mapDots.hideLayer(id)           → remove all dots for layer
// =====================================================

class MapDots {

  static get ALERT_STYLE() {
    return {
      high:       { r:11, color:'#ff2222', pulse:true,  glow:'0 0 10px #ff2222' },
      elevated:   { r:8,  color:'#ff8800', pulse:false, glow:'0 0 8px  #ff8800' },
      monitoring: { r:6,  color:'#ffdd00', pulse:false, glow:'0 0 6px  #ffcc00' },
      nuclear:    { r:8,  color:'#00ccff', pulse:true,  glow:'0 0 10px #00ccff' },
      base:       { r:5,  color:'#4488ff', pulse:false, glow:'none'             },
    };
  }

  constructor() {
    this.map    = null;
    this._layers = {};  // id → [layer, ...]
  }

  initialize(map) {
    this.map = map;
    if (!map.getPane('dotsPane')) {
      var p = map.createPane('dotsPane');
      // Above Mapbox GL canvas (tilePane ~200); align with markerPane so dots stay visible on vector basemap.
      p.style.zIndex = 620;
      // Custom panes inherit pointer-events:none from .leaflet-pane.
      // Must override so clicks reach the marker icons inside.
      p.style.pointerEvents = 'auto';
    }
  }

  showLayer(def, points) {
    if (!this.map) return;
    // Always replace: if markers were removed from the map (basemap switch, etc.) without hideLayer(),
    // _layers[id] could still be set and would block re-draw forever.
    if (this._layers[def.id]) this.hideLayer(def.id);
    var self   = this;
    var layers = [];

    points.forEach(function(pt) {
      var st   = MapDots.ALERT_STYLE[pt.level] || MapDots.ALERT_STYLE.monitoring;
      var size = st.r * 2;
      var cls  = 'md-dot' + (st.pulse ? ' md-dot--pulse' : '');
      var icon = L.divIcon({
        className: '',
        html: '<div class="touch-gl-tilt-nudge"><div class="' + cls + '" style="' +
              'width:' + size + 'px;height:' + size + 'px;' +
              'background:' + st.color + ';' +
              'box-shadow:' + st.glow + ';' +
              '--md-color:' + st.color + ';' +
              '"></div></div>',
        iconSize:   [size, size],
        iconAnchor: [st.r, st.r]
      });

      var popup = self._buildPopup(pt, def, st);
      var marker = L.marker([pt.lat, pt.lng], {
        icon: icon, pane: 'dotsPane', interactive: true
      }).bindPopup(popup, { className: 'md-popup', maxWidth: 280 });

      marker.addTo(self.map);
      layers.push(marker);
    });

    this._layers[def.id] = layers;
  }

  hideLayer(id) {
    if (!this.map || !this._layers[id]) return;
    var m = this.map;
    this._layers[id].forEach(function(l){ try{ m.removeLayer(l); }catch(_){} });
    delete this._layers[id];
  }

  clearAll() {
    var self = this;
    Object.keys(self._layers).forEach(function(id){ self.hideLayer(id); });
  }

  _buildPopup(pt, def, st) {
    var levelLabel = { high:'HIGH ALERT', elevated:'ELEVATED', monitoring:'MONITORING', nuclear:'NUCLEAR', base:'BASE' };
    var lvl = levelLabel[pt.level] || pt.level.toUpperCase();
    var link = (pt.url && pt.url !== '#')
      ? '<a href="' + this._esc(pt.url) + '" target="_blank" rel="noopener">Read more ↗</a>'
      : '';
    return (
      '<div class="md-popup-inner">' +
        '<div class="md-popup-head" style="border-color:' + st.color + '">' +
          '<span class="md-popup-name">' + this._esc(pt.name) + '</span>' +
          '<span class="md-popup-level" style="color:' + st.color + '">' + lvl + '</span>' +
        '</div>' +
        '<div class="md-popup-layer">' + this._esc(def.icon + ' ' + def.label) + '</div>' +
        '<div class="md-popup-note">' + this._esc(pt.note || '') + '</div>' +
        (pt.src ? '<div class="md-popup-src">via ' + this._esc(pt.src) + '</div>' : '') +
        (link   ? '<div class="md-popup-link">' + link + '</div>' : '') +
      '</div>'
    );
  }

  _esc(s) {
    return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }
}

window.mapDots  = new MapDots();
// Alias so map-core init still works
window.newsLayer = window.mapDots;
