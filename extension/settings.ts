/// <reference lib="dom" />

import { browserApi } from "./browser-api";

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
