import { fetchJson, makeDeal, stripHtml, toIso } from '../lib/util.mjs';

const ASSETS = 'https://shared.akamai.steamstatic.com/store_item_assets/';

/**
 * Przecenione gry ze Steam – oficjalne Steam Web API (IStoreQueryService),
 * ceny w złotówkach dla Polski, link prosto do strony gry w sklepie Steam.
 */
export default async function steamSource(source, ctx) {
  const total = Math.min(source.limit || 150, 500);
  const perPage = 100;
  const deals = [];

  for (let start = 0; start < total; start += perPage) {
    const input = {
      query: {
        start,
        count: Math.min(perPage, total - start),
        sort: 12, // trafność/popularność wśród przecenionych
        filters: {
          price_filters: { min_discount_percent: source.minDiscount ?? 20 },
          type_filters: { include_games: true, include_dlc: Boolean(source.includeDlc) },
        },
      },
      context: { language: source.language || 'polish', country_code: source.country || 'PL' },
      data_request: { include_basic_info: true, include_assets: true, include_all_purchase_options: true },
    };
    const res = await fetchJson(
      `https://api.steampowered.com/IStoreQueryService/Query/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`,
      { timeoutMs: ctx.timeoutMs }
    );
    const items = res?.response?.store_items;
    if (!Array.isArray(items)) throw new Error('Nieoczekiwany format odpowiedzi Steam');

    for (const it of items) {
      const offer = it.best_purchase_option;
      if (!offer || !(offer.discount_pct > 0) || !it.store_url_path) continue;
      const a = it.assets || {};
      const file = a.main_capsule || a.header || a.small_capsule;
      const end = offer.active_discounts?.[0]?.discount_end_date;
      deals.push(
        makeDeal({
          id: `steam-${it.id}`,
          source: source.id,
          title: it.name,
          description: stripHtml(it.basic_info?.short_description || '', 200),
          url: `https://store.steampowered.com/${it.store_url_path}`,
          store: 'Steam',
          category: 'Gry',
          price: Number(offer.final_price_in_cents) / 100,
          oldPrice: Number(offer.original_price_in_cents) / 100,
          currency: 'PLN',
          discount: offer.discount_pct,
          image: file && a.asset_url_format ? ASSETS + a.asset_url_format.replace('${FILENAME}', file) : null,
          expiresAt: end ? toIso(end) : null,
        })
      );
    }
    if (items.length < perPage) break;
  }
  return deals;
}
