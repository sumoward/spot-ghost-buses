#!/usr/bin/env node
/**
 * Generate a D1 SQL seed file from NTA/TFI GTFS `stops.txt` and `routes.txt`.
 * Usage:
 *   node scripts/import-gtfs.mjs /path/to/gtfs-dir [feed-version] > migrations/0002_gtfs_seed.sql
 */
import fs from 'node:fs';
import path from 'node:path';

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

const gtfsDir = process.argv[2];
const feedVersion = process.argv[3] || `gtfs-${new Date().toISOString().slice(0, 10)}`;

if (!gtfsDir) {
  console.error('Usage: node scripts/import-gtfs.mjs /path/to/gtfs-dir [feed-version]');
  process.exit(1);
}

const stopsPath = path.join(gtfsDir, 'stops.txt');
if (!fs.existsSync(stopsPath)) {
  console.error(`Missing ${stopsPath}`);
  process.exit(1);
}

const stopLines = fs.readFileSync(stopsPath, 'utf8').split(/\r?\n/).filter(Boolean);
const stopHeaders = parseCsvLine(stopLines[0]);
const idx = (name) => stopHeaders.indexOf(name);

console.log(`-- Imported from NTA/TFI GTFS (${feedVersion})`);
for (const line of stopLines.slice(1)) {
  const row = parseCsvLine(line);
  const lat = Number(row[idx('stop_lat')]);
  const lon = Number(row[idx('stop_lon')]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
  // Filter to Greater Dublin Area bounding box
  if (lat < 53.05 || lat > 53.7 || lon < -6.75 || lon > -5.95) continue;
  const stopId = row[idx('stop_id')];
  const stopCode = idx('stop_code') >= 0 ? row[idx('stop_code')] : stopId;
  const stopName = row[idx('stop_name')];
  console.log(
    `INSERT OR REPLACE INTO stops (stop_id, stop_code, stop_name, lat, lon, routes_hint, feed_version) VALUES (${sqlStr(stopId)}, ${sqlStr(stopCode)}, ${sqlStr(stopName)}, ${lat}, ${lon}, '', ${sqlStr(feedVersion)});`
  );
}
