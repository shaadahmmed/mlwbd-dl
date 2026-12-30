![Fojik downloads logo](assets/icons/icon-128.png)

# Fojik downloads

Find download links for Fojik movie and series pages with the browser extension, Bun CLI, or Telegram bot.

## For installers

### Firefox

Open [MLWBD Downloader on Mozilla Add-ons](https://addons.mozilla.org/en-US/firefox/addon/mlwbd-downloader/) and select **Add to Firefox**. Firefox updates the extension automatically.

Requires Firefox 140 or newer on desktop or Firefox 142 or newer on Android.

### Chrome

1. Under **Assets** in the [latest GitHub release](https://github.com/shaadahmmed/mlwbd-dl/releases/latest), download the file ending in `-chrome.zip` and extract it.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the extracted folder containing `manifest.json`.

### Use the browser extension

1. On a supported Fojik movie tab, open the extension and select **Resolve download**. Expand a group and choose a download, or use **Open collection page** to visit the listing.
2. The popup shows the current step while it looks for downloads or links. **Cancel** stops the request and returns you to the previous view. If a file fails to resolve, **Try again** retries that file.
3. Use **Download** to follow a link, the copy icon to copy it, or **Back to downloads** to choose another item. The copy icon briefly turns into a checkmark after a successful copy. **Resolve again** fetches a fresh listing and returns to the picker. Reopening the popup on the same movie tab restores the last result or the picker for up to five minutes. Closing the movie tab clears the cache.

Use **Search** from the Fojik homepage or from a tab outside Fojik. **Open Fojik** appears on tabs outside Fojik. On Fojik pages other than movie pages, **Categories** lists category links from the current page. Selecting one opens it in the same tab.

Select **Uploads** beside the settings gear on any tab. **Latest** shows the five most recently updated titles, with a badge for each available quality. **Unseen** shows every title with unseen uploads, including older titles beyond the latest five. A dot stays on the extension’s toolbar icon until you’ve seen them all, even when notifications are muted. Open a title or select its checkmark to mark all its displayed uploads seen. A new quality brings the title back to **Unseen**. You can also select **Mark all seen**.

The extension checks the [Fojik Links tab](https://fojik.com/mlwbd/mlwbdcool/#links) at browser startup and every 10 minutes by default. The first check fills **Latest** silently. After that, the extension opens **Unseen** once per check that finds new uploads. If the browser blocks automatic popups, you can still see the toolbar dot. **Re-check** refreshes the list immediately, even when automatic checks are off, and leaves the schedule unchanged.

In **Settings → New uploads → Notification type**, choose **Extension popup** (default), **Desktop notifications**, or **Both**. Desktop notifications appear once per new upload, including separate qualities of the same title. You can also change the interval in whole minutes, mute notifications while checks continue, or turn off checks entirely. Re-enabling checks starts with another silent check. The browser may delay checks while your device sleeps.

On Chromium, open **Settings** and select **Check for updates**. When a newer GitHub release is available, select **Update**, extract the Chrome ZIP into your existing extension folder, and select **Reload** on the browser’s extensions page.

The CLI and browser extensions display **R2 download is not available** when they find no R2 download links. If the selected download has no GDS link, they also provide a link you can open manually.

## For developers

From the repository root, install dependencies with `bun install --frozen-lockfile`.

### Build the browser extension

- For Chrome, run `bun run build:chrome`, then select `dist/chrome` in **Load unpacked**.
- For Firefox, run `bun run build:firefox`, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and select `dist/firefox/manifest.json`. Firefox removes [temporary add-ons](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/) on restart.

Inspect the popup and open its DevTools Console to view download step logs.

### Run the Bun CLI

```sh
bun run script.ts
# Or pass the URL directly
bun run script.ts 'https://fojik.com/movie/movie-name/'
```

Use a movie page URL from `fojik.com` or `fojik.site` to resolve its first download option. The resolver accepts both `/movie/` and `/movies/` URLs, with or without a trailing slash. The picker shows the listing's versions, seasons, batches, episodes, and quality groups where available. Choose a download by number when prompted. If the number is invalid, enter another choice.

In a terminal, the CLI labels the first result **Main download link** and any others **Alternate download link**. When stdout is piped or redirected, it writes one plain URL per line. Prompts, progress, warnings, and errors go to stderr. Run `bun run script.ts --help` for usage.

### Test the Telegram bot locally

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

### Run the test suite

Run the fixture tests with `bun test`.
