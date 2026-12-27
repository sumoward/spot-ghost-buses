// Interactive FT-styled Google Map for Spot Ghost Buses (/dashboard).
// Uses @googlemaps/js-api-loader v2 (setOptions + importLibrary) with
// AdvancedMarkerElement, PinElement, and a visible role="alert" error banner.

const DUBLIN_CENTER = { lat: 53.3206, lng: -6.2603 };
const MAX_MAP_MARKERS = 150;
const FT_CLARET = '#990F3D';
const FT_CLARET_BORDER = '#660A28';
const FT_TEAL = '#0D7680';
const FT_TEAL_BORDER = '#084E54';

function coordinate(value) {
  return typeof value === 'number' || (typeof value === 'string' && value.trim())
    ? Number(value)
    : NaN;
}

/**
 * Filter stops and attach community sighting counts for map rendering.
 * Pure helper exported for unit tests; never invents coordinates.
 */
export function buildMapStops(stops, reports, activeRoute = '') {
  const cleanRoute = String(activeRoute || '').trim().toUpperCase();
  const safeStops = Array.isArray(stops) ? stops : [];
  const safeReports = Array.isArray(reports) ? reports : [];

  const countsByStop = new Map();
  const latestByStop = new Map();
  for (const r of safeReports) {
    const key = String(r?.stop_id || r?.stop_code || '').trim();
    if (!key) continue;
    countsByStop.set(key, (countsByStop.get(key) || 0) + 1);
    if (!latestByStop.has(key) && r.behaviour) {
      latestByStop.set(key, String(r.behaviour).replace(/_/g, ' '));
    }
  }

  const validStops = safeStops.filter(
    (s) => s && Math.abs(coordinate(s.lat)) <= 90 && Math.abs(coordinate(s.lon)) <= 180
  );

  let filtered = validStops;
  if (cleanRoute) {
    filtered = validStops.filter((s) =>
      Array.isArray(s.routes) && s.routes.some((rt) => String(rt).toUpperCase() === cleanRoute)
    );
  } else {
    // When viewing all routes, prefer stops with sightings plus Route 14 corridor stops.
    const highlighted = validStops.filter((s) => {
      const id = String(s.stop_id || s.stop_code || '');
      const hasSighting = (countsByStop.get(id) || 0) > 0;
      const isRoute14 = Array.isArray(s.routes) && s.routes.some((rt) => String(rt).toUpperCase() === '14');
      return hasSighting || isRoute14;
    });
    filtered = highlighted.length ? highlighted : validStops.slice(0, 40);
  }

  return filtered.map((s) => {
    const id = String(s.stop_id || s.stop_code || '');
    return {
      stop_id: id,
      stop_code: String(s.stop_code || id),
      stop_name: String(s.stop_name || `Stop ${id}`),
      lat: Number(s.lat),
      lng: Number(s.lon),
      routes: Array.isArray(s.routes) ? s.routes : [],
      sightings: countsByStop.get(id) || 0,
      latest_behaviour: latestByStop.get(id) || ''
    };
  }).sort((a, b) => b.sightings - a.sightings).slice(0, MAX_MAP_MARKERS);
}

function showMapAlert(alertEl, containerEl, message) {
  if (alertEl) {
    alertEl.textContent = message;
    alertEl.hidden = false;
  }
  if (containerEl) {
    containerEl.hidden = true;
  }
}

function buildInfoContent(stop) {
  const wrap = document.createElement('div');
  wrap.style.cssText = 'font-family:Georgia,serif;color:#262A33;max-width:240px;line-height:1.4;';
  const title = document.createElement('div');
  title.style.cssText = 'font-weight:700;font-size:14px;color:#990F3D;margin-bottom:4px;';
  title.textContent = `${stop.stop_name} (Stop ${stop.stop_code})`;
  wrap.appendChild(title);

  const routesLine = document.createElement('div');
  routesLine.style.cssText = 'font-size:12px;color:#4a4a4a;margin-bottom:4px;';
  routesLine.textContent = stop.routes.length ? `Routes: ${stop.routes.join(', ')}` : 'Dublin Bus stop';
  wrap.appendChild(routesLine);

  const countLine = document.createElement('div');
  countLine.style.cssText = 'font-size:12px;font-weight:700;';
  countLine.textContent = stop.sightings > 0
    ? `${stop.sightings} recent community report${stop.sightings === 1 ? '' : 's'}${stop.latest_behaviour ? ` (latest: ${stop.latest_behaviour})` : ''}`
    : 'No recent reports in latest 20';
  wrap.appendChild(countLine);
  return wrap;
}

export async function initDashboardMap({
  containerEl, alertEl, summaryEl, promptEl, buttonEl, loadStops, reports, activeRoute = ''
}) {
  if (!containerEl) return;

  let config;
  try {
    const res = await fetch('/api/maps-config', { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    config = await res.json();
  } catch (err) {
    showMapAlert(alertEl, containerEl, `Could not load Google Maps configuration (${err.message}).`);
    return;
  }

  const apiKey = String(config?.apiKey || '').trim();
  const mapId = String(config?.mapId || 'DEMO_MAP_ID').trim() || 'DEMO_MAP_ID';

  if (!apiKey) {
    showMapAlert(
      alertEl,
      containerEl,
      'The interactive Google Map is not configured. The dashboard totals and reports are still available below.'
    );
    return;
  }

  if (!buttonEl || !promptEl) return;
  buttonEl.addEventListener('click', async () => {
    if (buttonEl.disabled) return;
    buttonEl.disabled = true;
    if (alertEl) alertEl.hidden = true;
    try {
      const mapStops = buildMapStops(await loadStops(), reports, activeRoute);
      await renderMap(containerEl, alertEl, mapStops, apiKey, mapId);
      promptEl.hidden = true;
      if (summaryEl) {
        const withSightings = mapStops.filter((s) => s.sightings > 0).length;
        summaryEl.textContent = activeRoute
          ? `Route ${activeRoute}: ${mapStops.length} mapped stop${mapStops.length === 1 ? '' : 's'} (${withSightings} with recent community reports).`
          : `Showing ${mapStops.length} mapped Dublin stops (${withSightings} with recent community reports).`;
        summaryEl.hidden = false;
      }
    } catch (err) {
      showMapAlert(
        alertEl,
        containerEl,
        `Could not load the interactive map (${err && err.message ? err.message : 'unknown error'}).`
      );
      buttonEl.disabled = false;
    }
  });
  promptEl.hidden = false;
}

async function renderMap(containerEl, alertEl, mapStops, apiKey, mapId) {
  window.process = window.process || { env: { NODE_ENV: 'production' } };
  window.gm_authFailure = () => {
    showMapAlert(
      alertEl,
      containerEl,
      'Google Maps authentication failed (gm_authFailure). Check HTTP referrer restrictions and enabled Maps JavaScript API on your key.'
    );
  };

  const loaderUrl = '/vendor/js-api-loader/index.js';
  const { setOptions, importLibrary } = await import(/* @vite-ignore */ loaderUrl);
  setOptions({ key: apiKey, v: 'weekly', language: 'en-IE', region: 'IE' });

  const [{ Map: GoogleMap, InfoWindow }, { AdvancedMarkerElement, PinElement }, { LatLngBounds }] =
    await Promise.all([
      importLibrary('maps'),
      importLibrary('marker'),
      importLibrary('core')
    ]);

  containerEl.hidden = false;

  const map = new GoogleMap(containerEl, {
    center: mapStops[0] ? { lat: mapStops[0].lat, lng: mapStops[0].lng } : DUBLIN_CENTER,
    zoom: 12,
    mapId,
    gestureHandling: 'cooperative',
    mapTypeControl: false
  });

  const infoWindow = new InfoWindow();
  const bounds = new LatLngBounds();

  for (const stop of mapStops) {
    const position = { lat: stop.lat, lng: stop.lng };
    bounds.extend(position);

    const hasSightings = stop.sightings > 0;
    const pin = new PinElement({
      background: hasSightings ? FT_CLARET : FT_TEAL,
      borderColor: hasSightings ? FT_CLARET_BORDER : FT_TEAL_BORDER,
      glyphColor: '#FFFFFF',
      glyphText: hasSightings ? String(Math.min(stop.sightings, 99)) : '•'
    });

    const marker = new AdvancedMarkerElement({
      map,
      position,
      title: `${stop.stop_name} (Stop ${stop.stop_code})`,
      content: pin
    });

    marker.addListener('click', () => {
      infoWindow.setContent(buildInfoContent(stop));
      infoWindow.open({ anchor: marker, map });
    });
  }

  if (mapStops.length >= 2) {
    map.fitBounds(bounds, 36);
  }
}
