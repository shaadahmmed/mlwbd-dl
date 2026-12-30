# Fojik downloads extension privacy policy

The extension checks tab URLs on its supported sites to detect Fojik movie and series pages, update the toolbar badge, and open the popup on a detected page. The popup can display the detected tab's title. When you expand Categories, the extension reads the category links from the open Fojik page. These checks run locally in your browser.

On Chromium, selecting Check for updates in Settings requests public release metadata from GitHub. The extension compares the release with the installed version locally.

By default, the extension requests the public Fojik Links tab at installation, browser startup, and every 10 minutes. Selecting Re-check makes a one-time request even when automatic checks are off. The extension requests additional rows when needed to catch up on new uploads. These checks omit cookies.

The extension saves your preferences, the latest upload ID, and the check time and status in local browser storage. The Uploads view also stores titles, movie URLs, quality, language, upload IDs, estimated upload times, and whether you’ve seen each entry. It retains uploads for the five most recently updated titles and older titles with unseen uploads. Turning off automatic checks clears the last check status and the ID used for the next automatic check. Your saved list remains available.

By default, new uploads open the extension popup. You can choose desktop notifications, both types of alerts, or turn off notifications in Settings. Both types can show titles, quality, and language on your device. Selecting a desktop notification opens the associated Fojik page. A toolbar dot indicates that you have unseen uploads.

When you ask the extension to resolve downloads or choose a download option, it sends requests to Fojik and its supported download providers. Those requests use page URLs, form values, verification tokens, request headers, and any applicable cookies the browser includes for the destination. The sites receive those requests to return the download listing and links. When you open a result, your browser connects to that link's destination. The destination sites handle those requests under their own privacy policies.

The extension keeps the movie URL, listing, and resolved links in browser session storage so the popup can reopen where you left off. The cache expires after five minutes, when you close the movie tab, or when the browser session ends. Request diagnostics can appear in the local developer console. The extension has no analytics and sends no data to a server operated by the extension developer.

For privacy questions, contact the developer through the [project issue tracker](https://github.com/shaadahmmed/mlwbd-dl/issues).
