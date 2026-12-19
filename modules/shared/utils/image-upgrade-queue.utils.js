import { NetworkService } from "../../core/services/network.service.js?v=6.5";

const DEFAULT_MAX_CONCURRENT_BASE_LOADS = 6;
const DEFAULT_MAX_CONCURRENT_UPGRADES = 3;
const BASE_SLOT_TIMEOUT_MS = 15000;
const UPGRADE_SLOT_TIMEOUT_MS = 20000;
const COMPACT_ORIGINAL_MAX_PIXELS = 2200000;
const MEDIUM_ORIGINAL_MAX_PIXELS = 4500000;
const COMPACT_PNG_MAX_PIXELS = 1100000;

export function isOriginalImageUrl(url, pin = null) {
  if (pin && pin.hasSample === false) return true;
  if (!url || typeof url !== "string") return false;
  if (/\/images\//i.test(url) && !/\/samples\//i.test(url)) return true;
  if (pin && pin.fullUrl && url === pin.fullUrl && /\/images\//i.test(url)) return true;
  return false;
}

export function isCompactOriginalImage(url, pin = null) {
  if (!url || typeof url !== "string") return false;
  if (!pin || typeof pin.width !== "number" || typeof pin.height !== "number") return false;
  if (pin.width <= 0 || pin.height <= 0) return false;
  const pixels = pin.width * pin.height;
  if (/\.(?:jpe?g|webp)(?:[?#]|$)/i.test(url)) {
    return pixels <= COMPACT_ORIGINAL_MAX_PIXELS;
  }
  if (/\.png(?:[?#]|$)/i.test(url)) {
    return pixels <= COMPACT_PNG_MAX_PIXELS;
  }
  return false;
}

export function canDirectLoadGridImage(sampleUrl, pin = null) {
  if (!sampleUrl || typeof sampleUrl !== "string") return false;
  const liveConfig = NetworkService.getAdaptiveConfig();
  if (!liveConfig.directSampleInGrid || NetworkService.isSlowNetwork()) return false;
  if (!isOriginalImageUrl(sampleUrl, pin)) return true;
  return isCompactOriginalImage(sampleUrl, pin);
}

export function canAutoUpgradeImage(targetUrl, baseUrl, pin = null) {
  if (!targetUrl || !baseUrl || targetUrl === baseUrl) return false;
  const liveConfig = NetworkService.getAdaptiveConfig();
  if (!liveConfig.upgradeGridToSample || NetworkService.isSlowNetwork()) return false;
  if (isOriginalImageUrl(targetUrl, pin) && !liveConfig.allowOriginalGridUpgrade && !isCompactOriginalImage(targetUrl, pin)) {
    const isReasonableJpeg =
      /\.(?:jpe?g|webp)(?:[?#]|$)/i.test(targetUrl) &&
      pin &&
      typeof pin.width === "number" &&
      typeof pin.height === "number" &&
      pin.width > 0 &&
      pin.height > 0 &&
      (pin.width * pin.height) <= MEDIUM_ORIGINAL_MAX_PIXELS;
    if (!isReasonableJpeg) {
      return false;
    }
  }
  return true;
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

  clearSlotTimers() {
    for (const timer of this.slotTimers) {
      clearTimeout(timer);
    }
    this.slotTimers.clear();
  }

  flush() {
    const pending = this.queue;
    this.queue = [];
    for (const item of pending) {
      if (item && typeof item.onSkip === "function") {
        try {
          item.onSkip();
        } catch {}
      }
    }
  }

  reset() {
    this.generation += 1;
    this.clearSlotTimers();
    this.flush();
    this.active = 0;
  }

  notifyIdleIfReady() {
    if (!this.hasPending() && typeof this.onIdle === "function") {
      try {
        this.onIdle();
      } catch {}
    }
  }

  enqueue(task) {
    if (!task) return;
    if (task.priority) {
      let insertIdx = 0;
      while (insertIdx < this.queue.length && this.queue[insertIdx]?.priority) {
        insertIdx += 1;
      }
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
      if (!next) continue;
      const runFn = typeof next === "function" ? next : next.run;
      if (typeof runFn !== "function") continue;
      if (typeof next === "object" && typeof next.shouldRun === "function" && !next.shouldRun()) {
        if (typeof next.onSkip === "function") {
          try {
            next.onSkip();
          } catch {}
        }
        continue;
      }
      this.active += 1;
      let finished = false;
      let slotTimer = null;
      const done = () => {
        if (finished) return;
        finished = true;
        if (slotTimer) {
          clearTimeout(slotTimer);
          this.slotTimers.delete(slotTimer);
          slotTimer = null;
        }
        if (gen !== this.generation) return;
        this.active = Math.max(0, this.active - 1);
        this.drain();
      };
      if (this.slotTimeoutMs > 0) {
        slotTimer = setTimeout(() => {
          this.slotTimers.delete(slotTimer);
          slotTimer = null;
          done();
        }, this.slotTimeoutMs);
        if (slotTimer && typeof slotTimer.unref === "function") {
          slotTimer.unref();
        }
        this.slotTimers.add(slotTimer);
      }
      try {
        runFn(done);
      } catch {
        done();
      }
    }
    this.notifyIdleIfReady();
  }
}

export class ImageUpgradeQueue {
  constructor(fallbackMaxConcurrent = DEFAULT_MAX_CONCURRENT_UPGRADES, options = {}) {
    this.fallbackMaxConcurrent = fallbackMaxConcurrent;
    this.isPausedFn = typeof options?.isPaused === "function" ? options.isPaused : null;
    this.slotTimeoutMs = typeof options?.slotTimeoutMs === "number"
      ? options.slotTimeoutMs
      : UPGRADE_SLOT_TIMEOUT_MS;
    this.active = 0;
    this.queue = [];
    this.generation = 0;
    this.slotTimers = new Set();
  }

  setPausePredicate(fn) {
    this.isPausedFn = typeof fn === "function" ? fn : null;
  }

  isPaused() {
    if (!this.isPausedFn) return false;
    try {
      return Boolean(this.isPausedFn());
    } catch {
      return false;
    }
  }

  getMaxConcurrent() {
    const adaptive = NetworkService.getAdaptiveConfig().maxConcurrentUpgrades;
    if (typeof adaptive === "number") {
      return adaptive;
    }
    return NetworkService.isSlowNetwork() ? 0 : this.fallbackMaxConcurrent;
  }

  clearSlotTimers() {
    for (const timer of this.slotTimers) {
      clearTimeout(timer);
    }
    this.slotTimers.clear();
  }

  flush() {
    const pending = this.queue;
    this.queue = [];
    for (const item of pending) {
      if (item && typeof item.onSkip === "function") {
        try {
          item.onSkip();
        } catch {}
      }
    }
  }

  reset() {
    this.generation += 1;
    this.clearSlotTimers();
    this.flush();
    this.active = 0;
  }

  enqueue(task) {
    const maxConcurrent = this.getMaxConcurrent();
    if (NetworkService.isSlowNetwork() || maxConcurrent <= 0) {
      if (task && typeof task.onSkip === "function") {
        try {
          task.onSkip();
        } catch {}
      }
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
    if (this.isPaused()) {
      return;
    }
    const gen = this.generation;
    while (this.active < maxConcurrent && this.queue.length > 0) {
      if (this.isPaused()) {
        break;
      }
      const next = this.queue.shift();
      if (!next) continue;
      const runFn = typeof next === "function" ? next : next.run;
      if (typeof runFn !== "function") continue;
      if (typeof next === "object" && typeof next.shouldRun === "function" && !next.shouldRun()) {
        if (typeof next.onSkip === "function") {
          try {
            next.onSkip();
          } catch {}
        }
        continue;
      }
      this.active += 1;
      let finished = false;
      let slotTimer = null;
      const done = () => {
        if (finished) return;
        finished = true;
        if (slotTimer) {
          clearTimeout(slotTimer);
          this.slotTimers.delete(slotTimer);
          slotTimer = null;
        }
        if (gen !== this.generation) return;
        this.active = Math.max(0, this.active - 1);
        this.drain();
      };
      if (this.slotTimeoutMs > 0) {
        slotTimer = setTimeout(() => {
          this.slotTimers.delete(slotTimer);
          slotTimer = null;
          done();
        }, this.slotTimeoutMs);
        if (slotTimer && typeof slotTimer.unref === "function") {
          slotTimer.unref();
        }
        this.slotTimers.add(slotTimer);
      }
      try {
        runFn(done);
      } catch {
        done();
      }
    }
  }
}
