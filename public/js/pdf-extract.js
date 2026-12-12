/* v1.21 - reads the text out of a PDF in the browser. Free, no AI, and the PDF never leaves this computer.
   Works page by page. Pages with almost no text are flagged as "looks scanned" (the next step reads those with an AI model).
   linesFromItems() is pure and is tested in Node (tests/sourcepages.test.js). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PdfExtract = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var MIN_TEXT_CHARS = 25;
  var LIB = '/vendor/pdfjs/pdf.min.js', WORKER = '/vendor/pdfjs/pdf.worker.min.js';

  // pdf.js text items -> readable text. Items on the same baseline become one line (left to right); a bigger vertical gap
  // than a normal line break becomes a blank line, so paragraphs survive. Columns are not detected: a two-column page
  // reads across both columns, which the admin fixes in the preview.
  function linesFromItems(items) {
    var rows = [];
    (items || []).forEach(function (it) {
      if (!it || typeof it.str !== 'string' || !it.transform) return;
      var h = Math.abs(it.height || it.transform[3] || 10) || 10, y = it.transform[5], x = it.transform[4];
      var row = null;
      for (var i = rows.length - 1; i >= 0 && i >= rows.length - 6; i--) {          // recent rows only: fast on big pages
        if (Math.abs(rows[i].y - y) <= Math.max(2, rows[i].h * 0.45)) { row = rows[i]; break; }
      }
      if (!row) { row = { y: y, h: h, parts: [] }; rows.push(row); }
      row.h = Math.max(row.h, h);
      row.parts.push({ x: x, w: it.width || 0, s: it.str });
    });
    rows.sort(function (a, b) { return b.y - a.y; });
    var out = [], prev = null;
    rows.forEach(function (r) {
      r.parts.sort(function (a, b) { return a.x - b.x; });
      var line = '', endX = null;
      r.parts.forEach(function (p) {
        if (!p.s) return;
        if (endX !== null && p.x - endX > r.h * 0.18 && !/^\s/.test(p.s) && !/\s$/.test(line)) line += ' ';
        line += p.s; endX = p.x + p.w;
      });
      line = line.replace(/[ \t]+/g, ' ').trim();
      if (!line) return;
      if (prev && prev.y - r.y > Math.max(prev.h, r.h) * 1.9) out.push('');
      out.push(line); prev = r;
    });
    return out.join('\n');
  }

  function isScanned(text) { return String(text || '').replace(/\s+/g, '').length < MIN_TEXT_CHARS; }

  function loadLib() {
    if (typeof window === 'undefined') return Promise.reject(new Error('Needs a browser'));
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script'); s.src = LIB;
      s.onload = function () { window.pdfjsLib.GlobalWorkerOptions.workerSrc = WORKER; resolve(window.pdfjsLib); };
      s.onerror = function () { reject(new Error('Could not load the PDF reader. Check your connection and try again.')); };
      document.head.appendChild(s);
    });
  }

  // extract(file, { onProgress(done, total), shouldStop() }) -> { pageCount, pages: [{ pageNumber, text, scanned }] }
  async function extract(file, opts) {
    opts = opts || {};
    var lib = await loadLib();
    var buf = await file.arrayBuffer();
    var pdf;
    try { pdf = await lib.getDocument({ data: buf }).promise; }
    catch (e) {
      if (e && e.name === 'PasswordException') throw new Error('This PDF is password protected. Remove the password and try again.');
      throw new Error('That file could not be read as a PDF.');
    }
    var pages = [];
    for (var n = 1; n <= pdf.numPages; n++) {
      if (opts.shouldStop && opts.shouldStop()) break;
      var text = '';
      try {
        var page = await pdf.getPage(n);
        var tc = await page.getTextContent();
        text = linesFromItems(tc.items);
        page.cleanup();
      } catch (e) { text = ''; }
      pages.push({ pageNumber: n, text: text, scanned: isScanned(text) });
      if (opts.onProgress) opts.onProgress(n, pdf.numPages);
      if (n % 5 === 0) await new Promise(function (r) { setTimeout(r, 0); });       // let the screen breathe on big files
    }
    try { await pdf.destroy(); } catch (e) {}
    return { pageCount: pdf.numPages, pages: pages };
  }

  return { extract: extract, linesFromItems: linesFromItems, isScanned: isScanned, MIN_TEXT_CHARS: MIN_TEXT_CHARS };
});
