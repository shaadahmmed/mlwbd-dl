export type HeaderRule = {
	id: number;
	action: {
		type: "modifyHeaders";
		requestHeaders: { header: string; operation: "set"; value: string }[];
	};
	condition: {
		initiatorDomains: string[];
		regexFilter: string;
		isUrlFilterCaseSensitive: true;
		requestMethods: ("get" | "post")[];
		resourceTypes: ["xmlhttprequest"];
	};
};

export type BrowserTab = {
	id?: number;
	url?: string;
	title?: string;
	active: boolean;
	status?: string;
	windowId: number;
};

declare const chrome: {
	action: {
		setBadgeText(options: { tabId: number; text: string }): Promise<void>;
		openPopup?(options: { windowId: number }): Promise<void>;
	};
	alarms: {
		create(name: string, options: { when: number }): void | Promise<void>;
		clear(name: string): Promise<boolean>;
		onAlarm: { addListener(listener: (alarm: { name: string }) => void): void };
	};
	declarativeNetRequest: {
		updateSessionRules(options: { removeRuleIds: number[]; addRules?: HeaderRule[] }): Promise<void>;
	};
	runtime: {
		getURL(path: string): string;
		getManifest(): { version: string; browser_specific_settings?: { gecko?: object } };
	};
	scripting: {
		executeScript<Args extends unknown[], Result>(options: {
			target: { tabId: number };
			func: (...args: Args) => Result;
			args: Args;
		}): Promise<{ result?: Result }[]>;
	};
	storage: {
		session: {
			get<T>(key: string): Promise<Record<string, T | undefined>>;
			set(items: Record<string, unknown>): Promise<void>;
			remove(key: string): Promise<void>;
		};
	};
	tabs: {
		get(tabId: number): Promise<BrowserTab>;
		query(options: { active?: boolean; currentWindow?: boolean; lastFocusedWindow?: boolean }): Promise<BrowserTab[]>;
		update(tabId: number, options: { url: string }): Promise<BrowserTab>;
		onActivated: { addListener(listener: (info: { tabId: number }) => void): void };
		onUpdated: { addListener(listener: (tabId: number, changes: { url?: string; status?: string }, tab: BrowserTab) => void): void };
		onRemoved: { addListener(listener: (tabId: number) => void): void };
	};
};
declare const browser: typeof chrome | undefined;

export const browserApi = typeof browser === "undefined" ? chrome : browser;
