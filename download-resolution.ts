import { load } from "cheerio";
import { isDownloadUrl, parseMovieUrl } from "./download-origins";

export type DownloadRequest = (
	url: string,
	method: "GET" | "POST",
	body?: string,
) => Promise<{ status: number; url: string; body: string }>;

type DownloadResponse = Awaited<ReturnType<DownloadRequest>>;

// shortcut: Supports the observed click callback and rotated string table. Extend if the handler changes.
const downloadHandler =
	String.raw`\b(?<jquery>_0x[\da-f]+)\(\s*_0x[\da-f]+\(\s*0x[\da-f]+\s*\)\s*\)\s*\[\s*(?:"on"|'on')\s*\]\s*` +
	String.raw`\(\s*(?:"click"|'click')\s*,\s*\(\s*(?<event>_0x[\da-f]+)\s*\)\s*=>\s*\{\s*` +
	String.raw`var\s+(?<lookup>_0x[\da-f]+)\s*=\s*_0x[\da-f]+\s*;\s*` +
	String.raw`\k<event>\[\s*\k<lookup>\(\s*(?<preventDefault>0x[\da-f]+)\s*\)\s*\]\(\s*\)\s*,\s*` +
	String.raw`\k<jquery>\[\s*\k<lookup>\(\s*(?<ajax>0x[\da-f]+)\s*\)\s*\]\(\s*\{\s*` +
	String.raw`url\s*:\s*atob\(\s*\k<lookup>\(\s*(?<path>0x[\da-f]+)\s*\)\s*\)\s*,\s*` +
	String.raw`type\s*:\s*\k<lookup>\(\s*(?<method>0x[\da-f]+)\s*\)\s*,\s*` +
	String.raw`data\s*:\s*\{\s*s\s*:\s*sss\s*,\s*v\s*:\s*\k<lookup>\(\s*(?<version>0x[\da-f]+)\s*\)\s*\}`;
const comments = String.raw`//[^\r\n]*|/\*(?:(?!\*/)[\s\S])*\*/`;
const stringLiterals = String.raw`"(?:\\[\s\S]|[^"\\\r\n])*"|'(?:\\[\s\S]|[^'\\\r\n])*'|\`(?:\\[\s\S]|[^\`\\])*\``;
const sessionDeclaration = String.raw`\b(?:var|const|let)\s+sss\s*=\s*(?:"(?<doubleQuoted>[^"\\\r\n]*)"|'(?<singleQuoted>[^'\\\r\n]*)')`;
const scriptSpacing = String.raw`(?:\s|${comments})*`;
const standaloneSession = new RegExp(`^${scriptSpacing}${sessionDeclaration}${scriptSpacing};?${scriptSpacing}$`);

function* scriptMatches(script: string, pattern: string) {
	for (const { groups } of script.matchAll(new RegExp(`(?<code>${pattern})|${comments}|${stringLiterals}`, "g"))) {
		if (groups?.code !== undefined) yield groups;
	}
}

export async function resolveDownload(movieUrl: string, request: DownloadRequest): Promise<string> {
	const url = parseMovieUrl(movieUrl);
	if (!url) throw new Error("Movie page: unsupported Fojik movie URL");

	const moviePage = await readPage(request, "Movie page", url.href, "GET");
	const intermediatePage = await submitForm(
		request,
		moviePage,
		"Download option",
		"div#download tbody:first tr:first form",
		"input[type=hidden i][name]",
	);
	const verificationPage = await submitForm(request, intermediatePage, "Intermediate form", "form");
	const downloadPage = await submitForm(request, verificationPage, "Verification form", "form#verifying-soruce");

	const [endpoint, body] = readDownloadHandler(downloadPage);
	const response = await send(request, "Download endpoint", endpoint, "POST", body);
	return response.body;
}

async function send(request: DownloadRequest, step: string, ...args: Parameters<DownloadRequest>) {
	const url = URL.parse(args[0]);
	if (!url || !isDownloadUrl(url)) throw new Error(`${step}: unsupported request URL`);

	let response: DownloadResponse;
	try {
		response = await request(...args);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		throw new Error(`${step}: ${message}`, { cause: error });
	}
	const responseUrl = URL.parse(response.url);
	if (!responseUrl || !isDownloadUrl(responseUrl)) throw new Error(`${step}: unsupported response URL`);
	return response;
}

async function readPage(request: DownloadRequest, step: string, ...args: Parameters<DownloadRequest>) {
	const response = await send(request, step, ...args);
	if (response.status < 200 || response.status >= 300) {
		throw new Error(`${step}: HTTP ${response.status}`);
	}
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
	const scripts = $('script:not([src]):is(:not([type]), [type=""], [type="text/javascript" i], [type="application/javascript" i])')
		.map((_, script) => $(script).text()).get();
	const pageUrl = new URL(page.url);
	for (const script of scripts) {
		const target = readDownloadTarget(script, pageUrl);
		if (!target) continue;

		const [token] = scriptMatches(script, sessionDeclaration);
		const declaration = token ?? readStandaloneSession(scripts);
		const session = declaration?.doubleQuoted ?? declaration?.singleQuoted;
		if (session !== undefined) {
			return [target.url, new URLSearchParams({ s: session, v: target.version }).toString()];
		}
	}

	throw new Error("Download page: download script was not recognized");
}

function readStandaloneSession(scripts: string[]) {
	const tokens = scripts.map((script) => script.match(standaloneSession)?.groups).filter((token) => token !== undefined);
	if (tokens.length === 1) return tokens[0];
}

function readDownloadTarget(script: string, pageUrl: URL) {
	const [handler] = scriptMatches(script, downloadHandler);
	if (!handler) return;

	for (const { contents } of scriptMatches(script, String.raw`\b_0x[\da-f]+\s*=\s*\[(?<contents>[^\]]*)\]`)) {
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
		if (lookup(handler.ajax) !== "ajax" || lookup(handler.preventDefault) !== "preventDefault") continue;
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
