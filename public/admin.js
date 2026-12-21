const $ = (id) => document.getElementById(id);

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getToken() {
  return $('admin-token').value.trim();
}

async function authedFetch(url, opts = {}) {
  const token = getToken();
  return fetch(url, {
    ...opts,
    headers: {
      ...(opts.headers || {}),
      Authorization: `Bearer ${token}`
    }
  });
}

async function loadAll() {
  const token = getToken();
  if (!token) {
    $('admin-status').textContent = 'Enter ADMIN_TOKEN first.';
    return;
  }
  $('admin-status').textContent = 'Loading admin data…';
  try {
    const status = $('status-select').value;
    const route = $('route-filter').value.trim().toUpperCase();
    const params = new URLSearchParams({ status });
    if (route) params.set('route', route);

    const [sumRes, listRes] = await Promise.all([
      authedFetch('/api/admin/summary'),
      authedFetch(`/api/admin/reports?${params.toString()}`)
    ]);
    const sumData = await sumRes.json();
    const listData = await listRes.json();
    if (!sumRes.ok || !listRes.ok) {
      $('admin-status').textContent = sumData.error || listData.error || 'Unauthorized.';
      $('admin-workspace').hidden = true;
      return;
    }

    $('admin-workspace').hidden = false;
    $('logout-btn').hidden = false;
    $('sum-approved').textContent = String(sumData.by_status?.approved ?? 0);
    $('sum-pending').textContent = String(sumData.by_status?.pending ?? 0);
    $('sum-total').textContent = String(sumData.total_reports ?? 0);
    $('sum-meta').textContent =
      `Duplicates: ${sumData.by_status?.duplicate ?? 0} · Rejected: ${sumData.by_status?.rejected ?? 0} · Withdrawn: ${sumData.by_status?.withdrawn ?? 0} · GTFS stops in DB: ${sumData.stops_in_db ?? 0}`;

    const reports = listData.reports || [];
    $('queue-heading').textContent = `Reports (${reports.length})`;
    $('admin-status').textContent = 'Unlocked.';
    if (reports.length === 0) {
      $('queue-list').innerHTML = '<li class="muted">No matching reports.</li>';
      return;
    }

    $('queue-list').innerHTML = reports
      .map((r) => {
        const title = [r.route ? `Route ${r.route}` : '', r.stop_name || (r.stop_id ? `Stop ${r.stop_id}` : '')]
          .filter(Boolean)
          .join(' · ') || 'Ghost bus';
        return `<li class="report-item" style="flex-direction:column;">
          <div>
            <strong>${esc(title)}</strong> ${r.direction ? `(${esc(r.direction)})` : ''}
            <span class="badge" style="margin-left:6px;">${esc(r.status)}</span>
            <div class="muted">${esc(r.occurred_at)} · ${esc(r.behaviour)} · ${esc(r.source)}</div>
            ${r.note ? `<div class="muted">"${esc(r.note)}"</div>` : ''}
          </div>
          <div class="row-actions" style="margin-top:6px;">
            <button type="button" class="btn btn-primary btn-small" data-act="approve" data-id="${esc(r.id)}">Approve</button>
            <button type="button" class="btn btn-secondary btn-small" data-act="duplicate" data-id="${esc(r.id)}">Duplicate</button>
            <button type="button" class="btn btn-secondary btn-small" data-act="reject" data-id="${esc(r.id)}">Reject</button>
            <button type="button" class="btn btn-danger btn-small" data-del="${esc(r.id)}">Delete</button>
          </div>
        </li>`;
      })
      .join('');

    $('queue-list').querySelectorAll('button[data-act]').forEach((btn) => {
      btn.onclick = () => moderate(btn.dataset.id, btn.dataset.act);
    });
    $('queue-list').querySelectorAll('button[data-del]').forEach((btn) => {
      btn.onclick = () => deleteReport(btn.dataset.del);
    });
  } catch {
    $('admin-status').textContent = 'Network error loading admin data.';
  }
}

async function moderate(id, action) {
  const res = await authedFetch(`/api/admin/reports/${encodeURIComponent(id)}/moderate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, reason: `admin_ui_${action}` })
  });
  if (res.ok) loadAll();
}

async function deleteReport(id) {
  if (!confirm('Permanently delete this report from D1?')) return;
  const res = await authedFetch(`/api/admin/reports/${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (res.ok) loadAll();
}

async function downloadExport(format) {
  const res = await authedFetch(`/api/admin/export.${format}`);
  if (!res.ok) {
    $('admin-status').textContent = `Export failed (${res.status}).`;
    return;
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `spot-ghost-buses-admin-export.${format}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$('load-btn').onclick = loadAll;
$('refresh-btn').onclick = loadAll;
$('status-select').onchange = loadAll;
$('route-filter').onchange = loadAll;
$('export-csv-btn').onclick = () => downloadExport('csv');
$('export-json-btn').onclick = () => downloadExport('json');
$('logout-btn').onclick = () => {
  $('admin-token').value = '';
  $('admin-workspace').hidden = true;
  $('logout-btn').hidden = true;
  $('admin-status').textContent = 'Locked.';
};
