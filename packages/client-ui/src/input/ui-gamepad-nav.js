/**
 * Deterministic Row-Bucketed 2D Spatial & Gamepad Navigator (Chrome 85 safe)
 *
 * Groups visible focusable controls into visual rows (20px vertical-center
 * tolerance), sorts each row strictly by left coordinate:
 *  - Left / Right: moves strictly to previous/next item in the SAME visual row
 *    (or steps range sliders when an <input type="range"> is focused).
 *  - Up / Down: moves to the adjacent visual row and selects the candidate with
 *    the highest horizontal X-interval overlap (fallback: closest center X).
 *  - Tracks both gamepad D-pad/stick and keyboard arrows with a consistent
 *    high-contrast `.gamepad-focus` ring and `scrollIntoView({ block: 'nearest' })`.
 */

const POLL_MS = 1000 / 60;
const IDLE_POLL_MS = 250;
const INITIAL_REPEAT_MS = 320;
const REPEAT_MS = 125;
const STICK_THRESHOLD = 0.55;
export const ROW_TOLERANCE_PX = 20;

let lastHighlightedEl = null;

function setGamepadFocusClass(el) {
  if (lastHighlightedEl && lastHighlightedEl !== el) {
    lastHighlightedEl.classList.remove("gamepad-focus");
    lastHighlightedEl.classList.remove("focused");
    lastHighlightedEl.classList.remove("is-focused");
    if (typeof lastHighlightedEl.removeAttribute === "function") {
      lastHighlightedEl.removeAttribute("data-focused");
    }
  }
  if (el && el.classList) {
    el.classList.add("gamepad-focus");
    el.classList.add("focused");
    el.classList.add("is-focused");
    if (typeof el.setAttribute === "function") {
      el.setAttribute("data-focused", "true");
    }
  }
  lastHighlightedEl = el || null;
}

export function clearGamepadFocusClass() {
  if (lastHighlightedEl) {
    lastHighlightedEl.classList.remove("gamepad-focus");
    lastHighlightedEl.classList.remove("focused");
    lastHighlightedEl.classList.remove("is-focused");
    if (typeof lastHighlightedEl.removeAttribute === "function") {
      lastHighlightedEl.removeAttribute("data-focused");
    }
    lastHighlightedEl = null;
  }
}

export function isVisibleFocusable(el) {
  if (!el || el.disabled) return false;
  if (el.getAttribute && el.getAttribute("aria-disabled") === "true") return false;
  if (el.hidden) return false;

  // Fast-path: offsetParent !== null means element and all ancestors are laid out
  // and not display:none — avoids expensive getComputedStyle() on every node.
  if (el.offsetParent === null) {
    if (typeof el.closest === "function" && el.closest("[hidden]")) return false;
    const pos =
      typeof window !== "undefined" && typeof window.getComputedStyle === "function"
        ? window.getComputedStyle(el).position
        : "";
    if (pos !== "fixed") {
      return false;
    }
  }

  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

/**
 * Pure row-bucketing algorithm (exported for direct unit testing).
 * Accepts an array of `{ el, rect }` descriptors.
 * Groups items into visual rows where `|centerY - row.baselineY| <= tolerancePx`,
 * and sorts each row strictly by `rect.left` ascending.
 */
export function buildVisualRows(items, tolerancePx) {
  const tol = typeof tolerancePx === "number" ? tolerancePx : ROW_TOLERANCE_PX;
  const entries = (Array.isArray(items) ? items : []).map(function (item) {
    const r = item.rect;
    return {
      el: item.el,
      rect: r,
      cy: r.top + r.height / 2,
      cx: r.left + r.width / 2,
    };
  });

  // Sort top-to-bottom by vertical center, then left-to-right.
  entries.sort(function (a, b) {
    if (Math.abs(a.cy - b.cy) > 0.5) return a.cy - b.cy;
    return a.rect.left - b.rect.left;
  });

  const rows = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    let placed = false;
    for (let r = rows.length - 1; r >= 0; r -= 1) {
      if (Math.abs(entry.cy - rows[r].baselineY) <= tol) {
        rows[r].items.push(entry);
        placed = true;
        break;
      }
    }
    if (!placed) {
      rows.push({ baselineY: entry.cy, items: [entry] });
    }
  }

  // Sort rows vertically by baselineY, and items within each row strictly by rect.left.
  rows.sort(function (a, b) {
    return a.baselineY - b.baselineY;
  });
  for (let r = 0; r < rows.length; r += 1) {
    rows[r].items.sort(function (a, b) {
      if (a.rect.left !== b.rect.left) return a.rect.left - b.rect.left;
      return a.rect.top - b.rect.top;
    });
  }
  return rows;
}

/**
 * Pure deterministic 2D transition selector across visual rows.
 *  - Left / Right: strictly previous/next item in the SAME visual row.
 *  - Up / Down: adjacent row item with highest horizontal X-interval overlap,
 *    falling back to closest horizontal center distance.
 */
export function findNextFocusInRows(rows, currentEl, direction) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return null;
  }

  let curRowIdx = -1;
  let curColIdx = -1;
  for (let r = 0; r < rows.length; r += 1) {
    const rowItems = rows[r].items;
    for (let c = 0; c < rowItems.length; c += 1) {
      if (rowItems[c].el === currentEl) {
        curRowIdx = r;
        curColIdx = c;
        break;
      }
    }
    if (curRowIdx !== -1) break;
  }

  if (curRowIdx === -1) {
    return rows[0].items[0] ? rows[0].items[0].el : null;
  }

  const currentRow = rows[curRowIdx].items;
  const curItem = currentRow[curColIdx];

  if (direction === "left") {
    return curColIdx > 0 ? currentRow[curColIdx - 1].el : null;
  }
  if (direction === "right") {
    return curColIdx < currentRow.length - 1 ? currentRow[curColIdx + 1].el : null;
  }

  const targetRowIdx = direction === "up" ? curRowIdx - 1 : direction === "down" ? curRowIdx + 1 : -1;
  if (targetRowIdx < 0 || targetRowIdx >= rows.length) {
    return null;
  }

  const candidates = rows[targetRowIdx].items;
  let best = null;
  let bestOverlap = -1;
  let bestCenterDist = Infinity;

  for (let i = 0; i < candidates.length; i += 1) {
    const cand = candidates[i];
    const overlap = Math.max(
      0,
      Math.min(curItem.rect.right, cand.rect.right) -
        Math.max(curItem.rect.left, cand.rect.left)
    );
    const centerDist = Math.abs(cand.cx - curItem.cx);

    if (
      overlap > bestOverlap ||
      (overlap === bestOverlap && centerDist < bestCenterDist)
    ) {
      bestOverlap = overlap;
      bestCenterDist = centerDist;
      best = cand.el;
    }
  }
  return best;
}

export const MODAL_SCOPE_IDS = [
  "picker-popover",
  "soft-keyboard-dialog",
  "remapper-dialog",
  "pc-toolbox-modal",
  "exit-app-dialog",
  "display-lock-dialog",
  "session-conflict-dialog",
  "bridge-pair-dialog",
  "host-editor-dialog",
  "host-menu-dialog",
  "switch-host-dialog",
  "gateway-pair-dialog",
  "quick-settings-drawer",
  "stream-menu",
];

export function activeModalRoot() {
  for (let i = 0; i < MODAL_SCOPE_IDS.length; i += 1) {
    const m = document.getElementById(MODAL_SCOPE_IDS[i]);
    if (m && !m.hidden) {
      return m;
    }
  }
  return null;
}

export function activeScopeRoot() {
  const modal = activeModalRoot();
  if (modal) {
    return modal;
  }
  const home = document.getElementById("home-screen");
  if (home && !home.hidden) {
    return home;
  }
  return document.body;
}

function collectScopeFocusables(root) {
  if (!root || typeof root.querySelectorAll !== "function") return [];
  const rawNodes = Array.prototype.slice.call(
    root.querySelectorAll(".focusable, button, input, select")
  );
  const seen = [];
  const out = [];
  for (let i = 0; i < rawNodes.length; i += 1) {
    const node = rawNodes[i];
    if (seen.indexOf(node) !== -1) continue;
    seen.push(node);
    if (!isVisibleFocusable(node)) continue;
    out.push(node);
  }
  return out;
}

function stepRangeInput(inputEl, direction) {
  const min = Number(inputEl.min);
  const max = Number(inputEl.max);
  const step = Number(inputEl.step) || 1;
  const cur = Number(inputEl.value);
  const delta = direction === "right" ? step : -step;
  const next = Math.min(
    isFinite(max) ? max : 100,
    Math.max(isFinite(min) ? min : 0, (isFinite(cur) ? cur : 0) + delta)
  );
  if (next !== cur) {
    inputEl.value = String(next);
    try {
      inputEl.dispatchEvent(new Event("input", { bubbles: true }));
    } catch (_err) {
      const ev = document.createEvent("Event");
      ev.initEvent("input", true, true);
      inputEl.dispatchEvent(ev);
    }
  }
  return true;
}

export function focusElementWithRing(el) {
  if (!el || typeof el.focus !== "function") return false;
  try {
    el.focus({ preventScroll: true });
  } catch (_err) {
    el.focus();
  }
  setGamepadFocusClass(el);
  if (typeof el.scrollIntoView === "function") {
    try {
      el.scrollIntoView({ behavior: "auto", block: "nearest", inline: "nearest" });
    } catch (_err) {
      try {
        el.scrollIntoView(false);
      } catch (_err2) {}
    }
  }
  return true;
}

export function moveSpatialFocus(direction) {
  const root = activeScopeRoot();
  if (!root) return false;

  const current = document.activeElement;
  // Allow Left/Right on range sliders (e.g. Deadzone / Rumble / Stick-Mouse Speed)
  // to adjust the slider smoothly without losing focus.
  if (
    current &&
    root.contains(current) &&
    (current.tagName || "").toUpperCase() === "INPUT" &&
    current.type === "range" &&
    (direction === "left" || direction === "right")
  ) {
    setGamepadFocusClass(current);
    return stepRangeInput(current, direction);
  }

  const rawNodes = Array.prototype.slice.call(
    root.querySelectorAll(".focusable, button, input, select")
  );
  const seen = [];
  const items = [];
  for (let i = 0; i < rawNodes.length; i += 1) {
    const node = rawNodes[i];
    if (seen.indexOf(node) !== -1) continue;
    seen.push(node);
    if (!isVisibleFocusable(node)) continue;
    items.push({ el: node, rect: node.getBoundingClientRect() });
  }
  if (items.length === 0) return false;

  const rows = buildVisualRows(items, ROW_TOLERANCE_PX);
  const target = findNextFocusInRows(rows, current, direction);
  if (target) {
    return focusElementWithRing(target);
  }
  return false;
}

export function createUiGamepadNavigator(options) {
  const opts = options || {};
  const isUiActive = opts.isUiActive || function () { return true; };
  const isCaptureMode = opts.isCaptureMode || function () { return false; };
  const onDirection = typeof opts.onDirection === "function" ? opts.onDirection : null;
  const onConfirm = typeof opts.onConfirm === "function" ? opts.onConfirm : null;
  const onBack = opts.onBack || function () {};
  const onX = opts.onX || function () {};
  const onY = opts.onY || function () {};
  const onRT = opts.onRT || function () {};
  const onActivity = opts.onActivity || function () {};
  const onGamepadChange = typeof opts.onGamepadChange === "function" ? opts.onGamepadChange : null;
  const onFocusChange = typeof opts.onFocusChange === "function" ? opts.onFocusChange : null;

  let timer = null;
  let lastDir = "";
  let nextRepeatAt = 0;
  let prevA = true;
  let prevB = true;
  let prevX = true;
  let prevY = true;
  let prevRT = true;
  let wasInactive = true;
  let lastConnectedPadId = null;
  let lastIdlePollAt = 0;

  function findFirstConnectedPad() {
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

  function notifyPadStateIfChanged(pad) {
    const nextId = pad && pad.id ? String(pad.id) : null;
    if (nextId !== lastConnectedPadId) {
      lastConnectedPadId = nextId;
      if (onGamepadChange) {
        onGamepadChange(pad || null);
      }
    }
  }

  function onGamepadEvent(ev) {
    lastIdlePollAt = 0;
    const pad = (ev && ev.type === "gamepadconnected" && ev.gamepad) || findFirstConnectedPad();
    notifyPadStateIfChanged(pad);
  }

  function readDirection(pad) {
    const btn = function (i) {
      return pad.buttons && pad.buttons[i] && (pad.buttons[i].pressed || pad.buttons[i].value > 0.5);
    };
    const axX = pad.axes && typeof pad.axes[0] === "number" ? pad.axes[0] : 0;
    const axY = pad.axes && typeof pad.axes[1] === "number" ? pad.axes[1] : 0;
    if (btn(12) || axY < -STICK_THRESHOLD) return "up";
    if (btn(13) || axY > STICK_THRESHOLD) return "down";
    if (btn(14) || axX < -STICK_THRESHOLD) return "left";
    if (btn(15) || axX > STICK_THRESHOLD) return "right";
    return "";
  }

  function poll() {
    const now = typeof performance !== "undefined" && typeof performance.now === "function"
      ? performance.now()
      : Date.now();
    // When no gamepad is connected, throttle getGamepads() to 4 Hz so Samsung TV
    // remote navigation incurs near-zero polling overhead.
    if (lastConnectedPadId === null && lastIdlePollAt > 0 && now - lastIdlePollAt < IDLE_POLL_MS) {
      return;
    }
    const pad = findFirstConnectedPad();
    notifyPadStateIfChanged(pad);
    if (!pad) {
      lastIdlePollAt = now;
    } else {
      lastIdlePollAt = 0;
    }

    if (!isUiActive() || isCaptureMode()) {
      wasInactive = true;
      lastDir = "";
      prevA = true;
      prevB = true;
      prevX = true;
      prevY = true;
      prevRT = true;
      return;
    }
    if (!pad) {
      lastDir = "";
      prevA = false;
      prevB = false;
      prevX = false;
      prevY = false;
      prevRT = false;
      return;
    }

    const dir = readDirection(pad);
    const readBtn = function (idx) {
      return Boolean(pad.buttons && pad.buttons[idx] && (pad.buttons[idx].pressed || pad.buttons[idx].value > 0.5));
    };
    const aDown = readBtn(0);
    const bDown = readBtn(1);
    const xDown = readBtn(2);
    const yDown = readBtn(3);
    const rtDown = readBtn(7);

    // When waking up from gameplay, Radial Menu, or Remapper capture mode,
    // latch any currently-held buttons/directions so a held A/B/X/Y/RT/stick press
    // cannot bleed through and accidentally click the first focused control.
    if (wasInactive) {
      wasInactive = false;
      prevA = aDown;
      prevB = bDown;
      prevX = xDown;
      prevY = yDown;
      prevRT = rtDown;
      lastDir = dir;
      nextRepeatAt = now + INITIAL_REPEAT_MS;
      return;
    }

    if (dir) {
      if (dir !== lastDir) {
        lastDir = dir;
        nextRepeatAt = now + INITIAL_REPEAT_MS;
        onActivity();
        if (!onDirection || !onDirection(dir)) {
          moveSpatialFocus(dir);
        }
      } else if (now >= nextRepeatAt) {
        nextRepeatAt = now + REPEAT_MS;
        onActivity();
        if (!onDirection || !onDirection(dir)) {
          moveSpatialFocus(dir);
        }
      }
    } else {
      lastDir = "";
    }

    if (aDown && !prevA) {
      onActivity();
      const active = document.activeElement;
      if (!onConfirm || !onConfirm(active)) {
        if (active && typeof active.click === "function") {
          active.click();
        }
      }
    } else if (bDown && !prevB) {
      onActivity();
      onBack();
    } else if (xDown && !prevX) {
      onActivity();
      onX(document.activeElement);
    } else if (yDown && !prevY) {
      onActivity();
      onY(document.activeElement);
    } else if (rtDown && !prevRT) {
      onActivity();
      onRT();
    }
    prevA = aDown;
    prevB = bDown;
    prevX = xDown;
    prevY = yDown;
    prevRT = rtDown;
  }

  function onRemoteArrows(ev) {
    if (!isUiActive() || isCaptureMode()) return;

    // Strict modal focus trap for keyboard Tab / Shift+Tab
    if (ev.key === "Tab" || ev.keyCode === 9) {
      const modal = activeModalRoot();
      if (modal) {
        const nodes = collectScopeFocusables(modal);
        if (nodes.length > 0) {
          ev.preventDefault();
          const curIdx = nodes.indexOf(document.activeElement);
          const nextIdx = ev.shiftKey
            ? curIdx <= 0
              ? nodes.length - 1
              : curIdx - 1
            : curIdx < 0 || curIdx >= nodes.length - 1
              ? 0
              : curIdx + 1;
          focusElementWithRing(nodes[nextIdx]);
        }
        return;
      }
    }

    const active = document.activeElement;
    const tag = active ? (active.tagName || "").toUpperCase() : "";
    const isTextField =
      (tag === "INPUT" && active.type !== "range" && active.type !== "button") ||
      tag === "TEXTAREA";
    if (isTextField) {
      // Allow Up/Down inside modal text inputs (e.g. Display Name -> Close button)
      // while preserving Left/Right for text caret movement.
      if (ev.key === "ArrowUp" || ev.keyCode === 38) {
        if (activeModalRoot()) {
          ev.preventDefault();
          if (!onDirection || !onDirection("up")) {
            moveSpatialFocus("up");
          }
        }
      } else if (ev.key === "ArrowDown" || ev.keyCode === 40) {
        if (activeModalRoot()) {
          ev.preventDefault();
          if (!onDirection || !onDirection("down")) {
            moveSpatialFocus("down");
          }
        }
      }
      return;
    }

    let dir = "";
    if (ev.key === "ArrowUp" || ev.keyCode === 38) dir = "up";
    else if (ev.key === "ArrowDown" || ev.keyCode === 40) dir = "down";
    else if (ev.key === "ArrowLeft" || ev.keyCode === 37) dir = "left";
    else if (ev.key === "ArrowRight" || ev.keyCode === 39) dir = "right";
    if (dir) {
      ev.preventDefault();
      if (!onDirection || !onDirection(dir)) {
        moveSpatialFocus(dir);
      }
      return;
    }

    if (
      (ev.key === "Enter" || ev.keyCode === 13 || ev.key === " ") &&
      onConfirm &&
      onConfirm(active)
    ) {
      ev.preventDefault();
    }
  }

  function onFocusIn(ev) {
    const target = ev && ev.target;
    if (!target) return;
    // Enforce strict modal focus trap: background elements can NEVER receive focus while a modal is open.
    const modal = activeModalRoot();
    if (modal && !modal.contains(target)) {
      const nodes = collectScopeFocusables(modal);
      if (nodes.length > 0) {
        focusElementWithRing(nodes[0]);
      }
      return;
    }
    if (target.classList) {
      setGamepadFocusClass(target);
    }
    if (onFocusChange) {
      onFocusChange(target);
    }
  }

  return {
    start: function () {
      if (timer !== null) return;
      window.addEventListener("keydown", onRemoteArrows, false);
      window.addEventListener("focusin", onFocusIn, true);
      window.addEventListener("gamepadconnected", onGamepadEvent, false);
      window.addEventListener("gamepaddisconnected", onGamepadEvent, false);
      notifyPadStateIfChanged(findFirstConnectedPad());
      timer = window.setInterval(poll, POLL_MS);
    },
    stop: function () {
      window.removeEventListener("keydown", onRemoteArrows, false);
      window.removeEventListener("focusin", onFocusIn, true);
      window.removeEventListener("gamepadconnected", onGamepadEvent, false);
      window.removeEventListener("gamepaddisconnected", onGamepadEvent, false);
      clearGamepadFocusClass();
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    },
  };
}
