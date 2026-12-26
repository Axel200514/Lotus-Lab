const USE_LOCAL_PROXY = false;
const LOCAL_PORT = 8787;
const host = typeof window !== "undefined" && window.location.hostname ? window.location.hostname : "127.0.0.1";
const isLocalHost = /^(?:localhost|127\.0\.0\.1|::1|\[::1\]|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})$/i.test(host);
const useQueryLocalProxy = isLocalHost && typeof window !== "undefined" && /(?:^|[?&])localProxy=1(?:&|$)/.test(window.location.search || "");
const BASE_URL = (USE_LOCAL_PROXY || useQueryLocalProxy)
  ? `http://${host}:${LOCAL_PORT}`
  : "https://lotus-proxy.marcuslvl13.workers.dev";

export const ASSET_VERSION = "6.40";

export const API_CONFIG = {
  safebooruProxyEndpoint: `${BASE_URL}/api/safebooru`,
  downloadProxyEndpoint: `${BASE_URL}/api/download`,
  trendingEndpoint: `${BASE_URL}/api/trending`,
  timeoutMs: 9500,
  defaultLimit: 24
};

export const APP_ROUTES = {
  home: "",
  explore: "explore",
  saved: "saved"
};

export const SEASON_THEMES = {
  christmas: false,
  valentine: false,
  spring: false,
  summer: false,
  autumn: false,
  halloween: false
};

export const SEASON_SCHEDULE = [
  { season: "valentine", start: [2, 1], end: [2, 15] },
  { season: "spring", start: [3, 20], end: [4, 10] },
  { season: "summer", start: [6, 21], end: [7, 21] },
  { season: "autumn", start: [9, 22], end: [10, 15] },
  { season: "halloween", start: [10, 20], end: [11, 2] },
  { season: "christmas", start: [12, 1], end: [1, 7] }
];

export const SEASON_PREFS = {
  token: "SEASONS",
  altToken: "SURPRISE",
  specialDate: [4, 1],
  forceSpecial: false,
  storageKey: "lotus_season_pref",
  stateKey: "lotus_season_rev",
  ttlMs: 24 * 60 * 60 * 1000
};
