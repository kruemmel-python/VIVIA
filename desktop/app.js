/* TATARUS NAVIGATOR — Application Controller
 * Bridges the real geographic MapLibre/Three.js map with the native C++20 TATARUS SDK.
 */

import { buildManeuverTimeline, TatarusGeoMap } from "./nav_map.js";

const state = {
  scenario: null,
  evaluation: null,
  selectedRouteId: "A",
  extraIncidentMin: 0,
  manualWeather: false,
  tomtomApiKey: localStorage.getItem("tatarus_tomtom_key") || "",
  tts: {
    engine: localStorage.getItem("tatarus_tts_engine") || "auto",
    voice: localStorage.getItem("tatarus_tts_voice") || "de",
    rate: parseFloat(localStorage.getItem("tatarus_tts_rate") || "1.0"),
    pitch: parseFloat(localStorage.getItem("tatarus_tts_pitch") || "1.0"),
    info: null,
  },
  probeAnim: {
    active: false,
    progress: 0,
    startTime: 0,
    durationMs: 2800,
  },
  drive: {
    active: false,
    routeId: "A",
    progress: 0,
    targetProgress: 0,
    elapsedMin: 0,
    lastStepSeg: -1,
    tatarusBusy: false,
    lastTatarusStepMs: 0,
    timerId: null,
    actualSpeedKmh: 0,
    predictedSpeedKmh: 0,
  },
};

const els = {
  originInput: document.getElementById("originInput"),
  destInput: document.getElementById("destInput"),
  scenarioSelect: document.getElementById("scenarioSelect"),
  vehicleSelect: document.getElementById("vehicleSelect"),
  trafficModeSelect: document.getElementById("trafficModeSelect"),
  weekdaySelect: document.getElementById("weekdaySelect"),
  hourRange: document.getElementById("hourRange"),
  hourVal: document.getElementById("hourVal"),
  precipRange: document.getElementById("precipRange"),
  precipVal: document.getElementById("precipVal"),
  visRange: document.getElementById("visRange"),
  visVal: document.getElementById("visVal"),
  btnEvaluate: document.getElementById("btnEvaluate"),
  btnExplorePlace: document.getElementById("btnExplorePlace"),
  btnSettings: document.getElementById("btnSettings"),
  settingsModal: document.getElementById("settingsModal"),
  btnCloseSettings: document.getElementById("btnCloseSettings"),
  ttsEngineSelect: document.getElementById("ttsEngineSelect"),
  ttsVoiceSelect: document.getElementById("ttsVoiceSelect"),
  espeakHint: document.getElementById("espeakHint"),
  ttsRateRange: document.getElementById("ttsRateRange"),
  ttsRateVal: document.getElementById("ttsRateVal"),
  ttsPitchRange: document.getElementById("ttsPitchRange"),
  ttsPitchVal: document.getElementById("ttsPitchVal"),
  btnTestVoice: document.getElementById("btnTestVoice"),
  btnSaveSettings: document.getElementById("btnSaveSettings"),
  btnApiKey: document.getElementById("btnApiKey"),
  apiKeyModal: document.getElementById("apiKeyModal"),
  tomtomKeyInput: document.getElementById("tomtomKeyInput"),
  btnSaveApiKey: document.getElementById("btnSaveApiKey"),
  btnCloseApiKey: document.getElementById("btnCloseApiKey"),
  btnStreetView: document.getElementById("btnStreetView"),
  streetViewPanel: document.getElementById("streetViewPanel"),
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
  weatherPoints: document.getElementById("weatherPoints"),
  liveWeatherBadge: document.getElementById("liveWeatherBadge"),
  liveTrafficBadge: document.getElementById("liveTrafficBadge"),
  dwdAlertBox: document.getElementById("dwdAlertBox"),
  trafficStatusLine: document.getElementById("trafficStatusLine"),
  trafficDetailsBox: document.getElementById("trafficDetailsBox"),
  btnInjectJam: document.getElementById("btnInjectJam"),
  btnReset: document.getElementById("btnReset"),
  btnSpeak: document.getElementById("btnSpeak"),
  btnStartDrive: document.getElementById("btnStartDrive"),
  btnStopDrive: document.getElementById("btnStopDrive"),
  btnDream: document.getElementById("btnDream"),
  routeCards: document.getElementById("routeCards"),
  briefingText: document.getElementById("briefingText"),
  experienceReportBox: document.getElementById("experienceReportBox"),
  maneuverList: document.getElementById("maneuverList"),
  maneuverCount: document.getElementById("maneuverCount"),
  sandboxBadge: document.getElementById("sandboxBadge"),
  simPhaseBadge: document.getElementById("simPhaseBadge"),
  metaBadge: document.getElementById("metaBadge"),
  sourceNote: document.getElementById("sourceNote"),
  liveAlertBanner: document.getElementById("liveAlertBanner"),
  turnBanner: document.getElementById("turnBanner"),
  turnInstruction: document.getElementById("turnInstruction"),
  turnSub: document.getElementById("turnSub"),
  driveHud: document.getElementById("driveHud"),
  hudRoute: document.getElementById("hudRoute"),
  hudProgress: document.getElementById("hudProgress"),
  hudSpeed: document.getElementById("hudSpeed"),
  hudTime: document.getElementById("hudTime"),
  cRobotMind: document.getElementById("cRobotMind"),
  cKartografie: document.getElementById("cKartografie"),
  cImaginatio: document.getElementById("cImaginatio"),
  cProspektion: document.getElementById("cProspektion"),
  cCortex: document.getElementById("cCortex"),
  cMetakognition: document.getElementById("cMetakognition"),
  tacmrList: document.getElementById("tacmrList"),
  dreamMeta: document.getElementById("dreamMeta"),
  dreamStatus: document.getElementById("dreamStatus"),
  forecastChart: document.getElementById("forecastChart"),
};

function fmtHour(h) {
  const hh = Math.floor(h);
  const mm = Math.round((h - hh) * 60);
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function updateContextLabels() {
  els.hourVal.textContent = fmtHour(parseFloat(els.hourRange.value));
  els.precipVal.textContent = `${Math.round(parseFloat(els.precipRange.value) * 100)}%`;
  els.visVal.textContent = `${Math.round(parseFloat(els.visRange.value) * 100)}%`;
}

let alertTimeoutId = null;

function showAlert(msg, durationMs = 4500) {
  if (alertTimeoutId) {
    clearTimeout(alertTimeoutId);
    alertTimeoutId = null;
  }
  if (!msg) {
    els.liveAlertBanner.classList.add("hidden");
    return;
  }
  els.liveAlertBanner.textContent = msg;
  els.liveAlertBanner.classList.remove("hidden");
  if (durationMs > 0) {
    alertTimeoutId = setTimeout(() => {
      els.liveAlertBanner.classList.add("hidden");
      alertTimeoutId = null;
    }, durationMs);
  }
}

els.liveAlertBanner.addEventListener("click", () => showAlert(""));

function setActiveCamButton(mode) {
  document.querySelectorAll("[data-cam]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.cam === mode);
  });
}

const svState = { photos: [], idx: 0 };

function renderSvPhoto() {
  if (!svState.photos.length) {
    els.svImg.classList.add("hidden");
    els.svEmpty.classList.remove("hidden");
    els.svCaption.textContent = "Tipp: Mit ↺ / ↻ oder der Maus in der 3D-Straßenansicht umschauen.";
    return;
  }
  const p = svState.photos[svState.idx];
  els.svImg.src = p.url;
  els.svImg.classList.remove("hidden");
  els.svEmpty.classList.add("hidden");
  els.svCaption.textContent = `Foto ${svState.idx + 1}/${svState.photos.length}: ${p.title || "Umgebungsansicht"}`;
}

async function openStreetViewAt(lat, lon, label) {
  els.streetViewPanel.classList.remove("hidden");
  els.svPlace.textContent = label || `${lat.toFixed(5)}° N, ${lon.toFixed(5)}° E`;
  els.svCaption.textContent = "Lade Straßenfotos…";
  svState.photos = [];
  svState.idx = 0;
  try {
    const resp = await fetch(`/api/nav/streetview?lat=${lat}&lon=${lon}`);
    const data = await resp.json();
    svState.photos = data.photos || [];
    if (data.google_streetview_url) {
      els.btnSvGoogle.href = data.google_streetview_url;
    }
  } catch (_) {}
  renderSvPhoto();
}

// Initialize real geographic MapLibre + Three.js 3D vehicle map
const geoMap = new TatarusGeoMap("geoMap", {
  onError: (msg) => showAlert(msg),
  onCameraModeChanged: (mode) => setActiveCamButton(mode),
  onMapPick: async (lat, lon, updateLabel) => {
    try {
      const r = await fetch(`/api/nav/reverse?lat=${lat}&lon=${lon}`);
      const d = await r.json();
      updateLabel(d.label || `${lat.toFixed(5)}, ${lon.toFixed(5)}`);
    } catch (_) {
      updateLabel(`${lat.toFixed(5)}, ${lon.toFixed(5)}`);
    }
  },
  onPickOrigin: (lat, lon, label) => {
    els.originInput.value = `${label} [${lat.toFixed(5)}, ${lon.toFixed(5)}]`;
    showAlert(`Startpunkt aus Karte gewählt: ${label}`, 2800);
    runVirtualEvaluation(true, true);
  },
  onPickDestination: (lat, lon, label) => {
    els.destInput.value = `${label} [${lat.toFixed(5)}, ${lon.toFixed(5)}]`;
    showAlert(`Zielpunkt aus Karte gewählt: ${label}`, 2800);
    runVirtualEvaluation(true, true);
  },
  onOpenStreetView: (lat, lon, label) => openStreetViewAt(lat, lon, label),
});

async function apiPost(url, payload) {
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || {}),
  });
  return resp.json();
}

function normalizeForTts(text) {
  if (!text) return "";
  // Lowercase brand names so TTS pronounces "Vivia" and "Tatarus" instead of spelling V-I-V-I-A!
  return String(text)
    .replace(/\bVIVIA\b/g, "Vivia")
    .replace(/\bTATARUS\b/g, "Tatarus");
}

async function speakText(text) {
  const spoken = normalizeForTts(text);
  if (!spoken) return;
  try {
    if (state.tts.engine !== "browser") {
      const resp = await fetch("/api/nav/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: spoken,
          engine: state.tts.engine,
          voice: state.tts.voice,
          rate: state.tts.rate,
          pitch: state.tts.pitch,
        }),
      });
      const ct = resp.headers.get("Content-Type") || "";
      if (ct.includes("audio/wav")) {
        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audio.onended = () => URL.revokeObjectURL(url);
        await audio.play();
        return;
      }
    }
  } catch (_) {}
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(spoken);
    u.lang = "de-DE";
    u.rate = state.tts.rate;
    u.pitch = state.tts.pitch;
    const voices = window.speechSynthesis.getVoices();
    const matched = voices.find((v) => v.name === state.tts.voice) || voices.find((v) => v.lang.toLowerCase().startsWith("de"));
    if (matched) u.voice = matched;
    window.speechSynthesis.speak(u);
  }
}

async function populateTtsSettings() {
  if (!state.tts.info) {
    try {
      const r = await fetch("/api/nav/tts_info");
      state.tts.info = await r.json();
    } catch (_) {
      state.tts.info = { espeak_available: false, espeak_voices: [], piper_available: false, piper_voices: [] };
    }
  }
  const eng = els.ttsEngineSelect.value;
  els.ttsVoiceSelect.innerHTML = "";
  const info = state.tts.info;

  if (eng === "espeak-ng") {
    els.espeakHint.textContent = info.espeak_available
      ? `eSpeak NG aktiv (${info.espeak_path}) · Hinweis: eSpeak NG ist ein Formant-Synthesizer (robotisch). Für natürliche Stimmen wie auf Android wähle „Auto (Piper Neural)“ oder „Browser (Edge Natural)“.`
      : "eSpeak NG nicht auf diesem PC gefunden — bitte unter github.com/espeak-ng/espeak-ng installieren (sonst System-Fallback).";
    for (const v of (info.espeak_voices || [])) {
      const opt = document.createElement("option");
      opt.value = v.id;
      opt.textContent = v.label;
      els.ttsVoiceSelect.appendChild(opt);
    }
  } else if (eng === "auto" && info.piper_available) {
    els.espeakHint.textContent = "Piper Neural-TTS lokal aktiv ✓ (natürliche Offline-Stimme ohne Rauschen).";
    for (const v of (info.piper_voices || [])) {
      const opt = document.createElement("option");
      opt.value = v.id;
      opt.textContent = v.label;
      els.ttsVoiceSelect.appendChild(opt);
    }
  } else {
    els.espeakHint.textContent = "System-/Edge-Stimmen (z. B. Microsoft Katja/Conrad Natural – wie Google Neural-TTS auf Android).";
    const sysVoices = ("speechSynthesis" in window) ? window.speechSynthesis.getVoices() : [];
    const score = (v) => {
      const isDe = v.lang.toLowerCase().startsWith("de") ? 10 : 0;
      const isNat = /natural|neural|online/i.test(v.name) ? 5 : 0;
      return isDe + isNat;
    };
    const sorted = [...sysVoices].sort((a, b) => score(b) - score(a));
    for (const v of sorted) {
      const opt = document.createElement("option");
      opt.value = v.name;
      opt.textContent = `${v.name} (${v.lang})`;
      els.ttsVoiceSelect.appendChild(opt);
    }
  }
  if ([...els.ttsVoiceSelect.options].some((o) => o.value === state.tts.voice)) {
    els.ttsVoiceSelect.value = state.tts.voice;
  }
}

async function fetchBrowserTomTomTraffic(sc, apiKey) {
  if (!sc || !apiKey || !sc.routes || sc.routes.length === 0) return null;
  const flows = {};
  const incMap = new Map();
  const keyEnc = encodeURIComponent(apiKey);

  // 1. Fetch TomTom Flow speeds for every segment in parallel batches (verified via browser TLS!)
  const flowJobs = [];
  for (const r of sc.routes) {
    for (const seg of (r.segments || [])) {
      flowJobs.push({ id: seg.id, lat: seg.lat, lon: seg.lon });
    }
  }
  for (let i = 0; i < flowJobs.length; i += 6) {
    const batch = flowJobs.slice(i, i + 6);
    const resList = await Promise.allSettled(
      batch.map((j) =>
        fetch(`https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/10/json?point=${j.lat.toFixed(5)},${j.lon.toFixed(5)}&key=${keyEnc}`)
          .then((r) => (r.ok ? r.json() : null))
      )
    );
    resList.forEach((res, idx) => {
      if (res.status === "fulfilled" && res.value && res.value.flowSegmentData) {
        const fs = res.value.flowSegmentData;
        if (fs.currentSpeed > 0 && fs.freeFlowSpeed > 0) {
          flows[batch[idx].id] = { cur: fs.currentSpeed, free: fs.freeFlowSpeed };
        }
      }
    });
  }

  // 2. Fetch TomTom Incidents v5 in <= 2,100 km² corridor chunks along all routes
  const centers = [];
  for (const r of sc.routes) {
    const coords = r.geometry || [];
    if (!coords.length) continue;
    centers.push([coords[0][0], coords[0][1]]);
    const step = Math.max(1, Math.floor(coords.length / 8));
    for (let i = step; i < coords.length; i += step) {
      const c = coords[i];
      if (!centers.some((p) => Math.abs(p[0] - c[0]) < 0.25 && Math.abs(p[1] - c[1]) < 0.18)) {
        centers.push([c[0], c[1]]);
      }
    }
  }
  const fields = encodeURIComponent("{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description},from,to,delay}}}");
  for (let i = 0; i < Math.min(centers.length, 12); i += 4) {
    const batch = centers.slice(i, i + 4);
    const resList = await Promise.allSettled(
      batch.map(([clon, clat]) => {
        const bbox = `${(clon - 0.30).toFixed(4)},${(clat - 0.20).toFixed(4)},${(clon + 0.30).toFixed(4)},${(clat + 0.20).toFixed(4)}`;
        return fetch(`https://api.tomtom.com/traffic/services/5/incidentDetails?bbox=${bbox}&fields=${fields}&language=de-DE&key=${keyEnc}`)
          .then((r) => (r.ok ? r.json() : null));
      })
    );
    for (const res of resList) {
      if (res.status !== "fulfilled" || !res.value) continue;
      for (const inc of (res.value.incidents || [])) {
        const gc = inc.geometry && inc.geometry.coordinates;
        if (!gc || !gc.length) continue;
        const isLine = Array.isArray(gc[0]) && gc.length >= 2;
        const pts = isLine ? [gc[0], gc[Math.floor(gc.length / 2)], gc[gc.length - 1]] : [Array.isArray(gc[0]) ? gc[0] : gc];
        const pt = isLine ? pts[1] : pts[0];
        if (!pt || pt.length < 2) continue;
        const p = inc.properties || {};
        const id = String(p.id || `${pt[0].toFixed(4)},${pt[1].toFixed(4)}`);
        if (incMap.has(id)) continue;
        const cat = Number(p.iconCategory || 0);
        const desc = (p.events && p.events[0] && p.events[0].description) || "Verkehrsstörung";
        const title = p.from ? `${desc} (${p.from})` : desc;
        const incType = (cat === 7 || cat === 9) ? "roadworks" : (cat === 8 ? "closure" : "congestion");
        const delayS = Number(p.delay || 0);
        const hasRealDelay = delayS > 0;
        const effMin = hasRealDelay ? Number(Math.min(15, delayS / 60).toFixed(1)) : (incType === "roadworks" ? 0.8 : (incType === "closure" ? 1.5 : 0.6));
        incMap.set(id, { id, type: incType, title, delay_min: effMin, has_real_delay: hasRealDelay, lon: Number(pt[0]), lat: Number(pt[1]), checkPts: pts, isLine, simulated: false });
      }
    }
  }

  return { active: Object.keys(flows).length > 0 || incMap.size > 0, flows, incidents: [...incMap.values()] };
}

async function runVirtualEvaluation(animateProbes = true, fitRoute = true) {
  stopDrive(false);
  showAlert("");
  els.simPhaseBadge.textContent = "Routing & Virtuelle Probefahrt…";
  els.simPhaseBadge.className = "badge badge-cyan";
  els.btnEvaluate.disabled = true;

  try {
    const payload = {
      scenario_id: els.scenarioSelect.value,
      origin: els.originInput.value.trim(),
      destination: els.destInput.value.trim(),
      vehicle_mode: els.vehicleSelect.value,
      traffic_mode: els.trafficModeSelect.value,
      weekday: parseInt(els.weekdaySelect.value, 10),
      hour: parseFloat(els.hourRange.value),
      precipitation: parseFloat(els.precipRange.value),
      visibility: parseFloat(els.visRange.value),
      manual_weather: state.manualWeather,
      extra_incident_min: state.extraIncidentMin,
      tomtom_api_key: state.tomtomApiKey,
    };

    let res = await apiPost("/api/nav/evaluate", payload);
    if (!res.ok) {
      throw new Error(res.error || "Routing- oder Bewertungsfehler");
    }

    // If TomTom key is set and Python couldn't fetch TomTom directly (Windows OpenSSL CA),
    // fetch real TomTom Live Flow & Incidents directly via Edge browser TLS and re-evaluate in C++20 TATARUS!
    if (state.tomtomApiKey && els.trafficModeSelect.value !== "sim_calm" && !res.scenario.live_traffic_active) {
      els.simPhaseBadge.textContent = "Lade TomTom Live-Verkehr & Baustellen…";
      const clientTT = await fetchBrowserTomTomTraffic(res.scenario, state.tomtomApiKey);
      if (clientTT && clientTT.active) {
        const resLive = await apiPost("/api/nav/evaluate", { ...payload, client_tomtom: clientTT });
        if (resLive && resLive.ok) {
          res = resLive;
        }
      }
    }

    state.scenario = res.scenario;
    state.evaluation = res;
    state.selectedRouteId = res.recommended_route_id || (res.routes[0] && res.routes[0].id) || "A";

    els.originInput.value = res.scenario.origin;
    els.destInput.value = res.scenario.destination;
    els.sourceNote.textContent = res.scenario.source_note || "";

    // Sync sliders to real live weather when not manually overridden
    if (!state.manualWeather && res.scenario.weather && res.scenario.weather.available) {
      els.precipRange.value = String(res.scenario.precipitation);
      els.visRange.value = String(res.scenario.visibility);
      updateContextLabels();
    }

    geoMap.setVehicleType(els.vehicleSelect.value);
    geoMap.setScenario(state.scenario, state.evaluation, state.selectedRouteId, fitRoute);

    renderRouteCards();
    renderLiveWeatherAndTraffic(res.scenario);
    renderManeuvers();
    renderTelemetry(res.tatarus, res);
    renderTacmrList(res.tacmr_entries || []);
    drawForecastChart();
    els.briefingText.textContent = res.briefing || "";
    const expText = buildTatarusExperienceReport(res, res.scenario);
    if (expText) {
      els.experienceReportBox.textContent = expText;
      els.experienceReportBox.classList.remove("hidden");
    } else {
      els.experienceReportBox.classList.add("hidden");
    }

    if (animateProbes) {
      state.probeAnim.active = true;
      state.probeAnim.progress = 0;
      state.probeAnim.startTime = performance.now();
    } else {
      els.simPhaseBadge.textContent = "Virtuelle Probefahrt abgeschlossen";
      els.simPhaseBadge.className = "badge badge-ok";
    }
  } catch (err) {
    // Section 10: explicit visible error, no silent fallback to synthetic map
    showAlert(`Karten-/Routingfehler: ${err.message}`);
    els.simPhaseBadge.textContent = "Daten nicht verfügbar";
    els.simPhaseBadge.className = "badge badge-err";
  } finally {
    els.btnEvaluate.disabled = false;
  }
}

function buildTatarusExperienceReport(ev, sc) {
  if (!ev || !ev.routes || ev.routes.length === 0 || !sc) return "";
  const primary = ev.routes[0];
  const recommended = ev.routes.find((r) => r.recommended) || primary;
  const primarySc = (sc.routes || []).find((r) => r.id === primary.id);
  const incs = (primarySc && primarySc.incidents) || [];
  const pSegs = (primarySc && primarySc.segments) || [];
  const pBio = primary.biology || { stress_level_pct: 20, stress_free_pct: 80, heart_rate_bpm: 72 };
  const rBio = recommended.biology || pBio;

  const rwCount = incs.filter((i) => i.type === "roadworks").length;
  const closureCount = incs.filter((i) => i.type === "closure").length;
  const jamCount = incs.filter((i) => i.type === "congestion").length;
  const slowFlowCount = pSegs.filter((s) => s.traffic_level === "slow" || s.traffic_level === "elevated").length;
  const jamFlowCount = pSegs.filter((s) => s.traffic_level === "congested" || s.traffic_level === "severe").length;

  const findings = [];
  if (rwCount > 0) findings.push(`${rwCount} Baustelle${rwCount > 1 ? "n" : ""}`);
  if (closureCount > 0) findings.push(`${closureCount} Sperrung${closureCount > 1 ? "en" : ""}`);
  if (jamCount > 0 || jamFlowCount > 0) findings.push(`${Math.max(jamCount, jamFlowCount)} Stauabschnitt${Math.max(jamCount, jamFlowCount) > 1 ? "e" : ""}`);
  if (slowFlowCount > 0) findings.push(`${slowFlowCount} Abschnitt${slowFlowCount > 1 ? "e" : ""} mit stockendem Verkehr`);
  if (incs.length > 0) {
    const sampleTitles = incs.slice(0, 2).map((i) => i.title).join(", ");
    if (sampleTitles) findings.push(`u. a. ${sampleTitles}`);
  }
  if (sc.weather && sc.weather.alerts && sc.weather.alerts.length > 0) {
    findings.push(`Wetterwarnung (${sc.weather.alerts[0].headline})`);
  }
  if (sc.precipitation >= 0.35) findings.push("Niederschlag / Nässe");
  if (sc.visibility <= 0.55) findings.push("eingeschränkte Sicht");

  const causes = [];
  if (rwCount > 0) causes.push("Baustellen");
  if (closureCount > 0) causes.push("Sperrungen/Hindernisse");
  if (jamCount > 0 || jamFlowCount > 0 || primary.peak_hazard >= 0.55) causes.push("Stau");
  if (slowFlowCount > 0) causes.push("stockenden Verkehr");
  if (sc.precipitation >= 0.35 || (sc.weather && sc.weather.alerts && sc.weather.alerts.length > 0)) {
    causes.push("Wetterbedingungen");
  }
  if (causes.length === 0) causes.push("das allgemeine Verkehrsaufkommen");

  const findingsText = findings.length > 0
    ? `folgende Störungen und Hindernisse gefunden: ${findings.join(" · ")}`
    : "keine größeren Baustellen oder akuten Sperrungen gefunden";

  if (recommended.id !== primary.id) {
    return `VIVIA ist die von dir gewünschte Strecke (${primary.name}) virtuell abgefahren und hat dabei ${findingsText}, die für ${pBio.stress_level_pct} % Stress durch ${causes.join(", ")} (Puls ~${Math.round(pBio.heart_rate_bpm)} bpm) bei ihr führten. Deswegen empfiehlt VIVIA folgende Strecke: ${recommended.name} (${rBio.stress_free_pct} % stressfreie Fahrt, ${Math.round(recommended.predictive_eta_min)} min), um entspannter ans Ziel zu gelangen.`;
  }
  return `VIVIA ist die von dir gewünschte Strecke (${primary.name}) virtuell abgefahren und hat dabei ${findingsText}, die für ${pBio.stress_level_pct} % Stress durch ${causes.join(", ")} (Puls ~${Math.round(pBio.heart_rate_bpm)} bpm) bei ihr führten. Deswegen empfiehlt VIVIA direkt ${recommended.name} (${rBio.stress_free_pct} % stressfreie Fahrt, ${Math.round(recommended.predictive_eta_min)} min), um entspannt ans Ziel zu gelangen.`;
}

function renderRouteCards() {
  const ev = state.evaluation;
  if (!ev || !ev.routes) return;
  els.routeCards.innerHTML = "";
  const routeColors = { A: "#06b6d4", B: "#38bdf8", C: "#a855f7" };

  for (const r of ev.routes) {
    const card = document.createElement("div");
    card.className = "route-card"
      + (r.recommended ? " recommended" : "")
      + (r.id === state.selectedRouteId ? " selected" : "");

    const deltaSign = r.time_delta_min >= 0 ? "+" : "";
    const tacmrClass = r.tacmr.state === "VALID_APPLICABLE"
      ? "tag-valid"
      : (r.tacmr.state === "VALID_SUSPENDED" ? "tag-susp" : "");

    const bio = r.biology || { stress_free_pct: 75, stress_level_pct: 25, stress_label: "Gering", heart_rate_bpm: 74 };
    const stressColor = bio.stress_free_pct >= 72 ? "#22c55e" : (bio.stress_free_pct >= 50 ? "#f59e0b" : "#ef4444");
    const scRoute = state.scenario && state.scenario.routes ? state.scenario.routes.find((x) => x.id === r.id) : null;
    const incs = (scRoute && scRoute.incidents) || [];
    const rwCount = incs.filter((i) => i.type === "roadworks").length;
    const jamCount = incs.filter((i) => i.type !== "roadworks").length;
    const incBadges = [
      rwCount > 0 ? `<span class="tag tag-susp">🚧 ${rwCount} Baustelle${rwCount > 1 ? "n" : ""}</span>` : "",
      jamCount > 0 ? `<span class="tag tag-risk">⚠ ${jamCount} Störung${jamCount > 1 ? "en" : ""}</span>` : "",
    ].join("");

    card.innerHTML = `
      <div class="rc-top">
        <span class="rc-name" style="color:${routeColors[r.id] || "#e6eefc"}">${r.name}</span>
        <span class="rc-eta">${Math.round(r.predictive_eta_min)} min</span>
      </div>
      <div class="rc-meta">
        <span>${r.distance_km.toFixed(1)} km · ${r.risk_label}</span>
        <span>Statisch: ${Math.round(r.static_eta_min)}m (${deltaSign}${r.time_delta_min.toFixed(1)}m)</span>
      </div>
      <div class="stress-box">
        <div class="stress-row">
          <span>Voraussichtlich stressfreie Fahrt: <strong style="color:${stressColor}">${bio.stress_free_pct}%</strong></span>
          <span class="stress-bpm">♥ ${Math.round(bio.heart_rate_bpm)} bpm</span>
        </div>
        <div class="stress-bar"><div class="stress-fill" style="width:${bio.stress_free_pct}%;background:${stressColor}"></div></div>
        <div class="stress-sub">TATARUS Stresslevel: ${bio.stress_level_pct}% · ${bio.stress_label}</div>
      </div>
      <div class="rc-tags">
        ${r.recommended ? '<span class="tag tag-rec">★ TATARUS Empfehlung</span>' : ""}
        ${incBadges}
        <span class="tag">Probefahrt ✓</span>
        <span class="tag ${tacmrClass}">TACMR: ${r.tacmr.state}</span>
        ${r.peak_hazard >= 0.55 ? '<span class="tag tag-risk">Stau-Wachstum</span>' : ""}
      </div>
    `;
    card.addEventListener("click", () => {
      state.selectedRouteId = r.id;
      renderRouteCards();
      renderManeuvers();
      geoMap.selectRoute(r.id);
      drawForecastChart();
    });
    els.routeCards.appendChild(card);
  }
}

function renderLiveWeatherAndTraffic(sc) {
  if (!sc) return;
  const w = sc.weather || {};
  els.weatherPoints.innerHTML = "";

  if (w.available && Array.isArray(w.points) && w.points.length > 0) {
    els.liveWeatherBadge.textContent = "Open-Meteo Live ✓";
    els.liveWeatherBadge.className = "badge badge-ok";
    for (const pt of w.points) {
      const box = document.createElement("div");
      box.className = "wp-box";
      box.innerHTML = `
        <div class="wp-label">${pt.label}</div>
        <div class="wp-temp">${pt.temp_c} °C</div>
        <div class="wp-meta">${pt.condition}<br/>💧 ${pt.precip_mm} mm/h · 👁 ${pt.visibility_km} km</div>
      `;
      els.weatherPoints.appendChild(box);
    }
  } else {
    els.liveWeatherBadge.textContent = "Wetter offline";
    els.liveWeatherBadge.className = "badge badge-warn";
    els.weatherPoints.innerHTML = `<div class="wp-meta">Aktuelle Wetterdaten konnten nicht abgerufen werden.</div>`;
  }

  if (w.alerts && w.alerts.length > 0) {
    els.dwdAlertBox.textContent = `⚠ DWD-Wetterwarnung: ${w.alerts[0].headline}`;
    els.dwdAlertBox.classList.remove("hidden");
  } else {
    els.dwdAlertBox.classList.add("hidden");
  }

  els.trafficStatusLine.textContent = sc.traffic_status || "";

  // Update unmistakable Live Traffic badge + segment telemetry summary
  if (sc.live_traffic_active) {
    els.liveTrafficBadge.textContent = "TomTom Live ✓";
    els.liveTrafficBadge.className = "badge badge-ok";
    const activeRoute = (sc.routes || []).find((r) => r.id === state.selectedRouteId) || (sc.routes || [])[0];
    if (activeRoute && activeRoute.segments && activeRoute.segments.length > 0) {
      const liveSegs = activeRoute.segments.filter((s) => s.traffic_available);
      const avgCur = liveSegs.reduce((a, s) => a + s.current_speed_kmh, 0) / Math.max(1, liveSegs.length);
      const avgFree = liveSegs.reduce((a, s) => a + s.speed_limit_kmh, 0) / Math.max(1, liveSegs.length);
      const incCount = (activeRoute.incidents || []).length;
      const incSummary = incCount > 0
        ? ` · ${incCount} Live-Meldung(en): ${activeRoute.incidents.slice(0, 2).map((i) => i.title).join("; ")}`
        : " · Keine aktiven Sperrungen/Staus auf dieser Route";
      els.trafficDetailsBox.textContent =
        `Echte TomTom-Messwerte (${liveSegs.length} Abschnitte): Ø ${avgCur.toFixed(0)} km/h (Freifluss ${avgFree.toFixed(0)} km/h)${incSummary}`;
      els.trafficDetailsBox.classList.remove("hidden");
    }
  } else if (sc.traffic_is_simulated) {
    els.liveTrafficBadge.textContent = "Simulation";
    els.liveTrafficBadge.className = "badge badge-warn";
    els.trafficDetailsBox.classList.add("hidden");
  } else {
    els.liveTrafficBadge.textContent = "Keine Live-Daten";
    els.liveTrafficBadge.className = "badge badge-neutral";
    els.trafficDetailsBox.classList.add("hidden");
  }

  els.btnApiKey.textContent = state.tomtomApiKey ? "🔑 Live-API ✓" : "🔑 Live-API";
}

function renderManeuvers() {
  els.maneuverList.innerHTML = "";
  if (!state.scenario) return;
  const routeObj = state.scenario.routes.find((r) => r.id === state.selectedRouteId) || state.scenario.routes[0];
  const mvs = (routeObj && routeObj.maneuvers) || [];
  els.maneuverCount.textContent = `${mvs.length} Schritte`;
  for (const mv of mvs) {
    const row = document.createElement("div");
    row.className = "mv-item";
    const distLabel = mv.distance_m >= 1000 ? `${(mv.distance_m / 1000).toFixed(1)} km` : `${mv.distance_m} m`;
    row.innerHTML = `<span>${mv.instruction}</span><span class="mv-dist">${distLabel}</span>`;
    els.maneuverList.appendChild(row);
  }
}

function renderTelemetry(t, ev) {
  if (!t) return;
  if (t.robot_mind) {
    els.cRobotMind.textContent =
      `Erfahrungen: ${t.robot_mind.experiences} · Synapsen: ${t.robot_mind.active_synapses} · HF: ${t.robot_mind.heart_rate_bpm} bpm`;
  }
  if (t.kartografie) {
    els.cKartografie.textContent =
      `Scans: ${t.kartografie.integrated_scans} · Voxel: ${t.kartografie.mapped_voxels} (Belegt: ${t.kartografie.occupied_voxels})`;
  }
  if (ev && typeof ev.sandbox_isolation_verified === "boolean") {
    els.cImaginatio.textContent =
      `Isolation: ${ev.sandbox_isolation_verified ? "Verifiziert ✓" : "Offen"} · Beste Branch: Route ${ev.sandbox_best_branch || "–"}`;
    els.sandboxBadge.textContent = ev.sandbox_isolation_verified ? "Sandbox isoliert ✓" : "Sandbox aktiv";
  }
  if (t.prospektion) {
    els.cProspektion.textContent =
      `Konfidenz: ${(t.prospektion.prediction_confidence * 100).toFixed(0)}% · Übergänge: ${t.prospektion.learned_transitions} · Horizont: ${t.prospektion.horizon_depth}`;
  }
  if (t.cortex) {
    els.cCortex.textContent =
      `Strategie: ${t.cortex.strategy} (${(t.cortex.confidence * 100).toFixed(0)}%)`;
  }
  if (t.metakognition) {
    els.cMetakognition.textContent =
      `Status: ${t.metakognition.state} · Zuverlässigkeit: ${(t.metakognition.aggregate_reliability * 100).toFixed(0)}%`;
    els.metaBadge.textContent = t.metakognition.state;
    els.metaBadge.className = "badge " + (
      t.metakognition.state === "NOMINAL" ? "badge-ok"
        : (t.metakognition.state === "CAUTIOUS" ? "badge-warn" : "badge-err")
    );
  }
  if (t.traumkonsolidierung) {
    els.dreamMeta.textContent =
      `Zyklen: ${t.traumkonsolidierung.dream_cycles} · Fahrten: ${t.traumkonsolidierung.recorded_episodes}`;
  }
}

function renderTacmrList(entries) {
  els.tacmrList.innerHTML = "";
  for (const e of entries) {
    const row = document.createElement("div");
    row.className = "tacmr-row";
    const badgeCls = e.state === "VALID_APPLICABLE"
      ? "badge-ok"
      : (e.state === "VALID_SUSPENDED" ? "badge-warn" : (e.state === "DISPROVEN" ? "badge-err" : "badge-neutral"));
    row.innerHTML = `
      <div class="tacmr-row-top">
        <strong>${e.label}</strong>
        <span class="badge ${badgeCls}">${e.state}</span>
      </div>
      <div class="tacmr-row-sub">
        Prognose: ${(e.forecast * 100).toFixed(0)}% · Fehler: ${e.recent_error.toFixed(2)} · Proben: ${e.active_samples} · Event: ${e.event}
      </div>
    `;
    els.tacmrList.appendChild(row);
  }
}

function drawForecastChart() {
  const canvas = els.forecastChart;
  const ctx = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = "#0a1220";
  ctx.fillRect(0, 0, W, H);

  const ev = state.evaluation;
  if (!ev || !ev.routes || ev.routes.length === 0) return;

  let minY = Infinity, maxY = -Infinity;
  for (const r of ev.routes) {
    for (const v of (r.horizon_curve || [])) {
      minY = Math.min(minY, v);
      maxY = Math.max(maxY, v);
    }
  }
  if (!isFinite(minY)) return;
  minY = Math.max(0, Math.floor(minY - 4));
  maxY = Math.ceil(maxY + 4);
  const spanY = Math.max(8, maxY - minY);

  const padL = 36, padR = 14, padT = 14, padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  ctx.strokeStyle = "rgba(142, 163, 200, 0.14)";
  ctx.lineWidth = 1;
  ctx.font = "10px Segoe UI, sans-serif";
  ctx.fillStyle = "#8ea3c8";
  for (let i = 0; i <= 3; i++) {
    const y = padT + (plotH * i) / 3;
    const val = Math.round(maxY - (spanY * i) / 3);
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
    ctx.fillText(`${val}m`, 4, y + 3);
  }
  const labels = ["+0m", "+10m", "+20m", "+30m", "+40m", "+50m"];
  for (let i = 0; i < labels.length; i++) {
    const x = padL + (plotW * i) / (labels.length - 1);
    ctx.fillText(labels[i], x - 11, H - 6);
  }

  const colors = { A: "#f97316", B: "#22d3ee", C: "#a855f7" };
  for (const r of ev.routes) {
    const pts = r.horizon_curve || [];
    if (pts.length < 2) continue;
    ctx.strokeStyle = colors[r.id] || "#fff";
    ctx.lineWidth = r.id === state.selectedRouteId ? 3 : 1.8;
    ctx.beginPath();
    pts.forEach((v, i) => {
      const x = padL + (plotW * i) / (pts.length - 1);
      const y = padT + plotH * (1 - (v - minY) / spanY);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }
}

// ---------------------------------------------------------------------------
// Decoupled Rendering Interpolation Loop (60 fps visual sync with TATARUS sim)
// ---------------------------------------------------------------------------
function animationLoop(now) {
  if (state.probeAnim.active) {
    const elapsed = now - state.probeAnim.startTime;
    state.probeAnim.progress = Math.min(1, elapsed / state.probeAnim.durationMs);
    if (state.probeAnim.progress >= 1) {
      state.probeAnim.active = false;
      els.simPhaseBadge.textContent = "Virtuelle Probefahrt abgeschlossen";
      els.simPhaseBadge.className = "badge badge-ok";
    }
  }

  if (state.drive.active) {
    // Smoothly interpolate visual progress toward TATARUS simulation step progress
    state.drive.progress += (state.drive.targetProgress - state.drive.progress) * 0.14;
  }

  geoMap.syncSimulationState(
    state.probeAnim.active,
    state.probeAnim.progress,
    state.drive.active,
    state.drive.routeId,
    state.drive.progress
  );

  requestAnimationFrame(animationLoop);
}

// ---------------------------------------------------------------------------
// TATARUS Live Drive Simulation (decoupled from camera & map reloads!)
// ---------------------------------------------------------------------------
function startDrive() {
  if (!state.scenario || !state.evaluation) return;
  const routeId = state.selectedRouteId;
  const routeObj = state.scenario.routes.find((r) => r.id === routeId) || state.scenario.routes[0];
  const evalRoute = state.evaluation.routes.find((r) => r.id === routeId) || state.evaluation.routes[0];

  state.drive.active = true;
  state.drive.routeId = routeObj.id;
  state.drive.progress = 0;
  state.drive.targetProgress = 0;
  state.drive.elapsedMin = 0;
  state.drive.lastStepSeg = -1;

  els.btnStartDrive.disabled = true;
  els.btnStopDrive.disabled = false;
  els.driveHud.classList.remove("hidden");
  els.turnBanner.classList.remove("hidden");
  els.hudRoute.textContent = routeObj.name;
  els.simPhaseBadge.textContent = `TATARUS Fahrt aktiv · Route ${routeObj.id}`;
  els.simPhaseBadge.className = "badge badge-cyan";
  showAlert("");

  // Switch to Follow camera automatically on drive start
  geoMap.setCameraMode("follow");
  setActiveCamButton("follow");

  const sampler = geoMap.samplers[routeObj.id];
  const totalMeters = (sampler && sampler.totalMeters) || Math.max(100, evalRoute.distance_km * 1000);
  const timeline = buildManeuverTimeline(routeObj.geometry, routeObj.maneuvers);
  let currDistMeters = 0;
  let lastVoiceMs = performance.now();
  const dtSec = 0.25;

  state.drive.timerId = setInterval(() => {
    if (!state.drive.active) return;

    const segCount = routeObj.segments.length;
    const segIdx = Math.min(segCount - 1, Math.floor(state.drive.targetProgress * segCount));
    const aheadIdx = Math.min(segCount - 1, segIdx + 1);
    const seg = routeObj.segments[segIdx];
    const evalSeg = evalRoute.segments[segIdx] || { predicted_speed_kmh: seg.current_speed_kmh, congestion_risk: seg.hazard };
    const aheadSeg = routeObj.segments[aheadIdx];
    const aheadEval = evalRoute.segments[aheadIdx] || { congestion_risk: aheadSeg.hazard };

    // Find exact next maneuver by geographic distance along route
    let nextMv = timeline.length ? timeline[timeline.length - 1] : null;
    for (let i = 0; i < timeline.length; i++) {
      if (timeline[i].routeDistMeters > currDistMeters + 12) {
        nextMv = timeline[i];
        break;
      }
    }
    const distToTurn = nextMv ? Math.max(0, Math.round(nextMv.routeDistMeters - currDistMeters)) : 9999;

    // Smart Adaptive Demo Drive: fast-forward between turns, real-time pacing through each intersection!
    let stepMeters;
    if (distToTurn > 260) {
      const fastMps = Math.max(55, Math.min(600, (distToTurn - 220) / 2.2));
      stepMeters = Math.min(fastMps * dtSec, Math.max(20, distToTurn - 220));
    } else if (distToTurn > 65) {
      stepMeters = 18 * dtSec;
    } else {
      stepMeters = 14 * dtSec;
    }

    currDistMeters = Math.min(totalMeters, currDistMeters + stepMeters);
    state.drive.targetProgress = currDistMeters / Math.max(1, totalMeters);

    const jitter = 0.94 + Math.random() * 0.12;
    const actualSpeed = Math.max(4, evalSeg.predicted_speed_kmh * jitter);
    state.drive.actualSpeedKmh = actualSpeed;
    state.drive.predictedSpeedKmh = evalSeg.predicted_speed_kmh;
    state.drive.elapsedMin = evalRoute.predictive_eta_min * state.drive.targetProgress;

    const sample = geoMap.getSimulatedSample(routeObj.id, state.drive.targetProgress);
    const distLabel = distToTurn >= 1000 ? `${(distToTurn / 1000).toFixed(1)} km` : (distToTurn <= 25 ? "Jetzt" : `in ${distToTurn} m`);
    els.turnInstruction.textContent = nextMv ? nextMv.instruction : `Weiter auf ${seg.name}`;
    if (sample) {
      els.turnSub.textContent = `${distLabel} · ${sample.lat.toFixed(5)}° N, ${sample.lon.toFixed(5)}° E · ${seg.name}`;
    }

    const nowMs = performance.now();
    if (nextMv && nowMs - lastVoiceMs > 3200) {
      if (distToTurn <= 240 && distToTurn > 65 && !nextMv.announcedPre) {
        nextMv.announcedPre = true;
        lastVoiceMs = nowMs;
        speakText(`In ${Math.max(50, Math.round(distToTurn / 50) * 50)} Metern: ${nextMv.instruction}`);
      } else if (distToTurn <= 55 && !nextMv.announcedNow) {
        nextMv.announcedNow = true;
        nextMv.announcedPre = true;
        lastVoiceMs = nowMs;
        speakText(`Jetzt: ${nextMv.instruction}`);
      }
    }

    els.hudProgress.textContent = `${Math.round(state.drive.targetProgress * 100)} %`;
    els.hudSpeed.textContent = `${Math.round(actualSpeed)} / ${Math.round(evalSeg.predicted_speed_kmh)} km/h`;
    els.hudTime.textContent = `${state.drive.elapsedMin.toFixed(1)} / ${evalRoute.predictive_eta_min.toFixed(1)} min`;

    if (segIdx !== state.drive.lastStepSeg && !state.drive.tatarusBusy && (nowMs - state.drive.lastTatarusStepMs > 1500)) {
      state.drive.lastStepSeg = segIdx;
      state.drive.tatarusBusy = true;
      state.drive.lastTatarusStepMs = nowMs;
      apiPost("/api/nav/drive_step", {
        route_id: routeObj.id,
        segment_name: seg.name,
        x: seg.x,
        y: seg.y,
        actual_speed_kmh: actualSpeed,
        predicted_speed_kmh: evalSeg.predicted_speed_kmh,
        ahead_hazard: aheadEval.congestion_risk,
        ahead_segment_name: aheadSeg.name,
        precipitation: parseFloat(els.precipRange.value),
        visibility: parseFloat(els.visRange.value),
      }).then((stepRes) => {
        if (stepRes && stepRes.ok) {
          renderTelemetry(stepRes.tatarus, state.evaluation);
          if (stepRes.alert) showAlert(stepRes.alert);
        }
      }).catch(() => {}).finally(() => {
        state.drive.tatarusBusy = false;
      });
    }

    if (currDistMeters >= totalMeters - 5) {
      finishDrive(routeObj, evalRoute);
    }
  }, 250);
}

async function finishDrive(routeObj, evalRoute) {
  stopDrive(false);
  els.simPhaseBadge.textContent = "Ziel erreicht · TACMR aktualisiert";
  els.simPhaseBadge.className = "badge badge-ok";
  els.turnInstruction.textContent = "Ziel erreicht";

  const weekdays = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
  const wd = parseInt(els.weekdaySelect.value, 10);
  const hr = parseFloat(els.hourRange.value);

  try {
    const res = await apiPost("/api/nav/complete_drive", {
      route_id: routeObj.id,
      route_name: routeObj.name,
      corridor_tag: routeObj.corridor_tag,
      predicted_min: evalRoute.predictive_eta_min,
      actual_min: state.drive.elapsedMin,
      weekday: wd,
      hour: hr,
      traffic_load: evalRoute.mean_hazard,
      incident_severity: evalRoute.peak_hazard,
      precipitation: parseFloat(els.precipRange.value),
      visibility: parseFloat(els.visRange.value),
      context_summary: `${weekdays[wd]} ${fmtHour(hr)}`,
    });
    if (res.ok) {
      els.briefingText.textContent = res.briefing;
      renderTelemetry(res.tatarus, state.evaluation);
      renderTacmrList(res.tacmr_entries || []);
    }
  } catch (err) {
    showAlert(`Fehler beim Abschließen der Fahrt: ${err.message}`);
  }
}

function stopDrive(resetUi = true) {
  if (state.drive.timerId) {
    clearInterval(state.drive.timerId);
    state.drive.timerId = null;
  }
  state.drive.active = false;
  els.btnStartDrive.disabled = false;
  els.btnStopDrive.disabled = true;
  if (resetUi) {
    els.driveHud.classList.add("hidden");
    els.turnBanner.classList.add("hidden");
    els.simPhaseBadge.textContent = "Fahrt gestoppt";
    els.simPhaseBadge.className = "badge badge-neutral";
  }
}

async function runDreamConsolidation() {
  els.btnDream.disabled = true;
  els.dreamStatus.textContent = "Traumkonsolidierung aktiv (NREM/REM Replay & TACMR-Stabilisierung)…";
  try {
    const res = await apiPost("/api/nav/dream", { ticks: 80 });
    if (res.ok) {
      els.dreamStatus.textContent =
        `Zyklus #${res.dream_cycle} fertig · ${res.replayed_episodes} Fahrten konsolidiert · Synapsen-Tags: ${res.tagged_synapses} · LTP: ${res.ltp_events}`;
      els.briefingText.textContent = res.briefing;
      renderTelemetry(res.tatarus, state.evaluation);
      renderTacmrList(res.tacmr_entries || []);
    }
  } catch (err) {
    els.dreamStatus.textContent = `Fehler: ${err.message}`;
  } finally {
    els.btnDream.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Event Wiring
// ---------------------------------------------------------------------------
els.hourRange.addEventListener("input", updateContextLabels);
els.precipRange.addEventListener("input", () => {
  state.manualWeather = true;
  updateContextLabels();
});
els.visRange.addEventListener("input", () => {
  state.manualWeather = true;
  updateContextLabels();
});

els.btnApiKey.addEventListener("click", () => {
  els.tomtomKeyInput.value = state.tomtomApiKey;
  els.apiKeyModal.classList.remove("hidden");
});

els.btnSettings.addEventListener("click", async () => {
  els.ttsEngineSelect.value = state.tts.engine;
  els.ttsRateRange.value = String(state.tts.rate);
  els.ttsRateVal.textContent = `${state.tts.rate.toFixed(2)}x`;
  els.ttsPitchRange.value = String(state.tts.pitch);
  els.ttsPitchVal.textContent = state.tts.pitch.toFixed(2);
  await populateTtsSettings();
  els.settingsModal.classList.remove("hidden");
});
els.btnCloseSettings.addEventListener("click", () => els.settingsModal.classList.add("hidden"));
els.ttsEngineSelect.addEventListener("change", () => populateTtsSettings());
els.ttsRateRange.addEventListener("input", () => {
  els.ttsRateVal.textContent = `${parseFloat(els.ttsRateRange.value).toFixed(2)}x`;
});
els.ttsPitchRange.addEventListener("input", () => {
  els.ttsPitchVal.textContent = parseFloat(els.ttsPitchRange.value).toFixed(2);
});
els.btnTestVoice.addEventListener("click", () => {
  state.tts.engine = els.ttsEngineSelect.value;
  state.tts.voice = els.ttsVoiceSelect.value;
  state.tts.rate = parseFloat(els.ttsRateRange.value);
  state.tts.pitch = parseFloat(els.ttsPitchRange.value);
  speakText("Hallo! Hier spricht Vivia von Ralf Krümmel. Erst erleben, dann navigieren. Deine Stimme ist aktiv.");
});
els.btnSaveSettings.addEventListener("click", () => {
  state.tts.engine = els.ttsEngineSelect.value;
  state.tts.voice = els.ttsVoiceSelect.value;
  state.tts.rate = parseFloat(els.ttsRateRange.value);
  state.tts.pitch = parseFloat(els.ttsPitchRange.value);
  localStorage.setItem("tatarus_tts_engine", state.tts.engine);
  localStorage.setItem("tatarus_tts_voice", state.tts.voice);
  localStorage.setItem("tatarus_tts_rate", String(state.tts.rate));
  localStorage.setItem("tatarus_tts_pitch", String(state.tts.pitch));
  els.settingsModal.classList.add("hidden");
  showAlert("TTS-Einstellungen gespeichert ✓", 2400);
});
els.btnCloseApiKey.addEventListener("click", () => {
  els.apiKeyModal.classList.add("hidden");
});
els.btnSaveApiKey.addEventListener("click", () => {
  state.tomtomApiKey = els.tomtomKeyInput.value.trim();
  if (state.tomtomApiKey) {
    localStorage.setItem("tatarus_tomtom_key", state.tomtomApiKey);
    els.trafficModeSelect.value = "live";
  } else {
    localStorage.removeItem("tatarus_tomtom_key");
  }
  els.apiKeyModal.classList.add("hidden");
  runVirtualEvaluation(true, false);
});

// Trigger evaluation when pressing Enter in Start or Ziel fields
[els.originInput, els.destInput].forEach((inp) => {
  inp.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      state.manualWeather = false;
      runVirtualEvaluation(true, true);
    }
  });
});

document.querySelectorAll("[data-theme]").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("[data-theme]").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    geoMap.setMapTheme(btn.dataset.theme);
  });
});

document.querySelectorAll("[data-cam]").forEach((btn) => {
  btn.addEventListener("click", () => {
    setActiveCamButton(btn.dataset.cam);
    geoMap.setCameraMode(btn.dataset.cam);
  });
});

els.scenarioSelect.addEventListener("change", () => {
  state.extraIncidentMin = 0;
  const val = els.scenarioSelect.value;
  if (val === "leipzig_halle_live") {
    els.trafficModeSelect.value = "live";
    els.weekdaySelect.value = "2";
    els.hourRange.value = "12.0";
  } else if (val === "leipzig_halle_sunday") {
    els.trafficModeSelect.value = "sim_calm";
    els.weekdaySelect.value = "6";
    els.hourRange.value = "11.0";
  } else if (val === "leipzig_dresden") {
    els.trafficModeSelect.value = "sim_rush";
    els.weekdaySelect.value = "4";
    els.hourRange.value = "15.5";
  } else if (val === "berlin_potsdam") {
    els.trafficModeSelect.value = "sim_rush";
    els.weekdaySelect.value = "3";
    els.hourRange.value = "17.25";
  } else {
    els.trafficModeSelect.value = "sim_rush";
    els.weekdaySelect.value = "2";
    els.hourRange.value = "8.25";
  }
  updateContextLabels();
  els.originInput.value = "";
  els.destInput.value = "";
  runVirtualEvaluation(true, true);
});

els.vehicleSelect.addEventListener("change", () => {
  geoMap.setVehicleType(els.vehicleSelect.value);
  runVirtualEvaluation(true, false);
});

els.trafficModeSelect.addEventListener("change", () => runVirtualEvaluation(true, false));
els.btnEvaluate.addEventListener("click", () => runVirtualEvaluation(true, true));
els.btnExplorePlace.addEventListener("click", async () => {
  const q = els.destInput.value.trim();
  if (!q) {
    showAlert("Bitte einen Ort oder eine Adresse zum Erkunden eingeben.", 2500);
    return;
  }
  showAlert(`Suche "${q}" auf der Karte…`, 2000);
  try {
    const resp = await fetch(`/api/nav/search?q=${encodeURIComponent(q)}`);
    const data = await resp.json();
    const first = data.results && data.results[0];
    if (!first) {
      showAlert(`Ort nicht gefunden: "${q}"`, 3500);
      return;
    }
    if (geoMap.map) {
      geoMap.map.easeTo({
        center: [first.lon, first.lat],
        zoom: 16.4,
        pitch: 52,
        duration: 850,
      });
      geoMap.showPickPopup(first.lon, first.lat, first.label);
    }
    showAlert(`Erkunde ${first.label} — tippe auf die Karte für Start/Ziel oder Street-View`, 3500);
  } catch (err) {
    showAlert(`Suchfehler: ${err.message}`, 3500);
  }
});
els.btnInjectJam.addEventListener("click", () => {
  state.extraIncidentMin += 8;
  runVirtualEvaluation(true, false);
});
els.btnReset.addEventListener("click", async () => {
  stopDrive(true);
  state.extraIncidentMin = 0;
  await apiPost("/api/nav/reset", { seed_priors: true });
  await runVirtualEvaluation(true, true);
});
els.btnSpeak.addEventListener("click", () => {
  const txt = els.experienceReportBox.textContent || els.briefingText.textContent;
  speakText(txt);
});
els.btnStartDrive.addEventListener("click", startDrive);
els.btnStopDrive.addEventListener("click", () => stopDrive(true));
els.btnDream.addEventListener("click", runDreamConsolidation);

els.btnStreetView.addEventListener("click", () => {
  if (!geoMap.map) return;
  const c = geoMap.map.getCenter();
  geoMap.enterStreetView3D(c.lng, c.lat);
  openStreetViewAt(c.lat, c.lng, "Aktueller Kartenausschnitt");
});
els.btnSvClose.addEventListener("click", () => {
  els.streetViewPanel.classList.add("hidden");
  geoMap.setCameraMode("3d");
  setActiveCamButton("3d");
});
els.btnSvRotL.addEventListener("click", () => geoMap.rotateStreetView(-45));
els.btnSvRotR.addEventListener("click", () => geoMap.rotateStreetView(45));
els.btnSvPrev.addEventListener("click", () => {
  if (!svState.photos.length) return;
  svState.idx = (svState.idx - 1 + svState.photos.length) % svState.photos.length;
  renderSvPhoto();
});
els.btnSvNext.addEventListener("click", () => {
  if (!svState.photos.length) return;
  svState.idx = (svState.idx + 1) % svState.photos.length;
  renderSvPhoto();
});

// Dismiss VIVIA splash smoothly after 2.1s or on click
const splashEl = document.getElementById("viviaSplash");
if (splashEl) {
  const hideSplash = () => splashEl.classList.add("fade-out");
  splashEl.addEventListener("click", hideSplash);
  setTimeout(hideSplash, 2100);
}

// Initial boot — default to Live (TomTom) whenever a key is saved!
if (state.tomtomApiKey) {
  els.trafficModeSelect.value = "live";
}
updateContextLabels();
requestAnimationFrame(animationLoop);
runVirtualEvaluation(true, true);
