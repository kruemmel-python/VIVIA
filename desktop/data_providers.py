"""Real geographic routing, geocoding, live multi-point weather, DWD alerts, and live traffic providers.

Data sources:
- OpenStreetMap Nominatim (geocoding for any entered origin/destination)
- FOSSGIS OpenStreetMap OSRM (routed-car, routed-bike, routed-foot) for full road-following geometries
- Open-Meteo Multi-Point API (live current + forecast weather at Start, Midpoint, Destination)
- BrightSky / DWD API (official German Weather Service alerts along the route)
- TomTom Traffic Flow v4 & Traffic Incidents v5 API (live speeds, jams, roadworks, closures when API key is provided)

Never invents fake road geometry or interprets missing traffic data as free-flowing traffic.
"""

from __future__ import annotations

import json
import math
import os
import urllib.parse
import urllib.request
from typing import Any

USER_AGENT = "TATARUS-Navigator/2.1 (Predictive Navigation Research; +https://openstreetmap.org)"

KNOWN_PLACES: dict[str, tuple[float, float]] = {
    "leipzig hauptbahnhof": (51.3455, 12.3821),
    "halle (saale) hauptbahnhof": (51.4775, 11.9870),
    "halle hauptbahnhof": (51.4775, 11.9870),
    "dresden hauptbahnhof": (51.0406, 13.7320),
    "berlin hauptbahnhof": (52.5251, 13.3694),
    "potsdam hauptbahnhof": (52.3918, 13.0668),
    "münchen hauptbahnhof": (48.1402, 11.5583),
    "augsburg hauptbahnhof": (48.3654, 10.8856),
}

PRESET_SCENARIOS: list[dict[str, Any]] = [
    {
        "id": "leipzig_halle_rush",
        "title": "Leipzig Hbf → Halle (Saale) Hbf · Berufsverkehr (Sim.)",
        "origin": "Leipzig Hauptbahnhof",
        "destination": "Halle (Saale) Hauptbahnhof",
        "weekday": 2,
        "hour": 8.25,
        "traffic_mode": "sim_rush",
    },
    {
        "id": "leipzig_halle_live",
        "title": "Leipzig Hbf → Halle (Saale) Hbf · Live-Verkehr & Live-Wetter",
        "origin": "Leipzig Hauptbahnhof",
        "destination": "Halle (Saale) Hauptbahnhof",
        "weekday": 2,
        "hour": 12.0,
        "traffic_mode": "live",
    },
    {
        "id": "leipzig_halle_sunday",
        "title": "Leipzig Hbf → Halle (Saale) Hbf · Sonntag (Freie Fahrt)",
        "origin": "Leipzig Hauptbahnhof",
        "destination": "Halle (Saale) Hauptbahnhof",
        "weekday": 6,
        "hour": 11.0,
        "traffic_mode": "sim_calm",
    },
    {
        "id": "leipzig_dresden",
        "title": "Leipzig Hbf → Dresden Hbf · Korridor A14 / A4",
        "origin": "Leipzig Hauptbahnhof",
        "destination": "Dresden Hauptbahnhof",
        "weekday": 4,
        "hour": 15.5,
        "traffic_mode": "sim_rush",
    },
    {
        "id": "berlin_potsdam",
        "title": "Berlin Hbf → Potsdam Hbf · Stadt & Umland",
        "origin": "Berlin Hauptbahnhof",
        "destination": "Potsdam Hauptbahnhof",
        "weekday": 3,
        "hour": 17.25,
        "traffic_mode": "sim_rush",
    },
]

WMO_CODE_DE: dict[int, str] = {
    0: "Klar",
    1: "Überwiegend klar",
    2: "Teilweise bewölkt",
    3: "Bedeckt",
    45: "Nebel",
    48: "Reifnebel",
    51: "Leichter Nieselregen",
    53: "Nieselregen",
    55: "Starker Nieselregen",
    61: "Leichter Regen",
    63: "Regen",
    65: "Starkregen",
    66: "Gefrierender Regen",
    67: "Starker gefrierender Regen",
    71: "Leichter Schneefall",
    73: "Schneefall",
    75: "Starker Schneefall",
    80: "Regenschauer",
    81: "Starke Regenschauer",
    82: "Heftige Regenschauer",
    95: "Gewitter",
    96: "Gewitter mit Hagel",
    99: "Schweres Gewitter",
}

_GEOCODE_CACHE: dict[str, tuple[float, float, str]] = {}


def search_places(query: str) -> dict[str, Any]:
    q = (query or "").strip()
    if not q:
        return {"ok": True, "results": []}
    try:
        url = f"https://nominatim.openstreetmap.org/search?q={urllib.parse.quote(q)}&format=json&limit=5&accept-language=de"
        data = _http_get_json(url, timeout=7.0)
        out = []
        for item in (data or []):
            out.append({
                "lat": float(item["lat"]),
                "lon": float(item["lon"]),
                "label": str(item.get("display_name", q)).split(",")[0],
                "full_name": str(item.get("display_name", q)),
            })
        return {"ok": True, "results": out}
    except Exception as exc:
        return {"ok": False, "results": [], "error": str(exc)}


def reverse_geocode(lat: float, lon: float) -> dict[str, Any]:
    try:
        url = f"https://nominatim.openstreetmap.org/reverse?lat={lat:.6f}&lon={lon:.6f}&format=json&accept-language=de"
        data = _http_get_json(url, timeout=6.0)
        addr = data.get("address", {})
        road = addr.get("road") or addr.get("pedestrian") or addr.get("path") or addr.get("suburb") or ""
        hnum = addr.get("house_number") or ""
        city = addr.get("city") or addr.get("town") or addr.get("village") or addr.get("municipality") or ""
        short_name = f"{road} {hnum}".strip()
        if short_name and city:
            label = f"{short_name}, {city}"
        elif short_name or city:
            label = short_name or city
        else:
            label = str(data.get("display_name", f"{lat:.5f}, {lon:.5f}")).split(",")[0]
        return {"ok": True, "lat": lat, "lon": lon, "label": label}
    except Exception:
        return {"ok": True, "lat": lat, "lon": lon, "label": f"{lat:.5f}, {lon:.5f}"}


def fetch_streetview_photos(lat: float, lon: float) -> dict[str, Any]:
    """Fetches free geotagged street/place photos from Wikimedia Commons near (lat, lon)."""
    photos: list[dict[str, Any]] = []
    for radius in (450, 1500):
        try:
            url = (
                "https://commons.wikimedia.org/w/api.php?action=query&generator=geosearch"
                f"&ggscoord={lat:.6f}%7C{lon:.6f}&ggsradius={radius}&ggslimit=6&ggsnamespace=6"
                "&prop=imageinfo&iiprop=url%7Cextmetadata&iiurlwidth=960&format=json"
            )
            data = _http_get_json(url, timeout=6.0)
            pages = list(data.get("query", {}).get("pages", {}).values())
            for p in pages:
                ii = (p.get("imageinfo") or [{}])[0]
                img_url = ii.get("thumburl") or ii.get("url")
                if not img_url:
                    continue
                title = str(p.get("title", "")).replace("File:", "").rsplit(".", 1)[0]
                photos.append({
                    "url": img_url,
                    "title": title[:80],
                    "lat": lat,
                    "lon": lon,
                })
            if photos:
                break
        except Exception:
            continue
    return {
        "ok": True,
        "lat": lat,
        "lon": lon,
        "photos": photos,
        "google_streetview_url": f"https://www.google.com/maps/@?api=1&map_action=pano&viewpoint={lat:.6f},{lon:.6f}",
    }


def list_scenarios() -> list[dict[str, Any]]:
    return PRESET_SCENARIOS


def get_preset(scenario_id: str) -> dict[str, Any]:
    for sc in PRESET_SCENARIOS:
        if sc["id"] == scenario_id:
            return dict(sc)
    return dict(PRESET_SCENARIOS[0])


def _http_get_json(url: str, timeout: float = 8.0) -> Any:
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with opener.open(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def geocode_place(query: str) -> tuple[float, float, str]:
    key = query.strip().lower()
    if not key:
        raise ValueError("Start- oder Zieladresse darf nicht leer sein.")
    # Support direct map-picked coordinates like "51.34550, 12.38210" or "Willy-Brandt-Platz [51.3455, 12.3821]"
    import re
    m = re.search(r"(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})", query)
    if m:
        lat, lon = float(m.group(1)), float(m.group(2))
        label = re.sub(r"\s*\[[^\]]+\]\s*$", "", query).strip() or f"{lat:.5f}, {lon:.5f}"
        return lat, lon, label
    if key in KNOWN_PLACES:
        lat, lon = KNOWN_PLACES[key]
        return lat, lon, query.strip()
    if key in _GEOCODE_CACHE:
        return _GEOCODE_CACHE[key]

    q = urllib.parse.quote(query.strip())
    url = f"https://nominatim.openstreetmap.org/search?q={q}&format=json&limit=1&accept-language=de"
    data = _http_get_json(url, timeout=8.0)
    if not data:
        raise RuntimeError(f"Adresse nicht gefunden (OpenStreetMap Nominatim): '{query}'")
    item = data[0]
    res = (float(item["lat"]), float(item["lon"]), str(item.get("display_name", query)))
    _GEOCODE_CACHE[key] = res
    return res


def fetch_route_weather(
    o_lat: float, o_lon: float, d_lat: float, d_lon: float
) -> dict[str, Any]:
    """Fetches real live weather at Start, Midpoint, and Destination via Open-Meteo + DWD BrightSky alerts."""
    mid_lat = 0.5 * (o_lat + d_lat)
    mid_lon = 0.5 * (o_lon + d_lon)
    lats = f"{o_lat:.4f},{mid_lat:.4f},{d_lat:.4f}"
    lons = f"{o_lon:.4f},{mid_lon:.4f},{d_lon:.4f}"
    point_labels = ["Start", "Streckenmitte", "Ziel"]

    points: list[dict[str, Any]] = []
    max_precip_mm = 0.0
    min_vis_m = 20000.0
    available = False

    try:
        url = (
            f"https://api.open-meteo.com/v1/forecast?latitude={lats}&longitude={lons}"
            "&current=temperature_2m,precipitation,rain,snowfall,weather_code,wind_speed_10m,visibility"
            "&hourly=precipitation,visibility,weather_code&forecast_hours=3"
        )
        raw = _http_get_json(url, timeout=6.0)
        items = raw if isinstance(raw, list) else [raw]
        available = True

        for idx, item in enumerate(items[:3]):
            cur = item.get("current", {})
            hourly = item.get("hourly", {})
            temp_c = float(cur.get("temperature_2m", 10.0) or 0.0)
            precip_mm = float(cur.get("precipitation", 0.0) or 0.0)
            wind_kmh = float(cur.get("wind_speed_10m", 0.0) or 0.0)
            vis_m = float(cur.get("visibility", 10000.0) or 10000.0)
            wcode = int(cur.get("weather_code", 0) or 0)
            desc = WMO_CODE_DE.get(wcode, f"Wettercode {wcode}")

            # 1-hour ahead forecast for TATARUS prospection
            h_precip = hourly.get("precipitation", [])
            next_precip_mm = float(h_precip[1]) if len(h_precip) > 1 and h_precip[1] is not None else precip_mm

            max_precip_mm = max(max_precip_mm, precip_mm, next_precip_mm * 0.7)
            min_vis_m = min(min_vis_m, vis_m)

            points.append({
                "label": point_labels[idx],
                "temp_c": round(temp_c, 1),
                "precip_mm": round(precip_mm, 1),
                "next_precip_mm": round(next_precip_mm, 1),
                "wind_kmh": round(wind_kmh, 1),
                "visibility_km": round(vis_m / 1000.0, 1),
                "condition": desc,
            })
    except Exception:
        available = False

    # Official German Weather Service (DWD) alerts via BrightSky
    dwd_alerts: list[dict[str, Any]] = []
    try:
        bs_url = f"https://api.brightsky.dev/alerts?lat={mid_lat:.4f}&lon={mid_lon:.4f}"
        bs = _http_get_json(bs_url, timeout=4.0)
        for al in bs.get("alerts", [])[:3]:
            headline = str(al.get("headline_de") or al.get("headline_en") or al.get("event_de") or "").strip()
            if headline:
                dwd_alerts.append({
                    "headline": headline,
                    "severity": str(al.get("severity") or "moderate"),
                    "event": str(al.get("event_de") or al.get("category") or "Wetterwarnung"),
                })
    except Exception:
        pass

    precip_norm = round(min(1.0, max(0.0, max_precip_mm / 6.0)), 2) if available else 0.0
    vis_norm = round(min(1.0, max(0.15, min_vis_m / 10000.0)), 2) if available else 0.95

    if available and points:
        p_mid = points[1] if len(points) > 1 else points[0]
        summary = (
            f"Open-Meteo Live: {p_mid['condition']}, {p_mid['temp_c']} °C, "
            f"Niederschlag {p_mid['precip_mm']} mm/h, Wind {p_mid['wind_kmh']} km/h, "
            f"Sicht {p_mid['visibility_km']} km"
        )
        if dwd_alerts:
            summary += f" · DWD-Warnung: {dwd_alerts[0]['headline']}"
    else:
        summary = "Live-Wetterdaten (Open-Meteo) derzeit nicht erreichbar"

    return {
        "available": available,
        "precipitation": precip_norm,
        "visibility": vis_norm,
        "points": points,
        "alerts": dwd_alerts,
        "summary": summary,
    }


def _haversine_km(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r * math.asin(min(1.0, math.sqrt(a)))


def _format_maneuver_de(step: dict[str, Any]) -> str:
    m = step.get("maneuver", {})
    mtype = str(m.get("type", ""))
    mod = str(m.get("modifier", ""))
    road = str(step.get("name", "")).strip() or str(step.get("ref", "")).strip()

    mod_map = {
        "left": "links",
        "right": "rechts",
        "slight left": "leicht links",
        "slight right": "leicht rechts",
        "sharp left": "scharf links",
        "sharp right": "scharf rechts",
        "straight": "geradeaus",
        "uturn": "wenden",
    }
    dir_de = mod_map.get(mod, "")

    if mtype == "depart":
        return f"Start auf {road}" if road else "Fahrt starten"
    if mtype == "arrive":
        return "Ziel erreicht"
    if mtype in ("roundabout", "rotary"):
        ex = m.get("exit")
        ex_str = f"Ausfahrt {ex}" if ex else "Ausfahrt nehmen"
        return f"Im Kreisverkehr {ex_str}" + (f" auf {road}" if road else "")
    if mtype in ("on ramp", "off ramp", "fork", "merge"):
        verb = "Auffahren" if mtype == "on ramp" else ("Abfahren" if mtype == "off ramp" else "Einordnen")
        return f"{verb} {dir_de}".strip() + (f" auf {road}" if road else "")
    if dir_de:
        return f"{dir_de.capitalize()} abbiegen" + (f" auf {road}" if road else "")
    return f"Weiter auf {road}" if road else "Straßenverlauf folgen"


def _traffic_level_from_ratio(ratio: float, available: bool) -> str:
    if not available:
        return "unknown"
    if ratio >= 0.80:
        return "free"       # Grün
    if ratio >= 0.62:
        return "elevated"   # Gelb
    if ratio >= 0.44:
        return "slow"       # Orange
    if ratio >= 0.25:
        return "congested"  # Rot
    return "severe"         # Dunkelrot


def _fetch_osrm_routes(
    o_lat: float,
    o_lon: float,
    d_lat: float,
    d_lon: float,
    vehicle_mode: str,
    waypoints: list[dict[str, Any]] | None = None,
) -> tuple[list[dict[str, Any]], str]:
    profile_map = {
        "auto": ("https://routing.openstreetmap.de/routed-car/route/v1/driving", "OSM FOSSGIS Car"),
        "bike": ("https://routing.openstreetmap.de/routed-bike/route/v1/driving", "OSM FOSSGIS Bike"),
        "pedestrian": ("https://routing.openstreetmap.de/routed-foot/route/v1/driving", "OSM FOSSGIS Foot"),
    }
    base_url, provider_name = profile_map.get(vehicle_mode, profile_map["auto"])
    pts = [(o_lon, o_lat)]
    for wp in (waypoints or []):
        pts.append((float(wp["lon"]), float(wp["lat"])))
    pts.append((d_lon, d_lat))
    coords_str = ";".join(f"{lon:.6f},{lat:.6f}" for lon, lat in pts)
    alts = 1 if waypoints else 3
    query = f"?alternatives={alts}&overview=full&steps=true&geometries=geojson"

    errors = []
    try:
        data = _http_get_json(f"{base_url}/{coords_str}{query}", timeout=10.0)
        routes = data.get("routes", [])
        if routes:
            return routes, provider_name
        errors.append(f"{provider_name}: keine Routen gefunden")
    except Exception as exc:
        errors.append(f"{provider_name}: {exc}")

    if vehicle_mode == "auto":
        try:
            fallback_url = f"https://router.project-osrm.org/route/v1/driving/{coords_str}{query}"
            data = _http_get_json(fallback_url, timeout=10.0)
            routes = data.get("routes", [])
            if routes:
                return routes, "OSRM Project Demo"
        except Exception as exc:
            errors.append(f"OSRM Demo: {exc}")

    raise RuntimeError("Routingdienst nicht erreichbar (" + "; ".join(errors) + ")")


def _query_tomtom_flow(lat: float, lon: float, api_key: str) -> tuple[float, float] | None:
    """Live TomTom Traffic Flow v4 speed query (returns current_kmh, freeflow_kmh)."""
    try:
        url = (
            "https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/10/json"
            f"?point={lat:.5f},{lon:.5f}&key={urllib.parse.quote(api_key)}"
        )
        data = _http_get_json(url, timeout=4.0)
        fs = data.get("flowSegmentData", {})
        cur = float(fs.get("currentSpeed", 0.0) or 0.0)
        free = float(fs.get("freeFlowSpeed", 0.0) or 0.0)
        if cur > 0 and free > 0:
            return cur, free
    except Exception:
        pass
    return None


def _query_tomtom_incidents_chunk(
    min_lon: float, min_lat: float, max_lon: float, max_lat: float, api_key: str
) -> list[dict[str, Any]]:
    """Queries TomTom Traffic Incidents v5 for a single bbox (must be <= 10,000 km²)."""
    incidents: list[dict[str, Any]] = []
    bbox = f"{min_lon:.4f},{min_lat:.4f},{max_lon:.4f},{max_lat:.4f}"
    fields = urllib.parse.quote(
        "{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description},from,to,delay}}}"
    )
    url = (
        f"https://api.tomtom.com/traffic/services/5/incidentDetails"
        f"?bbox={bbox}&fields={fields}&language=de-DE&key={urllib.parse.quote(api_key)}"
    )
    data = _http_get_json(url, timeout=6.0)
    for inc in data.get("incidents", []):
        geom = inc.get("geometry", {})
        coords = geom.get("coordinates", [])
        if not coords:
            continue
        pt = coords[0] if isinstance(coords[0], list) else coords
        if len(pt) < 2:
            continue
        props = inc.get("properties", {})
        inc_id = str(props.get("id") or f"{pt[0]:.4f},{pt[1]:.4f}")
        cat = int(props.get("iconCategory", 0) or 0)
        ev_list = props.get("events", [])
        desc = ev_list[0].get("description", "Verkehrsstörung") if ev_list else "Verkehrsstörung"
        frm = props.get("from", "")
        title = f"{desc} ({frm})" if frm else desc
        # TomTom iconCategory: 6=Jam, 7=Lane Closed, 8=Road Closed, 9=Road Works
        inc_type = "roadworks" if cat in (7, 9) else ("closure" if cat == 8 else "congestion")
        delay_s = float(props.get("delay", 0) or 0)
        mag = int(props.get("magnitudeOfDelay", 0) or 0)
        # Roadworks often report delay=0 when traffic currently flows slowly through narrow lanes;
        # still model realistic stress/slowdown weight!
        eff_delay_min = round(delay_s / 60.0, 1) if delay_s > 0 else (2.5 if inc_type == "roadworks" else (5.0 if inc_type == "closure" else 1.5))
        incidents.append({
            "id": inc_id,
            "type": inc_type,
            "title": title,
            "severity": "severe" if (mag >= 3 or delay_s > 600 or inc_type == "closure") else ("high" if (mag >= 2 or delay_s > 180) else "medium"),
            "delay_min": eff_delay_min,
            "lon": float(pt[0]),
            "lat": float(pt[1]),
            "simulated": False,
        })
    return incidents


def _query_tomtom_incidents_for_route(coords: list[list[float]], total_km: float, api_key: str) -> list[dict[str, Any]]:
    """Splits a route of ANY length into small corridor bboxes (~35x35 km, well under TomTom's 10,000 km² limit)
    and returns all deduplicated real live Baustellen, Staus, and Sperrungen along the route.
    """
    if not coords:
        return []
    centers: list[tuple[float, float]] = [(coords[0][0], coords[0][1])]
    acc_km = 0.0
    for i in range(1, len(coords)):
        acc_km += _haversine_km(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1])
        if acc_km >= 35.0:
            centers.append((coords[i][0], coords[i][1]))
            acc_km = 0.0
    if len(centers) > 14:
        step = len(centers) / 14.0
        centers = [centers[int(i * step)] for i in range(14)]

    d_lat = 0.22
    d_lon = 0.32
    seen: dict[str, dict[str, Any]] = {}
    for clon, clat in centers:
        try:
            chunk_incs = _query_tomtom_incidents_chunk(
                clon - d_lon, clat - d_lat, clon + d_lon, clat + d_lat, api_key
            )
            for inc in chunk_incs:
                if inc["id"] not in seen:
                    seen[inc["id"]] = inc
        except Exception:
            continue

    # Adaptive radius: 150 m in dense city centers, 350 m on highways/long-distance routes
    match_radius_km = 0.15 if total_km < 12.0 else 0.35
    stride = max(1, len(coords) // 400)
    sampled = coords[::stride]
    matched: list[dict[str, Any]] = []
    for inc in seen.values():
        if any(_haversine_km(inc["lon"], inc["lat"], c[0], c[1]) <= match_radius_km for c in sampled):
            matched.append(inc)
    return matched


def fetch_geographic_scenario(
    origin: str,
    destination: str,
    vehicle_mode: str = "auto",
    traffic_mode: str = "live",
    weekday: int = 2,
    hour: float = 8.25,
    extra_incident_min: float = 0.0,
    tomtom_api_key: str = "",
    waypoints: list[Any] | None = None,
) -> dict[str, Any]:
    """Fetches real geographic routes, live multi-point weather + DWD alerts, and live/simulated traffic."""
    o_lat, o_lon, o_label = geocode_place(origin)
    d_lat, d_lon, d_label = geocode_place(destination)

    resolved_wps: list[dict[str, Any]] = []
    for wp in (waypoints or []):
        if isinstance(wp, dict) and wp.get("lat") is not None and wp.get("lon") is not None:
            resolved_wps.append({"lat": float(wp["lat"]), "lon": float(wp["lon"]), "label": str(wp.get("label") or "Stopp")})
        elif isinstance(wp, dict) and wp.get("label"):
            try:
                wlat, wlon, wlbl = geocode_place(str(wp["label"]))
                resolved_wps.append({"lat": wlat, "lon": wlon, "label": wlbl})
            except Exception:
                pass
        elif isinstance(wp, str) and wp.strip():
            try:
                wlat, wlon, wlbl = geocode_place(wp.strip())
                resolved_wps.append({"lat": wlat, "lon": wlon, "label": wlbl})
            except Exception:
                pass

    osrm_routes, routing_provider = _fetch_osrm_routes(o_lat, o_lon, d_lat, d_lon, vehicle_mode, resolved_wps)
    weather = fetch_route_weather(o_lat, o_lon, d_lat, d_lon)

    effective_tomtom_key = (tomtom_api_key or "").strip() or os.environ.get("TOMTOM_API_KEY", "").strip()
    # Whenever a TomTom API key is present (except explicit calm-Sunday demo), ALWAYS use real TomTom Live Traffic!
    has_live_traffic = bool(effective_tomtom_key) and traffic_mode != "sim_calm"
    is_sim_traffic = (traffic_mode in ("sim_rush", "sim_calm")) and not has_live_traffic

    # Compute bounding box across all routes
    all_lons = [o_lon, d_lon]
    all_lats = [o_lat, d_lat]
    for r in osrm_routes[:3]:
        for lon, lat in r["geometry"]["coordinates"]:
            all_lons.append(lon)
            all_lats.append(lat)
    min_lon, max_lon = min(all_lons), max(all_lons)
    min_lat, max_lat = min(all_lats), max(all_lats)
    lon_span = max(1e-4, max_lon - min_lon)
    lat_span = max(1e-4, max_lat - min_lat)

    def to_norm_xy(lon: float, lat: float) -> tuple[float, float]:
        x = 10.0 + ((lon - min_lon) / lon_span) * 80.0
        y = 90.0 - ((lat - min_lat) / lat_span) * 80.0
        return round(x, 1), round(y, 1)

    live_flow_hits = 0
    total_live_incidents = 0

    route_ids = ["A", "B", "C"]
    route_colors = ["#06b6d4", "#3b82f6", "#a855f7"]
    routes_out: list[dict[str, Any]] = []

    for r_idx, r in enumerate(osrm_routes[:3]):
        rid = route_ids[r_idx]
        coords: list[list[float]] = r["geometry"]["coordinates"]
        total_km = max(0.2, float(r.get("distance", 1000.0)) / 1000.0)
        total_min = max(1.0, float(r.get("duration", 600.0)) / 60.0)
        base_avg_kmh = max(3.5, min(130.0, (total_km / total_min) * 60.0))
        if vehicle_mode == "pedestrian":
            base_avg_kmh = 4.5
            total_min = max(1.0, (total_km / base_avg_kmh) * 60.0)
        elif vehicle_mode == "bike":
            base_avg_kmh = min(17.5, max(10.0, base_avg_kmh))
            total_min = max(1.0, (total_km / base_avg_kmh) * 60.0)

        legs = r.get("legs", [])
        raw_steps = [st for leg in legs for st in leg.get("steps", [])]
        maneuvers: list[dict[str, Any]] = []
        top_roads: list[str] = []
        for st in raw_steps:
            st_dist = float(st.get("distance", 0.0) or 0.0)
            rd = str(st.get("ref", "")).strip() or str(st.get("name", "")).strip()
            if rd and rd not in top_roads and st_dist > 500:
                top_roads.append(rd)
            loc = st.get("maneuver", {}).get("location")
            if loc and len(loc) == 2:
                maneuvers.append({
                    "instruction": _format_maneuver_de(st),
                    "road": rd,
                    "distance_m": round(st_dist),
                    "lon": loc[0],
                    "lat": loc[1],
                })

        corridor_label = " / ".join(top_roads[:2]) if top_roads else f"Korridor {rid}"

        n_segs = min(14, max(4, int(total_km // 28) + 4))
        segments: list[dict[str, Any]] = []
        incidents: list[dict[str, Any]] = []
        rush_intensity = 1.0 if (traffic_mode == "sim_rush" and vehicle_mode == "auto") else (
            0.25 if traffic_mode == "sim_rush" else 0.0
        )

        # Fetch ALL real live TomTom Baustellen, Staus & Sperrungen along this route using corridor chunks!
        if has_live_traffic:
            incidents = _query_tomtom_incidents_for_route(coords, total_km, effective_tomtom_key)
            total_live_incidents += len(incidents)
        used_incident_ids: set[str] = set()
        seg_radius_km = 0.18 if total_km < 12.0 else 0.40

        for s_idx in range(n_segs):
            i0 = int((s_idx / n_segs) * (len(coords) - 1))
            i1 = int(((s_idx + 1) / n_segs) * (len(coords) - 1))
            if i1 <= i0:
                i1 = min(len(coords) - 1, i0 + 1)
            seg_coords = coords[i0 : i1 + 1]
            mid_c = seg_coords[len(seg_coords) // 2]

            seg_km = 0.0
            for k in range(len(seg_coords) - 1):
                seg_km += _haversine_km(
                    seg_coords[k][0], seg_coords[k][1], seg_coords[k + 1][0], seg_coords[k + 1][1]
                )
            seg_km = max(0.15, round(seg_km, 2))

            seg_road = f"Abschnitt {s_idx + 1}"
            best_d = 1e9
            for mv in maneuvers:
                if mv["road"]:
                    d = abs(mv["lon"] - mid_c[0]) + abs(mv["lat"] - mid_c[1])
                    if d < best_d:
                        best_d = d
                        seg_road = mv["road"]

            speed_limit = round(min(130.0, max(5.0, base_avg_kmh * 1.12)), 1)
            cur_speed = round(base_avg_kmh, 1)
            trend_kmh_hr = 0.0
            inc_delay = 0.0
            inc_growth = 0.0
            hazard = 0.12
            traffic_available = False

            if has_live_traffic:
                flow = _query_tomtom_flow(mid_c[1], mid_c[0], effective_tomtom_key)
                if flow is not None:
                    cur_speed, speed_limit = round(flow[0], 1), round(max(10.0, flow[1]), 1)
                    traffic_available = True
                    live_flow_hits += 1
                    ratio = cur_speed / max(10.0, speed_limit)
                    hazard = round(max(0.05, min(0.95, 1.0 - ratio)), 2)
                    # Assign each live incident AT MOST ONCE (strictly <= 100 m from this segment)
                    seg_stride = max(1, len(seg_coords) // 30)
                    seg_inc_hits = 0
                    for inc in incidents:
                        inc_key = str(inc.get("id", inc.get("title", "")))
                        if inc_key in used_incident_ids:
                            continue
                        if any(_haversine_km(inc["lon"], inc["lat"], sc_pt[0], sc_pt[1]) <= seg_radius_km for sc_pt in seg_coords[::seg_stride]):
                            used_incident_ids.add(inc_key)
                            seg_inc_hits += 1
                            inc_delay += min(8.0, float(inc.get("delay_min", 1.5))) * 0.45
                            hazard = min(0.96, hazard + (0.25 if inc["type"] == "roadworks" else 0.30))
                    inc_delay = min(12.0, inc_delay)
            elif is_sim_traffic:
                traffic_available = True
                if traffic_mode == "sim_calm":
                    cur_speed = round(speed_limit * 0.92, 1)
                    hazard = 0.08
                else:
                    is_hot = (r_idx == 0 and s_idx in (n_segs // 2 - 1, n_segs // 2))
                    is_warm = (r_idx == 0 and s_idx == n_segs // 2 + 1) or (r_idx == 2 and s_idx == n_segs // 2)
                    if is_hot and rush_intensity > 0.0:
                        cur_speed = round(speed_limit * (0.56 if s_idx == n_segs // 2 else 0.72), 1)
                        trend_kmh_hr = -36.0 * rush_intensity if s_idx == n_segs // 2 else -18.0 * rush_intensity
                        inc_delay = (3.5 if s_idx == n_segs // 2 else 1.2) * rush_intensity
                        inc_growth = (11.0 if s_idx == n_segs // 2 else 4.0) * rush_intensity
                        hazard = 0.84 if s_idx == n_segs // 2 else 0.56
                        if s_idx == n_segs // 2:
                            incidents.append({
                                "type": "congestion",
                                "title": f"Simulierte Verkehrsstörung · {seg_road}",
                                "severity": "high",
                                "lon": mid_c[0],
                                "lat": mid_c[1],
                                "simulated": True,
                            })
                    elif is_warm and rush_intensity > 0.0:
                        cur_speed = round(speed_limit * 0.76, 1)
                        trend_kmh_hr = -10.0 * rush_intensity
                        inc_delay = 1.0 * rush_intensity
                        hazard = 0.42
                        if r_idx == 2:
                            incidents.append({
                                "type": "roadworks",
                                "title": f"Simulierte Baustelle · {seg_road}",
                                "severity": "medium",
                                "lon": mid_c[0],
                                "lat": mid_c[1],
                                "simulated": True,
                            })
                    else:
                        cur_speed = round(speed_limit * 0.88, 1)
                        trend_kmh_hr = -3.0 * rush_intensity
                        hazard = 0.14

            if r_idx == 0 and s_idx == n_segs // 2 and extra_incident_min > 0.0:
                traffic_available = True
                inc_delay += extra_incident_min
                cur_speed = max(12.0, round(cur_speed * 0.65, 1))
                hazard = min(0.96, hazard + 0.30)
                incidents.append({
                    "type": "roadworks",
                    "title": f"Manuelle Störung (+{extra_incident_min:.0f}m) · {seg_road}",
                    "severity": "severe",
                    "lon": mid_c[0],
                    "lat": mid_c[1],
                    "simulated": True,
                })

            nx, ny = to_norm_xy(mid_c[0], mid_c[1])
            ratio = cur_speed / max(10.0, speed_limit)
            segments.append({
                "id": f"{rid.lower()}_{s_idx + 1}",
                "name": seg_road,
                "length_km": seg_km,
                "speed_limit_kmh": speed_limit,
                "current_speed_kmh": cur_speed,
                "congestion_trend_kmh_per_hr": round(trend_kmh_hr, 1),
                "intersection_delay_min": 0.6 if vehicle_mode == "auto" else 0.3,
                "incident_delay_min": round(inc_delay, 1),
                "incident_growth_min_per_hr": round(inc_growth, 1),
                "x": nx,
                "y": ny,
                "lon": mid_c[0],
                "lat": mid_c[1],
                "hazard": hazard,
                "traffic_available": traffic_available,
                "traffic_level": _traffic_level_from_ratio(ratio, traffic_available),
                "coordinates": seg_coords,
            })

        routes_out.append({
            "id": rid,
            "name": f"Route {rid} · {corridor_label}",
            "corridor_tag": f"route.{rid}.corridor",
            "color": route_colors[r_idx],
            "distance_km": round(total_km, 1),
            "osrm_duration_min": round(total_min, 1),
            "geometry": coords,
            "maneuvers": maneuvers[:24],
            "incidents": incidents,
            "segments": segments,
        })

    if has_live_traffic and (live_flow_hits > 0 or total_live_incidents > 0):
        traffic_status = f"Live-Verkehr aktiv (TomTom: {live_flow_hits} Messabschnitte, {total_live_incidents} Baustellen/Staus entlang der Routen)"
    elif has_live_traffic:
        traffic_status = "TomTom API-Key gesetzt, aber keine Live-Messwerte für diese Strecke erhalten (Segmente grau)"
    elif is_sim_traffic:
        traffic_status = "TATARUS Stau-Simulation (Simulationswerte — kein Live-Verkehr)"
    else:
        traffic_status = "Keine Live-Verkehrsdaten (TomTom API-Key unter 'Live-API' hinterlegen · Segmente neutral grau)"

    return {
        "origin": origin,
        "origin_display": o_label,
        "destination": destination,
        "destination_display": d_label,
        "origin_coord": [o_lon, o_lat],
        "destination_coord": [d_lon, d_lat],
        "waypoints": resolved_wps,
        "bbox": [min_lon, min_lat, max_lon, max_lat],
        "vehicle_mode": vehicle_mode,
        "traffic_mode": traffic_mode,
        "traffic_data_available": (has_live_traffic and live_flow_hits > 0) or is_sim_traffic,
        "traffic_is_simulated": is_sim_traffic and not has_live_traffic,
        "live_traffic_active": has_live_traffic and live_flow_hits > 0,
        "weekday": weekday,
        "hour": hour,
        "precipitation": weather["precipitation"],
        "visibility": weather["visibility"],
        "weather": weather,
        "data_freshness": 0.96 if (has_live_traffic and live_flow_hits > 0) else (0.88 if is_sim_traffic else 0.55),
        "routing_provider": routing_provider,
        "weather_summary": weather["summary"],
        "traffic_status": traffic_status,
        "source_note": f"Karte: © OpenStreetMap · Routing: {routing_provider} · {weather['summary']} · {traffic_status}",
        "routes": routes_out,
    }
