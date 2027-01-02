/**
 * Cynthia — Unified Monochrome Rounded-Stroke SVG Icon Library
 *
 * Single source of truth for every icon across Radial Menu, PC Toolbox,
 * Settings Rail, Floating Top Pills, Host Cards, App Grid, and Modals.
 * Matches the Radial Menu aesthetic:
 *   viewBox="0 0 24 24", fill="none", stroke="currentColor",
 *   stroke-width="1.85", stroke-linecap="round", stroke-linejoin="round"
 *
 * Strictly Chrome 85 safe. Zero emojis or raw Unicode symbol fallbacks.
 */

export const ICON_PATHS = {
  // Radial Menu & Core Controls
  gamepad:
    '<rect x="2" y="6" width="20" height="12" rx="6"></rect>' +
    '<line x1="6" y1="12" x2="10" y2="12"></line>' +
    '<line x1="8" y1="10" x2="8" y2="14"></line>' +
    '<circle cx="15.5" cy="11" r="1" fill="currentColor" stroke="none"></circle>' +
    '<circle cx="17.5" cy="13" r="1" fill="currentColor" stroke="none"></circle>',
  keyboard:
    '<rect x="2" y="5" width="20" height="14" rx="3"></rect>' +
    '<line x1="6" y1="9" x2="8" y2="9"></line>' +
    '<line x1="11" y1="9" x2="13" y2="9"></line>' +
    '<line x1="16" y1="9" x2="18" y2="9"></line>' +
    '<line x1="6" y1="13" x2="8" y2="13"></line>' +
    '<line x1="11" y1="13" x2="18" y2="13"></line>' +
    '<line x1="7" y1="16" x2="17" y2="16"></line>',
  settings:
    '<circle cx="12" cy="12" r="3"></circle>' +
    '<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>',
  mouse:
    '<rect x="6" y="2" width="12" height="20" rx="6"></rect>' +
    '<line x1="12" y1="6" x2="12" y2="10"></line>',
  power:
    '<path d="M18.36 6.64a9 9 0 1 1-12.73 0"></path>' +
    '<line x1="12" y1="2" x2="12" y2="12"></line>',
  refresh:
    '<path d="M21 12a9 9 0 1 1-2.64-6.36"></path>' +
    '<polyline points="21 3 21 9 15 9"></polyline>',
  plus:
    '<line x1="12" y1="5" x2="12" y2="19"></line>' +
    '<line x1="5" y1="12" x2="19" y2="12"></line>',
  disconnect:
    '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>' +
    '<polyline points="16 17 21 12 16 7"></polyline>' +
    '<line x1="21" y1="12" x2="9" y2="12"></line>',
  quit:
    '<circle cx="12" cy="12" r="9"></circle>' +
    '<line x1="15" y1="9" x2="9" y2="15"></line>' +
    '<line x1="9" y1="9" x2="15" y2="15"></line>',

  // PC Toolbox & Shortcuts
  "bar-chart":
    '<line x1="6" y1="20" x2="6" y2="14"></line>' +
    '<line x1="12" y1="20" x2="12" y2="4"></line>' +
    '<line x1="18" y1="20" x2="18" y2="10"></line>',
  "window-grid":
    '<rect x="3" y="3" width="7.5" height="7.5" rx="1.5"></rect>' +
    '<rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5"></rect>' +
    '<rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5"></rect>' +
    '<rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5"></rect>',
  "corner-up-left":
    '<polyline points="9 14 4 9 9 4"></polyline>' +
    '<path d="M20 20v-7a4 4 0 0 0-4-4H4"></path>',
  maximize:
    '<polyline points="15 3 21 3 21 9"></polyline>' +
    '<polyline points="9 21 3 21 3 15"></polyline>' +
    '<line x1="21" y1="3" x2="14" y2="10"></line>' +
    '<line x1="3" y1="21" x2="10" y2="14"></line>',
  zap:
    '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon>',
  x:
    '<line x1="18" y1="6" x2="6" y2="18"></line>' +
    '<line x1="6" y1="6" x2="18" y2="18"></line>',
  monitor:
    '<rect x="2" y="3" width="20" height="14" rx="2.5"></rect>' +
    '<line x1="8" y1="21" x2="16" y2="21"></line>' +
    '<line x1="12" y1="17" x2="12" y2="21"></line>',
  layers:
    '<polygon points="12 2 2 7 12 12 22 7 12 2"></polygon>' +
    '<polyline points="2 12 12 17 22 12"></polyline>' +
    '<polyline points="2 17 12 22 22 17"></polyline>',
  sparkle:
    '<path d="M12 2l2.4 7.6L22 12l-7.6 2.4L12 22l-2.4-7.6L2 12l7.6-2.4L12 2z"></path>',

  // Settings Rail, Navigation Pills, Host Cards & Modals
  "volume-2":
    '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>' +
    '<path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>' +
    '<path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path>',
  wifi:
    '<path d="M5 12.55a11 11 0 0 1 14.08 0"></path>' +
    '<path d="M1.42 9a16 16 0 0 1 21.16 0"></path>' +
    '<path d="M8.53 16.11a6 6 0 0 1 6.95 0"></path>' +
    '<circle cx="12" cy="20" r="1" fill="currentColor" stroke="none"></circle>',
  info:
    '<circle cx="12" cy="12" r="10"></circle>' +
    '<line x1="12" y1="16" x2="12" y2="12"></line>' +
    '<circle cx="12" cy="8" r="0.9" fill="currentColor" stroke="none"></circle>',
  "arrow-left":
    '<line x1="19" y1="12" x2="5" y2="12"></line>' +
    '<polyline points="12 19 5 12 12 5"></polyline>',
  lock:
    '<rect x="4" y="11" width="16" height="10" rx="2.5"></rect>' +
    '<path d="M8 11V7a4 4 0 0 1 8 0v4"></path>',
  shield:
    '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path>',
  play:
    '<polygon points="6 4 20 12 6 20 6 4"></polygon>',
  "trash-2":
    '<polyline points="3 6 5 6 21 6"></polyline>' +
    '<path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>' +
    '<line x1="10" y1="11" x2="10" y2="17"></line>' +
    '<line x1="14" y1="11" x2="14" y2="17"></line>' +
    '<path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path>',
  "more-horizontal":
    '<circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none"></circle>' +
    '<circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"></circle>' +
    '<circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none"></circle>',
  "chevron-down":
    '<polyline points="6 9 12 15 18 9"></polyline>',
  "qr-code":
    '<rect x="3" y="3" width="6" height="6" rx="1"></rect>' +
    '<rect x="15" y="3" width="6" height="6" rx="1"></rect>' +
    '<rect x="3" y="15" width="6" height="6" rx="1"></rect>' +
    '<path d="M15 15h2v2h-2z"></path>' +
    '<path d="M19 15h2v6h-6v-2"></path>' +
    '<path d="M15 19h2"></path>',
  check:
    '<polyline points="20 6 9 17 4 12"></polyline>',
  "sliders-h":
    '<line x1="4" y1="8" x2="20" y2="8"></line>' +
    '<circle cx="9" cy="8" r="2" fill="currentColor"></circle>' +
    '<line x1="4" y1="16" x2="20" y2="16"></line>' +
    '<circle cx="15" cy="16" r="2" fill="currentColor"></circle>',
  "dual-monitor":
    '<rect x="2" y="4" width="14" height="10" rx="2"></rect>' +
    '<rect x="8" y="10" width="14" height="10" rx="2" fill="#131830"></rect>',
};

let emblemGradCounter = 0;

/**
 * Official wordmark-free inline Cynthia Crescent-Play SVG emblem.
 * Scopes `linearGradient` IDs so multiple mounted emblems never collide in one DOM.
 */
export function renderCynthiaEmblem(sizePx, extraClass, idSuffix) {
  const size = typeof sizePx === "number" && sizePx > 0 ? sizePx : 20;
  emblemGradCounter += 1;
  const gradId =
    "cynthia-crescent-grad-" +
    (idSuffix ? String(idSuffix).replace(/[^a-zA-Z0-9_-]/g, "") : String(emblemGradCounter));
  const cls = extraClass ? "cynthia-emblem " + String(extraClass) : "cynthia-emblem";
  return (
    '<svg class="' +
    cls +
    '" viewBox="0 0 32 32" width="' +
    String(size) +
    '" height="' +
    String(size) +
    '" fill="none" aria-hidden="true">' +
    "<defs>" +
    '<linearGradient id="' +
    gradId +
    '" x1="4" y1="4" x2="26" y2="28" gradientUnits="userSpaceOnUse">' +
    '<stop offset="0%" stop-color="#EEF1FA" />' +
    '<stop offset="45%" stop-color="#A9B8FF" />' +
    '<stop offset="100%" stop-color="#7C6AE6" />' +
    "</linearGradient>" +
    "</defs>" +
    '<path d="M25.5 9.2A12.2 12.2 0 1 1 9.4 5.6" stroke="#7C6AE6" stroke-width="1.5" stroke-linecap="round" opacity="0.65" />' +
    '<path d="M20.8 25.4A10.2 10.2 0 1 1 20.8 6.6A8.1 8.1 0 1 0 20.8 25.4Z" fill="url(#' +
    gradId +
    ')" />' +
    '<path d="M15.2 11.7C15.2 11.0 16.0 10.6 16.6 11.0L23.4 15.3C24.0 15.6 24.0 16.4 23.4 16.7L16.6 21.0C16.0 21.4 15.2 21.0 15.2 20.3V11.7Z" fill="#EEF1FA" />' +
    "</svg>"
  );
}

export function renderIcon(name, sizePx, extraClass) {
  const size = typeof sizePx === "number" && sizePx > 0 ? sizePx : 22;
  const pathMarkup = ICON_PATHS[name] || ICON_PATHS.settings;
  const cls = extraClass ? ' class="' + String(extraClass) + '"' : "";
  return (
    '<svg' +
    cls +
    ' viewBox="0 0 24 24" width="' +
    String(size) +
    '" height="' +
    String(size) +
    '" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    pathMarkup +
    "</svg>"
  );
}

export function hydrateDataIcons(root) {
  const scope = root || (typeof document !== "undefined" ? document : null);
  if (!scope || typeof scope.querySelectorAll !== "function") return;
  const nodes = scope.querySelectorAll("[data-icon]");
  for (let i = 0; i < nodes.length; i += 1) {
    const el = nodes[i];
    const name = el.getAttribute("data-icon");
    const sz = Number(el.getAttribute("data-icon-size")) || 20;
    if (name === "cynthia-emblem") {
      el.innerHTML = renderCynthiaEmblem(sz, "", "icon-" + String(i));
    } else {
      el.innerHTML = renderIcon(name, sz);
    }
  }
}
