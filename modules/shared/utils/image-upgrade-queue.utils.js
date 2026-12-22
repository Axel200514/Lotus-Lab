import { NetworkService } from "../../core/services/network.service.js?v=6.33";

const DEFAULT_MAX_CONCURRENT_BASE_LOADS = 6;
const DEFAULT_MAX_CONCURRENT_UPGRADES = 3;
const BASE_SLOT_TIMEOUT_MS = 8000;
const UPGRADE_SLOT_TIMEOUT_MS = 20000;
const COMPACT_ORIGINAL_MAX_PIXELS = 2200000;
const MEDIUM_ORIGINAL_MAX_PIXELS = 4500000;
const COMPACT_PNG_MAX_PIXELS = 1100000;
const MAX_FAST_GRID_PNG_PIXELS = 9000000;
const MAX_FAST_GRID_ORIGINAL_PIXELS = 16000000;

export const isAnimatedGifUrl = (url) => typeof url === "string" && /\.gif(?:[?#]|$)/i.test(url);

export const isGifPin = (pin, sampleUrl = "") =>
  isAnimatedGifUrl(sampleUrl) ||
  Boolean(pin && (isAnimatedGifUrl(pin.sampleUrl) || isAnimatedGifUrl(pin.fullUrl) || isAnimatedGifUrl(pin.previewUrl)));

export function ensureGifBadge(container, existing = null) {
  const badge = existing || (container ? container.querySelector(".pin-gif-badge") : null);
  if (badge) {
    badge.textContent = "GIF";
    badge.classList.remove("d-none");
    return badge;
  }
  if (!container) return null;
  const el = document.createElement("span");
  el.className = "pin-gif-badge";
  el.setAttribute("aria-hidden", "true");
  el.textContent = "GIF";
  container.appendChild(el);
  return el;
}

const getPinPixels = (pin) =>
  pin && typeof pin.width === "number" && typeof pin.height === "number" && pin.width > 0 && pin.height > 0
    ? pin.width * pin.height
    : 0;

const clearTimerSet = (set) => {
  for (const t of set) clearTimeout(t);
  set.clear();
};

const flushTaskQueue = (queue) => {
  const pending = queue.splice(0);
  for (const item of pending) {
    if (typeof item?.onSkip === "function") {
      try { item.onSkip(); } catch {}
    }
  }
};

const runWithSlotTimeout = (slotTimers, timeoutMs, onTimeout, run, onFinish) => {
  let finished = false;
  let timer = null;
  const done = () => {
    if (finished) return;
    finished = true;
    if (timer) {
      clearTimeout(timer);
      slotTimers.delete(timer);
      timer = null;
    }
    onFinish();
  };
  if (timeoutMs > 0) {
    timer = setTimeout(() => {
      slotTimers.delete(timer);
      timer = null;
      if (typeof onTimeout === "function") {
        try { onTimeout(); } catch {}
      }
      done();
    }, timeoutMs);
    if (typeof timer?.unref === "function") timer.unref();
    slotTimers.add(timer);
  }
  try { run(done); } catch { done(); }
};

export function isOriginalImageUrl(url, pin = null) {
  if (pin && pin.hasSample === false) return true;
  if (!url || typeof url !== "string") return false;
  if (/\/images\//i.test(url) && !/\/samples\//i.test(url)) return true;
  return Boolean(pin && pin.fullUrl && url === pin.fullUrl && /\/images\//i.test(url));
}

export function isCompactOriginalImage(url, pin = null) {
  const pixels = getPinPixels(pin);
  if (!url || typeof url !== "string" || pixels <= 0) return false;
  if (/\.(?:jpe?g|webp)(?:[?#]|$)/i.test(url)) return pixels <= COMPACT_ORIGINAL_MAX_PIXELS;
  if (/\.png(?:[?#]|$)/i.test(url)) return pixels <= COMPACT_PNG_MAX_PIXELS;
  return false;
}

export function canDirectLoadGridImage(sampleUrl, pin = null) {
  if (!sampleUrl || typeof sampleUrl !== "string" || isAnimatedGifUrl(sampleUrl) || isGifPin(pin, sampleUrl)) return false;
  const liveConfig = NetworkService.getAdaptiveConfig();
  if (!liveConfig.directSampleInGrid || NetworkService.isSlowNetwork()) return false;
  return !isOriginalImageUrl(sampleUrl, pin) || isCompactOriginalImage(sampleUrl, pin);
}

export function canAutoUpgradeImage(targetUrl, baseUrl, pin = null) {
  if (!targetUrl || !baseUrl || targetUrl === baseUrl || isAnimatedGifUrl(targetUrl)) return false;
  const liveConfig = NetworkService.getAdaptiveConfig();
  if (!liveConfig.upgradeGridToSample || NetworkService.isSlowNetwork()) return false;
  if (isOriginalImageUrl(targetUrl, pin)) {
    const pixels = getPinPixels(pin);
    if (pixels > 0) {
      const maxPixels = /\.png(?:[?#]|$)/i.test(targetUrl) ? MAX_FAST_GRID_PNG_PIXELS : MAX_FAST_GRID_ORIGINAL_PIXELS;
      if (pixels > maxPixels) return false;
    }
    if (!liveConfig.allowOriginalGridUpgrade && !isCompactOriginalImage(targetUrl, pin)) {
      const isReasonableJpeg = /\.(?:jpe?g|webp)(?:[?#]|$)/i.test(targetUrl) && pixels > 0 && pixels <= MEDIUM_ORIGINAL_MAX_PIXELS;
      if (!isReasonableJpeg) return false;
    }
  }
  return true;
}

export function settleWithTimeout(promise, cb, ms = 300) {
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    cb();
  };
  const timer = setTimeout(finish, ms);
  if (timer && typeof timer.unref === "function") timer.unref();
  if (promise && typeof promise.then === "function") {
    promise.then(finish, finish);
  } else {
    finish();
  }
}

export class ImageBaseQueue {
  constructor(options = {}) {
    const normalized = typeof options === "number" ? { fallbackMaxConcurrent: options } : (options || {});
    this.fallbackMaxConcurrent = typeof normalized.fallbackMaxConcurrent === "number"
      ? normalized.fallbackMaxConcurrent
      : DEFAULT_MAX_CONCURRENT_BASE_LOADS;
    this.slotTimeoutMs = typeof normalized.slotTimeoutMs === "number"
      ? normalized.slotTimeoutMs
      : BASE_SLOT_TIMEOUT_MS;
    this.onIdle = typeof normalized.onIdle === "function" ? normalized.onIdle : null;
    this.active = 0;
    this.queue = [];
    this.generation = 0;
    this.slotTimers = new Set();
  }

  getMaxConcurrent() {
    const adaptive = NetworkService.getAdaptiveConfig().maxConcurrentBaseLoads;
    if (typeof adaptive === "number" && adaptive > 0) {
      return adaptive;
    }
    return NetworkService.isSlowNetwork() ? 3 : this.fallbackMaxConcurrent;
  }

  hasPending() {
    return this.active > 0 || this.queue.length > 0;
  }

  clearSlotTimers() { clearTimerSet(this.slotTimers); }

  flush() { flushTaskQueue(this.queue); }

  reset() {
    this.generation += 1;
    this.clearSlotTimers();
    this.flush();
    this.active = 0;
  }

  notifyIdleIfReady() {
    if (!this.hasPending() && typeof this.onIdle === "function") {
      try { this.onIdle(); } catch {}
    }
  }

  enqueue(task) {
    if (!task) return;
    if (task.priority) {
      let insertIdx = 0;
      while (insertIdx < this.queue.length && this.queue[insertIdx]?.priority) insertIdx += 1;
      this.queue.splice(insertIdx, 0, task);
    } else {
      this.queue.push(task);
    }
    this.drain();
  }

  drain() {
    const maxConcurrent = Math.max(1, this.getMaxConcurrent());
    const gen = this.generation;
    while (this.active < maxConcurrent && this.queue.length > 0) {
      const next = this.queue.shift();
      const runFn = typeof next === "function" ? next : next?.run;
      if (typeof runFn !== "function") continue;
      if (typeof next?.shouldRun === "function" && !next.shouldRun()) {
        if (typeof next.onSkip === "function") { try { next.onSkip(); } catch {} }
        continue;
      }
      this.active += 1;
      runWithSlotTimeout(
        this.slotTimers,
        this.slotTimeoutMs,
        () => { if (gen === this.generation && typeof next?.onTimeout === "function") next.onTimeout(); },
        runFn,
        () => {
          if (gen !== this.generation) return;
          this.active = Math.max(0, this.active - 1);
          this.drain();
        }
      );
    }
    this.notifyIdleIfReady();
  }
}

export class ImageUpgradeQueue {
  constructor(fallbackMaxConcurrent = DEFAULT_MAX_CONCURRENT_UPGRADES, options = {}) {
    this.fallbackMaxConcurrent = fallbackMaxConcurrent;
    this.isPausedFn = typeof options?.isPaused === "function" ? options.isPaused : null;
    this.slotTimeoutMs = typeof options?.slotTimeoutMs === "number" ? options.slotTimeoutMs : UPGRADE_SLOT_TIMEOUT_MS;
    this.active = 0;
    this.queue = [];
    this.generation = 0;
    this.slotTimers = new Set();
  }

  setPausePredicate(fn) { this.isPausedFn = typeof fn === "function" ? fn : null; }

  isPaused() {
    if (!this.isPausedFn) return false;
    try { return Boolean(this.isPausedFn()); } catch { return false; }
  }

  getMaxConcurrent() {
    const adaptive = NetworkService.getAdaptiveConfig().maxConcurrentUpgrades;
    return typeof adaptive === "number" ? adaptive : (NetworkService.isSlowNetwork() ? 0 : this.fallbackMaxConcurrent);
  }

  clearSlotTimers() { clearTimerSet(this.slotTimers); }

  flush() { flushTaskQueue(this.queue); }

  reset() {
    this.generation += 1;
    this.clearSlotTimers();
    this.flush();
    this.active = 0;
  }

  enqueue(task) {
    if (NetworkService.isSlowNetwork() || this.getMaxConcurrent() <= 0) {
      if (typeof task?.onSkip === "function") { try { task.onSkip(); } catch {} }
      return;
    }
    this.queue.push(task);
    this.drain();
  }

  drain() {
    const maxConcurrent = this.getMaxConcurrent();
    if (NetworkService.isSlowNetwork() || maxConcurrent <= 0) {
      this.flush();
      return;
    }
    if (this.isPaused()) return;
    const gen = this.generation;
    while (this.active < maxConcurrent && this.queue.length > 0 && !this.isPaused()) {
      const next = this.queue.shift();
      const runFn = typeof next === "function" ? next : next?.run;
      if (typeof runFn !== "function") continue;
      if (typeof next?.shouldRun === "function" && !next.shouldRun()) {
        if (typeof next.onSkip === "function") { try { next.onSkip(); } catch {} }
        continue;
      }
      this.active += 1;
      runWithSlotTimeout(
        this.slotTimers,
        this.slotTimeoutMs,
        () => { if (gen === this.generation && typeof next?.onTimeout === "function") next.onTimeout(); },
        runFn,
        () => {
          if (gen !== this.generation) return;
          this.active = Math.max(0, this.active - 1);
          this.drain();
        }
      );
    }
  }
}

export class GifPlaybackPool {
  constructor({ isPaused = null, maxDownloadFast = 2, maxDownloadSlow = 1, maxActiveWide = 6, maxActiveMobile = 3, downloadTimeoutMs = UPGRADE_SLOT_TIMEOUT_MS } = {}) {
    this.isPausedFn = typeof isPaused === "function" ? isPaused : null;
    this.maxDownloadFast = maxDownloadFast;
    this.maxDownloadSlow = maxDownloadSlow;
    this.maxActiveWide = maxActiveWide;
    this.maxActiveMobile = maxActiveMobile;
    this.downloadTimeoutMs = downloadTimeoutMs;
    this.visibleEntries = new Set();
    this.hoveredEntries = new Set();
    this.activeEntries = new Map();
    this.downloadQueue = [];
    this.activeDownloads = 0;
    this.generation = 0;
    this.slotTimers = new Set();
    this.pausedExternally = false;
    this.onVisibilityChange = null;
  }

  ensureVisibilityListener() {
    if (this.onVisibilityChange || typeof document === "undefined" || typeof document.addEventListener !== "function") return;
    this.onVisibilityChange = () => this.reconcile();
    document.addEventListener("visibilitychange", this.onVisibilityChange);
  }

  isAutoPlayAllowed() {
    if (this.pausedExternally || (typeof document !== "undefined" && document.hidden)) return false;
    const cfg = NetworkService.getAdaptiveConfig();
    return Boolean(cfg && cfg.tier === "fast" && !cfg.isDataSaver && !NetworkService.isSlowNetwork());
  }

  isHoverPlayAllowed() {
    if (this.pausedExternally || (typeof document !== "undefined" && document.hidden)) return false;
    const conn = typeof navigator !== "undefined" ? (navigator.connection || navigator.mozConnection || navigator.webkitConnection) : null;
    return !(conn && conn.saveData === true);
  }

  setExternalPaused(paused) {
    const next = Boolean(paused);
    if (this.pausedExternally === next) return;
    this.pausedExternally = next;
    this.reconcile();
  }

  onVisible(entry) {
    if (!entry) return;
    this.ensureVisibilityListener();
    this.visibleEntries.add(entry);
    this.reconcile();
  }

  onHidden(entry) {
    if (!entry) return;
    this.visibleEntries.delete(entry);
    if (!entry.hovered) this.deactivate(entry);
    this.reconcile();
  }

  onHoverStart(entry) {
    if (!entry) return;
    this.ensureVisibilityListener();
    entry.hovered = true;
    this.hoveredEntries.add(entry);
    this.reconcile();
  }

  onHoverEnd(entry) {
    if (!entry) return;
    entry.hovered = false;
    this.hoveredEntries.delete(entry);
    this.reconcile();
  }

  unregister(entry) {
    if (!entry) return;
    entry.hovered = false;
    this.hoveredEntries.delete(entry);
    this.visibleEntries.delete(entry);
    this.deactivate(entry);
    this.reconcile();
  }

  deactivate(entry) {
    const wasActive = this.activeEntries.delete(entry);
    const idx = this.downloadQueue.indexOf(entry);
    if (idx !== -1) this.downloadQueue.splice(idx, 1);
    if (wasActive && typeof entry.stop === "function") {
      try { entry.stop(); } catch {}
    }
  }

  reconcile() {
    const alive = (e) => Boolean(e && (typeof e.isAlive !== "function" || e.isAlive()));
    for (const e of [...this.visibleEntries]) if (!alive(e)) this.visibleEntries.delete(e);
    for (const e of [...this.hoveredEntries]) if (!e.hovered || !alive(e)) this.hoveredEntries.delete(e);

    const cfg = NetworkService.getAdaptiveConfig();
    const maxAuto = this.isAutoPlayAllowed() ? (cfg?.isWideViewport ? this.maxActiveWide : this.maxActiveMobile) : 0;
    const desired = new Set();

    if (this.isHoverPlayAllowed()) {
      for (const e of this.hoveredEntries) {
        if (desired.size >= Math.max(1, maxAuto)) break;
        desired.add(e);
      }
    }
    if (maxAuto > 0) {
      for (const e of [...this.activeEntries.keys(), ...this.visibleEntries]) {
        if (desired.size >= maxAuto) break;
        if (this.visibleEntries.has(e) && alive(e)) desired.add(e);
      }
    }

    for (const e of [...this.activeEntries.keys()]) {
      if (!desired.has(e)) this.deactivate(e);
    }
    for (const e of desired) {
      if (this.activeEntries.has(e)) continue;
      this.activeEntries.set(e, true);
      if (e.hovered) this.downloadQueue.unshift(e);
      else this.downloadQueue.push(e);
    }
    this.drain();
  }

  drain() {
    const maxConc = this.isAutoPlayAllowed() ? this.maxDownloadFast : this.maxDownloadSlow;
    const gen = this.generation;
    while (this.activeDownloads < maxConc && this.downloadQueue.length > 0) {
      const next = this.downloadQueue[0];
      if (!next) { this.downloadQueue.shift(); continue; }
      if (this.isPausedFn && this.isPausedFn() && !next.hovered) break;
      this.downloadQueue.shift();
      if (!this.activeEntries.has(next) || (typeof next.isAlive === "function" && !next.isAlive())) continue;
      this.activeDownloads += 1;
      runWithSlotTimeout(
        this.slotTimers,
        this.downloadTimeoutMs,
        () => { if (gen === this.generation && this.activeEntries.has(next)) next.stop(); },
        (done) => next.start(done),
        () => {
          if (gen !== this.generation) return;
          this.activeDownloads = Math.max(0, this.activeDownloads - 1);
          this.drain();
        }
      );
    }
  }

  reset() {
    this.generation += 1;
    clearTimerSet(this.slotTimers);
    if (this.onVisibilityChange && typeof document !== "undefined" && typeof document.removeEventListener === "function") {
      document.removeEventListener("visibilitychange", this.onVisibilityChange);
      this.onVisibilityChange = null;
    }
    const active = [...this.activeEntries.keys()];
    this.activeEntries.clear();
    this.visibleEntries.clear();
    this.hoveredEntries.clear();
    this.downloadQueue = [];
    this.activeDownloads = 0;
    for (const e of active) {
      e.hovered = false;
      try { e.stop(); } catch {}
    }
  }
}
