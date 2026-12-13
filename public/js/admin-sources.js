/* PDF sources (admin, v1.26): upload a PDF, read its text in the browser (free, no API), OCR the whole document locally in one action,
   then review and save the extracted text. The PDF itself is never uploaded or stored. Scanned pages use bundled Tesseract.js locally;
   no page image is sent anywhere.
   Depends on admin.html globals: toast, canView, myAccess, allCourses, loadCourses; AdminUI (admin-ui.js); PdfExtract (pdf-extract.js). */
(function () {
  'use strict';
  var U = window.AdminUI, E = U.E, api = U.api, ago = U.ago;
  var GOOD = '#16a34a', WARN = '#d97706', BRAND = '#3E5C8A';
  var PER_VIEW = 10, SEND = 25;
  var root, work = null, stop = false, reading = false;
  var $ = function (id) { return document.getElementById(id); };
  var nf = function (n) { return Number(n || 0).toLocaleString('en-NG'); };
  var canChange = function () { return myAccess.fullAccess || (myAccess.permissions || []).indexOf('courses') > -1; };
  var chip = function (t, c) { return '<span style="display:inline-block;padding:2px 9px;border-radius:99px;font-size:11px;font-weight:800;color:#fff;background:' + c + '">' + E(t) + '</span>'; };
  var btn = function (label, fn, cls, style) { return '<button class="' + (cls || 'ab ab-gray') + '" style="' + (style || '') + '" onclick="' + fn + '">' + label + '</button>'; };
  var field = function (label, inner, style) { return '<label class="xf" style="' + (style || '') + '"><span>' + E(label) + '</span>' + inner + '</label>'; };

  async function open() {
    root = $('src-root'); if (!root) return;
    if (!canView('courses')) { root.innerHTML = '<div class="xal warn">Your account does not have access to Courses.</div>'; return; }
    if (!(allCourses || []).length) { try { await loadCourses(); } catch (e) {} }
    var opts = (allCourses || []).slice().sort(function (a, b) { return String(a.courseCode).localeCompare(String(b.courseCode)); })
      .map(function (c) { return '<option value="' + E(c.key) + '">' + E(c.courseCode) + ' - ' + E(c.courseTitle) + '</option>'; }).join('');
    root.innerHTML =
      '<div class="xal" style="margin-bottom:12px">Pick a course and one or more PDFs. Click <b>Read PDF</b> once: the browser combines the selected files into one course source, and bundled Tesseract.js reads scanned pages locally with no API call or credit. Review and approve the text before saving; the PDFs themselves are <b>never stored</b>.</div>' +
      (canChange() ? '<div class="xcard" id="src-form"><h3>Add a PDF</h3><div class="xgrid">' +
        field('Course', '<select class="f-input" id="src-course"><option value="">Choose a course</option>' + opts + '</select>') +
        field('Source name', '<input class="f-input" id="src-name" maxlength="120" placeholder="e.g. General Chemistry, Chapter 3">') +
        field('Topic (optional)', '<input class="f-input" id="src-topic" maxlength="100" placeholder="e.g. Chemical bonding">') +
        field('PDF files', '<input class="f-input" type="file" id="src-file" accept="application/pdf,.pdf" multiple onchange="AdminSources.picked()">') +
        '</div><div class="xbar" style="margin-top:10px">' + btn('Read PDF', 'AdminSources.read()', 'btn-main', 'width:auto;padding:9px 18px;font-size:13px') +
        '<span class="xmut" id="src-prog"></span></div></div>' : '') +
      '<div id="src-work"></div>' +
      '<div class="xcard"><div class="xbar" style="margin-bottom:10px"><h3 style="margin:0;flex:1">Saved sources</h3>' +
        '<select class="f-input" id="src-filter" style="max-width:240px" onchange="AdminSources.list()"><option value="">All courses</option>' + opts + '</select>' + btn('Export course backup', 'AdminSources.exportCourse()', 'ab ab-ok') + '</div>' +
        '<div id="src-list" class="xmut">Loading...</div></div>';
    list();
  }

  function picked() {
    var f = $('src-file') && $('src-file').files[0]; if (!f) return;
    var n = $('src-name'); if (n && !n.value.trim()) n.value = f.name.replace(/\.pdf$/i, '').replace(/_+/g, ' ').slice(0, 120);
  }

  async function read() {
    if (reading) return;
    var course = $('src-course').value, name = $('src-name').value.trim(), topic = $('src-topic').value.trim(), files = Array.prototype.slice.call(($('src-file') && $('src-file').files) || []);
    if (!course) return toast('Choose a course first', 'warn');
    if (!name) return toast('Give this source a name', 'warn');
    if (!files.length) return toast('Choose at least one PDF file', 'warn');
    if (files.some(function (f) { return !/\.pdf$/i.test(f.name) && f.type !== 'application/pdf'; })) return toast('Every selected file must be a PDF', 'warn');
    reading = true; stop = false; work = null; $('src-work').innerHTML = '';
    var prog = $('src-prog'); prog.textContent = 'Opening...';
    try {
      var pages = [], offset = 0;
      for (var fi = 0; fi < files.length; fi++) {
        var f = files[fi];
        prog.textContent = 'Opening PDF ' + (fi + 1) + ' of ' + files.length + '…';
        var r = await PdfExtract.extract(f, { renderScanned: true, renderWidth: 1800, shouldStop: function () { return stop; }, onProgress: function (d, t) { prog.textContent = 'Reading PDF ' + (fi + 1) + ' of ' + files.length + ', page ' + d + ' of ' + t + '...'; } });
        r.pages.forEach(function (p) { pages.push({ n: offset + p.pageNumber, text: p.text, scanned: p.scanned, image: p.image || '', approved: false, skip: false, edited: false, saved: false, ocr: false, ocring: false, model: '' }); });
        offset += r.pages.length;
      }
      work = { course: course, name: name, topic: topic, fileName: files.length + ' PDF file' + (files.length === 1 ? '' : 's'), view: 0, batchOcring: false, pages: pages };
      prog.textContent = '';
      render();
    } catch (e) { prog.textContent = ''; toast(e.message || 'Could not read that PDF', 'warn'); }
    reading = false;
  }

  function counts() {
    var c = { total: work.pages.length, text: 0, scanned: 0, ocr: 0, approved: 0, saved: 0 };
    work.pages.forEach(function (p) { if (p.scanned) c.scanned++; else c.text++; if (p.ocr) c.ocr++; if (p.approved && !p.saved) c.approved++; if (p.saved) c.saved++; });
    return c;
  }

  function render() {
    var box = $('src-work'); if (!box || !work) return;
    var c = counts(), from = work.view * PER_VIEW, to = Math.min(work.pages.length, from + PER_VIEW), pages = work.pages.slice(from, to);
    var nPages = Math.ceil(work.pages.length / PER_VIEW);
    box.innerHTML = '<div class="xcard"><h3>' + E(work.name) + ' <span class="xmut">' + E(work.fileName) + '</span></h3>' +
      '<div class="xs">' + nf(c.total) + ' pages: <b>' + nf(c.text) + '</b> with digital text' + (c.scanned ? ', <b style="color:' + WARN + '">' + nf(c.scanned) + ' scanned</b>' : '') + (c.ocr ? ', <b style="color:' + BRAND + '">' + nf(c.ocr) + ' OCR ready</b>' : '') +
      '. <b style="color:' + GOOD + '">' + nf(c.approved) + '</b> approved, waiting to save' + (c.saved ? ', ' + nf(c.saved) + ' saved' : '') + '.</div>' +
      '<div class="xbar" style="margin:10px 0">' +
        (c.scanned ? btn(work.batchOcring ? 'OCR entire PDF locally…' : 'OCR entire PDF locally', 'AdminSources.ocrAll()', 'btn-main', 'width:auto;padding:9px 18px;font-size:13px' + (work.batchOcring ? ';opacity:.65;pointer-events:none' : '')) : '') + btn('Approve all pages with text', 'AdminSources.approveAll()') + btn('Clear approvals', 'AdminSources.clearAll()') +
        btn('Save ' + nf(c.approved) + ' approved page' + (c.approved === 1 ? '' : 's'), 'AdminSources.save()', 'btn-main', 'width:auto;padding:9px 18px;font-size:13px' + (c.approved ? '' : ';opacity:.5')) +
        btn('Discard', 'AdminSources.discard()') + '<span class="xmut" id="src-save-msg"></span></div>' +
      '<div class="xcard" style="margin:8px 0;padding:12px"><div class="xbar" style="margin-bottom:6px"><b style="flex:1">Combined extracted text</b>' + btn('Copy all text', 'AdminSources.copyCombined()', 'ab ab-edit') + btn('Download .txt', 'AdminSources.downloadCombined()', 'ab ab-gray') + btn('Apply corrected text to pages', 'AdminSources.applyCombined()', 'ab ab-ok') + '</div><div class="xmut" style="font-size:11px;margin-bottom:6px">Page markers are included. Copy this whole document to your own correction tool, paste the corrected version here, then apply it back to the page records before approving and saving.</div><textarea id="src-combined" class="f-input" rows="12" style="width:100%;font:13px/1.5 ui-monospace,Menlo,monospace"></textarea></div>' +
      pages.map(function (p) {
        var i = work.pages.indexOf(p), empty = !p.text.trim();
        return '<div class="xcard" style="margin:8px 0;padding:12px' + (p.saved ? ';opacity:.7' : '') + '"><div class="xbar" style="margin-bottom:6px">' +
          '<b style="flex:1">Page ' + p.n + ' ' + (p.saved ? chip('Saved', BRAND) : p.ocr ? chip('OCR text', BRAND) : empty ? chip('No text found', WARN) : p.scanned ? chip('Scanned page', WARN) : chip('Text found', GOOD)) + '</b>' +
          (p.scanned && !p.saved && p.ocring ? chip('Reading locally', BRAND) : '') +
          '<label style="display:flex;gap:6px;align-items:center;font-weight:700;font-size:13px"><input type="checkbox" ' + (p.approved ? 'checked ' : '') + (p.saved ? 'disabled ' : '') + 'onchange="AdminSources.approve(' + i + ',this.checked)"> Approve</label></div>' +
          '<textarea class="f-input" rows="' + Math.min(14, Math.max(4, p.text.split('\\n').length + 1)) + '" style="width:100%;font:13px/1.5 ui-monospace,Menlo,monospace" ' + (p.saved ? 'readonly ' : '') +
          'placeholder="No text was found on this page. Read it with OCR or type it here if you want it saved." oninput="AdminSources.edit(' + i + ',this.value)">' + E(p.text) + '</textarea>' + (p.model ? '<div class="xmut" style="margin-top:5px;font-size:11px">OCR model: ' + E(p.model) + '</div>' : '') + '</div>';
      }).join('') +
      (nPages > 1 ? '<div class="xpg">' + btn('Prev', 'AdminSources.go(' + (work.view - 1) + ')', 'ab ab-gray', work.view === 0 ? 'opacity:.5;pointer-events:none' : '') +
        'Pages ' + (from + 1) + ' to ' + to + ' of ' + work.pages.length + btn('Next', 'AdminSources.go(' + (work.view + 1) + ')', 'ab ab-gray', work.view >= nPages - 1 ? 'opacity:.5;pointer-events:none' : '') + '</div>' : '') +
      '</div>';
    var combined = $('src-combined'); if (combined) combined.value = combinedText();
  }

  function combinedText() {
    return (work ? work.pages : []).map(function (p) { return '--- Page ' + p.n + ' ---\n' + String(p.text || '').trim(); }).join('\n\n');
  }

  function go(v) { var n = Math.ceil(work.pages.length / PER_VIEW); work.view = Math.max(0, Math.min(n - 1, v)); render(); window.scrollTo({ top: $('src-work').offsetTop - 20 }); }
  async function ocr(i, quiet) {
    var p = work && work.pages[i];
    if (!p || !p.image || p.ocring) { if (!quiet) toast('This page has no renderable scan image', 'warn'); return false; }
    p.ocring = true; render();
    var ok = false;
    try {
      var out = await PdfExtract.ocrImage(p.image, { onProgress: function (m) {
        var pct = m && typeof m.progress === 'number' ? Math.round(m.progress * 100) : 0;
        var label = m && m.status ? String(m.status).replace(/_/g, ' ') : 'reading';
        var msg = $('src-prog'); if (msg) msg.textContent = 'Local OCR: ' + label + (pct ? ' ' + pct + '%' : '') + '…';
      } });
      p.text = String(out.text || '').trim();
      var confidence = typeof out.confidence === 'number' ? ' · ' + Math.round(out.confidence) + '% confidence' : '';
      p.model = String(out.engine || 'Tesseract.js · eng (local)') + confidence;
      p.ocr = true; p.edited = false;
      ok = true;
      var msg = $('src-prog'); if (msg) msg.textContent = '';
      if (!quiet) toast('Page ' + p.n + ' read locally — no API or credits used');
    } catch (e) { if (!quiet) toast(e.message || 'Could not read this scanned page', 'warn'); }
    p.ocring = false; render();
    return ok;
  }
  async function ocrAll() {
    var todo = work.pages.filter(function (p) { return p.scanned && p.image && !p.ocr && !p.saved; });
    if (!todo.length) return toast('All scanned pages already have OCR text');
    work.batchOcring = true; render();
    var failed = 0;
    for (var i = 0; i < todo.length; i++) {
      var p = todo[i], idx = work.pages.indexOf(p), msg = $('src-prog');
      if (msg) msg.textContent = 'Local OCR: page ' + (i + 1) + ' of ' + todo.length + '…';
      if (!await ocr(idx, true)) failed++;
    }
    work.batchOcring = false; render();
    toast(failed ? 'Local OCR finished with ' + failed + ' failed page' + (failed === 1 ? '' : 's') + ' — review the page list' : 'Entire PDF OCR complete — no API or credits used');
  }
  function approve(i, on) { var p = work.pages[i]; if (on && !p.text.trim()) { toast('Type some text before approving this page', 'warn'); render(); return; } p.approved = !!on; refreshHead(); }
  function edit(i, v) { var p = work.pages[i]; p.text = v; p.edited = true; if (p.approved && !v.trim()) p.approved = false; var combined = $('src-combined'); if (combined) combined.value = combinedText(); }
  async function copyCombined() { var text = combinedText(); try { await navigator.clipboard.writeText(text); toast('Combined text copied'); } catch (e) { var el = $('src-combined'); if (el) { el.focus(); el.select(); document.execCommand('copy'); toast('Combined text copied'); } } }
  function downloadCombined() { var blob = new Blob([combinedText()], { type: 'text/plain;charset=utf-8' }), a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = (work.name || 'source') + '-ocr.txt'; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000); }
  function applyCombined() {
    var el = $('src-combined'), raw = el && el.value || '', re = /---\s*Page\s+(\d+)\s*---\s*\n([\s\S]*?)(?=\n---\s*Page\s+\d+\s*---|$)/gi, match, seen = 0;
    if (!raw.trim()) return toast('Paste corrected combined text first', 'warn');
    while ((match = re.exec(raw))) {
      var page = work.pages.find(function (p) { return p.n === Number(match[1]); });
      if (!page || page.saved) continue;
      page.text = match[2].trim(); page.edited = true; if (page.approved && !page.text) page.approved = false; seen++;
    }
    if (!seen) return toast('No editable page markers found. Keep the --- Page N --- lines intact.', 'warn');
    render(); toast('Applied corrected text to ' + seen + ' page' + (seen === 1 ? '' : 's') + '. Review, approve, and save.');
  }
  function approveAll() { work.pages.forEach(function (p) { if (!p.saved && p.text.trim()) p.approved = true; }); render(); }
  function clearAll() { work.pages.forEach(function (p) { if (!p.saved) p.approved = false; }); render(); }
  function discard() { if (!confirm('Throw away this reading? Nothing saved is affected.')) return; work = null; $('src-work').innerHTML = ''; }
  function refreshHead() { var s = document.querySelector('#src-work .xs'); if (!s) return render(); render(); }

  async function save() {
    var todo = work.pages.filter(function (p) { return p.approved && !p.saved && p.text.trim(); });
    if (!todo.length) return toast('Approve at least one page first', 'warn');
    var msg = $('src-save-msg'), added = 0, updated = 0, unchanged = 0;
    for (var i = 0; i < todo.length; i += SEND) {
      var chunk = todo.slice(i, i + SEND);
      msg.textContent = 'Saving ' + Math.min(i + SEND, todo.length) + ' of ' + todo.length + '...';
      var r = await api('POST', '/api/admin/source-pages', { course: work.course, sourceName: work.name, topic: work.topic,
        pages: chunk.map(function (p) { return { pageNumber: p.n, text: p.text, method: p.ocr ? 'ocr' : ((p.scanned && p.edited) ? 'manual' : 'digital'), model: p.ocr ? p.model : '' }; }) });
      if (!r.ok) { msg.textContent = ''; toast((r.data && r.data.error) || 'Could not save', 'warn'); render(); list(); return; }
      added += r.data.added; updated += r.data.updated; unchanged += r.data.unchanged;
      chunk.forEach(function (p) { p.saved = true; });
    }
    toast('Saved: ' + added + ' new' + (updated ? ', ' + updated + ' updated' : '') + (unchanged ? ', ' + unchanged + ' unchanged' : ''));
    render(); list();
  }

  async function list() {
    var box = $('src-list'); if (!box) return;
    var f = $('src-filter') ? $('src-filter').value : '';
    var r = await api('GET', '/api/admin/source-pages' + (f ? '?course=' + encodeURIComponent(f) : ''));
    if (!r.ok) { box.textContent = (r.data && r.data.error) || 'Could not load sources'; return; }
    if (!r.data.length) { box.textContent = 'Nothing saved yet.'; return; }
    var ch = canChange();
    box.className = '';
    box.innerHTML = '<div class="tbl-wrap"><table><thead><tr><th>Source</th><th>Course</th><th>Pages</th><th>Text</th><th>Saved</th><th></th></tr></thead><tbody>' +
      r.data.map(function (s) {
        var how = [s.digital ? s.digital + ' from PDF' : '', s.ocr ? s.ocr + ' scanned' : '', s.manual ? s.manual + ' typed' : ''].filter(Boolean).join(', ');
        var key = encodeURIComponent(s.courseKey) + '|' + encodeURIComponent(s.sourceName);
        return '<tr><td><b>' + E(s.sourceName) + '</b>' + (s.topic ? '<div class="xmut" style="font-size:12px">' + E(s.topic) + '</div>' : '') + '</td><td>' + E(String(s.courseKey).toUpperCase()) + '</td>' +
          '<td>' + nf(s.pages) + '<div class="xmut" style="font-size:12px">p. ' + s.firstPage + '-' + s.lastPage + '</div></td><td>' + nf(s.chars) + ' chars<div class="xmut" style="font-size:12px">' + E(how) + '</div></td>' +
          '<td>' + E(ago(s.updatedAt)) + '</td><td>' + btn('View', "AdminSources.view('" + key + "')") + (ch ? ' ' + btn('Delete', "AdminSources.removeSource('" + key + "')", 'ab ab-del') : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function exportCourse() {
    var course = $('src-filter') && $('src-filter').value;
    if (!course) return toast('Choose one course in the Saved sources filter first', 'warn');
    var a = document.createElement('a'); a.href = '/api/admin/source-pages/export?course=' + encodeURIComponent(course); a.download = ''; document.body.appendChild(a); a.click(); a.remove();
    toast('Course backup download started');
  }

  function parseKey(k) { var a = String(k).split('|'); return { course: decodeURIComponent(a[0]), source: decodeURIComponent(a[1] || '') }; }

  async function view(k) {
    var x = parseKey(k);
    var r = await api('GET', '/api/admin/source-pages/pages?course=' + encodeURIComponent(x.course) + '&source=' + encodeURIComponent(x.source));
    if (!r.ok) return toast((r.data && r.data.error) || 'Could not load pages', 'warn');
    var ch = canChange();
    U.modal('<h3>' + E(x.source) + ' <span class="xmut">' + E(x.course.toUpperCase()) + '</span></h3><div style="max-height:60vh;overflow:auto">' +
      r.data.map(function (p) {
        return '<div class="xcard" style="margin:8px 0;padding:10px"><div class="xbar"><b style="flex:1">Page ' + p.pageNumber + ' <span class="xmut">' + E(p.method) + (p.model ? ' · ' + E(p.model) : '') + '</span></b>' +
          (ch ? btn('Save', "AdminSources.savePage('" + p._id + "')") + ' ' + btn('Delete', "AdminSources.removePage('" + p._id + "','" + k.replace(/'/g, '') + "')", 'ab ab-del') : '') + '</div>' +
          '<textarea class="f-input" id="sp-' + p._id + '" rows="6" style="width:100%;font:13px/1.5 ui-monospace,Menlo,monospace;margin-top:6px"' + (ch ? '' : ' readonly') + '>' + E(p.text) + '</textarea></div>';
      }).join('') + '</div><div class="xbar" style="margin-top:10px">' + btn('Close', 'AdminUI.closeModal()') + '</div>', true);
  }

  async function savePage(id) {
    var t = $('sp-' + id); if (!t) return;
    var r = await api('PUT', '/api/admin/source-pages/' + id, { text: t.value });
    toast(r.ok ? 'Page saved' : ((r.data && r.data.error) || 'Could not save'), r.ok ? undefined : 'warn'); if (r.ok) list();
  }
  async function removePage(id, k) {
    if (!confirm('Delete this page?')) return;
    var r = await api('DELETE', '/api/admin/source-pages/' + id);
    if (!r.ok) return toast((r.data && r.data.error) || 'Could not delete', 'warn');
    list(); view(k);
  }
  async function removeSource(k) {
    var x = parseKey(k);
    if (!confirm('Delete every saved page of "' + x.source + '"? This cannot be undone.')) return;
    var r = await api('DELETE', '/api/admin/source-pages?course=' + encodeURIComponent(x.course) + '&source=' + encodeURIComponent(x.source));
    toast(r.ok ? 'Deleted ' + r.data.deleted + ' pages' : ((r.data && r.data.error) || 'Could not delete'), r.ok ? undefined : 'warn'); list();
  }

  window.AdminSources = { open: open, picked: picked, read: read, ocr: ocr, ocrAll: ocrAll, copyCombined: copyCombined, downloadCombined: downloadCombined, applyCombined: applyCombined, go: go, approve: approve, edit: edit, approveAll: approveAll, clearAll: clearAll,
    discard: discard, save: save, list: list, exportCourse: exportCourse, view: view, savePage: savePage, removePage: removePage, removeSource: removeSource };
})();
