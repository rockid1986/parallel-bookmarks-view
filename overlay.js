(() => {
  const MESSAGE_TYPE = "parallel-bookmarks:show";
  const UPDATE_BOOKMARK_MESSAGE = "parallel-bookmarks:updateBookmark";
  const DELETE_BOOKMARK_MESSAGE = "parallel-bookmarks:deleteBookmark";
  const MOVE_BOOKMARK_MESSAGE = "parallel-bookmarks:moveBookmark";
  const SAVE_ICON_CACHE_MESSAGE = "parallel-bookmarks:saveIconCache";
  const CLEAR_ICON_CACHE_MESSAGE = "parallel-bookmarks:clearIconCache";
  const SAVE_THEME_MESSAGE = "parallel-bookmarks:saveTheme";
  const HOST_ID = "parallel-bookmarks-overlay-host";
  const SCRIPT_READY_VALUE = "parallel-bookmarks-overlay-ready-v2";
  const THEME_OPTIONS = ["default", "cool", "cute", "fresh"];
  const THEME_MESSAGE_KEYS = {
    default: "themeDefault",
    cool: "themeCool",
    cute: "themeCute",
    fresh: "themeFresh"
  };
  let overlayHost = null;
  let overlayShadow = null;
  let removeResizeListener = null;
  let faviconQueue = [];
  let faviconQueueToken = 0;
  let faviconFlushTimer = null;
  const faviconPreloadImages = new Set();
  const faviconSuccessCache = new Map();
  const faviconDataCache = new Map();
  const faviconDataRequestCache = new Set();
  let faviconRefreshToken = "";
  let suppressBookmarkClickUntil = 0;
  let runtimeMessages = {};
  let runtimeFaviconBaseUrl = "";

  const existingController = window.__parallelBookmarksOverlayController;
  if (
    existingController &&
    existingController.version === SCRIPT_READY_VALUE &&
    typeof existingController.isAlive === "function"
  ) {
    try {
      if (existingController.isAlive()) {
        return;
      }
    } catch {
      // A stale content script can remain after the extension reloads.
    }
  }

  window.__parallelBookmarksOverlayReady = SCRIPT_READY_VALUE;
  window.__parallelBookmarksOverlayController = {
    version: SCRIPT_READY_VALUE,
    isAlive() {
      try {
        return Boolean(chrome && chrome.runtime && chrome.runtime.id);
      } catch {
        return false;
      }
    }
  };

  const fallbackMessages = {
    extensionShortName: "Parallel Bookmarks",
    loading: "Loading...",
    loadFailed: "Failed to load",
    searchPlaceholder: "Search title, URL, or folder",
    themeSelector: "Theme",
    themeDefault: "Original",
    themeCool: "Cool",
    themeCute: "Cute",
    themeFresh: "Fresh",
    refreshIcons: "Refresh site icons",
    close: "Close",
    emptyTitle: "No matching bookmarks",
    unnamedBookmark: "Untitled bookmark",
    bookmarkHeading: "Bookmarks",
    bookmarkCount: "$1 items",
    matchedBookmarkCount: "$1 / $2 items",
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
    operationFailed: "Operation failed"
  };

  function formatFallback(template, substitutions = []) {
    return substitutions.reduce(
      (text, value, index) => text.replaceAll(`$${index + 1}`, value),
      template
    );
  }

  function t(key, substitutions = []) {
    const values = Array.isArray(substitutions) ? substitutions : [substitutions];
    const template = runtimeMessages[key] || fallbackMessages[key] || key;
    if (template) {
      return formatFallback(template, values);
    }

    return key;
  }

  function normalizeTheme(theme) {
    return THEME_OPTIONS.includes(theme) ? theme : "default";
  }

  function themeLabel(theme) {
    return t(THEME_MESSAGE_KEYS[normalizeTheme(theme)]);
  }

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

  function hostnameOf(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return url;
    }
  }

  function iconLetter(bookmark) {
    const first = displayTitle(bookmark).trim().charAt(0);
    return first ? first.toUpperCase() : "•";
  }

  function chromeFaviconUrlOf(bookmark) {
    try {
      if (!runtimeFaviconBaseUrl) {
        return "";
      }

      const faviconUrl = new URL(runtimeFaviconBaseUrl);
      faviconUrl.searchParams.set("pageUrl", bookmark.url);
      faviconUrl.searchParams.set("size", "32");
      if (faviconRefreshToken) {
        faviconUrl.searchParams.set("refresh", faviconRefreshToken);
      }
      return faviconUrl.toString();
    } catch {
      return "";
    }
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

  function hydrateIconCache(cache) {
    if (!cache || typeof cache !== "object") {
      return;
    }

    Object.entries(cache).forEach(([pageUrl, entry]) => {
      if (entry && typeof entry.iconUrl === "string" && entry.iconUrl) {
        faviconSuccessCache.set(pageUrl, entry.iconUrl);
        if (typeof entry.iconData === "string" && entry.iconData.startsWith("data:image/")) {
          faviconDataCache.set(pageUrl, entry.iconData);
        }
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

  function rememberFaviconSuccess(bookmark, iconUrl, iconData = "") {
    if (!bookmark || !bookmark.url || !iconUrl) {
      return;
    }

    const stableIconUrl = stableIconUrlOf(iconUrl);
    const normalizedIconData = typeof iconData === "string" &&
      iconData.startsWith("data:image/") ? iconData : "";
    const previousIconData = faviconDataCache.get(bookmark.url) || "";
    const needsBackgroundIconData = !previousIconData &&
      !normalizedIconData &&
      runtimeFaviconBaseUrl &&
      stableIconUrl.startsWith(runtimeFaviconBaseUrl);
    const requestKey = `${bookmark.url}\n${stableIconUrl}`;
    const shouldRequestBackgroundIconData = needsBackgroundIconData &&
      !faviconDataRequestCache.has(requestKey);
    if (
      faviconSuccessCache.get(bookmark.url) === stableIconUrl &&
      (!normalizedIconData || previousIconData === normalizedIconData) &&
      !shouldRequestBackgroundIconData
    ) {
      return;
    }

    faviconSuccessCache.set(bookmark.url, stableIconUrl);
    if (normalizedIconData) {
      faviconDataCache.set(bookmark.url, normalizedIconData);
    }
    if (shouldRequestBackgroundIconData) {
      faviconDataRequestCache.add(requestKey);
    }
    sendBookmarkCommand({
      type: SAVE_ICON_CACHE_MESSAGE,
      pageUrl: bookmark.url,
      iconUrl: stableIconUrl,
      iconData: faviconDataCache.get(bookmark.url) || ""
    }).then((response) => {
      if (
        response &&
        response.entry &&
        typeof response.entry.iconData === "string" &&
        response.entry.iconData.startsWith("data:image/")
      ) {
        faviconDataCache.set(bookmark.url, response.entry.iconData);
      }
    }).catch(() => {});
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

  function clearStoredIconCache(pageUrl) {
    if (pageUrl) {
      faviconSuccessCache.delete(pageUrl);
      faviconDataCache.delete(pageUrl);
      Array.from(faviconDataRequestCache).forEach((key) => {
        if (key.startsWith(`${pageUrl}\n`)) {
          faviconDataRequestCache.delete(key);
        }
      });
    } else {
      faviconSuccessCache.clear();
      faviconDataCache.clear();
      faviconDataRequestCache.clear();
    }

    return sendBookmarkCommand({
      type: CLEAR_ICON_CACHE_MESSAGE,
      pageUrl: pageUrl || ""
    }).catch(() => {});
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

  function sendBookmarkCommand(message) {
    return new Promise((resolve, reject) => {
      try {
        if (
          typeof chrome === "undefined" ||
          !chrome.runtime ||
          typeof chrome.runtime.sendMessage !== "function"
        ) {
          reject(new Error(t("operationFailed")));
          return;
        }

        chrome.runtime.sendMessage(message, (response) => {
          try {
            const error = chrome.runtime.lastError;
            if (error) {
              reject(new Error(error.message));
              return;
            }

            if (!response || !response.ok) {
              reject(new Error(response && response.error ? response.error : t("operationFailed")));
              return;
            }

            resolve(response);
          } catch {
            reject(new Error(t("operationFailed")));
          }
        });
      } catch {
        reject(new Error(t("operationFailed")));
      }
    });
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

  function itemMatches(item, query) {
    if (!query) {
      return true;
    }

    return [
      item.title,
      item.url,
      item.pathText,
      item.host
    ].map(normalizeText).join(" ").includes(query);
  }

  function bookmarkBarOf(root) {
    const roots = childrenOf(root);
    return roots.find((node) => node.id === "1") ||
      roots.find((node) => childrenOf(node).length || isBookmark(node)) || {
      title: t("bookmarkHeading"),
      children: []
    };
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

  function buildEntries(folder, path, query, hasParent) {
    const items = collectDirectItems(folder, path).filter((item) => itemMatches(item, query));
    const entries = [];

    if (hasParent) {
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

  function styles() {
    return `
      :host {
        all: initial;
        position: fixed;
        inset: 0;
        z-index: 2147483647;
        font-family: "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", Arial, sans-serif;
        font-size: 14px;
        line-height: 1.4;
        -webkit-text-size-adjust: 100%;
        text-size-adjust: 100%;
        color: #18212f;
      }

      * {
        box-sizing: border-box;
      }

      .backdrop {
        position: absolute;
        inset: 0;
        background: transparent;
      }

      .panel {
        position: absolute;
        top: 8px;
        right: 8px;
        bottom: 8px;
        width: min(var(--overlay-panel-width), calc(100vw - 16px));
        display: flex;
        flex-direction: column;
        overflow: hidden;
        border: 1px solid #c8d2de;
        border-radius: 8px;
        background: #f8fafc;
        box-shadow: 0 22px 60px rgba(15, 23, 42, 0.28);
        --overlay-column-width: 300px;
        --overlay-column-count: 1;
        --overlay-panel-width: 360px;
        transform-origin: top right;
        animation: panel-in 120ms ease-out;
      }

      @keyframes panel-in {
        from {
          opacity: 0;
          transform: scale(0.98);
        }

        to {
          opacity: 1;
          transform: scale(1);
        }
      }

      .topbar {
        display: flex;
        align-items: center;
        gap: 8px;
        min-height: 52px;
        padding: 8px 10px;
        border-bottom: 1px solid #dbe2ea;
        background: #ffffff;
        flex: 0 0 auto;
      }

      .title {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 1px;
        min-width: 88px;
        flex: 0 1 auto;
      }

      .title strong {
        max-width: 116px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font: 700 16px/1.2 "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", Arial, sans-serif;
      }

      .summary {
        color: #627184;
        font: 12px/1.2 "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", Arial, sans-serif;
        white-space: nowrap;
      }

      .search {
        display: flex;
        align-items: center;
        height: 36px;
        min-width: 82px;
        padding: 0 10px;
        border: 1px solid #dbe2ea;
        border-radius: 8px;
        background: #ffffff;
        flex: 1 1 96px;
      }

      .search input {
        all: initial;
        width: 100%;
        color: #18212f;
        font: 13px/1.2 "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", Arial, sans-serif;
      }

      .theme-switch {
        display: flex;
        align-items: center;
        gap: 3px;
        height: 36px;
        padding: 3px;
        border: 1px solid #dbe2ea;
        border-radius: 8px;
        background: #eef2f6;
        flex: 0 0 auto;
      }

      .theme-button {
        all: initial;
        display: grid;
        place-items: center;
        width: 28px;
        height: 28px;
        border-radius: 6px;
        cursor: pointer;
        box-sizing: border-box;
      }

      .theme-button:hover,
      .theme-button:focus-visible {
        background: rgba(255, 255, 255, 0.72);
      }

      .theme-button.is-active {
        background: #ffffff;
        box-shadow: 0 1px 4px rgba(24, 33, 47, 0.12);
      }

      .theme-swatch {
        display: block;
        width: 16px;
        height: 16px;
        border: 1px solid rgba(24, 33, 47, 0.16);
        border-radius: 999px;
        box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.32);
      }

      .theme-swatch-default {
        background: linear-gradient(135deg, #ffffff 0 48%, #0f8f84 48% 72%, #efb340 72%);
      }

      .theme-swatch-cool {
        background: linear-gradient(135deg, #0b1220 0 40%, #18d2ff 40% 68%, #ff4d8d 68%);
      }

      .theme-swatch-cute {
        background: linear-gradient(135deg, #fff3f8 0 42%, #ff8ab3 42% 70%, #8b5cf6 70%);
      }

      .theme-swatch-fresh {
        background: linear-gradient(135deg, #f0fdf4 0 40%, #22c55e 40% 68%, #38bdf8 68%);
      }

      .icon-button,
      .close {
        all: initial;
        display: grid;
        place-items: center;
        width: 36px;
        height: 36px;
        border: 1px solid #dbe2ea;
        border-radius: 8px;
        color: #18212f;
        background: #ffffff;
        cursor: pointer;
        font: 14px/1 Arial, sans-serif;
        flex: 0 0 auto;
      }

      .icon-button svg {
        width: 18px;
        height: 18px;
        fill: none;
        stroke: currentColor;
        stroke-width: 2;
        stroke-linecap: round;
        stroke-linejoin: round;
      }

      .close {
        font-size: 22px;
      }

      .close:hover,
      .icon-button:hover,
      .icon-button:focus-visible,
      .bookmark-link:hover,
      .bookmark-link:focus-visible {
        background: #d9f2ee;
      }

      .folder-link {
        position: relative;
        padding-right: 18px;
      }

      .folder-link::after {
        content: "›";
        position: absolute;
        right: 7px;
        top: 50%;
        transform: translateY(-50%);
        color: #627184;
        font: 17px/1 "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", Arial, sans-serif;
      }

      .bookmark-link[draggable="true"] {
        cursor: grab;
      }

      .bookmark-link[draggable="true"]:active {
        cursor: grabbing;
      }

      .content {
        min-height: 0;
        height: 100%;
        padding: 8px 10px 12px;
        overflow: hidden auto;
      }

      .flow-list {
        display: flex;
        align-items: flex-start;
        width: calc(var(--overlay-column-count) * var(--overlay-column-width));
        max-width: 100%;
      }

      .flow-column {
        flex: 0 0 var(--overlay-column-width);
        min-width: 0;
      }

      .flow-column + .flow-column {
        border-left: 1px solid #dbe2ea;
      }

      .flow-entry {
        display: block;
        width: auto;
        break-inside: avoid;
        -webkit-column-break-inside: avoid;
      }

      .flow-entry.is-dragging {
        opacity: 0.45;
      }

      .flow-entry.drop-before .bookmark-link {
        background: rgba(217, 242, 238, 0.9);
        box-shadow: inset 0 3px 0 #0f8f84;
      }

      .flow-entry.drop-after .bookmark-link {
        background: rgba(217, 242, 238, 0.9);
        box-shadow: inset 0 -3px 0 #0f8f84;
      }

      .root-heading,
      .folder-heading {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        color: #627184;
        font: 700 11px/1.2 "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", Arial, sans-serif;
      }

      .root-heading {
        margin: 0 6px 5px;
        padding: 7px 8px 5px;
        border-radius: 7px;
        color: #18212f;
        background: linear-gradient(90deg, rgba(15, 143, 132, 0.12), rgba(47, 103, 216, 0.08));
      }

      .folder-heading {
        margin: 3px 6px 2px;
        padding: 6px 6px 4px;
        border-bottom: 1px solid rgba(219, 226, 234, 0.86);
      }

      .bookmark-link {
        display: grid;
        grid-template-columns: 22px minmax(0, 1fr);
        gap: 8px;
        align-items: center;
        width: calc(100% - 12px);
        min-height: 28px;
        margin: 1px 6px;
        padding: 3px 6px;
        border: 0;
        border-radius: 6px;
        color: #18212f;
        background: transparent;
        cursor: pointer;
        font: 14px/1.25 "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", Arial, sans-serif;
        text-decoration: none;
        text-align: left;
        outline: 0;
      }

      .site-icon {
        display: inline-grid;
        place-items: center;
        width: 18px;
        height: 18px;
        border-radius: 4px;
        color: transparent;
        background: #ffffff;
        border: 1px solid rgba(200, 210, 222, 0.9);
        overflow: hidden;
        font: 700 9px/1 Arial, sans-serif;
      }

      .site-icon img {
        display: block;
        width: 16px;
        height: 16px;
      }

      .site-icon.fallback {
        color: #ffffff;
        background: #2f67d8;
        border-color: transparent;
      }

      .folder-icon {
        position: relative;
        background: #fff8e3;
        border-color: rgba(239, 179, 64, 0.7);
      }

      .folder-icon::before {
        content: "";
        width: 14px;
        height: 10px;
        border-radius: 2px;
        background: #efb340;
        box-shadow: 3px -3px 0 -1px rgba(239, 179, 64, 0.72);
      }

      .back-icon {
        color: #ffffff;
        background: #0f8f84;
        border-color: transparent;
      }

      .bookmark-text {
        min-width: 0;
      }

      .bookmark-title {
        display: block;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font: 14px/1.25 "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", Arial, sans-serif;
      }

      .bookmark-url {
        display: none;
        overflow: hidden;
        margin-top: 1px;
        color: #627184;
        text-overflow: ellipsis;
        white-space: nowrap;
        font: 11px/1.2 "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", Arial, sans-serif;
      }

      .context-menu {
        position: fixed;
        z-index: 2147483647;
        min-width: 138px;
        padding: 5px;
        border: 1px solid #c8d2de;
        border-radius: 7px;
        background: #ffffff;
        box-shadow: 0 12px 28px rgba(15, 23, 42, 0.18);
      }

      .menu-item {
        all: initial;
        display: block;
        width: 100%;
        padding: 8px 10px;
        border-radius: 5px;
        color: #18212f;
        cursor: pointer;
        font: 13px/1.2 "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", Arial, sans-serif;
        box-sizing: border-box;
      }

      .menu-item:hover,
      .menu-item:focus-visible {
        background: #d9f2ee;
      }

      .menu-item.danger {
        color: #b42318;
      }

      .folder-cascade-root {
        position: fixed;
        inset: 0;
        z-index: 2147483647;
        pointer-events: none;
        --cascade-surface: rgba(17, 24, 39, 0.97);
        --cascade-line: rgba(148, 163, 184, 0.24);
        --cascade-line-strong: rgba(148, 163, 184, 0.42);
        --cascade-text: #f8fafc;
        --cascade-muted: #cbd5e1;
        --cascade-accent-soft: rgba(56, 189, 248, 0.18);
        --cascade-blue: #38bdf8;
        --cascade-amber: #f59e0b;
      }

      .folder-cascade-root.theme-cool {
        --cascade-surface: rgba(9, 16, 30, 0.97);
        --cascade-line: rgba(125, 211, 252, 0.24);
        --cascade-line-strong: rgba(45, 212, 191, 0.42);
        --cascade-text: #e8f4ff;
        --cascade-muted: #b7cce2;
        --cascade-accent-soft: rgba(34, 211, 238, 0.16);
        --cascade-blue: #38bdf8;
        --cascade-amber: #f472b6;
      }

      .folder-cascade-root.theme-cute {
        --cascade-surface: rgba(36, 24, 48, 0.97);
        --cascade-line: rgba(244, 114, 182, 0.24);
        --cascade-line-strong: rgba(244, 114, 182, 0.42);
        --cascade-text: #fff7fb;
        --cascade-muted: #fbcfe8;
        --cascade-accent-soft: rgba(244, 114, 182, 0.18);
        --cascade-blue: #8b5cf6;
        --cascade-amber: #f9a8d4;
      }

      .folder-cascade-root.theme-fresh {
        --cascade-surface: rgba(14, 32, 30, 0.97);
        --cascade-line: rgba(34, 197, 94, 0.24);
        --cascade-line-strong: rgba(20, 184, 166, 0.42);
        --cascade-text: #f0fdf4;
        --cascade-muted: #bbf7d0;
        --cascade-accent-soft: rgba(20, 184, 166, 0.18);
        --cascade-blue: #0ea5e9;
        --cascade-amber: #84cc16;
      }

      .folder-cascade-panel {
        position: fixed;
        display: flex;
        align-items: stretch;
        min-width: 270px;
        max-height: calc(100vh - 16px);
        padding: 5px 4px;
        border: 1px solid var(--cascade-line-strong);
        border-radius: 8px;
        color: var(--cascade-text);
        background: var(--cascade-surface);
        box-shadow: 0 14px 34px rgba(15, 23, 42, 0.2);
        pointer-events: auto;
      }

      .folder-cascade-column {
        width: 270px;
        min-width: 0;
        flex: 0 0 270px;
      }

      .folder-cascade-column + .folder-cascade-column {
        border-left: 1px solid var(--cascade-line);
      }

      .folder-cascade-panel .bookmark-link {
        width: calc(100% - 8px);
        min-height: 28px;
        margin: 1px 4px;
        padding-top: 3px;
        padding-bottom: 3px;
        color: var(--cascade-text);
      }

      .folder-cascade-panel .bookmark-link:hover,
      .folder-cascade-panel .bookmark-link:focus-visible {
        background: var(--cascade-accent-soft);
      }

      .folder-cascade-panel .bookmark-url {
        display: none;
      }

      .folder-cascade-panel .folder-link::after {
        color: var(--cascade-muted);
      }

      .folder-cascade-panel .site-icon {
        background: #f8fafc;
        border-color: var(--cascade-line);
      }

      .folder-cascade-panel .site-icon.fallback {
        color: #ffffff;
        background: var(--cascade-blue);
        border-color: transparent;
      }

      .folder-cascade-panel .folder-icon {
        background: rgba(245, 158, 11, 0.16);
        border-color: var(--cascade-line-strong);
      }

      .folder-cascade-panel .folder-icon::before {
        background: var(--cascade-amber);
        box-shadow: 3px -3px 0 -1px var(--cascade-line-strong);
      }

      .dialog-backdrop {
        position: fixed;
        inset: 0;
        z-index: 2147483647;
        display: grid;
        place-items: center;
        background: rgba(15, 23, 42, 0.18);
      }

      .edit-dialog {
        width: min(420px, calc(100vw - 32px));
        padding: 16px;
        border: 1px solid #c8d2de;
        border-radius: 8px;
        background: #ffffff;
        box-shadow: 0 18px 44px rgba(15, 23, 42, 0.22);
      }

      .edit-dialog h2 {
        margin: 0 0 12px;
        color: #18212f;
        font: 700 15px/1.25 "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", Arial, sans-serif;
      }

      .dialog-field {
        display: block;
        margin-top: 10px;
        color: #627184;
        font: 12px/1.2 "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", Arial, sans-serif;
      }

      .dialog-field input {
        all: initial;
        display: block;
        width: 100%;
        margin-top: 5px;
        padding: 8px 9px;
        border: 1px solid #dbe2ea;
        border-radius: 6px;
        color: #18212f;
        background: #ffffff;
        font: 13px/1.25 "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", Arial, sans-serif;
        box-sizing: border-box;
      }

      .dialog-error {
        min-height: 18px;
        margin-top: 8px;
        color: #b42318;
        font: 12px/1.3 "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", Arial, sans-serif;
      }

      .dialog-actions {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
        margin-top: 14px;
      }

      .dialog-button {
        all: initial;
        min-width: 70px;
        padding: 8px 12px;
        border: 1px solid #dbe2ea;
        border-radius: 6px;
        color: #18212f;
        background: #ffffff;
        cursor: pointer;
        text-align: center;
        font: 13px/1 "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", Arial, sans-serif;
      }

      .dialog-button.primary {
        color: #ffffff;
        border-color: #0f8f84;
        background: #0f8f84;
      }

      .empty {
        display: grid;
        place-items: center;
        height: 100%;
        color: #627184;
        font: 14px/1.4 "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", Arial, sans-serif;
      }

      .panel.theme-cool {
        --theme-bg: radial-gradient(circle at 18% 12%, rgba(45, 212, 191, 0.22), transparent 32%), linear-gradient(135deg, #07111f, #111827 48%, #1b1230);
        --theme-surface: rgba(15, 23, 42, 0.92);
        --theme-surface-soft: rgba(20, 35, 52, 0.92);
        --theme-line: rgba(125, 211, 252, 0.22);
        --theme-line-strong: rgba(45, 212, 191, 0.42);
        --theme-text: #e8f4ff;
        --theme-muted: #93aeca;
        --theme-accent: #22d3ee;
        --theme-accent-soft: rgba(34, 211, 238, 0.16);
        --theme-blue: #38bdf8;
        --theme-amber: #f472b6;
        --theme-heading: rgba(34, 211, 238, 0.14);
        --theme-shadow: 0 24px 70px rgba(0, 0, 0, 0.38);
      }

      .panel.theme-cute {
        --theme-bg: radial-gradient(circle at 16% 10%, rgba(255, 138, 179, 0.22), transparent 30%), linear-gradient(135deg, #fff7fb, #f5f3ff 52%, #fff7ed);
        --theme-surface: rgba(255, 255, 255, 0.9);
        --theme-surface-soft: rgba(255, 241, 246, 0.92);
        --theme-line: rgba(244, 114, 182, 0.22);
        --theme-line-strong: rgba(216, 103, 164, 0.34);
        --theme-text: #352538;
        --theme-muted: #8a657c;
        --theme-accent: #ec4899;
        --theme-accent-soft: rgba(244, 114, 182, 0.14);
        --theme-blue: #8b5cf6;
        --theme-amber: #f9a8d4;
        --theme-heading: rgba(244, 114, 182, 0.16);
        --theme-shadow: 0 22px 60px rgba(139, 92, 246, 0.2);
      }

      .panel.theme-fresh {
        --theme-bg: radial-gradient(circle at 20% 10%, rgba(134, 239, 172, 0.22), transparent 30%), linear-gradient(135deg, #f0fdf4, #eff6ff 58%, #f8fafc);
        --theme-surface: rgba(255, 255, 255, 0.92);
        --theme-surface-soft: rgba(236, 253, 245, 0.92);
        --theme-line: rgba(34, 197, 94, 0.2);
        --theme-line-strong: rgba(20, 184, 166, 0.36);
        --theme-text: #17312b;
        --theme-muted: #5d776f;
        --theme-accent: #14b8a6;
        --theme-accent-soft: rgba(20, 184, 166, 0.14);
        --theme-blue: #0ea5e9;
        --theme-amber: #84cc16;
        --theme-heading: rgba(20, 184, 166, 0.14);
        --theme-shadow: 0 22px 60px rgba(20, 184, 166, 0.18);
      }

      .panel:is(.theme-cool, .theme-cute, .theme-fresh) {
        color: var(--theme-text);
        border-color: var(--theme-line-strong);
        background: var(--theme-bg);
        box-shadow: var(--theme-shadow);
      }

      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .topbar,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .content {
        border-color: var(--theme-line);
        background: transparent;
      }

      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .title strong,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .bookmark-link,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .menu-item,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .edit-dialog h2,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .dialog-button {
        color: var(--theme-text);
      }

      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .summary,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .folder-heading,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .folder-link::after,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .bookmark-url,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .dialog-field,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .empty {
        color: var(--theme-muted);
      }

      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .search,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .theme-switch,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .icon-button,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .close,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .context-menu,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .edit-dialog,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .dialog-field input,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .dialog-button {
        color: var(--theme-text);
        border-color: var(--theme-line);
        background: var(--theme-surface);
      }

      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .search input,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .dialog-field input {
        color: var(--theme-text);
      }

      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .theme-button:hover,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .theme-button:focus-visible,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .theme-button.is-active,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .close:hover,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .icon-button:hover,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .icon-button:focus-visible,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .bookmark-link:hover,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .bookmark-link:focus-visible,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .menu-item:hover,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .menu-item:focus-visible {
        background: var(--theme-accent-soft);
      }

      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .theme-button.is-active {
        box-shadow: inset 0 0 0 1px var(--theme-line-strong);
      }

      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .flow-column + .flow-column,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .folder-heading {
        border-color: var(--theme-line);
      }

      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .root-heading {
        color: var(--theme-text);
        background: var(--theme-heading);
      }

      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .flow-entry.drop-before .bookmark-link {
        background: var(--theme-accent-soft);
        box-shadow: inset 0 3px 0 var(--theme-accent);
      }

      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .flow-entry.drop-after .bookmark-link {
        background: var(--theme-accent-soft);
        box-shadow: inset 0 -3px 0 var(--theme-accent);
      }

      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .site-icon {
        background: var(--theme-surface);
        border-color: var(--theme-line);
      }

      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .site-icon.fallback {
        color: #ffffff;
        background: var(--theme-blue);
        border-color: transparent;
      }

      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .folder-icon {
        background: var(--theme-surface-soft);
        border-color: var(--theme-line-strong);
      }

      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .folder-icon::before {
        background: var(--theme-amber);
        box-shadow: 3px -3px 0 -1px var(--theme-line-strong);
      }

      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .back-icon,
      .panel:is(.theme-cool, .theme-cute, .theme-fresh) .dialog-button.primary {
        color: #ffffff;
        border-color: var(--theme-accent);
        background: var(--theme-accent);
      }
    `;
  }

  function ensureHost() {
    if (overlayHost && overlayHost.isConnected) {
      return overlayHost;
    }

    const staleHost = document.getElementById(HOST_ID);
    if (staleHost) {
      staleHost.remove();
    }

    let host = document.createElement("div");
    host.id = HOST_ID;
    host.style.setProperty("font-size", "14px", "important");
    host.style.setProperty("line-height", "1.4", "important");
    host.style.setProperty(
      "font-family",
      '"Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", Arial, sans-serif',
      "important"
    );
    host.style.setProperty("text-size-adjust", "100%", "important");
    host.style.setProperty("-webkit-text-size-adjust", "100%", "important");
    host.style.setProperty("zoom", "1", "important");
    host.style.setProperty("contain", "layout style paint", "important");
    host.style.setProperty("isolation", "isolate", "important");
    document.documentElement.append(host);
    overlayHost = host;
    overlayShadow = null;
    return host;
  }

  function ensureShadow(host) {
    if (!overlayShadow) {
      overlayShadow = host.attachShadow({ mode: "closed" });
    }

    return overlayShadow;
  }

  function createBookmarkLink(bookmark, onOpen, onMenu, dragHandlers) {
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

      if (typeof onOpen === "function") {
        window.setTimeout(onOpen, 0);
      }
    });
    link.addEventListener("contextmenu", (event) => {
      if (typeof onMenu !== "function") {
        return;
      }

      event.preventDefault();
      onMenu(event, bookmark);
    });

    if (
      dragHandlers &&
      typeof dragHandlers.canDrag === "function" &&
      dragHandlers.canDrag(bookmark)
    ) {
      link.draggable = true;
      link.addEventListener("dragstart", (event) => dragHandlers.dragStart(event, bookmark));
      link.addEventListener("dragend", dragHandlers.dragEnd);
    }

    const icon = document.createElement("span");
    icon.className = "site-icon";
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

  function createFolderButton(folder, onOpen, hoverHandlers = {}) {
    const button = document.createElement("button");
    button.className = "bookmark-link folder-link";
    button.type = "button";
    button.title = folder.title;
    button.addEventListener("click", () => onOpen(folder));
    if (typeof hoverHandlers.open === "function") {
      button.addEventListener("mouseenter", () => {
        if (typeof hoverHandlers.cancelClose === "function") {
          hoverHandlers.cancelClose();
        }
        hoverHandlers.open(folder, button, hoverHandlers.hoverLevel || 0);
      });
    }
    if (typeof hoverHandlers.scheduleClose === "function") {
      button.addEventListener("mouseleave", hoverHandlers.scheduleClose);
    }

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

  function createBackButton(parentLabel, onBack) {
    const button = document.createElement("button");
    button.className = "bookmark-link back-link";
    button.type = "button";
    button.addEventListener("click", onBack);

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
    path.textContent = parentLabel;

    text.append(title, path);
    button.append(icon, text);
    return button;
  }

  function createRefreshIcon() {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");

    [
      "M21 12a9 9 0 0 1-15.53 6.21",
      "M3 12A9 9 0 0 1 18.53 5.79",
      "M3 19v-6h6",
      "M21 5v6h-6"
    ].forEach((value) => {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", value);
      svg.append(path);
    });

    return svg;
  }

  function flowEntryHeight(entry, scale = 1) {
    let height = 31;

    if (entry.type === "root") {
      height = 32;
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

  function renderFlowEntry(entry, handlers) {
    const item = document.createElement("div");
    item.className = "flow-entry";

    if (entry.type === "bookmark") {
      item.append(createBookmarkLink(
        entry.bookmark,
        handlers.onBookmarkOpen,
        handlers.openBookmarkMenu,
        handlers.dragHandlers
      ));
    } else if (entry.type === "folder") {
      item.append(createFolderButton(entry.bookmark, handlers.openFolder, handlers.folderCascadeHandlers));
    } else if (entry.type === "back") {
      item.append(createBackButton(handlers.parentLabel, handlers.backToParent));
    } else {
      const heading = document.createElement("div");
      heading.className = entry.type === "root" ? "root-heading" : "folder-heading";
      heading.textContent = entry.title || t("bookmarkHeading");
      item.append(heading);
    }

    if (
      entry.bookmark &&
      typeof handlers.prepareDropTarget === "function"
    ) {
      handlers.prepareDropTarget(item, entry.bookmark);
    }

    return item;
  }

  function drawColumns(list, entries, columnCount, maxHeight, handlers, heightScale = 1) {
    resetFaviconQueue();
    const columns = splitEntriesIntoColumns(entries, columnCount, maxHeight, heightScale);
    list.replaceChildren(...columns.map((columnEntries) => {
      const column = document.createElement("div");
      column.className = "flow-column";
      columnEntries.forEach((entry) => column.append(renderFlowEntry(entry, handlers)));
      return column;
    }));
    scheduleFaviconFlush();
  }

  function fitColumns(panel, content, list, entries, handlers) {
    const preferredWidth = 270;
    const minWidth = 230;
    const minPanelWidth = 360;
    const maxPanelWidth = Math.min(
      window.innerWidth - 16,
      Math.max(560, Math.min(1500, Math.floor(window.innerWidth * 0.72)))
    );
    const layoutWidthLimit = Math.max(minWidth, maxPanelWidth - 22);
    let columnWidth = preferredWidth;
    let columnCount = 1;
    panel.style.setProperty("--overlay-column-count", "1");
    panel.style.setProperty("--overlay-column-width", `${columnWidth}px`);
    panel.style.setProperty("--overlay-panel-width", `${minPanelWidth}px`);

    function applyLayout() {
      const contentStyle = window.getComputedStyle(content);
      const verticalPadding =
        Number.parseFloat(contentStyle.paddingTop || "0") +
        Number.parseFloat(contentStyle.paddingBottom || "0");
      const availableHeight = Math.max(1, content.clientHeight - verticalPadding - 4);
      const availableWidth = Math.min(Math.max(1, window.innerWidth - 38), layoutWidthLimit);
      const compactHeightScale = 0.86;
      let heightScale = compactHeightScale;
      const totalHeight = Math.max(1, entries.reduce((sum, entry) => sum + flowEntryHeight(entry, heightScale), 0));
      const neededColumns = Math.max(1, Math.ceil(totalHeight / availableHeight));
      const maxPreferredColumns = Math.max(1, Math.floor(availableWidth / preferredWidth));
      columnCount = neededColumns;
      columnWidth = preferredWidth;

      if (neededColumns > maxPreferredColumns) {
        columnWidth = Math.max(minWidth, Math.floor(availableWidth / neededColumns));
        columnCount = Math.max(1, Math.min(neededColumns, Math.floor(availableWidth / columnWidth)));
      }

      panel.style.setProperty("--overlay-column-count", String(columnCount));
      panel.style.setProperty("--overlay-column-width", `${columnWidth}px`);
      panel.style.setProperty("--overlay-panel-width", `${Math.min(maxPanelWidth, Math.max(minPanelWidth, (columnCount * columnWidth) + 22))}px`);
      drawColumns(list, entries, columnCount, availableHeight, handlers, heightScale);

      function settleLayout() {
        const maxColumns = Math.max(1, Math.floor(availableWidth / minWidth));
        const hasOverflow = list.scrollHeight > content.clientHeight + 2;
        if (hasOverflow && heightScale < 1) {
          heightScale = Math.min(1, heightScale + 0.07);
          drawColumns(list, entries, columnCount, availableHeight, handlers, heightScale);
          window.requestAnimationFrame(settleLayout);
          return;
        }

        if (
          hasOverflow &&
          columnCount < maxColumns
        ) {
          columnCount += 1;
          heightScale = compactHeightScale;
          columnWidth = Math.max(minWidth, Math.floor(availableWidth / columnCount));
          panel.style.setProperty("--overlay-column-count", String(columnCount));
          panel.style.setProperty("--overlay-column-width", `${columnWidth}px`);
          panel.style.setProperty("--overlay-panel-width", `${Math.min(maxPanelWidth, Math.max(minPanelWidth, (columnCount * columnWidth) + 22))}px`);
          drawColumns(list, entries, columnCount, availableHeight, handlers, heightScale);
          window.requestAnimationFrame(settleLayout);
        }
      }

      window.requestAnimationFrame(settleLayout);
    }

    window.requestAnimationFrame(applyLayout);
  }

  function renderOverlay(initialTree = [], options = {}) {
    runtimeMessages = options.messages || {};
    runtimeFaviconBaseUrl = options.faviconBaseUrl || "";
    hydrateIconCache(options.iconCache || {});
    let bookmarkBar = null;
    let isLoading = false;
    let loadError = "";
    const folderStack = [];
    const host = ensureHost();
    const shadow = ensureShadow(host);

    shadow.replaceChildren();
    if (removeResizeListener) {
      removeResizeListener();
      removeResizeListener = null;
    }

    const style = document.createElement("style");
    style.textContent = styles();

    const backdrop = document.createElement("div");
    backdrop.className = "backdrop";

    const panel = document.createElement("section");
    panel.className = "panel";

    const topbar = document.createElement("header");
    topbar.className = "topbar";

    const title = document.createElement("div");
    title.className = "title";

    const titleText = document.createElement("strong");
    titleText.textContent = t("extensionShortName");

    const summaryText = document.createElement("span");
    summaryText.className = "summary";
    title.append(titleText, summaryText);

    const searchWrap = document.createElement("label");
    searchWrap.className = "search";

    const search = document.createElement("input");
    search.type = "search";
    search.placeholder = t("searchPlaceholder");
    search.autocomplete = "off";
    search.spellcheck = false;
    searchWrap.append(search);

    const themeSwitch = document.createElement("div");
    themeSwitch.className = "theme-switch";
    themeSwitch.setAttribute("role", "group");
    themeSwitch.setAttribute("aria-label", t("themeSelector"));

    const themeButtons = THEME_OPTIONS.map((themeName) => {
      const button = document.createElement("button");
      button.className = "theme-button";
      button.type = "button";
      button.dataset.theme = themeName;
      button.title = themeLabel(themeName);
      button.setAttribute("aria-label", themeLabel(themeName));
      button.setAttribute("aria-pressed", "false");

      const swatch = document.createElement("span");
      swatch.className = `theme-swatch theme-swatch-${themeName}`;
      swatch.setAttribute("aria-hidden", "true");
      button.append(swatch);
      themeSwitch.append(button);
      return button;
    });

    const refreshIcons = document.createElement("button");
    refreshIcons.className = "icon-button";
    refreshIcons.type = "button";
    refreshIcons.title = t("refreshIcons");
    refreshIcons.setAttribute("aria-label", t("refreshIcons"));
    refreshIcons.append(createRefreshIcon());

    const close = document.createElement("button");
    close.className = "close";
    close.type = "button";
    close.title = t("close");
    close.textContent = "×";

    const content = document.createElement("main");
    content.className = "content";

    topbar.append(title, searchWrap, themeSwitch, refreshIcons, close);
    panel.append(topbar, content);
    shadow.append(style, backdrop, panel);

    const summary = summaryText;
    let activeMenu = null;
    let activeDialog = null;
    let draggedBookmarkId = "";
    let activeTheme = normalizeTheme(options.theme);
    let activeFolderCascade = null;
    let folderCascadeCloseTimer = null;

    function syncFolderCascadeTheme() {
      if (!activeFolderCascade) {
        return;
      }

      activeFolderCascade.root.className = "folder-cascade-root";
      if (activeTheme !== "default") {
        activeFolderCascade.root.classList.add(`theme-${activeTheme}`);
      }
    }

    function applyTheme(theme, config = {}) {
      const normalizedTheme = normalizeTheme(theme);
      activeTheme = normalizedTheme;

      THEME_OPTIONS.forEach((themeName) => {
        panel.classList.toggle(`theme-${themeName}`, themeName === normalizedTheme);
      });

      themeButtons.forEach((button) => {
        const isActive = button.dataset.theme === normalizedTheme;
        button.classList.toggle("is-active", isActive);
        button.setAttribute("aria-pressed", String(isActive));
      });
      syncFolderCascadeTheme();

      if (config.persist === false) {
        return;
      }

      sendBookmarkCommand({
        type: SAVE_THEME_MESSAGE,
        theme: normalizedTheme
      }).catch(() => {});
    }

    function currentFolder() {
      return folderStack[folderStack.length - 1] || bookmarkBar || {
        title: t("bookmarkHeading"),
        children: []
      };
    }

    function currentPath() {
      const baseTitle = bookmarkBar ? displayTitle(bookmarkBar) : t("bookmarkHeading");
      return [baseTitle, ...folderStack.map(displayTitle)].filter(Boolean);
    }

    function loadTree(tree) {
      if (!host.isConnected) {
        return;
      }

      const root = tree[0] || { children: [] };
      bookmarkBar = bookmarkBarOf(root);
      folderStack.length = 0;
      isLoading = false;
      loadError = "";
      renderList();
      search.focus();
    }

    function findBookmarkInTree(bookmarkId, root = bookmarkBar) {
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

    function closeMenu() {
      if (activeMenu) {
        activeMenu.remove();
        activeMenu = null;
      }
    }

    function closeDialog() {
      if (activeDialog) {
        activeDialog.remove();
        activeDialog = null;
      }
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

      if (!bookmarkBar) {
        return;
      }

      removeFromFolder(bookmarkBar);
    }

    function canDragBookmark(bookmark) {
      const folder = currentFolder();
      return !normalizeText(search.value.trim()) &&
        Boolean(bookmark && bookmark.id && bookmark.url && folder && folder.id && Array.isArray(folder.children));
    }

    function clearDropMarkers() {
      shadow.querySelectorAll(".drop-before, .drop-after").forEach((item) => {
        item.classList.remove("drop-before", "drop-after");
      });
    }

    function clearDragState() {
      clearDropMarkers();
      shadow.querySelectorAll(".is-dragging").forEach((item) => {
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

      await sendBookmarkCommand({
        type: MOVE_BOOKMARK_MESSAGE,
        id: sourceId,
        parentId: move.parentId,
        index: move.chromeIndex
      });
      applyLocalMove(move);
      renderList();
    }

    function handleDragStart(event, bookmark) {
      if (!canDragBookmark(bookmark) || !event.dataTransfer) {
        event.preventDefault();
        return;
      }

      closeMenu();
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
        if (!draggedBookmarkId || !bookmark || normalizeText(search.value.trim())) {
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

    function openBookmark(bookmark) {
      window.location.assign(bookmark.url);
      removeOverlay();
    }

    async function deleteBookmark(bookmark) {
      closeMenu();
      if (!window.confirm(t("confirmDeleteBookmark", [bookmark.title]))) {
        return;
      }

      await sendBookmarkCommand({
        type: DELETE_BOOKMARK_MESSAGE,
        id: bookmark.id
      });
      removeLocalBookmark(bookmark.id);
      renderList();
    }

    function openEditDialog(bookmark) {
      closeMenu();
      closeDialog();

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
      cancel.addEventListener("click", closeDialog);

      const save = document.createElement("button");
      save.className = "dialog-button primary";
      save.type = "submit";
      save.textContent = t("save");

      actions.append(cancel, save);
      form.append(heading, titleLabel, urlLabel, error, actions);
      dialogBackdrop.append(form);
      shadow.append(dialogBackdrop);
      activeDialog = dialogBackdrop;

      dialogBackdrop.addEventListener("click", (event) => {
        if (event.target === dialogBackdrop) {
          closeDialog();
        }
      });

      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        error.textContent = "";
        save.disabled = true;

        const nextTitle = titleInput.value.trim() || urlInput.value.trim();
        const nextUrl = urlInput.value.trim();

        try {
          await sendBookmarkCommand({
            type: UPDATE_BOOKMARK_MESSAGE,
            id: bookmark.id,
            title: nextTitle,
            url: nextUrl
          });
          updateLocalBookmark(bookmark.id, {
            title: nextTitle,
            url: nextUrl
          });
          closeDialog();
          renderList();
        } catch (err) {
          error.textContent = err && err.message ? err.message : t("operationFailed");
          save.disabled = false;
        }
      });

      titleInput.focus();
      titleInput.select();
    }

    function copyBookmarkUrl(bookmark) {
      closeMenu();
      copyText(bookmark.url).catch((error) => {
        window.alert(error && error.message ? error.message : t("operationFailed"));
      });
    }

    function refreshBookmarkIcon(bookmark) {
      closeMenu();
      const refreshToken = String(Date.now());
      faviconRefreshToken = refreshToken;
      clearStoredIconCache(bookmark.url);
      renderList();
      window.setTimeout(() => {
        if (faviconRefreshToken === refreshToken) {
          faviconRefreshToken = "";
        }
      }, 400);
    }

    function openBookmarkMenu(event, bookmark) {
      closeMenu();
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
        deleteBookmark(bookmark).catch((error) => {
          window.alert(error && error.message ? error.message : t("operationFailed"));
        });
      });

      menu.append(open, edit, copy, refreshIcon, remove);
      shadow.append(menu);
      activeMenu = menu;

      const rect = menu.getBoundingClientRect();
      const left = Math.min(event.clientX, window.innerWidth - rect.width - 8);
      const top = Math.min(event.clientY, window.innerHeight - rect.height - 8);
      menu.style.left = `${Math.max(8, left)}px`;
      menu.style.top = `${Math.max(8, top)}px`;
      edit.focus();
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
      shadow.append(root);
      activeFolderCascade = {
        root,
        levels: []
      };
      syncFolderCascadeTheme();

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
      const link = createBookmarkLink(bookmark, removeOverlay, openBookmarkMenu, null);
      link.addEventListener("mouseenter", () => {
        cancelFolderCascadeClose();
        removeFolderCascadeLevels(level + 1);
      });
      link.addEventListener("mouseleave", scheduleFolderCascadeClose);
      return link;
    }

    function createCascadeFolderButton(folder, level) {
      return createFolderButton(folder, openFolder, {
        hoverLevel: level + 1,
        open: openFolderCascade,
        cancelClose: cancelFolderCascadeClose,
        scheduleClose: scheduleFolderCascadeClose
      });
    }

    function createFolderCascadePanel(folder, level) {
      const cascadePanel = document.createElement("div");
      cascadePanel.className = "folder-cascade-panel";
      cascadePanel.style.visibility = "hidden";
      cascadePanel.addEventListener("mouseenter", cancelFolderCascadeClose);
      cascadePanel.addEventListener("mouseleave", scheduleFolderCascadeClose);

      const items = collectDirectItems(folder, []);
      cascadeItemChunks(items).forEach((chunk) => {
        const column = document.createElement("div");
        column.className = "folder-cascade-column";
        chunk.forEach((item) => {
          column.append(item.type === "folder"
            ? createCascadeFolderButton(item, level)
            : createCascadeBookmarkLink(item, level));
        });
        cascadePanel.append(column);
      });

      return cascadePanel;
    }

    function openFolderCascade(folder, anchor, level = 0) {
      if (!isFolder(folder) || !anchor || !childrenOf(folder).length) {
        removeFolderCascadeLevels(level);
        return;
      }

      cancelFolderCascadeClose();
      closeMenu();
      const cascade = ensureFolderCascadeRoot();
      removeFolderCascadeLevels(level, true);
      const cascadePanel = createFolderCascadePanel(folder, level);
      cascade.root.append(cascadePanel);
      cascade.levels[level] = {
        folder,
        panel: cascadePanel
      };
      positionFolderCascadePanel(cascadePanel, anchor);
      scheduleFaviconFlush();
    }

    function openFolder(folder) {
      closeFolderCascade();
      folderStack.push(folder);
      renderList();
    }

    function backToParent() {
      folderStack.pop();
      renderList();
    }

    function renderList() {
      const query = normalizeText(search.value.trim());
      closeFolderCascade();
      content.replaceChildren();

      if (isLoading || loadError) {
        resetFaviconQueue();
        summary.textContent = isLoading ? t("loading") : t("loadFailed");
        const empty = document.createElement("div");
        empty.className = "empty";
        empty.textContent = isLoading ? t("loading") : loadError;
        content.append(empty);
        return;
      }

      const folder = currentFolder();
      const path = currentPath();
      const allBookmarks = collectDirectItems(folder, path);
      const entries = buildEntries(folder, path, query, folderStack.length > 0);
      const matched = allBookmarks.filter((bookmark) => itemMatches(bookmark, query)).length;
      summary.textContent = query
        ? t("matchedBookmarkCount", [String(matched), String(allBookmarks.length)])
        : t("bookmarkCount", [String(allBookmarks.length)]);

      if (!entries.some((entry) => entry.type === "bookmark" || entry.type === "folder") && !folderStack.length) {
        resetFaviconQueue();
        const empty = document.createElement("div");
        empty.className = "empty";
        empty.textContent = t("emptyTitle");
        content.append(empty);
        return;
      }

      const list = document.createElement("div");
      list.className = "flow-list";

      content.append(list);
      fitColumns(panel, content, list, entries, {
        backToParent,
        openFolder,
        openBookmarkMenu,
        folderCascadeHandlers: {
          hoverLevel: 0,
          open: openFolderCascade,
          cancelClose: cancelFolderCascadeClose,
          scheduleClose: scheduleFolderCascadeClose
        },
        prepareDropTarget,
        dragHandlers: {
          canDrag: canDragBookmark,
          dragStart: handleDragStart,
          dragEnd: handleDragEnd
        },
        onBookmarkOpen: removeOverlay,
        parentLabel: pathLabel(path.slice(0, -1))
      });
    }

    function refreshFavicons() {
      const refreshToken = String(Date.now());
      faviconRefreshToken = refreshToken;
      closeMenu();
      closeFolderCascade();
      clearDragState();
      renderList();
      window.setTimeout(() => {
        if (!host.isConnected || !bookmarkBar) {
          if (faviconRefreshToken === refreshToken) {
            faviconRefreshToken = "";
          }
          return;
        }

        collectNestedBookmarks(bookmarkBar).forEach(queueFaviconPreload);
        scheduleFaviconFlush();
        if (faviconRefreshToken === refreshToken) {
          faviconRefreshToken = "";
        }
      }, 180);
    }

    function removeOverlay() {
      if (removeResizeListener) {
        removeResizeListener();
        removeResizeListener = null;
      }
      closeMenu();
      closeFolderCascade();
      closeDialog();
      clearDragState();
      resetFaviconQueue();
      overlayShadow = null;
      overlayHost = null;
      host.remove();
    }

    close.addEventListener("click", removeOverlay);
    refreshIcons.addEventListener("click", refreshFavicons);
    applyTheme(activeTheme, { persist: false });
    themeButtons.forEach((button) => {
      button.addEventListener("click", () => {
        applyTheme(button.dataset.theme);
      });
    });
    backdrop.addEventListener("click", removeOverlay);
    panel.addEventListener("click", closeMenu);
    search.addEventListener("input", () => {
      closeMenu();
      closeFolderCascade();
      clearDragState();
      renderList();
    });
    search.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        if (search.value) {
          search.value = "";
          renderList();
          return;
        }

        removeOverlay();
      }
    });

    shadow.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        if (activeDialog) {
          closeDialog();
          return;
        }

        if (activeMenu) {
          closeMenu();
          return;
        }

        if (activeFolderCascade) {
          closeFolderCascade();
          return;
        }

        if (event.target !== search) {
          removeOverlay();
        }
      }
    });

    const handleResize = () => {
      renderList();
    };
    window.addEventListener("resize", handleResize);
    removeResizeListener = () => window.removeEventListener("resize", handleResize);

    if (Array.isArray(initialTree) && initialTree.length) {
      loadTree(initialTree);
    } else {
      isLoading = false;
      loadError = t("loadFailed");
      renderList();
      search.focus();
    }
  }

  try {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (!message || message.type !== MESSAGE_TYPE) {
        return false;
      }

      renderOverlay(message.tree || [], {
        faviconBaseUrl: message.faviconBaseUrl || "",
        iconCache: message.iconCache || {},
        messages: message.messages || {},
        theme: message.theme || "default"
      });
      sendResponse({ ok: true });
      return true;
    });
  } catch {
    window.__parallelBookmarksOverlayReady = "";
  }
})();
