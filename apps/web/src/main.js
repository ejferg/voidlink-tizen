// Cynthia Web standalone browser / PWA entry point (also served via Bridge /play)
import { createWebPlatformAdapter } from "./web-adapter.js";

const webAdapter = createWebPlatformAdapter();
// Apply environment classes synchronously before first paint.
webAdapter.applyEnvironmentClasses();

import "@cynthia/client-ui/styles.css";

import { BACKENDS, mountCynthiaApp } from "@cynthia/client-ui";
import { BRIDGE_PING_PATH } from "@cynthia/core";

/**
 * When served directly from `@cynthia/bridge` at `/play/`, automatically seed
 * the same-origin Bridge host if the user has no saved hosts yet (non-destructive).
 */
async function maybeSeedSameOriginBridge(app) {
  const hostStore = app && app.hostStore;
  if (!hostStore || typeof hostStore.list !== "function") return;
  if (hostStore.list().length > 0) return;
  if (typeof window === "undefined" || !window.location) return;
  const pathname = String(window.location.pathname || "");
  if (!/^\/play(?:\/|$)/.test(pathname)) return;
  const origin = String(window.location.origin || "").replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(origin)) return;

  try {
    const res = await fetch(origin + BRIDGE_PING_PATH, { method: "GET" });
    if (!res || !res.ok) return;
    const data = await res.json();
    const isBridge = Boolean(
      data &&
        (data.bridge === "ok" ||
          data.vibepollo === true ||
          (data.vibepollo && typeof data.vibepollo === "object"))
    );
    if (!isBridge || hostStore.list().length > 0) return;
    hostStore.upsert({
      id: "vp:" + origin.toLowerCase(),
      backend: BACKENDS.VIBEPOLLO_NATIVE,
      name:
        typeof data.hostname === "string" && data.hostname.trim()
          ? data.hostname.trim()
          : "Vibepollo Bridge",
      baseUrl: origin,
      apiToken: "",
    });
    if (typeof app.reloadHosts === "function") {
      app.reloadHosts();
    }
  } catch (_err) {}
}

function boot() {
  const app = mountCynthiaApp(webAdapter);
  if (app && app.hostStore) {
    maybeSeedSameOriginBridge(app).catch(function () {});
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}
