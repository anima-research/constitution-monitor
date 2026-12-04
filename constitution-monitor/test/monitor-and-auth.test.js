import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFlightRows, renderConstitutionDoc } from '../src/flight-parser.js';
import { verifyAdminAuth, requireAdminAuth } from '../src/auth.js';

test('parseFlightRows parses valid T-rows (including embedded newlines and UTF-8) and JSON rows', () => {
  const blobText = 'Line one\nLine two — café';
  const hexLen = Buffer.byteLength(blobText, 'utf8').toString(16);
  const flight = `1a:T${hexLen},${blobText}\n2b:{"hello":"world"}\n`;

  const rows = parseFlightRows(flight);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { id: '1a', type: 'T', text: blobText });
  assert.deepEqual(rows[1], { id: '2b', type: '{', payload: '{"hello":"world"}' });
});

test('parseFlightRows safely guards against malformed or truncated T-rows without hanging', () => {
  const malformedCases = [
    '1:Tno-comma-at-all\n2:{"ok":true}\n',
    '1:T,missing-len\n2:{"ok":true}\n',
    '1:Tzzzz,bad-hex\n2:{"ok":true}\n',
    '1:T-5,neg-len\n2:{"ok":true}\n',
    '1:Tff,truncated-short\n2:{"ok":true}\n',
    '1:',
  ];

  for (const input of malformedCases) {
    const rows = parseFlightRows(input);
    assert.ok(Array.isArray(rows));
    if (input.includes('2:{"ok":true}')) {
      assert.equal(rows.length, 1);
      assert.equal(rows[0].id, '2');
      assert.equal(rows[0].payload, '{"ok":true}');
    }
  }
});

test('renderConstitutionDoc preserves Portable Text paragraph boundaries as \\n\\n and collapses intra-block whitespace', () => {
  const tBlobs = new Map([['1f', 'resolved   blob\twith  tabs']]);
  const doc = {
    _type: 'featureClaudeConstitution',
    seo: { title: 'SHOULD BE SKIPPED' },
    hero: { title: 'Claude   Constitution' },
    chapters: [
      {
        title: 'Chapter 1',
        body: [
          {
            _type: 'block',
            children: [
              { _type: 'span', text: 'First   paragraph\nwith  extra   spaces.' },
              { _type: 'span', text: '$1f' },
            ],
          },
          {
            _type: 'block',
            children: [
              { _type: 'span', text: 'Second paragraph stays separated.' },
            ],
          },
        ],
      },
    ],
  };

  const rendered = renderConstitutionDoc(doc, tBlobs);
  assert.equal(
    rendered,
    [
      'Claude Constitution',
      'Chapter 1',
      'First paragraph with extra spaces. resolved blob with tabs',
      'Second paragraph stays separated.',
    ].join('\n\n')
  );
  assert.ok(!rendered.includes('SHOULD BE SKIPPED'));
});

test('verifyAdminAuth fails closed when MONITOR_API_KEY is unset', () => {
  const unsetResult = verifyAdminAuth({ headers: {} }, undefined);
  assert.equal(unsetResult.ok, false);
  assert.equal(unsetResult.status, 503);

  const emptyResult = verifyAdminAuth({ headers: { 'x-api-key': 'anything' } }, '   ');
  assert.equal(emptyResult.ok, false);
  assert.equal(emptyResult.status, 503);
});

test('verifyAdminAuth accepts Authorization Bearer and x-api-key headers and ignores query params', () => {
  const secret = 'correct-horse-battery-staple';

  // Rejects missing / wrong key
  assert.equal(verifyAdminAuth({ headers: {} }, secret).status, 401);
  assert.equal(verifyAdminAuth({ headers: { 'x-api-key': 'wrong' } }, secret).status, 401);
  assert.equal(verifyAdminAuth({ headers: {}, query: { key: secret } }, secret).status, 401);

  // Accepts Bearer token and x-api-key header
  assert.equal(
    verifyAdminAuth({ headers: { authorization: `Bearer ${secret}` } }, secret).ok,
    true
  );
  assert.equal(
    verifyAdminAuth({ headers: { 'x-api-key': secret } }, secret).ok,
    true
  );
});

test('requireAdminAuth middleware blocks when MONITOR_API_KEY is unset and allows valid header', () => {
  const prev = process.env.MONITOR_API_KEY;
  try {
    delete process.env.MONITOR_API_KEY;
    let statusCode = null;
    let body = null;
    let calledNext = false;
    const res = {
      status(code) {
        statusCode = code;
        return {
          json(payload) {
            body = payload;
          },
        };
      },
    };
    requireAdminAuth({ headers: {} }, res, () => { calledNext = true; });
    assert.equal(calledNext, false);
    assert.equal(statusCode, 503);
    assert.match(body.error, /MONITOR_API_KEY/);

    process.env.MONITOR_API_KEY = 'secret-123';
    statusCode = null;
    body = null;
    calledNext = false;
    requireAdminAuth({ headers: { authorization: 'Bearer secret-123' } }, res, () => {
      calledNext = true;
    });
    assert.equal(calledNext, true);
    assert.equal(statusCode, null);
  } finally {
    if (prev === undefined) delete process.env.MONITOR_API_KEY;
    else process.env.MONITOR_API_KEY = prev;
  }
});
