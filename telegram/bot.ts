import { createBunRequest } from "../bun-request";
import type { DownloadEntry, ListedDownload } from "../download-listing";
import { parseMovieUrl } from "../download-origins";
import { resolveDownloadListing, resolveListedDownload, type DownloadRequest } from "../download-resolution";
import { readCatalog, searchUrl } from "./catalog";

type Sender = { id: number };
type Chat = { id: number; type: string };
type Message = { chat: Chat; from?: Sender; text?: string };
type Callback = { id: string; from: Sender; message?: { chat: Chat }; data?: string };
export type Update = { update_id: number; message?: Message; callback_query?: Callback };
export type TelegramCall = (method: string, body?: Record<string, unknown>) => Promise<unknown>;

export function createBot(
	call: TelegramCall,
	allowedUsers: ReadonlySet<number>,
	createRequest: () => DownloadRequest = createBunRequest,
	now = Date.now,
) {
	type Context = { user: number; chat: number };
	type Action = (context: Context) => Promise<void>;
	type Item = { label: string; action: Action };
	type Menu = { title: string; items: Item[]; loadNext?: () => Promise<void>; back?: Action };
	type Selection = Context & { expires: number; action: Action };
	const selections = new Map<string, Selection>();
	const processed = new Set<number>();

	function send(chat: number, text: string, rows: { text: string; callback_data: string }[][] = []) {
		return call("sendMessage", {
			chat_id: chat,
			text,
			link_preview_options: { is_disabled: true },
			...(rows.length ? { reply_markup: { inline_keyboard: rows } } : {}),
		});
	}

	function button(context: Context, item: Item) {
		const id = crypto.randomUUID();
		selections.set(id, { ...context, expires: now() + 10 * 60_000, action: item.action });
		return { text: item.label, callback_data: id };
	}

	async function showPage(context: Context, menu: Menu, position = 0) {
		const pageSize = 8;
		while (menu.items.length < position + pageSize && menu.loadNext) await menu.loadNext();
		const items = menu.items.slice(position, position + pageSize);
		if (!items.length) {
			await send(context.chat, "No matching entries found.");
			return;
		}
		const rows = items.map((item, index) => [button(context, { ...item, label: String(position + index + 1) })]);
		const navigation: Item[] = [];
		if (position > 0) navigation.push({ label: "Previous", action: ctx => showPage(ctx, menu, position - pageSize) });
		if (position + pageSize < menu.items.length || menu.loadNext) {
			navigation.push({ label: "Next", action: ctx => showPage(ctx, menu, position + pageSize) });
		}
		if (navigation.length) rows.push(navigation.map(item => button(context, item)));
		if (menu.back) rows.push([button(context, { label: "Back", action: menu.back })]);
		const text = items.map((item, index) => `${position + index + 1}. ${item.label.slice(0, 350)}`).join("\n");
		await send(context.chat, `${menu.title.slice(0, 600)}\n\n${text}`, rows);
	}

	async function browse(context: Context, kind: Parameters<typeof readCatalog>[1], title: string, url?: string) {
		const request = createRequest();
		const menu: Menu = { title, items: [] };
		const seen = new Set<string>();
		const visited = new Set<string>();
		async function load(page?: string) {
			const { entries, next } = await readCatalog(request, kind, page);
			if (page) visited.add(page);
			for (const entry of entries) {
				if (seen.has(entry.url)) continue;
				seen.add(entry.url);
				const action: Action = kind === "categories"
					? ctx => browse(ctx, "category", entry.label, entry.url)
					: ctx => openMovie(ctx, entry.url, entry.label);
				menu.items.push({ label: entry.label, action });
			}
			menu.loadNext = next && !visited.has(next) ? () => load(next) : undefined;
		}
		await load(url);
		await showPage(context, menu);
	}

	async function openMovie(context: Context, url: string, title = "Available downloads") {
		const request = createRequest();
		const { entries } = await resolveDownloadListing(url, request);

		async function download(ctx: Context, item: ListedDownload) {
			const { urls, warning } = await resolveListedDownload(item, request);
			let text = warning ?? "";
			for (const url of urls) {
				if (text && text.length + url.length + 1 > 4096) {
					await send(ctx.chat, text);
					text = "";
				}
				text = [text, url].filter(Boolean).join("\n");
			}
			await send(ctx.chat, text || "No download links were found.");
		}

		function listingMenu(entries: DownloadEntry[], title: string, back?: Action): Menu {
			const menu: Menu = { title, back, items: [] };
			for (const entry of entries) {
				const action: Action = entry.kind === "download"
					? ctx => download(ctx, entry)
					: ctx => showPage(ctx, listingMenu(entry.entries, `${title} › ${entry.label}`, parent => showPage(parent, menu)));
				menu.items.push({ label: entry.label, action });
			}
			return menu;
		}
		await showPage(context, listingMenu(entries, title));
	}

	async function start(context: Context) {
		const items: Item[] = [
			{ label: "Latest Movies", action: ctx => browse(ctx, "latest", "Latest Movies") },
			{ label: "Categories", action: ctx => browse(ctx, "categories", "Categories") },
		];
		await send(context.chat, "Browse Fojik, send a title to search, or paste a Fojik Movie page URL.",
			[items.map(item => button(context, item))]);
	}

	async function run(context: Context, action: Action) {
		try {
			await action(context);
		} catch {
			await send(context.chat, "Could not complete that request. Please try again.");
		}
	}

	return async (update: Update) => {
		const callback = update.callback_query;
		const message = callback?.message ?? update.message;
		const user = (callback?.from ?? update.message?.from)?.id;
		if (!user || !allowedUsers.has(user) || message?.chat.type !== "private") return;
		if (processed.has(update.update_id)) return;
		processed.add(update.update_id);
		if (processed.size > 1000) processed.delete(processed.values().next().value!);
		const context = { user, chat: message.chat.id };

		for (const [key, selection] of selections) {
			if (selection.expires <= now()) selections.delete(key);
		}
		if (callback) {
			const selection = selections.get(callback.data ?? "");
			const valid = selection?.user === user && selection.chat === context.chat;
			await call("answerCallbackQuery", {
				callback_query_id: callback.id,
				...(valid ? {} : { text: "This menu expired. Send /start or repeat your search.", show_alert: true }),
			});
			if (valid) await run(context, selection.action);
		} else {
			const text = update.message?.text?.trim();
			if (text === "/start") await start(context);
			else if (text) {
				const url = parseMovieUrl(text);
				if (url) await run(context, ctx => openMovie(ctx, url.href));
				else if (/^https?:\/\//i.test(text)) await send(context.chat, "Paste a Movie page URL from fojik.com or fojik.site.");
				else await run(context, ctx => browse(ctx, "search", `Search results for “${text}”`, searchUrl(text)));
			}
		}
	};
}
