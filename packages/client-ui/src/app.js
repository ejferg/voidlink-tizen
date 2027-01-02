/**
 * Cynthia Shared 10-Foot Client — Main Application Controller
 * One UI TV × Cynthia Hybrid UI (Samsung Tizen, LG webOS, Web)
 *
 * Primary Transport: Native Nonary/Vibepollo WebRTC (:47990 / LAN :47991 / Vite Proxy)
 * Secondary Transport: Moonlight WS 8000 (tsoas v1 / OpenstreamCo Direct v2)
 * Strictly Chrome 79/80+ compatible for Smart TV WebViews.
 */

import "./crypto/gateway-auth.js";
import {
  HIGH_BITRATE_NIC_HINT,
  HIGH_BITRATE_NIC_THRESHOLD_KBPS,
  RESOLUTION_PRESETS,
  findNearestBitrateIndex,
  getBitrateStepsKbps,
  guardTizenResolutionFps,
  intersectVideoCodecs,
  normalizeResolutionValue,
  parseResolution,
  resolveEffectiveStreamCodec,
} from "@cynthia/core";
import {
  BACKENDS,
  createCoverCache,
  createHostStore,
  createTransport,
  loadBootstrapHostFromUrl,
  scanLanForVibepolloBridge,
} from "./transport/index.js";
import {
  getSupportedWebRtcVideoCodecs,
  probeLocalVideoCapabilities,
} from "./webrtc/index.js";
import {
  clearGamepadFocusClass,
  clonePreset,
  createGamepadProfileStore,
  createRemoteCollisionGuard,
  createUiGamepadNavigator,
  focusElementWithRing,
} from "./input/index.js";
import {
  createGamepadVisualOverlay,
  createPcToolbox,
  createPickerController,
  createQrPairModal,
  createRadialMenu,
  createRemapperModal,
  createCynthiaToolbox,
  ensureAppShellMounted,
  normalizeLegacyHomeRoute,
  partitionAppLibrary,
  resolveAppCapabilityTag,
  resolveContextualHints,
  resolveHostStatusPresentation,
  updatePickerTriggerLabel,
} from "./cynthia-ui/index.js";
import { hydrateDataIcons, renderIcon } from "./ui/icons.js";
import { createSettingsNavigator } from "./ui/settings-nav.js";
import { createDefaultPlatformAdapter } from "./platform/index.js";

const LEGACY_PREFS_KEYS = ["cynthia.tizen.prefs.v2", "cynthia.tizen.prefs.v1"];

function buildDefaultPrefs(defaultCodec) {
  return {
    resolution: "1920x1080",
    fps: 60,
    codec: defaultCodec || "h264",
    hdr: false,
    bitrateKbps: 30000,
    bitrateManual: false,
    videoPacingMode: "latency",
    queueLimitMs: 30,
    hudMode: "off", // "off" | "compact" | "detailed"
    radialMenuDelayMs: 500, // 300..1200ms
    stickDeadzonePct: 5, // 0..25%
    stickMouseSpeed: 15, // 5..40
    stickMouseCurve: "balanced", // "linear" | "balanced" | "precision"
    multiController: true,
    emulatedController: "xbox360", // "xbox360" | "dualshock4"
    streamVolume: 100, // 0..100%
    audioChannels: 2, // 2 | 6 | 8
    showGamepadOverlay: false,
    playAudioOnPc: false,
  };
}

const HOST_BACKEND_OPTIONS = [
  { value: BACKENDS.VIBEPOLLO_NATIVE, label: "Vibepollo Native WebRTC (:47990 / LAN :47991)" },
  { value: BACKENDS.WS_GATEWAY, label: "WS 8000 Gateway / Direct v2 (tsoas / OpenstreamCo)" },
];

function findOptionLabel(options, value, fallback) {
  const str = String(value);
  for (let i = 0; i < options.length; i += 1) {
    if (String(options[i].value) === str) {
      return options[i].label;
    }
  }
  return fallback || str;
}

function updateSliderTrackFill(sliderEl) {
  if (!sliderEl) return;
  const min = Number(sliderEl.min) || 0;
  const max = Number(sliderEl.max) || 100;
  const val = Number(sliderEl.value) || min;
  const pct = max > min ? Math.round(((val - min) / (max - min)) * 100) : 0;
  sliderEl.style.background =
    "linear-gradient(90deg, #A9B8FF 0%, #A9B8FF " +
    String(pct) +
    "%, #1A2140 " +
    String(pct) +
    "%, #1A2140 100%)";
}

function getQuickLaunchIconName(app) {
  const titleLower = String((app && app.title) || "").trim().toLowerCase();
  const rs = String((app && app.remoteSession) || "").trim().toLowerCase();
  if (rs === "input" || titleLower.indexOf("remote input") !== -1) return "mouse";
  if (rs === "monitor" || titleLower.indexOf("remote monitor") !== -1) return "dual-monitor";
  if (titleLower.indexOf("desktop") !== -1) return "monitor";
  if (titleLower.indexOf("playnite") !== -1) return "layers";
  return "gamepad";
}

function getAppFallbackArtwork(app) {
  const titleLower = String((app && app.title) || "").toLowerCase();
  const rs = String((app && app.remoteSession) || "").toLowerCase();

  if (rs === "input" || titleLower.indexOf("remote input") !== -1) {
    return { tag: "Remote Input", svg: renderIcon("mouse", 46) };
  }
  if (rs === "monitor" || titleLower.indexOf("remote monitor") !== -1) {
    return { tag: "Remote Monitor", svg: renderIcon("dual-monitor", 46) };
  }
  if (titleLower.indexOf("desktop") !== -1) {
    return { tag: "Windows Desktop", svg: renderIcon("monitor", 46) };
  }
  if (titleLower.indexOf("steam") !== -1) {
    return { tag: "Steam", svg: renderIcon("gamepad", 46) };
  }
  if (titleLower.indexOf("playnite") !== -1) {
    return { tag: "Playnite", svg: renderIcon("layers", 46) };
  }
  return { tag: "Game", svg: renderIcon("gamepad", 46) };
}

function firstConnectedGamepad() {
  if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") {
    return null;
  }
  try {
    const pads = navigator.getGamepads() || [];
    for (let i = 0; i < pads.length; i += 1) {
      if (pads[i] && pads[i].connected !== false) {
        return pads[i];
      }
    }
  } catch (_err) {}
  return null;
}

export function mountCynthiaApp(platformAdapter, mountOptions) {
  const adapter = createDefaultPlatformAdapter(platformAdapter || {});
  const mountOpts = mountOptions || {};

  adapter.applyEnvironmentClasses();
  ensureAppShellMounted(adapter, mountOpts.rootEl || null);

  const IS_TV_MODE = Boolean(adapter.isTvMode());
  const IS_TIZEN_TV = Boolean(adapter.isTizenWebView() || IS_TV_MODE);
  const PREFS_STORAGE_KEY = adapter.storageKeys.prefs;
  const DEFAULT_PREFS = buildDefaultPrefs(adapter.getDefaultCodec());

  adapter.registerHardwareKeys();
  hydrateDataIcons(document);

  const storage = adapter.getStorage();
  const hostStore = createHostStore(storage, {
    storageKey: adapter.storageKeys.hosts,
  });
  const coverCache = createCoverCache({
    dbName: adapter.storageKeys.coverCacheDb,
  });
  const profileStore = createGamepadProfileStore(storage, {
    storageKey: adapter.storageKeys.gamepadProfiles,
  });

  // Subscribe to TV pointer visibility toggles (e.g., LG Magic Remote cursorStateChange)
  // so pointer mode and D-pad focus rings never fight.
  if (typeof adapter.onCursorStateChange === "function") {
    adapter.onCursorStateChange(function (cursorVisible) {
      if (typeof document !== "undefined" && document.documentElement) {
        document.documentElement.classList.toggle("is-pointer-active", Boolean(cursorVisible));
      }
      if (cursorVisible) {
        clearGamepadFocusClass();
      }
    });
  }

  // DOM References
  const videoEl = document.getElementById("video");
  const homeScreen = document.getElementById("home-screen");
  const homeDashboardScreen = document.getElementById("home-dashboard-screen");
  const settingsScreen = document.getElementById("settings-screen");
  const launchingScreen = document.getElementById("launching-screen");
  const streamingScreen = document.getElementById("streaming-screen");

  const topTitle = document.getElementById("top-title");
  const topBrandPill = document.getElementById("top-brand-pill");
  const topBackButton = document.getElementById("top-back-button");
  const topBackLabel = document.getElementById("top-back-label");
  const homeHostPill = document.getElementById("home-host-pill");
  const homeHostName = document.getElementById("home-host-name");
  const homeHostDot = document.getElementById("home-host-dot");
  const homeHostSubtitle = document.getElementById("home-host-subtitle");
  const homeHostChevron = document.getElementById("home-host-chevron");
  const homeNoHostPill = document.getElementById("home-no-host-pill");
  const topAddHostBtn = document.getElementById("top-add-host-btn");
  const topRefreshBtn = document.getElementById("top-refresh-btn");
  const settingsButton = document.getElementById("settings-button");
  const controlHintsEl = document.getElementById("control-hints");

  const watchdogBanner = document.getElementById("watchdog-banner");
  const watchdogBannerMsg = document.getElementById("watchdog-banner-msg");
  const watchdogRetryBtn = document.getElementById("watchdog-retry-btn");
  const homeEmptyState = document.getElementById("home-empty-state");
  const emptyAddHostBtn = document.getElementById("empty-add-host-btn");
  const homeNoAppsState = document.getElementById("home-no-apps-state");
  const homeNoAppsTitle = document.getElementById("home-no-apps-title");
  const homeNoAppsMsg = document.getElementById("home-no-apps-msg");
  const emptyRefreshAppsBtn = document.getElementById("empty-refresh-apps-btn");
  const emptyHostMenuBtn = document.getElementById("empty-host-menu-btn");
  const homeUtilitiesShelf = document.getElementById("home-utilities-shelf");
  const homeAdaptiveLibrary = document.getElementById("home-adaptive-library");
  const quickLaunchStrip = document.getElementById("quick-launch-strip");
  const gamesPosterGrid = document.getElementById("games-poster-grid");
  const toastRegion = document.getElementById("toast-region");
  const playbackPrompt = document.getElementById("playback-prompt");

  const launchingHeading = document.getElementById("launching-heading");
  const launchingApp = document.getElementById("launching-app");
  const launchingStatus = document.getElementById("launching-status");

  const hudStats = document.getElementById("hud-stats");
  const hudCompact = document.getElementById("hud-compact");
  const hudDetailed = document.getElementById("hud-detailed");
  const hudCodec = document.getElementById("hud-codec");
  const hudBitrate = document.getElementById("hud-bitrate");
  const hudRtt = document.getElementById("hud-rtt");
  const hudFps = document.getElementById("hud-fps");
  const hudLoss = document.getElementById("hud-loss");
  const hudDecode = document.getElementById("hud-decode");
  const hudPacing = document.getElementById("hud-pacing");
  const stickMouseBadge = document.getElementById("stick-mouse-badge");

  const quickDrawerEl = document.getElementById("quick-settings-drawer");
  const radialMenuEl = document.getElementById("radial-menu");
  const pcToolboxEl = document.getElementById("pc-toolbox-modal");
  const softKbModal = document.getElementById("soft-keyboard-dialog");
  const softKbInput = document.getElementById("soft-kb-input");
  const softKbCancel = document.getElementById("soft-kb-cancel");
  const softKbEnter = document.getElementById("soft-kb-enter");
  const softKbSend = document.getElementById("soft-kb-send");

  const remapperModalEl = document.getElementById("remapper-dialog");
  const pickerPopoverEl = document.getElementById("picker-popover");
  const gamepadOverlayEl = document.getElementById("gamepad-visual-overlay");

  const gamepadOverlay = createGamepadVisualOverlay(gamepadOverlayEl, {
    profileStore: profileStore,
  });

  // One UI Main Settings controls
  const fpsGuardHint = document.getElementById("fps-guard-hint");
  const codecCapabilityCaption = document.getElementById("codec-capability-caption");
  const bitrateSlider = document.getElementById("bitrate-slider");
  const bitrateSliderVal = document.getElementById("bitrate-slider-val");
  const bitrateNicHint = document.getElementById("bitrate-nic-hint");
  const hdrCapabilitySub = document.getElementById("hdr-capability-sub");
  const queueLimitSlider = document.getElementById("queue-limit-slider");
  const queueLimitSliderVal = document.getElementById("queue-limit-slider-val");
  const radialDelaySlider = document.getElementById("radial-delay-slider");
  const radialDelayVal = document.getElementById("radial-delay-val");
  const stickDeadzoneSlider = document.getElementById("stick-deadzone-slider");
  const stickDeadzoneVal = document.getElementById("stick-deadzone-val");
  const stickMouseSpeedSlider = document.getElementById("stick-mouse-speed-slider");
  const stickMouseSpeedVal = document.getElementById("stick-mouse-speed-val");
  const streamVolumeSlider = document.getElementById("stream-volume-slider");
  const streamVolumeVal = document.getElementById("stream-volume-val");
  const hdrSwitch = document.getElementById("hdr-switch");
  const multiControllerSwitch = document.getElementById("multi-controller-switch");
  const swapAbxySwitch = document.getElementById("swap-abxy-switch");
  const gamepadOverlaySwitch = document.getElementById("gamepad-overlay-switch");
  const hostAudioSwitch = document.getElementById("host-audio-switch");
  const openRemapperSettingsBtn = document.getElementById("open-remapper-settings-btn");
  const controllerProfilesRow = document.getElementById("controller-profiles-row");

  const connHostName = document.getElementById("connection-gateway-name");
  const connHostAddr = document.getElementById("connection-gateway-address");
  const connBackend = document.getElementById("connection-sunshine-state");
  const connWebrtc = document.getElementById("connection-webrtc-state");
  const inputControllerName = document.getElementById("input-controller-name");
  const inputControllerSub = document.getElementById("input-controller-sub");

  // Switch Gaming PC & Host Menu Modals
  const switchHostModal = document.getElementById("switch-host-dialog");
  const switchHostCloseBtn = document.getElementById("switch-host-close-btn");
  const switchHostList = document.getElementById("switch-host-list");
  const switchHostAddBtn = document.getElementById("switch-host-add-btn");

  const hostMenuModal = document.getElementById("host-menu-dialog");
  const hostMenuTitle = document.getElementById("host-menu-title");
  const hostMenuSubtitle = document.getElementById("host-menu-subtitle");
  const hostMenuCloseBtn = document.getElementById("host-menu-close-btn");
  const hostMenuEditBtn = document.getElementById("host-menu-edit-btn");
  const hostMenuRepairBtn = document.getElementById("host-menu-repair-btn");
  const hostMenuWakeBtn = document.getElementById("host-menu-wake-btn");
  const hostMenuWakeSub = document.getElementById("host-menu-wake-sub");
  const hostMenuRemoveBtn = document.getElementById("host-menu-remove-btn");

  // Host Editor Modal
  const hostModal = document.getElementById("host-editor-dialog");
  const hostModalHeading = document.getElementById("host-editor-heading");
  const hostEditorCloseBtn = document.getElementById("host-editor-close-btn");
  const hostBackendSegment = document.getElementById("host-backend-segment");
  const hostNameInput = document.getElementById("host-name-input");
  const hostUrlGroup = document.getElementById("host-url-group");
  const hostUrlInput = document.getElementById("host-url-input");
  const hostScanLanBtn = document.getElementById("host-scan-lan-btn");
  const hostPairQrBtn = document.getElementById("host-pair-qr-btn");
  const hostScanStatus = document.getElementById("host-scan-status");
  const hostTokenGroup = document.getElementById("host-token-group");
  const hostTokenInput = document.getElementById("host-token-input");
  const hostClearTokenBtn = document.getElementById("host-clear-token-btn");
  const hostTokenSavedNote = document.getElementById("host-token-saved-note");
  const hostMacInput = document.getElementById("host-mac-input");
  const hostWsGroup = document.getElementById("host-ws-group");
  const hostWsIpInput = document.getElementById("host-ws-ip-input");
  const hostWsPortInput = document.getElementById("host-ws-port-input");
  const hostModalError = document.getElementById("host-editor-error");
  const hostModalCancel = document.getElementById("host-editor-cancel");
  const hostModalSave = document.getElementById("host-editor-save");

  // Conflict Modal
  const conflictModal = document.getElementById("session-conflict-dialog");
  const conflictSummary = document.getElementById("conflict-summary");
  const conflictServerError = document.getElementById("conflict-server-error");
  const conflictCancelBtn = document.getElementById("conflict-cancel-btn");
  const conflictForceBtn = document.getElementById("conflict-force-btn");

  // Virtual Display Capture Locked Modal
  const displayLockModal = document.getElementById("display-lock-dialog");
  const displayLockSummary = document.getElementById("display-lock-summary");
  const displayLockError = document.getElementById("display-lock-error");
  const displayLockPermNote = document.getElementById("display-lock-perm-note");
  const displayLockCancelBtn = document.getElementById("display-lock-cancel-btn");
  const displayLockRestartBtn = document.getElementById("display-lock-restart-btn");

  // Pair Modals (WS Gateway + RFC 8628 LAN Bridge QR/PIN)
  const pairModal = document.getElementById("gateway-pair-dialog");
  const pairPinDisplay = document.getElementById("pair-pin-display");
  const pairModalCancel = document.getElementById("gateway-pair-cancel");
  const bridgePairModalEl = document.getElementById("bridge-pair-dialog");

  // Exit Confirmation Modal (Root Home Back / B)
  const exitAppModal = document.getElementById("exit-app-dialog");
  const exitAppCancelBtn = document.getElementById("exit-app-cancel-btn");
  const exitAppConfirmBtn = document.getElementById("exit-app-confirm-btn");

  // State
  let prefs = loadPrefs();
  let currentView = "home"; // "home" | "settings"
  let activeSettingsCategory = "video";
  let activeHost = null;
  let activeTransport = null;
  let activeConnectionInfo = null;
  let activeApps = [];
  let cachedQuickCards = [];
  let cachedPosterCards = [];
  let cachedSwitchHostRows = [];
  let activeStreamApp = null;
  let lastControllerReadout = "__init__";
  let lastSwapAbxyState = null;
  let pendingConflictApp = null;
  let pendingDisplayLockApp = null;
  let isStreaming = false;
  let isLaunching = false;
  let stickMouseActive = false;
  let remapperCaptureActive = false;
  let editingHostId = null;
  let editingHostExistingToken = "";
  let editingTokenCleared = false;
  let lanScanGeneration = 0;
  let lanScanRunning = false;
  let hostEditorBackend = BACKENDS.VIBEPOLLO_NATIVE;
  let manualTokenFallbackUrl = "";
  let activeHostMenuId = null;
  let hostStatusById = {};
  let connectGeneration = 0;
  let initialAppsAutoFocused = false;
  let lastInnerBackAt = 0;
  let exitModalReturnFocus = null;
  let switchHostReturnFocus = null;
  let hostMenuReturnFocus = null;
  let hostMenuOpenedFromSwitch = false;
  let hostEditorReturnFocus = null;

  const picker = createPickerController(pickerPopoverEl);

  function loadPrefs() {
    try {
      let src = storage ? storage.getItem(PREFS_STORAGE_KEY) : null;
      if (!src && storage) {
        for (let i = 0; i < LEGACY_PREFS_KEYS.length; i += 1) {
          const legacyVal = storage.getItem(LEGACY_PREFS_KEYS[i]);
          if (legacyVal) {
            src = legacyVal;
            break;
          }
        }
      }
      if (src) {
        const parsed = JSON.parse(src);
        const merged = Object.assign({}, DEFAULT_PREFS, parsed);
        merged.resolution = normalizeResolutionValue(merged.resolution);
        if (!parsed.hudMode && parsed.showHud === true) {
          merged.hudMode = "detailed";
        }
        if (typeof parsed.bitrateManual !== "boolean") {
          const preset = RESOLUTION_PRESETS[merged.resolution];
          const savedBitrate = Number(parsed.bitrateKbps);
          merged.bitrateManual = Boolean(
            isFinite(savedBitrate) &&
              savedBitrate > 0 &&
              preset &&
              savedBitrate !== preset.recommendedBitrateKbps &&
              savedBitrate !== DEFAULT_PREFS.bitrateKbps
          );
        }
        return merged;
      }
    } catch (_err) {}
    return Object.assign({}, DEFAULT_PREFS);
  }

  function savePrefs() {
    try {
      if (storage) {
        storage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
      }
    } catch (_err) {}
  }

  function showToast(title, message, isError) {
    if (!toastRegion) return;
    const toast = document.createElement("div");
    toast.className = "toast" + (isError ? " is-error" : "");
    toast.innerHTML =
      '<div class="toast-content"><strong class="toast-title"></strong><span class="toast-message"></span></div>';
    toast.querySelector(".toast-title").textContent = title;
    toast.querySelector(".toast-message").textContent = message || "";
    toastRegion.appendChild(toast);
    window.setTimeout(function () {
      if (toast.parentNode) toast.parentNode.removeChild(toast);
    }, 4200);
  }

  function setStatusMessage(_text, _isError) {
    // Status updates are surfaced via the unified Host Pill subtitle, empty state, and toast pills.
  }

  function hasRunningHostApp() {
    return activeApps.some(function (a) {
      return Boolean(a && a.running);
    });
  }

  function resolveActiveHostRecord() {
    const hosts = hostStore.list();
    if (hosts.length === 0) {
      activeHost = null;
      return null;
    }
    const wantedId =
      (activeHost && activeHost.id) || hostStore.getSelectedHostId() || hosts[0].id;
    const match =
      hosts.find(function (h) {
        return h.id === wantedId;
      }) || hosts[0];
    activeHost = match;
    hostStore.setSelectedHostId(match.id);
    return match;
  }

  function syncBackgroundModalTrap() {
    const trapped = isOverlayOpen();
    if (homeScreen) {
      homeScreen.setAttribute("aria-hidden", trapped ? "true" : "false");
      if ("inert" in homeScreen) {
        homeScreen.inert = trapped;
      }
    }
  }

  function isOverlayOpen() {
    return (
      picker.isOpen() ||
      radialMenu.isOpen() ||
      quickDrawer.isOpen() ||
      pcToolbox.isOpen() ||
      !softKbModal.hidden ||
      remapperModal.isOpen() ||
      qrPairModal.isOpen() ||
      !hostModal.hidden ||
      Boolean(hostMenuModal && !hostMenuModal.hidden) ||
      Boolean(switchHostModal && !switchHostModal.hidden) ||
      !displayLockModal.hidden ||
      !conflictModal.hidden ||
      !pairModal.hidden ||
      Boolean(exitAppModal && !exitAppModal.hidden)
    );
  }

  function activeProfileLabel() {
    const pad = firstConnectedGamepad();
    const prof = profileStore.getProfile(pad ? pad.id : "default");
    if (!prof || !prof.preset) return "Standard / Xbox";
    if (prof.preset === "razer-wolverine-24g") return "Razer 2.4GHz";
    if (prof.preset === "playstation") return "PlayStation";
    if (prof.preset === "nintendo") return "Nintendo Swap";
    if (prof.preset === "custom") return "Custom Remap";
    return "Standard / Xbox";
  }

  function normalizeTypedBridgeUrl(raw) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return "";
    if (trimmed.indexOf("/") === 0 || /^https?:\/\//i.test(trimmed)) {
      return trimmed.replace(/\/+$/, "");
    }
    // Allow typing a bare LAN IPv4 (e.g. "10.0.0.15" or "10.0.0.15:47991")
    if (/^\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?$/.test(trimmed)) {
      return trimmed.indexOf(":") !== -1
        ? "http://" + trimmed
        : "http://" + trimmed + ":47991";
    }
    return trimmed;
  }

  const qrPairModal = createQrPairModal({
    rootEl: bridgePairModalEl,
    platform: adapter,
    isTizen: IS_TIZEN_TV,
    onApproved: function (result) {
      const displayName =
        (hostNameInput && hostNameInput.value.trim()) ||
        (result && result.hostName) ||
        "Vibepollo PC";
      const baseUrl =
        (result && result.baseUrl) || normalizeTypedBridgeUrl(hostUrlInput ? hostUrlInput.value : "");
      const saved = hostStore.upsert({
        id: editingHostId || undefined,
        backend: BACKENDS.VIBEPOLLO_NATIVE,
        name: displayName,
        baseUrl: baseUrl,
        apiToken: result.token,
        macAddress: hostMacInput ? hostMacInput.value.trim() : "",
      });
      if (saved) {
        activeHost = saved;
        hostStore.setSelectedHostId(saved.id);
      }
      closeHostEditor(false);
      closeHostMenuModal(false);
      closeSwitchHostModal(false);
      showToast("Host Paired", saved.name + " paired and saved!", false);
      initialAppsAutoFocused = false;
      renderHomeHeader();
      renderHomeContent();
      if (saved) {
        connectToHost(saved, { autoFocusApps: true });
      }
    },
    onManualFallback: function (reason) {
      manualTokenFallbackUrl = normalizeTypedBridgeUrl(hostUrlInput ? hostUrlInput.value : "");
      if (reason && hostScanStatus) {
        hostScanStatus.textContent = reason;
        hostScanStatus.hidden = false;
      }
      if (reason) {
        showToast("Manual Token Entry", reason, false);
      }
      syncBackgroundModalTrap();
      updateControlHints();
      if (!hostModal.hidden && hostTokenInput) {
        focusElementWithRing(hostTokenInput);
      }
    },
    onCancel: function () {
      syncBackgroundModalTrap();
      updateControlHints();
      if (!hostModal.hidden) {
        focusElementWithRing(hostPairQrBtn || hostTokenInput || hostModalCancel);
      } else {
        focusInitialForView(currentView);
      }
    },
  });

  function openExitModal() {
    if (!exitAppModal || !exitAppModal.hidden) return;
    exitModalReturnFocus = document.activeElement;
    exitAppModal.hidden = false;
    syncBackgroundModalTrap();
    updateControlHints();
    focusElementWithRing(exitAppCancelBtn);
  }

  function closeExitModal() {
    if (!exitAppModal || exitAppModal.hidden) return;
    exitAppModal.hidden = true;
    syncBackgroundModalTrap();
    const restore = exitModalReturnFocus;
    exitModalReturnFocus = null;
    if (restore && typeof restore.focus === "function" && document.body.contains(restore) && !restore.hidden) {
      focusElementWithRing(restore);
    } else {
      focusInitialForView(currentView);
    }
    updateControlHints();
  }

  function confirmExitApp() {
    try {
      if (adapter.exitApp()) {
        return;
      }
    } catch (_err) {}

    closeExitModal();
    try {
      if (typeof window !== "undefined" && typeof window.close === "function") {
        window.close();
      }
    } catch (_err) {}
    showToast("Exit Cynthia", "Close this browser tab to exit on desktop.", false);
  }

  const remoteGuard = createRemoteCollisionGuard({
    isStreaming: function () {
      return isStreaming && !isOverlayOpen();
    },
    isBackKeyEvent: function (ev) {
      return adapter.isBackKeyEvent(ev);
    },
    registerHardwareKeys: function () {
      // Hardware keys are already registered by adapter.registerHardwareKeys() at boot.
    },
  });
  remoteGuard.install();

  const remapperModal = createRemapperModal({
    rootEl: remapperModalEl,
    profileStore: profileStore,
    picker: picker,
    onClose: function () {
      syncBackgroundModalTrap();
      updateControlHints();
      const pad = firstConnectedGamepad();
      const prof = profileStore.getProfile(pad ? pad.id : "default");
      if (prof && typeof prof.innerDeadzone === "number" && isFinite(prof.innerDeadzone)) {
        prefs.stickDeadzonePct = Math.min(25, Math.max(0, Math.round(prof.innerDeadzone * 100)));
        savePrefs();
      }
      syncSettingsUi();
      quickDrawer.updateState({ profileLabel: activeProfileLabel() });
      pcToolbox.updateState({ profileLabel: activeProfileLabel() });
      if (quickDrawer.isOpen()) {
        focusElementWithRing(quickDrawerEl.querySelector("#qd-profile-btn"));
      } else if (currentView === "settings" && !isStreaming) {
        if (controllerProfilesRow) {
          settingsNav.focusRowControl(controllerProfilesRow, openRemapperSettingsBtn);
        } else {
          focusElementWithRing(openRemapperSettingsBtn);
        }
      }
    },
    onCaptureStateChange: function (capturing) {
      remapperCaptureActive = capturing;
    },
  });

  function toggleStickMouseAction() {
    const ge = activeTransport && activeTransport.getGamepadEngine && activeTransport.getGamepadEngine();
    if (!ge) return;
    const next = ge.toggleStickMouseMode();
    stickMouseActive = next;
    stickMouseBadge.hidden = !next;
    radialMenu.updateState({ stickMouse: next });
    showToast("Stick-Mouse", next ? "Enabled (A=Left, B=Right, D-Pad=Scroll)" : "Disabled", false);
  }

  function applyStreamVolume() {
    const vol = Math.min(100, Math.max(0, Number(prefs.streamVolume) || 0));
    try {
      videoEl.volume = vol / 100;
    } catch (_err) {}
  }

  function applyHudVisibility() {
    const mode = prefs.hudMode || "off";
    const active = isStreaming && mode !== "off";
    hudStats.hidden = !active;
    if (hudCompact) hudCompact.hidden = !(active && mode === "compact");
    if (hudDetailed) hudDetailed.hidden = !(active && mode === "detailed");
  }

  function toggleHudAction() {
    if (prefs.hudMode === "off") prefs.hudMode = "compact";
    else if (prefs.hudMode === "compact") prefs.hudMode = "detailed";
    else prefs.hudMode = "off";
    savePrefs();
    applyHudVisibility();
    const isOn = prefs.hudMode !== "off";
    quickDrawer.updateState({ showHud: isOn });
    pcToolbox.updateState({ showHud: isOn });
    radialMenu.updateState({ showHud: isOn });
    syncSettingsUi();
    showToast(
      "Telemetry HUD",
      prefs.hudMode === "compact" ? "Compact" : prefs.hudMode === "detailed" ? "Detailed" : "Off",
      false
    );
  }

  function toggleAudioMuteAction() {
    videoEl.muted = !videoEl.muted;
    quickDrawer.updateState({ audioMuted: Boolean(videoEl.muted) });
    showToast("Stream Audio", videoEl.muted ? "Muted" : "Unmuted", false);
  }

  function requestIdrAction() {
    if (activeTransport && activeTransport.requestKeyframe && activeTransport.requestKeyframe()) {
      showToast("Instant IDR", "Requested keyframe / latency resync.", false);
    } else {
      showToast("IDR unavailable", "Current backend does not support client IDR requests.", true);
    }
  }

  function openSoftKeyboard() {
    if (!isStreaming) return;
    softKbInput.value = "";
    softKbModal.hidden = false;
    focusElementWithRing(softKbInput);
  }

  function closeSoftKeyboard() {
    softKbModal.hidden = true;
  }

  const radialMenu = createRadialMenu({
    rootEl: radialMenuEl,
    onActivity: function () {
      remoteGuard.markGamepadActivity();
    },
    onAction: function (actionId) {
      // Hub Radial Menu actions
      if (actionId === "hub-settings") {
        setView("settings", false);
      } else if (actionId === "hub-profiles") {
        remapperModal.open();
      } else if (actionId === "hub-refresh") {
        refreshCurrentHubView();
      } else if (actionId === "hub-add-host") {
        openHostEditor(null, topAddHostBtn);
      }
      // In-Stream Radial Menu actions
      else if (actionId === "quick-settings") {
        openQuickDrawer();
      } else if (actionId === "pc-toolbox") {
        openPcToolbox();
      } else if (actionId === "mouse") {
        toggleStickMouseAction();
      } else if (actionId === "disconnect") {
        stopStream(false);
      } else if (actionId === "quit") {
        stopStream(true);
      }
    },
  });

  const quickDrawer = createCynthiaToolbox({
    rootEl: quickDrawerEl,
    onRequestIdr: function () {
      requestIdrAction();
    },
    onToggleHud: function () {
      toggleHudAction();
    },
    onToggleMute: function () {
      toggleAudioMuteAction();
    },
    onOpenRemapper: function () {
      remapperModal.open();
    },
    onApplyReconnect: function (newCfg) {
      prefs.bitrateKbps = Number(newCfg.bitrateKbps) || prefs.bitrateKbps;
      prefs.videoPacingMode = newCfg.videoPacingMode || prefs.videoPacingMode;
      savePrefs();
      syncSettingsUi();
      quickDrawer.close();
      if (activeStreamApp) {
        const target = Object.assign({}, activeStreamApp, { running: true });
        showToast(
          "Reconnecting",
          "Applying " + String(Math.round(prefs.bitrateKbps / 1000)) + " Mbps • " + prefs.videoPacingMode + "…",
          false
        );
        launchApp(target, { resume: true, forceLaunch: true });
      }
    },
  });

  const pcToolbox = createPcToolbox({
    rootEl: pcToolboxEl,
    onSwitchProfile: function () {
      remapperModal.open();
    },
    onOpenSoftKeyboard: function () {
      openSoftKeyboard();
    },
    onToggleHud: function () {
      toggleHudAction();
    },
    onQuitApp: function () {
      stopStream(true);
    },
    onSendShortcut: function (shortcut) {
      if (activeTransport && typeof activeTransport.sendKeyCombo === "function") {
        const ok = activeTransport.sendKeyCombo(shortcut.codes);
        showToast(
          ok ? "Shortcut Sent" : "Shortcut Failed",
          ok ? shortcut.title + " (" + shortcut.badge + ")" : "DataChannel not open.",
          !ok
        );
      } else {
        showToast("Shortcut Unavailable", "Keyboard shortcuts require Vibepollo Native WebRTC.", true);
      }
    },
  });

  function openHubRadialMenu() {
    if (isStreaming || isLaunching || isOverlayOpen()) return;
    radialMenu.open({
      mode: "hub",
      appTitle: activeHost ? activeHost.name : adapter.appName,
    });
  }

  function openStreamRadialMenu() {
    if (!isStreaming) return;
    radialMenu.open({
      mode: "stream",
      stickMouse: stickMouseActive,
      showHud: prefs.hudMode !== "off",
      appTitle: activeStreamApp ? activeStreamApp.title : "Stream",
    });
  }

  function openQuickDrawer() {
    if (!isStreaming) return;
    const caps = activeConnectionInfo && activeConnectionInfo.capabilities;
    const maxBitrate =
      caps && Array.isArray(caps.bitratesKbps) && caps.bitratesKbps.length > 0
        ? caps.bitratesKbps[caps.bitratesKbps.length - 1]
        : 120000;
    quickDrawer.open(
      {
        bitrateKbps: prefs.bitrateKbps,
        videoPacingMode: prefs.videoPacingMode,
      },
      {
        showHud: prefs.hudMode !== "off",
        audioMuted: Boolean(videoEl.muted),
        profileLabel: activeProfileLabel(),
        appTitle: activeStreamApp ? activeStreamApp.title : "Stream",
        transportLabel:
          (activeConnectionInfo && activeConnectionInfo.protocolLabel) || "Vibepollo Native",
        maxBitrateKbps: maxBitrate,
        bitratesKbps: caps && Array.isArray(caps.bitratesKbps) ? caps.bitratesKbps : null,
      }
    );
  }

  function openPcToolbox() {
    if (!isStreaming) return;
    pcToolbox.open({
      showHud: prefs.hudMode !== "off",
      profileLabel: activeProfileLabel(),
      appTitle: activeStreamApp ? activeStreamApp.title : "Stream",
    });
  }

  function getActiveModalKind() {
    if (
      switchHostModal &&
      !switchHostModal.hidden &&
      (!hostMenuModal || hostMenuModal.hidden) &&
      hostModal.hidden &&
      !qrPairModal.isOpen() &&
      (!exitAppModal || exitAppModal.hidden)
    ) {
      return "switch-host";
    }
    if (isOverlayOpen()) {
      return "other";
    }
    return null;
  }

  function resolveHomeFocusContext(el) {
    const target = el || (typeof document !== "undefined" ? document.activeElement : null);
    if (target && homeHostPill && (target === homeHostPill || homeHostPill.contains(target))) {
      return { focusZone: "host-pill", focusedAppRunning: false };
    }
    const appEl =
      target && target.closest
        ? target.closest(".app-card, .quick-launch-card")
        : null;
    if (appEl) {
      const appId = appEl.getAttribute("data-app-id");
      const found = activeApps.find(function (a) {
        return String(a.id) === String(appId);
      });
      return {
        focusZone: "app-card",
        focusedAppRunning: Boolean(found && found.running),
      };
    }
    return { focusZone: "header-action", focusedAppRunning: false };
  }

  function updateControlHints(focusedEl) {
    if (!controlHintsEl) return;
    if (isStreaming) {
      controlHintsEl.hidden = true;
      return;
    }

    const focusCtx = resolveHomeFocusContext(focusedEl);
    const hints = resolveContextualHints({
      isStreaming: isStreaming,
      isLaunching: isLaunching,
      view: currentView,
      activeModal: getActiveModalKind(),
      focusZone: focusCtx.focusZone,
      focusedAppRunning: focusCtx.focusedAppRunning,
      hasRunningApp: hasRunningHostApp(),
      hostCount: hostStore.list().length,
    });

    if (!hints || hints.length === 0) {
      controlHintsEl.hidden = true;
      return;
    }

    controlHintsEl.hidden = false;
    let html = "";
    for (let i = 0; i < hints.length; i += 1) {
      html +=
        '<span class="hint-chip"><kbd>' +
        String(hints[i].key) +
        "</kbd><span>" +
        String(hints[i].label) +
        "</span></span>";
    }
    controlHintsEl.innerHTML = html;
  }

  function handleBackAction() {
    if (exitAppModal && !exitAppModal.hidden) {
      lastInnerBackAt = Date.now();
      closeExitModal();
      return;
    }
    if (picker.isOpen()) {
      lastInnerBackAt = Date.now();
      picker.close(true);
      syncBackgroundModalTrap();
      updateControlHints();
      return;
    }
    if (!softKbModal.hidden) {
      lastInnerBackAt = Date.now();
      closeSoftKeyboard();
      syncBackgroundModalTrap();
      updateControlHints();
      return;
    }
    if (remapperModal.isOpen()) {
      lastInnerBackAt = Date.now();
      remapperModal.close();
      syncBackgroundModalTrap();
      updateControlHints();
      return;
    }
    if (pcToolbox.isOpen()) {
      lastInnerBackAt = Date.now();
      pcToolbox.close();
      syncBackgroundModalTrap();
      updateControlHints();
      return;
    }
    if (quickDrawer.isOpen()) {
      lastInnerBackAt = Date.now();
      quickDrawer.close();
      syncBackgroundModalTrap();
      updateControlHints();
      return;
    }
    if (radialMenu.isOpen()) {
      lastInnerBackAt = Date.now();
      radialMenu.goBack();
      syncBackgroundModalTrap();
      updateControlHints();
      return;
    }
    if (!displayLockModal.hidden) {
      lastInnerBackAt = Date.now();
      closeDisplayLockModal();
      return;
    }
    if (!conflictModal.hidden) {
      lastInnerBackAt = Date.now();
      closeConflictModal();
      return;
    }
    if (qrPairModal.isOpen()) {
      lastInnerBackAt = Date.now();
      qrPairModal.close(true);
      syncBackgroundModalTrap();
      updateControlHints();
      return;
    }
    if (!hostModal.hidden) {
      lastInnerBackAt = Date.now();
      closeHostEditor(true);
      return;
    }
    if (hostMenuModal && !hostMenuModal.hidden) {
      lastInnerBackAt = Date.now();
      closeHostMenuModal(true);
      return;
    }
    if (switchHostModal && !switchHostModal.hidden) {
      lastInnerBackAt = Date.now();
      closeSwitchHostModal(true);
      return;
    }
    if (!pairModal.hidden) {
      lastInnerBackAt = Date.now();
      pairModal.hidden = true;
      syncBackgroundModalTrap();
      updateControlHints();
      focusInitialForView(currentView);
      return;
    }
    if (isLaunching) {
      lastInnerBackAt = Date.now();
      cancelLaunch();
      return;
    }
    if (isStreaming) {
      lastInnerBackAt = Date.now();
      openStreamRadialMenu();
      return;
    }
    if (currentView === "settings") {
      lastInnerBackAt = Date.now();
      if (settingsNav.handleBack()) {
        return;
      }
      setView("home", false);
      return;
    }
    if (currentView === "home") {
      // Root unified Home: never navigate back to a non-existent Hosts page.
      // Guard against bounced/held Back or Gamepad B right after closing an inner view/modal.
      if (Date.now() - lastInnerBackAt < 260) {
        return;
      }
      openExitModal();
    }
  }

  function handleGamepadX(activeEl) {
    if (isStreaming || isLaunching || isOverlayOpen()) return;
    if (currentView !== "home") return;
    const focusCtx = resolveHomeFocusContext(activeEl);
    if (focusCtx.focusZone === "app-card") {
      const running = activeApps.find(function (a) {
        return Boolean(a && a.running);
      });
      if (!running) {
        return;
      }
      quitRunningAppFromGrid(running);
      return;
    }
    refreshCurrentHubView();
  }

  function handleGamepadY(activeEl) {
    if (isStreaming || isLaunching) return;

    // Inside Switch Gaming PC modal: Y opens Host Menu for the focused host row
    if (
      switchHostModal &&
      !switchHostModal.hidden &&
      (!hostMenuModal || hostMenuModal.hidden) &&
      hostModal.hidden &&
      !qrPairModal.isOpen()
    ) {
      const targetEl = activeEl || document.activeElement;
      const hostNode =
        targetEl && targetEl.closest ? targetEl.closest("[data-host-id]") : null;
      const hostId = hostNode ? hostNode.getAttribute("data-host-id") : activeHost && activeHost.id;
      const host = hostId ? hostStore.find(hostId) : null;
      if (host) {
        openHostMenuModal(host, targetEl || homeHostPill, true);
      }
      return;
    }

    if (isOverlayOpen() || currentView !== "home") return;
    const target = resolveActiveHostRecord();
    if (target) {
      openHostMenuModal(target, activeEl || homeHostPill, false);
    }
  }

  const supportedCodecs = getSupportedWebRtcVideoCodecs();
  let probedLocalCapabilities = null;
  let pendingWatchdogRetry = null;

  function getMergedLocalCodecs() {
    return {
      h264: { supported: Boolean(supportedCodecs.h264), hdr: false },
      hevc: {
        supported: Boolean(
          supportedCodecs.hevc ||
            (probedLocalCapabilities && probedLocalCapabilities.hevc && probedLocalCapabilities.hevc.supported)
        ),
        hdr: Boolean(
          probedLocalCapabilities && probedLocalCapabilities.hevc && probedLocalCapabilities.hevc.hdr
        ),
      },
      av1: {
        supported: Boolean(
          supportedCodecs.av1 ||
            (probedLocalCapabilities && probedLocalCapabilities.av1 && probedLocalCapabilities.av1.supported)
        ),
        hdr: Boolean(
          probedLocalCapabilities && probedLocalCapabilities.av1 && probedLocalCapabilities.av1.hdr
        ),
      },
    };
  }

  function isLocalHdrConfirmed() {
    return Boolean(
      probedLocalCapabilities &&
        ((probedLocalCapabilities.hevc && probedLocalCapabilities.hevc.hdr) ||
          (probedLocalCapabilities.av1 && probedLocalCapabilities.av1.hdr))
    );
  }

  function getActiveHostCapabilities() {
    if (activeTransport && typeof activeTransport.getCapabilities === "function") {
      const cached = activeTransport.getCapabilities();
      if (cached) return cached;
    }
    return (activeConnectionInfo && activeConnectionInfo.capabilities) || null;
  }

  function getActiveBitrateSteps() {
    return getBitrateStepsKbps(getActiveHostCapabilities());
  }

  function getMaxHostFpsForResolution(hostCaps, width, height) {
    if (hostCaps && Array.isArray(hostCaps.videoModes) && hostCaps.videoModes.length > 0) {
      const mode = hostCaps.videoModes.find(function (m) {
        return Number(m.width) === Number(width) && Number(m.height) === Number(height);
      });
      if (mode && Array.isArray(mode.frameRates) && mode.frameRates.length > 0) {
        let highest = 0;
        for (let i = 0; i < mode.frameRates.length; i += 1) {
          if (mode.frameRates[i] > highest) highest = mode.frameRates[i];
        }
        if (highest > 0) return highest;
      }
    }
    if (hostCaps && hostCaps.limits && typeof hostCaps.limits.maxFps === "number") {
      return hostCaps.limits.maxFps;
    }
    if (hostCaps && typeof hostCaps.maxFps === "number") {
      return hostCaps.maxFps;
    }
    return 120;
  }

  function hideWatchdogBanner() {
    pendingWatchdogRetry = null;
    if (watchdogBanner) {
      watchdogBanner.hidden = true;
    }
  }

  function showWatchdogBanner(host, mode, message) {
    pendingWatchdogRetry = { host: host, mode: mode || "connect" };
    if (watchdogBannerMsg) {
      watchdogBannerMsg.textContent =
        message ||
        "Gaming PC is awake (Cynthia Bridge online), waiting for Vibepollo (:47990) service…";
    }
    if (watchdogBanner) {
      watchdogBanner.hidden = false;
    }
    setStatusMessage("", false);
    if (watchdogRetryBtn) {
      focusElementWithRing(watchdogRetryBtn);
    }
  }

  function applyDynamicCapabilitiesToSettings() {
    const hostCaps = getActiveHostCapabilities();
    const mergedLocal = getMergedLocalCodecs();
    const localHdr = isLocalHdrConfirmed();

    // 1. Codec intersection + auto-heal saved prefs
    const codecRes = resolveEffectiveStreamCodec(
      prefs.codec,
      prefs.hdr,
      hostCaps,
      mergedLocal,
      {
        isTizenWebView: IS_TIZEN_TV,
        localHdrConfirmed: localHdr,
      }
    );
    let prefsChanged = false;
    if (prefs.codec !== codecRes.codec) {
      prefs.codec = codecRes.codec;
      prefsChanged = true;
    }
    if (prefs.hdr && !codecRes.hdr) {
      prefs.hdr = false;
      prefsChanged = true;
    }

    const intersection = codecRes.intersection;
    const codecGroup = settingsScreen.querySelector('.oneui-segment[data-segment="codec"]');
    const disabledCaptions = [];
    if (codecGroup) {
      const btns = codecGroup.querySelectorAll(".oneui-seg-btn");
      for (let i = 0; i < btns.length; i += 1) {
        const btn = btns[i];
        const val = btn.getAttribute("data-value");
        const entry = intersection.byCodec[val];
        const supported = entry ? entry.supported : true;
        btn.disabled = !supported;
        btn.setAttribute("aria-disabled", supported ? "false" : "true");
        btn.classList.toggle("is-unsupported", !supported);
        const baseLabel = val === "h264" ? "H.264" : val === "hevc" ? "HEVC" : "AV1";
        btn.innerHTML = supported
          ? baseLabel
          : baseLabel + '<span class="seg-na-badge">N/A</span>';
        if (!supported && entry && entry.caption) {
          disabledCaptions.push(baseLabel + ": " + entry.caption);
        }
      }
    }
    if (codecCapabilityCaption) {
      if (disabledCaptions.length > 0) {
        codecCapabilityCaption.textContent = disabledCaptions.join(" · ");
        codecCapabilityCaption.hidden = false;
      } else {
        codecCapabilityCaption.textContent = "";
        codecCapabilityCaption.hidden = true;
      }
    }

    // 2. Experimental 120 FPS availability & Tizen <=1080p hardware decoder guard
    const dims = parseResolution(prefs.resolution);
    const maxHostFps = getMaxHostFpsForResolution(hostCaps, dims.width, dims.height);
    const fpsGuard = guardTizenResolutionFps(dims.width, dims.height, prefs.fps, {
      isTizen: IS_TIZEN_TV,
      maxHostFps: maxHostFps,
    });
    if (fpsGuard.capped && prefs.fps !== fpsGuard.fps) {
      prefs.fps = fpsGuard.fps;
      prefsChanged = true;
    }

    const fpsGroup = settingsScreen.querySelector('.oneui-segment[data-segment="fps"]');
    if (fpsGroup) {
      const fpsBtns = fpsGroup.querySelectorAll(".oneui-seg-btn");
      for (let i = 0; i < fpsBtns.length; i += 1) {
        const btn = fpsBtns[i];
        const valNum = Number(btn.getAttribute("data-value")) || 60;
        const allowed = valNum === 120 ? fpsGuard.allow120Fps : valNum <= fpsGuard.maxAllowedFps;
        btn.disabled = !allowed;
        btn.setAttribute("aria-disabled", allowed ? "false" : "true");
        btn.classList.toggle("is-unsupported", !allowed);
        btn.innerHTML = allowed
          ? String(valNum)
          : String(valNum) + '<span class="seg-na-badge">N/A</span>';
      }
    }
    if (fpsGuardHint) {
      if (fpsGuard.reason) {
        fpsGuardHint.textContent = fpsGuard.reason;
        fpsGuardHint.hidden = false;
      } else {
        fpsGuardHint.textContent = "";
        fpsGuardHint.hidden = true;
      }
    }

    // 3. Bitrate ceiling clamping against host capabilities.bitratesKbps
    const steps = getBitrateStepsKbps(hostCaps);
    const maxStepKbps = steps[steps.length - 1] || 120000;
    if (prefs.bitrateKbps > maxStepKbps) {
      prefs.bitrateKbps = maxStepKbps;
      prefsChanged = true;
    }

    // 4. HDR availability readout for active codec
    const activeCodecEntry = intersection.byCodec[prefs.codec];
    const hdrAllowed = Boolean(activeCodecEntry && activeCodecEntry.hdrSupported);
    if (hdrSwitch) {
      hdrSwitch.disabled = !hdrAllowed;
      hdrSwitch.setAttribute("aria-disabled", hdrAllowed ? "false" : "true");
    }
    if (hdrCapabilitySub) {
      hdrCapabilitySub.textContent = hdrAllowed
        ? "10-bit PQ HDR output supported by host & TV"
        : IS_TIZEN_TV
          ? adapter.isTizenWebView()
            ? "10-bit PQ HDR disabled (requires host & Tizen WebView 10-bit confirmation)"
            : "10-bit PQ HDR disabled (requires host & TV WebView 10-bit confirmation)"
          : "10-bit PQ HDR unavailable for " + String(prefs.codec || "h264").toUpperCase();
    }

    if (prefsChanged) {
      savePrefs();
    }
  }

  // Probe local WebRTC 10-bit/HDR capabilities asynchronously without blocking boot.
  probeLocalVideoCapabilities()
    .then(function (probed) {
      probedLocalCapabilities = probed;
      applyDynamicCapabilitiesToSettings();
      if (currentView === "settings") {
        syncSettingsUi();
      }
    })
    .catch(function () {});

  function computeAppsGridColumns() {
    const w = typeof window !== "undefined" ? window.innerWidth : 1920;
    if (w <= 900) return 3;
    if (w <= 1180) return 4;
    return 5;
  }

  function getVisibleHomeHeaderButtons() {
    const list = [];
    if (homeHostPill && !homeHostPill.hidden) list.push(homeHostPill);
    if (topAddHostBtn && !topAddHostBtn.hidden) list.push(topAddHostBtn);
    if (topRefreshBtn && !topRefreshBtn.hidden) list.push(topRefreshBtn);
    if (settingsButton && !settingsButton.hidden) list.push(settingsButton);
    return list;
  }

  function getFirstHomeContentTarget() {
    if (watchdogBanner && !watchdogBanner.hidden && watchdogRetryBtn) {
      return watchdogRetryBtn;
    }
    if (cachedQuickCards.length > 0) {
      return cachedQuickCards[0];
    }
    if (cachedPosterCards.length > 0) {
      return cachedPosterCards[0];
    }
    if (homeEmptyState && !homeEmptyState.hidden && emptyAddHostBtn) {
      return emptyAddHostBtn;
    }
    if (homeNoAppsState && !homeNoAppsState.hidden && emptyRefreshAppsBtn) {
      return emptyRefreshAppsBtn;
    }
    return null;
  }

  function headerTargetForColumn(colIdx) {
    const hasHostPill = Boolean(homeHostPill && !homeHostPill.hidden);
    if (colIdx <= 1) {
      return hasHostPill ? homeHostPill : topAddHostBtn;
    }
    if (colIdx === 2) return topAddHostBtn;
    if (colIdx === 3) return topRefreshBtn;
    return settingsButton;
  }

  function handleModalDirection(direction) {
    if (isStreaming || isLaunching) return false;

    // 1. Host Menu modal (explicit vertical chain including top-right Close pill)
    if (
      hostMenuModal &&
      !hostMenuModal.hidden &&
      hostModal.hidden &&
      !qrPairModal.isOpen() &&
      !picker.isOpen()
    ) {
      const chain = [
        hostMenuCloseBtn,
        hostMenuEditBtn,
        hostMenuRepairBtn,
        hostMenuWakeBtn,
        hostMenuRemoveBtn,
      ].filter(Boolean);
      const idx = chain.indexOf(document.activeElement);
      if (direction === "left" || direction === "right") {
        return true;
      }
      if (idx < 0) {
        focusElementWithRing(chain[1] || chain[0]);
        return true;
      }
      if (direction === "up") {
        const prev = chain[Math.max(0, idx - 1)];
        if (prev) {
          if (prev === hostMenuCloseBtn) {
            const panel = hostMenuModal.querySelector(".modal-panel");
            if (panel) panel.scrollTop = 0;
          }
          focusElementWithRing(prev);
        }
        return true;
      }
      if (direction === "down") {
        const next = chain[Math.min(chain.length - 1, idx + 1)];
        if (next) focusElementWithRing(next);
        return true;
      }
      return true;
    }

    // 2. Switch Gaming PC modal (Close <-> [Main Row <-> Trailing ⋯] <-> + Add Gaming PC)
    if (
      switchHostModal &&
      !switchHostModal.hidden &&
      (!hostMenuModal || hostMenuModal.hidden) &&
      hostModal.hidden &&
      !qrPairModal.isOpen() &&
      !picker.isOpen()
    ) {
      const active = document.activeElement;
      const rows = cachedSwitchHostRows;
      if (active === switchHostCloseBtn) {
        if (direction === "down") {
          focusElementWithRing((rows[0] && rows[0].rowBtn) || switchHostAddBtn);
        }
        return true;
      }
      if (active === switchHostAddBtn) {
        if (direction === "up") {
          focusElementWithRing(
            (rows.length > 0 && rows[rows.length - 1].rowBtn) || switchHostCloseBtn
          );
        }
        return true;
      }
      for (let i = 0; i < rows.length; i += 1) {
        if (active === rows[i].rowBtn) {
          if (direction === "right") {
            focusElementWithRing(rows[i].moreBtn);
          } else if (direction === "up") {
            if (i === 0) {
              const panel = switchHostModal.querySelector(".modal-panel");
              if (panel) panel.scrollTop = 0;
              focusElementWithRing(switchHostCloseBtn);
            } else {
              focusElementWithRing(rows[i - 1].rowBtn);
            }
          } else if (direction === "down") {
            if (i < rows.length - 1) {
              focusElementWithRing(rows[i + 1].rowBtn);
            } else {
              focusElementWithRing(switchHostAddBtn);
            }
          }
          return true;
        }
        if (active === rows[i].moreBtn) {
          if (direction === "left") {
            focusElementWithRing(rows[i].rowBtn);
          } else if (direction === "up") {
            if (i === 0) {
              const panel = switchHostModal.querySelector(".modal-panel");
              if (panel) panel.scrollTop = 0;
              focusElementWithRing(switchHostCloseBtn);
            } else {
              focusElementWithRing(rows[i - 1].moreBtn);
            }
          } else if (direction === "down") {
            if (i < rows.length - 1) {
              focusElementWithRing(rows[i + 1].moreBtn);
            } else {
              focusElementWithRing(switchHostAddBtn);
            }
          }
          return true;
        }
      }
      focusElementWithRing((rows[0] && rows[0].rowBtn) || switchHostCloseBtn);
      return true;
    }

    // 3. Host Editor modal: guarantee DPAD_UP from top row reaches Close without clipping
    if (!hostModal.hidden && !qrPairModal.isOpen() && !picker.isOpen()) {
      const active = document.activeElement;
      const backendBtns = hostBackendSegment
        ? Array.prototype.slice.call(hostBackendSegment.querySelectorAll("[data-host-backend]"))
        : [];
      if (active === hostEditorCloseBtn) {
        if (direction === "down") {
          focusElementWithRing(backendBtns[0] || hostNameInput);
          return true;
        }
        if (direction === "up" || direction === "left" || direction === "right") {
          return true;
        }
      }
      if (direction === "up" && backendBtns.indexOf(active) !== -1 && hostEditorCloseBtn) {
        const panel = hostModal.querySelector(".modal-panel");
        if (panel) panel.scrollTop = 0;
        focusElementWithRing(hostEditorCloseBtn);
        return true;
      }
    }

    return false;
  }

  function handleHomeDirection(direction) {
    if (handleModalDirection(direction)) {
      return true;
    }
    if (currentView !== "home" || isStreaming || isLaunching || isOverlayOpen()) {
      return false;
    }

    const active = document.activeElement;
    const headerBtns = getVisibleHomeHeaderButtons();
    const headerIdx = headerBtns.indexOf(active);

    // 1. Top Header Bar
    if (headerIdx !== -1) {
      if (direction === "left") {
        if (headerIdx > 0) focusElementWithRing(headerBtns[headerIdx - 1]);
        return true;
      }
      if (direction === "right") {
        if (headerIdx < headerBtns.length - 1) focusElementWithRing(headerBtns[headerIdx + 1]);
        return true;
      }
      if (direction === "down") {
        const firstContent = getFirstHomeContentTarget();
        if (firstContent) focusElementWithRing(firstContent);
        return true;
      }
      return true;
    }

    // 2. Watchdog Retry Banner
    if (watchdogRetryBtn && active === watchdogRetryBtn) {
      if (direction === "up") {
        focusElementWithRing(headerBtns[0] || topRefreshBtn);
        return true;
      }
      if (direction === "down") {
        const below = cachedQuickCards[0] || cachedPosterCards[0] || (homeNoAppsState && !homeNoAppsState.hidden ? emptyRefreshAppsBtn : null);
        if (below) focusElementWithRing(below);
        return true;
      }
      return true;
    }

    // 3. Empty / No-Apps States
    if (active === emptyAddHostBtn) {
      if (direction === "up") {
        focusElementWithRing(topAddHostBtn || headerBtns[0]);
      }
      return true;
    }
    if (active === emptyRefreshAppsBtn || active === emptyHostMenuBtn) {
      if (direction === "up") {
        focusElementWithRing(homeHostPill && !homeHostPill.hidden ? homeHostPill : topRefreshBtn);
        return true;
      }
      if (direction === "right" && active === emptyRefreshAppsBtn && emptyHostMenuBtn) {
        focusElementWithRing(emptyHostMenuBtn);
        return true;
      }
      if (direction === "left" && active === emptyHostMenuBtn && emptyRefreshAppsBtn) {
        focusElementWithRing(emptyRefreshAppsBtn);
        return true;
      }
      return true;
    }

    // 4. Quick-Launch Horizontal Utility Strip (when synced games exist)
    const quickIdx = cachedQuickCards.indexOf(active);
    if (quickIdx !== -1) {
      if (direction === "left") {
        if (quickIdx > 0) focusElementWithRing(cachedQuickCards[quickIdx - 1]);
        return true;
      }
      if (direction === "right") {
        if (quickIdx < cachedQuickCards.length - 1) focusElementWithRing(cachedQuickCards[quickIdx + 1]);
        return true;
      }
      if (direction === "up") {
        if (homeDashboardScreen) homeDashboardScreen.scrollTop = 0;
        const target = headerTargetForColumn(quickIdx);
        if (target && !target.hidden) focusElementWithRing(target);
        return true;
      }
      if (direction === "down") {
        if (cachedPosterCards.length > 0) {
          const cols = computeAppsGridColumns();
          const targetIdx = Math.min(quickIdx, cols - 1, cachedPosterCards.length - 1);
          focusElementWithRing(cachedPosterCards[targetIdx]);
        }
        return true;
      }
      return true;
    }

    // 5. Poster Grid (either Utilities-Only Shelf or Synced Games Grid)
    const posterIdx = cachedPosterCards.indexOf(active);
    if (posterIdx !== -1) {
      const cols = computeAppsGridColumns();
      const col = posterIdx % cols;
      if (direction === "left") {
        if (col > 0) focusElementWithRing(cachedPosterCards[posterIdx - 1]);
        return true;
      }
      if (direction === "right") {
        if (posterIdx + 1 < cachedPosterCards.length && (posterIdx + 1) % cols !== 0) {
          focusElementWithRing(cachedPosterCards[posterIdx + 1]);
        }
        return true;
      }
      if (direction === "up") {
        if (posterIdx - cols >= 0) {
          focusElementWithRing(cachedPosterCards[posterIdx - cols]);
          return true;
        }
        if (cachedQuickCards.length > 0) {
          const qTarget = cachedQuickCards[Math.min(col, cachedQuickCards.length - 1)];
          if (qTarget) focusElementWithRing(qTarget);
          return true;
        }
        if (homeDashboardScreen) homeDashboardScreen.scrollTop = 0;
        const topTarget = headerTargetForColumn(col);
        if (topTarget && !topTarget.hidden) focusElementWithRing(topTarget);
        return true;
      }
      if (direction === "down") {
        if (posterIdx + cols < cachedPosterCards.length) {
          focusElementWithRing(cachedPosterCards[posterIdx + cols]);
        } else {
          const currentRowStart = posterIdx - col;
          const nextRowStart = currentRowStart + cols;
          if (nextRowStart < cachedPosterCards.length) {
            focusElementWithRing(cachedPosterCards[cachedPosterCards.length - 1]);
          }
        }
        return true;
      }
      return true;
    }

    // Fallback when focus is unanchored on Home
    const fallback = getFirstHomeContentTarget() || headerBtns[0];
    if (fallback) {
      focusElementWithRing(fallback);
      return true;
    }
    return false;
  }

  function refreshConnectedControllerReadout(padOverride) {
    const pad = padOverride !== undefined ? padOverride : firstConnectedGamepad();
    const label = pad && pad.id ? pad.id : "Not connected";
    if (label !== lastControllerReadout) {
      lastControllerReadout = label;
      if (inputControllerName) {
        inputControllerName.textContent = label;
      }
      if (inputControllerSub) {
        inputControllerSub.textContent =
          pad && pad.id
            ? "Active Gamepad API device"
            : "Press any button on your controller to wake Gamepad API";
      }
      quickDrawer.updateState({ profileLabel: activeProfileLabel() });
      pcToolbox.updateState({ profileLabel: activeProfileLabel() });
    }
    if (swapAbxySwitch) {
      const prof = profileStore.getProfile(pad ? pad.id : "default");
      const isSwapped = Boolean(
        prof &&
          (prof.preset === "nintendo" ||
            (prof.buttonMap && prof.buttonMap.A === 1 && prof.buttonMap.B === 0))
      );
      if (isSwapped !== lastSwapAbxyState) {
        lastSwapAbxyState = isSwapped;
        swapAbxySwitch.setAttribute("aria-checked", isSwapped ? "true" : "false");
      }
    }
  }

  const settingsNav = createSettingsNavigator({
    settingsScreen: settingsScreen,
    topBackButton: topBackButton,
    isSettingsActive: function () {
      return currentView === "settings" && !isStreaming && !isLaunching && !isOverlayOpen();
    },
    onCategoryChanged: function (tabId) {
      activeSettingsCategory = tabId;
      if (tabId === "input") {
        refreshConnectedControllerReadout();
      }
    },
    onRowFocusChange: function (rowEl) {
      if (currentView === "settings") {
        updateControlHints(rowEl);
      }
    },
    onRefreshController: function () {
      const pad = firstConnectedGamepad();
      refreshConnectedControllerReadout(pad);
      showToast(
        "Controller Status",
        pad ? pad.id : "No controller detected — press any button on your gamepad.",
        false
      );
    },
  });

  const uiGamepadNav = createUiGamepadNavigator({
    isUiActive: function () {
      if (radialMenu.isOpen()) return false;
      if (isStreaming) {
        return (
          quickDrawer.isOpen() ||
          pcToolbox.isOpen() ||
          !softKbModal.hidden ||
          remapperModal.isOpen() ||
          picker.isOpen()
        );
      }
      return true;
    },
    isCaptureMode: function () {
      return remapperCaptureActive;
    },
    onDirection: function (dir) {
      if (settingsNav.handleDirection(dir)) return true;
      return handleHomeDirection(dir);
    },
    onConfirm: function (activeEl) {
      return settingsNav.handleConfirm(activeEl);
    },
    onBack: handleBackAction,
    onX: handleGamepadX,
    onY: handleGamepadY,
    onRT: function () {},
    onFocusChange: function (targetEl) {
      updateControlHints(targetEl);
    },
    onGamepadChange: function (pad) {
      refreshConnectedControllerReadout(pad);
    },
    onActivity: function () {
      remoteGuard.markGamepadActivity();
    },
  });
  uiGamepadNav.start();

  function setView(nextView, streaming) {
    currentView = nextView === "settings" ? "settings" : "home";
    isStreaming = Boolean(streaming);
    radialMenu.close();
    quickDrawer.close();
    pcToolbox.close();
    closeSoftKeyboard();
    qrPairModal.close(false);
    if (exitAppModal) {
      exitAppModal.hidden = true;
    }
    if (document.documentElement) {
      document.documentElement.classList.toggle("is-streaming", isStreaming);
    }

    homeScreen.hidden = isStreaming || isLaunching;
    streamingScreen.hidden = !isStreaming;
    videoEl.hidden = !isStreaming;
    gamepadOverlay.setEnabled(prefs.showGamepadOverlay);
    gamepadOverlay.setStreaming(isStreaming);

    if (homeDashboardScreen) {
      homeDashboardScreen.hidden = currentView !== "home";
    }
    settingsScreen.hidden = currentView !== "settings";

    renderHomeHeader();
    if (currentView === "home") {
      renderHomeContent();
    } else if (currentView === "settings") {
      syncSettingsUi();
    }

    syncBackgroundModalTrap();
    updateControlHints();

    if (isStreaming) {
      applyHudVisibility();
      stickMouseBadge.hidden = !stickMouseActive;
    } else {
      applyHudVisibility();
      stickMouseBadge.hidden = true;
      stickMouseActive = false;
      playbackPrompt.hidden = true;
      focusInitialForView(currentView);
    }
  }

  function focusInitialForView(view) {
    if (view === "settings") {
      settingsNav.selectCategory(activeSettingsCategory || "video", "tab");
      updateControlHints();
      return;
    }
    const target =
      getFirstHomeContentTarget() ||
      (homeHostPill && !homeHostPill.hidden ? homeHostPill : null) ||
      topAddHostBtn ||
      settingsButton;
    if (target) {
      focusElementWithRing(target);
      updateControlHints(target);
    }
  }

  function renderHomeHeader() {
    const hosts = hostStore.list();
    const isSettings = currentView === "settings";

    if (topBackButton) topBackButton.hidden = !isSettings;
    if (topBrandPill) topBrandPill.hidden = !isSettings;
    if (isSettings) {
      if (topBackLabel) topBackLabel.textContent = "Home";
      if (topTitle) topTitle.textContent = "Settings";
      if (homeHostPill) homeHostPill.hidden = true;
      if (homeNoHostPill) homeNoHostPill.hidden = true;
      if (topAddHostBtn) topAddHostBtn.hidden = true;
      if (topRefreshBtn) topRefreshBtn.hidden = true;
      if (settingsButton) settingsButton.hidden = true;
      return;
    }

    if (topAddHostBtn) {
      topAddHostBtn.hidden = false;
      // Adaptive + Add Host CTA: filled Iris when 0 hosts, subtle dark satin once paired
      topAddHostBtn.classList.toggle("oneui-pill-accent", hosts.length === 0);
    }
    if (topRefreshBtn) topRefreshBtn.hidden = false;
    if (settingsButton) settingsButton.hidden = false;

    const current = resolveActiveHostRecord();
    if (!current || hosts.length === 0) {
      if (homeHostPill) homeHostPill.hidden = true;
      if (homeNoHostPill) homeNoHostPill.hidden = false;
      return;
    }

    if (homeNoHostPill) homeNoHostPill.hidden = true;
    if (homeHostPill) {
      homeHostPill.hidden = false;
      const hasMulti = hosts.length > 1;
      homeHostPill.classList.toggle("has-multiple", hasMulti);
      homeHostPill.setAttribute(
        "aria-label",
        hasMulti ? "Switch gaming PC: " + current.name : "Host menu for " + current.name
      );
      if (homeHostChevron) {
        homeHostChevron.hidden = !hasMulti;
      }
      if (homeHostName) {
        homeHostName.textContent = current.name;
      }
      const pres = resolveHostStatusPresentation(current, hostStatusById[current.id]);
      if (homeHostDot) {
        homeHostDot.className = "host-pill-dot is-" + pres.tone;
      }
      if (homeHostSubtitle) {
        homeHostSubtitle.textContent = pres.subtitle;
      }
    }
  }

  function renderSwitchHostModalList() {
    if (!switchHostList) return;
    const hosts = hostStore.list();
    const current = resolveActiveHostRecord();
    const selectedId = current ? current.id : "";
    switchHostList.innerHTML = "";
    cachedSwitchHostRows = [];

    hosts.forEach(function (host) {
      const isSelected = host.id === selectedId;
      const pres = resolveHostStatusPresentation(host, hostStatusById[host.id]);
      const addrLabel =
        host.backend === BACKENDS.VIBEPOLLO_NATIVE
          ? host.baseUrl
          : "ws://" + host.host + ":" + String(host.port || 8000);

      const wrap = document.createElement("div");
      wrap.className = "switch-host-row-wrap";
      wrap.setAttribute("role", "listitem");

      const rowBtn = document.createElement("button");
      rowBtn.type = "button";
      rowBtn.className = "switch-host-row focusable" + (isSelected ? " is-active-host" : "");
      rowBtn.setAttribute("data-host-id", host.id);
      rowBtn.innerHTML =
        '<span class="switch-host-badge" aria-hidden="true">' +
        renderIcon("monitor", 18) +
        "</span>" +
        '<span class="switch-host-copy">' +
        '<span class="switch-host-title-line">' +
        '<span class="switch-host-name"></span>' +
        (isSelected ? '<span class="switch-host-active-badge">Active</span>' : "") +
        "</span>" +
        '<span class="switch-host-sub-line">' +
        '<span class="host-pill-dot is-' +
        pres.tone +
        '" aria-hidden="true"></span>' +
        '<span class="switch-host-subtitle"></span>' +
        "</span>" +
        "</span>";

      rowBtn.querySelector(".switch-host-name").textContent = host.name;
      rowBtn.querySelector(".switch-host-subtitle").textContent =
        pres.subtitle + " • " + addrLabel;

      rowBtn.addEventListener("click", function () {
        closeSwitchHostModal(false);
        selectAndConnectHost(host);
      });

      const moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "switch-host-more-btn focusable";
      moreBtn.setAttribute("data-host-id", host.id);
      moreBtn.setAttribute("aria-label", "Host Menu for " + host.name);
      moreBtn.innerHTML = renderIcon("more-horizontal", 18);
      moreBtn.addEventListener("click", function () {
        openHostMenuModal(host, moreBtn, true);
      });

      wrap.appendChild(rowBtn);
      wrap.appendChild(moreBtn);
      switchHostList.appendChild(wrap);
      cachedSwitchHostRows.push({ hostId: host.id, rowBtn: rowBtn, moreBtn: moreBtn });
    });
  }

  function openSwitchHostModal(triggerEl) {
    const hosts = hostStore.list();
    if (!switchHostModal || hosts.length === 0) return;
    switchHostReturnFocus = triggerEl || document.activeElement || homeHostPill;
    renderSwitchHostModalList();
    switchHostModal.hidden = false;
    syncBackgroundModalTrap();
    updateControlHints();

    const current = resolveActiveHostRecord();
    const match = cachedSwitchHostRows.find(function (r) {
      return current && r.hostId === current.id;
    });
    focusElementWithRing((match && match.rowBtn) || (cachedSwitchHostRows[0] && cachedSwitchHostRows[0].rowBtn) || switchHostCloseBtn);
  }

  function closeSwitchHostModal(shouldRestoreFocus) {
    if (!switchHostModal || switchHostModal.hidden) return;
    switchHostModal.hidden = true;
    const restore = switchHostReturnFocus;
    switchHostReturnFocus = null;
    syncBackgroundModalTrap();
    if (shouldRestoreFocus !== false) {
      if (restore && typeof restore.focus === "function" && document.body.contains(restore) && !restore.hidden) {
        focusElementWithRing(restore);
      } else {
        focusInitialForView(currentView);
      }
    }
    updateControlHints();
  }

  function openHostMenuModal(host, triggerEl, fromSwitchModal) {
    const fresh = (host && hostStore.find(host.id)) || host;
    if (!hostMenuModal || !fresh) return;
    activeHostMenuId = fresh.id;
    hostMenuReturnFocus = triggerEl || document.activeElement || homeHostPill;
    hostMenuOpenedFromSwitch = Boolean(fromSwitchModal);

    const pres = resolveHostStatusPresentation(fresh, hostStatusById[fresh.id]);
    const addrLabel =
      fresh.backend === BACKENDS.VIBEPOLLO_NATIVE
        ? fresh.baseUrl
        : "ws://" + fresh.host + ":" + String(fresh.port || 8000);

    if (hostMenuTitle) hostMenuTitle.textContent = fresh.name;
    if (hostMenuSubtitle) hostMenuSubtitle.textContent = addrLabel + " • " + pres.subtitle;
    if (hostMenuWakeSub) {
      hostMenuWakeSub.textContent = fresh.macAddress
        ? "Send Wake-on-LAN magic packet to " + fresh.macAddress
        : "Send Wake-on-LAN packet (configure MAC in Edit Host first)";
    }

    hostMenuModal.hidden = false;
    syncBackgroundModalTrap();
    updateControlHints();
    focusElementWithRing(hostMenuEditBtn || hostMenuCloseBtn);
  }

  function closeHostMenuModal(shouldRestoreFocus) {
    if (!hostMenuModal || hostMenuModal.hidden) return;
    hostMenuModal.hidden = true;
    const restore = hostMenuReturnFocus;
    const fromSwitch = hostMenuOpenedFromSwitch;
    hostMenuReturnFocus = null;
    hostMenuOpenedFromSwitch = false;
    syncBackgroundModalTrap();
    if (shouldRestoreFocus !== false) {
      if (fromSwitch && switchHostModal && !switchHostModal.hidden) {
        renderSwitchHostModalList();
        const match = cachedSwitchHostRows.find(function (r) {
          return r.hostId === activeHostMenuId;
        });
        focusElementWithRing((match && match.moreBtn) || (cachedSwitchHostRows[0] && cachedSwitchHostRows[0].rowBtn) || switchHostCloseBtn);
      } else if (restore && typeof restore.focus === "function" && document.body.contains(restore) && !restore.hidden) {
        focusElementWithRing(restore);
      } else {
        focusInitialForView(currentView);
      }
    }
    updateControlHints();
  }

  async function triggerWakeHost(host) {
    if (!host) return;
    const mac = String(host.macAddress || "").trim();
    if (!mac) {
      showToast("Wake PC", "Configure a Wake-on-LAN MAC address in Edit Host first.", false);
      return;
    }
    if (host.backend === BACKENDS.VIBEPOLLO_NATIVE && host.baseUrl) {
      try {
        const res = await fetch(host.baseUrl.replace(/\/+$/, "") + "/vibepollo-bridge/wol", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ macAddress: mac }),
        });
        if (res && res.ok) {
          showToast("Wake PC", "Wake-on-LAN packet sent to " + mac + ".", false);
          return;
        }
      } catch (_err) {}
    }
    showToast("Wake PC", "Wake-on-LAN requested for " + host.name + " (" + mac + ").", false);
  }

  function handleRePairHost(host) {
    if (!host) return;
    if (host.backend === BACKENDS.VIBEPOLLO_NATIVE) {
      const updated = hostStore.upsert(
        Object.assign({}, host, { apiToken: "" }),
        { clearToken: true }
      );
      hostStatusById[host.id] = { state: "auth-needed" };
      if (activeHost && activeHost.id === host.id) {
        activeHost = updated;
        if (activeTransport && typeof activeTransport.setApiToken === "function") {
          activeTransport.setApiToken("");
        }
      }
      renderHomeHeader();
      closeHostMenuModal(false);
      closeSwitchHostModal(false);
      const looksLikeBridge =
        /:47991\b/.test(host.baseUrl || "") || host.baseUrl === "/vibepollo-api";
      if (looksLikeBridge) {
        editingHostId = host.id;
        qrPairModal.open(host.baseUrl, host.name);
        syncBackgroundModalTrap();
        updateControlHints();
      } else {
        openHostEditor(updated, homeHostPill);
      }
      showToast("Re-Pair Host", "Cleared saved credentials for " + host.name + ".", false);
      return;
    }

    // WS Gateway: clear paired clientId / clientSecret and reconnect to trigger PIN pairing
    const resetWs = hostStore.upsert(
      Object.assign({}, host, { clientId: "", clientSecret: "" }),
      { clearToken: true }
    );
    hostStatusById[host.id] = { state: "auth-needed" };
    closeHostMenuModal(false);
    closeSwitchHostModal(false);
    if (resetWs) {
      selectAndConnectHost(resetWs);
    }
  }

  function handleRemoveHost(host) {
    if (!host) return;
    const wasActive = Boolean(activeHost && activeHost.id === host.id);
    hostStore.remove(host.id);
    delete hostStatusById[host.id];
    closeHostMenuModal(false);

    const remaining = hostStore.list();
    if (remaining.length <= 1) {
      closeSwitchHostModal(false);
    } else if (switchHostModal && !switchHostModal.hidden) {
      renderSwitchHostModalList();
    }

    showToast("Host Removed", host.name, false);

    if (wasActive) {
      if (activeTransport) {
        try {
          activeTransport.disconnect();
        } catch (_err) {}
        activeTransport = null;
      }
      activeConnectionInfo = null;
      activeApps = [];
      activeHost = remaining.length > 0 ? remaining[0] : null;
      if (activeHost) {
        hostStore.setSelectedHostId(activeHost.id);
      }
      initialAppsAutoFocused = false;
      hideWatchdogBanner();
      renderHomeHeader();
      renderHomeContent();
      if (activeHost) {
        connectToHost(activeHost, { autoFocusApps: true });
      } else {
        focusInitialForView(currentView);
      }
    } else {
      renderHomeHeader();
      updateControlHints();
    }
  }

  function updateHostModalVisibility() {
    const isNative = hostEditorBackend === BACKENDS.VIBEPOLLO_NATIVE;
    hostUrlGroup.hidden = !isNative;
    hostTokenGroup.hidden = !isNative;
    hostWsGroup.hidden = isNative;
    if (hostBackendSegment) {
      const segBtns = hostBackendSegment.querySelectorAll("[data-host-backend]");
      for (let i = 0; i < segBtns.length; i += 1) {
        const active = segBtns[i].getAttribute("data-host-backend") === hostEditorBackend;
        segBtns[i].classList.toggle("is-active", active);
        segBtns[i].setAttribute("aria-checked", active ? "true" : "false");
      }
    }
  }

  function openHostEditor(existing, triggerEl) {
    const freshExisting = existing ? hostStore.find(existing.id) || existing : null;
    hostEditorReturnFocus = triggerEl || document.activeElement || topAddHostBtn;
    editingHostId = freshExisting ? freshExisting.id : null;
    editingHostExistingToken =
      freshExisting && typeof freshExisting.apiToken === "string"
        ? freshExisting.apiToken.trim()
        : "";
    editingTokenCleared = false;
    hostModalHeading.textContent = freshExisting ? "Edit Host" : "Add Host";
    hostModalError.hidden = true;

    const hasDevProxy = typeof __VIBEPOLLO_DEV_PROXY__ !== "undefined" && __VIBEPOLLO_DEV_PROXY__;
    if (freshExisting) {
      hostEditorBackend = freshExisting.backend || BACKENDS.VIBEPOLLO_NATIVE;
      hostNameInput.value = freshExisting.name || "";
      hostUrlInput.value = freshExisting.baseUrl || "";
      hostTokenInput.value = "";
      if (hostMacInput) hostMacInput.value = freshExisting.macAddress || "";
      hostWsIpInput.value = freshExisting.host || "192.168.1.100";
      hostWsPortInput.value = String(freshExisting.port || 8000);
    } else {
      hostEditorBackend = BACKENDS.VIBEPOLLO_NATIVE;
      hostNameInput.value = hasDevProxy ? "Vibepollo (Tailscale Proxy)" : "Vibepollo PC";
      hostUrlInput.value = hasDevProxy ? "/vibepollo-api" : "";
      hostTokenInput.value = "";
      if (hostMacInput) hostMacInput.value = "";
      hostWsIpInput.value = "";
      hostWsPortInput.value = "8000";
    }

    const hasSavedToken = Boolean(editingHostExistingToken);
    hostTokenInput.placeholder = hasSavedToken
      ? "•••••••• (Saved — enter new token to replace)"
      : "Paste token from Vibepollo Web UI -> API Tokens";
    if (hostClearTokenBtn) hostClearTokenBtn.hidden = !hasSavedToken;
    if (hostTokenSavedNote) {
      hostTokenSavedNote.textContent =
        "API token saved. Leave blank to keep your existing token, or enter a new token to replace it.";
      hostTokenSavedNote.hidden = !hasSavedToken;
    }

    if (hostScanStatus) {
      hostScanStatus.textContent = "";
      hostScanStatus.hidden = true;
    }
    manualTokenFallbackUrl = "";
    updateHostModalVisibility();
    hostModal.hidden = false;
    syncBackgroundModalTrap();
    updateControlHints();
    focusElementWithRing(hostNameInput);
  }

  function closeHostEditor(shouldRestoreFocus) {
    lanScanGeneration += 1;
    lanScanRunning = false;
    qrPairModal.close(false);
    manualTokenFallbackUrl = "";
    if (hostScanLanBtn) hostScanLanBtn.disabled = false;
    if (hostScanStatus) hostScanStatus.hidden = true;
    hostModal.hidden = true;
    editingHostId = null;
    editingHostExistingToken = "";
    editingTokenCleared = false;
    const restore = hostEditorReturnFocus;
    hostEditorReturnFocus = null;
    syncBackgroundModalTrap();
    if (shouldRestoreFocus !== false) {
      if (restore && typeof restore.focus === "function" && document.body.contains(restore) && !restore.hidden) {
        focusElementWithRing(restore);
      } else {
        focusInitialForView(currentView);
      }
    }
    updateControlHints();
  }

  function startBridgeQrPairing(overrideUrl, overrideName) {
    const rawUrl = overrideUrl !== undefined ? overrideUrl : hostUrlInput ? hostUrlInput.value : "";
    const normalizedUrl = normalizeTypedBridgeUrl(rawUrl);
    if (!normalizedUrl) {
      hostModalError.textContent = "Enter a Vibepollo LAN Bridge URL (e.g. http://10.0.0.x:47991) or click Scan LAN first.";
      hostModalError.hidden = false;
      focusElementWithRing(hostUrlInput);
      return;
    }
    hostModalError.hidden = true;
    if (hostUrlInput) {
      hostUrlInput.value = normalizedUrl;
    }
    const nameHint =
      (overrideName !== undefined ? overrideName : hostNameInput ? hostNameInput.value : "").trim() ||
      "Vibepollo PC";
    qrPairModal.open(normalizedUrl, nameHint);
    syncBackgroundModalTrap();
    updateControlHints();
  }

  async function runLanBridgeScan() {
    if (lanScanRunning) return;
    const myGen = ++lanScanGeneration;
    lanScanRunning = true;
    if (hostScanLanBtn) hostScanLanBtn.disabled = true;
    if (hostScanStatus) {
      hostScanStatus.textContent = "Probing local LAN for Vibepollo Bridge (:47991)…";
      hostScanStatus.hidden = false;
    }

    try {
      const found = await scanLanForVibepolloBridge({
        typedHint: hostUrlInput ? hostUrlInput.value : "",
        port: 47991,
        storage: storage,
        savedHostsKey: adapter.storageKeys.hosts,
        detectPlatformSubnetSync: function () {
          return adapter.detectLocalSubnetSync();
        },
        detectPlatformSubnetAsync: function (timeoutMs) {
          return adapter.detectLocalSubnetAsync(timeoutMs);
        },
        onProgress: function (msg) {
          if (myGen !== lanScanGeneration || !hostScanStatus) return;
          hostScanStatus.textContent = msg;
        },
        isCancelled: function () {
          return myGen !== lanScanGeneration || hostModal.hidden;
        },
      });
      if (myGen !== lanScanGeneration || hostModal.hidden) return;

      if (found) {
        hostEditorBackend = BACKENDS.VIBEPOLLO_NATIVE;
        updateHostModalVisibility();
        hostNameInput.value = found.hostname || "Vibepollo PC";
        hostUrlInput.value = found.baseUrl;
        manualTokenFallbackUrl = "";
        if (hostScanStatus) {
          hostScanStatus.textContent =
            "Found " + found.hostname + " at " + found.baseUrl + "!";
        }
        showToast("LAN Bridge Found", found.hostname + " (" + found.baseUrl + ")", false);
        const alreadyHasToken = Boolean(
          (hostTokenInput && hostTokenInput.value.trim()) ||
            (editingHostExistingToken && !editingTokenCleared)
        );
        if (!alreadyHasToken) {
          startBridgeQrPairing(found.baseUrl, found.hostname);
        } else {
          focusElementWithRing(hostTokenInput);
        }
      } else if (hostScanStatus) {
        hostScanStatus.textContent =
          "No LAN bridge found on port 47991. Make sure vibepollo-lan-bridge is running on your Windows PC.";
      }
    } catch (err) {
      if (myGen === lanScanGeneration && hostScanStatus) {
        hostScanStatus.textContent = "LAN scan error: " + String((err && err.message) || err);
      }
    } finally {
      if (myGen === lanScanGeneration) {
        lanScanRunning = false;
        if (hostScanLanBtn) hostScanLanBtn.disabled = false;
      }
    }
  }

  function saveHostFromModal() {
    const backend = hostEditorBackend;
    const name = hostNameInput.value.trim();
    let candidate;
    let shouldClearToken = false;
    if (backend === BACKENDS.VIBEPOLLO_NATIVE) {
      const baseUrl = normalizeTypedBridgeUrl(hostUrlInput.value);
      if (!baseUrl) {
        hostModalError.textContent =
          "Enter a Vibepollo URL (e.g. /vibepollo-api, http://10.0.0.x:47991, or https://host:47990).";
        hostModalError.hidden = false;
        return;
      }
      hostUrlInput.value = baseUrl;
      const typedToken = hostTokenInput.value.trim();
      const existingRecord = editingHostId ? hostStore.find(editingHostId) : null;
      const existingToken =
        (existingRecord && existingRecord.apiToken) || editingHostExistingToken || "";
      const nextToken = typedToken
        ? typedToken
        : editingTokenCleared
          ? ""
          : existingToken;
      // Auto-trigger QR + 4-digit PIN pairing when a LAN bridge IP/URL is entered
      // with no token yet (unless the user already opted into manual fallback for this URL).
      const looksLikeLanBridge =
        /:47991\b/.test(baseUrl) || baseUrl === "/vibepollo-api";
      if (!nextToken && !editingTokenCleared && looksLikeLanBridge && manualTokenFallbackUrl !== baseUrl) {
        startBridgeQrPairing(baseUrl, name);
        return;
      }
      shouldClearToken = Boolean(editingTokenCleared && !typedToken);
      const macVal = hostMacInput ? hostMacInput.value.trim() : "";
      candidate = {
        id: editingHostId || undefined,
        backend: BACKENDS.VIBEPOLLO_NATIVE,
        name: name,
        baseUrl: baseUrl,
        apiToken: nextToken,
        macAddress: macVal,
      };
    } else {
      const host = hostWsIpInput.value.trim();
      const port = Number(hostWsPortInput.value) || 8000;
      if (!host) {
        hostModalError.textContent = "Enter the Gateway IPv4 address.";
        hostModalError.hidden = false;
        return;
      }
      candidate = {
        id: editingHostId || undefined,
        backend: BACKENDS.WS_GATEWAY,
        name: name,
        host: host,
        port: port,
        macAddress: hostMacInput ? hostMacInput.value.trim() : "",
      };
    }

    const saved = hostStore.upsert(candidate, {
      clearToken: shouldClearToken,
      clearMacAddress: Boolean(hostMacInput && !hostMacInput.value.trim()),
    });
    if (!saved) {
      hostModalError.textContent = "Invalid host settings.";
      hostModalError.hidden = false;
      return;
    }
    const isNewOrActive =
      !activeHost || activeHost.id === saved.id || activeHost.baseUrl === saved.baseUrl;
    if (isNewOrActive) {
      activeHost = saved;
      hostStore.setSelectedHostId(saved.id);
      if (activeTransport && typeof activeTransport.setApiToken === "function") {
        activeTransport.setApiToken(saved.apiToken || "");
      }
    }
    closeHostEditor(false);
    closeHostMenuModal(false);
    closeSwitchHostModal(false);
    renderHomeHeader();
    renderHomeContent();
    showToast("Host Saved", saved.name, false);
    if (isNewOrActive) {
      initialAppsAutoFocused = false;
      connectToHost(saved, { autoFocusApps: true });
    } else {
      focusInitialForView(currentView);
    }
  }

  function openConflictModal(app, conflictErr) {
    pendingConflictApp = app;
    const activeName =
      conflictErr && conflictErr.activeAppName ? conflictErr.activeAppName : "another session";
    conflictSummary.textContent =
      'Cannot launch "' +
      app.title +
      '" because "' +
      activeName +
      '" is currently active on Vibepollo.';
    conflictServerError.textContent =
      (conflictErr && (conflictErr.serverError || conflictErr.message)) ||
      "RTSP session already active";
    conflictModal.hidden = false;
    syncBackgroundModalTrap();
    updateControlHints();
    focusElementWithRing(conflictForceBtn);
  }

  function closeConflictModal() {
    conflictModal.hidden = true;
    pendingConflictApp = null;
    syncBackgroundModalTrap();
    focusInitialForView(currentView);
    updateControlHints();
  }

  function openDisplayLockModal(app, err, permissionNote) {
    pendingDisplayLockApp = app;
    displayLockSummary.textContent =
      'Cannot start "' +
      ((app && app.title) || "Application") +
      '" because Windows virtual display capture is still locked by an earlier session.';
    displayLockError.textContent =
      (err && (err.serverError || err.message)) ||
      "The previous app's display is still being released; retry after its capture stops";
    if (permissionNote) {
      displayLockPermNote.textContent = permissionNote;
      displayLockPermNote.hidden = false;
    } else {
      displayLockPermNote.textContent = "";
      displayLockPermNote.hidden = true;
    }
    displayLockModal.hidden = false;
    syncBackgroundModalTrap();
    updateControlHints();
    focusElementWithRing(displayLockRestartBtn);
  }

  function closeDisplayLockModal() {
    displayLockModal.hidden = true;
    pendingDisplayLockApp = null;
    syncBackgroundModalTrap();
    focusInitialForView(currentView);
    updateControlHints();
  }

  async function forceRestartAndRetryApp() {
    const app = pendingDisplayLockApp;
    if (!app || !activeTransport) {
      closeDisplayLockModal();
      return;
    }
    displayLockModal.hidden = true;
    isLaunching = true;
    homeScreen.hidden = true;
    launchingScreen.hidden = false;
    launchingHeading.textContent = "Restarting Vibepollo";
    launchingApp.textContent = app.title;
    launchingStatus.textContent = "Closing orphaned app & restarting capture service…";

    try {
      if (typeof activeTransport.forceRestartService === "function") {
        await activeTransport.forceRestartService(function (statusText) {
          launchingStatus.textContent = statusText;
        });
      }
      await refreshAppsFromHost();
      pendingDisplayLockApp = null;
      await launchApp(app, { resume: false, forceLaunch: true });
    } catch (err) {
      isLaunching = false;
      launchingScreen.hidden = true;
      setView("home", false);
      if (err && err.isPermissionDenied) {
        openDisplayLockModal(
          app,
          { message: "The previous app's display is still being released; retry after its capture stops" },
          err.message
        );
        return;
      }
      openDisplayLockModal(
        app,
        err,
        "If restart did not clear the capture lock, grant /api/restart + /api/apps/close to your API token or click Restart in :47990/troubleshooting."
      );
    }
  }

  async function forceQuitAndLaunchConflictApp() {
    const app = pendingConflictApp;
    closeConflictModal();
    if (!app || !activeTransport) return;

    isLaunching = true;
    homeScreen.hidden = true;
    launchingScreen.hidden = false;
    launchingHeading.textContent = "Closing active session";
    launchingApp.textContent = app.title;
    launchingStatus.textContent = "Stopping current host session via /api/apps/close…";

    try {
      if (typeof activeTransport.forceQuitActiveSession === "function") {
        await activeTransport.forceQuitActiveSession();
      } else {
        await activeTransport.stopHostApp();
      }
      await launchApp(app, { resume: false, forceLaunch: true });
    } catch (err) {
      isLaunching = false;
      launchingScreen.hidden = true;
      setView("home", false);
      showToast("Force quit failed", String((err && err.message) || err), true);
    }
  }

  async function quitRunningAppFromGrid(app) {
    if (!activeTransport || !app) return;
    showToast("Quitting App", "Stopping " + app.title + "…", false);
    try {
      if (typeof activeTransport.forceQuitActiveSession === "function") {
        await activeTransport.forceQuitActiveSession();
      } else {
        await activeTransport.stopHostApp();
      }
      await refreshAppsFromHost();
      showToast("App Closed", app.title + " stopped.", false);
    } catch (err) {
      showToast("Quit Failed", String((err && err.message) || err), true);
    }
  }

  async function establishHostConnection(host) {
    if (activeTransport) {
      try {
        await activeTransport.disconnect();
      } catch (_err) {}
      activeTransport = null;
    }

    // Hydrate latest persisted host record (including saved apiToken) before connecting.
    const hydratedHost = (host && hostStore.find(host.id)) || host;
    activeHost = hydratedHost;
    const transport = createTransport(hydratedHost, {
      coverCache: coverCache,
      profileStore: profileStore,
      clientName: adapter.appName,
      isTizenWebView: IS_TIZEN_TV,
      isTvWebView: IS_TV_MODE,
      getLocalVideoCapabilities: function () {
        return probedLocalCapabilities;
      },
      getApiToken: function () {
        const latest = hydratedHost && hostStore.find(hydratedHost.id);
        return (latest && latest.apiToken) || (hydratedHost && hydratedHost.apiToken) || "";
      },
      onPinRequired: function (pin) {
        pairPinDisplay.textContent = String(pin || "0000");
        pairModal.hidden = false;
      },
      onPaired: function (credentials) {
        pairModal.hidden = true;
        hostStore.upsert(
          Object.assign({}, host, {
            clientId: credentials.clientId,
            clientSecret: credentials.clientSecret,
          })
        );
      },
      onDisconnect: function () {
        if (isStreaming) {
          showToast("Disconnected", "Host connection closed.", true);
          stopStream(false);
        }
      },
      log: function (msg) {
        console.log(adapter.logPrefix, msg);
      },
    });
    activeTransport = transport;

    const info = await transport.connect();
    activeConnectionInfo = info;
    activeApps = Array.isArray(info.apps) ? info.apps : [];
    hideWatchdogBanner();
    applyDynamicCapabilitiesToSettings();
    updateConnectionInfoUi("Connected");
    return info;
  }

  async function connectToHost(host, options) {
    const opts = options || {};
    if (!host) {
      renderHomeHeader();
      renderHomeContent();
      return;
    }
    const myGen = ++connectGeneration;
    activeHost = host;
    hostStore.setSelectedHostId(host.id);
    hostStatusById[host.id] = { state: "connecting" };
    hideWatchdogBanner();
    renderHomeHeader();
    renderHomeContent();

    try {
      await establishHostConnection(host);
      if (myGen !== connectGeneration) return;
      hostStatusById[host.id] = { state: "online" };
      renderHomeHeader();
      renderHomeContent();

      if (
        currentView === "home" &&
        !isStreaming &&
        !isLaunching &&
        !isOverlayOpen()
      ) {
        const firstTile = cachedQuickCards[0] || cachedPosterCards[0];
        if (firstTile && (opts.autoFocusApps || !initialAppsAutoFocused)) {
          focusElementWithRing(firstTile);
          initialAppsAutoFocused = true;
        }
      }
      updateControlHints();
    } catch (err) {
      if (myGen !== connectGeneration) return;
      pairModal.hidden = true;
      if (err && err.isVibepolloDown) {
        hostStatusById[host.id] = { state: "bridge-only", detail: err.message };
        renderHomeHeader();
        renderHomeContent();
        showWatchdogBanner(host, "connect", err.message);
        if (!opts.silent) {
          showToast("Waiting for Vibepollo", err.message, false);
        }
        return;
      }
      const isAuthErr = Boolean(err && (err.status === 401 || err.status === 403));
      hostStatusById[host.id] = {
        state: isAuthErr ? "auth-needed" : "offline",
        detail: String((err && err.message) || err),
      };
      renderHomeHeader();
      renderHomeContent();
      if (!opts.silent) {
        showToast("Connection Failed", String((err && err.message) || err), true);
      }
      updateControlHints();
    }
  }

  function selectAndConnectHost(host) {
    if (!host) return;
    activeHost = host;
    hostStore.setSelectedHostId(host.id);
    activeApps = [];
    activeConnectionInfo = null;
    initialAppsAutoFocused = false;
    connectToHost(host, { autoFocusApps: true });
  }

  async function refreshAppsFromHost() {
    if (!activeTransport || typeof activeTransport.getApps !== "function") return;
    try {
      const live = await activeTransport.getApps();
      if (live && Array.isArray(live.apps)) {
        activeApps = live.apps;
        if (activeHost) {
          hostStatusById[activeHost.id] = { state: "online" };
        }
        renderHomeHeader();
        if (currentView === "home") {
          renderHomeContent();
        }
        updateControlHints();
      }
    } catch (_err) {}
  }

  async function refreshCurrentHubView() {
    const current = resolveActiveHostRecord();
    if (!current) {
      renderHomeHeader();
      renderHomeContent();
      showToast("No Gaming PCs", "Add a Gaming PC to load applications.", false);
      return;
    }
    showToast("Refreshing", "Reloading apps from " + current.name + "…", false);
    if (activeTransport && hostStatusById[current.id] && hostStatusById[current.id].state === "online") {
      try {
        await refreshAppsFromHost();
        return;
      } catch (_err) {}
    }
    await connectToHost(current, { autoFocusApps: false });
  }

  function createQuickLaunchCard(app) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "quick-launch-card focusable" + (app.running ? " is-running" : "");
    btn.setAttribute("role", "listitem");
    btn.setAttribute("data-app-id", String(app.id));

    const capTag = resolveAppCapabilityTag(app);
    const iconName = getQuickLaunchIconName(app);
    let subHtml = "";
    if (app.running) {
      subHtml =
        '<span class="quick-launch-running-row">' +
        '<span class="quick-launch-running-dot" aria-hidden="true"></span>' +
        "<span>Running</span>" +
        "</span>";
    } else if (capTag) {
      subHtml = '<span class="quick-launch-cap-tag">' + capTag + "</span>";
    }

    btn.innerHTML =
      '<span class="quick-launch-icon-box" aria-hidden="true">' +
      renderIcon(iconName, 19) +
      "</span>" +
      '<span class="quick-launch-copy">' +
      '<span class="quick-launch-title"></span>' +
      subHtml +
      "</span>";

    btn.querySelector(".quick-launch-title").textContent = app.title;
    btn.addEventListener("click", function () {
      launchApp(app);
    });
    return btn;
  }

  function createAppPosterCard(app) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "app-card focusable";
    btn.setAttribute("data-app-id", String(app.id));

    const fallback = getAppFallbackArtwork(app);
    const capTag = resolveAppCapabilityTag(app);
    const runningBadge = app.running
      ? '<span class="app-running-badge"><span class="status-dot" aria-hidden="true"></span><span>Running</span></span>'
      : "";
    const runningDim = app.running
      ? '<div class="app-card-running-dim"><div class="app-play-circle">' + renderIcon("play", 24) + "</div></div>"
      : "";
    const subTag = capTag
      ? '<span class="app-card-subtag">' + capTag + "</span>"
      : "";

    btn.innerHTML =
      '<div class="app-card-artwork">' +
      '<div class="app-card-fallback">' +
      fallback.svg +
      '<span class="app-card-fallback-tag"></span>' +
      "</div>" +
      runningBadge +
      runningDim +
      "</div>" +
      '<div class="app-card-footer">' +
      '<span class="app-card-title"></span>' +
      subTag +
      "</div>";

    btn.querySelector(".app-card-fallback-tag").textContent = fallback.tag;
    btn.querySelector(".app-card-title").textContent = app.title;

    btn.addEventListener("click", function () {
      launchApp(app);
    });

    if (app.artworkAvailable && activeTransport && activeTransport.fetchAppCover) {
      activeTransport.fetchAppCover(app).then(function (objectUrl) {
        if (!objectUrl || !btn.isConnected) return;
        const art = btn.querySelector(".app-card-artwork");
        const img = document.createElement("img");
        img.alt = "";
        img.decoding = "async";
        img.width = 240;
        img.height = 360;
        img.onload = function () {
          const fb = art.querySelector(".app-card-fallback");
          if (fb) fb.hidden = true;
        };
        img.onerror = function () {
          if (img.parentNode) img.parentNode.removeChild(img);
        };
        img.src = objectUrl;
        art.insertBefore(img, art.firstChild);
      });
    }

    return btn;
  }

  function renderHomeContent() {
    const hosts = hostStore.list();
    cachedQuickCards = [];
    cachedPosterCards = [];

    if (hosts.length === 0) {
      if (homeEmptyState) homeEmptyState.hidden = false;
      if (homeNoAppsState) homeNoAppsState.hidden = true;
      if (homeUtilitiesShelf) {
        homeUtilitiesShelf.hidden = true;
        homeUtilitiesShelf.innerHTML = "";
      }
      if (homeAdaptiveLibrary) homeAdaptiveLibrary.hidden = true;
      return;
    }

    if (homeEmptyState) homeEmptyState.hidden = true;

    if (activeApps.length === 0) {
      if (homeUtilitiesShelf) {
        homeUtilitiesShelf.hidden = true;
        homeUtilitiesShelf.innerHTML = "";
      }
      if (homeAdaptiveLibrary) homeAdaptiveLibrary.hidden = true;
      if (homeNoAppsState) {
        homeNoAppsState.hidden = false;
        const current = resolveActiveHostRecord();
        const st = current ? hostStatusById[current.id] : null;
        if (st && st.state === "connecting") {
          if (homeNoAppsTitle) homeNoAppsTitle.textContent = "Connecting to " + current.name + "…";
          if (homeNoAppsMsg) homeNoAppsMsg.textContent = "Loading applications and games from your Gaming PC.";
        } else if (st && st.state === "auth-needed") {
          if (homeNoAppsTitle) homeNoAppsTitle.textContent = "Pairing Required";
          if (homeNoAppsMsg) {
            homeNoAppsMsg.textContent =
              st.detail || "Open Host Menu to pair via QR / PIN or update your API token.";
          }
        } else if (st && (st.state === "offline" || st.state === "bridge-only")) {
          if (homeNoAppsTitle) homeNoAppsTitle.textContent = current.name + " is Offline";
          if (homeNoAppsMsg) {
            homeNoAppsMsg.textContent =
              st.detail || "Select Refresh Applications to retry, or open Host Menu to Wake PC / edit settings.";
          }
        } else {
          if (homeNoAppsTitle) homeNoAppsTitle.textContent = "No Applications Loaded";
          if (homeNoAppsMsg) {
            homeNoAppsMsg.textContent =
              "Select Refresh Applications to reload from " + (current ? current.name : "your host") + ".";
          }
        }
      }
      return;
    }

    if (homeNoAppsState) homeNoAppsState.hidden = true;
    const partitioned = partitionAppLibrary(activeApps);

    if (!partitioned.hasSyncedGames) {
      // Utilities & Launchers ONLY: single clean poster shelf with NO "Applications" heading
      if (homeAdaptiveLibrary) homeAdaptiveLibrary.hidden = true;
      if (quickLaunchStrip) quickLaunchStrip.innerHTML = "";
      if (gamesPosterGrid) gamesPosterGrid.innerHTML = "";
      if (homeUtilitiesShelf) {
        homeUtilitiesShelf.hidden = false;
        homeUtilitiesShelf.innerHTML = "";
        partitioned.utilities.forEach(function (app) {
          const card = createAppPosterCard(app);
          homeUtilitiesShelf.appendChild(card);
          cachedPosterCards.push(card);
        });
      }
      return;
    }

    // Adaptive Two-Tier Layout: 1-Row Quick-Launch Strip + Synced "Games" 2:3 Poster Grid
    if (homeUtilitiesShelf) {
      homeUtilitiesShelf.hidden = true;
      homeUtilitiesShelf.innerHTML = "";
    }
    if (homeAdaptiveLibrary) homeAdaptiveLibrary.hidden = false;

    if (quickLaunchStrip) {
      quickLaunchStrip.innerHTML = "";
      quickLaunchStrip.hidden = partitioned.utilities.length === 0;
      partitioned.utilities.forEach(function (app) {
        const qCard = createQuickLaunchCard(app);
        quickLaunchStrip.appendChild(qCard);
        cachedQuickCards.push(qCard);
      });
    }

    if (gamesPosterGrid) {
      gamesPosterGrid.innerHTML = "";
      partitioned.games.forEach(function (app) {
        const pCard = createAppPosterCard(app);
        gamesPosterGrid.appendChild(pCard);
        cachedPosterCards.push(pCard);
      });
    }
  }

  function updateConnectionInfoUi(webrtcState) {
    if (connHostName) connHostName.textContent = activeHost ? activeHost.name : "-";
    if (connHostAddr) {
      connHostAddr.textContent = activeHost
        ? activeHost.backend === BACKENDS.VIBEPOLLO_NATIVE
          ? activeHost.baseUrl
          : "ws://" + activeHost.host + ":" + String(activeHost.port || 8000)
        : "-";
    }
    if (connBackend) {
      connBackend.textContent =
        (activeConnectionInfo && activeConnectionInfo.protocolLabel) || "-";
    }
    if (connWebrtc && webrtcState) {
      connWebrtc.textContent = webrtcState;
    }
  }

  function syncSettingsUi() {
    applyDynamicCapabilitiesToSettings();

    // Segmented pills
    const segGroups = settingsScreen.querySelectorAll(".oneui-segment[data-segment]");
    for (let g = 0; g < segGroups.length; g += 1) {
      const group = segGroups[g];
      const key = group.getAttribute("data-segment");
      let currentVal = "";
      if (key === "resolution") currentVal = prefs.resolution;
      else if (key === "fps") currentVal = String(prefs.fps);
      else if (key === "codec") currentVal = prefs.codec;
      else if (key === "videoPacingMode") currentVal = prefs.videoPacingMode;
      else if (key === "hudMode") currentVal = prefs.hudMode || "off";
      else if (key === "stickMouseCurve") currentVal = prefs.stickMouseCurve || "balanced";
      else if (key === "emulatedController") currentVal = prefs.emulatedController || "xbox360";
      else if (key === "audioChannels") currentVal = String(prefs.audioChannels || 2);

      const btns = group.querySelectorAll(".oneui-seg-btn");
      for (let i = 0; i < btns.length; i += 1) {
        const active = btns[i].getAttribute("data-value") === currentVal;
        btns[i].classList.toggle("is-active", active);
        btns[i].setAttribute("aria-checked", active ? "true" : "false");
      }
    }

    // Sliders (Bitrate uses discrete host-clamped 10..120 Mbps step list)
    if (bitrateSlider) {
      const steps = getActiveBitrateSteps();
      const idx = findNearestBitrateIndex(steps, prefs.bitrateKbps || 30000);
      const effectiveKbps = steps[idx] || 30000;
      const mbps = Math.round(effectiveKbps / 1000);
      bitrateSlider.min = "0";
      bitrateSlider.max = String(Math.max(0, steps.length - 1));
      bitrateSlider.step = "1";
      bitrateSlider.value = String(idx);
      updateSliderTrackFill(bitrateSlider);
      if (bitrateSliderVal) bitrateSliderVal.textContent = String(mbps) + " Mbps";
      if (bitrateNicHint) {
        bitrateNicHint.textContent = HIGH_BITRATE_NIC_HINT;
        bitrateNicHint.hidden = effectiveKbps <= HIGH_BITRATE_NIC_THRESHOLD_KBPS;
      }
    }
    if (queueLimitSlider) {
      const ms = Math.min(100, Math.max(10, Number(prefs.queueLimitMs) || 30));
      queueLimitSlider.value = String(ms);
      updateSliderTrackFill(queueLimitSlider);
      if (queueLimitSliderVal) queueLimitSliderVal.textContent = String(ms) + " ms";
    }
    if (radialDelaySlider) {
      const delayMs = Math.min(1200, Math.max(300, Number(prefs.radialMenuDelayMs) || 500));
      radialDelaySlider.value = String(delayMs);
      updateSliderTrackFill(radialDelaySlider);
      if (radialDelayVal) radialDelayVal.textContent = (delayMs / 1000).toFixed(1) + "s";
    }
    if (stickDeadzoneSlider) {
      const dzPct = Math.min(25, Math.max(0, Math.round(Number(prefs.stickDeadzonePct))));
      stickDeadzoneSlider.value = String(isFinite(dzPct) ? dzPct : 5);
      updateSliderTrackFill(stickDeadzoneSlider);
      if (stickDeadzoneVal) stickDeadzoneVal.textContent = String(stickDeadzoneSlider.value) + "%";
    }
    if (stickMouseSpeedSlider) {
      const spd = Math.min(40, Math.max(5, Math.round(Number(prefs.stickMouseSpeed) || 15)));
      stickMouseSpeedSlider.value = String(spd);
      updateSliderTrackFill(stickMouseSpeedSlider);
      if (stickMouseSpeedVal) stickMouseSpeedVal.textContent = String(spd);
    }
    if (streamVolumeSlider) {
      const vol = Math.min(100, Math.max(0, Math.round(Number(prefs.streamVolume))));
      streamVolumeSlider.value = String(isFinite(vol) ? vol : 100);
      updateSliderTrackFill(streamVolumeSlider);
      if (streamVolumeVal) streamVolumeVal.textContent = String(streamVolumeSlider.value) + "%";
    }

    // Capsule switches
    if (hdrSwitch) hdrSwitch.setAttribute("aria-checked", prefs.hdr ? "true" : "false");
    if (multiControllerSwitch) {
      multiControllerSwitch.setAttribute("aria-checked", prefs.multiController !== false ? "true" : "false");
    }
    if (gamepadOverlaySwitch) {
      gamepadOverlaySwitch.setAttribute("aria-checked", prefs.showGamepadOverlay ? "true" : "false");
    }
    if (hostAudioSwitch) {
      hostAudioSwitch.setAttribute("aria-checked", prefs.playAudioOnPc ? "true" : "false");
    }
    if (swapAbxySwitch) {
      const pad = firstConnectedGamepad();
      const prof = profileStore.getProfile(pad ? pad.id : "default");
      const isSwapped = Boolean(
        prof && (prof.preset === "nintendo" || (prof.buttonMap && prof.buttonMap.A === 1 && prof.buttonMap.B === 0))
      );
      swapAbxySwitch.setAttribute("aria-checked", isSwapped ? "true" : "false");
    }

    refreshConnectedControllerReadout();
    applyStreamVolume();
    updateConnectionInfoUi();
  }

  function updateHud(stats) {
    if (!stats || hudStats.hidden || prefs.hudMode === "off") return;
    const rawFps = typeof stats.decodedFps === "number" ? stats.decodedFps : stats.fps;
    const fpsStr = typeof rawFps === "number" && isFinite(rawFps) ? String(Math.round(rawFps)) : "--";
    const rttStr =
      typeof stats.rttMs === "number" && isFinite(stats.rttMs) ? stats.rttMs.toFixed(1) : "--";
    const jitterStr =
      typeof stats.jitterMs === "number" && isFinite(stats.jitterMs) ? stats.jitterMs.toFixed(1) : "--";
    const bitrateStr =
      typeof stats.bitrateMbps === "number" && isFinite(stats.bitrateMbps)
        ? stats.bitrateMbps.toFixed(1)
        : "--";

    const droppedCount =
      typeof stats.framesDropped === "number" && isFinite(stats.framesDropped)
        ? Math.max(0, Math.round(stats.framesDropped))
        : 0;

    if (hudCompact) {
      hudCompact.textContent =
        fpsStr +
        " fps · " +
        String(droppedCount) +
        " drop · " +
        rttStr +
        " ms · " +
        bitrateStr +
        " Mbps";
    }

    if (prefs.hudMode === "detailed") {
      const codecClean = stats.codec ? String(stats.codec).replace(/^video\//i, "") : "-";
      const w = stats.frameWidth || stats.width;
      const h = stats.frameHeight || stats.height;
      if (hudCodec) hudCodec.textContent = codecClean + (w && h ? " " + String(w) + "×" + String(h) : "");
      if (hudFps) hudFps.textContent = fpsStr + " (" + String(droppedCount) + " drop)";
      if (hudRtt) hudRtt.textContent = rttStr + " / " + jitterStr + " ms";
      if (hudBitrate) hudBitrate.textContent = bitrateStr + " Mbps";
      if (hudLoss) {
        hudLoss.textContent =
          typeof stats.packetLossPct === "number" && isFinite(stats.packetLossPct)
            ? stats.packetLossPct.toFixed(2) + "%"
            : "0.00%";
      }
      if (hudDecode) {
        hudDecode.textContent =
          typeof stats.decodeTimeMs === "number" && isFinite(stats.decodeTimeMs)
            ? stats.decodeTimeMs.toFixed(2) + " ms"
            : "-";
      }
      if (hudPacing) hudPacing.textContent = String(stats.pacingMode || prefs.videoPacingMode || "latency");
    }
  }

  async function tryPlayVideo() {
    videoEl.muted = false;
    applyStreamVolume();
    try {
      await videoEl.play();
      playbackPrompt.hidden = true;
    } catch (_err) {
      playbackPrompt.hidden = false;
    }
  }

  async function launchApp(app, launchOptions) {
    if (!activeTransport || !app) return;
    const opts = launchOptions || {};
    activeStreamApp = app;
    isLaunching = true;
    homeScreen.hidden = true;
    launchingScreen.hidden = false;
    launchingHeading.textContent =
      opts.resume || app.running ? "Resuming session" : "Starting session";
    launchingApp.textContent = app.title;
    launchingStatus.textContent = "Checking host session status…";

    const dims = parseResolution(prefs.resolution);
    const hostCaps = getActiveHostCapabilities();
    const fpsGuard = guardTizenResolutionFps(dims.width, dims.height, Number(prefs.fps) || 60, {
      isTizen: IS_TIZEN_TV,
      maxHostFps: getMaxHostFpsForResolution(hostCaps, dims.width, dims.height),
    });
    const streamConfig = {
      width: dims.width,
      height: dims.height,
      fps: fpsGuard.fps,
      codec: prefs.codec || "h264",
      hdr: Boolean(prefs.hdr),
      bitrateKbps: Number(prefs.bitrateKbps) || 30000,
      videoPacingMode: prefs.videoPacingMode || "latency",
      queueLimitMs: Number(prefs.queueLimitMs) || 30,
      audioChannels: Number(prefs.audioChannels) || 2,
      playAudioOnPc: Boolean(prefs.playAudioOnPc),
      resume: opts.resume !== undefined ? Boolean(opts.resume) : Boolean(app.running),
      forceLaunch: Boolean(opts.forceLaunch),
    };

    let notifiedDisplayWait = false;
    try {
      await activeTransport.startSession(app, streamConfig, {
        getGamepadRuntimeOptions: function () {
          return {
            radialMenuDelayMs: Number(prefs.radialMenuDelayMs) || 500,
            stickMouseSpeed: Number(prefs.stickMouseSpeed) || 15,
            stickMouseCurve: prefs.stickMouseCurve || "balanced",
            multiController: prefs.multiController !== false,
            emulatedController: prefs.emulatedController || "xbox360",
            stickDeadzone: (Number(prefs.stickDeadzonePct) || 0) / 100,
          };
        },
        onStatus: function (phase, text) {
          launchingStatus.textContent = text || "Connecting…";
          if (phase === "waiting-display" && !notifiedDisplayWait) {
            notifiedDisplayWait = true;
            showToast("Releasing Display", text || "Waiting for previous display to release…", false);
          }
        },
        onRemoteStream: function (stream) {
          videoEl.srcObject = stream;
          tryPlayVideo();
        },
        onConnectionState: function (state) {
          updateConnectionInfoUi(state);
          if (state === "connected") {
            isLaunching = false;
            launchingScreen.hidden = true;
            setView("home", true);
          } else if (state === "failed") {
            showToast("WebRTC Failed", "Peer connection failed.", true);
            stopStream(false);
          }
        },
        onStats: updateHud,
        isInputSuspended: function () {
          return isOverlayOpen();
        },
        onToolboxChord: function () {
          if (!isStreaming) return;
          if (quickDrawer.isOpen()) {
            quickDrawer.close();
          } else if (pcToolbox.isOpen()) {
            pcToolbox.close();
          } else if (radialMenu.isOpen()) {
            radialMenu.close();
          } else {
            openStreamRadialMenu();
          }
        },
        onGamepadActivity: function () {
          remoteGuard.markGamepadActivity();
        },
        onControllerChange: function (names) {
          refreshConnectedControllerReadout();
          if (inputControllerName && names && names.length > 0) {
            inputControllerName.textContent = names.join(", ");
          }
        },
        onStickMouseChange: function (enabled) {
          stickMouseActive = Boolean(enabled);
          stickMouseBadge.hidden = !stickMouseActive;
          radialMenu.updateState({ stickMouse: stickMouseActive });
        },
      });
    } catch (err) {
      isLaunching = false;
      launchingScreen.hidden = true;
      if (err && err.isDisplayLockError) {
        setView("home", false);
        openDisplayLockModal(app, err, "");
        return;
      }
      if (err && err.isSessionConflict) {
        setView("home", false);
        openConflictModal(app, err);
        return;
      }
      setView("home", false);
      showToast("Launch Failed", String((err && err.message) || err), true);
    }
  }

  async function cancelLaunch() {
    isLaunching = false;
    launchingScreen.hidden = true;
    if (activeTransport) {
      try {
        await activeTransport.stopSession();
      } catch (_err) {}
    }
    setView("home", false);
  }

  async function stopStream(quitHostApp) {
    isLaunching = false;
    isStreaming = false;
    launchingScreen.hidden = true;
    radialMenu.close();
    quickDrawer.close();
    pcToolbox.close();
    closeSoftKeyboard();
    qrPairModal.close(false);
    remapperModal.close();
    picker.close(false);
    gamepadOverlay.setStreaming(false);

    try {
      videoEl.pause();
    } catch (_err) {}
    videoEl.srcObject = null;
    videoEl.muted = false;

    if (activeTransport) {
      try {
        if (quitHostApp) {
          await activeTransport.stopHostApp();
        } else {
          await activeTransport.stopSession();
        }
      } catch (err) {
        showToast("Teardown Notice", String((err && err.message) || err), false);
      }
    }
    activeStreamApp = null;
    updateConnectionInfoUi("Idle");
    await refreshAppsFromHost();
    setView("home", false);
  }

  // Wire Unified Top Header Bar, Empty States & Host Management Modals
  topBackButton.addEventListener("click", handleBackAction);
  if (homeHostPill) {
    homeHostPill.addEventListener("click", function () {
      const hosts = hostStore.list();
      if (hosts.length > 1) {
        openSwitchHostModal(homeHostPill);
      } else if (hosts.length === 1) {
        openHostMenuModal(hosts[0], homeHostPill, false);
      }
    });
  }
  topAddHostBtn.addEventListener("click", function () {
    openHostEditor(null, topAddHostBtn);
  });
  if (topRefreshBtn) {
    topRefreshBtn.addEventListener("click", function () {
      refreshCurrentHubView();
    });
  }
  emptyAddHostBtn.addEventListener("click", function () {
    openHostEditor(null, emptyAddHostBtn);
  });
  if (emptyRefreshAppsBtn) {
    emptyRefreshAppsBtn.addEventListener("click", function () {
      refreshCurrentHubView();
    });
  }
  if (emptyHostMenuBtn) {
    emptyHostMenuBtn.addEventListener("click", function () {
      const current = resolveActiveHostRecord();
      if (current) {
        openHostMenuModal(current, emptyHostMenuBtn, false);
      }
    });
  }
  if (watchdogRetryBtn) {
    watchdogRetryBtn.addEventListener("click", function () {
      const retry = pendingWatchdogRetry;
      const target = (retry && retry.host) || resolveActiveHostRecord();
      if (!target) {
        hideWatchdogBanner();
        return;
      }
      connectToHost(target, { autoFocusApps: true });
    });
  }
  settingsButton.addEventListener("click", function () {
    setView("settings", false);
  });

  // Wire Switch Gaming PC Modal
  if (switchHostCloseBtn) {
    switchHostCloseBtn.addEventListener("click", function () {
      closeSwitchHostModal(true);
    });
  }
  if (switchHostAddBtn) {
    switchHostAddBtn.addEventListener("click", function () {
      closeSwitchHostModal(false);
      openHostEditor(null, homeHostPill);
    });
  }
  if (switchHostModal) {
    switchHostModal.addEventListener("click", function (ev) {
      if (ev.target === switchHostModal) {
        closeSwitchHostModal(true);
      }
    });
  }

  // Wire Host Menu Modal
  if (hostMenuCloseBtn) {
    hostMenuCloseBtn.addEventListener("click", function () {
      closeHostMenuModal(true);
    });
  }
  if (hostMenuEditBtn) {
    hostMenuEditBtn.addEventListener("click", function () {
      const target = activeHostMenuId ? hostStore.find(activeHostMenuId) : resolveActiveHostRecord();
      closeHostMenuModal(false);
      closeSwitchHostModal(false);
      if (target) {
        openHostEditor(target, homeHostPill);
      }
    });
  }
  if (hostMenuRepairBtn) {
    hostMenuRepairBtn.addEventListener("click", function () {
      const target = activeHostMenuId ? hostStore.find(activeHostMenuId) : resolveActiveHostRecord();
      if (target) {
        handleRePairHost(target);
      }
    });
  }
  if (hostMenuWakeBtn) {
    hostMenuWakeBtn.addEventListener("click", function () {
      const target = activeHostMenuId ? hostStore.find(activeHostMenuId) : resolveActiveHostRecord();
      if (target) {
        triggerWakeHost(target);
      }
    });
  }
  if (hostMenuRemoveBtn) {
    hostMenuRemoveBtn.addEventListener("click", function () {
      const target = activeHostMenuId ? hostStore.find(activeHostMenuId) : resolveActiveHostRecord();
      if (target) {
        handleRemoveHost(target);
      }
    });
  }
  if (hostMenuModal) {
    hostMenuModal.addEventListener("click", function (ev) {
      if (ev.target === hostMenuModal) {
        closeHostMenuModal(true);
      }
    });
  }

  // Wire Host Editor Close Button & Backdrop
  if (hostEditorCloseBtn) {
    hostEditorCloseBtn.addEventListener("click", function () {
      closeHostEditor(true);
    });
  }
  if (hostModal) {
    hostModal.addEventListener("click", function (ev) {
      if (ev.target === hostModal) {
        closeHostEditor(true);
      }
    });
  }

  // Wire Host Editor Modal (One UI Segmented Backend + Scan LAN)
  if (hostBackendSegment) {
    const backendBtns = hostBackendSegment.querySelectorAll("[data-host-backend]");
    for (let i = 0; i < backendBtns.length; i += 1) {
      (function (btn) {
        btn.addEventListener("click", function () {
          hostEditorBackend = btn.getAttribute("data-host-backend") || BACKENDS.VIBEPOLLO_NATIVE;
          updateHostModalVisibility();
        });
      })(backendBtns[i]);
    }
  }
  if (hostScanLanBtn) {
    hostScanLanBtn.addEventListener("click", runLanBridgeScan);
  }
  if (hostPairQrBtn) {
    hostPairQrBtn.addEventListener("click", function () {
      manualTokenFallbackUrl = "";
      startBridgeQrPairing();
    });
  }
  if (hostClearTokenBtn) {
    hostClearTokenBtn.addEventListener("click", function () {
      editingTokenCleared = true;
      hostTokenInput.value = "";
      hostTokenInput.placeholder = "Token will be cleared when you click Save Host";
      hostClearTokenBtn.hidden = true;
      if (hostTokenSavedNote) {
        hostTokenSavedNote.textContent =
          "Token marked for removal. Paste a new token or click Save Host to clear it.";
        hostTokenSavedNote.hidden = false;
      }
      focusElementWithRing(hostTokenInput);
    });
  }
  hostModalCancel.addEventListener("click", function () {
    closeHostEditor(true);
  });
  hostModalSave.addEventListener("click", saveHostFromModal);

  // Wire Conflict, Display-Lock, Pair & Exit Modals
  conflictCancelBtn.addEventListener("click", closeConflictModal);
  conflictForceBtn.addEventListener("click", forceQuitAndLaunchConflictApp);
  displayLockCancelBtn.addEventListener("click", closeDisplayLockModal);
  displayLockRestartBtn.addEventListener("click", forceRestartAndRetryApp);
  pairModalCancel.addEventListener("click", function () {
    pairModal.hidden = true;
  });
  if (exitAppCancelBtn) {
    exitAppCancelBtn.addEventListener("click", closeExitModal);
  }
  if (exitAppConfirmBtn) {
    exitAppConfirmBtn.addEventListener("click", confirmExitApp);
  }

  // Wire Soft Keyboard Modal
  softKbCancel.addEventListener("click", closeSoftKeyboard);
  softKbSend.addEventListener("click", function () {
    const val = softKbInput.value;
    if (val && activeTransport && typeof activeTransport.sendText === "function") {
      activeTransport.sendText(val);
      showToast("Soft Keyboard", "Sent text to host PC.", false);
    }
    closeSoftKeyboard();
  });
  softKbEnter.addEventListener("click", function () {
    const val = softKbInput.value;
    if (activeTransport && typeof activeTransport.sendText === "function") {
      activeTransport.sendText((val || "") + "\n");
      showToast("Soft Keyboard", "Sent text + Enter to host PC.", false);
    }
    closeSoftKeyboard();
  });

  // 2-Column Settings Category Rail is wired by settingsNav (createSettingsNavigator).

  // Wire One UI Segmented Pill Selectors in Settings
  const allSegGroups = settingsScreen.querySelectorAll(".oneui-segment[data-segment]");
  for (let g = 0; g < allSegGroups.length; g += 1) {
    (function (group) {
      const key = group.getAttribute("data-segment");
      const btns = group.querySelectorAll(".oneui-seg-btn");
      for (let i = 0; i < btns.length; i += 1) {
        (function (btn) {
          btn.addEventListener("click", function () {
            if (btn.disabled || btn.getAttribute("aria-disabled") === "true") {
              return;
            }
            const val = btn.getAttribute("data-value");
            if (key === "resolution") {
              const normalized = normalizeResolutionValue(val);
              prefs.resolution = normalized;
              if (!prefs.bitrateManual) {
                const preset = RESOLUTION_PRESETS[normalized];
                if (preset && preset.recommendedBitrateKbps) {
                  prefs.bitrateKbps = preset.recommendedBitrateKbps;
                }
              }
            }
            else if (key === "fps") prefs.fps = Number(val) || 60;
            else if (key === "codec") prefs.codec = val;
            else if (key === "videoPacingMode") prefs.videoPacingMode = val;
            else if (key === "hudMode") {
              prefs.hudMode = val;
              applyHudVisibility();
            } else if (key === "stickMouseCurve") prefs.stickMouseCurve = val;
            else if (key === "emulatedController") prefs.emulatedController = val;
            else if (key === "audioChannels") prefs.audioChannels = Number(val) || 2;
            savePrefs();
            syncSettingsUi();
          });
        })(btns[i]);
      }
    })(allSegGroups[g]);
  }

  // Wire One UI Horizontal Step Sliders in Settings
  bitrateSlider.addEventListener("input", function () {
    const steps = getActiveBitrateSteps();
    const idx = Math.min(steps.length - 1, Math.max(0, Math.round(Number(bitrateSlider.value) || 0)));
    const kbps = steps[idx] || 30000;
    const mbps = Math.round(kbps / 1000);
    prefs.bitrateKbps = kbps;
    prefs.bitrateManual = true;
    if (bitrateSliderVal) bitrateSliderVal.textContent = String(mbps) + " Mbps";
    if (bitrateNicHint) {
      bitrateNicHint.textContent = HIGH_BITRATE_NIC_HINT;
      bitrateNicHint.hidden = kbps <= HIGH_BITRATE_NIC_THRESHOLD_KBPS;
    }
    updateSliderTrackFill(bitrateSlider);
    savePrefs();
  });

  queueLimitSlider.addEventListener("input", function () {
    const ms = Number(queueLimitSlider.value) || 30;
    prefs.queueLimitMs = ms;
    if (queueLimitSliderVal) queueLimitSliderVal.textContent = String(ms) + " ms";
    updateSliderTrackFill(queueLimitSlider);
    savePrefs();
  });

  if (radialDelaySlider) {
    radialDelaySlider.addEventListener("input", function () {
      const ms = Number(radialDelaySlider.value) || 500;
      prefs.radialMenuDelayMs = ms;
      if (radialDelayVal) radialDelayVal.textContent = (ms / 1000).toFixed(1) + "s";
      updateSliderTrackFill(radialDelaySlider);
      savePrefs();
    });
  }

  if (stickDeadzoneSlider) {
    stickDeadzoneSlider.addEventListener("input", function () {
      const pct = Math.min(25, Math.max(0, Number(stickDeadzoneSlider.value) || 0));
      prefs.stickDeadzonePct = pct;
      if (stickDeadzoneVal) stickDeadzoneVal.textContent = String(pct) + "%";
      updateSliderTrackFill(stickDeadzoneSlider);
      // Sync innerDeadzone directly with the active controller profile
      const pad = firstConnectedGamepad();
      const id = pad ? pad.id : "default";
      const cur = profileStore.getProfile(id);
      if (cur) {
        profileStore.setProfile(id, Object.assign({}, cur, { innerDeadzone: pct / 100 }));
      }
      savePrefs();
    });
  }

  if (stickMouseSpeedSlider) {
    stickMouseSpeedSlider.addEventListener("input", function () {
      const spd = Math.min(40, Math.max(5, Number(stickMouseSpeedSlider.value) || 15));
      prefs.stickMouseSpeed = spd;
      if (stickMouseSpeedVal) stickMouseSpeedVal.textContent = String(spd);
      updateSliderTrackFill(stickMouseSpeedSlider);
      savePrefs();
    });
  }

  if (streamVolumeSlider) {
    streamVolumeSlider.addEventListener("input", function () {
      const vol = Math.min(100, Math.max(0, Number(streamVolumeSlider.value) || 0));
      prefs.streamVolume = vol;
      if (streamVolumeVal) streamVolumeVal.textContent = String(vol) + "%";
      updateSliderTrackFill(streamVolumeSlider);
      applyStreamVolume();
      savePrefs();
    });
  }

  // Wire One UI Capsule Switches in Settings
  hdrSwitch.addEventListener("click", function () {
    if (hdrSwitch.disabled || hdrSwitch.getAttribute("aria-disabled") === "true") {
      return;
    }
    prefs.hdr = !prefs.hdr;
    savePrefs();
    syncSettingsUi();
  });

  if (multiControllerSwitch) {
    multiControllerSwitch.addEventListener("click", function () {
      prefs.multiController = !(prefs.multiController !== false);
      savePrefs();
      syncSettingsUi();
    });
  }

  swapAbxySwitch.addEventListener("click", function () {
    const pad = firstConnectedGamepad();
    const id = pad ? pad.id : "default";
    const cur = profileStore.getProfile(id);
    const isCurrentlySwapped = Boolean(
      cur && (cur.preset === "nintendo" || (cur.buttonMap && cur.buttonMap.A === 1 && cur.buttonMap.B === 0))
    );
    const nextPreset = isCurrentlySwapped ? "standard" : "nintendo";
    const nextProf = Object.assign({}, cur, clonePreset(nextPreset));
    profileStore.setProfile(id, nextProf);
    syncSettingsUi();
    showToast(
      "Controller Layout",
      isCurrentlySwapped ? "Standard A/B X/Y restored" : "Swapped A/B & X/Y (Nintendo)",
      false
    );
  });

  gamepadOverlaySwitch.addEventListener("click", function () {
    prefs.showGamepadOverlay = !prefs.showGamepadOverlay;
    gamepadOverlay.setEnabled(prefs.showGamepadOverlay);
    savePrefs();
    syncSettingsUi();
  });

  hostAudioSwitch.addEventListener("click", function () {
    prefs.playAudioOnPc = !prefs.playAudioOnPc;
    savePrefs();
    syncSettingsUi();
  });

  openRemapperSettingsBtn.addEventListener("click", function () {
    remapperModal.open();
    syncBackgroundModalTrap();
    updateControlHints();
  });

  playbackPrompt.addEventListener("click", tryPlayVideo);

  // Global keyboard & Samsung TV Remote handler
  window.addEventListener("keydown", function (ev) {
    const active = document.activeElement;
    const isTyping =
      active &&
      ((active.tagName === "INPUT" && active.type !== "range" && active.type !== "button") ||
        active.tagName === "TEXTAREA");

    const isBackKey =
      adapter.isBackKeyEvent(ev) ||
      (!isTyping && (ev.key === "Backspace" || ev.keyCode === 8));

    if (isBackKey) {
      ev.preventDefault();
      handleBackAction();
      return;
    }

    if (isTyping) return;

    if (isStreaming && !isOverlayOpen()) {
      const ge = activeTransport && activeTransport.getGamepadEngine && activeTransport.getGamepadEngine();
      if (ge && ge.sendKey) {
        ge.sendKey(true, ev.key, ev.code, ev.repeat, {
          alt: ev.altKey,
          ctrl: ev.ctrlKey,
          shift: ev.shiftKey,
          meta: ev.metaKey,
        });
      }
    }
  });

  window.addEventListener("keyup", function (ev) {
    if (isStreaming && !isOverlayOpen()) {
      const ge = activeTransport && activeTransport.getGamepadEngine && activeTransport.getGamepadEngine();
      if (ge && ge.sendKey) {
        ge.sendKey(false, ev.key, ev.code, false, {
          alt: ev.altKey,
          ctrl: ev.ctrlKey,
          shift: ev.shiftKey,
          meta: ev.metaKey,
        });
      }
    }
  });

  // Resolve any legacy `/hosts` or `#hosts` route cleanly to the unified Home view.
  normalizeLegacyHomeRoute();
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    const onLegacyRouteEvent = function () {
      if (normalizeLegacyHomeRoute() && !isStreaming && !isLaunching) {
        setView("home", false);
      }
    };
    window.addEventListener("hashchange", onLegacyRouteEvent, false);
    window.addEventListener("popstate", onLegacyRouteEvent, false);
  }

  function reloadHostsAndConnect() {
    const current = resolveActiveHostRecord();
    renderHomeHeader();
    renderHomeContent();
    if (current) {
      connectToHost(current, { autoFocusApps: !initialAppsAutoFocused, silent: true });
    } else if (currentView === "home" && !isOverlayOpen()) {
      focusInitialForView("home");
    }
  }

  // Host store hydrates automatically from platform storage (with migration &
  // non-destructive dev-proxy seeding only when no hosts exist).
  applyDynamicCapabilitiesToSettings();
  syncSettingsUi();
  setView("home", false);

  const initialHost = resolveActiveHostRecord();
  if (initialHost) {
    connectToHost(initialHost, { autoFocusApps: true, silent: true });
  }

  // Non-destructive pre-pair hook: silently checks for `./bootstrap-host.json`
  // embedded in bridge-signed TV packages without blocking initial render.
  loadBootstrapHostFromUrl(hostStore)
    .then(function (result) {
      if (result && result.applied && currentView === "home") {
        reloadHostsAndConnect();
      }
    })
    .catch(function () {});

  return {
    adapter: adapter,
    hostStore: hostStore,
    profileStore: profileStore,
    coverCache: coverCache,
    reloadHosts: reloadHostsAndConnect,
  };
}
