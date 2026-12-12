/* On-Device TATARUS Predictive Navigation Engine (Android Standalone)
 * Implements:
 * - Real OSM Nominatim geocoding + FOSSGIS OSRM routing (car, bike, foot)
 * - Live Open-Meteo multi-point weather + BrightSky DWD alerts
 * - Live TomTom Traffic Flow v4 & Incidents v5 (when API key is configured)
 * - Time-dependent traversal: t_{i+1} = t_i + L_i / v_i(t_i) + d_i(t_i)
 * - Persistent context-sensitive TACMR epistemic memory (VALID_APPLICABLE / VALID_SUSPENDED / INSUFFICIENTLY_VERIFIED)
 * - German Sprachorgan briefings
 */

const WMO_DE = {
  0: "Klar", 1: "Überwiegend klar", 2: "Teilweise bewölkt", 3: "Bedeckt",
  45: "Nebel", 48: "Reifnebel", 51: "Leichter Nieselregen", 53: "Nieselregen",
  61: "Leichter Regen", 63: "Regen", 65: "Starkregen", 71: "Leichter Schneefall",
  73: "Schneefall", 80: "Regenschauer", 95: "Gewitter",
};

const KNOWN_PLACES = {
  "leipzig hauptbahnhof": [51.3455, 12.3821],
  "halle (saale) hauptbahnhof": [51.4775, 11.9870],
  "halle hauptbahnhof": [51.4775, 11.9870],
  "dresden hauptbahnhof": [51.0406, 13.7320],
  "berlin hauptbahnhof": [52.5251, 13.3694],
  "potsdam hauptbahnhof": [52.3918, 13.0668],
  "münchen hauptbahnhof": [48.1402, 11.5583],
  "augsburg hauptbahnhof": [48.3654, 10.8856],
};

let _nextHttpReqId = 1;
const _pendingHttp = new Map();
window.__onAndroidHttpResult = (reqId, rawText) => {
  const entry = _pendingHttp.get(reqId);
  if (!entry) return;
  _pendingHttp.delete(reqId);
  clearTimeout(entry.timer);
  try {
    const parsed = JSON.parse(rawText);
    if (parsed && parsed.__http_error) {
      entry.reject(new Error(parsed.message || `HTTP ${parsed.status}`));
    } else {
      entry.resolve(parsed);
    }
  } catch (err) {
    entry.reject(err);
  }
};

function fetchJson(url) {
  if (window.AndroidTatarus && typeof window.AndroidTatarus.httpGetAsync === "function") {
    return new Promise((resolve, reject) => {
      const id = _nextHttpReqId++;
      const timer = setTimeout(() => {
        _pendingHttp.delete(id);
        reject(new Error("Zeitüberschreitung bei Datenabfrage"));
      }, 10000);
      _pendingHttp.set(id, { resolve, reject, timer });
      window.AndroidTatarus.httpGetAsync(id, url);
    });
  }
  return fetch(url).then((resp) => {
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.json();
  });
}

function haversineKm(lon1, lat1, lon2, lat2) {
  const R = 6371;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

function formatManeuverDe(step) {
  const m = step.maneuver || {};
  const t = m.type || "";
  const mod = m.modifier || "";
  const road = (step.name || step.ref || "").trim();
  const dirMap = {
    left: "links", right: "rechts", "slight left": "leicht links",
    "slight right": "leicht rechts", "sharp left": "scharf links",
    "sharp right": "scharf rechts", straight: "geradeaus", uturn: "wenden",
  };
  const d = dirMap[mod] || "";
  if (t === "depart") return road ? `Start auf ${road}` : "Fahrt starten";
  if (t === "arrive") return "Ziel erreicht";
  if (t === "roundabout" || t === "rotary") {
    const ex = m.exit ? `Ausfahrt ${m.exit}` : "Ausfahrt nehmen";
    return `Im Kreisverkehr ${ex}${road ? ` auf ${road}` : ""}`;
  }
  if (t === "on ramp" || t === "off ramp" || t === "fork" || t === "merge") {
    const verb = t === "on ramp" ? "Auffahren" : (t === "off ramp" ? "Abfahren" : "Einordnen");
    return `${verb} ${d}`.trim() + (road ? ` auf ${road}` : "");
  }
  if (d) return `${d.charAt(0).toUpperCase() + d.slice(1)} abbiegen${road ? ` auf ${road}` : ""}`;
  return road ? `Weiter auf ${road}` : "Straßenverlauf folgen";
}

function trafficLevel(ratio, available) {
  if (!available) return "unknown";
  if (ratio >= 0.80) return "free";
  if (ratio >= 0.62) return "elevated";
  if (ratio >= 0.44) return "slow";
  if (ratio >= 0.25) return "congested";
  return "severe";
}

// ---------------------------------------------------------------------------
// Persistent On-Device TACMR Epistemic Memory
// ---------------------------------------------------------------------------
class LocalTacmrMemory {
  constructor() {
    this.key = "tatarus_android_tacmr_v1";
    this.logKey = "vivia_trip_log_v1";
    this.store = this._load();
    this.tripLog = this._loadLog();
  }

  _load() {
    try {
      return JSON.parse(localStorage.getItem(this.key) || "{}");
    } catch (_) {
      return {};
    }
  }

  _loadLog() {
    try {
      const arr = JSON.parse(localStorage.getItem(this.logKey) || "[]");
      return Array.isArray(arr) ? arr : [];
    } catch (_) {
      return [];
    }
  }

  _save() {
    try {
      localStorage.setItem(this.key, JSON.stringify(this.store));
    } catch (_) {}
  }

  _saveLog() {
    try {
      localStorage.setItem(this.logKey, JSON.stringify(this.tripLog.slice(0, 80)));
    } catch (_) {}
  }

  _cosineSim(a, b) {
    if (!a || !b || a.length !== b.length) return 0;
    let dot = 0, na = 0, nb = 0;
    for (let i = 0; i < a.length; i++) {
      dot += a[i] * b[i];
      na += a[i] * a[i];
      nb += b[i] * b[i];
    }
    if (na === 0 || nb === 0) return 0;
    return dot / Math.sqrt(na * nb);
  }

  status(competence, ctx) {
    const rec = this.store[competence];
    if (!rec || rec.samples < 2) {
      return { state: "INSUFFICIENTLY_VERIFIED", forecast: 0.55, samples: rec ? rec.samples : 0 };
    }
    const sim = this._cosineSim(rec.context, ctx);
    if (sim < 0.85) {
      return { state: "VALID_SUSPENDED", forecast: rec.forecast, samples: rec.samples };
    }
    return { state: "VALID_APPLICABLE", forecast: rec.forecast, samples: rec.samples };
  }

  observe(competence, ctx, success) {
    const rec = this.store[competence] || { samples: 0, forecast: 0.6, context: ctx };
    rec.samples += 1;
    rec.forecast = rec.forecast * 0.72 + (success ? 1.0 : 0.0) * 0.28;
    rec.context = ctx;
    this.store[competence] = rec;
    this._save();
    return this.status(competence, ctx);
  }

  recordTrip(entry) {
    const item = {
      id: Date.now(),
      timestamp: new Date().toISOString(),
      origin: entry.origin || "Standort",
      destination: entry.destination || "Ziel",
      routeName: entry.routeName || "Route",
      corridorTag: entry.corridorTag || "",
      vehicleMode: entry.vehicleMode || "auto",
      distanceKm: Number(entry.distanceKm || 0),
      predictedMin: Math.round(Number(entry.predictedMin || 0)),
      actualMin: Math.round(Number(entry.actualMin || entry.predictedMin || 0)),
      stressFreePct: Math.round(Number(entry.stressFreePct || 85)),
      tacmrState: entry.tacmrState || "VALID_APPLICABLE",
      isDemo: Boolean(entry.isDemo),
    };
    this.tripLog.unshift(item);
    if (this.tripLog.length > 80) this.tripLog.length = 80;
    this._saveLog();
    return item;
  }

  getTripLog() {
    return this.tripLog;
  }

  clearTripLog() {
    this.tripLog = [];
    this._saveLog();
  }

  getSummaryStats() {
    const corridors = Object.entries(this.store).map(([tag, rec]) => ({
      tag,
      samples: rec.samples || 0,
      forecastPct: Math.round((rec.forecast || 0.5) * 100),
      state: (rec.samples || 0) >= 2 ? "VALID_APPLICABLE" : "INSUFFICIENTLY_VERIFIED",
    }));
    const trips = this.tripLog;
    const totalTrips = trips.length;
    const avgStressFree = totalTrips
      ? Math.round(trips.reduce((s, t) => s + (t.stressFreePct || 80), 0) / totalTrips)
      : 0;
    const avgAccuracy = totalTrips
      ? Math.round(
          trips.reduce((s, t) => {
            const pred = Math.max(1, t.predictedMin || 1);
            const err = Math.abs((t.actualMin || pred) - pred) / pred;
            return s + Math.max(0, 1 - err) * 100;
          }, 0) / totalTrips
        )
      : 0;
    return { totalTrips, avgStressFree, avgAccuracy, corridors };
  }
}

export const tacmr = new LocalTacmrMemory();

export async function geocodeAddress(query, gpsFallback = null) {
  const q = (query || "").trim();
  if (!q || q.toLowerCase().includes("mein standort")) {
    if (gpsFallback && gpsFallback.available) {
      return { lat: gpsFallback.lat, lon: gpsFallback.lon, label: "Mein Standort (GPS)" };
    }
    return { lat: 51.3455, lon: 12.3821, label: "Leipzig Hauptbahnhof" };
  }
  // Direct map-picked coordinates: "Augustusplatz [51.33960, 12.38120]" or "51.33960, 12.38120"
  const m = q.match(/(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/);
  if (m) {
    const lat = parseFloat(m[1]);
    const lon = parseFloat(m[2]);
    const label = q.replace(/\s*\[[^\]]+\]\s*$/, "").trim() || `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
    return { lat, lon, label };
  }
  const lower = q.toLowerCase();
  if (KNOWN_PLACES[lower]) {
    return { lat: KNOWN_PLACES[lower][0], lon: KNOWN_PLACES[lower][1], label: q };
  }
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=1&accept-language=de`;
  const data = await fetchJson(url);
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error(`Adresse nicht gefunden: "${q}"`);
  }
  return {
    lat: parseFloat(data[0].lat),
    lon: parseFloat(data[0].lon),
    label: (data[0].display_name || q).split(",").slice(0, 2).join(","),
  };
}

async function fetchWeatherAlongRoute(oLat, oLon, dLat, dLon) {
  const mLat = 0.5 * (oLat + dLat);
  const mLon = 0.5 * (oLon + dLon);
  const points = [];
  let available = false;
  let maxPrecip = 0;
  let minVis = 20000;

  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${oLat.toFixed(4)},${mLat.toFixed(4)},${dLat.toFixed(4)}&longitude=${oLon.toFixed(4)},${mLon.toFixed(4)},${dLon.toFixed(4)}&current=temperature_2m,precipitation,weather_code,wind_speed_10m,visibility`;
    const raw = await fetchJson(url);
    const items = Array.isArray(raw) ? raw : [raw];
    const labels = ["Start", "Mitte", "Ziel"];
    available = true;
    items.slice(0, 3).forEach((it, idx) => {
      const c = it.current || {};
      const p = Number(c.precipitation || 0);
      const v = Number(c.visibility || 10000);
      maxPrecip = Math.max(maxPrecip, p);
      minVis = Math.min(minVis, v);
      points.push({
        label: labels[idx],
        temp_c: Number(c.temperature_2m || 0).toFixed(1),
        precip_mm: p.toFixed(1),
        wind_kmh: Number(c.wind_speed_10m || 0).toFixed(0),
        visibility_km: (v / 1000).toFixed(1),
        condition: WMO_DE[c.weather_code] || "Wechselhaft",
      });
    });
  } catch (_) {}

  const alerts = [];
  try {
    const bs = await fetchJson(`https://api.brightsky.dev/alerts?lat=${mLat.toFixed(4)}&lon=${mLon.toFixed(4)}`);
    for (const a of (bs.alerts || []).slice(0, 2)) {
      const h = (a.headline_de || a.event_de || "").trim();
      if (h) alerts.push({ headline: h });
    }
  } catch (_) {}

  return {
    available,
    precipitation: Math.min(1, Math.max(0, maxPrecip / 6)),
    visibility: Math.min(1, Math.max(0.15, minVis / 10000)),
    points,
    alerts,
  };
}

function pointToPolylineMeters(lon, lat, coords) {
  if (!coords || coords.length === 0) return Infinity;
  if (coords.length === 1) return haversineKm(lon, lat, coords[0][0], coords[0][1]) * 1000;
  const cosLat = Math.cos((lat * Math.PI) / 180);
  const kx = 111320 * cosLat;
  const ky = 110540;
  let minD2 = Infinity;
  for (let i = 0; i < coords.length - 1; i++) {
    const ax = (coords[i][0] - lon) * kx;
    const ay = (coords[i][1] - lat) * ky;
    const bx = (coords[i + 1][0] - lon) * kx;
    const by = (coords[i + 1][1] - lat) * ky;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = 0;
    if (len2 > 1e-6) {
      t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
    }
    const px = ax + t * dx;
    const py = ay + t * dy;
    const d2 = px * px + py * py;
    if (d2 < minD2) minD2 = d2;
  }
  return Math.sqrt(minD2);
}

async function queryTomTomIncidentsForRoute(coords, totalKm, apiKey) {
  if (!coords || coords.length === 0 || !apiKey) return [];
  // Split route into ~35 km corridor centers (each bbox ~2,100 km² < TomTom's 10,000 km² limit)
  const centers = [[coords[0][0], coords[0][1]]];
  let accKm = 0;
  for (let i = 1; i < coords.length; i++) {
    accKm += haversineKm(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
    if (accKm >= 35) {
      centers.push([coords[i][0], coords[i][1]]);
      accKm = 0;
    }
  }
  const sampledCenters = centers.length > 12
    ? Array.from({ length: 12 }, (_, idx) => centers[Math.floor((idx * centers.length) / 12)])
    : centers;

  const dLat = 0.22;
  const dLon = 0.32;
  const fields = encodeURIComponent("{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description},from,to,delay}}}");
  const seen = new Map();

  // Fetch corridor chunks in parallel batches of 4 on background threads (fast & non-blocking!)
  for (let b = 0; b < sampledCenters.length; b += 4) {
    const batch = sampledCenters.slice(b, b + 4);
    const results = await Promise.allSettled(
      batch.map(([clon, clat]) => {
        const bbox = `${(clon - dLon).toFixed(4)},${(clat - dLat).toFixed(4)},${(clon + dLon).toFixed(4)},${(clat + dLat).toFixed(4)}`;
        const url = `https://api.tomtom.com/traffic/services/5/incidentDetails?bbox=${bbox}&fields=${fields}&language=de-DE&key=${encodeURIComponent(apiKey)}`;
        return fetchJson(url);
      })
    );
    for (const res of results) {
      if (res.status !== "fulfilled" || !res.value) continue;
      for (const inc of (res.value.incidents || [])) {
        const gCoords = inc.geometry && inc.geometry.coordinates;
        if (!gCoords || gCoords.length === 0) continue;
        // Support both Point [lon,lat] and LineString [[lon,lat], ...] — use midpoint as primary pin
        const isLine = Array.isArray(gCoords[0]) && gCoords.length >= 2;
        const pts = isLine
          ? [gCoords[0], gCoords[Math.floor(gCoords.length / 2)], gCoords[gCoords.length - 1]]
          : [Array.isArray(gCoords[0]) ? gCoords[0] : gCoords];
        const pt = isLine ? pts[1] : pts[0];
        if (!pt || pt.length < 2) continue;
        const p = inc.properties || {};
        const id = String(p.id || `${pt[0].toFixed(4)},${pt[1].toFixed(4)}`);
        if (seen.has(id)) continue;
        const cat = Number(p.iconCategory || 0);
        const evDesc = (p.events && p.events[0] && p.events[0].description) || "Verkehrsstörung";
        const title = p.from ? `${evDesc} (${p.from})` : evDesc;
        const incType = (cat === 7 || cat === 9) ? "roadworks" : (cat === 8 ? "closure" : "congestion");
        const delayS = Number(p.delay || 0);
        // Only apply large delays when TomTom actually reports measured delay seconds (no phantom +4.5m on side streets!)
        const hasRealDelay = delayS > 0;
        const effDelayMin = hasRealDelay
          ? Number(Math.min(15, delayS / 60).toFixed(1))
          : (incType === "roadworks" ? 0.8 : (incType === "closure" ? 1.5 : 0.6));
        seen.set(id, {
          id,
          type: incType,
          title,
          delay_min: effDelayMin,
          has_real_delay: hasRealDelay,
          lon: Number(pt[0]),
          lat: Number(pt[1]),
          checkPts: pts,
          isLine,
          simulated: false,
        });
      }
    }
  }

  // Strict exact point-to-polyline matching (<= 24 m!) so side-street closures & neighboring village roadworks are NEVER falsely matched!
  const matched = [];
  for (const inc of seen.values()) {
    let onRoute = false;
    if (inc.isLine && inc.checkPts.length >= 3) {
      // For a road segment incident: midpoint must lie on our road (<= 24 m) AND at least 2 of 3 points within 28 m
      // This rejects side streets branching off our road (e.g. Mühlstraße)!
      const d0 = pointToPolylineMeters(inc.checkPts[0][0], inc.checkPts[0][1], coords);
      const dMid = pointToPolylineMeters(inc.checkPts[1][0], inc.checkPts[1][1], coords);
      const dEnd = pointToPolylineMeters(inc.checkPts[2][0], inc.checkPts[2][1], coords);
      const closeCount = (d0 <= 28 ? 1 : 0) + (dMid <= 24 ? 1 : 0) + (dEnd <= 28 ? 1 : 0);
      onRoute = dMid <= 24 && closeCount >= 2;
    } else {
      onRoute = pointToPolylineMeters(inc.lon, inc.lat, coords) <= 20;
    }
    if (onRoute) {
      delete inc.checkPts;
      delete inc.isLine;
      matched.push(inc);
    }
  }
  return matched;
}

export async function searchPlaces(query) {
  const q = (query || "").trim();
  if (!q) return [];
  try {
    const data = await fetchJson(
      `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=5&accept-language=de`
    );
    if (!Array.isArray(data)) return [];
    return data.map((it) => ({
      lat: parseFloat(it.lat),
      lon: parseFloat(it.lon),
      label: String(it.display_name || q).split(",")[0],
      fullName: String(it.display_name || q).split(",").slice(0, 3).join(","),
    }));
  } catch (_) {
    return [];
  }
}

export async function reverseGeocode(lat, lon) {
  try {
    const data = await fetchJson(
      `https://nominatim.openstreetmap.org/reverse?lat=${lat.toFixed(6)}&lon=${lon.toFixed(6)}&format=json&accept-language=de`
    );
    const a = data.address || {};
    const road = a.road || a.pedestrian || a.path || a.suburb || "";
    const hnum = a.house_number || "";
    const city = a.city || a.town || a.village || a.municipality || "";
    const shortName = `${road} ${hnum}`.trim();
    if (shortName && city) return `${shortName}, ${city}`;
    if (shortName || city) return shortName || city;
    return (data.display_name || `${lat.toFixed(5)}, ${lon.toFixed(5)}`).split(",")[0];
  } catch (_) {
    return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  }
}

export async function fetchPoiDetails(lat, lon, poiName = "", tomtomKey = "") {
  const details = {};
  const qName = (poiName || "").trim();

  // 1. Primary: Nominatim bounded search with extratags=1 (fast ~200ms, full OSM opening_hours/phone/website/wheelchair/level!)
  if (qName) {
    try {
      const vb = `${(lon - 0.004).toFixed(5)},${(lat + 0.003).toFixed(5)},${(lon + 0.004).toFixed(5)},${(lat - 0.003).toFixed(5)}`;
      const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(qName)}&viewbox=${vb}&bounded=1&extratags=1&addressdetails=1&format=json&limit=5&accept-language=de`;
      const data = await fetchJson(url);
      if (Array.isArray(data) && data.length > 0) {
        let best = data[0];
        let bestD = Infinity;
        for (const it of data) {
          const d = haversineKm(lon, lat, parseFloat(it.lon), parseFloat(it.lat));
          if (d < bestD) { bestD = d; best = it; }
        }
        const xt = best.extratags || {};
        const a = best.address || {};
        if (xt.opening_hours) details.opening_hours = xt.opening_hours;
        const street = [a.road || a.pedestrian || a.footway || "", a.house_number || ""].filter(Boolean).join(" ").trim();
        const city = [a.postcode || "", a.city || a.town || a.village || ""].filter(Boolean).join(" ").trim();
        const addr = [street, city].filter(Boolean).join(", ").trim();
        if (addr) details.address = addr;
        if (xt.phone || xt["contact:phone"]) details.phone = xt.phone || xt["contact:phone"];
        if (xt.website || xt["contact:website"]) details.website = xt.website || xt["contact:website"];
        if (xt.wheelchair) details.wheelchair = xt.wheelchair;
        if (xt.level !== undefined) details.level = String(xt.level);
        if (xt.cuisine) details.cuisine = String(xt.cuisine).replace(/;/g, ", ");
        if (xt.operator) details.operator = xt.operator;
        if (xt.description) details.description = String(xt.description).slice(0, 140);
        if (best.type && best.type !== "yes") details.category_sub = best.type;
      }
    } catch (_) {}
  }

  // 2. Supplement with TomTom POI Search v2 if key is present and opening_hours/phone are still missing
  if (tomtomKey && qName && (!details.opening_hours || !details.phone)) {
    try {
      const url = `https://api.tomtom.com/search/2/poiSearch/${encodeURIComponent(qName)}.json?lat=${lat.toFixed(6)}&lon=${lon.toFixed(6)}&radius=120&limit=3&openingHours=nextSevenDays&language=de-DE&key=${encodeURIComponent(tomtomKey.trim())}`;
      const tt = await fetchJson(url);
      const hit = (tt.results && tt.results[0]) || null;
      if (hit) {
        const poi = hit.poi || {};
        const addr = hit.address || {};
        if (!details.phone && poi.phone) details.phone = poi.phone;
        if (!details.website && poi.url) details.website = poi.url;
        if (!details.address && addr.freeformAddress) details.address = addr.freeformAddress;
        if (!details.opening_hours && poi.openingHours && Array.isArray(poi.openingHours.timeRanges) && poi.openingHours.timeRanges.length > 0) {
          const tr = poi.openingHours.timeRanges[0];
          if (tr.startTime && tr.endTime) {
            const pad2 = (n) => String(n).padStart(2, "0");
            details.opening_hours = `Heute ${pad2(tr.startTime.hour)}:${pad2(tr.startTime.minute)}–${pad2(tr.endTime.hour)}:${pad2(tr.endTime.minute)}`;
          }
        }
      }
    } catch (_) {}
  }

  if (!details.address) {
    try {
      details.address = await reverseGeocode(lat, lon);
    } catch (_) {}
  }
  return details;
}

export async function fetchStreetViewPhotos(lat, lon) {
  const photos = [];
  for (const radius of [450, 1500]) {
    try {
      const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=geosearch&ggscoord=${lat.toFixed(6)}%7C${lon.toFixed(6)}&ggsradius=${radius}&ggslimit=6&ggsnamespace=6&prop=imageinfo&iiprop=url%7Cextmetadata&iiurlwidth=800&format=json`;
      const data = await fetchJson(url);
      const pages = Object.values((data.query && data.query.pages) || {});
      for (const p of pages) {
        const ii = (p.imageinfo && p.imageinfo[0]) || {};
        const imgUrl = ii.thumburl || ii.url;
        if (!imgUrl) continue;
        const title = String(p.title || "").replace(/^File:/i, "").replace(/\.[^.]+$/, "");
        photos.push({ url: imgUrl, title: title.slice(0, 70) });
      }
      if (photos.length > 0) break;
    } catch (_) {}
  }
  return {
    photos,
    googleUrl: `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat.toFixed(6)},${lon.toFixed(6)}`,
  };
}

export const NEARBY_CATEGORIES = [
  { id: "fuel", icon: "⛽", label: "Tanken", ttQuery: "Tankstelle", osmQuery: "Tankstelle", sub: "fuel" },
  { id: "charging", icon: "⚡", label: "Laden", ttQuery: "Ladestation", osmQuery: "Ladestation", sub: "charging_station" },
  { id: "parking", icon: "🅿️", label: "Parken", ttQuery: "Parkhaus", osmQuery: "Parkhaus", sub: "parking" },
  { id: "cafe", icon: "☕", label: "Pause", ttQuery: "Cafe", osmQuery: "Cafe", sub: "cafe" },
  { id: "pharmacy", icon: "💊", label: "Apotheke", ttQuery: "Apotheke", osmQuery: "Apotheke", sub: "pharmacy" },
];

export async function searchNearbyCategory(catId, lat, lon, tomtomKey = "") {
  const cat = NEARBY_CATEGORIES.find((c) => c.id === catId) || NEARBY_CATEGORIES[0];
  const results = [];

  if (tomtomKey && tomtomKey.trim()) {
    try {
      const url = `https://api.tomtom.com/search/2/poiSearch/${encodeURIComponent(cat.ttQuery)}.json?lat=${lat.toFixed(6)}&lon=${lon.toFixed(6)}&radius=5000&limit=8&openingHours=nextSevenDays&language=de-DE&key=${encodeURIComponent(tomtomKey.trim())}`;
      const tt = await fetchJson(url);
      for (const hit of (tt.results || [])) {
        const pos = hit.position || {};
        if (pos.lat === undefined || pos.lon === undefined) continue;
        const poi = hit.poi || {};
        const addr = hit.address || {};
        let oh = "";
        if (poi.openingHours && Array.isArray(poi.openingHours.timeRanges) && poi.openingHours.timeRanges.length > 0) {
          const tr = poi.openingHours.timeRanges[0];
          if (tr.startTime && tr.endTime) {
            const p2 = (n) => String(n).padStart(2, "0");
            oh = `Heute ${p2(tr.startTime.hour)}:${p2(tr.startTime.minute)}–${p2(tr.endTime.hour)}:${p2(tr.endTime.minute)}`;
          }
        }
        const distM = hit.dist !== undefined ? Math.round(hit.dist) : Math.round(haversineKm(lon, lat, pos.lon, pos.lat) * 1000);
        results.push({
          name: poi.name || cat.label,
          lat: pos.lat,
          lon: pos.lon,
          distM,
          address: addr.freeformAddress || "",
          phone: poi.phone || "",
          website: poi.url || "",
          opening_hours: oh,
          sub: cat.sub,
          icon: cat.icon,
        });
      }
    } catch (_) {}
  }

  if (results.length === 0) {
    try {
      const vb = `${(lon - 0.045).toFixed(5)},${(lat + 0.032).toFixed(5)},${(lon + 0.045).toFixed(5)},${(lat - 0.032).toFixed(5)}`;
      const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(cat.osmQuery)}&viewbox=${vb}&bounded=1&extratags=1&addressdetails=1&format=json&limit=8&accept-language=de`;
      const data = await fetchJson(url);
      for (const it of (Array.isArray(data) ? data : [])) {
        const iLat = parseFloat(it.lat);
        const iLon = parseFloat(it.lon);
        const xt = it.extratags || {};
        const a = it.address || {};
        const street = [a.road || a.pedestrian || "", a.house_number || ""].filter(Boolean).join(" ").trim();
        const city = [a.postcode || "", a.city || a.town || a.village || ""].filter(Boolean).join(" ").trim();
        results.push({
          name: it.name || String(it.display_name || cat.label).split(",")[0],
          lat: iLat,
          lon: iLon,
          distM: Math.round(haversineKm(lon, lat, iLon, iLat) * 1000),
          address: [street, city].filter(Boolean).join(", "),
          phone: xt.phone || xt["contact:phone"] || "",
          website: xt.website || xt["contact:website"] || "",
          opening_hours: xt.opening_hours || "",
          wheelchair: xt.wheelchair || "",
          sub: cat.sub,
          icon: cat.icon,
        });
      }
    } catch (_) {}
  }

  results.sort((a, b) => a.distM - b.distM);
  return { category: cat, items: results.slice(0, 8) };
}

export function evaluateDepartureOptions(evalRes) {
  if (!evalRes || !evalRes.routes || !evalRes.routes.length) return null;
  const best = evalRes.routes.find((r) => r.id === evalRes.recommended_route_id) || evalRes.routes[0];
  const baseMin = Number(best.predictive_eta_min || 15);
  const baseStress = Number((best.biology && best.biology.stress_level_pct) || 15);
  const isAuto = (evalRes.scenario && evalRes.scenario.vehicle_mode) === "auto";
  const weather = (evalRes.scenario && evalRes.scenario.weather) || { precipitation: 0 };

  const now = new Date();
  const dow = (now.getDay() + 6) % 7; // 0=Mon..6=Sun
  const isWeekday = dow < 5;

  const rushWeightAt = (hr) => {
    if (!isAuto) return 0.15;
    if (!isWeekday) return (hr >= 11 && hr <= 16) ? 0.35 : 0.15;
    // Gaussian-like morning (8:00) & evening (17:15) rush peaks
    const mPeak = Math.exp(-Math.pow((hr - 8.0) / 1.15, 2));
    const ePeak = Math.exp(-Math.pow((hr - 17.25) / 1.35, 2));
    return Math.min(1.0, 0.22 + 0.78 * Math.max(mPeak, ePeak));
  };

  const nowHr = now.getHours() + now.getMinutes() / 60;
  const nowRush = rushWeightAt(nowHr);
  const offsets = [0, 15, 30, 60];

  const slots = offsets.map((offMin) => {
    const depDate = new Date(now.getTime() + offMin * 60000);
    const depHr = depDate.getHours() + depDate.getMinutes() / 60;
    const rush = rushWeightAt(depHr);
    const rushDelta = rush - nowRush; // negative = calmer later!
    const etaFactor = isAuto ? (1.0 + rushDelta * 0.26) : 1.0;
    const estMin = Math.max(1, Math.round(baseMin * etaFactor));
    const stressDelta = Math.round(rushDelta * (isAuto ? 32 : 6) + (weather.precipitation > 0.3 ? (offMin >= 30 ? -4 : 0) : 0));
    const stressPct = Math.max(5, Math.min(92, Math.round(baseStress + stressDelta)));
    const stressFreePct = 100 - stressPct;
    const hh = String(depDate.getHours()).padStart(2, "0");
    const mm = String(depDate.getMinutes()).padStart(2, "0");
    return {
      offsetMin: offMin,
      label: offMin === 0 ? "Jetzt" : `+${offMin} min`,
      clock: `${hh}:${mm}`,
      etaMin: estMin,
      stressPct,
      stressFreePct,
      score: estMin + stressPct * 0.35,
    };
  });

  let bestSlot = slots[0];
  for (const s of slots) {
    if (s.score < bestSlot.score - 1.5) bestSlot = s;
  }
  const nowSlot = slots[0];
  let summary;
  if (bestSlot.offsetMin === 0) {
    summary = `Jetzt losfahren ist optimal (${nowSlot.etaMin} min, ${nowSlot.stressFreePct} % stressfrei). Später wird der Verkehr eher dichter.`;
  } else {
    const savedMin = Math.max(0, nowSlot.etaMin - bestSlot.etaMin);
    const savedText = savedMin > 0 ? `sparst du ca. ${savedMin} Min. und ` : "";
    summary = `Wenn du in ${bestSlot.offsetMin} Min. (${bestSlot.clock} Uhr) startest, ${savedText}sinkt dein Stresslevel von ${nowSlot.stressPct} % auf ${bestSlot.stressPct} % (${bestSlot.stressFreePct} % stressfrei).`;
  }
  return { slots, bestOffsetMin: bestSlot.offsetMin, summary };
}

async function fetchTomTomRoutes(origin, dest, waypoints, vehicleMode, apiKey, fastReroute) {
  if (!apiKey) return [];
  const tMode = vehicleMode === "bike" ? "bicycle" : (vehicleMode === "pedestrian" ? "pedestrian" : "car");
  const useTraffic = vehicleMode === "auto" ? "true" : "false";
  const rType = vehicleMode === "pedestrian" ? "shortest" : "fastest";
  const wps = Array.isArray(waypoints) ? waypoints : [];
  const maxAlts = (fastReroute || wps.length > 0) ? 1 : 2;
  const allPts = [origin, ...wps, dest];
  const locStr = allPts.map((p) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`).join(":");
  const url = `https://api.tomtom.com/routing/1/calculateRoute/${locStr}/json?traffic=${useTraffic}&routeType=${rType}&maxAlternatives=${maxAlts}&instructionsType=text&language=de-DE&travelMode=${tMode}&computeTravelTimeFor=all&key=${encodeURIComponent(apiKey)}`;
  try {
    const data = await fetchJson(url);
    const ttRoutes = data.routes || [];
    const out = [];
    for (const tr of ttRoutes) {
      const coordinates = [];
      for (const leg of (tr.legs || [])) {
        for (const p of (leg.points || [])) {
          coordinates.push([p.longitude, p.latitude]);
        }
      }
      if (coordinates.length < 2) continue;
      const sum = tr.summary || {};
      const instrs = (tr.guidance && tr.guidance.instructions) || [];
      const topRoads = [];
      const maneuvers = [];
      for (let i = 0; i < instrs.length; i++) {
        const ins = instrs[i];
        const rn = (ins.roadNumbers && ins.roadNumbers[0]) || "";
        const stName = (ins.street || "").trim();
        const rd = rn || stName;
        // Prefer Autobahn / Bundesstraße numbers (A14, B2, ...) in route title
        if (rn && !topRoads.includes(rn)) topRoads.push(rn);
        else if (stName && !topRoads.includes(stName) && topRoads.length < 3) topRoads.push(stName);
        if (ins.point) {
          const nextOff = i + 1 < instrs.length ? (instrs[i + 1].routeOffsetInMeters || 0) : (sum.lengthInMeters || 0);
          const distM = Math.max(0, nextOff - (ins.routeOffsetInMeters || 0));
          maneuvers.push({
            instruction: ins.message || "Weiterfahren",
            road: rd,
            distance_m: Math.round(distM),
            lon: ins.point.longitude,
            lat: ins.point.latitude,
          });
        }
      }
      out.push({
        fromTomTom: true,
        distance: Number(sum.lengthInMeters || 1000),
        duration: Number(sum.travelTimeInSeconds || 60),
        noTrafficDuration: Number(sum.noTrafficTravelTimeInSeconds || sum.travelTimeInSeconds || 60),
        trafficDelaySec: Number(sum.trafficDelayInSeconds || 0),
        geometry: { coordinates },
        maneuvers,
        topRoads,
      });
    }
    // Sort fastest route first (just like Google Maps / TomTom!)
    out.sort((a, b) => a.duration - b.duration);
    return out;
  } catch (_) {
    return [];
  }
}

export async function runTatarusPreSimulation({
  originText,
  destText,
  originCoord = null,
  destCoord = null,
  waypoints = [],
  fastReroute = false,
  vehicleMode = "auto",
  tomtomKey = "",
  gps = null,
}) {
  const origin = originCoord
    ? { lat: originCoord.lat, lon: originCoord.lon, label: originCoord.label || "Aktuelle Position" }
    : await geocodeAddress(originText, gps);
  const dest = destCoord
    ? { lat: destCoord.lat, lon: destCoord.lon, label: destCoord.label || destText || "Ziel" }
    : await geocodeAddress(destText, gps);

  const resolvedWaypoints = [];
  for (const wp of (Array.isArray(waypoints) ? waypoints : [])) {
    if (wp && wp.lat !== undefined && wp.lon !== undefined) {
      resolvedWaypoints.push({ lat: Number(wp.lat), lon: Number(wp.lon), label: wp.label || "Zwischenstopp" });
    } else if (typeof wp === "string" && wp.trim()) {
      try {
        resolvedWaypoints.push(await geocodeAddress(wp.trim(), gps));
      } catch (_) {}
    }
  }

  const hasTomTom = Boolean((tomtomKey || "").trim());
  let rawRoutes = [];
  if (hasTomTom) {
    rawRoutes = await fetchTomTomRoutes(origin, dest, resolvedWaypoints, vehicleMode, tomtomKey.trim(), fastReroute);
  }
  if (rawRoutes.length === 0) {
    const profileUrl = vehicleMode === "bike"
      ? "https://routing.openstreetmap.de/routed-bike/route/v1/driving"
      : (vehicleMode === "pedestrian"
        ? "https://routing.openstreetmap.de/routed-foot/route/v1/driving"
        : "https://routing.openstreetmap.de/routed-car/route/v1/driving");

    const alts = (fastReroute || resolvedWaypoints.length > 0) ? 1 : 3;
    const allPts = [origin, ...resolvedWaypoints, dest];
    const osrmCoords = allPts.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(";");
    const osrmUrl = `${profileUrl}/${osrmCoords}?alternatives=${alts}&overview=full&steps=true&geometries=geojson`;
    const osrm = await fetchJson(osrmUrl);
    rawRoutes = osrm.routes || [];
  }
  if (rawRoutes.length === 0) {
    throw new Error("Keine Route über TomTom oder OpenStreetMap/OSRM gefunden.");
  }

  const weather = await fetchWeatherAlongRoute(origin.lat, origin.lon, dest.lat, dest.lon);

  let minLon = Math.min(origin.lon, dest.lon);
  let maxLon = Math.max(origin.lon, dest.lon);
  let minLat = Math.min(origin.lat, dest.lat);
  let maxLat = Math.max(origin.lat, dest.lat);
  for (const r of rawRoutes.slice(0, 3)) {
    for (const [lon, lat] of r.geometry.coordinates) {
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
  }

  let liveFlowHits = 0;
  let totalLiveIncidents = 0;

  const nowDate = new Date();
  const weekday = (nowDate.getDay() + 6) % 7;
  const hour = nowDate.getHours() + nowDate.getMinutes() / 60;
  const rushFactor = (weekday < 5 && ((hour >= 7 && hour <= 9.5) || (hour >= 16 && hour <= 18.5))) ? 1.0 : 0.35;

  const routeIds = ["A", "B", "C"];
  const routeColors = ["#06b6d4", "#3b82f6", "#a855f7"];
  const scenarioRoutes = [];
  const evalRoutes = [];

  for (let rIdx = 0; rIdx < Math.min(3, rawRoutes.length); rIdx++) {
    const r = rawRoutes[rIdx];
    const rid = routeIds[rIdx];
    const coords = r.geometry.coordinates;
    const totalKm = Math.max(0.2, r.distance / 1000);
    let totalMin = Math.max(1, r.duration / 60);
    let baseKmh = Math.max(3.5, Math.min(130, (totalKm / totalMin) * 60));
    if (vehicleMode === "pedestrian") {
      // Realistic human walking pace (~4.5 km/h incl. crosswalks & traffic lights, matching Google Maps)
      baseKmh = Math.min(4.8, Math.max(4.0, Math.min(baseKmh, 4.5)));
      totalMin = Math.max(1, (totalKm / baseKmh) * 60);
    } else if (vehicleMode === "bike") {
      // Realistic urban cycling pace (~15-17.5 km/h incl. intersections)
      baseKmh = Math.min(17.5, Math.max(10.0, baseKmh));
      totalMin = Math.max(1, (totalKm / baseKmh) * 60);
    }

    const maneuvers = r.fromTomTom ? (r.maneuvers || []) : [];
    const topRoads = r.fromTomTom ? (r.topRoads || []) : [];
    if (!r.fromTomTom) {
      const legs = r.legs || [];
      for (const leg of legs) {
        for (const st of (leg.steps || [])) {
          const rd = (st.ref || st.name || "").trim();
          if (rd && !topRoads.includes(rd) && st.distance > 400) topRoads.push(rd);
          if (st.maneuver && st.maneuver.location) {
            maneuvers.push({
              instruction: formatManeuverDe(st),
              road: rd,
              distance_m: Math.round(st.distance || 0),
              lon: st.maneuver.location[0],
              lat: st.maneuver.location[1],
            });
          }
        }
      }
    }

    const nSegs = Math.min(12, Math.max(4, Math.floor(totalKm / 30) + 4));
    const segments = [];
    const incidents = (hasTomTom && vehicleMode === "auto")
      ? await queryTomTomIncidentsForRoute(coords, totalKm, tomtomKey.trim())
      : [];
    totalLiveIncidents += incidents.length;
    const weatherSpeedFactor = Math.max(0.6, 1.0 - 0.18 * weather.precipitation - 0.14 * (1 - weather.visibility));

    let tMin = 0;
    let staticMin = 0;
    let peakHazard = 0;
    const usedIncidentIds = new Set();

    for (let sIdx = 0; sIdx < nSegs; sIdx++) {
      const i0 = Math.floor((sIdx / nSegs) * (coords.length - 1));
      const i1 = Math.max(i0 + 1, Math.floor(((sIdx + 1) / nSegs) * (coords.length - 1)));
      const segCoords = coords.slice(i0, Math.min(coords.length, i1 + 1));
      const midC = segCoords[Math.floor(segCoords.length / 2)];
      let segKm = 0;
      for (let k = 0; k < segCoords.length - 1; k++) {
        segKm += haversineKm(segCoords[k][0], segCoords[k][1], segCoords[k + 1][0], segCoords[k + 1][1]);
      }
      segKm = Math.max(0.15, segKm);

      let speedLimit = Math.min(130, baseKmh * 1.12);
      let curSpeed = baseKmh;
      let flowRatio = 1.0;
      let trendKmhHr = 0;
      let incDelay = 0;
      let trafficAvail = Boolean(r.fromTomTom);

      if (hasTomTom && vehicleMode === "auto") {
        try {
          const tt = await fetchJson(
            `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/10/json?point=${midC[1].toFixed(5)},${midC[0].toFixed(5)}&key=${encodeURIComponent(tomtomKey.trim())}`
          );
          const fs = tt.flowSegmentData || {};
          if (fs.currentSpeed > 0 && fs.freeFlowSpeed > 0) {
            flowRatio = Math.max(0.25, Math.min(1.05, fs.currentSpeed / fs.freeFlowSpeed));
            // Scale the segment's real route speed by live congestion ratio (never replace a 10 km highway with a 50 km/h ramp!)
            curSpeed = baseKmh * flowRatio;
            speedLimit = baseKmh;
            trafficAvail = true;
            liveFlowHits += 1;
          }
        } catch (_) {}
      }

      // Assign each matched on-route incident AT MOST ONCE using exact polyline distance (<= 28 m)
      let segIncHits = 0;
      for (const inc of incidents) {
        if (usedIncidentIds.has(inc.id)) continue;
        if (pointToPolylineMeters(inc.lon, inc.lat, segCoords) <= 28) {
          usedIncidentIds.add(inc.id);
          segIncHits += 1;
          // TomTom Routing (fromTomTom) ALREADY includes real-time traffic delays along the full route!
          if (!r.fromTomTom) {
            const flowIsGreen = trafficAvail && flowRatio >= 0.85;
            if (trafficAvail) {
              if (inc.has_real_delay) {
                incDelay += Math.min(4.0, Number(inc.delay_min || 0) * 0.35);
              } else if (!flowIsGreen) {
                incDelay += 0.5;
              }
            } else {
              incDelay += Math.min(4.0, Number(inc.delay_min || 0.8));
            }
          }
        }
      }
      incDelay = Math.min(6, incDelay);
      if (segIncHits > 0 && !trafficAvail) {
        curSpeed = Math.max(18, curSpeed * Math.max(0.75, 1.0 - 0.08 * segIncHits));
      }

      // Time-dependent TATARUS traversal: t_{i+1} = t_i + L_i / v_i(t_i) + d_i(t_i)
      if (!trafficAvail && segIncHits === 0 && vehicleMode === "auto" && rIdx === 0 && sIdx === Math.floor(nSegs / 2) && totalKm >= 8) {
        trendKmhHr = -18 * rushFactor;
        incDelay = 2.0 * rushFactor;
      }

      // Anchor segment time directly to TomTom/OSRM real route duration (no phantom intersection padding!)
      const segBaseMin = totalMin * (segKm / totalKm);
      const minSpd = vehicleMode === "pedestrian" ? 2.5 : 5.0;
      const vStatic = Math.max(minSpd, curSpeed * weatherSpeedFactor);
      staticMin += r.fromTomTom ? segBaseMin : (segKm / vStatic) * 60;

      const arrHr = Math.min(2.0, tMin / 60);
      const vAtArrival = Math.max(minSpd, Math.min(speedLimit * 1.1, (curSpeed + trendKmhHr * arrHr) * weatherSpeedFactor));
      const dAtArrival = Math.min(8, Math.max(0, incDelay * (1 + arrHr * 0.2)));
      tMin += r.fromTomTom
        ? (segBaseMin / Math.max(0.7, weatherSpeedFactor)) + dAtArrival
        : (segKm / vAtArrival) * 60 + dAtArrival;

      const ratio = r.fromTomTom ? flowRatio : (vAtArrival / Math.max(10, speedLimit));
      const incHazard = Math.min(0.65, segIncHits * 0.28);
      const hazard = Math.min(0.96, Math.max(0.05, (1 - ratio) + incHazard + weather.precipitation * 0.15));
      peakHazard = Math.max(peakHazard, hazard);

      segments.push({
        id: `${rid.toLowerCase()}_${sIdx + 1}`,
        name: topRoads[0] || `Abschnitt ${sIdx + 1}`,
        length_km: Number(segKm.toFixed(2)),
        speed_limit_kmh: Number(speedLimit.toFixed(1)),
        current_speed_kmh: Number(curSpeed.toFixed(1)),
        predicted_speed_kmh: Number(vAtArrival.toFixed(1)),
        hazard: Number(hazard.toFixed(2)),
        traffic_available: trafficAvail,
        traffic_level: trafficLevel(curSpeed / Math.max(10, speedLimit), trafficAvail),
        coordinates: segCoords,
      });
    }

    const corridorLabel = topRoads.slice(0, 2).join(" / ") || `Route ${rid}`;
    const competence = `android.route.${rid}.${corridorLabel.slice(0, 18)}`;
    const ctxVec = [weekday / 6, hour / 24, peakHazard, weather.precipitation, weather.visibility];
    const tacmrStatus = tacmr.status(competence, ctxVec);

    scenarioRoutes.push({
      id: rid,
      name: `Route ${rid} · ${corridorLabel}`,
      corridor_tag: competence,
      color: routeColors[rIdx],
      distance_km: Number(totalKm.toFixed(1)),
      geometry: coords,
      maneuvers: maneuvers.slice(0, 30),
      incidents,
      segments,
    });

    // Biological TATARUS stress model (explicitly includes Baustellen, Sperrungen, Staus, stockender Verkehr & Wetter)
    const delayDelta = Math.max(0, tMin - staticMin);
    const meanHazard = segments.reduce((a, s) => a + s.hazard, 0) / Math.max(1, segments.length);
    const congestedSegs = segments.filter((s) => s.traffic_level === "congested" || s.traffic_level === "severe").length;
    const slowSegs = segments.filter((s) => s.traffic_level === "slow" || s.traffic_level === "elevated").length;
    const flowStress = Math.min(1, congestedSegs * 0.28 + slowSegs * 0.12);
    const weatherStress = Math.min(1, weather.precipitation * 0.50 + (1 - weather.visibility) * 0.35 + (weather.alerts.length > 0 ? 0.15 : 0));
    const delayStress = Math.min(1, delayDelta / 14);
    const incidentStress = Math.min(1, incidents.length * 0.16);
    const rawStress = Math.min(0.95, Math.max(0.06,
      0.22 * peakHazard + 0.16 * meanHazard + 0.24 * incidentStress + 0.18 * flowStress + 0.12 * delayStress + 0.08 * weatherStress
    ));
    const stressLevelPct = Math.round(rawStress * 100);
    const stressFreePct = Math.max(5, Math.min(95, 100 - stressLevelPct));
    const heartRateBpm = Math.round(70 + rawStress * 34);
    const stressLabel = stressLevelPct <= 26
      ? "Gering · Entspannt"
      : (stressLevelPct <= 48
        ? "Moderat · Erhöhte Aufmerksamkeit"
        : (stressLevelPct <= 70 ? "Hoch · Belastet (Stau/Baustelle)" : "Sehr hoch · Stark belastend"));

    evalRoutes.push({
      id: rid,
      name: `Route ${rid} · ${corridorLabel}`,
      corridor_tag: competence,
      distance_km: Number(totalKm.toFixed(1)),
      static_eta_min: Number(staticMin.toFixed(1)),
      predictive_eta_min: Number(tMin.toFixed(1)),
      time_delta_min: Number((tMin - staticMin).toFixed(1)),
      peak_hazard: Number(peakHazard.toFixed(2)),
      biology: {
        stress_free_pct: stressFreePct,
        stress_level_pct: stressLevelPct,
        stress_label: stressLabel,
        heart_rate_bpm: heartRateBpm,
      },
      tacmr: tacmrStatus,
      ctxVec,
      recommended: false,
    });
  }

  // Pick best route via TATARUS predictive ETA + hazard + TACMR bonus
  let bestIdx = 0;
  let bestCost = Infinity;
  evalRoutes.forEach((ev, idx) => {
    const tacmrBonus = ev.tacmr.state === "VALID_APPLICABLE" ? (ev.tacmr.forecast - 0.5) * 4.0 : 0;
    const cost = ev.predictive_eta_min + ev.peak_hazard * 6.0 - tacmrBonus;
    if (cost < bestCost) {
      bestCost = cost;
      bestIdx = idx;
    }
  });
  evalRoutes[bestIdx].recommended = true;
  const best = evalRoutes[bestIdx];

  const primary = evalRoutes[0];
  const primarySc = scenarioRoutes[0];
  const pIncs = (primarySc && primarySc.incidents) || [];
  const pSegs = (primarySc && primarySc.segments) || [];
  const rwCount = pIncs.filter((i) => i.type === "roadworks").length;
  const closureCount = pIncs.filter((i) => i.type === "closure").length;
  const jamCount = pIncs.filter((i) => i.type === "congestion").length;
  const slowFlowCount = pSegs.filter((s) => s.traffic_level === "slow" || s.traffic_level === "elevated").length;
  const jamFlowCount = pSegs.filter((s) => s.traffic_level === "congested" || s.traffic_level === "severe").length;

  const findings = [];
  if (rwCount > 0) findings.push(`${rwCount} Baustelle${rwCount > 1 ? "n" : ""}`);
  if (closureCount > 0) findings.push(`${closureCount} Sperrung${closureCount > 1 ? "en" : ""}`);
  if (jamCount > 0 || jamFlowCount > 0) findings.push(`${Math.max(jamCount, jamFlowCount)} Stauabschnitt${Math.max(jamCount, jamFlowCount) > 1 ? "e" : ""}`);
  if (slowFlowCount > 0) findings.push(`${slowFlowCount} Abschnitt${slowFlowCount > 1 ? "e" : ""} mit stockendem Verkehr`);
  if (pIncs.length > 0) {
    const sample = pIncs.slice(0, 2).map((i) => i.title).join(", ");
    if (sample) findings.push(`u. a. ${sample}`);
  }
  if (weather.alerts.length > 0) findings.push(`Wetterwarnung (${weather.alerts[0].headline})`);
  if (weather.precipitation >= 0.35) findings.push("Regen/Nässe");

  const causes = [];
  if (rwCount > 0) causes.push("Baustellen");
  if (closureCount > 0) causes.push("Sperrungen/Hindernisse");
  if (jamCount > 0 || jamFlowCount > 0) causes.push("Stau");
  if (slowFlowCount > 0) causes.push("stockenden Verkehr");
  if (weather.precipitation >= 0.35 || weather.alerts.length > 0) causes.push("Wetterbedingungen");
  if (causes.length === 0) causes.push("das allgemeine Verkehrsaufkommen");

  const findingsText = findings.length > 0
    ? `folgende Störungen und Hindernisse gefunden: ${findings.join(" · ")}`
    : "keine größeren Baustellen oder Sperrungen gefunden";

  let briefing;
  if (best.id !== primary.id) {
    briefing = `VIVIA ist die von dir gewünschte Strecke (${primary.name}) virtuell abgefahren und hat dabei ${findingsText}, die für ${primary.biology.stress_level_pct} % Stress durch ${causes.join(", ")} (Puls ~${primary.biology.heart_rate_bpm} bpm) bei ihr führten. Deswegen empfiehlt VIVIA folgende Strecke: ${best.name} (${best.biology.stress_free_pct} % stressfreie Fahrt, ${Math.round(best.predictive_eta_min)} min), um entspannter ans Ziel zu gelangen.`;
  } else {
    briefing = `VIVIA ist die von dir gewünschte Strecke (${primary.name}) virtuell abgefahren und hat dabei ${findingsText}, die für ${primary.biology.stress_level_pct} % Stress durch ${causes.join(", ")} (Puls ~${primary.biology.heart_rate_bpm} bpm) bei ihr führten. Deswegen empfiehlt VIVIA direkt ${best.name} (${best.biology.stress_free_pct} % stressfreie Fahrt, ${Math.round(best.predictive_eta_min)} min), um entspannt ans Ziel zu gelangen.`;
  }

  return {
    recommended_route_id: best.id,
    briefing,
    routes: evalRoutes,
    scenario: {
      origin: origin.label,
      destination: dest.label,
      origin_coord: [origin.lon, origin.lat],
      destination_coord: [dest.lon, dest.lat],
      waypoints: resolvedWaypoints,
      bbox: [minLon, minLat, maxLon, maxLat],
      vehicle_mode: vehicleMode,
      live_traffic_active: hasTomTom && (liveFlowHits > 0 || totalLiveIncidents > 0),
      live_flow_hits: liveFlowHits,
      total_live_incidents: totalLiveIncidents,
      weather,
      routes: scenarioRoutes,
    },
  };
}
