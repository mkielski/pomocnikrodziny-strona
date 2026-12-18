/* =========================================================================
   strona.js — wspólne zachowanie strony:
   1) wstawia wartości z dane-strony.js w miejsca oznaczone data-cfg="...",
   2) przełącznik trybu jasny/ciemny (zapamiętany w localStorage),
   3) menu mobilne,
   4) rok w stopce.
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

  document.addEventListener("DOMContentLoaded", function () {
    wstawDane();
    initMotyw();
    initMenu();
    initRok();
  });
})();
