/**
 * Primary Transport Adapter: Native Nonary/Vibepollo WebRTC (:47990 / LAN Bridge :47991 / Vite Proxy)
 *
 * Implements Vibepollo's native REST + libwebrtc streaming API:
 *  - Scoped API Token authentication (`Authorization: Bearer <token>`)
 *  - Automatic `GET /api/csrf-token` caching + `X-CSRF-Token` attachment on POST/DELETE
 *  - Smart `resume` detection via `GET /api/session/status` + `GET /api/apps` (`current_app` UUID)
 *  - Active-session / RTSP conflict detection (`isSessionConflict`) + `forceQuitActiveSession()`
 *  - Authenticated cover art fetching (`GET /api/apps/:uuid/cover` -> Blob -> ObjectURL + IndexedDB cache)
 *  - Client-initiated SDP Offer (`POST /api/webrtc/sessions` -> `/offer` -> `/answer` + `/ice` polling)
 *  - Single `"input"` RTCDataChannel (Limelight gamepad bitmask, rumble feedback, stick-mouse, `latency_resync`)
 *  - Clean disconnect (`DELETE /api/webrtc/sessions/:id`) vs. Quit Host App (`POST /api/apps/close`)
 */

import {
  BRIDGE_PING_PATH,
  getHostReadinessError,
  guardTizenResolutionFps,
  normalizeVibepolloCapabilities,
  resolveEffectiveStreamCodec,
} from "@cynthia/core";
import {
  applyVideoBitrateFloor,
  createPeerConnectionInstance,
  createStatsMonitor,
  declinePlayoutDelay,
  enforceHevcMainTier,
  getSupportedWebRtcVideoCodecs,
  hasPlayoutDelayExtension,
  minimizeReceiverDelay,
  selectPreferredVideoCodecs,
  separateAudioSync,
} from "../webrtc/index.js";
import { createGamepadEngine } from "../input/index.js";
import { createCoverCache } from "./cover-cache.js";

const ANSWER_POLL_INTERVAL_MS = 250;
const ANSWER_TIMEOUT_MS = 30000;
const ICE_POLL_INTERVAL_MS = 250;
const ICE_FLUSH_DELAY_MS = 60;
const IDLE_POLL_INTERVAL_MS = 250;
const IDLE_WAIT_TIMEOUT_MS = 6000;
const VDD_RELEASE_MAX_ATTEMPTS = 8;
const VDD_RELEASE_RETRY_DELAY_MS = 2000;
const RESTART_INITIAL_WAIT_MS = 5000;
const RESTART_POLL_INTERVAL_MS = 1000;
const RESTART_POLL_TIMEOUT_MS = 25000;
const WATCHDOG_PING_TIMEOUT_MS = 1500;

export { normalizeVibepolloCapabilities as normalizeCapabilities };

function delay(ms) {
  return new Promise(function (resolve) {
    const timerFn =
      typeof window !== "undefined" && typeof window.setTimeout === "function"
        ? window.setTimeout
        : setTimeout;
    timerFn(resolve, ms);
  });
}

function normalizeBaseUrl(url) {
  return String(url || "").trim().replace(/\/+$/, "");
}

export function isBridgeEndpointUrl(url) {
  return /:47991(?:\/|$)/.test(String(url || ""));
}

async function probeBridgeWatchdog(baseUrl) {
  if (!isBridgeEndpointUrl(baseUrl)) {
    return null;
  }
  let controller = null;
  let timer = null;
  const setTimer =
    typeof window !== "undefined" && typeof window.setTimeout === "function"
      ? window.setTimeout
      : setTimeout;
  const clearTimer =
    typeof window !== "undefined" && typeof window.clearTimeout === "function"
      ? window.clearTimeout
      : clearTimeout;
  try {
    if (typeof AbortController === "function") {
      controller = new AbortController();
      timer = setTimer(function () {
        try {
          controller.abort();
        } catch (_err) {}
      }, WATCHDOG_PING_TIMEOUT_MS);
    }
    const fetchOpts = { method: "GET" };
    if (controller) {
      fetchOpts.signal = controller.signal;
    }
    const res = await fetch(baseUrl + BRIDGE_PING_PATH, fetchOpts);
    if (!res || !res.ok) {
      return null;
    }
    const data = await res.json();
    if (
      data &&
      data.bridge === "ok" &&
      data.vibepollo &&
      typeof data.vibepollo === "object" &&
      data.vibepollo.reachable === false
    ) {
      const port = Number(data.vibepollo.port) || 47990;
      const err = new Error(
        "Gaming PC is awake (Cynthia Bridge online), waiting for Vibepollo (:" +
          String(port) +
          ") service…"
      );
      err.isVibepolloDown = true;
      err.bridgeOnline = true;
      err.vibepolloPort = port;
      err.vibepolloReason = String(data.vibepollo.reason || "");
      return err;
    }
  } catch (_err) {
    // Bridge itself unreachable or timed out — keep original error.
  } finally {
    if (timer !== null) {
      clearTimer(timer);
    }
  }
  return null;
}

function isNetworkOrTlsFailure(err) {
  const msg = String((err && err.message) || err || "");
  return (
    err instanceof TypeError ||
    msg.indexOf("Failed to fetch") !== -1 ||
    msg.indexOf("NetworkError") !== -1 ||
    msg.indexOf("Load failed") !== -1
  );
}

export function isDisplayReleaseRetryable(httpStatus, message) {
  const statusOk =
    httpStatus === undefined ||
    httpStatus === null ||
    httpStatus === 400 ||
    httpStatus === 409 ||
    httpStatus === 503;
  if (!statusOk) return false;
  return /still being released|capture stops|display is busy/i.test(String(message || ""));
}

export function isSessionConflictMessage(message) {
  const lower = String(message || "").toLowerCase();
  return (
    lower.indexOf("rtsp session already active") !== -1 ||
    lower.indexOf("session already active") !== -1 ||
    lower.indexOf("already streaming") !== -1 ||
    lower.indexOf("another application is already running") !== -1 ||
    lower.indexOf("different application") !== -1
  );
}

function makeConflictError(serverError, activeAppName, activeSessions) {
  const err = new Error(serverError || "Another session is already active on Vibepollo.");
  err.isSessionConflict = true;
  err.serverError = serverError || err.message;
  err.activeAppName = activeAppName || "";
  err.activeSessions = typeof activeSessions === "number" ? activeSessions : 1;
  return err;
}

export function createVibepolloNativeTransport(hostProfile, options) {
  const opts = options || {};
  const log = typeof opts.log === "function" ? opts.log : function () {};
  const baseUrl = normalizeBaseUrl(hostProfile.baseUrl);
  let apiToken = String(hostProfile.apiToken || "").trim();
  const clientUuid = String(hostProfile.clientUuid || "").trim();
  const getLatestToken =
    typeof opts.getApiToken === "function" ? opts.getApiToken : null;
  const getLocalVideoCapabilities =
    typeof opts.getLocalVideoCapabilities === "function"
      ? opts.getLocalVideoCapabilities
      : null;
  const isTizenWebView =
    opts.isTizenWebView !== undefined
      ? Boolean(opts.isTizenWebView)
      : opts.isTvWebView !== undefined
        ? Boolean(opts.isTvWebView)
        : Boolean(
            (typeof window !== "undefined" && "tizen" in window) ||
              (typeof navigator !== "undefined" &&
                /Tizen/i.test(String(navigator.userAgent || ""))) ||
              (typeof document !== "undefined" &&
                document.documentElement &&
                document.documentElement.classList &&
                (document.documentElement.classList.contains("is-tizen") ||
                  document.documentElement.classList.contains("is-tv")))
          );
  const coverCache = opts.coverCache || createCoverCache();
  const profileStore = opts.profileStore || null;

  let csrfToken = "";
  let cachedCapabilities = null;
  let sessionId = "";
  let peerConnection = null;
  let inputChannel = null;
  let gamepadEngine = null;
  let statsMonitor = null;
  let remoteStream = null;
  let localCandidateQueue = [];
  let localCandidateTimer = null;
  let remoteCandidateTimer = null;
  let remoteCandidateIndex = 0;
  let pendingRemoteCandidates = [];
  let sessionGeneration = 0;
  let receiverHintTimer = null;
  let playoutDelayActive = false;

  function resolveToken() {
    if (getLatestToken) {
      const latest = String(getLatestToken() || "").trim();
      if (latest) {
        apiToken = latest;
      }
    }
    return apiToken;
  }

  function setApiToken(nextToken) {
    apiToken = String(nextToken || "").trim();
    csrfToken = "";
  }

  function authHeaders(extra) {
    const headers = Object.assign({}, extra || {});
    const token = resolveToken();
    if (token) {
      headers["Authorization"] = "Bearer " + token;
    }
    return headers;
  }

  async function ensureCsrfToken(forceRefresh) {
    if (csrfToken && !forceRefresh) {
      return csrfToken;
    }
    try {
      const resp = await fetch(baseUrl + "/api/csrf-token", {
        method: "GET",
        headers: authHeaders({ Accept: "application/json" }),
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data && typeof data.csrf_token === "string") {
          csrfToken = data.csrf_token;
        }
      }
    } catch (_err) {
      // LAN bridge / dev proxy strips Origin so CSRF may not be required.
    }
    return csrfToken;
  }

  async function apiRequest(method, path, body, allowCsrfRetry) {
    const isMutating =
      method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE";
    const headers = authHeaders({ Accept: "application/json" });
    if (body !== undefined && body !== null) {
      headers["Content-Type"] = "application/json";
    }
    if (isMutating) {
      const token = await ensureCsrfToken(false);
      if (token) {
        headers["X-CSRF-Token"] = token;
      }
    }

    let response;
    try {
      response = await fetch(baseUrl + path, {
        method: method,
        headers: headers,
        body: body !== undefined && body !== null ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      if (isNetworkOrTlsFailure(err)) {
        const watchdogErr = await probeBridgeWatchdog(baseUrl);
        if (watchdogErr) {
          throw watchdogErr;
        }
        throw new Error(
          "Cannot reach Vibepollo at " +
            baseUrl +
            ". If using a self-signed HTTPS cert on Tizen/Chrome, connect via the LAN Bridge (http://<pc-ip>:47991), Vite dev proxy (/vibepollo-api), or a trusted Tailscale HTTPS cert."
        );
      }
      throw err;
    }

    const text = await response.text();
    let payload = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch (_err) {
        payload = { raw: text };
      }
    }

    // Retry once if the CSRF token expired or rotated.
    if (
      isMutating &&
      allowCsrfRetry !== false &&
      response.status === 400 &&
      payload &&
      typeof payload.error === "string" &&
      payload.error.toLowerCase().indexOf("csrf") !== -1
    ) {
      await ensureCsrfToken(true);
      return apiRequest(method, path, body, false);
    }

    if (!response.ok) {
      if (response.status === 502 || response.status === 503 || response.status === 504) {
        const watchdogErr = await probeBridgeWatchdog(baseUrl);
        if (watchdogErr) {
          watchdogErr.status = response.status;
          watchdogErr.httpStatus = response.status;
          throw watchdogErr;
        }
      }
      const serverMsg =
        payload && typeof payload.error === "string" && payload.error.trim()
          ? payload.error.trim()
          : payload && typeof payload.message === "string" && payload.message.trim()
            ? payload.message.trim()
            : payload && typeof payload.raw === "string" && payload.raw.trim()
              ? payload.raw.trim()
              : "";
      const detail = serverMsg || "HTTP " + String(response.status);
      if (response.status === 401 || response.status === 403) {
        const authErr = new Error(
          "Vibepollo auth failed (" +
            String(response.status) +
            "): " +
            detail +
            ". Check your Bearer API Token and scopes."
        );
        authErr.status = response.status;
        authErr.httpStatus = response.status;
        authErr.payload = payload;
        throw authErr;
      }
      const err = new Error(detail);
      err.status = response.status;
      err.httpStatus = response.status;
      err.payload = payload;
      throw err;
    }

    return payload;
  }

  function normalizeCapabilities(rawCaps) {
    return normalizeVibepolloCapabilities(rawCaps, {
      isTizenWebView: isTizenWebView,
    });
  }

  function getCapabilities() {
    return cachedCapabilities;
  }

  function normalizeSessionStatus(raw) {
    if (!raw || typeof raw !== "object") {
      return { activeSessions: 0, appRunning: false, appName: "", paused: false };
    }
    return {
      activeSessions: Number(raw.activeSessions) || 0,
      appRunning: Boolean(raw.appRunning),
      appName: typeof raw.appName === "string" ? raw.appName : "",
      paused: Boolean(raw.paused),
    };
  }

  function normalizeApps(appsPayload, sessionStatus) {
    const rawApps =
      appsPayload && Array.isArray(appsPayload.apps) ? appsPayload.apps : [];
    const currentAppUuid =
      appsPayload && typeof appsPayload.current_app === "string"
        ? appsPayload.current_app.trim()
        : "";
    const status = normalizeSessionStatus(sessionStatus);

    const result = [];
    let runningAppId = null;
    for (let i = 0; i < rawApps.length; i += 1) {
      const entry = rawApps[i];
      if (!entry || typeof entry !== "object") continue;

      const remoteSessionType =
        typeof entry["remote-session"] === "string"
          ? entry["remote-session"].trim().toLowerCase()
          : "";
      const numericId =
        entry.id !== undefined && entry.id !== null ? String(entry.id) : String(i + 1);
      const uuid = typeof entry.uuid === "string" ? entry.uuid.trim() : "";
      const title = String(entry.name || "App " + numericId);
      const coverVersion =
        entry["image-version"] ||
        entry["cover-version"] ||
        entry["playnite-icon-version"] ||
        "";

      const matchesUuid = Boolean(currentAppUuid && uuid && uuid === currentAppUuid);
      const matchesId = Boolean(
        currentAppUuid && String(currentAppUuid) === String(numericId)
      );
      const matchesName = Boolean(
        !currentAppUuid && status.appRunning && status.appName && title === status.appName
      );
      const isRunning = matchesUuid || matchesId || matchesName;
      if (isRunning) {
        runningAppId = numericId;
      }

      result.push({
        id: numericId,
        uuid: uuid,
        index: i,
        title: title,
        running: isRunning,
        paused: Boolean(isRunning && status.paused),
        remoteSession: remoteSessionType,
        virtualDisplay: Boolean(entry["virtual-display"]),
        steamId: String(entry["steam-id"] || entry.steamId || "").trim(),
        playniteId: String(entry["playnite-id"] || entry.playniteId || "").trim(),
        lutrisId: String(entry["lutris-id"] || entry.lutrisId || "").trim(),
        libraryManaged: Boolean(
          entry["library-managed"] || entry.libraryManaged || entry["playnite-managed"]
        ),
        cmd: typeof entry.cmd === "string" ? entry.cmd : "",
        detached: Array.isArray(entry.detached) ? entry.detached.slice() : [],
        coverVersion: String(coverVersion || ""),
        artworkAvailable: Boolean(uuid || entry["image-path"]),
      });
    }
    return {
      apps: result,
      runningAppId: runningAppId,
      currentAppUuid: currentAppUuid,
      sessionStatus: status,
    };
  }

  async function getSessionStatus() {
    try {
      const raw = await apiRequest("GET", "/api/session/status");
      return normalizeSessionStatus(raw);
    } catch (_err) {
      return { activeSessions: 0, appRunning: false, appName: "", paused: false };
    }
  }

  async function connect() {
    log("Connecting to Vibepollo Native at " + baseUrl);
    const [rawCaps, appsPayload, rawStatus] = await Promise.all([
      apiRequest("GET", "/api/webrtc/capabilities"),
      apiRequest("GET", "/api/apps"),
      apiRequest("GET", "/api/session/status").catch(function () { return null; }),
    ]);

    const capabilities = normalizeCapabilities(rawCaps);
    cachedCapabilities = capabilities;
    const readinessError = getHostReadinessError(capabilities);
    if (readinessError) {
      const notReadyErr = new Error(readinessError);
      notReadyErr.isHostNotReady = true;
      notReadyErr.availability = capabilities.availability;
      throw notReadyErr;
    }

    const parsed = normalizeApps(appsPayload, rawStatus);
    return {
      backend: "vibepollo-native",
      protocolLabel: "Vibepollo Native WebRTC",
      hostName: hostProfile.name || "Vibepollo PC",
      capabilities: capabilities,
      apps: parsed.apps,
      runningAppId: parsed.runningAppId,
      sessionStatus: parsed.sessionStatus,
    };
  }

  async function getApps() {
    const [appsPayload, rawStatus] = await Promise.all([
      apiRequest("GET", "/api/apps"),
      apiRequest("GET", "/api/session/status").catch(function () { return null; }),
    ]);
    return normalizeApps(appsPayload, rawStatus);
  }

  async function fetchAppCover(app) {
    if (!app) return null;
    const keyPart = app.uuid || String(app.id || app.index);
    const cacheKey = hostProfile.id + ":" + keyPart + ":" + String(app.coverVersion || "0");
    const path = app.uuid
      ? "/api/apps/" + encodeURIComponent(app.uuid) + "/cover"
      : "/api/covers/" + encodeURIComponent(String(app.index));
    return coverCache.fetchAuthenticatedCover(cacheKey, baseUrl + path, authHeaders());
  }

  function clearSessionTimers() {
    if (localCandidateTimer !== null) {
      window.clearTimeout(localCandidateTimer);
      localCandidateTimer = null;
    }
    if (remoteCandidateTimer !== null) {
      window.clearTimeout(remoteCandidateTimer);
      remoteCandidateTimer = null;
    }
    if (receiverHintTimer !== null) {
      window.clearInterval(receiverHintTimer);
      receiverHintTimer = null;
    }
  }

  async function deleteRemoteSessionQuietly(activeId) {
    if (!activeId) return;
    try {
      const resp = await apiRequest(
        "DELETE",
        "/api/webrtc/sessions/" + encodeURIComponent(activeId)
      );
      if (resp && resp.error === "Session not found") {
        log("WebRTC session already closed on host (" + activeId + ")");
      }
    } catch (err) {
      const msg = String((err && err.message) || "");
      if (msg.toLowerCase().indexOf("session not found") === -1) {
        log("Ignoring session delete error during teardown: " + msg);
      }
    }
  }

  async function teardownLocalPeer(deleteRemote) {
    const activeId = sessionId;
    sessionId = "";
    clearSessionTimers();
    localCandidateQueue = [];
    pendingRemoteCandidates = [];
    remoteCandidateIndex = 0;
    playoutDelayActive = false;

    if (gamepadEngine) {
      gamepadEngine.stop();
      gamepadEngine = null;
    }
    if (statsMonitor) {
      statsMonitor.stop();
      statsMonitor = null;
    }
    if (inputChannel) {
      try {
        inputChannel.close();
      } catch (_err) {}
      inputChannel = null;
    }
    if (peerConnection) {
      try {
        peerConnection.close();
      } catch (_err) {}
      peerConnection = null;
    }
    if (remoteStream) {
      remoteStream.getTracks().forEach(function (t) {
        try { t.stop(); } catch (_err) {}
      });
      remoteStream = null;
    }
    if (deleteRemote && activeId) {
      await deleteRemoteSessionQuietly(activeId);
    }
  }

  async function flushLocalCandidates(gen) {
    if (gen !== sessionGeneration || !sessionId || localCandidateQueue.length === 0) {
      return;
    }
    const batch = localCandidateQueue.splice(0);
    const filtered = batch
      .filter(function (c) { return c && c.candidate; })
      .map(function (c) {
        return {
          candidate: c.candidate,
          sdpMid: c.sdpMid || "",
          sdpMLineIndex: typeof c.sdpMLineIndex === "number" ? c.sdpMLineIndex : -1,
        };
      });
    if (filtered.length === 0) return;
    try {
      await apiRequest(
        "POST",
        "/api/webrtc/sessions/" + encodeURIComponent(sessionId) + "/ice",
        { candidates: filtered }
      );
    } catch (_err) {}
  }

  function scheduleRemoteIcePoll(gen) {
    if (gen !== sessionGeneration || !sessionId || remoteCandidateTimer !== null) {
      return;
    }
    remoteCandidateTimer = window.setTimeout(async function () {
      remoteCandidateTimer = null;
      if (gen !== sessionGeneration || !sessionId) return;
      try {
        const res = await apiRequest(
          "GET",
          "/api/webrtc/sessions/" +
            encodeURIComponent(sessionId) +
            "/ice?since=" +
            String(remoteCandidateIndex)
        );
        const list = res && Array.isArray(res.candidates) ? res.candidates : [];
        for (let i = 0; i < list.length; i += 1) {
          const item = list[i];
          if (!item || !item.candidate) continue;
          if (typeof item.index === "number") {
            remoteCandidateIndex = Math.max(remoteCandidateIndex, item.index);
          }
          const iceInit = {
            candidate: item.candidate,
            sdpMid: item.sdpMid !== undefined ? item.sdpMid : null,
            sdpMLineIndex: item.sdpMLineIndex !== undefined ? item.sdpMLineIndex : null,
          };
          if (peerConnection && peerConnection.remoteDescription) {
            peerConnection.addIceCandidate(iceInit).catch(function () {});
          } else {
            pendingRemoteCandidates.push(iceInit);
          }
        }
        if (res && typeof res.next_since === "number") {
          remoteCandidateIndex = Math.max(remoteCandidateIndex, res.next_since);
        }
      } catch (_err) {}
      if (
        gen === sessionGeneration &&
        peerConnection &&
        peerConnection.iceConnectionState !== "connected" &&
        peerConnection.iceConnectionState !== "completed" &&
        peerConnection.connectionState !== "closed"
      ) {
        scheduleRemoteIcePoll(gen);
      }
    }, ICE_POLL_INTERVAL_MS);
  }

  async function waitForAnswer(activeId, gen) {
    const deadline = Date.now() + ANSWER_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (gen !== sessionGeneration) {
        throw new Error("Session start canceled.");
      }
      const res = await apiRequest(
        "GET",
        "/api/webrtc/sessions/" + encodeURIComponent(activeId) + "/answer"
      );
      if (res && res.answer_ready && res.sdp) {
        return { type: res.type || "answer", sdp: res.sdp };
      }
      if (res && res.error && res.error !== "Answer not ready") {
        throw new Error(res.error);
      }
      await delay(ANSWER_POLL_INTERVAL_MS);
    }
    throw new Error("Timed out waiting for Vibepollo WebRTC SDP answer.");
  }

  async function forceQuitActiveSession() {
    sessionGeneration += 1;
    await teardownLocalPeer(true);
    await apiRequest("POST", "/api/apps/close", {});

    const deadline = Date.now() + IDLE_WAIT_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const status = await getSessionStatus();
      if (status.activeSessions === 0 && !status.appRunning) {
        return status;
      }
      await delay(IDLE_POLL_INTERVAL_MS);
    }
    return getSessionStatus();
  }

  async function startSession(app, streamConfig, callbacks) {
    const cb = callbacks || {};
    const onStatus = typeof cb.onStatus === "function" ? cb.onStatus : function () {};
    const gen = ++sessionGeneration;
    await teardownLocalPeer(true);

    onStatus("starting", "Checking host readiness & session status…");

    // Pre-flight readiness check against cached (or fresh) Vibepollo capabilities
    if (!cachedCapabilities) {
      try {
        const freshCaps = await apiRequest("GET", "/api/webrtc/capabilities");
        if (gen !== sessionGeneration) return;
        cachedCapabilities = normalizeCapabilities(freshCaps);
      } catch (_err) {
        // Proceed if capabilities fetch failed transiently; session POST remains authoritative.
      }
    }
    const readinessError = getHostReadinessError(cachedCapabilities);
    if (readinessError) {
      const notReadyErr = new Error(readinessError);
      notReadyErr.isHostNotReady = true;
      notReadyErr.availability = cachedCapabilities ? cachedCapabilities.availability : null;
      throw notReadyErr;
    }

    // Smart resume & active-session conflict pre-check via /api/session/status + /api/apps
    let shouldResume = Boolean(streamConfig.resume || app.running);
    let precheckStatus = { activeSessions: 0, appRunning: false, appName: "", paused: false };
    try {
      const live = await getApps();
      if (gen !== sessionGeneration) return;
      precheckStatus = live.sessionStatus;
      const currentUuid = live.currentAppUuid || "";
      const liveMatch = (live.apps || []).find(function (a) {
        return a.running && (String(a.id) === String(app.id) || (a.uuid && app.uuid && a.uuid === app.uuid));
      });
      const isSameApp = Boolean(
        liveMatch ||
          (currentUuid && app.uuid && app.uuid === currentUuid) ||
          (currentUuid && String(currentUuid) === String(app.id)) ||
          (precheckStatus.appRunning && precheckStatus.appName && precheckStatus.appName === app.title)
      );
      if (isSameApp) {
        shouldResume = true;
      } else if (
        !streamConfig.forceLaunch &&
        (precheckStatus.appRunning || precheckStatus.activeSessions > 0)
      ) {
        const runningLabel = precheckStatus.appName || "another session";
        throw makeConflictError(
          precheckStatus.activeSessions > 0
            ? "Another session is already active (" + runningLabel + ")"
            : "Another application is currently running (" + runningLabel + ")",
          runningLabel,
          precheckStatus.activeSessions
        );
      }
    } catch (err) {
      if (err && err.isSessionConflict) {
        throw err;
      }
      // If status pre-check fails transiently, proceed to POST /api/webrtc/sessions
      // so the server remains the authoritative arbiter.
    }

    onStatus(
      "starting",
      shouldResume ? "Resuming " + app.title + "…" : "Creating Vibepollo WebRTC session…"
    );

    const pacingMode =
      streamConfig.videoPacingMode ||
      (streamConfig.videoPath === "smooth"
        ? "smoothness"
        : streamConfig.videoPath === "queue"
          ? "balanced"
          : "latency");
    const maxFrameAgeMs =
      pacingMode === "balanced"
        ? Math.min(250, Math.max(5, Number(streamConfig.queueLimitMs) || 30))
        : Math.max(5, Math.min(33, Math.round(1000 / Math.max(30, Number(streamConfig.fps) || 60))));

    const audioChannels =
      Number(streamConfig.audioChannels) === 6 || Number(streamConfig.audioChannels) === 8
        ? Number(streamConfig.audioChannels)
        : 2;

    // Intersect host capabilities.codecs with local WebRTC receiver capabilities
    // and enforce Tizen WebView H.264 default, HDR & <=1080p 120fps decoder guardrails.
    const probedLocal = getLocalVideoCapabilities ? getLocalVideoCapabilities() : null;
    const syncLocal = getSupportedWebRtcVideoCodecs();
    const mergedLocalCodecs = {
      h264: { supported: Boolean(syncLocal.h264), hdr: false },
      hevc: {
        supported: Boolean(syncLocal.hevc || (probedLocal && probedLocal.hevc && probedLocal.hevc.supported)),
        hdr: Boolean(probedLocal && probedLocal.hevc && probedLocal.hevc.hdr),
      },
      av1: {
        supported: Boolean(syncLocal.av1 || (probedLocal && probedLocal.av1 && probedLocal.av1.supported)),
        hdr: Boolean(probedLocal && probedLocal.av1 && probedLocal.av1.hdr),
      },
    };
    const localHdrConfirmed = Boolean(
      probedLocal &&
        ((probedLocal.hevc && probedLocal.hevc.hdr) || (probedLocal.av1 && probedLocal.av1.hdr))
    );
    const codecResolution = resolveEffectiveStreamCodec(
      streamConfig.codec || "h264",
      streamConfig.hdr,
      cachedCapabilities,
      mergedLocalCodecs,
      {
        isTizenWebView: isTizenWebView,
        localHdrConfirmed: localHdrConfirmed,
      }
    );
    if (codecResolution.fellBack) {
      log(codecResolution.fallbackReason);
    }
    const requestedCodec = codecResolution.codec;
    const effectiveHdr = codecResolution.hdr;

    const reqWidth = Number(streamConfig.width) || 1920;
    const reqHeight = Number(streamConfig.height) || 1080;
    const fpsGuard = guardTizenResolutionFps(reqWidth, reqHeight, Number(streamConfig.fps) || 60, {
      isTizen: isTizenWebView,
      maxHostFps: cachedCapabilities ? cachedCapabilities.maxFps : 120,
    });
    if (fpsGuard.capped && fpsGuard.reason) {
      log("Frame rate capped: " + fpsGuard.reason);
    }

    const maxHostBitrate = cachedCapabilities ? cachedCapabilities.maxBitrateKbps : 120000;
    const effectiveBitrateKbps = Math.min(
      Math.max(1000, Number(streamConfig.bitrateKbps) || 20000),
      maxHostBitrate
    );

    const createBody = {
      app_id: Number(app.id) || 0,
      resume: shouldResume,
      width: reqWidth,
      height: reqHeight,
      fps: fpsGuard.fps,
      codec: requestedCodec,
      bitrate_kbps: effectiveBitrateKbps,
      hdr: effectiveHdr,
      encoded: true,
      video: true,
      audio: true,
      audio_channels: audioChannels,
      audio_codec: "opus",
      host_audio: Boolean(streamConfig.playAudioOnPc),
      video_pacing_mode: pacingMode,
      video_max_frame_age_ms: maxFrameAgeMs,
    };
    if (clientUuid) {
      createBody.client_uuid = clientUuid;
    }

    async function nudgeOrphanedDisplayClose() {
      try {
        await apiRequest("POST", "/api/apps/close", {});
        log("Force-close escalation (/api/apps/close) sent during display release retry");
      } catch (closeErr) {
        const st = closeErr && (closeErr.status !== undefined ? closeErr.status : closeErr.httpStatus);
        if (st === 400 || st === 404) {
          log("Ignoring HTTP " + String(st) + " from /api/apps/close escalation (already closed)");
        } else {
          log("Non-fatal /api/apps/close escalation error: " + String((closeErr && closeErr.message) || closeErr));
        }
      }
    }

    async function createWebRtcSessionWithRetry() {
      for (let attempt = 1; attempt <= VDD_RELEASE_MAX_ATTEMPTS; attempt += 1) {
        if (gen !== sessionGeneration) return null;
        try {
          return await apiRequest("POST", "/api/webrtc/sessions", createBody);
        } catch (err) {
          const status = err && (err.status !== undefined ? err.status : err.httpStatus);
          if (err && isDisplayReleaseRetryable(status, err.message)) {
            if (attempt < VDD_RELEASE_MAX_ATTEMPTS) {
              if (attempt === 2) {
                onStatus(
                  "waiting-display",
                  "Force-closing orphaned display lock (attempt " +
                    String(attempt) +
                    "/" +
                    String(VDD_RELEASE_MAX_ATTEMPTS) +
                    ")..."
                );
                await nudgeOrphanedDisplayClose();
                if (gen !== sessionGeneration) return null;
              } else {
                const msg =
                  "Releasing previous virtual display (attempt " +
                  String(attempt) +
                  "/" +
                  String(VDD_RELEASE_MAX_ATTEMPTS) +
                  ")...";
                onStatus("waiting-display", msg);
                log(msg + " Retrying in " + String(VDD_RELEASE_RETRY_DELAY_MS) + "ms");
              }
              await delay(VDD_RELEASE_RETRY_DELAY_MS);
              if (gen !== sessionGeneration) return null;
              continue;
            }
            err.isDisplayLockError = true;
            err.serverError = err.message;
            throw err;
          }
          if (err && isSessionConflictMessage(err.message)) {
            throw makeConflictError(
              err.message,
              precheckStatus.appName || "Active RTSP / Host Session",
              Math.max(1, precheckStatus.activeSessions || 1)
            );
          }
          throw err;
        }
      }
      return null;
    }

    const created = await createWebRtcSessionWithRetry();
    if (!created) return;

    if (gen !== sessionGeneration) {
      if (created && created.session && created.session.id) {
        await deleteRemoteSessionQuietly(created.session.id);
      }
      return;
    }

    const newSessionId = created && created.session && created.session.id;
    if (!newSessionId) {
      throw new Error("Vibepollo did not return a WebRTC session ID.");
    }
    sessionId = newSessionId;
    const iceServers = Array.isArray(created.ice_servers) ? created.ice_servers : [];

    onStatus("starting-webrtc", "Negotiating WebRTC offer…");

    try {
      remoteStream = new MediaStream();
      const pc = createPeerConnectionInstance({ iceServers: iceServers });
      peerConnection = pc;

      const videoTransceiver = pc.addTransceiver("video", { direction: "recvonly" });
      pc.addTransceiver("audio", { direction: "recvonly" });

      if (typeof videoTransceiver.setCodecPreferences === "function") {
        const preferred = selectPreferredVideoCodecs(createBody.codec, createBody.hdr);
        if (preferred.length > 0) {
          try {
            videoTransceiver.setCodecPreferences(preferred);
          } catch (_err) {}
        }
      }

      const ch = pc.createDataChannel("input", {
        ordered: true,
        maxRetransmits: 0,
      });
      inputChannel = ch;
      ch.onopen = function () {
        if (gen !== sessionGeneration) return;
        log("Vibepollo input DataChannel open");
        if (gamepadEngine) {
          gamepadEngine.reannounceAll();
        }
      };
      ch.onmessage = function (event) {
        if (gen !== sessionGeneration || typeof event.data !== "string") return;
        try {
          const msg = JSON.parse(event.data);
          if (msg && msg.type === "gamepad_feedback" && gamepadEngine) {
            gamepadEngine.handleHostFeedback(msg);
          }
        } catch (_err) {}
      };

      const targetReceiverMs = pacingMode === "smoothness" ? 30 : 0;

      pc.ontrack = function (event) {
        if (gen !== sessionGeneration) return;
        if (event.track.kind === "video") {
          try {
            event.track.contentHint = "motion";
          } catch (_err) {}
          minimizeReceiverDelay(event.receiver, targetReceiverMs);
        } else if (event.track.kind === "audio") {
          minimizeReceiverDelay(event.receiver, 20);
        }
        remoteStream.getTracks().forEach(function (existing) {
          if (existing.kind === event.track.kind) {
            remoteStream.removeTrack(existing);
          }
        });
        remoteStream.addTrack(event.track);
        if (typeof cb.onRemoteStream === "function") {
          cb.onRemoteStream(remoteStream);
        }
      };

      pc.onconnectionstatechange = function () {
        if (gen !== sessionGeneration) return;
        const st = pc.connectionState;
        if (typeof cb.onConnectionState === "function") {
          cb.onConnectionState(st);
        }
        if (st === "connected") {
          onStatus("streaming", "Streaming");
        } else if (st === "failed" || st === "disconnected") {
          log("Vibepollo peer connection state: " + st);
        }
      };

      pc.onicecandidate = function (event) {
        if (gen !== sessionGeneration || !event.candidate) return;
        localCandidateQueue.push(
          typeof event.candidate.toJSON === "function"
            ? event.candidate.toJSON()
            : {
                candidate: event.candidate.candidate,
                sdpMid: event.candidate.sdpMid,
                sdpMLineIndex: event.candidate.sdpMLineIndex,
              }
        );
        if (localCandidateTimer === null) {
          localCandidateTimer = window.setTimeout(function () {
            localCandidateTimer = null;
            flushLocalCandidates(gen);
          }, ICE_FLUSH_DELAY_MS);
        }
      };

      scheduleRemoteIcePoll(gen);

      const rawOffer = await pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: true,
      });
      let offerSdp = enforceHevcMainTier(rawOffer.sdp || "");
      offerSdp = applyVideoBitrateFloor(offerSdp, createBody.bitrate_kbps, {
        width: createBody.width,
        height: createBody.height,
      });
      if (pacingMode === "smoothness") {
        offerSdp = declinePlayoutDelay(offerSdp);
      }
      await pc.setLocalDescription({ type: rawOffer.type, sdp: offerSdp });

      const offerResp = await apiRequest(
        "POST",
        "/api/webrtc/sessions/" + encodeURIComponent(sessionId) + "/offer",
        { type: rawOffer.type, sdp: offerSdp }
      );
      if (offerResp && offerResp.error && offerResp.error !== "Answer not ready") {
        throw new Error(offerResp.error);
      }
      const answerDesc =
        offerResp && offerResp.answer_ready && offerResp.sdp
          ? { type: offerResp.type || "answer", sdp: offerResp.sdp }
          : await waitForAnswer(sessionId, gen);

      if (gen !== sessionGeneration) return;

      let answerSdp = separateAudioSync(enforceHevcMainTier(answerDesc.sdp || ""));
      answerSdp = applyVideoBitrateFloor(answerSdp, createBody.bitrate_kbps, {
        width: createBody.width,
        height: createBody.height,
      });
      playoutDelayActive = hasPlayoutDelayExtension(answerSdp);
      await pc.setRemoteDescription({ type: answerDesc.type || "answer", sdp: answerSdp });

      const buffered = pendingRemoteCandidates.splice(0);
      for (let i = 0; i < buffered.length; i += 1) {
        pc.addIceCandidate(buffered[i]).catch(function () {});
      }

      receiverHintTimer = window.setInterval(function () {
        if (gen !== sessionGeneration || !peerConnection) return;
        const receivers = peerConnection.getReceivers();
        for (let i = 0; i < receivers.length; i += 1) {
          const r = receivers[i];
          if (r && r.track) {
            minimizeReceiverDelay(r, r.track.kind === "video" ? targetReceiverMs : 20);
          }
        }
      }, 1000);

      gamepadEngine = createGamepadEngine({
        mode: "vibepollo",
        profileStore: profileStore,
        getInputChannel: function () { return inputChannel; },
        getRuntimeOptions: cb.getGamepadRuntimeOptions,
        isSuspended: cb.isInputSuspended,
        onToolboxChord: cb.onToolboxChord,
        onActivity: cb.onGamepadActivity,
        onControllerChange: cb.onControllerChange,
        onStickMouseChange: cb.onStickMouseChange,
      });
      gamepadEngine.start();

      statsMonitor = createStatsMonitor(pc, {
        intervalMs: 1000,
        onStats: function (snapshot) {
          if (typeof cb.onStats === "function") {
            cb.onStats(
              Object.assign({}, snapshot, {
                transportPath: "Vibepollo Native",
                pacingMode: pacingMode,
                playoutDelayState: playoutDelayActive ? "0 ms ext" : "receiver hint",
              })
            );
          }
        },
      });
      statsMonitor.start();
    } catch (err) {
      await teardownLocalPeer(true);
      throw err;
    }
  }

  function requestKeyframe() {
    if (!inputChannel || inputChannel.readyState !== "open") {
      return false;
    }
    try {
      inputChannel.send(JSON.stringify({ type: "latency_resync" }));
      log("Requested IDR / latency_resync from Vibepollo");
      return true;
    } catch (_err) {
      return false;
    }
  }

  async function forceRestartService(onStatus) {
    const notify = typeof onStatus === "function" ? onStatus : function () {};
    sessionGeneration += 1;
    await teardownLocalPeer(true);

    notify("Closing any orphaned host app…");
    try {
      await apiRequest("POST", "/api/apps/close", {});
    } catch (closeErr) {
      const st = closeErr && (closeErr.status !== undefined ? closeErr.status : closeErr.httpStatus);
      if (st !== 400 && st !== 404 && st !== 401 && st !== 403) {
        log("Ignoring /api/apps/close error prior to restart: " + String((closeErr && closeErr.message) || closeErr));
      }
    }

    notify("Requesting Vibepollo service restart (/api/restart)…");
    try {
      await apiRequest("POST", "/api/restart", {});
    } catch (restartErr) {
      const st = restartErr && (restartErr.status !== undefined ? restartErr.status : restartErr.httpStatus);
      if (st === 401 || st === 403) {
        const permErr = new Error(
          "Your Bearer API token does not have permission for /api/restart (HTTP " +
            String(st) +
            "). Grant /api/restart and /api/apps/close scopes to this token in Vibepollo, or click Restart in :47990/troubleshooting."
        );
        permErr.status = st;
        permErr.isPermissionDenied = true;
        throw permErr;
      }
      // If Vibepollo closed the connection mid-restart, proceed to poll readiness.
      log("Vibepollo restart connection closed as expected; polling for readiness…");
    }

    csrfToken = "";
    notify("Waiting 5s for Vibepollo to restart…");
    await delay(RESTART_INITIAL_WAIT_MS);

    const deadline = Date.now() + RESTART_POLL_TIMEOUT_MS;
    while (Date.now() < deadline) {
      notify("Waiting for Vibepollo (/api/session/status) to come back online…");
      try {
        const resp = await fetch(baseUrl + "/api/session/status", {
          method: "GET",
          headers: authHeaders({ Accept: "application/json" }),
        });
        if (resp && resp.status === 200) {
          notify("Vibepollo is back online! Re-launching…");
          return true;
        }
      } catch (_err) {
        // Still restarting
      }
      await delay(RESTART_POLL_INTERVAL_MS);
    }

    throw new Error(
      "Timed out waiting for Vibepollo to return after /api/restart. Check :47990/troubleshooting on your PC."
    );
  }

  async function stopSession() {
    sessionGeneration += 1;
    await teardownLocalPeer(true);
  }

  async function stopHostApp() {
    sessionGeneration += 1;
    await teardownLocalPeer(true);
    await apiRequest("POST", "/api/apps/close", {});
  }

  async function disconnect() {
    sessionGeneration += 1;
    await teardownLocalPeer(true);
  }

  function sendKeyCombo(codes) {
    if (!gamepadEngine || typeof gamepadEngine.sendKeyCombo !== "function") {
      return false;
    }
    return gamepadEngine.sendKeyCombo(codes);
  }

  function sendText(text) {
    if (!gamepadEngine || typeof gamepadEngine.sendText !== "function") {
      return false;
    }
    return gamepadEngine.sendText(text);
  }

  return {
    backend: "vibepollo-native",
    setApiToken: setApiToken,
    getApiToken: resolveToken,
    getCapabilities: getCapabilities,
    connect: connect,
    getApps: getApps,
    getSessionStatus: getSessionStatus,
    fetchAppCover: fetchAppCover,
    startSession: startSession,
    forceQuitActiveSession: forceQuitActiveSession,
    forceRestartService: forceRestartService,
    requestKeyframe: requestKeyframe,
    sendKeyCombo: sendKeyCombo,
    sendText: sendText,
    stopSession: stopSession,
    stopHostApp: stopHostApp,
    disconnect: disconnect,
    getGamepadEngine: function () { return gamepadEngine; },
  };
}
