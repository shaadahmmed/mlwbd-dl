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

## Telegram local testing

Set `TELEGRAM_BOT_TOKEN` and the comma-separated `TELEGRAM_ALLOWED_USER_IDS` in `.env`. Use a bot with an empty webhook configuration and run one poller per bot. The local runner keeps menus in memory and handles different chats concurrently.

Set `TELEGRAM_ADMIN_USER_IDS` to the approved IDs that should manage access. If the initial allowlist contains one ID and the admin setting is omitted, that ID is the administrator.

```sh
bun run bot --check  # Check the token and webhook status
bun run bot          # Start polling
```

1. In an approved private chat with the bot, send `/start`.
2. Open **Latest Movies** or **Categories**, then tap a title to see its poster and Download listing. Use **Next**, **Previous**, and **Back** to navigate.
3. Tap **Search by title** and send a movie or series name, or paste a Fojik Movie page URL to go directly to its Download listing.
4. Pick a Listed download and use **Download** or **Copy link**. For longer URLs, **Copy link** opens the full URL in a copyable block.

Administrators can open **Manage users** to add someone by Telegram ID or use **Validate user** to approve a pending request. **Approved users** lists current access and lets admins revoke it with confirmation. Grants and revocations are saved in `.telegram-users-<bot-id>.json`. Revocation also applies to non-admin IDs from `TELEGRAM_ALLOWED_USER_IDS`, and adding the ID again restores access. Manage administrator IDs in `.env`. Pending requests are kept in memory, so users can resend `/start` after a restart.

Keep the terminal open while testing. Press `Ctrl+C` to stop. Menu buttons expire after 10 minutes and when the process exits.

Keep `.telegram-inbox-<bot-id>.sqlite` in the working directory across restarts. It saves Telegram's position and resumes queued updates. If the process stops after starting an update, the user may have to repeat that action. This avoids sending a second reply when delivery of the first reply is uncertain.

The [hosted deployment](docs/design/telegram-worker-validation.md) is pending upstream access from the intended host.

## Chrome

1. Run `bun run build:chrome`.
2. Open `chrome://extensions`, enable **Developer mode**, and choose **Load unpacked**. Select `dist/chrome`.

## Firefox

1. Run `bun run build:firefox`.
2. In Firefox 140 or newer, open `about:debugging#/runtime/this-firefox`.
3. Choose **Load Temporary Add-on** and select `dist/firefox/manifest.json`. The add-on stays installed until you restart Firefox. [Mozilla installation guide](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Your_first_WebExtension#installing)

## Using the browser extension

1. On a supported Fojik movie tab, open **Fojik downloads** and select **Resolve download**. Expand a group and choose a download, or use **Open collection page** to visit the listing.
2. Use **Download** to follow a link, the copy icon to copy it, or **Back to downloads** to choose another item. The copy icon briefly turns into a checkmark after a successful copy. **Resolve again** fetches a fresh listing and returns to the picker. Reopening the popup on the same movie tab restores the last result or the picker for up to five minutes. Closing the movie tab clears the cache.

On a tab outside Fojik, select **Open Fojik** to open the catalog in a new tab.

The CLI and browser extensions display **R2 download is not available** when they find no R2 download links. If the selected download has no GDS link, they also provide a link you can open manually.

Inspect the popup and open its DevTools Console to view download step logs.

Run the fixture tests with `bun test`.

## Browser extension releases

Run `bun run package:extensions` to create the Chrome, Firefox, and Firefox source ZIPs in `dist/release/`. See the [release guide](docs/extension-release.md) for the first Mozilla submission and tag-based updates.
