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

let myReports = loadJson(STORAGE_KEYS.reports, []);
let usualJourney = loadJson(STORAGE_KEYS.usual, null);
let undoTimer = null;
let toastHideTimer = null;
let lastSubmittedLocalId = null;
let deferredInstallPrompt = null;
let turnstileSiteKey = '';
let turnstileToken = '';
let turnstileWidgetId = null;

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
    $('form-subtext').textContent = 'Pick roughly when it happened, choose the route and stop, and submit.';
    if (!$('occurred-at').value) {
      const earlier = new Date(Date.now() - 30 * 60 * 1000);
      $('occurred-at').value = toDatetimeLocalValue(earlier);
    }
  } else {
    $('form-heading').textContent = 'Report a ghost bus at your stop now';
    $('form-subtext').textContent = 'Share approximate location to pick the nearest stop, confirm your route, and tap submit.';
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
async function requestLocation() {
  const status = $('gps-status');
  if (!('geolocation' in navigator)) {
    status.textContent = 'Location unavailable — type your stop below.';
    return;
  }

  status.textContent = 'Finding nearest bus stop…';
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
        if (!$('stop-name').value) {
          selectStop(stops[0]);
        }
      } else {
        status.textContent = 'Coarse location saved (~100m). Type your stop name below.';
      }
    },
    () => {
      status.textContent = 'Location not shared — no problem, type your stop below.';
    },
    { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
  );
}

function selectStop(stop) {
  $('stop-name').value = stop.stop_name;
  $('stop-id').value = stop.stop_id || '';
  if (!$('route').value && Array.isArray(stop.routes) && stop.routes.length > 0) {
    setRouteValue(stop.routes[0]);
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

function populateStopDatalist() {
  const dl = $('stop-datalist');
  dl.innerHTML = SEED_STOPS.map(
    (s) => `<option value="${escapeHtml(s.stop_name)}">Stop ${escapeHtml(s.stop_id)} · Routes ${escapeHtml(s.routes.join(', '))}</option>`
  ).join('');
}

// --- Usual Journey ---
function renderUsualJourney() {
  const heroBtn = $('hero-usual-btn');
  const summary = $('usual-summary');
  const clearBtn = $('clear-usual-btn');

  if (usualJourney && usualJourney.route && usualJourney.stop_name) {
    const label = `Route ${usualJourney.route} · ${usualJourney.stop_name}`;
    heroBtn.textContent = `1-tap: Log ${label} NOW`;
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
  if (!values.route || !values.stop_name) {
    showToast('Enter a route and stop first to save your usual journey.', { isError: true });
    return;
  }
  usualJourney = {
    route: values.route.trim().toUpperCase(),
    stop_id: values.stop_id || '',
    stop_name: values.stop_name.trim(),
    direction: (values.direction || '').trim()
  };
  saveJson(STORAGE_KEYS.usual, usualJourney);
  renderUsualJourney();
  showToast(`Saved usual journey: Route ${usualJourney.route} at ${usualJourney.stop_name}.`);
}

// --- Submission & Offline Outbox ---
async function submitReport(payload) {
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

    const msg =
      result.status === 'duplicate'
        ? `Logged Route ${localRecord.route} (flagged as recent duplicate).`
        : result.status === 'pending'
          ? `Logged Route ${localRecord.route} (queued for moderation).`
          : `Ghost bus logged for Route ${localRecord.route}!`;

    showToast(msg, { undoLocalId: localRecord.local_id });
    refreshPublicTally();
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
  try {
    const res = await fetch('/api/health');
    if (!res.ok) return;
    const data = await res.json();
    turnstileSiteKey = String(data.turnstile_site_key || '').trim();
    if (!turnstileSiteKey) return;

    const container = $('turnstile-container');
    container.hidden = false;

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

    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.defer = true;
    script.onload = renderWidget;
    document.head.appendChild(script);
  } catch {
    // Ignore offline health check failure
  }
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
          <strong>Route ${escapeHtml(r.route)}</strong> · ${escapeHtml(r.stop_name)}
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
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const headers = ['occurred_at', 'report_mode', 'route', 'stop_name', 'direction', 'behaviour', 'note', 'status'];
  const rows = [headers.join(','), ...myReports.map((r) => headers.map((h) => esc(r[h])).join(','))];
  const blob = new Blob([rows.join('\n') + '\n'], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'my-ghost-bus-reports.csv';
  a.click();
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

    const routesEl = $('tally-routes');
    const routes = stats.by_route || [];
    if (routes.length === 0) {
      routesEl.innerHTML = '<li class="muted">No approved reports yet — be the first to log one!</li>';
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
              <strong>Route ${escapeHtml(r.route)}</strong> · ${escapeHtml(r.stop_name)}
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

// --- Network & Install Banner ---
function updateNetStatus() {
  const pill = $('net-status');
  if (navigator.onLine) {
    pill.textContent = 'Online';
    pill.classList.remove('offline');
    if (!turnstileSiteKey) {
      initTurnstile().then(() => syncOutbox({ silent: true }));
    } else {
      syncOutbox({ silent: true });
    }
  } else {
    pill.textContent = 'Offline (saving locally)';
    pill.classList.add('offline');
  }
}

function setupInstallBanner() {
  const banner = $('install-banner');
  const btn = $('install-btn');
  const text = $('install-text');

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    banner.hidden = false;
  });

  btn.onclick = async () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      banner.hidden = true;
    } else {
      text.textContent = 'On iPhone Safari: tap Share (square with arrow) then "Add to Home Screen".';
      btn.hidden = true;
    }
  };

  // Show helpful iPhone hint if running in mobile Safari and not already standalone
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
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

  if (usualJourney) {
    setRouteValue(usualJourney.route);
    $('stop-name').value = usualJourney.stop_name;
    $('stop-id').value = usualJourney.stop_id || '';
    $('direction').value = usualJourney.direction || '';
  }

  $('hero-now-btn').onclick = () => setReportMode('now', { scrollToForm: true, autoGps: true });
  $('hero-later-btn').onclick = () => setReportMode('later', { scrollToForm: true });
  $('mode-now-btn').onclick = () => setReportMode('now');
  $('mode-later-btn').onclick = () => setReportMode('later');

  $('hero-usual-btn').onclick = () => {
    if (!usualJourney) return;
    submitReport({
      report_mode: 'now',
      occurred_at: new Date().toISOString(),
      route: usualJourney.route,
      stop_id: usualJourney.stop_id || null,
      stop_name: usualJourney.stop_name,
      direction: usualJourney.direction || '',
      behaviour: 'disappeared',
      note: '',
      source: 'pwa'
    });
  };

  $('gps-btn').onclick = requestLocation;
  $('undo-btn').onclick = handleUndo;

  $('route').addEventListener('input', (e) => renderDirectionChips(e.target.value));
  $('stop-name').addEventListener('input', (e) => {
    const typed = e.target.value.trim().toLowerCase();
    const exact = SEED_STOPS.find((s) => s.stop_name.toLowerCase() === typed);
    $('stop-id').value = exact ? exact.stop_id : '';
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
    const stop_name = $('stop-name').value.trim();

    if (!route || !stop_name) {
      showToast('Please enter both a bus route and a stop name.', { isError: true });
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
      stop_id: $('stop-id').value || null,
      stop_name,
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
      showToast(`Submitted one-line report for Route ${data.report.route}!`);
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
    setReportMode('later', { scrollToForm: true });
  } else if (params.get('mode') === 'now') {
    setReportMode('now', { scrollToForm: true, autoGps: true });
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

init();
