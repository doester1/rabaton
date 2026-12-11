// Ustawienia zarobkowe strony. Puste wartości = funkcja wyłączona, strona działa normalnie.
// Po zmianie wystarczy wypchnąć plik na GitHuba – nie trzeba ponownie importować promocji.
window.RABATON_CONFIG = {
  // Adres strony z własną domeną (potrzebny do polityki prywatności i AdSense), np. "https://rabaton.pl".
  siteUrl: '',

  // Repozytorium z workflow importu – do ręcznej aktualizacji w trybie administratora
  // (wejdź raz na adres strony z dopiskiem #admin; wyłączenie: #admin-off).
  github: { repo: 'doester1/rabaton', workflow: 'update.yml' },

  // Kontakt do właściciela strony, pokazywany w polityce prywatności (np. adres e-mail do spraw strony).
  contact: '',

  adsense: {
    // Identyfikator wydawcy z AdSense: Konto → Informacje o koncie, np. "ca-pub-1234567890123456".
    client: '',
    // Identyfikatory bloków reklamowych (AdSense → Reklamy → Według bloku reklamowego).
    slots: {
      top: '', // baner nad listą promocji
      feed: '', // reklama między kartami (najlepiej blok typu „In-feed” albo „Display” responsywny)
      sidebar: '', // pod filtrami (tylko na komputerze)
    },
    feedEvery: 12, // co ile kart wstawić reklamę
    feedMax: 6, // najwięcej reklam w liście naraz
  },

  // Linki afiliacyjne. Reguła dotyczy linków do sklepu, którego domena pasuje do `match`.
  // Sposoby:
  //   param    – dopisuje parametr do adresu, np. Amazon: ?tag=twojtag-21
  //   template – owija adres w link sieci afiliacyjnej; {url} = zakodowany adres sklepu, {rawUrl} = niezakodowany
  //              np. Awin: "https://www.awin1.com/cread.php?awinmid=12345&awinaffid=67890&ued={url}"
  // Reguła bez wartości (value/template puste) jest pomijana.
  affiliate: {
    rules: [
      { match: 'amazon.pl', param: 'tag', value: '' },
      { match: 'amazon.de', param: 'tag', value: '' },
      { match: 'allegro.pl', template: '' },
      { match: 'aliexpress.com', template: '' },
      { match: 'hm.com', template: '' },
      { match: 'eveline.pl', template: '' },
      { match: 'gog.com', template: '' },
      // { match: 'sklep.pl', template: 'https://siec-afiliacyjna.pl/click?id=TWOJE_ID&url={url}' },
    ],
  },
};
