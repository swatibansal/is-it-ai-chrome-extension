// Background worker: registers the right-click entries, hands a click to the popup through
// chrome.storage.session, and clears the toolbar badge when a tab navigates.
importScripts("lib.js");
const { pendingRequestFromMenuClick, MENU_PASSAGE, MENU_IMAGE } = self.ContentEvidence;
const DEFAULT_TITLE = "IsItAI: check this page";
const quiet = p => p.catch(() => {});

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: MENU_PASSAGE, title: "Check this passage with IsItAI", contexts: ["selection"] });
    chrome.contextMenus.create({ id: MENU_IMAGE, title: "Verify this image with IsItAI", contexts: ["image"] });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const req = pendingRequestFromMenuClick(info, tab, Date.now());
  if (!req) return;
  const tabId = tab.id;
  if (req.error === "not-http") {
    await quiet(chrome.action.setBadgeBackgroundColor({ tabId, color: "#b91c1c" }));
    await quiet(chrome.action.setBadgeText({ tabId, text: "!" }));
    await quiet(chrome.action.setTitle({ tabId, title: "IsItAI: only http(s) images can be read here. Save the image and use the Image tab." }));
    return;
  }
  await chrome.storage.session.set({ pendingRequest: req });
  await quiet(chrome.action.setBadgeBackgroundColor({ tabId, color: "#4f46e5" }));
  await quiet(chrome.action.setBadgeText({ tabId, text: "…" }));
  await quiet(chrome.action.setTitle({ tabId, title: "IsItAI: click to see the result" }));
  // Chrome 127+ opens the popup directly; older versions leave the badge as the prompt.
  if (chrome.action.openPopup) await quiet(chrome.action.openPopup());
});

chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === "loading") {
    quiet(chrome.action.setBadgeText({ tabId, text: "" }));
    quiet(chrome.action.setTitle({ tabId, title: DEFAULT_TITLE }));
  }
});
