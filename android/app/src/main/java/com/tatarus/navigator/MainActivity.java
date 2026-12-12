package com.tatarus.navigator;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.webkit.WebViewAssetLoader;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends AppCompatActivity implements LocationListener {

    private static final int REQ_LOCATION = 1001;
    private static final String APP_URL = "https://appassets.androidplatform.net/assets/www/index.html";

    private WebView webView;
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private String currentTtsEngine = "";
    private String desiredVoiceName = "";
    private float desiredSpeechRate = 1.0f;
    private float desiredPitch = 1.0f;
    private LocationManager locationManager;
    private final ExecutorService httpPool = Executors.newFixedThreadPool(4);
    private volatile double lastLat = 51.3455;
    private volatile double lastLon = 12.3821;
    private volatile boolean hasRealGps = false;
    private volatile long lastGpsProviderMs = 0L;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        setContentView(webView);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setGeolocationEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);

        final WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return assetLoader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String host = uri.getHost();
                if ("appassets.androidplatform.net".equalsIgnoreCase(host)) {
                    return false; // Stay inside TATARUS Navigator app
                }
                // Open external links (Google Street View, intent://, etc.) in native Android app / browser!
                // TATARUS Navigator stays untouched in background — Back returns immediately.
                try {
                    Intent intent;
                    if ("intent".equalsIgnoreCase(uri.getScheme())) {
                        intent = Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME);
                    } else {
                        intent = new Intent(Intent.ACTION_VIEW, uri);
                    }
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                } catch (Exception ignored) {
                    // Fallback: strip intent:// wrapper to plain https if needed
                    try {
                        String s = uri.toString();
                        if (s.startsWith("intent://")) {
                            int hash = s.indexOf("#Intent");
                            String httpsUrl = "https://" + (hash > 0 ? s.substring(9, hash) : s.substring(9));
                            Intent fb = new Intent(Intent.ACTION_VIEW, Uri.parse(httpsUrl));
                            fb.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(fb);
                        }
                    } catch (Exception ignored2) {}
                }
                return true;
            }
        });
        webView.setWebChromeClient(new WebChromeClient());
        webView.addJavascriptInterface(new AndroidTatarusBridge(), "AndroidTatarus");

        // Native German Text-to-Speech (supports eSpeak NG & all Android TTS engines)
        initTtsEngine("");

        locationManager = (LocationManager) getSystemService(LOCATION_SERVICE);
        requestGpsIfNeeded();

        webView.loadUrl(APP_URL);
    }

    private void initTtsEngine(final String enginePackage) {
        if (tts != null) {
            try {
                tts.stop();
                tts.shutdown();
            } catch (Exception ignored) {}
            tts = null;
            ttsReady = false;
        }
        currentTtsEngine = (enginePackage == null) ? "" : enginePackage.trim();
        TextToSpeech.OnInitListener listener = status -> {
            if (status == TextToSpeech.SUCCESS && tts != null) {
                int res = tts.setLanguage(Locale.GERMANY);
                ttsReady = (res != TextToSpeech.LANG_MISSING_DATA && res != TextToSpeech.LANG_NOT_SUPPORTED);
                applyTtsVoiceSettings();
                runOnUiThread(() -> {
                    if (webView != null) {
                        webView.evaluateJavascript("window.__onAndroidTtsReady && window.__onAndroidTtsReady();", null);
                    }
                });
            }
        };
        if (!currentTtsEngine.isEmpty()) {
            tts = new TextToSpeech(this, listener, currentTtsEngine);
        } else {
            tts = new TextToSpeech(this, listener);
        }
    }

    private void applyTtsVoiceSettings() {
        if (tts == null || !ttsReady) return;
        tts.setSpeechRate(Math.max(0.5f, Math.min(2.0f, desiredSpeechRate)));
        tts.setPitch(Math.max(0.5f, Math.min(1.8f, desiredPitch)));
        if (desiredVoiceName != null && !desiredVoiceName.isEmpty()) {
            try {
                Set<Voice> voices = tts.getVoices();
                if (voices != null) {
                    for (Voice v : voices) {
                        if (desiredVoiceName.equals(v.getName())) {
                            tts.setVoice(v);
                            break;
                        }
                    }
                }
            } catch (Exception ignored) {}
        }
    }

    private void requestGpsIfNeeded() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION)
                != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(
                    this,
                    new String[]{
                            Manifest.permission.ACCESS_FINE_LOCATION,
                            Manifest.permission.ACCESS_COARSE_LOCATION
                    },
                    REQ_LOCATION
            );
        } else {
            startGpsUpdates();
        }
    }

    @SuppressLint("MissingPermission")
    private void startGpsUpdates() {
        if (locationManager == null) return;
        try {
            if (locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                locationManager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 1f, this);
                Location last = locationManager.getLastKnownLocation(LocationManager.GPS_PROVIDER);
                if (last != null) onLocationChanged(last);
            }
            if (locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                locationManager.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 4000L, 15f, this);
                Location lastNet = locationManager.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
                if (lastNet != null && !hasRealGps) onLocationChanged(lastNet);
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_LOCATION && grantResults.length > 0
                && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            startGpsUpdates();
        }
    }

    @Override
    public void onLocationChanged(@NonNull Location loc) {
        final long nowMs = System.currentTimeMillis();
        final boolean isGps = LocationManager.GPS_PROVIDER.equals(loc.getProvider());
        final float acc = loc.hasAccuracy() ? loc.getAccuracy() : 20f;

        // Ignore noisy cell-tower / Wi-Fi fixes whenever real satellite GPS is active!
        if (!isGps && (nowMs - lastGpsProviderMs) < 12000L) {
            return;
        }
        // Reject wild multipath / urban-canyon outliers (> 35 m) once we have a valid lock
        if (hasRealGps && acc > 35.0f) {
            return;
        }
        if (isGps) {
            lastGpsProviderMs = nowMs;
        }

        lastLat = loc.getLatitude();
        lastLon = loc.getLongitude();
        hasRealGps = true;
        final float speedKmh = loc.hasSpeed() ? loc.getSpeed() * 3.6f : -1f;
        final float bearing = loc.hasBearing() ? loc.getBearing() : -1f;
        final String js = String.format(
                Locale.US,
                "window.__onAndroidGps && window.__onAndroidGps(%.6f, %.6f, %.1f, %.1f, %.1f);",
                lastLat, lastLon, speedKmh, bearing, acc
        );
        runOnUiThread(() -> {
            if (webView != null) webView.evaluateJavascript(js, null);
        });
    }

    @Override
    protected void onDestroy() {
        httpPool.shutdownNow();
        if (locationManager != null) {
            locationManager.removeUpdates(this);
        }
        if (tts != null) {
            tts.stop();
            tts.shutdown();
        }
        super.onDestroy();
    }

    public class AndroidTatarusBridge {

        @JavascriptInterface
        public void speak(String text) {
            if (ttsReady && tts != null && text != null && !text.isEmpty()) {
                // Prevent TTS engines (eSpeak NG / Google TTS) from spelling all-caps "VIVIA" / "TATARUS"
                String normalized = text.replaceAll("\\bVIVIA\\b", "Vivia")
                        .replaceAll("\\bTATARUS\\b", "Tatarus");
                tts.speak(normalized, TextToSpeech.QUEUE_FLUSH, null, "vivia_nav_speech");
            }
        }

        @JavascriptInterface
        public void stopSpeech() {
            if (tts != null) tts.stop();
        }

        @JavascriptInterface
        public String getTtsEnginesJson() {
            JSONArray arr = new JSONArray();
            if (tts != null) {
                try {
                    String defEng = tts.getDefaultEngine();
                    for (TextToSpeech.EngineInfo info : tts.getEngines()) {
                        JSONObject o = new JSONObject();
                        o.put("name", info.name);
                        o.put("label", info.label != null ? info.label : info.name);
                        o.put("isDefault", info.name != null && info.name.equals(defEng));
                        o.put("isEspeak", info.name != null && info.name.toLowerCase(Locale.US).contains("espeak"));
                        arr.put(o);
                    }
                } catch (Exception ignored) {}
            }
            return arr.toString();
        }

        @JavascriptInterface
        public String getTtsVoicesJson() {
            JSONArray arr = new JSONArray();
            if (tts != null && ttsReady) {
                try {
                    Set<Voice> raw = tts.getVoices();
                    if (raw != null) {
                        List<Voice> list = new ArrayList<>(raw);
                        Collections.sort(list, (a, b) -> {
                            boolean aDe = a.getLocale() != null && "de".equalsIgnoreCase(a.getLocale().getLanguage());
                            boolean bDe = b.getLocale() != null && "de".equalsIgnoreCase(b.getLocale().getLanguage());
                            if (aDe != bDe) return aDe ? -1 : 1;
                            return a.getName().compareToIgnoreCase(b.getName());
                        });
                        int limit = Math.min(list.size(), 60);
                        for (int i = 0; i < limit; i++) {
                            Voice v = list.get(i);
                            JSONObject o = new JSONObject();
                            o.put("name", v.getName());
                            String lang = v.getLocale() != null ? v.getLocale().toLanguageTag() : "";
                            o.put("locale", lang);
                            o.put("label", lang.isEmpty() ? v.getName() : (lang + " · " + v.getName()));
                            arr.put(o);
                        }
                    }
                } catch (Exception ignored) {}
            }
            return arr.toString();
        }

        @JavascriptInterface
        public void setTtsConfig(final String enginePkg, final String voiceName, final float rate, final float pitch) {
            runOnUiThread(() -> {
                desiredVoiceName = voiceName != null ? voiceName : "";
                desiredSpeechRate = rate;
                desiredPitch = pitch;
                String targetEng = enginePkg != null ? enginePkg.trim() : "";
                if (!targetEng.equals(currentTtsEngine)) {
                    initTtsEngine(targetEng);
                } else {
                    applyTtsVoiceSettings();
                }
            });
        }

        @JavascriptInterface
        public void setKeepScreenOn(boolean enable) {
            runOnUiThread(() -> {
                if (enable) {
                    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } else {
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }

        @JavascriptInterface
        public String getLastGpsJson() {
            return String.format(
                    Locale.US,
                    "{\"available\":%s,\"lat\":%.6f,\"lon\":%.6f}",
                    hasRealGps ? "true" : "false",
                    lastLat,
                    lastLon
            );
        }

        @SuppressLint("MissingPermission")
        @JavascriptInterface
        public void requestFreshLocation() {
            runOnUiThread(() -> {
                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.ACCESS_FINE_LOCATION)
                        != PackageManager.PERMISSION_GRANTED
                        && ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.ACCESS_COARSE_LOCATION)
                        != PackageManager.PERMISSION_GRANTED) {
                    requestGpsIfNeeded();
                    return;
                }
                startGpsUpdates();
                if (locationManager == null) return;
                Location best = null;
                for (String prov : new String[]{
                        LocationManager.GPS_PROVIDER,
                        LocationManager.NETWORK_PROVIDER,
                        LocationManager.PASSIVE_PROVIDER
                }) {
                    try {
                        Location cand = locationManager.getLastKnownLocation(prov);
                        if (cand != null && (best == null || cand.getTime() > best.getTime())) {
                            best = cand;
                        }
                    } catch (Exception ignored) {}
                }
                if (best != null) {
                    onLocationChanged(best);
                }
            });
        }

        /**
         * Non-blocking async HTTP GET on a background thread pool.
         * Never blocks the WebView UI / JS thread so 3D navigation stays 60 fps smooth!
         */
        @JavascriptInterface
        public void httpGetAsync(final int reqId, final String urlString) {
            httpPool.execute(() -> {
                String payload;
                HttpURLConnection conn = null;
                try {
                    URL url = new URL(urlString);
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setRequestMethod("GET");
                    conn.setConnectTimeout(6000);
                    conn.setReadTimeout(8000);
                    conn.setRequestProperty("User-Agent", "TATARUS-Navigator-Android/1.1 (+https://openstreetmap.org)");
                    int code = conn.getResponseCode();
                    BufferedReader reader = new BufferedReader(new InputStreamReader(
                            code >= 200 && code < 300 ? conn.getInputStream() : conn.getErrorStream(),
                            StandardCharsets.UTF_8
                    ));
                    StringBuilder sb = new StringBuilder();
                    String line;
                    while ((line = reader.readLine()) != null) sb.append(line);
                    reader.close();
                    if (code >= 200 && code < 300) {
                        payload = sb.toString();
                    } else {
                        payload = "{\"__http_error\":true,\"status\":" + code + "}";
                    }
                } catch (Exception ex) {
                    String safeMsg = ex.getMessage() != null ? ex.getMessage().replace("\"", "'") : "Network error";
                    payload = "{\"__http_error\":true,\"message\":\"" + safeMsg + "\"}";
                } finally {
                    if (conn != null) conn.disconnect();
                }

                final String quotedPayload = JSONObject.quote(payload);
                runOnUiThread(() -> {
                    if (webView != null) {
                        webView.evaluateJavascript(
                                "window.__onAndroidHttpResult && window.__onAndroidHttpResult(" + reqId + "," + quotedPayload + ");",
                                null
                        );
                    }
                });
            });
        }
    }
}
