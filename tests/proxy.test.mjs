/**
 * Teste pentru funcția serverless api/finnhub.js, fără rețea reală:
 * un server HTTP local joacă rolul Finnhub (FINNHUB_API_BASE), iar handler-ul rulează
 * într-un server Node obișnuit, cu aceleași obiecte req/res pe care le primește pe Vercel.
 * Rulează cu: npm test  (sau: node tests/proxy.test.mjs)
 */
import http from 'node:http';
import { strict as assert } from 'node:assert';

const KEY = 'test-key-1234567890';

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

/* ── Finnhub simulat ───────────────────────────────────────────────────── */

const upstreamCalls = [];
let respond = (req, res) => {
  res.setHeader('content-type', 'application/json');
  res.end('{}');
};
const upstream = http.createServer((req, res) => {
  upstreamCalls.push(new URL(req.url, 'http://upstream'));
  respond(req, res);
});
const upstreamPort = await listen(upstream);

process.env.FINNHUB_API_BASE = `http://127.0.0.1:${upstreamPort}/api/v1`;
process.env.FINNHUB_TIMEOUT_MS = '300';
const { default: handler } = await import('../api/finnhub.js');

const app = http.createServer((req, res) => {
  Promise.resolve(handler(req, res)).catch((error) => {
    res.statusCode = 500;
    res.end(String(error && error.stack));
  });
});
const appPort = await listen(app);

async function call(path, init) {
  const response = await fetch(`http://127.0.0.1:${appPort}${path}`, init);
  return { status: response.status, headers: response.headers, text: await response.text() };
}

const results = [];
async function test(name, fn) {
  upstreamCalls.length = 0;
  process.env.FINNHUB_API_KEY = KEY;
  respond = (req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end('{}');
  };
  try {
    await fn();
    results.push(true);
    console.log(`PASS  ${name}`);
  } catch (error) {
    results.push(false);
    console.log(`FAIL  ${name}\n      ${String(error && error.message ? error.message : error).split('\n').join('\n      ')}`);
  }
}

/* ── Teste ─────────────────────────────────────────────────────────────── */

await test('fără FINNHUB_API_KEY: 503 cu antetul missing-key, fără nicio cerere la Finnhub', async () => {
  process.env.FINNHUB_API_KEY = '';
  const result = await call('/api/finnhub?endpoint=quote&symbol=NVDA');
  assert.equal(result.status, 503);
  assert.equal(result.headers.get('x-whaledesk-error'), 'missing-key');
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.equal(upstreamCalls.length, 0);
});

await test('cotație: cheia pleacă doar spre Finnhub; corpul vine înapoi și stă 10 s în CDN', async () => {
  const quote = { c: 178.42, d: 1.2, dp: 0.68, h: 180, l: 175, o: 176, pc: 177.22, t: 1796745600 };
  respond = (req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(quote));
  };
  const result = await call('/api/finnhub?endpoint=quote&symbol=NVDA');
  assert.equal(result.status, 200);
  assert.deepEqual(JSON.parse(result.text), quote);
  assert.match(result.headers.get('cache-control'), /s-maxage=10\b/);
  assert.equal(result.text.includes(KEY), false);
  assert.equal(upstreamCalls.length, 1);
  const sent = upstreamCalls[0];
  assert.equal(sent.pathname, '/api/v1/quote');
  assert.equal(sent.searchParams.get('symbol'), 'NVDA');
  assert.deepEqual(sent.searchParams.getAll('token'), [KEY]);
});

await test('tranzacții Form 4: trimite intervalul from/to și păstrează răspunsul 15 minute', async () => {
  respond = (req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ data: [], symbol: 'TSLA' }));
  };
  const result = await call('/api/finnhub?endpoint=insider-transactions&symbol=TSLA&from=2025-12-08&to=2026-12-08');
  assert.equal(result.status, 200);
  assert.match(result.headers.get('cache-control'), /s-maxage=900\b/);
  const sent = upstreamCalls[0];
  assert.equal(sent.pathname, '/api/v1/stock/insider-transactions');
  assert.equal(sent.searchParams.get('symbol'), 'TSLA');
  assert.equal(sent.searchParams.get('from'), '2025-12-08');
  assert.equal(sent.searchParams.get('to'), '2026-12-08');
});

await test('simbolul scris cu litere mici e acceptat și trimis cu majuscule', async () => {
  const result = await call('/api/finnhub?endpoint=quote&symbol=nvda');
  assert.equal(result.status, 200);
  assert.equal(upstreamCalls[0].searchParams.get('symbol'), 'NVDA');
});

await test('un token trimis de client e ignorat: Finnhub primește doar cheia de pe server', async () => {
  const result = await call('/api/finnhub?endpoint=quote&symbol=NVDA&token=altcineva');
  assert.equal(result.status, 200);
  assert.deepEqual(upstreamCalls[0].searchParams.getAll('token'), [KEY]);
});

await test('refuză endpoint-uri, simboluri și intervale din afara listei, fără să contacteze Finnhub', async () => {
  const cases = [
    ['/api/finnhub', 'unknown-endpoint'],
    ['/api/finnhub?endpoint=stock/candle&symbol=NVDA', 'unknown-endpoint'],
    ['/api/finnhub?endpoint=__proto__&symbol=NVDA', 'unknown-endpoint'],
    ['/api/finnhub?endpoint=quote&symbol=AAPL', 'unknown-symbol'],
    ['/api/finnhub?endpoint=quote', 'unknown-symbol'],
    ['/api/finnhub?endpoint=insider-transactions&symbol=NVDA', 'bad-date'],
    ['/api/finnhub?endpoint=insider-transactions&symbol=NVDA&from=2026-02-30&to=2026-12-08', 'bad-date'],
    ['/api/finnhub?endpoint=insider-transactions&symbol=NVDA&from=2026-12-09&to=2026-12-08', 'bad-range'],
    ['/api/finnhub?endpoint=insider-transactions&symbol=NVDA&from=2020-01-01&to=2026-12-08', 'bad-range'],
  ];
  for (const [path, error] of cases) {
    const result = await call(path);
    assert.equal(result.status, 400, path);
    assert.equal(JSON.parse(result.text).error, error, path);
    assert.equal(result.headers.get('cache-control'), 'no-store', path);
  }
  assert.equal(upstreamCalls.length, 0);
});

await test('doar GET și HEAD: POST primește 405', async () => {
  const result = await call('/api/finnhub?endpoint=quote&symbol=NVDA', { method: 'POST', body: '{}' });
  assert.equal(result.status, 405);
  assert.match(result.headers.get('allow'), /GET/);
  assert.equal(upstreamCalls.length, 0);
});

await test('429 de la Finnhub: rămâne 429, fără cache, cu Retry-After și fără cheie în răspuns', async () => {
  respond = (req, res) => {
    res.statusCode = 429;
    res.setHeader('retry-after', '42');
    res.end(JSON.stringify({ error: `API limit reached for ${KEY}` }));
  };
  const result = await call('/api/finnhub?endpoint=quote&symbol=NVDA');
  assert.equal(result.status, 429);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.equal(result.headers.get('retry-after'), '42');
  assert.equal(result.text.includes(KEY), false, 'corpul de eroare al Finnhub nu se trimite mai departe');
  assert.equal(JSON.parse(result.text).error, 'rate-limit');
});

await test('401 și 403 de la Finnhub își păstrează codul', async () => {
  for (const [status, error] of [
    [401, 'invalid-key'],
    [403, 'forbidden'],
  ]) {
    respond = (req, res) => {
      res.statusCode = status;
      res.end('{"error":"x"}');
    };
    const result = await call('/api/finnhub?endpoint=quote&symbol=NVDA');
    assert.equal(result.status, status);
    assert.equal(JSON.parse(result.text).error, error);
  }
});

await test('503 de la Finnhub devine 502: nu se confundă cu lipsa cheii pe server', async () => {
  respond = (req, res) => {
    res.statusCode = 503;
    res.end('busy');
  };
  const result = await call('/api/finnhub?endpoint=quote&symbol=NVDA');
  assert.equal(result.status, 502);
  assert.equal(result.headers.get('x-whaledesk-error'), null);
});

await test('200 cu JSON stricat → 502, fără cache', async () => {
  respond = (req, res) => {
    res.end('<html>maintenance</html>');
  };
  const result = await call('/api/finnhub?endpoint=quote&symbol=NVDA');
  assert.equal(result.status, 502);
  assert.equal(result.headers.get('cache-control'), 'no-store');
});

await test('Finnhub nu răspunde la timp → 504', async () => {
  respond = (req, res) => {
    setTimeout(() => res.end('{}'), 1500);
  };
  const started = Date.now();
  const result = await call('/api/finnhub?endpoint=quote&symbol=NVDA');
  assert.equal(result.status, 504);
  assert.ok(Date.now() - started < 1400, 'nu așteaptă răspunsul întârziat');
});

await test('Finnhub inaccesibil → 502, fără adresa (cu cheia) în răspuns', async () => {
  const saved = process.env.FINNHUB_API_BASE;
  process.env.FINNHUB_API_BASE = 'http://127.0.0.1:9/api/v1';
  try {
    const result = await call('/api/finnhub?endpoint=quote&symbol=NVDA');
    assert.equal(result.status, 502);
    assert.equal(result.text.includes(KEY), false);
  } finally {
    process.env.FINNHUB_API_BASE = saved;
  }
});

app.close();
upstream.closeAllConnections();
upstream.close();
const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} teste pentru /api/finnhub trecute`);
process.exit(failed ? 1 : 0);
