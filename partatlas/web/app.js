// PartAtlas — Oberfläche ohne Framework (wie pDMS). Aufbau nach dem 3MF
// Katalog: Seitenleiste, Raster, Inspektor. Das Raster ist virtuell: es
// zeichnet nur die sichtbaren Kacheln, damit 10 000 Modelle nicht den
// Browser lahmlegen (vermutete Ursache für „nicht gescheit“ bei 5 700).
"use strict";

// Phase 1: Katalog und Öffnen im Slicer/CAD. Was ein Druckmanagement voraussetzt
// (Warteschlange), ist ausgeblendet, nicht gelöscht — `data-ab-phase="2"` in der
// Seitenleiste, Filter bei den Menüs. In Phase 2 genügt PHASE = 2.
const PHASE = Number(new URLSearchParams(location.search).get("phase")) || 1;   // ?phase=2: zum Testen und Vorzeigen
document.documentElement.dataset.phase = PHASE;
const REICHT_TEXT = { reicht: "reicht", wechsel: "reicht mit Spulenwechsel", reicht_nicht: "reicht nicht", unklar: "unklar" };   // „Reicht das Filament?“ (reichtTeil)
const ab2 = (k) => PHASE >= 2 || !["ws", "warteschlange"].includes(k);

// Fehler in der Oberfläche kommen ins Protokoll des Servers (partatlas.log): im Browser sieht sie sonst nur, wer die Konsole offen hat.
// Höchstens ein paar je Seite, damit eine Fehlerschleife nichts füllt; schlägt das Melden selbst fehl, wird es still verworfen.
const clientFehler = { n: 0 };
function fehlerMelden(meldung, ort) {
  if (clientFehler.n++ >= 20) return;
  try {
    fetch("/api/clientfehler", { method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
      body: JSON.stringify({ meldung: String(meldung), ort: String(ort || "") }) }).catch(() => {});
  } catch { /* nichts zu tun */ }
}
window.addEventListener("error", (e) => fehlerMelden(e.message, `${e.filename || ""}:${e.lineno || ""}:${e.colno || ""}`));
window.addEventListener("unhandledrejection", (e) => fehlerMelden(e.reason?.stack || e.reason, "Promise"));

const $ = (s) => document.querySelector(s);
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Ordner wie im Dateimanager (umbenennen im Baum, Rückgängig). Oben, weil das Zeichnen des Baums schon beim Start danach fragt.
const ordnerAktion = { letzte: null, bearbeitet: null };
const zustand = {
  modelle: [], ansicht: "alle", tags: new Set(), material: new Set(), ordner: "", format: "", suche: "", sammlung: "", sammlungen: [],
  ohneEntwuerfe: localStorageLesen("ohneEntwuerfe") === "1",
  staendeBuendeln: localStorageLesen("staendeBuendeln") !== "0", staendeOffen: new Set(), staende: new Map(), imStand: new Map(),
  auswahl: new Set(), layout: ["liste", "karten"].includes(localStorageLesen("layout")) ? localStorageLesen("layout") : "raster",
  // Einstellungen › Ansicht: Dateiformat unten links auf dem Vorschaubild (je Browser gemerkt, wie Layout und Thema).
  formatEtikett: localStorageLesen("formatEtikett") === "1",
  kachelGroesse: ["klein", "mittel", "gross"].includes(localStorageLesen("kachelGroesse")) ? localStorageLesen("kachelGroesse") : "mittel",
  kachelZeilen: (() => { try { const l = JSON.parse(localStorageLesen("kachelZeilen") || "null"); if (Array.isArray(l)) {
    // 1.0.10: „Geändert“ einmal dazu, auch wer schon eigene Zeilen gewählt hat (Wunsch des Testers) — danach gilt wieder seine Wahl.
    if (!l.includes("geaendert") && !localStorageLesen("kachelGeaendertDazu")) { l.push("geaendert"); localStorageSchreiben("kachelZeilen", JSON.stringify(l)); }
    localStorageSchreiben("kachelGeaendertDazu", "1");
    return l; } } catch { /* Vorgabe */ }
    // Neu in diesem Browser: die Vorgabe hat „Geändert“ schon — gemerkt, damit ein späteres Abwählen nicht beim nächsten Laden zurückkommt.
    localStorageSchreiben("kachelGeaendertDazu", "1");
    return ["masse", "gewicht", "geaendert"]; })(),
  sortierung: "name", absteigend: false, gruppierung: ["ordner", "format", "material", "status", "angelegt"].includes(localStorageLesen("gruppierung")) ? localStorageLesen("gruppierung") : "keine",
  gruppen: [], eingeklappt: new Set(), wurzelNamen: new Map(), gewaehlt: null, offen: new Set(JSON.parse(localStorageLesen("offen") || "[]")),
};

// Zeichnet `html` in `ziel`, ohne unveränderte Elemente auszutauschen. Ein
// Klick besteht aus Drücken und Loslassen; wird das Element dazwischen durch
// ein gleich aussehendes ersetzt (Live-Meldung, Nachladen), geht der Klick
// verloren. Deshalb: nur anfassen, was sich geändert hat. Elemente mit
// data-id (Kacheln, Zeilen) werden über diese Kennung wiedererkannt.
function abgleichen(ziel, html) {
  if (ziel._html === html) return;
  ziel._html = html;
  const vorlage = document.createElement("template");
  vorlage.innerHTML = html;
  kinderAbgleichen(ziel, vorlage.content);
  teilSetzen(ziel);
}

// Ein Sammel-Haken kennt „teilweise“ (der Strich) nur als Eigenschaft, nicht im HTML: wer zeichnet, setzt sie hier aus `data-teil` — nur im eben
// gezeichneten Bereich. Vorher tat das ein Beobachter über das ganze Dokument bei jeder Änderung, auch bei jedem Scrollen durch Tausende Kacheln.
function teilSetzen(wurzel) {
  for (const x of wurzel.querySelectorAll("input[data-teil]")) x.indeterminate = x.dataset.teil === "1";
}

const schluessel = (n) => (n.nodeType === 1 ? n.getAttribute("data-id") : null);

function kinderAbgleichen(alt, neu) {
  const vorhandene = [...alt.childNodes];
  const nachKennung = new Map(vorhandene.filter(schluessel).map((n) => [schluessel(n), n]));
  const frei = vorhandene.filter((n) => !schluessel(n));
  const gebraucht = new Set();
  const passend = [];
  for (const n of neu.childNodes) {
    const k = schluessel(n);
    let a = k ? nachKennung.get(k) : null;
    if (!a && !k) {
      const i = frei.findIndex((x) => x.nodeType === n.nodeType && x.nodeName === n.nodeName && !gebraucht.has(x));
      if (i >= 0) a = frei[i];
    }
    if (a && !gebraucht.has(a) && a.nodeName === n.nodeName) { gebraucht.add(a); passend.push([a, n]); }
    else passend.push([null, n]);
  }
  for (const n of vorhandene) if (!gebraucht.has(n)) n.remove();
  let stelle = alt.firstChild;
  for (const [a, n] of passend) {
    if (!a) { alt.insertBefore(document.importNode(n, true), stelle); continue; }
    if (a !== stelle) alt.insertBefore(a, stelle); else stelle = stelle.nextSibling;
    knotenAbgleichen(a, n);
  }
}

function knotenAbgleichen(a, n) {
  if (a.nodeType !== 1) { if (a.nodeValue !== n.nodeValue) a.nodeValue = n.nodeValue; return; }
  if (a.isEqualNode(n)) return;
  for (const at of [...a.attributes]) if (!n.hasAttribute(at.name)) a.removeAttribute(at.name);
  for (const at of n.attributes) if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value);
  if (a.nodeName === "INPUT" && a.type === "checkbox") a.checked = n.hasAttribute("checked");
  kinderAbgleichen(a, n);
}

function localStorageLesen(k) { try { return localStorage.getItem("partatlas." + k); } catch { return null; } }
function localStorageSchreiben(k, v) { try { localStorage.setItem("partatlas." + k, v); } catch { /* egal */ } }

// Ändernde Anfragen, deren Antwort noch aussteht. Rückgängig wartet auf sie: eine Aktion merkt sich ihr Rückgängig erst mit der Antwort —
// wer vorher Strg+Z drückt, nähme sonst die Aktion davor zurück (nachgestellt 4.11.2026: Modell umbenannt, Strg+Z benannte den Ordner zurück).
const laufendeAenderungen = new Set();
async function api(pfad, optionen = {}) {
  if ((optionen.method || "GET").toUpperCase() === "GET") return apiAnfrage(pfad, optionen);
  const anfrage = apiAnfrage(pfad, optionen);
  laufendeAenderungen.add(anfrage);
  try { return await anfrage; } finally { laufendeAenderungen.delete(anfrage); }
}
async function aenderungenAbwarten() {
  while (laufendeAenderungen.size) {
    await Promise.allSettled([...laufendeAenderungen]);
    await new Promise((r) => setTimeout(r, 0));     // erst danach hat die Aktion ihr Rückgängig gesetzt (und vielleicht noch eine Anfrage gestartet)
  }
}
async function apiAnfrage(pfad, optionen) {
  const antwort = await fetch(pfad, {
    ...optionen,
    headers: optionen.body ? { "Content-Type": "application/json" } : {},
    body: optionen.body ? JSON.stringify(optionen.body) : undefined,
  });
  const daten = await antwort.json().catch(() => ({}));
  if (!antwort.ok) throw new Error(daten.fehler || daten.detail || `Fehler ${antwort.status}`);
  return daten;
}

// `aktionen`: [[Beschriftung, Aufruf]] — Knöpfe in der Meldung („Zeigen“). `dauer` in ms.
// Eine Meldung, die von selbst verschwindet — aber nie, während man sie gerade benutzt: die Zeit hält an, solange die Maus darüber steht, ein Knopf
// darin den Tastaturfokus hat oder das Fenster im Hintergrund liegt (man ist kurz im Slicer). Danach zählt sie die Restzeit weiter, mindestens
// NACH_PAUSE_MS — wer gerade zum „Rückgängig“ fährt und kurz zögert, verliert es nicht unter dem Zeiger. Esc schliesst sie, wenn sie den Fokus hat.
const NACH_PAUSE_MS = 2000;
const meldung = { rest: 0, start: 0, zeit: null, pausen: new Set() };
function meldungWeg() {
  clearTimeout(meldung.zeit);
  meldung.zeit = null;
  $("#toast").hidden = true;
  // Eine versteckte Meldung bekommt kein mouseleave mehr — sonst hielte der alte Grund die nächste Meldung für immer fest.
  meldung.pausen.delete("maus");
  meldung.pausen.delete("fokus");
}
function meldungZaehlen() {
  clearTimeout(meldung.zeit);
  meldung.zeit = null;
  if (meldung.pausen.size || $("#toast").hidden) return;
  meldung.start = Date.now();
  meldung.zeit = setTimeout(meldungWeg, meldung.rest);
}
function meldungPause(grund, an) {
  if (an) {
    if (meldung.zeit) { clearTimeout(meldung.zeit); meldung.zeit = null; meldung.rest -= Date.now() - meldung.start; }
    meldung.pausen.add(grund);
  } else if (meldung.pausen.delete(grund) && !meldung.pausen.size) {
    meldung.rest = Math.max(meldung.rest, NACH_PAUSE_MS);
    meldungZaehlen();
  }
}
function toast(text, { aktionen = [], dauer = 3500 } = {}) {
  const t = $("#toast");
  t.textContent = text;
  for (const [was, aufruf] of aktionen) {
    const k = document.createElement("button");
    k.type = "button";
    k.textContent = was;
    k.onclick = () => { meldungWeg(); aufruf(); };
    t.append(k);
  }
  t.hidden = false;
  // Maus und Fokus aus dem, was jetzt wirklich ist: steht die Maus schon darüber, kommt kein neues mouseenter. Die Zeit beginnt neu.
  clearTimeout(meldung.zeit);
  meldung.zeit = null;
  t.matches(":hover") ? meldung.pausen.add("maus") : meldung.pausen.delete("maus");
  t.contains(document.activeElement) ? meldung.pausen.add("fokus") : meldung.pausen.delete("fokus");
  document.hidden ? meldung.pausen.add("versteckt") : meldung.pausen.delete("versteckt");
  meldung.rest = dauer;
  meldungZaehlen();
}
(() => {
  const t = $("#toast");
  t.addEventListener("mouseenter", () => meldungPause("maus", true));
  t.addEventListener("mouseleave", () => meldungPause("maus", false));
  t.addEventListener("focusin", () => meldungPause("fokus", true));
  t.addEventListener("focusout", (e) => { if (!t.contains(e.relatedTarget)) meldungPause("fokus", false); });
  t.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); meldungWeg(); } });
  document.addEventListener("visibilitychange", () => meldungPause("versteckt", document.hidden));
})();

const zahl = (x, stellen = 1) => x == null ? "–" : Number(x).toLocaleString("de-DE", { maximumFractionDigits: stellen });
const masse = (m) => m ? m.map((v) => zahl(v)).join(" × ") + " mm" : "";
const endung = { "3mf": ".3mf", stl: ".stl", obj: ".obj", step: ".step", fcstd: ".FCStd" };
// CAD-Formate ohne Netz: keine Masse, keine 3D-Ansicht; ein Bild nur, wenn die Datei eins mitbringt.
const nurCad = (m) => (m.format === "step" || m.format === "fcstd") && m.cad !== "ok";
const nurCadText = (m) => m.format === "step" && m.cad !== "fehler" && zustand.worker?.laeuft ? "Vorschau folgt (FreeCAD) …" : `${m.format === "fcstd" ? "FCStd" : "STEP"} · nur CAD`;
const istNeu = (m) => m.angelegt && (Date.now() - new Date(m.angelegt).getTime()) < 7 * 864e5;

// ---------------------------------------------------------------- Laden

// ---------------------------------------------------------------- Gruppieren
//
// Wie Sortieren, nur mit Bändern dazwischen. Die Liste wird einmal in Gruppenreihenfolge gebracht (innerhalb
// einer Gruppe bleibt die gewählte Sortierung), danach zählen alle Indizes wie bei einer flachen Liste.
// Gibt es nur eine Gruppe, steht kein Band da: es gäbe nichts zu trennen (etwa ein Ordner ohne Unterordner).

// Ein Collator für alle Vergleiche: `localeCompare` mit Optionen baut die Regeln bei jedem Aufruf neu — beim Sortieren von 9 000 Namen
// (gut 100 000 Vergleiche) waren das 180 ms von 700 bis zur fertigen Liste (gemessen 29.10.2026). Gleiche Reihenfolge.
const NATUERLICH = new Intl.Collator("de", { numeric: true, sensitivity: "base" });
const natuerlich = NATUERLICH.compare;
const wurzelName = (id) => zustand.wurzelNamen.get(id) || id;

// Der Ordner eines Modells hat die Form „Wurzel/Pfad“. Gruppiert wird nach der **nächsten Ebene** unter dem, was in der
// Seitenleiste gewählt ist (ohne Wahl: die Wurzeln): jede Gruppe ist ein direktes Kind und enthält alles darunter, auch
// aus tieferen Unterordnern. Dateien, die direkt im gewählten Ordner liegen, bilden eine eigene Gruppe davor.
// Ein Klick auf den Namen geht in diesen Ordner, dort gilt dieselbe Regel wieder eine Ebene tiefer.
// Die Basis, unter der gruppiert wird: der gewählte Ordner; ohne Wahl und mit genau einer Wurzel diese Wurzel (sie als einzige
// Gruppe zu zeigen trennte nichts, es sähe aus, als gruppierte nichts); mit mehreren Wurzeln die Ebene darüber, also die Wurzeln.
const gewaehlterPfad = () => (zustand.ordner ? zustand.ordner.split("/").filter(Boolean)
  : zustand.wurzelNamen.size === 1 ? [[...zustand.wurzelNamen.keys()][0]] : []);
const basisId = () => gewaehlterPfad().join("/");

function ordnerSchluessel(m) {
  const teile = (m.ordner[0] || "").split("/").filter(Boolean);
  const wahl = gewaehlterPfad();
  return teile.slice(0, wahl.length + 1).join("/");     // Wahl + eine Ebene; liegt die Datei direkt in der Wahl, ist es die Wahl selbst
}

function ordnerBeschriftung(key) {
  const teile = key.split("/").filter(Boolean);
  const name = teile.length > 1 ? teile[teile.length - 1] : wurzelName(teile[0]);
  return key === basisId() ? `Direkt in ${name}` : name;
}

function ordnerVergleich(a, b) {
  return ((b === basisId()) - (a === basisId())) || natuerlich(ordnerBeschriftung(a), ordnerBeschriftung(b));
}

const reihenfolge = (liste) => (a, b) => (liste.indexOf(a) - liste.indexOf(b)) || natuerlich(a, b);
const zeitraum = (iso) => {
  if (!iso) return "ohne";
  const tage = (Date.now() - new Date(iso).getTime()) / 86400000;
  return tage < 1 ? "heute" : tage < 7 ? "woche" : tage < 31 ? "monat" : "aelter";
};
const ZEITRAUM = { heute: "Heute", woche: "Diese Woche", monat: "Diesen Monat", aelter: "Älter", ohne: "Ohne Datum" };
const STATUS = { offen: "Noch nicht gedruckt", gedruckt: "Gedruckt", fehlt: "Datei fehlt", unlesbar: "Unlesbar" };

const GRUPPEN = {
  ordner: { schluessel: ordnerSchluessel, beschriftung: ordnerBeschriftung, vergleich: ordnerVergleich },
  format: { schluessel: (m) => m.format || "", beschriftung: (k) => (endung[k] || k).replace(".", "").toUpperCase(),
            vergleich: reihenfolge(["3mf", "stl", "obj", "step", "fcstd"]) },
  material: { schluessel: (m) => m.material || "", beschriftung: (k) => k || "Ohne Material",
              vergleich: (a, b) => (!a) - (!b) || natuerlich(a, b) },
  status: { schluessel: (m) => (m.fehlt ? "fehlt" : m.fehler ? "unlesbar" : m.drucke_n || m.gedruckt ? "gedruckt" : "offen"),
            beschriftung: (k) => STATUS[k], vergleich: reihenfolge(["offen", "gedruckt", "fehlt", "unlesbar"]) },
  angelegt: { schluessel: (m) => zeitraum(m.angelegt), beschriftung: (k) => ZEITRAUM[k],
              vergleich: reihenfolge(["heute", "woche", "monat", "aelter", "ohne"]) },
};

function gruppiere(liste) {
  const art = GRUPPEN[zustand.gruppierung];
  if (!art) return { liste, gruppen: [] };
  const je = new Map();
  for (const m of liste) {
    const k = art.schluessel(m);
    if (!je.has(k)) je.set(k, []);
    je.get(k).push(m);
  }
  const gruppen = [], aus = [];
  for (const k of [...je.keys()].sort(art.vergleich)) {
    const l = je.get(k);
    gruppen.push({ key: k, label: art.beschriftung(k), start: aus.length, n: l.length });
    aus.push(...l);
  }
  return { liste: aus, gruppen };
}

function gruppenKopf(g, y) {
  const zu = zustand.eingeklappt.has(g.key);
  const ids = zustand.modelle.slice(g.start, g.start + g.n).map((m) => m.id);
  const alle = ids.length > 0 && ids.every((id) => zustand.auswahl.has(id));
  const teil = !alle && ids.some((id) => zustand.auswahl.has(id));
  const ordnerSprung = zustand.gruppierung === "ordner" && g.key !== basisId();
  return `<div class="gruppe ${zu ? "zu" : ""}" data-id="g:${esc(g.key)}" data-gruppe="${esc(g.key)}" style="top:${y}px" title="${zu ? "Aufklappen" : "Zuklappen"}">
    <span class="g-pfeil ${zu ? "zu" : "auf"}"></span>
    <input type="checkbox" data-gruppe-wahl="${esc(g.key)}" data-teil="${teil ? 1 : 0}" ${alle ? "checked" : ""} title="Alle in dieser Gruppe auswählen">
    ${ordnerSprung ? `<span class="g-name g-ordner" data-gruppe-ordner="${esc(g.key)}" title="In diesen Ordner wechseln">${esc(g.label)}</span>`
      : `<span class="g-name">${esc(g.label)}</span>`}<em>${g.n}</em></div>`;
}

async function ladeModelle() {
  // Aufräumen ist keine Kachelliste, sondern eine eigene Fläche (aufraeumen.js).
  if (typeof zeigeAufraeumen === "function") {
    zeigeAufraeumen(zustand.ansicht === "aufraeumen");
    if (zustand.ansicht === "aufraeumen") return ladeAufraeumen();
  }
  if (typeof zeigeGcode === "function") {                   // G-Code ohne Modell: eigene Fläche (gcode.js)
    zeigeGcode(zustand.ansicht === "gcode");
    if (zustand.ansicht === "gcode") return ladeGcode();
  }
  if (typeof zeigeLager === "function") {                   // das Lager ist wie Aufräumen eine eigene Fläche (lager.js)
    zeigeLager(zustand.ansicht === "lager");
    if (zustand.ansicht === "lager") return ladeLager();
  }
  const p = new URLSearchParams({ ...filterJetzt(), leiste: 1 });
  // Nur die Antwort auf die neueste Anfrage zählt. Bei 9 000 Modellen dauert eine Liste Sekunden; kam eine ältere nach einer neueren an,
  // zeigte sie einen anderen Stand (etwa die Kacheln eines anderen Ordners) als den, den die Oberfläche zu zeigen glaubte.
  const nr = ladeModelle.nr = (ladeModelle.nr || 0) + 1;
  ladeModelle.unterwegs = (ladeModelle.unterwegs || 0) + 1;
  let antwort;
  try { antwort = await api("/api/modelle?" + p); }
  finally {
    // Ein Nachladen aus einer Live-Meldung, das gewartet hat, kommt erst nach dem Zeichnen dieser Antwort dran (sonst verwürfe es sie).
    if (!--ladeModelle.unterwegs && ladeModelle.danach) { setTimeout(ladeModelle.danach, 0); ladeModelle.danach = null; }
  }
  const { modelle: liste, leiste } = antwort;
  if (nr !== ladeModelle.nr) return;
  sortiere(liste);
  zustand.roh = liste;
  zustand.leisteDaten = leiste;
  listeAnwenden();
}

// Was die Liste gerade zeigt — für /api/modelle und für das Nachreichen einzelner Modelle (dieselben Felder).
const filterJetzt = () => ({ q: zustand.suche, ordner: zustand.ordner, format: zustand.format, ansicht: zustand.ansicht,
                             sammlung: zustand.sammlung, tags: [...zustand.tags].join(","), material: [...zustand.material].join(",") });

// Wonach sortiert werden kann, mit der Richtung, die ein erster Klick wählt (Name A–Z, Zahlen und „Neueste“ grösste zuerst).
// Ein zweiter Klick auf dieselbe Spalte dreht die Richtung um.
const STATUS_RANG = { offen: 0, gedruckt: 1, fehlt: 2, unlesbar: 3 };
const SORTIERUNGEN = {
  name: { wert: (m) => m.name || "", ab: false },
  neu: { wert: (m) => m.angelegt || "", ab: true },
  geaendert: { wert: (m) => m.geaendert || 0, ab: true },
  gewicht: { wert: (m) => m.gewicht_g || 0, ab: true },
  groesse: { wert: (m) => Math.max(...(m.masse || [0])), ab: true },
  format: { wert: (m) => m.format || "", ab: false },
  status: { wert: (m) => STATUS_RANG[GRUPPEN.status.schluessel(m)], ab: false },
  datei: { wert: (m) => m.groesse || 0, ab: true },
  material: { wert: (m) => m.material || "", ab: false },
  ordner: { wert: (m) => ordnerText(m), ab: false },
  drucke: { wert: (m) => m.drucke_n || 0, ab: true },
  gcode: { wert: (m) => (m.gcode ? 1 : 0), ab: true },
};
function sortierungWaehlen(k) {
  zustand.absteigend = zustand.sortierung === k ? !zustand.absteigend : SORTIERUNGEN[k].ab;
  zustand.sortierung = k;
  $("#sortierung").value = k;
}

// Die Sortierung macht die Oberfläche (der Server liefert nach Name). Ausnahmen: eigene Reihenfolge (Sammlung, Warteschlange) und bei
// Suche oder Chips die Relevanz des Servers, solange nach Name aufsteigend steht — wer eine Spalte anklickt, bekommt seine Wahl.
function sortiere(liste) {
  if (zustand.sammlung || zustand.ansicht === "warteschlange") return;
  const k = zustand.sortierung, art = SORTIERUNGEN[k];
  if (!art) return;
  if (k === "name" && !zustand.absteigend && (zustand.suche || zustand.tags.size || zustand.material.size) && !sortiere.angeklickt) return;
  const dreh = zustand.absteigend ? -1 : 1;
  const vergleich = (a, b) => (typeof a === "string" ? natuerlich(a, b) : a - b);
  // Bei Gleichstand nach Name — sonst springen gleich schwere Modelle bei jedem Nachladen.
  liste.sort((a, b) => dreh * vergleich(art.wert(a), art.wert(b)) || natuerlich(a.name || "", b.name || ""));
}

// ---------------------------------------------------------------- Stände
// Dateien nach dem Muster JJKW_Name_NN oder Name_JJKW_NN (2647_Peltierhalter_06, Peltierhalter_2647_06) mit gleichem Namen, gleichem Format, im gleichen Ordner und in
// derselben Gruppe sind Stände eines Teils und liegen als ein Stapel da. Nur Anzeige: nichts wird gespeichert, keine Datei angefasst.
// Oben liegt der zuletzt geänderte Stand (nicht die höchste Nummer: wer bei v3 weitermachte, arbeitet an v3). Gebündelt wird nur, was
// Suche und Filter zeigen — ein Treffer verschwindet nie in einem Stapel. Eigene Reihenfolgen (Sammlung, Warteschlange) und der
// Papierkorb bleiben, wie sie sind.
// Die zwei Schreibweisen des Testers — fest, für einen Anwender (verallgemeinern: Issue #37). Name vorn wünschte er sich, damit die Teile
// eines Projekts im Ordner beisammenstehen (24.11.2026). Beide Schreibweisen desselben Namens sind ein Stapel: wer das Schema wechselt,
// verliert seine alten Stände nicht. Die Kalenderwoche muss 01–53 sein, sonst ist es keine.
const STAND_MUSTER = [/^(?<jj>\d\d)(?<kw>\d\d)_(?<name>.+)_\d{1,3}$/, /^(?<name>.+)_(?<jj>\d\d)(?<kw>\d\d)_\d{1,3}$/];
function standTreffer(name) {
  for (const muster of STAND_MUSTER) {
    const t = muster.exec(name || "");
    if (t && +t.groups.kw >= 1 && +t.groups.kw <= 53) return t;
  }
  return null;
}
const standName = (name) => standTreffer(name)?.groups.name.toLowerCase() ?? null;
// Liste und Karten (eine Zeile): was einen Stand vom anderen unterscheidet, steht hinten (_06, bei Name vorn _2648_06): bei Stand-Dateien kürzt sich deshalb die Mitte,
// das Ende bleibt stehen — „Leuchtensta…_2648_01.stl“ statt „Leuchtenstativ_Fu…“ (Anwender, 25.11.2026). Andere Namen wie bisher hinten.
function nameHtml(m, mitEndung) {
  const name = m.name || "", end = mitEndung ? `<span class="endung">${esc(endung[m.format] || "")}</span>` : "";
  const t = standTreffer(name);
  if (!t) return esc(name) + end;
  const schnitt = t.index === 0 && name.startsWith(t.groups.name) ? t.groups.name.length : name.lastIndexOf("_");
  return `<span class="n-mitte"><span class="n-anf">${esc(name.slice(0, schnitt))}</span><span class="n-end">${esc(name.slice(schnitt))}${end}</span></span>`;
}
// Der Ordner, in dem ein Stand zu seinem Stapel gehört: der des Hauptorts, den der Server zuerst nennt (katalog.hauptort — zuerst eingetragene
// Wurzel, dort der am wenigsten tief liegende Ordner). Liegt eine Datei inhaltsgleich auch im Unterordner Archiv, zählt so das Original; vorher
// galt der erste Ort einer Liste, deren Reihenfolge sich mit jedem Einlesen änderte, und ein Stand fiel aus seinem Stapel (Tester, 29.11.2026).
const standOrdner = (m) => (m.ordner || [])[0] || "";
function staendeBilden(liste) {
  zustand.staende = new Map();       // id des obersten Stands → { schluessel, glieder: Modelle, zuletzt geänderter zuerst }
  zustand.imStand = new Map();       // id eines aufgeklappten älteren Stands → id des obersten
  zustand.staendeZu = 0;
  if (!zustand.staendeBuendeln || zustand.sammlung || zustand.ansicht === "warteschlange" || zustand.ansicht === "papierkorb") return liste;
  const art = GRUPPEN[zustand.gruppierung];
  const je = new Map();
  for (const m of liste) {
    const name = standName(m.name);
    if (!name) continue;
    const k = JSON.stringify([art ? art.schluessel(m) : "", standOrdner(m), name, m.format || ""]);
    if (!je.has(k)) je.set(k, []);
    je.get(k).push(m);
  }
  const kopfVon = new Map();
  for (const [k, l] of je) {
    if (l.length < 2) continue;
    l.sort((a, b) => (b.geaendert || 0) - (a.geaendert || 0) || natuerlich(b.name || "", a.name || ""));
    zustand.staende.set(l[0].id, { schluessel: k, glieder: l });
    for (const m of l.slice(1)) kopfVon.set(m.id, l[0].id);
  }
  zustand.staendeZu = [...zustand.staende.values()].filter((st) => !zustand.staendeOffen.has(st.schluessel))
    .reduce((n, st) => n + st.glieder.length - 1, 0);
  const aus = [];
  for (const m of liste) {          // der Stapel steht dort, wo die Sortierung seinen obersten Stand hinstellt
    if (kopfVon.has(m.id)) continue;
    aus.push(m);
    const st = zustand.staende.get(m.id);
    if (st && zustand.staendeOffen.has(st.schluessel)) for (const g of st.glieder.slice(1)) { aus.push(g); zustand.imStand.set(g.id, m.id); }
  }
  return aus;
}
// Das Zeichen für Stände: in Liste und Karten rechts am Namen, im Raster in einer eigenen Zeile unten rechts (kachelHoehe). Ein Klick klappt
// auf oder zu. „Stände“ ausgeschrieben: die Zahl allein war nicht zu deuten (Anwender, 25.11.2026); `kurz` in der Liste (die Namensspalte ist
// schmal: „Stände“ drückte den Namen auf nichts).
function standZeichen(m, kurz = false) {
  const st = zustand.staende.get(m.id);
  if (!st) return "";
  const auf = zustand.staendeOffen.has(st.schluessel), n = st.glieder.length;
  return `<button type="button" class="stand-zeichen${auf ? " auf" : ""}" data-staende="${esc(st.schluessel)}" title="${n} Stände — ${auf
    ? "zuklappen" : "aufklappen"} (oben der zuletzt geänderte)" aria-expanded="${auf}">${auf ? "▾" : "▸"} ${n}${kurz ? "" : " Stände"}</button>`;
}
// Der Name mit Zeichen: der Name kürzt sich mit „…“, das Zeichen bleibt immer ganz sichtbar.
const standKlasse = (m) => (zustand.imStand.has(m.id) ? " im-stand"
  : zustand.staende.has(m.id) ? (zustand.staendeOffen.has(zustand.staende.get(m.id).schluessel) ? " stand-offen" : " stand-kopf") : "");
const mitStand = (m, inhalt, kurz = false) => (zustand.staende.has(m.id) ? `<span class="n-text">${inhalt}</span>${standZeichen(m, kurz)}` : inhalt);

// zustand.roh (sortiert, mit Entwürfen) → was das Raster zeigt.
function listeAnwenden() {
  const liste = zustand.roh;
  // Entwürfe ausblenden: gemerkt; die Leiste sagt, wie viele fehlen, damit niemand ein Modell vermisst.
  zustand.entwuerfeN = liste.filter((m) => m.entwurf).length;
  const sichtbar = zustand.ohneEntwuerfe && zustand.ansicht !== "papierkorb" ? liste.filter((m) => !m.entwurf) : liste;
  const g = gruppiere(staendeBilden(sichtbar));
  zustand.modelle = g.liste;
  zustand.gruppen = g.gruppen;
  zustand.idIndex = new Map(g.liste.map((x, i) => [x?.id, i]));
  zeichneLeiste(zustand.leisteDaten);
  zeichneFilterzeile();
  zeichneStapel();
  zeichneListenkopf();
  kachelHoeheSetzen();                                 // mit oder ohne Zeile für die Stände
  raster.neu();
  if (zustand.baugruppe) zeigeBaugruppeFlaeche(true);
}

// `ausMerkzettel`: die Seitenleiste mit den Daten vom letzten Mal neu zeichnen, ohne den Server zu fragen — für den Wechsel der Ansicht (s. ansichtLaden).
async function ladeSeite({ ausMerkzettel = false } = {}) {
  const nr = ladeSeite.nr = (ladeSeite.nr || 0) + 1;     // wie bei ladeModelle: nur die neueste Antwort zählt
  const daten = ausMerkzettel && zustand.seitenDaten ? zustand.seitenDaten
    : await Promise.all([api("/api/zaehler"), api("/api/ordner"), api("/api/tags"),
                         api("/api/sammlungen"), api("/api/warteschlange"),
                         api("/api/wurzeln/entfernt").catch(() => [])]);   // ein älterer Server kennt den Endpunkt nicht: die Seite muss trotzdem aufgehen
  if (nr !== ladeSeite.nr) return;
  zustand.seitenDaten = daten;
  const [z, ordner, tags, sammlungen, ws, entfernt] = daten;
  zustand.entfernteWurzeln = entfernt;
  if (zustand.ansicht === "papierkorb") ladeKorbWeitere();
  // Der Willkommensschirm gehört in einen wirklich leeren Katalog. Sind alle Ordner entfernt, die Modelle aber noch da (als „Datei fehlt“),
  // wäre er falsch: er versteckt Bereinigen und lässt aussehen, als sei alles weg.
  zustand.katalogLeer = !((z.alle || 0) + (z.papierkorb || 0) + entfernt.length);
  zustand.sammlungen = sammlungen;
  abgleichen($("#sammlungen"), sammlungen.map((x) => x.regel
    ? `<button class="eintrag gemerkt ${gemerktAktiv(x) ? "aktiv" : ""}" data-gemerkt="${esc(x.id)}" title="Gemerkte Suche: ${esc(regelText(x.regel))}"><span><span class="gm-zeichen">⌕</span>${esc(x.name)}</span><em>${x.anzahl}</em></button>`
    : `<button class="eintrag ${zustand.sammlung === x.id ? "aktiv" : ""}" data-sammlung="${esc(x.id)}"><span>${esc(x.name)}</span><em>${x.anzahl}</em></button>`).join("")
    || `<button class="eintrag leer-eintrag" id="sammlung-neu-2">＋ Neue Sammlung</button>`);
  abgleichen($("#ws-liste"), ws.map((m, i) =>
    `<li draggable="true" data-ws="${esc(m.id)}" data-ws-waehle="${esc(m.id)}"><b>${i + 1}</b>${m.reicht ? `<i class="ws-reicht ${m.reicht}" title="Filament: ${REICHT_TEXT[m.reicht]}"></i>` : ""}<span title="${esc(m.name)}">${esc(m.name)}${esc(endung[m.format] || "")}</span><button data-ws-weg="${esc(m.id)}" title="aus der Warteschlange">×</button></li>`).join(""));
  for (const k of ["alle", "neu", "favoriten", "duplikate", "fehlt", "unlesbar", "gcode", "papierkorb", "archiv", "warteschlange"]) {
    const el = $("#z-" + k);
    if (el) el.textContent = z[k] || "";
  }
  // Am Papierkorb in der Leiste ist wenig Platz: ab 1000 „999+“, der Hinweis nennt die genaue Zahl.
  const pk = $("#z-papierkorb");
  if (pk) {
    pk.textContent = z.papierkorb > 999 ? "999+" : z.papierkorb || "";
    pk.parentElement.title = `Papierkorb — Gelöschtes, zurückholbar${z.papierkorb ? ` (${anzahl(z.papierkorb)} ${z.papierkorb === 1 ? "Modell" : "Modelle"})` : ""}`;
  }
  // Zählabzeichen am Besen: nur, wenn etwas zu tun ist (der Papierkorb zählt nicht).
  const zu = (z.duplikate || 0) + (z.fehlt || 0) + (z.unlesbar || 0) + (z.gcode || 0);
  const abz = $("#abz-bereinigen");
  abz.hidden = !zu;
  abz.textContent = zu > 99 ? "99+" : zu;
  if (zustand.leiste) zeichneLeiste(zustand.leiste);
  // Zwei Wurzeln gleichen Namens (etwa „3D-Druck“ auf zwei Laufwerken): der übergeordnete Ordner unterscheidet sie.
  const namen = ordner.map((w) => w.name);
  zustand.doppelteWurzeln = new Set(namen.filter((n, i) => namen.indexOf(n) !== i));
  zustand.wurzelNamen = new Map(ordner.map((w) => [w.id, zustand.doppelteWurzeln.has(w.name)
    ? `${w.name} · ${(w.pfad || "").split(/[\\/]/).filter(Boolean).slice(-2, -1)[0] || ""}` : w.name]));
  zeichnePfad();
  if (zustand.gruppierung === "ordner") {      // die Wurzeln sind jetzt bekannt: die Basis kann sich geändert haben
    if (zustand.roh) listeAnwenden();
  }
  // Während ein Name im Baum bearbeitet wird, bleibt der Baum stehen: eine Live-Meldung zeichnete das Feld sonst unter den Fingern weg.
  if (!ordnerAktion.bearbeitet) abgleichen($("#ordner"), `<div class="baum">${ordner.map((w) => zweig(w, 0)).join("")}</div>`);
  zustand.hatWurzeln = ordner.length > 0;
  zeichneLeer();
  zeichneHinweisLeiste();
  zeichneTagListe(tags);
  markiereAnsicht();
}

// Tags in der Seitenleiste: „Eigene“ (Vorgabe) zeigt nur Tags, die mindestens einmal von Hand gesetzt sind — die Tausende aus den Dateinamen
// (#bar, #screw …) verdeckten sonst die eigenen. „Alle“ zeigt alles. Nur die häufigsten 30; alle stehen in „Tags verwalten“.
// Ein aktiver Tag-Filter bleibt immer sichtbar, auch wenn er nur automatisch ist.
function zeichneTagListe(tags = zustand.tagsRoh || []) {
  zustand.tagsRoh = tags;
  const alle = localStorageLesen("tags_alle") === "1";
  const nurAuto = tags.filter((t) => !t.eigen).length;
  const sichtbar = alle ? tags : tags.filter((t) => t.eigen || zustand.tags.has(t.name));
  const wahl = tags.length && nurAuto
    ? `<div class="segment tag-wahl" role="group" aria-label="Welche Tags">
        <button type="button" class="${alle ? "" : "an"}" data-tags-zeigen="eigene" aria-pressed="${!alle}" title="Nur Tags, die du selbst gesetzt hast">Eigene</button>
        <button type="button" class="${alle ? "an" : ""}" data-tags-zeigen="alle" aria-pressed="${alle}" title="Auch die ${zahl(nurAuto, 0)} automatischen aus den Dateinamen">Alle</button></div>` : "";
  const leer = !sichtbar.length && tags.length
    ? `<div class="leer-eintrag tag-leer">Noch keine eigenen Tags. Die ${zahl(nurAuto, 0)} automatischen aus den Dateinamen siehst du unter <button type="button" class="link" data-tags-zeigen="alle">Alle</button>.</div>` : "";
  abgleichen($("#tag-liste"), wahl + leer + sichtbar.slice(0, 30).map((t) =>
    `<button class="eintrag ${zustand.tags.has(t.name) ? "aktiv" : ""} ${t.eigen ? "" : "auto"}" data-tag="${esc(t.name)}" ${t.eigen ? "" : `title="Automatisch aus dem Dateinamen"`}><span>#${esc(t.name)}</span><em>${t.anzahl}</em></button>`).join("")
    + (sichtbar.length > 30 ? `<button class="eintrag leer-eintrag" data-tags-verwalten>Alle ${zahl(sichtbar.length, 0)} Tags …</button>` : ""));
}

function zweig(k, tiefe) {
  const hatKinder = k.kinder.length > 0;
  const offen = zustand.offen.has(k.id);
  const aktiv = zustand.ordner === k.id ? "aktiv" : "";
  const ort = tiefe === 0 && zustand.doppelteWurzeln?.has(k.name)
    ? `<small class="wz-ort">${esc((k.pfad || "").split(/[\\/]/).filter(Boolean).slice(-2, -1)[0] || (k.pfad || ""))}</small>` : "";
  // Ordner ohne Modelle stehen da wie im Dateimanager, aber grau und ohne Zahl.
  const ohne = tiefe > 0 && !k.anzahl ? "ohne-modelle" : "";
  // Eine Wurzel, die beim letzten Lesen fehlte oder leer war (Stick ab, Netzlaufwerk weg): ruhig markiert, die Modelle bleiben.
  const weg = tiefe === 0 && k.erreichbar === false;
  const titel = weg ? `Nicht erreichbar: ${k.pfad || k.name}\nLaufwerk einstecken oder verbinden, dann einlesen. Die Modelle bleiben, nichts gilt als fehlend.\nLiegt der Ordner jetzt woanders: Rechtsklick › Ort ändern …` : (k.pfad || k.name);
  let html = `<button class="eintrag ${aktiv} ${ohne} ${weg ? "unerreichbar" : ""}" style="--tiefe:${tiefe}" data-ordner="${esc(k.id)}" ${tiefe > 0 ? `draggable="true"` : ""} ${tiefe === 0 ? `data-wurzel="${esc(k.id)}" data-wurzel-name="${esc(k.name)}" data-wurzel-pfad="${esc(k.pfad || "")}"` : ""} title="${esc(titel)}">
    <span><span class="pfeil ${hatKinder ? (offen ? "auf" : "zu") : ""}" data-klappe="${esc(k.id)}"></span>${esc(k.name)}${ort}${weg ? `<small class="wz-weg" aria-label="nicht erreichbar">nicht erreichbar</small>` : ""}</span><em>${ohne ? "" : k.anzahl}</em></button>`;
  if (hatKinder && offen) html += k.kinder.map((c) => zweig(c, tiefe + 1)).join("");
  return html;
}

// Die Seitenleiste wechselt als Ganzes (wie bei VS Code): Katalog oder Bereinigen.
// Archiv und Papierkorb sind seit 1.0.12 eigene Orte in der Leiste links, nicht mehr Teil von Bereinigen (dort bleibt das Aufräumen).
const BEREINIGEN = ["aufraeumen", "gcode", "duplikate", "fehlt", "unlesbar"];
const ORTE = ["archiv", "papierkorb"];
// 🧹 öffnet die erste Aufräum-Liste, in der etwas zu tun ist (vorher den Papierkorb, der jetzt ein eigener Ort ist); sonst „Datei fehlt“.
const bereinigenStart = () => { const z = zustand.seitenDaten?.[0] || {}; return ["fehlt", "duplikate", "unlesbar", "gcode"].find((k) => z[k]) || "fehlt"; };

function markiereAnsicht() {
  const bereinigt = BEREINIGEN.includes(zustand.ansicht);
  $(".seite").dataset.modus = bereinigt ? "bereinigen" : "katalog";
  const hat = { ordner: !!zustand.ordner, baugruppen: !!zustand.baugruppe, sammlungen: !!zustand.sammlung, tags: zustand.tags.size > 0 };
  document.querySelectorAll(".sektion").forEach((s) => s.classList.toggle("hat-wahl", !!hat[s.dataset.sektion]));
  document.querySelectorAll("[data-ansicht]").forEach((b) =>
    b.classList.toggle("aktiv", b.dataset.ansicht === zustand.ansicht && !zustand.ordner && !zustand.tags.size && !zustand.material.size && !zustand.format && !zustand.sammlung));
  const imLager = zustand.ansicht === "lager";
  document.querySelectorAll(".rail-btn[data-rail]").forEach((b) =>
    b.classList.toggle("aktiv", !imLager && !ORTE.includes(zustand.ansicht) && (b.dataset.rail === "bereinigen") === bereinigt));
  $("#lager")?.classList.toggle("aktiv", imLager);
}

// Die Leiste über dem Raster: Material und Format als Chips (wenige Werte, die
// wirklich filtern). Tags stehen in der Seitenleiste und in der Suche; hier
// erscheinen nur die gewählten, zum Wegnehmen. Material mit ODER; gezählt
// wird vor der Chip-Auswahl (Server), gewählte Chips bleiben sichtbar, auch
// wenn sie unter die ersten acht fallen.
function zeichneLeiste(l) {
  zustand.leiste = l;
  const chip = (art, aktiv, name, text, n) => `<button class="chip ${aktiv ? "aktiv" : ""}" data-${art}="${esc(name)}">${text}${n != null ? `<em>${n}</em>` : ""}</button>`;
  const auswahl = (liste, wahl, n) => [...liste.slice(0, n), ...liste.slice(n).filter((x) => wahl.has(x.name))];
  const mat = auswahl(l.materialien, zustand.material, 8).map((x) => chip("mat", zustand.material.has(x.name), x.name, esc(x.name), x.anzahl)).join("");
  // Zahlen aus der Ansicht (Server, ohne den Format-Filter selbst); der gewählte Chip bleibt sichtbar, auch wenn er hier nichts trifft.
  const formate = { ...(l.formate || {}) };
  if (zustand.format && !(zustand.format in formate)) formate[zustand.format] = 0;
  const fmt = Object.entries(formate).sort().map(([f, n]) => chip("format", zustand.format === f, f, esc((endung[f] || f).slice(1).toUpperCase()), n)).join("");
  const tags = [...zustand.tags].map((t) => `<button class="chip aktiv" data-tag="${esc(t)}" title="Filter entfernen">#${esc(t)} ×</button>`).join("");
  const leer = !zustand.tags.size && !zustand.material.size && !zustand.format;
  const entwuerfe = zustand.entwuerfeN || zustand.ohneEntwuerfe
    ? `<button class="chip ${zustand.ohneEntwuerfe ? "aktiv" : ""}" id="entwuerfe-aus" title="Als Entwurf markierte Modelle ausblenden">${zustand.ohneEntwuerfe
      ? `${zustand.entwuerfeN || 0} ${zustand.entwuerfeN === 1 ? "Entwurf" : "Entwürfe"} ausgeblendet ×` : `Entwürfe ausblenden<em>${zustand.entwuerfeN}</em>`}</button>` : "";
  const staende = zustand.staendeZu
    ? `<button class="chip" id="staende-auf" title="Alle Stapel aufklappen">${zustand.staendeZu} ältere ${zustand.staendeZu === 1 ? "Stand" : "Stände"} eingeklappt</button>`
    : zustand.staende.size ? `<button class="chip aktiv" id="staende-zu" title="Alle Stapel zuklappen">Stände zuklappen ×</button>` : "";
  const sammel = zustand.layout !== "liste" && zustand.modelle.length
    ? `<label class="leiste-alle"><input type="checkbox" id="leiste-alle" aria-label="Alle gezeigten auswählen"></label><span class="leiste-luecke klein"></span>` : "";
  abgleichen($("#tagleiste"), sammel + `<button class="chip ${leer ? "aktiv" : ""}" data-tag="">Alle</button>`
    + (mat ? `<span class="leiste-titel">MATERIAL</span>${mat}` : "")
    + (fmt ? `<span class="leiste-titel">FORMAT</span>${fmt}` : "")
    + (tags ? `<span class="leiste-titel">TAGS</span>${tags}` : "")
    + (entwuerfe || staende ? `<span class="leiste-luecke"></span>${staende}${entwuerfe}` : ""));
  kopfWahlZeichnen();
}

// Der Weg zum gewählten Ordner, dezent über der Liste: „Alle › 3D-Druck › Technik“. Jeder Teil führt dorthin zurück.
function zeichnePfad() {
  const el = $("#pfad");
  const teile = zustand.ordner ? zustand.ordner.split("/").filter(Boolean) : [];
  el.hidden = !teile.length || !!zustand.baugruppe;
  const glieder = [`<button data-pfad="">Alle</button>`, ...teile.map((t, i) => {
    const name = i === 0 ? wurzelName(t) : t;
    return i === teile.length - 1 ? `<span class="pfad-jetzt">${esc(name)}</span>`
      : `<button data-pfad="${esc(teile.slice(0, i + 1).join("/"))}">${esc(name)}</button>`;
  })];
  abgleichen(el, glieder.join('<i>›</i>'));
}

function zeichneFilterzeile() {
  const teile = [];
  const sammlung = zustand.sammlungen.find((x) => x.id === zustand.sammlung);
  if (sammlung) teile.push(`Sammlung <b>${esc(sammlung.name)}</b> <button id="sammlung-umbenennen">umbenennen</button> <button id="sammlung-loeschen">löschen</button> <button id="sammlung-zu-baugruppe">🧩 als Baugruppe</button> <span class="dim">· Reihenfolge per Ziehen</span>`);
  if (zustand.ansicht === "warteschlange") teile.push(`Warteschlange <span class="dim">· Reihenfolge per Ziehen</span>`);
  const chips = [...zustand.material, ...[...zustand.tags].map((t) => "#" + t)];
  if (chips.length) teile.push(`${chips.map(esc).join(" oder ")} <span class="dim">· wer mehr trifft, steht oben</span>`);
  if (zustand.format) teile.push(esc(endung[zustand.format] || zustand.format));
  if (zustand.suche) teile.push(`„${esc(zustand.suche)}“`);
  const z = $("#filterzeile");
  const regel = jetzigeRegel();
  const gm = zustand.sammlungen.find((x) => x.regel && gemerktAktiv(x));
  const merken = !regel ? "" : gm ? ` <span class="dim">· gemerkt als</span> <b>⌕ ${esc(gm.name)}</b>`
    : ` <button id="suche-merken" title="Diese Suche mit ihren Filtern als intelligente Sammlung merken — sie füllt sich von selbst">☆ Suche merken …</button>`;
  z.hidden = teile.length === 0 && !regel;
  abgleichen(z, teile.join(" · ") + merken + ` <button id="filter-weg">✕ Filter aufheben</button>`);
  zustand.filterTeile = teile.length + (zustand.ordner ? 1 : 0);
  zeichnePfad();
  zeichneLeer();
}

// Gemerkte Suchen (intelligente Sammlungen): eine Regel aus genau den Filtern der Ansicht. Ein Klick setzt sie wieder; die Seitenleiste
// zeigt sie als gewählt, solange die Filter genau so stehen.
function jetzigeRegel() {
  if (zustand.sammlung || zustand.baugruppe || zustand.ansicht !== "alle") return null;
  const r = { q: (zustand.suche || "").trim(), tags: [...zustand.tags].sort(), material: [...zustand.material].sort(), format: zustand.format || "",
              ordner: zustand.ordner || "" };
  // Ein Ordner allein ist keine Suche — er steht schon in der Seitenleiste; mit Suchbegriff oder Filtern gehört er dazu.
  return r.q || r.tags.length || r.material.length || r.format ? r : null;
}
function gemerktAktiv(x) {
  const r = jetzigeRegel();
  if (!r || !x.regel) return false;
  const g = { ...x.regel, tags: [...(x.regel.tags || [])].sort(), material: [...(x.regel.material || [])].sort() };
  return JSON.stringify([r.q, r.tags, r.material, r.format, r.ordner]) === JSON.stringify([g.q || "", g.tags, g.material, g.format || "", g.ordner || ""]);
}
function regelText(r) {
  return [r.q && `„${r.q}“`, ...(r.tags || []).map((t) => "#" + t), ...(r.material || []), r.format && (endung[r.format] || r.format),
          r.ordner && `in ${r.ordner.split("/").slice(1).join("/") || wurzelName(r.ordner)}`].filter(Boolean).join(" · ");
}
function gemerktAnwenden(id) {
  const x = zustand.sammlungen.find((s) => s.id === id);
  if (!x?.regel) return;
  const r = x.regel;
  return navigiere(() => {
    Object.assign(zustand, { suche: r.q || "", tags: new Set(r.tags || []), material: new Set(r.material || []), format: r.format || "",
                             ordner: r.ordner || "", sammlung: "", ansicht: "alle" });
    $("#suche").value = r.q || "";
    $("#suche-x").hidden = !r.q;
    return ansichtLaden();
  });
}
async function sucheMerken() {
  const regel = jetzigeRegel();
  if (!regel) return;
  const r = await rueckfrage(`<h2>Suche merken</h2><p class="dim">${esc(regelText(regel))}</p>
    <p>Als intelligente Sammlung: sie steht in der Seitenleiste und füllt sich von selbst mit allem, was dazu passt — auch mit Modellen,
      die später dazukommen.</p>
    <label>Name <input type="text" name="name" value="${esc(regel.q || [...regel.tags].map((t) => "#" + t).join(" ") || "Gemerkte Suche")}"></label>
    <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf akzent" value="ja">Merken</button></div>`);
  if (r.a !== "ja") return;
  try { await api("/api/sammlungen", { method: "POST", body: { name: r.name, regel } }); toast("Suche gemerkt."); }
  catch (e) { return toast(e.message); }
  await ladeSeite();
  zeichneFilterzeile();
}
document.addEventListener("click", (e) => {
  if (e.target.closest?.("#suche-merken")) return sucheMerken();
  const g = e.target.closest?.("[data-gemerkt]");
  if (g) gemerktAnwenden(g.dataset.gemerkt);
});
document.addEventListener("contextmenu", (e) => {
  const g = e.target.closest?.("[data-gemerkt]");
  if (!g) return;
  e.preventDefault();
  const menu = $("#kontext");
  const aktiv = jetzigeRegel() && !gemerktAktiv(zustand.sammlungen.find((x) => x.id === g.dataset.gemerkt) || {});
  menu.innerHTML = `<button type="button" data-km="gm-umbenennen">Umbenennen …</button>
    ${aktiv ? `<button type="button" data-km="gm-uebernehmen" title="Die Filter, die jetzt gelten, für diese gemerkte Suche übernehmen">Jetzige Filter übernehmen</button>` : ""}
    <hr><button type="button" data-km="gm-loeschen" class="gefahr">Löschen …</button>`;
  kontextMenu.ziel = { gemerkt: g.dataset.gemerkt };
  menu.hidden = false;
  const b = menu.getBoundingClientRect();
  menu.style.left = Math.min(e.clientX, innerWidth - b.width - 6) + "px";
  menu.style.top = Math.min(e.clientY, innerHeight - b.height - 6) + "px";
});
async function gemerktKontext(k) {
  const x = zustand.sammlungen.find((s) => s.id === kontextMenu.ziel.gemerkt);
  if (!x) return;
  try {
    if (k === "gm-umbenennen") {
      const r = await rueckfrage(`<h2>Gemerkte Suche umbenennen</h2><input type="text" name="name" value="${esc(x.name)}">
        <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf akzent" value="ja">Umbenennen</button></div>`);
      if (r.a === "ja" && r.name.trim()) await api(`/api/sammlungen/${x.id}`, { method: "PATCH", body: { name: r.name } });
    } else if (k === "gm-uebernehmen") {
      await api(`/api/sammlungen/${x.id}`, { method: "PATCH", body: { regel: jetzigeRegel() } });
      toast(`„${x.name}“ sucht jetzt: ${regelText(jetzigeRegel())}`);
    } else if (k === "gm-loeschen") {
      const r = await rueckfrage(`<h2>„${esc(x.name)}“ löschen?</h2><p>Nur die gemerkte Suche geht; Modelle sind nicht betroffen. Sie liegt danach im
        Papierkorb (Bereinigen) und lässt sich zurückholen.</p>
        <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf gefahr akzent" value="ja">Löschen</button></div>`);
      if (r.a === "ja") await api(`/api/sammlungen/${x.id}`, { method: "DELETE" });
    }
  } catch (e) { toast(e.message); }
  await ladeSeite();
  zeichneFilterzeile();
}

// Wenn nichts zu sehen ist, sagen warum — und beim ersten Start an die Hand
// nehmen: ein Ordner, ein Klick, dann sieht man das Einlesen laufen.
function zeichneLeer() {
  const leer = $("#leer");
  const erst = zustand.hatWurzeln === false && zustand.katalogLeer !== false;
  document.body.classList.toggle("erststart", erst);
  leer.hidden = zustand.modelle.length > 0 || zustand.ansicht === "aufraeumen" || zustand.ansicht === "gcode" || zustand.ansicht === "lager";      // Aufräumen hat seine eigene Fläche
  if (leer.hidden) return;
  const scan = zustand.scan;
  if (erst) {
    leer.innerHTML = `<div class="willkommen">
      <h2>Willkommen bei PartAtlas</h2>
      <p>Wähle den Ordner mit deinen 3D-Dateien. PartAtlas liest ihn samt Unterordnern ein und
        katalogisiert die Dateien dort, wo sie liegen — nichts wird kopiert oder verschoben.</p>
      <ul>
        <li><b>Formate:</b> 3MF (inkl. Slicer-Metadaten und Thumbnail), STL, OBJ, STEP (Vorschau und Maße über FreeCAD, wenn installiert) und FCStd (Vorschau nur aus der Datei)</li>
        <li><b>Verschieben/Umbenennen</b> im Dateimanager bleibt erkannt — Tags und Verknüpfungen hängen am Inhalt, nicht am Pfad</li>
        <li><b>Weitere Ordner</b> jederzeit über Importieren → Ordner hinzufügen</li>
      </ul>
      <button class="knopf akzent gross" id="wurzel-neu-3">📁 Wurzelordner wählen …</button></div>`;
  } else if (scan && scan.laeuft && zustand.ansicht === "alle" && !zustand.filterTeile) {
    leer.innerHTML = `<div class="willkommen"><h2>Scan läuft</h2>
      <p>${scan.gefunden ? `${scan.gefunden.toLocaleString("de-DE")} Dateien gefunden · ` : ""}Phase: ${esc(scan.phase || "Start")}${scan.zu_analysieren ? ` ${scan.analysiert || 0}/${scan.zu_analysieren}` : ""}.
        Modelle erscheinen gruppenweise (je 100); Vorschauen werden anschliessend gerendert.</p>
      <div class="lauf"><i></i></div></div>`;
  } else {
    leer.textContent = zustand.ansicht === "papierkorb"
      ? (Object.values(zustand.korbWeitere || {}).some((l) => l.length) ? "Keine Modelle im Papierkorb." : "Der Papierkorb ist leer.")
      : zustand.ansicht === "archiv" ? "Das Archiv ist leer. Was nicht mehr gebraucht wird, aber nicht verloren gehen soll, legt man hier ab: Rechtsklick › Ins Archiv."
      : zustand.filterTeile ? "Keine Treffer."
      : zustand.ansicht === "fehlt" ? "Keine Datei fehlt. Verschwindet beim Einlesen eine, fragt PartAtlas am Ende, was mit dem Modell geschehen soll."
      : zustand.ansicht === "duplikate" ? "Keine Datei liegt doppelt."
      : zustand.ansicht === "unlesbar" ? "Alle Dateien liessen sich lesen."
      : "Noch keine Modelle in diesem Ordner.";
  }
}

// Wie lange das Einlesen gedauert hat, stehen lassen: wer einen grossen Bestand prüft, will die Zahl ablesen können.
const PHASENNAME = { suchen: "Suchen", hashen: "Hashen", analysieren: "Analysieren", vorschau: "Vorschauen", cad: "STEP (FreeCAD)" };
function scanErgebnis(m) {
  if (m.phase === "fehler") return `Einlesen gescheitert: ${m.abbruch || "unbekannter Fehler"}`;
  if (m.dauer_s == null || (!m.gefunden && !m.abgebrochen && !m.nur_cad)) return "";
  const zeit = m.dauer_s < 1 ? "unter 1 s" : m.dauer_s < 60 ? `${zahl(m.dauer_s, 1)} s` : dauer(m.dauer_s);
  // Nach einem Abbruch keine „Eingelesen“-Zeile: es ist nicht alles eingelesen.
  if (m.abgebrochen) return `Abgebrochen nach ${zeit}, ${(m.bearbeitet || 0).toLocaleString("de-DE")} Dateien`;
  if (m.nur_cad) return `Im Hintergrund fertig: ${(m.bearbeitet || 0).toLocaleString("de-DE")} Dateien in ${zeit}`;
  // Phasen unter einer halben Sekunde sind Rauschen
  const phasen = Object.entries(m.phasen || {}).filter(([, s]) => s >= 0.5)
    .map(([k, s]) => `${PHASENNAME[k] || k} ${s < 60 ? zahl(s, 1) + " s" : dauer(s)}`).join(" · ");
  const weg = m.nicht_erreichbar?.length ? `; nicht erreichbar: ${m.nicht_erreichbar.join(", ")} (nichts als fehlend markiert)` : "";
  const korb = weg + (m.zurueckgeholt ? `; ${m.zurueckgeholt.toLocaleString("de-DE")} aus dem Papierkorb zurückgeholt` : "")
    + (m.im_papierkorb ? `; ${m.im_papierkorb.toLocaleString("de-DE")} im Papierkorb (aus PartAtlas entfernt) übergangen` : "");
  return `Eingelesen: ${m.gefunden.toLocaleString("de-DE")} Dateien${m.neu ? `, ${m.neu.toLocaleString("de-DE")} neu` : ""}${korb} in ${zeit}${phasen ? ` (${phasen})` : ""}`;
}

// ---------------------------------------------------------------- Virtuelles Raster und Liste
//
// Beide Ansichten zeichnen nur, was sichtbar ist. Die Liste ist dasselbe
// Raster mit einer Spalte und niedrigen Zeilen.

const raster = (() => {
  const RAND = 13;   // = --s4
  const KOPF = 34;   // = --s6, das Gruppenband
  const aussen = $("#raster"), innen = $("#raster-innen");
  let spalten = 1, geplant = false;
  let zeilen = [];   // { y, h, kopf: Gruppe } oder { y, h, von, bis } (Indizes in zustand.modelle)
  const mass = () => zustand.layout === "liste" ? { B: 0, H: 34, LUECKE: 0, RAND: 0 }
    : zustand.layout === "karten" ? { B: 0, H: 115, LUECKE: 0, RAND: 0 } : { B: kachelBreite(), H: kachelHoehe(), LUECKE: 13, RAND };

  // Alle Zeilen mit Höhe und Lage einmal ausrechnen: Bänder und Zeilen, eingeklappte Gruppen ohne Zeilen.
  function neu() {
    const { B, H, LUECKE, RAND: R } = mass();
    spalten = zustand.layout !== "raster" ? 1 : Math.max(1, Math.floor((aussen.clientWidth - R * 2 + LUECKE) / (B + LUECKE)));
    const gruppen = zustand.gruppen.length > 1 ? zustand.gruppen : [{ start: 0, n: zustand.modelle.length, ohneKopf: true }];
    const raster_ = zustand.layout === "raster";
    zeilen = [];
    let y = R;
    for (const g of gruppen) {
      if (!g.ohneKopf) { zeilen.push({ y, h: KOPF, kopf: g }); y += KOPF + (raster_ ? 8 : 0); }
      if (!g.ohneKopf && zustand.eingeklappt.has(g.key)) { y += raster_ ? 13 : 0; continue; }
      for (let i = g.start; i < g.start + g.n; i += spalten) {
        zeilen.push({ y, h: H, von: i, bis: Math.min(i + spalten, g.start + g.n) });
        y += H + LUECKE;
      }
      if (!g.ohneKopf && raster_) y += 8;      // 13 Lücke + 8 = 21 zwischen Gruppen
    }
    innen.style.height = `${y + R}px`;
    $("#listenkopf").hidden = zustand.layout !== "liste" || !!zustand.baugruppe;
    bereich = "";
    zeichne();
  }

  // Beim Scrollen ändert sich der Zeilenbereich nur alle paar Bilder; dazwischen
  // nichts neu bauen. Alle anderen Aufrufer (Auswahl, Herz, Nachladen) zeichnen immer.
  let bereich = "";
  function zeichne(nurBeiNeuemBereich) {
    geplant = false;
    const { B, H, LUECKE, RAND: R } = mass();
    const rand = 2 * (H + LUECKE);
    const von = Math.max(0, suche(aussen.scrollTop - rand));
    let bis = von;
    const unten = aussen.scrollTop + aussen.clientHeight + rand;
    while (bis < zeilen.length && zeilen[bis].y < unten) bis++;
    if (nurBeiNeuemBereich === true && bereich === `${von}-${bis}`) return;
    bereich = `${von}-${bis}`;
    const html = [];
    for (let z = von; z < bis; z++) {
      const r = zeilen[z];
      if (r.kopf) { html.push(gruppenKopf(r.kopf, r.y)); continue; }
      for (let i = r.von; i < r.bis; i++) {
        const m = zustand.modelle[i];
        html.push(zustand.layout === "liste" ? zeileL(m, r.y) : zustand.layout === "karten" ? zeileK(m, r.y) : karte(m, R + (i - r.von) * (B + LUECKE), r.y));
      }
    }
    abgleichen(innen, html.join(""));
  }

  // Die erste Zeile, die bei Höhe `y` noch ins Bild ragt (Zeilen sind nach y geordnet).
  function suche(y) {
    let lo = 0, hi = zeilen.length;
    while (lo < hi) {
      const mitte = (lo + hi) >> 1;
      if (zeilen[mitte].y + zeilen[mitte].h < y) lo = mitte + 1; else hi = mitte;
    }
    return lo;
  }

  // Ein Sprung von mehr als einem Bildschirm je Meldung ist kein Lesen mehr, sondern Suchen.
  let letzteLage = 0, ruhe = 0;
  aussen.addEventListener("scroll", () => {
    if (Math.abs(aussen.scrollTop - letzteLage) > aussen.clientHeight) schnellScrollen = true;
    letzteLage = aussen.scrollTop;
    if (schnellScrollen) {
      clearTimeout(ruhe);
      ruhe = setTimeout(() => { schnellScrollen = false; zeichne(); }, 120);
    }
    if (!geplant) { geplant = true; requestAnimationFrame(() => zeichne(true)); }
  });
  window.addEventListener("resize", () => requestAnimationFrame(neu));

  // Ohne Argument: welches Modell gerade oben im Bild steht und wie weit unter dem oberen Rand. Mit: wieder dorthin scrollen.
  // Ganz oben gibt es keinen Anker — dort sollen neue Modelle oben sichtbar dazukommen.
  function anker(a) {
    if (a === undefined) {
      if (aussen.scrollTop <= 0) return null;
      const z = zeilen[suche(aussen.scrollTop)];
      const m = z && zustand.modelle[z.kopf ? z.kopf.start : z.von];
      return m ? { id: m.id, abstand: z.y - aussen.scrollTop } : null;
    }
    const i = a && zustand.idIndex.get(a.id);
    if (i == null) return;
    const z = zeilen.find((r) => !r.kopf && i >= r.von && i < r.bis);
    if (z) { aussen.scrollTop = z.y - a.abstand; zeichne(); }
  }
  // Wo liegt Modell i (Inhaltskoordinaten von #raster-innen)? Gerechnet aus den Zeilen, nicht aus dem DOM: gezeichnet ist nur der
  // sichtbare Teil, der Rahmen und die Pfeiltasten brauchen aber auch die anderen.
  function lage(z, i) {
    const { B, H, LUECKE, RAND: R } = mass();
    return zustand.layout === "raster" ? { x: R + (i - z.von) * (B + LUECKE), y: z.y, b: B, h: H } : { x: 0, y: z.y, b: innen.clientWidth, h: H };
  }
  function imRechteck(x0, y0, x1, y1) {
    const ids = [];
    for (let z = suche(y0); z < zeilen.length && zeilen[z].y <= y1; z++) {
      const r = zeilen[z];
      if (r.kopf) continue;
      for (let i = r.von; i < r.bis; i++) {
        const l = lage(r, i);
        if (l.x <= x1 && l.x + l.b >= x0 && l.y <= y1 && l.y + l.h >= y0) ids.push(zustand.modelle[i].id);
      }
    }
    return ids;
  }
  // Index des Modells eine Zeile darüber/darunter (gleiche Spalte, so weit es geht) — über Gruppenbänder hinweg.
  function nachbar(i, schritt) {
    const z = zeilen.findIndex((r) => !r.kopf && i >= r.von && i < r.bis);
    if (z < 0) return i;
    let n = z + schritt;
    while (n >= 0 && n < zeilen.length && zeilen[n].kopf) n += schritt;
    if (n < 0 || n >= zeilen.length) return i;
    return Math.min(zeilen[n].von + (i - zeilen[z].von), zeilen[n].bis - 1);
  }
  function zeigen(i) {
    const z = zeilen.find((r) => !r.kopf && i >= r.von && i < r.bis);
    if (!z) return;
    if (z.y < aussen.scrollTop) aussen.scrollTop = z.y - 13;
    else if (z.y + z.h > aussen.scrollTop + aussen.clientHeight) aussen.scrollTop = z.y + z.h - aussen.clientHeight + 13;
  }
  return { neu, zeichne, anker, imRechteck, nachbar, zeigen, spalten: () => spalten };
})();

// Beim schnellen Ziehen an der Scrollleiste fliegen dutzende Kacheln an den Augen
// vorbei; ihre Bilder gar nicht erst anfordern. Erst wenn es ruhig wird, kommen sie.
let schnellScrollen = false;
const bildTag = (url) => (schnellScrollen ? '<img alt="">' : `<img loading="lazy" src="${url}" alt="">`);

// Kacheln und Zeilen laden die kleine Fassung (?t=1); Inspektor und Galerie das Original.
function bildUrl(m) {
  if (m.bild) return `/api/modelle/${m.id}/bild?t=1&v=${m.bild}`;
  if (m.vorschau_art && m.hash) return `/api/vorschau/${m.hash}.${m.vorschau_art}.png?t=1`;
  // `bild_da`: ein Bild liegt schon da — es bleibt, solange ein neues berechnet wird („ausstehend“) oder wenn die Berechnung scheitert.
  return m.hash && (m.bild_da || ["eingebettet", "gerendert"].includes(m.vorschau)) ? `/api/vorschau/${m.hash}.png?t=1` : null;
}

// „G-Code“ auf der Kachel, wenn zum Modell irgendwo ein G-Code gehört: an einem Druck angehängt oder weil das 3MF schon geslict ist. Ein Klick öffnet den Reiter.
const gcodeBadge = (m) => m.gcode ? `<button type="button" class="badge gcode" data-gcode-oeffnen="${esc(m.gcode)}"
  title="${m.gcode === "druck" ? "G-Code bei den Drucken — ansehen" : "Das 3MF ist schon geslict — Einstellungen ansehen"}">G-Code</button>` : "";

function statusBadge(m) {
  // Ruhig: ein Haken, bei mehreren Drucken mit Zahl. Gewicht und Material stehen im Inspektor.
  const status = m.ohne_datei ? `<span class="badge ohne" title="Ohne Datei behalten">ohne Datei</span>`
    : m.fehlt ? `<span class="badge warn">⚠ Datei fehlt</span>`
    : m.fehler ? `<span class="badge warn">unlesbar</span>`
    : m.drucke_n ? `<span class="badge gedruckt" title="${m.drucke_n}× gedruckt">✓${m.drucke_n > 1 ? " " + m.drucke_n + "×" : ""}</span>` : "";
  // Feste Plätze unten rechts: das G-Code-Zeichen ganz rechts, der Status links davon — so steht jedes Zeichen in jeder Kachel am selben Ort.
  const gcode = m.fehlt || m.ohne_datei ? "" : gcodeBadge(m);
  return status || gcode ? `<span class="badges">${status}<span class="slot-g">${gcode}</span></span>` : "";
}

// Was unter dem Namen auf der Kachel steht (Einstellungen › Ansicht). Die Kachel wächst mit: je Zeile 18 px (kachelHoehe).
// Leere Zeilen (kein Gewicht, kein Material) fallen weg, statt eine Lücke zu lassen; die Zeilen rücken nach oben.
const KACHEL_ZEILEN = {
  masse: { titel: "Grösse", zeile: (m) => (m.masse ? m.masse.map((v) => zahl(v, v < 10 ? 1 : 0)).join(" × ") + " mm" : "") },
  gewicht: { titel: "Gewicht", zeile: (m) => (m.gewicht_g ? `${zahl(m.gewicht_g, 1)} g` : "") },
  material: { titel: "Material", zeile: (m) => esc((m.materialien || []).join(", ")) },
  tags: { titel: "Tags", zeile: (m) => esc((m.tags || []).map((t) => "#" + t).join(" ")) },
  geaendert: { titel: "Geändert", zeile: (m) => (m.geaendert ? `<span title="Zuletzt geändert (Datei)">${datumZeit(m.geaendert)}</span>` : "") },
};
// Datum und Uhrzeit wie im Explorer: 03.11.2026 14:32 (Sekunden seit 1970, wie die Platte sie liefert).
const datumZeit = (s) => new Date(s * 1000).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(", ", " ");
// Kachelgrösse (Einstellungen › Ansicht) nach den Fibonacci-Abständen: 144, 144 + 34, 233. Das Bild bleibt quadratisch.
const KACHEL_BREITE = { klein: 144, mittel: 178, gross: 233 };
const kachelBreite = () => KACHEL_BREITE[zustand.kachelGroesse];
// Bild + oben 13 + Name 42 (zwei Zeilen, für jede Kachel gleich: das Raster braucht eine Höhe) + Zeilen + unten 13. Ausgeschaltete
// Zeilen machen die Kachel niedriger — die frühere Untergrenze
// (Bild + 89) liess bei wenigen Zeilen nur Leerraum stehen.
// Liegen Stapel in der Ansicht, kommt unten eine Zeile für „▸ 6 Stände“ dazu (für alle Kacheln gleich): auf dem Bild und im Namen ist bei
// voll eingeschalteter Kachel kein Platz, neben dem Datum fehlen bei mittleren Kacheln 16 px (gemessen 25.11.2026). Ohne Stapel wie bisher.
const kachelHoehe = () => kachelBreite() + 13 + 42 + 18 * zustand.kachelZeilen.length + (zustand.staende?.size ? 18 : 0) + 13;
function kachelHoeheSetzen() {
  document.documentElement.style.setProperty("--karte-h", `${kachelHoehe()}px`);
  document.documentElement.style.setProperty("--karte-b", `${kachelBreite()}px`);
  document.documentElement.dataset.kachel = zustand.kachelGroesse;   // für Regeln, die nur bei kleinen Kacheln gelten (app.css)
}
kachelHoeheSetzen();

function kachelGroesseSetzen(wert) {
  zustand.kachelGroesse = wert;
  localStorageSchreiben("kachelGroesse", wert);
  kachelHoeheSetzen();
  raster.neu();
}

// Statuszeile rechts: unauffälliger Knopf, der die Kachelgrösse als kleines Menü anbietet. Nur im Raster wirksam.
function kachelKnopfZeigen() { $("#kachel-knopf").hidden = zustand.layout !== "raster"; $("#kachel-menue").hidden = true; }
$("#kachel-knopf").addEventListener("click", (e) => {
  e.stopPropagation();
  const menue = $("#kachel-menue");
  if (!menue.hidden) { menue.hidden = true; return; }
  menue.innerHTML = `<div class="km-kopf">Vorschaukacheln</div>` + [["klein", "Klein"], ["mittel", "Mittel"], ["gross", "Gross"]].map(([k, t]) =>
    `<button role="menuitemradio" aria-checked="${zustand.kachelGroesse === k}" data-kachel="${k}"><span class="haken">${zustand.kachelGroesse === k ? "✓" : ""}</span>${t}</button>`).join("");
  menue.hidden = false;
  const r = e.currentTarget.getBoundingClientRect();
  menue.style.right = `${Math.round(innerWidth - r.right)}px`;
  menue.style.bottom = `${Math.round(innerHeight - r.top + 4)}px`;
});
$("#kachel-menue").addEventListener("click", (e) => {
  const k = e.target.closest("[data-kachel]")?.dataset.kachel;
  if (!k) return;
  $("#kachel-menue").hidden = true;
  kachelGroesseSetzen(k);
});
document.addEventListener("click", () => { $("#kachel-menue").hidden = true; });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") $("#kachel-menue").hidden = true; });

function karte(m, x, y) {
  const url = bildUrl(m);
  const platz = m.vorschau === "ausstehend" ? "Vorschau wird gerendert …" : (nurCad(m) ? nurCadText(m) : "keine Vorschau");
  const markiert = zustand.auswahl.has(m.id);
  return `<div class="karte${standKlasse(m)} ${zustand.gewaehlt === m.id ? "gewaehlt" : ""} ${markiert ? "markiert" : ""} ${zustand.auswahl.size ? "mit-auswahl" : ""} ${m.fehlt && !m.ohne_datei ? "fehlt" : ""}" draggable="true" style="left:${x}px;top:${y}px" data-id="${esc(m.id)}" data-f="${esc(m.format || "")}">
    <div class="bild">${url ? bildTag(url) : `<div class="platzhalter">${platz}</div>`}
      ${m.vorschau === "ausstehend" && m.bild_da ? '<span class="rechnet" title="Das Bild wird neu berechnet, bis dahin bleibt das alte">wird neu berechnet …</span>' : ""}
      ${istNeu(m) ? '<span class="neu-punkt" title="Neu hinzugefügt"></span>' : ""}
      <input type="checkbox" class="wahl" data-wahl="${esc(m.id)}" ${markiert ? "checked" : ""} title="auswählen">
      ${zustand.ansicht === "papierkorb" ? "" : `<button class="herz ${m.favorit ? "an" : ""}" data-herz="${esc(m.id)}" title="Favorit">♥</button>`}
      ${m.entwurf ? `<span class="badge entwurf" title="Als Entwurf markiert">Entwurf</span>` : ""}
      ${zustand.formatEtikett && m.format ? `<span class="fmt-etikett">${esc((endung[m.format] || m.format).replace(".", "").toUpperCase())}</span>` : ""}
      ${m.fehlt && !m.ohne_datei ? `<div class="fehlt-band" title="Die Datei liegt an keinem bekannten Ort mehr. Tags, Bilder und Verknüpfungen sind noch da — legt man sie zurück, ist alles wieder verbunden.">⚠ Datei fehlt</div>` : statusBadge(m)}</div>
    <div class="text"><div class="name" title="${esc(m.name)}">${esc(m.name)}<span class="endung">${esc(endung[m.format] || "")}</span></div>
      ${zustand.kachelZeilen.map((k) => KACHEL_ZEILEN[k].zeile(m)).filter(Boolean).map((z) => `<div class="info">${z}</div>`).join("")}
      ${zustand.staende.has(m.id) ? `<div class="stand-zeile">${standZeichen(m)}</div>` : ""}</div></div>`;
}

// Karten: wie eine Liste, aber höher — rechts neben dem Bild ist Platz für mehr vom Modell.
function zeileK(m, y) {
  const url = bildUrl(m);
  const markiert = zustand.auswahl.has(m.id);
  const ordner = (m.ordner[0] || "").split("/").slice(1).join("/");
  const status = m.ohne_datei ? "ohne Datei" : m.fehlt ? "⚠ Datei fehlt" : m.fehler ? "unlesbar" : m.drucke_n ? `✓ ${m.drucke_n}× gedruckt` : (m.warteschlange != null && PHASE >= 2 ? "☰ Warteschlange" : "");
  const fakten = [masse(m.masse), m.gewicht_g ? zahl(m.gewicht_g, 1) + " g" : "", m.groesse ? zahl(m.groesse / 1024, 0) + " KB" : ""].filter(Boolean).join(" · ");
  const chips = [...(m.materialien || []).map((x) => `<span class="chip-k mat">${esc(x)}</span>`), ...m.tags.map((t) => `<span class="chip-k">#${esc(t)}</span>`)].join("");
  return `<div class="zeile-k${standKlasse(m)} ${zustand.gewaehlt === m.id || markiert ? "gewaehlt" : ""} ${m.fehlt && !m.ohne_datei ? "fehlt" : ""}" draggable="true" style="top:${y}px" data-id="${esc(m.id)}" data-f="${esc(m.format || "")}">
    <input type="checkbox" class="wahl-l" data-wahl="${esc(m.id)}" ${markiert ? "checked" : ""} title="auswählen">
    <div class="k-bild">${url ? bildTag(url) : `<div class="mini">${m.format === "step" ? "STEP" : m.format === "fcstd" ? "FCStd" : ""}</div>`}</div>
    <div class="k-text">
      <div class="k-name${zustand.staende.has(m.id) ? " mit-stand" : ""}" title="${esc(m.name)}">${mitStand(m, `${m.favorit ? "♥ " : ""}${nameHtml(m, true)}${m.entwurf ? ' <small class="entwurf-zeichen">Entwurf</small>' : ""}`)}</div>
      <div class="k-fakten">${esc(fakten)}${status ? `<span class="k-status">${status}</span>` : ""}</div>
      <div class="k-chips">${chips}</div>
      <div class="k-ordner" title="${esc(ordner)}">${ordner ? "▸ " + esc(ordner) : ""}</div>
    </div>${hoverAktionen(m)}</div>`;
}

// Die Liste ist die schlanke Tabelle zum Sortieren; Tags, Ordner und Material zeigen die Karten.
// Die wählbaren Spalten der Liste (⋮ rechts im Kopf). Name, Bild und Häkchen sind immer da. Vorgabe: die Spalten von früher.
// Breiten: `w` ist die gewünschte (Vorgabe oder gezogen), `min` die kleinste. Wird es eng (viele Spalten, schmales Fenster), schrumpfen
// alle anteilig statt über den Rand zu laufen, und bekommen die gezogene Breite zurück, sobald Platz ist (spaltenRaster).
const ordnerText = (m) => {
  const [w, ...rest] = (m.ordner[0] || "").split("/").filter(Boolean);
  return w ? [wurzelName(w), ...rest].join(" / ") : "";
};
const statusText = (m) => m.ohne_datei ? "ohne Datei" : m.fehlt ? "⚠ fehlt" : m.fehler ? "unlesbar" : m.drucke_n ? `✓ ${m.drucke_n}× gedruckt`
  : (m.warteschlange != null && PHASE >= 2 ? "☰ Warteschlange" : "");
const SPALTEN = {
  format: { titel: "FORMAT", sort: "format", min: 48, w: 64, zelle: (m) => esc(endung[m.format] || "") },
  groesse: { titel: "GRÖSSE", sort: "groesse", min: 72, w: 144, zelle: (m) => esc(masse(m.masse)) },
  gewicht: { titel: "GEWICHT", sort: "gewicht", min: 56, w: 80, zelle: (m) => (m.gewicht_g ? zahl(m.gewicht_g, 1) + " g" : "") },
  status: { titel: "STATUS", sort: "status", min: 64, w: 144, zelle: (m) => statusText(m) },
  material: { titel: "MATERIAL", sort: "material", min: 56, w: 96, zelle: (m) => esc((m.materialien || []).join(", ")) },
  tags: { titel: "TAGS", sort: "", min: 64, w: 160, zelle: (m) => esc((m.tags || []).map((t) => "#" + t).join(" ")) },
  datei: { titel: "DATEI", sort: "datei", min: 56, w: 80, zelle: (m) => (m.groesse ? groesseText(m.groesse) : "") },
  neu: { titel: "EINGELESEN", sort: "neu", min: 72, w: 96, zelle: (m) => (m.angelegt ? new Date(m.angelegt).toLocaleDateString("de-DE") : "") },
  geaendert: { titel: "GEÄNDERT", sort: "geaendert", min: 96, w: 128, zelle: (m) => (m.geaendert ? datumZeit(m.geaendert) : "") },
  ordner: { titel: "ORDNER", sort: "ordner", min: 72, w: 180, zelle: (m) => esc(ordnerText(m)) },
  drucke: { titel: "DRUCKE", sort: "drucke", min: 48, w: 64, zelle: (m) => (m.drucke_n ? String(m.drucke_n) : "") },
  gcode: { titel: "G-CODE", sort: "gcode", min: 56, w: 72, zelle: (m) => (m.gcode ? `<span title="${m.gcode === "druck" ? "G-Code bei den Drucken" : "geslictes 3MF"}">G-Code</span>` : "") },
};
const SPALTEN_VORGABE = ["format", "groesse", "gewicht", "status"];
const groesseText = (b) => (b < 1048576 ? `${zahl(b / 1024, 0)} kB` : `${zahl(b / 1048576, 1)} MB`);
function spaltenLesen() {
  try { const l = JSON.parse(localStorageLesen("spalten") || "null"); if (Array.isArray(l)) return l.filter((k) => SPALTEN[k]); } catch { /* Vorgabe */ }
  return [...SPALTEN_VORGABE];
}
zustand.spalten = spaltenLesen();
// Kopf und Zeilen teilen dasselbe Raster: eine Variable an der Wurzel, gesetzt bei jeder Änderung der Spalten.
const BREITE_GRENZE = 600;
zustand.breiten = (() => { try { return JSON.parse(localStorageLesen("spaltenBreiten") || "{}") || {}; } catch { return {}; } })();
const breiteVon = (k) => Math.max(SPALTEN[k].min, Math.min(BREITE_GRENZE, zustand.breiten[k] ?? SPALTEN[k].w));
// Das Einpassen rechnet die Oberfläche selbst (nicht das Raster des Browsers): nur so liegen die gezeigten Breiten fest, und eine
// gezogene Grenze folgt genau der Maus. Name bekommt den Rest, mindestens NAME_MIN.
const NAME_MIN = 120;
const cssPx = (name) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0;
function spaltenPlatz() {
  const kopf = $("#listenkopf");
  if (!kopf || !kopf.clientWidth) return Infinity;            // Kopf nicht zu sehen (Raster, Karten): nichts einzupassen
  const spalten = 4 + zustand.spalten.length;                 // Bild, Häkchen, Name, …, ⋮
  return kopf.clientWidth - 2 * cssPx("--s4") - (spalten - 1) * cssPx("--s3") - cssPx("--s6") - cssPx("--s5") - cssPx("--s7") - NAME_MIN;
}
function spaltenRaster() {
  let w = zustand.spalten.map(breiteVon);
  const platz = spaltenPlatz(), summe = w.reduce((a, b) => a + b, 0);
  if (summe > platz) w = w.map((x, i) => Math.max(SPALTEN[zustand.spalten[i]].min, Math.floor((x * platz) / summe)));
  // Passen nicht einmal die Mindestbreiten (sehr schmale Liste, viele Spalten), dürfen alle darunter — der Text wird gekürzt, aber nichts
  // ragt über den Rand in den rechten Bereich, und ⋮ bleibt erreichbar. Untergrenze: gleicher Anteil am Rest, höchstens 24 px.
  const nochZuBreit = w.reduce((a, b) => a + b, 0);
  if (nochZuBreit > platz && platz > 0) {
    const boden = Math.max(4, Math.min(24, Math.floor(platz / w.length)));
    w = w.map((x) => Math.max(boden, Math.floor((x * platz) / nochZuBreit)));
  }
  zustand.gezeigt = Object.fromEntries(zustand.spalten.map((k, i) => [k, w[i]]));
  document.documentElement.style.setProperty("--listen-spalten",
    `var(--s6) var(--s5) minmax(${NAME_MIN}px, 1fr) ${w.map((x) => `${x}px`).join(" ")} var(--s7)`);
}
spaltenRaster();
new ResizeObserver(() => spaltenRaster()).observe($("#listenkopf"));       // Fenster, Seitenleisten, Liste ein/aus

function zeileL(m, y) {
  const url = bildUrl(m);
  const markiert = zustand.auswahl.has(m.id);
  return `<div class="zeile-l${standKlasse(m)} ${zustand.gewaehlt === m.id || markiert ? "gewaehlt" : ""} ${m.fehlt && !m.ohne_datei ? "fehlt" : ""}" draggable="true" style="top:${y}px" data-id="${esc(m.id)}" data-f="${esc(m.format || "")}">
    <span>${url ? bildTag(url) : '<div class="mini"></div>'}</span>
    <span><input type="checkbox" class="wahl-l" data-wahl="${esc(m.id)}" ${markiert ? "checked" : ""}></span>
    <span title="${esc(m.name)}"${zustand.staende.has(m.id) ? ' class="mit-stand"' : ""}>${mitStand(m, `${m.favorit ? "♥ " : ""}${nameHtml(m, false)}${m.entwurf ? ' <small class="entwurf-zeichen">Entwurf</small>' : ""}`, true)}</span>
    ${zustand.spalten.map((k) => `<span class="mono">${SPALTEN[k].zelle(m)}</span>`).join("")}${hoverAktionen(m)}</div>`;
}

function zeichneListenkopf() {
  const griff = (k) => `<i class="lk-griff" data-griff="${k}" title="Breite ziehen (Doppelklick: zurücksetzen)"></i>`;
  const kopf = (k, t) => `<button data-sortiere="${k}" class="${zustand.sortierung === k ? "an" : ""}" title="Sortieren${zustand.sortierung === k
    ? " — noch einmal: andere Richtung" : ""}">${t}${zustand.sortierung === k ? (zustand.absteigend ? " ▼" : " ▲") : ""}</button>`;
  abgleichen($("#listenkopf"), `<span></span>
    <span><input type="checkbox" id="kopf-alle" title="Alle auswählen" aria-label="Alle auswählen"></span>
    <span class="lk-zelle">${kopf("name", "NAME")}${griff("name")}</span>
    ${zustand.spalten.map((k) => `<span class="lk-zelle">${SPALTEN[k].sort ? kopf(SPALTEN[k].sort, SPALTEN[k].titel) : SPALTEN[k].titel}${griff(k)}</span>`).join("")}
    <span class="lk-spalten"><button type="button" id="spalten-knopf" title="Spalten ein- und ausblenden" aria-label="Spalten ein- und ausblenden"
      aria-haspopup="true">⋮</button>
      <div class="menu lk-menu" id="spalten-menu" ${zustand.spaltenMenu ? "" : "hidden"}>${Object.entries(SPALTEN).map(([k, sp]) =>
        `<label><input type="checkbox" data-spalte="${k}" ${zustand.spalten.includes(k) ? "checked" : ""}> ${sp.titel[0]}${sp.titel.slice(1).toLowerCase()}</label>`).join("")}
        <button type="button" id="spalten-vorgabe">Vorgabe</button></div></span>`);
  kopfWahlZeichnen();
}

// Breite ziehen wie im Dateimanager: die Linie ist die Grenze zwischen ihren beiden Nachbarn — die linke Spalte wird breiter, die rechte
// gibt genau so viel ab, die Tabelle bleibt gleich breit. Rechts vom Namen gibt nur die rechte Spalte ab (der Name nimmt den Rest),
// rechts von der letzten nimmt sie sich den Platz vom Namen. Gemessen wird, was gerade zu sehen ist (auch geschrumpfte Spalten).
document.addEventListener("pointerdown", (e) => {
  const g = e.target.closest?.(".lk-griff");
  if (!g) return;
  e.preventDefault();
  const links = g.dataset.griff, i = zustand.spalten.indexOf(links);
  const rechts = links === "name" ? zustand.spalten[0] : zustand.spalten[i + 1];
  // Was zu sehen ist, wird zur gewünschten Breite: dann passt alles, nichts schrumpft mehr, und die Grenze folgt der Maus.
  zustand.spalten.forEach((k) => { zustand.breiten[k] = zustand.gezeigt[k]; });
  const frei = Math.max(0, spaltenPlatz() - zustand.spalten.reduce((a, k) => a + zustand.gezeigt[k], 0));
  const start = { x: e.clientX, l: links === "name" ? 0 : zustand.gezeigt[links], r: rechts ? zustand.gezeigt[rechts] : 0 };
  g.setPointerCapture(e.pointerId);
  g.classList.add("zieht");
  const bewegen = (ev) => {
    let d = ev.clientX - start.x;
    // Keine Spalte schmaler als ihr Minimum und keine breiter als die Grenze.
    if (links !== "name") d = Math.min(Math.max(d, SPALTEN[links].min - start.l), BREITE_GRENZE - start.l);
    if (rechts) d = Math.max(Math.min(d, start.r - SPALTEN[rechts].min), start.r - BREITE_GRENZE);
    else d = Math.min(d, frei);                 // die letzte Spalte nimmt sich nur, was der Name über sein Minimum hinaus hat
    if (links !== "name") zustand.breiten[links] = Math.round(start.l + d);
    if (rechts) zustand.breiten[rechts] = Math.round(start.r - d);
    spaltenRaster();
  };
  const ende = () => {
    g.removeEventListener("pointermove", bewegen);
    g.classList.remove("zieht");
    localStorageSchreiben("spaltenBreiten", JSON.stringify(zustand.breiten));
  };
  g.addEventListener("pointermove", bewegen);
  g.addEventListener("pointerup", ende, { once: true });
  g.addEventListener("pointercancel", ende, { once: true });
});
document.addEventListener("dblclick", (e) => {
  const g = e.target.closest?.(".lk-griff");
  if (!g) return;
  const k = g.dataset.griff === "name" ? zustand.spalten[0] : g.dataset.griff;
  if (!k) return;
  delete zustand.breiten[k];
  localStorageSchreiben("spaltenBreiten", JSON.stringify(zustand.breiten));
  spaltenRaster();
});

// Eine Spalte an oder aus: Reihenfolge wie in SPALTEN, gemerkt für den nächsten Start.
function spalteSetzen(k, an) {
  const wahl = new Set(zustand.spalten);
  an ? wahl.add(k) : wahl.delete(k);
  zustand.spalten = Object.keys(SPALTEN).filter((x) => wahl.has(x));
  localStorageSchreiben("spalten", JSON.stringify(zustand.spalten));
  spaltenRaster();
  zeichneListenkopf();
  raster.zeichne();
}

// Häkchen „alle“ im Listenkopf: an, wenn alle Gezeigten gewählt sind, ein Strich, wenn ein Teil.
function kopfWahlZeichnen() {
  const n = zustand.modelle.filter((m) => zustand.auswahl.has(m.id)).length;
  for (const k of [$("#kopf-alle"), $("#leiste-alle")]) {
    if (!k) continue;
    k.checked = n > 0 && n === zustand.modelle.length;
    k.indeterminate = n > 0 && n < zustand.modelle.length;
    k.title = k.checked ? "Auswahl aufheben" : "Alle gezeigten auswählen";
  }
}

// ---------------------------------------------------------------- Mehrfachauswahl
//
// Wie im 3MF Katalog: Kästchen je Kachel, Umschalt-Klick wählt einen
// Bereich, Leiste mit den Aktionen für alle Gewählten.

// Dazu wie im Explorer (5.10.2026, Wunsch des Testers): Klick wählt eines und hebt die Auswahl auf, Strg+Klick nimmt dazu oder
// heraus, Umschalt+Klick wählt den Bereich vom Ausgangspunkt (Strg+Umschalt: dazu), Strg+A alles in der Ansicht, Pfeiltasten
// bewegen (mit Umschalt erweitern), Rahmen aufziehen auf freier Fläche. Der Ausgangspunkt ist das zuletzt einzeln angeklickte Modell.

let letzteWahl = null;

function bereichIds(a, b) {
  const [x, y] = [zustand.idIndex.get(a), zustand.idIndex.get(b)].sort((p, q) => p - q);
  return x == null || y == null ? [] : zustand.modelle.slice(x, y + 1).map((m) => m.id);
}

// `bereich`: Umschalt; `dazu`: Strg (Bereich zur Auswahl hinzu statt sie zu ersetzen); `mitGewaehltem`: Strg+Klick nimmt das gerade
// im Inspektor gezeigte Modell mit, wie der Explorer die vorher einzeln gewählte Datei — das Kästchen nicht, es meint genau dieses.
function waehleAus(id, bereich, { dazu = true, mitGewaehltem = false } = {}) {
  const anker = letzteWahl ?? zustand.gewaehlt;
  if (bereich && anker != null && zustand.idIndex.has(anker)) {
    if (!dazu) zustand.auswahl.clear();
    bereichIds(anker, id).forEach((x) => zustand.auswahl.add(x));
  } else {
    if (mitGewaehltem && !zustand.auswahl.size && zustand.gewaehlt && zustand.gewaehlt !== id && zustand.idIndex.has(zustand.gewaehlt))
      zustand.auswahl.add(zustand.gewaehlt);
    if (zustand.auswahl.has(id)) zustand.auswahl.delete(id); else zustand.auswahl.add(id);
    letzteWahl = id;
  }
  zeichneStapel();
  raster.zeichne();
}

// Tastatur in Raster, Liste und Karten. true = verbraucht.
function tastaturAuswahl(e) {
  const strg = e.ctrlKey || e.metaKey;
  const n = zustand.modelle.length;
  if (!n || zustand.ansicht === "aufraeumen" || zustand.ansicht === "gcode" || zustand.ansicht === "lager" || zustand.baugruppe || e.defaultPrevented || e.altKey) return false;
  // Auf einem Knopf gehören Enter und Leertaste dem Knopf.
  const knopf = document.activeElement?.closest?.("button, a, summary, [contenteditable]");
  if (strg && e.key.toLowerCase() === "a" && !e.altKey) {
    zustand.modelle.forEach((m) => zustand.auswahl.add(m.id));
    zeichneStapel(); raster.zeichne(); return true;
  }
  const jetzt = zustand.idIndex.get(zustand.gewaehlt);
  const raster_ = zustand.layout === "raster";
  let ziel = null;
  if (e.key === "ArrowRight" && raster_) ziel = jetzt == null ? 0 : Math.min(n - 1, jetzt + 1);
  else if (e.key === "ArrowLeft" && raster_) ziel = jetzt == null ? 0 : Math.max(0, jetzt - 1);
  else if (e.key === "ArrowDown") ziel = jetzt == null ? 0 : raster.nachbar(jetzt, 1);
  else if (e.key === "ArrowUp") {
    ziel = jetzt == null ? 0 : raster.nachbar(jetzt, -1);
    // Oben angekommen: zurück ins Suchfeld, wie bei Spotlight — von dort führt Pfeil runter wieder hierher.
    if (ziel === jetzt && !e.shiftKey) { $("#suche").focus(); $("#suche").select(); return true; }
  } else if (e.key === "Home") ziel = 0;
  else if (e.key === "End") ziel = n - 1;
  else if (e.key === "Enter" && jetzt != null && !strg && !knopf) {
    const m = zustand.modelle[jetzt];
    if (m && !m.fehlt && zustand.ansicht !== "papierkorb") modellOeffnen({}, m.id);
    return true;
  } else if (e.key === " " && jetzt != null && !knopf) {
    waehleAus(zustand.modelle[jetzt].id, false);
    return true;
  } else return false;
  const id = zustand.modelle[ziel].id;
  raster.zeigen(ziel);
  if (e.shiftKey) {
    // Umschalt+Pfeil erweitert vom Ausgangspunkt; der Ausgangspunkt bleibt, das gezeigte Modell wandert mit.
    if (letzteWahl == null) letzteWahl = zustand.gewaehlt ?? id;
    zustand.auswahl.clear();
    bereichIds(letzteWahl, id).forEach((x) => zustand.auswahl.add(x));
    zeichneStapel();
    waehle(id);
  } else waehleEines(id);
  return true;
}

// Rahmen aufziehen auf freier Fläche des Rasters (auch in Liste und Karten unter der letzten Zeile). Gerechnet in den Koordinaten des
// Inhalts über `raster.imRechteck`, nicht über gezeichnete Elemente — die Liste ist virtuell, ausserhalb des Bildes gibt es keine.
// Strg/Umschalt nimmt zur bestehenden Auswahl dazu. Ein Klick ohne Ziehen auf freie Fläche hebt die Auswahl auf.
(() => {
  const aussen = $("#raster"), innen = $("#raster-innen");
  let start = null, basis = null, rahmen = null, maus = null, rollen = 0;
  const punkt = (e) => { const r = innen.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  function ziehen() {
    if (!start || !maus) return;
    const p = punkt(maus);
    const x0 = Math.min(start.x, p.x), y0 = Math.min(start.y, p.y), x1 = Math.max(start.x, p.x), y1 = Math.max(start.y, p.y);
    if (!rahmen) {
      if (Math.abs(p.x - start.x) + Math.abs(p.y - start.y) < 5) return;
      rahmen = document.createElement("div");
      rahmen.className = "auswahl-rahmen";
    }
    Object.assign(rahmen.style, { left: x0 + "px", top: y0 + "px", width: x1 - x0 + "px", height: y1 - y0 + "px" });
    zustand.auswahl = new Set([...basis, ...raster.imRechteck(x0, y0, x1, y1)]);
    zeichneStapel();
    raster.zeichne();
    if (!rahmen.isConnected) innen.append(rahmen);      // abgleichen() beim Zeichnen nimmt ihn heraus
  }
  aussen.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || e.target.closest(".karte, .zeile-l, .zeile-k, .gruppe, button, input, a, select") || zustand.baugruppe) return;
    if (e.offsetX > aussen.clientWidth) return;           // auf der Scrollleiste
    e.preventDefault();
    start = punkt(e);
    maus = e;
    basis = e.ctrlKey || e.metaKey || e.shiftKey ? new Set(zustand.auswahl) : new Set();
    // Am oberen oder unteren Rand weiterrollen, solange die Maus dort steht.
    rollen = setInterval(() => {
      if (!maus) return;
      const r = aussen.getBoundingClientRect();
      const d = maus.clientY < r.top + 21 ? -21 : maus.clientY > r.bottom - 21 ? 21 : 0;
      if (d && rahmen) { aussen.scrollTop += d; ziehen(); }
    }, 30);
  });
  document.addEventListener("mousemove", (e) => { if (start) { maus = e; ziehen(); } });
  document.addEventListener("mouseup", () => {
    if (!start) return;
    clearInterval(rollen);
    if (!rahmen && !basis.size && zustand.auswahl.size) { zustand.auswahl.clear(); zeichneStapel(); raster.zeichne(); }
    rahmen?.remove();
    start = rahmen = maus = null;
  });
})();

// Ein einfacher Klick: dieses eine Modell, die Mehrfachauswahl ist aufgehoben.
function waehleEines(id) {
  letzteWahl = id;
  if (zustand.auswahl.size) { zustand.auswahl.clear(); zeichneStapel(); }
  return waehle(id);
}

// Klick mit Strg/Umschalt auf Kachel oder Zeile.
function klickMitTaste(id, e) {
  const strg = e.ctrlKey || e.metaKey;
  if (e.shiftKey) return waehleAus(id, true, { dazu: strg });
  return waehleAus(id, false, { mitGewaehltem: true });
}

function zeichneStapel() {
  kopfWahlZeichnen();
  // Was nicht mehr in der Liste ist (gelöscht, weggefiltert), ist auch nicht gewählt.
  const sichtbar = new Set(zustand.modelle.map((m) => m.id));
  for (const id of [...zustand.auswahl]) if (!sichtbar.has(id)) zustand.auswahl.delete(id);
  const n = zustand.auswahl.size;
  // Dezent unten: wie viele Modelle die Liste zeigt, und wie viele davon gewählt sind.
  $("#anzahl").textContent = `${zustand.modelle.length.toLocaleString("de-DE")} ${zustand.modelle.length === 1 ? "Modell" : "Modelle"}${n ? ` · ${n} ausgewählt` : ""}`;
  zeichneHinweisLeiste();
  const st = $("#stapel");
  st.hidden = n === 0;
  if (!n) return;
  const nurZurueck = { papierkorb: ["wiederherstellen", "↩ Wiederherstellen"], archiv: ["aus-archiv", "↩ Aus dem Archiv zurückholen"] }[zustand.ansicht];
  abgleichen(st, nurZurueck
    ? `<div class="st-kopf"><b>${n} ausgewählt</b>
        <button class="link" data-stapel="alle">Alle ${anzahl(zustand.modelle.length)} auswählen</button>
        <button class="st-zu" data-stapel="keine" title="Auswahl aufheben (Esc)" aria-label="Auswahl aufheben">✕</button></div>
       <div class="st-aktionen"><div class="st-gruppe"><button class="knopf" data-stapel="${nurZurueck[0]}">${nurZurueck[1]}</button></div></div>`
    : `<div class="st-kopf"><b>${n} ausgewählt</b>
        <button class="link" data-stapel="alle">Alle ${anzahl(zustand.modelle.length)} auswählen</button>
        <button class="st-zu" data-stapel="keine" title="Auswahl aufheben (Esc)" aria-label="Auswahl aufheben">✕</button></div>
      <div class="st-aktionen">
        <div class="st-gruppe" role="group" aria-label="Zuordnen">
          <button class="knopf waehl" data-stapel="tag" aria-haspopup="listbox">＃ Tag</button>
          <button class="knopf waehl" data-stapel="material" aria-haspopup="listbox">◍ Material</button>
          <button class="knopf waehl" data-stapel="sammlung" aria-haspopup="listbox">▤ Sammlung</button>
          <button class="knopf waehl" data-stapel="baugruppe" aria-haspopup="listbox">🧩 Baugruppe</button>
        </div>
        <div class="st-gruppe" role="group" aria-label="Markieren">
          <button class="knopf" data-stapel="favorit" title="Als Favorit markieren">♥ Favorit</button>
          <button class="knopf" data-stapel="entwurf" title="Als Entwurf markieren — oder, wenn sie es schon sind, nicht mehr">✎ Entwurf</button>
          <button class="knopf" data-stapel="gedruckt" title="Als gedruckt markieren">✓ Gedruckt</button>
          <button class="knopf" data-ab-phase="2" data-stapel="warteschlange">☰ Warteschlange</button>
        </div>
        <div class="st-gruppe" role="group" aria-label="Dateien">
          <button class="knopf" data-stapel="verschieben">Verschieben …</button>
          <button class="knopf" data-stapel="ins-archiv" title="Ruhen lassen: nicht mehr in Liste und Suche, mit allem, was daran hängt">🗄 Archiv</button>
          <button class="knopf gefahr" data-stapel="loeschen">Löschen …</button>
        </div>
      </div>`);
}

// Datei fehlt: drei Wege, wie bei Manyfold „delete it, or find where it went“ — und dazu „behalten“, wenn sie absichtlich weg ist.
function fehltTeil(m) {
  const zuletzt = m.zuletzt ? `<div class="dim">Lag zuletzt in <code>${esc(m.zuletzt)}</code></div>` : "";
  const suchen = `<button class="knopf" id="datei-suchen">Suchen …</button>`;
  if (m.ohne_datei) {
    return `<div class="fehlt-teil ruhig"><p><b>Ohne Datei behalten.</b> Tags, Drucke und Bilder bleiben. Kommt die Datei zurück, ist sie
      wieder verbunden.</p>${zuletzt}<div class="knoepfe-zeile">${suchen}<button class="knopf" id="ohne-datei-aus">Wieder als fehlend zeigen</button></div></div>`;
  }
  return `<div class="fehlt-teil"><p><b>⚠ Datei fehlt.</b> Sie liegt an keinem bekannten Ort mehr: gelöscht, ausserhalb der Ordner von
    PartAtlas verschoben oder auf einem Laufwerk, das gerade fehlt. Tags, Drucke und Bilder sind noch da.</p>${zuletzt}
    <div class="knoepfe-zeile"><button class="knopf akzent" id="ins-archiv" title="Ruht mit allem, was daran hängt; kommt die Datei wieder, ist das Modell von selbst zurück">Ins Archiv</button>
      <button class="knopf" id="ohne-datei">Behalten</button>${suchen}
      <button class="knopf gefahr" id="fehlt-entfernen">Löschen …</button></div></div>`;
}

// Einen Ordner zeigen; PartAtlas prüft, ob fehlende Dateien darin liegen (gleicher Inhalt), auch die anderer Modelle.
async function dateiSuchen() {
  let pfad;
  try { pfad = await ordnerAuswahl(); } catch (e) { return toast(e.message); }
  if (!pfad) return;
  let r;
  try { r = await api("/api/fehlende/suchen", { method: "POST", body: { pfad } }); } catch (e) { return toast(e.message); }
  const n = r.treffer.length;
  if (!n) {
    return dialog(`<h2>Nicht gefunden</h2><p>In <code>${esc(r.pfad)}</code> liegt keine der fehlenden Dateien.</p>
      <p class="dim">Erkannt wird nur dieselbe Datei. Eine geänderte Fassung erkennt PartAtlas nicht von selbst — sie kommt beim Einlesen als
      neues Modell.${r.vollstaendig ? "" : " Der Ordner ist sehr gross; durchsucht wurde nur ein Teil."}</p>
      <div class="knoepfe"><button class="knopf akzent" value="ok">OK</button></div>`);
  }
  const liste = `<ul>${r.treffer.slice(0, 8).map((t) => `<li>${esc(t.name)} <span class="dim">· ${esc(t.pfad)}</span></li>`).join("")}${n > 8 ? `<li>… und ${n - 8} weitere</li>` : ""}</ul>`;
  if (r.wurzel) return toast(`${n} ${n === 1 ? "Datei" : "Dateien"} gefunden — wird verbunden.`);
  const a = await dialog(`<h2>${n} ${n === 1 ? "fehlende Datei" : "fehlende Dateien"} gefunden</h2>${liste}
    <p>Der Ordner gehört noch nicht zu PartAtlas. Fügst du ihn hinzu, sind sie wieder verbunden, mit Tags, Drucken und Bildern.</p>
    <p class="dim">Alle anderen Modelle in diesem Ordner kommen dabei ebenfalls zu PartAtlas.</p>
    <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf akzent" value="ja">Ordner hinzufügen</button></div>`);
  if (a !== "ja") return;
  try { einlesenGestartet((await api("/api/wurzeln", { method: "POST", body: { pfad: r.pfad } })).lauf); }
  catch (e) { toast(e.message); }
}

// Vorgesehen setzt der Anwender (entfernbar); aus der Datei kommt aus den
// Slicer-Daten der 3MF und bleibt, solange die Datei es sagt.
function materialTeil(m, alle) {
  const h = m.material_herkunft || { vorgesehen: [], aus_datei: [] };
  const frei = alle.filter((x) => !h.vorgesehen.includes(x));
  return `<div class="i-gruppe"><span class="i-label" title="Vorgesehen legst du fest; „aus 3MF“ steht in der Datei">Material</span>
    <div class="i-material">${h.vorgesehen.map((x) => `<span class="chip aktiv" title="vorgesehen">${esc(x)}<button data-material-weg="${esc(x)}" title="entfernen">×</button></span>`).join("")}
      ${h.aus_datei.map((x) => `<span class="chip" title="aus den Slicer-Daten der Datei">${esc(x)} <small>aus 3MF</small></span>`).join("")}
      <select class="knopf klein" id="material-dazu"><option value="">＋ Material …</option>${frei.map((x) => `<option>${esc(x)}</option>`).join("")}
        <option value="__neu">Neues Material …</option></select></div></div>`;
}

async function materialFrage(titel) {
  const a = await dialog(`<h2>${titel}</h2><input type="text" id="s-name" placeholder="z. B. PETG, Holz-PLA">
    <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf akzent" value="ja">Setzen</button></div>`);
  return a === "ja" ? $("#s-name").value.trim() : "";
}

async function stapel(aktion, wert, modelle = [...zustand.auswahl]) {
  try {
    const r = await api("/api/stapel", { method: "POST", body: { aktion, modelle, wert } });
    const was = { loeschen: "entfernt", wiederherstellen: "wiederhergestellt" }[aktion] || "erledigt";
    const n = modelle.length - r.fehler.length;
    const wer = aktion in { loeschen: 1, wiederherstellen: 1 } ? ` ${n === 1 ? "Modell" : "Modelle"}` : "";
    if (r.fehler.length) toast(`${anzahl(n)}${wer} ${was}, ${anzahl(r.fehler.length)} nicht: ${r.fehler[0].fehler}`);
    else toast(`${anzahl(n)}${wer} ${was}.`);
  } catch (e) { toast(e.message); }
}

async function stapelAktion(aktion, modelle = [...zustand.auswahl], anker = null) {
  switch (aktion) {
    case "tag": case "material": case "sammlung": case "baugruppe": return zuordnenOeffnen(aktion, modelle, anker);
    case "alle": zustand.modelle.forEach((m) => zustand.auswahl.add(m.id)); zeichneStapel(); return raster.zeichne();
    case "keine": zustand.auswahl.clear(); zeichneStapel(); return raster.zeichne();
    case "warteschlange": return stapel("warteschlange", null, modelle);
    case "gedruckt": return stapel("gedruckt", true, modelle);
    case "favorit": return stapel("favorit", true, modelle);
    // Sind schon alle Entwurf, nimmt derselbe Knopf es zurück.
    case "entwurf": return stapel("entwurf", !modelle.every((x) => zustand.modelle.find((m) => m.id === x)?.entwurf), modelle);
    case "verschieben": {
      const ziel = await ordnerWahl(`${modelle.length} Modelle verschieben`, "Die Dateien werden auf der Platte verschoben. Nichts wird überschrieben.");
      if (ziel) { await stapel("verschieben", ziel, modelle); }
      return;
    }
    case "loeschen": return loeschenViele(modelle);
    case "ins-archiv": case "aus-archiv":
      await stapel("archiv", aktion === "ins-archiv", modelle);
      toast(aktion === "ins-archiv" ? `${modelle.length} ${modelle.length === 1 ? "Modell" : "Modelle"} im Archiv.` : "Zurück in PartAtlas.");
      zustand.auswahl.clear();
      return;
    case "wiederherstellen":
      await stapel("wiederherstellen", null, modelle);     // eine Anfrage für alle, nicht eine je Modell
      zustand.auswahl.clear();
      return;
  }
}

// Die Leiste über der Liste. Im Papierkorb: was drin liegt und die entfernten Ordner mit „Wieder hinzufügen“. Ohne eingetragenen Ordner, aber
// mit Modellen im Katalog: was los ist und wie es zurückgeht. Einen „Papierkorb leeren“ gibt es bewusst nicht: er räumte per Müllsammler alles
// Gelöschte auf einmal ab (auch entfernte Ordner, Baugruppen, Drucke) und liesse sich nicht rückgängig machen. Endgültig entfernt wird nur
// einzeln (endgueltigEntfernen).
// Was ausser Modellen im Papierkorb liegt (papierkorb.py): je Art eine aufklappbare Gruppe. Zu, solange man sie nicht öffnet — bei
// hunderten gelöschten Tags verdrängte die Liste sonst die Modelle.
const KORB_ARTEN = [["sammlung", "▤", "Sammlungen"], ["baugruppe", "🧩", "Baugruppen"], ["druck", "🖨", "Drucke"], ["tag", "＃", "Tags"],
                    ["kaufteil", "⚙", "Eigene Kaufteile"]];
async function ladeKorbWeitere() {
  const nr = ladeKorbWeitere.nr = (ladeKorbWeitere.nr || 0) + 1;
  let d = null;
  try { d = await api("/api/papierkorb/weitere"); } catch { /* älterer Server: nur Modelle */ }
  if (nr !== ladeKorbWeitere.nr) return;
  zustand.korbWeitere = d;
  if (zustand.ansicht === "papierkorb") { zeichneHinweisLeiste(); zeichneLeer(); }
}
function korbWeitereZeilen() {
  const d = zustand.korbWeitere || {};
  zustand.korbOffen ||= new Set();
  const wann = (iso) => iso ? new Date(iso).toLocaleDateString("de-DE", { day: "numeric", month: "short", year: "numeric" }) : "";
  return KORB_ARTEN.filter(([art]) => d[art]?.length).map(([art, sym, titel]) => {
    const l = d[art];
    return `<details class="pk-gruppe" data-korb-gruppe="${art}" ${zustand.korbOffen.has(art) ? "open" : ""}>
      <summary><span>${sym} ${titel} <em>${l.length}</em></span>${l.length > 1 ? `<button class="knopf klein" data-korb-alle="${art}">Alle wiederherstellen</button>` : ""}</summary>
      ${l.slice(0, 200).map((x) => `<div class="pk-eintrag"><span class="pk-name" title="${esc(x.name || "")}">${esc(x.name || "–")}</span>
        <span class="dim">${esc(x.info || "")}</span><span class="dim">gelöscht ${wann(x.geloescht)}</span>
        <button class="knopf klein" data-korb-zurueck="${art}" data-id="${esc(x.id)}">Wiederherstellen</button></div>`).join("")}
      ${l.length > 200 ? `<div class="dim pk-eintrag">… und ${l.length - 200} weitere</div>` : ""}
    </details>`;
  });
}
document.addEventListener("toggle", (e) => {
  const g = e.target.closest?.("[data-korb-gruppe]");
  if (g) g.open ? zustand.korbOffen.add(g.dataset.korbGruppe) : zustand.korbOffen.delete(g.dataset.korbGruppe);
}, true);
document.addEventListener("click", async (e) => {
  const eins = e.target.closest?.("[data-korb-zurueck]"), alle = e.target.closest?.("[data-korb-alle]");
  if (!eins && !alle) return;
  e.preventDefault();
  const art = (eins || alle).dataset.korbZurueck || alle.dataset.korbAlle;
  const ids = eins ? [eins.dataset.id] : (zustand.korbWeitere?.[art] || []).map((x) => x.id);
  let n = 0;
  for (const id of ids) {
    try { await api("/api/papierkorb/wiederherstellen", { method: "POST", body: { art, id } }); n++; } catch (err) { toast(err.message); break; }
  }
  if (n) toast(n === 1 ? "Wiederhergestellt." : `${n} wiederhergestellt.`);
  await ladeSeite();
  if (typeof ladeBaugruppenLeiste === "function") ladeBaugruppenLeiste();
});

// Jede Ansicht unter Bereinigen sagt oben, was man sieht und was die Aktionen tun — ob etwas verloren geht, soll man nicht raten müssen.
// Papierkorb und Datei fehlt haben eigene Zeilen (mit Knöpfen), Vorschläge eine eigene Fläche (aufraeumen.js).
const BEREINIGEN_TEXT = {
  duplikate: (n) => `⧉ ${anzahl(n)} ${n === 1 ? "Modell liegt" : "Modelle liegen"} mit gleichem Inhalt an mehreren Orten. Jedes ist
    <i>ein</i> Modell: Tags, Drucke und Baugruppen gelten für alle Kopien. Die Orte stehen im Inspektor unter <b>Datei</b>, mit 📂 zum
    Ordner. Eine überzählige Kopie löschst du im Dateimanager — das Modell bleibt mit den übrigen, nichts geht verloren.`,
  unlesbar: (n) => `✕ ${anzahl(n)} ${n === 1 ? "Datei konnte" : "Dateien konnte"} PartAtlas nicht lesen — beschädigt, unvollständig
    heruntergeladen oder in einer Form, die es nicht kennt. Sie stehen in PartAtlas, aber ohne Masse und Vorschaubild; den Grund nennt der
    Inspektor. <b>Was hilft:</b> im Programm öffnen und am selben Ort neu speichern — beim nächsten Einlesen liest PartAtlas sie neu, das
    Modell bleibt dasselbe. Nicht mehr gebraucht: Rechtsklick › Ins Archiv oder Löschen.`,
  archiv: (n) => `🗄 ${anzahl(n)} ${n === 1 ? "Modell ruht" : "Modelle ruhen"} im Archiv: nicht in Liste, Suche, Zählern und Sammlungen,
    aber mit allem, was daran hängt — Drucke, Baugruppen, Tags, Anhänge. <b>Zurückholen</b> (Rechtsklick oder im Inspektor) stellt ein
    Modell wieder zu PartAtlas. Kam es ins Archiv, weil seine Datei fehlte, kehrt es von selbst zurück, sobald die Datei wieder auftaucht.`,
};

function zeichneHinweisLeiste() {
  const entf = zustand.entfernteWurzeln || [];
  const zeilen = [];
  if (zustand.ansicht === "papierkorb") {
    const n = zustand.modelle.length;
    zeilen.push(`<div class="pk-zeile"><span>🗑 ${n ? `${n.toLocaleString("de-DE")} ${n === 1 ? "Modell" : "Modelle"}` : "Keine Modelle"} im Papierkorb. Er wird nie von selbst geleert; „Wiederherstellen“ holt ein Modell zurück, „Endgültig entfernen“ nimmt eines für immer heraus.</span></div>`);
    zeilen.push(...korbWeitereZeilen());
    for (const w of entf) {
      zeilen.push(`<div class="pk-zeile"><span>📁 Entfernter Ordner <b>${esc(w.name || "")}</b> <code>${esc(w.pfad || "")}</code>${w.modelle ? ` · ${w.modelle.toLocaleString("de-DE")} Modelle` : ""}${w.vorhanden ? "" : " · liegt dort nicht mehr"}</span>
        ${w.vorhanden ? `<button class="knopf klein" data-wurzel-zurueck="${esc(w.id)}">Wieder hinzufügen</button>` : ""}</div>`);
    }
  } else if (zustand.ansicht === "fehlt" && zustand.modelle.length) {
    const n = zustand.modelle.length;
    zeilen.push(`<div class="pk-zeile"><span>⚠ ${anzahl(n)} ${n === 1 ? "Modell, dessen Datei" : "Modelle, deren Datei"} nicht mehr gefunden
      ${n === 1 ? "wird" : "werden"}. <b>Ins Archiv:</b> das Modell ruht und kommt von selbst zurück, sobald die Datei wieder auftaucht.
      <b>Behalten:</b> es bleibt ohne Datei in PartAtlas. <b>Löschen:</b> in den Papierkorb, von dort zurückholbar.</span>
      <button class="knopf klein akzent" data-fehlende-entscheiden>Entscheiden …</button></div>`);
  } else if (BEREINIGEN_TEXT[zustand.ansicht] && zustand.modelle.length) {
    zeilen.push(`<div class="pk-zeile"><span>${BEREINIGEN_TEXT[zustand.ansicht](zustand.modelle.length)}</span></div>`);
  } else if (zustand.hatWurzeln === false && zustand.katalogLeer === false) {
    zeilen.push(`<div class="pk-zeile"><span>Es ist kein Ordner mehr eingetragen. Die Modelle bleiben in PartAtlas, samt Tags und Drucken, und warten auf ihre Dateien.${entf.length ? " Entfernte Ordner holst du im Papierkorb (🗑 links) zurück." : ""}</span>
      <button class="knopf klein" id="wurzel-neu-4">Ordner hinzufügen …</button></div>`);
  }
  $("#pk-leiste").hidden = !zeilen.length;
  $("#pk-leiste").innerHTML = zeilen.join("");
}
document.addEventListener("click", async (e) => {
  const zurueck = e.target.closest("[data-wurzel-zurueck]");
  if (zurueck) {
    try {
      const r = await api(`/api/wurzeln/${encodeURIComponent(zurueck.dataset.wurzelZurueck)}/wiederherstellen`, { method: "POST" });
      einlesenGestartet(r.lauf);
      await ladeSeite();
      neuLaden();
    } catch (err) { toast(err.message); }
  }
  if (e.target.closest("#wurzel-neu-4")) wurzelNeu();
  const ort = e.target.closest("[data-ort-zeigen]");
  if (ort && zustand.angezeigt) {
    try { await api(`/api/modelle/${encodeURIComponent(zustand.angezeigt)}/im_ordner`, { method: "POST", body: { pfad: ort.dataset.ortZeigen } }); }
    catch (err) { toast(err.message); }
  }
});


async function loeschenViele(modelle) {
  const stelle = Math.min(...modelle.map((id) => zustand.idIndex.get(id) ?? Infinity));
  if (await loeschDialog(modelle, `${modelle.length} Modelle aus PartAtlas entfernen?`)) {
    zustand.auswahl.clear();
    await naechstesWaehlen(Number.isFinite(stelle) ? stelle : null);
  }
}

// ---------------------------------------------------------------- Ordner wählen, Archive

async function ordnerWahl(titel, hinweis, vorwahl = "", ohne = null) {
  // `ohne`: ein Ordner, der verschoben wird — er selbst und seine Unterordner sind kein Ziel.
  const liste = (await api("/api/verzeichnisse")).filter((v) => !ohne || (v.id !== ohne && !v.id.startsWith(ohne + "/")));
  const a = await dialog(`<h2>${esc(titel)}</h2><p class="dim">${esc(hinweis)}</p>
    <select id="ordner-ziel">${liste.map((v) => `<option value="${esc(v.id)}" ${v.id === vorwahl ? "selected" : ""}>${esc(v.name)}${v.pfad ? " / " + esc(v.pfad) : ""}</option>`).join("")}</select>
    <label>Neuer Unterordner darin: <input type="text" id="ordner-neu" placeholder="optional"></label>
    <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf akzent" value="ja">OK</button></div>`);
  if (a !== "ja") return null;
  let ziel = $("#ordner-ziel").value;
  const neuName = $("#ordner-neu").value.trim();
  if (neuName) {
    try { ziel = (await api("/api/verzeichnisse", { method: "POST", body: { eltern: ziel, name: neuName } })).id; }
    catch (e) { toast(e.message); return null; }
  }
  return ziel;
}

async function archiveEntpacken() {
  $("#import-menu").hidden = true;
  const liste = await api("/api/archive");
  if (!liste.length) return toast("Keine Archive in den Ordnern.");
  const a = await dialog(`<h2>Archive entpacken</h2><p class="dim">Jedes in einen Unterordner daneben. Heraus kommen nur Modelle, G-Code, Bilder und Texte — nie Programme.</p>
    ${sammelKopf("archive")}
    ${liste.map((x, i) => `<label><input type="checkbox" data-archiv="${esc(x.id)}" data-sammel-von="archive" ${i < 50 ? "checked" : ""}> ${esc(x.id.split("/").slice(1).join("/"))} <span class="dim">${zahl(x.groesse / 1048576, 1)} MB</span></label>`).join("")}
    <p class="dim">Das Archiv selbst bleibt unverändert liegen.</p>
    <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf akzent" value="ja">Entpacken</button></div>`);
  if (a !== "ja") return;
  const gewaehlt = [...document.querySelectorAll("[data-archiv]:checked")].map((x) => x.dataset.archiv);
  let n = 0, lauf = null;
  for (const id of gewaehlt) {
    try { const r = await api("/api/archive/entpacken", { method: "POST", body: { id } }); n += r.entpackt; lauf = r.lauf; }
    catch (e) { toast(`${id}: ${e.message}`); }
  }
  einlesenGestartet(lauf);
}

// ---------------------------------------------------------------- Inspektor

// `live`: aus einer Live-Meldung, nicht vom Anwender. Dann wird nicht neu
// gezeichnet, solange er im Inspektor tippt — sonst ersetzte das neue Feld
// seine halbe Eingabe. Beim Verlassen des Feldes wird es nachgeholt.
async function waehle(id, live = false) {
  zustand.gewaehlt = id;
  raster.zeichne();
  if (!id && zustand.baugruppe && typeof zeigeBgUebersicht === "function") return zeigeBgUebersicht();
  if (!id) { zustand.angezeigt = null; if (dreiDModul) (await dreiD()).schliessen(); $("#inspektor").innerHTML = `<p class="hinweis">Wähle ein Modell aus, um Details, Vorschau und Tags zu sehen.</p>`; return; }
  const [m, prog, materialien] = await Promise.all([api(`/api/modelle/${id}`), ladeProgramme(), api("/api/materialien")]);
  if (zustand.gewaehlt !== id) return;
  if (live && zustand.angezeigt === id && imInspektorAmTippen()) { zustand.nachholen = true; return; }
  const papierkorb = m.papierkorb;
  const zeile = ([a, b]) => `<div class="zeile"><span>${a}</span><span>${b}</span></div>`;
  // Gewicht, Zeit, Filament: vom Referenzdruck, sonst aus der Datei (KONZEPT §4.6).
  const rw = m.ref_werte;
  const zeit = rw?.dauer_s || m.platten.reduce((t, p) => t + (p.zeit_s || 0), 0);
  const zeitQuelle = rw?.dauer_s ? "Referenzdruck" : "Slicer";
  const drucken = [
    ["Grösse", esc(masse(m.masse) || "–")],
    ["Gewicht", m.gewicht_g ? esc(zahl(m.gewicht_g, 1)) + ` g <small class="dim">${m.gewicht_herkunft === "druck" ? "Referenzdruck" : "aus Slicer"}</small>` : "–"],
    ...(m.verbrauch_fehlt ? [["Verbrauch", `<small class="dim" title="Öffne die Datei im Slicer, slice sie und speichere sie als geslictes 3MF (Projekt mit G-Code exportieren). Danach liest partAtlas sie neu ein.">Kein Verbrauch angegeben — die Datei enthält keine Slicer-Daten. Im Slicer öffnen, slicen und als geslictes 3MF speichern, dann neu einlesen.</small>`]] : []),
    ...(zeit ? [["Druckzeit", esc(dauer(zeit)) + ` <small class="dim">${zeitQuelle}</small>`]] : []),
    ...(m.platten.length > 1 ? [["Druckplatten", m.platten.length]] : []),
  ];
  // „Reicht das Filament?“ (lager.py): je Filament des geslicten Projekts, ob eine Spule aus dem Lager reicht — wie im 3MF Katalog, ohne etwas abzubuchen.
function reichtTeil(m) {
  if (!m.reicht) return "";
  const spule = (s) => `${esc([s.hersteller, s.farbname].filter(Boolean).join(" ") || s.material)} · Rest ${zahl(s.rest_g, 0)} g${s.ort ? ` · ${esc(s.ort)}` : ""}`;
  const zeilen = m.reicht.filamente.map((f) => {
    const detail = f.status === "reicht" ? `Spule: ${spule(f.spulen[0])}`
      : f.status === "wechsel" ? `Spulenwechsel nötig: ${f.spulen.map((s) => `${zahl(s.nimmt_g, 1)} g von ${spule(s)}`).join(" + ")}`
      : f.status === "reicht_nicht" ? `Es fehlen ${zahl(f.fehlt_g, 1)} g${f.spulen.length ? ` (vorhanden: ${f.spulen.map(spule).join(" + ")})` : ""}`
      : esc(f.grund || "");
    return `<div class="rf-zeile"><span class="farbpunkt" style="background:${esc(f.farbe || "transparent")}"></span><b>${esc(f.typ || "?")}</b> ${zahl(f.bedarf_g, 1)} g
      <span class="rf-marke ${f.status}">${REICHT_TEXT[f.status]}</span><span class="dim rf-detail">${detail}</span></div>`;
  }).join("");
  const kosten = r_ => r_.kosten != null ? `<div class="rf-kosten">Materialkosten ca. ${lgEuro(r_.kosten)}${r_.kosten_vollstaendig ? "" : " (ohne die Filamente ohne Spule oder Preis)"}</div>` : "";
  return `<div class="i-titel">REICHT DAS FILAMENT?</div><div class="i-karte rf">${zeilen}${kosten(m.reicht)}
    <div class="rf-fuss dim">Gleiches Material und ähnliche Farbe, über alle Platten. Es wird nichts abgebucht. <button type="button" class="knopf-text" id="zum-lager">Zum Lager</button></div></div>`;
}

const filamentZeile = (name, liste) => `<div class="zeile"><span>${name}</span><span>${liste.map((f) =>
    `<span class="farbpunkt" style="background:${esc(f.farbe || "transparent")}"></span>${esc(f.typ || "?")} ${zahl(f.g, 1)} g`).join("<br>")}</span></div>`;
  const platten = rw?.filament?.length ? filamentZeile("Filament", rw.filament)
    : m.platten.map((p) => filamentZeile(m.platten.length > 1 ? `Platte ${p.nr}` : "Filament", p.filamente)).join("");
  const details = [
    ["Volumen", m.volumen_cm3 != null ? esc(zahl(m.volumen_cm3)) + " cm³" : "–"],
    ["Objekte", m.objekte ?? "–"],
    ["Dreiecke", m.dreiecke != null ? esc(zahl(m.dreiecke, 0)) : "–"],
    ["Ersteller", esc(m.designer || "–")],
    ["Dateigrösse", m.groesse ? esc(zahl(m.groesse / 1024, 0)) + " KB" : "–"],
    ["Geändert", (() => { const t = Math.max(0, ...(m.orte || []).map((o) => o.mtime_jetzt || o.mtime || 0)); return t ? esc(datumZeit(t)) : "–"; })()],
    ["Eingelesen", m.eingelesen ? new Date(m.eingelesen).toLocaleDateString("de-DE") : "–"],
  ];
  // Je Ort 📂 zum Ordner: bei gleicher Datei an mehreren Orten der Weg, eine Kopie im Dateimanager zu löschen.
  const orte = (papierkorb ? m.papierkorb_ablage : m.orte).map((o) => papierkorb || m.fehlt || !o.absolut ? `<div class="ort">${esc(o.absolut || o.pfad)}</div>`
    : `<button class="ort ort-zeigen" data-ort-zeigen="${esc(o.absolut)}" title="Im Ordner zeigen">📂 ${esc(o.absolut)}</button>`).join("") || '<div class="dim">–</div>';
  const quelle = `<div class="zeile quelle"><span>Quelle</span><span>${m.quelle_url
    ? `<a href="${esc(m.quelle_url)}" target="_blank" rel="noopener noreferrer">${esc(m.quelle_url.replace(/^https?:\/\//, "").slice(0, 32))}…</a>` : "–"}
    ${papierkorb ? "" : `<button class="knopf" id="quelle-aendern" title="Quelle ändern">✎</button>`}</span></div>`;
  // Dasselbe Modell neu gezeichnet (Tag dazu, Live-Meldung): die Galerie
  // bleibt stehen, samt 3D-Ansicht — ausser es kam ein Bild dazu oder weg.
  const sig = JSON.stringify([m.papierkorb, m.ansichten.map((a) => a.url)]);
  const alteGalerie = zustand.angezeigt === id && $("#i-galerie")?.dataset.sig === sig ? $("#i-galerie") : null;
  // Eine Live-Meldung zeichnet den Inspektor neu; ein offenes Menü bleibt offen.
  const menuOffen = zustand.angezeigt === id && $("#mehr-menu") && !$("#mehr-menu").hidden;
  const reiter = papierkorb ? "datei" : ["uebersicht", "verwendet", "drucke", "varianten", "slicer", "datei"].includes(localStorageLesen("reiter")) ? localStorageLesen("reiter") : "uebersicht";
  const reiterKopf = papierkorb ? "" : `<div class="i-reiter" role="tablist">
      <button role="tab" data-reiter="uebersicht">Übersicht</button>
      <button role="tab" data-reiter="verwendet">Verwendet${(m.baugruppen || []).length + m.sammlungen.length ? ` <span class="d-zahl">${(m.baugruppen || []).length + m.sammlungen.length}</span>` : ""}</button>
      <button role="tab" data-reiter="drucke">Drucke${m.drucke_n ? ` <span class="d-zahl">${m.drucke_n}</span>` : ""}</button>
      <button role="tab" data-reiter="varianten" title="Dasselbe Teil in anderen Formaten">Varianten${m.varianten?.length ? ` <span class="d-zahl">${m.varianten.length}</span>` : ""}</button>
      ${m.format === "3mf" ? `<button role="tab" data-reiter="slicer" title="Einstellungen des Slicers, aus dem 3MF-Projekt gelesen">Slicer</button>` : ""}
      <button role="tab" data-reiter="datei">Datei</button></div>`;
  $("#inspektor").innerHTML = `
    <div class="i-fix">
      ${zustand.baugruppe ? `<button class="zurueck" id="bg-zurueck">← Baugruppe</button>` : ""}
      <div class="i-kopfzeile">
        <div class="i-name" title="${esc(m.name + (endung[m.format] || ""))}">${esc(m.name)}<span class="dim">${esc(endung[m.format] || "")}</span></div>
        ${papierkorb ? "" : `<div class="i-aktionen">${m.fehlt || m.fehler ? "" : programmKnoepfe(m, prog)}
          <div class="mehr"><button type="button" class="hv-btn" id="mehr-knopf" title="Weitere Aktionen" aria-label="Weitere Aktionen">⋯</button>
          <div class="menu" id="mehr-menu" hidden>
            ${m.fehlt || m.fehler ? "" : `${oeffnenMitEintraege(m, prog)}<hr>`}
            <button id="umbenennen">Umbenennen <kbd>F2</kbd></button>
            <button id="verschieben">In anderen Ordner verschieben …</button>
            <button id="gal-plus-menu">Bild hinzufügen …</button>
            <hr><button id="loeschen" class="gefahr">Löschen …</button>
          </div></div></div>`}
      </div>
      ${m.archiv ? `<div class="archiv-band"><span><b>Im Archiv</b> seit ${esc(datumDe(m.archiv.slice(0, 10)))} — es ruht, mit allem, was daran hängt.</span>
        <button class="knopf" id="aus-archiv">Zurückholen</button></div>` : ""}
      ${papierkorb ? `<div class="i-haupt"><button class="knopf akzent" id="wiederherstellen">Wiederherstellen</button>
        <button class="knopf gefahr" id="endgueltig">Endgültig entfernen …</button></div>` : ""}
      ${reiterKopf}
      ${/* Das Vorschaubild unter den Reitern und nur in der Übersicht (CSS): die anderen Reiter bekommen den Platz (Capacities
           „Inspektorfenster: Reiter ganz oben“) — dort wird später mehr aus den 3MF-Dateien stehen. */ ""}
      <div class="galerie" id="i-galerie" data-sig="${esc(sig)}"></div>
      <div class="i-griff" title="Höhe der Vorschau ziehen (Doppelklick: zurücksetzen)"></div>
    </div>
    ${m.vorschau_fehler ? `<p class="fehler">Das neue Vorschaubild ließ sich nicht berechnen (${esc(m.vorschau_fehler)}) — das alte bleibt.</p>` : ""}
    ${m.fehler_text ? `<p class="fehler">Unlesbar: ${esc(m.fehler_text)}</p>` : ""}
    ${m.fehlt ? fehltTeil(m) : ""}

    <div class="i-tafel" data-reiter="uebersicht">
    ${papierkorb ? "" : `<div class="i-schalter">
        <button class="schalter ${m.warteschlange != null ? "an" : ""}" data-ab-phase="2" id="ws-knopf" title="${m.warteschlange != null ? "Aus der Warteschlange nehmen" : "Zum Drucken vormerken"}">☰ ${m.warteschlange != null ? `Warteschlange · Platz ${m.warteschlange + 1}` : "In Warteschlange"}</button>
        <button class="schalter ${m.gedruckt ? "an" : ""}" id="gedruckt" title="${m.drucke_n ? "Zu den Drucken" : "Als gedruckt markieren"}">${m.drucke_n ? `✓ ${m.drucke_n}× gedruckt` : "○ Noch nicht gedruckt"}</button>
        <button class="schalter ${m.favorit ? "an" : ""}" id="favorit" title="Favorit">♥</button>
        <button class="schalter ${m.entwurf ? "an" : ""}" id="entwurf" title="${m.entwurf ? "Kein Entwurf mehr" : "Als Entwurf markieren — ausblendbar, nicht in neuen Baugruppen"}">✎ Entwurf</button>
      </div>`}
    <div class="i-titel">ZUM DRUCKEN</div>
    <div class="i-karte">${drucken.map(zeile).join("")}${platten}</div>
    ${papierkorb ? "" : reichtTeil(m)}
    ${papierkorb ? "" : materialTeil(m, materialien)}
    ${papierkorb ? "" : `<div class="i-titel">ORDNEN</div>
    <div class="i-gruppe"><span class="i-label">Tags</span>
      <div class="i-tags">${m.tags.map((t) => `<span class="chip">#${esc(t)}<button data-tag-weg="${esc(t)}" title="entfernen">×</button></span>`).join("")}
        <input id="tag-neu" placeholder="＋ Tag" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="tag-vorschlaege" aria-label="Tag hinzufügen"></div></div>
    <div class="i-gruppe"><span class="i-label">Baugruppen</span>
      <div class="i-sammlungen">${(m.baugruppen || []).map((b) => `<button class="chip" data-baugruppe="${esc(b.id)}">🧩 ${esc(b.name)} · ${b.menge}×</button>`).join("")}
        <button class="knopf klein" id="zu-baugruppe">＋ Baugruppe …</button></div></div>
    <div class="i-gruppe"><span class="i-label">Sammlungen</span>
      <div class="i-sammlungen">${m.sammlungen.map((x) => `<span class="chip">${esc(x.name)}<button data-sammlung-weg="${esc(x.id)}" title="aus der Sammlung">×</button></span>`).join("")}
        <select class="knopf klein" id="sammlung-dazu"><option value="">＋ Sammlung …</option>${zustand.sammlungen
          .filter((x) => !m.sammlungen.some((y) => y.id === x.id)).map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("")}
          <option value="__neu">Neue Sammlung …</option></select></div></div>`}
    ${papierkorb ? "" : `<div class="i-titel">NOTIZ</div>
      <div class="notiz-feld"><textarea data-notiz="modell:${esc(m.id)}" data-gespeichert="${esc(m.notiz || "")}" rows="2"
        placeholder="z. B. braucht die 0.6er Düse · Fassung für den Bambu">${esc(m.notiz || "")}</textarea><span class="notiz-stand dim"></span></div>
      <div class="i-titel">ANHÄNGE</div>
      ${anhaengeHtml("modell", m.id, m.anhaenge || [], { leerText: "Zeichnungen, Anleitungen, Datenblätter — als Kopie im Bestand." })}`}
    </div>

    ${papierkorb ? "" : `<div class="i-tafel" data-reiter="verwendet">${verwendetTafel(m)}</div>`}
    ${papierkorb ? "" : `<div class="i-tafel" data-reiter="drucke">${druckeTafel(m)}</div>`}
    ${papierkorb ? "" : `<div class="i-tafel" data-reiter="varianten">${variantenTafel(m)}</div>`}
    ${papierkorb || m.format !== "3mf" ? "" : `<div class="i-tafel" data-reiter="slicer" data-slicer-fuer="${esc(m.id)}"><p class="dim">…</p></div>`}

    <div class="i-tafel" data-reiter="datei">
      <div class="i-titel">MODELLDATEN</div>
      <div class="i-karte">${details.map(zeile).join("")}${quelle}</div>
      ${papierkorb ? "" : cadZeile(m)}
      <div class="i-label">${papierkorb ? "Lag zuletzt in" : "Ort" + (m.orte.length > 1 ? `e (${m.orte.length})` : "")}</div>
      ${orte}
    </div>`;
  // „Slicer“ gibt es nur bei 3MF: bei einem anderen Format die Übersicht, gemerkt bleibt „Slicer“ für das nächste 3MF.
  $("#inspektor").dataset.reiter = reiter === "slicer" && m.format !== "3mf" ? "uebersicht" : reiter;
  $("#inspektor").classList.toggle("mit-reitern", !papierkorb);
  $("#inspektor").dataset.id = id;
  if ($("#inspektor").dataset.reiter === "slicer") slicerTafelLaden();
  if (menuOffen) $("#mehr-menu").hidden = false;
  if (alteGalerie) { $("#i-galerie").replaceWith(alteGalerie); return; }
  zustand.angezeigt = id;
  zeigeGalerie(m);
}

// ---------------------------------------------------------------- Drucke
//
// Ein Druck ist ein einzelnes Mal, dass das Modell auf dem Drucker lag: mit
// Gewicht, Dauer, Filament, Foto, Ergebnis, Notiz. „Gedruckt“ und der
// Zähler folgen daraus (KONZEPT §4.6). Ein Druck kann an mehreren Modellen
// hängen — eine Platte mit drei Teilen —, dann steht „zusammen mit …“ dabei.

const ERGEBNIS = { gut: ["✓ Gut", "gut"], fehler: ["⚠ Mit Fehlern", "fehler"], abgebrochen: ["✕ Abgebrochen", "abbruch"],
  offen: ["○ Noch nicht gedruckt", "offen"] };
const datumDe = (d) => d ? new Date(d + "T00:00").toLocaleDateString("de-DE") : "Datum unbekannt";

function druckeTafel(m) {
  const liste = m.drucke || [];
  const kopf = `<div class="d-oben"><button class="knopf akzent" data-druck-neu>＋ Druck</button>
    <span class="dim">${m.drucke_n ? `${m.drucke_n}× gedruckt` : "Noch nicht gedruckt"}</span></div>`;
  if (!liste.length) return kopf + `<p class="d-leer">Hier stehen die Drucke dieses Modells — mit Einstellungen, Foto und Ergebnis.
    Wenn einer gut wurde, markierst du ihn als Referenz und weisst beim nächsten Mal, wie es ging.</p>`;
  return kopf + liste.map((d) => {
    const [text, art] = ERGEBNIS[d.ergebnis] || ERGEBNIS.gut;
    const werte = [d.gewicht_g != null ? `${zahl(d.gewicht_g, 1)} g` : "", d.dauer_s ? dauer(d.dauer_s) : ""].filter(Boolean).join(" · ");
    const fil = d.filament.map((f) => `<span class="chip"><span class="farbpunkt" style="background:${esc(f.farbe || "transparent")}"></span>${esc(f.typ || "?")}${f.g != null ? " " + zahl(f.g, 1) + " g" : ""}</span>`).join("")
      + (d.abbuchung ? `<span class="chip" title="Beim Anlegen von der Spule im Lager abgezogen">↓ ${zahl(d.abbuchung.g, 1)} g von ${esc(d.abbuchung.name)}${d.abbuchung.kosten != null ? ` · ${lgEuro(d.abbuchung.kosten)}` : ""}</span>` : "");
    return `<div class="druck ${d.referenz ? "ref" : ""}" data-druck="${esc(d.id)}">
      <div class="d-kopf"><span class="d-erg ${art}">${text}</span><b>${esc(datumDe(d.datum))}</b>
        ${d.referenz ? `<span class="d-refmarke" title="So war es gut — Referenz für dieses Modell">★ Referenz</span>` : ""}</div>
      ${werte || fil ? `<div class="d-werte">${werte ? `<span class="mono">${esc(werte)}</span>` : ""}${fil}</div>` : ""}
      ${d.notiz ? `<p class="d-notiz">${esc(d.notiz)}</p>` : ""}
      ${d.zusammen_mit.length ? `<div class="d-zusammen">zusammen mit ${d.zusammen_mit.map((x) => `<button class="link" data-gefaehrte="${esc(x.id)}">${esc(x.name)}</button>`).join(", ")}</div>` : ""}
      <div class="d-fotos">${d.bilder.map((b) => `<span class="d-foto"><a href="${esc(b.url)}" target="_blank" rel="noopener"><img src="${esc(b.url)}" alt="" loading="lazy"></a>
        <button data-druck-bild-weg="${esc(d.id)}|${esc(b.k)}" title="Foto entfernen">×</button></span>`).join("")}
        <button class="d-fotoplus" data-druck-foto="${esc(d.id)}" title="Foto zum Druck hinzufügen">＋ Foto</button>
        ${d.datei ? "" : `<button class="d-fotoplus" data-druck-datei="${esc(d.id)}" title="G-Code oder Slicer-Projekt dieses Drucks — auch per Hineinziehen">＋ G-Code / Projekt</button>`}</div>
      ${d.datei ? druckDateiZeile(d, liste) : ""}
      <div class="d-aktionen"><button class="link" data-druck-ref="${esc(d.id)}" data-an="${d.referenz ? "0" : "1"}">${d.referenz ? "★ Keine Referenz mehr" : "☆ Als Referenz"}</button>
        <button class="link" data-druck-aendern="${esc(d.id)}">Bearbeiten …</button>
        <button class="link gefahr" data-druck-weg="${esc(d.id)}">Entfernen …</button></div>
    </div>`;
  }).join("");
}

// Die Datei eines Drucks (Stufe b, KONZEPT §4.6): was es ist, woher, wie oft genau diese Einstellungen gedruckt wurden, und was man
// damit tun kann. Vergleichen nur, wenn ein anderer Druck dieses Modells auch Einstellungen hat.
function druckDateiZeile(d, liste) {
  const f = d.datei;
  const andere = liste.filter((x) => x.id !== d.id && x.datei?.profil).length;
  const gleich = f.gleiche > 1 ? ` · <span title="Drucke mit genau diesen Einstellungen, über alle Modelle">${f.gleiche}× diese Einstellungen</span>` : "";
  // Das Vorschaubild, das der Slicer in den G-Code legt (nur G-Code; bei einer Datei ohne Bild fällt das Feld weg).
  const bild = f.art === "gcode" && f.vorschau !== false
    ? `<img class="d-datei-bild" src="/api/drucke/${esc(d.id)}/datei/vorschau?g=${esc(f.gcode)}" alt="Vorschau aus dem G-Code" loading="lazy" onerror="this.remove()">` : "";
  return `<div class="d-datei">${bild}<div class="d-datei-name"><span class="d-datei-art">${f.art === "3mf" ? "3MF" : "G-Code"}</span>
      <b title="${esc(f.name)}">${esc(f.name)}</b></div>
    <div class="dim d-datei-info">${esc(f.slicer || "Slicer unbekannt")}${f.profil ? "" : " · keine Einstellungen gefunden"}${gleich}</div>
    <div class="d-aktionen">${f.profil ? `<button class="link" data-druck-einst="${esc(d.id)}">Einstellungen</button>` : ""}
      ${f.profil && andere ? `<button class="link" data-druck-vergleich="${esc(d.id)}">Vergleichen …</button>` : ""}
      <button class="link" data-druck-slicer="${esc(d.id)}" title="Genau diese Datei im Slicer öffnen">Im Slicer</button>
      <a class="link" href="/api/drucke/${esc(d.id)}/datei" download title="Herunterladen">⤓</a>
      <button class="link" data-druck-datei-weg="${esc(d.id)}" title="Vom Druck lösen — die Datei bleibt im Bestand und ist beim erneuten Anhängen gleich wieder da">Lösen</button></div></div>`;
}

// Das Wichtigste gruppiert und alle Werte zum Durchsuchen — im Reiter „Slicer“ und für die Einstellungen eines Drucks.
function einstellungenHtml(d) {
  const zeile = (a, b, titel) => `<div class="zeile" ${titel ? `title="${esc(titel)}"` : ""}><span>${esc(a)}</span><span>${esc(b)}</span></div>`;
  return d.wichtig.map((g) => `<div class="i-titel">${esc(g.gruppe.toUpperCase())}</div><div class="i-karte">${g.zeilen.map((z) => zeile(z.name, z.wert, z.schluessel)).join("")}</div>`).join("")
    + (d.objekte?.length ? `<div class="i-titel">ABWEICHEND JE OBJEKT</div><div class="i-karte">${d.objekte.map((o) =>
        zeile(o.name, Object.entries(o.werte).map(([k, v]) => `${k} = ${v}`).join(", "))).join("")}</div>` : "")
    + `<details class="sl-alle"><summary class="i-titel">ALLE WERTE <em>${d.alle.length}</em></summary>
        <input type="text" class="sl-filter" placeholder="Wert suchen, z. B. temp oder wall" autocomplete="off" spellcheck="false">
        <div class="sl-liste">${d.alle.map((x) => `<div class="sl-zeile"><code>${esc(x.schluessel)}</code><span>${esc(x.wert)}</span></div>`).join("")}</div></details>`;
}

async function druckDateiAblegen(did, datei) {
  const id = zustand.gewaehlt;
  if (!id || !datei) return;
  if (!/\.(gcode|3mf)$/i.test(datei.name)) return toast("Nur G-Code (.gcode) oder ein Slicer-Projekt (.3mf).");
  toast(`${datei.name} wird gelesen …`, { dauer: 20000 });
  try {
    if (!did) did = (await api("/api/drucke", { method: "POST", body: { modelle: [id], felder: {} } })).id;
    const r = await fetch(`/api/drucke/${did}/datei?name=${encodeURIComponent(datei.name)}`, { method: "POST", body: datei });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.fehler || d.detail || "Datei nicht gespeichert.");
    toast(d.werte ? `${d.werte} Einstellungen gelesen${d.gleiche_einstellungen > 1 ? ` — schon ${d.gleiche_einstellungen - 1}× so gedruckt` : ""}.`
      : "Datei gespeichert; Einstellungen fand PartAtlas darin keine.");
  } catch (err) { toast(err.message); }
  if (zustand.gewaehlt === id) { zustand.angezeigt = null; waehle(id); }
}
let druckDateiZiel = null;
$("#druck-datei-wahl").addEventListener("change", (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (f) druckDateiAblegen(druckDateiZiel, f);
});

async function druckVergleichen(did) {
  const m = await api(`/api/modelle/${zustand.gewaehlt}`);
  const andere = m.drucke.filter((x) => x.id !== did && x.datei?.profil);
  const name = (x) => `${datumDe(x.datum)} · ${(ERGEBNIS[x.ergebnis] || ERGEBNIS.gut)[0]}${x.referenz ? " · Referenz" : ""}`;
  let b = andere[0]?.id;
  if (andere.length > 1) {
    const r = await rueckfrage(`<h2>Vergleichen mit …</h2>
      ${andere.map((x, i) => `<label><input type="radio" name="vg" value="${esc(x.id)}" ${i ? "" : "checked"}> ${esc(name(x))}</label>`).join("")}
      <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf akzent" value="ja">Vergleichen</button></div>`);
    if (r.a !== "ja") return;
    b = r.vg;
  }
  if (!b) return;
  const a = m.drucke.find((x) => x.id === did), bb = m.drucke.find((x) => x.id === b);
  let v;
  try { v = await api(`/api/drucke/vergleich?a=${encodeURIComponent(did)}&b=${encodeURIComponent(b)}`); } catch (err) { return toast(err.message); }
  await rueckfrage(`<h2>Was sich unterscheidet</h2>
    ${v.gleich ? `<p>Die Einstellungen sind gleich — der Unterschied lag nicht am Slicer (Filament, Bett, Raum?).</p>`
      : `<table class="vg-tabelle"><thead><tr><th>Einstellung</th><th>${esc(name(a))}</th><th>${esc(name(bb))}</th></tr></thead><tbody>
        ${v.unterschiede.map((x) => `<tr><td title="${esc(x.schluessel)}">${esc(x.name || x.schluessel)}</td><td>${esc(x.a || "–")}</td><td>${esc(x.b || "–")}</td></tr>`).join("")}</tbody></table>`}
    <div class="knoepfe"><button class="knopf akzent" value="ok">Schliessen</button></div>`);
}

// Ein Formular für „neu“ und „bearbeiten“. Gibt die Felder zurück oder null.
async function druckDialog({ titel, namen, druck }) {
  const mats = await api("/api/materialien");
  const d = druck || {};
  const f0 = (d.filament && d.filament[0]) || {};
  const std = d.dauer_s ? [Math.floor(d.dauer_s / 3600), Math.round((d.dauer_s % 3600) / 60)] : ["", ""];
  const heute = new Date().toISOString().slice(0, 10);
  // Beim Anlegen: Verbrauch von einer Spule im Lager abziehen (lager.py) — vorgeschlagen wird die passende, abgezogen wird nur nach deiner Wahl.
  const spulen = druck ? [] : (await api("/api/spulen")).spulen.filter((x) => x.rest_g > 0);
  const dlg = dialog(`<h2>${esc(titel)}</h2>
    ${namen.length > 1 ? `<p class="dim">Gilt für: ${namen.map(esc).join(", ")}</p>` : ""}
    <div class="d-form">
      <div class="d-ergebnis">${Object.entries(ERGEBNIS).map(([k, [t]]) =>
        `<label><input type="radio" name="df-erg" value="${k}" ${(d.ergebnis || "gut") === k ? "checked" : ""}><span>${t}</span></label>`).join("")}</div>
      <label>Datum <input type="date" id="df-datum" value="${esc(druck ? (d.datum || "") : heute)}"></label>
      <div class="d-zweier">
        <label>Gewicht (g) <input type="number" id="df-g" min="0" step="0.1" value="${d.gewicht_g ?? ""}"></label>
        <label>Dauer <span class="d-dauer"><input type="number" id="df-h" min="0" value="${std[0]}"> h <input type="number" id="df-min" min="0" max="59" value="${std[1]}"> min</span></label>
      </div>
      <div class="d-filament">
        <label>Material <select id="df-typ"><option value="">–</option>${mats.map((x) => `<option ${f0.typ === x ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></label>
        <label>Farbe <input type="color" id="df-farbe" value="${esc(f0.farbe || "#cccccc")}" data-gesetzt="${f0.farbe ? "1" : ""}"></label>
        <label>Verbrauch (g) <input type="number" id="df-fg" min="0" step="0.1" value="${f0.g ?? ""}"></label>
      </div>
      ${druck || !spulen.length ? "" : `<div class="d-abbuchen"><label>Von Spule abziehen <select id="df-spule"><option value="">– nichts abziehen –</option>${spulen.map((x) =>
        `<option value="${esc(x.id)}">${esc(x.material)} · ${esc([x.hersteller, x.farbname].filter(Boolean).join(" ") || "ohne Namen")} · ${zahl(x.rest_g, 0)} g</option>`).join("")}</select></label>
        <p class="dim" id="df-spulehinweis"></p></div>`}
      <label>Notiz <textarea id="df-notiz" rows="3" placeholder="z. B. Düse 215 °C, Lüfter 60 %, Brim an">${esc(d.notiz || "")}</textarea></label>
    </div>
    <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf akzent" id="df-ok" value="ja">Speichern</button></div>`);
  if (!druck && spulen.length) druckSpuleAnbinden(spulen);
  const a = await dlg;
  if (a !== "ja") return null;
  const zahlOderNull = (id) => { const v = $(id).value; return v === "" ? null : Number(v); };
  const h = zahlOderNull("#df-h"), mi = zahlOderNull("#df-min");
  const typ = $("#df-typ").value, farbe = $("#df-farbe").dataset.gesetzt ? $("#df-farbe").value : null, fg = zahlOderNull("#df-fg");
  // Weitere Filamente (aus einer G-Code-Datei, später) bleiben unberührt.
  const rest = (d.filament || []).slice(1);
  const erstes = typ || farbe || fg != null ? [{ typ: typ || null, farbe, g: fg }] : [];
  const spule = $("#df-spule")?.value, abzug = fg ?? zahlOderNull("#df-g");
  return {
    ...(spule && abzug > 0 ? { abbuchung: { spule, g: abzug } } : {}),
    ergebnis: document.querySelector('input[name="df-erg"]:checked').value,
    datum: $("#df-datum").value || null,
    gewicht_g: zahlOderNull("#df-g"),
    dauer_s: h == null && mi == null ? null : (h || 0) * 3600 + (mi || 0) * 60,
    filament: [...erstes, ...rest],
    notiz: $("#df-notiz").value,
  };
}
document.addEventListener("input", (e) => { if (e.target.id === "df-farbe") e.target.dataset.gesetzt = "1"; });

// Vorbelegung der Spule aus Material, Farbe und Verbrauch (`/api/spulen/passend`); wer selbst gewählt hat, behält seine Wahl.
function druckSpuleAnbinden(spulen) {
  const wahl = $("#df-spule"), hinweis = $("#df-spulehinweis");
  let selbst = false, nr = 0;
  const verbrauch = () => { const v = $("#df-fg").value || $("#df-g").value; return v === "" ? 0 : Number(v); };
  const zeigeHinweis = () => {
    const x = spulen.find((y) => y.id === wahl.value), g = verbrauch();
    hinweis.textContent = !x ? "" : !g ? "Trag den Verbrauch ein, dann wird er abgezogen."
      : `Zieht ${zahl(Math.min(g, x.rest_g), 1)} g ab — Rest dann ${zahl(Math.max(0, x.rest_g - g), 0)} g.`;
  };
  const vorschlagen = async () => {
    if (selbst) return;
    const typ = $("#df-typ").value, g = verbrauch();
    if (!typ || !g) return;
    const farbe = $("#df-farbe").dataset.gesetzt ? $("#df-farbe").value : "";
    const mein = ++nr;
    try {
      const { spule } = await api(`/api/spulen/passend?${new URLSearchParams({ typ, farbe, g })}`);
      if (mein !== nr || selbst) return;
      wahl.value = spule && spulen.some((y) => y.id === spule) ? spule : "";
    } catch { /* ohne Vorschlag bleibt die Auswahl, wie sie ist */ }
    zeigeHinweis();
  };
  wahl.addEventListener("change", () => { selbst = true; zeigeHinweis(); });
  for (const id of ["#df-typ", "#df-farbe", "#df-fg", "#df-g"]) $(id).addEventListener("change", () => { vorschlagen(); zeigeHinweis(); });
  vorschlagen();
}

async function druckAnlegen(modelle) {
  const namen = modelle.map((id) => zustand.modelle.find((x) => x.id === id)?.name || id);
  const felder = await druckDialog({ titel: modelle.length > 1 ? "Zusammen gedruckt" : "Neuer Druck", namen });
  if (!felder) return;
  try {
    await api("/api/drucke", { method: "POST", body: { modelle, felder } });
    toast("Druck angelegt.");
  } catch (e) { toast(e.message); return; }
  localStorageSchreiben("reiter", "drucke");
  if (zustand.gewaehlt && modelle.includes(zustand.gewaehlt)) waehle(zustand.gewaehlt);
}

// „Wo kommt dieses Modell vor?“ — jede Zeile führt dorthin. Die Angaben stehen schon im Modell; flatgraph liefert sie als Nachbarschaft des Knotens.
// Dasselbe Teil in anderen Formaten (KONZEPT §3.1, „Varianten“): je Datei eine Kachel, hier der Weg zwischen ihnen.
function variantenTafel(m) {
  const v = m.varianten || [];
  const zeilen = v.map((x) => {
    const url = bildUrl(x);
    return `<div class="var-zeile" data-variante="${esc(x.id)}" title="Zu ${esc(x.name)}${esc(endung[x.format] || "")} wechseln">
      <span class="var-bild">${url ? `<img src="${url}" alt="" loading="lazy">` : ""}</span>
      <span class="var-name"><span><b>${esc(x.name)}</b>${esc(endung[x.format] || "")}</span><small class="dim">${x.fehlt ? "Datei fehlt" : esc(masse(x.masse) || "")}${x.hand ? " · von Hand verknüpft" : ""}</small></span>
      <button type="button" class="var-weg" data-variante-weg="${esc(x.id)}" title="Keine Variante dieses Modells">×</button></div>`;
  }).join("");
  return (zeilen ? `<div class="i-titel">DASSELBE TEIL IN ANDEREN FORMATEN</div><div class="var-liste">${zeilen}</div>` : "")
    + `<p class="dim v-leer">${zeilen ? (v.some((x) => !x.hand) ? "Ohne „von Hand“: gefunden über den gleichen Namen im gleichen Ordner." : "") : "Keine weiteren Formate. Gleichnamige Dateien im selben Ordner (Halter.step, Halter.stl …) erscheinen hier von selbst."}
      Andere verknüpfen: Modelle wählen › Rechtsklick › „Als Varianten verknüpfen“.</p>`;
}

function verwendetTafel(m) {
  const zeile = (attr, inhalt, rechts) => `<button class="v-zeile" ${attr}><span>${inhalt}</span>${rechts ? `<em>${rechts}</em>` : ""}</button>`;
  const gruppe = (titel, zeilen) => (zeilen.length ? `<div class="i-titel">${titel}</div><div class="v-liste">${zeilen.join("")}</div>` : "");
  const bg = (m.baugruppen || []).map((b) => zeile(`data-baugruppe="${esc(b.id)}"`, `🧩 ${esc(b.name)}`, `${b.menge}×`));
  const sa = m.sammlungen.map((x) => zeile(`data-springe="sammlung" data-id="${esc(x.id)}"`, esc(x.name), "Sammlung"));
  const tg = m.tags.map((t) => zeile(`data-springe="tag" data-id="${esc(t)}"`, `#${esc(t)}`));
  const dr = m.drucke_n ? [zeile('data-gehe-reiter="drucke"', `🖨 ${m.drucke_n} ${m.drucke_n === 1 ? "Druck" : "Drucke"}`, "ansehen")] : [];
  // Anzeige wie in der Seitenleiste: der Name der Wurzel statt ihrer Kennung („demo/Drohne“ statt „w_001/Drohne“)
  const ortName = (o) => { const [wurzel, ...rest] = o.split("/").filter(Boolean); return [wurzelName(wurzel), ...rest].join("/"); };
  const or = [...new Set(m.ordner || [])].map((o) => zeile(`data-springe="ordner" data-id="${esc(o)}"`, `📁 ${esc(ortName(o))}`));
  const leer = !bg.length && !sa.length && !tg.length && !dr.length
    ? `<p class="dim v-leer">Noch in keiner Baugruppe oder Sammlung, ohne Tags und ohne Druck.</p>` : "";
  return leer + gruppe("BAUGRUPPEN", bg) + gruppe("SAMMLUNGEN", sa) + gruppe("TAGS", tg) + gruppe("DRUCKE", dr) + gruppe("ORDNER", or);
}

// Vor und zurück zwischen den Ansichten, die man angesprungen hat (Verlauf des Browsers: Alt+← / Alt+→ und die Maustasten gehen von selbst).
// Eine Momentaufnahme hält fest, was man sah: Ordner, Sammlung, Filter, Baugruppe, gewähltes Modell.
const nav = { nr: 0, hoechste: 0 };
const momentaufnahme = () => ({ nr: nav.nr, ordner: zustand.ordner, sammlung: zustand.sammlung, ansicht: zustand.ansicht, format: zustand.format,
  suche: zustand.suche, tags: [...zustand.tags], material: [...zustand.material], baugruppe: zustand.baugruppe || "", gewaehlt: zustand.gewaehlt });
function navKnoepfe() {
  if ($("#nav-zurueck")) $("#nav-zurueck").disabled = nav.nr <= 0;
  if ($("#nav-vor")) $("#nav-vor").disabled = nav.nr >= nav.hoechste;
}
function navigiere(aendern) {
  try { history.replaceState(momentaufnahme(), ""); } catch { /* ohne Verlauf bleibt es bei der Ansicht */ }
  const r = aendern();
  nav.nr += 1; nav.hoechste = nav.nr;
  try { history.pushState(momentaufnahme(), ""); } catch { /* s. o. */ }
  navKnoepfe();
  return r;
}
async function ansichtWiederherstellen(st) {
  const warBaugruppe = zustand.baugruppe;
  nav.nr = st.nr ?? 0;
  Object.assign(zustand, { ordner: st.ordner, sammlung: st.sammlung, ansicht: st.ansicht, format: st.format, suche: st.suche || "",
    tags: new Set(st.tags), material: new Set(st.material) });
  if ($("#suche")) $("#suche").value = zustand.suche;
  navKnoepfe();
  if (st.baugruppe) return oeffneBaugruppe(st.baugruppe);
  if (warBaugruppe) {
    zustand.baugruppe = "";
    zeigeBaugruppeFlaeche(false);
    document.querySelectorAll("[data-baugruppe]").forEach((b) => b.classList.remove("aktiv"));
  }
  zustand.gewaehlt = null;
  neuLaden();
  if (st.gewaehlt) waehle(st.gewaehlt);
}
window.addEventListener("popstate", (e) => { if (e.state) ansichtWiederherstellen(e.state); });
function springeZu(art, id) {
  const leeren = { tags: new Set(), material: new Set(), format: "" };
  return navigiere(() => {
    if (zustand.baugruppe) { zustand.baugruppe = ""; zeigeBaugruppeFlaeche(false); document.querySelectorAll("[data-baugruppe]").forEach((b) => b.classList.remove("aktiv")); }
    if (art === "sammlung") Object.assign(zustand, { ...leeren, sammlung: id, ansicht: "alle", ordner: "" });
    else if (art === "ordner") Object.assign(zustand, { ...leeren, ordner: id, ansicht: "alle", sammlung: "" });
    else if (art === "tag") Object.assign(zustand, { ...leeren, tags: new Set([id]), ansicht: "alle", ordner: "", sammlung: "" });
    neuLaden();
  });
}

function reiterWaehlen(r) {
  localStorageSchreiben("reiter", r);
  $("#inspektor").dataset.reiter = r;
  if (r === "slicer") slicerTafelLaden();
}

// Reiter „Slicer“ (Capacities „Mehr Daten aus den 3MF-Files“): erst beim Öffnen aus der Datei gelesen — einige hundert Werte je Datei
// gehören nicht in den Graphen (slicer.py). Das Wichtigste gruppiert, darunter alle Werte zum Durchsuchen.
async function slicerTafelLaden() {
  const tafel = document.querySelector("#inspektor .i-tafel[data-reiter=slicer]");
  if (!tafel || tafel.dataset.geladen === tafel.dataset.slicerFuer) return;
  const mid = tafel.dataset.slicerFuer;
  tafel.dataset.geladen = mid;
  let d;
  try { d = await api(`/api/modelle/${mid}/slicer`); } catch (e) { tafel.innerHTML = `<p class="dim">${esc(e.message)}</p>`; return; }
  if (!tafel.isConnected) return;
  if (d.leer) { tafel.innerHTML = `<p class="dim v-leer">${esc(d.grund)}</p>`; return; }
  tafel.innerHTML = `<p class="dim sl-quelle">${esc(d.slicer)} · aus der Datei gelesen</p>` + einstellungenHtml(d);
}
document.addEventListener("input", (e) => {
  if (!e.target.matches?.(".sl-filter")) return;
  const q = e.target.value.trim().toLowerCase();
  e.target.closest(".sl-alle").querySelectorAll(".sl-zeile").forEach((z) => { z.hidden = !!q && !z.textContent.toLowerCase().includes(q); });
});

let druckFotoZiel = null;
document.addEventListener("click", async (e) => {
  const t = e.target;
  if (!t.closest?.("#inspektor")) return;
  const id = zustand.gewaehlt;
  const tab = t.closest(".i-reiter [data-reiter]");
  if (tab) return reiterWaehlen(tab.dataset.reiter);
  if (t.closest("[data-druck-neu]")) return druckAnlegen([id]);
  const gef = t.closest("[data-gefaehrte]");
  if (gef) return waehle(gef.dataset.gefaehrte);
  const varWeg = t.closest("[data-variante-weg]");
  if (varWeg) {
    try { await api(`/api/modelle/${id}/varianten/${varWeg.dataset.varianteWeg}`, { method: "DELETE" }); } catch (err) { return toast(err.message); }
    zustand.angezeigt = null;
    return waehle(id);
  }
  const variante = t.closest("[data-variante]");
  if (variante) { raster.zeigen(zustand.idIndex.get(variante.dataset.variante) ?? -1); return waehleEines(variante.dataset.variante); }
  const bearb = t.closest("[data-druck-aendern]");
  if (bearb) {
    const m = await api(`/api/modelle/${id}`);
    const d = m.drucke.find((x) => x.id === bearb.dataset.druckAendern);
    if (!d) return;
    const felder = await druckDialog({ titel: "Druck bearbeiten", namen: [m.name, ...d.zusammen_mit.map((x) => x.name)], druck: d });
    if (!felder) return;
    try { await api(`/api/drucke/${d.id}`, { method: "PATCH", body: felder }); } catch (err) { toast(err.message); }
    return waehle(id);
  }
  const rf = t.closest("[data-druck-ref]");
  if (rf) {
    try { await api(`/api/drucke/${rf.dataset.druckRef}/referenz`, { method: "POST", body: { modell: id, an: rf.dataset.an === "1" } }); }
    catch (err) { toast(err.message); }
    return waehle(id);
  }
  const weg = t.closest("[data-druck-weg]");
  if (weg) {
    const a = await dialog(`<h2>Druck entfernen?</h2><p class="dim">Der Eintrag und seine Fotos verschwinden aus PartAtlas; die Fotos bleiben im Archiv des Bestands (<code>vault_archive</code>). Hängt der Druck an mehreren Modellen, verschwindet er bei allen.</p>
      <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf gefahr" value="ja">Entfernen</button></div>`);
    if (a !== "ja") return;
    try { await api(`/api/drucke/${weg.dataset.druckWeg}`, { method: "DELETE" }); } catch (err) { toast(err.message); }
    return waehle(id);
  }
  const foto = t.closest("[data-druck-foto]");
  if (foto) { druckFotoZiel = foto.dataset.druckFoto; return $("#druck-bild-wahl").click(); }
  const ddatei = t.closest("[data-druck-datei]");
  if (ddatei) { druckDateiZiel = ddatei.dataset.druckDatei; return $("#druck-datei-wahl").click(); }
  const deinst = t.closest("[data-druck-einst]");
  if (deinst) {
    let d;
    try { d = await api(`/api/drucke/${deinst.dataset.druckEinst}/einstellungen`); } catch (err) { return toast(err.message); }
    return rueckfrage(`<h2>Einstellungen dieses Drucks</h2><p class="dim">${esc(d.datei)} · ${esc(d.slicer || "")}</p>
      <div class="einst-druck">${einstellungenHtml(d)}</div><div class="knoepfe"><button class="knopf akzent" value="ok">Schliessen</button></div>`);
  }
  const dvg = t.closest("[data-druck-vergleich]");
  if (dvg) return druckVergleichen(dvg.dataset.druckVergleich);
  const dsl = t.closest("[data-druck-slicer]");
  if (dsl) {
    try { const r = await api(`/api/drucke/${dsl.dataset.druckSlicer}/oeffnen`, { method: "POST" }); toast(`${r.programm} wird geöffnet …`); }
    catch (err) { toast(err.message); }
    return;
  }
  const dweg = t.closest("[data-druck-datei-weg]");
  if (dweg) {
    try { await api(`/api/drucke/${dweg.dataset.druckDateiWeg}/datei`, { method: "DELETE" }); } catch (err) { toast(err.message); }
    zustand.angezeigt = null;
    return waehle(id);
  }
  const fw = t.closest("[data-druck-bild-weg]");
  if (fw) {
    const [did, k] = fw.dataset.druckBildWeg.split("|");
    try { await api(`/api/drucke/${did}/bilder/${k}`, { method: "DELETE" }); } catch (err) { toast(err.message); }
    return waehle(id);
  }
});
// Fotos auf einen Druck gezogen; ohne Druck (leerer Teil des Reiters) entsteht ein neuer mit diesen Fotos.
async function druckBilderAblegen(did, dateien) {
  const id = zustand.gewaehlt;
  const bilder = [...dateien].filter((f) => /^image\/(png|jpeg|webp)$/.test(f.type));
  if (!id || !bilder.length) return toast("Nur PNG, JPG oder WebP.");
  try {
    if (!did) did = (await api("/api/drucke", { method: "POST", body: { modelle: [id], felder: {} } })).id;
    for (const f of bilder) {
      const r = await fetch(`/api/drucke/${did}/bilder`, { method: "POST", body: f });
      if (!r.ok) toast((await r.json().catch(() => ({}))).fehler || "Foto nicht gespeichert.");
    }
  } catch (err) { return toast(err.message); }
  toast(bilder.length > 1 ? `${bilder.length} Fotos hinzugefügt.` : "Foto hinzugefügt.");
  if (zustand.gewaehlt === id) waehle(id);
}
$("#druck-bild-wahl").addEventListener("change", async (e) => {
  const did = druckFotoZiel;
  const bilder = [...e.target.files];
  e.target.value = "";
  if (!did) return;
  for (const f of bilder) {
    const r = await fetch(`/api/drucke/${did}/bilder`, { method: "POST", body: f });
    if (!r.ok) toast((await r.json().catch(() => ({}))).fehler || "Foto nicht gespeichert.");
  }
  if (zustand.gewaehlt) waehle(zustand.gewaehlt);
});

// ---------------------------------------------------------------- Galerie
//
// Alles, was es zu einem Modell zu sehen gibt, zum Durchblättern: die
// eigenen Bilder (das erste ist das Titelbild), die 3D-Ansicht, das Bild aus
// der Datei, die berechnete Vorschau. Blättern mit Pfeilen, Kacheln,
// Pfeiltasten oder Wischen; eigene Bilder per ＋, Hineinziehen oder Strg+V.
// Ohne WebGL fehlt nur die 3D-Ansicht.

let viewer = null, dreiDModul = null, ohneGpuModul = null;
const galerie = { m: null, folien: [], i: 0, ziel: null };
// Weiche: ohne WebGL (oder nach einem Abbruch) zeichnet viewer_ohne_gpu.js
// mit Canvas 2D. Rückbaubar, siehe OFFEN.md; ohne das Modul gilt wieder
// „nur das Bild“.
async function dreiD() {
  if (!dreiDModul) dreiDModul = import("/web/viewer.js");
  const v = await dreiDModul;
  if (v.webglMoeglich()) return v;
  if (!ohneGpuModul) ohneGpuModul = import("/web/viewer_ohne_gpu.js");
  return ohneGpuModul;
}
async function dreiDSchliessen() {
  for (const modul of [dreiDModul, ohneGpuModul]) if (modul) (await modul).schliessen();
}

async function zeigeGalerie(m) {
  const hatNetz = !m.papierkorb && !m.fehlt && !m.fehler_text && !nurCad(m);
  const v = await dreiD().catch(() => null);
  if (zustand.gewaehlt !== m.id) return;
  const kann3d = hatNetz && !!v;
  const eigene = m.ansichten.filter((a) => a.art === "eigen");
  const folien = [...eigene, ...(kann3d ? [{ art: "3d", titel: "3D-Ansicht" }] : []),
                  ...m.ansichten.filter((a) => a.art !== "eigen")];
  // Start: das Titelbild, wenn es eins gibt; sonst was man zuletzt wollte.
  let i = 0;
  if (galerie.ziel) i = Math.max(0, folien.findIndex((f) => f.k === galerie.ziel));
  else if (!eigene.length && kann3d && localStorageLesen("ansicht") === "bild") i = Math.min(folien.length - 1, 1);
  galerie.ziel = null;
  Object.assign(galerie, { m, folien, i });
  zeichneGalerie();
}

function galerieBlaettern(schritt) {
  const n = galerie.folien.length;
  if (n < 2) return;
  galerieZeigen((galerie.i + schritt + n) % n);
}

function galerieZeigen(i) {
  if (i === galerie.i) return;
  galerie.i = i;
  const f = galerie.folien[i];
  if (f.art === "3d") localStorageSchreiben("ansicht", "3d");
  else if (f.art !== "eigen") localStorageSchreiben("ansicht", "bild");
  umschalten();
}

const hauptHtml = (m, f, darf) => !f
  ? `<div class="gal-leer"><span>${nurCad(m) ? nurCadText(m) : "Keine Vorschau"}</span>
      ${darf ? `<button class="knopf" data-gal-plus>＋ Eigenes Bild hinzufügen</button>` : ""}</div>`
  : f.art === "3d" ? `<span class="laden">3D wird geladen …</span><button class="bild-knopf" id="ansicht-zurueck" title="Ansicht zurücksetzen">⟲</button>
      ${darf ? `<button class="bild-knopf zweiter" id="ansicht-als-bild" title="Diese Ansicht als Vorschaubild speichern — vorher drehen und zoomen, wie es auf der Kachel aussehen soll">
        <svg viewBox="0 0 16 16"><path d="M2.5 5.5h2.2l1.2-1.8h4.2l1.2 1.8h2.2v7h-11z"/><circle cx="8" cy="9" r="2.3"/></svg></button>` : ""}`
  : `<img src="${esc(f.url)}" alt="${esc(f.titel)}" draggable="false">`;

const aktionenHtml = (f, darf) => f && f.art === "eigen" && darf
  ? `${f.ist_vorschaubild ? "" : `<button data-gal-titel="eigen:${esc(f.k)}" title="Dieses Bild auf der Kachel zeigen">★ Als Vorschaubild</button>`}
    <button data-gal-weg="${esc(f.k)}" title="Bild entfernen">Entfernen</button>`
  : f && f.art !== "3d" && darf && !f.ist_vorschaubild
    ? `<button data-gal-titel="${esc(f.art)}" title="Dieses Bild auf der Kachel zeigen">★ Als Vorschaubild</button>` : "";

const etikettText = (f, i, n) => `${f.titel}${n > 1 ? ` · ${i + 1} / ${n}` : ""}`;

// Beim Blättern bleiben Pfeile, Leiste und Aktionen stehen — nur das Bild
// wechselt. Wer sie neu zeichnet, nimmt der Maus das Ziel zwischen Drücken
// und Loslassen: der Klick geht verloren, das Bild flackert.
async function umschalten() {
  const { m, folien, i } = galerie;
  const bild = $("#i-bild");
  if (!bild || !m) return;
  const f = folien[i];
  await dreiDSchliessen();
  viewer = null;
  if (galerie.i !== i || $("#i-bild") !== bild) return;
  const haupt = bild.querySelector(".gal-haupt");
  const img = haupt.firstElementChild;
  if (f && f.art !== "3d" && img?.tagName === "IMG") { img.src = f.url; img.alt = f.titel; }
  else haupt.innerHTML = hauptHtml(m, f, !m.papierkorb);
  const et = bild.querySelector(".gal-etikett");
  if (et && f) et.textContent = etikettText(f, i, folien.length);
  bild.querySelector(".gal-aktionen").innerHTML = aktionenHtml(f, !m.papierkorb);
  document.querySelectorAll("#i-galerie .gal-mini[data-gal-i]").forEach((x) => x.classList.toggle("an", Number(x.dataset.galI) === i));
  if (f && f.art === "3d") lade3d(m);
}

async function zeichneGalerie() {
  const { m, folien, i } = galerie;
  const feld = $("#i-galerie");
  if (!feld || !m) return;
  const f = folien[i];
  const n = folien.length;
  const darf = !m.papierkorb;
  await dreiDSchliessen();
  viewer = null;
  const pfeile = n > 1 ? `<button class="gal-pfeil links" data-gal="-1" title="Vorheriges (←)">‹</button>
    <button class="gal-pfeil rechts" data-gal="1" title="Nächstes (→)">›</button>` : "";
  const minis = folien.map((x, j) => `<button class="gal-mini ${j === i ? "an" : ""}" data-gal-i="${j}" data-art="${x.art}" title="${esc(x.titel)}">
      ${x.art === "3d" ? "<span>3D</span>" : `<img src="${esc(x.url)}" alt="" loading="lazy" draggable="false">`}</button>`).join("");
  feld.innerHTML = `<div class="i-bild" id="i-bild"><div class="gal-haupt">${hauptHtml(m, f, darf)}</div>${pfeile}
      <span class="gal-etikett">${f ? esc(etikettText(f, i, n)) : ""}</span><div class="gal-aktionen">${aktionenHtml(f, darf)}</div>
      <div class="gal-abwurf">Als Bild zu „${esc(m.name)}“ hinzufügen</div></div>
    ${f && (n > 1 || darf) ? `<div class="gal-leiste">${minis}${darf ? `<button class="gal-mini plus" data-gal-plus title="Eigene Bilder hinzufügen (oder hineinziehen, Strg+V)">＋</button>` : ""}</div>` : ""}`;
  if (f && f.art === "3d") lade3d(m);
}

async function lade3d(m) {
  const feld = $("#i-bild");
  try {
    const v = await dreiD();
    const antwort = await fetch(`/api/modelle/${m.id}/netz`);
    if (!antwort.ok) throw new Error((await antwort.json().catch(() => ({}))).detail || "Netz nicht lesbar");
    const puffer = await antwort.arrayBuffer();
    if (zustand.gewaehlt !== m.id || galerie.folien[galerie.i]?.art !== "3d" || !feld.isConnected) return;
    const farbe = m.platten.flatMap((p) => p.filamente).map((f) => f.farbe).find(Boolean) || null;
    viewer = v.zeige(feld, puffer, farbe, () => webglAbgebrochen(m));
    feld.querySelector(".laden")?.remove();
  } catch (e) {
    if (dreiDModul && !(await dreiDModul).webglMoeglich() && !webglGemeldet) return webglAbgebrochen(m);
    const laden = feld.querySelector(".laden");
    if (laden) laden.textContent = e.message;
  }
}

// WebGL ist abgebrochen: dieselbe Ansicht noch einmal, jetzt über die
// Weiche ohne Grafikkarte. Einmal melden, nicht bei jedem Modell.
let webglGemeldet = false;
function webglAbgebrochen(m) {
  viewer = null;
  if (!webglGemeldet) toast("WebGL ist auf diesem Rechner abgebrochen — die 3D-Ansicht läuft jetzt ohne Grafikkarte (gröber).", { dauer: 6000 });
  webglGemeldet = true;
  if (zustand.gewaehlt === m.id && galerie.folien[galerie.i]?.art === "3d") lade3d(m);
}

async function bilderHochladen(dateien) {
  const id = galerie.m?.id;
  const bilder = [...dateien].filter((f) => /^image\/(png|jpeg|webp)$/.test(f.type));
  if (!id || galerie.m.papierkorb) return;
  if (!bilder.length) return toast("Nur PNG, JPG oder WebP.");
  let letztes = null;
  for (const f of bilder) {
    const r = await fetch(`/api/modelle/${id}/bilder`, { method: "POST", body: f });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { toast(d.fehler || "Bild nicht gespeichert."); continue; }
    letztes = d.k;
  }
  if (!letztes) return;
  toast(bilder.length > 1 ? `${bilder.length} Bilder hinzugefügt.` : "Bild hinzugefügt.");
  galerie.ziel = letztes;
  zustand.angezeigt = null;
  if (zustand.gewaehlt === id) waehle(id);
}

document.addEventListener("click", async (e) => {
  const t = e.target;
  if (!t.closest?.("#i-galerie")) return;
  const m = galerie.m;
  const schritt = t.closest("[data-gal]");
  if (schritt) return galerieBlaettern(Number(schritt.dataset.gal));
  const mini = t.closest("[data-gal-i]");
  if (mini) return galerieZeigen(Number(mini.dataset.galI));
  if (t.closest("[data-gal-plus]")) return $("#bild-wahl").click();
  const titel = t.closest("[data-gal-titel]");
  if (titel) return vorschauSetzen(titel.dataset.galTitel);
  const weg = t.closest("[data-gal-weg]");
  if (weg) return bildEntfernen(weg.dataset.galWeg);
});

// „eigen:<k>“ = eigenes Bild, sonst die Art (extrahiert, berechnet).
// Die 3D-Ansicht, so gedreht, wie man das Modell auf der Kachel sehen will, als eigenes Bild (Capacities „Vorschaubilder: Handling
// Einzeln“, Weg über den Browser). Quadratisch aus der Mitte geschnitten — die Kachel ist quadratisch. Es ist ein eigenes Bild des
// Anwenders: es kommt ins Backup und lässt sich wie jedes andere entfernen.
async function ansichtAlsBild() {
  const m = galerie.m;
  if (!viewer?.bild || !m) return;
  const quelle = new Image();
  quelle.src = viewer.bild();
  await quelle.decode();
  const seite = Math.min(quelle.width, quelle.height);
  const c = document.createElement("canvas");
  c.width = c.height = Math.min(seite, 1024);
  c.getContext("2d").drawImage(quelle, (quelle.width - seite) / 2, (quelle.height - seite) / 2, seite, seite, 0, 0, c.width, c.height);
  const blob = await new Promise((ok) => c.toBlob(ok, "image/png"));
  try {
    const r = await fetch(`/api/modelle/${m.id}/bilder`, { method: "POST", body: blob });
    const d = await r.json();
    if (!r.ok) throw new Error(d.fehler || d.detail || "Bild nicht gespeichert");
    await api(`/api/modelle/${m.id}/bilder/${d.k}/titel`, { method: "POST" });
    toast("Ansicht als Vorschaubild gespeichert.");
  } catch (e) { toast(e.message); }
}

// Ein Vorschaubild berechnen lassen, auch wenn die Datei eins mitbringt: der Hintergrund rechnet, die Kachel wechselt, sobald es da ist.
async function vorschauBerechnen(id) {
  try {
    const r = await api(`/api/modelle/${id}/vorschau/berechnen`, { method: "POST" });
    toast(r.weg === "freecad" ? "FreeCAD wandelt die Datei um, danach wird das Bild berechnet …" : "Vorschaubild wird berechnet …");
  } catch (e) { toast(e.message); }
}

async function vorschauSetzen(wahl) {
  const m = galerie.m;
  const eigen = wahl.startsWith("eigen:");
  await api(eigen ? `/api/modelle/${m.id}/bilder/${wahl.slice(6)}/titel` : `/api/modelle/${m.id}/vorschau/${wahl}/titel`, { method: "POST" });
  toast("Vorschaubild gesetzt.");
  galerie.ziel = eigen ? wahl.slice(6) : null;
  zustand.angezeigt = null;
  waehle(m.id);
}

async function bildEntfernen(k) {
  const m = galerie.m;
  {
    const a = await dialog(`<h2>Bild entfernen?</h2><p class="dim">Es verschwindet aus PartAtlas. Die Datei bleibt im Archiv des Bestands (<code>vault_archive</code>).</p>
      <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf gefahr" value="ja">Entfernen</button></div>`);
    if (a !== "ja") return;
    await api(`/api/modelle/${m.id}/bilder/${k}`, { method: "DELETE" });
    zustand.angezeigt = null;
    return waehle(m.id);
  }
}

// Rechtsklick auf das Bild: dasselbe wie die Knöpfe, an der Stelle der Maus.
document.addEventListener("contextmenu", (e) => {
  const eintrag = e.target.closest?.(".eintrag[data-ordner]");
  if (eintrag) {
    e.preventDefault();
    const menu = $("#kontext");
    const istWurzel = eintrag.dataset.wurzel !== undefined;
    // Wie in VS Code: „Im Dateimanager zeigen“ für jeden Ordner. Löschen nur für Unterordner; die Wurzel wird nur entfernt.
    menu.innerHTML = `<button type="button" data-km="ordner-neu">Neuer Ordner</button><hr>
      <button type="button" data-km="ordner-zeigen">Im Dateimanager zeigen</button>`
      + (istWurzel ? `<button type="button" data-km="wurzel-ort">Ort ändern …</button>` : "")
      + (istWurzel ? "" : `<button type="button" data-km="ordner-umbenennen">Umbenennen <kbd>F2</kbd></button>
                           <button type="button" data-km="ordner-verschieben">Verschieben nach …</button>`)
      + (istWurzel ? `<button type="button" data-km="wurzel-weg" class="gefahr">Aus PartAtlas entfernen …</button>`
                   : `<button type="button" data-km="ordner-weg" class="gefahr">Ordner aus PartAtlas entfernen …</button>`);
    kontextMenu.ziel = { ordner: { id: eintrag.dataset.ordner, name: eintrag.dataset.wurzelName || eintrag.dataset.ordner.split("/").pop() },
                         wurzel: istWurzel ? { id: eintrag.dataset.wurzel, name: eintrag.dataset.wurzelName, pfad: eintrag.dataset.wurzelPfad, anzahl: Number(eintrag.querySelector("em")?.textContent) || 0 } : null };
    menu.hidden = false;
    const b = menu.getBoundingClientRect();
    menu.style.left = Math.min(e.clientX, innerWidth - b.width - 6) + "px";
    menu.style.top = Math.min(e.clientY, innerHeight - b.height - 6) + "px";
    return;
  }
  if (!e.target.closest?.("#i-bild") || !galerie.m || galerie.m.papierkorb) return;
  const f = galerie.folien[galerie.i];
  if (!f || f.art === "3d") return;
  e.preventDefault();
  const eintraege = [];
  if (!f.ist_vorschaubild) eintraege.push(["gal-titel", "★ Als Vorschaubild festlegen"]);
  if (f.art === "eigen") eintraege.push(["gal-weg", "Bild entfernen …", "gefahr"]);
  eintraege.push(["gal-plus", "Eigenes Bild hinzufügen …"]);
  if (!galerie.m.fehlt) eintraege.push(["gal-berechnen", galerie.m.ansichten?.some((a) => a.art === "berechnet") ? "Vorschaubild neu berechnen" : "Vorschaubild berechnen"]);
  const menu = $("#kontext");
  menu.innerHTML = eintraege.map(([k, t, kl]) => `<button type="button" data-km="${k}" class="${kl || ""}">${t}</button>`).join("");
  kontextMenu.ziel = { galerie: f };
  menu.hidden = false;
  const b = menu.getBoundingClientRect();
  menu.style.left = Math.min(e.clientX, innerWidth - b.width - 6) + "px";
  menu.style.top = Math.min(e.clientY, innerHeight - b.height - 6) + "px";
});

// Wischen auf dem Bild (Tablet, Touchpad-Klick-Ziehen) — nicht auf der 3D-Ansicht, die dreht.
let wischStart = null;
document.addEventListener("pointerdown", (e) => { wischStart = e.target.closest?.("#i-bild img") ? e.clientX : null; });
document.addEventListener("pointerup", (e) => {
  if (wischStart == null) return;
  const dx = e.clientX - wischStart;
  wischStart = null;
  if (Math.abs(dx) > 40) galerieBlaettern(dx < 0 ? 1 : -1);
});

// Bild aus der Zwischenablage: Bildschirmfoto, Bild aus dem Browser kopiert.
document.addEventListener("paste", (e) => {
  const tippt = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "");
  const bilder = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
  if (tippt || !bilder.length || !zustand.gewaehlt || !$("#i-galerie")) return;
  e.preventDefault();
  bilderHochladen(bilder);
});

// Die Programme für die Hover-Knöpfe in Liste und Karten: synchron zur Hand, weil die Zeilen
// als Text gebaut werden. Nach dem Laden und nach geänderten Einstellungen neu zeichnen.
let programmDaten = null;
function programmeAktualisieren() {
  programmCache = null;
  return ladeProgramme().then((p) => { programmDaten = p; raster.zeichne(); });
}

// Zeichensprache wie die Ansichtsleiste links: Linie, flach, einfarbig (16 × 16, 1,4 px).
const HV_ICONS = {
  slicer: '<svg viewBox="0 0 16 16"><path d="M8 2 14 5 8 8 2 5z"/><path d="M2 8l6 3 6-3"/><path d="M2 11l6 3 6-3"/></svg>',
  cad: '<svg viewBox="0 0 16 16"><path d="M8 1.5 14 4.7v6.6L8 14.5 2 11.3V4.7z"/><path d="M2 4.7 8 8l6-3.3M8 8v6.5"/></svg>',
};

// Beim Überfahren: im Slicer / im CAD öffnen. Nur, wo es geht (Datei da, Programm für das Format da).
function hoverAktionen(m) {
  if (!programmDaten || m.fehlt || m.fehler || zustand.ansicht === "papierkorb") return "";
  const knoepfe = programmKnoepfe(m, programmDaten);
  return knoepfe ? `<div class="hv">${knoepfe}</div>` : "";
}

// Slicer und CAD als Symbolknöpfe — dieselben in der Liste (beim Darüberfahren) und im Inspektor (immer).
function programmKnoepfe(m, programmDaten) {
  const { je } = programmeFuer(m, programmDaten);
  const knoepfe = ["slicer", "cad"].map((a) => {
    if (a === "cad" && geslict(m)) return "";
    if (je[a]?.length) {
      const p = je[a][0];
      // Der Knopf startet nur den Standard-Slicer. Kennt der das Format nicht (SuperSlicer kein STEP), springt kein anderer ein — die übrigen
      // stehen im Menü „Öffnen mit“, wo man sie ausdrücklich wählt.
      if (a === "slicer" && !p.standard && programmDaten.programme.some((x) => x.art === "slicer" && x.standard)) return "";
      return `<button type="button" class="hv-btn" data-hv="${esc(p.pfad)}" data-hv-id="${esc(m.id)}" data-hv-art="${a}" title="In ${esc(p.name)} öffnen" aria-label="In ${esc(p.name)} öffnen">${HV_ICONS[a]}</button>`;
    }
    // Gar kein Programm dieser Art eingerichtet: der Knopf bleibt da, gedämpft, und führt in die Einstellungen —
    // sonst findet niemand heraus, warum er fehlt. (Kann nur das Format nicht, bleibt er weg.)
    if (programmDaten.programme.some((p) => p.art === a)) return "";
    // Ein Format, das kein Programm dieser Art je öffnet (FCStd im Slicer), bekommt auch keinen gedämpften Knopf: einrichten liesse sich nichts.
    if (programmDaten.moeglich && !(programmDaten.moeglich[a] || []).includes(m.format)) return "";
    const name = programmDaten.arten?.[a] || a;
    return `<button type="button" class="hv-btn leer" data-hv-einrichten="1" data-hv-art="${a}" title="Noch kein ${esc(name)} eingerichtet — in den Einstellungen wählen" aria-label="${esc(name)} einrichten">${HV_ICONS[a]}</button>`;
  }).join("");
  return knoepfe;
}

let programmCache = null;
function ladeProgramme() {
  if (!programmCache) programmCache = api("/api/programme").catch(() => ({ programme: [], standard: {}, arten: {} }));
  return programmCache;
}

// Hauptknopf mit dem Standardprogramm des Formats, daneben die übrigen,
// die das Format können, und immer „mit dem System“ — so bleibt keine
// Datei ohne Weg nach draussen, auch wenn nichts erkannt wurde.
// Je Art (Slicer, CAD) die Programme, die das Format öffnen, das
// Standardprogramm der Art vorn. Slicen und Bearbeiten sind verschiedene
// Absichten — deshalb zwei Wege statt eines „Öffnen“.
const ART_SYMBOL = { slicer: "🖨", cad: "📐" };
// Ein geslictes 3MF (Platten mit G-Code) versteht nur der Slicer: kein CAD-Programm, und solange ein Slicer da ist auch nicht das
// Standardprogramm des Rechners — das ist für 3MF meist ein CAD (Tester 4.11.2026: FreeCAD und SolidCraft scheiterten daran).
const geslict = (m) => m.geslict ?? m.gcode === "3mf";
const nurSlicer = (m, je) => geslict(m) && je.slicer?.length > 0;
// Name für Menüs: bei zwei gleichnamigen Programmen mit Herkunft (Flatpak, AppImage …), sonst nur der Name.
const progName = (p, liste) => liste.filter((x) => x.name === p.name).length > 1 && p.ort ? `${p.name} (${p.ort})` : p.name;
function programmeFuer(m, prog) {
  const std = prog.programme.find((p) => p.pfad === prog.standard[m.format]);
  const je = {};
  for (const art of Object.keys(prog.arten)) {
    const liste = art === "cad" && geslict(m) ? [] : prog.programme.filter((p) => p.art === art && p.formate.includes(m.format));
    je[art] = std && std.art === art ? [std, ...liste.filter((p) => p !== std)] : liste;
  }
  return { je, hauptArt: std ? std.art : null };
}

// „Öffnen mit …“ im ⋯-Menü des Inspektors: alle erkannten Programme je Art, dazu das System und die Einstellungen.
function oeffnenMitEintraege(m, prog) {
  const { je } = programmeFuer(m, prog);
  const gruppen = Object.entries(prog.arten || {}).filter(([art]) => je[art]?.length).map(([art, titel]) =>
    `<div class="menu-titel">${esc(titel.toUpperCase())}</div>${je[art].map((p) => `<button data-oeffne-pfad="${esc(p.pfad)}">${esc(progName(p, je[art]))}${p.standard ? ' <small class="dim">Standard</small>' : ""}</button>`).join("")}`).join("");
  const system = nurSlicer(m, je) ? "" : `<button id="oeffnen-system">Mit dem System öffnen</button>`;
  return `${gruppen}${system}<button id="prog-einstellen" data-art="${["step", "fcstd"].includes(m.format) ? "cad" : "slicer"}">Programme einstellen …</button>`;
}

async function modellOeffnen(body, id = $("#inspektor").dataset.id) {
  try {
    const r = await api(`/api/modelle/${id}/oeffnen`, { method: "POST", body });
    toast(r.programm ? `${r.programm} wird geöffnet …` : "Wird geöffnet …");
  } catch (err) { toast(err.message); }
}

async function aendern(id, werte) {
  try { await api(`/api/modelle/${id}`, { method: "PATCH", body: werte }); }
  catch (e) { toast(e.message); }
}

// ---------------------------------------------------------------- Dialoge

// Was an einem Modell hängt, in Worten statt Kantennamen; der Name der
// Kante steht dahinter, damit man sieht, dass es flatgraph ist, der zählt.
// „Neu in dieser Fassung“ (neuigkeiten.py): einmal nach einem Update, gemerkt im Bestand. `alle`: Klick auf die Fassung, zeigt die letzten Einträge.
// Liegt gerade ein anderes Fenster offen, wird es nicht überdeckt; ein paar Mal später noch einmal versucht.
async function neuigkeitenZeigen({ alle = false, versuch = 0 } = {}) {
  let n;
  try { n = await api("/api/neuigkeiten" + (alle ? "?alle=1" : "")); } catch { return; }
  if (!n.neu.length) return;
  if ($("#dialog").open || $("#fehlt-fenster")?.open) {
    if (versuch < 8) setTimeout(() => neuigkeitenZeigen({ alle, versuch: versuch + 1 }), 4000);
    return;
  }
  await dialog(`<h2>PartAtlas ${esc(n.version)}</h2><p class="dim">${alle ? "Zuletzt dazugekommen" : "Neu seit deinem letzten Start"}</p>
    ${n.neu.map((e) => `<h3 class="neu-fassung">${esc(e.version)}</h3><ul class="neu">${e.zeilen.map((z) => `<li>${esc(z)}</li>`).join("")}</ul>`).join("")}
    <div class="knoepfe"><button class="knopf akzent" value="ok">OK</button></div>`);
  if (!alle) api("/api/neuigkeiten/gesehen", { method: "POST" }).catch(() => {});
}
setTimeout(() => neuigkeitenZeigen(), 1200);
$("#version").style.cursor = "pointer";
$("#version").title = "Fassung — Klick zeigt, was neu ist";
$("#version").addEventListener("click", () => neuigkeitenZeigen({ alle: true }));

// „Neue Fassung verfügbar“ (aktualisierung.py): ein Zeichen neben der Fassung, wenn auf main eine höhere liegt; Klick zeigt, was darin neu ist.
// Das Nachsehen läuft im Server (git fetch) und braucht einen Moment; darum ein paar Mal früh, dann gelegentlich.
let neueFassung = null;
async function neueFassungPruefen() {
  let a;
  try { a = await api("/api/aktualisierung"); } catch { return; }
  neueFassung = a.verfuegbar ? a : null;
  const el = $("#neue-fassung");
  el.hidden = !neueFassung;
  if (neueFassung) { el.textContent = `↑ ${neueFassung.version}`; el.title = `Neue Fassung ${neueFassung.version} verfügbar — Klick zeigt, was neu ist`; }
}
$("#neue-fassung").addEventListener("click", async () => {
  if (!neueFassung) return;
  await dialog(`<h2>Neue Fassung ${esc(neueFassung.version)}</h2><p class="dim">Du hast ${esc($("#version").textContent || "")}. Das ist neu:</p>
    ${neueFassung.neu.map((e) => `<h3 class="neu-fassung">${esc(e.version)}</h3><ul class="neu">${e.zeilen.map((z) => `<li>${esc(z)}</li>`).join("")}</ul>`).join("")}
    <p class="dim">Holen: <code>git pull</code> im PartAtlas-Ordner, dann PartAtlas neu starten.</p>
    <div class="knoepfe"><button class="knopf akzent" value="ok">OK</button></div>`);
});
[8000, 30000, 90000].forEach((ms) => setTimeout(neueFassungPruefen, ms));
setInterval(neueFassungPruefen, 10 * 60 * 1000);

// Tastenkürzel auf einen Blick („?“). Die Tasten so, wie sie auf diesem Rechner heissen: ⌘ und ⌫ auf dem Mac, sonst Strg und Entf.
const MAC = /Mac|iPhone|iPad/.test(navigator.userAgentData?.platform || navigator.platform || "");
function tastenkuerzel() {
  const strg = MAC ? "⌘" : "Strg", entf = MAC ? "⌫" : "Entf";
  const k = (...t) => t.map((x) => `<kbd>${esc(x)}</kbd>`).join(" ");
  const gruppen = [
    ["In der Bibliothek", [[k("←", "↑", "→", "↓"), "Modell wechseln"], [k("Pos1") + " " + k("Ende"), "Zum ersten oder letzten"],
      [k("Umschalt") + " + " + k("↑", "↓"), "Mehrere am Stück wählen"], [k("Leertaste"), "Zur Auswahl dazu oder weg"],
      [k(strg, "A"), "Alle wählen"], [k("Enter"), "Im Programm öffnen"], [k("F2"), "Umbenennen"], [k(entf), "Aus PartAtlas entfernen"]]],
    ["Suchen", [[k("/"), "Ins Suchfeld"], [k("↓") + " oder " + k("Enter"), "Zu den Treffern"], [k("↑") + " in der ersten Reihe", "Zurück ins Suchfeld"],
      [k("Esc"), "Suche leeren"]]],
    ["Überall", [[k(strg, "Z"), "Rückgängig"], [k("Esc"), "Auswahl aufheben, schliessen"],
      [k("F1"), "Handbuch"], [k("?"), "Diese Übersicht"]]],
  ];
  dialog(`<h2>Tastenkürzel</h2>
    <div class="kuerzel">${gruppen.map(([titel, zeilen]) => `<section><h3>${esc(titel)}</h3>
      <dl>${zeilen.map(([tasten, was]) => `<dt>${tasten}</dt><dd>${esc(was)}</dd>`).join("")}</dl></section>`).join("")}</div>
    <div class="knoepfe"><button class="knopf akzent" value="ok" autofocus>OK</button></div>`);
}

// Sammel-Haken für Häkchen-Listen (Fenster wie „Archive entpacken“): `<input type="checkbox" data-sammel="name">` steuert alle mit
// `data-sammel-von="name"`; er zeigt an, leer oder „−“ (ein Teil). Die Sammel-Haken in Gruppen, Aufräumen und Tags tragen `data-teil`; das „−“
// setzt teilSetzen beim Zeichnen.
function sammelAbgleichen(wurzel = document) {
  for (const m of wurzel.querySelectorAll("[data-sammel]")) {
    const glieder = [...wurzel.querySelectorAll(`[data-sammel-von="${CSS.escape(m.dataset.sammel)}"]`)];
    const n = glieder.filter((g) => g.checked).length;
    m.checked = n > 0 && n === glieder.length;
    m.indeterminate = n > 0 && n < glieder.length;
    const zahl = m.closest("label")?.querySelector(".sammel-zahl");
    if (zahl) zahl.textContent = n && n < glieder.length ? `${n} von ${glieder.length}` : `${glieder.length}`;
  }
}
document.addEventListener("change", (e) => {
  const t = e.target;
  if (t.dataset?.sammel) {
    const wurzel = t.closest("dialog, section, body");
    wurzel.querySelectorAll(`[data-sammel-von="${CSS.escape(t.dataset.sammel)}"]`).forEach((g) => { g.checked = t.checked; });
    sammelAbgleichen(wurzel);
  } else if (t.dataset?.sammelVon) sammelAbgleichen(t.closest("dialog, section, body"));
});
const sammelKopf = (name, text = "Alle") => `<label class="sammel"><input type="checkbox" data-sammel="${name}"> ${text} <span class="sammel-zahl dim"></span></label>`;

function dialog(html) {
  const d = $("#dialog");
  $("#dialog-inhalt").innerHTML = html;
  sammelAbgleichen($("#dialog-inhalt"));
  d.showModal();
  return new Promise((ok) => d.addEventListener("close", () => ok(d.returnValue), { once: true }));
}

// Enter in einem Feld löst die Hauptaktion des Dialogs aus (wie ein Klick auf
// den farbigen Knopf), nie „Abbrechen“. Das Absenden des Formulars würde den
// ersten Knopf nehmen — und der ist Abbrechen. Felder mit data-enter nennen
// ihren eigenen Knopf; data-enter="" heisst: Enter tut dort nichts.
$("#dialog-inhalt").addEventListener("keydown", (e) => {
  const f = e.target;
  if (e.key !== "Enter" || e.isComposing || !f.matches?.("input:not([type=checkbox]):not([type=radio]):not([type=color]), select")) return;
  e.preventDefault();
  const ziel = f.dataset.enter != null ? f.dataset.enter : ".knoepfe .akzent";
  if (ziel) $("#dialog-inhalt").querySelector(ziel)?.click();
});

async function loeschen(id) {
  const m = zustand.modelle.find((x) => x.id === id) || await api(`/api/modelle/${id}`);
  const stelle = zustand.idIndex.get(id);
  if (await loeschDialog([id], `„${esc(m.name)}${esc(endung[m.format] || "")}“ aus PartAtlas entfernen?`)) await naechstesWaehlen(stelle);
}

// Nach dem Entfernen steht die Wahl auf dem Modell, das jetzt an derselben Stelle steht (wie im Dateimanager) — man kann gleich weitermachen.
async function naechstesWaehlen(stelle) {
  await ladeModelle();
  const n = zustand.modelle.length;
  if (stelle == null || !n) return waehle(null);
  const i = Math.min(stelle, n - 1);
  raster.zeigen(i);
  waehleEines(zustand.modelle[i].id);
}

// Was am Modell hängt, aus der Nachbarschaft im Graphen — damit man weiss,
// was man tut. Ankreuzen lässt sich nur, was wirklich eine Wahl ist: Tags
// und Sammlungen, an denen sonst nichts mehr hängt. Alles andere geht mit in
// den Papierkorb und kommt beim Wiederherstellen zurück.
async function loeschDialog(modelle, titel, ordner = null) {
  const v = await api("/api/stapel/loeschvorschau", { method: "POST", body: { modelle } });
  const viele = modelle.length > 1;
  const nurT = v.tags.filter((t) => !t.sonst), andereT = v.tags.filter((t) => t.sonst);
  const nurS = v.sammlungen.filter((x) => !x.sonst), andereS = v.sammlungen.filter((x) => x.sonst);
  const zeile = (symbol, html) => `<div class="lz"><span class="lz-s">${symbol}</span><div>${html}</div></div>`;
  const dateien = v.dateien.length
    ? zeile("📄", `${v.dateien.length === 1 ? "<b>Die Datei</b> bleibt in ihrem Ordner liegen" : `<b>${v.dateien.length} Dateien</b> bleiben in ihren Ordnern liegen`}:
        <ul>${v.dateien.slice(0, 6).map((d) => `<li>${esc(d)}</li>`).join("")}${v.dateien.length > 6 ? `<li>… und ${v.dateien.length - 6} weitere</li>` : ""}</ul>`)
    : zeile("📄", "Keine Datei auf der Platte (fehlt schon).");
  const bilder = v.bilder ? zeile("🖼", `<b>${v.bilder} eigene${v.bilder === 1 ? "s Bild" : " Bilder"}</b> gehen mit.`) : "";
  const baugruppen = v.baugruppen.length ? zeile("⚠", `<b>Steckt in ${v.baugruppen.length === 1 ? "einer Baugruppe" : `${v.baugruppen.length} Baugruppen`}</b> — fehlt dort in der Stückliste, bis es zurückkommt:
      <ul>${v.baugruppen.map((b) => `<li>🧩 ${esc(b.name)} · ${b.menge}×${viele ? ` (${b.teile.map(esc).join(", ")})` : ""}</li>`).join("")}</ul>`) : "";
  const schlange = v.warteschlange ? zeile("☰", `${viele ? `${v.warteschlange} davon stehen` : "Steht"} in der Warteschlange und ${viele ? "fallen" : "fällt"} heraus.`) : "";
  const sammlungen = v.sammlungen.length ? zeile("▤", `${viele ? "In" : "Steht in"} ${v.sammlungen.length === 1 ? "einer Sammlung" : `${v.sammlungen.length} Sammlungen`}:
      <ul>${andereS.map((x) => `<li>${esc(x.name)} <span class="dim">· ${x.sonst} weitere Modelle bleiben</span></li>`).join("")}
        ${nurS.map((x) => `<li><label><input type="checkbox" data-mit-sammlung="${esc(x.id)}"> ${esc(x.name)} <span class="dim">· danach leer — Sammlung auch löschen</span></label></li>`).join("")}</ul>`) : "";
  const tags = v.tags.length ? zeile("#", `Tags: ${andereT.map((t) => `<span class="chip">#${esc(t.name)} <span class="dim">${t.sonst}</span></span>`).join(" ")}
      ${nurT.length ? `<div class="lz-wahl"><label><input type="checkbox" id="mit-tags"> Tags, die nur ${viele ? "diese Modelle haben" : "dieses Modell hat"}, ganz löschen:
        ${nurT.map((t) => `<span class="chip">#${esc(t.name)}</span>`).join(" ")}</label>
        <p class="lz-warn" hidden>Kommen beim Wiederherstellen nicht mit zurück.</p></div>` : ""}`) : "";
  const o = ordner?.inhalt;
  const ordnerZeile = !o ? "" : zeile("📁", `<b>Der Ordner bleibt mit allem, was darin liegt, auf der Platte.</b>${o.andere_n ? ` Darin liegen auch ${o.andere_n} ${o.andere_n === 1 ? "andere Datei" : "andere Dateien"}, die keine Modelle sind.` : ""}${o.mehrfach.length ? `<br>${o.mehrfach.length} ${o.mehrfach.length === 1 ? "Modell hat" : "Modelle haben"} eine Kopie ausserhalb und bleiben in PartAtlas.` : ""}`);
  const a = await dialog(`<h2>${titel}</h2>
    <p class="dim">Das Modell kommt in den Papierkorb von PartAtlas und ist damit aus PartAtlas entfernt. <b>Die Dateien bleiben unverändert in ihren
      Ordnern</b> — PartAtlas löscht und verschiebt nichts. „Wiederherstellen“ nimmt das Modell wieder auf.</p>
    <div class="loesch-liste">${ordnerZeile}${dateien}${bilder}${baugruppen}${schlange}${sammlungen}${tags}</div>
    <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf gefahr" value="ja" autofocus>Aus PartAtlas entfernen</button></div>`);
  if (a !== "ja") return false;
  const wahl = {
    tags: $("#mit-tags")?.checked ? nurT.map((t) => t.name) : [],
    sammlungen: [...document.querySelectorAll("[data-mit-sammlung]:checked")].map((x) => x.dataset.mitSammlung),
  };
  if (ordner) {
    try { return await api("/api/ordner/loeschen", { method: "POST", body: { id: ordner.id, ...wahl } }); }
    catch (e) { toast(e.message); return false; }
  }
  try {
    entferntMelden(modelle, await api("/api/stapel", { method: "POST", body: { aktion: "loeschen", modelle, wert: wahl } }));
    return true;
  } catch (e) { toast(e.message); return false; }
}

// Nach dem Entfernen (Löschdialog, Entf, Ziehen auf den Papierkorb): Rückgängig und der Weg zum Papierkorb gleich in der Meldung — ein Tester löschte
// versehentlich und fand das Modell nicht wieder; neu einlesen holt es bewusst nicht zurück (es soll ja weg bleiben). Derselbe Schritt für den
// Knopf und für Strg+Z (rueckgaengig): einmal zurück, nicht zweimal.
function entferntMelden(modelle, r) {
  if (r.fehler.length) return toast(`${modelle.length - r.fehler.length} entfernt, ${r.fehler.length} nicht: ${r.fehler[0].fehler}`);
  ordnerAktion.letzte = { rueck: () => api("/api/stapel", { method: "POST", body: { aktion: "wiederherstellen", modelle } }) };
  toast(`${modelle.length > 1 ? `${anzahl(modelle.length)} Modelle aus PartAtlas entfernt, die Dateien bleiben.` : "Aus PartAtlas entfernt, die Datei bleibt."} Zurückholen: hier oder im Papierkorb 🗑 links.`,
        { aktionen: [["Rückgängig", rueckgaengig], ["Papierkorb", () => document.querySelector('[data-ansicht="papierkorb"]')?.click()]], dauer: 9000 });
}

// Ein Modell aus dem Papierkorb endgültig aus dem Katalog nehmen. Einzeln und mit eingetipptem Wort, weil es nicht zurückkommt; vorher
// legt der Server eine Sicherung an. Liegt die Datei noch im Ordner, sagt der Dialog, dass sie beim nächsten Einlesen wiederkommt.
async function endgueltigEntfernen(id) {
  let v;
  try { v = await api(`/api/modelle/${id}/endgueltig`); } catch (e) { return toast(e.message); }
  const datei = v.im_ordner.length
    ? `<p><b>Die Datei bleibt in ihrem Ordner</b> — PartAtlas löscht sie nicht. Beim nächsten Einlesen erscheint sie deshalb wieder, als neues
        Modell ohne Tags, Drucke und Bilder:</p><ul>${v.im_ordner.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>
       <p class="dim">Soll sie nicht mehr in PartAtlas auftauchen, lass das Modell besser im Papierkorb.</p>`
    : `<p class="dim">Die Datei liegt nicht mehr in einem eingetragenen Ordner.</p>`;
  const a = await dialog(`<h2>„${esc(v.name)}“ endgültig entfernen?</h2>
    <p>Das Modell verschwindet aus dem Papierkorb und lässt sich dort nicht mehr wiederherstellen — mit seinen Tags, Drucken und
      Verknüpfungen. Vorher legt PartAtlas eine Sicherung der Datenbank an.</p>
    ${datei}
    ${v.bilder ? `<p class="dim">${v.bilder === 1 ? "Das eigene Bild kommt" : `Die ${v.bilder} eigenen Bilder kommen`} ins Archiv des Bestands (vault_archive), nicht weg.</p>` : ""}
    <p>Zum Bestätigen <b>entfernen</b> eintippen:</p>
    <input type="text" id="endgueltig-wort" autocomplete="off" data-enter="#endgueltig-ja">
    <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf gefahr" id="endgueltig-ja" value="ja" disabled>Endgültig entfernen</button></div>`);
  if (a !== "ja") return;
  try {
    await api(`/api/modelle/${id}/endgueltig`, { method: "POST", body: { bestaetigung: $("#endgueltig-wort").value } });
    toast("Endgültig entfernt.");
    waehle(null);
  } catch (e) { toast(e.message); }
}

$("#dialog-inhalt").addEventListener("input", (e) => {
  if (e.target.id === "endgueltig-wort") $("#endgueltig-ja").disabled = e.target.value.trim().toLowerCase() !== "entfernen";
});

// ---------------------------------------------------------------- Ganzer Name beim Darüberfahren
// Über einem gekürzten Namen zeigt sich nach 250 ms der ganze (Anwender, 25.11.2026) — der Hinweis des Browsers (title) kommt erst nach etwa
// einer Sekunde. Nur wenn wirklich gekürzt ist; der title ruht so lange, damit nicht beide erscheinen.
const NAMENS_ZIEL = ".karte .name, .zeile-k .k-name, .zeile-l > span:nth-child(3)";
const namensTip = { el: null, zeit: null };
function namensTipWeg() {
  clearTimeout(namensTip.zeit);
  const el = namensTip.el;
  if (el && el.dataset.titel !== undefined) { el.title = el.dataset.titel; delete el.dataset.titel; }
  namensTip.el = null;
  const tip = $("#namens-tip");
  if (tip) tip.hidden = true;
}
document.addEventListener("mouseover", (e) => {
  const el = e.target.closest?.(NAMENS_ZIEL);
  if (el === namensTip.el) return;
  namensTipWeg();
  if (!el || e.target.closest("[data-staende]")) return;
  namensTip.el = el;
  namensTip.zeit = setTimeout(() => {
    const gekuerzt = [el, ...el.querySelectorAll(".n-text, .n-anf")].some((x) => x.scrollWidth > x.clientWidth + 1 || x.scrollHeight > x.clientHeight + 1);
    if (!gekuerzt || !el.isConnected) return;
    let tip = $("#namens-tip");
    if (!tip) {
      tip = Object.assign(document.createElement("div"), { id: "namens-tip" });
      tip.setAttribute("role", "tooltip");
      document.body.appendChild(tip);
    }
    tip.textContent = (el.title || el.dataset.titel || "") + (el.querySelector(".endung")?.textContent || "");
    el.dataset.titel = el.title;
    el.removeAttribute("title");
    tip.hidden = false;
    const r = el.getBoundingClientRect();
    tip.style.left = `${Math.max(4, Math.min(r.left, innerWidth - tip.offsetWidth - 4))}px`;
    tip.style.top = `${r.bottom + 4 + tip.offsetHeight > innerHeight ? r.top - tip.offsetHeight - 4 : r.bottom + 4}px`;
  }, 250);
});
for (const art of ["scroll", "mousedown", "keydown"]) document.addEventListener(art, namensTipWeg, true);

// ---------------------------------------------------------------- Umbenennen an Ort und Stelle (wie im Explorer)
// Ein Feld genau über dem Namen — in der Kachel, der Zeile, den Karten oder oben im Inspektor; markiert ist der Name ohne Endung (die
// bleibt). Enter oder ein Klick daneben übernimmt, Esc bricht ab, eine Ablehnung meldet sich und lässt das Feld offen. Das Feld liegt
// über der Seite und folgt seinem Namen beim Rollen: das virtuelle Raster zeichnet Kacheln neu, ein Feld darin ginge dabei verloren.
const NAMEN_IN = [".karte[data-id=\"ID\"] .name", ".zeile-k[data-id=\"ID\"] .k-name", ".zeile-l[data-id=\"ID\"] > span:nth-child(3)",
                  "#inspektor[data-id=\"ID\"] .i-name"];
const NAMEN_SELEKTOR = ".karte .name, .zeile-k .k-name, .zeile-l > span:nth-child(3), #inspektor .i-name";
const sichtbar = (el) => { const b = el?.getBoundingClientRect(); return b && b.width > 0 && b.bottom > 0 && b.top < innerHeight; };

async function umbenennen(id, el, vorschlag) {
  const muster = el ? NAMEN_IN.find((x) => el.matches(x.replace(/\[data-id="ID"\]/, "").trim())) : null;
  const wo = muster ? muster.replace("ID", CSS.escape(id))
    : NAMEN_IN.map((x) => x.replace("ID", CSS.escape(id))).find((x) => sichtbar(document.querySelector(x)));
  if (!wo) return;
  const m = zustand.modelle.find((x) => x.id === id) || await api(`/api/modelle/${encodeURIComponent(id)}`);
  const alt = m.name;
  const ziel = () => document.querySelector(wo);
  const feld = document.createElement("input");
  feld.type = "text";
  feld.className = "namens-feld";
  feld.spellcheck = false;
  feld.setAttribute("aria-label", `Neuer Name für ${alt}`);
  feld.value = vorschlag ?? alt;
  const stil = getComputedStyle(ziel());
  feld.style.font = stil.font;
  const legen = () => {
    const z = ziel();
    if (!z || !sichtbar(z)) { feld.style.visibility = "hidden"; return; }
    const b = z.getBoundingClientRect();
    Object.assign(feld.style, { visibility: "", left: `${b.left - 3}px`, top: `${b.top - 2}px`, width: `${Math.max(b.width + 6, 140)}px`, height: `${b.height + 4}px` });
  };
  document.body.append(feld);
  legen();
  addEventListener("scroll", legen, true);
  addEventListener("resize", legen);
  feld.focus();
  feld.select();
  let fertig = false;
  const ende = async (uebernehmen) => {
    if (fertig) return;
    fertig = true;
    removeEventListener("scroll", legen, true);
    removeEventListener("resize", legen);
    const name = feld.value.trim();
    feld.remove();
    if (!uebernehmen || name === alt) return;
    try {
      await api(`/api/modelle/${encodeURIComponent(id)}`, { method: "PATCH", body: { name } });
      ordnerAktion.letzte = { rueck: () => api(`/api/modelle/${encodeURIComponent(id)}`, { method: "PATCH", body: { name: alt } }) };
      toast(`„${alt}“ umbenannt in „${name}“.`, { aktionen: [["Rückgängig", rueckgaengig]], dauer: 8000 });
      if (zustand.angezeigt === id) { zustand.angezeigt = null; waehle(id); }
    } catch (err) {
      toast(err.message, { dauer: 6000 });
      umbenennen(id, ziel(), name);          // weiter im Feld, mit dem, was getippt war
    }
  };
  feld.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") { e.preventDefault(); ende(true); }
    if (e.key === "Escape") { e.preventDefault(); ende(false); }
  });
  feld.addEventListener("blur", () => ende(true));
  for (const art of ["click", "mousedown", "dblclick", "pointerdown"]) feld.addEventListener(art, (e) => e.stopPropagation());
}

// Langsamer zweiter Klick wie im Explorer: ein Klick auf den Namen eines schon gewählten Eintrags (Ordner im Baum, Modell in der Liste
// oder oben im Inspektor) öffnet nach einer Pause das Namensfeld. Ein Doppelklick, Ziehen oder eine Taste dazu brechen ab; der erste Klick
// auf einen nicht gewählten Eintrag wählt ihn nur.
const langsam = { zeit: 0, ziel: null };
document.addEventListener("pointerdown", (e) => {
  clearTimeout(langsam.zeit);
  langsam.ziel = null;
  if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || zustand.ansicht === "papierkorb") return;
  const o = e.target.closest?.(".baum .eintrag[data-ordner]:not([data-wurzel])");
  if (o) {
    if (o.classList.contains("aktiv") && !e.target.closest(".pfeil")) langsam.ziel = { ordner: o.dataset.ordner };
    return;
  }
  if (e.target.closest?.("[data-staende]")) return;
  const n = e.target.closest?.(NAMEN_SELEKTOR);
  const id = n && (n.closest("[data-id]")?.dataset.id || $("#inspektor").dataset.id);
  if (id && zustand.auswahl.size <= 1 && (zustand.gewaehlt === id || n.closest("#inspektor")) && zustand.angezeigt === id) langsam.ziel = { id, n };
}, true);
document.addEventListener("click", (e) => {
  const z = langsam.ziel;
  langsam.ziel = null;
  if (!z || e.detail > 1) return;
  langsam.zeit = setTimeout(() => (z.ordner ? ordnerUmbenennenStart(z.ordner) : umbenennen(z.id, z.n.isConnected ? z.n : null)), 500);
}, true);
for (const art of ["dblclick", "dragstart", "keydown"]) document.addEventListener(art, () => clearTimeout(langsam.zeit), true);

async function wurzelNeu() {
  $("#import-menu").hidden = true;
  let pfad;
  try { pfad = await ordnerAuswahl(); } catch (e) { return toast(e.message); }
  if (!pfad) return;
  // Erst zeigen, was kommt (wie pDMS), dann einlesen.
  let u;
  try { u = await api("/api/wurzeln/uebersicht", { method: "POST", body: { pfad } }); } catch (e) { return toast(e.message); }
  const frage = await dialog(u.modelle
    ? `<h2>Ordner einlesen?</h2><p><code>${esc(u.pfad)}</code></p>
      <p><b>${u.vollstaendig ? "" : "Über "}${anzahl(u.modelle)} ${u.modelle === 1 ? "Modelldatei" : "Modelldateien"}</b>: ${formatListe(u.je_format)}</p>
      <p class="dim">Die Dateien bleiben, wo sie sind. Während des Einlesens siehst du, wie weit es ist.</p>
      <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf akzent" value="ja">Einlesen</button></div>`
    : `<h2>Ordner ohne Modelle</h2><p>In diesem Ordner liegen keine Modelldateien (3MF, STL, OBJ, STEP, FCStd).</p>
      <p class="dim">${esc(u.pfad)}</p>
      <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf" value="ja">Trotzdem hinzufügen</button></div>`);
  if (frage !== "ja") return;
  try {
    const r = await api("/api/wurzeln", { method: "POST", body: { pfad } });
    zustand.hatWurzeln = true;
    zeichneLeer();
    ladeSeite();
    einlesenGestartet(r.lauf);
  } catch (e) { toast(e.message); }
}

// Der Ordnerdialog des Rechners — oder, wenn es keinen gibt oder er sich nicht zeigt, der eigene Ordnerbaum. Unter Windows kann der
// Dialog hinter dem Browser aufgehen, ohne dass PartAtlas das merkt (Anwender, 12.10.2026): dann sieht „+“ tot aus. Darum bietet nach
// drei Sekunden ein Hinweis den eigenen Ordnerbaum an; der Knopf schliesst den Dialog des Rechners.
async function ordnerAuswahl(ueberschrift, knopf) {
  let imProgramm = false;
  const h = document.createElement("div");
  h.className = "toast";
  h.id = "dialog-hinweis";
  h.hidden = true;
  h.innerHTML = `Der Ordnerdialog ist offen — schau in der Taskleiste nach. <button type="button">Stattdessen hier wählen</button>`;
  document.body.append(h);
  const zeit = setTimeout(() => { h.hidden = false; }, 3000);
  h.querySelector("button").onclick = () => { imProgramm = true; h.hidden = true; api("/api/wurzeln/waehlen/abbrechen", { method: "POST" }).catch(() => {}); };
  let w;
  try { w = await api("/api/wurzeln/waehlen", { method: "POST" }); } finally { clearTimeout(zeit); h.remove(); }
  if (imProgramm || w.keinDialog) return ordnerWaehler(ueberschrift, knopf);
  return w.abgebrochen ? null : w.pfad;
}

// Rückfall, wenn der Rechner keinen Ordnerdialog hat: Sprungziele links, Unterordner
// zum Hineinklicken, unten wie viele Modelldateien darin liegen.
const ow = { pfad: null };
async function ordnerWaehler(ueberschrift = "Wurzelordner hinzufügen", knopf = "Diesen Ordner hinzufügen") {
  const fertig = dialog(`<h2>${esc(ueberschrift)}</h2>
    <p class="dim">Wird rekursiv gescannt; versteckte Ordner (.name) bleiben aussen vor.</p>
    <div id="ow" class="ow"><div class="dim">Lade …</div></div>
    <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf akzent" value="ja" id="ow-ok" disabled>${esc(knopf)}</button></div>`);
  $("#dialog").classList.add("breit");
  owLaden(null);
  const a = await fertig;
  $("#dialog").classList.remove("breit");
  return a === "ja" ? ow.pfad : null;
}

async function owLaden(pfad) {
  let d;
  try { d = await api("/api/durchsuchen" + (pfad ? "?pfad=" + encodeURIComponent(pfad) : "")); }
  catch (e) { return toast(e.message); }
  ow.pfad = d.pfad;
  const anzahl = d.modelle === null ? `<span class="dim">Wähle den Ordner, in dem deine Modelle liegen.</span>`
    : d.modelle ? `<b>${d.vollstaendig ? "" : "mehr als "}${d.modelle.toLocaleString("de-DE")} Modelldateien</b> in diesem Ordner und seinen Unterordnern`
    : `<span class="dim">Keine Modelldateien in diesem Ordner.</span>`;
  $("#ow").innerHTML = `<div class="ow-grid">
      <div class="ow-ziele">${d.sprungziele.map((z) => `<button type="button" class="${z.pfad === d.pfad ? "an" : ""}" data-ow-pfad="${esc(z.pfad)}">
        ${z.art === "home" ? "🏠" : z.art === "laufwerk" ? "💽" : "📁"} ${esc(z.name)}</button>`).join("")}</div>
      <div class="ow-liste">
        <div class="ow-pfad">${d.eltern ? `<button type="button" class="knopf klein" data-ow-pfad="${esc(d.eltern)}" title="Übergeordneter Ordner">⬆</button>` : ""}<code>${esc(d.pfad)}</code></div>
        <div class="ow-ordner">${d.ordner.map((o) => `<button type="button" data-ow-pfad="${esc(o.pfad)}">📁 ${esc(o.name)}</button>`).join("") || '<div class="dim">Keine Unterordner.</div>'}</div>
      </div></div>
    <div class="ow-fuss">${anzahl}</div>`;
  $("#ow-ok").disabled = d.modelle === null;     // Wurzelverzeichnis und Systemordner lassen sich nicht hinzufügen
}

document.addEventListener("click", (e) => {
  const z = e.target.closest?.("[data-ow-pfad]");
  if (z) return owLaden(z.dataset.owPfad);
});

// ---------------------------------------------------------------- Ereignisse

document.addEventListener("click", async (e) => {
  const t = e.target;
  const wahl = t.closest("[data-wahl]");
  if (wahl) { e.stopPropagation(); return waehleAus(wahl.dataset.wahl, e.shiftKey, { dazu: true }); }
  const gw = t.closest("[data-gruppe-wahl]");
  if (gw) {
    e.stopPropagation();
    const g = zustand.gruppen.find((x) => x.key === gw.dataset.gruppeWahl);
    if (g) {
      const ids = zustand.modelle.slice(g.start, g.start + g.n).map((m) => m.id);
      const alle = ids.every((id) => zustand.auswahl.has(id));
      ids.forEach((id) => (alle ? zustand.auswahl.delete(id) : zustand.auswahl.add(id)));
      zeichneStapel();
      raster.zeichne();
    }
    return;
  }
  const pf = t.closest("[data-pfad]");
  if (pf) { Object.assign(zustand, { ordner: pf.dataset.pfad, ansicht: "alle", sammlung: "", eingeklappt: new Set() }); return ansichtLaden(); }
  const go = t.closest("[data-gruppe-ordner]");
  if (go) {
    const id = go.dataset.gruppeOrdner;
    // Die Seitenleiste zeigt den Weg dorthin offen.
    const teile = id.split("/");
    for (let i = 1; i < teile.length; i++) zustand.offen.add(teile.slice(0, i).join("/"));
    localStorageSchreiben("offen", JSON.stringify([...zustand.offen]));
    Object.assign(zustand, { ordner: id, ansicht: "alle", sammlung: "", eingeklappt: new Set() });
    return ansichtLaden();
  }
  const gk = t.closest("[data-gruppe]");
  if (gk) {
    const key = gk.dataset.gruppe;
    if (zustand.eingeklappt.has(key)) zustand.eingeklappt.delete(key); else zustand.eingeklappt.add(key);
    return raster.neu();
  }
  if (t.closest("[data-hv-einrichten]")) {
    e.stopImmediatePropagation();
    // Der Reiter der Art, deren gedämpfter Knopf angeklickt wurde (Slicer oder CAD).
    localStorageSchreiben("einstellungen-abschnitt", t.closest("[data-hv-einrichten]").dataset.hvArt === "cad" ? "cad" : "slicer");
    return einstellungen();
  }
  const hv = t.closest("[data-hv]");
  if (hv) { e.stopImmediatePropagation(); return modellOeffnen({ pfad: hv.dataset.hv }, hv.dataset.hvId); }
  const sz = t.closest("[data-staende]");
  if (sz) {
    e.stopImmediatePropagation();
    const k = sz.dataset.staende;
    zustand.staendeOffen.has(k) ? zustand.staendeOffen.delete(k) : zustand.staendeOffen.add(k);
    return listeAnwenden();
  }
  const st = t.closest("[data-stapel]");
  if (st) return stapelAktion(st.dataset.stapel, undefined, st);
  const lay = t.closest("[data-layout]");
  if (lay) {
    zustand.layout = lay.dataset.layout;
    localStorageSchreiben("layout", zustand.layout);
    document.querySelectorAll("[data-layout]").forEach((b) => b.classList.toggle("an", b.dataset.layout === zustand.layout));
    kachelKnopfZeigen();
    $("#gruppierung").value = zustand.gruppierung;
    if (zustand.leiste) zeichneLeiste(zustand.leiste);     // der Sammel-Haken: in der Liste im Spaltenkopf, sonst in der Leiste
    $("#raster").scrollTop = 0;
    return raster.neu();
  }
  if (t.closest(".lk-griff")) return;          // Ziehen an der Spaltengrenze sortiert nicht
  if (t.closest("#spalten-knopf")) { zustand.spaltenMenu = !zustand.spaltenMenu; $("#spalten-menu").hidden = !zustand.spaltenMenu; return; }
  if (t.closest("#spalten-vorgabe")) {
    zustand.spalten = [...SPALTEN_VORGABE]; localStorageSchreiben("spalten", JSON.stringify(zustand.spalten));
    zustand.breiten = {}; localStorageSchreiben("spaltenBreiten", "{}");
    spaltenRaster(); zeichneListenkopf(); return raster.zeichne();
  }
  if (t.closest("#spalten-menu")) return;
  if (zustand.spaltenMenu) { zustand.spaltenMenu = false; $("#spalten-menu").hidden = true; }      // Klick daneben schliesst
  const sort = t.closest("[data-sortiere]");
  if (sort) { sortierungWaehlen(sort.dataset.sortiere); sortiere.angeklickt = true; return ladeModelle(); }
  const zeileListe = t.closest(".zeile-l, .zeile-k");
  if (zeileListe && (e.ctrlKey || e.metaKey || e.shiftKey)) return klickMitTaste(zeileListe.dataset.id, e);
  if (zeileListe) return waehleEines(zeileListe.dataset.id);
  const herz = t.closest("[data-herz]");
  if (herz) {
    e.stopPropagation();
    const m = zustand.modelle.find((x) => x.id === herz.dataset.herz);
    if (m) { m.favorit = !m.favorit; raster.zeichne(); await aendern(m.id, { favorit: m.favorit }); }
    return;
  }
  const klappe = t.closest("[data-klappe]");
  if (klappe && (klappe.classList.contains("auf") || klappe.classList.contains("zu"))) {
    const id = klappe.dataset.klappe;
    zustand.offen.has(id) ? zustand.offen.delete(id) : zustand.offen.add(id);
    localStorageSchreiben("offen", JSON.stringify([...zustand.offen]));
    ladeSeite();
    return;
  }
  const gcodeZeichen = t.closest("[data-gcode-oeffnen]");
  if (gcodeZeichen) {                                  // Kachel oder Zeile wählen und den Reiter öffnen, in dem der G-Code steht
    const id = gcodeZeichen.closest("[data-id]")?.dataset.id;
    if (id) { localStorageSchreiben("reiter", gcodeZeichen.dataset.gcodeOeffnen === "druck" ? "drucke" : "slicer"); await waehle(id); }
    return;
  }
  const k = t.closest(".karte");
  if (k && (e.ctrlKey || e.metaKey || e.shiftKey)) return klickMitTaste(k.dataset.id, e);
  if (k) return waehleEines(k.dataset.id);
  const ansicht = t.closest("[data-ansicht]");
  if (ansicht) return navigiere(() => { Object.assign(zustand, { ansicht: ansicht.dataset.ansicht, ordner: "", tags: new Set(), material: new Set(), format: "", sammlung: "" }); return ansichtLaden(); });
  if (t.closest("#zum-lager")) return navigiere(() => { Object.assign(zustand, { ansicht: "lager", ordner: "", tags: new Set(), material: new Set(), format: "", sammlung: "" }); return ansichtLaden(); });
  if (t.closest("#lager")) return navigiere(() => { Object.assign(zustand, { ansicht: "lager", ordner: "", tags: new Set(), material: new Set(), format: "", sammlung: "" }); return ansichtLaden(); });
  const rail = t.closest("[data-rail]");
  if (rail) return navigiere(() => { Object.assign(zustand, { ansicht: rail.dataset.rail === "bereinigen" ? bereinigenStart() : "alle", ordner: "", tags: new Set(), material: new Set(), format: "", sammlung: "" }); return ansichtLaden(); });
  const ordner = t.closest("[data-ordner]");
  if (ordner) return navigiere(() => { Object.assign(zustand, { ordner: ordner.dataset.ordner, ansicht: "alle", sammlung: "" }); return ansichtLaden(); });
  const sammlung = t.closest("[data-sammlung]");
  if (sammlung) return navigiere(() => { Object.assign(zustand, { sammlung: sammlung.dataset.sammlung, ansicht: "alle", ordner: "", tags: new Set(), material: new Set(), format: "" }); return ansichtLaden(); });
  const springe = t.closest("[data-springe]");
  if (springe) return springeZu(springe.dataset.springe, springe.dataset.id);
  const geheReiter = t.closest("[data-gehe-reiter]");
  if (geheReiter) return reiterWaehlen(geheReiter.dataset.geheReiter);
  const wsWeg = t.closest("[data-ws-weg]");
  if (wsWeg) { await api(`/api/warteschlange/${wsWeg.dataset.wsWeg}`, { method: "DELETE" }); return; }
  const wsWaehle = t.closest("[data-ws-waehle]");
  if (wsWaehle) return waehle(wsWaehle.dataset.wsWaehle);
  const sammlungWeg = t.closest("[data-sammlung-weg]");
  if (sammlungWeg) {
    await api(`/api/sammlungen/${sammlungWeg.dataset.sammlungWeg}/modelle/${$("#inspektor").dataset.id}`, { method: "DELETE" });
    return;
  }
  const tagWahl = t.closest("[data-tags-zeigen]");
  if (tagWahl) { localStorageSchreiben("tags_alle", tagWahl.dataset.tagsZeigen === "alle" ? "1" : "0"); return zeichneTagListe(); }
  const tag = t.closest("[data-tag]");
  const mat = t.closest("[data-mat]");
  if (tag || mat) {
    const [wahl, wert] = tag ? [zustand.tags, tag.dataset.tag] : [zustand.material, mat.dataset.mat];
    if (!wert) { zustand.tags.clear(); zustand.material.clear(); zustand.format = ""; }
    else if (wahl.has(wert)) wahl.delete(wert);
    else wahl.add(wert);
    if (zustand.ansicht === "papierkorb") zustand.ansicht = "alle";
    return ansichtLaden();
  }
  const fmt = t.closest("[data-format]");
  if (fmt) { zustand.format = zustand.format === fmt.dataset.format ? "" : fmt.dataset.format; return ansichtLaden(); }
  const matWahl = t.closest("[data-mat-wahl]");
  if (matWahl) { $("#s-name").value = matWahl.dataset.matWahl; return; }
  const matWeg = t.closest("[data-material-weg]");
  if (matWeg) {
    const id = $("#inspektor").dataset.id;
    await api(`/api/modelle/${id}/material/${encodeURIComponent(matWeg.dataset.materialWeg)}`, { method: "DELETE" });
    return waehle(id);
  }
  const tagWeg = t.closest("[data-tag-weg]");
  if (tagWeg) {
    const id = $("#inspektor").dataset.id;
    await api(`/api/modelle/${id}/tags/${encodeURIComponent(tagWeg.dataset.tagWeg)}`, { method: "DELETE" });
    return waehle(id);
  }
  const id = $("#inspektor").dataset.id;
  switch (t.id) {
    case "staende-auf":
      for (const st of zustand.staende.values()) zustand.staendeOffen.add(st.schluessel);
      return listeAnwenden();
    case "staende-zu":
      zustand.staendeOffen.clear();
      return listeAnwenden();
    case "entwuerfe-aus":
      zustand.ohneEntwuerfe = !zustand.ohneEntwuerfe;
      localStorageSchreiben("ohneEntwuerfe", zustand.ohneEntwuerfe ? "1" : "0");
      return ladeModelle();
    case "filter-weg": Object.assign(zustand, { ordner: "", tags: new Set(), material: new Set(), format: "", suche: "", sammlung: "", ansicht: "alle" }); $("#suche").value = ""; $("#suche-x").hidden = true; return ansichtLaden();
    case "sammlung-neu": case "sammlung-neu-2": return sammlungNeu([]);
    case "sammlung-zu-baugruppe": {
      try {
        const neu = await api("/api/baugruppen", { method: "POST", body: { aus_sammlung: zustand.sammlung } });
        await ladeBaugruppenLeiste();
        oeffneBaugruppe(neu.id);
        toast("Baugruppe angelegt — jetzt Mengen und Kaufteile ergänzen.");
      } catch (e2) { toast(e2.message); }
      return;
    }
    case "zu-baugruppe": return zuBaugruppe([id]);
    case "sammlung-umbenennen": {
      const alt = zustand.sammlungen.find((x) => x.id === zustand.sammlung);
      const a = await dialog(`<h2>Sammlung umbenennen</h2><input type="text" id="s-name" value="${esc(alt?.name)}">
        <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf akzent" value="ja">Umbenennen</button></div>`);
      if (a === "ja") await api(`/api/sammlungen/${zustand.sammlung}`, { method: "PATCH", body: { name: $("#s-name").value } }).catch((e2) => toast(e2.message));
      return;
    }
    case "sammlung-loeschen": {
      const alt = zustand.sammlungen.find((x) => x.id === zustand.sammlung);
      const a = await dialog(`<h2>Sammlung „${esc(alt?.name)}“ löschen?</h2><p>Die Modelle bleiben in PartAtlas, nur die Sammlung geht.</p>
        <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf akzent" value="ja">Löschen</button></div>`);
      if (a === "ja") { await api(`/api/sammlungen/${zustand.sammlung}`, { method: "DELETE" }); zustand.sammlung = ""; neuLaden(); }
      return;
    }
    case "ansicht-zurueck": viewer?.zuruecksetzen(); return;
    case "ansicht-als-bild": return ansichtAlsBild();
    case "ws-knopf": {
      const m = await api(`/api/modelle/${id}`);
      if (m.warteschlange != null) await api(`/api/warteschlange/${id}`, { method: "DELETE" });
      else await api("/api/warteschlange", { method: "POST", body: { modelle: [id] } });
      return;
    }
    case "import-knopf": $("#import-menu").hidden = !$("#import-menu").hidden; return;
    case "wurzel-neu": case "wurzel-neu-2": case "wurzel-neu-3": return wurzelNeu();
    case "archive-knopf": return archiveEntpacken();
    case "verschieben": {
      const ziel = await ordnerWahl("Verschieben", "Die Datei wird auf der Platte verschoben. Nichts wird überschrieben.");
      if (ziel) await modelleVerschieben([id], ziel);
      return;
    }
    case "quelle-aendern": {
      const m = await api(`/api/modelle/${id}`);
      const a = await dialog(`<h2>Quelle</h2><p class="dim">Woher das Modell stammt, z. B. Printables oder MakerWorld.</p>
        <input type="text" id="quelle-url" value="${esc(m.quelle_url || "")}" placeholder="https://…">
        <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf akzent" value="ja">Speichern</button></div>`);
      if (a === "ja") await aendern(id, { quelle_url: $("#quelle-url").value });
      return;
    }
    case "neu-einlesen-2": {
      $("#import-menu").hidden = true;
      const r = await api("/api/scan", { method: "POST" });
      return einlesenGestartet(r.lauf);
    }
    case "gedruckt": {
      // Mit Drucken führt der Knopf zu ihnen; ohne legt er einen leeren an.
      const m = zustand.modelle.find((x) => x.id === id);
      if (m && m.drucke_n) return reiterWaehlen("drucke");
      await aendern(id, { gedruckt: true });
      return waehle(id);
    }
    case "favorit": { const m = zustand.modelle.find((x) => x.id === id); await aendern(id, { favorit: !(m && m.favorit) }); return waehle(id); }
    case "entwurf": { const m = await api(`/api/modelle/${id}`); await aendern(id, { entwurf: !m.entwurf }); return waehle(id); }
    case "oeffnen-system": $("#mehr-menu").hidden = true; return modellOeffnen({ system: true });
    case "prog-einstellen": $("#mehr-menu").hidden = true; localStorageSchreiben("einstellungen-abschnitt", $("#prog-einstellen")?.dataset.art || "slicer"); return einstellungen();
    case "mehr-knopf": $("#mehr-menu").hidden = !$("#mehr-menu").hidden; return;
    case "gal-plus-menu": $("#mehr-menu").hidden = true; return $("#bild-wahl").click();
    case "vorschau-berechnen": return vorschauBerechnen(id);
    case "umbenennen": return umbenennen(id);
    case "loeschen": return loeschen(id);
    case "wiederherstellen":
      try { await api(`/api/modelle/${id}/wiederherstellen`, { method: "POST" }); toast("Wiederhergestellt."); waehle(null); }
      catch (e2) { toast(e2.message); }
      return;
    case "endgueltig": return endgueltigEntfernen(id);
    case "datei-suchen": return dateiSuchen();
    case "fehlt-entfernen": return loeschen(id);
    case "ins-archiv": case "aus-archiv":
      try { await api(`/api/modelle/${id}`, { method: "PATCH", body: { archiv: t.id === "ins-archiv" } }); }
      catch (err) { return toast(err.message); }
      toast(t.id === "ins-archiv" ? "Im Archiv — es ruht mit allem, was daran hängt." : "Zurück in PartAtlas.");
      zustand.angezeigt = null;
      return waehle(id);
    case "ohne-datei": case "ohne-datei-aus":
      // Die Markierung steht am Datei-Knoten; die Live-Meldung zeichnet nur die Liste neu, der Inspektor folgt hier.
      try { await api(`/api/modelle/${id}/ohne_datei`, { method: "POST", body: { an: t.id === "ohne-datei" } }); waehle(id); }
      catch (e2) { toast(e2.message); }
      return;
    case "thema": {
      const neu = document.documentElement.dataset.app === "dark" ? "light" : "dark";
      document.documentElement.dataset.app = neu;
      localStorageSchreiben("thema", neu);
      return;
    }
  }
  if (!t.closest(".import")) $("#import-menu").hidden = true;
  if (!t.closest(".mehr") && $("#mehr-menu")) $("#mehr-menu").hidden = true;
});

document.addEventListener("change", async (e) => {
  if (e.target.id === "mit-tags") { $(".lz-warn").hidden = !e.target.checked; return; }
  if (e.target.id === "material-dazu" && e.target.value) {
    const id = $("#inspektor").dataset.id;
    let wert = e.target.value;
    e.target.value = "";
    if (wert === "__neu") wert = await materialFrage("Neues Material");
    if (!wert) return;
    try { await api(`/api/modelle/${id}/material`, { method: "POST", body: { material: wert } }); } catch (err) { toast(err.message); }
    return waehle(id);
  }
  if (e.target.id === "sammlung-dazu" && e.target.value) {
    const id = $("#inspektor").dataset.id, sid = e.target.value;
    e.target.value = "";
    if (sid === "__neu") return sammlungNeu([id]);
    await api(`/api/sammlungen/${sid}/modelle`, { method: "POST", body: { modelle: [id] } }).catch((err) => toast(err.message));
  }
  if (e.target.id === "bild-wahl" && e.target.files.length) {
    const dateien = [...e.target.files];
    e.target.value = "";
    return bilderHochladen(dateien);
  }
  if (e.target.id === "kopf-alle" || e.target.id === "leiste-alle") return stapelAktion(e.target.checked ? "alle" : "keine");
  if (e.target.dataset?.kachelZeile) {                // Einstellungen › Ansicht: Zeile auf der Kachel an/aus, sofort
    const wahl = new Set(zustand.kachelZeilen);
    e.target.checked ? wahl.add(e.target.dataset.kachelZeile) : wahl.delete(e.target.dataset.kachelZeile);
    zustand.kachelZeilen = Object.keys(KACHEL_ZEILEN).filter((k) => wahl.has(k));
    localStorageSchreiben("kachelZeilen", JSON.stringify(zustand.kachelZeilen));
    kachelHoeheSetzen();
    return raster.neu();
  }
  if (e.target.name === "ein-kachelgroesse") return kachelGroesseSetzen(e.target.value);   // Einstellungen › Ansicht, sofort
  if (e.target.name === "ein-farbe") {                                                      // Farbschema, gemerkt in diesem Browser
    document.documentElement.dataset.farbe = e.target.value;
    return localStorageSchreiben("farbe", e.target.value);
  }
  if (e.target.id === "ein-staende") {                 // wirkt sofort, auch ohne „Speichern“
    zustand.staendeBuendeln = e.target.checked;
    localStorageSchreiben("staendeBuendeln", e.target.checked ? "1" : "0");
    return listeAnwenden();
  }
  if (e.target.id === "ein-format-etikett") {          // wirkt sofort, auch ohne „Speichern“
    zustand.formatEtikett = e.target.checked;
    localStorageSchreiben("formatEtikett", e.target.checked ? "1" : "0");
    return raster.zeichne();
  }
  if (e.target.dataset?.spalte) return spalteSetzen(e.target.dataset.spalte, e.target.checked);
  if (e.target.id === "sortierung") { zustand.sortierung = ""; sortierungWaehlen(e.target.value); sortiere.angeklickt = true; ladeModelle(); }
  if (e.target.id === "gruppierung") {
    zustand.gruppierung = e.target.value;
    zustand.eingeklappt.clear();
    localStorageSchreiben("gruppierung", zustand.gruppierung);
    ladeModelle();
  }
});

document.addEventListener("keydown", async (e) => {
  // Das Feld „＋ Tag“ (Enter, Vorschläge) bedient tagfeld.js.
  const tippt = ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement.tagName) || $("#dialog").open;
  if (e.key === "/" && !tippt) { e.preventDefault(); $("#suche").focus(); }
  // F1 wie überall unter Windows und Linux: die Hilfe — hier das Handbuch, beim Kapitel zur jetzigen Ansicht.
  if (e.key === "F1") { e.preventDefault(); handbuchOeffnen(); }
  // F2 wie im Dateimanager: was den Fokus hat, wird umbenannt — ein Ordner im Baum, sonst das gezeigte Modell.
  if (e.key === "F2" && !tippt && !document.querySelector("dialog[open]")) {
    e.preventDefault();
    const f = document.activeElement?.closest?.(".eintrag[data-ordner]");
    if (f) ordnerUmbenennenStart(f.dataset.ordner);
    else if (zustand.angezeigt && zustand.ansicht !== "papierkorb") umbenennen(zustand.angezeigt);
  }
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z" && !tippt && !document.querySelector("dialog[open]") && ordnerAktion.letzte) {
    e.preventDefault();
    rueckgaengig();
  }
  if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !tippt && !$("#dialog").open && $("#i-galerie")?.matches(":hover")) {
    e.preventDefault();
    galerieBlaettern(e.key === "ArrowRight" ? 1 : -1);
  }
  // Escape hebt die Auswahl auch aus dem Suchfeld heraus auf — nur ein
  // offener Dialog schliesst zuerst sich selbst.
  if (e.key === "Escape" && zustand.auswahl.size && !$("#dialog").open) stapelAktion("keine");
  if (!tippt && !document.querySelector("dialog[open]") && tastaturAuswahl(e)) e.preventDefault();
  // Entf (Mac: ⌫) entfernt, was gewählt ist: die Auswahl, sonst das eine angeklickte Modell — nicht nur eine Mehrfachauswahl.
  if ((e.key === "Delete" || e.key === "Backspace") && !tippt && !document.querySelector("dialog[open]") && zustand.ansicht !== "papierkorb"
      && !["aufraeumen", "gcode", "lager"].includes(zustand.ansicht) && !zustand.baugruppe && !document.activeElement?.closest?.(".sektion, #inspektor")) {
    if (zustand.auswahl.size) { e.preventDefault(); loeschenViele([...zustand.auswahl]); }
    else if (zustand.gewaehlt && zustand.idIndex.has(zustand.gewaehlt)) { e.preventDefault(); loeschen(zustand.gewaehlt); }
  }
  if (e.key === "?" && !tippt && !document.querySelector("dialog[open]")) { e.preventDefault(); tastenkuerzel(); }
});

let suchZeit;
$("#suche").addEventListener("input", (e) => {
  $("#suche-x").hidden = !e.target.value;
  clearTimeout(suchZeit);
  // Ein neuer Suchbegriff ordnet wieder nach Relevanz (wie pDMS); eine angeklickte Spalte gilt bis dahin.
  suchZeit = setTimeout(() => { zustand.suche = e.target.value.trim(); sortiere.angeklickt = false; ladeModelle(); }, 150);
});

function sucheLeeren() {
  const s = $("#suche");
  s.value = "";
  s.dispatchEvent(new Event("input"));
  s.focus();
}
$("#suche-x").addEventListener("click", sucheLeeren);
$("#suche").addEventListener("keydown", async (e) => {
  if (e.key === "Escape" && e.target.value) { e.preventDefault(); sucheLeeren(); return; }
  // Pfeil runter oder Enter: zu den Treffern, der erste ist gewählt; weiter mit den Pfeilen. Eine noch wartende Suche gilt sofort.
  if ((e.key === "ArrowDown" || e.key === "Enter") && !e.isComposing) {
    e.preventDefault();
    if (suchZeit && zustand.suche !== e.target.value.trim()) {
      clearTimeout(suchZeit);
      zustand.suche = e.target.value.trim(); sortiere.angeklickt = false;
      await ladeModelle();
    }
    if (!zustand.modelle.length) return;
    e.target.blur();
    raster.zeigen(0);
    waehleEines(zustand.modelle[0].id);
  }
});

// Ein Wechsel der Ansicht (Bereinigen › Gleiche Datei, Papierkorb …) ändert nur die Liste — ebenso ein Filter (Ordner, Tag, Material, Format,
// Sammlung, gemerkte Suche): ein Tag-Klick holte sonst acht Antworten über alle Modelle mit, die sich durch den Filter nicht ändern (29.10.2026).
// Zähler, Ordnerbaum, Tags und die Vorschläge der Baugruppen-Leiste — die über alle Modelle rechnen und unter Windows bei 8 600 Modellen mehrere Sekunden brauchen — bleiben, wie sie sind:
// ändert sich daran etwas, meldet es der Server und `neuLaden` holt alles neu (Anwender, 12.10.2026: „Klicks in Bereinigen sind langsam“).
function ansichtLaden() {
  ladeModelle();
  ladeSeite({ ausMerkzettel: true });
  if (zustand.baugruppe) ladeBaugruppe();
}

function neuLaden() {
  ladeModelle();
  ladeSeite();
  if (typeof ladeBaugruppenLeiste === "function") ladeBaugruppenLeiste();
  if (zustand.baugruppe) ladeBaugruppe();
}

async function sammlungNeu(modelle) {
  const a = await dialog(`<h2>Neue Sammlung</h2><p class="dim">Mehrere Modelle zu einem Projekt zusammenfassen.</p>
    <input type="text" id="s-name" placeholder="z. B. Drohne V2" autofocus>
    <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf akzent" value="ja">Anlegen</button></div>`);
  if (a !== "ja") return;
  const name = $("#s-name").value.trim();
  try {
    const { id } = await api("/api/sammlungen", { method: "POST", body: { name, modelle } });
    ordnerAktion.letzte = { rueck: () => api(`/api/sammlungen/${id}`, { method: "DELETE" }) };
    toast(`Sammlung „${name}“ angelegt${modelle.length ? ` mit ${wasGezogen(modelle)}` : ""}.`, { aktionen: [["Rückgängig", rueckgaengig]], dauer: 8000 });
    ladeSeite();
  } catch (e) { toast(e.message); }
}

// ---------------------------------------------------------------- Ziehen und Ablegen
//
// Kachel → Sammlung oder Warteschlange: hinzufügen. Innerhalb einer
// Sammlung, der Warteschlange im Raster oder der Liste links: umsortieren.

let gezogen = null;          // {art: "modell"|"ordner"|"ws", id} — die Ziele stehen in ZIELE

document.addEventListener("dragstart", (e) => {
  const k = e.target.closest?.(".karte, .zeile-l, .zeile-k"), w = e.target.closest?.("[data-ws]");
  const o = e.target.closest?.(".baum .eintrag[data-ordner][draggable]");
  if (o) { gezogen = { art: "ordner", id: o.dataset.ordner }; o.classList.add("ziehen"); e.dataTransfer.effectAllowed = "move"; }
  else if (k) {
    gezogen = { art: "modell", id: k.dataset.id };
    k.classList.add("ziehen");
    // Mehrere gewählt: das Ziehbild sagt, wie viele mitgehen — sonst sähe man nur die eine Kachel unter dem Zeiger.
    const n = zustand.auswahl.has(k.dataset.id) ? zustand.auswahl.size : 1;
    if (n > 1) {
      const bild = document.createElement("div");
      bild.className = "ziehbild";
      bild.textContent = `${anzahl(n)} Modelle`;
      document.body.append(bild);
      e.dataTransfer.setDragImage(bild, 16, 16);
      setTimeout(() => bild.remove(), 0);
    }
  }
  else if (w) gezogen = { art: "ws", id: w.dataset.ws };
  else return;
  if (gezogen.art !== "ordner") e.dataTransfer.effectAllowed = "copyMove";
  e.dataTransfer.setData("text/plain", gezogen.id);
});
document.addEventListener("dragend", () => {
  gezogen = null;
  ziehHinweis("", 0, 0);
  clearTimeout(ordnerAufklappen.zeit);
  document.querySelectorAll(".ziehen, .ziehziel").forEach((x) => x.classList.remove("ziehen", "ziehziel"));
});

// Zieht man eine gewählte Kachel, gelten alle Gewählten.
const gezogene = () => (zustand.auswahl.has(gezogen.id) ? [...zustand.auswahl] : [gezogen.id]);

// Modelle in einen Ordner verschieben (Ziehen oder Menü): die Meldung nennt das Ziel und hat „Rückgängig“, Strg+Z geht ebenso — ein versehentliches
// Fallenlassen soll ein Tastendruck sein, nicht eine Suche im Dateimanager. Zurück geht nur, was wirklich verschoben wurde, jedes an seinen alten Ort.
async function modelleVerschieben(ids, ziel) {
  const vorher = new Map(ids.map((id) => [id, (zustand.modelle.find((m) => m.id === id)?.ordner || [])[0]]));
  let r;
  try { r = await api("/api/stapel", { method: "POST", body: { aktion: "verschieben", modelle: ids, wert: ziel } }); }
  catch (e) { return toast(e.message); }
  const gescheitert = new Set(r.fehler.map((f) => f.id));
  const ok = ids.filter((id) => !gescheitert.has(id) && vorher.get(id) && vorher.get(id).replace(/\/$/, "") !== ziel.replace(/\/$/, ""));
  if (ok.length) {
    const je = new Map();
    for (const id of ok) je.set(vorher.get(id), [...(je.get(vorher.get(id)) || []), id]);
    ordnerAktion.letzte = { rueck: async () => {
      for (const [ordner, liste] of je) {
        const r2 = await api("/api/stapel", { method: "POST", body: { aktion: "verschieben", modelle: liste, wert: ordner } });
        if (r2.fehler.length) throw new Error(`Nicht zurückgeschoben: ${r2.fehler[0].fehler}`);    // sonst stünde „Rückgängig gemacht“ da
      }
    } };
  }
  const name = (id) => { const m = zustand.modelle.find((x) => x.id === id); return m ? `„${m.name}${endung[m.format] || ""}“` : "Das Modell"; };
  const was = ok.length === 1 ? name(ok[0]) : `${anzahl(ok.length)} Modelle`;
  const text = !ok.length ? (r.fehler[0]?.fehler || "Nichts verschoben.")
    : `${was} verschoben nach „${ordnerName(ziel)}“.` + (r.fehler.length ? ` ${anzahl(r.fehler.length)} nicht: ${r.fehler[0].fehler}` : "");
  toast(text, { aktionen: ok.length ? [["Rückgängig", rueckgaengig]] : [], dauer: r.fehler.length ? 9000 : 8000 });
  neuLaden();
}

// Die Ziele beim Ziehen, als Tabelle statt Sonderfällen: jedes sagt, was es annimmt (`nimmt`: Art des Gezogenen), wo es liegt (`finde`: das
// Element unter dem Zeiger oder null), was beim Darüberschweben am Zeiger steht (`hinweis`) und was es tut (`ablegen`). Wer umkehrbar ist, meldet
// mit „Rückgängig“ und setzt ordnerAktion.letzte (Strg+Z) — so fühlt sich ein versehentliches Fallenlassen nach einem Tastendruck an, nicht nach
// Aufräumarbeit. Ein neues Ziel ist ein Eintrag hier. Die Reihenfolge zählt: das erste, das passt, gilt.
const zielName = (z) => (z.querySelector("span")?.textContent || z.textContent || "").trim();
const wasGezogen = (ids) => {
  if (ids.length !== 1) return `${anzahl(ids.length)} Modelle`;
  const m = zustand.modelle.find((x) => x.id === ids[0]);
  return m ? `„${m.name}${endung[m.format] || ""}“` : "Das Modell";
};
// Ein Ort in der Leiste links (Archiv, Papierkorb, Bibliothek).
const inLeiste = (el, sel) => el.closest(`.rail ${sel}`);
const RUECKFRAGE_AB = 25;     // ab so vielen Modellen fragt das Ziehen auf den Papierkorb einmal nach (Anwender 4.11.2026)
const ZIELE = [
  { name: "papierkorb", nimmt: ["modell"], finde: (el) => (zustand.ansicht !== "papierkorb" ? inLeiste(el, '[data-ansicht="papierkorb"]') : null),
    hinweis: (z, ids) => `${wasGezogen(ids)} in den Papierkorb${ids.length >= RUECKFRAGE_AB ? " — mit Rückfrage" : ""}`, ablegen: (z, ids) => inPapierkorb(ids) },
  { name: "archiv", nimmt: ["modell"], finde: (el) => (!ORTE.includes(zustand.ansicht) ? inLeiste(el, '[data-ansicht="archiv"]') : null),
    hinweis: (z, ids) => `${wasGezogen(ids)} ins Archiv`, ablegen: (z, ids) => archivSetzen(ids, true) },
  { name: "zurueck", nimmt: ["modell"], finde: (el) => (ORTE.includes(zustand.ansicht) ? inLeiste(el, '[data-rail="katalog"]') : null),
    hinweis: (z, ids) => `${wasGezogen(ids)} ${zustand.ansicht === "papierkorb" ? "wiederherstellen" : "aus dem Archiv zurückholen"}`,
    ablegen: (z, ids) => (zustand.ansicht === "papierkorb" ? wiederherstellen(ids) : archivSetzen(ids, false)) },
  { name: "tag", nimmt: ["modell"], finde: (el) => el.closest('.sektion[data-sektion="tags"] .eintrag[data-tag]'),
    hinweis: (z, ids) => `#${z.dataset.tag} für ${wasGezogen(ids)}`, ablegen: (z, ids) => tagSetzen(ids, z.dataset.tag) },
  { name: "favoriten", nimmt: ["modell"], finde: (el) => el.closest('.ans-btn[data-ansicht="favoriten"]'),
    hinweis: (z, ids) => `${wasGezogen(ids)} als Favorit`, ablegen: (z, ids) => favoritSetzen(ids) },
  { name: "neue-sammlung", nimmt: ["modell"], finde: (el) => el.closest("#sammlung-neu, #sammlung-neu-2"),
    hinweis: (z, ids) => `Neue Sammlung mit ${wasGezogen(ids)}`, ablegen: (z, ids) => sammlungNeu(ids) },
  { name: "ordner-in-ordner", nimmt: ["ordner"],
    // Ein Ordner geht in einen anderen Ordner — nicht in sich selbst, nicht in einen eigenen Unterordner, nicht dorthin, wo er schon liegt.
    finde: (el) => {
      const o = el.closest(".baum .eintrag[data-ordner]");
      const z = o?.dataset.ordner, g = gezogen.id;
      return z && z !== g && !z.startsWith(g + "/") && z !== g.slice(0, g.lastIndexOf("/")) ? o : null;
    },
    hinweis: (z) => `Verschieben nach „${ordnerName(z.dataset.ordner)}“`,
    ablegen: (z, _, g) => ordnerBewegen(g.id, { eltern: z.dataset.ordner }, () => `„${g.id.split("/").pop()}“ verschoben nach „${ordnerName(z.dataset.ordner)}“.`) },
  { name: "baugruppe", nimmt: ["modell"], finde: (el) => el.closest("#baugruppen [data-baugruppe]"),
    hinweis: (z, ids) => `${wasGezogen(ids)} in die Baugruppe „${zielName(z)}“`, ablegen: (z, ids) => inBaugruppe(z.dataset.baugruppe, zielName(z), ids) },
  { name: "ordner", nimmt: ["modell"], finde: (el) => (zustand.ansicht !== "papierkorb" ? el.closest("[data-ordner]") : null),
    hinweis: (z, ids) => `${wasGezogen(ids)} verschieben nach „${ordnerName(z.dataset.ordner)}“`, ablegen: (z, ids) => modelleVerschieben(ids, z.dataset.ordner) },
  { name: "sammlung", nimmt: ["modell"], finde: (el) => el.closest("[data-sammlung]"),
    hinweis: (z, ids) => `${wasGezogen(ids)} in die Sammlung „${zielName(z)}“`, ablegen: (z, ids) => inSammlung(z.dataset.sammlung, zielName(z), ids) },
  { name: "warteschlange", nimmt: ["modell", "ws"], finde: (el) => el.closest('[data-ansicht="warteschlange"], [data-ws]'),
    hinweis: (z) => (z.dataset.ws ? "Hier in die Warteschlange einreihen" : "In die Warteschlange"), ablegen: (z, _, g) => inWarteschlange(z, g) },
  { name: "reihenfolge", nimmt: ["modell", "ws"],
    finde: (el) => { const k = el.closest(".karte"); return k && k.dataset.id !== gezogen.id && (zustand.sammlung || zustand.ansicht === "warteschlange") ? k : null; },
    hinweis: () => "Hierhin einsortieren", ablegen: (z, _, g) => umsortieren(z, g) },
];

function ablageZiel(el) {
  if (!gezogen || !el?.closest) return null;
  for (const ziel of ZIELE) {
    if (!ziel.nimmt.includes(gezogen.art)) continue;
    const z = ziel.finde(el);
    if (z) return { ziel, el: z };
  }
  return null;
}

// Rückgängig für Sammlung und Baugruppe nimmt nur zurück, was dieses Ablegen geändert hat: was schon drin war, bleibt (in einer Baugruppe
// zählt ein vorhandenes Teil eins hoch — zurück heisst dann: die alte Menge).
async function inSammlung(sid, name, ids) {
  const drin = new Set((await api("/api/modelle?" + new URLSearchParams({ sammlung: sid }))).map((m) => m.id));
  const neu = ids.filter((id) => !drin.has(id));
  if (!neu.length) return toast(`Schon in der Sammlung „${name}“.`);
  await api(`/api/sammlungen/${sid}/modelle`, { method: "POST", body: { modelle: neu } });
  ordnerAktion.letzte = { rueck: async () => { for (const id of neu) await api(`/api/sammlungen/${sid}/modelle/${id}`, { method: "DELETE" }); } };
  toast(`${wasGezogen(neu)} in die Sammlung „${name}“ gelegt.`, { aktionen: [["Rückgängig", rueckgaengig]], dauer: 8000 });
  ladeSeite();
}

async function inBaugruppe(bid, name, ids) {
  const vorher = new Map(((await api(`/api/baugruppen/${bid}`)).positionen || []).map((p) => [p.ref, p.menge]));
  const refs = ids.map((x) => `MODEL_ASSET/${x}`);
  await api(`/api/baugruppen/${bid}/positionen`, { method: "POST", body: { refs } });
  ordnerAktion.letzte = { rueck: async () => {
    for (const r of refs) {
      if (vorher.has(r)) await api(`/api/baugruppen/${bid}/positionen`, { method: "PATCH", body: { ref: r, menge: vorher.get(r) } });
      else await api(`/api/baugruppen/${bid}/positionen?ref=${encodeURIComponent(r)}`, { method: "DELETE" });
    }
  } };
  toast(`${wasGezogen(ids)} in die Baugruppe „${name}“ gelegt.`, { aktionen: [["Rückgängig", rueckgaengig]], dauer: 8000 });
  ladeSeite();
}

// Ziehen auf den Papierkorb: ohne Rückfrage, weil umkehrbar (Rückgängig, Papierkorb) — ab RUECKFRAGE_AB Modellen aber einmal mit dem Löschdialog,
// der nennt, was daran hängt: so viele zieht man selten mit Absicht.
async function inPapierkorb(ids) {
  if (ids.length >= RUECKFRAGE_AB) return loeschenViele(ids);
  entferntMelden(ids, await api("/api/stapel", { method: "POST", body: { aktion: "loeschen", modelle: ids, wert: { tags: [], sammlungen: [] } } }));
  zustand.auswahl.clear();
  neuLaden();
}

async function wiederherstellen(ids) {
  const r = await api("/api/stapel", { method: "POST", body: { aktion: "wiederherstellen", modelle: ids } });
  if (r.fehler.length) toast(`${anzahl(ids.length - r.fehler.length)} zurück, ${r.fehler.length} nicht: ${r.fehler[0].fehler}`);
  else {
    ordnerAktion.letzte = { rueck: () => api("/api/stapel", { method: "POST", body: { aktion: "loeschen", modelle: ids, wert: { tags: [], sammlungen: [] } } }) };
    toast(`${wasGezogen(ids)} wiederhergestellt.`, { aktionen: [["Rückgängig", rueckgaengig]], dauer: 8000 });
  }
  zustand.auswahl.clear();
  neuLaden();
}

async function archivSetzen(ids, an) {
  await api("/api/stapel", { method: "POST", body: { aktion: "archiv", modelle: ids, wert: an } });
  ordnerAktion.letzte = { rueck: () => api("/api/stapel", { method: "POST", body: { aktion: "archiv", modelle: ids, wert: !an } }) };
  toast(an ? `${wasGezogen(ids)} im Archiv — es ruht mit allem, was daran hängt.` : `${wasGezogen(ids)} zurück in PartAtlas.`,
        { aktionen: [["Rückgängig", rueckgaengig]], dauer: 8000 });
  zustand.auswahl.clear();
  neuLaden();
}

// Tag und Favorit: Rückgängig nimmt nur von denen zurück, die es vorher nicht hatten.
async function tagSetzen(ids, tag) {
  const neu = ids.filter((id) => !(zustand.modelle.find((m) => m.id === id)?.tags || []).includes(tag));
  if (!neu.length) return toast(`${wasGezogen(ids)} ${ids.length > 1 ? "haben" : "hat"} #${tag} schon.`);
  await api("/api/stapel", { method: "POST", body: { aktion: "tag", modelle: neu, wert: tag } });
  ordnerAktion.letzte = { rueck: async () => { for (const id of neu) await api(`/api/modelle/${id}/tags/${encodeURIComponent(tag)}`, { method: "DELETE" }); } };
  toast(`#${tag} für ${wasGezogen(neu)}.`, { aktionen: [["Rückgängig", rueckgaengig]], dauer: 8000 });
  neuLaden();
}

async function favoritSetzen(ids) {
  const neu = ids.filter((id) => !zustand.modelle.find((m) => m.id === id)?.favorit);
  if (!neu.length) return toast(`${wasGezogen(ids)} ${ids.length > 1 ? "sind" : "ist"} schon Favorit.`);
  await api("/api/stapel", { method: "POST", body: { aktion: "favorit", modelle: neu, wert: true } });
  ordnerAktion.letzte = { rueck: () => api("/api/stapel", { method: "POST", body: { aktion: "favorit", modelle: neu, wert: false } }) };
  toast(`${wasGezogen(neu)} als Favorit markiert.`, { aktionen: [["Rückgängig", rueckgaengig]], dauer: 8000 });
  neuLaden();
}

async function inWarteschlange(z, g) {
  const reihe = [...document.querySelectorAll("[data-ws]")].map((x) => x.dataset.ws);
  if (!reihe.includes(g.id)) await api("/api/warteschlange", { method: "POST", body: { modelle: [g.id] } });
  if (z.dataset.ws) await api("/api/warteschlange", { method: "PUT", body: { modelle: vorSetzen(reihe.includes(g.id) ? reihe : [...reihe, g.id], g.id, z.dataset.ws) } });
}

async function umsortieren(z, g) {
  const neu = vorSetzen(zustand.modelle.map((m) => m.id), g.id, z.dataset.id);
  if (zustand.sammlung) await api(`/api/sammlungen/${zustand.sammlung}/reihenfolge`, { method: "PUT", body: { modelle: neu } });
  else await api("/api/warteschlange", { method: "PUT", body: { modelle: neu } });
}

// Wie im Explorer: verweilt man beim Ziehen über einem zugeklappten Ordner, klappt er auf.
function ordnerAufklappen(z) {
  const id = z?.dataset?.ordner;
  if (ordnerAufklappen.id === id) return;
  ordnerAufklappen.id = id;
  clearTimeout(ordnerAufklappen.zeit);
  if (!id || !z.querySelector(".pfeil.zu")) return;
  ordnerAufklappen.zeit = setTimeout(() => { zustand.offen.add(id); localStorageSchreiben("offen", JSON.stringify([...zustand.offen])); ladeSeite(); }, 800);
}
// Am Zeiger steht, was beim Loslassen geschieht — das Ziehbild selbst lässt sich nach dem Ziehbeginn nicht mehr ändern.
function ziehHinweis(text, x, y) {
  let h = document.getElementById("ziehhinweis");
  if (!h) { h = document.createElement("div"); h.id = "ziehhinweis"; h.setAttribute("role", "status"); document.body.append(h); }
  h.hidden = !text;
  if (!text) return;
  if (h.textContent !== text) h.textContent = text;
  h.style.left = `${Math.min(x + 16, innerWidth - h.offsetWidth - 8)}px`;
  h.style.top = `${Math.min(y + 20, innerHeight - h.offsetHeight - 8)}px`;
}
document.addEventListener("dragover", (e) => {
  const t = ablageZiel(e.target);
  if (gezogen) ordnerAufklappen(t?.el);
  document.querySelectorAll(".ziehziel").forEach((x) => x !== t?.el && x.classList.remove("ziehziel"));
  if (!t) { if (gezogen) ziehHinweis("", 0, 0); return; }
  e.preventDefault();
  t.el.classList.add("ziehziel");
  ziehHinweis(t.ziel.hinweis(t.el, gezogen.art === "modell" ? gezogene() : [gezogen.id]), e.clientX, e.clientY);
});
document.addEventListener("drop", async (e) => {
  const t = ablageZiel(e.target);
  ziehHinweis("", 0, 0);
  if (!t) return;
  e.preventDefault();
  const g = gezogen;
  try { await t.ziel.ablegen(t.el, g.art === "modell" ? gezogene() : [g.id], g); }
  catch (err) { toast(err.message); }
});

// `wer` vor `vor` einsortieren.
function vorSetzen(liste, wer, vor) {
  const ohne = liste.filter((x) => x !== wer);
  const i = ohne.indexOf(vor);
  ohne.splice(i < 0 ? ohne.length : i, 0, wer);
  return ohne;
}

// ---------------------------------------------------------------- Einlesen: der Knopf ⟳ bei „Bibliothek“ (KONZEPT §3.4)
//
// Kein Fenster: der Knopf dreht sich, neben „Bibliothek“ steht „liest ein …“, den Fortschritt zeigt die kleine Anzeige unten links.
// Am Ende eine kurze Meldung („3 neue Modelle“, mit „Zeigen“); das Ergebnis bleibt neben „Bibliothek“ stehen. Vorher wartete ein Fenster
// über allem auf das Ende genau eines Laufs — blieb diese Meldung aus (Fehler, Verbindungslücke), stand die ganze Oberfläche.

const FORMATNAME = { stl: "STL", "3mf": "3MF", obj: "OBJ", step: "STEP", fcstd: "FCStd" };
const anzahl = (n) => Number(n || 0).toLocaleString("de-DE");
const formatListe = (je) => Object.entries(je || {}).sort((a, b) => b[1] - a[1])
  .map(([f, n]) => `${anzahl(n)} ${FORMATNAME[f] || f.toUpperCase()}`).join(" · ");
const sekunden = (s) => (s == null ? "" : s < 1 ? "unter 1 s" : s < 60 ? `${zahl(s, 1)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`);
// stopp: Hochladen abbrechen. erwartet/seit: der Lauf, den ein Klick eben angestossen hat. gemeldet: der letzte Lauf, dessen Ende schon
// gemeldet ist (null = noch unbekannt, beim ersten Stand vom Server gesetzt). ergebnis/titel: was neben „Bibliothek“ stehen bleibt.
const einlesen = { erwartet: 0, seit: 0, gemeldet: null, ergebnis: "", titel: "" };

// Das Einlesen eines Laufs ist vorbei, sobald `einlesen_s` steht — danach rechnet derselbe Lauf nur noch Vorschaubilder und FreeCAD.
const einlesenVorbei = (m) => !m.nur_cad && (m.einlesen_s != null || m.phase === "fehler" || !!m.abgebrochen || (!m.laeuft && m.phase === "fertig"));
const liestEin = (m) => !!(m.laeuft && !m.nur_cad && m.einlesen_s == null);
// Gleich nach dem Klick drehen, nicht erst mit der ersten Meldung des Servers — aber höchstens kurz ohne Bestätigung von ihm.
const einlesenAngestossen = (m) => einlesen.erwartet > (m.lauf || 0) && Date.now() - einlesen.seit < 3000;

function einlesenGestartet(lauf) {
  if (!lauf) return;
  einlesen.erwartet = Math.max(einlesen.erwartet, lauf);
  einlesen.seit = Date.now();
  einlesenZeichnen(zustand.scan || {});
  setTimeout(() => einlesenZeichnen(zustand.scan || {}), 3100);
}

function einlesenZeichnen(m) {
  const dreht = liestEin(m) || einlesenAngestossen(m);
  const knopf = $("#neu-einlesen-2");
  knopf.classList.toggle("dreht", dreht);
  knopf.title = dreht ? "Liest ein …" : "Alle Ordner neu einlesen";
  const lauf = m.lauf || 0;
  if (einlesen.gemeldet == null) einlesen.gemeldet = einlesenVorbei(m) ? lauf : lauf - 1;      // ein Ergebnis von vor dem Laden nicht melden
  if (einlesenVorbei(m)) {
    einlesen.ergebnis = m.phase === "fehler" ? "gescheitert" : m.abgebrochen ? "abgebrochen"
      : m.neu ? `${anzahl(m.neu)} neu` : m.geaendert ? `${anzahl(m.geaendert)} geändert` : "nichts Neues";
    einlesen.titel = scanErgebnis(m);
    if (lauf > einlesen.gemeldet) {
      einlesen.gemeldet = lauf;
      einlesenMelden(m);
      if (scanHatVeraendert(m)) neuLaden();       // die neuen Kacheln jetzt, nicht erst nach Vorschaubildern und FreeCAD
    }
  }
  zuletztZeigen();
}

// Eine Meldung, die von selbst verschwindet. Was zu tun bleibt, hat einen Knopf dorthin.
function einlesenMelden(m) {
  if (m.phase === "fehler") return toast(`Einlesen gescheitert: ${m.abbruch || "unbekannter Fehler"}. Was schon eingelesen war, bleibt in PartAtlas.`, { dauer: 10000 });
  if (m.abgebrochen) return toast("Einlesen abgebrochen. Was schon eingelesen war, bleibt in PartAtlas.");
  const modelle = (n) => `${anzahl(n)} ${n === 1 ? "Modell" : "Modelle"}`;
  const gcodes = (n) => `${anzahl(n)} ${n === 1 ? "G-Code" : "G-Codes"}`;
  const teile = [m.neu ? `${anzahl(m.neu)} ${m.neu === 1 ? "neues Modell" : "neue Modelle"}`
    : m.geaendert ? `${modelle(m.geaendert)} geändert` : m.gcode_neu || m.gcode_offen_neu ? "" : `Nichts Neues – ${anzahl(m.gefunden)} Dateien geprüft`].filter(Boolean);
  const ziele = [];
  if (m.neu) ziele.push(["Zeigen", "neu"]);
  if (m.neu && m.geaendert) teile.push(`${anzahl(m.geaendert)} geändert`);
  if (m.verschoben) teile.push(`${anzahl(m.verschoben)} an neuem Ort`);
  if (m.zurueckgeholt) teile.push(`${anzahl(m.zurueckgeholt)} aus dem Papierkorb zurück`);
  if (m.aufgeraeumt) teile.push(`${anzahl(m.aufgeraeumt)} ${m.aufgeraeumt === 1 ? "Entwurf" : "Entwürfe"} aufgeräumt (Datei gelöscht)`);
  const weg = (m.entfernt || 0) - (m.aufgeraeumt || 0);
  if (weg > 0) { teile.push(`${anzahl(weg)} nicht mehr da`); if (!m.fehlt_neu) ziele.push(["Datei fehlt", "fehlt"]); }
  if (m.unlesbar) { teile.push(`${anzahl(m.unlesbar)} unlesbar`); ziele.push(["Unlesbar", "unlesbar"]); }
  if (m.kopien) { teile.push(`${anzahl(m.kopien)} ${m.kopien === 1 ? "Kopie" : "Kopien"} mit gleichem Inhalt`); ziele.push(["Gleiche Datei", "duplikate"]); }
  // G-Code aus dem Ordner (gcode_ordner.py): zugeordnete nennen; nicht zuordenbare nur, wenn sie in diesem Lauf dazukamen — sonst käme dieselbe Meldung bei jedem Einlesen.
  if (m.gcode_neu) teile.push(`${gcodes(m.gcode_neu)} zugeordnet`);
  if (m.gcode_offen_neu) { teile.push(`${gcodes(m.gcode_offen_neu)} ohne Modell`); ziele.push(["G-Code ohne Modell", "gcode"]); }
  if (m.nicht_erreichbar?.length) teile.push(`nicht erreichbar: ${m.nicht_erreichbar.join(", ")} (nichts als fehlend markiert)`);
  toast(teile.join(" · "), { dauer: teile.length > 1 || ziele.length > 1 ? 9000 : 4500,
                aktionen: ziele.map(([was, ansicht]) => [was, () => document.querySelector(`[data-ansicht="${ansicht}"]`)?.click()]) });
  // Ganz am Ende, nur wenn bei diesem Lauf etwas verschwunden ist: entscheiden, was mit den Einträgen geschieht (fehlende.js).
  if (m.fehlt_neu) fehlendeFenster({ neu: true });
}

// Klein beim Zahnrad: ein Balken, darüber in Worten, was gerade passiert. Keine Schritte (Einlesen und Hintergrund zählten getrennt:
// „1 von 2“, dann „1 von 3“ — verwirrend). Weg, sobald nichts mehr läuft.
// Restzeit aus dem bisherigen Tempo dieser Phase. Erst nach einer Weile und ein paar Dateien: vorher wäre es geraten.
function restzeit(fertig, gesamt, sek) {
  if (!(fertig >= 10 && sek >= 20 && gesamt > fertig)) return "";
  const rest = (gesamt - fertig) * sek / fertig;
  if (rest < 60) return "noch unter 1 min";
  if (rest < 3600) return `noch etwa ${Math.round(rest / 60)} min`;
  const h = Math.floor(rest / 3600), min = Math.round((rest % 3600) / 300) * 5;
  return min >= 60 ? `noch etwa ${h + 1} h` : `noch etwa ${h} h${min ? ` ${min} min` : ""}`;
}

function hintergrundZeichnen() {
  const h = $("#hintergrund");
  // Das Einlesen geht vor (kurz, der Anwender wartet darauf); läuft es nicht, die Hintergrundarbeit.
  const art = zustand.aktion?.laeuft ? "aktion" : zustand.scan?.laeuft ? "scan" : zustand.worker?.laeuft ? "worker" : null;
  const m = art ? zustand[art] : {};
  if (!art) { h.hidden = true; return; }
  if (art === "aktion") {                       // eine Massenaktion geht vor: der Anwender hat sie eben ausgelöst und wartet darauf
    const rest = restzeit(m.fertig, m.gesamt, (Date.now() - (m.beginn || Date.now())) / 1000);
    h.hidden = false;
    return abgleichen(h, `<div class="hg-kopf"><span>${esc(m.was)}</span><span class="hg-zahl">${anzahl(m.fertig || 0)} / ${anzahl(m.gesamt || 0)}</span></div>
      <div class="balken klein"><i style="width:${Math.round(((m.fertig || 0) / (m.gesamt || 1)) * 100)}%"></i></div>
      ${rest ? `<div class="hg-zeile dim">${rest}</div>` : ""}`);
  }
  let text, fertig = null, gesamt = null;
  if (m.abbricht) text = "Wird abgebrochen …";
  else if (m.phase === "suchen") text = "Ordner durchsuchen";
  else if (m.phase === "hashen") { text = "Datenbank aufbauen"; [fertig, gesamt] = [m.geprueft, m.zu_pruefen]; }
  else if (m.phase === "auslesen") { text = "Daten auslesen"; [fertig, gesamt] = [m.ausgelesen, m.zu_auslesen]; }
  else if (m.phase === "vorschau") { text = "Vorschaubilder erzeugen"; [fertig, gesamt] = [(m.vorschauen_gesamt || 0) - (m.vorschauen_offen || 0), m.vorschauen_gesamt]; }
  else if (m.phase === "thumbs") { text = "Kleine Bilder erzeugen"; [fertig, gesamt] = [m.thumbs_fertig, m.thumbs_gesamt]; }
  else if (m.phase === "cad") { text = "FreeCAD-Dateien umwandeln"; [fertig, gesamt] = [(m.cad_gesamt || 0) - (m.cad_offen || 0), m.cad_gesamt]; }
  else text = "Läuft …";
  const anteil = gesamt ? fertig / gesamt : null;
  const rest = m.abbricht ? "" : restzeit(fertig, gesamt, m.phase_s || 0);
  h.hidden = false;
  abgleichen(h, `<div class="hg-kopf"><span>${text}</span>${gesamt ? `<span class="hg-zahl">${anzahl(fertig)} / ${anzahl(gesamt)}</span>` : ""}</div>
    <div class="balken klein ${anteil == null ? "unbestimmt" : ""}"><i style="width:${Math.round((anteil ?? 0.3) * 100)}%"></i></div>
    ${rest ? `<div class="hg-zeile dim">${rest}</div>` : ""}`);
}

// ---------------------------------------------------------------- Live (flatgraph bei_aenderung → SSE)

// „Zuletzt eingelesen: vor 3 Std.“ neben „Bibliothek“. Der Zeitpunkt kommt vom Server (/api/stand und die Meldung am Ende eines Einlesens).
function vorZeit(iso, jetzt = Date.now()) {
  const s = Math.max(0, Math.round((jetzt - new Date(iso).getTime()) / 1000));
  if (s < 60) return "gerade eben";
  if (s < 3600) return `vor ${Math.floor(s / 60)} Min.`;
  if (s < 86400) return `vor ${Math.floor(s / 3600)} Std.`;
  const t = Math.floor(s / 86400);
  return `vor ${t} ${t === 1 ? "Tag" : "Tagen"}`;
}
let zuletztEingelesen = null;
function zuletztZeigen(iso) {
  if (iso) zuletztEingelesen = iso;
  const el = $("#zuletzt-eingelesen");
  if (!el) return;
  const m = zustand.scan || {};
  if (liestEin(m) || einlesenAngestossen(m)) { el.textContent = "liest ein …"; el.title = ""; return; }
  if (!zuletztEingelesen) { el.textContent = einlesen.ergebnis === "gescheitert" ? "gescheitert" : ""; el.title = einlesen.titel; return; }
  el.textContent = vorZeit(zuletztEingelesen) + (einlesen.ergebnis ? ` · ${einlesen.ergebnis}` : "");
  el.title = [`Zuletzt eingelesen: ${new Date(zuletztEingelesen).toLocaleString("de-DE")}`, einlesen.titel].filter(Boolean).join("\n");
}
setInterval(zuletztZeigen, 60000);

let liveZeit = null, liveBetrifft = false;
let LIVE_SCAN_MS = 5000, letztesLiveLaden = 0;       // während eines Einlesens höchstens so oft die Liste neu holen

// Hat das Einlesen etwas verändert, das in der Liste steht? Sonst ist das Neuladen am Ende überflüssig: ein Einlesen ohne Funde schreibt
// nichts (gemessen: 0 Änderungsmeldungen), und die Liste ist schon aktuell. Bei 9 000 Modellen auf einem älteren Rechner sind das Sekunden.
const scanHatVeraendert = (m) => !!(m.neu || m.geaendert || m.verschoben || m.entfernt || m.zurueckgeholt || m.aufgeraeumt
  || m.abgebrochen || !zustand.modelle.length);
// Läuft gerade etwas — Einlesen oder Hintergrundarbeit? Dann kommen viele Änderungen kurz hintereinander.
const etwasLaeuft = () => !!(zustand.scan?.laeuft || zustand.worker?.laeuft);
function abbrechenZeigen() {
  const s = zustand.scan || {}, w = zustand.worker || {};
  $("#scan-abbrechen").hidden = !((s.laeuft && !s.abbricht) || (w.laeuft && !w.abbricht));
}

function liveScan(m) {
  const vorher = zustand.scan || {};
  zustand.scan = m;
  if (m.zuletzt_eingelesen) zuletztEingelesen = m.zuletzt_eingelesen;
  // Am Ende jedes Einlesens die Seitenleiste neu: auch ohne neue Dateien kann ein Laufwerk wieder (oder nicht mehr) erreichbar sein,
  // und das Zeichen am Wurzelordner soll das gleich zeigen (das Einlesen liest dafür die Ordner neu von der Platte).
  if (vorher.laeuft && !m.laeuft) ladeSeite();
  einlesenZeichnen(m);
  hintergrundZeichnen();
  if (!zustand.modelle.length) zeichneLeer();
  abbrechenZeigen();
  if (m.fcstd_frage && !zustand.fcstdGefragt) { zustand.fcstdGefragt = true; fcstdFrage(m.fcstd_frage); }
}

// Der Worker (Vorschaubilder, kleine Bilder, FreeCAD) meldet sich getrennt vom Einlesen und läuft neben ihm.
function liveWorker(m) {
  const vorher = zustand.worker || {};
  zustand.worker = m;
  hintergrundZeichnen();
  abbrechenZeigen();
  if (m.fcstd_frage && !zustand.fcstdGefragt) { zustand.fcstdGefragt = true; fcstdFrage(m.fcstd_frage); }
  // Am Ende der Runde einmal alles neu, was sich dabei nur Kachel für Kachel geändert hat (etwa die Sortierung nach Grösse).
  if (vorher.laeuft && !m.laeuft && (m.vorschauen_gesamt || m.cad_gesamt)) neuLaden();
}

// Während etwas läuft, ändern sich laufend einzelne Modelle: neue kommen dazu, Vorschaubilder und Werte werden fertig. Dafür nie die
// ganze Liste holen (bei 9 000 Modellen Sekunden, auf dem Server wie im Browser, und jedes Mal überholt), sondern die Verweise aus den
// Live-Meldungen sammeln und jede halbe Sekunde nur diese Modelle nachreichen: fertige Kacheln werden an Ort und Stelle ausgetauscht,
// neue eingefügt — in jeder Ansicht, ohne dass man sie wechseln muss (KONZEPT §3.4). Ansichten mit eigener Reihenfolge oder Auswahl
// (Neu, Warteschlange, Sammlung, Papierkorb, Baugruppe) laden weiter ganz, sie sind klein.
const nach = { refs: new Set(), zeit: null, unterwegs: false, seite: 0 };
const nachreichbar = () => !zustand.sammlung && !zustand.baugruppe && !["neu", "warteschlange", "papierkorb", "aufraeumen", "lager"].includes(zustand.ansicht);
// Was eine Kachel an eine andere Stelle bringt oder in eine andere Gruppe: dann Liste neu ordnen, sonst nur austauschen.
const lage = (x) => JSON.stringify([x.name, x.gewicht_g, x.masse, x.angelegt, x.entwurf, x.format, x.material, x.ordner, x.fehlt, x.fehler, x.drucke_n, x.gedruckt]);

function nachreichenPlanen(m) {
  for (const r of [m.ref, m.quelle, m.ziel]) if (r && /^(MODEL_ASSET|PART_GEOMETRY)\//.test(r)) nach.refs.add(r);
  if (nach.refs.size && !nach.zeit && !nach.unterwegs) nach.zeit = setTimeout(nachreichen, 500);
}

async function nachreichen() {
  nach.zeit = null;
  if (!nach.refs.size) return;
  // Eine ganze Liste ist unterwegs: danach. Sie zeigt den Stand von ihrem Beginn; was seitdem kam, reichen wir dann nach.
  if (ladeModelle.unterwegs) { nach.zeit = setTimeout(nachreichen, 500); return; }
  const refs = [...nach.refs];
  nach.refs.clear();
  nach.unterwegs = true;
  const nr = ladeModelle.nr;
  let r = null;
  try { r = await api("/api/modelle/aenderungen", { method: "POST", body: { refs, filter: filterJetzt() } }); }
  catch { refs.forEach((x) => nach.refs.add(x)); }           // später noch einmal
  finally {
    nach.unterwegs = false;
    if (nach.refs.size && !nach.zeit) nach.zeit = setTimeout(nachreichen, r ? 500 : 3000);
  }
  if (!r || nr !== ladeModelle.nr || !zustand.roh) return;   // inzwischen eine andere Ansicht gewählt: ihre Liste ist frischer
  const pos = new Map(zustand.roh.map((x, i) => [x.id, i]));
  const weg = new Set(r.weg);
  let ordnen = false;
  const getauscht = [];
  for (const k of r.modelle) {
    const i = pos.get(k.id);
    if (i == null) { zustand.roh.push(k); ordnen = true; continue; }
    if (lage(zustand.roh[i]) !== lage(k)) ordnen = true;
    zustand.roh[i] = k;
    getauscht.push(k);
  }
  if ([...weg].some((id) => pos.has(id))) { zustand.roh = zustand.roh.filter((x) => !weg.has(x.id)); ordnen = true; }
  if (ordnen) {
    // Die Kachel oben im Bild bleibt, wo sie ist: neue Modelle weiter oben schieben die Ansicht nicht weg.
    const anker = raster.anker();
    sortiere(zustand.roh);
    listeAnwenden();
    raster.anker(anker);
    seiteNachladen();
  } else {
    for (const k of getauscht) { const i = zustand.idIndex.get(k.id); if (i != null) zustand.modelle[i] = k; }
    raster.zeichne();
  }
  const ids = new Set(r.modelle.map((x) => x.id));
  if (zustand.gewaehlt && ids.has(zustand.gewaehlt)) waehle(zustand.gewaehlt, true);
}

// Ordnerbaum und Zähler links: während des Einlesens höchstens alle 5 s, nie zwei gleichzeitig.
function seiteNachladen() {
  if (nach.seite) return;
  nach.seite = setTimeout(async () => { try { await ladeSeite(); } finally { nach.seite = 0; } }, 5000);
}

function liveAenderung(m) {
  if (etwasLaeuft() && nachreichbar() && zustand.roh) return nachreichenPlanen(m);
  const meins = zustand.gewaehlt && [m.ref, m.quelle, m.ziel].includes(`MODEL_ASSET/${zustand.gewaehlt}`);
  if (meins) liveBetrifft = true;
  const feuern = () => {
    liveZeit = null;
    // Ist noch eine Liste unterwegs, wartet das Nachladen auf sie. Sonst überholte bei grossen Katalogen (Liste dauert länger als
    // LIVE_SCAN_MS) jedes Nachladen das vorige: alle Antworten verworfen, die Liste blieb stehen, und Klicks auf Filter gingen mit unter.
    if (ladeModelle.unterwegs) { ladeModelle.danach = feuern; return; }
    letztesLiveLaden = Date.now();
    neuLaden();
    if (liveBetrifft && zustand.gewaehlt) waehle(zustand.gewaehlt, true);
    liveBetrifft = false;
  };
  if (etwasLaeuft()) {
    // Beim Einlesen kommt fast jede Sekunde eine Änderung (FreeCAD, Vorschauen). Jedes Mal die ganze Liste holen und zeichnen hielte den
    // Rechner dauernd beschäftigt, auch den Server (er baut die Kacheln nach jeder Änderung neu). Stattdessen höchstens alle LIVE_SCAN_MS einmal.
    // Die erste Änderung nach einer Ruhepause lädt sofort (ein kleiner Import zeigt seine Modelle gleich); danach höchstens alle LIVE_SCAN_MS.
    if (liveZeit === null) liveZeit = setTimeout(feuern, Math.max(0, LIVE_SCAN_MS - (Date.now() - letztesLiveLaden)));
    return;
  }
  // Sonst: viele Änderungen hintereinander sammeln, dann einmal laden.
  clearTimeout(liveZeit);
  liveZeit = setTimeout(feuern, 300);
}

let liveVerbunden = 0;
function live() {
  const q = new EventSource("/api/live");
  q.onopen = () => {
    // Der Server schickt zuerst den ganzen Stand. Was in der Lücke geschah (oder ob der Server neu gestartet ist), steht darin — ein Ende,
    // das in die Lücke fiel, wird nicht nachgemeldet, steht aber neben „Bibliothek“.
    einlesen.gemeldet = null;
    if (liveVerbunden++) neuLaden();
  };
  q.onmessage = (e) => liveMeldung(JSON.parse(e.data));
  // Nach einem Neustart antwortet der Server, solange er den Bestand öffnet, mit 503 — darauf gibt EventSource auf, statt wie bei
  // einem geschlossenen Port weiter zu versuchen. Darum selbst neu verbinden.
  q.onerror = () => { if (q.readyState === EventSource.CLOSED) setTimeout(live, 2000); };
}

// Eine Meldung vom Server (eigene Funktion: die Prüfungen speisen damit Meldungen ein wie der Server).
function liveMeldung(m) {
  if (m.art === "scan") return liveScan(m);
  if (m.art === "worker") return liveWorker(m);
  if (m.art === "backup" || (m.art === "aktion" && m.was === "Backup")) backupLive(m);
  if (m.art === "backup") return;
  if (m.art === "aktion") {                    // Löschen/Wiederherstellen vieler Modelle, Backup: Fortschritt unten links
    if (m.laeuft && !zustand.aktion?.laeuft) m.beginn = Date.now(); else m.beginn = zustand.aktion?.beginn;
    zustand.aktion = m;
    return hintergrundZeichnen();
  }
  if (m.art === "neu_laden") {                 // zu viele Meldungen verpasst: alles neu — nach einer Liste, die noch unterwegs ist
    nach.refs.clear();
    if (ladeModelle.unterwegs) { ladeModelle.danach = neuLaden; return; }
    return neuLaden();
  }
  if (m.art === "graph" && m.stapel) { m.stapel.forEach(liveAenderung); return; }     // der Server fasst Änderungen zusammen
  liveAenderung(m);
}

document.documentElement.dataset.app = localStorageLesen("thema") || "dark";
document.documentElement.dataset.farbe = localStorageLesen("farbe") || "c";
neuLaden();
programmeAktualisieren();
$("#scan-abbrechen").onclick = async () => {
  $("#scan-abbrechen").hidden = true;
  try { await api("/api/scan/abbrechen", { method: "POST" }); } catch (err) { toast(err.message); }
};
api("/api/stand").then((s) => { $("#version").textContent = s.version || ""; zuletztZeigen(s.zuletzt_eingelesen); if (s.version) document.title = `PartAtlas ${s.version}`; if (s.scan) zustand.scan = { ...s.scan, ...(zustand.scan || {}) }; if (s.worker) zustand.worker = { ...s.worker, ...(zustand.worker || {}) }; hintergrundZeichnen(); abbrechenZeigen(); if (s.scan?.fcstd_frage && !zustand.fcstdGefragt) { zustand.fcstdGefragt = true; fcstdFrage(s.scan.fcstd_frage); } if (s.scan) einlesenZeichnen(zustand.scan); }).catch(() => {});
live();
try { nav.nr = history.state?.nr ?? 0; nav.hoechste = nav.nr; history.replaceState(momentaufnahme(), ""); } catch { /* s. o. */ }
$("#nav-zurueck")?.addEventListener("click", () => history.back());
$("#nav-vor")?.addEventListener("click", () => history.forward());
navKnoepfe();

// Aus dem Dateimanager ins Fenster gezogen: nur Bilder auf Vorschau oder Druck. Modelle und Ordner kommen allein über
// Importieren › Ordner hinzufügen (KONZEPT §3.4) — anderswo abgelegt geschieht nichts, auch kein Öffnen der Datei im Browser.
// Ein Bild aus der eigenen Leiste hat Dateityp „Files“, kommt aber nicht von
// aussen — sonst entstünde vom Original eine Kopie als eigenes Bild.
let vonGalerie = false;
document.addEventListener("dragstart", (e) => { vonGalerie = !!e.target.closest?.("#i-galerie"); }, true);
document.addEventListener("dragend", () => { vonGalerie = false; }, true);
const vonAussen = (e) => !gezogen && !vonGalerie && [...(e.dataTransfer?.types || [])].includes("Files");
// Bilder auf einen Druck (Foto dazu) oder auf den leeren Teil des Reiters „Drucke“ (neuer Druck mit Foto).
const druckZiel = (e) => (!galerie.m || galerie.m.papierkorb ? null : e.target.closest?.(".druck, .i-tafel[data-reiter='drucke']"));
const aufGalerie = (e) => !!(e.target.closest?.("#i-galerie") && galerie.m && !galerie.m.papierkorb);
const abwurfAufraeumen = () => document.querySelectorAll(".abwurf-ziel, .druck-ziel").forEach((x) => x.classList.remove("abwurf-ziel", "druck-ziel"));
window.addEventListener("dragleave", (e) => { if (vonAussen(e)) abwurfAufraeumen(); });
window.addEventListener("dragover", (e) => {
  if (!vonAussen(e)) return;
  e.preventDefault();
  const gal = aufGalerie(e), dz = gal ? null : druckZiel(e);
  abwurfAufraeumen();
  if (gal) $("#i-galerie")?.classList.add("abwurf-ziel");
  if (dz) dz.classList.add("druck-ziel");
  e.dataTransfer.dropEffect = gal || dz ? "copy" : "none";
});
window.addEventListener("drop", (e) => {
  if (!vonAussen(e)) return;
  e.preventDefault();
  const dz = druckZiel(e);
  abwurfAufraeumen();
  if (aufGalerie(e)) return bilderHochladen(e.dataTransfer.files);
  if (dz) {
    const did = dz.closest(".druck")?.dataset.druck || null;
    const datei = [...e.dataTransfer.files].find((f) => /\.(gcode|3mf)$/i.test(f.name));
    if (datei) return druckDateiAblegen(did, datei);
    return druckBilderAblegen(did, e.dataTransfer.files);
  }
});
document.querySelectorAll("[data-layout]").forEach((b) => b.classList.toggle("an", b.dataset.layout === zustand.layout));
kachelKnopfZeigen();

// Datei-Details auf- oder zugeklappt lassen, wie man es zuletzt wollte.
document.addEventListener("toggle", (e) => {
}, true);

function imInspektorAmTippen() {
  const a = document.activeElement;
  return !!(a && a.closest?.("#inspektor") && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName));
}
document.addEventListener("focusout", (e) => {
  if (!e.target.closest?.("#inspektor") || !zustand.nachholen) return;
  // Erst nach dem Wechsel des Fokus prüfen: springt er ins nächste Feld, weiter warten.
  setTimeout(() => {
    if (zustand.nachholen && !imInspektorAmTippen() && zustand.gewaehlt) { zustand.nachholen = false; waehle(zustand.gewaehlt, true); }
  }, 0);
});

// ---------------------------------------------------------------- Abschnitte der Seitenleiste
//
// Einklappbar wie in VS Code; der Zustand bleibt je Abschnitt gemerkt. Beim
// Ziehen einer Kachel klappt ein zugeklappter Abschnitt auf, wenn man kurz
// über seiner Überschrift verweilt — so bleibt er Ablageziel.

function sektionSetzen(sek, zu) {
  sek.dataset.zu = zu ? "1" : "";
  localStorageSchreiben("sektion." + sek.dataset.sektion, zu ? "1" : "0");
}
document.querySelectorAll(".sektion").forEach((sek) => {
  if (sek.dataset.sektion === "ordner") return;     // die Bibliothek ist immer offen; zu klappen sind nur ihre Ordner
  const gemerkt = localStorageLesen("sektion." + sek.dataset.sektion);
  if (gemerkt != null) sek.dataset.zu = gemerkt === "1" ? "1" : "";
});
document.addEventListener("click", (e) => {
  const kopf = e.target.closest?.(".sk-kopf");
  if (kopf) { const sek = kopf.closest(".sektion"); sektionSetzen(sek, !sek.dataset.zu); }
});
let sekZiehZeit = null;
document.addEventListener("dragover", (e) => {
  const kopf = e.target.closest?.(".sektion[data-zu='1'] h3");
  if (!kopf) { clearTimeout(sekZiehZeit); sekZiehZeit = null; return; }
  if (!sekZiehZeit) sekZiehZeit = setTimeout(() => { sektionSetzen(kopf.closest(".sektion"), false); sekZiehZeit = null; }, 600);
});

// ---------------------------------------------------------------- Rechtsklick-Menü
//
// Wie im Dateimanager: Rechtsklick auf eine Kachel wählt sie (oder lässt
// die Auswahl stehen, wenn sie dazugehört) und zeigt, was man damit tun kann.
// Für mehrere gilt, was für mehrere Sinn ergibt.

async function kontextMenu(e, id) {
  e.preventDefault();
  const mehrere = zustand.auswahl.size > 1 && zustand.auswahl.has(id);
  const modelle = mehrere ? [...zustand.auswahl] : [id];
  if (!mehrere && zustand.gewaehlt !== id) waehle(id);
  const m = zustand.modelle.find((x) => x.id === id) || {};
  const papierkorb = zustand.ansicht === "papierkorb";
  let eintraege;
  if (zustand.ansicht === "archiv") {
    eintraege = [["aus-archiv", `↩ Aus dem Archiv zurückholen${mehrere ? ` (${modelle.length})` : ""}`]];
  } else if (papierkorb) {
    // Endgültig nur je Modell, nie für eine Auswahl: ein „alles leeren“ gibt es bewusst nicht.
    eintraege = [["wiederherstellen", `↩ Wiederherstellen${mehrere ? ` (${modelle.length})` : ""}`],
      ...(mehrere ? [] : [["-"], ["endgueltig", "Endgültig entfernen …", "gefahr"]])];
  } else if (mehrere) {
    eintraege = [
      ["kopf", `${modelle.length} Modelle`],
      ["warteschlange", "☰ In die Warteschlange"], ["druck", "🖨 Zusammen gedruckt …"], ["gedruckt", "✓ Als gedruckt markieren"], ["favorit", "♥ Favorit"], ["entwurf", "✎ Entwurf ein/aus"],
      ["-"], ["tag", "＃ Tag …"], ["material", "Material …"], ["baugruppe", "🧩 Zu Baugruppe …"], ["sammlung", "▤ Zu Sammlung …"],
      ...(modelle.length <= 12 ? [["varianten", "⧉ Als Varianten verknüpfen"]] : []),
      ["-"], ["verschieben", "In anderen Ordner verschieben …"], ["ins-archiv", "🗄 Ins Archiv"], ["-"], ["loeschen", "Löschen …", "gefahr"]];
  } else {
    const prog = await ladeProgramme();
    const { je } = programmeFuer(m, prog);
    const da = !m.fehlt;
    const kein = { slicer: "Kein Slicer für dieses Format", cad: "Kein CAD-Programm für dieses Format" };
    const oeffnen = Object.keys(prog.arten).filter((art) => !(art === "cad" && geslict(m))).map((art) => {
      const liste = je[art];
      if (!liste.length) return ["einrichten", `${ART_SYMBOL[art] || "↗"} ${kein[art] || "Kein Programm"} — einrichten …`, "aus"];
      if (liste.length === 1) return ["oeffnen", `${ART_SYMBOL[art] || "↗"} In ${esc(liste[0].name)} öffnen`, "", liste[0].pfad];
      return ["unter", `${ART_SYMBOL[art] || "↗"} ${art === "slicer" ? "Im Slicer" : "Im CAD"} öffnen`, "",
        liste.map((p, i) => `<button data-km="oeffnen" data-pfad="${esc(p.pfad)}">${esc(progName(p, liste))}${p.standard || (art === "cad" && i === 0) ? ' <small class="dim">Standard</small>' : ""}</button>`).join("")];
    });
    eintraege = [
      ...(da ? [...oeffnen, ...(nurSlicer(m, je) ? [] : [["system", "↗ Mit dem System öffnen"]]), ["ordner", "📂 Im Ordner zeigen"], ["-"]] : []),
      ["ws", m.warteschlange != null ? "☰ Aus der Warteschlange" : "☰ In die Warteschlange"],
      ["druck1", "🖨 Druck anlegen …"],
      ["gedruckt1", m.gedruckt ? "○ Als nicht gedruckt markieren" : "✓ Als gedruckt markieren"],
      ["favorit1", m.favorit ? "♡ Kein Favorit mehr" : "♥ Favorit"],
      ["entwurf1", m.entwurf ? "✎ Kein Entwurf mehr" : "✎ Als Entwurf markieren"],
      ["-"], ["baugruppe", "🧩 Zu Baugruppe …"], ["sammlung", "▤ Zu Sammlung …"],
      ...(da ? [["vorschau-berechnen", "Vorschaubild berechnen"]] : []),
      ["-"], ["umbenennen", "Umbenennen"], ["verschieben", "In anderen Ordner verschieben …"], ["ins-archiv", "🗄 Ins Archiv"],
      ["-"], ["loeschen", "Löschen …", "gefahr"]];
  }
  eintraege = eintraege.filter(([k]) => ab2(k));
  const menu = $("#kontext");
  menu.innerHTML = eintraege.map(([k, t, kl, extra]) => k === "-" ? "<hr>" : k === "kopf" ? `<div class="km-kopf">${esc(t)}</div>`
    : k === "unter" ? `<div class="km-unter"><button type="button">${t}<span class="km-pfeil">▸</span></button><div class="menu km-flyout">${extra}</div></div>`
    : `<button data-km="${k}" class="${kl || ""}" ${extra ? `data-pfad="${esc(extra)}"` : ""}>${t}</button>`).join("");
  kontextMenu.ziel = { id, modelle, m };
  menu.hidden = false;
  // Im Fenster halten: am Rand nach links bzw. oben aufklappen.
  const b = menu.getBoundingClientRect();
  menu.style.left = Math.min(e.clientX, innerWidth - b.width - 6) + "px";
  menu.style.top = Math.min(e.clientY, innerHeight - b.height - 6) + "px";
  menu.classList.toggle("flyout-links", menu.getBoundingClientRect().right + 220 > innerWidth);
}

// FCStd über FreeCAD: ein Dokument kann Programmcode enthalten, der beim Laden läuft — deshalb nie ohne Zusage. Einmal je Sitzung
// gefragt; „Nicht jetzt“ fragt beim nächsten Start wieder, „Nie“ merkt sich die Antwort (Einstellungen › Einlesen).
async function fcstdFrage(n) {
  const a = await dialog(`<h2>FreeCAD-Dateien über FreeCAD einlesen?</h2>
    <p>${n} ${n === 1 ? "FreeCAD-Datei hat" : "FreeCAD-Dateien haben"} noch keine Maße, kein Gewicht und keine 3D-Ansicht. PartAtlas kann
      sie dafür im Hintergrund in FreeCAD laden, ohne Fenster.</p>
    <p class="dim">Das Vorschaubild, das du vielleicht schon siehst, steckt in der Datei selbst (FreeCAD legt es beim Speichern hinein).
      PartAtlas liest es nur aus — FreeCAD wurde dafür nicht gestartet.</p>
    <p><b>Wichtig:</b> Ein FreeCAD-Dokument kann Programmcode enthalten, der beim Laden ausgeführt wird. Das ist dasselbe, als würdest du die
      Datei in FreeCAD öffnen. Mach das nur für Dateien aus Quellen, denen du vertraust; bei heruntergeladenen Archiven aus dem Netz ist das
      Risiko höher als bei eigenen Konstruktionen.</p>
    <div class="knoepfe"><button class="knopf" value="nie">Nie</button><button class="knopf" value="nein">Nicht jetzt</button><button class="knopf akzent" value="ja">Ja, einlesen</button></div>`);
  if (a !== "ja" && a !== "nie") return;
  try {
    await api("/api/einstellungen", { method: "PUT", body: { fcstd_freecad: a === "ja" ? "ja" : "nein" } });
    if (a === "ja") { await api("/api/cad/starten", { method: "POST" }); toast("FCStd-Dateien werden über FreeCAD umgewandelt …"); }
  } catch (e) { toast(e.message); }
}

// Was mit der Umwandlung über FreeCAD ist — sonst sieht man bei einem CAD-Modell ohne Vorschau nie, woran es liegt.
function cadZeile(m) {
  if (m.format !== "step" && m.format !== "fcstd") return "";
  const sc = zustand.scan || {};
  let text, knopf = "";
  // Ein Bild aus der Datei ist eine Vorschau; was FreeCAD zusätzlich bringt, sind Maße, Gewicht und die 3D-Ansicht.
  const bild = m.ansichten?.some((a) => a.art === "extrahiert") ? "Die Vorschau ist das Bild, das in der Datei gespeichert ist. " : "";
  const zusatz = bild ? "Maße, Gewicht und 3D-Ansicht kommen mit FreeCAD" : "Vorschau, Maße und 3D-Ansicht kommen mit FreeCAD";
  if (m.cad === "ok") text = "Netz, Maße und Vorschau stammen aus FreeCAD.";
  else if (m.cad === "fehler") {
    text = `Die Umwandlung über FreeCAD ist gescheitert: <code>${esc(m.cad_fehler || "ohne Meldung")}</code>`;
    knopf = `<button class="knopf klein" data-cad-erneut>Alle gescheiterten erneut versuchen</button>`;
  } else if (sc.laeuft) text = "Wird gerade eingelesen …";
  else if (sc.cad_ohne_freecad) text = `${zusatz}, aber PartAtlas hat beim letzten Einlesen keinen Aufruf von FreeCAD ermittelt${sc.cad_programm ? ` (erkannt: <code>${esc(sc.cad_programm)}</code>)` : " (kein CAD-Programm erkannt)"}. Einstellungen › Programme: CAD wählen.`;
  else if (m.format === "fcstd" && sc.fcstd_frage) text = `${zusatz}. PartAtlas hat gefragt, ob FCStd-Dateien über FreeCAD eingelesen werden dürfen — noch keine Zusage (Einstellungen › Einlesen).`;
  else if (m.format === "fcstd") text = `${zusatz}, sobald du es erlaubst: FCStd-Dateien liest PartAtlas nur nach deiner Zusage über FreeCAD (Einstellungen › Einlesen).`;
  else text = `${zusatz}; das geschieht beim nächsten Einlesen.`;
  return `<div class="i-titel">FREECAD</div><div class="i-karte"><div class="dim" style="padding:4px 0">${bild}${text}</div>${knopf}</div>`;
}
document.addEventListener("click", async (e) => {
  if (e.target.closest("[data-cad-erneut]")) {
    try { const r = await api("/api/cad/erneut", { method: "POST" }); toast(`${r.zurueckgesetzt} Datei${r.zurueckgesetzt === 1 ? "" : "en"} werden erneut versucht …`); }
    catch (err) { toast(err.message); }
  }
  if (e.target.closest("#ein-sichern")) {
    try { await api("/api/sicherungen", { method: "POST" }); toast("Gesichert."); sicherungenZeigen(); } catch (err) { toast(err.message); }
  }
  if (e.target.closest("#ein-bestand-zeigen")) {
    try { await api("/api/bestand/zeigen", { method: "POST" }); } catch (err) { toast(err.message); }
  }
  if (e.target.closest("#ein-sicherungen-zeigen")) {
    try { await api("/api/sicherungen/zeigen", { method: "POST" }); } catch (err) { toast(err.message); }
  }
  if (e.target.closest("#ein-protokoll")) {
    try { await api("/api/protokoll/zeigen", { method: "POST" }); } catch (err) { toast(err.message); }
  }
});

// Die Sicherungen in den Einstellungen (KONZEPT §3.3a): eine ruhige Tabelle Zeit · Anlass · Grösse · Zurückholen. Sehen, dass es sie
// gibt, ist schon die halbe Beruhigung; zurückholen geht im laufenden Betrieb.
const SICH_ZEIT = (z) => new Date(z.replace(" ", "T")).toLocaleString("de-DE", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const SICH_MB = (b) => b == null ? "" : b >= 1048576 ? `${zahl(b / 1048576, 1)} MB` : `${zahl(b / 1024, 0)} kB`;
async function sicherungenZeigen() {
  const el = document.getElementById("ein-sicherungen");
  if (!el) return;
  try {
    const { liste } = await api("/api/sicherungen");
    sicherungenZeigen.liste = liste;
    el.innerHTML = liste.length ? `<table class="sich-tabelle"><tbody>${liste.map((x) => `<tr>
        <td class="mono">${esc(SICH_ZEIT(x.zeit))}</td><td>${esc(x.anlass)}</td><td class="mono dim">${SICH_MB(x.bytes)}</td>
        <td><button type="button" class="knopf klein" data-sich-zurueck="${esc(x.name)}">Zurückholen …</button></td></tr>`).join("")}</tbody></table>`
      : `<p class="dim">Noch keine Sicherung.</p>`;
  } catch { el.innerHTML = `<p class="dim">Sicherungen nicht lesbar.</p>`; }
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-sich-zurueck]");
  if (!b) return;
  const x = (sicherungenZeigen.liste || []).find((s) => s.name === b.dataset.sichZurueck);
  if (!x) return;
  const r = await rueckfrage(`<h2>Stand vom ${esc(SICH_ZEIT(x.zeit))} zurückholen?</h2>
    <p><b>${esc(x.anlass)}.</b> Deine Daten in PartAtlas werden durch diesen Stand ersetzt: was du seitdem geändert hast — Tags, Sammlungen, Drucke,
      Baugruppen —, ist danach nicht mehr da.</p>
    <p class="dim">Vorher sichert PartAtlas den jetzigen Stand; auch das Zurückholen lässt sich so wieder rückgängig machen. Deine Dateien in
      den Ordnern bleiben unberührt. Einlesen und Hintergrundarbeit halten dafür kurz an.</p>
    <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf akzent" value="ja">Zurückholen</button></div>`);
  if (r.a !== "ja") return;
  b.disabled = true;
  b.textContent = "Wird zurückgeholt …";
  try {
    await api(`/api/sicherungen/${encodeURIComponent(x.name)}/zurueckholen`, { method: "POST" });
    location.reload();          // ein ganz anderer Stand: alles neu, nichts aus dem alten im Speicher der Seite
  } catch (err) { toast(err.message); sicherungenZeigen(); }
});
new MutationObserver(() => {
  if (document.getElementById("ein-sicherungen")?.textContent.trim() === "…") sicherungenZeigen();
  if (document.getElementById("ein-backup")?.textContent.trim() === "…") backupZeigen();      // ausgeblendet bis nach 1.0 (OFFEN.md)
}).observe(document.getElementById("dialog"), { childList: true, subtree: true });

// Backup als ZIP (KONZEPT §3.3a) — in 1.0 ausgeblendet (kein #ein-backup im Reiter): ohne Wiederherstellen wäre es eine halbe Funktion.
// Kommt nach 1.0 zusammen mit dem Wiederherstellen zurück (OFFEN.md). Stand, Zielordner, je Zeile was hinein kommt mit Grösse, Erstellen mit Fortschritt. Die Zeilen und
// Grössen rechnet der Server (backup.py); hier wird nur gezeigt und umgeschaltet.
const BK_GROESSE = (b) => b >= 1e9 ? `${zahl(b / 1e9, 1)} GB` : b >= 1e6 ? `${zahl(b / 1e6, 0)} MB` : `${zahl((b || 0) / 1e3, 0)} kB`;
function bkVor(iso) {
  const tage = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86400000);
  return tage <= 0 ? "heute" : tage === 1 ? "gestern" : `vor ${tage} Tagen`;
}
async function backupZeigen(daten) {
  const el = document.getElementById("ein-backup");
  if (!el) return;
  let u = daten;
  if (!u) {
    try { u = await api("/api/backup"); } catch { el.innerHTML = `<p class="dim">Backup-Einstellungen nicht lesbar.</p>`; return; }
  }
  backupZeigen.u = u;
  const l = u.letztes;
  const stand = l ? `Letztes Backup <b>${bkVor(l.zeit)}</b> · ${anzahl(l.modelle)} Modelle · ${BK_GROESSE(l.bytes)}${l.nicht_lesbar
    ? ` · <span class="warn">${anzahl(l.nicht_lesbar)} ${l.nicht_lesbar === 1 ? "Datei" : "Dateien"} nicht lesbar</span>` : ""}` : "Noch kein Backup.";
  const summe = u.zeilen.filter((z) => z.an).reduce((s, z) => s + z.bytes, 0);
  const laeuft = u.status?.laeuft;
  el.innerHTML = `<div class="bk-stand">${stand}</div>
    <div class="bk-ziel"><span>Zielordner</span><code class="${u.ziel ? "" : "dim"}">${esc(u.ziel || "noch keiner gewählt")}</code>
      <button type="button" class="knopf klein" data-bk-ziel>${u.ziel ? "Ändern …" : "Wählen …"}</button>
      ${u.ziel ? `<button type="button" class="knopf klein" data-bk-zeigen>Zeigen</button>` : ""}</div>
    <table class="bk-zeilen"><tbody>${u.zeilen.map((z) => `<tr>
      <td><input type="checkbox" data-bk-zeile="${esc(z.id)}" ${z.an ? "checked" : ""} ${z.immer || laeuft ? "disabled" : ""}
        aria-label="${esc(z.titel)}"></td>
      <td><b>${esc(z.titel)}</b>${z.immer ? ` <span class="dim">· immer</span>` : ""}<div class="dim">${esc(z.hinweis)}</div></td>
      <td class="mono dim">${z.dateien ? BK_GROESSE(z.bytes) : "leer"}</td></tr>`).join("")}</tbody></table>
    ${u.unbekannt?.length ? `<p class="dim">Kommt zusätzlich als „Sonstiges“ mit: ${u.unbekannt.map(esc).join(", ")}.</p>` : ""}
    <div class="bk-fuss"><span>Zusammen etwa <b>${BK_GROESSE(summe)}</b> (vor dem Packen)</span>
      <span>Im Zielordner behalten: die letzten <input type="number" id="bk-behalten" min="1" max="50" value="${u.behalten}"> Backups</span></div>
    <div class="bk-knoepfe" id="bk-knoepfe">${laeuft ? bkLauf(u.status)
      : `<button type="button" class="knopf akzent" data-bk-start ${u.ziel ? "" : "disabled title=\"Erst einen Zielordner wählen\""}>Backup erstellen</button>`}</div>`;
}
const bkLauf = (st) => `<div class="bk-lauf"><span>Backup läuft … ${anzahl(st.fertig || 0)} / ${anzahl(st.gesamt || 0)} Dateien</span>
  <div class="balken klein"><i style="width:${Math.round(((st.fertig || 0) / (st.gesamt || 1)) * 100)}%"></i></div>
  <button type="button" class="knopf klein" data-bk-abbrechen>Abbrechen</button></div>`;

// Der Zielordner: der Ordnerdialog des Rechners; gibt es keinen, ein Feld für den Pfad. Ein Ordner mit Modellen oder im Bestand lehnt
// der Server mit einem Satz ab.
async function backupZielWaehlen() {
  let w;
  try { w = await api("/api/backup/ziel/waehlen", { method: "POST" }); } catch (e) { return toast(e.message); }
  if (w.abgebrochen) return null;
  if (!w.keinDialog) return w.pfad;
  const r = await rueckfrage(`<h2>Zielordner für das Backup</h2>
    <p class="dim">Der vollständige Pfad eines vorhandenen Ordners — nicht in einem Ordner mit Modellen.</p>
    <input type="text" name="pfad" value="${esc(backupZeigen.u?.ziel || "")}" style="width:100%">
    <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf akzent" value="ja">Übernehmen</button></div>`);
  return r.a === "ja" && r.pfad.trim() ? r.pfad.trim() : null;
}
async function backupSetzen(werte) {
  try { backupZeigen(await api("/api/backup", { method: "PUT", body: werte })); } catch (e) { toast(e.message); backupZeigen(); }
}
document.addEventListener("click", async (e) => {
  if (!e.target.closest?.("#ein-backup")) return;
  if (e.target.closest("[data-bk-ziel]")) {
    const pfad = await backupZielWaehlen();
    if (pfad) backupSetzen({ ziel: pfad });
  }
  if (e.target.closest("[data-bk-zeigen]")) { try { await api("/api/backup/zeigen", { method: "POST" }); } catch (err) { toast(err.message); } }
  if (e.target.closest("[data-bk-start]")) {
    try { const st = await api("/api/backup", { method: "POST" }); $("#bk-knoepfe").innerHTML = bkLauf(st); } catch (err) { toast(err.message); }
  }
  if (e.target.closest("[data-bk-abbrechen]")) { try { await api("/api/backup/abbrechen", { method: "POST" }); } catch (err) { toast(err.message); } }
});
document.addEventListener("change", (e) => {
  const z = e.target.closest?.("[data-bk-zeile]");
  if (z) backupSetzen({ zeilen: { [z.dataset.bkZeile]: z.checked } });
  if (e.target.id === "bk-behalten") backupSetzen({ behalten: e.target.value });
});
// Live: Fortschritt im offenen Reiter (nur die Zeile, nicht alles neu rechnen), am Ende das Ergebnis.
function backupLive(m) {
  if (m.art === "aktion" && m.was === "Backup" && m.laeuft && $("#bk-knoepfe")) $("#bk-knoepfe").innerHTML = bkLauf(m);
  if (m.art !== "backup") return;
  if (m.ergebnis === "fertig") toast(`Backup fertig: ${m.letztes.name} (${BK_GROESSE(m.letztes.bytes)})${m.letztes.nicht_lesbar
    ? ` — ${anzahl(m.letztes.nicht_lesbar)} ${m.letztes.nicht_lesbar === 1 ? "Datei liess" : "Dateien liessen"} sich nicht lesen, siehe Protokoll` : ""}.`);
  else if (m.ergebnis === "abgebrochen") toast("Backup abgebrochen — es wurde nichts geschrieben.");
  else if (m.ergebnis === "fehler") toast(`Backup gescheitert: ${m.fehler}`);
  backupZeigen();
}

// ---------------------------------------------------------------- Ordner wie im Dateimanager
// Umbenennen direkt im Baum (F2 oder Rechtsklick): Enter oder ein Klick daneben übernimmt, Esc bricht ab; eine Ablehnung (Name vergeben,
// verbotenes Zeichen) meldet sich und lässt das Feld offen — wie im Explorer. Danach „Rückgängig“ in der Meldung und Strg+Z.

function ordnerIdErsetzen(alt, neu) {      // der gewählte und die aufgeklappten Ordner folgen dem neuen Namen
  const ersetze = (x) => x === alt ? neu : x.startsWith(alt + "/") ? neu + x.slice(alt.length) : x;
  if (zustand.ordner) zustand.ordner = ersetze(zustand.ordner);
  zustand.offen = new Set([...zustand.offen].map(ersetze));
  localStorageSchreiben("offen", JSON.stringify([...zustand.offen]));
}

async function ordnerBewegen(id, ziel, text) {
  const r = await api("/api/ordner/bewegen", { method: "POST", body: { id, ...ziel } });
  if (r.id === r.vorher) return r;
  ordnerIdErsetzen(r.vorher, r.id);
  const altName = r.vorher.split("/").pop(), altEltern = r.vorher.slice(0, r.vorher.lastIndexOf("/"));
  const zurueck = "name" in ziel ? { name: altName } : { eltern: altEltern };
  ordnerAktion.letzte = { rueck: async () => {
    const z = await api("/api/ordner/bewegen", { method: "POST", body: { id: r.id, ...zurueck } });
    ordnerIdErsetzen(z.vorher, z.id);
  } };
  toast(text(r), { aktionen: [["Rückgängig", rueckgaengig]], dauer: 8000 });
  await ladeSeite();
  neuLaden();
  return r;
}

// Wie im Explorer: der neue Ordner heisst „Neuer Ordner“ (oder „Neuer Ordner (2)“) und steht gleich zum Umbenennen offen; Esc lässt
// den Namen so. Kein Rückgängig dafür — PartAtlas löscht in deinen Ordnern nichts, auch keinen eben angelegten.
async function ordnerNeu(eltern) {
  let id;
  try { id = (await api("/api/verzeichnisse", { method: "POST", body: { eltern, frei: true } })).id; } catch (e) { return toast(e.message); }
  ordnerAktion.letzte = null;
  zustand.offen.add(eltern);
  localStorageSchreiben("offen", JSON.stringify([...zustand.offen]));
  await ladeSeite();
  ordnerUmbenennenStart(id);
}

const ordnerName = (id) => id.includes("/") ? id.split("/").pop() : (zustand.wurzelNamen?.get(id) || id);

async function ordnerVerschiebenNach(id) {
  const ziel = await ordnerWahl(`„${id.split("/").pop()}“ verschieben nach …`, "Der Ordner geht mit allem, was darin liegt. Modelle behalten Tags, Drucke und Baugruppen.",
    id.slice(0, id.lastIndexOf("/")), id);
  if (!ziel) return;
  try {
    await ordnerBewegen(id, { eltern: ziel }, () => `„${id.split("/").pop()}“ verschoben nach „${ordnerName(ziel)}“.`);
  } catch (e) { toast(e.message, { dauer: 6000 }); }
}

// Rückgängig für den letzten Schritt (Ordner umbenennen oder verschieben, Modell umbenennen oder verschieben, Modelle entfernen) — Knopf in der Meldung und Strg+Z.
async function rueckgaengig() {
  if (laufendeAenderungen.size) {
    const hinweis = setTimeout(() => toast("Einen Moment — die letzte Änderung läuft noch …"), 400);
    await aenderungenAbwarten();
    clearTimeout(hinweis);
  }
  const l = ordnerAktion.letzte;
  if (!l) return;
  ordnerAktion.letzte = null;
  try {
    await l.rueck();
    toast("Rückgängig gemacht.");
  } catch (e) { toast(e.message); }
  await ladeSeite();
  neuLaden();
}

function ordnerUmbenennenStart(id, vorschlag) {
  const knopf = document.querySelector(`.eintrag[data-ordner="${CSS.escape(id)}"]`);
  if (!knopf || knopf.dataset.wurzel !== undefined) return;
  const alt = id.split("/").pop();
  const zeile = document.createElement("div");
  zeile.className = "eintrag baum-bearbeiten";
  zeile.style.cssText = knopf.style.cssText;
  zeile.innerHTML = `<span><span class="pfeil"></span><input type="text" class="baum-name" spellcheck="false" aria-label="Neuer Name für ${esc(alt)}"></span>`;
  const feld = zeile.querySelector("input");
  feld.value = vorschlag ?? alt;
  ordnerAktion.bearbeitet = id;
  knopf.replaceWith(zeile);
  $("#ordner")._html = null;          // der Baum ist von Hand geändert: das nächste Zeichnen muss ihn abgleichen, auch bei gleichem Inhalt
  feld.focus();
  feld.select();
  let fertig = false;
  const ende = async (uebernehmen) => {
    if (fertig) return;
    fertig = true;
    const name = feld.value.trim();
    ordnerAktion.bearbeitet = null;
    if (!uebernehmen || name === alt) return ladeSeite();
    try {
      await ordnerBewegen(id, { name }, (r) => `„${alt}“ umbenannt in „${r.id.split("/").pop()}“.`);
    } catch (err) {
      toast(err.message, { dauer: 6000 });
      await ladeSeite();
      ordnerUmbenennenStart(id, feld.value);          // weiter im Feld, mit dem, was getippt war
    }
  };
  feld.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") { e.preventDefault(); ende(true); }
    if (e.key === "Escape") { e.preventDefault(); ende(false); }
  });
  feld.addEventListener("blur", () => ende(true));
  for (const art of ["click", "mousedown", "dblclick"]) feld.addEventListener(art, (e) => e.stopPropagation());
}

// Das Handbuch (web/handbuch/) in einem neuen Tab, beim Kapitel zur jetzigen Ansicht, wenn es eines gibt.
function handbuchOeffnen() {
  const kapitel = BEREINIGEN.includes(zustand.ansicht) ? "bereinigen" : zustand.baugruppe ? "baugruppen" : "";
  window.open(`/handbuch${kapitel ? "#" + kapitel : ""}`, "_blank", "noopener");
}
document.addEventListener("click", (e) => { if (e.target.closest?.("#handbuch")) handbuchOeffnen(); });

async function ordnerZeigen(id) {
  try { await api("/api/ordner/im_ordner", { method: "POST", body: { id } }); } catch (e) { toast(e.message); }
}

// Ordner aus dem Katalog entfernen: die Modelle darin gehen in den Papierkorb von PartAtlas. Der Ordner und alles darin bleibt auf der
// Platte — PartAtlas löscht in den Ordnern des Anwenders nichts; wer ihn auch loswerden will, tut das im Dateimanager, dorthin führt
// der Knopf. (Der Ordnerbaum zeigt nur Ordner mit Modellen: nach dem Entfernen verschwindet er aus der Seitenleiste.)
async function ordnerLoeschen(id, name) {
  let i;
  try { i = await api(`/api/ordner/inhalt?id=${encodeURIComponent(id)}`); } catch (e) { return toast(e.message); }
  if (!i.modelle.length) {
    const a = await dialog(`<h2>Ordner „${esc(name)}“</h2>
      <p>Es liegen keine Modelle aus PartAtlas darin${i.andere_n ? `, aber ${i.andere_n} ${i.andere_n === 1 ? "andere Datei" : "andere Dateien"}` : ""}. Es gibt nichts aus PartAtlas zu entfernen,
        und PartAtlas löscht in deinen Ordnern nichts.</p>
      <div class="knoepfe"><button class="knopf" value="nein">Schließen</button><button class="knopf akzent" value="zeigen">Im Dateimanager zeigen</button></div>`);
    if (a === "zeigen") ordnerZeigen(id);
    return;
  }
  const r = await loeschDialog(i.modelle, `Ordner „${esc(name)}“ aus PartAtlas entfernen?`, { id, inhalt: i });
  if (!r) return;
  if (r.fehler?.length) toast(`${r.fehler.length} Modelle ließen sich nicht entfernen: ${r.fehler[0].fehler}`);
  if (zustand.ordner === id || zustand.ordner.startsWith(id + "/")) zustand.ordner = id.slice(0, id.lastIndexOf("/"));
  await ladeSeite();
  neuLaden();
  const a = await dialog(`<h2>Aus PartAtlas entfernt</h2>
    <p>${r.modelle} ${r.modelle === 1 ? "Modell liegt" : "Modelle liegen"} im Papierkorb von PartAtlas. <b>Der Ordner und seine Dateien liegen unverändert auf der Platte:</b></p>
    <p class="dim">${esc(r.pfad)}</p>
    <p>Willst du ihn auch von der Platte löschen, geht das im Dateimanager.</p>
    <div class="knoepfe"><button class="knopf" value="nein">Schließen</button><button class="knopf akzent" value="zeigen">Im Dateimanager zeigen</button></div>`);
  if (a === "zeigen") ordnerZeigen(id);
}

async function wurzelEntfernen({ id, name, pfad, anzahl }) {
  const a = await dialog(`<h2>Ordner aus PartAtlas entfernen?</h2>
    <p><b>${esc(name)}</b>${anzahl ? ` — ${anzahl} ${anzahl === 1 ? "Modell" : "Modelle"}` : ""}<br><code>${esc(pfad)}</code></p>
    <p class="dim">Die Dateien auf der Platte bleiben unberührt. Tags, Bilder und Verknüpfungen der Modelle bleiben erhalten;
      die Modelle gelten als „Datei fehlt“, bis der Ordner wieder hinzugefügt wird. Du findest ihn im Papierkorb (🗑 links) und holst ihn
      dort mit einem Klick zurück.</p>
    <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf gefahr" value="ja">Entfernen</button></div>`);
  if (a !== "ja") return;
  try {
    await api(`/api/wurzeln/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (zustand.ordner === id || zustand.ordner.startsWith(id + "/")) zustand.ordner = "";
    toast("Ordner entfernt.");
    await ladeSeite();
    neuLaden();
  } catch (e) { toast(e.message); }
}

// Der Ordner liegt jetzt woanders (neuer Einhängepunkt, anderes Laufwerk): nur der Pfad der Wurzel wird umgesetzt, der Server prüft vorher,
// ob die bekannten Dateien dort liegen, und liest danach ein (ohne Neues zu berechnen, wo nichts anders ist).
async function wurzelOrtAendern({ id, name, pfad }) {
  const a = await dialog(`<h2>Ort von „${esc(name)}“ ändern</h2>
    <p>Bisher: <code>${esc(pfad)}</code></p>
    <p class="dim">Für den Fall, dass der Ordner jetzt an anderer Stelle liegt — anderes Laufwerk, neuer Einhängepunkt, umbenannt. Tags, Drucke und
      Bilder bleiben; die Dateien werden nicht neu berechnet, wenn sie dort unverändert liegen.</p>
    <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf akzent" value="ja">Neuen Ort wählen …</button></div>`);
  if (a !== "ja") return;
  let neu;
  try { neu = await ordnerAuswahl("Neuen Ort wählen", "Diesen Ordner wählen"); } catch (e) { return toast(e.message); }
  if (!neu) return;
  let p;
  try { p = await api(`/api/wurzeln/${encodeURIComponent(id)}/ort/pruefen`, { method: "POST", body: { pfad: neu } }); } catch (e) { return toast(e.message); }
  const wo = `<p><code>${esc(p.pfad)}</code></p>`;
  const knoepfe = (ja, akzent = true) => `<div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf ${akzent ? "akzent" : ""}" value="ja">${ja}</button></div>`;
  let frage;
  if (p.bekannt && !p.gefunden) {
    await dialog(`<h2>Das ist wohl nicht der Ordner</h2>${wo}
      <p>In diesem Ordner liegt keine der bekannten Dateien — vermutlich der falsche Ordner. Liegen die Dateien dort in anderen Unterordnern, füge den
        Ordner neu hinzu; PartAtlas erkennt die Modelle am Inhalt wieder.</p>
      <div class="knoepfe"><button class="knopf" value="nein">Schließen</button></div>`);
    return;
  } else if (!p.bekannt) {
    frage = await dialog(`<h2>Ort ändern?</h2>${wo}${knoepfe("Ort ändern")}`);
  } else if (p.gefunden === p.geprueft) {
    frage = await dialog(`<h2>Ort ändern?</h2>${wo}<p>Alle geprüften Dateien liegen dort (${p.gefunden} von ${p.geprueft}).</p>${knoepfe("Ort ändern")}`);
  } else {
    frage = await dialog(`<h2>Nur ein Teil liegt dort</h2>${wo}
      <p>Nur ${p.gefunden} von ${p.geprueft} geprüften Dateien liegen dort. Die übrigen gelten nach dem Einlesen als „Datei fehlt“
        (Tags und Drucke bleiben erhalten).</p>${knoepfe("Trotzdem ändern", false)}`);
  }
  if (frage !== "ja") return;
  try {
    const r = await api(`/api/wurzeln/${encodeURIComponent(id)}/ort`, { method: "POST", body: { pfad: neu } });
    toast("Ort geändert — wird eingelesen.");
    ladeSeite();
    einlesenGestartet(r.lauf);
  } catch (e) { toast(e.message); }
}

async function kontextAktion(k, knopf) {
  $("#kontext").hidden = true;
  if (kontextMenu.ziel.tag) return tagKontext(k);
  if (kontextMenu.ziel.gemerkt) return gemerktKontext(k);
  if (kontextMenu.ziel.ordner) {
    const o = kontextMenu.ziel.ordner;
    if (k === "wurzel-weg") return wurzelEntfernen(kontextMenu.ziel.wurzel);
    if (k === "wurzel-ort") return wurzelOrtAendern(kontextMenu.ziel.wurzel);
    if (k === "ordner-zeigen") return ordnerZeigen(o.id);
    if (k === "ordner-umbenennen") return ordnerUmbenennenStart(o.id);
    if (k === "ordner-neu") return ordnerNeu(o.id);
    if (k === "ordner-verschieben") return ordnerVerschiebenNach(o.id);
    if (k === "ordner-weg") return ordnerLoeschen(o.id, o.name);
    return;
  }
  const f = kontextMenu.ziel.galerie;
  if (f) {
    if (k === "gal-titel") return vorschauSetzen(f.art === "eigen" ? `eigen:${f.k}` : f.art);
    if (k === "gal-weg") return bildEntfernen(f.k);
    if (k === "gal-plus") return $("#bild-wahl").click();
    if (k === "gal-berechnen") return vorschauBerechnen(galerie.m.id);
    return;
  }
  const { id, modelle, m } = kontextMenu.ziel;
  switch (k) {
    case "oeffnen": return modellOeffnen({ pfad: knopf.dataset.pfad }, id);
    case "system": return modellOeffnen({ system: true }, id);
    case "einrichten": return einstellungen();
    case "ordner":
      try { await api(`/api/modelle/${id}/im_ordner`, { method: "POST" }); } catch (err) { toast(err.message); }
      return;
    case "ws":
      if (m.warteschlange != null) await api(`/api/warteschlange/${id}`, { method: "DELETE" });
      else await api("/api/warteschlange", { method: "POST", body: { modelle: [id] } });
      return;
    case "druck1": return druckAnlegen([id]);
    case "gedruckt1": return aendern(id, { gedruckt: !m.gedruckt });
    case "favorit1": return aendern(id, { favorit: !m.favorit });
    case "entwurf1": return aendern(id, { entwurf: !m.entwurf });
    case "vorschau-berechnen": return vorschauBerechnen(id);
    case "umbenennen": return umbenennen(id);
    case "loeschen": return modelle.length > 1 ? loeschenViele(modelle) : loeschen(id);
    case "wiederherstellen": return stapel("wiederherstellen", null, modelle);
    case "endgueltig": return endgueltigEntfernen(id);
    case "druck": return druckAnlegen(modelle);
    case "varianten":
      try { await api("/api/varianten", { method: "POST", body: { modelle } }); toast(`${modelle.length} Modelle als Varianten verknüpft.`); }
      catch (err) { toast(err.message); }
      zustand.angezeigt = null;
      return waehle(id);
    default: return stapelAktion(k, modelle);
  }
}

document.addEventListener("click", (e) => {
  const b = e.target.closest?.("#inspektor [data-oeffne-pfad]");
  if (b) { $("#mehr-menu").hidden = true; modellOeffnen({ pfad: b.dataset.oeffnePfad }); }
});
document.addEventListener("contextmenu", (e) => {
  const k = e.target.closest?.(".karte, .zeile-l, .zeile-k");
  if (k) kontextMenu(e, k.dataset.id);
});
document.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-km]");
  if (b) return kontextAktion(b.dataset.km, b);
  if (!e.target.closest?.("#kontext")) $("#kontext").hidden = true;
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") $("#kontext").hidden = true; });
window.addEventListener("blur", () => { $("#kontext").hidden = true; });
document.addEventListener("scroll", () => { $("#kontext").hidden = true; }, true);

// ---------------------------------------------------------------- Breite der Seitenleisten
//
// Inspektor (rechte Seitenleiste) aus- und einblenden, wie in pDMS: ein Klick, die Wahl überlebt den Neustart. Der Griff am
// rechten Rand bleibt, solange er weg ist — ohne ihn fände ihn niemand wieder.
function inspektorSichtbar(an) {
  $(".app").classList.toggle("insp-versteckt", !an);
  $("#insp-auf").hidden = an;
  const knopf = $("#insp-umschalten");
  knopf.textContent = an ? "⇥" : "⇤";
  knopf.title = an ? "Details ausblenden — die Liste bekommt die ganze Breite" : "Details wieder einblenden";
  knopf.setAttribute("aria-pressed", String(an));
  localStorageSchreiben("inspektor", an ? "auf" : "zu");
  requestAnimationFrame(() => raster.neu());          // die Liste gewinnt oder verliert Breite: Spalten und Kacheln neu legen
}
inspektorSichtbar(localStorageLesen("inspektor") !== "zu");
$("#insp-umschalten").addEventListener("click", () => inspektorSichtbar($(".app").classList.contains("insp-versteckt")));
$("#insp-auf").addEventListener("click", () => inspektorSichtbar(true));

// Die Griffe sitzen auf den Rändern; Ziehen ändert die Spaltenbreite, die
// Zahl bleibt gemerkt, ein Doppelklick stellt die Vorgabe wieder her.

const BREITE = { seite: { vorgabe: 233, min: 160, max: 480, var: "--seite-b", von: "links" },
                 inspektor: { vorgabe: 377, min: 260, max: 700, var: "--insp-b", von: "rechts" } };
function breiteSetzen(name, px, merken = true) {
  const b = BREITE[name];
  px = Math.round(Math.max(b.min, Math.min(b.max, px)));
  document.documentElement.style.setProperty(b.var, px + "px");
  if (merken) localStorageSchreiben("breite." + name, px);
  return px;
}
for (const name of Object.keys(BREITE)) {
  const gemerkt = Number(localStorageLesen("breite." + name));
  if (gemerkt) breiteSetzen(name, gemerkt, false);
}
document.querySelectorAll("[data-griff]").forEach((g) => {
  const name = g.dataset.griff, b = BREITE[name];
  g.addEventListener("dblclick", () => { breiteSetzen(name, b.vorgabe); raster.neu(); });
  g.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    g.setPointerCapture(e.pointerId);
    g.classList.add("zieht");
    const rand = $(".app").getBoundingClientRect();
    const bewegen = (ev) => {
      breiteSetzen(name, b.von === "links" ? ev.clientX - rand.left - 50 : rand.right - ev.clientX, false);
      requestAnimationFrame(() => raster.neu());
    };
    const ende = () => {
      g.classList.remove("zieht");
      g.removeEventListener("pointermove", bewegen);
      g.removeEventListener("pointerup", ende);
      g.removeEventListener("pointercancel", ende);
      localStorageSchreiben("breite." + name, parseInt(document.documentElement.style.getPropertyValue(b.var)));
    };
    g.addEventListener("pointermove", bewegen);
    g.addEventListener("pointerup", ende);
    g.addEventListener("pointercancel", ende);
  });
});


// ---------------------------------------------------------------- Felder der Seitenleiste (Split View)
//
// Wie in VS Code: jedes Feld hat dieselbe Mindesthöhe, ein eingeklapptes nur die Kopfzeile. Das erste
// offene Feld (der Explorer, solange er offen ist) nimmt auf, was frei wird, und gibt her, was fehlt —
// zuerst es selbst, dann von unten nach oben. Ein Griff an der Oberkante eines Feldes verschiebt die
// Grenze zu dem darüber: das eine wächst, die auf der anderen Seite schrumpfen der Reihe nach bis zu
// ihrer Mindesthöhe. Alle Höhen rechnet seitenLayout(); das CSS setzt sie nur.
const KOPF = 25, FELD_MIN = 125, FELD_START = 150;
const feldRaum = $(".panes");
const felder = [...feldRaum.children].filter((x) => x.classList.contains("sektion"));
let gemerkteHoehen = {};
try { gemerkteHoehen = JSON.parse(localStorageLesen("felder") || "{}") || {}; } catch { gemerkteHoehen = {}; }
const feldSichtbar = () => felder.filter((f) => !f.hidden && getComputedStyle(f).display !== "none");
const feldOffen = (f) => !f.dataset.zu;
// Gleiche Mindesthöhe für alle offenen Felder; wird das Fenster so niedrig, dass sie nicht reicht, schrumpft sie gemeinsam.
function feldMin() {
  const liste = feldSichtbar(), offene = liste.filter(feldOffen).length;
  if (!offene) return FELD_MIN;
  return Math.max(KOPF + 36, Math.min(FELD_MIN, Math.floor((feldRaum.clientHeight - (liste.length - offene) * KOPF) / offene)));
}
const setzeHoehen = (karte) => karte.forEach((h, f) => { f.style.height = h + "px"; });

function seitenLayout() {
  const T = feldRaum.clientHeight;
  const liste = feldSichtbar();
  if (T <= 0 || !liste.length) return;
  const min = feldMin();
  const g = new Map(liste.map((f) => [f, feldOffen(f) ? Math.max(min, gemerkteHoehen[f.dataset.sektion] || FELD_START) : KOPF]));
  const offene = liste.filter(feldOffen);
  let delta = T - [...g.values()].reduce((a, b) => a + b, 0);
  if (offene.length) {
    const biegsam = offene[0];
    if (delta > 0) g.set(biegsam, g.get(biegsam) + delta);
    else for (const f of [biegsam, ...offene.slice(1).reverse()]) {
      const nimm = Math.min(g.get(f) - min, -delta);
      g.set(f, g.get(f) - nimm);
      delta += nimm;
      if (delta >= 0) break;
    }
  }
  setzeHoehen(g);
  // Ein Griff nur dort, wo oberhalb und unterhalb je ein offenes Feld liegt.
  liste.forEach((f, i) => {
    const griff = f.querySelector(":scope > .sash");
    const weg = !(liste.slice(0, i).some(feldOffen) && liste.slice(i).some(feldOffen));
    if (griff && griff.hidden !== weg) griff.hidden = weg;     // nur bei Änderung: sonst weckt es den Beobachter wieder auf
  });
}

felder.slice(1).forEach((f) => {
  const griff = document.createElement("div");
  griff.className = "sash";
  griff.title = "Höhe ziehen";
  f.prepend(griff);
  griff.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const liste = feldSichtbar();
    const i = liste.indexOf(f);
    const min = feldMin();
    const start = new Map(liste.map((x) => [x, x.offsetHeight]));
    const ueber = liste.slice(0, i).filter(feldOffen).reverse();   // das nächste zuerst
    const unter = liste.slice(i).filter(feldOffen);
    if (!ueber.length || !unter.length) return;
    griff.setPointerCapture(e.pointerId);
    griff.classList.add("zieht");
    const y0 = e.clientY;
    // `waechst` wächst um d, die `gibt` schrumpfen der Reihe nach um zusammen d (jedes höchstens bis FELD_MIN).
    const verschiebe = (waechst, gibt, d) => {
      const g = new Map(start);
      d = Math.max(0, Math.min(d, gibt.reduce((s, x) => s + start.get(x) - min, 0)));
      g.set(waechst, start.get(waechst) + d);
      let rest = d;
      for (const x of gibt) { const nimm = Math.min(start.get(x) - min, rest); g.set(x, start.get(x) - nimm); rest -= nimm; }
      setzeHoehen(g);
    };
    const bewegt = (m) => {
      const d = m.clientY - y0;
      if (d >= 0) verschiebe(ueber[0], unter, d); else verschiebe(unter[0], ueber, -d);
    };
    const fertig = () => {
      griff.classList.remove("zieht");
      griff.removeEventListener("pointermove", bewegt);
      griff.removeEventListener("pointerup", fertig);
      griff.removeEventListener("pointercancel", fertig);
      for (const x of feldSichtbar().filter(feldOffen)) gemerkteHoehen[x.dataset.sektion] = x.offsetHeight;
      localStorageSchreiben("felder", JSON.stringify(gemerkteHoehen));
    };
    griff.addEventListener("pointermove", bewegt);
    griff.addEventListener("pointerup", fertig);
    griff.addEventListener("pointercancel", fertig);
  });
});
new ResizeObserver(seitenLayout).observe(feldRaum);
new MutationObserver(seitenLayout).observe(feldRaum, { attributes: true, subtree: true, attributeFilter: ["data-zu", "hidden"] });
new MutationObserver(seitenLayout).observe($(".seite"), { attributes: true, attributeFilter: ["data-modus"] });   // Katalog ↔ Bereinigen
requestAnimationFrame(seitenLayout);


// ---------------------------------------------------------------- Höhe der Vorschau im Inspektor
//
// Das Bild braucht man nach dem ersten Hinsehen nicht mehr gross: der Griff unter der Vorschau zieht
// die Höhe, die Leiste mit den kleinen Bildern entfällt, wenn nur noch wenig bleibt. Gemerkt.
const BILD_MIN = 48, BILD_KLEIN = 120;
function setzeBildHoehe(px) {
  const root = document.documentElement;
  if (px == null) root.style.removeProperty("--bild-h");
  else root.style.setProperty("--bild-h", px + "px");
  root.classList.toggle("bild-klein", px != null && px < BILD_KLEIN);
}
{
  const gemerkt = Number(localStorageLesen("bildhoehe"));
  if (gemerkt) setzeBildHoehe(gemerkt);
}
document.addEventListener("pointerdown", (e) => {
  const griff = e.target.closest?.(".i-griff");
  if (!griff) return;
  e.preventDefault();
  griff.setPointerCapture(e.pointerId);
  griff.classList.add("zieht");
  const y0 = e.clientY, h0 = $("#i-bild")?.offsetHeight || 220;
  const hoechst = Math.round(innerHeight * 0.6);
  const bewegt = (m) => setzeBildHoehe(Math.round(Math.min(hoechst, Math.max(BILD_MIN, h0 + m.clientY - y0))));
  const fertig = () => {
    griff.classList.remove("zieht");
    griff.removeEventListener("pointermove", bewegt);
    griff.removeEventListener("pointerup", fertig);
    griff.removeEventListener("pointercancel", fertig);
    localStorageSchreiben("bildhoehe", String($("#i-bild")?.offsetHeight || ""));
  };
  griff.addEventListener("pointermove", bewegt);
  griff.addEventListener("pointerup", fertig);
  griff.addEventListener("pointercancel", fertig);
});
document.addEventListener("dblclick", (e) => {
  if (!e.target.closest?.(".i-griff")) return;
  setzeBildHoehe(null);
  localStorageSchreiben("bildhoehe", "");
});
