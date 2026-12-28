// Shared validation, normalization, coarse GPS rounding, moderation heuristics, and CSV helpers.

export const BEHAVIOURS = Object.freeze({
  disappeared: 'Vanished from live display',
  shown_never_came: 'Shown on display, never arrived',
  never_came: 'Scheduled, never showed up',
  drove_past_full: 'Drove past full / did not stop'
});

const BEHAVIOUR_ALIASES = {
  disappeared: 'disappeared',
  vanished: 'disappeared',
  ghost: 'disappeared',
  ghosted: 'disappeared',
  shown_never_came: 'shown_never_came',
  shown: 'shown_never_came',
  no_show: 'shown_never_came',
  noshow: 'shown_never_came',
  never_came: 'never_came',
  never_arrived: 'never_came',
  cancelled: 'never_came',
  drove_past_full: 'drove_past_full',
  full: 'drove_past_full',
  drove_past: 'drove_past_full'
};

// Simple abuse/profanity/URL heuristic so clean reports can auto-approve safely while suspicious ones go to manual review.
const URL_PATTERN = /(https?:\/\/|www\.|\.[a-z]{2,}\/)/i;
const PROFANITY_PATTERN = /\b(fuck|fucking|shit|cunt|bitch|bastard|dickhead|wanker|prick|slut|whore)\b/i;

// Dublin bounding box (generous Greater Dublin Area)
const DUBLIN_BOUNDS = {
  minLat: 53.05,
  maxLat: 53.7,
  minLon: -6.75,
  maxLon: -5.95
};

export function normalizeRoute(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/^ROUTE\s+/i, '')
    .replace(/\s+/g, '')
    .slice(0, 12);
}

export function normalizeBehaviour(raw) {
  const key = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  return Object.hasOwn(BEHAVIOUR_ALIASES, key) ? BEHAVIOUR_ALIASES[key] : null;
}

export function roundCoarseCoord(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  // 3 decimal places ≈ 111m latitude / ~67m longitude in Dublin (~100m privacy rounding)
  return Math.round(num * 1000) / 1000;
}

export function isWithinDublinArea(lat, lon) {
  if (lat === null || lon === null) return true;
  return (
    lat >= DUBLIN_BOUNDS.minLat &&
    lat <= DUBLIN_BOUNDS.maxLat &&
    lon >= DUBLIN_BOUNDS.minLon &&
    lon <= DUBLIN_BOUNDS.maxLon
  );
}

export function sanitizeText(value, maxLen = 280) {
  return String(value || '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export const ROUTE_PATTERN = /^(?:[A-Z]{1,2}\d{1,3}[A-Z]?|\d{1,3}[A-Z]{0,2})$/;

export function isValidRoute(route) {
  return Boolean(route) && ROUTE_PATTERN.test(route);
}

export function validateReportPayload(input, now = new Date()) {
  const errors = [];
  const route = normalizeRoute(input?.route);
  if (route && !isValidRoute(route)) {
    errors.push('Enter a valid Dublin bus route (for example 14, 39A, C1, or S6).');
  }

  let stop_id = sanitizeText(input?.stop_id, 24) || null;
  let stop_name = sanitizeText(input?.stop_name ?? input?.stop, 120);
  if (!stop_name && stop_id) {
    stop_name = `Stop ${stop_id}`;
  }
  const tooLongNumericStop = /^(?:stop\s*#?\s*)?\d{7,}$/i.test(stop_name) || (stop_id && /^\d{7,}$/.test(stop_id));
  if (tooLongNumericStop) {
    errors.push('Enter a valid Dublin bus stop number from the stop list (for example 2825).');
  }
  const numericStopMatch = !tooLongNumericStop ? stop_name.match(/^(?:stop\s*#?\s*)?(\d{1,6})$/i) : null;
  if (numericStopMatch) {
    if (!stop_id) stop_id = numericStopMatch[1];
    stop_name = `Stop ${numericStopMatch[1]}`;
  }
  if (stop_name && !tooLongNumericStop && !numericStopMatch && stop_name.length < 2) {
    errors.push('Enter a valid bus stop number or stop name.');
  }
  if (!route && !stop_name) {
    errors.push('Enter a bus route number or bus stop.');
  }

  const direction = sanitizeText(input?.direction, 80);

  const behaviour = normalizeBehaviour(input?.behaviour || 'disappeared');
  if (!behaviour) {
    errors.push('Choose what happened to the bus.');
  }

  const report_mode = input?.report_mode === 'later' ? 'later' : 'now';
  const source = ['pwa', 'agent', 'paste'].includes(input?.source) ? input.source : 'pwa';
  const note = sanitizeText(input?.note, 280);

  let occurredDate = now;
  if (input?.occurred_at || input?.time) {
    const parsed = new Date(input.occurred_at || input.time);
    if (Number.isNaN(parsed.getTime())) {
      errors.push('Provide a valid date and time.');
    } else {
      const maxFutureMs = 10 * 60 * 1000; // 10 min clock skew tolerance
      const maxPastMs = 30 * 24 * 60 * 60 * 1000; // 30 days back for "report later"
      if (parsed.getTime() > now.getTime() + maxFutureMs) {
        errors.push('Incident time cannot be in the future.');
      } else if (parsed.getTime() < now.getTime() - maxPastMs) {
        errors.push('Incident time must be within the last 30 days.');
      } else {
        occurredDate = parsed;
      }
    }
  }

  const lat_coarse = roundCoarseCoord(input?.lat ?? input?.lat_coarse);
  const lon_coarse = roundCoarseCoord(input?.lon ?? input?.lon_coarse);
  if ((lat_coarse !== null) !== (lon_coarse !== null)) {
    errors.push('Both latitude and longitude are required when sharing location.');
  } else if (!isWithinDublinArea(lat_coarse, lon_coarse)) {
    errors.push('Location appears outside the Greater Dublin area.');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      occurred_at: occurredDate.toISOString(),
      report_mode,
      route,
      stop_id,
      stop_name,
      direction,
      behaviour,
      note,
      lat_coarse,
      lon_coarse,
      source
    }
  };
}

export function needsManualModeration(report) {
  const combined = `${report.stop_name} ${report.direction} ${report.note}`;
  if (URL_PATTERN.test(combined)) {
    return { flagged: true, reason: 'contains_link' };
  }
  if (PROFANITY_PATTERN.test(combined)) {
    return { flagged: true, reason: 'profanity_filter' };
  }
  // Notes are published in open data, and no word list can catch names or allegations.
  if (report.note) {
    return { flagged: true, reason: 'has_note' };
  }
  return { flagged: false, reason: '' };
}

export function buildDedupeKey({ route, stop_name, direction = '', behaviour, device_token_hash, ip_hash }) {
  const actor = device_token_hash || ip_hash || 'anon';
  return `${route}|${String(stop_name || '').toLowerCase()}|${String(direction || '').toLowerCase()}|${behaviour}|${actor}`;
}

/**
 * Parse agent one-line format:
 *   GHOST route=14 stop="Ballinteer" behaviour=disappeared time=2026-12-21T08:15:00Z direction="Northbound" note="Waited 25m"
 */
export function parseAgentLine(rawText) {
  const text = String(rawText || '').trim();
  if (!/^GHOST\b/i.test(text)) {
    return { ok: false, error: 'Line must start with GHOST (for example: GHOST route=14 stop="Ballinteer" behaviour=disappeared).' };
  }

  const fields = {};
  const tokenRegex = /(\w+)=(?:"([^"]*)"|'([^']*)'|(\S+))/g;
  let match;
  while ((match = tokenRegex.exec(text)) !== null) {
    const key = match[1].toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? '';
    fields[key] = val;
  }

  return {
    ok: true,
    payload: {
      route: fields.route,
      stop_name: fields.stop || fields.stop_name,
      stop_id: fields.stop_id || null,
      direction: fields.direction || '',
      behaviour: fields.behaviour || fields.behavior || 'disappeared',
      occurred_at: fields.time || fields.occurred_at || null,
      note: fields.note || '',
      report_mode: fields.time || fields.occurred_at ? 'later' : 'now',
      lat: fields.lat ?? null,
      lon: fields.lon ?? null,
      source: 'agent'
    }
  };
}

export function csvEscape(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  let str = value === null || value === undefined ? '' : String(value);
  // Prevent spreadsheet formula injection (CSV injection) while preserving plain numbers like -6.256
  if (/^[=+\-@\t\r]/.test(str) && !/^-?\d+(\.\d+)?$/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function reportsToCsv(rows, { includeLocation = true } = {}) {
  const headers = [
    'id',
    'occurred_at',
    'created_at',
    'report_mode',
    'route',
    'stop_id',
    'stop_name',
    'direction',
    'behaviour',
    'note',
    ...(includeLocation ? ['lat_coarse', 'lon_coarse'] : []),
    'source'
  ];
  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => csvEscape(row[h])).join(','));
  }
  return lines.join('\n') + '\n';
}

const DUBLIN_DTF = new Intl.DateTimeFormat('en-IE', {
  timeZone: 'Europe/Dublin',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hour12: false
});

export function getDublinHourAndDay(isoString) {
  const date = new Date(isoString);
  const parts = DUBLIN_DTF.formatToParts(date);

  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const hour = Number(map.hour === '24' ? '00' : map.hour);
  const day = `${map.year}-${map.month}-${map.day}`;
  return { hour, day };
}

export async function sha256Hex(value) {
  const data = new TextEncoder().encode(String(value));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
