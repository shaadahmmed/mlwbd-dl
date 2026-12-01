# Telegram Worker validation for issue 6

On December 1, 2026, a temporary deployed Cloudflare Worker tested the homepage, IMDb Top 250 Movies Category, both of the first two pages of Title search for `t`, and a Movie page each for a movie and a series. The probe used the shared download resolver, a workflow-scoped cookie jar, and Cheerio for catalog responses.

| Request | `fojik.com` | `fojik.site` |
| --- | --- | --- |
| Homepage | HTTP 403 | HTTP 403 |
| Category | HTTP 403 | HTTP 403 |
| Title search, pages 1 and 2 | HTTP 403 on both | HTTP 403 on both |
| Movie and series resolution | HTTP 403 at the Movie page | HTTP 403 at the Movie page |

Both homepage responses contained Cloudflare error `1106`, which Cloudflare documents as an IP access denial. Each action stopped after one subrequest, without a redirect or `Set-Cookie`. The failed invocations took 0–5 ms of CPU time. Successful parsing, session handling, redirect limits, and the full download workflow still need verification from the intended host. [Cloudflare error 1106](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1006/)

The same machine that deployed the probe fetched both homepages with HTTP 200. The existing Bun resolver, run locally against `fojik.com`, loaded seven Listed downloads for the movie and two for the series. A selected download from each returned two links without a warning. The Worker result blocks the hosting check in [issue 6](https://github.com/shaadahmmed/mlwbd-dl/issues/6). Continuing requires the site's approval for Worker traffic or an agreed $0 host that can complete the same checks.

The local Title search returned 30 distinct Movie page URLs on each of the first two pages. The body pager on page 1 links to `/page/2/?s=t` and on page 2 links to `/page/3/?s=t`. The body links preserve the query-string route. The trimmed responses are available as [page 1](../../examples/search-paged-1.html) and [page 2](../../examples/search-paged-2.html).

## Deployment inputs

| Input | Source |
| --- | --- |
| `TELEGRAM_BOT_TOKEN` | Create the bot with `/newbot` in Telegram's @BotFather. Store its token as a deployment secret. |
| `TELEGRAM_WEBHOOK_SECRET` | Generate a separate value with `openssl rand -hex 32`. Store it as a deployment secret and supply the same value as `secret_token` when setting the webhook. |
| `TELEGRAM_ALLOWED_USER_IDS` | Collect the numeric Telegram IDs of approved users from `message.from.id` in their private messages to the bot. Use a comma-separated list. |
| Cloudflare deployment access | The existing Wrangler login was sufficient for the probe. Automated deployment can use `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` with access to the Worker and D1. |
| D1 binding | If Workers remains the host, provision a Free D1 database and use its generated database ID in Wrangler configuration. The database ID is configuration. |

The bot and webhook secrets are only needed for Telegram integration. The hosting check uses public Fojik URLs, and the resolver obtains session cookies during each workflow. [Telegram bot setup](https://core.telegram.org/bots/tutorial) · [Telegram setWebhook](https://core.telegram.org/bots/api#setwebhook) · [Cloudflare Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
