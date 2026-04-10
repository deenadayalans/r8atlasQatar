// ===== CUSTOM FULLSCREEN MODULE =====
// Simple, robust fullscreen implementation

class CustomFullscreen {
  constructor() {
    this.isFullscreen = false;
    this.button = null;
    this.mapContainer = null;
    this.originalParent = null;
    this.originalStyle = {};
    this.init();
  }

  init() {
    // Wait for DOM to be ready
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => this.setup());
    } else {
      this.setup();
    }
  }

  setup() {
    this.button = document.getElementById('custom-fullscreen-btn');
    this.mapContainer = document.getElementById('map');
    
    if (!this.button) {
      this.createButton();
    }
    
    if (!this.mapContainer) {
      window.logger.error('system', '❌ Map container not found');
      return;
    }

    // Add click event
    this.button.addEventListener('click', () => this.toggle());

    // Listen for browser fullscreen changes
    document.addEventListener('fullscreenchange', () => this.handleNativeFullscreenChange());
    document.addEventListener('webkitfullscreenchange', () => this.handleNativeFullscreenChange());
    document.addEventListener('mozfullscreenchange', () => this.handleNativeFullscreenChange());
    document.addEventListener('MSFullscreenChange', () => this.handleNativeFullscreenChange());
    
    // Store original styles
    this.storeOriginalStyles();
    
    window.logger && window.logger.log('system', '✅ Fullscreen button initialized successfully');
  }

  createButton() {
    this.button = document.createElement('button');
    this.button.id = 'custom-fullscreen-btn';
    this.button.className = 'custom-fullscreen-button';
    this.button.title = 'Toggle Fullscreen';
    this.button.innerHTML = '<span class="fullscreen-icon">⛶</span>';
    
    // Add to body
    document.body.appendChild(this.button);
  }

  storeOriginalStyles() {
    const computed = window.getComputedStyle(this.mapContainer);
    this.originalStyle = {
      position: this.mapContainer.style.position || computed.position,
      top: this.mapContainer.style.top || computed.top,
      left: this.mapContainer.style.left || computed.left,
      width: this.mapContainer.style.width || computed.width,
      height: this.mapContainer.style.height || computed.height,
      zIndex: this.mapContainer.style.zIndex || computed.zIndex
    };
    this.originalParent = this.mapContainer.parentElement;
  }

  toggle() {
    if (this.isFullscreen) {
      this.exitFullscreen();
    } else {
      this.enterFullscreen();
    }
  }

  enterFullscreen() {
    // Use browser's native fullscreen API
    if (this.requestNativeFullscreen()) {
      return;
    }

    // Fallback to pseudo-fullscreen only if native fails
    this.enterPseudoFullscreen();
  }

  exitFullscreen() {
    // Try native browser fullscreen exit first
    if (document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement) {
      if (document.exitFullscreen) {
        document.exitFullscreen().catch(err => {
          console.error('❌ Exit fullscreen failed:', err);
        });
      } else if (document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      } else if (document.mozCancelFullScreen) {
        document.mozCancelFullScreen();
      } else if (document.msExitFullscreen) {
        document.msExitFullscreen();
      }
      return;
    }

    // Fallback to pseudo-fullscreen exit
    this.exitPseudoFullscreen();
  }

  requestNativeFullscreen() {
    // Request fullscreen on the entire document body (like the official plugin)
    const element = document.documentElement; // Use entire page, not just map
    
    if (element.requestFullscreen) {
      element.requestFullscreen().catch(err => {
        console.error('❌ Fullscreen request failed:', err);
      });
      return true;
    } else if (element.webkitRequestFullscreen) {
      element.webkitRequestFullscreen();
      return true;
    } else if (element.msRequestFullscreen) {
      element.msRequestFullscreen();
      return true;
    } else if (element.mozRequestFullScreen) {
      element.mozRequestFullScreen();
      return true;
    }
    return false;
  }

  enterPseudoFullscreen() {
    // Add fullscreen class to body
    document.body.classList.add('fullscreen-mode');
    
    // Store original map styles
    const mapStyle = this.mapContainer.style;
    this.originalMapStyle = {
      position: mapStyle.position,
      top: mapStyle.top,
      left: mapStyle.left,
      width: mapStyle.width,
      height: mapStyle.height,
      zIndex: mapStyle.zIndex,
      background: mapStyle.background
    };
    
    // Apply fullscreen styles to map (100dvh avoids bottom gap vs browser chrome; no black — matches map pane)
    this.mapContainer.style.cssText += `
      position: fixed !important;
      top: 0 !important;
      left: 0 !important;
      right: 0 !important;
      bottom: 0 !important;
      width: 100% !important;
      width: 100vw !important;
      height: 100vh !important;
      height: 100dvh !important;
      min-height: -webkit-fill-available !important;
      z-index: 50000 !important;
      background: #1a1d21 !important;
    `;
    
    // Update button state
    this.button.classList.add('fullscreen-active');
    this.button.title = 'Exit Fullscreen';
    const icon = this.button.querySelector('.fullscreen-icon');
    if (icon) {
      icon.textContent = '✕';
    }
    
    // Update state
    this.isFullscreen = true;
    
    // Trigger map resize
    this.resizeMap();
  }

  exitPseudoFullscreen() {
    // Remove fullscreen classes
    document.body.classList.remove('fullscreen-mode');
    
    // Restore original map styles
    if (this.originalMapStyle) {
      const mapStyle = this.mapContainer.style;
      mapStyle.position = this.originalMapStyle.position || '';
      mapStyle.top = this.originalMapStyle.top || '';
      mapStyle.left = this.originalMapStyle.left || '';
      mapStyle.width = this.originalMapStyle.width || '';
      mapStyle.height = this.originalMapStyle.height || '';
      mapStyle.zIndex = this.originalMapStyle.zIndex || '';
      mapStyle.background = '';
    }
    
    // Update button state
    this.button.classList.remove('fullscreen-active');
    this.button.title = 'Enter Fullscreen';
    const icon = this.button.querySelector('.fullscreen-icon');
    if (icon) {
      icon.textContent = '⛶';
    }
    
    // Update state
    this.isFullscreen = false;
    
    // Trigger map resize
    this.resizeMap();
  }

  handleNativeFullscreenChange() {
    const isNativeFullscreen = !!(
      document.fullscreenElement || 
      document.webkitFullscreenElement || 
      document.mozFullScreenElement || 
      document.msFullscreenElement
    );
    
    if (isNativeFullscreen && !this.isFullscreen) {
      // Entering native fullscreen
      this.isFullscreen = true;
      this.button.classList.add('fullscreen-active');
      this.button.title = 'Exit Fullscreen';
      const icon = this.button.querySelector('.fullscreen-icon');
      if (icon) {
        icon.textContent = '✕';
      }
      this.resizeMap();
    } else if (!isNativeFullscreen && this.isFullscreen) {
      // Exiting native fullscreen
      this.isFullscreen = false;
      this.button.classList.remove('fullscreen-active');
      this.button.title = 'Enter Fullscreen';
      const icon = this.button.querySelector('.fullscreen-icon');
      if (icon) {
        icon.textContent = '⛶';
      }
      this.resizeMap();
    }
  }

  resizeMap() {
    // Trigger Leaflet map resize
    setTimeout(() => {
      if (window.app && window.app.mapCore && window.app.mapCore.map) {
        window.app.mapCore.map.invalidateSize();
      }
    }, 100);
  }
}

// Initialize custom fullscreen
window.customFullscreen = new CustomFullscreen();