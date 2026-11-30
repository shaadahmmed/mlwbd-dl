# Fojik downloads

Install dependencies with `bun install --frozen-lockfile`.

## Bun

```sh
bun run script.ts 'https://fojik.com/movie/movie-name/'
```

Pass a movie page URL from `fojik.com` or `fojik.site` to resolve its first download option. Choose a quality by number when prompted. The script writes each resulting R2 download link on its own line to stdout. The resolver accepts both `/movie/` and `/movies/` URLs, with or without a trailing slash.

Download step logs, the quality prompt, and warnings go to stderr. Logs show the detected qualities, GDS availability, submitted field names, request headers, and response statuses. Verification logs redact query values from `Referer`. The first download endpoint's POST log includes the full URL and the encoded request body, including the session value.

## Chrome

1. Run `bun run build:chrome`.
2. Open `chrome://extensions`, enable **Developer mode**, and choose **Load unpacked**. Select `dist/chrome`.
3. On a supported Fojik movie tab, open **Fojik downloads**, select **Resolve download**, then click a quality to see its R2 download links.

Both entry points display **R2 download is not available** when they find no R2 download links. If the selected quality has no GDS link, they also provide a link you can open manually.

Inspect the popup and open its DevTools Console to view download step logs.

Run the fixture tests with `bun test`.
