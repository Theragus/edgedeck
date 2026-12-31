<h1 align="center"><img src="docs/banner.png" alt="EdgeDeck: Touch-Dashboard für den XENEON EDGE" width="720"></h1>

<p align="center">
  Wetter, Discord, Musik, Steam, PC-Auslastung und mehr auf dem CORSAIR XENEON EDGE.<br>
  Läuft komplett auf dem eigenen PC, ohne iCUE.
</p>

<p align="center">
  <a href="#widgets">Widgets</a> ·
  <a href="#einrichten">Einrichten</a> ·
  <a href="#maussperre">Maussperre</a> ·
  <a href="#layout-am-bildschirm-ändern">Layout ändern</a> ·
  <a href="#sicherheit">Sicherheit</a>
</p>

![Übersichtsseite mit Uhr, Timer, Wetter und Discord](docs/screenshots/uebersicht.png)

EdgeDeck besteht aus einem kleinen Server (Node.js) und einer Webseite, die im Vollbild in Microsoft Edge läuft
(Kioskmodus, 2560x720). Der Xeneon ist dabei ein normaler Windows-Monitor. Der Server ist nur auf dem eigenen PC
erreichbar (127.0.0.1).

## Ansichten

Das Standardlayout „Blaue Stunde“ hat drei Seiten. Wischen oder Antippen eines Symbols rechts wechselt die Seite.
Der mintgrüne Strich markiert die aktive Seite. Das Küstenbild und die Brandung sind lokal gespeichert.
Die Bilder zeigen Beispieldaten.

Auf der Übersicht öffnet „5 Tage“ die Tagesvorhersage. Einen Tag antippen, um dessen Stundenwerte zu sehen.
Der Luftqualitätsindex (LQI) öffnet die Messwerte. Das Discord-Symbol öffnet die Kanalauswahl.

**Medien und PC**

![Musik, CPU- und GPU-Verlauf und zuletzt gespielte Titel](docs/screenshots/wiedergabe.png)

Die mintgrüne Leiste zeigt den Wiedergabefortschritt. Zufallswiedergabe und Wiederholen sind verfügbar,
wenn der aktive Windows-Player die Steuerung unterstützt. Wiederholen wechselt zwischen Liste, Titel und Aus.
Wenn die App das Springen unterstützt, tippe auf die gewünschte Stelle.
„Zuletzt gespielt“ zeigt auch in Größe K bis zu fünf Spiele gleichzeitig. Wischen über den Spielen wechselt die Seite.

**Smartphone, Claude und Steam**

![Smartphone-Meldungen, Claude und laufende Downloads](docs/screenshots/steam.png)

**Beispiel für ein eigenes Layout**

![PC und Smartphone neben zwei übereinander angeordneten kleinen Widgets](docs/screenshots/pc-smartphone.png)

## Widgets

| Widget | Zeigt |
|---|---|
| Uhrzeit | Uhrzeit, Datum, Kalenderwoche |
| Wetter | aktuelles Wetter, Stunden- und Tageswerte, Luftqualität |
| Discord | Sprachkanal, Teilnehmer, Stummschalten, Lautstärke |
| Wiedergabe | was in Windows gerade läuft, mit Cover und Steuerung |
| Claude | neuen Chat starten, diktieren, Fragen von Claude, die auf eine Antwort warten |
| Steam-Downloads | laufende und wartende Downloads |
| Zuletzt gespielt | die letzten Steam-Spiele, Antippen startet sie |
| PC | Auslastung von CPU, RAM und NVIDIA-Grafikkarte |
| Timer | Timer mit Windows-Alarm |
| Smartphone | Verbindung, Akkustand und Meldungen des gekoppelten Handys |

Dazu kommen die Glocke mit Benachrichtigungen (Discord, Claude, Steam, Windows) und der Ein/Aus-Knopf für den PC.

## Einrichten

Voraussetzungen: Windows 11, Microsoft Edge und Node.js 22 oder neuer.

1. `start.cmd` einmal ausführen. Das installiert beim ersten Mal das Paket `ws` und startet den Server in einem
   sichtbaren Fenster. Wenn alles läuft, das Fenster wieder schließen.
2. Für das Discord-Widget `setup-discord.cmd` ausführen. Es fragt einmalig nach Client-ID und Secret der eigenen
   Discord-App.
3. Eigenen Ort fürs Wetter eintragen: im Projektordner eine Datei `edgedeck.local.json` anlegen. Ihre Werte haben
   Vorrang vor `edgedeck.config.json`, es reichen die abweichenden.

   ```json
   { "weather": { "location": "Hamburg", "countryCode": "DE" } }
   ```

4. Autostart einrichten:

   ```powershell
   powershell -ExecutionPolicy Bypass -File install-autostart.ps1
   ```

5. Mit `neustart.cmd` sofort starten, sonst startet EdgeDeck bei der nächsten Windows-Anmeldung.

## Autostart

`install-autostart.ps1` legt drei geplante Aufgaben an:

- **EdgeDeck Server:** startet den Server unsichtbar im Hintergrund.
- **EdgeDeck Anzeige:** öffnet das Dashboard auf dem Xeneon.
- **EdgeDeck Maussperre:** hält die Maus vom Xeneon fern.

`neustart.cmd` startet alle drei neu. Mit `-Remove` entfernt `install-autostart.ps1` den Autostart wieder. Nach dem
Verschieben des Projektordners muss das Skript noch einmal laufen, weil die Aufgaben den vollen Pfad speichern.

## Anzeige auf dem Xeneon

Das Dashboard erscheint nur auf dem Xeneon, nie auf einem anderen Monitor:

- Ist er nicht angeschlossen, wartet die Autostart-Aufgabe auf ihn.
- Wird er abgezogen, schließt sich das Dashboard und kommt von selbst wieder, sobald er zurück ist.

Außerdem gilt, solange das Dashboard läuft:

- Die Windows-Taskleiste ist nur auf dem Xeneon ausgeblendet. Wieder einblenden: erst die Aufgabe „EdgeDeck Anzeige“
  beenden, dann `show-on-edge.ps1 -RestoreTaskbar` ausführen.
- Seitliches Wischen springt nicht im Browserverlauf zurück.
- Wischen vom Bildschirmrand öffnet nicht das Startmenü.

Schließen: auf das Dashboard tippen, dann Alt+F4. Es bleibt dann zu bis zum nächsten Start.

## Maussperre

Ein kleines Programm (`mouse-guard/`) sorgt dafür, dass die Maus auf den normalen Monitoren bleibt und der Zeiger beim
Antippen des Xeneon nicht dorthin springt. Während einer Berührung steht der Zeiger kurz still.

- **Ausschalten oder beenden:** über das Symbol im Infobereich der Taskleiste (Mauszeiger über einer farbigen Linie).
  Grüne Linie: aktiv. Gelb: Pause, weil Valorant läuft. Blass: aus oder nicht möglich.
- **Spiele:** Es nutzt keine Maus-Hooks, keine simulierten Eingaben und keinen Treiber. Solange Valorant läuft, gibt es
  die Maus komplett frei. Eine Freigabe von Riot gibt es dafür nicht.
- **Monitor-Anordnung:** Die übrigen Monitore müssen zusammen ein Rechteck bilden, das den Xeneon nicht überdeckt.
  Sonst bleibt die Sperre untätig, der Grund steht dann in `logs/mouse-guard.log`.
- **Selbst bauen:** `mouse-guard/build.ps1` nutzt den Compiler, der in Windows enthalten ist. Das Autostart-Skript macht
  das bei Bedarf selbst.

## Layout am Bildschirm ändern

![Bearbeitungsmodus mit Größenknöpfen und Leiste zum Speichern](docs/screenshots/layout-editor.png)

Auf den Stift in der rechten Leiste tippen:

- Widget ziehen, um es zu verschieben. Am linken oder rechten Rand halten, um es auf die Nachbarseite mitzunehmen.
- Mit den Größenknöpfen (S, K für Kompakt, M, L) zwischen den verfügbaren Größen wechseln.
- × nimmt es vom Dashboard (es läuft im Hintergrund weiter). Die gestrichelte Fläche mit + oder „+ Widget“ fügt es
  wieder hinzu.
- Die Leiste unten ändert die Seite (Name, Symbol, Reihenfolge, Löschen), legt neue Seiten an, stellt das
  Standardlayout wieder her und verwirft oder speichert die Änderungen („Fertig“).

„Fertig“ speichert die Anordnung lokal in `layout.json`. Git ignoriert die Datei. Ohne sie gilt das Standardlayout
aus `web/index.html`. Falls ein eigenes Layout aktiv ist, lässt sich „Blaue Stunde“ über Stift → „Standard“ → „Wirklich
zurücksetzen?“ → „Fertig“ wiederherstellen. Das ersetzt die bisherige Anordnung. Nicht gespeicherte Änderungen
überstehen ein Neuladen der Seite.

## Dateien

- `web/`: die Oberfläche. Änderungen lädt das Dashboard von selbst neu.
- `server/`, `modules/`: der Server und seine Module. Bei Änderungen startet der Server von selbst neu.
- `mouse-guard/`: Quellcode der Maussperre.
- `show-on-edge.ps1`: öffnet und überwacht das Dashboard auf dem Xeneon.
- `edgedeck.config.json`: Port, aktive Module und Einstellungen. Nach Änderungen `neustart.cmd` ausführen.
- `edgedeck.local.json`: optional, für persönliche Werte (siehe Einrichten). Git ignoriert diese Datei.
- `layout.json`: optionales persönliches Layout, lokal gespeichert und von Git ignoriert.
- `AGENTS.md`: Projektregeln für KI-Assistenten. `CLAUDE.md` verweist nur darauf.
- `claude-feed.json`: Meldungen von Claude für das Claude-Widget. Git ignoriert diese Datei.
- `logs/`: kleine Diagnoseprotokolle ohne Nachrichteninhalte. Das Server-Protokoll liegt in
  `%LOCALAPPDATA%\EdgeDeck\logs\server.log`.
- `docs/`: Logo und Bilder für diese Seite.
- `.github/dependabot.yml`: lässt GitHub wöchentlich nach Updates der npm-Pakete suchen.

## Sicherheit

- Der Server lauscht nur auf 127.0.0.1 und akzeptiert nur die Adressen `127.0.0.1:47800` und `localhost:47800`
  (Schutz vor DNS-Rebinding).
- Die Live-Verbindung (WebSocket) nimmt nur die Dashboard-Seite selbst an. Andere Webseiten im Browser können EdgeDeck
  nicht steuern.
- Module bieten nur fest vorgegebene Aktionen an. Das Herunterfahren des PCs muss am Bildschirm bestätigt werden und
  lässt sich abbrechen.
- Discord-Zugangsdaten und die Liste der Benachrichtigungen liegen in `%APPDATA%\edgedeck`, außerhalb des
  Projektordners.

## Hinweise

- Wetter und Luftqualität kommen von [Open-Meteo](https://open-meteo.com/) (CAMS), kostenlos für nicht kommerzielle
  Nutzung.
- EdgeDeck ist ein privates Projekt und steht in keiner Verbindung zu CORSAIR, Discord, Valve, Microsoft, Riot Games
  oder Anthropic. Die Spiele, Namen und Bilder in den Screenshots sind erfunden.

## Lizenz

EdgeDeck steht unter der [MIT-Lizenz](LICENSE).

Die Hintergrundbilder [kueste.jpg](web/kueste.jpg) und [brandung.jpg](web/brandung.jpg) wurden für EdgeDeck
mit der Bildgenerierung von OpenAI in ChatGPT erstellt und als JPEG gespeichert. Für beide Bilder gilt
ebenfalls die [MIT-Lizenz des Projekts](LICENSE), soweit daran Rechte bestehen.
