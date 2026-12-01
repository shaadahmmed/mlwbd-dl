import { createBunRequest } from "../bun-request";
import type { DownloadEntry } from "../download-listing";
import { parseMovieUrl } from "../download-origins";
import { resolveDownloadListing, resolveListedDownload, type DownloadRequest } from "../download-resolution";
import { parseUserId, type UserAccess } from "./access";
import { readCatalog, readMovieDetails, searchUrl, type CatalogEntry } from "./catalog";

type Sender = { id: number; first_name?: string; username?: string };
type Chat = { id: number; type: string };
type Message = { chat: Chat; from?: Sender; text?: string };
type Callback = { id: string; from: Sender; message?: { chat: Chat; message_id: number }; data?: string };
export type Update = { update_id: number; message?: Message; callback_query?: Callback };
export type TelegramCall = (method: string, body?: Record<string, unknown>) => Promise<unknown>;

type Context = { user: Sender; chat: number; edit: boolean };
type Action = (context: Context) => Promise<void>;
type Input = (context: Context, text: string) => Promise<void>;
type Button =
	| { text: string; action: Action }
	| { text: string; url: string }
	| { text: string; copy_text: { text: string } };
type Menu<Entry> = {
	title: string;
	items: Entry[];
	row: (entry: Entry, index: number, back: Action) => Button[];
	back: Action;
	banner?: string;
	loadNext?: () => Promise<void>;
	empty?: string;
};
type Screen = {
	messageId: number;
	user: number;
	banner?: string;
	unavailableBanner?: string;
	expires: number;
	actions: Map<string, Action>;
	input?: Input;
};

const menuLifetime = 10 * 60_000;
const pageSize = 8;
const preview = { is_disabled: true };
const backRow = (action: Action): Button[] => [{ text: "‹ Back", action }];

function compact(text: string, length: number) {
	const characters = Array.from(text);
	return characters.length > length ? characters.slice(0, length - 1).join("") + "…" : text;
}

export function createBot(
	call: TelegramCall,
	access: UserAccess,
	createRequest: () => DownloadRequest = createBunRequest,
	now = Date.now,
) {
	const screens = new Map<number, Screen>();
	const processed = new Set<number>();
	const pending = new Map<number, Sender>();

	async function show(
		context: Context,
		text: string,
		rows: Button[][],
		{ banner, input, code }: { banner?: string; input?: Input; code?: string } = {},
	) {
		const previous = screens.get(context.chat);
		let unavailableBanner = banner === previous?.unavailableBanner ? banner : undefined;
		if (unavailableBanner) banner = undefined;
		const actions = new Map<string, Action>();
		const body = {
			chat_id: context.chat,
			reply_markup: { inline_keyboard: rows.map(row => row.map(button => {
				if (!("action" in button)) return button;
				const id = crypto.randomUUID();
				actions.set(id, button.action);
				return { text: button.text, callback_data: id };
			})) },
		};
		const plain = {
			...body,
			text: code ?? compact(text, 4096),
			link_preview_options: preview,
			...(code ? { entities: [{ type: "pre", offset: 0, length: code.length }] } : {}),
		};
		const caption = compact(text, 1024);
		let messageId: number | undefined;
		if (context.edit && previous && (banner || !previous.banner)) {
			const target = { ...body, message_id: previous.messageId };
			try {
				if (banner && banner === previous.banner) {
					await call("editMessageCaption", { ...target, caption });
				} else if (banner) {
					await call("editMessageMedia", { ...target, media: { type: "photo", media: banner, caption } });
				} else {
					await call("editMessageText", { ...plain, message_id: previous.messageId });
				}
				messageId = previous.messageId;
			} catch {
				// Send the replacement before retiring the previous menu.
			}
		}
		if (messageId === undefined && banner) {
			try {
				const photo = await call("sendPhoto", { ...body, photo: banner, caption }) as { message_id: number };
				messageId = photo.message_id;
			} catch {
				unavailableBanner = banner;
				banner = undefined;
			}
		}
		if (messageId === undefined) {
			const message = await call("sendMessage", plain) as { message_id: number };
			messageId = message.message_id;
		}
		screens.set(context.chat, {
			messageId, user: context.user.id, banner, unavailableBanner, expires: now() + menuLifetime, actions, input,
		});
		if (previous && previous.messageId !== messageId) {
			const target = { chat_id: context.chat, message_id: previous.messageId };
			await call("deleteMessage", target)
				.catch(() => call("editMessageReplyMarkup", { ...target, reply_markup: { inline_keyboard: [] } }).catch(() => {}));
		}
	}

	async function showPage<Entry>(context: Context, menu: Menu<Entry>, position = 0) {
		while (menu.items.length < position + pageSize && menu.loadNext) await menu.loadNext();
		const items = menu.items.slice(position, position + pageSize);
		const revisit: Action = ctx => showPage(ctx, menu, position);
		const rows = items.map((item, index) => menu.row(item, position + index, revisit));
		const navigation: Button[] = [];
		if (position > 0) navigation.push({ text: "‹ Previous", action: ctx => showPage(ctx, menu, position - pageSize) });
		if (position + pageSize < menu.items.length || menu.loadNext) {
			navigation.push({ text: "Next ›", action: ctx => showPage(ctx, menu, position + pageSize) });
		}
		if (navigation.length) rows.push(navigation);
		rows.push(backRow(menu.back));
		const text = items.length ? menu.title : `${menu.title}\n\n${menu.empty ?? "No matching entries found."}`;
		await show(context, text, rows, { banner: menu.banner });
	}

	async function browse(context: Context, kind: Parameters<typeof readCatalog>[1], title: string, back: Action, url?: string) {
		const request = createRequest();
		const menu: Menu<CatalogEntry> = {
			title,
			items: [],
			back,
			row: (entry, _, parent) => [{
				text: compact(entry.label, 64),
				action: kind === "categories"
					? ctx => browse(ctx, "category", entry.label, parent, entry.url)
					: ctx => openMovie(ctx, entry.url, parent, entry),
			}],
		};
		const seen = new Set<string>();
		const visited = new Set<string>();
		async function load(page?: string) {
			const { entries, next } = await readCatalog(request, kind, page);
			if (page) visited.add(page);
			for (const entry of entries) {
				if (seen.has(entry.url)) continue;
				seen.add(entry.url);
				menu.items.push(entry);
			}
			menu.loadNext = next && !visited.has(next) ? () => load(next) : undefined;
		}
		await load(url);
		await showPage(context, menu);
	}

	async function openMovie(context: Context, url: string, back: Action, catalogEntry?: CatalogEntry) {
		const request = createRequest();
		let moviePage: Awaited<ReturnType<DownloadRequest>> | undefined;
		const downloads = await resolveDownloadListing(url, async (...args) => {
			const page = await request(...args);
			moviePage ??= page;
			return page;
		}).catch(() => undefined);
		const details = moviePage && readMovieDetails(moviePage.body, moviePage.url);
		const title = compact(catalogEntry?.label ?? details?.title ?? "Available downloads", 280);
		const banner = details?.banner ?? catalogEntry?.poster;
		if (!downloads) {
			await show(context, `${title}\n\nCould not load the downloads. Please try again.`, [
				[{ text: "Retry", action: ctx => openMovie(ctx, url, back, catalogEntry) }],
				backRow(back),
			], { banner });
			return;
		}

		function listing(items: DownloadEntry[], heading: string, parent: Action): Menu<DownloadEntry> {
			return {
				title: heading,
				items,
				back: parent,
				banner,
				row: (entry, _, revisit) => [{
					text: compact(entry.label, 64),
					action: async ctx => {
						if (entry.kind !== "download") {
							await showPage(ctx, listing(entry.entries, compact(`${heading} › ${entry.label}`, 600), revisit));
							return;
						}
						const { urls, warning } = await resolveListedDownload(entry, request);
						await showPage<string>(ctx, {
							title: `${title}\n${compact(entry.label, 180)}${warning ? `\n\n${compact(warning, 480)}` : ""}`,
							items: [...new Set(urls)],
							back: revisit,
							banner,
							empty: "No download links were found.",
							row: (url, index, results) => [
								{ text: warning ? "Open link" : `Download ${index + 1}`, url },
								url.length <= 256
									? { text: "Copy link", copy_text: { text: url } }
									: { text: "Copy link", action: copy => show(copy, "", [backRow(results)], { code: url }) },
							],
						});
					},
				}],
			};
		}

		await showPage(context, listing(downloads.entries, title, back));
	}

	async function start(context: Context) {
		const name = context.user.first_name;
		const rows: Button[][] = [
			[
				{ text: "Latest Movies", action: ctx => browse(ctx, "latest", "Latest Movies", start) },
				{ text: "Categories", action: ctx => browse(ctx, "categories", "Categories", start) },
			],
			[{ text: "Search by title", action: ctx => show(ctx, "Send the name of a movie or series to search Fojik.", [backRow(start)]) }],
		];
		if (access.admins.has(context.user.id)) rows.push([{ text: "Manage users", action: manageUsers }]);
		await show(context, `🎬 Welcome${name ? `, ${compact(name, 64)}` : ""}!\n\nFind movies and series on Fojik. Browse recent additions or categories, send a title to search, or paste a Fojik movie page URL to see its downloads.`, rows);
	}

	async function manageUsers(context: Context) {
		const addUser: Action = ctx => show(ctx, "Send the numeric Telegram user ID of the person you want to add.", [backRow(manageUsers)], { input: enterUserId });
		async function enterUserId(ctx: Context, text: string) {
			const id = parseUserId(text);
			if (id === undefined) {
				await show(ctx, "Enter a valid numeric Telegram user ID.", [backRow(manageUsers)], { input: enterUserId });
			} else {
				await confirmUser(ctx, id, addUser);
			}
		}
		await show(context, "Manage bot access", [
			[{ text: "Add user", action: addUser }, { text: "Validate user", action: validateUsers }],
			backRow(start),
		]);
	}

	function validateUsers(context: Context) {
		return showPage(context, {
			title: "Pending access requests",
			items: [...pending.values()],
			back: manageUsers,
			empty: "No pending requests. Ask the person to send /start to this bot.",
			row: (sender, _, revisit) => [{
				text: sender.username ? `@${sender.username} · ${sender.id}` : `User ${sender.id}`,
				action: ctx => confirmUser(ctx, sender.id, revisit),
			}],
		});
	}

	async function confirmUser(context: Context, id: number, back: Action) {
		if (access.allowed.has(id)) {
			await show(context, `User ${id} already has access.`, [backRow(back)]);
			return;
		}
		const sender = pending.get(id);
		const account = [sender?.first_name, sender?.username && `@${sender.username}`, `ID ${id}`].filter(Boolean).join(" · ");
		await show(context, `Grant bot access to ${account}?`, [
			[{ text: "Approve access", action: async ctx => {
				if (!access.admins.has(ctx.user.id)) return;
				await access.approve(id);
				pending.delete(id);
				await show(ctx, `User ${id} now has access. They can send /start to open the menu.`, [backRow(manageUsers)]);
			} }],
			backRow(back),
		]);
	}

	async function run(context: Context, action: Action) {
		try {
			await action(context);
		} catch {
			await call("sendMessage", { chat_id: context.chat, text: "Could not complete that request. Please try again." });
		}
	}

	return async (update: Update) => {
		const callback = update.callback_query;
		const message = callback ? callback.message : update.message;
		const user = callback?.from ?? update.message?.from;
		if (!user || message?.chat.type !== "private" || processed.has(update.update_id)) return;
		processed.add(update.update_id);
		if (processed.size > 1000) processed.delete(processed.values().next().value!);
		const chat = message.chat.id;
		const text = update.message?.text?.trim();

		if (!access.allowed.has(user.id)) {
			if (!callback && text === "/start") {
				pending.set(user.id, user);
				if (pending.size > 100) pending.delete(pending.keys().next().value!);
				await call("sendMessage", {
					chat_id: chat,
					text: `This bot is private. Your access request is pending. Share your Telegram ID (${user.id}) with the admin so they can approve it.`,
				});
			}
			return;
		}
		for (const [id, screen] of screens) {
			if (screen.expires <= now()) screens.delete(id);
		}
		const screen = screens.get(chat);
		const active = screen?.user === user.id ? screen : undefined;
		if (callback) {
			const action = callback.message?.message_id === active?.messageId ? active?.actions.get(callback.data ?? "") : undefined;
			await call("answerCallbackQuery", {
				callback_query_id: callback.id,
				...(action ? {} : { text: "This menu expired or changed. Use the latest menu or send /start.", show_alert: true }),
			});
			if (action) await run({ user, chat, edit: true }, action);
		} else if (text) {
			const input = active?.input;
			const context = { user, chat, edit: text !== "/start" && !!input };
			await run(context, ctx => {
				if (text === "/start") return start(ctx);
				if (input) return input(ctx, text);
				const url = parseMovieUrl(text);
				if (url) return openMovie(ctx, url.href, start);
				if (/^https?:\/\//i.test(text)) {
					return show(ctx, "Paste a Movie page URL from fojik.com or fojik.site.", [backRow(start)]);
				}
				return browse(ctx, "search", `Search results for “${compact(text, 260)}”`, start, searchUrl(text));
			});
		}
	};
}
