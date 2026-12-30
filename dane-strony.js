/* =========================================================================
   dane-strony.js — JEDYNE MIEJSCE do edycji cen, nazw i danych kontaktowych.
   Zmieniasz tu wartości, a cała strona aktualizuje się sama (patrz strona.js).

   Wpisuj tu tylko potwierdzone dane. Nie zostawiaj tymczasowych wpisów:
   strona wstawia każdą wartość dosłownie (patrz README.md).

   Ceny: zatwierdzone 13.12.2026, brutto, w złotych („ceny na start”).
   Wydanie 1 (18.12.2026): bez płatności online i bez regulaminu na stronie.
   Wydanie 2 (19.12.2026): licznik ruchu i test A/B (ruch.js), polityka prywatności w wersji 2.
   ========================================================================= */

const DANE_STRONY = {
  /* --- Marka --- */
  marka: "Pomocnik Rodziny",        // marka i domena pomocnikrodziny.pl: decyzja 18.12.2026; „Pomocnik” to nazwa asystenta w aplikacji
  aplikacja: "Pomocnik",
  haslo: "Tablet, z którym Twój rodzic po prostu rozmawia. Ty masz spokój.",

  /* --- Dane firmy (do stopki, klauzuli w formularzu i prywatności) --- */
  firma: {
    nazwa: "SYLWIA FURTAK",           // firma z CEIDG (jednoosobowa działalność gospodarcza)
    wlascicielka: "Sylwia Furtak",
    nip: "8942864130",
    regon: "387699135",
    adres: "ul. Jedności Narodowej 66/17, 50-258 Wrocław",
    domena: "pomocnikrodziny.pl",
    ceidg: "https://aplikacja.ceidg.gov.pl/ceidg/ceidg.public.ui/SearchDetails.aspx?Id=df2261d3-3f3d-454c-99fb-2e94c61c507e",
  },

  /* --- Kontakt (podane przez właścicielkę 18.12.2026) --- */
  kontakt: {
    telefon: "739 900 739",           // link budowany jako tel:+48739900739 (strona.js dodaje +48)
    email: "kontakt@pomocnikrodziny.pl",
    godziny: "odpowiadamy w ciągu 24 godzin", // zamiast godzin pracy telefonu
  },

  /* --- Cennik (ceny brutto, zł) --- */
  cennik: {
    waluta: "zł",
    konfiguracjaQr: "0",            // rodzina ustawia sama kodem QR
    konfiguracja: "299",            // z naszą pomocą, do 2 godzin
    dopasowanie: "399",             // urządzenie spoza listy: tablet z Androidem 14+, telefon z Androidem 15+
    dopasowanieNowego: "99",       // nowe urządzenie zamiast zepsutego albo zgubionego, gdy trzeba je dopasować, a abonament kosztuje do 50 zł (decyzja 30.12.2026)
    wizytaBlisko: "999",            // u seniora, do 3 godzin jazdy od Wrocławia; dojazd i 6 godzin wspólnej pracy w cenie (decyzja 28.12.2026)
    wizytaDaleko: "1299",           // u seniora, pozostała część Polski; zakres ten sam
    planPodstawowy: "49",           // zł / mies.
    planZOpieka: "79",
    planPelna: "129",
    planKrotkie: "19,99",           // pakiet rozmów (serwer: plan short)
    planRozmowy: "29,99",           // pakiet rozmów (serwer: plan talk)
    /* Pakiet 1+1 dla obojga rodziców (decyzja 28.12.2026): dwa urządzenia, abonament = 1,5 ceny planu,
       uruchomienie obu w cenie jednego. Zmieniasz cenę planu wyżej? Przelicz też te trzy grupy
       i opisy planów w formularzu (index.html, data-jeden i data-para). */
    paraPodstawowy: "73,50",
    paraZOpieka: "118,50",
    paraPelna: "193,50",
    paraKrotkie: "29,99",
    paraRozmowy: "44,99",
    dwaPodstawowy: "98",            // dwa osobne abonamenty, do porównania
    dwaZOpieka: "158",
    dwaPelna: "258",
    dwaKrotkie: "39,98",
    dwaRozmowy: "59,98",
  },

  /* --- Polityka prywatności: numer i data wersji (prywatnosc.html, stopka tej strony) --- */
  polityka: {
    wersja: "4",                    // wersja 4: gdzie leżą kontakty i przypomnienia, znaczniki linku przy zgłoszeniu; wersja 3: zapis zgłoszeń z formularza w systemie kontaktów (12 mies.); wersja 2: licznik odwiedzin, ścieżka wizyty, narzędzia tylko za zgodą
    data: "30.12.2026",
  },

  /* --- Linki prawne --- */
  linki: {
    prywatnosc: "prywatnosc.html",
    // regulamin: brak w Wydaniu 1 — klient dostaje go przed zawarciem umowy
  },
};

/* Udostępnij config zarówno w przeglądarce, jak i (gdyby ktoś chciał) w Node. */
if (typeof window !== "undefined") window.DANE_STRONY = DANE_STRONY;
if (typeof module !== "undefined") module.exports = DANE_STRONY;
