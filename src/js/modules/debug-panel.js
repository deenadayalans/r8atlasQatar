// ===== DEBUG PANEL =====
// Developer and maintenance tools

/** Persisted pref: show #scene-panel-btn on the main toolbar (default: true). */
const TOUCH_SCENE_TOOLBAR_BTN_LS = 'touch_show_scene_toolbar_btn';
/** Same class set in index.html (head) before paint to avoid flash on refresh. */
const TOUCH_HIDE_SCENE_TOOLBAR_CLASS = 'touch-hide-scene-toolbar-btn';

function touchIsSceneToolbarBtnEnabled() {
  try {
    const v = localStorage.getItem(TOUCH_SCENE_TOOLBAR_BTN_LS);
    if (v === null || v === '') return true;
    return v !== 'false';
  } catch (_) {
    return true;
  }
}

/**
 * Show or hide the map toolbar Scene button from saved preference.
 * Defined at load time so it works even when debug mode is off (panel not created).
 */
function applySceneToolbarBtnVisibility() {
  const show = touchIsSceneToolbarBtnEnabled();
  document.documentElement.classList.toggle(TOUCH_HIDE_SCENE_TOOLBAR_CLASS, !show);
  const btn = document.getElementById('scene-panel-btn');
  if (!btn) return;
  btn.hidden = !show;
  btn.setAttribute('aria-hidden', show ? 'false' : 'true');
  btn.tabIndex = show ? 0 : -1;
}

window.applySceneToolbarBtnVisibility = applySceneToolbarBtnVisibility;
window.TOUCH_isSceneToolbarBtnEnabled = touchIsSceneToolbarBtnEnabled;

class DebugPanel {
  constructor(app) {
    this.app = app;
    this.isVisible = false;
    this.panel = null;
    
    // Check if debug mode is enabled (can be controlled via URL or localStorage)
    this.isDebugEnabled = this.checkDebugMode();
    
    if (this.isDebugEnabled) {
      this.createDebugButton();
      this.createDebugPanel();
      window.logger && window.logger.log('🔧 Debug panel enabled - click debug button in bottom-left corner', 'system');
    } else {
      window.logger && window.logger.log('🔧 Debug panel disabled - add ?debug=true to URL or set localStorage.debugMode=true', 'system');
    }
  }

  checkDebugMode() {
    // Check URL parameter
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('debug') === 'true') {
      return true;
    }
    
    // Check localStorage setting
    if (localStorage.getItem('debugMode') === 'true') {
      return true;
    }
    
    // Check if running on localhost (development mode)
    if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
      return true;
    }
    
    return false;
  }

  createDebugButton() {
    const button = document.createElement('button');
    this.debugButton = button; // Store reference for state updates
    button.id = 'debug-toggle';
    button.innerHTML = '🔧';
    button.title = 'Debug Panel';
    button.style.cssText = `
      position: fixed;
      bottom: 10px;
      left: 10px;
      width: 40px;
      height: 40px;
      background: rgba(0, 0, 0, 0.1);
      color: rgba(255, 255, 255, 0.4);
      border: 1px solid rgba(255, 255, 255, 0.2);
      border-radius: 0;
      cursor: pointer;
      z-index: 9999;
      font-size: 18px;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: all 0.2s ease;
    `;

    button.addEventListener('click', () => {
      // Visual feedback on click
      button.style.background = 'rgba(0, 100, 255, 0.5)';
      button.style.transform = 'scale(1.1)';
      button.style.color = 'white';
      
      // Reset scale after animation (color will be set by togglePanel)
      setTimeout(() => {
        button.style.transform = 'scale(1)';
      }, 200);
      
      this.togglePanel();
    });
    document.body.appendChild(button);
  }

  createDebugPanel() {
    this.panel = document.createElement('div');
    this.panel.id = 'debug-panel';
    this.panel.style.cssText = `
      position: fixed;
      bottom: 60px;
      left: 10px;
      width: 300px;
      background: rgba(20, 20, 20, 0.95);
      border: 2px solid #444;
      border-radius: 12px;
      padding: 20px;
      z-index: 9998;
      color: white;
      font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
      display: none;
      box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
      backdrop-filter: blur(10px);
    `;

    this.panel.innerHTML = `
      <div style="margin-bottom: 15px; border-bottom: 1px solid #666; padding-bottom: 10px;">
        <h3 style="margin: 0; color: #00aaff;">🔧 Debug Panel</h3>
        <small style="color: #aaa;">Development & Maintenance Tools</small>
      </div>

      <div class="debug-section">
        <h4 style="margin: 10px 0 5px 0; color: #ff6600;">⚙️ System Tools</h4>
        <button class="debug-btn" onclick="window.debugPanel.systemReset()">System Reset & Refresh</button>
      </div>

      <div class="debug-section">
        <h4 style="margin: 15px 0 5px 0; color: #00ff66;">📍 Leaflet Tools</h4>
        <button class="debug-btn" onclick="window.debugPanel.checkLeafletVersion()">Check Leaflet Version</button>
        <button class="debug-btn" onclick="window.debugPanel.leafletInfo()">Leaflet Info</button>
        <button class="debug-btn" onclick="window.debugPanel.mapDiagnostics()">Map Diagnostics</button>
        <button class="debug-btn" onclick="window.debugPanel.toggleDebugAnchors()" id="debug-anchors-toggle">🎯 Show Anchor Points</button>
        <div style="font-size: 11px; color: #888; margin-top: 5px;" id="debug-anchors-status">Anchor Debug: Off</div>
      </div>
      
      <div class="debug-section">
        <h4 style="margin: 15px 0 5px 0; color: #ffaa00;">🖥️ Console Logging</h4>
        <button class="debug-btn" onclick="window.debugPanel.toggleLogging()" id="logging-toggle">Toggle Console Logs</button>
        <div style="font-size: 11px; color: #888; margin-top: 5px;" id="logging-status">Loading...</div>
      </div>
      
      <div class="debug-section">
        <h4 style="margin: 15px 0 5px 0; color: #00aaff;">🛩️ PathAnimation Debug</h4>
        <button class="debug-btn" onclick="window.debugPanel.toggleDebugPaths()" id="debug-paths-toggle">Toggle Debug Paths</button>
        <div style="font-size: 11px; color: #888; margin-top: 5px;" id="debug-paths-status">Debug Paths: Visible</div>
        <div style="font-size: 10px; color: #aaa; margin-top: 2px;">Shows: Lines, Curves & Points</div>
      </div>

      <div class="debug-section">
        <h4 style="margin: 15px 0 5px 0; color: #b39ddb;">🧩 Toolbar layout</h4>
        <label style="display:block;font-size:11px;color:#aaa;margin-bottom:4px;">Classic vs modular (Figma-style)</label>
        <select id="debug-toolbar-layout" class="debug-select" style="width:100%;margin-bottom:6px;padding:6px;border-radius:6px;background:#2a2a2a;color:#fff;border:1px solid #555;">
          <option value="classic">Classic — 2×2 tool grids</option>
          <option value="modular">Modular — palette + tabs + single column</option>
        </select>
        <div style="font-size: 10px; color: #888;">Uses <code style="color:#9cf;">touch_toolbar_layout</code> + <code style="color:#9cf;">TOUCH_CONFIG.ui.toolbarLayout</code> default.</div>
      </div>

      <div class="debug-section">
        <h4 style="margin: 15px 0 5px 0; color: #4dd0e1;">🗺️ Map Tools (Panels)</h4>
        <div class="debug-scene-toolbar-row">
          <button type="button" class="debug-btn" onclick="window.debugPanel.toggleScenePanel()" id="scene-panel-toggle" style="background: rgba(0, 180, 120, 0.95); border-color: #00b078; font-weight: 700;">📋 Open Scene Panel</button>
          <label class="debug-scene-toolbar-toggle" title="When on, the Scene (☰) button appears on the map toolbar. When off, it is hidden (open Scene from here).">
            <input type="checkbox" id="debug-show-scene-toolbar-btn" />
            <span>Toolbar<br>btn</span>
          </label>
        </div>
        <div style="font-size: 10px; color: #8f8; margin-top: 4px;">Style · Labels · Presets · Locations · Markers · POI</div>
      </div>

      <div class="debug-section">
        <h4 style="margin: 15px 0 5px 0; color: #00cc66;">🗺️ Map Tile Cache</h4>
        <div style="font-size: 11px; color: #aaa; margin: 4px 0;">
          Tiles on disk: <span id="tile-cache-count" style="color:#00ff88;font-weight:700;">checking…</span>
        </div>
        <div id="precache-progress-wrap" style="display:none; margin-top:6px;">
          <div style="font-size:10px; color:#ffaa00;" id="precache-progress-lbl">Caching maps…</div>
          <div style="background:#333; border-radius:2px; height:4px; margin-top:4px; overflow:hidden;">
            <div id="precache-progress-bar" style="height:100%; background:#00cc66; width:0%; transition:width 1s;"></div>
          </div>
        </div>
        <div style="font-size: 10px; color: #666; margin-top: 6px;">
          SW: <span id="cache-status">—</span> &nbsp;|&nbsp; Files: <span id="files-cached">—</span> &nbsp;|&nbsp; Storage: <span id="storage-used">—</span>
        </div>
        <button type="button" class="debug-btn" style="margin-top:6px;background:rgba(0,180,80,0.7);border-color:#00cc44;"
          id="debug-force-recache-tiles-btn"
          onclick="(function(btn){fetch('/api/tiles/precache',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({force:true})}).then(function(r){return r.json();}).then(function(j){btn.textContent=(j&&j.message)||'Started!';}).catch(function(){btn.textContent='Request failed';});})(this)">
          Force Re-cache Tiles
        </button>
        <div style="font-size:9px;color:#888;margin-top:4px;">Deletes <code>tiles/dark|light|sat|ref</code> on disk, then re-downloads the pre-warm set.</div>
      </div>
    `;

    // Add CSS for debug buttons
    const style = document.createElement('style');
    style.textContent = `
      .debug-btn {
        display: block;
        width: 100%;
        margin: 3px 0;
        padding: 8px 12px;
        background: rgba(0, 100, 255, 0.8);
        color: white;
        border: 1px solid #0066cc;
        border-radius: 6px;
        cursor: pointer;
        font-size: 12px;
        transition: all 0.2s ease;
      }
      
      .debug-btn:active {
        background: #0088ff;
        transform: scale(0.98);
      }
      
      .debug-section {
        margin-bottom: 10px;
      }

      .debug-scene-toolbar-row {
        display: flex;
        align-items: stretch;
        gap: 8px;
        margin: 3px 0;
      }
      .debug-scene-toolbar-row .debug-btn {
        flex: 1;
        min-width: 0;
        margin: 0;
      }
      .debug-scene-toolbar-toggle {
        flex: 0 0 auto;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 2px;
        padding: 4px 6px;
        border-radius: 6px;
        border: 1px solid #3a5a4a;
        background: rgba(0, 40, 30, 0.6);
        cursor: pointer;
        user-select: none;
        color: #9dccb8;
        font-size: 9px;
        font-weight: 700;
        letter-spacing: 0.02em;
        line-height: 1.1;
        text-align: center;
        max-width: 52px;
      }
      .debug-scene-toolbar-toggle input {
        width: 14px;
        height: 14px;
        margin: 0;
        cursor: pointer;
        accent-color: #00b078;
      }
    `;
    document.head.appendChild(style);
    document.body.appendChild(this.panel);

    const sceneToolbarChk = document.getElementById('debug-show-scene-toolbar-btn');
    if (sceneToolbarChk) {
      sceneToolbarChk.checked = touchIsSceneToolbarBtnEnabled();
      sceneToolbarChk.addEventListener('change', () => {
        try {
          localStorage.setItem(TOUCH_SCENE_TOOLBAR_BTN_LS, sceneToolbarChk.checked ? 'true' : 'false');
        } catch (_) {}
        applySceneToolbarBtnVisibility();
      });
    }
    applySceneToolbarBtnVisibility();

    const toolbarLayoutSel = document.getElementById('debug-toolbar-layout');
    if (toolbarLayoutSel && typeof window.TOUCH_applyToolbarLayout === 'function') {
      const readLayout = () => {
        try {
          const ls = localStorage.getItem('touch_toolbar_layout');
          if (ls === 'classic' || ls === 'modular') return ls;
        } catch (_) {}
        const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.ui && window.TOUCH_CONFIG.ui.toolbarLayout;
        return cfg === 'modular' ? 'modular' : 'classic';
      };
      toolbarLayoutSel.value = readLayout();
      toolbarLayoutSel.addEventListener('change', () => {
        const v = toolbarLayoutSel.value === 'modular' ? 'modular' : 'classic';
        try {
          localStorage.setItem('touch_toolbar_layout', v);
        } catch (_) {}
        window.TOUCH_applyToolbarLayout();
        if (window.app && typeof window.app.syncModularContextPanelFromState === 'function') {
          window.app.syncModularContextPanelFromState();
        }
      });
    }
    
    // Update logging status display
    this.updateLoggingStatus();
    
    // Update debug paths status display - use default true for initial state
    this.updateDebugPathsUI(true);
    
    // Update debug anchors status display - default false
    this.updateDebugAnchorsUI(false);
    

    
    // Set up scene panel state monitoring
    this.setupScenePanelObserver();
    
    // Initial scene panel button state update  
    this.updateScenePanelToggle();
  }

  togglePanel() {
    this.isVisible = !this.isVisible;
    this.panel.style.display = this.isVisible ? 'block' : 'none';
    
    if (this.isVisible) {
      // Update status when panel opens
      this.updateLoggingStatus();
      
      // Get current debug paths visibility from animation system
      if (window.app && window.app.getAnimationSystem()) {
        const animationSystem = window.app.getAnimationSystem();
        const isVisible = animationSystem._pathsVisible !== false;
        this.updateDebugPathsUI(isVisible);
      } else {
        this.updateDebugPathsUI(true); // Default fallback
      }

      // Get current debug anchors state from map element
      const mapEl = document.getElementById('map');
      const isEnabled = mapEl && mapEl.classList.contains('debug-anchors');
      this.updateDebugAnchorsUI(isEnabled);

    }
    
    // Update button appearance based on panel state
    if (this.debugButton) {
      if (this.isVisible) {
        this.debugButton.style.background = 'rgba(0, 100, 255, 0.3)';
        this.debugButton.style.color = 'white';
        // Update logging status when panel opens
        this.updateLoggingStatus();
      } else {
        this.debugButton.style.background = 'rgba(0, 0, 0, 0.1)';
        this.debugButton.style.color = 'rgba(255, 255, 255, 0.4)';
      }
    }
    
    window.logger && window.logger.log(`🔧 Debug panel ${this.isVisible ? 'opened' : 'closed'}`, 'system');
  }

  // ===== SYSTEM TOOLS =====

  systemReset() {
    if (confirm('⚠️ Force refresh the browser? This will reload the entire application.')) {
      window.logger && window.logger.log('🔄 Force refreshing browser...', 'system');
      location.reload(true); // Force reload from server, not cache
    }
  }

  // ===== LEAFLET TOOLS =====

  async checkLeafletVersion() {
    window.logger && window.logger.log('📍 Checking Leaflet version...', 'system');
    
    // Current local version
    const currentVersion = L.version || 'Unknown';
    window.logger.log('system', `Current Leaflet version: ${currentVersion}`);
    window.logger.log('system', 'Fetching latest version from GitHub...');
    
    try {
      // Add timeout to prevent long delays
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3000); // 3 second timeout
      
      const response = await fetch('https://api.github.com/repos/Leaflet/Leaflet/releases/latest', {
        signal: controller.signal
      });
      
      clearTimeout(timeoutId);
      const latest = await response.json();
      const latestVersion = latest.tag_name.replace('v', '');
      
      window.logger.log('system', `Latest Leaflet version: ${latestVersion}`);
      
      if (currentVersion === latestVersion) {
        alert(`✅ Leaflet is up to date!\n\nCurrent: ${currentVersion}\nLatest: ${latestVersion}`);
      } else {
        alert(`📍 Leaflet update available!\n\nCurrent: ${currentVersion}\nLatest: ${latestVersion}\n\nDownload: ${latest.html_url}`);
      }
    } catch (error) {
      window.logger.warn('system', 'Could not check for updates:', error);
      
      if (error.name === 'AbortError') {
        alert(`⏱️ Version check timed out\n\nCurrent: ${currentVersion}\n\n(Network took too long - check console for details)`);
      } else {
        alert(`📍 Current version: ${currentVersion}\n\nCould not check for updates\n(Network error - see console for details)`);
      }
    }
  }

  leafletInfo() {
    const info = {
      version: L.version,
      mapCenter: this.app.mapCore?.getMap()?.getCenter(),
      mapZoom: this.app.mapCore?.getMap()?.getZoom(),
      mapSize: this.app.mapCore?.getMap()?.getSize()
    };
    
    window.logger.log('system', 'Leaflet Info:', info);
    const infoText = Object.entries(info)
      .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
      .join('\n');
    alert(`Leaflet Info:\n\n${infoText}`);
  }

  mapDiagnostics() {
    console.log('📍 Quick map diagnostics...');
    const map = this.app.mapCore?.getMap();
    if (!map) {
      alert('❌ No map found');
      return;
    }
    
    try {
      // Only get the fastest, most essential info
      const basicInfo = {
        zoom: map.getZoom(),
        hasMap: !!map,
        mapReady: map._loaded || false
      };
      
      console.log('📍 Basic Map Info:', basicInfo);
      alert(`Map Status:\n\nZoom: ${basicInfo.zoom}\nMap Loaded: ${basicInfo.mapReady ? 'Yes' : 'No'}\nMap Object: ${basicInfo.hasMap ? 'Available' : 'Missing'}`);
      
      // Get more detailed info separately, only if needed and in console
      console.log('📍 Getting detailed diagnostics...');
      console.log('📍 Map zoom:', map.getZoom());
      console.log('📍 Map center available:', !!map.getCenter);
      console.log('📍 Map size available:', !!map.getSize);
      
    } catch (error) {
      console.error('📍 Quick diagnostics error:', error);
      alert('❌ Map diagnostics failed - basic map object issue');
    }
  }


  // ===== MAP TOOL SHORTCUTS (PANELS) =====
  toggleScenePanel() {
    const scenePanel = document.getElementById('scene-panel');
    const isOpen = scenePanel && scenePanel.classList.contains('scene-panel--open');
    
    if (isOpen) {
      // Close the panel
      if (window.app && typeof window.app.closeScenePanel === 'function') {
        window.app.closeScenePanel();
      }
    } else {
      // Open the panel
      if (window.app && typeof window.app.openScenePanel === 'function') {
        window.app.openScenePanel('style');
      }
    }
    
    // Update button appearance
    this.updateScenePanelToggle();
  }
  
  // Keep the original method for backward compatibility
  openScenePanel(tab) {
    if (window.app && typeof window.app.openScenePanel === 'function') {
      window.app.openScenePanel(tab || 'style');
      this.updateScenePanelToggle();
    }
  }
  
  updateScenePanelToggle() {
    const button = document.getElementById('scene-panel-toggle');
    const scenePanel = document.getElementById('scene-panel');
    
    if (!button) return;
    
    const isOpen = scenePanel && scenePanel.classList.contains('scene-panel--open');
    
    if (isOpen) {
      button.textContent = '❌ Close Scene Panel';
      button.style.background = 'rgba(255, 80, 80, 0.95)';
      button.style.borderColor = '#ff5050';
    } else {
      button.textContent = '📋 Open Scene Panel';
      button.style.background = 'rgba(0, 180, 120, 0.95)';
      button.style.borderColor = '#00b078';
    }
  }
  
  setupScenePanelObserver() {
    // Use MutationObserver to watch for scene panel state changes
    const scenePanel = document.getElementById('scene-panel');
    if (!scenePanel) {
      // If scene panel doesn't exist yet, try again in a moment
      setTimeout(() => this.setupScenePanelObserver(), 1000);
      return;
    }
    
    const observer = new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        if (mutation.type === 'attributes' && mutation.attributeName === 'class') {
          this.updateScenePanelToggle();
        }
      });
    });
    
    observer.observe(scenePanel, {
      attributes: true,
      attributeFilter: ['class']
    });
  }

  openLabelPanel() {
    const panel = document.getElementById('label-colors-panel');
    const btn   = document.getElementById('label-colors-btn');
    const app   = window.app;
    if (!panel) return;

    // Close other panels first (only one panel open at a time)
    const msPanel = document.getElementById('ch-panel');
    const msBtn   = document.getElementById('map-style-btn');
    msPanel && msPanel.classList.remove('ch-panel--open');
    msBtn   && msBtn.classList.remove('ms-active');
    const poiPanel = document.getElementById('poi-panel');
    const poiBtn   = document.getElementById('poi-btn');
    poiPanel && poiPanel.classList.remove('poi-panel--open');
    poiBtn   && poiBtn.classList.remove('poi-active');

    panel.classList.add('lcp-open');
    panel.style.display = 'flex';
    panel.style.visibility = 'visible';
    panel.style.zIndex = '10000';
    btn && btn.classList.add('lcp-active');

    if (app && app.updateLabelPanelPosition) app.updateLabelPanelPosition();
  }

  openMapLabelsPanel() {
    // Backward-compatible alias used by existing HTML onclick handler
    this.openLabelPanel();
  }

  openMapStylePanel() {
    const panel = document.getElementById('ch-panel');
    const btn   = document.getElementById('map-style-btn');
    const app   = window.app;
    if (!panel) return;

    panel.classList.add('ch-panel--open');
    btn && btn.classList.add('ms-active');

    // Close other panels (clear inline styles on label panel so it actually hides)
    const lcPanel = document.getElementById('label-colors-panel');
    const lcBtn   = document.getElementById('label-colors-btn');
    if (lcPanel) {
      lcPanel.classList.remove('lcp-open');
      lcPanel.style.removeProperty('display');
      lcPanel.style.removeProperty('visibility');
    }
    lcBtn && lcBtn.classList.remove('lcp-active');
    const poiPanel = document.getElementById('poi-panel');
    const poiBtn   = document.getElementById('poi-btn');
    poiPanel && poiPanel.classList.remove('poi-panel--open');
    poiBtn   && poiBtn.classList.remove('poi-active');

    if (app && app.updateMapStylePanelPosition) app.updateMapStylePanelPosition();
  }

  openPoiPanel() {
    const panel = document.getElementById('poi-panel');
    const btn   = document.getElementById('poi-btn');
    const app   = window.app;
    if (!panel) return;

    panel.classList.add('poi-panel--open');
    btn && btn.classList.add('poi-active');

    // Close other panels (clear label panel inline styles so it actually hides)
    const lcPanel = document.getElementById('label-colors-panel');
    const lcBtn   = document.getElementById('label-colors-btn');
    if (lcPanel) {
      lcPanel.classList.remove('lcp-open');
      lcPanel.style.removeProperty('display');
      lcPanel.style.removeProperty('visibility');
    }
    lcBtn && lcBtn.classList.remove('lcp-active');
    const msPanel = document.getElementById('ch-panel');
    const msBtn   = document.getElementById('map-style-btn');
    msPanel && msPanel.classList.remove('ch-panel--open');
    msBtn   && msBtn.classList.remove('ms-active');

    if (app && app.updatePoiPanelPosition) app.updatePoiPanelPosition();
  }

  // ===== PATH ANIMATION DEBUG CONTROL METHODS =====
  toggleDebugPaths() {
    if (!window.app || !window.app.getAnimationSystem()) {
      window.logger && window.logger.warn('🔧 Animation system not available', 'debug');
      return;
    }

    const animationSystem = window.app.getAnimationSystem();
    if (!animationSystem.togglePathVisibility) {
      window.logger && window.logger.warn('🔧 Debug paths toggle not available', 'debug');
      return;
    }

    const visible = animationSystem.togglePathVisibility();
    this.updateDebugPathsUI(visible);
    
    window.logger && window.logger.log(`🛩️ Debug paths (lines, curves & points) ${visible ? 'shown' : 'hidden'}`, 'debug');
  }

  updateDebugPathsUI(visible) {
    const statusElement = document.getElementById('debug-paths-status');
    const toggleButton = document.getElementById('debug-paths-toggle');
    
    if (statusElement) {
      const status = visible ? 'Visible' : 'Hidden';
      statusElement.textContent = `Debug Paths: ${status}`;
      statusElement.style.color = visible ? '#00aaff' : '#ff6666';
    }
    
    if (toggleButton) {
      toggleButton.textContent = visible ? '👁️ Hide Debug Paths' : '👁️‍🗨️ Show Debug Paths';
      toggleButton.style.background = visible ? '#ff4444' : '#0088ff';
    }
  }



  // ===== LOGGING CONTROL METHODS =====
  toggleLogging() {
    if (window.logger) {
      const enabled = window.logger.toggle();
      this.updateLoggingStatus();
      return enabled;
    }
    return false;
  }
  
  updateLoggingStatus() {
    const statusElement = document.getElementById('logging-status');
    const toggleButton = document.getElementById('logging-toggle');
    
    if (statusElement && window.logger) {
      const status = window.logger.getStatus();
      statusElement.textContent = `Logs: ${status.enabled ? 'ON' : 'OFF'}`;
      statusElement.style.color = status.enabled ? '#00ff66' : '#ff6666';
      
      if (toggleButton) {
        toggleButton.textContent = status.enabled ? '🔇 Disable Logs' : '🔊 Enable Logs';
        toggleButton.style.background = status.enabled ? '#ff4444' : '#44ff44';
      }
    }
  }

  // ===== SIMPLE ANCHOR DEBUG CONTROL =====
  toggleDebugAnchors() {
    const mapEl = document.getElementById('map');
    if (!mapEl) {
      window.logger && window.logger.warn('🔧 Map element not found', 'debug');
      return;
    }

    const isEnabled = mapEl.classList.contains('debug-anchors');
    
    if (isEnabled) {
      mapEl.classList.remove('debug-anchors');
      window.logger && window.logger.log('🎯 Anchor point debug disabled', 'debug');
    } else {
      mapEl.classList.add('debug-anchors');
      window.logger && window.logger.log('🎯 Anchor point debug enabled - magenta highlights show anchor points:', 'debug');
      window.logger && window.logger.log('  • Countries: Triangle tip should be at geographic coordinate', 'debug');
      window.logger && window.logger.log('  • Capitals: Red dot center should be at geographic coordinate', 'debug');
      window.logger && window.logger.log('  • Cities: Text center should be at geographic coordinate', 'debug');
    }

    this.updateDebugAnchorsUI(!isEnabled);
  }

  updateDebugAnchorsUI(enabled) {
    const statusElement = document.getElementById('debug-anchors-status');
    const toggleButton = document.getElementById('debug-anchors-toggle');
    
    if (statusElement) {
      statusElement.textContent = `Anchor Debug: ${enabled ? 'On' : 'Off'}`;
      statusElement.style.color = enabled ? '#ff00ff' : '#888';
    }
    
    if (toggleButton) {
      toggleButton.textContent = enabled ? '🎯 Hide Anchor Points' : '🎯 Show Anchor Points';
      toggleButton.style.background = enabled ? '#ff4444' : '#0088ff';
    }
  }
}

// Make DebugPanel available globally
window.DebugPanel = DebugPanel;

// Console helper for enabling debug mode
window.enableDebugPanel = function() {
  localStorage.setItem('debugMode', 'true');
  console.log('🔧 Debug mode enabled! Refresh the page to see the debug panel.');
  confirm('Debug mode enabled!\n\nWould you like to refresh the page now?') && location.reload();
};

// Export for use
if (typeof module !== 'undefined' && module.exports) {
  module.exports = DebugPanel;
}