// ===== SIMPLE MEDIA OVERLAY =====
// Clean, full-screen media display - SIMPLIFIED APPROACH

function touchMediaSrcWithCacheBust(src) {
  if (src == null || typeof src !== 'string') return src;
  if (src.indexOf('blob:') === 0 || src.indexOf('data:') === 0) return src;
  var q = src.indexOf('?') >= 0 ? '&' : '?';
  return src + q + 't=' + Date.now();
}

class SimpleMediaOverlay {
  constructor() {
    this.overlay = null;
    this.isVisible = false;
    /** Revoked when closing media or opening a non-blob URL. */
    this._activeBlobUrl = null;
    this.drawingCanvas = null;
    this.currentMedia = { type: null, src: null };
    this.currentVideo = null;
    this.currentVideoControls = null;
    this.drawingStrokes = []; // Array to store individual stroke paths for undo
    this.currentStroke = []; // Current stroke being drawn
    this.isOperationInProgress = false; // Lock to prevent rapid clicks
    this.isCrossfading = false; // Lock to prevent multiple crossfades
    this.crossfadeCleanupTimer = null; // Timer for cleanup operations
    this._drawingResizeHandler = null;
    this._drawingFullscreenHandler = null;
  }

  revokeActiveBlobUrl() {
    if (this._activeBlobUrl) {
      try { URL.revokeObjectURL(this._activeBlobUrl); } catch (_) {}
      this._activeBlobUrl = null;
    }
  }

  /** Called from MediaManager when a new object URL is used for local IndexedDB media. */
  setActiveBlobUrl(url) {
    if (this._activeBlobUrl && this._activeBlobUrl !== url) {
      try { URL.revokeObjectURL(this._activeBlobUrl); } catch (_) {}
    }
    this._activeBlobUrl = url || null;
  }

  show(type, src) {
    return new Promise((resolve, reject) => {
      try {
        var srcStr = typeof src === 'string' ? src : '';
        if (!srcStr || srcStr.indexOf('blob:') !== 0) {
          this.revokeActiveBlobUrl();
        }

        // Prevent rapid clicks during operations
        if (this.isOperationInProgress) {
          window.logger && window.logger.log('⚠️ Operation already in progress, ignoring call', 'media');
          resolve();
          return;
        }
        
        this.isOperationInProgress = true;
        
        // Check if trying to show the same media
        if (this.isVisible && this.currentMedia.type === type && this.currentMedia.src === src) {
          window.logger && window.logger.log('📺 Same media already visible, no action needed', 'media');
          this.isOperationInProgress = false;
          resolve();
          return;
        }
        
        if (this.isVisible) {
          window.logger && window.logger.log(`📺 Media is visible, switching from ${this.currentMedia.type}:${this.currentMedia.src} to ${type}:${src}`, 'media');
          this.switchMedia(type, src).then(() => {
            this.isOperationInProgress = false;
            resolve();
          }).catch((error) => {
            this.isOperationInProgress = false;
            reject(error);
          });
          return;
        }
        
        // Store previous media to check if we're switching
        const previousMedia = this.currentMedia;
        this.currentMedia = { type, src };
        this.createOverlay();
        
        // Only clear drawings if switching to different media, not on initial open
        if (this.isVisible && previousMedia && (previousMedia.type !== type || previousMedia.src !== src)) {
          this.clearDrawing();
        }
        
        // CRITICAL: Always load fresh media content, even if overlay exists
        this.loadMedia(type, src);
        
        this.fadeIn().then(() => {
          // Set visibility to true AFTER fadeIn completes
          this.isVisible = true;
          
          // SELECTIVE: Dim non-essential buttons but don't interfere with tool system
          this.disableNonEssentialButtons();
          // Activate draw tool for media telestration
          this.activateDrawTool();
          
          // Mark that initial activation is complete
          this.initialActivationDone = true;
          
          this.isOperationInProgress = false;
          resolve();
        }).catch((error) => {
          this.isOperationInProgress = false;
          reject(error);
        });
      } catch (error) {
        this.isOperationInProgress = false;
        reject(error);
      }
    });
  }

  async switchMedia(type, src) {
    // Prevent multiple simultaneous crossfades
    if (this.isCrossfading) {
      window.logger && window.logger.log('⚠️ Crossfade already in progress, ignoring switch', 'media');
      return;
    }
    
    this.isCrossfading = true;
    
    try {
      // Update media info
      this.currentMedia = { type, src };
      
      // Clear drawings before transition
      this.clearDrawing();
      
      // Reset activation flag for this crossfade cycle
      this.initialActivationDone = false;
      
      // Perform smooth crossfade
      await this.performCrossfade(type, src);
      
      // Re-setup canvas for new media - no button state changes during crossfade
      this.setupDrawing();
    } finally {
      this.isCrossfading = false;
    }
  }

  createOverlay() {
    if (this.overlay) {
      // CRITICAL: When overlay exists, ensure media container is completely clean
      const mediaContainer = this.overlay.querySelector('.media-container .media-content');
      if (mediaContainer) {
        mediaContainer.innerHTML = '';
      }
      return;
    }

    this.overlay = document.createElement('div');
    this.overlay.className = 'simple-media-overlay';
    this.overlay.innerHTML = `
      <div class="media-container">
        <div class="media-content"></div>
      </div>
      <canvas class="drawing-canvas"></canvas>
    `;

    document.body.appendChild(this.overlay);
    this.setupDrawing();
  }

  loadMedia(type, src) {
    const container = this.overlay.querySelector('.media-content');
    container.innerHTML = '';

    if (type === 'image') {
      const img = document.createElement('img');
      img.className = 'media-image';
      img.src = touchMediaSrcWithCacheBust(src);
      img.onerror = () => {
        img.src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="100%" height="100%" fill="%23333"/><text x="50%" y="50%" text-anchor="middle" fill="white" font-size="24">Image not found</text></svg>';
      };
      container.appendChild(img);
    } else if (type === 'video') {
      const video = document.createElement('video');
      video.className = 'media-video';
      video.src = touchMediaSrcWithCacheBust(src);
      video.controls = false; // Hide default controls - we'll add custom ones
      video.autoplay = false; // No auto-play as requested
      video.muted = false;    // Allow sound since no autoplay
      video.loop = false;
      video.onerror = () => {
        container.innerHTML = '<div class="error-message">Video not found</div>';
      };
      
      // Create custom video controls container
      const videoWrapper = document.createElement('div');
      videoWrapper.className = 'custom-video-wrapper';
      
      // Create custom controls
      const customControls = document.createElement('div');
      customControls.className = 'custom-video-controls';
      customControls.innerHTML = `
        ${this.createPlayPauseButton()}
        <input type="range" class="custom-progress" id="custom-progress" value="0" min="0" max="100">
      `;
      
      videoWrapper.appendChild(video);
      videoWrapper.appendChild(customControls);
      container.appendChild(videoWrapper);
      
      this.currentVideo = video;
      this.setupCustomVideoControls(video, customControls);
    }
  }

  // ===== MEDIA CONTROL ICON FUNCTIONS =====
  getPlayIcon() {
    return `<svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor">
      <polygon points="4,2 4,14 12,8"></polygon>
    </svg>`;
  }

  getPauseIcon() {
    return `<svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor">
      <rect x="4" y="2" width="3" height="12"></rect>
      <rect x="9" y="2" width="3" height="12"></rect>
    </svg>`;
  }

  createPlayPauseButton() {
    return `<button class="custom-play-btn" id="custom-play-pause">
      ${this.getPlayIcon()}
    </button>`;
  }

  setupDrawing() {
    // CRITICAL: Clean up existing event handlers before setting up new ones
    this.cleanupDrawingEvents();
    
    const canvas = this.overlay.querySelector('.drawing-canvas');
    this.drawingCanvas = canvas;
    const ctx = canvas.getContext('2d');

    // Set canvas size to match actual media dimensions
    const updateCanvasSize = () => {
      // Check if overlay still exists (it might be null if media was closed)
      if (!this.overlay) {
        return;
      }
      
      const mediaContainer = this.overlay.querySelector('.media-container');
      const mediaElement = mediaContainer ? mediaContainer.querySelector('.media-image, .media-video') : null;
      
      if (mediaElement) {
        // Get the actual rendered dimensions of the media element
        const mediaRect = mediaElement.getBoundingClientRect();
        const overlayRect = this.overlay.getBoundingClientRect();
        
        // Set canvas to match media element size and position relative to overlay
        canvas.width = mediaRect.width;
        canvas.height = mediaRect.height;
        canvas.style.width = mediaRect.width + 'px';
        canvas.style.height = mediaRect.height + 'px';
        canvas.style.left = (mediaRect.left - overlayRect.left) + 'px';
        canvas.style.top = (mediaRect.top - overlayRect.top) + 'px';
        
        window.logger && window.logger.log('📏 Canvas positioned over media:', 'media', {
          width: canvas.width,
          height: canvas.height,
          left: canvas.style.left,
          top: canvas.style.top
        });
      } else {
        // Fallback to container size if no media element found
        canvas.width = window.innerWidth;
        canvas.height = window.innerHeight;
        canvas.style.width = '100%';
        canvas.style.height = '100%';
        canvas.style.left = '0px';
        canvas.style.top = '0px';
      }
    };
    
    // Update canvas size after media loads (with delay for rendering)
    setTimeout(updateCanvasSize, 200);
    
    // Update canvas size when screen changes
    this._drawingResizeHandler = () => setTimeout(updateCanvasSize, 100);
    this._drawingFullscreenHandler = () => setTimeout(updateCanvasSize, 100);
    window.addEventListener('resize', this._drawingResizeHandler);
    document.addEventListener('fullscreenchange', this._drawingFullscreenHandler);

    let drawing = false;
    let lastX = 0;
    let lastY = 0;

    const startDrawing = (e) => {
      if (!this.isVisible) return;
      
      // CRITICAL: Only handle events if they're within the media overlay
      const target = e.target || document.elementFromPoint(e.clientX, e.clientY);
      if (!target.closest('.simple-media-overlay')) {
        return; // Click is outside media overlay, let other systems handle it
      }
      
      // Check if click is on video controls first
      if (target && (target.closest('.custom-video-controls') || 
          target.classList.contains('custom-play-btn') || 
          target.classList.contains('custom-progress'))) {
        return; // Don't draw on video controls
      }
      
      // Check if click is in the control panel area (bottom center)
      const controlsArea = document.querySelector('.custom-video-controls');
      if (controlsArea) {
        const controlsRect = controlsArea.getBoundingClientRect();
        if (e.clientX >= controlsRect.left && e.clientX <= controlsRect.right &&
            e.clientY >= controlsRect.top && e.clientY <= controlsRect.bottom) {
          return; // Don't draw in controls area
        }
      }
      
      // Only allow drawing if click is within the canvas bounds
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX;
      const y = e.clientY;
      
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) {
        return; // Click is outside media area, don't start drawing
      }
      
      // Enable canvas for drawing
      canvas.style.pointerEvents = 'auto';
      canvas.classList.add('drawing-active');
      
      drawing = true;
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;
      lastX = (x - rect.left) * scaleX;
      lastY = (y - rect.top) * scaleY;
      
      // Start new stroke for undo functionality
      this.currentStroke = [{ x: lastX, y: lastY }];
    };

    const draw = (e) => {
      if (!drawing) return;
      
      // Check if drawing would go through control area
      const controlsArea = document.querySelector('.custom-video-controls');
      if (controlsArea) {
        const controlsRect = controlsArea.getBoundingClientRect();
        if (e.clientX >= controlsRect.left && e.clientX <= controlsRect.right &&
            e.clientY >= controlsRect.top && e.clientY <= controlsRect.bottom) {
          return; // Skip drawing in controls area
        }
      }
      
      // Get proper coordinates accounting for canvas position and scaling
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;
      const currentX = (e.clientX - rect.left) * scaleX;
      const currentY = (e.clientY - rect.top) * scaleY;

      ctx.strokeStyle = '#ff0000'; // Red telestration lines
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(lastX, lastY);
      ctx.lineTo(currentX, currentY);
      ctx.stroke();

      // Record point for undo functionality
      this.currentStroke.push({ x: currentX, y: currentY });

      lastX = currentX;
      lastY = currentY;
    };

    const stopDrawing = () => {
      if (drawing && this.currentStroke.length > 1) {
        // Save completed stroke for undo functionality
        this.drawingStrokes.push([...this.currentStroke]);
        window.logger && window.logger.log(`📝 Stroke completed. Total strokes: ${this.drawingStrokes.length}`, 'media');
      }
      
      drawing = false;
      this.currentStroke = [];
      // Disable pointer events when not drawing to allow control clicks
      canvas.style.pointerEvents = 'none';
      canvas.classList.remove('drawing-active');
    };

    // Store mouse handlers for cleanup
    this.mouseHandlers = {
      down: startDrawing,
      move: draw,
      up: stopDrawing
    };

    // Use document-level events but only when media overlay is visible and active
    document.addEventListener('mousedown', startDrawing);
    document.addEventListener('mousemove', draw);
    document.addEventListener('mouseup', stopDrawing);

    // Touch support - use document-level events like mouse for consistency
    const handleTouchStart = (e) => {
      if (!this.isVisible) return;
      
      const touch = e.touches[0];
      
      // CRITICAL: Only handle touch events if they're within the media overlay
      const target = document.elementFromPoint(touch.clientX, touch.clientY);
      if (!target || !target.closest('.simple-media-overlay')) {
        return; // Touch is outside media overlay, let other systems handle it
      }
      
      // Check if touching a button or control element - don't interfere
      if (target && (
          target.closest('.custom-video-controls') || 
          target.classList.contains('custom-play-btn') || 
          target.classList.contains('custom-progress') ||
          target.closest('#broadcast-toolbar') ||
          target.closest('.tool-btn') ||
          target.id === 'undo-last' ||
          target.id === 'clear-all'
      )) {
        return; // Let button events work normally
      }
      
      // Only prevent default if we're going to start drawing
      const syntheticEvent = { 
        clientX: touch.clientX, 
        clientY: touch.clientY 
      };
      
      // Check if this would start drawing (same logic as startDrawing)
      const rect = canvas.getBoundingClientRect();
      if (touch.clientX >= rect.left && touch.clientX <= rect.right && 
          touch.clientY >= rect.top && touch.clientY <= rect.bottom) {
        e.preventDefault(); // Only prevent default if we're starting to draw
        startDrawing(syntheticEvent);
      }
    };

    const handleTouchMove = (e) => {
      if (!this.isVisible || !drawing) return;
      
      e.preventDefault(); // Only prevent when actually drawing
      const touch = e.touches[0];
      const syntheticEvent = { 
        clientX: touch.clientX, 
        clientY: touch.clientY 
      };
      draw(syntheticEvent);
    };

    const handleTouchEnd = (e) => {
      if (!this.isVisible) return;
      
      if (drawing) {
        e.preventDefault(); // Only prevent when we were drawing
      }
      stopDrawing();
    };

    // Store handlers for cleanup
    this.touchHandlers = {
      start: handleTouchStart,
      move: handleTouchMove,
      end: handleTouchEnd
    };

    // Use document-level touch events but only when media overlay is visible and active
    document.addEventListener('touchstart', handleTouchStart, { passive: false });
    document.addEventListener('touchmove', handleTouchMove, { passive: false });
    document.addEventListener('touchend', handleTouchEnd, { passive: false });
  }

  createControlMask(canvas, ctx) {
    // Create a clipping path that excludes the control area
    const controlsArea = document.querySelector('.custom-video-controls');
    if (!controlsArea) return;
    
    const canvasRect = canvas.getBoundingClientRect();
    const controlsRect = controlsArea.getBoundingClientRect();
    
    // Calculate control area relative to canvas
    const controlX = controlsRect.left - canvasRect.left;
    const controlY = controlsRect.top - canvasRect.top;
    const controlWidth = controlsRect.width;
    const controlHeight = controlsRect.height;
    
    // Scale to canvas coordinates
    const scaleX = canvas.width / canvasRect.width;
    const scaleY = canvas.height / canvasRect.height;
    
    const scaledControlX = controlX * scaleX;
    const scaledControlY = controlY * scaleY;
    const scaledControlWidth = controlWidth * scaleX;
    const scaledControlHeight = controlHeight * scaleY;
    
    // Store control area bounds for later use
    this.controlArea = {
      x: scaledControlX,
      y: scaledControlY,
      width: scaledControlWidth,
      height: scaledControlHeight
    };
    
    window.logger && window.logger.log('🎭 Control mask area:', 'media', this.controlArea);
  }

  applyControlMask(canvas) {
    const controlsArea = document.querySelector('.custom-video-controls');
    if (!controlsArea) {
      // No controls, remove any existing mask
      canvas.style.clipPath = 'none';
      return;
    }
    
    const canvasRect = canvas.getBoundingClientRect();
    const controlsRect = controlsArea.getBoundingClientRect();
    
    // Calculate control area as percentage of canvas
    const controlX = ((controlsRect.left - canvasRect.left) / canvasRect.width) * 100;
    const controlY = ((controlsRect.top - canvasRect.top) / canvasRect.height) * 100;
    const controlWidth = (controlsRect.width / canvasRect.width) * 100;
    const controlHeight = (controlsRect.height / canvasRect.height) * 100;
    
    // Create a simple rectangular inset that cuts out the control area
    const maskInset = `inset(0 0 ${100 - controlY - controlHeight}% 0), inset(${controlY + controlHeight}% 0 0 0)`;
    
    canvas.style.clipPath = maskInset;
    window.logger && window.logger.log('🎭 Applied simple mask - Control area:', 'media', { controlX, controlY, controlWidth, controlHeight });
  }

  fadeIn() {
    return new Promise((resolve) => {
      window.logger && window.logger.log('📺 Starting fadeIn...', 'media');
      try {
        document.body.classList.add('simple-media-active');
      } catch (_) {}
      this.overlay.style.display = 'flex';
      // Remove direct opacity setting - let CSS transition handle it
      this.overlay.classList.add('fade-in');
      
      // Wait for CSS transition to complete (same as closing)
      setTimeout(() => {
        window.logger && window.logger.log('📺 FadeIn complete (with CSS transition)', 'media');
        resolve();
      }, 300);
    });
  }

  /**
   * @param {{ skipActivatePanTool?: boolean }} [options]
   * @returns {Promise<void>}
   */
  hide(options = {}) {
    if (!this.overlay) {
      this.isVisible = false;
      try {
        document.body.classList.remove('simple-media-active');
      } catch (_) {}
      return Promise.resolve();
    }
    if (this.isOperationInProgress) {
      window.logger && window.logger.log('⚠️ Hide ignored - operation already in progress', 'media');
      return Promise.resolve();
    }

    window.logger && window.logger.log('media', '🔴 HIDE() called - Media being hidden');

    this.isOperationInProgress = true;

    if (this.crossfadeCleanupTimer) {
      clearTimeout(this.crossfadeCleanupTimer);
      this.crossfadeCleanupTimer = null;
    }
    this.isCrossfading = false;

    this.isVisible = false;

    this.overlay.classList.remove('fade-in');

    return new Promise((resolve) => {
      setTimeout(() => {
        try {
          if (this.overlay && this.overlay.parentNode) {
            this.overlay.parentNode.removeChild(this.overlay);
          }
          this.overlay = null;

          this.clearDrawing();
          this.cleanupDrawingEvents();
          this.drawingStrokes = [];
          this.currentStroke = [];

          if (window.currentActiveMediaButton) {
            window.currentActiveMediaButton.classList.remove('active');
            window.currentActiveMediaButton = null;
          }

          this.currentMedia = { type: null, src: null };
          this.revokeActiveBlobUrl();

          this.enableAllButtons();

          if (!options.skipActivatePanTool) {
            this.activatePanTool();
            window.logger && window.logger.log('📱 Media closed - pan tool activated', 'media');
          }

          if (window.app && window.app.animationSystem) {
            window.app.animationSystem.setAnimationType(null);
          }

          if (window.app && typeof window.app._refreshSlotIndicators === 'function') {
            window.app._refreshSlotIndicators();
          }
        } finally {
          try {
            document.body.classList.remove('simple-media-active');
          } catch (_) {}
          this.isOperationInProgress = false;
          resolve();
        }
      }, 300);
    });
  }

  clearDrawing() {
    if (this.drawingCanvas) {
      const ctx = this.drawingCanvas.getContext('2d');
      ctx.clearRect(0, 0, this.drawingCanvas.width, this.drawingCanvas.height);
      // Clear stroke history when clearing all
      this.drawingStrokes = [];
      this.currentStroke = [];
    }
  }

  undoLastStroke() {
    if (this.drawingStrokes.length === 0) {
      window.logger && window.logger.log('↶ No strokes to undo in media', 'media');
      return;
    }

    // Remove the last stroke
    const removedStroke = this.drawingStrokes.pop();
    window.logger && window.logger.log('↶ Undoing media stroke, remaining:', 'media', this.drawingStrokes.length);

    // Redraw all remaining strokes
    this.redrawAllStrokes();
  }

  redrawAllStrokes() {
    if (!this.drawingCanvas) return;

    const ctx = this.drawingCanvas.getContext('2d');
    // Clear canvas
    ctx.clearRect(0, 0, this.drawingCanvas.width, this.drawingCanvas.height);

    // Redraw all strokes
    ctx.strokeStyle = '#ff0000'; // Red telestration lines
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';

    this.drawingStrokes.forEach(stroke => {
      if (stroke.length > 1) {
        ctx.beginPath();
        ctx.moveTo(stroke[0].x, stroke[0].y);
        
        for (let i = 1; i < stroke.length; i++) {
          ctx.lineTo(stroke[i].x, stroke[i].y);
        }
        
        ctx.stroke();
      }
    });
  }

  // ===== EVENT CLEANUP SYSTEM =====
  
  cleanupDrawingEvents() {
    // Remove existing document-level event handlers to prevent duplicates
    if (this.mouseHandlers) {
      document.removeEventListener('mousedown', this.mouseHandlers.down);
      document.removeEventListener('mousemove', this.mouseHandlers.move);
      document.removeEventListener('mouseup', this.mouseHandlers.up);
      this.mouseHandlers = null;
    }
    
    if (this.touchHandlers) {
      document.removeEventListener('touchstart', this.touchHandlers.start);
      document.removeEventListener('touchmove', this.touchHandlers.move);
      document.removeEventListener('touchend', this.touchHandlers.end);
      this.touchHandlers = null;
    }

    if (this._drawingResizeHandler) {
      window.removeEventListener('resize', this._drawingResizeHandler);
      this._drawingResizeHandler = null;
    }
    if (this._drawingFullscreenHandler) {
      document.removeEventListener('fullscreenchange', this._drawingFullscreenHandler);
      this._drawingFullscreenHandler = null;
    }
    
    // Reset drawing state to prevent corruption
    this.currentStroke = [];
    
    window.logger && window.logger.log('🧹 Drawing event handlers cleaned up', 'media');
  }

  // ===== CROSSFADE TRANSITION SYSTEM =====
  
  async performCrossfade(type, src) {
    const mediaContainer = this.overlay.querySelector('.media-container');
    const mediaContent = mediaContainer.querySelector('.media-content');
    // Only select direct children to avoid finding nested video elements inside wrappers
    const currentElement = Array.from(mediaContent.children).find(el => 
      el.tagName === 'IMG' || el.classList.contains('custom-video-wrapper') || el.classList.contains('error-message')
    );
    
    // Cancel any pending cleanup from previous crossfade
    if (this.crossfadeCleanupTimer) {
      clearTimeout(this.crossfadeCleanupTimer);
      this.crossfadeCleanupTimer = null;
    }
    
    try {
      // Create new media element
      const newElement = await this.createNewMediaElement(type, src);
      
      if (currentElement) {
        // Position new element behind current element using CSS classes
        newElement.style.opacity = '0';
        newElement.style.position = 'absolute';
        newElement.style.top = '50%';
        newElement.style.left = '50%';
        newElement.style.transform = 'translate(-50%, -50%)';
        newElement.style.transition = 'opacity 0.3s ease-in';
        
        // Add new element to container
        mediaContent.appendChild(newElement);
        
        // Set up old element for fade out - preserve its original positioning
        currentElement.style.transition = 'opacity 0.3s ease-in';
        
        // Force browser to acknowledge the setup
        newElement.offsetHeight;
        currentElement.offsetHeight;
        
        // Start simultaneous crossfade
        currentElement.style.opacity = '0';
        newElement.style.opacity = '1';
        
        // Remove old element after fade completes
        this.crossfadeCleanupTimer = setTimeout(() => {
          if (currentElement && currentElement.parentNode) {
            currentElement.parentNode.removeChild(currentElement);
          }
          // Reset new element to normal positioning (let CSS classes take over)
          newElement.style.position = '';
          newElement.style.top = '';
          newElement.style.left = '';
          newElement.style.transform = '';
          newElement.style.transition = '';
          this.crossfadeCleanupTimer = null;
        }, 300);
        
      } else {
        // No current element, just add new one directly
        newElement.style.opacity = '1';
        mediaContent.appendChild(newElement);
      }
      
    } catch (error) {
      window.logger.error('media', 'Crossfade failed:', error);
      // Fallback to regular switch if crossfade fails
      this.switchMedia(type, src);
    }
  }
  
  createNewMediaElement(type, src) {
    return new Promise((resolve) => {
      if (type === 'image') {
        const img = document.createElement('img');
        img.className = 'media-image';
        img.src = touchMediaSrcWithCacheBust(src);
        
        img.onerror = () => {
          img.src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="100%" height="100%" fill="%23333"/><text x="50%" y="50%" text-anchor="middle" fill="white" font-size="24">Image not found</text></svg>';
        };
        
        if (img.complete) {
          resolve(img);
        } else {
          img.onload = () => resolve(img);
          img.onerror = () => resolve(img);
        }
      } else if (type === 'video') {
        const video = document.createElement('video');
        video.src = touchMediaSrcWithCacheBust(src);
        video.controls = false;
        video.autoplay = false;
        video.muted = false;
        video.loop = false;
        
        const videoWrapper = document.createElement('div');
        videoWrapper.className = 'custom-video-wrapper';
        
        video.className = 'media-video';
        
        const customControls = document.createElement('div');
        customControls.className = 'custom-video-controls';
        customControls.innerHTML = `
          ${this.createPlayPauseButton()}
          <input type="range" class="custom-progress" id="custom-progress" value="0" min="0" max="100">
        `;
        
        videoWrapper.appendChild(video);
        videoWrapper.appendChild(customControls);
        
        this.currentVideo = video;
        this.setupCustomVideoControls(video, customControls);
        
        video.onerror = () => {
          videoWrapper.innerHTML = '<div class="error-message">Video not found</div>';
        };
        
        // Resolve immediately for broadcast-quality smooth transitions
        // Video loads silently in background - no visual indicators
        resolve(videoWrapper);
        
        // Silent background loading - for debugging only
        video.addEventListener('loadeddata', () => {
          window.logger && window.logger.log('📹 Video data loaded (silent)', 'media');
        }, { once: true });
        
        video.addEventListener('canplay', () => {
          window.logger && window.logger.log('📹 Video ready to play (silent)', 'media');
        }, { once: true });
      }
    });
  }

  // Smart button management - only keep essential tools for media mode
  disableNonEssentialButtons() {
    window.logger && window.logger.log('🔒 Disabling non-essential buttons for media mode', 'media');
    
    // Disable marker buttons completely
    document.querySelectorAll('.tool-btn[id^="marker-"]').forEach(btn => {
      btn.style.opacity = '0.3';
      btn.style.pointerEvents = 'none';
      btn.classList.add('media-dimmed');
    });
    
    // Disable animation buttons completely
    document.querySelectorAll('.tool-btn[id^="anim-"]').forEach(btn => {
      btn.style.opacity = '0.3';  
      btn.style.pointerEvents = 'none';
      btn.classList.add('media-dimmed');
    });
    
    // Disable navigation, arrow, ruler, region completely
    document.querySelectorAll('#tool-navigate, #tool-arrow, #tool-region, #tool-ruler, #tool-polyregion, #tool-patharrow').forEach(btn => {
      btn.style.opacity = '0.3';
      btn.style.pointerEvents = 'none';
      btn.classList.add('media-dimmed');
    });
    
    // Keep telestration (draw) button visible but non-clickable, undo and clear fully functional
    document.querySelectorAll('#tool-draw').forEach(btn => {
      btn.style.opacity = '1';
      btn.style.pointerEvents = 'none';
      btn.classList.remove('media-dimmed');
    });
    
    document.querySelectorAll('#undo-btn, #clear-all').forEach(btn => {
      btn.style.opacity = '1';
      btn.style.pointerEvents = 'auto';
      btn.classList.remove('media-dimmed');
    });
    
    // Preset slots stay clickable (tap = close media + load scene) but look inactive — same as .active
    document.querySelectorAll('.location-btn').forEach(btn => {
      btn.style.opacity = '1';
      btn.style.pointerEvents = 'auto';
      btn.classList.remove('media-dimmed', 'active', 'loc-btn--active');
    });
    
    // Keep media buttons fully visible and preserve their active states
    document.querySelectorAll('.tool-btn[id^="img"], .tool-btn[id^="vid"], .media-btn').forEach(btn => {
      btn.style.opacity = '1';
      btn.style.pointerEvents = 'auto';
      btn.classList.remove('media-dimmed');
    });

    this._setToolbarZoomHidden(true);
  }

  /** Hide/show floating +/- zoom chip next to the toolbar while fullscreen media is up */
  _setToolbarZoomHidden(hidden) {
    const el = document.getElementById('zoom-controls');
    if (!el) return;
    if (hidden) {
      el.style.display = 'none';
    } else {
      el.style.removeProperty('display');
    }
  }

  activateDrawTool() {
    // Auto-activate draw tool when media opens
    if (window.app && window.app.telestrationTools) {
      window.logger && window.logger.log('🎨 Auto-activating draw tool for media telestration', 'media');
      window.logger && window.logger.log('📱 Current active media button:', 'media', window.currentActiveMediaButton?.id);
      window.app.telestrationTools.setTool('draw');
      
      // Clear all active states except the currently active media button
      document.querySelectorAll('.tool-btn').forEach(btn => {
        if (btn !== window.currentActiveMediaButton) {
          btn.classList.remove('active');
          if (btn.classList.contains('location-btn')) {
            btn.classList.remove('loc-btn--active');
          }
        }
      });
      
      // Ensure media button stays active
      if (window.currentActiveMediaButton) {
        window.currentActiveMediaButton.classList.add('active');
        window.logger && window.logger.log('✅ Preserved media button active state:', 'media', window.currentActiveMediaButton.id);
      }
      
      const drawButton = document.getElementById('tool-draw');
      if (drawButton) {
        drawButton.classList.add('active');
      }
    }
  }

  activatePanTool() {
    // Activate pan/navigation tool when media closes
    if (window.app && window.app.telestrationTools) {
      window.logger && window.logger.log('🗺️ Activating pan tool after media close', 'media');
      window.app.telestrationTools.setTool('navigate');
      
      // Clear all tool button active states
      document.querySelectorAll('.tool-btn').forEach(btn => {
        btn.classList.remove('active');
      });
      
      // Activate navigation button
      const navButton = document.getElementById('tool-navigate');
      if (navButton) {
        navButton.classList.add('active');
        window.logger && window.logger.log('✅ Pan tool activated', 'media');
      }
    }
  }

  updateMediaButtonStates() {
    // Update ONLY media button states during crossfade (don't touch telestration tools)
    // Clear old active states from ALL media buttons first
    document.querySelectorAll('.tool-btn').forEach(btn => {
      // Only remove active from media buttons (img, vid), not telestration tools
      if (btn.id && (btn.id.startsWith('img') || btn.id.startsWith('vid') || btn.id.startsWith('limg') || btn.id.startsWith('lvid') || btn.id.startsWith('eimg') || btn.id.startsWith('evid'))) {
        btn.classList.remove('active');
      }
    });
    
    // Set ONLY the current media button as active
    if (window.currentActiveMediaButton) {
      window.currentActiveMediaButton.classList.add('active');
    }
    
    // ALWAYS ensure draw tool stays active during media operations
    const drawButton = document.getElementById('tool-draw');
    if (drawButton && this.isVisible) {
      drawButton.classList.add('active');
    }
  }

  returnToNavigationMode() {
    // Return to navigation mode when media closes
    if (window.app && window.app.telestrationTools) {
      window.logger && window.logger.log('🧭 Returning to navigation mode after media close', 'media');
      window.app.telestrationTools.setTool('navigate');
      
      // Ensure navigation button shows as active and draw is deactivated (preserve location button states)
      document.querySelectorAll('.tool-btn:not(.location-btn)').forEach(btn => btn.classList.remove('active'));
      const navButton = document.getElementById('tool-navigate');
      if (navButton) {
        navButton.classList.add('active');
      }
    }
  }

  enableAllButtons() {
    window.logger && window.logger.log('🔓 Restoring all buttons to full visibility and functionality after media close', 'media');
    
    // Restore all buttons to full opacity and remove dimmed class
    // EXCEPT color picker buttons - they have their own opacity management
    document.querySelectorAll('button').forEach(btn => {
      // Skip color picker buttons to preserve their CSS-based opacity states
      if (!btn.classList.contains('color-btn')) {
        btn.style.opacity = '1';
        btn.style.pointerEvents = 'auto';
        btn.classList.remove('media-dimmed');
      }
    });

    this._setToolbarZoomHidden(false);
    if (window.app && typeof window.app.updateZoomControlsPosition === 'function') {
      try {
        window.app.updateZoomControlsPosition();
      } catch (_) {}
    }
  }
  setupCustomVideoControls(video, controlsContainer) {
    const playBtn = controlsContainer.querySelector('.custom-play-btn');
    const progressBar = controlsContainer.querySelector('.custom-progress');
    
    // Play/Pause functionality
    playBtn.addEventListener('click', () => {
      if (video.paused) {
        video.play();
        playBtn.innerHTML = this.getPauseIcon();
        playBtn.classList.add('paused'); // Add selected state
      } else {
        video.pause();
        playBtn.innerHTML = this.getPlayIcon();
        playBtn.classList.remove('paused'); // Remove selected state
      }
    });
    
    // Smooth progress bar updates using requestAnimationFrame
    let animationId = null;
    
    const updateProgressSmooth = () => {
      if (video.duration && !video.paused) {
        const progress = (video.currentTime / video.duration) * 100;
        progressBar.value = progress;
        progressBar.style.setProperty('--progress', `${progress}%`);
        // Continue smooth animation while playing
        animationId = requestAnimationFrame(updateProgressSmooth);
      }
    };
    
    // Start/stop smooth updates based on play state
    video.addEventListener('play', () => {
      if (animationId) cancelAnimationFrame(animationId);
      updateProgressSmooth();
    });
    
    video.addEventListener('pause', () => {
      if (animationId) {
        cancelAnimationFrame(animationId);
        animationId = null;
      }
    });
    
    // Fallback timeupdate for when video is paused
    video.addEventListener('timeupdate', () => {
      if (video.paused && video.duration) {
        const progress = (video.currentTime / video.duration) * 100;
        progressBar.value = progress;
        progressBar.style.setProperty('--progress', `${progress}%`);
      }
    });
    
    // Seek functionality
    progressBar.addEventListener('input', () => {
      if (video.duration) {
        const seekTime = (progressBar.value / 100) * video.duration;
        video.currentTime = seekTime;
        // Update visual progress for immediate feedback
        progressBar.style.setProperty('--progress', `${progressBar.value}%`);
      }
    });
    
    // Reset play button when video ends
    video.addEventListener('ended', () => {
      playBtn.innerHTML = this.getPlayIcon();
      playBtn.classList.remove('paused'); // Remove selected state when video ends
      progressBar.value = 0;
    });
  }

  // ===== SMOOTH TRANSITION METHODS =====
  
  showLoadingState() {
    if (!this.overlay) return;
    
    // Create loading spinner if it doesn't exist
    let spinner = this.overlay.querySelector('.loading-spinner');
    if (!spinner) {
      spinner = document.createElement('div');
      spinner.className = 'loading-spinner';
      spinner.innerHTML = '<div class="spinner-circle"></div>';
      this.overlay.appendChild(spinner);
    }
    
    spinner.style.display = 'flex';
    spinner.style.opacity = '1';
  }
  
  hideLoadingState() {
    if (!this.overlay) return;
    
    const spinner = this.overlay.querySelector('.loading-spinner');
    if (spinner) {
      spinner.style.opacity = '0';
      setTimeout(() => {
        spinner.style.display = 'none';
      }, 200);
    }
  }
  
  fadeOutContent() {
    return new Promise((resolve) => {
      const mediaContainer = this.overlay.querySelector('.media-container');
      if (mediaContainer) {
        mediaContainer.style.transition = 'opacity 0.15s ease';
        mediaContainer.style.opacity = '0';
        setTimeout(resolve, 150);
      } else {
        resolve();
      }
    });
  }
  
  fadeInContent() {
    return new Promise((resolve) => {
      const mediaContainer = this.overlay.querySelector('.media-container');
      if (mediaContainer) {
        mediaContainer.style.transition = 'opacity 0.2s ease';
        mediaContainer.style.opacity = '1';
        setTimeout(resolve, 200);
      } else {
        resolve();
      }
    });
  }
  
  waitForMediaLoad() {
    return new Promise((resolve) => {
      const mediaElement = this.overlay.querySelector('img, video');
      
      if (!mediaElement) {
        resolve();
        return;
      }
      
      if (mediaElement.tagName === 'IMG') {
        if (mediaElement.complete) {
          resolve();
        } else {
          mediaElement.onload = () => resolve();
          mediaElement.onerror = () => resolve(); // Continue even if load fails
        }
      } else if (mediaElement.tagName === 'VIDEO') {
        if (mediaElement.readyState >= 1) { // HAVE_METADATA
          resolve();
        } else {
          mediaElement.addEventListener('loadedmetadata', () => resolve(), { once: true });
          mediaElement.addEventListener('error', () => resolve(), { once: true }); // Continue even if load fails
        }
      } else {
        resolve();
      }
    });
  }

  // ===== MEDIA CLEANUP & CROSSFADE METHODS =====
  
  cleanupStackedMedia() {
    if (!this.overlay) return;
    
    const mediaContainer = this.overlay.querySelector('.media-container');
    if (!mediaContainer) return;
    
    const allMedia = mediaContainer.querySelectorAll('img, video, .custom-video-wrapper, .error-message');
    window.logger && window.logger.log(`🧹 Pre-cleanup: Found ${allMedia.length} media elements`, 'media');
    
    // Only remove if we have more than 1 element (avoid removing the only media)
    if (allMedia.length > 1) {
      // Keep only the last element (most recent), remove others
      for (let i = 0; i < allMedia.length - 1; i++) {
        try {
          mediaContainer.removeChild(allMedia[i]);
          window.logger && window.logger.log(`🗑️ Removed stacked media element ${i}`, 'media');
        } catch (e) {
          window.logger && window.logger.warn(`⚠️ Could not remove stacked element ${i}:`, 'media', e);
        }
      }
    }
  }

  // ===== CROSSFADE TRANSITION METHODS =====
  
  preloadNewMedia(type, src) {
    return new Promise((resolve) => {
      let newElement;
      
      if (type === 'image') {
        newElement = document.createElement('img');
        newElement.src = src;
        newElement.onerror = () => {
          newElement.src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="100%" height="100%" fill="%23333"/><text x="50%" y="50%" text-anchor="middle" fill="white" font-size="24">Image not found</text></svg>';
        };
      } else if (type === 'video') {
        newElement = document.createElement('video');
        newElement.src = src;
        newElement.controls = false;
        newElement.autoplay = false;
        newElement.muted = false;
        newElement.loop = false;
        newElement.onerror = () => {
          // Create error placeholder
          newElement = document.createElement('div');
          newElement.className = 'error-message';
          newElement.textContent = 'Video not found';
        };
      }
      
      // Style the new element for crossfade (images only - videos will be wrapped)
      if (type === 'image') {
        newElement.style.position = 'absolute';
        newElement.style.top = '0';
        newElement.style.left = '0';
        newElement.style.width = '100%';
        newElement.style.height = '100%';
        newElement.style.objectFit = 'contain';
        newElement.style.opacity = '0';
        newElement.style.transition = 'opacity 0.4s ease';
        newElement.style.zIndex = '999'; // Behind current media initially
      }
      
      // Wait for element to load before resolving
      if (type === 'image') {
        if (newElement.complete) {
          resolve(newElement);
        } else {
          newElement.onload = () => resolve(newElement);
          newElement.onerror = () => resolve(newElement);
        }
      } else if (type === 'video') {
        if (newElement.readyState >= 1) {
          resolve(newElement);
        } else {
          newElement.addEventListener('loadedmetadata', () => resolve(newElement), { once: true });
          newElement.addEventListener('error', () => resolve(newElement), { once: true });
        }
      } else {
        resolve(newElement);
      }
    });
  }
  
  crossfadeMedia(newMediaElement) {
    return new Promise((resolve) => {
      const mediaContainer = this.overlay.querySelector('.media-container');
      
      // Find current media element for fade transition
      const currentElement = mediaContainer.querySelector('img, video, .custom-video-wrapper, .error-message');
      window.logger && window.logger.log(`🎬 Current element for crossfade:`, 'media', currentElement ? currentElement.tagName || currentElement.className : 'none');
      
      // Add new element to container
      mediaContainer.appendChild(newMediaElement);
      
      // If it's a video, wrap it with controls
      if (newMediaElement.tagName === 'VIDEO') {
        const videoWrapper = document.createElement('div');
        videoWrapper.className = 'custom-video-wrapper';
        
        const customControls = document.createElement('div');
        customControls.className = 'custom-video-controls';
        customControls.innerHTML = `
          <button class="custom-play-btn" id="custom-play-pause">▶️</button>
          <input type="range" class="custom-progress" id="custom-progress" value="0" min="0" max="100">
        `;
        
        // Move video into wrapper
        mediaContainer.removeChild(newMediaElement);
        
        // Reset video styles for proper display in wrapper
        newMediaElement.style.position = 'relative';
        newMediaElement.style.width = '100%';
        newMediaElement.style.height = '100%';
        newMediaElement.style.maxWidth = '100%';
        newMediaElement.style.maxHeight = '100%';
        newMediaElement.style.objectFit = 'contain';
        newMediaElement.style.opacity = '1';
        newMediaElement.style.transition = 'none';
        newMediaElement.style.display = 'block';
        
        videoWrapper.appendChild(newMediaElement);
        videoWrapper.appendChild(customControls);
        mediaContainer.appendChild(videoWrapper);
        
        this.currentVideo = newMediaElement;
        this.setupCustomVideoControls(newMediaElement, customControls);
        
        window.logger.log('media', `📹 Video element created:`, {
          src: newMediaElement.src,
          width: newMediaElement.style.width,
          height: newMediaElement.style.height,
          display: newMediaElement.style.display,
          opacity: newMediaElement.style.opacity
        });
        
        // Update styles for the wrapper (crossfade control)
        videoWrapper.style.position = 'absolute';
        videoWrapper.style.top = '0';
        videoWrapper.style.left = '0';
        videoWrapper.style.width = '100%';
        videoWrapper.style.height = '100%';
        videoWrapper.style.display = 'flex';
        videoWrapper.style.justifyContent = 'center';
        videoWrapper.style.alignItems = 'center';
        videoWrapper.style.opacity = '0';
        videoWrapper.style.transition = 'opacity 0.4s ease';
        videoWrapper.style.zIndex = '999';
        
        window.logger.log('media', `📦 Video wrapper created:`, {
          position: videoWrapper.style.position,
          display: videoWrapper.style.display,
          opacity: videoWrapper.style.opacity,
          width: videoWrapper.style.width,
          height: videoWrapper.style.height
        });
        
        newMediaElement = videoWrapper;
      }
      
      // Start crossfade after a brief delay
      setTimeout(() => {
        // Fade in new media
        newMediaElement.style.opacity = '1';
        newMediaElement.style.zIndex = '1000'; // Bring to front
        
        // Fade out current media if it exists
        if (currentElement) {
          currentElement.style.transition = 'opacity 0.4s ease';
          currentElement.style.opacity = '0';
          currentElement.style.zIndex = '998'; // Send to back during fade
          
          // Force removal of old element after transition
          setTimeout(() => {
            try {
              if (currentElement && currentElement.parentNode === mediaContainer) {
                mediaContainer.removeChild(currentElement);
                window.logger.log('media', 'Old media element removed successfully after fade');
              }
            } catch (e) {
              window.logger.warn('media', 'Error removing old media element:', e);
            }
            
            // Double-check for any remaining stacked elements
            const remainingElements = mediaContainer.querySelectorAll('img, video, .custom-video-wrapper, .error-message');
            if (remainingElements.length > 1) {
              window.logger.warn('media', `Found ${remainingElements.length} media elements, cleaning up extras`);
              for (let i = 0; i < remainingElements.length - 1; i++) {
                try {
                  mediaContainer.removeChild(remainingElements[i]);
                  window.logger.log('media', `Cleaned up extra media element ${i}`);
                } catch (e) {
                  window.logger.warn('media', 'Could not clean up extra element:', e);
                }
              }
            }
            
            resolve();
          }, 450); // Slightly longer to ensure fade completes
        } else {
          window.logger.log('media', 'No current element to fade out');
          resolve();
        }
      }, 50); // Small delay to ensure elements are ready
    });
  }
}

// Global instance
window.simpleMediaOverlay = new SimpleMediaOverlay();

// Add required CSS
const style = document.createElement('style');
style.textContent = `
  .simple-media-overlay {
    position: fixed;
    top: 0;
    left: 0;
    width: 100vw;
    width: 100dvw;
    height: 100vh;
    height: 100dvh;
    max-width: 100vw;
    max-height: 100dvh;
    background: #000;
    backdrop-filter: none;
    display: none;
    justify-content: center;
    align-items: center;
    z-index: 1000;
    opacity: 0;
    box-sizing: border-box;
  }

  .simple-media-overlay .media-container {
    position: relative;
    width: 100%;
    height: 100%;
    max-width: none;
    max-height: none;
    min-height: 0;
    display: flex;
    justify-content: center;
    align-items: center;
    box-sizing: border-box;
  }

  .simple-media-overlay .media-content {
    width: 100%;
    height: 100%;
    min-height: 0;
    display: flex;
    justify-content: center;
    align-items: center;
    box-sizing: border-box;
  }

  .simple-media-overlay .media-content img,
  .simple-media-overlay .media-content video {
    width: 100%;
    height: 100%;
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    object-position: center center;
  }

  .drawing-canvas {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    z-index: 1001; /* Below video controls (1005) */
  }

  .simple-media-overlay .drawing-canvas {
    pointer-events: none; /* Default to none, enable only during drawing */
    position: absolute;
  }

  /* Ensure video controls are always clickable */
  .custom-video-controls * {
    pointer-events: auto !important;
    z-index: 1006 !important;
  }

  .custom-play-btn, .custom-progress {
    pointer-events: auto !important;
    position: relative;
    z-index: 1006 !important;
  }

  .custom-play-btn {
    width: 48px !important;
    height: 48px !important;
    min-width: 48px !important;
    min-height: 48px !important;
    max-width: 48px !important;
    max-height: 48px !important;
    box-sizing: border-box !important;
    background: rgba(255, 255, 255, 0.9) !important;
    border: 1.5px solid #111 !important;
    border-radius: 0 !important;
    color: #111 !important;
    cursor: pointer !important;
    display: flex !important;
    align-items: center !important;
    justify-content: center !important;
    font-size: 18px !important;
    z-index: 1007 !important;
    padding: 0 !important;
    margin: 0 !important;
    transition: all 0.2s ease !important;
    transform: scale(1) !important;
  }
  
  .custom-play-btn:hover {
    /* Remove all hover effects for touch interface */
    background: rgba(255, 255, 255, 0.9) !important;
    color: #111 !important;
    transform: scale(1) !important;
  }
  
  .custom-play-btn:active {
    /* No scale animation - immediate state change only */
    background: rgba(255, 255, 255, 0.9) !important;
    color: #111 !important;
    transform: scale(1) !important;
  }
  
  .custom-play-btn.paused {
    background: rgba(17, 17, 17, 0.9) !important;
    color: #fff !important;
    transform: scale(1) !important;
  }
  
  .custom-play-btn.paused:hover {
    /* Keep paused state even on hover */
    background: rgba(17, 17, 17, 0.9) !important;
    color: #fff !important;
    transform: scale(1) !important;
  }
  
  .custom-play-btn.paused:active {
    /* No scale animation - immediate state change only */
    background: rgba(17, 17, 17, 0.9) !important;
    color: #fff !important;
    transform: scale(1) !important;
  }
  
  .error-message {
    color: white;
    font-size: 24px;
    text-align: center;
    padding: 40px;
  }

  /* Custom Video Controls - Bigger play button and progress bar, 50% width */
  .simple-media-overlay .custom-video-wrapper {
    position: relative;
    width: 100%;
    height: 100%;
    min-height: 0;
    display: flex;
    justify-content: center;
    align-items: center;
    z-index: 1000;
  }

  .simple-media-overlay .custom-video-wrapper video {
    width: 100%;
    height: 100%;
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    object-position: center center;
    z-index: 1000;
  }

  .custom-video-controls {
    position: fixed !important; /* Force fixed positioning to create new stacking context */
    bottom: 20px; /* Closer to video bottom for overlay effect */
    left: 50%;
    transform: translateX(-50%);
    width: 50%; /* 50% smaller width as requested */
    display: flex;
    align-items: center;
    gap: 15px;
    background: none; /* No background */
    padding: 10px;
    border-radius: 8px;
    z-index: 9999 !important; /* High z-index to stay above canvas */
    pointer-events: auto !important; /* Force controls to be clickable */
  }

  .custom-play-btn {
    background: rgba(0, 0, 0, 0.8); /* Transparent dark background */
    border: none;
    color: white; /* White icon */
    font-size: 28px; /* Slightly smaller for minimalist look */
    width: 50px;     /* Square size */
    height: 50px;    /* Square size */
    border-radius: 8px; /* Square with rounded corners */
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all 0.2s ease;
    box-shadow: 0 2px 8px rgba(0,0,0,0.2); /* Subtle shadow */
    transform: scale(1); /* Default scale for consistent transitions */
  }

  .custom-play-btn:hover {
    background: rgba(0, 0, 0, 0.5); /* Slightly more opaque on hover */
    transform: scale(1); /* No hover scale effect for immediate response */
    box-shadow: 0 4px 12px rgba(0,0,0,0.3);
  }
  
  .custom-play-btn:active {
    transform: scale(1); /* No scale animation - immediate state change */
    background: rgba(0, 0, 0, 0.8);
  }
  
  .custom-play-btn.paused {
    background: rgba(0, 0, 0, 0.9); /* Darker when paused */
    transform: scale(1); /* Maintain default scale */
  }
  
  .custom-play-btn.paused:hover {
    background: rgba(0, 0, 0, 0.7);
    transform: scale(1); /* No hover scale effect for immediate response */
  }
  
  .custom-play-btn.paused:active {
    background: rgba(0, 0, 0, 0.9);
    transform: scale(1); /* No scale animation - immediate state change */
  }

  .custom-progress {
    flex: 1;
    height: 8px; /* Modern thicker bar */
    background: rgba(255, 255, 255, 0.15); /* More transparent track background */
    outline: none;
    cursor: pointer;
    -webkit-appearance: none;
    appearance: none;
    border-radius: 0; /* Sharp modern edges */
    overflow: hidden;
  }

  .custom-progress:hover {
    /* No hover effects for touch interface */
    height: 8px;
  }

  /* Hide the thumb completely for modern solid progress look */
  .custom-progress::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 0;
    height: 0;
    background: transparent;
    cursor: pointer;
  }

  .custom-progress::-moz-range-thumb {
    width: 0;
    height: 0;
    background: transparent;
    border: none;
    cursor: pointer;
    -moz-appearance: none;
    appearance: none;
  }

  /* Modern filled track styling with smooth transitions */
  .custom-progress::-webkit-slider-runnable-track {
    height: 8px;
    background: linear-gradient(to right, 
      rgba(255, 255, 255, 0.9) 0%, 
      rgba(255, 255, 255, 0.9) var(--progress, 0%), 
      rgba(255, 255, 255, 0.15) var(--progress, 0%), 
      rgba(255, 255, 255, 0.15) 100%);
    border-radius: 0;
    transition: all 0.1s ease-out; /* Smooth visual updates */
  }

  .custom-progress::-moz-range-track {
    height: 8px;
    background: rgba(255, 255, 255, 0.15);
    border-radius: 0;
  }

  .custom-progress::-moz-range-progress {
    height: 8px;
    background: rgba(255, 255, 255, 0.9);
    border-radius: 0;
  }

  /* Loading spinner for smooth transitions */
  .loading-spinner {
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    display: none;
    justify-content: center;
    align-items: center;
    z-index: 1003;
    opacity: 0;
    transition: opacity 0.2s ease;
  }

  .spinner-circle {
    width: 40px;
    height: 40px;
    border: 3px solid rgba(255, 255, 255, 0.3);
    border-top: 3px solid #fff;
    border-radius: 50%;
    animation: spin 1s linear infinite;
  }

  @keyframes spin {
    0% { transform: rotate(0deg); }
    100% { transform: rotate(360deg); }
  }

  .simple-media-overlay .media-container {
    transition: opacity 0.2s ease;
  }
`;
document.head.appendChild(style);

// Make SimpleMediaOverlay available globally
window.SimpleMediaOverlay = SimpleMediaOverlay;