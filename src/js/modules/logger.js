// ===== CENTRALIZED LOGGING SYSTEM =====
// Provides toggle-able console logging for development
//
// USAGE EXAMPLES:
// window.logger.log('Basic message', 'category');
// window.logger.log('🎯 Animation started', 'animation');  
// window.logger.warn('Warning message', 'system');
// window.logger.error('Error message'); // Always shows
//
// CONTROL:
// - Use Debug Panel button to toggle on/off
// - Or: window.logger.toggle()
// - Or: window.logger.setEnabled(true/false)

class Logger {
  constructor() {
    // Check localStorage for saved logging preference
    this.enabled = localStorage.getItem('debugLogging') === 'true' || false;
    this.categories = {
      animation: true,
      markers: true, 
      media: true,
      system: true,
      telestration: true,
      general: true
    };
  }

  // Enable/disable all logging
  setEnabled(enabled) {
    this.enabled = enabled;
    localStorage.setItem('debugLogging', enabled.toString());
    console.log(`🖥️ Console logging ${enabled ? 'ENABLED' : 'DISABLED'}`);
  }

  // Toggle logging state
  toggle() {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  // Category-specific logging
  setCategory(category, enabled) {
    if (this.categories.hasOwnProperty(category)) {
      this.categories[category] = enabled;
    }
  }

  // Main logging method
  log(message, category = 'general', ...args) {
    if (this.enabled && this.categories[category]) {
      console.log(message, ...args);
    }
  }

  // Specialized logging methods
  warn(message, category = 'general', ...args) {
    if (this.enabled && this.categories[category]) {
      console.warn(message, ...args);
    }
  }

  error(message, category = 'general', ...args) {
    // Always show errors regardless of logging state
    console.error(message, ...args);
  }

  info(message, category = 'general', ...args) {
    if (this.enabled && this.categories[category]) {
      console.info(message, ...args);
    }
  }

  // Get current state for debug panel
  getStatus() {
    return {
      enabled: this.enabled,
      categories: { ...this.categories }
    };
  }
}

// Create global logger instance
window.logger = new Logger();

// Export for ES6 imports
if (typeof module !== 'undefined') {
  module.exports = Logger;
}