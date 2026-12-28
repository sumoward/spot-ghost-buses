#!/usr/bin/env node
/**
 * Generate a D1 SQL seed file from NTA/TFI GTFS `stops.txt`, `routes.txt`,
 * and (optionally) `trips.txt` + `stop_times.txt` to populate `routes_hint`.
 *
 * Usage:
 *   node scripts/import-gtfs.mjs /path/to/gtfs-dir [feed-version] > migrations/0003_gtfs_seed.sql
 *   npm run --silent gtfs:import -- /path/to/gtfs-dir > migrations/0003_gtfs_seed.sql
 *
 * Only routes that serve at least one stop in the Greater Dublin area are kept.
 * GTFS_All.zip is national and route numbers repeat between operators, so when
 * two in-area routes share a number, Dublin Bus wins, then Go-Ahead Ireland,
 * then the route with the most in-area calls. Use a new feed-version for every
 * import: rows left over from any other version are removed at the end.
 *
 * `--silent` is required with the npm alias: without it npm prints its
 * banner to stdout and corrupts the redirected SQL. The flag is also
 * accepted (and ignored) by this script if forwarded after `--`.
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

function parseCsvLine(line) {
  const cols = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cols.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur);
  return cols;
}

function sqlStr(v) {
  return `'${String(v ?? '').replace(/'/g, "''")}'`;
}

async function readCsvStream(filePath, onRow) {
  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: 'utf8' }),
    crlfDelay: Infinity
  });
  let headers = null;
  for await (const rawLine of rl) {
    const line = rawLine.replace(/^\uFEFF/, '');
    if (!line) continue;
    if (!headers) {
      headers = parseCsvLine(line);
      continue;
    }
    onRow(parseCsvLine(line), headers);
  }
}

const positionalArgs = [];
for (const arg of process.argv.slice(2)) {
  if (arg === '--silent') continue; // stdout must stay pure SQL; see header
  if (arg.startsWith('--')) {
    console.error(`Unknown option: ${arg}`);
    process.exit(1);
  }
  positionalArgs.push(arg);
}
const gtfsDir = positionalArgs[0];
const feedVersion = positionalArgs[1] || `gtfs-${new Date().toISOString().slice(0, 10)}`;

if (!gtfsDir) {
  console.error('Usage: node scripts/import-gtfs.mjs /path/to/gtfs-dir [feed-version]');
  process.exit(1);
}

const stopsPath = path.join(gtfsDir, 'stops.txt');
if (!fs.existsSync(stopsPath)) {
  console.error(`Missing ${stopsPath}`);
  process.exit(1);
}

const routesPath = path.join(gtfsDir, 'routes.txt');
const tripsPath = path.join(gtfsDir, 'trips.txt');
const stopTimesPath = path.join(gtfsDir, 'stop_times.txt');

const agencyPath = path.join(gtfsDir, 'agency.txt');

const inArea = (lat, lon) => lat >= 53.05 && lat <= 53.7 && lon >= -6.75 && lon <= -5.95;

const agencyNames = new Map();
if (fs.existsSync(agencyPath)) {
  await readCsvStream(agencyPath, (row, headers) => {
    agencyNames.set(row[headers.indexOf('agency_id')] || '', (row[headers.indexOf('agency_name')] || '').trim());
  });
}

function agencyRank(name) {
  if (/dublin bus|bus átha cliath/i.test(name)) return 0;
  if (/go-?\s?ahead/i.test(name)) return 1;
  return 2;
}

const areaStops = new Set();
await readCsvStream(stopsPath, (row, headers) => {
  const lat = parseFloat(row[headers.indexOf('stop_lat')]);
  const lon = parseFloat(row[headers.indexOf('stop_lon')]);
  if (inArea(lat, lon)) areaStops.add(row[headers.indexOf('stop_id')]);
});

const routeIdToShort = new Map();
const routeDetails = new Map(); // route_id -> { shortName, longName, operator, calls }

if (fs.existsSync(routesPath)) {
  await readCsvStream(routesPath, (row, headers) => {
    const id = row[headers.indexOf('route_id')];
    const shortName = (row[headers.indexOf('route_short_name')] || '').trim().toUpperCase();
    const longName = (row[headers.indexOf('route_long_name')] || '').trim();
    if (!id || !shortName) return;
    routeIdToShort.set(id, shortName);
    const agencyIdx = headers.indexOf('agency_id');
    const operator = agencyNames.get(agencyIdx >= 0 ? row[agencyIdx] : '') || 'TFI';
    routeDetails.set(id, { shortName, longName, operator, calls: 0 });
  });
}

// Optionally map stop_id -> Set<route_short_name> via trips.txt + stop_times.txt
const stopRoutes = new Map();
if (routeIdToShort.size > 0 && fs.existsSync(tripsPath) && fs.existsSync(stopTimesPath)) {
  const tripIdToRoute = new Map();
  await readCsvStream(tripsPath, (row, headers) => {
    const tripId = row[headers.indexOf('trip_id')];
    const routeId = row[headers.indexOf('route_id')];
    const shortName = routeIdToShort.get(routeId);
    if (tripId && shortName) {
      tripIdToRoute.set(tripId, routeId);
    }
  });

  await readCsvStream(stopTimesPath, (row, headers) => {
    const tripId = row[headers.indexOf('trip_id')];
    const stopId = row[headers.indexOf('stop_id')];
    const details = routeDetails.get(tripIdToRoute.get(tripId));
    if (!stopId || !details || !areaStops.has(stopId)) return;
    details.calls++;
    const { shortName } = details;
    let set = stopRoutes.get(stopId);
    if (!set) {
      set = new Set();
      stopRoutes.set(stopId, set);
    }
    set.add(shortName);
  });
}

const uniqueRoutes = new Map();
for (const route of routeDetails.values()) {
  if (!route.calls) continue;
  const current = uniqueRoutes.get(route.shortName);
  if (current && current.operator !== route.operator) {
    console.error(`Route ${route.shortName} is used by both ${current.operator} and ${route.operator}.`);
  }
  const better = !current || agencyRank(route.operator) < agencyRank(current.operator) ||
    (agencyRank(route.operator) === agencyRank(current.operator) && route.calls > current.calls);
  if (better) uniqueRoutes.set(route.shortName, route);
}
if (routeDetails.size && !uniqueRoutes.size) {
  console.error('No in-area routes found (trips.txt and stop_times.txt are required). The routes table will be left alone.');
}

console.log(`-- Imported from NTA/TFI GTFS (${feedVersion})`);

for (const { shortName, longName, operator } of uniqueRoutes.values()) {
  console.log(
    `INSERT OR REPLACE INTO routes (route_short_name, route_long_name, operator, feed_version) VALUES (${sqlStr(shortName)}, ${sqlStr(longName)}, ${sqlStr(operator)}, ${sqlStr(feedVersion)});`
  );
}

await readCsvStream(stopsPath, (row, headers) => {
  const lat = Number(row[headers.indexOf('stop_lat')]);
  const lon = Number(row[headers.indexOf('stop_lon')]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
  // Filter to Greater Dublin Area bounding box
  if (!inArea(lat, lon)) return;
  const stopId = row[headers.indexOf('stop_id')];
  const stopCodeIdx = headers.indexOf('stop_code');
  const stopCode = stopCodeIdx >= 0 && row[stopCodeIdx] ? row[stopCodeIdx] : stopId;
  const stopName = row[headers.indexOf('stop_name')];
  const hints = stopRoutes.has(stopId)
    ? Array.from(stopRoutes.get(stopId))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
        .join(',')
    : '';
  console.log(
    `INSERT OR REPLACE INTO stops (stop_id, stop_code, stop_name, lat, lon, routes_hint, feed_version) VALUES (${sqlStr(stopId)}, ${sqlStr(stopCode)}, ${sqlStr(stopName)}, ${lat}, ${lon}, ${sqlStr(hints)}, ${sqlStr(feedVersion)});`
  );
});

// Drop retired and out-of-area rows, but never empty a table this feed had nothing for.
if (uniqueRoutes.size) console.log(`DELETE FROM routes WHERE feed_version != ${sqlStr(feedVersion)};`);
if (areaStops.size) console.log(`DELETE FROM stops WHERE feed_version != ${sqlStr(feedVersion)};`);
