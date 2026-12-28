/* =========================================================================
   strona.js — wspólne zachowanie strony:
   1) wstawia wartości z dane-strony.js w miejsca oznaczone data-cfg="...",
   2) przełącznik trybu jasny/ciemny (zapamiętany w localStorage),
   3) menu mobilne,
   4) rok w stopce,
   5) filmy: pion (9x16) na wąskich ekranach, poziom (16x9) na szerszych.
   Czysty vanilla JS, bez zależności. Nic nie wysyła na zewnątrz.
   ========================================================================= */
(function () {
  "use strict";

  /* --- 1. Wstawianie wartości z configu: data-cfg="cennik.zestaw.cenaJednorazowa" --- */
  function wartoscZeSciezki(obj, sciezka) {
    return sciezka.split(".").reduce(function (o, k) {
      return o == null ? undefined : o[k];
    }, obj);
  }
  function wstawDane() {
    if (typeof DANE_STRONY === "undefined") return;
    document.querySelectorAll("[data-cfg]").forEach(function (el) {
      var v = wartoscZeSciezki(DANE_STRONY, el.getAttribute("data-cfg"));
      if (v == null) return;
      if (el.hasAttribute("data-cfg-attr")) {
        var attr = el.getAttribute("data-cfg-attr");
        // dla telefonu/maila budujemy pełny odnośnik
        if (attr === "href-tel") {
          // numer bez kierunkowego traktujemy jako polski: 739 900 739 -> tel:+48739900739
          var numer = String(v).replace(/[^+0-9]/g, "");
          if (numer.charAt(0) !== "+") numer = "+48" + numer;
          el.setAttribute("href", "tel:" + numer);
        }
        else if (attr === "href-mail") el.setAttribute("href", "mailto:" + v);
        else el.setAttribute(attr, v);
        if (el.hasAttribute("data-cfg-tekst")) el.textContent = v;
      } else {
        el.textContent = v;
      }
    });
  }

  /* --- 2. Tryb jasny/ciemny --- */
  function ustawMotyw(m) {
    if (m === "jasny" || m === "ciemny") {
      document.documentElement.setAttribute("data-motyw", m);
    } else {
      document.documentElement.removeAttribute("data-motyw"); // wróć do systemowego
    }
    try { localStorage.setItem("pomocnik-motyw", m || "auto"); } catch (e) {}
    var btn = document.querySelector(".motyw-przycisk");
    if (btn) {
      var ciemny = document.documentElement.getAttribute("data-motyw") === "ciemny"
        || (!document.documentElement.getAttribute("data-motyw")
            && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
      btn.textContent = ciemny ? "☀︎" : "☾";
      btn.setAttribute("aria-label", ciemny ? "Włącz tryb jasny" : "Włącz tryb ciemny");
    }
  }
  function initMotyw() {
    var zapisany = null;
    try { zapisany = localStorage.getItem("pomocnik-motyw"); } catch (e) {}
    if (zapisany === "jasny" || zapisany === "ciemny") ustawMotyw(zapisany);
    else ustawMotyw(null);
    var btn = document.querySelector(".motyw-przycisk");
    if (btn) {
      btn.addEventListener("click", function () {
        var ciemnyTeraz = document.documentElement.getAttribute("data-motyw") === "ciemny"
          || (!document.documentElement.getAttribute("data-motyw")
              && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
        ustawMotyw(ciemnyTeraz ? "jasny" : "ciemny");
      });
    }
  }

  /* --- 3. Menu mobilne --- */
  function initMenu() {
    var btn = document.querySelector(".menu-przycisk");
    var nav = document.querySelector(".nawigacja");
    if (!btn || !nav) return;
    btn.addEventListener("click", function () {
      var otwarte = nav.classList.toggle("otwarte");
      btn.setAttribute("aria-expanded", otwarte ? "true" : "false");
    });
  }

  /* --- 4. Rok w stopce --- */
  function initRok() {
    document.querySelectorAll("[data-rok]").forEach(function (el) {
      el.textContent = new Date().getFullYear();
    });
  }

  /* --- 5. Filmy: układ pionowy na wąskich ekranach, poziomy na szerszych ---
     W HTML jest wersja pozioma (działa bez JS). Filmu, który już gra albo ruszył, nie przełączamy.
     Pionowy plik podajemy przez atrybut src, a nie przez load(): po load() Chrome pomija preload="none"
     i od razu zaczyna pobierać każdy film na stronie (zmierzone 28.12.2026), a zmiana src to ustawienie szanuje. */
  function initFilmy() {
    var filmy = document.querySelectorAll("video[data-baza]");
    if (!filmy.length || !window.matchMedia) return;
    var waski = window.matchMedia("(max-width: 640px)");
    function ustaw() {
      filmy.forEach(function (v) {
        if (!v.paused || v.currentTime > 0) return;
        var uklad = waski.matches ? "9x16" : "16x9";
        if (v.getAttribute("data-uklad") === uklad) return;
        var baza = v.getAttribute("data-baza");
        v.setAttribute("data-uklad", uklad);
        v.setAttribute("poster", baza + "-" + uklad + "-plakat.jpg");
        var plik = "";
        v.querySelectorAll("source[data-rozszerzenie]").forEach(function (z) {
          var adres = baza + "-" + uklad + "." + z.getAttribute("data-rozszerzenie");
          z.setAttribute("src", adres);
          if (!plik && v.canPlayType(z.getAttribute("type"))) plik = adres;
        });
        var okno = v.parentNode;
        if (okno && okno.classList) okno.classList.toggle("pion", waski.matches);
        if (plik) v.setAttribute("src", plik);
        else v.load();
      });
    }
    ustaw();
    /* Chrome na komputerze nie włącza filmu kliknięciem w obraz, dopóki nic nie pobrał (zmierzone 28.12.2026): działa wtedy
       tylko mały przycisk w rogu. Pierwsze kliknięcie w obraz włącza więc film tutaj; pasek odtwarzacza i wszystkie
       następne kliknięcia obsługuje sama przeglądarka. */
    filmy.forEach(function (v) {
      v.addEventListener("click", function (e) {
        if (!v.paused || v.readyState > 0) return;
        if (v.getBoundingClientRect().bottom - e.clientY < 72) return; // pasek odtwarzacza
        setTimeout(function () {
          if (!v.paused) return; // ta przeglądarka włączyła film sama
          var p = v.play();
          if (p && p.catch) p.catch(function () { /* przycisk odtwarzacza działa dalej */ });
        }, 0);
      });
    });
    if (waski.addEventListener) waski.addEventListener("change", ustaw);
    else if (waski.addListener) waski.addListener(ustaw);
  }

  /* --- 6. Film w hero (strona główna): zawsze 16x9, gra sam bez dźwięku w pętli (napisy są w obrazie) ---
     Przycisk „Włącz dźwięk” puszcza film od początku z dźwiękiem i odtwarzaczem. Przy ograniczonym ruchu albo oszczędzaniu
     danych film nie rusza sam: plakat, odtwarzacz i przycisk „Odtwórz film”. Zdarzenie „film-wlaczony” na <video>
     odbiera ruch.js (pomiar liczy się dopiero od niego, README.md). */
  function initHeroFilm() {
    var v = document.querySelector("video[data-film-czeka]");
    var btn = document.querySelector("[data-film-wlacz]");
    if (!v || !btn) return;
    var wlaczony = false;
    var bezRuchu = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    var oszczedza = !!(navigator.connection && navigator.connection.saveData);
    var bezAutostartu = bezRuchu || oszczedza;
    var napis = btn.querySelector("[data-film-wlacz-napis]") || btn;

    // zPrzycisku: z naszego przycisku (od początku, fokus na odtwarzacz); bez niego: przycisk odtwarzacza już puścił film.
    function wlacz(zPrzycisku) {
      if (wlaczony) return;
      wlaczony = true;
      v.loop = false;
      v.muted = false;
      v.controls = true;
      btn.hidden = true;
      if (zPrzycisku) {
        try { v.currentTime = 0; } catch (e) { /* bez metadanych: film i tak zacznie od początku */ }
        var p = v.play();
        if (p && p.catch) p.catch(function () { /* przeglądarka nie pozwoliła: odtwarzacz jest widoczny */ });
        v.focus();
      }
      v.dispatchEvent(new Event("film-wlaczony"));
    }

    if (bezAutostartu) {
      v.removeAttribute("autoplay");
      v.autoplay = false;
      v.loop = false;
      v.pause();
      try { v.currentTime = 0; } catch (e) { /* jeszcze bez metadanych */ }
      v.controls = true;
      napis.textContent = "Odtwórz film";
      // Odtworzenie przyciskiem odtwarzacza to też świadoma decyzja: działa jak „Odtwórz film”.
      v.addEventListener("play", function () { wlacz(false); });
    }
    btn.hidden = false;
    btn.addEventListener("click", function () { wlacz(true); });
  }

  document.addEventListener("DOMContentLoaded", function () {
    wstawDane();
    initMotyw();
    initMenu();
    initRok();
    initFilmy();
    initHeroFilm();
  });
})();
