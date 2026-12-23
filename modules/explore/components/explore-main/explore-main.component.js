import { ExploreService } from "../../services/explore.service.js?v=6.33";
import { StorageUtils } from "../../../shared/utils/storage.utils.js?v=6.24";
import { NetworkService, deriveSafebooruThumbnailUrl } from "../../../core/services/network.service.js?v=6.33";
import { ImageBaseQueue, ImageUpgradeQueue, canAutoUpgradeImage, settleWithTimeout } from "../../../shared/utils/image-upgrade-queue.utils.js?v=6.35";

export class ExploreMainComponent {
  constructor(container, onTopicSelect, service = null, options = {}) {
    this.container = container;
    this.onTopicSelect = onTopicSelect;
    this.service = service || new ExploreService();
    this.onRenderStart = typeof options.onRenderStart === "function" ? options.onRenderStart : null;
    this.onRenderComplete = typeof options.onRenderComplete === "function" ? options.onRenderComplete : null;
    this.observers = new Set();
    this.upgradeTriggers = new Set();
    this.retryTimers = new Set();
    this.baseQueue = new ImageBaseQueue({
      onIdle: () => {
        if (this.upgradeQueue) {
          this.upgradeQueue.drain();
        }
      }
    });
    this.upgradeQueue = new ImageUpgradeQueue(undefined, {
      isPaused: () => this.baseQueue.hasPending()
    });
    this.renderSeq = 0;
    this.boardTemplate = document.getElementById("explore-board-card-template");
    this.popularTemplate = document.getElementById("explore-popular-section-template");
    this.thumbTemplate = document.getElementById("explore-popular-thumb-template");
    this.recentTemplate = document.getElementById("explore-recent-searches-template");
    this.ideasTemplate = document.getElementById("explore-ideas-template");
    this.ideaCardTemplate = document.getElementById("explore-idea-card-template");
    this.unsubscribeNetwork = NetworkService.subscribe((cfg) => {
      if (cfg && (cfg.isDataSaver || cfg.maxConcurrentUpgrades <= 0)) {
        this.upgradeQueue.flush();
      } else {
        this.retryVisibleUpgrades();
      }
    });
  }

  retryVisibleUpgrades() {
    for (const trigger of Array.from(this.upgradeTriggers)) {
      try {
        trigger();
      } catch {}
    }
    this.upgradeQueue.drain();
  }

  disconnectObservers() {
    for (const obs of this.observers) {
      obs.disconnect();
    }
    this.observers.clear();
    this.upgradeTriggers.clear();
    for (const timer of this.retryTimers) {
      clearTimeout(timer);
    }
    this.retryTimers.clear();
    this.baseQueue.reset();
    this.upgradeQueue.reset();
  }

  destroy() {
    this.disconnectObservers();
    if (typeof this.unsubscribeNetwork === "function") {
      this.unsubscribeNetwork();
      this.unsubscribeNetwork = null;
    }
  }

  applyProgressiveImg(imgEl, thumbFallbacks, fullFallbacks = [], options = {}) {
    if (!imgEl) return;
    const isSlow = NetworkService.isSlowNetwork();
    const isEager = Boolean(options.eager && !isSlow);
    imgEl.loading = isEager ? "eager" : "lazy";
    imgEl.decoding = "async";
    imgEl.referrerPolicy = "no-referrer";

    const uniqueFull = [...new Set((fullFallbacks || []).filter(Boolean))];
    const derivedThumbs = (thumbFallbacks || []).length > 0
      ? thumbFallbacks
      : uniqueFull.map((u) => deriveSafebooruThumbnailUrl(u) || u);
    const uniqueThumbs = [...new Set(derivedThumbs.filter(Boolean))];
    const initialSources = isSlow && uniqueThumbs.length > 0
      ? uniqueThumbs
      : [...new Set([...uniqueThumbs, ...uniqueFull])];

    let idx = 0;
    let loadStartedAt = 0;
    let baseLoadStarted = false;
    let isBaseQueued = false;
    let isPromoted = false;
    let hasBeenConnected = Boolean(imgEl && imgEl.isConnected);
    let releaseBaseSlot = null;
    let isBaseLoaded = false;
    let baseMeasured = false;
    let isIntersecting = false;
    let isQueued = false;
    let isUpgrading = false;
    let upgraded = false;
    let observer = null;
    let tryUpgrade = null;
    let retryTimer = null;
    let fallbackTimer = null;

    const isImgAlive = () => {
      if (imgEl && imgEl.isConnected) {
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

    const cancelTimer = (t) => {
      if (!t) return null;
      clearTimeout(t);
      this.retryTimers.delete(t);
      return null;
    };

    const scheduleTimer = (cb, ms) => {
      const t = setTimeout(() => {
        this.retryTimers.delete(t);
        cb();
      }, ms);
      if (typeof t?.unref === "function") t.unref();
      this.retryTimers.add(t);
      return t;
    };

    const clearImgRetryTimer = () => { retryTimer = cancelTimer(retryTimer); };
    const clearFallbackTimer = () => { fallbackTimer = cancelTimer(fallbackTimer); };

    const handleTimeout = (clearSlot = false) => {
      if (isBaseLoaded || !isImgAlive()) return;
      if (imgEl.complete && imgEl.naturalWidth > 0) {
        imgEl.onload();
        return;
      }
      if (clearSlot) releaseBaseSlot = null;
      imgEl.onerror();
    };

    const armFallbackWatchdog = () => {
      clearFallbackTimer();
      fallbackTimer = scheduleTimer(() => {
        fallbackTimer = null;
        handleTimeout(false);
      }, 10000);
    };

    const cleanupObserver = () => {
      clearImgRetryTimer();
      clearFallbackTimer();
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

    const targetUpgradeUrl = uniqueFull[0] || "";
    const hasDistinctUpgrade = Boolean(
      targetUpgradeUrl &&
      initialSources[0] &&
      targetUpgradeUrl !== initialSources[0]
    );

    const revealBaseImg = () => {
      imgEl.classList.remove("error");
      imgEl.classList.add("loaded");
      const wrap = imgEl.parentElement;
      if (wrap && (wrap.classList.contains("popular-thumb-wrapper") || wrap.classList.contains("idea-media-wrap"))) {
        wrap.classList.add("is-loaded");
      }
    };

    const startBaseLoad = (priority = false) => {
      if (isBaseLoaded || baseLoadStarted || isBaseQueued) return;
      const targetSrc = initialSources[idx] || initialSources[0] || "";
      if (!targetSrc) {
        baseLoadStarted = true;
        return;
      }
      isBaseQueued = true;
      this.baseQueue.enqueue({
        priority: Boolean(priority),
        shouldRun: () => Boolean(
          imgEl &&
          isImgAlive() &&
          !isBaseLoaded &&
          !baseLoadStarted &&
          (priority || isEager || isIntersecting || isPromoted || !("IntersectionObserver" in window))
        ),
        onSkip: () => {
          isBaseQueued = false;
        },
        onTimeout: () => handleTimeout(true),
        run: (done) => {
          isBaseQueued = false;
          if (!imgEl || !isImgAlive() || isBaseLoaded || baseLoadStarted) {
            done();
            return;
          }
          baseLoadStarted = true;
          releaseBaseSlot = done;
          loadStartedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
          if (imgEl.loading === "lazy") {
            imgEl.loading = "eager";
          }
          const retrySrc = initialSources[idx] || initialSources[0] || "";
          const currentAttrSrc = typeof imgEl.getAttribute === "function" ? imgEl.getAttribute("src") : null;
          if (retrySrc && (currentAttrSrc === retrySrc || imgEl.src === retrySrc)) {
            imgEl.removeAttribute("src");
            retryTimer = scheduleTimer(() => {
              retryTimer = null;
              if (isImgAlive() && !isBaseLoaded) imgEl.src = retrySrc;
              else doneBaseSlot();
            }, 0);
          } else {
            imgEl.src = retrySrc;
            if (imgEl.complete && imgEl.naturalWidth > 0) {
              isBaseLoaded = true;
              baseMeasured = true;
              doneBaseSlot();
              revealBaseImg();
              if (!hasDistinctUpgrade) {
                cleanupObserver();
              } else if (isIntersecting && canAutoUpgrade()) {
                startUpgrade();
              }
            }
          }
        }
      });
    };

    const attachObserver = () => {
      if (observer || (isBaseLoaded && !hasDistinctUpgrade) || !("IntersectionObserver" in window)) return;
      const config = NetworkService.getAdaptiveConfig();
      observer = new IntersectionObserver(
        (entries) => {
          if (!imgEl.isConnected) {
            cleanupObserver();
            return;
          }
          for (const entry of entries) {
            isIntersecting = Boolean(entry.isIntersecting);
            if (isIntersecting) {
              if (!isBaseLoaded) {
                if (!baseLoadStarted) {
                  startBaseLoad(false);
                } else if (imgEl.complete && imgEl.naturalWidth > 0) {
                  imgEl.onload();
                } else if (imgEl.loading === "lazy") {
                  loadStartedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
                  imgEl.loading = "eager";
                }
              }
              if (isBaseLoaded && canAutoUpgrade()) {
                startUpgrade();
              }
            }
          }
        },
        { rootMargin: config.cardRootMargin }
      );
      this.observers.add(observer);
      observer.observe(imgEl);
    };

    const canAutoUpgrade = () => {
      if (!hasDistinctUpgrade || upgraded || idx !== 0) return false;
      return canAutoUpgradeImage(targetUpgradeUrl, initialSources[0]);
    };

    const startUpgrade = () => {
      if (!isBaseLoaded || !isIntersecting || isQueued || isUpgrading || upgraded || !canAutoUpgrade()) {
        return;
      }
      isQueued = true;
      this.upgradeQueue.enqueue({
        shouldRun: () => Boolean(imgEl.isConnected && isIntersecting && !upgraded && canAutoUpgrade()),
        onSkip: () => {
          isQueued = false;
        },
        run: (done) => {
          isQueued = false;
          if (!imgEl.isConnected || !isIntersecting || upgraded || !canAutoUpgrade()) {
            done();
            return;
          }
          const upgradeCandidates = uniqueFull.filter((u) => canAutoUpgradeImage(u, initialSources[0]));
          if (upgradeCandidates.length === 0) {
            done();
            return;
          }
          let candIdx = 0;
          isUpgrading = true;
          const wrap = imgEl.parentElement;
          const canOverlayHiRes = Boolean(
            wrap &&
            wrap.isConnected &&
            (wrap.classList.contains("popular-thumb-wrapper") || wrap.classList.contains("idea-media-wrap"))
          );
          const hiRes = canOverlayHiRes ? document.createElement("img") : new Image();
          if (canOverlayHiRes) {
            hiRes.className = "explore-image-hires";
            hiRes.alt = "";
            hiRes.setAttribute("aria-hidden", "true");
            hiRes.decoding = "async";
          }
          hiRes.referrerPolicy = "no-referrer";
          const finishUpgrade = () => {
            isUpgrading = false;
            if (imgEl.isConnected) {
              upgraded = true;
              cleanupObserver();
              if (canOverlayHiRes && wrap && wrap.isConnected) {
                const prev = wrap.querySelector(".explore-image-hires");
                if (prev) prev.remove();
                if (typeof imgEl.insertAdjacentElement === "function") {
                  imgEl.insertAdjacentElement("afterend", hiRes);
                } else {
                  wrap.appendChild(hiRes);
                }
                if (typeof requestAnimationFrame === "function") {
                  requestAnimationFrame(() => {
                    hiRes.classList.add("loaded");
                  });
                } else {
                  hiRes.classList.add("loaded");
                }
              } else {
                imgEl.src = upgradeCandidates[candIdx];
              }
            }
            done();
          };
          hiRes.onload = () => {
            if (typeof hiRes.decode === "function") {
              settleWithTimeout(hiRes.decode(), finishUpgrade, 300);
            } else {
              finishUpgrade();
            }
          };
          hiRes.onerror = () => {
            candIdx += 1;
            if (candIdx < upgradeCandidates.length && imgEl.isConnected && !upgraded) {
              hiRes.src = upgradeCandidates[candIdx];
              return;
            }
            isUpgrading = false;
            done();
          };
          hiRes.src = upgradeCandidates[0];
        }
      });
    };

    if (hasDistinctUpgrade) {
      tryUpgrade = () => {
        if (!imgEl.isConnected) {
          cleanupObserver();
          return;
        }
        if (isBaseLoaded && isIntersecting && canAutoUpgrade()) {
          startUpgrade();
        }
      };
      this.upgradeTriggers.add(tryUpgrade);
    }

    imgEl.onload = () => {
      clearFallbackTimer();
      isBaseLoaded = true;
      baseLoadStarted = true;
      doneBaseSlot();
      if (!baseMeasured && idx === 0 && !upgraded) {
        baseMeasured = true;
        NetworkService.measureAndRecordImageLoad(
          imgEl.currentSrc || imgEl.src || "",
          loadStartedAt,
          imgEl.loading === "eager",
          false
        );
      }
      if (typeof imgEl.decode === "function") {
        settleWithTimeout(imgEl.decode(), revealBaseImg, 300);
      } else {
        revealBaseImg();
      }
      if (upgraded || !hasDistinctUpgrade) {
        cleanupObserver();
        return;
      }
      if (isIntersecting && canAutoUpgrade()) {
        startUpgrade();
      }
    };

    imgEl.onerror = () => {
      if (!baseLoadStarted) return;
      clearFallbackTimer();
      idx += 1;
      if (idx < initialSources.length) {
        imgEl.src = initialSources[idx];
        if (!releaseBaseSlot && !isBaseLoaded) {
          armFallbackWatchdog();
        }
      } else {
        doneBaseSlot();
        if (typeof NetworkService.recordImageError === "function") {
          NetworkService.recordImageError();
        }
        imgEl.classList.add("loaded", "error");
        const wrap = imgEl.parentElement;
        if (wrap && (wrap.classList.contains("popular-thumb-wrapper") || wrap.classList.contains("idea-media-wrap"))) {
          wrap.classList.add("is-loaded");
        }
        cleanupObserver();
        if (typeof options.onExhausted === "function") {
          options.onExhausted(() => {
            clearImgRetryTimer();
            clearFallbackTimer();
            doneBaseSlot();
            idx = 0;
            baseLoadStarted = false;
            isBaseQueued = false;
            isPromoted = true;
            isBaseLoaded = false;
            baseMeasured = false;
            isQueued = false;
            isUpgrading = false;
            upgraded = false;
            if (hasDistinctUpgrade && tryUpgrade) {
              this.upgradeTriggers.add(tryUpgrade);
            }
            if (wrap) {
              const prevHiRes = wrap.querySelector(".explore-image-hires");
              if (prevHiRes) prevHiRes.remove();
              wrap.classList.remove("is-loaded");
            }
            imgEl.classList.remove("error", "loaded");
            attachObserver();
            startBaseLoad(true);
          });
        }
      }
    };

    const hasIntersectionObserver = "IntersectionObserver" in window;
    if (isEager || !hasIntersectionObserver) {
      startBaseLoad(true);
    }

    attachObserver();
  }

  async render(forceRefresh = false) {
    const currentSeq = ++this.renderSeq;
    this.disconnectObservers();
    this.container.textContent = "";

    const exploreData = await this.service.getExploreData(forceRefresh);
    if (currentSeq !== this.renderSeq) return false;
    const boards = exploreData.boards || [];
    const popularSections = exploreData.popularSections || [];
    const ideas = await this.service.getIdeasForYou(forceRefresh, exploreData);
    if (currentSeq !== this.renderSeq) return false;

    const recentSearches = StorageUtils.getRecentSearches();

    const wrapper = document.createElement("div");
    wrapper.className = "explore-container";

    const fragment = document.createDocumentFragment();

    if (Array.isArray(recentSearches) && recentSearches.length > 0) {
      const recentSection = this.buildRecentSearchesSection(recentSearches);
      if (recentSection) fragment.appendChild(recentSection);
    }

    if (Array.isArray(ideas) && ideas.length > 0) {
      const ideasSection = this.buildIdeasForYouSection(ideas);
      if (ideasSection) fragment.appendChild(ideasSection);
    }

    if (Array.isArray(boards) && boards.length > 0) {
      const boardsSection = this.buildFeaturedBoards(boards);
      if (boardsSection) fragment.appendChild(boardsSection);
    }

    const normalizeTopicKey = (str) =>
      String(str || "")
        .toLowerCase()
        .replace(/&#039;/g, "'")
        .replace(/&amp;/g, "&")
        .replace(/\([^)]*\)/g, "")
        .replace(/[^a-z0-9]/g, "");

    const existingBoardKeys = new Set(
      (boards || []).flatMap((b) => [normalizeTopicKey(b.title), normalizeTopicKey(b.tag)]).filter(Boolean)
    );

    const seenPopularKeys = new Set();
    const validSections = popularSections.filter((s) => {
      if (!s || !Array.isArray(s.thumbnails) || s.thumbnails.length < 4) return false;
      const normTitle = normalizeTopicKey(s.title);
      const normTag = normalizeTopicKey(s.tag);
      if (existingBoardKeys.has(normTitle) || existingBoardKeys.has(normTag)) return false;
      if (seenPopularKeys.has(normTitle)) return false;
      seenPopularKeys.add(normTitle);
      return true;
    });

    if (validSections.length < 4) {
      for (const s of popularSections) {
        if (!s || !Array.isArray(s.thumbnails) || s.thumbnails.length < 4) continue;
        const normTitle = normalizeTopicKey(s.title);
        if (seenPopularKeys.has(normTitle)) continue;
        seenPopularKeys.add(normTitle);
        validSections.push(s);
        if (validSections.length >= 4) break;
      }
    }

    validSections.forEach((section) => {
      const sectionNode = this.buildPopularSection(section);
      fragment.appendChild(sectionNode);
    });

    if (currentSeq !== this.renderSeq) return false;
    const hasBoards = Array.isArray(boards) && boards.length > 0;
    if (!hasBoards && validSections.length === 0) {
      fragment.appendChild(this.buildRetryEmptyState());
      wrapper.appendChild(fragment);
      this.container.textContent = "";
      this.container.appendChild(wrapper);
      return false;
    }
    wrapper.appendChild(fragment);
    this.container.textContent = "";
    this.container.appendChild(wrapper);
    return hasBoards;
  }

  buildRetryEmptyState() {
    const box = document.createElement("div");
    box.className = "explore-error-state";

    const title = document.createElement("h2");
    title.className = "explore-error-title";
    title.textContent = "Could not load Explore";

    const desc = document.createElement("p");
    desc.className = "explore-error-desc";
    desc.textContent = "Check your connection and try loading trends again.";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "explore-retry-btn";
    btn.textContent = "Retry";
    btn.addEventListener("click", async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      btn.textContent = "Loading...";
      if (typeof this.onRenderStart === "function") {
        this.onRenderStart();
      }
      const rendered = await this.render(true);
      if (typeof this.onRenderComplete === "function") {
        this.onRenderComplete(rendered);
      }
    });

    box.appendChild(title);
    box.appendChild(desc);
    box.appendChild(btn);
    return box;
  }

  refreshRecentSearches() {
    const wrapper = this.container ? this.container.querySelector(".explore-container") : null;
    if (!wrapper) return;
    const existing = wrapper.querySelector(".explore-recent-section");
    if (existing) {
      existing.remove();
    }
    const recentSearches = StorageUtils.getRecentSearches();
    if (Array.isArray(recentSearches) && recentSearches.length > 0) {
      const recentSection = this.buildRecentSearchesSection(recentSearches);
      if (recentSection) {
        wrapper.prepend(recentSection);
      }
    }
  }

  buildRecentSearchesSection(searches) {
    if (!this.recentTemplate) return null;
    const clone = this.recentTemplate.content.cloneNode(true);
    const section = clone.querySelector(".explore-recent-section");
    const chipsRow = clone.querySelector(".recent-chips-row");
    const clearBtn = clone.querySelector(".recent-clear-btn");

    clearBtn.addEventListener("click", () => {
      StorageUtils.clearRecentSearches();
      section.remove();
    });

    searches.forEach((query) => {
      const chip = document.createElement("div");
      chip.className = "recent-chip";

      const text = document.createElement("span");
      text.className = "recent-chip-text";
      text.textContent = query;
      text.addEventListener("click", () => {
        if (typeof this.onTopicSelect === "function") {
          this.onTopicSelect(query, query);
        }
      });

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "recent-chip-remove";
      removeBtn.textContent = "×";
      removeBtn.title = `Remove ${query}`;
      removeBtn.setAttribute("aria-label", `Remove ${query}`);
      removeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        StorageUtils.removeRecentSearch(query);
        chip.remove();
        if (chipsRow.children.length === 0) {
          section.remove();
        }
      });

      chip.appendChild(text);
      chip.appendChild(removeBtn);
      chipsRow.appendChild(chip);
    });

    return section;
  }

  cleanText(str) {
    return String(str || "")
      .replace(/&#039;/g, "'")
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"');
  }

  attachRetry(wrapper, retryFn) {
    if (!wrapper || !wrapper.isConnected) return;
    const existing = wrapper.querySelector(".popular-thumb-retry");
    if (existing) {
      if (typeof retryFn === "function") {
        if (!Array.isArray(existing._retryFns)) {
          existing._retryFns = [];
        }
        existing._retryFns.push(retryFn);
      }
      return;
    }
    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "popular-thumb-retry";
    retryBtn.textContent = "Retry";
    retryBtn._retryFns = typeof retryFn === "function" ? [retryFn] : [];
    retryBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const fns = retryBtn._retryFns.slice();
      retryBtn.remove();
      for (const fn of fns) {
        if (typeof fn === "function") {
          fn();
        }
      }
    });
    wrapper.appendChild(retryBtn);
  }

  buildIdeasForYouSection(ideas) {
    if (!this.ideasTemplate || !this.ideaCardTemplate) return null;
    const clone = this.ideasTemplate.content.cloneNode(true);
    const section = clone.querySelector(".explore-ideas-section");
    const grid = clone.querySelector(".ideas-grid");
    const fragment = document.createDocumentFragment();

    ideas.forEach((idea, idx) => {
      const cardClone = this.ideaCardTemplate.content.cloneNode(true);
      const card = cardClone.querySelector(".idea-card");
      const mediaWrap = cardClone.querySelector(".idea-media-wrap") || card;
      const img = cardClone.querySelector(".idea-img");
      const title = cardClone.querySelector(".idea-title");
      const badge = cardClone.querySelector(".idea-badge");

      const displayTitle = this.cleanText(idea.title);
      const ideaThumb = idea.thumbnailUrl || deriveSafebooruThumbnailUrl(idea.previewUrl) || idea.previewUrl;
      this.applyProgressiveImg(img, [ideaThumb], [idea.previewUrl], {
        eager: idx < 5,
        onExhausted: (retryFn) => this.attachRetry(mediaWrap, retryFn)
      });
      img.alt = displayTitle;
      title.textContent = displayTitle;
      badge.textContent = idea.badge || "Idea for you";

      card.addEventListener("click", () => {
        if (typeof this.onTopicSelect === "function") {
          this.onTopicSelect(idea.query, idea.title);
        }
      });

      fragment.appendChild(cardClone);
    });

    grid.appendChild(fragment);
    return section;
  }

  buildFeaturedBoards(boards) {
    if (!this.boardTemplate || !Array.isArray(boards) || boards.length === 0) return null;
    const section = document.createElement("section");

    const header = document.createElement("div");
    header.className = "explore-section-header";

    const title = document.createElement("h2");
    title.className = "explore-section-title";
    title.textContent = "Visual Trends on Lotus";

    header.appendChild(title);
    section.appendChild(header);

    const grid = document.createElement("div");
    grid.className = "boards-grid";

    const boardsFragment = document.createDocumentFragment();

    boards.forEach((board, idx) => {
      const clone = this.boardTemplate.content.cloneNode(true);
      const card = clone.querySelector(".board-card");
      const collage = clone.querySelector(".board-collage") || card;
      const mainImg = clone.querySelector(".board-main-img");
      const sub1 = clone.querySelector(".board-sub-1");
      const sub2 = clone.querySelector(".board-sub-2");
      const bTitle = clone.querySelector(".board-title");
      const bAuthorName = clone.querySelector(".author-name");

      const previews = Array.isArray(board.previews) ? board.previews : [];
      const thumbs = Array.isArray(board.previewThumbnails) && board.previewThumbnails.length > 0
        ? board.previewThumbnails
        : previews.map((u) => deriveSafebooruThumbnailUrl(u) || u);

      const displayTitle = this.cleanText(board.title);
      const isTopBoard = idx < 4;
      const onBoardExhausted = (retryFn) => this.attachRetry(collage, retryFn);
      this.applyProgressiveImg(mainImg, [thumbs[0], thumbs[1], thumbs[2]], [previews[0], previews[1], previews[2]], { eager: isTopBoard, onExhausted: onBoardExhausted });
      mainImg.alt = displayTitle;

      this.applyProgressiveImg(sub1, [thumbs[1], thumbs[0], thumbs[2]], [previews[1], previews[0], previews[2]], { eager: isTopBoard, onExhausted: onBoardExhausted });
      sub1.alt = displayTitle;

      this.applyProgressiveImg(sub2, [thumbs[2], thumbs[0], thumbs[1]], [previews[2], previews[0], previews[1]], { eager: isTopBoard, onExhausted: onBoardExhausted });
      sub2.alt = displayTitle;

      bTitle.textContent = displayTitle;
      bAuthorName.textContent = `${board.author} `;

      card.addEventListener("click", () => {
        if (typeof this.onTopicSelect === "function") {
          this.onTopicSelect(board.tag, board.title);
        }
      });

      boardsFragment.appendChild(clone);
    });

    grid.appendChild(boardsFragment);
    section.appendChild(grid);
    return section;
  }

  buildPopularSection(item) {
    const clone = this.popularTemplate.content.cloneNode(true);
    const section = clone.querySelector("section");
    const titleText = clone.querySelector(".explore-popular-title");
    const shortcutBtn = clone.querySelector(".explore-search-shortcut");
    const row = clone.querySelector(".popular-row");

    const displayTitle = this.cleanText(item.title);
    titleText.textContent = displayTitle;
    shortcutBtn.title = `Explore ${displayTitle}`;
    shortcutBtn.setAttribute("aria-label", `Explore ${displayTitle}`);

    const thumbsFragment = document.createDocumentFragment();
    const seenThumbKeys = new Set();

    item.thumbnails.forEach((thumb) => {
      const src = typeof thumb === "string" ? thumb : (thumb ? thumb.url : "");
      const thumbSrc = typeof thumb === "object" && thumb && thumb.thumbnailUrl
        ? thumb.thumbnailUrl
        : (deriveSafebooruThumbnailUrl(src) || src);
      if (!src && !thumbSrc) return;
      const keySource = src || thumbSrc;
      const m = keySource.match(/([a-f0-9]{32})/i);
      const thumbKey = m ? m[1].toLowerCase() : keySource.split("/").pop().toLowerCase();
      if (seenThumbKeys.has(thumbKey)) return;
      seenThumbKeys.add(thumbKey);

      const thumbClone = this.thumbTemplate.content.cloneNode(true);
      const wrapper = thumbClone.querySelector(".popular-thumb-wrapper");
      const img = thumbClone.querySelector(".popular-thumb");

      const w = typeof thumb === "object" ? Number(thumb.width) : 0;
      const h = typeof thumb === "object" ? Number(thumb.height) : 0;

      img.width = w || 240;
      img.height = h || 320;
      img.alt = item.title;
      this.applyProgressiveImg(img, [thumbSrc], [src], {
        onExhausted: (retryFn) => this.attachRetry(wrapper, retryFn)
      });

      thumbsFragment.appendChild(thumbClone);
    });

    row.appendChild(thumbsFragment);

    section.addEventListener("click", () => {
      if (typeof this.onTopicSelect === "function") {
        this.onTopicSelect(item.query || item.tag, item.title);
      }
    });

    return section;
  }
}
