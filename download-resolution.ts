import { load } from "cheerio";
import { readAnchorUrl, readDownloadListing, type DownloadEntry, type ListedDownload } from "./download-listing";
import { isDownloadUrl, parseMovieUrl } from "./download-origins";

export type DownloadRequest = (
	url: string,
	method: "GET" | "POST",
	body?: string,
	headers?: Record<string, string>,
) => Promise<{ status: number; url: string; body: string }>;

export type DownloadLinks = { urls: readonly string[]; warning?: string };
type QualityPageFallback = { qualityPageUrl: string; warning: string; diagnostic: string };

type DownloadResponse = Awaited<ReturnType<DownloadRequest>>;
export type DownloadStep =
	| "Movie page" | "Download option" | "Intermediate form" | "Verification form" | "Download endpoint"
	| "Download listing" | "Download listing section"
	| "GDS link" | "GDS verification form" | "GDS confirmation form" | "GDS download endpoint" | "R2 download page";
type DownloadLog = (message: string, requestStep?: DownloadStep) => void;
type DownloadContext = { request: DownloadRequest; log?: DownloadLog };

export class DownloadResolutionError extends Error {
	readonly diagnostic: string;

	constructor(step: string, detail: string, options?: ErrorOptions) {
		super(step + ": " + detail, options);
		this.diagnostic = step + ": " + (options ? "request failed" : detail);
	}
}

const verificationForm = "form:is(#verifying-soruce, #verifying-source)";
const xhrHeaders = { "X-Requested-With": "XMLHttpRequest" };
const r2Unavailable = "R2 download is not available";

function qualityPageFallback(qualityPageUrl: string, diagnostic: string, log?: DownloadLog): QualityPageFallback {
	log?.(diagnostic);
	return {
		qualityPageUrl,
		diagnostic,
		warning: "Could not find download qualities automatically. Open the quality page to choose manually.",
	};
}

// shortcut: Supports the observed click callback and rotated string table. Extend if the handler changes.
const downloadHandler =
	String.raw`\b(?<jquery>_0x[\da-f]+)\(\s*_0x[\da-f]+\(\s*0x[\da-f]+\s*\)\s*\)\s*\[\s*(?:"on"|'on')\s*\]\s*` +
	String.raw`\(\s*(?:"click"|'click')\s*,\s*(?=(?:function\s*)?\(\s*(?<event>_0x[\da-f]+)\s*\))` +
	String.raw`(?:function\s*\(\s*\k<event>\s*\)|\(\s*\k<event>\s*\)\s*=>)\s*\{\s*` +
	String.raw`var\s+(?<lookup>_0x[\da-f]+)\s*=\s*_0x[\da-f]+\s*;\s*` +
	String.raw`\k<event>\[\s*\k<lookup>\(\s*(?<preventDefault>0x[\da-f]+)\s*\)\s*\]\(\s*\)\s*,\s*` +
	String.raw`\k<jquery>\[\s*\k<lookup>\(\s*(?<ajax>0x[\da-f]+)\s*\)\s*\]\(\s*\{\s*` +
	String.raw`(?:url|"url"|'url')\s*:\s*atob\(\s*\k<lookup>\(\s*(?<path>0x[\da-f]+)\s*\)\s*\)\s*,\s*` +
	String.raw`(?:type|"type"|'type')\s*:\s*\k<lookup>\(\s*(?<method>0x[\da-f]+)\s*\)\s*,\s*` +
	String.raw`(?:data|"data"|'data')\s*:\s*\{\s*(?:s|"s"|'s')\s*:\s*sss\s*,\s*` +
	String.raw`(?:v|"v"|'v')\s*:\s*\k<lookup>\(\s*(?<version>0x[\da-f]+)\s*\)\s*\}`;
const comments = String.raw`//[^\r\n]*|/\*(?:(?!\*/)[\s\S])*\*/`;
const stringLiterals = String.raw`"(?:\\[\s\S]|[^"\\\r\n])*"|'(?:\\[\s\S]|[^'\\\r\n])*'|\`(?:\\[\s\S]|[^\`\\])*\``;
const sessionDeclaration = String.raw`\b(?:var|const|let)\s+sss\s*=\s*(?:"(?<doubleQuoted>[^"\\\r\n]*)"|'(?<singleQuoted>[^'\\\r\n]*)')`;
const scriptSpacing = String.raw`(?:\s|${comments})*`;
const standaloneSession = new RegExp(
	`^${scriptSpacing}${sessionDeclaration}${scriptSpacing};?${scriptSpacing}$`,
);

// shortcut: Recognizes the observed postData handler. Extend if the script changes.
const jsonDownloadHandler =
	String.raw`\bfunction\s+generateDownloadLink\s*\(\s*(?<event>\w+)\s*\)\s*\{\s*\k<event>\.preventDefault\(\)\s*;` +
	String.raw`\s*(?:var|const|let)\s+\w+\s*=\s*document\.querySelector\(\s*(?:'\.butt'|"\.butt")\s*\)\s*;\s*` +
	sessionDeclaration +
	String.raw`\s*;\s*(?:var|const|let)\s+(?<url>\w+)\s*=\s*atob\(\s*(?<pathQuote>["'])(?<path>[\w+/=-]+)\k<pathQuote>\s*\)\s*;` +
	String.raw`\s*(?:var|const|let)\s+(?<data>\w+)\s*=\s*\{\s*s\s*:\s*sss\s*,\s*v\s*:\s*(?<versionQuote>["'])(?<version>[^"'\\\r\n]*)\k<versionQuote>\s*,?\s*\}\s*;` +
	String.raw`\s*\w+\.classList\.add\(\s*(?:'button--loading'|"button--loading")\s*\)\s*;\s*postData\(\s*\k<url>\s*,\s*\k<data>\s*\)`;

function* scriptMatches(script: string, pattern: string) {
	for (const { groups } of script.matchAll(
		new RegExp(`(?<code>${pattern})|${comments}|${stringLiterals}`, "g"),
	)) {
		if (groups?.code !== undefined) yield groups;
	}
}

export async function resolveDownload(
	movieUrl: string,
	request: DownloadRequest,
	log?: DownloadLog,
): Promise<string> {
	const context = { request, log };
	return resolveDownloadFromPage(await readMoviePage(movieUrl, context), context);
}

async function readMoviePage(movieUrl: string, context: DownloadContext) {
	const url = parseMovieUrl(movieUrl);
	if (!url) throw new DownloadResolutionError("Movie page", "unsupported Fojik movie URL");
	return readPage(context, "Movie page", url.href, "GET");
}

async function resolveDownloadFromPage(moviePage: DownloadResponse, context: DownloadContext) {
	const { log } = context;
	const intermediatePage = await submitForm(
		context,
		moviePage,
		"Download option",
		"div#download tbody:first tr:first form",
		{ inputs: "input[type=hidden i][name]" },
	);
	const verificationPage = await submitForm(
		context,
		intermediatePage,
		"Intermediate form",
		"form",
	);

	const downloadPage = await submitForm(
		context,
		verificationPage,
		"Verification form",
		verificationForm,
	);

	log?.("Download page: reading download handler");
	const [endpoint, body] = readDownloadHandler(downloadPage, log);
	const response = await send(
		context,
		"Download endpoint",
		[endpoint, "POST", body, xhrHeaders],
		{ logFullRequest: true },
	);
	log?.(`Download endpoint response body: ${JSON.stringify(response.body)}`);
	return response.body;
}

export async function resolveDownloadListing(
	movieUrl: string,
	request: DownloadRequest,
	log?: DownloadLog,
	onMoviePage?: (page: Readonly<DownloadResponse>) => void,
) {
	const context = { request, log };
	const moviePage = await readMoviePage(movieUrl, context);
	onMoviePage?.(moviePage);
	const listingUrl = readLink(
		await resolveDownloadFromPage(moviePage, context),
		"Download endpoint",
		log,
	);
	let listing: DownloadResponse;
	try {
		listing = await readPage(context, "Download listing", listingUrl.href, "GET");
	} catch (error) {
		if (!(error instanceof DownloadResolutionError)) throw error;
		return qualityPageFallback(listingUrl.href, error.diagnostic, log);
	}
	const { entries, choices, linkedSections } = readDownloadListing(listing.body, listing.url);
	const visited = new Set<string>();
	for (const { url, ...section } of linkedSections) {
		if (visited.has(url)) continue;
		visited.add(url);
		try {
			const page = await readPage(context, "Download listing section", url, "GET");
			const child = readDownloadListing(page.body, page.url);
			if (!child.choices.length) continue;
			entries.push({ ...section, entries: child.entries });
			choices.push(...child.choices);
		} catch (error) {
			if (!(error instanceof DownloadResolutionError)) throw error;
			log?.(error.diagnostic);
		}
	}
	log?.(`Download listing: found ${choices.length} available downloads`);
	if (!choices.length) return qualityPageFallback(listing.url, "Download listing: no downloads were found", log);

	return { entries, choices, sourceUrl: listing.url };
}

export async function resolveDownloadLinks(
	movieUrl: string,
	request: DownloadRequest,
	chooseDownload: (entries: readonly DownloadEntry[], sourceUrl: string) => Promise<ListedDownload>,
	log?: DownloadLog,
): Promise<DownloadLinks | QualityPageFallback> {
	const listing = await resolveDownloadListing(movieUrl, request, log);
	if ("qualityPageUrl" in listing) return listing;
	const { entries, choices, sourceUrl } = listing;
	const selected = await chooseDownload(entries, sourceUrl);
	if (!choices.includes(selected)) throw new Error("Download selection: choose a listed download");
	return resolveListedDownload(selected, request, log);
}

export async function resolveListedDownload(
	selected: ListedDownload,
	request: DownloadRequest,
	log?: DownloadLog,
): Promise<DownloadLinks> {
	const context = { request, log };
	log?.(`Download selection: chose ${JSON.stringify(selected.label)}`);
	const gds = selected.links.find((link) => link.isGds);
	const firstLink = selected.links[0]!.url;
	const url = gds
		? await resolveGdsLink(context, gds.url)
		: new URL(firstLink);
	const urls = await readR2Links(context, url);
	if (urls.length) return { urls };
	if (gds) return { urls, warning: r2Unavailable };
	return {
		urls: [firstLink],
		warning: `${r2Unavailable}\nNo GDS link for ${selected.label}. Use this link manually.`,
	};
}

async function resolveGdsLink(context: DownloadContext, gdsUrl: string) {
	const gdsPage = await readPage(context, "GDS link", gdsUrl, "GET");
	const secondPage = await submitForm(
		context,
		gdsPage,
		"GDS verification form",
		"form#verifying-source",
		{
			headers: { Referer: `${new URL(gdsUrl).origin}/` },
		},
	);
	const downloadPage = await submitForm(
		context,
		secondPage,
		"GDS confirmation form",
		verificationForm,
		{
			headers: { Referer: secondPage.url },
		},
	);

	const [endpoint, body] = readJsonDownloadHandler(downloadPage, context.log);
	const response = await readPage(
		context,
		"GDS download endpoint",
		endpoint,
		"POST",
		body,
		{
			...xhrHeaders,
			"Content-Type": "application/json",
			Accept: "application/json",
			Referer: downloadPage.url,
		},
	);
	return readLink(response.body, "GDS download endpoint", context.log);
}

async function readR2Links(context: DownloadContext, url: URL) {
	if (!isDownloadUrl(url)) return [];
	url.hash = "";
	const page = await send(context, "R2 download page", [
		url.href,
		"POST",
		new URLSearchParams({ clouddownload: "" }).toString(),
		{ Referer: url.href },
	]);
	if (page.status < 200 || page.status >= 300) return [];
	const $ = load(page.body);
	const urls: string[] = [];
	for (const anchor of $("a.btn[href]")) {
		const text = $(anchor).text().toLowerCase();
		if (!text.includes("r2") || !text.includes("download")) continue;

		const link = readAnchorUrl($(anchor).attr("href"), page.url);
		if (link) urls.push(link.href);
	}
	return urls;
}

function readLink(body: string, step: string, log?: DownloadLog) {
	const text = body.trim();
	log?.(
		`${step}: validating response link (${text.length} characters after trimming)`,
	);
	const url = URL.parse(text);
	if (
		!url ||
		!/^https?:\/\/[^\s<>"\\]+$/i.test(text) ||
		url.username ||
		url.password
	) {
		throw new DownloadResolutionError(step, "expected a plain-text HTTP(S) link");
	}
	log?.(`${step}: validated HTTP(S) link on ${url.origin}`);
	return url;
}

async function send(
	{ request, log }: DownloadContext,
	step: DownloadStep,
	args: Parameters<DownloadRequest>,
	{ logFullRequest = false } = {},
) {
	const [destination, method, body, headers] = args;
	const url = URL.parse(destination);

	if (!url || !isDownloadUrl(url)) {
		throw new DownloadResolutionError(step, "unsupported request URL");
	}

	const requestUrl = logFullRequest
		? destination
		: `${url.origin}${url.pathname}`;
	log?.(`${step}: ${method} ${requestUrl}`, step);
	if (log && headers) {
		const loggedHeaders = { ...headers };
		if (headers.Referer) {
			const referer = new URL(headers.Referer);
			loggedHeaders.Referer = `${referer.origin}${referer.pathname}${referer.search ? "?[redacted]" : ""}`;
		}
		log(`${step} request headers: ${JSON.stringify(loggedHeaders)}`);
	}
	if (logFullRequest) log?.(`${step} request body: ${body ?? ""}`);
	let response: DownloadResponse;
	try {
		response = await request(...args);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		throw new DownloadResolutionError(step, message, { cause: error });
	}
	const responseUrl = URL.parse(response.url);
	if (!responseUrl || !isDownloadUrl(responseUrl))
		throw new DownloadResolutionError(step, "unsupported response URL");
	log?.(
		`${step}: HTTP ${response.status} from ${responseUrl.origin}${responseUrl.pathname}`,
	);
	return response;
}

async function readPage(
	context: DownloadContext,
	step: DownloadStep,
	...args: Parameters<DownloadRequest>
) {
	const response = await send(context, step, args);
	if (response.status < 200 || response.status >= 300) {
		throw new DownloadResolutionError(step, "HTTP " + response.status);
	}
	return response;
}

function submitForm(
	context: DownloadContext,
	page: DownloadResponse,
	step: DownloadStep,
	selector: string,
	{
		inputs = "input[name]",
		headers,
	}: { inputs?: string; headers?: Record<string, string> } = {},
) {
	context.log?.(`${step}: looking for ${selector}`);
	const $ = load(page.body);
	const form = $(selector).first();
	if (!form.length) throw new DownloadResolutionError(step, "form was not found");

	const url = URL.parse(form.attr("action")?.trim() || page.url, page.url);
	if (!url) throw new DownloadResolutionError(step, "invalid form action");
	url.hash = "";
	const method = (form.attr("method") || "get").trim().toUpperCase();
	if (method !== "GET" && method !== "POST") {
		throw new DownloadResolutionError(step, "unsupported form method");
	}
	const data = new URLSearchParams();
	for (const input of form.find(inputs)) {
		const name = $(input).attr("name");
		if (name) data.append(name, $(input).attr("value") ?? "");
	}

	context.log?.(
		`${step}: submitting fields ${JSON.stringify([...data.keys()])}`,
	);
	if (method === "GET") {
		url.search = data.toString();
		return headers
			? readPage(context, step, url.href, "GET", undefined, headers)
			: readPage(context, step, url.href, "GET");
	}
	return headers
		? readPage(context, step, url.href, "POST", data.toString(), headers)
		: readPage(context, step, url.href, "POST", data.toString());
}

function inlineScripts(html: string) {
	const $ = load(html);
	return $(
		'script:not([src]):is(:not([type]), [type=""], [type="text/javascript" i], [type="application/javascript" i])',
	)
		.map((_, script) => $(script).text())
		.get();
}

function readJsonDownloadHandler(
	page: DownloadResponse,
	log?: DownloadLog,
): [url: string, body: string] {
	const pageUrl = new URL(page.url);
	const scripts = inlineScripts(page.body);
	log?.(
		`GDS download page: scanning ${scripts.length} inline scripts for the download handler`,
	);
	for (const script of scripts) {
		for (const match of scriptMatches(script, jsonDownloadHandler)) {
			const url = decodeDownloadPath(match.path!, pageUrl);
			if (url) {
				log?.("GDS download page: parsed the JSON download handler");
				return [
					url,
					JSON.stringify({
						s: match.doubleQuoted ?? match.singleQuoted,
						v: match.version,
					}),
				];
			}
		}
	}
	throw new DownloadResolutionError("GDS download page", "download script was not recognized");
}

function readDownloadHandler(
	page: DownloadResponse,
	log?: DownloadLog,
): [url: string, body: string] {
	const scripts = inlineScripts(page.body);
	const pageUrl = new URL(page.url);
	let matchedHandlers = 0;
	let decodedTargets = 0;
	for (const script of scripts) {
		const [handler] = scriptMatches(script, downloadHandler);
		if (!handler) continue;
		matchedHandlers++;

		const target = readDownloadTarget(script, handler, pageUrl);
		if (!target) continue;
		decodedTargets++;

		const [token] = scriptMatches(script, sessionDeclaration);
		const declaration = token ?? readStandaloneSession(scripts);
		const session = declaration?.doubleQuoted ?? declaration?.singleQuoted;
		if (session !== undefined) {
			return [
				target.url,
				new URLSearchParams({ s: session, v: target.version }).toString(),
			];
		}
	}

	log?.(
		`Download page: inline scripts=${scripts.length}, matching click handlers=${matchedHandlers}, decoded request targets=${decodedTargets}, usable sessions=0`,
	);
	throw new DownloadResolutionError("Download page", "download script was not recognized");
}

function readStandaloneSession(scripts: string[]) {
	const tokens = scripts
		.map((script) => script.match(standaloneSession)?.groups)
		.filter((token) => token !== undefined);
	if (tokens.length === 1) return tokens[0];
}

function readDownloadTarget(
	script: string,
	handler: Record<string, string>,
	pageUrl: URL,
) {
	for (const { contents } of scriptMatches(
		script,
		String.raw`\b_0x[\da-f]+\s*=\s*\[(?<contents>[^\]]*)\]`,
	)) {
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
		if (
			lookup(handler.ajax) !== "ajax" ||
			lookup(handler.preventDefault) !== "preventDefault"
		)
			continue;
		const encodedPath = lookup(handler.path);
		const version = lookup(handler.version);
		if (!encodedPath || version === undefined) continue;

		const url = decodeDownloadPath(encodedPath, pageUrl);
		if (url) return { url, version };
	}
}

function decodeDownloadPath(encodedPath: string, pageUrl: URL) {
	let path: string;
	try {
		path = atob(encodedPath);
	} catch {
		return;
	}
	const url = URL.parse(path, pageUrl);
	if (!path.startsWith("/") || url?.origin !== pageUrl.origin) return;
	url.hash = "";
	return url.href;
}
