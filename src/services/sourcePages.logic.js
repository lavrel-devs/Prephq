'use strict';
// v1.21 - PDF source pages. Pure parts (no database, no network) so they can be tested on their own.
// The PDF itself never reaches the server: the admin's browser reads the text, the admin fixes and approves it
// page by page, and only the approved text is sent here and saved as SourcePage rows.

const MAX_PAGES_PER_REQUEST = 40;      // the browser sends a long PDF in several requests
const MAX_PAGE_CHARS = 30000;          // one printed page is about 3,000; this is generous
const MAX_PAGE_NUMBER = 5000;
const MIN_TEXT_CHARS = 25;             // fewer characters than this on a page = probably a scan, or a blank page
const METHODS = ['digital', 'ocr', 'manual'];

// Tidy extracted text without changing what it says: line endings, stray control characters, runs of blank lines,
// trailing spaces. A hyphen at the end of a line is left alone (it may be a real hyphen).
function cleanText(raw) {
  return String(raw == null ? '' : raw)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b\ufeff]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function cleanName(raw, max) {
  return String(raw == null ? '' : raw).replace(/[<>\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

// The file name without ".pdf", used as the default source name.
function sourceNameFromFile(fileName) {
  return cleanName(String(fileName || '').replace(/\.pdf$/i, '').replace(/[_]+/g, ' '), 120);
}

// Validates a save request. Returns { error } or { value: { sourceName, topic, pages: [{ pageNumber, text, method }] } }.
// Pages with no text are refused, not saved as empty rows; duplicates of one page number inside a request keep the last.
function validateSave(body) {
  const b = body && typeof body === 'object' ? body : {};
  const sourceName = cleanName(b.sourceName, 120);
  if (!sourceName) return { error: 'Give this source a name (for example the textbook or handout title)' };
  const topic = cleanName(b.topic, 100);
  if (!Array.isArray(b.pages) || !b.pages.length) return { error: 'There are no approved pages to save' };
  if (b.pages.length > MAX_PAGES_PER_REQUEST) return { error: `Send at most ${MAX_PAGES_PER_REQUEST} pages at a time` };
  const byNumber = new Map();
  for (const p of b.pages) {
    const n = Number(p && p.pageNumber);
    if (!Number.isInteger(n) || n < 1 || n > MAX_PAGE_NUMBER) return { error: 'A page has an invalid page number' };
    const text = cleanText(p.text);
    if (!text) return { error: `Page ${n} has no text. Leave it out, or type the text in before approving it` };
    if (text.length > MAX_PAGE_CHARS) return { error: `Page ${n} is too long (over ${MAX_PAGE_CHARS.toLocaleString('en-US')} characters)` };
    const method = METHODS.includes(p.method) ? p.method : 'digital';
    const model = method === 'ocr' ? cleanName(p.model, 180) : '';
    byNumber.set(n, { pageNumber: n, text, method, model });
  }
  return { value: { sourceName, topic, pages: [...byNumber.values()].sort((a, b) => a.pageNumber - b.pageNumber) } };
}

// A short fingerprint of normalised text, used to spot a page that was already saved unchanged.
function textHash(text) {
  let h = 5381; const s = cleanText(text).toLowerCase().replace(/\s+/g, ' ');
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36) + ':' + s.length;
}

function looksScanned(text) { return cleanText(text).replace(/\s+/g, '').length < MIN_TEXT_CHARS; }

module.exports = { MAX_PAGES_PER_REQUEST, MAX_PAGE_CHARS, MIN_TEXT_CHARS, METHODS, cleanText, cleanName, sourceNameFromFile, validateSave, textHash, looksScanned };
