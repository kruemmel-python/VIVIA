# VIVIA – Erst erleben. Dann navigieren.

> **Prädiktive 3D-Navigation mit virtueller Probefahrt, biologischer Stressbewertung & epistemischem Erfahrungsgedächtnis (TACMR)**  
> *Powered by TATARUS · Entwickelt von [Ralf Krümmel](https://github.com/kruemmel-python)*

<p align="center">
  <img src="desktop/assets/vivia_splash.png" alt="VIVIA – Erst erleben. Dann navigieren." width="360" />
</p>

## Überblick

**VIVIA** bewertet Routen nicht nur statisch nach Kilometern, sondern **fährt mögliche Strecken vorab virtuell ab** (*Virtuelle Probefahrt*). Dabei fließen reale OpenStreetMap-/TomTom-Strecken, Live-Verkehrsdaten, Baustellen, Sperrungen, Live-Wetter (Open-Meteo), amtliche DWD-Unwetterwarnungen (BrightSky) sowie ein biologisches Stressmodell (**„Stressfreie Fahrt in %“**) und ein kontextabhängiges Erfahrungsgedächtnis (**TACMR**) ein.

## Highlights

- **Reale geografische 3D-Karte (MapLibre GL JS + Three.js):** Dunkelmodus mit 3D-Gebäuden, Hellmodus (OpenFreeMap Liberty) und Satellitenansicht (Esri World Imagery).
- **3D-Modelle auf echter Routengeometrie:** `TATARUS_AUTO.glb`, `TATARUS_BIKE.glb` und `TATARUS_PEDESTRIAN.glb`.
- **TomTom Live-Routing & Traffic (Auto):** Schnelle Autobahnrouten inkl. Live-Verzögerungen, Flow-Segmentfärbung und exaktem 24-m-Polylinien-Störungs-Matching (OSRM als automatischer Fallback ohne API-Key).
- **Anklickbare Störungssymbole (`🚧`, `⛔`, `⚠`):** Zeigen Live-Meldung, Verzögerung und direkten Sprung in die 3D-Straßenansicht.
- **Automatisches Hintergrund-Rerouting (Android Live-GPS):** Berechnet bei Routenabweichung (`> 65 m`) asynchron eine komplett neue Route direkt zum Ziel.
- **Sprachführung (TTS):** Android Neural-TTS / eSpeak NG sowie Piper Neural-TTS & Edge Natural-Stimmen auf dem Desktop.
- **3D-Straßenansicht & Street View:** Freie Umgebungsfotos (Wikimedia Commons) + direkter Sprung zu Google Street View 360°.

## Projektstruktur

- [`android/`](android/) – Vollständiges Android-Gradle-Projekt (`com.tatarus.navigator`, API 24–35)
- [`desktop/`](desktop/) – Desktop-Anwendung (Python-Server, C++20-TATARUS-Bridge, MapLibre/Three.js-Frontend)
- [`DEVELOPER_DOKUMENTATION.md`](DEVELOPER_DOKUMENTATION.md) – Ausführliche Entwickler-Dokumentation (Architektur, Bridge, Routing, Build)
- [`BENUTZERHANDBUCH.md`](BENUTZERHANDBUCH.md) – Benutzerhandbuch (Bedienung, Live-API, Fahrrad-/Fußgänger-Modus, FAQ)

## Download & Installation

Die fertige **`VIVIA.apk`** für Android sowie das komplette **`VIVIA_DEVELOPER_PACK.zip`** findest du direkt unter [**Releases**](https://github.com/kruemmel-python/VIVIA/releases).
