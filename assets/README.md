# 🎨 TOUCH Asset System

## Directory Structure

```
assets/
├── icons/
│   ├── toolbar/          # SVG icons for toolbar buttons
│   │   ├── draw.svg
│   │   ├── arrow.svg
│   │   ├── region.svg
│   │   ├── ruler.svg
│   │   ├── navigate.svg
│   │   ├── rocket.svg
│   │   ├── tank.svg
│   │   ├── plane.svg
│   │   ├── drone.svg
│   │   ├── helicopter.svg
│   │   ├── undo.svg
│   │   ├── clear.svg
│   │   └── close.svg
│   └── markers/          # SVG icons for marker buttons
│       ├── location.svg
│       ├── radar.svg
│       ├── soldier.svg
│       ├── fire.svg
│       ├── helicopter.svg
│       ├── tank.svg
│       ├── plane.svg
│       └── ship.svg
├── sprites/
│   ├── animated/         # Animated sprites for map markers
│   │   ├── soldier-shooting.png    # 8 frames, sprite sheet
│   │   ├── radar-rotating.png      # 12 frames, sprite sheet
│   │   ├── fire-burning.png        # 6 frames, sprite sheet
│   │   └── helicopter-hovering.png # 4 frames, sprite sheet
│   └── animations/       # Static sprites for path animations
│       ├── rocket.png              # 32x32px
│       ├── tank.png                # 40x32px
│       ├── plane.png               # 36x28px
│       ├── drone.png               # 28x28px
│       └── helicopter.png          # 36x32px
```

## How It Works

### 1. Button Icons (SVG)
- **Buttons show**: Professional SVG icons
- **Fallback**: Emoji if SVG not found
- **Benefits**: Crisp, scalable, professional look

### 2. Map Markers (Animated Sprites)
- **Buttons show**: SVG icons  
- **Map shows**: Animated sprites (when available)
- **Fallback**: Static emoji markers
- **Benefits**: Engaging visual feedback

### 3. Path Animations (Static Sprites)
- **Current**: Triangle shapes
- **Enhanced**: Realistic sprite images (rocket, tank, etc.)
- **Benefits**: Broadcast-quality visuals

## Asset Creation Guidelines

### SVG Icons (24x24px recommended)
```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">
  <!-- Your icon paths here -->
</svg>
```

### Animated Sprites (Horizontal sprite sheets)
- **Format**: PNG with transparency
- **Layout**: All frames in a single horizontal row
- **Naming**: `sprite-name.png`
- **Example**: 8 frames of 32x32px = 256x32px total image

### Animation Sprites (Static)
- **Format**: PNG with transparency  
- **Size**: Optimized for map display (typically 28-40px)
- **Style**: Clear, recognizable silhouettes

## Integration

The system automatically:
1. ✅ Loads all available assets
2. ✅ Updates button icons with SVGs (fallback to emoji)
3. ✅ Creates animated markers when sprites available
4. ✅ Enhances path animations with realistic sprites
5. ✅ Provides smooth fallbacks for missing assets

## Status Monitoring

Check asset loading status:
```javascript
console.log(window.iconIntegration.getStatus());
```

## Adding New Assets

1. **Add SVG icon**: Place in appropriate category folder (`assets/toolbar_icons/1_markers/`, `assets/toolbar_icons/2_directional_markers/`, etc.)
2. **Add WebP asset**: Place in corresponding onmap folder (`assets/onmap_assets/1_markers/`, `assets/onmap_assets/2_directional_markers/`, etc.)
3. **Add directional sprites**: Place in `assets/onmap_assets/2_directional_markers/[marker_name]/` with 8 direction files
4. **Update mappings**: Edit `asset-manager.js` if needed
5. **Refresh**: System auto-detects new files

## Benefits

- 🎨 **Professional Look**: SVG icons instead of emoji
- 🎬 **Engaging Animations**: Sprite-based markers and animations
- 📱 **Touch Optimized**: All assets designed for touch interaction
- 🔄 **Automatic Fallbacks**: Graceful degradation if assets missing
- 🚀 **Performance**: Efficient loading and caching
- 📺 **Broadcast Ready**: High-quality visuals for professional use

## Next Steps

1. Create custom SVG icons for all buttons
2. Design animated sprite sheets for markers
3. Create realistic sprites for path animations
4. Test on different devices and screen sizes
5. Optimize loading performance