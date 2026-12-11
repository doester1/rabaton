import { fetchJson, makeDeal, stripHtml, toIso } from '../lib/util.mjs';

/** Gry rozdawane obecnie za darmo w Epic Games Store. */
export default async function epicSource(source, ctx) {
  const country = source.country || 'PL';
  const locale = source.locale || 'pl';
  const data = await fetchJson(
    `https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=${locale}&country=${country}&allowCountries=${country}`,
    { timeoutMs: ctx.timeoutMs }
  );
  const elements = data?.data?.Catalog?.searchStore?.elements;
  if (!Array.isArray(elements)) throw new Error('Nieoczekiwany format odpowiedzi Epic Games');

  const now = Date.now();
  const deals = [];
  for (const e of elements) {
    const offers = e.promotions?.promotionalOffers?.flatMap((p) => p.promotionalOffers) || [];
    const active = offers.find(
      (o) =>
        o.discountSetting?.discountPercentage === 0 &&
        Date.parse(o.startDate) <= now &&
        Date.parse(o.endDate) > now
    );
    if (!active) continue;

    const slug =
      e.productSlug?.replace(/\/home$/, '') ||
      e.offerMappings?.find((m) => m.pageSlug)?.pageSlug ||
      e.catalogNs?.mappings?.find((m) => m.pageSlug)?.pageSlug;
    const img =
      e.keyImages?.find((k) => k.type === 'OfferImageWide') ||
      e.keyImages?.find((k) => k.type === 'DieselStoreFrontWide') ||
      e.keyImages?.find((k) => k.type === 'Thumbnail') ||
      e.keyImages?.[0];
    const original = e.price?.totalPrice?.originalPrice;
    const decimals = e.price?.totalPrice?.currencyInfo?.decimals ?? 2;

    deals.push(
      makeDeal({
        id: `epic-${e.id}`,
        source: source.id,
        title: e.title,
        description: stripHtml(e.description || ''),
        url: slug ? `https://store.epicgames.com/${locale}/p/${slug}` : `https://store.epicgames.com/${locale}/free-games`,
        store: 'Epic Games Store',
        category: 'Gry',
        type: 'free',
        price: 0,
        oldPrice: original ? original / 10 ** decimals : null,
        currency: e.price?.totalPrice?.currencyCode || 'PLN',
        discount: 100,
        image: img?.url ? img.url.replace(/ /g, '%20') : null,
        publishedAt: toIso(active.startDate),
        expiresAt: toIso(active.endDate),
      })
    );
  }
  return deals;
}
