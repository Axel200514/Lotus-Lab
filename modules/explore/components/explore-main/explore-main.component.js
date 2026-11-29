import { ExploreService } from "../../services/explore.service.js?v=6.3";
import { StorageUtils } from "../../../shared/utils/storage.utils.js?v=6.3";
import { NetworkService, deriveSafebooruThumbnailUrl } from "../../../core/services/network.service.js?v=6.3";
import { ImageUpgradeQueue, canAutoUpgradeImage } from "../../../shared/utils/image-upgrade-queue.utils.js?v=6.3";

export class ExploreMainComponent {
  constructor(container, onTopicSelect, service = null) {
    this.container = container;
    this.onTopicSelect = onTopicSelect;
    this.service = service || new ExploreService();
    this.observers = new Set();
    this.upgradeTriggers = new Set();
    this.upgradeQueue = new ImageUpgradeQueue();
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
    imgEl.loading = "lazy";
    imgEl.decoding = "async";
    imgEl.referrerPolicy = "no-referrer";

    const uniqueFull = [...new Set((fullFallbacks || []).filter(Boolean))];
    const derivedThumbs = (thumbFallbacks || []).length > 0
      ? thumbFallbacks
      : uniqueFull.map((u) => deriveSafebooruThumbnailUrl(u) || u);
    const uniqueThumbs = [...new Set(derivedThumbs.filter(Boolean))];
    const initialSources = uniqueThumbs.length > 0 ? uniqueThumbs : uniqueFull;

    let idx = 0;
    let isBaseLoaded = false;
    let isIntersecting = false;
    let isQueued = false;
    let isUpgrading = false;
    let upgraded = false;
    let observer = null;
    let tryUpgrade = null;

    const cleanupObserver = () => {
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
          const hiRes = new Image();
          hiRes.referrerPolicy = "no-referrer";
          hiRes.onload = () => {
            isUpgrading = false;
            if (imgEl.isConnected) {
              upgraded = true;
              cleanupObserver();
              imgEl.src = upgradeCandidates[candIdx];
            }
            done();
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
      isBaseLoaded = true;
      if (upgraded || !hasDistinctUpgrade) {
        cleanupObserver();
        return;
      }
      if (isIntersecting && canAutoUpgrade()) {
        startUpgrade();
      }
    };

    imgEl.onerror = () => {
      idx += 1;
      if (idx < initialSources.length) {
        imgEl.src = initialSources[idx];
      } else {
        imgEl.onerror = null;
        cleanupObserver();
        if (typeof options.onExhausted === "function") {
          options.onExhausted();
        }
      }
    };

    imgEl.src = initialSources[0] || "";

    if (imgEl.complete && imgEl.naturalWidth > 0) {
      isBaseLoaded = true;
    }

    if (hasDistinctUpgrade && "IntersectionObserver" in window) {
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
              if (!isBaseLoaded && imgEl.loading === "lazy") {
                imgEl.loading = "eager";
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
    }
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
    wrapper.appendChild(fragment);
    this.container.textContent = "";
    this.container.appendChild(wrapper);
    return Array.isArray(boards) && boards.length > 0;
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

  buildIdeasForYouSection(ideas) {
    if (!this.ideasTemplate || !this.ideaCardTemplate) return null;
    const clone = this.ideasTemplate.content.cloneNode(true);
    const section = clone.querySelector(".explore-ideas-section");
    const grid = clone.querySelector(".ideas-grid");
    const fragment = document.createDocumentFragment();

    ideas.forEach((idea) => {
      const cardClone = this.ideaCardTemplate.content.cloneNode(true);
      const card = cardClone.querySelector(".idea-card");
      const img = cardClone.querySelector(".idea-img");
      const title = cardClone.querySelector(".idea-title");
      const badge = cardClone.querySelector(".idea-badge");

      const displayTitle = this.cleanText(idea.title);
      const ideaThumb = idea.thumbnailUrl || deriveSafebooruThumbnailUrl(idea.previewUrl) || idea.previewUrl;
      this.applyProgressiveImg(img, [ideaThumb], [idea.previewUrl]);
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

    boards.forEach((board) => {
      const clone = this.boardTemplate.content.cloneNode(true);
      const card = clone.querySelector(".board-card");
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
      this.applyProgressiveImg(mainImg, [thumbs[0], thumbs[1], thumbs[2]], [previews[0], previews[1], previews[2]]);
      mainImg.alt = displayTitle;

      this.applyProgressiveImg(sub1, [thumbs[1], thumbs[0], thumbs[2]], [previews[1], previews[0], previews[2]]);
      sub1.alt = displayTitle;

      this.applyProgressiveImg(sub2, [thumbs[2], thumbs[0], thumbs[1]], [previews[2], previews[0], previews[1]]);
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
        onExhausted: () => {
          if (wrapper && wrapper.parentNode) {
            wrapper.remove();
          }
        }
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
