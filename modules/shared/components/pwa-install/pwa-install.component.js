import { showToast } from "../../utils/ui.utils.js?v=6.10";

const PROMPT_STORAGE_KEY = "lotus_pwa_prompted_at";
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const BANNER_AUTO_HIDE_MS = 12000;

export class PwaInstallComponent {
  constructor() {
    this.deferredPrompt = null;
    this.showTimer = null;
    this.hideTimer = null;
    this.removeTimer = null;
    this.bannerEl = null;
    this.isPrompting = false;
    this.isIos = this.detectIos();
    this.init();
  }

  isStandalone() {
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      window.matchMedia("(display-mode: fullscreen)").matches ||
      window.matchMedia("(display-mode: minimal-ui)").matches ||
      window.matchMedia("(display-mode: window-controls-overlay)").matches ||
      window.navigator.standalone === true
    );
  }

  detectIos() {
    const ua = window.navigator.userAgent || "";
    const isLegacyIos = /iPad|iPhone|iPod/.test(ua);
    const isIpadOs = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
    return isLegacyIos || isIpadOs;
  }

  wasPromptedToday() {
    try {
      const raw = localStorage.getItem(PROMPT_STORAGE_KEY);
      if (!raw) return false;
      const ts = Number(raw);
      return Number.isFinite(ts) && Date.now() - ts < ONE_DAY_MS;
    } catch {
      return false;
    }
  }

  markPromptedToday() {
    try {
      localStorage.setItem(PROMPT_STORAGE_KEY, String(Date.now()));
    } catch {}
  }

  clearTimers() {
    if (this.showTimer) {
      clearTimeout(this.showTimer);
      this.showTimer = null;
    }
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    if (this.removeTimer) {
      clearTimeout(this.removeTimer);
      this.removeTimer = null;
    }
  }

  handlePromptReady(promptEvent) {
    if (!promptEvent || this.isStandalone() || window.__lotusAppInstalled) return;
    if (this.deferredPrompt === promptEvent && (this.showTimer || this.bannerEl)) return;
    this.deferredPrompt = promptEvent;
    if (!this.wasPromptedToday()) {
      this.scheduleDailyBanner();
    }
  }

  init() {
    if (this.isStandalone() || window.__lotusAppInstalled) return;

    if (!window.__lotusPwaBootstrapReady) {
      window.addEventListener("beforeinstallprompt", (event) => {
        event.preventDefault();
        window.__lotusDeferredPrompt = event;
        this.handlePromptReady(event);
      });
    }

    window.addEventListener("lotus:pwa-prompt-ready", () => {
      this.handlePromptReady(window.__lotusDeferredPrompt);
    });

    window.addEventListener("appinstalled", () => {
      this.deferredPrompt = null;
      window.__lotusDeferredPrompt = null;
      window.__lotusAppInstalled = true;
      this.dismissBanner(true);
      showToast({
        title: "Lotus installed!",
        subtitle: "Open it anytime from your home screen",
        type: "success",
        icon: "sparkle",
        duration: 3000
      });
    });

    if (window.__lotusDeferredPrompt) {
      this.handlePromptReady(window.__lotusDeferredPrompt);
      return;
    }

    if (this.isIos && window.isSecureContext && !this.wasPromptedToday()) {
      this.scheduleDailyBanner();
    }
  }

  scheduleDailyBanner() {
    if (this.showTimer) {
      clearTimeout(this.showTimer);
    }
    this.showTimer = setTimeout(() => {
      this.showTimer = null;
      if (this.isStandalone() || window.__lotusAppInstalled) return;

      const activePrompt = this.deferredPrompt || window.__lotusDeferredPrompt;
      if (activePrompt) {
        this.deferredPrompt = activePrompt;
        this.markPromptedToday();
        this.showBanner({
          title: "Install Lotus",
          description: "Full-screen app with instant home screen access",
          showInstallButton: true
        });
      } else if (this.isIos) {
        this.markPromptedToday();
        this.showBanner({
          title: "Install Lotus",
          description: "Tap Share, then Add to Home Screen",
          showInstallButton: false
        });
      }
    }, 1200);
  }

  createBannerElement({ title, description, showInstallButton }) {
    const template = document.getElementById("pwa-install-banner-template");
    let banner = null;

    if (template && template.content) {
      const fragment = template.content.cloneNode(true);
      banner = fragment.querySelector(".pwa-install-banner");
    }

    if (!banner) {
      banner = document.createElement("aside");
      banner.className = "pwa-install-banner lotus-orbit-border";
      banner.setAttribute("role", "dialog");
      banner.setAttribute("aria-label", "Install Lotus");

      const iconBox = document.createElement("div");
      iconBox.className = "pwa-install-icon-box";
      iconBox.setAttribute("aria-hidden", "true");

      const img = document.createElement("img");
      img.className = "pwa-install-icon-img";
      img.src = "./docs/assets/lotus-logo.png";
      img.alt = "";
      img.width = 34;
      img.height = 25;
      img.decoding = "async";
      iconBox.appendChild(img);

      const textWrap = document.createElement("div");
      textWrap.className = "pwa-install-text";

      const titleEl = document.createElement("strong");
      titleEl.className = "pwa-install-title";

      const descEl = document.createElement("span");
      descEl.className = "pwa-install-desc";

      textWrap.appendChild(titleEl);
      textWrap.appendChild(descEl);

      const actionsWrap = document.createElement("div");
      actionsWrap.className = "pwa-install-actions";

      const ctaBtn = document.createElement("button");
      ctaBtn.type = "button";
      ctaBtn.className = "pwa-install-cta";
      ctaBtn.textContent = "Install";

      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "pwa-install-close";
      closeBtn.setAttribute("aria-label", "Dismiss install prompt");
      closeBtn.textContent = "×";

      actionsWrap.appendChild(ctaBtn);
      actionsWrap.appendChild(closeBtn);

      banner.appendChild(iconBox);
      banner.appendChild(textWrap);
      banner.appendChild(actionsWrap);
    }

    const titleEl = banner.querySelector(".pwa-install-title");
    const descEl = banner.querySelector(".pwa-install-desc");
    const ctaBtn = banner.querySelector(".pwa-install-cta");
    const closeBtn = banner.querySelector(".pwa-install-close");

    if (titleEl) {
      titleEl.textContent = title;
    }
    if (descEl) {
      descEl.textContent = description;
    }
    if (ctaBtn) {
      if (showInstallButton) {
        banner.classList.add("is-actionable");
        ctaBtn.classList.remove("d-none");
        ctaBtn.addEventListener("click", (event) => {
          event.stopPropagation();
          this.promptInstall();
        });
        banner.addEventListener("click", (event) => {
          if (closeBtn && closeBtn.contains(event.target)) return;
          this.promptInstall();
        });
      } else {
        banner.classList.remove("is-actionable");
        ctaBtn.classList.add("d-none");
      }
    }
    if (closeBtn) {
      closeBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        this.dismissBanner();
      });
    }

    return banner;
  }

  showBanner(options) {
    this.dismissBanner(true);

    const banner = this.createBannerElement(options);
    this.bannerEl = banner;
    document.body.appendChild(banner);

    void banner.offsetWidth;
    banner.classList.add("show");

    let remainingMs = BANNER_AUTO_HIDE_MS;
    let startedAt = Date.now();

    const scheduleAutoHide = (delay) => {
      if (this.hideTimer) {
        clearTimeout(this.hideTimer);
      }
      startedAt = Date.now();
      this.hideTimer = setTimeout(() => {
        this.hideTimer = null;
        this.dismissBanner();
      }, Math.max(200, delay));
    };

    const pauseAutoHide = () => {
      if (this.hideTimer) {
        clearTimeout(this.hideTimer);
        this.hideTimer = null;
        remainingMs = Math.max(500, remainingMs - (Date.now() - startedAt));
      }
    };

    banner.addEventListener("mouseenter", pauseAutoHide);
    banner.addEventListener("pointerdown", pauseAutoHide, { passive: true });
    banner.addEventListener("touchstart", pauseAutoHide, { passive: true });

    banner.addEventListener("mouseleave", () => {
      if (this.bannerEl === banner && banner.classList.contains("show") && !this.isPrompting) {
        scheduleAutoHide(remainingMs);
      }
    });

    scheduleAutoHide(remainingMs);
  }

  dismissBanner(immediate = false) {
    this.clearTimers();
    const banner = this.bannerEl;
    this.bannerEl = null;
    if (!banner) return;

    if (immediate) {
      banner.remove();
      return;
    }

    banner.classList.remove("show");
    this.removeTimer = setTimeout(() => {
      this.removeTimer = null;
      banner.remove();
    }, 260);
  }

  showManualInstallHint() {
    showToast({
      title: "Install Lotus",
      subtitle: "Open your browser menu and tap Install app",
      type: "default",
      icon: "info",
      duration: 4500
    });
  }

  promptInstall() {
    if (this.isPrompting) return;
    const promptEvent = this.deferredPrompt || window.__lotusDeferredPrompt;
    if (!promptEvent || typeof promptEvent.prompt !== "function") {
      this.dismissBanner();
      this.showManualInstallHint();
      return;
    }

    this.isPrompting = true;
    this.clearTimers();
    this.deferredPrompt = null;
    window.__lotusDeferredPrompt = null;

    let promptResult;
    try {
      promptResult = promptEvent.prompt();
    } catch {
      this.isPrompting = false;
      this.dismissBanner();
      this.showManualInstallHint();
      return;
    }

    if (this.bannerEl) {
      const ctaBtn = this.bannerEl.querySelector(".pwa-install-cta");
      if (ctaBtn) {
        ctaBtn.disabled = true;
      }
    }

    Promise.resolve(promptResult)
      .then((directChoice) => {
        if (directChoice && typeof directChoice.outcome === "string") {
          return directChoice;
        }
        return promptEvent.userChoice;
      })
      .then((choice) => {
        this.isPrompting = false;
        this.dismissBanner(true);
        if (!choice || !choice.outcome) {
          this.showManualInstallHint();
        }
      })
      .catch(() => {
        this.isPrompting = false;
        this.dismissBanner();
        this.showManualInstallHint();
      });
  }
}
