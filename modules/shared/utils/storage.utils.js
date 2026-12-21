const STORAGE_KEY = "lotus_saved_pins";
const RECENT_SEARCHES_KEY = "lotus_recent_searches";
const VIEWED_PINS_KEY = "lotus_viewed_pins_history";
export const IDEAS_CACHE_KEY = "lotus_ideas_cache_v33";
const FEED_SEEN_KEY = "lotus_feed_seen_ids";
const RELATED_SEEN_KEY = "lotus_related_seen_ids";

export const ATTR_REGEX = /(?:^|_)(hair|eyes|skin|clothes|dress|skirt|shirt|pants|shoes|gloves|uniform|wings|tail|ears|body|upper_body|lower_body|full_body|cowboy_shot|portrait|solo|looking|smile|blush|standing|sitting|holding|background|monochrome|highres|absurdres|watermark|commentary|signature|text|scenery)(?:_|$)/i;
export const NON_CHARACTER_SUFFIX_REGEX = /\((?:mtf|ftm|style|cosplay|medium|concept|clothing|artist|parody|meme|object|anatomy|organ|symbol|pose|view|scenery|room)\)$/i;

export const isCharacterTag = (tag) => {
  if (!tag || typeof tag !== "string") return false;
  const clean = tag
    .replace(/&amp;/gi, "&")
    .replace(/&#039;/g, "'")
    .trim()
    .toLowerCase();
  if (clean.length < 3) return false;
  if (/^\d+$/.test(clean) || /^\d+\+?(?:girls?|boys?|others?|koma|\+)$/i.test(clean) || /^\d+x\d+$/i.test(clean) || /^\d+:\d+$/.test(clean)) {
    return false;
  }
  if (clean.startsWith("&") || /&[a-z0-9#]+;/i.test(clean)) return false;
  if (NON_CHARACTER_SUFFIX_REGEX.test(clean)) return false;
  if (/^\(?series\)?$/i.test(clean)) return false;
  if (clean.includes("(") && clean.includes(")")) return true;
  if (ATTR_REGEX.test(clean)) return false;
  return true;
};

export const isArtworkDuplicate = (a, b) => {
  if (!a || !b) return false;
  if (a.id && b.id && a.id === b.id) return true;
  if (a.artworkKey && b.artworkKey && !a.artworkKey.startsWith("sb_") && a.artworkKey === b.artworkKey) return true;

  const getHash = (p) => ((p.previewUrl || p.sampleUrl || p.fullUrl || p.image || "").match(/([a-f0-9]{32})/i) || [])[1]?.toLowerCase() || "";
  const hA = getHash(a), hB = getHash(b);
  if (hA && hB && hA === hB) return true;

  const srcA = typeof a.source === "string" ? a.source : "";
  const srcB = typeof b.source === "string" ? b.source : "";
  const rA = a.width && a.height ? a.width / a.height : 0;
  const rB = b.width && b.height ? b.width / b.height : 0;
  const ratioDiff = rA && rB ? Math.abs(rA - rB) : 1;

  if (srcA && srcB && (srcA.includes("x.com") || srcA.includes("twitter.com")) && (srcB.includes("x.com") || srcB.includes("twitter.com"))) {
    const root = (s) => (s.match(/(?:twitter\.com|x\.com)\/([a-zA-Z0-9_]+)/i)?.[1] || "").toLowerCase().replace(/(?:_?jp|_?en|_?kr|_?cn|_?tw|_?official|_?pr)$/i, "");
    if (root(srcA) && root(srcA) === root(srcB) && ratioDiff < 0.02) return true;
  }

  const charA = (a.character || a.title || "").toLowerCase().trim();
  const charB = (b.character || b.title || "").toLowerCase().trim();
  if (charA && charB && charA === charB) {
    const setA = new Set((a.tags || []).map((t) => (typeof t === "object" ? t.query || t.label : String(t)).toLowerCase().trim()).filter(Boolean));
    const setB = new Set((b.tags || []).map((t) => (typeof t === "object" ? t.query || t.label : String(t)).toLowerCase().trim()).filter(Boolean));
    const common = [...setA].filter((t) => setB.has(t)).length;
    const union = setA.size + setB.size - common;
    const jaccard = union > 0 ? common / union : 0;

    if (a.width === b.width && a.height === b.height && a.width > 0) {
      if (jaccard >= 0.75 && common >= 11) return true;
      if (jaccard >= 0.8 && common >= 8) return true;
    }
    if (ratioDiff < 0.01 && a.width > 0 && b.width > 0 && jaccard >= 0.85 && common >= 13) return true;
  }

  return false;
};

export class StorageUtils {
  static _lastSavedRaw = null;
  static _savedPinsCache = null;
  static _savedIdsCache = null;

  static isThematicTag(tag) {
    return isCharacterTag(tag);
  }

  static _syncSavedCache() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw === this._lastSavedRaw && this._savedPinsCache && this._savedIdsCache) {
        return;
      }
      const parsed = raw ? JSON.parse(raw) : [];
      const list = Array.isArray(parsed) ? parsed : [];
      this._lastSavedRaw = raw;
      this._savedPinsCache = list;
      this._savedIdsCache = new Set(list.map((p) => String(p && p.id)));
    } catch {
      this._lastSavedRaw = null;
      this._savedPinsCache = [];
      this._savedIdsCache = new Set();
    }
  }

  static getSavedPins() {
    this._syncSavedCache();
    return this._savedPinsCache.slice();
  }

  static setSavedPins(list) {
    const serialized = JSON.stringify(list);
    localStorage.setItem(STORAGE_KEY, serialized);
    this._lastSavedRaw = serialized;
    this._savedPinsCache = list.slice();
    this._savedIdsCache = new Set(list.map((p) => String(p && p.id)));
  }

  static isSaved(pinId) {
    this._syncSavedCache();
    return this._savedIdsCache.has(String(pinId));
  }

  static toggleSave(pin) {
    const list = this.getSavedPins();
    const index = list.findIndex((p) => String(p.id) === String(pin.id));

    if (index >= 0) {
      list.splice(index, 1);
      try {
        this.setSavedPins(list);
      } catch {
        return true;
      }
      this.notifyTasteDirty();
      return false;
    } else {
      const strId = String(pin.id || "");
      const defaultKey = strId.startsWith("sb_") ? strId : `sb_${strId}`;
      const compact = typeof pin.toCompact === "function" ? pin.toCompact() : {
        id: pin.id,
        title: pin.title,
        image: pin.previewUrl || pin.sampleUrl || pin.image,
        width: pin.width,
        height: pin.height,
        ...(pin.artworkKey && pin.artworkKey !== defaultKey ? { artworkKey: pin.artworkKey } : {}),
        ...(pin.thumbnailUrl && pin.thumbnailUrl !== (pin.previewUrl || pin.sampleUrl || pin.image) ? { thumbnailUrl: pin.thumbnailUrl } : {}),
        ...(pin.fullUrl && pin.fullUrl !== (pin.previewUrl || pin.sampleUrl || pin.image) ? { fullUrl: pin.fullUrl } : {}),
        ...(pin.author && pin.author !== "Visual Artist" ? { author: pin.author } : {}),
        ...(pin.authorHref ? { authorHref: pin.authorHref } : {}),
        ...(pin.sourceDomain ? { sourceDomain: pin.sourceDomain } : {}),
        ...(pin.source ? { source: pin.source } : {}),
        ...(Array.isArray(pin.tags) && pin.tags.length > 0 ? { tags: pin.tags.slice(0, 16) } : {}),
        ...(Array.isArray(pin.characterTags) && pin.characterTags.length > 0 ? { characterTags: pin.characterTags.slice(0, 8) } : {}),
        ...(Array.isArray(pin.seriesTags) && pin.seriesTags.length > 0 ? { seriesTags: pin.seriesTags.slice(0, 6) } : {}),
        ...(Array.isArray(pin.artistTags) && pin.artistTags.length > 0 ? { artistTags: pin.artistTags.slice(0, 4) } : {}),
        ...(pin.hasOfficialTags ? { hasOfficialTags: true } : {})
      };
      list.unshift(compact);
      try {
        this.setSavedPins(list);
      } catch {
        return false;
      }
      this.notifyTasteDirty();
      return true;
    }
  }

  static getViewedPins() {
    try {
      const data = localStorage.getItem(VIEWED_PINS_KEY);
      const parsed = data ? JSON.parse(data) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  static recordViewedPin(pin) {
    if (!pin || !pin.id) return;
    const list = this.getViewedPins().filter((p) => String(p.id) !== String(pin.id));
    const cleanTags = Array.isArray(pin.tags)
      ? pin.tags.map((t) => (typeof t === "string" ? t : t.query || t.label || "")).filter(Boolean)
      : [];
    list.unshift({
      id: String(pin.id),
      title: pin.title || "",
      previewUrl: pin.previewUrl || pin.sampleUrl || "",
      ...(pin.thumbnailUrl ? { thumbnailUrl: pin.thumbnailUrl } : {}),
      tags: cleanTags,
      ...(Array.isArray(pin.characterTags) && pin.characterTags.length > 0 ? { characterTags: pin.characterTags.slice(0, 8) } : {}),
      ...(Array.isArray(pin.seriesTags) && pin.seriesTags.length > 0 ? { seriesTags: pin.seriesTags.slice(0, 6) } : {}),
      ...(Array.isArray(pin.artistTags) && pin.artistTags.length > 0 ? { artistTags: pin.artistTags.slice(0, 4) } : {}),
      ...(pin.hasOfficialTags ? { hasOfficialTags: true } : {})
    });
    const capped = list.slice(0, 30);
    try {
      localStorage.setItem(VIEWED_PINS_KEY, JSON.stringify(capped));
    } catch {}
  }

  static getRecentSearches() {
    try {
      const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
    } catch {
      return [];
    }
  }

  static addRecentSearch(query) {
    const clean = (query || "").trim();
    if (!clean || clean.length < 2) return;
    const list = this.getRecentSearches().filter(
      (item) => item.toLowerCase() !== clean.toLowerCase()
    );
    list.unshift(clean);
    const capped = list.slice(0, 10);
    try {
      localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(capped));
    } catch {}
  }

  static removeRecentSearch(query) {
    const clean = (query || "").trim().toLowerCase();
    const list = this.getRecentSearches().filter(
      (item) => item.toLowerCase() !== clean
    );
    try {
      localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(list));
    } catch {}
  }

  static clearRecentSearches() {
    try {
      localStorage.removeItem(RECENT_SEARCHES_KEY);
    } catch {}
  }

  static notifyTasteDirty() {
    try {
      const pending = Number(localStorage.getItem("lotus_taste_pending_saves") || 0) + 1;
      localStorage.setItem("lotus_taste_pending_saves", String(pending));
      if (!localStorage.getItem("lotus_taste_dirty_since")) {
        localStorage.setItem("lotus_taste_dirty_since", String(Date.now()));
      }
    } catch {}
  }

  static shouldRefreshIdeas(cachedTimestamp) {
    if (!cachedTimestamp) return true;
    const now = Date.now();
    if (now - cachedTimestamp > 24 * 60 * 60 * 1000) return true;
    try {
      const pending = Number(localStorage.getItem("lotus_taste_pending_saves") || 0);
      const dirtySince = Number(localStorage.getItem("lotus_taste_dirty_since") || 0);
      if (pending >= 3 || (dirtySince && now - dirtySince > 15 * 60 * 1000)) {
        return true;
      }
    } catch {}
    return false;
  }

  static resetTasteDirty() {
    try {
      localStorage.removeItem("lotus_taste_pending_saves");
      localStorage.removeItem("lotus_taste_dirty_since");
    } catch {}
  }

  static clearIdeasCache() {
    try {
      localStorage.removeItem(IDEAS_CACHE_KEY);
      localStorage.removeItem("lotus_ideas_for_you_cache");
      this.resetTasteDirty();
    } catch {}
  }

  static readIdSet(key) {
    try {
      const list = JSON.parse(localStorage.getItem(key) || "[]");
      return new Set(Array.isArray(list) ? list.map(String).filter(Boolean) : []);
    } catch {
      return new Set();
    }
  }

  static appendIdSet(key, ids, limit) {
    if (!Array.isArray(ids) || ids.length === 0) return;
    try {
      const current = this.readIdSet(key);
      for (const id of ids) {
        if (!id) continue;
        const val = String(id);
        current.delete(val);
        current.add(val);
      }
      localStorage.setItem(key, JSON.stringify(Array.from(current).slice(-limit)));
    } catch {}
  }

  static getFeedSeenIds() {
    return this.readIdSet(FEED_SEEN_KEY);
  }

  static addFeedSeenIds(ids) {
    this.appendIdSet(FEED_SEEN_KEY, ids, 500);
  }

  static getRelatedSeenIds() {
    return this.readIdSet(RELATED_SEEN_KEY);
  }

  static addRelatedSeenIds(ids) {
    this.appendIdSet(RELATED_SEEN_KEY, ids, 120);
  }

  static getUserTasteTags() {
    const saved = this.getSavedPins();
    const viewed = this.getViewedPins();
    const tagCounts = new Map();

    const processTags = (list, weight) => {
      list.forEach((pin) => {
        const officialCharTags = Array.isArray(pin.characterTags) ? pin.characterTags : [];
        const officialSeriesTags = Array.isArray(pin.seriesTags) ? pin.seriesTags : [];
        const hasOfficialTopics = officialCharTags.length > 0 || officialSeriesTags.length > 0;
        const hasOfficial =
          Boolean(pin.hasOfficialTags) ||
          hasOfficialTopics ||
          (Array.isArray(pin.artistTags) && pin.artistTags.length > 0);
        if (hasOfficialTopics) {
          const addOfficial = (arr, multiplier) => {
            arr.forEach((raw) => {
              const clean = String(raw || "").trim().toLowerCase();
              if (!clean || clean.length < 2 || clean === "original") return;
              tagCounts.set(clean, (tagCounts.get(clean) || 0) + weight * multiplier);
            });
          };
          addOfficial(officialCharTags, 2);
          addOfficial(officialSeriesTags, 1.5);
          return;
        }
        if (!hasOfficial && pin.title) {
          const titleTag = pin.title.trim().toLowerCase().replace(/\s+/g, "_");
          if (titleTag && titleTag.length > 2 && this.isThematicTag(titleTag)) {
            tagCounts.set(titleTag, (tagCounts.get(titleTag) || 0) + weight * 2);
          }
        }
        if (Array.isArray(pin.tags)) {
          pin.tags.forEach((t) => {
            const raw = typeof t === "string" ? t : t.query || t.label;
            if (!raw) return;
            const clean = raw.trim().toLowerCase();
            const m = clean.match(/^(.+)\(([^)]+)\)$/);
            if (m && this.isThematicTag(clean)) {
              tagCounts.set(clean, (tagCounts.get(clean) || 0) + weight);
              const inner = m[2].trim();
              const outer = m[1].replace(/_+$/, "").trim();
              if (/^(series|game|anime|manga|novel)$/i.test(inner)) {
                if (outer.length >= 3 && this.isThematicTag(outer)) {
                  tagCounts.set(outer, (tagCounts.get(outer) || 0) + weight);
                }
              } else if (inner.length >= 3 && this.isThematicTag(inner)) {
                tagCounts.set(inner, (tagCounts.get(inner) || 0) + weight);
              }
            } else if (m) {
              const inner = m[2].trim();
              const outer = m[1].replace(/_+$/, "").trim();
              if (/^(cosplay|style|medium)$/i.test(inner) && outer.length >= 3 && this.isThematicTag(outer)) {
                tagCounts.set(outer, (tagCounts.get(outer) || 0) + weight);
              }
            }
          });
        }
      });
    };

    processTags(saved, 3);
    processTags(viewed, 1);

    const searches = this.getRecentSearches();
    searches.forEach((s) => {
      const clean = (s || "").trim().toLowerCase();
      if (clean && clean.length > 2 && this.isThematicTag(clean)) {
        tagCounts.set(clean, (tagCounts.get(clean) || 0) + 2);
      }
    });

    const sorted = [...tagCounts.entries()]
      .filter(([_, score]) => score >= 4)
      .sort((a, b) => b[1] - a[1])
      .map(([tag]) => tag);

    return sorted.slice(0, 24);
  }
}
