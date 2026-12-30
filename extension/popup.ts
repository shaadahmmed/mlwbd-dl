/// <reference lib="dom" />

import { parseCatalog } from "../catalog";
import { isFojikUrl, parseMovieUrl } from "../download-origins";
import type { DownloadEntry, ListedDownload } from "../download-listing";
import { resolveDownloadListing, resolveListedDownload, type DownloadLinks } from "../download-resolution";
import { browserApi } from "./browser-api";
import { cacheDownloadListing, readDownloadCache, updateDownloadCache, type DownloadCache } from "./download-cache";
import { withProgress } from "./progress";
import { setupUploads } from "./popup-uploads";

const intro = document.querySelector<HTMLElement>("#intro")!;
const title = document.querySelector<HTMLHeadingElement>("#title")!;
const site = document.querySelector<HTMLElement>("#site")!;
const message = document.querySelector<HTMLElement>("#message")!;
const heading = document.querySelector<HTMLHeadingElement>("#heading")!;
const detail = document.querySelector<HTMLParagraphElement>("#detail")!;
const resolveButton = document.querySelector<HTMLButtonElement>("#resolve-download")!;
const refresh = document.querySelector<HTMLButtonElement>("#refresh-downloads")!;
const search = document.querySelector<HTMLFormElement>("#catalog-search")!;
const openFojik = document.querySelector<HTMLAnchorElement>("#open-fojik")!;
const categories = document.querySelector<HTMLDetailsElement>("#categories")!;
const categoriesStatus = document.querySelector<HTMLParagraphElement>("#categories-status")!;
const categoryLinks = document.querySelector<HTMLDivElement>("#category-links")!;
const picker = document.querySelector<HTMLDivElement>("#downloads")!;
const collection = document.querySelector<HTMLAnchorElement>("#collection")!;
const back = document.querySelector<HTMLButtonElement>("#back")!;
const links = document.querySelector<HTMLUListElement>("#links")!;
const linkRow = document.querySelector<HTMLTemplateElement>("#link-row")!;

function showMessage(tone: "selection" | "success" | "warning" | "error", text: string, description = "") {
	message.hidden = false;
	message.dataset.tone = tone;
	heading.textContent = text;
	detail.textContent = description;
	detail.hidden = !description;
}

function showRetry(retry: () => Promise<void>) {
	resolveButton.querySelector("span")!.textContent = "Try again";
	resolveButton.onclick = retry;
	resolveButton.hidden = false;
	resolveButton.className = collection.hidden ? "primary" : "secondary";
	(collection.hidden ? resolveButton : collection).focus();
}

function showError(error: unknown) {
	console.error(error);
	const reason = error instanceof Error ? error.message : String(error);
	showMessage("error", "Couldn’t resolve downloads", reason);
}

function renderLinks({ urls, warning }: DownloadLinks, selection: string) {
	if (warning) {
		showMessage("warning", urls.length ? "Manual download" : "No download links", warning);
	} else {
		showMessage("success", "Download links ready", selection);
	}
	links.replaceChildren();
	for (const [index, url] of urls.entries()) {
		const row = linkRow.content.cloneNode(true) as DocumentFragment;
		const label = row.querySelector("strong")!;
		const link = row.querySelector("a")!;
		const copy = row.querySelector("button")!;
		const feedback = row.querySelector("span")!;
		label.textContent = warning ? "Manual link" : index === 0 ? "Main link" : `Alternate ${index}`;
		link.href = url;
		link.className = index === 0 ? "primary" : "secondary";
		link.setAttribute("aria-label", `Download from ${label.textContent.toLowerCase()}`);
		copy.setAttribute("aria-label", `Copy ${label.textContent.toLowerCase()}`);
		let resetFeedback: number | undefined;
		copy.onclick = async () => {
			if (copy.ariaBusy === "true") return;
			copy.ariaBusy = "true";
			window.clearTimeout(resetFeedback);
			try {
				await navigator.clipboard.writeText(url);
				copy.dataset.state = "copied";
				feedback.textContent = "Link copied";
			} catch {
				copy.dataset.state = "error";
				feedback.textContent = "Copy failed";
			} finally {
				copy.ariaBusy = "false";
			}
			resetFeedback = window.setTimeout(() => {
				delete copy.dataset.state;
				feedback.textContent = "";
			}, 1600);
		};
		links.append(row);
	}
	links.hidden = !urls.length;
}

function renderListing(tabId: number, cache: DownloadCache) {
	const options: HTMLButtonElement[] = [];
	const expanded = new Set(cache.expandedGroups);
	let groupIndex = 0;

	function showPicker(focus?: HTMLElement) {
		resolveButton.hidden = true;
		links.hidden = true;
		links.replaceChildren();
		back.hidden = true;
		collection.hidden = false;
		picker.hidden = false;
		showMessage("selection", "Choose a download");
		(focus ?? picker.querySelector<HTMLElement>("summary, button"))?.focus();
	}

	function showResult(option: HTMLButtonElement, result?: DownloadLinks) {
		picker.hidden = true;
		collection.hidden = true;
		resolveButton.hidden = true;
		if (result) renderLinks(result, option.ariaLabel ?? "");
		back.hidden = false;
		back.onclick = () => {
			if (cache.expiresAt <= Date.now()) return loadListing(tabId, cache.movieUrl, back);
			updateDownloadCache(tabId, cache, current => { delete current.selectedIndex; });
			showPicker(option);
		};
		if (result) (links.querySelector("a") ?? back).focus();
	}

	async function choose(index: number, selected: ListedDownload, option: HTMLButtonElement, trigger = option) {
		if (cache.expiresAt <= Date.now()) return loadListing(tabId, cache.movieUrl, trigger);
		try {
			const result = cache.results[index] ?? await withProgress(trigger,
				(request, log) => resolveListedDownload(selected, request, log));
			if (!result) return;
			if (result.urls.length) {
				cache.results[index] = result;
				updateDownloadCache(tabId, cache, current => {
					current.results[index] = result;
					current.selectedIndex = index;
				});
			}
			showResult(option, result);
		} catch (error) {
			showError(error);
			showResult(option);
			showRetry(() => choose(index, selected, option, resolveButton));
		}
	}

	function renderEntries(parent: HTMLElement, items: readonly DownloadEntry[], path: readonly string[]) {
		for (const item of items) {
			const labels = [...path, item.label];
			if (item.kind === "download") {
				const index = options.length;
				const option = document.createElement("button");
				option.type = "button";
				option.className = "download-option";
				option.textContent = item.label;
				option.setAttribute("aria-label", labels.join(" › "));
				option.onclick = () => choose(index, item, option);
				options.push(option);
				parent.append(option);
				continue;
			}

			const index = groupIndex++;
			const group = document.createElement("details");
			const summary = document.createElement("summary");
			summary.textContent = item.label;
			const count = document.createElement("span");
			count.className = "count";
			count.setAttribute("aria-hidden", "true");
			summary.append(count);
			const children = document.createElement("div");
			children.className = "download-group";
			if (!cache.expandedGroups && !path.length && item.kind === "version" && items.length === 1) {
				expanded.add(index);
			}
			group.open = expanded.has(index);
			group.ontoggle = () => {
				if (group.open === expanded.has(index)) return;
				if (group.open) expanded.add(index);
				else expanded.delete(index);
				const expandedGroups = [...expanded];
				updateDownloadCache(tabId, cache, current => { current.expandedGroups = expandedGroups; });
			};
			const start = options.length;
			renderEntries(children, item.entries, labels);
			count.textContent = String(options.length - start);
			group.append(summary, children);
			parent.append(group);
		}
	}

	refresh.hidden = false;
	collection.className = "secondary";
	collection.querySelector("span")!.textContent = "Open collection page";
	collection.href = cache.listing.sourceUrl;
	picker.replaceChildren();
	renderEntries(picker, cache.listing.entries, []);
	const index = cache.selectedIndex;
	if (index !== undefined && options[index] && cache.results[index]) {
		showResult(options[index], cache.results[index]);
	} else {
		showPicker();
	}
}

async function loadListing(tabId: number, movieUrl: string, trigger: HTMLButtonElement) {
	try {
		const listing = await withProgress(trigger, (request, log) => resolveDownloadListing(movieUrl, request, log));
		if (!listing) return;
		if (!("qualityPageUrl" in listing)) {
			const { entries, sourceUrl } = listing;
			renderListing(tabId, cacheDownloadListing(tabId, movieUrl, { entries, sourceUrl }));
			return;
		}
		showMessage("warning", "Manual download", listing.warning);
		collection.querySelector("span")!.textContent = "Open quality page";
		collection.href = listing.qualityPageUrl;
		collection.className = "primary";
		collection.hidden = false;
	} catch (error) {
		showError(error);
		collection.hidden = true;
	}
	refresh.hidden = true;
	picker.hidden = true;
	back.hidden = true;
	links.hidden = true;
	links.replaceChildren();
	showRetry(() => loadListing(tabId, movieUrl, resolveButton));
}

function showCategories(tabId: number, pageUrl: string) {
	categories.hidden = false;
	categories.addEventListener("toggle", async () => {
		if (!categories.open || categories.ariaBusy === "true" || categoryLinks.childElementCount) return;
		categories.ariaBusy = "true";
		categoriesStatus.textContent = "Loading categories…";
		categoriesStatus.hidden = false;
		try {
			const [snapshot] = await browserApi.scripting.executeScript({
				target: { tabId },
				args: [pageUrl],
				func: (expectedUrl: string) => {
					if (location.href !== expectedUrl) return;
					return Array.from(document.querySelectorAll("aside:has(.widget_categories), nav"), (section) => section.outerHTML).join("");
				},
			});
			if (typeof snapshot?.result !== "string") throw new Error("The Fojik page changed before the categories could be read.");
			const { entries } = parseCatalog(snapshot.result, "categories", pageUrl);
			for (const entry of entries) {
				const link = document.createElement("a");
				link.textContent = entry.label;
				link.href = entry.url;
				link.addEventListener("click", async (event) => {
					event.preventDefault();
					try {
						await browserApi.tabs.update(tabId, { url: entry.url });
						window.close();
					} catch (error) {
						console.error(error);
						categoriesStatus.textContent = "Couldn’t open this category. Try again.";
						categoriesStatus.hidden = false;
					}
				});
				categoryLinks.append(link);
			}
			categoriesStatus.hidden = entries.length > 0;
			categoriesStatus.textContent = entries.length ? "" : "No category links found on this page.";
		} catch (error) {
			console.error(error);
			categoriesStatus.textContent = "Couldn’t load categories. Reopen Categories to retry.";
		} finally {
			categories.ariaBusy = "false";
		}
	});
}

const [tab] = await browserApi.tabs.query({ active: true, currentWindow: true }).catch(() => []);
const tabId = tab?.id;
const tabUrl = URL.parse(tab?.url ?? "");
const fojikUrl = tabUrl && isFojikUrl(tabUrl) ? tabUrl : null;
const movieUrl = parseMovieUrl(tab?.url ?? "");
if (fojikUrl) {
	site.textContent = fojikUrl.hostname;
	site.hidden = false;
}
if (movieUrl && tabId !== undefined) {
	const cached = await readDownloadCache(tabId, movieUrl.href).catch(console.error);
	title.textContent = tab?.title?.trim().replace(/\s+[-–|]\s+Fojik$/i, "") || "Movie page detected";
	title.title = title.textContent;
	resolveButton.onclick = () => loadListing(tabId, movieUrl.href, resolveButton);
	refresh.onclick = () => loadListing(tabId, movieUrl.href, refresh);
	document.querySelector<HTMLElement>("#content")!.hidden = false;
	if (cached) renderListing(tabId, cached);
} else {
	document.querySelector<HTMLElement>("#catalog")!.hidden = false;
	if (fojikUrl && tabId !== undefined) showCategories(tabId, fojikUrl.href);
	if (!fojikUrl || (fojikUrl.pathname === "/" && !fojikUrl.searchParams.has("s"))) {
		if (fojikUrl) search.action = fojikUrl.origin + "/";
		search.hidden = false;
		search.querySelector("input")!.focus();
	}
	if (!fojikUrl) {
		openFojik.href = search.action;
		openFojik.hidden = false;
	}
	title.textContent = search.hidden ? "Browse by category" : "Find a movie or series";
	document.querySelector<HTMLElement>("#hint")!.hidden = false;
}
intro.ariaBusy = "false";
setupUploads();
