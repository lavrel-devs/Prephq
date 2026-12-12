// v1.21 PDF source pages: save validation, text tidying, the browser's line rebuilding, access rule, and the admin loader fix.
const assert = require('assert'), path = require('path'), fs = require('fs');
const root = path.join(__dirname, '..');
const L = require(path.join(root, 'src', 'services', 'sourcePages.logic.js'));
const X = require(path.join(root, 'public', 'js', 'pdf-extract.js'));
const A = require(path.join(root, 'src', 'utils', 'adminAccess.js'));

// cleanText: line endings, control characters, blank-line runs, trailing spaces; wording untouched
assert.strictEqual(L.cleanText('a  \r\nb\r\n\r\n\r\n\r\nc\u0000\u200b '), 'a\nb\n\nc');
assert.strictEqual(L.cleanText(null), '');
assert.strictEqual(L.cleanText('co-\nvalent'), 'co-\nvalent');

// validateSave
let v = L.validateSave({ sourceName: ' Gen  Chem ', topic: 'Bonding', pages: [{ pageNumber: 2, text: 'two' }, { pageNumber: 1, text: 'one', method: 'manual' }, { pageNumber: 2, text: 'two again' }] });
assert.ok(!v.error);
assert.deepStrictEqual(v.value.pages.map(p => [p.pageNumber, p.text, p.method]), [[1, 'one', 'manual'], [2, 'two again', 'digital']]);
assert.strictEqual(v.value.sourceName, 'Gen Chem');
assert.ok(L.validateSave({ pages: [{ pageNumber: 1, text: 'x' }] }).error, 'source name required');
assert.ok(L.validateSave({ sourceName: 'S', pages: [] }).error, 'pages required');
assert.ok(L.validateSave({ sourceName: 'S', pages: [{ pageNumber: 1, text: '   ' }] }).error, 'empty page refused');
assert.ok(L.validateSave({ sourceName: 'S', pages: [{ pageNumber: 0, text: 'x' }] }).error, 'bad page number');
assert.ok(L.validateSave({ sourceName: 'S', pages: [{ pageNumber: 1.5, text: 'x' }] }).error);
assert.ok(L.validateSave({ sourceName: 'S', pages: [{ pageNumber: 1, text: 'x'.repeat(L.MAX_PAGE_CHARS + 1) }] }).error, 'too long');
assert.ok(L.validateSave({ sourceName: 'S', pages: Array.from({ length: L.MAX_PAGES_PER_REQUEST + 1 }, (_, i) => ({ pageNumber: i + 1, text: 'x' })) }).error, 'too many in one request');
assert.strictEqual(L.validateSave({ sourceName: 'S', pages: [{ pageNumber: 1, text: 'x', method: 'evil' }] }).value.pages[0].method, 'digital', 'unknown method falls back');
assert.ok(!/[<>]/.test(L.validateSave({ sourceName: '<b>S</b>', pages: [{ pageNumber: 1, text: 'x' }] }).value.sourceName), 'angle brackets removed from names');
assert.strictEqual(L.sourceNameFromFile('General_Chemistry.PDF'), 'General Chemistry');

// textHash: same text (any spacing/case) matches, different text does not
assert.strictEqual(L.textHash('Hello  World\n'), L.textHash('hello world'));
assert.notStrictEqual(L.textHash('hello world'), L.textHash('hello worlds'));

// looksScanned
assert.ok(L.looksScanned('') && L.looksScanned('  12  ') && !L.looksScanned('The mole is the SI unit of amount of substance.'));

// linesFromItems: reading order, spaces between separate words, paragraph gaps, tolerance for slightly different baselines
const it = (s, x, y, w, h = 10) => ({ str: s, transform: [1, 0, 0, h, x, y], width: w, height: h });
let t = X.linesFromItems([
  it('World', 60, 700, 30), it('Hello', 10, 700.5, 30),          // same line, out of order, baseline off by 0.5
  it('Second line', 10, 688, 60),
  it('New paragraph', 10, 640, 70),                               // big gap -> blank line
  it('Title', 10, 740, 30, 20),                                   // higher on the page -> first
]);
assert.strictEqual(t, 'Title\n\nHello World\nSecond line\n\nNew paragraph');
assert.strictEqual(X.linesFromItems([it('a', 10, 700, 5), it('b', 15, 700, 5)]), 'ab', 'touching pieces are not split');
assert.strictEqual(X.linesFromItems([]), ''); assert.strictEqual(X.linesFromItems(null), '');
assert.strictEqual(X.linesFromItems([{ str: 5 }, null, { str: 'x' }]), '', 'junk items ignored');
assert.ok(X.isScanned('') && X.isScanned(' 3 ') && !X.isScanned('A real sentence of text sits here on the page.'));

// access: PDF sources follow the Courses permission
const view = { full: false, permissions: ['courses:view'] }, edit = { full: false, permissions: ['courses'] }, none = { full: false, permissions: ['students'] };
assert.ok(A.checkAccess(view, 'GET', '/source-pages') && !A.checkAccess(view, 'POST', '/source-pages'));
assert.ok(A.checkAccess(edit, 'POST', '/source-pages') && A.checkAccess(edit, 'DELETE', '/source-pages/abc'));
assert.ok(!A.checkAccess(none, 'GET', '/source-pages'));

// admin screen wiring + the loader fix
const html = fs.readFileSync(path.join(root, 'public', 'admin.html'), 'utf8');
assert.ok(!/Loading admin panel/.test(html), 'the loading text is gone');
const fetchFn = html.slice(html.indexOf('function adminFetch'), html.indexOf("// window.open() can't attach"));
assert.ok(!/load-screen/.test(fetchFn), 'requests no longer cover the screen with the loader');
assert.ok(/data-v="sources"/.test(html) && /id="v-sources"/.test(html) && /admin-sources\.js/.test(html) && /pdf-extract\.js/.test(html));
assert.ok(fs.existsSync(path.join(root, 'public', 'vendor', 'pdfjs', 'pdf.min.js')) && fs.existsSync(path.join(root, 'public', 'vendor', 'pdfjs', 'pdf.worker.min.js')), 'pdf.js is served by our own server');
console.log('source pages: all checks passed');
