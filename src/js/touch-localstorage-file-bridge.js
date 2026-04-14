/**
 * Persists all keys starting with `touch_` to assets/touch-app-state.json via the server
 * instead of the browser localStorage. Non-touch keys still use real localStorage.
 *
 * Loads synchronously on first access (GET /api/project/touch-app-state) so config.js and
 * inline scripts see the same data shape as before. Saves are debounced PUTs.
 */
(function () {
  var LS = window.localStorage;
  if (!LS || LS.__touchFileBridgeInstalled) return;
  var proto = Storage.prototype;
  var origGet = proto.getItem;
  var origSet = proto.setItem;
  var origRemove = proto.removeItem;
  var origClear = proto.clear;
  var origKey = proto.key;

  var mem = Object.create(null);
  var hydrated = false;
  var saveTimer = null;
  var savePending = false;

  function isTouchKey(k) {
    return String(k || '').indexOf('touch_') === 0;
  }

  function hydrateSync() {
    if (hydrated) return;
    try {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', '/api/project/touch-app-state', false);
      xhr.send(null);
      if (xhr.status === 200) {
        var j = JSON.parse(xhr.responseText || '{}');
        var ent = j.entries && typeof j.entries === 'object' ? j.entries : {};
        Object.keys(ent).forEach(function (k) {
          if (isTouchKey(k) && ent[k] != null) mem[k] = String(ent[k]);
        });
      }
    } catch (e) {
      /* offline or static server without API */
    }
    migrateNativeTouchKeysIntoMem();
    hydrated = true;
  }

  function migrateNativeTouchKeysIntoMem() {
    var keys = [];
    try {
      var n = LS.length;
      for (var i = 0; i < n; i++) {
        var k = origKey.call(LS, i);
        if (k && isTouchKey(k)) keys.push(k);
      }
    } catch (e0) {
      return;
    }
    var added = false;
    for (var j = 0; j < keys.length; j++) {
      var key = keys[j];
      try {
        if (!Object.prototype.hasOwnProperty.call(mem, key)) {
          var v = origGet.call(LS, key);
          if (v != null) {
            mem[key] = String(v);
            added = true;
          }
        }
        origRemove.call(LS, key);
      } catch (e1) {
        /* ignore */
      }
    }
    if (added) scheduleFlush();
  }

  function flushToServer() {
    savePending = false;
    try {
      var xhr = new XMLHttpRequest();
      xhr.open('PUT', '/api/project/touch-app-state', false);
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.send(JSON.stringify({ version: 1, entries: mem }));
    } catch (e) {
      /* retry on next setItem */
    }
  }

  function scheduleFlush() {
    savePending = true;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      saveTimer = null;
      if (savePending) flushToServer();
    }, 400);
  }

  proto.getItem = function (key) {
    if (this === LS && isTouchKey(key)) {
      if (!hydrated) hydrateSync();
      return Object.prototype.hasOwnProperty.call(mem, key) ? mem[key] : null;
    }
    return origGet.call(this, key);
  };

  proto.setItem = function (key, value) {
    if (this === LS && isTouchKey(key)) {
      if (!hydrated) hydrateSync();
      mem[key] = String(value);
      scheduleFlush();
      return;
    }
    return origSet.call(this, key, value);
  };

  proto.removeItem = function (key) {
    if (this === LS && isTouchKey(key)) {
      if (!hydrated) hydrateSync();
      delete mem[key];
      scheduleFlush();
      return;
    }
    return origRemove.call(this, key);
  };

  proto.clear = function () {
    if (this === LS) {
      if (!hydrated) hydrateSync();
      Object.keys(mem).forEach(function (k) {
        delete mem[k];
      });
      try {
        var keys = [];
        var n2 = LS.length;
        for (var i2 = 0; i2 < n2; i2++) {
          var kk = origKey.call(LS, i2);
          if (kk && isTouchKey(kk)) keys.push(kk);
        }
        keys.forEach(function (k) {
          try {
            origRemove.call(LS, k);
          } catch (eR) {
            /* ignore */
          }
        });
      } catch (eC) {
        /* ignore */
      }
      scheduleFlush();
      return;
    }
    return origClear.call(this);
  };

  try {
    window.addEventListener('beforeunload', function () {
      if (savePending) {
        if (saveTimer) clearTimeout(saveTimer);
        flushToServer();
      }
    });
  } catch (eBu) {
    /* ignore */
  }

  LS.__touchFileBridgeInstalled = true;
  window.__TOUCH_FILE_LS_BRIDGE__ = true;
})();
