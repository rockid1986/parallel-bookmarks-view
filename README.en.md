# Parallel Bookmarks View

A Chrome MV3 extension that opens the bookmark bar as a right-aligned adaptive multi-column panel. It is designed for users with many bookmark bar items who do not want to scroll through Chrome's default overflow menu.

## Install Locally

1. Open Chrome and go to `chrome://extensions/`.
2. Enable Developer mode.
3. Click Load unpacked.
4. Select this folder: `F:\收藏夹`.

## Use

- Click the toolbar icon to open the bookmarks panel in the upper-right corner of the current page.
- If the current page does not allow content script injection, such as a `chrome://` page, the extension automatically falls back to a standalone bookmarks window.
- The panel automatically chooses the column count: one column when everything fits, more columns when needed.
- Folders stay collapsed instead of recursively expanding all nested bookmarks.
- Hover a folder to open its child bookmarks in a right-side cascading flyout. Nested folders can continue opening to the right, and the flyouts close when the pointer leaves.
- Click a folder to enter the next level, and use Back to return to the parent level.
- Bookmark links open in the current tab, matching the browser's native bookmarks behavior.
- Right-click a bookmark to open, edit, copy the URL, refresh its icon, or delete the real bookmark.
- Drag bookmark links within the same level to reorder them. The order is saved back to the browser's real bookmarks.
- Search matches title, URL, and folder path in the current level.
- Use the color swatches next to search to switch between Original, Cool, Cute, and Fresh themes. The choice is remembered.
- Favicons prefer the extension's local icon cache, then the browser favicon service, then common site icon paths. A title-letter fallback is shown when no icon can be loaded.
- The refresh icon next to search reloads site icons for the bookmarks bar and bookmarks inside its folders.

## Package

Run this only after the behavior is confirmed:

```powershell
.\scripts\package.ps1
```

The Chrome Web Store upload package is generated in the `dist` directory.
