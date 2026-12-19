export class LoaderComponent {
  constructor() {
    this.indicator = document.getElementById("loading-indicator");
    this.emptyState = document.getElementById("empty-state");
    this.endIndicator = document.getElementById("end-indicator");
  }

  show() {
    this.indicator.classList.remove("d-none");
    this.emptyState.classList.remove("visible");
    this.endIndicator.classList.add("d-none");
  }

  hide() {
    this.indicator.classList.add("d-none");
  }

  ensureEmptyContent() {
    if (!this.emptyState || this.emptyState.childElementCount > 0) return;

    const template = document.getElementById("empty-state-template");
    if (template && template.content) {
      const fragment = template.content.cloneNode(true);
      const titleEl = fragment.querySelector(".empty-title");
      const descEl = fragment.querySelector(".empty-desc");
      if (titleEl) {
        titleEl.textContent = "No results found";
      }
      if (descEl) {
        descEl.textContent = "Try searching with different terms or selecting one of the suggested tags.";
      }
      this.emptyState.appendChild(fragment);
      return;
    }

    const fragment = document.createDocumentFragment();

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
    title.textContent = "No results found";

    const desc = document.createElement("p");
    desc.className = "empty-desc";
    desc.textContent = "Try searching with different terms or selecting one of the suggested tags.";

    fragment.appendChild(emblem);
    fragment.appendChild(title);
    fragment.appendChild(desc);
    this.emptyState.appendChild(fragment);
  }

  showEmpty() {
    this.hide();
    this.endIndicator.classList.add("d-none");
    this.ensureEmptyContent();
    this.emptyState.classList.add("visible");
  }

  hideEmpty() {
    this.emptyState.classList.remove("visible");
  }

  showEnd() {
    this.hide();
    this.emptyState.classList.remove("visible");
    this.endIndicator.classList.remove("d-none");
  }

  hideEnd() {
    this.endIndicator.classList.add("d-none");
  }
}
