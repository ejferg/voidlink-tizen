/**
 * Pure Unified Home Dashboard State Helpers (Chrome 79/80 safe)
 *
 * 1:1 parity with Android TV `AppLibraryPartitioner`, `ContextualHintResolver`,
 * and Option B single-pill Host Selector presentation.
 */

const KNOWN_UTILITY_TITLES = [
  "desktop",
  "windows desktop",
  "playnite",
  "playnite fullscreen",
  "steam big picture",
  "steam",
  "remote monitor",
  "remote input",
  "big picture",
  "vibepollo",
  "apollo",
  "sunshine",
  "moonlight",
  "virtual display",
];

const UTILITY_PRIORITY = [
  "desktop",
  "playnite",
  "steam big picture",
  "remote monitor",
  "remote input",
];

function trimLower(val) {
  return String(val == null ? "" : val).trim().toLowerCase();
}

export function isExplicitSyncedGame(app) {
  if (!app || typeof app !== "object") return false;
  if (
    String(app.steamId || "").trim() ||
    String(app.playniteId || "").trim() ||
    String(app.lutrisId || "").trim()
  ) {
    return true;
  }
  if (app.libraryManaged === true) return true;
  const cmdLower = trimLower(app.cmd);
  if (
    cmdLower.indexOf("steam://rungameid/") !== -1 ||
    cmdLower.indexOf("playnite://") !== -1 ||
    cmdLower.indexOf("lutris:rungame") !== -1 ||
    cmdLower.indexOf("com.epicgames.launcher://") !== -1
  ) {
    return true;
  }
  return false;
}

export function isUtilityOrLauncher(app) {
  if (!app || typeof app !== "object") return true;
  if (String(app.remoteSession || "").trim()) return true;
  if (isExplicitSyncedGame(app)) return false;

  const titleLower = trimLower(app.title || app.name);
  if (KNOWN_UTILITY_TITLES.indexOf(titleLower) !== -1) return true;
  if (
    titleLower.indexOf("remote input") !== -1 ||
    titleLower.indexOf("remote monitor") !== -1 ||
    titleLower.indexOf("big picture") !== -1
  ) {
    return true;
  }

  if (Array.isArray(app.detached)) {
    for (let i = 0; i < app.detached.length; i += 1) {
      const lower = trimLower(app.detached[i]);
      if (
        lower.indexOf("steam://open/bigpicture") !== -1 ||
        lower.indexOf("playnite") !== -1
      ) {
        return true;
      }
    }
  }
  return false;
}

function utilityOrderRank(app) {
  const rs = trimLower(app && app.remoteSession);
  if (rs === "monitor") return 3;
  if (rs === "input") return 4;
  const titleLower = trimLower(app && (app.title || app.name));
  const exactIdx = UTILITY_PRIORITY.indexOf(titleLower);
  if (exactIdx >= 0) return exactIdx;
  if (titleLower.indexOf("desktop") !== -1) return 0;
  if (titleLower.indexOf("playnite") !== -1) return 1;
  if (titleLower.indexOf("big picture") !== -1 || titleLower === "steam") return 2;
  if (titleLower.indexOf("remote monitor") !== -1) return 3;
  if (titleLower.indexOf("remote input") !== -1) return 4;
  return 10;
}

/**
 * Partitions GET /api/apps entries into Utilities & Launchers vs. Synced Games.
 */
export function partitionAppLibrary(apps) {
  const list = Array.isArray(apps) ? apps : [];
  const rawUtilities = [];
  const games = [];

  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (isUtilityOrLauncher(item)) {
      rawUtilities.push({ item: item, idx: i, rank: utilityOrderRank(item) });
    } else {
      games.push(item);
    }
  }

  rawUtilities.sort(function (a, b) {
    if (a.rank !== b.rank) return a.rank - b.rank;
    return a.idx - b.idx;
  });

  const utilities = [];
  for (let i = 0; i < rawUtilities.length; i += 1) {
    utilities.push(rawUtilities[i].item);
  }

  return {
    utilities: utilities,
    games: games,
    hasSyncedGames: games.length > 0,
  };
}

/**
 * Capability micro-tag rendered in uppercase Space Grotesk `#A9B8FF` ONLY on
 * dedicated utility apps (`INPUT` on Remote Input, `MONITOR` on Remote Monitor).
 * Regular launchers (Desktop, Playnite, Steam Big Picture) and games return "".
 */
export function resolveAppCapabilityTag(app) {
  if (!app || typeof app !== "object") return "";
  const rs = trimLower(app.remoteSession);
  if (rs === "input") return "INPUT";
  if (rs === "monitor") return "MONITOR";
  if (rs) return rs.toUpperCase();

  const titleLower = trimLower(app.title || app.name);
  if (titleLower === "remote input" || titleLower.indexOf("remote input") !== -1) {
    return "INPUT";
  }
  if (titleLower === "remote monitor" || titleLower.indexOf("remote monitor") !== -1) {
    return "MONITOR";
  }
  return "";
}

function isTailscaleHostString(value) {
  const raw = trimLower(value);
  if (!raw) return false;
  if (raw.indexOf(".ts.net") !== -1 || raw.indexOf("tailscale") !== -1) {
    return true;
  }
  const m = raw.match(/\b100\.(\d{1,3})\.\d{1,3}\.\d{1,3}\b/);
  if (m) {
    const second = Number(m[1]);
    return second >= 64 && second <= 127;
  }
  return false;
}

export function resolveHostTransportSubtitle(host) {
  if (!host || typeof host !== "object") return "Offline";
  if (host.backend === "ws-gateway") {
    const port = Number(host.port) || 8000;
    if (isTailscaleHostString(host.host) || isTailscaleHostString(host.name)) {
      return "Tailscale :" + String(port);
    }
    return "WS :" + String(port) + " LAN";
  }

  const baseUrl = String(host.baseUrl || "").trim();
  const isTailscale =
    isTailscaleHostString(baseUrl) || isTailscaleHostString(host.name);
  const portMatch = baseUrl.match(/:(\d{2,5})(?:\/|$)/);
  const port = portMatch ? portMatch[1] : "47990";

  if (isTailscale) {
    return "Tailscale :" + port;
  }
  if (port === "47991") {
    return "Direct :47991 LAN";
  }
  return "Direct :" + port + " LAN";
}

/**
 * Resolves status dot color and Space Grotesk subtitle for the top-left Host Pill
 * and Switch Gaming PC modal rows:
 *  - online:  `#22C55E` + transport subtitle (`Direct :47990 LAN` / `Tailscale :47990`)
 *  - warning: `#FDE047` + `Bridge Online` / `Pair Required` / `Connecting…`
 *  - offline: `#7E88B0` + `Offline`
 */
export function resolveHostStatusPresentation(host, runtimeState) {
  const status = runtimeState && runtimeState.state ? runtimeState.state : "unknown";
  const transportLabel = resolveHostTransportSubtitle(host);

  if (status === "online") {
    return {
      tone: "online",
      dotColor: "#22C55E",
      subtitle: transportLabel,
    };
  }
  if (status === "bridge-only") {
    return {
      tone: "warning",
      dotColor: "#FDE047",
      subtitle: "Bridge Online",
    };
  }
  if (status === "auth-needed") {
    return {
      tone: "warning",
      dotColor: "#FDE047",
      subtitle: "Pair Required",
    };
  }
  if (status === "connecting") {
    return {
      tone: "warning",
      dotColor: "#FDE047",
      subtitle: "Connecting…",
    };
  }
  if (status === "offline") {
    return {
      tone: "offline",
      dotColor: "#7E88B0",
      subtitle: "Offline",
    };
  }

  // Fallback for non-active saved hosts not yet probed
  const isNative = !host || host.backend !== "ws-gateway";
  const hasAuth = host ? (isNative ? Boolean(host.apiToken) : Boolean(host.clientId)) : false;
  if (!hasAuth) {
    return {
      tone: "warning",
      dotColor: "#FDE047",
      subtitle: "Pair Required",
    };
  }
  return {
    tone: "offline",
    dotColor: "#7E88B0",
    subtitle: transportLabel,
  };
}

/**
 * Pure contextual bottom-right pill bar hint resolver.
 * Matches Android TV `ContextualHintResolver` 1:1.
 */
export function resolveContextualHints(context) {
  const ctx = context || {};
  if (ctx.isStreaming) {
    return [];
  }
  if (ctx.isLaunching) {
    return [{ key: "B", label: "Cancel" }];
  }
  if (ctx.activeModal === "switch-host") {
    return [
      { key: "A", label: "Switch PC" },
      { key: "Y", label: "Host Menu" },
      { key: "B", label: "Back" },
    ];
  }
  if (ctx.activeModal) {
    return [
      { key: "A", label: "Select" },
      { key: "B", label: "Back" },
    ];
  }
  if (ctx.view === "settings") {
    return [
      { key: "A", label: "Select" },
      { key: "B", label: "Back" },
    ];
  }

  const hostCount = Math.max(0, Number(ctx.hostCount) || 0);
  const hasHost = hostCount > 0;
  const focusZone = ctx.focusZone || "app-card";

  if (focusZone === "app-card") {
    const hints = [
      { key: "A", label: ctx.focusedAppRunning ? "Resume" : "Launch" },
    ];
    if (ctx.hasRunningApp) {
      hints.push({ key: "X", label: "Quit App" });
    }
    if (hasHost) {
      hints.push({ key: "Y", label: "Host Menu" });
    }
    return hints;
  }

  if (focusZone === "host-pill") {
    if (hostCount > 1) {
      return [
        { key: "A", label: "Switch PC" },
        { key: "Y", label: "Host Menu" },
        { key: "X", label: "Refresh" },
      ];
    }
    if (hostCount === 1) {
      return [
        { key: "A", label: "Host Menu" },
        { key: "X", label: "Refresh" },
      ];
    }
    return [
      { key: "A", label: "Select" },
      { key: "X", label: "Refresh" },
    ];
  }

  // Top-right header pills or empty-state CTA
  const headerHints = [{ key: "A", label: "Select" }];
  if (hasHost) {
    headerHints.push({ key: "Y", label: "Host Menu" });
  }
  headerHints.push({ key: "X", label: "Refresh" });
  return headerHints;
}

/**
 * Resolves any legacy `/hosts` or `#hosts` route cleanly back to the root unified Home view.
 * Safe under `file://` (Tizen / webOS) and `/play/` (Bridge subpath).
 */
export function normalizeLegacyHomeRoute(locationObj, historyObj) {
  const loc =
    locationObj !== undefined
      ? locationObj
      : typeof window !== "undefined"
        ? window.location
        : null;
  const hist =
    historyObj !== undefined
      ? historyObj
      : typeof window !== "undefined"
        ? window.history
        : null;
  if (!loc) return false;

  const protocol = String(loc.protocol || "");
  const pathname = String(loc.pathname || "");
  const search = String(loc.search || "");
  const hash = String(loc.hash || "");

  const hasLegacyHash = /^#\/?hosts\/?$/i.test(hash);
  const hasLegacyPath = /\/hosts\/?$/i.test(pathname);
  if (!hasLegacyHash && !hasLegacyPath) return false;

  const nextPath = hasLegacyPath
    ? pathname.replace(/\/hosts\/?$/i, "/") || "/"
    : pathname;
  const nextHash = hasLegacyHash ? "" : hash;

  if (
    hist &&
    typeof hist.replaceState === "function" &&
    (protocol === "http:" || protocol === "https:")
  ) {
    try {
      hist.replaceState(null, "", nextPath + search + nextHash);
    } catch (_err) {}
  } else if (hasLegacyHash) {
    try {
      loc.hash = "";
    } catch (_err) {}
  }
  return true;
}
