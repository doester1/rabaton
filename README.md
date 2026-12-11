# Rabaton

Wszystkie promocje w jednym miejscu. Importer co jakiś czas pobiera okazje z wielu źródeł, a strona pokazuje je z wyszukiwarką, filtrami i ulubionymi.

Nie wymaga instalowania żadnych paczek, wystarczy **Node.js 20+**.

## Szybki start

```powershell
npm run dev
```

Otwórz http://localhost:5173. Serwer od razu pobiera promocje i potem robi to automatycznie co 30 minut. Przycisk **Odśwież** na stronie uruchamia import od razu.

| Komenda | Co robi |
|---|---|
| `npm run dev` | strona + automatyczny import co `autoImportMinutes` minut |
| `npm start` | sama strona (bez automatycznego importu, przycisk „Odśwież” działa) |
| `npm run import` | jednorazowy import do `.data/deals.json` (lokalna kopia, poza gitem) |

Lokalne importy zapisują dane w `.data/`, a lokalny serwer pokazuje je zamiast opublikowanych. Plik `public/data/deals.json` w repozytorium aktualizuje tylko GitHub Actions, więc `git pull` nie powoduje konfliktów. Ręcznie zapiszesz go przez `node scripts/import.mjs --publish`.

Port zmienisz zmienną `PORT`, np. `$env:PORT=8080; npm start`.

## Źródła promocji

Skonfigurowane w [`sources.config.json`](sources.config.json):

| Źródło | Co daje | Link | Rabat |
|---|---|---|---|
| Sklepy na WooCommerce (Store API): Sylveco, Vianek, Paese, Czajnikowy, Many Mornings | produkty w promocji, cena i cena regularna | prosto do produktu | zawsze |
| Sklepy na Shopify (`/products.json`): Pepco, Eveline, YOPE, Mokosh, Bellamy | produkty z ceną niższą niż „przed” | prosto do produktu | zawsze |
| Steam (oficjalne Web API) | przecenione gry, ceny w zł, data końca promocji | prosto do sklepu | zawsze |
| GOG.com (katalog sklepu) | przecenione gry, ceny w zł | prosto do sklepu | zawsze |
| Epic Games Store (API) | gry rozdawane obecnie za darmo | prosto do sklepu | −100% |
| GamerPower (API) | darmowe gry, DLC i przedmioty (Steam, Epic, GOG, Prime, konsole) | rozwijany do sklepu | −100% |
| Pepper.pl – gorące i nowe (RSS) | okazje ze wszystkich polskich sklepów: elektronika, moda, dom, spożywcze… | do sklepu, gdy da się go ustalić | gdy podany |
| CheapShark (wyłączone) | gry PC z ~30 sklepów, ceny w USD | przez pośrednika | zawsze |

### Bezpośrednie linki i rabaty

- **Linki:** przyciski „Kup w …” prowadzą prosto do sklepu, bez stron pośrednich. Z linków usuwane są parametry śledzące i afiliacyjne (`utm_*`, `tag`, `ref`…). Pepper nie udostępnia linków do sklepów (jego przekierowania `/visit/` są zablokowane dla automatów w `robots.txt`), więc importer szuka linku do tego samego sklepu w opisie okazji. Gdy go nie ma, przycisk uczciwie mówi „Zobacz na Pepper”.
- **Rabat:** jest liczony z ceny i ceny sprzed obniżki, gdy obie są znane. Dla okazji z Peppera importer bierze cenę sprzed obniżki ze strony okazji i z opisu (np. „498 zł zamiast 779 zł”, „najniższa cena z 30 dni…”), a do tego kod rabatowy, jeśli jest. Gdy źródło nie podało ceny sprzed obniżki, karta mówi to wprost, zamiast zgadywać.
- Filtry **„Tylko z podanym rabatem”** i **„Tylko linki prosto do sklepu”** ukrywają resztę.

Strony okazji na Pepperze są pobierane tylko dla nowych okazji (maks. 40 na import, z przerwami), a wynik jest zapamiętywany.

### Dodanie nowego źródła

**Sklep na Shopify albo WooCommerce** – najlepsza opcja: pełne ceny, rabat i link prosto do produktu. Wystarczy domena:

```json
{ "id": "shop-nazwa", "name": "Nazwa sklepu", "type": "woocommerce", "domain": "www.sklep.pl", "store": "Nazwa", "category": "Dom", "retainDays": 0, "enabled": true }
```

Jak sprawdzić platformę sklepu: jeśli `https://sklep.pl/wp-json/wc/store/v1/products?on_sale=true` zwraca listę produktów, to WooCommerce. Jeśli `https://sklep.pl/products.json` zwraca `{"products":[...]}`, to Shopify. `id` sklepu zaczynaj od `shop-`, żeby strona przeplatała go z innymi sklepami w „Polecanych”. Shopify ogranicza liczbę zapytań, więc importer odpytuje te sklepy po kolei, z przerwami.

> Allegro nie da się podłączyć: jego oficjalne API nie ma już wyszukiwania ofert, a katalog produktów nie zawiera cen.

**Kanał RSS/Atom** (najprościej – wiele sklepów, blogów okazji i serwisów ma RSS):

```json
{
  "id": "moj-sklep",
  "name": "Mój sklep",
  "type": "rss",
  "url": "https://example.com/promocje.rss",
  "store": "Mój sklep",
  "category": "Elektronika",
  "retainDays": 3,
  "enabled": true
}
```

`store` i `category` są opcjonalne (nadpisują dane z kanału).

**Własny adapter** dla API: dodaj plik w `scripts/sources/`, który eksportuje `async function (source, ctx)` zwracającą tablicę `makeDeal({...})` (zobacz `epic.mjs` jako wzór). Potem zarejestruj go w `ADAPTERS` w `scripts/import.mjs`.

> Scrapowania stron sklepów celowo tu nie ma: łamie regulaminy wielu sklepów i psuje się przy każdej zmianie ich wyglądu. Jeśli sklep nie ma RSS, poszukaj jego feedu afiliacyjnego (np. Awin, Convertiser, TradeDoubler).

### Ustawienia

| Pole | Znaczenie |
|---|---|
| `settings.autoImportMinutes` | jak często `npm run dev` pobiera promocje (min. 5) |
| `settings.maxDeals` | maksymalna liczba promocji na stronie |
| `settings.maxAgeDays` | po ilu dniach usuwać okazje, które zniknęły ze źródła |
| `retainDays` (źródło) | ile dni trzymać okazję po zniknięciu z kanału; `0` = tylko bieżące |
| `enabled` (źródło) | `false` wyłącza źródło |

Jeśli źródło chwilowo nie działa, jego poprzednie promocje zostają na stronie, a stopka pokazuje błąd przy tym źródle.

## Publikacja w internecie (za darmo, z automatycznym odświeżaniem)

Folder `public/` to statyczna strona, więc wystarczy darmowy hosting. Gotowy workflow [`.github/workflows/update.yml`](.github/workflows/update.yml) co 2 godziny pobiera promocje i publikuje stronę na **GitHub Pages**:

1. Utwórz repozytorium na GitHubie i wypchnij ten folder (gałąź `main`).
2. W repozytorium: **Settings → Pages → Source: GitHub Actions**.
3. **Actions → Aktualizacja promocji → Run workflow**, żeby nie czekać na pierwsze uruchomienie.

Strona będzie pod `https://<twoj-login>.github.io/<repo>/`. Częstotliwość zmienisz w linii `cron` (np. `'*/30 * * * *'` = co 30 minut).

Na hostingu statycznym przycisk „Odśwież” się nie pokazuje (nie ma tam API), ale strona sama sprawdza nowe dane co 5 minut.

## Struktura

```
public/              strona (HTML, CSS, JS) + data/deals.json
scripts/import.mjs   importer: pobiera, scala, usuwa duplikaty i wygasłe, zapisuje JSON
scripts/sources/     adaptery źródeł (rss, epic, gamerpower, cheapshark)
scripts/serve.mjs    lokalny serwer + /api/refresh + harmonogram
sources.config.json  lista źródeł i ustawienia
```

## Funkcje strony

- wyszukiwarka (skrót `/`), zakładki: Wszystkie, Gorące (≥100° na Pepperze), Za darmo, Gry, Nowe dla Ciebie, Ulubione
- filtry: kategoria, sklep, źródło, minimalny rabat, cena maksymalna; liczniki przy każdej opcji
- sortowanie: najnowsze, najgorętsze, największy rabat, najniższa cena, kończące się
- ulubione i znacznik „NOWE” (od ostatniej wizyty) zapisywane w przeglądarce
- filtry zapisują się w adresie strony, więc można wysłać komuś link do konkretnego widoku
- tryb ciemny według ustawień systemu, wersja na telefon
