import { showToast, copyToClipboard } from "../../../shared/utils/ui.utils.js?v=6.10";
import { PinCardComponent } from "../pin-card/pin-card.component.js?v=6.35";
import { StorageUtils } from "../../../shared/utils/storage.utils.js?v=6.24";
import { NetworkService } from "../../../core/services/network.service.js?v=6.33";

export class PinListComponent {
  constructor(container, template, savedService, callbacks = {}) {
    this.container = container;
    this.template = template;
    this.savedService = savedService;
    this.callbacks = callbacks;
    this.deduplicateByArtworkKey = callbacks.deduplicateByArtworkKey !== false;
    this.cardComponent = new PinCardComponent(this.template);
    this.columns = [];
    this.columnHeights = [];
    this.renderedPins = [];
    this.batchSeq = 0;
    this.lastBatchStats = { id: 0, total: 0, settled: 0, renderedAt: 0, notifiedReady: true };
    this.lastBatchImages = [];
    this.batchReadyTimer = null;
    this.initColumns();
  }

  clearBatchReadyTimer() {
    if (this.batchReadyTimer) {
      clearTimeout(this.batchReadyTimer);
      this.batchReadyTimer = null;
    }
  }

  isBatchVisualReady() {
    const stats = this.lastBatchStats;
    if (!stats || stats.total === 0 || stats.notifiedReady) return true;
    const config = NetworkService.getAdaptiveConfig();
    const minRatio = typeof config.visualGateMinRatio === "number" ? config.visualGateMinRatio : 0.7;
    const maxWaitMs = typeof config.visualGateMaxWaitMs === "number" ? config.visualGateMaxWaitMs : 4500;
    if (stats.settled / stats.total >= minRatio) {
      return true;
    }
    if (Date.now() - stats.renderedAt >= maxWaitMs) {
      return true;
    }
    if (Array.isArray(this.lastBatchImages) && this.lastBatchImages.length > 0 && typeof window !== "undefined") {
      const vh = window.innerHeight || 800;
      let visibleTotal = 0;
      let visibleSettled = 0;
      for (const img of this.lastBatchImages) {
        if (!img || !img.isConnected || typeof img.getBoundingClientRect !== "function") continue;
        const rect = img.getBoundingClientRect();
        if (rect.height <= 0) continue;
        if (rect.bottom >= 0 && rect.top <= vh) {
          visibleTotal += 1;
          if ((img.complete && img.naturalWidth > 0) || img.classList.contains("loaded") || img.classList.contains("error")) {
            visibleSettled += 1;
          }
        }
      }
      if (visibleTotal > 0 && visibleSettled / visibleTotal >= minRatio) {
        return true;
      }
    }
    return false;
  }

  getOptimalColumnCount() {
    const width = window.innerWidth;
    if (width < 640) return 2;
    if (width < 1100) return 3;
    if (width < 1500) return 4;
    return 5;
  }

  initColumns() {
    this.container.textContent = "";
    const colCount = this.getOptimalColumnCount();
    this.columns = [];
    this.columnHeights = new Array(colCount).fill(0);

    for (let i = 0; i < colCount; i++) {
      const col = document.createElement("div");
      col.className = `pins-col pins-col-${i}`;
      this.container.appendChild(col);
      this.columns.push(col);
    }
  }

  promoteUnsettledCards() {
    if (!Array.isArray(this.lastBatchImages) || this.lastBatchImages.length === 0) return;
    const vh = typeof window !== "undefined" ? (window.innerHeight || 800) : 800;
    for (const img of this.lastBatchImages) {
      if (img && img.isConnected && img.loading === "lazy" && !(img.complete && img.naturalWidth > 0)) {
        if (typeof img.getBoundingClientRect === "function") {
          const rect = img.getBoundingClientRect();
          if (rect.height > 0 && (rect.bottom < -200 || rect.top > vh + 400)) {
            continue;
          }
        }
        if (typeof img._promoteToEager === "function") {
          img._promoteToEager();
        } else {
          img.loading = "eager";
        }
      }
    }
  }

  clear() {
    this.clearBatchReadyTimer();
    this.lastBatchStats = { id: ++this.batchSeq, total: 0, settled: 0, renderedAt: 0, notifiedReady: true };
    this.lastBatchImages = [];
    if (this.cardComponent && typeof this.cardComponent.disconnectAll === "function") {
      this.cardComponent.disconnectAll();
    }
    this.initColumns();
    this.renderedPins = [];
  }

  destroy() {
    this.clearBatchReadyTimer();
    if (this.cardComponent && typeof this.cardComponent.disconnectAll === "function") {
      this.cardComponent.disconnectAll();
    }
  }

  reflowColumns() {
    const existingCards = new Map();
    for (const col of this.columns) {
      const children = Array.from(col.children || []);
      for (const child of children) {
        if (child && child.dataset && child.dataset.id) {
          existingCards.set(child.dataset.id, child);
        }
      }
    }

    this.initColumns();
    const colFragments = this.columns.map(() => document.createDocumentFragment());
    const missingPins = [];

    for (const pin of this.renderedPins) {
      const cardEl = pin && pin.id ? existingCards.get(pin.id) : null;
      if (!cardEl) {
        missingPins.push(pin);
        continue;
      }
      let shortest = 0;
      for (let i = 1; i < this.columns.length; i++) {
        if (this.columnHeights[i] < this.columnHeights[shortest]) {
          shortest = i;
        }
      }
      colFragments[shortest].appendChild(cardEl);
      const ratio = pin.height && pin.width ? pin.height / pin.width : 1.33;
      this.columnHeights[shortest] += ratio;
    }

    this.columns.forEach((col, idx) => {
      col.appendChild(colFragments[idx]);
    });

    if (missingPins.length > 0) {
      const existingIds = new Set(existingCards.keys());
      this.renderedPins = this.renderedPins.filter((p) => p && existingIds.has(p.id));
      this.renderPins(missingPins, { trackFeedSeen: false });
    }
  }

  removePin(pinId, options = {}) {
    if (!pinId) return;
    const targetPin = this.renderedPins.find((p) => p.id === pinId);
    this.renderedPins = this.renderedPins.filter((p) => p.id !== pinId);
    const escapedId = (typeof CSS !== "undefined" && typeof CSS.escape === "function")
      ? CSS.escape(String(pinId))
      : String(pinId).replace(/["\\]/g, "\\$&");
    const card = this.container.querySelector(`.pin-card[data-id="${escapedId}"]`);
    if (card) {
      const colIdx = this.columns.indexOf(card.parentElement);
      if (colIdx >= 0 && targetPin) {
        const ratio = targetPin.height && targetPin.width ? targetPin.height / targetPin.width : 1.33;
        this.columnHeights[colIdx] = Math.max(0, (this.columnHeights[colIdx] || 0) - ratio);
      }
      if (typeof card._cleanupPinCard === "function") {
        card._cleanupPinCard();
      }
      card.remove();
      if (options.reflow && this.renderedPins.length > 0) {
        this.reflowColumns();
      }
    }
  }

  handleResize() {
    const needed = this.getOptimalColumnCount();
    if (needed === this.columns.length) return;
    if (this.renderedPins.length === 0) {
      if (this.container && typeof this.container.querySelector === "function" && this.container.querySelector(".empty-state")) {
        return;
      }
      this.initColumns();
      return;
    }

    this.reflowColumns();
  }

  renderPins(pins = [], options = {}) {
    if (!Array.isArray(pins) || pins.length === 0) return;

    if (this.columns.length === 0) {
      this.initColumns();
    }

    const colFragments = this.columns.map(() => document.createDocumentFragment());
    const isInitialBatch = this.renderedPins.length === 0;
    const adaptiveConfig = NetworkService.getAdaptiveConfig();
    const colCount = this.columns.length || this.getOptimalColumnCount();
    const priorityLimit = adaptiveConfig.isDataSaver
      ? Math.min(4, colCount * 2)
      : Math.min(Math.max(6, colCount * 2), 12);
    let renderedInBatch = 0;

    this.clearBatchReadyTimer();
    const batchId = ++this.batchSeq;
    const batchStats = {
      id: batchId,
      total: 0,
      settled: 0,
      renderedAt: Date.now(),
      notifiedReady: false
    };
    this.lastBatchStats = batchStats;
    this.lastBatchImages = [];
    let loopFinished = false;

    const notifyIfReady = () => {
      if (!loopFinished || this.lastBatchStats.id !== batchId || batchStats.notifiedReady) return;
      if (this.isBatchVisualReady()) {
        batchStats.notifiedReady = true;
        this.clearBatchReadyTimer();
        if (typeof this.callbacks.onBatchVisualReady === "function") {
          this.callbacks.onBatchVisualReady();
        }
      }
    };

    pins.forEach((pin) => {
      if (!pin || !pin.id) return;
      if (
        this.renderedPins.some(
          (p) => p.id === pin.id || (this.deduplicateByArtworkKey && p.artworkKey && p.artworkKey === pin.artworkKey)
        )
      ) {
        return;
      }

      this.renderedPins.push(pin);
      const isPriority = isInitialBatch && renderedInBatch < priorityLimit;
      renderedInBatch += 1;
      const cardNode = this.cardComponent.render(pin, false, {
        onClick: this.callbacks.onPinClick,
        onShare: async (p) => {
          const shareUrl = `${window.location.origin}${window.location.pathname}#pin=${encodeURIComponent(p.id)}`;
          if (navigator.share && window.isSecureContext) {
            try {
              await navigator.share({
                title: p.title || "Lotus Anime Art",
                text: `Check out "${p.title}" on Lotus`,
                url: shareUrl
              });
              showToast("Link shared!");
              return;
            } catch (err) {
              if (err.name === "AbortError") return;
            }
          }
          await copyToClipboard(shareUrl);
          showToast("Link copied to clipboard!");
        }
      }, {
        isPriority,
        onBaseSettled: () => {
          if (this.lastBatchStats.id !== batchId) return;
          batchStats.settled += 1;
          notifyIfReady();
        }
      });

      const cardImg = cardNode && typeof cardNode.querySelector === "function" ? cardNode.querySelector(".pin-image") : null;
      if (cardImg) {
        this.lastBatchImages.push(cardImg);
      }

      let shortest = 0;
      for (let i = 1; i < this.columns.length; i++) {
        if (this.columnHeights[i] < this.columnHeights[shortest]) {
          shortest = i;
        }
      }

      colFragments[shortest].appendChild(cardNode);
      const ratio = pin.height && pin.width ? pin.height / pin.width : 1.33;
      this.columnHeights[shortest] += ratio;
    });

    this.columns.forEach((col, idx) => {
      col.appendChild(colFragments[idx]);
    });

    batchStats.total = renderedInBatch;
    loopFinished = true;
    if (renderedInBatch === 0) {
      batchStats.notifiedReady = true;
    } else if (this.isBatchVisualReady()) {
      batchStats.notifiedReady = true;
      if (typeof this.callbacks.onBatchVisualReady === "function") {
        this.callbacks.onBatchVisualReady();
      }
    } else {
      const maxWaitMs = NetworkService.getAdaptiveConfig().visualGateMaxWaitMs || 4500;
      this.batchReadyTimer = setTimeout(() => {
        this.batchReadyTimer = null;
        if (this.lastBatchStats.id !== batchId || batchStats.notifiedReady) return;
        batchStats.notifiedReady = true;
        if (typeof this.callbacks.onBatchVisualReady === "function") {
          this.callbacks.onBatchVisualReady();
        }
      }, maxWaitMs);
      if (this.batchReadyTimer && typeof this.batchReadyTimer.unref === "function") {
        this.batchReadyTimer.unref();
      }
    }

    const shouldTrack = options.trackFeedSeen !== undefined
      ? Boolean(options.trackFeedSeen)
      : (typeof this.callbacks.shouldTrackFeedSeen === "function"
        ? Boolean(this.callbacks.shouldTrackFeedSeen())
        : Boolean(this.callbacks.trackFeedSeen));

    if (shouldTrack) {
      StorageUtils.addFeedSeenIds(pins.filter((p) => p && p.id).map((p) => p.id));
    }
  }
}
