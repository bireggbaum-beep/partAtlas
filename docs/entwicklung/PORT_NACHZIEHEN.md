# Für den Rust-Port nachziehen — Änderungen seit 1.0.19

Der Port beruht auf **1.0.19** (Zweig `fassung-1.0.19`). Hier steht alles, was danach in die Python-Fassung kam, mit dem Verhalten, auf das es
ankommt, und den Prüfungen, die es festhalten. Neue Fehlerbehebungen und Funktionen werden unten angehängt, bis der Port gleichgezogen hat.
Abgehakt wird im Port, nicht hier.

Ganzer Unterschied: `git diff fassung-1.0.19..main -- partatlas/ tests/`

| # | Fassung | Art | Kurz |
|---|---|---|---|
| 1 | 1.0.20 | Fehler | Stände: ein Doppel im Archiv nimmt den Stand nicht mehr aus seinem Stapel |
| 2 | 1.0.20 | Fehler | Name folgt dem Dateinamen auch bei Doppeln (Hauptort) |
| 3 | 1.0.20 | Fehler | Dateidialog: scheitert ein Programm, kommt das nächste; sonst eigener Ordnerwähler |
| 4 | 1.0.21 | Neu + Fehler | Wurzelordner „Ort ändern …“; Pfad im Entfernen-Dialog |
| 5 | 1.0.22 | Fehler | Programm wählen ohne Dateidialog: eigener Programmwähler im Reiter Slicer/CAD |

---

## 1 · Stände: Hauptort statt erster Ort (1.0.20, `cc78a1a`)

**Fehler:** Liegt eine Datei inhaltsgleich an mehreren Orten (etwa auch im Unterordner `Archiv`), nahm die Stapelbildung den ersten Ordner
einer Liste, deren Reihenfolge sich mit jedem Einlesen ändert. Ein Stand fiel je nach Einlesen aus seinem Stapel.

**Soll:**
- Der Server liefert in `ordner` den Ordner des **Hauptorts zuerst** (siehe 2, `Katalog.hauptort`).
- Der Stapelschlüssel nimmt diesen ersten Ordner: `[Gruppe, standOrdner(m) = ordner[0], Name, Format]`.

**Stellen:** `katalog.py` (Modell-Antwort, Feld `ordner` sortiert), `web/app.js` (`standOrdner`, `staendeBilden`).
**Prüfungen:** `test_scan` „… und die Liste nennt den Ordner des Hauptorts zuerst“; `test_staende_ui` „Ein Stand, der inhaltsgleich auch im
Archiv liegt, bleibt im Stapel seines Ordners“.

## 2 · Name = Dateiname auch bei Doppeln (1.0.20, `505d34d`)

**Fehler:** `namen_angleichen` passte den Modellnamen nur an, wenn die Datei genau einen Ort hatte. Bei Doppeln blieb ein alter Name stehen,
den keine Datei mehr trug (Tester: Kugelmutter-Stände wurden deshalb nicht gebündelt).

**Soll:**
- `hauptort(orte)` = Minimum nach `(wurzel, Tiefe = Zahl der "/", pfad)`. Die zuerst eingetragene Wurzel gewinnt (IDs `w_001` … steigen),
  dort der am wenigsten tief liegende Ort, bei Gleichstand alphabetisch. Massgeblich ist diese feste Regel, nie die Reihenfolge der Liste.
- `namen_angleichen`: für jede Datei mit mindestens einem Ort folgt der Name dem Dateistamm des Hauptorts.

**Stellen:** `katalog.py` `Katalog.hauptort`, `namen_angleichen`.
**Prüfung:** `test_scan` „Doppel (Kopie im Archiv), die Datei im Ordner umbenannt: der Name folgt dem Hauptort, nicht dem alten Namen“.

## 3 · Dateidialog mit Rückfall (1.0.20, `ca597be`)

**Fehler (Tester, Manjaro 27):** „Ordner hinzufügen“ öffnete kein Fenster und sagte nichts. zenity endete sofort mit Fehler. Weil die
Fehlerausgabe verworfen wurde, sah das aus wie „Abbrechen“.

**Soll (Linux):**
- Die Fehlerausgabe des Dialogprogramms wird gelesen.
- Endet es mit Code ≠ 0, **mit** Fehlerausgabe und **schneller als 1,5 s**, gilt es als gescheitert (`Gescheitert`), und das nächste kommt dran.
  So schnell schliesst kein Mensch einen Dialog.
- Wer sich Zeit lässt und abbricht, hat abgebrochen, auch mit Warnungen auf stderr. Dann wird kein zweiter Dialog geöffnet.
- Reihenfolge: zenity, kdialog, Tk (Tk nur mit `DISPLAY`/`WAYLAND_DISPLAY`). Unter KDE (`XDG_CURRENT_DESKTOP` oder `DESKTOP_SESSION`
  enthält „kde“) kommt kdialog zuerst.
- Scheitern alle: `KeinDialog` mit den Gründen. Fehlen zenity und kdialog ganz, steht das im Text („sudo pacman -S kdialog“).
- Die Seite zeigt bei `keinDialog` ihren eigenen Ordnerwähler (`ordnerWaehler`).

**Stellen:** `dateidialog.py` (`_lauf`, `_waehlen`, `Gescheitert`, `SOFORT_S`), `web/app.js` (`ordnerAuswahl`, `ordnerWaehler`).
**Prüfungen:** `test_dateidialog` (sechs neue: sofort mit Fehler = gescheitert, Abbrechen mit Warnungen = abgebrochen, zenity → kdialog
springt ein, KDE kdialog zuerst, alle scheitern = KeinDialog mit Gründen, Abbrechen öffnet keinen zweiten).

## 4 · Wurzelordner „Ort ändern …“ (1.0.21, `78868eb`, `a9f245a`, `4c18d1c`, `4252c43`)

**Anlass (Tester):** Nach der Neuinstallation hängt die NTFS-Partition unter `/mnt/temp` statt `/run/media/…/Temp`. Die Wurzel war „nicht
erreichbar“ und liess sich nicht umstellen.

**Soll:**
- Orte sind relativ zur Wurzel gespeichert, also wird nur der Pfad der Wurzel umgesetzt.
- `wurzel_ort_pruefen(wid, pfad)`:
  - wie das Prüfen beim Hinzufügen, aber ohne die eigene Wurzel;
  - derselbe Pfad wird abgelehnt („Das ist schon der Ort dieses Ordners.“);
  - prüft höchstens **1000** Orte, gleichmässig über die sortierte Liste verteilt (`rel[i*n//1000]`), mit `isfile`;
  - gibt `{pfad, bekannt, geprueft, gefunden}` zurück und ändert nichts.
- `wurzel_ort_aendern(wid, pfad)`:
  - prüft selbst noch einmal;
  - `bekannt > 0` und `gefunden == 0` → Fehler, nichts geändert;
  - bei `bekannt > 0` vorher eine Sicherung `vor-ort-aendern`;
  - setzt in **einer Transaktion** `pfad`, `name`, `ort_vorher`, `ort_geaendert`;
  - liest danach die Ordner von der Platte (`ordner_platte_lesen`), damit die Wurzel sofort erreichbar ist.
- API:
  - `POST /api/wurzeln/{wid}/ort/pruefen`
  - `POST /api/wurzeln/{wid}/ort` (abgelehnt, solange das Einlesen läuft; startet danach das Einlesen und gibt `lauf` zurück)
- Oberfläche:
  - Rechtsklick nur auf der Wurzel (nicht an Unterordnern) › „Ort ändern …“;
  - `ordnerAuswahl`/`ordnerWaehler` nehmen Überschrift und Knopftext;
  - Dialog je nach Prüfergebnis: alle gefunden / nur ein Teil („Trotzdem ändern“) / keine (nur „Schließen“) / nichts bekannt;
  - der title einer nicht erreichbaren Wurzel nennt den Weg.
- **Fehler nebenbei:** `wurzelEntfernen` las den Pfad aus `title`, bei einer nicht erreichbaren Wurzel also den Hinweistext. Jetzt kommt er aus
  `data-wurzel-pfad`.

**Stellen:** `katalog.py`, `main.py`, `web/app.js` (`wurzelOrtAendern`, Kontextmenü `wurzel-ort`), `KONZEPT.md` (Wurzel umziehen, Tabelle
„nicht erreichbar ist nicht leer“).
**Prüfungen:** `test_wurzel_ort` 35 (neu), `test_wurzel_ort_ui` 9 (neu).

## 5 · Programm wählen ohne Dateidialog (1.0.22, `d1fe8ad`)

**Fehler (Tester, Manjaro 27):** Einstellungen › CAD › „＋ Hinzufügen“ endete nur in der Meldung „Der Dateidialog des Rechners liess sich nicht
öffnen (python: ImportError: libtk8.6.so …)“: weder zenity noch kdialog installiert, Tk ohne Bibliothek. Für Ordner gab es den Rückfall (3),
für Programme nicht. SolidCraft liess sich gar nicht eintragen.

**Soll:**
- `POST /api/programme/waehlen`:
  - bei `KeinDialog` die Antwort `{"keinDialog": true, "grund": …}` statt eines Fehlers;
  - nimmt `pfad` aus dem eigenen Wähler und prüft ihn wie eine Wahl aus dem Dialog (ausführbar);
  - `DialogOffen` bleibt ein Fehler.
- `GET /api/durchsuchen?programme=1`:
  - liefert Ordner und ausführbare Dateien (sichtbar und ausführbar; unter Windows `.exe`), ohne Modelle zu zählen;
  - dazu `sprungziele`: Persönlicher Ordner, `~/Applications`, `~/AppImages`, `~/Apps`, `~/bin`, Downloads, Schreibtisch/Desktop, `/opt`,
    `/usr/bin`, `/usr/local/bin`, nur vorhandene.
- Oberfläche:
  - der Wähler erscheint **im Reiter** Slicer/CAD selbst, das Einstellungsfenster bleibt offen;
  - „Dieses Programm wählen“ ist gesperrt, bis eine Datei gewählt ist;
  - danach wird das Programm genau wie nach dem Dialog in die Liste aufgenommen (`progDazu`); gespeichert wird erst mit „Speichern“.

**Stellen:** `durchsuchen.py` (`sprungziele_programme`, `programme_in`, `auflisten(programme=True)`), `main.py`, `dateidialog.py` (Text),
`web/baugruppen.js` (`progWahl.waehler`, `waehlerTeil`, `waehlerLaden`, `progDazu`), `web/app.css` (`.pw…`).
**Prüfungen:** `test_programmliste_ui` drei neue (ohne Dateidialog erscheint der Wähler im Reiter; Wähler zeigt Ordner und ausführbare
Dateien, Knopf wartet auf eine Wahl; das gewählte Programm steht nach dem Speichern in der CAD-Liste).
