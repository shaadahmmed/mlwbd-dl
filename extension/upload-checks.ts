import { parseMovieUrl } from "../download-origins";
import { browserApi } from "./browser-api";
import { latestTitleLimit, mergeUploads, profileUrl, trimUploadHistory, uploadsByTitle, type SavedUpload } from "./upload-history";
import { readUploadSettings } from "./upload-settings";
import { readUploads } from "./uploads";

const alarmName = "check-uploads";
const { local } = browserApi.storage;

async function openUnseenUploads() {
	if (!browserApi.action.openPopup) return;
	const [tab] = await browserApi.tabs.query({ active: true, lastFocusedWindow: true });
	if (tab?.id === undefined) return;
	await browserApi.action.setPopup({ tabId: tab.id, popup: "popup.html#unseen" });
	try {
		await browserApi.action.openPopup({ windowId: tab.windowId });
	} finally {
		await browserApi.action.setPopup({ tabId: tab.id, popup: "popup.html" });
	}
}

async function checkUploads(notify: boolean, signal: AbortSignal) {
	const { latestUploadId, uploadHistory } = await local.get({
		latestUploadId: 0, uploadHistory: [] as SavedUpload[],
	});
	const uploads = await readUploads(latestUploadId, signal, uploadsByTitle(uploadHistory).size < latestTitleLimit);
	const latest = uploads.at(-1)?.id ?? 0;
	const history = mergeUploads(uploadHistory, uploads, latestUploadId);
	await local.set({ uploadHistory: history });

	if (notify && latestUploadId) {
		const fresh = uploads.filter(upload => upload.id > latestUploadId);
		for (const [index, upload] of fresh.entries()) {
			// Firefox can drop notifications created in rapid succession.
			if (index) await new Promise(resolve => setTimeout(resolve, 500));
			const settings = await readUploadSettings();
			if (signal.aborted || !settings.checkUploads) return;
			if (!settings.notifyUploads) break;
			// A desktop notification retry can include uploads already shown in the popup.
			if (index === 0 && settings.uploadNotificationType !== "desktop" && latest > (uploadHistory[0]?.id ?? 0)) {
				await openUnseenUploads().catch(() => {
					// Browsers can block automatic popups. The toolbar dot stays visible.
				});
			}
			if (settings.uploadNotificationType === "popup") break;
			const id = `upload:${upload.id}:`;
			const target = upload.movieUrl ?? "";
			await browserApi.notifications.create(id.length + target.length <= 500 ? id + target : id, {
				type: "basic",
				iconUrl: browserApi.runtime.getURL("icons/icon-128.png"),
				title: ["New upload", upload.quality, upload.language].filter(Boolean).join(" · "),
				message: upload.title,
			});
			// A retry after an interrupted batch starts with the first undelivered upload.
			await local.set({ latestUploadId: upload.id });
		}
	}
	await local.set({
		latestUploadId: Math.max(latest, latestUploadId),
		lastUploadCheck: Date.now(),
		uploadCheckFailed: false,
	});
}

export function registerUploadChecks() {
	// Startup, settings changes and an overdue alarm can arrive together.
	let pending = Promise.resolve();
	let controller = new AbortController();
	function run(trigger: "start" | "resume" | "alarm" | "reschedule" | "stop" | "manual") {
		if (trigger === "stop") {
			controller.abort();
			controller = new AbortController();
		}
		const { signal } = controller;
		pending = pending.then(async () => {
			if (signal.aborted) return;
			const { checkUploads: enabled, uploadInterval, notifyUploads } = await readUploadSettings();
			if ((!enabled && trigger !== "manual") || trigger === "stop") {
				await browserApi.alarms.clear(alarmName);
				if (trigger === "stop") await local.remove(["latestUploadId", "lastUploadCheck", "uploadCheckFailed"]);
				return;
			}
			// A manual check while paused must not turn into a backlog of alerts.
			if (trigger === "resume") await local.remove(["latestUploadId"]);
			if (trigger === "start" || trigger === "resume" || trigger === "reschedule") {
				await browserApi.alarms.create(alarmName, { periodInMinutes: uploadInterval });
			}
			if (trigger !== "reschedule") await checkUploads(enabled && notifyUploads, signal);
		}).catch(async error => {
			if (signal.aborted) return;
			console.error(error);
			await local.set({ uploadCheckFailed: true });
		}).catch(console.error);
		return pending;
	}

	function markSeen(ids: number[]) {
		const update = pending.then(async () => {
			const { uploadHistory } = await local.get({ uploadHistory: [] as SavedUpload[] });
			const selected = new Set(ids);
			for (const upload of uploadHistory) {
				if (selected.has(upload.id)) upload.unseen = false;
			}
			await local.set({ uploadHistory: trimUploadHistory(uploadHistory) });
		});
		pending = update.catch(console.error);
		return update;
	}

	browserApi.runtime.onMessage.addListener((message, _sender, respond) => {
		if (message === alarmName) {
			void run("manual").then(() => respond(true));
		} else if (message && typeof message === "object" && "markUploadsSeen" in message
			&& Array.isArray(message.markUploadsSeen) && message.markUploadsSeen.every(Number.isSafeInteger)) {
			void markSeen(message.markUploadsSeen).then(() => respond(true), () => respond(false));
		} else return;
		return true;
	});
	browserApi.runtime.onStartup.addListener(() => run("start"));
	browserApi.runtime.onInstalled.addListener(() => run("start"));
	browserApi.alarms.onAlarm.addListener(({ name }) => {
		if (name === alarmName) return run("alarm");
	});
	browserApi.storage.onChanged.addListener((changes, area) => {
		if (area !== "local") return;
		const enabled = changes.checkUploads;
		const interval = changes.uploadInterval;
		if (enabled && enabled.oldValue !== enabled.newValue) return run(enabled.newValue === false ? "stop" : "resume");
		if (interval && interval.oldValue !== interval.newValue) return run("reschedule");
	});
	browserApi.notifications.onClicked.addListener(id => {
		const match = /^upload:(\d+):(.*)$/.exec(id);
		if (!match) return;
		const url = parseMovieUrl(match[2]!)?.href ?? profileUrl + "#links";
		return browserApi.tabs.create({ url }).then(() => markSeen([Number(match[1])])).catch(console.error);
	});
}
