import { SEASON_THEMES, SEASON_SCHEDULE, SEASON_PREFS, ASSET_VERSION } from "../../../app/app.config.js?v=6.40";

const DEFAULT_THEME_COLOR = "#0a0c10";
const MAX_TIMEOUT_MS = 2147483647;
const SEASON_KEYS = ["default", ...Object.keys(SEASON_THEMES)];
const SEASON_PARTICLES = {
  christmas: 26,
  valentine: 0,
  spring: 14,
  summer: 0,
  autumn: 18,
  halloween: 0
};
const SEASON_LABELS = {
  default: "Default",
  christmas: "Christmas",
  valentine: "Valentine",
  spring: "Spring",
  summer: "Summer",
  autumn: "Autumn",
  halloween: "Halloween"
};

let activeSeason = "default";
let applySeq = 0;
let switcherState = null;
let spotlightEl = null;
let spotlightFadeTimer = null;
let expiryTimer = null;
let visibilityBound = false;
let fxLoaded = false;
let searchHintTimer = null;
let searchHintEl = null;
let savedPlaceholder = null;

export function getTodayTag(now = new Date()) {
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
}

function isSpecialDay(now = new Date()) {
  if (SEASON_PREFS.forceSpecial) return true;
  const spec = SEASON_PREFS.specialDate;
  return Array.isArray(spec) && now.getMonth() + 1 === spec[0] && now.getDate() === spec[1];
}

export function readRevState() {
  try {
    const raw = localStorage.getItem(SEASON_PREFS.stateKey);
    const data = raw ? JSON.parse(raw) : null;
    return {
      n: Number(data?.n) || 0,
      h: Number(data?.h) || 0,
      r: Number(data?.r) || 0,
      c: Number(data?.c) || 0,
      f: Number(data?.f) || 0,
      l: Number(data?.l) || 0,
      a: Number(data?.a) || 0,
      d: typeof data?.d === "string" ? data.d : ""
    };
  } catch {
    return { n: 0, h: 0, r: 0, c: 0, f: 0, l: 0, a: 0, d: "" };
  }
}

export function writeRevState(state) {
  try {
    if (!state.n && !state.h && !state.r && !state.c && !state.f && !state.l && !state.a && !state.d) {
      localStorage.removeItem(SEASON_PREFS.stateKey);
      return;
    }
    localStorage.setItem(SEASON_PREFS.stateKey, JSON.stringify(state));
  } catch {}
}

function sanitizeRevState() {
  const state = readRevState();
  let dirty = false;
  if (state.d && state.d !== getTodayTag() && !isSpecialDay()) {
    state.n = 0;
    state.h = 0;
    state.r = 0;
    state.c = 0;
    state.f = 0;
    state.d = "";
    dirty = true;
  }
  if (state.l && state.l <= Date.now()) {
    state.l = 0;
    state.a = 0;
    dirty = true;
  }
  if (state.r) {
    state.r = 0;
    dirty = true;
  }
  if (dirty) writeRevState(state);
  return state;
}

export function isRevTerminal() {
  return readRevState().f === 1;
}

function isRevLocked() {
  return readRevState().l > Date.now();
}

function getScheduledSeason(now = new Date()) {
  const cur = (now.getMonth() + 1) * 100 + now.getDate();
  for (const entry of SEASON_SCHEDULE) {
    const start = entry.start[0] * 100 + entry.start[1];
    const end = entry.end[0] * 100 + entry.end[1];
    const inRange = start <= end
      ? cur >= start && cur < end
      : cur >= start || cur < end;
    if (inRange) return entry.season;
  }
  return "default";
}

function getConfigSeason() {
  return Object.keys(SEASON_THEMES).find((key) => SEASON_THEMES[key]) || getScheduledSeason();
}

function normalizeSeason(season) {
  return SEASON_KEYS.includes(season) ? season : "default";
}

function readCache() {
  try {
    const raw = localStorage.getItem(SEASON_PREFS.storageKey);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || !data.active || !Number.isFinite(data.expiresAt) || data.expiresAt <= Date.now()) {
      localStorage.removeItem(SEASON_PREFS.storageKey);
      return null;
    }
    return {
      active: true,
      season: normalizeSeason(data.season),
      expiresAt: data.expiresAt
    };
  } catch {
    try {
      localStorage.removeItem(SEASON_PREFS.storageKey);
    } catch {}
    return null;
  }
}

function writeCache(season, expiresAt) {
  const payload = {
    active: true,
    season: normalizeSeason(season),
    expiresAt
  };
  try {
    localStorage.setItem(SEASON_PREFS.storageKey, JSON.stringify(payload));
  } catch {}
  return payload;
}

function syncThemeColor(fallback) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  const bg = fallback || getComputedStyle(document.documentElement).getPropertyValue("--bg-primary").trim();
  if (bg) meta.setAttribute("content", bg);
}

function loadStylesheet(id, href) {
  const existing = document.getElementById(id);
  if (existing && existing.getAttribute("href") === href) {
    if (existing.dataset.loaded === "1" || existing.sheet) {
      existing.dataset.loaded = "1";
      return Promise.resolve(existing);
    }
    return new Promise((resolve) => {
      const done = () => {
        existing.dataset.loaded = "1";
        resolve(existing);
      };
      existing.addEventListener("load", done, { once: true });
      existing.addEventListener("error", done, { once: true });
    });
  }
  return new Promise((resolve) => {
    const link = document.createElement("link");
    link.id = id;
    link.rel = "stylesheet";
    link.href = href;
    const done = () => {
      link.dataset.loaded = "1";
      resolve(link);
    };
    link.addEventListener("load", done, { once: true });
    link.addEventListener("error", done, { once: true });
    document.head.appendChild(link);
  });
}

function ensureFxStyles() {
  return loadStylesheet("season-fx-css", `./styles/seasons/season-fx.css?v=${ASSET_VERSION}`);
}

function loadFx() {
  fxLoaded = true;
  ensureFxStyles();
  return import(`./season-fx.service.js?v=${ASSET_VERSION}`);
}

function syncParticles(count) {
  let layer = document.querySelector(".season-fx");
  if (!count) {
    layer?.remove();
    return;
  }
  if (!layer) {
    layer = document.createElement("div");
    layer.className = "season-fx";
    layer.setAttribute("aria-hidden", "true");
    document.body.appendChild(layer);
  }
  const current = layer.childElementCount;
  if (current === count) return;
  if (current > count) {
    while (layer.childElementCount > count) {
      layer.lastElementChild.remove();
    }
    return;
  }
  const tpl = document.getElementById("season-particle-template");
  if (!tpl) return;
  const frag = document.createDocumentFragment();
  for (let i = current; i < count; i += 1) {
    frag.appendChild(tpl.content.cloneNode(true));
  }
  layer.appendChild(frag);
}

function commitSeason(active) {
  document.documentElement.dataset.season = active;
  syncParticles(SEASON_PARTICLES[active] ?? 0);
  syncThemeColor();
}

function applySeason(season) {
  const active = season && season !== "default" && SEASON_KEYS.includes(season) ? season : null;
  const seq = ++applySeq;

  if (!active) {
    delete document.documentElement.dataset.season;
    document.querySelector(".season-fx")?.remove();
    syncThemeColor(DEFAULT_THEME_COLOR);
    activeSeason = "default";
    return activeSeason;
  }

  activeSeason = active;
  const baseId = "season-base-css";
  const themeId = `season-theme-${active}`;
  const baseEl = document.getElementById(baseId);
  const themeEl = document.getElementById(themeId);

  if (baseEl?.dataset.loaded === "1" && themeEl?.dataset.loaded === "1") {
    commitSeason(active);
    return activeSeason;
  }

  Promise.all([
    loadStylesheet(baseId, `./styles/seasons/season.base.css?v=${ASSET_VERSION}`),
    loadStylesheet(themeId, `./styles/seasons/${active}.css?v=${ASSET_VERSION}`)
  ]).then(() => {
    if (seq !== applySeq) return;
    commitSeason(active);
  });

  return activeSeason;
}

function dismissSpotlight() {
  if (spotlightFadeTimer) {
    clearTimeout(spotlightFadeTimer);
    spotlightFadeTimer = null;
  }
  if (switcherState) {
    switcherState.wrap.classList.remove("is-guiding");
    switcherState.callout.classList.remove("is-visible");
  }
  const activeSpot = spotlightEl;
  if (activeSpot) {
    activeSpot.classList.remove("is-visible");
  }
  spotlightFadeTimer = setTimeout(() => {
    spotlightFadeTimer = null;
    if (activeSpot) {
      activeSpot.remove();
      if (spotlightEl === activeSpot) spotlightEl = null;
    }
    if (switcherState && !switcherState.wrap.classList.contains("is-guiding")) {
      switcherState.callout.classList.add("d-none");
    }
  }, 520);
}

function showSpotlight() {
  if (!switcherState) return;
  if (spotlightFadeTimer) {
    clearTimeout(spotlightFadeTimer);
    spotlightFadeTimer = null;
  }
  if (!spotlightEl) {
    const tpl = document.getElementById("season-spotlight-template");
    if (!tpl) return;
    spotlightEl = tpl.content.firstElementChild.cloneNode(true);
    spotlightEl.addEventListener("click", () => dismissSpotlight());
    document.body.appendChild(spotlightEl);
  }
  switcherState.setOpen(false);
  switcherState.wrap.classList.add("is-guiding");
  switcherState.callout.classList.remove("d-none");
  requestAnimationFrame(() => {
    if (spotlightEl) spotlightEl.classList.add("is-visible");
    if (switcherState) switcherState.callout.classList.add("is-visible");
  });
}

function unmountSwitcher() {
  dismissSpotlight();
  if (spotlightFadeTimer) {
    clearTimeout(spotlightFadeTimer);
    spotlightFadeTimer = null;
  }
  if (spotlightEl) {
    spotlightEl.remove();
    spotlightEl = null;
  }
  if (!switcherState) return;
  document.removeEventListener("click", switcherState.onDocClick);
  document.removeEventListener("keydown", switcherState.onKeyDown);
  switcherState.wrap.remove();
  switcherState = null;
}

function resetSeasonPref() {
  try {
    localStorage.removeItem(SEASON_PREFS.storageKey);
  } catch {}
  if (expiryTimer) {
    clearTimeout(expiryTimer);
    expiryTimer = null;
  }
}

function checkExpiry() {
  if (readCache()) return true;
  if (expiryTimer) {
    clearTimeout(expiryTimer);
    expiryTimer = null;
  }
  if (switcherState) {
    unmountSwitcher();
    applySeason(getConfigSeason());
  }
  return false;
}

function bindVisibilityCheck() {
  if (visibilityBound) return;
  visibilityBound = true;
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      checkExpiry();
      checkSpecialDayExpiry();
    }
  });
}

function checkSpecialDayExpiry() {
  const prev = readRevState();
  if (!prev.d || prev.d === getTodayTag() || isSpecialDay()) return false;
  const next = sanitizeRevState();
  applyAmbientFxState(next);
  if (fxLoaded) {
    loadFx().then(({ armAmbientScore }) => armAmbientScore(0));
  }
  const cached = readCache();
  applySeason(cached ? cached.season : getConfigSeason());
  return true;
}

function scheduleExpiry(expiresAt) {
  if (expiryTimer) {
    clearTimeout(expiryTimer);
    expiryTimer = null;
  }
  const remaining = expiresAt - Date.now();
  if (remaining <= 0) {
    checkExpiry();
    return;
  }
  expiryTimer = setTimeout(() => {
    expiryTimer = null;
    const cached = readCache();
    if (cached) {
      scheduleExpiry(cached.expiresAt);
    } else {
      checkExpiry();
    }
  }, Math.min(remaining + 250, MAX_TIMEOUT_MS));

  bindVisibilityCheck();
}

function mountSwitcher(initial) {
  if (switcherState) {
    switcherState.syncUi(initial);
    return;
  }
  const wrapTpl = document.getElementById("season-switcher-template");
  const optTpl = document.getElementById("season-option-template");
  if (!wrapTpl || !optTpl) return;

  const wrap = wrapTpl.content.firstElementChild.cloneNode(true);
  const callout = wrap.querySelector(".season-callout");
  const menu = wrap.querySelector(".season-menu");
  const btn = wrap.querySelector(".season-btn");
  const btnLabel = wrap.querySelector(".season-btn-label");
  const buttons = new Map();

  const setOpen = (open) => {
    menu.classList.toggle("d-none", !open);
    btn.setAttribute("aria-expanded", String(open));
  };

  const syncUi = (season = activeSeason) => {
    const key = normalizeSeason(season);
    btnLabel.textContent = `Season · ${SEASON_LABELS[key] || key}`;
    for (const [k, item] of buttons) {
      item.classList.toggle("is-active", k === key);
    }
  };

  const frag = document.createDocumentFragment();
  for (const key of SEASON_KEYS) {
    const item = optTpl.content.firstElementChild.cloneNode(true);
    item.textContent = SEASON_LABELS[key] || key;
    item.addEventListener("click", () => {
      const cached = readCache();
      if (!cached) {
        checkExpiry();
        return;
      }
      const next = applySeason(key);
      writeCache(next, cached.expiresAt);
      syncUi(next);
      setOpen(false);
    });
    buttons.set(key, item);
    frag.appendChild(item);
  }

  const extraItem = optTpl.content.firstElementChild.cloneNode(true);
  extraItem.classList.add("season-option-extra");

  const syncExtraStyle = () => {
    const meta = readRevState();
    const locked = meta.l > Date.now();
    const danger = !locked && meta.n >= 2;

    extraItem.textContent = "Surprise";
    extraItem.dataset.text = "Surprise";
    extraItem.classList.toggle("is-locked", locked);
    extraItem.classList.toggle("is-danger", danger);
    extraItem.classList.toggle("fx-shift", danger);
    extraItem.classList.toggle("fx-shift-hard", danger);

    if (locked) {
      const lockTpl = document.getElementById("season-lock-icon-template");
      if (lockTpl) extraItem.appendChild(lockTpl.content.cloneNode(true));
    }
    return danger;
  };

  extraItem.addEventListener("click", () => {
    setOpen(false);
    if (isRevLocked()) {
      triggerLockedNotice();
      return;
    }
    loadFx().then(({ runSeasonTransition }) => {
      runSeasonTransition({ onReset: resetSeasonPref });
    });
  });
  frag.appendChild(extraItem);
  menu.appendChild(frag);
  syncExtraStyle();

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!checkExpiry()) return;
    const isDanger = syncExtraStyle();
    const guiding = wrap.classList.contains("is-guiding");
    if (guiding) dismissSpotlight();
    const willOpen = guiding || menu.classList.contains("d-none");
    setOpen(willOpen);
    if (willOpen && isDanger) {
      loadFx().then(({ emitMenuCue }) => emitMenuCue());
    }
  });

  const onDocClick = (e) => {
    if (!wrap.contains(e.target)) setOpen(false);
  };

  const onKeyDown = (e) => {
    if (e.key === "Escape") {
      if (wrap.classList.contains("is-guiding")) dismissSpotlight();
      setOpen(false);
    }
  };

  document.addEventListener("click", onDocClick);
  document.addEventListener("keydown", onKeyDown);

  switcherState = { wrap, callout, menu, btn, setOpen, syncUi, onDocClick, onKeyDown };
  syncUi(initial);
  document.body.appendChild(wrap);
}

export function hasSeasonOverride() {
  return Boolean(readCache());
}

export function isSeasonCommand(query) {
  return String(query || "").trim().toUpperCase() === SEASON_PREFS.token;
}

export function isSeasonCommandPrefix(query) {
  const clean = String(query || "").trim().toUpperCase();
  return clean.length >= 3 && SEASON_PREFS.token.startsWith(clean);
}

function canUseAltCommand() {
  if (isSpecialDay()) return true;
  const s = readRevState();
  return s.n > 0 || s.c > 0 || s.f === 1 || s.l > Date.now();
}

export function isAltCommand(query) {
  return canUseAltCommand() && String(query || "").trim().toUpperCase() === SEASON_PREFS.altToken;
}

export function isAltCommandPrefix(query) {
  if (!canUseAltCommand()) return false;
  const clean = String(query || "").trim().toUpperCase();
  return clean.length >= 4 && SEASON_PREFS.altToken.startsWith(clean);
}

function clearSearchHint() {
  if (searchHintTimer) {
    clearTimeout(searchHintTimer);
    searchHintTimer = null;
  }
  if (searchHintEl) {
    const el = searchHintEl;
    searchHintEl = null;
    el.classList.remove("is-visible");
    setTimeout(() => el.remove(), 300);
  }
  const input = document.getElementById("search-input");
  if (input && savedPlaceholder !== null) {
    input.placeholder = savedPlaceholder;
    savedPlaceholder = null;
  }
}

function scheduleSearchHint(isFatal = false) {
  clearSearchHint();
  if (!isFatal && hasSeasonOverride()) return;
  const input = document.getElementById("search-input");
  if (input) {
    input.addEventListener("input", () => clearSearchHint(), { once: true });
  }
  searchHintTimer = setTimeout(() => {
    searchHintTimer = null;
    const meta = readRevState();
    if (isFatal ? meta.f !== 1 : (hasSeasonOverride() || meta.n < 2)) return;
    const tpl = document.getElementById("season-hint-template");
    if (!tpl) return;
    ensureFxStyles();
    const hint = tpl.content.firstElementChild.cloneNode(true);
    const txt = hint.querySelector(".season-hint-text");
    const msg = isFatal ? "Only the word remains..." : "Try typing that word again...";
    hint.classList.add("is-corrupt");
    if (txt) {
      txt.textContent = msg;
      txt.dataset.text = msg;
      txt.classList.add("fx-shift", "fx-shift-soft");
    }
    hint.addEventListener("click", () => {
      clearSearchHint();
      input?.focus();
    });
    if (input && savedPlaceholder === null) {
      savedPlaceholder = input.placeholder;
      input.placeholder = msg;
    }
    searchHintEl = hint;
    document.body.appendChild(hint);
    requestAnimationFrame(() => hint.classList.add("is-visible"));
  }, isFatal ? 5000 : 6000);
}

function applyAmbientFxState(meta) {
  const isFatal = meta.f === 1;
  const isLocked = !isFatal && meta.l > Date.now();
  if (isFatal || meta.n > 0 || isLocked) {
    ensureFxStyles();
  }
  document.body.classList.toggle("fx-state-1", !isFatal && meta.n === 1);
  document.body.classList.toggle("fx-state-2", !isFatal && meta.n >= 2);
  document.body.classList.toggle("fx-state-3", isFatal);
  const brand = document.querySelector(".brand-name");
  if (brand) {
    if (isFatal || meta.n >= 2) {
      brand.dataset.text = brand.textContent || "Lotus";
      brand.classList.add("fx-shift", "fx-shift-hard");
    } else {
      brand.classList.remove("fx-shift", "fx-shift-hard");
    }
  }
  if (isFatal) {
    loadFx().then(({ armTerminalState }) => armTerminalState());
    scheduleSearchHint(true);
  } else if (meta.n >= 2) {
    loadFx().then(({ armAmbientScore }) => armAmbientScore(2));
    scheduleSearchHint(false);
  } else if (meta.n === 1) {
    loadFx().then(({ armAmbientScore }) => armAmbientScore(1));
    clearSearchHint();
  } else {
    clearSearchHint();
  }
}

export function triggerTerminalEscape() {
  clearSearchHint();
  loadFx().then(({ runTerminalEscape }) => {
    runTerminalEscape({ onReset: resetSeasonPref });
  });
}

function triggerLockedNotice() {
  loadFx().then(({ showLockedNotice }) => {
    showLockedNotice();
  });
}

export function triggerAltCommand() {
  clearSearchHint();
  if (isRevTerminal()) {
    triggerTerminalEscape();
    return;
  }
  if (isRevLocked()) {
    triggerLockedNotice();
    return;
  }
  loadFx().then(({ runSeasonTransition }) => {
    runSeasonTransition({ onReset: resetSeasonPref });
  });
}

function mountSwitcherWhenReady(afterMount) {
  ensureFxStyles().then(() => {
    if (!readCache() || isRevTerminal()) return;
    mountSwitcher(activeSeason);
    if (typeof afterMount === "function") afterMount();
  });
}

export function enableSeasonOverride() {
  clearSearchHint();
  if (isRevTerminal()) {
    triggerTerminalEscape();
    return;
  }
  const expiresAt = Date.now() + SEASON_PREFS.ttlMs;
  writeCache(activeSeason, expiresAt);
  scheduleExpiry(expiresAt);
  mountSwitcherWhenReady(showSpotlight);
}

function syncSeasonNotice() {
  const meta = sanitizeRevState();
  applyAmbientFxState(meta);
  if (meta.d || isSpecialDay()) bindVisibilityCheck();
  if (meta.h) {
    loadFx().then(({ syncPendingNotice }) => {
      syncPendingNotice();
    });
    return;
  }
  if (isSpecialDay() && !meta.n && !meta.f && meta.l <= Date.now() && meta.d !== getTodayTag()) {
    loadFx().then(({ runAutoEntry }) => {
      runAutoEntry({ onReset: resetSeasonPref });
    });
  }
}

export function initSeasonTheme() {
  syncSeasonNotice();
  const cached = readCache();
  if (cached && !isRevTerminal()) {
    const applied = applySeason(cached.season);
    scheduleExpiry(cached.expiresAt);
    mountSwitcherWhenReady();
    return applied;
  }
  return applySeason(getConfigSeason());
}
