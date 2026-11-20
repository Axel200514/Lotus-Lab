export function deriveSafebooruThumbnailUrl(url) {
  if (!url || typeof url !== "string") return "";
  const clean = url.trim();
  if (!clean) return "";
  if (/^https?:\/\/(?:[^/]+\.)?safebooru\.org\/thumbnails\//i.test(clean)) {
    return clean;
  }
  const match = clean.match(/^(https?:\/\/(?:[^/]+\.)?safebooru\.org)\/(?:samples|images)\/(\d+)\/(?:sample_)?([^/?#]+?)(?:\.[^./?#]+)(?:[?#].*)?$/i);
  if (!match) return "";
  const [, origin, dir, baseName] = match;
  if (/\.gif$/i.test(clean)) return "";
  return `${origin}/thumbnails/${dir}/thumbnail_${baseName}.jpg`;
}

export class NetworkService {
  static listeners = new Set();
  static initialized = false;
  static observedSlow = false;
  static initialSlowBoot = false;
  static hadSlowBoot = false;
  static slowStreak = 0;
  static fastStreak = 0;
  static recentLatencies = [];

  static getConnection() {
    if (typeof navigator === "undefined") return null;
    return navigator.connection || navigator.mozConnection || navigator.webkitConnection || null;
  }

  static resetTelemetry() {
    this.observedSlow = false;
    this.initialSlowBoot = false;
    this.hadSlowBoot = false;
    this.slowStreak = 0;
    this.fastStreak = 0;
    this.recentLatencies = [];
  }

  static detectInitialSlowFromResources() {
    if (typeof performance === "undefined" || typeof performance.getEntriesByType !== "function") {
      return false;
    }
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      return false;
    }
    const pageOrigin = typeof window !== "undefined" && window.location ? window.location.origin : "";
    try {
      const navEntries = performance.getEntriesByType("navigation") || [];
      const nav = navEntries[0];
      const bootTimeMs = Math.max(
        typeof performance.now === "function" ? performance.now() : 0,
        nav && typeof nav.domContentLoadedEventEnd === "number" ? nav.domContentLoadedEventEnd : 0
      );
      if (nav && typeof nav.responseEnd === "number" && typeof nav.requestStart === "number" && nav.requestStart > 0) {
        if (nav.responseEnd - nav.requestStart >= 1500) {
          if (bootTimeMs >= 4000) {
            this.initialSlowBoot = true;
            this.hadSlowBoot = true;
          }
          return true;
        }
      }
      const resources = performance.getEntriesByType("resource") || [];
      let slowOwnResources = 0;
      for (const entry of resources) {
        if (!entry || typeof entry.name !== "string") continue;
        if (pageOrigin && !entry.name.startsWith(pageOrigin)) continue;
        const netTime = (typeof entry.responseEnd === "number" && typeof entry.requestStart === "number" && entry.requestStart > 0)
          ? (entry.responseEnd - entry.requestStart)
          : entry.duration;
        if (typeof netTime === "number" && netTime >= 1000) {
          slowOwnResources += 1;
        }
      }
      if ((slowOwnResources >= 2 && bootTimeMs >= 3000) || (slowOwnResources >= 1 && bootTimeMs >= 4000)) {
        if (bootTimeMs >= 4000) {
          this.initialSlowBoot = true;
          this.hadSlowBoot = true;
        }
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  static recordFetchSample(durationMs, networkFailed = false) {
    const prevSlow = this.isSlowNetwork();
    const prevMediumOrSlow = this.isMediumOrSlowLatency();
    const prevHadSlowBoot = this.hadSlowBoot;
    if (!networkFailed && typeof durationMs === "number" && durationMs >= 0) {
      this.recentLatencies.push(durationMs);
      if (this.recentLatencies.length > 5) {
        this.recentLatencies.shift();
      }
      if (this.hadSlowBoot && this.recentLatencies.length >= 3) {
        const avg = this.recentLatencies.reduce((sum, v) => sum + v, 0) / this.recentLatencies.length;
        if (avg < 300) {
          this.hadSlowBoot = false;
        }
      }
    }

    const requiredFastStreak = this.initialSlowBoot ? 3 : 2;
    const fastThresholdMs = this.initialSlowBoot ? 800 : 1200;
    const singleShotSlowThreshold = this.hasStrongConnectionHint() ? 7000 : 4500;

    if (durationMs >= singleShotSlowThreshold) {
      this.observedSlow = true;
      this.slowStreak = 2;
      this.fastStreak = 0;
    } else if (networkFailed || durationMs >= 2200) {
      this.slowStreak += 1;
      this.fastStreak = 0;
      if (this.slowStreak >= 2) {
        this.observedSlow = true;
      }
    } else if (!networkFailed && durationMs >= 0 && durationMs < fastThresholdMs) {
      this.slowStreak = 0;
      this.fastStreak += 1;
      if (this.fastStreak >= requiredFastStreak) {
        this.observedSlow = false;
        this.initialSlowBoot = false;
      }
    } else if (!networkFailed && durationMs >= fastThresholdMs) {
      this.fastStreak = 0;
    }
    const nextSlow = this.isSlowNetwork();
    const nextMediumOrSlow = this.isMediumOrSlowLatency();
    const nextHadSlowBoot = this.hadSlowBoot;
    if (prevSlow !== nextSlow || prevMediumOrSlow !== nextMediumOrSlow || prevHadSlowBoot !== nextHadSlowBoot) {
      this.notifyChange();
    }
  }

  static hasStrongConnectionHint() {
    const conn = this.getConnection();
    if (!conn || conn.saveData === true) return false;
    const type = typeof conn.effectiveType === "string" ? conn.effectiveType.toLowerCase() : "";
    if (type !== "4g") return false;
    const hasGoodDownlink = typeof conn.downlink !== "number" || conn.downlink === 0 || conn.downlink >= 5;
    const hasGoodRtt = typeof conn.rtt !== "number" || conn.rtt === 0 || conn.rtt < 250;
    return hasGoodDownlink && hasGoodRtt;
  }

  static isMediumOrSlowLatency() {
    if (this.isSlowNetwork()) return true;
    if (this.hadSlowBoot) return true;
    const conn = this.getConnection();
    if (conn) {
      const rtt = typeof conn.rtt === "number" ? conn.rtt : 0;
      const downlink = typeof conn.downlink === "number" ? conn.downlink : 0;
      if (rtt >= 300) {
        return true;
      }
      if (downlink > 0 && downlink <= 2.5) {
        return true;
      }
      if (rtt >= 200 && downlink > 0 && downlink <= 4) {
        return true;
      }
    }
    if (this.recentLatencies.length >= 3) {
      const avg = this.recentLatencies.reduce((sum, v) => sum + v, 0) / this.recentLatencies.length;
      if (avg >= 1200) {
        return true;
      }
    }
    return false;
  }

  static isSlowConnectionDetected() {
    const conn = this.getConnection();
    if (!conn) return false;
    if (conn.saveData === true) return true;
    const type = typeof conn.effectiveType === "string" ? conn.effectiveType.toLowerCase() : "";
    if (type === "slow-2g" || type === "2g" || type === "3g") {
      return true;
    }
    if (typeof conn.downlink === "number" && conn.downlink > 0 && conn.downlink <= 1.5) {
      return true;
    }
    if (typeof conn.rtt === "number" && conn.rtt >= 450) {
      return true;
    }
    return false;
  }

  static isSlowNetwork() {
    return this.isSlowConnectionDetected() || this.observedSlow;
  }

  static getAdaptiveConfig() {
    const isSlow = this.isSlowNetwork();
    const isMediumOrSlow = isSlow || this.isMediumOrSlowLatency();
    const conn = this.getConnection();
    const effectiveType = conn && typeof conn.effectiveType === "string" ? conn.effectiveType : "";

    if (isSlow) {
      return {
        effectiveType,
        isDataSaver: true,
        feedLimit: 12,
        savedPageSize: 16,
        timeoutMs: 18000,
        relatedTimeoutMs: 10000,
        observerRootMargin: "160px 0px",
        scrollRemainingThreshold: 350,
        modalObserverRootMargin: "150px 0px",
        modalScrollRemainingThreshold: 250,
        cardRootMargin: "120px",
        directSampleInGrid: false,
        upgradeGridToSample: false,
        allowOriginalGridUpgrade: false,
        maxConcurrentUpgrades: 0,
        batchCooldownMs: 800,
        visualGateMinRatio: 0.75,
        visualGateMaxWaitMs: 8000,
        preloadFullInModal: false,
        maxRelatedLimit: 6
      };
    }

    return {
      effectiveType,
      isDataSaver: false,
      feedLimit: (this.hadSlowBoot && isMediumOrSlow) ? 12 : 24,
      savedPageSize: 24,
      timeoutMs: 9500,
      relatedTimeoutMs: 4500,
      observerRootMargin: isMediumOrSlow ? "320px 0px" : "600px 0px",
      scrollRemainingThreshold: isMediumOrSlow ? 500 : 750,
      modalObserverRootMargin: isMediumOrSlow ? "220px 0px" : "300px 0px",
      modalScrollRemainingThreshold: isMediumOrSlow ? 350 : 450,
      cardRootMargin: "180px",
      directSampleInGrid: !isMediumOrSlow,
      upgradeGridToSample: true,
      allowOriginalGridUpgrade: !isMediumOrSlow,
      maxConcurrentUpgrades: (this.hadSlowBoot && isMediumOrSlow) ? 1 : (isMediumOrSlow ? 2 : 6),
      batchCooldownMs: isMediumOrSlow ? 500 : 300,
      visualGateMinRatio: 0.7,
      visualGateMaxWaitMs: 4500,
      preloadFullInModal: !isMediumOrSlow,
      maxRelatedLimit: 8
    };
  }

  static init() {
    if (this.initialized) return;
    this.initialized = true;
    if (this.detectInitialSlowFromResources()) {
      this.observedSlow = true;
    }
    const conn = this.getConnection();
    if (conn && typeof conn.addEventListener === "function") {
      conn.addEventListener("change", () => {
        this.slowStreak = 0;
        this.fastStreak = 0;
        this.recentLatencies = [];
        if (!this.isSlowConnectionDetected()) {
          this.observedSlow = false;
          this.initialSlowBoot = false;
          this.hadSlowBoot = false;
        }
        this.notifyChange();
      });
    }
    this.syncBodyClass();
  }

  static syncBodyClass() {
    if (typeof document !== "undefined" && document.body) {
      document.body.classList.toggle("data-saver-active", this.isSlowNetwork());
    }
  }

  static notifyChange() {
    this.syncBodyClass();
    const config = this.getAdaptiveConfig();
    for (const cb of this.listeners) {
      try {
        cb(config);
      } catch {}
    }
  }

  static subscribe(callback) {
    if (typeof callback !== "function") return () => {};
    this.init();
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  }
}
