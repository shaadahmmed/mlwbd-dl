import { browserApi } from "./browser-api";

const defaults = { checkUploads: true, uploadInterval: 10, notifyUploads: true, uploadNotificationType: "popup" };

export async function readUploadSettings() {
	const settings = await browserApi.storage.local.get(defaults);
	if (!Number.isSafeInteger(settings.uploadInterval) || settings.uploadInterval < 1) {
		settings.uploadInterval = defaults.uploadInterval;
	}
	if (!["popup", "desktop", "both"].includes(settings.uploadNotificationType)) {
		settings.uploadNotificationType = defaults.uploadNotificationType;
	}
	return settings;
}
