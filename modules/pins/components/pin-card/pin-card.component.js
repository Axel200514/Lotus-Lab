import { NetworkService, deriveSafebooruThumbnailUrl } from "../../../core/services/network.service.js?v=6.33";
import { ImageBaseQueue, ImageUpgradeQueue, GifPlaybackPool, canAutoUpgradeImage, canDirectLoadGridImage, ensureGifBadge, isAnimatedGifUrl, settleWithTimeout } from "../../../shared/utils/image-upgrade-queue.utils.js?v=6.35";

export class PinCardComponent {
  constructor(template) {
    this.template = template;
    this.sharedObserver = null;
    this.sharedObserverMargin = null;
    this.observedCards = new Map();
    this.gifViewportObserver = null;
    this.gifObservedCards = new Map();
    this.upgradeTriggers = new Set();
    this.retryTimers = new Set();
    this.baseQueueManager = new ImageBaseQueue({
      onIdle: () => {
        if (this.upgradeQueueManager) {
          this.upgradeQueueManager.drain();
        }
        if (this.gifPool) {
          this.gifPool.drain();
        }
      }
    });
    this.upgradeQueueManager = new ImageUpgradeQueue(undefined, {
      isPaused: () => !NetworkService.getAdaptiveConfig().directSampleInGrid && this.baseQueueManager.hasPending()
    });
    this.gifPool = new GifPlaybackPool({
      isPaused: () => !NetworkService.getAdaptiveConfig().directSampleInGrid && this.baseQueueManager.hasPending()
    });
  }

  get upgradeQueue() {
    return this.upgradeQueueManager.queue;
  }

  disconnectAll() {
    if (this.sharedObserver) {
      this.sharedObserver.disconnect();
      this.sharedObserver = null;
      this.sharedObserverMargin = null;
    }
    this.observedCards.clear();
    if (this.gifViewportObserver) {
      this.gifViewportObserver.disconnect();
      this.gifViewportObserver = null;
    }
    this.gifObservedCards.clear();
    this.upgradeTriggers.clear();
    for (const timer of this.retryTimers) {
      clearTimeout(timer);
    }
    this.retryTimers.clear();
    this.baseQueueManager.reset();
    this.upgradeQueueManager.reset();
    this.gifPool.reset();
  }

  getSharedObserver() {
    if (!("IntersectionObserver" in window)) return null;
    const margin = NetworkService.getAdaptiveConfig().cardRootMargin;
    if (this.sharedObserver && this.sharedObserverMargin === margin) {
      return this.sharedObserver;
    }
    if (this.sharedObserver) {
      this.sharedObserver.disconnect();
    }
    this.sharedObserverMargin = margin;
    this.sharedObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const record = this.observedCards.get(entry.target);
          if (record) {
            if (entry.target && entry.target.isConnected) {
              record.wasConnected = true;
            }
            record.handler(Boolean(entry.isIntersecting));
          }
        }
      },
      { rootMargin: margin }
    );
    for (const [cardEl, record] of this.observedCards.entries()) {
      if (!cardEl) {
        this.observedCards.delete(cardEl);
        continue;
      }
      if (cardEl.isConnected) {
        record.wasConnected = true;
        this.sharedObserver.observe(cardEl);
      } else if (record.wasConnected) {
        this.observedCards.delete(cardEl);
      } else {
        this.sharedObserver.observe(cardEl);
      }
    }
    return this.sharedObserver;
  }

  observeCard(card, handler) {
    if (!card || typeof handler !== "function") return;
    const obs = this.getSharedObserver();
    if (!obs) return;
    this.observedCards.set(card, { handler, wasConnected: Boolean(card.isConnected) });
    obs.observe(card);
  }

  unobserveCard(card) {
    if (!card) return;
    this.observedCards.delete(card);
    if (this.sharedObserver && typeof this.sharedObserver.unobserve === "function") {
      this.sharedObserver.unobserve(card);
    }
  }

  getGifViewportObserver() {
    if (!("IntersectionObserver" in window)) return null;
    if (!this.gifViewportObserver) {
      this.gifViewportObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const handler = this.gifObservedCards.get(entry.target);
            if (handler) handler(Boolean(entry.isIntersecting));
          }
        },
        { rootMargin: "0px" }
      );
    }
    return this.gifViewportObserver;
  }

  attachManagedGif(card, mediaWrapper, gifUrl, isReady) {
    let overlay = null;
    let token = 0;
    let releaseSlot = null;
    let inViewport = !("IntersectionObserver" in window);

    const releaseDownload = () => {
      if (!releaseSlot) return;
      const fn = releaseSlot;
      releaseSlot = null;
      fn();
    };

    const stop = () => {
      token += 1;
      releaseDownload();
      if (overlay) {
        overlay.onload = overlay.onerror = null;
        overlay.src = "";
        overlay.remove();
        overlay = null;
      }
      mediaWrapper.classList.remove("is-gif-playing", "is-gif-loading");
    };

    const entry = {
      hovered: false,
      isAlive: isReady,
      stop,
      start: (done) => {
        if (!isReady() || !card.isConnected || !mediaWrapper.isConnected) { done(); return; }
        if (overlay?.isConnected && overlay.classList.contains("loaded")) { done(); return; }
        stop();
        const myToken = ++token;
        releaseSlot = done;
        mediaWrapper.classList.add("is-gif-loading");
        const el = document.createElement("img");
        el.className = "pin-image-gif";
        el.alt = "";
        el.setAttribute("aria-hidden", "true");
        el.referrerPolicy = "no-referrer";
        el.decoding = "async";
        overlay = el;

        const reveal = () => {
          if (myToken !== token || overlay !== el || !card.isConnected || !mediaWrapper.isConnected) {
            el.src = "";
            el.remove();
            releaseDownload();
            return;
          }
          if (!el.parentNode) mediaWrapper.appendChild(el);
          mediaWrapper.classList.remove("is-gif-loading");
          mediaWrapper.classList.add("is-gif-playing");
          const show = () => { if (myToken === token && el.isConnected) el.classList.add("loaded"); };
          if (typeof requestAnimationFrame === "function") requestAnimationFrame(show);
          else show();
          releaseDownload();
        };

        el.onload = () => {
          if (myToken !== token) { releaseDownload(); return; }
          if (typeof el.decode === "function") settleWithTimeout(el.decode(), reveal, 300);
          else reveal();
        };
        el.onerror = () => { if (myToken === token) stop(); else releaseDownload(); };
        el.src = gifUrl;
        if (el.complete && el.naturalWidth > 0) reveal();
      }
    };

    const dispose = () => {
      this.gifObservedCards.delete(card);
      if (this.gifViewportObserver && typeof this.gifViewportObserver.unobserve === "function") {
        this.gifViewportObserver.unobserve(card);
      }
      this.gifPool.unregister(entry);
    };

    const obs = this.getGifViewportObserver();
    if (obs) {
      this.gifObservedCards.set(card, (visible) => {
        if (!card.isConnected) { dispose(); return; }
        inViewport = visible;
        if (visible) { if (isReady()) this.gifPool.onVisible(entry); }
        else this.gifPool.onHidden(entry);
      });
      obs.observe(card);
    }

    card.addEventListener("mouseenter", () => {
      entry.hovered = true;
      if (isReady()) this.gifPool.onHoverStart(entry);
    });
    card.addEventListener("mouseleave", () => this.gifPool.onHoverEnd(entry));

    const onBaseLoaded = () => {
      if (inViewport) this.gifPool.onVisible(entry);
      else if (entry.hovered) this.gifPool.onHoverStart(entry);
    };
    if (isReady() && inViewport) this.gifPool.onVisible(entry);

    return { onBaseLoaded, stop, dispose };
  }

  scheduleTimer(cb, ms) {
    const t = setTimeout(() => {
      this.retryTimers.delete(t);
      cb();
    }, ms);
    if (typeof t?.unref === "function") t.unref();
    this.retryTimers.add(t);
    return t;
  }

  cancelTimer(t) {
    if (!t) return null;
    clearTimeout(t);
    this.retryTimers.delete(t);
    return null;
  }

  setGifsPaused(paused) {
    this.gifPool.setExternalPaused(paused);
  }

  flushUpgradeQueue() {
    this.upgradeQueueManager.flush();
    this.gifPool.reconcile();
  }

  enqueueUpgrade(task) {
    this.upgradeQueueManager.enqueue(task);
  }

  drainUpgradeQueue() {
    this.upgradeQueueManager.drain();
    this.gifPool.drain();
  }

  retryVisibleUpgrades() {
    if (this.observedCards.size > 0) {
      this.getSharedObserver();
    }
    for (const trigger of Array.from(this.upgradeTriggers)) {
      try {
        trigger();
      } catch {}
    }
    this.upgradeQueueManager.drain();
    this.gifPool.reconcile();
  }

  render(pin, _isSaved = false, callbacks = {}, options = {}) {
    const clone = this.template.content.cloneNode(true);
    const card = clone.querySelector(".pin-card");
    if (card && pin.id) {
      card.dataset.id = pin.id;
    }
    const mediaWrapper = clone.querySelector(".pin-media-wrapper");
    const img = clone.querySelector(".pin-image");
    const titleEl = clone.querySelector(".pin-title");
    const authorEl = clone.querySelector(".pin-author");
    const shareBtn = clone.querySelector(".pin-share-btn");

    if (mediaWrapper && pin.width && pin.height) {
      mediaWrapper.style.aspectRatio = `${pin.width} / ${pin.height}`;
    }

    const config = NetworkService.getAdaptiveConfig();
    const isPriority = Boolean(options.isPriority);

    img.referrerPolicy = "no-referrer";
    img.loading = isPriority ? "eager" : "lazy";
    img.decoding = "async";
    if (isPriority) {
      img.fetchPriority = "high";
    }
    img.alt = pin.title || "Illustration";
    img.width = pin.width || 800;
    img.height = pin.height || 1000;

    const sampleCandidate = pin.sampleUrl || pin.previewUrl || "";
    const thumbCandidate = pin.thumbnailUrl
      || deriveSafebooruThumbnailUrl(sampleCandidate || pin.fullUrl)
      || sampleCandidate;
    const gifUrl = isAnimatedGifUrl(sampleCandidate)
      ? sampleCandidate
      : (isAnimatedGifUrl(pin.fullUrl) ? pin.fullUrl : (isAnimatedGifUrl(pin.previewUrl) ? pin.previewUrl : ""));
    const isGif = Boolean(gifUrl);
    const nonGifThumbs = isGif
      ? [...new Set([thumbCandidate, pin.previewUrl].filter((u) => u && !isAnimatedGifUrl(u)))]
      : [];
    const useManagedGifOverlay = Boolean(isGif && nonGifThumbs.length > 0);

    if (isGif) {
      ensureGifBadge(mediaWrapper, clone.querySelector(".pin-gif-badge"));
    }

    const shouldLoadDirectSample = canDirectLoadGridImage(sampleCandidate, pin);
    const baseSources = useManagedGifOverlay
      ? nonGifThumbs
      : (shouldLoadDirectSample
        ? [
            sampleCandidate,
            pin.previewUrl,
            config.allowOriginalGridUpgrade ? pin.fullUrl : "",
            thumbCandidate
          ].filter(Boolean)
        : [
            thumbCandidate,
            pin.previewUrl,
            pin.sampleUrl,
            config.allowOriginalGridUpgrade ? pin.fullUrl : ""
          ].filter(Boolean));
    if (baseSources.length === 0 && pin.fullUrl) {
      baseSources.push(pin.fullUrl);
    }
    const uniqueSources = [...new Set(baseSources)];
    const hasDistinctSample = Boolean(
      !useManagedGifOverlay &&
      sampleCandidate &&
      uniqueSources[0] &&
      sampleCandidate !== uniqueSources[0]
    );

    const canAutoUpgrade = () => {
      if (!hasDistinctSample || isUpgraded) return false;
      return canAutoUpgradeImage(sampleCandidate, uniqueSources[0], pin);
    };

    let sourceIndex = 0;
    let baseLoadStartedAt = 0;
    let baseLoadStarted = false;
    let isBaseQueued = false;
    let isPromoted = false;
    let isDisposed = false;
    let hasBeenConnected = Boolean(card && card.isConnected);
    let releaseBaseSlot = null;
    let isBaseLoaded = false;
    let baseMeasured = false;
    let baseSettledNotified = false;
    let isIntersecting = false;
    let isQueued = false;
    let isUpgrading = false;
    let isUpgraded = false;
    let upgradeRetries = 0;
    let retryTimer = null;
    let collapseTimer = null;
    let directLoadTimer = null;
    let retryBtn = null;
    let hiResEl = null;
    let gifController = null;
    let isObserved = false;
    let tryUpgrade = null;

    const isCardAlive = () => {
      if (isDisposed) return false;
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

    const clearCollapseTimer = () => { collapseTimer = this.cancelTimer(collapseTimer); };
    const clearDirectLoadTimer = () => { directLoadTimer = this.cancelTimer(directLoadTimer); };
    const clearPendingRetryTimer = () => {
      clearCollapseTimer();
      clearDirectLoadTimer();
      retryTimer = this.cancelTimer(retryTimer);
    };

    const handleLoadTimeout = (clearSlot = false) => {
      if (isBaseLoaded || isUpgraded || !isCardAlive()) return;
      if (img.complete && img.naturalWidth > 0) {
        onImageLoaded(true);
        return;
      }
      if (typeof NetworkService.recordImageTimeout === "function") {
        NetworkService.recordImageTimeout();
      }
      if (clearSlot) releaseBaseSlot = null;
      if (typeof img.dispatchEvent === "function" && typeof Event === "function") {
        img.dispatchEvent(new Event("error"));
      } else {
        onImageError();
      }
    };

    const armDirectLoadWatchdog = () => {
      clearDirectLoadTimer();
      directLoadTimer = this.scheduleTimer(() => {
        directLoadTimer = null;
        handleLoadTimeout(false);
      }, 10000);
    };

    const startBaseLoad = (priority = false) => {
      if (isBaseLoaded || baseLoadStarted || isBaseQueued) return;
      const targetSrc = uniqueSources[sourceIndex] || uniqueSources[0] || "";
      if (!targetSrc) {
        baseLoadStarted = true;
        notifyBaseSettled();
        return;
      }
      isBaseQueued = true;
      this.baseQueueManager.enqueue({
        priority: Boolean(priority),
        shouldRun: () => Boolean(
          card &&
          img &&
          isCardAlive() &&
          !isBaseLoaded &&
          !baseLoadStarted &&
          (priority || isPriority || isIntersecting || isPromoted || !("IntersectionObserver" in window))
        ),
        onSkip: () => {
          isBaseQueued = false;
        },
        onTimeout: () => handleLoadTimeout(true),
        run: (done) => {
          isBaseQueued = false;
          if (!card || !img || !isCardAlive() || isBaseLoaded || baseLoadStarted) {
            done();
            return;
          }
          baseLoadStarted = true;
          releaseBaseSlot = done;
          baseLoadStartedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
          if (img.loading === "lazy") {
            img.loading = "eager";
          }
          const nextSrc = uniqueSources[sourceIndex] || uniqueSources[0] || "";
          const currentAttrSrc = typeof img.getAttribute === "function" ? img.getAttribute("src") : img.src;
          if (nextSrc && currentAttrSrc === nextSrc) {
            img.removeAttribute("src");
            retryTimer = this.scheduleTimer(() => {
              retryTimer = null;
              if (isCardAlive() && !isBaseLoaded) img.src = nextSrc;
              else doneBaseSlot();
            }, 0);
          } else {
            img.src = nextSrc;
            if (img.complete && img.naturalWidth > 0) {
              img.classList.add("is-cached");
              onImageLoaded(true);
            }
          }
        }
      });
    };

    img._promoteToEager = () => {
      isPromoted = true;
      if (!isBaseLoaded) {
        if (!baseLoadStarted) {
          startBaseLoad(false);
        } else if (img.complete && img.naturalWidth > 0) {
          onImageLoaded(true);
        } else if (img.loading === "lazy") {
          baseLoadStartedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
          img.loading = "eager";
        }
      }
    };

    const notifyBaseSettled = () => {
      if (baseSettledNotified) return;
      baseSettledNotified = true;
      if (typeof options.onBaseSettled === "function") {
        options.onBaseSettled();
      }
    };

    const cleanupObserver = () => {
      clearPendingRetryTimer();
      doneBaseSlot();
      if (tryUpgrade) {
        this.upgradeTriggers.delete(tryUpgrade);
      }
      if (isObserved) {
        isObserved = false;
        this.unobserveCard(card);
      }
    };

    const disposeCard = () => {
      isDisposed = true;
      cleanupObserver();
      if (gifController) gifController.dispose();
    };

    const removeRetryBtn = () => {
      if (retryBtn && retryBtn.parentNode) {
        retryBtn.remove();
        retryBtn = null;
      }
    };

    const attachObserver = () => {
      if (isObserved || !("IntersectionObserver" in window) || !card) return;
      isObserved = true;
      this.observeCard(card, (intersecting) => {
        if (!card.isConnected) {
          cleanupObserver();
          return;
        }
        isIntersecting = intersecting;
        if (isIntersecting) {
          if (!isBaseLoaded) {
            if (!baseLoadStarted) {
              startBaseLoad(true);
            } else if (img.complete && img.naturalWidth > 0) {
              onImageLoaded(true);
            } else if (img.loading === "lazy") {
              baseLoadStartedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
              img.loading = "eager";
            }
          }
          if (isBaseLoaded && sourceIndex === 0 && canAutoUpgrade()) {
            startSampleUpgrade();
          }
        }
      });
    };

    const showRetryBtn = () => {
      if (!mediaWrapper || retryBtn) return;
      retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "pin-retry-btn";
      retryBtn.textContent = "Retry";
      retryBtn.title = "Reload image";
      retryBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        clearPendingRetryTimer();
        doneBaseSlot();
        sourceIndex = 0;
        baseLoadStarted = false;
        isBaseQueued = false;
        isPromoted = true;
        isBaseLoaded = false;
        baseMeasured = false;
        isQueued = false;
        isUpgrading = false;
        isUpgraded = false;
        upgradeRetries = 0;
        if (hasDistinctSample && tryUpgrade) {
          this.upgradeTriggers.add(tryUpgrade);
        }
        if (hiResEl && hiResEl.parentNode) {
          hiResEl.remove();
          hiResEl = null;
        }
        if (gifController) gifController.stop();
        img.classList.remove("error", "loaded", "is-cached");
        if (mediaWrapper) {
          mediaWrapper.classList.remove("is-loaded");
        }
        removeRetryBtn();
        attachObserver();
        startBaseLoad(true);
      });
      mediaWrapper.appendChild(retryBtn);
    };

    const startSampleUpgrade = () => {
      if (!isBaseLoaded || !isIntersecting || isQueued || isUpgrading || isUpgraded || !canAutoUpgrade()) {
        return;
      }
      clearPendingRetryTimer();
      isQueued = true;
      this.enqueueUpgrade({
        shouldRun: () => Boolean(card && card.isConnected && img.isConnected && isIntersecting && !isUpgraded && canAutoUpgrade()),
        onSkip: () => {
          isQueued = false;
        },
        run: (done) => {
          isQueued = false;
          if (!card.isConnected || !img.isConnected || !isIntersecting || isUpgraded || !canAutoUpgrade()) {
            done();
            return;
          }
          const upgradeCandidates = [sampleCandidate];
          if (
            pin.fullUrl &&
            pin.fullUrl !== sampleCandidate &&
            pin.fullUrl !== uniqueSources[0] &&
            canAutoUpgradeImage(pin.fullUrl, uniqueSources[0], pin)
          ) {
            upgradeCandidates.push(pin.fullUrl);
          }

          isUpgrading = true;
          let candidateIdx = 0;
          const hiRes = document.createElement("img");
          hiRes.className = "pin-image-hires";
          hiRes.alt = "";
          hiRes.setAttribute("aria-hidden", "true");
          hiRes.referrerPolicy = "no-referrer";
          hiRes.decoding = "async";

          const revealHiRes = () => {
            isUpgrading = false;
            if (!card.isConnected || !mediaWrapper || !mediaWrapper.isConnected) {
              done();
              return;
            }
            isUpgraded = true;
            cleanupObserver();
            if (hiResEl && hiResEl.parentNode) {
              hiResEl.remove();
            }
            hiResEl = hiRes;
            mediaWrapper.appendChild(hiRes);
            if (typeof requestAnimationFrame === "function") {
              requestAnimationFrame(() => {
                hiRes.classList.add("loaded");
              });
            } else {
              hiRes.classList.add("loaded");
            }
            clearCollapseTimer();
            collapseTimer = this.scheduleTimer(() => {
              collapseTimer = null;
              if (card.isConnected && img.isConnected && hiRes.isConnected && hiRes.complete && hiRes.naturalWidth > 0) {
                const finishCollapse = () => {
                  if (typeof img.decode !== "function" || (img.isConnected && img.complete && img.naturalWidth > 0)) {
                    if (hiRes.isConnected) hiRes.remove();
                    if (hiResEl === hiRes) hiResEl = null;
                  }
                };
                img.src = hiRes.src;
                if (typeof img.decode === "function") img.decode().then(finishCollapse, finishCollapse);
                else finishCollapse();
              }
            }, 300);
            done();
          };

          hiRes.onload = () => {
            if (typeof hiRes.decode === "function") {
              settleWithTimeout(hiRes.decode(), revealHiRes, 300);
            } else {
              revealHiRes();
            }
          };
          hiRes.onerror = () => {
            candidateIdx += 1;
            if (candidateIdx < upgradeCandidates.length && card.isConnected && !isUpgraded) {
              hiRes.src = upgradeCandidates[candidateIdx];
              return;
            }
            isUpgrading = false;
            done();
            if (upgradeRetries < 1 && card.isConnected && isIntersecting && !isUpgraded && canAutoUpgrade()) {
              upgradeRetries += 1;
              retryTimer = this.scheduleTimer(() => {
                retryTimer = null;
                if (card.isConnected && isIntersecting && !isUpgraded && canAutoUpgrade()) {
                  startSampleUpgrade();
                }
              }, 1500);
            }
          };
          hiRes.src = upgradeCandidates[0];
        }
      });
    };

    if (hasDistinctSample) {
      tryUpgrade = () => {
        if (!card.isConnected || !img.isConnected) {
          cleanupObserver();
          return;
        }
        if (isBaseLoaded && isIntersecting && sourceIndex === 0 && canAutoUpgrade()) {
          startSampleUpgrade();
        }
      };
      this.upgradeTriggers.add(tryUpgrade);
    }

    const onImageLoaded = (fromSyncCache = false) => {
      clearDirectLoadTimer();
      isBaseLoaded = true;
      baseLoadStarted = true;
      doneBaseSlot();
      if (fromSyncCache) {
        baseMeasured = true;
      } else if (sourceIndex === 0 && !baseMeasured) {
        baseMeasured = true;
        NetworkService.measureAndRecordImageLoad(
          img.currentSrc || img.src || "",
          baseLoadStartedAt,
          img.loading === "eager",
          shouldLoadDirectSample
        );
      }
      notifyBaseSettled();
      removeRetryBtn();
      img.classList.remove("error");
      img.classList.add("loaded");
      if (mediaWrapper) {
        mediaWrapper.classList.add("is-loaded");
      }

      if (gifController) gifController.onBaseLoaded();

      if (isUpgraded || !hasDistinctSample) {
        cleanupObserver();
        return;
      }

      if (sourceIndex === 0 && isIntersecting && canAutoUpgrade()) {
        startSampleUpgrade();
      }
    };

    img.addEventListener("load", () => onImageLoaded(false));

    const onImageError = () => {
      if (!baseLoadStarted || isUpgraded) return;
      clearDirectLoadTimer();
      sourceIndex++;
      if (sourceIndex < uniqueSources.length) {
        const nextSrc = uniqueSources[sourceIndex];
        if (sourceIndex === uniqueSources.length - 1 && (typeof navigator === "undefined" || navigator.onLine !== false)) {
          clearPendingRetryTimer();
          retryTimer = this.scheduleTimer(() => {
            retryTimer = null;
            if (img.isConnected && !isBaseLoaded) {
              img.src = nextSrc;
              if (!releaseBaseSlot && !isBaseLoaded) armDirectLoadWatchdog();
            } else {
              doneBaseSlot();
            }
          }, 600);
        } else {
          img.src = nextSrc;
          if (!releaseBaseSlot && !isBaseLoaded) {
            armDirectLoadWatchdog();
          }
        }
      } else {
        doneBaseSlot();
        if (typeof NetworkService.recordImageError === "function") {
          NetworkService.recordImageError();
        }
        notifyBaseSettled();
        cleanupObserver();
        img.classList.add("loaded", "error");
        if (mediaWrapper) {
          mediaWrapper.classList.add("is-loaded");
        }
        showRetryBtn();
      }
    };

    img.addEventListener("error", onImageError);

    const hasIntersectionObserver = "IntersectionObserver" in window;
    const useDeferredBaseQueue = config.isWideViewport || config.tier !== "fast" || !isPriority;
    if (!useDeferredBaseQueue) {
      baseLoadStarted = true;
      baseLoadStartedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
      img.src = uniqueSources[0] || "";
      if (img.complete && img.naturalWidth > 0) {
        img.classList.add("is-cached");
        onImageLoaded(true);
      } else if (uniqueSources[0]) {
        armDirectLoadWatchdog();
      }
    } else if (isPriority || !hasIntersectionObserver) {
      startBaseLoad(true);
    }

    if (!isBaseLoaded || hasDistinctSample) {
      attachObserver();
    }

    if (useManagedGifOverlay && card && mediaWrapper) {
      gifController = this.attachManagedGif(card, mediaWrapper, gifUrl, () => isCardAlive() && isBaseLoaded);
    }

    if (card) {
      card._cleanupPinCard = disposeCard;
    }

    titleEl.textContent = pin.title;
    authorEl.textContent = pin.sourceDomain ? `${pin.author} · ${pin.sourceDomain}` : pin.author;

    if (shareBtn) {
      shareBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (typeof callbacks.onShare === "function") {
          callbacks.onShare(pin, shareBtn);
        }
      });
    }

    card.addEventListener("click", () => {
      if (typeof callbacks.onClick === "function") {
        callbacks.onClick(pin);
      }
    });

    return clone;
  }
}
