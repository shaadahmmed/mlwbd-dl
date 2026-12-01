# Fojik Telegram bot

A private, allowlisted Telegram bot finds Fojik Movie pages and returns links for a selected Listed download. Hosting has a $0 budget and uses [Cloudflare Workers Free](../adr/0001-host-telegram-bot-on-cloudflare-workers.md).

## Chat flow

1. `/start` shows **Latest Movies** and **Categories** and tells the user they can send a title or paste a Movie page URL.
2. **Latest Movies** shows the Fojik homepage section. **Categories** shows the homepage's dedicated Categories list. Selecting a Category opens its listing. Sending a title starts Title search. A pasted supported Movie page URL goes directly to the Download listing.
3. Show eight entries per Telegram screen with **Previous** and **Next** where available. Keep Fojik's order, include series, and show the release year when available. Use the entries already fetched before requesting another Fojik page.
4. Selecting a Movie page opens its grouped Download listing. Selecting a Listed download resolves it and returns the links and any resolver warning. The bot sends links as text or buttons.
5. Selection buttons expire after 10 minutes. Tapping an expired button prompts the user to reopen the list or repeat the search.

## Catalog inputs

- **Latest Movies.** Read the cards under the homepage's Latest Movies heading in source order. The cards are in `#movload + .items`.
- **Categories.** Read the dedicated Categories widget from the same homepage and resolve its `/genre/` links against the effective homepage URL. A Category page has a title grid and can link to later pages such as `/genre/imdb-top-250-movies/page/2/`.
- **Title search.** Encode the query as `s`. Use `/?s=avengers` for page one and `/page/2/?s=avengers` for page two when available. Read each result's title link and follow the pager's next-page URL. [Observed search pagination](telegram-worker-validation.md)
- Scope extraction to the relevant list and validate the URLs it yields. A supported Movie page URL starts resolution through the existing validator.

## Proposed implementation

- One Worker handles Telegram's HTTPS webhook and calls the catalog and download workflows. Validate Telegram's webhook secret, the sender's numeric user ID, and the private chat before fetching anything from Fojik. [Telegram Bot API](https://core.telegram.org/bots/api#setwebhook)
- Keep URL construction and catalog parsing together. Reuse `resolveDownloadListing` and `resolveListedDownload` from the shared resolver. Keep Workers-specific requests and cookie handling in its adapter and scope cookies to the download workflow. [Download resolution design](download-resolution.md)
- Use D1 on the Free plan for short-lived navigation and selection state. Put a compact reference in each Telegram callback, bind it to the initiating user and chat, and check the expiry before doing upstream work. Persist only the data the next action needs. [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) · [Telegram callback limits](https://core.telegram.org/bots/api#inlinekeyboardbutton)

## Implementation order and acceptance checks

1. **Validate the host.** From a test Worker on the Free plan, fetch the homepage, a Category, and a Title search with more than one Fojik page. Resolve a known Movie page through the Download listing and a selected Listed download. Verify upstream responses, redirects, cookies, CPU per action, and subrequest use. Try the existing parser first. If parsing exceeds the budget, test streaming extraction for the catalog. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) · [HTMLRewriter](https://developers.cloudflare.com/workers/runtime-apis/html-rewriter/)
2. **Build catalog discovery.** Verify Latest Movies and Categories against the homepage body, check that a Category advances using its pagination links, and test search URL encoding and multi-page behavior. Keep duplicate image links out of the results and preserve distinct Movie page URLs for different releases.
3. **Connect Telegram.** Verify `/start`, Latest Movies, Category browsing, Title search, and pasted URLs in a private chat. Check eight-entry navigation at a Fojik page boundary, expiry, access checks, and replay of a Telegram update without duplicate replies. Confirm a selected movie and a selected series can each produce the expected download links.

The deployed Worker probe received HTTP 403 from both Fojik domains. The webhook and D1 deployment remain pending an approved route from the intended host. The Bun poller supports local operation while hosting is blocked. [Worker validation](telegram-worker-validation.md)
