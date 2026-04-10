/**
 * PoiLayer — Points of Interest / Intelligence Layer
 *
 * Drop JSON files into assets/pois/ and they appear as
 * filterable, toggleable markers on the map.
 *
 * Each JSON file = one "story" (dataset).
 * Each location has a `type` which maps to assets/pois/icons/{type}.svg.
 */
class PoiLayer {
  constructor() {
    this._map        = null;
    this._layers     = {};   // { filename: L.layerGroup }
    this._datasets   = {};   // { filename: { story, description, locations[] } }
    this._markers    = [];   // [{ marker, type, filename }]
    this._storyVis   = {};   // { filename: bool }
    this._typeVis    = {};   // { type: bool }
    this._panel      = null;
    this._btn        = null;
    this._initialized = false;

    // Colour palette cycling for story dots
    this._palette = ['#E53935','#1565C0','#2E7D32','#E65100','#6A1B9A','#01579B','#558B2F','#AD1457'];
  }

  // ── Public ──────────────────────────────────────────────────────────────────

  initialize(map) {
    if (this._initialized) return;
    this._initialized = true;
    this._map = map;
    this._buildPanel();
    this._loadDatasets();
  }

  toggleStory(filename, visible) {
    this._storyVis[filename] = visible;
    this._applyVisibility();
  }

  toggleType(type, visible) {
    this._typeVis[type] = visible;
    this._applyVisibility();
  }

  reloadData() {
    // Remove all layers
    this._markers.forEach(({ marker, filename }) => {
      if (this._layers[filename]) {
        try { this._layers[filename].removeLayer(marker); } catch(e) {}
      }
    });
    Object.values(this._layers).forEach(lg => {
      try { this._map.removeLayer(lg); } catch(e) {}
    });
    this._layers   = {};
    this._datasets = {};
    this._markers  = [];
    this._storyVis = {};
    this._typeVis  = {};
    this._loadDatasets();
  }

  // ── Private — data loading ───────────────────────────────────────────────

  _loadDatasets() {
    fetch('/api/pois')
      .then(r => r.json())
      .then(list => {
        if (!list || list.length === 0) {
          this._updatePanelEmpty('No POI files found in assets/pois/');
          return;
        }
        const promises = list.map(item =>
          fetch('/api/pois/' + item.filename)
            .then(r => r.json())
            .then(data => ({ filename: item.filename, data }))
            .catch(e => null)
        );
        return Promise.all(promises);
      })
      .then(results => {
        if (!results) return;
        results.filter(Boolean).forEach(({ filename, data }) => {
          this._datasets[filename] = data;
          this._storyVis[filename] = true;
          this._renderDataset(data, filename);
        });
        this._updatePanel();
      })
      .catch(e => {
        console.warn('[PoiLayer] Failed to load datasets:', e);
        this._updatePanelEmpty('Could not load data from server');
      });
  }

  _renderDataset(ds, filename) {
    const group = L.layerGroup().addTo(this._map);
    this._layers[filename] = group;
    const locations = Array.isArray(ds.locations) ? ds.locations : [];
    locations.forEach(loc => {
      if (typeof loc.lat !== 'number' || typeof loc.lng !== 'number') return;
      const type   = (loc.type || 'default').toLowerCase().replace(/\s+/g, '_');
      if (!(type in this._typeVis)) this._typeVis[type] = true;
      const marker = this._createMarker(loc, type);
      group.addLayer(marker);
      this._markers.push({ marker, type, filename });
    });
  }

  _createMarker(loc, type) {
    const iconUrl = 'assets/pois/icons/' + type + '.svg';
    const fallbackUrl = 'assets/pois/icons/default.svg';

    const html = `<div class="touch-gl-tilt-nudge"><div class="poi-marker" data-type="${type}">` +
      `<img class="poi-icon" src="${iconUrl}" width="28" height="28" ` +
        `onerror="this.src='${fallbackUrl}'" loading="lazy">` +
      `<span class="poi-label">${_poiEscape(loc.name || '')}</span>` +
      `</div></div>`;

    const icon = L.divIcon({
      html,
      className: '',
      iconSize:  [28, 42],
      iconAnchor:[14, 28],
      popupAnchor:[0, -30]
    });

    const marker = L.marker([loc.lat, loc.lng], { icon });

    // Popup on click
    const popupLines = [`<strong>${_poiEscape(loc.name || '')}</strong>`];
    if (loc.type)        popupLines.push(`<em>${_poiEscape(loc.type)}</em>`);
    if (loc.description) popupLines.push(_poiEscape(loc.description));

    marker.bindPopup(popupLines.join('<br>'), {
      maxWidth:    200,
      className:  'poi-popup'
    });

    return marker;
  }

  // ── Private — visibility ──────────────────────────────────────────────────

  _applyVisibility() {
    this._markers.forEach(({ marker, type, filename }) => {
      const storyOn = this._storyVis[filename] !== false;
      const typeOn  = this._typeVis[type]       !== false;
      const el      = marker.getElement ? marker.getElement() : null;
      if (el) {
        el.style.display = (storyOn && typeOn) ? '' : 'none';
      } else {
        // Marker not yet in DOM — use layer group add/remove per type
      }
    });
    // Show/hide entire layer groups per story
    Object.entries(this._storyVis).forEach(([filename, visible]) => {
      const group = this._layers[filename];
      if (!group) return;
      if (visible) {
        if (!this._map.hasLayer(group)) this._map.addLayer(group);
      } else {
        if (this._map.hasLayer(group)) this._map.removeLayer(group);
      }
    });
  }

  // ── Private — panel ───────────────────────────────────────────────────────

  _buildPanel() {
    // Reuse static panel from index.html; create dynamically only if missing
    let panel = document.getElementById('poi-panel');
    if (!panel) {
      panel = document.createElement('div');
      panel.id        = 'poi-panel';
      panel.className = 'poi-panel';
      panel.innerHTML =
        '<div class="poi-header">' +
          '<span class="poi-title">LOCATIONS</span>' +
          '<button id="poi-close" class="poi-close-btn">&#x2715;</button>' +
        '</div>' +
        '<div id="poi-stories-section">' +
          '<div class="poi-section-label">SCENES</div>' +
          '<div id="poi-stories" class="poi-stories"><div class="poi-loading">Loading…</div></div>' +
        '</div>' +
        '<div class="poi-divider"></div>' +
        '<div id="poi-types-section">' +
          '<div class="poi-section-label">TYPE FILTER</div>' +
          '<div id="poi-types" class="poi-types"></div>' +
        '</div>' +
        '<div class="poi-divider"></div>' +
        '<button id="poi-reload" class="poi-reload-btn">Reload Data</button>';
      document.body.appendChild(panel);
    }
    this._panel = panel;

    const closeBtn = panel.querySelector('#poi-close');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        panel.classList.remove('poi-panel--open');
        const btn = document.getElementById('poi-btn');
        btn && btn.classList.remove('poi-active');
      });
    }

    const reloadBtn = panel.querySelector('#poi-reload');
    if (reloadBtn) {
      reloadBtn.addEventListener('click', () => {
        panel.querySelector('#poi-stories').innerHTML = '<div class="poi-loading">Loading…</div>';
        panel.querySelector('#poi-types').innerHTML   = '';
        this.reloadData();
      });
    }
  }

  _updatePanel() {
    if (!this._panel) return;
    this._renderStoriesSection();
    this._renderTypesSection();
  }

  _updatePanelEmpty(msg) {
    if (!this._panel) return;
    const storiesEl = this._panel.querySelector('#poi-stories');
    if (storiesEl) storiesEl.innerHTML = `<div class="poi-loading">${msg}</div>`;
  }

  _renderStoriesSection() {
    const container = this._panel.querySelector('#poi-stories');
    if (!container) return;
    container.innerHTML = '';

    const files = Object.keys(this._datasets);
    if (files.length === 0) {
      container.innerHTML = '<div class="poi-loading">No stories loaded</div>';
      return;
    }

    files.forEach((filename, i) => {
      const ds    = this._datasets[filename];
      const count = Array.isArray(ds.locations) ? ds.locations.length : 0;
      const color = this._palette[i % this._palette.length];
      const row   = document.createElement('label');
      row.className = 'poi-story-row';
      row.innerHTML =
        `<input type="checkbox" checked data-filename="${_poiEscape(filename)}">` +
        `<span class="poi-story-dot" style="background:${color}"></span>` +
        `<span class="poi-story-name">${_poiEscape(ds.story || filename)}</span>` +
        `<span class="poi-count">${count}</span>`;

      row.querySelector('input').addEventListener('change', e => {
        this.toggleStory(filename, e.target.checked);
      });
      container.appendChild(row);
    });
  }

  _renderTypesSection() {
    const container = this._panel.querySelector('#poi-types');
    if (!container) return;
    container.innerHTML = '';

    const typeCounts = {};
    this._markers.forEach(({ type }) => {
      typeCounts[type] = (typeCounts[type] || 0) + 1;
    });

    const types = Object.keys(typeCounts).sort();
    if (types.length === 0) {
      container.innerHTML = '<div class="poi-loading">No types found</div>';
      return;
    }

    types.forEach(type => {
      const row = document.createElement('label');
      row.className = 'poi-type-row';
      row.innerHTML =
        `<input type="checkbox" checked data-type="${_poiEscape(type)}">` +
        `<img src="assets/pois/icons/${_poiEscape(type)}.svg" ` +
          `onerror="this.src='assets/pois/icons/default.svg'" ` +
          `width="18" height="18" class="poi-type-icon">` +
        `<span class="poi-type-name">${_poiEscape(type.replace(/_/g, ' '))}</span>` +
        `<span class="poi-count">${typeCounts[type]}</span>`;

      row.querySelector('input').addEventListener('change', e => {
        this.toggleType(type, e.target.checked);
      });
      container.appendChild(row);
    });
  }
}

// ── Utility ──────────────────────────────────────────────────────────────────
function _poiEscape(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
