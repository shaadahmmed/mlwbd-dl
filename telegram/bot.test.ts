import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadUserAccess, type UserAccess } from "./access";
import { createBot, type TelegramCall, type Update } from "./bot";
import { createTelegramCall } from "./local";
import type { DownloadRequest } from "../download-resolution";

type Button = { text: string; callback_data?: string; url?: string; copy_text?: { text: string } };
type Reply = { method: string; messageId: number; text: string; banner?: string; buttons: Button[] };
const unexpectedRequest: DownloadRequest = async () => { throw new Error("Unexpected Fojik request"); };

function chat(request = unexpectedRequest, { now = Date.now, photoFails = false, access }: {
	now?: () => number;
	photoFails?: boolean;
	access?: UserAccess;
} = {}) {
	const sent: { method: string; body: Record<string, unknown> }[] = [];
	const replies = new Map<number, Reply>();
	let messageId = 0;
	const api: TelegramCall = async (method, body = {}) => {
		sent.push({ method, body });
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
	}, () => request, now);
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
	return { handle, send, tap, last, buttons, sent };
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

async function movieRequest(downloadUrl = "https://files.example/season-2") {
	const handler = await Bun.file(new URL("../fixtures/download-handler.js", import.meta.url)).text();
	const card = '<article><div class="data"><h3><a href="/movie/example/">A Series</a></h3><span>2026</span></div></article>';
	const responses = new Map([
		["/", `<div id="movload"></div><div class="items">${card}</div>
			<aside><h2 class="widget-title">Categories</h2><ul class="widget_categories"><li><a href="/genre/drama/">Drama</a></li></ul></aside>`],
		["/genre/drama/", `<div class="content"><div class="items">${card}</div></div>`],
		["/movie/example/", `<meta property="og:image" content="/wp-content/banner.jpg">
			<div class="sheader"><h1>A Series</h1></div>
			<div id="download"><table><tbody><tr><td><form action="/first"></form></td></tr></tbody></table></div>`],
		["/first", '<form action="/second"></form>'],
		["/second", '<form id="verifying-source" action="/third"></form>'],
		["/third", `<script>${handler}</script>`],
		["/new/l/api/m", "https://fojik.com/qualities"],
		["/qualities", `<div class="entry-content">
			<blockquote>Season 1</blockquote><p><strong>720p</strong> <a href="/one">Mirror</a></p>
			<blockquote>Season 2</blockquote><p><strong>720p</strong> <a href="/two">Mirror</a></p>
		</div>`],
		["/two", `<a class="btn" href="${downloadUrl}">R2 Download</a>`],
	]);
	const request: DownloadRequest = async url => {
		const body = responses.get(new URL(url).pathname);
		return { url, status: body ? 200 : 404, body: body ?? "" };
	};
	return request;
}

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
	const handle = createBot(call, { allowed, admins: new Set(), approve: async () => {} }, () => async (...args) => {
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
	expect(bot.last().text).toContain("Could not load the downloads");
	await bot.tap("Retry");
	expect(bot.last().method).toBe("editMessageCaption");
	expect(bot.buttons()).toContain("Season 1");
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
