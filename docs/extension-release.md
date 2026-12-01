# Browser extension releases

## Build and package

The release workflow uses Ubuntu 24.04 on x86-64 and [Bun 1.4.2](https://bun.com/docs/installation). To reproduce the Firefox extension from the source archive, extract it and run these commands from its root. The build writes `dist/firefox` and requires no account, browser profile, or secrets.

```sh
bun install --frozen-lockfile
bun run build:firefox
```

Run `bun run package:extensions` with Bash, `zip`, and `unzip` to build and package both browsers under `dist/release/`. Both manifests read the version from `package.json`.

| File for `1.0.0` | Use |
| --- | --- |
| `fojik-downloads-1.0.0-firefox.zip` | Firefox submission in Mozilla Add-ons (AMO) |
| `fojik-downloads-1.0.0-firefox-source.zip` | Matching source code for Mozilla review |
| `fojik-downloads-1.0.0-chrome.zip` | Chrome Web Store upload or extract and load unpacked |

Mozilla signs the Firefox add-on and distributes the signed build from its listing. To run the unsigned build locally in Firefox, load it as a temporary add-on from `about:debugging`.

## First Firefox submission

1. Open the [AMO Developer Hub](https://addons.mozilla.org/developers/addon/submit/distribution) and choose distribution on addons.mozilla.org. Upload the Firefox ZIP for desktop and attach the matching Firefox source ZIP when prompted.
2. Use **Fojik downloads** as the name and **Find available download links for the Fojik movie or series page in your current tab.** as the summary. Select your source license and paste [the privacy policy](../PRIVACY.md) into the listing.
3. Give the reviewer a current Fojik movie or series page they have permission to test. Ask them to open the extension popup, select **Resolve download**, and select a download option to see the resulting links. The extension parses the providers' page scripts as text and uses session-scoped request-header rules for its own verification requests. `THIRD-PARTY-NOTICES.txt` in the browser ZIP lists the bundled dependency versions, their upstream repositories, and their licenses. See [Mozilla's submission instructions](https://extensionworkshop.com/documentation/publish/submitting-an-add-on/).

## Tag-based releases

The `v1.0.0` tag creates the GitHub release with the three ZIPs. Submit that Firefox version manually as described above. Keep the Firefox add-on ID `fojik-downloads@shaadahmmed` for future versions.

Once the first listing is in place, create [Mozilla Add-ons API credentials](https://addons.mozilla.org/developers/addon/api/key/) with an account that can manage the add-on. Save the JWT issuer as `WEB_EXT_API_KEY` and the JWT secret as `WEB_EXT_API_SECRET` in **Settings → Secrets and variables → Actions** on GitHub.

For each update, increase `version` in `package.json`, commit the change, and push the matching tag on the release commit. For example, use `git tag -a v1.0.1 -m 'Release 1.0.1'` and `git push origin v1.0.1`. GitHub Actions runs the tests, builds both browser packages, validates Firefox, and creates the GitHub release. The Mozilla job then submits the Firefox build and its matching source ZIP to the existing listing. Mozilla handles review and publication. Upload the Chrome ZIP through the Chrome Web Store dashboard if publishing there. See [Mozilla's `web-ext` command reference](https://extensionworkshop.com/documentation/develop/web-ext-command-reference/#web-ext-sign) and [Chrome's submission instructions](https://developer.chrome.com/docs/webstore/publish).

If the Mozilla job fails, check **Manage Status & Versions** on AMO before rerunning it. If that version already exists, check whether its source ZIP was attached and upload the ZIP through AMO if needed. Otherwise rerun the failed job in GitHub Actions.
