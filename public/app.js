// Spot Ghost Buses — mobile-first installable PWA client

const QUICK_ROUTES = ['14', '15', '16', '27', '39A', '46A', '74', '145', 'C1', 'E2', 'S6'];

const SEED_ROUTES = [
  { route: '14', directions: ['Northbound (City / Beaumont)', 'Southbound (Dundrum / Ballinteer)'] },
  { route: '15', directions: ['Northbound (City / Clongriffin)', 'Southbound (Ballycullen)'] },
  { route: '16', directions: ['Northbound (City / Airport)', 'Southbound (Ballinteer)'] },
  { route: '27', directions: ['Northbound (City / Clare Hall)', 'Southbound (Jobstown)'] },
  { route: '39A', directions: ['Eastbound (City / UCD)', 'Westbound (Blanchardstown / Ongar)'] },
  { route: '46A', directions: ['Northbound (City / Phoenix Park)', 'Southbound (Dún Laoghaire)'] },
  { route: '74', directions: ['Inbound (Eden Quay)', 'Outbound (Dundrum)'] },
  { route: '145', directions: ['Northbound (City / Heuston)', 'Southbound (Bray)'] },
  { route: 'C1', directions: ['Eastbound (City / Sandymount)', 'Westbound (Adamstown)'] },
  { route: 'E2', directions: ['Southbound (City / Dún Laoghaire)', 'Northbound (Harristown)'] },
  { route: 'S6', directions: ['Eastbound (Dundrum / Blackrock)', 'Westbound (Tallaght)'] }
];

const SEED_STOPS = [
  { stop_id: '2825', stop_name: 'Ballinteer (Broadford Rd)', lat: 53.2782, lon: -6.2564, routes: ['14', '16', '74'] },
  { stop_id: '2826', stop_name: 'Ballinteer Ave (SuperValu)', lat: 53.2798, lon: -6.2508, routes: ['14', '16'] },
  { stop_id: '2829', stop_name: 'Dundrum Main St (Town Centre)', lat: 53.2896, lon: -6.2442, routes: ['14', '44', '74', 'S6'] },
  { stop_id: '2832', stop_name: 'Windy Arbour (Luas)', lat: 53.3016, lon: -6.2504, routes: ['14', '44'] },
  { stop_id: '2835', stop_name: 'Churchtown (Braemor Rd)', lat: 53.2974, lon: -6.2618, routes: ['14', 'S6'] },
  { stop_id: '1016', stop_name: 'Rathgar Village', lat: 53.3125, lon: -6.2738, routes: ['14', '15', '140'] },
  { stop_id: '1019', stop_name: 'Rathmines (Swan Centre)', lat: 53.3236, lon: -6.2654, routes: ['14', '15', '140'] },
  { stop_id: '1285', stop_name: 'Camden St / Wexford St', lat: 53.3358, lon: -6.2652, routes: ['14', '15', '16', '140'] },
  { stop_id: '1358', stop_name: 'Dame St (Central Bank)', lat: 53.3444, lon: -6.2625, routes: ['14', '15', '16', '27'] },
  { stop_id: '273', stop_name: "O'Connell St Upper (Savoy)", lat: 53.3509, lon: -6.2603, routes: ['14', '16', '41', '46A'] },
  { stop_id: '278', stop_name: "O'Connell Bridge / D'Olier St", lat: 53.3471, lon: -6.2588, routes: ['14', '15', '16', '27', '39A', '46A', '145'] },
  { stop_id: '315', stop_name: 'Eden Quay', lat: 53.3481, lon: -6.2571, routes: ['14', '15', '27', '74'] },
  { stop_id: '7602', stop_name: "St Stephen's Green North", lat: 53.3396, lon: -6.2591, routes: ['14', '15', '44', '46A', '145'] },
  { stop_id: '4521', stop_name: 'Beaumont (Ardlea Rd)', lat: 53.3894, lon: -6.2248, routes: ['14'] },
  { stop_id: '768', stop_name: 'UCD Belfield (Stillorgan Rd)', lat: 53.3095, lon: -6.2186, routes: ['39A', '46A', '145', 'E2', 'S4'] },
  { stop_id: '4320', stop_name: 'Heuston Station', lat: 53.3464, lon: -6.2921, routes: ['145', 'C1', 'C2', 'S2'] },
  { stop_id: '4495', stop_name: 'Connolly Station (Amiens St)', lat: 53.3513, lon: -6.2502, routes: ['14', '15', '27', 'H1'] }
];

const BEHAVIOUR_LABELS = {
  disappeared: 'Vanished from live display',
  shown_never_came: 'Shown on display, never arrived',
  never_came: 'Scheduled, never showed up',
  drove_past_full: 'Drove past full'
};

const STORAGE_KEYS = {
  deviceToken: 'sgb_device_token',
  usual: 'sgb_usual_journey',
  reports: 'sgb_my_reports'
};

const $ = (id) => document.getElementById(id);

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // Ignore storage quota issues in restricted browsers
  }
}

function getDeviceToken() {
  let token = localStorage.getItem(STORAGE_KEYS.deviceToken);
  if (!token) {
    token = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    localStorage.setItem(STORAGE_KEYS.deviceToken, token);
  }
  return token;
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function roundCoarse(val) {
  return Math.round(Number(val) * 1000) / 1000;
}

function toDatetimeLocalValue(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatTime(iso) {
  try {
    return new Intl.DateTimeFormat('en-IE', {
      dateStyle: 'short',
      timeStyle: 'short'
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function formatReportTitle(r) {
  const stopLabel = r.stop_id && r.stop_name && !r.stop_name.startsWith('Stop ')
    ? `Stop ${r.stop_id} · ${r.stop_name}`
    : r.stop_name || (r.stop_id ? `Stop ${r.stop_id}` : '');
  if (r.route && stopLabel) return `Route ${r.route} · ${stopLabel}`;
  if (r.route) return `Route ${r.route}`;
  return stopLabel || 'Ghost bus';
}

function resolveStopInput(raw) {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return null;
  const numMatch = cleaned.match(/^(?:stop\s*#?\s*)?(\d{1,6})$/i);
  const code = numMatch ? numMatch[1] : null;
  const catalog = [...dynamicStops, ...SEED_STOPS];
  const match = catalog.find((s) =>
    code
      ? String(s.stop_code || s.stop_id) === code
      : s.stop_name.toLowerCase() === cleaned.toLowerCase()
  );
  if (match) {
    return {
      stop_id: String(match.stop_code || match.stop_id),
      stop_name: match.stop_name,
      matched: match
    };
  }
  if (code) {
    return {
      stop_id: code,
      stop_name: `Stop ${code}`,
      matched: null
    };
  }
  return {
    stop_id: null,
    stop_name: cleaned,
    matched: null
  };
}

function scheduleStopSearch(raw) {
  const q = String(raw || '').trim();
  if (stopSearchTimer) clearTimeout(stopSearchTimer);
  if (q.length < 2 || !navigator.onLine) return;
  stopSearchTimer = setTimeout(async () => {
    try {
      const res = await fetch(`/api/stops/search?q=${encodeURIComponent(q)}`);
      if (!res.ok) return;
      const data = await res.json();
      if (!Array.isArray(data.stops) || data.stops.length === 0) return;
      dynamicStops = data.stops;
      populateStopDatalist(data.stops);
      renderQuickStopHint($('quick-stop')?.value || '');
    } catch {
      // Offline or transient error — keep seed stops
    }
  }, 200);
}

function updateLiveTimestamp() {
  const el = $('quick-timestamp');
  if (!el) return;
  const nowStr = new Intl.DateTimeFormat('en-IE', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).format(new Date());
  el.textContent = `Timestamp recorded automatically · ${nowStr}`;
}

function renderQuickStopHint(raw) {
  const hint = $('quick-stop-hint');
  if (!hint) return;
  const resolved = resolveStopInput(raw);
  if (!resolved) {
    hint.textContent = '';
    return;
  }
  if (resolved.matched) {
    hint.textContent = `Stop ${resolved.stop_id} · ${resolved.stop_name}`;
  } else if (resolved.stop_id) {
    hint.textContent = `Stop ${resolved.stop_id}`;
  } else {
    hint.textContent = '';
  }
}

let myReports = loadJson(STORAGE_KEYS.reports, []);
let usualJourney = loadJson(STORAGE_KEYS.usual, null);
let undoTimer = null;
let toastHideTimer = null;
let lastSubmittedLocalId = null;
let deferredInstallPrompt = null;
let turnstileSiteKey = '';
let turnstileToken = '';
let turnstileWidgetId = null;
let turnstileInitPromise = null;
let isSubmitting = false;
let stopSearchTimer = null;
let dynamicStops = [];
let routeLightningTimer = null;
let lastLightningRoute = '';
let lastLightningAt = 0;
let graphRequestSeq = 0;

function triggerLightningStrike() {
  const layer = $('lightning-layer');
  if (!layer) return;
  const now = Date.now();
  if (now - lastLightningAt < 800) return;
  lastLightningAt = now;
  layer.classList.remove('striking');
  // Force reflow so rapid re-triggers replay cleanly
  void layer.offsetWidth;
  layer.classList.add('striking');
}

// --- Toast & 10-second Undo ---
function showToast(message, { isError = false, undoLocalId = null } = {}) {
  const toast = $('toast');
  const msg = $('toast-msg');
  const undoBtn = $('undo-btn');

  if (undoTimer) {
    clearTimeout(undoTimer);
    undoTimer = null;
  }
  if (toastHideTimer) {
    clearTimeout(toastHideTimer);
    toastHideTimer = null;
  }

  msg.textContent = message;
  toast.classList.toggle('error', isError);
  toast.hidden = false;

  if (undoLocalId) {
    lastSubmittedLocalId = undoLocalId;
    undoBtn.hidden = false;
    undoTimer = setTimeout(() => {
      undoBtn.hidden = true;
      lastSubmittedLocalId = null;
      toastHideTimer = setTimeout(() => {
        toast.hidden = true;
        toastHideTimer = null;
      }, 2000);
    }, 10000);
  } else {
    undoBtn.hidden = true;
    lastSubmittedLocalId = null;
    toastHideTimer = setTimeout(() => {
      toast.hidden = true;
      toastHideTimer = null;
    }, 6000);
  }
}

async function handleUndo() {
  if (!lastSubmittedLocalId) return;
  const idx = myReports.findIndex((r) => r.local_id === lastSubmittedLocalId);
  if (idx === -1) return;

  const target = myReports[idx];
  if (target.server_id) {
    if (!navigator.onLine) {
      showToast('Offline — cannot undo an already-synced report until you reconnect.', { isError: true });
      return;
    }
    try {
      const res = await fetch(`/api/reports/${encodeURIComponent(target.server_id)}`, {
        method: 'DELETE',
        headers: { 'X-Device-Token': getDeviceToken() }
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        showToast(data.error || 'Could not undo report on server.', { isError: true });
        return;
      }
    } catch {
      showToast('Connection failed — report was not undone on server. Try again.', { isError: true });
      return;
    }
  }

  graphRequestSeq += 1;
  const graphCard = $('submit-graph-card');
  if (graphCard) graphCard.hidden = true;
  myReports = myReports.filter((r) => r.local_id !== target.local_id);
  saveJson(STORAGE_KEYS.reports, myReports);
  renderMyReports();
  showToast('Report undone.');
  refreshPublicTally();
}

// --- Tabs ---
function switchTab(tabName) {
  const tabs = ['report', 'tally', 'mine', 'evidence'];
  for (const name of tabs) {
    const btn = $(`tab-${name}`);
    const panel = $(`panel-${name}`);
    const active = name === tabName;
    btn.setAttribute('aria-selected', String(active));
    panel.hidden = !active;
  }
  if (tabName === 'tally') {
    refreshPublicTally();
  } else if (tabName === 'mine') {
    renderMyReports();
  }
}

// --- Report Mode (Now vs Later) ---
function setReportMode(mode, { scrollToForm = false, autoGps = false } = {}) {
  const isLater = mode === 'later';
  $('report-mode').value = isLater ? 'later' : 'now';
  $('mode-now-btn').className = `btn btn-small ${isLater ? 'btn-secondary' : 'btn-primary'}`;
  $('mode-later-btn').className = `btn btn-small ${isLater ? 'btn-primary' : 'btn-secondary'}`;

  $('gps-block').hidden = isLater;
  $('when-block').hidden = !isLater;

  if (isLater) {
    // Clear live GPS coordinates so earlier incidents never leak current location
    $('lat-coarse').value = '';
    $('lon-coarse').value = '';
    $('gps-status').textContent = '';
    $('nearby-stops').innerHTML = '';
    $('form-heading').textContent = 'Report a ghost bus from earlier';
    $('form-subtext').textContent = 'Pick roughly when it happened, enter the stop number (and optional route), and submit.';
    if (!$('occurred-at').value) {
      const earlier = new Date(Date.now() - 30 * 60 * 1000);
      $('occurred-at').value = toDatetimeLocalValue(earlier);
    }
  } else {
    $('form-heading').textContent = 'Report a ghost bus at your stop now';
    $('form-subtext').textContent = 'Enter the bus stop number and tap Ghost bus spotted — timestamp is recorded automatically. Route and extra details are optional.';
  }

  switchTab('report');
  if (scrollToForm) {
    $('panel-report').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  if (autoGps && !isLater) {
    requestLocation();
  }
}

// --- GPS & Nearest Stops ---
function requestLocation({ fillQuickInput = false } = {}) {
  const status = $('gps-status');
  const quickHint = $('quick-stop-hint');
  if (!('geolocation' in navigator)) {
    status.textContent = 'Location unavailable — type your stop number.';
    if (fillQuickInput && quickHint) quickHint.textContent = 'Location unavailable — type your stop number.';
    return;
  }

  status.textContent = 'Finding nearest bus stop…';
  if (fillQuickInput && quickHint) quickHint.textContent = 'Finding nearest bus stop…';
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      const lat = roundCoarse(pos.coords.latitude);
      const lon = roundCoarse(pos.coords.longitude);
      $('lat-coarse').value = String(lat);
      $('lon-coarse').value = String(lon);

      let stops = [];
      try {
        const res = await fetch(`/api/stops/nearby?lat=${lat}&lon=${lon}`);
        if (res.ok) {
          const data = await res.json();
          stops = data.stops || [];
        }
      } catch {
        // Offline fallback to seed stops
      }

      if (stops.length === 0) {
        stops = SEED_STOPS.map((s) => ({
          ...s,
          distance_m: haversineMeters(lat, lon, s.lat, s.lon)
        }))
          .filter((s) => s.distance_m <= 5000)
          .sort((a, b) => a.distance_m - b.distance_m)
          .slice(0, 4);
      }

      if (stops.length > 0) {
        status.textContent = `Coarse location saved (~100m). Tap your stop:`;
        renderNearbyStops(stops);
        if (fillQuickInput) {
          const nearest = stops[0];
          $('quick-stop').value = nearest.stop_id || nearest.stop_name;
          if (quickHint) {
            quickHint.textContent = `Stop ${nearest.stop_id} · ${nearest.stop_name} (~${nearest.distance_m}m)`;
          }
          selectStop(nearest);
        } else if (!$('stop-name').value) {
          selectStop(stops[0]);
        }
      } else {
        status.textContent = 'Coarse location saved (~100m). Type your stop number below.';
        if (fillQuickInput && quickHint) quickHint.textContent = 'No nearby stop matched — type your stop number.';
      }
    },
    () => {
      status.textContent = 'Location not shared — type your stop number below.';
      if (fillQuickInput && quickHint) quickHint.textContent = 'Location not shared — type your stop number.';
    },
    { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
  );
}

function selectStop(stop) {
  $('stop-name').value = stop.stop_name;
  $('stop-id').value = stop.stop_id || '';
  if ($('quick-stop')) {
    $('quick-stop').value = stop.stop_id || stop.stop_name;
    renderQuickStopHint($('quick-stop').value);
  }
}

function renderNearbyStops(stops) {
  const row = $('nearby-stops');
  row.innerHTML = '';
  for (const stop of stops) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip';
    btn.textContent = `${stop.stop_name} (${stop.distance_m}m)`;
    btn.onclick = () => {
      selectStop(stop);
      row.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
      btn.classList.add('active');
    };
    row.appendChild(btn);
  }
}

// --- Route & Direction Chips ---
function setRouteValue(route) {
  $('route').value = route;
  if ($('quick-route')) $('quick-route').value = route;
  $('route-chips').querySelectorAll('.chip').forEach((c) => {
    c.classList.toggle('active', c.dataset.route === route);
  });
  renderDirectionChips(route);
}

function renderRouteChips() {
  const row = $('route-chips');
  row.innerHTML = '';
  for (const r of QUICK_ROUTES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip';
    btn.dataset.route = r;
    btn.textContent = r;
    btn.onclick = () => setRouteValue(r);
    row.appendChild(btn);
  }
}

function renderDirectionChips(route) {
  const row = $('direction-chips');
  row.innerHTML = '';
  const match = SEED_ROUTES.find((r) => r.route.toUpperCase() === String(route || '').trim().toUpperCase());
  const dirs = match ? match.directions : ['Inbound (City Centre)', 'Outbound'];
  for (const d of dirs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip';
    btn.textContent = d;
    btn.onclick = () => {
      $('direction').value = d;
      row.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
      btn.classList.add('active');
    };
    row.appendChild(btn);
  }
}

function populateStopDatalist(extraStops = []) {
  const dl = $('stop-datalist');
  if (!dl) return;
  const seen = new Set();
  const merged = [];
  for (const s of [...extraStops, ...SEED_STOPS]) {
    const id = String(s.stop_code || s.stop_id || '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    merged.push({ ...s, stop_id: id, routes: Array.isArray(s.routes) ? s.routes : [] });
  }
  dl.innerHTML = merged
    .map(
      (s) =>
        `<option value="${escapeHtml(s.stop_id)}">Stop ${escapeHtml(s.stop_id)} · ${escapeHtml(s.stop_name)}${s.routes.length ? ` (${escapeHtml(s.routes.join(', '))})` : ''}</option>`
    )
    .join('');
}

// --- Usual Journey ---
function renderUsualJourney() {
  const heroBtn = $('hero-usual-btn');
  const summary = $('usual-summary');
  const clearBtn = $('clear-usual-btn');

  if (usualJourney && (usualJourney.route || usualJourney.stop_name)) {
    const label = formatReportTitle(usualJourney);
    heroBtn.textContent = `1-tap: Ghost bus spotted · ${label}`;
    heroBtn.hidden = false;
    summary.textContent = `Saved: ${label}${usualJourney.direction ? ` (${usualJourney.direction})` : ''}`;
    clearBtn.hidden = false;
  } else {
    heroBtn.hidden = true;
    summary.textContent = 'No usual journey saved yet. Save one to unlock the yellow 1-tap button on the home screen.';
    clearBtn.hidden = true;
  }
}

function saveUsualFromValues(values) {
  const route = (values.route || '').trim().toUpperCase();
  const resolved = resolveStopInput(values.stop_name || values.stop_id);
  if (!route && !resolved) {
    showToast('Enter a bus route or stop first to save your usual journey.', { isError: true });
    return;
  }
  usualJourney = {
    route,
    stop_id: values.stop_id || resolved?.stop_id || '',
    stop_name: resolved?.stop_name || '',
    direction: (values.direction || '').trim()
  };
  saveJson(STORAGE_KEYS.usual, usualJourney);
  renderUsualJourney();
  showToast(`Saved usual: ${formatReportTitle(usualJourney)}.`);
}

function setSubmittingState(busy) {
  isSubmitting = busy;
  for (const id of ['quick-submit-btn', 'hero-usual-btn', 'submit-btn']) {
    const btn = $(id);
    if (btn) btn.disabled = busy;
  }
}

function getCurrentDublinHour() {
  try {
    const h = new Intl.DateTimeFormat('en-IE', {
      timeZone: 'Europe/Dublin',
      hour: '2-digit',
      hour12: false
    }).format(new Date());
    const n = Number(h);
    return Number.isFinite(n) ? (n === 24 ? 0 : n) : new Date().getHours();
  } catch {
    return new Date().getHours();
  }
}

function renderHourChart(container, byHour = []) {
  if (!container) return;
  const hours = Array.from({ length: 24 }, (_, hour) => {
    const match = byHour.find((h) => Number(h.hour) === hour);
    return { hour, count: Number(match?.count || 0) };
  });
  const maxCount = Math.max(1, ...hours.map((h) => h.count));
  const nowHour = getCurrentDublinHour();
  container.innerHTML = hours
    .map((h) => {
      const pct = h.count > 0 ? Math.max(14, Math.round((h.count / maxCount) * 100)) : 5;
      const isNow = h.hour === nowHour;
      const label = h.hour % 6 === 0 ? String(h.hour).padStart(2, '0') : '';
      return `<div class="hour-col" title="${String(h.hour).padStart(2, '0')}:00 · ${h.count} report${h.count === 1 ? '' : 's'}">
        <div class="hour-bar${isNow ? ' now' : ''}" style="height:${pct}%"></div>
        <span class="hour-label">${label}</span>
      </div>`;
    })
    .join('');
}

async function showPostSubmitGraph(submittedRecord) {
  const card = $('submit-graph-card');
  if (!card) return;
  const seq = ++graphRequestSeq;
  try {
    const res = await fetch('/api/stats');
    if (!res.ok || seq !== graphRequestSeq) return;
    const stats = await res.json();
    if (seq !== graphRequestSeq) return;
    renderHourChart($('submit-hour-chart'), stats.by_hour_dublin || []);
    const total = Number(stats.total_approved_reports || 0);
    const routeHit = submittedRecord?.route
      ? (stats.by_route || []).find((r) => r.route === submittedRecord.route)
      : null;
    $('submit-graph-title').textContent = submittedRecord?.route
      ? `Live sightings · Route ${submittedRecord.route} (${routeHit ? routeHit.count : 1} logged)`
      : 'Live Dublin sightings by hour';
    $('submit-graph-foot').innerHTML = `<span>${total} community report${total === 1 ? '' : 's'} total</span><span>Current hour highlighted</span>`;
    card.hidden = false;
  } catch {
    // Offline — skip live graph
  }
}

// --- Submission & Offline Outbox ---
async function submitReport(payload) {
  if (isSubmitting) return;
  setSubmittingState(true);
  try {
    const localRecord = {
      local_id: crypto.randomUUID ? crypto.randomUUID() : `local-${Date.now()}`,
      server_id: null,
      synced: false,
      status: 'queued',
      created_at: new Date().toISOString(),
      ...payload
    };

    myReports.unshift(localRecord);
    saveJson(STORAGE_KEYS.reports, myReports);
    renderMyReports();

    if (!navigator.onLine) {
      showToast('Saved offline — will sync automatically when you reconnect.', {
        undoLocalId: localRecord.local_id
      });
      return;
    }

    const result = await sendToServer(localRecord);
    if (result.ok) {
      localRecord.synced = true;
      localRecord.server_id = result.id;
      localRecord.status = result.status;
      saveJson(STORAGE_KEYS.reports, myReports);
      renderMyReports();

      const title = formatReportTitle(localRecord);
      const stamp = formatTime(localRecord.occurred_at);
      const msg =
        result.status === 'duplicate'
          ? `Logged ${title} at ${stamp} (flagged as recent duplicate).`
          : result.status === 'pending'
            ? `Logged ${title} at ${stamp} (queued for moderation).`
            : `Ghost bus spotted — ${title} (${stamp})!`;

      showToast(msg, { undoLocalId: localRecord.local_id });
      refreshPublicTally();
      showPostSubmitGraph(localRecord);
    } else if (result.networkError) {
      showToast('Saved on your phone — queued to sync when connection returns.', {
        undoLocalId: localRecord.local_id
      });
    } else {
      // Validation or rate-limit rejection from server: remove failed item from outbox
      myReports = myReports.filter((r) => r.local_id !== localRecord.local_id);
      saveJson(STORAGE_KEYS.reports, myReports);
      renderMyReports();
      showToast(result.error || 'Could not submit report.', { isError: true });
    }
  } finally {
    setSubmittingState(false);
  }
}

async function sendToServer(record) {
  try {
    const res = await fetch('/api/reports', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Device-Token': getDeviceToken()
      },
      body: JSON.stringify({
        client_id: record.local_id,
        report_mode: record.report_mode,
        occurred_at: record.occurred_at,
        route: record.route,
        stop_id: record.stop_id || null,
        stop_name: record.stop_name,
        direction: record.direction || '',
        behaviour: record.behaviour,
        note: record.note || '',
        lat_coarse: record.report_mode === 'now' ? (record.lat_coarse ?? null) : null,
        lon_coarse: record.report_mode === 'now' ? (record.lon_coarse ?? null) : null,
        source: record.source || 'pwa',
        device_token: getDeviceToken(),
        turnstile_token: turnstileToken || undefined
      })
    });
    const data = await res.json().catch(() => ({}));
    resetTurnstile();
    if (!res.ok) {
      return { ok: false, networkError: res.status >= 500, error: data.error || `Error ${res.status}` };
    }
    return { ok: true, id: data.id, status: data.status };
  } catch {
    return { ok: false, networkError: true, error: 'Network error' };
  }
}

function resetTurnstile() {
  turnstileToken = '';
  if (turnstileWidgetId !== null && window.turnstile) {
    try {
      window.turnstile.reset(turnstileWidgetId);
    } catch {
      // Ignore widget reset errors
    }
  }
}

async function initTurnstile() {
  if (turnstileInitPromise) return turnstileInitPromise;
  turnstileInitPromise = (async () => {
    try {
      const res = await fetch('/api/health');
      if (!res.ok) return;
      const data = await res.json();
      turnstileSiteKey = String(data.turnstile_site_key || '').trim();
      if (!turnstileSiteKey) return;

      const bar = $('turnstile-bar');
      const container = $('turnstile-container');
      if (bar) bar.hidden = false;
      if (container) container.hidden = false;

      const renderWidget = () => {
        if (!window.turnstile || turnstileWidgetId !== null) return;
        turnstileWidgetId = window.turnstile.render(container, {
          sitekey: turnstileSiteKey,
          callback: (token) => {
            turnstileToken = token;
          },
          'expired-callback': () => {
            turnstileToken = '';
          }
        });
      };

      if (window.turnstile) {
        renderWidget();
        return;
      }

      if (!document.querySelector('script[data-turnstile-script]')) {
        const script = document.createElement('script');
        script.dataset.turnstileScript = 'true';
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        script.async = true;
        script.defer = true;
        script.onload = renderWidget;
        document.head.appendChild(script);
      }
    } catch {
      // Allow retry when connection returns
      turnstileInitPromise = null;
    }
  })();
  return turnstileInitPromise;
}

async function syncOutbox({ silent = false } = {}) {
  const queued = myReports.filter((r) => !r.synced);
  if (queued.length === 0) {
    if (!silent) showToast('All your reports are already synced.');
    return;
  }
  if (!navigator.onLine) {
    if (!silent) showToast('Still offline — will sync once signal returns.', { isError: true });
    return;
  }

  let syncedCount = 0;
  let waitingForTurnstile = false;
  for (const item of queued) {
    if (turnstileSiteKey && !turnstileToken) {
      waitingForTurnstile = true;
      break;
    }
    const res = await sendToServer(item);
    if (res.ok) {
      item.synced = true;
      item.server_id = res.id;
      item.status = res.status;
      syncedCount++;
    }
  }
  saveJson(STORAGE_KEYS.reports, myReports);
  renderMyReports();
  if (syncedCount > 0) {
    refreshPublicTally();
    if (!silent) {
      const remaining = myReports.filter((r) => !r.synced).length;
      const suffix = waitingForTurnstile && remaining > 0 ? ` Complete the bot check to sync ${remaining} remaining.` : '';
      showToast(`Synced ${syncedCount} queued report${syncedCount === 1 ? '' : 's'}.${suffix}`);
    }
  } else if (waitingForTurnstile && !silent) {
    showToast('Complete the bot check on the Report tab, then tap Sync queued.', { isError: true });
  }
}

// --- Render My Reports ---
function renderMyReports() {
  const list = $('my-reports-list');
  const queuedCount = myReports.filter((r) => !r.synced).length;
  $('outbox-count').textContent = String(queuedCount);

  if (myReports.length === 0) {
    list.innerHTML = '<li class="muted">No reports logged on this device yet.</li>';
    return;
  }

  list.innerHTML = myReports
    .map((r) => {
      const badgeClass = r.synced ? 'synced' : 'queued';
      const badgeText = r.synced ? r.status || 'synced' : 'queued offline';
      return `<li class="report-item">
        <div>
          <strong>${escapeHtml(formatReportTitle(r))}</strong>
          <div class="muted">${escapeHtml(formatTime(r.occurred_at))} · ${escapeHtml(BEHAVIOUR_LABELS[r.behaviour] || r.behaviour)}</div>
          ${r.note ? `<div class="muted">"${escapeHtml(r.note)}"</div>` : ''}
          <span class="badge ${badgeClass}">${escapeHtml(badgeText)}</span>
        </div>
        <button type="button" class="btn btn-secondary btn-small" data-delete-id="${escapeHtml(r.local_id)}">Delete</button>
      </li>`;
    })
    .join('');

  list.querySelectorAll('[data-delete-id]').forEach((btn) => {
    btn.onclick = () => {
      const id = btn.getAttribute('data-delete-id');
      myReports = myReports.filter((r) => r.local_id !== id);
      saveJson(STORAGE_KEYS.reports, myReports);
      renderMyReports();
    };
  });
}

function exportMyCsv() {
  if (myReports.length === 0) {
    showToast('No local reports to export yet.', { isError: true });
    return;
  }
  const esc = (v) => {
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const headers = ['occurred_at', 'report_mode', 'route', 'stop_name', 'direction', 'behaviour', 'note', 'status'];
  const rows = [headers.join(','), ...myReports.map((r) => headers.map((h) => esc(r[h])).join(','))];
  const blob = new Blob([rows.join('\n') + '\n'], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = 'my-ghost-bus-reports.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// --- Public Tally ---
async function refreshPublicTally() {
  try {
    const [statsRes, reportsRes] = await Promise.all([
      fetch('/api/stats'),
      fetch('/api/reports?limit=15')
    ]);
    if (!statsRes.ok || !reportsRes.ok) throw new Error('API unavailable');
    const stats = await statsRes.json();
    const listData = await reportsRes.json();

    $('stat-total').textContent = String(stats.total_approved_reports ?? 0);
    $('stat-now').textContent = String(stats.by_mode?.now ?? 0);
    $('stat-later').textContent = String(stats.by_mode?.later ?? 0);

    const stopsEl = $('tally-stops');
    const stops = stats.by_stop || [];
    if (stopsEl) {
      if (stops.length === 0) {
        stopsEl.innerHTML = '<li class="muted">No approved reports yet — be the first to log one!</li>';
      } else {
        const maxStop = Math.max(1, stops[0].count);
        stopsEl.innerHTML = stops
          .slice(0, 10)
          .map(
            (s) => `<li class="bar-item" style="grid-template-columns: 140px 1fr 44px;">
              <span>${escapeHtml(s.stop)}</span>
              <div class="bar-track"><div class="bar-fill" style="width:${Math.round((s.count / maxStop) * 100)}%"></div></div>
              <span>${s.count}</span>
            </li>`
          )
          .join('');
      }
    }

    const routesEl = $('tally-routes');
    const routes = stats.by_route || [];
    if (routes.length === 0) {
      routesEl.innerHTML = '<li class="muted">No route-tagged reports yet.</li>';
    } else {
      const maxRoute = Math.max(1, routes[0].count);
      routesEl.innerHTML = routes
        .slice(0, 10)
        .map(
          (r) => `<li class="bar-item">
            <span>Route ${escapeHtml(r.route)}</span>
            <div class="bar-track"><div class="bar-fill" style="width:${Math.round((r.count / maxRoute) * 100)}%"></div></div>
            <span>${r.count}</span>
          </li>`
        )
        .join('');
    }

    renderHourChart($('tally-hours'), stats.by_hour_dublin || []);

    const behEl = $('tally-behaviours');
    const behs = stats.by_behaviour || [];
    const maxBeh = Math.max(1, ...behs.map((b) => b.count));
    behEl.innerHTML = behs
      .map(
        (b) => `<li class="bar-item" style="grid-template-columns: 140px 1fr 44px;">
          <span>${escapeHtml(b.label)}</span>
          <div class="bar-track"><div class="bar-fill" style="width:${Math.round((b.count / maxBeh) * 100)}%"></div></div>
          <span>${b.count}</span>
        </li>`
      )
      .join('');

    const pubEl = $('public-reports');
    const reports = listData.reports || [];
    if (reports.length === 0) {
      pubEl.innerHTML = '<li class="muted">No recent approved reports yet.</li>';
    } else {
      pubEl.innerHTML = reports
        .map(
          (r) => `<li class="report-item">
            <div>
              <strong>${escapeHtml(formatReportTitle(r))}</strong>
              ${r.direction ? `<span>(${escapeHtml(r.direction)})</span>` : ''}
              <div class="muted">${escapeHtml(formatTime(r.occurred_at))} · ${escapeHtml(BEHAVIOUR_LABELS[r.behaviour] || r.behaviour)}</div>
              ${r.note ? `<div class="muted">"${escapeHtml(r.note)}"</div>` : ''}
            </div>
            <span class="badge">${r.report_mode === 'later' ? 'earlier' : 'live'}</span>
          </li>`
        )
        .join('');
    }
  } catch {
    $('tally-routes').innerHTML = '<li class="muted">Public tally is offline right now. Your reports still save locally.</li>';
  }
}

// --- Menu drawer ---
function openMenu(tabName = 'report') {
  $('home-screen').hidden = true;
  $('menu-sheet').hidden = false;
  $('menu-toggle-btn').setAttribute('aria-expanded', 'true');
  switchTab(tabName);
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function closeMenu() {
  $('menu-sheet').hidden = true;
  $('home-screen').hidden = false;
  $('menu-toggle-btn').setAttribute('aria-expanded', 'false');
  window.scrollTo({ top: 0, behavior: 'instant' });
}

// --- Network & Install Banner ---
function updateNetStatus() {
  const pill = $('net-status');
  if (navigator.onLine) {
    pill.textContent = 'Online';
    pill.classList.remove('offline');
    pill.hidden = true;
    if (!turnstileSiteKey) {
      initTurnstile().then(() => syncOutbox({ silent: true }));
    } else {
      syncOutbox({ silent: true });
    }
  } else {
    pill.textContent = 'Offline';
    pill.classList.add('offline');
    pill.hidden = false;
  }
}

function setupInstallBanner() {
  const banner = $('install-banner');
  const btn = $('install-btn');
  const text = $('install-text');
  const homeBtn = $('home-install-btn');

  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;

  if (isStandalone && homeBtn) {
    homeBtn.hidden = true;
  }

  async function triggerInstall() {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      if (choice?.outcome === 'accepted') {
        banner.hidden = true;
        if (homeBtn) homeBtn.hidden = true;
      }
    } else if (isIos) {
      showToast('On iPhone Safari: tap Share (square with arrow), then "Add to Home Screen".');
    } else {
      showToast('Open your browser menu and tap "Install app" or "Add to Home Screen".');
    }
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    banner.hidden = false;
    if (homeBtn && !isStandalone) homeBtn.hidden = false;
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    banner.hidden = true;
    if (homeBtn) homeBtn.hidden = true;
    showToast('Spot Ghost Buses added to your home screen!');
  });

  btn.onclick = triggerInstall;
  if (homeBtn) {
    homeBtn.onclick = triggerInstall;
  }

  // Show helpful iPhone hint inside Menu if running in mobile Safari and not already standalone
  if (isIos && !isStandalone) {
    text.textContent = 'Install on iPhone: tap Share then "Add to Home Screen" for 1-tap reporting.';
    btn.textContent = 'How?';
    banner.hidden = false;
  }
}

// --- Wire up events ---
function init() {
  renderRouteChips();
  renderDirectionChips('14');
  populateStopDatalist();
  renderUsualJourney();
  renderMyReports();
  updateNetStatus();
  setupInstallBanner();
  initTurnstile();

  updateLiveTimestamp();
  setInterval(updateLiveTimestamp, 1000);

  if (usualJourney) {
    if (usualJourney.route) setRouteValue(usualJourney.route);
    $('stop-name').value = usualJourney.stop_name || '';
    $('stop-id').value = usualJourney.stop_id || '';
    $('direction').value = usualJourney.direction || '';
    $('quick-stop').value = usualJourney.stop_id || usualJourney.stop_name || '';
    renderQuickStopHint($('quick-stop').value);
  }

  $('menu-toggle-btn').onclick = () => openMenu('report');
  $('menu-close-btn').onclick = closeMenu;
  if ($('submit-graph-close-btn')) {
    $('submit-graph-close-btn').onclick = () => {
      $('submit-graph-card').hidden = true;
    };
  }
  if ($('submit-graph-tally-btn')) {
    $('submit-graph-tally-btn').onclick = () => openMenu('tally');
  }

  $('quick-route').addEventListener('input', (e) => {
    const val = e.target.value;
    const prevRoute = $('route').value.trim().toUpperCase();
    const nextRoute = val.trim().toUpperCase();
    $('route').value = val;
    if (prevRoute !== nextRoute) $('direction').value = '';
    renderDirectionChips(val);

    if (routeLightningTimer) clearTimeout(routeLightningTimer);
    if (nextRoute && /^[A-Z0-9]{1,8}$/.test(nextRoute) && nextRoute !== lastLightningRoute) {
      routeLightningTimer = setTimeout(() => {
        lastLightningRoute = nextRoute;
        triggerLightningStrike();
      }, 420);
    } else if (!nextRoute) {
      lastLightningRoute = '';
    }
  });

  $('quick-stop').addEventListener('input', (e) => {
    $('lat-coarse').value = '';
    $('lon-coarse').value = '';
    renderQuickStopHint(e.target.value);
    const resolved = resolveStopInput(e.target.value);
    $('stop-name').value = resolved ? resolved.stop_name : '';
    $('stop-id').value = resolved?.stop_id || '';
    scheduleStopSearch(e.target.value);
  });

  $('quick-gps-btn').onclick = () => requestLocation({ fillQuickInput: true });

  $('quick-spot-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const route = $('quick-route').value.trim().toUpperCase();
    const resolved = resolveStopInput($('quick-stop').value);
    if (!route && !resolved) {
      showToast('Enter a bus route number (e.g. 14) or a bus stop.', { isError: true });
      $('quick-route').focus();
      return;
    }

    const stopId = resolved ? ($('stop-id').value || resolved.stop_id) : null;
    const stopName = resolved ? ($('stop-name').value.trim() || resolved.stop_name) : '';

    triggerLightningStrike();

    await submitReport({
      report_mode: 'now',
      occurred_at: new Date().toISOString(),
      route,
      stop_id: stopId,
      stop_name: stopName,
      direction: '',
      behaviour: 'disappeared',
      note: '',
      lat_coarse: $('lat-coarse').value ? Number($('lat-coarse').value) : null,
      lon_coarse: $('lon-coarse').value ? Number($('lon-coarse').value) : null,
      source: 'pwa'
    });
  });

  $('mode-now-btn').onclick = () => setReportMode('now');
  $('mode-later-btn').onclick = () => setReportMode('later');

  $('hero-usual-btn').onclick = () => {
    if (!usualJourney) return;
    submitReport({
      report_mode: 'now',
      occurred_at: new Date().toISOString(),
      route: usualJourney.route || '',
      stop_id: usualJourney.stop_id || null,
      stop_name: usualJourney.stop_name || '',
      direction: usualJourney.direction || '',
      behaviour: 'disappeared',
      note: '',
      source: 'pwa'
    });
  };

  $('gps-btn').onclick = () => requestLocation();
  $('undo-btn').onclick = handleUndo;

  $('route').addEventListener('input', (e) => {
    const val = e.target.value;
    const prevRoute = $('quick-route').value.trim().toUpperCase();
    const nextRoute = val.trim().toUpperCase();
    $('quick-route').value = val;
    if (prevRoute !== nextRoute) $('direction').value = '';
    renderDirectionChips(val);
  });
  $('stop-name').addEventListener('input', (e) => {
    $('lat-coarse').value = '';
    $('lon-coarse').value = '';
    const resolved = resolveStopInput(e.target.value);
    $('stop-id').value = resolved?.stop_id || '';
    $('quick-stop').value = resolved?.stop_id || e.target.value;
    renderQuickStopHint($('quick-stop').value);
    scheduleStopSearch(e.target.value);
  });

  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.onclick = () => {
      const preset = btn.getAttribute('data-preset');
      const d = new Date();
      if (preset === '30m') {
        d.setMinutes(d.getMinutes() - 30);
      } else if (preset === 'morning') {
        d.setHours(8, 15, 0, 0);
        if (d.getTime() > Date.now()) d.setDate(d.getDate() - 1);
      } else if (preset === 'yesterday') {
        d.setDate(d.getDate() - 1);
        d.setHours(17, 30, 0, 0);
      }
      $('occurred-at').value = toDatetimeLocalValue(d);
    };
  });

  $('report-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const mode = $('report-mode').value;
    const route = $('route').value.trim().toUpperCase();
    const resolved = resolveStopInput($('stop-name').value);

    if (!route && !resolved) {
      showToast('Please enter a bus route number or bus stop.', { isError: true });
      $('route').focus();
      return;
    }

    let occurred_at = new Date().toISOString();
    if (mode === 'later') {
      const rawWhen = $('occurred-at').value;
      if (!rawWhen) {
        showToast('Please choose when the ghost bus happened.', { isError: true });
        return;
      }
      occurred_at = new Date(rawWhen).toISOString();
    }

    const payload = {
      report_mode: mode,
      occurred_at,
      route,
      stop_id: resolved ? ($('stop-id').value || resolved.stop_id || null) : null,
      stop_name: resolved ? resolved.stop_name : '',
      direction: $('direction').value.trim(),
      behaviour: $('behaviour').value,
      note: $('note').value.trim(),
      lat_coarse: mode === 'now' && $('lat-coarse').value ? Number($('lat-coarse').value) : null,
      lon_coarse: mode === 'now' && $('lon-coarse').value ? Number($('lon-coarse').value) : null,
      source: 'pwa'
    };

    if ($('save-usual-check').checked) {
      saveUsualFromValues(payload);
      $('save-usual-check').checked = false;
    }

    await submitReport(payload);
    $('note').value = '';
  });

  $('save-usual-btn').onclick = () =>
    saveUsualFromValues({
      route: $('route').value,
      stop_id: $('stop-id').value,
      stop_name: $('stop-name').value,
      direction: $('direction').value
    });

  $('clear-usual-btn').onclick = () => {
    usualJourney = null;
    localStorage.removeItem(STORAGE_KEYS.usual);
    renderUsualJourney();
    showToast('Cleared usual journey.');
  };

  $('tab-report').onclick = () => switchTab('report');
  $('tab-tally').onclick = () => switchTab('tally');
  $('tab-mine').onclick = () => switchTab('mine');
  $('tab-evidence').onclick = () => switchTab('evidence');

  $('refresh-tally-btn').onclick = refreshPublicTally;
  $('sync-outbox-btn').onclick = () => syncOutbox({ silent: false });
  $('export-my-csv-btn').onclick = exportMyCsv;

  $('agent-submit-btn').onclick = async () => {
    const line = $('agent-line').value.trim();
    if (!line) {
      showToast('Paste a GHOST one-line report first.', { isError: true });
      return;
    }
    try {
      const res = await fetch('/api/agent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Device-Token': getDeviceToken()
        },
        body: JSON.stringify({
          text: line,
          source: 'paste',
          device_token: getDeviceToken(),
          turnstile_token: turnstileToken || undefined
        })
      });
      const data = await res.json();
      resetTurnstile();
      if (!res.ok) {
        showToast(data.error || 'Could not parse one-line report.', { isError: true });
        return;
      }
      $('agent-line').value = '';
      showToast(`Submitted one-line report: ${formatReportTitle(data.report)}!`);
      refreshPublicTally();
    } catch {
      showToast('You appear to be offline — use the main Report tab to save offline.', { isError: true });
    }
  };

  window.addEventListener('online', updateNetStatus);
  window.addEventListener('offline', updateNetStatus);

  // Deep-link shortcut support (?mode=now or ?mode=later)
  const params = new URLSearchParams(window.location.search);
  if (params.get('mode') === 'later') {
    openMenu('report');
    setReportMode('later');
  } else if (params.get('mode') === 'now') {
    requestLocation({ fillQuickInput: true });
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

init();
