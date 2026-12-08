/**
 * Teste unitare pentru stratul de date Finnhub și motorul de scor.
 * Încarcă src/WhaleDeskX.jsx prin Vite (aceeași transformare JSX și aceeași constantă de build
 * __WDX_TARGET__ = 'vercel' ca în vite.config.js) și verifică funcțiile pure exportate.
 * Rulează cu: npm test  (sau: node tests/unit.test.mjs)
 */
import { runnerImport } from 'vite';
import { strict as assert } from 'node:assert';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const { module: lib } = await runnerImport('/src/WhaleDeskX.jsx', {
  configFile: false,
  root,
  logLevel: 'error',
  define: { __WDX_TARGET__: JSON.stringify('vercel') },
});

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push(true);
    console.log(`PASS  ${name}`);
  } catch (error) {
    results.push(false);
    console.log(`FAIL  ${name}\n      ${String(error && error.message ? error.message : error).split('\n').join('\n      ')}`);
  }
}
const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} ≠ ${expected} (±${tolerance})`);

const DAY = 86400000;
const utc = (y, m, d, h = 0, min = 0) => Date.UTC(y, m - 1, d, h, min);

/* ── Date calendaristice ───────────────────────────────────────────────── */

await test('parseIsoDate citește YYYY-MM-DD ca miezul nopții UTC', () => {
  assert.equal(lib.parseIsoDate('2026-12-04'), utc(2026, 12, 4));
});

await test('parseIsoDate respinge date invalide', () => {
  for (const bad of ['', '2026-13-01', '2026-02-30', '04/12/2026', null, undefined, 20261204]) {
    assert.ok(Number.isNaN(lib.parseIsoDate(bad)), `ar trebui NaN pentru ${String(bad)}`);
  }
});

await test('nyDayIndex folosește data din New York, nu data UTC', () => {
  // 9 dec 03:00 UTC = 8 dec 22:00 la New York.
  assert.equal(lib.nyDayIndex(utc(2026, 12, 9, 3)), utc(2026, 12, 8) / DAY);
  // 9 dec 05:30 UTC = 9 dec 00:30 la New York.
  assert.equal(lib.nyDayIndex(utc(2026, 12, 9, 5, 30)), utc(2026, 12, 9) / DAY);
});

/* ── Cotații ───────────────────────────────────────────────────────────── */

await test('parseQuote păstrează câmpurile și convertește t în milisecunde', () => {
  const q = lib.parseQuote({ c: 178.42, d: 1.12, dp: 0.6317, h: 179.9, l: 175.1, o: 176.0, pc: 177.3, t: 1796745600 });
  assert.equal(q.c, 178.42);
  assert.equal(q.pc, 177.3);
  assert.equal(q.dp, 0.6317);
  assert.equal(q.t, 1796745600 * 1000);
});

await test('parseQuote întoarce null pentru simbol fără date (c = 0) sau corp invalid', () => {
  assert.equal(lib.parseQuote({ c: 0, d: null, dp: null, h: 0, l: 0, o: 0, pc: 0, t: 0 }), null);
  assert.equal(lib.parseQuote({ error: 'Invalid API key' }), null);
  assert.equal(lib.parseQuote(null), null);
  assert.equal(lib.parseQuote('178'), null);
});

await test('parseQuote nu transformă null în 0 pentru variație', () => {
  const q = lib.parseQuote({ c: 10, d: null, dp: null, h: 0, l: 0, o: 0, pc: 0, t: 0 });
  assert.ok(Number.isNaN(q.d) && Number.isNaN(q.dp), 'd și dp trebuie să fie NaN');
  assert.ok(Number.isNaN(q.t), 't = 0 înseamnă „necunoscut”');
});

/* ── Clientul Finnhub (fetch injectat) ─────────────────────────────────── */

function fakeResponse(status, body, headers = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name) => (Object.prototype.hasOwnProperty.call(headers, name.toLowerCase()) ? headers[name.toLowerCase()] : null) },
    json: async () => {
      if (body instanceof Error) throw body;
      return body;
    },
  };
}

await test('finnhubGet pune cheia în parametrul token și nu trimite antete (fără preflight CORS)', async () => {
  let seenUrl = '';
  let seenInit = null;
  const result = await lib.finnhubGet('/quote', { symbol: 'NVDA' }, 'abc123', {
    fetchImpl: async (url, init) => {
      seenUrl = url;
      seenInit = init;
      return fakeResponse(200, { c: 1 });
    },
  });
  assert.equal(result.ok, true);
  const url = new URL(seenUrl);
  assert.equal(url.origin + url.pathname, 'https://finnhub.io/api/v1/quote');
  assert.equal(url.searchParams.get('symbol'), 'NVDA');
  assert.equal(url.searchParams.get('token'), 'abc123');
  assert.equal(seenInit.headers, undefined, 'antetele personalizate declanșează preflight, pe care Finnhub nu-l permite');
  assert.equal(seenInit.method === undefined || seenInit.method === 'GET', true);
});

await test('finnhubGet clasifică 429 / 401 / 403 / 500', async () => {
  const kinds = {};
  for (const status of [429, 401, 403, 500]) {
    const result = await lib.finnhubGet('/quote', { symbol: 'NVDA' }, 'k', {
      fetchImpl: async () => fakeResponse(status, { error: 'x' }),
    });
    assert.equal(result.ok, false);
    kinds[status] = result.kind;
  }
  assert.deepEqual(kinds, { 429: 'rate', 401: 'auth', 403: 'forbidden', 500: 'http' });
});

await test('finnhubGet: JSON invalid → bad-data; excepție de rețea → network', async () => {
  const bad = await lib.finnhubGet('/quote', { symbol: 'NVDA' }, 'k', {
    fetchImpl: async () => fakeResponse(200, new SyntaxError('Unexpected token')),
  });
  assert.equal(bad.kind, 'bad-data');
  const offline = await lib.finnhubGet('/quote', { symbol: 'NVDA' }, 'k', {
    fetchImpl: async () => {
      throw new TypeError('Failed to fetch');
    },
  });
  assert.equal(offline.kind, 'network');
});

await test('finnhubGet: timeout → timeout; anulare din exterior → aborted', async () => {
  const hanging = (url, init) =>
    new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    });
  const slow = await lib.finnhubGet('/quote', { symbol: 'NVDA' }, 'k', { fetchImpl: hanging, timeoutMs: 20 });
  assert.equal(slow.kind, 'timeout');
  const controller = new AbortController();
  const pending = lib.finnhubGet('/quote', { symbol: 'NVDA' }, 'k', { fetchImpl: hanging, signal: controller.signal, timeoutMs: 5000 });
  controller.abort();
  assert.equal((await pending).kind, 'aborted');
});

/* ── Limitatorul de cereri ─────────────────────────────────────────────── */

await test('createRateGate permite `limit` cereri pe fereastră și eliberează locul după ea', () => {
  const gate = lib.createRateGate(3, 60000);
  for (let i = 0; i < 3; i += 1) {
    assert.equal(gate.canSend(1000 + i), true, `cererea ${i + 1}`);
    gate.record(1000 + i);
  }
  assert.equal(gate.canSend(2000), false, 'a patra cerere în același minut trebuie blocată');
  assert.equal(gate.nextFreeAt(2000), 61000);
  assert.equal(gate.canSend(61000), true, 'după 60 s locul celei mai vechi cereri se eliberează');
  assert.equal(gate.used(61000), 2);
});

/* ── Tranzacțiile insiderilor ──────────────────────────────────────────── */

const row = (over) => ({
  name: 'Doe Jane',
  share: 1000,
  change: 100,
  filingDate: '2026-12-04',
  transactionDate: '2026-12-02',
  transactionCode: 'P',
  transactionPrice: 100,
  ...over,
});

await test('normalizeInsiderRows aruncă rândurile fără nume sau dată și normalizează codul', () => {
  const rows = lib.normalizeInsiderRows([
    row({ transactionCode: 'p' }),
    row({ name: '' }),
    row({ filingDate: 'n/a' }),
    row({ transactionDate: '' }),
    'garbage',
    null,
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].code, 'P');
  assert.equal(rows[1].tradedAt, utc(2026, 12, 4), 'fără dată de tranzacție folosim data depunerii');
});

await test('aggregateTransactions grupează un Form 4 cu mai multe rânduri într-o tranzacție cu VWAP', () => {
  const rows = lib.normalizeInsiderRows([
    row({ transactionCode: 'S', change: -100, transactionPrice: 100, share: 900, filingDate: '2026-12-03' }),
    row({ transactionCode: 'S', change: -300, transactionPrice: 104, share: 600, filingDate: '2026-12-04' }),
  ]);
  const { trades } = lib.aggregateTransactions(rows);
  assert.equal(trades.length, 1);
  const sale = trades[0];
  assert.equal(sale.side, 'sell');
  assert.equal(sale.shares, 400);
  near(sale.value, 100 * 100 + 300 * 104, 1e-9, 'valoare');
  near(sale.vwap, 103, 1e-9, 'VWAP');
  assert.equal(sale.filedAt, utc(2026, 12, 4), 'data depunerii = cea mai recentă');
  assert.equal(sale.rows, 2);
});

await test('aggregateTransactions ignoră granturi, opțiuni, rețineri fiscale, prețuri 0 și derivate', () => {
  const rows = lib.normalizeInsiderRows([
    row({ transactionCode: 'A', transactionPrice: 0 }),
    row({ transactionCode: 'M', transactionPrice: 12.5 }),
    row({ transactionCode: 'F', change: -50 }),
    row({ transactionCode: 'G', change: -10, transactionPrice: 0 }),
    row({ transactionCode: 'P', transactionPrice: 0 }),
    row({ transactionCode: 'P', change: 0 }),
    row({ transactionCode: 'P', isDerivative: true }),
    row({ transactionCode: 'P' }),
  ]);
  const { trades, ignored } = lib.aggregateTransactions(rows);
  assert.equal(trades.length, 1);
  assert.equal(ignored, 7);
});

await test('aggregateTransactions elimină rândurile duplicate exacte (ex. Form 4/A)', () => {
  const rows = lib.normalizeInsiderRows([row({}), row({}), row({ change: 50 })]);
  const { trades, duplicates } = lib.aggregateTransactions(rows);
  assert.equal(duplicates, 1);
  assert.equal(trades[0].shares, 150);
});

await test('buildInsiderSignals: doar cumpărările (cod P) devin semnale, cu VWAP ca preț de referință', () => {
  const rows = lib.normalizeInsiderRows([
    row({ name: 'Buyer One', transactionCode: 'P', change: 200, transactionPrice: 50 }),
    row({ name: 'Seller Two', transactionCode: 'S', change: -500, transactionPrice: 60 }),
  ]);
  const { trades } = lib.aggregateTransactions(rows);
  const signals = lib.buildInsiderSignals('NVDA.US', trades, 55);
  assert.equal(signals.length, 1);
  const signal = signals[0];
  assert.equal(signal.symbol, 'NVDA.US');
  assert.equal(signal.actor.kind, 'insider');
  assert.equal(signal.whalePrice, 50);
  assert.equal(signal.valueUsd, 10000);
  assert.equal(signal.real, true);
  assert.equal(signal.datePrecision, 'day');
  assert.equal(signal.filedAt, utc(2026, 12, 4));
});

await test('buildInsiderSignals: win rate leave-one-out cu prior Beta(2,2)', () => {
  const rows = lib.normalizeInsiderRows([
    // Semnalul evaluat.
    row({ name: 'Smart Sam', transactionCode: 'P', transactionPrice: 100, transactionDate: '2026-12-02' }),
    // Istoricul aceleiași persoane, comparat cu prețul de azi (110):
    row({ name: 'Smart Sam', transactionCode: 'P', transactionPrice: 90, transactionDate: '2026-06-01', filingDate: '2026-06-03' }), // corect
    row({ name: 'Smart Sam', transactionCode: 'P', transactionPrice: 105, transactionDate: '2026-07-01', filingDate: '2026-07-02' }), // corect
    row({ name: 'Smart Sam', transactionCode: 'S', change: -100, transactionPrice: 120, transactionDate: '2026-08-01', filingDate: '2026-08-03' }), // corect
    row({ name: 'Smart Sam', transactionCode: 'S', change: -100, transactionPrice: 95, transactionDate: '2026-09-01', filingDate: '2026-09-02' }), // greșit
    // Alt insider nu influențează win rate-ul lui Sam.
    row({ name: 'Other Olga', transactionCode: 'S', change: -100, transactionPrice: 200, transactionDate: '2026-12-01' }),
  ]);
  const { trades } = lib.aggregateTransactions(rows);
  const signals = lib.buildInsiderSignals('MSFT.US', trades, 110);
  const latest = signals.find((s) => s.tradedAt === utc(2026, 12, 2));
  assert.ok(latest, 'semnalul din 2 decembrie');
  assert.equal(latest.actor.wins, 3);
  assert.equal(latest.actor.trades, 4);
  near(latest.actor.winRate, 5 / 8, 1e-12, 'win rate (3+2)/(4+4)');
});

await test('buildInsiderSignals: insider fără istoric pornește de la 50%', () => {
  const { trades } = lib.aggregateTransactions(lib.normalizeInsiderRows([row({ name: 'New Nick' })]));
  const [signal] = lib.buildInsiderSignals('LMT.US', trades, 120);
  assert.equal(signal.actor.trades, 0);
  assert.equal(signal.actor.winRate, 0.5);
});

await test('buildInsiderSignals: id-uri stabile între apeluri și distincte între tranzacții', () => {
  const rows = lib.normalizeInsiderRows([
    row({ name: 'A One', transactionDate: '2026-12-01' }),
    row({ name: 'A One', transactionDate: '2026-12-02' }),
    row({ name: 'B Two', transactionDate: '2026-12-02' }),
  ]);
  const first = lib.buildInsiderSignals('TSLA.US', lib.aggregateTransactions(rows).trades, 100).map((s) => s.id);
  const second = lib.buildInsiderSignals('TSLA.US', lib.aggregateTransactions(rows).trades, 140).map((s) => s.id);
  assert.equal(new Set(first).size, 3);
  assert.deepEqual([...first].sort(), [...second].sort());
  for (const id of first) assert.match(id, /^[a-z0-9-]+$/);
});

await test('buildInsiderSignals: fără preț valid nu evaluăm nimic', () => {
  const { trades } = lib.aggregateTransactions(lib.normalizeInsiderRows([row({})]));
  assert.deepEqual(lib.buildInsiderSignals('NVDA.US', trades, NaN), []);
  assert.deepEqual(lib.buildInsiderSignals('NVDA.US', trades, 0), []);
});

await test('summarizeFlow numără doar tranzacțiile depuse în fereastră', () => {
  const now = utc(2026, 12, 8, 17);
  const rows = lib.normalizeInsiderRows([
    row({ name: 'Buy In', transactionCode: 'P', change: 10, transactionPrice: 100, filingDate: '2026-12-01' }),
    row({ name: 'Sell In', transactionCode: 'S', change: -20, transactionPrice: 100, filingDate: '2026-11-20' }),
    row({ name: 'Sell In2', transactionCode: 'S', change: -5, transactionPrice: 100, filingDate: '2026-11-21' }),
    row({ name: 'Sell Old', transactionCode: 'S', change: -1000, transactionPrice: 100, filingDate: '2026-08-01' }),
  ]);
  const flow = lib.summarizeFlow(lib.aggregateTransactions(rows).trades, now, 90);
  assert.equal(flow.buys.value, 1000);
  assert.equal(flow.sells.value, 2500);
  assert.equal(flow.net, -1500);
  assert.equal(flow.buys.people, 1);
  assert.equal(flow.sells.people, 2);
  assert.equal(flow.lastFiledAt, utc(2026, 12, 1));
});

/* ── Scorul pe date reale (precizie de o zi) ───────────────────────────── */

const realSignal = (over) => ({
  id: 'x',
  symbol: 'NVDA.US',
  actor: { id: 'a', name: 'A', kind: 'insider', winRate: 0.625, trades: 4 },
  whalePrice: 100,
  filedAt: utc(2026, 12, 6),
  tradedAt: utc(2026, 12, 4),
  datePrecision: 'day',
  coBuyers: [],
  ...over,
});

await test('evaluateSignal pe date reale: calculul complet al scorului', () => {
  const now = utc(2026, 12, 8, 17); // 8 dec, 12:00 la New York; depus pe 6 dec → 2 zile
  const ev = lib.evaluateSignal(realSignal({}), 105, now);
  assert.equal(ev.ageDays, 2);
  near(ev.parts.win, 24.75, 1e-9, 'win');
  near(ev.parts.fresh, 24.61, 0.005, 'prospețime');
  near(ev.parts.price, 16.6667, 0.0001, 'preț');
  assert.equal(ev.score, 66);
  assert.equal(ev.late, false);
});

await test('evaluateSignal: 14 zile calendaristice trece, 15 zile e DO NOT CHASE', () => {
  const now = utc(2026, 12, 8, 17);
  assert.equal(lib.evaluateSignal(realSignal({ filedAt: utc(2026, 11, 24) }), 100, now).lateByAge, false);
  assert.equal(lib.evaluateSignal(realSignal({ filedAt: utc(2026, 11, 23) }), 100, now).lateByAge, true);
});

await test('evaluateSignal: seara la New York vârsta nu sare la ziua următoare', () => {
  const evening = utc(2026, 12, 9, 3); // 8 dec, 22:00 la New York
  assert.equal(lib.evaluateSignal(realSignal({ filedAt: utc(2026, 12, 8) }), 100, evening).ageDays, 0);
});

await test('evaluateSignal: peste +15% față de insider e DO NOT CHASE', () => {
  const now = utc(2026, 12, 8, 17);
  const ev = lib.evaluateSignal(realSignal({ filedAt: utc(2026, 12, 8) }), 115.5, now);
  assert.equal(ev.lateByMove, true);
  assert.equal(ev.parts.price, 0);
});

/* ── Confluența: doar ultimele 30 de zile ──────────────────────────────── */

await test('buildClusters numără doar cumpărătorii din ultimele 30 de zile', () => {
  const now = utc(2026, 12, 8, 17);
  const signals = [
    realSignal({ id: 's1', actor: { id: 'p1', name: 'P1', kind: 'insider', winRate: 0.5 }, filedAt: utc(2026, 12, 5) }),
    realSignal({ id: 's2', actor: { id: 'p2', name: 'P2', kind: 'insider', winRate: 0.5 }, filedAt: utc(2026, 11, 28) }),
    realSignal({ id: 's3', actor: { id: 'p3', name: 'P3', kind: 'insider', winRate: 0.5 }, filedAt: utc(2026, 10, 20) }),
  ];
  const evaluations = {};
  for (const signal of signals) evaluations[signal.id] = lib.evaluateSignal(signal, 100, now);
  const clusters = lib.buildClusters(signals, evaluations, now);
  const nvda = clusters.find((cluster) => cluster.symbol === 'NVDA.US');
  assert.equal(nvda.count, 2);
  assert.deepEqual(nvda.actors.map((entry) => entry.actor.id).sort(), ['p1', 'p2']);
});

/* ── Cache-ul local ────────────────────────────────────────────────────── */

await test('sanitizeCache acceptă doar intrări valide pentru simbolurile urmărite', () => {
  assert.deepEqual(lib.sanitizeCache(null), { quotes: {}, insiders: {} });
  assert.deepEqual(lib.sanitizeCache('garbage'), { quotes: {}, insiders: {} });
  const clean = lib.sanitizeCache({
    quotes: {
      NVDA: { q: { c: 178.4, d: 1, dp: 0.5, h: 180, l: 170, o: 175, pc: 177, t: 1796745600000 }, at: 1796760000000 },
      AMZN: { q: { c: 0 }, at: 1796760000000 },
      AAPL: { q: { c: 200 }, at: 1796760000000 },
      MSFT: { q: { c: 490 }, at: 'yesterday' },
    },
    insiders: {
      NVDA: { rows: [row({})], at: 1796760000000 },
      PLTR: { rows: 'nope', at: 1796760000000 },
    },
  });
  assert.deepEqual(Object.keys(clean.quotes), ['NVDA']);
  assert.deepEqual(Object.keys(clean.insiders), ['NVDA']);
  assert.equal(clean.quotes.NVDA.q.c, 178.4);
});

/* ── Tichetul copiat ───────────────────────────────────────────────────── */

const baseTicket = {
  ticketId: 'WDX-20261208-0001',
  symbol: 'NVDA.US',
  company: 'NVIDIA Corp.',
  orderType: 'limit',
  expiry: 'gtc',
  entry: 170,
  qty: 0.5,
  whole: 0,
  valueUsd: 85,
  valueAcc: 85,
  currency: 'USD',
  sl: 156.4,
  tp: 207.4,
  riskAcc: 6.8,
  rewardAcc: 18.7,
  actorName: 'Doe Jane',
  source: 'SEC Form 4 · cod P',
  score: 70,
  late: false,
  openedAt: new Date(utc(2026, 12, 8, 17)),
  dataLine: 'Date: Finnhub',
};

await test('ticketText marchează alertele simulate, iar semnalele reale nu', () => {
  assert.match(lib.ticketText({ ...baseTicket, simulated: true }), /SIMULARE/);
  assert.doesNotMatch(lib.ticketText({ ...baseTicket, simulated: false }), /SIMULARE/);
});

await test('ticketText include sursa datelor', () => {
  assert.match(lib.ticketText({ ...baseTicket, dataLine: 'Date: Finnhub, cotație 12:00:00' }), /Date: Finnhub, cotație 12:00:00/);
});

/* ── Setările și starea datelor afișată ────────────────────────────────── */

await test('sanitizeSettings păstrează sursa, cheia și cursul valide și repară restul', () => {
  assert.deepEqual(lib.sanitizeSettings({ source: 'demo', apiKey: '  abc  ', fxRate: '1,17' }), { source: 'demo', apiKey: 'abc', fxRate: '1,17' });
  const fallback = lib.sanitizeSettings({ source: 'altceva', apiKey: 42, fxRate: '' });
  assert.equal(fallback.source, 'live');
  assert.equal(fallback.apiKey, '', 'pe Vercel nu există cheie implicită: se folosește cheia de pe server');
  assert.equal(fallback.fxRate, '1.1642');
  assert.equal(lib.sanitizeSettings({ apiKey: '' }).apiKey, '', 'o cheie ștearsă intenționat rămâne goală');
});

const NOW_MS = utc(2026, 12, 8, 17);
const netState = (patch = {}) => ({
  authFailed: false,
  blocked: false,
  pausedUntil: 0,
  forbidden: {},
  offline: false,
  lastOkAt: NOW_MS - 5000,
  lastError: null,
  empty: {},
  ...patch,
});
const fullCache = (at) => {
  const quotes = {};
  for (const base of ['NVDA', 'AMZN', 'PLTR', 'MSFT', 'LMT', 'TSLA']) quotes[base] = { q: { c: 100 }, at, prev: NaN };
  return { quotes, insiders: {} };
};
const describe = (patch) =>
  lib.describeData({
    liveMode: true,
    settings: { source: 'live', apiKey: 'k', fxRate: '1.16' },
    net: netState(),
    cache: fullCache(NOW_MS - 10000),
    now: NOW_MS,
    running: true,
    ...patch,
  });

await test('describeData: date proaspete primite în această sesiune → live', () => {
  assert.equal(describe({}).kind, 'live');
});

await test('describeData: cache încărcat, dar nimic primit încă în sesiune → date salvate, nu live', () => {
  const data = describe({ net: netState({ lastOkAt: 0 }) });
  assert.equal(data.kind, 'stale');
  assert.match(data.label, /salvate/);
});

await test('describeData: 429 → limită, cu datele salvate și secundele rămase', () => {
  const data = describe({ net: netState({ pausedUntil: NOW_MS + 42000 }) });
  assert.equal(data.kind, 'limited');
  assert.equal(data.tone, 'neutral');
  assert.match(data.label, /salvate/);
  assert.equal(data.resumeIn, 42);
});

await test('describeData: ordinea priorităților (demo, fără cheie, CSP, 401)', () => {
  assert.equal(describe({ liveMode: false }).kind, 'demo');
  assert.equal(describe({ settings: { source: 'live', apiKey: '', fxRate: '1' } }).kind, 'no-key');
  assert.equal(describe({ net: netState({ blocked: true, authFailed: true }) }).kind, 'blocked');
  assert.equal(describe({ net: netState({ authFailed: true }) }).kind, 'auth');
  assert.equal(describe({ running: false }).kind, 'paused');
  assert.equal(describe({ net: netState({ offline: true }) }).kind, 'offline');
  assert.equal(describe({ cache: { quotes: {}, insiders: {} } }).kind, 'loading');
});

/* ── Analiza completă a unui simbol ────────────────────────────────────── */

await test('analyzeInsiders leagă fiecare semnal de tranzacția lui și numără rândurile brute', () => {
  const raw = [
    row({ name: 'DOE JANE', transactionCode: 'P', transactionDate: '2026-12-01', filingDate: '2026-12-03', change: 100, transactionPrice: 50 }),
    row({ name: 'DOE JANE', transactionCode: 'A', transactionDate: '2026-11-01', filingDate: '2026-11-03', change: 500, transactionPrice: 0 }),
  ];
  const result = lib.analyzeInsiders('NVDA.US', [...raw, 'garbage'], 55, NOW_MS);
  assert.equal(result.rawCount, 3, 'rândurile primite de la Finnhub, înainte de validare');
  assert.equal(result.rows, 2);
  assert.equal(result.ignored, 1);
  assert.equal(result.signals.length, 1);
  assert.equal(result.signals[0].tradeKey, result.trades[0].key);
  assert.equal(result.flow.buys.value, 5000);
});

await test('analyzeInsiders: doar cumpărările depuse în ultimele 90 de zile devin semnale; cele vechi rămân în win rate', () => {
  const raw = [
    row({ name: 'ROE RICHARD', transactionCode: 'P', transactionDate: '2026-12-04', filingDate: '2026-12-07', change: 100, transactionPrice: 50 }),
    row({ name: 'ROE RICHARD', transactionCode: 'P', transactionDate: '2026-09-07', filingDate: '2026-09-09', change: 100, transactionPrice: 40 }),
    row({ name: 'ROE RICHARD', transactionCode: 'P', transactionDate: '2026-03-02', filingDate: '2026-03-04', change: 100, transactionPrice: 30 }),
  ];
  const result = lib.analyzeInsiders('NVDA.US', raw, 55, NOW_MS);
  // 07.12 (1 zi) și 09.09 (90 de zile) intră; 04.03 (279 de zile) nu.
  assert.deepEqual(
    result.signals.map((signal) => new Date(signal.filedAt).toISOString().slice(0, 10)),
    ['2026-12-07', '2026-09-09'],
  );
  assert.equal(result.recentBuys, 2, 'cumpărările din fereastră, numărate și fără cotație');
  assert.equal(lib.analyzeInsiders('NVDA.US', raw, NaN, NOW_MS).recentBuys, 2);
  assert.equal(result.signals[0].actor.trades, 2, 'win rate-ul folosește și cumpărarea veche');
  assert.equal(result.signals[0].actor.wins, 2);
});

/* ── Proxy-ul Vercel și robustețea clientului ──────────────────────────── */

await test('finnhubGet prin proxy: cere /api/finnhub cu endpoint și parametri, fără token', async () => {
  const seen = [];
  const fetchImpl = async (url) => {
    seen.push(url);
    return fakeResponse(200, { data: [] });
  };
  const insider = await lib.finnhubGet(
    '/stock/insider-transactions',
    { symbol: 'NVDA', from: '2025-12-08', to: '2026-12-08' },
    '',
    { proxy: '/api/finnhub', fetchImpl },
  );
  assert.equal(insider.ok, true);
  await lib.finnhubGet('/quote', { symbol: 'TSLA' }, '', { proxy: '/api/finnhub', fetchImpl });
  const a = new URL(seen[0], 'https://app.example');
  assert.equal(a.pathname, '/api/finnhub');
  assert.equal(a.searchParams.get('endpoint'), 'insider-transactions');
  assert.equal(a.searchParams.get('symbol'), 'NVDA');
  assert.equal(a.searchParams.get('from'), '2025-12-08');
  assert.equal(a.searchParams.get('to'), '2026-12-08');
  assert.equal(a.searchParams.has('token'), false, 'cheia rămâne pe server');
  const b = new URL(seen[1], 'https://app.example');
  assert.equal(b.searchParams.get('endpoint'), 'quote');
  assert.equal(b.searchParams.get('symbol'), 'TSLA');
});

await test('finnhubGet prin proxy: serverul fără FINNHUB_API_KEY → server-key, nu o eroare generică', async () => {
  const result = await lib.finnhubGet('/quote', { symbol: 'NVDA' }, '', {
    proxy: '/api/finnhub',
    fetchImpl: async () => fakeResponse(503, { error: 'missing-key' }, { 'x-whaledesk-error': 'missing-key' }),
  });
  assert.equal(result.ok, false);
  assert.equal(result.kind, 'server-key');
  const other = await lib.finnhubGet('/quote', { symbol: 'NVDA' }, '', {
    proxy: '/api/finnhub',
    fetchImpl: async () => fakeResponse(503, { error: 'x' }),
  });
  assert.equal(other.kind, 'http', 'un 503 obișnuit rămâne eroare HTTP');
});

await test('finnhubGet: corp blocat după antete → timeout (nu bad-data); anulare în timpul corpului → aborted', async () => {
  const stalledBody = (url, init) =>
    Promise.resolve({
      status: 200,
      ok: true,
      headers: { get: () => null },
      json: () =>
        new Promise((resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }),
    });
  const slow = await lib.finnhubGet('/stock/insider-transactions', { symbol: 'NVDA' }, 'k', { fetchImpl: stalledBody, timeoutMs: 20 });
  assert.equal(slow.kind, 'timeout');
  const controller = new AbortController();
  const pending = lib.finnhubGet('/quote', { symbol: 'NVDA' }, 'k', { fetchImpl: stalledBody, signal: controller.signal, timeoutMs: 5000 });
  setTimeout(() => controller.abort(), 10);
  assert.equal((await pending).kind, 'aborted');
});

await test('dataRoute: fără cheie personală cererile trec prin /api/finnhub; cu cheie, direct la Finnhub', () => {
  assert.deepEqual(lib.dataRoute({ apiKey: '' }), { viaProxy: true, proxy: '/api/finnhub' });
  assert.deepEqual(lib.dataRoute({ apiKey: 'personal' }), { viaProxy: false, proxy: null });
});

await test('build Vercel: pornește pe Live, fără cheie implicită', () => {
  const settings = lib.sanitizeSettings({});
  assert.equal(settings.source, 'live');
  assert.equal(settings.apiKey, '');
});

await test('describeData prin proxy: fără cheie personală nu e „lipsește cheia”; refuzurile numesc serverul', () => {
  const noKey = { source: 'live', apiKey: '', fxRate: '1.16' };
  const live = describe({ settings: noKey, viaProxy: true });
  assert.equal(live.kind, 'live');
  assert.equal(live.viaProxy, true);
  const missing = describe({ settings: noKey, viaProxy: true, net: netState({ authFailed: true, authReason: 'server-key' }) });
  assert.equal(missing.kind, 'server-key');
  assert.equal(missing.tone, 'red');
  assert.match(missing.label, /server/i);
  const rejected = describe({ settings: noKey, viaProxy: true, net: netState({ authFailed: true }) });
  assert.equal(rejected.kind, 'auth');
  assert.match(rejected.label, /server/i);
  assert.equal(describe({ net: netState({ authFailed: true }) }).label.includes('server'), false);
});

/* ── Corecturi Form 4 din revizuire ────────────────────────────────────── */

await test('aggregateTransactions: la un Form 4/A identic păstrează data depunerii originale, indiferent de ordine', () => {
  const original = row({ filingDate: '2026-10-01', transactionDate: '2026-09-29', transactionPrice: 50, change: 1000, share: 11000 });
  const amendment = { ...original, filingDate: '2026-12-07' };
  for (const order of [
    [original, amendment],
    [amendment, original],
  ]) {
    const { trades, duplicates } = lib.aggregateTransactions(lib.normalizeInsiderRows(order));
    assert.equal(trades.length, 1);
    assert.equal(duplicates, 1);
    assert.equal(trades[0].filedAt, utc(2026, 10, 1));
    assert.equal(trades[0].shares, 1000);
  }
});

await test('buildInsiderSignals: loturile aceleiași depuneri nu se confirmă între ele în win rate', () => {
  const rows = lib.normalizeInsiderRows([
    row({ name: 'Lot Larry', transactionDate: '2026-12-02', transactionPrice: 100, filingDate: '2026-12-08' }),
    row({ name: 'Lot Larry', transactionDate: '2026-12-03', transactionPrice: 101, filingDate: '2026-12-08' }),
    row({ name: 'Lot Larry', transactionDate: '2026-12-04', transactionPrice: 102, filingDate: '2026-12-08' }),
    row({ name: 'Lot Larry', transactionDate: '2026-12-07', transactionPrice: 103, filingDate: '2026-12-08' }),
    row({ name: 'Lot Larry', transactionDate: '2026-05-01', transactionPrice: 90, filingDate: '2026-05-04' }),
  ]);
  const signals = lib.buildInsiderSignals('PLTR.US', lib.aggregateTransactions(rows).trades, 102.5);
  const sameFiling = signals.filter((signal) => signal.filedAt === utc(2026, 12, 8));
  assert.equal(sameFiling.length, 4);
  for (const signal of sameFiling) {
    assert.equal(signal.actor.trades, 1, 'doar cumpărarea din mai, dintr-o altă depunere');
    assert.equal(signal.actor.wins, 1);
  }
});

await test('aceeași persoană scrisă diferit (majuscule, spații duble) e un singur insider', () => {
  const rows = lib.normalizeInsiderRows([
    row({ name: 'KRESS COLETTE', change: 1200, transactionPrice: 176 }),
    row({ name: 'Kress Colette', change: 800, transactionPrice: 177 }),
    row({ name: 'KRESS  COLETTE', transactionDate: '2026-06-01', filingDate: '2026-06-03', transactionPrice: 120 }),
  ]);
  const { trades } = lib.aggregateTransactions(rows);
  assert.equal(trades.length, 2);
  const signals = lib.buildInsiderSignals('NVDA.US', trades, 180);
  const latest = signals.find((signal) => signal.tradedAt === utc(2026, 12, 2));
  assert.equal(latest.shares, 2000);
  near(latest.whalePrice, (1200 * 176 + 800 * 177) / 2000, 1e-9, 'VWAP');
  assert.equal(latest.actor.trades, 1);
  assert.equal(latest.actor.wins, 1);
  assert.equal(lib.summarizeFlow(trades, utc(2026, 12, 8, 17), 365).buys.people, 1);
});

await test('aggregateTransactions: deținerea după tranzacție doar când rândurile formează o singură linie de proprietate', () => {
  const single = lib.aggregateTransactions(
    lib.normalizeInsiderRows([row({ change: 100, share: 1100 }), row({ change: 200, share: 1300, transactionPrice: 101 })]),
  ).trades[0];
  assert.equal(single.holdings, 1300);
  const mixed = lib.aggregateTransactions(
    lib.normalizeInsiderRows([row({ change: 10000, share: 10000 }), row({ change: 500, share: 9000, transactionPrice: 101 })]),
  ).trades[0];
  assert.ok(Number.isNaN(mixed.holdings), 'direct + trust: totalul real nu reiese din aceste rânduri');
  const [signal] = lib.buildInsiderSignals('NVDA.US', [mixed], 120);
  assert.equal(signal.note.includes('Deține'), false);
});

await test('analyzeInsiders: la 100 de rânduri, ziua cea mai veche din pagină (posibil tăiată) nu intră în calcule', () => {
  const raw = [];
  for (let i = 0; i < 96; i += 1) {
    raw.push(row({ name: `Seller ${i}`, transactionCode: 'S', change: -100, transactionPrice: 180, filingDate: '2026-12-01', transactionDate: '2026-11-28' }));
  }
  for (let i = 0; i < 4; i += 1) {
    raw.push(row({ name: 'Partial Pat', change: 1000, transactionPrice: 170 + i, filingDate: '2026-11-26', transactionDate: '2026-11-24', share: 1000 * (i + 1) }));
  }
  const result = lib.analyzeInsiders('NVDA.US', raw, 180, NOW_MS);
  assert.equal(result.rawCount, 100);
  assert.equal(result.truncated, true);
  assert.equal(result.signals.length, 0, 'cumpărarea parțială din 26.11 nu devine semnal');
  assert.equal(result.coverage.first, utc(2026, 12, 1));
  const below = lib.analyzeInsiders('NVDA.US', raw.slice(90), 180, NOW_MS);
  assert.equal(below.truncated, false);
  assert.equal(below.signals.length, 1, 'sub limită aceeași cumpărare intră');
});

await test('sanitizeCache aruncă intrările cu ora din viitor (ceas corectat înapoi)', () => {
  const now = utc(2026, 12, 8, 17);
  const clean = lib.sanitizeCache(
    {
      quotes: { NVDA: { q: { c: 100 }, at: now + DAY }, AMZN: { q: { c: 200 }, at: now - 1000 } },
      insiders: { NVDA: { rows: [], at: now + DAY }, AMZN: { rows: [], at: now - 1000 } },
    },
    now,
  );
  assert.deepEqual(Object.keys(clean.quotes), ['AMZN']);
  assert.deepEqual(Object.keys(clean.insiders), ['AMZN']);
});

const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} teste unitare trecute`);
process.exit(failed ? 1 : 0);
