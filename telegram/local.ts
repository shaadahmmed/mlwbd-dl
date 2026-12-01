import { createBot } from "./bot";
import { createTelegramCall } from "./api";
import { pollTelegram } from "./polling";
import { parseUserId } from "./access";
import { loadUserAccess } from "./access-file";
import { createBunRequest } from "../bun-request";

function configuredIds(value: string, variable: string) {
	const ids = new Set<number>();
	for (const entry of value.split(",")) {
		const id = parseUserId(entry.trim());
		if (id === undefined) throw new Error(`Set ${variable} to comma-separated numeric Telegram user IDs.`);
		ids.add(id);
	}
	return ids;
}

async function main() {
	const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_ALLOWED_USER_IDS: users, TELEGRAM_ADMIN_USER_IDS: adminIds } = process.env;
	if (!token || !/^\d+:[A-Za-z0-9_-]+$/.test(token)) {
		throw new Error("Set TELEGRAM_BOT_TOKEN in .env to your BotFather token.");
	}
	const allowed = configuredIds(users ?? "", "TELEGRAM_ALLOWED_USER_IDS");
	const admins = adminIds === undefined
		? (allowed.size === 1 ? allowed : new Set<number>())
		: configuredIds(adminIds, "TELEGRAM_ADMIN_USER_IDS");
	if ([...admins].some(id => !allowed.has(id))) {
		throw new Error("Set TELEGRAM_ADMIN_USER_IDS to Telegram user IDs from TELEGRAM_ALLOWED_USER_IDS.");
	}

	const call = createTelegramCall(token);
	const [bot, webhook] = await Promise.all([
		call("getMe") as Promise<{ id: number; username: string }>,
		call("getWebhookInfo") as Promise<{ url: string }>,
	]);
	if (webhook.url) {
		throw new Error("This bot has a registered webhook. Use a separate test bot or remove its webhook before polling.");
	}
	const access = await loadUserAccess(`.telegram-users-${bot.id}.json`, [...allowed], admins);
	if (Bun.argv.includes("--check")) {
		console.log(`@${bot.username} is ready for local polling. Approved users: ${access.allowed.size}. Administrators: ${access.admins.size}.`);
		return;
	}

	const handle = createBot(call, access, createBunRequest, { report: console.error });
	console.log(`Listening as @${bot.username}. Send /start in Telegram.`);
	await pollTelegram(`.telegram-inbox-${bot.id}.sqlite`, call, handle, { report: console.error });
}

if (import.meta.main) {
	try {
		await main();
	} catch (error) {
		console.error(error instanceof Error ? error.message : "Telegram bot failed to start.");
		process.exitCode = 1;
	}
}
