# Fojik downloads

Install dependencies with `bun install --frozen-lockfile`.

## Bun

```sh
bun run script.ts
# Or pass the URL directly
bun run script.ts 'https://fojik.com/movie/movie-name/'
```

Use a movie page URL from `fojik.com` or `fojik.site` to resolve its first download option. The resolver accepts both `/movie/` and `/movies/` URLs, with or without a trailing slash. The picker shows the listing's versions, seasons, batches, episodes, and quality groups where available. Choose a download by number when prompted. If the number is invalid, enter another choice.

In a terminal, the CLI labels the first result **Main download link** and any others **Alternate download link**. When stdout is piped or redirected, it writes one plain URL per line. Prompts, progress, warnings, and errors go to stderr. Run `bun run script.ts --help` for usage.

## Chrome

1. Run `bun run build:chrome`.
2. Open `chrome://extensions`, enable **Developer mode**, and choose **Load unpacked**. Select `dist/chrome`.
3. On a supported Fojik movie tab, open **Fojik downloads** and select **Resolve download**. Expand a group and choose a download, or use **Open collection page** to visit the listing.
4. Use **Download** to follow a link, the copy icon to copy it, or **Back to downloads** to choose another item. The copy icon briefly turns into a checkmark after a successful copy. **Resolve again** fetches a fresh listing and returns to the picker. Reopening the popup on the same movie tab restores the last result or the picker for up to five minutes. Closing the movie tab clears the cache.

On a tab outside Fojik, select **Open Fojik** to open the catalog in a new tab.

Both entry points display **R2 download is not available** when they find no R2 download links. If the selected download has no GDS link, they also provide a link you can open manually.

Inspect the popup and open its DevTools Console to view download step logs.

Run the fixture tests with `bun test`.
