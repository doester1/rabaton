import { cleanUrl, fetchJson, makeDeal, parsePrice, resolveRedirect, stripHtml, toIso } from '../lib/util.mjs';

/**
 * Darmowe gry, DLC i przedmioty (Steam, Epic, GOG, Prime Gaming, konsole…).
 * Link GamerPower to przekierowanie – rozwijamy je do adresu w sklepie (z pamięcią podręczną).
 * Dane: GamerPower.com (wymagane podanie źródła – jest w stopce strony).
 */
export default async function gamerpowerSource(source, ctx) {
  const list = await fetchJson('https://www.gamerpower.com/api/giveaways?sort-by=date', { timeoutMs: ctx.timeoutMs });
  if (!Array.isArray(list)) throw new Error('Nieoczekiwany format odpowiedzi GamerPower');

  const typeLabel = { Game: 'gra', DLC: 'DLC', 'Early Access': 'wczesny dostęp', Other: 'dodatek' };

  const deals = list
    .filter((g) => !g.status || g.status === 'Active')
    .slice(0, source.limit || 80)
    .map((g) => {
      const worth = parsePrice(g.worth);
      const platforms = (g.platforms || '').split(',').map((p) => p.trim()).filter(Boolean);
      const platform =
        platforms.find((p) => /steam|epic|gog|prime|itch|ubisoft|ea app|origin|xbox|playstation|ps[45]|nintendo|switch|android|ios|battle\.net/i.test(p)) ||
        platforms[0];
      const title = g.title.replace(/\s+Giveaway$/i, '');
      return makeDeal({
        id: `gp-${g.id}`,
        source: source.id,
        title,
        description: [typeLabel[g.type] ? `Za darmo: ${typeLabel[g.type]}` : '', stripHtml(g.description || '', 180)]
          .filter(Boolean)
          .join(' · '),
        url: g.open_giveaway_url || g.gamerpower_url,
        direct: false,
        via: 'GamerPower',
        store: platform || 'GamerPower',
        category: 'Gry',
        type: 'free',
        price: 0,
        oldPrice: worth?.value || null,
        currency: worth?.currency || 'USD',
        discount: 100,
        image: g.image || g.thumbnail,
        publishedAt: toIso(g.published_date?.replace(' ', 'T') + 'Z'),
        expiresAt: g.end_date && g.end_date !== 'N/A' ? toIso(g.end_date.replace(' ', 'T') + 'Z') : null,
      });
    });

  // Rozwiń przekierowania równolegle, po kilka naraz; znane adresy bierz z poprzedniego importu.
  const queue = deals.filter((d) => {
    const prev = ctx.previous?.get(d.id);
    if (prev?.direct && prev.url) {
      d.url = prev.url;
      d.direct = true;
      d.via = undefined;
      return false;
    }
    return true;
  });
  const workers = Array.from({ length: 6 }, async () => {
    for (let d = queue.shift(); d; d = queue.shift()) {
      try {
        const target = await resolveRedirect(d.url, { timeoutMs: 8000 });
        if (target && !/gamerpower\.com/i.test(new URL(target).hostname)) {
          d.url = cleanUrl(target);
          d.direct = true;
          d.via = undefined;
        }
      } catch {
        // zostaje link GamerPower
      }
    }
  });
  await Promise.all(workers);
  return deals;
}
