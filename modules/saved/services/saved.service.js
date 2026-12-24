import { StorageUtils } from "../../shared/utils/storage.utils.js?v=6.24";
import { PinModel } from "../../shared/models/pin.model.js?v=6.33";

const MAX_IMPORT_PINS = 2000;
const MAX_TOTAL_PINS = 2500;
const MAX_URL_LENGTH = 1024;

const normalizeArtworkKey = (id, artworkKey) => {
  if (artworkKey) return artworkKey;
  const strId = String(id || "");
  if (!strId) return "";
  return strId.startsWith("sb_") ? strId : `sb_${strId}`;
};

export class SavedService {
  getSavedPins() {
    const rawList = StorageUtils.getSavedPins();
    return rawList.map((item) => new PinModel(item));
  }

  isSaved(pinId) {
    return StorageUtils.isSaved(pinId);
  }

  toggleSave(pin) {
    return StorageUtils.toggleSave(pin);
  }

  removePins(pinIds = []) {
    const idSet = new Set(Array.from(pinIds || [], (id) => String(id)));
    if (idSet.size === 0) {
      const total = StorageUtils.getSavedPins().length;
      return { removedCount: 0, remainingCount: total };
    }
    const currentPins = StorageUtils.getSavedPins();
    const remaining = currentPins.filter((p) => !idSet.has(String(p.id)));
    const removedCount = currentPins.length - remaining.length;
    if (removedCount > 0) {
      StorageUtils.setSavedPins(remaining);
      StorageUtils.clearIdeasCache();
    }
    return { removedCount, remainingCount: remaining.length };
  }

  clearAll() {
    const currentPins = StorageUtils.getSavedPins();
    const removedCount = currentPins.length;
    if (removedCount > 0) {
      StorageUtils.setSavedPins([]);
      StorageUtils.clearIdeasCache();
    }
    return { removedCount, remainingCount: 0 };
  }

  importPins(importedData) {
    let pinList = [];
    if (importedData && typeof importedData === "object" && !Array.isArray(importedData)) {
      if (importedData.app && importedData.app !== "Lotus") {
        throw new Error("Invalid format: collection does not match Lotus signature");
      }
      if (Array.isArray(importedData.pins)) {
        pinList = importedData.pins;
      } else {
        throw new Error("Invalid format: collection has no pins");
      }
    } else if (Array.isArray(importedData)) {
      pinList = importedData;
    } else {
      throw new Error("Invalid format: expected a Lotus collection (.json)");
    }

    if (pinList.length > MAX_IMPORT_PINS) {
      throw new Error(`Collection exceeds the ${MAX_IMPORT_PINS} pins limit per import`);
    }

    const currentPins = StorageUtils.getSavedPins();
    const existingIds = new Set(currentPins.map((p) => String(p.id)));
    const existingArtKeys = new Set(
      currentPins.map((p) => normalizeArtworkKey(p.id, p.artworkKey)).filter(Boolean)
    );

    const newPins = [];
    let duplicateCount = 0;
    let invalidCount = 0;

    for (const raw of pinList) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        invalidCount++;
        continue;
      }

      const rawImg = raw.previewUrl || raw.image || raw.sampleUrl || raw.fullUrl || "";
      const cleanImg = typeof rawImg === "string" ? rawImg.trim() : "";
      if (!cleanImg || cleanImg.length > MAX_URL_LENGTH || !/^https?:\/\//i.test(cleanImg)) {
        invalidCount++;
        continue;
      }

      const strId = String(raw.id || "");
      const artKey = normalizeArtworkKey(strId, raw.artworkKey);

      if ((strId && existingIds.has(strId)) || (artKey && existingArtKeys.has(artKey))) {
        duplicateCount++;
        continue;
      }

      if (currentPins.length + newPins.length >= MAX_TOTAL_PINS) {
        throw new Error(`Collection limit reached (${MAX_TOTAL_PINS} saved pins max)`);
      }

      const model = new PinModel(raw);
      if (!model.previewUrl) {
        invalidCount++;
        continue;
      }

      if (model.id) {
        existingIds.add(String(model.id));
      }
      if (model.artworkKey) {
        existingArtKeys.add(model.artworkKey);
      }
      newPins.push(model.toCompact());
    }

    if (newPins.length > 0) {
      const compactedCurrent = currentPins.map((p) => new PinModel(p).toCompact());
      const merged = [...newPins, ...compactedCurrent];
      try {
        StorageUtils.setSavedPins(merged);
      } catch {
        throw new Error("Local storage quota exceeded");
      }
      StorageUtils.clearIdeasCache();
    }

    return {
      addedCount: newPins.length,
      duplicateCount,
      invalidCount,
      skippedCount: duplicateCount + invalidCount,
      totalCount: currentPins.length + newPins.length
    };
  }

  exportCollection() {
    const pins = StorageUtils.getSavedPins();
    if (pins.length === 0) return 0;

    const compactPins = pins.map((p) => {
      const model = p instanceof PinModel ? p : new PinModel(p);
      return model.toCompact();
    });

    const payload = {
      app: "Lotus",
      version: 2,
      count: compactPins.length,
      pins: compactPins
    };
    const jsonStr = JSON.stringify(payload, null, 2);
    const blob = new Blob([jsonStr], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const dateStr = new Date().toISOString().slice(0, 10);
    const randomSuffix = Math.random().toString(36).substring(2, 6);
    const a = document.createElement("a");
    a.href = url;
    a.download = `lotus-collection-${dateStr}-${randomSuffix}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return compactPins.length;
  }
}
