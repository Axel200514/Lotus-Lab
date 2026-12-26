import { AppRouter } from "./app.routes.js?v=6.5";
import { APP_ROUTES, API_CONFIG } from "./app.config.js?v=6.40";
import { NavbarComponent } from "../modules/shared/components/navbar/navbar.component.js?v=6.5";
import { ModalComponent } from "../modules/shared/components/modal/modal.component.js?v=6.35";
import { LoaderComponent } from "../modules/shared/components/loader/loader.component.js?v=6.19";
import { PwaInstallComponent } from "../modules/shared/components/pwa-install/pwa-install.component.js?v=6.23";
import { PinService } from "../modules/pins/services/pin.service.js?v=6.33";
import { SavedService } from "../modules/saved/services/saved.service.js?v=6.33";
import { PinListComponent } from "../modules/pins/components/pin-list/pin-list.component.js?v=6.35";
import { SavedListComponent } from "../modules/saved/components/saved-list/saved-list.component.js?v=6.33";
import { SearchBarComponent } from "../modules/search/components/search-bar/search-bar.component.js?v=6.5";
import { TagFilterComponent } from "../modules/search/components/tag-filter/tag-filter.component.js?v=6.5";
import { ExploreMainComponent } from "../modules/explore/components/explore-main/explore-main.component.js?v=6.35";
import { ExploreService } from "../modules/explore/services/explore.service.js?v=6.33";
import { StorageUtils } from "../modules/shared/utils/storage.utils.js?v=6.24";
import { NetworkService } from "../modules/core/services/network.service.js?v=6.33";
import { showToast } from "../modules/shared/utils/ui.utils.js?v=6.10";
import { initSeasonTheme, isSeasonCommand, isSeasonCommandPrefix, isAltCommand, isAltCommandPrefix, isRevTerminal, triggerAltCommand, triggerTerminalEscape, hasSeasonOverride, enableSeasonOverride } from "../modules/core/services/season.service.js?v=6.40";

initSeasonTheme();

if ("scrollRestoration" in history) {
  history.scrollRestoration = "manual";
}
window.scrollTo(0, 0);

const FALLBACK_TAGS = [
  { label: "Genshin Impact", query: "genshin_impact" },
  { label: "Honkai Star Rail", query: "honkai:_star_rail" },
  { label: "Zenless Zone Zero", query: "zenless_zone_zero" },
  { label: "Undertale", query: "undertale" },
  { label: "Touhou", query: "touhou" },
  { label: "Deltarune", query: "deltarune" },
  { label: "Blue Archive", query: "blue_archive" },
  { label: "Umamusume", query: "umamusume" },
  { label: "Project Moon", query: "project_moon" },
  { label: "Fate", query: "fate_(series)" },
  { label: "Arknights", query: "arknights" },
  { label: "Hololive", query: "hololive" },
  { label: "Vocaloid", query: "vocaloid" },
  { label: "Frieren", query: "sousou_no_frieren" },
  { label: "Bocchi the Rock", query: "bocchi_the_rock!" },
  { label: "Chainsaw Man", query: "chainsaw_man" },
  { label: "Jujutsu Kaisen", query: "jujutsu_kaisen" },
  { label: "Evangelion", query: "neon_genesis_evangelion" },
  { label: "Madoka Magica", query: "mahou_shoujo_madoka_magica" },
  { label: "Cyberpunk", query: "cyberpunk" },
  { label: "Nier Automata", query: "nier:automata" },
  { label: "Persona", query: "persona_5" },
  { label: "Pokemon", query: "pokemon" },
  { label: "Zelda", query: "the_legend_of_zelda" },
  { label: "Elden Ring", query: "elden_ring" },
  { label: "Oshi no Ko", query: "oshi_no_ko" },
  { label: "Spy x Family", query: "spy_x_family" },
  { label: "Glitchtale", query: "glitchtale" },
  { label: "Pixel Art", query: "pixel_art" },
  { label: "Scenery", query: "scenery" },
  { label: "Wallpaper", query: "wallpaper" },
  { label: "Retro 90s", query: "90s_retro" }
];

class LotusApp {
  constructor() {
    this.pinService = new PinService();
    this.savedService = new SavedService();
    this.exploreService = new ExploreService();

    this.currentQuery = "";
    this.currentMode = "feed";
    this.currentPage = 1;
    this.isLoading = false;
    this.hasMore = true;
    this.fetchSeq = 0;
    this.exploreRenderSeq = 0;
    this.pinModalRequestSeq = 0;
    this.hasRenderedExplore = false;
    this.waitingForVisualGate = false;
    this.lastFetchCompletedAt = 0;
    this.visualGateCooldownTimer = null;

    this.gridContainer = document.getElementById("pins-grid");
    this.savedGridContainer = document.getElementById("saved-grid");
    this.savedView = document.getElementById("saved-view");
    this.exploreView = document.getElementById("explore-view");
    this.template = document.getElementById("pin-card-template");
    this.categoriesContainer = document.getElementById("categories-bar");
    this.searchInput = document.getElementById("search-input");
    this.searchClear = document.getElementById("search-clear");
    this.sentinel = document.getElementById("scroll-sentinel");
    this.exploreHeader = document.getElementById("explore-header");
    this.exploreBackBtn = document.getElementById("explore-back-btn");
    this.exploreTopicTitle = document.getElementById("explore-topic-title");
    this.ptrIndicator = document.getElementById("pull-to-refresh");
    this.ptrIcon = this.ptrIndicator ? this.ptrIndicator.querySelector(".ptr-icon") : null;
    NetworkService.init();

    this.feedScrollPosition = 0;
    this.feedPage = 1;
    this.feedHasMore = true;
    this.isFeedActive = false;
    this.lastViewHash = "";
    this.activeFetchController = null;
    this.recentSearchTimer = null;
    this.resizeTimer = null;
    this.hasUserInteractedWithTags = false;

    if (this.categoriesContainer) {
      const markTagInteraction = () => {
        this.hasUserInteractedWithTags = true;
      };
      this.categoriesContainer.addEventListener("pointerdown", markTagInteraction, { passive: true });
      this.categoriesContainer.addEventListener("wheel", markTagInteraction, { passive: true });
      this.categoriesContainer.addEventListener("touchstart", markTagInteraction, { passive: true });
    }

    this.loader = new LoaderComponent();
    this.pwaInstall = new PwaInstallComponent();

    this.modal = new ModalComponent(
      (tag) => this.handleTagSelection(tag),
      (pin) => {
        const wasSaved = this.savedService.isSaved(pin.id);
        const isSaved = this.savedService.toggleSave(pin);
        if (isSaved === wasSaved) {
          return isSaved;
        }
        if (!isSaved && this.currentMode === "saved") {
          this.savedList.removePin(pin.id);
        } else if (isSaved && this.currentMode === "saved") {
          this.savedList.render();
        }
        return isSaved;
      },
      (pin, page, limit, excludeIds, signal) => this.pinService.getRelatedPins(pin, page, limit, excludeIds, signal),
      {
        getFallbackHash: () => this.lastViewHash || "",
        onOpen: () => {
          this.setGridGifsPaused(true);
        },
        onClose: () => {
          this.pinModalRequestSeq += 1;
          this.pinService.resetActivePinRelatedSessions();
          this.setGridGifsPaused(false);
        }
      }
    );

    this.pinList = new PinListComponent(
      this.gridContainer,
      this.template,
      this.savedService,
      {
        shouldTrackFeedSeen: () => this.currentMode === "feed",
        onPinClick: (pin) => {
          this.pinModalRequestSeq += 1;
          const isSaved = this.savedService.isSaved(pin.id);
          this.modal.open(pin, isSaved);
        },
        onBatchVisualReady: () => this.handleBatchVisualReady()
      }
    );

    this.savedPinList = new PinListComponent(
      this.savedGridContainer,
      this.template,
      this.savedService,
      {
        deduplicateByArtworkKey: false,
        onPinClick: (pin) => {
          if (this.savedList && this.savedList.isSelectionMode()) {
            this.savedList.togglePinSelection(pin.id);
            return;
          }
          this.pinModalRequestSeq += 1;
          const isSaved = this.savedService.isSaved(pin.id);
          this.modal.open(pin, isSaved);
        }
      }
    );

    this.savedList = new SavedListComponent(
      this.savedPinList,
      this.savedService,
      this.loader,
      () => this.router.navigate(APP_ROUTES.explore)
    );

    this.exploreComponent = new ExploreMainComponent(
      this.exploreView,
      (tag, title) => this.router.navigate(`explore?topic=${encodeURIComponent(tag)}&title=${encodeURIComponent(title || tag)}`),
      this.exploreService,
      {
        onRenderStart: () => {
          if (this.currentMode === "explore") {
            this.loader.show();
          }
        },
        onRenderComplete: (rendered) => {
          if (this.currentMode === "explore") {
            this.hasRenderedExplore = Boolean(rendered);
            this.loader.hide();
            this.loader.hideEmpty();
          }
        }
      }
    );

    this.searchBar = new SearchBarComponent(
      this.searchInput,
      this.searchClear,
      (query, meta) => this.handleSearch(query, meta)
    );

    this.tagFilter = new TagFilterComponent(
      this.categoriesContainer,
      (tag) => {
        this.hasUserInteractedWithTags = true;
        if (tag) {
          StorageUtils.addRecentSearch(tag);
          this.exploreService.clearIdeasCache();
          this.router.navigate(`topic=${encodeURIComponent(tag)}`);
        } else {
          this.router.navigate(APP_ROUTES.home);
        }
      }
    );

    this.tagFilter.setTags(this.pinService.shuffle([...FALLBACK_TAGS]));
    const cachedExplore = this.exploreService.getStoredCache();
    if (cachedExplore) {
      this.populateDynamicTags(cachedExplore);
    } else {
      setTimeout(() => {
        if (!this.hasLoadedTrendingTags && !this.hasUserInteractedWithTags && this.currentMode !== "explore" && this.currentMode !== "topic" && this.currentMode !== "search") {
          this.loadDynamicTags();
        }
      }, 1800);
    }

    let homeTapCount = 0;
    let homeTapTimer = null;

    this.navbar = new NavbarComponent((route) => {
      this.closeModalIfOpen();

      if (route === APP_ROUTES.home || route === "") {
        const isAlreadyOnHome = (this.currentMode === "feed" || !this.currentMode) && (!window.location.hash || window.location.hash === "#" || window.location.hash === `#${APP_ROUTES.home}` || window.location.hash === "#/");
        if (isAlreadyOnHome) {
          homeTapCount += 1;
          this.navbar.triggerTapAnimation("");
          clearTimeout(homeTapTimer);
          homeTapTimer = setTimeout(() => {
            homeTapCount = 0;
          }, 1800);

          if (homeTapCount >= 4) {
            homeTapCount = 0;
            clearTimeout(homeTapTimer);
            this.navbar.setRefreshing("", true);
            if (this.ptrIndicator) {
              this.ptrIndicator.style.transition = "opacity 0.25s ease, transform 0.25s ease";
              this.ptrIndicator.style.opacity = "1";
              this.ptrIndicator.style.transform = "translate3d(-50%, 15px, 0)";
              this.ptrIndicator.classList.add("refreshing");
            }
            window.scrollTo({ top: 0, behavior: "smooth" });
            this.triggerFeedRefresh().finally(() => {
              this.navbar.setRefreshing("", false);
              setTimeout(() => {
                if (this.ptrIndicator) {
                  this.ptrIndicator.classList.remove("refreshing");
                  this.resetPullIndicator();
                }
              }, 400);
            });
            return;
          }

          window.scrollTo({ top: 0, behavior: "smooth" });
          return;
        }

        homeTapCount = 1;
        this.navbar.triggerTapAnimation("");
        clearTimeout(homeTapTimer);
        homeTapTimer = setTimeout(() => {
          homeTapCount = 0;
        }, 1800);
        this.router.navigate(route);
        return;
      }

      homeTapCount = 0;
      clearTimeout(homeTapTimer);
      this.router.navigate(route);
    });

    if (this.exploreBackBtn) {
      this.exploreBackBtn.addEventListener("click", () => {
        this.router.navigate(APP_ROUTES.explore);
      });
    }

    this.observer = null;
    this.scrollListenerBound = false;
    NetworkService.subscribe((cfg) => {
      this.setupSentinelObserverOnly();
      const cardComponents = [
        this.pinList && this.pinList.cardComponent,
        this.savedPinList && this.savedPinList.cardComponent
      ].filter(Boolean);
      const shouldFlush = Boolean(cfg && (cfg.isDataSaver || cfg.maxConcurrentUpgrades <= 0));
      for (const comp of cardComponents) {
        if (shouldFlush && typeof comp.flushUpgradeQueue === "function") {
          comp.flushUpgradeQueue();
        } else if (!shouldFlush) {
          if (typeof comp.retryVisibleUpgrades === "function") {
            comp.retryVisibleUpgrades();
          } else if (typeof comp.drainUpgradeQueue === "function") {
            comp.drainUpgradeQueue();
          }
        }
      }
    });
    this.initRouter();
    this.initIntersectionObserver();
    this.initPullToRefresh();
    window.addEventListener("resize", () => {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => {
        this.pinList.handleResize();
        this.savedPinList.handleResize();
        this.setupSentinelObserverOnly();
        if (this.modal && typeof this.modal.handleResize === "function") {
          this.modal.handleResize();
        }
      }, 180);
    });
  }

  setGridGifsPaused(paused) {
    const cardComponents = [
      this.pinList && this.pinList.cardComponent,
      this.savedPinList && this.savedPinList.cardComponent
    ].filter(Boolean);
    for (const comp of cardComponents) {
      if (typeof comp.setGifsPaused === "function") {
        comp.setGifsPaused(paused);
      }
    }
  }

  closeModalIfOpen() {
    if (this.modal && this.modal.isOpen) {
      if (typeof this.modal.closeForNavigation === "function") {
        this.modal.closeForNavigation();
      } else {
        this.modal.close();
      }
    }
  }

  cancelActivePinFetch() {
    this.fetchSeq += 1;
    if (this.activeFetchController) {
      this.activeFetchController.abort();
      this.activeFetchController = null;
    }
    this.isLoading = false;
    this.waitingForVisualGate = false;
    this.lastFetchCompletedAt = 0;
    if (this.visualGateCooldownTimer) {
      clearTimeout(this.visualGateCooldownTimer);
      this.visualGateCooldownTimer = null;
    }
  }

  initRouter() {
    this.router = new AppRouter({
      [APP_ROUTES.home]: () => this.showFeedView(),
      [APP_ROUTES.explore]: () => this.showExploreView(),
      [APP_ROUTES.saved]: () => this.showSavedView(),
      exploreTopic: (topic, title) => this.showExploreTopicView(topic, title),
      homeTopic: (topic) => this.showHomeTopicView(topic),
      search: (query) => this.showSearchView(query),
      pin: (pinId) => this.showPinModalById(pinId),
      default: () => this.showFeedView()
    });
  }

  setExploreViewVisible(isExplore) {
    this.exploreView.classList.toggle("d-none", !isExplore);
    if (this.savedView) this.savedView.classList.add("d-none");
    if (this.savedGridContainer) this.savedGridContainer.classList.add("d-none");
    this.gridContainer.classList.toggle("d-none", isExplore);
  }

  setSavedViewVisible(isSaved) {
    if (!isSaved && this.savedList && this.savedList.isSelectionMode()) {
      this.savedList.exitSelectionMode();
    }
    if (this.savedView) this.savedView.classList.toggle("d-none", !isSaved);
    if (this.savedGridContainer) this.savedGridContainer.classList.toggle("d-none", !isSaved);
    this.exploreView.classList.add("d-none");
    this.gridContainer.classList.toggle("d-none", isSaved);
  }

  async showPinModalById(pinId) {
    if (!pinId) return;
    if (this.modal && (this.modal.isForceClosing || Date.now() < (this.modal.suppressPinHashUntil || 0))) {
      return;
    }

    const normId = (val) => String(val || "").replace(/^sb_/, "").trim();
    const targetNormId = normId(pinId);

    if (!/^\d+$/.test(targetNormId)) {
      if (
        this.pinList.renderedPins.length === 0 &&
        !this.isFeedActive &&
        this.currentMode !== "saved" &&
        this.currentMode !== "explore"
      ) {
        this.showFeedView();
      }
      if (window.location.hash.startsWith("#pin=")) {
        const fallback = this.lastViewHash && !this.lastViewHash.startsWith("#pin=") ? this.lastViewHash : "";
        const targetUrl = fallback
          ? `${window.location.pathname}${window.location.search}${fallback}`
          : (window.location.pathname + window.location.search);
        history.replaceState(null, document.title, targetUrl);
      }
      showToast({
        title: "Pin not found",
        subtitle: "Could not load the requested illustration",
        type: "default",
        icon: "info"
      });
      return;
    }

    if (this.modal && this.modal.isOpen && this.modal.activePin && normId(this.modal.activePin.id) === targetNormId) {
      return;
    }

    if (
      this.pinList.renderedPins.length === 0 &&
      !this.isFeedActive &&
      this.currentMode !== "saved" &&
      this.currentMode !== "explore"
    ) {
      this.showFeedView();
    }

    const requestSeq = ++this.pinModalRequestSeq;

    const existing = this.pinList.renderedPins.find((p) => normId(p.id) === targetNormId)
      || (this.savedPinList && this.savedPinList.renderedPins.find((p) => normId(p.id) === targetNormId))
      || this.savedService.getSavedPins().find((p) => normId(p.id) === targetNormId);

    if (existing) {
      const isSaved = this.savedService.isSaved(existing.id);
      this.modal.open(existing, isSaved, false);
      return;
    }

    try {
      const pin = await this.pinService.getPinById(pinId);
      if (requestSeq !== this.pinModalRequestSeq) return;
      if (pin) {
        const isSaved = this.savedService.isSaved(pin.id);
        this.modal.open(pin, isSaved, false);
        return;
      }
    } catch {
      if (requestSeq !== this.pinModalRequestSeq) return;
    }

    if (window.location.hash.startsWith("#pin=")) {
      const fallback = this.lastViewHash && !this.lastViewHash.startsWith("#pin=") ? this.lastViewHash : "";
      const targetUrl = fallback
        ? `${window.location.pathname}${window.location.search}${fallback}`
        : (window.location.pathname + window.location.search);
      history.replaceState(null, document.title, targetUrl);
    }
    showToast({
      title: "Pin not found",
      subtitle: "Could not load the requested illustration",
      type: "default",
      icon: "info"
    });
  }

  getRemainingBatchCooldownMs() {
    if (!this.lastFetchCompletedAt) return 0;
    const cooldownMs = NetworkService.getAdaptiveConfig().batchCooldownMs || 300;
    return Math.max(0, cooldownMs - (Date.now() - this.lastFetchCompletedAt));
  }

  canTriggerNextBatch(isReset = false) {
    if (isReset) return true;
    if (this.isLoading || !this.hasMore) return false;
    if (this.modal && this.modal.isOpen) return false;
    if (this.getRemainingBatchCooldownMs() > 0) return false;
    if (this.pinList && typeof this.pinList.isBatchVisualReady === "function" && !this.pinList.isBatchVisualReady()) {
      return false;
    }
    return true;
  }

  scheduleVisualGateRecheck(delayMs) {
    if (this.visualGateCooldownTimer) {
      clearTimeout(this.visualGateCooldownTimer);
    }
    this.visualGateCooldownTimer = setTimeout(() => {
      this.visualGateCooldownTimer = null;
      this.handleBatchVisualReady();
    }, Math.max(50, delayMs));
  }

  requestMorePinsIfAllowed(isSilent = false) {
    const isInfiniteScrollable = this.currentMode === "feed" || this.currentMode === "topic" || this.currentMode === "search";
    if (!isInfiniteScrollable || !this.hasMore) return;
    if (this.modal && this.modal.isOpen) return;
    if (this.isLoading) {
      if (!isSilent) {
        this.loader.show();
      }
      return;
    }
    if (this.pinList && typeof this.pinList.isBatchVisualReady === "function" && !this.pinList.isBatchVisualReady()) {
      if (typeof this.pinList.promoteUnsettledCards === "function" && (!isSilent || NetworkService.getNetworkTier() === "fast")) {
        this.pinList.promoteUnsettledCards();
      }
      this.waitingForVisualGate = true;
      if (!isSilent) {
        this.loader.show();
      }
      return;
    }
    const remainingCooldown = this.getRemainingBatchCooldownMs();
    if (remainingCooldown > 0) {
      this.waitingForVisualGate = true;
      if (!isSilent) {
        this.loader.show();
      }
      this.scheduleVisualGateRecheck(remainingCooldown);
      return;
    }
    this.waitingForVisualGate = false;
    this.fetchMorePins(false, isSilent);
  }

  handleBatchVisualReady() {
    if (this.visualGateCooldownTimer) {
      clearTimeout(this.visualGateCooldownTimer);
      this.visualGateCooldownTimer = null;
    }
    if (!this.waitingForVisualGate) return;
    const isInfiniteScrollable = this.currentMode === "feed" || this.currentMode === "topic" || this.currentMode === "search";
    if (!isInfiniteScrollable || !this.hasMore || (this.modal && this.modal.isOpen)) {
      this.waitingForVisualGate = false;
      if (!this.isLoading) {
        this.loader.hide();
      }
      return;
    }
    const scrollRemaining = document.documentElement.scrollHeight - (window.scrollY + window.innerHeight);
    const threshold = NetworkService.getAdaptiveConfig().scrollRemainingThreshold;
    if (scrollRemaining < threshold) {
      const remainingCooldown = this.getRemainingBatchCooldownMs();
      if (remainingCooldown > 0) {
        this.scheduleVisualGateRecheck(remainingCooldown);
        return;
      }
      this.waitingForVisualGate = false;
      if (!this.isLoading) {
        this.fetchMorePins(false, scrollRemaining > 300);
      }
    } else {
      this.waitingForVisualGate = false;
      if (!this.isLoading) {
        this.loader.hide();
      }
    }
  }

  setupSentinelObserverOnly() {
    if (!("IntersectionObserver" in window) || !this.sentinel) return;
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    const rootMargin = NetworkService.getAdaptiveConfig().observerRootMargin;
    this.observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        const isInfiniteScrollable = this.currentMode === "feed" || this.currentMode === "topic" || this.currentMode === "search";
        if (entry.isIntersecting && isInfiniteScrollable) {
          const scrollRemaining = document.documentElement.scrollHeight - (window.scrollY + window.innerHeight);
          if (window.scrollY === 0 && this.pinList.renderedPins.length >= 12 && scrollRemaining > 80) {
            return;
          }
          this.requestMorePinsIfAllowed(scrollRemaining > 300);
        }
        if (entry.isIntersecting && this.currentMode === "saved") {
          if (this.modal && this.modal.isOpen) return;
          if (this.savedList) {
            this.savedList.loadMoreSavedPins();
          }
        }
      },
      {
        rootMargin
      }
    );
    this.observer.observe(this.sentinel);
  }

  initIntersectionObserver() {
    this.setupSentinelObserverOnly();

    if (this.scrollListenerBound) return;
    this.scrollListenerBound = true;

    let scrollTimeout = null;
    window.addEventListener(
      "scroll",
      () => {
        if (scrollTimeout) return;
        scrollTimeout = setTimeout(() => {
          scrollTimeout = null;
          if (this.modal && this.modal.isOpen) return;
          const isInfiniteScrollable = this.currentMode === "feed" || this.currentMode === "topic" || this.currentMode === "search";
          const scrollRemaining = document.documentElement.scrollHeight - (window.scrollY + window.innerHeight);
          const threshold = NetworkService.getAdaptiveConfig().scrollRemainingThreshold;
          if (isInfiniteScrollable && this.hasMore) {
            if (scrollRemaining < threshold) {
              this.requestMorePinsIfAllowed(scrollRemaining > 300);
            }
          }
          if (this.currentMode === "saved" && scrollRemaining < threshold) {
            if (this.savedList) {
              this.savedList.loadMoreSavedPins();
            }
          }
        }, 120);
      },
      { passive: true }
    );
  }

  initPullToRefresh() {
    if (!this.ptrIndicator) return;

    let startY = 0;
    let currentPull = 0;
    let isTracking = false;
    let isRefreshing = false;
    const threshold = 65;

    const onTouchStart = (e) => {
      if (window.scrollY > 5 || isRefreshing) return;
      if (this.modal && this.modal.isOpen) return;
      if (e.target && typeof e.target.closest === "function" && e.target.closest(".pwa-install-banner, .toast-notification, .nav-links")) {
        return;
      }
      if (!e.touches || e.touches.length !== 1) {
        isTracking = false;
        currentPull = 0;
        this.resetPullIndicator();
        return;
      }
      startY = e.touches[0].clientY;
      currentPull = 0;
      isTracking = true;
    };

    const onTouchMove = (e) => {
      if (!isTracking || isRefreshing) return;
      if (window.scrollY > 5 || !e.touches || e.touches.length !== 1) {
        isTracking = false;
        currentPull = 0;
        this.resetPullIndicator();
        return;
      }
      const clientY = e.touches[0].clientY;
      const diff = clientY - startY;
      if (diff > 0) {
        currentPull = Math.min(diff * 0.42, 85);
        const progress = Math.min(currentPull / threshold, 1);
        this.ptrIndicator.style.transition = "none";
        this.ptrIndicator.style.opacity = String(progress);
        this.ptrIndicator.style.transform = `translate3d(-50%, ${currentPull - 75}px, 0)`;
        if (this.ptrIcon) {
          this.ptrIcon.style.transform = `rotate(${progress * 280}deg)`;
        }
      } else {
        this.resetPullIndicator();
      }
    };

    const onTouchCancel = () => {
      if (!isTracking || isRefreshing) return;
      isTracking = false;
      currentPull = 0;
      this.resetPullIndicator();
    };

    const onTouchEnd = async () => {
      if (!isTracking || isRefreshing) return;
      isTracking = false;

      if (currentPull >= threshold) {
        isRefreshing = true;
        this.ptrIndicator.style.transition = "";
        this.ptrIndicator.classList.add("refreshing");
        try {
          await this.triggerFeedRefresh();
        } finally {
          setTimeout(() => {
            this.ptrIndicator.classList.remove("refreshing");
            this.resetPullIndicator();
            isRefreshing = false;
          }, 400);
        }
      } else {
        this.resetPullIndicator();
      }
    };

    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    window.addEventListener("touchcancel", onTouchCancel, { passive: true });
  }

  resetPullIndicator() {
    if (!this.ptrIndicator) return;
    this.ptrIndicator.style.transition = "opacity 0.25s ease, transform 0.25s ease";
    this.ptrIndicator.style.opacity = "0";
    this.ptrIndicator.style.transform = "translate3d(-50%, -75px, 0)";
    if (this.ptrIcon) {
      this.ptrIcon.style.transform = "rotate(0deg)";
    }
  }

  async triggerFeedRefresh() {
    if (this.currentMode === "explore") {
      this.hasRenderedExplore = false;
      this.exploreService.memoryCache = null;
      this.exploreService.memoryCacheTimestamp = 0;
      this.exploreService.ideasMemoryCache = null;
      this.exploreService.ideasMemoryTimestamp = 0;
      this.exploreService.pendingPromise = null;
      this.exploreService.pendingForcePromise = null;
      this.exploreService.pendingRefillPromise = null;
      const renderSeq = ++this.exploreRenderSeq;
      const rendered = await this.exploreComponent.render(true);
      if (renderSeq === this.exploreRenderSeq && this.currentMode === "explore") {
        this.hasRenderedExplore = Boolean(rendered);
        this.loader.hide();
        this.loader.hideEmpty();
      }
      return;
    }

    if (this.currentMode === "saved") {
      await new Promise((resolve) => setTimeout(resolve, 250));
      this.savedList.render();
      return;
    }

    if (this.currentMode === "topic") {
      this.waitingForVisualGate = false;
      this.lastFetchCompletedAt = 0;
      this.currentPage = 1;
      this.hasMore = true;
      this.pinService.clearTopicCache(this.currentQuery);
      await this.fetchMorePins(true);
      return;
    }

    if (this.currentMode === "search") {
      this.waitingForVisualGate = false;
      this.lastFetchCompletedAt = 0;
      this.currentPage = 1;
      this.hasMore = true;
      await this.fetchMorePins(true);
      return;
    }

    this.waitingForVisualGate = false;
    this.lastFetchCompletedAt = 0;
    this.feedScrollPosition = 0;
    this.feedPage = 1;
    this.feedHasMore = true;
    this.isFeedActive = true;
    this.pinService.resetSession();
    await this.fetchMorePins(true);
  }

  showFeedView() {
    this.pinModalRequestSeq += 1;
    this.closeModalIfOpen();
    this.lastViewHash = "";

    if (this.currentMode === "feed" && this.pinList.renderedPins.length > 0) {
      return;
    }

    this.cancelActivePinFetch();
    this.navbar.setActive(APP_ROUTES.home);
    this.categoriesContainer.classList.remove("d-none");
    if (this.exploreHeader) this.exploreHeader.classList.add("d-none");
    this.setSavedViewVisible(false);
    this.setExploreViewVisible(false);
    this.searchBar.setValue("");
    this.tagFilter.selectByTag("");

    if (this.isFeedActive && this.pinList.renderedPins.length > 0) {
      this.currentMode = "feed";
      this.currentQuery = "";
      this.currentPage = this.feedPage;
      this.hasMore = this.feedHasMore;
      this.loader.hide();
      this.loader.hideEmpty();
      if (!this.hasMore) {
        this.loader.showEnd();
      } else {
        this.loader.hideEnd();
      }
      requestAnimationFrame(() => {
        window.scrollTo({ top: this.feedScrollPosition, behavior: "instant" });
      });
      return;
    }

    this.currentMode = "feed";
    this.currentQuery = "";
    this.currentPage = 1;
    this.hasMore = true;
    this.isFeedActive = true;
    this.pinList.clear();
    this.loader.hideEnd();
    this.loader.hideEmpty();
    this.pinService.resetSession();
    this.fetchMorePins(true);
    window.scrollTo(0, 0);
  }

  showHomeTopicView(topic) {
    this.pinModalRequestSeq += 1;
    this.closeModalIfOpen();
    this.lastViewHash = `#topic=${encodeURIComponent(topic)}`;
    this.navbar.setActive(APP_ROUTES.home);
    this.categoriesContainer.classList.remove("d-none");
    if (this.exploreHeader) this.exploreHeader.classList.add("d-none");
    this.setSavedViewVisible(false);
    this.setExploreViewVisible(false);

    if (this.currentMode === "topic" && this.currentQuery === topic && this.pinList.renderedPins.length > 0) {
      this.tagFilter.selectByTag(topic);
      return;
    }

    this.cancelActivePinFetch();
    this.isFeedActive = false;
    this.currentQuery = topic;
    this.currentMode = "topic";
    this.currentPage = 1;
    this.hasMore = true;
    this.searchBar.setValue("");
    this.tagFilter.selectByTag(topic);
    this.pinList.clear();
    this.loader.hideEnd();
    this.loader.hideEmpty();
    this.fetchMorePins(true);
    window.scrollTo(0, 0);
  }

  showExploreTopicView(topic, title) {
    this.pinModalRequestSeq += 1;
    this.closeModalIfOpen();
    this.lastViewHash = `#explore?topic=${encodeURIComponent(topic)}&title=${encodeURIComponent(title || topic)}`;
    this.navbar.setActive(APP_ROUTES.explore);
    this.categoriesContainer.classList.add("d-none");
    if (this.exploreHeader) {
      this.exploreHeader.classList.remove("d-none");
      if (this.exploreTopicTitle) {
        this.exploreTopicTitle.textContent = title || topic;
      }
    }
    this.setSavedViewVisible(false);
    this.setExploreViewVisible(false);

    if (this.currentMode === "topic" && this.currentQuery === topic && this.pinList.renderedPins.length > 0) {
      this.tagFilter.selectByTag(topic);
      return;
    }

    this.cancelActivePinFetch();
    this.isFeedActive = false;
    this.currentQuery = topic;
    this.currentMode = "topic";
    this.currentPage = 1;
    this.hasMore = true;
    this.searchBar.setValue("");
    this.pinList.clear();
    this.loader.hideEnd();
    this.loader.hideEmpty();
    this.fetchMorePins(true);
    window.scrollTo(0, 0);
  }

  showSearchView(query) {
    this.pinModalRequestSeq += 1;
    this.closeModalIfOpen();
    this.lastViewHash = `#search=${encodeURIComponent(query)}`;
    this.navbar.setActive(APP_ROUTES.home);
    this.categoriesContainer.classList.remove("d-none");
    if (this.exploreHeader) this.exploreHeader.classList.add("d-none");
    this.setSavedViewVisible(false);
    this.setExploreViewVisible(false);

    if (this.currentMode === "search" && this.currentQuery === query && this.pinList.renderedPins.length > 0) {
      return;
    }

    this.cancelActivePinFetch();
    this.isFeedActive = false;
    this.currentQuery = query;
    this.currentMode = "search";
    this.currentPage = 1;
    this.hasMore = true;
    this.searchBar.setValue(query.replace(/_/g, " "));
    this.tagFilter.clearActive();
    this.pinList.clear();
    this.loader.hideEnd();
    this.loader.hideEmpty();
    this.fetchMorePins(true);
    window.scrollTo(0, 0);
  }

  async showExploreView() {
    this.pinModalRequestSeq += 1;
    this.closeModalIfOpen();
    this.lastViewHash = `#${APP_ROUTES.explore}`;
    if (this.searchBar && typeof this.searchBar.cancelPending === "function") {
      this.searchBar.cancelPending();
    }
    if (this.currentMode === "feed") {
      this.feedScrollPosition = window.scrollY;
      this.feedPage = this.currentPage;
      this.feedHasMore = this.hasMore;
    }
    this.cancelActivePinFetch();
    this.navbar.setActive(APP_ROUTES.explore);
    this.categoriesContainer.classList.add("d-none");
    if (this.exploreHeader) this.exploreHeader.classList.add("d-none");
    this.setSavedViewVisible(false);
    this.setExploreViewVisible(true);
    this.currentMode = "explore";
    this.hasMore = false;
    this.loader.hideEnd();
    this.loader.hideEmpty();
    window.scrollTo(0, 0);

    if (this.hasRenderedExplore && !this.exploreService.needsIdeasRefresh()) {
      this.exploreComponent.refreshRecentSearches();
      this.loader.hide();
      return;
    }

    const renderSeq = ++this.exploreRenderSeq;
    this.loader.show();
    const rendered = await this.exploreComponent.render();
    if (renderSeq !== this.exploreRenderSeq || this.currentMode !== "explore") {
      return;
    }
    this.hasRenderedExplore = Boolean(rendered);
    this.loader.hide();
    this.loader.hideEmpty();
  }

  showSavedView() {
    this.pinModalRequestSeq += 1;
    this.closeModalIfOpen();
    this.lastViewHash = `#${APP_ROUTES.saved}`;
    if (this.searchBar && typeof this.searchBar.cancelPending === "function") {
      this.searchBar.cancelPending();
    }
    if (this.currentMode === "feed") {
      this.feedScrollPosition = window.scrollY;
      this.feedPage = this.currentPage;
      this.feedHasMore = this.hasMore;
    }
    if (this.currentMode === "saved") {
      window.scrollTo(0, 0);
      return;
    }
    this.cancelActivePinFetch();
    this.navbar.setActive(APP_ROUTES.saved);
    this.categoriesContainer.classList.add("d-none");
    if (this.exploreHeader) this.exploreHeader.classList.add("d-none");
    this.setSavedViewVisible(true);
    this.currentMode = "saved";
    this.hasMore = false;
    this.loader.hide();
    this.loader.hideEnd();
    this.savedList.render();
    window.scrollTo(0, 0);
  }

  handleSearch(query, meta = { source: "submit" }) {
    clearTimeout(this.recentSearchTimer);
    const clean = (query || "").trim();
    const source = meta?.source || "submit";

    if (isRevTerminal()) {
      if (isSeasonCommand(clean) || isAltCommand(clean)) {
        this.searchBar.setValue("");
        this.searchBar.blur();
        triggerTerminalEscape();
      }
      return;
    }

    if (isAltCommand(clean)) {
      this.searchBar.setValue("");
      this.searchBar.blur();
      if (this.currentMode === "search" && isAltCommandPrefix(this.currentQuery)) {
        this.router.navigate(APP_ROUTES.home, { replace: true });
      }
      triggerAltCommand();
      return;
    }

    if (source === "debounce" && isAltCommandPrefix(clean)) {
      return;
    }

    if (!hasSeasonOverride()) {
      if (isSeasonCommand(clean)) {
        this.searchBar.setValue("");
        this.searchBar.blur();
        if (this.currentMode === "search" && isSeasonCommandPrefix(this.currentQuery)) {
          this.router.navigate(APP_ROUTES.home, { replace: true });
        }
        enableSeasonOverride();
        return;
      }

      if (source === "debounce" && isSeasonCommandPrefix(clean)) {
        return;
      }
    }

    if (!clean) {
      if (source === "debounce" && this.currentMode !== "search") {
        return;
      }
      this.router.navigate(APP_ROUTES.home, { replace: source === "debounce" });
      return;
    }

    if (source === "submit") {
      StorageUtils.addRecentSearch(clean);
      this.router.navigate(`search=${encodeURIComponent(clean)}`);
      return;
    }

    const shouldReplace = this.currentMode === "search";
    this.router.navigate(`search=${encodeURIComponent(clean)}`, { replace: shouldReplace });
    this.recentSearchTimer = setTimeout(() => {
      if (this.currentMode === "search" && this.currentQuery === clean && this.pinList.renderedPins.length > 0) {
        StorageUtils.addRecentSearch(clean);
      }
    }, 1500);
  }

  populateDynamicTags(data) {
    if (!data) return;
    const tags = [];
    const seen = new Set();

    const addTag = (title, query) => {
      if (!title || !query) return;
      const q = String(query).trim();
      const l = String(title).replace(/&#039;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"').trim();
      const keyQ = q.toLowerCase();
      const keyL = l.toLowerCase();
      if (!seen.has(keyQ) && !seen.has(keyL)) {
        seen.add(keyQ);
        seen.add(keyL);
        tags.push({ label: l, query: q });
      }
    };

    if (Array.isArray(data?.boards)) {
      data.boards.forEach((b) => addTag(b.title, b.tag));
    }
    if (Array.isArray(data?.popularSections)) {
      data.popularSections.forEach((s) => addTag(s.title, s.tag));
    }

    for (const fb of FALLBACK_TAGS) {
      addTag(fb.label, fb.query);
    }

    if (tags.length > 0) {
      const shuffled = this.pinService.shuffle(tags);
      this.tagFilter.setTags(shuffled);
      if (this.currentMode === "search") {
        this.tagFilter.clearActive();
      } else {
        const activeTag = this.currentMode === "topic" ? this.currentQuery : "";
        this.tagFilter.selectByTag(activeTag);
      }
      this.hasLoadedTrendingTags = true;
    }
  }

  async loadDynamicTags() {
    if (this.isLoadingDynamicTags || this.hasUserInteractedWithTags) return;
    this.isLoadingDynamicTags = true;
    try {
      const data = await this.exploreService.getExploreData(false, { allowClientRefill: false });
      if (
        !this.hasUserInteractedWithTags &&
        this.currentMode !== "topic" &&
        this.currentMode !== "explore" &&
        this.currentMode !== "search"
      ) {
        this.populateDynamicTags(data);
      }
    } catch {}
    finally {
      this.isLoadingDynamicTags = false;
    }
  }

  handleTagSelection(tag) {
    if (this.searchBar) {
      this.searchBar.blur();
    }
    this.closeModalIfOpen();
    const clean = (tag || "").trim();
    if (clean) {
      StorageUtils.addRecentSearch(clean);
    }
    this.router.navigate(`search=${encodeURIComponent(clean)}`);
  }

  async retryFetchReset(currentSeq, signal = null) {
    let retryResult = null;
    const limit = NetworkService.getAdaptiveConfig().feedLimit || API_CONFIG.defaultLimit;
    try {
      if (this.currentMode === "feed") {
        this.pinService.resetSession();
        retryResult = await this.pinService.getFeedPins(1, limit, signal);
      } else if (this.currentMode === "search") {
        retryResult = await this.pinService.searchPins(this.currentQuery, 1, limit, signal);
      } else if (this.currentMode === "topic") {
        retryResult = await this.pinService.getTopicPins(this.currentQuery, 1, limit, signal);
      }
    } catch {}

    if (currentSeq !== this.fetchSeq) return false;
    const retryPins = retryResult?.pins || [];
    if (retryPins.length > 0) {
      this.pinList.clear();
      this.loader.hideEmpty();
      this.pinList.renderPins(retryPins);
      this.currentPage = 2;
      this.hasMore = Boolean(retryResult?.hasNextPage);
      if (this.currentMode === "feed") {
        this.feedPage = 2;
        this.feedHasMore = this.hasMore;
      }
      if (!this.hasMore) {
        this.loader.showEnd();
      }
      return true;
    }
    return false;
  }

  async fetchMorePins(reset = false, isSilent = false) {
    if (this.isLoading && !reset) return;
    if (!this.hasMore && !reset) return;
    if (!reset && !this.canTriggerNextBatch(false)) return;

    if (reset) {
      this.waitingForVisualGate = false;
      this.lastFetchCompletedAt = 0;
      if (this.visualGateCooldownTimer) {
        clearTimeout(this.visualGateCooldownTimer);
        this.visualGateCooldownTimer = null;
      }
      if (this.activeFetchController) {
        this.activeFetchController.abort();
      }
    }
    this.activeFetchController = new AbortController();
    const signal = this.activeFetchController.signal;

    this.isLoading = true;
    const limit = NetworkService.getAdaptiveConfig().feedLimit || API_CONFIG.defaultLimit;
    if (!isSilent) {
      this.loader.show();
    }
    this.loader.hideEmpty();

    this.fetchSeq += 1;
    const currentSeq = this.fetchSeq;

    try {
      let result;
      if (this.currentMode === "topic") {
        result = await this.pinService.getTopicPins(
          this.currentQuery,
          this.currentPage,
          limit,
          signal
        );
      } else if (this.currentMode === "search") {
        result = await this.pinService.searchPins(
          this.currentQuery,
          this.currentPage,
          limit,
          signal
        );
      } else {
        result = await this.pinService.getFeedPins(
          this.currentPage,
          limit,
          signal
        );
      }

      if (currentSeq !== this.fetchSeq) return;

      const pins = result?.pins || [];
      this.hasMore = Boolean(result?.hasNextPage);

      if (reset && pins.length === 0) {
        if (this.currentMode !== "search") {
          const recovered = await this.retryFetchReset(currentSeq, signal);
          if (recovered || currentSeq !== this.fetchSeq) return;
        }
        if (this.pinList.renderedPins.length === 0) {
          this.loader.showEmpty();
        }
        this.hasMore = false;
        if (this.currentMode === "feed") {
          this.feedHasMore = false;
        }
        return;
      }

      if (reset) {
        this.pinList.clear();
      }
      this.loader.hideEmpty();
      this.pinList.renderPins(pins);
      this.currentPage += 1;

      if (this.currentMode === "feed") {
        this.feedPage = this.currentPage;
        this.feedHasMore = this.hasMore;
      }

      if (!this.hasMore) {
        this.loader.showEnd();
      } else if (pins.length > 0 && !(this.modal && this.modal.isOpen)) {
        requestAnimationFrame(() => {
          const isScrollable = this.currentMode === "feed" || this.currentMode === "topic" || this.currentMode === "search";
          if (!isScrollable || !this.hasMore || this.isLoading) return;
          if (window.scrollY !== 0 || this.pinList.renderedPins.length >= 24) return;
          const remaining = document.documentElement.scrollHeight - (window.scrollY + window.innerHeight);
          if (remaining < 80) {
            this.waitingForVisualGate = true;
            if (this.pinList.isBatchVisualReady()) {
              this.handleBatchVisualReady();
            }
          }
        });
      }
    } catch {
      if (currentSeq !== this.fetchSeq) return;
      if (reset) {
        const recovered = await this.retryFetchReset(currentSeq, signal);
        if (recovered || currentSeq !== this.fetchSeq) return;
        if (this.pinList.renderedPins.length === 0) {
          this.loader.showEmpty();
        }
      }
    } finally {
      if (currentSeq === this.fetchSeq) {
        this.activeFetchController = null;
        this.isLoading = false;
        this.lastFetchCompletedAt = Date.now();
        if (!this.waitingForVisualGate) {
          this.loader.hide();
        }
      }
    }
  }
}

new LotusApp();
