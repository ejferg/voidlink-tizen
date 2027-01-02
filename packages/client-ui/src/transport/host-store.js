/**
 * Persistent Host Store for Cynthia (Chrome 79/80 safe)
 *
 * Uses an isolated storage key (`cynthia_tizen_hosts_v1`) completely separate
 * from app settings (`cynthia_tizen_settings_v1`) so saving Video/Controller/Audio
 * preferences can never reset hosts or Bearer API tokens.
 *
 * Guarantees:
 *  - Auto-loads from storage on creation (survives page refresh & Vite HMR).
 *  - Seamlessly migrates existing entries from `cynthia.tizen.hosts.v1` and
 *    legacy `moonlight-webrtc.client.gateways.v1`.
 *  - Matches existing hosts by `id` OR normalized `baseUrl` / `host:port`.
 *  - NEVER clobbers an existing saved `apiToken` with an empty string unless
 *    `options.clearToken === true` is explicitly requested.
 */

export const BACKENDS = Object.freeze({
  VIBEPOLLO_NATIVE: "vibepollo-native",
  WS_GATEWAY: "ws-gateway",
});

export const HOSTS_STORAGE_KEY = "cynthia_tizen_hosts_v1";
const PREV_HOSTS_STORAGE_KEY = "cynthia.tizen.hosts.v1";
const LEGACY_GATEWAY_KEY = "moonlight-webrtc.client.gateways.v1";

function sanitizeBaseUrl(raw) {
  const trimmed = String(raw || "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (trimmed.indexOf("/") === 0) {
    return trimmed; // Relative dev proxy path like "/vibepollo-api"
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (/:47991$/.test(trimmed)) {
    return "http://" + trimmed;
  }
  return "https://" + trimmed;
}

function extractToken(candidate) {
  if (!candidate || typeof candidate !== "object") return "";
  const raw =
    typeof candidate.apiToken === "string"
      ? candidate.apiToken
      : typeof candidate.token === "string"
        ? candidate.token
        : typeof candidate.bearerToken === "string"
          ? candidate.bearerToken
          : "";
  return raw.trim();
}

export function normalizeHostProfile(candidate) {
  if (!candidate || typeof candidate !== "object") {
    return null;
  }
  const backend =
    candidate.backend === BACKENDS.WS_GATEWAY
      ? BACKENDS.WS_GATEWAY
      : BACKENDS.VIBEPOLLO_NATIVE;

  if (backend === BACKENDS.VIBEPOLLO_NATIVE) {
    const baseUrl = sanitizeBaseUrl(candidate.baseUrl || candidate.url || candidate.endpoint);
    if (!baseUrl) return null;
    const id =
      typeof candidate.id === "string" && candidate.id.trim()
        ? candidate.id.trim()
        : "vp:" + baseUrl.toLowerCase();
    const name =
      typeof candidate.name === "string" && candidate.name.trim()
        ? candidate.name.trim().slice(0, 96)
        : "Vibepollo (" + baseUrl.replace(/^https?:\/\//i, "") + ")";
    const profile = {
      id: id,
      backend: BACKENDS.VIBEPOLLO_NATIVE,
      name: name,
      baseUrl: baseUrl,
      apiToken: extractToken(candidate),
      clientUuid: typeof candidate.clientUuid === "string" ? candidate.clientUuid.trim() : "",
    };
    if (typeof candidate.macAddress === "string" && candidate.macAddress.trim()) {
      profile.macAddress = candidate.macAddress.trim();
    }
    return profile;
  }

  const host = String(candidate.host || "").trim();
  if (!host) return null;
  const port =
    Number.isInteger(Number(candidate.port)) && Number(candidate.port) > 0 && Number(candidate.port) <= 65535
      ? Number(candidate.port)
      : 8000;
  const id =
    typeof candidate.id === "string" && candidate.id.trim()
      ? candidate.id.trim()
      : "ws:" + host + ":" + String(port);
  const name =
    typeof candidate.name === "string" && candidate.name.trim()
      ? candidate.name.trim().slice(0, 96)
      : "Gateway " + host;
  const profile = {
    id: id,
    backend: BACKENDS.WS_GATEWAY,
    name: name,
    host: host,
    port: port,
  };
  if (typeof candidate.macAddress === "string" && candidate.macAddress.trim()) {
    profile.macAddress = candidate.macAddress.trim();
  }
  if (typeof candidate.clientId === "string" && typeof candidate.clientSecret === "string") {
    profile.clientId = candidate.clientId;
    profile.clientSecret = candidate.clientSecret;
  }
  return profile;
}

export function createHostStore(storage, options) {
  const opts = options || {};
  const primaryKey =
    typeof opts.storageKey === "string" && opts.storageKey.trim()
      ? opts.storageKey.trim()
      : HOSTS_STORAGE_KEY;
  const selectedKey = primaryKey + ":selected";
  const backing = storage || (typeof window !== "undefined" ? window.localStorage : null);
  let hosts = [];
  let selectedHostId = "";

  function loadSelectedHostId() {
    if (!backing) return "";
    try {
      const raw = backing.getItem(selectedKey);
      return typeof raw === "string" ? raw.trim() : "";
    } catch (_err) {
      return "";
    }
  }

  function saveSelectedHostId(id) {
    selectedHostId = typeof id === "string" ? id.trim() : "";
    try {
      if (backing) {
        if (selectedHostId) {
          backing.setItem(selectedKey, selectedHostId);
        } else {
          backing.removeItem(selectedKey);
        }
      }
    } catch (_err) {}
  }

  function save() {
    try {
      if (backing) {
        backing.setItem(primaryKey, JSON.stringify(hosts));
      }
    } catch (_err) {
      // Non-fatal if TV storage is temporarily read-only.
    }
  }

  function findMatchIndex(norm) {
    for (let i = 0; i < hosts.length; i += 1) {
      const h = hosts[i];
      if (h.id === norm.id) return i;
      if (
        h.backend === BACKENDS.VIBEPOLLO_NATIVE &&
        norm.backend === BACKENDS.VIBEPOLLO_NATIVE &&
        h.baseUrl.toLowerCase() === norm.baseUrl.toLowerCase()
      ) {
        return i;
      }
      if (
        h.backend === BACKENDS.WS_GATEWAY &&
        norm.backend === BACKENDS.WS_GATEWAY &&
        h.host.toLowerCase() === norm.host.toLowerCase() &&
        Number(h.port) === Number(norm.port)
      ) {
        return i;
      }
    }
    return -1;
  }

  function readArrayFromKey(key) {
    if (!backing) return null;
    try {
      const raw = backing.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : null;
    } catch (_err) {
      return null;
    }
  }

  function load() {
    hosts = [];
    let migrated = false;

    const primaryList = readArrayFromKey(primaryKey);
    if (primaryList) {
      for (let i = 0; i < primaryList.length; i += 1) {
        const norm = normalizeHostProfile(primaryList[i]);
        if (norm) hosts.push(norm);
      }
    } else {
      // One-time migration from previous key (`cynthia.tizen.hosts.v1`) or legacy gateway key
      const prevList = readArrayFromKey(PREV_HOSTS_STORAGE_KEY);
      if (prevList && prevList.length > 0) {
        for (let i = 0; i < prevList.length; i += 1) {
          const norm = normalizeHostProfile(prevList[i]);
          if (norm) hosts.push(norm);
        }
        migrated = true;
      } else {
        const legacyList = readArrayFromKey(LEGACY_GATEWAY_KEY);
        if (legacyList && legacyList.length > 0) {
          for (let i = 0; i < legacyList.length; i += 1) {
            const norm = normalizeHostProfile(
              Object.assign({}, legacyList[i], { backend: BACKENDS.WS_GATEWAY })
            );
            if (norm) hosts.push(norm);
          }
          migrated = true;
        }
      }
    }

    // Convenience: in Vite dev mode with VIBEPOLLO_URL set, seed a dev-proxy host
    // ONLY if no hosts exist at all. Never overwrite an existing /vibepollo-api entry or its token.
    const hasDevProxy = typeof __VIBEPOLLO_DEV_PROXY__ !== "undefined" && __VIBEPOLLO_DEV_PROXY__;
    if (hosts.length === 0 && hasDevProxy) {
      hosts.push(
        normalizeHostProfile({
          id: "vp:/vibepollo-api",
          backend: BACKENDS.VIBEPOLLO_NATIVE,
          name: "Vibepollo (Tailscale Proxy)",
          baseUrl: "/vibepollo-api",
          apiToken: "",
        })
      );
      save();
    } else if (migrated && hosts.length > 0) {
      save();
    }

    return list();
  }

  function list() {
    return hosts.map(function (h) {
      return Object.assign({}, h);
    });
  }

  function find(id) {
    const match = hosts.find(function (h) {
      return h.id === String(id);
    });
    return match ? Object.assign({}, match) : null;
  }

  function upsert(candidate, options) {
    const opts = options || {};
    const norm = normalizeHostProfile(candidate);
    if (!norm) return null;
    const idx = findMatchIndex(norm);
    if (idx >= 0) {
      const existing = hosts[idx];
      if (norm.backend === BACKENDS.VIBEPOLLO_NATIVE && existing.backend === BACKENDS.VIBEPOLLO_NATIVE) {
        if (!norm.apiToken && existing.apiToken && !opts.clearToken) {
          norm.apiToken = existing.apiToken;
        }
        if (!norm.clientUuid && existing.clientUuid) {
          norm.clientUuid = existing.clientUuid;
        }
        if (!norm.macAddress && existing.macAddress && !opts.clearMacAddress) {
          norm.macAddress = existing.macAddress;
        }
      } else if (norm.backend === BACKENDS.WS_GATEWAY && existing.backend === BACKENDS.WS_GATEWAY) {
        if (!norm.clientId && existing.clientId && !opts.clearToken) norm.clientId = existing.clientId;
        if (!norm.clientSecret && existing.clientSecret && !opts.clearToken) norm.clientSecret = existing.clientSecret;
        if (!norm.macAddress && existing.macAddress && !opts.clearMacAddress) {
          norm.macAddress = existing.macAddress;
        }
      }
      hosts[idx] = norm;
    } else {
      hosts.push(norm);
    }
    save();
    return Object.assign({}, norm);
  }

  function remove(id) {
    const idx = hosts.findIndex(function (h) {
      return h.id === String(id);
    });
    if (idx < 0) return false;
    hosts.splice(idx, 1);
    if (selectedHostId === String(id)) {
      saveSelectedHostId(hosts.length > 0 ? hosts[0].id : "");
    }
    save();
    return true;
  }

  function getSelectedHostId() {
    if (selectedHostId && hosts.some(function (h) { return h.id === selectedHostId; })) {
      return selectedHostId;
    }
    const stored = loadSelectedHostId();
    if (stored && hosts.some(function (h) { return h.id === stored; })) {
      selectedHostId = stored;
      return stored;
    }
    return hosts.length > 0 ? hosts[0].id : "";
  }

  function setSelectedHostId(id) {
    saveSelectedHostId(id || "");
  }

  // Hydrate immediately on creation so stored hosts & tokens are always loaded.
  load();
  selectedHostId = loadSelectedHostId();

  return {
    load: load,
    list: list,
    find: find,
    upsert: upsert,
    remove: remove,
    getSelectedHostId: getSelectedHostId,
    setSelectedHostId: setSelectedHostId,
  };
}
