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

declare const chrome: {
	alarms: {
		create(name: string, options: { when: number }): void | Promise<void>;
		clear(name: string): Promise<boolean>;
		onAlarm: { addListener(listener: (alarm: { name: string }) => void): void };
	};
	declarativeNetRequest: {
		updateSessionRules(options: { removeRuleIds: number[]; addRules?: HeaderRule[] }): Promise<void>;
	};
	runtime: { getURL(path: string): string };
	storage: {
		session: {
			get<T>(key: string): Promise<Record<string, T | undefined>>;
			set(items: Record<string, unknown>): Promise<void>;
			remove(key: string): Promise<void>;
		};
	};
	tabs: {
		get(tabId: number): Promise<{ url?: string }>;
		query(options: { active: boolean; currentWindow: boolean }): Promise<{ id?: number; url?: string }[]>;
		onRemoved: { addListener(listener: (tabId: number) => void): void };
	};
};
declare const browser: typeof chrome | undefined;

export const browserApi = typeof browser === "undefined" ? chrome : browser;
