/// <reference lib="dom" />

import { browserApi } from "./browser-api";
import { readUploadSettings } from "./upload-settings";

const uploadSettings = document.querySelector<HTMLFieldSetElement>("#upload-settings")!;
const checkUploads = document.querySelector<HTMLInputElement>("#check-uploads")!;
const uploadInterval = document.querySelector<HTMLInputElement>("#upload-interval")!;
const notifyUploads = document.querySelector<HTMLInputElement>("#notify-uploads")!;
const notificationType = document.querySelector<HTMLSelectElement>("#upload-notification-type")!;
const uploadStatus = document.querySelector<HTMLElement>("#upload-status")!;
const settingsError = document.querySelector<HTMLElement>("#settings-error")!;

function showSettingsError(error: unknown) {
	console.error(error);
	settingsError.textContent = "Couldn’t access upload settings. Reload this page and try again.";
	settingsError.hidden = false;
}

async function displayUploadStatus() {
	const { lastUploadCheck, uploadCheckFailed } = await browserApi.storage.local.get({
		lastUploadCheck: 0, uploadCheckFailed: false,
	});
	if (!checkUploads.checked) uploadStatus.textContent = "Automatic checks are off.";
	else if (uploadCheckFailed) uploadStatus.textContent = "Couldn’t finish the last check. We’ll retry at the next interval.";
	else if (lastUploadCheck) uploadStatus.textContent = `Last checked ${new Date(lastUploadCheck).toLocaleString()}`;
	else uploadStatus.textContent = "The first check won’t send notifications for existing uploads.";
}

async function displayUploadSettings() {
	const settings = await readUploadSettings();
	checkUploads.checked = settings.checkUploads;
	notifyUploads.checked = settings.notifyUploads;
	notificationType.value = settings.uploadNotificationType;
	notificationType.disabled = !settings.checkUploads || !settings.notifyUploads;
	uploadInterval.valueAsNumber = settings.uploadInterval;
	uploadInterval.disabled = notifyUploads.disabled = !settings.checkUploads;
	uploadSettings.disabled = false;
	await displayUploadStatus();
}

uploadSettings.addEventListener("change", async ({ target }) => {
	settingsError.hidden = true;
	if (target === uploadInterval && !uploadInterval.reportValidity()) return;
	try {
		if (target === checkUploads) {
			await browserApi.storage.local.set({ checkUploads: checkUploads.checked });
		} else if (target === notifyUploads) {
			await browserApi.storage.local.set({ notifyUploads: notifyUploads.checked });
		} else if (target === notificationType) {
			await browserApi.storage.local.set({ uploadNotificationType: notificationType.value });
		} else if (target === uploadInterval) {
			await browserApi.storage.local.set({ uploadInterval: uploadInterval.valueAsNumber });
		}
	} catch (error) {
		showSettingsError(error);
		await displayUploadSettings().catch(showSettingsError);
	}
});

browserApi.storage.onChanged.addListener((changes, area) => {
	if (area !== "local") return;
	if (changes.checkUploads || changes.uploadInterval || changes.notifyUploads || changes.uploadNotificationType) {
		void displayUploadSettings().catch(showSettingsError);
	} else if (changes.lastUploadCheck || changes.uploadCheckFailed) {
		void displayUploadStatus().catch(showSettingsError);
	}
});
void displayUploadSettings().catch(showSettingsError);

const repository = "shaadahmmed/mlwbd-dl";
const { version, browser_specific_settings } = browserApi.runtime.getManifest();
document.querySelector("#installed-version")!.textContent = version;

function isNewerVersion(latest: string, installed: string) {
	const installedParts = installed.split(".").map(Number);
	for (const [index, part] of latest.split(".").map(Number).entries()) {
		const difference = part - installedParts[index]!;
		if (difference) return difference > 0;
	}
	return false;
}

if (browser_specific_settings?.gecko) {
	document.querySelector<HTMLElement>("#firefox-updates")!.hidden = false;
} else {
	const updates = document.querySelector<HTMLElement>("#github-updates")!;
	updates.hidden = false;
	const check = document.querySelector<HTMLButtonElement>("#check-update")!;
	const status = document.querySelector<HTMLElement>("#update-status")!;
	const update = document.querySelector<HTMLAnchorElement>("#update")!;
	const instructions = document.querySelector<HTMLElement>("#update-instructions")!;
	check.addEventListener("click", async () => {
		check.disabled = true;
		updates.ariaBusy = "true";
		update.hidden = true;
		instructions.hidden = true;
		status.textContent = "Checking GitHub…";
		try {
			const response = await fetch(`https://api.github.com/repos/${repository}/releases/latest`, {
				headers: { Accept: "application/vnd.github+json" },
				credentials: "omit",
				cache: "no-cache",
				redirect: "error",
				signal: AbortSignal.timeout(10_000),
			});
			if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`);
			const release: unknown = await response.json();
			if (!release || typeof release !== "object" || !("tag_name" in release)
				|| typeof release.tag_name !== "string" || !/^v(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}$/.test(release.tag_name)) {
				throw new Error("GitHub returned an invalid release tag");
			}
			const tag = release.tag_name;
			const latest = tag.slice(1);
			if (!isNewerVersion(latest, version)) {
				status.textContent = "You’re up to date.";
				return;
			}
			const releaseUrl = `https://github.com/${repository}/releases`;
			const archive = `fojik-downloads-${latest}-chrome.zip`;
			const hasArchive = "assets" in release && Array.isArray(release.assets)
				&& release.assets.some((asset) => asset?.name === archive);
			update.href = hasArchive ? `${releaseUrl}/download/${tag}/${archive}` : `${releaseUrl}/tag/${tag}`;
			status.textContent = `Version ${latest} is available.`;
			update.hidden = false;
			instructions.hidden = false;
		} catch (error) {
			console.error(error);
			status.textContent = "Couldn’t check for updates. Try again.";
		} finally {
			check.disabled = false;
			updates.ariaBusy = "false";
		}
	});
}
