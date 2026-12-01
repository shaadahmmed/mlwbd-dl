import { expect, test } from "bun:test";
import { createBot, type TelegramCall, type Update } from "./bot";
import type { DownloadRequest } from "../download-resolution";

function chat(request: DownloadRequest, now = Date.now) {
	type Reply = { text: string; reply_markup: { inline_keyboard: { text: string; callback_data: string }[][] } };
	const sent: { method: string; body: Record<string, unknown> }[] = [];
	const api: TelegramCall = async (method, body = {}) => { sent.push({ method, body }); };
	const handle = createBot(api, new Set([1, 2]), () => request, now);
	let updateId = 0;
	const send = (text: string, id = 1, type = "private") =>
		handle({ update_id: ++updateId, message: { text, from: { id }, chat: { id, type } } });
	const tap = (text: string, id = 1) => {
		const button = last().reply_markup.inline_keyboard.flat().find(button => button.text === text);
		if (!button) throw new Error(`Missing Telegram button ${text}`);
		return handle({ update_id: ++updateId, callback_query: { id: String(updateId), from: { id },
			message: { chat: { id, type: "private" } }, data: button.callback_data } });
	};
	const last = () => sent.findLast(call => call.method === "sendMessage")!.body as Reply;
	const buttons = () => last().reply_markup.inline_keyboard.flat().map(button => button.text);
	return { handle, send, tap, last, buttons, sent };
}

test("only approved private chats get the start menu and replaying an update sends one reply", async () => {
	const bot = chat(async () => { throw new Error("Unexpected Fojik request"); });
	await bot.send("/start", 3);
	await bot.send("/start", 1, "group");
	expect(bot.sent).toHaveLength(0);
	const start: Update = { update_id: 50, message: { text: "/start", from: { id: 1 }, chat: { id: 1, type: "private" } } };
	await bot.handle(start);
	await bot.handle(start);
	expect(bot.buttons()).toEqual(["Latest Movies", "Categories"]);
	expect(bot.sent).toHaveLength(1);
});

test("Title search crosses a Fojik page boundary and Previous reuses fetched results", async () => {
	const requests: string[] = [];
	const pages = await Promise.all([1, 2].map(page => Bun.file(new URL(`../examples/search-paged-${page}.html`, import.meta.url)).text()));
	const bot = chat(async url => {
		requests.push(url);
		const body = pages[requests.length - 1]!;
		return { status: 200, url, body: body.replaceAll("?s=t", "?s=Title+%26+Series") };
	});
	await bot.send("Title & Series");
	expect(requests).toEqual(["https://fojik.com/?s=Title+%26+Series"]);
	await bot.tap("Next");
	await bot.tap("Next");
	const third = bot.last().text;
	await bot.tap("Next");
	expect(requests).toEqual(["https://fojik.com/?s=Title+%26+Series", "https://fojik.com/page/2/?s=Title+%26+Series"]);
	expect(bot.buttons().filter(label => label !== "Previous" && label !== "Next")).toHaveLength(8);
	await bot.tap("Previous");
	expect(bot.last().text).toBe(third);
	expect(requests).toHaveLength(2);
});

test("expired and cross-user menu buttons cannot fetch Fojik", async () => {
	let time = 0;
	let requests = 0;
	const bot = chat(async () => {
		requests++;
		throw new Error("Unexpected Fojik request");
	}, () => time);
	await bot.send("/start");
	await bot.tap("Latest Movies", 2);
	expect(bot.sent.at(-1)?.body.text).toContain("expired");
	time = 600_000;
	await bot.tap("Categories");
	expect(bot.sent.at(-1)?.body.text).toContain("expired");
	expect(requests).toBe(0);
});

test("a Category or a pasted Movie page URL opens grouped downloads and resolves the chosen item", async () => {
	const handler = await Bun.file(new URL("../fixtures/download-handler.js", import.meta.url)).text();
	const card = '<article><div class="data"><h3><a href="/movie/example/">A Series</a></h3><span>2026</span></div></article>';
	const responses = new Map([
		["/", `<div id="movload"></div><div class="items">${card}</div>
			<aside><h2 class="widget-title">Categories</h2><ul class="widget_categories"><li><a href="/genre/drama/">Drama</a></li></ul></aside>`],
		["/genre/drama/", `<div class="content"><div class="items">${card}</div></div>`],
		["/movie/example/", '<div id="download"><table><tbody><tr><td><form action="/first"></form></td></tr></tbody></table></div>'],
		["/first", '<form action="/second"></form>'],
		["/second", '<form id="verifying-source" action="/third"></form>'],
		["/third", `<script>${handler}</script>`],
		["/new/l/api/m", "https://fojik.com/qualities"],
		["/qualities", `<div class="entry-content">
			<blockquote>Season 1</blockquote><p><strong>720p</strong> <a href="/one">Mirror</a></p>
			<blockquote>Season 2</blockquote><p><strong>720p</strong> <a href="/two">Mirror</a></p>
		</div>`],
		["/two", '<a class="btn" href="https://files.example/season-2">R2 Download</a>'],
	]);
	const bot = chat(async url => {
		const body = responses.get(new URL(url).pathname);
		return { url, status: body ? 200 : 404, body: body ?? "" };
	});
	await bot.send("/start");
	await bot.tap("Latest Movies");
	expect(bot.last().text).toContain("A Series (2026)");
	await bot.send("/start");
	await bot.tap("Categories");
	expect(bot.last().text).toContain("Drama");
	await bot.tap("1");
	expect(bot.last().text).toContain("A Series (2026)");
	await bot.tap("1");
	expect(bot.last().text).toContain("Season 1");
	expect(bot.last().text).toContain("Season 2");
	await bot.tap("2");
	expect(bot.last().text).toContain("720p");
	await bot.tap("1");
	expect(bot.last().text).toContain("https://files.example/season-2");
	await bot.send("https://fojik.com/movie/example/");
	expect(bot.last().text).toContain("Season 2");
	await bot.tap("1");
	await bot.tap("1");
	expect(bot.last().text).toContain("Use this link manually");
	expect(bot.last().text).toContain("https://fojik.com/one");
});

test("empty results and Fojik HTTP failures get different replies", async () => {
	const bot = chat(async url => ({
		url, body: '<div class="content csearch"><div class="search-page"></div></div>',
		status: new URL(url).searchParams.get("s") === "failure" ? 503 : 200,
	}));
	await bot.send("empty");
	expect(bot.last().text).toContain("No matching entries");
	await bot.send("failure");
	expect(bot.last().text).toContain("Please try again");
});
