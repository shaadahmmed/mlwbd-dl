/// <reference lib="dom" />

import { browserApi } from "./browser-api";
import { latestTitleLimit, profileUrl, uploadCards, type SavedUpload, type UploadCard } from "./upload-history";

function age(addedAt?: number) {
	if (addedAt === undefined) return "";
	const minutes = Math.round((Date.now() - addedAt) / 60_000);
	if (minutes < 1) return "Just now";
	if (minutes < 60) return `${minutes} min ago`;
	if (minutes < 1440) return `${Math.floor(minutes / 60)} hr ago`;
	return new Date(addedAt).toLocaleDateString();
}

export function setupUploads() {
	const home = document.querySelector<HTMLElement>("#home")!;
	const panel = document.querySelector<HTMLElement>("#uploads")!;
	const toggle = document.querySelector<HTMLButtonElement>("#toggle-uploads")!;
	const badge = document.querySelector<HTMLElement>("#upload-badge")!;
	const feedback = document.querySelector<HTMLElement>("#upload-feedback")!;
	const recheck = document.querySelector<HTMLButtonElement>("#recheck")!;
	const latest = document.querySelector<HTMLButtonElement>("#latest")!;
	const unseen = document.querySelector<HTMLButtonElement>("#unseen")!;
	const list = document.querySelector<HTMLUListElement>("#upload-list")!;
	const empty = document.querySelector<HTMLElement>("#upload-empty")!;
	const markAll = document.querySelector<HTMLButtonElement>("#mark-seen")!;

	function showError(error: unknown) {
		console.error(error);
		feedback.textContent = "Couldn’t update uploads. Try again.";
	}

	async function markSeen(ids: number[]) {
		try {
			if (!await browserApi.runtime.sendMessage({ markUploadsSeen: ids })) throw new Error("Couldn’t mark uploads seen");
		} catch (error) {
			showError(error);
		}
	}

	function uploadRow(upload: UploadCard) {
		const row = document.createElement("li");
		const link = document.createElement("a");
		link.href = upload.movieUrl ?? profileUrl + "#links";
		link.title = upload.release;
		link.target = "_blank";
		link.rel = "noopener noreferrer";
		const title = document.createElement("strong");
		title.textContent = upload.title;
		link.append(title);
		if (upload.qualities.length) {
			const badges = document.createElement("span");
			badges.className = "upload-qualities";
			for (const quality of upload.qualities) {
				const badge = document.createElement("span");
				badge.textContent = quality;
				badges.append(badge);
			}
			link.append(badges);
		}
		const added = document.createElement("small");
		added.className = "upload-age";
		added.textContent = age(upload.addedAt);
		const language = document.createElement("small");
		language.className = "upload-language";
		language.textContent = upload.language;
		link.append(added, language);
		row.append(link);
		if (upload.unseenIds.length) {
			row.className = "unseen";
			link.onclick = () => { void markSeen(upload.unseenIds); };
			const mark = document.createElement("button");
			mark.className = "icon-button";
			mark.title = "Mark seen";
			mark.ariaLabel = `Mark ${upload.title} seen`;
			mark.textContent = "✓";
			mark.onclick = () => markSeen(upload.unseenIds);
			row.append(mark);
		}
		return row;
	}

	async function render() {
		const { uploadHistory, lastUploadCheck, uploadCheckFailed, checkUploads } = await browserApi.storage.local.get({
			uploadHistory: [] as SavedUpload[], lastUploadCheck: 0, uploadCheckFailed: false, checkUploads: true,
		});
		const cards = uploadCards(uploadHistory);
		const unread = cards.filter(card => card.unseenIds.length);
		badge.hidden = unread.length === 0;
		badge.textContent = String(unread.length);
		badge.ariaLabel = `${unread.length} unseen`;
		if (panel.hidden) return;

		const current = cards.slice(0, latestTitleLimit);
		const onlyUnseen = unseen.ariaPressed === "true";
		const rows = onlyUnseen ? unread : current;
		latest.querySelector("span")!.textContent = String(current.length);
		unseen.querySelector("span")!.textContent = String(unread.length);
		markAll.hidden = !onlyUnseen || !unread.length;
		markAll.onclick = () => markSeen(unread.flatMap(card => card.unseenIds));
		list.replaceChildren(...rows.map(uploadRow));
		empty.hidden = rows.length > 0;
		empty.textContent = onlyUnseen ? "You’re all caught up." : lastUploadCheck
			? "No uploads found." : "Select Re-check to load the latest uploads.";
		if (recheck.disabled) feedback.textContent = "Checking Fojik…";
		else if (uploadCheckFailed) feedback.textContent = "Last check failed. Try again.";
		else if (lastUploadCheck) feedback.textContent = "Checked " + new Date(lastUploadCheck).toLocaleString([], {
			month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
		});
		else feedback.textContent = checkUploads ? "Waiting for first check" : "Automatic checks are off";
	}

	function refresh() {
		void render().catch(showError);
	}

	function showUploads(show: boolean) {
		panel.hidden = !show;
		home.hidden = show;
		toggle.ariaExpanded = String(show);
	}

	function selectFilter(filter: HTMLButtonElement) {
		latest.ariaPressed = String(filter === latest);
		unseen.ariaPressed = String(filter === unseen);
		list.scrollTop = 0;
	}

	toggle.onclick = () => {
		showUploads(!!panel.hidden);
		refresh();
	};
	for (const filter of [latest, unseen]) {
		filter.onclick = () => {
			selectFilter(filter);
			refresh();
		};
	}
	recheck.onclick = async () => {
		recheck.disabled = true;
		feedback.textContent = "Checking Fojik…";
		try {
			await browserApi.runtime.sendMessage("check-uploads");
			refresh();
		} catch (error) {
			showError(error);
		} finally {
			recheck.disabled = false;
		}
	};
	browserApi.storage.onChanged.addListener((changes, area) => {
		if (area === "local" && (changes.uploadHistory || changes.lastUploadCheck || changes.uploadCheckFailed)) refresh();
	});
	if (location.hash === "#unseen") {
		showUploads(true);
		selectFilter(unseen);
	}
	refresh();
}
