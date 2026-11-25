import { NetworkService } from "../../core/services/network.service.js?v=6.2";

const DEFAULT_MAX_CONCURRENT_UPGRADES = 6;
const COMPACT_ORIGINAL_MAX_PIXELS = 2200000;
const MEDIUM_ORIGINAL_MAX_PIXELS = 4500000;
const COMPACT_PNG_MAX_PIXELS = 700000;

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

export class ImageUpgradeQueue {
  constructor(fallbackMaxConcurrent = DEFAULT_MAX_CONCURRENT_UPGRADES) {
    this.fallbackMaxConcurrent = fallbackMaxConcurrent;
    this.active = 0;
    this.queue = [];
    this.generation = 0;
  }

  getMaxConcurrent() {
    const adaptive = NetworkService.getAdaptiveConfig().maxConcurrentUpgrades;
    if (typeof adaptive === "number") {
      return adaptive;
    }
    return NetworkService.isSlowNetwork() ? 0 : this.fallbackMaxConcurrent;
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
      const done = () => {
        if (finished) return;
        finished = true;
        if (gen !== this.generation) return;
        this.active = Math.max(0, this.active - 1);
        this.drain();
      };
      try {
        runFn(done);
      } catch {
        done();
      }
    }
  }
}
