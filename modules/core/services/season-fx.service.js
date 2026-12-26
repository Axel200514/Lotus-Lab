import { SEASON_PREFS } from "../../../app/app.config.js?v=6.40";
import { getTodayTag, readRevState, writeRevState } from "./season.service.js?v=6.40";
import {
  OUT_MODES,
  SESSION_KEYS,
  CONFIRM_COPY_1,
  CONFIRM_COPY_2,
  HOME_COPY_1,
  HOME_COPY_3,
  LOCKED_COPY
} from "./season-fx.copy.js?v=6.40";
import {
  initAudio,
  startScore,
  stopScore,
  startNoticeLoop,
  stopNoticeLoop,
  emitCorruptClick,
  setClickLevel,
  armAmbientScore,
  emitMenuCue,
  emitCue,
  emitScrollCreep,
  emitPulse,
  emitVoidHum,
  emitStatic
} from "./season-audio.service.js?v=6.40";

export { armAmbientScore, emitMenuCue };

let running = false;
let terminalGuardBound = false;

function clearLocalSession() {
  for (const key of SESSION_KEYS) {
    try {
      localStorage.removeItem(key);
    } catch {}
  }
}

function randomize(items) {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function scanVisible(seen) {
  const nodes = document.querySelectorAll(
    ".brand-wrapper, .nav-links, .search-container, .header-info-btn, .category-chip, #pins-grid .pin-card, .season-wrap"
  );
  const vh = window.innerHeight || 800;
  const fresh = [];
  for (const el of nodes) {
    if (seen.has(el)) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (rect.bottom < -40 || rect.top > vh + 140) continue;
    seen.add(el);
    fresh.push(el);
  }
  return randomize(fresh);
}

function mountBackdrop(backdrop, { ttl = 0, removeDelay = 240, onBeforeClose, onAfterClose } = {}) {
  let closed = false;
  let timer = null;

  const close = (result) => {
    if (closed) return;
    closed = true;
    if (timer) clearTimeout(timer);
    document.removeEventListener("keydown", onKey);
    if (typeof onBeforeClose === "function") onBeforeClose(result);
    backdrop.classList.remove("show");
    setTimeout(() => {
      backdrop.remove();
      if (typeof onAfterClose === "function") onAfterClose(result);
    }, removeDelay);
  };

  const onKey = (e) => {
    if (e.key === "Escape") close(false);
  };

  document.addEventListener("keydown", onKey);
  document.body.appendChild(backdrop);
  void backdrop.offsetWidth;
  backdrop.classList.add("show");
  if (ttl > 0) {
    timer = setTimeout(() => close(false), ttl);
  }
  return close;
}

function openConfirm(step, cycle) {
  return new Promise((resolve) => {
    const tpl = document.getElementById("season-confirm-template");
    if (!tpl) {
      resolve(false);
      return;
    }
    const backdrop = tpl.content.firstElementChild.cloneNode(true);
    const titleEl = backdrop.querySelector(".saved-confirm-title");
    const descEl = backdrop.querySelector(".saved-confirm-desc");
    const cancelBtn = backdrop.querySelector(".saved-confirm-cancel");
    const acceptBtn = backdrop.querySelector(".saved-confirm-accept");

    const table = step === 2 ? CONFIRM_COPY_2 : CONFIRM_COPY_1;
    const [title, desc, cancelLabel, acceptLabel] = table[cycle % table.length];
    titleEl.textContent = title;
    descEl.textContent = desc;
    cancelBtn.textContent = cancelLabel;
    acceptBtn.textContent = acceptLabel;
    startScore(step === 2 ? 2 : 1);
    emitCue(step === 2 ? 3 : 1);

    const close = mountBackdrop(backdrop, {
      removeDelay: 220,
      onBeforeClose: (ok) => {
        if (!ok) {
          const meta = readRevState();
          if (meta.n < 2 && !meta.f) stopScore(0.28);
        }
        resolve(Boolean(ok));
      }
    });

    cancelBtn.addEventListener("click", () => close(false));
    acceptBtn.addEventListener("click", () => {
      emitCue(step === 2 ? 3 : 2);
      close(true);
    });
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) close(false);
    });
  });
}

function finishTransition({ tier, delayMs, onReset, nextState, purge }) {
  stopScore(0.04);
  stopNoticeLoop();
  const tpl = document.getElementById("season-veil-template");
  if (tpl) {
    const layer = tpl.content.firstElementChild.cloneNode(true);
    if (tier === 3) layer.classList.add("is-deep");
    if (tier === 4) layer.classList.add("is-fatal");
    document.body.appendChild(layer);
  }
  emitStatic(tier);
  if (purge) clearLocalSession();
  if (typeof onReset === "function") onReset();
  writeRevState(nextState);
  setTimeout(() => {
    running = false;
    window.location.href = "./404.html";
  }, delayMs);
}

function runScrollPass(step, onReset, dayTag = "") {
  const fast = step === 2;
  const span = fast ? 1600 : 3400;
  setClickLevel(fast ? 2 : 1);
  const score = startScore(fast ? 2 : 1);
  score.setWeight(0);

  if (window.location.hash && window.location.hash !== "#" && window.location.hash !== "#/") {
    window.location.hash = "";
  }
  window.scrollTo(0, 0);

  const hintTpl = document.getElementById("season-hint-template");
  const hint = hintTpl ? hintTpl.content.firstElementChild.cloneNode(true) : null;
  if (hint) {
    if (fast) {
      const txt = hint.querySelector(".season-hint-text");
      if (txt) txt.textContent = "Go ahead... scroll.";
    }
    document.body.appendChild(hint);
    requestAnimationFrame(() => hint.classList.add("is-visible"));
  }

  const seen = new Set();
  let queue = [];
  let cursor = 0;
  let dist = 0;
  let lastY = window.scrollY;
  let touchY = null;
  let lastScrollAt = 0;
  let lastPulseAt = 0;
  let done = false;
  let hintClosed = false;

  const syncQueue = () => {
    const fresh = scanVisible(seen);
    if (!fresh.length) return;
    if (cursor === 0) {
      queue = randomize(queue.concat(fresh));
      return;
    }
    const tail = queue.slice(cursor).concat(fresh);
    randomize(tail);
    queue = queue.slice(0, cursor).concat(tail);
  };

  setTimeout(syncQueue, 220);

  const closeHint = () => {
    if (hintClosed || !hint) return;
    hintClosed = true;
    hint.classList.remove("is-visible");
    setTimeout(() => hint.remove(), 320);
  };

  const conclude = () => {
    if (done) return;
    done = true;
    unbind();
    closeHint();
    stopScore(0.16);

    document.querySelector(".app-container")?.classList.add("fx-mute");
    document.querySelector(".season-fx")?.classList.add("fx-mute");
    document.querySelector(".season-wrap")?.classList.add("fx-mute");
    emitVoidHum();

    const current = readRevState();
    const keepDay = dayTag || current.d || "";

    setTimeout(() => {
      finishTransition({
        tier: fast ? 2 : 1,
        delayMs: fast ? 1000 : 900,
        onReset,
        purge: false,
        nextState: fast
          ? { n: 2, h: 0, r: 2, c: current.c, f: 0, l: 0, a: 0, d: keepDay }
          : { n: 1, h: 1, r: 1, c: current.c, f: 0, l: 0, a: 0, d: keepDay }
      });
    }, fast ? 240 : 480);
  };

  const stepProgress = (delta) => {
    if (done || delta <= 0) return;
    dist += delta;
    if (dist > 24) closeHint();
    syncQueue();

    const ratio = Math.min(1, dist / span);
    score.setWeight(ratio);
    const target = Math.floor(ratio * queue.length);
    const prev = cursor;

    while (cursor < target && cursor < queue.length) {
      const cls = fast ? "fx-out-d" : OUT_MODES[Math.floor(Math.random() * OUT_MODES.length)];
      queue[cursor].classList.add(cls);
      cursor += 1;
    }

    const now = Date.now();
    const gap = fast ? 115 : Math.max(150, 320 - ratio * 170);
    if ((cursor > prev || dist > 60) && now - lastPulseAt > gap) {
      lastPulseAt = now;
      if (fast) emitPulse(ratio);
      else emitScrollCreep(ratio);
    }

    if (ratio >= 0.86) {
      document.querySelector(".header")?.classList.add("fx-mute");
      document.querySelector(".categories-bar")?.classList.add("fx-mute");
    }

    if (ratio >= 1) {
      while (cursor < queue.length) {
        queue[cursor].classList.add(fast ? "fx-out-d" : OUT_MODES[cursor % OUT_MODES.length]);
        cursor += 1;
      }
      conclude();
    }
  };

  const onScroll = () => {
    const y = window.scrollY;
    const d = Math.abs(y - lastY);
    lastY = y;
    if (d > 0) {
      lastScrollAt = Date.now();
      stepProgress(d);
    }
  };

  const onWheel = (e) => {
    if (Date.now() - lastScrollAt < 120) return;
    const d = Math.abs(e.deltaY);
    if (d > 0) stepProgress(d * 0.55);
  };

  const onTouchStart = (e) => {
    initAudio();
    if (e.touches && e.touches.length === 1) {
      touchY = e.touches[0].clientY;
    }
  };

  const onTouchMove = (e) => {
    if (!e.touches || e.touches.length !== 1) return;
    const y = e.touches[0].clientY;
    if (touchY !== null && Date.now() - lastScrollAt >= 120) {
      const d = Math.abs(touchY - y);
      if (d > 0) stepProgress(d * 0.8);
    }
    touchY = y;
  };

  const onTouchEnd = () => {
    touchY = null;
  };

  const unbind = () => {
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("wheel", onWheel);
    window.removeEventListener("touchstart", onTouchStart);
    window.removeEventListener("touchmove", onTouchMove);
    window.removeEventListener("touchend", onTouchEnd);
  };

  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("wheel", onWheel, { passive: true });
  window.addEventListener("touchstart", onTouchStart, { passive: true });
  window.addEventListener("touchmove", onTouchMove, { passive: true });
  window.addEventListener("touchend", onTouchEnd, { passive: true });
}

function makeShiftSpan(text, cls) {
  const span = document.createElement("span");
  span.className = cls;
  span.textContent = text;
  if (cls.includes("fx-shift")) span.dataset.text = text;
  return span;
}

function renderHighlightedText(el, text, keyword = "Surprise", invertCls = "") {
  el.textContent = "";
  const parts = String(text || "").split(new RegExp(`(${keyword})`, "gi"));
  if (parts.length <= 1) {
    el.textContent = text;
    return false;
  }
  const frag = document.createDocumentFragment();
  for (const part of parts) {
    if (!part) continue;
    if (part.toLowerCase() === keyword.toLowerCase()) {
      frag.appendChild(makeShiftSpan(part, invertCls ? "fx-word-glitch" : "fx-word-glitch fx-shift fx-shift-hard"));
    } else if (invertCls) {
      for (const tok of part.split(/(\s+)/)) {
        if (!tok) continue;
        frag.appendChild(/^\s+$/.test(tok) ? document.createTextNode(tok) : makeShiftSpan(tok, `fx-shift ${invertCls}`));
      }
    } else {
      frag.appendChild(document.createTextNode(part));
    }
  }
  el.appendChild(frag);
  return true;
}

function mountNotice({ title, desc, alt, soft, loop, ttl, onBeforeDismiss, onDismiss }) {
  const tpl = document.getElementById("season-notice-template");
  if (!tpl) return;
  const backdrop = tpl.content.firstElementChild.cloneNode(true);
  const card = backdrop.querySelector(".season-notice");
  const titleEl = backdrop.querySelector(".season-notice-title");
  const descEl = backdrop.querySelector(".season-notice-desc");

  titleEl.textContent = title;
  const shiftCls = soft ? "fx-shift-soft" : "fx-shift-hard";
  const highlighted = renderHighlightedText(descEl, desc, "Surprise", alt ? shiftCls : "");

  if (alt) {
    backdrop.classList.add("is-alt-bg");
    card.classList.add("is-alt");
    titleEl.dataset.text = title;
    titleEl.classList.add("fx-shift", shiftCls);
    if (!highlighted) {
      descEl.dataset.text = desc;
      descEl.classList.add("fx-shift", shiftCls);
    }
    if (loop) startNoticeLoop();
    else emitCue(3);
  } else {
    emitCue(1);
  }

  const close = mountBackdrop(backdrop, {
    ttl,
    removeDelay: 240,
    onBeforeClose: () => {
      if (loop) stopNoticeLoop();
      if (typeof onBeforeDismiss === "function") onBeforeDismiss();
    },
    onAfterClose: () => {
      if (typeof onDismiss === "function") onDismiss();
    }
  });

  backdrop.addEventListener("click", () => close(false));
}

export function armTerminalState() {
  setClickLevel(3);
  if (!terminalGuardBound) {
    terminalGuardBound = true;
    const blockAction = (e) => {
      if (!document.body.classList.contains("fx-state-3")) return;
      if (e.target.closest(".search-container, .season-notice-backdrop, .season-hint")) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    document.addEventListener("click", blockAction, true);
    document.addEventListener("submit", blockAction, true);
  }
  const state = readRevState();
  if (!state.h) {
    startScore(3);
  }
}

export function runTerminalEscape({ onReset } = {}) {
  if (running) return;
  running = true;
  const state = readRevState();
  initAudio();
  finishTransition({
    tier: 4,
    delayMs: 1480,
    onReset,
    purge: true,
    nextState: {
      n: 0,
      h: 0,
      r: 4,
      c: 0,
      f: 0,
      l: Date.now() + SEASON_PREFS.ttlMs,
      a: 0,
      d: state.d || ""
    }
  });
}

export function showLockedNotice() {
  const state = readRevState();
  const idx = state.a % LOCKED_COPY.length;
  writeRevState({ ...state, a: state.a + 1 });
  emitCorruptClick(4);
  startScore(4);
  const [title, desc] = LOCKED_COPY[idx];
  mountNotice({
    title,
    desc,
    alt: true,
    soft: true,
    loop: false,
    ttl: 0,
    onBeforeDismiss: () => emitCorruptClick(4),
    onDismiss: () => stopScore(0.24)
  });
}

export function syncPendingNotice() {
  const state = readRevState();
  if (!state.h) return;
  const stage = state.h;
  const cycle = state.c;
  const isTerminal = state.f === 1;
  writeRevState({ ...state, h: 0 });

  if (stage === 1) {
    const [title, desc] = HOME_COPY_1[cycle % HOME_COPY_1.length];
    setTimeout(() => {
      mountNotice({ title, desc, alt: false, soft: false, loop: false, ttl: 9000 });
    }, 550);
    return;
  }

  if (stage === 3) {
    const idx = Math.max(0, cycle - 1) % HOME_COPY_3.length;
    const [title, desc] = HOME_COPY_3[idx];
    setTimeout(() => {
      mountNotice({
        title,
        desc,
        alt: true,
        soft: false,
        loop: true,
        ttl: 0,
        onDismiss: () => {
          if (isTerminal) startScore(3);
        }
      });
    }, 2400);
  }
}

export function runAutoEntry({ onReset } = {}) {
  if (running) return;
  const state = readRevState();
  const today = getTodayTag();
  if (state.d === today || state.h || state.n > 0 || state.f || state.l > Date.now()) return;
  running = true;
  writeRevState({ ...state, d: today });
  runScrollPass(1, onReset, today);
}

export async function runSeasonTransition({ onReset } = {}) {
  if (running) return;
  const state = readRevState();
  if (state.l > Date.now()) {
    showLockedNotice();
    return;
  }
  running = true;
  const next = state.n + 1;

  if (next >= 3) {
    const nextCycle = state.c + 1;
    const isTerminal = nextCycle >= 3;
    initAudio();
    finishTransition({
      tier: 3,
      delayMs: 1220,
      onReset,
      purge: true,
      nextState: {
        n: 0,
        h: 3,
        r: 3,
        c: nextCycle,
        f: isTerminal ? 1 : 0,
        l: 0,
        a: 0,
        d: state.d || ""
      }
    });
    return;
  }

  const ok = await openConfirm(next, state.c);
  if (!ok) {
    running = false;
    return;
  }
  runScrollPass(next, onReset, state.d || "");
}
