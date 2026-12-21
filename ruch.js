/* =========================================================================
   ruch.js — ruch na stronie (Wydanie 2, 19.12.2026). Dołączony w <head> każdej podstrony.

   1) Nasz własny licznik: zdarzenia z kontraktu (serwer/docs/kontrakt-ruchu.md) idą paczkami
      na nasz serwer, który trzyma sumy na dzień i (bez GPC i bez sprzeciwu) przebieg wizyty.
      Bez cookies, bez zapisu w przeglądarce, bez adresu IP i bez identyfikatora osoby, więc nie
      potrzebuje zgody. Id wizyty żyje tylko w pamięci tej strony.
   2) Test A/B strony głównej: wariant losowany raz, tylko w pamięci, według podziału z serwera.
   3) Narzędzia zewnętrzne (GA4, Google Ads, piksel Mety, Clarity) i pasek zgód: tylko gdy serwer
      poda ich identyfikatory i tylko po zgodzie. Bez identyfikatorów nic się nie pokazuje.

   Wzór 1:1: Intrygarnia (~/akta-sprawy): packages/protocol/src/site-events.ts, traffic-source.ts,
   apps/web/src/lib/siteEvents.ts, countSwitch.ts, journeySwitch.ts, trafficSource.ts,
   apps/web/src/lib/analytics/*, apps/web/src/features/consent/*, features/home-test/entry.ts.
   Różnice wynikają z tego, że nasza strona ma kilka osobnych plików HTML (README.md,
   „Ruch i testy A/B”).

   W zapisie w przeglądarce są tylko: klucze „nie licz” i „nie ścieżki” (localStorage, ustawiane
   świadomie przez osobę) i wybór zgody (ciasteczko pomocnik-zgoda, 12 miesięcy).
   ========================================================================= */
(function (global) {
  "use strict";

  /* ---------- Kontrakt ---------- */

  /** Tylko na prawdziwej domenie licznik coś wysyła; lokalnie (podgląd, testy) milczy. */
  var DOMENY = ["pomocnikrodziny.pl", "www.pomocnikrodziny.pl"];
  var SERWER = "https://api.pomocnikrodziny.pl:8443";
  var SITE_EVENTS_PATH = "/v1/public/site-events";
  var SITE_CONFIG_PATH = "/v1/public/site-config";

  var SITE_EVENTS_MAX = 50;
  var SITE_EVENTS_FLUSH_MS = 5000;
  var SITE_VISIT_OFFSET_MAX_MS = 86400000;
  var SITE_EVENT_PATH_MAX = 120;
  var SITE_EVENT_PLACE_PATTERN = /^[a-z0-9][a-z0-9-]{0,47}$/;
  var TRAFFIC_SOURCE_FIELD_MAX = 100;
  var CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/g;

  var SITE_EVENT_NAMES = [
    "visit", "page_view", "click", "section_view", "faq_open", "plan_choose", "form_view",
    "form_start", "form_submit", "form_error", "lead_sent", "phone_click", "mail_click", "theme_toggle",
  ];
  var HOME_SECTIONS = [
    "hero", "jak", "filary", "pomoc", "dopasowanie", "prywatnosc-skrot", "cennik", "faq", "kontakt", "footer",
  ];
  /** Strony, które liczymy (ścieżka w adresie -> ścieżka w liczniku). GitHub Pages podaje obie formy. */
  var STRONY = {
    "/": "/", "/index.html": "/",
    "/jak-to-dziala": "/jak-to-dziala", "/jak-to-dziala.html": "/jak-to-dziala",
    "/cennik": "/cennik", "/cennik.html": "/cennik",
    "/faq": "/faq", "/faq.html": "/faq",
    "/prywatnosc": "/prywatnosc", "/prywatnosc.html": "/prywatnosc",
    "/dziekujemy": "/dziekujemy", "/dziekujemy.html": "/dziekujemy",
  };

  var HOME_VARIANTS_BUILT = ["A", "B"];
  var HOME_TEST_MARKS = ["visit", "start", "claim", "stay"];
  var HOME_TEST_STAY_MS = 10000;
  /** Jak długo wizyta, która może trafić do testu, czeka na podział (Intrygarnia: HomeEntry.tsx). */
  var HOME_TEST_CONFIG_WAIT_MS = 1200;
  /** Parametry, przy których pierwsza strona to coś innego niż zwykła strona główna. */
  var OWN_SEARCH = ["plan"];

  var SITE_EVENTS_OFF_KEY = "pomocnik-nie-licz";
  var SITE_JOURNEY_OFF_KEY = "pomocnik-nie-sciezki";
  var COUNT_OFF_PARAM = "nie-licz";
  var COUNT_ON_PARAM = "licz";

  var ZGODA_COOKIE = "pomocnik-zgoda";
  /** Wersja treści paska = dzień polityki prywatności, która go opisuje (wersja 2). */
  var ZGODA_WERSJA = "2026-12-19";
  var ZGODA_MAX_AGE_S = 365 * 24 * 60 * 60;

  /** Znaczniki linku, które formularz dołącza do zgłoszenia (serwer/src/lead.ts, UTM_FIELDS). */
  var UTM_PARAMS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
  var LEAD_UTM_VALUE = /^[a-z0-9._-]{1,64}$/;

  var CONFIG_TIMEOUT_MS = 10000;
  var UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  /* ---------- Czyste funkcje (testowane w testy/ruch.test.js) ---------- */

  function zawiera(lista, x) { return lista.indexOf(x) !== -1; }

  /** Ścieżka, jak ją trzyma licznik, albo undefined dla strony, której nie liczymy. */
  function siteEventPath(pathname) {
    var path = String(pathname || "").split(/[?#]/)[0].replace(/(.)\/+$/, "$1");
    if (path.length > SITE_EVENT_PATH_MAX) return undefined;
    return Object.prototype.hasOwnProperty.call(STRONY, path) ? STRONY[path] : undefined;
  }

  /** Klasa urządzenia z samej szerokości okna (nigdy z user agenta). */
  function deviceClass(width) {
    return width < 768 ? "phone" : width < 1100 ? "tablet" : "desktop";
  }

  /** Podział testu z serwera, sprawdzony jak HomeTestSettingSchema; zły albo brak -> undefined. */
  function parseHomeTestSetting(raw) {
    if (raw === null || typeof raw !== "object" || !Array.isArray(raw.arms)) return undefined;
    var arms = raw.arms;
    if (arms.length < 1 || arms.length > HOME_VARIANTS_BUILT.length) return undefined;
    var widziane = {};
    var suma = 0;
    var maA = false;
    for (var i = 0; i < arms.length; i++) {
      var arm = arms[i];
      if (arm === null || typeof arm !== "object") return undefined;
      var klucze = Object.keys(arm);
      if (klucze.length !== 2 || !zawiera(klucze, "variant") || !zawiera(klucze, "percent")) return undefined;
      if (!zawiera(HOME_VARIANTS_BUILT, arm.variant) || widziane[arm.variant]) return undefined;
      if (typeof arm.percent !== "number" || Math.floor(arm.percent) !== arm.percent || arm.percent < 1 || arm.percent > 100) return undefined;
      widziane[arm.variant] = true;
      suma += arm.percent;
      if (arm.variant === "A") maA = true;
    }
    if (!maA || suma !== 100) return undefined;
    return { arms: arms.map(function (a) { return { variant: a.variant, percent: a.percent }; }) };
  }

  /** Czy podział to test: coś więcej niż samo A. */
  function homeTestRunning(setting) {
    return setting !== undefined && setting.arms.some(function (arm) { return arm.variant !== "A"; });
  }

  /** Wariant wizyty dla losowania random z [0, 1): każde ramię według udziału, w kolejności. */
  function drawHomeVariant(setting, random) {
    var edge = 0;
    for (var i = 0; i < setting.arms.length; i++) {
      edge += setting.arms[i].percent / 100;
      if (random < edge) return setting.arms[i].variant;
    }
    var ostatni = setting.arms[setting.arms.length - 1];
    return ostatni ? ostatni.variant : "A";
  }

  /** Znacznik testu, który robi zdarzenie: start = form_start, claim = lead_sent. */
  function homeTestMarkOf(name) {
    if (name === "form_start") return "start";
    if (name === "lead_sent") return "claim";
    return undefined;
  }

  /** Identyfikatory narzędzi z site-config; każde złe pole to „wyłączone” (null). */
  function parseAnalytics(raw) {
    var pola = ["gaMeasurementId", "googleAdsId", "googleAdsPurchaseLabel", "metaPixelId", "clarityProjectId"];
    var ids = {};
    pola.forEach(function (pole) {
      var v = raw && typeof raw === "object" ? raw[pole] : null;
      ids[pole] = typeof v === "string" && v.length >= 1 && v.length <= 64 ? v : null;
    });
    return ids;
  }

  function hasConsentTools(ids) {
    return ids.gaMeasurementId !== null || ids.googleAdsId !== null || ids.metaPixelId !== null || ids.clarityProjectId !== null;
  }

  /** Wartość jak w kontrakcie: bez znaków sterujących, przycięta, do limitu; pusta -> undefined. */
  function clean(value, lower) {
    var text = String(value == null ? "" : value).replace(CONTROL_CHARACTERS, "").trim();
    if (lower) text = text.toLowerCase();
    return text === "" ? undefined : text.slice(0, TRAFFIC_SOURCE_FIELD_MAX);
  }

  function withoutWww(host) { return host.replace(/^www\./, ""); }
  function sameSite(a, b) { return a === b || a.slice(-(b.length + 1)) === "." + b || b.slice(-(a.length + 1)) === "." + a; }

  /** Host strony, z której przyszło wejście, albo undefined dla braku, złego albo naszego. */
  function referrerHost(referrer, ownHost) {
    try {
      var host = withoutWww(new URL(referrer).hostname.toLowerCase());
      return host === "" || sameSite(host, withoutWww(String(ownHost).toLowerCase())) ? undefined : host;
    } catch (e) {
      return undefined;
    }
  }

  /** Źródło wizyty z pierwszego adresu i referrera (Intrygarnia: parseTrafficSource) + utm_term dla formularza. */
  function parseTrafficSource(loc, referrer) {
    var q = new URLSearchParams(loc.search || "");
    var zrodlo = {
      utmSource: clean(q.get("utm_source"), true),
      utmMedium: clean(q.get("utm_medium"), true),
      utmCampaign: clean(q.get("utm_campaign"), true),
      utmContent: clean(q.get("utm_content"), true),
      utmTerm: clean(q.get("utm_term"), true),
      referrer: clean(referrerHost(referrer, loc.hostname)),
    };
    var wynik = {};
    var jest = false;
    Object.keys(zrodlo).forEach(function (k) {
      if (zrodlo[k] !== undefined) { wynik[k] = zrodlo[k]; jest = true; }
    });
    return jest ? wynik : undefined;
  }

  /** Dwa pola, które licznik trzyma dla wizyty: utm_source i host strony polecającej. */
  function visitSourceOf(source) {
    if (!source || (source.utmSource === undefined && source.referrer === undefined)) return undefined;
    var v = {};
    if (source.utmSource !== undefined) v.utmSource = source.utmSource;
    if (source.referrer !== undefined) v.referrer = source.referrer;
    return v;
  }

  /** Znaczniki do zgłoszenia: tylko wartości, które serwer liczy (^[a-z0-9._-]{1,64}$). */
  function utmForLead(source) {
    var pola = { utm_source: "utmSource", utm_medium: "utmMedium", utm_campaign: "utmCampaign", utm_content: "utmContent", utm_term: "utmTerm" };
    var wynik = {};
    UTM_PARAMS.forEach(function (param) {
      var v = source ? source[pola[param]] : undefined;
      if (v !== undefined && LEAD_UTM_VALUE.test(v)) wynik[param] = v;
    });
    return wynik;
  }

  /** Czy pierwszy adres to zwykła strona główna (bez ?plan=…). */
  function entryLeadsHome(pathname, search) {
    var q = new URLSearchParams(search || "");
    return siteEventPath(pathname) === "/" && OWN_SEARCH.every(function (n) { return !q.has(n); });
  }

  /** ?wariant=B na stronie głównej: właściciel ogląda wariant; pokazany, nigdy liczony w teście. */
  function previewVariant(pathname, search) {
    if (siteEventPath(pathname) !== "/") return undefined;
    var litera = (new URLSearchParams(search || "").get("wariant") || "").toUpperCase();
    return zawiera(HOME_VARIANTS_BUILT, litera) ? litera : undefined;
  }

  /** „Widziane”: połowa bloku albo, dla bloku wyższego niż ekran, połowa ekranu (useWhenSeen.ts). */
  function isSeen(entry, viewportHeight) {
    if (!entry.isIntersecting) return false;
    return entry.intersectionRatio >= 0.5 || (viewportHeight > 0 && entry.intersectionRect.height >= viewportHeight * 0.5);
  }

  /** Wybór z ciasteczka zgody albo null (brak, zły albo z innej wersji treści paska). */
  function parseConsent(raw) {
    if (raw === null || raw === undefined) return null;
    try {
      var c = JSON.parse(decodeURIComponent(raw));
      if (!c || c.v !== ZGODA_WERSJA || typeof c.id !== "string" || !UUID_V4.test(c.id)) return null;
      if (typeof c.analytics !== "boolean" || typeof c.marketing !== "boolean") return null;
      if (typeof c.at !== "number" || Math.floor(c.at) !== c.at || c.at < 0) return null;
      return c;
    } catch (e) {
      return null;
    }
  }

  /** Miejsce zdarzenia „click” dla odtwarzacza filmu: film-<id>-start | -polowa | -koniec; undefined, gdy serwer by go nie przyjął. */
  var FILM_ETAPY = ["start", "polowa", "koniec"];
  function filmMiejsce(id, etap) {
    if (FILM_ETAPY.indexOf(etap) === -1 || typeof id !== "string") return undefined;
    var miejsce = "film-" + id + "-" + etap;
    return SITE_EVENT_PLACE_PATTERN.test(miejsce) ? miejsce : undefined;
  }

  /**
   * Pomiar jednego filmu: każda metoda zwraca listę etapów („start”, „polowa”, „koniec”) do policzenia teraz; każdy etap
   * najwyżej raz. Połowa liczy się z czasu oglądania (przewinięcie się nie wlicza), koniec tylko po obejrzeniu połowy.
   * czekaNaKlik = film, który gra sam bez dźwięku (hero na stronie głównej): odtwarzanie bez dźwięku się nie liczy;
   * start, a po nim połowa i koniec, liczą się dopiero od kliknięcia „Włącz dźwięk” / „Odtwórz film” (wlaczony()).
   */
  function licznikFilmu(czekaNaKlik) {
    var zrobione = {}, obejrzane = 0, ostatni = null, liczy = !czekaNaKlik;
    function raz(etap) {
      if (zrobione[etap]) return [];
      zrobione[etap] = true;
      return [etap];
    }
    function polowa(dlugosc) { return dlugosc > 0 && obejrzane >= dlugosc / 2; }
    return {
      wlaczony: function () {
        if (!liczy) { liczy = true; obejrzane = 0; ostatni = null; }
        return raz("start");
      },
      play: function () { return liczy ? raz("start") : []; },
      przerwa: function () { ostatni = null; },
      postep: function (czas, dlugosc, gra) {
        if (!gra || !liczy) { ostatni = null; return []; }
        if (ostatni !== null && czas > ostatni && czas - ostatni < 1.5) obejrzane += czas - ostatni;
        ostatni = czas;
        return polowa(dlugosc) ? raz("polowa") : [];
      },
      koniec: function (dlugosc) {
        ostatni = null;
        return liczy && polowa(dlugosc) ? raz("koniec") : [];
      },
    };
  }

  var czyste = {
    siteEventPath: siteEventPath, deviceClass: deviceClass, parseHomeTestSetting: parseHomeTestSetting,
    homeTestRunning: homeTestRunning, drawHomeVariant: drawHomeVariant, homeTestMarkOf: homeTestMarkOf,
    parseAnalytics: parseAnalytics, hasConsentTools: hasConsentTools, parseTrafficSource: parseTrafficSource,
    visitSourceOf: visitSourceOf, utmForLead: utmForLead, entryLeadsHome: entryLeadsHome,
    previewVariant: previewVariant, isSeen: isSeen, parseConsent: parseConsent, filmMiejsce: filmMiejsce,
    licznikFilmu: licznikFilmu,
    stale: { SITE_EVENT_NAMES: SITE_EVENT_NAMES, HOME_SECTIONS: HOME_SECTIONS, ZGODA_WERSJA: ZGODA_WERSJA },
  };
  if (typeof module !== "undefined" && module.exports) module.exports = czyste;
  if (typeof window === "undefined" || typeof document === "undefined") return;

  /* =====================================================================
     Przeglądarka
     ===================================================================== */

  var API = zawiera(DOMENY, location.hostname) ? SERWER : (typeof global.RUCH_API_TEST === "string" ? global.RUCH_API_TEST : null);
  var html = document.documentElement;

  function gotowe(fn) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fn);
    else fn();
  }

  /* ---------- „Nie licz mnie” i „nie zapisuj ścieżki” (countSwitch.ts, journeySwitch.ts) ---------- */

  function isSiteCountOff() {
    try { return global.localStorage.getItem(SITE_EVENTS_OFF_KEY) === "1"; } catch (e) { return false; }
  }
  function isJourneyOff() {
    try { return global.localStorage.getItem(SITE_JOURNEY_OFF_KEY) === "1"; } catch (e) { return false; }
  }
  function setJourneyOff(off) {
    try {
      if (off) global.localStorage.setItem(SITE_JOURNEY_OFF_KEY, "1");
      else global.localStorage.removeItem(SITE_JOURNEY_OFF_KEY);
      return true;
    } catch (e) {
      return false;
    }
  }

  var countSwitch; // "off" | "on" | "unavailable" | undefined

  /** ?nie-licz wyłącza licznik na tym urządzeniu, ?licz włącza (oba: liczymy). Parametr znika z adresu. */
  function applyCountSwitch() {
    var q = new URLSearchParams(location.search);
    var wantsOn = q.has(COUNT_ON_PARAM);
    var wantsOff = q.has(COUNT_OFF_PARAM);
    if (!wantsOn && !wantsOff) return;
    var off = !wantsOn;
    try {
      if (off) global.localStorage.setItem(SITE_EVENTS_OFF_KEY, "1");
      else global.localStorage.removeItem(SITE_EVENTS_OFF_KEY);
      countSwitch = off ? "off" : "on";
    } catch (e) {
      countSwitch = "unavailable";
    }
    q.delete(COUNT_ON_PARAM);
    q.delete(COUNT_OFF_PARAM);
    var rest = q.toString();
    try {
      history.replaceState(history.state, "", location.pathname + (rest === "" ? "" : "?" + rest) + location.hash);
    } catch (e) {}
  }

  /* ---------- Licznik (siteEvents.ts) ---------- */

  var queue = [];
  var timer;
  var visitCounted = false;
  var countedOnce = {};
  var reachedSections = {};
  var pendingSections = [];
  var visitId;
  var homeVariant;
  var homeMarked = {};
  var pendingMarks = [];
  var pageViews = 0;
  var zrodlo; // źródło wizyty z pierwszego adresu, tylko w pamięci
  var wejscie; // { home, external, preview }

  var keepaliveDziala = typeof Request !== "undefined" && "keepalive" in Request.prototype;

  function newVisitId() {
    if (global.crypto && typeof global.crypto.randomUUID === "function") return global.crypto.randomUUID();
    var b = global.crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    var hex = Array.prototype.map.call(b, function (x) { return ("0" + x.toString(16)).slice(-2); }).join("");
    return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
  }

  function journeyOn() {
    return navigator.webdriver !== true && !isJourneyOff();
  }

  function sinceStart() {
    return Math.min(Math.max(Math.round(performance.now()), 0), SITE_VISIT_OFFSET_MAX_MS);
  }

  function post(events, unloading, sections, marks) {
    if (API === null) return;
    var visit = visitId !== undefined && journeyOn()
      ? { id: visitId, startedOffsetMs: sinceStart(), device: deviceClass(global.innerWidth) }
      : undefined;
    var body = {
      events: visit === undefined
        ? events.map(function (e) { var k = {}; Object.keys(e).forEach(function (p) { if (p !== "t") k[p] = e[p]; }); return k; })
        : events,
    };
    if (visit !== undefined) body.visit = visit;
    body.device = deviceClass(global.innerWidth);
    if (sections.length > 0) body.sections = sections;
    if (homeVariant !== undefined && marks.length > 0) body.home = { variant: homeVariant, marks: marks };
    var text = JSON.stringify(body);
    var url = API + SITE_EVENTS_PATH;
    // Serwer jest na innym adresie niż strona. Przy wyjściu: fetch z keepalive (przeżywa zamknięcie
    // strony i robi zwykłe zapytanie wstępne CORS); sendBeacon tylko w przeglądarce bez keepalive.
    try {
      if (unloading && !keepaliveDziala && typeof navigator.sendBeacon === "function") {
        if (navigator.sendBeacon(url, new Blob([text], { type: "application/json" }))) return;
      }
    } catch (e) {}
    try {
      fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: text,
        credentials: "omit",
        keepalive: true,
      }).catch(function () {});
    } catch (e) {
      // Zgubione zliczenie nikomu nie szkodzi; strona działa dalej.
    }
  }

  function flushSiteEvents(unloading) {
    clearTimeout(timer);
    timer = undefined;
    if (isSiteCountOff()) {
      queue = [];
      pendingSections = [];
      pendingMarks = [];
      return;
    }
    while (queue.length > 0 || pendingSections.length > 0 || pendingMarks.length > 0) {
      var sections = pendingSections;
      var marks = pendingMarks;
      pendingSections = [];
      pendingMarks = [];
      post(queue.slice(0, SITE_EVENTS_MAX), unloading === true, sections, marks);
      queue = queue.slice(SITE_EVENTS_MAX);
    }
  }

  function zaplanuj() {
    if (timer === undefined) timer = setTimeout(function () { flushSiteEvents(false); }, SITE_EVENTS_FLUSH_MS);
  }

  function markHome(mark) {
    if (homeVariant === undefined || homeMarked[mark]) return;
    homeMarked[mark] = true;
    if (isSiteCountOff()) return;
    pendingMarks.push(mark);
    zaplanuj();
  }

  /** Wizyta trafia do testu jako variant; pierwsze wywołanie wygrywa. */
  function joinHomeTest(variant) {
    if (homeVariant !== undefined) return;
    homeVariant = variant;
    markHome("visit");
    if (pageViews > 1) markHome("stay");
    else setTimeout(function () { markHome("stay"); }, HOME_TEST_STAY_MS);
  }

  /** Kod kampanii i reklamy z linku naszej reklamy (utm_campaign / utm_content), jak AD_CODE_PATTERN serwera. */
  var AD_CODE_PATTERN = /^[a-z0-9][a-z0-9-]{2,39}$/;
  var AD_FUNNEL_EVENT_NAMES = ["visit", "form_view", "form_start", "lead_sent"];
  function adOf(source) {
    if (!source) return undefined;
    var ad = {};
    if (source.utmCampaign !== undefined && AD_CODE_PATTERN.test(source.utmCampaign)) ad.campaign = source.utmCampaign;
    if (source.utmContent !== undefined && AD_CODE_PATTERN.test(source.utmContent)) ad.content = source.utmContent;
    return ad.campaign !== undefined || ad.content !== undefined ? ad : undefined;
  }

  function enqueue(event) {
    if (isSiteCountOff()) return;
    if (zawiera(AD_FUNNEL_EVENT_NAMES, event.name)) {
      var ad = adOf(zrodlo);
      if (ad !== undefined) event.ad = ad;
    }
    event.t = sinceStart();
    queue.push(event);
    var mark = homeTestMarkOf(event.name);
    if (mark !== undefined) markHome(mark);
    if (queue.length >= SITE_EVENTS_MAX) flushSiteEvents(false);
    else zaplanuj();
  }

  /** Jedno zdarzenie na bieżącej stronie; cicho na stronie, której nie liczymy, i przy złym miejscu. */
  function countSiteEvent(name, place) {
    if (siteEventPath(location.pathname) === undefined) return;
    if (!zawiera(SITE_EVENT_NAMES, name) || name === "visit" || name === "page_view") return;
    if (place !== undefined && !SITE_EVENT_PLACE_PATTERN.test(place)) return;
    enqueue(place === undefined ? { name: name } : { name: name, place: place });
  }

  /** Zdarzenie raz na wizytę (np. „zobaczył formularz”). */
  function countSiteEventOnce(name, place) {
    var key = name + "|" + (place || "");
    if (countedOnce[key]) return true;
    if (siteEventPath(location.pathname) === undefined) return false;
    countedOnce[key] = true;
    countSiteEvent(name, place);
    return true;
  }

  /** Sekcja strony głównej zobaczona, raz na wizytę; idzie do sum bez wizyty i czasu. */
  function countHomeSection(section) {
    if (reachedSections[section]) return true;
    if (siteEventPath(location.pathname) !== "/" || !zawiera(HOME_SECTIONS, section)) return false;
    reachedSections[section] = true;
    if (isSiteCountOff()) return true;
    pendingSections.push(section);
    zaplanuj();
    return true;
  }

  function countPageView(pathname) {
    var path = siteEventPath(pathname);
    pageViews += 1;
    if (pageViews > 1) markHome("stay");
    if (path !== undefined) enqueue({ name: "page_view", path: path });
  }

  /* ---------- Test strony głównej (home-test/entry.ts) ---------- */

  var test = { decided: false, variant: undefined };

  function homeTestEligible() {
    return wejscie !== undefined && wejscie.home && wejscie.external && wejscie.preview === undefined;
  }

  function decideHomeVariant(setting) {
    if (test.decided) return test.variant;
    var preview = wejscie && wejscie.preview;
    if (preview !== undefined) {
      test = { decided: true, variant: preview };
    } else if (!homeTestRunning(setting) || !homeTestEligible()) {
      test = { decided: true, variant: undefined };
    } else {
      var variant = drawHomeVariant(setting, Math.random());
      joinHomeTest(variant);
      test = { decided: true, variant: variant };
    }
    gotowe(pokazWariant);
    return test.variant;
  }

  /** Podmienia teksty oznaczone data-wariant na te z <template id="wariant-b"> i odsłania hero. */
  function pokazWariant() {
    try {
      if (test.variant === "B") {
        var szablon = document.getElementById("wariant-b");
        if (szablon && szablon.content) {
          document.querySelectorAll("main [data-wariant]").forEach(function (el) {
            var zrodloEl = szablon.content.querySelector('[data-wariant="' + el.getAttribute("data-wariant") + '"]');
            if (zrodloEl) el.innerHTML = zrodloEl.innerHTML;
          });
        }
      }
    } finally {
      html.classList.remove("ruch-czeka");
    }
  }

  /* ---------- Zgoda (analytics/consent.ts) ---------- */

  function readRawCookie() {
    try {
      var prefix = ZGODA_COOKIE + "=";
      var found = document.cookie.split("; ").filter(function (p) { return p.indexOf(prefix) === 0; })[0];
      return found === undefined ? null : found.slice(prefix.length);
    } catch (e) {
      return null;
    }
  }
  function readConsent() { return parseConsent(readRawCookie()); }

  function saveConsent(choice) {
    var cookie = { v: ZGODA_WERSJA, id: newVisitId(), analytics: choice.analytics, marketing: choice.marketing, at: Date.now() };
    var secure = location.protocol === "https:" ? "; Secure" : "";
    try {
      document.cookie = ZGODA_COOKIE + "=" + encodeURIComponent(JSON.stringify(cookie)) + "; Max-Age=" + ZGODA_MAX_AGE_S + "; Path=/; SameSite=Lax" + secure;
    } catch (e) {
      // Ciasteczka zablokowane: pasek zapyta przy następnej wizycie.
    }
    zgodaZmieniona();
  }

  /* ---------- Narzędzia zewnętrzne (analytics/tools.ts) ---------- */

  var TOOLS = ["ga", "ads", "meta", "clarity"];
  var CATEGORY = { ga: "analytics", clarity: "analytics", ads: "marketing", meta: "marketing" };
  var GTAG_SRC = "https://www.googletagmanager.com/gtag/js";
  var META_SRC = "https://connect.facebook.net/en_US/fbevents.js";
  var CLARITY_SRC = "https://www.clarity.ms/tag/";
  var TOOL_COOKIE = /^(_ga|_gid|_gcl|_gac|_gat|_fbp|_fbc|_clck|_clsk|CLID|ANONCHK|MR|MUID|SM)/;

  var tools = {};
  var adsLabel = null;
  var gtagReady = false;
  var lastGtagConsent = "";
  var synced = false;
  var pending = [];
  var PENDING_LIMIT = 20;
  var PENDING_MAX_AGE_MS = 15000;

  function call(name) {
    var fn = global[name];
    if (typeof fn === "function") fn.apply(null, Array.prototype.slice.call(arguments, 1));
  }

  function loadScript(src) {
    if (document.querySelector('script[src="' + src + '"]') !== null) return;
    var s = document.createElement("script");
    s.async = true;
    s.src = src;
    document.head.appendChild(s);
  }

  function gtagConsentState(analytics, advertising) {
    function v(on) { return on ? "granted" : "denied"; }
    return { analytics_storage: v(analytics), ad_storage: v(advertising), ad_user_data: v(advertising), ad_personalization: v(advertising) };
  }

  function ensureGtag(firstId) {
    if (gtagReady) return;
    gtagReady = true;
    var dataLayer = Array.isArray(global.dataLayer) ? global.dataLayer : [];
    global.dataLayer = dataLayer;
    // gtag.js czyta z dataLayer obiekty `arguments`, nie tablice.
    global.gtag = function () { dataLayer.push(arguments); };
    var denied = gtagConsentState(false, false);
    lastGtagConsent = JSON.stringify(denied);
    call("gtag", "consent", "default", denied);
    call("gtag", "js", new Date());
    loadScript(GTAG_SRC + "?id=" + encodeURIComponent(firstId));
  }

  function syncGtag() {
    if (!gtagReady) return;
    var next = gtagConsentState(tools.ga !== undefined && tools.ga.active === true, tools.ads !== undefined && tools.ads.active === true);
    var s = JSON.stringify(next);
    if (s !== lastGtagConsent) {
      lastGtagConsent = s;
      call("gtag", "consent", "update", next);
    }
    ["ga", "ads"].forEach(function (tool) {
      var st = tools[tool];
      if (st !== undefined && st.granted && !st.configured) {
        st.configured = true;
        call("gtag", "config", st.id, { send_page_view: false });
      }
    });
  }

  function loadMeta(id) {
    if (typeof global.fbq !== "function") {
      var q = [];
      var fbq = function () { q.push(Array.prototype.slice.call(arguments)); };
      fbq.queue = q;
      fbq.loaded = true;
      fbq.version = "2.0";
      fbq.disablePushState = true;
      fbq.allowDuplicatePageViews = true;
      fbq.push = function (args) { q.push(args); };
      global.fbq = fbq;
      global._fbq = fbq;
    }
    // Bez automatycznych zdarzeń (kliknięcia, pola formularza): tylko te, które wysyła track.
    call("fbq", "set", "autoConfig", false, id);
    call("fbq", "init", id);
    loadScript(META_SRC);
  }

  function loadClarity(id) {
    if (typeof global.clarity !== "function") {
      var q = [];
      var c = function () { q.push(Array.prototype.slice.call(arguments)); };
      c.q = q;
      global.clarity = c;
    }
    // Clarity nagrywa stronę; cały tekst jest zasłonięty, więc wpisane dane nie są czytelne w nagraniu.
    document.body.setAttribute("data-clarity-mask", "True");
    loadScript(CLARITY_SRC + encodeURIComponent(id));
  }

  function applyActive(tool, st, wanted) {
    var first = st.active === null;
    st.active = wanted;
    if (tool === "ga" || tool === "ads") {
      global["ga-disable-" + st.id] = !wanted;
    } else if (tool === "meta") {
      call("fbq", "consent", wanted ? "grant" : "revoke");
    } else if (tool === "clarity") {
      if (!wanted) { call("clarity", "stop"); st.stopped = true; }
      else if (!first && st.stopped) { call("clarity", "start"); st.stopped = false; }
    }
  }

  function clearToolCookies() {
    var host = location.hostname;
    var parent = host.split(".").slice(-2).join(".");
    var domains = [null, host, "." + host, "." + parent];
    document.cookie.split("; ").forEach(function (part) {
      var name = part.split("=")[0] || "";
      if (!TOOL_COOKIE.test(name)) return;
      domains.forEach(function (d) {
        document.cookie = name + "=; Max-Age=0; Path=/" + (d === null ? "" : "; Domain=" + d);
      });
    });
  }

  function withdraw(tool, st) {
    applyActive(tool, st, false);
    st.granted = false;
    st.lastPage = null;
    if (tool === "clarity") call("clarity", "consent", false);
    clearToolCookies();
  }

  function idOf(ids, tool) {
    return tool === "ga" ? ids.gaMeasurementId : tool === "ads" ? ids.googleAdsId : tool === "meta" ? ids.metaPixelId : ids.clarityProjectId;
  }

  /** Dopasowuje narzędzia do wyboru i strony; wysyła odsłonę. Bezpieczne przy każdej zmianie. */
  function syncTools(ids, consent, pathname) {
    var path = siteEventPath(pathname);
    var allowedPage = path !== undefined;
    adsLabel = ids.googleAdsPurchaseLabel;
    TOOLS.forEach(function (tool) {
      var id = idOf(ids, tool);
      var granted = id !== null && consent !== null && consent[CATEGORY[tool]] === true;
      var st = tools[tool];
      if (!granted) {
        if (st !== undefined && st.granted === true) withdraw(tool, st);
        return;
      }
      if (st === undefined || st.id !== id) {
        if (!allowedPage) return;
        st = { id: id, granted: true, active: null, configured: false, stopped: false, lastPage: null };
        tools[tool] = st;
        if (tool === "ga" || tool === "ads") ensureGtag(id);
        else if (tool === "meta") loadMeta(id);
        else loadClarity(id);
      } else if (!st.granted) {
        st.granted = true;
      }
      if (st.active !== allowedPage) applyActive(tool, st, allowedPage);
    });
    syncGtag();

    var waiting = pending;
    pending = [];
    var first = !synced;
    synced = true;
    if (allowedPage) {
      dispatch({ event: "page_view", path: path });
      if (first) {
        var now = Date.now();
        waiting.forEach(function (w) { if (now - w.at <= PENDING_MAX_AGE_MS) dispatch(w.action); });
      }
    }
  }

  function pageLocation(path) { return location.origin + path; }

  /** Jedno zdarzenie do każdego narzędzia, które działa. Dziś: odsłona i wysłane zgłoszenie. */
  function dispatch(action) {
    var taken = false;
    TOOLS.forEach(function (tool) {
      var st = tools[tool];
      if (st === undefined || st.active !== true) return;
      taken = true;
      if (action.event === "page_view") {
        if (tool === "clarity" || st.lastPage === action.path) return;
        st.lastPage = action.path;
        if (tool === "meta") call("fbq", "track", "PageView");
        else call("gtag", "event", "page_view", { send_to: st.id, page_location: pageLocation(action.path) });
        return;
      }
      if (action.event === "lead_sent") {
        if (tool === "ga") call("gtag", "event", "generate_lead", { send_to: st.id });
        else if (tool === "ads" && adsLabel !== null) call("gtag", "event", "conversion", { send_to: st.id + "/" + adsLabel });
        else if (tool === "meta") call("fbq", "track", "Lead");
        else if (tool === "clarity") call("clarity", "event", "lead_sent");
      }
    });
    return taken;
  }

  /** Zdarzenie lejka do narzędzi (po zgodzie). Przed pierwszą synchronizacją czeka w kolejce. */
  function track(event) {
    if (siteEventPath(location.pathname) === undefined) return false;
    if (!synced) {
      if (pending.length < PENDING_LIMIT) pending.push({ action: { event: event }, at: Date.now() });
      return true;
    }
    return dispatch({ event: event });
  }

  function narzedziaDzialaja() {
    return TOOLS.some(function (t) { return tools[t] !== undefined && tools[t].active === true; });
  }

  /* ---------- Konfiguracja z serwera ---------- */

  var konfig; // undefined = czekamy; null = brak odpowiedzi; { homeTest, analytics }

  function pobierzKonfig() {
    if (API === null) { konfigGotowy(null); return; }
    var kontroler = typeof AbortController !== "undefined" ? new AbortController() : null;
    var zegar = kontroler ? setTimeout(function () { kontroler.abort(); }, CONFIG_TIMEOUT_MS) : null;
    var opcje = { method: "GET", credentials: "omit" };
    if (kontroler) opcje.signal = kontroler.signal;
    try {
      fetch(API + SITE_CONFIG_PATH, opcje)
        .then(function (res) { if (!res.ok) throw new Error("site-config " + res.status); return res.json(); })
        .then(function (dane) {
          if (zegar) clearTimeout(zegar);
          konfigGotowy({
            homeTest: parseHomeTestSetting(dane && dane.homeTest),
            analytics: parseAnalytics(dane && dane.analytics),
          });
        })
        .catch(function () { if (zegar) clearTimeout(zegar); konfigGotowy(null); });
    } catch (e) {
      konfigGotowy(null);
    }
  }

  function konfigGotowy(k) {
    konfig = k;
    decideHomeVariant(k === null ? undefined : k.homeTest);
    gotowe(function () {
      if (k !== null) {
        var zgoda = readConsent();
        syncTools(k.analytics, zgoda === null ? null : { analytics: zgoda.analytics, marketing: zgoda.marketing }, location.pathname);
      }
      odswiezPasek();
    });
  }

  function zgodaZmieniona() {
    ustawieniaOtwarte = false;
    if (konfig) {
      var zgoda = readConsent();
      syncTools(konfig.analytics, zgoda === null ? null : { analytics: zgoda.analytics, marketing: zgoda.marketing }, location.pathname);
    }
    odswiezPasek();
  }

  /* ---------- Pasek zgód i „Ustawienia cookies” (ConsentBar.tsx) ---------- */

  var ustawieniaOtwarte = false;
  var pasek = null;

  var TEKSTY = {
    etykieta: "Ustawienia cookies",
    tekst: "Niezbędne pliki cookies działają zawsze. Za Twoją zgodą używamy też narzędzi, które liczą odwiedziny i pomagają nam poprawiać stronę (analityka) oraz mierzą skuteczność reklam (marketing). Wybór możesz zmienić w każdej chwili w stopce strony.",
    bezNarzedzi: "Ta strona nie używa dziś narzędzi, które wymagają zgody: nie ma tu cookies analitycznych ani reklamowych. Odwiedziny liczymy sami, bez cookies.",
    polityka: "Polityka prywatności",
    akceptuje: "Akceptuję wszystkie",
    niezbedne: "Tylko niezbędne",
    ustawienia: "Ustawienia",
    zapisz: "Zapisz wybór",
    zamknij: "Zamknij",
    niezbedneTytul: "Niezbędne",
    niezbedneOpis: "Zapamiętanie tego wyboru i trybu jasnego albo ciemnego. Bez nich strona nie działa tak, jak trzeba, dlatego nie wymagają zgody.",
    analitykaTytul: "Analityka",
    marketingTytul: "Marketing",
    sciezkaTytul: "Nie zapisuj mojej ścieżki po stronie",
    sciezkaOpis: "Poza sumami odwiedzin zapisujemy na naszym serwerze przebieg wizyty (które strony i miejsca, w jakiej kolejności), żeby poprawiać stronę. Po zaznaczeniu przebieg nie jest zapisywany, a odwiedziny liczą się tylko w sumach. To nie jest zgoda: wybór działa od razu i zostaje tylko na tym urządzeniu.",
  };

  function opisAnalityki(ids) {
    var n = [];
    if (ids.gaMeasurementId !== null) n.push("Google Analytics");
    if (ids.clarityProjectId !== null) n.push("Microsoft Clarity");
    var t = n.join(" i ") + ": jak odwiedzający korzystają ze strony.";
    if (ids.clarityProjectId !== null) t += " Cały tekst w nagraniach Clarity jest zasłonięty.";
    return t;
  }
  function opisMarketingu(ids) {
    var n = [];
    if (ids.googleAdsId !== null) n.push("Google Ads");
    if (ids.metaPixelId !== null) n.push("piksel Mety");
    var nazwy = n.join(" i ");
    var wiele = n.length > 1;
    return nazwy.charAt(0).toUpperCase() + nazwy.slice(1) + (wiele ? ": mierzą" : ": mierzy") + " skuteczność naszych reklam i " +
      (wiele ? "pomagają" : "pomaga") + " pokazywać je osobom, które mogą być nimi zainteresowane. Szczegóły w polityce prywatności.";
  }

  function el(tag, attrs, dzieci) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === "text") e.textContent = attrs[k];
      else e.setAttribute(k, attrs[k]);
    });
    (dzieci || []).forEach(function (d) { if (d) e.appendChild(d); });
    return e;
  }

  function pole(nazwa, tytul, opis, zaznaczone, wylaczone) {
    var input = el("input", { type: "checkbox", name: nazwa });
    input.checked = zaznaczone;
    if (wylaczone) input.disabled = true;
    var label = el("label", { class: "pasek-zgod__pole" }, [input, el("span", {}, [el("strong", { text: tytul }), el("br"), document.createTextNode(opis)])]);
    return { label: label, input: input };
  }

  function przycisk(tekst, fn) {
    var b = el("button", { type: "button", class: "btn btn-drugi", text: tekst });
    b.addEventListener("click", fn);
    return b;
  }

  function odswiezPasek() {
    if (pasek !== null) { pasek.remove(); pasek = null; }
    var ids = konfig ? konfig.analytics : null;
    var sa = ids !== null && hasConsentTools(ids);
    var zgoda = readConsent();
    var pyta = zgoda === null && sa;
    if (!pyta && !ustawieniaOtwarte) return;

    var pokazUstawienia = ustawieniaOtwarte;
    var wybor = { analytics: zgoda ? zgoda.analytics : false, marketing: zgoda ? zgoda.marketing : false };

    var link = el("a", { href: "prywatnosc.html#cookies", text: TEKSTY.polityka });
    var tekst = el("p", { class: "pasek-zgod__tekst" }, [document.createTextNode((sa ? TEKSTY.tekst : TEKSTY.bezNarzedzi) + " "), link]);
    var srodek = el("div", { class: "pasek-zgod__srodek" }, [tekst]);

    if (pokazUstawienia) {
      var pola = el("div", { class: "pasek-zgod__pola" });
      pola.appendChild(pole("necessary", TEKSTY.niezbedneTytul, TEKSTY.niezbedneOpis, true, true).label);
      if (sa && (ids.gaMeasurementId !== null || ids.clarityProjectId !== null)) {
        var a = pole("analytics", TEKSTY.analitykaTytul, opisAnalityki(ids), wybor.analytics, false);
        a.input.addEventListener("change", function () { wybor.analytics = a.input.checked; });
        pola.appendChild(a.label);
      }
      if (sa && (ids.googleAdsId !== null || ids.metaPixelId !== null)) {
        var m = pole("marketing", TEKSTY.marketingTytul, opisMarketingu(ids), wybor.marketing, false);
        m.input.addEventListener("change", function () { wybor.marketing = m.input.checked; });
        pola.appendChild(m.label);
      }
      // Sprzeciw wobec zapisu przebiegu wizyty: nie jest zgodą, działa od razu, zostaje na urządzeniu.
      var s = pole("journey-off", TEKSTY.sciezkaTytul, TEKSTY.sciezkaOpis, isJourneyOff(), false);
      s.input.addEventListener("change", function () {
        if (!setJourneyOff(s.input.checked)) s.input.checked = !s.input.checked;
      });
      pola.appendChild(s.label);
      srodek.appendChild(pola);
    }

    var akcje = el("div", { class: "pasek-zgod__akcje" });
    if (sa) {
      akcje.appendChild(przycisk(TEKSTY.akceptuje, function () { saveConsent({ analytics: true, marketing: true }); }));
      akcje.appendChild(przycisk(TEKSTY.niezbedne, function () { saveConsent({ analytics: false, marketing: false }); }));
      if (pokazUstawienia) {
        akcje.appendChild(przycisk(TEKSTY.zapisz, function () { saveConsent(wybor); }));
      } else {
        var u = przycisk(TEKSTY.ustawienia, function () { ustawieniaOtwarte = true; odswiezPasek(); });
        u.setAttribute("aria-expanded", "false");
        akcje.appendChild(u);
      }
    }
    if (ustawieniaOtwarte) {
      akcje.appendChild(przycisk(TEKSTY.zamknij, function () { ustawieniaOtwarte = false; odswiezPasek(); }));
    }
    srodek.appendChild(akcje);

    pasek = el("section", { class: "pasek-zgod", "aria-label": TEKSTY.etykieta }, [srodek]);
    document.body.appendChild(pasek);
    if (ustawieniaOtwarte) {
      var pierwszy = pasek.querySelector("input:not([disabled]), button");
      if (pierwszy) pierwszy.focus();
    }
  }

  /** „Ustawienia cookies” w stopce każdej podstrony (jak w Intrygarni: zawsze). */
  function dodajLinkWStopce() {
    var stopka = document.querySelector("footer.stopka");
    if (!stopka) return;
    var b = el("button", { type: "button", class: "stopka-cookies", text: TEKSTY.etykieta });
    b.addEventListener("click", function () { ustawieniaOtwarte = true; odswiezPasek(); });
    var informacje = Array.prototype.filter.call(stopka.querySelectorAll("h4"), function (h) { return h.textContent.trim() === "Informacje"; })[0];
    if (informacje) {
      informacje.parentNode.appendChild(b);
      return;
    }
    var drobne = stopka.querySelector(".drobne");
    if (drobne) {
      drobne.appendChild(document.createTextNode(" · "));
      drobne.appendChild(b);
    }
  }

  /** Krótkie potwierdzenie po /?nie-licz albo /?licz (CountSwitchNotice.tsx). */
  function pokazPotwierdzenieLicznika() {
    if (countSwitch === undefined) return;
    var teksty = {
      off: "Ta przeglądarka nie jest już liczona w statystykach strony. Żeby to cofnąć, otwórz w niej adres pomocnikrodziny.pl/?licz.",
      on: "Ta przeglądarka znów jest liczona w statystykach strony.",
      unavailable: "Ta przeglądarka nie pozwala zapamiętać ustawienia (tryb prywatny?), więc statystyki dalej Cię liczą.",
    };
    var box = el("div", { class: "ruch-komunikat", role: "status", "aria-live": "polite" });
    var zamknij = przycisk(TEKSTY.zamknij, function () { box.remove(); });
    box.appendChild(el("p", { text: teksty[countSwitch] }));
    box.appendChild(zamknij);
    document.body.appendChild(box);
  }

  /* ---------- Zdarzenia ze strony ---------- */

  function numerPytania(details) {
    // Bez rozwijanych tekstów filmów (.film, .hero-film): to nie są pytania i nie mogą przesuwać numerów pytań.
    var wszystkie = Array.prototype.slice.call(document.querySelectorAll("main details")).filter(function (d) { return !d.closest(".film, .hero-film"); });
    var i = wszystkie.indexOf(details);
    return i === -1 ? undefined : String(i + 1);
  }

  function planZLinku(a) {
    var p = a.closest("[data-plan]");
    if (p) return p.getAttribute("data-plan");
    var link = a.closest("a[href]");
    if (!link) return undefined;
    try {
      var u = new URL(link.href, location.href);
      return u.origin === location.origin ? u.searchParams.get("plan") || undefined : undefined;
    } catch (e) {
      return undefined;
    }
  }

  function sekcjaKlikniecia(target) {
    if (target.closest("footer")) return "footer";
    var s = target.closest("[data-ruch-sekcja]");
    return s ? s.getAttribute("data-ruch-sekcja") : undefined;
  }

  /**
   * Przejście na inną naszą podstronę: wizyta nie odbiła się (znacznik „stay”), a znaczniki
   * utm_* z wejścia jadą dalej w adresie, bo bez zapisu w przeglądarce nowa strona nic nie pamięta.
   */
  function przejscieNaPodstrone(link) {
    var u;
    try { u = new URL(link.href, location.href); } catch (e) { return; }
    if (u.origin !== location.origin || siteEventPath(u.pathname) === undefined) return;
    if (siteEventPath(u.pathname) === siteEventPath(location.pathname) && u.search === location.search) return; // ta sama strona (#kotwica)
    markHome("stay");
    var zmiana = false;
    var wejscieQ = new URLSearchParams(location.search);
    UTM_PARAMS.forEach(function (p) {
      var v = wejscieQ.get(p);
      if (v !== null && !u.searchParams.has(p)) { u.searchParams.set(p, v); zmiana = true; }
    });
    if (zmiana) link.href = u.toString();
  }

  function onClick(event) {
    var target = event.target;
    if (!(target instanceof Element)) return;

    var nazwane = target.closest("[data-ruch]");
    if (nazwane) countSiteEvent("click", nazwane.getAttribute("data-ruch"));

    var link = target.closest("a[href]");
    if (link) {
      var href = link.getAttribute("href") || "";
      if (href.indexOf("tel:") === 0) countSiteEvent("phone_click", sekcjaKlikniecia(target));
      else if (href.indexOf("mailto:") === 0) countSiteEvent("mail_click", sekcjaKlikniecia(target));
      else przejscieNaPodstrone(link);
    }

    if (target.closest(".motyw-przycisk")) countSiteEvent("theme_toggle");

    var plan = planZLinku(target);
    if (plan !== undefined && target.closest("a, button")) countSiteEvent("plan_choose", plan);

    var summary = target.closest("summary");
    if (summary && !summary.closest(".film, .hero-film") && summary.parentElement && summary.parentElement.tagName === "DETAILS" && !summary.parentElement.open) {
      countSiteEvent("faq_open", numerPytania(summary.parentElement));
    }
  }

  function obserwuj(elementy, gdyWidac) {
    if (typeof IntersectionObserver === "undefined" || elementy.length === 0) return;
    var progi = [];
    for (var i = 0; i <= 20; i++) progi.push(i / 20);
    var o = new IntersectionObserver(function (wpisy) {
      wpisy.forEach(function (w) {
        if (isSeen(w, global.innerHeight) && gdyWidac(w.target) !== false) o.unobserve(w.target);
      });
    }, { threshold: progi });
    elementy.forEach(function (e) { o.observe(e); });
  }

  /**
   * Odtwarzacze filmów (<video data-film="id">): zdarzenie „click” z miejscem film-<id>-start (pierwsze odtworzenie),
   * -polowa (obejrzana połowa długości, liczona z czasu oglądania, więc przewinięcie nie wlicza się) i -koniec
   * (film doszedł do końca po obejrzeniu połowy). Każde najwyżej raz na stronę. Bez cookies, bez zapisu w przeglądarce.
   * Film z data-film-czeka (hero) gra sam bez dźwięku; liczy się dopiero od zdarzenia „film-wlaczony”, które strona.js
   * wysyła po kliknięciu „Włącz dźwięk” / „Odtwórz film” (licznikFilmu).
   */
  function initFilmy() {
    Array.prototype.slice.call(document.querySelectorAll("video[data-film]")).forEach(function (v) {
      var id = v.getAttribute("data-film");
      var licznik = licznikFilmu(v.hasAttribute("data-film-czeka"));
      function policz(etapy) {
        etapy.forEach(function (etap) {
          var miejsce = filmMiejsce(id, etap);
          if (miejsce !== undefined) countSiteEvent("click", miejsce);
        });
      }
      v.addEventListener("film-wlaczony", function () { policz(licznik.wlaczony()); });
      v.addEventListener("play", function () { policz(licznik.play()); });
      v.addEventListener("seeking", licznik.przerwa);
      v.addEventListener("pause", licznik.przerwa);
      v.addEventListener("timeupdate", function () { policz(licznik.postep(v.currentTime, v.duration, !v.paused && !v.seeking)); });
      v.addEventListener("ended", function () { policz(licznik.koniec(v.duration)); });
    });
  }

  function initFormularz() {
    var form = document.getElementById("formularz-kontakt");
    if (!form) return;
    obserwuj([form], function () { return countSiteEventOnce("form_view"); });
    function zaczal(e) {
      if (e.target && e.target.name === "website") return;
      countSiteEventOnce("form_start");
    }
    form.addEventListener("input", zaczal);
    form.addEventListener("change", function (e) {
      zaczal(e);
      if (e.target && e.target.name === "plan") countSiteEvent("plan_choose", e.target.value);
    });
  }

  function start() {
    if (!visitCounted) {
      visitCounted = true;
      visitId = newVisitId();
      // Wejście z zewnątrz (reklama, wyszukiwarka, wpisany adres) to nowa wizyta w sumach; przejście
      // z naszej podstrony nie, bo każda podstrona to osobne załadowanie (README.md).
      if (wejscie.external) {
        var source = visitSourceOf(zrodlo);
        enqueue(source === undefined ? { name: "visit" } : { name: "visit", source: source });
      }
    }
    countPageView(location.pathname);
    document.addEventListener("click", onClick, true);
    global.addEventListener("pagehide", function () { flushSiteEvents(true); });
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "hidden") flushSiteEvents(true);
    });
    global.addEventListener("pageshow", function (e) { if (e.persisted) countPageView(location.pathname); });

    if (siteEventPath(location.pathname) === "/") {
      obserwuj(Array.prototype.slice.call(document.querySelectorAll("[data-ruch-sekcja]")), function (e) {
        return countHomeSection(e.getAttribute("data-ruch-sekcja"));
      });
    }
    initFormularz();
    initFilmy();
    dodajLinkWStopce();
    pokazPotwierdzenieLicznika();
  }

  /* ---------- Start (w <head>, przed narysowaniem strony) ---------- */

  try {
    zrodlo = parseTrafficSource(location, document.referrer);
    applyCountSwitch();
    var external = true;
    try { external = document.referrer === "" || new URL(document.referrer).origin !== location.origin; } catch (e) { external = true; }
    wejscie = {
      home: entryLeadsHome(location.pathname, location.search),
      external: external,
      preview: previewVariant(location.pathname, location.search),
    };

    if (wejscie.preview !== undefined) {
      html.classList.add("ruch-czeka");
      decideHomeVariant(undefined);
    } else if (homeTestEligible() && API !== null) {
      // Hero czeka na podział najwyżej HOME_TEST_CONFIG_WAIT_MS, potem każdy widzi A.
      html.classList.add("ruch-czeka");
      setTimeout(function () { decideHomeVariant(undefined); }, HOME_TEST_CONFIG_WAIT_MS);
    } else {
      decideHomeVariant(undefined);
    }
    pobierzKonfig();
    gotowe(start);
  } catch (e) {
    html.classList.remove("ruch-czeka");
  }

  /* ---------- Dla formularz.js ---------- */

  global.Ruch = {
    /** Zdarzenie z kontraktu (form_submit, form_error z nazwą pola…). */
    zdarzenie: function (nazwa, miejsce) { countSiteEvent(nazwa, miejsce); },
    /** Serwer przyjął zgłoszenie: liczymy, mówimy narzędziom (po zgodzie), wysyłamy i dopiero wtedy dalej. */
    leadWyslany: function (dalej) {
      var poszlo = false;
      function idz() { if (!poszlo) { poszlo = true; dalej(); } }
      try {
        countSiteEvent("lead_sent");
        track("lead_sent");
        flushSiteEvents(true);
      } catch (e) {}
      setTimeout(idz, narzedziaDzialaja() ? 400 : 0);
    },
    /** utm_* z adresu wejścia (tylko wartości, które serwer liczy). */
    utmDoZgloszenia: function () { return utmForLead(zrodlo); },
  };
})(typeof window !== "undefined" ? window : this);
