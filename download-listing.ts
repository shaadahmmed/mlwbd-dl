import { load } from "cheerio";

type GroupKind = "version" | "season" | "batch" | "episodes" | "episode" | "quality";

export type DownloadGroup = {
	kind: GroupKind;
	label: string;
	entries: DownloadEntry[];
};

export type ListedDownload = {
	kind: "download";
	label: string;
	links: { provider: string; url: string; isGds: boolean }[];
};

export type DownloadEntry = DownloadGroup | ListedDownload;
type LinkedSection = { kind: "batch" | "episodes"; label: string; url: string };

const rows = ":is(li, p):has(strong):has(a[href])";
const headings = "blockquote, h1, h2, h3, h4, h5, h6";
const headingCandidates = `${headings}, p, em, span, strong`;
const splitQualityLabel = /^(?:\d+(?:\.\d+)?\s*[GM]i?B\s+)?(?:(?:HEVC|AVC|x26[45])\s+)?(?:\d{3,4}p|[248]K)\b/i;

function cleanText(text: string) {
	return text.replace(/\s+/g, " ").trim();
}

function groupKind(label: string, isHeading: boolean): GroupKind | undefined {
	if (!label || /^(?:note|runtime|audio)\s*:/i.test(label)) return;
	if (/^Season\s+\d+\b/i.test(label)) return "season";
	if (/^(?:Zip )?Batch\b/i.test(label)) return "batch";
	if (/^Single Episodes$/i.test(label)) return "episodes";
	if (/^Ep(?:i|isode)?\.?\s*\d+\b/i.test(label)) return "episode";
	if (/^(?:\d{3,4}p|[248]K)(?:\s+(?:HEVC|AVC|HDR|SDR|x26[45]))*$/i.test(label)) return "quality";
	if (isHeading) return "version";
}

export function readAnchorUrl(href: string | undefined, pageUrl: string) {
	const text = href?.trim();
	if (!text || text.startsWith("#")) return;
	const url = URL.parse(text, pageUrl);
	if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password) return;
	return url;
}

export function readDownloadListing(html: string, pageUrl: string) {
	const $ = load(html);
	$("script, style, template, [hidden]").remove();
	$("[style]").filter((_, element) =>
		/(?:^|;)\s*display\s*:\s*none\s*(?:!\s*important\s*)?(?:;|$)/i.test(element.attribs.style ?? ""),
	).remove();

	const mainContent = $("main .entry-content").first();
	const content = mainContent.length ? mainContent : $(".entry-content").first();
	const root = content.length ? content : $("body");
	type HtmlElements = ReturnType<typeof root.children>;
	const entries: DownloadEntry[] = [];
	const choices: ListedDownload[] = [];
	let section: DownloadGroup | undefined;
	let episode: DownloadGroup | undefined;
	let quality: DownloadGroup | undefined;

	function addGroup(kind: GroupKind, label: string) {
		const group: DownloadGroup = { kind, label, entries: [] };
		if (kind === "quality") {
			((episode ?? section)?.entries ?? entries).push(group);
			quality = group;
		} else if (kind === "episode") {
			(section?.entries ?? entries).push(group);
			episode = group;
			quality = undefined;
		} else {
			entries.push(group);
			section = group;
			episode = undefined;
			quality = undefined;
		}
	}

	function precedingQualityLabel(row: HtmlElements) {
		let previous = row.prev();
		if (previous.is("hr")) previous = previous.prev();
		if (!previous.is("p:has(strong)") || previous.find("a").length) return;
		const label = cleanText(previous.text()).replace(/\uFFFD+$/, "").trimEnd();
		if (splitQualityLabel.test(label)) return label;
	}

	function addDownload(row: HtmlElements) {
		const element = row[0];
		const label = row.find("strong").toArray()
			.filter((strong) => $(strong).closest(rows)[0] === element && !$(strong).parents("a").length)
			.map((strong) => {
				const text = $(strong).clone();
				text.find("a").remove();
				return cleanText(text.text()).replace(/\s*[:|]\s*(?:\|.*)?$/, "");
			})
			.find(Boolean) ?? precedingQualityLabel(row);
		if (!label || /^(?:note|runtime|audio)\s*:/i.test(label)) return;

		const links: ListedDownload["links"] = [];
		for (const anchor of row.find("a[href]")) {
			const link = $(anchor);
			if (link.closest(rows)[0] !== element) continue;
			const url = readAnchorUrl(link.attr("href"), pageUrl);
			if (!url) continue;
			const title = cleanText(link.attr("title") ?? "");
			const provider = cleanText(link.text()) || title;
			const isGds = /\bGDS\b/i.test(`${provider} ${title}`);
			links.push({ provider, url: url.href, isGds });
		}
		if (!links.length) return;

		const siblings = (quality ?? episode ?? section)?.entries ?? entries;
		const previous = siblings.find((entry): entry is ListedDownload =>
			entry.kind === "download" && entry.label === label &&
			(links.every((link) => entry.links.some(({ url }) => url === link.url)) ||
				entry.links.every((link) => links.some(({ url }) => url === link.url))),
		);
		if (previous) {
			for (const link of links) {
				const existing = previous.links.find(({ url }) => url === link.url);
				if (!existing) previous.links.push(link);
				else if (link.isGds) Object.assign(existing, link);
			}
			return;
		}

		const download: ListedDownload = { kind: "download", label, links };
		siblings.push(download);
		choices.push(download);
	}

	function walk(container: HtmlElements) {
		for (const element of container.children()) {
			const child = $(element);
			if (child.is(rows)) {
				addDownload(child);
			} else if (child.is(headingCandidates) && !child.closest("a").length &&
				!child.parents(rows).length && !child.find("a[href]").length) {
				const label = cleanText(child.text());
				const kind = groupKind(label, child.is(headings));
				if (kind) {
					addGroup(kind, label);
					continue;
				}
			}
			walk(child);
		}
	}

	walk(root);

	const linkedSections: LinkedSection[] = [];
	if (!choices.length) {
		const source = new URL(pageUrl);
		source.hash = "";
		for (const anchor of root.find(`:is(${headings}) a[href]`)) {
			const link = $(anchor);
			const label = cleanText(link.text());
			const kind = /^(?:Zip )?Batch$/i.test(label) ? "batch" : /^Single Episodes$/i.test(label) ? "episodes" : undefined;
			if (!kind) continue;
			const url = readAnchorUrl(link.attr("href"), pageUrl);
			if (!url || url.origin !== source.origin) continue;
			url.hash = "";
			if (url.href !== source.href) linkedSections.push({ kind, label, url: url.href });
		}
	}
	return { entries: nonemptyGroups(entries), choices, linkedSections };
}

function nonemptyGroups(entries: DownloadEntry[]): DownloadEntry[] {
	return entries.filter((entry) => {
		if (entry.kind === "download") return true;
		entry.entries = nonemptyGroups(entry.entries);
		return entry.entries.length > 0;
	});
}
