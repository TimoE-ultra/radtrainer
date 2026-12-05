# Radtrainer

Browser-App (PWA) fürs Indoor-Training mit **Zwift Hub** (ERG-Steuerung über Bluetooth FTMS) und **Garmin HRM-Pro** (Puls).
Läuft ohne Installation und ohne Build-Schritt in Chrome/Edge (Windows, Android) und in **Bluefy** (iPhone/iPad).

## Funktionen
- Verbinden von Rollentrainer (FTMS, Fallback Cycling Power) und Brustgurt (Heart Rate Service), automatisches Wiederverbinden
- 16 fertige Trainings von 30 min bis 4 h (Regeneration, Grundlage, Tempo, Sweet Spot, Schwelle, VO2max, HIIT, Pyramide …)
- Alle Leistungen in % FTP → passen sich automatisch an die eigene FTP an
- FTP-Tests: Rampentest (75 % der besten Minute) und 20-Minuten-Test (95 %), Ergebnis mit einem Klick übernehmen
- Editor für eigene Trainings (Konstant, Rampe, Intervalle, Frei), Import/Export von Zwift-`.zwo`-Dateien
- Fahransicht: Leistung, Ziel, Puls, Kadenz, Intervall-Countdown, Profil mit Live-Linie, Signaltöne, Intensität ±5 %, ERG an/aus, Auto-Pause
- **Mini-Fenster** (Bild-im-Bild), das über anderen Programmen schwebt
- Verlauf mit NP, IF, TSS, kJ; Export als **TCX** (Strava, Garmin Connect, TrainingPeaks, intervals.icu)
- **OneDrive-Synchronisierung** (eigene Trainings, FTP, Fahrten) + manuelle Sicherung als JSON-Datei
- **Zwift Play Controller** (links + rechts): frei belegbare Tasten für schwerer/leichter, Pause, Intervall vor/zurück, ERG; Vibration als Bestätigung
- Kopplung aller Geräte direkt in der App, automatisches Wiederverbinden beim nächsten Start (Chrome/Edge)
- Demo-Modus zum Ausprobieren ohne Geräte, offlinefähig (Service Worker)

## Online
**https://timoe-ultra.github.io/radtrainer/** – in Chrome/Edge (Windows, Android) oder Bluefy (iPhone/iPad) öffnen.
Jeder `git push` auf `main` aktualisiert die Seite nach ca. 1 Minute.

## Lokal starten
```powershell
.\serve.ps1
```
Dann <http://localhost:8080> in Chrome oder Edge öffnen. (Web Bluetooth funktioniert auf `localhost` auch ohne HTTPS.)

Für Tablet/Smartphone muss die App über **HTTPS** erreichbar sein – z. B. kostenlos über GitHub Pages (Repository anlegen, pushen, Pages aktivieren).

## OneDrive einrichten (einmalig, ca. 5 Minuten)
1. <https://entra.microsoft.com> → *App-Registrierungen* → *Neue Registrierung*
2. Name: `Radtrainer`, Kontotypen: *Konten in einem beliebigen Organisationsverzeichnis und persönliche Microsoft-Konten*
3. Umleitungs-URI: Plattform **Single-Page-Anwendung (SPA)**, URI = die Adresse der App (wird in den Einstellungen der App angezeigt, `https://timoe-ultra.github.io/radtrainer/`; zum Testen zusätzlich `http://localhost:8080/`)
4. *API-Berechtigungen* → Microsoft Graph → delegiert → `Files.ReadWrite.AppFolder` (und `offline_access`)
5. Die **Anwendungs-ID (Client-ID)** in der App unter *Einstellungen → OneDrive* eintragen und anmelden.

Die Daten liegen dann in OneDrive unter `Apps/Radtrainer/radtrainer-data.json`. Sekundengenaue Fahrtdaten bleiben auf dem Gerät, auf dem gefahren wurde (TCX-Export dort); synchronisiert werden die Zusammenfassungen.

## Aufbau
| Datei | Inhalt |
|---|---|
| `js/ble.js` | Bluetooth: FTMS/Cycling Power/Heart Rate, Demo-Geräte |
| `js/zwiftplay.js` | Zwift Play Controller (Protokoll nach makinolo.com / OpenBikeControl) |
| `js/devices.js` | Geräteverwaltung, Live-Werte |
| `js/workouts.js` | Trainingsbibliothek, Zonen, .zwo |
| `js/player.js` | Trainingsablauf, ERG-Befehle, Auswertung, FTP-Tests |
| `js/app.js` | Oberfläche & Navigation |
| `js/pip.js` | Mini-Fenster |
| `js/sync.js` | OneDrive (Microsoft Graph, PKCE) |
| `js/storage.js` | localStorage + IndexedDB |
| `js/export.js` | TCX-Export |
