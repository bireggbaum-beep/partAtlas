// Baugruppen: eine Stückliste mit Mengen, Fortschritt und Einkaufsliste.
// Nutzt die Hilfen aus app.js ($, esc, api, dialog, zustand …).
//
// Leitlinie: man soll sofort sehen, was fehlt, und mit einem Klick
// weiterkommen — Zähler statt Formularfelder, Vorschläge statt leerer
// Seiten, Ziehen statt Tippen.
"use strict";

zustand.baugruppe = "";
let bgDaten = null;

const dauer = (s) => {
  if (!s) return "–";
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
};
const symbolFuer = (k) => ({ Schrauben: "🔩", Muttern: "⬡", Scheiben: "◯", Gewindeeinsätze: "🔧", Magnete: "🧲",
                            Lager: "⚙", Elektronik: "🔌", "Profil & Linear": "📏" }[k] || "📦");
// Übliche Filamentfarben — ein Klick statt Farbwähler.
const FARBEN = [["Schwarz", "#1a1a1a"], ["Weiss", "#f2f2f2"], ["Grau", "#8a8a8a"], ["Silber", "#c0c0c0"],
                ["Rot", "#c0392b"], ["Orange", "#e67e22"], ["Gelb", "#f1c40f"], ["Grün", "#27ae60"],
                ["Blau", "#2e86c1"], ["Violett", "#8e44ad"], ["Braun", "#7b4a2a"], ["Natur", "#e8dcc0"]];
const farbName = (hex) => (FARBEN.find(([, h]) => h.toLowerCase() === (hex || "").toLowerCase()) || [hex || "ohne Farbe"])[0];
const tupfer = (farbe, titel = "") => farbe
  ? `<span class="farbpunkt" style="background:${esc(farbe)}" title="${esc(titel || farbName(farbe))}"></span>`
  : `<span class="farbpunkt offen" title="Farbe offen"></span>`;

// „Brauche ich eine halbe Rolle?“ — in Worten, Rollen zu 1 kg.
function rollenText(r) {
  if (r <= 0) return "";
  if (r < 0.15) return "ein Rest";
  if (r < 0.35) return "≈ ¼ Rolle";
  if (r < 0.65) return "≈ ½ Rolle";
  if (r < 0.85) return "≈ ¾ Rolle";
  if (r < 1.2) return "≈ 1 Rolle";
  return `≈ ${zahl(Math.round(r * 2) / 2, 1)} Rollen`;
}
const prozent = (f) => (f.bedarf ? Math.round((100 * f.erledigt) / f.bedarf) : 0);
const balken = (f) => `<div class="balken ${f.bedarf && f.erledigt >= f.bedarf ? "fertig" : ""}"><i style="width:${prozent(f)}%"></i></div>`;

// ---------------------------------------------------------------- Seitenleiste

async function ladeBaugruppenLeiste() {
  const [liste, vorschlaege] = await Promise.all([api("/api/baugruppen"), api("/api/baugruppen/vorschlaege")]);
  zustand.baugruppen = liste;
  // Ein Hinweis, kein Kasten: wegklickbar, kommt erst wieder, wenn es mehr Vorschläge gibt.
  const tipp = vorschlaege.length > Number(localStorageLesen("bgtipp") || 0)
    ? `<div class="tipp" id="bg-tipp"><span>${vorschlaege.length} Ordner sehen aus wie Baugruppen</span><button class="tipp-x" id="bg-tipp-x" title="Ausblenden">×</button></div>` : "";
  abgleichen($("#baugruppen"), liste.map((b) => `
    <button class="eintrag ${zustand.baugruppe === b.id ? "aktiv" : ""}" data-baugruppe="${esc(b.id)}"><span>${esc(b.name)}</span><em title="Druckteile">${b.druck_bedarf}</em></button>`).join("")
    + (liste.length ? "" : `<button class="eintrag leer-eintrag" id="baugruppe-neu-2">＋ Neue Baugruppe</button>`) + tipp);
  zustand.bgVorschlaege = vorschlaege;
  markiereAnsicht();
}

// ---------------------------------------------------------------- Ansicht

function zeigeBaugruppeFlaeche(an) {
  document.body.classList.toggle("bg-offen", an);
  for (const s of ["#tagleiste", "#raster"]) $(s).hidden = an;
  if (an) for (const s of ["#pfad", "#filterzeile", "#stapel", "#listenkopf", "#leer"]) $(s).hidden = true;
  $("#bg-ansicht").hidden = !an;
}

async function oeffneBaugruppe(bid) {
  zustand.baugruppe = bid;
  // Eine vorher im Katalog gewählte Datei gehört nicht zur Baugruppe: rechts beginnt die Übersicht.
  zustand.gewaehlt = null;
  zeigeBaugruppeFlaeche(true);
  document.querySelectorAll("[data-ansicht], [data-ordner], [data-sammlung]").forEach((b) => b.classList.remove("aktiv"));
  document.querySelectorAll("[data-baugruppe]").forEach((b) => b.classList.toggle("aktiv", b.dataset.baugruppe === bid));
  await ladeBaugruppe();
}

function schliesseBaugruppe() {
  if (!zustand.baugruppe) return;
  zustand.baugruppe = "";
  zeigeBaugruppeFlaeche(false);
  document.querySelectorAll("[data-baugruppe]").forEach((b) => b.classList.remove("aktiv"));
  zustand.gewaehlt = null;
  $("#inspektor").innerHTML = `<p class="hinweis">Wähle ein Modell aus, um Details, Vorschau und Tags zu sehen.</p>`;
  ladeModelle();
}

async function ladeBaugruppe() {
  const bid = zustand.baugruppe;
  if (!bid) return;
  let d;
  try { d = await api(`/api/baugruppen/${bid}`); }
  catch { schliesseBaugruppe(); return; }
  if (zustand.baugruppe !== bid) return;
  bgDaten = d;
  // Eine Eingabe an Ort und Stelle (Name, Beschreibung) nicht unter den Fingern wegzeichnen.
  if (document.activeElement?.classList.contains("inline-edit") || document.activeElement?.matches?.("[data-notiz]")) return;
  abgleichen($("#bg-ansicht"), zeichneBaugruppe(d));
  // Rechts steht die Übersicht, solange kein einzelnes Teil gewählt ist.
  if (!zustand.gewaehlt) zeigeBgUebersicht();
}

// ---------------------------------------------------------------- Übersicht rechts
//
// Mitte: die Stückliste, sonst nichts. Rechts: was die ganze Baugruppe
// braucht — Filament, Druckzeit, Kaufteile, Ausgabe. Ein Klick auf ein Teil
// zeigt dort das Modell; „← Baugruppe“ bringt die Übersicht zurück.

function zeigeBgUebersicht() {
  const d = bgDaten;
  if (!d || !zustand.baugruppe) return;
  zustand.angezeigt = null;
  if (typeof dreiDModul !== "undefined" && dreiDModul) dreiD().then((v) => v.schliessen());
  const s = d.summen, f = d.fortschritt;
  const leer = !d.positionen.length;
  $("#inspektor").dataset.id = "";
  $("#inspektor").innerHTML = leer ? `<p class="hinweis">Hier erscheint die Übersicht, sobald die Baugruppe Teile hat.</p>` : `
    <div class="ue-kopf"><small>BAUGRUPPE</small><b>${esc(d.name)}</b>
      <span>${f.druck_bedarf} Druckteile · ${f.kauf_bedarf} Kaufteile</span></div>
    ${uebersichtFilament(s)}
    ${uebersichtZeit(s)}
    ${uebersichtKauf(s)}
    <div class="i-titel">AUSGABE</div>
    <div class="i-knoepfe"><button class="knopf akzent" data-bg-aktion="pdf">📄 Stückliste als PDF</button>
      <button class="knopf" data-bg-aktion="csv">CSV</button><button class="knopf" data-bg-aktion="md">Markdown</button></div>`;
}

function uebersichtFilament(s) {
  if (!s.materialien.length) return "";
  const gesamt = s.materialien.reduce((a, m) => a + m.gesamt_g, 0) || 1;
  const segmente = s.materialien.flatMap((m) => m.farben.map((x) =>
    `<i style="width:${(100 * x.gesamt_g) / gesamt}%;${x.farbe ? `background:${esc(x.farbe)}` : ""}" class="${x.farbe ? "" : "offen"}"
        title="${esc(m.material)} ${esc(farbName(x.farbe))}: ${zahl(x.gesamt_g, 0)} g"></i>`)).join("");
  return `<div class="i-titel">FILAMENT · ${zahl(s.gewicht_g, 0)} g${s.gewicht_geschaetzt ? ' <span title="Ohne Slicer-Daten: 1,2 mm Hülle und 15 % Füllung">· teils geschätzt ⓘ</span>' : ""}</div>
    <div class="mischung">${segmente}</div>
    ${s.materialien.map((m) => `<div class="ue-zeile">
      <span class="ue-name"><b>${esc(m.material)}</b>${m.angenommen_g ? '<small title="ohne Angabe — Standard aus den Einstellungen">Std.</small>' : ""}</span>
      <span class="ue-farben">${m.farben.map((x) => tupfer(x.farbe, `${farbName(x.farbe)} ${zahl(x.gesamt_g, 0)} g`)).join("")}</span>
      <span class="ue-wert">${zahl(m.gesamt_g, 0)} g<small>${rollenText(m.rollen)}</small></span></div>`).join("")}`;
}

function uebersichtZeit(s) {
  const mit = s.zeiten.filter((z) => z.je_s), ohne = s.zeiten.filter((z) => !z.je_s);
  if (!mit.length && !ohne.length) return "";
  const gesamt = mit.reduce((a, z) => a + z.gesamt_s, 0) || 1;
  const segmente = mit.map((z) => `<i style="width:${(100 * z.gesamt_s) / gesamt}%;${z.farbe ? `background:${esc(z.farbe)}` : ""}"
      class="${z.farbe ? "" : "offen"} ${z.offen ? "" : "fertig"}" title="${esc(z.name)}: ${dauer(z.gesamt_s)}"></i>`).join("");
  return `<div class="i-titel">DRUCKZEIT · ${dauer(s.zeit_s)}${s.offen_zeit_s < s.zeit_s ? ` · noch ${dauer(s.offen_zeit_s)}` : ""}</div>
    ${mit.length ? `<div class="mischung">${segmente}</div>` : ""}
    ${mit.map((z) => `<div class="ue-zeile ${z.offen ? "" : "fertig"}">
      <span class="ue-name">${tupfer(z.farbe)}<span title="${esc(z.name)}">${esc(z.name)}</span>${z.stueck > 1 ? `<small>${z.stueck}×</small>` : ""}</span>
      <span class="ue-wert">${dauer(z.gesamt_s)}<small>${Math.round((100 * z.gesamt_s) / gesamt)} %</small></span></div>`).join("")}
    ${ohne.length ? `<div class="ue-zeile ohne" title="${ohne.map((z) => esc(z.name)).join(", ")}"><span class="ue-name">Ohne Slicer-Zeit</span>
      <span class="ue-wert">${ohne.length} Teile<small>kommt mit dem G-Code</small></span></div>` : ""}`;
}

function uebersichtKauf(s) {
  if (!s.einkauf.length) return "";
  return `<div class="i-titel">KAUFTEILE — EINKAUFSLISTE</div>
    ${s.einkauf.map((x) => `<div class="ue-zeile ${x.offen ? "" : "fertig"}">
      <span class="ue-name"><span title="${esc(x.name)}">${esc(x.name)}</span></span>
      <span class="ue-wert">${x.bedarf}${x.einheit === "Stück" ? "×" : " " + esc(x.einheit)}${x.offen ? "" : "<small>✓ da</small>"}</span></div>`).join("")}`;
}

// Die Ansicht einer Baugruppe: oben das Schriftfeld (wie bei einer technischen Zeichnung), darunter Reiter.
// Stückliste ist eine nummerierte Tabelle in der Reihenfolge des PDFs; Notizen und Anhänge sind als
// Aufteilung vorgesehen, aber noch nicht verdrahtet.
let bgReiter = ["stueckliste", "notizen", "anhaenge"].includes(localStorageLesen("bg-reiter")) ? localStorageLesen("bg-reiter") : "stueckliste";

function schriftfeld(d) {
  const f = d.fortschritt, s = d.summen;
  const mats = s.materialien.map((m) => m.material).join(" · ");
  const feld = (name, wert, unter) => `<div class="sf-feld"><small>${name}</small><b>${wert}</b><span>${unter || "&nbsp;"}</span></div>`;
  return `<div class="sf-felder">
    ${feld("DRUCKTEILE", f.druck_bedarf, "Stück gesamt")}
    ${feld("KAUFTEILE", f.kauf_bedarf, `${s.einkauf.length} ${s.einkauf.length === 1 ? "Sorte" : "Sorten"}`)}
    ${feld("FILAMENT", `${zahl(s.gewicht_g, 0)} g`, esc(mats) + (s.gewicht_geschaetzt ? " *" : ""))}
    ${feld("DRUCKZEIT", s.zeit_s ? dauer(s.zeit_s) : "–", s.ohne_zeit ? `${s.ohne_zeit} ohne Zeit` : "aus dem Slicer")}
    ${feld("STECKT IN", d.verwendet_in.length ? d.verwendet_in.map((b) => `<a href="#" data-baugruppe="${esc(b.id)}">${esc(b.name)}</a>`).join(", ") : "–",
           d.verwendet_in.length ? d.verwendet_in.map((b) => `${b.menge}×`).join(", ") + (d.exemplare > 1 ? ` · ${d.exemplare} Sätze` : "") : "")}
  </div>`;
}

function zeichneBaugruppe(d) {
  const titelbild = d.positionen.filter((p) => p.art === "modell").map((p) => bildUrl(p)).find(Boolean);
  const offenDruck = d.fortschritt.druck_bedarf - d.fortschritt.druck_erledigt;
  const leer = !d.positionen.length;
  const reiter = [["stueckliste", "Stückliste", d.positionen.length || ""], ["notizen", "Notizen", d.notizen ? "✓" : ""],
                  ["anhaenge", "Anhänge", (d.anhaenge || []).length || ""]];
  return `
  <div class="sf">
    <div class="sf-bild">${titelbild ? `<img src="${titelbild}" alt="">` : "🧩"}</div>
    <div class="sf-kopf">
      <small>BAUGRUPPE</small>
      <h2 class="bg-titel" id="bg-name" title="Klicken zum Umbenennen">${esc(d.name)}</h2>
      <div class="bg-beschreibung" id="bg-beschreibung" title="Klicken zum Bearbeiten">${d.beschreibung ? esc(d.beschreibung) : '<span class="dim">Beschreibung hinzufügen …</span>'}</div>
    </div>
    ${leer ? "" : schriftfeld(d)}
  </div>
  <div class="bg-reiter" role="tablist">${reiter.map(([k, t, n]) =>
    `<button role="tab" data-bg-reiter="${k}" class="${k === bgReiter ? "an" : ""}">${t}${n ? ` <span class="d-zahl">${n}</span>` : ""}</button>`).join("")}</div>
  ${bgReiter === "notizen" ? notizenTafel(d) : bgReiter === "anhaenge" ? anhaengeTafel(d) : stuecklisteTafel(d, leer, offenDruck)}`;
}

function stuecklisteTafel(d, leer, offenDruck) {
  if (leer) return `
  <div class="bg-leer">
    <h3>Eine Baugruppe ist eine Stückliste</h3>
    <ol>
      <li><b>Druckteile hinzufügen</b> — hier wählen, oder in der Bibliothek Kacheln auf „${esc(d.name)}“ links ziehen.</li>
      <li><b>Mengen einstellen</b> — 4 Arme, 8 Halter. Heisst eine Datei <code>Arm_x4</code>, steht die 4 schon da.</li>
      <li><b>Kaufteile dazu</b> — Schrauben, Muttern, Magnete, Lager aus der Normteil-Liste.</li>
    </ol>
    <p class="dim">Dann zeigt PartAtlas, wie viel Filament welcher Farbe du brauchst und was du kaufen musst.</p>
    <div class="i-knoepfe"><button class="knopf akzent" data-bg-aktion="teile">＋ Druckteile wählen</button>
      <button class="knopf" data-bg-aktion="kaufteile">＋ Kaufteile</button><button class="knopf" data-bg-aktion="eigene">＋ Eigene Komponente</button><button class="knopf" data-bg-aktion="unter">＋ Unterbaugruppe</button></div>
  </div>`;
  return `
  <div class="bg-werkzeug">
    <button class="knopf" data-bg-aktion="teile">＋ Druckteile</button>
    <button class="knopf" data-bg-aktion="kaufteile">＋ Kaufteile</button>
    <button class="knopf" data-bg-aktion="eigene">＋ Eigene Komponente</button>
    <button class="knopf" data-bg-aktion="unter">＋ Unterbaugruppe</button>
    <span class="bg-luecke"></span>
    <button class="knopf" data-ab-phase="2" data-bg-aktion="warteschlange" ${offenDruck ? "" : "disabled"}>☰ Fehlende in die Warteschlange</button>
    <button class="knopf gefahr" data-bg-aktion="loeschen">Baugruppe löschen</button>
  </div>
  <div class="bom">
    <div class="bom-kopf"><span>POS.</span><span></span><span>BENENNUNG</span><span>MENGE</span><span>MATERIAL</span><span class="re">GEWICHT</span><span></span></div>
    ${d.positionen.map((p, i) => position(p, i + 1)).join("")}
  </div>`;
}

// Konstruktionsnotizen in Markdown: Schreiben und Vorschau, gespeichert beim Tippen (anhaenge.js).
let bgNotizVorschau = false;
function notizenTafel(d) {
  return `<div class="bg-tafel">
    <div class="bg-tafel-kopf"><div class="segment"><button type="button" class="${bgNotizVorschau ? "" : "an"}" data-bg-notiz="schreiben">Schreiben</button>
      <button type="button" class="${bgNotizVorschau ? "an" : ""}" data-bg-notiz="vorschau">Vorschau</button></div>
      <span class="dim">Markdown — # Überschrift, - Liste, **fett**, \`Code\`</span><span class="notiz-stand dim"></span></div>
    ${bgNotizVorschau ? `<div class="md-vorschau">${markdownHtml(d.notizen)}</div>`
      : `<textarea class="bg-notiz" data-notiz="baugruppe:${esc(d.id)}" data-gespeichert="${esc(d.notizen || "")}"
          placeholder="Maße, Toleranzen, Montagehinweise, offene Punkte …">${esc(d.notizen || "")}</textarea>`}
  </div>`;
}

function anhaengeTafel(d) {
  return `<div class="bg-tafel">
    <p class="dim">Montageanleitungen, Konstruktionszeichnungen (PDF, CorelDRAW, SVG, DXF …), Datenblätter. PartAtlas legt eine Kopie in
      den Bestand: sie gehört zur Baugruppe und kommt ins Backup.</p>
    ${anhaengeHtml("baugruppe", d.id, d.anhaenge || [])}
  </div>`;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-bg-notiz]");
  if (!b) return;
  const feld = document.querySelector(".bg-notiz");
  if (feld) notizJetztSpeichern(feld).then(() => { bgNotizVorschau = b.dataset.bgNotiz === "vorschau"; ladeBaugruppe(); });
  else { bgNotizVorschau = b.dataset.bgNotiz === "vorschau"; ladeBaugruppe(); }
});

function position(p, nr) {
  const r = esc(p.ref);
  let vorschau, name, unter;
  if (p.art === "modell") {
    const url = bildUrl(p);
    vorschau = url ? `<img loading="lazy" src="${url}" alt="">` : "🧊";
    name = `${esc(p.name)}<span class="endung">${esc(endung[p.format] || "")}</span>`;
    // Ein Entwurf in der Stückliste ist meist ein Versehen: sagen, nicht still tauschen.
    unter = [p.fehlt ? "⚠ Datei fehlt" : "", p.entwurf ? "✎ Entwurf — ist das der richtige Stand?" : "", masse(p.masse), p.je_gewicht_g ? `je ${zahl(p.je_gewicht_g, 1)} g${p.je_geschaetzt ? " *" : ""}` : ""].filter(Boolean).join(" · ");
  } else if (p.art === "kaufteil") {
    vorschau = symbolFuer(p.kategorie);
    name = esc(p.name);
    unter = `${esc(p.kategorie || "")}${p.einheit && p.einheit !== "Stück" ? " · in " + esc(p.einheit) : ""}`;
  } else if (p.art === "eigen") {
    vorschau = p.eigen_bild ? `<img loading="lazy" src="/api/eigene/${esc(p.id)}/bild?t=1" alt="">` : "🔩";
    name = esc(p.name);
    unter = ["Eigene Komponente", p.eigen_art, p.eigen_masse, p.eigen_datei].filter(Boolean).map(esc).join(" · ");
  } else {
    vorschau = "🧩";
    name = `${esc(p.name)} ›`;
    unter = `Baugruppe · ${p.unter_positionen} Positionen`;
  }
  const material = p.art === "modell"
    ? `<button class="mat-knopf ${p.material_angenommen ? "standard" : ""}" data-bg-material="${r}"
        title="${p.material_angenommen ? "Keine Angabe — Standard aus den Einstellungen. Klicken zum Festlegen." : "Material und Farbe festlegen"}">${tupfer(p.farbe)}${esc(p.material)}</button>` : "";
  const gewicht = p.art === "modell" && p.je_gewicht_g ? `${zahl(p.je_gewicht_g * p.menge, 0)} g${p.je_geschaetzt ? " *" : ""}` : "";
  const zeile = p.art === "eigen" ? `data-bg-eigen="${esc(p.id)}" title="Bearbeiten"` : p.art === "modell" ? `data-bg-modell="${esc(p.id)}" title="Im Inspektor zeigen"`
    : p.art === "baugruppe" ? `data-bg-unter="${esc(p.id)}" title="Öffnen"` : "";
  return `<div class="bz ${p.art === "modell" && zustand.gewaehlt === p.id ? "gewaehlt" : ""}" ${zeile}>
    <span class="bz-nr">${nr}</span>
    <div class="vorschau">${vorschau}</div>
    <div class="bz-name"><b>${name}</b><small>${unter}</small>${p.notiz ? `<small class="notiz-text" title="Notiz">${esc(p.notiz)}</small>` : ""}</div>
    <span class="stepper"><button data-bg-menge="-1" data-ref="${r}">−</button><span>${p.menge}×</span><button data-bg-menge="1" data-ref="${r}">＋</button></span>
    <div class="bz-mat">${material}</div>
    <span class="bz-gew mono">${gewicht}</span>
    <div class="bz-akt">${p.art === "modell" ? hoverAktionen(p) : ""}<button class="hv-btn weg" data-bg-weg="${r}" title="aus der Baugruppe nehmen">×</button></div></div>`;
}

// ---------------------------------------------------------------- Ändern

const bid = () => zustand.baugruppe;

document.addEventListener("click", (e) => {
  const r = e.target.closest?.("[data-bg-reiter]");
  if (!r || !bgDaten) return;
  bgReiter = r.dataset.bgReiter;
  localStorageSchreiben("bg-reiter", bgReiter);
  abgleichen($("#bg-ansicht"), zeichneBaugruppe(bgDaten));
});

async function positionAendern(ref, werte) {
  try { await api(`/api/baugruppen/${bid()}/positionen`, { method: "PATCH", body: { ref, ...werte } }); }
  catch (e) { toast(e.message); }
  ladeBaugruppe();
}

function positionVon(ref) { return bgDaten?.positionen.find((p) => p.ref === ref); }

async function neueBaugruppe(modelle = []) {
  const vorschlaege = zustand.bgVorschlaege || [];
  const a = await dialog(`<h2>Neue Baugruppe</h2>
    <p class="dim">Eine Stückliste: welche Teile, wie oft, welche Schrauben — und was davon schon fertig ist.</p>
    <input type="text" id="bg-neu-name" placeholder="z. B. Drohne V2, Voron Stealthburner, Werkzeugwand">
    ${modelle.length ? `<p>Mit den <b>${modelle.length} gewählten Modellen</b>. Mengen aus Dateinamen wie <code>Arm_x4</code> werden übernommen.</p>` : ""}
    ${!modelle.length && vorschlaege.length ? `<div class="i-titel">ODER AUS EINEM ORDNER</div>${vorschlaege.map((v) => `
      <div class="vorschlag"><div><b>${esc(v.name)}</b><small>${esc(v.ordner.split("/").slice(1).join("/"))} · ${v.anzahl} Modelle${v.mengen_im_namen ? ` · ${v.mengen_im_namen} mit Menge im Namen` : ""}</small></div>
        <button type="button" class="knopf" data-vorschlag="${esc(v.ordner)}">Als Baugruppe</button></div>`).join("")}` : ""}
    <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf akzent" value="ja">Anlegen</button></div>`);
  if (a !== "ja") return;
  try {
    const { id } = await api("/api/baugruppen", { method: "POST", body: { name: $("#bg-neu-name").value, modelle } });
    await ladeBaugruppenLeiste();
    oeffneBaugruppe(id);
  } catch (e) { toast(e.message); }
}

async function ausVorschlag(ordner) {
  $("#dialog").close("nein");
  try {
    const { id } = await api("/api/baugruppen", { method: "POST", body: { aus_ordner: ordner } });
    await ladeBaugruppenLeiste();
    oeffneBaugruppe(id);
    toast("Baugruppe angelegt — prüfe die Mengen.");
  } catch (e) { toast(e.message); }
}

// Auswahllisten: bleiben offen, man kann mehrere Teile nacheinander hinzufügen.
async function waehler(art) {
  const d = $("#dialog");
  d.classList.add("breit");
  const kaufteile = art === "kaufteile";
  const kategorien = ["Schrauben", "Muttern", "Scheiben", "Gewindeeinsätze", "Magnete", "Lager", "Profil & Linear", "Elektronik", "Kleinteile", "Eigene"];
  const titel = { teile: "Druckteile hinzufügen", kaufteile: "Kaufteile hinzufügen", unter: "Unterbaugruppe hinzufügen" }[art];
  const warten = dialog(`<h2>${titel}</h2>
    <input type="text" id="w-suche" data-enter="" placeholder="${kaufteile ? "Suchen, z. B. m3x10, Magnet 6x2, 608 …" : "Modell suchen …"}" autocomplete="off">
    ${kaufteile ? `<div class="kategorien">${kategorien.map((k) => `<button type="button" class="chip" data-w-kat="${esc(k)}">${esc(k)}</button>`).join("")}</div>` : ""}
    <div class="waehler" id="w-liste"></div>
    ${kaufteile ? `<p class="dim" style="margin-top:8px">Nicht dabei? <input type="text" id="w-eigen" data-enter="#w-eigen-knopf" placeholder="Eigenes Kaufteil, z. B. Propeller 5 Zoll" style="width:60%"> <button type="button" class="knopf" id="w-eigen-knopf">Anlegen</button></p>` : ""}
    <div class="knoepfe"><button class="knopf akzent" value="fertig">Fertig</button></div>`);
  let kategorie = "";
  const laden = async () => {
    const q = $("#w-suche").value.trim();
    let zeilen = [];
    if (kaufteile) {
      const liste = await api(`/api/kaufteile?q=${encodeURIComponent(q)}&kategorie=${encodeURIComponent(kategorie)}`);
      // Ohne Suche und Kategorie alles zeigen: sortiert nach Kategorie würden 120 Zeilen nur Schrauben ergeben.
      zeilen = liste.map((t) => ({ ref: `PURCHASED_PART/${t.id}`, name: t.name, klein: [t.kategorie, t.norm].filter(Boolean).join(" · "), bild: null, symbol: symbolFuer(t.kategorie),
        weg: t.standard === false ? t.id : null }));
    } else if (art === "unter") {
      zeilen = (await api("/api/baugruppen")).filter((b) => b.id !== bid() && b.name.toLowerCase().includes(q.toLowerCase()))
        .map((b) => ({ ref: `ASSEMBLY/${b.id}`, name: b.name, klein: `${b.positionen} Positionen`, bild: null }));
    } else {
      const liste = await api(`/api/modelle?q=${encodeURIComponent(q)}`);
      zeilen = liste.slice(0, 120).map((m) => ({ ref: `MODEL_ASSET/${m.id}`, name: m.name + (endung[m.format] || ""),
        klein: [m.ordner[0]?.split("/").slice(1).join("/"), masse(m.masse)].filter(Boolean).join(" · "), bild: bildUrl(m) }));
    }
    const drin = new Set((bgDaten?.positionen || []).map((p) => p.ref));
    $("#w-liste").innerHTML = zeilen.map((z) => `<div class="w-zeile">
      ${z.bild ? `<img loading="lazy" src="${z.bild}" alt="">` : `<div class="mini" style="display:grid;place-items:center">${z.symbol || ""}</div>`}
      <div><b>${esc(z.name)}</b><small>${esc(z.klein || "")}${z.weg ? ` · <button type="button" class="w-weg" data-w-kaufteil-weg="${esc(z.weg)}" data-name="${esc(z.name)}" title="Dieses selbst angelegte Kaufteil löschen">löschen</button>` : ""}</small></div>
      <input type="number" min="1" value="1" data-enter="" data-w-menge="${esc(z.ref)}">
      <button type="button" class="plus ${drin.has(z.ref) ? "ok" : ""}" data-w-plus="${esc(z.ref)}" title="${drin.has(z.ref) ? "ist drin — Klick nimmt es wieder heraus" : "hinzufügen"}"><span class="a">${drin.has(z.ref) ? "✓" : "＋"}</span><span class="b">−</span></button></div>`).join("")
      || '<div class="pos-leer">Nichts gefunden.</div>';
  };
  let zeit;
  $("#w-suche").addEventListener("input", () => { clearTimeout(zeit); zeit = setTimeout(laden, 150); });
  $("#w-liste").addEventListener("click", async (e) => {
    const weg = e.target.closest("[data-w-kaufteil-weg]");
    if (weg) {
      const r = await rueckfrage(`<h2>„${esc(weg.dataset.name)}“ löschen?</h2><p>Das selbst angelegte Kaufteil verschwindet aus der Liste. Es lässt sich in PartAtlas nicht zurückholen.</p>
        <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf gefahr akzent" value="ja">Löschen</button></div>`);
      if (r.a !== "ja") return;
      try { await api(`/api/kaufteile/${encodeURIComponent(weg.dataset.wKaufteilWeg)}`, { method: "DELETE" }); laden(); }
      catch (err) { toast(err.message); }          // „Steckt noch in …“
      return;
    }
    const plus = e.target.closest("[data-w-plus]");
    if (!plus) return;
    if (plus.disabled) return;
    const ref = plus.dataset.wPlus;
    const drin = plus.classList.contains("ok");
    const menge = Number(document.querySelector(`[data-w-menge="${CSS.escape(ref)}"]`)?.value || 1);
    plus.disabled = true;
    try {
      // Dasselbe Knöpfchen setzt und nimmt zurück: ✓ heisst „ist drin“, nochmal klicken entfernt.
      if (drin) await api(`/api/baugruppen/${bid()}/positionen?ref=${encodeURIComponent(ref)}`, { method: "DELETE" });
      else await api(`/api/baugruppen/${bid()}/positionen`, { method: "POST", body: { ref, menge } });
      plus.classList.toggle("ok", !drin);
      plus.querySelector(".a").textContent = drin ? "＋" : "✓";
      plus.title = drin ? "hinzufügen" : "ist drin — Klick nimmt es wieder heraus";
      await ladeBaugruppe();
    } catch (err) { toast(err.message); }
    plus.disabled = false;
  });
  d.querySelector(".kategorien")?.addEventListener("click", (e) => {
    const k = e.target.closest("[data-w-kat]");
    if (!k) return;
    kategorie = kategorie === k.dataset.wKat ? "" : k.dataset.wKat;
    d.querySelectorAll("[data-w-kat]").forEach((x) => x.classList.toggle("aktiv", x.dataset.wKat === kategorie));
    laden();
  });
  $("#w-eigen-knopf")?.addEventListener("click", async () => {
    const name = $("#w-eigen").value.trim();
    if (!name) return;
    try {
      const { id } = await api("/api/kaufteile", { method: "POST", body: { name } });
      await api(`/api/baugruppen/${bid()}/positionen`, { method: "POST", body: { ref: `PURCHASED_PART/${id}`, menge: 1 } });
      $("#w-eigen").value = "";
      kategorie = "Eigene";
      await ladeBaugruppe();
      laden();
    } catch (err) { toast(err.message); }
  });
  await laden();
  $("#w-suche").focus();
  await warten;
  d.classList.remove("breit");
}

async function materialWahl(titel, vorher = {}) {
  const liste = bgDaten?.materialien || ["PLA", "PETG", "ABS", "ASA", "TPU"];
  const a = await dialog(`<h2>${esc(titel)}</h2>
    <div class="i-titel">MATERIAL</div>
    <div class="kategorien">${liste.map((m) => `<button type="button" class="chip ${m === vorher.material ? "aktiv" : ""}" data-mw-mat="${esc(m)}">${esc(m)}</button>`).join("")}</div>
    <div class="i-titel">FARBE</div>
    <div class="farbfelder">${FARBEN.map(([n, h]) => `<button type="button" class="farbfeld ${h === vorher.farbe ? "aktiv" : ""}" data-mw-farbe="${h}" title="${n}" style="background:${h}"></button>`).join("")}
      <label class="dim" style="display:inline-flex;gap:6px;align-items:center">eigene <input type="color" id="mw-eigen" value="${esc(vorher.farbe || "#888888")}"></label>
      <button type="button" class="knopf" data-mw-farbe="">keine</button></div>
    <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf akzent" value="ja">Übernehmen</button></div>`);
  return a === "ja" ? { material: mwWahl.material, farbe: mwWahl.farbe } : null;
}
const mwWahl = { material: null, farbe: null };
const vfWahl = { farbe: null };          // Farbe der Vorschaubilder (Einstellungen › Ansicht)
document.addEventListener("click", (e) => {
  const f = e.target.closest?.("[data-vf-farbe]");
  if (!f) return;
  vfWahl.farbe = f.dataset.vfFarbe || null;
  document.querySelectorAll("[data-vf-farbe]").forEach((x) => x.classList.toggle("aktiv", x === f));
});
document.addEventListener("click", (e) => {
  const m = e.target.closest?.("[data-mw-mat]"), f = e.target.closest?.("[data-mw-farbe]");
  if (m) { mwWahl.material = m.dataset.mwMat; document.querySelectorAll("[data-mw-mat]").forEach((x) => x.classList.toggle("aktiv", x === m)); }
  if (f) { mwWahl.farbe = f.dataset.mwFarbe || null; document.querySelectorAll("[data-mw-farbe]").forEach((x) => x.classList.toggle("aktiv", x === f)); }
});
document.addEventListener("input", (e) => {
  if (e.target.id === "mw-eigen") { mwWahl.farbe = e.target.value; document.querySelectorAll("[data-mw-farbe]").forEach((x) => x.classList.remove("aktiv")); }
});

async function bgAktion(aktion) {
  const d = bgDaten;
  switch (aktion) {
    case "teile": case "kaufteile": case "unter": return waehler(aktion);
    case "eigene": return eigeneWaehlen();      // siehe eigene.js

    case "warteschlange": {
      const { eingereiht } = await api(`/api/baugruppen/${bid()}/warteschlange`, { method: "POST" });
      return toast(`${eingereiht} fehlende Druckteile in der Warteschlange.`);
    }
    case "csv": case "md": return (window.location.href = `/api/baugruppen/${bid()}/export?format=${aktion}`);
    case "pdf": return window.open(`/api/baugruppen/${bid()}/export?format=pdf`, "_blank", "noopener");
    case "loeschen": {
      const a = await dialog(`<h2>„${esc(d.name)}“ löschen?</h2><p>Nur die Stückliste geht. Modelle, Dateien und Kaufteile bleiben.</p>
        <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf akzent" value="ja">Löschen</button></div>`);
      if (a !== "ja") return;
      await api(`/api/baugruppen/${bid()}`, { method: "DELETE" });
      schliesseBaugruppe();
      return ladeBaugruppenLeiste();
    }
  }
}

// ---------------------------------------------------------------- Ereignisse

// Navigation weg von der Baugruppe: jeder andere Eintrag links schliesst sie.
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-ansicht], [data-ordner], [data-sammlung], [data-tag], [data-format], [data-rail], #filter-weg")) schliesseBaugruppe();
}, true);

document.addEventListener("click", async (e) => {
  const t = e.target;
  if (t.closest("#bg-tipp-x")) { localStorageSchreiben("bgtipp", String((zustand.bgVorschlaege || []).length)); return ladeBaugruppenLeiste(); }
  if (t.closest("#bg-tipp") || t.id === "baugruppe-neu" || t.id === "baugruppe-neu-2") return neueBaugruppe();
  const vor = t.closest("[data-vorschlag]");
  if (vor) return ausVorschlag(vor.dataset.vorschlag);
  const b = t.closest("[data-baugruppe]");
  if (b) { e.preventDefault(); return navigiere(() => oeffneBaugruppe(b.dataset.baugruppe)); }
  if (t.closest("#bg-zurueck")) { zustand.gewaehlt = null; return zeigeBgUebersicht(); }
  const aktRechts = t.closest("#inspektor [data-bg-aktion]");
  if (aktRechts) return bgAktion(aktRechts.dataset.bgAktion);
  if (!t.closest("#bg-ansicht")) return;
  const akt = t.closest("[data-bg-aktion]");
  if (akt) return bgAktion(akt.dataset.bgAktion);
  const m = t.closest("[data-bg-menge]");
  if (m) { const p = positionVon(m.dataset.ref); return positionAendern(p.ref, { menge: Math.max(1, p.menge + Number(m.dataset.bgMenge)) }); }
  const z = t.closest("[data-bg-zaehlen]");
  if (z) { const p = positionVon(z.dataset.ref); return positionAendern(p.ref, { erledigt: Math.max(0, Math.min(p.bedarf, p.erledigt + Number(z.dataset.bgZaehlen))) }); }
  const v = t.closest("[data-bg-voll]");
  if (v) { const p = positionVon(v.dataset.bgVoll); return positionAendern(p.ref, { erledigt: p.bedarf }); }
  const w = t.closest("[data-bg-weg]");
  if (w) {
    await api(`/api/baugruppen/${bid()}/positionen?ref=${encodeURIComponent(w.dataset.bgWeg)}`, { method: "DELETE" });
    return ladeBaugruppe();
  }
  const mat = t.closest("[data-bg-material]");
  if (mat) {
    const p = positionVon(mat.dataset.bgMaterial);
    Object.assign(mwWahl, { material: p.material || null, farbe: p.farbe || null });
    const w = await materialWahl(`Material und Farbe: ${p.name}`, p);
    if (w) return positionAendern(p.ref, { material: w.material || "", farbe: w.farbe || "" });
    return;
  }
  const mod = t.closest("[data-bg-modell]");
  if (mod) {
    document.querySelectorAll(".bz[data-bg-modell]").forEach((r) => r.classList.toggle("gewaehlt", r === mod));
    return waehle(mod.dataset.bgModell);
  }
  const unter = t.closest("[data-bg-unter]");
  if (unter) return navigiere(() => oeffneBaugruppe(unter.dataset.bgUnter));
  if (t.closest("#bg-name")) {
    return inlineBearbeiten(t.closest("#bg-name"), { wert: bgDaten.name, speichern: (name) => name.trim() && api(`/api/baugruppen/${bid()}`, { method: "PATCH", body: { name } }) });
  }
  if (t.closest("#bg-beschreibung")) {
    return inlineBearbeiten(t.closest("#bg-beschreibung"), { wert: bgDaten.beschreibung || "", mehrzeilig: true, platzhalter: "Beschreibung hinzufügen …",
      speichern: (beschreibung) => api(`/api/baugruppen/${bid()}`, { method: "PATCH", body: { beschreibung } }) });
  }
});

// Name und Beschreibung werden dort bearbeitet, wo sie stehen: ein Klick
// macht aus dem Text ein Feld, Verlassen speichert, Esc verwirft. Die
// Beschreibung ist mehrzeilig (Enter = neue Zeile, Strg+Enter = fertig).
function inlineBearbeiten(el, { wert, platzhalter = "", mehrzeilig = false, speichern }) {
  const feld = document.createElement(mehrzeilig ? "textarea" : "input");
  feld.className = `inline-edit ${el.className}`.replace("bg-beschreibung", "bg-beschreibung-feld");
  feld.value = wert;
  feld.placeholder = platzhalter;
  const anpassen = () => { if (mehrzeilig) { feld.style.height = "auto"; feld.style.height = feld.scrollHeight + "px"; } };
  el.replaceWith(feld);
  anpassen();
  feld.focus();
  feld.setSelectionRange(feld.value.length, feld.value.length);
  let fertig = false;
  const abschluss = async (sichern) => {
    if (fertig) return;
    fertig = true;
    feld.blur();
    try { if (sichern && feld.value !== wert) await speichern(feld.value); }
    catch (err) { toast(err.message); }
    $("#bg-ansicht")._html = null;      // das Feld steht nicht im gemerkten HTML
    ladeBaugruppe();
  };
  feld.addEventListener("input", anpassen);
  feld.addEventListener("blur", () => abschluss(true));
  feld.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); abschluss(false); }
    else if (e.key === "Enter" && (!mehrzeilig || e.ctrlKey || e.metaKey)) { e.preventDefault(); abschluss(true); }
  });
}

// Aus Auswahl, Sammlung, Inspektor — aufgerufen aus app.js.
async function zuBaugruppe(modelle) {
  const liste = zustand.baugruppen || [];
  const a = await dialog(`<h2>${modelle.length > 1 ? modelle.length + " Modelle" : "Modell"} zu einer Baugruppe</h2>
    <select id="bg-ziel">${liste.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join("")}<option value="__neu">Neue Baugruppe …</option></select>
    <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf akzent" value="ja">Hinzufügen</button></div>`);
  if (a !== "ja") return;
  const ziel = $("#bg-ziel").value;
  if (ziel === "__neu") return neueBaugruppe(modelle);
  await api(`/api/baugruppen/${ziel}/positionen`, { method: "POST", body: { refs: modelle.map((m) => `MODEL_ASSET/${m}`) } })
    .then(() => toast("Zur Baugruppe hinzugefügt.")).catch((e) => toast(e.message));
}

ladeBaugruppenLeiste();

// ---------------------------------------------------------------- Einstellungen
//
// Was gilt, wo nichts angegeben ist. Wer nur PLA+ druckt, stellt das
// einmal ein und muss nie wieder ein Teil anfassen.

async function einstellungen() {
  const [e, programmListe] = await Promise.all([api("/api/einstellungen"), api("/api/programme")]);
  progListeLaden(e, programmListe);
  Object.assign(mwWahl, { material: e.gilt.material, farbe: e.gilt.farbe });
  vfWahl.farbe = e.vorschau_farbe || null;
  $("#dialog").classList.add("einst");
  // Alle Abschnitte stehen im Dialog, nur einer ist sichtbar: so gilt beim Speichern,
  // was in jedem eingestellt wurde, auch wenn man zwischendurch gewechselt hat.
  const abschnitte = [
    ["vorgaben", "Vorgaben", `
      <p class="dim">Was PartAtlas annimmt, wenn ein Druckteil keine Angabe hat (kein Slicer-Wert, nichts festgelegt).</p>
      <div class="i-titel">STANDARDMATERIAL</div>
      <div class="kategorien">${e.materialien.map((m) => `<button type="button" class="chip ${m === e.gilt.material ? "aktiv" : ""}" data-mw-mat="${esc(m)}">${esc(m)}</button>`).join("")}</div>
      <div class="i-titel">STANDARDFARBE</div>
      <div class="farbfelder">${FARBEN.map(([n, h]) => `<button type="button" class="farbfeld ${h === e.gilt.farbe ? "aktiv" : ""}" data-mw-farbe="${h}" title="${n}" style="background:${h}"></button>`).join("")}
        <button type="button" class="knopf ${e.gilt.farbe ? "" : "aktiv"}" data-mw-farbe="">keine</button></div>
      <div class="i-titel">ROLLENGRÖSSE</div>
      <label>Gramm je Rolle <input type="number" id="ein-rolle" min="100" max="10000" step="50" value="${e.gilt.rolle_g}" style="width:90px"></label>`],
    ["ansicht", "Ansicht", `
      <div class="i-titel">FARBSCHEMA</div>
      <div class="kachelgroesse">${[["c", "Filament"], ["a", "Messing"], ["b", "Blaupause"], ["d", "GNOME"]].map(([k, t]) =>
        `<label><input type="radio" name="ein-farbe" value="${k}" ${(document.documentElement.dataset.farbe || "c") === k ? "checked" : ""}> ${t}</label>`).join("")}</div>
      <p class="dim">Zur Probe vier Schemata, hell und dunkel wie gewohnt über ◐. Später bleibt eines. Gilt für diesen Browser und wirkt sofort.</p>
      <div class="i-titel">KACHELN</div>
      <div class="kachelgroesse">${[["klein", "Klein"], ["mittel", "Mittel"], ["gross", "Gross"]].map(([k, t]) =>
        `<label><input type="radio" name="ein-kachelgroesse" value="${k}" ${zustand.kachelGroesse === k ? "checked" : ""}> ${t}</label>`).join("")}</div>
      <label><input type="checkbox" id="ein-format-etikett" ${zustand.formatEtikett ? "checked" : ""}> Dateiformat auf dem Vorschaubild zeigen</label>
      <p class="dim">Unten links auf jeder Kachel, etwa STL, 3MF, STEP — in der Farbe des Formats.</p>
      <div class="i-titel">UNTER DEM NAMEN</div>
      ${Object.entries(KACHEL_ZEILEN).map(([k, z]) => `<label><input type="checkbox" data-kachel-zeile="${k}" ${zustand.kachelZeilen.includes(k) ? "checked" : ""}> ${z.titel}</label>`).join("")}
      <p class="dim">Mehr Zeilen machen die Kachel höher, weniger niedriger. Gilt für diesen Browser und wirkt sofort.</p>
      <div class="i-titel">STÄNDE</div>
      <label><input type="checkbox" id="ein-staende" ${zustand.staendeBuendeln ? "checked" : ""}> Stände eines Teils als Stapel zeigen</label>
      <p class="dim">Für Dateien nach dem Muster JJKW_Name_NN oder Name_JJKW_NN (etwa 2647_Peltierhalter_06 oder Peltierhalter_2647_06):
        gleicher Name, gleiches Format, gleicher Ordner — beide Schreibweisen gehören zum selben Stapel.
        Oben liegt der zuletzt geänderte Stand, ▸ am Namen klappt auf. Nur die Anzeige — keine Datei wird umbenannt oder verschoben.</p>
      ${/* „Farbe der Vorschaubilder“ ausgeblendet bis sie wirkt (1.0, Anwender): gespeichert wird sie weiter (`vorschau_farbe`), die Bilder
          ändern sich noch nicht — eine Einstellung ohne Wirkung gehört nicht in die Oberfläche. Zurück: den Abschnitt aus 0.98.6 holen. */ ""}`],
    ["einlesen", "Einlesen", `
      <div class="i-titel">TAGS</div>
      <label><input type="checkbox" id="ein-autotags" ${e.auto_tags ? "checked" : ""}> Tags aus dem Dateinamen vorschlagen</label>
      <p class="dim">Gilt für neu eingelesene Dateien. Vorhandene Tags bleiben; umbenennen, zusammenführen, löschen oder alle automatischen
        auf einmal entfernen: <button type="button" class="knopf-text" data-tags-verwalten>Tags verwalten …</button></p>
      <div class="i-titel">VORSCHAUBILDER</div>
      <label><input type="radio" name="ein-vorschau" value="ohne_bild" ${e.vorschau_berechnen !== "immer" ? "checked" : ""}> Nur berechnen, wenn die Datei kein Bild mitbringt</label>
      <label><input type="radio" name="ein-vorschau" value="immer" ${e.vorschau_berechnen === "immer" ? "checked" : ""}> Immer berechnen — das berechnete wird Vorschaubild</label>
      <p class="dim">Ein Bild in der Datei (3MF, FreeCAD-Thumbnail) hat der Ersteller gespeichert; es steht vorn. „Immer“ gibt allen Kacheln dasselbe
        Aussehen und kostet Rechenzeit. Für ein einzelnes Modell: Rechtsklick auf Kachel oder Bild › „Vorschaubild berechnen“,
        oder in der 3D-Ansicht drehen und mit dem Kamera-Knopf als Vorschaubild speichern.</p>
      <div class="i-titel">EINLESEN</div>
      <label><input type="checkbox" id="ein-start" ${e.scan_beim_start ? "checked" : ""}> Beim Start einlesen</label>
      <p class="dim">Aus (Vorgabe): PartAtlas liest nur ein, wenn du es auslöst — mit ⟳ neben „Bibliothek“. Bei einer grossen Bibliothek auf einer langsamen
        Platte bleibt der Start ruhig. Dateien, die du ausserhalb verschoben oder gelöscht hast, erscheinen dann erst nach dem nächsten Einlesen.</p>
      <div class="i-titel">FREECAD-DOKUMENTE (FCSTD)</div>
      <label>Über FreeCAD einlesen für Maße, Gewicht und 3D-Ansicht
        <select id="ein-fcstd"><option value="" ${!e.fcstd_freecad ? "selected" : ""}>Fragen</option>
          <option value="ja" ${e.fcstd_freecad === "ja" ? "selected" : ""}>Ja, immer</option>
          <option value="nein" ${e.fcstd_freecad === "nein" ? "selected" : ""}>Nein, nie</option></select></label>
      <p class="dim">Ein FreeCAD-Dokument kann Programmcode enthalten, der beim Laden ausgeführt wird — als würdest du es in FreeCAD öffnen.
        Nur für Dateien aus Quellen, denen du vertraust.</p>
      <div class="i-titel">PROTOKOLL</div>
      <p class="dim">Was PartAtlas beim Einlesen und bei Fehlern meldet, steht auch in der Datei <code>partatlas.log</code> im Bestand.
        Bei einem Fehler: diese Datei schicken.</p>
      <button type="button" class="knopf" id="ein-protokoll">Protokoll im Dateimanager zeigen</button>
`],
    ["sicherung", "Backup & Wiederherstellung", `
      <p class="dim">In PartAtlas schützen die <b>automatische Sicherung</b> gegen eigene Fehlgriffe und der <b>Papierkorb</b> gegen einen
        Klick zu schnell. Gegen Plattenschaden und für den Umzug auf einen anderen Rechner hilft dein eigenes Backup — wenn der Ordner von PartAtlas darin ist.</p>
      <div class="i-titel">DEIN KATALOG IN DEINEM BACKUP</div>
      <p>Tags, Drucke, Baugruppen, Sammlungen, Notizen, Anhänge und eigene Bilder liegen nicht bei deinen Modelldateien, sondern im
        Bestand von PartAtlas:</p>
      <div class="bk-ziel"><code>${esc(e.bestand_pfad || "")}</code><button type="button" class="knopf klein" id="ein-bestand-zeigen">Ordner zeigen</button></div>
      <p class="dim">Nimm diesen Ordner in dein eigenes Backup auf (Sicherungsprogramm, Cloud, NAS). Sonst bringt es nach einem Plattenschaden
        die Dateien zurück, aber nicht die Arbeit in PartAtlas. Kopiert dein Backup, während PartAtlas läuft, ist das kein Problem: im
        Unterordner <code>sicherungen</code> liegt jeder automatische Stand in sich stimmig.</p>
      <div class="i-titel">AUTOMATISCHE SICHERUNG (NUR DATENBANK)</div>
      <p class="dim">Sichert die Datenbank — Modelle, Tags, Drucke, Baugruppen, Sammlungen, Ordner — beim Start und vor jeder Massenaktion.
        Nicht enthalten: Bilder und deine Modelldateien. Liegt auf demselben Rechner: kein Ersatz für ein Backup.</p>
      <div id="ein-sicherungen" class="sich-liste"><p class="dim">…</p></div>
      <div class="sich-behalten">Behalten: die letzten <input type="number" id="ein-sich-neueste" min="1" max="100" value="${e.sicherung_neueste ?? 5}">
        und je Tag die neueste für <input type="number" id="ein-sich-tage" min="0" max="365" value="${e.sicherung_tage ?? 30}"> Tage</div>
      <div class="knoepfe"><button type="button" class="knopf" id="ein-sicherungen-zeigen">Ordner zeigen</button>
        <button type="button" class="knopf" id="ein-sichern">Jetzt sichern</button></div>`],
    ["pdf", "PDF-Export", `
      <p class="dim">Was die Stückliste einer Baugruppe als PDF enthält („Stückliste als PDF“ in der Baugruppe).</p>
      <div class="i-titel">ABSCHNITTE</div>
      ${PDF_FELDER.slice(0, 5).map(([k, t]) => pdfSchalter(k, t, e.pdf)).join("")}
      <div class="i-titel">DARSTELLUNG</div>
      ${PDF_FELDER.slice(5).map(([k, t]) => pdfSchalter(k, t, e.pdf)).join("")}`],
    ["slicer", "Slicer", `<div id="prog-slicer">${slicerTeil()}</div>`],
    ["cad", "CAD", `<div id="prog-cad">${cadTeil()}</div>`],
  ];
  // „programme“ war bis 1.0.16 ein Reiter für beide; wer ihn gemerkt hat, landet jetzt beim Slicer.
  const gemerkt = localStorageLesen("einstellungen-abschnitt") === "programme" ? "slicer" : localStorageLesen("einstellungen-abschnitt");
  const zeige = abschnitte.some(([k]) => k === gemerkt) ? gemerkt : abschnitte[0][0];
  const a = await dialog(`<div class="ein">
    <nav class="ein-nav">${abschnitte.map(([k, t]) => `<button type="button" data-ein="${k}" class="${k === zeige ? "aktiv" : ""}">${t}</button>`).join("")}</nav>
    <div class="ein-haupt">
      <h2 id="ein-titel">${abschnitte.find(([k]) => k === zeige)[1]}</h2>
      <div class="ein-inhalt">${abschnitte.map(([k, , h]) => `<section data-ein-teil="${k}" ${k === zeige ? "" : "hidden"}>${h}</section>`).join("")}</div>
      <div class="knoepfe"><button class="knopf" value="nein">Abbrechen</button><button class="knopf akzent" value="ja">Speichern</button></div>
    </div></div>`);
  $("#dialog").classList.remove("einst");
  if (a !== "ja") return;
  try {
    await api("/api/einstellungen", { method: "PUT", body: { standard_material: mwWahl.material, standard_farbe: mwWahl.farbe, vorschau_farbe: vfWahl.farbe,
                                                          rolle_g: Number($("#ein-rolle").value), auto_tags: $("#ein-autotags").checked, scan_beim_start: $("#ein-start").checked,
                                                          sicherung_neueste: Number($("#ein-sich-neueste").value) || 5, sicherung_tage: Number($("#ein-sich-tage").value) || 0,
                                                          vorschau_berechnen: document.querySelector("[name=ein-vorschau]:checked")?.value || "ohne_bild",
                                                          fcstd_freecad: $("#ein-fcstd").value || null,
                                                          programm: progWahl.geaendert, ...progListePaket(),
                                                          pdf: Object.fromEntries([...document.querySelectorAll("[data-pdf]")].map((c) => [c.dataset.pdf, c.checked])) } });
    toast("Gespeichert.");
    programmeAktualisieren();
    ladeBaugruppe();
    if ($("#inspektor").dataset.id) waehle($("#inspektor").dataset.id);
  } catch (err) { toast(err.message); }
}

const PDF_FELDER = [["struktur", "Strukturstückliste (jede Ebene mit Positionsnummer)"], ["mengen", "Mengenübersicht der Druckteile"],
  ["einkauf", "Einkaufsliste der Kaufteile"], ["filament", "Filament je Material und Farbe"], ["kennzahlen", "Kennzahlen oben (Teile, Filament, Druckzeit)"],
  ["bilder", "Vorschaubilder"], ["kaestchen", "Abhakkästchen zum Ausdrucken"], ["pfade", "Dateipfade unter den Namen"]];
const pdfSchalter = (k, t, wert) => `<label><input type="checkbox" data-pdf="${k}" ${wert[k] ? "checked" : ""}> ${t}</label>`;

// Slicer und CAD sind je eine Liste (Radio = Standard, × = ausblenden bzw. entfernen, ＋ = hinzufügen) — das CAD seit 1.0.19 (#29, Tester:
// FreeCAD und SolidCraft wahlweise). Der Pfad kommt aus dem Dateidialog des Rechners, nie aus einem Textfeld. Gespeichert wird erst mit
// „Speichern“: `geaendert` hält je Art die Wahl des Standards (Pfad, oder "" für „wieder automatisch“), `listeGeaendert` ob Hinzugefügtes oder
// Ausgeblendetes mitgeschickt werden muss.
const PROG_ARTEN = ["slicer", "cad"];
const progWahl = { geaendert: {}, listeGeaendert: false, einlesenFreecad: null, waehler: null,
                   slicer: { liste: [], versteckt: [], standard: null, auto: true }, cad: { liste: [], versteckt: [], standard: null, auto: true } };
const PROG_TEXT = {
  slicer: { titel: "Slicer", einAus: "Einen ausgeblendeten Slicer", mehr: "Slicer", oben: "Der Slicer bereitet Modelle zum Drucken auf. Alles außer STEP und FCStd öffnet sich in ihm.",
            leer: "Noch kein Slicer gefunden. Füge einen hinzu.", unten: `PartAtlas sucht beim Start an den bekannten Orten nach Slicern und trägt gefundene selbst ein. Weitere — auch selbst kompilierte — kannst du
      hinzufügen. Der Slicer, den du hier auswählst, ist der Standard: mit ihm öffnet sich ein Modell, wenn du es einfach öffnest.` },
  cad: { titel: "CAD", einAus: "Ein ausgeblendetes CAD-Programm", mehr: "CAD-Programme", oben: "Das CAD dient zum Konstruieren und Ändern, z. B. FreeCAD. STEP-Dateien öffnen sich im Standard; FCStd immer in FreeCAD.",
         leer: "Noch kein CAD-Programm gefunden. Füge eines hinzu.", unten: `Weitere Programme (etwa SolidCraft) fügst du mit ＋ hinzu; im Menü ⋮ einer Datei stehen dann alle unter „Im CAD öffnen“.
      Der Standard ist das Programm, mit dem sich STEP öffnet, wenn du eine Datei einfach öffnest.` },
};

function progListeLaden(e, pl) {
  progWahl.geaendert = {};
  progWahl.listeGeaendert = false;
  progWahl.einlesenFreecad = pl.einlesen_freecad || null;
  for (const art of PROG_ARTEN) {
    const liste = pl.programme.filter((p) => p.art === art);
    progWahl[art] = { liste, versteckt: (pl.ausgeblendet || []).filter((p) => p.art === art),
                      standard: liste.find((p) => p.standard)?.pfad ?? null, auto: e.programm[art] ? e.programm[art].automatisch : true };
  }
}

// Was beim Speichern zusätzlich zur Wahl des Standards mitgeht: je Art alle selbst hinzugefügten (auch ein früher gewählter, sonst
// verschwände er aus der Liste, sobald ein anderer Standard wird) und alle ausgeblendeten.
function progListePaket() {
  if (!progWahl.listeGeaendert) return {};
  const je = (f) => Object.fromEntries(PROG_ARTEN.map((art) => [art, f(progWahl[art])]));
  return { programme_eigene: je((w) => w.liste.filter((p) => p.quelle === "eigen").map((p) => p.pfad)),
           programme_aus: je((w) => w.versteckt.map((p) => p.pfad)) };
}

// Eigener Programmwähler im Reiter, wenn der Rechner keinen Dateidialog öffnen kann (Tester, Manjaro 27: weder zenity noch kdialog, Tk ohne
// libtk; 13.12.2026). Im Reiter statt in einem eigenen Fenster: das Einstellungsfenster ist selbst der Dialog und bliebe sonst nicht stehen.
function waehlerTeil(art) {
  const pw = progWahl.waehler, d = pw.daten;
  if (!d) return '<p class="dim">Lade …</p>';
  return `<p class="dim">Das Auswahlfenster des Rechners ging nicht auf${pw.grund ? ` <span title="${esc(pw.grund)}">(Grund)</span>` : ""} — wähle das
      Programm hier.</p>
    <div class="pw">
      <div class="pw-ziele">${d.sprungziele.map((z) => `<button type="button" class="${z.pfad === d.pfad ? "an" : ""}" data-pw-pfad="${esc(z.pfad)}">${z.art === "home" ? "🏠" : "📁"} ${esc(z.name)}</button>`).join("")}</div>
      <div class="pw-liste">
        <div class="pw-ort">${d.eltern ? `<button type="button" class="knopf klein" data-pw-pfad="${esc(d.eltern)}" title="Übergeordneter Ordner">⬆</button>` : ""}<code>${esc(d.pfad)}</code></div>
        ${d.ordner.map((o) => `<button type="button" class="pw-eintrag" data-pw-pfad="${esc(o.pfad)}">📁 ${esc(o.name)}</button>`).join("")}
        ${d.programme.map((p) => `<button type="button" class="pw-eintrag pw-prog${pw.gewaehlt === p.pfad ? " an" : ""}" data-pw-datei="${esc(p.pfad)}">▶ ${esc(p.name)}</button>`).join("")}
        ${!d.ordner.length && !d.programme.length ? '<p class="dim">Hier liegt nichts Ausführbares.</p>' : ""}
      </div>
    </div>
    <div class="pw-knoepfe"><button type="button" class="knopf" data-pw-abbrechen="1">Abbrechen</button>
      <button type="button" class="knopf akzent" data-pw-ok="1" ${pw.gewaehlt ? "" : "disabled"}>Dieses Programm wählen</button></div>`;
}

async function waehlerLaden(pfad) {
  try { progWahl.waehler.daten = await api("/api/durchsuchen?programme=1" + (pfad ? "&pfad=" + encodeURIComponent(pfad) : "")); }
  catch (err) { return toast(err.message); }
  progWahl.waehler.gewaehlt = null;
  progTeil();
}

// Ein gewähltes Programm in die Liste — gleich, ob es aus dem Dialog des Rechners oder aus dem eigenen Wähler kommt.
function progDazu(art, p) {
  const w = progWahl[art];
  if (w.liste.some((x) => x.pfad === p.pfad)) return toast(`${p.name} steht schon in der Liste.`);
  // Ein zuvor ausgeblendeter, der jetzt von Hand gewählt wird, ist wieder da (und nicht mehr ausgeblendet).
  w.versteckt = w.versteckt.filter((x) => x.pfad !== p.pfad);
  w.liste.push({ ...p, quelle: "eigen", standard: false });
  progWahl.listeGeaendert = true;
}

function listeTeil(art) {
  if (progWahl.waehler?.art === art) return waehlerTeil(art);
  const w = progWahl[art], t = PROG_TEXT[art], l = w.liste;
  const zeile = (p, i) => {
    const ist = w.standard === p.pfad;
    const gleichnamig = l.filter((x) => x.name === p.name).length > 1;     // dann sagt die Herkunft, welcher gemeint ist
    const wegText = p.quelle === "eigen" ? "Entfernen" : "Ausblenden";
    return `<div class="prog-zeile${ist ? " ist" : ""}">
      <input type="radio" name="prog-std-${art}" data-art="${art}" id="prog-std-${art}-${i}" value="${esc(p.pfad)}" ${ist ? "checked" : ""} aria-describedby="prog-pfad-${art}-${i}">
      <div class="prog-text"><label for="prog-std-${art}-${i}">${esc(p.name)}</label>${gleichnamig && p.ort ? `<span class="prog-ort">${esc(p.ort)}</span>` : ""}${ist ? `<span class="prog-marke">Standard${w.auto ? " (automatisch)" : ""}</span>` : ""}
        <code id="prog-pfad-${art}-${i}" title="${esc(p.pfad)}">${esc(p.pfad)}</code></div>
      <button type="button" class="prog-weg" data-prog-weg="${esc(p.pfad)}" data-art="${art}" ${ist ? 'aria-disabled="true"' : ""}
        aria-label="${wegText}: ${esc(p.name)}" title="${ist ? "Der Standard lässt sich nicht entfernen — wähle erst einen anderen." : wegText}">×</button>
    </div>`;
  };
  const leer = !l.length ? `<p class="dim prog-leer">${progWahl.geaendert[art] === "" ? "Automatisch — wird beim Speichern gewählt." : t.leer}</p>` : "";
  const keinStandard = l.length && !w.standard ? `<p class="dim prog-leer">Automatisch — nach dem Speichern steht das erste gefundene Programm als Standard da.</p>` : "";
  // Beim CAD: welches FreeCAD Vorschaubilder und Masse rechnet — es hängt nicht an der Wahl hier (#29), und das soll man sehen.
  const einlesen = art !== "cad" ? "" : progWahl.einlesenFreecad
    ? `<p class="dim prog-einlesen">Vorschaubilder und Masse für STEP und FCStd rechnet FreeCAD — unabhängig vom Standard hier: <code title="${esc(progWahl.einlesenFreecad)}">${esc(progWahl.einlesenFreecad)}</code></p>`
    : '<p class="dim prog-einlesen">Kein FreeCAD gefunden: STEP und FCStd bekommen keine Vorschaubilder und Masse. Ist FreeCAD installiert, füge es hier hinzu.</p>';
  return `<p class="dim">${t.oben}</p>
    <fieldset class="prog-liste"><legend>${t.titel}</legend>${l.map(zeile).join("")}${leer}${keinStandard}
    <button type="button" class="prog-neu" data-prog-neu="${art}">＋ Hinzufügen</button></fieldset>
    <div class="prog-fuss">
      ${w.versteckt.length ? `<button type="button" class="knopf-text" data-prog-zeigen="${art}">${w.versteckt.length === 1 ? `${t.einAus} wieder anzeigen` : `${w.versteckt.length} ausgeblendete ${t.mehr} wieder anzeigen`}</button>` : ""}
      ${!w.auto ? `<button type="button" class="knopf-text" data-prog-auto="${art}">Standard wieder automatisch wählen</button>` : ""}
    </div>${einlesen}
    <p class="dim prog-hilfe">${t.unten}</p>`;
}
const slicerTeil = () => listeTeil("slicer");
const cadTeil = () => listeTeil("cad");

// Beide Reiter (Slicer, CAD) neu zeichnen.
function progTeil() {
  for (const art of PROG_ARTEN) $(`#prog-${art}`).innerHTML = listeTeil(art);
}

// Nach jeder Änderung neu zeichnen, den Fokus aber dort lassen, wo er war (Tastatur: sonst springt er nach oben).
function progNeuZeichnen(art, fokus) {
  progTeil();
  ($(`#prog-${art} ${fokus}`) || $(`#prog-${art} input[name=prog-std-${art}]:checked`))?.focus();
}

document.addEventListener("change", (e) => {
  const r = e.target.closest?.("input[name^=prog-std-]");
  if (!r) return;
  const art = r.dataset.art;
  Object.assign(progWahl[art], { standard: r.value, auto: false });
  progWahl.geaendert[art] = r.value;
  progNeuZeichnen(art, `input[name=prog-std-${art}]:checked`);
});

document.addEventListener("click", async (e) => {
  const weg = e.target.closest?.("[data-prog-weg]"), neu = e.target.closest?.("[data-prog-neu]"), zeigen = e.target.closest?.("[data-prog-zeigen]");
  const auto = e.target.closest?.("[data-prog-auto]");
  if (!(weg || neu || zeigen || auto)) return;
  const art = weg ? weg.dataset.art : neu ? neu.dataset.progNeu : zeigen ? zeigen.dataset.progZeigen : auto.dataset.progAuto;
  const w = progWahl[art];
  const radio = `input[name=prog-std-${art}]:checked`;
  if (weg) {
    if (weg.getAttribute("aria-disabled")) return toast("Der Standard lässt sich nicht entfernen — wähle erst einen anderen.");
    const p = w.liste.find((x) => x.pfad === weg.dataset.progWeg);
    w.liste = w.liste.filter((x) => x !== p);
    if (p.quelle !== "eigen") w.versteckt.push(p);          // ein gefundener kommt beim nächsten Start nicht wieder, ein hinzugefügter ist einfach weg
    progWahl.listeGeaendert = true;
    return progNeuZeichnen(art, radio);
  }
  if (zeigen) {
    w.liste = [...w.liste, ...w.versteckt];
    w.versteckt = [];
    progWahl.listeGeaendert = true;
    return progNeuZeichnen(art, radio);
  }
  if (auto) {
    progWahl.geaendert[art] = "";
    // Wie es automatisch wäre, weiss der Server; die Anzeige zeigt es nach dem Speichern.
    Object.assign(w, { standard: null, auto: true });
    return progNeuZeichnen(art, "[data-prog-neu]");
  }
  const text = neu.textContent;
  neu.disabled = true;
  neu.textContent = "Dialog geöffnet …";
  try {
    const p = await api("/api/programme/waehlen", { method: "POST", body: { art } });
    if (p.keinDialog) {
      progWahl.waehler = { art, grund: p.grund, daten: null, gewaehlt: null };
      progTeil();
      return waehlerLaden(null);
    }
    if (!p.abgebrochen) progDazu(art, p);
  } catch (err) { toast(err.message); neu.textContent = text; }
  progNeuZeichnen(art, "[data-prog-neu]");
});
document.addEventListener("click", async (e) => {
  const ort = e.target.closest?.("[data-pw-pfad]"), datei = e.target.closest?.("[data-pw-datei]");
  const ok = e.target.closest?.("[data-pw-ok]"), ab = e.target.closest?.("[data-pw-abbrechen]");
  if (!(ort || datei || ok || ab) || !progWahl.waehler) return;
  const art = progWahl.waehler.art;
  if (ort) return waehlerLaden(ort.dataset.pwPfad);
  if (datei) { progWahl.waehler.gewaehlt = datei.dataset.pwDatei; return progTeil(); }
  if (ab) { progWahl.waehler = null; return progNeuZeichnen(art, "[data-prog-neu]"); }
  try {
    const p = await api("/api/programme/waehlen", { method: "POST", body: { art, pfad: progWahl.waehler.gewaehlt } });
    progWahl.waehler = null;
    progDazu(art, p);
  } catch (err) { return toast(err.message); }
  progNeuZeichnen(art, "[data-prog-neu]");
});
document.addEventListener("click", (e) => {
  if (e.target.closest?.("#einstellungen")) return einstellungen();
  const wahl = e.target.closest?.("[data-ein]");
  if (!wahl) return;
  document.querySelectorAll("[data-ein]").forEach((b) => b.classList.toggle("aktiv", b === wahl));
  document.querySelectorAll("[data-ein-teil]").forEach((s) => { s.hidden = s.dataset.einTeil !== wahl.dataset.ein; });
  $("#ein-titel").textContent = wahl.textContent;
  localStorageSchreiben("einstellungen-abschnitt", wahl.dataset.ein);
});
