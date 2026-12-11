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
      if (res.status >= 500 || res.status === 429) throw new Error(`HTTP ${res.status}`);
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
      await sleep(800 * (attempt + 1));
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
    image: fields.image || null,
    heat: fields.heat ?? null,
    publishedAt: fields.publishedAt || null,
    expiresAt: fields.expiresAt || null,
  };
  if (deal.discount == null && deal.price != null && deal.oldPrice > 0 && deal.oldPrice > deal.price) {
    deal.discount = Math.round((1 - deal.price / deal.oldPrice) * 100);
  }
  if (deal.price === 0) deal.type = 'free';
  return deal;
}
