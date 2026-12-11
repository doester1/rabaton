import { decodeEntities, fetchWithRetry, makeDeal, sleep, stripHtml } from '../lib/util.mjs';
import { normalizeCategory } from './rss.mjs';

/**
 * Dowolny sklep na WooCommerce – publiczne Store API (/wp-json/wc/store/v1/products?on_sale=true),
 * z którego korzysta sam sklep. Zwraca tylko produkty w promocji.
 *
 *   { "type": "woocommerce", "domain": "www.czajnikowy.com.pl", "store": "Czajnikowy", "category": "Spożywcze" }
 */
export default async function woocommerceSource(source, ctx) {
  const base = `https://${source.domain.replace(/^https?:\/\//, '').replace(/\/$/, '')}`;
  const maxPages = source.maxPages ?? 3;
  const deals = [];

  for (let page = 1; page <= maxPages; page++) {
    if (page > 1) await sleep(source.delayMs ?? 800);
    const res = await fetchWithRetry(`${base}/wp-json/wc/store/v1/products?on_sale=true&per_page=100&page=${page}`, {
      timeoutMs: ctx.timeoutMs,
      accept: 'application/json',
    });
    const list = await res.json();
    if (!Array.isArray(list)) throw new Error('To nie wygląda na sklep WooCommerce (brak Store API)');

    for (const p of list) {
      if (p.is_in_stock === false || p.is_purchasable === false) continue;
      const pr = p.prices || {};
      const unit = 10 ** (pr.currency_minor_unit ?? 2);
      const price = Number(pr.sale_price || pr.price) / unit;
      const oldPrice = Number(pr.regular_price) / unit;
      if (!(oldPrice > price)) continue;
      deals.push(
        makeDeal({
          id: `${source.id}-${p.id}`,
          source: source.id,
          title: decodeEntities(p.name || ''),
          description: stripHtml(p.short_description || p.description || '', 180),
          url: p.permalink,
          store: source.store || source.domain,
          category: normalizeCategory(source.category || p.categories?.[0]?.name || 'Inne'),
          price,
          oldPrice,
          currency: pr.currency_code || 'PLN',
          // Niektóre sklepy wstawiają ikonę strony albo „placeholder” zamiast zdjęcia – pomijamy je.
          image: [p.images?.[0]?.thumbnail, p.images?.[0]?.src].find((u) => u && !/favicon|placeholder/i.test(u)) || null,
        })
      );
    }
    const totalPages = Number(res.headers.get('x-wp-totalpages') || 1);
    if (page >= totalPages || list.length < 100) break;
  }
  return deals.sort((a, b) => (b.discount ?? 0) - (a.discount ?? 0)).slice(0, source.limit ?? 120);
}
