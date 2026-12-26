import { isCharacterTag } from "../utils/storage.utils.js?v=6.24";
import { deriveSafebooruThumbnailUrl } from "../../core/services/network.service.js?v=6.33";

const decodeHtmlEntities = (str) => {
  if (typeof str !== "string" || !str.includes("&")) return str || "";
  return str
    .replace(/&#039;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
};

const parseSafeHttpUrl = (url) => {
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 1024 || /[\x00-\x1f\x7f]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.username || parsed.password) return null;
    return parsed;
  } catch {
    return null;
  }
};

export const isSafeHttpUrl = (url) => Boolean(parseSafeHttpUrl(url));

export const isSafeMediaUrl = (url) => {
  const parsed = parseSafeHttpUrl(url);
  if (!parsed) return false;
  const host = parsed.hostname.toLowerCase();
  return host === "safebooru.org" || host.endsWith(".safebooru.org");
};

const normalizeSafeMediaUrl = (url) => {
  const parsed = parseSafeHttpUrl(url);
  if (!parsed) return "";
  const host = parsed.hostname.toLowerCase();
  if (host !== "safebooru.org" && !host.endsWith(".safebooru.org")) return "";
  parsed.protocol = "https:";
  return parsed.toString();
};

const normalizeTagList = (list) => {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const val = decodeHtmlEntities(typeof raw === "object" ? raw?.query || raw?.label || "" : String(raw || ""))
      .trim()
      .toLowerCase();
    if (val && val.length > 1 && !seen.has(val)) {
      seen.add(val);
      out.push(val);
    }
  }
  return out;
};

export class PinModel {
  constructor(data = {}) {
    const fallbackId = (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function")
      ? crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    this.id = String(data.id || fallbackId);
    const rawTitle = data.title || (data.author ? `Illustration by ${data.author}` : "Digital Illustration");
    this.title = decodeHtmlEntities(rawTitle);
    this.character = data.character || "";
    const rawImg = data.previewUrl || data.image || data.sampleUrl || data.fullUrl || "";
    this.previewUrl = normalizeSafeMediaUrl(rawImg);
    this.sampleUrl = normalizeSafeMediaUrl(data.sampleUrl) || this.previewUrl;
    this.fullUrl = normalizeSafeMediaUrl(data.fullUrl) || this.sampleUrl || this.previewUrl;
    this.hasSample = typeof data.hasSample === "boolean"
      ? data.hasSample
      : !(/\/images\//i.test(this.sampleUrl) && !/\/samples\//i.test(this.sampleUrl));
    const derivedThumb = deriveSafebooruThumbnailUrl(this.previewUrl || this.sampleUrl || this.fullUrl);
    this.thumbnailUrl = normalizeSafeMediaUrl(data.thumbnailUrl) || normalizeSafeMediaUrl(derivedThumb) || this.previewUrl;
    this.width = Number(data.width) || 1200;
    this.height = Number(data.height) || 1600;
    this.tags = Array.isArray(data.tags)
      ? data.tags.map((t) => decodeHtmlEntities(typeof t === "object" ? t.query || t.label || "" : String(t))).filter(Boolean)
      : [];
    this.characterTags = normalizeTagList(data.characterTags || data.character_tags);
    this.seriesTags = normalizeTagList(data.seriesTags || data.series_tags);
    this.artistTags = normalizeTagList(data.artistTags || data.artist_tags);
    this.hasOfficialTags = Boolean(
      data.hasOfficialTags ||
      Array.isArray(data.character_tags) ||
      Array.isArray(data.series_tags) ||
      Array.isArray(data.artist_tags) ||
      this.characterTags.length > 0 ||
      this.seriesTags.length > 0 ||
      this.artistTags.length > 0
    );
    if (this.tags.length === 0 && this.title && !this.title.includes("Illustration by") && this.title !== "Digital Illustration") {
      const matchSeries = this.title.match(/^(.+?)\s*\(([^)]+)\)$/);
      if (matchSeries) {
        this.tags = [
          matchSeries[1].trim().toLowerCase().replace(/\s+/g, "_"),
          matchSeries[2].trim().toLowerCase().replace(/\s+/g, "_")
        ].filter((t) => t.length > 1);
      } else {
        const cleanTitleTag = this.title.trim().toLowerCase().replace(/\s+/g, "_");
        if (cleanTitleTag.length > 1) {
          this.tags = [cleanTitleTag];
        }
      }
    }
    this.author = decodeHtmlEntities(data.author || "Visual Artist");
    const parsedAuthorHref = parseSafeHttpUrl(data.authorHref);
    this.authorHref = parsedAuthorHref
      ? parsedAuthorHref.toString()
      : (this.author && /^@[a-zA-Z0-9_]{1,50}$/.test(this.author) ? `https://x.com/${encodeURIComponent(this.author.slice(1))}` : "");
    const parsedSource = parseSafeHttpUrl(data.source);
    this.source = parsedSource ? parsedSource.toString() : this.fullUrl;
    this.sourceDomain = (this.source || this.authorHref)
      ? this.deriveDomain(this.source || this.authorHref)
      : (data.sourceDomain === "Digital Illustration" ? "Digital Illustration" : "safebooru.org");
    this.createdAt = data.createdAt || new Date().toISOString();
    const defaultKey = this.id.startsWith("sb_") ? this.id : `sb_${this.id}`;
    this.artworkKey = data.artworkKey || defaultKey;
  }

  deriveDomain(url) {
    if (!url || typeof url !== "string") return "safebooru.org";
    try {
      const parsed = new URL(url);
      return parsed.hostname.replace(/^www\./, "");
    } catch {
      return "safebooru.org";
    }
  }

  toCompact() {
    const compact = {
      id: this.id,
      title: this.title,
      image: this.previewUrl || this.sampleUrl || this.fullUrl,
      width: this.width,
      height: this.height
    };
    const defaultKey = this.id.startsWith("sb_") ? this.id : `sb_${this.id}`;
    if (this.artworkKey && this.artworkKey !== defaultKey) {
      compact.artworkKey = this.artworkKey;
    }
    if (this.character) {
      compact.character = this.character;
    }
    if (this.thumbnailUrl && this.thumbnailUrl !== compact.image) {
      compact.thumbnailUrl = this.thumbnailUrl;
    }
    if (this.fullUrl && this.fullUrl !== compact.image) {
      compact.fullUrl = this.fullUrl;
    }
    if (this.author && this.author !== "Visual Artist") {
      compact.author = this.author;
    }
    if (this.authorHref && isSafeHttpUrl(this.authorHref)) {
      compact.authorHref = this.authorHref;
    }
    if (this.sourceDomain) {
      compact.sourceDomain = this.sourceDomain;
    }
    if (this.source && this.source !== compact.image && this.source !== this.fullUrl) {
      compact.source = this.source;
    }
    if (Array.isArray(this.tags) && this.tags.length > 0) {
      compact.tags = this.tags
        .map((t) => (typeof t === "object" ? t.query || t.label || "" : String(t)).trim().toLowerCase().replace(/\s+/g, "_"))
        .filter((t) => t.length > 1 && !/^\d+$/.test(t))
        .slice(0, 16);
    }
    if (Array.isArray(this.characterTags) && this.characterTags.length > 0) {
      compact.characterTags = this.characterTags.slice(0, 8);
    }
    if (Array.isArray(this.seriesTags) && this.seriesTags.length > 0) {
      compact.seriesTags = this.seriesTags.slice(0, 6);
    }
    if (Array.isArray(this.artistTags) && this.artistTags.length > 0) {
      compact.artistTags = this.artistTags.slice(0, 4);
    }
    if (this.hasOfficialTags) {
      compact.hasOfficialTags = true;
    }
    return compact;
  }

  static fromSafebooru(item) {
    const rawTags = decodeHtmlEntities(item.tags || "")
      .split(" ")
      .map((t) => t.trim())
      .filter((t) => t.length > 1);

    const hasOfficialCategories =
      Array.isArray(item.character_tags) ||
      Array.isArray(item.series_tags) ||
      Array.isArray(item.artist_tags);
    const characterTags = normalizeTagList(item.character_tags);
    const seriesTags = normalizeTagList(item.series_tags);
    const artistTags = normalizeTagList(item.artist_tags);

    const src = (item.source || "").trim();
    const parsedSrc = parseSafeHttpUrl(src);
    const srcHost = parsedSrc ? parsedSrc.hostname.toLowerCase().replace(/^www\./, "") : "";
    const srcPath = parsedSrc ? parsedSrc.pathname : "";
    const isXHost = srcHost === "twitter.com" || srcHost === "x.com" || srcHost === "mobile.twitter.com" || srcHost === "mobile.x.com";
    const isBskyHost = srcHost === "bsky.app";
    const isPixivHost = srcHost === "pixiv.net" || srcHost.endsWith(".pixiv.net") || srcHost === "pximg.net" || srcHost.endsWith(".pximg.net");
    const isArtstationHost = srcHost === "artstation.com";
    const isDeviantArtHost = srcHost === "deviantart.com" || srcHost.endsWith(".deviantart.com");
    const isLofterHost = srcHost.endsWith(".lofter.com") && srcHost.length > ".lofter.com".length;

    let authorName = item.artist ? (item.artist.startsWith("@") ? item.artist : `@${item.artist}`) : "";
    let authorHref = `https://safebooru.org/index.php?page=post&s=view&id=${item.id}`;
    let domain = "safebooru.org";

    const explicitArtistTag = rawTags.find((t) => t.endsWith("_(artist)"));
    if (!authorName && explicitArtistTag) {
      const cleanArtist = explicitArtistTag.replace(/_\(artist\)$/, "");
      authorName = `@${cleanArtist}`;
      authorHref = `https://safebooru.org/index.php?page=post&s=list&tags=${encodeURIComponent(explicitArtistTag)}`;
    }

    if (!authorName && isXHost) {
      const match = srcPath.match(/^\/([a-zA-Z0-9_]{1,50})(?:\/|$)/);
      if (match && match[1] && !/^(?:i|home|intent|search|hashtag|explore)$/i.test(match[1])) {
        authorName = `@${match[1]}`;
        authorHref = `https://x.com/${encodeURIComponent(match[1])}`;
        domain = "x.com";
      }
    } else if (!authorName && isBskyHost && srcPath.startsWith("/profile/")) {
      const match = srcPath.match(/^\/profile\/([^/?#]+)/);
      if (match && match[1]) {
        domain = "bsky.app";
        authorHref = parsedSrc.toString();
        if (!match[1].startsWith("did:plc:")) {
          authorName = `@${match[1]}`;
        }
      }
    } else if (!authorName && isPixivHost) {
      domain = "pixiv.net";
      authorName = artistTags[0] ? `@${artistTags[0]}` : "Pixiv Artist";
      const pixivMatch = parsedSrc.toString().match(/(?:artworks\/|illust_id=|\/|_)(\d{6,12})(?:_p|\.|$)/);
      authorHref = pixivMatch ? `https://www.pixiv.net/artworks/${pixivMatch[1]}` : parsedSrc.toString();
    } else if (!authorName && isArtstationHost) {
      const match = srcPath.match(/^\/([a-zA-Z0-9_-]{1,60})(?:\/|$)/);
      if (match && match[1] && !/^(?:artwork|search|projects|marketplace)$/i.test(match[1])) {
        authorName = `@${match[1]}`;
        authorHref = `https://www.artstation.com/${encodeURIComponent(match[1])}`;
        domain = "artstation.com";
      }
    } else if (!authorName && isDeviantArtHost) {
      const match = srcPath.match(/^\/([a-zA-Z0-9_-]{1,60})(?:\/|$)/);
      if (match && match[1]) {
        authorName = `@${match[1]}`;
        authorHref = `https://www.deviantart.com/${encodeURIComponent(match[1])}`;
        domain = "deviantart.com";
      }
    } else if (!authorName && isLofterHost) {
      const sub = srcHost.slice(0, -".lofter.com".length);
      if (/^[a-z0-9_-]{1,60}$/.test(sub)) {
        domain = "lofter.com";
        authorName = `@${sub}`;
        authorHref = `https://${sub}.lofter.com`;
      }
    }

    if (!authorName && artistTags[0]) {
      authorName = `@${artistTags[0]}`;
      authorHref = `https://safebooru.org/index.php?page=post&s=list&tags=${encodeURIComponent(artistTags[0])}`;
    } else if (!authorName && item.owner && item.owner !== "danbooru" && !/^\d+$/.test(item.owner)) {
      authorName = `@${item.owner}`;
    }

    const nonOriginalSeries = seriesTags.filter((t) => t !== "original");
    const isOriginalWork = seriesTags.includes("original") || rawTags.some((t) => t.toLowerCase() === "original");

    let filteredTags = null;
    const getFilteredTags = () => {
      if (!filteredTags) filteredTags = rawTags.filter(isCharacterTag);
      return filteredTags;
    };
    const getTitlePool = () => {
      const filtered = getFilteredTags();
      const artistSlug = authorName.startsWith("@") ? authorName.slice(1).toLowerCase() : "";
      const candidates = filtered.filter((t) => {
        const lower = t.toLowerCase();
        if (lower === "original") return false;
        if (explicitArtistTag && t === explicitArtistTag) return false;
        if (artistSlug && lower === artistSlug) return false;
        return true;
      });
      return candidates.length > 0 ? candidates : filtered;
    };

    let characterTag = item.character ? decodeHtmlEntities(item.character) : "";
    if (!characterTag) {
      if (characterTags[0]) {
        characterTag = characterTags[0];
      } else if (nonOriginalSeries[0]) {
        characterTag = nonOriginalSeries[0];
      } else if (!hasOfficialCategories) {
        const titlePool = getTitlePool();
        characterTag =
          titlePool.find((t) => t.includes("(") && t.includes(")")) ||
          titlePool.find((t) => /^(princess|queen|king|lord|lady)_/i.test(t)) ||
          titlePool.find((t) => t.includes("_") && !t.includes(":") && t !== "triforce") ||
          titlePool[0] ||
          "Anime Art";
      } else {
        const titlePool = getTitlePool();
        characterTag =
          titlePool.find((t) => t.includes("(") && t.includes(")")) ||
          artistTags[0] ||
          (isOriginalWork ? "Original" : "Anime Art");
      }
    }

    const cleanTitle = characterTag
      .replace(/&#039;/g, "'")
      .replace(/&amp;/g, "&")
      .replace(/_/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());

    const fileUrl = item.file_url || (item.directory && item.image ? `https://safebooru.org/images/${item.directory}/${item.image}` : "");
    const sampleUrl = item.sample_url || (item.sample && item.directory && item.image ? `https://safebooru.org/samples/${item.directory}/sample_${item.image.replace(/\.[^.]+$/, ".jpg")}` : fileUrl);
    const hasSample = Boolean(item.sample) || /\/samples\//i.test(sampleUrl);
    const derivedThumb = item.directory && item.image && !/\.gif$/i.test(item.image)
      ? `https://safebooru.org/thumbnails/${item.directory}/thumbnail_${item.image.replace(/\.[^.]+$/, ".jpg")}`
      : "";
    const thumbUrl = item.preview_url || derivedThumb || deriveSafebooruThumbnailUrl(sampleUrl || fileUrl) || "";
    const full = fileUrl || sampleUrl || thumbUrl;
    const preview = sampleUrl || thumbUrl || fileUrl;

    let formattedTags;
    if (hasOfficialCategories) {
      const ordered = [];
      const seenOrdered = new Set();
      const pushTag = (t) => {
        const key = t.toLowerCase();
        if (!seenOrdered.has(key)) {
          seenOrdered.add(key);
          ordered.push(t);
        }
      };
      characterTags.forEach(pushTag);
      seriesTags.forEach(pushTag);
      artistTags.forEach(pushTag);
      rawTags.forEach(pushTag);
      formattedTags = ordered.slice(0, 16);
    } else {
      const filtered = getFilteredTags();
      const thematicSet = new Set(filtered);
      const prioritizedThematic = [
        ...filtered.filter((t) => t.includes("(") && t.includes(")")),
        ...filtered.filter((t) => !(t.includes("(") && t.includes(")")) && t.toLowerCase() !== "original"),
        ...filtered.filter((t) => t.toLowerCase() === "original")
      ];
      const nonThematicTags = rawTags.filter((t) => !thematicSet.has(t));
      formattedTags = [...prioritizedThematic, ...nonThematicTags].slice(0, 16);
    }

    if (!authorName) {
      authorName = "Digital Artist";
      domain = "Digital Illustration";
    }

    let artworkKey = "";
    if (isPixivHost && parsedSrc) {
      const pm = parsedSrc.toString().match(/(?:artworks\/|illust_id=|\/|_)(\d{6,12})(?:_p|\.|$)/);
      if (pm && pm[1]) {
        artworkKey = `pixiv_${pm[1]}`;
      }
    } else if (isXHost) {
      const tm = srcPath.match(/^\/[^/]+\/status\/(\d+)/i);
      if (tm && tm[1]) {
        artworkKey = `x_${tm[1]}`;
      }
    }
    if (!artworkKey && item.hash) {
      artworkKey = `hash_${item.hash}`;
    }
    if (!artworkKey) {
      artworkKey = `sb_${item.id}`;
    }

    return new PinModel({
      id: `sb_${item.id}`,
      artworkKey,
      title: cleanTitle,
      character: characterTag,
      previewUrl: preview,
      thumbnailUrl: thumbUrl || preview,
      fullUrl: full,
      sampleUrl: sampleUrl,
      hasSample,
      width: Number(item.width) || 1200,
      height: Number(item.height) || 1600,
      tags: formattedTags,
      characterTags,
      seriesTags,
      artistTags,
      hasOfficialTags: hasOfficialCategories,
      author: authorName,
      authorHref: isSafeHttpUrl(authorHref) ? authorHref : `https://safebooru.org/index.php?page=post&s=view&id=${item.id}`,
      source: isSafeHttpUrl(authorHref) && domain === "pixiv.net" ? authorHref : (isSafeHttpUrl(src) ? src : (isSafeHttpUrl(authorHref) ? authorHref : `https://safebooru.org/index.php?page=post&s=view&id=${item.id}`)),
      sourceDomain: domain,
      createdAt: item.change ? new Date(item.change * 1000).toISOString() : new Date().toISOString()
    });
  }
}
