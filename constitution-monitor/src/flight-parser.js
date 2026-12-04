// Pure RSC flight payload parsing and Sanity Portable Text rendering helpers.

// Fields of the constitution document that are NOT part of the prose
// (audio-chapter nav, download buttons, SEO metadata, system fields).
export const NON_CONTENT_FIELDS = new Set([
  'audiobook', 'downloadCtas', 'meta', 'seo', 'slug', 'language',
  '_id', '_type', '_rev', '_createdAt', '_updatedAt',
]);

// Preferred reading order for the known content fields. Any other (non-excluded)
// fields are appended afterwards so new content sections are still captured.
export const CONTENT_FIELD_ORDER = ['hero', 'chapters', 'acknowledgements'];

// Portable Text structural/metadata keys to skip when walking.
export const PT_SKIP_KEYS = new Set([
  '_key', '_type', '_id', 'marks', 'markDefs', 'style', 'listItem', 'level',
  'href', 'url', 'className', 'id', 'language', 'alt', 'asset', '_ref',
]);

/**
 * Parse the flight buffer into rows. Text-blob rows (`<id>:T<hexlen>,<bytes>`)
 * are read by their declared byte length (their content may contain newlines);
 * all other rows run to the next newline. Byte-accurate via Buffer.
 */
export function parseFlightRows(flight) {
  const buf = Buffer.from(flight, 'utf8');
  const rows = [];
  let p = 0;
  while (p < buf.length) {
    const colon = buf.indexOf(0x3a, p); // ':'
    if (colon < 0) break;
    const id = buf.toString('utf8', p, colon);
    if (!/^[0-9a-f]{1,6}$/i.test(id)) { // not a row header; advance to next line
      const nl = buf.indexOf(0x0a, p);
      if (nl < 0) break;
      p = nl + 1;
      continue;
    }
    const q = colon + 1;
    if (q >= buf.length) break;
    const type = String.fromCharCode(buf[q]);
    if (type === 'T') {
      const comma = buf.indexOf(0x2c, q + 1); // ','
      const lenHex = comma > q ? buf.toString('utf8', q + 1, comma) : '';
      const len = /^[0-9a-f]+$/i.test(lenHex) ? parseInt(lenHex, 16) : NaN;
      if (comma > q && Number.isFinite(len) && len >= 0 && comma + 1 + len <= buf.length) {
        const text = buf.toString('utf8', comma + 1, comma + 1 + len);
        rows.push({ id, type: 'T', text });
        p = comma + 1 + len;
        if (buf[p] === 0x0a) p++;
      } else {
        // Malformed or truncated T-row: skip to the next line safely
        const nl = buf.indexOf(0x0a, q);
        if (nl < 0) break;
        p = nl + 1;
      }
    } else {
      let nl = buf.indexOf(0x0a, q);
      if (nl < 0) nl = buf.length;
      rows.push({ id, type, payload: buf.toString('utf8', q, nl) });
      p = nl + 1;
    }
  }
  return rows;
}

/** Recursively find the first object with the given `_type`. */
export function findByType(node, type) {
  if (node == null || typeof node !== 'object') return null;
  if (!Array.isArray(node) && node._type === type) return node;
  for (const v of (Array.isArray(node) ? node : Object.values(node))) {
    const found = findByType(v, type);
    if (found) return found;
  }
  return null;
}

/**
 * Walk the constitution document, resolving text-blob refs + Portable Text.
 * Preserves Portable Text block boundaries as `\n\n` while collapsing
 * whitespace within each block.
 */
export function renderConstitutionDoc(doc, tBlobs = new Map()) {
  const paragraphs = [];
  let current = [];

  const flush = () => {
    if (current.length === 0) return;
    const text = current.join(' ').replace(/\s+/g, ' ').trim();
    if (text) paragraphs.push(text);
    current = [];
  };

  const pushString = (v) => {
    const ref = /^\$([0-9a-f]+)$/i.exec(v);
    if (ref) { // RSC reference to a text blob
      if (tBlobs.has(ref[1])) current.push(tBlobs.get(ref[1]));
      return;
    }
    if (v.startsWith('$')) return; // other RSC sentinel/component reference
    current.push(v);
  };

  const walk = (v) => {
    if (v == null) return;
    if (typeof v === 'string') { pushString(v); return; }
    if (Array.isArray(v)) {
      // RSC element: ["$", type, key, props]
      if (v[0] === '$' && v.length >= 4 && v[3] && typeof v[3] === 'object') {
        walk(v[3].children);
        return;
      }
      for (const x of v) walk(x);
      return;
    }
    if (typeof v === 'object') {
      if (v._type === 'span' && typeof v.text === 'string') {
        pushString(v.text);
        return;
      }
      if (v._type === 'block' && Array.isArray(v.children)) {
        flush();
        for (const c of v.children) walk(c);
        flush();
        return;
      }
      for (const k of Object.keys(v)) {
        if (PT_SKIP_KEYS.has(k)) continue;
        walk(v[k]);
      }
    }
  };

  const keys = [
    ...CONTENT_FIELD_ORDER.filter((k) => k in doc),
    ...Object.keys(doc).filter((k) => !CONTENT_FIELD_ORDER.includes(k) && !NON_CONTENT_FIELDS.has(k)),
  ];
  for (const k of keys) {
    walk(doc[k]);
    flush();
  }

  return paragraphs.join('\n\n');
}
