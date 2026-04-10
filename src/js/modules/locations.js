// ===== LOCATIONS MODULE =====
// Handles predefined location navigation

class LocationSystem {
  constructor(mapCore) {
    this.mapCore = mapCore;
    this.locations = {
      'ukraine': {
        coordinates: [50.4501, 30.5234],
        zoom: 6,
        name: 'Ukraine'
      },
      'middle-east': {
        coordinates: [31.7683, 35.2137],
        zoom: 6,
        name: 'Middle East'
      },
      'usa': {
        coordinates: [39.8283, -98.5795],
        zoom: 4,
        name: 'United States'
      },
      'china': {
        coordinates: [35.8617, 104.1954],
        zoom: 4,
        name: 'China'
      }
    };
  }

  goToLocation(locationKey) {
    const location = this.locations[locationKey];
    if (location) {
      this.mapCore.flyTo(location.coordinates, location.zoom);
      window.logger && window.logger.log(`🌍 Navigating to ${location.name}`, 'system');
    } else {
      window.logger && window.logger.warn(`⚠️ Unknown location: ${locationKey}`, 'system');
    }
  }

  addLocation(key, coordinates, zoom, name) {
    this.locations[key] = {
      coordinates,
      zoom,
      name
    };
  }

  getLocations() {
    return this.locations;
  }

  getCurrentLocation() {
    // This could integrate with browser geolocation API
    return null;
  }
}

// Export for global use
window.LocationSystem = LocationSystem;