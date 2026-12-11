# TATARUS NAVIGATOR — Geografische 3D-Navigation & Predictive Navigation

Eigenständige geografische 3D-Navigationsanwendung auf Basis des unveränderten **TATARUS C++20 SDK**.

## Kartendatenquellen & Lizenzen

| Funktion | Datenquelle | Lizenz / Attribution |
| --- | --- | --- |
| **Helle Navigationskarte (Vektor + 3D-Gebäude)** | [OpenFreeMap Liberty](https://tiles.openfreemap.org/styles/liberty) (OpenStreetMap / OpenMapTiles) | `© OpenStreetMap contributors`, `© OpenFreeMap` (ODbL / CC-BY) |
| **Dunkle Navigationskarte + 3D-Gebäude** | [CARTO Dark Matter GL](https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json) + OpenFreeMap 3D-Gebäude-Layer | `© OpenStreetMap contributors`, `© CARTO`, `© OpenFreeMap` |
| **Satellitenansicht** | Esri World Imagery + CARTO Labels | `Tiles © Esri — Maxar, Earthstar Geographics, GIS User Community` |
| **Routing (Auto, Fahrrad, Fußgänger)** | FOSSGIS OpenStreetMap OSRM (`routing.openstreetmap.de/routed-{car,bike,foot}`) | `© OpenStreetMap contributors` (ODbL), vollständige Straßengeometrien (`overview=full&steps=true`) |
| **Geocoding (beliebige Adressen)** | OpenStreetMap Nominatim | `© OpenStreetMap contributors` (ODbL) |
| **Aktuelle Wetterdaten entlang der Strecke** | [Open-Meteo](https://open-meteo.com/) (Start, Streckenmitte, Ziel + 3h-Prognose) & [BrightSky / DWD](https://brightsky.dev/) (amtliche Wetterwarnungen) | CC-BY 4.0 / DWD Open Data |
| **Aktuelle Verkehrsdaten (optional Live)** | [TomTom Traffic Flow v4 & Incidents v5 API](https://developer.tomtom.com/) (Key lokal im Browser unter `🔑 Live-API` oder via `TOMTOM_API_KEY`) | TomTom Developer Terms; ohne Key werden Segmente im Live-Modus ehrlich **grau** (`Keine Daten`) dargestellt |

## Starten

```bat
START_TATARUS_NAVIGATOR.bat
```

Öffnet die Anwendung unter `http://127.0.0.1:8790`.
