import { showToast } from "../../../shared/utils/ui.utils.js?v=6.10";
import { NetworkService } from "../../../core/services/network.service.js?v=6.33";

export class SavedListComponent {
  constructor(pinListComponent, savedService, loaderComponent, onExploreClick) {
    this.pinListComponent = pinListComponent;
    this.savedService = savedService;
    this.loaderComponent = loaderComponent;
    this.onExploreClick = onExploreClick;
    this.savedView = document.getElementById("saved-view");
    this.countBadge = document.getElementById("saved-count-badge");
    this.actionsGroup = document.getElementById("saved-actions-group");
    this.selectionGroup = document.getElementById("saved-selection-group");
    this.importBtn = document.getElementById("saved-import-btn");
    this.exportBtn = document.getElementById("saved-export-btn");
    this.selectBtn = document.getElementById("saved-select-btn");
    this.clearBtn = document.getElementById("saved-clear-btn");
    this.selectAllBtn = document.getElementById("saved-select-all-btn");
    this.selectAllLabel = document.getElementById("saved-select-all-label");
    this.deleteSelectedBtn = document.getElementById("saved-delete-selected-btn");
    this.deleteSelectedLabel = document.getElementById("saved-delete-selected-label");
    this.cancelSelectBtn = document.getElementById("saved-cancel-select-btn");
    this.fileInput = document.getElementById("saved-import-input");
    this.confirmDialog = document.getElementById("saved-confirm-dialog");
    this.confirmTitle = document.getElementById("saved-confirm-title");
    this.confirmDesc = document.getElementById("saved-confirm-desc");
    this.confirmCancelBtn = document.getElementById("saved-confirm-cancel");
    this.confirmAcceptBtn = document.getElementById("saved-confirm-accept");
    this.pageSize = NetworkService.getAdaptiveConfig().savedPageSize;
    this.allSavedPins = [];
    this.loadedOffset = 0;
    this.selectionMode = false;
    this.selectedIds = new Set();
    this.visibleCardIds = new Set();
    this.selectionObserver = null;
    this.confirmCallback = null;
    this.confirmHideTimer = null;
    this.initActions();
  }

  isSelectionMode() {
    return this.selectionMode;
  }

  initActions() {
    if (this.importBtn && this.fileInput) {
      this.importBtn.addEventListener("click", () => {
        this.fileInput.value = "";
        this.fileInput.click();
      });

      this.fileInput.addEventListener("change", (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;

        const fileName = String(file.name || "").toLowerCase();
        const fileType = String(file.type || "").toLowerCase();
        const allowedMimeTypes = new Set(["", "application/json", "text/json", "text/plain", "application/octet-stream"]);
        if (!fileName.endsWith(".json") || !allowedMimeTypes.has(fileType)) {
          showToast({
            title: "Invalid file type",
            subtitle: "Only .json Lotus collection files are allowed",
            type: "default",
            icon: "info",
            duration: 3000
          });
          return;
        }

        if (file.size > 5 * 1024 * 1024) {
          showToast({
            title: "File too large",
            subtitle: "Collection file exceeds the 5 MB limit",
            type: "default",
            icon: "info",
            duration: 3000
          });
          return;
        }

        const reader = new FileReader();
        reader.onload = (event) => {
          try {
            const rawText = event.target.result;
            const parsed = JSON.parse(rawText);
            const result = this.savedService.importPins(parsed);

            this.render();

            if (result.addedCount > 0) {
              const parts = [];
              if (result.duplicateCount > 0) {
                parts.push(`${result.duplicateCount} duplicate${result.duplicateCount > 1 ? "s" : ""}`);
              }
              if (result.invalidCount > 0) {
                parts.push(`${result.invalidCount} invalid`);
              }
              const skipMsg = parts.length > 0 ? `${parts.join(", ")} skipped` : "Saved to your collections";
              showToast({
                title: `Imported ${result.addedCount} pin${result.addedCount > 1 ? "s" : ""}!`,
                subtitle: skipMsg,
                type: "success",
                icon: "sparkle",
                duration: 2800
              });
              this.updateCount(result.totalCount, true);
            } else if (result.invalidCount > 0 && result.duplicateCount === 0) {
              showToast({
                title: "No valid pins found",
                subtitle: `${result.invalidCount} invalid entr${result.invalidCount > 1 ? "ies" : "y"} skipped`,
                type: "default",
                icon: "info",
                duration: 2600
              });
            } else if (result.duplicateCount > 0) {
              const invalidNote = result.invalidCount > 0 ? `, ${result.invalidCount} invalid` : "";
              showToast({
                title: "Collection already up to date",
                subtitle: `${result.duplicateCount} duplicate${result.duplicateCount > 1 ? "s" : ""}${invalidNote} skipped`,
                type: "default",
                icon: "info",
                duration: 2600
              });
            } else {
              showToast({
                title: "Nothing to import",
                subtitle: "The selected collection file is empty",
                type: "default",
                icon: "info",
                duration: 2600
              });
            }
          } catch (err) {
            showToast({
              title: "Import failed",
              subtitle: err.message || "Invalid JSON file",
              type: "default",
              icon: "info",
              duration: 3000
            });
          }
        };
        reader.onerror = () => {
          showToast({
            title: "File read error",
            subtitle: "Could not read the selected file",
            type: "default",
            icon: "info",
            duration: 2800
          });
        };
        reader.readAsText(file);
      });
    }

    if (this.exportBtn) {
      this.exportBtn.addEventListener("click", () => {
        const count = this.savedService.exportCollection();
        if (count === 0) {
          showToast({
            title: "Collection is empty",
            subtitle: "Save some pins before exporting",
            type: "default",
            icon: "info",
            duration: 2600
          });
          return;
        }
        showToast({
          title: `Exported ${count} pin${count > 1 ? "s" : ""}!`,
          subtitle: "JSON backup saved to your downloads",
          type: "success",
          icon: "download",
          duration: 2600
        });
      });
    }

    if (this.selectBtn) {
      this.selectBtn.addEventListener("click", () => {
        this.enterSelectionMode();
      });
    }

    if (this.clearBtn) {
      this.clearBtn.addEventListener("click", () => {
        this.handleClearAll();
      });
    }

    if (this.selectAllBtn) {
      this.selectAllBtn.addEventListener("click", () => {
        this.toggleSelectAll();
      });
    }

    if (this.deleteSelectedBtn) {
      this.deleteSelectedBtn.addEventListener("click", () => {
        this.handleDeleteSelected();
      });
    }

    if (this.cancelSelectBtn) {
      this.cancelSelectBtn.addEventListener("click", () => {
        this.exitSelectionMode();
      });
    }

    if (this.confirmCancelBtn) {
      this.confirmCancelBtn.addEventListener("click", () => {
        this.closeConfirmDialog();
      });
    }

    if (this.confirmAcceptBtn) {
      this.confirmAcceptBtn.addEventListener("click", () => {
        const cb = this.confirmCallback;
        this.closeConfirmDialog();
        if (typeof cb === "function") {
          cb();
        }
      });
    }

    if (this.confirmDialog) {
      this.confirmDialog.addEventListener("click", (e) => {
        if (e.target === this.confirmDialog) {
          this.closeConfirmDialog();
        }
      });
    }

    window.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (this.confirmDialog && !this.confirmDialog.classList.contains("d-none")) {
        this.closeConfirmDialog();
        return;
      }
      if (this.selectionMode) {
        this.exitSelectionMode();
      }
    });
  }

  openConfirmDialog({ title, description, confirmLabel, onConfirm }) {
    if (!this.confirmDialog) {
      if (typeof onConfirm === "function") {
        onConfirm();
      }
      return;
    }

    if (this.confirmHideTimer) {
      clearTimeout(this.confirmHideTimer);
      this.confirmHideTimer = null;
    }

    if (this.confirmTitle) {
      this.confirmTitle.textContent = title;
    }
    if (this.confirmDesc) {
      this.confirmDesc.textContent = description;
    }
    if (this.confirmAcceptBtn) {
      this.confirmAcceptBtn.textContent = confirmLabel || "Confirm";
    }

    this.confirmCallback = onConfirm;
    this.confirmDialog.classList.remove("d-none");
    void this.confirmDialog.offsetWidth;
    this.confirmDialog.classList.add("show");
  }

  closeConfirmDialog() {
    this.confirmCallback = null;
    if (!this.confirmDialog || this.confirmDialog.classList.contains("d-none")) return;
    if (this.confirmHideTimer) {
      clearTimeout(this.confirmHideTimer);
    }
    this.confirmDialog.classList.remove("show");
    this.confirmHideTimer = setTimeout(() => {
      this.confirmHideTimer = null;
      if (this.confirmDialog) {
        this.confirmDialog.classList.add("d-none");
      }
    }, 210);
  }

  updateActionVisibility(count) {
    const hasPins = count > 0;
    if (this.selectBtn) {
      this.selectBtn.classList.toggle("d-none", !hasPins);
    }
    if (this.clearBtn) {
      this.clearBtn.classList.toggle("d-none", !hasPins);
    }
  }

  isCardInViewport(card) {
    if (!card || typeof card.getBoundingClientRect !== "function") return true;
    const rect = card.getBoundingClientRect();
    const vh = window.innerHeight || document.documentElement.clientHeight || 800;
    return rect.bottom >= -120 && rect.top <= vh + 120;
  }

  disconnectSelectionObserver() {
    if (this.selectionObserver) {
      this.selectionObserver.disconnect();
      this.selectionObserver = null;
    }
    this.visibleCardIds.clear();
  }

  observeSelectionCards() {
    if (!this.selectionMode || !("IntersectionObserver" in window)) return;
    const container = this.pinListComponent && this.pinListComponent.container;
    if (!container) return;

    if (!this.selectionObserver) {
      this.selectionObserver = new IntersectionObserver(
        (entries) => {
          if (!this.selectionMode) return;
          for (const entry of entries) {
            const card = entry.target;
            const id = card && card.dataset ? String(card.dataset.id || "") : "";
            if (!id) continue;
            if (entry.isIntersecting) {
              this.visibleCardIds.add(id);
            } else {
              this.visibleCardIds.delete(id);
            }
            this.applyCardSelectionState(card, this.selectedIds.has(id), entry.isIntersecting, false);
          }
        },
        { rootMargin: "120px 0px" }
      );
    }

    const cards = container.querySelectorAll(".pin-card");
    for (const card of cards) {
      this.selectionObserver.observe(card);
    }
  }

  applyCardSelectionState(card, isSelected, isVisible, forceRestart = false) {
    if (!card) return;
    card.classList.toggle("is-selected", Boolean(isSelected));
    const mediaWrap = card.querySelector(".pin-media-wrapper");
    if (!mediaWrap) return;

    const shouldAnimate = Boolean(this.selectionMode && isSelected && isVisible);
    if (shouldAnimate) {
      if (forceRestart && !mediaWrap.classList.contains("lotus-orbit-border")) {
        void mediaWrap.offsetWidth;
      }
      mediaWrap.classList.add("lotus-orbit-border");
    } else {
      mediaWrap.classList.remove("lotus-orbit-border");
    }
  }

  enterSelectionMode() {
    if (this.allSavedPins.length === 0) return;
    this.selectionMode = true;
    this.selectedIds.clear();
    if (this.savedView) {
      this.savedView.classList.add("selection-mode");
    }
    if (this.actionsGroup) {
      this.actionsGroup.classList.add("d-none");
    }
    if (this.selectionGroup) {
      this.selectionGroup.classList.remove("d-none");
    }
    this.observeSelectionCards();
    this.syncRenderedSelection();
    this.updateSelectionUI();
  }

  exitSelectionMode() {
    this.closeConfirmDialog();
    this.disconnectSelectionObserver();
    this.selectionMode = false;
    this.selectedIds.clear();
    if (this.savedView) {
      this.savedView.classList.remove("selection-mode");
    }
    if (this.selectionGroup) {
      this.selectionGroup.classList.add("d-none");
    }
    if (this.actionsGroup) {
      this.actionsGroup.classList.remove("d-none");
    }
    this.syncRenderedSelection();
    this.updateCount(this.allSavedPins.length);
  }

  togglePinSelection(pinId) {
    if (!this.selectionMode || !pinId) return;
    const key = String(pinId);
    const willSelect = !this.selectedIds.has(key);
    if (willSelect) {
      this.selectedIds.add(key);
    } else {
      this.selectedIds.delete(key);
    }

    const container = this.pinListComponent && this.pinListComponent.container;
    if (container) {
      const escapedId = (typeof CSS !== "undefined" && typeof CSS.escape === "function")
        ? CSS.escape(key)
        : key.replace(/["\\]/g, "\\$&");
      const card = container.querySelector(`.pin-card[data-id="${escapedId}"]`);
      if (card) {
        const isVisible = this.isCardInViewport(card);
        if (isVisible) {
          this.visibleCardIds.add(key);
        }
        this.applyCardSelectionState(card, willSelect, isVisible, true);
      }
    }
    this.updateSelectionUI();
  }

  toggleSelectAll() {
    if (!this.selectionMode || this.allSavedPins.length === 0) return;
    const allSelected = this.selectedIds.size === this.allSavedPins.length;
    if (allSelected) {
      this.selectedIds.clear();
    } else {
      for (const pin of this.allSavedPins) {
        if (pin && pin.id) {
          this.selectedIds.add(String(pin.id));
        }
      }
    }
    this.syncRenderedSelection();
    this.updateSelectionUI();
  }

  syncRenderedSelection() {
    const container = this.pinListComponent && this.pinListComponent.container;
    if (!container) return;
    const cards = container.querySelectorAll(".pin-card");
    const hasObserver = "IntersectionObserver" in window;
    for (const card of cards) {
      const id = card.dataset ? String(card.dataset.id || "") : "";
      const selected = this.selectionMode && this.selectedIds.has(id);
      const visible = !hasObserver || this.visibleCardIds.has(id) || this.isCardInViewport(card);
      if (visible && id && this.selectionMode) {
        this.visibleCardIds.add(id);
      }
      this.applyCardSelectionState(card, selected, visible, false);
    }
  }

  updateSelectionUI() {
    const selectedCount = this.selectedIds.size;
    const totalCount = this.allSavedPins.length;

    if (this.countBadge) {
      this.countBadge.textContent = `${selectedCount} selected`;
    }

    if (this.selectAllLabel) {
      this.selectAllLabel.textContent = selectedCount > 0 && selectedCount === totalCount
        ? "Deselect all"
        : "Select all";
    }

    if (this.deleteSelectedBtn) {
      this.deleteSelectedBtn.disabled = selectedCount === 0;
    }

    if (this.deleteSelectedLabel) {
      this.deleteSelectedLabel.textContent = selectedCount > 0 ? `Delete (${selectedCount})` : "Delete";
    }
  }

  handleDeleteSelected() {
    const count = this.selectedIds.size;
    if (count === 0) return;
    const idsToRemove = Array.from(this.selectedIds);
    this.openConfirmDialog({
      title: `Remove ${count} selected pin${count === 1 ? "" : "s"}?`,
      description: count === 1
        ? "This illustration will be removed from your local collection."
        : "The selected illustrations will be removed from your local collection.",
      confirmLabel: `Remove (${count})`,
      onConfirm: () => {
        const result = this.savedService.removePins(idsToRemove);
        this.exitSelectionMode();
        this.render();
        this.updateCount(result.remainingCount, true);
        if (result.removedCount > 0) {
          showToast({
            title: `Removed ${result.removedCount} pin${result.removedCount === 1 ? "" : "s"}`,
            subtitle: result.remainingCount === 0 ? "Your collection is now clean" : `${result.remainingCount} remaining in collections`,
            type: "success",
            icon: "check",
            duration: 2800
          });
        }
      }
    });
  }

  handleClearAll() {
    const total = this.allSavedPins.length;
    if (total === 0) return;
    this.openConfirmDialog({
      title: "Clear entire collection?",
      description: `This will remove all ${total} saved pin${total === 1 ? "" : "s"} from this browser. Export a backup first if you want to keep them.`,
      confirmLabel: "Clear All",
      onConfirm: () => {
        const result = this.savedService.clearAll();
        this.exitSelectionMode();
        this.render();
        this.updateCount(0, true);
        if (result.removedCount > 0) {
          showToast({
            title: "Collection cleared",
            subtitle: `Removed ${result.removedCount} pin${result.removedCount === 1 ? "" : "s"}`,
            type: "success",
            icon: "check",
            duration: 2800
          });
        }
      }
    });
  }

  updateCount(count, animate = false) {
    this.updateActionVisibility(count);
    if (this.selectionMode) {
      this.updateSelectionUI();
      return;
    }
    if (this.countBadge) {
      this.countBadge.textContent = `${count} Pin${count === 1 ? "" : "s"}`;
      if (animate) {
        this.countBadge.classList.remove("pop");
        void this.countBadge.offsetWidth;
        this.countBadge.classList.add("pop");
        setTimeout(() => this.countBadge.classList.remove("pop"), 360);
      }
    }
  }

  render() {
    if (this.selectionMode) {
      this.exitSelectionMode();
    }
    this.pageSize = NetworkService.getAdaptiveConfig().savedPageSize;
    this.pinListComponent.clear();
    this.allSavedPins = this.savedService.getSavedPins();
    this.loadedOffset = 0;
    this.updateCount(this.allSavedPins.length);

    if (this.allSavedPins.length === 0) {
      this.loaderComponent.hide();
      this.renderSavedEmpty();
      return;
    }

    this.loaderComponent.hideEmpty();
    this.loaderComponent.hide();
    const initialBatch = this.allSavedPins.slice(0, this.pageSize);
    this.loadedOffset = initialBatch.length;
    this.pinListComponent.renderPins(initialBatch);
  }

  loadMoreSavedPins() {
    const total = this.allSavedPins.length;
    if (this.loadedOffset >= total) return;

    const nextBatch = this.allSavedPins.slice(this.loadedOffset, this.loadedOffset + this.pageSize);
    if (nextBatch.length > 0) {
      this.loadedOffset += nextBatch.length;
      this.pinListComponent.renderPins(nextBatch);
      if (this.selectionMode) {
        this.observeSelectionCards();
        this.syncRenderedSelection();
      }
    }
  }

  removePin(pinId) {
    if (!pinId) return;
    this.selectedIds.delete(String(pinId));
    const removedIdx = this.allSavedPins.findIndex((p) => p.id === pinId);
    if (removedIdx >= 0) {
      this.allSavedPins.splice(removedIdx, 1);
      if (removedIdx < this.loadedOffset) {
        this.loadedOffset = Math.max(0, this.loadedOffset - 1);
      }
    }
    this.pinListComponent.removePin(pinId, { reflow: true });
    if (this.allSavedPins.length === 0 && this.selectionMode) {
      this.exitSelectionMode();
    }
    this.updateCount(this.allSavedPins.length);
    if (this.pinListComponent.renderedPins.length === 0) {
      if (this.allSavedPins.length > 0) {
        const nextBatch = this.allSavedPins.slice(0, this.pageSize);
        this.loadedOffset = nextBatch.length;
        this.pinListComponent.renderPins(nextBatch);
        if (this.selectionMode) {
          this.syncRenderedSelection();
        }
      } else {
        this.loadedOffset = 0;
        this.renderSavedEmpty();
      }
    }
  }

  renderSavedEmpty() {
    const container = this.pinListComponent.container;
    container.textContent = "";

    const wrap = document.createElement("div");
    wrap.className = "empty-state visible w-full";

    const template = document.getElementById("empty-state-template");
    if (template && template.content) {
      const fragment = template.content.cloneNode(true);
      const titleEl = fragment.querySelector(".empty-title");
      const descEl = fragment.querySelector(".empty-desc");
      if (titleEl) {
        titleEl.textContent = "No saved pins yet";
      }
      if (descEl) {
        descEl.textContent = "Start collecting art while exploring, or import an existing collection file.";
      }
      wrap.appendChild(fragment);
    } else {
      const emblem = document.createElement("div");
      emblem.className = "empty-emblem lotus-radar-ring";
      emblem.setAttribute("aria-hidden", "true");

      const img = document.createElement("img");
      img.className = "empty-emblem-img";
      img.src = "./docs/assets/lotus-logo.png";
      img.alt = "";
      img.width = 48;
      img.height = 35;
      img.loading = "lazy";
      img.decoding = "async";
      emblem.appendChild(img);

      const title = document.createElement("h2");
      title.className = "empty-title";
      title.textContent = "No saved pins yet";

      const desc = document.createElement("p");
      desc.className = "empty-desc";
      desc.textContent = "Start collecting art while exploring, or import an existing collection file.";

      wrap.appendChild(emblem);
      wrap.appendChild(title);
      wrap.appendChild(desc);
    }

    const actionsWrap = document.createElement("div");
    actionsWrap.className = "saved-empty-actions";

    const exploreBtn = document.createElement("button");
    exploreBtn.type = "button";
    exploreBtn.className = "btn-primary";
    exploreBtn.textContent = "Explore Art";
    exploreBtn.addEventListener("click", () => {
      if (typeof this.onExploreClick === "function") {
        this.onExploreClick();
      }
    });

    const emptyImportBtn = document.createElement("button");
    emptyImportBtn.type = "button";
    emptyImportBtn.className = "saved-action-btn";

    const btnText = document.createElement("span");
    btnText.textContent = "Import Collection";
    emptyImportBtn.appendChild(btnText);

    emptyImportBtn.addEventListener("click", () => {
      if (this.fileInput) {
        this.fileInput.value = "";
        this.fileInput.click();
      }
    });

    actionsWrap.appendChild(exploreBtn);
    actionsWrap.appendChild(emptyImportBtn);

    wrap.appendChild(actionsWrap);

    container.appendChild(wrap);
  }
}
