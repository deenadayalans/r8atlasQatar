// ===== BUTTON MANAGER MODULE =====
// Unified button event handling and state management

class ButtonManager {
  constructor() {
    this.activeButtons = new Map(); // Track active buttons by category
    this.lastClickTimes = new Map(); // Track last click times to prevent rapid duplicates
    this.debounceDelay = 50; // 50ms debounce for utility buttons (responsive but prevents immediate double-fire)
    this.pendingUtilityCall = false; // Prevent overlapping utility calls
    this.pendingTimeout = null; // Track pending timeout
  }

  // Unified touch and click event setup with media overlay handling
  setupButtonPair(element, config) {
    const { 
      category, 
      handler, 
      preventMedia = true, 
      colorPickerAction = null,
      needsPreventDefault = true 
    } = config;

    // Touch event with better handling and debounce
    this.addTouchEvent(element, 'touchstart', (e) => {
      e.preventDefault();
      e.stopPropagation(); // Always prevent event bubbling

      // Robust debounce for utility buttons to prevent rapid multiple calls
      if (category === 'utility') {
        const now = Date.now();
        const buttonId = element.id || 'unknown';
        const lastTime = this.lastClickTimes.get(buttonId) || 0;
        
        // Check for rapid calls OR if another utility call is pending
        if ((now - lastTime < this.debounceDelay) || this.pendingUtilityCall) {
          window.logger.log('system', `⏳ Debounced ${buttonId} touchstart: ${now - lastTime}ms since last call - BLOCKED (pending: ${this.pendingUtilityCall})`);
          return; // Too soon or another call pending, ignore completely
        }
        
        this.lastClickTimes.set(buttonId, now);
        this.pendingUtilityCall = true;
        window.logger.log('system', `✅ ${buttonId} touchstart allowed, setting timestamp and pending flag`);
        
        // Clear pending flag after debounce delay + buffer to prevent rapid succession
        if (this.pendingTimeout) {
          clearTimeout(this.pendingTimeout);
        }
        this.pendingTimeout = setTimeout(() => {
          this.pendingUtilityCall = false;
          this.pendingTimeout = null;
          window.logger.log('system', `🔄 ${buttonId} pending flag cleared`);
        }, this.debounceDelay + 100);
      }

      // Handle color picker visibility
      if (colorPickerAction && window.app && window.app.handleColorPickerVisibility) {
        window.app.handleColorPickerVisibility(colorPickerAction);
      }

      // Execute the main handler
      if (handler) {
        handler(e);
      }

      // Handle media overlay and button state (prevent double calls)
      if (preventMedia && this.handleMediaOverlay(element, category)) {
        // Media was closed, setActiveButton will be called in setTimeout
        return;
      }
      
      // No media overlay or preventMedia is false - update button states immediately
      this.setActiveButton(category, element);
    });

    // Click fallback with strict debounce for utility buttons
    element.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation(); // Always prevent event bubbling

      // Robust debounce for utility buttons to prevent rapid multiple calls
      if (category === 'utility') {
        const now = Date.now();
        const buttonId = element.id || 'unknown';
        const lastTime = this.lastClickTimes.get(buttonId) || 0;
        
        // Check for rapid calls OR if another utility call is pending
        if ((now - lastTime < this.debounceDelay) || this.pendingUtilityCall) {
          window.logger.log('system', `⏳ Debounced ${buttonId} click: ${now - lastTime}ms since last call - BLOCKED (pending: ${this.pendingUtilityCall})`);
          return; // Too soon or another call pending, ignore completely
        }
        
        this.lastClickTimes.set(buttonId, now);
        this.pendingUtilityCall = true;
        window.logger.log('system', `✅ ${buttonId} click allowed, setting timestamp and pending flag`);
        
        // Clear pending flag after debounce delay + buffer to prevent rapid succession
        if (this.pendingTimeout) {
          clearTimeout(this.pendingTimeout);
        }
        this.pendingTimeout = setTimeout(() => {
          this.pendingUtilityCall = false;
          this.pendingTimeout = null;
          window.logger.log('system', `🔄 ${buttonId} pending flag cleared`);
        }, this.debounceDelay + 100);
      }

      // Handle color picker visibility
      if (colorPickerAction && window.app && window.app.handleColorPickerVisibility) {
        window.app.handleColorPickerVisibility(colorPickerAction);
      }

      // Execute the main handler
      if (handler) {
        handler(e);
      }

      // Handle media overlay and button state (prevent double calls)
      if (preventMedia && this.handleMediaOverlay(element, category)) {
        // Media was closed, setActiveButton will be called in setTimeout
        return;
      }
      
      // No media overlay or preventMedia is false - update button states immediately
      this.setActiveButton(category, element);
    });
  }

  // Unified media overlay handling
  handleMediaOverlay(element, category) {
    if (window.simpleMediaOverlay && window.simpleMediaOverlay.isVisible) {
      window.simpleMediaOverlay.hide().then(() => {
        this.setActiveButton(category, element);
      });
      return true;
    }
    return false;
  }

  // Unified button state management
  setActiveButton(category, activeElement) {
    if (!category || !activeElement) return;

    // Special handling for utility buttons (clear, undo) - just flash feedback
    if (category === 'utility') {
      this.addTouchFeedback(activeElement);
      // Flash active state briefly for visual feedback
      activeElement.classList.add('active');
      setTimeout(() => {
        activeElement.classList.remove('active');
      }, 200);
      return;
    }

    // Special handling for color buttons - clear other colors, set this one
    if (category === 'color') {
      document.querySelectorAll('.color-btn').forEach(btn => {
        btn.classList.remove('selected');
      });
      activeElement.classList.add('selected');
      this.activeButtons.set(category, activeElement);
      this.addTouchFeedback(activeElement);
      return;
    }

    // Get selector based on category for regular buttons
    const selectors = {
      'location': '.location-btn',
      'marker': '[id^="marker-"], [id^="map-svg-"]',
      'tool': '[id^="tool-"]', 
      'animation': '[id^="anim-"]',
      'media': '.media-btn',
      'color': '.color-btn',
      'all-tools': '.tool-btn:not(.location-btn)' // Exclude location buttons from general clearing
    };

    const selector = selectors[category] || selectors['all-tools'];

    // Remove all active states for this category
    document.querySelectorAll(selector).forEach(btn => {
      btn.classList.remove('active');
    });

    // Set new active state
    activeElement.classList.add('active');

    // Track the active button for this category  
    this.activeButtons.set(category, activeElement);

    // Visual feedback for touch
    this.addTouchFeedback(activeElement);
  }

  // Add brief visual feedback for touch interactions
  addTouchFeedback(element) {
    element.style.transform = 'scale(0.95)';
    element.style.transition = 'transform 0.1s ease';
    
    setTimeout(() => {
      element.style.transform = '';
      setTimeout(() => {
        element.style.transition = '';
      }, 100);
    }, 100);
  }

  // Remove active states for all buttons
  clearAllActiveStates() {
    document.querySelectorAll('.tool-btn, .location-btn, .media-btn').forEach(btn => {
      btn.classList.remove('active');
    });
    this.activeButtons.clear();
  }

  // Get currently active button for a category
  getActiveButton(category) {
    return this.activeButtons.get(category) || null;
  }

  // Helper function to add optimized touch events (from original app.js)
  addTouchEvent(element, eventType, handler, needsPreventDefault = true) {
    const options = needsPreventDefault ? { passive: false } : { passive: true };
    element.addEventListener(eventType, handler, options);
  }

  // Batch setup for multiple buttons with same pattern
  setupButtonGroup(buttons, baseConfig) {
    buttons.forEach(({ element, specificConfig = {} }) => {
      const config = { ...baseConfig, ...specificConfig };
      this.setupButtonPair(element, config);
    });
  }
}

// Make ButtonManager available globally
window.ButtonManager = ButtonManager;