// ===== AUTOMATED SYSTEM MANAGER =====
// Replaces manual dev tools with automated functionality

class AutoSystemManager {
  constructor() {
    this.isInitialized = false;
    this.healthCheckInterval = null;
    this.cacheCleanupInterval = null;
    this.mediaRefreshInterval = null;
    
    this.init();
  }

  async init() {
    if (this.isInitialized) return;
    
    window.logger && window.logger.log('🤖 AutoSystemManager initializing...', 'system');
    
    // Start automated health checks
    this.startHealthChecks();
    
    // Start automated cache cleanup
    this.startCacheCleanup();
    
    // Media refresh is already handled by MediaManager
    window.logger && window.logger.log('✅ AutoSystemManager initialized', 'system');
    this.isInitialized = true;
  }

  // Automated health checks every 30 seconds
  startHealthChecks() {
    this.healthCheckInterval = setInterval(() => {
      this.performHealthCheck();
    }, 30000); // Every 30 seconds
    
    // Initial health check - delayed to allow all systems to initialize
    setTimeout(() => this.performHealthCheck(), 8000);
  }

  // Perform automated health check
  performHealthCheck() {
    const health = {
      mediaManager: !!window.mediaManager,
      app: !!window.app,
      toolbar: !!document.querySelector('#broadcast-toolbar'),
      mediaOverlay: !!window.simpleMediaOverlay,
      leafletMap: !!(window.app && window.app.mapCore && window.app.mapCore.getMap()),
      timestamp: new Date().toISOString()
    };

    // Log health status (only if there are critical issues)
    const issues = Object.entries(health).filter(([key, value]) => key !== 'timestamp' && !value);
    const criticalIssues = issues.filter(([key]) => key === 'app' || key === 'toolbar');
    
    if (criticalIssues.length > 0) {
      window.logger && window.logger.warn('⚠️ Critical system health issues detected:', 'system', criticalIssues.map(([key, value]) => `${key}: ${value}`));
    } else if (issues.length > 0) {
      window.logger.info('system', 'ℹ️ Minor system components not yet loaded:', issues.map(([key]) => key));
    } else {
      window.logger.log('system', '✅ All systems healthy');
    }

    // Auto-fix common issues
    this.autoFixIssues(health);
  }

  // Auto-fix common issues
  autoFixIssues(health) {
    // Re-initialize media manager if missing
    if (!health.mediaManager && window.MediaManager) {
      window.logger.log('system', '🔧 Auto-fixing: Reinitializing MediaManager');
      window.mediaManager = new window.MediaManager();
    }

    // Re-initialize media overlay if missing
    if (!health.mediaOverlay && window.SimpleMediaOverlay) {
      window.logger.log('system', '🔧 Auto-fixing: Reinitializing SimpleMediaOverlay');
      window.simpleMediaOverlay = new window.SimpleMediaOverlay();
    }
  }

  // Automated cache cleanup every 5 minutes
  startCacheCleanup() {
    this.cacheCleanupInterval = setInterval(() => {
      this.performCacheCleanup();
    }, 300000); // Every 5 minutes
    
    // Initial cleanup after 1 minute
    setTimeout(() => this.performCacheCleanup(), 60000);
  }

  // Perform automated cache cleanup
  performCacheCleanup() {
    try {
      // Clear old cached media elements
      if (window.simpleMediaOverlay && window.simpleMediaOverlay.mediaElements) {
        const now = Date.now();
        const maxAge = 10 * 60 * 1000; // 10 minutes
        
        for (const [src, element] of window.simpleMediaOverlay.mediaElements) {
          if (element.timestamp && (now - element.timestamp) > maxAge) {
            window.simpleMediaOverlay.mediaElements.delete(src);
            window.simpleMediaOverlay.loadingStates.delete(src);
          }
        }
      }

      // Clear old console logs (if too many)
      if (console.clear && Math.random() < 0.1) { // 10% chance
        console.clear();
        console.log('🧹 Console cleared automatically');
      }

      console.log('✅ Cache cleanup completed');
    } catch (error) {
      console.error('❌ Cache cleanup failed:', error);
    }
  }

  // Force refresh system (replaces manual refresh)
  forceRefresh() {
    console.log('🔄 Auto-refreshing system...');
    
    // Refresh media
    if (window.mediaManager) {
      window.mediaManager.refresh();
    }
    
    // Refresh UI
    if (window.app && window.app.refreshUI) {
      window.app.refreshUI();
    }
    
    window.logger.log('system', '✅ System refresh completed');
  }

  // Emergency cleanup (replaces manual cache/storage clear)
  emergencyCleanup() {
    window.logger.log('system', '🚨 Emergency cleanup initiated...');
    
    // Clear all caches
    if (window.simpleMediaOverlay) {
      window.simpleMediaOverlay.mediaElements.clear();
      window.simpleMediaOverlay.loadingStates.clear();
    }
    
    // Clear localStorage (be careful with this)
    try {
      const keysToKeep = ['user-preferences', 'settings'];
      const allKeys = Object.keys(localStorage);
      allKeys.forEach(key => {
        if (!keysToKeep.includes(key)) {
          localStorage.removeItem(key);
        }
      });
    } catch (error) {
        window.logger.warn('system', '⚠️ Could not clear localStorage:', error);
    }
    
    // Force refresh
    this.forceRefresh();
    
    window.logger.log('system', '✅ Emergency cleanup completed');
  }

  getSystemStatus() {
    return {
      mediaManager: {
        active: !!window.mediaManager,
        initialized: window.mediaManager?.isInitialized || false,
        mediaCount: window.mediaManager?.getMediaCount() || { total: 0, images: 0, clips: 0 }
      },
      app: {
        active: !!window.app,
        ready: !!(window.app && window.app.isReady)
      },
      ui: {
        toolbar: !!document.querySelector('.toolbar'),
        mediaOverlay: !!window.simpleMediaOverlay
      },
      performance: {
        memoryUsage: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1024 / 1024) + 'MB' : 'N/A',
        timestamp: new Date().toISOString()
      }
    };
  }

  // Cleanup on page unload
  destroy() {
    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval);
    }
    if (this.cacheCleanupInterval) {
      clearInterval(this.cacheCleanupInterval);
    }
    if (this.mediaRefreshInterval) {
      clearInterval(this.mediaRefreshInterval);
    }
  }
}

// Initialize automated system
window.autoSystem = new AutoSystemManager();

// Add global functions for emergency use
window.forceRefresh = () => window.autoSystem.forceRefresh();
window.emergencyCleanup = () => window.autoSystem.emergencyCleanup();
window.getSystemStatus = () => window.autoSystem.getSystemStatus();

// Cleanup on page unload
window.addEventListener('beforeunload', () => {
  if (window.autoSystem) {
    window.autoSystem.destroy();
  }
});

if (window.logger) {
  window.logger.log('system', '🤖 Automated system manager loaded - no manual dev tools needed!');
} else {
  console.log('🤖 Automated system manager loaded - no manual dev tools needed!');
}
