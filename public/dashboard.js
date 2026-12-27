(function () {
  'use strict';

  var statusBox = document.getElementById('status');
  var main = document.getElementById('main');
  var totalCountEl = document.getElementById('total-count');
  var returnedCountEl = document.getElementById('returned-count');
  var byRouteBody = document.getElementById('by-route-body');
  var byBehaviourBody = document.getElementById('by-behaviour-body');
  var recentBody = document.getElementById('recent-body');
  var routeFilterBar = document.getElementById('route-filter-bar');
  var routeFilterLabel = document.getElementById('route-filter-label');
  var copyViewLinkBtn = document.getElementById('copy-view-link-btn');
  var activeRoute = (new URLSearchParams(window.location.search).get('route') || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

  if (copyViewLinkBtn) {
    copyViewLinkBtn.addEventListener('click', function () {
      var shareUrl = window.location.href;
      var markCopied = function () {
        copyViewLinkBtn.textContent = 'Copied!';
        setTimeout(function () { copyViewLinkBtn.textContent = 'Copy share link'; }, 1800);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(shareUrl).then(markCopied).catch(function () {
          window.prompt('Copy share link:', shareUrl);
        });
      } else {
        window.prompt('Copy share link:', shareUrl);
      }
    });
  }

  function fetchJson(url) {
    return fetch(url, { headers: { 'Accept': 'application/json' } }).then(function (res) {
      if (!res.ok) {
        throw new Error('Request failed (' + res.status + ') for ' + url);
      }
      return res.json();
    });
  }

  function setStatus(message) {
    statusBox.textContent = '';
    statusBox.className = 'status-box';
    statusBox.setAttribute('role', 'status');
    statusBox.textContent = message;
  }

  function setError(message) {
    statusBox.textContent = '';
    statusBox.className = 'status-box error';
    statusBox.setAttribute('role', 'alert');
    var p = document.createElement('p');
    p.textContent = message;
    p.style.margin = '0';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Retry';
    btn.addEventListener('click', load);
    statusBox.appendChild(p);
    statusBox.appendChild(btn);
  }

  function clearBody(container) {
    while (container.firstChild) container.removeChild(container.firstChild);
  }

  function showEmpty(container, message) {
    clearBody(container);
    var p = document.createElement('p');
    p.className = 'empty';
    p.textContent = message;
    container.appendChild(p);
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function formatWhen(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('en-IE', {
      timeZone: 'Europe/Dublin',
      year: 'numeric', month: 'short', day: 'numeric',
      hour: '2-digit', minute: '2-digit'
    });
  }

  function renderTotalsTable(container, rows, labelFor) {
    clearBody(container);
    if (!rows.length) {
      showEmpty(container, 'No approved reports to count yet.');
      return;
    }
    var max = rows.reduce(function (m, r) { return Math.max(m, r.count); }, 0) || 1;

    var table = el('table');
    var caption = el('caption', null, 'Counts are community reports, not official statistics.');
    table.appendChild(caption);
    var thead = el('thead');
    var headRow = el('tr');
    var th1 = el('th', null, labelFor.header);
    th1.scope = 'col';
    var th2 = el('th', null, 'Reports');
    th2.scope = 'col';
    var th3 = el('th', null, 'Share');
    th3.scope = 'col';
    headRow.appendChild(th1);
    headRow.appendChild(th2);
    headRow.appendChild(th3);
    thead.appendChild(headRow);
    table.appendChild(thead);

    var tbody = el('tbody');
    rows.forEach(function (row) {
      var tr = el('tr');
      var th = el('th');
      th.scope = 'row';
      if (labelFor.href) {
        var link = el('a', null, labelFor.value(row));
        link.href = labelFor.href(row);
        th.appendChild(link);
      } else {
        th.textContent = labelFor.value(row);
      }
      var tdCount = el('td', 'num');
      tdCount.textContent = String(row.count);
      var tdBar = el('td', 'bar-cell');
      var bar = el('div', 'bar');
      bar.style.width = Math.round((row.count / max) * 100) + '%';
      bar.setAttribute('aria-hidden', 'true');
      tdBar.appendChild(bar);
      tr.appendChild(th);
      tr.appendChild(tdCount);
      tr.appendChild(tdBar);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    container.appendChild(table);
  }

  function renderRecentReports(reports) {
    clearBody(recentBody);
    if (!reports.length) {
      showEmpty(recentBody, 'No approved community reports yet.');
      return;
    }
    var ul = el('ul');
    ul.className = 'reports';
    reports.forEach(function (report) {
      var li = el('li');

      var head = el('div', 'report-head');
      var routeText = report.route ? ('Route ' + report.route) : 'Route not given';
      head.appendChild(el('span', 'route-chip', routeText));
      if (report.behaviour) {
        head.appendChild(el('span', 'behaviour-tag', report.behaviour.replace(/_/g, ' ')));
      }
      li.appendChild(head);

      var metaBits = [];
      if (report.stop_name) metaBits.push('Stop: ' + report.stop_name);
      if (report.stop_id) metaBits.push('Stop ID: ' + report.stop_id);
      if (report.direction) metaBits.push('Direction: ' + report.direction);
      if (report.occurred_at) metaBits.push('Occurred: ' + formatWhen(report.occurred_at));
      var meta = el('div', 'report-meta');
      meta.textContent = metaBits.join(' · ');
      li.appendChild(meta);

      if (report.note) {
        li.appendChild(el('p', 'report-note', 'Note: ' + report.note));
      }
      ul.appendChild(li);
    });
    recentBody.appendChild(ul);
  }

  function load() {
    setStatus('Loading community data…');
    main.hidden = true;

    if (routeFilterBar && routeFilterLabel) {
      if (activeRoute) {
        routeFilterLabel.textContent = 'Filtered to Route ' + activeRoute + ' (shareable link)';
        routeFilterBar.hidden = false;
      } else {
        routeFilterBar.hidden = true;
      }
    }

    var totalLbl = totalCountEl && totalCountEl.parentElement
      ? totalCountEl.parentElement.querySelector('.lbl')
      : null;
    if (totalLbl) {
      totalLbl.textContent = activeRoute
        ? 'approved community reports for Route ' + activeRoute
        : 'community reports recorded (all approved reports)';
    }

    Promise.all([
      activeRoute
        ? fetchJson('/api/stats?route=' + encodeURIComponent(activeRoute))
        : fetchJson('/api/stats'),
      activeRoute
        ? fetchJson('/api/reports?limit=20&route=' + encodeURIComponent(activeRoute))
        : fetchJson('/api/reports?limit=20')
    ]).then(function (results) {
      var stats = results[0];
      var reportsData = results[1];
      if (!stats || !reportsData) throw new Error('Missing data from the server.');

      var routeRows = Array.isArray(stats.by_route) ? stats.by_route : [];
      var behaviourRows = Array.isArray(stats.by_behaviour) ? stats.by_behaviour : [];
      var reports = Array.isArray(reportsData.reports) ? reportsData.reports : [];

      totalCountEl.textContent = String(Number(stats.total_approved_reports) || 0);
      returnedCountEl.textContent = String(reports.length);

      renderTotalsTable(byRouteBody, routeRows, {
        header: 'Route',
        value: function (r) { return 'Route ' + r.route; },
        href: function (r) { return '/dashboard?route=' + encodeURIComponent(r.route); }
      });
      renderTotalsTable(byBehaviourBody, behaviourRows, {
        header: 'Behaviour',
        value: function (r) { return r.label || r.key; }
      });
      renderRecentReports(reports);

      statusBox.hidden = true;
      main.hidden = false;

      var mapEl = document.getElementById('route-map');
      if (mapEl) {
        import('/dashboard-map.js').then(function (mod) {
          return mod.initDashboardMap({
            containerEl: mapEl,
            alertEl: document.getElementById('map-alert'),
            summaryEl: document.getElementById('map-summary'),
            promptEl: document.getElementById('map-load-prompt'),
            buttonEl: document.getElementById('map-load-button'),
            loadStops: function () {
              return fetchJson('/api/stops/catalogue').then(function (data) { return data.stops; });
            },
            reports: reports,
            activeRoute: activeRoute
          });
        }).catch(function (err) {
          var alertEl = document.getElementById('map-alert');
          if (alertEl) {
            alertEl.textContent = 'Could not load map module (' + (err && err.message ? err.message : 'unknown error') + ').';
            alertEl.hidden = false;
          }
          mapEl.hidden = true;
        });
      }
    }).catch(function (err) {
      console.error(err);
      main.hidden = true;
      statusBox.hidden = false;
      setError('Could not load community data. ' + (err && err.message ? err.message : '') +
        ' Please try again in a moment.');
    });
  }

  load();
})();
