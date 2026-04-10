/**
 * IconIntegration Class
 * Handles loading SVG icons from assets folder with emoji fallbacks
 */
class IconIntegration {
    constructor() {
        // Map button IDs to their corresponding SVG file paths (5-category system)
        this.iconPaths = {
            // Category 1: Static Markers (4 available assets)
            'marker-pin': 'assets/toolbar_icons/1_markers/1_pin.svg',
            'marker-radar': 'assets/toolbar_icons/1_markers/2_radar.svg',
            'marker-explosion': 'assets/toolbar_icons/1_markers/3_explosion.svg',
            'marker-flag': 'assets/toolbar_icons/1_markers/4_flag.svg',

            // Category 2: Directional Markers (1 available asset)
            'marker-soldier': 'assets/toolbar_icons/2_directional_markers/1_soldier.svg',

            // Category 3: Telestration Tools
            'tool-draw': 'assets/toolbar_icons/3_telestrators/1_draw.svg',
            'tool-arrow': 'assets/toolbar_icons/3_telestrators/2_arrow.svg',
            'tool-region': 'assets/toolbar_icons/3_telestrators/3_region.svg',
            'tool-ruler': 'assets/toolbar_icons/3_telestrators/4_ruler.svg',
            'tool-polyregion': 'assets/toolbar_icons/3_telestrators/6_polyregion.svg',
            'tool-patharrow': 'assets/toolbar_icons/3_telestrators/5_curvyarrow.svg',

            // Category 4: Path Animation Markers (2 available assets) 
            'anim-jet': 'assets/toolbar_icons/4_pathanimmarkers/1_jet.svg',
            'anim-missile': 'assets/toolbar_icons/4_pathanimmarkers/2_missile.svg',
            'anim-airstrike': 'assets/toolbar_icons/4_pathanimmarkers/3_airstrike.svg',
            'anim-vessel': 'assets/toolbar_icons/4_pathanimmarkers/4_vessel.svg',

            // Category 5: Map Controls (3 available assets)
            'tool-navigate': 'assets/toolbar_icons/5_controls/1_navigate.svg',
            'undo-last': 'assets/toolbar_icons/5_controls/2_undo.svg',
            'clear-all': 'assets/toolbar_icons/5_controls/3_clear.svg'
        };

        // Fallback emoji icons if SVG fails to load
        this.fallbackIcons = {
            // Category 1: Static Markers
            'marker-pin': '📍',
            'marker-radar': '📡', 
            'marker-explosion': '🔥',
            'marker-flag': '🏳️',
            
            // Category 2: Directional Markers
            'marker-soldier': '🪖',
            
            // Category 3: Telestration Tools
            'tool-draw': '✏️',
            'tool-arrow': '➡️',
            'tool-region': '⭕',
            'tool-ruler': '📏',
            'tool-polyregion': '⬡',
            'tool-patharrow': '↝',
            
            // Category 4: Path Animation Markers
            'anim-jet': '✈️',
            'anim-missile': '🚀',
            'anim-airstrike': '💥',
            'anim-vessel': '🚢',
            
            // Category 5: Map Controls
            'tool-navigate': '🗺️',
            'clear-all': '🗑️',
            'undo-last': '↶'
        };
        
        this.init();
    }
    
    init() {
        // Wait for DOM to be ready
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => this.loadIcons());
        } else {
            this.loadIcons();
        }
    }

    async loadIcons() {
        window.logger && window.logger.log('🎨 Starting SVG icon loading from assets...', 'system');
        
        for (const [buttonId, iconPath] of Object.entries(this.iconPaths)) {
            try {
                const response = await fetch(iconPath);
                if (response.ok) {
                    const svgText = await response.text();
                    this.updateButtonIcon(buttonId, svgText);
                } else {
                    window.logger && window.logger.warn(`⚠️ Failed to load icon for ${buttonId} from ${iconPath}:`, 'system', response.status);
                    this.useEmojiIcon(buttonId);
                }
            } catch (error) {
                window.logger && window.logger.warn(`⚠️ Error loading icon for ${buttonId}:`, 'system', error);
                this.useEmojiIcon(buttonId);
            }
        }
        
        window.logger && window.logger.log('✅ SVG icon loading complete', 'system');
    }

    updateButtonIcon(buttonId, svgText) {
        const button = document.getElementById(buttonId);
        if (button && svgText) {
            const iconDiv = button.querySelector('.icon');
            if (iconDiv) {
                iconDiv.innerHTML = svgText;
                // Ensure SVG has proper styling
                const svg = iconDiv.querySelector('svg');
                if (svg) {
                    svg.setAttribute('width', '36');
                    svg.setAttribute('height', '36');
                }
            }
        }
    }

    useEmojiIcon(buttonId) {
        const button = document.getElementById(buttonId);
        const emoji = this.fallbackIcons[buttonId];
        if (button && emoji) {
            const iconDiv = button.querySelector('.icon');
            if (iconDiv) {
                iconDiv.innerHTML = `<span style="font-size: 20px;">${emoji}</span>`;
            }
        }
    }
}

// Initialize when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    window.iconIntegration = new IconIntegration();
});