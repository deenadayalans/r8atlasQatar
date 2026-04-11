// ===== LAYERS PANEL – fully dynamic, RSS-driven =====
// No hardcoded coordinates. Every dot is derived from live news.
//
// Flow:
//   1. Fetch RSS feeds (server proxy)
//   2. Each article → geocode place from title/desc
//   3. Each article → classify into one or more categories (layers)
//   4. Each article → infer alert level from language severity
//   5. Layers panel shows only categories that have live articles
//   6. Checking a layer renders dots for all matched articles
//   7. Auto-refreshes every 5 min
// ===========================================================

class LayersPanel {

  // ── Category templates (keywords only, zero coordinates) ────────
  static get CATEGORIES() {
    return [
      { id:'attack',
        label:'ATTACKS & STRIKES',
        color:'#ff2222',  icon:'🎯',
        keywords:['attack','attacked','airstrike','air strike','bombing','bomb','explosion','blast',
                  'missile strike','rocket fire','shelling','drone strike','mortar','gunfire',
                  'killed','dead bodies','casualties','massacre','ambush','suicide bomb'],
        fallbackGeo: [31.42, 34.35, 'Gaza'] },

      { id:'conflict',
        label:'CONFLICT ZONES',
        color:'#ff6600',  icon:'⚔️',
        keywords:['war','battle','fighting','frontline','front line','offensive','counter-offensive',
                  'insurgent','rebel','militia','armed group','military operation','troops advance',
                  'combat','clash','forces','siege','ceasefire violated','airspace violation'],
        fallbackGeo: [33.22, 43.68, 'Iraq'] },

      { id:'iran',
        label:'IRAN ACTIVITY',
        color:'#ff3333',  icon:'🇮🇷',
        keywords:['iran','houthi','hezbollah','irgc','iranian','ansarallah',
                  'islamic revolutionary guard','strait of hormuz','red sea attack',
                  'houthi attack','iran nuclear','tehran','proxies'],
        fallbackGeo: [35.69, 51.39, 'Tehran'] },

      { id:'russia-ukraine',
        label:'RUSSIA – UKRAINE',
        color:'#ff8844',  icon:'🪖',
        keywords:['russia','ukraine','kyiv','moscow','putin','zelensky','nato','nato aid',
                  'donbas','kharkiv','zaporizhzhia','odesa','kherson','drone russia',
                  'russian missile','ukrainian forces','russian troops','russian drone',
                  'ukraine war','ukrainian army','nato expansion','occupied territory'],
        fallbackGeo: [49.00, 32.00, 'Ukraine'] },

      { id:'nuclear',
        label:'NUCLEAR / WMD',
        color:'#00ccff',  icon:'☢',
        keywords:['nuclear','uranium enrichment','warhead','ballistic missile','icbm',
                  'atomic','radioactive','centrifuge','weapons grade','nuclear test',
                  'nuclear threat','dirty bomb','chemical weapon','biological weapon'],
        fallbackGeo: [33.72, 51.73, 'Natanz'] },

      { id:'china',
        label:'CHINA TENSIONS',
        color:'#ffaa33',  icon:'🐉',
        keywords:['china','taiwan','south china sea','pla','beijing','xi jinping',
                  'taiwan strait','military drill china','chinese warship','espionage china',
                  'chinese forces','east china sea','spratly','paracel'],
        fallbackGeo: [23.70, 120.96, 'Taiwan'] },

      { id:'korea',
        label:'NORTH KOREA',
        color:'#44aaff',  icon:'☢',
        keywords:['north korea','kim jong','pyongyang','dprk','ballistic test',
                  'icbm korea','nuclear korea','south korea tension','korean peninsula'],
        fallbackGeo: [39.02, 125.75, 'Pyongyang'] },

      { id:'terror',
        label:'TERROR / EXTREMISM',
        color:'#dd2200',  icon:'💀',
        keywords:['al-qaeda','isis','isil','islamic state','al-shabaab','boko haram',
                  'terror attack','terrorist','extremist','jihadist','jnim','aqim',
                  'suicide vest','car bomb','beheading','hostage taken'],
        fallbackGeo: [34.80, 40.00, 'Syria/Iraq (ISIS)'] },

      { id:'protest',
        label:'PROTESTS / UNREST',
        color:'#ffdd00',  icon:'✊',
        keywords:['protest','demonstration','riot','unrest','uprising','coup',
                  'martial law','opposition arrested','crackdown','tear gas',
                  'election dispute','political crisis','detained opposition'],
        fallbackGeo: null },

      { id:'disaster',
        label:'NATURAL DISASTERS',
        color:'#3399ff',  icon:'🌊',
        keywords:['earthquake','magnitude','flood','flooding','hurricane','typhoon',
                  'wildfire','fire spreads','tsunami','volcanic eruption','landslide',
                  'cyclone','avalanche','drought famine','famine','severe storm'],
        fallbackGeo: null },

      { id:'sanctions',
        label:'SANCTIONS / DIPLOMACY',
        color:'#aabb00',  icon:'🏛️',
        keywords:['sanction','sanctions imposed','expelled diplomat','trade ban',
                  'embargo','asset freeze','travel ban','diplomatic expulsion',
                  'ceasefire talks','peace deal','treaty'],
        fallbackGeo: null },

      { id:'intel',
        label:'INTEL HOTSPOTS',
        color:'#888888',  icon:'📡',
        keywords:['spy','espionage','intelligence','cia','mi6','mossad','fsb',
                  'arrested spy','surveillance','covert','intercepted','leaked documents',
                  'assassinated','assassination attempt'],
        fallbackGeo: null },
    ];
  }

  // ── RSS sources ──────────────────────────────────────────────────
  static get FEEDS() {
    return [
      { url:'https://www.aljazeera.com/xml/rss/all.xml',                    src:'AJE'     },
      { url:'https://feeds.bbci.co.uk/news/world/rss.xml',                 src:'BBC'     },
      { url:'https://feeds.reuters.com/Reuters/worldNews',                  src:'Reuters' },
      { url:'https://kyivindependent.com/feed/rss/',                        src:'Kyiv'    },
      { url:'https://www.timesofisrael.com/feed/',                          src:'ToI'     },
      { url:'https://rss.cnn.com/rss/edition_world.rss',                   src:'CNN'     },
      { url:'https://feeds.bbci.co.uk/news/science_and_environment/rss.xml',src:'BBC-Sci' },
      { url:'https://feeds.skynews.com/feeds/rss/world.xml',               src:'Sky'     },
      { url:'https://moxie.foxnews.com/google-publisher/world.xml',          src:'FoxNews' },
      { url:'https://feeds.feedburner.com/ndtvnews-world-news',              src:'NDTV'    },
    ];
  }

  // ── Comprehensive GEO lookup – NO hardcoded military/nuclear data ─
  // Countries, capitals, major cities, well-known conflict place names.
  // Sorted longest-first at runtime for greedy matching.
  static get GEO() {
    return {
      // ── Middle East ──────────────────────────────────────────────
      'Gaza Strip':[31.42,34.35],'Gaza':[31.42,34.35],'West Bank':[32.00,35.25],
      'Rafah':[31.28,34.24],'Khan Younis':[31.35,34.30],'Ramallah':[31.90,35.20],
      'Jenin':[32.46,35.30],'Hebron':[31.53,35.10],'Nablus':[32.22,35.26],
      'Israel':[31.50,34.75],'Tel Aviv':[32.08,34.78],'Jerusalem':[31.78,35.21],
      'Haifa':[32.82,34.99],'Eilat':[29.56,34.95],'Beer Sheva':[31.24,34.79],
      'Lebanon':[33.85,35.86],'Beirut':[33.89,35.50],'Tripoli Lebanon':[34.44,35.85],
      'Hezbollah':[33.55,35.48],'South Lebanon':[33.25,35.55],
      'Syria':[34.80,38.99],'Damascus':[33.51,36.29],'Aleppo':[36.20,37.16],
      'Idlib':[35.93,36.63],'Deir ez-Zor':[35.33,40.14],'Raqqa':[35.95,39.00],
      'Iraq':[33.22,43.68],'Baghdad':[33.34,44.40],'Mosul':[36.34,43.14],
      'Basra':[30.51,47.78],'Erbil':[36.19,44.01],'Kirkuk':[35.47,44.39],
      'Iran':[32.43,53.69],'Tehran':[35.69,51.39],'Isfahan':[32.66,51.67],
      'Natanz':[33.72,51.73],'Mashhad':[36.30,59.60],'Tabriz':[38.08,46.30],
      'Ahvaz':[31.32,48.67],'Fordow':[34.88,51.07],'Bushehr':[28.83,50.89],
      'Yemen':[15.55,44.50],'Sanaa':[15.36,44.19],'Aden':[12.78,45.04],
      'Hodeidah':[14.80,42.96],'Marib':[15.47,45.32],
      'Houthi':[15.35,44.21],'Ansarallah':[15.36,44.19],
      'Saudi Arabia':[23.89,45.08],'Riyadh':[24.69,46.72],'Jeddah':[21.49,39.19],
      'Mecca':[21.39,39.86],'Abha':[18.22,42.51],'Dhahran':[26.28,50.10],
      'Jordan':[30.59,36.24],'Amman':[31.95,35.94],
      'Kuwait':[29.31,47.49],'Qatar':[25.35,51.18],'Doha':[25.29,51.53],
      'UAE':[23.42,53.85],'Dubai':[25.20,55.27],'Abu Dhabi':[24.47,54.37],
      'Bahrain':[26.07,50.55],'Oman':[21.51,55.92],'Muscat':[23.61,58.59],
      'Strait of Hormuz':[26.56,56.25],'Red Sea':[20.00,38.00],
      'Persian Gulf':[27.00,51.00],'Gulf of Aden':[12.00,46.00],

      // ── Europe ───────────────────────────────────────────────────
      'Ukraine':[49.00,32.00],'Kyiv':[50.45,30.52],'Kharkiv':[49.99,36.23],
      'Odesa':[46.48,30.73],'Zaporizhzhia':[47.84,35.14],'Kherson':[46.64,32.62],
      'Dnipro':[48.46,35.04],'Lviv':[49.84,24.03],'Mariupol':[47.10,37.55],
      'Donbas':[48.15,38.00],'Bakhmut':[48.60,37.99],'Avdiivka':[48.14,37.75],
      'Crimea':[45.30,34.00],'Donetsk':[48.00,37.80],'Luhansk':[48.57,39.35],
      'Russia':[61.52,105.31],'Moscow':[55.75,37.62],'St Petersburg':[59.94,30.32],
      'Kaliningrad':[54.72,20.50],'Belgorod':[50.60,36.59],'Kursk':[51.72,36.19],
      'Bryansk':[53.24,34.36],
      'Belarus':[53.71,27.97],'Minsk':[53.90,27.57],
      'Poland':[51.92,19.15],'Warsaw':[52.23,21.01],
      'Germany':[51.17,10.45],'Berlin':[52.52,13.41],
      'France':[46.23,2.21],'Paris':[48.86,2.35],
      'UK':[55.38,-3.44],'London':[51.51,-0.13],
      'NATO':[50.88,4.41],'Brussels':[50.85,4.35],
      'Kosovo':[42.60,20.90],'Pristina':[42.66,21.17],
      'Serbia':[44.02,21.01],'Belgrade':[44.82,20.46],
      'Bosnia':[43.92,17.67],'Sarajevo':[43.85,18.36],
      'Moldova':[47.41,28.37],'Chisinau':[47.00,28.86],
      'Georgia':[42.31,43.36],'Tbilisi':[41.69,44.83],
      'Armenia':[40.07,45.04],'Yerevan':[40.18,44.51],
      'Azerbaijan':[40.14,47.58],'Baku':[40.41,49.87],
      'Nagorno-Karabakh':[39.90,46.75],'Karabakh':[39.90,46.75],

      // ── Africa ───────────────────────────────────────────────────
      'Sudan':[12.86,30.22],'Khartoum':[15.55,32.53],'Darfur':[13.50,25.00],
      'El Fasher':[13.63,25.35],'Port Sudan':[19.62,37.21],'Omdurman':[15.64,32.48],
      'Ethiopia':[9.15,40.49],'Addis Ababa':[9.03,38.74],'Tigray':[13.50,38.50],
      'Amhara':[11.00,37.50],'Oromia':[7.50,38.50],
      'Somalia':[5.15,46.20],'Mogadishu':[2.05,45.34],'Puntland':[8.00,49.00],
      'Al-Shabaab':[2.05,45.34],
      'Kenya':[- 0.02,37.91],'Nairobi':[-1.29,36.82],
      'DRC':[- 4.04,21.76],'Congo':[-4.04,21.76],'Kinshasa':[-4.32,15.32],
      'Goma':[-1.68,29.22],'Kivu':[-2.00,29.00],'North Kivu':[-1.00,29.00],
      'South Kivu':[-2.80,28.60],'Butembo':[0.13,29.29],
      'M23':[-1.68,29.22],'Eastern Congo':[-1.50,29.00],
      'Rwanda':[- 1.94,29.87],'Kigali':[-1.95,30.06],
      'Uganda':[1.37,32.29],'Kampala':[0.32,32.58],
      'South Sudan':[6.87,31.57],'Juba':[4.86,31.60],
      'Central African Republic':[6.61,20.94],'Bangui':[4.36,18.56],
      'Mali':[17.57,-3.99],'Bamako':[12.65,-8.00],'Timbuktu':[16.77,-3.01],
      'Niger':[17.61,8.08],'Niamey':[13.51,2.12],
      'Burkina Faso':[12.36,-1.53],'Ouagadougou':[12.37,-1.53],
      'Chad':[15.45,18.73],'N\'Djamena':[12.11,15.04],
      'Nigeria':[9.08,8.68],'Abuja':[9.07,7.40],'Lagos':[6.52,3.38],
      'Borno':[11.88,13.16],'Maiduguri':[11.85,13.16],
      'Mozambique':[-18.67,35.53],'Cabo Delgado':[-12.30,39.80],'Pemba':[-12.97,40.52],
      'Libya':[26.34,17.23],'Tripoli Libya':[32.89,13.18],'Benghazi':[32.11,20.07],
      'Egypt':[26.82,30.80],'Cairo':[30.06,31.25],'Sinai':[29.50,34.00],
      'Morocco':[31.79,-7.09],'Casablanca':[33.59,-7.62],'Rabat':[34.02,-6.83],
      'Algeria':[28.03,1.66],'Algiers':[36.74,3.06],
      'Tunisia':[33.89,9.54],'Tunis':[36.82,10.17],
      'Zimbabwe':[-19.02,29.15],'Harare':[-17.83,31.05],
      'Zambia':[-13.13,27.85],'Lusaka':[-15.41,28.28],
      'Tanzania':[-6.37,34.89],'Dar es Salaam':[-6.79,39.21],
      'Ghana':[7.95,-1.02],'Accra':[5.56,-0.20],
      'Senegal':[14.50,-14.45],'Dakar':[14.69,-17.44],
      'Cameroon':[3.85,11.50],'Yaounde':[3.87,11.52],
      'Guinea':[11.00,-10.00],'Conakry':[9.54,-13.68],
      'Sierra Leone':[8.46,-11.78],'Freetown':[8.49,-13.24],

      // ── Asia ─────────────────────────────────────────────────────
      'Afghanistan':[33.93,67.71],'Kabul':[34.53,69.17],'Kandahar':[31.62,65.71],
      'Helmand':[31.50,64.20],'Taliban':[33.93,67.71],
      'Pakistan':[30.38,69.35],'Islamabad':[33.72,73.06],'Karachi':[24.86,67.01],
      'Lahore':[31.55,74.34],'Peshawar':[34.01,71.58],'Balochistan':[27.50,65.00],
      'India':[20.59,78.96],'New Delhi':[28.61,77.21],'Mumbai':[19.08,72.88],
      'Kashmir':[34.08,74.80],'Line of Control':[34.50,74.50],
      'Bangladesh':[23.68,90.36],'Dhaka':[23.81,90.41],
      'Sri Lanka':[7.87,80.77],'Colombo':[6.93,79.86],
      'Nepal':[28.39,84.12],'Kathmandu':[27.72,85.32],
      'Myanmar':[21.92,95.96],'Yangon':[16.86,96.19],'Naypyidaw':[19.75,96.08],
      'Rakhine':[20.00,93.50],'Shan State':[22.50,98.00],'Mandalay':[21.98,96.08],
      'Sagaing':[22.00,95.50],'Arakan Army':[20.00,93.50],
      'Thailand':[15.87,100.99],'Bangkok':[13.75,100.52],
      'Philippines':[12.88,121.77],'Manila':[14.60,120.97],
      'Indonesia':[-0.79,113.92],'Jakarta':[-6.21,106.85],
      'Malaysia':[4.21,108.95],'Kuala Lumpur':[3.14,101.69],
      'Vietnam':[14.06,108.28],'Hanoi':[21.03,105.85],
      'Cambodia':[12.57,104.99],'Phnom Penh':[11.57,104.92],
      'North Korea':[40.34,127.51],'Pyongyang':[39.02,125.75],'Yongbyon':[39.78,125.75],
      'South Korea':[35.91,127.77],'Seoul':[37.57,126.98],
      'China':[35.86,104.19],'Beijing':[39.91,116.39],'Shanghai':[31.23,121.47],
      'Xinjiang':[41.19,85.15],'Tibet':[31.00,88.00],'Hong Kong':[22.32,114.17],
      'Taiwan':[23.70,120.96],'Taipei':[25.05,121.54],
      'South China Sea':[12.00,113.00],'East China Sea':[29.00,125.00],
      'Spratly Islands':[9.50,114.00],'Taiwan Strait':[24.50,119.50],
      'Japan':[36.20,138.25],'Tokyo':[35.69,139.69],'Okinawa':[26.36,127.77],
      'Kazakhstan':[48.02,66.92],'Nur-Sultan':[51.16,71.45],
      'Uzbekistan':[41.38,64.59],'Tajikistan':[38.86,71.28],
      'Kyrgyzstan':[41.20,74.77],'Turkmenistan':[38.97,59.56],

      // ── Americas ─────────────────────────────────────────────────
      'United States':[37.09,-95.71],'Washington DC':[38.89,-77.03],'New York':[40.71,-74.01],
      'Texas':[31.97,-99.90],'Florida':[27.66,-81.52],'California':[36.78,-119.42],
      'Mexico':[23.63,-102.55],'Mexico City':[19.43,-99.13],'Tijuana':[32.53,-117.04],
      'Guatemala':[15.78,-90.23],'Honduras':[15.20,-86.24],'El Salvador':[13.79,-88.90],
      'Nicaragua':[12.87,-85.21],'Costa Rica':[9.75,-83.75],'Panama':[8.54,-80.78],
      'Colombia':[4.57,-74.30],'Bogota':[4.71,-74.07],
      'Venezuela':[6.42,-66.59],'Caracas':[10.49,-66.88],
      'Ecuador':[-1.83,-78.18],'Peru':[-9.19,-75.02],'Lima':[-12.05,-77.04],
      'Bolivia':[-16.29,-63.59],'Brazil':[-14.24,-51.93],'Brasilia':[-15.79,-47.88],
      'Argentina':[-38.42,-63.62],'Buenos Aires':[-34.60,-58.38],
      'Haiti':[18.97,-72.29],'Port-au-Prince':[18.54,-72.34],
      'Cuba':[21.52,-77.78],'Havana':[23.14,-82.35],
      'Dominican Republic':[18.74,-70.16],

      // ── Oceania / Other ──────────────────────────────────────────
      'Australia':[-25.27,133.78],'Canberra':[-35.28,149.13],'Sydney':[-33.87,151.21],
      'New Zealand':[-40.90,174.89],'Wellington':[-41.29,174.78],
      'Papua New Guinea':[-6.31,143.96],'Port Moresby':[-9.44,147.19],

      // ── Militant / Political Entities → primary location ─────────
      'Hamas':[31.42,34.35],'Islamic Jihad':[31.42,34.35],'PIJ':[31.42,34.35],
      'Houthi':[15.36,44.19],'Houthis':[15.36,44.19],'Ansarallah':[15.36,44.19],
      'Hezbollah':[33.55,35.48],'Lebanese Hezbollah':[33.55,35.48],
      'IRGC':[35.69,51.39],'Revolutionary Guard':[35.69,51.39],'Quds Force':[35.69,51.39],
      'Islamic State':[34.80,40.00],'ISIS':[34.80,40.00],'ISIL':[34.80,40.00],'Daesh':[34.80,40.00],
      'Al-Qaeda':[15.55,44.50],'al-Qaeda':[15.55,44.50],'AQIM':[17.57,-3.99],'JNIM':[17.57,-3.99],
      'Al-Shabaab':[2.05,45.34],'al-Shabaab':[2.05,45.34],
      'Boko Haram':[11.85,13.16],
      'Taliban':[33.93,67.71],'Islamic Emirate':[34.53,69.17],
      'PKK':[37.91,40.22],'Kurdish militants':[37.91,40.22],
      'Arakan Army':[20.00,93.50],'ARSA':[20.00,93.50],
      'M23':[- 1.68,29.22],'FDLR':[-1.50,29.00],
      'Wagner':[61.52,105.31],'Wagner Group':[15.45,18.73],
      'Kremlin':[55.75,37.62],'FSB':[55.75,37.62],'GRU':[55.75,37.62],
      'Mossad':[31.78,35.21],'IDF':[31.78,35.21],'Israeli forces':[31.78,35.21],
      'Zelensky':[50.45,30.52],'Ukrainian army':[49.00,32.00],
      'Pentagon':[38.87,-77.06],'White House':[38.89,-77.03],'US military':[37.09,-95.71],
      'Kim Jong':[39.02,125.75],'North Korean':[40.34,127.51],
      'Xi Jinping':[39.91,116.39],'PLA':[39.91,116.39],'Chinese military':[39.91,116.39],
      'Modi':[28.61,77.21],'Indian Army':[20.59,78.96],
      'Red Sea':[20.00,38.00],'Arabian Sea':[17.00,60.00],'Black Sea':[43.00,34.00],
      'Strait of Hormuz':[26.56,56.25],'Gulf of Oman':[23.00,58.00],
      'Bab-el-Mandeb':[12.60,43.35],'Suez Canal':[30.46,32.35],
    };
  }

  // ── Special (non-RSS) layers ────────────────────────────────────
  // All three rows always show; each row’s checkbox can be disabled via TOUCH_CONFIG.liveData.
  static get SPECIAL_LAYERS() {
    return [
      {
        id:      'nautical-chart',
        liveKey: 'nauticalChart',
        label:   'NAUTICAL CHART',
        color:   '#00aaff',
        icon:    '🗺️',
        type:    'tile',
        note:    'OpenSeaMap — ports, shipping lanes, nav marks'
      },
      {
        id:      'marine-traffic',
        liveKey: 'maritime',
        label:   'MARINE TRAFFIC',
        color:   '#00ddff',
        icon:    '🚢',
        type:    'iframe',
        note:    'MarineTraffic live vessel tracking'
      },
      {
        id:      'live-flights',
        liveKey: 'flights',
        label:   'LIVE FLIGHTS',
        color:   '#ffcc00',
        icon:    '✈',
        type:    'flights',
        note:    'OpenSky Network — real-time ADS-B'
      }
    ];
  }

  /** Whether this live-data feature is allowed (TOUCH_CONFIG.liveData only). */
  static isLiveDataEnabled(key) {
    var cfg = (window.TOUCH_CONFIG && window.TOUCH_CONFIG.liveData) || {};
    return cfg[key] !== false;
  }

  static _markupSpecialRow(sl, rowChecked) {
    var on = LayersPanel.isLiveDataEnabled(sl.liveKey);
    var chk = rowChecked ? ' checked' : '';
    var dis = on ? '' : ' disabled';
    return (
      '<div class="lp-row lp-row--special' + (on ? '' : ' lp-row--dim') + '" data-id="' + sl.id + '" data-type="' + sl.type + '" data-live-key="' + sl.liveKey + '" style="--lp-color:' + sl.color + '">' +
        '<label class="lp-row-label">' +
          '<input type="checkbox" class="lp-chk"' + chk + dis + '>' +
          '<span class="lp-dot"></span>' +
          '<span class="lp-row-icon">' + sl.icon + '</span>' +
          '<span class="lp-row-text">' + sl.label + '</span>' +
          '<span class="lp-count lp-count--live">LIVE</span>' +
        '</label>' +
      '</div>'
    );
  }

  // ─────────────────────────────────────────────────────────────────
  constructor() {
    this._articles   = [];     // all fetched articles
    this._layers     = {};     // categoryId → [article points]
    this._checked    = {};     // categoryId → bool
    this._collapsed  = true;   // start collapsed
    this._tileLayers    = {};   // special tile layer instances
    this._iframeEl      = null; // marine traffic pip element
    this._flightMarkers  = [];  // canvas-rendered flight dots
    this._flightCanvas   = null;
    this._flightLayerGrp = null;
    this._flightTimer    = null;
    this._geoKeys    = Object.keys(LayersPanel.GEO)
                         .sort(function(a,b){ return b.length - a.length; });
    /** First successful RSS load: pre-check a few categories so the map is not empty. */
    this._didAutoShowNewsLayers = false;
  }

  initialize() {
    var nlCfg = window.TOUCH_CONFIG && window.TOUCH_CONFIG.newsLayer;
    if (nlCfg && nlCfg.showLayersPanelUi === false) {
      return;
    }
    this._buildPanel();
    // Skip all RSS fetching and polling when news layer is disabled in config.
    // The panel still renders (so special-layer buttons remain usable) but
    // no network calls are made for news/hotspot data.
    var newsEnabled = !(window.TOUCH_CONFIG && window.TOUCH_CONFIG.newsLayer &&
                        window.TOUCH_CONFIG.newsLayer.enabled === false);
    if (!newsEnabled) {
      if (this._newsBodyEl) {
        this._newsBodyEl.innerHTML =
          '<div class="lp-loading">News intelligence is off — set <code>newsLayer.enabled</code> to <code>true</code> in <code>src/js/config.js</code> to load RSS dots on the map.</div>';
      }
      return;
    }
    this._fetchAll(true);
    this._startRefresh();
  }

  // ── Build panel — special layers shown immediately, news section async ─────
  _buildPanel() {
    var self = this;
    var el = document.createElement('div');
    el.id        = 'layers-panel';
    el.className = 'lp-panel';

    // Build special layers HTML immediately (no RSS needed)
    var specialHtml = '';
    LayersPanel.SPECIAL_LAYERS.forEach(function(sl) {
      specialHtml += LayersPanel._markupSpecialRow(sl, !!self._checked[sl.id]);
    });

    el.innerHTML =
      '<div class="lp-header">' +
        '<div class="lp-header-row">' +
          '<span class="lp-title">LAYERS</span>' +
          '<span class="lp-help" title="Layers generated from world news">?</span>' +
          '<span class="lp-live">● LIVE</span>' +
          '<button class="lp-collapse" type="button" title="Show layers">▼</button>' +
        '</div>' +
      '</div>' +
      '<div class="lp-body">' +
        '<div class="lp-special-section">' + specialHtml + '</div>' +
        '<div class="lp-divider">NEWS INTELLIGENCE</div>' +
        '<div class="lp-news-body"><div class="lp-loading">Fetching live data…</div></div>' +
      '</div>';

    document.body.appendChild(el);
    this._panelEl  = el;
    this._bodyEl   = el.querySelector('.lp-body');
    this._newsBodyEl = el.querySelector('.lp-news-body');

    // Apply initial collapsed state (header only; body hidden via CSS)
    if (this._collapsed) {
      el.classList.add('lp-collapsed');
      var cbtn = el.querySelector('.lp-collapse');
      cbtn.textContent = '▲';
      cbtn.title = 'Show layers';
    }

    // Bind special layer checkboxes immediately
    el.querySelectorAll('.lp-row--special').forEach(function(row) {
      var id = row.dataset.id;
      var cb = row.querySelector('.lp-chk');
      if (cb) cb.addEventListener('change', function(e){ self._onCheck(id, e.target.checked); });
    });

    el.querySelector('.lp-collapse').addEventListener('click', function() {
      self._collapsed = !self._collapsed;
      el.classList.toggle('lp-collapsed', self._collapsed);
      var btn = el.querySelector('.lp-collapse');
      btn.textContent = self._collapsed ? '▲' : '▼';
      btn.title = self._collapsed ? 'Show layers' : 'Hide layers';
    });

    self._applySpecialRowEnabledState();

    this._buildLegend();
  }

  /** Dim/disable special rows when TOUCH_CONFIG.liveData turns a feature off; uncheck active layers. */
  _applySpecialRowEnabledState() {
    var self = this;
    if (!self._bodyEl) return;
    LayersPanel.SPECIAL_LAYERS.forEach(function(sl) {
      var row = self._bodyEl.querySelector('.lp-row--special[data-id="' + sl.id + '"]');
      if (!row) return;
      var on = LayersPanel.isLiveDataEnabled(sl.liveKey);
      row.classList.toggle('lp-row--dim', !on);
      var cb = row.querySelector('.lp-chk');
      if (cb) {
        cb.disabled = !on;
        if (!on && cb.checked) {
          cb.checked = false;
          self._onCheck(sl.id, false);
        }
      }
    });
  }

  _buildLegend() {
    var leg = document.createElement('div');
    leg.id        = 'map-legend';
    leg.className = 'map-legend';
    leg.innerHTML =
      '<span class="leg-item"><span class="leg-dot leg-high"></span>High Alert</span>'     +
      '<span class="leg-item"><span class="leg-dot leg-elevated"></span>Elevated</span>'   +
      '<span class="leg-item"><span class="leg-dot leg-monitoring"></span>Monitoring</span>'+
      '<span class="leg-item"><span class="leg-dot leg-nuclear"></span>Nuclear/WMD</span>' +
      '<span class="leg-item"><span class="leg-dot leg-base"></span>Base</span>';
    document.body.appendChild(leg);
  }

  // ── Fetch all RSS feeds ───────────────────────────────────────────
  async _fetchAll(initial) {
    var self = this;
    var results = await Promise.allSettled(
      LayersPanel.FEEDS.map(function(f){ return self._fetchFeed(f); })
    );
    var all = [];
    results.forEach(function(r){ if (r.status === 'fulfilled') all = all.concat(r.value); });

    self._articles = all;
    self._classify();
    self._injectDemoLayersIfNeeded();

    if (initial && !self._didAutoShowNewsLayers) {
      var ranked = LayersPanel.CATEGORIES.filter(function(c) {
        return self._layers[c.id] && self._layers[c.id].length > 0;
      }).sort(function(a, b) {
        return self._layers[b.id].length - self._layers[a.id].length;
      });
      for (var ai = 0; ai < ranked.length && ai < 3; ai++) {
        self._checked[ranked[ai].id] = true;
      }
      self._didAutoShowNewsLayers = true;
    }

    self._renderPanel();

    if (initial) {
      Object.keys(self._checked).forEach(function(id) {
        if (LayersPanel.SPECIAL_LAYERS.some(function(s) { return s.id === id; })) return;
        var cat = LayersPanel.CATEGORIES.find(function(c) { return c.id === id; });
        var points = self._layers[id] || [];
        if (!cat || !points.length || !window.mapDots) return;
        window.mapDots.showLayer(
          { id: id, label: cat.label, color: cat.color, icon: cat.icon },
          points
        );
      });
      // Basemap / GL init can finish after RSS; re-sync dots once the map is stable.
      setTimeout(function() { self.reapplyCheckedNewsLayers(); }, 0);
      setTimeout(function() { self.reapplyCheckedNewsLayers(); }, 500);
    }

    // Refresh any checked layers with new data
    if (!initial) {
      Object.keys(self._checked).forEach(function(id) {
        if (window.mapDots) {
          window.mapDots.hideLayer(id);
          var cat = LayersPanel.CATEGORIES.find(function(c){ return c.id === id; });
          if (cat && self._layers[id] && self._layers[id].length) {
            window.mapDots.showLayer({ id:id, label:cat.label, color:cat.color, icon:cat.icon },
                                      self._layers[id]);
          }
        }
      });
    }
  }

  async _fetchFeed(feed) {
    try {
      var r = await fetch('/api/rss?url=' + encodeURIComponent(feed.url));
      if (!r.ok) return [];
      return this._parseRSS(await r.text(), feed.src);
    } catch(e) { return []; }
  }

  _parseRSS(xml, src) {
    var doc;
    try { doc = new DOMParser().parseFromString(xml, 'application/xml'); } catch(e){ return []; }

    var items = doc.querySelectorAll('item, entry');
    var out   = [];

    for (var i = 0; i < Math.min(items.length, 60); i++) {
      var el     = items[i];
      var title  = (el.querySelector('title')       || {}).textContent || '';
      var desc   = (el.querySelector('description, summary') || {}).textContent || '';
      var linkEl = el.querySelector('link');
      var link   = linkEl ? (linkEl.textContent || linkEl.getAttribute('href') || '#') : '#';
      var pubEl  = el.querySelector('pubDate, published, updated');
      var ts     = pubEl ? (new Date(pubEl.textContent).getTime() || Date.now()) : Date.now();
      if (!title || title.length < 8) continue;

      // Geo: try title first, then description
      var geo   = this._geocode(title) || this._geocode(desc);
      // Alert level from article text
      var level = this._inferLevel(title + ' ' + desc);

      out.push({
        title: title.trim(),
        desc:  desc.replace(/<[^>]+>/g,'').trim().slice(0, 300),
        url:   link.trim(),
        src:   src,
        ts:    ts,
        place: geo ? geo.place : null,
        lat:   geo ? geo.lat   : null,
        lng:   geo ? geo.lng   : null,
        level: level
      });
    }
    return out;
  }

  // ── Geocode: find the FIRST known place name in a text string ─────
  _geocode(text) {
    if (!text) return null;
    var tl   = text.toLowerCase();
    var GEO  = LayersPanel.GEO;
    for (var j = 0; j < this._geoKeys.length; j++) {
      var k = this._geoKeys[j];
      if (tl.indexOf(k.toLowerCase()) !== -1) {
        return { place: k, lat: GEO[k][0], lng: GEO[k][1] };
      }
    }
    return null;
  }

  // ── Classify articles into category layers ────────────────────────
  _classify() {
    var cats  = LayersPanel.CATEGORIES;
    var self  = this;
    var GEO   = LayersPanel.GEO;

    // Reset
    cats.forEach(function(c){ self._layers[c.id] = []; });

    // Deduplicate per category by (place) — keep freshest article per place
    var seen = {};  // catId+place → true

    this._articles.forEach(function(art) {
      var tl = (art.title + ' ' + (art.desc || '')).toLowerCase();

      cats.forEach(function(cat) {
        var hit = cat.keywords.some(function(kw){ return tl.indexOf(kw.toLowerCase()) !== -1; });
        if (!hit) return;

        // Use article geo, or scan full text for geo, or use category keyword-to-geo fallback
        var lat   = art.lat,   lng  = art.lng,  place = art.place;

        if (!lat) {
          // Re-try geocode against full title+desc (article only stored first match from title/desc)
          var geo2 = self._geocode(tl);
          if (geo2) { lat = geo2.lat; lng = geo2.lng; place = geo2.place; }
        }

        if (!lat && cat.fallbackGeo) {
          // Use category-level default geo
          lat = cat.fallbackGeo[0]; lng = cat.fallbackGeo[1]; place = cat.fallbackGeo[2];
        }

        if (!lat) return; // truly ungeocodable

        var dedupKey = cat.id + '|' + (place || (lat + ',' + lng));
        if (seen[dedupKey]) return;
        seen[dedupKey] = true;

        self._layers[cat.id].push({
          name:  place,
          note:  art.title.slice(0, 120) + (art.title.length > 120 ? '…' : ''),
          lat:   lat,
          lng:   lng,
          level: art.level,
          url:   art.url,
          src:   art.src,
          ts:    art.ts
        });
      });
    });
  }

  // ── Infer alert level from article language ───────────────────────
  _inferLevel(text) {
    var t = text.toLowerCase();
    if (/killed|dead|casualt|blast|airstrike|missile strike|bomb explod|mass grave|genocide|massacre/.test(t))
      return 'high';
    if (/attack|explosion|clash|battle|fighting|wound|injur|fire|drone strike|rocket/.test(t))
      return 'elevated';
    if (/nuclear|uranium|warhead|ballistic|icbm|atomic|chemical weapon|radioactive/.test(t))
      return 'nuclear';
    if (/warning|alert|threat|tension|sanction|crisis|coup|protest|riot/.test(t))
      return 'monitoring';
    return 'base';
  }

  /** If every category is empty after RSS + classify, add a handful of Gulf demo dots (config-gated). */
  _injectDemoLayersIfNeeded() {
    var self = this;
    var hasAny = LayersPanel.CATEGORIES.some(function(c) {
      return self._layers[c.id] && self._layers[c.id].length > 0;
    });
    if (hasAny) return;
    var allow = !(window.TOUCH_CONFIG && window.TOUCH_CONFIG.newsLayer &&
      window.TOUCH_CONFIG.newsLayer.fallbackDemoMarkers === false);
    if (!allow) return;
    var ts = Date.now();
    var demo = [
      { cat: 'conflict', name: 'Doha area (demo)', lat: 25.29, lng: 51.53, level: 'monitoring',
        note: 'Demo — connect Node and feeds for live RSS dots, or check Network → /api/rss' },
      { cat: 'iran', name: 'Strait of Hormuz (demo)', lat: 26.56, lng: 56.25, level: 'elevated', note: 'Demo marker' },
      { cat: 'nuclear', name: 'Gulf region (demo)', lat: 26.0, lng: 52.5, level: 'nuclear', note: 'Demo marker' },
      { cat: 'russia-ukraine', name: 'Eastern Med (demo)', lat: 35.0, lng: 34.0, level: 'base', note: 'Demo marker' }
    ];
    demo.forEach(function(d) {
      if (!self._layers[d.cat]) self._layers[d.cat] = [];
      self._layers[d.cat].push({
        name: d.name,
        note: d.note,
        lat: d.lat,
        lng: d.lng,
        level: d.level,
        url: '#',
        src: 'demo',
        ts: ts
      });
    });
  }

  // ── Render the panel rows ─────────────────────────────────────────
  _renderPanel() {
    var self = this;
    var cats = LayersPanel.CATEGORIES;

    // Sort: layers with data first, sorted by count desc
    var withData    = cats.filter(function(c){ return self._layers[c.id] && self._layers[c.id].length > 0; })
                         .sort(function(a,b){ return self._layers[b.id].length - self._layers[a.id].length; });
    var withoutData = cats.filter(function(c){ return !self._layers[c.id] || self._layers[c.id].length === 0; });

    var html = '';

    // ── Special layers (always listed; enable/disable from TOUCH_CONFIG.liveData) ──
    LayersPanel.SPECIAL_LAYERS.forEach(function(sl) {
      html += LayersPanel._markupSpecialRow(sl, !!self._checked[sl.id]);
    });

    // ── Divider ───────────────────────────────────────────────────
    html += '<div class="lp-divider">NEWS INTELLIGENCE</div>';

    withData.concat(withoutData).forEach(function(cat) {
      var count = (self._layers[cat.id] || []).length;
      var chk   = self._checked[cat.id] ? ' checked' : '';
      var dim   = count === 0 ? ' lp-row--dim' : '';
      html +=
        '<div class="lp-row' + dim + '" data-id="' + cat.id + '" style="--lp-color:' + cat.color + '">' +
          '<label class="lp-row-label">' +
            '<input type="checkbox" class="lp-chk"' + chk + (count === 0 ? ' disabled' : '') + '>' +
            '<span class="lp-dot"></span>' +
            '<span class="lp-row-icon">' + cat.icon + '</span>' +
            '<span class="lp-row-text">' + cat.label + '</span>' +
            (count > 0
              ? '<span class="lp-count" style="color:' + cat.color + '">' + count + '</span>'
              : '<span class="lp-count lp-count--zero">—</span>') +
          '</label>' +
        '</div>';
    });

    this._bodyEl.innerHTML = html;

    // Bind events
    this._bodyEl.querySelectorAll('.lp-row').forEach(function(row) {
      var id = row.dataset.id;
      var cb = row.querySelector('.lp-chk');
      if (cb) cb.addEventListener('change', function(e){ self._onCheck(id, e.target.checked); });
    });
    self._applySpecialRowEnabledState();
  }

  // ── Toggle layer on map ───────────────────────────────────────────
  _onCheck(id, checked) {
    // ── Special layer handling ────────────────────────────────────
    var special = LayersPanel.SPECIAL_LAYERS.find(function(s){ return s.id === id; });
    if (special) {
      if (checked) {
        this._checked[id] = true;
        if (special.type === 'tile')    this._showTileLayer(special);
        if (special.type === 'iframe')  this._showMarineTraffic();
        if (special.type === 'flights') this._showFlightLayer();
      } else {
        delete this._checked[id];
        if (special.type === 'tile')    this._hideTileLayer(id);
        if (special.type === 'iframe')  this._hideMarineTraffic();
        if (special.type === 'flights') this._hideFlightLayer();
      }
      return;
    }

    // ── RSS dot layers ────────────────────────────────────────────
    var cat    = LayersPanel.CATEGORIES.find(function(c){ return c.id === id; });
    var points = this._layers[id] || [];
    if (!cat || !points.length) return;

    if (checked) {
      this._checked[id] = true;
      if (window.mapDots) window.mapDots.showLayer(
        { id: id, label: cat.label, color: cat.color, icon: cat.icon },
        points
      );
    } else {
      delete this._checked[id];
      if (window.mapDots) window.mapDots.hideLayer(id);
    }
  }

  // ── Tile layer: OpenSeaMap ────────────────────────────────────────
  _showTileLayer(def) {
    var map = window.mapDots && window.mapDots.map;
    if (!map) return;
    if (this._tileLayers[def.id]) return;
    this._tileLayers[def.id] = L.tileLayer(
      'https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png',
      { opacity: 0.85, attribution: '© <a href="https://www.openseamap.org">OpenSeaMap</a>' }
    ).addTo(map);
  }

  _hideTileLayer(id) {
    var map = window.mapDots && window.mapDots.map;
    if (!map || !this._tileLayers[id]) return;
    map.removeLayer(this._tileLayers[id]);
    delete this._tileLayers[id];
  }

  // ── MarineTraffic iframe PiP ──────────────────────────────────────
  _showMarineTraffic() {
    if (this._iframeEl) return;
    var self = this;
    var map  = window.mapDots && window.mapDots.map;

    var pip = document.createElement('div');
    pip.id        = 'mt-pip';
    pip.className = 'mt-pip';
    pip.innerHTML =
      '<div class="mt-pip-header">' +
        '<span class="mt-pip-title">🚢 MARINE TRAFFIC</span>' +
        '<span class="mt-pip-live">● LIVE</span>' +
        '<div class="mt-pip-actions">' +
          '<button class="mt-pip-btn mt-pip-resize" title="Resize">⤢</button>' +
          '<button class="mt-pip-btn mt-pip-close" title="Close">✕</button>' +
        '</div>' +
      '</div>' +
      '<div class="mt-pip-body">' +
        '<iframe id="mt-iframe" class="mt-iframe" frameborder="0" ' +
          'allow="geolocation" allowfullscreen></iframe>' +
        '<div class="mt-pip-fallback" style="display:none">' +
          '<p>MarineTraffic could not be embedded.</p>' +
          '<a href="https://www.marinetraffic.com" target="_blank" rel="noopener">Open MarineTraffic ↗</a>' +
        '</div>' +
      '</div>';

    document.body.appendChild(pip);
    this._iframeEl = pip;

    // Close button
    pip.querySelector('.mt-pip-close').addEventListener('click', function() {
      var cb = document.querySelector('#layers-panel [data-id="marine-traffic"] .lp-chk');
      if (cb) { cb.checked = false; }
      self._hideMarineTraffic();
      delete self._checked['marine-traffic'];
    });

    // Toggle: small ↔ fullscreen
    var isFullscreen = false;
    var resizeBtn = pip.querySelector('.mt-pip-resize');
    resizeBtn.addEventListener('click', function() {
      isFullscreen = !isFullscreen;
      pip.classList.toggle('mt-pip--fullscreen', isFullscreen);
      resizeBtn.textContent = isFullscreen ? '⤡' : '⤢';
      resizeBtn.title = isFullscreen ? 'Exit fullscreen' : 'Fullscreen';
      pip.querySelector('.mt-pip-header').style.cursor = isFullscreen ? 'default' : 'move';
    });

    // Make draggable
    self._makeDraggable(pip);

    // Load iframe and sync map
    self._syncMarineTraffic();
    if (map) {
      map.on('moveend zoomend', function() { self._syncMarineTraffic(); });
    }

    // Handle X-Frame-Options block
    var iframe = pip.querySelector('#mt-iframe');
    iframe.addEventListener('error', function() {
      pip.querySelector('.mt-iframe').style.display = 'none';
      pip.querySelector('.mt-pip-fallback').style.display = 'flex';
    });
  }

  _syncMarineTraffic() {
    var pip = this._iframeEl;
    if (!pip) return;
    var iframe = pip.querySelector('#mt-iframe');
    if (!iframe) return;

    var map    = window.mapDots && window.mapDots.map;
    var lat    = map ? map.getCenter().lat.toFixed(4) : 25;
    var lng    = map ? map.getCenter().lng.toFixed(4) : 55;
    var zoom   = map ? Math.min(map.getZoom(), 14) : 7;

    iframe.src =
      'https://www.marinetraffic.com/en/ais/embed/zoom:' + zoom +
      '/centery:' + lat +
      '/centerx:' + lng +
      '/maptype:4/shownames:false/mmsi:0/shipid:0/fleet:/fleet_id:/vtypes:/showmenu:/remember:false';
  }

  _hideMarineTraffic() {
    if (!this._iframeEl) return;
    var map = window.mapDots && window.mapDots.map;
    if (map) map.off('moveend zoomend');  // remove sync listener

    var iframe = this._iframeEl.querySelector('#mt-iframe');
    if (iframe) iframe.src = 'about:blank';  // stop network requests
    this._iframeEl.remove();
    this._iframeEl = null;
  }

  // ── Live Flight Layer – viewport-filtered, debounced re-render ──────────────
  // Full global dataset (~4300 ac) is cached server-side.
  // Client renders ONLY aircraft in the current map viewport (+20% pad).
  // Re-renders on pan/zoom (debounced 300ms) — keeps DOM count low (~50-200).
  // No expensive CSS filter — stroke outline only for performance.

  _showFlightLayer() {
    var self = this;
    this._flightMarkers    = [];
    this._flightAllStates  = [];   // full dataset from server
    this._flightAgeMs      = 0;
    this._flightLayerGrp   = L.layerGroup().addTo(window.mapDots.map);

    // Debounced re-render on map pan/zoom
    var _debounceTimer = null;
    this._flightMoveHandler = function() {
      clearTimeout(_debounceTimer);
      _debounceTimer = setTimeout(function() {
        if (self._flightAllStates.length) {
          self._renderFlights(self._flightAllStates, self._flightAgeMs);
        }
      }, 300);
    };
    window.mapDots.map.on('moveend zoomend', this._flightMoveHandler);

    this._fetchAndRenderFlights(true);
    this._flightTimer = setInterval(function() { self._fetchAndRenderFlights(false); }, 60000);
  }

  _hideFlightLayer() {
    if (this._flightTimer) { clearInterval(this._flightTimer); this._flightTimer = null; }
    var map = window.mapDots && window.mapDots.map;
    if (map && this._flightMoveHandler) {
      map.off('moveend zoomend', this._flightMoveHandler);
      this._flightMoveHandler = null;
    }
    this._clearFlightMarkers();
    if (this._flightLayerGrp) {
      try { map.removeLayer(this._flightLayerGrp); } catch(_) {}
      this._flightLayerGrp = null;
    }
    this._flightAllStates = [];
    this._updateFlightBadge('LIVE');
  }

  async _fetchAndRenderFlights(showSpinner) {
    if (showSpinner) this._updateFlightBadge('...');
    try {
      var resp = await fetch('/api/flights/all');
      if (!resp.ok) { this._updateFlightBadge('ERR'); return; }
      var data = await resp.json();
      if (data.loading) {
        this._updateFlightBadge('...');
        var self = this;
        setTimeout(function() { self._fetchAndRenderFlights(false); }, 5000);
        return;
      }
      // Store full dataset — viewport filter applied in _renderFlights
      this._flightAllStates = data.states || [];
      this._flightAgeMs     = data.ageMs  || 0;
      this._renderFlights(this._flightAllStates, this._flightAgeMs);
    } catch(e) {
      console.warn('[flights]', e.message);
      this._updateFlightBadge('ERR');
    }
  }

  _renderFlights(states, ageMs) {
    var self = this;
    var map  = window.mapDots && window.mapDots.map;
    if (!map || !this._flightLayerGrp) return;

    this._clearFlightMarkers();

    // ── Viewport filter: only render planes currently visible ────────────────
    // Pad bounds 30% so planes near the edge don't pop in/out while panning.
    var bounds  = map.getBounds().pad(0.3);
    var visible = [];
    for (var i = 0; i < states.length; i++) {
      var s = states[i];
      if (s[6] == null || s[5] == null) continue;
      if (bounds.contains([s[6], s[5]])) visible.push(s);
    }

    // Safety cap — 600 DOM elements max per render
    if (visible.length > 600) visible = visible.slice(0, 600);

    // Shared SVG path — nose points UP (north) at rotation 0
    var PLANE_PATH = 'M16,2 L14,13 L2,18 L14,16 L13,29 L16,27 L19,29 L18,16 L30,18 L18,13 Z';

    visible.forEach(function(s) {
      var lat      = s[6],   lng     = s[5];
      var altM     = s[7]   || s[13] || 0;
      var speedMs  = s[9]   || 0;
      var heading  = s[10]  || 0;
      var callsign = (s[1]  || s[0] || '').trim();
      var country  = s[2]   || '';
      var vRate    = s[11]  || 0;
      var altFt    = Math.round(altM * 3.281);
      var speedKts = Math.round(speedMs * 1.944);
      var rot      = Math.round(heading);

      // Altitude colour — same as FR24 convention
      var color = altM > 9000 ? '#55aaff'   // cruise  (blue)
                : altM > 3000 ? '#ffdd00'   // mid     (yellow)
                :               '#ff8800';  // low     (orange)

      // Inline SVG — NO filter:drop-shadow (too heavy at 600 elements).
      // Thick stroke provides the contrast halo instead.
      var svg =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="18" height="18"' +
        ' style="transform:rotate(' + rot + 'deg);transform-origin:center;overflow:visible;display:block">' +
        '<path d="' + PLANE_PATH + '"' +
        ' fill="' + color + '"' +
        ' stroke="#000" stroke-width="2" stroke-linejoin="round" paint-order="stroke"/>' +
        '</svg>';

      var icon = L.divIcon({
        html: svg, className: 'fl-plane-icon', iconSize: [18, 18], iconAnchor: [9, 9]
      });

      var trend  = vRate > 0.5 ? ' ↑' : vRate < -0.5 ? ' ↓' : '';
      var ageStr = ageMs < 60000 ? Math.round(ageMs / 1000) + 's ago'
                                 : Math.round(ageMs / 60000) + 'm ago';
      var popup =
        '<div class="fl-popup">' +
          '<div class="fl-popup-cs" style="color:' + color + '">' + (callsign || s[0]) + '</div>' +
          '<div class="fl-popup-row"><span>Country</span><span>' + country + '</span></div>' +
          '<div class="fl-popup-row"><span>Altitude</span><span>' + altFt.toLocaleString() + ' ft</span></div>' +
          '<div class="fl-popup-row"><span>Speed</span><span>' + speedKts + ' kts</span></div>' +
          '<div class="fl-popup-row"><span>Heading</span><span>' + rot + '°' + trend + '</span></div>' +
          '<div class="fl-popup-row"><span>Data age</span><span>' + ageStr + '</span></div>' +
        '</div>';

      var marker = L.marker([lat, lng], { icon: icon, interactive: true });
      marker.bindPopup(popup, { className: 'fl-popup-wrap', maxWidth: 220 });
      self._flightLayerGrp.addLayer(marker);
      self._flightMarkers.push(marker);
    });

    // Badge: visible / total
    var total = this._flightAllStates.length;
    this._updateFlightBadge(visible.length + (total > visible.length ? '/' + total : ''));
    console.log('[flights] rendered', visible.length, 'of', total, 'in viewport');
  }

  _clearFlightMarkers() {
    if (this._flightLayerGrp) this._flightLayerGrp.clearLayers();
    this._flightMarkers = [];
  }

  _updateFlightBadge(text) {
    var el = document.querySelector('#layers-panel [data-id="live-flights"] .lp-count');
    if (el) el.textContent = text;
  }

    // ── Simple drag for PiP window ────────────────────────────────────
  _makeDraggable(el) {
    var header = el.querySelector('.mt-pip-header');
    var startX, startY, startL, startT;
    header.addEventListener('mousedown', function(e) {
      if (e.target.tagName === 'BUTTON') return;
      startX = e.clientX; startY = e.clientY;
      startL = el.offsetLeft; startT = el.offsetTop;
      function onMove(e) {
        el.style.left   = (startL + e.clientX - startX) + 'px';
        el.style.top    = (startT + e.clientY - startY) + 'px';
        el.style.right  = 'auto';
        el.style.bottom = 'auto';
      }
      function onUp() {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      }
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  }

  // ── Auto-refresh ──────────────────────────────────────────────────
  _startRefresh() {
    var self = this;
    var sec  = (window.TOUCH_CONFIG && window.TOUCH_CONFIG.newsLayer &&
                window.TOUCH_CONFIG.newsLayer.refreshInterval) || 300;
    setInterval(function(){ self._fetchAll(false); }, sec * 1000);
  }

  /**
   * Re-draw checked news-intelligence dots. Safe after basemap switch / startup: MapDots.showLayer
   * now replaces stale layers. Call when dots might have been detached from the map without hideLayer().
   */
  reapplyCheckedNewsLayers() {
    var self = this;
    if (!window.mapDots || !window.mapDots.map) return;
    try {
      Object.keys(self._checked || {}).forEach(function(id) {
        if (LayersPanel.SPECIAL_LAYERS.some(function(s) { return s.id === id; })) return;
        var cat = LayersPanel.CATEGORIES.find(function(c) { return c.id === id; });
        var points = self._layers[id] || [];
        if (!cat || !points.length) return;
        window.mapDots.showLayer(
          { id: id, label: cat.label, color: cat.color, icon: cat.icon },
          points
        );
      });
    } catch (e) {
      console.warn('[LayersPanel] reapplyCheckedNewsLayers', e);
    }
  }
}

window.layersPanel = new LayersPanel();
window.newsPanel   = window.layersPanel;  // backward compat alias
