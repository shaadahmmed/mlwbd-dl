import { createBot, type TelegramCall, type Update } from "./bot";

class TelegramError extends Error {
	constructor(method: string, readonly status: number, readonly retryAfter = 0) {
		super(`Telegram ${method} failed (HTTP ${status}).`);
	}
}

function createTelegramCall(token: string): TelegramCall {
	return async (method, body = {}) => {
		let response: Response;
		try {
			response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(body),
				signal: AbortSignal.timeout(35_000),
				redirect: "error",
			});
		} catch {
			throw new Error(`Could not connect to Telegram for ${method}.`);
		}
		const data = await response.json().catch(() => null);
		if (!response.ok || !data?.ok) {
			throw new TelegramError(method, data?.error_code ?? response.status, data?.parameters?.retry_after);
		}
		return data.result;
	};
}

async function main() {
	const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_ALLOWED_USER_IDS: users } = process.env;
	if (!token || !/^\d+:[A-Za-z0-9_-]+$/.test(token)) {
		throw new Error("Set TELEGRAM_BOT_TOKEN in .env to your BotFather token.");
	}
	const ids = users?.split(",").map(id => id.trim()) ?? [];
	if (!ids.length || ids.some(id => !/^\d+$/.test(id) || !Number.isSafeInteger(Number(id)) || Number(id) <= 0)) {
		throw new Error("Set TELEGRAM_ALLOWED_USER_IDS in .env to comma-separated numeric Telegram user IDs.");
	}

	const call = createTelegramCall(token);
	const [bot, webhook] = await Promise.all([
		call("getMe") as Promise<{ username: string }>,
		call("getWebhookInfo") as Promise<{ url: string }>,
	]);
	if (webhook.url) {
		throw new Error("This bot has a registered webhook. Use a separate test bot or remove its webhook before polling.");
	}
	if (Bun.argv.includes("--check")) {
		console.log(`@${bot.username} is ready for local polling. Approved user IDs: ${new Set(ids.map(Number)).size}.`);
		return;
	}

	const handle = createBot(call, new Set(ids.map(Number)));
	console.log(`Listening as @${bot.username}. Send /start in Telegram.`);
	let offset: number | undefined;
	while (true) {
		let updates: Update[];
		try {
			updates = await call("getUpdates", {
				offset,
				timeout: 25,
				allowed_updates: ["message", "callback_query"],
			}) as Update[];
		} catch (error) {
			if (error instanceof TelegramError && [401, 403, 409].includes(error.status)) {
				if (error.status === 409) throw new Error("Telegram polling is already active or a webhook was registered.");
				throw error;
			}
			console.error(error instanceof Error ? error.message : "Telegram polling failed.");
			await Bun.sleep(error instanceof TelegramError && error.retryAfter > 0 ? error.retryAfter * 1000 : 2000);
			continue;
		}
		for (const update of updates) {
			try {
				await handle(update);
			} catch (error) {
				console.error(error instanceof Error ? error.message : "Telegram update failed.");
			}
			offset = update.update_id + 1;
		}
	}
}

if (import.meta.main) {
	try {
		await main();
	} catch (error) {
		console.error(error instanceof Error ? error.message : "Telegram bot failed to start.");
		process.exitCode = 1;
	}
}
