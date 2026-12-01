# Host the Telegram bot on Cloudflare Workers Free

The Telegram bot has a $0 hosting budget. Use one Cloudflare Worker to receive Telegram webhooks and run the Fojik workflows. Workers Free avoids the idle shutdown of Render Free, which can delay the first reply after a quiet period by about a minute.

Validate a deployed Free Worker before building out the bot. It must reach Fojik and the required download providers, parse representative pages within the CPU limit, and complete the existing download flow. Keep the shared download resolver independent of the Worker so its Bun and browser callers can continue to reuse it. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) · [Render Free](https://render.com/docs/free)
