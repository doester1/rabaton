import { fetchJson, makeDeal, round, shortHash, toIso } from '../lib/util.mjs';

const API = 'https://www.cheapshark.com/api/1.0';

/**
 * Przecenione gry PC z ~30 sklepów (Steam, GOG, Humble, Fanatical…). Ceny w USD.
 * Pośrednik: linki idą przez przekierowanie CheapShark, dlatego źródło jest domyślnie wyłączone
 * (Steam i GOG mamy bezpośrednio).
 */
export default async function cheapsharkSource(source, ctx) {
  const pageSize = Math.min(source.pageSize || 60, 60);
  const [stores, deals] = await Promise.all([
    fetchJson(`${API}/stores`, { timeoutMs: ctx.timeoutMs }),
    fetchJson(`${API}/deals?sortBy=Deal%20Rating&onSale=1&pageSize=${pageSize}`, { timeoutMs: ctx.timeoutMs }),
  ]);
  const storeNames = Object.fromEntries(stores.map((s) => [s.storeID, s.storeName]));
  const minSavings = source.minSavings ?? 0;

  return deals
    .filter((d) => parseFloat(d.savings) >= minSavings)
    .map((d) => {
      const price = parseFloat(d.salePrice);
      const oldPrice = parseFloat(d.normalPrice);
      return makeDeal({
        id: `cs-${shortHash(d.dealID)}`,
        source: source.id,
        title: d.title,
        description: [
          d.steamRatingText ? `Steam: ${d.steamRatingText} (${d.steamRatingPercent}%)` : '',
          d.metacriticScore && d.metacriticScore !== '0' ? `Metacritic: ${d.metacriticScore}` : '',
        ].filter(Boolean).join(' · '),
        url: `https://www.cheapshark.com/redirect?dealID=${d.dealID}`,
        direct: false, // CheapShark prosi o używanie swojego przekierowania
        via: 'CheapShark',
        store: storeNames[d.storeID] || 'Sklep z grami',
        category: 'Gry',
        price: round(price),
        oldPrice: round(oldPrice),
        currency: 'USD',
        discount: Math.round(parseFloat(d.savings)),
        image: d.thumb,
        publishedAt: toIso(d.lastChange),
      });
    });
}
