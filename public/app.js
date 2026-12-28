// Spot Ghost Buses — mobile-first installable PWA client

import { createOutbox } from './outbox.js';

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

const USUAL_KEY = 'sgb_usual_journey';
const RECENT_KEY = 'sgb_recent_picks';

function loadRecentPicks() {
  const data = loadJson(RECENT_KEY, null);
  return {
    routes: Array.isArray(data?.routes) ? data.routes.slice(0, 3) : [],
    stops: Array.isArray(data?.stops) ? data.stops.slice(0, 3) : []
  };
}

function recordRecentPick({ route = '', stop_id = null, stop_name = '' } = {}) {
  const recent = loadRecentPicks();
  const cleanRoute = normalizeRouteInput(route);
  if (cleanRoute && isValidRoute(cleanRoute)) {
    recent.routes = [cleanRoute, ...recent.routes.filter((r) => r !== cleanRoute)].slice(0, 3);
  }
  if (stop_id && stop_name) {
    const code = String(stop_id);
    recent.stops = [
      { stop_id: code, stop_code: code, stop_name },
      ...recent.stops.filter((s) => String(s.stop_code || s.stop_id) !== code)
    ].slice(0, 3);
  }
  saveJson(RECENT_KEY, recent);
}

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

function makeUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
}

function timeoutSignal(ms) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  if (typeof AbortController === 'function') {
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), ms);
    return ctrl.signal;
  }
  return undefined;
}

const ROUTE_PATTERN = /^(?:[A-Z]{1,2}\d{1,3}[A-Z]?|\d{1,3}[A-Z]{0,2})$/;

function normalizeRouteInput(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/^ROUTE\s+/i, '')
    .replace(/\s+/g, '')
    .slice(0, 12);
}

function isValidRoute(route) {
  return Boolean(route) && ROUTE_PATTERN.test(route);
}

const outbox = createOutbox({
  indexedDB: window.indexedDB,
  newId: () => makeUuid(),
  readLegacy: () => {
    const rawReports = localStorage.getItem('sgb_my_reports');
    let reports = [];
    if (rawReports) {
      try {
        const parsed = JSON.parse(rawReports);
        if (Array.isArray(parsed)) reports = parsed;
      } catch {
        reports = [];
      }
    }
    return {
      rawReports,
      deviceToken: localStorage.getItem('sgb_device_token'),
      reports
    };
  },
  clearLegacy: ({ rawReports }, deviceToken) => {
    if (!localStorage.getItem('sgb_device_token')) localStorage.setItem('sgb_device_token', deviceToken);
    if (localStorage.getItem('sgb_my_reports') !== rawReports) return;
    localStorage.removeItem('sgb_my_reports');
  }
});
const reportChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('sgb-reports') : null;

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

function toDatetimeLocalValue(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function reportIncidentTime(mode, when, originalReport) {
  const originalTime = originalReport?.occurred_at;
  if (mode === 'now') {
    return (originalReport?.report_mode === 'now' && originalTime) || new Date().toISOString();
  }
  if (originalTime && when === toDatetimeLocalValue(new Date(originalTime))) return originalTime;
  const date = new Date(when);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatTime(iso) {
  try {
    return new Intl.DateTimeFormat('en-IE', {
      dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Europe/Dublin'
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

function setChildren(el, ...nodes) {
  if (!el) return;
  if (typeof el.replaceChildren === 'function') {
    el.replaceChildren(...nodes);
    return;
  }
  while (el.firstChild) el.removeChild(el.firstChild);
  for (const node of nodes) {
    el.appendChild(typeof node === 'string' ? document.createTextNode(node) : node);
  }
}

function getStopPool() {
  return [...dynamicStops, ...catalogueStops, ...SEED_STOPS];
}

function resolveStopInput(raw) {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return null;
  if (/^(?:stop\s*#?\s*)?\d{7,}$/i.test(cleaned)) {
    return { invalid: true, stop_id: null, stop_name: cleaned, matched: null };
  }
  const numMatch = cleaned.match(/^(?:stop\s*#?\s*)?(\d{1,6})$/i);
  const code = numMatch ? numMatch[1] : null;
  const catalog = getStopPool();
  const match = catalog.find((s) =>
    code
      ? String(s.stop_code || s.stop_id) === code
      : String(s.stop_name || '').toLowerCase() === cleaned.toLowerCase()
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

function hideStopSuggestions() {
  for (const id of ['quick-stop-suggestions', 'stop-suggestions', 'quick-route-suggestions', 'route-suggestions']) {
    const el = $(id);
    if (el) {
      el.hidden = true;
      setChildren(el);
    }
  }
}

async function ensureCanonicalRoutesLoaded() {
  if (canonicalRoutes.length > 0) return canonicalRoutes;
  if (routesLoadPromise) return routesLoadPromise;
  routesLoadPromise = fetch('/api/routes', { signal: timeoutSignal(8000) })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (Array.isArray(data?.routes) && data.routes.length > 0) {
        canonicalRoutes = data.routes;
        return canonicalRoutes;
      }
      return SEED_ROUTES;
    })
    .catch(() => SEED_ROUTES)
    .finally(() => {
      routesLoadPromise = null;
    });
  return routesLoadPromise;
}

async function ensureStopCatalogueLoaded() {
  if (catalogueStops.length > 0) return catalogueStops;
  if (stopsLoadPromise) return stopsLoadPromise;
  stopsLoadPromise = fetch('/api/stops/catalogue', { signal: timeoutSignal(10000) })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (Array.isArray(data?.stops) && data.stops.length > 0) {
        catalogueStops = data.stops;
        renderQuickStopHint($('quick-stop')?.value || '');
        return catalogueStops;
      }
      return SEED_STOPS;
    })
    .catch(() => SEED_STOPS)
    .finally(() => {
      stopsLoadPromise = null;
    });
  return stopsLoadPromise;
}

function getRoutePool() {
  return canonicalRoutes.length > 0 ? canonicalRoutes : SEED_ROUTES;
}

function filterCanonicalRoutes(raw, limit = 12) {
  const q = String(raw || '').trim().toUpperCase();
  const pool = getRoutePool();
  if (!q) {
    const recentCodes = loadRecentPicks().routes;
    const recentItems = recentCodes
      .map((code) => {
        const found = pool.find((r) => String(r.route || '').toUpperCase() === code);
        return found ? { ...found, _recent: true } : { route: code, name: '', _recent: true };
      });
    const rest = pool.filter((r) => !recentCodes.includes(String(r.route || '').toUpperCase()));
    return [...recentItems, ...rest].slice(0, limit);
  }
  const exact = [];
  const starts = [];
  const contains = [];
  for (const r of pool) {
    const code = String(r.route || '').toUpperCase();
    const name = String(r.name || '').toUpperCase();
    if (code === q) exact.push(r);
    else if (code.startsWith(q)) starts.push(r);
    else if (code.includes(q) || name.includes(q)) contains.push(r);
  }
  return [...exact, ...starts, ...contains].slice(0, limit);
}

function syncQuickClearButtons() {
  const rc = $('quick-route-clear');
  if (rc && $('quick-route')) rc.hidden = !$('quick-route').value.trim();
  const sc = $('quick-stop-clear');
  if (sc && $('quick-stop')) sc.hidden = !$('quick-stop').value.trim();
}

function selectCanonicalRoute(routeObj, { strike = true, autoAdvance = false } = {}) {
  const code = String(routeObj?.route || routeObj || '').trim().toUpperCase();
  if (!code) return;
  const prev = $('route')?.value?.trim().toUpperCase() || '';
  setRouteValue(code);
  if (prev !== code && $('direction')) $('direction').value = '';
  hideStopSuggestions();
  syncQuickClearButtons();
  if (strike && code !== lastLightningRoute) {
    lastLightningRoute = code;
    triggerLightningStrike();
  }
  if (autoAdvance && $('home-screen') && !$('home-screen').hidden && $('quick-stop') && !$('quick-stop').value.trim()) {
    try { $('quick-stop').focus({ preventScroll: true }); } catch {}
  }
}

function renderRouteSuggestions(containerId, routes) {
  const el = $(containerId);
  if (!el) return;
  setChildren(el);
  if (!Array.isArray(routes) || routes.length === 0) {
    el.hidden = true;
    return;
  }
  for (const r of routes.slice(0, 10)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'stop-suggestion-btn';
    btn.setAttribute('role', 'option');
    const title = document.createElement('span');
    const codeSpan = document.createElement('span');
    codeSpan.className = 'stop-suggestion-code';
    codeSpan.textContent = r.route;
    title.appendChild(codeSpan);
    if (r.name) title.appendChild(document.createTextNode(r.name));
    if (r._recent) {
      const tag = document.createElement('span');
      tag.className = 'stop-suggestion-recent';
      tag.textContent = 'Recent';
      title.appendChild(tag);
    }
    btn.appendChild(title);
    btn.onmousedown = (e) => {
      e.preventDefault();
      selectCanonicalRoute(r, { autoAdvance: containerId === 'quick-route-suggestions' });
    };
    btn.onclick = () => selectCanonicalRoute(r, { autoAdvance: containerId === 'quick-route-suggestions' });
    el.appendChild(btn);
  }
  el.hidden = false;
}

async function resolveCanonicalRouteClient(raw) {
  const norm = normalizeRouteInput(raw);
  if (!norm) return { ok: true, route: '' };
  if (!isValidRoute(norm)) {
    return { ok: false, error: 'Enter a valid Dublin bus route (for example 14, 39A, C1, or S6).' };
  }
  const pool = await ensureCanonicalRoutesLoaded();
  if (canonicalRoutes.length > 0) {
    const match = pool.find((r) => String(r.route || '').toUpperCase() === norm);
    if (!match) {
      return { ok: false, error: 'Choose a valid Dublin bus route from the canonical route list (for example 14, 39A, C1, or S6).' };
    }
    return { ok: true, route: String(match.route).toUpperCase() };
  }
  return { ok: true, route: norm };
}

function selectCanonicalStop(stop) {
  const code = String(stop.stop_code || stop.stop_id || '');
  const name = String(stop.stop_name || '');
  if (!dynamicStops.some((s) => String(s.stop_code || s.stop_id) === code)) {
    dynamicStops = [stop, ...dynamicStops];
  }
  if ($('stop-id')) $('stop-id').value = code;
  if ($('stop-name')) $('stop-name').value = name || code;
  if ($('quick-stop')) $('quick-stop').value = code || name;
  renderQuickStopHint(code || name);
  hideStopSuggestions();
  syncQuickClearButtons();
}

function renderStopSuggestions(containerId, stops) {
  const el = $(containerId);
  if (!el) return;
  setChildren(el);
  if (!Array.isArray(stops) || stops.length === 0) {
    el.hidden = true;
    return;
  }
  for (const s of stops.slice(0, 8)) {
    const code = String(s.stop_code || s.stop_id || '');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'stop-suggestion-btn';
    btn.setAttribute('role', 'option');
    const title = document.createElement('span');
    if (code) {
      const codeSpan = document.createElement('span');
      codeSpan.className = 'stop-suggestion-code';
      codeSpan.textContent = code;
      title.appendChild(codeSpan);
    }
    title.appendChild(document.createTextNode(s.stop_name || `Stop ${code}`));
    if (s._recent) {
      const tag = document.createElement('span');
      tag.className = 'stop-suggestion-recent';
      tag.textContent = 'Recent';
      title.appendChild(tag);
    }
    btn.appendChild(title);
    if (Array.isArray(s.routes) && s.routes.length > 0) {
      const routesEl = document.createElement('span');
      routesEl.className = 'stop-suggestion-routes';
      routesEl.textContent = `Routes: ${s.routes.slice(0, 6).join(', ')}`;
      btn.appendChild(routesEl);
    }
    btn.onmousedown = (e) => {
      e.preventDefault();
      selectCanonicalStop(s);
    };
    btn.onclick = () => selectCanonicalStop(s);
    el.appendChild(btn);
  }
  el.hidden = false;
}

function activeRouteFilter() {
  const raw = ($('route')?.value || $('quick-route')?.value || '').trim();
  const norm = normalizeRouteInput(raw);
  return isValidRoute(norm) ? norm : '';
}

function filterLocalStops(raw, route = '', limit = 12) {
  const q = String(raw || '').trim().toLowerCase();
  const seen = new Set();
  const exact = [];
  const matches = [];
  const cap = Math.max(limit * 2, 24);
  const recentStops = !q && !route ? loadRecentPicks().stops.map((s) => ({ ...s, _recent: true })) : [];
  for (const s of [...recentStops, ...getStopPool()]) {
    const code = String(s.stop_code || s.stop_id || '');
    if (seen.has(code)) continue;
    if (route && !s._recent && (!Array.isArray(s.routes) || !s.routes.includes(route))) continue;
    const name = String(s.stop_name || '').toLowerCase();
    const codeLower = code.toLowerCase();
    if (!q || codeLower.includes(q) || name.includes(q)) {
      seen.add(code);
      if (q && codeLower === q) exact.push(s);
      else matches.push(s);
      if (exact.length + matches.length >= cap) break;
    }
  }
  return [...exact, ...matches].slice(0, limit);
}

function scheduleStopSearch(raw, suggestionBoxId = null) {
  const q = String(raw || '').trim();
  const route = activeRouteFilter();
  if (stopSearchTimer) clearTimeout(stopSearchTimer);
  if (suggestionBoxId) {
    const local = filterLocalStops(q, route);
    renderStopSuggestions(suggestionBoxId, local.length ? local : filterLocalStops(q));
  }
  if (catalogueStops.length === 0) {
    void ensureStopCatalogueLoaded().then(() => {
      if (suggestionBoxId && $(suggestionBoxId) && !$(suggestionBoxId).hidden) {
        const refreshed = filterLocalStops(q, route);
        renderStopSuggestions(suggestionBoxId, refreshed.length ? refreshed : filterLocalStops(q));
      }
    });
  }
  if (!navigator.onLine) return;
  if (!q && !route) return;
  if (catalogueStops.length > 0) return;
  stopSearchTimer = setTimeout(async () => {
    try {
      const params = new URLSearchParams({ limit: '15' });
      if (q) params.set('q', q);
      if (route) params.set('route', route);
      const res = await fetch(`/api/stops/search?${params.toString()}`, {
        signal: timeoutSignal(8000)
      });
      if (!res.ok) return;
      const data = await res.json();
      if (!Array.isArray(data.stops) || data.stops.length === 0) return;
      dynamicStops = data.stops;
      populateStopDatalist(data.stops);
      renderQuickStopHint($('quick-stop')?.value || '');
      if (suggestionBoxId) {
        renderStopSuggestions(suggestionBoxId, data.stops);
      }
    } catch {
      // Offline or transient error — keep cached/seed stops
    }
  }, q ? 180 : 40);
}

async function resolveCanonicalStopClient(raw) {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return { ok: true, stop: null };
  let resolved = resolveStopInput(cleaned);
  if (resolved?.invalid) {
    return { ok: false, error: 'Choose a valid Dublin bus stop from the stop list (for example 2825).' };
  }
  if (resolved?.matched) {
    return { ok: true, stop: resolved };
  }
  if (catalogueStops.length === 0) {
    await ensureStopCatalogueLoaded();
    resolved = resolveStopInput(cleaned);
    if (resolved?.matched) {
      return { ok: true, stop: resolved };
    }
    if (catalogueStops.length > 0 && navigator.onLine) {
      return { ok: false, error: 'Choose a valid Dublin bus stop from the canonical stop list (for example 2825).' };
    }
  } else if (navigator.onLine) {
    return { ok: false, error: 'Choose a valid Dublin bus stop from the canonical stop list (for example 2825).' };
  }
  if (!navigator.onLine) {
    if (catalogueStops.length > 0) {
      return { ok: false, error: 'Choose a valid Dublin bus stop from the canonical stop list (for example 2825).' };
    }
    if (resolved?.stop_id) return { ok: true, stop: resolved };
    return { ok: false, error: 'Offline: enter a 1–6 digit Dublin stop number or pick a stop from the list.' };
  }
  try {
    const query = resolved?.stop_id || cleaned;
    const res = await fetch(`/api/stops/search?q=${encodeURIComponent(query)}&limit=10`, {
      signal: timeoutSignal(8000)
    });
    if (res.ok) {
      const data = await res.json();
      const stops = Array.isArray(data.stops) ? data.stops : [];
      if (stops.length) {
        dynamicStops = stops;
        const exact = stops.find((s) =>
          resolved?.stop_id
            ? String(s.stop_code || s.stop_id) === resolved.stop_id
            : String(s.stop_name || '').toLowerCase() === cleaned.toLowerCase()
        );
        if (exact) {
          return {
            ok: true,
            stop: {
              stop_id: String(exact.stop_code || exact.stop_id),
              stop_name: exact.stop_name,
              matched: exact
            }
          };
        }
      }
    }
  } catch {
    if (resolved?.stop_id) return { ok: true, stop: resolved };
  }
  return { ok: false, error: 'Choose a valid Dublin bus stop from the canonical stop list (for example 2825).' };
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

let myReports = [];
let usualJourney = loadJson(USUAL_KEY, null);
let undoTimer = null;
let undoTickInterval = null;
let toastHideTimer = null;
let lastSubmittedLocalId = null;
let deferredInstallPrompt = null;
let turnstileSiteKey = '';
let turnstileToken = '';
let turnstileWidgetId = null;
let turnstileInitPromise = null;
let turnstileReady = false;
let turnstileExecuting = false;
let isSubmitting = false;
let syncing = false;
let resyncPending = null;
let syncTimer;
let editingReport = null;
let stopSearchTimer = null;
let dynamicStops = [];
let catalogueStops = [];
let stopsLoadPromise = null;
let canonicalRoutes = [];
let routesLoadPromise = null;
let routeLightningTimer = null;
let lastLightningRoute = '';
let lastLightningAt = 0;
let gpsEnabled = false;
let gpsRequest = 0;

function triggerLightningStrike({ force = false } = {}) {
  const layer = $('lightning-layer');
  if (!layer) return;
  const now = Date.now();
  if (!force && now - lastLightningAt < 500) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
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
  if (undoTickInterval) {
    clearInterval(undoTickInterval);
    undoTickInterval = null;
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
    let remainingSecs = 10;
    undoBtn.textContent = `Undo (${remainingSecs}s)`;
    undoBtn.hidden = false;
    undoTickInterval = setInterval(() => {
      remainingSecs -= 1;
      if (remainingSecs > 0) {
        undoBtn.textContent = `Undo (${remainingSecs}s)`;
      } else {
        clearInterval(undoTickInterval);
        undoTickInterval = null;
      }
    }, 1000);
    undoTimer = setTimeout(() => {
      if (undoTickInterval) {
        clearInterval(undoTickInterval);
        undoTickInterval = null;
      }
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
  const id = lastSubmittedLocalId;
  if (!id) return;
  lastSubmittedLocalId = null;
  const undoBtn = $('undo-btn');
  if (undoBtn) undoBtn.hidden = true;
  if (undoTimer) {
    clearTimeout(undoTimer);
    undoTimer = null;
  }
  if (undoTickInterval) {
    clearInterval(undoTickInterval);
    undoTickInterval = null;
  }
  await cancelReport(id);
}

// --- Tabs ---
function switchTab(tabName) {
  const tabs = ['report', 'tally', 'mine', 'evidence', 'bug'];
  for (const name of tabs) {
    const btn = $(`tab-${name}`);
    const panel = $(`panel-${name}`);
    const active = name === tabName;
    btn.setAttribute('aria-selected', String(active));
    btn.tabIndex = active ? 0 : -1;
    panel.hidden = !active;
  }
  if (tabName === 'tally') {
    refreshPublicTally();
  } else if (tabName === 'mine') {
    renderMyReports();
  }
}

// --- Report Mode (Now vs Later) ---
function setReportMode(mode) {
  const isLater = mode === 'later';
  $('report-mode').value = isLater ? 'later' : 'now';
  $('mode-now-btn').className = `btn btn-small ${isLater ? 'btn-secondary' : 'btn-primary'}`;
  $('mode-later-btn').className = `btn btn-small ${isLater ? 'btn-primary' : 'btn-secondary'}`;

  $('gps-block').hidden = isLater;
  $('when-block').hidden = !isLater;

  if (isLater) {
    // Clear live GPS coordinates so earlier incidents never leak current location
    setGpsOff();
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

  if (editingReport) {
    $('form-heading').textContent = 'Edit your saved report';
    $('form-subtext').textContent = 'Keep the original incident time or change the report mode or date.';
  }
  if ($('cancel-edit-btn')) $('cancel-edit-btn').hidden = !editingReport;
  switchTab('report');
}

// --- GPS Toggle (coarse location only — never overwrites route or stop) ---
function updateGpsUi(state, message = '') {
  const quickBtn = $('quick-gps-btn');
  const formBtn = $('gps-btn');
  const status = $('gps-status');
  const quickStatus = $('quick-gps-status');
  const isOn = state === 'on';
  const isLoading = state === 'loading';

  if (quickBtn) {
    quickBtn.classList.toggle('active', isOn);
    quickBtn.setAttribute('aria-pressed', String(isOn));
    const label = quickBtn.querySelector('.gps-btn-text');
    if (label) label.textContent = isLoading ? 'GPS…' : isOn ? 'GPS on' : 'GPS';
  }
  if (formBtn) {
    formBtn.classList.toggle('active', isOn);
    formBtn.setAttribute('aria-pressed', String(isOn));
    const label = formBtn.querySelector('.gps-btn-text');
    if (label) label.textContent = isLoading ? 'Getting GPS…' : isOn ? 'GPS on' : 'Turn GPS on';
  }
  if (status) {
    status.textContent = message;
  }
  if (quickStatus) quickStatus.textContent = message;
}

function setGpsOff({ announce = false } = {}) {
  gpsEnabled = false;
  gpsRequest++;
  for (const id of ['nearby-stops', 'quick-nearby-stops']) setChildren($(id));
  updateGpsUi('off', '');
  if (announce) showToast('GPS turned off.');
}

function toggleGps() {
  if (gpsEnabled) {
    setGpsOff({ announce: true });
    return;
  }
  requestLocation();
}

function requestLocation() {
  if (!('geolocation' in navigator)) {
    updateGpsUi('off', 'Location unavailable on this device.');
    showToast('GPS is unavailable on this device.', { isError: true });
    return;
  }

  updateGpsUi('loading', 'Turning GPS on…');
  const request = ++gpsRequest;
  const catalogueReady = ensureStopCatalogueLoaded();
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      await catalogueReady;
      if (request !== gpsRequest) return;
      const { latitude, longitude } = pos.coords;
      const stops = [...new Map(getStopPool().map(stop => [stop.stop_code || stop.stop_id, stop])).values()]
        .filter(stop => Number.isFinite(stop.lat) && Number.isFinite(stop.lon))
        .map(stop => ({ ...stop, distance_m: haversineMeters(latitude, longitude, stop.lat, stop.lon) }))
        .filter(stop => stop.distance_m <= 1500)
        .sort((a, b) => a.distance_m - b.distance_m).slice(0, 3);
      gpsEnabled = true;
      updateGpsUi('on', stops.length ? 'Nearby stops from this device. Your GPS location is not shared.' :
        'No nearby stops in this device’s catalogue. You can still enter a stop manually.');
      for (const id of ['nearby-stops', 'quick-nearby-stops']) renderNearbyStops($(id), stops);
    },
    () => {
      if (request !== gpsRequest) return;
      gpsEnabled = false;
      updateGpsUi('off', 'Location not shared.');
      showToast('Location permission not granted.', { isError: true });
    },
    { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
  );
}

function selectStop(stop) {
  const stopId = stop.stop_code || stop.stop_id || '';
  $('stop-name').value = stop.stop_name;
  $('stop-id').value = stopId;
  if ($('quick-stop')) {
    $('quick-stop').value = stopId || stop.stop_name;
    renderQuickStopHint($('quick-stop').value);
  }
}

function renderNearbyStops(row, stops) {
  setChildren(row);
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
  const key = String(route || '').trim().toUpperCase();
  const match =
    getRoutePool().find((r) => String(r.route || '').toUpperCase() === key && Array.isArray(r.directions) && r.directions.length) ||
    SEED_ROUTES.find((r) => r.route.toUpperCase() === key);
  const dirs = match?.directions?.length ? match.directions : ['Inbound (City Centre)', 'Outbound'];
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
  saveJson(USUAL_KEY, usualJourney);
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
  setChildren($('tally-hour-values'), hours.map(({ hour, count }) => {
    const item = document.createElement('li');
    item.textContent = `${String(hour).padStart(2, '0')}:00 — ${count}`;
    return item;
  }));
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

// --- Submission & Offline Outbox ---
async function reloadReports({ notify = false } = {}) {
  myReports = await outbox.list();
  renderMyReports();
  if (notify) reportChannel?.postMessage('updated');
}

function reportStorageError() {
  showToast('Report storage is unavailable on this device. Your report may not have been saved.', { isError: true });
}

async function submitReport(payload, editId = null) {
  if (isSubmitting) return false;
  setSubmittingState(true);
  try {
    const record = {
      local_id: editId || makeUuid(),
      server_id: null,
      synced: false,
      created_at: new Date().toISOString(),
      ...payload
    };
    await outbox.put(record);
    recordRecentPick(record);
    await reloadReports({ notify: true });
    showToast(navigator.onLine ? 'Report saved on this device — sending…' :
      'Saved offline — will sync when you reconnect.', { undoLocalId: record.local_id });
    if (!navigator.onLine && 'serviceWorker' in navigator) {
      navigator.serviceWorker.ready
        .then((reg) => reg.sync?.register?.('sgb-outbox-sync'))
        .catch(() => {});
    }
    void syncOutbox({ feedbackId: record.local_id, retryChallenge: true });
    return true;
  } catch {
    reportStorageError();
    return false;
  } finally {
    setSubmittingState(false);
  }
}

async function sendToServer(record, deviceToken) {
  const token = turnstileToken;
  try {
    const res = await fetch('/api/reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Device-Token': deviceToken },
      signal: timeoutSignal(15000),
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
        source: record.source || 'pwa',
        turnstile_token: token || undefined
      })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok && data.id) {
      return { ok: true, id: data.id, status: data.status, createdAt: data.created_at };
    }
    // The check was switched on after this page loaded: fetch the site key again before retrying.
    if (res.status === 403 && data.code === 'turnstile' && !turnstileSiteKey) turnstileReady = false;
    const delay = Number(res.headers.get('Retry-After'));
    return {
      ok: false,
      challenge: res.status === 403 && data.code === 'turnstile',
      retry: res.status === 429 || res.status >= 500 || res.ok,
      delay: delay > 0 ? Math.min(delay, 86400) * 1000 : null,
      error: data.error || `Server error (${res.status}). Report kept on this device.`
    };
  } catch {
    return { ok: false, retry: true, error: 'Connection unavailable. Report kept on this device.' };
  } finally {
    if (token) resetTurnstile();
  }
}

function resetTurnstile() {
  turnstileToken = '';
  turnstileExecuting = false;
  if (turnstileWidgetId !== null) {
    try { window.turnstile?.reset(turnstileWidgetId); } catch {}
  }
}

function loadTurnstileScript() {
  if (window.turnstile) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    const finish = (error) => {
      clearTimeout(timeout);
      if (error) {
        script.remove();
        reject(error);
      } else resolve();
    };
    const timeout = setTimeout(() => finish(new Error('Bot check timed out.')), 10000);
    script.onload = () => finish();
    script.onerror = () => finish(new Error('Could not load bot check.'));
    document.head.appendChild(script);
  });
}

async function initTurnstile() {
  if (turnstileReady) return true;
  if (turnstileInitPromise) return turnstileInitPromise;
  if (!navigator.onLine) return false;
  turnstileInitPromise = (async () => {
    const res = await fetch('/api/health', { signal: timeoutSignal(8000) });
    if (!res.ok) throw new Error('Unable to check bot-check configuration.');
    const data = await res.json();
    turnstileSiteKey = String(data.turnstile_site_key || '').trim();
    if (turnstileSiteKey) {
      await loadTurnstileScript();
      $('turnstile-bar').hidden = false;
      turnstileWidgetId = window.turnstile.render($('turnstile-container'), {
        sitekey: turnstileSiteKey,
        action: data.turnstile_action || 'report',
        execution: 'execute',
        callback: token => {
          turnstileToken = token;
          turnstileExecuting = false;
          queueMicrotask(() => void syncOutbox());
        },
        'expired-callback': () => { turnstileToken = ''; turnstileExecuting = false; },
        'error-callback': () => {
          turnstileToken = '';
          turnstileExecuting = false;
          showToast('Bot check unavailable. Your report is saved; try Sync queued again.', { isError: true });
        }
      });
    }
    turnstileReady = true;
    return true;
  })().catch(() => false).finally(() => {
    turnstileInitPromise = null;
  });
  return turnstileInitPromise;
}

function executeTurnstile() {
  if (!turnstileExecuting && !turnstileToken) {
    turnstileExecuting = true;
    window.turnstile.execute(turnstileWidgetId);
  }
}

async function cancelReport(id) {
  try {
    const remaining = await outbox.change(id, record => record.server_id || record.delivery === 'sending' || record.uncertain
      ? { ...record, cancel_requested: true, retry_at: 0, error: '' }
      : null);
    await reloadReports({ notify: true });
    showToast(remaining ? 'Undo requested — waiting for server confirmation.' : 'Report undone.');
    if (remaining) void syncOutbox({ feedbackId: id });
  } catch {
    reportStorageError();
  }
}

async function completeCancellation(record, deviceToken) {
  const pending = !record.server_id;
  let res;
  try {
    res = await fetch(`/api/reports/${encodeURIComponent(record.server_id || record.local_id)}${pending ? '?pending=1' : ''}`, {
      method: 'DELETE',
      headers: { 'X-Device-Token': deviceToken },
      signal: timeoutSignal(15000)
    });
  } catch {
    // Keep the request queued for the next connection.
  }
  if (res?.ok || (!pending && res?.status === 404)) {
    await outbox.change(record.local_id, () => null);
    showToast('Report undone.');
    refreshPublicTally();
  } else if (res && res.status < 500 && res.status !== 429 && res.status !== 404) {
    const data = await res.json().catch(() => ({}));
    await outbox.change(record.local_id, current => ({
      ...current, cancel_requested: false, delivery: 'cancel_failed', error: data.error || 'Could not withdraw report.'
    }));
    showToast(data.error || 'Could not withdraw report.', { isError: true });
  } else {
    await outbox.change(record.local_id, current => ({ ...current, retry_at: Date.now() + 30000 }));
  }
}

async function drainOutbox({ silent, feedbackId, retryChallenge }) {
  const { deviceToken } = await outbox.ready();
  let entries = await outbox.list();
  if (!navigator.onLine) {
    if (!silent) showToast('Still offline — your reports are saved.', { isError: true });
    return;
  }
  for (const item of entries) {
    if (item.cancel_requested && !(item.retry_at > Date.now())) await completeCancellation(item, deviceToken);
  }

  entries = (await outbox.list()).reverse();
  const queued = entries.filter(item => !item.cancel_requested && !item.synced &&
    !['failed', 'cancel_failed'].includes(item.delivery) && !(item.retry_at > Date.now()));
  if (!queued.length) {
    if (!silent) showToast(entries.some(item => item.retry_at > Date.now()) ?
      'Reports are saved and waiting to retry.' : 'No reports ready to sync.');
    return;
  }
  if (!await initTurnstile()) {
    if (!silent || feedbackId) showToast('Could not check the connection. Your report is saved and will retry.', {
      isError: true, undoLocalId: feedbackId
    });
    return;
  }

  let sent = 0;
  for (const item of queued) {
    if (item.delivery === 'challenge' && !retryChallenge && !turnstileToken) continue;
    if (turnstileSiteKey && !turnstileToken) {
      executeTurnstile();
      if (!silent || feedbackId) showToast('Report saved. Complete the bot check to send it.', {
        undoLocalId: feedbackId
      });
      break;
    }
    if (!navigator.onLine) break;
    const claimed = await outbox.change(item.local_id, current => current.cancel_requested || current.synced
      ? current : { ...current, delivery: 'sending' });
    if (!claimed || claimed.cancel_requested || claimed.synced) continue;
    const result = await sendToServer(claimed, deviceToken);
    const saved = await outbox.change(item.local_id, current => {
      if (result.ok) return {
        ...current, synced: true, server_id: result.id, status: result.status, delivery: null,
        retry_at: 0, error: '', uncertain: false, synced_at: result.createdAt || new Date().toISOString()
      };
      const attempts = (current.attempts || 0) + 1;
      return {
        ...current, attempts, error: result.error, uncertain: result.retry || current.uncertain,
        delivery: result.challenge ? 'challenge' : result.retry ? 'retry' : 'failed',
        retry_at: result.retry ? Date.now() + (result.delay || Math.min(300000, 3000 * 2 ** attempts)) : 0
      };
    });
    if (saved?.cancel_requested) {
      await completeCancellation(saved, deviceToken);
    } else if (result.ok) {
      sent++;
      if (item.local_id === feedbackId && lastSubmittedLocalId === feedbackId) {
        showToast(`Logged ${formatReportTitle(item)}${result.status === 'approved' ? '' : ` (${result.status})`}.`, {
          undoLocalId: item.local_id
        });
      }
    } else if (!silent || item.local_id === feedbackId) {
      showToast(result.error, { isError: true, undoLocalId: item.local_id === feedbackId ? feedbackId : null });
    }
    if (result.challenge || result.retry) break;
  }
  if (sent) {
    refreshPublicTally();
    if (!silent) showToast(`Synced ${sent} report${sent === 1 ? '' : 's'}.`);
  }
}

async function syncOutbox({ silent = true, feedbackId = null, retryChallenge = !silent } = {}) {
  if (syncing) {
    resyncPending = {
      silent: resyncPending ? resyncPending.silent && silent : silent,
      feedbackId: feedbackId || resyncPending?.feedbackId || null,
      retryChallenge: Boolean(resyncPending?.retryChallenge || retryChallenge)
    };
    return;
  }
  syncing = true;
  clearTimeout(syncTimer);
  try {
    const drain = () => drainOutbox({ silent, feedbackId, retryChallenge });
    if (navigator.locks) await navigator.locks.request('sgb-outbox-sync', drain);
    else await drain();
    await reloadReports({ notify: true });
    if (navigator.onLine) {
      const unresolved = myReports.filter(item => item.cancel_requested ||
        (!item.synced && !['failed', 'challenge', 'cancel_failed'].includes(item.delivery)));
      if (unresolved.length && !turnstileExecuting) {
        const next = Math.min(...unresolved.map(item => item.retry_at || Date.now() + (turnstileToken ? 100 : 15000)));
        syncTimer = setTimeout(syncOutbox, Math.max(100, next - Date.now()));
      }
    }
  } catch {
    reportStorageError();
  } finally {
    syncing = false;
    if (resyncPending) {
      const nextOpts = resyncPending;
      resyncPending = null;
      queueMicrotask(() => void syncOutbox(nextOpts));
    }
  }
}

// --- Render My Reports ---
function renderMyReports() {
  const list = $('my-reports-list');
  const queuedCount = myReports.filter(r => r.cancel_requested ||
    (!r.synced && !['failed', 'cancel_failed'].includes(r.delivery))).length;
  $('outbox-count').textContent = String(queuedCount);

  if (myReports.length === 0) {
    list.innerHTML = '<li class="muted">No reports logged on this device yet.</li>';
    return;
  }

  list.innerHTML = myReports
    .map((r) => {
      const badgeClass = r.synced && !r.cancel_requested ? 'synced' : 'queued';
      const badgeText = r.cancel_requested ? 'withdrawal queued' :
        ({ failed: 'needs editing', challenge: 'needs bot check', sending: 'sending', retry: 'waiting to retry',
          cancel_failed: 'withdrawal failed' }[r.delivery] ?? (r.synced ? r.status || 'synced' : 'queued'));
      const canWithdraw = r.synced && !r.cancel_requested && Date.now() - Date.parse(r.synced_at || r.created_at) < 300000;
      return `<li class="report-item">
        <div>
          <strong>${escapeHtml(formatReportTitle(r))}</strong>
          <div class="muted">${escapeHtml(formatTime(r.occurred_at))} · ${escapeHtml(BEHAVIOUR_LABELS[r.behaviour] || r.behaviour)}</div>
          ${r.note ? `<div class="muted">"${escapeHtml(r.note)}"</div>` : ''}
          <span class="badge ${badgeClass}">${escapeHtml(badgeText)}</span>
          ${r.error ? `<div class="muted">${escapeHtml(r.error)}</div>` : ''}
        </div>
        <div class="row-actions">
          ${r.delivery === 'failed' ? `<button type="button" class="btn btn-secondary btn-small" data-edit-id="${escapeHtml(r.local_id)}">Edit report</button>` : ''}
          ${canWithdraw ? `<button type="button" class="btn btn-secondary btn-small" data-withdraw-id="${escapeHtml(r.local_id)}">Withdraw report</button>` : ''}
          ${!r.cancel_requested ? `<button type="button" class="btn btn-secondary btn-small" data-delete-id="${escapeHtml(r.local_id)}">${r.synced ? 'Remove local copy' : 'Cancel report'}</button>` : ''}
        </div>
      </li>`;
    })
    .join('');

  list.querySelectorAll('[data-delete-id]').forEach((btn) => {
    btn.onclick = async () => {
      const id = btn.getAttribute('data-delete-id');
      const report = myReports.find(r => r.local_id === id);
      if (!report?.synced) return cancelReport(id);
      try {
        await outbox.change(id, current => current.cancel_requested ? current : null);
        await reloadReports({ notify: true });
      } catch {
        reportStorageError();
      }
    };
  });
  list.querySelectorAll('[data-withdraw-id]').forEach(btn => {
    btn.onclick = () => cancelReport(btn.dataset.withdrawId);
  });
  list.querySelectorAll('[data-edit-id]').forEach(btn => {
    btn.onclick = () => {
      const report = myReports.find(r => r.local_id === btn.dataset.editId);
      if (!report) return;
      editingReport = report;
      openMenu('report');
      $('occurred-at').value = toDatetimeLocalValue(new Date(report.occurred_at));
      setReportMode(report.report_mode);
      setRouteValue(report.route);
      $('stop-name').value = report.stop_id || report.stop_name || '';
      $('stop-name').dispatchEvent(new Event('input'));
      $('direction').value = report.direction;
      $('behaviour').value = report.behaviour;
      $('note').value = report.note;
      $('extra-details').open = true;
      $('route').focus();
      showToast('Edit the saved report, then submit it again.');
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
              <span>${Number(s.count) || 0}</span>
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
            <span>${Number(r.count) || 0}</span>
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
          <span>${Number(b.count) || 0}</span>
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
  hideStopSuggestions();
  $('home-screen').hidden = true;
  $('menu-sheet').hidden = false;
  $('menu-toggle-btn').setAttribute('aria-expanded', 'true');
  switchTab(tabName);
  try { $(`tab-${tabName}`).focus({ preventScroll: true }); } catch {}
  window.scrollTo(0, 0);
}

function closeMenu() {
  hideStopSuggestions();
  if (editingReport) {
    editingReport = null;
    setReportMode($('report-mode').value);
  }
  $('menu-sheet').hidden = true;
  $('home-screen').hidden = false;
  $('menu-toggle-btn').setAttribute('aria-expanded', 'false');
  try { $('menu-toggle-btn').focus({ preventScroll: true }); } catch {}
  updateLiveTimestamp();
  window.scrollTo(0, 0);
}

// --- Network & Install Banner ---
function updateNetStatus() {
  const pill = $('net-status');
  if (navigator.onLine) {
    pill.textContent = 'Online';
    pill.classList.remove('offline');
    pill.hidden = true;
    void syncOutbox({ retryChallenge: true });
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
      const iosModal = $('ios-install-modal');
      if (iosModal && !iosModal.open) {
        if (typeof iosModal.showModal === 'function') iosModal.showModal();
        else iosModal.setAttribute('open', '');
      } else {
        showToast('On iPhone Safari: tap Share (square with arrow), then "Add to Home Screen".');
      }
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
  if (reportChannel) reportChannel.onmessage = () => void reloadReports().catch(reportStorageError);
  void reloadReports().catch(reportStorageError);
  updateNetStatus();
  setupInstallBanner();
  updateLiveTimestamp();
  setInterval(() => {
    if (!document.hidden && !$('home-screen').hidden) updateLiveTimestamp();
  }, 60000);

  if (usualJourney) {
    if (usualJourney.route) setRouteValue(usualJourney.route);
    $('stop-name').value = usualJourney.stop_name || '';
    $('stop-id').value = usualJourney.stop_id || '';
    $('direction').value = usualJourney.direction || '';
    $('quick-stop').value = usualJourney.stop_id || usualJourney.stop_name || '';
    renderQuickStopHint($('quick-stop').value);
  }
  syncQuickClearButtons();

  if ($('quick-route-clear')) {
    $('quick-route-clear').onclick = () => {
      $('quick-route').value = '';
      $('route').value = '';
      $('direction').value = '';
      lastLightningRoute = '';
      renderDirectionChips('');
      hideStopSuggestions();
      syncQuickClearButtons();
      $('quick-route').focus({ preventScroll: true });
    };
  }
  if ($('quick-stop-clear')) {
    $('quick-stop-clear').onclick = () => {
      $('quick-stop').value = '';
      $('stop-name').value = '';
      $('stop-id').value = '';
      renderQuickStopHint('');
      hideStopSuggestions();
      syncQuickClearButtons();
      $('quick-stop').focus({ preventScroll: true });
    };
  }

  $('menu-toggle-btn').onclick = () => openMenu('report');
  $('menu-close-btn').onclick = closeMenu;

  const infoModal = $('info-modal');
  const openInfo = () => {
    if (infoModal && !infoModal.open) { if (typeof infoModal.showModal === 'function') infoModal.showModal(); else infoModal.setAttribute('open', ''); }
  };
  const closeInfo = () => {
    if (infoModal) { if (typeof infoModal.close === 'function') infoModal.close(); else infoModal.removeAttribute('open'); }
  };
  if ($('info-btn')) $('info-btn').onclick = openInfo;
  if ($('info-close-btn')) $('info-close-btn').onclick = closeInfo;
  if ($('info-ok-btn')) $('info-ok-btn').onclick = closeInfo;

  const iosInstallModal = $('ios-install-modal');
  const closeIosInstall = () => {
    if (iosInstallModal) {
      if (typeof iosInstallModal.close === 'function') iosInstallModal.close();
      else iosInstallModal.removeAttribute('open');
    }
  };
  if ($('ios-install-close-btn')) $('ios-install-close-btn').onclick = closeIosInstall;
  if ($('ios-install-ok-btn')) $('ios-install-ok-btn').onclick = closeIosInstall;
  if (iosInstallModal) {
    iosInstallModal.addEventListener('click', (e) => {
      if (e.target === iosInstallModal && (e.clientX < iosInstallModal.getBoundingClientRect().left ||
          e.clientX > iosInstallModal.getBoundingClientRect().right || e.clientY < iosInstallModal.getBoundingClientRect().top ||
          e.clientY > iosInstallModal.getBoundingClientRect().bottom)) closeIosInstall();
    });
  }
  if ($('share-btn')) {
    $('share-btn').onclick = async () => {
      const shareUrl = 'https://spotghostbuses.com';
      const shareData = {
        title: 'Spot Ghost Buses — Dublin',
        text: 'Bus vanished off TFI Live? Log Dublin ghost buses in seconds — free, no login, open data.',
        url: shareUrl
      };
      if (typeof navigator.share === 'function') {
        try {
          await navigator.share(shareData);
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(shareUrl);
          showToast('Link copied: ' + shareUrl);
          return;
        }
      } catch {}
      showToast('Share: ' + shareUrl);
    };
  }
  if (infoModal) {
    infoModal.addEventListener('click', (e) => {
      if (e.target === infoModal && (e.clientX < infoModal.getBoundingClientRect().left ||
          e.clientX > infoModal.getBoundingClientRect().right || e.clientY < infoModal.getBoundingClientRect().top ||
          e.clientY > infoModal.getBoundingClientRect().bottom)) closeInfo();
    });
    infoModal.addEventListener('close', () => $('info-btn').focus());
  }

  // Canonical Bus Routes Browser Modal
  const routesModal = $('routes-modal');
  let routesModalTimer = null;

  function closeRoutesModal() {
    if (!routesModal) return;
    if (typeof routesModal.close === 'function') routesModal.close();
    else routesModal.removeAttribute('open');
  }

  function renderRoutesModalList(routes) {
    const listEl = $('routes-modal-list');
    if (!listEl) return;
    setChildren(listEl);
    if (!Array.isArray(routes) || routes.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No matching Dublin bus routes found. Try a route number like 14, 39A, C1, or S6.';
      listEl.appendChild(empty);
      return;
    }
    for (const r of routes) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'stop-suggestion-btn';
      btn.setAttribute('role', 'option');
      const title = document.createElement('span');
      const codeSpan = document.createElement('span');
      codeSpan.className = 'stop-suggestion-code';
      codeSpan.textContent = r.route;
      title.appendChild(codeSpan);
      if (r.name) title.appendChild(document.createTextNode(r.name));
      btn.appendChild(title);
      btn.onclick = () => {
        selectCanonicalRoute(r);
        closeRoutesModal();
      };
      listEl.appendChild(btn);
    }
  }

  async function loadRoutesModal(query = '') {
    renderRoutesModalList(filterCanonicalRoutes(query, 60));
    await ensureCanonicalRoutesLoaded();
    renderRoutesModalList(filterCanonicalRoutes(query, 60));
  }

  function openRoutesModal() {
    if (!routesModal) return;
    hideStopSuggestions();
    const searchInput = $('routes-modal-search');
    if (searchInput) searchInput.value = '';
    if (!routesModal.open) {
      if (typeof routesModal.showModal === 'function') routesModal.showModal();
      else routesModal.setAttribute('open', '');
    }
    void loadRoutesModal('');
    if (searchInput) { try { searchInput.focus({ preventScroll: true }); } catch {} }
  }

  if ($('quick-routes-list-btn')) $('quick-routes-list-btn').onclick = openRoutesModal;
  if ($('routes-list-btn')) $('routes-list-btn').onclick = openRoutesModal;
  if ($('routes-modal-close-btn')) $('routes-modal-close-btn').onclick = closeRoutesModal;
  if ($('routes-modal-search')) {
    $('routes-modal-search').addEventListener('input', (e) => {
      if (routesModalTimer) clearTimeout(routesModalTimer);
      routesModalTimer = setTimeout(() => void loadRoutesModal(e.target.value), 100);
    });
  }
  if (routesModal) {
    routesModal.addEventListener('click', (e) => {
      if (e.target === routesModal && (e.clientX < routesModal.getBoundingClientRect().left ||
          e.clientX > routesModal.getBoundingClientRect().right || e.clientY < routesModal.getBoundingClientRect().top ||
          e.clientY > routesModal.getBoundingClientRect().bottom)) closeRoutesModal();
    });
  }

  // Canonical Bus Stops Browser Modal
  const stopsModal = $('stops-modal');
  let stopsModalRoute = '';
  let stopsModalTimer = null;

  function closeStopsModal() {
    if (!stopsModal) return;
    if (typeof stopsModal.close === 'function') stopsModal.close();
    else stopsModal.removeAttribute('open');
  }

  function renderStopsModalList(stops) {
    const listEl = $('stops-modal-list');
    if (!listEl) return;
    setChildren(listEl);
    if (!Array.isArray(stops) || stops.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No matching Dublin bus stops found. Try a stop number (e.g. 2825) or street name.';
      listEl.appendChild(empty);
      return;
    }
    for (const s of stops) {
      const code = String(s.stop_code || s.stop_id || '');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'stop-suggestion-btn';
      btn.setAttribute('role', 'option');
      const title = document.createElement('span');
      if (code) {
        const codeSpan = document.createElement('span');
        codeSpan.className = 'stop-suggestion-code';
        codeSpan.textContent = code;
        title.appendChild(codeSpan);
      }
      title.appendChild(document.createTextNode(s.stop_name || `Stop ${code}`));
      btn.appendChild(title);
      if (Array.isArray(s.routes) && s.routes.length > 0) {
        const routesEl = document.createElement('span');
        routesEl.className = 'stop-suggestion-routes';
        routesEl.textContent = `Routes: ${s.routes.slice(0, 8).join(', ')}`;
        btn.appendChild(routesEl);
      }
      btn.onclick = () => {
        selectCanonicalStop(s);
        closeStopsModal();
      };
      listEl.appendChild(btn);
    }
  }

  async function loadStopsModal(query = '') {
    const q = String(query || '').trim();
    const filterRow = $('stops-modal-filter-row');
    const filterLabel = $('stops-modal-filter-label');
    if (filterRow && filterLabel) {
      if (stopsModalRoute) {
        filterLabel.textContent = `Showing canonical stops for Route ${stopsModalRoute}`;
        filterRow.hidden = false;
      } else {
        filterRow.hidden = true;
      }
    }
    const local = filterLocalStops(q, stopsModalRoute, 60);
    renderStopsModalList(local.length ? local : filterLocalStops(q, '', 60));
    if (catalogueStops.length === 0) {
      await ensureStopCatalogueLoaded();
      if (catalogueStops.length > 0) {
        const refreshed = filterLocalStops(q, stopsModalRoute, 60);
        renderStopsModalList(refreshed.length ? refreshed : filterLocalStops(q, '', 60));
        return;
      }
    } else {
      return;
    }
    if (!navigator.onLine) return;
    try {
      const params = new URLSearchParams({ limit: '50' });
      if (q) params.set('q', q);
      if (stopsModalRoute) params.set('route', stopsModalRoute);
      const res = await fetch(`/api/stops/search?${params.toString()}`, {
        signal: timeoutSignal(8000)
      });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.stops)) {
        if (data.stops.length) dynamicStops = data.stops;
        renderStopsModalList(data.stops);
      }
    } catch {
      // Keep local list if offline
    }
  }

  function openStopsModal() {
    if (!stopsModal) return;
    hideStopSuggestions();
    stopsModalRoute = activeRouteFilter();
    const searchInput = $('stops-modal-search');
    if (searchInput) searchInput.value = '';
    if (!stopsModal.open) {
      if (typeof stopsModal.showModal === 'function') stopsModal.showModal();
      else stopsModal.setAttribute('open', '');
    }
    void loadStopsModal('');
    if (searchInput) { try { searchInput.focus({ preventScroll: true }); } catch {} }
  }

  if ($('quick-stops-list-btn')) $('quick-stops-list-btn').onclick = openStopsModal;
  if ($('stops-list-btn')) $('stops-list-btn').onclick = openStopsModal;
  if ($('stops-modal-close-btn')) $('stops-modal-close-btn').onclick = closeStopsModal;
  if ($('stops-modal-all-btn')) {
    $('stops-modal-all-btn').onclick = () => {
      stopsModalRoute = '';
      void loadStopsModal($('stops-modal-search')?.value || '');
    };
  }
  if ($('stops-modal-search')) {
    $('stops-modal-search').addEventListener('input', (e) => {
      if (stopsModalTimer) clearTimeout(stopsModalTimer);
      stopsModalTimer = setTimeout(() => void loadStopsModal(e.target.value), 160);
    });
  }
  if (stopsModal) {
    stopsModal.addEventListener('click', (e) => {
      if (e.target === stopsModal && (e.clientX < stopsModal.getBoundingClientRect().left ||
          e.clientX > stopsModal.getBoundingClientRect().right || e.clientY < stopsModal.getBoundingClientRect().top ||
          e.clientY > stopsModal.getBoundingClientRect().bottom)) closeStopsModal();
    });
  }

  // Close route/stop suggestion dropdowns only when tapping outside a picker (preserves iOS touch scrolling inside dropdowns)
  document.addEventListener('pointerdown', (e) => {
    if (!e.target?.closest?.('.stop-picker')) hideStopSuggestions();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideStopSuggestions();
  });

  $('quick-route').addEventListener('focus', async (e) => {
    renderRouteSuggestions('quick-route-suggestions', filterCanonicalRoutes(e.target.value, 10));
    await ensureCanonicalRoutesLoaded();
    if (document.activeElement === $('quick-route')) {
      renderRouteSuggestions('quick-route-suggestions', filterCanonicalRoutes(e.target.value, 10));
    }
  });
  $('quick-route').addEventListener('input', (e) => {
    const val = e.target.value;
    const prevRoute = $('route').value.trim().toUpperCase();
    const nextRoute = val.trim().toUpperCase();
    $('route').value = val;
    if (prevRoute !== nextRoute) $('direction').value = '';
    renderDirectionChips(val);
    renderRouteSuggestions('quick-route-suggestions', filterCanonicalRoutes(val, 10));
    void ensureCanonicalRoutesLoaded();
    syncQuickClearButtons();

    if (routeLightningTimer) clearTimeout(routeLightningTimer);
    if (isValidRoute(normalizeRouteInput(nextRoute)) && nextRoute !== lastLightningRoute) {
      routeLightningTimer = setTimeout(() => {
        lastLightningRoute = nextRoute;
        triggerLightningStrike();
      }, 280);
    } else if (!nextRoute) {
      lastLightningRoute = '';
    }
  });

  $('quick-stop').addEventListener('focus', (e) => {
    scheduleStopSearch(e.target.value, 'quick-stop-suggestions');
  });
  $('quick-stop').addEventListener('input', (e) => {
    renderQuickStopHint(e.target.value);
    const resolved = resolveStopInput(e.target.value);
    $('stop-name').value = resolved && !resolved.invalid ? resolved.stop_name : '';
    $('stop-id').value = resolved && !resolved.invalid ? (resolved.stop_id || '') : '';
    scheduleStopSearch(e.target.value, 'quick-stop-suggestions');
    syncQuickClearButtons();
  });

  $('quick-gps-btn').onclick = toggleGps;

  $('quick-spot-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    hideStopSuggestions();
    const routeCheck = await resolveCanonicalRouteClient($('quick-route').value);
    if (!routeCheck.ok) {
      showToast(routeCheck.error, { isError: true });
      $('quick-route').focus();
      return;
    }
    const route = routeCheck.route;

    const rawStop = $('quick-stop').value.trim();
    if (!route && !rawStop) {
      showToast('Enter a bus route number (e.g. 14) or a bus stop.', { isError: true });
      $('quick-route').focus();
      return;
    }

    const stopCheck = await resolveCanonicalStopClient(rawStop);
    if (!stopCheck.ok) {
      showToast(stopCheck.error, { isError: true });
      $('quick-stop').focus();
      return;
    }
    const resolved = stopCheck.stop;
    const stopId = resolved ? resolved.stop_id : null;
    const stopName = resolved ? resolved.stop_name : '';

    triggerLightningStrike({ force: true });

    await submitReport({
      report_mode: 'now',
      occurred_at: new Date().toISOString(),
      route,
      stop_id: stopId,
      stop_name: stopName,
      direction: '',
      behaviour: 'disappeared',
      note: '',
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

  $('gps-btn').onclick = toggleGps;
  $('undo-btn').onclick = handleUndo;

  $('route').addEventListener('focus', async (e) => {
    renderRouteSuggestions('route-suggestions', filterCanonicalRoutes(e.target.value, 10));
    await ensureCanonicalRoutesLoaded();
    if (document.activeElement === $('route')) {
      renderRouteSuggestions('route-suggestions', filterCanonicalRoutes(e.target.value, 10));
    }
  });
  $('route').addEventListener('input', (e) => {
    const val = e.target.value;
    const prevRoute = $('quick-route').value.trim().toUpperCase();
    const nextRoute = val.trim().toUpperCase();
    $('quick-route').value = val;
    if (prevRoute !== nextRoute) $('direction').value = '';
    renderDirectionChips(val);
    renderRouteSuggestions('route-suggestions', filterCanonicalRoutes(val, 10));
    void ensureCanonicalRoutesLoaded();
  });
  $('stop-name').addEventListener('focus', (e) => {
    scheduleStopSearch(e.target.value, 'stop-suggestions');
  });
  $('stop-name').addEventListener('input', (e) => {
    const resolved = resolveStopInput(e.target.value);
    $('stop-id').value = resolved && !resolved.invalid ? (resolved.stop_id || '') : '';
    $('quick-stop').value = resolved && !resolved.invalid ? (resolved.stop_id || e.target.value) : e.target.value;
    renderQuickStopHint($('quick-stop').value);
    scheduleStopSearch(e.target.value, 'stop-suggestions');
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
    hideStopSuggestions();
    const mode = $('report-mode').value;
    const routeCheck = await resolveCanonicalRouteClient($('route').value);
    if (!routeCheck.ok) {
      showToast(routeCheck.error, { isError: true });
      $('route').focus();
      return;
    }
    const route = routeCheck.route;

    const rawStop = $('stop-name').value.trim();
    if (!route && !rawStop) {
      showToast('Please enter a bus route number or bus stop.', { isError: true });
      $('route').focus();
      return;
    }

    const stopCheck = await resolveCanonicalStopClient(rawStop);
    if (!stopCheck.ok) {
      showToast(stopCheck.error, { isError: true });
      $('stop-name').focus();
      return;
    }
    const resolved = stopCheck.stop;

    const when = $('occurred-at').value;
    if (mode === 'later' && !when) {
      showToast('Please choose when the ghost bus happened.', { isError: true });
      return;
    }
    const occurred_at = reportIncidentTime(mode, when, editingReport);
    if (!occurred_at) {
      showToast('Please choose a valid date and time.', { isError: true });
      return;
    }

    const payload = {
      report_mode: mode,
      occurred_at,
      route,
      stop_id: resolved ? resolved.stop_id : null,
      stop_name: resolved ? resolved.stop_name : '',
      direction: $('direction').value.trim(),
      behaviour: $('behaviour').value,
      note: $('note').value.trim(),
      source: 'pwa'
    };

    if ($('save-usual-check').checked) {
      saveUsualFromValues(payload);
      $('save-usual-check').checked = false;
    }

    const editId = editingReport?.local_id;
    if (await submitReport(payload, editId)) {
      if (editId && editingReport?.local_id === editId) {
        editingReport = null;
        setReportMode(mode);
      }
      $('note').value = '';
    }
  });

  if ($('cancel-edit-btn')) {
    $('cancel-edit-btn').onclick = () => {
      editingReport = null;
      $('route').value = '';
      $('stop-name').value = '';
      $('stop-id').value = '';
      $('direction').value = '';
      $('note').value = '';
      $('occurred-at').value = '';
      setReportMode('now');
      showToast('Edit cancelled.');
    };
  }

  $('save-usual-btn').onclick = () =>
    saveUsualFromValues({
      route: $('route').value,
      stop_id: $('stop-id').value,
      stop_name: $('stop-name').value,
      direction: $('direction').value
    });

  $('clear-usual-btn').onclick = () => {
    usualJourney = null;
    try { localStorage.removeItem(USUAL_KEY); } catch {}
    renderUsualJourney();
    showToast('Cleared usual journey.');
  };

  $('tab-report').onclick = () => switchTab('report');
  $('tab-tally').onclick = () => switchTab('tally');
  $('tab-mine').onclick = () => switchTab('mine');
  $('tab-evidence').onclick = () => switchTab('evidence');
  $('tab-bug').onclick = () => switchTab('bug');
  $('tab-report').parentElement.addEventListener('keydown', event => {
    const tabs = [...event.currentTarget.querySelectorAll('[role="tab"]')];
    const current = tabs.indexOf(event.target);
    if (current === -1) return;
    const next = { ArrowLeft: current + tabs.length - 1, ArrowRight: current + 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const tab = tabs[next % tabs.length];
    switchTab(tab.id.slice(4));
    tab.focus();
  });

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
      if (!await initTurnstile()) {
        showToast('Could not check the connection. Your one-line report is still in the input.', { isError: true });
        return;
      }
      if (turnstileSiteKey && !turnstileToken) {
        executeTurnstile();
        showToast('Complete the bot check, then submit again.');
        return;
      }
      const { deviceToken } = await outbox.ready();
      const res = await fetch('/api/agent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Device-Token': deviceToken
        },
        body: JSON.stringify({
          text: line,
          source: 'paste',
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


  $('bug-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const message = $('bug-message').value.trim();
    const statusEl = $('bug-status');
    if (message.length < 3) {
      statusEl.textContent = 'Tell us what went wrong first (a few words at least).';
      $('bug-message').focus();
      return;
    }
    const btn = $('bug-submit-btn');
    btn.disabled = true;
    statusEl.textContent = 'Sending…';
    try {
      if (!await initTurnstile()) {
        statusEl.textContent = 'Could not check the connection. Your text is still here — try again.';
        return;
      }
      if (turnstileSiteKey && !turnstileToken) {
        executeTurnstile();
        statusEl.textContent = 'Complete the bot check, then tap Send again.';
        return;
      }
      const res = await fetch('/api/bug-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message,
          contact: $('bug-contact').value.trim(),
          website: $('bug-website').value,
          page: window.location.pathname + window.location.search,
          turnstile_token: turnstileToken
        })
      });
      const data = await res.json().catch(() => ({}));
      resetTurnstile();
      if (!res.ok) {
        statusEl.textContent = data.error || 'Could not send. Please try again.';
        return;
      }
      $('bug-message').value = '';
      $('bug-contact').value = '';
      statusEl.textContent = 'Thanks — bug report sent. I\'ll take a look.';
      showToast('Bug report sent. Thanks!');
    } catch {
      statusEl.textContent = 'You appear to be offline. Your text is still here — send when you reconnect.';
    } finally {
      btn.disabled = false;
    }
  });

  window.addEventListener('online', updateNetStatus);
  window.addEventListener('offline', updateNetStatus);

  // Deep-link shortcut support (?mode=now or ?mode=later)
  const params = new URLSearchParams(window.location.search);
  if (params.get('tab') === 'bug') {
    openMenu('bug');
  } else if (params.get('mode') === 'later') {
    openMenu('report');
    setReportMode('later');
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data?.type === 'sgb-sync-outbox') {
        void syncOutbox({ retryChallenge: true });
      }
    });
  }

  // Pre-warm the canonical route and stop catalogues on idle for instant dropdowns, GPS & offline cache
  const prewarmCatalogues = () => {
    void ensureCanonicalRoutesLoaded();
    void ensureStopCatalogueLoaded();
  };
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(prewarmCatalogues, { timeout: 2500 });
  } else {
    setTimeout(prewarmCatalogues, 1200);
  }
}

init();
