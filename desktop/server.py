"""HTTP server & native C++20 TATARUS Navigator bridge host."""

from __future__ import annotations

import http.server
import json
import os
import shutil
import socketserver
import subprocess
import sys
import threading
from pathlib import Path
from urllib.parse import urlparse

NAV_DIR = Path(__file__).resolve().parent
if str(NAV_DIR) not in sys.path:
    sys.path.insert(0, str(NAV_DIR))

from data_providers import (
    fetch_geographic_scenario,
    fetch_streetview_photos,
    get_preset,
    list_scenarios,
    reverse_geocode,
    search_places,
)

ROOT_DIR = NAV_DIR.parent
BRIDGE_EXE = NAV_DIR / "bin" / "tatarus_navigator_bridge.exe"
DATA_DIR = NAV_DIR / "data"

# Optional offline German Neural-TTS (reuses tatarus_torso/neural_tts.py if available)
TTS_SERVICE = None
try:
    sys.path.insert(0, str(ROOT_DIR / "tatarus_torso"))
    from neural_tts import NeuralTTSService  # type: ignore

    _svc = NeuralTTSService()
    if _svc.available:
        TTS_SERVICE = _svc
except Exception:
    TTS_SERVICE = None


def find_espeak_ng() -> str | None:
    for cand in (
        shutil.which("espeak-ng"),
        r"C:\Program Files\eSpeak NG\espeak-ng.exe",
        r"C:\Program Files (x86)\eSpeak NG\espeak-ng.exe",
    ):
        if cand and os.path.isfile(cand):
            return cand
    return None


ESPEAK_VOICES_DEFAULT = [
    {"id": "de", "label": "eSpeak NG · Deutsch (Standard)"},
    {"id": "de+m3", "label": "eSpeak NG · Deutsch (Männlich tief)"},
    {"id": "de+f3", "label": "eSpeak NG · Deutsch (Weiblich)"},
    {"id": "de+m1", "label": "eSpeak NG · Deutsch (Männlich 1)"},
    {"id": "de+f1", "label": "eSpeak NG · Deutsch (Weiblich 1)"},
    {"id": "de+whisper", "label": "eSpeak NG · Deutsch (Flüstern)"},
    {"id": "en-us", "label": "eSpeak NG · English (US)"},
    {"id": "en-gb", "label": "eSpeak NG · English (UK)"},
    {"id": "fr", "label": "eSpeak NG · Français"},
    {"id": "es", "label": "eSpeak NG · Español"},
    {"id": "it", "label": "eSpeak NG · Italiano"},
]


def _smooth_espeak_wav(wav_bytes: bytes) -> bytes:
    """Gentle 1-pole low-pass (~4.3 kHz at 22.05 kHz) to tame eSpeak NG formant hiss."""
    import io, struct, wave
    try:
        with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
            params = wf.getparams()
            if params.sampwidth != 2 or params.nchannels != 1:
                return wav_bytes
            raw = wf.readframes(params.nframes)
        n = len(raw) // 2
        if n == 0:
            return wav_bytes
        samples = struct.unpack(f"<{n}h", raw)
        out = [0] * n
        y = 0.0
        alpha = 0.52
        for i, s in enumerate(samples):
            y += alpha * (s - y)
            v = int(y)
            if v > 32767:
                v = 32767
            elif v < -32768:
                v = -32768
            out[i] = v
        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf_out:
            wf_out.setparams(params)
            wf_out.writeframes(struct.pack(f"<{n}h", *out))
        return buf.getvalue()
    except Exception:
        return wav_bytes


def synthesize_espeak_wav(text: str, voice: str = "de", rate: float = 1.0, pitch: float = 1.0) -> bytes | None:
    exe = find_espeak_ng()
    if not exe:
        return None
    import tempfile
    wpm = max(80, min(360, int(round(165 * max(0.5, min(2.0, rate))))))
    p_val = max(0, min(99, int(round(50 * max(0.5, min(1.8, pitch))))))
    safe_voice = "".join(ch for ch in (voice or "de") if ch.isalnum() or ch in "+-_") or "de"
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
            tmp_path = tf.name
        proc = subprocess.run(
            [exe, "-v", safe_voice, "-s", str(wpm), "-p", str(p_val), "-a", "130", "--stdin", "-w", tmp_path],
            input=text.encode("utf-8"),
            capture_output=True,
            timeout=10,
        )
        if proc.returncode == 0 and os.path.isfile(tmp_path):
            with open(tmp_path, "rb") as f:
                data = f.read()
            if data:
                return _smooth_espeak_wav(data)
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
    return None


class NavigatorNativeBridge:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._proc: subprocess.Popen[str] | None = None

    def _ensure_started(self) -> None:
        if self._proc is not None and self._proc.poll() is None:
            return
        if not BRIDGE_EXE.exists():
            raise FileNotFoundError(
                f"Native C++20 bridge not found: {BRIDGE_EXE}. "
                "Bitte zuerst START_TATARUS_NAVIGATOR.bat ausführen."
            )
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        env = os.environ.copy()
        kr_bin = r"H:\KR-Compiler\KR-Compiler-Windows-x64-v4.3.1\toolchain\bin"
        if os.path.isdir(kr_bin) and kr_bin not in env.get("PATH", ""):
            env["PATH"] = kr_bin + os.pathsep + env.get("PATH", "")
        self._proc = subprocess.Popen(
            [str(BRIDGE_EXE), str(DATA_DIR)],
            cwd=str(ROOT_DIR),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            bufsize=1,
            env=env,
        )

    def rpc(self, payload: dict) -> dict:
        with self._lock:
            self._ensure_started()
            assert self._proc is not None and self._proc.stdin is not None and self._proc.stdout is not None
            self._proc.stdin.write(json.dumps(payload, separators=(",", ":"), ensure_ascii=False) + "\n")
            self._proc.stdin.flush()
            resp = self._proc.stdout.readline()
            if not resp:
                err = ""
                if self._proc.stderr is not None:
                    try:
                        err = self._proc.stderr.read()
                    except Exception:
                        pass
                self._proc = None
                raise RuntimeError(f"Native C++20 TATARUS bridge beendet: {err.strip()}")
            return json.loads(resp)


BRIDGE = NavigatorNativeBridge()


class NavigatorHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(NAV_DIR), **kwargs)

    def _send_json(self, code: int, obj: dict) -> None:
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _read_json(self) -> dict:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        return json.loads(self.rfile.read(length).decode("utf-8", errors="replace"))

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        if path == "/api/nav/search":
            from urllib.parse import parse_qs
            qs = parse_qs(parsed.query)
            q = qs.get("q", [""])[0]
            self._send_json(200, search_places(q))
            return
        if path == "/api/nav/reverse":
            from urllib.parse import parse_qs
            qs = parse_qs(parsed.query)
            try:
                lat = float(qs.get("lat", ["0"])[0])
                lon = float(qs.get("lon", ["0"])[0])
                self._send_json(200, reverse_geocode(lat, lon))
            except Exception as exc:
                self._send_json(400, {"ok": False, "error": str(exc)})
            return
        if path == "/api/nav/streetview":
            from urllib.parse import parse_qs
            qs = parse_qs(parsed.query)
            try:
                lat = float(qs.get("lat", ["0"])[0])
                lon = float(qs.get("lon", ["0"])[0])
                self._send_json(200, fetch_streetview_photos(lat, lon))
            except Exception as exc:
                self._send_json(400, {"ok": False, "error": str(exc)})
            return
        if path == "/api/nav/tts_info":
            espeak_exe = find_espeak_ng()
            self._send_json(200, {
                "ok": True,
                "espeak_available": espeak_exe is not None,
                "espeak_path": espeak_exe or "",
                "espeak_voices": ESPEAK_VOICES_DEFAULT,
                "piper_available": TTS_SERVICE is not None,
                "piper_voices": [
                    {"id": "de", "label": "Piper Neural · Deutsch (Thorsten)"},
                    {"id": "en", "label": "Piper Neural · English (Ryan)"},
                ],
            })
            return
        if path == "/api/nav/scenarios":
            self._send_json(200, {
                "ok": True,
                "scenarios": list_scenarios(),
                "neural_tts_available": TTS_SERVICE is not None,
            })
            return
        if path == "/api/nav/status":
            try:
                res = BRIDGE.rpc({"cmd": "status"})
                res["neural_tts_available"] = TTS_SERVICE is not None
                self._send_json(200, res)
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": str(exc)})
            return
        super().do_GET()

    def do_POST(self) -> None:
        path = urlparse(self.path).path
        try:
            body = self._read_json()
        except Exception as exc:
            self._send_json(400, {"ok": False, "error": f"Invalid JSON: {exc}"})
            return

        if path == "/api/nav/evaluate":
            try:
                scenario_id = str(body.get("scenario_id", "leipzig_halle_rush"))
                preset = get_preset(scenario_id)

                origin = str(body.get("origin", "")).strip() or preset["origin"]
                destination = str(body.get("destination", "")).strip() or preset["destination"]
                vehicle_mode = str(body.get("vehicle_mode", "auto"))
                traffic_mode = str(body.get("traffic_mode", preset.get("traffic_mode", "sim_rush")))
                weekday = int(body.get("weekday", preset.get("weekday", 2)))
                hour = float(body.get("hour", preset.get("hour", 8.25)))
                extra_incident = float(body.get("extra_incident_min", 0.0) or 0.0)
                tomtom_api_key = str(body.get("tomtom_api_key", "") or "").strip()

                sc = fetch_geographic_scenario(
                    origin=origin,
                    destination=destination,
                    vehicle_mode=vehicle_mode,
                    traffic_mode=traffic_mode,
                    weekday=weekday,
                    hour=hour,
                    extra_incident_min=extra_incident,
                    tomtom_api_key="" if body.get("client_tomtom") else tomtom_api_key,
                    waypoints=body.get("waypoints") or [],
                )

                # Merge browser-fetched TomTom Live Traffic Flow & Incidents (verified via Edge TLS!)
                client_tt = body.get("client_tomtom")
                if isinstance(client_tt, dict) and client_tt.get("active"):
                    import math
                    from data_providers import _traffic_level_from_ratio

                    def _pt_to_polyline_m(lon: float, lat: float, poly: list) -> float:
                        if not poly:
                            return 1e9
                        kx = 111320.0 * math.cos(math.radians(lat))
                        ky = 110540.0
                        if len(poly) == 1:
                            return math.hypot((poly[0][0] - lon) * kx, (poly[0][1] - lat) * ky)
                        best = 1e18
                        for i in range(len(poly) - 1):
                            ax = (poly[i][0] - lon) * kx
                            ay = (poly[i][1] - lat) * ky
                            bx = (poly[i + 1][0] - lon) * kx
                            by = (poly[i + 1][1] - lat) * ky
                            dx, dy = bx - ax, by - ay
                            l2 = dx * dx + dy * dy
                            t = max(0.0, min(1.0, -(ax * dx + ay * dy) / l2)) if l2 > 1e-6 else 0.0
                            px, py = ax + t * dx, ay + t * dy
                            d2 = px * px + py * py
                            if d2 < best:
                                best = d2
                        return math.sqrt(best)

                    tt_flows = client_tt.get("flows", {}) or {}
                    tt_incs = client_tt.get("incidents", []) or []
                    live_hits = 0
                    total_matched_incs = 0
                    for r in sc["routes"]:
                        coords = r["geometry"]
                        r_incs = []
                        for inc in tt_incs:
                            pts = inc.get("checkPts") or [[inc["lon"], inc["lat"]]]
                            is_line = bool(inc.get("isLine")) and len(pts) >= 3
                            if is_line:
                                d0 = _pt_to_polyline_m(pts[0][0], pts[0][1], coords)
                                dm = _pt_to_polyline_m(pts[1][0], pts[1][1], coords)
                                de = _pt_to_polyline_m(pts[2][0], pts[2][1], coords)
                                on_route = dm <= 24.0 and ((1 if d0 <= 28.0 else 0) + (1 if dm <= 24.0 else 0) + (1 if de <= 28.0 else 0)) >= 2
                            else:
                                on_route = _pt_to_polyline_m(float(inc["lon"]), float(inc["lat"]), coords) <= 20.0
                            if on_route:
                                clean_inc = {k: v for k, v in inc.items() if k not in ("checkPts", "isLine")}
                                r_incs.append(clean_inc)
                        r["incidents"] = r_incs
                        total_matched_incs += len(r_incs)

                        used_ids: set[str] = set()
                        for seg in r["segments"]:
                            fl = tt_flows.get(seg["id"])
                            if fl and fl.get("cur", 0) > 0 and fl.get("free", 0) > 0:
                                seg["current_speed_kmh"] = round(float(fl["cur"]), 1)
                                seg["speed_limit_kmh"] = round(max(10.0, float(fl["free"])), 1)
                                seg["traffic_available"] = True
                                live_hits += 1
                                ratio = seg["current_speed_kmh"] / max(10.0, seg["speed_limit_kmh"])
                                seg["hazard"] = round(max(0.05, min(0.95, 1.0 - ratio)), 2)
                                seg["traffic_level"] = _traffic_level_from_ratio(ratio, True)

                            seg_coords = seg.get("coordinates") or []
                            inc_delay = float(seg.get("incident_delay_min", 0.0))
                            flow_is_green = bool(seg.get("traffic_available")) and float(seg.get("current_speed_kmh", 0)) >= float(seg.get("speed_limit_kmh", 50)) * 0.85
                            for inc in r_incs:
                                ik = str(inc.get("id", inc.get("title", "")))
                                if ik in used_ids:
                                    continue
                                if _pt_to_polyline_m(float(inc["lon"]), float(inc["lat"]), seg_coords) <= 28.0:
                                    used_ids.add(ik)
                                    if seg.get("traffic_available"):
                                        if inc.get("has_real_delay"):
                                            inc_delay += min(4.0, float(inc.get("delay_min", 0.0)) * 0.35)
                                        elif not flow_is_green:
                                            inc_delay += 0.5
                                    else:
                                        inc_delay += min(5.0, float(inc.get("delay_min", 0.8)))
                                    seg["hazard"] = round(min(0.96, float(seg["hazard"]) + (0.20 if inc.get("type") == "roadworks" else 0.25)), 2)
                            seg["incident_delay_min"] = round(min(6.0, inc_delay), 1)

                    if live_hits > 0 or total_matched_incs > 0:
                        sc["live_traffic_active"] = True
                        sc["traffic_data_available"] = True
                        sc["traffic_is_simulated"] = False
                        sc["data_freshness"] = 0.96
                        sc["traffic_status"] = (
                            f"Live-Verkehr aktiv (TomTom: {live_hits} Messabschnitte, "
                            f"{total_matched_incs} Baustellen/Staus entlang der Routen)"
                        )
                        sc["source_note"] = (
                            f"Karte: © OpenStreetMap · Routing: {sc['routing_provider']} · "
                            f"{sc['weather_summary']} · {sc['traffic_status']}"
                        )

                # Apply manual weather overrides ONLY when explicitly requested by user
                if body.get("manual_weather"):
                    if body.get("precipitation") is not None:
                        sc["precipitation"] = float(body["precipitation"])
                    if body.get("visibility") is not None:
                        sc["visibility"] = float(body["visibility"])
                if body.get("data_freshness") is not None:
                    sc["data_freshness"] = float(body["data_freshness"])

                # Send lightweight segment descriptors (without full coordinate arrays) to C++20 TATARUS SDK
                compact_routes = []
                for r in sc["routes"]:
                    compact_routes.append({
                        "id": r["id"],
                        "name": r["name"],
                        "corridor_tag": r["corridor_tag"],
                        "segments": [
                            {k: v for k, v in seg.items() if k != "coordinates"}
                            for seg in r["segments"]
                        ],
                    })

                rpc_payload = {
                    "cmd": "evaluate_routes",
                    "origin": sc["origin"],
                    "destination": sc["destination"],
                    "weekday": sc["weekday"],
                    "hour": sc["hour"],
                    "precipitation": sc["precipitation"],
                    "visibility": sc["visibility"],
                    "data_freshness": sc["data_freshness"],
                    "routes": compact_routes,
                }
                eval_res = BRIDGE.rpc(rpc_payload)
                eval_res["scenario"] = sc
                self._send_json(200, eval_res)
            except Exception as exc:
                # Section 10: explicit error, NEVER silent fallback to synthetic map
                self._send_json(503, {"ok": False, "error": str(exc)})
            return

        if path in ("/api/nav/drive_step", "/api/nav/complete_drive", "/api/nav/dream", "/api/nav/reset"):
            cmd_map = {
                "/api/nav/drive_step": "drive_step",
                "/api/nav/complete_drive": "complete_drive",
                "/api/nav/dream": "dream_consolidate",
                "/api/nav/reset": "reset",
            }
            try:
                body["cmd"] = cmd_map[path]
                self._send_json(200, BRIDGE.rpc(body))
            except Exception as exc:
                self._send_json(500, {"ok": False, "error": str(exc)})
            return

        if path == "/api/nav/tts":
            import re as _re
            raw_text = str(body.get("text", "")).strip()
            # Ensure TTS pronounces "Vivia" and "Tatarus" instead of spelling all-caps letters!
            text = _re.sub(r"\bVIVIA\b", "Vivia", _re.sub(r"\bTATARUS\b", "Tatarus", raw_text))
            engine = str(body.get("engine", "auto")).strip().lower()
            voice = str(body.get("voice", "de")).strip()
            rate = float(body.get("rate", 1.0) or 1.0)
            pitch = float(body.get("pitch", 1.0) or 1.0)
            if not text:
                self._send_json(200, {"ok": False, "fallback": "browser"})
                return

            if engine == "espeak-ng":
                try:
                    wav_bytes = synthesize_espeak_wav(text, voice=voice, rate=rate, pitch=pitch)
                    if wav_bytes:
                        self.send_response(200)
                        self.send_header("Content-Type", "audio/wav")
                        self.send_header("Cache-Control", "no-store")
                        self.send_header("Content-Length", str(len(wav_bytes)))
                        self.end_headers()
                        self.wfile.write(wav_bytes)
                        return
                except Exception:
                    pass
                self._send_json(200, {"ok": False, "fallback": "browser"})
                return

            if engine == "browser":
                self._send_json(200, {"ok": False, "fallback": "browser"})
                return

            if TTS_SERVICE is not None:
                try:
                    lang = "en" if voice.startswith("en") else "de"
                    wav_bytes = TTS_SERVICE.synthesize_wav(text, lang=lang)
                    self.send_response(200)
                    self.send_header("Content-Type", "audio/wav")
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("Content-Length", str(len(wav_bytes)))
                    self.end_headers()
                    self.wfile.write(wav_bytes)
                    return
                except Exception:
                    pass
            self._send_json(200, {"ok": False, "fallback": "browser"})
            return

        self._send_json(404, {"ok": False, "error": "Unknown endpoint"})

    def log_message(self, format: str, *args: object) -> None:
        msg = format % args
        if "/api/nav/drive_step" in msg and "200" in msg:
            return
        sys.stdout.write(f"[tatarus-navigator] {msg}\n")
        sys.stdout.flush()


class ReusableTCPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True


def main() -> None:
    port = int(os.environ.get("TATARUS_NAV_PORT", "8790"))
    with ReusableTCPServer(("127.0.0.1", port), NavigatorHandler) as httpd:
        print(f"TATARUS NAVIGATOR running at http://127.0.0.1:{port}")
        print(f"Native C++20 Bridge: {BRIDGE_EXE}")
        print(f"Neural-TTS Sprachorgan: {'active (Piper)' if TTS_SERVICE else 'browser fallback'}")
        sys.stdout.flush()
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
