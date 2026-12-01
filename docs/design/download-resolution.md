# Download resolution

The CLI and browser extensions resolve the first download option for one movie page, show the resulting download listing, and list the R2 links for the selected download.

## Shared module

`resolveDownload(movieUrl, request, log?)` returns the first download endpoint's response text. `resolveDownloadListing(movieUrl, request, log?)` runs that stage and returns the parsed listing and effective source URL. `resolveListedDownload(selected, request, log?)` returns the URLs and an optional warning for a listed download. Bun calls `resolveDownloadLinks(movieUrl, request, chooseDownload, log?)` to run both stages with a selection callback. The browser extensions call the stages separately so they can retain the listing and reuse resolved links. The module owns URL validation, form selection and encoding, request order, and extraction of requests from the page's scripts. The optional logger receives request and response details, form field names, selection, and script parsing diagnostics. It receives the full request URL and encoded body for the first download endpoint's POST.

The request seam takes a URL, method, optional encoded body, and optional headers. It returns the response status, effective URL, and body text. The adapter supplies the encoding's content type and carries any required cookies across requests within a resolution. Bun supplies its own adapter, and Chrome and Firefox share a browser adapter. Tests supply fixture responses at the same seam. Report failures with the step that failed, including unsupported URLs, unsuccessful intermediate responses, missing forms, and unrecognized scripts.

## Request sequence

1. Accept HTTPS movie pages on `fojik.com` and `fojik.site` with the path `/movies/{movie_name}` or `/movie/{movie_name}` and an optional trailing slash. Fetch the page. Within `div#download`, find the first descendant `tbody` at any depth. Select the form in its first `tr` and submit its named hidden inputs.
2. Find the form in the returned HTML and submit its named inputs.
3. Find the form with ID `verifying-soruce` or `verifying-source` in the next HTML response and submit its named inputs.
4. Parse the final page's scripts as text and extract the request made by the download click handler. In [the supplied sample](../../fixtures/download-handler.js), the handler sends a URL-encoded `POST` to `/new/l/api/m` on the final page's origin. It sends `s` from `sss` and `v` from the handler's configured value. Read the request values from the current response and treat the scripts as data.
5. Send the final POST with `X-Requested-With: XMLHttpRequest`. Return the final endpoint's body verbatim, including an empty body.
6. Validate the body as a plain-text HTTP(S) URL and fetch the download listing. Present the grouped downloads before visiting a selected link. If the selected download has no GDS link, continue at step 10 with its first usable link.
7. Fetch the selected GDS link and submit `form#verifying-source`. Set `Referer` to the selected link's origin followed by a slash.
8. Submit the next verification form, which can use `verifying-soruce` or `verifying-source`. Set `Referer` to the full effective URL of the page containing the form.
9. Read the download script's endpoint, session, and version. Send the POST with `Content-Type: application/json`, `Accept: application/json`, and `X-Requested-With: XMLHttpRequest`. Set `Referer` to the full effective URL of the page containing the script. Validate the response as a plain-text HTTP(S) URL.
10. If the resulting URL is on a supported request origin, POST `clouddownload=` to it and use that same URL as `Referer`. Return the HTTP(S) links from all `a.btn` elements whose text contains both `R2` and `Download`. Resolve relative links against the effective response URL. Report `R2 download is not available` when the origin is unsupported, the POST returns a non-success HTTP status, or there are no usable links. For a listed download without a GDS link, also return the manual link in those cases.

Honor the form method and resolve relative actions against the effective URL of the page that contained the form. Use `URLSearchParams` for form fields, preserving order, repeated names, and empty values. Encode POST data as `application/x-www-form-urlencoded` and send GET data in the query.

## Download listing

The shared parser reads visible rows in page order. Each listed download keeps its source label and usable provider links. The parser reads version and season headings, separate batch and single-episode sections, and episode or quality subheadings inside them. A listing without headings displays its rows directly. Repeated labels in different groups stay tied to their original provider links.

## Entry points and verification

- **Bun.** Run `bun run script.ts` in a terminal to paste a movie URL, or pass the URL as an argument. Enter the number next to the download under its group heading. Invalid selections prompt again. The CLI writes progress, prompts, and warnings to stderr and links to stdout. Terminal output labels the first result **Main download link** and subsequent results **Alternate download link**. Piped or redirected stdout contains one plain URL per line. Without a URL or terminal input, the script prints usage to stderr and exits with status 1. Use `--help` to print usage to stdout.
- **Chrome and Firefox.** On the active movie tab, open the Manifest V3 popup, select **Resolve download**, then expand the relevant groups and choose a download. **Open collection page** opens the listing and **Back to downloads** returns to the picker. **Download** follows the link directly, and the copy icon briefly shows a checkmark after copying it. On a tab outside Fojik, **Open Fojik** opens the catalog in a new tab. Reopening the popup on the same tab restores the cached result or the picker with its expanded groups. The cache lasts up to five minutes from loading the listing and is cleared when the movie tab closes. Host permissions use the resolver’s allowed origins, including `sharelink-3.shop` and `boabd.com`. The browser adapter uses session rules to set the verification and R2 request headers.
- **Fixture test.** Call the resolver with a fixture adapter. Assert the listed groups and the requests in order, including the selected link, form headers, relative actions, encoded values, the JSON POST, and the R2 POST. Verify which links the resolver returns and the warning when none match.
- **Live verification.** Verify the flow on both domains and confirm the required origins and cookie behavior before finalizing the adapters. Both Fojik domains redirect `/movies/` URLs to the singular `/movie/` route. Both return the same download form shape.
