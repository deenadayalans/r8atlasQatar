/**
 * Fix "Save as New Scene" modal so it always appears:
 * 1. Use delegated click so the button works whenever/wherever it is in the DOM
 * 2. Show modal centered with a full-screen dark overlay so it's unmissable
 */
const fs = require('fs');
const path = require('path');
const repoRoot = path.join(__dirname, '..');
const appJs = path.join(repoRoot, 'src', 'js', 'app.js');
const mainCss = path.join(repoRoot, 'src', 'css', 'main.css');

let js = fs.readFileSync(appJs, 'utf8');

// 1) Replace the direct pm-save-btn listener with a delegated one (so it works even if button was not in DOM at init)
const oldSaveHandler = `    // ── Save as New Scene ────────────────────────────────────────────────
    document.getElementById('pm-save-btn')?.addEventListener('click', () => {
      this._pmShowSaveModal(null);
    });`;
const newSaveHandler = `    // ── Save as New Scene (delegated so it works when panel is inside Scene tab) ──
    document.body.addEventListener('click', (e) => {
      if (e.target.id === 'pm-save-btn' || e.target.closest('#pm-save-btn')) {
        e.preventDefault();
        if (window.app && typeof window.app._pmShowSaveModal === 'function') window.app._pmShowSaveModal.call(window.app, null);
      }
    });`;
if (js.includes("e.target.closest('#pm-save-btn')")) {
  console.log('Delegated Save handler already present');
} else {
  js = js.replace(oldSaveHandler, newSaveHandler);
  console.log('Added delegated Save as New Scene handler');
}

// 2) Replace _pmShowSaveModal body: add overlay, center modal, max z-index
const oldModalStart = `  _pmShowSaveModal(existingMeta) {
    const existingModal = document.getElementById('pm-save-modal');
    if (existingModal) { existingModal.remove(); return; }

    const modal = document.createElement('div');
    modal.id = 'pm-save-modal';
    modal.className = 'sm-save-modal';
    modal.innerHTML =
      '<div class="sm-save-title">' + (existingMeta ? 'Save As Copy' : 'New Scene Name') + '</div>' +
      '<input id="pm-save-name" class="sm-save-input" placeholder="Scene name…" autocomplete="off" value="' +
        (existingMeta ? existingMeta.name + ' copy' : '') + '">' +
      '<div class="sm-save-btns">' +
        '<button id="pm-save-modal-cancel" class="sm-save-btn sm-save-btn--cancel">Cancel</button>' +
        '<button id="pm-save-modal-ok"     class="sm-save-btn sm-save-btn--ok">Save</button>' +
      '</div>';

    document.body.appendChild(modal);
    const modalWidth = 260;
    const modalHeight = 140;
    let top = 80;
    let left = Math.max(20, (window.innerWidth - modalWidth) / 2);
    const saveBtn = document.getElementById('pm-save-btn');
    if (saveBtn) {
      const rect = saveBtn.getBoundingClientRect();
      left = rect.left;
      top = rect.bottom + 4;
      if (left + modalWidth > window.innerWidth - 20) left = window.innerWidth - modalWidth - 20;
      if (left < 20) left = 20;
      if (top + modalHeight > window.innerHeight - 20) top = window.innerHeight - modalHeight - 20;
      if (top < 20) top = 20;
    } else {
      top = Math.max(80, (window.innerHeight - modalHeight) / 2);
    }
    modal.style.top = top + 'px';
    modal.style.left = left + 'px';
    modal.querySelector('#pm-save-name').focus();
    modal.querySelector('#pm-save-name').select();`;

const newModalStart = `  _pmShowSaveModal(existingMeta) {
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
    modal.querySelector('#pm-save-name').select();`;

if (js.includes('pm-save-overlay')) {
  console.log('Overlay + center modal already present');
} else {
  js = js.replace(oldModalStart, newModalStart);
  console.log('Updated modal: overlay + centered');
}

// 3) Remove overlay when closing: doSave, Cancel, outside click, Escape
js = js.replace(
  "if (!name) { modal.querySelector('#pm-save-name').focus(); return; }\n      modal.remove();",
  "if (!name) { modal.querySelector('#pm-save-name').focus(); return; }\n      const _o = document.getElementById('pm-save-overlay'); if (_o) _o.remove(); modal.remove();"
);
js = js.replace(
  "modal.querySelector('#pm-save-modal-cancel').addEventListener('click', () => modal.remove());",
  "modal.querySelector('#pm-save-modal-cancel').addEventListener('click', () => { const _o = document.getElementById('pm-save-overlay'); if (_o) _o.remove(); modal.remove(); });"
);
js = js.replace(
  "if (e.key === 'Escape') modal.remove();",
  "if (e.key === 'Escape') { const _o = document.getElementById('pm-save-overlay'); if (_o) _o.remove(); modal.remove(); }"
);
js = js.replace(
  "if (!modal.contains(e.target)) { modal.remove(); document.removeEventListener('mousedown', outside); }",
  "const _o = document.getElementById('pm-save-overlay'); if (_o && (e.target === _o || !modal.contains(e.target))) { _o.remove(); modal.remove(); document.removeEventListener('mousedown', outside); }"
);

fs.writeFileSync(appJs, js);

// 5) Add overlay and higher z-index to CSS
let css = fs.readFileSync(mainCss, 'utf8');
if (!css.includes('sm-save-overlay')) {
  const overlayCss = `

/* Full-screen overlay for Save Scene modal (so it always appears on top) */
.sm-save-overlay,
#pm-save-overlay {
  position:   fixed;
  top:        0;
  left:       0;
  right:      0;
  bottom:     0;
  background: rgba(0,0,0,0.5);
  z-index:    99998;
}
.sm-save-modal,
#pm-save-modal {
  z-index:    99999 !important;
}
`;
  fs.appendFileSync(mainCss, overlayCss);
  console.log('Added overlay CSS');
} else {
  console.log('Overlay CSS already present');
}

console.log('Done.');
process.exit(0);
