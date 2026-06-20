let bookmarkWindowId = null;
const OVERLAY_MESSAGE = "parallel-bookmarks:show";
const TREE_REQUEST_MESSAGE = "parallel-bookmarks:getTree";
const UPDATE_BOOKMARK_MESSAGE = "parallel-bookmarks:updateBookmark";
const DELETE_BOOKMARK_MESSAGE = "parallel-bookmarks:deleteBookmark";
const MOVE_BOOKMARK_MESSAGE = "parallel-bookmarks:moveBookmark";
const GET_ICON_CACHE_MESSAGE = "parallel-bookmarks:getIconCache";
const SAVE_ICON_CACHE_MESSAGE = "parallel-bookmarks:saveIconCache";
const CLEAR_ICON_CACHE_MESSAGE = "parallel-bookmarks:clearIconCache";
const SAVE_THEME_MESSAGE = "parallel-bookmarks:saveTheme";
const ICON_CACHE_KEY = "parallelBookmarksIconCache";
const THEME_KEY = "parallelBookmarksTheme";
const ICON_CACHE_MAX_ENTRIES = 2500;
const THEME_OPTIONS = ["default", "cool", "cute", "fresh"];
let bookmarkTreeCache = null;
let bookmarkTreePromise = null;
let iconCache = null;
let iconCachePromise = null;
let iconCacheSaveTimer = null;
const MESSAGE_KEYS = [
  "extensionShortName",
  "loading",
  "loadFailed",
  "searchPlaceholder",
  "themeSelector",
  "themeDefault",
  "themeCool",
  "themeCute",
  "themeFresh",
  "refreshIcons",
  "close",
  "emptyTitle",
  "unnamedBookmark",
  "bookmarkHeading",
  "bookmarkCount",
  "matchedBookmarkCount",
  "folderItemCount",
  "backToParent",
  "openBookmark",
  "editBookmark",
  "copyUrl",
  "refreshBookmarkIcon",
  "deleteBookmark",
  "editTitle",
  "bookmarkTitle",
  "bookmarkUrl",
  "save",
  "cancel",
  "confirmDeleteBookmark",
  "operationFailed"
];
const MESSAGE_SUBSTITUTIONS = {
  bookmarkCount: ["$1"],
  confirmDeleteBookmark: ["$1"],
  folderItemCount: ["$1"],
  matchedBookmarkCount: ["$1", "$2"]
};

function getBookmarkTree() {
  return new Promise((resolve, reject) => {
    chrome.bookmarks.getTree((tree) => {
      const error = chrome.runtime.lastError;
      if (error) {
        reject(new Error(error.message));
        return;
      }

      resolve(tree);
    });
  });
}

function refreshBookmarkTree() {
  if (!bookmarkTreePromise) {
    bookmarkTreePromise = getBookmarkTree()
      .then((tree) => {
        bookmarkTreeCache = tree;
        return tree;
      })
      .finally(() => {
        bookmarkTreePromise = null;
      });
  }

  return bookmarkTreePromise;
}

function getCachedBookmarkTree() {
  return bookmarkTreeCache ? Promise.resolve(bookmarkTreeCache) : refreshBookmarkTree();
}

function getLocalizedMessages() {
  return MESSAGE_KEYS.reduce((messages, key) => {
    const substitutions = MESSAGE_SUBSTITUTIONS[key];
    messages[key] = substitutions
      ? chrome.i18n.getMessage(key, substitutions)
      : chrome.i18n.getMessage(key) || "";
    return messages;
  }, {});
}

function invalidateBookmarkCache() {
  bookmarkTreeCache = null;
}

function normalizeTheme(value) {
  return THEME_OPTIONS.includes(value) ? value : "default";
}

function getSavedTheme() {
  return new Promise((resolve) => {
    chrome.storage.local.get([THEME_KEY], (result) => {
      resolve(normalizeTheme(chrome.runtime.lastError ? "" : result[THEME_KEY]));
    });
  });
}

function saveTheme(theme) {
  const normalizedTheme = normalizeTheme(theme);
  return new Promise((resolve, reject) => {
    chrome.storage.local.set({ [THEME_KEY]: normalizedTheme }, () => {
      const error = chrome.runtime.lastError;
      if (error) {
        reject(new Error(error.message));
        return;
      }

      resolve(normalizedTheme);
    });
  });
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

function getIconCache() {
  if (iconCache) {
    return Promise.resolve(iconCache);
  }

  if (!iconCachePromise) {
    iconCachePromise = new Promise((resolve) => {
      chrome.storage.local.get([ICON_CACHE_KEY], (result) => {
        iconCache = normalizeIconCache(chrome.runtime.lastError ? null : result[ICON_CACHE_KEY]);
        resolve(iconCache);
      });
    }).finally(() => {
      iconCachePromise = null;
    });
  }

  return iconCachePromise;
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

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;

  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }

  return btoa(binary);
}

async function iconDataFromIconUrl(iconUrl) {
  try {
    const parsedUrl = new URL(iconUrl);
    const runtimeUrl = new URL(chrome.runtime.getURL("/"));
    if (
      parsedUrl.origin !== runtimeUrl.origin ||
      !parsedUrl.pathname.startsWith("/_favicon/")
    ) {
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

function scheduleIconCacheSave(cache) {
  clearTimeout(iconCacheSaveTimer);
  iconCacheSaveTimer = setTimeout(() => {
    iconCacheSaveTimer = null;
    chrome.storage.local.set({ [ICON_CACHE_KEY]: cache }, () => {});
  }, 900);
}

async function saveIconCacheEntry(pageUrl, iconUrl, iconData) {
  const normalizedPageUrl = String(pageUrl || "");
  const normalizedIconUrl = String(iconUrl || "");
  const normalizedIconData = typeof iconData === "string" &&
    iconData.startsWith("data:image/") ? iconData : "";
  if (!normalizedPageUrl || !normalizedIconUrl) {
    return null;
  }

  const cache = await getIconCache();
  const existingIconData = cache[normalizedPageUrl] && cache[normalizedPageUrl].iconData;
  const iconDataToStore = normalizedIconData || await iconDataFromIconUrl(normalizedIconUrl);
  cache[normalizedPageUrl] = {
    iconUrl: normalizedIconUrl,
    iconData: iconDataToStore || existingIconData || "",
    updatedAt: Date.now()
  };
  pruneIconCache(cache);
  scheduleIconCacheSave(cache);

  return cache[normalizedPageUrl];
}

async function clearIconCache(pageUrl) {
  const cache = await getIconCache();
  const normalizedPageUrl = String(pageUrl || "");

  if (normalizedPageUrl) {
    delete cache[normalizedPageUrl];
  } else {
    Object.keys(cache).forEach((key) => {
      delete cache[key];
    });
  }

  scheduleIconCacheSave(cache);
  return cache;
}

function updateBookmark(id, changes) {
  return new Promise((resolve, reject) => {
    chrome.bookmarks.update(id, changes, (bookmark) => {
      const error = chrome.runtime.lastError;
      if (error) {
        reject(new Error(error.message));
        return;
      }

      invalidateBookmarkCache();
      resolve(bookmark);
    });
  });
}

function deleteBookmark(id) {
  return new Promise((resolve, reject) => {
    chrome.bookmarks.remove(id, () => {
      const error = chrome.runtime.lastError;
      if (error) {
        reject(new Error(error.message));
        return;
      }

      invalidateBookmarkCache();
      resolve();
    });
  });
}

function moveBookmark(id, parentId, index) {
  return new Promise((resolve, reject) => {
    chrome.bookmarks.move(id, {
      parentId,
      index
    }, (bookmark) => {
      const error = chrome.runtime.lastError;
      if (error) {
        reject(new Error(error.message));
        return;
      }

      invalidateBookmarkCache();
      resolve(bookmark);
    });
  });
}

function executeScript(tabId, files) {
  return new Promise((resolve, reject) => {
    chrome.scripting.executeScript({
      target: { tabId },
      files
    }, (result) => {
      const error = chrome.runtime.lastError;
      if (error) {
        reject(new Error(error.message));
        return;
      }

      resolve(result);
    });
  });
}

function sendTabMessage(tabId, message) {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      const error = chrome.runtime.lastError;
      if (error) {
        reject(new Error(error.message));
        return;
      }

      resolve(response);
    });
  });
}

function getLastFocusedWindow() {
  return new Promise((resolve) => {
    chrome.windows.getLastFocused((windowInfo) => {
      resolve(chrome.runtime.lastError ? null : windowInfo);
    });
  });
}

function getWindow(windowId) {
  return new Promise((resolve) => {
    chrome.windows.get(windowId, (windowInfo) => {
      resolve(chrome.runtime.lastError ? null : windowInfo);
    });
  });
}

function updateWindow(windowId, updateInfo) {
  return new Promise((resolve) => {
    chrome.windows.update(windowId, updateInfo, (windowInfo) => {
      resolve(chrome.runtime.lastError ? null : windowInfo);
    });
  });
}

function createWindow(createInfo) {
  return new Promise((resolve) => {
    chrome.windows.create(createInfo, (windowInfo) => {
      resolve(chrome.runtime.lastError ? null : windowInfo);
    });
  });
}

function queryTabs(queryInfo) {
  return new Promise((resolve) => {
    chrome.tabs.query(queryInfo, (tabs) => {
      resolve(chrome.runtime.lastError ? [] : tabs);
    });
  });
}

function updateTab(tabId, updateInfo) {
  return new Promise((resolve) => {
    chrome.tabs.update(tabId, updateInfo, (tab) => {
      resolve(chrome.runtime.lastError ? null : tab);
    });
  });
}

function bookmarkWindowUrl(sourceTab) {
  const url = new URL(chrome.runtime.getURL("bookmarks.html"));
  url.searchParams.set("view", "window");
  if (sourceTab && typeof sourceTab.id === "number") {
    url.searchParams.set("sourceTabId", String(sourceTab.id));
  }
  return url.toString();
}

function canShowOverlay(tab) {
  const url = tab && (tab.url || tab.pendingUrl || "");
  if (!url) {
    return false;
  }

  try {
    const parsedUrl = new URL(url);
    const protocol = parsedUrl.protocol;
    const host = parsedUrl.hostname;
    const isStorePage =
      host === "chromewebstore.google.com" ||
      host === "microsoftedge.microsoft.com" ||
      (host === "chrome.google.com" && parsedUrl.pathname.startsWith("/webstore"));

    return (protocol === "http:" || protocol === "https:") && !isStorePage;
  } catch {
    return false;
  }
}

async function openBookmarkWindow(sourceTab = null) {
  const targetUrl = bookmarkWindowUrl(sourceTab);
  if (bookmarkWindowId !== null) {
    const existingWindow = await getWindow(bookmarkWindowId);
    if (existingWindow) {
      const tabs = await queryTabs({ windowId: bookmarkWindowId });
      if (tabs[0] && typeof tabs[0].id === "number") {
        await updateTab(tabs[0].id, {
          active: true,
          url: targetUrl
        });
      }
      await updateWindow(bookmarkWindowId, {
        focused: true,
        state: "normal"
      });
      return;
    }
  }

  const focusedWindow = await getLastFocusedWindow();
  const focusedWidth = focusedWindow && focusedWindow.width ? focusedWindow.width : 1500;
  const focusedHeight = focusedWindow && focusedWindow.height ? focusedWindow.height : 920;
  const width = Math.min(Math.max(420, Math.floor(focusedWidth * 0.34)), Math.max(420, focusedWidth - 24));
  const height = Math.min(Math.max(640, focusedHeight - 88), Math.max(640, focusedHeight - 40));
  const createInfo = {
    url: targetUrl,
    type: "popup",
    width,
    height,
    focused: true
  };

  if (
    focusedWindow &&
    Number.isFinite(focusedWindow.left) &&
    Number.isFinite(focusedWindow.top) &&
    Number.isFinite(focusedWindow.width)
  ) {
    createInfo.left = focusedWindow.left + Math.max(0, focusedWindow.width - width - 12);
    createInfo.top = focusedWindow.top + 64;
  }

  const newWindow = await createWindow(createInfo);
  bookmarkWindowId = newWindow && newWindow.id ? newWindow.id : null;
}

async function openBookmarkOverlay(tab) {
  if (!tab || typeof tab.id !== "number" || !canShowOverlay(tab)) {
    await openBookmarkWindow(tab);
    return;
  }

  try {
    const treePromise = getCachedBookmarkTree();
    const iconCachePromise = getIconCache();
    const themePromise = getSavedTheme();
    await executeScript(tab.id, ["overlay.js"]);
    const [tree, cachedIcons, theme] = await Promise.all([treePromise, iconCachePromise, themePromise]);
    await sendTabMessage(tab.id, {
      type: OVERLAY_MESSAGE,
      tree,
      messages: getLocalizedMessages(),
      faviconBaseUrl: chrome.runtime.getURL("/_favicon/"),
      iconCache: cachedIcons,
      theme
    });
  } catch (error) {
    await openBookmarkWindow(tab);
  }
}

chrome.action.onClicked.addListener(openBookmarkOverlay);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message) {
    return false;
  }

  if (message.type === TREE_REQUEST_MESSAGE) {
    getCachedBookmarkTree()
      .then((tree) => sendResponse({ ok: true, tree }))
      .catch((error) => sendResponse({
        ok: false,
        error: error && error.message ? error.message : String(error)
      }));

    return true;
  }

  if (message.type === GET_ICON_CACHE_MESSAGE) {
    getIconCache()
      .then((cache) => sendResponse({ ok: true, iconCache: cache }))
      .catch((error) => sendResponse({
        ok: false,
        error: error && error.message ? error.message : String(error)
      }));

    return true;
  }

  if (message.type === SAVE_ICON_CACHE_MESSAGE) {
    saveIconCacheEntry(message.pageUrl, message.iconUrl, message.iconData)
      .then((entry) => sendResponse({ ok: true, entry }))
      .catch((error) => sendResponse({
        ok: false,
        error: error && error.message ? error.message : String(error)
      }));

    return true;
  }

  if (message.type === CLEAR_ICON_CACHE_MESSAGE) {
    clearIconCache(message.pageUrl)
      .then((cache) => sendResponse({ ok: true, iconCache: cache }))
      .catch((error) => sendResponse({
        ok: false,
        error: error && error.message ? error.message : String(error)
      }));

    return true;
  }

  if (message.type === SAVE_THEME_MESSAGE) {
    saveTheme(message.theme)
      .then((theme) => sendResponse({ ok: true, theme }))
      .catch((error) => sendResponse({
        ok: false,
        error: error && error.message ? error.message : String(error)
      }));

    return true;
  }

  if (message.type === UPDATE_BOOKMARK_MESSAGE) {
    updateBookmark(String(message.id || ""), {
      title: String(message.title || ""),
      url: String(message.url || "")
    })
      .then((bookmark) => sendResponse({ ok: true, bookmark }))
      .catch((error) => sendResponse({
        ok: false,
        error: error && error.message ? error.message : String(error)
      }));

    return true;
  }

  if (message.type === DELETE_BOOKMARK_MESSAGE) {
    deleteBookmark(String(message.id || ""))
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({
        ok: false,
        error: error && error.message ? error.message : String(error)
      }));

    return true;
  }

  if (message.type === MOVE_BOOKMARK_MESSAGE) {
    moveBookmark(
      String(message.id || ""),
      String(message.parentId || ""),
      Number(message.index || 0)
    )
      .then((bookmark) => sendResponse({ ok: true, bookmark }))
      .catch((error) => sendResponse({
        ok: false,
        error: error && error.message ? error.message : String(error)
      }));

    return true;
  }

  return false;
});

chrome.windows.onRemoved.addListener((windowId) => {
  if (windowId === bookmarkWindowId) {
    bookmarkWindowId = null;
  }
});

[
  chrome.bookmarks.onCreated,
  chrome.bookmarks.onRemoved,
  chrome.bookmarks.onChanged,
  chrome.bookmarks.onMoved,
  chrome.bookmarks.onChildrenReordered,
  chrome.bookmarks.onImportEnded
].forEach((event) => {
  if (event && typeof event.addListener === "function") {
    event.addListener(invalidateBookmarkCache);
  }
});

refreshBookmarkTree().catch(() => {
  bookmarkTreeCache = null;
});
