import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { UserAccess } from "./access";
import { loadUserAccess } from "./access-file";
import { createBot, type TelegramCall, type Update } from "./bot";
import { createTelegramCall } from "./api";
import type { DownloadRequest } from "../download-resolution";

type Button = { text: string; callback_data?: string; url?: string; copy_text?: { text: string } };
type Reply = { method: string; messageId: number; text: string; banner?: string; buttons: Button[] };
const unexpectedRequest: DownloadRequest = async () => { throw new Error("Unexpected Fojik request"); };

function chat(request = unexpectedRequest, { now = Date.now, photoFails = false, callbackFails = false, access }: {
	now?: () => number;
	photoFails?: boolean;
	callbackFails?: boolean;
	access?: UserAccess;
} = {}) {
	const sent: { method: string; body: Record<string, unknown> }[] = [];
	const diagnostics: string[] = [];
	const replies = new Map<number, Reply>();
	let messageId = 0;
	const api: TelegramCall = async (method, body = {}) => {
		sent.push({ method, body });
		if (callbackFails && method === "answerCallbackQuery") throw new Error("Query timed out");
		if (photoFails && (method === "sendPhoto" || method === "editMessageMedia")) throw new Error("Invalid photo");
		if (!["sendMessage", "sendPhoto", "editMessageText", "editMessageMedia", "editMessageCaption"].includes(method)) return;
		const id = body.message_id as number ?? ++messageId;
		const media = body.media as { caption?: string; media?: string } | undefined;
		const keyboard = body.reply_markup as { inline_keyboard: Button[][] } | undefined;
		const chatId = body.chat_id as number;
		replies.set(chatId, {
			method, messageId: id, text: (body.text ?? body.caption ?? media?.caption) as string,
			banner: (body.photo ?? media?.media ?? (method === "editMessageCaption" ? replies.get(chatId)?.banner : undefined)) as string,
			buttons: keyboard?.inline_keyboard.flat() ?? [],
		});
		return { message_id: id };
	};
	const allowed = new Set([1, 2]);
	const handle = createBot(api, access ?? {
		allowed, admins: new Set([1]), approve: async id => { allowed.add(id); },
		revoke: async id => { allowed.delete(id); },
	}, () => request, { now, report: message => diagnostics.push(message) });
	let updateId = 0;
	const send = (text: string, id = 1, type = "private") =>
		handle({ update_id: ++updateId, message: { text, from: { id, first_name: "Ada" }, chat: { id, type } } });
	const last = (id = 1) => replies.get(id)!;
	const tap = (text: string, id = 1, reply = last(id)) => {
		const button = reply.buttons.find(button => button.text === text);
		if (!button?.callback_data) throw new Error(`Missing Telegram callback button ${text}`);
		return handle({ update_id: ++updateId, callback_query: { id: String(updateId), from: { id, first_name: "Ada" },
			message: { chat: { id, type: "private" }, message_id: reply.messageId }, data: button.callback_data } });
	};
	const buttons = (id = 1) => last(id).buttons.map(button => button.text);
	return { handle, send, tap, last, buttons, sent, diagnostics };
}

test("private access requests and welcome menus have the appropriate actions", async () => {
	const bot = chat();
	await bot.send("A movie", 3);
	await bot.send("/start", 1, "group");
	expect(bot.sent).toHaveLength(0);
	await bot.send("/start", 3);
	expect(bot.last(3).text).toContain("access request is pending");
	expect(bot.buttons(3)).toEqual([]);
	const start: Update = { update_id: 50, message: { text: "/start", from: { id: 2 }, chat: { id: 2, type: "private" } } };
	await bot.handle(start);
	await bot.handle(start);
	expect(bot.buttons(2)).toEqual(["Latest Movies", "Categories", "Search by title"]);
	expect(bot.sent.filter(call => call.body.chat_id === 2)).toHaveLength(1);
	await bot.send("/start");
	expect(bot.last().text).toContain("Welcome, Ada");
	expect(bot.buttons()).toContain("Manage users");
	const messageId = bot.last().messageId;
	await bot.tap("Search by title");
	expect(bot.last().method).toBe("editMessageText");
	expect(bot.last().messageId).toBe(messageId);
	await bot.tap("‹ Back");
	expect(bot.last().messageId).toBe(messageId);
	expect(bot.buttons()).toContain("Search by title");
});

test("Title search crosses a Fojik page boundary and Previous reuses fetched results", async () => {
	const requests: string[] = [];
	const firstUrl = "https://fojik.com/?s=Title+%26+Series";
	const secondUrl = "https://fojik.com/page/2/?s=Title+%26+Series";
	function searchPage(start: number, next = "") {
		const entries = Array.from({ length: 30 }, (_, index) => {
			const number = start + index;
			return `<div class="result-item"><div class="details"><div class="title">
				<a href="/movie/title-${number}/">Title ${number}</a>
			</div></div></div>`;
		}).join("");
		return `<div class="content"><div class="search-page">${entries}</div>
			${next ? `<div class="pagination"><a href="${next}">Next</a></div>` : ""}
		</div>`;
	}
	const pages = new Map([[firstUrl, searchPage(1, secondUrl)], [secondUrl, searchPage(31)]]);
	const bot = chat(async url => {
		requests.push(url);
		const body = pages.get(url);
		return { status: body ? 200 : 404, url, body: body ?? "" };
	});
	await bot.send("Title & Series");
	const first = bot.last();
	expect(requests).toEqual([firstUrl]);
	await bot.tap("Next ›");
	await bot.tap("Next ›");
	const third = bot.buttons();
	await bot.tap("Next ›");
	expect(bot.last().messageId).toBe(first.messageId);
	expect(requests).toEqual([firstUrl, secondUrl]);
	expect(bot.buttons().slice(0, 8)).toEqual(Array.from({ length: 8 }, (_, index) => `Title ${25 + index}`));
	await bot.tap("‹ Previous");
	expect(bot.buttons()).toEqual(third);
	expect(requests).toHaveLength(2);
});

test("Title search keeps the release year visible on a long label", async () => {
	const bot = chat(async url => ({
		url, status: 200,
		body: `<div class="content"><div class="search-page"><div class="result-item"><div class="details">
			<div class="title"><a href="/movie/example/">A long title ${"with many words ".repeat(6)}</a></div>
			<div class="meta"><span class="year">1998</span></div>
		</div></div></div></div>`,
	}));
	await bot.send("A long title");
	expect(bot.buttons()[0]).toMatch(/… \(1998\)$/);
});

test("Title search shows cached results when the next Fojik page fails and can retry", async () => {
	let attempts = 0;
	const bot = chat(async url => {
		const second = new URL(url).pathname === "/page/2/";
		if (second && ++attempts === 1) return { url, status: 503, body: "" };
		const results = Array.from({ length: second ? 1 : 10 }, (_, index) => {
			const n = second ? 11 : index + 1;
			return `<div class="result-item"><div class="details"><div class="title">
				<a href="/movie/item-${n}/">Title ${n}</a></div></div></div>`;
		}).join("");
		const pager = second ? "" : '<div class="pagination"><a href="/page/2/?s=Title">Next</a></div>';
		return { url, status: 200, body: `<div class="content"><div class="search-page">${results}</div>${pager}</div>` };
	});
	await bot.send("Title");
	await bot.tap("Next ›");
	expect(bot.buttons().slice(0, 2)).toEqual(["Title 9", "Title 10"]);
	expect(bot.last().text).toContain("Could not load more results");
	await bot.tap("Retry");
	expect(bot.buttons().slice(0, 3)).toEqual(["Title 9", "Title 10", "Title 11"]);
	expect(bot.buttons()).not.toContain("Next ›");
});

test("catalog screens keep Fojik order and exclude unrelated cards, widgets and thumbnails", async () => {
	const range = (start: number, size: number) => Array.from({ length: size }, (_, index) => start + index);
	const cards = (prefix: string, indexes: number[]) => indexes.map(n =>
		`<article><div class="data"><h3><a href="/movie/${prefix}-${n}/">${prefix} ${n}</a></h3></div></article>`).join("");
	const groups = range(1, 25).map(n => `<li><a href="/genre/group-${n}/">Category ${n}</a></li>`).join("");
	const search = range(1, 21).map(n =>
		`<div class="result-item"><article><a href="/movie/thumb-${n}/"><img alt="Thumbnail"></a>
			<div class="details"><div class="title"><a href="/movie/search-${n}/">Search ${n}</a></div></div></article></div>`).join("");
	const home = `<div class="items">${cards("Latest", [0])}</div><div id="movload"></div>
		<div class="items">${cards("Latest", range(1, 45))}</div>
		<aside><h2 class="widget-title">Other</h2><ul class="widget_categories"><li><a href="/genre/sidebar/">Category 0</a></li></ul></aside>
		<aside><h2 class="widget-title">Categories</h2><ul class="widget_categories">${groups}</ul></aside>`;
	const category = (second: boolean) => `<div class="content"><div class="items">
		${cards("Collection", second ? range(31, 3) : range(1, 30))}</div>
		${second ? "" : '<div class="pagination"><a href="/genre/group-1/page/2/">Next</a></div>'}</div>`;
	const bot = chat(async url => {
		const target = new URL(url);
		const body = target.searchParams.has("s") ? `<div class="search-page">${search}</div>`
			: target.pathname === "/" ? home : category(target.pathname.includes("/page/2/"));
		return { url, status: 200, body };
	});
	async function collect() {
		const found: string[] = [];
		for (;;) {
			found.push(...bot.buttons().filter(button => !/^(‹|Next ›$)/.test(button)));
			if (!bot.buttons().includes("Next ›")) return found;
			await bot.tap("Next ›");
		}
	}
	await bot.send("/start");
	await bot.tap("Latest Movies");
	expect(await collect()).toEqual(range(1, 45).map(n => "Latest " + n));
	await bot.tap("‹ Back");
	await bot.tap("Categories");
	expect(await collect()).toEqual(range(1, 25).map(n => "Category " + n));
	await bot.tap("‹ Back");
	await bot.tap("Categories");
	await bot.tap("Category 1");
	expect(await collect()).toEqual(range(1, 33).map(n => "Collection " + n));
	await bot.send("Film");
	expect(await collect()).toEqual(range(1, 21).map(n => "Search " + n));
});

test("expired, replaced and cross-user menu buttons cannot fetch Fojik", async () => {
	let time = 0;
	let requests = 0;
	const bot = chat(async () => {
		requests++;
		throw new Error("Unexpected Fojik request");
	}, { now: () => time });
	await bot.send("/start");
	const welcome = bot.last();
	await bot.tap("Latest Movies", 2, welcome);
	expect(bot.sent.at(-1)?.body.text).toContain("expired");
	await bot.tap("Search by title");
	await bot.tap("Categories", 1, welcome);
	expect(bot.sent.at(-1)?.body.text).toContain("expired");
	time = 600_000;
	await bot.tap("‹ Back");
	expect(bot.sent.at(-1)?.body.text).toContain("expired");
	expect(requests).toBe(0);
});

async function movieRequest(downloadUrl = "https://files.example/season-2", series = true) {
	const handler = await Bun.file(new URL("../fixtures/download-handler.js", import.meta.url)).text();
	const card = '<article><div class="data"><h3><a href="/movie/example/">A Series</a></h3><span>2026</span></div></article>';
	const responses = new Map([
		["/", `<div id="movload"></div><div class="items">${card}</div>
			<aside><h2 class="widget-title">Categories</h2><ul class="widget_categories"><li><a href="/genre/drama/">Drama</a></li></ul></aside>`],
		["/genre/drama/", `<div class="content"><div class="items">${card}</div></div>`],
		["/movie/example/", `<meta property="og:image" content="/wp-content/banner.jpg">
			<div class="sheader"><h1>${series ? "A Series" : "Pilot Film"}</h1></div>
			<div id="download"><table><tbody><tr><td><form action="/first"></form></td></tr></tbody></table></div>`],
		["/first", '<form action="/second"></form>'],
		["/second", '<form id="verifying-source" action="/third"></form>'],
		["/third", `<script>${handler}</script>`],
		["/new/l/api/m", "https://fojik.com/qualities"],
		["/qualities", series ? `<div class="entry-content">
			<blockquote>Season 1</blockquote><p><strong>720p</strong> <a href="/one">Mirror</a></p>
			<blockquote>Season 2</blockquote><p><strong>720p</strong> <a href="/two">Mirror</a></p>
		</div>` : '<div class="entry-content"><p><strong>1080p</strong> <a href="/two">Mirror</a></p></div>'],
		["/two", `<a class="btn" href="${downloadUrl}">R2 Download</a>`],
	]);
	const request: DownloadRequest = async url => {
		const body = responses.get(new URL(url).pathname);
		return { url, status: body ? 200 : 404, body: body ?? "" };
	};
	return request;
}

test("Title search finds a movie and opens the link for its selected quality", async () => {
	const request = await movieRequest("https://files.example/movie", false);
	const bot = chat(async (...args) => {
		if (new URL(args[0]).searchParams.get("s") === "Pilot Film") {
			return { url: args[0], status: 200, body: `<div class="search-page"><div class="result-item">
				<div class="details"><div class="title"><a href="/movie/example/">Pilot Film</a></div></div></div></div>` };
		}
		return request(...args);
	});
	await bot.send("Pilot Film");
	await bot.tap("Pilot Film");
	await bot.tap("1080p");
	expect(bot.last().buttons).toContainEqual({ text: "Download 1", url: "https://files.example/movie" });
});

test("a movie selection uploads its poster as a photo when Telegram cannot load image URLs", async () => {
	const fixture = await movieRequest();
	const mediaRequests: string[] = [];
	const uploaded: string[] = [];
	let buttons: Button[] = [];
	const call = createTelegramCall("test-token", async (url, init) => {
		const destination = new URL(url);
		if (destination.hostname === "fojik.com") {
			mediaRequests.push(destination.pathname + destination.search);
			return new Response("poster bytes", { headers: { "content-type": "image/jpeg" } });
		}
		const method = destination.pathname.split("/").at(-1);
		const form = init?.body instanceof FormData ? init.body : undefined;
		const body = form ? Object.fromEntries(form) : JSON.parse(String(init?.body));
		if (method === "editMessageMedia" || method === "sendPhoto") {
			const media = method === "editMessageMedia" && form ? JSON.parse(String(body.media)) : undefined;
			const file = media ? body[media.media.replace("attach://", "")] : body.photo;
			if (!(file instanceof File)) return Response.json({ ok: false, error_code: 400 });
			uploaded.push(await file.text());
		}
		const keyboard = form && body.reply_markup ? JSON.parse(String(body.reply_markup)) : body.reply_markup;
		if (keyboard) buttons = keyboard.inline_keyboard.flat();
		return Response.json({ ok: true, result: { message_id: 1 } });
	});
	const allowed = new Set([1]);
	const handle = createBot(call, { allowed, admins: new Set(), approve: async () => {}, revoke: async () => {} }, () => async (...args) => {
		const page = await fixture(...args);
		if (new URL(page.url).pathname === "/movie/example/") {
			page.body += '<div class="sheader"><div class="poster"><img src="/wp-content/poster-185x278.jpg?tag=keep-120x80.jpg"></div></div>';
		}
		return page;
	});
	const chat = { id: 1, type: "private" };
	const from = { id: 1 };
	await handle({ update_id: 1, message: { chat, from, text: "/start" } });
	const tap = (label: string, update_id: number) => handle({
		update_id,
		callback_query: {
			id: String(update_id), from, message: { chat, message_id: 1 },
			data: buttons.find(button => button.text === label)?.callback_data,
		},
	});
	await tap("Latest Movies", 2);
	await tap("A Series (2026)", 3);
	expect(uploaded).toEqual(["poster bytes"]);
	expect(mediaRequests).toEqual(["/wp-content/poster.jpg?tag=keep-120x80.jpg"]);
	expect(buttons.map(button => button.text)).toContain("Season 1");
	await tap("Season 1", 4);
	expect(mediaRequests).toHaveLength(1);
	await handle({ update_id: 5, message: { chat, from, text: "https://fojik.com/movie/example/" } });
	expect(uploaded).toEqual(["poster bytes", "poster bytes"]);
});

test("a Category opens a movie banner, grouped downloads and link buttons with Back navigation", async () => {
	const request = await movieRequest();
	const requests: string[] = [];
	const bot = chat(async (...args) => {
		requests.push(args[0]);
		return request(...args);
	});
	await bot.send("/start");
	await bot.tap("Latest Movies");
	expect(bot.buttons()).toContain("A Series (2026)");
	await bot.tap("‹ Back");
	await bot.tap("Categories");
	await bot.tap("Drama");
	const category = bot.last();
	await bot.tap("A Series (2026)");
	expect(bot.last()).toMatchObject({ method: "editMessageMedia", messageId: category.messageId, banner: "https://fojik.com/wp-content/banner.jpg" });
	expect(bot.buttons()).toContain("Season 1");
	await bot.tap("Season 2");
	expect(bot.last()).toMatchObject({ method: "editMessageCaption", messageId: category.messageId });
	await bot.tap("720p");
	expect(bot.last().text).not.toContain("https://files.example/");
	expect(bot.last().buttons).toContainEqual({ text: "Download 1", url: "https://files.example/season-2" });
	expect(bot.last().buttons).toContainEqual({ text: "Copy link", copy_text: { text: "https://files.example/season-2" } });
	await bot.tap("‹ Back");
	expect(bot.buttons()).toContain("720p");
	await bot.tap("‹ Back");
	await bot.tap("‹ Back");
	expect(bot.last()).toMatchObject({ method: "sendMessage", text: category.text });
	expect(bot.last().messageId).not.toBe(category.messageId);
	expect(bot.sent.at(-1)).toMatchObject({ method: "deleteMessage", body: { message_id: category.messageId } });
	expect(requests.filter(url => url.endsWith("/movie/example/"))).toHaveLength(1);
	expect(requests.filter(url => url.endsWith("/genre/drama/"))).toHaveLength(1);
});

test("a pasted movie link shows the banner and falls back to a working menu if Telegram rejects the photo", async () => {
	const request = await movieRequest();
	const bot = chat(request);
	await bot.send("https://fojik.com/movie/example/");
	expect(bot.last()).toMatchObject({ method: "sendPhoto", banner: "https://fojik.com/wp-content/banner.jpg", text: "A Series" });

	const fallback = chat(request, { photoFails: true });
	await fallback.send("https://fojik.com/movie/example/");
	expect(fallback.last().method).toBe("sendMessage");
	await fallback.tap("Season 1");
	await fallback.tap("720p");
	expect(fallback.last().text).toContain("Use this link manually");
	expect(fallback.last().buttons).toContainEqual({ text: "Open link", url: "https://fojik.com/one" });
	expect(fallback.sent.filter(call => call.method === "sendPhoto")).toHaveLength(1);
});

test("a movie still shows its banner and offers Retry when the download listing fails", async () => {
	const request = await movieRequest();
	let tries = 0;
	const bot = chat(async (...args) => {
		if (new URL(args[0]).pathname === "/qualities" && tries++ === 0) {
			return { status: 503, url: args[0], body: "" };
		}
		return request(...args);
	});
	await bot.send("https://fojik.com/movie/example/");
	expect(bot.last().banner).toBe("https://fojik.com/wp-content/banner.jpg");
	expect(bot.last().text).toContain("Could not find download qualities automatically");
	expect(bot.last().buttons).toContainEqual({ text: "Open quality page", url: "https://fojik.com/qualities" });
	expect(bot.diagnostics).toContain("Download listing: HTTP 503");
	await bot.tap("Retry");
	expect(bot.last().method).toBe("editMessageCaption");
	expect(bot.buttons()).toContain("Season 1");
});

test("resolver diagnostics keep the failed step and omit transport error details", async () => {
	const bot = chat(async () => { throw new Error("request with private query parameters"); });
	await bot.send("https://fojik.com/movie/example/");
	expect(bot.diagnostics).toEqual(["Movie page: request failed"]);
	expect(bot.last().text).toContain("Could not load the downloads");
});

test("a slow selection gets a loading acknowledgement and works if the acknowledgement fails", async () => {
	const bot = chat(await movieRequest(), { callbackFails: true });
	await bot.send("/start");
	await bot.tap("Latest Movies");
	await bot.tap("A Series (2026)");
	expect(bot.sent.findLast(call => call.method === "answerCallbackQuery")?.body.text)
		.toBe("Loading downloads…");
	expect(bot.buttons()).toContain("Season 2");
	await bot.tap("Season 2");
	await bot.tap("720p");
	expect(bot.sent.findLast(call => call.method === "answerCallbackQuery")?.body.text)
		.toBe("Finding download links…");
	expect(bot.buttons()).toContain("Download 1");
});

test("the Copy link button shows the full URL when it exceeds Telegram's clipboard button limit", async () => {
	const url = `https://files.example/season-2?sig=${"a".repeat(256)}`;
	const bot = chat(await movieRequest(url));
	await bot.send("https://fojik.com/movie/example/");
	await bot.tap("Season 2");
	await bot.tap("720p");
	await bot.tap("Copy link");
	expect(bot.last().text).toBe(url);
	expect(bot.sent.findLast(call => call.method === "sendMessage")?.body.entities).toEqual([{ type: "pre", offset: 0, length: url.length }]);
	await bot.tap("‹ Back");
	expect(bot.last().buttons).toContainEqual({ text: "Download 1", url });
});

test("an administrator can add an ID or validate a pending visitor and both grants survive a restart", async () => {
	const directory = await mkdtemp(join(tmpdir(), "fojik-telegram-"));
	try {
		const path = join(directory, "users.json");
		const admins = new Set([1]);
		const access = await loadUserAccess(path, [1, 2], admins);
		const bot = chat(unexpectedRequest, { access });
		await bot.send("/start", 3);
		await bot.send("/start");
		await bot.tap("Manage users");
		await bot.tap("Add user");
		const promptId = bot.last().messageId;
		await bot.send("not an ID");
		expect(bot.last()).toMatchObject({ messageId: promptId, text: "Enter a valid numeric Telegram user ID." });
		await bot.send("4");
		expect(bot.last().text).toContain("ID 4");
		expect(access.allowed.has(4)).toBe(false);
		await bot.tap("Approve access", 2, bot.last());
		expect(access.allowed.has(4)).toBe(false);
		await bot.tap("Approve access");
		expect(access.allowed.has(4)).toBe(true);
		await bot.tap("‹ Back");
		await bot.tap("Validate user");
		await bot.tap("User 3");
		expect(bot.last().text).toContain("Ada · ID 3");
		await bot.tap("Approve access");
		await bot.send("/start", 3);
		expect(bot.buttons(3)).toContain("Latest Movies");
		expect(bot.buttons(3)).not.toContain("Manage users");

		const restarted = await loadUserAccess(path, [1, 2], admins);
		expect([...restarted.allowed]).toEqual([1, 2, 4, 3]);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("an administrator can revoke a configured user and a saved grant, including after restart", async () => {
	const directory = await mkdtemp(join(tmpdir(), "fojik-telegram-"));
	try {
		const path = join(directory, "users.json");
		const admins = new Set([1]);
		await Bun.write(path, "[3]");
		const access = await loadUserAccess(path, [1, 2], admins);
		const bot = chat(unexpectedRequest, { access });
		await bot.send("/start", 2);
		const oldMenu = bot.last(2);
		await bot.send("/start");
		await bot.tap("Manage users");
		await bot.tap("Approved users");
		await bot.tap("User 1 · Admin");
		expect(bot.buttons()).not.toContain("Revoke access");
		await bot.tap("‹ Back");
		for (const id of [2, 3]) {
			await bot.tap("User " + id);
			expect(access.allowed.has(id)).toBe(true);
			await bot.tap("Revoke access");
			expect(access.allowed.has(id)).toBe(false);
			await bot.tap("‹ Back");
			expect(bot.buttons()).not.toContain("User " + id);
		}
		await bot.tap("Latest Movies", 2, oldMenu);
		expect(bot.sent.at(-1)?.body.text).toContain("no longer available");
		const restarted = await loadUserAccess(path, [1, 2], admins);
		expect([...restarted.allowed]).toEqual([1]);
		await Promise.all([restarted.approve(2), restarted.approve(4)]);
		expect([...(await loadUserAccess(path, [1, 2], admins)).allowed]).toEqual([1, 2, 4]);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("empty results and Fojik HTTP failures get different replies", async () => {
	const bot = chat(async url => ({
		url, body: '<div class="content csearch"><div class="search-page"></div></div>',
		status: new URL(url).searchParams.get("s") === "failure" ? 503 : 200,
	}));
	await bot.send("empty");
	expect(bot.last().text).toContain("No matching entries");
	expect(bot.buttons()).toContain("‹ Back");
	await bot.send("failure");
	expect(bot.last().text).toContain("Please try again");
});
