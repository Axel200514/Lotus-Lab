if ("serviceWorker" in navigator && window.isSecureContext) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

window.__lotusPwaBootstrapReady = true;
window.__lotusDeferredPrompt = null;
window.__lotusAppInstalled = false;

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  window.__lotusDeferredPrompt = event;
  window.dispatchEvent(new CustomEvent("lotus:pwa-prompt-ready"));
});

window.addEventListener("appinstalled", () => {
  window.__lotusDeferredPrompt = null;
  window.__lotusAppInstalled = true;
});
