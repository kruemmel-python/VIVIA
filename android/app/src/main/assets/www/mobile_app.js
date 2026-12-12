/* TATARUS Navigator Android — Google-Maps-Style Navigation Controller
 * Flow:
 * 1. User enters destination & taps "Starten"
 * 2. TATARUS runs its virtual test-drive simulation FIRST (holographic 3D probes + TACMR + Weather/Traffic)
 * 3. Bottom Sheet slides up with tested routes & TATARUS recommendation for user selection
 * 4. User taps "▶ Navigation starten" -> active Turn-by-Turn 3D Follow Navigation with GPS & Voice
 */

import {
  CONVOY_QUICK_MESSAGES,
  simulateReunificationMeetpoints,
  ViviaConvoyManager,
} from "./convoy_p2p.js";
import { buildIncidentTimeline, buildManeuverTimeline, TatarusGeoMap } from "./nav_map.js";
import {
  evaluateDepartureOptions,
  fetchPoiDetails,
  fetchStreetViewPhotos,
  reverseGeocode,
  runTatarusPreSimulation,
  searchNearbyCategory,
  searchPlaces,
  tacmr,
} from "./tatarus_engine.js";

const THEMES = ["dark", "light", "satellite"];

const app = {
  themeIdx: 0,
  camIs3D: true,
  vehicleMode: "auto",
  muted: false,
  tomtomKey: localStorage.getItem("tatarus_tomtom_key") || "",
  tts: {
    engine: localStorage.getItem("tatarus_android_tts_engine") || "",
    voice: localStorage.getItem("tatarus_android_tts_voice") || "",
    rate: parseFloat(localStorage.getItem("tatarus_android_tts_rate") || "1.0"),
    pitch: parseFloat(localStorage.getItem("tatarus_android_tts_pitch") || "1.0"),
  },
  gps: { available: false, lat: 51.3455, lon: 12.3821, speedKmh: 0, bearing: 0 },
  pendingLocateUser: false,
  userGpsMarker: null,
  result: null,
  selectedRouteId: "A",
  waypoints: [],
  activeNearbyCat: null,
  favorites: (() => {
    try {
      const f = JSON.parse(localStorage.getItem("vivia_favorites_v1") || "{}");
      return { home: f.home || "", work: f.work || "", places: Array.isArray(f.places) ? f.places : [] };
    } catch (_) {
      return { home: "", work: "", places: [] };
    }
  })(),
  probeAnim: { active: false, progress: 0, startTime: 0, durationMs: 2600 },
  nav: {
    active: false,
    routeId: "A",
    progress: 0,
    targetProgress: 0,
    currDistMeters: 0,
    totalMeters: 1,
    timeline: [],
    incidentTimeline: [],
    startedAtMs: 0,
    elapsedMin: 0,
    lastGpsIdx: 0,
    lastSpeechMs: 0,
    timerId: null,
    offRouteCount: 0,
    rerouting: false,
    lastRerouteMs: 0,
    destCoord: null,
  },
};

const el = {
  searchOverlay: document.getElementById("searchOverlay"),
  originInput: document.getElementById("originInput"),
  destInput: document.getElementById("destInput"),
  btnExplore: document.getElementById("btnExplore"),
  searchResults: document.getElementById("searchResults"),
  btnGo: document.getElementById("btnGo"),
  simOverlay: document.getElementById("simOverlay"),
  simSub: document.getElementById("simSub"),
  routeSheet: document.getElementById("routeSheet"),
  sheetMeta: document.getElementById("sheetMeta"),
  badgeWeather: document.getElementById("badgeWeather"),
  badgeTraffic: document.getElementById("badgeTraffic"),
  briefingBox: document.getElementById("briefingBox"),
  dwdBox: document.getElementById("dwdBox"),
  routeList: document.getElementById("routeList"),
  chkDemoDrive: document.getElementById("chkDemoDrive"),
  btnCancelSheet: document.getElementById("btnCancelSheet"),
  btnStartNav: document.getElementById("btnStartNav"),
  navTopBanner: document.getElementById("navTopBanner"),
  navArrow: document.getElementById("navArrow"),
  navInstruction: document.getElementById("navInstruction"),
  navNextSub: document.getElementById("navNextSub"),
  btnMute: document.getElementById("btnMute"),
  navBottomBar: document.getElementById("navBottomBar"),
  navEta: document.getElementById("navEta"),
  navDistSpeed: document.getElementById("navDistSpeed"),
  btnStopNav: document.getElementById("btnStopNav"),
  toast: document.getElementById("toast"),
  fabTheme: document.getElementById("fabTheme"),
  fabCam: document.getElementById("fabCam"),
  fabStreet: document.getElementById("fabStreet"),
  fabGps: document.getElementById("fabGps"),
  fabKey: document.getElementById("fabKey"),
  fabSettings: document.getElementById("fabSettings"),
  settingsModal: document.getElementById("settingsModal"),
  btnSettingsClose: document.getElementById("btnSettingsClose"),
  ttsEngineSelect: document.getElementById("ttsEngineSelect"),
  ttsVoiceSelect: document.getElementById("ttsVoiceSelect"),
  espeakStatus: document.getElementById("espeakStatus"),
  ttsRateRange: document.getElementById("ttsRateRange"),
  ttsRateVal: document.getElementById("ttsRateVal"),
  ttsPitchRange: document.getElementById("ttsPitchRange"),
  ttsPitchVal: document.getElementById("ttsPitchVal"),
  btnTestTts: document.getElementById("btnTestTts"),
  btnSaveTts: document.getElementById("btnSaveTts"),
  svCard: document.getElementById("svCard"),
  svPlace: document.getElementById("svPlace"),
  svImg: document.getElementById("svImg"),
  svEmpty: document.getElementById("svEmpty"),
  svCaption: document.getElementById("svCaption"),
  btnSvClose: document.getElementById("btnSvClose"),
  btnSvRotL: document.getElementById("btnSvRotL"),
  btnSvRotR: document.getElementById("btnSvRotR"),
  btnSvPrev: document.getElementById("btnSvPrev"),
  btnSvNext: document.getElementById("btnSvNext"),
  btnSvGoogle: document.getElementById("btnSvGoogle"),
  keyModal: document.getElementById("keyModal"),
  keyInput: document.getElementById("keyInput"),
  btnKeySave: document.getElementById("btnKeySave"),
  btnKeyClose: document.getElementById("btnKeyClose"),
  btnAddStop: document.getElementById("btnAddStop"),
  waypointChips: document.getElementById("waypointChips"),
  chipHome: document.getElementById("chipHome"),
  chipWork: document.getElementById("chipWork"),
  extraFavChips: document.getElementById("extraFavChips"),
  nearbyResults: document.getElementById("nearbyResults"),
  navHazardBanner: document.getElementById("navHazardBanner"),
  navSpeedSign: document.getElementById("navSpeedSign"),
  btnDepAdvisor: document.getElementById("btnDepAdvisor"),
  depAdvisorBox: document.getElementById("depAdvisorBox"),
  logbookSummary: document.getElementById("logbookSummary"),
  logbookCorridors: document.getElementById("logbookCorridors"),
  logbookList: document.getElementById("logbookList"),
  btnClearLogbook: document.getElementById("btnClearLogbook"),
  inputFavHome: document.getElementById("inputFavHome"),
  inputFavWork: document.getElementById("inputFavWork"),
  btnSaveHomeWork: document.getElementById("btnSaveHomeWork"),
  favManageList: document.getElementById("favManageList"),
};

let toastTimer = null;
function showToast(msg, ms = 3800) {
  if (toastTimer) clearTimeout(toastTimer);
  el.toast.textContent = msg;
  el.toast.classList.remove("hidden");
  toastTimer = setTimeout(() => el.toast.classList.add("hidden"), ms);
}

function normalizeForTts(text) {
  if (!text) return "";
  // Ensure TTS pronounces "Vivia" and "Tatarus" naturally instead of spelling all-caps letters!
  return String(text)
    .replace(/\bVIVIA\b/g, "Vivia")
    .replace(/\bTATARUS\b/g, "Tatarus");
}

function speak(text) {
  const spoken = normalizeForTts(text);
  if (app.muted || !spoken) return;
  if (window.AndroidTatarus && typeof window.AndroidTatarus.speak === "function") {
    window.AndroidTatarus.speak(spoken);
    return;
  }
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(spoken);
    u.lang = "de-DE";
    window.speechSynthesis.speak(u);
  }
}

const svState = { photos: [], idx: 0 };

function renderSvPhoto() {
  if (!svState.photos.length) {
    el.svImg.classList.add("hidden");
    el.svEmpty.classList.remove("hidden");
    el.svCaption.textContent = "Tipp: Mit ↺ / ↻ oder per Finger in der 3D-Straßenansicht umschauen.";
    return;
  }
  const p = svState.photos[svState.idx];
  el.svImg.src = p.url;
  el.svImg.classList.remove("hidden");
  el.svEmpty.classList.add("hidden");
  el.svCaption.textContent = `Foto ${svState.idx + 1}/${svState.photos.length}: ${p.title || "Umgebungsfoto"}`;
}

async function openStreetViewAt(lat, lon, label) {
  el.routeSheet.classList.add("hidden");
  el.svCard.classList.remove("hidden");
  el.svPlace.textContent = label || `${lat.toFixed(5)}° N, ${lon.toFixed(5)}° E`;
  el.svCaption.textContent = "Lade Straßenfotos…";
  svState.photos = [];
  svState.idx = 0;
  try {
    const data = await fetchStreetViewPhotos(lat, lon);
    svState.photos = data.photos || [];
    if (data.googleUrl) el.btnSvGoogle.href = data.googleUrl;
  } catch (_) {}
  renderSvPhoto();
}

const geoMap = new TatarusGeoMap("geoMap", {
  onError: (msg) => showToast(msg),
  onPoiLookup: async (lat, lon, poiName, updateDetails) => {
    const details = await fetchPoiDetails(lat, lon, poiName, app.tomtomKey);
    updateDetails(details);
  },
  onMapPick: async (lat, lon, updateLabel) => {
    const label = await reverseGeocode(lat, lon);
    updateLabel(label);
  },
  onPickOrigin: (lat, lon, label) => {
    el.originInput.value = `${label} [${lat.toFixed(5)}, ${lon.toFixed(5)}]`;
    el.routeSheet.classList.add("hidden");
    el.searchOverlay.classList.remove("hidden");
    showToast(`Start gesetzt: ${label}`, 2400);
  },
  onPickDestination: (lat, lon, label) => {
    el.destInput.value = `${label} [${lat.toFixed(5)}, ${lon.toFixed(5)}]`;
    showToast(`Ziel gesetzt: ${label} — starte VIVIA…`, 2400);
    startTatarusPreSimulation();
  },
  onAddWaypoint: (lat, lon, label) => addWaypointItem({ lat, lon, label }),
  onSaveFavorite: (lat, lon, label, icon) => saveFavoritePlace({ name: label, icon: icon || "⭐", lat, lon }),
  onOpenStreetView: (lat, lon, label) => openStreetViewAt(lat, lon, label),
});

function updateUserLocationDot(lat, lon) {
  if (!geoMap.map || typeof maplibregl === "undefined") return;
  if (!app.userGpsMarker) {
    const dot = document.createElement("div");
    dot.className = "user-gps-dot";
    app.userGpsMarker = new maplibregl.Marker({ element: dot }).setLngLat([lon, lat]).addTo(geoMap.map);
  } else {
    app.userGpsMarker.setLngLat([lon, lat]);
  }
}

function setUserLocationDotVisible(visible) {
  if (app.userGpsMarker && app.userGpsMarker.getElement) {
    app.userGpsMarker.getElement().style.display = visible ? "" : "none";
  }
}

function flyToUserLocation(lat, lon) {
  if (!geoMap.map) return;
  updateUserLocationDot(lat, lon);
  geoMap.map.easeTo({
    center: [lon, lat],
    zoom: 16.8,
    pitch: app.camIs3D ? 52 : 0,
    bearing: 0,
    duration: 800,
  });
}

// Receive live Android GPS updates from MainActivity (filtered for accuracy & smoothed against jitter)
let smoothedGpsLat = null;
let smoothedGpsLon = null;

window.__onAndroidGps = (lat, lon, speedKmh, bearing, accuracyM = 15) => {
  const spd = Math.max(0, speedKmh);
  // Outside active navigation: smooth raw GPS and suppress < 2.5 m stationary jitter
  if (smoothedGpsLat === null || smoothedGpsLon === null) {
    smoothedGpsLat = lat;
    smoothedGpsLon = lon;
  } else {
    const moveM = metricDistMeters(smoothedGpsLat, smoothedGpsLon, lat, lon);
    if (spd < 2.0 && moveM < 2.5) {
      // Stationary micro-jitter: keep stable dot
    } else {
      const alpha = moveM > 25 ? 0.85 : 0.45;
      smoothedGpsLat += (lat - smoothedGpsLat) * alpha;
      smoothedGpsLon += (lon - smoothedGpsLon) * alpha;
    }
  }

  app.gps = { available: true, lat: smoothedGpsLat, lon: smoothedGpsLon, rawLat: lat, rawLon: lon, speedKmh: spd, bearing, accuracyM };

  if (app.pendingLocateUser) {
    app.pendingLocateUser = false;
    flyToUserLocation(smoothedGpsLat, smoothedGpsLon);
    showToast("Dein Standort gefunden — Karte frei erkunden", 2400);
  }

  if (app.nav.active && !el.chkDemoDrive.checked && app.result) {
    // During active live navigation, updateRealGpsProgress map-matches & locks the 3D car to exact GPS!
    updateRealGpsProgress(lat, lon, spd);
  } else {
    setUserLocationDotVisible(true);
    updateUserLocationDot(smoothedGpsLat, smoothedGpsLon);
  }
};

function getTurnArrowIcon(instruction) {
  const s = String(instruction || "").toLowerCase();
  if (s.includes("ziel") || s.includes("erreicht")) return "🏁";
  if (s.includes("kreisverkehr") || s.includes("ausfahrt")) return "↻";
  if (s.includes("wenden") || s.includes("umkehren")) return "↶";
  if (s.includes("leicht links") || s.includes("halb links") || s.includes("links halten")) return "↖";
  if (s.includes("leicht rechts") || s.includes("halb rechts") || s.includes("rechts halten")) return "↗";
  if (s.includes("links")) return "↰";
  if (s.includes("rechts")) return "↱";
  return "⬆";
}

function syncManeuverBannerAndVoice(currDistMeters, allowVoice = true) {
  const tl = app.nav.timeline;
  if (!tl || tl.length === 0) return null;

  // Find the next upcoming maneuver ahead of current distance
  let nextMv = tl[tl.length - 1];
  for (let i = 0; i < tl.length; i++) {
    if (tl[i].routeDistMeters > currDistMeters + 12) {
      nextMv = tl[i];
      break;
    }
  }
  const distToTurn = Math.max(0, Math.round(nextMv.routeDistMeters - currDistMeters));
  const distLabel = distToTurn >= 1000
    ? `${(distToTurn / 1000).toFixed(1)} km`
    : (distToTurn <= 25 ? "Jetzt" : `in ${distToTurn} m`);

  if (el.navArrow) el.navArrow.textContent = getTurnArrowIcon(nextMv.instruction);
  el.navInstruction.textContent = nextMv.instruction;
  el.navNextSub.textContent = nextMv.road
    ? `${distLabel} · ${nextMv.road}`
    : `${distLabel} bis zum nächsten Manöver`;

  // Voice-synchronized announcements right before the actual intersection!
  const now = performance.now();
  if (allowVoice && now - app.nav.lastSpeechMs > 3200) {
    if (distToTurn <= 240 && distToTurn > 65 && !nextMv.announcedPre) {
      nextMv.announcedPre = true;
      app.nav.lastSpeechMs = now;
      const rounded = Math.max(50, Math.round(distToTurn / 50) * 50);
      speak(`In ${rounded} Metern: ${nextMv.instruction}`);
    } else if (distToTurn <= 55 && !nextMv.announcedNow) {
      nextMv.announcedNow = true;
      nextMv.announcedPre = true;
      app.nav.lastSpeechMs = now;
      speak(`Jetzt: ${nextMv.instruction}`);
    }
  }
  return { nextMv, distToTurn };
}

function metricDistMeters(lat1, lon1, lat2, lon2) {
  const cosLat = Math.cos(((lat1 + lat2) * 0.5) * Math.PI / 180);
  const dx = (lon2 - lon1) * 111320 * cosLat;
  const dy = (lat2 - lat1) * 110540;
  return Math.hypot(dx, dy);
}

async function triggerOffRouteReroute(lat, lon) {
  if (!app.nav.active || app.nav.rerouting || !app.nav.destCoord) return;
  app.nav.rerouting = true;
  app.nav.offRouteCount = 0;
  app.nav.lastRerouteMs = performance.now();

  showToast("Abweichung erkannt – VIVIA berechnet neue Route direkt zum Ziel…", 3500);
  el.navNextSub.textContent = "Neue Route zum Ziel wird im Hintergrund berechnet…";
  speak("Du hast die Route verlassen. Vivia berechnet eine neue Strecke direkt zum Ziel.");

  try {
    const newRes = await runTatarusPreSimulation({
      originCoord: { lat, lon, label: "Aktuelle Position" },
      destCoord: app.nav.destCoord,
      destText: app.nav.destCoord.label || el.destInput.value.trim(),
      vehicleMode: app.vehicleMode,
      tomtomKey: app.tomtomKey,
      gps: app.gps,
      fastReroute: true,
    });

    if (!app.nav.active) return; // User stopped navigation while rerouting

    app.result = newRes;
    app.selectedRouteId = newRes.recommended_route_id;
    const newScRoute = newRes.scenario.routes.find((r) => r.id === app.selectedRouteId) || newRes.scenario.routes[0];
    const newEvRoute = newRes.routes.find((r) => r.id === app.selectedRouteId) || newRes.routes[0];

    geoMap.setScenario(newRes.scenario, newRes, app.selectedRouteId, false);
    geoMap.setCameraMode("follow");

    const sampler = geoMap.samplers[newScRoute.id];
    app.nav.routeId = newScRoute.id;
    app.nav.progress = 0;
    app.nav.targetProgress = 0;
    app.nav.currDistMeters = 0;
    app.nav.totalMeters = (sampler && sampler.totalMeters) || Math.max(100, newEvRoute.distance_km * 1000);
    app.nav.timeline = buildManeuverTimeline(newScRoute.geometry, newScRoute.maneuvers);
    app.nav.lastGpsIdx = 0;

    syncManeuverBannerAndVoice(0, false);
    el.navEta.textContent = `${Math.round(newEvRoute.predictive_eta_min)} min`;
    el.navDistSpeed.textContent = `${newEvRoute.distance_km} km · ${Math.round(Math.max(0, app.gps.speedKmh || 0))} km/h (GPS)`;
    showToast(`Neue Route aktiv: ${newScRoute.name} (${Math.round(newEvRoute.predictive_eta_min)} min)`, 3200);
    speak(`Neue Route über ${newScRoute.name}, voraussichtlich ${Math.round(newEvRoute.predictive_eta_min)} Minuten.`);
  } catch (err) {
    showToast(`Neuberechnung fehlgeschlagen: ${err.message || err}`, 3500);
  } finally {
    app.nav.rerouting = false;
  }
}

function updateRealGpsProgress(lat, lon, speedKmh) {
  const scRoute = app.result.scenario.routes.find((r) => r.id === app.nav.routeId);
  const sampler = scRoute && geoMap.samplers[scRoute.id];
  if (!scRoute || !sampler) return;

  // Exact orthogonal map-matching in TRUE METERS (keeps 3D car & blue GPS dot 100% locked together!)
  const proj = sampler.projectPoint(lon, lat, app.nav.currDistMeters);

  // Check arrival at destination in real GPS mode
  const destPt = app.nav.destCoord;
  const distToDestM = destPt ? metricDistMeters(lat, lon, destPt.lat, destPt.lon) : Infinity;
  if (distToDestM <= 35) {
    const evRoute = app.result.routes.find((r) => r.id === app.nav.routeId);
    if (evRoute) {
      const actualMin = Math.max(1, Math.round((performance.now() - app.nav.startedAtMs) / 60000));
      const tStatus = tacmr.observe(evRoute.corridor_tag, evRoute.ctxVec, true);
      tacmr.recordTrip({
        origin: app.result.scenario.origin,
        destination: app.result.scenario.destination,
        routeName: evRoute.name,
        corridorTag: evRoute.corridor_tag,
        vehicleMode: app.vehicleMode,
        distanceKm: evRoute.distance_km,
        predictedMin: evRoute.predictive_eta_min,
        actualMin,
        stressFreePct: (evRoute.biology && evRoute.biology.stress_free_pct) || 85,
        tacmrState: tStatus.state,
        isDemo: false,
      });
    }
    speak("Ziel erreicht. Vivia hat die Fahrt im Erfahrungsgedächtnis gespeichert.");
    showToast("Ziel erreicht · Fahrtenbuch aktualisiert ✓", 4500);
    stopActiveNavigation();
    return;
  }

  // Off-route detection (> 65 m away from active route for 2 consecutive GPS fixes -> new route to destination!)
  const offRouteMeters = proj.distMeters;
  if (offRouteMeters > 65 && distToDestM > 80) {
    // Off-route: show smoothed real position while waiting for reroute
    updateUserLocationDot(app.gps.lat, app.gps.lon);
    app.nav.offRouteCount += 1;
    const now = performance.now();
    if (app.nav.offRouteCount >= 2 && !app.nav.rerouting && now - app.nav.lastRerouteMs > 12000) {
      triggerOffRouteReroute(lat, lon);
      return;
    }
  } else if (offRouteMeters <= 45) {
    app.nav.offRouteCount = 0;
  }

  // Prevent small backward GPS bounce (< 18 m) while driving forward
  let matchedMeters = proj.routeMeters;
  if (matchedMeters < app.nav.currDistMeters && (app.nav.currDistMeters - matchedMeters) < 18 && speedKmh > 3) {
    matchedMeters = app.nav.currDistMeters;
  }

  app.nav.lastGpsIdx = proj.idx;
  app.nav.currDistMeters = matchedMeters;
  app.nav.targetProgress = Math.max(0, Math.min(1, matchedMeters / Math.max(1, sampler.totalMeters)));

  // When driving on-route (<= 38 m), the 3D vehicle IS the exact GPS position (hide separate blue dot so there is zero double-marker offset!)
  if (offRouteMeters <= 38) {
    setUserLocationDotVisible(false);
  } else {
    setUserLocationDotVisible(true);
    updateUserLocationDot(app.gps.lat, app.gps.lon);
  }

  syncManeuverBannerAndVoice(app.nav.currDistMeters, true);

  const evRoute = app.result.routes.find((r) => r.id === app.nav.routeId);
  const remKm = (evRoute.distance_km * (1 - app.nav.targetProgress)).toFixed(1);
  const remMin = Math.max(1, Math.round(evRoute.predictive_eta_min * (1 - app.nav.targetProgress)));
  el.navEta.textContent = `${remMin} min`;
  el.navDistSpeed.textContent = `${remKm} km · ${Math.round(Math.max(0, speedKmh))} km/h (GPS)`;
  updateSpeedLimitAndHazardHud(scRoute, app.nav.targetProgress, app.nav.currDistMeters, Math.max(0, speedKmh));
  pushConvoyPositionThrottled(lat, lon, Math.max(0, speedKmh), app.gps.bearing || 0, app.nav.currDistMeters, remMin, app.nav.offRouteCount > 0);
}

// ---------------------------------------------------------------------------
// STEP 1 -> STEP 2: Run TATARUS Virtual Test-Drive FIRST, then show route sheet
// ---------------------------------------------------------------------------
async function startTatarusPreSimulation() {
  const dest = el.destInput.value.trim();
  if (!dest) {
    showToast("Bitte ein Ziel eingeben.");
    return;
  }

  // Query initial GPS snapshot from Android if available
  if (window.AndroidTatarus && typeof window.AndroidTatarus.getLastGpsJson === "function") {
    try {
      const g = JSON.parse(window.AndroidTatarus.getLastGpsJson());
      if (g.available) app.gps = { ...app.gps, ...g };
    } catch (_) {}
  }

  el.searchOverlay.classList.add("hidden");
  el.routeSheet.classList.add("hidden");
  el.simOverlay.classList.remove("hidden");
  el.simSub.textContent = "Lade reale OpenStreetMap-Routen, Live-Wetter & Verkehr…";

  try {
    const res = await runTatarusPreSimulation({
      originText: el.originInput.value.trim(),
      destText: dest,
      waypoints: app.waypoints,
      vehicleMode: app.vehicleMode,
      tomtomKey: app.tomtomKey,
      gps: app.gps,
    });

    app.result = res;
    app.selectedRouteId = res.recommended_route_id;
    el.depAdvisorBox.classList.add("hidden");
    geoMap.setVehicleType(app.vehicleMode);
    geoMap.setScenario(res.scenario, res, app.selectedRouteId, true);
    geoMap.setWaypointMarkers(res.scenario.waypoints || app.waypoints);

    // Run visible 3D virtual test-drive probes across all routes FIRST!
    el.simSub.textContent = `VIVIA fährt ${res.routes.length} Routen virtuell ab & bewertet Risiken…`;
    app.probeAnim.active = true;
    app.probeAnim.progress = 0;
    app.probeAnim.startTime = performance.now();

    // After virtual test drive completes, slide up the Route Selection Bottom Sheet
    setTimeout(() => {
      app.probeAnim.active = false;
      el.simOverlay.classList.add("hidden");
      showRouteSelectionSheet(res);
    }, app.probeAnim.durationMs);
  } catch (err) {
    el.simOverlay.classList.add("hidden");
    el.searchOverlay.classList.remove("hidden");
    showToast(`Fehler: ${err.message}`, 5000);
  }
}

function showRouteSelectionSheet(res) {
  const sc = res.scenario;
  el.sheetMeta.textContent = `${sc.origin} → ${sc.destination}`;
  el.briefingBox.textContent = res.briefing;

  if (sc.weather && sc.weather.available && sc.weather.points.length > 0) {
    const p = sc.weather.points[1] || sc.weather.points[0];
    el.badgeWeather.textContent = `${p.temp_c}°C · ${p.condition}`;
    el.badgeWeather.className = "pill pill-cyan";
  } else {
    el.badgeWeather.textContent = "Wetter offline";
    el.badgeWeather.className = "pill pill-gray";
  }

  if (sc.live_traffic_active) {
    const incTxt = sc.total_live_incidents > 0 ? `, ${sc.total_live_incidents} Meld.` : "";
    el.badgeTraffic.textContent = `TomTom Live ✓ (${sc.live_flow_hits}${incTxt})`;
    el.badgeTraffic.className = "pill pill-ok";
  } else {
    el.badgeTraffic.textContent = "Kein Live-Key";
    el.badgeTraffic.className = "pill pill-gray";
  }

  if (sc.weather && sc.weather.alerts && sc.weather.alerts.length > 0) {
    el.dwdBox.textContent = `⚠ DWD: ${sc.weather.alerts[0].headline}`;
    el.dwdBox.classList.remove("hidden");
  } else {
    el.dwdBox.classList.add("hidden");
  }

  renderRouteCards();
  el.routeSheet.classList.remove("hidden");
  speak(res.briefing);
}

function renderRouteCards() {
  if (!app.result) return;
  el.routeList.innerHTML = "";
  for (const r of app.result.routes) {
    const div = document.createElement("div");
    div.className = "rc" + (r.id === app.selectedRouteId ? " selected" : "");
    const delta = r.time_delta_min >= 0 ? `+${r.time_delta_min.toFixed(1)}m` : `${r.time_delta_min.toFixed(1)}m`;
    const bio = r.biology || { stress_free_pct: 75, stress_level_pct: 25, stress_label: "Gering", heart_rate_bpm: 74 };
    const sColor = bio.stress_free_pct >= 72 ? "#22c55e" : (bio.stress_free_pct >= 50 ? "#f59e0b" : "#ef4444");
    const scRoute = app.result.scenario.routes.find((x) => x.id === r.id);
    const incs = (scRoute && scRoute.incidents) || [];
    const rwCount = incs.filter((i) => i.type === "roadworks").length;
    const jamCount = incs.filter((i) => i.type !== "roadworks").length;
    const incRow = (rwCount > 0 || jamCount > 0)
      ? `<div class="rc-inc-row">${rwCount > 0 ? `<span class="pill pill-warn">🚧 ${rwCount} Baustelle${rwCount > 1 ? "n" : ""}</span>` : ""}${jamCount > 0 ? `<span class="pill pill-err">⚠ ${jamCount} Störung${jamCount > 1 ? "en" : ""}</span>` : ""}</div>`
      : "";
    div.innerHTML = `
      <div class="rc-top">
        <span class="rc-name">${r.recommended ? "★ " : ""}${r.name}</span>
        <span class="rc-eta">${Math.round(r.predictive_eta_min)} min</span>
      </div>
      <div class="rc-sub">
        <span>${r.distance_km} km · Delta: ${delta}</span>
        <span>TACMR: ${r.tacmr.state}</span>
      </div>
      ${incRow}
      <div class="rc-stress">
        <div class="rc-stress-top">
          <span>Stressfreie Fahrt: <strong style="color:${sColor}">${bio.stress_free_pct}%</strong></span>
          <span class="rc-bpm">♥ ${bio.heart_rate_bpm} bpm</span>
        </div>
        <div class="rc-stress-bar"><div class="rc-stress-fill" style="width:${bio.stress_free_pct}%;background:${sColor}"></div></div>
        <div class="rc-stress-sub">TATARUS Stresslevel: ${bio.stress_level_pct}% · ${bio.stress_label}</div>
      </div>
    `;
    div.addEventListener("click", () => {
      app.selectedRouteId = r.id;
      geoMap.selectRoute(r.id);
      renderRouteCards();
    });
    el.routeList.appendChild(div);
  }
}

// ---------------------------------------------------------------------------
// STEP 3: Active Turn-by-Turn Navigation Mode
// ---------------------------------------------------------------------------
function startActiveNavigation() {
  if (!app.result) return;
  const scRoute = app.result.scenario.routes.find((r) => r.id === app.selectedRouteId) || app.result.scenario.routes[0];
  const evRoute = app.result.routes.find((r) => r.id === app.selectedRouteId) || app.result.routes[0];

  const sampler = geoMap.samplers[scRoute.id];
  app.nav.active = true;
  app.nav.routeId = scRoute.id;
  app.nav.progress = 0;
  app.nav.targetProgress = 0;
  app.nav.currDistMeters = 0;
  app.nav.totalMeters = (sampler && sampler.totalMeters) || Math.max(100, evRoute.distance_km * 1000);
  app.nav.timeline = buildManeuverTimeline(scRoute.geometry, scRoute.maneuvers);
  app.nav.incidentTimeline = buildIncidentTimeline(scRoute.geometry, scRoute.incidents || []);
  app.nav.startedAtMs = performance.now();
  app.nav.elapsedMin = 0;
  app.nav.lastGpsIdx = 0;
  app.nav.lastSpeechMs = performance.now();
  app.nav.offRouteCount = 0;
  app.nav.rerouting = false;
  app.nav.lastRerouteMs = 0;
  const dc = app.result.scenario.destination_coord;
  app.nav.destCoord = (dc && dc.length >= 2)
    ? { lon: dc[0], lat: dc[1], label: app.result.scenario.destination || el.destInput.value.trim() }
    : null;

  el.routeSheet.classList.add("hidden");
  el.navHazardBanner.classList.add("hidden");
  el.navTopBanner.classList.remove("hidden");
  el.navBottomBar.classList.remove("hidden");
  setUserLocationDotVisible(false);
  updateSpeedLimitAndHazardHud(scRoute, 0, 0, 0);
  if (window.AndroidTatarus && window.AndroidTatarus.setKeepScreenOn) {
    window.AndroidTatarus.setKeepScreenOn(true);
  }

  geoMap.setCameraMode("follow");
  syncManeuverBannerAndVoice(0, false);
  speak(`Navigation auf ${scRoute.name} gestartet.`);

  if (!el.chkDemoDrive.checked) {
    el.navEta.textContent = `${Math.round(evRoute.predictive_eta_min)} min`;
    el.navDistSpeed.textContent = `${evRoute.distance_km} km · Warte auf GPS…`;
    return;
  }

  // Smart Adaptive Demo Drive:
  // - Real-time pacing right before & through every intersection (<= 260 m) so voice matches the exact turn!
  // - Smooth fast-forward right AFTER each turn until ~240 m before the next instruction!
  const dtSec = 0.25;
  app.nav.timerId = setInterval(() => {
    if (!app.nav.active) return;

    const segIdx = Math.min(scRoute.segments.length - 1, Math.floor(app.nav.targetProgress * scRoute.segments.length));
    const curSpdKmh = Math.max(10, (scRoute.segments[segIdx] && scRoute.segments[segIdx].predicted_speed_kmh) || 50);

    const turnInfo = syncManeuverBannerAndVoice(app.nav.currDistMeters, true);
    const distToTurn = turnInfo ? turnInfo.distToTurn : 9999;

    let stepMeters;
    if (distToTurn > 260) {
      // Fast-forward between turns: cover straight stretches in ~2.5-3.5s, stopping cleanly at the 220m voice zone!
      const fastMps = Math.max(55, Math.min(600, (distToTurn - 220) / 2.2));
      stepMeters = Math.min(fastMps * dtSec, Math.max(20, distToTurn - 220));
    } else if (distToTurn > 65) {
      // Approaching turn: smooth real-time glide while "In 200 Metern..." plays
      stepMeters = 18 * dtSec;
    } else {
      // Executing turn: natural speed while "Jetzt..." plays, then immediately accelerates to next turn!
      stepMeters = 14 * dtSec;
    }

    app.nav.currDistMeters = Math.min(app.nav.totalMeters, app.nav.currDistMeters + stepMeters);
    app.nav.targetProgress = app.nav.currDistMeters / Math.max(1, app.nav.totalMeters);

    const remMin = Math.max(0, Math.round(evRoute.predictive_eta_min * (1 - app.nav.targetProgress)));
    const remKm = (evRoute.distance_km * (1 - app.nav.targetProgress)).toFixed(1);
    el.navEta.textContent = `${remMin} min`;
    el.navDistSpeed.textContent = `${remKm} km · ${Math.round(curSpdKmh)} km/h`;
    updateSpeedLimitAndHazardHud(scRoute, app.nav.targetProgress, app.nav.currDistMeters, curSpdKmh);
    const demoPt = geoMap.getSimulatedSample(scRoute.id, app.nav.targetProgress);
    if (demoPt) {
      pushConvoyPositionThrottled(demoPt.lat, demoPt.lon, curSpdKmh, demoPt.compassBearingDeg || 0, app.nav.currDistMeters, remMin, false);
    }

    if (app.nav.currDistMeters >= app.nav.totalMeters - 5) {
      const tStatus = tacmr.observe(evRoute.corridor_tag, evRoute.ctxVec, true);
      tacmr.recordTrip({
        origin: app.result.scenario.origin,
        destination: app.result.scenario.destination,
        routeName: evRoute.name,
        corridorTag: evRoute.corridor_tag,
        vehicleMode: app.vehicleMode,
        distanceKm: evRoute.distance_km,
        predictedMin: evRoute.predictive_eta_min,
        actualMin: evRoute.predictive_eta_min,
        stressFreePct: (evRoute.biology && evRoute.biology.stress_free_pct) || 85,
        tacmrState: tStatus.state,
        isDemo: true,
      });
      speak("Ziel erreicht. Vivia hat die Fahrt im Erfahrungsgedächtnis gespeichert.");
      showToast("Ziel erreicht · Fahrtenbuch aktualisiert ✓", 4500);
      stopActiveNavigation();
    }
  }, 250);
}

function stopActiveNavigation() {
  if (app.nav.timerId) {
    clearInterval(app.nav.timerId);
    app.nav.timerId = null;
  }
  app.nav.active = false;
  app.nav.rerouting = false;
  app.nav.offRouteCount = 0;
  el.navTopBanner.classList.add("hidden");
  el.navHazardBanner.classList.add("hidden");
  el.navBottomBar.classList.add("hidden");
  if (app.gps.available) setUserLocationDotVisible(true);
  el.searchOverlay.classList.remove("hidden");
  if (window.AndroidTatarus && window.AndroidTatarus.setKeepScreenOn) {
    window.AndroidTatarus.setKeepScreenOn(false);
  }
  geoMap.setCameraMode("overview");
}

// ---------------------------------------------------------------------------
// 60fps Visual Sync Loop
// ---------------------------------------------------------------------------
function loop(now) {
  if (app.probeAnim.active) {
    app.probeAnim.progress = Math.min(1, (now - app.probeAnim.startTime) / app.probeAnim.durationMs);
  }
  if (app.nav.active) {
    const lerp = el.chkDemoDrive && el.chkDemoDrive.checked ? 0.16 : 0.35;
    app.nav.progress += (app.nav.targetProgress - app.nav.progress) * lerp;
  }
  geoMap.syncSimulationState(
    app.probeAnim.active,
    app.probeAnim.progress,
    app.nav.active,
    app.nav.routeId,
    app.nav.progress
  );
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// ---------------------------------------------------------------------------
// UI Events
// ---------------------------------------------------------------------------
async function explorePlaceOnMap() {
  const q = el.destInput.value.trim();
  if (!q) {
    showToast("Bitte einen Ort oder eine Adresse zum Suchen eingeben.", 2500);
    return;
  }
  showToast(`Suche "${q}"…`, 1800);
  const results = await searchPlaces(q);
  if (!results.length) {
    el.searchResults.classList.add("hidden");
    showToast(`Ort nicht gefunden: "${q}"`, 3200);
    return;
  }

  const visitPlace = (item) => {
    el.searchResults.classList.add("hidden");
    el.routeSheet.classList.add("hidden");
    if (geoMap.map) {
      geoMap.map.easeTo({
        center: [item.lon, item.lat],
        zoom: 16.5,
        pitch: app.camIs3D ? 54 : 0,
        duration: 850,
      });
      geoMap.showPickPopup(item.lon, item.lat, item.label);
    }
    showToast(`Erkunde ${item.label} — tippe auf die Karte für Start/Ziel oder Street-View`, 3200);
  };

  if (results.length === 1) {
    visitPlace(results[0]);
    return;
  }

  // Show Google-Maps-style search result dropdown so user can pick the exact place to visit!
  el.searchResults.innerHTML = "";
  for (const item of results) {
    const btn = document.createElement("button");
    btn.className = "sr-item";
    btn.innerHTML = `<div class="sr-title">${item.label}</div><div class="sr-sub">${item.fullName}</div>`;
    btn.addEventListener("click", () => visitPlace(item));
    el.searchResults.appendChild(btn);
  }
  el.searchResults.classList.remove("hidden");
}

el.btnExplore.addEventListener("click", explorePlaceOnMap);
el.btnGo.addEventListener("click", () => {
  el.searchResults.classList.add("hidden");
  startTatarusPreSimulation();
});
el.destInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") explorePlaceOnMap();
});

document.querySelectorAll(".mode-chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    document.querySelectorAll(".mode-chip").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    app.vehicleMode = chip.dataset.vehicle;
    geoMap.setVehicleType(app.vehicleMode);
  });
});

el.btnCancelSheet.addEventListener("click", () => {
  el.routeSheet.classList.add("hidden");
  el.searchOverlay.classList.remove("hidden");
});
el.btnStartNav.addEventListener("click", startActiveNavigation);
el.btnStopNav.addEventListener("click", stopActiveNavigation);

el.btnMute.addEventListener("click", () => {
  app.muted = !app.muted;
  el.btnMute.textContent = app.muted ? "🔇" : "🔊";
});

el.fabTheme.addEventListener("click", () => {
  app.themeIdx = (app.themeIdx + 1) % THEMES.length;
  geoMap.setMapTheme(THEMES[app.themeIdx]);
  showToast(`Kartenmodus: ${THEMES[app.themeIdx].toUpperCase()}`, 1800);
});

el.fabCam.addEventListener("click", () => {
  app.camIs3D = !app.camIs3D;
  el.fabCam.textContent = app.camIs3D ? "3D" : "2D";
  geoMap.setCameraMode(app.camIs3D ? "3d" : "2d");
});

el.fabStreet.addEventListener("click", () => {
  if (!geoMap.map) return;
  const c = geoMap.map.getCenter();
  geoMap.enterStreetView3D(c.lng, c.lat);
  openStreetViewAt(c.lat, c.lng, "Aktueller Kartenausschnitt");
});
el.btnSvClose.addEventListener("click", () => {
  el.svCard.classList.add("hidden");
  geoMap.setCameraMode("3d");
});
el.btnSvRotL.addEventListener("click", () => geoMap.rotateStreetView(-45));
el.btnSvRotR.addEventListener("click", () => geoMap.rotateStreetView(45));
el.btnSvPrev.addEventListener("click", () => {
  if (!svState.photos.length) return;
  svState.idx = (svState.idx - 1 + svState.photos.length) % svState.photos.length;
  renderSvPhoto();
});
el.btnSvNext.addEventListener("click", () => {
  if (!svState.photos.length) return;
  svState.idx = (svState.idx + 1) % svState.photos.length;
  renderSvPhoto();
});

el.fabGps.addEventListener("click", () => {
  if (app.nav.active) {
    geoMap.setCameraMode("follow");
    return;
  }
  // Check cached Android GPS first and also trigger a fresh fix for map exploration!
  if (window.AndroidTatarus) {
    try {
      if (typeof window.AndroidTatarus.getLastGpsJson === "function") {
        const g = JSON.parse(window.AndroidTatarus.getLastGpsJson());
        if (g && g.available) {
          app.gps = { ...app.gps, available: true, lat: g.lat, lon: g.lon };
        }
      }
      if (typeof window.AndroidTatarus.requestFreshLocation === "function") {
        window.AndroidTatarus.requestFreshLocation();
      }
    } catch (_) {}
  }

  if (app.gps.available) {
    flyToUserLocation(app.gps.lat, app.gps.lon);
    showToast("Dein Standort — Karte frei erkunden", 2200);
  } else {
    app.pendingLocateUser = true;
    showToast("Suche aktuellen GPS-Standort…", 3000);
    if ("geolocation" in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          app.gps = { ...app.gps, available: true, lat: pos.coords.latitude, lon: pos.coords.longitude };
          app.pendingLocateUser = false;
          flyToUserLocation(app.gps.lat, app.gps.lon);
          showToast("Dein Standort gefunden", 2200);
        },
        () => {},
        { enableHighAccuracy: true, timeout: 6000 }
      );
    }
  }
});

function refreshAndroidTtsLists() {
  el.ttsEngineSelect.innerHTML = "";
  el.ttsVoiceSelect.innerHTML = "";

  const defOpt = document.createElement("option");
  defOpt.value = "";
  defOpt.textContent = "System-Standard TTS";
  el.ttsEngineSelect.appendChild(defOpt);

  let foundEspeak = false;
  if (window.AndroidTatarus && typeof window.AndroidTatarus.getTtsEnginesJson === "function") {
    try {
      const engines = JSON.parse(window.AndroidTatarus.getTtsEnginesJson());
      for (const eng of engines) {
        if (eng.isEspeak) foundEspeak = true;
        const opt = document.createElement("option");
        opt.value = eng.name;
        opt.textContent = eng.isEspeak ? `eSpeak NG (${eng.label})` : eng.label;
        el.ttsEngineSelect.appendChild(opt);
      }
      if ([...el.ttsEngineSelect.options].some((o) => o.value === app.tts.engine)) {
        el.ttsEngineSelect.value = app.tts.engine;
      }

      const voices = JSON.parse(window.AndroidTatarus.getTtsVoicesJson());
      for (const v of voices) {
        const opt = document.createElement("option");
        opt.value = v.name;
        opt.textContent = v.label;
        el.ttsVoiceSelect.appendChild(opt);
      }
      if ([...el.ttsVoiceSelect.options].some((o) => o.value === app.tts.voice)) {
        el.ttsVoiceSelect.value = app.tts.voice;
      }
    } catch (_) {}
  }

  el.espeakStatus.textContent = foundEspeak
    ? "eSpeak NG auf diesem Gerät erkannt ✓"
    : "Tipp: Installiere eSpeak NG für Android, um 100+ Open-Source-Stimmen direkt hier auszuwählen.";
}

window.__onAndroidTtsReady = () => {
  refreshAndroidTtsLists();
};

// Apply saved TTS settings on startup
if (window.AndroidTatarus && typeof window.AndroidTatarus.setTtsConfig === "function") {
  setTimeout(() => {
    window.AndroidTatarus.setTtsConfig(app.tts.engine, app.tts.voice, app.tts.rate, app.tts.pitch);
  }, 800);
}

el.fabSettings.addEventListener("click", () => {
  el.ttsRateRange.value = String(app.tts.rate);
  el.ttsRateVal.textContent = `${app.tts.rate.toFixed(2)}x`;
  el.ttsPitchRange.value = String(app.tts.pitch);
  el.ttsPitchVal.textContent = app.tts.pitch.toFixed(2);
  refreshAndroidTtsLists();
  el.settingsModal.classList.remove("hidden");
});
el.btnSettingsClose.addEventListener("click", () => el.settingsModal.classList.add("hidden"));
el.ttsEngineSelect.addEventListener("change", () => {
  app.tts.engine = el.ttsEngineSelect.value;
  if (window.AndroidTatarus && window.AndroidTatarus.setTtsConfig) {
    window.AndroidTatarus.setTtsConfig(app.tts.engine, "", app.tts.rate, app.tts.pitch);
  }
});
el.ttsRateRange.addEventListener("input", () => {
  el.ttsRateVal.textContent = `${parseFloat(el.ttsRateRange.value).toFixed(2)}x`;
});
el.ttsPitchRange.addEventListener("input", () => {
  el.ttsPitchVal.textContent = parseFloat(el.ttsPitchRange.value).toFixed(2);
});
el.btnTestTts.addEventListener("click", () => {
  app.tts.engine = el.ttsEngineSelect.value;
  app.tts.voice = el.ttsVoiceSelect.value;
  app.tts.rate = parseFloat(el.ttsRateRange.value);
  app.tts.pitch = parseFloat(el.ttsPitchRange.value);
  if (window.AndroidTatarus && window.AndroidTatarus.setTtsConfig) {
    window.AndroidTatarus.setTtsConfig(app.tts.engine, app.tts.voice, app.tts.rate, app.tts.pitch);
  }
  setTimeout(() => speak("Hallo! Hier spricht Vivia von Ralf Krümmel. Erst erleben, dann navigieren."), 250);
});
el.btnSaveTts.addEventListener("click", () => {
  app.tts.engine = el.ttsEngineSelect.value;
  app.tts.voice = el.ttsVoiceSelect.value;
  app.tts.rate = parseFloat(el.ttsRateRange.value);
  app.tts.pitch = parseFloat(el.ttsPitchRange.value);
  localStorage.setItem("tatarus_android_tts_engine", app.tts.engine);
  localStorage.setItem("tatarus_android_tts_voice", app.tts.voice);
  localStorage.setItem("tatarus_android_tts_rate", String(app.tts.rate));
  localStorage.setItem("tatarus_android_tts_pitch", String(app.tts.pitch));
  if (window.AndroidTatarus && window.AndroidTatarus.setTtsConfig) {
    window.AndroidTatarus.setTtsConfig(app.tts.engine, app.tts.voice, app.tts.rate, app.tts.pitch);
  }
  el.settingsModal.classList.add("hidden");
  showToast("TTS-Einstellungen gespeichert ✓", 2400);
});

// Dismiss VIVIA Startbild smoothly after 2.2s or on tap
const viviaSplash = document.getElementById("viviaSplash");
if (viviaSplash) {
  const hideSplash = () => viviaSplash.classList.add("fade-out");
  viviaSplash.addEventListener("click", hideSplash);
  setTimeout(hideSplash, 2200);
}

el.fabKey.addEventListener("click", () => {
  el.keyInput.value = app.tomtomKey;
  el.keyModal.classList.remove("hidden");
});
el.btnKeyClose.addEventListener("click", () => el.keyModal.classList.add("hidden"));
el.btnKeySave.addEventListener("click", () => {
  app.tomtomKey = el.keyInput.value.trim();
  if (app.tomtomKey) localStorage.setItem("tatarus_tomtom_key", app.tomtomKey);
  else localStorage.removeItem("tatarus_tomtom_key");
  el.keyModal.classList.add("hidden");
  showToast(app.tomtomKey ? "TomTom Live-API Key gespeichert ✓" : "TomTom Key entfernt", 2500);
});


// ---------------------------------------------------------------------------
// VIVIA v1.1 Features: Favorites, Nearby Search, Waypoints, Departure Advisor,
// Live Speed-Limit & 500m Hazard Warnings, TACMR Trip Logbook
// ---------------------------------------------------------------------------
function persistFavorites() {
  try {
    localStorage.setItem("vivia_favorites_v1", JSON.stringify(app.favorites));
  } catch (_) {}
}

function saveFavoritePlace(place) {
  if (!place || !place.name) return;
  const exists = app.favorites.places.some(
    (p) => p.name.toLowerCase() === place.name.toLowerCase()
  );
  if (!exists) {
    app.favorites.places.unshift({
      id: Date.now(),
      name: place.name,
      icon: place.icon || "⭐",
      lat: place.lat,
      lon: place.lon,
    });
    if (app.favorites.places.length > 20) app.favorites.places.length = 20;
    persistFavorites();
    renderQuickFavorites();
    renderFavoritesManager();
    showToast(`⭐ "${place.name}" zu Favoriten hinzugefügt`, 2400);
  } else {
    showToast(`"${place.name}" ist bereits in deinen Favoriten`, 2000);
  }
}

function renderQuickFavorites() {
  if (!el.extraFavChips) return;
  el.extraFavChips.innerHTML = "";
  for (const fav of app.favorites.places.slice(0, 6)) {
    const btn = document.createElement("button");
    btn.className = "quick-chip fav-chip";
    btn.textContent = `${fav.icon || "⭐"} ${fav.name}`;
    btn.addEventListener("click", () => {
      el.destInput.value = (fav.lat !== undefined && fav.lon !== undefined)
        ? `${fav.name} [${Number(fav.lat).toFixed(5)}, ${Number(fav.lon).toFixed(5)}]`
        : fav.name;
      startTatarusPreSimulation();
    });
    el.extraFavChips.appendChild(btn);
  }
}

function renderFavoritesManager() {
  if (el.inputFavHome) el.inputFavHome.value = app.favorites.home || "";
  if (el.inputFavWork) el.inputFavWork.value = app.favorites.work || "";
  if (!el.favManageList) return;
  el.favManageList.innerHTML = "";
  if (!app.favorites.places.length) {
    el.favManageList.innerHTML = `<div class="lb-card" style="color:#94a3b8;">Noch keine Orte gemerkt. Tippe ein Geschäft oder einen Ort auf der Karte an und wähle „⭐ Merken“.</div>`;
    return;
  }
  for (const fav of app.favorites.places) {
    const row = document.createElement("div");
    row.className = "fav-row";
    row.innerHTML = `
      <span>${fav.icon || "⭐"} <strong>${fav.name}</strong></span>
      <div class="nr-btns">
        <button class="nr-btn fav-go">Los</button>
        <button class="nr-btn fav-del" style="color:#fca5a5;">✕</button>
      </div>
    `;
    row.querySelector(".fav-go").addEventListener("click", () => {
      el.settingsModal.classList.add("hidden");
      el.destInput.value = (fav.lat !== undefined && fav.lon !== undefined)
        ? `${fav.name} [${Number(fav.lat).toFixed(5)}, ${Number(fav.lon).toFixed(5)}]`
        : fav.name;
      startTatarusPreSimulation();
    });
    row.querySelector(".fav-del").addEventListener("click", () => {
      app.favorites.places = app.favorites.places.filter((p) => p.id !== fav.id);
      persistFavorites();
      renderQuickFavorites();
      renderFavoritesManager();
    });
    el.favManageList.appendChild(row);
  }
}

function openSettingsTab(tabId) {
  document.querySelectorAll(".modal-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tabId);
  });
  document.querySelectorAll(".tab-pane").forEach((p) => {
    p.classList.toggle("hidden", p.id !== tabId);
  });
  if (tabId === "tabLogbook") renderTacmrLogbook();
  if (tabId === "tabFavorites") renderFavoritesManager();
}

document.querySelectorAll(".modal-tab").forEach((btn) => {
  btn.addEventListener("click", () => openSettingsTab(btn.dataset.tab));
});

if (el.chipHome) {
  el.chipHome.addEventListener("click", () => {
    if (app.favorites.home) {
      el.destInput.value = app.favorites.home;
      startTatarusPreSimulation();
    } else {
      el.settingsModal.classList.remove("hidden");
      openSettingsTab("tabFavorites");
      showToast("Bitte zuerst deine Zuhause-Adresse speichern", 2600);
    }
  });
}
if (el.chipWork) {
  el.chipWork.addEventListener("click", () => {
    if (app.favorites.work) {
      el.destInput.value = app.favorites.work;
      startTatarusPreSimulation();
    } else {
      el.settingsModal.classList.remove("hidden");
      openSettingsTab("tabFavorites");
      showToast("Bitte zuerst deine Arbeitsadresse speichern", 2600);
    }
  });
}
if (el.btnSaveHomeWork) {
  el.btnSaveHomeWork.addEventListener("click", () => {
    app.favorites.home = (el.inputFavHome.value || "").trim();
    app.favorites.work = (el.inputFavWork.value || "").trim();
    persistFavorites();
    showToast("🏠 Zuhause & 💼 Arbeit gespeichert ✓", 2200);
  });
}

// 2. Multi-Stop Waypoints
function renderWaypointChips() {
  if (!el.waypointChips) return;
  if (!app.waypoints.length) {
    el.waypointChips.classList.add("hidden");
    el.waypointChips.innerHTML = "";
    geoMap.setWaypointMarkers([]);
    return;
  }
  el.waypointChips.classList.remove("hidden");
  el.waypointChips.innerHTML = "";
  app.waypoints.forEach((wp, idx) => {
    const chip = document.createElement("span");
    chip.className = "wp-chip";
    chip.innerHTML = `<span>${idx + 1}. ${wp.label}</span><button title="Entfernen">×</button>`;
    chip.querySelector("button").addEventListener("click", () => {
      app.waypoints.splice(idx, 1);
      renderWaypointChips();
    });
    el.waypointChips.appendChild(chip);
  });
  geoMap.setWaypointMarkers(app.waypoints);
}

function addWaypointItem(wp) {
  if (!wp || !wp.label) return;
  if (app.waypoints.length >= 4) {
    showToast("Maximal 4 Zwischenstopps möglich", 2200);
    return;
  }
  app.waypoints.push(wp);
  renderWaypointChips();
  showToast(`➕ Zwischenstopp ${app.waypoints.length}: ${wp.label}`, 2400);
  if (convoy && convoy.active) {
    convoy.proposeWaypoint(wp);
  }
}

if (el.btnAddStop) {
  el.btnAddStop.addEventListener("click", () => {
    const addr = window.prompt("Zwischenstopp eingeben (z. B. Tankstelle, Adresse oder Ort):");
    if (addr && addr.trim()) {
      addWaypointItem({ label: addr.trim() });
    }
  });
}

// 3. Nearby Category Search (Tanken, Laden, Parken, Pause, Apotheke)
document.querySelectorAll(".cat-chip").forEach((chip) => {
  chip.addEventListener("click", async () => {
    const catId = chip.dataset.cat;
    if (app.activeNearbyCat === catId) {
      app.activeNearbyCat = null;
      chip.classList.remove("active");
      el.nearbyResults.classList.add("hidden");
      geoMap.clearNearbyMarkers();
      return;
    }
    document.querySelectorAll(".cat-chip").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    app.activeNearbyCat = catId;

    const c = geoMap.map ? geoMap.map.getCenter() : { lat: app.gps.lat, lng: app.gps.lon };
    const lat = app.gps.available ? app.gps.lat : c.lat;
    const lon = app.gps.available ? app.gps.lon : c.lng;
    showToast(`Suche ${chip.textContent} in der Nähe…`, 1800);

    const { category, items } = await searchNearbyCategory(catId, lat, lon, app.tomtomKey);
    if (!items.length) {
      el.nearbyResults.classList.add("hidden");
      geoMap.clearNearbyMarkers();
      showToast(`Keine Treffer für ${category.label} im Umkreis gefunden`, 2600);
      return;
    }

    geoMap.setNearbyMarkers(items, category.icon);
    el.nearbyResults.innerHTML = `<div class="nr-header"><span>${category.icon} ${category.label} in der Nähe (${items.length})</span><button id="btnCloseNearby" class="nr-btn">✕</button></div>`;
    el.nearbyResults.querySelector("#btnCloseNearby").addEventListener("click", () => {
      app.activeNearbyCat = null;
      document.querySelectorAll(".cat-chip").forEach((c) => c.classList.remove("active"));
      el.nearbyResults.classList.add("hidden");
      geoMap.clearNearbyMarkers();
    });

    for (const it of items) {
      const distStr = it.distM >= 1000 ? `${(it.distM / 1000).toFixed(1)} km` : `${it.distM} m`;
      const row = document.createElement("div");
      row.className = "nr-item";
      row.innerHTML = `
        <div class="nr-info">
          <div class="nr-name">${it.name}</div>
          <div class="nr-meta">${distStr}${it.opening_hours ? ` · 🕒 ${it.opening_hours}` : (it.address ? ` · ${it.address}` : "")}</div>
        </div>
        <div class="nr-btns">
          <button class="nr-btn nr-stop">+ Stopp</button>
          <button class="nr-btn nr-go">Ziel</button>
        </div>
      `;
      row.querySelector(".nr-info").addEventListener("click", () => {
        if (geoMap.map) {
          geoMap.map.easeTo({ center: [it.lon, it.lat], zoom: 16.2, duration: 700 });
          geoMap.showPoiPopup(it.lon, it.lat, { name: it.name, sub: it.sub }, it);
        }
      });
      row.querySelector(".nr-stop").addEventListener("click", () => {
        addWaypointItem({ lat: it.lat, lon: it.lon, label: it.name });
      });
      row.querySelector(".nr-go").addEventListener("click", () => {
        el.nearbyResults.classList.add("hidden");
        geoMap.clearNearbyMarkers();
        el.destInput.value = `${it.name} [${it.lat.toFixed(5)}, ${it.lon.toFixed(5)}]`;
        startTatarusPreSimulation();
      });
      el.nearbyResults.appendChild(row);
    }
    el.nearbyResults.classList.remove("hidden");
  });
});

// 4. Best Departure Time Prospection Advisor
if (el.btnDepAdvisor) {
  el.btnDepAdvisor.addEventListener("click", () => {
    if (!app.result) return;
    if (!el.depAdvisorBox.classList.contains("hidden")) {
      el.depAdvisorBox.classList.add("hidden");
      return;
    }
    const adv = evaluateDepartureOptions(app.result);
    if (!adv) return;
    const slotsHtml = adv.slots.map((s) => `
      <div class="dep-slot ${s.offsetMin === adv.bestOffsetMin ? "best" : ""}">
        <div>${s.label} (${s.clock})</div>
        <strong>${s.etaMin} min</strong>
        <div style="color:${s.stressFreePct >= 75 ? "#34d399" : "#fbbf24"};">${s.stressFreePct}% frei</div>
      </div>
    `).join("");
    el.depAdvisorBox.innerHTML = `
      <div class="dep-slots">${slotsHtml}</div>
      <div class="dep-summary">⏱ <strong>VIVIA Prospektion:</strong> ${adv.summary}</div>
    `;
    el.depAdvisorBox.classList.remove("hidden");
    speak(adv.summary);
  });
}

// 5. Live Speed-Limit Sign & 500m Hazard Voice Warning in Nav-HUD
function roundGermanSpeedLimit(rawKmh) {
  const std = [30, 50, 60, 70, 80, 100, 120, 130];
  let best = 50, bestDiff = Infinity;
  for (const s of std) {
    const d = Math.abs(rawKmh - s);
    if (d < bestDiff) { bestDiff = d; best = s; }
  }
  return best;
}

let hazardHideTimer = null;
function updateSpeedLimitAndHazardHud(scRoute, progress, currDistMeters, liveSpeedKmh) {
  if (el.navSpeedSign) {
    if (app.vehicleMode !== "auto") {
      el.navSpeedSign.classList.add("hidden");
    } else {
      el.navSpeedSign.classList.remove("hidden");
      const segs = scRoute.segments || [];
      const sIdx = Math.min(segs.length - 1, Math.max(0, Math.floor(progress * segs.length)));
      const rawLim = (segs[sIdx] && segs[sIdx].speed_limit_kmh) || 50;
      const limit = roundGermanSpeedLimit(rawLim);
      el.navSpeedSign.textContent = String(limit);
      el.navSpeedSign.classList.toggle("over", liveSpeedKmh > limit + 5);
    }
  }

  // 500m ahead hazard / roadworks voice & banner alert
  const list = app.nav.incidentTimeline || [];
  for (const inc of list) {
    if (inc.warned500) continue;
    const distAhead = inc.routeDistMeters - currDistMeters;
    if (distAhead > 30 && distAhead <= 550) {
      inc.warned500 = true;
      const label = inc.type === "roadworks"
        ? "Baustelle"
        : (inc.type === "closure" ? "Straßensperrung" : "Verkehrsstörung");
      const icon = inc.type === "roadworks" ? "🚧" : (inc.type === "closure" ? "⛔" : "⚠");
      const rDist = Math.max(100, Math.round(distAhead / 50) * 50);
      if (el.navHazardBanner) {
        el.navHazardBanner.textContent = `${icon} In ${rDist} m: ${label} · ${inc.title || "Vorsicht voraus"}`;
        el.navHazardBanner.classList.remove("hidden");
        if (hazardHideTimer) clearTimeout(hazardHideTimer);
        hazardHideTimer = setTimeout(() => el.navHazardBanner.classList.add("hidden"), 7000);
      }
      speak(`Achtung: In ${rDist} Metern ${label} auf deiner Strecke.`);
      break;
    }
  }
}

// 6. Mein VIVIA-Fahrtenbuch (TACMR)
function renderTacmrLogbook() {
  const stats = tacmr.getSummaryStats();
  if (el.logbookSummary) {
    el.logbookSummary.innerHTML = `
      <div class="lb-stat"><strong>${stats.totalTrips}</strong><span>Fahrten</span></div>
      <div class="lb-stat"><strong>${stats.avgAccuracy ? stats.avgAccuracy + "%" : "–"}</strong><span>Genauigkeit</span></div>
      <div class="lb-stat"><strong>${stats.avgStressFree ? stats.avgStressFree + "%" : "–"}</strong><span>Ø Stressfrei</span></div>
    `;
  }
  if (el.logbookCorridors) {
    if (!stats.corridors.length) {
      el.logbookCorridors.innerHTML = `<div class="lb-card" style="color:#94a3b8;">Noch keine gelernten Korridore. Schließe deine erste Fahrt ab, damit TACMR lernt.</div>`;
    } else {
      el.logbookCorridors.innerHTML = stats.corridors.map((c) => `
        <div class="lb-card">
          <div class="lb-card-top">
            <strong>${c.tag}</strong>
            <span class="pill ${c.state === "VALID_APPLICABLE" ? "pill-ok" : "pill-gray"}">${c.state === "VALID_APPLICABLE" ? "Gelernt ✓" : `${c.samples} Fahrt`}</span>
          </div>
          <div style="color:#94a3b8;margin-top:2px;">Zuverlässigkeit: ${c.forecastPct}% · Proben: ${c.samples}</div>
        </div>
      `).join("");
    }
  }
  if (el.logbookList) {
    const trips = tacmr.getTripLog();
    if (!trips.length) {
      el.logbookList.innerHTML = "";
    } else {
      el.logbookList.innerHTML = trips.slice(0, 15).map((t) => {
        const dt = new Date(t.timestamp).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
        const modeIcon = t.vehicleMode === "bike" ? "🚲" : (t.vehicleMode === "pedestrian" ? "🚶" : "🚗");
        return `
          <div class="lb-card">
            <div class="lb-card-top">
              <strong>${modeIcon} ${t.destination}</strong>
              <span style="color:#38bdf8;font-weight:700;">${t.stressFreePct}% frei</span>
            </div>
            <div style="color:#94a3b8;margin-top:2px;">${dt} · ${t.distanceKm} km · Prognose ${t.predictedMin}m vs. Ist ${t.actualMin}m${t.isDemo ? " (Demo)" : ""}</div>
          </div>
        `;
      }).join("");
    }
  }
}

if (el.btnClearLogbook) {
  el.btnClearLogbook.addEventListener("click", () => {
    tacmr.clearTripLog();
    renderTacmrLogbook();
    showToast("Fahrtenbuch geleert", 2000);
  });
}

// Initial render of saved favorites on startup
renderQuickFavorites();


// ---------------------------------------------------------------------------
// VIVIA v1.2: P2P Convoy Mode (WebRTC DataChannel, Separation, TATARUS Meetpoints)
// ---------------------------------------------------------------------------
let lastConvoyPushMs = 0;
function pushConvoyPositionThrottled(lat, lon, speedKmh, bearing, routeDistM, etaMin, offRoute) {
  if (!convoy || !convoy.active) return;
  const now = performance.now();
  if (now - lastConvoyPushMs < 2400) return;
  lastConvoyPushMs = now;
  convoy.broadcastPosition({ lat, lon, speedKmh, bearing, routeDistM, etaMin, offRoute });
}

const cel = {
  fabConvoy: document.getElementById("fabConvoy"),
  convoyModal: document.getElementById("convoyModal"),
  btnConvoyClose: document.getElementById("btnConvoyClose"),
  convoySetupView: document.getElementById("convoySetupView"),
  convoyActiveView: document.getElementById("convoyActiveView"),
  convoyNameInput: document.getElementById("convoyNameInput"),
  btnConvoyCreate: document.getElementById("btnConvoyCreate"),
  chkConvoyDemo: document.getElementById("chkConvoyDemo"),
  convoyJoinCode: document.getElementById("convoyJoinCode"),
  btnConvoyJoin: document.getElementById("btnConvoyJoin"),
  convoyQrBox: document.getElementById("convoyQrBox"),
  convoyCodeDisplay: document.getElementById("convoyCodeDisplay"),
  convoyP2pStatus: document.getElementById("convoyP2pStatus"),
  convoyMemberList: document.getElementById("convoyMemberList"),
  convoyDemoTools: document.getElementById("convoyDemoTools"),
  btnConvoyMeetModal: document.getElementById("btnConvoyMeetModal"),
  btnConvoyLeave: document.getElementById("btnConvoyLeave"),
  convoyHudBar: document.getElementById("convoyHudBar"),
  convoyHudText: document.getElementById("convoyHudText"),
  btnConvoyRadio: document.getElementById("btnConvoyRadio"),
  btnConvoyMeet: document.getElementById("btnConvoyMeet"),
  convoyProposalBanner: document.getElementById("convoyProposalBanner"),
  convoyRadioModal: document.getElementById("convoyRadioModal"),
  btnRadioClose: document.getElementById("btnRadioClose"),
  convoyQuickGrid: document.getElementById("convoyQuickGrid"),
  convoyMeetModal: document.getElementById("convoyMeetModal"),
  btnMeetClose: document.getElementById("btnMeetClose"),
  convoyMeetContent: document.getElementById("convoyMeetContent"),
};

const convoy = new ViviaConvoyManager({
  onStatusToast: (msg) => showToast(msg, 3000),
  getMyRouteState: () => {
    const scRoute = app.result && app.result.scenario && app.result.scenario.routes.find((r) => r.id === (app.nav.active ? app.nav.routeId : app.selectedRouteId));
    const evRoute = app.result && app.result.routes && app.result.routes.find((r) => r.id === (app.nav.active ? app.nav.routeId : app.selectedRouteId));
    const sampler = scRoute ? geoMap.samplers[scRoute.id] : null;
    const remMin = evRoute ? Math.max(1, Math.round(evRoute.predictive_eta_min * (1 - app.nav.targetProgress))) : 15;
    return {
      driveActive: app.nav.active,
      sampler,
      currDistMeters: app.nav.currDistMeters || 0,
      totalMeters: app.nav.totalMeters || 1000,
      speedKmh: app.gps.speedKmh || 60,
      remMin,
    };
  },
  onMembersChanged: (members, status) => {
    if (cel.convoyP2pStatus) cel.convoyP2pStatus.textContent = status;
    geoMap.setConvoyMarkers(convoy.active ? members : []);
    if (!convoy.active) {
      if (cel.convoyHudBar) cel.convoyHudBar.classList.add("hidden");
      return;
    }
    if (cel.convoyHudBar) cel.convoyHudBar.classList.remove("hidden");
    if (members.length === 0) {
      if (cel.convoyHudText) cel.convoyHudText.textContent = `🚗 Konvoi ${convoy.code} · Warte auf Partner (P2P)…`;
    } else {
      const m = members[0];
      const gapM = Math.round((app.nav.currDistMeters || 0) - (m.routeDistM || 0));
      const gapStr = Math.abs(gapM) >= 1000 ? `${(Math.abs(gapM) / 1000).toFixed(1)} km` : `${Math.abs(gapM)} m`;
      const stateStr = m.connState === "stale" ? `Funkloch (${m.ageSec}s)` : (m.connState === "delayed" ? `Verzögert (${m.ageSec}s)` : "Live");
      if (cel.convoyHudText) {
        cel.convoyHudText.textContent = `🚙 ${m.name} · ${gapM >= 0 ? "-" : "+"}${gapStr} · ${m.speedKmh} km/h · ${stateStr}`;
      }
    }
    if (cel.convoyMemberList) {
      cel.convoyMemberList.innerHTML = members.length
        ? members.map((m) => `
            <div class="lb-card">
              <div class="lb-card-top">
                <strong>🚙 ${m.name}</strong>
                <span class="pill ${m.connState === "live" ? "pill-ok" : (m.connState === "delayed" ? "pill-warn" : "pill-gray")}">${m.connState === "live" ? "Live P2P" : (m.connState === "delayed" ? `Verzögert ${m.ageSec}s` : `Funkloch ${m.ageSec}s`)}</span>
              </div>
              <div style="color:#94a3b8;margin-top:2px;">Tempo: ${m.speedKmh} km/h · ETA: ~${m.etaMin} min${m.offRoute ? " · ⚠ Route verlassen" : ""}</div>
            </div>`).join("")
        : `<div class="lb-card" style="color:#94a3b8;">Noch keine weiteren Fahrzeuge verbunden. Teile den Code <strong>${convoy.code}</strong>.</div>`;
    }
  },
  onQuickMessage: (msg) => {
    showToast(`${msg.icon} ${msg.name}: ${msg.text}`, 5000);
    speak(`Nachricht von ${msg.name}: ${msg.text}`);
  },
  onWaypointProposal: (msg) => {
    if (!cel.convoyProposalBanner || !msg.waypoint) return;
    const wp = msg.waypoint;
    cel.convoyProposalBanner.innerHTML = `
      <div style="margin-bottom:6px;">📍 <strong>${msg.name}</strong> schlägt Zwischenstopp vor: <strong>${wp.label}</strong></div>
      <div class="nr-btns">
        <button id="btnPropAccept" class="nr-btn" style="background:#059669;border-color:#10b981;color:#fff;">✓ Übernehmen</button>
        <button id="btnPropIgnore" class="nr-btn">Ignorieren</button>
      </div>
    `;
    cel.convoyProposalBanner.classList.remove("hidden");
    speak(`${msg.name} schlägt den Zwischenstopp ${wp.label} vor.`);
    cel.convoyProposalBanner.querySelector("#btnPropAccept").addEventListener("click", () => {
      cel.convoyProposalBanner.classList.add("hidden");
      app.waypoints.push(wp);
      renderWaypointChips();
      showToast(`Zwischenstopp „${wp.label}“ übernommen ✓`, 2500);
      startTatarusPreSimulation();
    });
    cel.convoyProposalBanner.querySelector("#btnPropIgnore").addEventListener("click", () => {
      cel.convoyProposalBanner.classList.add("hidden");
    });
  },
  onSeparation: async (ev) => {
    if (ev.type === "off_route") {
      const txt = `${ev.peer.name} hat die gemeinsame Route verlassen. Ich berechne einen geeigneten Treffpunkt.`;
      showToast(`↪ ${txt}`, 5500);
      speak(txt);
      openReunificationAdvisor(ev.peer);
    } else if (ev.type === "gap") {
      const txt = `${ev.peer.name} befindet sich ${ev.distMeters} Meter hinter dir. Der zeitliche Abstand beträgt etwa ${ev.timeGapMin} ${ev.timeGapMin === 1 ? "Minute" : "Minuten"}.`;
      showToast(`🚦 ${txt}`, 5500);
      speak(txt);
    }
  },
});

async function openReunificationAdvisor(targetPeer = null) {
  if (!cel.convoyMeetModal || !cel.convoyMeetContent) return;
  cel.convoyMeetModal.classList.remove("hidden");
  cel.convoyMeetContent.innerHTML = "TATARUS simuliert sichere, legal erreichbare Treffpunkte voraus…";

  const scRoute = app.result && app.result.scenario && app.result.scenario.routes.find((r) => r.id === (app.nav.active ? app.nav.routeId : app.selectedRouteId));
  const members = convoy.getMembersList();
  const partner = targetPeer || members[0];
  if (!scRoute || !partner || partner.lat === undefined) {
    cel.convoyMeetContent.innerHTML = "Bitte zuerst eine Route berechnen und einen Konvoi-Partner verbinden (oder Test-Partner aktivieren).";
    return;
  }
  const myPt = geoMap.getSimulatedSample(scRoute.id, app.nav.active ? app.nav.targetProgress : 0) || { lat: app.gps.lat, lon: app.gps.lon };
  const sim = await simulateReunificationMeetpoints({
    routeCoords: scRoute.geometry,
    myPos: { lat: myPt.lat, lon: myPt.lon },
    partnerPos: { lat: partner.lat, lon: partner.lon },
    partnerName: partner.name,
    mySpeedKmh: app.gps.speedKmh || 68,
    partnerSpeedKmh: partner.speedKmh || 58,
    searchNearbyFn: (catId, lat, lon) => searchNearbyCategory(catId, lat, lon, app.tomtomKey),
  });
  if (!sim) {
    cel.convoyMeetContent.innerHTML = "Keine Treffpunkte berechenbar.";
    return;
  }

  const rowsHtml = sim.rows.map((r, idx) => `
    <tr class="${r.recommended ? "best-row" : ""}">
      <td>${r.icon} ${r.name}</td>
      <td>${r.etaA} min</td>
      <td>${r.etaB} min</td>
      <td><strong>${r.waitMin} min</strong></td>
      <td><button class="nr-btn meet-pick" data-idx="${idx}">Wählen</button></td>
    </tr>
  `).join("");

  cel.convoyMeetContent.innerHTML = `
    <div style="margin-bottom:8px;color:#e2e8f0;line-height:1.4;">${sim.summary}</div>
    <table class="meet-table">
      <thead><tr><th>Treffpunkt</th><th>Du</th><th>${sim.partnerName}</th><th>Warten</th><th></th></tr></thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <div style="font-size:11px;color:#94a3b8;">Alle Treffpunkte sind legal anfahrbare Haltepunkte – ohne Zeitdruck oder schnelleres Fahren.</div>
  `;
  cel.convoyMeetContent.querySelectorAll(".meet-pick").forEach((btn) => {
    btn.addEventListener("click", () => {
      const r = sim.rows[parseInt(btn.dataset.idx, 10)];
      cel.convoyMeetModal.classList.add("hidden");
      addWaypointItem({ lat: r.lat, lon: r.lon, label: r.name });
      showToast(`Treffpunkt „${r.name}“ an Konvoi vorgeschlagen ✓`, 3000);
    });
  });
  speak(sim.summary);
}

// Populate Quick-Radio Grid
if (cel.convoyQuickGrid) {
  cel.convoyQuickGrid.innerHTML = "";
  for (const qm of CONVOY_QUICK_MESSAGES) {
    const b = document.createElement("button");
    b.className = `convoy-q-btn${qm.emergency ? " emergency" : ""}`;
    b.textContent = `${qm.icon} ${qm.text}`;
    b.addEventListener("click", () => {
      convoy.sendQuickMessage(qm.id, { lat: app.gps.lat, lon: app.gps.lon });
      cel.convoyRadioModal.classList.add("hidden");
      showToast(`Gesendet: ${qm.icon} ${qm.text}`, 2600);
    });
    cel.convoyQuickGrid.appendChild(b);
  }
}

if (cel.fabConvoy) {
  cel.fabConvoy.addEventListener("click", () => {
    if (cel.convoyNameInput) cel.convoyNameInput.value = convoy.myName;
    cel.convoySetupView.classList.toggle("hidden", convoy.active);
    cel.convoyActiveView.classList.toggle("hidden", !convoy.active);
    cel.convoyModal.classList.remove("hidden");
  });
}
if (cel.btnConvoyClose) cel.btnConvoyClose.addEventListener("click", () => cel.convoyModal.classList.add("hidden"));
if (cel.btnConvoyCreate) {
  cel.btnConvoyCreate.addEventListener("click", () => {
    const res = convoy.createConvoy(cel.convoyNameInput.value, cel.chkConvoyDemo && cel.chkConvoyDemo.checked);
    cel.convoyQrBox.innerHTML = res.qrSvg;
    cel.convoyCodeDisplay.textContent = res.code;
    cel.convoyDemoTools.classList.toggle("hidden", !(cel.chkConvoyDemo && cel.chkConvoyDemo.checked));
    cel.convoySetupView.classList.add("hidden");
    cel.convoyActiveView.classList.remove("hidden");
    showToast(`Konvoi ${res.code} erstellt (WebRTC P2P) ✓`, 3000);
  });
}
if (cel.btnConvoyJoin) {
  cel.btnConvoyJoin.addEventListener("click", () => {
    try {
      const res = convoy.joinConvoy(cel.convoyJoinCode.value, cel.convoyNameInput.value);
      cel.convoyQrBox.innerHTML = "";
      cel.convoyCodeDisplay.textContent = res.code;
      cel.convoyDemoTools.classList.add("hidden");
      cel.convoySetupView.classList.add("hidden");
      cel.convoyActiveView.classList.remove("hidden");
      showToast(`Trete Konvoi ${res.code} per P2P bei…`, 2600);
    } catch (e) {
      showToast(e.message || "Ungültiger Code", 2500);
    }
  });
}
if (cel.btnConvoyLeave) {
  cel.btnConvoyLeave.addEventListener("click", () => {
    convoy.leave();
    cel.convoySetupView.classList.remove("hidden");
    cel.convoyActiveView.classList.add("hidden");
    cel.convoyModal.classList.add("hidden");
    showToast("Konvoi beendet · Standortfreigabe gestoppt ✓", 2800);
  });
}
document.querySelectorAll("[data-cdemo]").forEach((btn) => {
  btn.addEventListener("click", () => {
    convoy.triggerDemoEvent(btn.dataset.cdemo);
    cel.convoyModal.classList.add("hidden");
  });
});
if (cel.btnConvoyRadio) cel.btnConvoyRadio.addEventListener("click", () => cel.convoyRadioModal.classList.remove("hidden"));
if (cel.btnRadioClose) cel.btnRadioClose.addEventListener("click", () => cel.convoyRadioModal.classList.add("hidden"));
if (cel.btnConvoyMeet) cel.btnConvoyMeet.addEventListener("click", () => openReunificationAdvisor());
if (cel.btnConvoyMeetModal) cel.btnConvoyMeetModal.addEventListener("click", () => { cel.convoyModal.classList.add("hidden"); openReunificationAdvisor(); });
if (cel.btnMeetClose) cel.btnMeetClose.addEventListener("click", () => cel.convoyMeetModal.classList.add("hidden"));
