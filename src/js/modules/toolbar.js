// ===== TOOLBAR MANAGER MODULE =====
// Handles location button interactions only (main tools wired in app.js ButtonManager)

class ToolbarManager {
  constructor(telestrationTools, markerSystem, locationSystem) {
    this.telestrationTools = telestrationTools;
    this.markerSystem = markerSystem;
    this.locationSystem = locationSystem;
    
    this.setupToolbarEvents();
  }

  setupToolbarEvents() {
    // Location buttons are handled by app.js setupGlobalEvents()
    // No need to handle them here to avoid conflicts
    console.log('📋 Toolbar events setup - location buttons handled by app.js');
  }
}

// Export for global use
window.ToolbarManager = ToolbarManager;