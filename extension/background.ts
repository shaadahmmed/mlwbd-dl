import { parseMovieUrl } from "../download-origins";
import { browserApi, type BrowserTab } from "./browser-api";
import { registerDownloadCacheCleanup } from "./download-cache";
import { registerUploadChecks } from "./upload-checks";

registerDownloadCacheCleanup();
registerUploadChecks();

const notifiedPages = new Map<number, string>();

async function updateMovieNotification(tabId: number, tab: BrowserTab, openPopup = false) {
	const movieUrl = parseMovieUrl(tab.url ?? "")?.href;
	if (notifiedPages.get(tabId) !== movieUrl) notifiedPages.delete(tabId);
	await browserApi.action.setBadgeText({ tabId, text: movieUrl ? "1" : "" });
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
