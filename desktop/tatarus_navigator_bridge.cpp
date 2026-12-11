#include <tatarus/cortex.hpp>
#include <tatarus/counterfactual.hpp>
#include <tatarus/organism.hpp>
#include <tatarus/sdk.hpp>

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <filesystem>
#include <iomanip>
#include <iostream>
#include <limits>
#include <memory>
#include <sstream>
#include <string>
#include <string_view>
#include <thread>
#include <unordered_map>
#include <vector>

namespace {

using namespace tatarus;
using namespace tatarus::cortex;

constexpr EnvironmentId kNavEnvironmentId = 9001;

// ---------------------------------------------------------------------------
// Minimal JSON helpers (zero external dependencies)
// ---------------------------------------------------------------------------
std::string jsonEscape(std::string_view input) {
    std::string out;
    out.reserve(input.size() + 8);
    for (unsigned char ch : input) {
        switch (ch) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (ch < 0x20) {
                    std::ostringstream oss;
                    oss << "\\u" << std::hex << std::setw(4) << std::setfill('0') << static_cast<int>(ch);
                    out += oss.str();
                } else {
                    out.push_back(static_cast<char>(ch));
                }
        }
    }
    return out;
}

std::string fmtNum(double v, int prec = 4) {
    if (!std::isfinite(v)) return "0.0";
    std::ostringstream oss;
    oss << std::fixed << std::setprecision(prec) << v;
    return oss.str();
}

std::size_t findMatchingBracket(const std::string& s, std::size_t openPos, char openCh, char closeCh) {
    int depth = 0;
    bool inStr = false;
    bool escaped = false;
    for (std::size_t i = openPos; i < s.size(); ++i) {
        char c = s[i];
        if (inStr) {
            if (escaped) {
                escaped = false;
            } else if (c == '\\') {
                escaped = true;
            } else if (c == '"') {
                inStr = false;
            }
            continue;
        }
        if (c == '"') {
            inStr = true;
        } else if (c == openCh) {
            ++depth;
        } else if (c == closeCh) {
            --depth;
            if (depth == 0) return i;
        }
    }
    return std::string::npos;
}

std::string extractStringField(const std::string& json, const std::string& key, const std::string& def = "") {
    const std::string needle = "\"" + key + "\"";
    auto pos = json.find(needle);
    if (pos == std::string::npos) return def;
    pos = json.find(':', pos + needle.size());
    if (pos == std::string::npos) return def;
    ++pos;
    while (pos < json.size() && (json[pos] == ' ' || json[pos] == '\t')) ++pos;
    if (pos >= json.size() || json[pos] != '"') return def;
    ++pos;
    std::string out;
    bool escaped = false;
    for (; pos < json.size(); ++pos) {
        char c = json[pos];
        if (escaped) {
            out.push_back(c);
            escaped = false;
        } else if (c == '\\') {
            escaped = true;
        } else if (c == '"') {
            return out;
        } else {
            out.push_back(c);
        }
    }
    return def;
}

double extractDoubleField(const std::string& json, const std::string& key, double def = 0.0) {
    const std::string needle = "\"" + key + "\"";
    auto pos = json.find(needle);
    if (pos == std::string::npos) return def;
    pos = json.find(':', pos + needle.size());
    if (pos == std::string::npos) return def;
    ++pos;
    while (pos < json.size() && (json[pos] == ' ' || json[pos] == '\t')) ++pos;
    try {
        std::size_t idx = 0;
        double val = std::stod(json.substr(pos), &idx);
        return idx > 0 && std::isfinite(val) ? val : def;
    } catch (...) {
        return def;
    }
}

bool extractBoolField(const std::string& json, const std::string& key, bool def = false) {
    const std::string needle = "\"" + key + "\"";
    auto pos = json.find(needle);
    if (pos == std::string::npos) return def;
    pos = json.find(':', pos + needle.size());
    if (pos == std::string::npos) return def;
    ++pos;
    while (pos < json.size() && (json[pos] == ' ' || json[pos] == '\t')) ++pos;
    if (json.compare(pos, 4, "true") == 0) return true;
    if (json.compare(pos, 5, "false") == 0) return false;
    return def;
}

std::vector<std::string> extractObjectArray(const std::string& json, const std::string& key) {
    std::vector<std::string> items;
    const std::string needle = "\"" + key + "\"";
    auto pos = json.find(needle);
    if (pos == std::string::npos) return items;
    pos = json.find('[', pos + needle.size());
    if (pos == std::string::npos) return items;
    auto endArr = findMatchingBracket(json, pos, '[', ']');
    if (endArr == std::string::npos) return items;
    std::size_t cur = pos + 1;
    while (cur < endArr) {
        auto objStart = json.find('{', cur);
        if (objStart == std::string::npos || objStart >= endArr) break;
        auto objEnd = findMatchingBracket(json, objStart, '{', '}');
        if (objEnd == std::string::npos || objEnd > endArr) break;
        items.push_back(json.substr(objStart, objEnd - objStart + 1));
        cur = objEnd + 1;
    }
    return items;
}

// ---------------------------------------------------------------------------
// Navigation domain structures
// ---------------------------------------------------------------------------
struct RoadSegmentInput {
    std::string id;
    std::string name;
    double lengthKm = 5.0;
    double speedLimitKmh = 100.0;
    double currentSpeedKmh = 80.0;
    double congestionTrendKmhPerHr = 0.0; // negative = worsening traffic over time
    double intersectionDelayMin = 0.5;
    double incidentDelayMin = 0.0;
    double incidentGrowthMinPerHr = 0.0;
    double x = 0.0;
    double y = 0.0;
    double hazard = 0.0;
};

struct RouteInput {
    std::string id;
    std::string name;
    std::string corridorTag;
    std::vector<RoadSegmentInput> segments;
};

struct SegmentPrediction {
    std::string id;
    std::string name;
    double arrivalMin = 0.0;
    double departureMin = 0.0;
    double predictedSpeedKmh = 60.0;
    double delayMin = 0.0;
    double congestionRisk = 0.0;
};

struct RouteEvaluation {
    std::string id;
    std::string name;
    std::string corridorTag;
    double distanceKm = 0.0;
    double staticEtaMin = 0.0;
    double predictiveEtaMin = 0.0;
    double timeDeltaMin = 0.0;
    double peakHazard = 0.0;
    double meanHazard = 0.0;
    double sandboxUtility = 0.0;
    double sandboxPredictionConfidence = 0.0;
    double sandboxPredictionError = 0.0;
    double sandboxVisceralDistress = 0.0;
    double sandboxHeartRateBpm = 72.0;
    double sandboxBrainAtp = 0.95;
    int stressLevelPct = 20;
    int stressFreePct = 80;
    std::string stressLabel = "Gering · Entspannt";
    bool sandboxSuccess = false;
    std::string tacmrCompetence;
    ContextualMemoryStatus tacmrStatus;
    double combinedScore = 0.0;
    std::string riskLabel;
    std::vector<SegmentPrediction> segmentPredictions;
    std::array<double, 6> horizonEtaCurve{}; // departure +0, +10, +20, +30, +40, +50 min
};

struct DriveEpisodeRecord {
    std::string routeId;
    std::string routeName;
    std::string competence;
    double predictedMin = 0.0;
    double actualMin = 0.0;
    double errorMin = 0.0;
    bool successful = true;
    std::vector<double> context;
    std::string contextSummary;
};

// ---------------------------------------------------------------------------
// Native Cortex Advisor for Predictive Navigation
// ---------------------------------------------------------------------------
class NavigatorCortexAdvisor final : public ICortexModelClient {
public:
    void setRecommendationHint(std::string bestId, std::string rationale, double confidence, double risk, bool alternative) {
        bestId_ = std::move(bestId);
        rationale_ = std::move(rationale);
        confidence_ = confidence;
        risk_ = risk;
        preferAlternative_ = alternative;
    }

    CortexResponse complete(const CortexRequest& request) override {
        CortexResponse resp;
        resp.requestId = request.requestId;
        resp.sourceFingerprint = request.stateFingerprint;
        resp.summary = "TATARUS Cortex Predictive Navigation Strategy for " + bestId_;
        resp.strategies.push_back(CortexStrategy{
            .id = "NAV_STRATEGY_" + bestId_,
            .kind = preferAlternative_ ? CortexStrategyKind::SearchAlternative : CortexStrategyKind::FollowKnownRoute,
            .rationale = rationale_,
            .estimatedRisk = std::clamp(risk_, 0.02, 0.95),
            .estimatedBenefit = std::clamp(1.0 - risk_ * 0.6, 0.15, 0.98),
            .confidence = std::clamp(confidence_, 0.25, 0.98),
            .requiredCapabilities = {preferAlternative_ ? "SEARCH_ALTERNATIVE" : "FOLLOW_KNOWN_ROUTE"},
        });
        return resp;
    }

private:
    std::string bestId_ = "B";
    std::string rationale_ = "Prospektive Routenwahl basierend auf virtueller Probefahrt.";
    double confidence_ = 0.88;
    double risk_ = 0.18;
    bool preferAlternative_ = true;
};

// ---------------------------------------------------------------------------
// TATARUS Navigator Engine (integrates all 9 TATARUS components)
// ---------------------------------------------------------------------------
class TatarusNavigatorEngine {
public:
    explicit TatarusNavigatorEngine(std::filesystem::path dataDir)
        : dataDir_(std::move(dataDir)),
          tacmrStatePath_(dataDir_ / "tacmr_navigator_state.txt"),
          advisor_(std::make_shared<NavigatorCortexAdvisor>()),
          sandbox_(makeSandboxConfig()),
          tacmr_(makeTacmrConfig()),
          metacog_(makeMetacogConfig()) {
        std::filesystem::create_directories(dataDir_);
        initCore(true);
    }

    void reset(bool seedPriors) {
        initCore(seedPriors);
    }

    std::string handleCommand(const std::string& line) {
        const std::string cmd = extractStringField(line, "cmd", "status");
        if (cmd == "reset" || cmd == "init") {
            const bool seed = extractBoolField(line, "seed_priors", true);
            reset(seed);
            return buildStatusJson("TATARUS Navigator initialisiert. Alle 9 kognitiven Komponenten sind bereit.");
        }
        if (cmd == "evaluate_routes") {
            return handleEvaluateRoutes(line);
        }
        if (cmd == "drive_step") {
            return handleDriveStep(line);
        }
        if (cmd == "complete_drive") {
            return handleCompleteDrive(line);
        }
        if (cmd == "dream_consolidate") {
            return handleDreamConsolidate(line);
        }
        if (cmd == "tacmr_state" || cmd == "status") {
            return buildStatusJson("Status abgefragt.");
        }
        return "{\"ok\":false,\"error\":\"Unknown command: " + jsonEscape(cmd) + "\"}";
    }

private:
    static CortexSandboxConfig makeSandboxConfig() {
        CortexSandboxConfig cfg;
        cfg.maximumBranches = 6;
        return cfg;
    }

    static ContextualMemoryConfig makeTacmrConfig() {
        ContextualMemoryConfig cfg;
        cfg.enabled = true;
        cfg.reactivationEnabled = true;
        cfg.autonomyGateEnabled = true;
        cfg.activeWindow = 16;
        cfg.recentWindow = 2;
        cfg.minimumRegimeSamples = 4;
        cfg.regimeChangeThreshold = 0.65;
        cfg.archiveMatchThreshold = 0.25;
        cfg.contextMatchThreshold = 0.85;
        cfg.reactivationValidationSamples = 4;
        cfg.validationSuccessThreshold = 0.75;
        return cfg;
    }

    static CortexMetacognitionConfig makeMetacogConfig() {
        CortexMetacognitionConfig cfg;
        cfg.enabled = true;
        return cfg;
    }

    static CortexConfig makeCortexConfig() {
        CortexConfig cfg;
        cfg.enabled = true;
        cfg.mode = CortexMode::Advisor;
        cfg.contextualMemory = makeTacmrConfig();
        cfg.trigger.novelty = 0.0;
        cfg.trigger.predictionError = 0.0;
        cfg.trigger.lowMotorConfidence = 1.0;
        cfg.trigger.cooldownSteps = 0;
        return cfg;
    }

    void initCore(bool seedPriors) {
        organism::OrganismConfig orgCfg;
        orgCfg.mind.seed = 202604;
        orgCfg.mind.neuronCount = 96;
        orgCfg.mind.microstepsPerObservation = 16;
        orgCfg.mind.enableCartography = true;
        orgCfg.mind.cartography.voxelSizeMeters = 100.0;
        orgCfg.mind.cartography.maximumRangeMeters = 2500.0;
        organism_ = std::make_unique<organism::SyntheticOrganism>(orgCfg);
        cortex_ = std::make_unique<CortexOrchestrator>(makeCortexConfig(), advisor_);
        tacmr_ = AdaptiveContextualMemory(makeTacmrConfig());
        metacog_ = CortexMetacognition(makeMetacogConfig());
        stepCounter_ = 0;
        dreamCycles_ = 0;
        episodes_.clear();
        trackedCompetences_.clear();
        lastRecommendedId_ = "B";
        lastBriefing_.clear();

        if (seedPriors) {
            seedDefaultTacmrExperiences();
        }
    }

    void seedDefaultTacmrExperiences() {
        // Context vector: [weekday_norm, hour_norm, traffic_load, incident_severity, precipitation, visibility]
        const std::vector<double> rushCtx = {0.33, 0.33, 0.75, 0.65, 0.10, 0.90};
        const std::vector<double> calmCtx = {0.95, 0.45, 0.20, 0.05, 0.05, 0.95};
        const std::vector<double> wetCtx  = {0.50, 0.72, 0.65, 0.45, 0.85, 0.35};

        // Route A (B6 / Schkeuditz): historically congested during rush hour
        registerCompetence("route.A.corridor", "Route A · B6 / Schkeuditz");
        for (int i = 0; i < 3; ++i) {
            (void)tacmr_.observe(ContextualObservation{
                .competence = "route.A.corridor",
                .context = rushCtx,
                .prediction = 0.40,
                .successful = false,
                .step = ++stepCounter_,
            });
        }

        // Route B (A14 Nordumfahrung): reliable detour during weekday rush hour
        registerCompetence("route.B.corridor", "Route B · A14 Nordumfahrung");
        for (int i = 0; i < 4; ++i) {
            (void)tacmr_.observe(ContextualObservation{
                .competence = "route.B.corridor",
                .context = rushCtx,
                .prediction = 0.86,
                .successful = true,
                .step = ++stepCounter_,
            });
        }

        // Route C (B181 Landstraße): short distance, works well on calm Sundays, slower in rain/rush
        registerCompetence("route.C.corridor", "Route C · B181 Landstraße");
        for (int i = 0; i < 3; ++i) {
            (void)tacmr_.observe(ContextualObservation{
                .competence = "route.C.corridor",
                .context = calmCtx,
                .prediction = 0.80,
                .successful = true,
                .step = ++stepCounter_,
            });
        }

        // Specific weather experience
        registerCompetence("weather.wet_highway", "Wetter-Erfahrung · Nässe & Sicht");
        for (int i = 0; i < 2; ++i) {
            (void)tacmr_.observe(ContextualObservation{
                .competence = "weather.wet_highway",
                .context = wetCtx,
                .prediction = 0.65,
                .successful = true,
                .step = ++stepCounter_,
            });
        }

        metacog_.recordTransport(true);
        metacog_.recordRealOutcome(true, true);
        metacog_.recordRealOutcome(true, true);
    }

    void registerCompetence(const std::string& key, const std::string& label) {
        if (competenceLabels_.find(key) == competenceLabels_.end()) {
            trackedCompetences_.push_back(key);
        }
        competenceLabels_[key] = label;
    }

    // Exact time-dependent traversal equation:
    // t_{i+1} = t_i + L_i / v_i(t_i) + d_i(t_i)
    static double simulateRouteTraversal(
        const RouteInput& route,
        double departureOffsetMin,
        double precipitation,
        double visibility,
        std::vector<SegmentPrediction>* outSegments,
        double* outStaticEtaMin,
        double* outDistanceKm,
        double* outPeakHazard,
        double* outMeanHazard) {
        double tMin = departureOffsetMin;
        double staticMin = 0.0;
        double distKm = 0.0;
        double peakHaz = 0.0;
        double sumHaz = 0.0;

        // Weather speed factor (rain/low visibility reduces effective speed)
        const double weatherFactor = std::clamp(1.0 - 0.18 * precipitation - 0.14 * (1.0 - visibility), 0.55, 1.0);
        const double weatherDelayFactor = 1.0 + 0.35 * precipitation + 0.25 * (1.0 - visibility);

        if (outSegments) outSegments->clear();

        for (const auto& seg : route.segments) {
            distKm += seg.lengthKm;

            // Static ETA uses t=0 snapshot speed without time evolution
            const double vStatic = std::max(8.0, seg.currentSpeedKmh * weatherFactor);
            staticMin += (seg.lengthKm / vStatic) * 60.0 + (seg.intersectionDelayMin + seg.incidentDelayMin) * weatherDelayFactor;

            // Dynamic predictive traversal at actual arrival time t_i
            const double arrivalHours = tMin / 60.0;
            double vAtArrival = seg.currentSpeedKmh + seg.congestionTrendKmhPerHr * arrivalHours;
            vAtArrival = std::clamp(vAtArrival * weatherFactor, 6.0, std::max(10.0, seg.speedLimitKmh));

            const double dynamicIncidentDelay = std::max(0.0, seg.incidentDelayMin + seg.incidentGrowthMinPerHr * arrivalHours);
            const double dAtArrival = (seg.intersectionDelayMin + dynamicIncidentDelay) * weatherDelayFactor;

            const double travelMin = (seg.lengthKm / vAtArrival) * 60.0 + dAtArrival;
            const double speedRatio = std::clamp(vAtArrival / std::max(15.0, seg.speedLimitKmh), 0.0, 1.0);
            const double segHazard = std::clamp(
                seg.hazard * 0.45 + (1.0 - speedRatio) * 0.45 + std::min(1.0, dynamicIncidentDelay / 12.0) * 0.35 + precipitation * 0.15,
                0.0, 1.0);

            peakHaz = std::max(peakHaz, segHazard);
            sumHaz += segHazard;

            if (outSegments) {
                outSegments->push_back(SegmentPrediction{
                    .id = seg.id,
                    .name = seg.name,
                    .arrivalMin = tMin - departureOffsetMin,
                    .departureMin = (tMin - departureOffsetMin) + travelMin,
                    .predictedSpeedKmh = vAtArrival,
                    .delayMin = dAtArrival,
                    .congestionRisk = segHazard,
                });
            }

            tMin += travelMin;
        }

        if (outStaticEtaMin) *outStaticEtaMin = staticMin;
        if (outDistanceKm) *outDistanceKm = distKm;
        if (outPeakHazard) *outPeakHazard = peakHaz;
        if (outMeanHazard) *outMeanHazard = route.segments.empty() ? 0.0 : (sumHaz / static_cast<double>(route.segments.size()));
        return tMin - departureOffsetMin;
    }

    static Experience makeSegmentExperience(
        const RoadSegmentInput& seg,
        const SegmentPrediction& pred,
        double precipitation,
        double visibility,
        std::uint64_t stepIdx) {
        Experience exp;
        exp.timestampNs = (stepIdx + 1) * 50'000'000ULL;
        const double normSpeed = std::clamp(pred.predictedSpeedKmh / 130.0, 0.0, 1.0);
        const double normDelay = std::clamp(pred.delayMin / 15.0, 0.0, 1.0);
        exp.vision = {normSpeed, pred.congestionRisk, precipitation, visibility, normDelay, 1.0 - pred.congestionRisk};
        exp.spatialContext = {
            std::clamp(seg.x / 100.0, 0.0, 1.0),
            std::clamp(seg.y / 100.0, 0.0, 1.0),
            normSpeed,
            pred.congestionRisk,
        };
        exp.context = {normSpeed, pred.congestionRisk, normDelay, precipitation, visibility};
        exp.environment.light = std::clamp(visibility, 0.1, 1.0);
        exp.environment.soundLevel = std::clamp(0.2 + 0.6 * pred.congestionRisk, 0.0, 1.0);
        exp.environment.proximity = pred.congestionRisk;
        exp.environment.novelty = std::clamp(0.15 + 0.5 * pred.congestionRisk + 0.25 * precipitation, 0.0, 1.0);
        exp.reward = std::clamp(0.75 * normSpeed - 0.65 * pred.congestionRisk - 0.35 * normDelay, -1.0, 1.0);
        return exp;
    }

    static ScannerFrame makeSegmentScanner(
        const RoadSegmentInput& seg,
        const SegmentPrediction& pred,
        std::uint64_t stepIdx) {
        ScannerFrame frame;
        frame.environmentId = kNavEnvironmentId;
        frame.timestampNs = (stepIdx + 1) * 50'000'000ULL;
        frame.pose.positionMeters = {seg.x * 100.0, 0.0, seg.y * 100.0};

        // Cast 4 directional rays around the road node; high congestion registers as occupied traffic obstacle
        const std::array<std::array<double, 3>, 4> dirs{{
            {1.0, 0.0, 0.0},
            {-1.0, 0.0, 0.0},
            {0.0, 0.0, 1.0},
            {0.0, 0.0, -1.0},
        }};
        for (std::size_t i = 0; i < dirs.size(); ++i) {
            RangeReading ray;
            ray.direction = dirs[i];
            ray.maxRangeMeters = 1200.0;
            const bool congested = pred.congestionRisk >= 0.48;
            ray.hit = congested && (i % 2 == 0);
            ray.distanceMeters = ray.hit ? (180.0 + (1.0 - pred.congestionRisk) * 600.0) : 1000.0;
            ray.confidence = 0.90;
            ray.semanticLabel = ray.hit ? "traffic_congestion" : "clear_road";
            frame.readings.push_back(std::move(ray));
        }
        return frame;
    }

    void waitForCortex() {
        for (int i = 0; i < 2000 && !cortex_->idle(); ++i) {
            std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
    }

    std::string handleEvaluateRoutes(const std::string& line) {
        const std::string origin = extractStringField(line, "origin", "Leipzig Hauptbahnhof");
        const std::string destination = extractStringField(line, "destination", "Halle (Saale) Hauptbahnhof");
        const double weekday = std::clamp(extractDoubleField(line, "weekday", 2.0), 0.0, 6.0);
        const double hour = std::clamp(extractDoubleField(line, "hour", 8.0), 0.0, 23.99);
        const double precipitation = std::clamp(extractDoubleField(line, "precipitation", 0.1), 0.0, 1.0);
        const double visibility = std::clamp(extractDoubleField(line, "visibility", 0.9), 0.05, 1.0);
        const double dataFreshness = std::clamp(extractDoubleField(line, "data_freshness", 0.92), 0.0, 1.0);

        const auto routeObjs = extractObjectArray(line, "routes");
        if (routeObjs.empty()) {
            return "{\"ok\":false,\"error\":\"No routes supplied\"}";
        }

        std::vector<RouteInput> routes;
        routes.reserve(routeObjs.size());
        for (const auto& rJson : routeObjs) {
            RouteInput ri;
            ri.id = extractStringField(rJson, "id", "A");
            ri.name = extractStringField(rJson, "name", "Route " + ri.id);
            ri.corridorTag = extractStringField(rJson, "corridor_tag", "route." + ri.id + ".corridor");
            const auto segObjs = extractObjectArray(rJson, "segments");
            for (const auto& sJson : segObjs) {
                RoadSegmentInput seg;
                seg.id = extractStringField(sJson, "id", "seg");
                seg.name = extractStringField(sJson, "name", "Abschnitt");
                seg.lengthKm = std::max(0.2, extractDoubleField(sJson, "length_km", 5.0));
                seg.speedLimitKmh = std::max(20.0, extractDoubleField(sJson, "speed_limit_kmh", 100.0));
                seg.currentSpeedKmh = std::max(8.0, extractDoubleField(sJson, "current_speed_kmh", 75.0));
                seg.congestionTrendKmhPerHr = extractDoubleField(sJson, "congestion_trend_kmh_per_hr", 0.0);
                seg.intersectionDelayMin = std::max(0.0, extractDoubleField(sJson, "intersection_delay_min", 0.4));
                seg.incidentDelayMin = std::max(0.0, extractDoubleField(sJson, "incident_delay_min", 0.0));
                seg.incidentGrowthMinPerHr = extractDoubleField(sJson, "incident_growth_min_per_hr", 0.0);
                seg.x = extractDoubleField(sJson, "x", 50.0);
                seg.y = extractDoubleField(sJson, "y", 50.0);
                seg.hazard = std::clamp(extractDoubleField(sJson, "hazard", 0.1), 0.0, 1.0);
                ri.segments.push_back(std::move(seg));
            }
            routes.push_back(std::move(ri));
        }

        // 1. Time-dependent traversal + Cartography scan + CounterfactualSandbox scenarios
        std::vector<RouteEvaluation> evals;
        evals.reserve(routes.size());
        std::vector<CounterfactualScenario> scenarios;
        scenarios.reserve(routes.size());

        organism::AtmosphericEnvironment atmo;
        atmo.temperatureC = 14.0 - 5.0 * precipitation;

        for (std::size_t rIdx = 0; rIdx < routes.size(); ++rIdx) {
            const auto& r = routes[rIdx];
            RouteEvaluation ev;
            ev.id = r.id;
            ev.name = r.name;
            ev.corridorTag = r.corridorTag;
            ev.tacmrCompetence = r.corridorTag;
            registerCompetence(ev.tacmrCompetence, r.name);

            ev.predictiveEtaMin = simulateRouteTraversal(
                r, 0.0, precipitation, visibility,
                &ev.segmentPredictions, &ev.staticEtaMin, &ev.distanceKm,
                &ev.peakHazard, &ev.meanHazard);
            ev.timeDeltaMin = ev.predictiveEtaMin - ev.staticEtaMin;

            // Compute 6-point departure-time horizon curve (+0, +10, +20, +30, +40, +50 min)
            for (std::size_t h = 0; h < 6; ++h) {
                ev.horizonEtaCurve[h] = simulateRouteTraversal(
                    r, static_cast<double>(h * 10), precipitation, visibility,
                    nullptr, nullptr, nullptr, nullptr, nullptr);
            }

            // Integrate road network geometry into TATARUS Kartografie
            for (std::size_t sIdx = 0; sIdx < r.segments.size(); ++sIdx) {
                const auto scan = makeSegmentScanner(r.segments[sIdx], ev.segmentPredictions[sIdx], ++stepCounter_);
                (void)organism_->mind().integrateScan(scan);
            }

            // Build isolated CounterfactualSandbox scenario ("Virtuelle Probefahrt")
            CounterfactualScenario sc;
            sc.id = r.id;
            sc.strategyId = "VIRTUAL_DRIVE_" + r.id;
            sc.origin = CounterfactualOrigin::Imagination;
            sc.actionId = static_cast<ActionId>(rIdx + 1);
            sc.endEpisode = true;
            sc.reachedGoal = true;

            for (std::size_t sIdx = 0; sIdx < r.segments.size(); ++sIdx) {
                CounterfactualFrame frame;
                const auto& sp = ev.segmentPredictions[sIdx];
                frame.experience = makeSegmentExperience(
                    r.segments[sIdx], sp, precipitation, visibility, sIdx + 1);
                frame.atmosphere = atmo;
                // Couple traffic congestion, roadworks & stop-and-go delays into TATARUS's biological organism load
                frame.usePhysicalLoad = true;
                frame.load.mechanicalPowerW = 15.0 + 145.0 * sp.congestionRisk + 8.0 * std::min(10.0, sp.delayMin);
                frame.load.cpuGpuPowerW = 20.0 + 70.0 * sp.congestionRisk + 25.0 * precipitation;
                frame.load.jointTorqueNm = 5.0 + 38.0 * sp.congestionRisk;
                frame.load.motorCurrentA = 2.0 + 18.0 * sp.congestionRisk;
                frame.scanner = makeSegmentScanner(r.segments[sIdx], sp, sIdx + 1);
                sc.frames.push_back(std::move(frame));
            }
            const double normTimeBenefit = std::clamp(1.0 - (ev.predictiveEtaMin / 90.0), 0.05, 0.95);
            sc.terminalOutcome = ActionOutcome{
                .id = sc.actionId,
                .reward = std::clamp(normTimeBenefit - 0.45 * ev.peakHazard, -1.0, 1.0),
                .success = std::clamp(1.0 - ev.peakHazard * 0.65, 0.1, 1.0),
                .novelty = ev.meanHazard,
            };
            scenarios.push_back(std::move(sc));

            // Query TACMR context-sensitive epistemic status for this corridor
            const std::vector<double> ctxVec = {
                weekday / 6.0,
                hour / 24.0,
                std::clamp(ev.meanHazard, 0.0, 1.0),
                std::clamp(ev.peakHazard, 0.0, 1.0),
                precipitation,
                visibility,
            };
            ev.tacmrStatus = tacmr_.status(ev.tacmrCompetence, ctxVec);
            evals.push_back(std::move(ev));
        }

        // 2. Run TATARUS CounterfactualSandbox (all routes virtually driven in isolated branches!)
        const auto batch = sandbox_.evaluate(*organism_, scenarios);
        for (const auto& br : batch.branches) {
            for (auto& ev : evals) {
                if (ev.id == br.id) {
                    ev.sandboxSuccess = br.success;
                    ev.sandboxUtility = br.utility;
                    ev.sandboxPredictionConfidence = br.final.predictionConfidence;
                    ev.sandboxPredictionError = br.final.predictionError;
                    ev.sandboxVisceralDistress = br.final.visceralDistress;
                    ev.sandboxHeartRateBpm = br.final.heartRateBpm;
                    ev.sandboxBrainAtp = br.final.brainAtp;

                    // Compute TATARUS biological stress level from real organism response + traffic/delay/weather load
                    const double hrStress = std::clamp((br.final.heartRateBpm - 68.0) / 48.0, 0.0, 1.0);
                    const double atpStress = std::clamp((0.98 - br.final.brainAtp) * 3.5, 0.0, 1.0);
                    const double delayStress = std::clamp(ev.timeDeltaMin / 18.0, 0.0, 1.0);
                    const double weatherStress = std::clamp(precipitation * 0.55 + (1.0 - visibility) * 0.45, 0.0, 1.0);
                    const double rawStress = std::clamp(
                        0.28 * hrStress +
                        0.18 * std::clamp(br.final.visceralDistress, 0.0, 1.0) +
                        0.10 * atpStress +
                        0.26 * ev.peakHazard +
                        0.12 * ev.meanHazard +
                        0.16 * delayStress +
                        0.12 * weatherStress,
                        0.05, 0.95);
                    ev.stressLevelPct = static_cast<int>(std::round(rawStress * 100.0));
                    ev.stressFreePct = std::clamp(100 - ev.stressLevelPct, 5, 95);
                    if (ev.stressLevelPct <= 26) {
                        ev.stressLabel = "Gering · Entspannt";
                    } else if (ev.stressLevelPct <= 48) {
                        ev.stressLabel = "Moderat · Erhöhte Aufmerksamkeit";
                    } else if (ev.stressLevelPct <= 70) {
                        ev.stressLabel = "Hoch · Belastet (Stau/Baustelle)";
                    } else {
                        ev.stressLabel = "Sehr hoch · Stark belastend";
                    }
                }
            }
        }

        // 3. Score routes combining predictive ETA, peak hazard, sandbox utility, and TACMR epistemic bonus
        double minEta = std::numeric_limits<double>::max();
        double maxEta = 1.0;
        for (const auto& ev : evals) {
            minEta = std::min(minEta, ev.predictiveEtaMin);
            maxEta = std::max(maxEta, ev.predictiveEtaMin);
        }
        const double etaSpan = std::max(5.0, maxEta - minEta);

        std::size_t bestIdx = 0;
        double bestScore = -1e9;
        for (std::size_t i = 0; i < evals.size(); ++i) {
            auto& ev = evals[i];
            const double etaScore = 1.0 - ((ev.predictiveEtaMin - minEta) / etaSpan);
            const double hazardPenalty = 0.35 * ev.peakHazard + 0.20 * ev.meanHazard;
            double tacmrBonus = 0.0;
            if (ev.tacmrStatus.state == KnowledgeState::ValidApplicable) {
                tacmrBonus = (ev.tacmrStatus.forecast - 0.5) * 0.28;
            } else if (ev.tacmrStatus.state == KnowledgeState::Disproven) {
                tacmrBonus = -0.25;
            }
            const double sandboxBonus = std::clamp(ev.sandboxUtility, -1.0, 1.0) * 0.15;
            ev.combinedScore = etaScore * 0.72 - hazardPenalty + tacmrBonus + sandboxBonus;

            if (ev.peakHazard >= 0.60 || ev.timeDeltaMin >= 5.0) {
                ev.riskLabel = "Erhöhtes Staurisiko";
            } else if (ev.predictiveEtaMin <= minEta + 2.0) {
                ev.riskLabel = "Geringere erwartete Verzögerung";
            } else {
                ev.riskLabel = "Kürzere / alternative Strecke";
            }

            if (ev.combinedScore > bestScore) {
                bestScore = ev.combinedScore;
                bestIdx = i;
            }
        }

        const auto& best = evals[bestIdx];
        lastRecommendedId_ = best.id;

        // 4. Feed a real perceptual summary step into RobotMind so Prospektion updates
        if (!routes[bestIdx].segments.empty()) {
            const auto exp = makeSegmentExperience(
                routes[bestIdx].segments[0], best.segmentPredictions[0], precipitation, visibility, ++stepCounter_);
            const auto scan = makeSegmentScanner(
                routes[bestIdx].segments[0], best.segmentPredictions[0], stepCounter_);
            (void)organism_->stepExplorer(exp, scan, atmo, 0.05);
        }

        // 5. Consult TATARUS Cortex + Metacognition
        const bool isAlternative = (bestIdx != 0);
        advisor_->setRecommendationHint(
            best.id,
            "Virtuelle Probefahrt ergibt " + fmtNum(best.predictiveEtaMin, 0) + " min auf " + best.name + ".",
            std::clamp(0.65 + 0.30 * dataFreshness - 0.20 * best.peakHazard, 0.35, 0.96),
            best.peakHazard,
            isAlternative);

        const auto orgTel = organism_->telemetry();
        const auto carto = organism_->mind().cartographySummary(kNavEnvironmentId);
        CortexSpatialState spatial;
        spatial.environmentId = kNavEnvironmentId;
        spatial.mapAvailable = carto.available;
        spatial.frontierRatio = carto.mappedVoxels > 0
            ? static_cast<double>(carto.frontierVoxels) / static_cast<double>(carto.mappedVoxels)
            : 0.0;
        spatial.targetDistance = best.distanceKm * 1000.0;
        spatial.knownRouteAvailable = (best.tacmrStatus.state == KnowledgeState::ValidApplicable);
        spatial.knownRouteConfidence = best.tacmrStatus.forecast;

        cortex_->requestExplicitAdvice(
            organism_->mind(),
            &orgTel,
            spatial,
            {"FOLLOW_KNOWN_ROUTE", "SEARCH_ALTERNATIVE", "USE_IMAGINATION"},
            "Prädiktive Routenempfehlung " + origin + " -> " + destination);
        waitForCortex();
        cortex_->poll(organism_->mind(), &orgTel, &spatial, nullptr);
        const auto cortexObs = cortex_->status();

        metacog_.recordTransport(dataFreshness >= 0.45);
        if (dataFreshness < 0.45) {
            metacog_.recordStaleResponse();
        }
        if (cortexObs.lastDecision.has_value()) {
            metacog_.recordDecision(*cortexObs.lastDecision);
        }
        const auto metaSnap = metacog_.snapshot();

        // 6. Sprachorgan: generate German driver explanation
        std::ostringstream speech;
        speech << "Ich empfehle " << best.name << ". ";
        // Compare against Route 0 if another route won
        if (bestIdx != 0 && !evals.empty()) {
            const auto& primary = evals[0];
            if (best.distanceKm > primary.distanceKm + 0.5) {
                speech << "Obwohl sie mit " << fmtNum(best.distanceKm, 0) << " km länger ist als "
                       << primary.name << " (" << fmtNum(primary.distanceKm, 0) << " km), ergibt meine virtuelle Probefahrt mit "
                       << fmtNum(best.predictiveEtaMin, 0) << " min eine geringere erwartete Fahrzeit. ";
            } else {
                speech << "Meine virtuelle Probefahrt ergibt " << fmtNum(best.predictiveEtaMin, 0)
                       << " min bei geringerem Staurisiko. ";
            }
            if (primary.timeDeltaMin >= 2.5 || primary.peakHazard >= 0.55) {
                speech << "Auf " << primary.name
                       << " dürfte sich die vorhandene Verkehrsstörung bis zu deiner Ankunft weiter verschärfen (+"
                       << fmtNum(std::max(1.0, primary.timeDeltaMin), 0) << " min gegenüber dem aktuellen Zustand). ";
            }
        } else {
            speech << "Die zeitabhängige Simulation ergibt " << fmtNum(best.predictiveEtaMin, 0)
                   << " min über " << fmtNum(best.distanceKm, 0) << " km bei stabiler Verkehrslage. ";
        }
        speech << " Meine biologische Simulation ergibt auf " << best.name
               << " eine voraussichtlich zu " << best.stressFreePct << " Prozent stressfreie Fahrt ("
               << best.stressLabel << ", ~" << fmtNum(best.sandboxHeartRateBpm, 0) << " bpm). ";
        if (best.tacmrStatus.state == KnowledgeState::ValidApplicable) {
            speech << "Mein TACMR-Erfahrungsgedächtnis bestätigt diese Wahl unter den aktuellen Bedingungen (ValidApplicable).";
        } else if (best.tacmrStatus.state == KnowledgeState::ValidSuspended) {
            speech << "Hinweis: Frühere Erfahrungen wurden wegen veränderter Kontextbedingungen ausgesetzt (ValidSuspended) und durch die aktuelle Simulation ersetzt.";
        } else {
            speech << "Die Bewertung stützt sich primär auf die isolierte Sandbox-Probefahrt.";
        }
        if (metaSnap.state != CortexReliabilityState::Nominal) {
            speech << " Metakognition meldet erhöhte Prognose-Unsicherheit (" << toString(metaSnap.state) << ").";
        }
        lastBriefing_ = speech.str();

        // 7. Serialize complete response
        const auto prospec = organism_->mind().prospection();
        const auto horizon = organism_->mind().predictHorizon(4);
        const auto metrics = organism_->mind().metrics();

        std::ostringstream out;
        out << "{\"ok\":true"
            << ",\"origin\":\"" << jsonEscape(origin) << "\""
            << ",\"destination\":\"" << jsonEscape(destination) << "\""
            << ",\"recommended_route_id\":\"" << jsonEscape(best.id) << "\""
            << ",\"briefing\":\"" << jsonEscape(lastBriefing_) << "\""
            << ",\"sandbox_isolation_verified\":" << (batch.isolationVerified ? "true" : "false")
            << ",\"sandbox_best_branch\":\"" << jsonEscape(batch.bestBranchId.value_or(best.id)) << "\""
            << ",\"routes\":[";

        for (std::size_t i = 0; i < evals.size(); ++i) {
            const auto& ev = evals[i];
            if (i > 0) out << ",";
            out << "{"
                << "\"id\":\"" << jsonEscape(ev.id) << "\""
                << ",\"name\":\"" << jsonEscape(ev.name) << "\""
                << ",\"corridor_tag\":\"" << jsonEscape(ev.corridorTag) << "\""
                << ",\"distance_km\":" << fmtNum(ev.distanceKm, 1)
                << ",\"static_eta_min\":" << fmtNum(ev.staticEtaMin, 1)
                << ",\"predictive_eta_min\":" << fmtNum(ev.predictiveEtaMin, 1)
                << ",\"time_delta_min\":" << fmtNum(ev.timeDeltaMin, 1)
                << ",\"peak_hazard\":" << fmtNum(ev.peakHazard, 3)
                << ",\"mean_hazard\":" << fmtNum(ev.meanHazard, 3)
                << ",\"risk_label\":\"" << jsonEscape(ev.riskLabel) << "\""
                << ",\"recommended\":" << (i == bestIdx ? "true" : "false")
                << ",\"combined_score\":" << fmtNum(ev.combinedScore, 3)
                << ",\"sandbox\":{"
                << "\"success\":" << (ev.sandboxSuccess ? "true" : "false")
                << ",\"utility\":" << fmtNum(ev.sandboxUtility, 3)
                << ",\"prediction_confidence\":" << fmtNum(ev.sandboxPredictionConfidence, 3)
                << ",\"prediction_error\":" << fmtNum(ev.sandboxPredictionError, 3)
                << ",\"visceral_distress\":" << fmtNum(ev.sandboxVisceralDistress, 3)
                << ",\"heart_rate_bpm\":" << fmtNum(ev.sandboxHeartRateBpm, 1)
                << ",\"brain_atp\":" << fmtNum(ev.sandboxBrainAtp, 3)
                << "}"
                << ",\"biology\":{"
                << "\"stress_free_pct\":" << ev.stressFreePct
                << ",\"stress_level_pct\":" << ev.stressLevelPct
                << ",\"stress_label\":\"" << jsonEscape(ev.stressLabel) << "\""
                << ",\"heart_rate_bpm\":" << fmtNum(ev.sandboxHeartRateBpm, 1)
                << ",\"brain_atp_pct\":" << static_cast<int>(std::round(ev.sandboxBrainAtp * 100.0))
                << "}"
                << ",\"tacmr\":{"
                << "\"competence\":\"" << jsonEscape(ev.tacmrCompetence) << "\""
                << ",\"state\":\"" << toString(ev.tacmrStatus.state) << "\""
                << ",\"event\":\"" << toString(ev.tacmrStatus.event) << "\""
                << ",\"forecast\":" << fmtNum(ev.tacmrStatus.forecast, 3)
                << ",\"recent_error\":" << fmtNum(ev.tacmrStatus.recentError, 3)
                << ",\"active_samples\":" << ev.tacmrStatus.activeSamples
                << ",\"archived_episodes\":" << ev.tacmrStatus.archivedEpisodes
                << "}"
                << ",\"horizon_curve\":[";
            for (std::size_t h = 0; h < ev.horizonEtaCurve.size(); ++h) {
                if (h > 0) out << ",";
                out << fmtNum(ev.horizonEtaCurve[h], 1);
            }
            out << "],\"segments\":[";
            for (std::size_t s = 0; s < ev.segmentPredictions.size(); ++s) {
                const auto& sp = ev.segmentPredictions[s];
                if (s > 0) out << ",";
                out << "{"
                    << "\"id\":\"" << jsonEscape(sp.id) << "\""
                    << ",\"name\":\"" << jsonEscape(sp.name) << "\""
                    << ",\"arrival_min\":" << fmtNum(sp.arrivalMin, 1)
                    << ",\"departure_min\":" << fmtNum(sp.departureMin, 1)
                    << ",\"predicted_speed_kmh\":" << fmtNum(sp.predictedSpeedKmh, 1)
                    << ",\"delay_min\":" << fmtNum(sp.delayMin, 1)
                    << ",\"congestion_risk\":" << fmtNum(sp.congestionRisk, 3)
                    << "}";
            }
            out << "]}";
        }
        out << "],\"tatarus\":" << buildTatarusTelemetryJson(prospec, horizon.size(), metrics, carto, cortexObs, metaSnap)
            << ",\"tacmr_entries\":" << buildTacmrEntriesJson({weekday / 6.0, hour / 24.0, 0.5, 0.4, precipitation, visibility})
            << "}";
        return out.str();
    }

    std::string handleDriveStep(const std::string& line) {
        const std::string routeId = extractStringField(line, "route_id", lastRecommendedId_);
        const std::string segName = extractStringField(line, "segment_name", "Abschnitt");
        const double x = extractDoubleField(line, "x", 50.0);
        const double y = extractDoubleField(line, "y", 50.0);
        const double actualSpeed = std::max(5.0, extractDoubleField(line, "actual_speed_kmh", 70.0));
        const double predictedSpeed = std::max(5.0, extractDoubleField(line, "predicted_speed_kmh", 70.0));
        const double aheadHazard = std::clamp(extractDoubleField(line, "ahead_hazard", 0.1), 0.0, 1.0);
        const double precipitation = std::clamp(extractDoubleField(line, "precipitation", 0.1), 0.0, 1.0);
        const double visibility = std::clamp(extractDoubleField(line, "visibility", 0.9), 0.1, 1.0);
        const std::string aheadSegName = extractStringField(line, "ahead_segment_name", "");

        const double speedErrNorm = std::clamp(std::abs(actualSpeed - predictedSpeed) / 60.0, 0.0, 1.0);

        RoadSegmentInput seg;
        seg.name = segName;
        seg.x = x;
        seg.y = y;
        seg.hazard = aheadHazard;

        SegmentPrediction pred;
        pred.predictedSpeedKmh = actualSpeed;
        pred.congestionRisk = std::clamp(aheadHazard * 0.7 + speedErrNorm * 0.3, 0.0, 1.0);
        pred.delayMin = speedErrNorm * 4.0;

        organism::AtmosphericEnvironment atmo;
        const auto exp = makeSegmentExperience(seg, pred, precipitation, visibility, ++stepCounter_);
        const auto scan = makeSegmentScanner(seg, pred, stepCounter_);
        const auto res = organism_->stepExplorer(exp, scan, atmo, 0.05);

        std::string alert;
        if (aheadHazard >= 0.58 && !aheadSegName.empty()) {
            alert = "Vorausschauende Warnung: Vor dir im Abschnitt \"" + aheadSegName +
                    "\" baut sich laut Prospektion eine Verzögerung auf. Geschwindigkeit frühzeitig anpassen.";
        } else if (speedErrNorm >= 0.30) {
            alert = "Prognose-Abweichung auf Route " + routeId + " erkannt (" +
                    fmtNum(actualSpeed, 0) + " km/h statt " + fmtNum(predictedSpeed, 0) +
                    " km/h). TATARUS kalibriert die laufende Schätzung neu.";
        }

        const auto prospec = organism_->mind().prospection();
        const auto metrics = organism_->mind().metrics();
        const auto carto = organism_->mind().cartographySummary(kNavEnvironmentId);
        const auto cortexObs = cortex_->status();
        const auto metaSnap = metacog_.snapshot();

        std::ostringstream out;
        out << "{\"ok\":true"
            << ",\"route_id\":\"" << jsonEscape(routeId) << "\""
            << ",\"prediction_error\":" << fmtNum(res.cognition.predictionError, 4)
            << ",\"novelty\":" << fmtNum(res.cognition.novelty, 4)
            << ",\"speed_error_norm\":" << fmtNum(speedErrNorm, 3)
            << ",\"alert\":\"" << jsonEscape(alert) << "\""
            << ",\"tatarus\":" << buildTatarusTelemetryJson(prospec, 4, metrics, carto, cortexObs, metaSnap)
            << "}";
        return out.str();
    }

    std::string handleCompleteDrive(const std::string& line) {
        const std::string routeId = extractStringField(line, "route_id", lastRecommendedId_);
        const std::string routeName = extractStringField(line, "route_name", "Route " + routeId);
        const std::string competence = extractStringField(line, "corridor_tag", "route." + routeId + ".corridor");
        const double predictedMin = std::max(1.0, extractDoubleField(line, "predicted_min", 39.0));
        const double actualMin = std::max(1.0, extractDoubleField(line, "actual_min", 40.0));
        const double weekday = std::clamp(extractDoubleField(line, "weekday", 2.0), 0.0, 6.0);
        const double hour = std::clamp(extractDoubleField(line, "hour", 8.0), 0.0, 23.99);
        const double trafficLoad = std::clamp(extractDoubleField(line, "traffic_load", 0.5), 0.0, 1.0);
        const double incidentSeverity = std::clamp(extractDoubleField(line, "incident_severity", 0.3), 0.0, 1.0);
        const double precipitation = std::clamp(extractDoubleField(line, "precipitation", 0.1), 0.0, 1.0);
        const double visibility = std::clamp(extractDoubleField(line, "visibility", 0.9), 0.05, 1.0);
        const std::string contextSummary = extractStringField(line, "context_summary", "Werktag · Regelverkehr");

        const double errMin = actualMin - predictedMin;
        const double relErr = std::abs(errMin) / std::max(10.0, predictedMin);
        const bool successful = (relErr <= 0.14 && actualMin <= predictedMin + 5.0);

        registerCompetence(competence, routeName);
        const std::vector<double> ctxVec = {
            weekday / 6.0,
            hour / 24.0,
            trafficLoad,
            incidentSeverity,
            precipitation,
            visibility,
        };

        const auto tacmrRes = tacmr_.observe(ContextualObservation{
            .competence = competence,
            .context = ctxVec,
            .prediction = std::clamp(1.0 - relErr, 0.1, 0.95),
            .successful = successful,
            .step = ++stepCounter_,
        });

        metacog_.recordRealOutcome(true, successful);
        organism_->mind().endEpisode(successful);

        episodes_.push_back(DriveEpisodeRecord{
            .routeId = routeId,
            .routeName = routeName,
            .competence = competence,
            .predictedMin = predictedMin,
            .actualMin = actualMin,
            .errorMin = errMin,
            .successful = successful,
            .context = ctxVec,
            .contextSummary = contextSummary,
        });

        try {
            tacmr_.saveState(tacmrStatePath_);
        } catch (...) {
            // Non-fatal persistence guard
        }

        std::ostringstream speech;
        speech << "Fahrt auf " << routeName << " abgeschlossen. "
               << "Prognose: " << fmtNum(predictedMin, 1) << " min, tatsächlich: " << fmtNum(actualMin, 1) << " min "
               << "(Abweichung " << (errMin >= 0.0 ? "+" : "") << fmtNum(errMin, 1) << " min). "
               << "TACMR-Status für diese Strecke ist nun " << toString(tacmrRes.state)
               << " (" << toString(tacmrRes.event) << "). "
               << "Du kannst jetzt die Traumkonsolidierung starten, um die Fahrt nachhaltig zu verarbeiten.";

        const auto prospec = organism_->mind().prospection();
        const auto metrics = organism_->mind().metrics();
        const auto carto = organism_->mind().cartographySummary(kNavEnvironmentId);
        const auto cortexObs = cortex_->status();
        const auto metaSnap = metacog_.snapshot();

        std::ostringstream out;
        out << "{\"ok\":true"
            << ",\"successful\":" << (successful ? "true" : "false")
            << ",\"error_min\":" << fmtNum(errMin, 1)
            << ",\"briefing\":\"" << jsonEscape(speech.str()) << "\""
            << ",\"tacmr_update\":{"
            << "\"competence\":\"" << jsonEscape(competence) << "\""
            << ",\"state\":\"" << toString(tacmrRes.state) << "\""
            << ",\"event\":\"" << toString(tacmrRes.event) << "\""
            << ",\"forecast\":" << fmtNum(tacmrRes.forecast, 3)
            << ",\"recent_error\":" << fmtNum(tacmrRes.recentError, 3)
            << "}"
            << ",\"tatarus\":" << buildTatarusTelemetryJson(prospec, 4, metrics, carto, cortexObs, metaSnap)
            << ",\"tacmr_entries\":" << buildTacmrEntriesJson(ctxVec)
            << "}";
        return out.str();
    }

    std::string handleDreamConsolidate(const std::string& line) {
        const auto ticks = static_cast<std::uint64_t>(std::clamp(extractDoubleField(line, "ticks", 60.0), 10.0, 400.0));
        // Native TATARUS sleep / dream consolidation pass
        organism_->mind().rest(ticks);
        ++dreamCycles_;

        // Replay recorded episodes gently into TACMR to stabilize consolidated memory
        std::size_t replayed = 0;
        for (const auto& ep : episodes_) {
            const double relErr = std::abs(ep.errorMin) / std::max(10.0, ep.predictedMin);
            (void)tacmr_.observe(ContextualObservation{
                .competence = ep.competence,
                .context = ep.context,
                .prediction = std::clamp(1.0 - relErr, 0.15, 0.95),
                .successful = ep.successful,
                .step = ++stepCounter_,
            });
            ++replayed;
        }

        const auto phys = organism_->mind().physiology();
        const auto prospec = organism_->mind().prospection();
        const auto metrics = organism_->mind().metrics();
        const auto carto = organism_->mind().cartographySummary(kNavEnvironmentId);
        const auto cortexObs = cortex_->status();
        const auto metaSnap = metacog_.snapshot();

        std::ostringstream speech;
        speech << "Traumkonsolidierung #" << dreamCycles_ << " abgeschlossen (" << ticks
               << " Ruheticks, " << replayed << " aufgezeichnete Fahrten verarbeitet). "
               << "Synaptische Markierungen: " << phys.taggedSynapses
               << ", LTP-Ereignisse: " << phys.longTermPotentiationEvents
               << ". Die Erfahrungen stehen für künftige Routenbewertungen bereit.";

        std::ostringstream out;
        out << "{\"ok\":true"
            << ",\"dream_cycle\":" << dreamCycles_
            << ",\"ticks\":" << ticks
            << ",\"replayed_episodes\":" << replayed
            << ",\"tagged_synapses\":" << phys.taggedSynapses
            << ",\"ltp_events\":" << phys.longTermPotentiationEvents
            << ",\"glymphatic_clearance\":" << fmtNum(phys.glymphaticClearance, 3)
            << ",\"briefing\":\"" << jsonEscape(speech.str()) << "\""
            << ",\"tatarus\":" << buildTatarusTelemetryJson(prospec, 4, metrics, carto, cortexObs, metaSnap)
            << ",\"tacmr_entries\":" << buildTacmrEntriesJson({0.33, 0.33, 0.5, 0.4, 0.1, 0.9})
            << "}";
        return out.str();
    }

    std::string buildTatarusTelemetryJson(
        const ProspectiveTelemetry& prospec,
        std::size_t horizonDepth,
        const RuntimeMetrics& metrics,
        const CartographySummary& carto,
        const CortexObservation& cortexObs,
        const CortexMetacognitionSnapshot& meta) const {
        const auto phys = organism_->mind().physiology();
        const auto orgTel = organism_->telemetry();

        std::string strategyName = "FollowKnownRoute";
        double strategyConf = 0.85;
        if (cortexObs.lastDecision.has_value() && cortexObs.lastDecision->selectedStrategy.has_value()) {
            const auto& chosen = *cortexObs.lastDecision->selectedStrategy;
            strategyConf = chosen.confidence;
            switch (chosen.kind) {
                case CortexStrategyKind::SearchAlternative: strategyName = "SearchAlternative"; break;
                case CortexStrategyKind::FollowKnownRoute: strategyName = "FollowKnownRoute"; break;
                case CortexStrategyKind::UseImagination: strategyName = "UseImagination"; break;
                case CortexStrategyKind::WaitAndObserve: strategyName = "WaitAndObserve"; break;
                default: strategyName = "AdaptiveStrategy"; break;
            }
        }

        std::ostringstream oss;
        oss << "{"
            << "\"robot_mind\":{"
            << "\"experiences\":" << metrics.experiences
            << ",\"active_synapses\":" << metrics.activeSynapses
            << ",\"total_spikes\":" << metrics.totalSpikes
            << ",\"mean_energy\":" << fmtNum(metrics.meanEnergy, 3)
            << ",\"heart_rate_bpm\":" << fmtNum(orgTel.heart.heartRateBpm, 1)
            << ",\"sympathetic_tone\":" << fmtNum(orgTel.nervus.sympathetic, 3)
            << "}"
            << ",\"kartografie\":{"
            << "\"available\":" << (carto.available ? "true" : "false")
            << ",\"integrated_scans\":" << carto.integratedScans
            << ",\"mapped_voxels\":" << carto.mappedVoxels
            << ",\"free_voxels\":" << carto.freeVoxels
            << ",\"occupied_voxels\":" << carto.occupiedVoxels
            << ",\"frontier_voxels\":" << carto.frontierVoxels
            << "}"
            << ",\"prospektion\":{"
            << "\"learned_transitions\":" << prospec.learnedTransitions
            << ",\"prediction_confidence\":" << fmtNum(prospec.predictionConfidence, 3)
            << ",\"temporal_surprise\":" << fmtNum(prospec.temporalSurprise, 3)
            << ",\"sequence_familiarity\":" << fmtNum(prospec.sequenceFamiliarity, 3)
            << ",\"horizon_depth\":" << horizonDepth
            << "}"
            << ",\"cortex\":{"
            << "\"strategy\":\"" << strategyName << "\""
            << ",\"confidence\":" << fmtNum(strategyConf, 3)
            << ",\"recommended_route\":\"" << jsonEscape(lastRecommendedId_) << "\""
            << "}"
            << ",\"metakognition\":{"
            << "\"state\":\"" << toString(meta.state) << "\""
            << ",\"aggregate_reliability\":" << fmtNum(meta.aggregateReliability, 3)
            << ",\"assisted_success_rate\":" << fmtNum(meta.assistedSuccessRate, 3)
            << ",\"transport_reliability\":" << fmtNum(meta.transportReliability, 3)
            << ",\"stale_rate\":" << fmtNum(meta.staleRate, 3)
            << "}"
            << ",\"traumkonsolidierung\":{"
            << "\"dream_cycles\":" << dreamCycles_
            << ",\"recorded_episodes\":" << episodes_.size()
            << ",\"tagged_synapses\":" << phys.taggedSynapses
            << ",\"ltp_events\":" << phys.longTermPotentiationEvents
            << ",\"sleep_pressure\":" << fmtNum(phys.sleepPressure, 3)
            << "}"
            << "}";
        return oss.str();
    }

    std::string buildTacmrEntriesJson(const std::vector<double>& currentCtx) const {
        std::ostringstream oss;
        oss << "[";
        for (std::size_t i = 0; i < trackedCompetences_.size(); ++i) {
            const auto& key = trackedCompetences_[i];
            const auto st = tacmr_.status(key, currentCtx);
            const auto it = competenceLabels_.find(key);
            const std::string label = (it != competenceLabels_.end()) ? it->second : key;
            if (i > 0) oss << ",";
            oss << "{"
                << "\"competence\":\"" << jsonEscape(key) << "\""
                << ",\"label\":\"" << jsonEscape(label) << "\""
                << ",\"state\":\"" << toString(st.state) << "\""
                << ",\"event\":\"" << toString(st.event) << "\""
                << ",\"forecast\":" << fmtNum(st.forecast, 3)
                << ",\"recent_error\":" << fmtNum(st.recentError, 3)
                << ",\"active_samples\":" << st.activeSamples
                << ",\"archived_episodes\":" << st.archivedEpisodes
                << "}";
        }
        oss << "]";
        return oss.str();
    }

    std::string buildStatusJson(const std::string& msg) const {
        const auto prospec = organism_->mind().prospection();
        const auto metrics = organism_->mind().metrics();
        const auto carto = organism_->mind().cartographySummary(kNavEnvironmentId);
        const auto cortexObs = cortex_->status();
        const auto metaSnap = metacog_.snapshot();

        std::ostringstream out;
        out << "{\"ok\":true"
            << ",\"message\":\"" << jsonEscape(msg) << "\""
            << ",\"briefing\":\"" << jsonEscape(lastBriefing_) << "\""
            << ",\"tatarus\":" << buildTatarusTelemetryJson(prospec, 4, metrics, carto, cortexObs, metaSnap)
            << ",\"tacmr_entries\":" << buildTacmrEntriesJson({0.33, 0.33, 0.5, 0.4, 0.1, 0.9})
            << "}";
        return out.str();
    }

    std::filesystem::path dataDir_;
    std::filesystem::path tacmrStatePath_;
    std::shared_ptr<NavigatorCortexAdvisor> advisor_;
    std::unique_ptr<organism::SyntheticOrganism> organism_;
    std::unique_ptr<CortexOrchestrator> cortex_;
    CounterfactualSandbox sandbox_;
    AdaptiveContextualMemory tacmr_;
    CortexMetacognition metacog_;
    std::uint64_t stepCounter_ = 0;
    std::uint64_t dreamCycles_ = 0;
    std::string lastRecommendedId_ = "B";
    std::string lastBriefing_;
    std::vector<std::string> trackedCompetences_;
    std::unordered_map<std::string, std::string> competenceLabels_;
    std::vector<DriveEpisodeRecord> episodes_;
};

} // namespace

int main(int argc, char* argv[]) {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);

    std::filesystem::path dataDir = "tatarus_navigator/data";
    if (argc > 1 && argv[1] && argv[1][0] != '\0') {
        dataDir = argv[1];
    }

    try {
        TatarusNavigatorEngine engine(dataDir);
        std::string line;
        while (std::getline(std::cin, line)) {
            if (line.empty()) continue;
            try {
                std::cout << engine.handleCommand(line) << "\n" << std::flush;
            } catch (const std::exception& ex) {
                std::cout << "{\"ok\":false,\"error\":\"" << jsonEscape(ex.what()) << "\"}\n" << std::flush;
            }
        }
    } catch (const std::exception& ex) {
        std::cerr << "Fatal TATARUS Navigator Bridge error: " << ex.what() << "\n";
        return 1;
    }
    return 0;
}
