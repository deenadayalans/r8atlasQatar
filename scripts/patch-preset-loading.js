const fs = require('fs');
const path = require('path');
const appPath = path.join(__dirname, '..', 'src', 'js', 'app.js');
let s = fs.readFileSync(appPath, 'utf8');

// 1) In switchTo, add _pmRefresh when switching to presets tab
const switchToOld = `    const switchTo = (tabName) => {
      scenePanel.querySelectorAll('.scene-tab').forEach(t => t.classList.remove('scene-tab--active'));
      scenePanel.querySelectorAll('.scene-tab-pane').forEach(p => p.classList.remove('scene-tab-pane--active'));
      const tabBtn = scenePanel.querySelector('.scene-tab[data-tab="' + tabName + '"]');
      const pane = scenePanel.querySelector('.scene-tab-pane[data-pane="' + tabName + '"]');
      if (tabBtn) tabBtn.classList.add('scene-tab--active');
      if (pane) pane.classList.add('scene-tab-pane--active');
    };`;
const switchToNew = `    const switchTo = (tabName) => {
      scenePanel.querySelectorAll('.scene-tab').forEach(t => t.classList.remove('scene-tab--active'));
      scenePanel.querySelectorAll('.scene-tab-pane').forEach(p => p.classList.remove('scene-tab-pane--active'));
      const tabBtn = scenePanel.querySelector('.scene-tab[data-tab="' + tabName + '"]');
      const pane = scenePanel.querySelector('.scene-tab-pane[data-pane="' + tabName + '"]');
      if (tabBtn) tabBtn.classList.add('scene-tab--active');
      if (pane) pane.classList.add('scene-tab-pane--active');
      if (tabName === 'presets' && typeof this._pmRefresh === 'function') this._pmRefresh();
    };`;
if (s.includes("if (tabName === 'presets' && typeof this._pmRefresh")) {
  console.log('switchTo already patched');
} else {
  s = s.replace(switchToOld, switchToNew);
  console.log('Patched switchTo');
}

// 2) _pmRefresh: add error handling and replace Loading on failure
const pmRefreshOld = `  async _pmRefresh() {
    const sm = window.storyManager;
    if (!sm) return;
    let list  = sm.getList();  if (!list.length)  list  = await sm.loadList();
    let slots = sm.getSlots(); if (!slots.length) slots = await sm.loadSlots();
    await sm.loadHomeDefault();
    this._pmRenderSlots(slots, list);
    this._pmRenderLibrary(list, slots);
    this._pmRenderDraftMarkers();
    this._refreshSlotIndicators(this._pmEditingId ? null : undefined);
  }`;
const pmRefreshNew = `  async _pmRefresh() {
    const container = document.getElementById('pm-scenes');
    const sm = window.storyManager;
    if (!sm) {
      if (container) container.innerHTML = '<span class="pm-no-scenes">Presets unavailable (StoryManager not ready).</span>';
      return;
    }
    try {
      let list  = sm.getList();  if (!list.length)  list  = await sm.loadList();
      let slots = sm.getSlots(); if (!slots.length) slots = await sm.loadSlots();
      await sm.loadHomeDefault();
      this._pmRenderSlots(slots, list);
      this._pmRenderLibrary(list, slots);
      this._pmRenderDraftMarkers();
      this._refreshSlotIndicators(this._pmEditingId ? null : undefined);
    } catch (e) {
      console.warn('[PresetManager] refresh failed:', e);
      if (container) container.innerHTML = '<span class="pm-no-scenes">Could not load scenes. Is the server running?</span>';
    }
  }`;
if (s.includes('Could not load scenes. Is the server running?')) {
  console.log('_pmRefresh already patched');
} else {
  s = s.replace(pmRefreshOld, pmRefreshNew);
  console.log('Patched _pmRefresh');
}

fs.writeFileSync(appPath, s);
console.log('Done.');
