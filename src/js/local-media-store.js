/**
 * Browser-only media library (IndexedDB). Files never upload to the server.
 * Used together with server /api/media when a writable media/ folder is unavailable.
 */
(function () {
  'use strict';

  const DB_NAME = 'touch_local_media';
  const DB_VER = 1;
  const STORE = 'files';

  function openDb() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, DB_VER);
      req.onerror = function () { reject(req.error); };
      req.onsuccess = function () { resolve(req.result); };
      req.onupgradeneeded = function (e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'id' });
        }
      };
    });
  }

  function addFile(file) {
    if (!file) return Promise.reject(new Error('No file'));
    return openDb().then(function (db) {
      var id = 'lm_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 12);
      var mime = String(file.type || '');
      var kind = null;
      if (mime.indexOf('image/') === 0) kind = 'image';
      else if (mime.indexOf('video/') === 0) kind = 'video';
      if (!kind) throw new Error('Only image or video files are supported');
      var rec = {
        id: id,
        name: file.name || (kind === 'image' ? 'image' : 'video'),
        kind: kind,
        mime: mime,
        size: file.size || 0,
        addedAt: Date.now(),
        blob: file
      };
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, 'readwrite');
        tx.oncomplete = function () { resolve({ id: rec.id, name: rec.name, kind: rec.kind }); };
        tx.onerror = function () { reject(tx.error); };
        tx.objectStore(STORE).put(rec);
      });
    });
  }

  function listMeta() {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var out = [];
        var tx = db.transaction(STORE, 'readonly');
        var rq = tx.objectStore(STORE).openCursor();
        rq.onsuccess = function (e) {
          var c = e.target.result;
          if (c) {
            var v = c.value;
            out.push({
              id: v.id,
              name: v.name,
              displayName: v.displayName,
              kind: v.kind,
              size: v.size,
              addedAt: v.addedAt
            });
            c.continue();
          } else {
            out.sort(function (a, b) { return (a.addedAt || 0) - (b.addedAt || 0); });
            resolve(out);
          }
        };
        rq.onerror = function () { reject(rq.error); };
      });
    });
  }

  function getBlob(id) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, 'readonly');
        var rq = tx.objectStore(STORE).get(id);
        rq.onsuccess = function () {
          var v = rq.result;
          resolve(v && v.blob ? v.blob : null);
        };
        rq.onerror = function () { reject(rq.error); };
      });
    });
  }

  function remove(id) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, 'readwrite');
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
        tx.objectStore(STORE).delete(id);
      });
    });
  }

  /** Toolbar / list label only; original `name` stays as imported filename. */
  function updateDisplayName(id, displayName) {
    if (!id) return Promise.reject(new Error('No id'));
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, 'readwrite');
        var store = tx.objectStore(STORE);
        var gr = store.get(id);
        var rejected = false;
        gr.onerror = function () { reject(gr.error); };
        gr.onsuccess = function () {
          var rec = gr.result;
          if (!rec) {
            rejected = true;
            reject(new Error('Not found'));
            return;
          }
          var d = String(displayName == null ? '' : displayName).trim();
          var orig = String(rec.name || '');
          if (!d || d === orig) {
            delete rec.displayName;
          } else {
            rec.displayName = d.slice(0, 200);
          }
          store.put(rec);
        };
        tx.onerror = function () { reject(tx.error); };
        tx.oncomplete = function () {
          if (!rejected) resolve();
        };
      });
    });
  }

  window.touchLocalMediaStore = {
    isAvailable: function () { return typeof indexedDB !== 'undefined'; },
    addFile: addFile,
    listMeta: listMeta,
    getBlob: getBlob,
    remove: remove,
    updateDisplayName: updateDisplayName
  };
})();
