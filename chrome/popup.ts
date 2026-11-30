/// <reference lib="dom" />

import { parseMovieUrl } from "../download-origins";
import { resolveDownloadLinks } from "../download-resolution";
import { request } from "./request";

declare const chrome: {
	tabs: {
		query(options: { active: boolean; currentWindow: boolean }): Promise<{ url?: string }[]>;
	};
};

const button = document.querySelector<HTMLButtonElement>("#resolve-download")!;
const result = document.querySelector<HTMLPreElement>("#result")!;
const qualityButtons = document.querySelector<HTMLDivElement>("#qualities")!;

function chooseQuality(qualities: readonly string[]) {
	result.textContent = "Choose a quality.";
	return new Promise<number>((resolve) => {
		for (const [index, quality] of qualities.entries()) {
			const option = document.createElement("button");
			option.type = "button";
			option.textContent = quality;
			option.addEventListener("click", () => {
				qualityButtons.replaceChildren();
				result.textContent = "Resolving…";
				resolve(index);
			}, { once: true });
			qualityButtons.append(option);
		}
		qualityButtons.querySelector("button")?.focus();
	});
}

async function showDownload(movieUrl: string) {
	button.disabled = true;
	result.textContent = "Resolving…";
	try {
		const { urls, warning } = await resolveDownloadLinks(movieUrl, request, chooseQuality, console.info);
		result.textContent = warning ? `${warning}\n` : "";
		for (const [index, url] of urls.entries()) {
			const link = document.createElement("a");
			link.href = url;
			link.textContent = url;
			link.target = "_blank";
			link.rel = "noopener noreferrer";
			if (index > 0) result.append("\n");
			result.append(link);
		}
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error(message);
		result.textContent = message;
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
