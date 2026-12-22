/* Email (admin): compose, choose audience, test, confirm. Depends on admin.html globals: toast, myAccess; and AdminUI. */
(function () {
  'use strict';
  var U = window.AdminUI, E = U.E, api = U.api;
  var state = { audiences: [], token: '', q: '' }, typing;
  var $ = function (id) { return document.getElementById(id); };
  var canChange = function () { return myAccess.fullAccess || (myAccess.permissions || []).indexOf('email') > -1; };
  var fail = function (r) { toast((r.data && r.data.error) || 'Something went wrong'); };
  var draft = function () { return { subject: $('eml-subject').value, message: $('eml-message').value, audience: $('eml-audience').value }; };
  var chosen = function () { return state.audiences.filter(function (a) { return a.key === $('eml-audience').value; })[0]; };

  async function open() {
    var root = $('eml-root'); if (!root) return;
    state.token = '';
    root.innerHTML =
      (canChange() ? '<div class="xcard"><h3>New offers and updates email</h3><div class="xs">Goes only to students with a verified email who turned offers on and have not unsubscribed. An unsubscribe link is added for you. Type {name} for the student’s first name.</div>' +
        '<label class="xf"><span>Audience</span><select class="f-input" id="eml-audience" onchange="AdminEmail.changed()"></select></label>' +
        '<div id="eml-count" class="xal ok">Counting…</div>' +
        '<label class="xf"><span>Subject</span><input class="f-input" id="eml-subject" maxlength="150" oninput="AdminEmail.changed()"></label>' +
        '<label class="xf"><span>Message</span><textarea class="f-input" id="eml-message" rows="8" maxlength="5000" oninput="AdminEmail.changed()"></textarea></label>' +
        '<label class="xf"><span>Your email, for the test</span><input class="f-input" type="email" id="eml-to" autocomplete="email"></label>' +
        '<div class="xbar"><button class="ab ab-gray" id="eml-test" onclick="AdminEmail.test()">1. Send test to myself</button>' +
        '<button class="ab ab-edit" id="eml-send" onclick="AdminEmail.send()" disabled>2. Confirm and send</button></div></div>' : '') +
      '<div class="xcard"><h3>Emails left today</h3><div class="xs">Counted by this app. Resets at 1am Lagos time. Codes and reminders use these too.</div><div id="eml-quota" class="xmut">Loading…</div></div>' +
      '<div class="xcard"><h3>Send history</h3><div class="xs">If the daily limit is reached, the rest go out later, between 10am and 8pm.</div><button class="ab ab-gray" onclick="AdminEmail.history()">Refresh</button><div id="eml-history" style="overflow-x:auto" class="xmut">Loading…</div></div>' +
      '<div class="xcard"><h3>Opt-in status</h3><div class="xs">Only students can change these. Newest 50 shown.</div><input class="f-input" id="eml-q" placeholder="Search name, matric or email" value="' + E(state.q) + '" oninput="AdminEmail.search()"><div id="eml-students" style="overflow-x:auto" class="xmut">Loading…</div></div>';
    state.page = 1; history(); students(); if (canChange()) audiences();
  }

  function count() { var a = chosen(); if (a) $('eml-count').textContent = a.count + (a.count === 1 ? ' student' : ' students') + ' will receive this.'; }
  async function audiences() {
    var r = await api('GET', '/api/admin/email/audiences');
    if (!r.ok) return fail(r);
    state.audiences = r.data;
    var sel = $('eml-audience'), was = sel.value;
    sel.innerHTML = r.data.map(function (a) { return '<option value="' + E(a.key) + '">' + E(a.label) + ' (' + E(a.count) + ')</option>'; }).join('');
    if (was) sel.value = was;
    count();
  }
  // Any edit means the test no longer matches what would be sent.
  function changed() { state.token = ''; $('eml-send').disabled = true; count(); }

  async function test() {
    var body = draft(); body.to = $('eml-to').value;
    $('eml-test').disabled = true;
    var r = await api('POST', '/api/admin/email/test', body);
    $('eml-test').disabled = false;
    if (!r.ok) return fail(r);
    state.token = r.data.token; $('eml-send').disabled = false;
    toast('Test sent. Check it, then confirm.');
    audiences();
  }

  async function send() {
    var a = chosen();
    if (!a || !confirm('Send "' + $('eml-subject').value + '" to ' + a.count + ' student(s) — ' + a.label + '?')) return;
    $('eml-send').disabled = true;
    var body = draft(); body.token = state.token; body.count = a.count;
    var r = await api('POST', '/api/admin/email/send', body);
    if (!r.ok) { fail(r); $('eml-send').disabled = false; return audiences(); }
    state.token = '';
    toast('Sending to ' + r.data.total + ' student(s)');
    history();
  }

  async function quota() {
    var r = await api('GET', '/api/admin/email/quota'), el = $('eml-quota');
    if (!el) return;
    if (!r.ok) { el.textContent = (r.data && r.data.error) || 'Could not load'; return; }
    el.innerHTML = r.data.map(function (p) {
      return '<div class="xsw"><b>' + E(p.name) + '<small>' + (p.campaigns ? 'Used for campaigns' : 'Login and reset codes only') + '</small></b><span>' +
        (p.configured ? E(p.remaining) + ' left of ' + E(p.limit) : 'Not set up') + '</span></div>';
    }).join('');
  }

  async function history(page) {
    if (page) state.page = page;
    quota();
    var r = await api('GET', '/api/admin/email/campaigns?page=' + (state.page || 1)), el = $('eml-history');
    if (!el) return;
    if (!r.ok) { el.textContent = (r.data && r.data.error) || 'Could not load'; return; }
    var rows = r.data.rows;
    el.innerHTML = rows.length ? '<table><thead><tr><th>Subject</th><th>By</th><th>Status</th><th>Sent</th><th>Waiting</th><th>Skipped</th><th>Failed</th><th></th></tr></thead><tbody>' + rows.map(function (c) {
      // Taken off the queue but never reported back: the server restarted mid-send. Not retried.
      var lost = c.status === 'sending' ? 0 : Math.max(0, c.total - c.sent - c.skipped - c.failed - (c.cancelled || 0) - c.waiting);
      var note = (c.cancelled ? c.cancelled + ' cancelled. ' : '') + (lost ? lost + ' unconfirmed. ' : '') + (c.status === 'sending' ? c.lastError || '' : '');
      return '<tr><td>' + E(c.subject) + '<div class="xmut">' + E(new Date(c.createdAt).toLocaleString()) + '</div></td><td>' + E(c.createdBy) + '</td><td>' + E(c.status) +
        '<div class="xmut">' + E(note) + '</div></td><td>' + E(c.sent) + ' of ' + E(c.total) + '</td><td>' + E(c.waiting) + '</td><td>' + E(c.skipped) + '</td><td>' +
        (c.failed ? '<button class="ab ab-gray" data-id="' + E(c._id) + '" onclick="AdminEmail.failures(this.dataset.id)">' + E(c.failed) + ' · view</button>' : '0') + '</td><td>' +
        (c.status === 'sending' && canChange() ? '<button class="ab ab-del" data-id="' + E(c._id) + '" onclick="AdminEmail.stop(this.dataset.id)">Stop</button>' : '') + '</td></tr>';
    }).join('') + '</tbody></table>' + U.pager(r.data, 'AdminEmail.history') : 'Nothing sent yet';
  }

  async function failures(id) {
    var r = await api('GET', '/api/admin/email/campaigns/' + encodeURIComponent(id) + '/failures');
    if (!r.ok) return fail(r);
    U.modal('<div class="modal-title">Failed sends</div><div class="modal-sub">Newest first. These are not retried.</div><div style="max-height:60vh;overflow:auto"><table><thead><tr><th>Matric</th><th>Reason</th><th>When</th></tr></thead><tbody>' +
      r.data.map(function (f) { return '<tr><td>' + E(f.matric) + '</td><td>' + E(f.error) + '</td><td>' + E(new Date(f.at).toLocaleString()) + '</td></tr>'; }).join('') +
      '</tbody></table></div><div class="mfooter"><button class="btn-cancel" onclick="AdminUI.closeModal()">Close</button></div>', true);
  }
  async function stop(id) {
    if (!confirm('Stop this email? Students still waiting will not get it.')) return;
    var r = await api('POST', '/api/admin/email/campaigns/' + encodeURIComponent(id) + '/stop');
    if (!r.ok) fail(r);
    history();
  }

  function search() { clearTimeout(typing); typing = setTimeout(function () { state.q = $('eml-q').value; students(); }, 300); }
  async function students() {
    var r = await api('GET', '/api/admin/email/students?q=' + encodeURIComponent(state.q)), el = $('eml-students');
    if (!el) return;
    if (!r.ok) { el.textContent = (r.data && r.data.error) || 'Could not load'; return; }
    var yn = function (on) { return on ? '<span class="badge b-ok">On</span>' : '<span class="badge b-gray">Off</span>'; };
    el.innerHTML = r.data.length ? '<table><thead><tr><th>Student</th><th>Email</th><th>Verified</th><th>Offers</th><th>Reminders</th></tr></thead><tbody>' + r.data.map(function (s) {
      return '<tr><td>' + E(s.name) + '<div class="xmut">' + E(s.matric) + '</div></td><td>' + E(s.email) + '</td><td>' + (s.verified ? 'Yes' : 'No') + '</td><td>' + yn(s.offers) + '</td><td>' + yn(s.reminders) + '</td></tr>';
    }).join('') + '</tbody></table>' : 'No students with an email match';
  }

  window.AdminEmail = { open: open, changed: changed, test: test, send: send, stop: stop, history: history, failures: failures, search: search };
})();
