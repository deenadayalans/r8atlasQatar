# TOUCH Broadcast Telestration System - AI Coding Guidelines

## System Architecture

**TOUCH** is a professional broadcast telestration system built on Leaflet maps with real-time drawing tools, path animations, and media overlays. The system uses a modular architecture with clear separation between map operations, drawing tools, markers, animations, and media management.

### Core Module Pattern
All functionality is organized in `src/js/modules/` using independent classes:
- **MapCore**: Leaflet map initialization and core drawing storage
- **TelestrationTools**: Drawing tools (lines, arrows, regions, rulers) 
- **MarkerSystem**: Interactive markers with drag-and-drop
- **AnimationSystem**: Path-based moving animations
- **SimpleMediaOverlay**: Full-screen media display with drawing overlay

Each module follows this pattern:
```javascript
class ModuleName {
  constructor(mapCore) {
    this.mapCore = mapCore;
    this.map = mapCore.getMap();
    this.setupEventHandlers();
  }
}
```

### Application Lifecycle
The main `BroadcastTelestrationApp` class coordinates all modules:
1. Initialize MapCore first (provides map instance)
2. Pass mapCore to all other modules
3. Modules are independent - can fail gracefully
4. Global `window.app` provides access to all systems

## Critical Development Patterns

### Touch-First Event Handling
Always implement touch events with mouse fallbacks:
```javascript
// REQUIRED PATTERN for all interactive elements
this.addTouchEvent(element, 'touchstart', handler, false);
element.addEventListener('click', fallbackHandler);
```

### Performance Throttling
Drawing operations use dynamic throttling based on zoom level:
```javascript
this.getDrawThrottle = () => {
  const zoom = this.map.getZoom();
  if (zoom > 15) return 33; // ~30fps for high zoom
  if (zoom > 12) return 25; // ~40fps for medium zoom
  return 16; // ~60fps for normal zoom
};
```

### Tool State Management
Tools follow a unified deactivation pattern - only ONE tool active at a time:
```javascript
// When switching tools, always deactivate animation system first
if (this.animationSystem && tool !== 'navigate') {
  this.animationSystem.deactivate();
}
```

### Media System Integration
Media overlays have separate drawing contexts from map drawings:
```javascript
// Media is open - clear ONLY media drawings, preserve animations
if (window.simpleMediaOverlay && window.simpleMediaOverlay.isVisible) {
  window.simpleMediaOverlay.clearDrawing();
} else {
  // Clear both map drawings AND animations
  this.mapCore.clearAllDrawings();
  this.animationSystem.clearAnimations();
}
```

## Sprite System Architecture

The project uses individual PNG frames (NOT sprite sheets) for high-quality animations:
- **Location**: `sprites/soldier_firing/swat_shooting_v01_01.png` to `swat_shooting_v08_35.png`
- **8 Sequences**: Different angles/variations (v01-v08)
- **36 Frames Each**: Professional SWAT firing animations
- **Asset Manager**: Preloads and manages frame sequences
- **Random Selection**: Automatically varies animations

Key classes:
- `AssetManager`: Loads and caches sprite frames
- `SequenceAnimationManager`: Handles frame timing and playback
- `SpriteSequenceTester`: Development testing interface

## Service Worker Strategy

**CRITICAL**: The service worker (`sw.js`) uses a minimal caching strategy:
- ✅ Cache media files (images/videos) for fast loading
- ❌ DO NOT cache map tiles - causes lag and outdated imagery
- ✅ Cache core app files only

Never cache ArcGIS map tiles or interfere with real-time map data.

## Development Workflow

### Starting Development
```bash
node server.js  # Starts on http://localhost:8080
```

### Testing Sprites
```javascript
// In browser console
window.testSprites.showTester();  // Opens sprite test interface
window.testSprites.testSoldier('v01');  // Test specific sequence
window.testSprites.status();  // Check system status
```

### Adding New Tools
1. Create module in `src/js/modules/new-tool.js`
2. Initialize in `BroadcastTelestrationApp.setupModules()`
3. Add button event handlers in `setupGlobalEvents()`
4. Follow touch-first event pattern
5. Implement proper tool deactivation

### CSS Organization
- `main.css`: Core layout, map, responsive design
- `toolbar.css`: Floating toolbar styling and states
- `telestration.css`: Drawing tool specific styles
- `media.css`: Full-screen media overlay styles  
- `pathanimations.css`: Path animation and marker effects

## Geographic Context

Default locations focus on Gaza region with precision coordinates:
- Gaza Strip: [31.5, 34.45]
- Gaza City: [31.5017, 34.4668] 
- Khan Yunis: [31.3489, 34.3063]
- Rafah: [31.2854, 34.2501]

When adding locations, use `data-lat`, `data-lng`, `data-zoom` attributes and smooth `flyTo()` transitions.

## Common Pitfalls to Avoid

1. **Don't cache map tiles** - causes stale imagery and performance issues
2. **Always check `window.simpleMediaOverlay.isVisible`** before clearing operations
3. **Use touch events first, mouse as fallback** - never mouse-only
4. **Throttle drawing operations** based on zoom level for performance
5. **Single tool activation** - deactivate others when switching tools
6. **Module independence** - check if modules exist before calling methods

## Key Files for Understanding

- `src/js/app.js`: Main application controller and module coordination
- `src/js/modules/map-core.js`: Leaflet map setup and drawing storage
- `src/js/simple-media.js`: Media overlay system with drawing canvas
- `server.js`: Development server with proper MIME types
- `index.html`: Module loading order and toolbar structure

This system prioritizes performance, touch compatibility, and broadcast-quality visuals while maintaining clean modular architecture.