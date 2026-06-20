# Chrome Web Store Listing Draft - English

## Name

Parallel Bookmarks View

## Short Description

Turn a crowded bookmark bar into a fast multi-column bookmark menu with local search and folder flyouts.

## Detailed Description

Turn your Chrome bookmark bar into a clean multi-column panel.

Parallel Bookmarks View is made for people who keep many saved sites on the Chrome bookmark bar. Click the extension icon and a right-aligned panel opens in the upper-right corner of the current page, so you can find sites faster without scrolling through Chrome's native overflow menu again and again.

The extension runs locally in your browser. It does not upload your bookmarks, search text, theme preference, or icon cache to any server, and it does not include ads, tracking scripts, remote code, or third-party analytics. All bookmark reading, sorting, editing, and deleting happens inside your local Chrome browser.

Core features:

- Multi-column bookmark bar view that automatically adds columns only when needed.
- Folder hover flyouts: move the pointer over a folder to open its contents to the right, with nested folders continuing as cascading menus.
- Fast local search by bookmark title, URL, and folder path.
- Current-tab opening that matches Chrome's native bookmark behavior.
- Website favicons with local icon caching to reduce repeated loading and flicker.
- Manual favicon refresh for bookmark bar items and bookmarks inside folders.
- Right-click bookmark management: open, edit, copy URL, refresh icon, or delete.
- Drag sorting within the same bookmark level; the new order is saved to your real Chrome bookmarks.
- Four visual themes: Original, Cool, Cute, and Fresh.
- English and Chinese interface.
- Standalone fallback window for restricted pages such as Chrome internal pages.

Important note:

This extension manages your real Chrome bookmarks. When you delete a bookmark or drag-sort bookmarks inside the extension, the change is applied to the matching bookmark in Chrome.

Why permissions are needed:

- `bookmarks`: Required to read the bookmark bar for multi-column display, search, folder navigation, drag sorting, editing, and deleting. Bookmark data is not uploaded.
- `favicon`: Used to show website icons through Chrome's local favicon system. No external favicon service is used.
- `activeTab` and `scripting`: Used only after you click the extension icon, so the bookmark panel can be shown on the current page. The extension does not request broad host permissions such as `<all_urls>`.
- `storage`: Used locally to save theme preference and favicon cache data.

## Single Purpose

Display, search, open, and manage the user's local Chrome bookmark bar items through a right-aligned multi-column bookmark menu with cascading folder flyouts.

## Permission Justifications

- `bookmarks`: Reads the user's local Chrome bookmark tree to find the bookmark bar, display and search bookmarks, and update, delete, or move the real bookmark only when the user performs those actions.
- `favicon`: Uses Chrome's local favicon mechanism to show the website icon for each bookmark.
- `activeTab`: Temporarily grants access to the active tab after the user clicks the extension icon so the panel can be shown on that page.
- `scripting`: Injects the bookmarks panel script into the current web page only after the user clicks the extension icon. The extension does not run persistently on every page.
- `storage`: Stores the selected theme and local favicon cache data, reducing repeated icon loading and preserving user preference locally.

## Privacy Summary

The extension reads, displays, and manages bookmarks locally in the browser. Bookmark data, search text, theme preference, and favicon cache data remain on the user's device and are not sent to any server. The extension does not collect, sell, transmit, or share user data, and it does not include ads, tracking scripts, remote code, or third-party analytics.

All bookmark reading, sorting, editing, and deleting operations happen inside the local Chrome browser and do not pass through a remote server.

## Screenshot Plan

Recommended five screenshots for the Chrome Web Store:

1. Main panel: right-aligned multi-column bookmark panel opened from the extension icon.
2. Folder flyouts: hover a folder and show a dark cascading submenu, including a nested folder if possible.
3. Search: filter bookmarks by title, URL, or folder path.
4. Management: show the right-click menu for edit, copy URL, refresh icon, delete, plus drag sorting.
5. Themes: show Original, Cool, Cute, and Fresh theme buttons or a simple side-by-side theme comparison.

Keep screenshot text short, for example: "Multi-column view", "Hover folders", "Local search", "Right-click management", "Four themes".

## Test Instructions

1. Install the extension and pin it to the Chrome toolbar.
2. Prepare several bookmark bar items, ideally including folders and at least one nested folder.
3. Open a regular web page, such as `https://example.com/`.
4. Click the extension icon and confirm that an adaptive multi-column bookmarks panel appears in the upper-right corner.
5. Hover a folder and confirm that a flyout opens from that folder position; hover a nested folder and confirm that the next level opens to the right; move the pointer away and confirm the flyouts close.
6. Click a bookmark and confirm that it opens in the current tab.
7. Right-click a bookmark and confirm that edit, copy URL, refresh icon, and delete actions are available.
8. Drag bookmarks within the same level and confirm that the order is saved to the browser's real bookmarks.
9. Type a keyword in the search box and confirm that the current level is filtered by title, URL, or folder path.
10. Switch themes and confirm that the selected theme is remembered the next time the panel opens.
11. Click the refresh icon button and confirm that favicons are reloaded for bookmark bar items and bookmarks inside folders.
12. Click the extension icon on a restricted page such as `chrome://extensions/` and confirm that the fallback bookmarks window opens.
