import { load } from "cheerio";
import { readAnchorUrl } from "./download-listing";
import { isFojikUrl, parseMovieUrl } from "./download-origins";
import type { DownloadRequest } from "./download-resolution";

export type CatalogEntry = { label: string; url: string; poster?: string; year?: string };
type CatalogKind = "latest" | "categories" | "category" | "search";
const home = "https://fojik.com/";

export class CatalogError extends Error {
	constructor(reason: string) {
		super("Fojik catalog: " + reason);
	}
}

function readPosterUrl(href: string | undefined, base: string) {
	const url = readAnchorUrl(href, base);
	if (!url) return;
	url.pathname = url.pathname.replace(/-\d+x\d+(?=\.[a-z0-9]+$)/i, "");
	return url.href;
}

export function searchUrl(query: string) {
	const url = new URL(home);
	url.searchParams.set("s", query);
	return url.href;
}

export function readMovieDetails(html: string, url: string) {
	if (!parseMovieUrl(url)) return;
	const $ = load(html);
	const title = $(".sheader h1, #single h1, main h1").first().text().replace(/\s+/g, " ").trim()
		|| $('meta[property="og:title"]').first().attr("content")?.trim();
	const poster = $(".sheader .poster img").first();
	const images = [
		poster.attr("data-src"),
		poster.attr("src"),
		$('meta[property="og:image:secure_url"]').first().attr("content"),
		$('meta[property="og:image"]').first().attr("content"),
	];
	const banner = images.map(image => readPosterUrl(image, url)).find(Boolean);
	return { title, banner };
}

export async function readCatalog(request: DownloadRequest, kind: CatalogKind, url = home) {
	const page = await request(url, "GET");
	if (page.status < 200 || page.status >= 300) throw new CatalogError("HTTP " + page.status);
	return parseCatalog(page.body, kind, page.url);
}

export function parseCatalog(html: string, kind: CatalogKind, url: string) {
	const source = URL.parse(url);
	if (!source || !isFojikUrl(source)) throw new CatalogError("unexpected response origin");

	const $ = load(html);
	const entries: CatalogEntry[] = [];
	const seen = new Set<string>();
	const selectors = {
		latest: "#movload + .items article .data h3 a[href]",
		categories: ".widget_categories a[href]",
		category: ".content > .items article .data h3 a[href]",
		search: ".search-page .result-item .details .title a[href]",
	};
	const scope = kind === "categories"
		? $("h2.widget-title").filter((_, heading) => $(heading).text().trim() === "Categories")
			.closest("aside").find(selectors.categories)
		: $(selectors[kind]);
	const anchors = kind === "categories" && !scope.length ? $("nav a[href]") : scope;

	for (const anchor of anchors) {
		const node = $(anchor);
		const href = URL.parse(node.attr("href")!, source);
		if (!href || !isFojikUrl(href)) continue;
		href.hash = "";
		if (kind === "categories" ? !/^\/genre\/[^/]+\/?$/.test(href.pathname) : !parseMovieUrl(href.href)) continue;
		if (seen.has(href.href)) continue;
		const title = node.text().replace(/\s+/g, " ").trim();
		if (!title) continue;
		const date = kind === "search"
			? node.closest(".details").find(".meta .year").first().text()
			: node.closest(".data").children("span").first().text();
		const year = /\b(?:18|19|20)\d{2}\b/.exec(date)?.[0];
		const image = node.closest("article").find(".poster img, .thumbnail img").first();
		const poster = readPosterUrl(image.attr("data-src") || image.attr("src"), source.href);
		entries.push({ label: title, url: href.href, poster, year });
		seen.add(href.href);
	}

	let next: string | undefined;
	if (kind === "category" || kind === "search") {
		const base = source.pathname.replace(/\/page\/\d+\/?$/, "/").replace(/\/?$/, "/");
		const n = Number(/\/page\/(\d+)\/?$/.exec(source.pathname)?.[1] ?? 1);
		for (const anchor of $(".content > .pagination a[href], .content > .resppages a[href]")) {
			const target = URL.parse($(anchor).attr("href")!, source);
			if (!target || !isFojikUrl(target) || target.pathname !== `${base}page/${n + 1}/`
				|| target.searchParams.get("s") !== source.searchParams.get("s")) continue;
			target.hash = "";
			next = target.href;
			break;
		}
	}
	return { entries, next };
}
