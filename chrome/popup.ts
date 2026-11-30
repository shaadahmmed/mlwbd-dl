/// <reference lib="dom" />

import { isFojikUrl, parseMovieUrl } from "../download-origins";
import { resolveDownloadLinks } from "../download-resolution";
import { request } from "./request";

declare const chrome: {
	tabs: {
		query(options: { active: boolean; currentWindow: boolean }): Promise<{ url?: string }[]>;
	};
};

const view = document.querySelector<HTMLElement>("#view")!;
const status = document.querySelector<HTMLElement>("#status")!;
const title = document.querySelector<HTMLHeadingElement>("#title")!;
const description = document.querySelector<HTMLParagraphElement>("#description")!;
const site = document.querySelector<HTMLSpanElement>("#site")!;
const button = document.querySelector<HTMLButtonElement>("#resolve-download")!;
const openFojik = document.querySelector<HTMLAnchorElement>("#open-fojik")!;
const qualityButtons = document.querySelector<HTMLDivElement>("#qualities")!;
const links = document.querySelector<HTMLUListElement>("#links")!;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

function showStatus(tone: string, heading: string, detail: string) {
	status.dataset.tone = tone;
	title.textContent = heading;
	description.textContent = detail;
	for (const animation of view.getAnimations()) animation.cancel();
	if (!reducedMotion.matches) {
		view.animate(
			[{ opacity: 0.5, transform: "translateY(5px)" }, { opacity: 1, transform: "translateY(0)" }],
			{ duration: 220, easing: "ease-out" },
		);
	}
}

function chooseQuality(qualities: readonly string[], sourceUrl: string) {
	showStatus("quality", "Choose a quality", "Select the version you want to download.");
	const source = document.createElement("a");
	source.className = "quality-source";
	source.href = sourceUrl;
	source.target = "_blank";
	source.rel = "noopener noreferrer";
	source.textContent = sourceUrl;
	source.setAttribute("aria-label", `Quality list source ${sourceUrl}`);
	qualityButtons.append(source);
	return new Promise<number>((resolve) => {
		for (const [index, quality] of qualities.entries()) {
			const option = document.createElement("button");
			option.type = "button";
			option.textContent = quality;
			option.addEventListener("click", () => {
				qualityButtons.hidden = true;
				qualityButtons.replaceChildren();
				showStatus("loading", "Finding download links", `Checking the links for ${quality}.`);
				title.focus();
				resolve(index);
			}, { once: true });
			qualityButtons.append(option);
		}
		qualityButtons.hidden = false;
		qualityButtons.querySelector("button")?.focus();
	});
}

async function showDownload(movieUrl: string) {
	button.hidden = true;
	links.hidden = true;
	links.replaceChildren();
	showStatus("loading", "Finding qualities", "Checking the available downloads for this movie.");
	title.focus();
	try {
		const { urls, warning } = await resolveDownloadLinks(movieUrl, request, chooseQuality, console.info);
		if (warning) {
			showStatus("warning", urls.length ? "Manual download" : "No download links", warning);
		} else {
			showStatus("success", "Download links ready", "Choose a link to open it in a new tab.");
		}
		for (const [index, url] of urls.entries()) {
			const item = document.createElement("li");
			const link = document.createElement("a");
			const label = document.createElement("span");
			const address = document.createElement("small");

			link.href = url;
			link.title = url;
			link.target = "_blank";
			link.rel = "noopener noreferrer";
			label.textContent = warning ? "Open manual link" : index === 0 ? "Main download link" : "Alternate download link";
			address.textContent = url;
			label.append(address);
			link.append(label);
			item.append(link);
			links.append(item);
		}
		links.hidden = !urls.length;
		button.textContent = urls.length ? "Resolve again" : "Try again";
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error(message);
		showStatus("error", "Couldn’t resolve downloads", message);
		button.textContent = "Try again";
	} finally {
		button.hidden = false;
		(links.querySelector("a") ?? button).focus();
	}
}

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
const tabUrl = URL.parse(tab?.url ?? "");
const fojikUrl = tabUrl && isFojikUrl(tabUrl) ? tabUrl : null;
const movieUrl = parseMovieUrl(tab?.url ?? "");
if (fojikUrl) {
	site.textContent = fojikUrl.hostname;
	site.hidden = false;
}
if (movieUrl) {
	showStatus("ready", "Movie page detected", "Find the available qualities and download links for this movie.");
	button.addEventListener("click", () => showDownload(movieUrl.href));
	button.hidden = false;
} else if (fojikUrl?.pathname === "/") {
	showStatus("info", "Fojik homepage", "Pick a movie from the catalog, then open this popup again.");
} else {
	if (fojikUrl) {
		showStatus("info", "Open a movie page", "You’re browsing Fojik. Open a movie from the catalog to find its download links.");
		openFojik.textContent = "Go to Fojik homepage";
	} else if (tabUrl) {
		showStatus("info", "This tab is outside Fojik", "Open a Fojik movie page to find its download links.");
	} else {
		showStatus("info", "Can’t identify this tab", "Open a Fojik movie page to find its download links.");
	}
	openFojik.href = fojikUrl?.origin ?? "https://fojik.com/";
	openFojik.hidden = false;
}
