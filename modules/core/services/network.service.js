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
  static fastImageStreak = 0;
  static slowImageStreak = 0;
  static verySlowImageStreak = 0;
  static imageErrorStreak = 0;
  static imageTimeoutStreak = 0;
  static slowEnteredAt = 0;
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
    this.fastImageStreak = 0;
    this.slowImageStreak = 0;
    this.verySlowImageStreak = 0;
    this.imageErrorStreak = 0;
    this.imageTimeoutStreak = 0;
    this.slowEnteredAt = 0;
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
        const navThresholdMs = this.hasStrongConnectionHint() ? 5000 : 2500;
        if (nav && typeof nav.responseEnd === "number" && typeof nav.requestStart === "number" && nav.requestStart > 0) {
          if (nav.responseEnd - nav.requestStart >= navThresholdMs) {
            this.initialSlowBoot = true;
            this.hadSlowBoot = true;
            this.slowEnteredAt = Date.now();
            return true;
          }
        }
      }
      const resources = performance.getEntriesByType("resource") || [];
      let slowOwnResources = 0;
      let lowThroughputOwnResources = 0;
      for (const entry of resources) {
        if (!entry || typeof entry.name !== "string") continue;
        if (pageOrigin && !entry.name.startsWith(pageOrigin)) continue;
        const netTime = (typeof entry.responseEnd === "number" && typeof entry.requestStart === "number" && entry.requestStart > 0)
          ? (entry.responseEnd - entry.requestStart)
          : 0;
        const totalTime = typeof entry.duration === "number" ? entry.duration : 0;
        const effectiveMs = Math.max(netTime, totalTime);
        if (effectiveMs >= 650) {
          slowOwnResources += 1;
        }
        const transferBytes = typeof entry.transferSize === "number" ? entry.transferSize : 0;
        if (transferBytes >= 10000 && netTime >= 150) {
          const mbps = (transferBytes * 8) / (netTime * 1000);
          if (mbps < 2.2) {
            lowThroughputOwnResources += 1;
          }
        }
      }
      const minSlowRes = this.hasStrongConnectionHint() ? 4 : 3;
      const minBootMs = this.hasStrongConnectionHint() ? 2200 : 1800;
      if ((slowOwnResources >= minSlowRes && bootTimeMs >= minBootMs) || lowThroughputOwnResources >= 3) {
        this.hadSlowBoot = true;
      }
      return false;
    } catch {
      return false;
    }
  }

  static getNetworkTier() {
    if (this.isSlowNetwork()) return "slow";
    if (this.isMediumOrSlowLatency()) return "medium";
    return "fast";
  }

  static recordFetchSample(durationMs, networkFailed = false) {
    const prevTier = this.getNetworkTier();
    const prevHadSlowBoot = this.hadSlowBoot;
    if (!networkFailed && typeof durationMs === "number" && durationMs >= 0) {
      this.recentLatencies.push(durationMs);
      if (this.recentLatencies.length > 5) {
        this.recentLatencies.shift();
      }
      if (this.hadSlowBoot && this.recentLatencies.length >= 3) {
        const avg = this.recentLatencies.reduce((sum, v) => sum + v, 0) / this.recentLatencies.length;
        if (avg < 350) {
          this.hadSlowBoot = false;
        }
      }
    }

    const requiredFastStreak = this.initialSlowBoot ? 3 : 2;
    const fastThresholdMs = this.initialSlowBoot ? 800 : (this.hasStrongConnectionHint() ? 1800 : 1200);
    const singleShotSlowThreshold = this.hasStrongConnectionHint() ? 7000 : 6000;
    const repeatedSlowThreshold = 2500;

    if (durationMs >= singleShotSlowThreshold) {
      this.observedSlow = true;
      this.slowEnteredAt = Date.now();
      this.slowStreak = 2;
      this.fastStreak = 0;
      this.fastImageStreak = 0;
    } else if (networkFailed || durationMs >= repeatedSlowThreshold) {
      this.slowStreak += 1;
      this.fastStreak = 0;
      this.fastImageStreak = 0;
      if (this.slowStreak >= 2) {
        this.observedSlow = true;
        this.slowEnteredAt = Date.now();
      }
    } else if (!networkFailed && durationMs >= 0 && durationMs < fastThresholdMs) {
      this.slowStreak = 0;
      this.slowImageStreak = 0;
      this.verySlowImageStreak = 0;
      this.imageErrorStreak = 0;
      this.imageTimeoutStreak = 0;
      this.fastStreak += 1;
      if (this.fastStreak >= requiredFastStreak) {
        this.observedSlow = false;
        this.initialSlowBoot = false;
      }
    } else if (!networkFailed && durationMs >= fastThresholdMs) {
      this.fastStreak = 0;
    }

    const nextTier = this.getNetworkTier();
    const nextHadSlowBoot = this.hadSlowBoot;
    if (prevTier !== nextTier || prevHadSlowBoot !== nextHadSlowBoot) {
      this.notifyChange();
    }
  }

  static recordImageLoad(durationMs, isSubstantialAsset = false) {
    if (typeof durationMs !== "number" || !Number.isFinite(durationMs)) return;
    if (durationMs < 25) return;
    const conn = this.getConnection();
    if (conn && conn.saveData === true) return;

    const prevTier = this.getNetworkTier();
    const prevHadSlowBoot = this.hadSlowBoot;
    const canDegradeFromImage = !isSubstantialAsset && !this.hasStrongConnectionHint();

    if (canDegradeFromImage && durationMs >= 2500) {
      this.fastImageStreak = 0;
      this.slowImageStreak += 1;
      this.verySlowImageStreak += 1;
      if (this.verySlowImageStreak >= 3) {
        this.observedSlow = true;
        this.hadSlowBoot = true;
        this.slowEnteredAt = Date.now();
      } else if (this.slowImageStreak >= 3) {
        this.hadSlowBoot = true;
      }
    } else if (canDegradeFromImage && durationMs >= 1500) {
      this.fastImageStreak = 0;
      this.verySlowImageStreak = 0;
      this.slowImageStreak += 1;
      if (this.slowImageStreak >= 3) {
        this.hadSlowBoot = true;
      }
    } else if (durationMs < 500) {
      this.slowImageStreak = 0;
      this.verySlowImageStreak = 0;
      this.imageErrorStreak = 0;
      this.imageTimeoutStreak = 0;
      const canRecoverFromImage = isSubstantialAsset || durationMs < 400;
      const requiredFastImages = isSubstantialAsset ? 3 : 6;
      const minWaitMs = this.observedSlow ? 15000 : 0;
      if (
        canRecoverFromImage &&
        !this.isSlowConnectionDetected() &&
        (this.observedSlow || this.hadSlowBoot || this.initialSlowBoot) &&
        Date.now() - this.slowEnteredAt >= minWaitMs
      ) {
        this.fastImageStreak += 1;
        if (this.fastImageStreak >= requiredFastImages) {
          this.fastImageStreak = 0;
          if (this.observedSlow) {
            this.observedSlow = false;
            this.initialSlowBoot = false;
            this.slowStreak = 0;
          } else {
            this.hadSlowBoot = false;
          }
        }
      }
    } else {
      this.slowImageStreak = 0;
      this.verySlowImageStreak = 0;
    }

    const nextTier = this.getNetworkTier();
    const nextHadSlowBoot = this.hadSlowBoot;
    if (prevTier !== nextTier || prevHadSlowBoot !== nextHadSlowBoot) {
      this.notifyChange();
    }
  }

  static recordImageError() {
    const conn = this.getConnection();
    if (conn && conn.saveData === true) return;
    const prevTier = this.getNetworkTier();
    const prevHadSlowBoot = this.hadSlowBoot;
    this.fastImageStreak = 0;
    this.imageErrorStreak += 1;
    if (this.hasStrongConnectionHint()) {
      if (this.imageErrorStreak >= 8) {
        this.observedSlow = true;
        this.hadSlowBoot = true;
        this.slowEnteredAt = Date.now();
      }
    } else if (this.imageErrorStreak >= 5) {
      this.observedSlow = true;
      this.hadSlowBoot = true;
      this.slowEnteredAt = Date.now();
    } else if (this.imageErrorStreak >= 3) {
      this.hadSlowBoot = true;
    }
    const nextTier = this.getNetworkTier();
    const nextHadSlowBoot = this.hadSlowBoot;
    if (prevTier !== nextTier || prevHadSlowBoot !== nextHadSlowBoot) {
      this.notifyChange();
    }
  }

  static recordImageTimeout() {
    const conn = this.getConnection();
    if (conn && conn.saveData === true) return;
    const prevTier = this.getNetworkTier();
    const prevHadSlowBoot = this.hadSlowBoot;
    this.fastImageStreak = 0;
    this.imageTimeoutStreak += 1;
    if (this.imageTimeoutStreak >= 4) {
      this.observedSlow = true;
      this.hadSlowBoot = true;
      this.slowEnteredAt = Date.now();
    } else if (this.imageTimeoutStreak >= 2) {
      this.hadSlowBoot = true;
    }
    const nextTier = this.getNetworkTier();
    const nextHadSlowBoot = this.hadSlowBoot;
    if (prevTier !== nextTier || prevHadSlowBoot !== nextHadSlowBoot) {
      this.notifyChange();
    }
  }

  static measureAndRecordImageLoad(url, startedAt = 0, allowFallback = true, isSubstantialAsset = false) {
    let measuredMs = 0;
    let hasTimingEntry = false;
    if (url && typeof performance !== "undefined" && typeof performance.getEntriesByName === "function") {
      const entries = performance.getEntriesByName(url);
      const lastEntry = entries && entries.length > 0 ? entries[entries.length - 1] : null;
      if (lastEntry && typeof lastEntry.duration === "number") {
        hasTimingEntry = true;
        if (
          typeof lastEntry.responseEnd === "number" &&
          typeof lastEntry.requestStart === "number" &&
          lastEntry.requestStart > 0 &&
          lastEntry.responseEnd >= lastEntry.requestStart
        ) {
          measuredMs = lastEntry.responseEnd - lastEntry.requestStart;
        } else {
          measuredMs = lastEntry.duration;
        }
      }
    }
    if (!hasTimingEntry && allowFallback && startedAt > 0) {
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      measuredMs = now - startedAt;
    }
    if (measuredMs >= 25) {
      this.recordImageLoad(measuredMs, isSubstantialAsset);
    }
  }

  static hasStrongConnectionHint() {
    const conn = this.getConnection();
    if (!conn || conn.saveData === true) return false;
    const type = typeof conn.effectiveType === "string" ? conn.effectiveType.toLowerCase() : "";
    if (type !== "4g") return false;
    const hasGoodDownlink = typeof conn.downlink !== "number" || conn.downlink === 0 || conn.downlink >= 3.2;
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
      if (rtt >= 350) {
        return true;
      }
      if (downlink > 0 && downlink <= 1.7) {
        return true;
      }
      if (rtt >= 200 && downlink > 0 && downlink <= 3) {
        return true;
      }
    }
    if (this.recentLatencies.length >= 3) {
      const avg = this.recentLatencies.reduce((sum, v) => sum + v, 0) / this.recentLatencies.length;
      if (avg >= 1800) {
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

  static isWideGridViewport() {
    if (typeof window === "undefined" || typeof window.innerWidth !== "number") return false;
    return window.innerWidth >= 768;
  }

  static getAdaptiveConfig() {
    const tier = this.getNetworkTier();
    const isSlow = tier === "slow";
    const isMedium = tier === "medium";
    const isWide = this.isWideGridViewport();
    const conn = this.getConnection();
    const effectiveType = conn && typeof conn.effectiveType === "string" ? conn.effectiveType : "";

    if (isSlow) {
      return {
        tier,
        effectiveType,
        isDataSaver: true,
        isWideViewport: isWide,
        feedLimit: 12,
        savedPageSize: 16,
        timeoutMs: 18000,
        relatedTimeoutMs: 14000,
        observerRootMargin: "160px 0px",
        scrollRemainingThreshold: 350,
        modalObserverRootMargin: "150px 0px",
        modalScrollRemainingThreshold: 250,
        cardRootMargin: "140px",
        directSampleInGrid: false,
        upgradeGridToSample: false,
        allowOriginalGridUpgrade: false,
        maxConcurrentBaseLoads: 3,
        maxConcurrentUpgrades: 0,
        batchCooldownMs: 800,
        visualGateMinRatio: 0.6,
        visualGateMaxWaitMs: 5500,
        preloadFullInModal: false,
        maxRelatedLimit: 6
      };
    }

    if (isMedium) {
      const rtt = conn && typeof conn.rtt === "number" ? conn.rtt : 0;
      const downlink = conn && typeof conn.downlink === "number" ? conn.downlink : 0;
      const isSlow4g = Boolean(conn && (rtt >= 350 || (downlink > 0 && downlink <= 1.7)));
      return {
        tier,
        effectiveType,
        isDataSaver: false,
        isWideViewport: isWide,
        feedLimit: (this.hadSlowBoot || isSlow4g || isWide) ? 12 : 24,
        savedPageSize: isWide ? 18 : 24,
        timeoutMs: 11000,
        relatedTimeoutMs: 8500,
        observerRootMargin: "320px 0px",
        scrollRemainingThreshold: 500,
        modalObserverRootMargin: "220px 0px",
        modalScrollRemainingThreshold: 350,
        cardRootMargin: this.hadSlowBoot ? "180px" : (isWide ? "180px" : "240px"),
        directSampleInGrid: false,
        upgradeGridToSample: true,
        allowOriginalGridUpgrade: false,
        maxConcurrentBaseLoads: this.hadSlowBoot ? 3 : 4,
        maxConcurrentUpgrades: this.hadSlowBoot ? 1 : 2,
        batchCooldownMs: 500,
        visualGateMinRatio: 0.65,
        visualGateMaxWaitMs: 3500,
        preloadFullInModal: false,
        maxRelatedLimit: 8
      };
    }

    return {
      tier,
      effectiveType,
      isDataSaver: false,
      isWideViewport: isWide,
      feedLimit: isWide ? 18 : 24,
      savedPageSize: isWide ? 18 : 24,
      timeoutMs: 9500,
      relatedTimeoutMs: 8500,
      observerRootMargin: isWide ? "650px 0px" : "1400px 0px",
      scrollRemainingThreshold: isWide ? 700 : 1500,
      modalObserverRootMargin: isWide ? "600px 0px" : "800px 0px",
      modalScrollRemainingThreshold: isWide ? 650 : 900,
      cardRootMargin: isWide ? "320px" : "360px",
      directSampleInGrid: !isWide,
      upgradeGridToSample: true,
      allowOriginalGridUpgrade: true,
      maxConcurrentBaseLoads: 6,
      maxConcurrentUpgrades: isWide ? 4 : 6,
      batchCooldownMs: isWide ? 220 : 180,
      visualGateMinRatio: 0.7,
      visualGateMaxWaitMs: 3000,
      preloadFullInModal: true,
      maxRelatedLimit: 8
    };
  }

  static init() {
    if (this.initialized) return;
    this.initialized = true;
    if (this.detectInitialSlowFromResources()) {
      this.observedSlow = true;
    }
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("load", () => {
        const prevTier = this.getNetworkTier();
        const prevHadSlowBoot = this.hadSlowBoot;
        if (this.detectInitialSlowFromResources()) {
          this.observedSlow = true;
        }
        if (prevTier !== this.getNetworkTier() || prevHadSlowBoot !== this.hadSlowBoot) {
          this.notifyChange();
        }
      }, { once: true });
    }
    const conn = this.getConnection();
    if (conn && typeof conn.addEventListener === "function") {
      conn.addEventListener("change", () => {
        this.slowStreak = 0;
        this.fastStreak = 0;
        this.fastImageStreak = 0;
        this.slowImageStreak = 0;
        this.verySlowImageStreak = 0;
        this.imageErrorStreak = 0;
        this.imageTimeoutStreak = 0;
        this.slowEnteredAt = 0;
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
