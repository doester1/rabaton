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

| Źródło | Co daje |
|---|---|
| Pepper.pl – gorące i nowe (RSS) | okazje ze wszystkich polskich sklepów: elektronika, moda, dom, spożywcze, podróże… |
| Epic Games Store (API) | gry rozdawane obecnie za darmo |
| GamerPower (API) | darmowe gry, DLC i przedmioty na PC, konsole i telefony |
| CheapShark (API) | przecenione gry PC z ok. 30 sklepów (ceny w USD) |

Wszystkie są publicznymi kanałami RSS lub API przeznaczonymi do pobierania automatycznego. Każda karta linkuje do oryginału.

### Dodanie nowego źródła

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
