import { APP_ROUTES } from "./app.config.js?v=6.3";

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export class AppRouter {
  constructor(routes = {}) {
    this.routes = routes;
    this.currentRoute = null;
    this.init();
  }

  init() {
    window.addEventListener("hashchange", () => this.handleHashChange());
    this.handleHashChange();
  }

  handleHashChange() {
    const rawHash = window.location.hash.replace(/^#\/?/, "");

    if (rawHash.startsWith("pin=")) {
      const pinId = safeDecode(rawHash.slice(4));
      this.currentRoute = "pin";
      if (typeof this.routes.pin === "function") {
        this.routes.pin(pinId);
      }
      return;
    }

    if (rawHash.startsWith("explore?") || rawHash.startsWith("explorar?")) {
      const qIndex = rawHash.indexOf("?");
      const params = new URLSearchParams(rawHash.slice(qIndex + 1));
      const topic = params.get("topic") || "";
      const title = params.get("title") || topic;
      this.currentRoute = "explore-topic";
      if (typeof this.routes.exploreTopic === "function") {
        this.routes.exploreTopic(topic, title);
      }
      return;
    }

    if (rawHash.startsWith("topic=")) {
      const topic = safeDecode(rawHash.slice(6));
      this.currentRoute = "home-topic";
      if (typeof this.routes.homeTopic === "function") {
        this.routes.homeTopic(topic);
      }
      return;
    }

    if (rawHash.startsWith("search=")) {
      const query = safeDecode(rawHash.slice(7));
      this.currentRoute = "search";
      if (typeof this.routes.search === "function") {
        this.routes.search(query);
      }
      return;
    }

    if (rawHash.startsWith("tag=")) {
      const tag = safeDecode(rawHash.slice(4));
      this.currentRoute = "search";
      if (typeof this.routes.search === "function") {
        this.routes.search(tag);
      }
      return;
    }

    const normalized = rawHash === "explorar" ? "explore" : rawHash === "guardados" ? "saved" : rawHash;
    const route = normalized || APP_ROUTES.home;
    this.currentRoute = route;

    if (typeof this.routes[route] === "function") {
      this.routes[route]();
    } else if (typeof this.routes[rawHash] === "function") {
      this.routes[rawHash]();
    } else if (typeof this.routes.default === "function") {
      this.routes.default(route);
    }
  }

  navigate(route, options = {}) {
    const { replace = false } = options;
    const targetHash = route ? `#${route}` : "";
    if (!route) {
      if (window.location.hash) {
        if (replace) {
          history.replaceState(null, "", window.location.pathname + window.location.search);
        } else {
          history.pushState(null, "", window.location.pathname + window.location.search);
        }
      }
      this.handleHashChange();
      return;
    }
    if (window.location.hash === targetHash) {
      this.handleHashChange();
    } else if (replace) {
      history.replaceState(null, "", `${window.location.pathname}${window.location.search}${targetHash}`);
      this.handleHashChange();
    } else {
      window.location.hash = targetHash;
    }
  }
}
