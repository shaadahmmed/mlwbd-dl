import { load } from "cheerio";
import { isDownloadUrl, parseMovieUrl } from "./download-origins";

export type DownloadRequest = (
	url: string,
	method: "GET" | "POST",
	body?: string,
) => Promise<{ status: number; url: string; body: string }>;

type DownloadResponse = Awaited<ReturnType<DownloadRequest>>;

// shortcut: Supports the observed rotated string table. Extend if the handler format changes.
const downloadHandler = new RegExp(
	String.raw`\burl\s*:\s*atob\(\s*(?<lookup>_0x[\da-f]+)\(\s*(?<path>0x[\da-f]+)\s*\)\s*\)\s*,` +
		String.raw`\s*type\s*:\s*\k<lookup>\(\s*(?<method>0x[\da-f]+)\s*\)\s*,` +
		String.raw`\s*data\s*:\s*\{\s*s\s*:\s*sss\s*,\s*v\s*:\s*\k<lookup>\(\s*(?<version>0x[\da-f]+)\s*\)\s*\}`,
	"i",
);

export async function resolveDownload(movieUrl: string, request: DownloadRequest): Promise<string> {
	const url = parseMovieUrl(movieUrl);
	if (!url) throw new Error("Movie page: unsupported Fojik movie URL");

	const movie = await readPage(request, "Movie page", url.href, "GET");
	const option = await submitForm(
		request,
		movie,
		"Download option",
		"div#download tbody:first tr:first form",
		"input[type=hidden i][name]",
	);
	const next = await submitForm(request, option, "Intermediate form", "form");
	const download = await submitForm(request, next, "Verification form", "form#verifying-soruce");

	const [endpoint, body] = readDownloadHandler(download);
	const response = await send(request, "Download endpoint", endpoint, "POST", body);
	return response.body;
}

async function send(request: DownloadRequest, step: string, ...args: Parameters<DownloadRequest>) {
	const url = URL.parse(args[0]);
	if (!url || !isDownloadUrl(url)) throw new Error(`${step}: unsupported request URL`);

	try {
		return await request(...args);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		throw new Error(`${step}: ${message}`, { cause: error });
	}
}

async function readPage(request: DownloadRequest, step: string, ...args: Parameters<DownloadRequest>) {
	const response = await send(request, step, ...args);
	if (response.status < 200 || response.status >= 300) {
		throw new Error(`${step}: HTTP ${response.status}`);
	}
	const url = URL.parse(response.url);
	if (!url || !isDownloadUrl(url)) throw new Error(`${step}: unsupported response URL`);
	return response;
}

function submitForm(
	request: DownloadRequest,
	page: DownloadResponse,
	step: string,
	selector: string,
	inputs = "input[name]",
) {
	const $ = load(page.body);
	const form = $(selector).first();
	if (!form.length) throw new Error(`${step}: form was not found`);

	const url = URL.parse(form.attr("action")?.trim() || page.url, page.url);
	if (!url) throw new Error(`${step}: invalid form action`);
	url.hash = "";
	const method = (form.attr("method") || "get").trim().toUpperCase();
	const data = new URLSearchParams();
	for (const input of form.find(inputs)) {
		const name = $(input).attr("name");
		if (name) data.append(name, $(input).attr("value") ?? "");
	}

	if (method === "GET") {
		url.search = data.toString();
		return readPage(request, step, url.href, "GET");
	}
	if (method === "POST") return readPage(request, step, url.href, "POST", data.toString());
	throw new Error(`${step}: unsupported form method`);
}

function readDownloadHandler(page: DownloadResponse): [url: string, body: string] {
	const $ = load(page.body);
	const scripts = $("script").map((_, script) => $(script).text()).get();
	const token = scripts.join("\n").match(/\b(?:var|const|let)\s+sss\s*=\s*(?:"([^"\\\r\n]*)"|'([^'\\\r\n]*)')/);
	const session = token?.[1] ?? token?.[2];

	if (session !== undefined) {
		const pageUrl = new URL(page.url);
		for (const script of scripts) {
			const target = readDownloadTarget(script, pageUrl);
			if (target) {
				return [target.url, new URLSearchParams({ s: session, v: target.version }).toString()];
			}
		}
	}

	throw new Error("Download page: download script was not recognized");
}

function readDownloadTarget(script: string, pageUrl: URL) {
	const handler = script.match(downloadHandler)?.groups;
	if (!handler) return;

	for (const [, contents] of script.matchAll(/\b_0x[\da-f]+\s*=\s*\[([^\]]*)\]/gi)) {
		const strings = Array.from(
			contents!.matchAll(/"([^"\\\r\n]*)"|'([^'\\\r\n]*)'/g),
			(match) => match[1] ?? match[2]!,
		);
		const postIndex = strings.indexOf("POST");
		if (postIndex < 0 || postIndex !== strings.lastIndexOf("POST")) continue;

		// The handler's POST lookup identifies a known slot in the rotated string table.
		const lookup = (index: string | undefined) => {
			const offset = Number(index) - Number(handler.method);
			if (Math.abs(offset) >= strings.length) return;
			return strings[(postIndex + offset + strings.length) % strings.length];
		};
		const encodedPath = lookup(handler.path);
		const version = lookup(handler.version);
		if (!encodedPath || version === undefined) continue;

		let path: string;
		try {
			path = atob(encodedPath);
		} catch {
			continue;
		}
		const url = URL.parse(path, pageUrl);
		if (!path.startsWith("/") || url?.origin !== pageUrl.origin) continue;
		url.hash = "";
		return { url: url.href, version };
	}
}
