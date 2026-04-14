/**
 * IconIntegration — toolbar button images.
 * - Map grid: `map-svg-01`…`22` (11×2) from all `icon_svgs` files; ids match files in order (01=Button.svg, 22=Button_margin 11.svg).
 *   In modular HTML: 01/22 = zoom; 12/11 = undo/clear. `TOUCH_FLAG_MAP_SVG_SLOT` (default map-svg-20) is unused if that toolbar button is absent; `TOUCH_isFlagPickerMapSvgTool` returns false then.
 * - On-screen drawing-tool glyphs: classic telestration art from `assets/toolbar_icons/3_telestrators` (+ controls for navigate/undo/clear).
 * Uses <img src> so paths work with the service worker and encoded filenames.
 */
const TOUCH_TOOLBAR_ICON_BASE = 'assets/icon_svgs';

const TOUCH_TELESTRATION_ICONS_BASE = 'assets/toolbar_icons/3_telestrators';
const TOUCH_CONTROLS_ICONS_BASE = 'assets/toolbar_icons/5_controls';

/**
 * Toolbar *display* only: drawing tools use pencil / circles / squares / ruler / arrows from 3_telestrators.
 * Does not change `TOUCH_resolveToolbarIconUrl` — map markers still use the icon_svgs slot for each button id.
 */
const TOUCH_TOOLBAR_DISPLAY_OVERRIDES = {
    'tool-draw': `${TOUCH_TELESTRATION_ICONS_BASE}/1_draw.svg`,
    'tool-arrow': `${TOUCH_TELESTRATION_ICONS_BASE}/2_arrow.svg`,
    'tool-region': `${TOUCH_TELESTRATION_ICONS_BASE}/3_region.svg`,
    'tool-ruler': `${TOUCH_TELESTRATION_ICONS_BASE}/4_ruler.svg`,
    'tool-patharrow': `${TOUCH_TELESTRATION_ICONS_BASE}/5_curvyarrow.svg`,
    'tool-polyregion': `${TOUCH_TELESTRATION_ICONS_BASE}/6_polyregion.svg`,
    'tool-circle_solid': `${TOUCH_TELESTRATION_ICONS_BASE}/7_circle_solid.svg`,
    'tool-circle_hollow': `${TOUCH_TELESTRATION_ICONS_BASE}/8_circle_hollow.svg`,
    'tool-square': `${TOUCH_TELESTRATION_ICONS_BASE}/9_square_solid.svg`,
    'tool-square_hollow': `${TOUCH_TELESTRATION_ICONS_BASE}/10_square_hollow.svg`,
    'tool-navigate': `${TOUCH_CONTROLS_ICONS_BASE}/1_navigate.svg`,
    'undo-last': `${TOUCH_CONTROLS_ICONS_BASE}/2_undo.svg`,
    'clear-all': `${TOUCH_CONTROLS_ICONS_BASE}/3_clear.svg`
};

/** All 22 SVGs under icon_svgs, stable export order (Button → Button 2–10 → margin set). */
const TOUCH_TOOLBAR_SVG_FILES = [
    'Button.svg',
    'Button 2.svg',
    'Button 3.svg',
    'Button 4.svg',
    'Button 5.svg',
    'Button 6.svg',
    'Button 7.svg',
    'Button 8.svg',
    'Button 9.svg',
    'Button 10.svg',
    'Button_margin.svg',
    'Button_margin-1.svg',
    'Button_margin 2.svg',
    'Button_margin 3.svg',
    'Button_margin 4.svg',
    'Button_margin 5.svg',
    'Button_margin 6.svg',
    'Button_margin 7.svg',
    'Button_margin 8.svg',
    'Button_margin 9.svg',
    'Button_margin 10.svg',
    'Button_margin 11.svg'
];

/**
 * Legacy toolbar button ids mapped to the same slot/file index (stories, pathanimations, telestration dock).
 */
const TOUCH_LEGACY_ICON_IDS_BY_SLOT = [
    'marker-pin',
    'marker-radar',
    'marker-explosion',
    'marker-flag',
    'marker-soldier',
    'tool-circle_solid',
    'tool-circle_hollow',
    'tool-region',
    'tool-square',
    'tool-square_hollow',
    'tool-draw',
    'tool-arrow',
    'tool-ruler',
    'tool-polyregion',
    'tool-patharrow',
    'anim-jet',
    'anim-missile',
    'anim-airstrike',
    'anim-vessel',
    'tool-navigate',
    'undo-last',
    'clear-all'
];

/** Public: 22 map toolbar slots from icon_svgs; modular: placement in `#touch-vehicles-personnel-mount`, utilities in `#touch-toolbar-map-icons`. */
window.TOUCH_MAP_SVG_TOOLBAR_IDS = TOUCH_TOOLBAR_SVG_FILES.slice(0, 22).map((_, i) => `map-svg-${String(i + 1).padStart(2, '0')}`);

/** Map grid cell that opens the flag strip + places on-map flag markers (row 5 col 2 in current `index.html` grid order). */
window.TOUCH_FLAG_MAP_SVG_SLOT = 'map-svg-20';

function encodeAssetPath(path) {
    return path.split('/').map((seg) => encodeURIComponent(seg)).join('/');
}

/**
 * Base URL for resolving `assets/...` paths. Prefer `document.baseURI` so entries like
 * `/pages/basemap.html` + `<base href="/">` still resolve to `/assets/...`, not `/pages/assets/...`.
 */
function getToolbarAssetResolutionBase() {
    try {
        if (typeof document !== 'undefined' && document.baseURI) return document.baseURI;
    } catch (_) {}
    return typeof window !== 'undefined' ? window.location.href : '';
}

/** @param {string} displayPath relative path or data: URL */
function resolveToolbarIconImgUrl(displayPath, href) {
    if (!displayPath) return '';
    if (displayPath.startsWith('data:')) return displayPath;
    const base = href || getToolbarAssetResolutionBase();
    return new URL(encodeAssetPath(displayPath), base).href;
}

function buildToolbarIconPaths() {
    const base = TOUCH_TOOLBAR_ICON_BASE;
    const files = TOUCH_TOOLBAR_SVG_FILES;
    const legacy = TOUCH_LEGACY_ICON_IDS_BY_SLOT;
    const mapIds = window.TOUCH_MAP_SVG_TOOLBAR_IDS;
    const out = {};
    const nMap = mapIds.length;
    for (let i = 0; i < nMap; i++) {
        const rel = `${base}/${files[i]}`;
        out[mapIds[i]] = rel;
        const leg = legacy[i];
        if (leg) out[leg] = rel;
    }
    for (let i = nMap; i < files.length && i < legacy.length; i++) {
        const leg = legacy[i];
        if (leg) out[leg] = `${base}/${files[i]}`;
    }
    /* Extra map-svg keys if toolbar id list is shorter than files (defensive). */
    for (let i = nMap; i < files.length; i++) {
        out[`map-svg-${String(i + 1).padStart(2, '0')}`] = `${base}/${files[i]}`;
    }
    /* Legacy `marker-flag` shared index 3 with map-svg-04 (Button 4) — real flag art is `Button_margin 9.svg` (same as map-svg-20). */
    out['marker-flag'] = `${base}/Button_margin 9.svg`;
    /* `map-svg-20` = files[19] → `Button_margin 9.svg`; no override needed. */
    return out;
}

/** Absolute URL for a toolbar button id (map markers, path animations, FX). No legacy onmap_assets. */
window.TOUCH_resolveToolbarIconUrl = function TOUCH_resolveToolbarIconUrl(buttonId) {
    try {
        const rel = buildToolbarIconPaths()[buttonId];
        if (!rel) return null;
        return new URL(encodeAssetPath(rel), getToolbarAssetResolutionBase()).href;
    } catch (_) {
        return null;
    }
};

/**
 * Map tools that open the flag strip and place Iran/USA WebP sprites on the map (toolbar uses pennant SVG for this id only).
 */
window.TOUCH_isFlagPickerMapSvgTool = function TOUCH_isFlagPickerMapSvgTool(buttonId) {
    const b = String(buttonId || '').trim();
    const slot = typeof window !== 'undefined' && window.TOUCH_FLAG_MAP_SVG_SLOT ? String(window.TOUCH_FLAG_MAP_SVG_SLOT) : 'map-svg-20';
    if (typeof document === 'undefined' || !document.getElementById(slot)) return false;
    return b === slot;
};

class IconIntegration {
    constructor() {
        this.iconPaths = buildToolbarIconPaths();
        this.init();
    }

    init() {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => this.loadIcons());
        } else {
            this.loadIcons();
        }
    }

    loadIcons() {
        window.logger &&
            window.logger.log(
                '🎨 Loading ' +
                    Object.keys(this.iconPaths).length +
                    ' toolbar slots (display: telestration/control overrides + ' +
                    TOUCH_TOOLBAR_ICON_BASE +
                    ') …',
                'system'
            );

        const href = getToolbarAssetResolutionBase();
        for (const [buttonId, iconPath] of Object.entries(this.iconPaths)) {
            const displayPath = TOUCH_TOOLBAR_DISPLAY_OVERRIDES[buttonId] || iconPath;
            const url = resolveToolbarIconImgUrl(displayPath, href);
            this.setButtonIconImg(buttonId, url, displayPath);
        }

        document.querySelectorAll('.touch-tele-mirror[data-mirror-target]').forEach((mirrorBtn) => {
            const targetId = mirrorBtn.getAttribute('data-mirror-target');
            if (!targetId) return;
            const displayPath =
                TOUCH_TOOLBAR_DISPLAY_OVERRIDES[targetId] || this.iconPaths[targetId];
            if (!displayPath) return;
            const url = resolveToolbarIconImgUrl(displayPath, href);
            this.setButtonIconImgForElement(mirrorBtn, url, displayPath);
        });

        const tb = document.getElementById('broadcast-toolbar');
        if (tb) tb.classList.add('icons-loaded');

        window.logger && window.logger.log('✅ Toolbar icon <img> URLs assigned', 'system');
    }

    /**
     * @param {string} buttonId
     * @param {string} url Absolute URL to the SVG file
     * @param {string} iconPath Relative path for logging
     */
    setButtonIconImg(buttonId, url, iconPath) {
        const button = document.getElementById(buttonId);
        if (!button) return;
        this.setButtonIconImgForElement(button, url, iconPath, buttonId);
    }

    /**
     * @param {HTMLElement} button
     * @param {string} logId optional id for log messages
     */
    setButtonIconImgForElement(button, url, iconPath, logId) {
        const iconDiv = button.querySelector('.icon');
        if (!iconDiv) return;
        const id = logId || button.id || 'mirror';

        iconDiv.replaceChildren();
        const img = document.createElement('img');
        img.className = 'touch-toolbar-icon-img';
        img.alt = '';
        img.decoding = 'async';
        img.loading = 'eager';
        img.src = url;
        img.addEventListener('error', () => {
            window.logger && window.logger.warn(`⚠️ Toolbar icon failed to load: ${id} ← ${iconPath}`, 'system');
            if (iconDiv.querySelector('img') === img) iconDiv.replaceChildren();
        });
        iconDiv.appendChild(img);
    }

    clearIconSlot(buttonId) {
        const button = document.getElementById(buttonId);
        if (!button) return;
        const iconDiv = button.querySelector('.icon');
        if (iconDiv) iconDiv.replaceChildren();
    }
}

document.addEventListener('DOMContentLoaded', () => {
    window.iconIntegration = new IconIntegration();
});

window.addEventListener('load', () => {
    try {
        const ig = window.iconIntegration;
        if (!ig || typeof ig.loadIcons !== 'function' || !ig.iconPaths) return;
        const anyEmpty = Object.keys(ig.iconPaths).some((id) => {
            const wrap = document.getElementById(id)?.querySelector('.icon');
            if (!wrap) return true;
            const vis = wrap.querySelector('svg, img.touch-toolbar-icon-img');
            if (!vis) return true;
            const im = wrap.querySelector('img.touch-toolbar-icon-img');
            if (im && im.complete && im.naturalWidth === 0) return true;
            return false;
        });
        const mirrorEmpty = Array.from(document.querySelectorAll('.touch-tele-mirror[data-mirror-target]')).some((btn) => {
            const w = btn.querySelector('.icon');
            if (!w) return true;
            const im = w.querySelector('img.touch-toolbar-icon-img');
            if (!im) return true;
            if (im.complete && im.naturalWidth === 0) return true;
            return false;
        });
        if (anyEmpty || mirrorEmpty) ig.loadIcons();
    } catch (_) {}
});
