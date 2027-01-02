import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  normalizeLegacyHomeRoute,
  partitionAppLibrary,
  resolveAppCapabilityTag,
  resolveContextualHints,
  resolveHostStatusPresentation,
} from "../src/cynthia-ui/home-model.js";

describe("@cynthia/client-ui unified Home model (partitioner, host pill, contextual hints, routes)", () => {
  it("partitions utilities/launchers vs synced games and orders utilities canonically", () => {
    const apps = [
      { id: "10", title: "Elden Ring", steamId: "1245620", running: false },
      { id: "5", title: "Remote Input", remoteSession: "input", running: false },
      { id: "3", title: "Steam Big Picture", detached: ["steam://open/bigpicture"], running: false },
      { id: "11", title: "Cyberpunk 2077", playniteId: "pn-2077", running: true },
      { id: "4", title: "Remote Monitor", remoteSession: "monitor", running: false },
      { id: "1", title: "Desktop", running: false },
      { id: "2", title: "Playnite", running: false },
      { id: "12", title: "Hades II", cmd: "steam://rungameid/1145350", running: false },
    ];

    const res = partitionAppLibrary(apps);
    assert.equal(res.hasSyncedGames, true);
    assert.deepEqual(
      res.utilities.map((a) => a.title),
      ["Desktop", "Playnite", "Steam Big Picture", "Remote Monitor", "Remote Input"]
    );
    assert.deepEqual(
      res.games.map((a) => a.title),
      ["Elden Ring", "Cyberpunk 2077", "Hades II"]
    );

    const utilsOnly = partitionAppLibrary([
      { id: "1", title: "Desktop" },
      { id: "2", title: "Playnite" },
      { id: "3", title: "Remote Input", remoteSession: "input" },
    ]);
    assert.equal(utilsOnly.hasSyncedGames, false);
    assert.equal(utilsOnly.games.length, 0);
    assert.equal(utilsOnly.utilities.length, 3);
  });

  it("renders uppercase capability micro-tags ONLY on dedicated utility apps", () => {
    assert.equal(resolveAppCapabilityTag({ title: "Remote Input", remoteSession: "input" }), "INPUT");
    assert.equal(resolveAppCapabilityTag({ title: "Remote Monitor", remoteSession: "monitor" }), "MONITOR");
    assert.equal(resolveAppCapabilityTag({ title: "Desktop", virtualDisplay: true }), "");
    assert.equal(resolveAppCapabilityTag({ title: "Playnite", virtualDisplay: true, running: true }), "");
    assert.equal(resolveAppCapabilityTag({ title: "Steam Big Picture" }), "");
    assert.equal(resolveAppCapabilityTag({ title: "Elden Ring", steamId: "1245620", running: true }), "");
  });

  it("resolves host status dot color and Space Grotesk connection subtitle", () => {
    const lanHost = { backend: "vibepollo-native", baseUrl: "https://192.168.1.50:47990", apiToken: "tok" };
    assert.deepEqual(resolveHostStatusPresentation(lanHost, { state: "online" }), {
      tone: "online",
      dotColor: "#22C55E",
      subtitle: "Direct :47990 LAN",
    });

    const tsHost = { backend: "vibepollo-native", baseUrl: "https://100.88.12.4:47990", apiToken: "tok" };
    assert.deepEqual(resolveHostStatusPresentation(tsHost, { state: "online" }), {
      tone: "online",
      dotColor: "#22C55E",
      subtitle: "Tailscale :47990",
    });

    assert.deepEqual(resolveHostStatusPresentation(lanHost, { state: "bridge-only" }), {
      tone: "warning",
      dotColor: "#FDE047",
      subtitle: "Bridge Online",
    });

    assert.deepEqual(resolveHostStatusPresentation(lanHost, { state: "offline" }), {
      tone: "offline",
      dotColor: "#7E88B0",
      subtitle: "Offline",
    });
  });

  it("resolves contextual bottom-right hints dynamically across every focus & modal state", () => {
    // Active stream -> completely empty (hidden)
    assert.deepEqual(resolveContextualHints({ isStreaming: true, view: "home" }), []);

    // Home: app card focused, no running app -> (A) Launch • (Y) Host Menu (no Back, no RT)
    assert.deepEqual(
      resolveContextualHints({
        view: "home",
        focusZone: "app-card",
        focusedAppRunning: false,
        hasRunningApp: false,
        hostCount: 1,
      }),
      [
        { key: "A", label: "Launch" },
        { key: "Y", label: "Host Menu" },
      ]
    );

    // Home: app card focused, running app -> (A) Resume • (X) Quit App • (Y) Host Menu
    assert.deepEqual(
      resolveContextualHints({
        view: "home",
        focusZone: "app-card",
        focusedAppRunning: true,
        hasRunningApp: true,
        hostCount: 1,
      }),
      [
        { key: "A", label: "Resume" },
        { key: "X", label: "Quit App" },
        { key: "Y", label: "Host Menu" },
      ]
    );

    // Home: Host Pill focused (1 host vs >1 hosts)
    assert.deepEqual(
      resolveContextualHints({ view: "home", focusZone: "host-pill", hostCount: 1 }),
      [
        { key: "A", label: "Host Menu" },
        { key: "X", label: "Refresh" },
      ]
    );
    assert.deepEqual(
      resolveContextualHints({ view: "home", focusZone: "host-pill", hostCount: 2 }),
      [
        { key: "A", label: "Switch PC" },
        { key: "Y", label: "Host Menu" },
        { key: "X", label: "Refresh" },
      ]
    );

    // Home: Top-right header pills focused
    assert.deepEqual(
      resolveContextualHints({ view: "home", focusZone: "header-action", hostCount: 1 }),
      [
        { key: "A", label: "Select" },
        { key: "Y", label: "Host Menu" },
        { key: "X", label: "Refresh" },
      ]
    );

    // Switch Gaming PC modal
    assert.deepEqual(
      resolveContextualHints({ view: "home", activeModal: "switch-host", hostCount: 2 }),
      [
        { key: "A", label: "Switch PC" },
        { key: "Y", label: "Host Menu" },
        { key: "B", label: "Back" },
      ]
    );

    // Other modals & Settings
    assert.deepEqual(
      resolveContextualHints({ view: "home", activeModal: "host-menu", hostCount: 1 }),
      [
        { key: "A", label: "Select" },
        { key: "B", label: "Back" },
      ]
    );
    assert.deepEqual(
      resolveContextualHints({ view: "settings", hostCount: 1 }),
      [
        { key: "A", label: "Select" },
        { key: "B", label: "Back" },
      ]
    );
  });

  it("normalizes legacy /hosts and #hosts routes cleanly without throwing", () => {
    let replacedUrl = null;
    const mockHistory = {
      replaceState: (_s, _t, url) => {
        replacedUrl = url;
      },
    };
    const changedPath = normalizeLegacyHomeRoute(
      { protocol: "https:", pathname: "/play/hosts", search: "?tv=1", hash: "" },
      mockHistory
    );
    assert.equal(changedPath, true);
    assert.equal(replacedUrl, "/play/?tv=1");

    replacedUrl = null;
    const changedHash = normalizeLegacyHomeRoute(
      { protocol: "http:", pathname: "/", search: "", hash: "#hosts" },
      mockHistory
    );
    assert.equal(changedHash, true);
    assert.equal(replacedUrl, "/");

    assert.equal(
      normalizeLegacyHomeRoute(
        { protocol: "file:", pathname: "/index.html", search: "", hash: "" },
        mockHistory
      ),
      false
    );
  });
});
