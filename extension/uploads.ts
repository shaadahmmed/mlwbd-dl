import { load } from "cheerio/slim";
import { parseMovieUrl } from "../download-origins";
import { latestTitleLimit, profileUrl, uploadsByTitle, type Upload } from "./upload-history";

function addedTime(text: string, now: number) {
	if (/^just now$/i.test(text)) return now;
	const age = /^(\d+)\s*(sec(?:ond)?|min(?:ute)?|h(?:ou)?r|day|week)s?(?: ago)?$/i.exec(text);
	if (!age) return;
	const seconds = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };
	const unit = age[2]![0]!.toLowerCase() as keyof typeof seconds;
	return now - Number(age[1]) * seconds[unit] * 1000;
}

async function requestPage(url: string, signal: AbortSignal, body?: URLSearchParams) {
	const response = await fetch(url, {
		method: body ? "POST" : "GET",
		body,
		headers: body ? { "X-Requested-With": "XMLHttpRequest" } : undefined,
		credentials: "omit",
		cache: "no-store",
		redirect: "error",
		signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
	});
	if (!response.ok) throw new Error(`Fojik uploads returned HTTP ${response.status}`);
	return response.text();
}

export async function readUploads(since: number, signal: AbortSignal, fillLatest: boolean) {
	const profile = load(await requestPage(profileUrl, signal));
	const now = Date.now();
	const more = profile("#links .load_list_links_profile");
	const user = more.attr("data-user");
	let page = Number(more.attr("data-page"));
	let rows = profile("#links #item_links > tr");
	const uploads = new Map<number, Upload>();
	let oldest = Infinity;

	while (true) {
		const previousOldest = oldest;
		for (const row of rows) {
			const id = Number(profile(row).attr("id"));
			if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Invalid Fojik upload ID");
			oldest = Math.min(oldest, id);
			if (uploads.has(id)) continue;

			const cells = profile(row).children("td");
			const title = cells.eq(2).text().replace(/\s+/g, " ").trim();
			if (!title || cells.length < 7) throw new Error("Unrecognized Fojik upload");
			const href = cells.eq(2).find("a[href]").attr("href");
			const url = href && URL.parse(href, profileUrl);
			uploads.set(id, {
				id, title,
				quality: cells.eq(4).text().replace(/\s+/g, " ").trim(),
				language: cells.eq(5).text().trim(),
				movieUrl: url ? parseMovieUrl(url.href)?.href : undefined,
				addedAt: addedTime(cells.eq(6).text().trim(), now),
			});
		}
		if (oldest >= previousOldest) throw new Error("Missing or repeated Fojik uploads");
		if (!more.length) break;
		// A fifth title at the page boundary may have more qualities on the next page.
		const caughtUp = !since || oldest <= since;
		if (caughtUp && (!fillLatest || uploadsByTitle(uploads.values()).size > latestTitleLimit)) break;

		if (!user || !/^\d+$/.test(user) || !Number.isSafeInteger(page) || page < 1) {
			throw new Error("Unrecognized Fojik upload pagination");
		}
		const body = new URLSearchParams({ page: String(page++), user, action: "next_page_link_profile" });
		const next = await requestPage("https://fojik.com/wp-admin/admin-ajax.php", signal, body);
		rows = load(next)("tr");
	}
	return [...uploads.values()].sort((a, b) => a.id - b.id);
}
