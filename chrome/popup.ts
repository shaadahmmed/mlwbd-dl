/// <reference lib="dom" />

import { isFojikUrl, parseMovieUrl } from "../download-origins";
import type { DownloadEntry, ListedDownload } from "../download-listing";
import { resolveDownloadListing, resolveListedDownload, type DownloadLinks } from "../download-resolution";
import { cacheDownloadListing, readDownloadCache, updateDownloadCache, type DownloadCache } from "./download-cache";
import { request } from "./request";

declare const chrome: {
	tabs: {
		query(options: { active: boolean; currentWindow: boolean }): Promise<{ id?: number; url?: string }[]>;
	};
};

const view = document.querySelector<HTMLElement>("#view")!;
const status = document.querySelector<HTMLElement>("#status")!;
const title = document.querySelector<HTMLHeadingElement>("#title")!;
const description = document.querySelector<HTMLParagraphElement>("#description")!;
const site = document.querySelector<HTMLSpanElement>("#site")!;
const button = document.querySelector<HTMLButtonElement>("#resolve-download")!;
const openFojik = document.querySelector<HTMLAnchorElement>("#open-fojik")!;
const picker = document.querySelector<HTMLDivElement>("#downloads")!;
const collection = document.querySelector<HTMLAnchorElement>("#collection")!;
const back = document.querySelector<HTMLButtonElement>("#back")!;
const links = document.querySelector<HTMLUListElement>("#links")!;
const copyIcon = document.querySelector<HTMLTemplateElement>("#copy-icon")!;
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

function showResolveAgain() {
	button.textContent = "Resolve again";
	button.classList.add("secondary");
	button.hidden = false;
}

function showPicker(focus = picker.querySelector<HTMLElement>("summary, button")) {
	links.hidden = true;
	links.replaceChildren();
	back.hidden = true;
	collection.hidden = false;
	picker.hidden = false;
	showResolveAgain();
	showStatus("selection", "Choose a download", "Select an item to find its links.");
	focus?.focus();
}

function renderListing(tabId: number, cache: DownloadCache) {
	const options: HTMLButtonElement[] = [];
	const expanded = new Set(cache.expandedGroups);
	let groupIndex = 0;
	picker.replaceChildren();
	collection.href = cache.listing.sourceUrl;
	function renderEntries(parent: HTMLElement, items: readonly DownloadEntry[], path: readonly string[]) {
		for (const item of items) {
			const labels = [...path, item.label];
			if (item.kind === "download") {
				const index = options.length;
				const option = document.createElement("button");
				option.type = "button";
				option.textContent = item.label;
				option.setAttribute("aria-label", labels.join(" › "));
				option.addEventListener("click", () => showDownload(tabId, cache, index, item, option));
				options.push(option);
				parent.append(option);
			} else {
				const index = groupIndex++;
				const group = document.createElement("details");
				group.open = cache.expandedGroups
					? expanded.has(index)
					: !path.length && item.kind === "version" && items.length === 1;
				if (group.open) expanded.add(index);
				group.addEventListener("toggle", () => {
					if (group.open === expanded.has(index)) return;
					if (group.open) expanded.add(index);
					else expanded.delete(index);
					const expandedGroups = [...expanded];
					void updateDownloadCache(tabId, cache, (current) => { current.expandedGroups = expandedGroups; });
				});
				const summary = document.createElement("summary");
				summary.textContent = item.label;
				const children = document.createElement("div");
				children.className = "download-group";
				renderEntries(children, item.entries, labels);
				group.append(summary, children);
				parent.append(group);
			}
		}
	}
	renderEntries(picker, cache.listing.entries, []);
	if (cache.selectedIndex !== undefined) {
		const option = options[cache.selectedIndex];
		const result = cache.results[cache.selectedIndex];
		if (option && result) {
			showResult(tabId, cache, option, result);
			return;
		}
	}
	showPicker();
}

function renderLinks({ urls, warning }: DownloadLinks, selection: string) {
	if (warning) {
		showStatus("warning", urls.length ? "Manual download" : "No download links", warning);
	} else {
		showStatus("success", "Download links ready", selection);
	}
	for (const [index, url] of urls.entries()) {
		const item = document.createElement("li");
		const label = document.createElement("strong");
		const actions = document.createElement("div");
		const copy = document.createElement("button");
		const feedback = document.createElement("span");
		const link = document.createElement("a");

		label.textContent = warning ? "Manual download link" : index === 0 ? "Main download link" : "Alternate download link";
		link.href = url;
		link.target = "_blank";
		link.rel = "noopener noreferrer";

		actions.className = "link-actions";
		item.append(label, actions);
		if (warning) {
			link.textContent = "Download";
			link.download = "";
			actions.append(link);
		} else {
			const show = document.createElement("button");
			link.className = "link-address";
			link.id = `download-link-${index}`;
			link.textContent = url;
			link.hidden = true;
			show.type = "button";
			show.textContent = "Show";
			show.setAttribute("aria-controls", link.id);
			show.setAttribute("aria-expanded", "false");
			show.addEventListener("click", () => {
				link.hidden = !link.hidden;
				show.textContent = link.hidden ? "Show" : "Hide";
				show.setAttribute("aria-expanded", String(!link.hidden));
			});
			actions.append(show);
			item.append(link);
		}

		copy.type = "button";
		copy.className = "copy-link";
		copy.title = "Copy link";
		copy.setAttribute("aria-label", `Copy ${label.textContent.toLowerCase()}`);
		copy.append(copyIcon.content.cloneNode(true));
		feedback.setAttribute("role", "status");
		copy.addEventListener("click", async () => {
			feedback.textContent = "";
			try {
				await navigator.clipboard.writeText(url);
				feedback.textContent = "Copy done";
			} catch {
				feedback.textContent = "Copy failed";
			}
		});

		actions.append(copy, feedback);
		links.append(item);
	}
	links.hidden = !urls.length;
}

function showError(error: unknown) {
	const message = error instanceof Error ? error.message : String(error);
	console.error(message);
	showStatus("error", "Couldn’t resolve downloads", message);
}

function showBack(tabId: number, cache: DownloadCache, option: HTMLButtonElement) {
	back.onclick = async () => {
		if (cache.expiresAt <= Date.now()) {
			await loadListing(tabId, cache.movieUrl);
			return;
		}
		back.disabled = true;
		button.disabled = true;
		await updateDownloadCache(tabId, cache, (current) => { delete current.selectedIndex; });
		back.disabled = false;
		button.disabled = false;
		showPicker(option);
	};
	back.hidden = false;
	showResolveAgain();
	(links.querySelector<HTMLElement>(".link-actions a, button") ?? back).focus();
}

function showResult(tabId: number, cache: DownloadCache, option: HTMLButtonElement, result: DownloadLinks) {
	picker.hidden = true;
	collection.hidden = true;
	renderLinks(result, option.ariaLabel ?? "");
	showBack(tabId, cache, option);
}

async function showDownload(tabId: number, cache: DownloadCache, index: number, selected: ListedDownload, option: HTMLButtonElement) {
	if (cache.expiresAt <= Date.now()) {
		await loadListing(tabId, cache.movieUrl);
		return;
	}
	button.hidden = true;
	picker.hidden = true;
	collection.hidden = true;
	const selection = option.getAttribute("aria-label") ?? selected.label;
	try {
		if (!cache.results[index]) {
			showStatus("loading", "Finding download links", selection);
			title.focus();
		}
		const result = cache.results[index] ?? await resolveListedDownload(selected, request, console.info);
		if (result.urls.length) {
			cache.results[index] = result;
			await updateDownloadCache(tabId, cache, (current) => {
				current.results[index] = result;
				current.selectedIndex = index;
			});
		}
		showResult(tabId, cache, option, result);
	} catch (error) {
		showError(error);
		showBack(tabId, cache, option);
	}
}

async function loadListing(tabId: number, movieUrl: string) {
	button.hidden = true;
	picker.hidden = true;
	collection.hidden = true;
	back.hidden = true;
	links.hidden = true;
	links.replaceChildren();
	showStatus("loading", "Finding available downloads", "Reading the download listing.");
	title.focus();
	try {
		const { entries, sourceUrl } = await resolveDownloadListing(movieUrl, request, console.info);
		renderListing(tabId, await cacheDownloadListing(tabId, movieUrl, { entries, sourceUrl }));
	} catch (error) {
		showError(error);
		button.textContent = "Try again";
		button.classList.remove("secondary");
		button.hidden = false;
		button.focus();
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
const tabId = tab?.id;
if (movieUrl && tabId !== undefined) {
	const cached = await readDownloadCache(tabId, movieUrl.href).catch(console.error);
	button.addEventListener("click", () => loadListing(tabId, movieUrl.href));
	if (cached) {
		renderListing(tabId, cached);
	} else {
		showStatus("ready", "Movie page detected", "Find the available downloads on this page.");
		button.hidden = false;
	}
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
