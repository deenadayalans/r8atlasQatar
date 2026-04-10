# TOUCH - Interactive Broadcast Telestration System

## 🎯 Overview
Professional broadcast telestration system with real-time drawing tools, animation paths, and media overlays built on Leaflet maps.

## 📁 Project Structure

### Core Files
- `index.html` - Main application entry point
- `server.js` - Node.js development server
- `package.json` - Project dependencies
- `sw.js` - Service worker for PWA functionality

### Source Code (`src/`)
```
src/
├── css/                    # Stylesheets
│   ├── main.css           # Core layout and responsive design
│   ├── toolbar.css        # Tool button styling
│   ├── pathanimations.css # Path animation and marker effects
│   ├── media.css          # Media overlay styling
│   └── telestration.css   # Drawing tool styles
│
├── js/
│   ├── app.js             # Main application controller
│   ├── modules/           # Core functionality modules
│   │   ├── pathanimations.js # Animation path system
│   │   ├── button-manager.js # Unified button event handling
│   │   ├── map-core.js    # Leaflet map management
│   │   ├── markers.js     # Map marker system
│   │   ├── media.js       # Media overlay system
│   │   ├── telestration.js # Drawing tools
│   │   └── tool-manager.js # Tool coordination
│   │
│   └── plugins/
│       └── leaflet-moving-marker.js # Smooth animation plugin
```

### Media Assets (`media/`)
- `Sample.png` - Demo image overlay
- `Boat.mp4` - Demo video content

## 🚀 Features

### ✅ Animation System
- **Plane animations** with smooth moving triangles
- **Path-based movement** with realistic timing
- **Persistent animations** that survive tool changes
- **Multi-animation support** for complex sequences

### ✅ Telestration Tools
- **Drawing tool** - Free-form line drawing
- **Arrow tool** - Directional indicators
- **Region tool** - Area highlighting
- **Ruler tool** - Distance measurements
- **Navigation** - Map pan/zoom control

### ✅ Marker System
- **Place markers** anywhere on the map
- **Drag and drop** repositioning
- **Integrated** with telestration system

### ✅ Media Integration
- **Image overlays** with drawing capabilities
- **Video support** for broadcast content
- **Separate drawing layers** for media vs map

### ✅ Professional Features
- **Tool coordination** - No conflicts between systems
- **Clear functionality** - Remove drawings while preserving animations
- **Responsive design** - Works on desktop and tablet
- **Touch support** - Full touch interface compatibility
- **Centralized logging** - Toggle-able debug system for development

## 🛠️ Development

### Start Development Server
```bash
npm install   # optional; only if you use features that need it
node server.js
```
Access at: `http://localhost:5502/`

### Running on Windows
No extra UI libraries are required — the app uses vanilla HTML/CSS/JS and Leaflet (included in the repo). For a consistent interface on Windows:

1. **Use a modern browser** — Chrome or Edge is recommended for best font and layout behavior.
2. **Start the server** — From the project folder: `node server.js`, then open `http://localhost:5502/`.
3. **Display scaling** — If the UI looks blurry or too large, try 100% display scaling in Windows (Settings → Display → Scale).
4. **Fonts** — The UI prefers "Al Jazeera" where available; on Windows it falls back to **Segoe UI** and Arial. Font smoothing is applied in CSS so text should look clean without installing anything.

### 🖥️ Centralized Logging System

**IMPORTANT:** All debugging output uses the centralized logging system. **Never use `console.log()` directly!**


#### Categories:
- `animation` - Path animations, markers, movement
- `markers` - Marker systems, placement, interactions  
- `media` - Media overlays, crossfades, canvas operations
- `system` - Core system events, zoom, navigation, debug
- `telestration` - Drawing tools, color picker, interactions
- `general` - Default category for uncategorized logs
```

#### Control Methods:
- **Debug Panel**: Click debug button → Toggle "Console Logging"
- **Programmatic**: `window.logger.toggle()` in browser console
- **Direct**: `window.logger.setEnabled(true/false)` 
- **Settings**: Automatically persists across browser sessions

#### Development Guidelines:
1. **Always use the logger** - Never bypass with direct `console.log()`
2. **Choose appropriate category** - Helps filter output by system
3. **Keep messages informative** - Include context and relevant data
4. **Use appropriate log level** - info/warn/error based on severity
5. **Test with logging off** - Ensure system works without console noise

### Key Architecture
- **Modular design** - Each system is independent
- **Event coordination** - Tools don't interfere with each other
- **Clean separation** - Animations vs telestration vs markers
- **Professional broadcast** - Designed for live production use

## 🎬 Usage

1. **Animation Workflow:**
   - Click "Plane" button
   - Draw path on map
   - Watch smooth triangle animation
   - Animation persists across tool changes

2. **Telestration Workflow:**
   - Select drawing tool (Draw, Arrow, Region, Ruler)
   - Draw on map or media
   - Use "Clear All Media" to remove drawings
   - Animations remain visible

3. **Media Workflow:**
   - Click media buttons to show overlays
   - Draw directly on media content
   - Independent clearing for media vs map

### Scene Maker Workflow (recommended)

**Default basemap** is system-wide: set it once in **1. Style & start**. It is used on app load and as the base for new scenes.

**Custom (vector) vs Satellite:** The app will ask for confirmation when you switch between these two families in Scene Maker or Map Style. The engine uses a cross-fade between map styles, which can look uneven. Each saved preset stores `basemap` or `satellite`; mixing types across presets you switch between can feel less seamless—use the same type for related presets when you care about polish.

1. **1. Style & start** — Set default basemap (Dark / Sat / Light) and optional greyscale/tints. Choose **New scene** (design from current map) or **Edit existing preset** (select a preset to load and modify).
2. **2. Fills** — Pick a colour, then click countries on the map to add fills.
3. **3. Markers** — Select a marker type, then click the map to place markers.
4. **4. Save & assign** — **Save as New Scene…** (or **Save as copy…** when editing) to create a preset. Use **Update** in the edit banner to overwrite the preset you loaded. Assign the preset to a quick slot (1–4) or to a location button (GZ/GC/KY/RF) via the slot picker.
