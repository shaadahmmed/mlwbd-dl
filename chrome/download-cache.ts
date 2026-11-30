/// <reference lib="dom" />

import type { DownloadEntry } from "../download-listing";
import type { DownloadLinks } from "../download-resolution";

type Listing = { entries: readonly DownloadEntry[]; sourceUrl: string };
export type DownloadCache = {
	movieUrl: string;
	expiresAt: number;
	listing: Listing;
	results: Partial<Record<number, DownloadLinks>>;
	selectedIndex?: number;
	expandedGroups?: number[];
};

declare const chrome: {
	alarms: {
		create(name: string, options: { when: number }): Promise<void>;
		clear(name: string): Promise<boolean>;
		onAlarm: { addListener(listener: (alarm: { name: string }) => void): void };
	};
	storage: {
		session: {
			get(key: string): Promise<Record<string, DownloadCache | undefined>>;
			set(items: Record<string, DownloadCache>): Promise<void>;
			remove(key: string): Promise<void>;
		};
	};
	tabs: {
		get(tabId: number): Promise<{ url?: string }>;
		onRemoved: { addListener(listener: (tabId: number) => void): void };
	};
};

const cachePrefix = "downloads:";
const cacheLifetime = 5 * 60_000;

async function readCache(key: string) {
	return (await chrome.storage.session.get(key))[key];
}

export async function readDownloadCache(tabId: number, movieUrl: string) {
	const cache = await readCache(cachePrefix + tabId);
	if (cache?.movieUrl === movieUrl && cache.expiresAt > Date.now()) return cache;
}

export async function cacheDownloadListing(tabId: number, movieUrl: string, listing: Listing) {
	const key = cachePrefix + tabId;
	const cache: DownloadCache = { movieUrl, listing, expiresAt: Date.now() + cacheLifetime, results: {} };
	await navigator.locks.request(key, async () => {
		await chrome.tabs.get(tabId);
		await chrome.alarms.create(key, { when: cache.expiresAt });
		await chrome.storage.session.set({ [key]: cache });
	}).catch(console.error);
	return cache;
}

export async function updateDownloadCache(
	tabId: number,
	cache: DownloadCache,
	update: (current: DownloadCache) => void,
) {
	const key = cachePrefix + tabId;
	await navigator.locks.request(key, async () => {
		const current = await readDownloadCache(tabId, cache.movieUrl);
		if (current?.expiresAt !== cache.expiresAt) return;
		update(current);
		await chrome.storage.session.set({ [key]: current });
	}).catch(console.error);
}

export function registerDownloadCacheCleanup() {
	chrome.tabs.onRemoved.addListener((tabId) => {
		const key = cachePrefix + tabId;
		void navigator.locks.request(key, async () => {
			await chrome.storage.session.remove(key);
			await chrome.alarms.clear(key);
		}).catch(console.error);
	});
	chrome.alarms.onAlarm.addListener(({ name }) => {
		if (!name.startsWith(cachePrefix)) return;
		void navigator.locks.request(name, async () => {
			const cache = await readCache(name);
			if (cache && cache.expiresAt <= Date.now()) await chrome.storage.session.remove(name);
		}).catch(console.error);
	});
}
