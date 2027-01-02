/* Admin extras: remembers the open tab, loads every tab on start, Growth desk,
   student filters + bulk actions, sortable/exportable tables, quick jump. */
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var KEY = 'wreddi_admin_tab', current = 'dashboard', restoring = false, loadedAt = null;
  var SUBS = { system: 'AdminSystem', command: 'AdminCommand', secondary: 'AdminSecondary' };
  var sel = new Set(), shown = [];
  var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var money = function (n) { return '₦' + Math.round(n).toLocaleString(); };

  /* ── Styles, menu entry and view ── */
  var css = document.createElement('style');
  css.textContent = '.xbar2{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px}.xbar2 .f-input{width:auto;padding:7px 10px}' +
    '#x-status{font-size:11px;color:var(--t3);white-space:nowrap}th.x-sort{cursor:pointer;user-select:none}.x-csv{margin-left:auto}' +
    '#x-jump{position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:999;display:none;padding:12vh 16px}#x-jump>div{max-width:420px;margin:auto;background:var(--surf);border-radius:16px;padding:12px;border:1px solid var(--bd)}' +
    '#x-jump input{width:100%}#x-jl{max-height:50vh;overflow:auto;margin-top:8px}#x-jl div{padding:10px;border-radius:8px;cursor:pointer;font-weight:600;font-size:13px}#x-jl div:hover,#x-jl div:first-child{background:var(--brand-lt)}' +
    '#x-note{width:100%;min-height:110px}@media(max-width:700px){#x-status,#x-go,#x-refresh,#x-auto,label[title^="Reload"]{display:none!important}}';
  document.head.appendChild(css);

  var nav = document.querySelector('.nav-item[data-v="dashboard"]');
  nav.insertAdjacentHTML('afterend', '<div class="nav-item" data-v="insights" onclick="go(\'insights\',this)"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M3.5 18.5l6-6 4 4L22 6.9 20.6 5.5l-7.1 8-4-4L2 17z"/></svg>Growth desk</div>');
  VIEW_AREA.insights = 'students';
  document.querySelector('.content').insertAdjacentHTML('beforeend',
    '<div id="v-insights" class="view"><div class="ph"><div><div class="ph-title">Growth desk</div><div class="ph-sub">Money, signups and who to follow up today</div></div></div>' +
    '<div class="sg" id="x-cards"></div><div class="tw"><div class="th"><div class="th-title">Revenue, last 6 months</div></div><div style="height:240px;padding:12px"><canvas id="x-rev"></canvas></div></div>' +
    '<div id="x-lists"></div><div class="tw"><div class="th"><div class="th-title">My notes (saved on this device)</div></div><div style="padding:12px"><textarea class="f-input" id="x-note" placeholder="Follow-ups, ideas, things to fix"></textarea></div></div></div>');
  try { $('x-note').value = localStorage.getItem('wreddi_admin_note') || ''; } catch (e) {}
  $('x-note').addEventListener('input', function () { try { localStorage.setItem('wreddi_admin_note', this.value); } catch (e) {} });

  document.querySelector('.tb-right').insertAdjacentHTML('afterbegin',
    '<span id="x-status"></span><button class="ab" id="x-refresh" title="Reload every tab">⟳ All</button><button class="ab" id="x-go" title="Jump to a tab (Ctrl J)">Jump</button><label class="ab" title="Reload the open tab every 2 minutes"><input type="checkbox" id="x-auto"> Auto</label>');

  /* ── Growth desk ── */
  var revChart;
  function waLink(s, msg) {
    var n = String(s.whatsapp || s.phone || '').replace(/\D/g, '');
    if (!n) return '<span style="color:var(--t4)">No number</span>';
    if (n.charAt(0) === '0') n = '234' + n.slice(1);
    return '<a class="ab ab-ok" target="_blank" rel="noopener" href="https://wa.me/' + n + '?text=' + encodeURIComponent(msg) + '">WhatsApp</a>';
  }
  function list(title, rows, msg, info) {
    return '<div class="tw"><div class="th"><div class="th-title">' + title + ' (' + rows.length + ')</div></div><div class="tbl-wrap"><table><thead><tr><th>Name</th><th>Matric</th><th>Detail</th><th>Reach out</th></tr></thead><tbody>' +
      (rows.slice(0, 100).map(function (s) {
        var first = String(s.name || '').split(' ')[0];
        return '<tr><td><b>' + escHtml(s.name) + '</b></td><td>' + escHtml(s.matric) + '</td><td>' + escHtml(info(s)) + '</td><td>' + waLink(s, msg.replace('{name}', first)) + '</td></tr>';
      }).join('') || '<tr class="empty-row"><td colspan="4">Nobody here right now</td></tr>') + '</tbody></table></div></div>';
  }
  function renderInsights() {
    var st = Array.isArray(allStudents) ? allStudents : [], pays = Array.isArray(allPayments) ? allPayments : [];
    var now = Date.now(), DAY = 864e5, d = new Date();
    var age = function (s) { return (now - new Date(s.createdAt)) / DAY; };
    var left = function (s) { return s.tierExpiresAt && s.premiumPlan !== 'lifetime' ? (new Date(s.tierExpiresAt) - now) / DAY : null; };
    var premium = st.filter(function (s) { return s.tier === 'premium' && (left(s) === null || left(s) > 0); });
    var months = [];
    for (var i = 5; i >= 0; i--) {
      var m = new Date(d.getFullYear(), d.getMonth() - i, 1);
      months.push({ k: m.getFullYear() + '-' + m.getMonth(), l: m.toLocaleString('en', { month: 'short' }), v: 0 });
    }
    pays.forEach(function (p) {
      var x = new Date(p.createdAt), hit = months.find(function (m) { return m.k === x.getFullYear() + '-' + x.getMonth(); });
      if (hit) hit.v += p.amount || 0;
    });
    var card = function (v, l) { return '<div class="sc"><div class="sc-val">' + v + '</div><div class="sc-lbl">' + l + '</div></div>'; };
    $('x-cards').innerHTML = card(st.filter(function (s) { return age(s) <= 7; }).length, 'Signups, 7 days') +
      card(st.filter(function (s) { return age(s) <= 30; }).length, 'Signups, 30 days') +
      card(premium.length, 'Active premium') + card((st.length ? Math.round(premium.length / st.length * 100) : 0) + '%', 'Premium rate') +
      card(money(months[5].v), 'Revenue this month') + card(money(months[4].v), 'Revenue last month') +
      card(st.filter(function (s) { return !s.quizCount; }).length, 'Never practised');
    var ex = function (s) { return new Date(s.tierExpiresAt).toLocaleDateString(); };
    $('x-lists').innerHTML =
      list('Premium ending within 14 days', st.filter(function (s) { var l = left(s); return s.tier === 'premium' && l !== null && l > 0 && l <= 14; }), 'Hi {name}, your Wreddi Premium ends soon. Would you like to renew?', function (s) { return 'Ends ' + ex(s); }) +
      list('Premium ended in the last 30 days', st.filter(function (s) { var l = left(s); return s.premiumPlan && l !== null && l <= 0 && l > -30; }), 'Hi {name}, your Wreddi Premium has ended. Would you like to renew?', function (s) { return 'Ended ' + ex(s); }) +
      list('Signed up but never practised', st.filter(function (s) { return !s.quizCount && s.active !== false && age(s) <= 30; }), 'Hi {name}, welcome to Wreddi. Do you need help starting your first quiz?', function (s) { return 'Joined ' + new Date(s.createdAt).toLocaleDateString(); });
    if (window.Chart) {
      if (revChart) revChart.destroy();
      revChart = new Chart($('x-rev'), { type: 'bar', data: { labels: months.map(function (m) { return m.l; }), datasets: [{ data: months.map(function (m) { return m.v; }), backgroundColor: '#2557D6', borderRadius: 6 }] }, options: { maintainAspectRatio: false, plugins: { legend: { display: false } } } });
    }
  }
  async function loadInsights() {
    await Promise.all([loadStudents(), canView('payments') ? loadPayments() : null]);
    renderInsights();
  }

  /* ── Student filters and bulk actions ── */
  $('st-body').closest('.tw').insertAdjacentHTML('beforebegin', '<div class="xbar2">' +
    '<select class="f-input" id="x-fplan"><option value="">All plans</option><option value="premium">Premium</option><option value="free">Free</option></select>' +
    '<select class="f-input" id="x-fstat"><option value="">Any status</option><option value="on">Active</option><option value="off">Suspended</option></select>' +
    '<select class="f-input" id="x-fact"><option value="">Any activity</option><option value="never">Never practised</option><option value="new">Joined this week</option><option value="low">Best score under 50%</option></select>' +
    '<b id="x-n" style="font-size:12px">0 selected</b><button class="ab" data-b="on">Activate</button><button class="ab ab-warn" data-b="off">Suspend</button><button class="ab ab-edit" data-b="month">Give 30 days Premium</button><button class="ab" data-b="out">Sign out</button><button class="ab ab-copy" data-b="copy">Copy numbers</button></div>');
  var head = $('st-body').parentNode.querySelector('thead tr');
  head.insertAdjacentHTML('afterbegin', '<th><input type="checkbox" id="x-all" aria-label="Select all shown"></th>');
  var baseRender = window.renderStudents, lastList = [];
  window.renderStudents = function (rows) {
    lastList = rows;
    var p = $('x-fplan').value, s = $('x-fstat').value, a = $('x-fact').value;
    shown = rows.filter(function (x) {
      return (!p || (x.tier === 'premium') === (p === 'premium')) && (!s || (x.active !== false) === (s === 'on')) &&
        (!a || (a === 'never' ? !x.quizCount : a === 'new' ? Date.now() - new Date(x.createdAt) < 6048e5 : x.quizCount && x.best < 50));
    });
    baseRender(shown);
    var trs = $('st-body').querySelectorAll('tr');
    if (!shown.length) { if (trs[0]) trs[0].firstElementChild.colSpan = 13; return; }
    trs.forEach(function (tr, i) {
      var td = tr.insertCell(0), c = document.createElement('input');
      c.type = 'checkbox'; c.dataset.m = shown[i].matric; c.checked = sel.has(shown[i].matric); td.appendChild(c);
    });
  };
  var count = function () { $('x-n').textContent = sel.size + ' selected'; };
  ['x-fplan', 'x-fstat', 'x-fact'].forEach(function (id) { $(id).onchange = function () { window.renderStudents(lastList); }; });
  $('st-body').addEventListener('change', function (e) { var m = e.target.dataset.m; if (!m) return; e.target.checked ? sel.add(m) : sel.delete(m); count(); });
  $('x-all').onchange = function () { var on = this.checked; shown.forEach(function (s) { on ? sel.add(s.matric) : sel.delete(s.matric); }); window.renderStudents(lastList); count(); };
  var json = function (method, body) { return { method: method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }; };
  document.querySelector('#v-students .xbar2').addEventListener('click', async function (e) {
    var b = e.target.dataset.b; if (!b) return;
    var ids = Array.from(sel); if (!ids.length) return toast('Tick some students first');
    if (b === 'copy') {
      var nums = allStudents.filter(function (s) { return sel.has(s.matric); }).map(function (s) { return s.whatsapp || s.phone; }).filter(Boolean);
      return navigator.clipboard.writeText(nums.join('\n')).then(function () { toast(nums.length + ' numbers copied'); });
    }
    if (!confirm(e.target.textContent + ' for ' + ids.length + ' student(s)?')) return;
    var ok = 0, bad = 0;
    for (var i = 0; i < ids.length; i++) {
      var u = encodeURIComponent(ids[i]);
      try {
        var r = await (b === 'month' ? adminFetch('/api/admin/users/' + u + '/tier', json('PUT', { tier: 'premium', plan: 'monthly' }))
          : b === 'out' ? adminFetch('/api/admin/platform/security/signout', json('POST', { matric: ids[i] }))
          : adminFetch('/api/admin/students/' + u, json('PUT', { active: b === 'on' })));
        r.ok ? ok++ : bad++;
      } catch (err) { bad++; }
    }
    toast(ok + ' done' + (bad ? ', ' + bad + ' failed' : ''));
    sel.clear(); count(); $('x-all').checked = false; loadStudents();
  });

  /* ── Every table: tap a heading to sort, export what you see ── */
  document.querySelector('.content').addEventListener('click', function (e) {
    var th = e.target.closest('th'); if (!th || e.target.tagName === 'INPUT') return;
    var table = th.closest('table'), body = table.tBodies[0], i = th.cellIndex, dir = th.dataset.dir === '1' ? -1 : 1;
    th.dataset.dir = dir === 1 ? '1' : '';
    var val = function (tr) { return tr.cells[i] ? tr.cells[i].textContent.trim() : ''; };
    Array.from(body.rows).filter(function (r) { return !r.classList.contains('empty-row'); })
      .sort(function (a, b) { return dir * val(a).localeCompare(val(b), undefined, { numeric: true }); })
      .forEach(function (r) { body.appendChild(r); });
  });
  function exportTable(t) {
    var out = Array.from(t.rows).map(function (r) {
      return Array.from(r.cells).map(function (c) {
        var v = c.textContent.trim().replace(/\s+/g, ' ');
        if (/^[=+\-@]/.test(v)) v = "'" + v;
        return '"' + v.replace(/"/g, '""') + '"';
      }).join(',');
    }).join('\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + out], { type: 'text/csv' })); a.download = 'wreddi-' + current + '.csv'; a.click();
  }
  function decorate() {
    var view = $('v-' + current); if (!view) return;
    view.querySelectorAll('.tw').forEach(function (w) {
      var t = w.querySelector('table'), h = w.querySelector('.th'); if (!t || !h) return;
      t.querySelectorAll('th').forEach(function (x) { x.classList.add('x-sort'); });
      if (h.querySelector('.x-csv')) return;
      var b = document.createElement('button'); b.className = 'ab x-csv'; b.textContent = 'CSV'; b.onclick = function () { exportTable(t); }; h.appendChild(b);
    });
  }

  /* ── Remember the tab ── */
  var baseGo = window.go;
  window.go = function (v, el) {
    if (!$('v-' + v)) return;
    current = v; baseGo(v, el);
    if (v === 'insights') loadInsights();
    var hash = '#' + v;
    if (!restoring && location.hash.split('/')[0] !== hash) history.pushState(null, '', hash);
    try { sessionStorage.setItem(KEY, location.hash || hash); } catch (e) {}
    decorate();
  };
  Object.keys(SUBS).forEach(function (v) {
    var api = window[SUBS[v]]; if (!api || !api.show) return;
    var show = api.show;
    api.show = function (t) {
      history.replaceState(null, '', '#' + v + '/' + t);
      try { sessionStorage.setItem(KEY, location.hash); } catch (e) {}
      return show.apply(this, arguments);
    };
  });
  var initial = location.hash;
  try { initial = initial || sessionStorage.getItem(KEY) || ''; } catch (e) {}
  async function restore(hash) {
    var part = String(hash).slice(1).split('/'), v = part[0];
    if (!v || !$('v-' + v) || (VIEW_AREA[v] && !canView(VIEW_AREA[v]))) return;
    restoring = true;
    window.go(v);
    history.replaceState(null, '', '#' + v + (part[1] ? '/' + part[1] : ''));
    restoring = false;
    if (part[1] && SUBS[v]) { await window[SUBS[v]].open(); await window[SUBS[v]].show(part[1]); }
  }
  window.addEventListener('popstate', function () { restore(location.hash || '#dashboard'); });

  /* ── Load everything on start ── */
  async function loadAll() {
    var jobs = [
      ['dashboard', loadDashboard], ['students', loadStudents], ['payments', loadPayments], ['courses', loadCourseList],
      ['questions', loadQuestions], ['questions', loadQuality], ['ai-review', loadAIReview], ['contests', loadContests], ['recurring', loadTemplates],
      ['announcements', loadAnnouncements], ['plan-settings', loadPlanSettings], ['analytics', loadAnalytics], ['admins', loadAdmins], ['activity', loadActivity],
      ['support', loadSupport], ['followups', loadFollowups], ['course-notes', loadNotesAdmin], ['security', loadSecurity]
    ];
    [['secondary', 'AdminSecondary'], ['system', 'AdminSystem'], ['command', 'AdminCommand'], ['links', 'AdminLinks'], ['sites', 'AdminSites'], ['email', 'AdminEmail'], ['sources', 'AdminSources'], ['blog', 'AdminBlog']]
      .forEach(function (x) { if (window[x[1]]) jobs.push([x[0], function () { return window[x[1]].open(); }]); });
    jobs = jobs.filter(function (j) { return canView(VIEW_AREA[j[0]]); });
    var done = 0, total = jobs.length;
    async function worker() {
      var j;
      while ((j = jobs.shift())) {
        /* the open tab already loaded itself; do not reset what you are using */
        if (j[0] !== current) { try { await j[1](); } catch (e) {} }
        if (j[0] === 'system' && current !== 'system' && window.AdminSystem) AdminSystem.stop();
        $('x-status').textContent = 'Loading ' + (++done) + '/' + total;
      }
    }
    await Promise.all([worker(), worker(), worker()]);
    if (canView('students')) renderInsights();
    loadedAt = new Date();
    $('x-status').textContent = 'Updated ' + loadedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  var baseBoot = window.bootAdmin, booted = false;
  window.bootAdmin = async function () {
    await baseBoot();
    await restore(initial);
    decorate();
    if (!booted) { booted = true; loadAll(); }
  };
  $('x-refresh').onclick = function () { window.go(current); loadAll(); };
  setInterval(function () { if ($('x-auto').checked && !document.hidden && !document.querySelector('.modal-bg.on') && current !== 'sources' && current !== 'blog' && current !== 'email') window.go(current); }, 120000);

  /* ── Quick jump ── */
  document.body.insertAdjacentHTML('beforeend', '<div id="x-jump"><div><input class="f-input" id="x-jq" placeholder="Type a tab name, then Enter"><div id="x-jl"></div></div></div>');
  function items() {
    var q = $('x-jq').value.toLowerCase();
    $('x-jl').innerHTML = Array.from(document.querySelectorAll('.sidebar .nav-item')).filter(function (n) { return n.style.display !== 'none' && n.textContent.toLowerCase().includes(q); })
      .map(function (n) { return '<div data-j="' + n.dataset.v + '">' + escHtml(n.textContent.trim()) + '</div>'; }).join('');
  }
  function jump(open) { $('x-jump').style.display = open ? 'block' : 'none'; if (open) { $('x-jq').value = ''; items(); $('x-jq').focus(); } }
  function pick(n) { if (n && n.dataset.j) { jump(false); window.go(n.dataset.j); } }
  $('x-go').onclick = function () { jump(true); };
  $('x-jq').oninput = items;
  $('x-jq').onkeydown = function (e) { if (e.key === 'Enter') pick($('x-jl').firstElementChild); };
  $('x-jump').onclick = function (e) { e.target.id === 'x-jump' ? jump(false) : pick(e.target.closest('[data-j]')); };
  document.addEventListener('keydown', function (e) { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') { e.preventDefault(); jump(true); } if (e.key === 'Escape') jump(false); });

  /* tables fill in after their data arrives, so tag them again as they change */
  var t; new MutationObserver(function () { clearTimeout(t); t = setTimeout(decorate, 250); }).observe(document.querySelector('.content'), { childList: true, subtree: true });
})();
