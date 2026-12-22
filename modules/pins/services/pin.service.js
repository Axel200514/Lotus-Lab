import { API_CONFIG } from "../../../app/app.config.js?v=6.5";
import { HttpService } from "../../core/services/http.service.js?v=6.33";
import { NetworkService } from "../../core/services/network.service.js?v=6.33";
import { PinModel } from "../../shared/models/pin.model.js?v=6.33";
import { StorageUtils, isCharacterTag, isArtworkDuplicate } from "../../shared/utils/storage.utils.js?v=6.24";

const MAX_CACHE_ENTRIES = 100;
const MAX_EXHAUSTED_TAG_ENTRIES = 200;
const MAX_RELATED_SEEN_ENTRIES = 120;
const SPANISH_WORDS_REGEX = /\b(?:paisaje|bosque|espada|gato|perro|chica|chico|mujer|hombre|noche|cielo|playa|flores|fuego|agua|hielo|nieve|oscuridad|estrella|ciudad|castillo|escuela|vestido|cabello|alas|demonio|bruja|caballero|guerrero|princesa|armadura|fondo|pantalla|dibujo|retrato|atardecer|montana|espacio|guitarra|sombrero)\b/i;

export class PinService {
  constructor() {
    this.cache = new Map();
    this.translationCache = new Map();
    this.tagResolutionCache = new Map();
    this.exhaustedTagPages = new Map();
    this.sessionSeenIds = new Set();
    this.sessionSeenArtworks = new Set();
    this.relatedSeenIds = new Set();
    this.relatedSeenArtworks = new Set();
    this.relatedTagCursors = new Map();
    this.pinRelatedTagStarts = new Map();
    this.resetSession();
  }

  getCache(key) {
    if (!this.cache.has(key)) return undefined;
    const val = this.cache.get(key);
    this.cache.delete(key);
    this.cache.set(key, val);
    return val;
  }

  setCache(key, value) {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(key, value);
  }

  resetSession() {
    this.sessionOffset = Math.floor(Math.random() * 1500) + 1;
    this.feedCursorPage = ((this.sessionOffset - 1) % 1000) + 1;
    this.feedBuffer = [];
    this.emergencyStep = 0;
    this.sessionSeenIds = StorageUtils.getFeedSeenIds();
    this.sessionSeenArtworks = new Set();
    this.sessionRecentFeedPins = [];
    this.relatedSeenIds = StorageUtils.getRelatedSeenIds();
    this.relatedSeenArtworks = new Set();
    this.relatedTagCursors.clear();
    this.pinRelatedTagStarts.clear();
    if (this.cache) {
      this.cache.clear();
    }
    if (this.exhaustedTagPages) {
      this.exhaustedTagPages.clear();
    }
  }

  resetActivePinRelatedSessions() {
    this.pinRelatedTagStarts.clear();
    for (const key of Array.from(this.cache.keys())) {
      if (key.startsWith("rel_")) this.cache.delete(key);
    }
  }

  resolveTagPage(pinId, cleanTag, modalPage, bind = false) {
    if (!pinId || !cleanTag) return modalPage;
    let pinMap = this.pinRelatedTagStarts.get(pinId);
    const existing = pinMap?.get(cleanTag);
    if (existing) return existing.startPage + Math.max(0, modalPage - existing.firstModalPage);
    let cursor = this.relatedTagCursors.get(cleanTag) || 1;
    const exhaustedMax = this.exhaustedTagPages.get(cleanTag);
    if (exhaustedMax === 0) return modalPage;
    if (typeof exhaustedMax === "number" && cursor > exhaustedMax) cursor = 1;
    if (!bind) return cursor;
    if (!pinMap) {
      if (this.pinRelatedTagStarts.size >= 40) {
        this.pinRelatedTagStarts.delete(this.pinRelatedTagStarts.keys().next().value);
      }
      pinMap = new Map();
      this.pinRelatedTagStarts.set(pinId, pinMap);
    }
    pinMap.set(cleanTag, { startPage: cursor, firstModalPage: modalPage });
    return cursor;
  }

  recordRelatedSeen(pins) {
    const ids = [];
    for (const item of pins) {
      if (!item?.id) continue;
      const idStr = String(item.id);
      this.relatedSeenIds.delete(idStr);
      this.relatedSeenIds.add(idStr);
      ids.push(idStr);
      if (item.artworkKey && !String(item.artworkKey).startsWith("sb_")) {
        this.relatedSeenArtworks.delete(item.artworkKey);
        this.relatedSeenArtworks.add(item.artworkKey);
      }
    }
    if (this.relatedSeenIds.size > MAX_RELATED_SEEN_ENTRIES) {
      this.relatedSeenIds = new Set(Array.from(this.relatedSeenIds).slice(-MAX_RELATED_SEEN_ENTRIES));
    }
    if (this.relatedSeenArtworks.size > MAX_RELATED_SEEN_ENTRIES) {
      this.relatedSeenArtworks = new Set(Array.from(this.relatedSeenArtworks).slice(-MAX_RELATED_SEEN_ENTRIES));
    }
    if (ids.length > 0) StorageUtils.addRelatedSeenIds(ids);
  }

  clearTopicCache(topic) {
    const cleanTopic = (topic || "").trim().toLowerCase();
    if (!cleanTopic || !this.cache) return;
    const prefix = `topic_${cleanTopic}_`;
    for (const key of Array.from(this.cache.keys())) {
      if (key.startsWith(prefix)) {
        this.cache.delete(key);
      }
    }
  }

  markTagExhausted(cleanTag, maxPage) {
    if (!cleanTag || typeof maxPage !== "number" || maxPage < 0) return;
    const prev = this.exhaustedTagPages.get(cleanTag);
    const next = typeof prev === "number" ? Math.min(prev, maxPage) : maxPage;
    if (this.exhaustedTagPages.has(cleanTag)) {
      this.exhaustedTagPages.delete(cleanTag);
    } else if (this.exhaustedTagPages.size >= MAX_EXHAUSTED_TAG_ENTRIES) {
      const oldestKey = this.exhaustedTagPages.keys().next().value;
      if (oldestKey !== undefined) {
        this.exhaustedTagPages.delete(oldestKey);
      }
    }
    this.exhaustedTagPages.set(cleanTag, next);
  }

  nextFeedPage() {
    if (!this.feedCursorPage || this.feedCursorPage < 1) {
      this.feedCursorPage = ((this.sessionOffset - 1) % 1000) + 1;
    }
    const page = this.feedCursorPage;
    this.feedCursorPage = (this.feedCursorPage % 1000) + 1;
    return page;
  }

  recycleSeenIfOverloaded() {
    if (this.sessionSeenIds.size > 600) {
      const keep = Array.from(this.sessionSeenIds).slice(-300);
      this.sessionSeenIds = new Set(keep);
    }
    if (this.sessionSeenArtworks.size > 600) {
      const keepArt = Array.from(this.sessionSeenArtworks).slice(-300);
      this.sessionSeenArtworks = new Set(keepArt);
    }
  }

  normalizeQuery(q) {
    const deCamel = (q || "")
      .replace(/([a-z0-9])([A-Z][a-z])/g, "$1 $2")
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
      .trim();
    const clean = deCamel.toLowerCase();
    if (!clean) return "";

    const xFixed = clean.replace(/\b([a-z0-9]+)\s+x\s+([a-z0-9]+)\b/gi, (m, g1, g2) => `${g1}_x_${g2}`);
    if (xFixed !== clean) {
      return xFixed.replace(/[\s-]+/g, "_");
    }

    if (/\(series\)$/i.test(clean) || /_series$/i.test(clean) || /\s+series$/i.test(clean)) {
      const base = clean.replace(/[\s_]*\(?series\)?$/i, "").trim().replace(/[\s-]+/g, "_");
      if (base) return `${base}_(series)`;
    }

    return clean.replace(/[\s-]+/g, "_");
  }

  toSingular(word) {
    if (!word) return "";
    if (word.endsWith("ies") && word.length > 4) return word.slice(0, -3) + "y";
    if (word.endsWith("es") && !word.endsWith("les") && word.length > 4) return word.slice(0, -2);
    if (word.endsWith("s") && !word.endsWith("ss") && word.length > 3) return word.slice(0, -1);
    return word;
  }

  async translateQuery(query) {
    const clean = (query || "").trim().toLowerCase();
    if (!clean) return "";

    if (this.translationCache.has(clean)) {
      return this.translationCache.get(clean);
    }

    try {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=es&tl=en&dt=t&q=${encodeURIComponent(clean)}`;
      const res = await HttpService.fetchWithTimeout(url, { timeoutMs: 2000, trackNetwork: false });

      if (res.ok) {
        const text = await res.text();
        const data = JSON.parse(text);
        if (data && data[0]) {
          const raw = data[0].map((s) => s[0]).join("").replace(/[.,/#!$%^&*;:{}=`~()]/g, "").trim().toLowerCase();
          if (raw) {
            this.translationCache.set(clean, raw);
            return raw;
          }
        }
      }
    } catch {}

    this.translationCache.set(clean, clean);
    return clean;
  }

  buildTagCandidates(translated) {
    const clean = (translated || "").trim().toLowerCase();
    if (!clean) return [];

    const candidates = new Set();
    const tokens = clean.split(/[\s_]+/).filter(Boolean);
    const underscored = tokens.join("_");
    const spaced = tokens.join(" ");

    candidates.add(underscored);
    if (spaced !== underscored) {
      candidates.add(spaced);
    }

    const singularTokens = tokens.map((t) => this.toSingular(t));
    const singularUnderscored = singularTokens.join("_");
    const singularSpaced = singularTokens.join(" ");

    if (singularUnderscored !== underscored) {
      candidates.add(singularUnderscored);
    }
    if (singularSpaced !== spaced && singularSpaced !== singularUnderscored) {
      candidates.add(singularSpaced);
    }

    const wildcard = tokens.map((t) => (t.endsWith("*") ? t : `${t}*`)).join(" ");
    candidates.add(wildcard);
    candidates.add(`${underscored}_(series)`);
    candidates.add(`${underscored}_(game)`);
    candidates.add(`${underscored}_(anime)`);

    if (tokens.length > 1) {
      for (const t of tokens) {
        if (t.length >= 3 && !["and", "the", "with", "for", "from"].includes(t)) {
          candidates.add(t);
        }
      }
    }

    return Array.from(candidates);
  }

  isSpanish(text) {
    const clean = (text || "").trim();
    if (!clean) return false;
    return /[áéíóúüñ¿¡]/i.test(clean) || SPANISH_WORDS_REGEX.test(clean);
  }

  async translateToRomaji(text) {
    try {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=ja&dt=t&dt=rm&q=${encodeURIComponent(text)}`;
      const res = await HttpService.fetchWithTimeout(url, { timeoutMs: 2000, trackNetwork: false });
      if (res.ok) {
        const data = await res.json();
        const romaji = data[0]?.find((item) => item && item[2])?.[2] || "";
        return romaji.toLowerCase().replace(/[^\w\s]/g, " ").trim();
      }
    } catch {}
    return "";
  }

  extractSignificantTokens(query) {
    return (query || "")
      .toLowerCase()
      .replace(/[^\w\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 2);
  }

  buildSearchCandidates(raw) {
    const clean = (raw || "").trim().toLowerCase();
    const candidates = new Set();

    const normalized = this.normalizeQuery(raw);
    if (normalized) {
      candidates.add(normalized);
      candidates.add(normalized.replace(/[\s-]+/g, "_"));
    }

    if (/\(series\)$/i.test(clean) || /_series$/i.test(clean) || /\s+series$/i.test(clean)) {
      const base = clean.replace(/[\s_]*\(?series\)?$/i, "").trim().replace(/[\s-]+/g, "_");
      if (base) {
        candidates.add(`${base}_(series)`);
        candidates.add(base);
        candidates.add(`${base}_(anime)`);
        candidates.add(`${base}_(game)`);
      }
    }

    const xFixed = clean.replace(/\b([a-z0-9]+)\s+x\s+([a-z0-9]+)\b/gi, (m, g1, g2) => `${g1}_x_${g2}`);
    if (xFixed !== clean) {
      candidates.add(xFixed);
      candidates.add(xFixed.replace(/[\s-]+/g, "_"));
    }

    const words = clean.split(/[\s_-]+/).filter(Boolean);
    const underscored = words.join("_");
    candidates.add(underscored);
    candidates.add(clean);

    if (words.length === 2 && !clean.includes("series")) {
      candidates.add(`${words[1]}_${words[0]}`);
    }

    return Array.from(candidates);
  }

  extractParenFranchise(items) {
    if (!Array.isArray(items) || items.length === 0) return null;
    for (const item of items) {
      const rawTags = typeof item.tags === "string" ? item.tags.split(/\s+/) : Array.isArray(item.tags) ? item.tags : [];
      for (const tag of rawTags) {
        const match = tag.match(/\(([^)]+)\)$/);
        if (match && match[1] && !match[1].match(/cosplay|style|medium|mtf/i)) {
          return match[1];
        }
      }
    }
    return null;
  }

  findBestAlternativeTag(items, tokens, currentTag) {
    if (!Array.isArray(items) || items.length === 0 || !tokens || tokens.length === 0) return null;
    const tagScores = new Map();
    const cleanCurrent = (currentTag || "").trim().toLowerCase();

    for (const item of items) {
      const hasOfficial =
        Array.isArray(item.character_tags) || Array.isArray(item.series_tags);
      const rawTags = hasOfficial
        ? [...(item.character_tags || []), ...(item.series_tags || [])]
        : (typeof item.tags === "string" ? item.tags.split(/\s+/) : Array.isArray(item.tags) ? item.tags : []);
      for (const tag of rawTags) {
        const cleanTag = (tag || "").trim().toLowerCase();
        if (!cleanTag || cleanTag.length < 3 || cleanTag === cleanCurrent || cleanTag === "original") continue;
        if (!hasOfficial && !isCharacterTag(cleanTag)) continue;

        let matches = 0;
        for (const token of tokens) {
          if (cleanTag.includes(token)) {
            matches++;
          }
        }

        const isFranchise = cleanTag.endsWith("_(series)") || cleanTag.endsWith("_(anime)") || cleanTag.endsWith("_(game)") || cleanTag.endsWith("_(manga)");
        if (tokens.length >= 2 && matches < 2 && !isFranchise) continue;

        if (matches > 0) {
          let score = matches * 10;
          if (matches === tokens.length) score += 50;
          if (isFranchise) score += 35;
          tagScores.set(cleanTag, (tagScores.get(cleanTag) || 0) + score);
        }
      }
    }

    if (tagScores.size === 0) return null;
    const sorted = Array.from(tagScores.entries()).sort((a, b) => b[1] - a[1]);
    return sorted[0] ? sorted[0][0] : null;
  }

  async executeSafebooruFetch(tag, page = 1, limit = API_CONFIG.defaultLimit, retryCount = 2, signal = null) {
    const cleanTag = (tag || "").trim();
    const url = `${API_CONFIG.safebooruProxyEndpoint}?tags=${encodeURIComponent(cleanTag)}&page=${page}&limit=${limit}`;
    const timeoutMs = NetworkService.getAdaptiveConfig().timeoutMs;
    for (let attempt = 0; attempt <= retryCount; attempt++) {
      if (signal && signal.aborted) return [];
      try {
        const res = await HttpService.fetchWithTimeout(url, { timeoutMs, signal });

        if (res.ok) {
          const text = await res.text();
          const safeText = (text || "").trim();
          if (!safeText) return [];
          if (safeText.startsWith("[")) {
            const data = JSON.parse(safeText);
            if (Array.isArray(data)) {
              return data;
            }
          }
          return [];
        }
        if (res.status === 400 || res.status === 401 || res.status === 403) {
          return [];
        }
        const contentType = (res.headers?.get("content-type") || "").toLowerCase();
        const isTransient404 = res.status === 404 && contentType.includes("text/html");
        const isTransient = res.status === 429 || res.status >= 500 || isTransient404;
        if (!isTransient) {
          return [];
        }
      } catch {
        if (signal && signal.aborted) return [];
      }
      if (attempt < retryCount) {
        await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
      }
    }
    return [];
  }

  async getPinById(pinId) {
    const cleanId = String(pinId || "").replace(/^sb_/, "").trim();
    if (!/^\d+$/.test(cleanId)) return null;

    const cacheKey = `pin_${cleanId}`;
    const cachedPin = this.getCache(cacheKey);
    if (cachedPin) {
      return cachedPin;
    }

    const data = await this.executeSafebooruFetch(`id:${cleanId}`, 1, 1, 2);
    if (Array.isArray(data) && data.length > 0) {
      const raw = data[0];
      const hasValidMedia = Boolean(
        raw &&
        raw.image !== null &&
        raw.directory !== null &&
        (
          (typeof raw.image === "string" && raw.image.trim().length > 0) ||
          (typeof raw.file_url === "string" && /^https?:\/\/.+\.[a-z0-9]{2,5}(?:[?#].*)?$/i.test(raw.file_url.trim())) ||
          (typeof raw.sample_url === "string" && /^https?:\/\/.+\.[a-z0-9]{2,5}(?:[?#].*)?$/i.test(raw.sample_url.trim()))
        )
      );
      if (!hasValidMedia) {
        return null;
      }
      const pin = PinModel.fromSafebooru(raw);
      if (!pin.previewUrl || /\/images\/\/?$/i.test(pin.previewUrl)) {
        return null;
      }
      this.setCache(cacheKey, pin);
      return pin;
    }

    return null;
  }

  async getFeedPins(page = 1, limit = API_CONFIG.defaultLimit, signal = null) {
    const seen = new Set();
    const seenArtworks = new Set();
    const combined = [];
    const feedSeen = StorageUtils.getFeedSeenIds();
    const minSatisfactory = Math.min(limit, Math.max(6, Math.ceil(limit * 0.75)));
    const maxBufferSize = 48;

    const pushBuffer = (item) => {
      if (!item || !item.id || this.feedBuffer.length >= maxBufferSize) return;
      const artKey = item.artworkKey || item.id;
      if (this.feedBuffer.some((b) => b.id === item.id || (b.artworkKey || b.id) === artKey || isArtworkDuplicate(b, item))) {
        return;
      }
      this.feedBuffer.push(item);
    };

    const collectItems = (items, allowSeen = false) => {
      if (!Array.isArray(items) || items.length === 0) return;
      for (const item of items) {
        if (!item || !item.id) continue;
        const artKey = item.artworkKey || item.id;
        if (seen.has(item.id) || seenArtworks.has(artKey)) continue;
        if (!allowSeen && (this.sessionSeenIds.has(item.id) || this.sessionSeenArtworks.has(artKey) || feedSeen.has(item.id))) {
          continue;
        }
        if (combined.some((existing) => isArtworkDuplicate(existing, item))) {
          continue;
        }
        if (!allowSeen && Array.isArray(this.sessionRecentFeedPins) && this.sessionRecentFeedPins.some((recent) => isArtworkDuplicate(recent, item))) {
          continue;
        }
        if (combined.length < limit) {
          seen.add(item.id);
          seenArtworks.add(artKey);
          this.sessionSeenIds.add(item.id);
          this.sessionSeenArtworks.add(artKey);
          combined.push(item);
        } else if (!allowSeen) {
          pushBuffer(item);
        }
      }
    };

    if (Array.isArray(this.feedBuffer) && this.feedBuffer.length > 0) {
      const staged = this.feedBuffer;
      this.feedBuffer = [];
      collectItems(staged, false);
    }

    if (combined.length < minSatisfactory && (!signal || !signal.aborted)) {
      const targetPage = this.nextFeedPage();
      const list = await this.fetchSafebooru("", targetPage, limit, signal);
      collectItems(list, false);
    }

    if (combined.length < minSatisfactory && (!signal || !signal.aborted)) {
      const refillPage = this.nextFeedPage();
      const fallback = await this.fetchSafebooru("", refillPage, limit, signal);
      collectItems(fallback, false);
    }

    if (combined.length < Math.min(limit, 8) && (!signal || !signal.aborted)) {
      this.recycleSeenIfOverloaded();
      this.emergencyStep = (this.emergencyStep || 0) + 1;
      const emergencyPage = ((this.feedCursorPage + this.emergencyStep * 29) % 900) + 1;
      const emergency = await this.fetchSafebooru("", emergencyPage, limit, signal);
      collectItems(emergency, true);
    }

    if (combined.length > 0) {
      this.sessionRecentFeedPins = [...(this.sessionRecentFeedPins || []), ...combined].slice(-48);
    }

    return {
      pins: this.shuffle(combined),
      hasNextPage: combined.length > 0
    };
  }

  async searchPins(query, page = 1, limit = API_CONFIG.defaultLimit, signal = null) {
    const safebooruResults = await this.fetchSafebooru(query, page, limit, signal);
    const seenArtworks = new Set();
    const filtered = [];
    for (const item of safebooruResults) {
      if (!item || !item.id) continue;
      const artKey = item.artworkKey || item.id;
      if (!seenArtworks.has(artKey)) {
        seenArtworks.add(artKey);
        filtered.push(item);
      }
    }
    const pins = this.shuffle(filtered);

    return {
      pins,
      hasNextPage: safebooruResults.length >= limit
    };
  }

  async getTopicPins(topic, page = 1, limit = API_CONFIG.defaultLimit, signal = null) {
    const cleanTopic = (topic || "").trim().toLowerCase();
    const cacheKey = `topic_${cleanTopic}_${page}_${limit}`;

    const cachedTopic = this.getCache(cacheKey);
    if (cachedTopic) {
      return cachedTopic;
    }

    const results = await this.fetchSafebooru(cleanTopic, page, limit, signal);
    const seenArtworks = new Set();
    const filtered = [];
    for (const item of results) {
      if (!item || !item.id) continue;
      const artKey = item.artworkKey || item.id;
      if (!seenArtworks.has(artKey)) {
        seenArtworks.add(artKey);
        filtered.push(item);
      }
    }
    const pins = this.shuffle(filtered);

    const result = {
      pins,
      hasNextPage: results.length >= limit
    };

    if (pins.length > 0) {
      this.setCache(cacheKey, result);
    }

    return result;
  }

  isMalformedOrGibberishQuery(raw) {
    if (!raw || typeof raw !== "string") return true;
    const trimmed = raw.trim();
    if (!trimmed) return true;
    if (/%[0-9a-f]{2}/i.test(trimmed)) {
      try {
        decodeURIComponent(trimmed);
      } catch {
        return true;
      }
    }
    if (!/[a-z0-9\u3040-\u30ff\u4e00-\u9faf]/i.test(trimmed)) {
      return true;
    }
    return false;
  }

  shouldSkipTranslationFallback(raw) {
    const clean = (raw || "").trim();
    if (!clean || clean.length < 2) return true;
    if (/%[0-9a-f]{2}/i.test(clean)) return true;
    if (/([a-z])\1{3,}/i.test(clean)) return true;
    if (/[a-z].*\d{4,}|\d{4,}.*[a-z]/i.test(clean)) return true;
    return false;
  }

  async fetchSafebooru(query, page, limit, signal = null) {
    const originalRaw = (query || "").trim().toLowerCase();
    let raw = originalRaw;
    if (!originalRaw) {
      const data = await this.executeSafebooruFetch("", page, limit, 2, signal);
      return data.map((item) => PinModel.fromSafebooru(item));
    }

    if (this.isMalformedOrGibberishQuery(originalRaw)) {
      return [];
    }

    const cacheResolvedTag = (resolved) => {
      if (!resolved) return;
      this.tagResolutionCache.set(originalRaw, resolved);
      if (raw && raw !== originalRaw) {
        this.tagResolutionCache.set(raw, resolved);
      }
    };

    if (this.tagResolutionCache.has(originalRaw)) {
      const resolvedTag = this.tagResolutionCache.get(originalRaw);
      const data = await this.executeSafebooruFetch(resolvedTag, page, limit, 2, signal);
      if (signal && signal.aborted) {
        return [];
      }
      if (data.length > 0) {
        return data.map((item) => PinModel.fromSafebooru(item));
      }
      return [];
    }

    if (page > 1) {
      const norm = this.normalizeQuery(query) || originalRaw;
      const data = await this.executeSafebooruFetch(norm, page, limit, 2, signal);
      return data.map((item) => PinModel.fromSafebooru(item));
    }

    const attemptedTags = new Set();
    let remainingBudget = 8;

    const tryFetchTag = async (tag, targetPage = page, targetLimit = limit, retries = 1) => {
      if (signal && signal.aborted) return [];
      const clean = (tag || "").trim().toLowerCase();
      if (!clean || attemptedTags.has(clean) || remainingBudget <= 0) return [];
      attemptedTags.add(clean);
      remainingBudget -= 1;
      return this.executeSafebooruFetch(clean, targetPage, targetLimit, retries, signal);
    };

    let fallbackBatch = null;
    const normalized = this.normalizeQuery(query);
    if (normalized && normalized !== originalRaw) {
      if (this.tagResolutionCache.has(normalized)) {
        const cachedTag = this.tagResolutionCache.get(normalized);
        const data = await tryFetchTag(cachedTag, page, limit, 2);
        if (data.length > 0) {
          cacheResolvedTag(cachedTag);
          return data.map((item) => PinModel.fromSafebooru(item));
        }
      }

      const normData = await tryFetchTag(normalized, page, limit, 2);
      if (normData.length >= 16) {
        cacheResolvedTag(normalized);
        return normData.map((item) => PinModel.fromSafebooru(item));
      }
      if (normData.length > 0) {
        fallbackBatch = { tag: normalized, data: normData };
      }
    }

    let translatedFromSpanish = false;
    if (this.isSpanish(raw)) {
      const trans = await this.translateQuery(raw);
      if (trans && trans !== raw) {
        raw = trans === "anime girl" ? "1girl" : trans;
        translatedFromSpanish = true;
      }
    }

    const tokens = this.extractSignificantTokens(raw);
    const directCandidates = this.buildSearchCandidates(translatedFromSpanish ? raw : query);

    const uniqueCandidates = Array.from(new Set(directCandidates.filter(Boolean)));
    if (uniqueCandidates.length > 0) {
      const primaryTag = uniqueCandidates[0];
      const primaryData = await tryFetchTag(primaryTag, page, limit, 2);
      if (signal && signal.aborted) return [];

      if (primaryData.length >= limit) {
        cacheResolvedTag(primaryTag);
        return primaryData.slice(0, limit).map((item) => PinModel.fromSafebooru(item));
      }

      const seenIds = new Set();
      const mergedItems = [];
      let bestTag = primaryTag;
      let bestCount = primaryData.length;

      for (const item of primaryData) {
        if (item && item.id && !seenIds.has(item.id)) {
          seenIds.add(item.id);
          mergedItems.push(item);
        }
      }

      const extraVariants = uniqueCandidates.slice(1, 3);
      for (const candidateTag of extraVariants) {
        if (signal && signal.aborted) return [];
        if (mergedItems.length >= limit || remainingBudget <= 0) break;
        const candidateData = await tryFetchTag(candidateTag, page, limit, 1);
        if (candidateData.length > bestCount) {
          bestCount = candidateData.length;
          bestTag = candidateTag;
        }
        for (const item of candidateData) {
          if (item && item.id && !seenIds.has(item.id)) {
            seenIds.add(item.id);
            mergedItems.push(item);
          }
        }
      }

      if (mergedItems.length > 0) {
        cacheResolvedTag(bestTag);
        return mergedItems.slice(0, limit).map((item) => PinModel.fromSafebooru(item));
      }

      for (const directTag of uniqueCandidates.slice(3, 5)) {
        if (remainingBudget <= 0) break;
        const data = await tryFetchTag(directTag, page, limit, 1);
        if (signal && signal.aborted) return [];
        if (data.length > 0) {
          cacheResolvedTag(directTag);
          return data.map((item) => PinModel.fromSafebooru(item));
        }
      }
    }

    if (tokens.length > 0 && remainingBudget > 0) {
      for (const token of tokens.slice(0, 2)) {
        if (remainingBudget <= 0) break;
        const wildTag = `${token}*`;
        const wildData = await tryFetchTag(wildTag, 1, 10, 1);
        if (signal && signal.aborted) return [];
        if (wildData.length > 0) {
          const altTag = this.findBestAlternativeTag(wildData, tokens, directCandidates[0]);
          if (altTag) {
            const altData = await tryFetchTag(altTag, page, limit, 1);
            if (altData.length > 0) {
              cacheResolvedTag(altTag);
              return altData.map((item) => PinModel.fromSafebooru(item));
            }
          }
          const parenFranchise = this.extractParenFranchise(wildData);
          if (parenFranchise && tokens.some((t) => parenFranchise.toLowerCase().includes(t))) {
            const pData = await tryFetchTag(parenFranchise, page, limit, 1);
            if (pData.length > 0) {
              cacheResolvedTag(parenFranchise);
              return pData.map((item) => PinModel.fromSafebooru(item));
            }
          }
        }
      }
    }

    if (signal && signal.aborted) return [];

    const skipTranslations = this.shouldSkipTranslationFallback(raw);
    if (!skipTranslations && remainingBudget > 0) {
      const romaji = await this.translateToRomaji(raw);
      if (romaji && (!signal || !signal.aborted)) {
        const romajiTag = romaji.replace(/\s+/g, "_");
        const rData = await tryFetchTag(romajiTag, page, limit, 1);
        if (rData.length > 0) {
          cacheResolvedTag(romajiTag);
          return rData.map((item) => PinModel.fromSafebooru(item));
        }
      }
    }

    if (signal && signal.aborted) return [];

    if (!skipTranslations && remainingBudget > 0) {
      const translated = translatedFromSpanish ? raw : await this.translateQuery(raw);
      const candidates = this.buildTagCandidates(translated).slice(0, 4);

      for (const tag of candidates) {
        if (signal && signal.aborted) return [];
        if (remainingBudget <= 0) break;
        const data = await tryFetchTag(tag, page, limit, 1);
        if (data.length > 0) {
          cacheResolvedTag(tag);
          return data.map((item) => PinModel.fromSafebooru(item));
        }
      }
    }

    if (fallbackBatch && Array.isArray(fallbackBatch.data) && fallbackBatch.data.length > 0) {
      cacheResolvedTag(fallbackBatch.tag);
      return fallbackBatch.data.map((item) => PinModel.fromSafebooru(item));
    }

    return [];
  }

  determinePinAnchors(pin) {
    const isGeneric = (text) => {
      const lower = (text || "").toLowerCase();
      return (
        lower.includes("artist") ||
        lower.includes("illustration") ||
        lower.includes("artwork") ||
        lower.includes("drawing") ||
        lower.includes("original") ||
        lower.includes("pixiv") ||
        lower.includes("danbooru") ||
        lower.includes("safebooru")
      );
    };

    const hasOfficialCategories =
      (Array.isArray(pin.characterTags) && pin.characterTags.length > 0) ||
      (Array.isArray(pin.seriesTags) && pin.seriesTags.length > 0) ||
      (Array.isArray(pin.artistTags) && pin.artistTags.length > 0);

    if (hasOfficialCategories) {
      const cleanOfficialList = (arr, excludeOriginal = true) => {
        const out = [];
        for (const raw of Array.isArray(arr) ? arr : []) {
          const clean = String(raw || "").trim().toLowerCase().replace(/\s+/g, "_");
          if (!clean || clean.length < 2) continue;
          if (excludeOriginal && clean === "original") continue;
          if (!out.includes(clean)) out.push(clean);
        }
        return out;
      };

      const officialChars = cleanOfficialList(pin.characterTags, true);
      const officialSeries = cleanOfficialList(pin.seriesTags, true);
      const officialArtists = cleanOfficialList(pin.artistTags, false);

      let primaryArtist = officialArtists[0] || null;
      if (!primaryArtist && pin.author && !isGeneric(pin.author)) {
        const cleanArtist = pin.author.replace(/^@/, "").trim().toLowerCase();
        if (cleanArtist && cleanArtist.length >= 2) {
          primaryArtist = cleanArtist;
        }
      }

      const anchorsPool = [...officialChars, ...officialSeries, ...officialArtists];
      if (primaryArtist && !anchorsPool.includes(primaryArtist)) {
        anchorsPool.push(primaryArtist);
      }

      return {
        primarySeries: officialSeries[0] || null,
        primaryCharacter: officialChars[0] || null,
        primaryArtist,
        allAnchors: anchorsPool
      };
    }

    const cleanTags = (pin.tags || [])
      .map((t) => (typeof t === "object" && t.query ? t.query : t || "").trim().toLowerCase().replace(/\s+/g, "_"))
      .filter(isCharacterTag);

    const characterTags = [];
    const seriesTags = [];
    const themeTags = [];

    if (pin.character) {
      const c = pin.character.trim().toLowerCase().replace(/\s+/g, "_");
      if (isCharacterTag(c) && !isGeneric(c)) {
        characterTags.push(c);
      }
    }

    const titleNormalized = (pin.title || "")
      .replace(/&#039;/g, "'")
      .replace(/&amp;/g, "&")
      .trim();

    const titleMatch = titleNormalized.match(/^(.+?)\s*\(([^)]+)\)$/);
    if (titleMatch) {
      const c = titleMatch[1].trim().toLowerCase().replace(/\s+/g, "_");
      const s = titleMatch[2].trim().toLowerCase().replace(/\s+/g, "_");
      if (isCharacterTag(c) && !isGeneric(c) && !characterTags.includes(c)) characterTags.push(c);
      if (isCharacterTag(s) && !isGeneric(s) && !seriesTags.includes(s)) seriesTags.push(s);
    } else if (titleNormalized && !isGeneric(titleNormalized)) {
      const c = titleNormalized.toLowerCase().replace(/\s+/g, "_");
      if (isCharacterTag(c) && !characterTags.includes(c)) {
        characterTags.push(c);
      }
    }

    const multiWordThemes = [];
    const singleWordThemes = [];

    for (const t of cleanTags) {
      if (t.includes("(") && t.includes(")")) {
        if (!characterTags.includes(t)) characterTags.push(t);
        const match = t.match(/\(([^)]+)\)/);
        if (match && match[1] && !seriesTags.includes(match[1])) {
          seriesTags.push(match[1]);
        }
      } else if (characterTags.includes(t) || isGeneric(t)) {
        continue;
      } else if (t.includes("_")) {
        if (!multiWordThemes.includes(t)) multiWordThemes.push(t);
      } else if (t.length >= 3) {
        if (!singleWordThemes.includes(t)) singleWordThemes.push(t);
      }
    }
    themeTags.push(...multiWordThemes, ...singleWordThemes);

    let primaryArtist = null;
    if (pin.author && !isGeneric(pin.author)) {
      const cleanArtist = pin.author.replace(/^@/, "").trim().toLowerCase();
      if (cleanArtist && isCharacterTag(cleanArtist)) {
        primaryArtist = cleanArtist;
      }
    }

    const anchorsPool = [...characterTags, ...seriesTags, ...themeTags];
    if (primaryArtist && !anchorsPool.includes(primaryArtist)) {
      anchorsPool.push(primaryArtist);
    }

    return {
      primarySeries: seriesTags[0] || null,
      primaryCharacter: characterTags[0] || null,
      primaryArtist: primaryArtist,
      allAnchors: anchorsPool
    };
  }

  async getRelatedPins(pin, page = 1, limit = 8, excludeIds = null, signal = null) {
    if (!pin) return [];

    const excludeKey = excludeIds && excludeIds.size > 0
      ? Array.from(excludeIds).sort().join(",")
      : "";
    const cacheKey = `rel_${pin.id}_${page}_${limit}_${excludeKey}`;
    const cachedRelated = this.getCache(cacheKey);
    if (cachedRelated) {
      return cachedRelated;
    }

    const anchors = this.determinePinAnchors(pin);
    const results = [];
    const collectedIds = new Set(excludeIds ? [...excludeIds] : []);
    collectedIds.add(pin.id);
    const collectedArtworks = new Set();
    if (pin.artworkKey) {
      collectedArtworks.add(pin.artworkKey);
    }

    const softSeenPool = [];
    const softSeenIds = new Set();

    const appendUniquePins = (rawItems, cleanTag = "", targetPage = page) => {
      if (!Array.isArray(rawItems) || rawItems.length === 0) return;
      let unseenLeft = 0;
      for (const rawItem of rawItems) {
        const item = rawItem instanceof PinModel ? rawItem : PinModel.fromSafebooru(rawItem);
        const artKey = item.artworkKey || item.id;
        if (item.id === pin.id || collectedIds.has(item.id) || collectedArtworks.has(artKey)) continue;
        if (isArtworkDuplicate(pin, item) || results.some((r) => isArtworkDuplicate(r, item))) continue;
        const isSeen = this.relatedSeenIds.has(String(item.id)) || (!String(artKey).startsWith("sb_") && this.relatedSeenArtworks.has(artKey));
        if (!isSeen) {
          if (results.length < limit) {
            collectedIds.add(item.id);
            collectedArtworks.add(artKey);
            results.push(item);
          } else {
            unseenLeft += 1;
          }
        } else if (!softSeenIds.has(item.id) && !softSeenPool.some((s) => isArtworkDuplicate(s, item))) {
          softSeenIds.add(item.id);
          softSeenPool.push(item);
        }
      }
      if (cleanTag && unseenLeft < Math.min(4, limit)) {
        const exhaustedMax = this.exhaustedTagPages.get(cleanTag);
        if (exhaustedMax !== 0) {
          const nextPage = typeof exhaustedMax === "number" && targetPage + 1 > exhaustedMax ? 1 : targetPage + 1;
          if (this.relatedTagCursors.size >= 100 && !this.relatedTagCursors.has(cleanTag)) {
            this.relatedTagCursors.delete(this.relatedTagCursors.keys().next().value);
          }
          this.relatedTagCursors.set(cleanTag, nextPage);
        }
      }
    };

    const triedTags = new Set();
    let hadTransientError = false;

    const fetchTag = async (tag, overridePage = null) => {
      if (signal && signal.aborted) return [];
      const clean = (tag || "").replace(/[*]+/g, "").trim();
      if (!clean) return [];
      const targetPage = overridePage !== null ? overridePage : this.resolveTagPage(pin.id, clean, page, true);
      const triedKey = `${clean}::${targetPage}`;
      if (triedTags.has(triedKey)) return [];
      const exhaustedMaxPage = this.exhaustedTagPages.get(clean);
      if (typeof exhaustedMaxPage === "number" && targetPage > exhaustedMaxPage) {
        return [];
      }
      triedTags.add(triedKey);
      triedTags.add(clean);
      const fetchAmount = Math.max(18, limit * 3);
      const url = `${API_CONFIG.safebooruProxyEndpoint}?tags=${encodeURIComponent(clean)}&page=${targetPage}&limit=${fetchAmount}`;
      const relatedTimeoutMs = NetworkService.getAdaptiveConfig().relatedTimeoutMs;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (signal && signal.aborted) return [];
        try {
          const res = await HttpService.fetchWithTimeout(url, { timeoutMs: relatedTimeoutMs, signal });
          if (res.ok) {
            const text = await res.text();
            const safeText = (text || "").trim();
            if (!safeText) {
              if (!signal || !signal.aborted) {
                this.markTagExhausted(clean, Math.max(0, targetPage - 1));
              }
              return [];
            }
            if (safeText.startsWith("[")) {
              const data = JSON.parse(safeText);
              const list = Array.isArray(data) ? data : [];
              if (list.length === 0 && (!signal || !signal.aborted)) {
                this.markTagExhausted(clean, Math.max(0, targetPage - 1));
              } else if (list.length <= Math.floor(fetchAmount * 0.5) && (!signal || !signal.aborted)) {
                this.markTagExhausted(clean, targetPage);
              }
              return list;
            }
            return [];
          }
          const contentType = (res.headers?.get("content-type") || "").toLowerCase();
          const isTransient404 = res.status === 404 && contentType.includes("text/html");
          const isTransient = res.status === 503 || res.status === 429 || res.status >= 500 || isTransient404;
          if (isTransient) {
            if (attempt === 0 && (!signal || !signal.aborted)) {
              await new Promise((resolve) => setTimeout(resolve, 450));
              continue;
            }
            if (!signal || !signal.aborted) {
              hadTransientError = true;
            }
            return [];
          }
          if (res.status === 404 && (!signal || !signal.aborted)) {
            this.markTagExhausted(clean, Math.max(0, targetPage - 1));
          }
          return [];
        } catch {
          if (signal && signal.aborted) return [];
          if (attempt === 0) {
            await new Promise((resolve) => setTimeout(resolve, 450));
            continue;
          }
          hadTransientError = true;
        }
      }
      return [];
    };

    const queryTags = [];
    if (anchors.primaryCharacter && anchors.primarySeries) {
      const charLower = anchors.primaryCharacter.toLowerCase();
      const seriesLower = anchors.primarySeries.toLowerCase();
      if (charLower === seriesLower || charLower.includes(`(${seriesLower})`)) {
        queryTags.push(anchors.primaryCharacter);
      } else {
        queryTags.push(`${anchors.primaryCharacter} ${anchors.primarySeries}`);
      }
    } else if (anchors.primaryCharacter) {
      queryTags.push(anchors.primaryCharacter);
    } else if (anchors.primarySeries) {
      queryTags.push(anchors.primarySeries);
    }

    for (const a of anchors.allAnchors) {
      if (!queryTags.includes(a)) {
        queryTags.push(a);
      }
      if (queryTags.length >= 6) break;
    }

    const activeQueryTags = queryTags.filter((tag) => {
      const clean = tag.replace(/[*]+/g, "").trim();
      if (!clean) return false;
      const exhaustedMaxPage = this.exhaustedTagPages.get(clean);
      const peekPage = this.resolveTagPage(pin.id, clean, page, false);
      return !(typeof exhaustedMaxPage === "number" && peekPage > exhaustedMaxPage);
    });

    const fetchAndAppend = async (tag, overridePage = null) => {
      const clean = (tag || "").replace(/[*]+/g, "").trim();
      const targetPage = overridePage !== null ? overridePage : this.resolveTagPage(pin.id, clean, page, true);
      const batch = await fetchTag(clean, targetPage);
      appendUniquePins(batch, clean, targetPage);
      return { clean, targetPage };
    };

    if (activeQueryTags.length > 0 && (!signal || !signal.aborted)) {
      const first = await fetchAndAppend(activeQueryTags[0]);
      const exhaustedMax = this.exhaustedTagPages.get(first.clean);
      const isExhausted = typeof exhaustedMax === "number" && first.targetPage >= exhaustedMax;
      if (results.length === 0 && softSeenPool.length > 0 && first.clean && !isExhausted && !NetworkService.isSlowNetwork() && (!signal || !signal.aborted)) {
        await fetchAndAppend(first.clean, first.targetPage + 1);
        const startEntry = this.pinRelatedTagStarts.get(pin.id)?.get(first.clean);
        if (startEntry) startEntry.startPage += 1;
      }
    }

    if (results.length < limit && activeQueryTags.length > 1 && (!signal || !signal.aborted)) {
      const maxSecondary = NetworkService.isMediumOrSlowLatency() ? 2 : 4;
      const secondaryTags = activeQueryTags.slice(1, maxSecondary);
      for (const tag of secondaryTags) {
        if (results.length >= limit || (signal && signal.aborted)) break;
        await fetchAndAppend(tag);
      }
    }

    if (results.length === 0 && (!signal || !signal.aborted)) {
      if (anchors.primaryCharacter) {
        const cleanChar = anchors.primaryCharacter.replace(/[*]+/g, "").trim();
        if (cleanChar && !triedTags.has(cleanChar)) {
          await fetchAndAppend(cleanChar);
        }
      }
      if (results.length === 0 && anchors.allAnchors.length > 0) {
        const fallbackAnchors = [];
        for (const rawAnchor of anchors.allAnchors) {
          const clean = (rawAnchor || "").replace(/[*]+/g, "").trim();
          if (!clean || triedTags.has(clean) || fallbackAnchors.includes(clean)) continue;
          const exhaustedMaxPage = this.exhaustedTagPages.get(clean);
          const peekPage = this.resolveTagPage(pin.id, clean, page, false);
          if (typeof exhaustedMaxPage === "number" && peekPage > exhaustedMaxPage) continue;
          fallbackAnchors.push(clean);
          if (fallbackAnchors.length >= 2) break;
        }
        if (fallbackAnchors.length > 0) {
          for (const tag of fallbackAnchors) {
            if (results.length >= limit || (signal && signal.aborted)) break;
            await fetchAndAppend(tag);
          }
        }
      }
    }

    const fillFromSoftSeen = (allowRecent) => {
      if (softSeenPool.length === 0 || results.length >= limit) return;
      const seenOrder = Array.from(this.relatedSeenIds);
      const rankOf = (it) => {
        const idx = seenOrder.indexOf(String(it.id));
        return idx >= 0 ? idx : seenOrder.length;
      };
      const recentCutoff = Math.max(0, seenOrder.length - Math.max(limit, 8));
      for (const item of [...softSeenPool].sort((a, b) => rankOf(a) - rankOf(b))) {
        if (results.length >= limit) break;
        if (!allowRecent && rankOf(item) >= recentCutoff) continue;
        const artKey = item.artworkKey || item.id;
        if (!collectedIds.has(item.id) && !collectedArtworks.has(artKey) && !isArtworkDuplicate(pin, item) && !results.some((r) => isArtworkDuplicate(r, item))) {
          collectedIds.add(item.id);
          collectedArtworks.add(artKey);
          results.push(item);
        }
      }
    };

    if (results.length < Math.min(limit, 4) && softSeenPool.length > 0 && (!signal || !signal.aborted)) {
      fillFromSoftSeen(false);
      if (results.length < Math.min(limit, 4)) fillFromSoftSeen(true);
    }

    if (results.length === 0 && !hadTransientError && (!signal || !signal.aborted)) {
      const fallbackLimit = Math.max(18, limit * 2);
      const feedData = await this.executeSafebooruFetch("", page, fallbackLimit, 1, signal);
      appendUniquePins(feedData);
      if (results.length === 0) fillFromSoftSeen(true);
    }

    if (results.length > 0) {
      this.setCache(cacheKey, results);
      this.recordRelatedSeen(results);
    } else if (hadTransientError && (!signal || !signal.aborted)) {
      Object.defineProperty(results, "transientError", { value: true, enumerable: false });
    }

    return results;
  }

  shuffle(array) {
    if (!Array.isArray(array)) return [];
    const arr = [...array];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
}
