import { createHash } from 'node:crypto';

// Opisowy User-Agent – część API (np. CheapShark) odrzuca ogólne nagłówki z serwerów chmurowych.
// Można go nadpisać w sources.config.json → settings.userAgent.
let USER_AGENT = 'Rabaton/1.0 (+https://github.com/doester1/rabaton)';
export function setUserAgent(ua) {
  if (ua) USER_AGENT = ua;
}

/** fetch z limitem czasu i ponowieniem przy błędach sieci / 5xx */
export async function fetchWithRetry(url, { timeoutMs = 20000, retries = 2, accept } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: ctrl.signal,
        redirect: 'follow',
        headers: {
          'User-Agent': USER_AGENT,
          'Accept': accept || '*/*',
          'Accept-Language': 'pl-PL,pl;q=0.9,en;q=0.7',
        },
      });
      if (res.status >= 500 || res.status === 429) {
        const err = new Error(`HTTP ${res.status}`);
        const ra = Number(res.headers.get('retry-after'));
        if (ra > 0) err.retryAfterMs = Math.min(ra * 1000, 15000);
        else if (res.status === 429) err.retryAfterMs = 4000 * (attempt + 1);
        throw err;
      }
      if (!res.ok) {
        const body = (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 160);
        const err = new Error(`HTTP ${res.status}${body ? `: ${body}` : ''}`);
        err.fatal = true;
        throw err;
      }
      return res;
    } catch (err) {
      lastErr = err.name === 'AbortError' ? new Error(`Przekroczono limit czasu (${timeoutMs} ms)`) : err;
      if (err.fatal || attempt === retries) break;
      await sleep(err.retryAfterMs || 800 * (attempt + 1));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

export async function fetchText(url, opts) {
  return (await fetchWithRetry(url, opts)).text();
}

export async function fetchJson(url, opts) {
  return (await fetchWithRetry(url, { accept: 'application/json', ...opts })).json();
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Podąża za przekierowaniami HTTP (bez pobierania stron) i zwraca docelowy adres. */
export async function resolveRedirect(url, { timeoutMs = 10000, maxHops = 5 } = {}) {
  let current = url;
  for (let hop = 0; hop < maxHops; hop++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        signal: ctrl.signal,
        headers: { 'User-Agent': USER_AGENT },
      });
      res.body?.cancel().catch(() => {});
      const loc = res.headers.get('location');
      if (res.status < 300 || res.status >= 400 || !loc) return current;
      current = new URL(loc, current).toString();
    } finally {
      clearTimeout(timer);
    }
  }
  return current;
}

export function shortHash(str) {
  return createHash('sha1').update(String(str)).digest('hex').slice(0, 12);
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s = '') {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export function stripHtml(html = '', maxLen = 240) {
  const text = decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<\/(p|li|div)>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > maxLen ? text.slice(0, maxLen - 1).replace(/\s+\S*$/, '') + '…' : text;
}

/** "1 259,99zł" -> { value: 1259.99, currency: 'PLN' } */
export function parsePrice(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (/za darmo|gratis|free/i.test(s)) return { value: 0, currency: 'PLN' };
  let currency = 'PLN';
  if (/€|eur/i.test(s)) currency = 'EUR';
  else if (/\$|usd/i.test(s)) currency = 'USD';
  else if (/£|gbp/i.test(s)) currency = 'GBP';
  const num = s.replace(/[\s ]/g, '').match(/\d+(?:[.,]\d{1,2})?/);
  if (!num) return null;
  const value = parseFloat(num[0].replace(',', '.'));
  return Number.isFinite(value) ? { value, currency } : null;
}

export function toIso(d) {
  if (d == null || d === '') return null;
  const date = typeof d === 'number' ? new Date(d < 1e12 ? d * 1000 : d) : new Date(d);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function round(n, digits = 2) {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

const TRACKING_PARAMS = /^(utm_\w+|gclid|fbclid|msclkid|yclid|ref|ref_|tag|aff\w*|affiliate\w*|partner\w*|clickid|click_id|irclickid|cjevent|awc|wt_mc|mc_cid|mc_eid|_ga|psc|linkCode|linkId|camp|creative|creativeASIN)$/i;

/** Usuwa parametry śledzące i afiliacyjne z linku do sklepu. */
export function cleanUrl(url) {
  try {
    const u = new URL(url);
    for (const key of [...u.searchParams.keys()]) if (TRACKING_PARAMS.test(key)) u.searchParams.delete(key);
    u.hash = '';
    return u.toString();
  } catch {
    return url;
  }
}

const NUM = String.raw`(\d{1,3}(?:[  ]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)`;
const CUR = String.raw`\s*(?:zł|pln)(?![\p{L}])`;

/**
 * Szuka w tekście informacji o przecenie:
 * „-30%”, „30% taniej”, „rabat do 85%”, „zamiast 779 zł”, „najniższa cena z 30 dni … 5 839 zł”.
 */
export function discountFromText(text = '') {
  const t = text.replace(/\s+/g, ' ');
  const out = {};
  const P = String.raw`(?<![\d.,])(\d{1,2}(?:[.,]\d{1,2})?)\s?%`;
  const pct =
    t.match(new RegExp(String.raw`(do\s*)?[-−–]\s?${P}`, 'i')) ||
    t.match(new RegExp(String.raw`(do\s*)?${P}\s*(?:taniej|rabatu|zniżki|mniej|off)`, 'i')) ||
    t.match(new RegExp(String.raw`(?:rabat\w*|zniżk\w*|obniżk\w*|promocj\w*)\s+(do\s*)?(?:[-−–]\s?)?${P}`, 'i'));
  if (pct) {
    out.discount = Math.round(parseFloat(pct[2].replace(',', '.')));
    if (pct[1]) out.discountUpTo = true;
  }
  // „498 zł zamiast 779 zł” – zapamiętaj też cenę, której dotyczy, żeby nie przypisać rabatu innemu produktowi.
  const pair = t.match(new RegExp(String.raw`${NUM}${CUR}\s*(?:\([^)]{0,20}\)\s*)?(?:zamiast|\(?było|\(?wcześniej)\s*${NUM}${CUR}`, 'iu'));
  if (pair) {
    const n = parsePrice(`${pair[1]} zł`);
    const o = parsePrice(`${pair[2]} zł`);
    if (n && o) return { ...out, price: n.value, oldPrice: o.value, paired: true };
  }
  const old =
    t.match(new RegExp(String.raw`(?:zamiast|poprzednio|wcześniej|było|cena regularna:?|cena katalogowa:?|przed obniżką:?)\s*(?:z\s*)?${NUM}${CUR}`, 'iu')) ||
    t.match(new RegExp(String.raw`najniższ\w* cen\w*[^.]{0,70}?${NUM}${CUR}`, 'iu')) ||
    t.match(new RegExp(String.raw`${NUM}${CUR}\s*(?:→|->|⇒)\s*${NUM}${CUR}`, 'iu'));
  if (old) {
    const v = parsePrice(`${old[1]} zł`);
    if (v) out.oldPrice = v.value;
    if (old[2]) {
      const n = parsePrice(`${old[2]} zł`);
      if (n) out.price = n.value;
    }
  }
  return out;
}

/** Wspólny kształt jednej promocji. */
export function makeDeal(fields) {
  const deal = {
    id: fields.id,
    source: fields.source,
    title: (fields.title || '').trim(),
    description: fields.description || '',
    url: fields.url,
    store: fields.store || null,
    category: fields.category || 'Inne',
    type: fields.type || 'deal', // deal | free
    price: fields.price ?? null,
    oldPrice: fields.oldPrice ?? null,
    currency: fields.currency || 'PLN',
    discount: fields.discount ?? null,
    discountUpTo: fields.discountUpTo || undefined,
    code: fields.code || undefined,
    direct: fields.direct !== false, // false = link prowadzi do serwisu z okazjami, nie do sklepu
    via: fields.via || undefined, // nazwa pośrednika, gdy direct=false
    image: fields.image || null,
    heat: fields.heat ?? null,
    publishedAt: fields.publishedAt || null,
    expiresAt: fields.expiresAt || null,
  };
  return recomputeDiscount(deal);
}

/** Wylicza rabat z ceny i ceny „przed”; odrzuca niespójne dane. */
export function recomputeDiscount(deal) {
  if (!(deal.oldPrice > (deal.price ?? -1))) deal.oldPrice = null; // „stara” cena niższa od nowej to błąd danych
  if (deal.price != null && deal.oldPrice > 0) {
    const computed = Math.round((1 - deal.price / deal.oldPrice) * 100);
    if (computed > 0) {
      // Znamy obie ceny – wyliczony rabat jest pewniejszy niż procent z tytułu.
      deal.discount = computed;
      deal.discountUpTo = undefined;
    }
  }
  if (deal.discount != null && !(deal.discount > 0 && deal.discount <= 100)) deal.discount = null;
  if (deal.price === 0) deal.type = 'free';
  return deal;
}
