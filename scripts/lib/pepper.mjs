import { cleanUrl, decodeEntities, fetchText, sleep } from './util.mjs';

// Serwisy, które nie są sklepami – linki do nich nie liczą się jako „bezpośrednie”.
const NOT_A_SHOP = /(^|\.)(pepper\.pl|ceneo\.pl|fragrantica\.\w+|chip\.de|gg\.deals|youtube\.com|youtu\.be|facebook\.com|instagram\.com|tiktok\.com|x\.com|twitter\.com|wikipedia\.org|google\.com|goo\.gl|imgur\.com|reddit\.com|wykop\.pl|isthereanydeal\.com|keepa\.com|camelcamelcamel\.com|promoklocki\.pl|skapiec\.pl|idealo\.\w+|geizhals\.\w+|lowcygier\.pl)$/i;

// Strony kont, logowania itp. – to nie są linki do produktu.
const NOT_A_PRODUCT = /\/(register|rejestracja|login|logowanie|signin|sign-in|signup|account|konto|my-account|moje-konto|profile|cart|koszyk|checkout|newsletter|regulamin|terms|privacy|help|pomoc|faq)(\/|\?|$)|[?&](ru|redirect|returnurl)=/i;

const SHORTENERS ={ 'amzn.eu': 'amazon', 'amzn.to': 'amazon', 'a.co': 'amazon', 'allegro.pl': 'allegro' };

function baseDomain(host = '') {
  const h = host.toLowerCase().replace(/^www\d?\./, '');
  if (SHORTENERS[h]) return SHORTENERS[h];
  const parts = h.split('.');
  // amazon.pl / amazon.de / www2.hm.com → amazon / hm
  return parts.length >= 2 ? parts[parts.length - 2] : h;
}

/**
 * Wybiera z opisu okazji link prowadzący wprost do sklepu.
 * linkHost (ze strony okazji) pozwala dopasować właściwy sklep, gdy linków jest kilka.
 */
export function pickShopLink(descriptionHtml, { linkHost, merchant } = {}) {
  const urls = [
    ...new Set(
      [...decodeEntities(descriptionHtml).matchAll(/https?:\/\/[^\s"'<>()]+/g)].map((m) => m[0].replace(/[.,;:!?]+$/, ''))
    ),
  ].filter((u) => {
    try {
      const parsed = new URL(u);
      if (/\.(pdf|jpe?g|png|gif|webp|mp4|zip)$/i.test(parsed.pathname)) return false; // pliki, nie produkty
      if (parsed.pathname.replace(/\/+$/, '') === '' && !parsed.search) return false; // goła strona główna
      return (
        !NOT_A_SHOP.test(parsed.hostname) &&
        !/^account\.|^login\.|^accounts\./i.test(parsed.hostname) &&
        !NOT_A_PRODUCT.test(parsed.pathname + parsed.search)
      );
    } catch {
      return false;
    }
  });
  if (!urls.length) return null;
  const wanted = linkHost ? baseDomain(linkHost) : merchant ? merchant.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/(pl|com)$/, '') : null;
  if (wanted) {
    const match = urls.find((u) => baseDomain(new URL(u).hostname) === wanted || baseDomain(new URL(u).hostname).includes(wanted));
    if (match) return cleanUrl(match);
    // Znamy sklep, a w opisie są linki gdzie indziej (porównywarka, inny sklep) – nie zgadujemy.
    return null;
  }
  return cleanUrl(urls[0]);
}

/** Dane ze strony okazji na Pepper: cena „przed”, kod rabatowy, domena sklepu, data końca. */
export function parseThreadPage(html, threadId) {
  const txt = html.replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  let i = txt.indexOf(`"threadId":"${threadId}"`);
  if (i < 0) i = txt.indexOf(`"threadId":${threadId}`);
  if (i < 0) return null;
  const seg = txt.slice(i, i + 8000);
  const field = (name) => {
    const m = seg.match(new RegExp(`"${name}":("(?:[^"\\\\]|\\\\.)*"|-?[\\d.]+|null|true|false)`));
    if (!m) return null;
    try {
      return JSON.parse(m[1]);
    } catch {
      return null;
    }
  };
  const end = seg.match(/"endDate":\{"timestamp":(\d+)/);
  return {
    price: field('price'),
    nextBestPrice: field('nextBestPrice'),
    voucherCode: field('voucherCode') || null,
    linkHost: field('linkHost'),
    isExpired: field('isExpired') === true,
    endTs: end ? Number(end[1]) : null,
  };
}

/**
 * Uzupełnia okazje z Peppera danymi ze strony okazji (tylko nowe – reszta z pamięci podręcznej).
 * Strony /promocje/* są dozwolone w robots.txt Peppera; przekierowania /visit/* – nie, więc ich nie używamy.
 */
export async function enrichPepperDeals(deals, ctx, { maxPages = 40, delayMs = 350 } = {}) {
  let fetched = 0;
  for (const deal of deals) {
    const cached = ctx.previous?.get(deal.id);
    if (cached?.enrichedAt) {
      for (const k of ['url', 'direct', 'via', 'oldPrice', 'code', 'expiresAt', 'enrichedAt']) {
        if (cached[k] !== undefined) deal[k] = cached[k];
      }
      continue;
    }
    if (fetched >= maxPages || !deal.pepperUrl) continue;
    try {
      const threadId = deal.pepperUrl.match(/-(\d+)(?:[?#]|$)/)?.[1];
      if (!threadId) continue;
      if (fetched > 0) await sleep(delayMs);
      fetched++;
      const info = parseThreadPage(await fetchText(deal.pepperUrl, { timeoutMs: ctx.timeoutMs, retries: 1 }), threadId);
      deal.enrichedAt = new Date().toISOString();
      if (!info) continue;
      if (info.nextBestPrice > 0 && (deal.price == null || info.nextBestPrice > deal.price)) deal.oldPrice = info.nextBestPrice;
      if (info.voucherCode) deal.code = info.voucherCode;
      if (info.endTs && info.endTs * 1000 > Date.now()) deal.expiresAt = new Date(info.endTs * 1000).toISOString();
      if (!deal.direct) {
        const shop = pickShopLink(deal.rawDescription || '', { linkHost: info.linkHost, merchant: deal.store });
        if (shop) {
          deal.url = shop;
          deal.direct = true;
          deal.via = undefined;
        }
      }
    } catch {
      // strona chwilowo niedostępna – spróbujemy przy następnym imporcie
    }
  }
  return fetched;
}
