// =============================================================
//  TOUCH - Application Configuration
//  Edit values here to tune behaviour without touching source.
// =============================================================

window.TOUCH_CONFIG = {

  // -----------------------------------------------------------
  //  UI / LANGUAGE
  // -----------------------------------------------------------
  ui: {
    // Scene panel UI language switch (EN/AR).
    // Default false: keep Scene panel UI in English only and hide EN/AR button.
    enableArabicSceneMaker: false,
    // Main map toolbar: only modular (Figma-style) is supported; classic layout removed.
    toolbarLayout: 'modular'
  },

  // -----------------------------------------------------------
  //  AUTH (PostgreSQL mode — registration + TOTP)
  // -----------------------------------------------------------
  auth: {
    /**
     * Registration: only addresses whose domain (part after @) matches an entry may sign up.
     * Use lowercase hostnames without @ (e.g. 'aljazeera.net', 'company.org.qa').
     * Empty array [] = allow any syntactically valid email (open registration).
     *
     * Sign-in exists only when the server runs with a database (see DATABASE_URL). File-based
     * story mode has no accounts. For adding another RDBMS (e.g. Oracle), see docs/database-backends.md.
     */
    allowedRegistrationEmailDomains: ['gov.moi.net', 'test.com'],
  },

  // -----------------------------------------------------------
  //  TELESTRATION (drawing tools are separate toolbar panel; see index.html)
  // -----------------------------------------------------------
  telestration: {
    /**
     * Legacy: optional map for removed modular mirror buttons (data-mirror-target id → engine tool name).
     * Main toolbar uses real `#tool-*` buttons in the Drawing panel.
     */
    mirrorTargetToEngine: {
      // 'tool-circle_solid': 'draw',
    }
  },

  // -----------------------------------------------------------
  //  MEDIA (toolbar fullscreen image / video)
  // -----------------------------------------------------------
  media: {
    // Store images/videos in the browser (IndexedDB) so they work without a server media/ folder
    // (e.g. Vercel/Railway). Server files from GET /api/media are still listed when available.
    enableLocalLibrary: true,
    // Skip imports larger than this (bytes). Default 200 MB.
    localMaxFileBytes: 200 * 1024 * 1024,
    // Toolbar label = first N characters of filename (extension stripped); longer names get an ellipsis.
    buttonLabelMaxChars: 5
  },

  // -----------------------------------------------------------
  //  STORIES / STORY MANAGER
  // -----------------------------------------------------------
  stories: {
    // Set true when the server runs with DATABASE_URL (PostgreSQL). Hides Story Manager file Import + per-row Export.
    postgresMode: false,
    // When true, switching stories keeps the current map basemap (ignores each story JSON `basemap`). Default false.
    lockBasemapPerStory: false
  },

  // -----------------------------------------------------------
  //  MAP DISPLAY
  // -----------------------------------------------------------
  map: {

    // Basemap engine used across the app:
    // 'mapbox'  = Mapbox GL (custom styles, satellite, tilt, country fills). Needs token + good network.
    //   Full Mapbox pipeline in country-highlight + map-core; unchanged when this is 'mapbox'.
    // 'esri'    = Leaflet raster tiles from ArcGIS Online MapServer URLs (see esriBasemap.tileTemplates).
    //   Map Style buttons still switch street / imagery / gray variants; no Mapbox token required.
    // 'leaflet' = Leaflet raster only via this app’s /tiles/... proxy (dark/light/sat/ref). Most reliable
    //   on kiosks or when Mapbox stays black / slow; you lose Mapbox-only features (vector tilt, fills).
    // UI still shows Dark / Sat / Light; provider is config-only.
    basemapProvider: 'mapbox',

    // Used when basemapProvider is 'esri'. Tile URLs use Leaflet placeholders {z} {x} {y} (Esri order is {z}/{y}/{x}).
    // Defaults: World Street Map, World Imagery, World Dark Gray, World Light Gray (ArcGIS Online).
    // Alternate example (city polygons demo, not a full world basemap):
    //   'https://sampleserver6.arcgisonline.com/arcgis/rest/services/SampleWorldCities/MapServer/tile/{z}/{y}/{x}'
    esriBasemap: {
      maxZoom: 19,
      // Used by Scene panel “Esri styles” picker (ArcGIS Online tiled MapServers only).
      catalog: {
        enabled: true,
        servicesBaseUrl: 'https://services.arcgisonline.com/arcgis/rest/services',
        folders: ['Canvas', 'Ocean', 'Polar', 'Reference', 'Specialty', 'Elevation'],
        sessionCacheTtlMs: 3600000,
        catalogVerifyConcurrency: 8
      },
      tileTemplates: {
        basemap: 'https://services.arcgisonline.com/arcgis/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
        satellite: 'https://services.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        dark: 'https://services.arcgisonline.com/arcgis/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
        light: 'https://services.arcgisonline.com/arcgis/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}'
      }
    },

    // When true (default): camera follows broadcast mode — OFFLINE/rehearse (Scene panel open) = flat map for
    // lining up labels/markers; ON AIR (panel closed) = tilt allowed for viewers (vectorTiltControl).
    // When false: use mapCameraMode only, or mapCore.setMapCameraMode(...) override.
    syncMapCameraWithBroadcastMode: true,

    // Used only if syncMapCameraWithBroadcastMode is false. 'graphics' = flat; 'free' = tilt if vectorTiltControl.enabled.
    mapCameraMode: 'free',

    // When true: once per UTC day, full page reload so Mapbox GL drops in-memory tiles (fresher imagery).
    // Set false on kiosks if the reload is disruptive; sw.js no longer caches Mapbox responses.
    dailyMapboxBasemapRefresh: true,

    // Animated WebP sprite sheets for toolbar flag markers (`assets/onmap_assets/1_markers/4_Flags/*.webp`).
    // Sheet is square; each cell is cellPx × cellPx; cols×rows frames (default 12×12 @ 192px = 2304²).
    flagSprite: {
      cols: 12,
      rows: 12,
      cellPx: 192,
      fps: 12,
      // When true, map flags (and styleFlagSpriteElement(..., true)) cycle the sprite sheet; when false, first frame only.
      animateWave: false,
      // CSS px: one source cell (cellPx×cellPx) maps to this width/height on screen before crop.
      mapCellStep: 52,
      // Fractions of each cell (0–1). Trim pole / empty margins so only the cloth is visible & animates.
      // Tune per asset if the pole still shows or the flag is clipped.
      frameCrop: { left: 0.07, top: 0.06, right: 0.07, bottom: 0.24 }
    },

    // Live Data / map toolbar HTML markers: shrink when zoomed out to reduce clutter.
    // scale = clamp( min, max, growFactor^(mapZoom - referenceZoom) ). Omit hideBelowZoom to always show (tiny when zoomed out).
    liveToolbarMarkerZoomEnabled: true,
    liveToolbarMarkerZoomReference: 12,
    liveToolbarMarkerZoomGrowFactor: 1.11,
    liveToolbarMarkerZoomScaleMin: 0.14,
    liveToolbarMarkerZoomScaleMax: 1.12,
    liveToolbarMarkerHideBelowZoom: null,

    // Mapbox GL vector basemap only: small Leaflet control (▲ ▼ N) to tilt / flatten / reset north.
    // Pan and zoom stay on Leaflet; pitch uses gl.easeTo (GL canvas stays non-interactive to avoid gesture fights).
    vectorTiltControl: {
      enabled: true,
      maxPitch: 60,
      stepDeg: 12,
      position: 'bottomleft'
    },

    // When true: at pitch >= tiltLabelHideMinPitch, hide Mapbox symbol text + Leaflet country/city/sea/custom
    // label panes (avoids messy overlap in 3D). Default false keeps labels on air like a Vizrt-style map;
    // HTML markers are still nudged to track the tilted GL canvas (see htmlMarkerTiltNudgeMinPitch).
    hideLabelsWhenTilted: false,
    tiltLabelHideMinPitch: 5,
    // Optional: min pitch (deg) before `.touch-gl-tilt-nudge` runs. If omitted: 0.5 when hideLabelsWhenTilted
    // is false, else tiltLabelHideMinPitch.
    // htmlMarkerTiltNudgeMinPitch: 2,
    // Leaflet HTML overlays (story markers, basemap/custom labels, fill pills, drawings, POIs):
    // nudge `.touch-gl-tilt-nudge` to match Mapbox `project()` vs Leaflet each GL render and Leaflet move/zoom.
    // Set false for legacy flat placement.
    syncStoryMarkersWithMapboxTilt: true,
    // When true (default): `.touch-gl-tilt-nudge` gets rotateX(-pitch) with the pixel nudge so HTML labels
    // stay readable under vector tilt (Vizrt-style billboard). Set false for translate-only correction.
    htmlMarkerBillboardFromPitch: true,
    // When true (default) and Mapbox vector basemap is active: country/city/capital + fill pills use
    // mapboxgl.Marker (same projection as GL fill layers). Set false to keep Leaflet pane div markers.
    useMapboxNativeBasemapLabels: true,
    // true = applied story markers use mapboxgl.Marker (tracks tilt like GL). Default false = Leaflet + tilt nudge.
    useMapboxNativeStoryMarkers: false,

    // Mapbox GL (vector basemap): how hard to keep tiles in memory / when to refetch.
    // You cannot keep *every* world tile loaded; Mapbox always loads the viewport. These knobs reduce
    // eviction and optional HTTP re-fetches so panning back to a recent area feels instant.
    // See Mapbox GL Map: maxTileCacheSize, minTileCacheSize, refreshExpiredTiles, fadeDuration.
    mapboxGL: {
      // Approx. max tiles per source before eviction (integer). Omit or null = Mapbox default (viewport-based).
      maxTileCacheSize: 512,
      // Minimum tiles to try to retain (helps large screens / kiosks with RAM).
      minTileCacheSize: 128,
      // false = do not re-request tiles when HTTP cache says they expired (can reduce visible “refresh”).
      refreshExpiredTiles: true,
      // Symbol collision fade (ms). Lower = snappier labels; 0 = no fade.
      fadeDuration: 120,
      // mapbox-gl-leaflet: extra margin around the view (0–0.45) so adjacent tiles prefetch.
      // Lower = fewer tiles on cold start (faster first paint); higher = smoother pan at edges.
      layerPadding: 0.1
      // Optional: leafletUpdateIntervalMs (default in mapbox-gl-leaflet is 32). Do NOT raise much above 32 —
      // throttling GL sync makes the basemap lag Leaflet during pan so markers/labels look like they “slide”.
    },

    // Mapbox GL only: 3D terrain (DEM).
    // — Scene panel → BASEMAP: “3D terrain” checkbox overrides enabled here (saved in touch_basemap_settings)
    //   unless the active story JSON sets terrain.enabled (story wins for that field).
    // — Relief is visible when you tilt the camera (▲ / vector tilt control). Pitch 0 = mostly flat look.
    // — ON AIR (Scene panel closed): DEM applies if enabled. OFFLINE (Scene open): DEM is off unless
    //   keepTerrainInGraphicsMode is true (default true so “enabled” matches what you see while editing).
    // — Requires mapbox-vector basemap + token; local-vector / offline tiles skip DEM. Globe + terrain can
    //   look subtle or glitchy in some Mapbox builds — try mercator in Basemap if needed.
    // — Scene JSON `terrain.enabled: false` overrides this until another scene loads.
    mapboxTerrain: {
      enabled: true,
      // When true, DEM waits for first GL `idle` (vector paints first). If terrain never appears after long
      // motion, try false; a 4.5s fallback also forces apply when idle is slow.
      deferApplyUntilIdle: true,
      // >1 makes hills pop more when tilted (try 1.5–2 over mountains).
      exaggeration: 1.65,
      url: 'mapbox://mapbox.mapbox-terrain-dem-v1',
      tileSize: 512,
      maxzoom: 14,
      sourceId: 'touch-mapbox-dem',
      encoding: 'mapbox',
      // false = flat map while Scene panel open (easier 2D label alignment). true = keep DEM in OFFLINE too.
      keepTerrainInGraphicsMode: true
    },

    // Mapbox custom-style tile prewarm (vector tiles cached by sw.js on demand).
    // This is NOT "download all world tiles". It cycles through your currently configured presets
    // (Home + slot presets) so the service worker cache is hot for your common Gulf views.
    //
    // Runs when you enter OFFLINE mode (Scene panel opens) so it doesn't interfere during ON AIR.
    mapboxStyleTilePrewarm: {
      enabled: true,
      // One prewarm run per UTC day
      cacheKey: 'touch_mapbox_style_prewarm_day_utc',
      // Home + up to 4 slots => 5 views total by default
      maxViews: 5,
      // Safety timeouts; tile fetches may still be in-flight until idle
      maxMsPerView: 3000,
      idleMs: 2500
    },

    // Preset camera transitions: optionally zoom OUT (context), travel, then zoom IN. Triggers when (1) zooming
    // in a lot to the destination, or (2) long pan at similar zoom (e.g. city→city across the Gulf). Mode:
    // - 'midpoint-country': geographic midpoint at countryZoom, then fly in.
    // - 'distance': same midpoint for the wide view (pan during out + in legs); only the wide zoom level uses
    //   the gulf/world distance blend (avoids jumping to destination center then slowly zooming in).
    presetZoomOutFirst: {
      // Off by default: one Leaflet flyTo per scene change. Must be `true` (not just omitted) for two-stage
      // wide view; localStorage from Basemap → Advanced camera can still override.
      enabled: false,
      mode: 'distance',
      // midpoint-country mode
      countryZoom: 8,
      // If the destination is within (or very near) the current viewport footprint,
      // skip the intermediate zoom-out leg to avoid the “unnecessary zoom out” feel.
      // We use a viewport-based heuristic by default; this absolute floor is a safety net.
      // `0` means “no absolute floor” (viewport rule only).
      minIntermediateMoveDeg: 0,

      // Viewport-based rule:
      // require center-to-center move distance (in degrees) to be at least
      // `minIntermediateMoveViewportFraction * halfViewportSpanDeg`
      // where halfViewportSpanDeg ≈ half of the current bounds width/height.
      minIntermediateMoveViewportFraction: 0.75,
      // Distance score:
      // - distDeg <= gulfDistDeg   → intermediate zoom ~ gulfZoom
      // - distDeg >= worldDistDeg  → intermediate zoom ~ worldZoom
      gulfDistDeg: 20,
      worldDistDeg: 70,
      // Intermediate zoom values (Leaflet zoom levels).
      gulfZoom: 6.15,
      worldZoom: 4.5,
      // Distance mode only: never pull back wider than this zoom (higher = closer / more “Gulf”, less “world”).
      // Blended zoom is clamped with Math.max(..., minWideZoom). Set to 4–4.5 to allow full world-style zoom-out.
      minWideZoom: 6.15,
      // Must zoom out at least this much before we do the two-stage animation.
      minIntermediateZoomDelta: 0.75,
      // Original two-stage gate: destination more zoomed-in than current AND large zoom delta.
      minZoomDeltaForTwoStage: 2.5,
      // Long pan at similar zoom (e.g. Doha → Oman both ~z12): still zoom out → travel → zoom in.
      // Center distance in degrees (√(Δlat²+Δlng²)); ~1° ≈ 111 km at equator.
      minPanDegForTwoStage: 1.0,
      // Require both current and target zoom ≥ this so we only “pull out for context” when already regional+.
      minZoomForPanTwoStage: 8,
      // Legacy UI keys (BASEMAP sliders may still write these): two-stage leg durations are split by
      // pan + zoom “effort” per Leaflet flyTo so out-leg and in-leg perceived speed match.
      stage1Ratio: 0.6,
      camOutPct: 25,
      camTravelPct: 45,
      camInPct: 30,
      // If stage2 becomes extremely short, clamp it so the zoom-in still reads well.
      minStage2Sec: 0.25,
      // Two-stage only: minimum total camera time (seconds) even if variable fly computed a tiny value
      // (same zoom + long pan → zoomDelta≈0). Capped at 12s with story-manager clamp.
      minTwoStageFlySec: 6,
      // Optional ceiling for two-stage total (defaults to same global clamp 12 in code).
      maxTwoStageFlySec: 12
    },

    // false = satellite imagery (default).
    // true  = terrain / topographic base map.
    showTerrain: false,

    // News/broadcast style: grayscale base map, higher contrast (Al Jazeera / news-graphic look).
    // Use with dark base + black pill / white labels in Scene > Labels for best match.
    newsStyle: false,

    // Sea layer tint (news style): colour + opacity 0–1. Same idea as water overlay.
    newsStyleWaterColor:  '#0a1628',
    newsStyleWaterOpacity: 0,
    // Land layer tint (optional overlay on land). 0–1; 0 = no tint.
    newsStyleLandColor:   '#000000',
    newsStyleLandOpacity: 0,

    // Show country border lines on top of the base map.
    showBorders: true,
    // When true, land borders are on by default (checkbox checked on load and after reset). When false, user must check the box.
    enableLandBorders: true,
    // Which boundary layers to show when "Land Borders" is checked (Mapbox vector only). Array or single string.
    // - 'admin0': international land boundaries from the Mapbox style (no coastline ring around landmasses).
    // - 'admin1': state/province borders
    // - 'country': line overlay from mapbox.country-boundaries-v1 (same geometry as fills; includes coast unless you also use admin0).
    // Default ['admin0']: land borders only. Filled countries also get a country_boundaries outline so strokes match fills.
    // If the style has no admin-0 boundary layers, we fall back to the country overlay.
    // Use ['admin0','country'] to prefer admin0 when present, else country overlay. ['country'] alone = overlay (incl. shore).
    // Set landBordersUseBoundariesTileset: true to add admin0/admin1 in code (Mapbox Boundaries API) for styles without them.
    landBordersLayers: ['admin0'],
    // When true and at least one country is filled, hide global admin0 lines so only fill-matched outlines show (no double stroke).
    landBordersHideAdmin0WhenFilled: false,
    // When using 'country' overlay: drop segments with explicit maritime/coast flags (tiles rarely tag land lines with iso).
    // Coast toggle still uses stronger heuristics (incl. empty iso) for shore. Set true for full outline incl. coast.
    landBordersCountryOverlayIncludeCoastlines: false,
    // When true, admin0/admin1 are drawn from mapbox.boundaries-admLines-v4 in code (like country_boundaries),
    // so they work with custom styles. When false, we use the style's admin layers or fall back to country overlay.
    landBordersUseBoundariesTileset: false,
    // When true, do not set line-width on the style's admin boundary layers; the style's width (including zoom-based) is used.
    // When false, our Border thickness control sets a constant line-width and overrides the style.
    landBordersUseStyleLineWidth: false,
    // Land borders by map type:
    // - Raster (Leaflet): Land Borders checkbox uses our Natural Earth overlay only.
    // - Mapbox (vector): when true, checkbox uses our overlay on top of Mapbox; when false, only Mapbox style borders (no overlay).
    // Note: Our overlay uses Natural Earth (ne_10m). It will not align perfectly with satellite imagery
    // because NE and the satellite provider use different data sources. For Dark/Light basemaps, set to false
    // to use Mapbox’s built-in boundaries (aligned with those styles). Satellite will still show our overlay when true.
    showLandBordersOnVectorBasemap: true,

    // City label mode:
    //   'all'      – all major cities, zoom-aware (more appear as you zoom in)
    //   'capitals' – capital cities only, always visible
    //   false      – no city labels
    cityLabels: "capitals",
    // Intended: when true on vector basemaps, rely on Mapbox place labels and skip our Leaflet city markers.
    // Current behavior: map-core still loads Natural Earth populated places for the city/capital catalog and
    // keeps drawing those markers (search + REGIONS picks use getCityEntries from that catalog). Mapbox labels
    // may still appear from the style — they are not the single source of truth for city search yet.
    useMapboxPlaceLabelsWhenVector: true,

    // ---------------------------------------------------------
    // Base map: shown when you launch the URL; also used for new scenes.
    // Home button loads the scene set as Home in the Save tab (or simple default if none).
    // ---------------------------------------------------------
    // Single catalog-driven basemap; first paint uses Mapbox streets-v12 until a style is saved.
    defaultBasemap: 'basemap',
    defaultGreyscale: false,
    // 0..100 (only relevant when greyscale is on)
    defaultGreyscaleAmount: 82,
    // Map basemap brightness % (40–160). 100 = CSS brightness(1). Stored in touch_basemap_settings basemap.brightness.
    defaultMapBrightness: 100,
    // Scene panel docked width (px). Capped in CSS by min(..., 100vw - 72px) so the map keeps a strip.
    scenePanelWidthPx: 550,
    // When true, Scene panel uses purple/fuchsia chrome only while the map is on Satellite.
    // When false (default), Satellite uses the same black monochrome Scene panel as Custom / Dark / Light.
    scenePanelPurpleThemeForSatellite: false,
    // 0..1 tint opacity
    defaultWaterTintOpacity: 0,
    defaultLandTintOpacity: 0,

    // Legacy toggle kept for compatibility; provider now controls engine.
    preferVectorBasemapForTint: true,
    // Apply tint on Mapbox level using dedicated tint layers (not Leaflet overlays).
    enableVectorTintOnBasemap: true,

    // When true, in ON AIR mode with sea/land tint on, pan and zoom are disabled.
    // Set to false to always allow pan/zoom (e.g. when tints are stable and look good at all zoom levels).
    lockMapWhenTintActiveInOnAir: false,

    // Sea tint is hidden when zoomed in beyond this level (avoids gap/overlap at close zoom).
    // e.g. 16 = no sea tint at zoom 17–18 only; 0 = always show sea tint.
    maxZoomForSeaTint: 16,

    // Below this zoom level, map labels are hidden (country names, city names, sea names, custom labels).
    // Marker labels (on placed markers) are not affected. If labels don't show when checkboxes are on, zoom in or lower this (e.g. 4).
    minZoomForLabels: 4,

    // Fills panel: country + city-fill name pills. Hidden when map zoom is *below* this (Leaflet: lower number = more zoomed out).
    // Use 2 so names stay visible at continental/regional zoom and hide only at true world scale (z0–1). Basemap label
    // checkboxes still use minZoomForLabels above.
    minZoomForFillLabels: 2,

    // Max distance (screen pixels) Scene panel edit mode may drag map labels from anchor for city/capital,
    // fill labels, and custom text. Sea names use seaLabelDragMaxPixels (smaller, fine nudge only).
    labelDragMaxPixels: 30,

    // Country label drag: use actual country bounding box (set to large fallback if bounds unavailable)
    countryLabelDragMaxPixels: 300,

    // Preset marker symbol: max screen pixels the label pill may be dragged from its default spot (below icon), per axis (±).
    markerLabelDragMaxPixels: 100,

    // Basemap sea-name labels only: max pixel drag from anchor (10–15 typical) so labels stay near water.
    seaLabelDragMaxPixels: 120,

    // Smoother zoom: smaller steps = less jump per wheel notch or +/- click.
    // zoomSnap: zoom level snaps to multiples of this (e.g. 0.25 = quarter levels).
    // zoomDelta: change per mouse wheel step (same scale as zoomSnap).
    // wheelPxPerZoomLevel: pixels to scroll for one full zoom level (higher = smoother wheel).
    // zoomButtonStep: change per +/- button click.
    zoomSnap: 0.25,
    zoomDelta: 0.25,
    wheelPxPerZoomLevel: 320,
    zoomButtonStep: 0.5,
    // Fly-style zoom (buttons + wheel): duration in seconds; lower = snappier.
    // Two-finger pinch: same zoomSnap as wheel; live + release use setZoomAround (no flyTo — avoids re-center pan).
    zoomFlyDuration: 0.75,
    zoomFlyEaseLinearity: 0.25,
    // Mapbox vector only: toolbar / corner +/- use Leaflet flyTo for this long (seconds). Esri/raster stays instant.
    zoomButtonFlyDuration: 0.55,

    // Default camera fly length (seconds) when localStorage has no `touch_preset_fly_duration_sec` yet.
    // Basemap → Fly duration slider (0.5–6 s) persists there. Legacy `presetFlyFixedDurationSeconds` is a fallback alias.
    presetFlyDurationSeconds: 2,
    presetFlyFixedDurationSeconds: null,

    // Variable preset fly (when fixed off and presetFlyFixedDurationSeconds is null):
    //   seconds = clamp( min, max, zoomDelta×presetFlyVariableZoomCoeff + dist×presetFlyVariableDistCoeff )
    // dist = √(Δlat²+Δlng²) in degrees. Max was 2.5s — too fast for long same-zoom pans (e.g. Gulf city→city).
    presetFlyVariableMinSec: 0.25,
    presetFlyVariableMaxSec: 6,
    presetFlyVariableZoomCoeff: 0.25,
    presetFlyVariableDistCoeff: 0.05,
    // Maximum scenes per story (Story Manager). Server uses this at startup; browser BASEMAP slider + header sync the live limit without restart.
    maxScenesPerStory: 12,

    // Multiplier on (zoom×zoomCoeff + dist×distCoeff) before min/max clamp. BASEMAP slider (fixed fly off) overrides via localStorage.
    presetFlyVariableSpeedMultiplier: 1.5,
    // Deprecated: was Basemap “transition speed” multiplier; fly and fades are set directly now.
    presetSceneTransitionSpeedPercent: 100,

    // Optional: one easeLinearity for every preset fly leg. null = BASEMAP transition effect (leg A softer than leg B).
    presetFlyEaseLinearity: null,

    // Preset crossfade when switching scenes (ms). Sliders in BASEMAP persist to localStorage.
    presetTransitionFadeOutMs: 200,
    presetTransitionFadeInMs: 200,
    // Same-basemap preset: fade in all new story markers together (BASEMAP checkbox + localStorage).
    presetMarkersFadeInParallel: true,

    // When true: toolbar quick slots / story library scene opens use a short capped fly + fast crossfade
    // (legacy “snappy slot” behavior). When false (default): same full preset fly + crossfade as Basemap
    // sliders (symmetric Scene1 ↔ Scene2 on camera).
    toolbarSlotUsesQuickSceneTransition: false,

    // Before an animated preset fly, briefly jump the Mapbox view to the destination and wait for `idle`
    // so vector/raster tiles warm the cache, then restore — reduces empty tiles mid-flight.
    // Default off: a visible veil (or the jump itself) reads as a blank beat before flyTo; enable if
    // you prefer fewer gray tiles during long flies.
    prefetchTilesBeforePresetFly: false,
    // Safety cap if `idle` never fires (slow network / style loading).
    prefetchTilesBeforePresetFlyTimeoutMs: 6500,
    // Only used when prefetch is on. 1 = fully hide the warm-up jump (brief solid cover); lower values
    // reduce the “black screen” feel but may show a flash of the destination; 0 = no overlay (tiles still warm).
    prefetchPresetFlyVeilOpacity: 1,

    // Default map camera when nothing is restored from localStorage (see persistLastMapView), when creating
    // a brand-new empty story, and when resetting to fresh base map (no preset). Switch with:
    //   'qatar' — Qatar peninsula (default for this deployment)
    //   'world' — low-zoom global overview
    startupView: 'qatar',
    // Default camera for Qatar (matches “whole peninsula + Gulf to the east”, city/road labels). Tweak here.
    startupMapViewPresets: {
      qatar: { lat: 25.3, lng: 51.02, zoom: 9.25 }
      // world: { lat: 20, lng: 0, zoom: 2 }
    },

    // Qatar-only deployment: pan/zoom locked to Qatar + nearby Gulf waters; Qatar land + maritime lines from
    // Mapbox country-boundaries (segments tagged QA/QAT). Basemap tiles still show neighbours inside the box;
    // set enabled false for a movable world map.
    qatarOnlyMap: {
      enabled: true,
      // Leaflet maxBounds [[south, west], [north, east]] — widen slightly for sea / Hawar context.
      maxBounds: [[24.42, 50.52], [26.48, 51.98]],
      minZoom: 7,
      maxZoom: 18,
      maxBoundsViscosity: 1,
      // Stroke for the Qatar-only overlay (Scene panel border colour still applies elsewhere).
      boundaryLineWidth: 2.2,
      // Hide the ON AIR world overview minimap (not meaningful when the main map is already regional).
      hideOnAirMinimap: true
    },

    // When false, every load uses startupMapViewPresets / TOUCH_getStartupMapView (same Qatar framing each time).
    // When true, restores last pan/zoom from localStorage (touch_last_map_view).
    persistLastMapView: false,

    // When true (default): panning stops at the world edge (Web Mercator limits) so you don’t see empty voids.
    // Set false for unconstrained pan (e.g. debugging).
    panWithinWorldBounds: true,
    // 0..1 — how hard the map sticks to the world box (1 = no overscroll; 0.85 = slight rubber-band).
    worldBoundsViscosity: 1,

    // After a full page load: when true, auto-apply the first scene in the active story (same id as quick slot 1
    // if assigned). When false (default): map stays plain after reset unless the user opened Ready to Present
    // from home (?present=1 / session), or landed with ?storyId=… — those paths still load the first scene so
    // markers/fills show. Set true to always apply first scene whenever an active story exists after load.
    startupFlyToHomePreset: false,

    // SAT ↔ custom: default is crossfade only (old basemap fades out while new fades in — no zoom jump).
    // Set enabled: true for zoom-out → swap → zoom-back (also used for fly-back after swap).
    // Skipped automatically for preset load / startup / applying saved basemap JSON (see switchBasemap opts).
    basemapSwitchTransition: {
      enabled: false,
      crossfadeMs: 640,
      zoomOutLevels: 2,
      flyOutDuration: 0.55,
      flyInDuration: 0.72,
      easeLinearity: 0.28
    },

    // ON AIR: top-right world overview + orange box = current main-map view (set false to disable).
    onAirMinimapEnabled: true,
    // Optional Leaflet tile URL template (default: Carto light, no labels).
    // onAirMinimapTileUrl: 'https://{s}.basemaps.cartocdn.com/light_nolabels/{z}/{x}/{y}{r}.png',

  },

  // -----------------------------------------------------------
  //  MAP LABEL COLOURS
  //  Change any value here — no need to touch CSS or JS.
  //  Accepts any valid CSS colour: '#rrggbb', 'rgba(...)', 'red', etc.
  // -----------------------------------------------------------
  mapLabels: {

    // Country name labels (text colour; pill defaults to black in UI)
    countryColor:    '#ffffff',

    // Capital city name labels (text on white pill)
    capitalColor:    '#000000',

    // Single colour for land borders and coastlines (Scene panel: Borders & Coastlines)
    borderCoastlineColor: '#ffffff',
    // Country border line width (0.5–5). Overridden by UI thickness controls when set.
    landBorderThickness: 1.2

  },

  // -----------------------------------------------------------
  //  MAP LABEL POSITION OFFSETS
  //  Fine-tune label placement without touching source code.
  //  Units are degrees (lat/lng). Positive lat moves up (north).
  //  Positive lng moves right (east).
  // -----------------------------------------------------------
  mapLabelOffsets: {
    countries: {
      // Optional default nudge applied to all country labels.
      _default: { lat: 0, lng: 0 },

      // Override by ISO3 code OR country name.
      // Example:
      // IND: { lat: 0.18, lng: -0.45 },
      // "SAUDI ARABIA": { lat: -0.08, lng: 0.12 }
    },
    seas: {
      // Optional default nudge applied to all sea labels.
      _default: { lat: 0, lng: 0 },

      // Override by exact sea label text.
      // Example:
      // "BLACK SEA": { lat: -0.3, lng: 0.2 },
      // "BAY OF BENGAL": { lat: 0.25, lng: -0.2 }
      //
      // Optional per-sea lat/lng nudges only (no rotation). Pixel drags persist in
      // touch_basemap_settings.basemapLabelOffsets.seas[].dx / .dy.
    },
    cities: {
      // Optional default nudge applied to all city labels.
      _default: { lat: 0, lng: 0 },

      // Override by exact city label text (for cities not in the built-in coastal list).
      // Many coastal cities (e.g. Mumbai, Chennai, Lagos) have built-in inland nudges in map-core.js
      // so the dot stays on land at all zoom levels; add more here as needed.
      // Example: "Lagos": { lat: 0.05, lng: 0.12 }
    }
  },

  // -----------------------------------------------------------
  //  COUNTRY HIGHLIGHT PRESETS  (Map Style panel)
  //  Each preset fills multiple countries instantly in one click.
  //  Groups inside a preset each get their own solid colour.
  //  ISO3 = 3-letter country code (e.g. 'RUS', 'UKR', 'USA').
  //  basemap: 'basemap' | 'satellite'  (optional)
  //  newsStyle: true = grayscale land + dark blue water; false/omit = normal map (saved when saving preset from UI)
  // -----------------------------------------------------------
  countryHighlights: {

    // ── Local self-hosted vector styles (recommended for tint stability) ─────
    // When enabled and a style URL exists for the selected basemap, the app
    // uses local vector tiles (MapLibre/Mapbox-GL style URL) before Mapbox cloud.
    // Example URL (tileserver-gl default): http://localhost:8080/styles/basic/style.json
    localVectorEnabled: true,
    localVectorStyles: {
      basemap: '',
      satellite: ''
    },

    // ── Mapbox token ──────────────────────────────────────────────────────────
    // Get a FREE token at https://account.mapbox.com/ (50k map loads/month free).
    // When set, extra "MB DARK / MB LIGHT / MB SAT" basemap buttons appear in the
    // Map Style panel — Mapbox tiles have accurate, up-to-date political borders.
    // Leave blank ('') to use free CartoDB/ArcGIS tiles instead.
    // Optional Mapbox style URLs — also listed under Home → Mapbox → "From config.js" when non-empty.
    // Qatar vs world: see TOUCH_getMapboxBasemapStyleUrl() and map.startupView ('qatar' | 'world').
    mapboxQatarStyleUrl: 'mapbox://styles/mapbox/streets-v12',
    mapboxStyleUrl: '',
    mapboxSatelliteStyleUrl: '',
    // Extra named styles for the same dropdown: { label: 'My Studio style', url: 'mapbox://styles/…' } or https://… JSON.
    mapboxCustomStylePresets: [],
    // If true, automatically fall back to default Mapbox base styles when
    // custom mapboxStyleUrl fails. Keep false to strictly use your style.
    allowMapboxStyleFallback: true,
    // If true, do not fall back to raster when vector style fails.
    // Current basemap stays visible and source state becomes "vector-error".
    disableRasterFallbackWhenVectorPreferred: false,

    presets: [

      {
        name   : 'Ukraine War',
        basemap: 'basemap',
        groups : [
          { color: '#1e88e5', label: 'Ukraine',        countries: ['UKR'] },
          { color: '#e53935', label: 'Russia / Ally',  countries: ['RUS', 'BLR'] },
          { color: '#43a047', label: 'NATO neighbours', countries: ['POL', 'ROU', 'HUN', 'SVK', 'MDA', 'FIN', 'EST', 'LVA', 'LTU'] }
        ]
      },

      {
        name   : 'Middle East',
        basemap: 'basemap',
        groups : [
          { color: '#e53935', label: 'Conflict',       countries: ['ISR', 'PSE', 'LBN', 'SYR', 'YEM'] },
          { color: '#8e24aa', label: 'Iran',            countries: ['IRN', 'IRQ'] },
          { color: '#fb8c00', label: 'Gulf / Arab',     countries: ['SAU', 'ARE', 'QAT', 'KWT', 'OMN', 'BHR', 'JOR', 'EGY'] }
        ]
      },

      {
        name   : 'NATO',
        basemap: 'basemap',
        groups : [
          { color: '#1e88e5', label: 'NATO members', countries: [
            'USA','CAN','GBR','FRA','DEU','ITA','ESP','TUR','POL','NLD',
            'BEL','NOR','DNK','PRT','GRC','ROU','BGR','HUN','CZE','SVK',
            'HRV','ALB','MKD','MNE','LVA','LTU','EST','FIN','SWE','ISL','LUX','SVN'
          ]}
        ]
      },

      {
        name   : 'BRICS +',
        basemap: 'basemap',
        groups : [
          { color: '#e53935', label: 'BRICS core',    countries: ['RUS', 'CHN', 'IND', 'BRA', 'ZAF'] },
          { color: '#fb8c00', label: 'BRICS expanded', countries: ['IRN', 'SAU', 'ARE', 'ETH', 'EGY'] }
        ]
      },

      {
        name   : 'Gulf States',
        basemap: 'basemap',
        groups : [
          { color: '#fb8c00', label: 'Gulf',      countries: ['SAU', 'ARE', 'QAT', 'KWT', 'OMN', 'BHR'] },
          { color: '#8e24aa', label: 'Iran / Iraq', countries: ['IRN', 'IRQ'] },
          { color: '#e53935', label: 'Yemen',      countries: ['YEM'] }
        ]
      },

      {
        name   : 'Active Conflicts',
        basemap: 'basemap',
        groups : [
          { color: '#e53935', label: 'Active war',   countries: ['UKR', 'PSE', 'SDN', 'MMR', 'YEM', 'SYR', 'ETH', 'SOM', 'CAF', 'MLI'] },
          { color: '#fb8c00', label: 'High tension',  countries: ['IRN', 'ISR', 'LBN', 'PRK', 'PAK'] }
        ]
      }

    ]

  },

  // -----------------------------------------------------------
  //  LIVE DATA  (flight tracking + maritime vessel tracking)
  //  Master enable per feature. When false, the LAYERS row stays visible but
  //  its checkbox is disabled (deployments can turn a source off entirely).
  // -----------------------------------------------------------
  liveData: {

    // Live flight tracking via OpenSky ADS-B (fetches /api/flights/all every 60 s)
    flights:  false,

    // MarineTraffic live vessel tracking (loads an iframe when activated)
    maritime: false,

    // Nautical chart overlay (OpenSeaMap tile layer)
    nauticalChart: false

  },

  // -----------------------------------------------------------
  //  NEWS & INTELLIGENCE LAYER
  // -----------------------------------------------------------
  newsLayer: {

    // Master switch — false disables ALL news fetching, hotspot dots,
    // RSS parsing and auto-refresh. Lightest mode for the app.
    enabled: false,

    // When false: do not mount the bottom-left LAYERS / LIVE panel or the bottom
    // conflicts legend (#layers-panel, #map-legend). Set true to restore RSS UI.
    showLayersPanelUi: false,

    // 'static'  – markers/zones only, no pulse animations (still-map / TV output mode)
    // 'live'    – full interactive mode with pulsing markers and click popups
    mode: 'live',

    // How often to auto-refresh event data (seconds). 0 = manual only.
    refreshInterval: 120,  // 2 min for broadcast

    // ── News event hotspot dots ──────────────────────────────
    hotspots: {
      enabled:      false,
      // How far back to fetch events: '6h' | '24h' | '7d'
      timespan:     '24h',
      // Max markers to show (GDELT returns up to 250)
      maxEvents:    150,
      // Which categories to display (remove a category to hide it)
      // Options: 'conflict' | 'protest' | 'disaster' | 'political'
      categories:   ['conflict', 'protest', 'disaster', 'political']
    },

    // ── Clickable headline popups ────────────────────────────
    newsPopups: {
      enabled: false
    },

    // When RSS/classification yields no dots (offline, Live Server without /api/rss, or empty feeds),
    // show a few Gulf demo markers so the legend and layers are visibly wired. Set false for strict prod.
    fallbackDemoMarkers: true

  },

  // -----------------------------------------------------------
  //  DEBUG MODE
  //  true  = start with orange drawn paths + dot markers visible.
  //  false = start in broadcast mode (ghost trail only, no dots).
  // -----------------------------------------------------------
  debugMode: false,

  // -----------------------------------------------------------
  //  PATH LINE STYLE  (shown when debug paths are OFF)
  //  Contrail uses weight+1, orange “ahead” uses weight+2 (pathanimations.js).
  //  White dash pattern: src/css/pathanimations.css → .anim-path-flow
  //  Dash *scroll* speed: pathLine.contrailFlowPps (pathanimations.js rAF — not CSS duration).
  // -----------------------------------------------------------
  pathLine: {
    // Stroke thickness in screen pixels.
    weight:  2,
    // 0 = invisible, 1 = fully solid. 0.08-0.15 = ghost trail.
    opacity: 0.08,
    // Blur radius in pixels — softens edges into a haze. 2-6 is typical.
    blur: 4,
    // Leaflet polyline smoothing (higher = rounder path through vertices). ~1–2.5.
    tubeSmoothFactor:  1.5,
    aheadSmoothFactor: 1.5,
    trailSmoothFactor: 1.75,

    // Contrail: how fast dashes slide along the stroke (screen px/s). Higher = faster.
    // One pattern cycle ≈ (--contrail-dash + --contrail-gap) px in pathanimations.css (default 50).
    // Example: 50px pattern, want ~1s per cycle → 50. Want ~20ms/cycle → 2500.
    contrailFlowPps: 160 //Dash spped control
  },

  // -----------------------------------------------------------
  //  PATH ANIMATIONS  (jet / missile)
  // -----------------------------------------------------------
  pathAnimations: {
    // true = top-right 🔍 Leaflet control for path debug dots (off by default; use Debug panel instead).
    mapDebugToggle: false,

    // Circular path detection:
    // BOTH the winding check AND the gap check must pass.
    //
    // circularAngleTolerance     - total turning angle within this many degrees of 360.
    //                              60 = accepts 300-420 degrees.
    //
    // Gap check - EITHER sub-check passing is enough:
    //   circularPixelThreshold        - absolute: gap < N screen pixels (catches small circles)
    //   circularRelativeGapThreshold  - relative: gap < N x drawn-radius
    //                                   0.5 = gap must be < 50% of the circle radius
    //                                   Lets large circles tolerate a bigger absolute gap.
    circularAngleTolerance:        60,
    circularPixelThreshold:       150,
    circularRelativeGapThreshold:  0.5,

    // After curve smoothing, resample to evenly spaced points: screen px per sample (lower = denser, curvier).
    resamplePixelsPerPoint: 2.5,

    jet: {
      // true  = animation loops indefinitely (with loopDelay pause + effects).
      // false = plays once, marker rests at end position.
      loop: false,

      // true  = if the drawn path is detected as circular, the path is
      //         automatically closed and the marker travels the loop
      //         continuously with NO pause or fade.
      // false = circular paths are treated the same as linear paths.
      closedLoop: true,

      // Fade and scale effects apply to linear loops only.
      fade: false,
      scale: false,

      // How long (ms) the jet pauses (invisible) between linear loops.
      loopDelay: 3000,

      // Percentage of path length for each effect (0-50).
      loopFadeOut:  20,
      loopFadeIn:   20,
      loopScaleOut: 0,
      loopScaleIn:  20,

      // Movement speed multiplier. Higher = faster.
      speed: 1
    },

    missile: {
      loop: true,
      // Missiles always travel as a linear path (launch → impact).
      // Circular loop detection is jet-only; missiles use scale/fade effects.
      closedLoop: false,
      fade: true,
      scale: true,
      loopDelay: 3500,
      loopFadeOut:  10,
      loopFadeIn:   10,
      loopScaleOut: 30,
      loopScaleIn:  30,
      speed: 1
    },

    airstrike: {
      // Airstrike jet flies A→B, drops bomb at B, then continues off-screen.
      // No looping — single pass only.
      loop: true,
      closedLoop: false,
      fade: false,
      scale: false,
      loopDelay: 4000,

      // Movement speed multiplier. Higher = faster.
      speed: 2.5,

      // Bomb scale-down (fall) duration in ms — same for every path length so fall speed matches.
      bombFallMs: 800
    },

    // Missile impact sprite anchor calibration (0..1 ratios within sprite box).
    // Keeping Y near top prevents apparent geo-shift at world zoom levels.
    impactFx: {
      anchorXRatio: 0.5,
      anchorYRatio: 0.5   // center explosion on drop point (was 0.2, which shifted effect down)
    }

  }

};

/**
 * Single logical basemap slot (`basemap`). Legacy satellite/dark/light values in storage are ignored here;
 * style URL comes from `touch_basemap_settings.basemap` + MapCore startup resolution.
 */
window.TOUCH_getPersistedDefaultBasemapType = function TOUCH_getPersistedDefaultBasemapType() {
  return 'basemap';
};

/**
 * 2–12 for X-Touch-Max-Scenes-Per-Story on scene-create (Postgres + file server). Matches BASEMAP max-scenes slider + map.maxScenesPerStory.
 */
window.TOUCH_getClientMaxScenesPerStoryForApi = function TOUCH_getClientMaxScenesPerStoryForApi() {
  try {
    const mapCfg = (window.TOUCH_CONFIG && window.TOUCH_CONFIG.map) || {};
    let n = Math.max(2, Math.min(12, parseInt(mapCfg.maxScenesPerStory, 10) || 12));
    const raw = localStorage.getItem('touch_max_scenes_per_story');
    if (raw != null && raw !== '') {
      const p = parseInt(raw, 10);
      if (!isNaN(p)) n = Math.max(2, Math.min(12, p));
    }
    return String(n);
  } catch (_) {
    return '12';
  }
};

/**
 * Scene cap + toolbar quick-slot count: signed-in Postgres users use server-stored value; file mode uses slider + config only.
 */
window.TOUCH_getEffectiveMaxScenesPerStory = function TOUCH_getEffectiveMaxScenesPerStory() {
  try {
    if (window.__touchStoriesUseDatabase && window.__touchUserMaxScenesPerStory != null) {
      const n = Number(window.__touchUserMaxScenesPerStory);
      if (Number.isFinite(n)) return Math.max(2, Math.min(12, n));
    }
  } catch (_) {}
  return parseInt(window.TOUCH_getClientMaxScenesPerStoryForApi(), 10) || 12;
};

/**
 * Default map camera for cold start (no persisted view), new empty story payloads, and fresh-base-map reset.
 * Uses TOUCH_CONFIG.map.startupView ('qatar' | 'world') and optional startupMapViewPresets overrides.
 */
window.TOUCH_getStartupMapView = function TOUCH_getStartupMapView() {
  const BUILTIN = {
    qatar: { lat: 25.3, lng: 51.02, zoom: 9.25 },
    world: { lat: 20, lng: 0, zoom: 2 }
  };
  try {
    const m = (window.TOUCH_CONFIG && window.TOUCH_CONFIG.map) || {};
    const key = String(m.startupView || 'qatar').toLowerCase() === 'world' ? 'world' : 'qatar';
    const custom = (m.startupMapViewPresets && m.startupMapViewPresets[key]) || {};
    const base = BUILTIN[key] || BUILTIN.qatar;
    const lat = Number.isFinite(Number(custom.lat)) ? Number(custom.lat) : base.lat;
    const lng = Number.isFinite(Number(custom.lng)) ? Number(custom.lng) : base.lng;
    let zoom = Number(custom.zoom);
    if (!Number.isFinite(zoom)) zoom = base.zoom;
    zoom = Math.max(2, Math.min(18, zoom));
    return { lat, lng, zoom };
  } catch (_) {
    return { ...BUILTIN.qatar };
  }
};

/**
 * Mapbox style for the BASEMAP slot when nothing is saved in touch_basemap_settings yet:
 * mapboxQatarStyleUrl when map.startupView is not 'world', else mapboxStyleUrl.
 * Home dropdown also lists these (and mapboxCustomStylePresets) explicitly.
 */
window.TOUCH_getMapboxBasemapStyleUrl = function TOUCH_getMapboxBasemapStyleUrl() {
  try {
    const ch = (window.TOUCH_CONFIG && window.TOUCH_CONFIG.countryHighlights) || {};
    const map = (window.TOUCH_CONFIG && window.TOUCH_CONFIG.map) || {};
    const worldMode = String(map.startupView || 'qatar').toLowerCase() === 'world';
    const qatarUrl = typeof ch.mapboxQatarStyleUrl === 'string' ? ch.mapboxQatarStyleUrl.trim() : '';
    const mainUrl = typeof ch.mapboxStyleUrl === 'string' ? ch.mapboxStyleUrl.trim() : '';
    if (!worldMode && qatarUrl) return qatarUrl;
    return mainUrl;
  } catch (_) {
    return '';
  }
};

/** Scene panel: optional override of `map.basemapProvider` (mapbox | esri | leaflet). Requires page reload to apply. */
(function TOUCH_applyStoredBasemapEnginePref() {
  try {
    const raw = localStorage.getItem('touch_map_engine_prefs_v1');
    if (!raw) return;
    const o = JSON.parse(raw);
    const p = o && String(o.basemapProvider || '').toLowerCase();
    if (p !== 'mapbox' && p !== 'esri' && p !== 'leaflet') return;
    window.TOUCH_CONFIG = window.TOUCH_CONFIG || {};
    window.TOUCH_CONFIG.map = window.TOUCH_CONFIG.map || {};
    window.TOUCH_CONFIG.map.basemapProvider = p;
  } catch (_) {}
})();

