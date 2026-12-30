import { browserApi } from "./browser-api";

const defaults = { checkUploads: true, uploadInterval: 10, notifyUploads: true };

export async function readUploadSettings() {
	const settings = await browserApi.storage.local.get(defaults);
	if (!Number.isSafeInteger(settings.uploadInterval) || settings.uploadInterval < 1) {
		settings.uploadInterval = defaults.uploadInterval;
	}
	return settings;
}
