/// <reference lib="dom" />

import { parseMovieUrl } from "../download-origins";
import { resolveDownload, type DownloadRequest } from "../download-resolution";

declare const chrome: {
	tabs: {
		query(options: { active: boolean; currentWindow: boolean }): Promise<{ url?: string }[]>;
	};
};

const button = document.querySelector<HTMLButtonElement>("#resolve-download")!;
const result = document.querySelector<HTMLPreElement>("#result")!;

const request: DownloadRequest = async (url, method, body, requestHeaders) => {
	const headers = new Headers(requestHeaders);
	if (body !== undefined) headers.set("Content-Type", "application/x-www-form-urlencoded");
	const response = await fetch(url, {
		method,
		body,
		headers,
		credentials: "include",
		signal: AbortSignal.timeout(15_000),
	});
	return { status: response.status, url: response.url, body: await response.text() };
};

async function showDownload(movieUrl: string) {
	button.disabled = true;
	result.textContent = "Resolving…";
	try {
		result.textContent = await resolveDownload(movieUrl, request, console.info);
	} catch (error) {
		result.textContent = error instanceof Error ? error.message : String(error);
	} finally {
		button.disabled = false;
	}
}

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
const movieUrl = parseMovieUrl(tab?.url ?? "");
if (movieUrl) {
	button.addEventListener("click", () => showDownload(movieUrl.href));
	button.disabled = false;
} else {
	result.textContent = "Open a Fojik movie page in the active tab.";
}
