import { isFojikUrl } from "../download-origins";
import type { TelegramCall } from "./bot";

type Fetch = (url: string | URL, init?: RequestInit) => Promise<Response>;
const maxPhotoBytes = 10_000_000;

export class TelegramError extends Error {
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
				signal: AbortSignal.timeout(method === "answerCallbackQuery" ? 3_000 : 35_000),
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
