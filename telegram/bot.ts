import type { DownloadEntry } from "../download-listing";
import { parseMovieUrl } from "../download-origins";
import { DownloadResolutionError, resolveDownloadListing, resolveListedDownload, type DownloadRequest } from "../download-resolution";
import { parseUserId, UserAccessError, type UserAccess } from "./access";
import { CatalogError, readCatalog, readMovieDetails, searchUrl, type CatalogEntry } from "../catalog";

type Sender = { id: number; first_name?: string; username?: string };
type Chat = { id: number; type: string };
type Message = { chat: Chat; from?: Sender; text?: string };
type Callback = { id: string; from: Sender; message?: { chat: Chat; message_id: number }; data?: string };
export type Update = { update_id: number; message?: Message; callback_query?: Callback };
export type TelegramCall = (method: string, body?: Record<string, unknown>) => Promise<unknown>;

type Context = { user: Sender; chat: number; edit: boolean };
type Action = (context: Context) => Promise<void>;
type Input = (context: Context, text: string) => Promise<void>;
type ActionButton = { text: string; action: Action; working?: string };
type Button =
	| ActionButton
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
	actions: Map<string, ActionButton>;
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

function catalogLabel(entry: CatalogEntry, length: number) {
	const label = compact(entry.label, length);
	if (!entry.year || new RegExp("\\b" + entry.year + "\\b").test(label)) return label;
	return compact(entry.label, length - 7) + " (" + entry.year + ")";
}

export function createBot(
	call: TelegramCall,
	access: UserAccess,
	createRequest: () => DownloadRequest,
	{ now = Date.now, report = (_message: string) => {} } = {},
) {
	const screens = new Map<number, Screen>();
	const processed = new Set<number>();
	const pending = new Map<number, Sender>();

	function reportFailure(error: unknown, fallback: string) {
		if (error instanceof DownloadResolutionError) report(error.diagnostic);
		else if (error instanceof CatalogError || error instanceof UserAccessError) report(error.message);
		else report(fallback);
	}

	async function show(
		context: Context,
		text: string,
		rows: Button[][],
		{ banner, input, code }: { banner?: string; input?: Input; code?: string } = {},
	) {
		if (!access.allowed.has(context.user.id)) return;
		const previous = screens.get(context.chat);
		let unavailableBanner = banner === previous?.unavailableBanner ? banner : undefined;
		if (unavailableBanner) banner = undefined;
		const actions = new Map<string, ActionButton>();
		const body = {
			chat_id: context.chat,
			reply_markup: { inline_keyboard: rows.map(row => row.map(button => {
				if (!("action" in button)) return button;
				const id = crypto.randomUUID();
				actions.set(id, button);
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
				report("Telegram: could not edit the menu");
			}
		}
		if (messageId === undefined && banner) {
			try {
				const photo = await call("sendPhoto", { ...body, photo: banner, caption }) as { message_id: number };
				messageId = photo.message_id;
			} catch {
				report("Telegram: could not send the poster");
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
		let loadFailed = false;
		try {
			while (menu.items.length < position + pageSize && menu.loadNext) await menu.loadNext();
		} catch (error) {
			reportFailure(error, "Fojik catalog: request failed");
			loadFailed = true;
		}
		if (position > 0 && position >= menu.items.length && !loadFailed) {
			return showPage(context, menu, position - pageSize);
		}
		const items = menu.items.slice(position, position + pageSize);
		const revisit: Action = ctx => showPage(ctx, menu, position);
		const rows = items.map((item, index) => menu.row(item, position + index, revisit));
		const navigation: Button[] = [];
		if (position > 0) navigation.push({ text: "‹ Previous", action: ctx => showPage(ctx, menu, position - pageSize) });
		if (loadFailed) {
			navigation.push({ text: "Retry", action: revisit, working: "Loading more results…" });
		} else if (position + pageSize < menu.items.length || menu.loadNext) {
			navigation.push({
				text: "Next ›",
				action: ctx => showPage(ctx, menu, position + pageSize),
				working: position + 2 * pageSize > menu.items.length && menu.loadNext ? "Loading more results…" : undefined,
			});
		}
		if (navigation.length) rows.push(navigation);
		rows.push(backRow(menu.back));
		const note = loadFailed ? "Could not load more results. Please try again."
			: items.length ? "" : menu.empty ?? "No matching entries found.";
		const text = note ? menu.title + "\n\n" + note : menu.title;
		await show(context, text, rows, { banner: menu.banner });
	}

	async function browse(context: Context, kind: Parameters<typeof readCatalog>[1], title: string, back: Action, url?: string) {
		const request = createRequest();
		const menu: Menu<CatalogEntry> = {
			title,
			items: [],
			back,
			row: (entry, _, parent) => [{
				text: catalogLabel(entry, 64),
				working: kind === "categories" ? "Loading category…" : "Loading downloads…",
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
		try {
			await load(url);
		} catch (error) {
			reportFailure(error, "Fojik catalog: request failed");
			await show(context, "Fojik could not load these results. Please try again.", [
				[{ text: "Retry", action: ctx => browse(ctx, kind, title, back, url), working: "Loading results…" }],
				backRow(back),
			]);
			return;
		}
		await showPage(context, menu);
	}

	async function openMovie(context: Context, url: string, back: Action, catalogEntry?: CatalogEntry) {
		const request = createRequest();
		let details: ReturnType<typeof readMovieDetails>;
		const downloads = await resolveDownloadListing(url, request, undefined, moviePage => {
			details = readMovieDetails(moviePage.body, moviePage.url);
		}).catch(error => {
			reportFailure(error, "Download listing: could not load downloads");
		});
		const title = catalogEntry ? catalogLabel(catalogEntry, 280) : compact(details?.title ?? "Available downloads", 280);
		const banner = details?.banner ?? catalogEntry?.poster;
		if (!downloads || "qualityPageUrl" in downloads) {
			const rows: Button[][] = [
				[{ text: "Retry", action: ctx => openMovie(ctx, url, back, catalogEntry), working: "Loading downloads…" }],
				backRow(back),
			];
			if (downloads) {
				report(downloads.diagnostic);
				rows.unshift([{ text: "Open quality page", url: downloads.qualityPageUrl }]);
			}
			const message = downloads?.warning ?? "Could not load the downloads. Please try again.";
			await show(context, `${title}\n\n${message}`, rows, { banner });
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
					working: entry.kind === "download" ? "Finding download links…" : undefined,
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
				{ text: "Latest Movies", action: ctx => browse(ctx, "latest", "Latest Movies", start), working: "Loading latest movies…" },
				{ text: "Categories", action: ctx => browse(ctx, "categories", "Categories", start), working: "Loading categories…" },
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
			[{ text: "Approved users", action: approvedUsers }],
			backRow(start),
		]);
	}

	function validateUsers(context: Context) {
		return showPage(context, {
			title: "Pending access requests",
			items: [...pending.values()].filter(sender => !access.allowed.has(sender.id)),
			back: manageUsers,
			empty: "No pending requests. Ask the person to send /start to this bot.",
			row: (sender, _, revisit) => [{
				text: sender.username ? `@${sender.username} · ${sender.id}` : `User ${sender.id}`,
				action: ctx => confirmUser(ctx, sender.id, revisit),
			}],
		});
	}

	function approvedUsers(context: Context) {
		return showPage(context, {
			title: "Approved users",
			items: [...access.allowed],
			back: manageUsers,
			row: (id) => [{
				text: "User " + id + (access.admins.has(id) ? " · Admin" : ""),
				action: ctx => confirmRevoke(ctx, id),
			}],
		});
	}

	async function confirmRevoke(context: Context, id: number) {
		if (!access.admins.has(context.user.id)) return;
		if (access.admins.has(id)) {
			await show(context, "Manage administrator access in the bot configuration.", [backRow(approvedUsers)]);
			return;
		}
		await show(context, "Revoke bot access for user " + id + "?", [
			[{ text: "Revoke access", action: async ctx => {
				if (!access.admins.has(ctx.user.id)) return;
				await access.revoke(id);
				for (const [chat, screen] of screens) {
					if (screen.user === id) screens.delete(chat);
				}
				await show(ctx, "Access revoked for user " + id + ".", [backRow(approvedUsers)]);
			} }],
			backRow(approvedUsers),
		]);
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
		} catch (error) {
			reportFailure(error, "Telegram bot: could not complete the action");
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
			if (callback) {
				await call("answerCallbackQuery", {
					callback_query_id: callback.id,
					text: "This menu is no longer available.",
					show_alert: true,
				}).catch(() => report("Telegram: could not acknowledge the button tap"));
			} else if (text === "/start") {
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
			const button = callback.message?.message_id === active?.messageId ? active?.actions.get(callback.data ?? "") : undefined;
			const acknowledgement = call("answerCallbackQuery", {
				callback_query_id: callback.id,
				...(button ? { text: button.working } : { text: "This menu expired or changed. Use the latest menu or send /start.", show_alert: true }),
			}).catch(() => report("Telegram: could not acknowledge the button tap"));
			if (button) await Promise.all([acknowledgement, run({ user, chat, edit: true }, button.action)]);
			else await acknowledgement;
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
