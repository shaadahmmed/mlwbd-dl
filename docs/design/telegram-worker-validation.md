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

The local Title search returned 30 distinct Movie page URLs on each of the first two pages. The body pager on page 1 links to `/page/2/?s=t` and on page 2 links to `/page/3/?s=t`. The body links preserve the query-string route.

## Deployment inputs

| Input | Source |
| --- | --- |
| `TELEGRAM_BOT_TOKEN` | Create the bot with `/newbot` in Telegram's @BotFather. Store its token as a deployment secret. |
| `TELEGRAM_WEBHOOK_SECRET` | Generate a separate value with `openssl rand -hex 32`. Store it as a deployment secret and supply the same value as `secret_token` when setting the webhook. |
| `TELEGRAM_ALLOWED_USER_IDS` | Collect the numeric Telegram IDs of approved users from `message.from.id` in their private messages to the bot. Use a comma-separated list. |
| Cloudflare deployment access | The existing Wrangler login was sufficient for the probe. Automated deployment can use `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` with access to the Worker and D1. |
| D1 binding | If Workers remains the host, provision a Free D1 database and use its generated database ID in Wrangler configuration. The database ID is configuration. |

The bot and webhook secrets are only needed for Telegram integration. The hosting check uses public Fojik URLs, and the resolver obtains session cookies during each workflow. [Telegram bot setup](https://core.telegram.org/bots/tutorial) · [Telegram setWebhook](https://core.telegram.org/bots/api#setwebhook) · [Cloudflare Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

## Tag-based releases

Use the GitHub Actions workflow below to deploy to a single Worker, `mlwbd-telegram`, when a `telegram-v*` tag is pushed. Keep Git integration disconnected in Cloudflare Workers Builds so GitHub Actions is the deployment trigger. [GitHub tag filters](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onpushbranchestagsbranches-ignoretags-ignore) · [Cloudflare GitHub Actions setup](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)

1. Ask Fojik to approve traffic from the intended Worker and rerun the hosting checks above. The first release needs a passing probe, a Telegram webhook Worker that persists menu state and access changes in D1, and a Wrangler configuration with the D1 binding.
2. In Cloudflare, create an account-scoped API token with the **Edit Cloudflare Workers** template. Add the token and account ID in GitHub under **Settings → Secrets and variables → Actions** as `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Create the D1 database and add its ID to the Worker's Wrangler configuration. Give the CI token D1 write access if CI will also apply the database migrations. [Cloudflare CI authentication](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/#1-authentication) · [D1 setup](https://developers.cloudflare.com/d1/get-started/)
3. Add this workflow as `.github/workflows/deploy-telegram.yml` alongside the Worker and root Wrangler configuration. Apply the initial D1 schema before sending Telegram traffic to the Worker.

```yaml
name: Deploy Telegram Worker
on:
  push:
    tags:
      - 'telegram-v*'

permissions:
  contents: read

concurrency: deploy-telegram

jobs:
  deploy:
    if: ${{ !github.event.deleted }}
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - uses: oven-sh/setup-bun@v2
      - run: bun install --frozen-lockfile
      - run: bun test
      - uses: cloudflare/wrangler-action@v4
        with:
          apiToken: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          accountId: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
          packageManager: bun
          command: deploy
```

4. From a commit on `main` containing the Worker and workflow, push a release tag. Use a new tag for each release.

```sh
git switch main
git pull --ff-only
git tag -a telegram-v0.1.0 -m 'Telegram v0.1.0'
git push origin telegram-v0.1.0
```

5. After the first deploy, open the Worker's **Settings → Variables and Secrets** and set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` as secrets. Set `TELEGRAM_ALLOWED_USER_IDS` and any explicit `TELEGRAM_ADMIN_USER_IDS` in the Worker's configuration. Include existing grants and revocations from the local approval file when setting up hosted access for an existing bot. [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
6. Stop the Bun poller before registering the HTTPS webhook for the same bot. In a local shell, set `TELEGRAM_WEBHOOK_URL` to the full Worker endpoint and use the same token and webhook secret values stored in Cloudflare. [Telegram webhook registration](https://core.telegram.org/bots/api#setwebhook)

```sh
curl --fail-with-body --silent --show-error \
  "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setWebhook" \
  --data-urlencode "url=${TELEGRAM_WEBHOOK_URL}" \
  --data-urlencode "secret_token=${TELEGRAM_WEBHOOK_SECRET}" \
  --data-urlencode 'allowed_updates=["message","callback_query"]'
```

7. Verify `/start`, a catalog action, and a selected download before relying on the hosted bot. Subsequent tags deploy to the same Worker and URL. Use `getWebhookInfo` to check Telegram delivery errors. [Telegram webhook status](https://core.telegram.org/bots/api#getwebhookinfo)
