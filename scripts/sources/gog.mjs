import { fetchJson, makeDeal } from '../lib/util.mjs';

/** Przecenione gry z GOG.com – publiczny katalog sklepu, ceny w złotówkach, link prosto do gry. */
export default async function gogSource(source, ctx) {
  const total = Math.min(source.limit || 100, 400);
  const perPage = 50; // API zwraca maksymalnie 50 produktów na stronę
  const deals = [];

  for (let page = 1; (page - 1) * perPage < total; page++) {
    const url =
      'https://catalog.gog.com/v1/catalog?' +
      new URLSearchParams({
        limit: String(Math.min(perPage, total - (page - 1) * perPage)),
        page: String(page),
        order: source.order || 'desc:trending',
        discounted: 'eq:true',
        productType: 'in:game,pack',
        countryCode: source.country || 'PL',
        currencyCode: source.currency || 'PLN',
        locale: 'pl-PL',
      });
    const res = await fetchJson(url, { timeoutMs: ctx.timeoutMs });
    if (!Array.isArray(res?.products)) throw new Error('Nieoczekiwany format odpowiedzi GOG');

    for (const p of res.products) {
      const final = parseFloat(p.price?.finalMoney?.amount);
      const base = parseFloat(p.price?.baseMoney?.amount);
      const pct = parseInt(String(p.price?.discount || '').replace(/[^\d]/g, ''), 10);
      if (!Number.isFinite(final) || !(pct > 0)) continue;
      deals.push(
        makeDeal({
          id: `gog-${p.id}`,
          source: source.id,
          title: p.title,
          description: [p.developers?.[0], p.reviewsRating ? `ocena ${(p.reviewsRating / 10).toFixed(1)}/5` : '']
            .filter(Boolean)
            .join(' · '),
          url: p.storeLink || `https://www.gog.com/pl/game/${p.slug}`,
          store: 'GOG.com',
          category: 'Gry',
          price: final,
          oldPrice: Number.isFinite(base) ? base : null,
          currency: p.price?.finalMoney?.currency || 'PLN',
          discount: pct,
          image: p.coverHorizontal || p.coverVertical || null,
        })
      );
    }
    if (res.products.length < perPage || page >= (res.pages || 1)) break;
  }
  return deals;
}
