// ===== COUNTRY HIGHLIGHT MODULE (Mapbox-only) =====
// • Base-map: Mapbox vector (Dark / Light / Satellite)
// • Click-to-fill: query Mapbox country-boundaries at click → fill by iso_3166_1 (alpha-2)
// • Fills use Mapbox coordinates only (mapbox.country-boundaries-v1)
//
// Public API:
//   window.countryHighlight.initialize(map)
//   window.countryHighlight.setActive(bool)
//   window.countryHighlight.clearAll()
//   window.countryHighlight.switchBasemap(type, onDone?, opts?)
//   opts.skipViewTransition — no zoom choreography (preset load, startup, storage restore)
//   window.countryHighlight.applyPreset(preset)   — preset object from config

(function () {
  'use strict';

  // Mapbox country-boundaries-v1 uses iso_3166_1 (alpha-2). ISO3 -> ISO2 for presets (config may use ISO3).
  // English display names for FILLED list (Mapbox may return local script e.g. ישראל, فلسطين).
  const ISO2_TO_ENGLISH_NAME = {
    IL: 'Israel', PS: 'Palestine', SA: 'Saudi Arabia', AE: 'United Arab Emirates', IR: 'Iran', IQ: 'Iraq',
    SY: 'Syria', LB: 'Lebanon', JO: 'Jordan', EG: 'Egypt', YE: 'Yemen', KW: 'Kuwait', QA: 'Qatar', BH: 'Bahrain',
    OM: 'Oman', AF: 'Afghanistan', PK: 'Pakistan', IN: 'India', CN: 'China', JP: 'Japan', KR: 'South Korea',
    KP: 'North Korea', RU: 'Russia', TR: 'Turkey', TH: 'Thailand', VN: 'Vietnam', ID: 'Indonesia', MY: 'Malaysia',
    GR: 'Greece', UA: 'Ukraine', BY: 'Belarus', KZ: 'Kazakhstan', UZ: 'Uzbekistan', GE: 'Georgia', AM: 'Armenia',
    AZ: 'Azerbaijan', TJ: 'Tajikistan', TM: 'Turkmenistan', KG: 'Kyrgyzstan', MA: 'Morocco', DZ: 'Algeria',
    TN: 'Tunisia', LY: 'Libya', SD: 'Sudan', SS: 'South Sudan', ET: 'Ethiopia', SO: 'Somalia',
    US: 'United States', GB: 'United Kingdom', FR: 'France', DE: 'Germany', ES: 'Spain', IT: 'Italy',
    NL: 'Netherlands', BE: 'Belgium', PL: 'Poland', CZ: 'Czech Republic', RO: 'Romania', HU: 'Hungary',
    PT: 'Portugal', SE: 'Sweden', NO: 'Norway', DK: 'Denmark', FI: 'Finland', IE: 'Ireland', CH: 'Switzerland',
    AT: 'Austria', CA: 'Canada', MX: 'Mexico', BR: 'Brazil', AR: 'Argentina', AU: 'Australia', NZ: 'New Zealand',
    TW: 'Taiwan', HK: 'Hong Kong', SG: 'Singapore', PH: 'Philippines', BD: 'Bangladesh', LK: 'Sri Lanka',
    NP: 'Nepal', MM: 'Myanmar', KH: 'Cambodia', LA: 'Laos'
  };

  // Full list: every country/territory searchable by name. Built from ISO2 names (covers all ISO 3166-1 + overrides).
  const MORE_ISO2_NAMES = {
    GT: 'Guatemala', BZ: 'Belize', HN: 'Honduras', SV: 'El Salvador', NI: 'Nicaragua', CR: 'Costa Rica',
    PA: 'Panama', CO: 'Colombia', VE: 'Venezuela', EC: 'Ecuador', PE: 'Peru', BO: 'Bolivia', PY: 'Paraguay',
    CL: 'Chile', UY: 'Uruguay', EE: 'Estonia', LV: 'Latvia', LT: 'Lithuania', MD: 'Moldova', RS: 'Serbia',
    HR: 'Croatia', BA: 'Bosnia and Herzegovina', SI: 'Slovenia', AL: 'Albania', MK: 'North Macedonia',
    ME: 'Montenegro', SK: 'Slovakia', BG: 'Bulgaria', ER: 'Eritrea', DJ: 'Djibouti', KE: 'Kenya', UG: 'Uganda',
    TZ: 'Tanzania', RW: 'Rwanda', BI: 'Burundi', CD: 'Democratic Republic of the Congo', CG: 'Republic of the Congo',
    GA: 'Gabon', GQ: 'Equatorial Guinea', CM: 'Cameroon', CF: 'Central African Republic', TD: 'Chad',
    NG: 'Nigeria', BJ: 'Benin', TG: 'Togo', GH: 'Ghana', BF: 'Burkina Faso', ML: 'Mali', NE: 'Niger',
    MR: 'Mauritania', SN: 'Senegal', GM: 'Gambia', GN: 'Guinea', SL: 'Sierra Leone', LR: 'Liberia',
    CI: 'Ivory Coast', MW: 'Malawi', MZ: 'Mozambique', ZW: 'Zimbabwe', ZM: 'Zambia', AO: 'Angola',
    NA: 'Namibia', BW: 'Botswana', ZA: 'South Africa', LS: 'Lesotho', SZ: 'Eswatini', MG: 'Madagascar',
    MU: 'Mauritius', KM: 'Comoros', SC: 'Seychelles', PG: 'Papua New Guinea', FJ: 'Fiji', SB: 'Solomon Islands',
    VU: 'Vanuatu', NC: 'New Caledonia', WS: 'Samoa', TO: 'Tonga', KI: 'Kiribati', MH: 'Marshall Islands',
    PW: 'Palau', FM: 'Micronesia', NR: 'Nauru', TV: 'Tuvalu', CU: 'Cuba', HT: 'Haiti', DO: 'Dominican Republic',
    JM: 'Jamaica', PR: 'Puerto Rico', TT: 'Trinidad and Tobago', BS: 'Bahamas', BB: 'Barbados', GD: 'Grenada',
    LC: 'Saint Lucia', VC: 'Saint Vincent and the Grenadines', DM: 'Dominica', AW: 'Aruba', FK: 'Falkland Islands',
    GI: 'Gibraltar', PM: 'Saint Pierre and Miquelon', GL: 'Greenland', FO: 'Faroe Islands', IM: 'Isle of Man',
    JE: 'Jersey', GG: 'Guernsey', MP: 'Northern Mariana Islands', GU: 'Guam', AS: 'American Samoa',
    PF: 'French Polynesia', CK: 'Cook Islands', NU: 'Niue', TK: 'Tokelau', WF: 'Wallis and Futuna',
    TF: 'French Southern and Antarctic Lands', YT: 'Mayotte', RE: 'Réunion', SH: 'Saint Helena',
    IO: 'British Indian Ocean Territory', CX: 'Christmas Island', CC: 'Cocos (Keeling) Islands',
    HM: 'Heard Island and McDonald Islands', AQ: 'Antarctica', VA: 'Vatican City', MC: 'Monaco',
    SM: 'San Marino', LI: 'Liechtenstein', AD: 'Andorra', LU: 'Luxembourg', MT: 'Malta', IS: 'Iceland',
    MN: 'Mongolia', BT: 'Bhutan', AN: 'Netherlands Antilles', XK: 'Kosovo'
  };
  const FULL_ISO2_TO_NAME = { ...ISO2_TO_ENGLISH_NAME, ...MORE_ISO2_NAMES };
  const ALL_COUNTRIES = Object.entries(FULL_ISO2_TO_NAME).map(([iso2, name]) => ({ iso2, name }));

  const ISO3_TO_ISO2 = {
    PSE: 'PS', PSX: 'PS', ISR: 'IL', JOR: 'JO', LBN: 'LB', SYR: 'SY', EGY: 'EG', SAU: 'SA', YEM: 'YE', IRQ: 'IQ', IRN: 'IR',
    KWT: 'KW', BHR: 'BH', QAT: 'QA', ARE: 'AE', OMN: 'OM', AFG: 'AF', PAK: 'PK', IND: 'IN', BGD: 'BD', LKA: 'LK',
    NPL: 'NP', BTN: 'BT', MMR: 'MM', THA: 'TH', KHM: 'KH', VNM: 'VN', LAO: 'LA', MYS: 'MY', SGP: 'SG', IDN: 'ID',
    PHL: 'PH', CHN: 'CN', TWN: 'TW', JPN: 'JP', KOR: 'KR', PRK: 'KP', MNG: 'MN', RUS: 'RU', USA: 'US', CAN: 'CA',
    MEX: 'MX', GTM: 'GT', BLZ: 'BZ', HND: 'HN', SLV: 'SV', NIC: 'NI', CRI: 'CR', PAN: 'PA', COL: 'CO', VEN: 'VE',
    ECU: 'EC', PER: 'PE', BRA: 'BR', BOL: 'BO', PRY: 'PY', CHL: 'CL', ARG: 'AR', URY: 'UY', GBR: 'GB', FRA: 'FR',
    DEU: 'DE', ESP: 'ES', ITA: 'IT', CHE: 'CH', AUT: 'AT', NLD: 'NL', BEL: 'BE', POL: 'PL', UKR: 'UA', TUR: 'TR',
    GRC: 'GR', ROU: 'RO', BGR: 'BG', HUN: 'HU', CZE: 'CZ', SVK: 'SK', SRB: 'RS', HRV: 'HR', BIH: 'BA', SVN: 'SI',
    ALB: 'AL', MKD: 'MK', MNE: 'ME', XKX: 'XK', PRT: 'PT', IRL: 'IE', DNK: 'DK', SWE: 'SE', NOR: 'NO', FIN: 'FI',
    EST: 'EE', LVA: 'LV', LTU: 'LT', BLR: 'BY', MDA: 'MD', GEO: 'GE', ARM: 'AM', AZE: 'AZ', KAZ: 'KZ', UZB: 'UZ',
    TKM: 'TM', TJK: 'TJ', KGZ: 'KG', MAR: 'MA', DZA: 'DZ', TUN: 'TN', LBY: 'LY', SDN: 'SD', SSD: 'SS', ETH: 'ET',
    ERI: 'ER', DJI: 'DJ', SOM: 'SO', KEN: 'KE', UGA: 'UG', TZA: 'TZ', RWA: 'RW', BDI: 'BI', COD: 'CD', COG: 'CG',
    GAB: 'GA', GNQ: 'GQ', CMR: 'CM', CAF: 'CF', TCD: 'TD', NGA: 'NG', BEN: 'BJ', TOG: 'TG', GHA: 'GH', BFA: 'BF',
    MLI: 'ML', NER: 'NE', MRT: 'MR', SEN: 'SN', GMB: 'GM', GIN: 'GN', SLE: 'SL', LBR: 'LR', CIV: 'CI', MWI: 'MW',
    MOZ: 'MZ', ZWE: 'ZW', ZMB: 'ZM', AGO: 'AO', NAM: 'NA', BWA: 'BW', ZAF: 'ZA', LSO: 'LS', SWZ: 'SZ', MDG: 'MG',
    MUS: 'MU', COM: 'KM', SYC: 'SC', AUS: 'AU', NZL: 'NZ', PNG: 'PG', FJI: 'FJ', SLB: 'SB', VUT: 'VU', NCL: 'NC',
    WSM: 'WS', TON: 'TO', KIR: 'KI', MHL: 'MH', PLW: 'PW', FSM: 'FM', NRU: 'NR', TUV: 'TV', CUB: 'CU', HTI: 'HT',
    DOM: 'DO', JAM: 'JM', PRI: 'PR', TTO: 'TT', BHS: 'BS', BRB: 'BB', GRD: 'GD', LCA: 'LC', VCT: 'VC', DMA: 'DM',
    ANT: 'AN', ABW: 'AW', CYP: 'CY', LBN: 'LB', XKX: 'XK', PSE: 'PS', TWN: 'TW', HKG: 'HK', MAC: 'MO', FLK: 'FK',
    GIB: 'GI', SPM: 'PM', GRL: 'GL', FRO: 'FO', IMN: 'IM', JEY: 'JE', GGY: 'GG', MNP: 'MP', GUM: 'GU', ASM: 'AS',
    PYF: 'PF', NCL: 'NC', COK: 'CK', NIU: 'NU', TKL: 'TK', WLF: 'WF', ATF: 'TF', MYT: 'YT', REU: 'RE', SHN: 'SH',
    IOT: 'IO', CXR: 'CX', CCK: 'CC', HMD: 'HM', ATA: 'AQ', VAT: 'VA', MCO: 'MC', SMR: 'SM', LIE: 'LI', AND: 'AD',
    LUX: 'LU', MLT: 'MT', ISL: 'IS', ALB: 'AL', BHR: 'BH', CYP: 'CY', EGY: 'EG', IRN: 'IR', IRQ: 'IQ', ISR: 'IL',
    JOR: 'JO', KWT: 'KW', LBN: 'LB', OMN: 'OM', PSE: 'PS', QAT: 'QA', SAU: 'SA', SYR: 'SY', ARE: 'AE', YEM: 'YE'
  };

  const ISO2_TO_ISO3 = {};
  Object.entries(ISO3_TO_ISO2).forEach(([iso3, iso2]) => { ISO2_TO_ISO3[iso2] = iso3; });

  // Single catalog-driven basemap slot (Mapbox vector URL from storage or default streets-v12).
  const BASE_MAPS = {
    mb_basemap: { label: 'BASEMAP', styleId: 'streets-v12' }
  };
  const MB_STYLE_MAP = { mb_basemap: 'streets-v12' };
  const DEFAULT_MAPBOX_STYLE_URL = 'mapbox://styles/mapbox/streets-v12';

  // Broadcast-friendly 15-colour palette
  const PALETTE = [
    '#e53935','#e91e63','#8e24aa','#3949ab',
    '#1e88e5','#00acc1','#00897b','#43a047',
    '#c0ca33','#fb8c00','#f4511e','#6d4c41',
    '#546e7a','#fafafa','#1a1a1a'
  ];

  // Line features in country_boundaries often omit iso/adm0_*; empty-string heuristics are only safe for the
  // coastline overlay (positive match). Using them inside NOT(...) for land borders hid every segment.
  const COUNTRY_BOUNDARIES_EXPLICIT_MARITIME_CLAUSES = [
    ['==', ['get', 'maritime'], true],
    ['==', ['get', 'maritime'], 'true'],
    ['==', ['get', 'is_maritime'], true],
    ['==', ['get', 'is_maritime'], 'true'],
    ['==', ['get', 'coastline'], true],
    ['==', ['get', 'coastline'], 'true'],
    ['==', ['get', 'class'], 'maritime'],
    ['==', ['get', 'class'], 'coastline'],
    ['==', ['get', 'type'], 'maritime'],
    ['==', ['get', 'type'], 'coastline']
  ];
  const COUNTRY_BOUNDARIES_EXPLICIT_MARITIME_ANY = ['any', ...COUNTRY_BOUNDARIES_EXPLICIT_MARITIME_CLAUSES];

  /** Coastline overlay: explicit flags plus empty iso/adm0 (Mapbox often omits class=coastline on shore). */
  const COUNTRY_BOUNDARIES_MARITIME_OR_COAST_ANY = ['any',
    ...COUNTRY_BOUNDARIES_EXPLICIT_MARITIME_CLAUSES,
    ['==', ['coalesce', ['get', 'iso_3166_1_left'], ''], ''],
    ['==', ['coalesce', ['get', 'iso_3166_1_right'], ''], ''],
    ['==', ['coalesce', ['get', 'adm0_a3_l'], ''], ''],
    ['==', ['coalesce', ['get', 'adm0_a3_r'], ''], '']
  ];

  const COUNTRY_BOUNDARIES_DISPUTED_OK_ANY = ['any',
    ['==', ['get', 'disputed'], 'false'],
    ['==', ['get', 'disputed'], false]
  ];

  /**
   * Mapbox `worldview` is `all` OR a comma-separated list of ISO 3166-1 codes (e.g. `US,UA`).
   * `['in', ['get','worldview'], ['literal',['US',…]]]` only matches the whole string, so compound values
   * (common for Ukraine and other disputed areas) never match — fills/lines vanish.
   */
  const COUNTRY_BOUNDARIES_WORLDVIEW_CODES = ['all', 'US', 'IN', 'JP', 'CN', 'UA', 'RU', 'AR', 'CL', 'MA', 'RS', 'TR'];
  const COUNTRY_BOUNDARIES_WORLDVIEW_PADDED = ['concat', ',', ['to-string', ['coalesce', ['get', 'worldview'], '']], ','];
  const COUNTRY_BOUNDARIES_WORLDVIEW_MATCH_ANY = ['any',
    ...COUNTRY_BOUNDARIES_WORLDVIEW_CODES.map((c) => ['in', `,${c},`, COUNTRY_BOUNDARIES_WORLDVIEW_PADDED])
  ];

  /** Scale image like CSS object-fit: cover into dw×dh (no stretch). */
  function touchDrawImageCover(ctx, img, dx, dy, dw, dh) {
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    if (!iw || !ih || dw <= 0 || dh <= 0) return;
    const ir = iw / ih;
    const br = dw / dh;
    let sx, sy, sw, sh;
    if (br > ir) {
      sw = iw;
      sh = sw / br;
      sx = 0;
      sy = (ih - sh) / 2;
    } else {
      sh = ih;
      sw = sh * br;
      sy = 0;
      sx = (iw - sw) / 2;
    }
    ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
  }

  /**
   * One flag texture clipped to country polygons (layer pixel space), same footprint as vector fill.
   */
  const TouchFillFlagClippedLayer = L.Layer.extend({
    options: {
      url: '',
      opacity: 0.85,
      geometries: null,
      pane: 'touchFillFlagPane'
    },

    initialize(opts) {
      L.setOptions(this, opts);
      this._geometries = Array.isArray(opts && opts.geometries) ? opts.geometries.slice() : [];
      this._canvas = null;
      this._img = new Image();
      this._img.crossOrigin = 'anonymous';
      this._imgLoaded = false;
      this._loadedUrl = '';
      this._raf = null;
      this._flagGlMap = null;
      this._onGlRender = null;
      this._osColor = null;
      this._osMask = null;
      const self = this;
      this._onImgLoad = function () {
        self._imgLoaded = (self._img.naturalWidth > 0 && self._img.naturalHeight > 0);
        self._scheduleRedraw();
      };
      this._onImgError = function () {
        self._imgLoaded = false;
        self._scheduleRedraw();
      };
      this._img.addEventListener('load', this._onImgLoad);
      this._img.addEventListener('error', this._onImgError);
    },

    setData(opts) {
      if (!opts) return;
      if (Array.isArray(opts.geometries)) this._geometries = opts.geometries.slice();
      if (opts.opacity != null) {
        this.options.opacity = Math.max(0, Math.min(1, Number(opts.opacity)));
      }
      const u = opts.url;
      if (u && u !== this._loadedUrl) {
        this._loadedUrl = u;
        this.options.url = u;
        this._imgLoaded = false;
        this._img.src = u;
      }
      this._scheduleRedraw();
    },

    onAdd(map) {
      this._map = map;
      // No leaflet-zoom-animated: we reposition every frame; that class applies a CSS zoom transform
      // on top of our latLng→pixel math and the flag would only look correct at zoomend.
      this._canvas = L.DomUtil.create('canvas', 'touch-fill-flag-canvas');
      const pane = map.getPane(this.options.pane) || map.getPane('overlayPane');
      pane.appendChild(this._canvas);
      this._canvas.style.pointerEvents = 'none';
      L.DomEvent.on(window, 'resize', this._scheduleRedraw, this);
      map.on('move drag rotate zoom zoomanim viewreset zoomend moveend', this._scheduleRedraw, this);
      this._onGlRender = () => { this._scheduleRedraw(); };
      try {
        const mc = window.mapCore || (window.app && window.app.mapCore);
        const gl = mc && typeof mc.getMapboxGlMap === 'function' ? mc.getMapboxGlMap() : null;
        if (gl && typeof gl.on === 'function') {
          this._flagGlMap = gl;
          gl.on('render', this._onGlRender);
        }
      } catch (_) {}
      if (this.options.url && this._loadedUrl !== this.options.url) {
        this._loadedUrl = this.options.url;
        this._img.src = this.options.url;
      } else if (this.options.url && !this._img.src) {
        this._loadedUrl = this.options.url;
        this._img.src = this.options.url;
      }
      this._scheduleRedraw();
    },

    onRemove(map) {
      L.DomEvent.off(window, 'resize', this._scheduleRedraw, this);
      map.off('move zoom zoomanim viewreset zoomend moveend', this._scheduleRedraw, this);
      if (this._flagGlMap && this._onGlRender) {
        try { this._flagGlMap.off('render', this._onGlRender); } catch (_) {}
        this._flagGlMap = null;
        this._onGlRender = null;
      }
      if (this._raf) {
        cancelAnimationFrame(this._raf);
        this._raf = null;
      }
      this._img.removeEventListener('load', this._onImgLoad);
      this._img.removeEventListener('error', this._onImgError);
      if (this._canvas && this._canvas.parentNode) {
        this._canvas.parentNode.removeChild(this._canvas);
      }
      this._canvas = null;
      this._map = null;
      this._osColor = null;
      this._osMask = null;
    },

    _scheduleRedraw() {
      if (!this._map) return;
      if (this._raf) cancelAnimationFrame(this._raf);
      const self = this;
      this._raf = requestAnimationFrame(() => {
        self._raf = null;
        self._redraw();
      });
    },

    _forEachCoordInGeometries(cb) {
      (this._geometries || []).forEach((geom) => {
        if (!geom || !geom.coordinates) return;
        if (geom.type === 'Polygon') {
          geom.coordinates.forEach((ring) => {
            if (ring && ring.length) ring.forEach((c) => cb(c[1], c[0]));
          });
        } else if (geom.type === 'MultiPolygon') {
          geom.coordinates.forEach((poly) => {
            poly.forEach((ring) => {
              if (ring && ring.length) ring.forEach((c) => cb(c[1], c[0]));
            });
          });
        }
      });
    },

    /** Layer pixel for latlng; matches Leaflet zoom animation when possible (mapbox-gl-leaflet). */
    _latLngToLayerPointNow(latlng) {
      const m = this._map;
      if (!m || latlng == null) return null;
      const ll = L.latLng(latlng);
      try {
        if (m._animatingZoom && typeof m.latLngToNewLayerPoint === 'function') {
          const z = m._animateToZoom;
          const c = m._animateToCenter;
          if (z != null && c != null) {
            return m.latLngToNewLayerPoint(ll, z, c);
          }
        }
      } catch (_) {}
      try {
        return m.latLngToLayerPoint(ll);
      } catch (_) {
        return null;
      }
    },

    /** Average of outer-ring vertices in layer px (centroid proxy for flag “center”). */
    _outerRingsLayerCentroidPoint() {
      const m = this._map;
      let sx = 0;
      let sy = 0;
      let n = 0;
      const addRing = (ring) => {
        if (!ring || !ring.length) return;
        ring.forEach((c) => {
          const p = this._latLngToLayerPointNow(L.latLng(c[1], c[0]));
          if (p) {
            sx += p.x;
            sy += p.y;
            n++;
          }
        });
      };
      (this._geometries || []).forEach((geom) => {
        if (!geom || !geom.coordinates) return;
        if (geom.type === 'Polygon') {
          addRing(geom.coordinates[0]);
        } else if (geom.type === 'MultiPolygon') {
          geom.coordinates.forEach((poly) => {
            if (poly && poly[0]) addRing(poly[0]);
          });
        }
      });
      if (!n) return null;
      return L.point(sx / n, sy / n);
    },

    _expandLayerPixelBounds() {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      this._forEachCoordInGeometries((lat, lng) => {
        const p = this._latLngToLayerPointNow(L.latLng(lat, lng));
        if (!p) return;
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      });
      if (!Number.isFinite(minX)) return null;
      const pad = 4;
      return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
    },

    _appendRingToPath(ctx, ring, ox, oy) {
      if (!ring || ring.length < 3) return;
      const ll0 = ring[0];
      const p0 = this._latLngToLayerPointNow(L.latLng(ll0[1], ll0[0]));
      if (!p0) return;
      ctx.moveTo(p0.x - ox, p0.y - oy);
      for (let i = 1; i < ring.length; i++) {
        const c = ring[i];
        const p = this._latLngToLayerPointNow(L.latLng(c[1], c[0]));
        if (p) ctx.lineTo(p.x - ox, p.y - oy);
      }
      ctx.closePath();
    },

    /**
     * One GeoJSON polygon each: outer ring + hole rings. Never merge all rings into one evenodd —
     * multiple country_boundaries features / fragments make a single evenodd path toggle fill and
     * leave a cross-shaped gap (red vector tint shows through).
     */
    _collectPolygonParts() {
      const parts = [];
      (this._geometries || []).forEach((geom) => {
        if (!geom || !geom.coordinates) return;
        if (geom.type === 'Polygon') {
          const rings = geom.coordinates;
          if (rings && rings[0] && rings[0].length >= 3) {
            parts.push({ outer: rings[0], holes: rings.slice(1).filter((r) => r && r.length >= 3) });
          }
        } else if (geom.type === 'MultiPolygon') {
          geom.coordinates.forEach((poly) => {
            if (poly && poly[0] && poly[0].length >= 3) {
              parts.push({ outer: poly[0], holes: poly.slice(1).filter((r) => r && r.length >= 3) });
            }
          });
        }
      });
      return parts;
    },

    _redraw() {
      if (!this._map || !this._canvas) return;
      const b = this._expandLayerPixelBounds();
      if (!b) return;
      const w = Math.max(1, Math.ceil(b.maxX - b.minX));
      const h = Math.max(1, Math.ceil(b.maxY - b.minY));
      const ox = b.minX;
      const oy = b.minY;
      const centroid = this._outerRingsLayerCentroidPoint();
      const pcx = centroid ? centroid.x - ox : w / 2;
      const pcy = centroid ? centroid.y - oy : h / 2;
      const br = w / h;
      const hw = Math.max(pcx, w - pcx, br * pcy, br * (h - pcy));
      const hh = hw / br;
      const dx = pcx - hw;
      const dy = pcy - hh;
      const dw = 2 * hw;
      const dh = 2 * hh;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cvs = this._canvas;
      cvs.width = Math.max(1, Math.floor(w * dpr));
      cvs.height = Math.max(1, Math.floor(h * dpr));
      cvs.style.width = w + 'px';
      cvs.style.height = h + 'px';
      L.DomUtil.setPosition(cvs, L.point(ox, oy));
      const ctx = cvs.getContext('2d');
      if (!ctx) return;
      const cw = Math.max(1, Math.floor(w * dpr));
      const ch = Math.max(1, Math.floor(h * dpr));
      const parts = this._collectPolygonParts();

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cw, ch);
      if (!parts.length || !this._imgLoaded) return;

      /*
       * Drawing the same semi-transparent flag once per boundary fragment stacks along shared tile
       * edges (source-over): overlap pixels get ~2× alpha → bright “seams”, often a + shape. Iran’s
       * white band then reads as a white cross. Fix: build an opaque union mask (white fills, no
       * overlap brightening), draw the flag exactly once, then destination-in with the mask.
       */
      if (!this._osColor) this._osColor = document.createElement('canvas');
      if (!this._osMask) this._osMask = document.createElement('canvas');
      this._osColor.width = cw;
      this._osColor.height = ch;
      this._osMask.width = cw;
      this._osMask.height = ch;

      const mctx = this._osMask.getContext('2d');
      mctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      mctx.clearRect(0, 0, w, h);
      mctx.fillStyle = '#ffffff';
      parts.forEach((part) => {
        if (!part || !part.outer) return;
        mctx.beginPath();
        this._appendRingToPath(mctx, part.outer, ox, oy);
        (part.holes || []).forEach((hole) => this._appendRingToPath(mctx, hole, ox, oy));
        try {
          mctx.fill('evenodd');
        } catch (_) {
          mctx.fill();
        }
      });

      const fctx = this._osColor.getContext('2d');
      fctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      fctx.clearRect(0, 0, w, h);
      fctx.imageSmoothingEnabled = true;
      try { fctx.imageSmoothingQuality = 'high'; } catch (_) {}
      fctx.globalAlpha = this.options.opacity;
      touchDrawImageCover(fctx, this._img, dx, dy, dw, dh);
      fctx.globalAlpha = 1;

      ctx.drawImage(this._osColor, 0, 0);
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(this._osMask, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
    }
  });

  class CountryHighlight {
    constructor() {
      this.map = null;
      this._highlighted = {};  // iso2 (e.g. 'PS') → { color, name, feature: null }
      this._cityHighlights = []; // { id, name, lat, lng, color, opacity, dotMarker, labelMarker, showLabel, showDot, … }
      this._cityHighlightLayer = null;
      this._active = false;
      this._activeColor = '#e53935';
      this._currentBase = 'mb_basemap';
      this._panel = null;
      this._btn = null;
      this._opacity = 0.55;
      this._fillCountryWithFlag = false;
      this._fillFlagOverlays = {};
      this._fillFlagOverlayGroup = null;
      this._fillFlagOverlayDebounceTimer = null;
      try {
        if (localStorage.getItem('touch_fill_country_flag_mode') === '1') this._fillCountryWithFlag = true;
      } catch (_) {}
      this._vectorFillSourceId = 'touch-country-fill-src';
      this._vectorFillLayerId = 'touch-country-fill-layer';
      this._vectorBorderLayerId = 'touch-country-border-layer';
      /** country_boundaries lines only for ISOs in `_highlighted` — aligns stroke with fills when using style admin0. */
      this._vectorFilledSyncBorderLayerId = 'touch-filled-sync-border-layer';
      this._vectorCoastlineLayerId = 'touch-country-coastline-layer';
      /** Qatar-only mode: country_boundaries lines where ISO is QA/QAT (land + maritime segments tagged in tileset). */
      this._qatarOnlyScopeLayerId = 'touch-qatar-only-boundaries';
      this._vectorLandBordersSourceId = 'touch-land-borders-src';
      this._boundariesAdmLinesSourceId = 'touch-boundaries-admLines-src';
      this._boundariesAdmin0LayerId = 'touch-boundaries-admin0';
      this._boundariesAdmin1LayerId = 'touch-boundaries-admin1';
      this._boundariesAdmLinesAvailable = false;
      this._fillLabelMarkers = {};  // iso2 → L.Marker (labels for filled countries only, independent of Labels tab)
      /** ISO2 → GeoJSON features from country_boundaries (invalidated when fills change). */
      this._fillBoundaryFeaturesCache = null;
      /** When true, new fill country/city pills start at opacity 0; story-manager fades them in with basemap labels. */
      this._deferFillLabelPillFadeIn = false;
      /** Cancellation token for fill/city fade animations (story-manager passes runId). */
      this._fillAnimRunToken = 0;
      /** Any FILLS country/city/capital pill failed footprint → story markers forced hidden. */
      this._fillOverlayGeometrySuppressesStoryMarkers = false;
      /** When true, syncFillOverlayLabelsInsideCountryGeometry does not call story marker sync (caller runs it). */
      this._fillOverlaySyncSkipStoryMarkerPass = false;
      /** Leaflet rectangle showing bbox of the country whose fill is being edited (map + FILLED list). */
      this._selectionBoundsRect = null;
      this._selectionPaneName = 'touchCountrySelection';
      /** ISO2 for which the selection bbox is shown (country edit open, or country chosen from search). */
      this._selectionBoxIso = null;
      this._langRefreshBound = false;
      window.countryHighlight = this;
    }

    // ── Public API ────────────────────────────────────────────────────────────

    /**
     * Used by StoryManager transitions to cancel in-flight fill/city fade RAF loops.
     * @param {number} runToken
     */
    setFillAnimRunToken(runToken) {
      if (!Number.isFinite(runToken)) return;
      this._fillAnimRunToken = runToken;
    }

    initialize(map) {
      this.map = map;
      if (map && !this._cityHighlightLayer) {
        this._cityHighlightLayer = L.layerGroup().addTo(map);
      }
      if (map && !this._fillLabelLayer) {
        this._fillLabelLayer = L.layerGroup().addTo(map);
        map.on('countrylabelsloaded', () => this._syncFilledCountryLabelsLayer());
        map.on('zoomend', () => {
          this._updateFillLabelLayerVisibility();
          this._refreshFillLabelAnchorsFromOffsets();
          this.syncFillOverlayLabelsInsideCountryGeometry();
          this._scheduleFillFlagOverlaySync();
        });
        map.on('moveend', () => {
          this._refreshFillLabelAnchorsFromOffsets();
          this.syncFillOverlayLabelsInsideCountryGeometry();
          this._scheduleFillFlagOverlaySync();
        });
        this._updateFillLabelLayerVisibility();
      }
      if (map && !map.getPane(this._selectionPaneName)) {
        map.createPane(this._selectionPaneName);
        const sp = map.getPane(this._selectionPaneName);
        if (sp) {
          sp.style.zIndex = 700;
          sp.style.pointerEvents = 'none';
        }
      }
      if (map && !map.getPane('touchFillFlagPane')) {
        map.createPane('touchFillFlagPane');
        const fp = map.getPane('touchFillFlagPane');
        if (fp) {
          /* Just above default overlayPane (400) so flags track the same Leaflet transform as other overlays */
          fp.style.zIndex = 410;
          fp.style.pointerEvents = 'none';
        }
      }
      if (map && !this._fillFlagOverlayGroup) {
        this._fillFlagOverlayGroup = L.layerGroup([], { pane: 'touchFillFlagPane' }).addTo(map);
      }
      this._buildPanel();
      this._bindMapClick();
      this._bindSearch();
      if (!this._langRefreshBound) {
        this._langRefreshBound = true;
        window.addEventListener('touch-language-changed', () => {
          try { this._syncFilledCountryLabelsLayer(); } catch (_) {}
          try { this._refreshCityFillLabelTexts(); } catch (_) {}
        });
      }

      // Fetch Mapbox token — if present, reveal MB basemap buttons
      fetch('/api/mapbox-token')
        .then(r => r.json())
        .then(({ token }) => {
          if (!token) return;
          if (window.TOUCH_CONFIG && window.TOUCH_CONFIG.countryHighlights) {
            window.TOUCH_CONFIG.countryHighlights.mapboxToken = token;
          }
          // Token can arrive after initial basemap load; if provider is mapbox,
          // re-bind current base so vector path activates without extra clicks.
          const provider =
            window.MapCore && typeof window.MapCore.getEffectiveBasemapProvider === 'function'
              ? window.MapCore.getEffectiveBasemapProvider()
              : (window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.basemapProvider) || 'leaflet';
          if (String(provider).toLowerCase() === 'mapbox') {
            setTimeout(() => this.switchBasemap(this._currentBase, undefined, { skipViewTransition: true }), 0);
          }
        })
        .catch(() => {});

            this._populateStories();
    }

    _isMapArabicActive() {
      const i18n = window.TOUCH_I18N;
      if (!i18n || typeof i18n.getMapLang !== 'function') return false;
      return i18n.getMapLang() === 'ar';
    }

    _localizedCountryLabel(nameEn, iso2) {
      const i18n = window.TOUCH_I18N;
      const base = String(nameEn || '').trim();
      if (!base) return '';
      if (!this._isMapArabicActive()) return base;
      if (!i18n || typeof i18n.countryName !== 'function') return base;
      return i18n.countryName(base, iso2, null, true) || base;
    }

    _localizedCityLabel(nameEn) {
      const i18n = window.TOUCH_I18N;
      const base = String(nameEn || '').trim();
      if (!base) return '';
      if (!this._isMapArabicActive()) return base;
      if (!i18n || typeof i18n.cityName !== 'function') return base;
      return i18n.cityName(base, null, true) || base;
    }

    _refreshCityFillLabelTexts() {
      (this._cityHighlights || []).forEach((c) => {
        if (!c || !c.labelMarker || !c.labelMarker._icon) return;
        const textEl = c.labelMarker._icon.querySelector('.city-name');
        if (!textEl) return;
        textEl.textContent = this._localizedCityLabel(c.name);
        this._applyCityFillLabelVisuals(c);
      });
    }

    /** Normalize #rrggbb for FILLS city/country UI. */
    static _normalizeFillColorHex(raw, fallback) {
      const f = String(fallback || '#e53935');
      const s = String(raw || '').trim();
      if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
      return f;
    }

    static _hexToRgb(hex) {
      const h = CountryHighlight._normalizeFillColorHex(hex, '#000000').slice(1);
      const n = parseInt(h, 16);
      if (!Number.isFinite(n)) return null;
      return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
    }

    /** Readable text on top of fill-coloured pill (simple luminance). */
    static _fillLabelContrastingText(hex) {
      const rgb = CountryHighlight._hexToRgb(hex);
      if (!rgb) return '#ffffff';
      const L = (0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b) / 255;
      return L > 0.55 ? '#111111' : '#ffffff';
    }

    /**
     * Apply FILLS city marker colour + opacity to the map label (capital dot + name pill).
     * Previously only CSS (#ff0000 dot) was used; colour picker did not touch the DOM.
     */
    _applyCityFillLabelVisuals(c) {
      if (!c || !c.labelMarker || !c.labelMarker._icon) return;
      const hex = CountryHighlight._normalizeFillColorHex(c.color, '#e53935');
      const rgb = CountryHighlight._hexToRgb(hex);
      let op = typeof c.opacity === 'number' && Number.isFinite(c.opacity) ? c.opacity : 0.6;
      op = Math.max(0, Math.min(1, op));
      const root = c.labelMarker._icon;
      const dot = root.querySelector('.touch-city-fill-dot-inner');
      const nameEl = root.querySelector('.city-name');
      const includeDot = (!!c.isCapital && c.showDot !== false) || (!c.isCapital && !!c.showDot);
      if (dot) {
        if (!includeDot) {
          dot.style.display = 'none';
        } else {
          dot.style.display = '';
          if (rgb) dot.style.background = `rgba(${rgb.r},${rgb.g},${rgb.b},${op})`;
          else dot.style.background = hex;
          dot.style.border = '2px solid rgba(255, 255, 255, 0.92)';
          dot.style.boxShadow = '0 0 0 1px rgba(0, 0, 0, 0.15)';
        }
      }
      if (nameEl) {
        if (rgb) nameEl.style.background = `rgba(${rgb.r},${rgb.g},${rgb.b},${op})`;
        else nameEl.style.background = hex;
        nameEl.style.color = CountryHighlight._fillLabelContrastingText(hex);
      }
    }

    /** Recreate city fill label when dot/no-dot structure changes (non-capital + dot toggle). */
    _rebuildCityFillLabelMarker(c) {
      if (!c || !this.map || !this._fillLabelLayer) return;
      if (c.labelMarker) {
        try {
          if (this._fillLabelLayer.hasLayer(c.labelMarker)) this._fillLabelLayer.removeLayer(c.labelMarker);
        } catch (_) {}
        c.labelMarker = null;
      }
      if (c.showLabel === false) return;
      c.labelMarker = this._createCityLabelMarkerForCity(c);
      if (c.labelMarker) {
        this._fillLabelLayer.addLayer(c.labelMarker);
        if (c.labelMarker._icon) {
          if (this._deferFillLabelPillFadeIn) c.labelMarker._icon.style.opacity = '0';
          else this._fadeInFillLabelPill(c.labelMarker);
        }
        this._applyCityFillLabelVisuals(c);
        this._updateFillLabelLayerVisibility();
        const drag = this._isFillLabelLayersDraggable();
        if (!drag && c.labelMarker.dragging) {
          try { c.labelMarker.dragging.disable(); } catch (_) {}
        }
      }
    }

    _bindMapClick() {
      if (!this.map) return;
      const self = this;
      this.map.on('click', (e) => {
        const glMap = self._getActiveMapboxMap();
        if (!glMap) {
          if (self._selectionBoxIso) self._clearCountrySelectionFocus();
          return;
        }
        self._ensureVectorCountryFillLayer(glMap);
        const lng = typeof e.latlng.lng === 'function' ? e.latlng.lng() : e.latlng.lng;
        const lat = typeof e.latlng.lat === 'function' ? e.latlng.lat() : e.latlng.lat;
        // Must use Mapbox pixel space — Leaflet containerPoint does not match the GL canvas when
        // mapbox-gl-leaflet applies padding/offset (queryRenderedFeatures would miss hits).
        let px;
        let py;
        try {
          const pr = glMap.project([lng, lat]);
          px = pr.x;
          py = pr.y;
        } catch (_) {
          px = e.containerPoint.x;
          py = e.containerPoint.y;
        }
        let padding = 28;
        let bbox = [[px - padding, py - padding], [px + padding, py + padding]];
        let features = glMap.queryRenderedFeatures(bbox, { layers: [self._vectorFillLayerId, self._vectorBorderLayerId] });
        if (!features || features.length === 0) {
          padding = 56;
          bbox = [[px - padding, py - padding], [px + padding, py + padding]];
          features = glMap.queryRenderedFeatures(bbox, { layers: [self._vectorFillLayerId, self._vectorBorderLayerId] });
        }

        if (!features || features.length === 0) {
          if (self._selectionBoxIso) self._clearCountrySelectionFocus();
          return;
        }
        const iso2 = self._pickHighlightedCountryIsoFromFeatures(features, lng, lat);
        const focusIso = self._selectionBoxIso ? String(self._selectionBoxIso).toUpperCase() : '';

        if (focusIso) {
          if (!iso2 || !self._highlighted[iso2]) {
            self._clearCountrySelectionFocus();
            self._syncFillTableRowFocus();
            return;
          }
          if (iso2 === focusIso) {
            self._clearCountrySelectionFocus();
            self._syncFillTableRowFocus();
            return;
          }
          self._updateCountrySelectionBounds(iso2);
          self._syncFillTableRowFocus();
          return;
        }
        if (iso2 && self._highlighted[iso2]) {
          self._updateCountrySelectionBounds(iso2);
          self._syncFillTableRowFocus();
        }
      });
    }

    /** ISO2 from Mapbox country_boundaries feature properties (tileset varies slightly by field). */
    _iso2FromCountryBoundaryProps(props) {
      if (!props) return null;
      let raw = (props.iso_3166_1 || props.ISO_3166_1 || '').toString().toUpperCase().trim();
      if (raw && raw.length === 2) return raw;
      raw = (props.ISO_A2 || props.ISO_A2_EH || props.iso_a2 || props.WB_A2 || '').toString().toUpperCase().trim();
      if (raw && raw !== '-99' && raw.length === 2) return raw;
      return null;
    }

    _featureExteriorRingArea(geom) {
      if (!geom || !geom.coordinates) return Infinity;
      const ringArea = (ring) => {
        if (!ring || ring.length < 3) return 0;
        let a = 0;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          a += ring[i][0] * ring[j][1] - ring[j][0] * ring[i][1];
        }
        return Math.abs(a) * 0.5;
      };
      if (geom.type === 'Polygon' && geom.coordinates[0]) return ringArea(geom.coordinates[0]);
      if (geom.type === 'MultiPolygon') {
        let sum = 0;
        for (let p = 0; p < geom.coordinates.length; p++) {
          if (geom.coordinates[p] && geom.coordinates[p][0]) sum += ringArea(geom.coordinates[p][0]);
        }
        return sum;
      }
      return Infinity;
    }

    _smallestAreaCountryFeature(features) {
      if (!features || features.length === 0) return null;
      let best = features[0];
      let bestA = this._featureExteriorRingArea(best.geometry);
      for (let i = 1; i < features.length; i++) {
        const a = this._featureExteriorRingArea(features[i].geometry);
        if (a < bestA && a > 0) {
          bestA = a;
          best = features[i];
        }
      }
      return best;
    }

    /**
     * When several countries overlap the query box (e.g. Qatar inside bbox of Saudi), prefer any
     * country that is both filled and actually contains the click; else smallest filled polygon.
     */
    _pickHighlightedCountryIsoFromFeatures(features, lng, lat) {
      const isoFrom = (f) => this._iso2FromCountryBoundaryProps(f.properties);
      const withIso = (features || []).map((f) => ({ f, iso2: isoFrom(f) })).filter((x) => x.iso2 && x.iso2.length === 2);
      if (withIso.length === 0) return null;
      const highlighted = withIso.filter((x) => this._highlighted[x.iso2]);
      const pool = highlighted.length ? highlighted.map((x) => x.f) : null;
      if (pool && pool.length) {
        const picked = this._pickFeatureAtPoint(pool, lng, lat) || this._smallestAreaCountryFeature(pool);
        return picked ? isoFrom(picked) : null;
      }
      const picked = this._pickFeatureAtPoint(withIso.map((x) => x.f), lng, lat) || withIso[0].f;
      const iso = isoFrom(picked);
      return this._highlighted[iso] ? iso : null;
    }

    _pointInRing(ring, lng, lat) {
      if (!ring || ring.length < 3) return false;
      let inside = false;
      const n = ring.length;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const xi = ring[i][0], yi = ring[i][1];
        const xj = ring[j][0], yj = ring[j][1];
        if (((yi > lat) !== (yj > lat)) && (lng < (xj - xi) * (lat - yi) / (yj - yi) + xi)) inside = !inside;
      }
      return inside;
    }

    _pointInFeatureGeometry(geom, lng, lat) {
      if (!geom || !geom.coordinates) return false;
      if (geom.type === 'Polygon') {
        const rings = geom.coordinates;
        if (!rings.length || !this._pointInRing(rings[0], lng, lat)) return false;
        for (let k = 1; k < rings.length; k++) {
          if (this._pointInRing(rings[k], lng, lat)) return false;
        }
        return true;
      }
      if (geom.type === 'MultiPolygon') {
        for (let p = 0; p < geom.coordinates.length; p++) {
          const poly = geom.coordinates[p];
          if (poly && poly[0] && this._pointInRing(poly[0], lng, lat)) {
            let inHole = false;
            for (let k = 1; k < poly.length; k++) {
              if (this._pointInRing(poly[k], lng, lat)) { inHole = true; break; }
            }
            if (!inHole) return true;
          }
        }
        return false;
      }
      return false;
    }

    _pickFeatureAtPoint(features, lng, lat) {
      const containing = features.filter(f => this._pointInFeatureGeometry(f.geometry, lng, lat));
      if (containing.length === 0) return null;
      if (containing.length === 1) return containing[0];
      let best = containing[0];
      let bestArea = Infinity;
      const areaOf = (geom) => {
        if (!geom || !geom.coordinates) return Infinity;
        let sum = 0;
        const ringArea = (ring) => {
          if (!ring || ring.length < 3) return 0;
          let a = 0;
          for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            a += ring[i][0] * ring[j][1] - ring[j][0] * ring[i][1];
          }
          return Math.abs(a) * 0.5;
        };
        if (geom.type === 'Polygon' && geom.coordinates[0]) sum = ringArea(geom.coordinates[0]);
        else if (geom.type === 'MultiPolygon') {
          for (let p = 0; p < geom.coordinates.length; p++) {
            if (geom.coordinates[p][0]) sum += ringArea(geom.coordinates[p][0]);
          }
        }
        return sum;
      };
      for (let i = 0; i < containing.length; i++) {
        const a = areaOf(containing[i].geometry);
        if (a < bestArea && a > 0) {
          bestArea = a;
          best = containing[i];
        }
      }
      return best;
    }

    setActive(bool) {
      this._active = bool;
      const c = this.map && this.map.getContainer();
      if (c) c.style.cursor = '';
      if (this._btn) this._btn.classList.toggle('ch-btn--active', bool);
    }

    /** Tell the app the map no longer matches the saved preset (fills / cities); marks Scene panel dirty. */
    _notifyScenePresetDirty() {
      try {
        const app = window._appInstance || window.app;
        if (!app || typeof app._markSceneDirty !== 'function') return;
        if (typeof app._isSceneEditModeActive !== 'function' || !app._isSceneEditModeActive()) return;
        app._markSceneDirty(true);
        if (typeof app._updateSceneActivePresetStatus === 'function') app._updateSceneActivePresetStatus();
      } catch (_) {}
    }

    _invalidateFillBoundaryFeaturesCache() {
      this._fillBoundaryFeaturesCache = null;
    }

    /** @param {import('mapbox-gl').Map} glMap */
    _getCachedCountryBoundaryFeatures(glMap, iso2) {
      const u = String(iso2 || '').toUpperCase();
      if (u.length !== 2) return [];
      if (!this._fillBoundaryFeaturesCache) this._fillBoundaryFeaturesCache = {};
      if (Object.prototype.hasOwnProperty.call(this._fillBoundaryFeaturesCache, u)) {
        return this._fillBoundaryFeaturesCache[u];
      }
      const feats = this._queryFeaturesForCountryFill(glMap, u) || [];
      this._fillBoundaryFeaturesCache[u] = feats;
      return feats;
    }

    _isPointInsideCountryBoundaryFeatures(feats, lng, lat) {
      if (!feats || !feats.length) return true;
      for (let i = 0; i < feats.length; i++) {
        const g = feats[i] && feats[i].geometry;
        if (g && this._pointInFeatureGeometry(g, lng, lat)) return true;
      }
      return false;
    }

    /** @param {import('mapbox-gl').Map} glMap */
    _isPointInsideFilledCountry(glMap, iso2, lng, lat) {
      if (!glMap || !iso2) return true;
      const feats = this._getCachedCountryBoundaryFeatures(glMap, iso2);
      return this._isPointInsideCountryBoundaryFeatures(feats, lng, lat);
    }

    /** Filled ISO2 codes whose boundary contains (lat,lng). */
    _highlightedIsoKeysContainingPoint(glMap, lat, lng) {
      const keys = Object.keys(this._highlighted || {});
      const out = [];
      for (let i = 0; i < keys.length; i++) {
        const iso2 = keys[i];
        if (this._isPointInsideFilledCountry(glMap, iso2, lng, lat)) out.push(iso2);
      }
      return out;
    }

    /** True when no country fills are active. */
    hasActiveCountryFills() {
      return Object.keys(this._highlighted || {}).length > 0;
    }

    /** True when any FILLS country/city/capital pill failed footprint geometry (story markers hide too). */
    fillOverlayGeometrySuppressesStoryMarkers() {
      return !!this._fillOverlayGeometrySuppressesStoryMarkers;
    }

    /**
     * Fill-geometry show/hide: opacity fade (used by FILLS labels and story-manager marker overlays).
     * Pairs with `.touch-fill-geometry-fade` / `.touch-fill-geometry-suppress` in main.css.
     */
    applyFillGeometryVisibilityFade(el, hidden) {
      if (!el || !el.classList) return;
      el.classList.add('touch-fill-geometry-fade');
      el.classList.toggle('touch-fill-geometry-suppress', !!hidden);
      if (hidden) el.setAttribute('aria-hidden', 'true');
      else el.removeAttribute('aria-hidden');
      try {
        if (el.style && el.style.visibility === 'hidden') el.style.visibility = '';
      } catch (_) {}
    }

    /**
     * Whether an HTML overlay at (labelLat,labelLng) should stay visible given fills.
     * Uses filled countries that contain (anchorLat,anchorLng); if none, tests against all active fills.
     */
    isOverlayLatLngInsideRelevantFillGeometry(labelLat, labelLng, anchorLat, anchorLng) {
      const glMap = this._getActiveMapboxMap();
      if (!glMap || !this.hasActiveCountryFills()) return true;
      if (!Number.isFinite(labelLat) || !Number.isFinite(labelLng) || !Number.isFinite(anchorLat) || !Number.isFinite(anchorLng)) {
        return true;
      }
      const hosts = this._highlightedIsoKeysContainingPoint(glMap, anchorLat, anchorLng);
      if (hosts.length) {
        return hosts.some((iso) => this._isPointInsideFilledCountry(glMap, iso, labelLng, labelLat));
      }
      const all = Object.keys(this._highlighted || {});
      for (let i = 0; i < all.length; i++) {
        if (this._isPointInsideFilledCountry(glMap, all[i], labelLng, labelLat)) return true;
      }
      return false;
    }

    /**
     * FILLS country/city divIcons use iconSize [0,0] and CSS `width:0;height:0` on `.touch-country-label-icon`
     * so the visible pill lives in a child. Sample that inner box, not the marker root.
     */
    _fillLabelIconMeasurementEl(iconEl) {
      if (!iconEl || typeof iconEl.getBoundingClientRect !== 'function') return null;
      const sized = (el) => {
        if (!el || typeof el.getBoundingClientRect !== 'function') return null;
        const r = el.getBoundingClientRect();
        if (Number.isFinite(r.width) && Number.isFinite(r.height) && r.width >= 2 && r.height >= 2) return el;
        return null;
      };
      const direct = sized(iconEl);
      if (direct) return direct;
      const trySelectors = [
        '.touch-country-label-mount',
        '.city-label',
        '.touch-custom-label-pill',
        '.touch-country-label-pill'
      ];
      for (let i = 0; i < trySelectors.length; i++) {
        const inner = iconEl.querySelector && iconEl.querySelector(trySelectors[i]);
        const ok = sized(inner);
        if (ok) return ok;
      }
      let ch = iconEl.firstElementChild;
      while (ch) {
        const ok = sized(ch);
        if (ok) return ok;
        ch = ch.nextElementSibling;
      }
      return iconEl;
    }

    /**
     * Corners + center of a Leaflet divIcon in map container pixels → lat/lng.
     * Single-point anchor checks miss large pills at low zoom (anchor inside polygon, DOM extends outside).
     */
    _fillLabelIconSampleLatLngs(iconEl) {
      if (!this.map || !iconEl || typeof iconEl.getBoundingClientRect !== 'function') return null;
      const Lg = window.L;
      if (!Lg || typeof this.map.containerPointToLatLng !== 'function') return null;
      const cont = this.map.getContainer();
      if (!cont || typeof cont.getBoundingClientRect !== 'function') return null;
      const measureEl = this._fillLabelIconMeasurementEl(iconEl);
      if (!measureEl) return null;
      const cr = cont.getBoundingClientRect();
      const ir = measureEl.getBoundingClientRect();
      if (!Number.isFinite(ir.width) || !Number.isFinite(ir.height)) return null;
      if (ir.width < 2 || ir.height < 2) return null;
      const pad = 1;
      const left = ir.left - cr.left + pad;
      const right = ir.right - cr.left - pad;
      const top = ir.top - cr.top + pad;
      const bottom = ir.bottom - cr.top - pad;
      const cx = (ir.left + ir.right) / 2 - cr.left;
      const cy = (ir.top + ir.bottom) / 2 - cr.top;
      const pts = [
        Lg.point(left, top), Lg.point(right, top),
        Lg.point(left, bottom), Lg.point(right, bottom),
        Lg.point(cx, cy)
      ];
      const out = [];
      for (let i = 0; i < pts.length; i++) {
        try {
          const ll = this.map.containerPointToLatLng(pts[i]);
          if (ll && Number.isFinite(ll.lat) && Number.isFinite(ll.lng)) out.push(ll);
        } catch (_) {}
      }
      return out.length >= 3 ? out : null;
    }

    _isFootprintInsideFilledCountry(glMap, iso2, samples) {
      if (!samples || !samples.length || !glMap || !iso2) return true;
      for (let i = 0; i < samples.length; i++) {
        const ll = samples[i];
        if (!this._isPointInsideFilledCountry(glMap, iso2, ll.lng, ll.lat)) return false;
      }
      return true;
    }

    /** Collapse duplicate screen-projected points (e.g. chevron tip) so majority votes aren’t triple-counted. */
    _dedupeFillLabelSampleLatLngs(samples) {
      if (!samples || !samples.length) return [];
      const seen = new Set();
      const out = [];
      for (let i = 0; i < samples.length; i++) {
        const ll = samples[i];
        if (!ll || !Number.isFinite(ll.lat) || !Number.isFinite(ll.lng)) continue;
        const key = `${Math.round(ll.lng * 1e6)},${Math.round(ll.lat * 1e6)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(ll);
      }
      return out;
    }

    /**
     * FILLS country pill: anchor (marker tip) must stay inside the fill; among footprint samples, require a
     * strict majority inside. Avoids hiding the whole pill + chevron on small states when only the top of the
     * label straddles the border or the triangle samples disagree.
     */
    _isCountryFillLabelFootprintAcceptable(glMap, iso2, samples, anchorLng, anchorLat) {
      if (!glMap || !iso2) return true;
      if (!Number.isFinite(anchorLng) || !Number.isFinite(anchorLat)) return true;
      if (!this._isPointInsideFilledCountry(glMap, iso2, anchorLng, anchorLat)) return false;
      if (!samples || !samples.length) return true;
      const uniq = this._dedupeFillLabelSampleLatLngs(samples);
      if (uniq.length <= 1) return true;
      let inside = 0;
      for (let i = 0; i < uniq.length; i++) {
        if (this._isPointInsideFilledCountry(glMap, iso2, uniq[i].lng, uniq[i].lat)) inside++;
      }
      return inside * 2 > uniq.length;
    }

    _isCityLabelFootprintInside(glMap, c, samples) {
      if (!samples || !samples.length || !c || c.lat == null || c.lng == null) return true;
      const hosts = this._highlightedIsoKeysContainingPoint(glMap, c.lat, c.lng);
      for (let i = 0; i < samples.length; i++) {
        const ll = samples[i];
        let inside;
        if (hosts.length) {
          inside = hosts.some((iso) => this._isPointInsideFilledCountry(glMap, iso, ll.lng, ll.lat));
        } else {
          inside = Object.keys(this._highlighted || {}).some((iso) =>
            this._isPointInsideFilledCountry(glMap, iso, ll.lng, ll.lat));
        }
        if (!inside) return false;
      }
      return true;
    }

    /**
     * Story/draft marker divIcon: hide unless every footprint sample lies in the same relevant fill geometry
     * as `isOverlayLatLngInsideRelevantFillGeometry` (fallbackLat/Lng used when layout is not measurable).
     */
    isFillOverlayIconFootprintInsideRelevantFill(iconEl, anchorLat, anchorLng, fallbackLat, fallbackLng) {
      const glMap = this._getActiveMapboxMap();
      if (!glMap || !this.hasActiveCountryFills()) return true;
      if (!Number.isFinite(anchorLat) || !Number.isFinite(anchorLng)) return true;
      const fLat = Number.isFinite(fallbackLat) ? fallbackLat : anchorLat;
      const fLng = Number.isFinite(fallbackLng) ? fallbackLng : anchorLng;
      const samples = this._fillLabelIconSampleLatLngs(iconEl);
      if (!samples || !samples.length) {
        return this.isOverlayLatLngInsideRelevantFillGeometry(fLat, fLng, anchorLat, anchorLng);
      }
      // Anchor must be inside; corners use strict majority (same idea as FILLS country name pills).
      if (!this.isOverlayLatLngInsideRelevantFillGeometry(anchorLat, anchorLng, anchorLat, anchorLng)) return false;
      const uniq = this._dedupeFillLabelSampleLatLngs(samples);
      if (uniq.length <= 1) return true;
      let inside = 0;
      for (let i = 0; i < uniq.length; i++) {
        const ll = uniq[i];
        if (this.isOverlayLatLngInsideRelevantFillGeometry(ll.lat, ll.lng, anchorLat, anchorLng)) inside++;
      }
      return inside * 2 > uniq.length;
    }

    /**
     * FILLS country: fade the whole label stack (pill + downward chevron on .touch-country-label-mount) so geometry
     * hide never leaves an orphan triangle without the name.
     */
    _setCountryFillLabelGeometryPillHidden(iconEl, pillHidden) {
      if (!iconEl) return;
      const mount = iconEl.querySelector && iconEl.querySelector('.touch-country-label-mount');
      const target = mount || iconEl;
      this.applyFillGeometryVisibilityFade(target, !!pillHidden);
      const pill = iconEl.querySelector && iconEl.querySelector('.touch-country-label-pill');
      if (pill && !pillHidden) {
        pill.classList.remove('touch-fill-geometry-fade', 'touch-fill-geometry-suppress');
        try {
          if (pill.style && pill.style.visibility === 'hidden') pill.style.visibility = '';
          pill.removeAttribute('aria-hidden');
        } catch (_) {}
      }
      try {
        if (!pillHidden) {
          iconEl.classList.remove('touch-fill-geometry-suppress');
          if (iconEl.style && iconEl.style.visibility === 'hidden') iconEl.style.visibility = '';
        }
      } catch (_) {}
    }

    /**
     * Hide FILLS country pills when the anchor leaves the fill or a strict majority of deduped footprint
     * samples are outside; city/capital pills still use an all-samples-inside rule. Story markers use their
     * own footprint pass (no longer globally suppressed when a fill pill fails). Basemap labels are handled separately.
     */
    syncFillOverlayLabelsInsideCountryGeometry() {
      if (!this.map || !this._fillLabelLayer || !this.map.hasLayer(this._fillLabelLayer)) return;
      const glMap = this._getActiveMapboxMap();
      const mc = window.mapCore || (window.app && window.app.mapCore);
      if (!glMap || !mc) {
        this._fillOverlayGeometrySuppressesStoryMarkers = false;
        Object.values(this._fillLabelMarkers || {}).forEach((m) => this._setCountryFillLabelGeometryPillHidden(m && m._icon, false));
        (this._cityHighlights || []).forEach((c) =>
          this.applyFillGeometryVisibilityFade(c && c.labelMarker && c.labelMarker._icon, false));
        try {
          const sm = window.storyManager;
          if (!this._fillOverlaySyncSkipStoryMarkerPass && sm && typeof sm.syncAppliedStoryMarkersFillGeometryVisibility === 'function') {
            sm.syncAppliedStoryMarkersFillGeometryVisibility();
          }
        } catch (_) {}
        return;
      }
      if (!this.hasActiveCountryFills()) {
        this._fillOverlayGeometrySuppressesStoryMarkers = false;
        Object.values(this._fillLabelMarkers || {}).forEach((m) => this._setCountryFillLabelGeometryPillHidden(m && m._icon, false));
        (this._cityHighlights || []).forEach((c) =>
          this.applyFillGeometryVisibilityFade(c && c.labelMarker && c.labelMarker._icon, false));
        try {
          const sm = window.storyManager;
          if (!this._fillOverlaySyncSkipStoryMarkerPass && sm && typeof sm.syncAppliedStoryMarkersFillGeometryVisibility === 'function') {
            sm.syncAppliedStoryMarkersFillGeometryVisibility();
          }
        } catch (_) {}
        return;
      }
      const suppressBeforeThisPass = !!this._fillOverlayGeometrySuppressesStoryMarkers;
      let anyFillLabelGeometryHidden = false;
      Object.keys(this._fillLabelMarkers || {}).forEach((iso2) => {
        const m = this._fillLabelMarkers[iso2];
        const h = this._highlighted[iso2];
        if (!m || !m._icon || (h && h.showLabel === false)) return;
        const ll = this._fillCountryTargetLatLng(iso2, h, mc);
        if (!ll) {
          this._setCountryFillLabelGeometryPillHidden(m._icon, false);
          return;
        }
        // Anchor-only for FILLS country names: strict footprint often fails on small states (e.g. Qatar) and hid only
        // the pill while CSS kept the chevron — bad UX. If the label anchor is inside the fill, show the full stack.
        const inside = this._isPointInsideFilledCountry(glMap, iso2, ll.lng, ll.lat);
        if (!inside) anyFillLabelGeometryHidden = true;
        this._setCountryFillLabelGeometryPillHidden(m._icon, !inside);
      });
      (this._cityHighlights || []).forEach((c) => {
        if (!c || c.showLabel === false || !c.labelMarker || !c.labelMarker._icon) return;
        const ll = this._fillCityLabelTargetLatLng(c);
        if (!ll || c.lat == null || c.lng == null) {
          this.applyFillGeometryVisibilityFade(c.labelMarker._icon, false);
          return;
        }
        const samples = this._fillLabelIconSampleLatLngs(c.labelMarker._icon);
        let inside;
        if (samples && samples.length) {
          inside = this._isCityLabelFootprintInside(glMap, c, samples);
        } else {
          const hosts = this._highlightedIsoKeysContainingPoint(glMap, c.lat, c.lng);
          if (hosts.length) {
            inside = hosts.some((iso) => this._isPointInsideFilledCountry(glMap, iso, ll.lng, ll.lat));
          } else {
            inside = Object.keys(this._highlighted || {}).some((iso) =>
              this._isPointInsideFilledCountry(glMap, iso, ll.lng, ll.lat));
          }
        }
        if (!inside) anyFillLabelGeometryHidden = true;
        this.applyFillGeometryVisibilityFade(c.labelMarker._icon, !inside);
      });
      this._fillOverlayGeometrySuppressesStoryMarkers = anyFillLabelGeometryHidden;
      try {
        const sm = window.storyManager;
        if (!this._fillOverlaySyncSkipStoryMarkerPass && sm && typeof sm.syncAppliedStoryMarkersFillGeometryVisibility === 'function') {
          sm.syncAppliedStoryMarkersFillGeometryVisibility(suppressBeforeThisPass);
        }
      } catch (_) {}
    }

    clearAll() {
      this._clearCountrySelectionFocus();
      Object.keys(this._highlighted).forEach(iso2 => this._removeHighlight(iso2));
      (this._cityHighlights || []).slice().forEach(c => {
        if (c.dotMarker && this._cityHighlightLayer) this._cityHighlightLayer.removeLayer(c.dotMarker);
        if (c.labelMarker && this._fillLabelLayer) this._fillLabelLayer.removeLayer(c.labelMarker);
      });
      this._cityHighlights = [];
      this._refreshList();
    }

    /** Hard visual clear fallback for fast preset transitions (no lingering tinted fills). */
    forceClearAllFillVisuals() {
      this._clearCountrySelectionFocus();
      this._highlighted = {};
      this._invalidateFillBoundaryFeaturesCache();
      this._cityHighlights = [];
      try { this._clearFillFlagImageOverlays(); } catch (_) {}
      try { if (this._fillLabelLayer) this._fillLabelLayer.clearLayers(); } catch (_) {}
      try { if (this._cityHighlightLayer) this._cityHighlightLayer.clearLayers(); } catch (_) {}
      this._fillLabelMarkers = {};
      try {
        const glMap = this._getActiveMapboxMap();
        if (glMap && glMap.getLayer && glMap.getLayer(this._vectorFillLayerId)) {
          // Hard-hide first so stale paint cannot remain visible during motion.
          try { glMap.setLayoutProperty(this._vectorFillLayerId, 'visibility', 'none'); } catch (_) {}
          try { glMap.setFilter(this._vectorFillLayerId, ['==', ['get', 'iso_3166_1'], '__touch_none__']); } catch (_) {}
          glMap.setPaintProperty(this._vectorFillLayerId, 'fill-color', 'rgba(0,0,0,0)');
          glMap.setPaintProperty(this._vectorFillLayerId, 'fill-opacity', 0);
        }
      } catch (_) {}
      try { this.cancelPendingVectorFillSync(); } catch (_) {}
      try { this._syncVectorCountryFills(); } catch (_) {}
      try { this._syncFilledCountryLabelsLayer(); } catch (_) {}
      this._refreshList();
    }

    switchBasemap(type, onDone, opts) {
      const switchOpts = opts || {};
      const skipVT = !!switchOpts.skipViewTransition;
      const mc = window.mapCore || (window.app && window.app.mapCore);
      void type;
      const effectiveType = 'mb_basemap';
      if (!BASE_MAPS[effectiveType] || !mc) {
        if (typeof onDone === 'function') onDone(new Error('Invalid type or no map'));
        return;
      }

      const basemapEngine =
        window.MapCore && typeof window.MapCore.getEffectiveBasemapProvider === 'function'
          ? window.MapCore.getEffectiveBasemapProvider()
          : (() => {
              const mapCfgForEngine = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map;
              const raw = (mapCfgForEngine && mapCfgForEngine.basemapProvider) || 'leaflet';
              if (window.MapCore && typeof window.MapCore.normalizeBasemapProvider === 'function') {
                return window.MapCore.normalizeBasemapProvider(raw);
              }
              const p = String(raw).toLowerCase();
              if (p === 'mapbox') return 'mapbox';
              if (p === 'esri') return 'esri';
              return 'leaflet';
            })();

      // Esri: Leaflet raster tiles from ArcGIS MapServer (no Mapbox token).
      if (basemapEngine === 'esri') {
        const currentIsGL = !!mc._glLayer;
        const resolveEsriRasterUrlForBasemapSlot = () => {
          let url = '';
          try {
            const rawBm = localStorage.getItem('touch_basemap_settings');
            if (rawBm) {
              const parsed = JSON.parse(rawBm);
              const bm0 = parsed && parsed.basemap && typeof parsed.basemap === 'object' ? parsed.basemap : {};
              const u = String(bm0.basemapUri || bm0.mapboxStyleUrl || '').trim();
              const prov = String(bm0.basemapProvider || '').toLowerCase();
              // ArcGIS https templates are often stored with a stale basemapProvider (e.g. mapbox from
              // config); still honor the URL so we do not fall back to World Street Map.
              if (u && /^https:\/\//i.test(u) && (prov === '' || prov === 'esri' || prov === 'mapbox')) {
                url = u;
              }
            }
          } catch (_) {}
          const MC = window.MapCore;
          if (!url && MC && typeof MC.getEsriBasemapTileUrlForMbKey === 'function') {
            url = MC.getEsriBasemapTileUrlForMbKey(effectiveType);
          }
          if (!url) {
            url = 'https://services.arcgisonline.com/arcgis/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}';
          }
          return url;
        };
        const currentEsriTileTemplate = () => {
          const tl = mc.tileLayer;
          if (!tl || mc._glLayer) return '';
          try {
            const u = tl._url != null ? tl._url : (tl.options && tl.options.url);
            return u != null ? String(u).trim() : '';
          } catch (_) {
            return '';
          }
        };
        // Do not skip when localStorage now points at a different template than the active raster layer
        // (e.g. story bundle wrote topo after the first startup switch applied streets).
        if (this._currentBase === effectiveType && mc.tileLayer && !currentIsGL) {
          const want = resolveEsriRasterUrlForBasemapSlot();
          const have = currentEsriTileTemplate();
          if (have && want === have) {
            if (typeof onDone === 'function') onDone();
            return;
          }
        }

        mc._basemapSwitchSeq = (mc._basemapSwitchSeq || 0) + 1;
        const basemapSwitchSeq = mc._basemapSwitchSeq;
        const map = mc.map;
        const transitionCfg = (window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.basemapSwitchTransition) || {};
        let savedCenter = null;
        let savedZoom = null;

        const finishSwitchTransition = (err) => {
          if (basemapSwitchSeq !== mc._basemapSwitchSeq) return;
          const wantFly = !skipVT && map && transitionCfg.enabled !== false;
          if (!wantFly || savedCenter == null || savedZoom == null) {
            if (typeof onDone === 'function') onDone(err || null);
            return;
          }
          let doneOnce = false;
          const endFlying = () => {
            const el = document.getElementById('map');
            if (el) el.classList.remove('map-flying');
          };
          const complete = () => {
            if (doneOnce) return;
            doneOnce = true;
            try { map.off('moveend', onMoveEnd); } catch (_) {}
            endFlying();
            if (typeof onDone === 'function') onDone(err || null);
          };
          function onMoveEnd() {
            complete();
          }
          if (err) {
            endFlying();
            map.flyTo(savedCenter, savedZoom, { animate: true, duration: 0.48, easeLinearity: 0.25 });
            map.once('moveend', onMoveEnd);
            setTimeout(complete, 2200);
            return;
          }
          const inDur = typeof transitionCfg.flyInDuration === 'number' ? transitionCfg.flyInDuration : 0.72;
          const ease = typeof transitionCfg.easeLinearity === 'number' ? transitionCfg.easeLinearity : 0.28;
          const mapEl = document.getElementById('map');
          if (mapEl) mapEl.classList.add('map-flying');
          map.flyTo(savedCenter, savedZoom, { animate: true, duration: inDur, easeLinearity: ease });
          map.once('moveend', onMoveEnd);
          setTimeout(complete, Math.min(4500, inDur * 1000 + 1600));
        };

        const applyMapElBasemapClass = (base) => {
          const mapEl = document.getElementById('map');
          if (!mapEl) return;
          mapEl.classList.remove('map-basemap-dark', 'map-basemap-satellite', 'map-basemap-light', 'map-basemap-basemap');
          if (base === 'mb_satellite') mapEl.classList.add('map-basemap-satellite');
          else if (base === 'mb_light') mapEl.classList.add('map-basemap-light');
          else if (base === 'mb_dark') mapEl.classList.add('map-basemap-dark');
          else mapEl.classList.add('map-basemap-basemap');
        };

        const applyUIStateEsri = (base) => {
          this._currentBase = base;
          if (this._panel) {
            this._panel.querySelectorAll('.ch-base-btn').forEach(b => b.classList.remove('ch-base-btn--active'));
            const one = this._panel.querySelector('.ch-base-btn[data-base="' + base + '"]');
            if (one) one.classList.add('ch-base-btn--active');
          }
          if (window.app && typeof window.app._syncScenePanelBasemapTheme === 'function') {
            window.app._syncScenePanelBasemapTheme();
          }
          if (window.app && typeof window.app._syncSceneBasemapRowFromType === 'function') {
            window.app._syncSceneBasemapRowFromType(base);
          }
          applyMapElBasemapClass(base);
        };

        const doEsriSwitch = () => {
          if (basemapSwitchSeq !== mc._basemapSwitchSeq) return;
          if (mc._glLayer) {
            try { map.removeLayer(mc._glLayer); } catch (_) {}
            mc._glLayer = null;
          }
          const MC = window.MapCore;
          const url = resolveEsriRasterUrlForBasemapSlot();
          const mapCap = typeof map.getMaxZoom === 'function' ? map.getMaxZoom() : 18;
          const extra = MC && typeof MC.getEsriTileLayerExtraOptions === 'function'
            ? MC.getEsriTileLayerExtraOptions(mapCap)
            : { maxZoom: 19 };
          const leafletOpts = {
            attribution: false,
            keepBuffer: 4,
            updateWhenZooming: true,
            updateWhenIdle: true,
            updateInterval: 180,
            opacity: 1,
            crossOrigin: false,
            ...extra
          };
          const newLayer = L.tileLayer(url, leafletOpts);
          mc.setTileLayerWithFade(newLayer).then(() => {
            if (basemapSwitchSeq !== mc._basemapSwitchSeq) return;
            mc._basemapSource = 'esri-raster';
            document.body.setAttribute('data-basemap-source', 'esri-raster');
            try {
              if (window.app && typeof window.app._syncNewsTilePaneGrayscaleFilter === 'function') {
                window.app._syncNewsTilePaneGrayscaleFilter();
              }
            } catch (_) {}
            applyUIStateEsri(effectiveType);
            try { this._syncVectorCountryFills(); } catch (_) {}
            try { if (typeof mc.reapplyTintStyles === 'function') mc.reapplyTintStyles(); } catch (_) {}
            try { if (typeof mc._updateCityVisibility === 'function') mc._updateCityVisibility(); } catch (_) {}
            try { if (typeof mc.scheduleMapViewportSyncPasses === 'function') mc.scheduleMapViewportSyncPasses(); } catch (_) {}
            finishSwitchTransition(null);
          }).catch((e) => {
            finishSwitchTransition(e);
          });
        };

        const kickoffEsriSwitch = () => {
          if (basemapSwitchSeq !== mc._basemapSwitchSeq) return;
          doEsriSwitch();
        };

        const useZoomIntro = !skipVT && map && transitionCfg.enabled !== false;
        if (useZoomIntro) {
          savedCenter = map.getCenter();
          savedZoom = map.getZoom();
          const minZ = typeof map.getMinZoom === 'function' ? map.getMinZoom() : 2;
          const delta = typeof transitionCfg.zoomOutLevels === 'number' ? transitionCfg.zoomOutLevels : 2;
          const targetZ = Math.max(minZ, savedZoom - delta);
          const outDur = typeof transitionCfg.flyOutDuration === 'number' ? transitionCfg.flyOutDuration : 0.55;
          const easeOut = typeof transitionCfg.easeLinearity === 'number' ? transitionCfg.easeLinearity : 0.28;
          if (targetZ < savedZoom - 0.08) {
            const mapEl = document.getElementById('map');
            if (mapEl) mapEl.classList.add('map-flying');
            map.flyTo(savedCenter, targetZ, { animate: true, duration: outDur, easeLinearity: easeOut });
            const onZoomOutEnd = () => {
              if (basemapSwitchSeq !== mc._basemapSwitchSeq) return;
              const el = document.getElementById('map');
              if (el) el.classList.remove('map-flying');
              kickoffEsriSwitch();
            };
            map.once('moveend', onZoomOutEnd);
          } else {
            kickoffEsriSwitch();
          }
        } else {
          kickoffEsriSwitch();
        }
        return;
      }

      const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.countryHighlights;
      const token = cfg && cfg.mapboxToken;
      const customMapboxStyle =
        typeof window.TOUCH_getMapboxBasemapStyleUrl === 'function'
          ? window.TOUCH_getMapboxBasemapStyleUrl()
          : cfg && cfg.mapboxStyleUrl;
      const allowMapboxStyleFallback = !!(cfg && cfg.allowMapboxStyleFallback);
      const localStyles = (cfg && cfg.localVectorStyles) || {};
      const localEnabled = cfg ? cfg.localVectorEnabled !== false : true;
      const canUseGL = !!(window.L && (window.L.mapboxGL || window.L.MapboxGL));
      if (!canUseGL || !token) {
        console.warn('[country-highlight] Mapbox GL and token required. Sat/Basemap switch needs a valid token from /api/mapbox-token.');
        if (typeof onDone === 'function') onDone(new Error('Mapbox GL and token required'));
        return;
      }

      let styleUrl;
      let usedLocalVector = false;
      {
        let persistedCustomUrl = '';
        try {
          const rawBm = localStorage.getItem('touch_basemap_settings');
          if (rawBm) {
            const parsed = JSON.parse(rawBm);
            const bm0 = parsed && parsed.basemap && typeof parsed.basemap === 'object' ? parsed.basemap : {};
            const u = String(bm0.basemapUri || bm0.mapboxStyleUrl || '').trim();
            const prov = String(bm0.basemapProvider || '').toLowerCase();
            if (u && /^mapbox:\/\//i.test(u) && (prov === '' || prov === 'mapbox')) persistedCustomUrl = u;
          }
        } catch (_) {}
        const localBasemap = (localStyles.mb_basemap || localStyles.basemap || '').trim();
        styleUrl = persistedCustomUrl || ((localEnabled && localBasemap) ? localBasemap : null);
        if (!styleUrl && typeof customMapboxStyle === 'string' && customMapboxStyle.trim()) {
          styleUrl = customMapboxStyle.trim();
        }
        if (!styleUrl) styleUrl = DEFAULT_MAPBOX_STYLE_URL;
        usedLocalVector = !!(localEnabled && localBasemap && styleUrl === localBasemap);
      }

      const currentIsGL = !!mc._glLayer;
      if (this._currentBase === effectiveType && mc.tileLayer && currentIsGL) {
        if (typeof onDone === 'function') onDone();
        return;
      }

      mc._basemapSwitchSeq = (mc._basemapSwitchSeq || 0) + 1;
      const basemapSwitchSeq = mc._basemapSwitchSeq;
      const map = mc.map;
      const transitionCfg = (window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.basemapSwitchTransition) || {};
      let savedCenter = null;
      let savedZoom = null;

      const finishSwitchTransition = (err) => {
        if (basemapSwitchSeq !== mc._basemapSwitchSeq) return;
        const wantFly = !skipVT && map && transitionCfg.enabled !== false;
        if (!wantFly || savedCenter == null || savedZoom == null) {
          if (typeof onDone === 'function') onDone(err || null);
          return;
        }
        let doneOnce = false;
        const endFlying = () => {
          const el = document.getElementById('map');
          if (el) el.classList.remove('map-flying');
        };
        const complete = () => {
          if (doneOnce) return;
          doneOnce = true;
          try { map.off('moveend', onMoveEnd); } catch (_) {}
          endFlying();
          if (typeof onDone === 'function') onDone(err || null);
        };
        function onMoveEnd() {
          complete();
        }
        if (err) {
          endFlying();
          map.flyTo(savedCenter, savedZoom, { animate: true, duration: 0.48, easeLinearity: 0.25 });
          map.once('moveend', onMoveEnd);
          setTimeout(complete, 2200);
          return;
        }
        const inDur = typeof transitionCfg.flyInDuration === 'number' ? transitionCfg.flyInDuration : 0.72;
        const ease = typeof transitionCfg.easeLinearity === 'number' ? transitionCfg.easeLinearity : 0.28;
        const mapEl = document.getElementById('map');
        if (mapEl) mapEl.classList.add('map-flying');
        map.flyTo(savedCenter, savedZoom, { animate: true, duration: inDur, easeLinearity: ease });
        map.once('moveend', onMoveEnd);
        setTimeout(complete, Math.min(4500, inDur * 1000 + 1600));
      };

      const isSat = styleUrl.indexOf('satellite') >= 0 && styleUrl.indexOf('mapbox://styles/mapbox/') === 0;
      const bordersCb = document.getElementById('lcp-show-borders');
      const prevLayer = mc._glLayer || mc.tileLayer || null;
      const dropPrevLayer = () => {
        if (prevLayer) {
          try { mc.map.removeLayer(prevLayer); } catch (_) {}
        }
      };
      const setSourceKind = (kind) => {
        mc._basemapSource = kind;
        document.body.setAttribute('data-basemap-source', kind);
      };

        const doSwitch = () => {
        const prevBase = this._currentBase;
        const crossfadeMs = typeof transitionCfg.crossfadeMs === 'number' ? transitionCfg.crossfadeMs : 560;
        const crossfadeSec = (Math.max(220, crossfadeMs) / 1000).toFixed(3);
        const crossfadeEasing = 'ease-in-out';

        const applyMapElBasemapClass = (base) => {
          const mapEl = document.getElementById('map');
          if (!mapEl) return;
          mapEl.classList.remove('map-basemap-dark', 'map-basemap-satellite', 'map-basemap-light', 'map-basemap-basemap');
          if (base === 'mb_satellite') mapEl.classList.add('map-basemap-satellite');
          else if (base === 'mb_light') mapEl.classList.add('map-basemap-light');
          else if (base === 'mb_dark') mapEl.classList.add('map-basemap-dark');
          else mapEl.classList.add('map-basemap-basemap');
        };

        /**
         * deferMapChrome: keep old sat/custom CSS on #map until new GL style is ready (crossfade).
         * deferCurrentBase: do NOT set _currentBase / CH buttons / scene theme until load succeeds — otherwise
         * switchBasemap() thinks we’re already on the target while the GL layer is still the old one and returns
         * early (map stuck on satellite, UI shows CUSTOM).
         */
        const applyUIState = (base, uiOpts) => {
          const o = uiOpts || {};
          const deferChrome = !!o.deferMapChrome;
          const deferBase = !!o.deferCurrentBase;
          if (!deferBase) {
            this._currentBase = base;
            if (this._panel) {
              this._panel.querySelectorAll('.ch-base-btn').forEach(b => b.classList.remove('ch-base-btn--active'));
              const one = this._panel.querySelector('.ch-base-btn[data-base="' + base + '"]');
              if (one) one.classList.add('ch-base-btn--active');
            }
            if (window.app && typeof window.app._syncScenePanelBasemapTheme === 'function') {
              window.app._syncScenePanelBasemapTheme();
            }
            if (window.app && typeof window.app._syncSceneBasemapRowFromType === 'function') {
              window.app._syncSceneBasemapRowFromType(base);
            }
          }
          if (!deferChrome) applyMapElBasemapClass(base);
        };

        const defaultStyleId = MB_STYLE_MAP[effectiveType];
            const defaultMapboxStyle = defaultStyleId ? ('mapbox://styles/mapbox/' + defaultStyleId) : null;
            const styleCandidates = [styleUrl];
            if (allowMapboxStyleFallback && defaultMapboxStyle && styleUrl !== defaultMapboxStyle && styleUrl.indexOf('mapbox://') === 0) {
              styleCandidates.push(defaultMapboxStyle);
            }

            let attemptIndex = 0;
            const tryMountVector = () => {
              const mapCore = window.mapCore || (window.app && window.app.mapCore);
              const map = mapCore && mapCore.map;
              if (!mapCore || !map) {
                setSourceKind('vector-error');
                applyUIState(prevBase);
                finishSwitchTransition(new Error('Map not ready'));
                return;
              }
              const tryStyle = styleCandidates[attemptIndex];
              const glOptions = (window.MapCore && typeof window.MapCore.buildMapboxGLLayerOptions === 'function')
                ? window.MapCore.buildMapboxGLLayerOptions(tryStyle, token)
                : {
                  style: tryStyle,
                  attribution: false,
                  pane: 'tilePane',
                  projection: 'mercator',
                  ...(tryStyle.indexOf('mapbox://') === 0 && token ? { accessToken: token } : {})
                };
              let loaded = false;
              let timeoutId = null;
              let layer = null;
              const handleFail = () => {
                if (loaded) return;
                if (timeoutId) clearTimeout(timeoutId);
                if (layer && mapCore && map) {
                  try { map.removeLayer(layer); } catch (_) {}
                }
                attemptIndex += 1;
                if (attemptIndex < styleCandidates.length) {
                  tryMountVector();
                  return;
                }
                setSourceKind('vector-error');
                applyUIState(prevBase);
                finishSwitchTransition(new Error('Failed to load style'));
              };
              try {
                layer = L.mapboxGL(glOptions).addTo(map);
              } catch (err) {
                console.warn('[country-highlight] Mapbox GL addTo failed:', err);
                handleFail();
                return;
              }
              const BASEMAP_CROSSFADE_MS = Math.max(220, crossfadeMs);
              const newContainer = (typeof layer.getContainer === 'function') ? layer.getContainer() : layer._container;
              if (newContainer && newContainer.style) {
                newContainer.style.opacity = '0';
                newContainer.style.willChange = 'opacity';
                newContainer.style.transition = 'opacity ' + crossfadeSec + 's ' + crossfadeEasing;
              }
              const glMap = layer.getMapboxMap();
              const isOfficialSatV9 = tryStyle.indexOf('mapbox://styles/mapbox/satellite-v9') === 0;
              const isMapboxSatellite = isSat && isOfficialSatV9;
              const loadTimeoutMs = isSat ? 12000 : 4000;
              glMap.once('load', () => {
                const styleObj = (typeof glMap.getStyle === 'function') ? glMap.getStyle() : null;
                const srcCount = styleObj && styleObj.sources ? Object.keys(styleObj.sources).length : 0;
                const layerCount = styleObj && Array.isArray(styleObj.layers) ? styleObj.layers.length : 0;
                const isEmpty = srcCount === 0 && layerCount === 0;
                if (isEmpty && !isMapboxSatellite) {
                  handleFail();
                  return;
                }
                loaded = true;
                if (timeoutId) clearTimeout(timeoutId);
                if (window.MapCore && typeof window.MapCore.applyMapboxProjectionToMap === 'function') {
                  window.MapCore.applyMapboxProjectionToMap(glMap);
                } else {
                  try { glMap.setProjection({ name: 'mercator' }); } catch (_) {
                    try { glMap.setProjection('mercator'); } catch (__) {}
                  }
                }
                try {
                  document.body.classList.toggle('touch-mapbox-globe', window.MapCore && window.MapCore.getPreferredMapboxProjection() === 'globe');
                } catch (_) {}
                glMap.resize();
                applyMapElBasemapClass(effectiveType);
                requestAnimationFrame(() => {
                  requestAnimationFrame(() => {
                    const prev = prevLayer;
                    const prevContainer = prev && (typeof prev.getContainer === 'function') ? prev.getContainer() : (prev && prev._container) || null;
                    if (prevContainer && prevContainer.style && map.hasLayer(prev)) {
                      prevContainer.style.willChange = 'opacity';
                      prevContainer.style.transition = 'opacity ' + crossfadeSec + 's ' + crossfadeEasing;
                      // Keep old container visible until the new GL map is actually ready to draw.
                      // This prevents "blank outer tiles" during slow tile decode at large zoom jumps.
                      prevContainer.style.opacity = '1';
                      if (newContainer && newContainer.style) newContainer.style.opacity = '0';
                      let revealed = false;
                      let idleTimeoutId = null;
                      const reveal = () => {
                        if (revealed) return;
                        revealed = true;
                        if (idleTimeoutId) clearTimeout(idleTimeoutId);
                        // Crossfade: now hide old and reveal new.
                        if (prevContainer && prevContainer.style) prevContainer.style.opacity = '0';
                        if (newContainer && newContainer.style) newContainer.style.opacity = '1';
                        setTimeout(() => {
                          dropPrevLayer();
                          if (newContainer && newContainer.style) {
                            newContainer.style.willChange = '';
                            newContainer.style.transition = '';
                          }
                          if (prevContainer && prevContainer.style) {
                            prevContainer.style.willChange = '';
                            prevContainer.style.transition = '';
                            prevContainer.style.opacity = '1';
                          }
                        }, BASEMAP_CROSSFADE_MS);
                      };
                      try { glMap.once('idle', reveal); } catch (_) { reveal(); }
                      idleTimeoutId = setTimeout(reveal, BASEMAP_CROSSFADE_MS + 1800);
                    } else {
                      dropPrevLayer();
                      // If there was no previous layer to crossfade, still delay reveal until idle
                      // to avoid a short blank while the outer tiles finish decoding.
                      let revealed = false;
                      let idleTimeoutId = null;
                      const revealNewOnly = () => {
                        if (revealed) return;
                        revealed = true;
                        if (idleTimeoutId) clearTimeout(idleTimeoutId);
                        if (newContainer && newContainer.style) {
                          newContainer.style.opacity = '1';
                          newContainer.style.willChange = '';
                          newContainer.style.transition = '';
                        }
                      };
                      try { glMap.once('idle', revealNewOnly); } catch (_) { revealNewOnly(); }
                      idleTimeoutId = setTimeout(revealNewOnly, BASEMAP_CROSSFADE_MS + 1800);
                    }
                  });
                });
                mc._glLayer = layer;
                mc.tileLayer = layer;
                setSourceKind(usedLocalVector ? 'local-vector' : 'mapbox-vector');
                applyUIState(effectiveType);
                try {
                  const app = window.app || window._appInstance;
                  if (app && typeof app._syncNewsTilePaneGrayscaleFilter === 'function') app._syncNewsTilePaneGrayscaleFilter();
                } catch (_) {}
                finishSwitchTransition(null);
                this._syncVectorCountryFills();
                if (typeof mc.reapplyTintStyles === 'function') mc.reapplyTintStyles();
                const showBorders = !!(bordersCb && bordersCb.checked && mc._landBordersVisible);
                const useBoundariesTileset = !!(window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.landBordersUseBoundariesTileset);
                const layersCfg = typeof mc._getLandBordersLayersConfig === 'function' ? mc._getLandBordersLayersConfig() : ['country'];
                if (useBoundariesTileset) {
                  if (typeof mc._setMapboxAdminBoundaryVisibility === 'function') mc._setMapboxAdminBoundaryVisibility(false);
                  if (typeof this.setAdminBoundariesOverlayVisibility === 'function') {
                    this.setAdminBoundariesOverlayVisibility(showBorders && layersCfg.includes('admin0'), showBorders && layersCfg.includes('admin1'));
                  }
                  if (typeof this.setAdminBoundariesOverlayStyle === 'function') {
                    this.setAdminBoundariesOverlayStyle(this.getBorderCoastlineColor(), this.getLandBorderThickness());
                  }
                  if (typeof this.setCountryBorderVisibility === 'function') {
                    this.setCountryBorderVisibility(!!(showBorders && layersCfg.includes('country')));
                  }
                } else if (typeof mc._reconcileVectorLandBorderLayers === 'function') {
                  mc._reconcileVectorLandBorderLayers(showBorders);
                  if (showBorders && typeof mc._setMapboxAdminBoundaryStyle === 'function') {
                    mc._setMapboxAdminBoundaryStyle(this.getBorderCoastlineColor(), this.getLandBorderThickness());
                  }
                } else if (typeof mc._setMapboxAdminBoundaryVisibility === 'function') {
                  mc._setMapboxAdminBoundaryVisibility(showBorders);
                  if (showBorders && typeof mc._setMapboxAdminBoundaryStyle === 'function') {
                    mc._setMapboxAdminBoundaryStyle(this.getBorderCoastlineColor(), this.getLandBorderThickness());
                  }
                  const showCountryOverlay = typeof mc._getLandBordersCountryOverlayVisible === 'function'
                    ? mc._getLandBordersCountryOverlayVisible(showBorders)
                    : !!(showBorders && layersCfg.includes('country'));
                  if (typeof this.setCountryBorderVisibility === 'function') {
                    this.setCountryBorderVisibility(!!showCountryOverlay);
                  }
                }
                if (typeof mc.setupVectorTiltAfterGLLoad === 'function') mc.setupVectorTiltAfterGLLoad();
                if (typeof mc.scheduleMapViewportSyncPasses === 'function') mc.scheduleMapViewportSyncPasses();
              });
              glMap.once('error', () => handleFail());
              timeoutId = setTimeout(handleFail, loadTimeoutMs);
            };
        tryMountVector();
        setSourceKind('vector-pending');
        applyUIState(effectiveType, { deferMapChrome: true, deferCurrentBase: true });

        if (mc.landBordersLayer && mc.map.hasLayer(mc.landBordersLayer)) {
          mc.map.removeLayer(mc.landBordersLayer);
        }
        const showBorders = !!(bordersCb && bordersCb.checked && mc._landBordersVisible);
        const useBoundariesTileset = !!(window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.landBordersUseBoundariesTileset);
        const layersCfg = typeof mc._getLandBordersLayersConfig === 'function' ? mc._getLandBordersLayersConfig() : ['country'];
        if (useBoundariesTileset) {
          if (typeof mc._setMapboxAdminBoundaryVisibility === 'function') mc._setMapboxAdminBoundaryVisibility(false);
          if (typeof this.setAdminBoundariesOverlayVisibility === 'function') {
            this.setAdminBoundariesOverlayVisibility(showBorders && layersCfg.includes('admin0'), showBorders && layersCfg.includes('admin1'));
          }
          if (typeof this.setAdminBoundariesOverlayStyle === 'function') {
            this.setAdminBoundariesOverlayStyle(this.getBorderCoastlineColor(), this.getLandBorderThickness());
          }
          if (typeof this.setCountryBorderVisibility === 'function') {
            this.setCountryBorderVisibility(!!(showBorders && layersCfg.includes('country')));
          }
        } else if (typeof mc._reconcileVectorLandBorderLayers === 'function') {
          mc._reconcileVectorLandBorderLayers(showBorders);
          if (showBorders && typeof mc._setMapboxAdminBoundaryStyle === 'function') {
            mc._setMapboxAdminBoundaryStyle(this.getBorderCoastlineColor(), this.getLandBorderThickness());
          }
        } else if (typeof mc._setMapboxAdminBoundaryVisibility === 'function') {
          mc._setMapboxAdminBoundaryVisibility(showBorders);
          if (showBorders && typeof mc._setMapboxAdminBoundaryStyle === 'function') {
            mc._setMapboxAdminBoundaryStyle(this.getBorderCoastlineColor(), this.getLandBorderThickness());
          }
          const showCountryOverlay = typeof mc._getLandBordersCountryOverlayVisible === 'function'
            ? mc._getLandBordersCountryOverlayVisible(showBorders)
            : !!(showBorders && layersCfg.includes('country'));
          if (typeof this.setCountryBorderVisibility === 'function') {
            this.setCountryBorderVisibility(!!showCountryOverlay);
          }
        }

        if (typeof mc.reapplyTintStyles === 'function') mc.reapplyTintStyles();
        if (typeof mc._updateCityVisibility === 'function') mc._updateCityVisibility();
      };

      let basemapSwitchUsedZoomIntro = false;

      const kickoffDoSwitch = () => {
        if (basemapSwitchSeq !== mc._basemapSwitchSeq) return;
        // Crossfade handles perceived transition; a fixed delay before swap only caused blank/stutter.
        doSwitch();
      };

      const useZoomIntro = !skipVT && map && transitionCfg.enabled !== false;
      if (useZoomIntro) {
        savedCenter = map.getCenter();
        savedZoom = map.getZoom();
        const minZ = typeof map.getMinZoom === 'function' ? map.getMinZoom() : 2;
        const delta = typeof transitionCfg.zoomOutLevels === 'number' ? transitionCfg.zoomOutLevels : 2;
        const targetZ = Math.max(minZ, savedZoom - delta);
        const outDur = typeof transitionCfg.flyOutDuration === 'number' ? transitionCfg.flyOutDuration : 0.55;
        const easeOut = typeof transitionCfg.easeLinearity === 'number' ? transitionCfg.easeLinearity : 0.28;
        if (targetZ < savedZoom - 0.08) {
          basemapSwitchUsedZoomIntro = true;
          const mapEl = document.getElementById('map');
          if (mapEl) mapEl.classList.add('map-flying');
          map.flyTo(savedCenter, targetZ, { animate: true, duration: outDur, easeLinearity: easeOut });
          const onZoomOutEnd = () => {
            if (basemapSwitchSeq !== mc._basemapSwitchSeq) return;
            const el = document.getElementById('map');
            if (el) el.classList.remove('map-flying');
            kickoffDoSwitch();
          };
          map.once('moveend', onZoomOutEnd);
        } else {
          kickoffDoSwitch();
        }
      } else {
        kickoffDoSwitch();
      }
    }

    /** User-chosen colour for land borders. */
    getBorderCoastlineColor() {
      const sceneEl = document.getElementById('scene-border-coastline-color');
      const lcpEl = document.getElementById('lcp-border-coastline-color');
      const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.mapLabels;
      return (sceneEl && sceneEl.value) || (lcpEl && lcpEl.value) || (cfg && cfg.borderCoastlineColor) || '#ffffff';
    }

    getLandBorderThickness() {
      const sceneEl = document.getElementById('scene-border-thickness');
      const lcpEl = document.getElementById('lcp-border-thickness');
      const cfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.mapLabels;
      const fromInput = (sceneEl && sceneEl.value !== '') ? Number(sceneEl.value) : (lcpEl && lcpEl.value !== '') ? Number(lcpEl.value) : NaN;
      const fromCfg = cfg && Number(cfg.landBorderThickness);
      const w = Number.isFinite(fromInput) ? fromInput : (Number.isFinite(fromCfg) ? fromCfg : 1.2);
      return (w > 0 && w < 10) ? w : 1.2;
    }

    /**
     * Sync land borders layer style to the current basemap (dark/light/sat).
     * Call when borders are toggled on from the label panel so style matches launch basemap.
     */
    syncLandBordersStyle() {
      const mc = window.mapCore || (window.app && window.app.mapCore);
      if (!mc) return;
      const isVector = mc._isVectorBasemapActive && mc._isVectorBasemapActive();
      const bordersCb = document.getElementById('lcp-show-borders');
      const showBorders = !!(bordersCb && bordersCb.checked && mc._landBordersVisible);

      if (isVector) {
        if (mc.landBordersLayer && mc.map.hasLayer(mc.landBordersLayer)) {
          mc.map.removeLayer(mc.landBordersLayer);
        }
        const lineColor = this.getBorderCoastlineColor();
        const lineWidth = this.getLandBorderThickness();
        const qOnlyCfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.qatarOnlyMap;
        const useBoundariesTileset = !!(window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.landBordersUseBoundariesTileset);
        const layersCfg = typeof mc._getLandBordersLayersConfig === 'function' ? mc._getLandBordersLayersConfig() : ['country'];

        if (useBoundariesTileset) {
          if (typeof mc._setMapboxAdminBoundaryVisibility === 'function') {
            mc._setMapboxAdminBoundaryVisibility(false);
          }
          const hideAdm = !!(window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.landBordersHideAdmin0WhenFilled);
          const hasF = Object.keys(this._highlighted || {}).length > 0;
          const showAdm0 = !!(showBorders && layersCfg.includes('admin0') && !(hideAdm && hasF));
          this.setAdminBoundariesOverlayVisibility(showAdm0, !!(showBorders && layersCfg.includes('admin1')));
          this.setAdminBoundariesOverlayStyle(lineColor, lineWidth);
          this.setCountryBorderVisibility(!!(showBorders && layersCfg.includes('country')));
          this._syncFilledSyncBorderOverlay(this._getActiveMapboxMap());
        } else if (typeof mc._reconcileVectorLandBorderLayers === 'function') {
          mc._reconcileVectorLandBorderLayers(showBorders);
          if (typeof mc._setMapboxAdminBoundaryStyle === 'function') {
            mc._setMapboxAdminBoundaryStyle(lineColor, lineWidth);
          }
          const showCountryOverlay = typeof mc._getLandBordersCountryOverlayVisible === 'function'
            ? mc._getLandBordersCountryOverlayVisible(showBorders)
            : !!(showBorders && layersCfg.includes('country'));
          const glMap = this._getActiveMapboxMap();
          if (showCountryOverlay && glMap && glMap.getLayer(this._vectorBorderLayerId)) {
            try {
              glMap.setPaintProperty(this._vectorBorderLayerId, 'line-color', lineColor);
              glMap.setPaintProperty(this._vectorBorderLayerId, 'line-width', lineWidth);
            } catch (_) {}
          }
          this._syncFilledSyncBorderOverlay(glMap);
        } else {
          if (typeof mc._setMapboxAdminBoundaryVisibility === 'function') {
            mc._setMapboxAdminBoundaryVisibility(showBorders);
          }
          if (typeof mc._setMapboxAdminBoundaryStyle === 'function') {
            mc._setMapboxAdminBoundaryStyle(lineColor, lineWidth);
          }
          const showCountryOverlay = typeof mc._getLandBordersCountryOverlayVisible === 'function'
            ? mc._getLandBordersCountryOverlayVisible(showBorders)
            : !!(showBorders && layersCfg.includes('country'));
          this.setCountryBorderVisibility(showCountryOverlay);
          if (showCountryOverlay) {
            const glMap = this._getActiveMapboxMap();
            if (glMap && glMap.getLayer(this._vectorBorderLayerId)) {
              try {
                glMap.setPaintProperty(this._vectorBorderLayerId, 'line-color', lineColor);
                glMap.setPaintProperty(this._vectorBorderLayerId, 'line-width', lineWidth);
              } catch (_) {}
            }
          }
        }
        {
          const glMapQ = this._getActiveMapboxMap();
          if (glMapQ && glMapQ.getLayer(this._qatarOnlyScopeLayerId)) {
            try {
              const qw = (qOnlyCfg && typeof qOnlyCfg.boundaryLineWidth === 'number' && qOnlyCfg.boundaryLineWidth > 0)
                ? qOnlyCfg.boundaryLineWidth
                : lineWidth;
              glMapQ.setPaintProperty(this._qatarOnlyScopeLayerId, 'line-color', lineColor);
              glMapQ.setPaintProperty(this._qatarOnlyScopeLayerId, 'line-width', qw);
            } catch (_) {}
          }
        }
        return;
      }

      return;
    }

    // Apply a full preset: switch basemap + fill all country groups
    applyPreset(preset) {
      if (preset.basemap) this.switchBasemap(preset.basemap, undefined, { skipViewTransition: true });
      this.clearAll();
      (preset.groups || []).forEach(group => {
        (group.countries || []).forEach(code => {
          const codeStr = String(code).toUpperCase();
          const iso2 = codeStr.length === 3 ? (ISO3_TO_ISO2[codeStr] || codeStr.slice(0, 2)) : codeStr.slice(0, 2);
          if (!iso2 || iso2.length !== 2) return;
          const name = (group.name || codeStr);
          this._addHighlight(iso2, name, null, group.color);
        });
      });
      this._refreshList();
      // Highlight active preset button
      this._panel.querySelectorAll('.ch-preset-btn').forEach(b => {
        b.classList.toggle('ch-preset-btn--active', b.dataset.preset === preset.name);
      });
      this._notifyScenePresetDirty();
    }

    // ── Highlight management ──────────────────────────────────────────────────

    _addHighlight(iso2, name, _feature, color, opacity) {
      this._removeHighlight(iso2);
      this._invalidateFillBoundaryFeaturesCache();
      const key = (typeof iso2 === 'string' && iso2.length === 2) ? iso2.toUpperCase() : (iso2 || '').toString().toUpperCase().slice(0, 2);
      if (!key || key.length !== 2) return;
      const op = typeof opacity === 'number' ? Math.max(0, Math.min(1, opacity)) : (this._opacity);
      const showLabelVal = (arguments.length > 5 && typeof arguments[5] === 'boolean') ? arguments[5] : true;
      const showCountryBorders = (arguments.length > 6 && typeof arguments[6] === 'boolean') ? arguments[6] : false;
      this._highlighted[key] = {
        color: color || this._activeColor,
        name: name || key,
        feature: null,
        layer: null,
        vector: true,
        opacity: op,
        showLabel: showLabelVal,
        showCountryBorders: !!showCountryBorders,
        labelOffsetDx: 0,
        labelOffsetDy: 0,
        labelAnchorLat: undefined,
        labelAnchorLng: undefined
      };
      this._syncVectorCountryFills();
      this._syncFilledCountryLabelsLayer();
      // Deferred sync so fill shows even when map/GL style isn't ready yet (e.g. new preset, first add)
      const self = this;
      requestAnimationFrame(() => { self._syncVectorCountryFills(); });
      setTimeout(() => { self._syncVectorCountryFills(); }, 150);
    }

    _removeHighlight(iso2) {
      const key = String(iso2 || '').toUpperCase();
      delete this._highlighted[key];
      this._invalidateFillBoundaryFeaturesCache();
      this._syncVectorCountryFills();
      this._syncFilledCountryLabelsLayer();
      if (this._selectionBoxIso && String(this._selectionBoxIso).toUpperCase() === key) {
        this._clearCountrySelectionFocus();
      }
    }

    /** Minimum zoom for basemap-style label gating (some UI paths still use this). */
    _getMinZoomForLabels() {
      return Math.max(0, parseInt(window.TOUCH_CONFIG?.map?.minZoomForLabels, 10) || 4);
    }

    /** Minimum zoom at which Fills-panel country/city name labels are shown. Uses `map.minZoomForFillLabels`; default 2 (hide only at world-scale z0–1), independent of basemap `minZoomForLabels`. */
    _getMinZoomForFillLabels() {
      const raw = parseInt(window.TOUCH_CONFIG?.map?.minZoomForFillLabels, 10);
      if (Number.isFinite(raw) && raw >= 0) return Math.max(0, raw);
      return 2;
    }

    /** ISO2 key for matching story `fills[].iso` to `_highlighted` (same idea as StoryManager.normalizeFillIsoForStory). */
    _fillIsoToKey(iso) {
      const s = (iso != null && iso !== '') ? String(iso).toUpperCase().trim() : '';
      if (!s) return '';
      if (s.length === 2 && /^[A-Z]{2}$/.test(s)) return s;
      if (s.length >= 3 && /^[A-Z]{3}/.test(s)) {
        const iso3 = s.slice(0, 3);
        const iso2 = typeof this.getIso2FromIso3 === 'function' ? this.getIso2FromIso3(iso3) : null;
        if (iso2 && /^[A-Z]{2}$/.test(String(iso2).toUpperCase())) return String(iso2).toUpperCase();
        return s.slice(0, 2);
      }
      return s.length >= 2 ? s.slice(0, 2) : '';
    }

    _isFillLabelLayersDraggable() {
      return !!(this.map && typeof document !== 'undefined' && document.body
        && !document.body.classList.contains('mode-onair'));
    }

    /** Clamp FILLS city label pixel offsets to global max radius. */
    _clampFillCityLabelOffsets(c) {
      if (!c) return;
      const mc = window.mapCore || (window.app && window.app.mapCore);
      if (!mc || typeof mc.clampLabelPixelDelta !== 'function') return;
      const maxR = typeof mc.getLabelDragMaxPixels === 'function' ? mc.getLabelDragMaxPixels() : 120;
      const cl = mc.clampLabelPixelDelta(Number(c.labelOffsetDx) || 0, Number(c.labelOffsetDy) || 0, maxR);
      c.labelOffsetDx = cl.dx;
      c.labelOffsetDy = cl.dy;
    }

    /** Same max radius as basemap country label drag + FILLS country dragend (not getLabelDragMaxPixels). */
    _fillCountryLabelDragMaxR(mc) {
      const m = mc || window.mapCore || (window.app && window.app.mapCore);
      if (!m) return 120;
      if (typeof m.getCountryLabelDragMaxPixels === 'function') return m.getCountryLabelDragMaxPixels();
      if (typeof m.getLabelDragMaxPixels === 'function') return m.getLabelDragMaxPixels();
      return 120;
    }

    _clampFillCountryLabelOffsets(h) {
      if (!h) return;
      const mc = window.mapCore || (window.app && window.app.mapCore);
      if (!mc || typeof mc.clampLabelPixelDelta !== 'function') return;
      const maxR = this._fillCountryLabelDragMaxR(mc);
      const cl = mc.clampLabelPixelDelta(Number(h.labelOffsetDx) || 0, Number(h.labelOffsetDy) || 0, maxR);
      h.labelOffsetDx = cl.dx;
      h.labelOffsetDy = cl.dy;
    }

    /** Shift lat/lng by pixel delta using layer points (same space Leaflet uses for marker placement). */
    _latLngWithPixelOffset(baseLat, baseLng, dx, dy) {
      if (!this.map || baseLat == null || baseLng == null) return L.latLng(baseLat, baseLng);
      const ddx = Number(dx) || 0;
      const ddy = Number(dy) || 0;
      if (ddx === 0 && ddy === 0) return L.latLng(baseLat, baseLng);
      try {
        const baseLp = this.map.latLngToLayerPoint(L.latLng(baseLat, baseLng));
        return this.map.layerPointToLatLng(L.point(baseLp.x + ddx, baseLp.y + ddy));
      } catch (_) {
        return L.latLng(baseLat, baseLng);
      }
    }

    /** After a drag, label position is stored as absolute lat/lng (like story markers), not recomputed from basemap. */
    _hasFillCountryLabelGeoAnchor(h) {
      const la = h && Number(h.labelAnchorLat);
      const lo = h && Number(h.labelAnchorLng);
      return Number.isFinite(la) && Number.isFinite(lo);
    }

    _hasFillCityLabelGeoAnchor(c) {
      const la = c && Number(c.labelAnchorLat);
      const lo = c && Number(c.labelAnchorLng);
      return Number.isFinite(la) && Number.isFinite(lo);
    }

    /** FILLS city/capital pill: pinned lat/lng after drag, else city point + pixel offset (layer space). */
    _fillCityLabelTargetLatLng(c) {
      if (!c || c.lat == null || c.lng == null) return null;
      const la = Number(c.labelAnchorLat);
      const lo = Number(c.labelAnchorLng);
      if (Number.isFinite(la) && Number.isFinite(lo)) return L.latLng(la, lo);
      return this._latLngWithPixelOffset(
        c.lat, c.lng,
        Number(c.labelOffsetDx) || 0,
        Number(c.labelOffsetDy) || 0
      );
    }

    /**
     * FILLS country pill lat/lng: if user dragged, use stored geographic anchor. Otherwise one
     * projection from basemap anchor with (basemap + fill) pixel deltas summed.
     */
    _fillCountryTargetLatLng(iso2, h, mc) {
      const la = h && Number(h.labelAnchorLat);
      const lo = h && Number(h.labelAnchorLng);
      if (Number.isFinite(la) && Number.isFinite(lo)) return L.latLng(la, lo);
      if (!mc || !iso2) return null;
      const bm = typeof mc.getBasemapCountryMarkerByIso2 === 'function' ? mc.getBasemapCountryMarkerByIso2(iso2) : null;
      if (!bm || bm._labelAnchorLat == null || bm._labelAnchorLng == null) return null;
      const bdx = Number(bm.labelOffsetDx) || 0;
      const bdy = Number(bm.labelOffsetDy) || 0;
      const fdx = Number(h && h.labelOffsetDx) || 0;
      const fdy = Number(h && h.labelOffsetDy) || 0;
      if (typeof mc._latLngWithPixelOffsetForLabels === 'function') {
        return mc._latLngWithPixelOffsetForLabels(
          bm._labelAnchorLat,
          bm._labelAnchorLng,
          bdx + fdx,
          bdy + fdy
        );
      }
      return this._latLngWithPixelOffset(bm._labelAnchorLat, bm._labelAnchorLng, bdx + fdx, bdy + fdy);
    }

    /** Recompute label marker positions from stored pixel offsets (after pan/zoom). */
    _refreshFillLabelAnchorsFromOffsets() {
      if (!this.map) return;
      const mc = window.mapCore || (window.app && window.app.mapCore);
      if (!mc) return;
      Object.keys(this._fillLabelMarkers || {}).forEach(iso2 => {
        const marker = this._fillLabelMarkers[iso2];
        const h = this._highlighted[iso2];
        if (!marker || !h) return;
        const ll = this._fillCountryTargetLatLng(iso2, h, mc);
        if (!ll) return;
        try {
          const cur = marker.getLatLng();
          if (cur && Math.abs(cur.lat - ll.lat) < 1e-9 && Math.abs(cur.lng - ll.lng) < 1e-9) return;
        } catch (_) {}
        try { marker.setLatLng(ll); } catch (_) {}
      });
      (this._cityHighlights || []).forEach(c => {
        if (!c || !c.labelMarker || c.lat == null || c.lng == null) return;
        const ll = this._fillCityLabelTargetLatLng(c);
        if (!ll) return;
        try { c.labelMarker.setLatLng(ll); } catch (_) {}
      });
    }

    /**
     * Apply saved pixel nudges for country fill labels (call after preset fills are on the map).
     * @param {Array<{iso:string,labelOffsetDx?:number,labelOffsetDy?:number,labelAnchorLat?:number,labelAnchorLng?:number}>} fills
     */
    applyCountryFillLabelOffsetsFromStory(fills) {
      if (!Array.isArray(fills)) return;
      const mc = window.mapCore || (window.app && window.app.mapCore);
      const maxR = this._fillCountryLabelDragMaxR(mc);
      const clamp = (dx, dy) => (mc && typeof mc.clampLabelPixelDelta === 'function')
        ? mc.clampLabelPixelDelta(dx, dy, maxR)
        : { dx: Number(dx) || 0, dy: Number(dy) || 0 };
      fills.forEach(f => {
        if (!f || f.iso == null) return;
        const iso2 = this._fillIsoToKey(f.iso);
        if (!iso2 || iso2.length !== 2) return;
        const h = this._highlighted[iso2];
        if (!h) return;
        const alat = f.labelAnchorLat != null ? Number(f.labelAnchorLat) : NaN;
        const alng = f.labelAnchorLng != null ? Number(f.labelAnchorLng) : NaN;
        if (Number.isFinite(alat) && Number.isFinite(alng)) {
          h.labelAnchorLat = alat;
          h.labelAnchorLng = alng;
          h.labelOffsetDx = 0;
          h.labelOffsetDy = 0;
          return;
        }
        try {
          delete h.labelAnchorLat;
          delete h.labelAnchorLng;
        } catch (_) {
          h.labelAnchorLat = undefined;
          h.labelAnchorLng = undefined;
        }
        const dx = f.labelOffsetDx != null ? Number(f.labelOffsetDx) || 0 : 0;
        const dy = f.labelOffsetDy != null ? Number(f.labelOffsetDy) || 0 : 0;
        const c = clamp(dx, dy);
        h.labelOffsetDx = c.dx;
        h.labelOffsetDy = c.dy;
      });
      this._syncFilledCountryLabelsLayer();
    }

    /** Enable/disable drag on country + FILLS city name labels (ON AIR off). */
    setFillOverlayLabelsDraggable(enable) {
      const on = !!enable;
      Object.keys(this._fillLabelMarkers || {}).forEach(iso2 => {
        const m = this._fillLabelMarkers[iso2];
        if (!m || !m.dragging) return;
        try { on ? m.dragging.enable() : m.dragging.disable(); } catch (_) {}
      });
      (this._cityHighlights || []).forEach(c => {
        if (!c || !c.labelMarker || !c.labelMarker.dragging) return;
        try { on ? c.labelMarker.dragging.enable() : c.labelMarker.dragging.disable(); } catch (_) {}
      });
    }

    _bindCountryFillLabelDrag(iso2, marker) {
      if (!marker || marker._chFillCountryDragBound) return;
      marker._chFillCountryDragBound = true;
      const self = this;
      marker.on('dragend', function() {
        const mc = window.mapCore || (window.app && window.app.mapCore);
        if (!self.map || !mc) return;
        const h = self._highlighted[iso2];
        if (!h) return;
        const curLL = marker.getLatLng();
        if (!curLL || !Number.isFinite(curLL.lat) || !Number.isFinite(curLL.lng)) return;
        const baseLL = typeof mc.getBasemapCountryLabelLatLng === 'function' ? mc.getBasemapCountryLabelLatLng(iso2) : null;
        if (baseLL && Number.isFinite(baseLL.lat) && Number.isFinite(baseLL.lng)) {
          const basePt = self.map.latLngToLayerPoint(L.latLng(baseLL.lat, baseLL.lng));
          const curPt = self.map.latLngToLayerPoint(curLL);
          let dx = curPt.x - basePt.x;
          let dy = curPt.y - basePt.y;
          const maxR = typeof mc.getCountryLabelDragMaxPixels === 'function' ? mc.getCountryLabelDragMaxPixels() : (typeof mc.getLabelDragMaxPixels === 'function' ? mc.getLabelDragMaxPixels() : 120);
          const c = typeof mc.clampLabelPixelDelta === 'function'
            ? mc.clampLabelPixelDelta(dx, dy, maxR)
            : { dx, dy };
          const snapped = self.map.layerPointToLatLng(L.point(basePt.x + c.dx, basePt.y + c.dy));
          h.labelAnchorLat = snapped.lat;
          h.labelAnchorLng = snapped.lng;
        } else {
          // Basemap pill missing (labels off / not loaded): still lock to geographic drop point.
          h.labelAnchorLat = curLL.lat;
          h.labelAnchorLng = curLL.lng;
        }
        h.labelOffsetDx = 0;
        h.labelOffsetDy = 0;
        try { marker.setLatLng(L.latLng(h.labelAnchorLat, h.labelAnchorLng)); } catch (_) {}
        self._refreshFillLabelAnchorsFromOffsets();
        self.syncFillOverlayLabelsInsideCountryGeometry();
        self._notifyScenePresetDirty();
      });
    }

    _bindCityFillLabelDrag(c, marker) {
      if (!marker || !c || marker._chFillCityDragBound) return;
      marker._chFillCityDragBound = true;
      const self = this;
      marker.on('dragend', function() {
        if (!self.map || c.lat == null || c.lng == null) return;
        const mc = window.mapCore || (window.app && window.app.mapCore);
        const curLL = marker.getLatLng();
        if (!curLL || !Number.isFinite(curLL.lat) || !Number.isFinite(curLL.lng)) return;
        const baseLL = L.latLng(Number(c.lat), Number(c.lng));
        if (!Number.isFinite(baseLL.lat) || !Number.isFinite(baseLL.lng)) return;
        const basePt = self.map.latLngToLayerPoint(baseLL);
        const curPt = self.map.latLngToLayerPoint(curLL);
        let dx = curPt.x - basePt.x;
        let dy = curPt.y - basePt.y;
        const maxR = mc && typeof mc.getLabelDragMaxPixels === 'function' ? mc.getLabelDragMaxPixels() : 120;
        const cl = mc && typeof mc.clampLabelPixelDelta === 'function'
          ? mc.clampLabelPixelDelta(dx, dy, maxR)
          : { dx, dy };
        const snapped = self.map.layerPointToLatLng(L.point(basePt.x + cl.dx, basePt.y + cl.dy));
        c.labelAnchorLat = snapped.lat;
        c.labelAnchorLng = snapped.lng;
        c.labelOffsetDx = 0;
        c.labelOffsetDy = 0;
        try { marker.setLatLng(L.latLng(c.labelAnchorLat, c.labelAnchorLng)); } catch (_) {}
        self._refreshFillLabelAnchorsFromOffsets();
        self.syncFillOverlayLabelsInsideCountryGeometry();
        self._notifyScenePresetDirty();
      });
    }

    /** Same easing as map-core basemap label pills (fill-layer pills are separate DOM). */
    _fadeInFillLabelPill(m) {
      const mc = window.mapCore || (window.app && window.app.mapCore);
      const d = mc && typeof mc._LABEL_FADE_MS === 'number' ? mc._LABEL_FADE_MS : 320;
      const el = m && m._icon;
      if (!el) return;
      el.style.transition = `opacity ${d}ms ease-out`;
      el.style.opacity = '0';
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (m._icon) m._icon.style.opacity = '1';
        });
      });
    }

    _fadeInAllFillLabelPillsOnLayerShow() {
      const run = (m) => {
        if (m && this._fillLabelLayer && this._fillLabelLayer.hasLayer(m)) this._fadeInFillLabelPill(m);
      };
      Object.values(this._fillLabelMarkers || {}).forEach(run);
      (this._cityHighlights || []).forEach((c) => {
        if (c && c.showLabel !== false && c.labelMarker) run(c.labelMarker);
      });
    }

    _updateFillLabelLayerVisibility() {
      if (!this.map || !this._fillLabelLayer) return;
      const minZoom = this._getMinZoomForFillLabels();
      const zoom = this.map.getZoom();
      const wasOn = this.map.hasLayer(this._fillLabelLayer);
      if (zoom < minZoom) {
        if (wasOn) this.map.removeLayer(this._fillLabelLayer);
      } else {
        if (!wasOn) {
          this._fillLabelLayer.addTo(this.map);
          this._fadeInAllFillLabelPillsOnLayerShow();
        }
      }
    }

    /** Update the separate layer of country-name labels for filled countries only. Independent of Labels tab checkbox. */
    _syncFilledCountryLabelsLayer() {
      if (!this.map || !this._fillLabelLayer) return;
      const mc = window.mapCore || (window.app && window.app.mapCore);
      if (!mc || typeof mc.getCountryLabelPosition !== 'function') return;
      const filled = Object.keys(this._highlighted || {});
      const current = Object.keys(this._fillLabelMarkers || {});
      current.forEach(iso2 => {
        const h = this._highlighted[iso2];
        const shouldRemove = !filled.includes(iso2) || (h && h.showLabel === false);
        if (shouldRemove) {
          const m = this._fillLabelMarkers[iso2];
          if (m && this._fillLabelLayer.hasLayer(m)) this._fillLabelLayer.removeLayer(m);
          delete this._fillLabelMarkers[iso2];
        }
      });
      filled.forEach(iso2 => {
        const h = this._highlighted[iso2];
        if (h && h.showLabel === false) return;
        if (h) this._clampFillCountryLabelOffsets(h);
        const pos = mc.getCountryLabelPosition(iso2);
        const ll = this._fillCountryTargetLatLng(iso2, h, mc);
        const baseName = String((h && h.name) || (pos && pos.name) || '').trim();
        if (!ll || !baseName) {
          const gone = this._fillLabelMarkers[iso2];
          if (gone && this._fillLabelLayer && this._fillLabelLayer.hasLayer(gone)) {
            try { this._fillLabelLayer.removeLayer(gone); } catch (_) {}
          }
          if (gone) delete this._fillLabelMarkers[iso2];
          return;
        }
        const localized = this._localizedCountryLabel(baseName, iso2);
        const name = this._isMapArabicActive() ? localized : localized.toUpperCase();
        let marker = this._fillLabelMarkers[iso2];
        const drag = this._isFillLabelLayersDraggable();
        const fillCountryMarkerOpts = {
          icon: L.divIcon({
            html:
              '<div class="touch-country-label-mount touch-fill-country-label" title="Drag to reposition (saved with preset; max ' +
              (window.mapCore && typeof window.mapCore.getLabelDragMaxPixels === 'function' ? window.mapCore.getLabelDragMaxPixels() : 120) +
              'px)"><div class="touch-country-label-pill"><span>' +
              name +
              '</span></div></div>',
            className: 'touch-country-label-icon touch-fill-country-label-icon',
            iconSize: [0, 0],
            iconAnchor: [0, 0]
          }),
          draggable: true,
          interactive: true,
          keyboard: false
        };
        if (this.map.getPane && typeof this.map.getPane === 'function' && this.map.getPane('countryLabels')) {
          fillCountryMarkerOpts.pane = 'countryLabels';
        }
        if (!marker) {
          if (mc && typeof mc.createBasemapMapboxMarkerOrLeaflet === 'function') {
            marker = mc.createBasemapMapboxMarkerOrLeaflet(ll, fillCountryMarkerOpts.icon, {
              draggable: fillCountryMarkerOpts.draggable,
              interactive: fillCountryMarkerOpts.interactive,
              keyboard: fillCountryMarkerOpts.keyboard,
              pane: fillCountryMarkerOpts.pane
            }, 'bottom');
          } else {
            marker = L.marker(ll, fillCountryMarkerOpts);
          }
          marker._fillCountryLabelIso2 = iso2;
          this._bindCountryFillLabelDrag(iso2, marker);
          this._fillLabelMarkers[iso2] = marker;
          this._fillLabelLayer.addLayer(marker);
          if (marker._icon) {
            if (this._deferFillLabelPillFadeIn) marker._icon.style.opacity = '0';
            else this._fadeInFillLabelPill(marker);
          }
          if (!drag && marker.dragging) {
            try { marker.dragging.disable(); } catch (_) {}
          }
        } else {
          marker.setLatLng(ll);
          const span = marker && marker._icon ? marker._icon.querySelector('.touch-country-label-mount .touch-country-label-pill span') : null;
          if (span) span.textContent = name;
          if (marker.dragging) {
            try { drag ? marker.dragging.enable() : marker.dragging.disable(); } catch (_) {}
          }
        }
      });
      this._updateFillLabelLayerVisibility();
      this.syncFillOverlayLabelsInsideCountryGeometry();
    }

    _escapeFillLabelText(s) {
      return String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    _fillCountryLabelPillClassStr() {
      return 'touch-country-label-pill touch-fill-country-label' + (this._fillCountryWithFlag ? ' touch-fill-country-label--flag' : '');
    }

    _fillCountryLabelPillInnerHtml(iso2, nameForDisplay) {
      const nameEsc = this._escapeFillLabelText(nameForDisplay);
      if (this._fillCountryWithFlag) {
        const lo = String(iso2 || '').toLowerCase();
        return '<img class="touch-fill-country-label-flag" src="https://flagcdn.com/w40/' + lo + '.png" alt="" width="24" height="16" loading="lazy" decoding="async"/>' +
          '<span class="touch-fill-country-label-text">' + nameEsc + '</span>';
      }
      return '<span class="touch-fill-country-label-text">' + nameEsc + '</span>';
    }

    /** Map label for a FILLS city highlight (basemap city/capital styling). */
    _createCityLabelMarkerForCity(c) {
      if (!this.map || !c || c.lat == null || c.lng == null) return null;
      const isCapital = !!c.isCapital;
      const rank = (typeof c.rank === 'number' && !Number.isNaN(c.rank)) ? c.rank : 10;
      const sizeClass = rank <= 1 ? 'city-major' : rank <= 2 ? 'city-large' : 'city-medium';
      const localizedCityName = this._localizedCityLabel((c.name || '').trim());
      const labelText = this._escapeFillLabelText(localizedCityName);
      const includeDot = (!!isCapital && c.showDot !== false) || (!isCapital && !!c.showDot);
      const capClass = isCapital ? ' city-capital' : (includeDot ? ' touch-fill-city-dot-layout' : '');
      const maxPx = (window.mapCore && typeof window.mapCore.getLabelDragMaxPixels === 'function')
        ? window.mapCore.getLabelDragMaxPixels()
        : 120;
      const html =
        '<div class="city-label ' + sizeClass + capClass + ' touch-fill-city-highlight-label" title="Drag to reposition (saved with preset; max ' + maxPx + 'px)">' +
          (includeDot ? '<div class="city-capital-dot-wrap"><div class="touch-city-fill-dot-inner"></div></div>' : '') +
          '<span class="city-name">' + labelText + '</span>' +
        '</div>';
      const ll = this._fillCityLabelTargetLatLng(c);
      if (!ll) return null;
      const markerOpts = {
        icon: L.divIcon({
          html,
          className: 'city-label-wrapper touch-fill-city-highlight-wrapper',
          iconSize: [0, 0],
          iconAnchor: [0, 0]
        }),
        draggable: true,
        interactive: true,
        keyboard: false
      };
      if (this.map.getPane && typeof this.map.getPane === 'function' && this.map.getPane('cityLabels')) {
        markerOpts.pane = 'cityLabels';
      }
      const mc = window.mapCore || (window.app && window.app.mapCore);
      const marker = (mc && typeof mc.createBasemapMapboxMarkerOrLeaflet === 'function')
        ? mc.createBasemapMapboxMarkerOrLeaflet(ll, markerOpts.icon, {
          draggable: markerOpts.draggable,
          interactive: markerOpts.interactive,
          keyboard: markerOpts.keyboard,
          pane: markerOpts.pane
        }, 'center')
        : L.marker(ll, markerOpts);
      this._bindCityFillLabelDrag(c, marker);
      if (!this._isFillLabelLayersDraggable() && marker.dragging) {
        try { marker.dragging.disable(); } catch (_) {}
      }
      this._applyCityFillLabelVisuals(c);
      return marker;
    }

    /** Obsolete - styling comes from Global CSS system - removed function */

    /** FILLS city: show/hide is now handled by embedded red dots in labels */
    _syncCityHighlightDotVisibility(c) {
      // Obsolete - red dots are now embedded in labels, no separate markers
      return;
    }

    /** Obsolete - using embedded red dots like Global system */
    _createCityFillDotMarker(lat, lng) {
      // This function is obsolete - we now use embedded red dots
      return null;
    }

    _applyCityHighlightCircleStyle(c) {
      // Obsolete - styling comes from Global CSS system
      return;
    }

    /** Stable key for matching saved story city rows to live highlights (lat/lng + name). */
    cityFillKey(c) {
      const lat = Number(c && c.lat);
      const lng = Number(c && c.lng);
      const name = String((c && c.name) || '').trim().toLowerCase();
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || !name) return '';
      return lat.toFixed(5) + ',' + lng.toFixed(5) + '|' + name;
    }

    /**
     * Sync FILLS city highlights from a saved story array (apply preset / load).
     * Removes cities not in the list; updates or adds the rest.
     */
    reconcileCityFillsFromStory(saved) {
      const targets = Array.isArray(saved) ? saved : [];
      const targetKeys = new Set();
      targets.forEach((f) => {
        const k = this.cityFillKey(f);
        if (k) targetKeys.add(k);
      });

      (this._cityHighlights || []).slice().forEach((c) => {
        if (!targetKeys.has(this.cityFillKey(c))) {
          this.removeCityHighlight(c.id);
        }
      });

      targets.forEach((f) => {
        const k = this.cityFillKey(f);
        if (!k) return;
        const cur = (this._cityHighlights || []).find((c) => this.cityFillKey(c) === k);
        if (!cur) {
          const op = typeof f.opacity === 'number' ? f.opacity : undefined;
          const aLat = f.labelAnchorLat != null ? Number(f.labelAnchorLat) : NaN;
          const aLng = f.labelAnchorLng != null ? Number(f.labelAnchorLng) : NaN;
          const hasGeo = Number.isFinite(aLat) && Number.isFinite(aLng);
          this.addCityHighlight(f.name, f.lat, f.lng, f.color, op, {
            id: f.id,
            isCapital: !!f.isCapital,
            rank: typeof f.rank === 'number' && !Number.isNaN(f.rank) ? f.rank : 10,
            showLabel: f.showLabel !== false,
            showDot: !!f.isCapital ? (f.showDot !== false) : !!f.showDot,
            labelOffsetDx: hasGeo ? 0 : (f.labelOffsetDx != null ? Number(f.labelOffsetDx) || 0 : 0),
            labelOffsetDy: hasGeo ? 0 : (f.labelOffsetDy != null ? Number(f.labelOffsetDy) || 0 : 0),
            labelAnchorLat: hasGeo ? aLat : undefined,
            labelAnchorLng: hasGeo ? aLng : undefined
          });
          return;
        }

        const color = f.color || cur.color || this._activeColor;
        const opacity = typeof f.opacity === 'number' ? f.opacity : (typeof cur.opacity === 'number' ? cur.opacity : 0.6);
        const showLabel = f.showLabel !== false;
        const showDot = !!f.isCapital ? (f.showDot !== false) : !!f.showDot;
        const isCapital = !!f.isCapital;
        const rank = typeof f.rank === 'number' && !Number.isNaN(f.rank) ? f.rank : (typeof cur.rank === 'number' ? cur.rank : 10);
        const prevIncludeDot = (!!cur.isCapital && cur.showDot !== false) || (!cur.isCapital && !!cur.showDot);
        const nextIncludeDot = (!!isCapital && showDot) || (!isCapital && !!showDot);
        const needLabelRebuild =
          cur.isCapital !== isCapital ||
          cur.rank !== rank ||
          String(cur.name || '') !== String(f.name || '') ||
          prevIncludeDot !== nextIncludeDot;

        if (f.id && String(f.id).trim()) cur.id = String(f.id).trim();
        cur.name = f.name;
        cur.color = color;
        cur.opacity = opacity;
        cur.showLabel = showLabel;
        cur.showDot = showDot;
        cur.isCapital = isCapital;
        cur.rank = rank;
        const aLat = f.labelAnchorLat != null ? Number(f.labelAnchorLat) : NaN;
        const aLng = f.labelAnchorLng != null ? Number(f.labelAnchorLng) : NaN;
        if (Number.isFinite(aLat) && Number.isFinite(aLng)) {
          cur.labelAnchorLat = aLat;
          cur.labelAnchorLng = aLng;
          cur.labelOffsetDx = 0;
          cur.labelOffsetDy = 0;
        } else {
          try {
            delete cur.labelAnchorLat;
            delete cur.labelAnchorLng;
          } catch (_) {
            cur.labelAnchorLat = undefined;
            cur.labelAnchorLng = undefined;
          }
          if (f.labelOffsetDx !== undefined && f.labelOffsetDx !== null) {
            cur.labelOffsetDx = Number(f.labelOffsetDx) || 0;
          }
          if (f.labelOffsetDy !== undefined && f.labelOffsetDy !== null) {
            cur.labelOffsetDy = Number(f.labelOffsetDy) || 0;
          }
        }
        this._clampFillCityLabelOffsets(cur);

        if (needLabelRebuild && cur.labelMarker && this._fillLabelLayer) {
          try {
            this._fillLabelLayer.removeLayer(cur.labelMarker);
          } catch (_) {}
          cur.labelMarker = null;
        }
        if (showLabel) {
          if (!cur.labelMarker) cur.labelMarker = this._createCityLabelMarkerForCity(cur);
          if (cur.labelMarker && this._fillLabelLayer && !this._fillLabelLayer.hasLayer(cur.labelMarker)) {
            this._fillLabelLayer.addLayer(cur.labelMarker);
            if (cur.labelMarker._icon) {
              if (this._deferFillLabelPillFadeIn) cur.labelMarker._icon.style.opacity = '0';
              else this._fadeInFillLabelPill(cur.labelMarker);
            }
          }
          if (cur.labelMarker && cur.lat != null && cur.lng != null) {
            const cll = this._fillCityLabelTargetLatLng(cur);
            if (cll) try { cur.labelMarker.setLatLng(cll); } catch (_) {}
            if (cur.labelMarker.dragging) {
              try {
                this._isFillLabelLayersDraggable()
                  ? cur.labelMarker.dragging.enable()
                  : cur.labelMarker.dragging.disable();
              } catch (_) {}
            }
          }
        } else if (cur.labelMarker && this._fillLabelLayer && this._fillLabelLayer.hasLayer(cur.labelMarker)) {
          try {
            this._fillLabelLayer.removeLayer(cur.labelMarker);
          } catch (_) {}
        }
        if (cur.labelMarker) this._applyCityFillLabelVisuals(cur);
        this._updateFillLabelLayerVisibility();
      });

      this._refreshList();
      this.syncFillOverlayLabelsInsideCountryGeometry();
    }

    addCityHighlight(name, lat, lng, color, opacity, opts) {
      if (!this.map || !this._cityHighlightLayer) return;
      const o = opts && typeof opts === 'object' ? opts : {};
      const isCapital = !!o.isCapital;
      const rank = (typeof o.rank === 'number' && !Number.isNaN(o.rank)) ? o.rank : 10;
      const showLabel = o.showLabel !== false;
      const showDot = isCapital ? (o.showDot !== false) : !!o.showDot;

      const id = (o.id && String(o.id).trim())
        ? String(o.id).trim()
        : ('city_' + (name || '').replace(/\s/g, '_') + '_' + Date.now());
      const op = typeof opacity === 'number' ? Math.max(0, Math.min(1, opacity)) : 0.6;
      const fill = color || this._activeColor;
      
      // No separate red dot marker - using embedded red dots like Global system

      const entry = {
        id,
        name,
        lat,
        lng,
        color: fill,
        opacity: op,
        dotMarker: null, // Removed - using embedded red dots
        labelMarker: null,
        isCapital,
        rank,
        showLabel,
        showCountryBorders: false,
        showDot,
        labelOffsetDx: o.labelOffsetDx != null ? Number(o.labelOffsetDx) || 0 : 0,
        labelOffsetDy: o.labelOffsetDy != null ? Number(o.labelOffsetDy) || 0 : 0
      };
      const oLa = o.labelAnchorLat != null ? Number(o.labelAnchorLat) : NaN;
      const oLo = o.labelAnchorLng != null ? Number(o.labelAnchorLng) : NaN;
      if (Number.isFinite(oLa) && Number.isFinite(oLo)) {
        entry.labelAnchorLat = oLa;
        entry.labelAnchorLng = oLo;
        entry.labelOffsetDx = 0;
        entry.labelOffsetDy = 0;
      }
      this._clampFillCityLabelOffsets(entry);

      if (this._fillLabelLayer && showLabel) {
        entry.labelMarker = this._createCityLabelMarkerForCity(entry);
        if (entry.labelMarker) {
          this._fillLabelLayer.addLayer(entry.labelMarker);
          if (entry.labelMarker._icon) {
            if (this._deferFillLabelPillFadeIn) entry.labelMarker._icon.style.opacity = '0';
            else this._fadeInFillLabelPill(entry.labelMarker);
          }
          this._updateFillLabelLayerVisibility();
        }
      }

      this._cityHighlights.push(entry);
      this._applyCityFillLabelVisuals(entry);
      this._refreshList();
    }

    removeCityHighlight(id) {
      const idx = this._cityHighlights.findIndex(c => c.id === id);
      if (idx === -1) return;
      const c = this._cityHighlights[idx];
      // Only need to remove label marker - red dots are now embedded
      if (c.labelMarker && this._fillLabelLayer) this._fillLabelLayer.removeLayer(c.labelMarker);
      this._cityHighlights.splice(idx, 1);
      this._refreshList(); 
    }

    /**
     * Fade FILLS city dot + city label, then remove (preset transitions).
     * Keeps city highlights in sync with country fill fade-out timing.
     */
    animateCityHighlightFadeOut(id, durationMs) {
      const duration = Math.max(50, Math.min(1200, durationMs || 300));
      const idx = this._cityHighlights.findIndex(c => c.id === id);
      if (idx === -1) return Promise.resolve();
      const entry = this._cityHighlights[idx];
      const runToken = this._fillAnimRunToken;
      
      // Only fade the label marker - red dots are embedded in labels  
      const labelEl = entry.labelMarker && entry.labelMarker._icon;
      let startLabelOp = 1;
      if (labelEl && labelEl.style) {
        const p = parseFloat(labelEl.style.opacity);
        startLabelOp = Number.isNaN(p) ? 1 : Math.max(0, Math.min(1, p));
      }
      const start = performance.now();
      const self = this;
      return new Promise((resolve) => {
        const tick = (now) => {
          if (this._fillAnimRunToken !== runToken) {
            resolve();
            return;
          }
          const cur = self._cityHighlights.find(c => c.id === id);
          if (!cur) {
            resolve();
            return;
          }
          const t = Math.min(1, (now - start) / duration);
          const eased = t * t * (3 - 2 * t);
          const labelT = startLabelOp * (1 - eased);
          // Only fade label marker - red dots are now embedded in labels
          const le = cur.labelMarker && cur.labelMarker._icon;
          if (le && le.style) {
            le.style.opacity = String(labelT);
          }
          if (t < 1) {
            requestAnimationFrame(tick);
          } else {
            if (this._fillAnimRunToken !== runToken) {
              resolve();
              return;
            }
            self.removeCityHighlight(id);
            resolve();
          }
        };
        requestAnimationFrame(tick);
      });
    }

    fadeOutAllHighlights() {
      Object.keys(this._highlighted).forEach(iso2 => this._removeHighlight(iso2));
      this._refreshList();
      return Promise.resolve();
    }

    _recolorHighlight(iso2, newColor) {
      const h = this._highlighted[iso2];
      if (!h) return;
      this._addHighlight(iso2, h.name, null, newColor, h.opacity, h.showLabel !== false, !!h.showCountryBorders);
    }

    _clearCountrySelectionBounds() {
      if (this._selectionBoundsRect && this.map) {
        try { this.map.removeLayer(this._selectionBoundsRect); } catch (_) {}
      }
      this._selectionBoundsRect = null;
    }

    /** Remove selection bbox and its target ISO (map dismiss). */
    _clearCountrySelectionFocus() {
      this._selectionBoxIso = null;
      this._clearCountrySelectionBounds();
      this._syncFillTableRowFocus();
    }

    /** Highlight the FILLS table row that matches _selectionBoxIso (map / search selection). */
    _syncFillTableRowFocus() {
      if (!this._panel) return;
      const u = this._selectionBoxIso ? String(this._selectionBoxIso).toUpperCase() : '';
      this._panel.querySelectorAll('.ch-fill-table-row').forEach((row) => {
        const ri = (row.dataset && row.dataset.fillIso) ? String(row.dataset.fillIso).toUpperCase() : '';
        row.classList.toggle('ch-fill-table-row--focused', !!(u && ri === u));
      });
    }

    _extendBoundsFromGeometry(bounds, geom) {
      if (!geom || !geom.coordinates || !bounds) return;
      const add = (lng, lat) => {
        if (typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)) {
          bounds.extend(L.latLng(lat, lng));
        }
      };
      if (geom.type === 'Point') {
        add(geom.coordinates[0], geom.coordinates[1]);
      } else if (geom.type === 'MultiPoint' || geom.type === 'LineString') {
        geom.coordinates.forEach((c) => add(c[0], c[1]));
      } else if (geom.type === 'MultiLineString') {
        geom.coordinates.forEach((line) => line.forEach((c) => add(c[0], c[1])));
      } else if (geom.type === 'Polygon') {
        geom.coordinates.forEach((ring) => ring.forEach((c) => add(c[0], c[1])));
      } else if (geom.type === 'MultiPolygon') {
        geom.coordinates.forEach((poly) => poly.forEach((ring) => ring.forEach((c) => add(c[0], c[1]))));
      }
    }

    _boundsFromGeojsonFeatures(features) {
      if (!features || !features.length || !window.L) return null;
      const bounds = L.latLngBounds();
      features.forEach((f) => {
        if (f && f.geometry) this._extendBoundsFromGeometry(bounds, f.geometry);
      });
      return bounds.isValid() ? bounds : null;
    }

    /** Features for one country from the boundaries tileset (ISO2 and ISO3 codes). */
    _queryFeaturesForCountryFill(glMap, iso2) {
      if (!glMap || !iso2) return [];
      const u = String(iso2 || '').toUpperCase();
      if (u.length !== 2) return [];
      try {
        if (!glMap.getSource(this._vectorFillSourceId)) return [];
        const iso3 = ISO2_TO_ISO3[u];
        const parts = [['==', ['upcase', ['coalesce', ['get', 'iso_3166_1'], '']], u]];
        if (iso3 && String(iso3).length === 3) {
          parts.push(['==', ['upcase', ['coalesce', ['get', 'iso_3166_1_alpha_3'], '']], String(iso3).toUpperCase()]);
        }
        const filter = parts.length === 1 ? parts[0] : ['any', ...parts];
        return glMap.querySourceFeatures(this._vectorFillSourceId, {
          sourceLayer: 'country_boundaries',
          filter: filter
        }) || [];
      } catch (_) {
        return [];
      }
    }

    _tryCountryBoundsFromMapboxSource(glMap, iso2) {
      if (!glMap || !iso2) return null;
      const u = String(iso2).toUpperCase();
      if (u.length !== 2) return null;
      const feats = this._queryFeaturesForCountryFill(glMap, u);
      return this._boundsFromGeojsonFeatures(feats);
    }

    _getCountryHighlightMapboxToken() {
      try {
        return String(window.TOUCH_CONFIG?.countryHighlights?.mapboxToken || '').trim();
      } catch (_) {
        return '';
      }
    }

    /**
     * querySourceFeatures only returns geometry in loaded tiles — bbox can be too tight for large countries.
     * Geocoding returns a full-country bbox. Union with visible vector bounds so local tile extent is not lost.
     */
    _mergeSelectionBoundsWithVisibleVector(glMap, iso2U, bounds) {
      if (!glMap || !iso2U) return bounds && bounds.isValid && bounds.isValid() ? bounds : null;
      const v = this._tryCountryBoundsFromMapboxSource(glMap, iso2U);
      if (!bounds || !bounds.isValid || !bounds.isValid()) {
        return v && v.isValid && v.isValid() ? v : null;
      }
      if (v && v.isValid && v.isValid()) {
        bounds.extend(v.getSouthWest());
        bounds.extend(v.getNorthEast());
      }
      return bounds;
    }

    _fetchCountryBoundsFromMapboxGeocoding(iso2U, token) {
      if (!iso2U || !token || !window.L) return Promise.resolve(null);
      if (!this._countryGeocodeBoundsCache) this._countryGeocodeBoundsCache = new Map();
      const hit = this._countryGeocodeBoundsCache.get(iso2U);
      if (hit && hit.isValid && hit.isValid()) {
        return Promise.resolve(L.latLngBounds(hit.getSouthWest(), hit.getNorthEast()));
      }
      const name = FULL_ISO2_TO_NAME[iso2U] || iso2U;
      const url = 'https://api.mapbox.com/geocoding/v5/mapbox.places/' +
        encodeURIComponent(name) + '.json?types=country&limit=1&access_token=' + encodeURIComponent(token);
      return fetch(url)
        .then((r) => {
          if (!r.ok) throw new Error('geocode');
          return r.json();
        })
        .then((j) => {
          const f = j && j.features && j.features[0];
          const bbox = f && f.bbox;
          if (!bbox || bbox.length !== 4) return null;
          const b = L.latLngBounds(L.latLng(bbox[1], bbox[0]), L.latLng(bbox[3], bbox[2]));
          if (b.isValid()) this._countryGeocodeBoundsCache.set(iso2U, L.latLngBounds(b.getSouthWest(), b.getNorthEast()));
          return b;
        })
        .catch(() => null);
    }

    _fallbackSelectionBoundsFromVector(glMap, iso2U) {
      const self = this;
      const applyIfCurrent = (b) => {
        if (String(self._selectionBoxIso || '').toUpperCase() !== iso2U) return;
        if (!b || !b.isValid()) return;
        self._setSelectionRectangle(b);
        self._syncFillTableRowFocus();
      };

      const raw = glMap ? this._tryCountryBoundsFromMapboxSource(glMap, iso2U) : null;
      const b = this._mergeSelectionBoundsWithVisibleVector(glMap, iso2U, raw);
      if (b && b.isValid()) {
        applyIfCurrent(b);
        return;
      }
      if (glMap && typeof glMap.once === 'function') {
        glMap.once('idle', () => {
          if (String(self._selectionBoxIso || '').toUpperCase() !== iso2U) return;
          if (self._selectionBoundsRect) return;
          const b2 = self._tryCountryBoundsFromMapboxSource(glMap, iso2U);
          const merged = self._mergeSelectionBoundsWithVisibleVector(glMap, iso2U, b2);
          if (merged && merged.isValid()) applyIfCurrent(merged);
        });
      }
      const retryBounds = (delayMs) => {
        setTimeout(() => {
          if (String(self._selectionBoxIso || '').toUpperCase() !== iso2U) return;
          if (self._selectionBoundsRect) return;
          const gl = self._getActiveMapboxMap();
          if (!gl) return;
          const bb = self._tryCountryBoundsFromMapboxSource(gl, iso2U);
          const merged = self._mergeSelectionBoundsWithVisibleVector(gl, iso2U, bb);
          if (merged && merged.isValid()) applyIfCurrent(merged);
        }, delayMs);
      };
      retryBounds(150);
      retryBounds(600);
    }

    /** Yellow dashed bbox is a Scene panel edit-mode (OFFLINE) affordance — hide while ON AIR. */
    _isOnAirBroadcastMode() {
      return typeof document !== 'undefined' && document.body && document.body.classList.contains('mode-onair');
    }

    _setSelectionRectangle(bounds) {
      if (this._isOnAirBroadcastMode()) return;
      if (!this.map || !bounds || !bounds.isValid || !bounds.isValid()) return;
      this._clearCountrySelectionBounds();
      const pane = this._selectionPaneName;
      const opts = {
        pane: (pane && this.map.getPane(pane)) ? pane : undefined,
        color: '#FFEB3B',
        weight: 3,
        opacity: 1,
        fill: false,
        dashArray: '10 6',
        interactive: false
      };
      this._selectionBoundsRect = L.rectangle(bounds, opts).addTo(this.map);
    }

    /**
     * Draw a world-axis-aligned bbox around the country (edit open or search selection).
     * Uses _selectionBoxIso so async loads still apply when the edit panel is closed.
     */
    _updateCountrySelectionBounds(iso2) {
      if (this._isOnAirBroadcastMode()) {
        this._clearCountrySelectionBounds();
        return;
      }
      const u = String(iso2 || '').toUpperCase();
      if (u.length !== 2) return;
      this._selectionBoxIso = u;
      this._clearCountrySelectionBounds();
      const glMap = this._getActiveMapboxMap();
      const self = this;
      const token = this._getCountryHighlightMapboxToken();
      if (token) {
        this._fetchCountryBoundsFromMapboxGeocoding(u, token).then((bb) => {
          if (String(self._selectionBoxIso || '').toUpperCase() !== u) return;
          if (bb && bb.isValid()) {
            const merged = self._mergeSelectionBoundsWithVisibleVector(
              glMap,
              u,
              L.latLngBounds(bb.getSouthWest(), bb.getNorthEast())
            );
            if (merged && merged.isValid()) {
              self._setSelectionRectangle(merged);
              self._syncFillTableRowFocus();
            }
            return;
          }
          self._fallbackSelectionBoundsFromVector(glMap, u);
        }).catch(() => {
          self._fallbackSelectionBoundsFromVector(glMap, u);
        });
        return;
      }
      this._fallbackSelectionBoundsFromVector(glMap, u);
    }

    _getActiveMapboxMap() {
      const mc = window.mapCore || (window.app && window.app.mapCore);
      if (!mc || !mc._glLayer || typeof mc._glLayer.getMapboxMap !== 'function') return null;
      try { return mc._glLayer.getMapboxMap(); } catch (_) { return null; }
    }

    /**
     * Layer id to insert our fill (and border overlays) before, so draws in correct order.
     * We insert before the first admin boundary layer when present so borders draw on top of fills;
     * otherwise before the first symbol layer.
     */
    _getVectorFillBeforeLayerId(glMap) {
      try {
        const mc = window.mapCore || (window.app && window.app.mapCore);
        if (mc && typeof mc._getFirstAdminBoundaryLayerId === 'function') {
          const adminFirst = mc._getFirstAdminBoundaryLayerId(glMap);
          if (adminFirst) return adminFirst;
        }
        const style = glMap.getStyle && glMap.getStyle();
        const layers = (style && Array.isArray(style.layers)) ? style.layers : [];
        const sym = layers.find(l => l && l.type === 'symbol');
        return sym && sym.id ? sym.id : undefined;
      } catch (_) {
        return undefined;
      }
    }

    /**
     * Add Mapbox Boundaries admin-lines source and layers (admin0, admin1) so Land Borders work
     * with any style. Requires Mapbox Boundaries access. On failure, sets _boundariesAdmLinesAvailable = false.
     */
    _ensureBoundariesAdmLinesLayers(glMap) {
      if (!glMap || this._boundariesAdmLinesAvailable === false) return false;
      const useTileset = !!(window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.landBordersUseBoundariesTileset);
      if (!useTileset) return false;
      try {
        const srcId = this._boundariesAdmLinesSourceId;
        if (!glMap.getSource(srcId)) {
          glMap.addSource(srcId, {
            type: 'vector',
            url: 'mapbox://mapbox.boundaries-admLines-v4',
            promoteId: 'mapbox_id'
          });
        }
        const beforeId = this._getVectorFillBeforeLayerId(glMap);
        const color = this.getBorderCoastlineColor();
        const width = this.getLandBorderThickness();
        if (!glMap.getLayer(this._boundariesAdmin0LayerId)) {
          glMap.addLayer({
            id: this._boundariesAdmin0LayerId,
            type: 'line',
            source: srcId,
            'source-layer': 'boundaries_admin_lines',
            minzoom: 0,
            filter: ['all', ['==', ['get', 'level'], 0], COUNTRY_BOUNDARIES_WORLDVIEW_MATCH_ANY],
            paint: { 'line-color': color, 'line-width': width, 'line-opacity': 0.85 },
            layout: { visibility: 'none' }
          }, beforeId);
        }
        if (!glMap.getLayer(this._boundariesAdmin1LayerId)) {
          glMap.addLayer({
            id: this._boundariesAdmin1LayerId,
            type: 'line',
            source: srcId,
            'source-layer': 'boundaries_admin_lines',
            minzoom: 0,
            filter: ['all', ['==', ['get', 'level'], 1], COUNTRY_BOUNDARIES_WORLDVIEW_MATCH_ANY],
            paint: { 'line-color': color, 'line-width': width, 'line-opacity': 0.85 },
            layout: { visibility: 'none' }
          }, beforeId);
        }
        this._boundariesAdmLinesAvailable = true;
        return true;
      } catch (e) {
        this._boundariesAdmLinesAvailable = false;
        if (window.console && typeof window.console.warn === 'function') {
          window.console.warn('[TOUCH] Mapbox Boundaries admLines not available:', e && e.message ? e.message : e);
        }
        return false;
      }
    }

    setAdminBoundariesOverlayVisibility(showAdmin0, showAdmin1) {
      const glMap = this._getActiveMapboxMap();
      if (!glMap) return;
      if ((showAdmin0 || showAdmin1) && !glMap.getSource(this._boundariesAdmLinesSourceId)) {
        this._ensureBoundariesAdmLinesLayers(glMap);
      }
      const vis = (v) => (v ? 'visible' : 'none');
      try {
        if (glMap.getLayer(this._boundariesAdmin0LayerId)) {
          glMap.setLayoutProperty(this._boundariesAdmin0LayerId, 'visibility', vis(showAdmin0));
        }
        if (glMap.getLayer(this._boundariesAdmin1LayerId)) {
          glMap.setLayoutProperty(this._boundariesAdmin1LayerId, 'visibility', vis(showAdmin1));
        }
      } catch (_) {}
    }

    setAdminBoundariesOverlayStyle(lineColor, lineWidth) {
      const glMap = this._getActiveMapboxMap();
      if (!glMap) return;
      const w = typeof lineWidth === 'number' && lineWidth > 0 ? lineWidth : 1;
      try {
        [this._boundariesAdmin0LayerId, this._boundariesAdmin1LayerId].forEach(lid => {
          if (glMap.getLayer(lid)) {
            glMap.setPaintProperty(lid, 'line-color', lineColor);
            glMap.setPaintProperty(lid, 'line-width', w);
          }
        });
      } catch (_) {}
    }

    /**
     * Mapbox country_boundaries arcs/polygons tagged for Qatar (QA / QAT on any iso field).
     * Does not mask basemap tiles outside Qatar — use map.qatarOnlyMap.maxBounds to limit the view.
     */
    _ensureQatarOnlyScopeLayers(glMap) {
      if (!glMap) return;
      const q = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.qatarOnlyMap;
      const enabled = !!(q && q.enabled);
      try {
        if (!enabled) {
          if (glMap.getLayer(this._qatarOnlyScopeLayerId)) {
            glMap.setLayoutProperty(this._qatarOnlyScopeLayerId, 'visibility', 'none');
          }
          return;
        }
      } catch (_) {
        return;
      }
      try {
        if (!glMap.getSource(this._vectorFillSourceId)) return;
        const beforeId = this._getVectorFillBeforeLayerId(glMap);
        const QATAR_ISO_MATCH = ['any',
          ['==', ['upcase', ['coalesce', ['get', 'iso_3166_1'], '']], 'QA'],
          ['==', ['upcase', ['coalesce', ['get', 'iso_3166_1_alpha_3'], '']], 'QAT'],
          ['==', ['upcase', ['coalesce', ['get', 'iso_3166_1_left'], '']], 'QA'],
          ['==', ['upcase', ['coalesce', ['get', 'iso_3166_1_right'], '']], 'QA'],
          ['==', ['upcase', ['coalesce', ['get', 'adm0_a3_l'], '']], 'QAT'],
          ['==', ['upcase', ['coalesce', ['get', 'adm0_a3_r'], '']], 'QAT']
        ];
        const filter = ['all',
          COUNTRY_BOUNDARIES_DISPUTED_OK_ANY,
          COUNTRY_BOUNDARIES_WORLDVIEW_MATCH_ANY,
          QATAR_ISO_MATCH
        ];
        const lineColor = this.getBorderCoastlineColor();
        const cfgW = q && typeof q.boundaryLineWidth === 'number' ? q.boundaryLineWidth : null;
        const lineWidth = cfgW != null && cfgW > 0 ? cfgW : Math.max(1, this.getLandBorderThickness());
        if (!glMap.getLayer(this._qatarOnlyScopeLayerId)) {
          glMap.addLayer({
            id: this._qatarOnlyScopeLayerId,
            type: 'line',
            source: this._vectorFillSourceId,
            'source-layer': 'country_boundaries',
            minzoom: 0,
            maxzoom: 17,
            filter,
            paint: {
              'line-color': lineColor,
              'line-width': lineWidth,
              'line-opacity': 0.95
            },
            layout: { visibility: 'visible' }
          }, beforeId);
        } else {
          try { glMap.setFilter(this._qatarOnlyScopeLayerId, filter); } catch (_) {}
          try {
            glMap.setPaintProperty(this._qatarOnlyScopeLayerId, 'line-color', lineColor);
            glMap.setPaintProperty(this._qatarOnlyScopeLayerId, 'line-width', lineWidth);
            glMap.setLayoutProperty(this._qatarOnlyScopeLayerId, 'visibility', 'visible');
          } catch (_) {}
        }
      } catch (e) {
        if (window.console && typeof window.console.warn === 'function') {
          window.console.warn('[TOUCH] Qatar-only boundaries layer:', e && e.message ? e.message : e);
        }
      }
    }

    _ensureVectorCountryFillLayer(glMap) {
      if (!glMap) return false;
      try {
        const srcId = this._vectorFillSourceId;
        const layerId = this._vectorFillLayerId;
        if (!glMap.getSource(srcId)) {
          glMap.addSource(srcId, {
            type: 'vector',
            url: 'mapbox://mapbox.country-boundaries-v1'
          });
        }
        // Worldview: see COUNTRY_BOUNDARIES_WORLDVIEW_MATCH_ANY (comma-separated lists, not exact `in`).
        const borderBaseParts = [
          COUNTRY_BOUNDARIES_DISPUTED_OK_ANY,
          COUNTRY_BOUNDARIES_WORLDVIEW_MATCH_ANY
        ];
        const borderFilter = ['all', ...borderBaseParts];
        const includeCoastInBorder = !!(window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.landBordersCountryOverlayIncludeCoastlines);
        const borderLineFilter = includeCoastInBorder
          ? borderFilter
          : ['all', ...borderBaseParts, ['!', COUNTRY_BOUNDARIES_EXPLICIT_MARITIME_ANY]];
        if (!glMap.getLayer(layerId)) {
          const beforeId = this._getVectorFillBeforeLayerId(glMap);
          glMap.addLayer({
            id: layerId,
            type: 'fill',
            source: srcId,
            'source-layer': 'country_boundaries',
            minzoom: 0,
            filter: borderFilter,
            paint: {
              'fill-color': 'rgba(0,0,0,0)',
              'fill-opacity': this._opacity
            }
          }, beforeId);
        } else {
          try { glMap.setFilter(layerId, borderFilter); } catch (_) {}
        }
        if (!glMap.getLayer(this._vectorBorderLayerId)) {
          const borderColor = this.getBorderCoastlineColor();
          const lineWidth = this.getLandBorderThickness();
          const beforeId = this._getVectorFillBeforeLayerId(glMap);
          // Same source as fill; line filter omits maritime/coast unless landBordersCountryOverlayIncludeCoastlines.
          // maxzoom: 17 avoids "Max vertices per segment is 65535" at high zoom (some boundaries exceed WebGL limit).
          glMap.addLayer({
            id: this._vectorBorderLayerId,
            type: 'line',
            source: srcId,
            'source-layer': 'country_boundaries',
            minzoom: 0,
            maxzoom: 17,
            filter: borderLineFilter,
            paint: {
              'line-color': borderColor,
              'line-width': lineWidth,
              'line-opacity': 0.85
            }
          }, beforeId);
          this._setCountryBorderVisibilityFromCheckbox(glMap);
        } else {
          try { glMap.setFilter(this._vectorBorderLayerId, borderLineFilter); } catch (_) {}
        }
        // Coastline / maritime subset of country_boundaries. Property names vary by tile;
        // empty iso / adm0 fallbacks are needed for many real coast segments (Mapbox often omits class=coastline).
        const coastlineFilter = ['all', ...borderBaseParts, COUNTRY_BOUNDARIES_MARITIME_OR_COAST_ANY];
        if (!glMap.getLayer(this._vectorCoastlineLayerId)) {
          const borderColor = this.getBorderCoastlineColor();
          const lineWidth = this.getLandBorderThickness();
          const beforeId = this._getVectorFillBeforeLayerId(glMap);
          glMap.addLayer({
            id: this._vectorCoastlineLayerId,
            type: 'line',
            source: srcId,
            'source-layer': 'country_boundaries',
            minzoom: 0,
            maxzoom: 17,
            filter: coastlineFilter,
            paint: {
              'line-color': borderColor,
              'line-width': lineWidth,
              'line-opacity': 0.85
            },
            layout: { visibility: 'none' }
          }, beforeId);
        } else {
          try { glMap.setFilter(this._vectorCoastlineLayerId, coastlineFilter); } catch (_) {}
        }
        if (!glMap.getLayer(this._vectorFilledSyncBorderLayerId)) {
          const borderColor = this.getBorderCoastlineColor();
          const lineWidth = this.getLandBorderThickness();
          const beforeId = this._getVectorFillBeforeLayerId(glMap);
          glMap.addLayer({
            id: this._vectorFilledSyncBorderLayerId,
            type: 'line',
            source: srcId,
            'source-layer': 'country_boundaries',
            minzoom: 0,
            maxzoom: 17,
            filter: ['==', ['get', 'iso_3166_1_left'], '__touch_none__'],
            paint: {
              'line-color': borderColor,
              'line-width': lineWidth,
              'line-opacity': 0.85
            },
            layout: { visibility: 'none' }
          }, beforeId);
        }
        try { this._ensureQatarOnlyScopeLayers(glMap); } catch (_) {}
        return true;
      } catch (_) {
        return false;
      }
    }

    /** ISO2 + ISO3 for filters on country_boundaries (polygons use iso_3166_1 / iso_3166_1_alpha_3; some arcs use *_left / *_right). */
    _highlightedIsoCodesForLineFilter() {
      const out = [];
      Object.keys(this._highlighted || {}).forEach((k) => {
        if (!k || k.length !== 2) return;
        const iso2 = String(k).toUpperCase();
        out.push(iso2);
        const iso3 = ISO2_TO_ISO3[iso2];
        if (iso3) out.push(String(iso3).toUpperCase());
      });
      return [...new Set(out)];
    }

    /**
     * True when global borders come from admin0 (style or Boundaries tileset), not the full country overlay —
     * then filled countries need a country_boundaries stroke to match polygon fills.
     */
    _filledSyncBorderShouldShow(glMap) {
      const mc = window.mapCore || (window.app && window.app.mapCore);
      if (!mc) return false;
      const bordersCb = document.getElementById('lcp-show-borders');
      const showBorders = !!(bordersCb && bordersCb.checked && mc._landBordersVisible);
      if (!showBorders || !Object.keys(this._highlighted || {}).length) return false;
      const cfg = typeof mc._getLandBordersLayersConfig === 'function' ? mc._getLandBordersLayersConfig() : ['admin0'];

      if (mc._getLandBordersUseBoundariesTileset && mc._getLandBordersUseBoundariesTileset()) {
        if (cfg.includes('country')) return false;
        return cfg.includes('admin0');
      }

      const admin0Ids = glMap && typeof mc._getMapboxAdminBoundaryLayerIds === 'function' ? mc._getMapboxAdminBoundaryLayerIds(0) : [];
      const canUseStyleAdmin0 = cfg.includes('admin0') && admin0Ids.length > 0;
      const useCountryOverlay =
        (cfg.includes('country') && !canUseStyleAdmin0) ||
        (cfg.includes('admin0') && !canUseStyleAdmin0 && !cfg.includes('country'));
      return !useCountryOverlay;
    }

    /**
     * Outline from country_boundaries for filled ISOs only (same geometry as fills). Call after fills or land-border reconcile.
     */
    syncFilledSyncBorderFromReconcile(glMap) {
      this._syncFilledSyncBorderOverlay(glMap || this._getActiveMapboxMap());
    }

    _syncFilledSyncBorderOverlay(glMap) {
      if (!glMap) return;
      try {
        if (!glMap.getLayer(this._vectorFilledSyncBorderLayerId)) {
          if (!this._ensureVectorCountryFillLayer(glMap)) return;
        }
      } catch (_) {
        return;
      }
      const should = this._filledSyncBorderShouldShow(glMap);
      if (!should) {
        try {
          if (glMap.getLayer(this._vectorFilledSyncBorderLayerId)) {
            glMap.setLayoutProperty(this._vectorFilledSyncBorderLayerId, 'visibility', 'none');
          }
        } catch (_) {}
        return;
      }
      const codes = this._highlightedIsoCodesForLineFilter();
      if (!codes.length) {
        try {
          glMap.setLayoutProperty(this._vectorFilledSyncBorderLayerId, 'visibility', 'none');
        } catch (_) {}
        return;
      }
      const lit = ['literal', codes];
      // Polygon rings (same geometry as fills) expose iso_3166_1 / alpha_3, not left/right.
      const poly2 = ['upcase', ['coalesce', ['get', 'iso_3166_1'], '']];
      const poly3 = ['upcase', ['coalesce', ['get', 'iso_3166_1_alpha_3'], '']];
      const left = ['upcase', ['coalesce', ['get', 'iso_3166_1_left'], '']];
      const right = ['upcase', ['coalesce', ['get', 'iso_3166_1_right'], '']];
      const filter = ['all',
        COUNTRY_BOUNDARIES_DISPUTED_OK_ANY,
        COUNTRY_BOUNDARIES_WORLDVIEW_MATCH_ANY,
        ['any',
          ['in', poly2, lit],
          ['in', poly3, lit],
          ['in', left, lit],
          ['in', right, lit]
        ]
      ];
      try {
        glMap.setFilter(this._vectorFilledSyncBorderLayerId, filter);
        glMap.setPaintProperty(this._vectorFilledSyncBorderLayerId, 'line-color', this.getBorderCoastlineColor());
        glMap.setPaintProperty(this._vectorFilledSyncBorderLayerId, 'line-width', this.getLandBorderThickness());
        glMap.setLayoutProperty(this._vectorFilledSyncBorderLayerId, 'visibility', 'visible');
      } catch (_) {}
    }

    /**
     * When land borders include the full shoreline (landBordersCountryOverlayIncludeCoastlines), the Coast
     * layer would duplicate that stroke — hide coast while borders are on. With land-only border strokes
     * (default), coast and borders can both be visible.
     */
    _applyCoastlineVsBorderDedup(glMap) {
      if (!glMap || !glMap.getLayer(this._vectorCoastlineLayerId)) return;
      const mc = window.mapCore || (window.app && window.app.mapCore);
      const coastCb = document.getElementById('lcp-show-coastlines');
      const wantCoast = !!(coastCb && coastCb.checked && mc && mc._coastlineVisible);
      let borderOverlayVisible = false;
      try {
        if (glMap.getLayer(this._vectorBorderLayerId)) {
          borderOverlayVisible = glMap.getLayoutProperty(this._vectorBorderLayerId, 'visibility') === 'visible';
        }
      } catch (_) {}
      const includeCoastInBorder = !!(window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.landBordersCountryOverlayIncludeCoastlines);
      const showCoast = wantCoast && (includeCoastInBorder ? !borderOverlayVisible : true);
      try {
        glMap.setLayoutProperty(this._vectorCoastlineLayerId, 'visibility', showCoast ? 'visible' : 'none');
      } catch (_) {}
    }

    _setCountryBorderVisibilityFromCheckbox(glMap) {
      const mc = window.mapCore || (window.app && window.app.mapCore);
      const bordersCb = document.getElementById('lcp-show-borders');
      const showBorders = !!(bordersCb && bordersCb.checked && mc && mc._landBordersVisible);
      if (mc && typeof mc._reconcileVectorLandBorderLayers === 'function') {
        mc._reconcileVectorLandBorderLayers(showBorders);
      } else {
        const visible = mc && typeof mc._getLandBordersCountryOverlayVisible === 'function'
          ? mc._getLandBordersCountryOverlayVisible(showBorders)
          : !!(showBorders && mc._getLandBordersLayersConfig && mc._getLandBordersLayersConfig().includes('country'));
        try {
          if (glMap.getLayer(this._vectorBorderLayerId)) {
            glMap.setLayoutProperty(this._vectorBorderLayerId, 'visibility', visible ? 'visible' : 'none');
          }
        } catch (_) {}
      }
      this._applyCoastlineVsBorderDedup(glMap);
    }

    setCountryBorderVisibility(visible) {
      const glMap = this._getActiveMapboxMap();
      if (!glMap) return;
      if (visible && !glMap.getLayer(this._vectorBorderLayerId)) {
        this._ensureVectorCountryFillLayer(glMap);
      }
      try {
        if (glMap.getLayer(this._vectorBorderLayerId)) {
          glMap.setLayoutProperty(this._vectorBorderLayerId, 'visibility', visible ? 'visible' : 'none');
        }
      } catch (_) {}
      this._applyCoastlineVsBorderDedup(glMap);
      this._syncFilledSyncBorderOverlay(glMap);
    }

    setCoastlineVisibility(visible) {
      const glMap = this._getActiveMapboxMap();
      if (!glMap) return;
      if (visible && !glMap.getLayer(this._vectorCoastlineLayerId)) {
        this._ensureVectorCountryFillLayer(glMap);
      }
      try {
        if (glMap.getLayer(this._vectorCoastlineLayerId)) {
          glMap.setLayoutProperty(this._vectorCoastlineLayerId, 'visibility', visible ? 'visible' : 'none');
        }
      } catch (_) {}
      this._applyCoastlineVsBorderDedup(glMap);
    }

    setCoastlineStyle(lineColor, lineWidth) {
      const glMap = this._getActiveMapboxMap();
      if (!glMap) return;
      const w = typeof lineWidth === 'number' && lineWidth > 0 ? lineWidth : 1;
      try {
        if (glMap.getLayer(this._vectorCoastlineLayerId)) {
          glMap.setPaintProperty(this._vectorCoastlineLayerId, 'line-color', lineColor);
          glMap.setPaintProperty(this._vectorCoastlineLayerId, 'line-width', w);
        }
        if (glMap.getLayer(this._qatarOnlyScopeLayerId)) {
          const q = window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.qatarOnlyMap;
          const cfgW = q && typeof q.boundaryLineWidth === 'number' ? q.boundaryLineWidth : null;
          const qw = cfgW != null && cfgW > 0 ? cfgW : w;
          glMap.setPaintProperty(this._qatarOnlyScopeLayerId, 'line-color', lineColor);
          glMap.setPaintProperty(this._qatarOnlyScopeLayerId, 'line-width', qw);
        }
      } catch (_) {}
    }

    _syncVectorCountryFills() {
      const glMap = this._getActiveMapboxMap();
      if (!glMap) return false;
      try {
        if (typeof glMap.isStyleLoaded === 'function' && !glMap.isStyleLoaded()) {
          glMap.once('styledata', () => this._syncVectorCountryFills());
          return true;
        }
      } catch (_) {}
      if (!this._ensureVectorCountryFillLayer(glMap)) return false;

      const now = Date.now();
      const DEBOUNCE_MS = 16;
      const elapsed = now - (this._syncVectorCountryFillsLastRun || 0);
      const runNow = () => {
        this._syncVectorCountryFillsDebounceTimer = null;
        this._syncVectorCountryFillsLastRun = Date.now();
        this._syncVectorCountryFillsNow(glMap);
      };
      if (elapsed >= DEBOUNCE_MS || !this._syncVectorCountryFillsLastRun) {
        runNow();
      } else if (!this._syncVectorCountryFillsDebounceTimer) {
        this._syncVectorCountryFillsDebounceTimer = setTimeout(runNow, DEBOUNCE_MS - elapsed);
      }
      return true;
    }

    cancelPendingVectorFillSync() {
      if (this._syncVectorCountryFillsDebounceTimer) {
        clearTimeout(this._syncVectorCountryFillsDebounceTimer);
        this._syncVectorCountryFillsDebounceTimer = null;
      }
      this._syncVectorCountryFillsLastRun = 0;
    }

    setFillCountryWithFlag(on, opts) {
      const skipSync = opts && opts.skipSync;
      this._fillCountryWithFlag = !!on;
      try {
        localStorage.setItem('touch_fill_country_flag_mode', this._fillCountryWithFlag ? '1' : '0');
      } catch (_) {}
      const el = this._panel && this._panel.querySelector('#ch-fill-flag-mode');
      if (el) el.checked = this._fillCountryWithFlag;
      if (!skipSync) {
        this._syncVectorCountryFills();
        try { this._syncFilledCountryLabelsLayer(); } catch (_) {}
      }
    }

    getFillCountryWithFlag() {
      return !!this._fillCountryWithFlag;
    }

    _scheduleFillFlagOverlaySync() {
      if (!this._fillCountryWithFlag || !this.map) return;
      if (this._fillFlagOverlayDebounceTimer) clearTimeout(this._fillFlagOverlayDebounceTimer);
      const self = this;
      this._fillFlagOverlayDebounceTimer = setTimeout(() => {
        self._fillFlagOverlayDebounceTimer = null;
        if (!self._fillCountryWithFlag) return;
        self._syncFillFlagImageOverlays();
      }, 120);
    }

    _clearFillFlagImageOverlays() {
      const g = this._fillFlagOverlayGroup;
      if (!g) {
        this._fillFlagOverlays = {};
        return;
      }
      try { g.clearLayers(); } catch (_) {}
      this._fillFlagOverlays = {};
    }

    /**
     * One flag per country, clipped to boundary polygons (same geometry source as vector fill).
     */
    _syncFillFlagImageOverlays() {
      if (!this.map || !this._fillCountryWithFlag) {
        this._clearFillFlagImageOverlays();
        return;
      }
      const glMap = this._getActiveMapboxMap();
      const g = this._fillFlagOverlayGroup;
      if (!glMap || !g) {
        this._clearFillFlagImageOverlays();
        return;
      }
      const keys = Object.keys(this._highlighted || {}).filter((k) => k && k.length === 2);
      const want = new Set(keys.map((k) => String(k).toUpperCase()));
      Object.keys(this._fillFlagOverlays || {}).forEach((iso) => {
        const u = String(iso).toUpperCase();
        if (want.has(u)) return;
        const ov = this._fillFlagOverlays[iso];
        if (ov) {
          try { g.removeLayer(ov); } catch (_) {}
        }
        delete this._fillFlagOverlays[iso];
      });
      if (!keys.length) {
        this._clearFillFlagImageOverlays();
        return;
      }
      const self = this;
      keys.forEach((iso2raw) => {
        const iso2 = String(iso2raw).toUpperCase();
        const h = self._highlighted[iso2];
        if (!h) return;
        const feats = self._queryFeaturesForCountryFill(glMap, iso2);
        const geometries = [];
        (feats || []).forEach((f) => {
          const g0 = f && f.geometry;
          if (g0 && (g0.type === 'Polygon' || g0.type === 'MultiPolygon')) geometries.push(g0);
        });
        if (!geometries.length) {
          const rm = self._fillFlagOverlays[iso2];
          if (rm) {
            try { g.removeLayer(rm); } catch (_) {}
            delete self._fillFlagOverlays[iso2];
          }
          return;
        }
        const op = typeof h.opacity === 'number' ? Math.max(0, Math.min(1, h.opacity)) : self._opacity;
        const url = 'https://flagcdn.com/w640/' + iso2.toLowerCase() + '.png';
        let layer = self._fillFlagOverlays[iso2];
        if (!layer || !(layer instanceof TouchFillFlagClippedLayer)) {
          if (layer) {
            try { g.removeLayer(layer); } catch (_) {}
          }
          layer = new TouchFillFlagClippedLayer({
            pane: 'touchFillFlagPane',
            url: url,
            opacity: op,
            geometries: geometries
          });
          g.addLayer(layer);
          self._fillFlagOverlays[iso2] = layer;
        } else {
          layer.setData({ geometries: geometries, url: url, opacity: op });
        }
      });
    }

    _clearVectorFillPatternPaint(glMap, layerId) {
      if (!glMap || !layerId) return;
      try {
        glMap.setPaintProperty(layerId, 'fill-pattern', null);
      } catch (_) {
        try { glMap.setPaintProperty(layerId, 'fill-pattern', undefined); } catch (__) {}
      }
    }

    _finalizeVectorFillPaint(glMap, sourceId) {
      const self = this;
      this._syncVectorCountryFillsLastRun = Date.now();
      this._syncFilledSyncBorderOverlay(glMap);
      const hideAF = !!(window.TOUCH_CONFIG && window.TOUCH_CONFIG.map && window.TOUCH_CONFIG.map.landBordersHideAdmin0WhenFilled);
      if (hideAF) {
        const mc = window.mapCore || (window.app && window.app.mapCore);
        if (mc && mc._isVectorBasemapActive && mc._isVectorBasemapActive()) {
          const bordersCb = document.getElementById('lcp-show-borders');
          const showB = !!(bordersCb && bordersCb.checked && mc._landBordersVisible);
          const useTS = mc._getLandBordersUseBoundariesTileset && mc._getLandBordersUseBoundariesTileset();
          if (useTS && typeof self.setAdminBoundariesOverlayVisibility === 'function') {
            const cfg = typeof mc._getLandBordersLayersConfig === 'function' ? mc._getLandBordersLayersConfig() : [];
            const hasF = Object.keys(self._highlighted || {}).length > 0;
            const showAdm0 = !!(showB && cfg.includes('admin0') && !hasF);
            self.setAdminBoundariesOverlayVisibility(showAdm0, !!(showB && cfg.includes('admin1')));
          } else if (!useTS && typeof mc._reconcileVectorLandBorderLayers === 'function') {
            mc._reconcileVectorLandBorderLayers(showB);
          }
        }
      }
      try {
        glMap.once('sourcedata', (e) => {
          if (e.sourceId === sourceId && e.isSourceLoaded) self._syncVectorCountryFills();
        });
      } catch (_) {}
    }

    _fillColorForVector(colorStr, opacity) {
      let r = 0, g = 0, b = 0;
      const s = String(colorStr || '').trim();
      const hex3 = /^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/.exec(s);
      const hex6 = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})/.exec(s);
      const rgba = /^rgba?\s*\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(s);
      if (hex3) {
        r = parseInt(hex3[1] + hex3[1], 16); g = parseInt(hex3[2] + hex3[2], 16); b = parseInt(hex3[3] + hex3[3], 16);
      } else if (hex6) {
        r = parseInt(hex6[1], 16); g = parseInt(hex6[2], 16); b = parseInt(hex6[3], 16);
      } else if (rgba) {
        r = parseInt(rgba[1], 10); g = parseInt(rgba[2], 10); b = parseInt(rgba[3], 10);
      } else return colorStr;
      const gray = 125;
      r = Math.round((r * gray) / 255); g = Math.round((g * gray) / 255); b = Math.round((b * gray) / 255);
      const a = typeof opacity === 'number' ? Math.max(0, Math.min(1, opacity)) : this._opacity;
      return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
    }

    _syncVectorCountryFillsNow(glMap) {
      if (!glMap) return false;
      const self = this;
      const layerId = this._vectorFillLayerId;
      const sourceId = this._vectorFillSourceId;
      const colorPairs = [];
      const opacityPairs = [];
      Object.entries(this._highlighted).forEach(([key, h]) => {
        if (!h || key.length !== 2) return;
        const iso2 = key.toUpperCase();
        const rawColor = (h.color) || this._activeColor;
        const opacity = typeof h.opacity === 'number' ? h.opacity : this._opacity;
        colorPairs.push(iso2, rawColor);
        opacityPairs.push(iso2, opacity);
        const iso3 = ISO2_TO_ISO3[iso2];
        if (iso3 && String(iso3).length === 3) {
          colorPairs.push(String(iso3).toUpperCase(), rawColor);
          opacityPairs.push(String(iso3).toUpperCase(), opacity);
        }
      });
      requestAnimationFrame(() => {
        try {
          const noHighlights = colorPairs.length === 0 && opacityPairs.length === 0;
          const useFlagFill = !!(self._fillCountryWithFlag && !noHighlights);
          if (noHighlights) {
            try { glMap.setFilter(layerId, ['==', ['get', 'iso_3166_1'], '__touch_none__']); } catch (_) {}
            self._clearVectorFillPatternPaint(glMap, layerId);
            glMap.setPaintProperty(layerId, 'fill-color', 'rgba(0,0,0,0)');
            glMap.setPaintProperty(layerId, 'fill-opacity', 0);
            glMap.setLayoutProperty(layerId, 'visibility', 'none');
          } else if (useFlagFill) {
            /*
             * Flag mode replaces vector tint entirely (same footprint as before, but only canvas flags).
             * Showing both stacked looked like “fill then flag” and doubled perceived opacity.
             */
            try { self._ensureVectorCountryFillLayer(glMap); } catch (_) {}
            try { glMap.setFilter(layerId, ['==', ['get', 'iso_3166_1'], '__touch_none__']); } catch (_) {}
            self._clearVectorFillPatternPaint(glMap, layerId);
            glMap.setPaintProperty(layerId, 'fill-color', 'rgba(0,0,0,0)');
            glMap.setPaintProperty(layerId, 'fill-opacity', 0);
            glMap.setLayoutProperty(layerId, 'visibility', 'none');
          } else {
            const getCode = ['upcase', ['coalesce', ['get', 'iso_3166_1'], ['get', 'iso_3166_1_alpha_3'], '']];
            const colorExpr = ['match', getCode, ...colorPairs, 'rgba(0,0,0,0)'];
            const opacityExpr = ['match', getCode, ...opacityPairs, 0];
            try { self._ensureVectorCountryFillLayer(glMap); } catch (_) {}
            self._clearVectorFillPatternPaint(glMap, layerId);
            glMap.setPaintProperty(layerId, 'fill-color', colorExpr);
            glMap.setPaintProperty(layerId, 'fill-opacity', opacityExpr);
            glMap.setLayoutProperty(layerId, 'visibility', 'visible');
          }
          self._finalizeVectorFillPaint(glMap, sourceId);
          if (self._fillCountryWithFlag) self._syncFillFlagImageOverlays();
          else self._clearFillFlagImageOverlays();
        } catch (_) {}
      });
      return true;
    }

    // ── Panel build ───────────────────────────────────────────────────────────

    _buildPanel() {
      // ── Toggle button ──────────────────────────────────────────────────────
      const btn     = document.createElement('button');
      btn.id        = 'ch-btn';
      btn.className = 'ch-btn';
      btn.title     = 'Map Style & Country Fill';
      btn.innerHTML =
        '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">' +
          '<path d="M2 6h9v9H2zm11 0h9v9h-9zM2 17h9v5H2zm11 0h9v5h-9zM2 2h9v3H2zm11 0h9v3h-9z" opacity="0.85"/>' +
        '</svg>';
      document.body.appendChild(btn);
      this._btn = btn;

      // ── Panel ──────────────────────────────────────────────────────────────
      const panel     = document.createElement('div');
      panel.id        = 'ch-panel';
      panel.className = 'ch-panel';
      panel.innerHTML =
        // Header
        '<div class="ch-header">' +
          '<span class="ch-title">MAP STYLE</span>' +
          '<button id="ch-close" class="ch-close-btn">\u2715</button>' +
        '</div>' +

        // ── Base map: single catalog-driven style (Scene / Home templates) ──
        '<div class="ch-section-label">BASE MAP</div>' +
        '<div class="ch-base-row" id="ch-base-row">' +
          '<button type="button" class="ch-base-btn ch-base-btn--active" data-base="mb_basemap">BASEMAP</button>' +
        '</div>' +
        '<div class="ch-base-label-offline">Provider set in config</div>' +

        // ── Search (countries + cities) ───────────────────────────────────────
        '<div class="ch-section-label">SEARCH</div>' +
        '<div class="ch-search-wrap">' +
          '<input type="text" id="ch-search-input" class="ch-search-input" placeholder="Search countries and cities…" autocomplete="off">' +
          '<div id="ch-search-suggestions" class="ch-search-suggestions"></div>' +
        '</div>' +
        '<button id="ch-clear-all-top" class="ch-clear-btn" style="display:none">Clear All</button>' +
        '<div class="ch-flag-fill-row">' +
          '<label class="ch-flag-fill-lbl"><input type="checkbox" id="ch-fill-flag-mode"/><span id="ch-fill-flag-mode-lbl">Fill with flag</span></label>' +
          '<span id="ch-fill-flag-mode-note" class="ch-flag-fill-note">Replaces color fill: one flag per country, clipped to borders (cover); labels from flagcdn.com (network).</span>' +
        '</div>' +
        '<div class="ch-divider"></div>' +

        // ── Fills: countries + cities (separate tables) ─────────────────────────
        '<div class="ch-fills-split">' +
          '<div class="ch-list-header ch-fills-split__head">' +
            '<span class="ch-section-label" style="margin-bottom:0">COUNTRIES</span>' +
            '<span id="ch-count-countries" class="ch-count">0</span>' +
          '</div>' +
          '<div id="ch-list-countries" class="ch-list ch-list--fills-section"></div>' +
          '<div class="ch-list-header ch-fills-split__head">' +
            '<span class="ch-section-label" style="margin-bottom:0">CITIES</span>' +
            '<span id="ch-count-cities" class="ch-count">0</span>' +
          '</div>' +
          '<div id="ch-list-cities" class="ch-list ch-list--fills-section"></div>' +
        '</div>';

      document.body.appendChild(panel);
      this._panel = panel;

      const mountChIntoSceneTab = () => {
        const app = window.app || window._appInstance;
        if (app && typeof app._moveScenePanelsIntoTabs === 'function') {
          try {
            app._moveScenePanelsIntoTabs();
          } catch (e) {
            console.warn('[country-highlight] mount ch-panel into Scene tab:', e && e.message ? e.message : e);
          }
        }
      };
      mountChIntoSceneTab();
      [0, 80, 400, 2000].forEach((ms) => setTimeout(mountChIntoSceneTab, ms));

      // ── Base map buttons ───────────────────────────────────────────────────
      panel.querySelectorAll('.ch-base-btn').forEach(b => {
        b.addEventListener('click', () => {
          const app = window._appInstance || window.app;
          if (app && typeof app._confirmCrossFamilyBasemapSwitch === 'function') {
            if (!app._confirmCrossFamilyBasemapSwitch('basemap')) return;
          }
          this.switchBasemap('mb_basemap');
        });
      });

      // ── Clear all ──────────────────────────────────────────────────────────
      const onClearAll = () => {
        this.clearAll();
        this._notifyScenePresetDirty();
        panel.querySelectorAll('.ch-preset-btn--active')
          .forEach(b => b.classList.remove('ch-preset-btn--active'));
      };
      panel.querySelectorAll('#ch-clear-all-top').forEach((el) => {
        el.addEventListener('click', onClearAll);
      });

      const flagCb = panel.querySelector('#ch-fill-flag-mode');
      if (flagCb) {
        flagCb.checked = this._fillCountryWithFlag;
        flagCb.addEventListener('change', () => {
          this.setFillCountryWithFlag(flagCb.checked);
          this._notifyScenePresetDirty();
        });
      }

      // Coastlines toggle moved to Map Label Colours panel (lcp-show-coastlines)

      // ── Toggle panel ──────────────────────────────────────────────────────
      btn.addEventListener('click',  () => panel.classList.toggle('ch-panel--open'));
      panel.querySelector('#ch-close').addEventListener('click', () => panel.classList.remove('ch-panel--open'));
    }

    // Populate preset buttons from config.js (called after GeoJSON is ready)
    _populatePresets() {
      const container = this._panel.querySelector('#ch-presets');
      const cfg       = window.TOUCH_CONFIG && window.TOUCH_CONFIG.countryHighlights;
      const presets   = (cfg && cfg.presets) || [];

      if (!presets.length) {
        container.innerHTML = '<span class="ch-no-presets">Add presets in config.js</span>';
        return;
      }

      presets.forEach(preset => {
        const btn = document.createElement('button');
        btn.className       = 'ch-preset-btn';
        btn.dataset.preset  = preset.name;
        btn.title           = preset.name;

        // Mini colour dots showing the groups
        const dots = (preset.groups || []).map(g =>
          '<span class="ch-preset-dot" style="background:' + g.color + '" title="' + (g.label || '') + '"></span>'
        ).join('');

        // Country count
        const total = (preset.groups || []).reduce((n, g) => n + (g.countries || []).length, 0);

        btn.innerHTML =
          '<span class="ch-preset-dots">' + dots + '</span>' +
          '<span class="ch-preset-name">' + preset.name + '</span>' +
          '<span class="ch-preset-count">' + total + '</span>';

        btn.addEventListener('click', () => this.applyPreset(preset));
        container.appendChild(btn);
      });
    }

    // Populate scene buttons from assets/stories/ JSON files (via StoryManager)
    async _populateStories() {
      const sm = window.storyManager;
      if (!sm) return;

      // Register callbacks — must chain App's handler (Scene panel dirty + pm draft list); do not replace it.
      sm._onDraftChangeCb = () => {
        this._renderDraftMarkers();
        const app = window.app;
        if (app && typeof app._pmRenderDraftMarkers === 'function') app._pmRenderDraftMarkers();
        if (app && typeof app._markSceneDirty === 'function' && typeof app._isSceneEditModeActive === 'function' && app._isSceneEditModeActive()) {
          app._markSceneDirty(true);
        }
      };

      // Load fresh data
      let list  = sm.getList();
      if (!list.length) list = await sm.loadList();
      let slots = sm.getSlots();
      if (!slots.length) slots = await sm.loadSlots();

      this._renderSlots(slots, list);
      this._renderLibrary(list, slots);
    }

    // ── Render the 4 Quick Preset slots ───────────────────────────────────────
    _renderSlots(slots, list) {
      const wrap = this._panel.querySelector('#ch-slots');
      if (!wrap) return;
      wrap.innerHTML = '';

      const sm = window.storyManager;
      const listIds = list && list.length ? new Set(list.map(m => m.id)) : new Set();
      slots.forEach(s => {
        const row = document.createElement('div');
        row.className = 'ch-slot-row';

        const isValid = !!(s.storyId && listIds.has(s.storyId));
        // Main load button
        const btn = document.createElement('button');
        btn.className = 'ch-slot-btn' + (isValid ? '' : ' ch-slot-btn--empty');
        btn.title     = isValid ? ('Active: ' + (s.name || s.storyId)) : (s.storyId ? ('Preset removed — click to clear P' + s.slot) : ('P' + s.slot + ' — assign a scene'));
        btn.innerHTML = isValid
          ? '<span class="ch-slot-name">' + (s.name || s.storyId) + '</span>'
          : '<span class="ch-slot-empty">P' + s.slot + '</span>';

        if (s.storyId && sm) {
          btn.addEventListener('click', async () => {
            wrap.querySelectorAll('.ch-slot-btn--active').forEach(b => b.classList.remove('ch-slot-btn--active'));
            btn.classList.add('ch-slot-btn--active');
            if (!isValid) {
              await sm.clearSlot(s.slot);
              await this._populateStories();
              return;
            }
            await sm.applyStory(s.storyId);
            const clearBtn = this._panel.querySelector('#ch-scene-clear');
            if (clearBtn) clearBtn.style.display = 'block';
          });
        }

        // Assign ▾ button
        const assignBtn = document.createElement('button');
        assignBtn.className = 'ch-slot-assign';
        assignBtn.title     = 'Assign scene to this slot';
        assignBtn.innerHTML = '▾'; // ▾
        assignBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          await this._showSlotPicker(s.slot, list, assignBtn);
        });

        row.appendChild(btn);
        row.appendChild(assignBtn);
        wrap.appendChild(row);
      });
    }

    // ── Render the full scene library ─────────────────────────────────────────
    _renderLibrary(list, slots) {
      const container = this._panel.querySelector('#ch-scenes');
      if (!container) return;

      const sm = window.storyManager;
      const i18n = window.TOUCH_I18N;
      const isAr = !!(i18n && typeof i18n.getLang === 'function' && i18n.getLang() === 'ar');
      const tr = (en, ar) => (isAr ? ar : en);

      if (!list.length) {
        container.innerHTML = '<span class="ch-no-presets">None saved — set fills, zoom, add markers, press Save</span>';
        return;
      }

      container.innerHTML = '';
      list.forEach(meta => {
        // Find which slots reference this scene
        const usedIn = (slots || []).filter(s => s.storyId === meta.id).map(s => s.slot);

        const row = document.createElement('div');
        row.className = 'ch-scene-row';

        const countParts = [];
        if (meta.fillCount)     countParts.push(meta.fillCount + ' ' + tr('countries', 'دول'));
        if (meta.cityFillCount) countParts.push(meta.cityFillCount + ' ' + tr('cities', 'مدن'));
        if (meta.markerCount)   countParts.push(meta.markerCount + '◎');
        const countLabel = countParts.join(' · ') || '';

        const slotBadges = usedIn.length
          ? usedIn.map(n => '<span class="ch-scene-slot-badge">P' + n + '</span>').join('')
          : '';

        const loadBtn = document.createElement('button');
        loadBtn.className      = 'ch-scene-btn';
        loadBtn.dataset.storyId = meta.id;
        loadBtn.title          = meta.description || meta.name;
        loadBtn.innerHTML =
          '<span class="ch-scene-name">' + meta.name + '</span>' +
          (slotBadges ? '<span class="ch-scene-badges">' + slotBadges + '</span>' : '') +
          (countLabel ? '<span class="ch-scene-count">' + countLabel + '</span>' : '');

        loadBtn.addEventListener('click', async () => {
          container.querySelectorAll('.ch-scene-btn--active').forEach(b => b.classList.remove('ch-scene-btn--active'));
          loadBtn.classList.add('ch-scene-btn--active');
          const clearBtn = this._panel.querySelector('#ch-scene-clear');
          if (clearBtn) clearBtn.style.display = 'block';
          if (sm) await sm.applyStory(meta.id);
        });

        const delBtn = document.createElement('button');
        delBtn.className = 'ch-scene-del';
        delBtn.title     = tr('Delete scene', 'حذف المشهد');
        delBtn.innerHTML = '✕';
        delBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (!confirm(tr('Delete "', 'حذف "') + meta.name + '"?')) return;
          if (sm) await sm.deleteStory(meta.id);
          this._populateStories();
        });

        row.appendChild(loadBtn);
        row.appendChild(delBtn);
        container.appendChild(row);
      });
    }

    // ── Slot assignment picker (small dropdown) ────────────────────────────────
    async _showSlotPicker(slotN, list, triggerBtn) {
      const i18n = window.TOUCH_I18N;
      const isAr = !!(i18n && typeof i18n.getLang === 'function' && i18n.getLang() === 'ar');
      const tr = (en, ar) => (isAr ? ar : en);
      // Remove any existing
      const ex = document.getElementById('ch-slot-picker');
      if (ex) { ex.remove(); return; }
      if (!list || !list.length) { alert(tr('No scenes in library yet. Save a scene first.', 'لا توجد مشاهد في المكتبة بعد. احفظ مشهدا أولا.')); return; }

      const picker = document.createElement('div');
      picker.id        = 'ch-slot-picker';
      picker.className = 'ch-slot-picker';

      const title = document.createElement('div');
      title.className   = 'ch-slot-picker-title';
      title.textContent = tr('Assign to Slot ', 'تعيين إلى خانة ') + slotN;
      picker.appendChild(title);

      // Option: clear slot
      const clearOpt = document.createElement('div');
      clearOpt.className   = 'ch-slot-picker-item ch-slot-picker-item--clear';
      clearOpt.textContent = tr('— Clear slot —', '— مسح الخانة —');
      clearOpt.addEventListener('click', async () => {
        picker.remove();
        const sm = window.storyManager;
        if (sm) { await sm.clearSlot(slotN); this._populateStories(); }
      });
      picker.appendChild(clearOpt);

      list.forEach((meta) => {
        const item = document.createElement('div');
        item.className   = 'ch-slot-picker-item';
        item.textContent = meta.name;
        item.addEventListener('click', async () => {
          picker.remove();
          const sm2 = window.storyManager;
          if (sm2) { await sm2.assignSlot(slotN, meta.id, meta.name); this._populateStories(); }
        });
        picker.appendChild(item);
      });

      // Position below/near the ▾ button that triggered it
      document.body.appendChild(picker);
      const btnRect = triggerBtn ? triggerBtn.getBoundingClientRect() : null;
      if (btnRect) {
        const pickerW = 200;
        let left = btnRect.right - pickerW;
        if (left < 4) left = 4;
        // Try below button first, flip above if too close to bottom
        let top = btnRect.bottom + 2;
        if (top + 220 > window.innerHeight) top = btnRect.top - 220;
        picker.style.top  = top + 'px';
        picker.style.left = left + 'px';
      }
      // (body.appendChild moved above for correct positioning)
      // Remove the duplicate appendChild below
      setTimeout(() => {
        document.addEventListener('mousedown', function outside(e) {
          if (!picker.contains(e.target)) { picker.remove(); document.removeEventListener('mousedown', outside); }
        });
      }, 100);
    }

        // Render the draft marker list below the "Add Marker" button
    _renderDraftMarkers() {
      const sm = window.storyManager;
      const wrap = this._panel.querySelector('#ch-draft-markers');
      const i18n = window.TOUCH_I18N;
      const isAr = !!(i18n && typeof i18n.getLang === 'function' && i18n.getLang() === 'ar');
      const tr = (en, ar) => (isAr ? ar : en);
      if (!wrap) return;
      const markers = sm ? sm.getDraftMarkers() : [];
      if (!markers.length) { wrap.innerHTML = ''; return; }
      wrap.innerHTML = '';
      markers.forEach(m => {
        const row = document.createElement('div');
        row.className = 'ch-draft-row';
        const dot = document.createElement('span');
        dot.className = 'ch-draft-dot';
        const preset = (window.StoryManager && window.StoryManager.BUILT_IN && window.StoryManager.BUILT_IN[m.type]) || { bg: '#546E7A' };
        dot.style.background = m.color || preset.bg;
        const lbl = document.createElement('span');
        lbl.className   = 'ch-draft-lbl';
        lbl.textContent = m.name || m.type;
        const del = document.createElement('button');
        del.className   = 'ch-draft-del';
        del.textContent = '✕';
        del.title       = tr('Remove marker', 'إزالة العلامة');
        del.addEventListener('click', () => {
          sm.removeDraftMarker(m.id);
          this._renderDraftMarkers();
        });
        row.appendChild(dot);
        row.appendChild(lbl);
        row.appendChild(del);
        wrap.appendChild(row);
      });
    }

    // Save modal (inline in panel)
    _showSaveModal() {
      const i18n = window.TOUCH_I18N;
      const isAr = !!(i18n && typeof i18n.getLang === 'function' && i18n.getLang() === 'ar');
      const tr = (en, ar) => (isAr ? ar : en);
      const existing = document.getElementById('sm-save-modal');
      if (existing) { existing.remove(); return; }

      const modal = document.createElement('div');
      modal.id        = 'sm-save-modal';
      modal.className = 'sm-save-modal';
      modal.innerHTML =
        '<div class="sm-save-title">' + tr('Save Preset', 'حفظ الإعداد') + '</div>' +
        '<input id="sm-save-name" class="sm-save-input" placeholder="' + tr('Preset name…', 'اسم الإعداد...') + '" autocomplete="off">' +
        '<div class="sm-save-btns">' +
          '<button id="sm-save-cancel" class="sm-save-btn sm-save-btn--cancel">' + tr('Cancel', 'إلغاء') + '</button>' +
          '<button id="sm-save-ok"     class="sm-save-btn sm-save-btn--ok">' + tr('Save', 'حفظ') + '</button>' +
        '</div>';

      // Position below the save button
      const saveBtn = this._panel.querySelector('#ch-scene-save');
      if (saveBtn) {
        const rect = saveBtn.getBoundingClientRect();
        modal.style.top  = (rect.bottom + 4) + 'px';
        modal.style.left = rect.left + 'px';
      }
      document.body.appendChild(modal);
      modal.querySelector('#sm-save-name').focus();

      const doSave = async () => {
        const name = (modal.querySelector('#sm-save-name').value || '').trim();
        if (!name) { modal.querySelector('#sm-save-name').focus(); return; }
        modal.remove();
        const sm = window.storyManager;
        if (!sm) return;
        const btn = this._panel.querySelector('#ch-scene-save');
        if (btn) btn.textContent = tr('Saving…', 'جارٍ الحفظ...');
        const story = await sm.captureState(name);
        if (btn) btn.textContent = story ? tr('Saved! ✓', 'تم الحفظ ✓') : tr('Save failed', 'فشل الحفظ');
        setTimeout(() => { if (btn) btn.textContent = tr('Save as Preset…', 'حفظ كإعداد...'); }, 2000);
        if (story) {
          this._populateStories();
          sm.clearDraft();
          this._renderDraftMarkers();
        }
      };

      modal.querySelector('#sm-save-cancel').addEventListener('click', () => modal.remove());
      modal.querySelector('#sm-save-ok').addEventListener('click', doSave);
      modal.querySelector('#sm-save-name').addEventListener('keydown', e => { if (e.key === 'Enter') doSave(); if (e.key === 'Escape') modal.remove(); });

      // Close if clicking outside
      setTimeout(() => {
        document.addEventListener('mousedown', function outside(e) {
          if (!modal.contains(e.target)) { modal.remove(); document.removeEventListener('mousedown', outside); }
        });
      }, 100);
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    /**
     * FILLS opacity ranges are created in _refreshList after app init, so they never receive
     * bindScenePanelRangeFills(); without this, --sp-fill-pct stays at CSS default (50%) and
     * the track looks half-filled even at 0%.
     */
    _syncChFillOpacVisual(input) {
      if (!input) return;
      const app = window._appInstance || window.app;
      if (app && typeof app._refreshScenePanelRangeFill === 'function') {
        app._refreshScenePanelRangeFill(input);
        return;
      }
      const min = input.min !== '' && input.min != null ? Number(input.min) : 0;
      const max = input.max !== '' && input.max != null ? Number(input.max) : 100;
      const val = Number(input.value);
      let pct = 0;
      if (Number.isFinite(min) && Number.isFinite(max) && max > min && Number.isFinite(val)) {
        pct = ((val - min) / (max - min)) * 100;
      }
      pct = Math.max(0, Math.min(100, pct));
      input.style.setProperty('--sp-fill-pct', pct + '%');
      input.style.setProperty('--sp-thumb-rotate', ((pct / 100) * 360 * 2.25) + 'deg');
    }

    _setActiveColor(color, updateInput) {
      this._activeColor = color;
      this._panel.querySelectorAll('.ch-swatch').forEach(s => {
        s.classList.toggle('ch-swatch--active', s.dataset.color === color);
      });
      if (updateInput !== false) {
        this._panel.querySelector('#ch-custom-color').value = color;
      }
      const dot = this._panel.querySelector('#ch-tool-dot');
      if (dot) dot.style.background = color;
    }

    _refreshList() {
      const listCountries = this._panel.querySelector('#ch-list-countries');
      const listCities    = this._panel.querySelector('#ch-list-cities');
      const countCountries = this._panel.querySelector('#ch-count-countries');
      const countCities    = this._panel.querySelector('#ch-count-cities');
      const clearBtns = this._panel.querySelectorAll('#ch-clear-all-top');
      const keys     = Object.keys(this._highlighted);
      const cityList = this._cityHighlights || [];
      const total    = keys.length + cityList.length;

      if (countCountries) countCountries.textContent = String(keys.length);
      if (countCities) countCities.textContent = String(cityList.length);
      clearBtns.forEach((btn) => { btn.style.display = total ? 'block' : 'none'; });
      if (listCountries) listCountries.innerHTML = '';
      if (listCities) listCities.innerHTML = '';

      const mkToggle = (checked, title, onChange, disabled) => {
        const td = document.createElement('div');
        td.className = 'ch-fill-td ch-fill-td--tog';
        const lab = document.createElement('label');
        lab.className = 'ch-fill-toggle';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = !!checked;
        cb.title = title;
        if (disabled) {
          cb.disabled = true;
          lab.classList.add('ch-fill-toggle--disabled');
        }
        cb.addEventListener('click', (ev) => ev.stopPropagation());
        cb.addEventListener('change', onChange);
        lab.appendChild(cb);
        td.appendChild(lab);
        return td;
      };

      if (listCountries && keys.length) {
        const wrap = document.createElement('div');
        wrap.className = 'ch-fill-table-wrap';
        const head = document.createElement('div');
        head.className = 'ch-fill-table-head';
        head.innerHTML =
          '<span class="ch-fill-th ch-fill-th--name">Country</span>' +
          '<span class="ch-fill-th ch-fill-th--color" title="Fill colour"></span>' +
          '<span class="ch-fill-th ch-fill-th--opac">Opacity</span>' +
          '<span class="ch-fill-th ch-fill-th--tog" title="Show country name on map">Label</span>' +
          '<span class="ch-fill-th ch-fill-th--tog" title="Per-country borders (coming soon)">Bdr</span>' +
          '<span class="ch-fill-th ch-fill-th--del"></span>';
        wrap.appendChild(head);
        const body = document.createElement('div');
        body.className = 'ch-fill-table-body';

        keys.forEach((iso) => {
          const h = this._highlighted[iso];
          const row = document.createElement('div');
          row.className = 'ch-fill-table-row';
          row.dataset.fillIso = iso;

          const nameCell = document.createElement('button');
          nameCell.type = 'button';
          nameCell.className = 'ch-fill-td ch-fill-td--name';
          nameCell.textContent = FULL_ISO2_TO_NAME[iso] || h.name;
          nameCell.title = 'Show / hide map bounding box (Scene panel edit mode / OFFLINE only)';
          nameCell.addEventListener('click', () => {
            const u = String(iso).toUpperCase();
            if (this._selectionBoxIso && String(this._selectionBoxIso).toUpperCase() === u) {
              this._clearCountrySelectionFocus();
            } else {
              this._updateCountrySelectionBounds(iso);
            }
          });

          const colorWrap = document.createElement('div');
          colorWrap.className = 'ch-fill-td ch-fill-td--color';
          const colorIn = document.createElement('input');
          colorIn.type = 'color';
          colorIn.className = 'ch-fill-color';
          colorIn.value = (h.color && /^#[0-9a-fA-F]{6}$/.test(h.color)) ? h.color : '#e53935';
          colorIn.title = 'Fill colour';
          colorIn.addEventListener('click', (ev) => ev.stopPropagation());
          colorIn.addEventListener('input', () => {
            h.color = colorIn.value;
            this._syncVectorCountryFills();
            this._syncFilledCountryLabelsLayer();
            this._notifyScenePresetDirty();
          });
          colorWrap.appendChild(colorIn);

          const opWrap = document.createElement('div');
          opWrap.className = 'ch-fill-td ch-fill-td--opac';
          const opFrac0 = typeof h.opacity === 'number' ? h.opacity : this._opacity;
          let opPct = Math.round(Number(opFrac0) * 100);
          if (!Number.isFinite(opPct)) opPct = Math.round(this._opacity * 100);
          opPct = Math.max(0, Math.min(100, opPct));
          const opRange = document.createElement('input');
          opRange.type = 'range';
          opRange.className = 'ch-fill-opac';
          opRange.min = '0';
          opRange.max = '100';
          opRange.step = '1';
          opRange.value = String(opPct);
          const opVal = document.createElement('span');
          opVal.className = 'ch-fill-opac-val';
          opVal.textContent = opPct + '%';
          opRange.addEventListener('click', (ev) => ev.stopPropagation());
          const syncCountryOpac = () => {
            const raw = parseInt(opRange.value, 10);
            const v = Math.max(0, Math.min(100, Number.isFinite(raw) ? raw : Math.round(this._opacity * 100)));
            opRange.value = String(v);
            opVal.textContent = v + '%';
            h.opacity = v / 100;
            this._syncVectorCountryFills();
            this._syncChFillOpacVisual(opRange);
            this._notifyScenePresetDirty();
          };
          opRange.addEventListener('input', syncCountryOpac);
          opRange.addEventListener('change', syncCountryOpac);
          opWrap.appendChild(opRange);
          opWrap.appendChild(opVal);

          row.appendChild(nameCell);
          row.appendChild(colorWrap);
          row.appendChild(opWrap);
          row.appendChild(mkToggle(h.showLabel !== false, 'Country label on map', () => {
            h.showLabel = !h.showLabel;
            this._syncFilledCountryLabelsLayer();
            this._notifyScenePresetDirty();
          }, false));
          row.appendChild(mkToggle(!!h.showCountryBorders, 'Per-country borders on map (coming soon — preference saved with scene)', () => {
            h.showCountryBorders = !h.showCountryBorders;
            this._notifyScenePresetDirty();
          }, false));

          const delCell = document.createElement('div');
          delCell.className = 'ch-fill-td ch-fill-td--del';
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'ch-list-del';
          del.textContent = '\u2715';
          del.title = 'Remove fill';
          del.addEventListener('click', (ev) => {
            ev.stopPropagation();
            this._removeHighlight(iso);
            this._refreshList();
            this._notifyScenePresetDirty();
          });
          delCell.appendChild(del);
          row.appendChild(delCell);

          body.appendChild(row);
        });

        wrap.appendChild(body);
        listCountries.appendChild(wrap);
      }

      if (listCities && cityList.length) {
        const wrap = document.createElement('div');
        wrap.className = 'ch-fill-table-wrap ch-fill-table-wrap--cities';
        const head = document.createElement('div');
        head.className = 'ch-fill-table-head';
        head.innerHTML =
          '<span class="ch-fill-th ch-fill-th--name">City</span>' +
          '<span class="ch-fill-th ch-fill-th--color" title="Marker colour"></span>' +
          '<span class="ch-fill-th ch-fill-th--opac">Opacity</span>' +
          '<span class="ch-fill-th ch-fill-th--tog" title="Show name on map">Label</span>' +
          '<span class="ch-fill-th ch-fill-th--tog" title="Show marker dot on map">Dot</span>' +
          '<span class="ch-fill-th ch-fill-th--tog" title="Not used for cities">Bdr</span>' +
          '<span class="ch-fill-th ch-fill-th--del"></span>';
        wrap.appendChild(head);
        const body = document.createElement('div');
        body.className = 'ch-fill-table-body';

        cityList.forEach((c) => {
          if (c.showLabel === undefined) c.showLabel = true;
          if (c.showDot === undefined) c.showDot = !!c.isCapital;
          const row = document.createElement('div');
          row.className = 'ch-fill-table-row ch-fill-table-row--city';
          row.dataset.cityId = c.id;

          const nameCell = document.createElement('span');
          nameCell.className = 'ch-fill-td ch-fill-td--name ch-fill-td--name-plain';
          nameCell.textContent = c.name + (c.isCapital ? ' (capital)' : '');
          nameCell.title = c.isCapital ? 'Capital' : 'City';

          const colorWrap = document.createElement('div');
          colorWrap.className = 'ch-fill-td ch-fill-td--color';
          const colorIn = document.createElement('input');
          colorIn.type = 'color';
          colorIn.className = 'ch-fill-color';
          colorIn.value = (c.color && /^#[0-9a-fA-F]{6}$/.test(c.color)) ? c.color : '#e53935';
          colorIn.title = 'Dot colour';
          colorIn.addEventListener('click', (ev) => ev.stopPropagation());
          colorIn.addEventListener('input', () => {
            c.color = colorIn.value;
            this._applyCityFillLabelVisuals(c);
            this._notifyScenePresetDirty();
          });
          colorWrap.appendChild(colorIn);

          const opWrap = document.createElement('div');
          opWrap.className = 'ch-fill-td ch-fill-td--opac';
          const opFracC = typeof c.opacity === 'number' ? c.opacity : 0.6;
          let opPctC = Math.round(Number(opFracC) * 100);
          if (!Number.isFinite(opPctC)) opPctC = 60;
          opPctC = Math.max(0, Math.min(100, opPctC));
          const opRange = document.createElement('input');
          opRange.type = 'range';
          opRange.className = 'ch-fill-opac';
          opRange.min = '0';
          opRange.max = '100';
          opRange.step = '1';
          opRange.value = String(opPctC);
          const opVal = document.createElement('span');
          opVal.className = 'ch-fill-opac-val';
          opVal.textContent = opPctC + '%';
          opRange.addEventListener('click', (ev) => ev.stopPropagation());
          const syncCityOpac = () => {
            const raw = parseInt(opRange.value, 10);
            const v = Math.max(0, Math.min(100, Number.isFinite(raw) ? raw : 60));
            opRange.value = String(v);
            opVal.textContent = v + '%';
            c.opacity = v / 100;
            this._applyCityFillLabelVisuals(c);
            this._syncChFillOpacVisual(opRange);
            this._notifyScenePresetDirty();
          };
          opRange.addEventListener('input', syncCityOpac);
          opRange.addEventListener('change', syncCityOpac);
          opWrap.appendChild(opRange);
          opWrap.appendChild(opVal);

          row.appendChild(nameCell);
          row.appendChild(colorWrap);
          row.appendChild(opWrap);
          row.appendChild(mkToggle(c.showLabel !== false, 'City name on map', () => {
            c.showLabel = !c.showLabel;
            if (c.showLabel) {
              if (!c.labelMarker) c.labelMarker = this._createCityLabelMarkerForCity(c);
              if (c.labelMarker && this._fillLabelLayer && !this._fillLabelLayer.hasLayer(c.labelMarker)) {
                this._fillLabelLayer.addLayer(c.labelMarker);
              }
            } else if (c.labelMarker && this._fillLabelLayer && this._fillLabelLayer.hasLayer(c.labelMarker)) {
              this._fillLabelLayer.removeLayer(c.labelMarker);
            }
            this._updateFillLabelLayerVisibility();
            this._notifyScenePresetDirty();
          }, false));
          row.appendChild(mkToggle(c.showDot !== false, 'Show marker dot on map', () => {
            c.showDot = !c.showDot;
            this._rebuildCityFillLabelMarker(c);
            this._notifyScenePresetDirty();
          }, false));
          row.appendChild(mkToggle(false, 'Not used for city highlights', () => {}, true));

          const delCell = document.createElement('div');
          delCell.className = 'ch-fill-td ch-fill-td--del';
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'ch-list-del';
          del.textContent = '\u2715';
          del.title = 'Remove city';
          del.addEventListener('click', (ev) => {
            ev.stopPropagation();
            this.removeCityHighlight(c.id);
            this._notifyScenePresetDirty();
          });
          delCell.appendChild(del);
          row.appendChild(delCell);

          body.appendChild(row);
        });

        wrap.appendChild(body);
        listCities.appendChild(wrap);
      }

      if (this._panel) {
        this._panel.querySelectorAll('input.ch-fill-opac').forEach((inp) => {
          this._syncChFillOpacVisual(inp);
          if (inp.dataset.chFillOpacPointerBound) return;
          inp.dataset.chFillOpacPointerBound = '1';
          inp.addEventListener('pointerdown', (e) => {
            if (inp.disabled) return;
            inp.classList.add('sp-range--dragging');
            const end = () => {
              inp.classList.remove('sp-range--dragging');
              document.removeEventListener('pointerup', end);
              document.removeEventListener('pointercancel', end);
            };
            document.addEventListener('pointerup', end);
            document.addEventListener('pointercancel', end);
          });
        });
      }

      this._syncFillTableRowFocus();
    }

    /**
     * REGIONS search: geocoder rows have no capital flag. Align with Natural Earth catalog (nameEn + coords + country).
     */
    _enrichCitySuggestionFromNeCatalog(item, cityEntries) {
      if (!item || item.type !== 'city' || !Array.isArray(cityEntries)) return;
      if (item.isCapital) return;
      const n = String(item.name || '').trim().toLowerCase();
      const ilat = Number(item.lat);
      const ilng = Number(item.lng);
      if (!n || !Number.isFinite(ilat) || !Number.isFinite(ilng)) return;
      const country = String(item.country || '').trim().toLowerCase();
      for (let i = 0; i < cityEntries.length; i++) {
        const e = cityEntries[i];
        if (!e.isCapital) continue;
        const en = String(e.nameEn || e.name || '').trim().toLowerCase();
        const disp = String(e.name || '').trim().toLowerCase();
        const nameHit = (n === en || n === disp || (en.length >= 3 && (en.includes(n) || n.includes(en))));
        if (!nameHit) continue;
        const dlat = Math.abs(Number(e.lat) - ilat);
        const dlng = Math.abs(Number(e.lng) - ilng);
        if (dlat > 0.45 || dlng > 0.45) continue;
        const ec = String(e.country || '').trim().toLowerCase();
        if (country && ec && !ec.includes(country) && !country.includes(ec)) continue;
        item.isCapital = true;
        if (typeof e.rank === 'number' && !Number.isNaN(e.rank)) item.rank = e.rank;
        return;
      }
    }

    _bindSearch() {
      const input = this._panel.querySelector('#ch-search-input');
      const suggestionsEl = this._panel.querySelector('#ch-search-suggestions');
      if (!input || !suggestionsEl) return;
      const self = this;
      let suggestReqSeq = 0;

      const showSuggestions = async (query) => {
        const q = (query || '').trim().toLowerCase();
        if (!q) { suggestionsEl.innerHTML = ''; suggestionsEl.classList.remove('ch-search-suggestions--visible'); return; }
        const mc = window.mapCore;
        if (!mc) { suggestionsEl.innerHTML = ''; suggestionsEl.classList.remove('ch-search-suggestions--visible'); return; }
        const cities = (mc.getCityEntries && mc.getCityEntries()) || [];
        const existingIso2 = new Set(Object.keys(self._highlighted));
        const existingCityNames = new Set((self._cityHighlights || []).map(c => c.name));

        const countryMatches = ALL_COUNTRIES.filter(e => e.name && e.name.toLowerCase().includes(q) && !existingIso2.has(e.iso2))
          .map(e => ({ type: 'country', name: e.name, iso2: e.iso2 }))
          .slice(0, 10);
        const cityNameMatchesQuery = (e) => {
          if (!e || !e.name) return false;
          const disp = String(e.name).toLowerCase();
          const en = String(e.nameEn != null ? e.nameEn : e.name).toLowerCase();
          return disp.includes(q) || en.includes(q);
        };
        const cityMatches = cities.filter(cityNameMatchesQuery)
          .filter(e => !existingCityNames.has(e.name))
          .map(e => ({
            type: 'city',
            name: e.name,
            lat: e.lat,
            lng: e.lng,
            admin2: e.admin2 || '',
            admin1: e.admin1 || '',
            country: e.country || '',
            isCapital: !!e.isCapital,
            rank: (typeof e.rank === 'number' && !Number.isNaN(e.rank)) ? e.rank : 10
          }))
          .slice(0, 10);

        const combined = [];
        for (let i = 0; i < Math.max(countryMatches.length, cityMatches.length); i++) {
          if (countryMatches[i]) combined.push(countryMatches[i]);
          if (cityMatches[i]) combined.push(cityMatches[i]);
        }
        combined.splice(16);

        // Geocoder: Node /api/cities/search (Open-Meteo proxy) or direct Open-Meteo when static hosting has no API.
        // Open-Meteo language must match script: Arabic query + language=en yields wrong hits and no PPLC for real capitals.
        const reqId = ++suggestReqSeq;
        const i18n = window.TOUCH_I18N;
        const mapLang = (i18n && typeof i18n.getMapLang === 'function') ? i18n.getMapLang() : 'en';
        const queryRawForGeo = String(query || '').trim();
        const queryUsesArabicScript = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(queryRawForGeo);
        const geoLang = queryUsesArabicScript ? 'ar' : (mapLang === 'ar' ? 'ar' : 'en');
        const mapOpenMeteoResultToRow = (r) => {
          if (!r || typeof r !== 'object') return null;
          const name = String(r.name != null ? r.name : '').trim();
          const lat = (typeof r.latitude === 'number') ? r.latitude : null;
          const lng = (typeof r.longitude === 'number') ? r.longitude : null;
          if (!name || lat == null || lng == null) return null;
          const fc = String(r.feature_code != null ? r.feature_code : '').toUpperCase();
          const isCapital = fc === 'PPLC';
          return {
            name,
            admin2: String(r.admin2 != null ? r.admin2 : '').trim(),
            admin1: String(r.admin1 != null ? r.admin1 : '').trim(),
            country: String(r.country != null ? r.country : '').trim(),
            lat,
            lng,
            isCapital
          };
        };
        /** Open-Meteo includes feature_code (PPLC); /api or stubs may omit isCapital — never trust API-only rows. */
        const fetchOpenMeteoCityList = async () => {
          if (queryRawForGeo.length < 2) return [];
          try {
            const resp = await fetch(
              'https://geocoding-api.open-meteo.com/v1/search?name=' + encodeURIComponent(queryRawForGeo) +
              '&count=20&language=' + encodeURIComponent(geoLang) + '&format=json',
              { cache: 'no-store' }
            );
            if (!resp.ok) return [];
            const j = await resp.json();
            const raw = Array.isArray(j.results) ? j.results : [];
            return raw.map(mapOpenMeteoResultToRow).filter(Boolean);
          } catch (_) {
            return [];
          }
        };
        let list = await fetchOpenMeteoCityList();
        if (!list.length) {
          try {
            const resp = await fetch('/api/cities/search?q=' + encodeURIComponent(queryRawForGeo) + '&limit=20&lang=' + encodeURIComponent(geoLang), { cache: 'no-store' });
            if (resp.ok) {
              const data = await resp.json();
              list = (data && Array.isArray(data.cities)) ? data.cities : [];
            }
          } catch (_) {}
        }
        if (reqId !== suggestReqSeq) return;
        try {
          list.sort((a, b) => (b && b.isCapital ? 1 : 0) - (a && a.isCapital ? 1 : 0));
          list.forEach((row) => {
            const name = String((row && row.name) || '').trim();
            const lat = (row && Number.isFinite(Number(row.lat))) ? Number(row.lat) : null;
            const lng = (row && Number.isFinite(Number(row.lng))) ? Number(row.lng) : null;
            if (!name || lat == null || lng == null || existingCityNames.has(name)) return;
            const existing = combined.find(x => x && x.type === 'city' && x.name === name);
            if (existing) {
              if (!existing.admin2) existing.admin2 = String((row && row.admin2) || '').trim();
              if (!existing.admin1) existing.admin1 = String((row && row.admin1) || '').trim();
              if (!existing.country) existing.country = String((row && row.country) || '').trim();
              if (existing.lat == null || existing.lng == null) {
                existing.lat = lat;
                existing.lng = lng;
              }
              if (row && row.isCapital) {
                existing.isCapital = true;
                if (typeof existing.rank === 'number' && existing.rank > 1) existing.rank = 1;
              }
              return;
            }
            combined.push({
              type: 'city',
              name,
              lat,
              lng,
              admin2: String((row && row.admin2) || '').trim(),
              admin1: String((row && row.admin1) || '').trim(),
              country: String((row && row.country) || '').trim(),
              isCapital: !!(row && row.isCapital),
              rank: (row && row.isCapital) ? 1 : 10
            });
          });
          combined.splice(16);
        } catch (_) {}

        combined.forEach((item) => {
          if (item && item.type === 'city') self._enrichCitySuggestionFromNeCatalog(item, cities);
        });

        suggestionsEl.innerHTML = '';
        if (!combined.length) { suggestionsEl.classList.remove('ch-search-suggestions--visible'); return; }
        combined.forEach(item => {
          const div = document.createElement('div');
          div.className = 'ch-search-suggest-item';
          const suffix = item.type === 'city'
            ? [item.admin2, item.admin1, item.country].filter(Boolean).join(', ')
            : '';
          const label = item.type === 'city' && suffix ? ((item.name || '') + ', ' + suffix) : (item.name || '');
          div.innerHTML = '<span class="ch-search-suggest-type">' + (item.type === 'country' ? 'Country' : (item.isCapital ? 'Capital' : 'City')) + '</span><span>' + label + '</span>';
          div.addEventListener('mousedown', (e) => {
            e.preventDefault();
            if (item.type === 'country' && item.iso2) {
              self._addHighlight(item.iso2, item.name, null, self._activeColor);
              self._refreshList();
              self._updateCountrySelectionBounds(item.iso2);
              self._notifyScenePresetDirty();
            } else if (item.type === 'city' && item.lat != null && item.lng != null) {
              self._clearCountrySelectionFocus();
              self.addCityHighlight(item.name, item.lat, item.lng, self._activeColor, undefined, {
                isCapital: !!item.isCapital,
                rank: (typeof item.rank === 'number' && !Number.isNaN(item.rank)) ? item.rank : 10
              });
              self._notifyScenePresetDirty();
            }
            input.value = '';
            suggestionsEl.innerHTML = '';
            suggestionsEl.classList.remove('ch-search-suggestions--visible');
          });
          suggestionsEl.appendChild(div);
        });
        suggestionsEl.classList.add('ch-search-suggestions--visible');
      };

      input.addEventListener('input', () => showSuggestions(input.value));
      input.addEventListener('focus', () => showSuggestions(input.value));
      input.addEventListener('blur', () => setTimeout(() => suggestionsEl.classList.remove('ch-search-suggestions--visible'), 180));
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { input.value = ''; suggestionsEl.classList.remove('ch-search-suggestions--visible'); input.blur(); }
      });
    }

    // Public API used by StoryManager
    // iso: ISO country code (e.g. "IRN"), name: display name
    // feature: GeoJSON feature from the internal index, color: fill color
    addHighlight(iso2, name, _feature, color, opacity) {
      const showLabel = (arguments.length > 5 && typeof arguments[5] === 'boolean') ? arguments[5] : true;
      const showCountryBorders = (arguments.length > 6 && typeof arguments[6] === 'boolean') ? arguments[6] : false;
      this._addHighlight(iso2, name, null, color, opacity, showLabel, showCountryBorders);
      this._refreshList();
    }

    removeHighlight(iso2) {
      this._removeHighlight(iso2);
      this._refreshList();
    }

    /** Animate fill opacity from 0 to target (for seamless scene transitions). Returns Promise when done. */
    animateFillIn(iso2, name, color, opacity, showLabel, durationMs) {
      const key = (typeof iso2 === 'string' && iso2.length === 2) ? iso2.toUpperCase() : (iso2 || '').toString().toUpperCase().slice(0, 2);
      if (!key || key.length !== 2) return Promise.resolve();
      const targetOp = typeof opacity === 'number' ? Math.max(0, Math.min(1, opacity)) : this._opacity;
      const show = (typeof showLabel === 'boolean') ? showLabel : true;
      const showCountryBorders = (arguments.length > 6 && typeof arguments[6] === 'boolean') ? arguments[6] : false;
      const fillRow = (arguments.length > 7 && arguments[7] && typeof arguments[7] === 'object') ? arguments[7] : null;
      const anchorLat = fillRow && fillRow.labelAnchorLat != null ? Number(fillRow.labelAnchorLat) : NaN;
      const anchorLng = fillRow && fillRow.labelAnchorLng != null ? Number(fillRow.labelAnchorLng) : NaN;
      const hasSavedGeo = Number.isFinite(anchorLat) && Number.isFinite(anchorLng);
      const seedDx = fillRow && fillRow.labelOffsetDx != null ? Number(fillRow.labelOffsetDx) || 0 : 0;
      const seedDy = fillRow && fillRow.labelOffsetDy != null ? Number(fillRow.labelOffsetDy) || 0 : 0;
      const mc = window.mapCore || (window.app && window.app.mapCore);
      const maxR = this._fillCountryLabelDragMaxR(mc);
      const seeded = (mc && typeof mc.clampLabelPixelDelta === 'function')
        ? mc.clampLabelPixelDelta(seedDx, seedDy, maxR)
        : { dx: seedDx, dy: seedDy };
      const hl = {
        color: color || this._activeColor,
        name: name || key,
        feature: null,
        layer: null,
        vector: true,
        opacity: 0,
        showLabel: show,
        showCountryBorders: !!showCountryBorders,
        labelOffsetDx: hasSavedGeo ? 0 : seeded.dx,
        labelOffsetDy: hasSavedGeo ? 0 : seeded.dy
      };
      if (hasSavedGeo) {
        hl.labelAnchorLat = anchorLat;
        hl.labelAnchorLng = anchorLng;
      }
      this._highlighted[key] = hl;
      this._syncVectorCountryFills();
      // Labels shown only after fill animation completes (fill first, then label)
      const duration = Math.max(50, Math.min(2000, durationMs || 300));
      const start = performance.now();
      const self = this;
      const runToken = this._fillAnimRunToken;
      return new Promise((resolve) => {
        const tick = (now) => {
          if (this._fillAnimRunToken !== runToken) {
            resolve();
            return;
          }
          const t = Math.min(1, (now - start) / duration);
          // Smoothstep — match story marker opacity easing
          const eased = t * t * (3 - 2 * t);
          const h = self._highlighted[key];
          if (!h) { resolve(); return; }
          h.opacity = targetOp * eased;
          self._syncVectorCountryFills();
          if (t < 1) requestAnimationFrame(tick);
          else {
            self._refreshList();
            resolve();
          }
        };
        requestAnimationFrame(tick);
      });
    }

    /** Animate fill opacity to 0 then remove (for seamless scene transitions). Returns Promise when done. */
    animateFillOut(iso2, durationMs) {
      const key = (typeof iso2 === 'string' && iso2.length === 2) ? iso2.toUpperCase() : (iso2 || '').toString().toUpperCase().slice(0, 2);
      if (!key || key.length !== 2) return Promise.resolve();
      const h = this._highlighted[key];
      if (!h) return Promise.resolve();
      const startOp = typeof h.opacity === 'number' ? h.opacity : this._opacity;
      const duration = Math.max(50, Math.min(2000, durationMs || 300));
      const start = performance.now();
      const self = this;
      const runToken = this._fillAnimRunToken;
      return new Promise((resolve) => {
        const tick = (now) => {
          if (this._fillAnimRunToken !== runToken) {
            resolve();
            return;
          }
          const t = Math.min(1, (now - start) / duration);
          const eased = t * t * (3 - 2 * t);
          const currentOp = startOp * (1 - eased);
          const h2 = self._highlighted[key];
          if (!h2) { resolve(); return; }
          h2.opacity = currentOp;
          self._syncVectorCountryFills();
          if (t < 1) requestAnimationFrame(tick);
          else {
            if (this._fillAnimRunToken === runToken) {
              self._removeHighlight(key);
              self._refreshList();
            }
            resolve();
          }
        };
        requestAnimationFrame(tick);
      });
    }

    /** For combined place search: convert ISO3 (e.g. IRN) to ISO2 (e.g. IR). */
    getIso2FromIso3(iso3) {
      if (!iso3 || typeof iso3 !== 'string') return null;
      const key = iso3.toUpperCase().slice(0, 3);
      return ISO3_TO_ISO2[key] || null;
    }
  }

  window.countryHighlight = new CountryHighlight();
})();
