/**
 * Shared 10-Foot Cynthia Client DOM Shell Markup (Chrome 79/80 safe).
 *
 * Mounted automatically by `mountCynthiaApp(adapter)` when `#home-screen` is
 * not already present in `document`, eliminating duplicate HTML across Tizen,
 * LG webOS, and Web client shells.
 */

import { renderCynthiaEmblem } from "../ui/icons.js";

function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const RAW_SHELL_TEMPLATE = `<video id="video" autoplay playsinline hidden></video>

  <main id="home-screen" class="app-shell" aria-label="Cynthia-Tizen">
    <!-- Streamlined Single-Row Top Header Bar (Option B) -->
    <header id="top-bar" class="oneui-top-bar">
      <div class="oneui-top-left">
        <!-- Settings-only Back button & brand title (strictly hidden on root Home) -->
        <button id="top-back-button" class="oneui-pill-btn oneui-back-pill focusable" type="button" hidden aria-label="Back to Home">
          <span class="ui-icon" data-icon="arrow-left" data-icon-size="18" aria-hidden="true"></span>
          <span id="top-back-label">Home</span>
        </button>
        <div id="top-brand-pill" class="oneui-brand-pill" hidden>
          <img class="brand-mark" src="assets/cynthia-icon.svg" alt="">
          <span id="top-title">Settings</span>
        </div>

        <!-- Option B Single-Pill Adaptive Top-Left Host Selector (Home only) -->
        <button id="home-host-pill" class="host-switcher-pill focusable" type="button" hidden aria-label="Active gaming PC">
          <span class="host-pill-badge" aria-hidden="true">
            <span class="ui-icon" data-icon="monitor" data-icon-size="18"></span>
          </span>
          <span class="host-pill-copy">
            <span id="home-host-name" class="host-pill-name">Gaming PC</span>
            <span class="host-pill-subrow">
              <span id="home-host-dot" class="host-pill-dot" aria-hidden="true"></span>
              <span id="home-host-subtitle" class="host-pill-subtitle">Offline</span>
            </span>
          </span>
          <span id="home-host-chevron" class="host-pill-chevron ui-icon" data-icon="chevron-down" data-icon-size="16" hidden aria-hidden="true"></span>
        </button>

        <!-- Empty-host non-focusable status pill (Home only when hosts.length === 0) -->
        <div id="home-no-host-pill" class="host-switcher-empty-pill" hidden>
          <span class="ui-icon host-empty-icon" data-icon="monitor" data-icon-size="18" aria-hidden="true"></span>
          <span>No Gaming PCs</span>
        </div>
      </div>

      <!-- Top-Right Header Pills: + Add Host -> Refresh -> Settings -->
      <div class="oneui-top-right">
        <button id="top-add-host-btn" class="oneui-pill-btn focusable" type="button">
          <span class="ui-icon" data-icon="plus" data-icon-size="18" aria-hidden="true"></span>
          <span>Add Host</span>
        </button>
        <button id="top-refresh-btn" class="oneui-pill-btn focusable" type="button">
          <span class="ui-icon" data-icon="refresh" data-icon-size="18" aria-hidden="true"></span>
          <span>Refresh</span>
        </button>
        <button id="settings-button" class="oneui-pill-btn focusable" type="button">
          <span class="ui-icon" data-icon="settings" data-icon-size="18" aria-hidden="true"></span>
          <span>Settings</span>
        </button>
      </div>
    </header>

    <!-- Unified Root Home Dashboard (Collapsed Hosts + Applications / Games) -->
    <section id="home-dashboard-screen" class="page-screen home-dashboard-screen" aria-label="Home dashboard">
      <div id="watchdog-banner" class="watchdog-banner" hidden role="status" aria-live="polite">
        <div class="watchdog-banner-copy">
          <span class="watchdog-banner-dot" aria-hidden="true"></span>
          <div class="watchdog-banner-text">
            <strong id="watchdog-banner-title">Cynthia Bridge Online — Waiting for Vibepollo</strong>
            <p id="watchdog-banner-msg">Gaming PC is awake (Cynthia Bridge online), waiting for Vibepollo (:47990) service…</p>
          </div>
        </div>
        <button id="watchdog-retry-btn" class="oneui-btn-primary focusable" type="button">
          <span class="ui-icon" data-icon="refresh" data-icon-size="16" aria-hidden="true"></span>
          <span>Retry</span>
        </button>
      </div>

      <!-- Onboarding Empty State (hosts.length === 0) -->
      <div id="home-empty-state" class="empty-host-card" hidden>
        <img class="empty-host-mark" src="assets/cynthia-icon.svg" alt="">
        <h2>No Gaming PCs Added</h2>
        <p>Add or scan for your Windows Vibepollo Gaming PC (:47990 / LAN Bridge :47991) or WS 8000 Gateway to start streaming.</p>
        <button id="empty-add-host-btn" class="oneui-btn-primary focusable" type="button">
          <span class="ui-icon" data-icon="plus" data-icon-size="18" aria-hidden="true"></span>
          <span>Add Your First Host</span>
        </button>
      </div>

      <!-- Active Host Loading / Offline / Empty Apps State (hosts.length > 0 && apps.length === 0) -->
      <div id="home-no-apps-state" class="empty-host-card" hidden>
        <span class="empty-state-icon ui-icon" data-icon="gamepad" data-icon-size="40" aria-hidden="true"></span>
        <h2 id="home-no-apps-title">Connecting to Gaming PC…</h2>
        <p id="home-no-apps-msg">Loading applications from your saved Gaming PC.</p>
        <div class="empty-state-actions">
          <button id="empty-refresh-apps-btn" class="oneui-btn-primary focusable" type="button">
            <span class="ui-icon" data-icon="refresh" data-icon-size="17" aria-hidden="true"></span>
            <span>Refresh Applications</span>
          </button>
          <button id="empty-host-menu-btn" class="oneui-btn-secondary focusable" type="button">
            <span class="ui-icon" data-icon="sliders-h" data-icon-size="17" aria-hidden="true"></span>
            <span>Host Menu</span>
          </button>
        </div>
      </div>

      <!-- Utilities-Only Clean Poster Shelf (no synced games, NO "Applications" heading) -->
      <div id="home-utilities-shelf" class="applications-grid home-utilities-shelf" hidden aria-label="Host applications"></div>

      <!-- Adaptive Two-Tier Home Library (synced games present) -->
      <div id="home-adaptive-library" class="home-adaptive-library" hidden>
        <div id="quick-launch-strip" class="quick-launch-strip" role="list" aria-label="Quick launch utilities"></div>
        <h2 id="games-section-heading" class="games-section-heading">Games</h2>
        <div id="games-poster-grid" class="applications-grid games-poster-grid" aria-label="Synced games"></div>
      </div>
    </section>

    <!-- 2-Column One UI Tizen 2026 Settings -->
    <section id="settings-screen" class="page-screen settings-screen" hidden aria-labelledby="settings-heading">
      <h1 id="settings-heading" class="visually-hidden">Settings</h1>
      <nav id="settings-categories" class="settings-rail" role="tablist" aria-label="Settings categories">
        <button class="settings-category focusable is-selected" type="button" role="tab" aria-selected="true" data-category="video" data-settings-tab="video">
          <span class="category-icon ui-icon" data-icon="monitor" data-icon-size="20" aria-hidden="true"></span>
          <span>Video</span>
        </button>
        <button class="settings-category focusable" type="button" role="tab" aria-selected="false" data-category="input" data-settings-tab="input">
          <span class="category-icon ui-icon" data-icon="gamepad" data-icon-size="20" aria-hidden="true"></span>
          <span>Controller</span>
        </button>
        <button class="settings-category focusable" type="button" role="tab" aria-selected="false" data-category="audio" data-settings-tab="audio">
          <span class="category-icon ui-icon" data-icon="volume-2" data-icon-size="20" aria-hidden="true"></span>
          <span>Audio</span>
        </button>
        <button class="settings-category focusable" type="button" role="tab" aria-selected="false" data-category="connection" data-settings-tab="connection">
          <span class="category-icon ui-icon" data-icon="wifi" data-icon-size="20" aria-hidden="true"></span>
          <span>Connection</span>
        </button>
        <button class="settings-category focusable" type="button" role="tab" aria-selected="false" data-category="about" data-settings-tab="about">
          <span class="category-icon ui-icon" data-icon="info" data-icon-size="20" aria-hidden="true"></span>
          <span>About</span>
        </button>
      </nav>

      <div class="settings-content">
        <!-- Video Panel -->
        <section class="settings-panel" data-settings-panel="video" aria-label="Video settings">
          <div class="setting-card setting-row focusable" tabindex="0" data-setting-row-index="0" data-row-kind="segment">
            <div class="setting-info">
              <span class="setting-label">Resolution</span>
              <span class="setting-sub">Target capture &amp; stream output dimensions</span>
            </div>
            <div class="oneui-segment" data-segment="resolution" role="radiogroup" aria-label="Resolution">
              <button type="button" class="oneui-seg-btn" tabindex="-1" data-value="1280x720">720p</button>
              <button type="button" class="oneui-seg-btn is-active" tabindex="-1" data-value="1920x1080">1080p</button>
              <button type="button" class="oneui-seg-btn" tabindex="-1" data-value="2560x1440">1440p (2K)</button>
              <button type="button" class="oneui-seg-btn" tabindex="-1" data-value="3840x2160">4K</button>
            </div>
          </div>

          <div class="setting-card setting-row focusable" tabindex="0" data-setting-row-index="1" data-row-kind="segment">
            <div class="setting-info">
              <span class="setting-label">Frame Rate</span>
              <span id="fps-setting-sub" class="setting-sub">Stream refresh cadence (60 FPS recommended on Samsung Tizen TVs for lowest WebRTC latency)</span>
              <span id="fps-guard-hint" class="setting-inline-hint" hidden></span>
            </div>
            <div class="oneui-segment" data-segment="fps" role="radiogroup" aria-label="Frame Rate">
              <button type="button" class="oneui-seg-btn" tabindex="-1" data-value="30">30</button>
              <button type="button" class="oneui-seg-btn is-active" tabindex="-1" data-value="60">60</button>
              <button type="button" class="oneui-seg-btn" tabindex="-1" data-value="120">120</button>
            </div>
          </div>

          <div class="setting-card setting-row focusable" tabindex="0" data-setting-row-index="2" data-row-kind="segment">
            <div class="setting-info">
              <span class="setting-label">Codec</span>
              <span class="setting-sub">Hardware video decoder format</span>
              <span id="codec-capability-caption" class="setting-inline-hint" hidden></span>
            </div>
            <div class="oneui-segment" data-segment="codec" role="radiogroup" aria-label="Codec">
              <button type="button" class="oneui-seg-btn is-active" tabindex="-1" data-value="h264">H.264</button>
              <button type="button" class="oneui-seg-btn" tabindex="-1" data-value="hevc">HEVC</button>
              <button type="button" class="oneui-seg-btn" tabindex="-1" data-value="av1">AV1</button>
            </div>
          </div>

          <div class="setting-card setting-row focusable" tabindex="0" data-setting-row-index="3" data-row-kind="segment">
            <div class="setting-info">
              <span class="setting-label">Video Pacing</span>
              <span class="setting-sub">Vibepollo pacing pipeline (lowest latency vs. TV smoothness)</span>
            </div>
            <div class="oneui-segment" data-segment="videoPacingMode" role="radiogroup" aria-label="Video Pacing">
              <button type="button" class="oneui-seg-btn is-active" tabindex="-1" data-value="latency">Latency</button>
              <button type="button" class="oneui-seg-btn" tabindex="-1" data-value="balanced">Balanced</button>
              <button type="button" class="oneui-seg-btn" tabindex="-1" data-value="smoothness">Smoothness</button>
            </div>
          </div>

          <div class="setting-card setting-card-slider setting-row focusable" tabindex="0" data-setting-row-index="4" data-row-kind="slider">
            <div class="setting-slider-head">
              <div class="setting-info">
                <span class="setting-label">Bitrate</span>
                <span class="setting-sub">Use D-Pad Left / Right to step bitrate (10–120 Mbps, saved per TV)</span>
              </div>
              <span id="bitrate-slider-val" class="oneui-slider-readout">30 Mbps</span>
            </div>
            <input id="bitrate-slider" class="oneui-slider" tabindex="-1" type="range" min="0" max="10" step="1" value="4" aria-label="Bitrate in Mbps">
            <p id="bitrate-nic-hint" class="setting-inline-hint setting-inline-hint-muted" hidden>Bitrates above 60 Mbps require strong Wi-Fi or Gigabit networking; lower bitrate if you notice stutter.</p>
          </div>

          <div class="setting-card setting-card-slider setting-row focusable" tabindex="0" data-setting-row-index="5" data-row-kind="slider">
            <div class="setting-slider-head">
              <div class="setting-info">
                <span class="setting-label">Max Frame Age</span>
                <span class="setting-sub">Buffer ceiling for Balanced pacing mode</span>
              </div>
              <span id="queue-limit-slider-val" class="oneui-slider-readout">30 ms</span>
            </div>
            <input id="queue-limit-slider" class="oneui-slider" tabindex="-1" type="range" min="10" max="100" step="5" value="30" aria-label="Max frame age in milliseconds">
          </div>

          <div class="setting-card setting-row focusable" tabindex="0" data-setting-row-index="6" data-row-kind="switch">
            <div class="setting-info">
              <span class="setting-label">HDR</span>
              <span id="hdr-capability-sub" class="setting-sub">10-bit PQ HDR output when supported by host &amp; TV</span>
            </div>
            <button id="hdr-switch" class="oneui-switch" tabindex="-1" type="button" role="switch" aria-checked="false" aria-label="HDR">
              <span class="oneui-switch-thumb"></span>
            </button>
          </div>

          <div class="setting-card setting-row focusable" tabindex="0" data-setting-row-index="7" data-row-kind="segment">
            <div class="setting-info">
              <span class="setting-label">Telemetry HUD</span>
              <span class="setting-sub">Compact single pill or full 2-line diagnostic readout</span>
            </div>
            <div class="oneui-segment" data-segment="hudMode" role="radiogroup" aria-label="Telemetry HUD">
              <button type="button" class="oneui-seg-btn is-active" tabindex="-1" data-value="off">Off</button>
              <button type="button" class="oneui-seg-btn" tabindex="-1" data-value="compact">Compact</button>
              <button type="button" class="oneui-seg-btn" tabindex="-1" data-value="detailed">Detailed</button>
            </div>
          </div>
        </section>

        <!-- Controller Panel -->
        <section class="settings-panel" data-settings-panel="input" hidden aria-label="Controller settings">
          <div id="connected-controller-row" class="setting-card setting-card-readonly setting-row focusable" tabindex="0" data-setting-row-index="0" data-row-kind="readonly" data-readonly-action="refresh-controller">
            <div class="setting-info">
              <span class="setting-label">Connected Controller</span>
              <span id="input-controller-sub" class="setting-sub">Press any button on your controller to wake Gamepad API</span>
            </div>
            <span id="input-controller-name" class="setting-readout">Not connected</span>
          </div>

          <div class="setting-card setting-card-slider setting-row focusable" tabindex="0" data-setting-row-index="1" data-row-kind="slider">
            <div class="setting-slider-head">
              <div class="setting-info">
                <span class="setting-label">Streaming Radial Menu Delay</span>
                <span class="setting-sub">How long Start must be held in-stream before opening the Radial Menu</span>
              </div>
              <span id="radial-delay-val" class="oneui-slider-readout">0.5s</span>
            </div>
            <input id="radial-delay-slider" class="oneui-slider" tabindex="-1" type="range" min="300" max="1200" step="100" value="500" aria-label="Streaming Radial Menu Delay">
          </div>

          <div class="setting-card setting-card-slider setting-row focusable" tabindex="0" data-setting-row-index="2" data-row-kind="slider">
            <div class="setting-slider-head">
              <div class="setting-info">
                <span class="setting-label">Stick Deadzone</span>
                <span class="setting-sub">Inner deadzone filter synced with your active controller profile</span>
              </div>
              <span id="stick-deadzone-val" class="oneui-slider-readout">5%</span>
            </div>
            <input id="stick-deadzone-slider" class="oneui-slider" tabindex="-1" type="range" min="0" max="25" step="1" value="5" aria-label="Stick Deadzone">
          </div>

          <div class="setting-card setting-card-slider setting-row focusable" tabindex="0" data-setting-row-index="3" data-row-kind="slider">
            <div class="setting-slider-head">
              <div class="setting-info">
                <span class="setting-label">Stick Mouse Speed</span>
                <span class="setting-sub">Cursor speed when Stick Mouse mode is enabled in-stream</span>
              </div>
              <span id="stick-mouse-speed-val" class="oneui-slider-readout">15</span>
            </div>
            <input id="stick-mouse-speed-slider" class="oneui-slider" tabindex="-1" type="range" min="5" max="40" step="1" value="15" aria-label="Stick Mouse Speed">
          </div>

          <div class="setting-card setting-row focusable" tabindex="0" data-setting-row-index="4" data-row-kind="segment">
            <div class="setting-info">
              <span class="setting-label">Stick Mouse Curve</span>
              <span class="setting-sub">Acceleration response exponent for Stick Mouse pointer motion</span>
            </div>
            <div class="oneui-segment" data-segment="stickMouseCurve" role="radiogroup" aria-label="Stick Mouse Acceleration Curve">
              <button type="button" class="oneui-seg-btn" tabindex="-1" data-value="linear">Linear</button>
              <button type="button" class="oneui-seg-btn is-active" tabindex="-1" data-value="balanced">Balanced 1.6x</button>
              <button type="button" class="oneui-seg-btn" tabindex="-1" data-value="precision">Precision 2.0x</button>
            </div>
          </div>

          <div class="setting-card setting-row focusable" tabindex="0" data-setting-row-index="5" data-row-kind="switch">
            <div class="setting-info">
              <span class="setting-label">Multi-Controller Mode</span>
              <span class="setting-sub">Forward P2–P4 gamepads (slots 1–3) to Vibepollo for local multiplayer</span>
            </div>
            <button id="multi-controller-switch" class="oneui-switch" tabindex="-1" type="button" role="switch" aria-checked="true" aria-label="Multi-Controller Mode">
              <span class="oneui-switch-thumb"></span>
            </button>
          </div>

          <div class="setting-card setting-row focusable" tabindex="0" data-setting-row-index="6" data-row-kind="segment">
            <div class="setting-info">
              <span class="setting-label">Emulated Controller Type</span>
              <span class="setting-sub">Virtual controller profile announced to Vibepollo</span>
            </div>
            <div class="oneui-segment" data-segment="emulatedController" role="radiogroup" aria-label="Emulated Controller Type">
              <button type="button" class="oneui-seg-btn is-active" tabindex="-1" data-value="xbox360">Xbox 360</button>
              <button type="button" class="oneui-seg-btn" tabindex="-1" data-value="dualshock4">DualShock 4</button>
            </div>
          </div>

          <div class="setting-card setting-row focusable" tabindex="0" data-setting-row-index="7" data-row-kind="switch">
            <div class="setting-info">
              <span class="setting-label">Swap A/B &amp; X/Y</span>
              <span class="setting-sub">Nintendo face-button layout swap for active controller</span>
            </div>
            <button id="swap-abxy-switch" class="oneui-switch" tabindex="-1" type="button" role="switch" aria-checked="false" aria-label="Swap A/B and X/Y">
              <span class="oneui-switch-thumb"></span>
            </button>
          </div>

          <div id="controller-profiles-row" class="setting-card setting-row focusable" tabindex="0" data-setting-row-index="8" data-row-kind="action">
            <div class="setting-info">
              <span class="setting-label">2.4GHz USB Dongle &amp; Layout Remapper</span>
              <span class="setting-sub">Razer Wolverine V3 Pro / Xbox / PS button remapping &amp; rumble tuning</span>
            </div>
            <button id="open-remapper-settings-btn" class="oneui-btn-primary" tabindex="-1" type="button">Controller Profiles</button>
          </div>

          <div class="setting-card setting-row focusable" tabindex="0" data-setting-row-index="9" data-row-kind="switch">
            <div class="setting-info">
              <span class="setting-label">Gamepad Visual Overlay</span>
              <span class="setting-sub">Optional live SVG controller readout in-stream (Off by default)</span>
            </div>
            <button id="gamepad-overlay-switch" class="oneui-switch" tabindex="-1" type="button" role="switch" aria-checked="false" aria-label="Gamepad Visual Overlay">
              <span class="oneui-switch-thumb"></span>
            </button>
          </div>
        </section>

        <!-- Audio Panel -->
        <section class="settings-panel" data-settings-panel="audio" hidden aria-label="Audio settings">
          <div class="setting-card setting-card-slider setting-row focusable" tabindex="0" data-setting-row-index="0" data-row-kind="slider">
            <div class="setting-slider-head">
              <div class="setting-info">
                <span class="setting-label">Stream Volume</span>
                <span class="setting-sub">Live WebRTC media output gain (persisted across sessions)</span>
              </div>
              <span id="stream-volume-val" class="oneui-slider-readout">100%</span>
            </div>
            <input id="stream-volume-slider" class="oneui-slider" tabindex="-1" type="range" min="0" max="100" step="5" value="100" aria-label="Stream Volume">
          </div>

          <div class="setting-card setting-row focusable" tabindex="0" data-setting-row-index="1" data-row-kind="segment">
            <div class="setting-info">
              <span class="setting-label">Audio Channels</span>
              <span class="setting-sub">Opus surround channel layout for TV soundbars &amp; eARC</span>
            </div>
            <div class="oneui-segment" data-segment="audioChannels" role="radiogroup" aria-label="Audio Channels">
              <button type="button" class="oneui-seg-btn is-active" tabindex="-1" data-value="2">Stereo</button>
              <button type="button" class="oneui-seg-btn" tabindex="-1" data-value="6">5.1 Surround</button>
              <button type="button" class="oneui-seg-btn" tabindex="-1" data-value="8">7.1 Surround</button>
            </div>
          </div>

          <div class="setting-card setting-row focusable" tabindex="0" data-setting-row-index="2" data-row-kind="switch">
            <div class="setting-info">
              <span class="setting-label">Play Audio on PC</span>
              <span class="setting-sub">Keep audio playing on the Windows host speakers alongside the TV</span>
            </div>
            <button id="host-audio-switch" class="oneui-switch" tabindex="-1" type="button" role="switch" aria-checked="false" aria-label="Play Audio on PC">
              <span class="oneui-switch-thumb"></span>
            </button>
          </div>
        </section>

        <!-- Connection Panel -->
        <section class="settings-panel" data-settings-panel="connection" hidden aria-label="Connection settings">
          <div class="setting-card setting-card-readonly setting-row focusable" tabindex="0" data-setting-row-index="0" data-row-kind="readonly">
            <div class="setting-info"><span class="setting-label">Active Host</span></div>
            <span id="connection-gateway-name" class="setting-readout">-</span>
          </div>
          <div class="setting-card setting-card-readonly setting-row focusable" tabindex="0" data-setting-row-index="1" data-row-kind="readonly">
            <div class="setting-info"><span class="setting-label">Endpoint</span></div>
            <span id="connection-gateway-address" class="setting-readout">-</span>
          </div>
          <div class="setting-card setting-card-readonly setting-row focusable" tabindex="0" data-setting-row-index="2" data-row-kind="readonly">
            <div class="setting-info"><span class="setting-label">Transport Backend</span></div>
            <span id="connection-sunshine-state" class="setting-readout">-</span>
          </div>
          <div class="setting-card setting-card-readonly setting-row focusable" tabindex="0" data-setting-row-index="3" data-row-kind="readonly">
            <div class="setting-info"><span class="setting-label">WebRTC State</span></div>
            <span id="connection-webrtc-state" class="setting-readout">Idle</span>
          </div>
        </section>

        <!-- About Panel -->
        <section class="settings-panel" data-settings-panel="about" hidden aria-label="About Cynthia-Tizen">
          <div class="setting-card setting-card-readonly setting-row focusable" tabindex="0" data-setting-row-index="0" data-row-kind="readonly">
            <div class="setting-info"><span class="setting-label">Application</span></div>
            <span class="setting-readout">Cynthia-Tizen</span>
          </div>
          <div class="setting-card setting-card-readonly setting-row focusable" tabindex="0" data-setting-row-index="1" data-row-kind="readonly">
            <div class="setting-info"><span class="setting-label">Version</span></div>
            <span id="app-version" class="setting-readout">0.4.0</span>
          </div>
          <div class="setting-card setting-card-readonly setting-row focusable" tabindex="0" data-setting-row-index="2" data-row-kind="readonly">
            <div class="setting-info"><span class="setting-label">Design System</span></div>
            <span class="setting-readout">One UI Tizen 2026 × Cynthia TV</span>
          </div>
          <div class="setting-card setting-card-readonly setting-row focusable" tabindex="0" data-setting-row-index="3" data-row-kind="readonly">
            <div class="setting-info"><span class="setting-label">Primary Transport</span></div>
            <span class="setting-readout">Vibepollo Native WebRTC (:47990)</span>
          </div>
          <div class="setting-card setting-card-readonly setting-row focusable" tabindex="0" data-setting-row-index="4" data-row-kind="readonly">
            <div class="setting-info"><span class="setting-label">Secondary Transport</span></div>
            <span class="setting-readout">WS 8000 (tsoas v1 / OpenstreamCo v2)</span>
          </div>
        </section>
      </div>
    </section>
  </main>

  <!-- Launching Splash -->
  <section id="launching-screen" class="launching-screen" hidden aria-live="polite" aria-labelledby="launching-heading">
    <div class="launching-panel">
      <img class="launching-mark" src="assets/cynthia-icon.svg" alt="">
      <p class="launching-eyebrow">STARTING STREAM</p>
      <h1 id="launching-heading">Preparing session</h1>
      <p id="launching-app" class="launching-app">Application</p>
      <p id="launching-status" class="launching-status" role="status">Connecting…</p>
      <p class="launching-hint"><kbd>B / Back</kbd> Cancel</p>
    </div>
  </section>

  <!-- Active Streaming Overlay Layer (all children hidden during gameplay unless invoked) -->
  <section id="streaming-screen" class="streaming-screen" hidden aria-label="Streaming session">
    <div id="stick-mouse-badge" class="stick-mouse-badge" hidden>Stick-Mouse ON &nbsp;•&nbsp; A: Left Click &nbsp;•&nbsp; B: Right Click &nbsp;•&nbsp; D-Pad: Scroll</div>

    <!-- Optional Gamepad Visual Feedback Overlay (hidden by default) -->
    <div id="gamepad-visual-overlay" class="gamepad-visual-overlay" hidden aria-hidden="true"></div>

    <!-- 1 Hz Real-Time Telemetry HUD (Compact Pill or Detailed 2-Line Diagnostic) -->
    <aside id="hud-stats" class="hud-stats" hidden aria-label="1 Hz Telemetry HUD">
      <div id="hud-compact" class="hud-compact-pill" hidden>-- fps · -- ms · -- Mbps</div>
      <div id="hud-detailed" class="hud-detailed-card" hidden>
        <div class="hud-line">
          <span class="hud-kv"><span class="hud-k">Video</span><strong id="hud-codec">-</strong></span>
          <span class="hud-sep" aria-hidden="true">·</span>
          <span class="hud-kv"><span class="hud-k">FPS</span><strong id="hud-fps">-</strong></span>
          <span class="hud-sep" aria-hidden="true">·</span>
          <span class="hud-kv"><span class="hud-k">RTT / Jitter</span><strong id="hud-rtt">-</strong></span>
          <span class="hud-sep" aria-hidden="true">·</span>
          <span class="hud-kv"><span class="hud-k">Bitrate</span><strong id="hud-bitrate">-</strong></span>
        </div>
        <div class="hud-line">
          <span class="hud-kv"><span class="hud-k">Loss</span><strong id="hud-loss">-</strong></span>
          <span class="hud-sep" aria-hidden="true">·</span>
          <span class="hud-kv"><span class="hud-k">Decode</span><strong id="hud-decode">-</strong></span>
          <span class="hud-sep" aria-hidden="true">·</span>
          <span class="hud-kv"><span class="hud-k">Pacing</span><strong id="hud-pacing">-</strong></span>
        </div>
      </div>
    </aside>

    <!-- Compact Left Quick Settings Drawer (5 Live Essentials) -->
    <div id="quick-settings-drawer" class="qd-backdrop" hidden role="dialog" aria-modal="true" aria-label="Quick Settings">
      <aside class="qd-panel">
        <header class="qd-header">
          <div>
            <h2>Quick Settings</h2>
            <p id="qd-subtitle" class="qd-subtitle">Stream</p>
          </div>
          <button id="qd-idr-btn" class="oneui-pill-btn oneui-pill-sm focusable" type="button">
            <span class="ui-icon" data-icon="zap" data-icon-size="16" aria-hidden="true"></span>
            <span>IDR</span>
          </button>
        </header>

        <div class="qd-list">
          <!-- 1. Telemetry HUD -->
          <div class="qd-card">
            <div class="qd-card-info">
              <span class="qd-label">Telemetry HUD</span>
              <span class="qd-sub">1 Hz live stats overlay</span>
            </div>
            <button id="qd-hud-switch" class="oneui-switch focusable" type="button" role="switch" aria-checked="false" aria-label="Telemetry HUD">
              <span class="oneui-switch-thumb"></span>
            </button>
          </div>

          <!-- 2. Bitrate Slider -->
          <div class="qd-card qd-card-stack">
            <div class="qd-slider-head">
              <span class="qd-label">Bitrate</span>
              <span id="qd-bitrate-val" class="oneui-slider-readout">30 Mbps</span>
            </div>
            <input id="qd-bitrate-slider" class="oneui-slider focusable" type="range" min="0" max="10" step="1" value="4" aria-label="Stream Bitrate">
            <p id="qd-bitrate-nic-hint" class="setting-inline-hint setting-inline-hint-muted" hidden>Bitrates above 60 Mbps require strong Wi-Fi or Gigabit networking; lower bitrate if you notice stutter.</p>
          </div>

          <!-- 3. Video Pacing Segmented Pill -->
          <div class="qd-card qd-card-stack">
            <span class="qd-label">Video Pacing</span>
            <div class="oneui-segment oneui-segment-full" data-qd-segment="videoPacingMode">
              <button type="button" class="oneui-seg-btn focusable is-active" data-value="latency">Latency</button>
              <button type="button" class="oneui-seg-btn focusable" data-value="balanced">Balanced</button>
              <button type="button" class="oneui-seg-btn focusable" data-value="smoothness">Smoothness</button>
            </div>
          </div>

          <!-- 4. Audio Mute -->
          <div class="qd-card">
            <div class="qd-card-info">
              <span class="qd-label">Audio Mute</span>
              <span class="qd-sub">Mute local TV stream audio</span>
            </div>
            <button id="qd-mute-switch" class="oneui-switch focusable" type="button" role="switch" aria-checked="false" aria-label="Audio Mute">
              <span class="oneui-switch-thumb"></span>
            </button>
          </div>

          <!-- 5. Controller Profile -->
          <div class="qd-card">
            <div class="qd-card-info">
              <span class="qd-label">Controller Profile</span>
              <span id="qd-profile-label" class="qd-sub">Standard / Xbox</span>
            </div>
            <button id="qd-profile-btn" class="oneui-pill-btn oneui-pill-sm focusable" type="button">Edit</button>
          </div>
        </div>

        <div class="qd-footer">
          <button id="qd-apply-btn" class="oneui-btn-primary focusable" type="button" hidden>Apply &amp; Reconnect</button>
          <button id="qd-resume-btn" class="oneui-btn-secondary focusable" type="button">Resume Stream</button>
        </div>
      </aside>
    </div>
  </section>

  <!-- Global & In-Stream 4-Wedge One UI Radial Menu -->
  <div id="radial-menu" class="radial-backdrop" hidden role="dialog" aria-modal="true" aria-label="Cynthia Radial Menu">
    <div class="radial-container">
      <svg id="radial-menu-svg" viewBox="0 0 340 340" width="340" height="340"></svg>
      <div class="radial-center-hub">
        <span id="radial-center-icon" class="radial-center-icon" aria-hidden="true"></span>
        <span id="radial-center-title" class="radial-center-title">Cynthia</span>
        <span id="radial-center-sub" class="radial-center-sub">Radial Menu</span>
      </div>
    </div>
    <div class="radial-hint-bar">Stick / D-Pad: Select &nbsp;•&nbsp; A / OK: Confirm &nbsp;•&nbsp; B / Back: Close</div>
  </div>

  <!-- Switch Gaming PC Modal (hosts.length > 1) -->
  <div id="switch-host-dialog" class="modal-backdrop" hidden role="dialog" aria-modal="true" aria-labelledby="switch-host-heading">
    <section class="modal-panel host-mgmt-modal-panel switch-host-panel">
      <header class="modal-header-row">
        <div class="modal-header-copy">
          <h2 id="switch-host-heading">Switch Gaming PC</h2>
          <p class="modal-sub">Select a PC to switch, or press Right (⋯) / Y for Host Menu</p>
        </div>
        <button id="switch-host-close-btn" class="oneui-pill-btn oneui-pill-sm modal-close-pill focusable" type="button" aria-label="Close Switch Gaming PC">
          <span class="ui-icon" data-icon="x" data-icon-size="16" aria-hidden="true"></span>
          <span>Close</span>
        </button>
      </header>
      <div id="switch-host-list" class="switch-host-list" role="list"></div>
      <div class="modal-actions">
        <button id="switch-host-add-btn" class="oneui-btn-primary focusable" type="button">
          <span class="ui-icon" data-icon="plus" data-icon-size="17" aria-hidden="true"></span>
          <span>Add Gaming PC</span>
        </button>
      </div>
    </section>
  </div>

  <!-- Host Menu Modal (Opened via 1-host Pill, Switch Gaming PC ⋯ / Y, or Home Y) -->
  <div id="host-menu-dialog" class="modal-backdrop" hidden role="dialog" aria-modal="true" aria-labelledby="host-menu-title">
    <section class="modal-panel host-mgmt-modal-panel host-menu-panel">
      <header class="modal-header-row">
        <div class="modal-header-host">
          <span class="host-pill-badge host-menu-badge" aria-hidden="true">
            <span class="ui-icon" data-icon="monitor" data-icon-size="20"></span>
          </span>
          <div class="modal-header-copy">
            <h2 id="host-menu-title">Gaming PC</h2>
            <p id="host-menu-subtitle" class="host-menu-subtitle">Direct :47990 LAN</p>
          </div>
        </div>
        <button id="host-menu-close-btn" class="oneui-pill-btn oneui-pill-sm modal-close-pill focusable" type="button" aria-label="Close Host Menu">
          <span class="ui-icon" data-icon="x" data-icon-size="16" aria-hidden="true"></span>
          <span>Close</span>
        </button>
      </header>

      <div class="host-menu-actions-list">
        <button id="host-menu-edit-btn" class="host-menu-action-row focusable" type="button">
          <span class="host-menu-action-icon ui-icon" data-icon="sliders-h" data-icon-size="20" aria-hidden="true"></span>
          <span class="host-menu-action-copy">
            <span class="host-menu-action-title">Edit Host / Host Settings</span>
            <span class="host-menu-action-sub">Rename PC, update LAN or Tailscale address, set WoL MAC or token</span>
          </span>
        </button>

        <button id="host-menu-repair-btn" class="host-menu-action-row focusable" type="button">
          <span class="host-menu-action-icon ui-icon" data-icon="shield" data-icon-size="20" aria-hidden="true"></span>
          <span class="host-menu-action-copy">
            <span class="host-menu-action-title">Re-Pair / Reset Cert</span>
            <span class="host-menu-action-sub">Clear saved pairing credentials and re-pair via QR / PIN or token</span>
          </span>
        </button>

        <button id="host-menu-wake-btn" class="host-menu-action-row focusable" type="button">
          <span class="host-menu-action-icon ui-icon" data-icon="power" data-icon-size="20" aria-hidden="true"></span>
          <span class="host-menu-action-copy">
            <span class="host-menu-action-title">Wake PC</span>
            <span id="host-menu-wake-sub" class="host-menu-action-sub">Send Wake-on-LAN packet to wake this Gaming PC</span>
          </span>
        </button>

        <button id="host-menu-remove-btn" class="host-menu-action-row is-danger focusable" type="button">
          <span class="host-menu-action-icon ui-icon" data-icon="trash-2" data-icon-size="20" aria-hidden="true"></span>
          <span class="host-menu-action-copy">
            <span class="host-menu-action-title">Remove Host</span>
            <span class="host-menu-action-sub">Delete saved host profile, token, and pairing state</span>
          </span>
        </button>
      </div>
    </section>
  </div>

  <!-- Centered 4-Column PC Shortcut Toolbox Modal -->
  <div id="pc-toolbox-modal" class="modal-backdrop" hidden role="dialog" aria-modal="true" aria-label="PC Shortcut Toolbox">
    <section class="pc-toolbox-panel">
      <header class="pc-toolbox-header">
        <div>
          <h2>PC Toolbox</h2>
          <p id="pc-toolbox-sub" class="modal-sub">Quick session controls &amp; Windows shortcuts</p>
        </div>
        <button id="pc-toolbox-close-btn" class="oneui-pill-btn oneui-pill-sm focusable" type="button">Resume</button>
      </header>

      <div class="pc-toolbox-section-label">Session Controls</div>
      <div id="pc-toolbox-session-grid" class="pc-toolbox-grid"></div>

      <div class="pc-toolbox-section-label">Windows &amp; Overlay Shortcuts</div>
      <div id="pc-toolbox-keys-grid" class="pc-toolbox-grid"></div>
    </section>
  </div>

  <!-- Soft Keyboard Quick-Send Modal -->
  <div id="soft-keyboard-dialog" class="modal-backdrop" hidden role="dialog" aria-modal="true" aria-label="Soft Keyboard">
    <section class="modal-panel soft-kb-panel">
      <h2>Soft Keyboard</h2>
      <p class="modal-sub">Type text or press Send to transmit keystrokes to your Windows host.</p>
      <input id="soft-kb-input" class="oneui-input focusable" type="text" placeholder="Type text to send to PC...">
      <div class="modal-actions">
        <button id="soft-kb-cancel" class="oneui-btn-secondary focusable" type="button">Cancel</button>
        <button id="soft-kb-enter" class="oneui-btn-secondary focusable" type="button">Send + Enter</button>
        <button id="soft-kb-send" class="oneui-btn-primary focusable" type="button">Send Text</button>
      </div>
    </section>
  </div>

  <!-- Host Add / Edit Modal -->
  <div id="host-editor-dialog" class="modal-backdrop" hidden role="dialog" aria-modal="true" aria-labelledby="host-editor-heading">
    <section class="modal-panel host-editor-panel">
      <header class="modal-header-row">
        <h2 id="host-editor-heading">Add Host</h2>
        <button id="host-editor-close-btn" class="oneui-pill-btn oneui-pill-sm modal-close-pill focusable" type="button" aria-label="Close Add or Edit Host">
          <span class="ui-icon" data-icon="x" data-icon-size="16" aria-hidden="true"></span>
          <span>Close</span>
        </button>
      </header>
      <div class="host-form">
        <div class="host-field">
          <span>Backend</span>
          <div id="host-backend-segment" class="oneui-segment oneui-segment-2col" role="radiogroup" aria-label="Host Transport Backend">
            <button type="button" class="oneui-seg-btn focusable is-active" data-host-backend="vibepollo-native">Vibepollo WebRTC (:47990 / :47991)</button>
            <button type="button" class="oneui-seg-btn focusable" data-host-backend="ws-gateway">WS 8000 Gateway</button>
          </div>
        </div>
        <label class="host-field" for="host-name-input">
          <span>Display Name</span>
          <input id="host-name-input" class="oneui-input focusable" type="text" placeholder="Gaming PC">
        </label>
        <div id="host-url-group" class="host-field">
          <div class="host-token-head">
            <label for="host-url-input">Vibepollo Base URL</label>
            <div class="host-url-actions">
              <button id="host-scan-lan-btn" class="oneui-pill-btn oneui-pill-sm host-scan-lan-btn focusable" type="button">
                <span class="ui-icon" data-icon="wifi" data-icon-size="15" aria-hidden="true"></span>
                <span>Scan LAN</span>
              </button>
              <button id="host-pair-qr-btn" class="oneui-pill-btn oneui-pill-sm host-pair-qr-btn focusable" type="button">
                <span class="ui-icon" data-icon="qr-code" data-icon-size="15" aria-hidden="true"></span>
                <span>Pair via QR / PIN</span>
              </button>
            </div>
          </div>
          <input id="host-url-input" class="oneui-input focusable" type="text" placeholder="http://10.0.0.x:47991 or /vibepollo-api">
          <small id="host-scan-status" class="host-field-note host-scan-status" hidden aria-live="polite"></small>
          <small class="host-field-note">Use <code>http://&lt;pc-ip&gt;:47991</code> via the Windows LAN Bridge on Smart TV, <code>/vibepollo-api</code> via Vite proxy, or <code>https://&lt;host&gt;:47990</code>.</small>
        </div>
        <label id="host-token-group" class="host-field" for="host-token-input">
          <div class="host-token-head">
            <span>Scoped API Token (Bearer)</span>
            <button id="host-clear-token-btn" class="oneui-pill-btn oneui-pill-sm host-clear-token-btn focusable" type="button" hidden>Clear Token</button>
          </div>
          <input id="host-token-input" class="oneui-input focusable" type="password" placeholder="Paste token from Vibepollo Web UI -> API Tokens">
          <small id="host-token-saved-note" class="host-field-note host-token-saved-note" hidden>API token saved. Leave blank to keep your existing token, or enter a new token to replace it.</small>
        </label>
        <label id="host-mac-group" class="host-field" for="host-mac-input">
          <span>Wake-on-LAN MAC Address (Optional)</span>
          <input id="host-mac-input" class="oneui-input focusable" type="text" placeholder="AA:BB:CC:DD:EE:FF">
        </label>
        <div id="host-ws-group" class="host-form" hidden>
          <label class="host-field" for="host-ws-ip-input">
            <span>Gateway IPv4 Address</span>
            <input id="host-ws-ip-input" class="oneui-input focusable" type="text" placeholder="192.168.1.100">
          </label>
          <label class="host-field" for="host-ws-port-input">
            <span>WebSocket Port</span>
            <input id="host-ws-port-input" class="oneui-input focusable" type="number" value="8000" min="1" max="65535">
          </label>
        </div>
        <p id="host-editor-error" class="modal-error" hidden></p>
        <div class="modal-actions">
          <button id="host-editor-cancel" class="oneui-btn-secondary focusable" type="button">Cancel</button>
          <button id="host-editor-save" class="oneui-btn-primary focusable" type="button">Save Host</button>
        </div>
      </div>
    </section>
  </div>

  <!-- Active Session Conflict Modal -->
  <div id="session-conflict-dialog" class="modal-backdrop" hidden role="dialog" aria-modal="true" aria-label="Active session conflict">
    <section class="modal-panel">
      <h2>Active Session Conflict</h2>
      <p id="conflict-summary" class="modal-sub">Another session is currently active on this host.</p>
      <div id="conflict-server-error" class="conflict-error-box">RTSP session already active</div>
      <div class="modal-actions">
        <button id="conflict-cancel-btn" class="oneui-btn-secondary focusable" type="button">Cancel</button>
        <button id="conflict-force-btn" class="oneui-btn-danger focusable" type="button">Force Quit Active Session &amp; Launch</button>
      </div>
    </section>
  </div>

  <!-- Virtual Display Capture Locked Recovery Modal -->
  <div id="display-lock-dialog" class="modal-backdrop" hidden role="dialog" aria-modal="true" aria-label="Virtual display capture locked">
    <section class="modal-panel">
      <h2>Virtual Display Capture Locked</h2>
      <p id="display-lock-summary" class="modal-sub">Windows virtual display capture is still locked by an earlier session even after automatic release retries.</p>
      <div id="display-lock-error" class="conflict-error-box">The previous app's display is still being released; retry after its capture stops</div>
      <p id="display-lock-perm-note" class="modal-error" hidden></p>
      <div class="modal-actions">
        <button id="display-lock-cancel-btn" class="oneui-btn-secondary focusable" type="button">Cancel</button>
        <button id="display-lock-restart-btn" class="oneui-btn-danger focusable" type="button">Force Close &amp; Restart Service</button>
      </div>
    </section>
  </div>

  <!-- RFC 8628 LAN Bridge SVG QR Code + 4-Digit PIN Pairing Modal -->
  <div id="bridge-pair-dialog" class="modal-backdrop" hidden role="dialog" aria-modal="true" aria-labelledby="bridge-pair-heading">
    <section class="modal-panel bridge-pair-panel">
      <div class="bridge-pair-header">
        <div>
          <p class="bridge-pair-eyebrow">LAN BRIDGE PAIRING</p>
          <h2 id="bridge-pair-heading">Pair with <span id="bridge-pair-host-name">Vibepollo PC</span></h2>
        </div>
        <span id="bridge-pair-countdown" class="bridge-pair-countdown">Expires in 5:00</span>
      </div>

      <div class="bridge-pair-body">
        <div class="bridge-pair-qr-card">
          <div id="bridge-pair-qr-slot" class="bridge-pair-qr-slot"></div>
        </div>

        <div class="bridge-pair-details">
          <p class="bridge-pair-step">1. Scan the QR code with your phone camera, or open:</p>
          <div id="bridge-pair-url" class="bridge-pair-url">http://10.0.0.x:47991/pair</div>

          <p class="bridge-pair-step">2. Confirm this 4-digit PIN and approve on your phone:</p>
          <div id="bridge-pair-pin" class="bridge-pair-pin">— — — —</div>

          <p id="bridge-pair-status" class="bridge-pair-status" role="status" aria-live="polite">Contacting Vibepollo LAN Bridge…</p>
        </div>
      </div>

      <div class="modal-actions bridge-pair-actions">
        <button id="bridge-pair-cancel-btn" class="oneui-btn-secondary focusable" type="button">Cancel</button>
        <button id="bridge-pair-manual-btn" class="oneui-btn-secondary focusable" type="button">Enter Token Manually</button>
        <button id="bridge-pair-refresh-btn" class="oneui-btn-primary focusable" type="button">Refresh Code</button>
      </div>
    </section>
  </div>

  <!-- WS Gateway Pair Modal -->
  <div id="gateway-pair-dialog" class="modal-backdrop" hidden role="dialog" aria-modal="true" aria-label="Pair with WS host">
    <section class="modal-panel">
      <h2>Pair with Host</h2>
      <p class="modal-sub">Open Sunshine Web UI &rsaquo; PIN, select Cynthia-Tizen, and enter this PIN:</p>
      <div id="pair-pin-display" class="pair-pin-display">0000</div>
      <div class="modal-actions">
        <button id="gateway-pair-cancel" class="oneui-btn-secondary focusable" type="button">Cancel</button>
      </div>
    </section>
  </div>

  <!-- Interactive 2.4GHz USB Dongle & Controller Remapper Modal -->
  <div id="remapper-dialog" class="modal-backdrop" hidden role="dialog" aria-modal="true" aria-label="Controller Remapper">
    <section class="modal-panel remapper-panel">
      <h2>Controller Profiles &amp; 2.4GHz Remapper</h2>
      <p id="remap-controller-id" class="remap-controller-id">Detecting controller…</p>
      <div class="remap-sliders-grid">
        <div class="remap-slider-field">
          <span class="remap-slider-head"><span>Layout Preset</span></span>
          <button id="remap-preset-btn" class="picker-trigger focusable" type="button">
            <span class="picker-trigger-value">Standard / Xbox</span>
            <span class="picker-trigger-chevron ui-icon" data-icon="chevron-down" data-icon-size="18" aria-hidden="true"></span>
          </button>
        </div>
        <div class="remap-slider-field">
          <span class="remap-slider-head"><span>Rumble Motor Swap (L / R)</span></span>
          <button id="remap-rumble-swap-btn" class="picker-trigger focusable" type="button">
            <span class="picker-trigger-value">Normal (Strong=Left, Weak=Right)</span>
            <span class="picker-trigger-chevron ui-icon" data-icon="chevron-down" data-icon-size="18" aria-hidden="true"></span>
          </button>
        </div>
        <label class="remap-slider-field" for="remap-inner-dz">
          <span class="remap-slider-head"><span>Inner Stick Deadzone</span><span id="remap-inner-dz-val" class="oneui-slider-readout">8%</span></span>
          <input id="remap-inner-dz" class="oneui-slider focusable" type="range" min="0" max="30" step="1" value="8">
        </label>
        <label class="remap-slider-field" for="remap-outer-dz">
          <span class="remap-slider-head"><span>Outer Stick Deadzone</span><span id="remap-outer-dz-val" class="oneui-slider-readout">98%</span></span>
          <input id="remap-outer-dz" class="oneui-slider focusable" type="range" min="75" max="100" step="1" value="98">
        </label>
        <label class="remap-slider-field" for="remap-rumble-gain">
          <span class="remap-slider-head"><span>Rumble Intensity Gain</span><span id="remap-rumble-gain-val" class="oneui-slider-readout">100%</span></span>
          <input id="remap-rumble-gain" class="oneui-slider focusable" type="range" min="0" max="100" step="5" value="100">
        </label>
        <label class="remap-slider-field" for="remap-mouse-speed">
          <span class="remap-slider-head"><span>Stick-Mouse Speed</span><span id="remap-mouse-speed-val" class="oneui-slider-readout">1.00x</span></span>
          <input id="remap-mouse-speed" class="oneui-slider focusable" type="range" min="40" max="250" step="5" value="100">
        </label>
      </div>
      <p id="remap-capture-hint" class="remap-capture-hint" hidden></p>
      <div id="remap-buttons-grid" class="remap-buttons-grid"></div>
      <div class="modal-actions">
        <button id="remap-reset-btn" class="oneui-btn-danger focusable" type="button">Reset Profile</button>
        <button id="remap-close-btn" class="oneui-btn-primary focusable" type="button">Done</button>
      </div>
    </section>
  </div>

  <!-- Root Home Screen Exit Confirmation Modal -->
  <div id="exit-app-dialog" class="modal-backdrop" hidden role="dialog" aria-modal="true" aria-labelledby="exit-app-heading">
    <section class="modal-panel exit-app-panel">
      <h2 id="exit-app-heading">Exit Cynthia?</h2>
      <p class="modal-sub">Are you sure you want to close the application?</p>
      <div class="modal-actions">
        <button id="exit-app-cancel-btn" class="oneui-btn-secondary focusable" type="button">Cancel</button>
        <button id="exit-app-confirm-btn" class="oneui-btn-danger focusable" type="button">Exit</button>
      </div>
    </section>
  </div>

  <!-- Shared Controller-Native Picker Popover (Remapper Presets) -->
  <div id="picker-popover" class="picker-popover-backdrop" hidden role="dialog" aria-modal="true" aria-labelledby="picker-heading">
    <section class="picker-popover-panel">
      <h2 id="picker-heading">Select option</h2>
      <div id="picker-options-list" class="picker-options-list" role="listbox"></div>
      <p class="menu-hint"><kbd>A / OK</kbd> Select &nbsp; <kbd>B / Back</kbd> Cancel</p>
    </section>
  </div>

  <!-- Persistent Bottom-Right Contextual Action Pill Bar (Strictly display: none !important during active stream) -->
  <footer id="control-hints" class="oneui-hint-capsule" aria-label="Controller and remote hints">
    <span class="hint-chip"><kbd>A</kbd><span>Launch</span></span>
    <span class="hint-chip"><kbd>Y</kbd><span>Host Menu</span></span>
  </footer>

  <div id="toast-region" class="toast-region" aria-live="polite" aria-atomic="true"></div>
  <div id="playback-prompt" class="playback-prompt" hidden>Press OK to start audio</div>`;

export function renderAppShellMarkup(adapter) {
  const a = adapter || {};
  const appName = escapeHtml(a.appName || "Cynthia");
  const designSystem = escapeHtml(a.designSystemLabel || "One UI TV × Cynthia");
  const fpsHint = escapeHtml(
    a.fpsHintText ||
      "Stream refresh cadence (60 FPS recommended on Smart TVs for lowest WebRTC latency)"
  );
  return RAW_SHELL_TEMPLATE
    .replace(
      '<img class="brand-mark" src="assets/cynthia-icon.svg" alt="">',
      renderCynthiaEmblem(28, "brand-mark", "topbar")
    )
    .replace(
      '<img class="empty-host-mark" src="assets/cynthia-icon.svg" alt="">',
      renderCynthiaEmblem(56, "empty-host-mark", "empty")
    )
    .replace(
      '<img class="launching-mark" src="assets/cynthia-icon.svg" alt="">',
      renderCynthiaEmblem(64, "launching-mark", "launch")
    )
    .replace(
      '<div class="radial-hint-bar">Stick / D-Pad: Select &nbsp;•&nbsp; A / OK: Confirm &nbsp;•&nbsp; B / Back: Close</div>',
      '<div class="radial-hint-bar">' +
        renderCynthiaEmblem(18, "radial-hint-emblem", "radial-hint") +
        '<span>Stick / D-Pad: Select &nbsp;•&nbsp; A / OK: Confirm &nbsp;•&nbsp; B / Back: Close</span></div>'
    )
    .replace(/Cynthia-Tizen/g, appName)
    .replace(/One UI Tizen 2026 × Cynthia TV/g, designSystem)
    .replace(
      /Stream refresh cadence \(60 FPS recommended on Samsung Tizen TVs for lowest WebRTC latency\)/g,
      fpsHint
    );
}

export function ensureAppShellMounted(adapter, targetEl) {
  if (typeof document === "undefined") return false;
  if (document.getElementById("home-screen")) {
    return false;
  }
  const host = targetEl || document.body;
  if (!host) return false;
  host.insertAdjacentHTML("afterbegin", renderAppShellMarkup(adapter));
  return true;
}
