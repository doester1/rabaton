import { parseFeed, tagAttr } from '../lib/feed.mjs';
import { enrichPepperDeals, pickShopLink } from '../lib/pepper.mjs';
import {
  cleanUrl, decodeEntities, discountFromText, fetchText, makeDeal, parsePrice, recomputeDiscount, shortHash, stripHtml, toIso,
} from '../lib/util.mjs';

// Ujednolicenie nazw kategorii z różnych kanałów.
const CATEGORY_MAP = {
  gaming: 'Gry',
  gry: 'Gry',
  'artykuły spożywcze': 'Spożywcze',
  'dom i mieszkanie': 'Dom',
  'ogród i majsterkowanie': 'Ogród i majsterkowanie',
  'rodzina i dzieci': 'Dzieci',
  'kultura i rozrywka': 'Kultura i rozrywka',
  'sport i turystyka': 'Sport',
  'zdrowie i uroda': 'Zdrowie i uroda',
  'usługi i subskrypcje': 'Usługi',
  'internet i telefonia': 'Usługi',
  'finanse i ubezpieczenia': 'Finanse',
};

export function normalizeCategory(name) {
  if (!name) return 'Inne';
  return CATEGORY_MAP[name.trim().toLowerCase()] || name.trim();
}

/**
 * Dowolny kanał RSS/Atom. Rozumie dodatkowe pola Peppera
 * (<pepper:merchant name price>, temperatura w tytule „311° - ...”).
 *
 * Opcje źródła:
 *   via            – nazwa serwisu z okazjami; jego linki nie są „bezpośrednie”, więc szukamy linku do sklepu w opisie
 *   pepperDetails  – dla Peppera: dociągnij ze strony okazji cenę „przed”, kod rabatowy i domenę sklepu
 */
export default async function rssSource(source, ctx) {
  const xml = await fetchText(source.url, { timeoutMs: ctx.timeoutMs, accept: 'application/rss+xml, application/xml, text/xml' });
  const items = parseFeed(xml);
  if (!items.length) throw new Error('Kanał nie zawiera żadnych wpisów (zmienił się format lub adres?)');
  const prefix = source.idPrefix || source.id.split('-')[0];

  const deals = items.map((it) => {
    let title = it.title;
    let heat = null;
    const heatMatch = title.match(/^\s*(-?\d+)°\s*-\s*/);
    if (heatMatch) {
      heat = parseInt(heatMatch[1], 10);
      title = title.slice(heatMatch[0].length);
    }

    // Pepper koduje encje podwójnie („H&amp;amp;M”), stąd drugi decode.
    const merchant = decodeEntities(tagAttr(it.raw, 'pepper:merchant', 'name')) || null;
    let priceInfo = parsePrice(tagAttr(it.raw, 'pepper:merchant', 'price'));
    if (!priceInfo) {
      const strong = it.description.match(/<strong>([^<]*?\d[^<]*?)<\/strong>/i);
      if (strong) priceInfo = parsePrice(strong[1].split(' - ')[0]);
    }

    // Cena podana wprost w tytule („… za 4 759 zł”) jest pewniejsza niż pole sprzedawcy.
    const titlePrice = title.match(/\bza\s+(\d[\d\s ]*(?:[.,]\d{1,2})?)\s*(zł|pln)(?![\p{L}])/iu);
    if (titlePrice) priceInfo = parsePrice(`${titlePrice[1]} zł`) || priceInfo;

    const body = it.description.replace(/^\s*<strong>[^<]*<\/strong>/i, '').replace(/\[shortcode[^\]]*\]/gi, '');
    const fromTitle = discountFromText(title);
    const fromBody = discountFromText(stripHtml(body, 5000));
    // Para „cena zamiast cena” z opisu musi dotyczyć ceny tej okazji (oferty zbiorcze wymieniają kilka produktów).
    if (fromBody.price != null && priceInfo && Math.abs(fromBody.price - priceInfo.value) > priceInfo.value * 0.01) {
      delete fromBody.oldPrice;
      delete fromBody.price;
    }
    const isFree = /\b(za darmo|gratis|free)\b/i.test(title) || priceInfo?.value === 0;

    let image = it.image || null;
    if (image && image.includes('static.pepper.pl')) {
      image = image.replace(/\/re\/\d+x\d+\/qt\/\d+\//, '/re/300x300/qt/60/');
    }

    const itemUrl = (it.link || '').replace(/[?&]utm_[^#]*/i, '');
    let url = cleanUrl(itemUrl);
    let direct = true;
    if (source.via) {
      const shop = pickShopLink(it.description, { merchant });
      if (shop) url = shop;
      else direct = false;
    }

    const deal = makeDeal({
      id: `${prefix}-${shortHash(it.guid || itemUrl || title)}`,
      source: source.id,
      title,
      description: stripHtml(body),
      url,
      direct,
      via: direct ? undefined : source.via,
      store: merchant || source.store || null,
      category: normalizeCategory(source.category || it.categories[0]),
      type: isFree ? 'free' : 'deal',
      price: priceInfo?.value ?? fromBody.price ?? null,
      oldPrice: fromTitle.oldPrice ?? fromBody.oldPrice ?? null,
      currency: priceInfo?.currency,
      discount: fromTitle.discount ?? fromBody.discount ?? null,
      discountUpTo: fromTitle.discount != null ? fromTitle.discountUpTo : fromBody.discountUpTo,
      image,
      heat,
      publishedAt: toIso(it.pubDate),
    });
    deal.pepperUrl = itemUrl;
    deal.rawDescription = it.description;
    return deal;
  });

  if (source.pepperDetails) {
    await enrichPepperDeals(deals, ctx, { maxPages: source.maxDetailPages ?? 40 });
  }
  for (const d of deals) {
    // Link do serwisu z okazjami zostaje tylko wtedy, gdy nie znaleźliśmy linku do sklepu.
    if (!d.direct) d.url = cleanUrl(d.pepperUrl);
    else if (!d.store) {
      try { d.store = new URL(d.url).hostname.replace(/^www\d?\./, ''); } catch { /* zły adres */ }
    }
    delete d.pepperUrl;
    delete d.rawDescription;
    recomputeDiscount(d);
  }
  return deals;
}
