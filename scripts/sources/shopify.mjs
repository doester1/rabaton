import { fetchJson, makeDeal, sleep, stripHtml, toIso } from '../lib/util.mjs';
import { normalizeCategory } from './rss.mjs';

/**
 * Dowolny sklep na Shopify – publiczny plik /products.json (ten sam, z którego korzysta sklep).
 * Bierze produkty dostępne, których cena jest niższa niż cena „przed” (compare_at_price).
 *
 *   { "type": "shopify", "domain": "www.pepco.pl", "store": "Pepco", "category": "Dom" }
 */
// Wszystkie sklepy Shopify stoją na tej samej infrastrukturze i dzielą limit zapytań,
// więc odpytujemy je po kolei, z przerwą między sklepami.
let queue = Promise.resolve();

export default function shopifySource(source, ctx) {
  const run = queue.then(() => fetchShop(source, ctx));
  queue = run.catch(() => {}).then(() => sleep(source.delayMs ?? 1500));
  return run;
}

async function fetchShop(source, ctx) {
  const base = `https://${source.domain.replace(/^https?:\/\//, '').replace(/\/$/, '')}`;
  const maxPages = source.maxPages ?? 4;
  const deals = [];

  for (let page = 1; page <= maxPages; page++) {
    if (page > 1) await sleep(source.delayMs ?? 1500); // Shopify ogranicza liczbę zapytań – nie spieszymy się
    const res = await fetchJson(`${base}/products.json?limit=250&page=${page}`, { timeoutMs: ctx.timeoutMs, retries: 2 });
    const products = res?.products;
    if (!Array.isArray(products)) throw new Error('To nie wygląda na sklep Shopify (brak /products.json)');

    for (const p of products) {
      const onSale = (p.variants || []).filter((v) => v.available !== false && +v.compare_at_price > +v.price && +v.price >= 0);
      if (!onSale.length) continue;
      // Wariant z największym rabatem
      const v = onSale.reduce((best, x) => (1 - x.price / x.compare_at_price > 1 - best.price / best.compare_at_price ? x : best));
      const img = (v.featured_image?.src) || p.images?.[0]?.src || null;
      deals.push(
        makeDeal({
          id: `${source.id}-${p.id}`,
          source: source.id,
          title: onSale.length === 1 && p.variants.length > 1 && v.title !== 'Default Title' ? `${p.title} – ${v.title}` : p.title,
          description: stripHtml(p.body_html || '', 180),
          url: `${base}/products/${p.handle}${p.variants.length > 1 ? `?variant=${v.id}` : ''}`,
          store: source.store || source.domain,
          category: normalizeCategory(source.category || p.product_type || 'Inne'),
          price: +v.price,
          oldPrice: +v.compare_at_price,
          currency: source.currency || 'PLN',
          image: img ? img.replace(/(\.\w+)(\?|$)/, '_600x$1$2') : null,
          publishedAt: toIso(p.published_at),
        })
      );
    }
    if (products.length < 250) break;
  }

  // Najpierw największe rabaty; limit, żeby jeden sklep nie zalał strony.
  return deals.sort((a, b) => (b.discount ?? 0) - (a.discount ?? 0)).slice(0, source.limit ?? 120);
}
