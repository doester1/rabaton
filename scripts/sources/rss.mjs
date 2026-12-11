import { parseFeed, tagAttr } from '../lib/feed.mjs';
import { decodeEntities, fetchText, makeDeal, parsePrice, shortHash, stripHtml, toIso } from '../lib/util.mjs';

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
 */
export default async function rssSource(source, ctx) {
  const xml = await fetchText(source.url, { timeoutMs: ctx.timeoutMs, accept: 'application/rss+xml, application/xml, text/xml' });
  const items = parseFeed(xml);
  if (!items.length) throw new Error('Kanał nie zawiera żadnych wpisów (zmienił się format lub adres?)');

  return items.map((it) => {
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

    const pct = title.match(/-\s?(\d{1,2})\s?%/);
    const isFree = /\b(za darmo|gratis|free)\b/i.test(title) || priceInfo?.value === 0;

    let image = it.image || null;
    if (image && image.includes('static.pepper.pl')) {
      image = image.replace(/\/re\/\d+x\d+\/qt\/\d+\//, '/re/300x300/qt/60/');
    }

    const link = (it.link || '').replace(/[?&]utm_[^#]*/i, '');

    return makeDeal({
      id: `${source.id.split('-')[0]}-${shortHash(it.guid || link || title)}`,
      source: source.id,
      title,
      description: stripHtml(
        it.description
          .replace(/^\s*<strong>[^<]*<\/strong>/i, '') // „585zł - Sklep” – mamy to w osobnych polach
          .replace(/\[shortcode[^\]]*\]/gi, '')
      ),
      url: link,
      store: merchant || source.store || null,
      category: normalizeCategory(source.category || it.categories[0]),
      type: isFree ? 'free' : 'deal',
      price: priceInfo?.value ?? null,
      currency: priceInfo?.currency,
      discount: pct ? parseInt(pct[1], 10) : null,
      image,
      heat,
      publishedAt: toIso(it.pubDate),
    });
  });
}
