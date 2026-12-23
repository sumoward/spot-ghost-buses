#!/usr/bin/env node
/**
 * Generate a D1 SQL seed file from NTA/TFI GTFS `stops.txt`, `routes.txt`,
 * and (optionally) `trips.txt` + `stop_times.txt` to populate `routes_hint`.
 *
 * Usage:
 *   node scripts/import-gtfs.mjs /path/to/gtfs-dir [feed-version] > migrations/0003_gtfs_seed.sql
 *   npm run --silent gtfs:import -- /path/to/gtfs-dir > migrations/0003_gtfs_seed.sql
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

const routeIdToShort = new Map();
const uniqueRoutes = new Map();

if (fs.existsSync(routesPath)) {
  await readCsvStream(routesPath, (row, headers) => {
    const id = row[headers.indexOf('route_id')];
    const shortName = (row[headers.indexOf('route_short_name')] || '').trim().toUpperCase();
    const longName = (row[headers.indexOf('route_long_name')] || '').trim();
    if (!id || !shortName) return;
    routeIdToShort.set(id, shortName);
    if (!uniqueRoutes.has(shortName)) {
      uniqueRoutes.set(shortName, longName);
    }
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
      tripIdToRoute.set(tripId, shortName);
    }
  });

  await readCsvStream(stopTimesPath, (row, headers) => {
    const tripId = row[headers.indexOf('trip_id')];
    const stopId = row[headers.indexOf('stop_id')];
    const shortName = tripIdToRoute.get(tripId);
    if (!stopId || !shortName) return;
    let set = stopRoutes.get(stopId);
    if (!set) {
      set = new Set();
      stopRoutes.set(stopId, set);
    }
    set.add(shortName);
  });
}

console.log(`-- Imported from NTA/TFI GTFS (${feedVersion})`);

for (const [shortName, longName] of uniqueRoutes.entries()) {
  console.log(
    `INSERT OR REPLACE INTO routes (route_short_name, route_long_name, operator, feed_version) VALUES (${sqlStr(shortName)}, ${sqlStr(longName)}, 'TFI', ${sqlStr(feedVersion)});`
  );
}

await readCsvStream(stopsPath, (row, headers) => {
  const lat = Number(row[headers.indexOf('stop_lat')]);
  const lon = Number(row[headers.indexOf('stop_lon')]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
  // Filter to Greater Dublin Area bounding box
  if (lat < 53.05 || lat > 53.7 || lon < -6.75 || lon > -5.95) return;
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
