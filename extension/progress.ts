/// <reference lib="dom" />

import type { DownloadRequest, DownloadStep } from "../download-resolution";
import { createRequest } from "./request";

const activity = document.querySelector<HTMLElement>("#activity")!;
const content = document.querySelector<HTMLElement>("#content")!;
const step = document.querySelector<HTMLElement>("#step")!;
const cancel = document.querySelector<HTMLButtonElement>("#cancel")!;

const progress: Record<DownloadStep, [number, string]> = {
	"Movie page": [1, "Reading movie page"],
	"Download option": [1, "Opening download option"],
	"Intermediate form": [2, "Verifying download"],
	"Verification form": [2, "Verifying download"],
	"Download endpoint": [2, "Locating downloads"],
	"Download listing": [3, "Loading downloads"],
	"Download listing section": [3, "Loading more options"],
	"GDS link": [1, "Opening selected download"],
	"GDS verification form": [2, "Verifying link"],
	"GDS confirmation form": [2, "Confirming link"],
	"GDS download endpoint": [2, "Locating file"],
	"R2 download page": [3, "Fetching download links"],
};

function report(message: string, requestStep?: DownloadStep) {
	console.info(message);
	if (!requestStep) return;
	const [stage, label] = progress[requestStep];
	activity.dataset.stage = String(stage);
	if (step.textContent !== label) step.textContent = label;
}

export async function withProgress<T>(
	trigger: HTMLButtonElement,
	resolve: (request: DownloadRequest, log: typeof report) => Promise<T>,
) {
	if (!activity.hidden) return;
	const controller = new AbortController();
	cancel.onclick = () => controller.abort();
	trigger.setAttribute("aria-busy", "true");
	content.inert = true;
	activity.hidden = false;
	cancel.focus({ preventScroll: true });
	try {
		const result = await resolve(createRequest(controller.signal), report);
		// A cancelled listing request can also return the manual fallback.
		if (!controller.signal.aborted) return result;
	} catch (error) {
		if (!controller.signal.aborted) throw error;
	} finally {
		activity.hidden = true;
		content.inert = false;
		trigger.removeAttribute("aria-busy");
		if (controller.signal.aborted) trigger.focus();
	}
}
