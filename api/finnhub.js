/**
 * Funcția serverless Vercel care ține cheia Finnhub pe server.
 *
 *   GET /api/finnhub?endpoint=quote&symbol=NVDA
 *   GET /api/finnhub?endpoint=insider-transactions&symbol=NVDA&from=2025-12-08&to=2026-12-08
 *
 * Browserul nu vede niciodată cheia: funcția o citește din variabila de mediu FINNHUB_API_KEY
 * (setată în Vercel → Settings → Environment Variables), o adaugă cererii către finnhub.io și
 * întoarce doar răspunsul. Ca să nu devină un proxy deschis pentru cheia ta, acceptă numai:
 *   cele două endpoint-uri folosite de aplicație (/quote și /stock/insider-transactions);
 *   cele șase simboluri urmărite (NVDA, AMZN, PLTR, MSFT, LMT, TSLA);
 *   date calendaristice YYYY-MM-DD valide, cu un interval de cel mult 400 de zile.
 *
 * Răspunsurile bune se păstrează scurt în CDN-ul Vercel (cotațiile 10 s, tranzacțiile Form 4 15 min),
 * deci mai mulți vizitatori consumă aceeași cerere din limita de 60 pe minut a planului gratuit.
 * Erorile nu se păstrează în cache și își păstrează codul (429 limită, 401 cheie respinsă, 403 plan),
 * pe care aplicația îl tratează la fel ca atunci când vorbește direct cu Finnhub.
 * Lipsa cheii pe server se semnalează cu 503 și antetul x-whaledesk-error: missing-key.
 *
 * Aceeași funcție servește și /api/finnhub în `npm run dev` și `npm run preview` (vezi vite.config.js).
 * Variabile de mediu:
 *   FINNHUB_API_KEY      obligatorie: cheia ta Finnhub;
 *   FINNHUB_API_BASE     opțională: altă adresă pentru API (de exemplu un server de test local);
 *   FINNHUB_TIMEOUT_MS   opțională: cât așteaptă funcția răspunsul Finnhub (implicit 10000 ms).
 */

const DEFAULT_API_BASE = 'https://finnhub.io/api/v1';
const DEFAULT_TIMEOUT_MS = 10000;
const MAX_RANGE_DAYS = 400;
const DAY_MS = 86400000;

/** Simbolurile urmărite de aplicație, fără sufixul .US folosit în XTB. */
export const ALLOWED_SYMBOLS = Object.freeze(['NVDA', 'AMZN', 'PLTR', 'MSFT', 'LMT', 'TSLA']);

/** Endpoint-urile permise: calea Finnhub, parametrii acceptați și cât stă un răspuns bun în CDN. */
export const ENDPOINTS = Object.freeze({
  quote: {
    path: '/quote',
    dates: false,
    cacheControl: 'public, max-age=0, s-maxage=10, stale-while-revalidate=20',
  },
  'insider-transactions': {
    path: '/stock/insider-transactions',
    dates: true,
    cacheControl: 'public, max-age=0, s-maxage=900, stale-while-revalidate=900',
  },
});

/** Antetul și valoarea cu care aplicația recunoaște lipsa cheii pe server. */
export const MISSING_KEY_HEADER = 'x-whaledesk-error';
export const MISSING_KEY_VALUE = 'missing-key';

/** O dată YYYY-MM-DD care există în calendar (de exemplu 2026-02-30 nu trece). */
function parseIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const [year, month, day] = value.split('-').map(Number);
  const ms = Date.UTC(year, month - 1, day);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) return NaN;
  if (year < 2000 || year > 2100) return NaN;
  return ms;
}

/** Răspuns JSON fără cache; folosit pentru toate erorile. */
function sendJson(req, res, status, payload, headers = {}) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.end(req.method === 'HEAD' ? undefined : JSON.stringify(payload));
}

/** Codul de eroare pe care îl dăm mai departe pentru un răspuns Finnhub nereușit. */
function upstreamError(status) {
  if (status === 429) return 'rate-limit';
  if (status === 401) return 'invalid-key';
  if (status === 403) return 'forbidden';
  return 'upstream-error';
}

/**
 * Validează cererea și construiește parametrii pentru Finnhub (fără cheie).
 * Întoarce { endpoint, params } sau { error, status }.
 */
export function parseProxyRequest(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl || '/', 'http://localhost');
  } catch (error) {
    return { status: 400, error: 'bad-url' };
  }
  const name = url.searchParams.get('endpoint') || '';
  const endpoint = Object.prototype.hasOwnProperty.call(ENDPOINTS, name) ? ENDPOINTS[name] : null;
  if (!endpoint) return { status: 400, error: 'unknown-endpoint' };
  const symbol = (url.searchParams.get('symbol') || '').trim().toUpperCase();
  if (ALLOWED_SYMBOLS.indexOf(symbol) < 0) return { status: 400, error: 'unknown-symbol' };
  const params = new URLSearchParams({ symbol });
  if (endpoint.dates) {
    const from = url.searchParams.get('from') || '';
    const to = url.searchParams.get('to') || '';
    const fromMs = parseIsoDate(from);
    const toMs = parseIsoDate(to);
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return { status: 400, error: 'bad-date' };
    if (fromMs > toMs || (toMs - fromMs) / DAY_MS > MAX_RANGE_DAYS) return { status: 400, error: 'bad-range' };
    params.set('from', from);
    params.set('to', to);
  }
  return { endpoint, params };
}

/** Handler-ul Vercel (Node.js): primește cererea aplicației și o trimite la Finnhub cu cheia de pe server. */
export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(req, res, 405, { error: 'method-not-allowed' }, { allow: 'GET, HEAD' });
    return;
  }
  const parsed = parseProxyRequest(req.url);
  if (parsed.error) {
    sendJson(req, res, parsed.status, { error: parsed.error });
    return;
  }
  const apiKey = (process.env.FINNHUB_API_KEY || '').trim();
  if (!apiKey) {
    sendJson(
      req,
      res,
      503,
      { error: MISSING_KEY_VALUE, message: 'Setează variabila de mediu FINNHUB_API_KEY în Vercel și fă un redeploy.' },
      { [MISSING_KEY_HEADER]: MISSING_KEY_VALUE },
    );
    return;
  }

  const base = (process.env.FINNHUB_API_BASE || DEFAULT_API_BASE).replace(/\/+$/, '');
  const timeoutMs = Number(process.env.FINNHUB_TIMEOUT_MS) > 0 ? Number(process.env.FINNHUB_TIMEOUT_MS) : DEFAULT_TIMEOUT_MS;
  const query = new URLSearchParams(parsed.params);
  query.set('token', apiKey);

  let response;
  let body;
  try {
    response = await fetch(`${base}${parsed.endpoint.path}?${query.toString()}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    body = await response.text();
  } catch (error) {
    // Adresa cererii conține cheia: nu o scriem în jurnal și nu o trimitem înapoi.
    const timedOut = Boolean(error && (error.name === 'TimeoutError' || error.name === 'AbortError'));
    sendJson(req, res, timedOut ? 504 : 502, { error: timedOut ? 'upstream-timeout' : 'upstream-unreachable' });
    return;
  }

  if (!response.ok) {
    const headers = {};
    const retryAfter = response.headers.get('retry-after');
    if (response.status === 429 && retryAfter) headers['retry-after'] = retryAfter;
    // 503 de la Finnhub nu are voie să arate ca „lipsește cheia pe server”: îl raportăm ca 502.
    const status = response.status === 503 ? 502 : response.status;
    sendJson(req, res, status >= 400 && status <= 599 ? status : 502, { error: upstreamError(response.status) }, headers);
    return;
  }

  try {
    JSON.parse(body);
  } catch (error) {
    sendJson(req, res, 502, { error: 'upstream-bad-data' });
    return;
  }
  res.statusCode = 200;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', parsed.endpoint.cacheControl);
  res.setHeader('x-content-type-options', 'nosniff');
  res.end(req.method === 'HEAD' ? undefined : body);
}
