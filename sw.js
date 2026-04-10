// Service Worker — app shell + local tile cache for smooth zoom (second time loads from cache)
//
// Mapbox (*.mapbox.com) is NOT intercepted: Mapbox GL issues many parallel requests; cache-first SW
// handling + empty 503 fallbacks caused slow loads and black tiles. The browser + Mapbox handle HTTP cache.

const CACHE_NAME           = 'touch-v137-no-mb-sw-cache';
const TILE_CACHE_NAME      = 'touch-tiles-v1';
const TILE_CACHE_MAX       = 200;   // external tile hosts (non-Mapbox)
const TILE_LOCAL_CACHE_NAME = 'touch-tiles-local-v1';  // /tiles/ from our server
const TILE_LOCAL_CACHE_MAX  = 4000;  // keep last ~4k tiles so repeat zoom/pan is instant
const TILE_LOCAL_EVICT     = 800;   // evict this many when over limit
const MAPBOX_DAILY_CACHE_PREFIX = 'touch-mapbox-daily-'; // legacy; cleared on activate

// Only list files that are guaranteed to exist.
// Media files are cached on-demand by the fetch handler below.
const APP_URLS = [
  '/',
  '/index.html',
  '/src/css/main.css',
  '/src/css/toolbar.css',
  '/src/js/app.js',
  '/src/js/modules/story-manager.js',
  '/src/js/simple-media.js',
];

// Hosts whose responses we should tile-cache
const TILE_HOSTS = [
  'server.arcgisonline.com',
  'basemaps.cartocdn.com',
  // Do not list api.mapbox.com — Mapbox GL must use the network without SW tile caching (see header).
  'a.basemaps.cartocdn.com',
  'b.basemaps.cartocdn.com',
  'c.basemaps.cartocdn.com',
  'd.basemaps.cartocdn.com',
];

function isTileRequest(url) {
  return TILE_HOSTS.some(function(h) { return url.hostname.includes(h); });
}

// Install each URL individually so one missing file cannot block the whole install
self.addEventListener('install', function(event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function(cache) {
      return Promise.all(
        APP_URLS.map(function(url) {
          return cache.add(url).catch(function(err) {
            console.warn('[sw] failed to cache ' + url + ':', err);
          });
        })
      );
    }).then(function() {
      return self.skipWaiting();
    })
  );
});

// Activate — delete old caches and claim all clients immediately
self.addEventListener('activate', function(event) {
  event.waitUntil(
    caches.keys().then(function(names) {
      return Promise.all(names.map(function(n) {
        if (n === CACHE_NAME || n === TILE_CACHE_NAME || n === TILE_LOCAL_CACHE_NAME) return Promise.resolve();
        if (n.indexOf(MAPBOX_DAILY_CACHE_PREFIX) === 0) return caches.delete(n);
        return caches.delete(n);
      }));
    }).then(function() { return self.clients.claim(); })
  );
});

// Fetch
self.addEventListener('fetch', function(event) {
  var url = new URL(event.request.url);

  // Local tile proxy (/tiles/dark|light|sat|ref/z/x/y) — cache-first so second zoom is instant
  if (url.pathname.startsWith('/tiles/') && event.request.method === 'GET') {
    event.respondWith(
      caches.open(TILE_LOCAL_CACHE_NAME).then(function(cache) {
        return cache.match(event.request).then(function(cached) {
          if (cached) return cached;
          return fetch(event.request).then(function(response) {
            if (response && response.ok) {
              var clone = response.clone();
              cache.put(event.request, clone).then(function() {
                cache.keys().then(function(keys) {
                  if (keys.length > TILE_LOCAL_CACHE_MAX) {
                    keys.slice(0, TILE_LOCAL_EVICT).forEach(function(k) { cache.delete(k); });
                  }
                });
              });
            }
            return response;
          }).catch(function() {
            return caches.match(event.request);
          });
        });
      })
    );
    return;
  }

  // Map tiles: cache-first, network-fallback
  if (isTileRequest(url)) {
    event.respondWith(
      caches.open(TILE_CACHE_NAME).then(function(cache) {
        return cache.match(event.request).then(function(cached) {
          if (cached) return cached;
          return fetch(event.request).then(function(response) {
            if (response.ok) {
              var clone = response.clone();
              cache.put(event.request, clone).then(function() {
                cache.keys().then(function(keys) {
                  if (keys.length > TILE_CACHE_MAX) {
                    keys.slice(0, 200).forEach(function(k) { cache.delete(k); });
                  }
                });
              });
            }
            return response;
          }).catch(function() {
            return cached || new Response('', { status: 503 });
          });
        });
      })
    );
    return;
  }

  // Media files: cache-first, network-fallback (cached on demand)
  if (url.pathname.startsWith('/media/') ||
      /\.(png|jpg|jpeg|mp4|webp)$/.test(url.pathname)) {
    event.respondWith(
      caches.match(event.request).then(function(cached) {
        if (cached) return cached;
        return fetch(event.request).then(function(response) {
          if (response.ok) {
            caches.open(CACHE_NAME).then(function(c) { c.put(event.request, response.clone()); });
          }
          return response;
        });
      })
    );
    return;
  }

  // HTML: cache-first
  if (url.pathname === '/' || url.pathname === '/index.html') {
    event.respondWith(
      caches.match(event.request).then(function(cached) {
        return cached || fetch(event.request);
      })
    );
    return;
  }

  // JS/CSS app shell: network-first so updates always load, cache as fallback
  if (APP_URLS.indexOf(url.pathname) !== -1) {
    event.respondWith(
      fetch(event.request).then(function(response) {
        if (response.ok) {
          var clone = response.clone();
          caches.open(CACHE_NAME).then(function(c) { c.put(event.request, clone); });
        }
        return response;
      }).catch(function() {
        return caches.match(event.request);
      })
    );
  }
});

console.log('[sw] tile-caching service worker loaded');
