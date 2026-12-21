import { NetworkService } from "./network.service.js?v=6.33";

export class HttpService {
  static shouldSkipTelemetry(url, trackNetwork = true) {
    if (trackNetwork === false) return true;
    const raw = typeof url === "string" ? url : String(url || "");
    if (/\/api\/trending(?:[?#]|$)/i.test(raw)) return true;
    if (/^https?:\/\/translate\.googleapis\.com\//i.test(raw)) return true;
    return false;
  }

  static async fetchWithTimeout(url, options = {}) {
    const adaptiveTimeout = NetworkService.getAdaptiveConfig().timeoutMs;
    const { timeoutMs = adaptiveTimeout, signal = null, trackNetwork = true, ...fetchOptions } = options;
    const skipTelemetry = HttpService.shouldSkipTelemetry(url, trackNetwork);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    const onAbort = () => controller.abort();

    if (signal) {
      if (signal.aborted) {
        clearTimeout(timeoutId);
        controller.abort();
      } else {
        signal.addEventListener("abort", onAbort, { once: true });
      }
    }

    const startTime = typeof performance !== "undefined" ? performance.now() : Date.now();
    try {
      const response = await fetch(url, {
        ...fetchOptions,
        signal: controller.signal
      });
      if (!skipTelemetry) {
        const elapsed = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime;
        if (response.ok) {
          NetworkService.recordFetchSample(elapsed, false);
        } else if (response.status === 429 || response.status >= 500) {
          NetworkService.recordFetchSample(elapsed, true);
        }
      }
      return response;
    } catch (err) {
      if (!skipTelemetry && !(signal && signal.aborted)) {
        const elapsed = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime;
        NetworkService.recordFetchSample(elapsed, true);
      }
      throw err;
    } finally {
      clearTimeout(timeoutId);
      if (signal) {
        signal.removeEventListener("abort", onAbort);
      }
    }
  }
}
