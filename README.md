# Fojik downloads

Install dependencies with `bun install --frozen-lockfile`.

## Bun

```sh
bun run script.ts
bun run script.ts 'https://fojik.com/movie/movie-name/'
```

Without a URL, the script lists movies as JSON. Pass a movie page URL from `fojik.com` or `fojik.site` to resolve its first download option and write the final response to stdout. The resolver accepts both `/movie/` and `/movies/` URLs, with or without a trailing slash.

## Chrome

1. Run `bun run build:chrome`.
2. Open `chrome://extensions`, enable **Developer mode**, and choose **Load unpacked**. Select `dist/chrome`.
3. On a supported Fojik movie tab, open **Fojik downloads** and select **Resolve download**. The popup displays the final response as plain text.

Run the fixture tests with `bun test`.
