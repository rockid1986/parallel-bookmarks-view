# Privacy Policy

Parallel Bookmarks View does not collect, sell, transmit, or share user data.

All bookmark reading, searching, sorting, editing, and deleting happens inside the user's local Chrome browser. Bookmark data, search text, theme preference, and favicon cache data are not uploaded to any server.

The extension requests the `bookmarks` permission so it can read the local Chrome bookmark tree when the user clicks the extension icon, find the bookmark bar, and display, search, and manage bookmark bar items in the browser. The extension updates the real bookmark only when the user explicitly edits, deletes, or drag-sorts a bookmark.

The extension requests the `favicon` permission to show website icons through Chrome's local favicon mechanism. The extension does not use an external favicon service.

The extension requests the `activeTab` and `scripting` permissions so it can show the bookmarks panel on the current page only after the user clicks the extension icon. It does not request broad host permissions such as `<all_urls>`, and it does not run persistently on every page. The panel uses a closed shadow DOM to reduce exposure to scripts on the current page.

The extension requests the `storage` permission to save the selected theme and local favicon cache data. This reduces repeated icon loading and preserves user preference locally. This data remains in the user's browser.

The extension does not include remote code, ads, tracking scripts, or third-party analytics services.
