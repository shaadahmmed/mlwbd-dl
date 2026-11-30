# Fojik downloads

Install dependencies with `bun install --frozen-lockfile`.

## Bun

```sh
bun run script.ts 'https://fojik.com/movie/movie-name/'
```

Pass a movie page URL from `fojik.com` or `fojik.site` to resolve its first download option and write the final response to stdout. The resolver accepts both `/movie/` and `/movies/` URLs, with or without a trailing slash.

Download step logs go to stderr. The final POST log includes the full URL and the encoded request body, including the session value.

## Chrome

1. Run `bun run build:chrome`.
2. Open `chrome://extensions`, enable **Developer mode**, and choose **Load unpacked**. Select `dist/chrome`.
3. On a supported Fojik movie tab, open **Fojik downloads** and select **Resolve download**. The popup displays the final response as plain text.

Inspect the popup and open its DevTools Console to view download step logs.

Run the fixture tests with `bun test`.
