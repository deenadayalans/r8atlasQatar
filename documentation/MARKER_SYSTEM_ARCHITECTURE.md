# 🎯 TOUCH Marker System Architecture

## Overview

The TOUCH marker system uses animated WebP sprite sheets to create high-quality visual markers on the map. The system is built around a hardcoded configuration approach for reliability and performance in broadcast environments.

## Asset Organization Structure

### Dual-Folder Architecture

The marker system maintains assets in two parallel folder structures:

#### 1. Runtime Assets (`assets/onmap_assets/`)
- **Purpose**: WebP sprite sheets used for actual map markers
- **Contains**: Animated sprite sequences with multiple frames
- **Organization**:
  ```
  assets/onmap_assets/
  ├── 1_markers/           # Static animated markers
  │   ├── 1_pin.webp
  │   ├── 2_radar.webp 
  │   ├── 3_explosion.webp
  │   └── 4_flag.webp
  └── 2_directional_markers/   # Directional markers with orientations
      └── 1_soldier/
          ├── 1_soldier.webp   # Main sprite sheet
          ├── soldier_N.webp   # North-facing
          ├── soldier_NE.webp  # Northeast-facing
          ├── soldier_E.webp   # East-facing
          ├── soldier_SE.webp  # Southeast-facing
          ├── soldier_S.webp   # South-facing
          ├── soldier_SW.webp  # Southwest-facing
          ├── soldier_W.webp   # West-facing
          └── soldier_NW.webp  # Northwest-facing
  ```

#### 2. Toolbar Icons (`assets/toolbar_icons/`)
- **Purpose**: SVG icons displayed in the floating toolbar
- **Contains**: Scalable vector icons for UI buttons
- **Organization**: Mirrors the `onmap_assets` structure
  ```
  assets/toolbar_icons/
  ├── 1_markers/
  │   ├── 1_pin.svg
  │   ├── 2_radar.svg
  │   ├── 3_explosion.svg
  │   └── 4_flag.svg
  └── 2_directional_markers/
      └── 1_soldier.svg
  ```

## Marker Generation Process

### 1. Configuration-Based System (HARDCODED)

**⚠️ CRITICAL**: The marker system is **100% hardcoded** - no automatic folder scanning occurs.

All markers are defined in `src/js/modules/markers.js`:

```javascript
this.MARKER_CONFIGS = {
  pin: {
    file: 'assets/onmap_assets/1_markers/1_pin.webp',
    grid: { rows: 1, cols: 1 },    // Sprite grid layout
    frames: 1,                     // Total animation frames
    duration: 0,                   // Animation duration (seconds)
    displaySize: 54,               // Display size in pixels
    anchor: null,                  // Icon anchor point [x, y]
    pauseDuration: 0              // Pause after animation (seconds)
  },
  radar: {
    file: 'assets/onmap_assets/1_markers/2_radar.webp',
    grid: { rows: 8, cols: 8 },   // 8x8 grid = 64 frames
    frames: 64,
    duration: 4,
    displaySize: 173,
    anchor: null,
    pauseDuration: 0
  }
  // ... additional markers
};
```

### 2. Sprite Sheet Animation Engine

The system creates CSS keyframe animations for WebP sprite sheets:

#### Frame Calculation
```javascript
// Calculate sprite positions for each frame
for (let frame = 0; frame < config.frames; frame++) {
  const row = Math.floor(frame / config.grid.cols);
  const col = frame % config.grid.cols;
  const x = col * -config.displaySize;  // Negative for background-position
  const y = row * -config.displaySize;
  
  const percentage = (frame / config.frames) * animationPortion;
  keyframes += `${percentage.toFixed(2)}% { background-position: ${x}px ${y}px; }\n`;
}
```

#### Dynamic CSS Generation
- Creates unique `@keyframes` rules for each marker type
- Sets `background-image` to WebP sprite sheet
- Uses `background-size` to scale entire sprite grid
- Applies `step-start` animation for crisp frame transitions

### 3. Leaflet Icon Creation

Markers are rendered as Leaflet `DivIcon` instances:

```javascript
return L.divIcon({
  html: `<div style="
    width: ${config.displaySize}px;
    height: ${config.displaySize}px;
    background-image: url('${config.file}');
    background-size: ${spriteSize}px ${spriteSize}px;
    background-repeat: no-repeat;
    background-position: 0px 0px;
    animation: ${animationName} ${totalDuration}s step-start infinite;
  "></div>`,
  iconSize: [config.displaySize, config.displaySize],
  iconAnchor: iconAnchor,
  className: `sprite-marker ${type}-marker`
});
```

## Toolbar Integration

### HTML Structure
Toolbar buttons are manually defined in `index.html`:

```html
<!-- Category 1: Static Markers -->
<div class="toolbar-section">
  <div class="tool-grid">
    <button class="tool-btn svg-btn" id="marker-pin" title="Pin Marker" data-marker="pin">
      <div class="icon"></div>
    </button>
    <button class="tool-btn svg-btn" id="marker-radar" title="Radar Station" data-marker="radar">
      <div class="icon"></div>
    </button>
    <!-- ... additional buttons -->
  </div>
</div>
```

### Icon Loading System
SVG icons are loaded via `icon-integration.js`:

```javascript
this.iconPaths = {
  'marker-pin': 'assets/toolbar_icons/1_markers/1_pin.svg',
  'marker-radar': 'assets/toolbar_icons/1_markers/2_radar.svg',
  'marker-explosion': 'assets/toolbar_icons/1_markers/3_explosion.svg',
  'marker-flag': 'assets/toolbar_icons/1_markers/4_flag.svg'
};
```

### Event Handler Registration
Button events are registered in `app.js`:

```javascript
const markerTypes = ['pin', 'radar', 'explosion', 'flag', 'soldier'];
markerTypes.forEach(type => {
  const buttonId = `marker-${type}`;
  const element = document.getElementById(buttonId);
  
  if (element) {
    this.buttonManager.setupButtonPair(element, {
      category: 'marker',
      handler: (e) => this.telestrationTools.setTool(type)
    });
  }
});
```

## Adding New Markers: Required Updates

To add a new marker to the system, you must update **6 separate locations**:

### 1. Asset Files
- Add WebP sprite sheet to `assets/onmap_assets/[category]/`
- Add SVG icon to `assets/toolbar_icons/[category]/`

### 2. JavaScript Configuration (`src/js/modules/markers.js`)
```javascript
this.MARKER_CONFIGS = {
  // ... existing markers
  newMarker: {
    file: 'assets/onmap_assets/1_markers/5_newmarker.webp',
    grid: { rows: 4, cols: 4 },
    frames: 16,
    duration: 2,
    displaySize: 64,
    anchor: null,
    pauseDuration: 0
  }
};
```

### 3. HTML Toolbar (`index.html`)
```html
<button class="tool-btn svg-btn" id="marker-newmarker" title="New Marker" data-marker="newMarker">
  <div class="icon"></div>
</button>
```

### 4. Icon Integration (`src/js/icon-integration.js`)
```javascript
this.iconPaths = {
  // ... existing paths
  'marker-newmarker': 'assets/toolbar_icons/1_markers/5_newmarker.svg'
};

this.fallbackIcons = {
  // ... existing fallbacks
  'marker-newmarker': '🎯'
};
```

### 5. Event Handlers (`src/js/app.js`)
```javascript
const markerTypes = ['pin', 'radar', 'explosion', 'flag', 'soldier', 'newMarker'];
```

### 6. Marker Creation Methods (`src/js/modules/markers.js`)
```javascript
createNewMarkerIcon() {
  return this.createAnimatedIcon('newMarker');
}

// Update placeMarker() switch statement
switch(type) {
  // ... existing cases
  case 'newMarker':
    markerIcon = this.createNewMarkerIcon();
    break;
}
```

## Path Animation Markers Integration

### Aligned Configuration Structure (**Updated: February 26, 2026**)

Path animation markers now use the **same configuration structure** as normal markers to support future animated WebP sprite sheets:

```javascript
// src/js/modules/pathanimations.js
this.ANIMATION_CONFIGS = {
  jet: {
    // Standard marker properties (aligned with normal markers)
    file: 'assets/onmap_assets/4_pathanimmarkers/1_jet.webp',
    grid: { rows: 1, cols: 1 },        // Future: multi-frame sprite layout
    frames: 1,                         // Future: total animation frames
    duration: 0,                       // Future: sprite animation duration
    displaySize: 72,                   // Display size in pixels
    anchor: null,                      // Icon anchor [x, y] or center
    pauseDuration: 0,                  // Future: pause after animation
    
    // Path-specific properties (unique to moving markers)
    speed: 2,                          // Movement speed along drawn path
    shadow: { enabled: true, distance: 25, opacity: 0.4, blur: 2 }
  }
};
```

### Future Sprite Sheet Support

The system now includes:

- **`generateSpriteAnimation()`**: CSS keyframe generator for animated sprites (mirrors normal markers)
- **Sprite dimensions**: Proper background-size calculation for grid layouts
- **Frame cycling**: Support for multi-frame WebP sprite sheets
- **Pause functionality**: Hold final frames before looping

### Current vs. Future State

**Current** (single-frame WebP):
- `frames: 1` → Static icon with rotation along path
- `duration: 0` → No sprite animation
- Movement animation only

**Future** (multi-frame WebP sprites):  
- `frames: 16` → 16-frame sprite animation
- `duration: 2` → 2-second sprite cycle  
- Combined sprite + movement animation

## Performance Considerations

### Sprite Sheet Optimization
- **WebP Format**: Provides superior compression for animated sequences
- **Grid Layout**: Efficient frame organization for CSS background-position
- **File Size**: Balance between quality and load times for broadcast use

### Animation Throttling
- Uses `step-start` timing for crisp frame transitions
- Configurable `pauseDuration` for holding final frames
- Memory-efficient CSS animations vs. JavaScript frame manipulation

### Caching Strategy
- WebP sprites are cached by service worker for fast loading
- SVG icons loaded asynchronously with emoji fallbacks
- Minimal DOM manipulation during marker placement

## Design Philosophy

### Hardcoded vs. Dynamic
The system deliberately uses hardcoded configurations rather than dynamic folder scanning because:

1. **Reliability**: No risk of missing files or broken paths in live broadcast
2. **Performance**: No filesystem operations during runtime
3. **Control**: Precise configuration of each marker's behavior
4. **Consistency**: Guaranteed UI layout and functionality

### Category-Based Organization
The 5-category system provides clear separation:
- **Category 1**: Static markers (pin, radar, explosion, flag)
- **Category 2**: Directional markers (soldier with 8 orientations)
- **Category 3**: Telestration tools (draw, arrow, region, ruler)
- **Category 4**: Path animation markers (jet, missile)
- **Category 5**: Map controls (navigate, undo, clear)

## Future Enhancement Opportunities

### Potential Automation
While maintaining hardcoded reliability, consider:
- Build-time asset scanning and code generation
- Automated sprite sheet validation
- Configuration file generation from asset metadata

### Advanced Features
- Multi-directional marker support for all marker types
- Dynamic marker sizing based on zoom level
- Custom marker upload and configuration interface
- Real-time marker property editing in debug mode

---

**Last Updated**: February 26, 2026  
**Maintenance Note**: Update this documentation whenever marker configurations, asset organization, or generation processes change.