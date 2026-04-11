// ===== UNIFIED TOOL MANAGER =====
// setTool() can sync map, telestration, markers, and animation if invoked (e.g. console); app code uses telestrationTools.setTool instead.
// Toolbar clicks are wired only in app.js (ButtonManager); this class does not bind button listeners.

class UnifiedToolManager {
  constructor(mapCore, telestrationTools, markerSystem) {
    this.mapCore = mapCore;
    this.telestrationTools = telestrationTools;
    this.markerSystem = markerSystem;
    this.currentTool = 'navigate';
    
    this.setupEventHandlers();
  }

  setTool(tool) {

    this.currentTool = tool;
    
    // Clear all button states (preserve location buttons)
    document.querySelectorAll('.tool-btn:not(.location-btn)').forEach(btn => btn.classList.remove('active'));
    
    // Set active button state
    const toolButton = document.getElementById(`tool-${tool}`);
    const markerButton = document.getElementById(`marker-${tool}`);
    
    if (toolButton) {
      toolButton.classList.add('active');
    }
    if (markerButton) {
      markerButton.classList.add('active');
    }
    
    // Configure map interaction like the original
    if (tool === 'navigate') {
      // Enable all map interactions for navigate
      this.mapCore.enableMapInteraction();
      
      // CRITICAL: Deactivate animation system when navigate is selected
      if (window.app && window.app.animationSystem) {
        window.app.animationSystem.setAnimationType(null);
      }
      
      // Clear any active marker
      if (this.markerSystem) {
        this.markerSystem.clearActiveMarker();
      }
      
      // Set telestration tool to navigate
      if (this.telestrationTools) {
        this.telestrationTools.currentTool = 'navigate';
      }
    } else if (['draw', 'arrow', 'region', 'ruler', 'polyregion', 'patharrow', 'circle_solid', 'circle_hollow', 'square', 'square_hollow'].includes(tool)) {
      // Telestration tools - disable map interaction
      this.mapCore.disableMapInteraction();
      
      // CRITICAL: Deactivate animation system when telestration tools are selected
      if (window.app && window.app.animationSystem) {
        window.app.animationSystem.deactivate();
      }
      
      // Clear any active marker
      if (this.markerSystem) {
        this.markerSystem.clearActiveMarker();
      }
      
      // Set telestration tool
      if (this.telestrationTools) {
        this.telestrationTools.currentTool = tool;
      }
    } else {
      // Marker tools - disable map interaction
      this.mapCore.disableMapInteraction();
      
      // CRITICAL: Deactivate animation system when marker tools are selected
      if (window.app && window.app.animationSystem) {
        window.app.animationSystem.setAnimationType(null);
      }
      
      // Clear telestration state
      if (this.telestrationTools) {
        this.telestrationTools.clearActiveDrawing();
        this.telestrationTools.currentTool = 'navigate';
      }
      
      // Set active marker
      if (this.markerSystem) {
        this.markerSystem.setActiveMarker(tool);
      }
    }
    
  }

  setupEventHandlers() {
    // Toolbar buttons (telestration, markers, animations) are wired once in app.js via
    // ButtonManager.setupButtonPair. Do not attach listeners here: wrong marker IDs were used
    // (e.g. location/fire vs pin/explosion), and duplicates double-fired on radar/flag/soldier.
    // setTool() remains available if callers need programmatic sync with map/telestration state.
  }

  getCurrentTool() {
    return this.currentTool;
  }

  isMarkerTool() {
    return !['navigate', 'draw', 'arrow', 'region', 'ruler'].includes(this.currentTool);
  }

  isTelestrationTool() {
    return ['draw', 'arrow', 'region', 'ruler'].includes(this.currentTool);
  }

  isNavigateTool() {
    return this.currentTool === 'navigate';
  }
}

// Export for global use
window.UnifiedToolManager = UnifiedToolManager;
