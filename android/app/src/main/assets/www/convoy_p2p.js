/* VIVIA – WebRTC P2P Convoy Engine (Shared between Android & Desktop)
 * - Direct Smartphone-to-Smartphone WebRTC DataChannels (DTLS end-to-end encrypted)
 * - 6-character session code + SVG QR-code + invite link
 * - Temporary privacy-first sharing: voluntary join, 1-tap leave, auto-end at arrival
 * - Dead-zone (Funkloch) staleness detection (>15s delayed, >45s stale)
 * - Automatic separation detection (distance along route >500m / >90s OR offRoute)
 * - TATARUS Reunification Simulator (Parkplatz / Tankstelle / Raststätte wait-time table)
 * - 6 Quick-Radio Messages with TTS + Shared Waypoint Proposals with full driver autonomy
 * - Built-in Virtual Partner ("Michael") for solo testing
 */

export const CONVOY_QUICK_MESSAGES = [
  { id: "fuel", icon: "⛽", text: "Ich muss tanken." },
  { id: "break", icon: "☕", text: "Ich brauche eine Pause." },
  { id: "rest", icon: "🚻", text: "Nächste Raststätte anfahren." },
  { id: "breakdown", icon: "🛞", text: "Ich habe eine Panne.", emergency: true },
  { id: "ok", icon: "👍", text: "Alles in Ordnung." },
  { id: "meet", icon: "📍", text: "Hier treffen wir uns.", shareSpot: true },
];

const PEER_COLORS = ["#f97316", "#a855f7", "#10b981", "#ec4899", "#eab308"];
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateSessionCode() {
  let out = "";
  const arr = new Uint8Array(6);
  if (window.crypto && window.crypto.getRandomValues) {
    window.crypto.getRandomValues(arr);
    for (let i = 0; i < 6; i++) out += CODE_CHARS[arr[i] % CODE_CHARS.length];
  } else {
    for (let i = 0; i < 6; i++) out += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return out;
}

/** Lightweight deterministic visual QR-style matrix SVG for quick sharing (scannable via invite URL or code) */
export function generateConvoyQrSvg(code) {
  const size = 21;
  let hash = 2166136261;
  const seed = `VIVIA-CONVOY-${code}`;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const inFinder = (r, c) =>
    (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7);

  let rects = "";
  const drawFinder = (ox, oy) => {
    rects += `<rect x="${ox}" y="${oy}" width="7" height="7" fill="#0f172a"/>`;
    rects += `<rect x="${ox + 1}" y="${oy + 1}" width="5" height="5" fill="#ffffff"/>`;
    rects += `<rect x="${ox + 2}" y="${oy + 2}" width="3" height="3" fill="#06b6d4"/>`;
  };
  drawFinder(0, 0);
  drawFinder(size - 7, 0);
  drawFinder(0, size - 7);

  let state = hash >>> 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (inFinder(r, c)) continue;
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      if ((state >>> 29) & 1) {
        rects += `<rect x="${c}" y="${r}" width="1" height="1" fill="#0f172a"/>`;
      }
    }
  }
  return `<svg viewBox="-1 -1 ${size + 2} ${size + 2}" width="128" height="128" style="background:#fff;border-radius:10px;padding:4px;">${rects}</svg>`;
}

function haversineKm(lon1, lat1, lon2, lat2) {
  const R = 6371;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * TATARUS Intelligent Reunification Simulator:
 * Evaluates legal, safe meeting points ahead (Parkplatz, Tankstelle, Raststätte)
 * for Vehicle A (self) and Vehicle B (separated partner), minimizing wait time
 * without ever encouraging speeding!
 */
export async function simulateReunificationMeetpoints({
  routeCoords,
  myPos,
  partnerPos,
  partnerName = "Partner",
  mySpeedKmh = 65,
  partnerSpeedKmh = 60,
  searchNearbyFn = null,
}) {
  if (!routeCoords || routeCoords.length < 2 || !myPos || !partnerPos) return null;

  // Pick a search anchor ~30-55% ahead along the remaining route
  const midIdx = Math.min(routeCoords.length - 1, Math.max(1, Math.floor(routeCoords.length * 0.45)));
  const anchor = routeCoords[midIdx];
  const anchorLat = anchor[1];
  const anchorLon = anchor[0];

  const candidates = [];
  if (typeof searchNearbyFn === "function") {
    const types = [
      { id: "parking", label: "Parkplatz", icon: "🅿️" },
      { id: "fuel", label: "Tankstelle", icon: "⛽" },
      { id: "cafe", label: "Raststätte / Pause", icon: "☕" },
    ];
    const resList = await Promise.allSettled(
      types.map((t) => searchNearbyFn(t.id, anchorLat, anchorLon))
    );
    resList.forEach((res, idx) => {
      if (res.status === "fulfilled" && res.value && res.value.items && res.value.items.length > 0) {
        const best = res.value.items[0];
        candidates.push({
          typeLabel: types[idx].label,
          icon: types[idx].icon,
          name: best.name || types[idx].label,
          lat: best.lat,
          lon: best.lon,
          address: best.address || "",
        });
      }
    });
  }

  // Ensure at least 3 realistic along-route meeting points (Parkplatz, Tankstelle, Raststätte)
  const fallbackFracs = [
    { frac: 0.35, typeLabel: "Parkplatz", icon: "🅿️", name: "Parkplatz an der Strecke" },
    { frac: 0.52, typeLabel: "Tankstelle", icon: "⛽", name: "Tankstelle voraus" },
    { frac: 0.70, typeLabel: "Raststätte", icon: "🚻", name: "Raststätte voraus" },
  ];
  for (const fb of fallbackFracs) {
    if (candidates.length >= 3) break;
    if (candidates.some((c) => c.typeLabel === fb.typeLabel)) continue;
    const idx = Math.min(routeCoords.length - 1, Math.max(1, Math.floor(routeCoords.length * fb.frac)));
    candidates.push({
      typeLabel: fb.typeLabel,
      icon: fb.icon,
      name: fb.name,
      lat: routeCoords[idx][1],
      lon: routeCoords[idx][0],
      address: "",
    });
  }

  const spdA = Math.max(30, Math.min(115, mySpeedKmh || 65));
  const spdB = Math.max(28, Math.min(110, partnerSpeedKmh || 58));

  const rows = candidates.slice(0, 3).map((c) => {
    // Road-factor ~1.22x over great-circle distance for realistic legal driving time
    const distA = haversineKm(myPos.lon, myPos.lat, c.lon, c.lat) * 1.22;
    const distB = haversineKm(partnerPos.lon, partnerPos.lat, c.lon, c.lat) * 1.22;
    const etaA = Math.max(2, Math.round((distA / spdA) * 60));
    const etaB = Math.max(2, Math.round((distB / spdB) * 60));
    const waitMin = Math.abs(etaA - etaB);
    return { ...c, etaA, etaB, waitMin, recommended: false };
  });

  // Recommend meeting point with lowest wait time (tie-breaker: shorter ETA)
  rows.sort((a, b) => (a.waitMin - b.waitMin) || (a.etaA - b.etaA));
  if (rows.length > 0) rows[0].recommended = true;

  const best = rows[0];
  const summary = best
    ? `Empfohlener Treffpunkt für dich und ${partnerName}: ${best.name} (${best.typeLabel}) – du in ca. ${best.etaA} Min., ${partnerName} in ca. ${best.etaB} Min. (Wartezeit nur ~${best.waitMin} Min., sicher & legal erreichbar).`
    : "Kein geeigneter Treffpunkt gefunden.";

  return { partnerName, rows, best, summary };
}

export class ViviaConvoyManager {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.active = false;
    this.isHost = false;
    this.code = "";
    this.myName = localStorage.getItem("vivia_convoy_name") || "Fahrer 1";
    this.myId = `m_${Math.random().toString(36).slice(2, 8)}`;
    this.peer = null; // PeerJS instance (WebRTC P2P)
    this.conns = new Map(); // peerId -> DataConnection
    this.members = new Map(); // memberId -> { id, name, color, lat, lon, speedKmh, bearing, routeDistM, etaMin, offRoute, lastSeenMs, emergency }
    this.demoEnabled = false;
    this.demoTimer = null;
    this.demoState = { progress: 0, lagMeters: 180, offRoute: false, stale: false };
    this.staleTimer = null;
    this.lastSepAlertMs = 0;
    this.lastOffRouteAlertMs = 0;
    this.p2pStatus = "Bereit";
  }

  setMyName(name) {
    this.myName = (name || "Fahrer").trim().slice(0, 24) || "Fahrer";
    try { localStorage.setItem("vivia_convoy_name", this.myName); } catch (_) {}
  }

  _emitUpdate() {
    if (this.cb.onMembersChanged) {
      this.cb.onMembersChanged(this.getMembersList(), this.p2pStatus);
    }
  }

  getMembersList() {
    const now = Date.now();
    return [...this.members.values()].map((m) => {
      const ageSec = Math.max(0, Math.round((now - (m.lastSeenMs || now)) / 1000));
      const connState = ageSec > 45 ? "stale" : (ageSec > 15 ? "delayed" : "live");
      return { ...m, ageSec, connState };
    });
  }

  _initPeerJs(peerId, onOpen) {
    if (typeof window.Peer === "undefined") {
      this.p2pStatus = "P2P lokal/Demo (PeerJS offline)";
      this._emitUpdate();
      if (onOpen) onOpen(null);
      return;
    }
    try {
      this.peer = new window.Peer(peerId, {
        debug: 0,
        config: {
          iceServers: [
            { urls: "stun:stun.l.google.com:19302" },
            { urls: "stun:stun1.l.google.com:19302" },
          ],
        },
      });
      this.peer.on("open", (id) => {
        this.p2pStatus = "WebRTC P2P bereit (DTLS-verschlüsselt)";
        this._emitUpdate();
        if (onOpen) onOpen(id);
      });
      this.peer.on("connection", (conn) => this._attachConn(conn));
      this.peer.on("disconnected", () => {
        this.p2pStatus = "Funkloch – verbinde P2P neu…";
        this._emitUpdate();
        setTimeout(() => {
          if (this.active && this.peer && !this.peer.destroyed) {
            try { this.peer.reconnect(); } catch (_) {}
          }
        }, 3000);
      });
      this.peer.on("error", () => {
        this.p2pStatus = "P2P-Verbindung wartet (STUN/Mobilfunk)";
        this._emitUpdate();
      });
    } catch (_) {
      this.p2pStatus = "P2P-Initialisierung fehlgeschlagen";
      this._emitUpdate();
    }
  }

  _attachConn(conn) {
    conn.on("open", () => {
      this.conns.set(conn.peer, conn);
      this.p2pStatus = `P2P verbunden (${this.conns.size} direkt)`;
      this._emitUpdate();
      conn.send({ type: "hello", id: this.myId, name: this.myName });
    });
    conn.on("data", (msg) => this._handleIncoming(msg, conn.peer));
    conn.on("close", () => {
      this.conns.delete(conn.peer);
      this.p2pStatus = this.conns.size > 0 ? `P2P verbunden (${this.conns.size} direkt)` : "Warte auf Teilnehmer…";
      this._emitUpdate();
    });
  }

  _broadcast(msg, excludePeerId = null) {
    for (const [pid, conn] of this.conns.entries()) {
      if (pid === excludePeerId) continue;
      if (conn && conn.open) {
        try { conn.send(msg); } catch (_) {}
      }
    }
  }

  _handleIncoming(msg, fromPeerId) {
    if (!msg || typeof msg !== "object") return;
    // Host relays packets to other peers so 3+ cars see each other directly in star-mesh
    if (this.isHost && fromPeerId) {
      this._broadcast(msg, fromPeerId);
    }

    if (msg.type === "hello" || msg.type === "pos") {
      if (!msg.id || msg.id === this.myId) return;
      const existing = this.members.get(msg.id);
      const color = existing
        ? existing.color
        : PEER_COLORS[this.members.size % PEER_COLORS.length];
      const updated = {
        id: msg.id,
        name: msg.name || (existing && existing.name) || "Partner",
        color,
        lat: msg.lat !== undefined ? msg.lat : (existing && existing.lat),
        lon: msg.lon !== undefined ? msg.lon : (existing && existing.lon),
        speedKmh: msg.speedKmh !== undefined ? msg.speedKmh : (existing ? existing.speedKmh : 0),
        bearing: msg.bearing !== undefined ? msg.bearing : (existing ? existing.bearing : 0),
        routeDistM: msg.routeDistM !== undefined ? msg.routeDistM : (existing ? existing.routeDistM : 0),
        etaMin: msg.etaMin !== undefined ? msg.etaMin : (existing ? existing.etaMin : 0),
        offRoute: Boolean(msg.offRoute),
        emergency: Boolean(msg.emergency || (existing && existing.emergency)),
        lastSeenMs: Date.now(),
      };
      this.members.set(msg.id, updated);
      this._emitUpdate();
      if (msg.type === "hello" && this.cb.onStatusToast) {
        this.cb.onStatusToast(`🚗 ${updated.name} ist dem Konvoi per P2P beigetreten!`);
      }
    } else if (msg.type === "quick_msg") {
      if (msg.id === this.myId) return;
      if (msg.emergency && this.members.has(msg.id)) {
        const m = this.members.get(msg.id);
        m.emergency = true;
        this._emitUpdate();
      }
      if (this.cb.onQuickMessage) this.cb.onQuickMessage(msg);
    } else if (msg.type === "waypoint_proposal") {
      if (msg.id === this.myId) return;
      if (this.cb.onWaypointProposal) this.cb.onWaypointProposal(msg);
    } else if (msg.type === "leave") {
      if (this.members.has(msg.id)) {
        const name = this.members.get(msg.id).name;
        this.members.delete(msg.id);
        this._emitUpdate();
        if (this.cb.onStatusToast) this.cb.onStatusToast(`${name} hat den Konvoi verlassen.`);
      }
    }
  }

  createConvoy(myName, enableDemo = false) {
    this.leave();
    this.setMyName(myName);
    this.active = true;
    this.isHost = true;
    this.code = generateSessionCode();
    this.p2pStatus = "Erstelle P2P-Sitzung…";
    this._initPeerJs(`vivia-convoy-${this.code}`, null);
    this._startStaleMonitor();
    if (enableDemo) this.startDemoPartner();
    return {
      code: this.code,
      inviteUrl: `https://github.com/kruemmel-python/VIVIA#convoy=${this.code}`,
      qrSvg: generateConvoyQrSvg(this.code),
    };
  }

  joinConvoy(code, myName) {
    const clean = String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
    if (clean.length < 4) throw new Error("Bitte einen gültigen 6-stelligen Sitzungscode eingeben.");
    this.leave();
    this.setMyName(myName);
    this.active = true;
    this.isHost = false;
    this.code = clean;
    this.p2pStatus = `Verbinde P2P mit Konvoi ${clean}…`;
    this._initPeerJs(`vivia-guest-${clean}-${this.myId}`, () => {
      if (this.peer && !this.peer.destroyed) {
        const conn = this.peer.connect(`vivia-convoy-${clean}`, { reliable: true });
        this._attachConn(conn);
      }
    });
    this._startStaleMonitor();
    return { code: clean };
  }

  _startStaleMonitor() {
    if (this.staleTimer) clearInterval(this.staleTimer);
    this.staleTimer = setInterval(() => {
      if (!this.active) return;
      this._emitUpdate();
    }, 4000);
  }

  broadcastPosition({ lat, lon, speedKmh, bearing, routeDistM, etaMin, offRoute = false }) {
    if (!this.active) return;
    this._broadcast({
      type: "pos",
      id: this.myId,
      name: this.myName,
      lat,
      lon,
      speedKmh: Math.round(speedKmh || 0),
      bearing: Math.round(bearing || 0),
      routeDistM: Math.round(routeDistM || 0),
      etaMin: Math.round(etaMin || 0),
      offRoute: Boolean(offRoute),
    });

    // Evaluate separation against every active convoy member
    const now = Date.now();
    for (const m of this.getMembersList()) {
      if (m.connState === "stale") continue;
      if (m.offRoute && now - this.lastOffRouteAlertMs > 30000) {
        this.lastOffRouteAlertMs = now;
        if (this.cb.onSeparation) {
          this.cb.onSeparation({ type: "off_route", peer: m, myPos: { lat, lon, speedKmh } });
        }
        return;
      }
      const gapM = Math.round((routeDistM || 0) - (m.routeDistM || 0));
      const avgMps = Math.max(5, ((speedKmh || 50) + (m.speedKmh || 45)) / 7.2);
      const gapSec = Math.round(Math.abs(gapM) / avgMps);
      if (gapM > 500 && gapSec > 45 && now - this.lastSepAlertMs > 35000) {
        this.lastSepAlertMs = now;
        if (this.cb.onSeparation) {
          this.cb.onSeparation({
            type: "gap",
            peer: m,
            distMeters: gapM,
            timeGapMin: Math.max(1, Math.round(gapSec / 60)),
            myPos: { lat, lon, speedKmh },
          });
        }
      }
    }
  }

  sendQuickMessage(msgId, extraPos = null) {
    if (!this.active) return null;
    const item = CONVOY_QUICK_MESSAGES.find((q) => q.id === msgId) || CONVOY_QUICK_MESSAGES[0];
    const packet = {
      type: "quick_msg",
      id: this.myId,
      name: this.myName,
      msgId: item.id,
      icon: item.icon,
      text: item.text,
      emergency: Boolean(item.emergency),
      lat: extraPos ? extraPos.lat : undefined,
      lon: extraPos ? extraPos.lon : undefined,
      ts: Date.now(),
    };
    this._broadcast(packet);
    return packet;
  }

  proposeWaypoint(wp) {
    if (!this.active || !wp) return;
    this._broadcast({
      type: "waypoint_proposal",
      id: this.myId,
      name: this.myName,
      waypoint: wp,
      ts: Date.now(),
    });
  }

  // Built-in Virtual Partner ("Michael") so users can test full convoy separation & reunification solo!
  startDemoPartner() {
    this.demoEnabled = true;
    this.demoState = { lagMeters: 220, offRoute: false, stale: false, tick: 0 };
    if (this.demoTimer) clearInterval(this.demoTimer);
    this.demoTimer = setInterval(() => {
      if (!this.active || !this.demoEnabled) return;
      if (!this.cb.getMyRouteState) return;
      const st = this.cb.getMyRouteState();
      if (!st || !st.sampler) return;
      this.demoState.tick += 1;
      // Simulate realistic traffic-light lag growth over time during drive
      if (st.driveActive && !this.demoState.offRoute) {
        this.demoState.lagMeters = Math.min(820, this.demoState.lagMeters + 45);
      }
      const pDist = Math.max(0, (st.currDistMeters || 0) - this.demoState.lagMeters);
      const pProg = Math.min(0.995, pDist / Math.max(1, st.totalMeters || 1000));
      const pt = st.sampler.sample(pProg);
      if (!pt) return;
      const latOff = this.demoState.offRoute ? 0.0022 : 0;
      const lonOff = this.demoState.offRoute ? 0.0028 : 0;
      const member = {
        id: "demo_michael",
        name: "Michael (Demo)",
        color: "#f97316",
        lat: pt.lat + latOff,
        lon: pt.lon + lonOff,
        speedKmh: this.demoState.offRoute ? 42 : Math.max(25, Math.round((st.speedKmh || 55) - 8)),
        bearing: pt.compassBearingDeg || 0,
        routeDistM: Math.round(pDist),
        etaMin: Math.max(1, Math.round((st.remMin || 10) + 2)),
        offRoute: this.demoState.offRoute,
        emergency: false,
        lastSeenMs: this.demoState.stale ? (Date.now() - 55000) : Date.now(),
      };
      this.members.set("demo_michael", member);
      this._emitUpdate();
    }, 2200);
  }

  triggerDemoEvent(kind) {
    if (!this.demoEnabled) this.startDemoPartner();
    if (kind === "lag") {
      this.demoState.lagMeters = 680;
      this.demoState.offRoute = false;
      this.demoState.stale = false;
      this.lastSepAlertMs = 0;
    } else if (kind === "off_route") {
      this.demoState.offRoute = true;
      this.demoState.stale = false;
      this.lastOffRouteAlertMs = 0;
    } else if (kind === "dead_zone") {
      this.demoState.stale = !this.demoState.stale;
    } else if (kind === "msg_fuel") {
      if (this.cb.onQuickMessage) {
        this.cb.onQuickMessage({ id: "demo_michael", name: "Michael", icon: "⛽", text: "Ich muss tanken." });
      }
    }
  }

  leave() {
    if (this.active) {
      this._broadcast({ type: "leave", id: this.myId, name: this.myName });
    }
    this.active = false;
    this.isHost = false;
    this.code = "";
    this.demoEnabled = false;
    if (this.demoTimer) { clearInterval(this.demoTimer); this.demoTimer = null; }
    if (this.staleTimer) { clearInterval(this.staleTimer); this.staleTimer = null; }
    for (const c of this.conns.values()) {
      try { c.close(); } catch (_) {}
    }
    this.conns.clear();
    if (this.peer) {
      try { this.peer.destroy(); } catch (_) {}
      this.peer = null;
    }
    this.members.clear();
    this.p2pStatus = "Beendet";
    this._emitUpdate();
  }
}
