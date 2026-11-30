# Download resolution

The first version resolves the first download option for one movie page and returns the final response body as text. The Bun script prints the body to stdout. The Chrome extension displays it as plain text. Receiving that body completes the flow.

## Shared module

Expose one operation, `resolveDownload(movieUrl, request, log?)`, that returns the final response text. The module owns URL validation, form selection and encoding, request order, and extraction of the final request from the page's scripts. The optional logger receives the steps, request methods, URL origins and paths, and response statuses. It receives the full request URL and encoded body for the final POST. Keep selectors and parsing helpers private so site changes have one place to fix and both callers keep the same interface.

The request seam takes a URL, method, optional encoded body, and optional headers. It returns the response status, effective URL, and body text. The adapter supplies the encoding's content type and carries any required cookies across requests within a resolution. Bun and Chrome supply their own adapters. Tests supply fixture responses at the same seam. Report failures with the step that failed, including unsupported URLs, unsuccessful intermediate responses, missing forms, and unrecognized scripts.

## Request sequence

1. Accept HTTPS movie pages on `fojik.com` and `fojik.site` with the path `/movies/{movie_name}` or `/movie/{movie_name}` and an optional trailing slash. Fetch the page. Within `div#download`, find the first descendant `tbody` at any depth. Select the form in its first `tr` and submit its named hidden inputs.
2. Find the form in the returned HTML and submit its named inputs.
3. Find the form with ID `verifying-soruce` or `verifying-source` in the next HTML response and submit its named inputs.
4. Parse the final page's scripts as text and extract the request made by the download click handler. In [the supplied sample](../../fixtures/download-handler.js), the handler sends a URL-encoded `POST` to `/new/l/api/m` on the final page's origin. It sends `s` from `sss` and `v` from the handler's configured value. Read the request values from the current response and treat the scripts as data.
5. Send the final POST with `X-Requested-With: XMLHttpRequest`. Return the final endpoint's body verbatim, including an empty body.

Honor the form method and resolve relative actions against the effective URL of the page that contained the form. Use `URLSearchParams` for form fields, preserving order, repeated names, and empty values. Encode POST data as `application/x-www-form-urlencoded` and send GET data in the query.

## Entry points and verification

- **Bun.** Run `bun run script.ts <movie-url>`. If the URL is missing, print usage to stderr and exit with status 1.
- **Chrome.** Add a Manifest V3 popup with a **Resolve download** action for the active movie tab. Build the host permissions from the resolver’s allowed origins. The observed forms target `search.technews24.site`, `sharelink-1.shop`, and `freethemesy.shop`.
- **Fixture test.** Call the resolver with a fixture adapter. Assert the initial GET, all three form submissions, and the final request in order, including relative actions, encoded values, and exact response text.
- **Live verification.** Verify the flow on both domains and confirm the required origins and cookie behavior before finalizing the adapters. Both Fojik domains redirect `/movies/` URLs to the singular `/movie/` route. Both return the same download form shape.
