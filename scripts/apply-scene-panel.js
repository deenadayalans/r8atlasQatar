#!/usr/bin/env node
/**
 * Apply Scene Panel (combined Style, Labels, Presets, Locations, Markers, POI) to this repo.
 * Run from repo root: node scripts/apply-scene-panel.js
 * This ensures the folder you run the app from (npm start) has the Scene panel.
 */

const fs = require('fs');
const path = require('path');

// Run from repo root, or: node scripts/apply-scene-panel.js /path/to/repo
const ROOT = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, '..');
console.log('Patching repo at:', ROOT);

function patch(file, replacements) {
  const filePath = path.join(ROOT, file);
  let content = fs.readFileSync(filePath, 'utf8');
  let changed = false;
  for (const [from, to] of replacements) {
    if (content.includes(from) && !content.includes(to.substring(0, 50))) {
      content = content.replace(from, to);
      changed = true;
    }
  }
  if (changed) {
    fs.writeFileSync(filePath, content);
    console.log('Patched:', file);
  } else {
    console.log('Skip (already applied or no match):', file);
  }
}

// --- pages/basemap.html ---
const scenePanelHtml = `
    <!-- Combined Scene panel: Style, Labels, Presets, Locations, Markers, POI -->
    <div id="scene-panel" class="scene-panel">
      <div class="scene-panel-header">
        <span class="scene-panel-title">Scene</span>
        <button type="button" id="scene-panel-close" class="scene-panel-close">&#x2715;</button>
      </div>
      <div class="scene-panel-tabs">
        <button type="button" class="scene-tab scene-tab--style scene-tab--active" data-tab="style">Style</button>
        <button type="button" class="scene-tab scene-tab--labels" data-tab="labels">Labels</button>
        <button type="button" class="scene-tab scene-tab--presets" data-tab="presets">Presets</button>
        <button type="button" class="scene-tab scene-tab--locations" data-tab="locations">Locations</button>
        <button type="button" class="scene-tab scene-tab--markers" data-tab="markers">Markers</button>
        <button type="button" class="scene-tab scene-tab--poi" data-tab="poi">POI / JSON</button>
      </div>
      <div class="scene-panel-content">
        <div id="scene-tab-style" class="scene-tab-pane scene-tab-pane--active" data-pane="style"></div>
        <div id="scene-tab-labels" class="scene-tab-pane" data-pane="labels"></div>
        <div id="scene-tab-presets" class="scene-tab-pane" data-pane="presets"></div>
        <div id="scene-tab-locations" class="scene-tab-pane" data-pane="locations">
          <div class="scene-tab-placeholder" id="scene-locations-placeholder">
            <p class="scene-placeholder-title">Locations</p>
            <p class="scene-placeholder-text">Location shortcuts are on the toolbar. Any locations panel will appear here.</p>
          </div>
        </div>
        <div id="scene-tab-markers" class="scene-tab-pane" data-pane="markers">
          <div class="scene-tab-placeholder" id="scene-markers-placeholder">
            <p class="scene-placeholder-title">Markers</p>
            <p class="scene-placeholder-text">Marker tools are on the toolbar. Any markers panel will appear here.</p>
          </div>
        </div>
        <div id="scene-tab-poi" class="scene-tab-pane" data-pane="poi"></div>
      </div>
    </div>

    <!-- Simple Developer Tools Widget -->`;

patch('pages/basemap.html', [
  ['<body>', '<body data-scene-panel="v2">\n    <!-- SCENE PANEL v2 -->'],
  ['<button class="zoom-btn label-settings-btn" id="label-colors-btn" title="Map Label Settings">Aa</button>',
   '<button class="zoom-btn label-settings-btn" id="scene-panel-btn" title="Scene: Style, Labels, Presets, Locations, Markers, POI">\n                <span aria-hidden="true">\uD83D\uDCCB</span><span class="scene-btn-text">Scene</span>\n            </button>\n            <div class="zoom-color-divider"></div>\n            <button class="zoom-btn label-settings-btn" id="label-colors-btn" title="Map Label Settings">Aa</button>'],
  ['    </div>\n\n    <!-- Simple Developer Tools Widget -->', '    </div>' + scenePanelHtml],
  ['</body>\n</html>', '    <script>\n      (function(){ var s=document.getElementById(\'scene-panel\'); var b=document.getElementById(\'scene-panel-btn\');\n        if(s&&b) console.log(\'TOUCH: Scene panel v2 loaded.\'); })();\n    </script>\n</body>\n</html>'],
]);

// --- app.js: add initializeScenePanel and Scene button wiring ---
const appJsSceneInit = `
    // Combined Scene panel (Style + Labels + Presets + Locations + Markers + POI)
    this.initializeScenePanel();

    // Scene panel button
    const sceneBtn = document.getElementById('scene-panel-btn');
    if (sceneBtn) {
      sceneBtn.addEventListener('click', () => {
        if (typeof this.openScenePanel === 'function') this.openScenePanel('style');
      });
    }
    const pmBtn = document.getElementById('pm-btn');
    if (pmBtn) {
      pmBtn.addEventListener('click', () => {
        if (typeof this.openScenePanel === 'function') this.openScenePanel('presets');
      });
    }
  }
`;

const initializeScenePanelMethod = `
  initializeScenePanel() {
    const scenePanel = document.getElementById('scene-panel');
    if (!scenePanel) return;
    const tabStyle = document.getElementById('scene-tab-style');
    const tabLabels = document.getElementById('scene-tab-labels');
    const tabPresets = document.getElementById('scene-tab-presets');
    const tabLocations = document.getElementById('scene-tab-locations');
    const tabMarkers = document.getElementById('scene-tab-markers');
    const tabPoi = document.getElementById('scene-tab-poi');
    if (!tabStyle || !tabLabels || !tabPresets) return;

    const switchTo = (tabName) => {
      scenePanel.querySelectorAll('.scene-tab').forEach(t => t.classList.remove('scene-tab--active'));
      scenePanel.querySelectorAll('.scene-tab-pane').forEach(p => p.classList.remove('scene-tab-pane--active'));
      const tabBtn = scenePanel.querySelector('.scene-tab[data-tab="' + tabName + '"]');
      const pane = scenePanel.querySelector('.scene-tab-pane[data-pane="' + tabName + '"]');
      if (tabBtn) tabBtn.classList.add('scene-tab--active');
      if (pane) pane.classList.add('scene-tab-pane--active');
    };

    const openScenePanel = (tabName) => {
      movePanels();
      scenePanel.classList.add('scene-panel--open');
      switchTo(tabName || 'style');
      if (typeof this.updateScenePanelPosition === 'function') this.updateScenePanelPosition();
      document.getElementById('map-style-btn')?.classList.add('ms-active');
      document.getElementById('label-colors-btn')?.classList.add('lcp-active');
      document.getElementById('pm-btn')?.classList.add('pm-active');
      document.getElementById('poi-btn')?.classList.add('poi-active');
    };

    const closeScenePanel = () => {
      scenePanel.classList.remove('scene-panel--open');
      document.getElementById('map-style-btn')?.classList.remove('ms-active');
      document.getElementById('label-colors-btn')?.classList.remove('lcp-active');
      document.getElementById('pm-btn')?.classList.remove('pm-active');
      document.getElementById('poi-btn')?.classList.remove('poi-active');
      document.getElementById('ch-panel')?.classList.remove('ch-panel--open');
      document.getElementById('label-colors-panel')?.classList.remove('lcp-open');
      document.getElementById('pm-panel')?.classList.remove('pm-panel--open');
      document.getElementById('poi-panel')?.classList.remove('poi-panel--open');
    };

    scenePanel.querySelectorAll('.scene-tab').forEach(btn => {
      btn.addEventListener('click', () => switchTo(btn.dataset.tab));
    });
    document.getElementById('scene-panel-close')?.addEventListener('click', closeScenePanel);

    this.openScenePanel = openScenePanel;
    this.closeScenePanel = closeScenePanel;
    this.switchScenePanelTab = switchTo;

    const movePanels = () => {
      const ch = document.getElementById('ch-panel');
      const lc = document.getElementById('label-colors-panel');
      const pm = document.getElementById('pm-panel');
      const poi = document.getElementById('poi-panel');
      const locationsPanel = document.getElementById('locations-panel');
      const markersPanel = document.getElementById('markers-panel');
      if (ch && tabStyle && !tabStyle.contains(ch)) tabStyle.appendChild(ch);
      if (lc && tabLabels && !tabLabels.contains(lc)) tabLabels.appendChild(lc);
      if (pm && tabPresets && !tabPresets.contains(pm)) tabPresets.appendChild(pm);
      if (tabLocations && locationsPanel && !tabLocations.contains(locationsPanel)) tabLocations.appendChild(locationsPanel);
      if (tabMarkers && markersPanel && !tabMarkers.contains(markersPanel)) tabMarkers.appendChild(markersPanel);
      if (tabPoi && poi && !tabPoi.contains(poi)) tabPoi.appendChild(poi);
      const locPlaceholder = document.getElementById('scene-locations-placeholder');
      const markPlaceholder = document.getElementById('scene-markers-placeholder');
      if (locPlaceholder) locPlaceholder.style.display = tabLocations && locationsPanel ? 'none' : '';
      if (markPlaceholder) markPlaceholder.style.display = tabMarkers && markersPanel ? 'none' : '';
    };
    movePanels();
    setTimeout(movePanels, 500);
    setTimeout(movePanels, 1500);

    if (this.mapCore && this.mapCore.getMap()) {
      this.mapCore.getMap().on('click', () => {
        if (scenePanel.classList.contains('scene-panel--open')) closeScenePanel();
      });
    }
  }

  updateScenePanelPosition() {
    const panel = document.getElementById('scene-panel');
    const debugPanel = document.getElementById('debug-panel');
    if (!panel) return;
    const margin = 10;
    if (debugPanel && debugPanel.style.display !== 'none') {
      const r = debugPanel.getBoundingClientRect();
      panel.style.left = (r.right + margin) + 'px';
      panel.style.right = '';
      panel.style.top = Math.max(10, r.top) + 'px';
    } else {
      panel.style.right = margin + 'px';
      panel.style.left = '';
      panel.style.top = '50px';
    }
  }
`;

// Only patch app.js if scene panel not already there
try {
  const appPath = path.join(ROOT, 'src/js/app.js');
  let appContent = fs.readFileSync(appPath, 'utf8');
  if (!appContent.includes('initializeScenePanel')) {
    appContent = appContent.replace(
      '    // Preset Manager panel\n    this.initializePresetManager();\n  }',
      '    // Preset Manager panel\n    this.initializePresetManager();' + appJsSceneInit.replace('  }', '') + '\n  }'
    );
    if (!appContent.includes('initializeScenePanel()')) {
      appContent = appContent.replace(
        '  // ── Map Style button (in zoom panel, below Aa) ──────────────────────────\n  initializeMapStyleBtn()',
        initializeScenePanelMethod + '\n  // ── Map Style button (in zoom panel, below Aa) ──────────────────────────\n  initializeMapStyleBtn()'
      );
      // updateScenePanelPosition in updateZoomControlsPosition
      if (appContent.includes('updateZoomControlsPosition') && !appContent.includes('updateScenePanelPosition')) {
        appContent = appContent.replace(
          /(zoomControls\.style\.top = zoomTop \+ '\s*px';)/,
          '$1\n    if (typeof this.updateScenePanelPosition === \'function\') this.updateScenePanelPosition();'
        );
      }
    }
    if (appContent.includes('initializeScenePanel') && appContent !== fs.readFileSync(appPath, 'utf8')) {
      fs.writeFileSync(appPath, appContent);
      console.log('Patched: src/js/app.js');
    }
  }
} catch (e) {
  console.warn('app.js patch skip:', e.message);
}

// --- debug-panel.js: add Open Scene Panel at top ---
const debugPanelOpenScene = `
      <div class="debug-section" style="margin-bottom: 14px;">
        <button class="debug-btn" onclick="window.debugPanel.openScenePanel()" style="background: rgba(0, 180, 120, 0.95); border-color: #00b078; font-weight: 700;">&#x1F4CB; Open Scene Panel</button>
        <div style="font-size: 10px; color: #8f8; margin-top: 4px;">Style &#183; Labels &#183; Presets &#183; Locations &#183; Markers &#183; POI</div>
      </div>
      
`;

try {
  const dpPath = path.join(ROOT, 'src/js/modules/debug-panel.js');
  let dpContent = fs.readFileSync(dpPath, 'utf8');
  if (!dpContent.includes('openScenePanel()')) {
    dpContent = dpContent.replace(
      '<div style="margin-bottom: 15px; border-bottom: 1px solid #666; padding-bottom: 10px;">\n        <h3',
      '<div style="margin-bottom: 15px; border-bottom: 1px solid #666; padding-bottom: 10px;">\n        <h3' + debugPanelOpenScene.replace('      </div>\n      \n', '').replace(/^\s+/, '      ')
    );
    // Add method openScenePanel
    if (!dpContent.includes('openScenePanel()')) {
      dpContent = dpContent.replace(
        '  systemReset() {',
        '  openScenePanel(tab) {\n    if (window.app && typeof window.app.openScenePanel === \'function\') {\n      window.app.openScenePanel(tab || \'style\');\n    }\n  }\n\n  systemReset() {'
      );
    }
    fs.writeFileSync(dpPath, dpContent);
    console.log('Patched: src/js/modules/debug-panel.js');
  }
} catch (e) {
  console.warn('debug-panel.js patch skip:', e.message);
}

console.log('\nDone. Run: npm start — then open the app URL and hard-refresh (Cmd+Shift+R).');
console.log('Scene button: left side, above zoom (+/-). Open Scene panel to get Style, Labels, Presets, Locations, Markers, POI tabs.\n');
