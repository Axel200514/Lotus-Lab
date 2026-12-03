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

    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("class", "empty-icon");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.5");

    const rect = document.createElementNS(svgNS, "rect");
    rect.setAttribute("x", "3");
    rect.setAttribute("y", "3");
    rect.setAttribute("width", "18");
    rect.setAttribute("height", "18");
    rect.setAttribute("rx", "2");
    rect.setAttribute("ry", "2");

    const circle = document.createElementNS(svgNS, "circle");
    circle.setAttribute("cx", "8.5");
    circle.setAttribute("cy", "8.5");
    circle.setAttribute("r", "1.5");

    const polyline = document.createElementNS(svgNS, "polyline");
    polyline.setAttribute("points", "21 15 16 10 5 21");

    svg.appendChild(rect);
    svg.appendChild(circle);
    svg.appendChild(polyline);

    const title = document.createElement("h2");
    title.className = "empty-title";
    title.textContent = "No results found";

    const desc = document.createElement("p");
    desc.className = "empty-desc";
    desc.textContent = "Try searching with different terms or selecting one of the suggested tags.";

    this.emptyState.appendChild(svg);
    this.emptyState.appendChild(title);
    this.emptyState.appendChild(desc);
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
