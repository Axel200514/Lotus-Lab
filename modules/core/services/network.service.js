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
  static connectionOverrideFast = false;
  static slowStreak = 0;
  static fastStreak = 0;
  static fastImageStreak = 0;
  static slowImageStreak = 0;
  static recentLatencies = [];

  static getConnection() {
    if (typeof navigator === "undefined") return null;
    return navigator.connection || navigator.mozConnection || navigator.webkitConnection || null;
  }

  static resetTelemetry() {
    this.observedSlow = false;
    this.initialSlowBoot = false;
    this.hadSlowBoot = false;
    this.connectionOverrideFast = false;
    this.slowStreak = 0;
    this.fastStreak = 0;
    this.fastImageStreak = 0;
    this.slowImageStreak = 0;
    this.recentLatencies = [];
  }

  static isLocalOrigin() {
    if (typeof window === "undefined" || !window.location) return false;
    const host = (window.location.hostname || "").toLowerCase();
    if (!host) return false;
    if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]") return true;
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    return false;
  }

  static detectInitialSlowFromResources() {
    if (typeof performance === "undefined" || typeof performance.getEntriesByType !== "function") {
      return false;
    }
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      return false;
    }
    const pageOrigin = typeof window !== "undefined" && window.location ? window.location.origin : "";
    const isLocal = this.isLocalOrigin();
    try {
      const navEntries = performance.getEntriesByType("navigation") || [];
      const nav = navEntries[0];
      const bootTimeMs = Math.max(
        typeof performance.now === "function" ? performance.now() : 0,
        nav && typeof nav.domContentLoadedEventEnd === "number" ? nav.domContentLoadedEventEnd : 0
      );
      if (!isLocal) {
        const navThresholdMs = this.hasStrongConnectionHint() ? 5000 : 3500;
        if (nav && typeof nav.responseEnd === "number" && typeof nav.requestStart === "number" && nav.requestStart > 0) {
          if (nav.responseEnd - nav.requestStart >= navThresholdMs) {
            this.initialSlowBoot = true;
            this.hadSlowBoot = true;
            return true;
          }
        }
      }
      const resources = performance.getEntriesByType("resource") || [];
      let slowOwnResources = 0;
      for (const entry of resources) {
        if (!entry || typeof entry.name !== "string") continue;
        if (pageOrigin && !entry.name.startsWith(pageOrigin)) continue;
        const netTime = (typeof entry.responseEnd === "number" && typeof entry.requestStart === "number" && entry.requestStart > 0)
          ? (entry.responseEnd - entry.requestStart)
          : 0;
        const totalTime = typeof entry.duration === "number" ? entry.duration : 0;
        if (Math.max(netTime, totalTime) >= 1000) {
          slowOwnResources += 1;
        }
      }
      if (slowOwnResources >= 4 && bootTimeMs >= 2400) {
        this.hadSlowBoot = true;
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
        if (avg < 600) {
          this.hadSlowBoot = false;
        }
      }
    }

    const requiredFastStreak = this.initialSlowBoot ? 3 : 2;
    const fastThresholdMs = this.initialSlowBoot ? 1200 : 1800;
    const singleShotSlowThreshold = this.hasStrongConnectionHint() ? 8500 : 7500;
    const repeatedSlowThreshold = 4500;

    if (durationMs >= singleShotSlowThreshold) {
      this.observedSlow = true;
      this.slowStreak = 2;
      this.fastStreak = 0;
      this.fastImageStreak = 0;
    } else if (networkFailed || durationMs >= repeatedSlowThreshold) {
      this.slowStreak += 1;
      this.fastStreak = 0;
      this.fastImageStreak = 0;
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

  static recordImageLoad(durationMs) {
    if (typeof durationMs !== "number" || !Number.isFinite(durationMs)) return;
    if (durationMs < 25) return;
    const conn = this.getConnection();
    if (conn && conn.saveData === true) return;

    const slowByConn = this.isSlowConnectionDetected();
    if (durationMs < 500) {
      this.slowImageStreak = 0;
      if (!slowByConn && !this.observedSlow && !this.hadSlowBoot && !this.initialSlowBoot) return;
      this.fastImageStreak += 1;
      if (this.fastImageStreak >= 3) {
        const prevSlow = this.isSlowNetwork();
        const prevMediumOrSlow = this.isMediumOrSlowLatency();
        const prevHadSlowBoot = this.hadSlowBoot;
        if (slowByConn) {
          this.connectionOverrideFast = true;
        }
        this.observedSlow = false;
        this.initialSlowBoot = false;
        this.hadSlowBoot = false;
        this.slowStreak = 0;
        this.fastImageStreak = 0;
        const nextSlow = this.isSlowNetwork();
        const nextMediumOrSlow = this.isMediumOrSlowLatency();
        const nextHadSlowBoot = this.hadSlowBoot;
        if (prevSlow !== nextSlow || prevMediumOrSlow !== nextMediumOrSlow || prevHadSlowBoot !== nextHadSlowBoot) {
          this.notifyChange();
        }
      }
    } else if (durationMs >= 1100) {
      this.fastImageStreak = 0;
      this.slowImageStreak += 1;
      if (this.slowImageStreak >= 3 && !this.hadSlowBoot) {
        const prevMediumOrSlow = this.isMediumOrSlowLatency();
        this.hadSlowBoot = true;
        this.connectionOverrideFast = false;
        const nextMediumOrSlow = this.isMediumOrSlowLatency();
        if (prevMediumOrSlow !== nextMediumOrSlow) {
          this.notifyChange();
        }
      }
    } else {
      this.slowImageStreak = 0;
    }
  }

  static measureAndRecordImageLoad(url, startedAt = 0, allowFallback = true) {
    let measuredMs = 0;
    let hasTimingEntry = false;
    if (url && typeof performance !== "undefined" && typeof performance.getEntriesByName === "function") {
      const entries = performance.getEntriesByName(url);
      const lastEntry = entries && entries.length > 0 ? entries[entries.length - 1] : null;
      if (lastEntry && typeof lastEntry.duration === "number") {
        hasTimingEntry = true;
        measuredMs = lastEntry.duration;
      }
    }
    if (!hasTimingEntry && allowFallback && startedAt > 0) {
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      measuredMs = now - startedAt;
    }
    if (measuredMs >= 25) {
      this.recordImageLoad(measuredMs);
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
    if (conn && !this.connectionOverrideFast) {
      const rtt = typeof conn.rtt === "number" ? conn.rtt : 0;
      const downlink = typeof conn.downlink === "number" ? conn.downlink : 0;
      if (rtt >= 350) {
        return true;
      }
      if (downlink > 0 && downlink <= 1.7) {
        return true;
      }
      if (rtt >= 250 && downlink > 0 && downlink <= 3) {
        return true;
      }
    }
    if (this.recentLatencies.length >= 3) {
      const avg = this.recentLatencies.reduce((sum, v) => sum + v, 0) / this.recentLatencies.length;
      if (avg >= 2800) {
        return true;
      }
    }
    return false;
  }

  static isSlowConnectionDetected() {
    const conn = this.getConnection();
    if (!conn) return false;
    if (conn.saveData === true) return true;
    if (this.connectionOverrideFast) return false;
    const type = typeof conn.effectiveType === "string" ? conn.effectiveType.toLowerCase() : "";
    if (type === "slow-2g" || type === "2g" || type === "3g") {
      return true;
    }
    if (typeof conn.downlink === "number" && conn.downlink > 0 && conn.downlink <= 0.75) {
      return true;
    }
    if (typeof conn.rtt === "number" && conn.rtt >= 550) {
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
        cardRootMargin: "140px",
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
      feedLimit: isMediumOrSlow ? 12 : 24,
      savedPageSize: 24,
      timeoutMs: 9500,
      relatedTimeoutMs: 4500,
      observerRootMargin: isMediumOrSlow ? "350px 0px" : "600px 0px",
      scrollRemainingThreshold: isMediumOrSlow ? 500 : 750,
      modalObserverRootMargin: isMediumOrSlow ? "220px 0px" : "300px 0px",
      modalScrollRemainingThreshold: isMediumOrSlow ? 350 : 450,
      cardRootMargin: isMediumOrSlow ? "240px" : "360px",
      directSampleInGrid: !isMediumOrSlow,
      upgradeGridToSample: true,
      allowOriginalGridUpgrade: !isMediumOrSlow,
      maxConcurrentUpgrades: isMediumOrSlow ? 3 : 6,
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
        this.fastImageStreak = 0;
        this.slowImageStreak = 0;
        this.connectionOverrideFast = false;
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
