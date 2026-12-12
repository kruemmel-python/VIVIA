# VIVIA (Powered by TATARUS) – Entwickler-Dokumentation (Android)

> **Anwendung:** VIVIA · *Erst erleben. Dann navigieren.*  
> **Entwickler:** Ralf Krümmel ([github.com/kruemmel-python](https://github.com/kruemmel-python))  
> **Plattform:** Android (API 24–35, Gradle 8.13, JDK 17)  
> **Paketname:** `com.tatarus.navigator`  
> **Kernprinzip:** Prädiktive 3D-Navigation mit virtueller Probefahrt, biologischer Stressbewertung und epistemischem Erfahrungsgedächtnis (TACMR)

---

## 1. Systemarchitektur im Überblick

Die Android-App kombiniert eine schlanke native Java-Hülle (`MainActivity.java`) mit einer hardwarebeschleunigten 3D-Karten- und Simulationsschicht (MapLibre GL JS + Three.js) im Android WebView. Sämtliche Netzwerkabfragen, GPS-Standortdaten und Sprachausgaben werden über eine asynchrone native Bridge (`window.AndroidTatarus`) abgewickelt, sodass die Benutzeroberfläche auch während laufender Routen- und Verkehrsberechnungen konstant flüssig (60 fps) bleibt.

```mermaid
flowchart TD
    UI["WebView Frontend\n(index.html · mobile.css · mobile_app.js)"]
    MAP["3D-Kartenengine\n(nav_map.js: MapLibre GL JS + Three.js GLB)"]
    ENG["TATARUS Navigations- & Kognitionsengine\n(tatarus_engine.js: Routing · Verkehr · Wetter · Stress · TACMR)"]
    BRIDGE["Native Java-JS Bridge\n(MainActivity.java -> window.AndroidTatarus)"]
    NET["4-Thread Async HTTP Pool\n(TomTom · OSRM · Nominatim · Open-Meteo · BrightSky · Wikimedia)"]
    GPS["Android LocationManager\n(GPS + Network Provider)"]
    TTS["Android TextToSpeech API\n(Google Neural TTS / eSpeak NG)"]

    UI --> MAP
    UI --> ENG
    ENG --> BRIDGE
    UI --> BRIDGE
    BRIDGE --> NET
    BRIDGE --> GPS
    BRIDGE --> TTS
```

---

## 2. Projektstruktur

```text
tatarus_navigator_android/
├── build.gradle                              # Root Gradle-Konfiguration
├── settings.gradle                           # Modul-Definition (:app)
├── DEVELOPER_DOKUMENTATION.md                # Diese Entwickler-Dokumentation
├── BENUTZERHANDBUCH.md                       # Endanwender-Handbuch
└── app/
    ├── build.gradle                          # App-Konfiguration (compileSdk 35, minSdk 24, targetSdk 35)
    └── src/main/
        ├── AndroidManifest.xml               # Berechtigungen (INTERNET, FINE/COARSE_LOCATION)
        ├── java/com/tatarus/navigator/
        │   └── MainActivity.java             # WebView-Host, Async HTTP, GPS, TTS, Intent-Handler
        ├── res/
        │   ├── drawable/                     # VIVIA V-Kompass App-Icon & Splash-Ressourcen
        │   └── values/                       # App-Name ("VIVIA"), dunkles Vollbild-Theme
        └── assets/www/
            ├── index.html                    # Mobile UI (Splash, Suchleiste, Routen-Sheet, Nav-HUD, Modals)
            ├── mobile.css                    # Dunkles Glassmorphism-Layout & Touch-Optimierung
            ├── mobile_app.js                 # App-State, Flow-Steuerung, Live-GPS, Rerouting, TTS-Sync
            ├── nav_map.js                    # MapLibre GL JS + Three.js 3D-Modelle + Störungs-Popups
            ├── tatarus_engine.js             # Routing, Live-Verkehr, Wetter, Stressmodell, TACMR
            ├── assets/
            │   └── vivia_splash.png          # VIVIA Startbild
            └── tatarus_models/
                ├── TATARUS_AUTO.glb          # 3D-Fahrzeugmodell
                ├── TATARUS_BIKE.glb          # 3D-Fahrradmodell
                └── TATARUS_PEDESTRIAN.glb    # 3D-Fußgängermodell
```

---

## 3. Native Java-Schicht (`MainActivity.java`)

`MainActivity.java` stellt die JavaScript-Schnittstelle `window.AndroidTatarus` bereit und löst vier kritische Android-Anforderungen:

### 3.1 Nicht-blockierender Async-HTTP-Pool (`httpGetAsync`)
- **Hintergrund:** WebView-`fetch()` unterliegt CORS-Einschränkungen und blockiert bei synchronen JNI-Aufrufen den UI-Thread.
- **Implementierung:** Ein `ExecutorService` mit 4 Hintergrund-Threads führt `HttpsURLConnection`-Anfragen mit nativem Android-Zertifikatsspeicher (vertraut u. a. TomTom `IdenTrust/HydrantID`) aus.
- **Callback-Protokoll:** `tatarus_engine.js` registriert eine Request-ID (`window.__androidHttpCallbacks[id]`). Nach Abschluss ruft Java via `webView.post(() -> evaluateJavascript(...))` das Ergebnis asynchron zurück.

### 3.2 Reales GPS-Tracking (`LocationManager`)
- Abonniert `GPS_PROVIDER` und `NETWORK_PROVIDER` nach Laufzeit-Berechtigungsprüfung (`ACCESS_FINE_LOCATION`).
- Übermittelt Standort, Geschwindigkeit (`km/h`) und Kurs (`bearing`) per `window.__onAndroidGps(lat, lon, speedKmh, bearing)` an `mobile_app.js`.
- `getLastGpsJson()` liefert den zuletzt bekannten Fix sofort; `requestFreshLocation()` fordert beim Antippen des Standort-Buttons (`◎`) einen frischen GPS-Fix an.

### 3.3 Native Sprachausgabe & eSpeak NG (`TextToSpeech`)
- Unterstützt sowohl die installierte System-/Google-Neural-TTS-Engine als auch **eSpeak NG für Android**.
- Methoden:
  - `getTtsEnginesJson()` – listet alle auf dem Gerät installierten TTS-Engines (inkl. `isEspeak`-Erkennung).
  - `getTtsVoicesJson()` – listet verfügbare Stimmen der aktiven Engine (deutsche Stimmen priorisiert).
  - `setTtsConfig(enginePkg, voiceName, rate, pitch)` – wechselt Engine/Stimme/Geschwindigkeit/Tonhöhe zur Laufzeit.
  - `speak(text)` – gibt normalisierten Text (`VIVIA` → `Vivia`, `TATARUS` → `Tatarus`, damit Akronyme nicht buchstabiert werden) über `QUEUE_FLUSH` aus.

### 3.4 Externer Intent-Handler & Keep-Screen-On
- `shouldOverrideUrlLoading()` fängt `intent://`, `geo:`, `https://www.google.com/maps/...` ab und öffnet sie per `Intent.ACTION_VIEW` in der nativen Google-Maps-/Browser-App. Dadurch bleibt der WebView-Verlauf sauber und der Nutzer kann bei Street View 360° jederzeit problemlos per Zurück-Taste zu VIVIA zurückkehren.
- `setKeepScreenOn(boolean)` verhindert während aktiver Navigation das Abschalten des Displays (`FLAG_KEEP_SCREEN_ON`).

---

## 4. 3D-Kartenengine & Fahrzeugdarstellung (`nav_map.js`)

`nav_map.js` ist zwischen Desktop und Android **100 % identisch** (Single Source of Truth):

- **Kartenmodi:**
  - `dark`: CARTO Dark Matter + OpenFreeMap 3D-Gebäude (`fill-extrusion` ab Zoom 13).
  - `light`: OpenFreeMap Liberty (inkl. nativer 3D-Gebäude).
  - `satellite`: Esri World Imagery + Esri Transportation & Places Referenz-Layer.
- **3D-GLB-Integration (Three.js `CustomLayerInterface`):**
  - Lädt `TATARUS_AUTO.glb`, `TATARUS_BIKE.glb`, `TATARUS_PEDESTRIAN.glb`.
  - Da die Roh-GLBs ohne `NORMAL`-Attribute und Materialien vorliegen, berechnet `nav_map.js` Vertex-Normalen (`computeVertexNormals()`), weist bauteilspezifische PBR-Materialien zu und beleuchtet mit Ambient-, Hemisphere- und Directional-Lights.
  - **Koordinatensystem:** Die Modelle liegen im glTF-Raum als **Y-up, +Z-forward** vor. Die Mercator-Transformationsmatrix verwendet `Float64`-Arithmetik (`rotX(+PI/2) * rotZ(atan2(dx, dy))`), um präzise Ausrichtung ohne Kopfstehen, Schweben oder Jitter zu gewährleisten.
- **Kameramodi:** `2d`, `3d`, `follow` (Verfolgungskamera mit automatischer Fahrtrichtungsausrichtung, gedrosselt auf 250 ms), `free`, `overview`.
- **Interaktive Marker & Popups:**
  - Kartenklick öffnet das Kontextmenü (`Als Start`, `Als Ziel`, `3D-Ansicht`).
  - Störungssymbole (`🚧`, `⛔`, `⚠`) blockieren per `ev.stopPropagation()` das Kartenklick-Event und öffnen `showIncidentPopup(inc, route)` mit Kategorie, Live-Meldung, Verzögerung, Quelle und Direkt-Button zur 3D-Ansicht.

---

## 5. Routing, Live-Verkehr, Wetter & TATARUS-Engine (`tatarus_engine.js`)

### 5.1 Zweistufiges Routing (TomTom Primär + OSRM Fallback)
1. **TomTom Routing API v1 (`fetchTomTomRoutes`):**
   - Wird automatisch verwendet, sobald ein TomTom API-Key konfiguriert ist.
   - Endpunkt: `https://api.tomtom.com/routing/1/calculateRoute/{lat1},{lon1}:{lat2},{lon2}/json`
   - Parameter für **Auto:** `travelMode=car&traffic=true&routeType=fastest&maxAlternatives=2&instructionsType=text&language=de-DE&computeTravelTimeFor=all`
   - Vorteil: Findet echte, verkehrsoptimierte Autobahnrouten (z. B. A14), umfährt Vollsperrungen automatisch und liefert präzise Live-Fahrzeiten (`travelTimeInSeconds`).
2. **OSRM Fallback (`routing.openstreetmap.de`):**
   - Wird genutzt, wenn kein TomTom-Key hinterlegt ist oder TomTom nicht erreichbar ist (`routed-car`, `routed-bike`, `routed-foot`).

### 5.2 Warum Fahrrad und Fußgänger KEINE TomTom Live-Verkehrsdaten nutzen

Dies ist eine bewusste **architektonische und fachliche Entscheidung** (keine Einschränkung durch Fehler):

1. **API-Spezifikation von TomTom:** Der Parameter `traffic=true` in der TomTom Routing API sowie die **Traffic Flow v4** und **Traffic Incidents v5** Endpunkte basieren ausschließlich auf Floating-Car-Data (FCD) von Kraftfahrzeugen auf Fahrbahnen. Bei `travelMode=pedestrian` führt `traffic=true` sogar zu verfälschten Fahrzeiten (Kraftfahrzeug-/Schnelllauf-Fallbacks statt Gehtempo). Daher setzt VIVIA für `bike` und `pedestrian` explizit `traffic=false` (und `routeType=shortest` für Fußgänger).
2. **Verkehrsphysikalische Unabhängigkeit:** Ein 5 km langer Autobahnstau oder stockender Berufsverkehr auf der B2 verlangsamt weder einen Fußgänger auf dem Gehweg noch einen Radfahrer auf einem baulich getrennten Radweg. Würden Kfz-Staugeschwindigkeiten auf Rad-/Fußrouten übertragen, entstünden unsinnige Verzögerungen und falsche Stresswerte.
3. **Realistische Bewegungsmodelle:**
   - **Fußgänger:** Kalibriert auf realistische urbane Gehgeschwindigkeit von **4,5 km/h** (~13,3 min/km inkl. Ampeln und Querungen, vergleichbar mit Google Maps).
   - **Fahrrad:** Kalibriert auf realistische Alltagsgeschwindigkeit von **10–17,5 km/h** inkl. Kreuzungen.
4. **Was bei Fahrrad & Fußgänger weiterhin live einfließt:**
   - **Live-Wetter (Open-Meteo):** Niederschlag, Wind und Sichtweite entlang der Strecke beeinflussen Fahrzeit und TATARUS-Stresslevel direkt (Regen/Sturm belasten Radfahrer und Fußgänger real!).
   - **Amtliche DWD-Unwetterwarnungen (BrightSky):** Werden aktiv im Briefing und Stressmodell berücksichtigt.

### 5.3 Präzises On-Route Störungs-Matching (`pointToPolylineMeters`)
- TomTom Incidents v5 wird in Korridor-Kacheln (`<= 2.100 km²`, unterhalb des 10.000-km²-API-Limits) in parallelen 4er-Batches abgerufen.
- **Exakter senkrechter Abstand zur Routen-Polylinie:**
  - Punkt-Störungen: nur gematcht bei Abstand **`<= 20 m`** zur Fahrstrecke.
  - Linien-Störungen (`LineString`): Mittelpunkt **`<= 24 m`** UND mindestens 2 von 3 Punkten (Anfang/Mitte/Ende) **`<= 28 m`**.
  - **Effekt:** Gesperrte Nebenstraßen oder Baustellen in Nachbarorten (auch nur 30–300 m neben der Hauptstraße) werden zuverlässig verworfen.
- **Keine Doppelzählung:** Bei TomTom-Live-Routing (`fromTomTom: true`) ist die reale Stauverzögerung bereits in `travelTimeInSeconds` enthalten; es werden keine Phantom-Minuten auf grüne Abschnitte aufaddiert.

### 5.4 Zeitabhängige Simulation, biologischer Stress & TACMR
- **Zeitabhängige Streckenberechnung:**
  $$t_{i+1} = t_i + \frac{L_i}{v_i(t_i)} + d_i(t_i)$$
- **Biologisches Stressmodell (`stress_free_pct`, `stress_level_pct`, `heart_rate_bpm`):**
  - Berechnet das erwartete Stressempfinden aus realen Faktoren: Baustellen (`roadworks`), Sperrungen (`closure`), Stau/stockender Verkehr (`flowRatio`), Wetter/Niederschlag und DWD-Warnungen.
- **TACMR (Epistemisches Gedächtnis):**
  - Speichert abgeschlossene Fahrten kontextabhängig (Korridor, Wochentag, Uhrzeit, Wetter) in `localStorage` (`tatarus_tacmr_v1`) und bewertet die Zuverlässigkeit früherer Erfahrungen (`VALID_APPLICABLE`, `INSUFFICIENTLY_VERIFIED`, `VALID_SUSPENDED`).

---

## 6. Aktive Navigation, Sprach-Sync & Hintergrund-Rerouting (`mobile_app.js`)

- **Manöver-Timeline (`buildManeuverTimeline`):** Ordnet jedem Abbiegehinweis die exakte Routendistanz in Metern zu. Sprachansagen erfolgen exakt vor der Kreuzung (`240 m` Vorankündigung, `<= 55 m` „Jetzt…“).
- **Adaptives Demo-Tempo:** Im Simulationsmodus fährt das 3D-Fahrzeug auf geraden Abschnitten beschleunigt bis ~220 m vor den nächsten Hinweis und wechselt im Ansagebereich (`<= 260 m`) auf Echtzeitgeschwindigkeit, damit Stimme und Fahrzeugposition exakt übereinstimmen.
- **Automatisches Hintergrund-Rerouting (`triggerOffRouteReroute`):**
  - Misst bei echtem GPS den metrischen Abstand (`metricDistMeters`) zur aktiven Route.
  - Bei Abweichung **`> 65 m`** über **2 aufeinanderfolgende GPS-Signale** (und `> 80 m` vom Ziel, Cooldown `12 s`) startet asynchron `runTatarusPreSimulation({ originCoord, destCoord, fastReroute: true })`.
  - Berechnet eine **komplett neue Route direkt vom aktuellen Standort zum Ziel** (kein Zurückführen zur alten Route) und schaltet Karte, Abbiegehinweise und ETA nahtlos um.
  - Automatische Zielerkennung bei `<= 35 m` Restabstand inkl. TACMR-Speicherung.

---

## 7. Build, Deployment & Lizenzen

### Build-Befehle (Windows PowerShell)
```powershell
$env:JAVA_HOME = "C:\Program Files\Eclipse Adoptium\jdk-17.0.18.8-hotspot"
$env:ANDROID_HOME = "C:\Users\ralfk\AppData\Local\Android\Sdk"
cd f:\TATARUS_SDK_NERVUS\tatarus_navigator_android
gradle assembleDebug --no-daemon
```
- Ausgabedatei: `app\build\outputs\apk\debug\VIVIA.apk`

### Installation per ADB
```powershell
adb install -r app\build\outputs\apk\debug\VIVIA.apk
adb shell monkey -p com.tatarus.navigator -c android.intent.category.LAUNCHER 1
```

### Verwendete Datenquellen & Attribution
| Dienst | Verwendung | Hinweis / Lizenz |
|---|---|---|
| **OpenStreetMap / OpenFreeMap / CARTO** | Kartenkacheln, 3D-Gebäude, Nominatim-Suche | © OpenStreetMap contributors (ODbL) |
| **Esri World Imagery** | Satellitenansicht | Esri / Maxar / Earthstar Geographics |
| **TomTom Routing & Traffic API** | Live-Routing (Auto), Flow v4, Incidents v5 | Eigener API-Key erforderlich |
| **OSRM (`routing.openstreetmap.de`)** | Routing-Fallback (Auto, Fahrrad, Fußgänger) | OpenStreetMap FOSSGIS |
| **Open-Meteo & BrightSky (DWD)** | Live-Wetter & amtliche Unwetterwarnungen | Kostenlos / CC-BY / DWD Open Data |
| **Wikimedia Commons** | Freie Umgebungsfotos (Street View) | CC-BY-SA / Public Domain |


---

## 8. Neu in v1.1.0 – Erweiterte Alltag- & Prospektions-Funktionen

1. **Interaktive POI-Geschäftsinfos (`_detectPoiAtPoint`, `fetchPoiDetails`):**
   - Klick/Tipp auf beliebige Kartensymbole (Geschäfte, Cafés, Packstationen, Bahnhöfe) lädt über **Nominatim `extratags=1`** (plus TomTom POI Search v2 Fallback) Öffnungszeiten, Adresse, Etage, Telefon, Website und Barrierefreiheit nach.
2. **Favoriten & Zuhause/Arbeit (`vivia_favorites_v1`):**
   - 1-Tap-Schnellstart für *Zuhause*, *Arbeit* und gemerkte Orte (`⭐ Merken` direkt aus dem POI-/Karten-Popup), verwaltbar im Menü-Tab `⭐ Favoriten`.
3. **Umkreis-Schnellsuche (`searchNearbyCategory`):**
   - Kategorien `⛽ Tanken`, `⚡ Laden`, `🅿️ Parken`, `☕ Pause`, `💊 Apotheke` über TomTom POI Search v2 + Nominatim-Fallback mit Kartenmarkern (`setNearbyMarkers`), Öffnungszeiten, Distanz und Direkt-Buttons (`Ziel`, `+ Stopp`).
4. **Multi-Stopp-Zwischenstopps (`waypoints`):**
   - Native Unterstützung mehrerer Wegpunkte in `fetchTomTomRoutes` (`lat1,lon1:wp1:dest`), OSRM (`lon1,lat1;wp1;dest`) und Desktop `data_providers.py`, inkl. nummerierter orangefarbener Wegpunkt-Marker (`setWaypointMarkers`).
5. **„Beste Abfahrtszeit“-Prospektion (`evaluateDepartureOptions`):**
   - Vergleicht automatisch **Jetzt**, **+15 min**, **+30 min** und **+60 min** auf Basis der Berufsverkehrs- und Wetterkurve sowie des TATARUS-Stressmodells inkl. Sprach-Empfehlung.
6. **Live-Tempolimit & 500-m-Gefahrenvorwarnung (`buildIncidentTimeline`, `updateSpeedLimitAndHazardHud`):**
   - Rundes deutsches Tempolimit-Zeichen im Navigations-HUD (pulsiert bei Überschreitung > 5 km/h) plus akustische & visuelle Vorwarnung 500 m vor Baustellen/Sperrungen/Staus.
7. **Mein VIVIA-Fahrtenbuch (`tacmr.recordTrip`, `vivia_trip_log_v1`):**
   - Persistente Übersicht im Menü-Tab `📊 Fahrtenbuch` über gelernte TACMR-Korridore, Fahrtenzahl, Prognose-Genauigkeit (%) und durchschnittliche Stressfreiheit.


---

## 9. Neu in v1.2.0 – VIVIA P2P Konvoi-Modus (`convoy_p2p.js`)

- **Direkte Smartphone-zu-Smartphone-Verbindung (WebRTC DataChannel):** Über `PeerJS` + öffentliche STUN-Server (`stun.l.google.com:19302`) mit DTLS-Ende-zu-Ende-Verschlüsselung und automatischem Reconnect nach Funklöchern.
- **Sitzungscode & QR-Code:** 6-stelliger Sitzungscode (`generateSessionCode`), Inline-SVG-QR-Code (`generateConvoyQrSvg`), freiwilliger Beitritt, 1-Tap-Verlassen, keine dauerhafte Standortüberwachung.
- **Gemeinsame Live-Karte & Funkloch-Kennzeichnung (`setConvoyMarkers`):** Zeigt jedes Fahrzeug mit Tempo, Richtung, Routenabstand, zeitlichem Abstand und Verbindungsstatus (`Live` / `Verzögert >15s` / `Funkloch >45s` halbtransparent).
- **Trennungserkennung & TATARUS-Wiedervereinigung (`simulateReunificationMeetpoints`):** Erkennt Abstandstrennung (`>500 m` / `>45 s`) und Routenabweichung (`offRoute`), meldet per TTS und simuliert legal erreichbare Treffpunkte (Parkplatz, Tankstelle, Raststätte) inkl. Wartezeit-Vergleichstabelle.
- **6 Schnellnachrichten & Gemeinsame Zwischenstopps:** `⛽`, `☕`, `🚻`, `🛞` (Panne mit Notfall-Markierung), `👍`, `📍` mit TTS-Vorlesefunktion sowie nicht-blockierende Zwischenstopp-Vorschläge (`[Übernehmen]` / `[Ignorieren]`).
