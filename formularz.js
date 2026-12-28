/* =========================================================================
   formularz.js — formularz zgłoszenia („Zgłoś się, oddzwonimy”).
   - sprawdza pola w przeglądarce (wymagane: imię, e-mail, zgoda),
   - wysyła zgłoszenie JSON-em na ADRES_ZGLOSZEN (POST),
   - 204 (albo inna odpowiedź 2xx) -> dziekujemy.html,
   - 429, inne 4xx, 5xx, błąd sieci -> czytelny komunikat z mailem i telefonem.
   - dołącza utm_* z adresu wejścia (ruch.js trzyma je w pamięci strony),
   - mówi licznikowi ruchu (ruch.js) o etapach: form_submit, form_error, lead_sent.
   Bez localStorage i bez zewnętrznych skryptów; lead_sent dopiero po odpowiedzi 2xx serwera.
   Pole „website” to pułapka na boty: ludzie go nie widzą, wysyłamy je puste.
   ========================================================================= */
(function () {
  "use strict";

  var ADRES_ZGLOSZEN = "https://api.pomocnikrodziny.pl/v1/public/lead";
  var LIMIT_CZASU_MS = 15000;

  var PLANY = ["podstawowy", "z-opieka", "pelna-opieka", "krotkie-rozmowy", "rozmowy", "nie-wiem"];
  /* Pole „tablet” serwera zna tylko te trzy wartości; telefon i pakiet 1+1 opisujemy w pierwszych wierszach wiadomości. */
  var TABLET = ["mam", "kupie", "nie-wiem"];
  var URZADZENIA = {
    "mam": "mam tablet Galaxy Tab A11+ 5G",
    "kupie": "kupię tablet",
    "mam-telefon": "mam telefon z Androidem 15+",
    "kupie-telefon": "kupię telefon z Androidem 15+",
    "nie-wiem": "nie wiem jeszcze",
  };
  /* Serwer przyjmuje do 1000 znaków wiadomości; 200 zostaje na nasze wiersze o urządzeniach. */
  var MAKS = { name: 80, phone: 30, city: 60, message: 800 };

  function pokazBlad(input, komunikat) {
    var box = document.getElementById(input.id + "-blad");
    input.setAttribute("aria-invalid", "true");
    if (box) box.textContent = komunikat;
  }
  function wyczyscBlad(input) {
    var box = document.getElementById(input.id + "-blad");
    input.removeAttribute("aria-invalid");
    if (box) box.textContent = "";
  }

  function walidujEmail(v) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
  }
  function walidujTelefon(v) {
    // pole opcjonalne; jeśli podane — cyfry, spacje, +, -, nawiasy
    if (!v) return true;
    return /^[+0-9][0-9 \-()]{6,}$/.test(v);
  }

  function daneKontaktu() {
    var d = (typeof DANE_STRONY !== "undefined" && DANE_STRONY.kontakt) ? DANE_STRONY.kontakt : {};
    return {
      email: d.email || "kontakt@pomocnikrodziny.pl",
      telefon: d.telefon || "739 900 739",
    };
  }

  /* Komunikat błędu wysyłki: tekst + mail + telefon (budowane bez innerHTML). */
  function pokazBladWysylki(box, tekst) {
    var k = daneKontaktu();
    var numer = String(k.telefon).replace(/[^+0-9]/g, "");
    if (numer.charAt(0) !== "+") numer = "+48" + numer;

    while (box.firstChild) box.removeChild(box.firstChild);
    var p1 = document.createElement("p");
    p1.textContent = tekst;
    var p2 = document.createElement("p");
    p2.appendChild(document.createTextNode("Napisz do nas: "));
    var mail = document.createElement("a");
    mail.href = "mailto:" + k.email;
    mail.textContent = k.email;
    p2.appendChild(mail);
    p2.appendChild(document.createTextNode(" albo zadzwoń: "));
    var tel = document.createElement("a");
    tel.href = "tel:" + numer;
    tel.textContent = k.telefon;
    p2.appendChild(tel);
    p2.appendChild(document.createTextNode("."));
    box.appendChild(p1);
    box.appendChild(p2);
    box.hidden = false;
  }

  function tekstBledu(status) {
    if (status === 429) {
      return "Przyszło od Ciebie za dużo zgłoszeń w krótkim czasie. Spróbuj ponownie za kilka minut.";
    }
    if (status >= 400 && status < 500) {
      return "Nie udało się przyjąć zgłoszenia. Sprawdź, czy pola są dobrze wypełnione, i spróbuj jeszcze raz.";
    }
    if (status >= 500) {
      return "Nasz serwer ma chwilowy kłopot i zgłoszenie nie dotarło.";
    }
    return "Nie udało się wysłać zgłoszenia. Sprawdź połączenie z internetem i spróbuj jeszcze raz.";
  }

  /* Licznik ruchu (ruch.js); bez niego formularz działa tak samo. */
  function ruch(nazwa, miejsce) {
    try { if (window.Ruch) window.Ruch.zdarzenie(nazwa, miejsce); } catch (e) {}
  }
  function znacznikiLinku() {
    try { return window.Ruch ? window.Ruch.utmDoZgloszenia() : {}; } catch (e) { return {}; }
  }

  function wartosc(form, nazwa) {
    var el = form.elements[nazwa];
    return el ? String(el.value).trim() : "";
  }

  function czyPara(form) {
    var el = form.elements["pair"];
    return !!(el && el.checked);
  }

  /* Wiersze o pakiecie 1+1 i o telefonie na początku wiadomości; przy samym tablecie nie ma ich wcale. */
  function wierszeOUrzadzeniach(form) {
    var pierwsze = wartosc(form, "tablet");
    if (czyPara(form)) {
      return ["Pakiet 1+1 dla obojga rodziców.",
        "Pierwsze urządzenie: " + (URZADZENIA[pierwsze] || URZADZENIA["nie-wiem"]) + ".",
        "Drugie urządzenie: " + (URZADZENIA[wartosc(form, "second")] || URZADZENIA["nie-wiem"]) + "."];
    }
    if (URZADZENIA[pierwsze] && TABLET.indexOf(pierwsze) === -1) return ["Urządzenie: " + URZADZENIA[pierwsze] + "."];
    return [];
  }

  /* Zbiera dane w kształcie przyjmowanym przez endpoint. Puste pola opcjonalne pomijamy. */
  function zbudujZgloszenie(form) {
    var z = {
      name: wartosc(form, "name"),
      email: wartosc(form, "email"),
      consent: true,
      website: form.elements["website"] ? String(form.elements["website"].value) : "",
    };
    var phone = wartosc(form, "phone");
    var plan = wartosc(form, "plan");
    var tablet = wartosc(form, "tablet");
    var city = wartosc(form, "city");
    var message = wartosc(form, "message");
    if (phone) z.phone = phone;
    if (PLANY.indexOf(plan) !== -1) z.plan = plan;
    if (TABLET.indexOf(tablet) !== -1) z.tablet = tablet;
    if (city) z.city = city;
    var wiersze = wierszeOUrzadzeniach(form);
    if (message && wiersze.length) wiersze.push("");
    if (message) wiersze.push(message);
    if (wiersze.length) z.message = wiersze.join("\n");
    var utm = znacznikiLinku();
    Object.keys(utm).forEach(function (k) { z[k] = utm[k]; });
    return z;
  }

  function wyslij(zgloszenie) {
    var kontroler = (typeof AbortController !== "undefined") ? new AbortController() : null;
    var zegar = kontroler ? setTimeout(function () { kontroler.abort(); }, LIMIT_CZASU_MS) : null;
    var opcje = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(zgloszenie),
    };
    if (kontroler) opcje.signal = kontroler.signal;
    return fetch(ADRES_ZGLOSZEN, opcje).then(
      function (res) { if (zegar) clearTimeout(zegar); return res.status; },
      function () { if (zegar) clearTimeout(zegar); return 0; } // 0 = błąd sieci albo przekroczony czas
    );
  }

  function obsluz(form) {
    var bladWysylki = document.getElementById("formularz-blad");
    var przycisk = form.querySelector('button[type="submit"]');
    var tekstPrzycisku = przycisk ? przycisk.textContent : "";
    var wysylanie = false;

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (wysylanie) return;
      var ok = true;

      var imie = form.elements["name"];
      var email = form.elements["email"];
      var telefon = form.elements["phone"];
      var miasto = form.elements["city"];
      var wiadomosc = form.elements["message"];
      var zgoda = form.elements["consent"];

      [imie, email, telefon, miasto, wiadomosc].forEach(function (el) { if (el) wyczyscBlad(el); });
      var zgodaBox = document.getElementById("zgoda-blad");
      if (zgodaBox) zgodaBox.textContent = "";
      if (zgoda) zgoda.removeAttribute("aria-invalid");
      if (bladWysylki) bladWysylki.hidden = true;

      var vImie = imie.value.trim();
      var vEmail = email.value.trim();
      if (!vImie) { pokazBlad(imie, "Podaj imię, żebyśmy wiedzieli, jak się zwracać."); ok = false; }
      else if (vImie.length > MAKS.name) { pokazBlad(imie, "Imię może mieć najwyżej " + MAKS.name + " znaków."); ok = false; }
      if (!vEmail) { pokazBlad(email, "Podaj adres e-mail do kontaktu."); ok = false; }
      else if (!walidujEmail(vEmail)) { pokazBlad(email, "To nie wygląda na poprawny adres e-mail."); ok = false; }
      if (telefon) {
        var vTel = telefon.value.trim();
        if (vTel.length > MAKS.phone || !walidujTelefon(vTel)) { pokazBlad(telefon, "Numer telefonu wygląda na niepełny albo za długi."); ok = false; }
      }
      if (miasto && miasto.value.trim().length > MAKS.city) { pokazBlad(miasto, "Nazwa miejscowości może mieć najwyżej " + MAKS.city + " znaków."); ok = false; }
      if (wiadomosc && wiadomosc.value.trim().length > MAKS.message) { pokazBlad(wiadomosc, "Wiadomość może mieć najwyżej " + MAKS.message + " znaków."); ok = false; }
      if (!zgoda || !zgoda.checked) {
        if (zgodaBox) zgodaBox.textContent = "Potrzebujemy Twojej zgody, żeby się odezwać.";
        if (zgoda) zgoda.setAttribute("aria-invalid", "true");
        ok = false;
      }

      if (!ok) {
        form.querySelectorAll('[aria-invalid="true"]').forEach(function (el) { ruch("form_error", el.name); });
        // fokus na pierwsze błędne pole (dostępność)
        var pierwszyBlad = form.querySelector('[aria-invalid="true"]');
        if (pierwszyBlad) pierwszyBlad.focus();
        return;
      }

      wysylanie = true;
      if (przycisk) { przycisk.disabled = true; przycisk.textContent = "Wysyłam…"; }
      ruch("form_submit");

      wyslij(zbudujZgloszenie(form)).then(function (status) {
        if (status >= 200 && status < 300) {
          var dalej = function () { window.location.href = "dziekujemy.html"; };
          try {
            if (window.Ruch) { window.Ruch.leadWyslany(dalej); return; }
          } catch (e) {}
          dalej();
          return;
        }
        ruch("form_error", "wysylka");
        wysylanie = false;
        if (przycisk) { przycisk.disabled = false; przycisk.textContent = tekstPrzycisku; }
        if (bladWysylki) {
          pokazBladWysylki(bladWysylki, tekstBledu(status));
          bladWysylki.setAttribute("tabindex", "-1");
          bladWysylki.focus();
        }
      });
    });
  }

  /* Przyciski „Pytam o plan …” ustawiają wybór planu w formularzu (ta sama strona albo ?plan=). */
  function ustawPlan(form, plan) {
    var select = form.elements["plan"];
    if (select && PLANY.indexOf(plan) !== -1) select.value = plan;
  }
  function initWyborPlanu(form) {
    try {
      var zAdresu = new URLSearchParams(window.location.search).get("plan");
      if (zAdresu) ustawPlan(form, zAdresu);
    } catch (e) {}
    document.querySelectorAll("[data-plan]").forEach(function (el) {
      el.addEventListener("click", function () { ustawPlan(form, el.getAttribute("data-plan")); });
    });
  }

  /* Pakiet 1+1: drugie urządzenie pokazuje się dopiero po zaznaczeniu, a plany pokazują cenę za dwoje. */
  function initPara(form) {
    var pole = form.elements["pair"];
    var drugie = document.getElementById("drugie-pole");
    if (!pole || !drugie) return;
    var zmienne = Array.prototype.slice.call(form.querySelectorAll("[data-para]"));
    zmienne.forEach(function (el) { el.setAttribute("data-jeden", el.textContent); });
    function odswiez() {
      drugie.hidden = !pole.checked;
      zmienne.forEach(function (el) { el.textContent = el.getAttribute(pole.checked ? "data-para" : "data-jeden"); });
    }
    function zaznacz() { pole.checked = true; odswiez(); }
    pole.addEventListener("change", odswiez);
    try { if (new URLSearchParams(window.location.search).get("para")) pole.checked = true; } catch (e) {}
    document.querySelectorAll("a[data-para]").forEach(function (el) { el.addEventListener("click", zaznacz); });
    odswiez(); // także po powrocie na stronę, gdy przeglądarka przywraca zaznaczenie
    window.addEventListener("pageshow", odswiez);
  }

  document.addEventListener("DOMContentLoaded", function () {
    var form = document.getElementById("formularz-kontakt");
    if (!form) return;
    obsluz(form);
    initWyborPlanu(form);
    initPara(form);
  });
})();
