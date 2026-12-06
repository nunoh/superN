// Make the embedded page feel like an app: no text selection outside
// form fields, and zoom can go above 100% but never below it.
const NO_SELECT_CSS = `
  *, *::before, *::after { -webkit-user-select: none !important; user-select: none !important; }
  input, textarea, select, [contenteditable], [contenteditable] * {
    -webkit-user-select: text !important; user-select: text !important;
  }
`;

async function appLike(frame) {
  try {
    const tab = await browser.tabs.getCurrent();
    if (!tab) return;
    const clamp = (zoom) => { if (zoom < 1) browser.tabs.setZoom(tab.id, 1).catch(() => {}); };
    browser.tabs.onZoomChange.addListener((change) => {
      if (change.tabId === tab.id) clamp(change.newZoomFactor);
    });
    clamp(await browser.tabs.getZoom(tab.id));
    // The load event fires again on every navigation inside the frame.
    frame.addEventListener("load", () => {
      try {
        browser.scripting.insertCSS({
          target: { tabId: tab.id, frameIds: [browser.runtime.getFrameId(frame)] },
          css: NO_SELECT_CSS,
        }).catch(() => {});
      } catch (_) {}
    });
  } catch (_) {}
}

(async function () {
  try {
    const { newTabUrl, newTabMode } = await browser.storage.local.get([
      "newTabUrl", "newTabMode",
    ]);
    if (typeof newTabUrl === "string" && newTabUrl.trim()) {
      const url = new URL(newTabUrl);
      if (["http:", "https:"].includes(url.protocol)) {
        if (newTabMode === "redirect") {
          location.replace(url.href);
          return;
        }
        // Keep the registered new-tab document as the top-level page so the
        // browser leaves its address bar empty and ready for a search.
        const frame = document.createElement("iframe");
        frame.title = "New tab page";
        frame.referrerPolicy = "no-referrer";
        frame.setAttribute("sandbox", [
          "allow-scripts", "allow-same-origin", "allow-forms", "allow-modals",
          "allow-popups", "allow-popups-to-escape-sandbox", "allow-downloads",
          "allow-top-navigation-by-user-activation",
          "allow-storage-access-by-user-activation",
        ].join(" "));
        frame.src = url.href;
        document.body.appendChild(frame);
        appLike(frame);
        return;
      }
    }
  } catch (_) {}
  document.querySelector("#fallback").hidden = false;
})();
