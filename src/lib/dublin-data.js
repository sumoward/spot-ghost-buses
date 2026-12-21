// Seed Dublin Bus routes & stops for instant offline autocomplete and nearest-stop GPS matching.
// Refresh from NTA/TFI GTFS feed into D1 via `npm run gtfs:import` (scripts/import-gtfs.mjs).

export const FEED_VERSION = 'seed-2026-12-21';

export const DUBLIN_ROUTES = [
  { route: '14', name: 'Dundrum / Ballinteer — Beaumont (Ardlea Rd)', directions: ['Northbound (City / Beaumont)', 'Southbound (Dundrum / Ballinteer)'] },
  { route: '15', name: 'Ballycullen Rd — Clongriffin', directions: ['Northbound (City / Clongriffin)', 'Southbound (Ballycullen)'] },
  { route: '15A', name: 'Limekiln Ave — Grand Canal Dock', directions: ['Inbound (City / Grand Canal)', 'Outbound (Limekiln)'] },
  { route: '15B', name: 'Stocking Ave — Grand Canal Dock', directions: ['Inbound (City / Grand Canal)', 'Outbound (Stocking Ave)'] },
  { route: '16', name: 'Ballinteer — Dublin Airport', directions: ['Northbound (City / Airport)', 'Southbound (Ballinteer)'] },
  { route: '27', name: 'Jobstown — Clare Hall', directions: ['Northbound (City / Clare Hall)', 'Southbound (Jobstown)'] },
  { route: '39A', name: 'Ongar — UCD Belfield', directions: ['Eastbound (City / UCD)', 'Westbound (Blanchardstown / Ongar)'] },
  { route: '41', name: 'Swords Manor — Lower Abbey St', directions: ['Inbound (City Centre)', 'Outbound (Airport / Swords)'] },
  { route: '44', name: 'Enniskerry — DCU', directions: ['Northbound (City / DCU)', 'Southbound (Enniskerry)'] },
  { route: '46A', name: 'Dún Laoghaire — Phoenix Park', directions: ['Northbound (City / Phoenix Park)', 'Southbound (Dún Laoghaire)'] },
  { route: '74', name: 'Dundrum — Eden Quay', directions: ['Inbound (Eden Quay)', 'Outbound (Dundrum)'] },
  { route: '122', name: 'Ashington — Drimnagh Rd', directions: ['Southbound (City / Drimnagh)', 'Northbound (Ashington)'] },
  { route: '123', name: 'Marino — Walkinstown', directions: ['Southbound (City / Walkinstown)', 'Northbound (Marino)'] },
  { route: '140', name: 'IKEA / Finglas — Palmerston Park', directions: ['Southbound (City / Rathmines)', 'Northbound (Finglas / IKEA)'] },
  { route: '145', name: 'Heuston Station — Ballywaltrim (Bray)', directions: ['Northbound (City / Heuston)', 'Southbound (Bray)'] },
  { route: '155', name: 'IKEA — Bray Station', directions: ['Southbound (City / Bray)', 'Northbound (IKEA)'] },
  { route: 'C1', name: 'Adamstown — Sandymount', directions: ['Eastbound (City / Sandymount)', 'Westbound (Lucan / Adamstown)'] },
  { route: 'C2', name: 'Adamstown — Sandymount', directions: ['Eastbound (City / Sandymount)', 'Westbound (Lucan / Adamstown)'] },
  { route: 'E1', name: 'Northwood — Ballywaltrim (Bray)', directions: ['Southbound (City / Bray)', 'Northbound (Northwood)'] },
  { route: 'E2', name: 'Harristown — Dún Laoghaire', directions: ['Southbound (City / Dún Laoghaire)', 'Northbound (Harristown)'] },
  { route: 'G1', name: 'Red Cow Luas — Spencer Dock', directions: ['Eastbound (City / Spencer Dock)', 'Westbound (Red Cow)'] },
  { route: 'G2', name: 'Liffey Valley — Spencer Dock', directions: ['Eastbound (City / Spencer Dock)', 'Westbound (Liffey Valley)'] },
  { route: 'H1', name: 'Baldoyle — Lower Abbey St', directions: ['Inbound (City Centre)', 'Outbound (Baldoyle)'] },
  { route: 'N4', name: 'Blanchardstown — Point Village', directions: ['Eastbound (Point Village)', 'Westbound (Blanchardstown)'] },
  { route: 'S2', name: 'Heuston Station — Poolbeg', directions: ['Eastbound (Poolbeg)', 'Westbound (Heuston)'] },
  { route: 'S4', name: 'Liffey Valley — UCD Belfield', directions: ['Eastbound (UCD)', 'Westbound (Liffey Valley)'] },
  { route: 'S6', name: 'Tallaght — Blackrock', directions: ['Eastbound (Dundrum / Blackrock)', 'Westbound (Tallaght)'] }
];

export const DUBLIN_STOPS = [
  { stop_id: '2825', stop_code: '2825', stop_name: 'Ballinteer (Broadford Rd)', lat: 53.2782, lon: -6.2564, routes: ['14', '16', '74'] },
  { stop_id: '2826', stop_code: '2826', stop_name: 'Ballinteer Ave (SuperValu)', lat: 53.2798, lon: -6.2508, routes: ['14', '16'] },
  { stop_id: '2829', stop_code: '2829', stop_name: 'Dundrum Main St (Town Centre)', lat: 53.2896, lon: -6.2442, routes: ['14', '44', '74', 'S6'] },
  { stop_id: '2832', stop_code: '2832', stop_name: 'Windy Arbour (Luas)', lat: 53.3016, lon: -6.2504, routes: ['14', '44'] },
  { stop_id: '2835', stop_code: '2835', stop_name: 'Churchtown (Braemor Rd)', lat: 53.2974, lon: -6.2618, routes: ['14', 'S6'] },
  { stop_id: '1016', stop_code: '1016', stop_name: 'Rathgar Village', lat: 53.3125, lon: -6.2738, routes: ['14', '15', '15A', '15B', '140'] },
  { stop_id: '1019', stop_code: '1019', stop_name: 'Rathmines (Swan Centre)', lat: 53.3236, lon: -6.2654, routes: ['14', '15', '15A', '15B', '140'] },
  { stop_id: '1285', stop_code: '1285', stop_name: 'Camden St / Wexford St', lat: 53.3358, lon: -6.2652, routes: ['14', '15', '15A', '15B', '16', '140'] },
  { stop_id: '1358', stop_code: '1358', stop_name: 'Dame St (Central Bank)', lat: 53.3444, lon: -6.2625, routes: ['14', '15', '16', '27', '123'] },
  { stop_id: '273', stop_code: '273', stop_name: "O'Connell St Upper (Savoy)", lat: 53.3509, lon: -6.2603, routes: ['14', '16', '41', '46A', '122', '123', '140'] },
  { stop_id: '278', stop_code: '278', stop_name: "O'Connell Bridge / D'Olier St", lat: 53.3471, lon: -6.2588, routes: ['14', '15', '16', '27', '39A', '46A', '145'] },
  { stop_id: '315', stop_code: '315', stop_name: 'Eden Quay', lat: 53.3481, lon: -6.2571, routes: ['14', '15', '27', '74'] },
  { stop_id: '7602', stop_code: '7602', stop_name: 'St Stephen\'s Green North', lat: 53.3396, lon: -6.2591, routes: ['14', '15', '44', '46A', '145', '155'] },
  { stop_id: '4521', stop_code: '4521', stop_name: 'Beaumont (Ardlea Rd)', lat: 53.3894, lon: -6.2248, routes: ['14'] },
  { stop_id: '1190', stop_code: '1190', stop_name: 'Drumcondra Rail Station', lat: 53.3634, lon: -6.2589, routes: ['1', '11', '16', '41', '44'] },
  { stop_id: '768', stop_code: '768', stop_name: 'UCD Belfield (Stillorgan Rd)', lat: 53.3095, lon: -6.2186, routes: ['39A', '46A', '145', '155', 'E1', 'E2', 'S4'] },
  { stop_id: '2039', stop_code: '2039', stop_name: 'Dún Laoghaire Station', lat: 53.2951, lon: -6.1342, routes: ['46A', 'E2', '7'] },
  { stop_id: '4320', stop_code: '4320', stop_name: 'Heuston Station', lat: 53.3464, lon: -6.2921, routes: ['145', 'C1', 'C2', 'S2'] },
  { stop_id: '7347', stop_code: '7347', stop_name: 'Dublin Airport (Zone 15)', lat: 53.4264, lon: -6.2499, routes: ['16', '41'] },
  { stop_id: '4495', stop_code: '4495', stop_name: 'Connolly Station (Amiens St)', lat: 53.3513, lon: -6.2502, routes: ['14', '15', '27', 'H1'] },
  { stop_id: '2383', stop_code: '2383', stop_name: 'Tallaght (The Square)', lat: 53.2873, lon: -6.3712, routes: ['27', 'S6'] },
  { stop_id: '1808', stop_code: '1808', stop_name: 'Blanchardstown Centre', lat: 53.3924, lon: -6.3905, routes: ['39A', 'N4'] },
  { stop_id: '334', stop_code: '334', stop_name: 'Fairview (Marino Mart)', lat: 53.3638, lon: -6.2361, routes: ['14', '15', '27', '123', 'H1'] },
  { stop_id: '2007', stop_code: '2007', stop_name: 'Donnybrook (Morehampton Rd)', lat: 53.3212, lon: -6.2345, routes: ['39A', '46A', '145', '155', 'E1', 'E2'] }
];

export function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export function findNearbyStops(lat, lon, stops = DUBLIN_STOPS, limit = 5, maxMeters = 5000) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return [];
  return stops
    .map((stop) => ({
      ...stop,
      distance_m: haversineMeters(lat, lon, stop.lat, stop.lon)
    }))
    .filter((stop) => stop.distance_m <= maxMeters)
    .sort((a, b) => a.distance_m - b.distance_m)
    .slice(0, limit);
}

export function searchStops(query, stops = DUBLIN_STOPS, limit = 8) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return stops.slice(0, limit);
  return stops
    .filter((s) => {
      const routesText = Array.isArray(s.routes) ? s.routes.join(' ') : String(s.routes_hint || '');
      return (
        s.stop_name.toLowerCase().includes(q) ||
        String(s.stop_code || s.stop_id).toLowerCase().includes(q) ||
        routesText.toLowerCase().includes(q)
      );
    })
    .slice(0, limit);
}
