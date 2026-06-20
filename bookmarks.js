const state = {
  bookmarkBar: null,
  folderStack: [],
  allBookmarks: [],
  mode: "flow",
  query: "",
  theme: "default"
};

const elements = {
  summary: document.querySelector("#summary"),
  searchInput: document.querySelector("#searchInput"),
  flowView: document.querySelector("#flowView"),
  folderView: document.querySelector("#folderView"),
  emptyState: document.querySelector("#emptyState"),
  refreshButton: document.querySelector("#refreshButton"),
  openTabButton: document.querySelector("#openTabButton"),
  themeButtons: Array.from(document.querySelectorAll(".theme-button")),
  modeButtons: Array.from(document.querySelectorAll(".mode-button"))
};

const hasChromeBookmarks =
  typeof chrome !== "undefined" &&
  chrome.bookmarks &&
  typeof chrome.bookmarks.getTree === "function";

const hasChromeStorage =
  typeof chrome !== "undefined" &&
  chrome.storage &&
  chrome.storage.local;

const hasChromeTabs =
  typeof chrome !== "undefined" &&
  chrome.tabs &&
  typeof chrome.tabs.update === "function";

const pageParams = new URLSearchParams(window.location.search);
const viewMode = pageParams.get("view");
const sourceTabId = Number.parseInt(pageParams.get("sourceTabId") || "", 10);
const ICON_CACHE_KEY = "parallelBookmarksIconCache";
const THEME_KEY = "parallelBookmarksTheme";
const ICON_CACHE_MAX_ENTRIES = 2500;
const THEME_OPTIONS = ["default", "cool", "cute", "fresh"];
const THEME_MESSAGE_KEYS = {
  default: "themeDefault",
  cool: "themeCool",
  cute: "themeCute",
  fresh: "themeFresh"
};

const fallbackMessages = {
  extensionName: "Parallel Bookmarks View",
  extensionShortName: "Parallel Bookmarks",
  loading: "Loading...",
  loadFailed: "Failed to load",
  displayMode: "Display mode",
  flowMode: "Flow columns",
  folderMode: "By folder",
  searchBookmarks: "Search bookmarks",
  searchPlaceholder: "Search title, URL, or folder",
  themeSelector: "Theme",
  themeDefault: "Original",
  themeCool: "Cool",
  themeCute: "Cute",
  themeFresh: "Fresh",
  openInTab: "Open in tab",
  refresh: "Refresh",
  refreshIcons: "Refresh site icons",
  emptyTitle: "No matching bookmarks",
  emptyHint: "Try another keyword.",
  unnamedBookmark: "Untitled bookmark",
  bookmarkHeading: "Bookmarks",
  rootFolder: "Root",
  bookmarkCount: "$1 items",
  matchedBookmarkCount: "$1 / $2 items",
  folderSubtitle: "$1 · $2 items",
  folderItemCount: "$1 items",
  backToParent: "Back",
  openBookmark: "Open",
  editBookmark: "Edit",
  copyUrl: "Copy URL",
  refreshBookmarkIcon: "Refresh icon",
  deleteBookmark: "Delete",
  editTitle: "Edit bookmark",
  bookmarkTitle: "Name",
  bookmarkUrl: "URL",
  save: "Save",
  cancel: "Cancel",
  confirmDeleteBookmark: "Delete \"$1\"?",
  operationFailed: "Operation failed",
  demoStressBookmark: "Stress test bookmark $1",
  demoBookmarksBar: "Bookmarks bar",
  demoBookmark: "Example bookmark $1",
  demoTools: "Tools",
  demoTool: "Example tool $1",
  demoDevResources: "Developer resources",
  demoResource: "Example resource $1",
  demoFavorites: "Favorites",
  demoFavorite: "Example favorite $1",
  demoLongList: "Long preview list",
  demoOtherBookmarks: "Other bookmarks",
  demoOther: "Example other $1"
};

function formatFallback(template, substitutions = []) {
  return substitutions.reduce(
    (text, value, index) => text.replaceAll(`$${index + 1}`, value),
    template
  );
}

function t(key, substitutions = []) {
  const values = Array.isArray(substitutions) ? substitutions : [substitutions];
  if (
    typeof chrome !== "undefined" &&
    chrome.i18n &&
    typeof chrome.i18n.getMessage === "function"
  ) {
    const message = values.length
      ? chrome.i18n.getMessage(key, values)
      : chrome.i18n.getMessage(key);
    if (message) {
      return message;
    }
  }

  return formatFallback(fallbackMessages[key] || key, values);
}

function normalizeTheme(theme) {
  return THEME_OPTIONS.includes(theme) ? theme : "default";
}

function themeLabel(theme) {
  return t(THEME_MESSAGE_KEYS[normalizeTheme(theme)]);
}

function setTheme(theme, options = {}) {
  const normalizedTheme = normalizeTheme(theme);
  state.theme = normalizedTheme;

  THEME_OPTIONS.forEach((themeName) => {
    const className = `theme-${themeName}`;
    document.documentElement.classList.toggle(className, themeName === normalizedTheme);
    document.body.classList.toggle(className, themeName === normalizedTheme);
  });

  elements.themeButtons.forEach((button) => {
    const isActive = button.dataset.theme === normalizedTheme;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });

  if (options.persist === false || !hasChromeStorage) {
    return;
  }

  chrome.storage.local.set({ [THEME_KEY]: normalizedTheme }, () => {});
}

function loadTheme() {
  const requestedTheme = pageParams.get("theme");
  if (requestedTheme) {
    setTheme(requestedTheme, { persist: false });
    return Promise.resolve();
  }

  if (!hasChromeStorage) {
    setTheme("default", { persist: false });
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    chrome.storage.local.get([THEME_KEY], (result) => {
      const savedTheme = chrome.runtime && chrome.runtime.lastError ? "default" : result[THEME_KEY];
      setTheme(savedTheme, { persist: false });
      resolve();
    });
  });
}

function applyStaticI18n() {
  const language =
    typeof chrome !== "undefined" &&
    chrome.i18n &&
    typeof chrome.i18n.getUILanguage === "function"
      ? chrome.i18n.getUILanguage()
      : "en";

  document.documentElement.lang = language && language.startsWith("zh") ? "zh-CN" : "en";
  document.title = t("extensionName");
  document.querySelector(".brand").setAttribute("aria-label", t("extensionName"));
  document.querySelector(".brand-copy h1").textContent = t("extensionShortName");
  document.querySelector(".mode-switch").setAttribute("aria-label", t("displayMode"));
  document.querySelector('[data-mode="flow"]').textContent = t("flowMode");
  document.querySelector('[data-mode="folders"]').textContent = t("folderMode");
  document.querySelector(".mode-switch").classList.add("is-hidden");
  document.querySelector(".search-box").setAttribute("aria-label", t("searchBookmarks"));
  elements.searchInput.placeholder = t("searchPlaceholder");
  const themeSwitch = document.querySelector(".theme-switch");
  themeSwitch.setAttribute("aria-label", t("themeSelector"));
  elements.themeButtons.forEach((button) => {
    const label = themeLabel(button.dataset.theme);
    button.title = label;
    button.setAttribute("aria-label", label);
  });
  elements.openTabButton.title = t("openInTab");
  elements.openTabButton.setAttribute("aria-label", t("openInTab"));
  elements.refreshButton.title = t("refreshIcons");
  elements.refreshButton.setAttribute("aria-label", t("refreshIcons"));
  elements.emptyState.querySelector("h2").textContent = t("emptyTitle");
  elements.emptyState.querySelector("p").textContent = t("emptyHint");
}

if (viewMode === "window") {
  document.documentElement.classList.add("window-view-root");
  document.body.classList.add("window-view");
  state.mode = "flow";
}

let resizeWindowTimer = null;
let lastRequestedWindowWidth = 0;
let closeOnBlurTimer = null;
let faviconQueue = [];
let faviconQueueToken = 0;
let faviconFlushTimer = null;
const faviconPreloadImages = new Set();
const faviconSuccessCache = new Map();
const faviconDataCache = new Map();
const faviconDataFetchCache = new Set();
const faviconSuccessUpdatedAt = new Map();
let faviconRefreshToken = "";
let faviconCacheSaveTimer = null;
let activeFolderCascade = null;
let folderCascadeCloseTimer = null;
let activeContextMenu = null;
let activeEditDialog = null;
let draggedBookmarkId = "";
let suppressBookmarkClickUntil = 0;
const MAX_MENU_WIDTH = 1500;
const MENU_SCREEN_RATIO = 0.72;

function normalizeText(value) {
  return (value || "").toLocaleLowerCase();
}

function isBookmark(node) {
  return Boolean(node && node.url);
}

function isFolder(node) {
  return Boolean(node && !isBookmark(node) && Array.isArray(node.children));
}

function childrenOf(node) {
  return Array.isArray(node.children) ? node.children : [];
}

function displayTitle(node) {
  return node.title && node.title.trim() ? node.title.trim() : node.url || t("unnamedBookmark");
}

function pathLabel(path) {
  return path.filter(Boolean).join(" / ");
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function numberOr(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

function menuWidthLimit(baseWidth) {
  return clamp(
    Math.floor(baseWidth * MENU_SCREEN_RATIO),
    560,
    Math.min(MAX_MENU_WIDTH, baseWidth - 32)
  );
}

function hostnameOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function iconLetter(bookmark) {
  const title = displayTitle(bookmark).trim();
  const first = title.charAt(0);
  return first ? first.toUpperCase() : "•";
}

function chromeFaviconUrlOf(bookmark) {
  if (
    typeof chrome === "undefined" ||
    !chrome.runtime ||
    typeof chrome.runtime.getURL !== "function"
  ) {
    return "";
  }

  const faviconUrl = new URL(chrome.runtime.getURL("/_favicon/"));
  faviconUrl.searchParams.set("pageUrl", bookmark.url);
  faviconUrl.searchParams.set("size", "32");
  if (faviconRefreshToken) {
    faviconUrl.searchParams.set("refresh", faviconRefreshToken);
  }
  return faviconUrl.toString();
}

function directFaviconUrlsOf(bookmark) {
  try {
    const url = new URL(bookmark.url);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return [];
    }

    return [
      `${url.origin}/favicon.ico`,
      `${url.origin}/apple-touch-icon.png`,
      `${url.origin}/apple-touch-icon-precomposed.png`
    ];
  } catch {
    return [];
  }
}

function faviconUrlsOf(bookmark) {
  const chromeUrl = chromeFaviconUrlOf(bookmark);
  const directUrls = directFaviconUrlsOf(bookmark);
  const cachedUrl = faviconSuccessCache.get(bookmark.url);
  const urls = faviconRefreshToken
    ? [chromeUrl, ...directUrls, cachedUrl]
    : [cachedUrl, chromeUrl, ...directUrls];

  return urls.filter(Boolean);
}

function stableIconUrlOf(iconUrl) {
  try {
    const url = new URL(iconUrl);
    url.searchParams.delete("refresh");
    return url.toString();
  } catch {
    return iconUrl;
  }
}

function normalizeIconCache(value) {
  if (!value || typeof value !== "object") {
    return {};
  }

  return Object.entries(value).reduce((cache, [pageUrl, entry]) => {
    if (
      typeof pageUrl === "string" &&
      entry &&
      typeof entry.iconUrl === "string" &&
      entry.iconUrl
    ) {
      cache[pageUrl] = {
        iconUrl: entry.iconUrl,
        iconData: typeof entry.iconData === "string" &&
          entry.iconData.startsWith("data:image/") ? entry.iconData : "",
        updatedAt: Number(entry.updatedAt) || 0
      };
    }

    return cache;
  }, {});
}

function hydrateIconCache(cache) {
  Object.entries(normalizeIconCache(cache)).forEach(([pageUrl, entry]) => {
    faviconSuccessCache.set(pageUrl, entry.iconUrl);
    if (entry.iconData) {
      faviconDataCache.set(pageUrl, entry.iconData);
    }
    faviconSuccessUpdatedAt.set(pageUrl, Number(entry.updatedAt) || 0);
  });
}

function loadIconCache() {
  if (!hasChromeStorage) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    chrome.storage.local.get([ICON_CACHE_KEY], (result) => {
      if (!chrome.runtime || !chrome.runtime.lastError) {
        hydrateIconCache(result[ICON_CACHE_KEY]);
      }
      resolve();
    });
  });
}

function iconCacheObject() {
  return Array.from(faviconSuccessCache.entries()).reduce((cache, [pageUrl, iconUrl]) => {
    cache[pageUrl] = {
      iconUrl,
      iconData: faviconDataCache.get(pageUrl) || "",
      updatedAt: faviconSuccessUpdatedAt.get(pageUrl) || 0
    };
    return cache;
  }, {});
}

function pruneIconCache(cache) {
  const entries = Object.entries(cache);
  if (entries.length <= ICON_CACHE_MAX_ENTRIES) {
    return cache;
  }

  entries
    .sort((a, b) => (Number(a[1].updatedAt) || 0) - (Number(b[1].updatedAt) || 0))
    .slice(0, entries.length - ICON_CACHE_MAX_ENTRIES)
    .forEach(([pageUrl]) => {
      delete cache[pageUrl];
    });

  return cache;
}

function saveIconCacheEntry(pageUrl, iconUrl) {
  if (!hasChromeStorage || !pageUrl || !iconUrl) {
    return;
  }

  clearTimeout(faviconCacheSaveTimer);
  faviconCacheSaveTimer = setTimeout(() => {
    faviconCacheSaveTimer = null;
    const cache = pruneIconCache(iconCacheObject());
    chrome.storage.local.set({ [ICON_CACHE_KEY]: cache }, () => {});
  }, 900);
}

function clearIconCache(pageUrl) {
  if (pageUrl) {
    faviconSuccessCache.delete(pageUrl);
    faviconDataCache.delete(pageUrl);
    Array.from(faviconDataFetchCache).forEach((key) => {
      if (key.startsWith(`${pageUrl}\n`)) {
        faviconDataFetchCache.delete(key);
      }
    });
    faviconSuccessUpdatedAt.delete(pageUrl);
  } else {
    faviconSuccessCache.clear();
    faviconDataCache.clear();
    faviconDataFetchCache.clear();
    faviconSuccessUpdatedAt.clear();
  }

  if (!hasChromeStorage) {
    return;
  }

  const cache = pruneIconCache(iconCacheObject());
  chrome.storage.local.set({ [ICON_CACHE_KEY]: cache }, () => {});
}

function copyText(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    return navigator.clipboard.writeText(text);
  }

  return new Promise((resolve, reject) => {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.left = "-9999px";
    textarea.style.top = "0";
    document.body.append(textarea);
    textarea.select();

    try {
      if (!document.execCommand("copy")) {
        reject(new Error(t("operationFailed")));
        return;
      }

      resolve();
    } catch (error) {
      reject(error);
    } finally {
      textarea.remove();
    }
  });
}

function iconDataFromImage(image) {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 16;
    canvas.height = 16;
    const context = canvas.getContext("2d");
    if (!context) {
      return "";
    }

    context.clearRect(0, 0, 16, 16);
    context.drawImage(image, 0, 0, 16, 16);
    return canvas.toDataURL("image/png");
  } catch {
    return "";
  }
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;

  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }

  return btoa(binary);
}

function isRuntimeFaviconUrl(iconUrl) {
  try {
    return iconUrl.startsWith(chrome.runtime.getURL("/_favicon/"));
  } catch {
    return false;
  }
}

async function iconDataFromIconUrl(iconUrl) {
  try {
    if (!isRuntimeFaviconUrl(iconUrl)) {
      return "";
    }

    const response = await fetch(iconUrl);
    if (!response.ok) {
      return "";
    }

    const blob = await response.blob();
    const mimeType = blob.type && blob.type.startsWith("image/") ? blob.type : "image/png";
    if ((blob.type && !blob.type.startsWith("image/")) || blob.size > 65536) {
      return "";
    }

    return `data:${mimeType};base64,${arrayBufferToBase64(await blob.arrayBuffer())}`;
  } catch {
    return "";
  }
}

function requestIconDataCache(bookmark, iconUrl) {
  const fetchKey = `${bookmark.url}\n${iconUrl}`;
  if (faviconDataFetchCache.has(fetchKey)) {
    return;
  }

  faviconDataFetchCache.add(fetchKey);
  iconDataFromIconUrl(iconUrl).then((iconData) => {
    if (!iconData || faviconSuccessCache.get(bookmark.url) !== iconUrl) {
      return;
    }

    faviconDataCache.set(bookmark.url, iconData);
    faviconSuccessUpdatedAt.set(bookmark.url, Date.now());
    saveIconCacheEntry(bookmark.url, iconUrl);
  }).catch(() => {});
}

function rememberFaviconSuccess(bookmark, iconUrl, iconData = "") {
  if (!bookmark || !bookmark.url || !iconUrl) {
    return;
  }

  const stableIconUrl = stableIconUrlOf(iconUrl);
  const normalizedIconData = typeof iconData === "string" &&
    iconData.startsWith("data:image/") ? iconData : "";
  const previousIconData = faviconDataCache.get(bookmark.url) || "";
  const needsIconDataFetch = !previousIconData &&
    !normalizedIconData &&
    isRuntimeFaviconUrl(stableIconUrl);
  if (
    faviconSuccessCache.get(bookmark.url) === stableIconUrl &&
    (!normalizedIconData || previousIconData === normalizedIconData) &&
    !needsIconDataFetch
  ) {
    return;
  }

  faviconSuccessCache.set(bookmark.url, stableIconUrl);
  if (normalizedIconData) {
    faviconDataCache.set(bookmark.url, normalizedIconData);
  } else if (needsIconDataFetch) {
    requestIconDataCache(bookmark, stableIconUrl);
  }
  faviconSuccessUpdatedAt.set(bookmark.url, Date.now());
  saveIconCacheEntry(bookmark.url, stableIconUrl);
}

function showFallbackIcon(icon, bookmark) {
  icon.classList.add("fallback");
  icon.textContent = iconLetter(bookmark);
}

function renderCachedFavicon(icon, bookmark, iconSource, iconUrl = iconSource) {
  const image = document.createElement("img");
  image.alt = "";
  image.decoding = "async";
  image.referrerPolicy = "no-referrer";
  image.addEventListener("load", () => {
    if (iconSource.startsWith("data:image/")) {
      return;
    }

    rememberFaviconSuccess(bookmark, iconUrl, iconDataFromImage(image));
  }, { once: true });
  image.addEventListener("error", () => {
    if (icon.isConnected) {
      showFallbackIcon(icon, bookmark);
    }
  }, { once: true });

  icon.classList.remove("fallback");
  icon.replaceChildren(image);
  image.src = iconSource;
}

function resetFaviconQueue() {
  faviconQueueToken += 1;
  faviconQueue = [];
  if (faviconFlushTimer) {
    window.clearTimeout(faviconFlushTimer);
    faviconFlushTimer = null;
  }
}

function queueFavicon(icon, bookmark) {
  const cachedUrl = faviconSuccessCache.get(bookmark.url);
  const cachedIconData = faviconDataCache.get(bookmark.url);
  if (cachedIconData || cachedUrl) {
    renderCachedFavicon(icon, bookmark, cachedIconData || cachedUrl, cachedUrl || cachedIconData);
  } else {
    showFallbackIcon(icon, bookmark);
  }

  if (!faviconRefreshToken) {
    return;
  }

  const faviconUrls = faviconUrlsOf(bookmark);
  if (!faviconUrls.length) {
    return;
  }

  faviconQueue.push({
    bookmark,
    faviconUrls,
    icon,
    urlIndex: 0,
    token: faviconQueueToken
  });
}

function queueFaviconPreload(bookmark) {
  const faviconUrls = faviconUrlsOf(bookmark);
  if (!faviconUrls.length) {
    return;
  }

  faviconQueue.push({
    bookmark,
    faviconUrls,
    icon: null,
    urlIndex: 0,
    token: faviconQueueToken
  });
}

function loadQueuedFavicon(job) {
  if (job.token !== faviconQueueToken || (job.icon && !job.icon.isConnected)) {
    return;
  }

  const faviconUrl = job.faviconUrls[job.urlIndex || 0];
  if (!faviconUrl) {
    return;
  }

  const image = document.createElement("img");
  image.alt = "";
  image.decoding = "async";
  image.referrerPolicy = "no-referrer";
  if (!job.icon) {
    faviconPreloadImages.add(image);
    const release = () => faviconPreloadImages.delete(image);
    image.addEventListener("load", release, { once: true });
    image.addEventListener("error", release, { once: true });
  }
  image.addEventListener("load", () => {
    rememberFaviconSuccess(job.bookmark, faviconUrl, iconDataFromImage(image));
    if (!job.icon || job.token !== faviconQueueToken || !job.icon.isConnected) {
      return;
    }

    job.icon.classList.remove("fallback");
    job.icon.replaceChildren(image);
  }, { once: true });
  image.addEventListener("error", () => {
    if (job.token !== faviconQueueToken || (job.icon && !job.icon.isConnected)) {
      return;
    }

    loadQueuedFavicon({
      ...job,
      urlIndex: (job.urlIndex || 0) + 1
    });
  }, { once: true });
  image.src = faviconUrl;
}

function scheduleFaviconFlush() {
  const token = faviconQueueToken;

  function flushBatch() {
    faviconFlushTimer = null;
    if (token !== faviconQueueToken) {
      return;
    }

    let count = 0;
    while (faviconQueue.length && count < 18) {
      loadQueuedFavicon(faviconQueue.shift());
      count += 1;
    }

    if (faviconQueue.length) {
      faviconFlushTimer = window.setTimeout(flushBatch, 24);
    }
  }

  window.requestAnimationFrame(() => {
    if (token !== faviconQueueToken) {
      return;
    }

    faviconFlushTimer = window.setTimeout(flushBatch, 0);
  });
}

function refreshFavicons() {
  const refreshToken = String(Date.now());
  faviconRefreshToken = refreshToken;
  clearDragState();
  closeContextMenu();
  render();
  window.setTimeout(() => {
    if (!state.bookmarkBar) {
      if (faviconRefreshToken === refreshToken) {
        faviconRefreshToken = "";
      }
      return;
    }

    collectNestedBookmarks(state.bookmarkBar).forEach(queueFaviconPreload);
    scheduleFaviconFlush();
    if (faviconRefreshToken === refreshToken) {
      faviconRefreshToken = "";
    }
  }, 180);
}

function updateBookmarkData(id, changes) {
  if (!hasChromeBookmarks || typeof chrome.bookmarks.update !== "function") {
    return Promise.resolve({
      id,
      ...changes
    });
  }

  return new Promise((resolve, reject) => {
    chrome.bookmarks.update(id, changes, (bookmark) => {
      const error = chrome.runtime && chrome.runtime.lastError;
      if (error) {
        reject(new Error(error.message));
        return;
      }

      resolve(bookmark);
    });
  });
}

function deleteBookmarkData(id) {
  if (!hasChromeBookmarks || typeof chrome.bookmarks.remove !== "function") {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    chrome.bookmarks.remove(id, () => {
      const error = chrome.runtime && chrome.runtime.lastError;
      if (error) {
        reject(new Error(error.message));
        return;
      }

      resolve();
    });
  });
}

function moveBookmarkData(id, parentId, index) {
  if (!hasChromeBookmarks || typeof chrome.bookmarks.move !== "function") {
    return Promise.resolve({
      id,
      parentId,
      index
    });
  }

  return new Promise((resolve, reject) => {
    chrome.bookmarks.move(id, {
      parentId,
      index
    }, (bookmark) => {
      const error = chrome.runtime && chrome.runtime.lastError;
      if (error) {
        reject(new Error(error.message));
        return;
      }

      resolve(bookmark);
    });
  });
}

function findBookmarkInTree(bookmarkId, root = state.bookmarkBar) {
  if (!root) {
    return null;
  }

  for (const child of childrenOf(root)) {
    if (String(child.id) === String(bookmarkId) && child.url) {
      return child;
    }

    if (isFolder(child)) {
      const found = findBookmarkInTree(bookmarkId, child);
      if (found) {
        return found;
      }
    }
  }

  return null;
}

function originalBookmark(bookmarkId) {
  return findBookmarkInTree(bookmarkId);
}

function updateLocalBookmark(bookmarkId, changes) {
  const bookmark = originalBookmark(bookmarkId);
  if (!bookmark) {
    return;
  }

  bookmark.title = changes.title;
  bookmark.url = changes.url;
}

function removeLocalBookmark(bookmarkId) {
  function removeFromFolder(folder) {
    if (!Array.isArray(folder.children)) {
      return false;
    }

    const index = folder.children.findIndex((item) => String(item.id) === String(bookmarkId) && item.url);
    if (index >= 0) {
      folder.children.splice(index, 1);
      return true;
    }

    return folder.children.some((child) => isFolder(child) && removeFromFolder(child));
  }

  if (!state.bookmarkBar) {
    return;
  }

  removeFromFolder(state.bookmarkBar);
}

function canDragBookmark(bookmark) {
  const folder = currentFolder();
  return !state.query &&
    Boolean(bookmark && bookmark.id && bookmark.url && folder && folder.id && Array.isArray(folder.children));
}

function clearDropMarkers() {
  document.querySelectorAll(".drop-before, .drop-after").forEach((item) => {
    item.classList.remove("drop-before", "drop-after");
  });
}

function clearDragState() {
  clearDropMarkers();
  document.querySelectorAll(".is-dragging").forEach((item) => {
    item.classList.remove("is-dragging");
  });
}

function dropPlacement(event, item) {
  const rect = item.getBoundingClientRect();
  return event.clientY < rect.top + (rect.height / 2) ? "before" : "after";
}

function plannedLocalMove(sourceId, targetId, placement) {
  const folder = currentFolder();
  const children = childrenOf(folder);
  if (!folder.id || !children.length || !sourceId || !targetId || sourceId === targetId) {
    return null;
  }

  const fromIndex = children.findIndex((item) => String(item.id) === String(sourceId) && item.url);
  const targetIndex = children.findIndex((item) => String(item.id) === String(targetId));
  if (fromIndex < 0 || targetIndex < 0) {
    return null;
  }

  const chromeIndex = targetIndex + (placement === "after" ? 1 : 0);
  let localIndex = chromeIndex;
  if (fromIndex < localIndex) {
    localIndex -= 1;
  }

  localIndex = Math.min(Math.max(localIndex, 0), Math.max(0, children.length - 1));
  if (fromIndex === localIndex) {
    return null;
  }

  return {
    parentId: String(folder.id),
    fromIndex,
    localIndex,
    chromeIndex: Math.min(Math.max(chromeIndex, 0), children.length)
  };
}

function applyLocalMove(move) {
  const children = childrenOf(currentFolder());
  const [bookmark] = children.splice(move.fromIndex, 1);
  if (bookmark) {
    children.splice(move.localIndex, 0, bookmark);
  }
}

async function moveBookmarkByDrop(sourceId, targetId, placement) {
  const move = plannedLocalMove(sourceId, targetId, placement);
  if (!move) {
    return;
  }

  await moveBookmarkData(sourceId, move.parentId, move.chromeIndex);
  applyLocalMove(move);
  render();
}

function handleDragStart(event, bookmark) {
  if (!canDragBookmark(bookmark) || !event.dataTransfer) {
    event.preventDefault();
    return;
  }

  closeContextMenu();
  draggedBookmarkId = String(bookmark.id);
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("application/x-parallel-bookmark-id", draggedBookmarkId);
  event.dataTransfer.setData("text/plain", bookmark.title || bookmark.url);

  const entry = event.currentTarget.closest(".flow-entry");
  if (entry) {
    entry.classList.add("is-dragging");
  }
}

function handleDragEnd() {
  draggedBookmarkId = "";
  suppressBookmarkClickUntil = Date.now() + 350;
  clearDragState();
}

function prepareDropTarget(item, bookmark) {
  item.addEventListener("dragover", (event) => {
    if (!draggedBookmarkId || !bookmark || state.query) {
      return;
    }

    const targetId = String(bookmark.id || "");
    const placement = dropPlacement(event, item);
    if (!plannedLocalMove(draggedBookmarkId, targetId, placement)) {
      return;
    }

    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    clearDropMarkers();
    item.classList.add(placement === "before" ? "drop-before" : "drop-after");
  });

  item.addEventListener("dragleave", (event) => {
    if (!event.relatedTarget || !item.contains(event.relatedTarget)) {
      item.classList.remove("drop-before", "drop-after");
    }
  });

  item.addEventListener("drop", (event) => {
    const sourceId = draggedBookmarkId ||
      (event.dataTransfer && event.dataTransfer.getData("application/x-parallel-bookmark-id"));
    const targetId = String(bookmark && bookmark.id ? bookmark.id : "");
    const placement = dropPlacement(event, item);
    const move = plannedLocalMove(sourceId, targetId, placement);
    if (!move) {
      clearDragState();
      return;
    }

    event.preventDefault();
    clearDropMarkers();
    moveBookmarkByDrop(sourceId, targetId, placement)
      .catch((error) => {
        window.alert(error && error.message ? error.message : t("operationFailed"));
      })
      .finally(() => {
        draggedBookmarkId = "";
        clearDragState();
      });
  });
}

function itemMatches(item, query) {
  if (!query) {
    return true;
  }

  const haystack = [
    item.title,
    item.url,
    item.pathText,
    item.host
  ].map(normalizeText).join(" ");

  return haystack.includes(query);
}

function bookmarkBarOf(root) {
  const roots = childrenOf(root);
  return roots.find((node) => node.id === "1") ||
    roots.find((node) => childrenOf(node).length || isBookmark(node)) || {
    title: t("demoBookmarksBar"),
    children: []
  };
}

function currentFolder() {
  return state.folderStack[state.folderStack.length - 1] || state.bookmarkBar || {
    title: t("demoBookmarksBar"),
    children: []
  };
}

function currentPath() {
  const baseTitle = state.bookmarkBar ? displayTitle(state.bookmarkBar) : t("demoBookmarksBar");
  return [baseTitle, ...state.folderStack.map(displayTitle)].filter(Boolean);
}

function createDisplayItem(node, path = []) {
  const folder = isFolder(node);
  return {
    ...node,
    type: folder ? "folder" : "bookmark",
    title: displayTitle(node),
    path,
    pathText: pathLabel(path),
    host: folder ? t("folderItemCount", [String(childrenOf(node).length)]) : hostnameOf(node.url)
  };
}

function collectDirectItems(folder, path = []) {
  return childrenOf(folder)
    .filter((child) => isBookmark(child) || isFolder(child))
    .map((child) => createDisplayItem(child, path));
}

function collectNestedBookmarks(folder) {
  const bookmarks = [];
  const seenUrls = new Set();

  function visit(node) {
    childrenOf(node).forEach((child) => {
      if (isBookmark(child)) {
        const key = child.url || "";
        if (!seenUrls.has(key)) {
          seenUrls.add(key);
          bookmarks.push(createDisplayItem(child));
        }
        return;
      }

      if (isFolder(child)) {
        visit(child);
      }
    });
  }

  visit(folder);
  return bookmarks;
}

function buildFolderGroups(query) {
  const folder = currentFolder();
  const items = collectDirectItems(folder, currentPath())
    .filter((item) => itemMatches(item, query));

  return items.length
    ? [{
      title: displayTitle(folder),
      subtitle: pathLabel(currentPath()),
      bookmarks: items
    }]
    : [];
}

function buildFlowEntries(query) {
  const folder = currentFolder();
  const entries = [];
  const items = collectDirectItems(folder, currentPath())
    .filter((item) => itemMatches(item, query));

  if (state.folderStack.length) {
    entries.push({ type: "back" });
  }

  if (items.length) {
    entries.push({
      type: "root",
      title: displayTitle(folder)
    });
  }

  items.forEach((item) => entries.push({ type: item.type, bookmark: item }));

  return entries;
}

function navigateCurrentPage(url) {
  if (
    viewMode === "window" &&
    Number.isInteger(sourceTabId) &&
    sourceTabId > 0 &&
    hasChromeTabs
  ) {
    chrome.tabs.update(sourceTabId, { url }, () => {
      if (chrome.runtime && chrome.runtime.lastError) {
        window.location.assign(url);
        return;
      }

      window.close();
    });
    return;
  }

  window.location.assign(url);
}

function createBookmarkLink(bookmark) {
  const link = document.createElement("a");
  link.className = "bookmark-link";
  link.href = bookmark.url;
  link.title = `${bookmark.title}\n${bookmark.url}`;
  link.addEventListener("click", (event) => {
    if (Date.now() < suppressBookmarkClickUntil) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
      return;
    }

    event.preventDefault();
    navigateCurrentPage(bookmark.url);
  });
  link.addEventListener("contextmenu", (event) => {
    if (!bookmark.id) {
      return;
    }

    event.preventDefault();
    openBookmarkMenu(event, bookmark);
  });

  if (canDragBookmark(bookmark)) {
    link.draggable = true;
    link.addEventListener("dragstart", (event) => handleDragStart(event, bookmark));
    link.addEventListener("dragend", handleDragEnd);
  }

  const icon = document.createElement("span");
  icon.className = "site-icon";
  icon.setAttribute("aria-hidden", "true");
  queueFavicon(icon, bookmark);

  const text = document.createElement("span");
  text.className = "bookmark-text";

  const title = document.createElement("span");
  title.className = "bookmark-title";
  title.textContent = bookmark.title;

  text.append(title);
  link.append(icon, text);
  return link;
}

function cascadeItemChunks(items) {
  const rowHeight = 30;
  const maxRows = Math.max(1, Math.floor((window.innerHeight - 24) / rowHeight));
  const chunks = [];

  for (let index = 0; index < items.length; index += maxRows) {
    chunks.push(items.slice(index, index + maxRows));
  }

  return chunks.length ? chunks : [[]];
}

function cancelFolderCascadeClose() {
  window.clearTimeout(folderCascadeCloseTimer);
  folderCascadeCloseTimer = null;
}

function closeFolderCascade() {
  cancelFolderCascadeClose();
  if (activeFolderCascade) {
    activeFolderCascade.root.remove();
    activeFolderCascade = null;
  }
}

function scheduleFolderCascadeClose() {
  cancelFolderCascadeClose();
  folderCascadeCloseTimer = window.setTimeout(closeFolderCascade, 140);
}

function ensureFolderCascadeRoot() {
  if (activeFolderCascade && activeFolderCascade.root.isConnected) {
    return activeFolderCascade;
  }

  const root = document.createElement("div");
  root.className = "folder-cascade-root";
  document.body.append(root);
  activeFolderCascade = {
    root,
    levels: []
  };

  return activeFolderCascade;
}

function removeFolderCascadeLevels(fromLevel, keepRoot = false) {
  if (!activeFolderCascade) {
    return;
  }

  activeFolderCascade.levels.splice(fromLevel).forEach((level) => {
    level.panel.remove();
  });

  if (!activeFolderCascade.levels.length && !keepRoot) {
    closeFolderCascade();
  }
}

function positionFolderCascadePanel(panel, anchor) {
  const anchorRect = anchor.getBoundingClientRect();
  const gap = 4;
  const width = panel.offsetWidth;
  const height = panel.offsetHeight;
  const maxTop = Math.max(8, window.innerHeight - height - 8);
  const rightSide = anchorRect.right + gap;
  const leftSide = anchorRect.left - width - gap;
  const left = rightSide + width <= window.innerWidth - 8
    ? rightSide
    : Math.max(8, leftSide);
  const top = Math.min(Math.max(8, anchorRect.top), maxTop);

  panel.style.left = `${left}px`;
  panel.style.top = `${top}px`;
  panel.style.visibility = "visible";
}

function createCascadeBookmarkLink(bookmark, level) {
  const link = document.createElement("a");
  link.className = "bookmark-link";
  link.href = bookmark.url;
  link.title = `${bookmark.title}\n${bookmark.url}`;
  link.addEventListener("mouseenter", () => {
    cancelFolderCascadeClose();
    removeFolderCascadeLevels(level + 1);
  });
  link.addEventListener("mouseleave", scheduleFolderCascadeClose);
  link.addEventListener("click", (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
      return;
    }

    event.preventDefault();
    closeFolderCascade();
    navigateCurrentPage(bookmark.url);
  });
  link.addEventListener("contextmenu", (event) => {
    if (!bookmark.id) {
      return;
    }

    event.preventDefault();
    openBookmarkMenu(event, bookmark);
  });

  const icon = document.createElement("span");
  icon.className = "site-icon";
  icon.setAttribute("aria-hidden", "true");
  queueFavicon(icon, bookmark);

  const text = document.createElement("span");
  text.className = "bookmark-text";

  const title = document.createElement("span");
  title.className = "bookmark-title";
  title.textContent = bookmark.title;

  text.append(title);
  link.append(icon, text);
  return link;
}

function createCascadeFolderButton(folder, level) {
  return createFolderButton(folder, {
    hoverLevel: level + 1,
    onClick() {
      closeFolderCascade();
      state.folderStack.push(folder);
      render();
    }
  });
}

function createFolderCascadePanel(folder, level) {
  const panel = document.createElement("div");
  panel.className = "folder-cascade-panel";
  panel.style.visibility = "hidden";
  panel.addEventListener("mouseenter", cancelFolderCascadeClose);
  panel.addEventListener("mouseleave", scheduleFolderCascadeClose);

  const items = collectDirectItems(folder, []);
  cascadeItemChunks(items).forEach((chunk) => {
    const column = document.createElement("div");
    column.className = "folder-cascade-column";
    chunk.forEach((item) => {
      column.append(item.type === "folder"
        ? createCascadeFolderButton(item, level)
        : createCascadeBookmarkLink(item, level));
    });
    panel.append(column);
  });

  return panel;
}

function openFolderCascade(folder, anchor, level = 0) {
  if (!isFolder(folder) || !anchor || !childrenOf(folder).length) {
    removeFolderCascadeLevels(level);
    return;
  }

  cancelFolderCascadeClose();
  closeContextMenu();
  const cascade = ensureFolderCascadeRoot();
  removeFolderCascadeLevels(level, true);
  const panel = createFolderCascadePanel(folder, level);
  cascade.root.append(panel);
  cascade.levels[level] = {
    folder,
    panel
  };
  positionFolderCascadePanel(panel, anchor);
  scheduleFaviconFlush();
}

function createFolderButton(folder, options = {}) {
  const button = document.createElement("button");
  button.className = "bookmark-link folder-link";
  button.type = "button";
  button.title = folder.title;
  button.addEventListener("click", () => {
    if (typeof options.onClick === "function") {
      options.onClick();
      return;
    }

    closeFolderCascade();
    state.folderStack.push(folder);
    render();
  });
  button.addEventListener("mouseenter", () => {
    cancelFolderCascadeClose();
    openFolderCascade(folder, button, options.hoverLevel || 0);
  });
  button.addEventListener("mouseleave", scheduleFolderCascadeClose);

  const icon = document.createElement("span");
  icon.className = "site-icon folder-icon";
  icon.setAttribute("aria-hidden", "true");

  const text = document.createElement("span");
  text.className = "bookmark-text";

  const title = document.createElement("span");
  title.className = "bookmark-title";
  title.textContent = folder.title;

  const count = document.createElement("span");
  count.className = "bookmark-url";
  count.textContent = folder.host;

  text.append(title, count);
  button.append(icon, text);
  return button;
}

function createBackButton() {
  const button = document.createElement("button");
  button.className = "bookmark-link back-link";
  button.type = "button";
  button.addEventListener("click", () => {
    state.folderStack.pop();
    render();
  });

  const icon = document.createElement("span");
  icon.className = "site-icon back-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = "<";

  const text = document.createElement("span");
  text.className = "bookmark-text";

  const title = document.createElement("span");
  title.className = "bookmark-title";
  title.textContent = t("backToParent");

  const path = document.createElement("span");
  path.className = "bookmark-url";
  path.textContent = pathLabel(currentPath().slice(0, -1));

  text.append(title, path);
  button.append(icon, text);
  return button;
}

function closeContextMenu() {
  if (activeContextMenu) {
    activeContextMenu.remove();
    activeContextMenu = null;
  }
}

function closeEditDialog() {
  if (activeEditDialog) {
    activeEditDialog.remove();
    activeEditDialog = null;
  }
}

function openBookmark(bookmark) {
  navigateCurrentPage(bookmark.url);
}

async function deleteBookmark(bookmark) {
  closeContextMenu();
  if (!window.confirm(t("confirmDeleteBookmark", [bookmark.title]))) {
    return;
  }

  try {
    await deleteBookmarkData(bookmark.id);
    removeLocalBookmark(bookmark.id);
    render();
  } catch (error) {
    window.alert(error && error.message ? error.message : t("operationFailed"));
  }
}

function openEditDialog(bookmark) {
  closeContextMenu();
  closeEditDialog();

  const dialogBackdrop = document.createElement("div");
  dialogBackdrop.className = "dialog-backdrop";

  const form = document.createElement("form");
  form.className = "edit-dialog";

  const heading = document.createElement("h2");
  heading.textContent = t("editTitle");

  const titleLabel = document.createElement("label");
  titleLabel.className = "dialog-field";
  titleLabel.textContent = t("bookmarkTitle");

  const titleInput = document.createElement("input");
  titleInput.type = "text";
  titleInput.value = bookmark.title;
  titleInput.required = true;
  titleLabel.append(titleInput);

  const urlLabel = document.createElement("label");
  urlLabel.className = "dialog-field";
  urlLabel.textContent = t("bookmarkUrl");

  const urlInput = document.createElement("input");
  urlInput.type = "text";
  urlInput.value = bookmark.url;
  urlInput.required = true;
  urlLabel.append(urlInput);

  const error = document.createElement("div");
  error.className = "dialog-error";

  const actions = document.createElement("div");
  actions.className = "dialog-actions";

  const cancel = document.createElement("button");
  cancel.className = "dialog-button";
  cancel.type = "button";
  cancel.textContent = t("cancel");
  cancel.addEventListener("click", closeEditDialog);

  const save = document.createElement("button");
  save.className = "dialog-button primary";
  save.type = "submit";
  save.textContent = t("save");

  actions.append(cancel, save);
  form.append(heading, titleLabel, urlLabel, error, actions);
  dialogBackdrop.append(form);
  document.body.append(dialogBackdrop);
  activeEditDialog = dialogBackdrop;

  dialogBackdrop.addEventListener("click", (event) => {
    if (event.target === dialogBackdrop) {
      closeEditDialog();
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.textContent = "";
    save.disabled = true;

    const nextTitle = titleInput.value.trim() || urlInput.value.trim();
    const nextUrl = urlInput.value.trim();

    try {
      await updateBookmarkData(bookmark.id, {
        title: nextTitle,
        url: nextUrl
      });
      updateLocalBookmark(bookmark.id, {
        title: nextTitle,
        url: nextUrl
      });
      closeEditDialog();
      render();
    } catch (err) {
      error.textContent = err && err.message ? err.message : t("operationFailed");
      save.disabled = false;
    }
  });

  titleInput.focus();
  titleInput.select();
}

function copyBookmarkUrl(bookmark) {
  closeContextMenu();
  copyText(bookmark.url).catch((error) => {
    window.alert(error && error.message ? error.message : t("operationFailed"));
  });
}

function refreshBookmarkIcon(bookmark) {
  closeContextMenu();
  const refreshToken = String(Date.now());
  faviconRefreshToken = refreshToken;
  clearIconCache(bookmark.url);
  render();
  window.setTimeout(() => {
    if (faviconRefreshToken === refreshToken) {
      faviconRefreshToken = "";
    }
  }, 400);
}

function openBookmarkMenu(event, bookmark) {
  closeContextMenu();
  closeFolderCascade();

  const menu = document.createElement("div");
  menu.className = "context-menu";

  const open = document.createElement("button");
  open.className = "menu-item";
  open.type = "button";
  open.textContent = t("openBookmark");
  open.addEventListener("click", () => openBookmark(bookmark));

  const edit = document.createElement("button");
  edit.className = "menu-item";
  edit.type = "button";
  edit.textContent = t("editBookmark");
  edit.addEventListener("click", () => openEditDialog(bookmark));

  const copy = document.createElement("button");
  copy.className = "menu-item";
  copy.type = "button";
  copy.textContent = t("copyUrl");
  copy.addEventListener("click", () => copyBookmarkUrl(bookmark));

  const refreshIcon = document.createElement("button");
  refreshIcon.className = "menu-item";
  refreshIcon.type = "button";
  refreshIcon.textContent = t("refreshBookmarkIcon");
  refreshIcon.addEventListener("click", () => refreshBookmarkIcon(bookmark));

  const remove = document.createElement("button");
  remove.className = "menu-item danger";
  remove.type = "button";
  remove.textContent = t("deleteBookmark");
  remove.addEventListener("click", () => {
    deleteBookmark(bookmark);
  });

  menu.append(open, edit, copy, refreshIcon, remove);
  document.body.append(menu);
  activeContextMenu = menu;

  const rect = menu.getBoundingClientRect();
  const left = Math.min(event.clientX, window.innerWidth - rect.width - 8);
  const top = Math.min(event.clientY, window.innerHeight - rect.height - 8);
  menu.style.left = `${Math.max(8, left)}px`;
  menu.style.top = `${Math.max(8, top)}px`;
  edit.focus();
}

function flowEntryHeight(entry, scale = 1) {
  let height = 31;

  if (entry.type === "root") {
    height = viewMode === "window" ? 32 : 35;
  }

  if (viewMode !== "window" && (entry.type === "folder" || entry.type === "back")) {
    height = 43;
  }

  return height * scale;
}

function splitEntriesIntoColumns(entries, columnCount, maxHeight, heightScale = 1) {
  const columns = Array.from({ length: Math.max(1, columnCount) }, () => []);
  const targetHeight = maxHeight;
  let columnIndex = 0;
  let columnHeight = 0;

  entries.forEach((entry) => {
    const entryHeight = flowEntryHeight(entry, heightScale);
    if (
      columns[columnIndex].length &&
      entry.type !== "root" &&
      entry.type !== "back" &&
      columnHeight + entryHeight > targetHeight &&
      columnIndex < columns.length - 1
    ) {
      columnIndex += 1;
      columnHeight = 0;
    }

    columns[columnIndex].push(entry);
    columnHeight += entryHeight;
  });

  return columns.filter((column) => column.length);
}

function renderFlowEntry(entry) {
  const item = document.createElement("div");
  item.className = "flow-entry";

  if (entry.type === "bookmark") {
    item.append(createBookmarkLink(entry.bookmark));
  } else if (entry.type === "folder") {
    item.append(createFolderButton(entry.bookmark));
  } else if (entry.type === "back") {
    item.append(createBackButton());
  } else {
    const heading = document.createElement("div");
    heading.className = entry.type === "root" ? "root-heading" : "folder-heading";
    heading.textContent = entry.title || t("bookmarkHeading");
    item.append(heading);
  }

  if (entry.bookmark) {
    prepareDropTarget(item, entry.bookmark);
  }

  return item;
}

function renderFlow() {
  const entries = buildFlowEntries(state.query);
  const list = document.createElement("div");
  list.className = "flow-list";
  list.dataset.entries = JSON.stringify(entries.map((entry) => ({
    type: entry.type,
    height: flowEntryHeight(entry)
  })));

  entries.forEach((entry) => list.append(renderFlowEntry(entry)));

  elements.flowView.replaceChildren(list);
  return entries.some((entry) => entry.type === "bookmark" || entry.type === "folder") ||
    state.folderStack.length > 0;
}

function renderFolders() {
  const groups = buildFolderGroups(state.query);

  resetFaviconQueue();
  const fragment = document.createDocumentFragment();

  groups.forEach((group) => {
    const column = document.createElement("article");
    column.className = "folder-column";

    const header = document.createElement("header");
    header.className = "column-header";

    const title = document.createElement("div");
    title.className = "column-title";
    title.textContent = group.title;

    const subtitle = document.createElement("div");
    subtitle.className = "column-subtitle";
    subtitle.textContent = t("folderSubtitle", [
      group.subtitle || t("bookmarkHeading"),
      String(group.bookmarks.length)
    ]);

    header.append(title, subtitle);

    const list = document.createElement("div");
    list.className = "column-list";
    group.bookmarks.forEach((bookmark) => {
      list.append(bookmark.type === "folder" ? createFolderButton(bookmark) : createBookmarkLink(bookmark));
    });

    column.append(header, list);
    fragment.append(column);
  });

  elements.folderView.replaceChildren(fragment);
  scheduleFaviconFlush();
  return groups.length > 0;
}

function updateSummary() {
  const total = state.allBookmarks.length;
  const matched = state.allBookmarks.filter((bookmark) => itemMatches(bookmark, state.query)).length;
  elements.summary.textContent = state.query
    ? t("matchedBookmarkCount", [String(matched), String(total)])
    : t("bookmarkCount", [String(total)]);
}

function setMode(mode) {
  state.mode = mode;
  localStorage.setItem("bookmarkViewMode", mode);

  elements.modeButtons.forEach((button) => {
    const active = button.dataset.mode === mode;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });

  elements.flowView.classList.toggle("is-hidden", mode !== "flow");
  elements.folderView.classList.toggle("is-hidden", mode !== "folders");
  render();
}

function fitFlowLayout() {
  if (state.mode !== "flow") {
    return;
  }

  const root = document.documentElement;
  const flowView = elements.flowView;
  const list = flowView.querySelector(".flow-list");
  if (!list) {
    return;
  }

  const preferredWidth = 270;
  const minWidth = 230;
  const entries = buildFlowEntries(state.query);
  root.style.setProperty("--column-count", "1");
  root.style.setProperty("--column-width", `${preferredWidth}px`);

  function requestWindowResize(columnCount, columnWidth) {
    if (
      viewMode !== "window" ||
      typeof chrome === "undefined" ||
      !chrome.windows ||
      typeof chrome.windows.getCurrent !== "function" ||
      typeof chrome.windows.update !== "function"
    ) {
      return;
    }

    const screenWidth = Math.max(
      numberOr(window.screen && window.screen.availWidth, 0),
      numberOr(window.innerWidth, 0)
    );
    const screenLeft = numberOr(window.screen && window.screen.availLeft, 0);
    const chromeWidth = Math.max(0, window.outerWidth - window.innerWidth);
    const minInnerWidth = 380;
    const maxInnerWidth = Math.max(minInnerWidth, menuWidthLimit(screenWidth));
    const targetInnerWidth = clamp(Math.ceil((columnCount * columnWidth) + 24), minInnerWidth, maxInnerWidth);
    const targetOuterWidth = Math.ceil(targetInnerWidth + chromeWidth);

    if (Math.abs(targetOuterWidth - lastRequestedWindowWidth) < 8) {
      return;
    }

    lastRequestedWindowWidth = targetOuterWidth;
    window.clearTimeout(resizeWindowTimer);
    resizeWindowTimer = window.setTimeout(() => {
      chrome.windows.getCurrent((currentWindow) => {
        if (chrome.runtime && chrome.runtime.lastError) {
          return;
        }

        if (!currentWindow || typeof currentWindow.id !== "number") {
          return;
        }

        const updateInfo = {
          width: targetOuterWidth
        };

        if (Number.isFinite(currentWindow.left) && Number.isFinite(currentWindow.width)) {
          const rightEdge = currentWindow.left + currentWindow.width;
          updateInfo.left = Math.max(screenLeft + 8, rightEdge - targetOuterWidth);
        }

        chrome.windows.update(currentWindow.id, updateInfo, () => {
          if (chrome.runtime && chrome.runtime.lastError) {
            lastRequestedWindowWidth = 0;
          }
        });
      });
    }, 120);
  }

  function applyLayout() {
    const flowStyle = window.getComputedStyle(flowView);
    const verticalPadding =
      Number.parseFloat(flowStyle.paddingTop || "0") +
      Number.parseFloat(flowStyle.paddingBottom || "0");
    const availableHeight = Math.max(1, flowView.clientHeight - verticalPadding - 4);
    const availableWidth = Math.max(1, flowView.clientWidth - 4);
    const screenWidth = Math.max(
      numberOr(window.screen && window.screen.availWidth, 0),
      numberOr(window.innerWidth, 0),
      availableWidth
    );
    const windowWidthLimit = viewMode === "window"
      ? menuWidthLimit(screenWidth)
      : availableWidth;
    const compactHeightScale = viewMode === "window" ? 0.86 : 0.92;
    let heightScale = compactHeightScale;
    const totalHeight = Math.max(1, entries.reduce((sum, entry) => sum + flowEntryHeight(entry, heightScale), 0));
    const neededColumns = Math.max(1, Math.ceil(totalHeight / availableHeight));
    const maxPreferredColumns = Math.max(1, Math.floor(windowWidthLimit / preferredWidth));
    let columnCount = neededColumns;
    let columnWidth = preferredWidth;

    if (neededColumns > maxPreferredColumns) {
      columnWidth = Math.max(minWidth, Math.floor(windowWidthLimit / neededColumns));
      columnCount = Math.max(1, Math.min(neededColumns, Math.floor(windowWidthLimit / columnWidth)));
    }

    root.style.setProperty("--column-count", String(columnCount));
    root.style.setProperty("--column-width", `${columnWidth}px`);
    requestWindowResize(columnCount, columnWidth);
    const columns = splitEntriesIntoColumns(entries, columnCount, availableHeight, heightScale);
    resetFaviconQueue();
    list.replaceChildren(...columns.map((columnEntries) => {
      const column = document.createElement("div");
      column.className = "flow-column";
      columnEntries.forEach((entry) => column.append(renderFlowEntry(entry)));
      return column;
    }));
    scheduleFaviconFlush();

    function settleLayout() {
      const maxColumns = Math.max(1, Math.floor(windowWidthLimit / minWidth));
      const hasOverflow = list.scrollHeight > flowView.clientHeight + 2;
      if (hasOverflow && heightScale < 1) {
        heightScale = Math.min(1, heightScale + 0.07);
        const retryColumns = splitEntriesIntoColumns(entries, columnCount, availableHeight, heightScale);
        resetFaviconQueue();
        list.replaceChildren(...retryColumns.map((columnEntries) => {
          const column = document.createElement("div");
          column.className = "flow-column";
          columnEntries.forEach((entry) => column.append(renderFlowEntry(entry)));
          return column;
        }));
        scheduleFaviconFlush();
        window.requestAnimationFrame(settleLayout);
        return;
      }

      if (
        hasOverflow &&
        columnCount < maxColumns
      ) {
        columnCount += 1;
        heightScale = compactHeightScale;
        columnWidth = Math.max(minWidth, Math.floor(windowWidthLimit / columnCount));
        root.style.setProperty("--column-count", String(columnCount));
        root.style.setProperty("--column-width", `${columnWidth}px`);
        requestWindowResize(columnCount, columnWidth);
        const nextColumns = splitEntriesIntoColumns(entries, columnCount, availableHeight, heightScale);
        resetFaviconQueue();
        list.replaceChildren(...nextColumns.map((columnEntries) => {
          const column = document.createElement("div");
          column.className = "flow-column";
          columnEntries.forEach((entry) => column.append(renderFlowEntry(entry)));
          return column;
        }));
        scheduleFaviconFlush();
        window.requestAnimationFrame(settleLayout);
      }
    }

    window.requestAnimationFrame(settleLayout);
  }

  window.requestAnimationFrame(applyLayout);
}

function render() {
  closeFolderCascade();
  resetFaviconQueue();
  state.allBookmarks = collectDirectItems(currentFolder(), currentPath());
  updateSummary();
  const hasResults = state.mode === "flow" ? renderFlow() : renderFolders();
  elements.emptyState.classList.toggle("is-hidden", hasResults);
  fitFlowLayout();
}

async function getBookmarkTree() {
  if (hasChromeBookmarks) {
    return new Promise((resolve, reject) => {
      chrome.bookmarks.getTree((tree) => {
        const error = chrome.runtime && chrome.runtime.lastError;
        if (error) {
          reject(new Error(error.message));
          return;
        }

        resolve(tree);
      });
    });
  }

  const demoMode = new URLSearchParams(window.location.search).get("demo");
  const largeDemo = demoMode === "large" || demoMode === "flat";
  const demoBookmarks = largeDemo
    ? Array.from({ length: 120 }, (_, index) => ({
      title: t("demoStressBookmark", [String(index + 1)]),
      url: `https://example.com/bookmark-${index + 1}`
    }))
    : [];
  const flatBookmarks = demoMode === "flat"
    ? Array.from({ length: 150 }, (_, index) => ({
      title: t("demoStressBookmark", [String(index + 1)]),
      url: `https://example.com/top-${index + 1}`
    }))
    : [];

  let demoId = 0;
  function withDemoIds(node, parentId = "") {
    const id = `demo-${++demoId}`;
    const copy = {
      ...node,
      id
    };

    if (parentId) {
      copy.parentId = parentId;
    }

    if (Array.isArray(node.children)) {
      copy.children = node.children.map((child, index) => ({
        ...withDemoIds(child, id),
        index
      }));
    }

    return copy;
  }

  return [withDemoIds({
    title: "",
    children: [
      {
        title: t("demoBookmarksBar"),
        children: [
          ...flatBookmarks,
          { title: t("demoBookmark", ["1"]), url: "https://example.com/bookmark-1" },
          { title: t("demoBookmark", ["2"]), url: "https://example.com/bookmark-2" },
          {
            title: t("demoTools"),
            children: [
              { title: t("demoTool", ["1"]), url: "https://example.com/tool-1" },
              { title: t("demoTool", ["2"]), url: "https://example.com/tool-2" },
              { title: t("demoTool", ["3"]), url: "https://example.com/tool-3" }
            ]
          },
          {
            title: t("demoDevResources"),
            children: [
              { title: t("demoResource", ["1"]), url: "https://example.com/docs-1" },
              { title: t("demoResource", ["2"]), url: "https://example.com/docs-2" },
              { title: t("demoResource", ["3"]), url: "https://example.com/docs-3" },
              { title: t("demoResource", ["4"]), url: "https://example.com/docs-4" },
              { title: t("demoResource", ["5"]), url: "https://example.com/docs-5" }
            ]
          },
          {
            title: t("demoFavorites"),
            children: [
              { title: t("demoFavorite", ["1"]), url: "https://example.com/common-1" },
              { title: t("demoFavorite", ["2"]), url: "https://example.com/common-2" },
              { title: t("demoFavorite", ["3"]), url: "https://example.com/common-3" },
              { title: t("demoFavorite", ["4"]), url: "https://example.com/common-4" }
            ]
          },
          {
            title: t("demoLongList"),
            children: demoBookmarks
          }
        ]
      },
      {
        title: t("demoOtherBookmarks"),
        children: [
          { title: t("demoOther", ["1"]), url: "https://example.com/other-1" },
          { title: t("demoOther", ["2"]), url: "https://example.com/other-2" },
          { title: t("demoOther", ["3"]), url: "https://example.com/other-3" },
          { title: t("demoOther", ["4"]), url: "https://example.com/other-4" },
          { title: t("demoOther", ["5"]), url: "https://example.com/other-5" },
          { title: t("demoOther", ["6"]), url: "https://example.com/other-6" }
        ]
      }
    ]
  })];
}

async function loadBookmarks() {
  elements.summary.textContent = t("loading");

  try {
    const tree = await getBookmarkTree();
    const root = tree[0] || { children: [] };
    state.bookmarkBar = bookmarkBarOf(root);
    state.folderStack = [];
    state.allBookmarks = collectDirectItems(currentFolder(), currentPath());
    render();
  } catch (error) {
    elements.summary.textContent = t("loadFailed");
    elements.flowView.replaceChildren();
    elements.folderView.replaceChildren();
    elements.emptyState.classList.remove("is-hidden");
  }
}

function wireEvents() {
  if (viewMode === "tab" || viewMode === "window") {
    elements.openTabButton.classList.add("is-hidden");
  }

  window.addEventListener("resize", () => {
    closeFolderCascade();
    fitFlowLayout();
  });

  if (viewMode === "window") {
    window.addEventListener("blur", () => {
      window.clearTimeout(closeOnBlurTimer);
      closeOnBlurTimer = window.setTimeout(() => window.close(), 160);
    });

    window.addEventListener("focus", () => {
      window.clearTimeout(closeOnBlurTimer);
    });
  }

  elements.searchInput.addEventListener("input", (event) => {
    state.query = normalizeText(event.currentTarget.value.trim());
    clearDragState();
    render();
  });

  elements.searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.currentTarget.value = "";
      state.query = "";
      clearDragState();
      render();
    }
  });

  document.addEventListener("click", (event) => {
    if (activeContextMenu && !activeContextMenu.contains(event.target)) {
      closeContextMenu();
    }

    const clickedFolderLink = event.target instanceof Element && event.target.closest(".folder-link");
    if (
      activeFolderCascade &&
      !activeFolderCascade.root.contains(event.target) &&
      !clickedFolderLink
    ) {
      closeFolderCascade();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (activeEditDialog) {
        closeEditDialog();
        return;
      }

      if (activeContextMenu) {
        closeContextMenu();
        return;
      }

      if (activeFolderCascade) {
        closeFolderCascade();
        return;
      }

      if (draggedBookmarkId) {
        draggedBookmarkId = "";
        clearDragState();
        return;
      }
    }

    const key = event.key.toLocaleLowerCase();
    if ((event.ctrlKey || event.metaKey) && key === "k") {
      event.preventDefault();
      elements.searchInput.focus();
      elements.searchInput.select();
    }
  });

  elements.refreshButton.addEventListener("click", () => {
    refreshFavicons();
  });

  elements.themeButtons.forEach((button) => {
    button.addEventListener("click", () => {
      setTheme(button.dataset.theme);
    });
  });

  elements.openTabButton.addEventListener("click", () => {
    if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getURL) {
      window.open(chrome.runtime.getURL("bookmarks.html?view=tab"), "_blank", "noopener");
      return;
    }

    window.open(window.location.href, "_blank", "noopener");
  });

  elements.modeButtons.forEach((button) => {
    button.addEventListener("click", () => setMode(button.dataset.mode));
  });
}

applyStaticI18n();
wireEvents();
setMode(state.mode);
loadTheme().finally(() => loadIconCache().finally(loadBookmarks));
