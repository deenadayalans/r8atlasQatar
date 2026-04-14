/**
 * Traffic & city planning markers (`tp-*`): modular left column.
 * Monochrome SVGs under assets/traffic-planning/. Vertical stack: each category has
 * `.touch-traffic-planning__tabs` (category control) above `.touch-traffic-planning__pages` (icon grid).
 */
(function (global) {
  /** @type {{ id: string, label: string, svg: string }[]} */
  const MARKERS = [
    { id: 'tp-signal', label: 'Traffic signal', svg: 'assets/traffic-planning/tp-signal.svg' },
    { id: 'tp-stop', label: 'Stop', svg: 'assets/traffic-planning/tp-stop.svg' },
    { id: 'tp-yield', label: 'Yield', svg: 'assets/traffic-planning/tp-yield.svg' },
    { id: 'tp-oneway', label: 'One-way', svg: 'assets/traffic-planning/tp-oneway.svg' },
    { id: 'tp-merge', label: 'Merge', svg: 'assets/traffic-planning/tp-merge.svg' },
    { id: 'tp-roundabout', label: 'Roundabout', svg: 'assets/traffic-planning/tp-roundabout.svg' },
    { id: 'tp-detour', label: 'Detour', svg: 'assets/traffic-planning/tp-detour.svg' },
    { id: 'tp-roadclosed', label: 'Road closed', svg: 'assets/traffic-planning/tp-roadclosed.svg' },
    { id: 'tp-speedlimit', label: 'Speed limit', svg: 'assets/traffic-planning/tp-speedlimit.svg' },
    { id: 'tp-workzone', label: 'Work zone', svg: 'assets/traffic-planning/tp-workzone.svg' },
    { id: 'tp-construction', label: 'Construction', svg: 'assets/traffic-planning/tp-construction.svg' },
    { id: 'tp-corridor', label: 'Lane / corridor', svg: 'assets/traffic-planning/tp-corridor.svg' },
    { id: 'tp-parking', label: 'Parking', svg: 'assets/traffic-planning/tp-parking.svg' },
    { id: 'tp-transit', label: 'Transit hub', svg: 'assets/traffic-planning/tp-transit.svg' },
    { id: 'tp-rail', label: 'Rail / train', svg: 'assets/traffic-planning/tp-rail.svg' },
    { id: 'tp-ped', label: 'Pedestrian / crossing', svg: 'assets/traffic-planning/tp-ped.svg' },
    { id: 'tp-cycle', label: 'Bike / micro-mobility', svg: 'assets/traffic-planning/tp-cycle.svg' },
    { id: 'tp-bridge', label: 'Bridge', svg: 'assets/traffic-planning/tp-bridge.svg' },
    { id: 'tp-tunnel', label: 'Tunnel', svg: 'assets/traffic-planning/tp-tunnel.svg' },
    { id: 'tp-fuel', label: 'Fuel / services', svg: 'assets/traffic-planning/tp-fuel.svg' },
    { id: 'tp-restarea', label: 'Rest area', svg: 'assets/traffic-planning/tp-restarea.svg' },
    { id: 'tp-airfield', label: 'Airfield / runway', svg: 'assets/traffic-planning/tp-airfield.svg' },
    { id: 'tp-incident', label: 'Incident / hazard', svg: 'assets/traffic-planning/tp-incident.svg' },
    { id: 'tp-fire', label: 'Fire', svg: 'assets/traffic-planning/tp-fire.svg' },
    { id: 'tp-flood', label: 'Flood / water', svg: 'assets/traffic-planning/tp-flood.svg' },
    { id: 'tp-ice', label: 'Ice / snow', svg: 'assets/traffic-planning/tp-ice.svg' },
    { id: 'tp-animal', label: 'Animal crossing', svg: 'assets/traffic-planning/tp-animal.svg' },
    { id: 'tp-checkpoint', label: 'Checkpoint', svg: 'assets/traffic-planning/tp-checkpoint.svg' },
    { id: 'tp-barrier', label: 'Barrier / gate', svg: 'assets/traffic-planning/tp-barrier.svg' },
    { id: 'tp-cctv', label: 'Camera / CCTV', svg: 'assets/traffic-planning/tp-cctv.svg' },
    { id: 'tp-hospital', label: 'Hospital / EMS', svg: 'assets/traffic-planning/tp-hospital.svg' },
    { id: 'tp-objective', label: 'Objective', svg: 'assets/traffic-planning/tp-objective.svg' },
    { id: 'tp-rally', label: 'Rally point', svg: 'assets/traffic-planning/tp-rally.svg' },
    { id: 'tp-supply', label: 'Supply / logistics', svg: 'assets/traffic-planning/tp-supply.svg' },
    { id: 'tp-observe', label: 'Observation post', svg: 'assets/traffic-planning/tp-observe.svg' },
    { id: 'tp-radio', label: 'Comms / relay', svg: 'assets/traffic-planning/tp-radio.svg' },
    { id: 'tp-convoy', label: 'Convoy / column', svg: 'assets/traffic-planning/tp-convoy.svg' }
  ];

  const MARKER_BY_ID = new Map(MARKERS.map((m) => [m.id, m]));

  /** Category pages (each rendered as tab + tabpanel stacked vertically). */
  const PAGES = [
    { id: 'road', title: 'Road & signs', markerIds: [
      'tp-signal', 'tp-stop', 'tp-yield', 'tp-oneway', 'tp-merge', 'tp-roundabout',
      'tp-detour', 'tp-roadclosed', 'tp-speedlimit', 'tp-workzone', 'tp-construction', 'tp-corridor'
    ] },
    { id: 'access', title: 'Access & transit', markerIds: [
      'tp-parking', 'tp-transit', 'tp-rail', 'tp-ped', 'tp-cycle', 'tp-bridge',
      'tp-tunnel', 'tp-fuel', 'tp-restarea', 'tp-airfield'
    ] },
    { id: 'hazard', title: 'Hazards & security', markerIds: [
      'tp-incident', 'tp-fire', 'tp-flood', 'tp-ice', 'tp-animal', 'tp-checkpoint', 'tp-barrier', 'tp-cctv'
    ] },
    { id: 'mission', title: 'Mission & medical', markerIds: [
      'tp-hospital', 'tp-objective', 'tp-rally', 'tp-supply', 'tp-observe', 'tp-radio', 'tp-convoy'
    ] }
  ];

  function listMarkers() {
    return MARKERS.slice();
  }

  function markerDef(tpId) {
    const id = String(tpId || '').trim();
    return MARKER_BY_ID.get(id) || null;
  }

  function _absIconSrc(rel) {
    try {
      return typeof window.MarkerSystem !== 'undefined' && typeof window.MarkerSystem.absRootAssetUrl === 'function'
        ? window.MarkerSystem.absRootAssetUrl(rel)
        : rel;
    } catch (_) {
      return '/' + String(rel).replace(/^\/+/, '');
    }
  }

  function _createToolButton(app, m) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tool-btn svg-btn touch-tp-tool';
    btn.id = m.id;
    btn.setAttribute('aria-label', m.label);
    btn.title = m.label;
    const src = _absIconSrc(m.svg);
    const esc = String(src || '').replace(/"/g, '&quot;');
    btn.innerHTML =
      '<span class="touch-tp-tool__icon-wrap" aria-hidden="true">' +
      `<img class="touch-tp-tool__icon" src="${esc}" width="30" height="30" alt="" draggable="false"/>` +
      '</span>';
    app.buttonManager.setupButtonPair(btn, {
      category: 'marker',
      colorPickerAction: 'marker',
      handler: () => {
        window.logger && window.logger.log(`Traffic planning tool: ${m.id}`, 'markers');
        if (document.documentElement.classList.contains('touch-toolbar-layout-modular')) {
          if (typeof app._setModularToolbarTab === 'function') app._setModularToolbarTab('livedata');
          if (typeof app.setLiveDataModalOpen === 'function') app.setLiveDataModalOpen(false);
        }
        if (app.telestrationTools && typeof app.telestrationTools.setTool === 'function') {
          app.telestrationTools.setTool(m.id);
        }
        if (typeof app.handleFlagPickerVisibility === 'function') app.handleFlagPickerVisibility(m.id);
        if (typeof app.handleRadarPickerVisibility === 'function') app.handleRadarPickerVisibility(m.id);
        if (typeof app.handleVesselPickerVisibility === 'function') app.handleVesselPickerVisibility('marker');
        if (typeof app.syncModularLeftPanelFromState === 'function') app.syncModularLeftPanelFromState();
      }
    });
    return btn;
  }

  function _bindVerticalTrafficSections(root) {
    if (root._touchTrafficCarouselBound) return;
    root._touchTrafficCarouselBound = true;
    const sections = root.querySelectorAll('.touch-traffic-planning__section');
    const setActiveTab = (idx) => {
      sections.forEach((sec, i) => {
        const tab = sec.querySelector('.touch-traffic-planning__tab');
        if (!tab) return;
        const on = i === idx;
        tab.classList.toggle('touch-traffic-planning__tab--active', on);
        if (on) tab.setAttribute('aria-current', 'true');
        else tab.removeAttribute('aria-current');
      });
    };
    sections.forEach((sec, idx) => {
      const tab = sec.querySelector('.touch-traffic-planning__tab');
      if (!tab) return;
      tab.addEventListener('click', () => {
        setActiveTab(idx);
        try {
          sec.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } catch (_) {}
      });
    });
    setActiveTab(0);
  }

  /** @param {object} app window.app / BroadcastTelestrationApp */
  function initTrafficPlanningToolbarExtension(app) {
    const mount = document.getElementById('touch-traffic-planning-grid');
    if (!mount || mount._touchTrafficPlanningBound) return;
    if (!app || !app.buttonManager || typeof app.buttonManager.setupButtonPair !== 'function') return;
    mount._touchTrafficPlanningBound = true;
    mount.className = 'touch-traffic-planning-mount';
    mount.innerHTML = '';

    const root = document.createElement('div');
    root.className = 'touch-traffic-planning-carousel';

    PAGES.forEach((page, idx) => {
      const section = document.createElement('div');
      section.className = 'touch-traffic-planning__section';

      const tabStrip = document.createElement('div');
      tabStrip.className = 'touch-traffic-planning__tabs';
      tabStrip.setAttribute('role', 'presentation');

      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'touch-traffic-planning__tab';
      tab.setAttribute('data-page-index', String(idx));
      tab.setAttribute('id', 'touch-traffic-tab-' + page.id);
      tab.setAttribute('aria-controls', 'touch-traffic-panel-' + page.id);
      tab.textContent = page.title;
      tabStrip.appendChild(tab);

      const pageStrip = document.createElement('div');
      pageStrip.className = 'touch-traffic-planning__pages';

      const pageEl = document.createElement('section');
      pageEl.className = 'touch-traffic-planning__page';
      pageEl.id = 'touch-traffic-panel-' + page.id;
      pageEl.setAttribute('data-traffic-page', page.id);
      pageEl.setAttribute('role', 'region');
      pageEl.setAttribute('aria-labelledby', 'touch-traffic-tab-' + page.id);

      const grid = document.createElement('div');
      grid.className = 'toolbar-traffic-planning__grid touch-toolbar-tool-grid';
      grid.setAttribute('role', 'group');
      grid.setAttribute('aria-label', page.title + ' markers');

      page.markerIds.forEach((mid) => {
        const m = MARKER_BY_ID.get(mid);
        if (m) grid.appendChild(_createToolButton(app, m));
      });
      pageEl.appendChild(grid);
      pageStrip.appendChild(pageEl);

      section.appendChild(tabStrip);
      section.appendChild(pageStrip);
      root.appendChild(section);
    });

    mount.appendChild(root);
    _bindVerticalTrafficSections(root);
  }

  global.TOUCH_trafficPlanningMarkers = listMarkers;
  global.TOUCH_trafficPlanningMarkerDef = markerDef;
  global.TOUCH_trafficPlanningPages = () => PAGES.slice();
  global.TOUCH_initTrafficPlanningToolbarExtension = initTrafficPlanningToolbarExtension;
})(typeof window !== 'undefined' ? window : this);
