// ===== DYNAMIC MEDIA MANAGER =====
// Server + IndexedDB library; toolbar caps, order, visibility in localStorage.

const TOUCH_MEDIA_TOOLBAR_VIS_LS = 'touch_media_toolbar_visible';
const TOUCH_MEDIA_TOOLBAR_ORDER_LS = 'touch_media_toolbar_order';
const MAX_TOOLBAR_MEDIA = 10;

class MediaManager {
  constructor() {
    this.mediaFiles = { images: [], clips: [] };
    this.watchInterval = null;
    this.isInitialized = false;
    this._managerPanelWired = false;
    this._i18nMediaPanelBound = false;
    this._dragKey = null;

    window.logger && window.logger.log('📁 MediaManager initialized', 'media');
  }

  stableKey(file) {
    if (!file) return '';
    if (file.isLocal && file.localId) return 'local:' + String(file.localId);
    if (file.path) return 'srv:' + String(file.path);
    return '';
  }

  getAllCatalogKeys() {
    const keys = [];
    const si = (this.mediaFiles.images || []).slice().sort((a, b) => a.number - b.number);
    const sc = (this.mediaFiles.clips || []).slice().sort((a, b) => a.number - b.number);
    si.forEach((f) => {
      const k = this.stableKey(f);
      if (k) keys.push(k);
    });
    sc.forEach((f) => {
      const k = this.stableKey(f);
      if (k) keys.push(k);
    });
    return keys;
  }

  _catalogByStableKey() {
    const map = Object.create(null);
    (this.mediaFiles.images || []).forEach((f) => {
      const k = this.stableKey(f);
      if (k) map[k] = { file: f, mediaType: 'image' };
    });
    (this.mediaFiles.clips || []).forEach((f) => {
      const k = this.stableKey(f);
      if (k) map[k] = { file: f, mediaType: 'video' };
    });
    return map;
  }

  _loadToolbarVisibilityMap() {
    try {
      const raw = localStorage.getItem(TOUCH_MEDIA_TOOLBAR_VIS_LS);
      const o = raw ? JSON.parse(raw) : null;
      return o && typeof o === 'object' ? o : {};
    } catch (_) {
      return {};
    }
  }

  _saveToolbarVisibilityMap(map) {
    try {
      localStorage.setItem(TOUCH_MEDIA_TOOLBAR_VIS_LS, JSON.stringify(map || {}));
    } catch (_) {}
  }

  _loadOrder() {
    try {
      const raw = localStorage.getItem(TOUCH_MEDIA_TOOLBAR_ORDER_LS);
      const a = raw ? JSON.parse(raw) : null;
      return Array.isArray(a) ? a.map(String) : [];
    } catch (_) {
      return [];
    }
  }

  _saveOrder(arr) {
    try {
      localStorage.setItem(TOUCH_MEDIA_TOOLBAR_ORDER_LS, JSON.stringify(arr || []));
    } catch (_) {}
  }

  _mergeOrder(savedOrder, catalogKeys) {
    const seen = new Set();
    const out = [];
    (savedOrder || []).forEach((k) => {
      const ks = String(k);
      if (catalogKeys.includes(ks) && !seen.has(ks)) {
        out.push(ks);
        seen.add(ks);
      }
    });
    catalogKeys.forEach((k) => {
      if (!seen.has(k)) {
        out.push(k);
        seen.add(k);
      }
    });
    return out;
  }

  /**
   * After scan: merge order, prune map, seed defaults, clamp to max 10 "on".
   */
  syncPersistenceAfterScan() {
    const catalogKeys = this.getAllCatalogKeys();
    const order = this._mergeOrder(this._loadOrder(), catalogKeys);
    this._saveOrder(order);

    const m = this._loadToolbarVisibilityMap();
    let changed = false;

    Object.keys(m).forEach((k) => {
      if (!catalogKeys.includes(k)) {
        delete m[k];
        changed = true;
      }
    });

    if (catalogKeys.length === 0) {
      if (changed) this._saveToolbarVisibilityMap(m);
      return;
    }

    if (Object.keys(m).length === 0) {
      order.forEach((k, i) => {
        m[k] = i < MAX_TOOLBAR_MEDIA;
      });
      changed = true;
    } else {
      let trueCount = catalogKeys.filter((k) => m[k] === true).length;
      catalogKeys.forEach((k) => {
        if (!Object.prototype.hasOwnProperty.call(m, k)) {
          m[k] = trueCount < MAX_TOOLBAR_MEDIA;
          if (m[k]) trueCount++;
          changed = true;
        }
      });
    }

    let onInOrder = order.filter((k) => catalogKeys.includes(k) && m[k] === true);
    if (onInOrder.length > MAX_TOOLBAR_MEDIA) {
      onInOrder.slice(MAX_TOOLBAR_MEDIA).forEach((k) => {
        m[k] = false;
        changed = true;
      });
    }

    if (changed) this._saveToolbarVisibilityMap(m);
  }

  isToolbarVisible(key) {
    if (!key) return false;
    const m = this._loadToolbarVisibilityMap();
    if (!Object.prototype.hasOwnProperty.call(m, key)) return false;
    return !!m[key];
  }

  _countVisibleExcluding(key) {
    const m = this._loadToolbarVisibilityMap();
    const keys = this.getAllCatalogKeys();
    let n = 0;
    keys.forEach((k) => {
      if (k === key) return;
      if (m[k] === true) n++;
    });
    return n;
  }

  _setLimitWarning(show, message) {
    const el = document.getElementById('touch-media-mgr-limit-warn');
    if (!el) return;
    if (show) {
      el.hidden = false;
      el.textContent = message || '';
      el.setAttribute('role', 'alert');
    } else {
      el.hidden = true;
      el.textContent = '';
      el.removeAttribute('role');
    }
  }

  _limitWarnMessage() {
    try {
      const i = window.TOUCH_I18N;
      if (i && typeof i.t === 'function') return i.t('mediaMgrLimitTen');
    } catch (_) {}
    return 'At most 10 items can show on the toolbar. Hide another item (eye) first, then turn this one on.';
  }

  setToolbarVisible(key, visible) {
    if (!key) return;
    const m = this._loadToolbarVisibilityMap();
    const wasOn = m[key] === true;

    if (visible) {
      if (!wasOn && this._countVisibleExcluding(key) >= MAX_TOOLBAR_MEDIA) {
        this._setLimitWarning(true, this._limitWarnMessage());
        this.renderMediaManagerPanel();
        return;
      }
    } else {
      this._setLimitWarning(false);
    }

    m[key] = !!visible;
    this._saveToolbarVisibilityMap(m);
    this._setLimitWarning(false);
    this.generateMediaButtons();
    this.renderMediaManagerPanel();
  }

  _reorderKeys(dragKey, dropKey) {
    if (!dragKey || !dropKey || dragKey === dropKey) return;
    const catalogKeys = this.getAllCatalogKeys();
    let order = this._mergeOrder(this._loadOrder(), catalogKeys);
    const di = order.indexOf(dragKey);
    const ti = order.indexOf(dropKey);
    if (di < 0 || ti < 0) return;
    order.splice(di, 1);
    order.splice(ti, 0, dragKey);
    this._saveOrder(order);
    this.generateMediaButtons();
    this.renderMediaManagerPanel();
  }

  _mimeToKind(mime, name) {
    const m = String(mime || '').toLowerCase();
    const n = String(name || '').toLowerCase();
    if (m.startsWith('image/')) return 'image';
    if (m.startsWith('video/')) return 'video';
    if (/\.(png|jpe?g|gif|webp)$/i.test(n)) return 'image';
    if (/\.(mp4|webm|mov)$/i.test(n)) return 'video';
    return null;
  }

  /**
   * File System Access API: Chromium-based browsers on HTTPS or localhost.
   * Imports a copy into IndexedDB (same as Browse); does not watch the folder.
   */
  _directoryPickerSupported() {
    return !!(
      window.isSecureContext &&
      typeof window.showDirectoryPicker === 'function'
    );
  }

  _dirPickerUnsupportedMessage() {
    try {
      const i = window.TOUCH_I18N;
      if (i && typeof i.t === 'function') return i.t('mediaMgrDirPickerUnsupported');
    } catch (_) {}
    return 'Folder import needs a supported browser (for example Chrome or Edge) and a secure page (HTTPS or localhost).';
  }

  async _importLocalFilesArray(files) {
    if (!files || !files.length) return 0;
    if (!this._localMediaEnabled()) {
      this._setLimitWarning(true, this._browseNeedsIdbMessage());
      return 0;
    }
    this._setLimitWarning(false);
    const maxB = this._maxLocalBytes();
    let ok = 0;
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (!f || this._mimeToKind(f.type, f.name) == null) continue;
      if (f.size > maxB) {
        console.warn('[MediaManager] skip (too large):', f.name);
        continue;
      }
      try {
        await window.touchLocalMediaStore.addFile(f);
        ok++;
      } catch (err) {
        console.warn('[MediaManager] add:', err);
      }
    }
    if (ok) await this.refreshPanel();
    return ok;
  }

  async addFromManagerBrowse(fileList) {
    if (!fileList || !fileList.length) return;
    const arr = [];
    for (let i = 0; i < fileList.length; i++) arr.push(fileList[i]);
    await this._importLocalFilesArray(arr);
  }

  /** Top-level files only (not subfolders). */
  async addFromManagerDirectoryPick() {
    if (!this._directoryPickerSupported()) {
      this._setLimitWarning(true, this._dirPickerUnsupportedMessage());
      return;
    }
    if (!this._localMediaEnabled()) {
      this._setLimitWarning(true, this._browseNeedsIdbMessage());
      return;
    }
    let dirHandle;
    try {
      dirHandle = await window.showDirectoryPicker({ mode: 'read' });
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      console.warn('[MediaManager] showDirectoryPicker:', e);
      this._setLimitWarning(true, this._dirPickerUnsupportedMessage());
      return;
    }
    const collected = [];
    try {
      for await (const entry of dirHandle.values()) {
        if (entry.kind !== 'file') continue;
        try {
          const file = await entry.getFile();
          collected.push(file);
        } catch (err) {
          console.warn('[MediaManager] folder file:', err);
        }
      }
    } catch (e) {
      console.warn('[MediaManager] read directory:', e);
      this._setLimitWarning(true, this._dirPickerUnsupportedMessage());
      return;
    }
    if (!collected.length) {
      try {
        const i = window.TOUCH_I18N;
        const msg = i && typeof i.t === 'function' ? i.t('mediaMgrDirPickerEmpty') : '';
        this._setLimitWarning(true, msg || 'No supported image or video files in the top level of that folder.');
      } catch (_) {
        this._setLimitWarning(true, 'No supported image or video files in the top level of that folder.');
      }
      return;
    }
    this._setLimitWarning(false);
    const n = await this._importLocalFilesArray(collected);
    if (!n && collected.length) {
      try {
        const i = window.TOUCH_I18N;
        const msg = i && typeof i.t === 'function' ? i.t('mediaMgrDirPickerNoMatch') : '';
        this._setLimitWarning(true, msg || 'No supported image or video files were imported from that folder.');
      } catch (_) {
        this._setLimitWarning(true, 'No supported image or video files were imported from that folder.');
      }
    }
  }

  _browseNeedsIdbMessage() {
    try {
      const i = window.TOUCH_I18N;
      if (i && typeof i.t === 'function') return i.t('mediaMgrNeedIndexedDb');
    } catch (_) {}
    return 'Browser storage (IndexedDB) is required to add files. Enable it or use another browser.';
  }

  async refreshPanel() {
    await this.scanMediaFiles();
    this.syncPersistenceAfterScan();
    this.generateMediaButtons();
    this.renderMediaManagerPanel();
  }

  _eyeSvg(open) {
    if (open) {
      return (
        '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false">' +
        '<path d="M12 5C6.5 5 2.1 8.4 1 12c1.1 3.6 5.5 7 11 7s9.9-3.4 11-7c-1.1-3.6-5.5-7-11-7zm0 12c-2.8 0-5-2.2-5-5s2.2-5 5-5 5 2.2 5 5-2.2 5-5 5zm0-8.2A3.2 3.2 0 1 0 12 15.2 3.2 3.2 0 0 0 12 8.8z" fill="currentColor"/>' +
        '</svg>'
      );
    }
    return (
      '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false">' +
      '<path d="M2.7 3.9 1.3 5.3l3.1 3.1C2.9 9.5 1.6 10.9 1 12c1.1 3.6 5.5 7 11 7 2.1 0 4-.5 5.7-1.4l4 4 1.4-1.4L2.7 3.9zm9.3 13.1c-2.8 0-5-2.2-5-5 0-.7.1-1.3.4-1.9l2.1 2.1a3.2 3.2 0 0 0 4.3 4.3l1.7 1.7c-.9.5-2 .8-3.5.8zm0-10c5.5 0 9.9 3.4 11 7-.4 1.3-1.4 2.7-2.8 3.8L18.7 16c.8-1 .3-2.7-.7-3.7s-2.7-1.5-3.7-.7L11.8 9.1c.1 0 .1-.1.2-.1z" fill="currentColor"/>' +
      '</svg>'
    );
  }

  renderMediaManagerPanel() {
    const root = document.getElementById('touch-media-mgr-list');
    if (!root) return;
    const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    const Mt = (k, fb) => {
      try {
        const i = window.TOUCH_I18N;
        if (i && typeof i.t === 'function') {
          const v = i.t(k);
          if (v != null && String(v) !== '') return String(v);
        }
      } catch (_) {}
      return fb;
    };

    const catalogKeys = this.getAllCatalogKeys();
    const order = this._mergeOrder(this._loadOrder(), catalogKeys);
    const byKey = this._catalogByStableKey();
    const rows = [];

    const showTitle = Mt('mediaMgrShowOnToolbar', 'Show on toolbar');
    const hideTitle = Mt('mediaMgrHideFromToolbar', 'Hide from toolbar');
    const dragLbl = Mt('mediaMgrDragReorder', 'Drag to reorder');
    const dblRenameHint = Mt('mediaMgrDoubleClickRename', 'Double-click to rename');

    order.forEach((key) => {
      const ent = byKey[key];
      if (!ent) return;
      const f = ent.file;
      const vis = this.isToolbarVisible(key);
      const disp = this._mediaDisplayLabel(f);
      const hasCustom = !!(f.isLocal && f.displayName && String(f.displayName).trim() !== '');
      const nameTitle = hasCustom ? (Mt('mediaMgrOriginalFile', 'Original file') + ': ' + f.name) : f.name;
      const rmLocal = f.isLocal && f.localId
        ? '<button type="button" class="touch-media-mgr-remove" data-local-remove="' + esc(f.localId) + '" title="' + esc(Mt('mediaMgrRemoveDevice', 'Remove from this device')) + '">×</button>'
        : '';
      const nameSpanOpen = f.isLocal && f.localId
        ? '<span class="touch-media-mgr-name touch-media-mgr-name--dbl-rename" title="' + esc(nameTitle + ' — ' + dblRenameHint) + '" data-local-rename-id="' + esc(f.localId) + '">'
        : '<span class="touch-media-mgr-name" title="' + esc(nameTitle) + '">';

      rows.push(
        '<div class="touch-media-mgr-row" role="listitem" data-stable-key="' + esc(key) + '">' +
          '<span class="touch-media-mgr-drag-hdl" draggable="true" role="button" tabindex="0" title="' + esc(dragLbl) + '" aria-label="' + esc(dragLbl) + '" data-drag-handle="1">⋮⋮</span>' +
          '<button type="button" class="touch-media-mgr-eye scene-story-tree-scene-btn scene-story-tree-scene-btn--eye' + (vis ? ' is-on' : '') + '" data-eye-key="' + esc(key) + '" title="' + esc(vis ? hideTitle : showTitle) + '" aria-pressed="' + (vis ? 'true' : 'false') + '">' +
            this._eyeSvg(vis) +
          '</button>' +
          '<div class="touch-media-mgr-row-main">' +
            '<div class="touch-media-mgr-title-line">' +
              nameSpanOpen + esc(disp) + '</span>' +
            '</div>' +
          '</div>' +
          rmLocal +
        '</div>'
      );
    });

    if (!rows.length) {
      root.innerHTML = '<p class="touch-media-mgr-empty">' + esc(Mt('mediaMgrEmptyList', 'No media yet. Browse files below.')) + '</p>';
    } else {
      root.innerHTML = rows.join('');
    }

    const self = this;
    root.querySelectorAll('[data-eye-key]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        const k = btn.getAttribute('data-eye-key');
        if (!k) return;
        self.setToolbarVisible(k, !self.isToolbarVisible(k));
      });
    });

    root.querySelectorAll('[data-local-remove]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        const id = btn.getAttribute('data-local-remove');
        if (id) self._removeLocalMedia(id);
      });
    });

    if (!root.dataset.mediaRenameDblDeleg) {
      root.dataset.mediaRenameDblDeleg = '1';
      root.addEventListener('dblclick', (ev) => {
        if (ev.target.closest && ev.target.closest('.touch-media-mgr-rename-edit')) return;
        const nameEl = ev.target.closest && ev.target.closest('.touch-media-mgr-name[data-local-rename-id]');
        if (!nameEl || !root.contains(nameEl)) return;
        ev.preventDefault();
        ev.stopPropagation();
        const id = nameEl.getAttribute('data-local-rename-id');
        const row = nameEl.closest('.touch-media-mgr-row');
        if (id && row) self._beginLocalMediaRename(row, id);
      });
    }

    this._bindMediaListDrag(root);
  }

  _bindMediaListDrag(root) {
    const self = this;
    root.querySelectorAll('.touch-media-mgr-row').forEach((row) => {
      const handle = row.querySelector('.touch-media-mgr-drag-hdl');
      if (!handle) return;
      /*
       * Drag must start on the handle element itself. <button draggable> / row drag from button
       * is unreliable across browsers; a draggable <span> grip matches Story Manager behavior.
       */
      handle.addEventListener('dragstart', (e) => {
        const k = row.getAttribute('data-stable-key');
        self._dragKey = k;
        try {
          e.dataTransfer.setData('text/plain', k || '');
          e.dataTransfer.effectAllowed = 'move';
        } catch (_) {}
        row.classList.add('touch-media-mgr-row--dragging');
        try {
          const r = row.getBoundingClientRect();
          if (e.dataTransfer && typeof e.dataTransfer.setDragImage === 'function') {
            e.dataTransfer.setDragImage(row, Math.min(24, r.width / 4), r.height / 2);
          }
        } catch (_) {}
      });
      handle.addEventListener('dragend', () => {
        row.classList.remove('touch-media-mgr-row--dragging');
        self._dragKey = null;
      });
      row.addEventListener('dragenter', (e) => {
        e.preventDefault();
      });
      row.addEventListener('dragover', (e) => {
        e.preventDefault();
        try { e.dataTransfer.dropEffect = 'move'; } catch (_) {}
      });
      row.addEventListener('drop', (e) => {
        e.preventDefault();
        const dropKey = row.getAttribute('data-stable-key');
        let dragKey = self._dragKey;
        try {
          if (!dragKey && e.dataTransfer) dragKey = e.dataTransfer.getData('text/plain');
        } catch (_) {}
        if (dragKey && dropKey) self._reorderKeys(dragKey, dropKey);
      });
    });
  }

  _wireMediaManagerPanel() {
    if (this._managerPanelWired) return;
    const input = document.getElementById('touch-media-mgr-file-input');
    const refreshBtn = document.getElementById('touch-media-mgr-refresh');
    const dirBtn = document.getElementById('touch-media-mgr-dir-btn');
    if (!input && !refreshBtn && !dirBtn) return;
    this._managerPanelWired = true;
    const self = this;
    if (input) {
      input.addEventListener('change', function () {
        const files = input.files;
        if (files && files.length) self.addFromManagerBrowse(files).catch(() => {});
        input.value = '';
      });
    }
    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => {
        self.refreshPanel().catch((err) => console.warn('[MediaManager] refreshPanel', err));
      });
    }
    if (dirBtn) {
      if (!self._directoryPickerSupported()) {
        dirBtn.hidden = true;
      } else {
        dirBtn.hidden = false;
        dirBtn.addEventListener('click', () => {
          self.addFromManagerDirectoryPick().catch((err) => console.warn('[MediaManager] directory pick', err));
        });
      }
    }
  }

  _localMediaEnabled() {
    const m = window.TOUCH_CONFIG && window.TOUCH_CONFIG.media;
    if (m && m.enableLocalLibrary === false) return false;
    return !!(window.touchLocalMediaStore && typeof window.touchLocalMediaStore.isAvailable === 'function' && window.touchLocalMediaStore.isAvailable());
  }

  _maxLocalBytes() {
    const m = window.TOUCH_CONFIG && window.TOUCH_CONFIG.media;
    const n = m && m.localMaxFileBytes != null ? parseInt(m.localMaxFileBytes, 10) : NaN;
    if (Number.isFinite(n) && n > 0) return n;
    return 200 * 1024 * 1024;
  }

  _normalizeMediaToolbarDom(toolRow) {
    const p = toolRow.parentElement;
    if (p && p.classList.contains('media-toolbar-wrap')) {
      const grid = p.parentNode;
      const addRow = p.querySelector('.media-local-add-row');
      if (addRow) addRow.remove();
      if (grid) {
        grid.insertBefore(toolRow, p);
      }
      p.remove();
    }
    toolRow.classList.add('media-toolbar-row');
  }

  _labelMaxChars() {
    const m = window.TOUCH_CONFIG && window.TOUCH_CONFIG.media;
    const n = m && m.buttonLabelMaxChars != null ? parseInt(m.buttonLabelMaxChars, 10) : NaN;
    if (Number.isFinite(n) && n >= 2 && n <= 24) return n;
    return 5;
  }

  _shortMediaLabel(fileName) {
    const maxLen = this._labelMaxChars();
    let n = String(fileName || '').trim();
    if (!n) return '·';
    const dot = n.lastIndexOf('.');
    const base = dot > 0 ? n.slice(0, dot) : n;
    if (base.length <= maxLen) return base;
    return base.slice(0, maxLen) + '…';
  }

  /** Label for list + toolbar: custom name for local library items, else file name. */
  _mediaDisplayLabel(file) {
    if (!file) return '';
    if (file.displayName != null && String(file.displayName).trim() !== '') {
      return String(file.displayName).trim();
    }
    return String(file.name || '');
  }

  _findLocalFileById(localId) {
    if (!localId) return null;
    const all = (this.mediaFiles.images || []).concat(this.mediaFiles.clips || []);
    for (let i = 0; i < all.length; i++) {
      const f = all[i];
      if (f.isLocal && f.localId === localId) return f;
    }
    return null;
  }

  async _renameLocalMediaSubmit(localId, value) {
    if (document.body.classList.contains('mode-onair')) return;
    if (!localId || !window.touchLocalMediaStore || typeof window.touchLocalMediaStore.updateDisplayName !== 'function') {
      return;
    }
    try {
      await window.touchLocalMediaStore.updateDisplayName(localId, value);
      await this.refreshPanel();
    } catch (e) {
      console.warn('[MediaManager] rename local media:', e);
    }
  }

  _beginLocalMediaRename(row, localId) {
    const self = this;
    if (!row || !localId) return;
    if (document.body.classList.contains('mode-onair')) return;
    const file = this._findLocalFileById(localId);
    if (!file) return;
    const wrap = row.querySelector('.touch-media-mgr-title-line');
    if (!wrap || wrap.querySelector('.touch-media-mgr-rename-edit')) return;

    const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    const Mt = (k, fb) => {
      try {
        const i = window.TOUCH_I18N;
        if (i && typeof i.t === 'function') {
          const v = i.t(k);
          if (v != null && String(v) !== '') return String(v);
        }
      } catch (_) {}
      return fb;
    };

    const cur = this._mediaDisplayLabel(file);
    const inputLbl = Mt('mediaMgrRenameInput', 'Toolbar label — Enter to save, Escape to cancel');
    wrap.innerHTML =
      '<div class="touch-media-mgr-rename-edit">' +
      '<input type="text" class="touch-media-mgr-rename-input" maxlength="200" value="' + esc(cur) + '" aria-label="' + esc(inputLbl) + '" />' +
      '</div>';

    const input = wrap.querySelector('.touch-media-mgr-rename-input');
    if (!input) return;

    let finished = false;
    const cleanup = () => {
      finished = true;
      input.removeEventListener('blur', onBlur);
    };
    const onBlur = () => {
      requestAnimationFrame(() => {
        if (finished) return;
        if (!row.isConnected || !wrap.querySelector('.touch-media-mgr-rename-input')) return;
        cleanup();
        self.renderMediaManagerPanel();
      });
    };
    input.addEventListener('blur', onBlur);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        cleanup();
        self._renameLocalMediaSubmit(localId, input.value);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        cleanup();
        self.renderMediaManagerPanel();
      }
    });
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  }

  async _removeLocalMedia(localId) {
    if (document.body.classList.contains('mode-onair')) return;
    if (!localId || !window.touchLocalMediaStore) return;
    try {
      const k = 'local:' + String(localId);
      await window.touchLocalMediaStore.remove(localId);
      const m = this._loadToolbarVisibilityMap();
      delete m[k];
      this._saveToolbarVisibilityMap(m);
      const ord = this._loadOrder().filter((x) => x !== k);
      this._saveOrder(ord);
      await this.refreshPanel();
    } catch (e) {
      console.warn('[MediaManager] remove local media:', e);
    }
  }

  async initialize() {
    if (this.isInitialized) {
      window.logger && window.logger.log('📁 MediaManager already initialized', 'media');
      return;
    }

    window.logger && window.logger.log('🔄 Initializing MediaManager...', 'media');

    try {
      await this.scanMediaFiles();
      window.logger && window.logger.log('✅ File scanning completed', 'media');
      this.syncPersistenceAfterScan();

      this.generateMediaButtons();
      window.logger && window.logger.log('✅ Media buttons generated', 'media');

      this.startFileWatcher();
      window.logger && window.logger.log('✅ File watcher started', 'media');

      this.isInitialized = true;
      this._wireMediaManagerPanel();
      if (!this._i18nMediaPanelBound && window.TOUCH_I18N && typeof window.TOUCH_I18N.onChange === 'function') {
        this._i18nMediaPanelBound = true;
        window.TOUCH_I18N.onChange(() => { this.renderMediaManagerPanel(); });
      }
      this.renderMediaManagerPanel();
      window.logger && window.logger.log('✅ MediaManager initialized successfully', 'media');
    } catch (error) {
      console.error('❌ MediaManager initialization failed:', error);
      throw error;
    }
  }

  async scanMediaFiles() {
    window.logger && window.logger.log('📁 Scanning for media files...', 'media');
    this.mediaFiles = { images: [], clips: [] };

    try {
      const res = await fetch('/api/media');
      if (res.ok) {
        const data = await res.json();
        (data.images || []).forEach((f, i) => {
          this.mediaFiles.images.push({
            name: f.name,
            path: f.path,
            number: i + 1,
            id: 'img' + (i + 1),
            isLocal: false
          });
        });
        (data.clips || []).forEach((f, i) => {
          this.mediaFiles.clips.push({
            name: f.name,
            path: f.path,
            number: i + 1,
            id: 'vid' + (i + 1),
            isLocal: false
          });
        });
      }
    } catch (e) {
      console.warn('[MediaManager] /api/media failed:', e);
    }

    if (this._localMediaEnabled()) {
      try {
        const metas = await window.touchLocalMediaStore.listMeta();
        let li = 0;
        let lv = 0;
        metas.forEach((meta) => {
          if (meta.kind === 'image') {
            li++;
            const ent = {
              name: meta.name,
              path: null,
              localId: meta.id,
              number: li,
              id: 'limg' + li,
              isLocal: true
            };
            if (meta.displayName != null && String(meta.displayName).trim() !== '') {
              ent.displayName = String(meta.displayName).trim();
            }
            this.mediaFiles.images.push(ent);
          } else if (meta.kind === 'video') {
            lv++;
            const ent = {
              name: meta.name,
              path: null,
              localId: meta.id,
              number: lv,
              id: 'lvid' + lv,
              isLocal: true
            };
            if (meta.displayName != null && String(meta.displayName).trim() !== '') {
              ent.displayName = String(meta.displayName).trim();
            }
            this.mediaFiles.clips.push(ent);
          }
        });
      } catch (e) {
        console.warn('[MediaManager] local media list failed:', e);
      }
    }

    window.logger && window.logger.log(
      '📊 Found ' + this.mediaFiles.images.length + ' images, ' +
      this.mediaFiles.clips.length + ' clips', 'media'
    );
  }

  extractNumberFromFilename(filename) {
    const match = filename.match(/_(\d+)\./);
    return match ? parseInt(match[1]) : 1;
  }

  generateMediaButtons() {
    window.logger && window.logger.log('🔄 Generating media buttons...', 'media');

    const mediaSection = this.findMediaSection();
    if (!mediaSection) {
      console.error('❌ Media section not found');
      return;
    }

    let toolRow = mediaSection.querySelector('.tool-row');
    if (!toolRow) {
      window.logger.error('media', '❌ Tool row not found in media section');
      return;
    }

    this._normalizeMediaToolbarDom(toolRow);

    toolRow.innerHTML = '';
    delete toolRow.dataset.mediaButtonsGenerated;

    this.syncPersistenceAfterScan();

    const m = this._loadToolbarVisibilityMap();
    const order = this._mergeOrder(this._loadOrder(), this.getAllCatalogKeys());
    const byKey = this._catalogByStableKey();
    const toRender = [];

    order.forEach((key) => {
      if (!byKey[key] || m[key] !== true) return;
      if (toRender.length >= MAX_TOOLBAR_MEDIA) return;
      toRender.push(byKey[key]);
    });

    this._mediaToolRow = toolRow;

    toRender.forEach((ent) => {
      const f = ent.file;
      const type = ent.mediaType;
      const el = this.createMediaButton(f, type, f.number, f.isLocal);
      toolRow.appendChild(el);
      window.logger && window.logger.log(`✅ Added ${type} button: ${f.name}`, 'media');
    });

    toolRow.dataset.mediaButtonsGenerated = 'true';
    window.logger && window.logger.log(`✅ Toolbar media buttons: ${toRender.length}`, 'media');
  }

  findMediaSection() {
    const singleColumn = document.querySelector('.single-column-grid');
    if (singleColumn) {
      window.logger && window.logger.log('✅ Found single-column-grid', 'media');
      return singleColumn;
    }

    const allSections = document.querySelectorAll('.toolbar-section');
    for (const section of allSections) {
      const title = section.querySelector('.section-title');
      if (title && title.textContent.includes('📺 Media')) {
        return section;
      }
    }
    return null;
  }

  createMediaButton(file, type, number, isLocal) {
    const playBtn = document.createElement('button');
    playBtn.className = 'tool-btn media-btn';
    playBtn.id = file.id;
    const localTag = isLocal ? ' · this device' : '';
    const label = this._mediaDisplayLabel(file);
    const origSuffix =
      isLocal && file.name && label !== String(file.name) ? ` (${file.name})` : '';
    playBtn.title = `${label}${origSuffix} (${type})${localTag}`;
    playBtn.textContent = this._shortMediaLabel(label);

    const mediaHandler = async () => {
      if (window.simpleMediaOverlay && window.simpleMediaOverlay.isOperationInProgress) {
        return;
      }

      if (window.currentActiveMediaButton === playBtn &&
          window.simpleMediaOverlay && window.simpleMediaOverlay.isVisible) {
        window.simpleMediaOverlay.hide();
        playBtn.classList.remove('active');
        window.currentActiveMediaButton = null;
        return;
      }

      window.currentActiveMediaButton = playBtn;

      const row = this._mediaToolRow;
      if (row) {
        row.querySelectorAll('.tool-btn.media-btn').forEach((btn) => {
          if (btn !== playBtn) btn.classList.remove('active');
        });
      } else {
        document.querySelectorAll('.tool-btn').forEach((btn) => {
          if (btn !== playBtn && btn.id && (btn.id.startsWith('img') || btn.id.startsWith('vid') || btn.id.startsWith('limg') || btn.id.startsWith('lvid'))) {
            btn.classList.remove('active');
          }
        });
      }

      playBtn.classList.add('active');

      let playSrc = file.path;
      if (file.isLocal && file.localId && window.touchLocalMediaStore) {
        try {
          const blob = await window.touchLocalMediaStore.getBlob(file.localId);
          if (!blob) throw new Error('Missing blob');
          const url = URL.createObjectURL(blob);
          if (window.simpleMediaOverlay && typeof window.simpleMediaOverlay.setActiveBlobUrl === 'function') {
            window.simpleMediaOverlay.setActiveBlobUrl(url);
          }
          playSrc = url;
        } catch (err) {
          console.warn('[MediaManager] local media:', err);
          return;
        }
      }

      if (window.app && window.app.showMediaFullscreen) {
        await window.app.showMediaFullscreen(type, playSrc);
      }
    };

    playBtn.addEventListener('touchstart', (e) => {
      e.preventDefault();
      e.stopPropagation();
      mediaHandler();
    }, { passive: false });

    playBtn.onclick = (e) => {
      e.preventDefault();
      mediaHandler();
    };

    return playBtn;
  }

  startFileWatcher() {
    if (this.watchInterval) clearInterval(this.watchInterval);
    window.logger && window.logger.log('👀 File watcher disabled for stable UI', 'media');
  }

  stopFileWatcher() {
    if (this.watchInterval) {
      clearInterval(this.watchInterval);
      this.watchInterval = null;
    }
  }

  async refresh() {
    window.logger && window.logger.log('🔄 Manual refresh triggered...', 'media');
    await this.refreshPanel();
  }

  getMediaCount() {
    return {
      images: this.mediaFiles.images.length,
      clips: this.mediaFiles.clips.length,
      total: this.mediaFiles.images.length + this.mediaFiles.clips.length
    };
  }

  getAllMedia() {
    return this.mediaFiles;
  }
}

window.MediaManager = MediaManager;

if (typeof window !== 'undefined') {
  window.mediaManager = new MediaManager();

  document.addEventListener('DOMContentLoaded', () => {
    setTimeout(() => {
      const p = window.mediaManager.initialize();
      if (p && typeof p.catch === 'function') {
        p.catch((err) => console.error('[MediaManager] initialize failed:', err));
      }
    }, 100);
  });

  window.logger && window.logger.log('📁 MediaManager ready', 'media');
}
