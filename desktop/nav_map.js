/* TATARUS NAVIGATOR — Geographic 3D Navigation Map (MapLibre GL JS + Three.js CustomLayer)
 *
 * - Real OpenStreetMap vector tiles (Light: OpenFreeMap Liberty, Dark: CARTO Dark Matter + 3D buildings,
 *   Satellite: Esri World Imagery + Labels).
 * - Full-resolution road-following OSRM route geometries with honest traffic coloring (unknown = gray).
 * - Geographically anchored TATARUS GLB 3D models (TATARUS_AUTO, TATARUS_BIKE, TATARUS_PEDESTRIAN)
 *   with computed vertex normals, part-specific PBR materials, Z-up/+Y-forward alignment, and
 *   5 smooth navigation camera modes (2D, 3D, Follow, Free, Overview).
 */

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const MODEL_PATHS = {
  auto: "tatarus_models/TATARUS_AUTO.glb",
  bike: "tatarus_models/TATARUS_BIKE.glb",
  pedestrian: "tatarus_models/TATARUS_PEDESTRIAN.glb",
};

const TRAFFIC_COLORS = {
  free: "#22c55e",       // Grün: fließender Verkehr
  elevated: "#eab308",   // Gelb: erhöhte Verkehrsbelastung
  slow: "#f97316",       // Orange: stockender Verkehr
  congested: "#ef4444",  // Rot: erhebliche Verzögerungen
  severe: "#991b1b",     // Dunkelrot: schwerwiegende Störungen
  unknown: "#64748b",    // Grau: keine zuverlässigen Verkehrsdaten
};

function makeSatelliteStyle() {
  return {
    version: 8,
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: {
      "esri-sat": {
        type: "raster",
        tiles: [
          "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        ],
        tileSize: 256,
        maxzoom: 19,
        attribution: "Tiles © Esri — Maxar, Earthstar Geographics, GIS User Community",
      },
      "esri-ref-roads": {
        type: "raster",
        tiles: [
          "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}",
        ],
        tileSize: 256,
        maxzoom: 19,
      },
      "esri-ref-places": {
        type: "raster",
        tiles: [
          "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
        ],
        tileSize: 256,
        maxzoom: 19,
      },
    },
    layers: [
      { id: "esri-sat-layer", type: "raster", source: "esri-sat" },
      { id: "esri-roads-layer", type: "raster", source: "esri-ref-roads", paint: { "raster-opacity": 0.85 } },
      { id: "esri-places-layer", type: "raster", source: "esri-ref-places", paint: { "raster-opacity": 0.92 } },
    ],
  };
}

const MAP_STYLES = {
  dark: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
  light: "https://tiles.openfreemap.org/styles/liberty",
  satellite: makeSatelliteStyle(),
};

function lerpAngle(current, target, alpha) {
  let diff = ((target - current + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return current + diff * alpha;
}

/**
 * Fixes the black-model issue in all 3 TATARUS GLB files:
 * 1. Computes vertex normals (original GLB primitives only had POSITION + COLOR_0, no NORMAL).
 * 2. Applies part-specific PBR materials with flatShading, tuned roughness/metalness, and subtle
 *    emissive fill so each model matches the TATARUS design in Light, Dark, and Satellite modes.
 */
function styleTatarusModel(root, vehicleType, holographic = false, tintHex = 0x22d3ee) {
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    if (obj.geometry) {
      // Ensure normals exist — without NORMAL, PBR lighting evaluates to 0 (black)!
      obj.geometry.computeVertexNormals();
    }

    const name = (obj.name || "").toLowerCase();

    if (holographic) {
      obj.material = new THREE.MeshStandardMaterial({
        color: tintHex,
        emissive: tintHex,
        emissiveIntensity: 0.55,
        transparent: true,
        opacity: 0.68,
        roughness: 0.35,
        metalness: 0.1,
        flatShading: true,
        depthWrite: false,
      });
      return;
    }

    let color = 0x38bdf8;
    let emissive = 0x0b2535;
    let emissiveIntensity = 0.28;
    let metalness = 0.22;
    let roughness = 0.38;

    if (vehicleType === "auto") {
      if (name.includes("headlight")) {
        color = 0xffffff; emissive = 0xe0f7ff; emissiveIntensity = 0.95; metalness = 0.05; roughness = 0.15;
      } else if (name.includes("taillight")) {
        color = 0xff3b3b; emissive = 0xff1f1f; emissiveIntensity = 0.9; metalness = 0.05; roughness = 0.2;
      } else if (name.includes("side_light")) {
        color = 0x00e5ff; emissive = 0x00d4e8; emissiveIntensity = 0.8; metalness = 0.1; roughness = 0.2;
      } else if (name.includes("tire")) {
        color = 0x1b2028; emissive = 0x090b0f; emissiveIntensity = 0.25; metalness = 0.05; roughness = 0.85;
      } else if (name.includes("hub")) {
        color = 0xdce6f2; emissive = 0x3b4856; emissiveIntensity = 0.3; metalness = 0.45; roughness = 0.28;
      } else if (name.includes("cabin")) {
        // Distinct dark tinted windows
        color = 0x192b3d; emissive = 0x0c1b29; emissiveIntensity = 0.35; metalness = 0.35; roughness = 0.16;
      } else if (name.includes("hood")) {
        // Bright silver-cyan hood
        color = 0x7dd3fc; emissive = 0x123e56; emissiveIntensity = 0.32; metalness = 0.28; roughness = 0.30;
      } else {
        // chassis, rear, roof: signature TATARUS turquoise-blue bodywork
        color = 0x1fb6d8; emissive = 0x0b3c4d; emissiveIntensity = 0.34; metalness = 0.25; roughness = 0.34;
      }
    } else if (vehicleType === "bike") {
      if (name.includes("tire") || name.includes("saddle")) {
        color = 0x1b2028; emissive = 0x090b0f; emissiveIntensity = 0.25; metalness = 0.05; roughness = 0.85;
      } else if (name.includes("visor")) {
        color = 0x00e5ff; emissive = 0x00d4e8; emissiveIntensity = 0.9; metalness = 0.1; roughness = 0.18;
      } else if (name.includes("frame")) {
        color = 0x06b6d4; emissive = 0x083d4a; emissiveIntensity = 0.38; metalness = 0.25; roughness = 0.32;
      } else if (
        name.includes("hub") || name.includes("spoke") ||
        name.includes("seatpost") || name.includes("stem") || name.includes("handlebar")
      ) {
        color = 0xd8e2ec; emissive = 0x3b4856; emissiveIntensity = 0.3; metalness = 0.42; roughness = 0.28;
      } else if (name.includes("torso") || name.includes("helmet")) {
        // Clearly distinguishable rider jacket & helmet
        color = 0xe2e8f0; emissive = 0x334155; emissiveIntensity = 0.32; metalness = 0.15; roughness = 0.42;
      } else if (name.includes("upperarm") || name.includes("forearm")) {
        color = 0x38bdf8; emissive = 0x0c3448; emissiveIntensity = 0.32; metalness = 0.15; roughness = 0.42;
      } else {
        // Rider legs / feet
        color = 0x475569; emissive = 0x1b2534; emissiveIntensity = 0.28; metalness = 0.1; roughness = 0.55;
      }
    } else {
      // TATARUS_PEDESTRIAN: bright metallic body + turquoise accents + clear limb contrast
      if (name.includes("chest_light") || name.includes("visor")) {
        color = 0x00e5ff; emissive = 0x00d8ee; emissiveIntensity = 0.95; metalness = 0.1; roughness = 0.18;
      } else if (
        name.includes("torso") || name.includes("head") || name.includes("pelvis") ||
        name.includes("shoulder") || name.includes("forearm") || name.includes("knee") || name.includes("neck")
      ) {
        color = 0xdce6f2; emissive = 0x3b4c5e; emissiveIntensity = 0.34; metalness = 0.28; roughness = 0.30;
      } else {
        // upperarm, hand, thigh, shin, boot: steel-blue contrast so arms & legs are unmistakable
        color = 0x5c738f; emissive = 0x1d2b3b; emissiveIntensity = 0.30; metalness = 0.25; roughness = 0.38;
      }
    }

    obj.material = new THREE.MeshStandardMaterial({
      color,
      emissive,
      emissiveIntensity,
      metalness,
      roughness,
      flatShading: true,
      side: THREE.DoubleSide,
    });
    obj.frustumCulled = false;
  });
}

function haversineMeters(lon1, lat1, lon2, lat2) {
  const R = 6371000;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Precomputes cumulative distances along a [[lon, lat], ...] polyline for constant-speed sampling. */
export function buildRouteSampler(coords) {
  if (!coords || coords.length === 0) {
    return { totalMeters: 0, sample: () => ({ lon: 12.3821, lat: 51.3455, bearingRad: 0, idx: 0 }), sliceTo: () => [] };
  }
  const cum = [0];
  for (let i = 1; i < coords.length; i++) {
    cum.push(cum[i - 1] + haversineMeters(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]));
  }
  const totalMeters = Math.max(1, cum[cum.length - 1]);

  function sample(tNorm) {
    const clamped = Math.max(0, Math.min(1, tNorm));
    const targetDist = clamped * totalMeters;
    // Binary search
    let lo = 0, hi = cum.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= targetDist) lo = mid;
      else hi = mid;
    }
    const segLen = Math.max(1e-6, cum[hi] - cum[lo]);
    const frac = Math.max(0, Math.min(1, (targetDist - cum[lo]) / segLen));
    const lon = coords[lo][0] + (coords[hi][0] - coords[lo][0]) * frac;
    const lat = coords[lo][1] + (coords[hi][1] - coords[lo][1]) * frac;

    // Look slightly ahead along the road for stable heading without micro-jitter
    const aheadDist = Math.min(totalMeters, targetDist + Math.min(35, totalMeters * 0.008));
    let aLo = lo, aHi = cum.length - 1;
    while (aLo < aHi - 1) {
      const mid = (aLo + aHi) >> 1;
      if (cum[mid] <= aheadDist) aLo = mid;
      else aHi = mid;
    }
    const aSeg = Math.max(1e-6, cum[aHi] - cum[aLo]);
    const aFrac = Math.max(0, Math.min(1, (aheadDist - cum[aLo]) / aSeg));
    const aLon = coords[aLo][0] + (coords[aHi][0] - coords[aLo][0]) * aFrac;
    const aLat = coords[aLo][1] + (coords[aHi][1] - coords[aLo][1]) * aFrac;

    const m0 = maplibregl.MercatorCoordinate.fromLngLat([lon, lat], 0);
    const m1 = maplibregl.MercatorCoordinate.fromLngLat([aLon, aLat], 0);
    const dx = m1.x - m0.x;
    const dy = m1.y - m0.y;
    // Loaded GLB is Y-up, +Z-forward. After rotX(+PI/2) -> rotZ(yaw) -> scale(s, -s, s),
    // forward (+Z) maps to (+sin(yaw), +cos(yaw), 0) in Mercator (dx, dy) and UP (+Y) maps to +Z (up!):
    const modelYawRad = (dx * dx + dy * dy > 1e-18) ? Math.atan2(dx, dy) : 0;
    // Compass bearing in degrees (0 = North, 90 = East) for Follow camera:
    const compassBearingDeg = (dx * dx + dy * dy > 1e-18) ? ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360 : 0;

    return { lon, lat, modelYawRad, compassBearingDeg, idx: lo, distMeters: targetDist };
  }

  function sliceTo(tNorm) {
    const s = sample(tNorm);
    const out = coords.slice(0, s.idx + 1);
    out.push([s.lon, s.lat]);
    return out;
  }

  /**
   * Projects a raw GPS (lon, lat) orthogonally onto the route polyline in true meters!
   * Prefers segments near hintMeters to avoid jumping to crossing streets at intersections.
   */
  function projectPoint(lon, lat, hintMeters = -1) {
    const cosLat = Math.cos((lat * Math.PI) / 180);
    const kx = 111320 * cosLat;
    const ky = 110540;

    const searchRange = (minM, maxM) => {
      let bestDist2 = Infinity;
      let bestLon = coords[0][0];
      let bestLat = coords[0][1];
      let bestRouteM = 0;
      let bestIdx = 0;
      for (let i = 0; i < coords.length - 1; i++) {
        if (cum[i + 1] < minM || cum[i] > maxM) continue;
        const ax = (coords[i][0] - lon) * kx;
        const ay = (coords[i][1] - lat) * ky;
        const bx = (coords[i + 1][0] - lon) * kx;
        const by = (coords[i + 1][1] - lat) * ky;
        const dx = bx - ax;
        const dy = by - ay;
        const l2 = dx * dx + dy * dy;
        const t = l2 > 1e-6 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
        const px = ax + t * dx;
        const py = ay + t * dy;
        const d2 = px * px + py * py;
        if (d2 < bestDist2) {
          bestDist2 = d2;
          bestLon = coords[i][0] + (coords[i + 1][0] - coords[i][0]) * t;
          bestLat = coords[i][1] + (coords[i + 1][1] - coords[i][1]) * t;
          bestRouteM = cum[i] + (cum[i + 1] - cum[i]) * t;
          bestIdx = i;
        }
      }
      return {
        lon: bestLon,
        lat: bestLat,
        routeMeters: bestRouteM,
        progress: Math.max(0, Math.min(1, bestRouteM / totalMeters)),
        distMeters: Math.sqrt(bestDist2),
        idx: bestIdx,
      };
    };

    // First try a tight local window around current route progress (-40m .. +260m) to stay locked at intersections
    if (hintMeters >= 0) {
      const local = searchRange(Math.max(0, hintMeters - 40), Math.min(totalMeters, hintMeters + 260));
      if (local.distMeters <= 45) return local;
    }
    return searchRange(0, totalMeters);
  }

  return { totalMeters, sample, sliceTo, projectPoint };
}

/**
 * Maps every OSRM maneuver [lon, lat] onto its exact monotonic distance along the route polyline.
 * Guarantees turn-by-turn banners & voice announcements match the exact intersection on the map!
 */
export function buildManeuverTimeline(coords, maneuvers) {
  if (!coords || coords.length === 0 || !maneuvers || maneuvers.length === 0) return [];
  const cum = [0];
  for (let i = 1; i < coords.length; i++) {
    cum.push(cum[i - 1] + haversineMeters(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]));
  }
  const timeline = [];
  let cursor = 0;
  for (const mv of maneuvers) {
    let bestIdx = cursor;
    let bestD = Infinity;
    for (let i = cursor; i < coords.length; i++) {
      const d = (coords[i][0] - mv.lon) ** 2 + (coords[i][1] - mv.lat) ** 2;
      if (d < bestD) {
        bestD = d;
        bestIdx = i;
      }
    }
    cursor = bestIdx;
    timeline.push({
      ...mv,
      routeDistMeters: cum[bestIdx],
      announcedPre: false,
      announcedNow: false,
    });
  }
  return timeline;
}

export class TatarusGeoMap {
  constructor(containerId, callbacks = {}) {
    this.containerId = containerId;
    this.callbacks = callbacks;
    this.mapTheme = "dark";
    this.cameraMode = "3d"; // '2d' | '3d' | 'follow' | 'free' | 'overview'
    this.vehicleType = "auto";
    this.show3DBuildings = true;
    this.scenario = null;
    this.evaluation = null;
    this.selectedRouteId = "A";
    this.samplers = {};

    this.modelTemplates = {}; // key -> THREE.Group (reused across style reloads!)
    this.modelsLoaded = {};
    this.loader = new GLTFLoader();

    // Runtime simulation render state (interpolated smoothly from TATARUS simulation)
    this.simVisual = {
      probeActive: false,
      probeProgress: 0,
      driveActive: false,
      driveRouteId: "A",
      driveProgress: 0,
    };
    this.smoothedYaw = {};
    this.lastFollowCamMs = 0;
    this.lastProgressUpdateMs = 0;

    // Three.js layer state
    this.threeCamera = new THREE.Camera();
    this.threeScene = new THREE.Scene();
    this.threeRenderer = null;
    this.driverMesh = null;
    this.probeMeshes = {};
    this.prospectionLine = null;
    this.prospectionDot = null;
    this._setupThreeLights();
    this._preloadModels();

    this.markers = [];
    this.pickPopup = null;
    this._initMap();
  }

  _setupThreeLights() {
    // High-clarity lighting so models are crisp and colored in Light, Dark, and Satellite modes
    const ambient = new THREE.AmbientLight(0xffffff, 1.35);
    this.threeScene.add(ambient);

    const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x334155, 1.15);
    hemi.position.set(0, 0, 1);
    this.threeScene.add(hemi);

    const dir1 = new THREE.DirectionalLight(0xffffff, 1.45);
    dir1.position.set(0.6, -0.7, 1.2).normalize();
    this.threeScene.add(dir1);

    const dir2 = new THREE.DirectionalLight(0xbae6fd, 0.75);
    dir2.position.set(-0.8, 0.6, 0.9).normalize();
    this.threeScene.add(dir2);

    // Prospection look-ahead line & target sphere
    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, 0),
    ]);
    this.prospectionLine = new THREE.Line(
      lineGeo,
      new THREE.LineBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.95 })
    );
    this.prospectionLine.visible = false;
    this.threeScene.add(this.prospectionLine);

    this.prospectionDot = new THREE.Mesh(
      new THREE.SphereGeometry(1, 14, 14),
      new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.9 })
    );
    this.prospectionDot.visible = false;
    this.threeScene.add(this.prospectionDot);
  }

  _preloadModels() {
    for (const [key, url] of Object.entries(MODEL_PATHS)) {
      this.loader.load(
        url,
        (gltf) => {
          const root = gltf.scene;
          // Loaded GLB is Y-up (+Z forward): ensure wheels/feet sit cleanly at Y = 0
          const box = new THREE.Box3().setFromObject(root);
          root.position.y -= box.min.y;
          this.modelTemplates[key] = root;
          this.modelsLoaded[key] = true;
          if (key === this.vehicleType) {
            this._rebuildVehicleMeshes();
          }
          if (this.callbacks.onModelsChanged) {
            this.callbacks.onModelsChanged(this.modelsLoaded);
          }
          if (this.map) this.map.triggerRepaint();
        },
        undefined,
        (err) => {
          console.error(`[TATARUS 3D] Fehler beim Laden von ${url}:`, err);
          if (this.callbacks.onError) {
            this.callbacks.onError(`3D-Modell konnte nicht geladen werden (${url}).`);
          }
        }
      );
    }
  }

  _createStyledModel(holographic = false, tintHex = 0x22d3ee) {
    const tpl = this.modelTemplates[this.vehicleType];
    if (!tpl) return null;
    const wrapper = new THREE.Group();
    const clone = tpl.clone(true);
    styleTatarusModel(clone, this.vehicleType, holographic, tintHex);
    wrapper.add(clone);
    return wrapper;
  }

  _disposeObject(obj) {
    if (!obj) return;
    obj.traverse((child) => {
      if (child.isMesh && child.material) {
        if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
        else child.material.dispose();
      }
    });
  }

  _rebuildVehicleMeshes() {
    if (this.driverMesh) {
      this.threeScene.remove(this.driverMesh);
      this._disposeObject(this.driverMesh);
      this.driverMesh = null;
    }
    this.driverMesh = this._createStyledModel(false);
    if (this.driverMesh) {
      this.driverMesh.visible = false;
      this.threeScene.add(this.driverMesh);
    }

    for (const rid of Object.keys(this.probeMeshes)) {
      this.threeScene.remove(this.probeMeshes[rid]);
      this._disposeObject(this.probeMeshes[rid]);
    }
    this.probeMeshes = {};

    const colors = { A: 0xf97316, B: 0x22d3ee, C: 0xa855f7 };
    for (const rid of ["A", "B", "C"]) {
      const m = this._createStyledModel(true, colors[rid]);
      if (m) {
        m.visible = false;
        this.probeMeshes[rid] = m;
        this.threeScene.add(m);
      }
    }
    if (this.map) this.map.triggerRepaint();
  }

  _initMap() {
    if (typeof maplibregl === "undefined") {
      if (this.callbacks.onError) {
        this.callbacks.onError("MapLibre GL JS konnte nicht geladen werden (keine Internetverbindung?).");
      }
      return;
    }

    this.map = new maplibregl.Map({
      container: this.containerId,
      style: MAP_STYLES[this.mapTheme],
      center: [12.18, 51.41],
      zoom: 11.2,
      pitch: 52,
      bearing: 0,
      antialias: true,
      maxTileCacheSize: 64, // Bounded tile cache for 4 GB AMD GPU
      attributionControl: false,
    });

    this.map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
    this.map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
    this.map.addControl(new maplibregl.ScaleControl({ maxWidth: 110, unit: "metric" }), "top-left");

    // Show MapLibre attribution pill briefly (3.5 s), then auto-collapse to compact (i) button
    this.map.on("load", () => {
      setTimeout(() => {
        const attrib = document.querySelector(".maplibregl-ctrl-attrib");
        if (attrib) {
          attrib.classList.add("maplibregl-compact");
          attrib.classList.remove("maplibregl-compact-show");
          attrib.removeAttribute("open");
        }
      }, 3500);
    });

    // If user manually pans/rotates while in Follow mode, switch cleanly to Free mode
    this.map.on("dragstart", () => {
      if (this.cameraMode === "follow") {
        this.cameraMode = "free";
        if (this.callbacks.onCameraModeChanged) this.callbacks.onCameraModeChanged("free");
      }
    });

    // Map-click picker: detects POI symbols (shops, cafés, stations...) first, otherwise opens Start/Ziel picker!
    this.map.on("click", (e) => {
      if (this.simVisual.driveActive) return;
      const { lng, lat } = e.lngLat;
      const poi = this._detectPoiAtPoint(e.point);
      if (poi) {
        const pLon = poi.lon !== undefined ? poi.lon : lng;
        const pLat = poi.lat !== undefined ? poi.lat : lat;
        this.showPoiPopup(pLon, pLat, poi, { loading: true });
        if (this.callbacks.onPoiLookup) {
          this.callbacks.onPoiLookup(pLat, pLon, poi.name, (details) => {
            this.showPoiPopup(pLon, pLat, poi, details || {});
          });
        }
        return;
      }
      if (this.callbacks.onMapPick) {
        this.showPickPopup(lng, lat, "Adresse wird geladen…");
        this.callbacks.onMapPick(lat, lng, (label) => {
          this.showPickPopup(lng, lat, label);
        });
      }
    });

    this.map.on("error", (e) => {
      const msg = e && e.error && e.error.message ? e.error.message : "Kartendaten-Ladefehler";
      // Ignore benign aborted tile requests during rapid pan/zoom
      if (/abort/i.test(msg)) return;
      console.warn("[TATARUS Map]", msg);
      if (this.callbacks.onError) {
        this.callbacks.onError(`Kartendaten-Warnung: ${msg}`);
      }
    });

    this.map.on("style.load", () => {
      this._ensure3DBuildingsLayer();
      this._ensureRouteLayers();
      this._ensureThreeCustomLayer();
      if (this.scenario) {
        this._updateRouteSources();
        this._updateMarkers();
      }
    });
  }

  _ensure3DBuildingsLayer() {
    if (!this.map) return;
    // OpenFreeMap Liberty already has a native 3D building layer; for Dark Matter we add OpenFreeMap 3D buildings!
    if (this.mapTheme === "dark" && !this.map.getSource("openfreemap-buildings")) {
      try {
        this.map.addSource("openfreemap-buildings", {
          type: "vector",
          url: "https://tiles.openfreemap.org/planet",
        });
        // Insert below first symbol layer so street & place labels stay crisp on top!
        const layers = this.map.getStyle().layers || [];
        let labelLayerId;
        for (const l of layers) {
          if (l.type === "symbol" && l.layout && l.layout["text-field"]) {
            labelLayerId = l.id;
            break;
          }
        }
        this.map.addLayer(
          {
            id: "tatarus-3d-buildings",
            source: "openfreemap-buildings",
            "source-layer": "building",
            type: "fill-extrusion",
            minzoom: 13,
            paint: {
              "fill-extrusion-color": "#1e293b",
              "fill-extrusion-height": ["coalesce", ["get", "render_height"], 10],
              "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
              "fill-extrusion-opacity": 0.78,
            },
          },
          labelLayerId
        );

        // Full OpenFreeMap POIs (shops, transit, cafés, pharmacies, packstations) on Dark Map too!
        this.map.addLayer({
          id: "tatarus-dark-poi-dots",
          source: "openfreemap-buildings",
          "source-layer": "poi",
          type: "circle",
          minzoom: 14,
          filter: ["has", "name"],
          paint: {
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 14, 3.2, 17, 5.5],
            "circle-color": [
              "match",
              ["get", "class"],
              ["railway", "bus", "transit", "aerialway"], "#38bdf8",
              ["shop", "grocery", "clothing_store", "chemist", "books", "shoes"], "#a78bfa",
              ["cafe", "restaurant", "fast_food", "bar", "pub", "bakery"], "#fbbf24",
              ["hospital", "doctors", "pharmacy"], "#f43f5e",
              ["park", "garden", "cemetery"], "#34d399",
              ["fuel", "parking"], "#60a5fa",
              "#94a3b8"
            ],
            "circle-stroke-color": "#09111f",
            "circle-stroke-width": 1.4,
            "circle-opacity": 0.92,
          },
        });

        this.map.addLayer({
          id: "tatarus-dark-poi-labels",
          source: "openfreemap-buildings",
          "source-layer": "poi",
          type: "symbol",
          minzoom: 14.3,
          filter: ["has", "name"],
          layout: {
            "text-field": ["coalesce", ["get", "name:de"], ["get", "name:latin"], ["get", "name"]],
            "text-font": ["Open Sans Regular"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 14.3, 10.5, 17, 12.5],
            "text-offset": [0, 0.9],
            "text-anchor": "top",
            "text-max-width": 9,
            "text-optional": true,
          },
          paint: {
            "text-color": [
              "match",
              ["get", "class"],
              ["railway", "bus", "transit"], "#7dd3fc",
              ["shop", "grocery", "clothing_store", "chemist", "books", "shoes"], "#ddd6fe",
              ["cafe", "restaurant", "fast_food", "bar", "pub", "bakery"], "#fde68a",
              ["hospital", "doctors", "pharmacy"], "#fda4af",
              "#e2e8f0"
            ],
            "text-halo-color": "#09111f",
            "text-halo-width": 1.6,
          },
        });
      } catch (err) {
        console.warn("[TATARUS Map] 3D-Gebäude/POI-Layer übersprungen:", err);
      }
    }
  }

  _ensureRouteLayers() {
    if (!this.map || this.map.getSource("tatarus-alt-routes")) return;

    const emptyFC = { type: "FeatureCollection", features: [] };
    this.map.addSource("tatarus-alt-routes", { type: "geojson", data: emptyFC });
    this.map.addSource("tatarus-active-route", { type: "geojson", data: emptyFC });
    this.map.addSource("tatarus-traffic-segments", { type: "geojson", data: emptyFC });
    this.map.addSource("tatarus-simulated-progress", { type: "geojson", data: emptyFC });

    // 1. Alternative routes (subtle)
    this.map.addLayer({
      id: "tatarus-alt-routes-line",
      type: "line",
      source: "tatarus-alt-routes",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": ["get", "color"],
        "line-width": ["interpolate", ["linear"], ["zoom"], 8, 3, 14, 5.5],
        "line-opacity": 0.45,
        "line-dasharray": [2, 1.5],
      },
    });

    // 2. Active route casing (high contrast on both Light & Dark maps)
    this.map.addLayer({
      id: "tatarus-active-casing",
      type: "line",
      source: "tatarus-active-route",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": "#041624",
        "line-width": ["interpolate", ["linear"], ["zoom"], 8, 7, 14, 12],
        "line-opacity": 0.85,
      },
    });

    // 3. Active route base stroke (TATARUS Turquoise)
    this.map.addLayer({
      id: "tatarus-active-line",
      type: "line",
      source: "tatarus-active-route",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": "#06b6d4",
        "line-width": ["interpolate", ["linear"], ["zoom"], 8, 4.5, 14, 8],
        "line-opacity": 0.92,
      },
    });

    // 4. Segment-by-segment traffic color overlay (green/yellow/orange/red/darkred/gray)
    this.map.addLayer({
      id: "tatarus-traffic-line",
      type: "line",
      source: "tatarus-traffic-segments",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": ["get", "trafficColor"],
        "line-width": ["interpolate", ["linear"], ["zoom"], 8, 3.2, 14, 5.5],
        "line-opacity": 0.94,
      },
    });

    // 5. Already simulated / driven route portion (bright cyan glow)
    this.map.addLayer({
      id: "tatarus-progress-line",
      type: "line",
      source: "tatarus-simulated-progress",
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": "#67e8f9",
        "line-width": ["interpolate", ["linear"], ["zoom"], 8, 4, 14, 7],
        "line-opacity": 0.95,
      },
    });

    // 6. Directional chevrons along active route
    this.map.addLayer({
      id: "tatarus-route-arrows",
      type: "symbol",
      source: "tatarus-active-route",
      layout: {
        "symbol-placement": "line",
        "symbol-spacing": 95,
        "text-field": "▶",
        "text-size": 12,
        "text-keep-upright": false,
        "text-allow-overlap": true,
      },
      paint: {
        "text-color": "#ffffff",
        "text-halo-color": "#041624",
        "text-halo-width": 1.5,
      },
    });
  }

  _ensureThreeCustomLayer() {
    if (!this.map || this.map.getLayer("tatarus-3d-vehicles")) return;

    const self = this;
    const customLayer = {
      id: "tatarus-3d-vehicles",
      type: "custom",
      renderingMode: "3d",

      onAdd(map, gl) {
        self.threeRenderer = new THREE.WebGLRenderer({
          canvas: map.getCanvas(),
          context: gl,
          antialias: true,
        });
        self.threeRenderer.autoClear = false;
        self.threeRenderer.outputColorSpace = THREE.SRGBColorSpace;
        self.threeRenderer.toneMapping = THREE.ACESFilmicToneMapping;
        self.threeRenderer.toneMappingExposure = 1.25;
      },

      render(gl, matrix) {
        if (!self.threeRenderer || !self.map) return;

        // MapLibre v4 passes either a 16-element matrix array or { defaultProjectionData }
        const matArr = Array.isArray(matrix)
          ? matrix
          : (matrix && matrix.defaultProjectionData && matrix.defaultProjectionData.mainMatrix) || matrix;
        if (!matArr) return;

        const baseProj = new THREE.Matrix4().fromArray(matArr);
        self._render3DModelsWithFloat64Matrix(baseProj);

        if (self.simVisual.probeActive || self.simVisual.driveActive) {
          self.map.triggerRepaint();
        }
      },
    };

    this.map.addLayer(customLayer);
  }

  _computeZoomAdaptiveScale(mercCoord) {
    const zoom = this.map ? this.map.getZoom() : 12;
    const mPerUnit = mercCoord.meterInMercatorCoordinateUnits();
    // Generous, crisp navigation-scale so Auto, Bike, and Pedestrian details are clearly visible
    const baseBoost = this.vehicleType === "auto" ? 2.4 : (this.vehicleType === "bike" ? 3.2 : 3.8);
    const factor = Math.max(4.5, Math.min(110, Math.pow(2, 16.9 - zoom) * baseBoost));
    return mPerUnit * factor;
  }

  _renderSingleModel(mesh, baseProj, key, lon, lat, targetYawRad) {
    const mc = maplibregl.MercatorCoordinate.fromLngLat([lon, lat], 0);
    const scale = this._computeZoomAdaptiveScale(mc);

    if (this.smoothedYaw[key] === undefined) {
      this.smoothedYaw[key] = targetYawRad;
    } else {
      this.smoothedYaw[key] = lerpAngle(this.smoothedYaw[key], targetYawRad, 0.24);
    }

    // Double-precision model matrix: rotX(+PI/2) converts Y-up/+Z-forward GLB into MapLibre Z-up,
    // then rotZ(yaw) aligns forward with the road tangent!
    const rotX = new THREE.Matrix4().makeRotationX(Math.PI / 2);
    const rotZ = new THREE.Matrix4().makeRotationZ(this.smoothedYaw[key]);
    const modelMat = new THREE.Matrix4()
      .makeTranslation(mc.x, mc.y, mc.z)
      .scale(new THREE.Vector3(scale, -scale, scale))
      .multiply(rotZ)
      .multiply(rotX);

    mesh.position.set(0, 0, 0);
    mesh.rotation.set(0, 0, 0);
    mesh.scale.set(1, 1, 1);
    mesh.visible = true;

    this.threeCamera.projectionMatrix = baseProj.clone().multiply(modelMat);
    this.threeRenderer.resetState();
    this.threeRenderer.render(this.threeScene, this.threeCamera);
    mesh.visible = false;
    return { mc, scale };
  }

  _render3DModelsWithFloat64Matrix(baseProj) {
    if (!this.scenario) return;

    // Hide all meshes before per-object Float64 projection render passes
    if (this.driverMesh) this.driverMesh.visible = false;
    for (const rid of Object.keys(this.probeMeshes)) {
      if (this.probeMeshes[rid]) this.probeMeshes[rid].visible = false;
    }
    this.prospectionLine.visible = false;
    this.prospectionDot.visible = false;

    // 1. Virtual Test-Drive Holographic Probes
    if (this.simVisual.probeActive) {
      for (const r of this.scenario.routes) {
        const mesh = this.probeMeshes[r.id];
        const sampler = this.samplers[r.id];
        if (!mesh || !sampler) continue;
        const evalRoute = this.evaluation && this.evaluation.routes
          ? this.evaluation.routes.find((x) => x.id === r.id)
          : null;
        const speedBoost = evalRoute ? Math.min(1.25, 42.0 / Math.max(20, evalRoute.predictive_eta_min)) : 1.0;
        const p = sampler.sample(Math.min(0.998, this.simVisual.probeProgress * speedBoost));
        this._renderSingleModel(mesh, baseProj, `probe_${r.id}`, p.lon, p.lat, p.modelYawRad);
      }
    }

    // 2. Active TATARUS Vehicle (visible at start when idle, moves along route during drive)
    const activeId = this.simVisual.driveActive ? this.simVisual.driveRouteId : this.selectedRouteId;
    const activeSampler = this.samplers[activeId];
    if (this.driverMesh && activeSampler) {
      const progress = this.simVisual.driveActive ? this.simVisual.driveProgress : 0.0;
      const p = activeSampler.sample(progress);
      this._renderSingleModel(this.driverMesh, baseProj, "driver", p.lon, p.lat, p.modelYawRad);

    if (this.simVisual.driveActive) {
        const now = performance.now();
        if (this.cameraMode === "follow" && now - this.lastFollowCamMs > 250) {
          this.lastFollowCamMs = now;
          this.map.easeTo({
            center: [p.lon, p.lat],
            bearing: p.compassBearingDeg,
            pitch: 62,
            zoom: Math.max(this.map.getZoom(), 17.0),
            duration: 240,
            essential: true,
            easing: (t) => t,
          });
        }
      }
    }
  }

  _updateRouteSources() {
    if (!this.map || !this.scenario || !this.map.getSource("tatarus-active-route")) return;

    const altFeatures = [];
    const activeFeatures = [];
    const trafficFeatures = [];

    for (const r of this.scenario.routes) {
      const isSelected = r.id === this.selectedRouteId;
      if (!isSelected) {
        altFeatures.push({
          type: "Feature",
          properties: { id: r.id, color: r.color || "#94a3b8" },
          geometry: { type: "LineString", coordinates: r.geometry },
        });
      } else {
        activeFeatures.push({
          type: "Feature",
          properties: { id: r.id },
          geometry: { type: "LineString", coordinates: r.geometry },
        });

        // Segment-by-segment traffic coloring (honest gray when traffic_available == false)
        for (const seg of r.segments) {
          if (!seg.coordinates || seg.coordinates.length < 2) continue;
          const level = seg.traffic_available ? (seg.traffic_level || "unknown") : "unknown";
          trafficFeatures.push({
            type: "Feature",
            properties: {
              id: seg.id,
              name: seg.name,
              trafficColor: TRAFFIC_COLORS[level] || TRAFFIC_COLORS.unknown,
            },
            geometry: { type: "LineString", coordinates: seg.coordinates },
          });
        }
      }
    }

    this.map.getSource("tatarus-alt-routes").setData({ type: "FeatureCollection", features: altFeatures });
    this.map.getSource("tatarus-active-route").setData({ type: "FeatureCollection", features: activeFeatures });
    this.map.getSource("tatarus-traffic-segments").setData({ type: "FeatureCollection", features: trafficFeatures });
    this._updateSimulatedProgressLine();
  }

  _updateSimulatedProgressLine() {
    if (!this.map || !this.map.getSource("tatarus-simulated-progress")) return;
    const activeId = this.simVisual.driveActive ? this.simVisual.driveRouteId : this.selectedRouteId;
    const sampler = this.samplers[activeId];
    if (!sampler || (!this.simVisual.driveActive && !this.simVisual.probeActive)) {
      this.map.getSource("tatarus-simulated-progress").setData({ type: "FeatureCollection", features: [] });
      return;
    }
    const prog = this.simVisual.driveActive ? this.simVisual.driveProgress : this.simVisual.probeProgress;
    const sliced = sampler.sliceTo(prog);
    if (sliced.length < 2) return;
    // Decimate progress polyline to <= 120 vertices so MapLibre GPU upload stays instant (no UI stutter!)
    let compact = sliced;
    if (sliced.length > 120) {
      const step = sliced.length / 120;
      compact = [];
      for (let i = 0; i < 119; i++) compact.push(sliced[Math.floor(i * step)]);
      compact.push(sliced[sliced.length - 1]);
    }
    this.map.getSource("tatarus-simulated-progress").setData({
      type: "FeatureCollection",
      features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: compact } }],
    });
  }

  _updateMarkers() {
    for (const m of this.markers) m.remove();
    this.markers = [];
    if (!this.map || !this.scenario) return;

    const addPin = (coord, cls, title) => {
      const el = document.createElement("div");
      el.className = `map-pin ${cls}`;
      el.title = title;
      const mk = new maplibregl.Marker({ element: el }).setLngLat(coord).addTo(this.map);
      this.markers.push(mk);
    };

    addPin(this.scenario.origin_coord, "pin-start", `Start: ${this.scenario.origin}`);
    addPin(this.scenario.destination_coord, "pin-dest", `Ziel: ${this.scenario.destination}`);

    // Traffic disturbance / roadworks / closure markers (clickable for full details!)
    const seenIncKeys = new Set();
    for (const r of this.scenario.routes) {
      for (const inc of (r.incidents || [])) {
        const key = `${Number(inc.lon).toFixed(4)},${Number(inc.lat).toFixed(4)},${inc.title || ""}`;
        if (seenIncKeys.has(key)) continue;
        seenIncKeys.add(key);
        const el = document.createElement("div");
        el.className = `map-pin pin-incident`;
        el.style.cursor = "pointer";
        el.style.pointerEvents = "auto";
        el.textContent = inc.type === "roadworks" ? "🚧" : (inc.type === "closure" ? "⛔" : "⚠");
        el.title = inc.title || "Verkehrsstörung";
        el.addEventListener("click", (ev) => {
          ev.stopPropagation();
          this.showIncidentPopup(inc, r);
        });
        const mk = new maplibregl.Marker({ element: el }).setLngLat([inc.lon, inc.lat]).addTo(this.map);
        this.markers.push(mk);
      }
    }
  }

  showIncidentPopup(inc, route) {
    if (!this.map || !inc) return;
    if (this.pickPopup) {
      this.pickPopup.remove();
      this.pickPopup = null;
    }
    const esc = (s) => String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const typeInfo = inc.type === "roadworks"
      ? { icon: "🚧", label: "Baustelle", color: "#f59e0b", bg: "rgba(245,158,11,0.18)" }
      : (inc.type === "closure"
        ? { icon: "⛔", label: "Straßensperrung", color: "#ef4444", bg: "rgba(239,68,68,0.22)" }
        : { icon: "⚠", label: "Verkehrsstörung / Stau", color: "#f97316", bg: "rgba(249,115,22,0.20)" });

    const delayMin = Number(inc.delay_min || 0);
    const delayStr = delayMin > 0 ? `+${delayMin.toFixed(1)} min Verzögerung` : "Verzögerung möglich";
    const srcStr = inc.simulated ? "Simuliert" : "TomTom Live";
    const routeName = (route && route.name) ? route.name : "Aktive Strecke";

    const container = document.createElement("div");
    container.className = "tatarus-pick-popup";
    container.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
        <span style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;color:${typeInfo.color};background:${typeInfo.bg};border:1px solid ${typeInfo.color}55;">
          ${typeInfo.icon} ${typeInfo.label}
        </span>
        <span style="font-size:10px;color:#94a3b8;font-weight:600;">${srcStr}</span>
      </div>
      <div class="pp-title" style="margin-bottom:4px;">${esc(inc.title || "Verkehrsstörung gemeldet")}</div>
      <div style="font-size:12px;color:#fbbf24;font-weight:600;margin-bottom:4px;">⏱ ${delayStr}</div>
      <div class="pp-coords" style="margin-bottom:6px;">Strecke: ${esc(routeName)}<br>${Number(inc.lat).toFixed(5)}° N, ${Number(inc.lon).toFixed(5)}° E</div>
      ${this.callbacks.onOpenStreetView ? `<div class="pp-actions"><button class="pp-btn pp-sv" style="width:100%;">👁 3D-Ansicht an dieser Stelle</button></div>` : ""}
    `;
    const svBtn = container.querySelector(".pp-sv");
    if (svBtn) {
      svBtn.addEventListener("click", () => {
        if (this.pickPopup) { this.pickPopup.remove(); this.pickPopup = null; }
        this.enterStreetView3D(inc.lon, inc.lat);
        if (this.callbacks.onOpenStreetView) {
          this.callbacks.onOpenStreetView(inc.lat, inc.lon, inc.title || typeInfo.label);
        }
      });
    }

    this.pickPopup = new maplibregl.Popup({ closeButton: true, closeOnClick: true, maxWidth: "280px", offset: 18 })
      .setLngLat([inc.lon, inc.lat])
      .setDOMContent(container)
      .addTo(this.map);
  }

  // -------------------------------------------------------------------------
  // Public API called by app.js
  // -------------------------------------------------------------------------
  setScenario(scenario, evaluation, selectedRouteId, fitRoute = true) {
    this.scenario = scenario;
    this.evaluation = evaluation;
    this.selectedRouteId = selectedRouteId;
    this.samplers = {};
    this.smoothedYaw = {};
    for (const r of scenario.routes) {
      this.samplers[r.id] = buildRouteSampler(r.geometry);
    }
    this._updateRouteSources();
    this._updateMarkers();
    if (fitRoute) {
      this.fitRouteOverview();
    }
    if (this.map) this.map.triggerRepaint();
  }

  selectRoute(routeId) {
    this.selectedRouteId = routeId;
    this.smoothedYaw = {};
    this._updateRouteSources();
    if (this.map) this.map.triggerRepaint();
  }

  setVehicleType(type) {
    if (!MODEL_PATHS[type]) return;
    this.vehicleType = type;
    this._rebuildVehicleMeshes();
  }

  setMapTheme(theme) {
    if (!MAP_STYLES[theme] || theme === this.mapTheme) return;
    this.mapTheme = theme;
    if (this.map) {
      // diff: false guarantees a clean style.load event so route & 3D vehicle layers always reattach!
      this.map.setStyle(MAP_STYLES[theme], { diff: false });
    }
  }

  _detectPoiAtPoint(point) {
    if (!this.map || !point) return null;
    try {
      const pad = 16;
      const feats = this.map.queryRenderedFeatures([
        [point.x - pad, point.y - pad],
        [point.x + pad, point.y + pad],
      ]);
      for (const f of feats) {
        if (!f || !f.layer || (f.layer.type !== "symbol" && f.layer.type !== "circle")) continue;
        const sl = String(f.sourceLayer || "").toLowerCase();
        const lid = String(f.layer.id || "").toLowerCase();
        if (sl.includes("place") || sl.includes("transportation_name") || sl.includes("water") || sl.includes("boundary")) {
          continue;
        }
        const isPoiLayer = sl.includes("poi") || lid.includes("poi") || lid.includes("shop") || lid.includes("transit") || lid.includes("station");
        if (!isPoiLayer) continue;
        const props = f.properties || {};
        const name = String(props["name:de"] || props["name:latin"] || props.name || "").trim();
        if (!name) continue;
        const cls = String(props.class || "").toLowerCase();
        const sub = String(props.subclass || "").toLowerCase();
        let lon, lat;
        if (f.geometry && f.geometry.type === "Point" && Array.isArray(f.geometry.coordinates)) {
          lon = f.geometry.coordinates[0];
          lat = f.geometry.coordinates[1];
        }
        return { name, cls, sub, lon, lat };
      }
    } catch (_) {}
    return null;
  }

  _formatPoiCategory(cls, sub) {
    const key = (sub || cls || "").toLowerCase();
    const map = {
      supermarket: { icon: "🛒", label: "Supermarkt" },
      convenience: { icon: "🛒", label: "Lebensmittel" },
      bakery: { icon: "🥐", label: "Bäckerei" },
      shoes: { icon: "👟", label: "Schuhgeschäft" },
      clothes: { icon: "👕", label: "Bekleidung" },
      fashion: { icon: "👕", label: "Modegeschäft" },
      books: { icon: "📚", label: "Buchhandlung" },
      newsagent: { icon: "📰", label: "Presse & Buch" },
      gift: { icon: "🎁", label: "Geschenke & Deko" },
      variety_store: { icon: "🛍️", label: "Geschenke & Haushalt" },
      confectionery: { icon: "🍫", label: "Süßwaren" },
      chocolate: { icon: "🍫", label: "Schokoladen & Pralinen" },
      chemist: { icon: "🧴", label: "Drogerie" },
      pharmacy: { icon: "💊", label: "Apotheke" },
      cafe: { icon: "☕", label: "Café" },
      restaurant: { icon: "🍽️", label: "Restaurant" },
      fast_food: { icon: "🍔", label: "Schnellrestaurant" },
      bar: { icon: "🍸", label: "Bar" },
      pub: { icon: "🍺", label: "Kneipe / Pub" },
      parcel_locker: { icon: "📮", label: "Packstation" },
      post_office: { icon: "✉️", label: "Postfiliale" },
      post: { icon: "✉️", label: "Post / Paket" },
      bank: { icon: "🏦", label: "Bank" },
      atm: { icon: "💳", label: "Geldautomat" },
      hotel: { icon: "🏨", label: "Hotel" },
      lodging: { icon: "🏨", label: "Unterkunft" },
      fuel: { icon: "⛽", label: "Tankstelle" },
      parking: { icon: "🅿️", label: "Parkplatz" },
      hospital: { icon: "🏥", label: "Krankenhaus" },
      doctors: { icon: "🩺", label: "Arztpraxis" },
      station: { icon: "🚆", label: "Bahnhof" },
      railway: { icon: "🚆", label: "Bahnhof / Bahn" },
      bus: { icon: "🚌", label: "Bushaltestelle" },
      tram_stop: { icon: "🚊", label: "Straßenbahn" },
      subway: { icon: "🚇", label: "S-Bahn / U-Bahn" },
      shop: { icon: "🛍️", label: "Geschäft" },
      electronics: { icon: "📱", label: "Elektronik" },
      mobile_phone: { icon: "📱", label: "Mobilfunk" },
      optician: { icon: "👓", label: "Optiker" },
      hairdresser: { icon: "✂️", label: "Friseur" },
      florist: { icon: "💐", label: "Blumenladen" },
      jewelry: { icon: "💍", label: "Juwelier" },
      department_store: { icon: "🏬", label: "Kaufhaus" },
      mall: { icon: "🏬", label: "Einkaufszentrum" },
    };
    return map[key] || map[cls] || { icon: "📍", label: "Geschäft / Ort" };
  }

  showPoiPopup(lon, lat, poi, details = {}) {
    if (!this.map || !poi) return;
    if (this.pickPopup) {
      this.pickPopup.remove();
      this.pickPopup = null;
    }
    const esc = (s) => String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const cat = this._formatPoiCategory(details.category_cls || poi.cls, details.category_sub || poi.sub);
    const fullLabel = details.address ? `${poi.name} (${details.address})` : poi.name;

    let infoHtml = "";
    if (details.loading) {
      infoHtml = `<div style="font-size:11px;color:#94a3b8;margin:4px 0 8px;">Lade Öffnungszeiten & Infos…</div>`;
    } else {
      const rows = [];
      if (details.opening_hours) rows.push(`<div style="color:#6ee7b7;">🕒 ${esc(details.opening_hours)}</div>`);
      if (details.address) rows.push(`<div>📍 ${esc(details.address)}</div>`);
      if (details.level) rows.push(`<div>🏢 Etage: ${esc(details.level)}</div>`);
      if (details.cuisine) rows.push(`<div>🍽️ Küche: ${esc(details.cuisine)}</div>`);
      if (details.phone) rows.push(`<div>📞 ${esc(details.phone)}</div>`);
      if (details.website) {
        const href = /^https?:\/\//i.test(details.website) ? details.website : `https://${details.website}`;
        const host = details.website.replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
        rows.push(`<div>🌐 <a href="${esc(href)}" target="_blank" rel="noopener" style="color:#38bdf8;text-decoration:underline;">${esc(host)}</a></div>`);
      }
      if (details.wheelchair === "yes") rows.push(`<div>♿ Rollstuhlgerecht</div>`);
      else if (details.wheelchair === "limited") rows.push(`<div>♿ Eingeschränkt barrierefrei</div>`);
      if (details.operator && details.operator !== poi.name) rows.push(`<div style="color:#94a3b8;">Betreiber: ${esc(details.operator)}</div>`);
      if (details.description) rows.push(`<div style="color:#cbd5e1;font-style:italic;">${esc(details.description)}</div>`);
      if (rows.length === 0) {
        rows.push(`<div style="color:#94a3b8;">${lat.toFixed(5)}° N, ${lon.toFixed(5)}° E · OpenStreetMap POI</div>`);
      }
      infoHtml = `<div style="font-size:11.5px;line-height:1.45;color:#e2e8f0;margin:4px 0 8px;display:flex;flex-direction:column;gap:2px;">${rows.join("")}</div>`;
    }

    const container = document.createElement("div");
    container.className = "tatarus-pick-popup";
    container.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:5px;">
        <span style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;color:#38bdf8;background:rgba(56,189,248,0.16);border:1px solid rgba(56,189,248,0.38);">
          ${cat.icon} ${esc(cat.label)}
        </span>
      </div>
      <div class="pp-title" style="margin-bottom:2px;">${esc(poi.name)}</div>
      ${infoHtml}
      <div class="pp-actions" style="flex-wrap:wrap;">
        <button class="pp-btn pp-start">🟢 Start</button>
        <button class="pp-btn pp-dest">🔵 Ziel</button>
        ${this.callbacks.onAddWaypoint ? `<button class="pp-btn pp-stop">➕ Stopp</button>` : ""}
        ${this.callbacks.onSaveFavorite ? `<button class="pp-btn pp-fav">⭐ Merken</button>` : ""}
        <button class="pp-btn pp-sv">👁 3D</button>
      </div>
    `;

    container.querySelector(".pp-start").addEventListener("click", () => {
      if (this.pickPopup) { this.pickPopup.remove(); this.pickPopup = null; }
      if (this.callbacks.onPickOrigin) this.callbacks.onPickOrigin(lat, lon, fullLabel);
    });
    container.querySelector(".pp-dest").addEventListener("click", () => {
      if (this.pickPopup) { this.pickPopup.remove(); this.pickPopup = null; }
      if (this.callbacks.onPickDestination) this.callbacks.onPickDestination(lat, lon, fullLabel);
    });
    const stopBtn = container.querySelector(".pp-stop");
    if (stopBtn) {
      stopBtn.addEventListener("click", () => {
        if (this.pickPopup) { this.pickPopup.remove(); this.pickPopup = null; }
        if (this.callbacks.onAddWaypoint) this.callbacks.onAddWaypoint(lat, lon, poi.name);
      });
    }
    const favBtn = container.querySelector(".pp-fav");
    if (favBtn) {
      favBtn.addEventListener("click", () => {
        if (this.pickPopup) { this.pickPopup.remove(); this.pickPopup = null; }
        if (this.callbacks.onSaveFavorite) this.callbacks.onSaveFavorite(lat, lon, poi.name, cat.icon);
      });
    }
    container.querySelector(".pp-sv").addEventListener("click", () => {
      if (this.pickPopup) { this.pickPopup.remove(); this.pickPopup = null; }
      this.enterStreetView3D(lon, lat);
      if (this.callbacks.onOpenStreetView) this.callbacks.onOpenStreetView(lat, lon, poi.name);
    });

    this.pickPopup = new maplibregl.Popup({ closeButton: true, closeOnClick: true, maxWidth: "300px", offset: 14 })
      .setLngLat([lon, lat])
      .setDOMContent(container)
      .addTo(this.map);
  }

  showPickPopup(lon, lat, label) {
    if (!this.map) return;
    if (this.pickPopup) {
      this.pickPopup.remove();
      this.pickPopup = null;
    }
    const container = document.createElement("div");
    container.className = "tatarus-pick-popup";
    container.innerHTML = `
      <div class="pp-title">${label}</div>
      <div class="pp-coords">${lat.toFixed(5)}° N, ${lon.toFixed(5)}° E</div>
      <div class="pp-actions" style="flex-wrap:wrap;">
        <button class="pp-btn pp-start">🟢 Start</button>
        <button class="pp-btn pp-dest">🔵 Ziel</button>
        ${this.callbacks.onAddWaypoint ? `<button class="pp-btn pp-stop">➕ Stopp</button>` : ""}
        ${this.callbacks.onSaveFavorite ? `<button class="pp-btn pp-fav">⭐ Merken</button>` : ""}
        <button class="pp-btn pp-sv">👁 3D</button>
      </div>
    `;
    container.querySelector(".pp-start").addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (this.pickPopup) this.pickPopup.remove();
      if (this.callbacks.onPickOrigin) this.callbacks.onPickOrigin(lat, lon, label);
    });
    container.querySelector(".pp-dest").addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (this.pickPopup) this.pickPopup.remove();
      if (this.callbacks.onPickDestination) this.callbacks.onPickDestination(lat, lon, label);
    });
    const stopBtn = container.querySelector(".pp-stop");
    if (stopBtn) {
      stopBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (this.pickPopup) this.pickPopup.remove();
        if (this.callbacks.onAddWaypoint) this.callbacks.onAddWaypoint(lat, lon, label);
      });
    }
    const favBtn = container.querySelector(".pp-fav");
    if (favBtn) {
      favBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (this.pickPopup) this.pickPopup.remove();
        if (this.callbacks.onSaveFavorite) this.callbacks.onSaveFavorite(lat, lon, label, "⭐");
      });
    }
    container.querySelector(".pp-sv").addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (this.pickPopup) this.pickPopup.remove();
      this.enterStreetView3D(lon, lat);
      if (this.callbacks.onOpenStreetView) this.callbacks.onOpenStreetView(lat, lon, label);
    });

    this.pickPopup = new maplibregl.Popup({ closeButton: true, closeOnClick: false, maxWidth: "300px", offset: 12 })
      .setLngLat([lon, lat])
      .setDOMContent(container)
      .addTo(this.map);
  }

  clearNearbyMarkers() {
    if (!this.nearbyMarkers) this.nearbyMarkers = [];
    for (const m of this.nearbyMarkers) m.remove();
    this.nearbyMarkers = [];
  }

  setNearbyMarkers(items, catIcon = "📍") {
    this.clearNearbyMarkers();
    if (!this.map || !Array.isArray(items) || !items.length) return;
    for (const item of items) {
      const el = document.createElement("div");
      el.className = "map-pin pin-nearby";
      el.style.cssText = "width:28px;height:28px;border-radius:50%;background:rgba(15,23,42,0.92);border:2px solid #38bdf8;color:#fff;display:flex;align-items:center;justify-content:center;font-size:14px;cursor:pointer;box-shadow:0 3px 10px rgba(0,0,0,0.45);";
      el.textContent = catIcon;
      el.title = item.name || "Ort";
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.showPoiPopup(item.lon, item.lat, { name: item.name, cls: item.cls || "", sub: item.sub || "" }, item);
      });
      const mk = new maplibregl.Marker({ element: el }).setLngLat([item.lon, item.lat]).addTo(this.map);
      this.nearbyMarkers.push(mk);
    }
  }

  setWaypointMarkers(waypoints) {
    if (!this.waypointMarkers) this.waypointMarkers = [];
    for (const m of this.waypointMarkers) m.remove();
    this.waypointMarkers = [];
    if (!this.map || !Array.isArray(waypoints)) return;
    waypoints.forEach((wp, idx) => {
      if (wp.lon === undefined || wp.lat === undefined) return;
      const el = document.createElement("div");
      el.className = "map-pin pin-waypoint";
      el.style.cssText = "width:24px;height:24px;border-radius:50%;background:#f59e0b;border:2px solid #fff;color:#0f172a;font-weight:800;font-size:12px;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(0,0,0,0.5);";
      el.textContent = String(idx + 1);
      el.title = `Zwischenstopp ${idx + 1}: ${wp.label || ""}`;
      const mk = new maplibregl.Marker({ element: el }).setLngLat([wp.lon, wp.lat]).addTo(this.map);
      this.waypointMarkers.push(mk);
    });
  }

  clearConvoyMarkers() {
    if (!this.convoyMarkers) this.convoyMarkers = [];
    for (const m of this.convoyMarkers) m.remove();
    this.convoyMarkers = [];
  }

  setConvoyMarkers(members) {
    this.clearConvoyMarkers();
    if (!this.map || !Array.isArray(members) || !members.length) return;
    for (const m of members) {
      if (m.lat === undefined || m.lon === undefined) continue;
      const isStale = m.connState === "stale";
      const isDelayed = m.connState === "delayed";
      const dotColor = isStale ? "#94a3b8" : (isDelayed ? "#f59e0b" : "#10b981");
      const wrap = document.createElement("div");
      wrap.style.cssText = `display:flex;flex-direction:column;align-items:center;opacity:${isStale ? "0.55" : "1"};pointer-events:auto;cursor:pointer;`;
      wrap.innerHTML = `
        <div style="padding:2px 7px;border-radius:999px;background:rgba(10,20,38,0.92);border:1.5px solid ${m.color || "#f97316"};color:#f8fafc;font-size:10.5px;font-weight:700;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.5);margin-bottom:2px;">
          <span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${dotColor};margin-right:4px;"></span>${m.emergency ? "🛞 " : ""}${m.name} · ${m.speedKmh || 0} km/h
        </div>
        <div style="width:28px;height:28px;border-radius:50%;background:${m.color || "#f97316"};border:2.5px solid #fff;display:flex;align-items:center;justify-content:center;font-size:14px;box-shadow:0 3px 10px rgba(0,0,0,0.55);">🚙</div>
      `;
      const mk = new maplibregl.Marker({ element: wrap }).setLngLat([m.lon, m.lat]).addTo(this.map);
      this.convoyMarkers.push(mk);
    }
  }

  enterStreetView3D(lon, lat, bearingDeg = null) {
    if (!this.map) return;
    this.cameraMode = "streetview";
    this.map.easeTo({
      center: [lon, lat],
      zoom: 18.6,
      pitch: 80,
      bearing: bearingDeg !== null ? bearingDeg : this.map.getBearing(),
      duration: 850,
    });
  }

  rotateStreetView(deltaDeg) {
    if (!this.map) return;
    this.map.easeTo({
      bearing: this.map.getBearing() + deltaDeg,
      duration: 400,
    });
  }

  setCameraMode(mode) {
    this.cameraMode = mode;
    if (!this.map) return;

    if (mode === "2d") {
      this.map.easeTo({ pitch: 0, bearing: 0, duration: 600 });
    } else if (mode === "3d") {
      this.map.easeTo({ pitch: 58, duration: 600 });
    } else if (mode === "overview") {
      this.fitRouteOverview();
    } else if (mode === "follow") {
      const activeId = this.simVisual.driveActive ? this.simVisual.driveRouteId : this.selectedRouteId;
      const sampler = this.samplers[activeId];
      if (sampler) {
        const p = sampler.sample(this.simVisual.driveActive ? this.simVisual.driveProgress : 0);
        this.map.easeTo({
          center: [p.lon, p.lat],
          bearing: p.compassBearingDeg,
          pitch: 62,
          zoom: 17.0,
          duration: 700,
        });
      }
    }
  }

  fitRouteOverview() {
    if (!this.map || !this.scenario || !this.scenario.bbox) return;
    const [minLon, minLat, maxLon, maxLat] = this.scenario.bbox;
    this.map.fitBounds(
      [[minLon, minLat], [maxLon, maxLat]],
      {
        padding: { top: 65, bottom: 85, left: 55, right: 55 },
        pitch: this.cameraMode === "2d" ? 0 : 42,
        bearing: 0,
        duration: 750,
      }
    );
  }

  syncSimulationState(probeActive, probeProgress, driveActive, driveRouteId, driveProgress) {
    const wasActive = this.simVisual.probeActive || this.simVisual.driveActive;
    const isActive = probeActive || driveActive;
    this.simVisual.probeActive = probeActive;
    this.simVisual.probeProgress = probeProgress;
    this.simVisual.driveActive = driveActive;
    this.simVisual.driveRouteId = driveRouteId;
    this.simVisual.driveProgress = driveProgress;

    if (!isActive && !wasActive) return;

    const now = performance.now();
    if (now - this.lastProgressUpdateMs > 450 || (!isActive && wasActive)) {
      this.lastProgressUpdateMs = now;
      this._updateSimulatedProgressLine();
    }
    if (this.map) this.map.triggerRepaint();
  }

  getSimulatedSample(routeId, progress) {
    const s = this.samplers[routeId];
    return s ? s.sample(progress) : null;
  }
}

export function buildIncidentTimeline(coords, incidents) {
  if (!coords || coords.length < 2 || !Array.isArray(incidents) || !incidents.length) return [];
  const cumMeters = [0];
  for (let i = 1; i < coords.length; i++) {
    const [lon1, lat1] = coords[i - 1];
    const [lon2, lat2] = coords[i];
    const cosLat = Math.cos(((lat1 + lat2) * 0.5) * Math.PI / 180);
    const d = Math.hypot((lon2 - lon1) * 111320 * cosLat, (lat2 - lat1) * 110540);
    cumMeters.push(cumMeters[i - 1] + d);
  }
  const out = [];
  for (const inc of incidents) {
    let bestIdx = 0, bestD = Infinity;
    for (let i = 0; i < coords.length; i++) {
      const d = (coords[i][0] - inc.lon) ** 2 + (coords[i][1] - inc.lat) ** 2;
      if (d < bestD) { bestD = d; bestIdx = i; }
    }
    out.push({
      ...inc,
      routeDistMeters: cumMeters[bestIdx],
      warned500: false,
    });
  }
  out.sort((a, b) => a.routeDistMeters - b.routeDistMeters);
  return out;
}
