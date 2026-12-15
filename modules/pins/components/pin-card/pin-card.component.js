import { NetworkService, deriveSafebooruThumbnailUrl } from "../../../core/services/network.service.js?v=6.4";
import { ImageBaseQueue, ImageUpgradeQueue, canAutoUpgradeImage, canDirectLoadGridImage } from "../../../shared/utils/image-upgrade-queue.utils.js?v=6.4";

export class PinCardComponent {
  constructor(template) {
    this.template = template;
    this.observers = new Set();
    this.upgradeTriggers = new Set();
    this.retryTimers = new Set();
    this.baseQueueManager = new ImageBaseQueue({
      onIdle: () => {
        if (this.upgradeQueueManager) {
          this.upgradeQueueManager.drain();
        }
      }
    });
    this.upgradeQueueManager = new ImageUpgradeQueue(undefined, {
      isPaused: () => !NetworkService.getAdaptiveConfig().directSampleInGrid && this.baseQueueManager.hasPending()
    });
  }

  get upgradeQueue() {
    return this.upgradeQueueManager.queue;
  }

  disconnectAll() {
    for (const obs of this.observers) {
      obs.disconnect();
    }
    this.observers.clear();
    this.upgradeTriggers.clear();
    for (const timer of this.retryTimers) {
      clearTimeout(timer);
    }
    this.retryTimers.clear();
    this.baseQueueManager.reset();
    this.upgradeQueueManager.reset();
  }

  flushUpgradeQueue() {
    this.upgradeQueueManager.flush();
  }

  enqueueUpgrade(task) {
    this.upgradeQueueManager.enqueue(task);
  }

  drainUpgradeQueue() {
    this.upgradeQueueManager.drain();
  }

  retryVisibleUpgrades() {
    for (const trigger of Array.from(this.upgradeTriggers)) {
      try {
        trigger();
      } catch {}
    }
    this.upgradeQueueManager.drain();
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

    const shouldLoadDirectSample = canDirectLoadGridImage(sampleCandidate, pin);
    const baseSources = shouldLoadDirectSample
      ? [
          sampleCandidate,
          pin.previewUrl,
          config.allowOriginalGridUpgrade ? pin.fullUrl : "",
          thumbCandidate
        ].filter(Boolean)
      : [
          thumbCandidate,
          pin.previewUrl,
          pin.sampleUrl
        ].filter(Boolean);
    if (baseSources.length === 0 && pin.fullUrl) {
      baseSources.push(pin.fullUrl);
    }
    const uniqueSources = [...new Set(baseSources)];
    const hasDistinctSample = Boolean(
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
    let retryBtn = null;
    let hiResEl = null;
    let observer = null;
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

    const clearCollapseTimer = () => {
      if (collapseTimer) {
        clearTimeout(collapseTimer);
        this.retryTimers.delete(collapseTimer);
        collapseTimer = null;
      }
    };

    const clearPendingRetryTimer = () => {
      clearCollapseTimer();
      if (retryTimer) {
        clearTimeout(retryTimer);
        this.retryTimers.delete(retryTimer);
        retryTimer = null;
      }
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
            retryTimer = setTimeout(() => {
              this.retryTimers.delete(retryTimer);
              retryTimer = null;
              if (isCardAlive() && !isBaseLoaded) {
                img.src = nextSrc;
              } else {
                doneBaseSlot();
              }
            }, 0);
            if (retryTimer && typeof retryTimer.unref === "function") {
              retryTimer.unref();
            }
            this.retryTimers.add(retryTimer);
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
          startBaseLoad(true);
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
      if (observer) {
        observer.disconnect();
        this.observers.delete(observer);
        observer = null;
      }
    };

    const disposeCard = () => {
      isDisposed = true;
      cleanupObserver();
    };

    const removeRetryBtn = () => {
      if (retryBtn && retryBtn.parentNode) {
        retryBtn.remove();
        retryBtn = null;
      }
    };

    const attachObserver = () => {
      if (observer || !("IntersectionObserver" in window) || !card) return;
      const liveConfig = NetworkService.getAdaptiveConfig();
      observer = new IntersectionObserver(
        (entries) => {
          if (!card.isConnected) {
            cleanupObserver();
            return;
          }
          for (const entry of entries) {
            isIntersecting = Boolean(entry.isIntersecting);
            if (isIntersecting) {
              if (!isBaseLoaded) {
                if (!baseLoadStarted) {
                  startBaseLoad(false);
                } else if (img.loading === "lazy") {
                  baseLoadStartedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
                  img.loading = "eager";
                }
              }
              if (isBaseLoaded && sourceIndex === 0 && canAutoUpgrade()) {
                startSampleUpgrade();
              }
            }
          }
        },
        { rootMargin: liveConfig.cardRootMargin }
      );
      this.observers.add(observer);
      observer.observe(card);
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
            collapseTimer = setTimeout(() => {
              this.retryTimers.delete(collapseTimer);
              collapseTimer = null;
              if (card.isConnected && img.isConnected && hiRes.isConnected && hiRes.complete && hiRes.naturalWidth > 0) {
                const finishCollapse = () => {
                  if (typeof img.decode !== "function" || (img.isConnected && img.complete && img.naturalWidth > 0)) {
                    if (hiRes.isConnected) {
                      hiRes.remove();
                    }
                    if (hiResEl === hiRes) {
                      hiResEl = null;
                    }
                  }
                };
                img.src = hiRes.src;
                if (typeof img.decode === "function") {
                  img.decode().then(finishCollapse, finishCollapse);
                } else {
                  finishCollapse();
                }
              }
            }, 300);
            if (collapseTimer && typeof collapseTimer.unref === "function") {
              collapseTimer.unref();
            }
            this.retryTimers.add(collapseTimer);
            done();
          };

          hiRes.onload = () => {
            if (typeof hiRes.decode === "function") {
              hiRes.decode().then(revealHiRes, revealHiRes);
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
              retryTimer = setTimeout(() => {
                this.retryTimers.delete(retryTimer);
                retryTimer = null;
                if (card.isConnected && isIntersecting && !isUpgraded && canAutoUpgrade()) {
                  startSampleUpgrade();
                }
              }, 1500);
              if (retryTimer && typeof retryTimer.unref === "function") {
                retryTimer.unref();
              }
              this.retryTimers.add(retryTimer);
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

      if (isUpgraded || !hasDistinctSample) {
        cleanupObserver();
        return;
      }

      if (sourceIndex === 0 && isIntersecting && canAutoUpgrade()) {
        startSampleUpgrade();
      }
    };

    img.addEventListener("load", () => onImageLoaded(false));

    img.addEventListener("error", () => {
      if (isUpgraded) return;
      sourceIndex++;
      if (sourceIndex < uniqueSources.length) {
        const nextSrc = uniqueSources[sourceIndex];
        if (sourceIndex === uniqueSources.length - 1 && (typeof navigator === "undefined" || navigator.onLine !== false)) {
          clearPendingRetryTimer();
          retryTimer = setTimeout(() => {
            this.retryTimers.delete(retryTimer);
            retryTimer = null;
            if (img.isConnected && !isBaseLoaded) {
              img.src = nextSrc;
            } else {
              doneBaseSlot();
            }
          }, 600);
          if (retryTimer && typeof retryTimer.unref === "function") {
            retryTimer.unref();
          }
          this.retryTimers.add(retryTimer);
        } else {
          img.src = nextSrc;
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
    });

    const hasIntersectionObserver = "IntersectionObserver" in window;
    const useDeferredBaseQueue = config.isWideViewport || config.tier !== "fast";
    if (!useDeferredBaseQueue) {
      baseLoadStarted = true;
      baseLoadStartedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
      img.src = uniqueSources[0] || "";
      if (img.complete && img.naturalWidth > 0) {
        img.classList.add("is-cached");
        onImageLoaded(true);
      }
    } else if (isPriority || !hasIntersectionObserver) {
      startBaseLoad(true);
    }

    if (!isBaseLoaded || hasDistinctSample) {
      attachObserver();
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
