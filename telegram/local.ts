import { createBot, type TelegramCall, type Update } from "./bot";
import { loadUserAccess, parseUserId } from "./access";
import { isFojikUrl } from "../download-origins";

type Fetch = (url: string | URL, init?: RequestInit) => Promise<Response>;
const maxPhotoBytes = 10_000_000;

class TelegramError extends Error {
	constructor(method: string, readonly status: number, readonly retryAfter = 0) {
		super(`Telegram ${method} failed (HTTP ${status}).`);
	}
}

async function fetchPoster(source: unknown, request: Fetch) {
	const url = typeof source === "string" ? URL.parse(source) : null;
	if (!url || !isFojikUrl(url)) return;
	const response = await request(url, { signal: AbortSignal.timeout(8_000), redirect: "error" });
	const type = response.headers.get("content-type")?.split(";")[0];
	if (!response.ok || !type?.startsWith("image/") || Number(response.headers.get("content-length")) > maxPhotoBytes) {
		await response.body?.cancel();
		return;
	}
	if (!response.body) return;

	let size = 0;
	const bounded = response.body.pipeThrough(new TransformStream({
		transform(chunk: Uint8Array, controller) {
			size += chunk.byteLength;
			if (size > maxPhotoBytes) controller.error(new Error("Poster exceeds Telegram's upload limit."));
			else controller.enqueue(chunk);
		},
	}));
	const image = await new Response(bounded, { headers: { "content-type": type } }).blob();
	return image.size ? image : undefined;
}

export function createTelegramCall(token: string, request: Fetch = fetch): TelegramCall {
	return async (method, body = {}) => {
		const media = method === "editMessageMedia" ? body.media as { type?: string; media?: string } | undefined : undefined;
		const source = method === "sendPhoto" ? body.photo : media?.type === "photo" ? media.media : undefined;
		const image = await fetchPoster(source, request).catch(() => undefined);
		const form = image ? new FormData() : undefined;
		if (image && form) {
			for (const [key, value] of Object.entries(body)) {
				if (key === "photo") continue;
				const field = key === "media" ? { ...media, media: "attach://photo" } : value;
				form.set(key, typeof field === "string" ? field : JSON.stringify(field));
			}
			form.set("photo", image, `poster.${image.type.split("/")[1]}`);
		}
		let response: Response;
		try {
			response = await request(`https://api.telegram.org/bot${token}/${method}`, {
				method: "POST",
				headers: form ? undefined : { "Content-Type": "application/json" },
				body: form ?? JSON.stringify(body),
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

	const handle = createBot(call, access);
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
