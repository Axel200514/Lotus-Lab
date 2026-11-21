import { NetworkService, deriveSafebooruThumbnailUrl } from "../../../core/services/network.service.js?v=6.2";
import { canDirectLoadGridImage } from "../../../shared/utils/image-upgrade-queue.utils.js?v=6.2";

export class PinCardComponent {
  constructor(template) {
    this.template = template;
  }

  render(pin, isSaved, callbacks = {}, options = {}) {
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

    let sourceIndex = 0;
    let baseSettledNotified = false;
    let retryBtn = null;

    const notifyBaseSettled = () => {
      if (baseSettledNotified) return;
      baseSettledNotified = true;
      if (typeof options.onBaseSettled === "function") {
        options.onBaseSettled();
      }
    };

    const removeRetryBtn = () => {
      if (retryBtn && retryBtn.parentNode) {
        retryBtn.remove();
        retryBtn = null;
      }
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
        sourceIndex = 0;
        img.classList.remove("error", "loaded", "is-cached");
        if (mediaWrapper) {
          mediaWrapper.classList.remove("is-loaded");
        }
        removeRetryBtn();
        img.src = uniqueSources[0] || "";
      });
      mediaWrapper.appendChild(retryBtn);
    };

    const onImageLoaded = () => {
      notifyBaseSettled();
      removeRetryBtn();
      img.classList.remove("error");
      img.classList.add("loaded");
      if (mediaWrapper) {
        mediaWrapper.classList.add("is-loaded");
      }
    };

    img.addEventListener("load", onImageLoaded);

    img.addEventListener("error", () => {
      sourceIndex++;
      if (sourceIndex < uniqueSources.length) {
        img.src = uniqueSources[sourceIndex];
      } else {
        notifyBaseSettled();
        img.classList.add("loaded", "error");
        if (mediaWrapper) {
          mediaWrapper.classList.add("is-loaded");
        }
        showRetryBtn();
      }
    });

    img.src = uniqueSources[0] || "";

    if (img.complete && img.naturalWidth > 0) {
      img.classList.add("is-cached");
      onImageLoaded();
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
