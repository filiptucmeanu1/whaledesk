/**
 * ============================================================================
 *  WHALEDESK X — Smart Money & XTB Execution Copilot
 * ----------------------------------------------------------------------------
 *  Terminal instituțional (React + Tailwind CSS + Lucide) care:
 *    1. trage prețuri reale prin Finnhub (/api/v1/quote) pentru NVDA, AMZN,
 *       PLTR, MSFT, LMT și TSLA și le afișează cu simbolul XTB (sufixul .US);
 *    2. trage tranzacțiile reale ale insiderilor (SEC Form 4) prin Finnhub
 *       (/api/v1/stock/insider-transactions): cumpărările din piață (cod P)
 *       devin semnale, vânzările (cod S) intră în fluxul de context;
 *    3. notează fiecare semnal cu un „AI Accuracy Score” 0–100, complet
 *       transparent, calculat din datele reale: prospețimea depunerii,
 *       istoricul insiderului și prețul de azi față de prețul plătit;
 *    4. aplică filtrul „Anti-Chase”: depus acum peste 14 zile sau preț urcat
 *       peste +15% față de insider = „DO NOT CHASE (Late)”;
 *    5. transformă orice semnal într-un tichet de ordin XTB (Buy Limit /
 *       Market) dimensionat din capitalul, moneda și riscul configurate;
 *    6. detectează confluențe (mai mulți cumpărători distincți pe același
 *       simbol în 30 de zile) și poate genera alerte de test, marcate SIMULARE.
 *
 *  Cheia API Finnhub se schimbă din Setări și se păstrează în localStorage.
 *  Ultimele răspunsuri bune se salvează local: la limita de cereri (HTTP 429),
 *  fără conexiune sau cu cheie respinsă, aplicația afișează datele salvate.
 *  Modul Demo păstrează simularea completă (entități fictive, prețuri
 *  simulate). Fondurile (13F) și Congresul nu sunt în planul gratuit Finnhub,
 *  așa că alertele de acest tip sunt doar simulate.
 *
 *  Nimic de aici nu este recomandare de investiții; aplicația nu este afiliată
 *  cu XTB S.A. sau cu Finnhub.
 * ============================================================================
 */

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  BadgeCheck,
  BellRing,
  Briefcase,
  Check,
  ChevronDown,
  CircleCheck,
  CircleX,
  Clock,
  CloudOff,
  Copy,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  FlaskConical,
  Gauge,
  Hourglass,
  Info,
  KeyRound,
  Landmark,
  Layers,
  LoaderCircle,
  OctagonAlert,
  Pause,
  Play,
  Radar,
  RefreshCw,
  RotateCcw,
  Scale,
  Settings,
  ShieldAlert,
  Target,
  Ticket,
  Trash2,
  TriangleAlert,
  Wallet,
  Waves,
  Wifi,
  X,
} from 'lucide-react';

/* ────────────────────────────────────────────────────────────────────────────
 * 1. PARAMETRII MODELULUI
 * ──────────────────────────────────────────────────────────────────────────── */

const DAY = 86400000; // o zi în milisecunde
const HOUR = 3600000; // o oră în milisecunde
const SL_PCT = 0.08; // Stop-Loss fix: −8% sub prețul de intrare
const TP_PCT = 0.22; // Take-Profit fix: +22% peste prețul de intrare
const LATE_DAYS = 14; // Anti-Chase: raportat acum peste 14 zile = târziu
const LATE_MOVE = 0.15; // Anti-Chase: preț urcat peste +15% față de balenă = târziu
const HIGH_ACCURACY = 85; // pragul filtrului „High Accuracy (85+)”
const MID_ACCURACY = 65; // sub acest scor semnalul e considerat slab
const WEIGHT_WIN = 45; // punctaj maxim pentru win rate-ul entității
const WEIGHT_FRESH = 30; // punctaj maxim pentru prospețimea raportării
const WEIGHT_PRICE = 25; // punctaj maxim pentru poziția prețului față de balenă
const WIN_FLOOR = 0.35; // win rate care primește 0 puncte
const WIN_CEIL = 0.85; // win rate care primește punctajul maxim
const FRESH_HALF_LIFE_DAYS = 7; // punctajul de prospețime se înjumătățește la 7 zile
const FX_ANCHOR = 1.1642; // cursul EUR/USD de referință al simulării
const FX_FEE = 0.005; // cost estimat de conversie valutară (0,5%)
const MIN_ORDER_HINT = 10; // sub această valoare afișăm un avertisment de ordin prea mic
const TICK_MS = 2000; // intervalul de actualizare a prețurilor simulate
const AUTO_ALERT_MS = 20000; // intervalul alertelor automate
const MAX_SIGNALS = 40; // câte semnale păstrăm în feed
const MAX_LOG = 40; // câte evenimente păstrăm în jurnal
const RISK_PRESETS = [2, 5, 10]; // presetări pentru riscul per poziție (%)
const STORAGE_KEY = 'whaledesk-x:v1'; // cheia pentru preferințele salvate local
const TRACK_MIN = -0.1; // capătul stâng al benzii anti-chase (−10%)
const TRACK_MAX = 0.25; // capătul drept al benzii anti-chase (+25%)
const BREAKEVEN_WIN_RATE = SL_PCT / (SL_PCT + TP_PCT); // rata minimă de reușită pentru break-even
const REWARD_RISK = TP_PCT / SL_PCT; // raportul câștig/risc al tichetului (2,75)

const DEFAULT_CONFIG = { budget: '2000', currency: 'EUR', risk: '5', mode: 'alloc' };
const DEFAULT_FILTERS = { high: false, below: false, hideLate: false };

/* ── Date reale: Finnhub ─────────────────────────────────────────────────── */

/* global __WDX_TARGET__, __WDX_DEFAULT_KEY__ */
/**
 * Ținta build-ului, injectată la compilare (build.mjs sau vite.config.js):
 *   standalone  fișierul HTML de sine stătător: pornește pe Live, cu cheia precompletată;
 *   artifact    previzualizarea Claude, care blochează conexiunile externe: pornește pe Demo, fără cheie;
 *   vercel      site-ul publicat pe Vercel: pornește pe Live; fără cheie personală în Setări,
 *               cererile trec prin funcția serverless /api/finnhub, care adaugă cheia de pe server.
 * Fără injectare (componenta folosită direct într-un proiect React) se comportă ca standalone.
 */
const BUILD_TARGET = typeof __WDX_TARGET__ === 'string' ? __WDX_TARGET__ : 'standalone';
const IS_ARTIFACT = BUILD_TARGET === 'artifact';
const USES_PROXY = BUILD_TARGET === 'vercel'; // există funcția serverless /api/finnhub
const PROXY_URL = '/api/finnhub'; // funcția serverless (api/finnhub.js în proiectul Vite)
// Cheia precompletată vine doar din build-ul standalone (build.mjs o injectează); în sursă nu există,
// deci nu ajunge nici în artifact, nici în bundle-ul public de pe Vercel. Se schimbă din Setări.
const DEFAULT_API_KEY = typeof __WDX_DEFAULT_KEY__ === 'string' && !IS_ARTIFACT && !USES_PROXY ? __WDX_DEFAULT_KEY__ : '';
const DEFAULT_SETTINGS = { source: IS_ARTIFACT ? 'demo' : 'live', apiKey: DEFAULT_API_KEY, fxRate: String(FX_ANCHOR) };

const FINNHUB_BASE = 'https://finnhub.io/api/v1'; // API-ul REST Finnhub
const FINNHUB_ORIGIN = 'https://finnhub.io'; // pentru a recunoaște blocajele CSP
const FINNHUB_DASHBOARD = 'https://finnhub.io/dashboard'; // unde se găsește cheia API
const PROXY_ERROR_HEADER = 'x-whaledesk-error'; // antetul cu care proxy-ul semnalează lipsa cheii pe server
const QUOTE_REFRESH_MS = 30000; // cotațiile se reîmprospătează la 30 de secunde
const INSIDER_REFRESH_MS = 30 * 60000; // tranzacțiile insiderilor se reîmprospătează la 30 de minute
const INSIDER_LOOKBACK_DAYS = 365; // fereastra cerută endpoint-ului (Finnhub dă cel mult 100 de tranzacții pe apel)
const RATE_LIMIT_PER_MIN = 60; // limita planului gratuit Finnhub
const RATE_BUDGET_PER_MIN = 50; // câte cereri ne permitem pe minut: păstrăm o marjă sub limită
const MAX_IN_FLIGHT = 3; // cereri simultane
const RATE_PAUSE_MS = 65000; // pauză după un răspuns 429 (limita se resetează la minut)
const REQUEST_TIMEOUT_MS = 12000; // o cerere fără răspuns în 12 s e abandonată
const CLOCK_SKEW_MS = 5 * 60000; // datele salvate cu ora mai în viitor de atât sunt aruncate
const RETRY_BASE_MS = 15000; // prima reîncercare după o eroare de rețea; apoi se dublează
const RETRY_MAX_MS = 5 * 60000; // cel mult 5 minute între reîncercări
const EMPTY_QUOTE_RETRY_MS = 5 * 60000; // simbol fără cotație: reîncercăm rar
const CACHE_KEY = 'whaledesk-x:finnhub-cache:v1'; // ultimele răspunsuri bune, salvate local
const STALE_QUOTE_MS = 3 * 60000; // cotație mai veche de 3 minute = „salvată”, nu „live”
const CLUSTER_WINDOW_DAYS = 30; // confluență: cumpărători distincți în ultimele 30 de zile
const FLOW_WINDOW_DAYS = 90; // fluxul insiderilor (cumpărări vs vânzări) pe 90 de zile
const SIGNAL_WINDOW_DAYS = 90; // cumpărările mai vechi nu mai apar în feed, dar intră în win rate
const PRIOR_WINS = 2; // prior Beta(2,2): un insider fără istoric pornește de la 50%
const PRIOR_TRADES = 4;
const OPEN_MARKET_CODES = { P: 'buy', S: 'sell' }; // Form 4: P = cumpărare din piață, S = vânzare din piață
const INSIDER_PAGE_LIMIT = 100; // Finnhub întoarce cel mult 100 de tranzacții pe cerere
const SEC_FORM4_URL = 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&type=4&owner=include&count=40&CIK=';

/* ────────────────────────────────────────────────────────────────────────────
 * 2. UNIVERSUL DE SIMBOLURI XTB ȘI ENTITĂȚILE (FICTIVE) URMĂRITE
 * ──────────────────────────────────────────────────────────────────────────── */

/** Simbolurile exacte din xStation 5, cu prețul de referință al simulării (USD). */
const UNIVERSE = {
  'NVDA.US': { name: 'NVIDIA Corp.', sector: 'Semiconductori', anchor: 178.4 },
  'AMZN.US': { name: 'Amazon.com Inc.', sector: 'E-commerce și cloud', anchor: 226.1 },
  'PLTR.US': { name: 'Palantir Technologies', sector: 'Software de date', anchor: 164.3 },
  'MSFT.US': { name: 'Microsoft Corp.', sector: 'Software și cloud', anchor: 492.8 },
  'LMT.US': { name: 'Lockheed Martin', sector: 'Apărare și aerospațial', anchor: 468.2 },
  'TSLA.US': { name: 'Tesla Inc.', sector: 'Auto și energie', anchor: 418.6 },
};
const SYMBOLS = Object.keys(UNIVERSE);

/** Simbolul Finnhub al unui instrument XTB: „NVDA.US” → „NVDA”. */
function finnhubSymbol(xtbSymbol) {
  return xtbSymbol.replace(/\.US$/, '');
}

/** Simbolul XTB al unui simbol Finnhub: „NVDA” → „NVDA.US”. */
function xtbSymbol(base) {
  return `${base}.US`;
}

const BASE_SYMBOLS = SYMBOLS.map(finnhubSymbol);

/** Cele trei familii de „smart money”, cu eticheta și iconița lor. */
const KIND_META = {
  whale: { label: 'Whale', group: 'Fond instituțional', Icon: Waves },
  insider: { label: 'Insider', group: 'Insider corporativ (SEC Form 4)', Icon: Briefcase },
  congress: { label: 'Congres SUA', group: 'Membru al Congresului (STOCK Act)', Icon: Landmark },
};

/** Entitățile sunt fictive: nume, roluri și istoric inventate pentru demonstrație. */
const ACTORS = {
  orca: { id: 'orca', name: 'Orca Ridge Capital', kind: 'whale', role: 'Hedge fund long/short', winRate: 0.78, trades: 41 },
  narwhal: { id: 'narwhal', name: 'Narwhal Tide Partners', kind: 'whale', role: 'Fond macro global', winRate: 0.72, trades: 63 },
  leviathan: { id: 'leviathan', name: 'Leviathan Shoal LP', kind: 'whale', role: 'Fond growth concentrat', winRate: 0.69, trades: 28 },
  kestrel: { id: 'kestrel', name: 'Kestrel Deep Water Fund', kind: 'whale', role: 'Fond value activist', winRate: 0.75, trades: 35 },
  bluefin: { id: 'bluefin', name: 'Bluefin Meridian Systematic', kind: 'whale', role: 'Fond cantitativ', winRate: 0.66, trades: 112 },
  halvorsen: { id: 'halvorsen', name: 'N. Halvorsen', kind: 'insider', role: 'Director independent în board', winRate: 0.71, trades: 14 },
  okafor: { id: 'okafor', name: 'M. Okafor-Lind', kind: 'insider', role: 'Membru în board', winRate: 0.83, trades: 12 },
  castellane: { id: 'castellane', name: 'R. Castellane', kind: 'insider', role: 'Vicepreședinte executiv', winRate: 0.74, trades: 19 },
  varga: { id: 'varga', name: 'D. Varga-Moss', kind: 'insider', role: 'Director financiar adjunct', winRate: 0.68, trades: 9 },
  whitcombe: { id: 'whitcombe', name: 'S. Whitcombe', kind: 'insider', role: 'Director independent în board', winRate: 0.62, trades: 11 },
  ashcombe: { id: 'ashcombe', name: 'Sen. T. Ashcombe', kind: 'congress', role: 'Senator (R), Comisia pentru Comerț', winRate: 0.76, trades: 57 },
  lindqvist: { id: 'lindqvist', name: 'Rep. H. Lindqvist', kind: 'congress', role: 'Reprezentant (D), Comisia Forțelor Armate', winRate: 0.81, trades: 44 },
  valbourne: { id: 'valbourne', name: 'Sen. E. Valbourne', kind: 'congress', role: 'Senator (D), Comisia Bancară', winRate: 0.58, trades: 73 },
  marlowe: { id: 'marlowe', name: 'Rep. J. Marlowe-Reyes', kind: 'congress', role: 'Reprezentant (R), Comisia pentru Energie', winRate: 0.64, trades: 31 },
};

/** Membrii Congresului declară valoarea tranzacțiilor ca interval (USD). */
const CONGRESS_RANGES = [
  [15001, 50000],
  [50001, 100000],
  [100001, 250000],
  [250001, 500000],
  [500001, 1000000],
];

/* ────────────────────────────────────────────────────────────────────────────
 * 3. FORMATARE (convenții românești: 2.000,50)
 * ──────────────────────────────────────────────────────────────────────────── */

const formatterCache = new Map();

/** Returnează (și memorează) un formatter ro-RO cu un număr fix de zecimale. */
function formatter(digits) {
  if (!formatterCache.has(digits)) {
    formatterCache.set(
      digits,
      new Intl.NumberFormat('ro-RO', { minimumFractionDigits: digits, maximumFractionDigits: digits }),
    );
  }
  return formatterCache.get(digits);
}

/** Număr formatat; negativele primesc semnul tipografic „−”. */
function fmt(value, digits = 2) {
  if (!Number.isFinite(value)) return '—';
  const text = formatter(digits).format(Math.abs(value));
  return value < 0 && text !== formatter(digits).format(0) ? `−${text}` : text;
}

/** Număr cu semn explicit: „+1,60” sau „−2,11”. */
function signed(value, digits = 2) {
  if (!Number.isFinite(value)) return '—';
  const text = formatter(digits).format(Math.abs(value));
  if (text === formatter(digits).format(0)) return text;
  return `${value > 0 ? '+' : '−'}${text}`;
}

/** Procent dintr-o fracție: 0,0211 → „+2,11%”. */
function pct(value, digits = 2, withSign = true) {
  if (!Number.isFinite(value)) return '—';
  return `${withSign ? signed(value * 100, digits) : fmt(value * 100, digits)}%`;
}

const CCY_SYMBOL = { EUR: '€', USD: '$' };

/** Sumă cu simbolul monedei: „2.000,00 €”. */
function money(value, currency, digits = 2) {
  if (!Number.isFinite(value)) return '—';
  return `${fmt(value, digits)} ${CCY_SYMBOL[currency] || currency}`;
}

/** Variantă compactă pentru sume mari: 48.600.000 → „48,6 mil.”. */
function compact(value) {
  const abs = Math.abs(value);
  if (abs >= 1e9) return `${fmt(value / 1e9, 1)} mld.`;
  if (abs >= 1e6) return `${fmt(value / 1e6, 1)} mil.`;
  if (abs >= 1e3) return Math.round(value / 1e3) === 1 ? '1 mie' : `${fmt(value / 1e3, 0)} mii`;
  return fmt(value, 0);
}

/** Valoarea unei tranzacții: exactă sau ca interval („250–500 mii $”). */
function valueLabel(item) {
  if (Array.isArray(item.valueRange)) {
    const [low, high] = item.valueRange;
    if (high < 1e6) return `${fmt(low / 1e3, 0)}–${fmt(high / 1e3, 0)} mii $`;
    return `${compact(low)}–${compact(high)} $`;
  }
  return `${compact(item.valueUsd)} $`;
}

/** Număr simplu, cu punct zecimal, pentru textul copiat în platformă. */
function plain(value, digits) {
  return Number.isFinite(value) ? value.toFixed(digits) : '—';
}

/** Pluralul românesc: 1 zi, 2 zile, 20 de zile, 101 zile. */
function ro(count, one, many) {
  const abs = Math.abs(count);
  if (abs === 1) return `${count} ${one}`;
  const rest = abs % 100;
  const needsDe = abs !== 0 && (rest === 0 || rest >= 20);
  return `${count} ${needsDe ? 'de ' : ''}${many}`;
}

/** Vârsta unui eveniment, în limbaj natural: „acum 3 zile”. */
function ageLabel(milliseconds) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  if (seconds < 60) return 'acum câteva secunde';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `acum ${ro(minutes, 'minut', 'minute')}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `acum ${ro(hours, 'oră', 'ore')}`;
  return `acum ${ro(Math.floor(hours / 24), 'zi', 'zile')}`;
}

const TIME_FORMAT = new Intl.DateTimeFormat('ro-RO', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const STAMP_FORMAT = new Intl.DateTimeFormat('ro-RO', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** Ora locală a unui eveniment din jurnal: „14:32:05”. */
function timeLabel(timestamp) {
  return TIME_FORMAT.format(new Date(timestamp));
}

/** Data și ora locală completă pentru tichet. */
function stampLabel(date) {
  return STAMP_FORMAT.format(date);
}

/** Prima literă mare. */
function capitalize(text) {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/** Transformă textul introdus de utilizator („2.000” sau „2000,5”) în număr. */
function parseNumber(raw) {
  if (typeof raw === 'number') return raw;
  if (typeof raw !== 'string') return NaN;
  const cleaned = raw.trim().replace(/\s/g, '').replace(',', '.');
  return cleaned === '' ? NaN : Number(cleaned);
}

/**
 * Data calendaristică din Finnhub („2026-12-04”) ca miezul nopții UTC, în milisecunde.
 * Datele fără oră se citesc mereu în UTC, ca să nu se mute cu o zi după fusul orar.
 * Întoarce NaN pentru orice nu este o dată reală.
 */
function parseIsoDate(text) {
  if (typeof text !== 'string') return NaN;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text.trim());
  if (!match) return NaN;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return NaN;
  return ms;
}

const DATE_FORMAT = new Intl.DateTimeFormat('ro-RO', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });

/** O dată calendaristică (fără oră): „04.12.2026”. */
function dateLabel(ms) {
  return Number.isFinite(ms) ? DATE_FORMAT.format(new Date(ms)) : '—';
}

/** Vârsta în zile calendaristice, în limbaj natural: „azi”, „ieri”, „acum 3 zile”. */
function dayAgeLabel(days) {
  if (!Number.isFinite(days)) return '—';
  if (days <= 0) return 'azi';
  if (days === 1) return 'ieri';
  return `acum ${ro(days, 'zi', 'zile')}`;
}

/** Numele din Form 4 vin des cu majuscule („HUANG JEN HSUN”): le afișăm „Huang Jen Hsun”. */
function titleCaseName(name) {
  if (typeof name !== 'string') return '';
  const trimmed = name.trim().replace(/\s+/g, ' ');
  if (!/[A-Z]/.test(trimmed) || trimmed !== trimmed.toUpperCase()) return trimmed;
  return trimmed.toLowerCase().replace(/(^|[\s\-'’.])([a-z])/g, (match, lead, letter) => lead + letter.toUpperCase());
}

/** Identificator sigur pentru DOM, din orice text: „Huang Jen Hsun” → „huang-jen-hsun”. */
function slugify(text) {
  const slug = String(text)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'x';
}

/** Hash scurt și stabil (djb2), pentru identificatori derivați din date. */
function hashText(text) {
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}

/* ────────────────────────────────────────────────────────────────────────────
 * 4. UTILITARE MATEMATICE
 * ──────────────────────────────────────────────────────────────────────────── */

function clamp(value, low, high) {
  return Math.min(high, Math.max(low, value));
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function round4(value) {
  return Math.round(value * 10000) / 10000;
}

function rand(low, high) {
  return low + Math.random() * (high - low);
}

function randInt(low, high) {
  return Math.floor(rand(low, high + 1));
}

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

/** Alege o valoare dintr-o listă de perechi [valoare, pondere]. */
function pickWeighted(pairs) {
  const total = pairs.reduce((sum, pair) => sum + pair[1], 0);
  let remaining = Math.random() * total;
  for (const [value, weight] of pairs) {
    remaining -= weight;
    if (remaining <= 0) return value;
  }
  return pairs[pairs.length - 1][0];
}

/** Zgomot normal standard (Box–Muller) pentru mersul aleator al prețurilor. */
function gaussian() {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/* ────────────────────────────────────────────────────────────────────────────
 * 5. MOTORUL DE ACURATEȚE ȘI FILTRUL ANTI-CHASE
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Vârsta raportării, în zile.
 *   Semnalele reale (Form 4) au doar data depunerii, fără oră: numărăm zile calendaristice
 *   întregi, după calendarul bursei din New York (depus azi = 0, ieri = 1).
 *   Alertele simulate au oră exactă: vârsta curge continuu.
 */
function signalAgeDays(signal, now) {
  if (signal.datePrecision === 'day') return Math.max(0, nyDayIndex(now) - Math.round(signal.filedAt / DAY));
  return Math.max(0, (now - signal.filedAt) / DAY);
}

/** Când a fost raportat un semnal, în limbaj natural. */
function filedLabel(signal, now) {
  if (signal.datePrecision === 'day') return `${dayAgeLabel(signalAgeDays(signal, now))} (${dateLabel(signal.filedAt)})`;
  return ageLabel(now - signal.filedAt);
}

/**
 * Calculează AI Accuracy Score (0–100) și verificările anti-chase pentru un semnal.
 *   Win rate (max 45 p)    liniar între 35% (0 p) și 85% (45 p)
 *   Prospețime (max 30 p)  30 p la raportare, se înjumătățește la fiecare 7 zile
 *   Preț (max 25 p)        25 p sub prețul balenei, apoi liniar până la 0 p la +15%
 */
function evaluateSignal(signal, price, now) {
  const delta = (price - signal.whalePrice) / signal.whalePrice;
  const ageDays = signalAgeDays(signal, now);
  const winPts = WEIGHT_WIN * clamp((signal.actor.winRate - WIN_FLOOR) / (WIN_CEIL - WIN_FLOOR), 0, 1);
  const freshPts = WEIGHT_FRESH * Math.pow(0.5, ageDays / FRESH_HALF_LIFE_DAYS);
  const pricePts = WEIGHT_PRICE * (delta <= 0 ? 1 : clamp(1 - delta / LATE_MOVE, 0, 1));
  const raw = winPts + freshPts + pricePts;
  const score = clamp(Math.round(raw), 0, 100);
  const lateByAge = ageDays > LATE_DAYS;
  const lateByMove = delta > LATE_MOVE;
  let band = 'low';
  if (score >= HIGH_ACCURACY) band = 'high';
  else if (score >= MID_ACCURACY) band = 'mid';
  return {
    delta,
    ageDays,
    raw,
    score,
    band,
    parts: { win: winPts, fresh: freshPts, price: pricePts },
    lateByAge,
    lateByMove,
    late: lateByAge || lateByMove,
    better: delta < 0,
    chasePrice: signal.whalePrice * (1 + LATE_MOVE),
  };
}

/** Culorile benzilor de scor: smarald = valid, neutru = moderat, roșu = riscant. */
const BAND_META = {
  high: { label: 'High accuracy', text: 'text-emerald-300', fill: 'bg-emerald-500', track: 'bg-emerald-500/15' },
  mid: { label: 'Moderat', text: 'text-slate-300', fill: 'bg-slate-300', track: 'bg-slate-300/15' },
  low: { label: 'Scăzut', text: 'text-red-300', fill: 'bg-red-500', track: 'bg-red-500/15' },
};

/** Motivele pentru care un semnal primește eticheta „DO NOT CHASE (Late)”. */
function lateReasons(evaluation, signal) {
  const who = signal && signal.real ? 'insider' : 'balenă';
  const filed = signal && signal.datePrecision === 'day' ? 'depus' : 'raportat';
  const reasons = [];
  if (evaluation.lateByAge) {
    reasons.push(`${filed} acum ${ro(Math.floor(evaluation.ageDays), 'zi', 'zile')}, peste limita de ${LATE_DAYS}`);
  }
  if (evaluation.lateByMove) {
    reasons.push(`${pct(evaluation.delta, 1)} față de ${who}, peste limita de +15%`);
  }
  return reasons;
}

/* ────────────────────────────────────────────────────────────────────────────
 * 6. DIMENSIONAREA POZIȚIEI DIN BUGETUL XTB
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Două moduri de calcul:
 *   alloc  valoarea poziției = capital × risc%
 *   risk   pierderea la stop-loss (−8%) = capital × risc%, deci poziția = capital × risc% / 8%
 * În ambele moduri poziția nu poate depăși capitalul (fără levier).
 */
function computeSizing(config) {
  const budget = parseNumber(config.budget);
  const riskPct = parseNumber(config.risk);
  const errors = {};
  if (!(budget > 0)) errors.budget = 'Introdu un capital mai mare decât 0.';
  if (!(riskPct >= 0.1) || riskPct > 100) errors.risk = 'Riscul per poziție trebuie să fie între 0,1% și 100%.';
  if (Object.keys(errors).length) return { valid: false, errors, budget, riskPct };
  const fraction = riskPct / 100;
  const rawValue = config.mode === 'risk' ? (budget * fraction) / SL_PCT : budget * fraction;
  const value = Math.min(rawValue, budget);
  const riskAtSl = value * SL_PCT;
  return {
    valid: true,
    errors,
    budget,
    riskPct,
    value,
    capped: rawValue > budget + 1e-9,
    riskAtSl,
    rewardAtTp: value * TP_PCT,
    share: value / budget,
    riskShare: riskAtSl / budget,
    slots: Math.max(1, Math.floor(budget / value + 1e-9)),
  };
}

/* ────────────────────────────────────────────────────────────────────────────
 * 7. DATELE INIȚIALE ALE FEED-ULUI (DEMONSTRATIVE)
 * ──────────────────────────────────────────────────────────────────────────── */

/** Cele 6 semnale de pornire, cu momente relative la ora încărcării. */
function seedSignals(t0) {
  const ago = (days, hours = 3) => t0 - days * DAY - hours * HOUR;
  return [
    {
      id: 'seed-nvda',
      symbol: 'NVDA.US',
      actor: ACTORS.orca,
      source: 'Bloc instituțional',
      whalePrice: 182.25,
      filedAt: ago(1),
      tradedAt: ago(1, 9),
      valueUsd: 48.6e6,
      valueRange: null,
      note: 'Print de bloc de 270 mii acțiuni, de 3,4 ori peste media blocurilor din ultima lună.',
      coBuyers: [
        { actor: ACTORS.ashcombe, filedAt: ago(4), valueUsd: 175000 },
        { actor: ACTORS.halvorsen, filedAt: ago(6), valueUsd: 1.2e6 },
      ],
    },
    {
      id: 'seed-amzn',
      symbol: 'AMZN.US',
      actor: ACTORS.okafor,
      source: 'SEC Form 4 (cod P)',
      whalePrice: 220.8,
      filedAt: ago(1, 6),
      tradedAt: ago(3),
      valueUsd: 2.35e6,
      valueRange: null,
      note: 'Prima cumpărare pe piață deschisă a acestui membru al board-ului în ultimele 18 luni.',
      coBuyers: [],
    },
    {
      id: 'seed-lmt',
      symbol: 'LMT.US',
      actor: ACTORS.lindqvist,
      source: 'STOCK Act (PTR)',
      whalePrice: 472,
      filedAt: ago(3),
      tradedAt: ago(26),
      valueUsd: 375000,
      valueRange: [250001, 500000],
      note: 'Raport periodic de tranzacții al unui membru din Comisia Forțelor Armate a Camerei.',
      coBuyers: [{ actor: ACTORS.narwhal, filedAt: ago(6), valueUsd: 31e6 }],
    },
    {
      id: 'seed-msft',
      symbol: 'MSFT.US',
      actor: ACTORS.castellane,
      source: 'SEC Form 4 (cod P)',
      whalePrice: 485.05,
      filedAt: ago(2),
      tradedAt: ago(4),
      valueUsd: 3.1e6,
      valueRange: null,
      note: 'Cumpărare pe piață deschisă după raportarea trimestrială, în fereastra de tranzacționare permisă.',
      coBuyers: [],
    },
    {
      id: 'seed-pltr',
      symbol: 'PLTR.US',
      actor: ACTORS.leviathan,
      source: '13F (trimestrial)',
      whalePrice: 138.75,
      filedAt: ago(5),
      tradedAt: ago(52),
      valueUsd: 212e6,
      valueRange: null,
      note: 'Poziție majorată cu 38% în trimestrul raportat; prețul balenei este media estimată a trimestrului.',
      coBuyers: [{ actor: ACTORS.marlowe, filedAt: ago(9), valueUsd: 32500 }],
    },
    {
      id: 'seed-tsla',
      symbol: 'TSLA.US',
      actor: ACTORS.valbourne,
      source: 'STOCK Act (PTR)',
      whalePrice: 394.15,
      filedAt: ago(19),
      tradedAt: ago(41),
      valueUsd: 32500,
      valueRange: [15001, 50000],
      note: 'Raportare târzie: tranzacția a fost declarată la 22 de zile după execuție.',
      coBuyers: [],
    },
  ];
}

/** Prețurile de pornire: fiecare simbol pleacă de la prețul de referință. */
function seedPrices() {
  const prices = {};
  for (const symbol of SYMBOLS) {
    const anchor = UNIVERSE[symbol].anchor;
    prices[symbol] = { price: anchor, prev: anchor, anchor };
  }
  return prices;
}

/** Un pas de simulare: mers aleator cu revenire spre prețul de referință (Ornstein–Uhlenbeck). */
function stepPrices(previous) {
  const next = {};
  for (const symbol of Object.keys(previous)) {
    const quote = previous[symbol];
    const reversion = (0.06 * (quote.anchor - quote.price)) / quote.price;
    const shock = gaussian() * 0.0011;
    const price = round2(Math.max(0.01, quote.price * (1 + reversion + shock)));
    next[symbol] = { ...quote, prev: quote.price, price };
  }
  return next;
}

/** Același tip de mers aleator pentru cursul EUR/USD. */
function stepFx(previous) {
  return round4(previous + 0.06 * (FX_ANCHOR - previous) + gaussian() * 0.00012);
}

/* ────────────────────────────────────────────────────────────────────────────
 * 8. DATE REALE: CLIENTUL FINNHUB
 * ──────────────────────────────────────────────────────────────────────────── */

/** Număr finit sau NaN; null, undefined și textul gol nu devin 0. */
function finiteOrNaN(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return NaN;
  const number = Number(value);
  return Number.isFinite(number) ? number : NaN;
}

/** Număr finit sau 0. */
function finiteOrZero(value) {
  const number = finiteOrNaN(value);
  return Number.isFinite(number) ? number : 0;
}

/**
 * O cerere GET către Finnhub. Nu aruncă niciodată excepții: întoarce
 *   { ok: true, data }                     la succes;
 *   { ok: false, kind, status, message }   altfel, unde kind este:
 *     rate       HTTP 429: limita de cereri pe minut a fost atinsă;
 *     auth       HTTP 401: cheie lipsă sau respinsă;
 *     forbidden  HTTP 403: endpoint indisponibil pe planul acestei chei;
 *     http       alt cod HTTP de eroare;
 *     bad-data   răspunsul nu este JSON valid;
 *     timeout    niciun răspuns (sau corpul răspunsului nu s-a terminat) în timpul alocat;
 *     network    fără conexiune sau cerere blocată (inclusiv de politica CSP a paginii);
 *     aborted    cererea a fost anulată de aplicație;
 *     server-key doar prin proxy: pe server nu e setată variabila FINNHUB_API_KEY.
 * Direct, cheia merge în parametrul `token`. Un antet personalizat (X-Finnhub-Token) ar transforma
 * cererea într-una cu preflight CORS, pe care Finnhub nu o acceptă din browser.
 * Cu `options.proxy` (de exemplu /api/finnhub pe Vercel) cererea pleacă la propriul server,
 * fără cheie: serverul o adaugă și trimite mai departe doar endpoint-urile și simbolurile aplicației.
 */
async function finnhubGet(path, params, apiKey, options = {}) {
  const fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? (input, init) => fetch(input, init) : null);
  if (!fetchImpl) return { ok: false, kind: 'network', message: 'Browserul nu are fetch.' };
  const timeoutMs = options.timeoutMs || REQUEST_TIMEOUT_MS;
  const proxy = typeof options.proxy === 'string' && options.proxy ? options.proxy : null;
  const url = proxy
    ? `${proxy}?${new URLSearchParams({ endpoint: proxyEndpoint(path), ...params }).toString()}`
    : `${FINNHUB_BASE}${path}?${new URLSearchParams({ ...params, token: apiKey }).toString()}`;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const outer = options.signal || null;
  const onOuterAbort = () => controller.abort();
  if (outer) {
    if (outer.aborted) controller.abort();
    else outer.addEventListener('abort', onOuterAbort);
  }
  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      cache: 'no-store',
      credentials: proxy ? 'same-origin' : 'omit',
      referrerPolicy: proxy ? 'same-origin' : 'no-referrer',
    });
    if (proxy && response.status === 503 && responseHeader(response, PROXY_ERROR_HEADER) === 'missing-key') {
      return { ok: false, kind: 'server-key', status: 503 };
    }
    if (response.status === 429) return { ok: false, kind: 'rate', status: 429 };
    if (response.status === 401) return { ok: false, kind: 'auth', status: 401 };
    if (response.status === 403) return { ok: false, kind: 'forbidden', status: 403 };
    if (!response.ok) return { ok: false, kind: 'http', status: response.status };
    let data;
    try {
      data = await response.json();
    } catch (error) {
      // Antetele au sosit, dar corpul s-a oprit: e tot o problemă de timp sau o anulare, nu date stricate.
      if (outer && outer.aborted) return { ok: false, kind: 'aborted' };
      if (timedOut) return { ok: false, kind: 'timeout' };
      return { ok: false, kind: 'bad-data', status: response.status };
    }
    return { ok: true, data, status: response.status };
  } catch (error) {
    if (outer && outer.aborted) return { ok: false, kind: 'aborted' };
    if (timedOut) return { ok: false, kind: 'timeout' };
    return { ok: false, kind: 'network', message: error && error.message ? String(error.message) : 'Eroare de rețea.' };
  } finally {
    clearTimeout(timer);
    if (outer) outer.removeEventListener('abort', onOuterAbort);
  }
}

/** Numele endpoint-ului pentru proxy: /quote → quote, /stock/insider-transactions → insider-transactions. */
function proxyEndpoint(path) {
  const parts = String(path).split('/').filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
}

/** Un antet de răspuns, citit și când `headers` lipsește (fetch injectat în teste). */
function responseHeader(response, name) {
  return response && response.headers && typeof response.headers.get === 'function' ? response.headers.get(name) : null;
}

/**
 * Pe unde pleacă cererile: prin proxy-ul de pe server doar în build-ul Vercel și doar când
 * utilizatorul nu și-a pus o cheie personală în Setări; altfel direct la finnhub.io, cu cheia lui.
 */
function dataRoute(settings) {
  const viaProxy = USES_PROXY && !(settings && settings.apiKey);
  return { viaProxy, proxy: viaProxy ? PROXY_URL : null };
}

/**
 * Validează răspunsul de la /quote. Finnhub întoarce c = 0 pentru simbolurile fără date,
 * deci un preț curent ≤ 0 înseamnă „fără cotație”. Timpul `t` vine în secunde Unix.
 */
function parseQuote(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const c = finiteOrNaN(data.c);
  if (!(c > 0)) return null;
  const t = finiteOrNaN(data.t);
  return {
    c,
    d: finiteOrNaN(data.d),
    dp: finiteOrNaN(data.dp),
    h: finiteOrNaN(data.h),
    l: finiteOrNaN(data.l),
    o: finiteOrNaN(data.o),
    pc: finiteOrNaN(data.pc),
    t: t > 0 ? t * 1000 : NaN,
  };
}

/** Aceeași validare pentru o cotație deja salvată local (cu `t` în milisecunde). */
function sanitizeStoredQuote(q) {
  if (!q || typeof q !== 'object') return null;
  const c = finiteOrNaN(q.c);
  if (!(c > 0)) return null;
  return {
    c,
    d: finiteOrNaN(q.d),
    dp: finiteOrNaN(q.dp),
    h: finiteOrNaN(q.h),
    l: finiteOrNaN(q.l),
    o: finiteOrNaN(q.o),
    pc: finiteOrNaN(q.pc),
    t: finiteOrNaN(q.t),
  };
}

/**
 * Limitatorul de cereri: cel mult `limit` cereri în orice fereastră glisantă de `windowMs`.
 * Planul gratuit Finnhub permite 60 de cereri pe minut; aplicația își ia cel mult 50.
 */
function createRateGate(limit, windowMs) {
  let stamps = [];
  const prune = (now) => {
    stamps = stamps.filter((stamp) => now - stamp < windowMs);
  };
  return {
    canSend(now) {
      prune(now);
      return stamps.length < limit;
    },
    record(now) {
      stamps.push(now);
    },
    used(now) {
      prune(now);
      return stamps.length;
    },
    nextFreeAt(now) {
      prune(now);
      return stamps.length < limit ? now : stamps[0] + windowMs;
    },
  };
}

/* ────────────────────────────────────────────────────────────────────────────
 * 9. DATE REALE: TRANZACȚIILE INSIDERILOR (SEC FORM 4)
 * ──────────────────────────────────────────────────────────────────────────── */

/** Păstrează din răspunsul Finnhub doar câmpurile folosite, ca să încapă în stocarea locală. */
function trimInsiderRows(data) {
  if (!Array.isArray(data)) return [];
  return data
    .filter((row) => row && typeof row === 'object')
    .map((row) => ({
      name: row.name,
      share: row.share,
      change: row.change,
      filingDate: row.filingDate,
      transactionDate: row.transactionDate,
      transactionCode: row.transactionCode,
      transactionPrice: row.transactionPrice,
      isDerivative: row.isDerivative === true,
    }));
}

/**
 * Cheia canonică a unei persoane: Finnhub scrie uneori același nume diferit
 * („KRESS COLETTE”, „Kress Colette”, „KRESS  COLETTE”); fără majuscule, spații duble și punctuație
 * e o singură persoană, pentru agregare, win rate, radarul de confluență și fluxul insiderilor.
 */
function canonicalName(name) {
  return String(name)
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Rândurile Form 4 validate: nume, cod, date calendaristice și numere sigure. */
function normalizeInsiderRows(rows) {
  const out = [];
  if (!Array.isArray(rows)) return out;
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const name = typeof row.name === 'string' ? row.name.trim() : '';
    const code = typeof row.transactionCode === 'string' ? row.transactionCode.trim().toUpperCase() : '';
    const filedAt = parseIsoDate(row.filingDate);
    if (!name || !code || !Number.isFinite(filedAt)) continue;
    const traded = parseIsoDate(row.transactionDate);
    const nameKey = canonicalName(name);
    if (!nameKey) continue;
    out.push({
      name,
      nameKey,
      code,
      filedAt,
      tradedAt: Number.isFinite(traded) ? traded : filedAt,
      change: finiteOrZero(row.change),
      share: finiteOrNaN(row.share),
      price: finiteOrZero(row.transactionPrice),
      derivative: row.isDerivative === true,
    });
  }
  return out;
}

/**
 * Transformă rândurile Form 4 în tranzacții de piață:
 *   păstrează doar codurile P (cumpărare din piață) și S (vânzare din piață), cu preț > 0;
 *   ignoră granturile (A), exercițiile de opțiuni (M, X), reținerile fiscale (F), cadourile (G)
 *   și rândurile derivate, care nu spun nimic despre convingerea insiderului;
 *   elimină rândurile duplicate exacte (de exemplu dintr-un Form 4/A), păstrând data depunerii
 *   originale: un amendament nu face o tranzacție veche să pară proaspătă;
 *   unește rândurile aceleiași persoane, cu același cod, din aceeași zi, într-o singură
 *   tranzacție cu preț mediu ponderat (VWAP): un Form 4 raportează des zeci de loturi.
 * Deținerea după tranzacție se păstrează doar când loturile formează o singură linie de proprietate
 * (fiecare lot pornește de unde s-a oprit cel dinainte); cu linii separate (direct, trust, soț/soție)
 * totalul nu reiese din aceste rânduri și nu-l afișăm.
 */
function aggregateTransactions(rows) {
  const unique = new Map();
  let ignored = 0;
  let duplicates = 0;
  for (const row of rows) {
    const side = OPEN_MARKET_CODES[row.code];
    if (!side || row.derivative || !(row.price > 0) || row.change === 0) {
      ignored += 1;
      continue;
    }
    const nameKey = row.nameKey || canonicalName(row.name);
    const fingerprint = [nameKey, row.code, row.tradedAt, row.change, row.price, row.share].join('|');
    const previous = unique.get(fingerprint);
    if (previous) {
      duplicates += 1;
      if (row.filedAt < previous.row.filedAt) unique.set(fingerprint, { row, side, nameKey });
      continue;
    }
    unique.set(fingerprint, { row, side, nameKey });
  }
  const groups = new Map();
  for (const { row, side, nameKey } of unique.values()) {
    const key = [nameKey, row.code, row.tradedAt].join('|');
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        name: row.name,
        nameKey,
        side,
        code: row.code,
        tradedAt: row.tradedAt,
        filedAt: row.filedAt,
        shares: 0,
        value: 0,
        rows: 0,
        lineStart: side === 'buy' ? Infinity : -Infinity,
        lineEnd: side === 'buy' ? -Infinity : Infinity,
        lineRows: 0,
      };
      groups.set(key, group);
    }
    const quantity = Math.abs(row.change);
    group.shares += quantity;
    group.value += quantity * row.price;
    group.rows += 1;
    group.filedAt = Math.max(group.filedAt, row.filedAt);
    if (Number.isFinite(row.share)) {
      // Cumpărare: lotul duce deținerea de la share − q la share; vânzare: de la share + q la share.
      group.lineRows += 1;
      if (side === 'buy') {
        group.lineStart = Math.min(group.lineStart, row.share - quantity);
        group.lineEnd = Math.max(group.lineEnd, row.share);
      } else {
        group.lineStart = Math.max(group.lineStart, row.share + quantity);
        group.lineEnd = Math.min(group.lineEnd, row.share);
      }
    }
  }
  const trades = Array.from(groups.values())
    .map(({ lineStart, lineEnd, lineRows, ...group }) => {
      const span = Math.abs(lineEnd - lineStart);
      const oneLine = lineRows === group.rows && lineEnd >= 0 && Math.abs(span - group.shares) <= Math.max(0.01, group.shares * 1e-6);
      return { ...group, holdings: oneLine ? lineEnd : NaN, vwap: group.value / group.shares };
    })
    .sort((a, b) => b.tradedAt - a.tradedAt || b.filedAt - a.filedAt || b.value - a.value);
  return { trades, ignored, duplicates };
}

/**
 * Cumpărările din piață (cod P) devin semnale în formatul feed-ului.
 * Win rate-ul insiderului se estimează din celelalte tranzacții ale lui pe acest simbol,
 * din istoricul descărcat (leave-one-out: tranzacția evaluată nu se judecă pe ea însăși și nici pe
 * loturile din aceeași depunere, care ar număra aceeași decizie de mai multe ori):
 *   o cumpărare e „confirmată” dacă prețul de azi e peste prețul plătit;
 *   o vânzare e „confirmată” dacă prețul de azi e sub prețul încasat.
 * Cu prior Beta(2,2), un insider fără istoric pornește de la 50%, iar puține tranzacții
 * mută estimarea doar puțin. Planul gratuit nu are prețuri istorice, așa că reperul este
 * prețul de azi, nu un orizont fix.
 */
function buildInsiderSignals(symbol, trades, price) {
  if (!(Number.isFinite(price) && price > 0)) return [];
  const byName = new Map();
  for (const trade of trades) {
    const person = trade.nameKey || canonicalName(trade.name);
    if (!byName.has(person)) byName.set(person, []);
    byName.get(person).push(trade);
  }
  const base = finnhubSymbol(symbol);
  const signals = [];
  for (const trade of trades) {
    if (trade.side !== 'buy') continue;
    let wins = 0;
    let count = 0;
    for (const other of byName.get(trade.nameKey || canonicalName(trade.name))) {
      if (other === trade || (other.side === trade.side && other.filedAt === trade.filedAt)) continue;
      count += 1;
      if ((other.side === 'buy' && price > other.vwap) || (other.side === 'sell' && price < other.vwap)) wins += 1;
    }
    const display = titleCaseName(trade.name);
    const previousHoldings = Number.isFinite(trade.holdings) ? trade.holdings - trade.shares : NaN;
    const stakeChange = previousHoldings > 0 ? trade.shares / previousHoldings : NaN;
    const parts = [
      `Cumpărare din piață (cod P): ${fmt(trade.shares, 0)} acțiuni la prețul mediu de ${money(trade.vwap, 'USD')}`,
      trade.rows > 1 ? `, din ${ro(trade.rows, 'rând', 'rânduri')} Form 4` : '',
      '.',
    ];
    if (Number.isFinite(trade.holdings) && trade.holdings > 0) {
      parts.push(` Deține după tranzacție ${fmt(trade.holdings, 0)} acțiuni`);
      parts.push(Number.isFinite(stakeChange) ? ` (pachet ${pct(stakeChange, 1)}).` : '.');
    }
    signals.push({
      id: `fh-${slugify(base)}-${hashText(trade.key)}`,
      symbol,
      actor: {
        id: `fh-${slugify(trade.nameKey || canonicalName(trade.name))}`,
        name: display,
        kind: 'insider',
        role: 'Director, ofițer sau acționar >10%', // Finnhub nu dă funcția; Form 4 îl depun doar aceste persoane
        winRate: (wins + PRIOR_WINS) / (count + PRIOR_TRADES),
        trades: count,
        wins,
        real: true,
      },
      source: 'SEC Form 4 · cod P',
      tradeKey: trade.key,
      whalePrice: trade.vwap,
      filedAt: trade.filedAt,
      tradedAt: trade.tradedAt,
      valueUsd: trade.value,
      valueRange: null,
      shares: trade.shares,
      holdings: trade.holdings,
      rows: trade.rows,
      note: parts.join(''),
      coBuyers: [],
      real: true,
      datePrecision: 'day',
    });
  }
  return signals;
}

/** Fluxul insiderilor pe un simbol: cumpărări și vânzări din piață depuse în ultimele `windowDays` zile. */
function summarizeFlow(trades, now, windowDays) {
  const today = nyDayIndex(now);
  const buys = { value: 0, count: 0, people: 0 };
  const sells = { value: 0, count: 0, people: 0 };
  const buyers = new Set();
  const sellers = new Set();
  let lastFiledAt = NaN;
  for (const trade of trades) {
    const age = today - Math.round(trade.filedAt / DAY);
    if (age > windowDays) continue;
    const bucket = trade.side === 'buy' ? buys : sells;
    bucket.value += trade.value;
    bucket.count += 1;
    (trade.side === 'buy' ? buyers : sellers).add(trade.nameKey || canonicalName(trade.name));
    if (!(lastFiledAt >= trade.filedAt)) lastFiledAt = trade.filedAt;
  }
  buys.people = buyers.size;
  sells.people = sellers.size;
  return { buys, sells, net: buys.value - sells.value, lastFiledAt };
}

/**
 * Toate datele derivate dintr-un răspuns Form 4: tranzacții, semnale, flux și acoperire.
 * În feed intră doar cumpărările depuse în ultimele 90 de zile (zile calendaristice la New York);
 * cele mai vechi rămân în istoricul din care se calculează win rate-ul.
 * Finnhub dă cel mult 100 de rânduri pe cerere: când pagina e plină, ziua cea mai veche din ea
 * poate fi tăiată la jumătatea unei depuneri (de exemplu 4 din 12 loturi), deci o lăsăm deoparte.
 */
function analyzeInsiders(symbol, rawRows, price, now) {
  const rawCount = Array.isArray(rawRows) ? rawRows.length : 0;
  const allRows = normalizeInsiderRows(rawRows);
  const truncated = rawCount >= INSIDER_PAGE_LIMIT;
  let rows = allRows;
  if (truncated && allRows.length) {
    let oldestFiled = Infinity;
    let oldestTraded = Infinity;
    for (const row of allRows) {
      oldestFiled = Math.min(oldestFiled, row.filedAt);
      oldestTraded = Math.min(oldestTraded, row.tradedAt);
    }
    const complete = allRows.filter((row) => row.filedAt !== oldestFiled && row.tradedAt !== oldestTraded);
    if (complete.length) rows = complete;
  }
  const { trades, ignored, duplicates } = aggregateTransactions(rows);
  const today = nyDayIndex(now);
  const recent = (filedAt) => today - Math.round(filedAt / DAY) <= SIGNAL_WINDOW_DAYS;
  const signals = buildInsiderSignals(symbol, trades, price).filter((signal) => recent(signal.filedAt));
  const recentBuys = trades.filter((trade) => trade.side === 'buy' && recent(trade.filedAt)).length;
  let first = NaN;
  let last = NaN;
  for (const row of rows) {
    if (!(first <= row.filedAt)) first = row.filedAt;
    if (!(last >= row.filedAt)) last = row.filedAt;
  }
  return {
    symbol,
    rawCount,
    truncated,
    rows: rows.length,
    ignored,
    duplicates,
    trades,
    signals,
    recentBuys,
    flow: summarizeFlow(trades, now, FLOW_WINDOW_DAYS),
    coverage: { first, last },
  };
}

/* ── Stocarea locală a ultimelor răspunsuri bune ─────────────────────────── */

const EMPTY_CACHE = { quotes: {}, insiders: {} };

/**
 * Validează cache-ul citit din localStorage; orice intrare stricată e aruncată, la fel și cele
 * cu ora din viitor (ceasul calculatorului a fost dat înapoi): altfel n-ar mai expira ore întregi.
 */
function sanitizeCache(raw, now = Date.now()) {
  const out = { quotes: {}, insiders: {} };
  const latest = now + CLOCK_SKEW_MS;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const quotes = raw.quotes && typeof raw.quotes === 'object' ? raw.quotes : {};
  const insiders = raw.insiders && typeof raw.insiders === 'object' ? raw.insiders : {};
  for (const base of BASE_SYMBOLS) {
    const quote = quotes[base];
    if (quote && typeof quote === 'object' && Number.isFinite(quote.at) && quote.at <= latest) {
      const q = sanitizeStoredQuote(quote.q);
      if (q) out.quotes[base] = { q, at: quote.at, prev: finiteOrNaN(quote.prev) };
    }
    const insider = insiders[base];
    if (insider && typeof insider === 'object' && Number.isFinite(insider.at) && insider.at <= latest && Array.isArray(insider.rows)) {
      out.insiders[base] = {
        rows: insider.rows.filter((row) => row && typeof row === 'object').slice(0, 500),
        at: insider.at,
        from: typeof insider.from === 'string' ? insider.from : '',
        to: typeof insider.to === 'string' ? insider.to : '',
      };
    }
  }
  return out;
}

function readCache() {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    return sanitizeCache(raw ? JSON.parse(raw) : null);
  } catch (error) {
    return sanitizeCache(null);
  }
}

function writeCache(cache) {
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
    return true;
  } catch (error) {
    return false; // stocare plină sau indisponibilă: datele rămân doar în memorie
  }
}

function clearStoredCache() {
  try {
    window.localStorage.removeItem(CACHE_KEY);
  } catch (error) {
    // Stocarea locală nu este disponibilă: nu avem ce șterge.
  }
}

/** Data de azi la New York, ca text YYYY-MM-DD, pentru parametrii from/to ai Finnhub. */
function nyIsoDate(ms) {
  return new Date(nyDayIndex(ms) * DAY).toISOString().slice(0, 10);
}

/* ────────────────────────────────────────────────────────────────────────────
 * 10. GENERATORUL DE ALERTE NOI (SEC FORM 4 / CONGRES / WHALES)
 * ──────────────────────────────────────────────────────────────────────────── */

/** Entitățile unice care au cumpărat un simbol (semnale principale + co-cumpărători). */
function actorIdsOn(signals, symbol) {
  const ids = new Set();
  for (const signal of signals) {
    if (signal.symbol !== symbol) continue;
    ids.add(signal.actor.id);
    for (const coBuyer of signal.coBuyers || []) ids.add(coBuyer.actor.id);
  }
  return ids;
}

/**
 * Creează o alertă simulată, raportată „acum”, pe unul dintre simbolurile XTB urmărite.
 * `symbols` restrânge alegerea la simbolurile care au preț (în modul Live: cotație Finnhub).
 */
function generateAlert({ prices, signals, now, seq, symbols = SYMBOLS }) {
  const kind = pickWeighted([
    ['insider', 0.45],
    ['congress', 0.35],
    ['whale', 0.2],
  ]);
  const actor = pick(Object.values(ACTORS).filter((candidate) => candidate.kind === kind));
  const pool = symbols.length ? symbols : SYMBOLS;
  const unused = pool.filter((symbol) => !actorIdsOn(signals, symbol).has(actor.id));
  const symbol = pick(unused.length ? unused : pool);
  const price = prices[symbol] ? prices[symbol].price : UNIVERSE[symbol].anchor;
  let delta;
  let source;
  let tradedAt;
  let valueUsd;
  let valueRange = null;
  let note;
  if (kind === 'insider') {
    delta = rand(-0.035, 0.05);
    source = 'SEC Form 4 (cod P)';
    tradedAt = now - randInt(1, 2) * DAY;
    valueUsd = randInt(25, 500) * 10000;
    note = 'Cumpărare pe piață deschisă (cod P), raportată în termenul legal de 2 zile lucrătoare.';
  } else if (kind === 'congress') {
    delta = rand(-0.04, 0.19);
    const lagDays = randInt(12, 44);
    source = 'STOCK Act (PTR)';
    tradedAt = now - lagDays * DAY;
    valueRange = pick(CONGRESS_RANGES);
    valueUsd = (valueRange[0] + valueRange[1]) / 2;
    note = `Raport periodic depus la ${ro(lagDays, 'zi', 'zile')} după execuție; valoarea este declarată ca interval.`;
  } else {
    delta = rand(-0.03, 0.065);
    source = 'Bloc instituțional';
    tradedAt = now - randInt(2, 6) * HOUR;
    valueUsd = randInt(8, 120) * 1e6;
    note = 'Print de bloc peste media volumului instituțional, executat la un singur preț.';
  }
  return {
    id: `sim-${now.toString(36)}-${seq}`,
    symbol,
    actor,
    source,
    whalePrice: round2(price / (1 + delta)),
    filedAt: now,
    tradedAt,
    valueUsd,
    valueRange,
    note,
    coBuyers: [],
    createdAt: now,
    simulated: true,
  };
}

/* ────────────────────────────────────────────────────────────────────────────
 * 11. RADARUL DE CONFLUENȚĂ
 * ──────────────────────────────────────────────────────────────────────────── */

/** Compară două semnale: întâi cele care trec anti-chase, apoi scorul, apoi discountul. */
function isStronger(candidate, current, evaluations) {
  const a = evaluations[candidate.id];
  const b = evaluations[current.id];
  if (a.late !== b.late) return !a.late;
  if (a.score !== b.score) return a.score > b.score;
  return a.delta < b.delta;
}

/** Cel mai puternic semnal care trece filtrul anti-chase (sau null). */
function pickBest(signals, evaluations) {
  let best = null;
  for (const signal of signals) {
    if (evaluations[signal.id].late) continue;
    if (!best || isStronger(signal, best, evaluations)) best = signal;
  }
  return best;
}

/**
 * Grupează cumpărările din ultimele 30 de zile pe simbol și numără entitățile unice (confluența).
 * Semnalele mai vechi rămân în feed, dar nu mai contează pentru confluență.
 */
function buildClusters(signals, evaluations, now) {
  const map = new Map();
  const recent = (days) => days <= CLUSTER_WINDOW_DAYS;
  const add = (symbol, actor, filedAt, valueUsd) => {
    if (!map.has(symbol)) map.set(symbol, { symbol, actors: new Map(), totalUsd: 0, signals: [] });
    const cluster = map.get(symbol);
    const existing = cluster.actors.get(actor.id);
    if (existing) {
      existing.filedAt = Math.max(existing.filedAt, filedAt);
      existing.valueUsd += valueUsd;
    } else {
      cluster.actors.set(actor.id, { actor, filedAt, valueUsd });
    }
    cluster.totalUsd += valueUsd;
  };
  for (const signal of signals) {
    if (!recent(signalAgeDays(signal, now))) continue;
    add(signal.symbol, signal.actor, signal.filedAt, signal.valueUsd);
    for (const coBuyer of signal.coBuyers || []) {
      if (recent(Math.max(0, (now - coBuyer.filedAt) / DAY))) add(signal.symbol, coBuyer.actor, coBuyer.filedAt, coBuyer.valueUsd);
    }
    map.get(signal.symbol).signals.push(signal);
  }
  return Array.from(map.values())
    .map((cluster) => {
      const actors = Array.from(cluster.actors.values()).sort((a, b) => b.filedAt - a.filedAt);
      const best = cluster.signals.reduce(
        (winner, signal) => (!winner || isStronger(signal, winner, evaluations) ? signal : winner),
        null,
      );
      return { symbol: cluster.symbol, actors, count: actors.length, totalUsd: cluster.totalUsd, signals: cluster.signals, best };
    })
    .sort((a, b) => b.count - a.count || b.totalUsd - a.totalUsd);
}

/* ────────────────────────────────────────────────────────────────────────────
 * 12. TICHETUL XTB: VALORI IMPLICITE, TEXT DE COPIAT, CLIPBOARD
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Tipul de ordin propus la deschiderea tichetului:
 *   sub prețul balenei           → Market (cumperi mai ieftin decât balena)
 *   între 0% și +15% peste balenă → Buy Limit la jumătatea distanței până la prețul balenei
 *   DO NOT CHASE                  → Buy Limit la prețul balenei sau cu 2% sub piață (Market blocat)
 */
function defaultOrder(signal, evaluation, price) {
  if (evaluation.late) return { type: 'limit', limit: Math.min(signal.whalePrice, round2(price * 0.98)) };
  if (evaluation.delta <= 0) return { type: 'market', limit: price };
  return { type: 'limit', limit: round2((price + signal.whalePrice) / 2) };
}

/** Identificator lizibil de tichet: WDX-20261208-0001 (data locală). */
function makeTicketId(date, sequence) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `WDX-${year}${month}${day}-${String(sequence).padStart(4, '0')}`;
}

/** Textul complet al tichetului, gata de lipit lângă formularul de ordin din xStation 5. */
function ticketText(ticket) {
  const lines = [`WHALEDESK X  |  Tichet ${ticket.ticketId}`];
  if (ticket.simulated) {
    lines.push('ATENȚIE: SIMULARE. Semnal generat local, fără o tranzacție reală în spate; nu-l trata ca semnal de piață.');
  }
  lines.push(
    `Instrument: ${ticket.symbol} (${ticket.company})`,
    'Direcție: BUY (cumpărare)',
    `Tip ordin: ${ticket.orderType === 'limit' ? 'BUY LIMIT' : 'MARKET'}`,
    `Preț intrare: ${plain(ticket.entry, 2)} USD${ticket.orderType === 'market' ? ' (ultimul preț la generare)' : ''}`,
  );
  if (ticket.orderType === 'limit') {
    lines.push(`Valabilitate: ${ticket.expiry === 'gtc' ? 'până la anulare (GTC)' : 'doar sesiunea curentă'}`);
  }
  lines.push(`Volum: ${plain(ticket.qty, 4)} acțiuni (fracționat); acțiuni întregi: ${ticket.whole}`);
  lines.push(
    `Valoare poziție: ${plain(ticket.valueUsd, 2)} USD${ticket.currency === 'EUR' ? ` (≈ ${plain(ticket.valueAcc, 2)} EUR)` : ''}`,
  );
  lines.push(`Stop Loss: ${plain(ticket.sl, 2)} USD (−8%)`);
  lines.push(`Take Profit: ${plain(ticket.tp, 2)} USD (+22%)`);
  lines.push(
    `Risc la SL: ${plain(ticket.riskAcc, 2)} ${ticket.currency}  |  Profit la TP: ${plain(ticket.rewardAcc, 2)} ${ticket.currency}  |  R:R 1:${plain(REWARD_RISK, 2)}`,
  );
  lines.push(
    `Semnal: ${ticket.actorName}, ${ticket.source}, AI Accuracy ${ticket.score}/100${ticket.late ? ', DO NOT CHASE (Late)' : ''}`,
  );
  if (ticket.dataLine) lines.push(ticket.dataLine);
  lines.push(`Generat: ${stampLabel(ticket.openedAt)}`);
  return lines.join('\n');
}

/** Copiază text: întâi API-ul modern, apoi metoda clasică; întoarce true la succes. */
async function copyText(text) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (error) {
    // Browserul sau cadrul în care rulează pagina a refuzat; încercăm metoda clasică mai jos.
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '0';
    area.style.left = '0';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.focus();
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch (error) {
    return false;
  }
}

/** Selectează conținutul unui element, ca utilizatorul să poată apăsa Ctrl+C. */
function selectNodeText(node) {
  if (!node) return;
  try {
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  } catch (error) {
    // Selecția nu este disponibilă; textul rămâne vizibil pentru selectare manuală.
  }
}

/** Ține focusul de la tastatură în interiorul dialogului deschis. */
function trapFocus(event, container) {
  if (!container) return;
  const selector =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const focusable = Array.from(container.querySelectorAll(selector)).filter((node) => node.offsetParent !== null);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement;
  if (!focusable.includes(active)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  } else if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

/* ────────────────────────────────────────────────────────────────────────────
 * 13. CEASUL BURSEI NEW YORK
 * ──────────────────────────────────────────────────────────────────────────── */

let etFormatter = null;
try {
  etFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
} catch (error) {
  etFormatter = null; // browser fără fusuri orare: folosim ora locală
}

/** Starea sesiunii NYSE (fără sărbătorile legale): pre-market, deschis, after-hours, închis. */
function nyseStatus(date) {
  let weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][date.getDay()];
  let hour = date.getHours();
  let minute = date.getMinutes();
  let second = date.getSeconds();
  if (etFormatter) {
    const parts = {};
    for (const part of etFormatter.formatToParts(date)) parts[part.type] = part.value;
    weekday = parts.weekday;
    hour = Number(parts.hour) % 24;
    minute = Number(parts.minute);
    second = Number(parts.second);
  }
  const minutes = hour * 60 + minute;
  const weekend = weekday === 'Sat' || weekday === 'Sun';
  let state = 'closed';
  let label = 'închis';
  if (!weekend && minutes >= 570 && minutes < 960) {
    state = 'open';
    label = 'deschis';
  } else if (!weekend && minutes >= 240 && minutes < 570) {
    state = 'pre';
    label = 'pre-market';
  } else if (!weekend && minutes >= 960 && minutes < 1200) {
    state = 'post';
    label = 'after-hours';
  }
  const pad = (value) => String(value).padStart(2, '0');
  return { state, label, time: `${pad(hour)}:${pad(minute)}:${pad(second)}` };
}

let etDateFormatter = null;
try {
  etDateFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
} catch (error) {
  etDateFormatter = null; // browser fără fusuri orare: folosim data locală
}

/**
 * Ziua calendaristică din New York pentru un moment dat, ca număr de zile de la 1 ianuarie 1970.
 * Vârsta unei depuneri Form 4 se numără în zile ale bursei americane, nu ale fusului local.
 */
function nyDayIndex(ms) {
  const date = new Date(ms);
  if (etDateFormatter) {
    const parts = {};
    for (const part of etDateFormatter.formatToParts(date)) parts[part.type] = part.value;
    return Math.round(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / DAY);
  }
  return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY);
}

/* ────────────────────────────────────────────────────────────────────────────
 * 14. PREFERINȚE LOCALE, RELOAD LA CALD ȘI HOOK-URI
 * ──────────────────────────────────────────────────────────────────────────── */

/** Citește preferințele salvate (capital, monedă, risc, filtre); null dacă nu există. */
function readStorage() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    return null;
  }
}

/** Salvează preferințele; aplicația funcționează și dacă stocarea locală lipsește. */
function writeStorage(value) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch (error) {
    // Stocarea locală nu este disponibilă în acest browser: nu salvăm nimic.
  }
}

/** Verifică un semnal venit din starea salvată înainte să-l folosim. */
function isValidSignal(signal) {
  return Boolean(
    signal &&
      typeof signal === 'object' &&
      typeof signal.id === 'string' &&
      UNIVERSE[signal.symbol] &&
      signal.actor &&
      KIND_META[signal.actor.kind] &&
      Number.isFinite(signal.whalePrice) &&
      Number.isFinite(signal.filedAt),
  );
}

/**
 * Setările salvate: sursa datelor (live sau demo), cheia Finnhub și cursul EUR/USD manual.
 * Valorile lipsă sau stricate revin la cele implicite.
 */
function sanitizeSettings(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  return {
    source: data.source === 'live' || data.source === 'demo' ? data.source : DEFAULT_SETTINGS.source,
    apiKey: typeof data.apiKey === 'string' ? data.apiKey.trim().slice(0, 128) : DEFAULT_SETTINGS.apiKey,
    fxRate: typeof data.fxRate === 'string' && data.fxRate.trim() ? data.fxRate.trim().slice(0, 16) : DEFAULT_SETTINGS.fxRate,
  };
}

/** Cursul EUR/USD introdus manual, dacă e plauzibil; altfel cel de referință. */
function manualFx(settings) {
  const value = parseNumber(settings.fxRate);
  return value >= 0.5 && value <= 2.5 ? value : FX_ANCHOR;
}

/** Păstrează doar câmpurile valide din starea primită la reîncărcarea paginii. */
function sanitizeInitial(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  if (data.config && typeof data.config === 'object') out.config = data.config;
  if (data.filters && typeof data.filters === 'object') out.filters = data.filters;
  if (typeof data.sort === 'string') out.sort = data.sort;
  if (data.settings && typeof data.settings === 'object') out.settings = data.settings;
  if (Array.isArray(data.liveSims) && data.liveSims.every(isValidSignal)) out.liveSims = data.liveSims.slice(0, MAX_SIGNALS);
  if (Array.isArray(data.signals) && data.signals.length && data.signals.every(isValidSignal)) out.signals = data.signals;
  if (data.prices && SYMBOLS.every((symbol) => data.prices[symbol] && Number.isFinite(data.prices[symbol].price))) {
    out.prices = data.prices;
  }
  if (Number.isFinite(data.fx)) out.fx = data.fx;
  if (typeof data.live === 'boolean') out.live = data.live;
  if (Array.isArray(data.log)) out.log = data.log.slice(0, MAX_LOG);
  if (Number.isFinite(data.seq)) out.seq = data.seq;
  if (Number.isFinite(data.ticketSeq)) out.ticketSeq = data.ticketSeq;
  return out;
}

/** setInterval declarativ; delay = null oprește intervalul. */
function useInterval(callback, delay) {
  const saved = useRef(callback);
  useEffect(() => {
    saved.current = callback;
  }, [callback]);
  useEffect(() => {
    if (delay === null || delay === undefined) return undefined;
    const id = window.setInterval(() => saved.current(), delay);
    return () => window.clearInterval(id);
  }, [delay]);
}

/** Lățimea reală a unui element, urmărită cu ResizeObserver (pentru SVG la mărimea reală). */
function useElementWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    setWidth(Math.round(node.getBoundingClientRect().width));
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/** Respectă setarea sistemului „reduce motion”. */
function usePrefersReducedMotion() {
  const query = '(prefers-reduced-motion: reduce)';
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : false,
  );
  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const media = window.matchMedia(query);
    const onChange = () => setReduced(media.matches);
    if (media.addEventListener) media.addEventListener('change', onChange);
    else media.addListener(onChange);
    return () => {
      if (media.removeEventListener) media.removeEventListener('change', onChange);
      else media.removeListener(onChange);
    };
  }, []);
  return reduced;
}

/** Starea conexiunii cu Finnhub, așa cum o citește interfața. */
const INITIAL_NET = {
  authFailed: false, // 401: cheia a fost respinsă; nu mai trimitem nimic până la o cheie nouă sau o reîncercare
  authReason: null, // 'rejected' (Finnhub a respins cheia) sau 'server-key' (pe server lipsește FINNHUB_API_KEY)
  blocked: false, // politica CSP a paginii blochează finnhub.io (previzualizarea Claude)
  pausedUntil: 0, // 429: pauză până la acest moment
  forbidden: {}, // 403 pe un endpoint: { quote: true } sau { insider: true }
  offline: false, // ultima cerere a eșuat la rețea și n-a reușit nimic de atunci
  lastOkAt: 0, // ultimul răspuns bun
  lastError: null, // { kind, at, status }
  empty: {}, // simboluri pentru care Finnhub nu are cotație (c = 0)
};

/**
 * Ține la zi cotațiile și tranzacțiile Form 4:
 *   pornește din cache-ul local, deci datele apar instant, chiar fără rețea;
 *   cere doar ce a expirat: cotațiile la 30 s, tranzacțiile Form 4 la 30 de minute;
 *   respectă limita de cereri (cel mult 50 pe minut și 3 simultan);
 *   la 429 face pauză 65 s, la 401 se oprește până la o cheie nouă,
 *   la erori de rețea reîncearcă la 15 s, 30 s, 60 s… cel mult 5 minute;
 *   nu cere nimic cât timp pagina e ascunsă sau utilizatorul a pus pauză.
 * Orice eșec lasă pe ecran ultimele date bune: interfața arată doar de când sunt.
 * Cu `proxy` (build-ul Vercel, fără cheie personală) cererile merg la funcția serverless,
 * care adaugă cheia de pe server; limitele și pauzele rămân aceleași.
 */
function useFinnhub({ enabled, apiKey, proxy, paused, onEvent }) {
  const [cache, setCache] = useState(readCache);
  const [net, setNet] = useState(INITIAL_NET);
  const cacheRef = useRef(cache);
  const netRef = useRef(net);
  const gateRef = useRef(null);
  if (gateRef.current === null) gateRef.current = createRateGate(RATE_BUDGET_PER_MIN, 60000);
  const jobsRef = useRef({});
  // La pornire, cotațiile salvate se cer din nou imediat: pagina arată „live” doar ce a primit acum.
  const forceRef = useRef(null);
  if (forceRef.current === null) forceRef.current = new Set(BASE_SYMBOLS.map((base) => `quote:${base}`));
  const pumpRef = useRef(() => {});
  const eventRef = useRef(onEvent);
  const keyRef = useRef(apiKey);
  // Rețea căzută: o singură așteptare pentru toate cererile (15 s, 30 s, 60 s… cel mult 5 minute).
  const offlineRef = useRef({ until: 0, failures: 0 });
  // În build-ul artifact, accesul la finnhub.io se verifică întâi fără cheie: dacă politica CSP
  // a paginii blochează cererea, cheia nu apare nici în consolă, nici într-un raport CSP.
  const probeRef = useRef({ ok: !IS_ARTIFACT, pending: null });

  useEffect(() => {
    eventRef.current = onEvent;
  }, [onEvent]);

  const emit = useCallback((type, detail) => {
    if (eventRef.current) eventRef.current(type, detail || {});
  }, []);

  const patchNet = useCallback((patch) => {
    netRef.current = { ...netRef.current, ...patch };
    setNet(netRef.current);
  }, []);

  const commit = useCallback((update) => {
    cacheRef.current = update(cacheRef.current);
    setCache(cacheRef.current);
    writeCache(cacheRef.current);
  }, []);

  /** Verifică, fără cheie, că pagina poate contacta finnhub.io: orice răspuns HTTP (de obicei 401) ajunge. */
  const ensureReachable = useCallback(() => {
    const probe = probeRef.current;
    if (probe.ok) return Promise.resolve({ ok: true });
    if (!probe.pending) {
      probe.pending = finnhubGet('/quote', { symbol: BASE_SYMBOLS[0] }, '').then((result) => {
        probe.pending = null;
        const reached = result.ok || ['auth', 'rate', 'forbidden', 'http', 'bad-data'].indexOf(result.kind) >= 0;
        if (reached) probe.ok = true;
        return reached ? { ok: true } : result;
      });
    }
    return probe.pending;
  }, []);

  /** O cerere eșuată la rețea (sau expirată): datele salvate rămân, iar reîncercarea așteaptă tot mai mult. */
  const markOffline = useCallback(
    (result) => {
      const at = Date.now();
      const offline = offlineRef.current;
      if (at < offline.until) return; // cererile pornite deodată eșuează împreună: le numărăm o singură dată
      offline.failures += 1;
      offline.until = at + Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (offline.failures - 1));
      if (!netRef.current.offline) emit('offline', { kind: result.kind });
      patchNet({ offline: true, lastError: { kind: result.kind, at, status: result.status } });
    },
    [emit, patchNet],
  );

  // O cheie nouă primește o șansă curată: uităm refuzurile și pauzele de reîncercare ale celei vechi.
  useEffect(() => {
    if (keyRef.current === apiKey) return;
    keyRef.current = apiKey;
    jobsRef.current = {};
    patchNet({ authFailed: false, authReason: null, forbidden: {}, offline: false, lastError: null });
  }, [apiKey, patchNet]);

  // Politica CSP a paginii (de exemplu în previzualizarea Claude) blochează finnhub.io: o recunoaștem.
  useEffect(() => {
    if (!enabled || typeof document === 'undefined') return undefined;
    const onViolation = (event) => {
      if (String(event.blockedURI || '').indexOf(FINNHUB_ORIGIN) !== 0) return;
      if (!netRef.current.blocked) emit('blocked');
      patchNet({ blocked: true, lastError: { kind: 'blocked', at: Date.now() } });
    };
    document.addEventListener('securitypolicyviolation', onViolation);
    return () => document.removeEventListener('securitypolicyviolation', onViolation);
  }, [enabled, emit, patchNet]);

  // Bucla de cereri: la fiecare secundă verifică ce a expirat și trimite cât permite limita.
  useEffect(() => {
    if (!enabled || !(apiKey || proxy)) return undefined;
    let alive = true;
    const controller = new AbortController();
    const jobs = jobsRef.current;
    const jobFor = (kind, base) => {
      const id = `${kind}:${base}`;
      if (!jobs[id]) jobs[id] = { inFlight: false, retryAt: 0, failures: 0 };
      return jobs[id];
    };

    const dueItems = (now) => {
      const items = [];
      const current = cacheRef.current;
      const { forbidden } = netRef.current;
      const scan = (kind, store, ttl) => {
        for (const base of BASE_SYMBOLS) {
          const job = jobFor(kind, base);
          const entry = store[base];
          const stale = !entry || entry.at > now || now - entry.at >= ttl || forceRef.current.has(`${kind}:${base}`);
          if (stale && !job.inFlight && now >= job.retryAt) items.push({ kind, base });
        }
      };
      if (!forbidden.quote) scan('quote', current.quotes, QUOTE_REFRESH_MS);
      if (!forbidden.insider) scan('insider', current.insiders, INSIDER_REFRESH_MS);
      return items;
    };

    const fail = (job, result) => {
      if (result.kind === 'network' || result.kind === 'timeout') {
        markOffline(result);
        return;
      }
      // Eroare legată de o singură cerere (5xx, răspuns stricat): doar ea așteaptă, tot mai mult.
      const at = Date.now();
      job.failures += 1;
      job.retryAt = at + Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (job.failures - 1));
      emit('error', { kind: result.kind, status: result.status });
      patchNet({ lastError: { kind: result.kind, at, status: result.status } });
    };

    const handle = (item, result, range) => {
      const job = jobFor(item.kind, item.base);
      const at = Date.now();
      if (result.ok) {
        if (item.kind === 'quote') {
          const q = parseQuote(result.data);
          if (q) {
            commit((current) => {
              const before = current.quotes[item.base];
              return { ...current, quotes: { ...current.quotes, [item.base]: { q, at, prev: before ? before.q.c : NaN } } };
            });
            job.retryAt = 0;
            if (netRef.current.empty[item.base]) {
              const empty = { ...netRef.current.empty };
              delete empty[item.base];
              patchNet({ empty });
            }
          } else {
            job.retryAt = at + EMPTY_QUOTE_RETRY_MS;
            patchNet({ empty: { ...netRef.current.empty, [item.base]: true } });
          }
        } else {
          const payload = result.data;
          if (!payload || typeof payload !== 'object' || !Array.isArray(payload.data)) {
            fail(job, { kind: 'bad-data', status: result.status });
            return;
          }
          commit((current) => ({
            ...current,
            insiders: { ...current.insiders, [item.base]: { rows: trimInsiderRows(payload.data), at, from: range.from, to: range.to } },
          }));
          job.retryAt = 0;
        }
        job.failures = 0;
        offlineRef.current = { until: 0, failures: 0 };
        const state = netRef.current;
        const first = state.lastOkAt === 0;
        const recovering = first || state.offline || (state.lastError && state.lastError.kind === 'rate');
        patchNet({ lastOkAt: at, offline: false, lastError: null });
        if (recovering) emit('online', { first });
        return;
      }
      if (result.kind === 'rate') {
        const already = at < netRef.current.pausedUntil;
        patchNet({ pausedUntil: at + RATE_PAUSE_MS, lastError: { kind: 'rate', at, status: 429 } });
        if (!already) emit('rate', { until: at + RATE_PAUSE_MS });
        return;
      }
      if (result.kind === 'auth' || result.kind === 'server-key') {
        const reason = result.kind === 'auth' ? 'rejected' : 'server-key';
        if (!netRef.current.authFailed) emit(result.kind, { viaProxy: Boolean(proxy) });
        patchNet({ authFailed: true, authReason: reason, lastError: { kind: result.kind, at, status: result.status } });
        return;
      }
      if (result.kind === 'forbidden') {
        if (!netRef.current.forbidden[item.kind]) emit('forbidden', { endpoint: item.kind });
        patchNet({ forbidden: { ...netRef.current.forbidden, [item.kind]: true }, lastError: { kind: 'forbidden', at, status: 403 } });
        return;
      }
      fail(job, result);
    };

    const run = async (item) => {
      const job = jobFor(item.kind, item.base);
      job.inFlight = true;
      forceRef.current.delete(`${item.kind}:${item.base}`);
      const started = Date.now();
      let range = null;
      let result;
      if (item.kind === 'quote') {
        result = await finnhubGet('/quote', { symbol: item.base }, apiKey, { signal: controller.signal, proxy });
      } else {
        range = { from: nyIsoDate(started - INSIDER_LOOKBACK_DAYS * DAY), to: nyIsoDate(started) };
        result = await finnhubGet(
          '/stock/insider-transactions',
          { symbol: item.base, from: range.from, to: range.to },
          apiKey,
          { signal: controller.signal, proxy },
        );
      }
      job.inFlight = false;
      if (!alive || result.kind === 'aborted') return;
      handle(item, result, range);
    };

    const pump = () => {
      if (!alive || paused) return;
      const state = netRef.current;
      if (state.authFailed || state.blocked) return;
      const now = Date.now();
      if (now < state.pausedUntil || now < offlineRef.current.until) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (!probeRef.current.ok) {
        // Întâi accesul, fără cheie; cererile cu cheie pornesc doar după un răspuns HTTP.
        if (probeRef.current.pending || !gateRef.current.canSend(now)) return;
        gateRef.current.record(now);
        ensureReachable().then((result) => {
          if (!alive) return;
          if (result.ok) pump();
          else if (result.kind !== 'aborted') markOffline(result);
        });
        return;
      }
      // Până la primul răspuns bun (și cât timp rețeaua e căzută) trimitem câte o singură cerere:
      // o cheie respinsă sau o rețea blocată costă astfel o cerere, nu trei.
      const limit = state.lastOkAt === 0 || state.offline ? 1 : MAX_IN_FLIGHT;
      let inFlight = Object.keys(jobs).filter((id) => jobs[id].inFlight).length;
      for (const item of dueItems(now)) {
        if (inFlight >= limit || !gateRef.current.canSend(now)) break;
        gateRef.current.record(now);
        inFlight += 1;
        run(item);
      }
    };

    pumpRef.current = pump;
    pump();
    const timer = window.setInterval(pump, 1000);
    document.addEventListener('visibilitychange', pump);
    return () => {
      alive = false;
      pumpRef.current = () => {};
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', pump);
    };
  }, [enabled, apiKey, proxy, paused, emit, patchNet, commit, ensureReachable, markOffline]);

  /** Cere imediat tot (în limita de cereri) și dă cheii încă o șansă după un refuz. */
  const refreshNow = useCallback(() => {
    for (const base of BASE_SYMBOLS) {
      forceRef.current.add(`quote:${base}`);
      forceRef.current.add(`insider:${base}`);
    }
    for (const job of Object.values(jobsRef.current)) {
      job.retryAt = 0;
      job.failures = 0;
    }
    offlineRef.current = { until: 0, failures: 0 };
    patchNet({ authFailed: false, authReason: null, offline: false });
    pumpRef.current();
  }, [patchNet]);

  /**
   * Verifică o cheie cu o singură cerere /quote, fără s-o salveze.
   * În build-ul Vercel, cu câmpul gol, verifică cheia de pe server, prin proxy.
   */
  const testKey = useCallback(
    async (key) => {
      const now = Date.now();
      if (now < netRef.current.pausedUntil) return { ok: false, kind: 'rate' };
      if (!gateRef.current.canSend(now)) return { ok: false, kind: 'budget', retryAt: gateRef.current.nextFreeAt(now) };
      gateRef.current.record(now);
      const reach = await ensureReachable();
      if (!reach.ok) return reach; // finnhub.io nu e accesibil de aici: cheia nu pleacă nicăieri
      const route = dataRoute({ apiKey: key });
      const result = await finnhubGet('/quote', { symbol: 'NVDA' }, key, { proxy: route.proxy });
      if (result.kind === 'rate') patchNet({ pausedUntil: Date.now() + RATE_PAUSE_MS, lastError: { kind: 'rate', at: Date.now(), status: 429 } });
      if (!result.ok) return { ...result, viaProxy: route.viaProxy };
      const q = parseQuote(result.data);
      return q ? { ok: true, price: q.c, viaProxy: route.viaProxy } : { ok: false, kind: 'bad-data', viaProxy: route.viaProxy };
    },
    [patchNet, ensureReachable],
  );

  /** Șterge datele salvate local și le cere din nou. */
  const clearCache = useCallback(() => {
    clearStoredCache();
    cacheRef.current = { quotes: {}, insiders: {} };
    setCache(cacheRef.current);
    patchNet({ empty: {} });
    pumpRef.current();
  }, [patchNet]);

  /** Câte cereri a trimis aplicația în ultimul minut. */
  const callsLastMinute = useCallback(() => gateRef.current.used(Date.now()), []);

  return { cache, net, refreshNow, testKey, clearCache, callsLastMinute };
}

/**
 * Starea datelor într-o singură etichetă, pentru bara de sus și banda de mesaje:
 * ce sursă e activă, dacă datele sunt live sau salvate și de când.
 */
function describeData({ liveMode, settings, net, cache, now, running, viaProxy = false }) {
  if (!liveMode) {
    return { kind: 'demo', tone: 'neutral', label: 'Demo · date simulate', savedAt: 0 };
  }
  let savedAt = 0;
  let oldest = Infinity;
  let count = 0;
  for (const base of BASE_SYMBOLS) {
    const entry = cache.quotes[base];
    if (!entry) continue;
    count += 1;
    savedAt = Math.max(savedAt, entry.at);
    oldest = Math.min(oldest, entry.at);
  }
  const insiders = BASE_SYMBOLS.filter((base) => cache.insiders[base]).length;
  const base = { savedAt, quotes: count, insiders, oldest: Number.isFinite(oldest) ? oldest : 0, viaProxy };
  const saved = count > 0 ? ' · date salvate' : '';
  if (!settings.apiKey && !viaProxy) return { ...base, kind: 'no-key', tone: 'red', label: `Lipsește cheia Finnhub${saved}` };
  if (net.blocked) {
    return { ...base, kind: 'blocked', tone: 'red', label: `Finnhub blocat de ${IS_ARTIFACT ? 'previzualizare' : 'pagină'}${saved}` };
  }
  if (net.authFailed && net.authReason === 'server-key') {
    return { ...base, kind: 'server-key', tone: 'red', label: `Cheia Finnhub lipsește pe server${saved}` };
  }
  if (net.authFailed) {
    return { ...base, kind: 'auth', tone: 'red', label: `${viaProxy ? 'Cheia Finnhub de pe server e respinsă' : 'Cheie Finnhub respinsă'}${saved}` };
  }
  if (now < net.pausedUntil) {
    const seconds = Math.max(1, Math.ceil((net.pausedUntil - now) / 1000));
    return { ...base, kind: 'limited', tone: 'neutral', label: `Limită API atinsă · date salvate · reiau în ${seconds} s`, resumeIn: seconds };
  }
  if (!running) return { ...base, kind: 'paused', tone: 'neutral', label: `Pauză${saved}` };
  if (net.offline) return { ...base, kind: 'offline', tone: 'neutral', label: `Fără conexiune la Finnhub${saved}` };
  if (count === 0) return { ...base, kind: 'loading', tone: 'neutral', label: 'Se conectează la Finnhub…' };
  // „Live” doar după un răspuns bun primit în această sesiune și cât timp cotațiile sunt proaspete;
  // până atunci, datele de pe ecran vin din stocarea locală și sunt numite ca atare.
  if (net.lastOkAt === 0 || now - savedAt > STALE_QUOTE_MS) {
    return { ...base, kind: 'stale', tone: 'neutral', label: 'Finnhub · date salvate' };
  }
  return { ...base, kind: 'live', tone: 'emerald', label: 'Finnhub live' };
}

/* ────────────────────────────────────────────────────────────────────────────
 * 15. STILURI GLOBALE (culorile exacte ale brief-ului, fonturi, animații)
 * ──────────────────────────────────────────────────────────────────────────── */

const GLOBAL_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@400;500;600&display=swap');
html, body { background: #08090C; }
.wd-root { color-scheme: dark; min-height: 100vh; background: #08090C; color: #E2E8F0; font-family: 'Geist', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; font-size: 14px; line-height: 1.5; -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; overflow-x: clip; }
:where(.wd-root) *, :where(.wd-root) ::before, :where(.wd-root) ::after { border-color: #1F242D; }
:where(.wd-root) :focus-visible { outline: 2px solid #10B981; outline-offset: 2px; }
.wd-root ::selection { background: rgba(16, 185, 129, 0.35); color: #FFFFFF; }
.wd-mono { font-family: 'Geist Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace; font-variant-numeric: tabular-nums; }
.wd-balance { text-wrap: balance; }
.wd-topbar { background: rgba(8, 9, 12, 0.86); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); }
.wd-deck { background: #0B0D11; }
.wd-panel { background: #111318; border: 1px solid #1F242D; }
.wd-raised { background: #161A21; }
.wd-sunken { background: #0C0E12; }
.wd-seg { background: #0C0E12; border: 1px solid #1F242D; }
.wd-divide > * + * { border-top: 1px solid #1F242D; }
.wd-input { background: #0C0E12; border: 1px solid #2B323D; color: #F1F5F9; font-size: 16px; }
.wd-input:hover { border-color: #3A4452; }
.wd-input:focus { outline: none; border-color: #10B981; box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.2); }
.wd-input[aria-invalid="true"] { border-color: #EF4444; }
.wd-input::-webkit-outer-spin-button, .wd-input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
.wd-input[type="number"] { -moz-appearance: textfield; appearance: textfield; }
.wd-dot { box-shadow: 0 0 0 2px #111318; transition: left 0.45s ease-out; }
.wd-scroll { scrollbar-width: thin; scrollbar-color: #2B323D transparent; }
.wd-scroll::-webkit-scrollbar { width: 8px; height: 8px; }
.wd-scroll::-webkit-scrollbar-thumb { background: #2B323D; border-radius: 8px; }
.wd-feed { container-type: inline-size; container-name: feed; }
.wd-row { display: grid; gap: 14px 20px; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "id sc" "px px" "foot foot" "detail detail"; }
.wd-a-id { grid-area: id; }
.wd-a-px { grid-area: px; }
.wd-a-sc { grid-area: sc; align-self: start; }
.wd-a-foot { grid-area: foot; }
.wd-a-detail { grid-area: detail; }
.wd-cta { width: 100%; }
@container feed (min-width: 600px) {
  .wd-row { grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr) 112px; grid-template-areas: "id px sc" "foot foot foot" "detail detail detail"; }
  .wd-cta { width: auto; margin-left: auto; }
  .wd-detail-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
}
@container feed (min-width: 900px) {
  .wd-row { grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr) 120px; column-gap: 28px; }
}
.wd-blip { transition: transform 0.7s cubic-bezier(0.2, 0.8, 0.2, 1); cursor: pointer; outline: none; }
.wd-blip:focus-visible .wd-hit { stroke: #10B981; stroke-width: 2px; }
.wd-sweep { animation: wd-spin 8s linear infinite; }
.wd-arrive { animation: wd-arrive 4s ease-out, wd-drop 0.35s ease-out; }
.wd-ping { animation: wd-ping 1.8s ease-out; }
.wd-toast { animation: wd-rise 0.22s ease-out both; }
.wd-modal { animation: wd-pop 0.2s ease-out both; }
@keyframes wd-spin { to { transform: rotate(360deg); } }
@keyframes wd-arrive { from { background-color: rgba(16, 185, 129, 0.16); } to { background-color: rgba(16, 185, 129, 0); } }
@keyframes wd-drop { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: none; } }
@keyframes wd-ping { from { box-shadow: inset 0 0 0 2px rgba(245, 158, 11, 0.9); } to { box-shadow: inset 0 0 0 2px rgba(245, 158, 11, 0); } }
@keyframes wd-rise { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@keyframes wd-pop { from { opacity: 0; transform: translateY(12px) scale(0.985); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) {
  .wd-sweep, .wd-arrive, .wd-ping, .wd-toast, .wd-modal { animation: none; }
  .wd-blip, .wd-dot { transition: none; }
}
`;

function GlobalStyles() {
  return <style>{GLOBAL_CSS}</style>;
}

/* ────────────────────────────────────────────────────────────────────────────
 * 16. COMPONENTE DE BAZĂ
 * ──────────────────────────────────────────────────────────────────────────── */

/** Semnul grafic WHALEDESK X: coada unei balene, în verde smarald. */
function BrandMark({ size = 32 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false" className="shrink-0">
      <rect x="0.5" y="0.5" width="31" height="31" rx="8" fill="#10B981" fillOpacity="0.1" stroke="#10B981" strokeOpacity="0.35" />
      <path
        d="M16 26C15.6 22.5 14.8 19.6 13 17.6C11 15.4 7.6 14.8 5.6 12.6C4.6 11.5 4.1 10 4.2 8.4C6.4 10.2 8.9 10.4 11.3 11.2C13.4 11.9 15 13.4 16 15.3C17 13.4 18.6 11.9 20.7 11.2C23.1 10.4 25.6 10.2 27.8 8.4C27.9 10 27.4 11.5 26.4 12.6C24.4 14.8 21 15.4 19 17.6C17.2 19.6 16.4 22.5 16 26Z"
        fill="#10B981"
      />
    </svg>
  );
}

/** Grup de butoane exclusive (radiogroup), navigabil cu săgețile. */
function Segmented({ label, labelledBy, value, options, onChange }) {
  const buttons = useRef([]);
  const activeIndex = options.findIndex((option) => option.value === value && !option.disabled);
  const focusIndex = activeIndex >= 0 ? activeIndex : options.findIndex((option) => !option.disabled);
  const onKeyDown = (event, index) => {
    const steps = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
    const step = steps[event.key];
    if (!step) return;
    event.preventDefault();
    let next = index;
    for (let i = 0; i < options.length; i += 1) {
      next = (next + step + options.length) % options.length;
      if (!options[next].disabled) break;
    }
    onChange(options[next].value);
    if (buttons.current[next]) buttons.current[next].focus();
  };
  return (
    <div
      role="radiogroup"
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      className="wd-seg inline-flex max-w-full flex-wrap gap-[3px] rounded-lg p-[3px]"
    >
      {options.map((option, index) => {
        const active = index === activeIndex;
        return (
          <button
            key={String(option.value)}
            ref={(node) => {
              buttons.current[index] = node;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={index === focusIndex ? 0 : -1}
            disabled={option.disabled}
            title={option.title}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={`h-9 min-w-[44px] whitespace-nowrap rounded-md px-3 text-[14px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              active ? 'bg-slate-100 text-slate-900' : 'text-slate-400 hover:bg-white/5 hover:text-slate-100'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** Comutator on/off accesibil. */
function Switch({ checked, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="inline-flex min-h-[44px] items-center gap-3 rounded-lg text-left"
    >
      <span
        className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border transition-colors ${
          checked ? 'border-emerald-500/60 bg-emerald-500/25' : 'border-slate-700 bg-white/5'
        }`}
      >
        <span
          className={`absolute top-[3px] h-4 w-4 rounded-full transition-transform ${
            checked ? 'translate-x-[22px] bg-emerald-400' : 'translate-x-[3px] bg-slate-400'
          }`}
        />
      </span>
      <span className="text-[14px] text-slate-200">{label}</span>
    </button>
  );
}

const TAG_TONES = {
  emerald: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300',
  gold: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  red: 'border-red-500/45 bg-red-500/10 text-red-300',
  neutral: 'border-slate-700 bg-white/[0.03] text-slate-300',
};

/** Etichetă de stare: culoarea vine mereu împreună cu o iconiță și un text. */
function Tag({ tone = 'neutral', icon: Icon, title, children }) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-[3px] text-[13px] font-medium leading-5 ${TAG_TONES[tone]}`}
    >
      {Icon ? <Icon size={14} strokeWidth={2} aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

/** Cifră-cheie: etichetă, valoare, context. */
function Stat({ label, value, sub }) {
  return (
    <div className="min-w-0">
      <dt className="text-[13px] text-slate-400">{label}</dt>
      <dd className="mt-0.5 whitespace-nowrap text-[18px] font-semibold text-slate-50">{value}</dd>
      {sub ? <dd className="whitespace-nowrap text-[13px] text-slate-400">{sub}</dd> : null}
    </div>
  );
}

/** Antetul unui panou lateral. */
function PanelHeader({ id, icon: Icon, iconClass, title, children, aside }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b px-4 py-3">
      <div className="min-w-0">
        <h2 id={id} className="flex items-center gap-2 text-[15px] font-semibold text-slate-50">
          <Icon size={16} className={iconClass} aria-hidden="true" />
          {title}
        </h2>
        {children ? <p className="mt-0.5 text-[13px] text-slate-400">{children}</p> : null}
      </div>
      {aside}
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * 17. ANTET: BARA DE SUS ȘI CONFIGURATORUL DE PORTOFOLIU XTB
 * ──────────────────────────────────────────────────────────────────────────── */

const DATA_DOTS = {
  emerald: 'bg-emerald-500',
  neutral: 'bg-slate-400',
  red: 'bg-red-500',
};

/** Eticheta de stare a datelor: sursa, prospețimea și, pentru datele salvate, ora lor. */
function DataStatus({ data, onOpen }) {
  const saved = data.savedAt && data.kind !== 'live' && data.kind !== 'demo' ? ` (${timeLabel(data.savedAt)})` : '';
  const Icon = data.kind === 'loading' ? LoaderCircle : data.kind === 'demo' ? FlaskConical : data.kind === 'live' ? Wifi : CloudOff;
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="data-status"
      data-kind={data.kind}
      title="Sursa și starea datelor; apasă pentru Setări"
      className="hidden h-10 max-w-[360px] items-center gap-2 rounded-lg border border-slate-800 px-3 text-[13px] text-slate-300 transition-colors hover:border-slate-600 hover:text-slate-100 md:inline-flex"
    >
      <span className={`h-2 w-2 shrink-0 rounded-full ${DATA_DOTS[data.tone]}`} aria-hidden="true" />
      <Icon size={14} className={`shrink-0 ${data.kind === 'loading' ? 'animate-spin' : ''}`} aria-hidden="true" />
      <span className="truncate">
        {data.label}
        {saved}
      </span>
    </button>
  );
}

function TopBar({ market, live, onToggleLive, sizing, currency, data, onOpenSettings }) {
  let dot = 'bg-slate-300';
  if (market.state === 'open') dot = 'bg-emerald-500';
  if (market.state === 'closed') dot = 'bg-slate-600';
  const demo = data.kind === 'demo';
  return (
    <header className="wd-topbar sticky top-0 z-30 border-b">
      <div className="mx-auto flex h-14 max-w-[1440px] items-center gap-3 px-4 lg:px-6">
        <BrandMark size={30} />
        <div className="min-w-0 leading-tight">
          <div className="whitespace-nowrap text-[15px] font-semibold tracking-tight text-slate-50">WHALEDESK X</div>
          <div className="hidden truncate text-[13px] text-slate-400 sm:block">Smart Money &amp; XTB Execution Copilot</div>
        </div>
        <div className="ml-auto flex items-center gap-2 sm:gap-4">
          {sizing.valid ? (
            <div className="hidden items-baseline gap-2 text-[13px] text-slate-400 xl:flex">
              Per poziție
              <span className="wd-mono text-[14px] font-medium text-slate-100">{money(sizing.value, currency)}</span>
            </div>
          ) : null}
          <DataStatus data={data} onOpen={onOpenSettings} />
          <div
            className="flex items-center gap-2 text-[13px] text-slate-400"
            title="Program regulat NYSE: 9:30–16:00 ET, de luni până vineri (fără sărbătorile legale)"
          >
            <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} aria-hidden="true" />
            <span className="hidden whitespace-nowrap lg:inline">NYSE {market.label}</span>
            <span className="wd-mono whitespace-nowrap text-slate-200">{market.time} ET</span>
          </div>
          <button
            type="button"
            onClick={onToggleLive}
            aria-pressed={live}
            aria-label={
              live
                ? `Prețuri live pornite; apasă pentru pauză${demo ? '' : ' (oprește cererile către Finnhub)'}`
                : 'Prețuri pe pauză; apasă pentru a reporni'
            }
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-700 px-3 text-[13px] font-medium text-slate-200 transition-colors hover:bg-white/5"
          >
            <span className={`h-2 w-2 rounded-full ${live ? 'bg-emerald-500' : 'bg-slate-500'}`} aria-hidden="true" />
            <span className="hidden sm:inline">{live ? 'Live' : 'Pauză'}</span>
            {live ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Setări"
            title="Setări: sursa datelor, cheia API Finnhub, cursul EUR/USD"
            className="relative grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-slate-700 text-slate-200 transition-colors hover:bg-white/5"
          >
            <Settings size={16} aria-hidden="true" />
            {data.tone === 'red' ? (
              <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-[#08090C]" aria-hidden="true" />
            ) : null}
          </button>
        </div>
      </div>
    </header>
  );
}

/**
 * Banda de sub bara de sus: apare doar când datele nu sunt live, ca să spună de ce
 * și ce se poate face. Limita de cereri și lipsa conexiunii sunt informații, nu erori:
 * aplicația lucrează mai departe cu datele salvate.
 */
function DataBanner({ data, onOpenSettings, onRetry, onUseDemo }) {
  const savedText = data.savedAt ? `ultimele date salvate (cotații de la ${timeLabel(data.savedAt)})` : 'datele salvate, când există';
  let tone = 'neutral';
  let Icon = Info;
  let title = '';
  let body = '';
  let actions = [];
  switch (data.kind) {
    case 'demo':
      Icon = FlaskConical;
      title = 'Mod demo: entități fictive și prețuri simulate.';
      body = IS_ARTIFACT
        ? 'Previzualizarea Claude blochează conexiunile către finnhub.io, așa că aici rulează simularea. Pentru cotații și tranzacții Form 4 reale deschide fișierul whaledesk-x-live.html în browser.'
        : 'Pentru cotații și tranzacții SEC Form 4 reale, alege „Live · Finnhub” în Setări.';
      actions = [{ label: 'Deschide setările', onClick: onOpenSettings }];
      break;
    case 'no-key':
      tone = 'red';
      Icon = KeyRound;
      title = 'Lipsește cheia API Finnhub.';
      body = `Adaug-o în Setări ca să încarc cotațiile și tranzacțiile Form 4. Până atunci afișez ${savedText}.`;
      actions = [
        { label: 'Adaugă cheia', onClick: onOpenSettings },
        { label: 'Vezi modul demo', onClick: onUseDemo },
      ];
      break;
    case 'auth':
      tone = 'red';
      Icon = KeyRound;
      if (data.viaProxy) {
        title = 'Finnhub a respins cheia setată pe server (401).';
        body = `Verifică valoarea FINNHUB_API_KEY în Vercel (Settings → Environment Variables) și fă un redeploy, sau pune o cheie personală în Setări. Până atunci afișez ${savedText}.`;
      } else {
        title = 'Finnhub a respins cheia API (401).';
        body = `Verifică cheia în dashboard-ul Finnhub și introdu-o din nou în Setări. Până atunci afișez ${savedText}.`;
      }
      actions = [
        { label: data.viaProxy ? 'Pune o cheie personală' : 'Schimbă cheia', onClick: onOpenSettings },
        { label: 'Reîncearcă', onClick: onRetry },
      ];
      break;
    case 'server-key':
      tone = 'red';
      Icon = KeyRound;
      title = 'Cheia Finnhub nu e setată pe server.';
      body = `Adaugă variabila FINNHUB_API_KEY în Vercel (Settings → Environment Variables) și fă un redeploy, sau pune o cheie personală în Setări. Până atunci afișez ${savedText}.`;
      actions = [
        { label: 'Pune o cheie personală', onClick: onOpenSettings },
        { label: 'Reîncearcă', onClick: onRetry },
        { label: 'Vezi modul demo', onClick: onUseDemo },
      ];
      break;
    case 'blocked':
      tone = 'red';
      Icon = CloudOff;
      title = 'Conexiunea către finnhub.io e blocată de pagina în care rulează aplicația.';
      body = IS_ARTIFACT
        ? `Previzualizarea Claude nu permite cereri către alte site-uri. Deschide fișierul whaledesk-x-live.html direct în browser pentru date live. Aici afișez ${savedText}.`
        : `Politica de securitate (CSP) a paginii nu permite cereri către finnhub.io. Aici afișez ${savedText}.`;
      actions = [{ label: 'Vezi modul demo', onClick: onUseDemo }];
      break;
    case 'limited':
      Icon = Hourglass;
      title = 'Ai atins limita de 60 de cereri pe minut a planului gratuit Finnhub.';
      body = `Afișez ${savedText} și reiau automat în ${ro(data.resumeIn || 0, 'secundă', 'secunde')}.`;
      break;
    case 'offline':
      Icon = CloudOff;
      title = 'Finnhub nu răspunde momentan.';
      body = `Afișez ${savedText} și reîncerc automat, la intervale din ce în ce mai mari.`;
      actions = [{ label: 'Reîncearcă acum', onClick: onRetry }];
      break;
    case 'paused':
      Icon = Pause;
      title = 'Actualizările sunt pe pauză.';
      body = `Nu trimit cereri către Finnhub; afișez ${savedText}.`;
      break;
    default:
      return null;
  }
  const box =
    tone === 'red'
      ? 'border-red-500/40 bg-red-500/[0.07]'
      : 'border-slate-700/80 bg-white/[0.02]';
  return (
    <div className="mx-auto max-w-[1440px] px-4 pt-4 lg:px-6" data-testid="data-banner" data-kind={data.kind}>
      <div className={`flex flex-wrap items-start gap-x-4 gap-y-3 rounded-xl border px-4 py-3 ${box}`} role="status">
        <Icon size={18} className={`mt-0.5 shrink-0 ${tone === 'red' ? 'text-red-400' : 'text-slate-300'}`} aria-hidden="true" />
        <div className="min-w-0 flex-1 basis-[260px] text-[14px]">
          <p className="font-medium text-slate-100">{title}</p>
          <p className="mt-0.5 text-slate-400">{body}</p>
        </div>
        {actions.length ? (
          <div className="flex flex-wrap gap-2">
            {actions.map((action) => (
              <button
                key={action.label}
                type="button"
                onClick={action.onClick}
                className="h-10 whitespace-nowrap rounded-lg border border-slate-700 px-3 text-[14px] font-medium text-slate-200 transition-colors hover:bg-white/5"
              >
                {action.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function PortfolioBar({ config, onChange, sizing, fx, liveMode }) {
  const currency = config.currency;
  const riskValue = parseNumber(config.risk);
  const update = (patch) => onChange((current) => ({ ...current, ...patch }));
  let explanation = 'Completează capitalul și riscul ca să calculez mărimea pozițiilor.';
  let warning = null;
  if (sizing.valid) {
    const riskBudget = (sizing.budget * sizing.riskPct) / 100;
    if (config.mode === 'risk') {
      explanation = `Risc la SL: poziția e dimensionată astfel încât stop-loss-ul (−8%) să coste ${fmt(sizing.riskPct, 1)}% din capital, adică ${money(riskBudget, currency)}. Rezultă ${money(sizing.value, currency)} per poziție${sizing.capped ? ', plafonat la capitalul disponibil' : ''}.`;
      if (sizing.capped) warning = 'Mărimea calculată depășea capitalul, așa că a fost plafonată; pierderea reală la SL este 8% din capital.';
      else if (sizing.share > 0.5) warning = 'Poziția depășește 50% din capital; ia în calcul un risc mai mic.';
    } else {
      explanation = `Alocare: fiecare poziție primește ${fmt(sizing.riskPct, 1)}% din capital, adică ${money(sizing.value, currency)}. La stop-loss (−8%) pierzi ${money(sizing.riskAtSl, currency)}, adică ${pct(sizing.riskShare, 2, false)} din capital.`;
      if (sizing.riskPct > 10) warning = 'Peste 10% din capital într-o singură poziție: expunere concentrată.';
    }
  }
  return (
    <section aria-label="Configurator portofoliu XTB" className="wd-deck border-b">
      <div className="mx-auto grid max-w-[1440px] gap-5 px-4 py-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start lg:px-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-end gap-x-5 gap-y-4">
            <div>
              <label htmlFor="wd-budget" className="mb-1.5 flex items-center gap-1.5 text-[13px] text-slate-400">
                <Wallet size={14} aria-hidden="true" />
                Capital în contul XTB
              </label>
              <div className="relative">
                <input
                  id="wd-budget"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="100"
                  value={config.budget}
                  onChange={(event) => update({ budget: event.target.value })}
                  aria-invalid={Boolean(sizing.errors.budget)}
                  aria-describedby="wd-config-msg"
                  className="wd-input wd-mono h-11 w-40 rounded-lg pl-3 pr-9"
                />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400">
                  {CCY_SYMBOL[currency]}
                </span>
              </div>
            </div>
            <div>
              <div id="wd-ccy-label" className="mb-1.5 text-[13px] text-slate-400">
                Moneda contului
              </div>
              <Segmented
                labelledBy="wd-ccy-label"
                value={currency}
                onChange={(value) => update({ currency: value })}
                options={[
                  { value: 'EUR', label: 'EUR €' },
                  { value: 'USD', label: 'USD $' },
                ]}
              />
            </div>
            <div>
              <div id="wd-risk-label" className="mb-1.5 text-[13px] text-slate-400">
                Risc maxim per poziție
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Segmented
                  labelledBy="wd-risk-label"
                  value={riskValue}
                  onChange={(value) => update({ risk: String(value) })}
                  options={RISK_PRESETS.map((preset) => ({ value: preset, label: `${preset}%` }))}
                />
                <div className="relative">
                  <input
                    id="wd-risk"
                    type="number"
                    inputMode="decimal"
                    min="0.5"
                    max="100"
                    step="0.5"
                    value={config.risk}
                    onChange={(event) => update({ risk: event.target.value })}
                    aria-label="Risc personalizat per poziție, în procente"
                    aria-invalid={Boolean(sizing.errors.risk)}
                    aria-describedby="wd-config-msg"
                    className="wd-input wd-mono h-11 w-24 rounded-lg pl-3 pr-7"
                  />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400">%</span>
                </div>
              </div>
            </div>
            <div>
              <div id="wd-mode-label" className="mb-1.5 text-[13px] text-slate-400">
                Mod de calcul
              </div>
              <Segmented
                labelledBy="wd-mode-label"
                value={config.mode}
                onChange={(value) => update({ mode: value })}
                options={[
                  { value: 'alloc', label: 'Alocare', title: 'Valoarea poziției = capital × risc' },
                  { value: 'risk', label: 'Risc la SL', title: 'Pierderea la stop-loss (−8%) = capital × risc' },
                ]}
              />
            </div>
          </div>
          <div id="wd-config-msg" className="mt-3 max-w-[780px] space-y-1.5 text-[13px]">
            <p className="text-slate-400">{explanation}</p>
            {sizing.errors.budget ? <p className="text-red-300">{sizing.errors.budget}</p> : null}
            {sizing.errors.risk ? <p className="text-red-300">{sizing.errors.risk}</p> : null}
            {warning ? (
              <p className="flex items-start gap-1.5 text-red-300">
                <TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                {warning}
              </p>
            ) : null}
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-8 gap-y-3 sm:grid-cols-4 lg:grid-cols-2 lg:border-l lg:pl-8">
          <Stat
            label="Valoare per poziție"
            value={sizing.valid ? money(sizing.value, currency) : '—'}
            sub={sizing.valid ? `${pct(sizing.share, 1, false)} din capital` : 'lipsesc datele'}
          />
          <Stat
            label="Pierdere maximă la SL"
            value={sizing.valid ? money(sizing.riskAtSl, currency) : '—'}
            sub={sizing.valid ? `${pct(sizing.riskShare, 2, false)} din capital` : 'lipsesc datele'}
          />
          <Stat label="Poziții simultane" value={sizing.valid ? String(sizing.slots) : '—'} sub="la mărimea curentă" />
          <Stat label="Curs EUR/USD" value={fmt(fx, 4)} sub={liveMode ? 'manual, din Setări' : 'simulat live'} />
        </dl>
      </div>
    </section>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * 18. FEED-UL DE SEMNALE: TITLU, FILTRE, RÂNDURI
 * ──────────────────────────────────────────────────────────────────────────── */

/** Titlul feed-ului spune concluzia: câte semnale trec filtrul și care e cel mai puternic. */
function FeedHeader({ counts, best, bestEval, bestCluster, onSimulate, canSimulate, liveMode, insiderStats, data }) {
  let headline = `${counts.pass} din ${ro(counts.all, 'semnal', 'semnale')} ${counts.pass === 1 ? 'trece' : 'trec'} filtrul anti-chase`;
  let subline = 'Toate semnalele sunt marcate DO NOT CHASE. Așteaptă un pullback sau o alertă nouă.';
  if (best && bestEval) {
    const who = best.actor.name;
    const where =
      bestEval.delta < 0
        ? `cu ${pct(-bestEval.delta, 2, false)} sub prețul plătit de ${who}`
        : `la ${pct(bestEval.delta, 2, false)} peste prețul plătit de ${who}`;
    const crowd =
      bestCluster && bestCluster.count >= 2
        ? `, cu ${bestCluster.count} ${liveMode ? 'cumpărători în ultimele 30 de zile' : 'cumpărători smart money pe simbol'}`
        : '';
    subline = `Cel mai puternic setup acum: ${best.symbol}, scor ${bestEval.score}, ${where}${crowd}.`;
  }
  if (liveMode && counts.real === 0) {
    if (insiderStats.symbols === 0) {
      headline = data.kind === 'loading' ? 'Se încarcă tranzacțiile SEC Form 4…' : 'Încă nu am tranzacții Form 4 reale';
      subline =
        data.kind === 'loading'
          ? 'Cotațiile și tranzacțiile insiderilor vin de la Finnhub, în limita de cereri a planului gratuit.'
          : 'Motivul e în banda de mai sus. Feed-ul se completează singur când Finnhub răspunde.';
    } else if (insiderStats.buys === 0) {
      headline = 'Niciun insider nu a cumpărat din piață în ultimele 90 de zile';
      subline = `În ${ro(insiderStats.rows, 'rând', 'rânduri')} Form 4 descărcate pentru ${ro(insiderStats.symbols, 'simbol', 'simboluri')} nu există cumpărări recente cu cod P: doar vânzări, granturi și exerciții de opțiuni. Vânzările sunt în panoul „Flux insideri”.`;
    } else {
      headline = 'Aștept cotațiile Finnhub';
      subline = `Am ${ro(insiderStats.buys, 'cumpărare insider', 'cumpărări insider')} din Form 4; scorul are nevoie de prețul de azi, deci semnalele apar când sosesc cotațiile.`;
    }
  }
  const note = liveMode
    ? 'Date reale: cotații și tranzacții SEC Form 4 prin Finnhub. Alertele marcate SIMULARE sunt generate local.'
    : 'Date demonstrative: entități fictive, prețuri simulate în timp real.';
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0 max-w-[640px]">
        <h1
          id="wd-feed-title"
          className="wd-balance text-[clamp(24px,2.6vw,32px)] font-semibold leading-[1.1] tracking-[-0.02em] text-slate-50"
        >
          {headline}
        </h1>
        <p className="mt-2 text-[15px] text-slate-300">{subline}</p>
        <p className="mt-1 text-[13px] text-slate-500">{note}</p>
      </div>
      <button
        type="button"
        onClick={onSimulate}
        disabled={!canSimulate}
        title={canSimulate ? 'Adaugă o alertă simulată (13F, Form 4 sau Congres), marcată SIMULARE' : 'Aștept cotațiile Finnhub: alerta simulată pornește de la prețul real'}
        className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-emerald-500/50 bg-emerald-500/10 px-4 text-[14px] font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:border-slate-800 disabled:bg-transparent disabled:text-slate-500 sm:w-auto"
      >
        <BellRing size={16} aria-hidden="true" />
        Simulează Alertă Nouă SEC/Congres
      </button>
    </div>
  );
}

const FILTER_CHIPS = [
  { key: 'high', label: 'High Accuracy (85+)', count: 'high' },
  { key: 'below', label: 'Sub Prețul Balenei', count: 'below' },
  { key: 'hideLate', label: 'Ascunde „Do Not Chase”', count: 'late' },
];

/** Un buton-filtru cu numărul de semnale pe care îl privește. */
function FilterChip({ active, label, count, onClick }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-lg border px-3 text-[14px] font-medium transition-colors ${
        active
          ? 'border-slate-100 bg-slate-100 text-slate-900'
          : 'border-slate-800 text-slate-300 hover:border-slate-600 hover:text-slate-100'
      }`}
    >
      {label}
      <span className={`wd-mono rounded px-1.5 text-[13px] ${active ? 'bg-slate-900/10 text-slate-700' : 'bg-white/5 text-slate-400'}`}>
        {count}
      </span>
    </button>
  );
}

/** Filtrele rapide (combinabile) și ordonarea feed-ului. */
function FilterBar({ filters, setFilters, counts, sort, setSort, shown }) {
  const noneActive = !filters.high && !filters.below && !filters.hideLate;
  return (
    <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtre rapide">
        <FilterChip active={noneActive} label="Toate" count={counts.all} onClick={() => setFilters(DEFAULT_FILTERS)} />
        {FILTER_CHIPS.map((chip) => (
          <FilterChip
            key={chip.key}
            active={filters[chip.key]}
            label={chip.label}
            count={counts[chip.count]}
            onClick={() => setFilters((current) => ({ ...current, [chip.key]: !current[chip.key] }))}
          />
        ))}
      </div>
      <div className="flex items-center gap-3">
        <span className="whitespace-nowrap text-[13px] text-slate-400" aria-live="polite">
          {ro(shown, 'afișat', 'afișate')}
        </span>
        <label htmlFor="wd-sort" className="text-[13px] text-slate-400">
          Ordonare
        </label>
        <select
          id="wd-sort"
          value={sort}
          onChange={(event) => setSort(event.target.value)}
          className="wd-input h-10 rounded-lg pl-3 pr-8 text-[14px]"
        >
          <option value="recent">Cele mai noi</option>
          <option value="score">Scor AI</option>
          <option value="discount">Discount față de balenă</option>
        </select>
      </div>
    </div>
  );
}

/** Banda anti-chase: unde e prețul de azi față de prețul balenei (sau al insiderului) și de pragul de +15%. */
function AntiChaseTrack({ evaluation, who = 'balenă', mark = 'Balenă' }) {
  const position = (value) => clamp((value - TRACK_MIN) / (TRACK_MAX - TRACK_MIN), 0, 1) * 100;
  const x = position(evaluation.delta);
  const zero = position(0);
  const chase = position(LATE_MOVE);
  let dotTone = 'bg-slate-100';
  if (evaluation.delta < 0) dotTone = 'bg-emerald-400';
  if (evaluation.lateByMove) dotTone = 'bg-red-500';
  const description = `${evaluation.delta < 0 ? 'Sub' : 'Peste'} prețul plătit de ${who} cu ${pct(Math.abs(evaluation.delta), 2, false)}. Pragul anti-chase este ${money(evaluation.chasePrice, 'USD')} (+15%).`;
  return (
    <div className="mt-3" role="img" aria-label={description} title={description}>
      <div className="relative h-4">
        <span className="absolute left-0 top-[5px] h-1.5 rounded-l-full bg-emerald-500/25" style={{ width: `calc(${zero}% - 1px)` }} />
        <span
          className="absolute top-[5px] h-1.5 bg-slate-400/20"
          style={{ left: `calc(${zero}% + 1px)`, width: `calc(${chase - zero}% - 2px)` }}
        />
        <span className="absolute right-0 top-[5px] h-1.5 rounded-r-full bg-red-500/30" style={{ left: `calc(${chase}% + 1px)` }} />
        <span className="absolute top-0 h-4 w-px bg-slate-300" style={{ left: `${zero}%` }} />
        <span className="absolute top-0 h-4 w-px bg-red-400" style={{ left: `${chase}%` }} />
        <span className={`wd-dot absolute top-[2px] h-3 w-3 -translate-x-1/2 rounded-full ${dotTone}`} style={{ left: `${x}%` }} />
      </div>
      <div className="relative mt-1 h-5 text-[13px] leading-5">
        <span className="absolute -translate-x-1/2 whitespace-nowrap text-slate-400" style={{ left: `${zero}%` }}>
          {mark}
        </span>
        <span className="absolute -translate-x-1/2 whitespace-nowrap text-red-300" style={{ left: `${chase}%` }}>
          +15%
        </span>
      </div>
    </div>
  );
}

/** O componentă a scorului, cu bara ei și explicația calculului. */
function ScorePart({ label, value, max, hint, band }) {
  return (
    <div className="mt-3">
      <div className="flex items-baseline justify-between gap-3 text-[13px]">
        <span className="text-slate-300">{label}</span>
        <span className="wd-mono whitespace-nowrap text-slate-100">
          {fmt(value, 1)} / {max} p
        </span>
      </div>
      <div className={`mt-1 h-1.5 overflow-hidden rounded-full ${band.track}`}>
        <div className={`h-full rounded-full ${band.fill}`} style={{ width: `${clamp(value / max, 0, 1) * 100}%` }} />
      </div>
      <div className="mt-1 text-[13px] text-slate-400">{hint}</div>
    </div>
  );
}

/** O verificare anti-chase: trecută sau picată. */
function CheckItem({ ok, text }) {
  const Icon = ok ? CircleCheck : CircleX;
  return (
    <li className="flex items-start gap-2">
      <Icon size={15} className={`mt-0.5 shrink-0 ${ok ? 'text-emerald-400' : 'text-red-400'}`} aria-label={ok ? 'trecut' : 'picat'} />
      <span className="text-slate-300">{text}</span>
    </li>
  );
}

/** Explicația win rate-ului: pentru insiderii reali, din ce tranzacții vine estimarea. */
function winRateHint(actor) {
  if (!actor.real) return `${pct(actor.winRate, 0, false)} reușite din ${actor.trades} tranzacții urmărite`;
  if (!actor.trades) return 'Fără alte tranzacții în istoricul descărcat: estimare neutră de 50% (prior Beta 2/2)';
  return `${pct(actor.winRate, 0, false)} estimat: ${actor.wins} din ${ro(actor.trades, 'altă tranzacție', 'alte tranzacții')} ale persoanei pe acest simbol (din alte depuneri, mai vechi sau mai noi) confirmate de prețul de azi, plus prior 50%`;
}

/** Un semnal din feed: cine a cumpărat, la ce preț, cât de proaspăt și cât de sigur. */
function SignalRow({ signal, evaluation, quote, cluster, now, expanded, highlighted, liveMode, onToggle, onTicket }) {
  const company = UNIVERSE[signal.symbol].name;
  const kind = KIND_META[signal.actor.kind];
  const KindIcon = kind.Icon;
  const band = BAND_META[evaluation.band];
  const created = signal.createdAt || 0;
  const isNew = created > 0 && now - created < 60000;
  const arriving = created > 0 && now - created < 4500;
  const simulatedInLive = liveMode && !signal.real;
  const who = signal.real ? 'insider' : 'balenă';
  let direction = 'flat';
  if (quote.price > quote.prev) direction = 'up';
  if (quote.price < quote.prev) direction = 'down';
  let deltaTone = 'text-slate-100';
  if (evaluation.delta < 0) deltaTone = 'text-emerald-300';
  if (evaluation.lateByMove) deltaTone = 'text-red-300';
  const inCluster = Boolean(cluster && cluster.actors.some((entry) => entry.actor.id === signal.actor.id));
  const count = inCluster ? cluster.count : 1;
  const detailId = `wd-detail-${signal.id}`;
  const reasons = lateReasons(evaluation, signal);
  const others = cluster ? cluster.actors.filter((entry) => entry.actor.id !== signal.actor.id) : [];
  const lagDays = Math.max(0, Math.round((signal.filedAt - signal.tradedAt) / DAY));
  let lagText;
  if (signal.datePrecision === 'day') {
    lagText =
      lagDays === 0
        ? `Tranzacție din ${dateLabel(signal.tradedAt)}, depusă în aceeași zi.`
        : `Tranzacție din ${dateLabel(signal.tradedAt)}, depusă după ${ro(lagDays, 'zi', 'zile')}.`;
  } else {
    lagText =
      lagDays === 0
        ? 'Raportat în aceeași zi cu tranzacția.'
        : `Tranzacție executată ${ageLabel(now - signal.tradedAt)}, raportată după ${ro(lagDays, 'zi', 'zile')}.`;
  }
  const quoteTitle =
    quote.real && Number.isFinite(quote.at)
      ? `Cotație Finnhub primită la ${timeLabel(quote.at)}${quote.quote && Number.isFinite(quote.quote.t) ? `, ultima tranzacție la ${timeLabel(quote.quote.t)}` : ''}`
      : undefined;
  return (
    <article
      id={`wd-sig-${signal.id}`}
      data-testid="signal-row"
      data-symbol={signal.symbol}
      data-real={signal.real ? 'true' : 'false'}
      aria-label={`${signal.symbol}, AI Accuracy ${evaluation.score} din 100${evaluation.late ? ', DO NOT CHASE' : ''}${simulatedInLive ? ', simulare' : ''}`}
      className={`wd-row px-4 py-4 sm:px-5 ${arriving ? 'wd-arrive' : ''} ${highlighted ? 'wd-ping' : ''}`}
    >
      <div className="wd-a-id flex min-w-0 items-start gap-3">
        <span className="wd-raised mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-lg border text-slate-300" title={kind.group}>
          <KindIcon size={18} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="wd-mono text-[16px] font-semibold text-slate-50">{signal.symbol}</span>
            {isNew ? (
              <span className="rounded bg-emerald-500 px-1.5 text-[13px] font-semibold leading-5 text-emerald-950">NOU</span>
            ) : null}
            {simulatedInLive ? (
              <span
                className="inline-flex items-center gap-1 rounded border border-dashed border-slate-500 px-1.5 text-[13px] font-semibold leading-5 text-slate-200"
                title="Alertă generată local, fără o tranzacție reală în spate"
              >
                <FlaskConical size={12} aria-hidden="true" />
                SIMULARE
              </span>
            ) : null}
          </div>
          <div className="truncate text-[13px] text-slate-400">{company}</div>
          <div className="mt-1.5 truncate text-[14px] font-medium text-slate-200" title={signal.actor.name}>
            {signal.actor.name}
          </div>
          <div className="truncate text-[13px] text-slate-400">{signal.actor.role}</div>
          <div className="mt-1 flex items-center gap-1.5 text-[13px] text-slate-400">
            <Clock size={13} aria-hidden="true" />
            <span>
              {signal.datePrecision === 'day' ? 'Depus' : 'Raportat'} {filedLabel(signal, now)}
            </span>
          </div>
        </div>
      </div>

      <div className="wd-a-px min-w-0">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-0.5 text-[13px]">
          <dt className="text-slate-400">{signal.real ? 'Preț insider' : 'Preț balenă'}</dt>
          <dd className="wd-mono whitespace-nowrap text-right text-[14px] text-slate-200">{money(signal.whalePrice, 'USD')}</dd>
          <dt className="text-slate-400">Acum</dt>
          <dd className="wd-mono flex items-center justify-end gap-1 whitespace-nowrap text-[14px] text-slate-50" title={quoteTitle}>
            {direction === 'up' ? <ArrowUp size={13} className="text-slate-400" aria-label="în creștere" /> : null}
            {direction === 'down' ? <ArrowDown size={13} className="text-slate-400" aria-label="în scădere" /> : null}
            {money(quote.price, 'USD')}
          </dd>
          <dt className="text-slate-400">Față de {who}</dt>
          <dd className={`wd-mono whitespace-nowrap text-right text-[14px] font-semibold ${deltaTone}`}>{pct(evaluation.delta)}</dd>
          <dt className="text-slate-400">Valoare</dt>
          <dd className="wd-mono whitespace-nowrap text-right text-[14px] text-slate-200">{valueLabel(signal)}</dd>
        </dl>
        <AntiChaseTrack evaluation={evaluation} who={who} mark={signal.real ? 'Insider' : 'Balenă'} />
      </div>

      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        aria-controls={detailId}
        data-testid="score"
        className="wd-a-sc w-[112px] rounded-lg p-2 text-left transition-colors hover:bg-white/[0.04]"
      >
        <span className="flex items-center gap-1 text-[13px] text-slate-400">
          AI Accuracy
          <ChevronDown size={14} className={`transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
        </span>
        <span className="mt-1 flex items-baseline gap-1">
          <span className="text-[28px] font-semibold leading-none text-slate-50">{evaluation.score}</span>
          <span className="text-[13px] text-slate-500">/100</span>
        </span>
        <span className={`mt-2 block h-1.5 w-full overflow-hidden rounded-full ${band.track}`}>
          <span className={`block h-full rounded-full ${band.fill}`} style={{ width: `${evaluation.score}%` }} />
        </span>
        <span className={`mt-1.5 block text-[13px] font-medium ${band.text}`}>{band.label}</span>
      </button>

      <div className="wd-a-foot flex flex-wrap items-center gap-2">
        {evaluation.better ? (
          <Tag tone="emerald" icon={BadgeCheck} title={`Prețul curent este sub prețul mediu plătit de ${who}`}>
            Better than Whale Price
          </Tag>
        ) : null}
        {evaluation.late ? (
          <Tag tone="red" icon={OctagonAlert} title={capitalize(reasons.join('; '))}>
            DO NOT CHASE (Late)
          </Tag>
        ) : null}
        {count >= 2 ? (
          <Tag tone="gold" icon={Layers} title={`${count} entități au cumpărat ${signal.symbol} în ultimele 30 de zile`}>
            Confluență ×{count}
          </Tag>
        ) : null}
        <Tag icon={FileText}>{signal.source}</Tag>
        {evaluation.late ? <span className="text-[13px] text-red-300">{capitalize(reasons.join('; '))}.</span> : null}
        <button
          type="button"
          onClick={() => onTicket(signal)}
          className={`wd-cta inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap rounded-lg border px-4 text-[14px] font-semibold transition-colors ${
            evaluation.late
              ? 'border-slate-700 text-slate-200 hover:bg-white/5'
              : 'border-emerald-500/50 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
          }`}
        >
          <Ticket size={16} aria-hidden="true" />
          Generează Ordin XTB
        </button>
      </div>

      {expanded ? (
        <div id={detailId} className="wd-a-detail wd-sunken rounded-lg border p-4">
          <div className="wd-detail-grid grid gap-x-8 gap-y-5">
            <div className="min-w-0">
              <h3 className="text-[13px] font-semibold text-slate-200">Cum s-a format scorul de {evaluation.score}</h3>
              <ScorePart
                label={signal.real ? 'Win rate al insiderului' : 'Win rate al entității'}
                value={evaluation.parts.win}
                max={WEIGHT_WIN}
                band={band}
                hint={winRateHint(signal.actor)}
              />
              <ScorePart
                label="Prospețimea raportării"
                value={evaluation.parts.fresh}
                max={WEIGHT_FRESH}
                band={band}
                hint={`${signal.datePrecision === 'day' ? 'Depus' : 'Raportat'} ${filedLabel(signal, now)}; punctajul se înjumătățește la fiecare 7 zile`}
              />
              <ScorePart
                label={`Preț față de ${who}`}
                value={evaluation.parts.price}
                max={WEIGHT_PRICE}
                band={band}
                hint={`${pct(evaluation.delta)} față de ${money(signal.whalePrice, 'USD')}${signal.real ? ' (prețul mediu plătit)' : ''}; 0 p de la +15% în sus`}
              />
              <p className="mt-3 text-[13px] text-slate-400">
                Total {fmt(evaluation.raw, 1)} p, rotunjit la {evaluation.score}.
              </p>
            </div>
            <div className="min-w-0">
              <h3 className="text-[13px] font-semibold text-slate-200">Verificări anti-chase</h3>
              <ul className="mt-2 space-y-1.5 text-[13px]">
                <CheckItem
                  ok={!evaluation.lateByAge}
                  text={
                    signal.datePrecision === 'day'
                      ? `Depus în ultimele ${LATE_DAYS} zile (${dayAgeLabel(Math.floor(evaluation.ageDays))})`
                      : `Raportat de cel mult ${LATE_DAYS} zile (acum: ${ro(Math.floor(evaluation.ageDays), 'zi', 'zile')})`
                  }
                />
                <CheckItem
                  ok={!evaluation.lateByMove}
                  text={`Cel mult +15% față de ${who} (acum: ${pct(evaluation.delta)}; prag ${money(evaluation.chasePrice, 'USD')})`}
                />
              </ul>
              <p className="mt-3 text-[13px] text-slate-300">{signal.note}</p>
              <p className="mt-1 text-[13px] text-slate-400">{lagText}</p>
              {signal.real ? (
                <a
                  href={`${SEC_FORM4_URL}${encodeURIComponent(finnhubSymbol(signal.symbol))}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-flex min-h-[44px] items-center gap-1.5 text-[13px] font-medium text-emerald-300 underline-offset-2 hover:underline"
                >
                  Verifică depunerile Form 4 pe SEC EDGAR
                  <ExternalLink size={13} aria-hidden="true" />
                </a>
              ) : null}
              {others.length ? (
                <div className="mt-3">
                  <div className="text-[13px] text-slate-400">Au mai cumpărat {signal.symbol} în ultimele 30 de zile</div>
                  <ul className="mt-1 space-y-1">
                    {others.map((entry) => {
                      const OtherIcon = KIND_META[entry.actor.kind].Icon;
                      return (
                        <li key={entry.actor.id} className="flex flex-wrap items-center gap-x-2 text-[13px] text-slate-200">
                          <OtherIcon size={13} className="text-amber-400" aria-hidden="true" />
                          {entry.actor.name}
                          <span className="text-slate-400">
                            {entry.actor.real ? dayAgeLabel(Math.max(0, nyDayIndex(now) - Math.round(entry.filedAt / DAY))) : ageLabel(now - entry.filedAt)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </article>
  );
}

/** Ce vede utilizatorul când feed-ul e gol: filtre prea stricte, nicio cumpărare reală sau date încă lipsă. */
function EmptyFeed({ reason, loading, onClear, onSimulate, canSimulate, onOpenSettings }) {
  let title = 'Niciun semnal nu trece filtrele active.';
  let body = 'Afișează toate semnalele sau simulează o alertă nouă.';
  if (reason === 'no-buys') {
    title = 'Nicio cumpărare insider în ultimele 90 de zile.';
    body = 'Insiderii au doar vânzări, granturi sau opțiuni în acest interval. Poți testa fluxul cu o alertă simulată.';
  } else if (reason === 'no-quotes') {
    title = 'Aștept cotațiile Finnhub.';
    body = 'Tranzacțiile Form 4 sunt descărcate; scorul are nevoie de prețul de azi.';
  } else if (reason === 'no-data' && loading) {
    title = 'Se încarcă datele de la Finnhub…';
    body = 'Cotațiile și tranzacțiile Form 4 sosesc în câteva secunde.';
  } else if (reason === 'no-data') {
    title = 'Încă nu am date reale de la Finnhub.';
    body = 'Verifică starea din banda de sus sau cheia API din Setări.';
  }
  return (
    <div className="px-6 py-14 text-center">
      <p className="text-[15px] font-medium text-slate-100">{title}</p>
      <p className="mx-auto mt-1 max-w-[520px] text-[14px] text-slate-400">{body}</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        {reason === 'filters' ? (
          <button
            type="button"
            onClick={onClear}
            className="h-11 rounded-lg border border-slate-700 px-4 text-[14px] font-medium text-slate-200 hover:bg-white/5"
          >
            Afișează toate
          </button>
        ) : null}
        {reason === 'no-data' ? (
          <button
            type="button"
            onClick={onOpenSettings}
            className="h-11 rounded-lg border border-slate-700 px-4 text-[14px] font-medium text-slate-200 hover:bg-white/5"
          >
            Deschide setările
          </button>
        ) : null}
        <button
          type="button"
          onClick={onSimulate}
          disabled={!canSimulate}
          className="h-11 rounded-lg border border-emerald-500/50 bg-emerald-500/10 px-4 text-[14px] font-medium text-emerald-200 hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:border-slate-800 disabled:bg-transparent disabled:text-slate-500"
        >
          Simulează alertă
        </button>
      </div>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * 19. PANOURI LATERALE: CONFLUENȚĂ, FLUX INSIDERI, SIMULARE, METODOLOGIE
 * ──────────────────────────────────────────────────────────────────────────── */

/** Distanța de la centru pentru 1, 2, 3 și 4+ cumpărători (aproape de centru = confluență puternică). */
const RING_FRACTION = { 1: 0.92, 2: 0.68, 3: 0.45, 4: 0.22 };

/** Felie de cerc pentru raza care „scanează” radarul. */
function sectorPath(cx, cy, radius, from, to) {
  const x0 = cx + radius * Math.cos(from);
  const y0 = cy + radius * Math.sin(from);
  const x1 = cx + radius * Math.cos(to);
  const y1 = cy + radius * Math.sin(to);
  return `M ${cx} ${cy} L ${x0} ${y0} A ${radius} ${radius} 0 0 1 ${x1} ${y1} Z`;
}

/** Radarul: fiecare simbol XTB e un punct; cu cât are mai mulți cumpărători, cu atât e mai aproape de centru. */
function RadarScope({ clusters, onSelect }) {
  const [boxRef, width] = useElementWidth();
  const [hover, setHover] = useState(null);
  const height = 280;
  const W = Math.max(240, width - 16);
  const cx = W / 2;
  const cy = height / 2;
  const radius = Math.max(70, Math.min(W / 2 - 50, height / 2 - 26));
  const shortLabels = W < 330;
  const bySymbol = {};
  for (const cluster of clusters) bySymbol[cluster.symbol] = cluster;
  const points = SYMBOLS.map((symbol, index) => {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / SYMBOLS.length;
    const cluster = bySymbol[symbol] || null;
    const count = cluster ? cluster.count : 0;
    const distance = radius * RING_FRACTION[clamp(count, 1, 4)];
    return { symbol, angle, cluster, count, x: cx + distance * Math.cos(angle), y: cy + distance * Math.sin(angle) };
  });
  const summary = points.map((point) => `${point.symbol}: ${ro(point.count, 'cumpărător', 'cumpărători')}`).join(', ');
  const hovered = hover ? points.find((point) => point.symbol === hover) : null;
  return (
    <div ref={boxRef} className="relative px-2 pt-3">
      {width ? (
        <svg width={W} height={height} viewBox={`0 0 ${W} ${height}`} role="img" aria-label={`Radar de confluență. ${summary}.`}>
          <circle cx={cx} cy={cy} r={radius * 0.8} fill="#F59E0B" fillOpacity="0.05" stroke="#F59E0B" strokeOpacity="0.3" />
          {[0.92, 0.68, 0.45, 0.22].map((fraction) => (
            <circle key={fraction} cx={cx} cy={cy} r={radius * fraction} fill="none" stroke="#2B323D" />
          ))}
          {points.map((point) => (
            <line
              key={`spoke-${point.symbol}`}
              x1={cx}
              y1={cy}
              x2={cx + radius * Math.cos(point.angle)}
              y2={cy + radius * Math.sin(point.angle)}
              stroke="#1F242D"
            />
          ))}
          <g className="wd-sweep" style={{ transformOrigin: `${cx}px ${cy}px` }} aria-hidden="true">
            <path d={sectorPath(cx, cy, radius, -0.55, 0)} fill="#10B981" fillOpacity="0.09" />
            <line x1={cx} y1={cy} x2={cx + radius} y2={cy} stroke="#10B981" strokeOpacity="0.55" />
          </g>
          {points.map((point) => {
            const confluent = point.count >= 2;
            const cos = Math.cos(point.angle);
            let anchor = 'middle';
            if (cos > 0.35) anchor = 'start';
            if (cos < -0.35) anchor = 'end';
            const label = shortLabels ? point.symbol.replace('.US', '') : point.symbol;
            return (
              <g
                key={point.symbol}
                className="wd-blip"
                style={{ transform: `translate(${point.x}px, ${point.y}px)` }}
                tabIndex={0}
                role="button"
                aria-label={`${point.symbol}: ${ro(point.count, 'cumpărător smart money', 'cumpărători smart money')}. Arată semnalul în feed.`}
                onMouseEnter={() => setHover(point.symbol)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(point.symbol)}
                onBlur={() => setHover(null)}
                onClick={() => onSelect(point.symbol)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onSelect(point.symbol);
                  }
                }}
              >
                <circle className="wd-hit" r="15" fill="transparent" stroke="transparent" />
                {confluent ? <circle r="10" fill="none" stroke="#F59E0B" strokeOpacity="0.5" /> : null}
                <circle r="5.5" fill={confluent ? '#F59E0B' : '#64748B'} stroke="#111318" strokeWidth="2" />
                <text
                  x={14 * cos}
                  y={14 * Math.sin(point.angle)}
                  textAnchor={anchor}
                  dominantBaseline="middle"
                  fontSize="12"
                  fill={confluent ? '#F1F5F9' : '#94A3B8'}
                  stroke="#111318"
                  strokeWidth="4"
                  paintOrder="stroke"
                  style={{ fontFamily: "'Geist Mono', ui-monospace, monospace" }}
                >
                  {label}
                </text>
              </g>
            );
          })}
          <circle cx={cx} cy={cy} r="2.5" fill="#10B981" />
        </svg>
      ) : (
        <div style={{ height }} />
      )}
      {hovered && hovered.cluster ? (
        <div
          role="tooltip"
          className="wd-raised pointer-events-none absolute z-10 w-[230px] rounded-lg border p-3 shadow-lg shadow-black/40"
          style={{
            left: clamp(hovered.x + 8 - 115, 4, Math.max(4, W - 226)),
            top: hovered.y > cy ? hovered.y - 12 : hovered.y + 36,
            transform: hovered.y > cy ? 'translateY(-100%)' : 'none',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="wd-mono text-[14px] font-semibold text-slate-50">{hovered.symbol}</span>
            <span className="text-[13px] text-slate-400">{ro(hovered.count, 'cumpărător', 'cumpărători')}</span>
          </div>
          <ul className="mt-2 space-y-1">
            {hovered.cluster.actors.map((entry) => (
              <li key={entry.actor.id} className="flex items-center justify-between gap-2 text-[13px]">
                <span className="truncate text-slate-200">{entry.actor.name}</span>
                <span className="shrink-0 text-slate-400">{KIND_META[entry.actor.kind].label}</span>
              </li>
            ))}
          </ul>
          <div className="mt-2 text-[13px] text-slate-400">
            Valoare cumulată <span className="wd-mono text-slate-200">{compact(hovered.cluster.totalUsd)} $</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Un simbol cu confluență: cine a cumpărat, cât, și cel mai bun scor. */
function ClusterItem({ cluster, evaluations, onSelect }) {
  const bestEval = cluster.best ? evaluations[cluster.best.id] : null;
  return (
    <li>
      <button
        type="button"
        onClick={() => onSelect(cluster.symbol)}
        className="block w-full px-4 py-3 text-left transition-colors hover:bg-white/[0.03]"
      >
        <span className="flex items-center justify-between gap-3">
          <span className="wd-mono text-[15px] font-semibold text-slate-50">{cluster.symbol}</span>
          <Tag tone="gold" icon={Layers}>
            ×{cluster.count}
          </Tag>
        </span>
        <span className="mt-2 flex flex-wrap gap-1.5">
          {cluster.actors.map((entry) => {
            const ActorIcon = KIND_META[entry.actor.kind].Icon;
            return (
              <span
                key={entry.actor.id}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-800 px-2 py-0.5 text-[13px] text-slate-300"
              >
                <ActorIcon size={13} aria-hidden="true" />
                {entry.actor.name}
              </span>
            );
          })}
        </span>
        <span className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[13px] text-slate-400">
          <span>
            Valoare cumulată <span className="wd-mono text-slate-200">{compact(cluster.totalUsd)} $</span>
          </span>
          {bestEval ? (
            <span>
              Cel mai bun scor <span className="wd-mono text-slate-200">{bestEval.score}</span>
              {bestEval.late ? <span className="text-red-300"> (DO NOT CHASE)</span> : null}
            </span>
          ) : null}
        </span>
      </button>
    </li>
  );
}

/** Radarul de confluență și lista simbolurilor cu 2+ cumpărători distincți în ultimele 30 de zile. */
function ConfluencePanel({ clusters, evaluations, onSelect, liveMode }) {
  const multi = clusters.filter((cluster) => cluster.count >= 2);
  return (
    <section className="wd-panel overflow-hidden rounded-xl" aria-labelledby="wd-conf-title">
      <PanelHeader
        id="wd-conf-title"
        icon={Radar}
        iconClass="text-amber-400"
        title="Multi-Whale Confluence"
        aside={
          <span className="wd-mono shrink-0 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[13px] text-amber-300">
            {multi.length}
          </span>
        }
      >
        {liveMode
          ? 'Simboluri cumpărate din piață (cod P) de mai mulți insideri distincți în ultimele 30 de zile. Alertele simulate nu intră în calcul.'
          : 'Simboluri cumpărate de mai multe entități smart money în ultimele 30 de zile.'}
      </PanelHeader>
      <RadarScope clusters={clusters} onSelect={onSelect} />
      <p className="px-4 pb-3 text-[13px] text-slate-400">
        Mai aproape de centru înseamnă mai mulți cumpărători; zona aurie marchează confluența (2+). Apasă un simbol ca să-l
        găsești în feed.
      </p>
      <ul className="wd-divide border-t" data-testid="confluence-list">
        {multi.length === 0 ? (
          <li className="px-4 py-4 text-[13px] text-slate-400">
            {liveMode
              ? 'Nicio confluență reală acum: niciun simbol nu are 2 sau mai mulți insideri care au cumpărat în ultimele 30 de zile.'
              : 'Nicio confluență activă. Simulează alerte noi ca să vezi clustere formându-se.'}
          </li>
        ) : (
          multi.map((cluster) => <ClusterItem key={cluster.symbol} cluster={cluster} evaluations={evaluations} onSelect={onSelect} />)
        )}
      </ul>
    </section>
  );
}

/** Suma compactă cu semn explicit: „+2,2 mil.”, „−347,2 mil.”, „0”. */
function signedCompact(value) {
  if (!Number.isFinite(value)) return '—';
  return value > 0 ? `+${compact(value)}` : compact(value);
}

/**
 * Fluxul insiderilor pe ultimele 90 de zile, pe simbol: vânzările din piață (cod S) spre stânga,
 * cumpărările (cod P) spre dreapta, pe o scară liniară comună tuturor simbolurilor.
 * Vânzările sunt des planificate (10b5-1) sau pentru taxe: sunt context, nu semnale.
 */
function InsiderFlowPanel({ insiderData, data }) {
  const [hover, setHover] = useState(null);
  const items = SYMBOLS.map((symbol) => ({ symbol, analysis: insiderData[symbol] || null }));
  let scale = 0;
  for (const item of items) {
    if (item.analysis) scale = Math.max(scale, item.analysis.flow.buys.value, item.analysis.flow.sells.value);
  }
  const loaded = items.filter((item) => item.analysis);
  let rows = 0;
  let ignored = 0;
  let duplicates = 0;
  for (const item of loaded) {
    rows += item.analysis.rawCount;
    ignored += item.analysis.ignored;
    duplicates += item.analysis.duplicates;
  }
  const capped = loaded.filter((item) => item.analysis.rawCount >= INSIDER_PAGE_LIMIT).map((item) => item.symbol);
  const width = (value) => (scale > 0 && value > 0 ? `max(2px, calc(${(value / scale) * 50}% - 2px))` : '0px');
  return (
    <section className="wd-panel overflow-hidden rounded-xl" aria-labelledby="wd-flow-title" data-testid="insider-flow">
      <PanelHeader id="wd-flow-title" icon={Scale} iconClass="text-slate-300" title="Flux insideri · 90 de zile">
        Cumpărări și vânzări din piață raportate pe SEC Form 4. Vânzările sunt des planificate sau pentru taxe, deci contează ca
        context; doar cumpărările devin semnale.
      </PanelHeader>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 pb-2 pt-3 text-[13px] text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-[3px] bg-red-500" aria-hidden="true" />
          Vânzări (cod S)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-[3px] bg-emerald-500" aria-hidden="true" />
          Cumpărări (cod P)
        </span>
        {scale > 0 ? <span className="ml-auto">Scară comună, maxim {compact(scale)} $</span> : null}
      </div>
      <ul className="wd-divide border-t">
        {items.map(({ symbol, analysis }) => {
          const tipId = `wd-flow-tip-${finnhubSymbol(symbol)}`;
          if (!analysis) {
            return (
              <li key={symbol} data-symbol={symbol} className="flex items-baseline justify-between gap-3 px-4 py-3">
                <span className="wd-mono text-[14px] font-semibold text-slate-100">{symbol}</span>
                <span className="text-[13px] text-slate-500">{data.kind === 'loading' || data.kind === 'stale' || data.kind === 'live' ? 'Se încarcă…' : 'Fără date Form 4'}</span>
              </li>
            );
          }
          const { buys, sells, net, lastFiledAt } = analysis.flow;
          const empty = buys.count + sells.count === 0;
          const open = hover === symbol;
          return (
            <li
              key={symbol}
              data-symbol={symbol}
              tabIndex={0}
              aria-describedby={open ? tipId : undefined}
              onMouseEnter={() => setHover(symbol)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(symbol)}
              onBlur={() => setHover(null)}
              className="relative px-4 py-3 outline-none transition-colors hover:bg-white/[0.02] focus-visible:bg-white/[0.03]"
            >
              <div className="flex items-baseline justify-between gap-3">
                <span className="wd-mono text-[14px] font-semibold text-slate-100">{symbol}</span>
                {empty ? (
                  <span className="text-[13px] text-slate-500">Nicio tranzacție din piață</span>
                ) : (
                  <span className="text-[13px] text-slate-400">
                    Net <span className="wd-mono text-slate-100">{signedCompact(net)} $</span>
                  </span>
                )}
              </div>
              <div className="relative mt-2 h-2.5" aria-hidden="true">
                <span className="absolute inset-y-[-3px] left-1/2 w-px bg-slate-500" />
                <span className="absolute inset-y-0 rounded-l-[4px] bg-red-500" style={{ right: 'calc(50% + 2px)', width: width(sells.value) }} />
                <span className="absolute inset-y-0 rounded-r-[4px] bg-emerald-500" style={{ left: 'calc(50% + 2px)', width: width(buys.value) }} />
              </div>
              {empty ? null : (
                <div className="mt-1.5 flex flex-wrap justify-between gap-x-3 text-[13px] text-slate-400">
                  <span>
                    Vânzări <span className="wd-mono text-slate-200">{compact(sells.value)} $</span>
                  </span>
                  <span>
                    Cumpărări <span className="wd-mono text-slate-200">{compact(buys.value)} $</span>
                  </span>
                </div>
              )}
              {open ? (
                <div
                  id={tipId}
                  role="tooltip"
                  className="wd-raised pointer-events-none absolute left-4 right-4 top-full z-10 -mt-1 rounded-lg border p-3 text-[13px] shadow-lg shadow-black/40"
                >
                  <div className="font-medium text-slate-100">{symbol} · ultimele 90 de zile</div>
                  <div className="mt-1 text-slate-300">
                    Cumpărări: <span className="wd-mono">{compact(buys.value)} $</span>, {ro(buys.count, 'tranzacție', 'tranzacții')},{' '}
                    {ro(buys.people, 'persoană', 'persoane')}
                  </div>
                  <div className="text-slate-300">
                    Vânzări: <span className="wd-mono">{compact(sells.value)} $</span>, {ro(sells.count, 'tranzacție', 'tranzacții')},{' '}
                    {ro(sells.people, 'persoană', 'persoane')}
                  </div>
                  <div className="mt-1 text-slate-400">
                    {Number.isFinite(lastFiledAt) ? `Ultima depunere: ${dateLabel(lastFiledAt)}. ` : ''}
                    {ro(analysis.rawCount, 'rând Form 4 descărcat', 'rânduri Form 4 descărcate')} pe 365 de zile.
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {loaded.length ? (
        <p className="border-t px-4 py-3 text-[13px] text-slate-400">
          {ro(rows, 'rând Form 4 analizat', 'rânduri Form 4 analizate')}; {ro(ignored, 'rând ignorat', 'rânduri ignorate')} (granturi,
          exerciții de opțiuni, rețineri fiscale, cadouri sau derivate){duplicates ? `; ${ro(duplicates, 'duplicat eliminat', 'duplicate eliminate')}` : ''}.
          {capped.length
            ? ` Finnhub întoarce cel mult ${INSIDER_PAGE_LIMIT} de rânduri pe cerere, deci istoricul poate fi incomplet pentru ${capped.join(', ')}; ziua cea mai veche din pagină, posibil tăiată, nu intră în calcule.`
            : ''}
        </p>
      ) : null}
    </section>
  );
}

const LOG_DOTS = {
  system: 'bg-slate-400',
  alert: 'bg-emerald-500',
  late: 'bg-red-500',
  confluence: 'bg-amber-500',
  ticket: 'bg-slate-200',
  copy: 'bg-emerald-500',
  live: 'bg-slate-500',
};

/** Alertele simulate, resetarea și jurnalul sesiunii. */
function SimulationPanel({ liveMode, live, auto, setAuto, onReset, log, simCount }) {
  return (
    <section className="wd-panel overflow-hidden rounded-xl" aria-labelledby="wd-sim-title">
      <PanelHeader id="wd-sim-title" icon={Activity} iconClass="text-emerald-400" title={liveMode ? 'Alerte simulate și jurnal' : 'Simulare live'}>
        {liveMode
          ? `Cotațiile vin de la Finnhub la fiecare 30 de secunde, tranzacțiile Form 4 la 30 de minute${live ? '' : ' (acum pe pauză)'}. Alertele simulate sunt marcate SIMULARE și nu intră în confluență.`
          : `Prețurile se mișcă la fiecare 2 secunde${live ? '' : ' (acum pe pauză)'}; scorurile, etichetele și radarul se recalculează instant.`}
      </PanelHeader>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
        <Switch checked={auto} onChange={setAuto} label="Alertă automată la 20 s" />
        <button
          type="button"
          onClick={onReset}
          disabled={liveMode && simCount === 0}
          className="inline-flex h-11 items-center gap-2 rounded-lg border border-slate-700 px-3 text-[14px] text-slate-200 transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:border-slate-800 disabled:text-slate-500"
        >
          <RotateCcw size={15} aria-hidden="true" />
          {liveMode ? 'Șterge alertele simulate' : 'Resetează feed-ul'}
        </button>
      </div>
      <div className="border-t px-4 pb-4 pt-3">
        <h3 className="mb-2 flex items-center gap-2 text-[13px] font-medium text-slate-300">
          <Clock size={14} aria-hidden="true" />
          Jurnal sesiune
        </h3>
        <ol className="wd-scroll max-h-[264px] space-y-2 overflow-y-auto pr-1" data-testid="session-log">
          {log.map((entry) => (
            <li key={entry.id} className="grid grid-cols-[auto_auto_minmax(0,1fr)] items-baseline gap-x-2.5 text-[13px]">
              <span className="wd-mono text-slate-500">{timeLabel(entry.t)}</span>
              <span className={`h-1.5 w-1.5 translate-y-[-2px] rounded-full ${LOG_DOTS[entry.kind] || 'bg-slate-500'}`} aria-hidden="true" />
              <span className="text-slate-300">{entry.text}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** Regulile scorului în modul Demo (entități fictive cu istoric inventat). */
const METHOD_ROWS_DEMO = [
  { name: 'Win rate al entității', max: '45 p', rule: 'Liniar între 35% (0 p) și 85% (45 p), din tranzacțiile închise urmărite.' },
  { name: 'Prospețimea raportării', max: '30 p', rule: 'Pornește de la 30 p la depunere și se înjumătățește la fiecare 7 zile.' },
  { name: 'Preț față de balenă', max: '25 p', rule: 'Sub prețul balenei: 25 p. Peste: scade liniar până la 0 p la +15%.' },
];

/** Regulile scorului în modul Live, calculate din tranzacțiile Form 4 reale. */
const METHOD_ROWS_LIVE = [
  {
    name: 'Win rate al insiderului',
    max: '45 p',
    rule: 'Din celelalte cumpărări și vânzări din piață ale aceleiași persoane pe simbol (365 de zile): o cumpărare reușește dacă prețul de azi e peste prețul plătit, o vânzare dacă e sub. Estimare (reușite + 2) / (tranzacții + 4), apoi liniar între 35% (0 p) și 85% (45 p).',
  },
  {
    name: 'Prospețimea depunerii',
    max: '30 p',
    rule: '30 p în ziua depunerii Form 4, apoi se înjumătățește la fiecare 7 zile (zile calendaristice la New York).',
  },
  {
    name: 'Preț față de insider',
    max: '25 p',
    rule: 'Sub prețul mediu plătit de insider (VWAP-ul loturilor din aceeași zi): 25 p. Peste: scade liniar până la 0 p la +15%.',
  },
];

function MethodologyPanel({ liveMode }) {
  const rows = liveMode ? METHOD_ROWS_LIVE : METHOD_ROWS_DEMO;
  return (
    <section className="wd-panel overflow-hidden rounded-xl" aria-labelledby="wd-method-title">
      <PanelHeader id="wd-method-title" icon={Gauge} iconClass="text-slate-300" title="Cum se calculează scorul">
        Un model euristic transparent, nu o predicție garantată.
      </PanelHeader>
      <dl className="wd-divide">
        {rows.map((row) => (
          <div key={row.name} className="px-4 py-3">
            <dt className="flex items-baseline justify-between gap-3 text-[13px] font-medium text-slate-200">
              {row.name}
              <span className="wd-mono font-normal text-slate-400">{row.max}</span>
            </dt>
            <dd className="mt-0.5 text-[13px] text-slate-400">{row.rule}</dd>
          </div>
        ))}
        <div className="px-4 py-3">
          <dt className="flex items-center gap-1.5 text-[13px] font-medium text-red-300">
            <OctagonAlert size={14} aria-hidden="true" />
            DO NOT CHASE (Late)
          </dt>
          <dd className="mt-0.5 text-[13px] text-slate-400">
            {liveMode
              ? 'Form 4 depus acum peste 14 zile sau preț urcat cu peste 15% față de prețul plătit de insider. Tichetul permite atunci doar Buy Limit.'
              : 'Raportat acum peste 14 zile sau preț urcat cu peste 15% față de prețul balenei. Tichetul permite atunci doar Buy Limit.'}
          </dd>
        </div>
        {liveMode ? (
          <div className="px-4 py-3">
            <dt className="flex items-center gap-1.5 text-[13px] font-medium text-slate-200">
              <Database size={14} aria-hidden="true" />
              Sursa datelor
            </dt>
            <dd className="mt-0.5 text-[13px] text-slate-400">
              Finnhub: /quote la fiecare 30 de secunde și /stock/insider-transactions la 30 de minute, pentru ultimele 365 de zile (cel
              mult {INSIDER_PAGE_LIMIT} de rânduri pe simbol). Contează doar codurile P și S, fără derivate; granturile, exercițiile
              de opțiuni, reținerile fiscale și cadourile sunt ignorate. Fondurile (13F) și Congresul nu sunt în planul gratuit, deci
              apar doar ca alerte simulate.
            </dd>
          </div>
        ) : null}
        <div className="px-4 py-3">
          <dt className="flex items-center gap-1.5 text-[13px] font-medium text-slate-200">
            <Ticket size={14} aria-hidden="true" />
            Regula tichetului
          </dt>
          <dd className="mt-0.5 text-[13px] text-slate-400">
            Stop-Loss la −8% și Take-Profit la +22% față de intrare: raport 1 : {fmt(REWARD_RISK, 2)}, break-even la{' '}
            {pct(BREAKEVEN_WIN_RATE, 1, false)} tranzacții reușite.
          </dd>
        </div>
      </dl>
    </section>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * 20. GENERATORUL DE TICHET XTB (MODAL)
 * ──────────────────────────────────────────────────────────────────────────── */

/** O linie de nivel pe scara de preț (TP, intrare, SL). */
function Level({ y, color, label, value, placement }) {
  return (
    <>
      <div className={`absolute left-7 right-3 h-px ${color}`} style={{ top: y }} />
      <div
        className="absolute left-9 right-3 flex items-baseline justify-between gap-2 text-[13px] leading-[18px]"
        style={{ top: placement === 'below' ? y + 4 : y - 22 }}
      >
        <span className="text-slate-300">{label}</span>
        <span className="wd-mono text-slate-50">{fmt(value, 2)}</span>
      </div>
    </>
  );
}

/** Scara verticală a tranzacției: zona de profit până la TP, zona de risc până la SL, plus balena și prețul live. */
function PriceLadder({ entry, sl, tp, whale, live, valid, whaleLabel = 'Balenă' }) {
  const height = 288;
  if (!valid) {
    return (
      <div className="wd-sunken grid place-items-center rounded-lg border px-4 text-center text-[13px] text-slate-400" style={{ height }}>
        Introdu un preț de intrare valid ca să vezi nivelurile.
      </div>
    );
  }
  const values = [sl, tp, whale, live, entry];
  const low = Math.min(...values);
  const high = Math.max(...values);
  const pad = (high - low) * 0.08 || high * 0.05;
  const top = high + pad;
  const bottom = low - pad;
  const y = (value) => 12 + ((top - value) / (top - bottom)) * (height - 24);
  const yTp = y(tp);
  const yEntry = y(entry);
  const ySl = y(sl);
  return (
    <div>
      <div
        className="wd-sunken relative overflow-hidden rounded-lg border"
        style={{ height }}
        role="img"
        aria-label={`Take-profit ${fmt(tp, 2)} dolari, intrare ${fmt(entry, 2)}, stop-loss ${fmt(sl, 2)}, preț ${whaleLabel.toLowerCase()} ${fmt(whale, 2)}, preț live ${fmt(live, 2)}`}
      >
        <div className="absolute inset-x-0 bg-emerald-500/[0.07]" style={{ top: yTp, height: Math.max(0, yEntry - yTp) }} />
        <div className="absolute inset-x-0 bg-red-500/[0.09]" style={{ top: yEntry, height: Math.max(0, ySl - yEntry) }} />
        <div className="absolute left-4 w-1.5 rounded-full bg-emerald-500/70" style={{ top: yTp, height: Math.max(2, yEntry - yTp - 1) }} />
        <div className="absolute left-4 w-1.5 rounded-full bg-red-500/70" style={{ top: yEntry + 1, height: Math.max(2, ySl - yEntry - 1) }} />
        <Level y={yTp} color="bg-emerald-400" label="TP +22%" value={tp} placement="below" />
        <Level y={yEntry} color="bg-slate-100" label="Intrare" value={entry} placement="above" />
        <Level y={ySl} color="bg-red-400" label="SL −8%" value={sl} placement="above" />
        <span
          className="absolute left-[13px] h-3 w-3 -translate-y-1/2 rounded-full border-2 border-slate-200 bg-[#0C0E12]"
          style={{ top: y(whale) }}
          aria-hidden="true"
        />
        <span className="absolute left-[14px] h-2.5 w-2.5 -translate-y-1/2 rounded-full bg-slate-100" style={{ top: y(live) }} aria-hidden="true" />
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full border-2 border-slate-200" aria-hidden="true" />
          {whaleLabel} <span className="wd-mono text-slate-200">{fmt(whale, 2)}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-slate-100" aria-hidden="true" />
          Live <span className="wd-mono text-slate-200">{fmt(live, 2)}</span>
        </span>
      </div>
    </div>
  );
}

/** O cifră din tichet, cu iconița și culoarea ei de stare acolo unde contează. */
function Fig({ label, value, sub, icon: Icon, iconClass, testId }) {
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-1.5 text-[13px] text-slate-400">
        {Icon ? <Icon size={14} className={iconClass} aria-hidden="true" /> : null}
        {label}
      </dt>
      <dd className="wd-mono mt-0.5 whitespace-nowrap text-[16px] font-medium text-slate-50" data-testid={testId}>
        {value}
      </dd>
      {sub ? <dd className="text-[13px] text-slate-400">{sub}</dd> : null}
    </div>
  );
}

/** Un buton mic care pune o limită de preț uzuală. */
function QuickLimit({ onClick, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="wd-mono h-9 whitespace-nowrap rounded-md border border-slate-800 px-2.5 text-[13px] text-slate-300 transition-colors hover:border-slate-600 hover:text-slate-100"
    >
      {children}
    </button>
  );
}

function TicketModal({ signal, evaluation, quote, fx, config, sizing, market, sequence, liveMode, onClose, onCopied }) {
  const titleId = useId();
  const dialogRef = useRef(null);
  const previewRef = useRef(null);
  const copyRef = useRef(null);
  const [initial] = useState(() => defaultOrder(signal, evaluation, quote.price));
  const [orderType, setOrderType] = useState(initial.type);
  const [limitRaw, setLimitRaw] = useState(initial.limit.toFixed(2));
  const [expiry, setExpiry] = useState('gtc');
  const [ack, setAck] = useState(false);
  const [copyState, setCopyState] = useState('idle');
  const [openedAt] = useState(() => new Date());
  const ticketId = useMemo(() => makeTicketId(openedAt, sequence), [openedAt, sequence]);

  // Focus în dialog, Escape închide, Tab rămâne în interior, pagina din spate nu derulează.
  useEffect(() => {
    const previous = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    if (dialogRef.current) dialogRef.current.focus();
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'Tab') {
        trapFocus(event, dialogRef.current);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previous && typeof previous.focus === 'function') previous.focus();
    };
  }, [onClose]);

  // Mesajul „Copiat” revine la eticheta normală după câteva secunde.
  useEffect(() => {
    if (copyState !== 'copied') return undefined;
    const timer = window.setTimeout(() => setCopyState('idle'), 2600);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  const late = evaluation.late;
  const currency = config.currency;
  const live = quote.price;
  const company = UNIVERSE[signal.symbol].name;
  const entry = orderType === 'market' ? live : parseNumber(limitRaw);
  const entryValid = Number.isFinite(entry) && entry > 0;
  const valueAcc = sizing.valid ? sizing.value : NaN;
  const valueUsd = currency === 'EUR' ? valueAcc * fx : valueAcc;
  const qty = entryValid && Number.isFinite(valueUsd) ? valueUsd / entry : NaN;
  const whole = Number.isFinite(qty) ? Math.floor(qty + 1e-9) : 0;
  const sl = entryValid ? entry * (1 - SL_PCT) : NaN;
  const tp = entryValid ? entry * (1 + TP_PCT) : NaN;
  const riskAcc = valueAcc * SL_PCT;
  const rewardAcc = valueAcc * TP_PCT;
  const fxCost = currency === 'EUR' ? valueAcc * FX_FEE : 0;
  const midpoint = round2((live + signal.whalePrice) / 2);
  const limitAboveLive = orderType === 'limit' && entryValid && entry > live;
  const farFromLive = entryValid && Math.abs(entry - live) / live > 0.2;
  const tooSmall = sizing.valid && valueAcc < MIN_ORDER_HINT;
  const marketClosed = orderType === 'market' && market.state !== 'open';
  const canCopy = sizing.valid && entryValid && (!late || ack);
  const reasons = lateReasons(evaluation, signal);
  const simulated = liveMode && !signal.real;
  const refName = signal.real ? 'insiderului' : 'balenei';
  const quoteAge = quote.real && Number.isFinite(quote.at) ? openedAt.getTime() - quote.at : 0;
  let dataLine = 'Date: mod demo, prețuri simulate și entități fictive';
  if (liveMode) {
    const priceSource = quote.real && Number.isFinite(quote.at) ? `preț Finnhub (cotație din ${timeLabel(quote.at)})` : 'preț Finnhub';
    const signalSource = signal.real
      ? `semnal SEC Form 4 depus ${dateLabel(signal.filedAt)}`
      : 'semnal generat local';
    dataLine = `Date: ${priceSource}; ${signalSource}`;
  }

  const text = ticketText({
    ticketId,
    symbol: signal.symbol,
    company,
    orderType,
    expiry,
    entry,
    qty,
    whole,
    valueUsd,
    valueAcc,
    currency,
    sl,
    tp,
    riskAcc,
    rewardAcc,
    actorName: signal.actor.name,
    source: signal.source,
    score: evaluation.score,
    late,
    openedAt,
    simulated,
    dataLine,
  });

  const handleCopy = async () => {
    if (!canCopy) return;
    const ok = await copyText(text);
    if (copyRef.current) copyRef.current.focus();
    if (ok) {
      setCopyState('copied');
      onCopied({ ok: true, symbol: signal.symbol, orderType });
    } else {
      setCopyState('manual');
      selectNodeText(previewRef.current);
      onCopied({ ok: false, symbol: signal.symbol, orderType });
    }
  };

  const notes = [];
  if (!sizing.valid) notes.push({ tone: 'red', text: 'Setează un capital și un risc valide în bara de portofoliu.' });
  if (!entryValid) notes.push({ tone: 'red', text: 'Introdu un preț de intrare mai mare decât 0.' });
  if (limitAboveLive) {
    notes.push({ tone: 'neutral', text: 'Limita e peste prețul live. Un Buy Limit se plasează de regulă sub piață: coboară limita sau alege Market.' });
  }
  if (farFromLive) notes.push({ tone: 'neutral', text: 'Prețul de intrare e la peste 20% de prețul live; verifică valoarea.' });
  if (tooSmall) notes.push({ tone: 'neutral', text: 'Valoare foarte mică: verifică ordinul minim acceptat în xStation 5.' });
  if (marketClosed) notes.push({ tone: 'neutral', text: `NYSE e ${market.label}: un ordin Market se execută abia la următoarea sesiune, la prețul de atunci.` });
  if (quoteAge > STALE_QUOTE_MS) {
    notes.push({ tone: 'neutral', text: `Cotația Finnhub e salvată ${ageLabel(quoteAge)}: verifică prețul în xStation 5 înainte de ordin.` });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid="ticket"
        className="wd-modal wd-panel relative flex max-h-[94vh] w-full flex-col overflow-hidden rounded-t-2xl outline-none sm:max-w-[780px] sm:rounded-2xl"
      >
        <div className="flex items-start gap-3 border-b px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 id={titleId} className="text-[18px] font-semibold text-slate-50">
                Tichet de execuție XTB
              </h2>
              <span className="wd-mono text-[13px] text-slate-400">{ticketId}</span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px] text-slate-400">
              <span className="wd-mono text-[15px] font-semibold text-slate-100">{signal.symbol}</span>
              <span>{company}</span>
              <span className="text-slate-300">{signal.actor.name}</span>
              <span>AI Accuracy {evaluation.score}/100</span>
              {evaluation.better ? (
                <Tag tone="emerald" icon={BadgeCheck}>
                  Better than Whale Price
                </Tag>
              ) : null}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Închide tichetul"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-slate-400 transition-colors hover:bg-white/5 hover:text-slate-100"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="wd-scroll flex-1 overflow-y-auto px-5 py-5">
          {simulated ? (
            <div
              className="mb-5 flex items-start gap-3 rounded-lg border border-dashed border-slate-500 px-4 py-3 text-[13px]"
              data-testid="ticket-simulated"
            >
              <FlaskConical size={18} className="mt-0.5 shrink-0 text-slate-300" aria-hidden="true" />
              <div>
                <div className="font-semibold text-slate-100">SIMULARE: alertă generată local</div>
                <div className="mt-0.5 text-slate-400">
                  Prețul de piață e real (Finnhub), dar în spatele alertei nu există o tranzacție reală. Folosește tichetul doar ca
                  exercițiu; textul copiat poartă același avertisment.
                </div>
              </div>
            </div>
          ) : null}

          {late ? (
            <div className="mb-5 flex items-start gap-3 rounded-lg border border-red-500/45 bg-red-500/10 px-4 py-3 text-[13px]">
              <ShieldAlert size={18} className="mt-0.5 shrink-0 text-red-400" aria-hidden="true" />
              <div>
                <div className="font-semibold text-red-200">Semnal marcat DO NOT CHASE (Late)</div>
                <div className="mt-0.5 text-red-200/80">
                  {capitalize(reasons.join('; '))}. Ordinul Market este dezactivat; tichetul folosește doar Buy Limit, la prețul{' '}
                  {refName} sau sub piață.
                </div>
              </div>
            </div>
          ) : null}

          <div className="grid gap-6 sm:grid-cols-[minmax(0,1fr)_230px]">
            <div className="min-w-0 space-y-5">
              <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
                <div>
                  <div id={`${titleId}-type`} className="mb-1.5 text-[13px] text-slate-400">
                    Tip ordin
                  </div>
                  <Segmented
                    labelledBy={`${titleId}-type`}
                    value={orderType}
                    onChange={setOrderType}
                    options={[
                      { value: 'limit', label: 'Buy Limit' },
                      {
                        value: 'market',
                        label: 'Market',
                        disabled: late,
                        title: late ? 'Dezactivat pentru semnalele DO NOT CHASE' : 'Execuție imediată la prețul pieței',
                      },
                    ]}
                  />
                </div>
                {orderType === 'limit' ? (
                  <div>
                    <div id={`${titleId}-exp`} className="mb-1.5 text-[13px] text-slate-400">
                      Valabilitate
                    </div>
                    <Segmented
                      labelledBy={`${titleId}-exp`}
                      value={expiry}
                      onChange={setExpiry}
                      options={[
                        { value: 'gtc', label: 'GTC' },
                        { value: 'day', label: 'Doar azi' },
                      ]}
                    />
                  </div>
                ) : null}
              </div>

              <div>
                <label htmlFor={`${titleId}-entry`} className="mb-1.5 block text-[13px] text-slate-400">
                  {orderType === 'limit' ? 'Preț limită (USD)' : `Preț de piață (USD, ${liveMode ? 'Finnhub' : 'live'})`}
                </label>
                {orderType === 'limit' ? (
                  <input
                    id={`${titleId}-entry`}
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    value={limitRaw}
                    onChange={(event) => setLimitRaw(event.target.value)}
                    aria-invalid={!entryValid}
                    className="wd-input wd-mono h-11 w-full max-w-[220px] rounded-lg px-3"
                  />
                ) : (
                  <div
                    id={`${titleId}-entry`}
                    className="wd-input wd-mono flex h-11 w-full max-w-[220px] items-center justify-between rounded-lg px-3 text-slate-100"
                  >
                    {fmt(live, 2)}
                    <span className="text-[13px] text-emerald-300">{quote.real && Number.isFinite(quote.at) ? timeLabel(quote.at) : 'live'}</span>
                  </div>
                )}
                {orderType === 'limit' ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <QuickLimit onClick={() => setLimitRaw(signal.whalePrice.toFixed(2))}>
                      {signal.real ? 'Preț insider' : 'Preț balenă'} {fmt(signal.whalePrice, 2)}
                    </QuickLimit>
                    {!late && live > signal.whalePrice ? (
                      <QuickLimit onClick={() => setLimitRaw(midpoint.toFixed(2))}>Mijloc {fmt(midpoint, 2)}</QuickLimit>
                    ) : null}
                    <QuickLimit onClick={() => setLimitRaw((live * 0.98).toFixed(2))}>Live −2% {fmt(live * 0.98, 2)}</QuickLimit>
                  </div>
                ) : null}
              </div>

              <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
                <Fig
                  label="Valoare poziție"
                  value={money(valueAcc, currency)}
                  sub={currency === 'EUR' ? `≈ ${money(valueUsd, 'USD')}` : sizing.valid ? `${pct(sizing.share, 1, false)} din capital` : null}
                  testId="ticket-value"
                />
                <Fig label="Cantitate" value={`${fmt(qty, 4)} buc.`} sub="acțiuni fracționare" testId="ticket-qty" />
                <Fig
                  label="Acțiuni întregi"
                  value={`${whole} buc.`}
                  sub={whole === 0 ? 'sub prețul unei acțiuni' : `≈ ${money(whole * entry, 'USD')}`}
                />
                <Fig
                  label="Stop-Loss (−8%)"
                  value={money(sl, 'USD')}
                  sub={`pierdere ${money(riskAcc, currency)}`}
                  icon={ShieldAlert}
                  iconClass="text-red-400"
                  testId="ticket-sl"
                />
                <Fig
                  label="Take-Profit (+22%)"
                  value={money(tp, 'USD')}
                  sub={`profit ${money(rewardAcc, currency)}`}
                  icon={Target}
                  iconClass="text-emerald-400"
                  testId="ticket-tp"
                />
                <Fig label="Risc : câștig" value={`1 : ${fmt(REWARD_RISK, 2)}`} sub={`break-even la ${pct(BREAKEVEN_WIN_RATE, 1, false)} reușite`} />
              </dl>

              {currency === 'EUR' ? (
                <p className="flex items-start gap-1.5 text-[13px] text-slate-400">
                  <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                  Cont în EUR: acțiunea se cumpără în USD, la cursul {fmt(fx, 4)}
                  {liveMode ? ' (introdus manual în Setări)' : ''}. Cost de conversie estimat 0,5%, adică{' '}
                  {money(fxCost, 'EUR')}; verifică tabelul de comisioane din xStation 5.
                </p>
              ) : null}

              {notes.length ? (
                <ul className="space-y-1.5 text-[13px]">
                  {notes.map((note) => (
                    <li key={note.text} className={`flex items-start gap-1.5 ${note.tone === 'red' ? 'text-red-300' : 'text-slate-300'}`}>
                      {note.tone === 'red' ? (
                        <TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                      ) : (
                        <Info size={14} className="mt-0.5 shrink-0 text-slate-400" aria-hidden="true" />
                      )}
                      {note.text}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>

            <PriceLadder
              entry={entry}
              sl={sl}
              tp={tp}
              whale={signal.whalePrice}
              live={live}
              valid={entryValid}
              whaleLabel={signal.real ? 'Insider' : 'Balenă'}
            />
          </div>

          <div className="mt-6">
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <span className="text-slate-400">Parametri pentru xStation 5</span>
              {copyState === 'manual' ? <span className="text-red-300">Copierea a fost blocată: textul e selectat, apasă Ctrl+C.</span> : null}
            </div>
            <pre
              ref={previewRef}
              data-testid="ticket-text"
              className="wd-sunken wd-mono wd-scroll max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg border p-3 text-[13px] leading-6 text-slate-200"
            >
              {text}
            </pre>
          </div>

          {late ? (
            <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-lg border border-red-500/30 px-4 py-3 text-[13px] text-slate-200">
              <input
                type="checkbox"
                checked={ack}
                onChange={(event) => setAck(event.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-red-500"
              />
              Confirm că intru după ce semnalul a expirat și folosesc doar Buy Limit, cu stop-loss la −8%.
            </label>
          ) : null}
        </div>

        <div className="flex flex-col-reverse gap-2 border-t px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            onClick={onClose}
            className="h-11 rounded-lg border border-slate-700 px-4 text-[14px] font-medium text-slate-200 transition-colors hover:bg-white/5"
          >
            Închide
          </button>
          <button
            ref={copyRef}
            type="button"
            onClick={handleCopy}
            disabled={!canCopy}
            data-testid="copy-ticket"
            className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-emerald-500 px-5 text-[14px] font-semibold text-emerald-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
          >
            {copyState === 'copied' ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
            {copyState === 'copied' ? 'Parametri copiați' : 'Copiază parametrii pentru XTB'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * 21. SETĂRI: SURSA DATELOR, CHEIA API FINNHUB, CURSUL EUR/USD
 * ──────────────────────────────────────────────────────────────────────────── */

/** Mesajul afișat după testarea unei chei; „validă” apare doar la succes. */
function keyTestMessage(test) {
  if (!test) return null;
  if (test.state === 'testing') return { tone: 'neutral', text: 'Se verifică cheia la Finnhub…' };
  if (test.state === 'empty') return { tone: 'red', text: 'Introdu o cheie înainte de test.' };
  const result = test.result;
  if (result.ok) {
    return {
      tone: 'emerald',
      text: result.viaProxy
        ? `Cheia de pe server e validă: proxy-ul a răspuns, iar NVDA cotează acum ${money(result.price, 'USD')}.`
        : `Cheie validă: Finnhub a răspuns, iar NVDA cotează acum ${money(result.price, 'USD')}.`,
    };
  }
  switch (result.kind) {
    case 'auth':
      return {
        tone: 'red',
        text: result.viaProxy
          ? 'Finnhub a respins cheia de pe server (401). Verifică FINNHUB_API_KEY în Vercel și fă un redeploy.'
          : 'Finnhub a respins cheia (401). Verifică dacă ai copiat-o complet din dashboard.',
      };
    case 'server-key':
      return {
        tone: 'red',
        text: 'Pe server nu e setată variabila FINNHUB_API_KEY. Adaug-o în Vercel și fă un redeploy, sau introdu aici o cheie personală.',
      };
    case 'rate':
      return { tone: 'neutral', text: 'Limita de 60 de cereri pe minut e atinsă; încearcă din nou peste un minut.' };
    case 'budget': {
      const seconds = Math.max(1, Math.ceil(((result.retryAt || Date.now()) - Date.now()) / 1000));
      return { tone: 'neutral', text: `Aplicația a folosit deja ${RATE_BUDGET_PER_MIN} de cereri în ultimul minut; încearcă din nou în ${seconds} s.` };
    }
    case 'forbidden':
      return { tone: 'red', text: 'Cheia nu are acces la /quote (403).' };
    case 'timeout':
      return { tone: 'neutral', text: 'Finnhub nu a răspuns în 12 secunde; încearcă din nou.' };
    case 'network':
      return {
        tone: 'red',
        text: IS_ARTIFACT
          ? 'Previzualizarea Claude blochează conexiunea către finnhub.io; testează cheia în fișierul whaledesk-x-live.html, deschis în browser.'
          : 'Finnhub nu poate fi contactat: fără conexiune sau cerere blocată de browser.',
      };
    case 'bad-data':
      return { tone: 'neutral', text: 'Finnhub a răspuns, dar fără o cotație validă pentru NVDA.' };
    case 'http':
      return { tone: 'red', text: `Finnhub a răspuns cu eroarea ${result.status}.` };
    default:
      return { tone: 'red', text: 'Testul nu a reușit; încearcă din nou.' };
  }
}

const KEY_TEST_TONES = { emerald: 'text-emerald-300', red: 'text-red-300', neutral: 'text-slate-300' };

/** O secțiune din fereastra de setări. */
function SettingsGroup({ title, icon: Icon, children }) {
  return (
    <section className="space-y-2.5">
      <h3 className="flex items-center gap-2 text-[14px] font-semibold text-slate-100">
        <Icon size={15} className="text-slate-400" aria-hidden="true" />
        {title}
      </h3>
      {children}
    </section>
  );
}

/**
 * Fereastra de setări: sursa datelor (Live sau Demo), cheia API Finnhub (cu test înainte de salvare),
 * cursul EUR/USD manual și datele salvate local. Se salvează în localStorage doar la „Salvează”.
 */
function SettingsModal({ settings, liveMode, cacheInfo, callsLastMinute, onTestKey, onSave, onClose, onClearCache, onRefresh }) {
  const titleId = useId();
  const dialogRef = useRef(null);
  const keyRef = useRef(null);
  const [source, setSource] = useState(settings.source);
  const [apiKey, setApiKey] = useState(settings.apiKey);
  const [fxRate, setFxRate] = useState(settings.fxRate);
  const [showKey, setShowKey] = useState(false);
  const [test, setTest] = useState(null);
  const [calls, setCalls] = useState(() => callsLastMinute());
  const testSeq = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Focus în dialog, Escape închide, Tab rămâne în interior, pagina din spate nu derulează.
  useEffect(() => {
    const previous = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    if (dialogRef.current) dialogRef.current.focus();
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'Tab') {
        trapFocus(event, dialogRef.current);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previous && typeof previous.focus === 'function') previous.focus();
    };
  }, [onClose]);

  // Contorul de cereri din ultimul minut se actualizează în fiecare secundă.
  useEffect(() => {
    const id = window.setInterval(() => setCalls(callsLastMinute()), 1000);
    return () => window.clearInterval(id);
  }, [callsLastMinute]);

  const fxValue = parseNumber(fxRate);
  const fxValid = fxValue >= 0.5 && fxValue <= 2.5;
  const message = keyTestMessage(test);

  const runTest = async () => {
    const key = apiKey.trim();
    if (!key && !USES_PROXY) {
      setTest({ state: 'empty' });
      return;
    }
    testSeq.current += 1;
    const seq = testSeq.current;
    setTest({ state: 'testing' });
    const result = await onTestKey(key);
    if (!mounted.current || seq !== testSeq.current) return;
    setTest({ state: 'done', result });
    setCalls(callsLastMinute());
  };

  const clearKey = () => {
    setApiKey('');
    setTest(null);
    if (keyRef.current) keyRef.current.focus();
  };

  const submit = (event) => {
    event.preventDefault();
    if (!fxValid) return;
    onSave({ source, apiKey: apiKey.trim(), fxRate: fxRate.trim() });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />
      <form
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onSubmit={submit}
        data-testid="settings"
        className="wd-modal wd-panel relative flex max-h-[94vh] w-full flex-col overflow-hidden rounded-t-2xl outline-none sm:max-w-[640px] sm:rounded-2xl"
      >
        <div className="flex items-start gap-3 border-b px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-[18px] font-semibold text-slate-50">
              Setări
            </h2>
            <p className="mt-0.5 text-[13px] text-slate-400">Sursa datelor, cheia API Finnhub și cursul EUR/USD. Se salvează în acest browser.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Închide setările"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-slate-400 transition-colors hover:bg-white/5 hover:text-slate-100"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="wd-scroll flex-1 space-y-6 overflow-y-auto px-5 py-5">
          <SettingsGroup title="Sursa datelor" icon={Database}>
            <div id={`${titleId}-source`} className="sr-only">
              Sursa datelor
            </div>
            <Segmented
              labelledBy={`${titleId}-source`}
              value={source}
              onChange={setSource}
              options={[
                { value: 'live', label: 'Live · Finnhub', title: 'Cotații și tranzacții SEC Form 4 reale' },
                { value: 'demo', label: 'Demo · simulat', title: 'Entități fictive și prețuri simulate, fără rețea' },
              ]}
            />
            <p className="text-[13px] text-slate-400">
              {IS_ARTIFACT
                ? 'În previzualizarea Claude conexiunile către finnhub.io sunt blocate, așa că modul Live poate afișa aici doar datele salvate. Pentru date reale deschide fișierul whaledesk-x-live.html în browser.'
                : 'Live: cotații Finnhub la 30 de secunde și tranzacții Form 4 la 30 de minute. Demo: entități fictive și prețuri simulate, fără cereri în rețea.'}
            </p>
          </SettingsGroup>

          <SettingsGroup title="Cheie API Finnhub" icon={KeyRound}>
            <label htmlFor="wd-api-key" className="sr-only">
              Cheie API Finnhub
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-0 flex-1 basis-[240px]">
                <input
                  ref={keyRef}
                  id="wd-api-key"
                  type={showKey ? 'text' : 'password'}
                  value={apiKey}
                  onChange={(event) => {
                    setApiKey(event.target.value);
                    setTest(null);
                  }}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  placeholder={USES_PROXY ? 'opțional: cheie personală' : 'cheia din dashboard-ul Finnhub'}
                  aria-describedby={`${titleId}-key-help`}
                  className="wd-input wd-mono h-11 w-full rounded-lg pl-3 pr-12"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((current) => !current)}
                  aria-label={showKey ? 'Ascunde cheia' : 'Arată cheia'}
                  aria-pressed={showKey}
                  className="absolute right-1 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-md text-slate-400 transition-colors hover:bg-white/5 hover:text-slate-100"
                >
                  {showKey ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                </button>
              </div>
              <button
                type="button"
                onClick={runTest}
                disabled={Boolean(test && test.state === 'testing')}
                className="inline-flex h-11 items-center gap-2 whitespace-nowrap rounded-lg border border-slate-700 px-3 text-[14px] font-medium text-slate-200 transition-colors hover:bg-white/5 disabled:cursor-wait disabled:text-slate-500"
              >
                {test && test.state === 'testing' ? (
                  <LoaderCircle size={15} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Wifi size={15} aria-hidden="true" />
                )}
                Testează
              </button>
              <button
                type="button"
                onClick={clearKey}
                disabled={!apiKey}
                className="inline-flex h-11 items-center gap-2 whitespace-nowrap rounded-lg border border-slate-700 px-3 text-[14px] font-medium text-slate-200 transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:border-slate-800 disabled:text-slate-500"
              >
                <Trash2 size={15} aria-hidden="true" />
                Șterge
              </button>
            </div>
            <p data-testid="key-test" aria-live="polite" className={`min-h-[20px] text-[13px] ${message ? KEY_TEST_TONES[message.tone] : ''}`}>
              {message ? message.text : ''}
            </p>
            <div id={`${titleId}-key-help`} className="space-y-1 text-[13px] text-slate-400">
              <p>
                O găsești în{' '}
                <a
                  href={FINNHUB_DASHBOARD}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-emerald-300 underline-offset-2 hover:underline"
                >
                  dashboard-ul Finnhub
                  <ExternalLink size={12} aria-hidden="true" />
                </a>
                . Planul gratuit permite {RATE_LIMIT_PER_MIN} de cereri pe minut; aplicația folosește cel mult {RATE_BUDGET_PER_MIN}.
              </p>
              {USES_PROXY ? (
                <p data-testid="proxy-help">
                  Lasă câmpul gol ca să folosești cheia setată pe server (variabila FINNHUB_API_KEY în Vercel): cererile trec prin{' '}
                  <span className="wd-mono text-slate-300">{PROXY_URL}</span>, iar cheia nu ajunge în browser; „Testează” verifică atunci
                  cheia de pe server. Cu o cheie personală, aplicația cere direct de la finnhub.io, iar cheia rămâne doar în acest browser
                  (localStorage).
                </p>
              ) : (
                <p>
                  Cheia rămâne doar în acest browser (localStorage) și pleacă doar către finnhub.io, în parametrul token al fiecărei
                  cereri.
                </p>
              )}
            </div>
          </SettingsGroup>

          <SettingsGroup title="Curs EUR/USD" icon={Scale}>
            <div className="flex flex-wrap items-center gap-3">
              <label htmlFor="wd-fx" className="text-[13px] text-slate-400">
                1 EUR =
              </label>
              <div className="relative">
                <input
                  id="wd-fx"
                  type="text"
                  inputMode="decimal"
                  value={fxRate}
                  onChange={(event) => setFxRate(event.target.value)}
                  aria-invalid={!fxValid}
                  aria-describedby={`${titleId}-fx-help`}
                  className="wd-input wd-mono h-11 w-32 rounded-lg pl-3 pr-10"
                />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400">$</span>
              </div>
            </div>
            <p id={`${titleId}-fx-help`} className={`text-[13px] ${fxValid ? 'text-slate-400' : 'text-red-300'}`}>
              {fxValid
                ? 'Folosit în modul Live pentru conturile în EUR. Cursul nu vine din Finnhub: copiază-l din xStation 5.'
                : 'Introdu un curs între 0,5 și 2,5 (de exemplu 1,1642).'}
            </p>
          </SettingsGroup>

          <SettingsGroup title="Date salvate local" icon={Database}>
            <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 text-[13px]">
              <dt className="text-slate-400">Cotații salvate</dt>
              <dd className="wd-mono text-right text-slate-200">
                {cacheInfo.quotes} din {SYMBOLS.length}
                {cacheInfo.savedAt ? `, ultima la ${timeLabel(cacheInfo.savedAt)}` : ''}
              </dd>
              <dt className="text-slate-400">Tranzacții Form 4 salvate</dt>
              <dd className="wd-mono text-right text-slate-200">
                {cacheInfo.insiders} din {SYMBOLS.length} simboluri
              </dd>
              <dt className="text-slate-400">Cereri în ultimul minut</dt>
              <dd className="wd-mono text-right text-slate-200" data-testid="calls-last-minute">
                {calls} din {RATE_BUDGET_PER_MIN}
              </dd>
            </dl>
            <p className="text-[13px] text-slate-400">
              La limita de cereri, fără conexiune sau cu cheia respinsă, aplicația afișează aceste date, cu ora la care au fost
              primite.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={onRefresh}
                disabled={!liveMode}
                title={liveMode ? 'Cere acum cotațiile și tranzacțiile, în limita de cereri' : 'Disponibil în modul Live'}
                className="inline-flex h-11 items-center gap-2 whitespace-nowrap rounded-lg border border-slate-700 px-3 text-[14px] font-medium text-slate-200 transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:border-slate-800 disabled:text-slate-500"
              >
                <RefreshCw size={15} aria-hidden="true" />
                Reîmprospătează acum
              </button>
              <button
                type="button"
                onClick={onClearCache}
                disabled={cacheInfo.quotes + cacheInfo.insiders === 0}
                className="inline-flex h-11 items-center gap-2 whitespace-nowrap rounded-lg border border-slate-700 px-3 text-[14px] font-medium text-slate-200 transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:border-slate-800 disabled:text-slate-500"
              >
                <Trash2 size={15} aria-hidden="true" />
                Golește datele salvate
              </button>
            </div>
          </SettingsGroup>
        </div>

        <div className="flex flex-col-reverse gap-2 border-t px-5 py-4 sm:flex-row sm:items-center sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            className="h-11 rounded-lg border border-slate-700 px-4 text-[14px] font-medium text-slate-200 transition-colors hover:bg-white/5"
          >
            Anulează
          </button>
          <button
            type="submit"
            disabled={!fxValid}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-emerald-500 px-5 text-[14px] font-semibold text-emerald-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
          >
            <Check size={16} aria-hidden="true" />
            Salvează
          </button>
        </div>
      </form>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * 22. NOTIFICĂRI (TOAST) ȘI SUBSOL
 * ──────────────────────────────────────────────────────────────────────────── */

const TOAST_ICONS = {
  emerald: { Icon: CircleCheck, className: 'text-emerald-400' },
  red: { Icon: OctagonAlert, className: 'text-red-400' },
  gold: { Icon: Layers, className: 'text-amber-400' },
  neutral: { Icon: Info, className: 'text-slate-300' },
};

function Toasts({ toasts, onDismiss }) {
  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex flex-col items-center gap-2 p-4 sm:items-end"
      aria-live="polite"
      data-testid="toasts"
    >
      {toasts.map((toast) => {
        const meta = TOAST_ICONS[toast.tone] || TOAST_ICONS.neutral;
        const ToastIcon = meta.Icon;
        return (
          <div
            key={toast.id}
            role="status"
            data-tone={toast.tone || 'neutral'}
            className="wd-toast wd-raised pointer-events-auto flex w-full max-w-[400px] items-start gap-3 rounded-xl border px-4 py-3 shadow-lg shadow-black/50"
          >
            <ToastIcon size={18} className={`mt-0.5 shrink-0 ${meta.className}`} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-medium text-slate-50">{toast.title}</div>
              {toast.body ? <div className="mt-0.5 text-[13px] text-slate-400">{toast.body}</div> : null}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Închide notificarea"
              className="-m-1 grid h-8 w-8 shrink-0 place-items-center rounded-md text-slate-400 hover:bg-white/5 hover:text-slate-100"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

/** Subsolul: de unde vin datele și ce nu este aplicația. */
function Footer({ liveMode }) {
  return (
    <footer className="border-t">
      <div className="mx-auto max-w-[1440px] space-y-2 px-4 py-6 text-[13px] text-slate-400 lg:px-6">
        {liveMode ? (
          <p className="max-w-[900px]">
            Cotațiile și tranzacțiile SEC Form 4 vin de la Finnhub și pot avea întârzieri sau omisiuni; scorul este un model euristic
            calculat din aceste date, iar win rate-ul folosește prețul de azi ca reper. Alertele marcate SIMULARE sunt generate local.
            Nimic de aici nu este recomandare de investiții. Aplicația nu este afiliată cu XTB S.A. sau cu Finnhub; verifică
            întotdeauna parametrii în xStation 5 înainte de a trimite un ordin.
          </p>
        ) : (
          <p className="max-w-[900px]">
            WHALEDESK X rulează acum în modul demo: datele și prețurile sunt simulate, iar entitățile din feed sunt fictive. Nimic de
            aici nu este recomandare de investiții. Aplicația nu este afiliată cu XTB S.A.; verifică întotdeauna parametrii în
            xStation 5 înainte de a trimite un ordin.
          </p>
        )}
        {liveMode ? (
          <p>
            Date de piață:{' '}
            <a href="https://finnhub.io" target="_blank" rel="noopener noreferrer" className="text-slate-300 underline-offset-2 hover:underline">
              Finnhub.io
            </a>
            . Depunerile originale:{' '}
            <a
              href="https://www.sec.gov/edgar/search/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-slate-300 underline-offset-2 hover:underline"
            >
              SEC EDGAR
            </a>
            .
          </p>
        ) : null}
      </div>
    </footer>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * 23. APLICAȚIA
 * ──────────────────────────────────────────────────────────────────────────── */

/** Un identificator scurt și unic pentru evenimente și notificări. */
function uid() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export default function WhaleDeskX({ initialState }) {
  const boot = useMemo(() => sanitizeInitial(initialState), []); // eslint-disable-line react-hooks/exhaustive-deps
  const stored = useMemo(() => readStorage(), []);

  // ── Starea principală ──────────────────────────────────────────────────────
  const [config, setConfig] = useState(() => ({
    ...DEFAULT_CONFIG,
    ...((stored && stored.config) || {}),
    ...(boot.config || {}),
  }));
  const [filters, setFilters] = useState(() => ({
    ...DEFAULT_FILTERS,
    ...((stored && stored.filters) || {}),
    ...(boot.filters || {}),
  }));
  const [sort, setSort] = useState(() => boot.sort || (stored && stored.sort) || 'recent');
  // Setările vin din localStorage; instantaneul de reîncărcare la cald nu conține cheia API.
  const [settings, setSettings] = useState(() =>
    sanitizeSettings({ ...((stored && stored.settings) || {}), ...(boot.settings || {}) }),
  );
  const liveMode = settings.source === 'live';
  const [demoSignals, setDemoSignals] = useState(() => boot.signals || seedSignals(Date.now()));
  const [liveSims, setLiveSims] = useState(() => boot.liveSims || []);
  const [prices, setPrices] = useState(() => boot.prices || seedPrices());
  const [fxSim, setFxSim] = useState(() => boot.fx || FX_ANCHOR);
  const [live, setLive] = useState(() => (typeof boot.live === 'boolean' ? boot.live : true));
  const [auto, setAuto] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [log, setLog] = useState(
    () =>
      boot.log || [
        {
          id: 'boot',
          t: Date.now(),
          kind: 'system',
          text: liveMode
            ? 'Pornit în modul Live: cotații și tranzacții SEC Form 4 prin Finnhub.'
            : 'Feed încărcat: 6 semnale demonstrative din fonduri, SEC Form 4 și STOCK Act.',
        },
      ],
  );
  const [expanded, setExpanded] = useState({});
  const [ticket, setTicket] = useState(null);
  const [toasts, setToasts] = useState([]);
  const [highlightId, setHighlightId] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [freshReal, setFreshReal] = useState({}); // cumpărări reale apărute în timpul sesiunii: id → momentul apariției
  const reducedMotion = usePrefersReducedMotion();

  const seqRef = useRef(boot.seq || 0);
  const ticketSeqRef = useRef(boot.ticketSeq || 0);
  const knownBuys = useRef({}); // pe simbol: tranzacțiile de cumpărare deja văzute

  // ── Jurnal și notificări (folosite și de conexiunea Finnhub) ───────────────
  const pushLog = useCallback((kind, text) => {
    setLog((current) => [{ id: uid(), t: Date.now(), kind, text }, ...current].slice(0, MAX_LOG));
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast) => {
      const id = uid();
      setToasts((current) => [...current.slice(-2), { id, ...toast }]);
      window.setTimeout(() => dismissToast(id), toast.duration || 4500);
    },
    [dismissToast],
  );

  // ── Datele reale: Finnhub ───────────────────────────────────────────────────
  // Limita de cereri și lipsa conexiunii sunt informații (datele salvate rămân pe ecran);
  // doar o cheie respinsă sau un endpoint refuzat cer o acțiune din partea utilizatorului.
  const onNetEvent = useCallback(
    (type, detail) => {
      switch (type) {
        case 'online':
          pushLog(
            'live',
            detail.first ? 'Conectat la Finnhub: cotații și tranzacții SEC Form 4 reale.' : 'Finnhub răspunde din nou; datele sunt la zi.',
          );
          break;
        case 'rate':
          pushLog('system', 'Limita Finnhub de 60 de cereri pe minut a fost atinsă: afișez datele salvate și reiau automat.');
          pushToast({
            tone: 'neutral',
            title: 'Limită de cereri Finnhub',
            body: 'Afișez ultimele date salvate și reiau automat în aproximativ un minut.',
          });
          break;
        case 'auth':
          if (detail.viaProxy) {
            pushLog('system', 'Finnhub a respins cheia de pe server (401): cererile sunt oprite până la o reîncercare.');
            pushToast({ tone: 'red', title: 'Cheia de pe server e respinsă', body: 'Verifică FINNHUB_API_KEY în Vercel sau pune o cheie personală în Setări.' });
          } else {
            pushLog('system', 'Finnhub a respins cheia API (401): cererile sunt oprite până la o cheie nouă.');
            pushToast({ tone: 'red', title: 'Cheie Finnhub respinsă', body: 'Verifică sau schimbă cheia din Setări.' });
          }
          break;
        case 'server-key':
          pushLog('system', 'Pe server nu e setată variabila FINNHUB_API_KEY: cererile sunt oprite până la o reîncercare.');
          pushToast({ tone: 'red', title: 'Lipsește cheia de pe server', body: 'Adaugă FINNHUB_API_KEY în Vercel sau pune o cheie personală în Setări.' });
          break;
        case 'forbidden': {
          const endpoint = detail.endpoint === 'quote' ? '/quote' : '/stock/insider-transactions';
          pushLog('system', `Finnhub refuză ${endpoint} pentru această cheie (403).`);
          pushToast({ tone: 'red', title: 'Endpoint Finnhub indisponibil', body: `Cheia nu are acces la ${endpoint}; afișez datele salvate.` });
          break;
        }
        case 'offline':
          pushLog('system', 'Finnhub nu răspunde: afișez datele salvate și reîncerc automat.');
          break;
        case 'blocked':
          pushLog('system', `Pagina blochează conexiunea către finnhub.io${IS_ARTIFACT ? ' (previzualizare)' : ''}: afișez datele salvate.`);
          break;
        case 'error':
          pushLog('system', `Răspuns neașteptat de la Finnhub (${detail.status || detail.kind}); reîncerc automat.`);
          break;
        default:
          break;
      }
    },
    [pushLog, pushToast],
  );

  const route = dataRoute(settings);
  const finnhub = useFinnhub({ enabled: liveMode, apiKey: settings.apiKey, proxy: route.proxy, paused: !live, onEvent: onNetEvent });
  const { cache, net, refreshNow, testKey, clearCache, callsLastMinute } = finnhub;

  // ── Ceasul și prețurile simulate (doar în modul Demo) ──────────────────────
  useInterval(() => setNow(Date.now()), 1000);
  useInterval(
    () => {
      setPrices(stepPrices);
      setFxSim(stepFx);
    },
    !liveMode && live ? TICK_MS : null,
  );

  // ── Valori derivate ─────────────────────────────────────────────────────────
  const sizing = useMemo(() => computeSizing(config), [config]);
  const market = useMemo(() => nyseStatus(new Date(now)), [now]);
  const fx = liveMode ? manualFx(settings) : fxSim;

  // Cotațiile Finnhub, în forma folosită de feed: prețul curent și cel de la cererea anterioară.
  const livePrices = useMemo(() => {
    const out = {};
    for (const symbol of SYMBOLS) {
      const entry = cache.quotes[finnhubSymbol(symbol)];
      if (!entry) continue;
      const q = entry.q;
      out[symbol] = {
        price: q.c,
        prev: Number.isFinite(entry.prev) ? entry.prev : q.c,
        anchor: Number.isFinite(q.pc) && q.pc > 0 ? q.pc : q.c,
        real: true,
        at: entry.at,
        quote: q,
      };
    }
    return out;
  }, [cache.quotes]);

  // Tranzacțiile Form 4 analizate pe simbol; vârsta depunerilor se schimbă doar odată cu ziua la New York.
  const nyDay = nyDayIndex(now);
  const insiderData = useMemo(() => {
    const out = {};
    if (!liveMode) return out;
    for (const symbol of SYMBOLS) {
      const entry = cache.insiders[finnhubSymbol(symbol)];
      if (!entry) continue;
      const quote = livePrices[symbol];
      out[symbol] = { ...analyzeInsiders(symbol, entry.rows, quote ? quote.price : NaN, nyDay * DAY + DAY / 2), at: entry.at };
    }
    return out;
  }, [liveMode, cache.insiders, livePrices, nyDay]);

  const realSignals = useMemo(() => {
    const list = [];
    for (const symbol of SYMBOLS) {
      const analysis = insiderData[symbol];
      if (!analysis) continue;
      for (const signal of analysis.signals) list.push(freshReal[signal.id] ? { ...signal, createdAt: freshReal[signal.id] } : signal);
    }
    return list;
  }, [insiderData, freshReal]);

  const quoteFor = useCallback(
    (symbol) => {
      if (liveMode) return livePrices[symbol] || null;
      return prices[symbol] || { price: UNIVERSE[symbol].anchor, prev: UNIVERSE[symbol].anchor, anchor: UNIVERSE[symbol].anchor };
    },
    [liveMode, livePrices, prices],
  );

  // Feed-ul: în Live, semnalele reale plus alertele simulate (marcate); în Demo, simularea completă.
  const signals = useMemo(() => {
    if (!liveMode) return demoSignals;
    return [...liveSims, ...realSignals].filter((signal) => quoteFor(signal.symbol));
  }, [liveMode, demoSignals, liveSims, realSignals, quoteFor]);

  const evaluations = useMemo(() => {
    const result = {};
    for (const signal of signals) result[signal.id] = evaluateSignal(signal, quoteFor(signal.symbol).price, now);
    return result;
  }, [signals, quoteFor, now]);

  // În Live, confluența se calculează doar din cumpărările reale: o alertă simulată nu poate crea un cluster.
  const clusterSignals = useMemo(() => (liveMode ? signals.filter((signal) => signal.real) : signals), [liveMode, signals]);
  const clusters = useMemo(() => buildClusters(clusterSignals, evaluations, now), [clusterSignals, evaluations, now]);
  const clusterBySymbol = useMemo(() => {
    const map = {};
    for (const cluster of clusters) map[cluster.symbol] = cluster;
    return map;
  }, [clusters]);
  const counts = useMemo(() => {
    let high = 0;
    let below = 0;
    let late = 0;
    let real = 0;
    for (const signal of signals) {
      const evaluation = evaluations[signal.id];
      if (evaluation.score >= HIGH_ACCURACY) high += 1;
      if (evaluation.better) below += 1;
      if (evaluation.late) late += 1;
      if (signal.real) real += 1;
    }
    return { all: signals.length, high, below, late, pass: signals.length - late, real };
  }, [signals, evaluations]);
  const visible = useMemo(() => {
    const list = signals.filter((signal) => {
      const evaluation = evaluations[signal.id];
      if (filters.high && evaluation.score < HIGH_ACCURACY) return false;
      if (filters.below && !evaluation.better) return false;
      if (filters.hideLate && evaluation.late) return false;
      return true;
    });
    if (sort === 'score') list.sort((a, b) => evaluations[b.id].score - evaluations[a.id].score || b.filedAt - a.filedAt);
    else if (sort === 'discount') list.sort((a, b) => evaluations[a.id].delta - evaluations[b.id].delta);
    else list.sort((a, b) => b.filedAt - a.filedAt || (b.createdAt || 0) - (a.createdAt || 0));
    return list;
  }, [signals, evaluations, filters, sort]);
  const best = useMemo(() => pickBest(signals, evaluations), [signals, evaluations]);
  const insiderStats = useMemo(() => {
    let rows = 0;
    let buys = 0;
    const symbols = Object.keys(insiderData);
    for (const symbol of symbols) {
      rows += insiderData[symbol].rawCount;
      buys += insiderData[symbol].recentBuys;
    }
    return { symbols: symbols.length, rows, buys };
  }, [insiderData]);
  const data = describeData({ liveMode, settings, net, cache, now, running: live, viaProxy: route.viaProxy });
  const cacheInfo = useMemo(() => {
    let savedAt = 0;
    for (const base of BASE_SYMBOLS) if (cache.quotes[base]) savedAt = Math.max(savedAt, cache.quotes[base].at);
    return {
      quotes: BASE_SYMBOLS.filter((base) => cache.quotes[base]).length,
      insiders: BASE_SYMBOLS.filter((base) => cache.insiders[base]).length,
      savedAt,
    };
  }, [cache]);
  const canSimulate = !liveMode || Object.keys(livePrices).length > 0;

  // Referințe la ultima stare, pentru acțiunile pornite din intervale și notificări.
  const latest = useRef({});
  latest.current = {
    signals,
    prices: liveMode ? livePrices : prices,
    filters,
    visible,
    evaluations,
    clusters,
    liveMode,
    live,
    settings,
    net,
  };

  // ── Cumpărări insider noi, apărute la o reîmprospătare din timpul sesiunii ──
  useEffect(() => {
    if (!liveMode) return;
    const found = [];
    for (const symbol of Object.keys(insiderData)) {
      const analysis = insiderData[symbol];
      const keys = analysis.trades.filter((trade) => trade.side === 'buy').map((trade) => trade.key);
      const known = knownBuys.current[symbol];
      if (!known) {
        // Prima încărcare a simbolului (din cache sau din rețea): totul e deja „cunoscut”.
        knownBuys.current[symbol] = new Set(keys);
        continue;
      }
      for (const key of keys) {
        if (known.has(key)) continue;
        const signal = analysis.signals.find((candidate) => candidate.tradeKey === key);
        if (!signal) continue; // fără cotație încă: o anunțăm când semnalul poate fi notat
        known.add(key);
        found.push(signal);
      }
    }
    if (!found.length) return;
    const t = Date.now();
    setFreshReal((current) => {
      const next = { ...current };
      for (const signal of found) next[signal.id] = t;
      return next;
    });
    for (const signal of found) {
      const evaluation = evaluateSignal(signal, livePrices[signal.symbol].price, t);
      pushLog(
        evaluation.late ? 'late' : 'alert',
        `SEC Form 4: ${signal.actor.name} a cumpărat ${signal.symbol} (depus ${dateLabel(signal.filedAt)}); scor ${evaluation.score}${evaluation.late ? ', DO NOT CHASE' : ''}.`,
      );
      pushToast({
        tone: evaluation.late ? 'red' : 'emerald',
        title: `Cumpărare insider nouă: ${signal.actor.name} · ${signal.symbol}`,
        body: `SEC Form 4 depus ${dateLabel(signal.filedAt)}. AI Accuracy ${evaluation.score}/100${evaluation.late ? ', DO NOT CHASE (Late)' : ''}.`,
      });
    }
  }, [liveMode, insiderData, livePrices, pushLog, pushToast]);

  // ── Persistență: preferințe locale și reîncărcare la cald a paginii ────────
  useEffect(() => {
    writeStorage({ config, filters, sort, settings });
  }, [config, filters, sort, settings]);

  const snapshot = useRef(null);
  useEffect(() => {
    snapshot.current = {
      config,
      filters,
      sort,
      settings: { source: settings.source, fxRate: settings.fxRate },
      signals: demoSignals,
      liveSims,
      prices,
      fx: fxSim,
      live,
      log,
      seq: seqRef.current,
      ticketSeq: ticketSeqRef.current,
    };
  });
  useEffect(() => {
    const hot = typeof window !== 'undefined' && window.claude && window.claude.hot;
    if (hot && typeof hot.snapshot === 'function') hot.snapshot(() => snapshot.current);
  }, []);

  // ── Acțiuni ─────────────────────────────────────────────────────────────────
  const simulate = useCallback(() => {
    const t = Date.now();
    const state = latest.current;
    const symbols = SYMBOLS.filter((symbol) => state.prices[symbol]);
    if (!symbols.length) return;
    seqRef.current += 1;
    const alert = generateAlert({ prices: state.prices, signals: state.signals, now: t, seq: seqRef.current, symbols });
    // În Demo, alerta poate forma o confluență; în Live, confluența rămâne doar din datele reale.
    let formedConfluence = false;
    let countAfter = 1;
    if (!state.liveMode) {
      const cluster = state.clusters.find((candidate) => candidate.symbol === alert.symbol);
      const before = new Set(cluster ? cluster.actors.map((entry) => entry.actor.id) : []);
      countAfter = before.has(alert.actor.id) ? before.size : before.size + 1;
      formedConfluence = countAfter >= 2 && countAfter > before.size;
      setDemoSignals((current) => [alert, ...current].slice(0, MAX_SIGNALS));
    } else {
      setLiveSims((current) => [alert, ...current].slice(0, MAX_SIGNALS));
    }
    const evaluation = evaluateSignal(alert, state.prices[alert.symbol].price, t);
    const f = state.filters;
    const hidden =
      (f.high && evaluation.score < HIGH_ACCURACY) || (f.below && !evaluation.better) || (f.hideLate && evaluation.late);
    const label = state.liveMode ? 'SIMULARE, ' : '';
    pushLog(
      evaluation.late ? 'late' : 'alert',
      `${label}${alert.source}: ${alert.actor.name} cumpără ${alert.symbol}; scor ${evaluation.score}${evaluation.late ? ', DO NOT CHASE' : ''}.`,
    );
    if (formedConfluence) pushLog('confluence', `Confluență ×${countAfter} pe ${alert.symbol}.`);
    const details = [
      `${KIND_META[alert.actor.kind].label}, ${alert.source}. AI Accuracy ${evaluation.score}/100`,
      evaluation.late ? 'DO NOT CHASE (Late)' : null,
      formedConfluence ? `confluență ×${countAfter}` : null,
    ]
      .filter(Boolean)
      .join(', ');
    pushToast({
      tone: evaluation.late ? 'red' : formedConfluence ? 'gold' : 'emerald',
      title: `${state.liveMode ? 'Alertă simulată' : 'Alertă nouă'}: ${alert.actor.name} cumpără ${alert.symbol}`,
      body: `${details}.${state.liveMode ? ' Entitate fictivă; prețul de piață e real.' : ''}${hidden ? ' Semnalul e ascuns de filtrele active.' : ''}`,
    });
  }, [pushLog, pushToast]);

  useInterval(simulate, auto && canSimulate ? AUTO_ALERT_MS : null);

  const toggleLive = useCallback(() => {
    const next = !latest.current.live;
    setLive(next);
    if (latest.current.liveMode) {
      pushLog('live', next ? 'Actualizările Finnhub au repornit.' : 'Actualizările Finnhub au fost puse pe pauză: nu mai trimit cereri.');
    } else {
      pushLog('live', next ? 'Prețurile live au repornit.' : 'Prețurile live au fost puse pe pauză.');
    }
  }, [pushLog]);

  const toggleAuto = useCallback(
    (value) => {
      setAuto(value);
      pushLog('system', value ? 'Alertele automate au pornit (la fiecare 20 de secunde).' : 'Alertele automate au fost oprite.');
    },
    [pushLog],
  );

  const resetFeed = useCallback(() => {
    setExpanded({});
    setTicket(null);
    if (latest.current.liveMode) {
      setLiveSims([]);
      pushLog('system', 'Alertele simulate au fost șterse; feed-ul arată doar tranzacțiile Form 4 reale.');
      pushToast({ tone: 'neutral', title: 'Alerte simulate șterse', body: 'Feed-ul arată doar semnalele reale din SEC Form 4.' });
      return;
    }
    setDemoSignals(seedSignals(Date.now()));
    setPrices(seedPrices());
    setFxSim(FX_ANCHOR);
    pushLog('system', 'Feed resetat la cele 6 semnale inițiale.');
    pushToast({ tone: 'neutral', title: 'Feed resetat', body: 'Alertele simulate au fost șterse, iar prețurile au revenit la nivelul de referință.' });
  }, [pushLog, pushToast]);

  const openTicket = useCallback(
    (signal) => {
      ticketSeqRef.current += 1;
      setTicket({ signalId: signal.id, sequence: ticketSeqRef.current });
      const evaluation = latest.current.evaluations[signal.id];
      pushLog(
        'ticket',
        `Tichet generat pentru ${signal.symbol}${evaluation && evaluation.late ? ' (DO NOT CHASE, doar Buy Limit)' : ''}.`,
      );
    },
    [pushLog],
  );

  const closeTicket = useCallback(() => setTicket(null), []);

  const onCopied = useCallback(
    ({ ok, symbol, orderType }) => {
      const typeLabel = orderType === 'limit' ? 'Buy Limit' : 'Market';
      if (ok) {
        pushToast({ tone: 'emerald', title: 'Parametri copiați în clipboard', body: `Lipește-i în xStation 5 pentru ${symbol} (${typeLabel}).` });
        pushLog('copy', `Parametri copiați pentru ${symbol} (${typeLabel}).`);
      } else {
        pushToast({ tone: 'red', title: 'Browserul a blocat copierea', body: 'Textul tichetului e selectat: apasă Ctrl+C sau Cmd+C.' });
      }
    },
    [pushToast, pushLog],
  );

  const focusSymbol = useCallback(
    (symbol) => {
      const state = latest.current;
      const candidates = state.visible.filter((signal) => signal.symbol === symbol);
      if (!candidates.length) {
        pushToast({ tone: 'neutral', title: `${symbol} nu are semnale afișate`, body: 'Apasă „Toate” sau așteaptă o cumpărare nouă pe acest simbol.' });
        return;
      }
      const target = candidates.reduce((winner, signal) => (isStronger(signal, winner, state.evaluations) ? signal : winner));
      const node = document.getElementById(`wd-sig-${target.id}`);
      if (node) node.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' });
      setHighlightId(target.id);
      window.setTimeout(() => setHighlightId((current) => (current === target.id ? null : current)), 1900);
    },
    [pushToast, reducedMotion],
  );

  // ── Setări ──────────────────────────────────────────────────────────────────
  const openSettings = useCallback(() => setSettingsOpen(true), []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);

  const saveSettings = useCallback(
    (next) => {
      const clean = sanitizeSettings(next);
      const previous = latest.current.settings;
      setSettings(clean);
      setSettingsOpen(false);
      const changes = [];
      if (clean.source !== previous.source) changes.push(clean.source === 'live' ? 'sursa Live · Finnhub' : 'sursa Demo');
      if (clean.apiKey !== previous.apiKey) {
        if (clean.apiKey) changes.push('cheie API nouă');
        else changes.push(USES_PROXY ? 'cheia de pe server (proxy)' : 'cheia API ștearsă');
      }
      if (clean.fxRate !== previous.fxRate) changes.push(`curs EUR/USD ${fmt(manualFx(clean), 4)}`);
      // Aceeași cheie (sau tot cheia de pe server) salvată din nou după un refuz: îi mai dăm o șansă.
      const usable = Boolean(clean.apiKey) || dataRoute(clean).viaProxy;
      if (clean.source === 'live' && usable && clean.apiKey === previous.apiKey && latest.current.net.authFailed) refreshNow();
      pushLog('system', changes.length ? `Setări salvate: ${changes.join(', ')}.` : 'Setări salvate, fără modificări.');
      pushToast({ tone: 'emerald', title: 'Setări salvate', body: changes.length ? `${capitalize(changes.join(', '))}.` : 'Nicio modificare.' });
    },
    [refreshNow, pushLog, pushToast],
  );

  const switchToDemo = useCallback(() => {
    setSettings((current) => ({ ...current, source: 'demo' }));
    pushLog('system', 'Sursa datelor: Demo (entități fictive, prețuri simulate).');
  }, [pushLog]);

  const retry = useCallback(() => {
    refreshNow();
    pushLog('system', 'Reîncerc conexiunea la Finnhub.');
  }, [refreshNow, pushLog]);

  const clearSaved = useCallback(() => {
    clearCache();
    pushLog('system', 'Datele Finnhub salvate local au fost șterse.');
    pushToast({ tone: 'neutral', title: 'Date salvate șterse', body: 'Cotațiile și tranzacțiile se descarcă din nou, în limita de cereri.' });
  }, [clearCache, pushLog, pushToast]);

  const ticketSignal = ticket ? signals.find((signal) => signal.id === ticket.signalId) : null;
  const ticketQuote = ticketSignal ? quoteFor(ticketSignal.symbol) : null;
  let emptyReason = 'filters';
  if (signals.length === 0 && liveMode) {
    if (insiderStats.symbols === 0) emptyReason = 'no-data';
    else if (insiderStats.buys === 0) emptyReason = 'no-buys';
    else emptyReason = 'no-quotes';
  }

  return (
    <div className="wd-root">
      <GlobalStyles />
      <TopBar
        market={market}
        live={live}
        onToggleLive={toggleLive}
        sizing={sizing}
        currency={config.currency}
        data={data}
        onOpenSettings={openSettings}
      />
      <PortfolioBar config={config} onChange={setConfig} sizing={sizing} fx={fx} liveMode={liveMode} />
      <DataBanner data={data} onOpenSettings={openSettings} onRetry={retry} onUseDemo={switchToDemo} />

      <main className="mx-auto grid max-w-[1440px] gap-5 px-4 py-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:px-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <section aria-labelledby="wd-feed-title" className="min-w-0">
          <FeedHeader
            counts={counts}
            best={best}
            bestEval={best ? evaluations[best.id] : null}
            bestCluster={best ? clusterBySymbol[best.symbol] : null}
            onSimulate={simulate}
            canSimulate={canSimulate}
            liveMode={liveMode}
            insiderStats={insiderStats}
            data={data}
          />
          <FilterBar filters={filters} setFilters={setFilters} counts={counts} sort={sort} setSort={setSort} shown={visible.length} />
          <div className="wd-feed wd-panel mt-3 overflow-hidden rounded-xl" data-testid="feed">
            {visible.length ? (
              <div className="wd-divide">
                {visible.map((signal) => (
                  <SignalRow
                    key={signal.id}
                    signal={signal}
                    evaluation={evaluations[signal.id]}
                    quote={quoteFor(signal.symbol)}
                    cluster={clusterBySymbol[signal.symbol]}
                    now={now}
                    expanded={Boolean(expanded[signal.id])}
                    highlighted={highlightId === signal.id}
                    liveMode={liveMode}
                    onToggle={() => setExpanded((current) => ({ ...current, [signal.id]: !current[signal.id] }))}
                    onTicket={openTicket}
                  />
                ))}
              </div>
            ) : (
              <EmptyFeed
                reason={emptyReason}
                loading={data.kind === 'loading'}
                onClear={() => setFilters(DEFAULT_FILTERS)}
                onSimulate={simulate}
                canSimulate={canSimulate}
                onOpenSettings={openSettings}
              />
            )}
          </div>
        </section>

        <aside className="flex min-w-0 flex-col gap-5" aria-label="Confluență, flux insideri, simulare și metodologie">
          <ConfluencePanel clusters={clusters} evaluations={evaluations} onSelect={focusSymbol} liveMode={liveMode} />
          {liveMode ? <InsiderFlowPanel insiderData={insiderData} data={data} /> : null}
          <SimulationPanel
            liveMode={liveMode}
            live={live}
            auto={auto}
            setAuto={toggleAuto}
            onReset={resetFeed}
            log={log}
            simCount={liveSims.length}
          />
          <MethodologyPanel liveMode={liveMode} />
        </aside>
      </main>

      <Footer liveMode={liveMode} />

      {ticket && ticketSignal && ticketQuote ? (
        <TicketModal
          key={ticket.sequence}
          signal={ticketSignal}
          evaluation={evaluations[ticketSignal.id]}
          quote={ticketQuote}
          fx={fx}
          config={config}
          sizing={sizing}
          market={market}
          sequence={ticket.sequence}
          liveMode={liveMode}
          onClose={closeTicket}
          onCopied={onCopied}
        />
      ) : null}

      {settingsOpen ? (
        <SettingsModal
          settings={settings}
          liveMode={liveMode}
          cacheInfo={cacheInfo}
          callsLastMinute={callsLastMinute}
          onTestKey={testKey}
          onSave={saveSettings}
          onClose={closeSettings}
          onClearCache={clearSaved}
          onRefresh={retry}
        />
      ) : null}

      <Toasts toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

/* Funcțiile pure ale motorului, exportate pentru testele unitare (tests/unit.mjs). */
export {
  aggregateTransactions,
  analyzeInsiders,
  buildClusters,
  buildInsiderSignals,
  createRateGate,
  dataRoute,
  describeData,
  evaluateSignal,
  finnhubGet,
  normalizeInsiderRows,
  nyDayIndex,
  parseIsoDate,
  parseQuote,
  sanitizeCache,
  sanitizeSettings,
  summarizeFlow,
  ticketText,
};
