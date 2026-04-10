const fs = require('fs');
const path = require('path');

const repoRoot = path.join(__dirname, '..');
const mainCss = path.join(repoRoot, 'src', 'css', 'main.css');
const appJs = path.join(repoRoot, 'src', 'js', 'app.js');

// 1) Append save modal CSS to main.css (above scene panel z-index)
const modalCss = `

/* ── Save-as-new-scene modal (above Scene panel) ─────────────────────────── */
.sm-save-modal,
#pm-save-modal {
  position:   fixed;
  z-index:    10002;
  background: #fff;
  border:     1.5px solid #111;
  padding:    14px 16px;
  min-width:  260px;
  box-shadow: 0 6px 24px rgba(0,0,0,0.2);
  font-family: Arial, sans-serif;
}
.sm-save-title {
  font-size: 12px; font-weight: 700; margin-bottom: 8px; color: #111;
}
.sm-save-input {
  width: 100%; padding: 8px 10px; margin-bottom: 10px;
  border: 1.5px solid #ccc; font-size: 13px; box-sizing: border-box;
}
.sm-save-input:focus { border-color: #111; outline: none; }
.sm-save-btns { display: flex; gap: 8px; justify-content: flex-end; }
.sm-save-btn {
  padding: 6px 14px; font-size: 11px; font-weight: 700; cursor: pointer;
  border: 1.5px solid #111;
}
.sm-save-btn--cancel { background: #fff; color: #555; border-color: #ccc; }
.sm-save-btn--cancel:hover { background: #f0f0f0; }
.sm-save-btn--ok    { background: #111; color: #fff; }
.sm-save-btn--ok:hover { background: #333; }
`;

if (fs.existsSync(mainCss)) {
  let css = fs.readFileSync(mainCss, 'utf8');
  if (!css.includes('sm-save-modal') || !css.includes('z-index:    10002')) {
    fs.appendFileSync(mainCss, modalCss);
    console.log('Appended save modal CSS to main.css');
  } else {
    console.log('Save modal CSS already present');
  }
} else {
  console.log('main.css not found at', mainCss);
}

// 2) In app.js, make _pmShowSaveModal position modal in viewport center so it's always visible
let js = fs.readFileSync(appJs, 'utf8');
const oldPositioning = `    const saveBtn = document.getElementById('pm-save-btn');
    if (saveBtn) {
      const rect = saveBtn.getBoundingClientRect();
      modal.style.top  = (rect.bottom + 4) + 'px';
      modal.style.left = rect.left + 'px';
    }
    document.body.appendChild(modal);`;
const newPositioning = `    document.body.appendChild(modal);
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
    modal.style.left = left + 'px';`;

if (js.includes(oldPositioning)) {
  js = js.replace(oldPositioning, newPositioning);
  fs.writeFileSync(appJs, js);
  console.log('Updated modal positioning in app.js');
} else if (!js.includes('modal.style.top = top +')) {
  console.log('Could not find exact positioning block; modal CSS alone may fix visibility.');
} else {
  console.log('Modal positioning already updated');
}
console.log('Done.');
