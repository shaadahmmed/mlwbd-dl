/// <reference lib="dom" />

import type { DownloadEntry } from "../download-listing";
import type { DownloadLinks } from "../download-resolution";
import { browserApi } from "./browser-api";

type Listing = { entries: readonly DownloadEntry[]; sourceUrl: string };
export type DownloadCache = {
	movieUrl: string;
	expiresAt: number;
	listing: Listing;
	results: Partial<Record<number, DownloadLinks>>;
	selectedIndex?: number;
	expandedGroups?: number[];
};

const cachePrefix = "downloads:";
const cacheLifetime = 5 * 60_000;

async function readCache(key: string) {
	return (await browserApi.storage.session.get<DownloadCache>(key))[key];
}

export async function readDownloadCache(tabId: number, movieUrl: string) {
	const cache = await readCache(cachePrefix + tabId);
	if (cache?.movieUrl === movieUrl && cache.expiresAt > Date.now()) return cache;
}

export function cacheDownloadListing(tabId: number, movieUrl: string, listing: Listing) {
	const key = cachePrefix + tabId;
	const cache: DownloadCache = { movieUrl, listing, expiresAt: Date.now() + cacheLifetime, results: {} };
	// Queue storage writes in order without delaying the popup.
	void navigator.locks.request(key, async () => {
		await browserApi.tabs.get(tabId);
		await browserApi.alarms.create(key, { when: cache.expiresAt });
		await browserApi.storage.session.set({ [key]: cache });
	}).catch(console.error);
	return cache;
}

export function updateDownloadCache(
	tabId: number,
	cache: DownloadCache,
	update: (current: DownloadCache) => void,
) {
	const key = cachePrefix + tabId;
	void navigator.locks.request(key, async () => {
		const current = await readDownloadCache(tabId, cache.movieUrl);
		if (current?.expiresAt !== cache.expiresAt) return;
		update(current);
		await browserApi.storage.session.set({ [key]: current });
	}).catch(console.error);
}

export function registerDownloadCacheCleanup() {
	browserApi.tabs.onRemoved.addListener((tabId) => {
		const key = cachePrefix + tabId;
		void navigator.locks.request(key, async () => {
			await browserApi.storage.session.remove(key);
			await browserApi.alarms.clear(key);
		}).catch(console.error);
	});
	browserApi.alarms.onAlarm.addListener(({ name }) => {
		if (!name.startsWith(cachePrefix)) return;
		void navigator.locks.request(name, async () => {
			const cache = await readCache(name);
			if (cache && cache.expiresAt <= Date.now()) await browserApi.storage.session.remove(name);
		}).catch(console.error);
	});
}
