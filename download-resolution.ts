import { load } from "cheerio";
import { isDownloadUrl, parseMovieUrl } from "./download-origins";

export type DownloadRequest = (
	url: string,
	method: "GET" | "POST",
	body?: string,
	headers?: Record<string, string>,
) => Promise<{ status: number; url: string; body: string }>;

type DownloadResponse = Awaited<ReturnType<DownloadRequest>>;
type DownloadLog = (message: string) => void;
type DownloadContext = { request: DownloadRequest; log?: DownloadLog };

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
	const url = parseMovieUrl(movieUrl);
	if (!url) throw new Error("Movie page: unsupported Fojik movie URL");

	const context = { request, log };
	const moviePage = await readPage(context, "Movie page", url.href, "GET");
	const intermediatePage = await submitForm(
		context,
		moviePage,
		"Download option",
		"div#download tbody:first tr:first form",
		"input[type=hidden i][name]",
	);
	const verificationPage = await submitForm(
		context,
		intermediatePage,
		"Intermediate form",
		"form",
	);

	// console.log(verificationPage.body);

	const downloadPage = await submitForm(
		context,
		verificationPage,
		"Verification form",
		"form:is(#verifying-soruce, #verifying-source)",
	);

	log?.("Download page: reading download handler");
	const [endpoint, body] = readDownloadHandler(downloadPage, log);
	const response = await send(
		context,
		"Download endpoint",
		[endpoint, "POST", body, { "X-Requested-With": "XMLHttpRequest" }],
		{ logFullRequest: true },
	);
	log?.(`Download endpoint response body: ${JSON.stringify(response.body)}`);
	return response.body;
}

async function send(
	{ request, log }: DownloadContext,
	step: string,
	args: Parameters<DownloadRequest>,
	{ logFullRequest = false } = {},
) {
	const [destination, method, body] = args;
	const url = URL.parse(destination);
	if (!url || !isDownloadUrl(url))
		throw new Error(`${step}: unsupported request URL`);

	const requestUrl = logFullRequest
		? destination
		: `${url.origin}${url.pathname}`;
	log?.(`${step}: ${method} ${requestUrl}`);
	if (logFullRequest) log?.(`${step} request body: ${body ?? ""}`);
	let response: DownloadResponse;
	try {
		response = await request(...args);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		throw new Error(`${step}: ${message}`, { cause: error });
	}
	const responseUrl = URL.parse(response.url);
	if (!responseUrl || !isDownloadUrl(responseUrl))
		throw new Error(`${step}: unsupported response URL`);
	log?.(
		`${step}: HTTP ${response.status} from ${responseUrl.origin}${responseUrl.pathname}`,
	);
	return response;
}

async function readPage(
	context: DownloadContext,
	step: string,
	...args: Parameters<DownloadRequest>
) {
	const response = await send(context, step, args);
	if (response.status < 200 || response.status >= 300) {
		throw new Error(`${step}: HTTP ${response.status}`);
	}
	return response;
}

function submitForm(
	context: DownloadContext,
	page: DownloadResponse,
	step: string,
	selector: string,
	inputs = "input[name]",
) {
	context.log?.(`${step}: looking for ${selector}`);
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
		return readPage(context, step, url.href, "GET");
	}
	if (method === "POST")
		return readPage(context, step, url.href, "POST", data.toString());
	throw new Error(`${step}: unsupported form method`);
}

function readDownloadHandler(
	page: DownloadResponse,
	log?: DownloadLog,
): [url: string, body: string] {
	const $ = load(page.body);
	const scripts = $(
		'script:not([src]):is(:not([type]), [type=""], [type="text/javascript" i], [type="application/javascript" i])',
	)
		.map((_, script) => $(script).text())
		.get();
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
	throw new Error("Download page: download script was not recognized");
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
