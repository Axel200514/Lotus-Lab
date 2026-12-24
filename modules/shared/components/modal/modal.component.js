import { showToast, copyToClipboard } from "../../utils/ui.utils.js?v=6.10";
import { StorageUtils, isArtworkDuplicate } from "../../utils/storage.utils.js?v=6.24";
import { API_CONFIG } from "../../../../app/app.config.js?v=6.5";
import { NetworkService, deriveSafebooruThumbnailUrl } from "../../../core/services/network.service.js?v=6.33";
import { ImageBaseQueue, ImageUpgradeQueue, canAutoUpgradeImage, canDirectLoadGridImage, ensureGifBadge, isAnimatedGifUrl, isGifPin, settleWithTimeout } from "../../utils/image-upgrade-queue.utils.js?v=6.35";

export class ModalComponent {
  constructor(onTagClick, onToggleSave, fetchRelatedPins, options = {}) {
    this.onTagClick = onTagClick;
    this.onToggleSave = onToggleSave;
    this.fetchRelatedPins = fetchRelatedPins;
    this.getFallbackHash = typeof options.getFallbackHash === "function" ? options.getFallbackHash : null;
    this.onOpen = typeof options.onOpen === "function" ? options.onOpen : null;
    this.onClose = typeof options.onClose === "function" ? options.onClose : null;
    this.activePin = null;
    this.isOpen = false;
    this.savedScrollY = 0;
    this.previousHash = "";
    this.renderedRelatedIds = new Set();
    this.renderedRelatedHashes = new Set();
    this.spinnerSafetyTimer = null;
    this.sampleWatchdogTimer = null;
    this.relatedCache = new Map();
    this.pinStack = [];
    this.pinHistoryEntries = [];
    this.currentHistoryIdx = -1;
    this.modalSessionId = 0;
    this.openedFromDirectPin = false;
    this.pushedHistoryDepth = 0;
    this.isForceClosing = false;
    this.forceCloseTimer = null;
    this.suppressPinHashUntil = 0;
    this.boundKeydownHandler = null;
    this.boundPopstateHandler = null;
    this.relatedAbortController = null;
    this.relatedSeq = 0;
    this.relatedPage = 1;
    this.hasMoreRelated = true;
    this.isLoadingRelated = false;
    this.relatedCols = [];
    this.colHeights = [];
    this.sentinelObserver = null;
    this.currentSentinelRootMargin = null;
    this.relatedObservers = new Set();
    this.relatedUpgradeTriggers = new Set();
    this.relatedBaseQueue = new ImageBaseQueue({
      onIdle: () => {
        if (this.relatedUpgradeQueue) {
          this.relatedUpgradeQueue.drain();
        }
      }
    });
    this.relatedUpgradeQueue = new ImageUpgradeQueue(undefined, {
      isPaused: () => !NetworkService.getAdaptiveConfig().directSampleInGrid && this.relatedBaseQueue.hasPending()
    });
    this.relatedScrollTimer = null;
    this.pendingRelatedPrefetch = false;
    this.deferredSentinelTrigger = false;
    this.relatedErrorCooldownUntil = 0;
    this.relatedRetryBox = null;
    this.relatedRetryTimers = new Set();
    this.relatedBatchSeq = 0;
    this.lastRelatedBatchStats = { id: 0, total: 0, settled: 0, renderedAt: 0, notifiedReady: true };
    this.lastRelatedBatchImages = [];
    this.relatedBatchReadyTimer = null;
    this.waitingForRelatedVisualGate = false;
    this.lastRelatedFetchCompletedAt = 0;
    this.renderedRelatedPins = [];

    this.backdrop = document.getElementById("pin-modal");
    this.wrap = document.getElementById("modal-content-wrap");
    this.container = this.backdrop ? this.backdrop.querySelector(".modal-container") : null;
    this.infoCol = this.container ? this.container.querySelector(".modal-info-col") : null;
    this.img = document.getElementById("modal-img");
    this.title = document.getElementById("modal-title");
    this.author = document.getElementById("modal-author");
    this.authorPlatform = document.getElementById("modal-author-platform");
    this.authorAvatar = document.getElementById("modal-author-avatar");
    this.dimensions = document.getElementById("modal-dimensions");
    this.idEl = document.getElementById("modal-id");
    this.tagsContainer = document.getElementById("modal-tags");
    this.tagsSection = this.tagsContainer ? this.tagsContainer.closest(".modal-tags-container") : null;
    this.sourceLink = document.getElementById("modal-source-link");
    this.downloadBtn = document.getElementById("modal-download-btn");
    this.shareBtn = document.getElementById("modal-share-btn");
    this.saveBtn = document.getElementById("modal-save-btn");
    this.closeBtn = document.getElementById("modal-close-btn");
    this.scrollCue = document.getElementById("modal-scroll-cue");
    this.relatedContainer = document.getElementById("modal-related-container");
    this.relatedGrid = document.getElementById("modal-related-grid");
    this.relatedLoader = document.getElementById("modal-related-loader");
    this.sentinel = document.getElementById("modal-related-sentinel");
    this.relatedCardTemplate = document.getElementById("modal-related-card-template");
    this.imgSpinner = document.getElementById("modal-img-spinner");
    this.modalRenderSeq = 0;

    this.bindEvents();
    this.initSentinelObserver();
    this.unsubscribeNetwork = NetworkService.subscribe((cfg) => {
      this.initSentinelObserver();
      if (cfg && (cfg.isDataSaver || cfg.maxConcurrentUpgrades <= 0)) {
        this.relatedUpgradeQueue.flush();
      } else {
        this.retryVisibleRelatedUpgrades();
      }
    });
  }

  retryVisibleRelatedUpgrades() {
    for (const trigger of Array.from(this.relatedUpgradeTriggers)) {
      try {
        trigger();
      } catch {}
    }
    this.relatedUpgradeQueue.drain();
  }

  disconnectRelatedObservers() {
    for (const obs of this.relatedObservers) {
      obs.disconnect();
    }
    this.relatedObservers.clear();
    this.relatedUpgradeTriggers.clear();
    for (const timer of this.relatedRetryTimers) {
      clearTimeout(timer);
    }
    this.relatedRetryTimers.clear();
    this.relatedBaseQueue.reset();
    this.relatedUpgradeQueue.reset();
  }

  hideRelatedRetryBox() {
    if (this.relatedRetryBox && this.relatedRetryBox.parentNode) {
      this.relatedRetryBox.remove();
    }
    this.relatedRetryBox = null;
  }

  showRelatedRetryBox() {
    if (!this.relatedContainer) return;
    this.relatedContainer.classList.remove("d-none");
    if (this.relatedRetryBox && this.relatedRetryBox.isConnected) return;
    const box = document.createElement("div");
    box.className = "modal-related-retry";

    const msg = document.createElement("span");
    msg.className = "modal-related-retry-text";
    msg.textContent = "Could not load more suggestions";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "modal-related-retry-action";
    btn.textContent = "Retry";
    btn.addEventListener("click", () => {
      if (!this.activePin || this.isLoadingRelated) return;
      this.hideRelatedRetryBox();
      this.relatedErrorCooldownUntil = 0;
      const isInitialRetry = this.renderedRelatedPins.length === 0;
      if (!isInitialRetry) {
        this.relatedPage += 1;
      }
      this.loadRelatedPins(this.activePin, isInitialRetry, false, null, { keepContainerVisible: true });
    });

    box.appendChild(msg);
    box.appendChild(btn);
    if (this.sentinel && this.sentinel.parentNode === this.relatedContainer) {
      this.relatedContainer.insertBefore(box, this.sentinel);
    } else {
      this.relatedContainer.appendChild(box);
    }
    this.relatedRetryBox = box;
  }

  clearRelatedScrollTimer() {
    if (this.relatedScrollTimer) {
      clearTimeout(this.relatedScrollTimer);
      this.relatedScrollTimer = null;
    }
  }

  clearRelatedBatchReadyTimer() {
    if (this.relatedBatchReadyTimer) {
      clearTimeout(this.relatedBatchReadyTimer);
      this.relatedBatchReadyTimer = null;
    }
  }

  resetRelatedBatchGate() {
    this.clearRelatedBatchReadyTimer();
    this.lastRelatedBatchStats = { id: ++this.relatedBatchSeq, total: 0, settled: 0, renderedAt: 0, notifiedReady: true };
    this.lastRelatedBatchImages = [];
    this.waitingForRelatedVisualGate = false;
    this.lastRelatedFetchCompletedAt = 0;
  }

  isRelatedBatchVisualReady() {
    const stats = this.lastRelatedBatchStats;
    if (!stats || stats.total === 0 || stats.notifiedReady) return true;
    const config = NetworkService.getAdaptiveConfig();
    const minRatio = typeof config.visualGateMinRatio === "number" ? config.visualGateMinRatio : 0.65;
    const maxWaitMs = typeof config.visualGateMaxWaitMs === "number" ? config.visualGateMaxWaitMs : 3000;
    if (stats.settled / stats.total >= minRatio) {
      return true;
    }
    if (Date.now() - stats.renderedAt >= maxWaitMs) {
      return true;
    }
    return false;
  }

  promoteUnsettledRelatedCards() {
    if (!Array.isArray(this.lastRelatedBatchImages) || this.lastRelatedBatchImages.length === 0) return;
    for (const img of this.lastRelatedBatchImages) {
      if (img && img.isConnected && img.loading === "lazy" && !(img.complete && img.naturalWidth > 0)) {
        if (typeof img._promoteToEager === "function") {
          img._promoteToEager();
        } else {
          img.loading = "eager";
        }
      }
    }
  }

  handleRelatedBatchVisualReady() {
    if (!this.waitingForRelatedVisualGate) return;
    this.waitingForRelatedVisualGate = false;
    if (!this.isOpen || !this.hasMoreRelated || !this.activePin) {
      if (!this.isLoadingRelated && this.relatedLoader) {
        this.relatedLoader.classList.add("d-none");
      }
      return;
    }
    const scrollH = this.backdrop ? this.backdrop.scrollHeight : 0;
    const clientH = this.backdrop ? this.backdrop.clientHeight : 0;
    const hasScrollOverflow = typeof scrollH === "number" && typeof clientH === "number" && scrollH > clientH;
    const remaining = hasScrollOverflow ? (scrollH - ((this.backdrop.scrollTop || 0) + clientH)) : 0;
    const threshold = NetworkService.getAdaptiveConfig().modalScrollRemainingThreshold || 300;
    if (!hasScrollOverflow || remaining < threshold) {
      if (!this.isLoadingRelated) {
        this.loadNextRelatedBatch(hasScrollOverflow && remaining > 280);
      }
    } else if (!this.isLoadingRelated && this.relatedLoader) {
      this.relatedLoader.classList.add("d-none");
    }
  }

  destroy() {
    this.clearRelatedScrollTimer();
    this.clearRelatedBatchReadyTimer();
    if (this.forceCloseTimer) {
      clearTimeout(this.forceCloseTimer);
      this.forceCloseTimer = null;
    }
    if (this.spinnerSafetyTimer) {
      clearTimeout(this.spinnerSafetyTimer);
      this.spinnerSafetyTimer = null;
    }
    if (this.sampleWatchdogTimer) {
      clearTimeout(this.sampleWatchdogTimer);
      this.sampleWatchdogTimer = null;
    }
    this.disconnectRelatedObservers();
    if (this.sentinelObserver) {
      this.sentinelObserver.disconnect();
      this.sentinelObserver = null;
      this.currentSentinelRootMargin = null;
    }
    if (this.boundKeydownHandler) {
      if (typeof window.removeEventListener === "function") {
        window.removeEventListener("keydown", this.boundKeydownHandler);
      }
      this.boundKeydownHandler = null;
    }
    if (this.boundPopstateHandler) {
      if (typeof window.removeEventListener === "function") {
        window.removeEventListener("popstate", this.boundPopstateHandler);
      }
      this.boundPopstateHandler = null;
    }
    if (typeof this.unsubscribeNetwork === "function") {
      this.unsubscribeNetwork();
      this.unsubscribeNetwork = null;
    }
  }

  bindEvents() {
    this.closeBtn.addEventListener("click", () => this.close());
    this.backdrop.addEventListener("click", (e) => {
      if (e.target === this.backdrop || e.target === this.wrap) {
        this.close();
      }
    });

    this.boundKeydownHandler = (e) => {
      if (e.key === "Escape" && this.isOpen) {
        this.close();
      }
    };
    window.addEventListener("keydown", this.boundKeydownHandler);

    this.boundPopstateHandler = (e) => {
      if (!this.isOpen) return;
      if (this.isForceClosing) {
        if (this.forceCloseTimer) {
          clearTimeout(this.forceCloseTimer);
          this.forceCloseTimer = null;
        }
        this.isForceClosing = false;
        this.suppressPinHashUntil = Date.now() + 250;
        this.pushedHistoryDepth = 0;
        this.pinStack = [];
        this.pinHistoryEntries = [];
        this.currentHistoryIdx = -1;
        this.closeInternal();
        return;
      }

      const state = (e && e.state) || history.state;
      if (
        state &&
        state.modalOpen &&
        state.modalSessionId === this.modalSessionId &&
        typeof state.modalIdx === "number" &&
        this.pinHistoryEntries[state.modalIdx]
      ) {
        if (this.currentHistoryIdx >= 0 && this.pinHistoryEntries[this.currentHistoryIdx]) {
          this.pinHistoryEntries[this.currentHistoryIdx].scrollY = this.backdrop ? this.backdrop.scrollTop : 0;
        }
        this.currentHistoryIdx = state.modalIdx;
        this.pinStack = this.pinHistoryEntries.slice(0, state.modalIdx + 1);
        this.pushedHistoryDepth = this.openedFromDirectPin ? state.modalIdx : state.modalIdx + 1;
        const targetEntry = this.pinHistoryEntries[state.modalIdx];
        const targetPin = targetEntry.pin || targetEntry;
        const targetScroll = typeof targetEntry.scrollY === "number" ? targetEntry.scrollY : 0;
        this.renderPin(targetPin, StorageUtils.isSaved(targetPin.id), targetScroll);
        return;
      }

      this.pushedHistoryDepth = 0;
      this.pinStack = [];
      this.pinHistoryEntries = [];
      this.currentHistoryIdx = -1;
      this.closeInternal();
    };
    window.addEventListener("popstate", this.boundPopstateHandler);

    if (this.scrollCue) {
      this.scrollCue.addEventListener("click", () => {
        if (this.relatedContainer) {
          this.relatedContainer.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
    }

    const onScroll = () => {
      if (!this.isOpen || !this.backdrop) return;
      if (this.scrollCue) {
        this.scrollCue.classList.toggle("hide", this.backdrop.scrollTop > 100);
      }
      if (this.relatedScrollTimer || !this.hasMoreRelated) return;
      this.relatedScrollTimer = setTimeout(() => {
        this.relatedScrollTimer = null;
        if (!this.isOpen || !this.hasMoreRelated || !this.backdrop) return;
        if (Date.now() < this.relatedErrorCooldownUntil) return;
        const scrollH = this.backdrop.scrollHeight;
        const clientH = this.backdrop.clientHeight;
        if (typeof scrollH !== "number" || typeof clientH !== "number" || scrollH <= clientH) return;
        const remaining = scrollH - (this.backdrop.scrollTop + clientH);
        const threshold = NetworkService.getAdaptiveConfig().modalScrollRemainingThreshold || 300;
        const shouldWakeDeferred = this.deferredSentinelTrigger && this.backdrop.scrollTop > 80 && remaining < Math.max(threshold, 600);
        if (shouldWakeDeferred || remaining < threshold) {
          const isSilent = remaining > 280;
          this.deferredSentinelTrigger = false;
          this.hideRelatedRetryBox();
          if (this.isLoadingRelated) {
            this.pendingRelatedPrefetch = true;
            if (!isSilent && this.relatedLoader) {
              this.relatedLoader.classList.remove("d-none");
            }
          } else {
            this.loadNextRelatedBatch(isSilent);
          }
        }
      }, 120);
    };

    if (this.backdrop) {
      this.backdrop.addEventListener("scroll", onScroll, { passive: true });
    }

    this.saveBtn.addEventListener("click", () => {
      if (!this.activePin) return;
      if (typeof this.onToggleSave === "function") {
        const wasSaved = StorageUtils.isSaved(this.activePin.id);
        const isSaved = this.onToggleSave(this.activePin);
        this.updateSaveButton(isSaved);
        if (isSaved === wasSaved) {
          showToast({
            title: "Storage full",
            subtitle: "Could not update Collections",
            type: "default",
            icon: "info"
          });
          return;
        }
        showToast(isSaved ? "Saved to Collections!" : "Removed from Collections");
      }
    });

    this.downloadBtn.addEventListener("click", async (e) => {
      if (!this.activePin) return;
      e.preventDefault();
      await this.downloadDirectly(this.activePin);
    });

    if (this.shareBtn) {
      this.shareBtn.addEventListener("click", async (e) => {
        if (!this.activePin) return;
        e.preventDefault();
        const pin = this.activePin;
        const shareUrl = `${window.location.origin}${window.location.pathname}#pin=${encodeURIComponent(pin.id)}`;
        const shareData = {
          title: pin.title || "Lotus Anime Art",
          text: `Check out "${pin.title}" on Lotus`,
          url: shareUrl
        };

        if (navigator.share && window.isSecureContext) {
          try {
            await navigator.share(shareData);
            showToast("Link shared!");
            return;
          } catch (err) {
            if (err.name === "AbortError") return;
          }
        }

        await copyToClipboard(shareUrl);
        showToast("Link copied to clipboard!");
      });
    }
  }

  initSentinelObserver() {
    if (!("IntersectionObserver" in window) || !this.sentinel) return;
    const rootMargin = NetworkService.getAdaptiveConfig().modalObserverRootMargin || "220px 0px";
    if (this.sentinelObserver && this.currentSentinelRootMargin === rootMargin) {
      return;
    }
    if (this.sentinelObserver) {
      this.sentinelObserver.disconnect();
      this.sentinelObserver = null;
    }
    this.currentSentinelRootMargin = rootMargin;
    this.sentinelObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry && entry.isIntersecting && this.isOpen && this.hasMoreRelated) {
          const hasScrollOverflow = Boolean(
            this.backdrop &&
            typeof this.backdrop.scrollHeight === "number" &&
            typeof this.backdrop.clientHeight === "number" &&
            this.backdrop.scrollHeight > this.backdrop.clientHeight
          );
          if (Date.now() < this.relatedErrorCooldownUntil) {
            return;
          }
          if (
            NetworkService.isMediumOrSlowLatency() &&
            hasScrollOverflow &&
            (this.backdrop.scrollTop || 0) <= 20 &&
            this.renderedRelatedPins.length >= 4
          ) {
            this.deferredSentinelTrigger = true;
            return;
          }
          this.deferredSentinelTrigger = false;
          this.hideRelatedRetryBox();
          const remaining = hasScrollOverflow
            ? (this.backdrop.scrollHeight - ((this.backdrop.scrollTop || 0) + this.backdrop.clientHeight))
            : 0;
          const isSilent = hasScrollOverflow && remaining > 280;
          if (this.isLoadingRelated) {
            this.pendingRelatedPrefetch = true;
            if (!isSilent && this.relatedLoader) {
              this.relatedLoader.classList.remove("d-none");
            }
            return;
          }
          this.loadNextRelatedBatch(isSilent);
        }
      },
      {
        root: this.backdrop,
        rootMargin
      }
    );
    this.sentinelObserver.observe(this.sentinel);
  }

  async downloadDirectly(pin) {
    if (!pin) return;
    const targetUrl = pin.fullUrl || pin.previewUrl;
    if (!targetUrl) {
      showToast({
        title: "Download failed",
        subtitle: "No valid image URL available",
        type: "default",
        icon: "info"
      });
      return;
    }

    showToast("Downloading image...");
    this.downloadBtn.classList.add("is-loading");

    let ext = "jpg";
    try {
      const pathname = new URL(targetUrl).pathname;
      const lastSegment = pathname.split("/").pop() || "";
      const rawExt = lastSegment.includes(".") ? lastSegment.split(".").pop().toLowerCase() : "";
      if (/^(jpe?g|png|webp|gif)$/i.test(rawExt)) {
        ext = rawExt;
      }
    } catch {}

    const baseName = (pin.title || "lotus_pin").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) || "lotus_pin";
    const filename = `${baseName}.${ext}`;
    const proxyDownloadUrl = `${API_CONFIG.downloadProxyEndpoint}?url=${encodeURIComponent(targetUrl)}&filename=${encodeURIComponent(filename)}`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(proxyDownloadUrl, { signal: controller.signal });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const contentType = (response.headers.get("content-type") || "").toLowerCase();
      if (contentType && !contentType.startsWith("image/") && !contentType.startsWith("application/octet-stream")) {
        throw new Error("Unexpected response type");
      }
      const blob = await response.blob();
      this.triggerBlobDownload(blob, filename);
      showToast("Download completed!");
    } catch {
      showToast({
        title: "Download failed",
        subtitle: "Could not download the image. Please try again.",
        type: "default",
        icon: "info"
      });
    } finally {
      clearTimeout(timeoutId);
      this.downloadBtn.classList.remove("is-loading");
    }
  }

  triggerBlobDownload(blob, filename) {
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  }

  resolveCleanReturnHash() {
    if (this.previousHash && !this.previousHash.startsWith("#pin=")) {
      return this.previousHash;
    }
    if (typeof this.getFallbackHash === "function") {
      const fallback = this.getFallbackHash() || "";
      if (fallback && !fallback.startsWith("#pin=")) {
        return fallback;
      }
    }
    return "";
  }

  open(pin, isSaved = false, pushToStack = true) {
    if (!pin) return;

    if (!this.isOpen) {
      this.modalSessionId += 1;
      this.savedScrollY = window.scrollY;
      const currentHash = window.location.hash || "";
      this.previousHash = currentHash && !currentHash.startsWith("#pin=")
        ? currentHash
        : (typeof this.getFallbackHash === "function" ? (this.getFallbackHash() || "") : "");
      this.pushedHistoryDepth = 0;
      this.isForceClosing = false;
      this.openedFromDirectPin = !pushToStack;
      this.pinHistoryEntries = [];
      this.currentHistoryIdx = -1;
    }

    if (pushToStack) {
      if (this.currentHistoryIdx >= 0 && this.pinHistoryEntries[this.currentHistoryIdx]) {
        this.pinHistoryEntries[this.currentHistoryIdx].scrollY = this.backdrop ? this.backdrop.scrollTop : 0;
      }
      this.pinHistoryEntries = this.pinHistoryEntries.slice(0, this.currentHistoryIdx + 1);
      this.pinHistoryEntries.push({ pin, scrollY: 0 });
      this.currentHistoryIdx = this.pinHistoryEntries.length - 1;
      this.pinStack = this.pinHistoryEntries.slice();
      this.pushedHistoryDepth = this.openedFromDirectPin ? this.currentHistoryIdx : this.currentHistoryIdx + 1;
      history.pushState(
        {
          modalOpen: true,
          pinId: pin.id,
          modalSessionId: this.modalSessionId,
          modalIdx: this.currentHistoryIdx
        },
        "",
        `#pin=${encodeURIComponent(pin.id)}`
      );
    } else {
      this.pinHistoryEntries = [{ pin, scrollY: 0 }];
      this.currentHistoryIdx = 0;
      this.pinStack = this.pinHistoryEntries.slice();
      this.pushedHistoryDepth = 0;
      history.replaceState(
        {
          modalOpen: true,
          pinId: pin.id,
          modalSessionId: this.modalSessionId,
          modalIdx: 0,
          isDirect: true
        },
        document.title,
        window.location.href
      );
    }

    if (!this.isOpen) {
      this.isOpen = true;
      document.body.classList.add("modal-open");
      this.backdrop.classList.add("open");
      if (typeof this.onOpen === "function") {
        this.onOpen();
      }
    }

    this.renderPin(pin, isSaved, null);
  }

  renderPin(pin, isSaved = false, restoreScrollTop = null) {
    if (!pin) return;
    this.activePin = pin;
    StorageUtils.recordViewedPin(pin);

    if (this.imgSpinner) {
      this.imgSpinner.classList.remove("d-none");
    }

    const config = NetworkService.getAdaptiveConfig();
    this.modalRenderSeq = (this.modalRenderSeq || 0) + 1;
    const renderSeq = this.modalRenderSeq;

    if (this.spinnerSafetyTimer) {
      clearTimeout(this.spinnerSafetyTimer);
    }
    if (this.sampleWatchdogTimer) {
      clearTimeout(this.sampleWatchdogTimer);
      this.sampleWatchdogTimer = null;
    }
    this.spinnerSafetyTimer = setTimeout(() => {
      if (this.imgSpinner) {
        this.imgSpinner.classList.add("d-none");
      }
    }, Math.max(6000, config.timeoutMs));

    const sampleCandidate = pin.sampleUrl || pin.previewUrl || "";
    const thumbCandidate = pin.thumbnailUrl
      || deriveSafebooruThumbnailUrl(sampleCandidate || pin.fullUrl)
      || "";

    this.img.onload = null;
    this.img.onerror = null;
    this.img.decoding = "async";
    this.img.removeAttribute("src");
    this.img.referrerPolicy = "no-referrer";
    this.img.alt = pin.title;

    const hideSpinner = () => {
      if (this.spinnerSafetyTimer) {
        clearTimeout(this.spinnerSafetyTimer);
      }
      if (this.imgSpinner) {
        this.imgSpinner.classList.add("d-none");
      }
    };

    const swapModalImg = (sourceImg, url, afterSwap = null) => {
      const apply = () => {
        if (!this.isOpen || !this.activePin || this.activePin.id !== pin.id || this.modalRenderSeq !== renderSeq) {
          return;
        }
        this.img.decoding = "sync";
        this.img.src = url;
        if (typeof afterSwap === "function") {
          afterSwap();
        }
      };
      if (sourceImg && typeof sourceImg.decode === "function") {
        settleWithTimeout(sourceImg.decode(), apply, 300);
      } else {
        apply();
      }
    };

    let fullPreloadStarted = false;
    const preloadFullIfAllowed = (loadedUrl) => {
      if (fullPreloadStarted || !pin.fullUrl || pin.fullUrl === loadedUrl) return;
      const liveConfig = NetworkService.getAdaptiveConfig();
      if (!liveConfig.preloadFullInModal || NetworkService.isSlowNetwork()) return;
      fullPreloadStarted = true;
      const nativeImg = new Image();
      nativeImg.referrerPolicy = "no-referrer";
      nativeImg.onload = () => {
        swapModalImg(nativeImg, pin.fullUrl);
      };
      nativeImg.src = pin.fullUrl;
    };

    const startSampleFromThumb = (existingSampleImg = null) => {
      const sampleImg = existingSampleImg || new Image();
      sampleImg.referrerPolicy = "no-referrer";
      const sampleStartedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
      let settled = false;
      const clearSampleWatchdog = () => {
        if (this.sampleWatchdogTimer) {
          clearTimeout(this.sampleWatchdogTimer);
          this.sampleWatchdogTimer = null;
        }
      };
      sampleImg.onload = () => {
        if (settled) return;
        settled = true;
        clearSampleWatchdog();
        if (!this.isOpen || !this.activePin || this.activePin.id !== pin.id || this.modalRenderSeq !== renderSeq) {
          return;
        }
        NetworkService.measureAndRecordImageLoad(sampleCandidate, sampleStartedAt, true, true);
        swapModalImg(sampleImg, sampleCandidate, () => {
          hideSpinner();
          preloadFullIfAllowed(sampleCandidate);
        });
      };
      sampleImg.onerror = () => {
        if (settled) return;
        settled = true;
        clearSampleWatchdog();
        if (!this.isOpen || !this.activePin || this.activePin.id !== pin.id || this.modalRenderSeq !== renderSeq) {
          return;
        }
        if (typeof NetworkService.recordImageError === "function") {
          NetworkService.recordImageError();
        }
        if (pin.fullUrl && pin.fullUrl !== sampleCandidate && !NetworkService.isSlowNetwork()) {
          const fallbackImg = new Image();
          fallbackImg.referrerPolicy = "no-referrer";
          fallbackImg.onload = () => {
            swapModalImg(fallbackImg, pin.fullUrl, hideSpinner);
          };
          fallbackImg.onerror = () => hideSpinner();
          fallbackImg.src = pin.fullUrl;
          return;
        }
        hideSpinner();
      };
      clearSampleWatchdog();
      this.sampleWatchdogTimer = setTimeout(() => {
        this.sampleWatchdogTimer = null;
        if (settled || !this.isOpen || !this.activePin || this.activePin.id !== pin.id || this.modalRenderSeq !== renderSeq) {
          return;
        }
        if (sampleImg.complete && sampleImg.naturalWidth > 0) {
          sampleImg.onload();
          return;
        }
        sampleImg.onerror();
      }, 12000);
      if (this.sampleWatchdogTimer && typeof this.sampleWatchdogTimer.unref === "function") {
        this.sampleWatchdogTimer.unref();
      }
      if (!existingSampleImg) {
        sampleImg.src = sampleCandidate;
      } else if (sampleImg.complete && sampleImg.naturalWidth > 0) {
        sampleImg.onload();
      }
    };

    if (thumbCandidate && sampleCandidate && thumbCandidate !== sampleCandidate) {
      const sampleProbe = new Image();
      sampleProbe.referrerPolicy = "no-referrer";
      sampleProbe.src = sampleCandidate;
      if (sampleProbe.complete && sampleProbe.naturalWidth > 0) {
        this.img.decoding = "sync";
        this.img.onload = () => {
          if (this.modalRenderSeq !== renderSeq) return;
          hideSpinner();
          preloadFullIfAllowed(sampleCandidate);
        };
        this.img.onerror = () => {
          if (this.modalRenderSeq !== renderSeq) return;
          hideSpinner();
        };
        this.img.src = sampleCandidate;
        if (this.img.complete && this.img.naturalWidth > 0) {
          hideSpinner();
          preloadFullIfAllowed(sampleCandidate);
        }
      } else {
        this.img.onload = () => {
          if (this.modalRenderSeq !== renderSeq) return;
          hideSpinner();
        };
        this.img.onerror = () => {
          if (this.modalRenderSeq !== renderSeq) return;
          if (this.img.src !== sampleCandidate) {
            this.img.src = sampleCandidate;
          } else {
            hideSpinner();
          }
        };
        this.img.src = thumbCandidate;
        if (this.img.complete && this.img.naturalWidth > 0) {
          hideSpinner();
        }
        startSampleFromThumb(sampleProbe);
      }
    } else {
      const primarySources = config.isDataSaver
        ? [thumbCandidate, sampleCandidate, pin.previewUrl, pin.fullUrl].filter(Boolean)
        : [pin.previewUrl, pin.sampleUrl, thumbCandidate, pin.fullUrl].filter(Boolean);
      const uniqueSources = [...new Set(primarySources)];
      let sourceIdx = 0;

      this.img.onload = () => {
        if (this.modalRenderSeq !== renderSeq) return;
        hideSpinner();
        preloadFullIfAllowed(this.img.src);
      };

      this.img.onerror = () => {
        if (this.modalRenderSeq !== renderSeq) return;
        sourceIdx += 1;
        if (sourceIdx < uniqueSources.length) {
          this.img.src = uniqueSources[sourceIdx];
        } else {
          hideSpinner();
        }
      };

      this.img.src = uniqueSources[0] || "";

      if (this.img.complete && this.img.naturalWidth > 0) {
        hideSpinner();
        preloadFullIfAllowed(this.img.src);
      }
    }

    this.title.textContent = pin.title;
    this.author.textContent = pin.author;
    if (pin.authorHref && /^https?:\/\//i.test(pin.authorHref)) {
      this.author.href = pin.authorHref;
      this.author.target = "_blank";
      this.author.rel = "noopener noreferrer";
      this.author.title = `View artist profile on ${pin.sourceDomain}`;
    } else {
      this.author.removeAttribute("href");
    }

    if (this.authorPlatform) {
      this.authorPlatform.textContent = `Verified artist · ${pin.sourceDomain}`;
    }
    if (this.authorAvatar) {
      this.authorAvatar.textContent = (pin.author || "A").replace(/^@/, "").charAt(0).toUpperCase();
    }

    this.dimensions.textContent = `${pin.width} × ${pin.height}`;
    const displayId = String(pin.id || "").replace(/^sb_/, "");
    this.idEl.textContent = `#${displayId || pin.id}`;

    if (pin.source && /^https?:\/\//i.test(pin.source)) {
      this.sourceLink.href = pin.source;
      this.sourceLink.target = "_blank";
      this.sourceLink.rel = "noopener noreferrer";
      this.sourceLink.title = `Visit original post on ${pin.sourceDomain}`;
      this.sourceLink.classList.remove("d-none");
    } else {
      this.sourceLink.removeAttribute("href");
      this.sourceLink.classList.add("d-none");
    }

    this.updateSaveButton(isSaved);

    this.tagsContainer.textContent = "";
    const fragment = document.createDocumentFragment();
    const tagsToRender = (pin.tags || []).slice(0, 16);
    if (this.tagsSection) {
      this.tagsSection.classList.toggle("d-none", tagsToRender.length === 0);
    }
    tagsToRender.forEach((tagItem) => {
      const label = typeof tagItem === "object" && tagItem.label ? tagItem.label : String(tagItem).replace(/_/g, " ");
      const query = typeof tagItem === "object" && tagItem.query ? tagItem.query : String(tagItem);
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "modal-tag-chip";
      chip.textContent = `#${label}`;
      chip.dataset.query = query;
      chip.addEventListener("click", () => {
        this.closeForNavigation();
        if (typeof this.onTagClick === "function") {
          this.onTagClick(query);
        }
      });
      fragment.appendChild(chip);
    });
    this.tagsContainer.appendChild(fragment);

    if (this.scrollCue) {
      this.scrollCue.classList.remove("hide");
    }

    this.relatedPage = 1;
    this.hasMoreRelated = true;
    this.renderedRelatedPins = [];
    this.pendingRelatedPrefetch = false;
    this.deferredSentinelTrigger = false;
    this.relatedErrorCooldownUntil = 0;
    this.hideRelatedRetryBox();
    this.disconnectRelatedObservers();
    this.loadRelatedPins(pin, true, false, restoreScrollTop);
    if (typeof restoreScrollTop !== "number" || restoreScrollTop <= 0) {
      this.resetModalScroll();
    }
  }

  getRelatedColumnCount() {
    const width = window.innerWidth;
    return width > 900 ? 4 : width > 600 ? 3 : 2;
  }

  setupRelatedColumns() {
    if (!this.relatedGrid) return [];
    const colCount = this.getRelatedColumnCount();
    this.relatedGrid.textContent = "";
    this.relatedCols = [];
    this.colHeights = [];
    for (let i = 0; i < colCount; i++) {
      const col = document.createElement("div");
      col.className = `modal-related-col modal-related-col-${i}`;
      this.relatedGrid.appendChild(col);
      this.relatedCols.push(col);
      this.colHeights.push(0);
    }
    return this.relatedCols;
  }

  handleResize() {
    if (!this.isOpen || !this.relatedGrid || this.renderedRelatedPins.length === 0) return;
    const needed = this.getRelatedColumnCount();
    if (needed === this.relatedCols.length) return;

    const existingCards = new Map();
    for (const col of this.relatedCols) {
      const children = Array.from(col.children || []);
      for (const child of children) {
        if (child && child.dataset && child.dataset.id) {
          existingCards.set(child.dataset.id, child);
        }
      }
    }

    this.setupRelatedColumns();
    const frags = this.relatedCols.map(() => document.createDocumentFragment());
    const missingPins = [];

    for (const relPin of this.renderedRelatedPins) {
      const cardEl = relPin && relPin.id ? existingCards.get(relPin.id) : null;
      if (!cardEl) {
        missingPins.push(relPin);
        continue;
      }
      const rawRatio = relPin.height && relPin.width ? relPin.height / relPin.width : 1.333;
      const ratio = Math.min(Math.max(rawRatio, 0.55), 1.85);
      const minIdx = this.colHeights.indexOf(Math.min(...this.colHeights));
      frags[minIdx].appendChild(cardEl);
      this.colHeights[minIdx] += ratio;
    }

    this.relatedCols.forEach((col, idx) => {
      col.appendChild(frags[idx]);
    });

    if (missingPins.length > 0) {
      const existingIds = new Set(existingCards.keys());
      this.renderedRelatedPins = this.renderedRelatedPins.filter((p) => p && existingIds.has(p.id));
      this.renderRelatedPinsBatch(missingPins);
    }
  }

  async loadNextRelatedBatch(isSilent = false) {
    if (!this.activePin || this.isLoadingRelated || !this.hasMoreRelated) return;
    const hasScrollOverflow = Boolean(
      this.backdrop &&
      typeof this.backdrop.scrollHeight === "number" &&
      typeof this.backdrop.clientHeight === "number" &&
      this.backdrop.scrollHeight > this.backdrop.clientHeight
    );
    if (hasScrollOverflow && !this.isRelatedBatchVisualReady()) {
      this.promoteUnsettledRelatedCards();
      this.waitingForRelatedVisualGate = true;
      if (!isSilent && this.relatedLoader) {
        this.relatedLoader.classList.remove("d-none");
      }
      return;
    }
    const cooldownMs = NetworkService.getAdaptiveConfig().batchCooldownMs || 300;
    const elapsedSinceLast = this.lastRelatedFetchCompletedAt ? (Date.now() - this.lastRelatedFetchCompletedAt) : cooldownMs;
    if (hasScrollOverflow && elapsedSinceLast < cooldownMs) {
      this.waitingForRelatedVisualGate = true;
      if (!isSilent && this.relatedLoader) {
        this.relatedLoader.classList.remove("d-none");
      }
      this.clearRelatedBatchReadyTimer();
      this.relatedBatchReadyTimer = setTimeout(() => {
        this.relatedBatchReadyTimer = null;
        this.handleRelatedBatchVisualReady();
      }, Math.max(50, cooldownMs - elapsedSinceLast));
      if (this.relatedBatchReadyTimer && typeof this.relatedBatchReadyTimer.unref === "function") {
        this.relatedBatchReadyTimer.unref();
      }
      return;
    }
    this.waitingForRelatedVisualGate = false;
    this.isLoadingRelated = true;
    this.relatedPage += 1;
    await this.loadRelatedPins(this.activePin, false, isSilent);
  }

  renderRelatedPinsBatch(pins) {
    const frags = this.relatedCols.map(() => document.createDocumentFragment());
    const config = NetworkService.getAdaptiveConfig();
    const isInitialBatch = this.renderedRelatedPins.length === 0;
    const eagerCount = isInitialBatch && !config.isDataSaver ? 4 : 0;
    const pendingObservers = [];

    this.clearRelatedBatchReadyTimer();
    const batchId = ++this.relatedBatchSeq;
    const batchStats = {
      id: batchId,
      total: 0,
      settled: 0,
      renderedAt: Date.now(),
      notifiedReady: false
    };
    this.lastRelatedBatchStats = batchStats;
    this.lastRelatedBatchImages = [];
    let loopFinished = false;

    const notifyRelatedBatchIfReady = () => {
      if (!loopFinished || this.lastRelatedBatchStats.id !== batchId || batchStats.notifiedReady) return;
      if (this.isRelatedBatchVisualReady()) {
        batchStats.notifiedReady = true;
        this.clearRelatedBatchReadyTimer();
        this.handleRelatedBatchVisualReady();
      }
    };

    pins.forEach((relPin, pinIdx) => {
      let card;
      let img;
      if (this.relatedCardTemplate) {
        const clone = this.relatedCardTemplate.content.cloneNode(true);
        card = clone.querySelector(".modal-related-card");
        img = clone.querySelector(".modal-related-img");
      } else {
        card = document.createElement("div");
        card.className = "modal-related-card";
        img = document.createElement("img");
        img.className = "modal-related-img";
        card.appendChild(img);
      }
      if (card && relPin.id) {
        card.dataset.id = relPin.id;
      }

      const rawRatio = relPin.height && relPin.width ? relPin.height / relPin.width : 1.333;
      const ratio = Math.min(Math.max(rawRatio, 0.55), 1.85);

      card.style.aspectRatio = `${relPin.width || 400} / ${Math.round((relPin.width || 400) * ratio)}`;

      const isEagerRelated = pinIdx < eagerCount;
      img.referrerPolicy = "no-referrer";
      img.loading = isEagerRelated ? "eager" : "lazy";
      img.decoding = "async";
      img.width = relPin.width || 400;
      img.height = Math.round((relPin.width || 400) * ratio);
      img.alt = relPin.title;

      const sampleSrc = relPin.sampleUrl || relPin.previewUrl || "";
      const thumbSrc = relPin.thumbnailUrl
        || deriveSafebooruThumbnailUrl(sampleSrc || relPin.fullUrl)
        || sampleSrc;
      const isRelatedGif = isGifPin(relPin, sampleSrc);
      const relatedStaticThumbs = isRelatedGif
        ? [...new Set([thumbSrc, relPin.previewUrl].filter((u) => u && !isAnimatedGifUrl(u)))]
        : [];
      if (isRelatedGif && card) {
        ensureGifBadge(card);
      }
      const shouldDirectLoad = canDirectLoadGridImage(sampleSrc, relPin);
      const fallbackSources = [...new Set(
        isRelatedGif && relatedStaticThumbs.length > 0
          ? relatedStaticThumbs
          : (shouldDirectLoad
            ? [sampleSrc, config.allowOriginalGridUpgrade ? relPin.fullUrl : "", thumbSrc].filter(Boolean)
            : [thumbSrc, sampleSrc, config.allowOriginalGridUpgrade ? relPin.fullUrl : ""].filter(Boolean))
      )];
      if (fallbackSources.length === 0 && relPin.fullUrl) fallbackSources.push(relPin.fullUrl);
      const initialSrc = fallbackSources[0] || "";
      const hasDistinctSample = Boolean(!isRelatedGif && sampleSrc && initialSrc && sampleSrc !== initialSrc);

      let baseLoadStartedAt = 0;
      let baseLoadStarted = false;
      let isBaseQueued = false;
      let isPromoted = false;
      let hasBeenConnected = Boolean(card && card.isConnected);
      let releaseBaseSlot = null;
      let sourceIdx = 0;
      let isBaseLoaded = false;
      let baseMeasured = false;
      let baseSettledNotified = false;
      let isIntersecting = false;
      let isQueued = false;
      let isUpgrading = false;
      let isUpgraded = false;
      let stallRetried = false;
      let cardRetryTimer = null;
      let cardLoadTimer = null;
      let cardRetryBtn = null;
      let observer = null;
      let tryUpgrade = null;

      const isRelatedAlive = () => {
        if (!this.isOpen) return false;
        if (card && card.isConnected && img && img.isConnected) {
          hasBeenConnected = true;
          return true;
        }
        return !hasBeenConnected;
      };

      const doneBaseSlot = () => {
        if (releaseBaseSlot) {
          const fn = releaseBaseSlot;
          releaseBaseSlot = null;
          fn();
        }
      };

      const notifyCardSettled = () => {
        if (baseSettledNotified) return;
        baseSettledNotified = true;
        if (this.lastRelatedBatchStats.id !== batchId) return;
        batchStats.settled += 1;
        notifyRelatedBatchIfReady();
      };

      const startBaseLoad = (priority = false) => {
        if (isBaseLoaded || baseLoadStarted || isBaseQueued) return;
        const targetSrc = fallbackSources[sourceIdx] || initialSrc || "";
        if (!targetSrc) {
          baseLoadStarted = true;
          notifyCardSettled();
          return;
        }
        isBaseQueued = true;
        this.relatedBaseQueue.enqueue({
          priority: Boolean(priority),
          shouldRun: () => Boolean(
            card &&
            img &&
            isRelatedAlive() &&
            !isBaseLoaded &&
            !baseLoadStarted &&
            (priority || isEagerRelated || isIntersecting || isPromoted || !("IntersectionObserver" in window))
          ),
          onSkip: () => {
            isBaseQueued = false;
          },
          run: (done) => {
            isBaseQueued = false;
            if (!card || !img || !isRelatedAlive() || isBaseLoaded || baseLoadStarted) {
              done();
              return;
            }
            baseLoadStarted = true;
            releaseBaseSlot = done;
            baseLoadStartedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
            if (img.loading === "lazy") {
              img.loading = "eager";
            }
            const nextSrc = fallbackSources[sourceIdx] || initialSrc || "";
            const currentAttrSrc = typeof img.getAttribute === "function" ? img.getAttribute("src") : null;
            if (nextSrc && (currentAttrSrc === nextSrc || img.src === nextSrc)) {
              img.removeAttribute("src");
              cardRetryTimer = setTimeout(() => {
                this.relatedRetryTimers.delete(cardRetryTimer);
                cardRetryTimer = null;
                if (isRelatedAlive() && !isBaseLoaded) {
                  img.src = nextSrc;
                  if (img.complete && img.naturalWidth > 0) onImageLoaded(true);
                  else armLoadWatchdog();
                } else {
                  doneBaseSlot();
                }
              }, 0);
              if (cardRetryTimer && typeof cardRetryTimer.unref === "function") {
                cardRetryTimer.unref();
              }
              this.relatedRetryTimers.add(cardRetryTimer);
            } else {
              img.src = nextSrc;
              if (img.complete && img.naturalWidth > 0) {
                onImageLoaded(true);
              } else {
                armLoadWatchdog();
              }
            }
          }
        });
      };

      const addTimer = (fn, ms) => {
        const t = setTimeout(() => {
          this.relatedRetryTimers.delete(t);
          fn();
        }, ms);
        if (t && typeof t.unref === "function") t.unref();
        this.relatedRetryTimers.add(t);
        return t;
      };

      const clearCardLoadTimer = () => {
        if (!cardLoadTimer) return;
        clearTimeout(cardLoadTimer);
        this.relatedRetryTimers.delete(cardLoadTimer);
        cardLoadTimer = null;
      };

      const armLoadWatchdog = () => {
        if (!baseLoadStarted || isBaseLoaded || isUpgraded || img.loading === "lazy") return;
        clearCardLoadTimer();
        const timeoutMs = Math.max(10000, Math.min(18000, NetworkService.getAdaptiveConfig().relatedTimeoutMs || 12000));
        cardLoadTimer = addTimer(() => {
          cardLoadTimer = null;
          if (!isRelatedAlive() || isBaseLoaded || isUpgraded) return;
          if (img.complete && img.naturalWidth > 0) {
            onImageLoaded(true);
            return;
          }
          if (!stallRetried && sourceIdx + 1 >= fallbackSources.length && fallbackSources.length > 0) {
            stallRetried = true;
            img.loading = "eager";
            img.removeAttribute("src");
            cardRetryTimer = addTimer(() => {
              cardRetryTimer = null;
              if (!isRelatedAlive() || isBaseLoaded || isUpgraded) return;
              img.src = fallbackSources[0];
              if (img.complete && img.naturalWidth > 0) onImageLoaded(true);
              else armLoadWatchdog();
            }, 0);
            return;
          }
          if (typeof img.onerror === "function") img.onerror();
        }, timeoutMs);
      };

      img._promoteToEager = () => {
        isPromoted = true;
        if (!isBaseLoaded) {
          if (!baseLoadStarted) {
            startBaseLoad(true);
          } else if (img.complete && img.naturalWidth > 0) {
            onImageLoaded(true);
          } else {
            if (img.loading === "lazy") {
              baseLoadStartedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
              img.loading = "eager";
            }
            armLoadWatchdog();
          }
        }
      };

      const clearCardRetryTimer = () => {
        clearCardLoadTimer();
        if (cardRetryTimer) {
          clearTimeout(cardRetryTimer);
          this.relatedRetryTimers.delete(cardRetryTimer);
          cardRetryTimer = null;
        }
      };

      const removeCardRetryBtn = () => {
        if (cardRetryBtn && cardRetryBtn.parentNode) {
          cardRetryBtn.remove();
          cardRetryBtn = null;
        }
      };

      const cleanupObserver = () => {
        clearCardRetryTimer();
        doneBaseSlot();
        if (tryUpgrade) {
          this.relatedUpgradeTriggers.delete(tryUpgrade);
        }
        if (observer) {
          observer.disconnect();
          this.relatedObservers.delete(observer);
          observer = null;
        }
      };

      const attachObserver = () => {
        if (observer || (isBaseLoaded && !hasDistinctSample) || !("IntersectionObserver" in window) || !card) return;
        const liveConfig = NetworkService.getAdaptiveConfig();
        observer = new IntersectionObserver(
          (entries) => {
            if (!card.isConnected || !this.isOpen) {
              cleanupObserver();
              return;
            }
            for (const entry of entries) {
              isIntersecting = Boolean(entry.isIntersecting);
              if (isIntersecting) {
                if (!isBaseLoaded) {
                  if (!baseLoadStarted) {
                    startBaseLoad(false);
                  } else if (img.complete && img.naturalWidth > 0) {
                    onImageLoaded(true);
                  } else {
                    if (img.loading === "lazy") {
                      baseLoadStartedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
                      img.loading = "eager";
                    }
                    if (!cardLoadTimer) armLoadWatchdog();
                  }
                }
                if (isBaseLoaded && (!hasDistinctSample || isUpgraded)) {
                  cleanupObserver();
                  return;
                }
                if (isBaseLoaded && canAutoUpgrade()) {
                  startSampleUpgrade();
                }
              }
            }
          },
          {
            root: this.backdrop,
            rootMargin: liveConfig.cardRootMargin
          }
        );
        this.relatedObservers.add(observer);
        observer.observe(card);
      };

      const showCardRetryBtn = () => {
        if (!card || cardRetryBtn) return;
        cardRetryBtn = document.createElement("button");
        cardRetryBtn.type = "button";
        cardRetryBtn.className = "modal-related-retry-btn";
        cardRetryBtn.textContent = "Retry";
        cardRetryBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          clearCardRetryTimer();
          doneBaseSlot();
          removeCardRetryBtn();
          sourceIdx = 0;
          stallRetried = false;
          baseLoadStarted = false;
          isBaseQueued = false;
          isPromoted = true;
          isBaseLoaded = false;
          baseMeasured = false;
          isQueued = false;
          isUpgrading = false;
          isUpgraded = false;
          if (hasDistinctSample && tryUpgrade) {
            this.relatedUpgradeTriggers.add(tryUpgrade);
          }
          img.decoding = "async";
          img.classList.remove("error", "loaded", "is-cached");
          attachObserver();
          startBaseLoad(true);
        });
        card.appendChild(cardRetryBtn);
      };

      const canAutoUpgrade = () => {
        if (!hasDistinctSample || isUpgraded || sourceIdx !== 0) return false;
        return canAutoUpgradeImage(sampleSrc, initialSrc, relPin);
      };

      const startSampleUpgrade = () => {
        if (!isBaseLoaded || !isIntersecting || isQueued || isUpgrading || isUpgraded || !canAutoUpgrade()) {
          return;
        }
        isQueued = true;
        this.relatedUpgradeQueue.enqueue({
          shouldRun: () => Boolean(this.isOpen && card.isConnected && img.isConnected && isIntersecting && !isUpgraded && canAutoUpgrade()),
          onSkip: () => {
            isQueued = false;
          },
          run: (done) => {
            isQueued = false;
            if (!this.isOpen || !card.isConnected || !img.isConnected || !isIntersecting || isUpgraded || !canAutoUpgrade()) {
              done();
              return;
            }
            const candidates = [sampleSrc];
            if (
              relPin.fullUrl &&
              relPin.fullUrl !== sampleSrc &&
              relPin.fullUrl !== initialSrc &&
              canAutoUpgradeImage(relPin.fullUrl, initialSrc, relPin)
            ) {
              candidates.push(relPin.fullUrl);
            }
            let candIdx = 0;
            isUpgrading = true;
            const hiRes = new Image();
            hiRes.referrerPolicy = "no-referrer";
            const applyHiRes = () => {
              isUpgrading = false;
              if (this.isOpen && img.isConnected) {
                isUpgraded = true;
                cleanupObserver();
                img.decoding = "sync";
                img.src = candidates[candIdx];
              }
              done();
            };
            hiRes.onload = () => {
              if (typeof hiRes.decode === "function") {
                hiRes.decode().then(applyHiRes, applyHiRes);
              } else {
                applyHiRes();
              }
            };
            hiRes.onerror = () => {
              candIdx += 1;
              if (candIdx < candidates.length && this.isOpen && img.isConnected && !isUpgraded) {
                hiRes.src = candidates[candIdx];
                return;
              }
              isUpgrading = false;
              done();
            };
            hiRes.src = candidates[0];
          }
        });
      };

      if (hasDistinctSample) {
        tryUpgrade = () => {
          if (!this.isOpen || !card.isConnected || !img.isConnected) {
            cleanupObserver();
            return;
          }
          if (isBaseLoaded && isIntersecting && canAutoUpgrade()) {
            startSampleUpgrade();
          }
        };
        this.relatedUpgradeTriggers.add(tryUpgrade);
      }

      const onImageLoaded = (fromSyncCache = false) => {
        isBaseLoaded = true;
        baseLoadStarted = true;
        doneBaseSlot();
        clearCardRetryTimer();
        removeCardRetryBtn();
        img.classList.remove("error");
        if (!fromSyncCache && !isUpgraded && !baseMeasured) {
          baseMeasured = true;
          NetworkService.measureAndRecordImageLoad(
            img.currentSrc || img.src || "",
            baseLoadStartedAt,
            img.loading === "eager",
            shouldDirectLoad
          );
        }
        if (fromSyncCache) {
          img.classList.add("is-cached", "loaded");
        } else if (!img.classList.contains("loaded")) {
          const reveal = () => img.classList.add("loaded");
          if (typeof img.decode === "function") {
            settleWithTimeout(img.decode(), reveal, 300);
          } else {
            reveal();
          }
        }
        notifyCardSettled();
        if (!hasDistinctSample || isUpgraded) {
          cleanupObserver();
          return;
        }
        if (isIntersecting && canAutoUpgrade()) {
          startSampleUpgrade();
        }
      };

      img.addEventListener("load", () => onImageLoaded(false));

      img.onerror = () => {
        if (!baseLoadStarted || isUpgraded) return;
        clearCardLoadTimer();
        sourceIdx += 1;
        if (sourceIdx < fallbackSources.length) {
          const nextSrc = fallbackSources[sourceIdx];
          img.loading = "eager";
          if (nextSrc && img.src !== nextSrc) {
            img.src = nextSrc;
            if (img.complete && img.naturalWidth > 0) onImageLoaded(true);
            else armLoadWatchdog();
            return;
          }
        }
        doneBaseSlot();
        if (typeof NetworkService.recordImageError === "function") {
          NetworkService.recordImageError();
        }
        notifyCardSettled();
        cleanupObserver();
        img.classList.add("loaded", "error");
        showCardRetryBtn();
      };

      const hasIntersectionObserver = "IntersectionObserver" in window;
      if (!(config.isWideViewport || config.tier !== "fast")) {
        baseLoadStarted = true;
        if (!initialSrc) {
          notifyCardSettled();
          img.classList.add("loaded", "error");
          showCardRetryBtn();
        } else {
          baseLoadStartedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
          img.src = initialSrc;
          if (img.complete && img.naturalWidth > 0) {
            onImageLoaded(true);
          } else if (isEagerRelated) {
            armLoadWatchdog();
          }
        }
      } else if (isEagerRelated || !hasIntersectionObserver) {
        startBaseLoad(true);
      }

      this.lastRelatedBatchImages.push(img);
      pendingObservers.push(attachObserver);

      card.addEventListener("click", () => {
        this.open(relPin, StorageUtils.isSaved(relPin.id), true);
      });

      const minIdx = this.colHeights.indexOf(Math.min(...this.colHeights));
      frags[minIdx].appendChild(card);
      this.colHeights[minIdx] += ratio;
    });

    this.relatedCols.forEach((col, idx) => {
      col.appendChild(frags[idx]);
    });
    pendingObservers.forEach((attach) => attach());
    this.renderedRelatedPins.push(...pins);

    batchStats.total = pins.length;
    loopFinished = true;
    if (pins.length === 0) {
      batchStats.notifiedReady = true;
    } else if (this.isRelatedBatchVisualReady()) {
      batchStats.notifiedReady = true;
      this.handleRelatedBatchVisualReady();
    } else {
      const maxWaitMs = NetworkService.getAdaptiveConfig().visualGateMaxWaitMs || 3000;
      this.relatedBatchReadyTimer = setTimeout(() => {
        this.relatedBatchReadyTimer = null;
        if (this.lastRelatedBatchStats.id !== batchId || batchStats.notifiedReady) return;
        batchStats.notifiedReady = true;
        this.handleRelatedBatchVisualReady();
      }, maxWaitMs);
      if (this.relatedBatchReadyTimer && typeof this.relatedBatchReadyTimer.unref === "function") {
        this.relatedBatchReadyTimer.unref();
      }
    }
  }

  async loadRelatedPins(pin, isInitial = true, isSilent = false, restoreScrollTop = null, options = {}) {
    if (!this.relatedGrid) return;
    if (isInitial) {
      if (this.relatedAbortController) {
        this.relatedAbortController.abort();
      }
      this.relatedAbortController = new AbortController();
      this.disconnectRelatedObservers();
      this.resetRelatedBatchGate();
      this.setupRelatedColumns();
      this.renderedRelatedIds.clear();
      this.renderedRelatedHashes.clear();
      this.renderedRelatedPins = [];

      if (this.relatedCache.has(pin.id)) {
        const cached = this.relatedCache.get(pin.id);
        if (cached && Array.isArray(cached.pins) && cached.pins.length > 0) {
          this.relatedSeq = (this.relatedSeq || 0) + 1;
          this.isLoadingRelated = false;
          this.pendingRelatedPrefetch = false;
          this.deferredSentinelTrigger = false;
          this.relatedErrorCooldownUntil = 0;
          this.hideRelatedRetryBox();
          if (this.relatedLoader) {
            this.relatedLoader.classList.add("d-none");
          }
          this.relatedPage = cached.page;
          this.hasMoreRelated = cached.hasMore;
          cached.pins.forEach((p) => {
            this.renderedRelatedIds.add(p.id);
            const url = p.previewUrl || p.sampleUrl || p.image || "";
            const m = url.match(/([a-f0-9]{32})/i);
            if (m) this.renderedRelatedHashes.add(m[1].toLowerCase());
          });
          if (this.relatedContainer) {
            this.relatedContainer.classList.remove("d-none");
          }
          if (this.scrollCue) {
            const shouldHideCue = typeof restoreScrollTop === "number" && restoreScrollTop > 100;
            this.scrollCue.classList.toggle("hide", shouldHideCue);
          }
          this.renderRelatedPinsBatch(cached.pins);
          requestAnimationFrame(() => {
            if (this.backdrop && typeof restoreScrollTop === "number" && restoreScrollTop > 0) {
              this.backdrop.scrollTop = restoreScrollTop;
            }
            if (this.sentinelObserver && this.sentinel && this.hasMoreRelated) {
              if (typeof this.sentinelObserver.unobserve === "function") {
                this.sentinelObserver.unobserve(this.sentinel);
              }
              this.sentinelObserver.observe(this.sentinel);
            }
          });
          return;
        }
        this.relatedCache.delete(pin.id);
      }

      this.relatedPage = 1;
      this.hasMoreRelated = true;
      this.emptyRelatedRetries = 0;
      if (this.relatedContainer && !options.keepContainerVisible) {
        this.relatedContainer.classList.add("d-none");
      }
      if (this.scrollCue) {
        this.scrollCue.classList.add("hide");
      }
    }

    if (typeof this.fetchRelatedPins !== "function") return;
    this.isLoadingRelated = true;
    if (!isSilent && this.relatedLoader) {
      this.relatedLoader.classList.remove("d-none");
    }

    this.relatedSeq = (this.relatedSeq || 0) + 1;
    const currentSeq = this.relatedSeq;
    const signal = this.relatedAbortController ? this.relatedAbortController.signal : null;

    try {
      const stackIds = this.pinStack
        .map((entry) => (entry.pin || entry)?.id)
        .filter(Boolean);
      const excludeForFetch = new Set([...this.renderedRelatedIds, ...stackIds]);
      const relatedLimit = NetworkService.getAdaptiveConfig().maxRelatedLimit;
      const rawResult = await this.fetchRelatedPins(pin, this.relatedPage, relatedLimit, excludeForFetch, signal);
      if (currentSeq !== this.relatedSeq || !this.isOpen || (this.activePin && this.activePin.id !== pin.id)) {
        const staleEntry = this.relatedCache.get(pin.id);
        if (staleEntry && staleEntry.pins.length === 0) {
          this.relatedCache.delete(pin.id);
        }
        return;
      }
      const related = Array.isArray(rawResult)
        ? rawResult
        : (Array.isArray(rawResult?.pins) ? rawResult.pins : []);
      const isTransientFailure = Boolean(rawResult && rawResult.transientError === true);

      if (related.length === 0 && isTransientFailure) {
        if (!isInitial) {
          this.relatedPage = Math.max(1, this.relatedPage - 1);
        }
        this.hasMoreRelated = true;
        this.pendingRelatedPrefetch = false;
        this.relatedErrorCooldownUntil = Date.now() + 2000;
        this.showRelatedRetryBox();
        return;
      }

      if (related.length === 0) {
        this.hasMoreRelated = false;
        this.hideRelatedRetryBox();
        const entry = this.relatedCache.get(pin.id);
        if (entry) {
          if (entry.pins.length === 0) {
            this.relatedCache.delete(pin.id);
          } else {
            entry.hasMore = false;
          }
        }
        if (isInitial && this.relatedContainer) {
          this.relatedContainer.classList.add("d-none");
        }
        if (this.scrollCue) {
          this.scrollCue.classList.add("hide");
        }
        return;
      }

      const extractHash = (relPin) => {
        if (!relPin) return "";
        if (relPin.artworkKey && !relPin.artworkKey.startsWith("sb_")) return relPin.artworkKey.toLowerCase();
        const url = relPin.previewUrl || relPin.sampleUrl || relPin.image || "";
        const m = url.match(/([a-f0-9]{32})/i);
        return m ? m[1].toLowerCase() : (url ? url.split("/").pop().toLowerCase() : relPin.id);
      };

      const uniqueRelated = related.filter((relPin) => {
        if (!relPin || !relPin.id || this.renderedRelatedIds.has(relPin.id)) return false;
        if (this.activePin && isArtworkDuplicate(this.activePin, relPin)) return false;
        if (this.pinStack.some((entry) => {
          const stackPin = entry.pin || entry;
          return stackPin && (stackPin.id === relPin.id || isArtworkDuplicate(stackPin, relPin));
        })) return false;
        if (this.renderedRelatedPins.some((existing) => isArtworkDuplicate(existing, relPin))) return false;
        const hash = extractHash(relPin);
        if (hash && this.renderedRelatedHashes.has(hash)) return false;
        this.renderedRelatedIds.add(relPin.id);
        if (hash) this.renderedRelatedHashes.add(hash);
        return true;
      });

      if (uniqueRelated.length === 0) {
        this.emptyRelatedRetries = (this.emptyRelatedRetries || 0) + 1;
        const maxEmptyRetries = this.renderedRelatedPins.length > 0 ? 3 : 2;
        if (this.emptyRelatedRetries < maxEmptyRetries) {
          this.relatedPage += 1;
          return this.loadRelatedPins(pin, false, isSilent, restoreScrollTop);
        }
        this.hasMoreRelated = false;
        const entry = this.relatedCache.get(pin.id);
        if (entry) {
          if (entry.pins.length === 0) {
            this.relatedCache.delete(pin.id);
          } else {
            entry.hasMore = false;
          }
        }
        if (this.renderedRelatedPins.length === 0) {
          if (this.relatedContainer) {
            this.relatedContainer.classList.add("d-none");
          }
          if (this.scrollCue) {
            this.scrollCue.classList.add("hide");
          }
        }
        return;
      }
      this.emptyRelatedRetries = 0;
      this.hideRelatedRetryBox();

      if (this.relatedContainer) {
        this.relatedContainer.classList.remove("d-none");
      }
      if (this.scrollCue && isInitial && (!this.backdrop || this.backdrop.scrollTop <= 100)) {
        this.scrollCue.classList.remove("hide");
      }

      let entry = this.relatedCache.get(pin.id);
      if (!entry) {
        entry = { pins: [], page: 1, hasMore: true };
        this.relatedCache.set(pin.id, entry);
      }
      entry.pins.push(...uniqueRelated);
      entry.page = this.relatedPage;
      entry.hasMore = this.hasMoreRelated;

      this.renderRelatedPinsBatch(uniqueRelated);
      if (typeof restoreScrollTop === "number" && restoreScrollTop > 0) {
        requestAnimationFrame(() => {
          if (this.backdrop) {
            this.backdrop.scrollTop = restoreScrollTop;
          }
        });
      }
    } catch {
      if (currentSeq === this.relatedSeq && (!signal || !signal.aborted)) {
        if (!isInitial) {
          this.relatedPage = Math.max(1, this.relatedPage - 1);
        }
        this.hasMoreRelated = true;
        this.pendingRelatedPrefetch = false;
        this.relatedErrorCooldownUntil = Date.now() + 2000;
        this.showRelatedRetryBox();
      }
    } finally {
      if (currentSeq === this.relatedSeq) {
        this.isLoadingRelated = false;
        this.lastRelatedFetchCompletedAt = Date.now();
        if (this.relatedLoader && !this.waitingForRelatedVisualGate) {
          this.relatedLoader.classList.add("d-none");
        }
        if (this.pendingRelatedPrefetch) {
          this.pendingRelatedPrefetch = false;
          if (this.hasMoreRelated) {
            this.loadNextRelatedBatch(true);
          }
        }
      }
    }
  }

  resetModalScroll() {
    if (this.backdrop) {
      this.backdrop.scrollTop = 0;
    }
    if (this.infoCol) {
      this.infoCol.scrollTop = 0;
    }
  }

  updateSaveButton(isSaved) {
    this.saveBtn.textContent = isSaved ? "Saved" : "Save";
    this.saveBtn.classList.toggle("is-saved", isSaved);
  }

  close() {
    if (!this.isOpen) return;
    if (this.pushedHistoryDepth > 0 && history.state && history.state.modalOpen && !history.state.isDirect) {
      const steps = this.pushedHistoryDepth;
      this.isForceClosing = true;
      this.suppressPinHashUntil = Date.now() + 350;
      this.pushedHistoryDepth = 0;
      if (this.forceCloseTimer) {
        clearTimeout(this.forceCloseTimer);
      }
      this.forceCloseTimer = setTimeout(() => {
        this.forceCloseTimer = null;
        if (this.isForceClosing) {
          this.isForceClosing = false;
          this.closeInternal();
        }
      }, 300);
      if (steps > 1 && typeof history.go === "function") {
        history.go(-steps);
      } else {
        history.back();
      }
    } else {
      this.closeInternal();
    }
  }

  resetModalState(clearModalHistoryState = false) {
    if (this.forceCloseTimer) {
      clearTimeout(this.forceCloseTimer);
      this.forceCloseTimer = null;
    }
    this.isOpen = false;
    this.isForceClosing = false;
    this.pushedHistoryDepth = 0;
    this.openedFromDirectPin = false;
    if (this.backdrop) this.backdrop.classList.remove("open");
    document.body.classList.remove("modal-open");
    this.activePin = null;
    this.modalRenderSeq += 1;
    if (this.sampleWatchdogTimer) {
      clearTimeout(this.sampleWatchdogTimer);
      this.sampleWatchdogTimer = null;
    }
    this.pinStack = [];
    this.pinHistoryEntries = [];
    this.currentHistoryIdx = -1;
    if (this.relatedAbortController) {
      this.relatedAbortController.abort();
      this.relatedAbortController = null;
    }
    this.relatedSeq = (this.relatedSeq || 0) + 1;
    this.isLoadingRelated = false;
    if (this.relatedLoader) this.relatedLoader.classList.add("d-none");
    this.clearRelatedScrollTimer();
    this.disconnectRelatedObservers();
    this.resetRelatedBatchGate();
    this.hideRelatedRetryBox();
    this.pendingRelatedPrefetch = false;
    this.deferredSentinelTrigger = false;
    this.relatedErrorCooldownUntil = 0;
    this.renderedRelatedPins = [];
    this.renderedRelatedIds.clear();
    this.renderedRelatedHashes.clear();
    this.relatedCache.clear();
    this.resetModalScroll();

    if (window.location.hash.startsWith("#pin=") || (clearModalHistoryState && history.state?.modalOpen)) {
      const prev = this.resolveCleanReturnHash();
      const targetUrl = prev ? `${window.location.pathname}${window.location.search}${prev}` : (window.location.pathname + window.location.search);
      history.replaceState(null, document.title, targetUrl);
    }
    if (typeof this.onClose === "function") this.onClose();
  }

  closeInternal() {
    this.resetModalState(false);
    if (typeof this.savedScrollY === "number") {
      const scrollY = this.savedScrollY;
      window.scrollTo({ top: scrollY, behavior: "instant" });
      requestAnimationFrame(() => {
        window.scrollTo({ top: scrollY, behavior: "instant" });
      });
    }
  }

  closeForNavigation() {
    this.resetModalState(true);
  }
}
