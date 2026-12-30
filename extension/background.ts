import { parseMovieUrl } from "../download-origins";
import { browserApi, type BrowserTab } from "./browser-api";
import { registerDownloadCacheCleanup } from "./download-cache";
import { registerUploadChecks } from "./upload-checks";
import type { SavedUpload } from "./upload-history";

registerDownloadCacheCleanup();
registerUploadChecks();

const notifiedPages = new Map<number, string>();
let hasUnseenUploads: boolean | undefined;

function setTabBadge(tabId: number, movie: boolean) {
	// A null tab override inherits the toolbar's global unseen dot.
	return browserApi.action.setBadgeText({ tabId, text: movie && !hasUnseenUploads ? "1" : null });
}

async function updateUploadBadge(history: SavedUpload[]) {
	const unseen = history.some(upload => upload.unseen);
	if (hasUnseenUploads === unseen) return;
	hasUnseenUploads = unseen;
	await browserApi.action.setBadgeText({ text: unseen ? "●" : "" });
	for (const tab of await browserApi.tabs.query({})) {
		if (tab.id !== undefined && parseMovieUrl(tab.url ?? "")) {
			void setTabBadge(tab.id, true).catch(console.error);
		}
	}
}

browserApi.storage.onChanged.addListener((changes, area) => {
	if (area === "local" && changes.uploadHistory) {
		return updateUploadBadge((changes.uploadHistory.newValue ?? []) as SavedUpload[]).catch(console.error);
	}
});
void browserApi.storage.local.get({ uploadHistory: [] as SavedUpload[] })
	.then(({ uploadHistory }) => updateUploadBadge(uploadHistory)).catch(console.error);

async function updateMovieNotification(tabId: number, tab: BrowserTab, openPopup = false) {
	const movieUrl = parseMovieUrl(tab.url ?? "")?.href;
	if (notifiedPages.get(tabId) !== movieUrl) notifiedPages.delete(tabId);
	await setTabBadge(tabId, !!movieUrl);
	if (!movieUrl || !openPopup || !tab.active || !browserApi.action.openPopup) return;
	const [current] = await browserApi.tabs.query({ active: true, lastFocusedWindow: true });
	if (current?.id !== tabId || current.status !== "complete" || parseMovieUrl(current.url ?? "")?.href !== movieUrl) return;
	if (notifiedPages.get(tabId) === movieUrl) return;
	notifiedPages.set(tabId, movieUrl);
	await browserApi.action.openPopup({ windowId: current.windowId }).catch(() => {
		// The toolbar badge remains available when the browser declines to open the popup.
		if (notifiedPages.get(tabId) === movieUrl) notifiedPages.delete(tabId);
	});
}

browserApi.tabs.onUpdated.addListener((tabId, changes, tab) => {
	if (changes.url === undefined && changes.status !== "complete") return;
	void updateMovieNotification(tabId, tab, tab.status === "complete").catch(console.error);
});

browserApi.tabs.onActivated.addListener(({ tabId }) => {
	void browserApi.tabs.get(tabId).then((tab) => updateMovieNotification(tabId, tab)).catch(console.error);
});

browserApi.tabs.onRemoved.addListener((tabId) => notifiedPages.delete(tabId));
