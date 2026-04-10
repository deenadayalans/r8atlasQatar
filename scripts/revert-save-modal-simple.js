/**
 * Revert Save-as-New-Scene to simple working version:
 * - Direct click listener on #pm-save-btn (no body delegation)
 * - Modal only, no overlay; high z-index so it appears on top
 */
const fs = require('fs');
const path = require('path');
const appPath = path.join(__dirname, '..', 'src', 'js', 'app.js');
let js = fs.readFileSync(appPath, 'utf8');

// 1) Remove delegated handler; restore direct listener
const delegated = `    // ── Save as New Scene (delegated so it works when panel is inside Scene tab) ──
    document.body.addEventListener('click', (e) => {
      if (e.target.id === 'pm-save-btn' || e.target.closest('#pm-save-btn')) {
        e.preventDefault();
        if (window.app && typeof window.app._pmShowSaveModal === 'function') window.app._pmShowSaveModal.call(window.app, null);
      }
    });`;
const direct = `    // ── Save as New Scene ────────────────────────────────────────────────
    const pmSaveBtn = document.getElementById('pm-save-btn');
    if (pmSaveBtn) {
      const appRef = this;
      pmSaveBtn.addEventListener('click', () => { appRef._pmShowSaveModal(null); });
    }`;
js = js.replace(delegated, direct);

// 2) Simplify _pmShowSaveModal: no overlay, just modal with high z-index, centered
const oldModal = `  _pmShowSaveModal(existingMeta) {
    const existingModal = document.getElementById('pm-save-modal');
    const existingOverlay = document.getElementById('pm-save-overlay');
    if (existingModal) existingModal.remove();
    if (existingOverlay) existingOverlay.remove();

    const overlay = document.createElement('div');
    overlay.id = 'pm-save-overlay';
    overlay.className = 'sm-save-overlay';
    overlay.setAttribute('aria-hidden', 'true');
    document.body.appendChild(overlay);

    const modal = document.createElement('div');
    modal.id = 'pm-save-modal';
    modal.className = 'sm-save-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-labelledby', 'pm-save-title');
    modal.innerHTML =
      '<div id="pm-save-title" class="sm-save-title">' + (existingMeta ? 'Save As Copy' : 'New Scene Name') + '</div>' +
      '<input id="pm-save-name" class="sm-save-input" placeholder="Scene name…" autocomplete="off" value="' +
        (existingMeta ? (existingMeta.name || '') + ' copy' : '') + '">' +
      '<div class="sm-save-btns">' +
        '<button id="pm-save-modal-cancel" class="sm-save-btn sm-save-btn--cancel">Cancel</button>' +
        '<button id="pm-save-modal-ok"     class="sm-save-btn sm-save-btn--ok">Save</button>' +
      '</div>';
    document.body.appendChild(modal);

    const modalWidth = 280;
    const modalHeight = 150;
    const top = Math.max(40, (window.innerHeight - modalHeight) / 2);
    const left = Math.max(20, (window.innerWidth - modalWidth) / 2);
    modal.style.top = top + 'px';
    modal.style.left = left + 'px';
    modal.querySelector('#pm-save-name').focus();
    modal.querySelector('#pm-save-name').select();

    const doSave = async () => {
      const name = (modal.querySelector('#pm-save-name').value || '').trim();
      if (!name) { modal.querySelector('#pm-save-name').focus(); return; }
      const _o = document.getElementById('pm-save-overlay'); if (_o) _o.remove(); modal.remove();
      const sm = window.storyManager;
      if (!sm) return;
      const btn = document.getElementById('pm-save-btn');
      if (btn) btn.textContent = 'Saving…';
      const story = await sm.captureState(name);
      if (btn) btn.textContent = 'Save as New Scene…';
      if (story) {
        this._pmClearEditing();
        this._pmRefresh();
        if (window.countryHighlight?._populateStories) window.countryHighlight._populateStories();
        sm.clearDraft();
        this._pmRenderDraftMarkers();
        this._pmShowResetPrompt(name);
      }
    };

    modal.querySelector('#pm-save-modal-cancel').addEventListener('click', () => { const _o = document.getElementById('pm-save-overlay'); if (_o) _o.remove(); modal.remove(); });
    modal.querySelector('#pm-save-modal-ok').addEventListener('click', doSave);
    modal.querySelector('#pm-save-name').addEventListener('keydown', e => {
      if (e.key === 'Enter') doSave();
      if (e.key === 'Escape') { const _o = document.getElementById('pm-save-overlay'); if (_o) _o.remove(); modal.remove(); }
    });
    setTimeout(() => {
      document.addEventListener('mousedown', function outside(e) {
        const _o = document.getElementById('pm-save-overlay'); if (_o && (e.target === _o || !modal.contains(e.target))) { _o.remove(); modal.remove(); document.removeEventListener('mousedown', outside); }
      });
    }, 100);
  }`;

const newModal = `  _pmShowSaveModal(existingMeta) {
    const existingModal = document.getElementById('pm-save-modal');
    if (existingModal) existingModal.remove();

    const modal = document.createElement('div');
    modal.id = 'pm-save-modal';
    modal.className = 'sm-save-modal';
    modal.innerHTML =
      '<div class="sm-save-title">' + (existingMeta ? 'Save As Copy' : 'New Scene Name') + '</div>' +
      '<input id="pm-save-name" class="sm-save-input" placeholder="Scene name…" autocomplete="off" value="' +
        (existingMeta ? (existingMeta.name || '') + ' copy' : '') + '">' +
      '<div class="sm-save-btns">' +
        '<button id="pm-save-modal-cancel" class="sm-save-btn sm-save-btn--cancel">Cancel</button>' +
        '<button id="pm-save-modal-ok" class="sm-save-btn sm-save-btn--ok">Save</button>' +
      '</div>';
    document.body.appendChild(modal);

    var modalWidth = 280;
    var modalHeight = 150;
    var top = Math.max(40, (window.innerHeight - modalHeight) / 2);
    var left = Math.max(20, (window.innerWidth - modalWidth) / 2);
    modal.style.position = 'fixed';
    modal.style.zIndex = '100002';
    modal.style.top = top + 'px';
    modal.style.left = left + 'px';
    modal.querySelector('#pm-save-name').focus();
    modal.querySelector('#pm-save-name').select();

    var self = this;
    function doSave() {
      var name = (modal.querySelector('#pm-save-name').value || '').trim();
      if (!name) { modal.querySelector('#pm-save-name').focus(); return; }
      modal.remove();
      var sm = window.storyManager;
      if (!sm) return;
      var btn = document.getElementById('pm-save-btn');
      if (btn) btn.textContent = 'Saving…';
      sm.captureState(name).then(function(story) {
        if (btn) btn.textContent = 'Save as New Scene…';
        if (story) {
          self._pmClearEditing();
          self._pmRefresh();
          if (window.countryHighlight && window.countryHighlight._populateStories) window.countryHighlight._populateStories();
          sm.clearDraft();
          self._pmRenderDraftMarkers();
          self._pmShowResetPrompt(name);
        }
      });
    }

    modal.querySelector('#pm-save-modal-cancel').addEventListener('click', function() { modal.remove(); });
    modal.querySelector('#pm-save-modal-ok').addEventListener('click', doSave);
    modal.querySelector('#pm-save-name').addEventListener('keydown', function(e) {
      if (e.key === 'Enter') doSave();
      if (e.key === 'Escape') modal.remove();
    });
    setTimeout(function() {
      document.addEventListener('mousedown', function outside(e) {
        if (!modal.parentNode) return;
        if (!modal.contains(e.target)) { modal.remove(); document.removeEventListener('mousedown', outside); }
      });
    }, 100);
  }`;

js = js.replace(oldModal, newModal);
fs.writeFileSync(appPath, js);
console.log('Reverted to simple Save modal (direct listener, no overlay).');
process.exit(0);
