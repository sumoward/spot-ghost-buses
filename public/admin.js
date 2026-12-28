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
  // No token entered: send no Authorization header at all, so a valid
  // Cloudflare Access (PIN) session authorizes the request on its own.
  return fetch(url, {
    ...opts,
    headers: {
      ...(opts.headers || {}),
      // Custom header: CSRF guard for cookie-authenticated admin calls.
      'X-Admin-Request': '1',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    }
  });
}

async function loadAll() {
  $('admin-status').textContent = 'Loading admin data…';
  try {
    const status = $('status-select').value;
    const route = $('route-filter').value.trim().toUpperCase();
    const params = new URLSearchParams({ status });
    if (route) params.set('route', route);

    const [sumRes, listRes, bugRes] = await Promise.all([
      authedFetch('/api/admin/summary'),
      authedFetch(`/api/admin/reports?${params.toString()}`),
      authedFetch('/api/admin/bug-reports?status=all')
    ]);
    const sumData = await sumRes.json();
    const listData = await listRes.json();
    if (!sumRes.ok || !listRes.ok) {
      // Token-free (Access PIN) sign-in did not authorize: only now reveal
      // the token field, as a fallback for when Access identity is off.
      $('token-field').hidden = false;
      $('admin-status').textContent =
        `${sumData.error || listData.error || 'Unauthorized.'} If you have not signed in through Cloudflare Access, reload and enter the PIN; otherwise enter ADMIN_TOKEN and load again.`;
      $('admin-workspace').hidden = true;
      return;
    }
    $('token-field').hidden = true;

    $('admin-workspace').hidden = false;
    $('logout-btn').hidden = false;
    $('sum-approved').textContent = String(sumData.by_status?.approved ?? 0);
    $('sum-pending').textContent = String(sumData.by_status?.pending ?? 0);
    $('sum-total').textContent = String(sumData.total_reports ?? 0);
    $('sum-meta').textContent =
      `Duplicates: ${sumData.by_status?.duplicate ?? 0} · Rejected: ${sumData.by_status?.rejected ?? 0} · Withdrawn: ${sumData.by_status?.withdrawn ?? 0} · GTFS stops in DB: ${sumData.stops_in_db ?? 0}`;

    renderBugReports(bugRes.ok ? await bugRes.json() : null);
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


function renderBugReports(data) {
  const list = $('bug-list');
  if (!data?.ok) {
    list.innerHTML = '<li class="muted">Bug reports unavailable (migration 0008 applied?).</li>';
    return;
  }
  const bugs = data.bug_reports || [];
  $('bug-heading').textContent = `Bug reports (${data.by_status?.new ?? 0} new, ${bugs.length} shown)`;
  if (!bugs.length) {
    list.innerHTML = '<li class="muted">No bug reports yet.</li>';
    return;
  }
  list.innerHTML = bugs.map((b) => `<li class="report-item" style="flex-direction:column;">
      <div>
        <span class="badge">${esc(b.status)}</span>
        <span class="muted">${esc(b.created_at)}</span>
        <div style="margin-top:6px; white-space:pre-wrap;">${esc(b.message)}</div>
        ${b.contact ? `<div class="muted">Contact: ${esc(b.contact)}</div>` : ''}
        <div class="muted">${esc(b.page || '')} ${esc(b.user_agent || '')}</div>
      </div>
      <div class="row-actions" style="margin-top:6px;">
        <button type="button" class="btn btn-secondary btn-small" data-bug-status="read" data-id="${esc(b.id)}">Mark read</button>
        <button type="button" class="btn btn-primary btn-small" data-bug-status="done" data-id="${esc(b.id)}">Mark done</button>
        <button type="button" class="btn btn-secondary btn-small" data-bug-status="new" data-id="${esc(b.id)}">Reopen</button>
      </div>
    </li>`).join('');
  list.querySelectorAll('button[data-bug-status]').forEach((btn) => {
    btn.onclick = async () => {
      const res = await authedFetch(`/api/admin/bug-reports/${encodeURIComponent(btn.dataset.id)}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: btn.dataset.bugStatus })
      });
      if (res.ok) loadAll();
    };
  });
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
  $('admin-status').textContent = 'Locked. Reload to sign in again through Cloudflare Access.';
};

// PIN-only first: try loading straight away with the Access session; the
// token field only appears if that is rejected (see loadAll).
loadAll();
