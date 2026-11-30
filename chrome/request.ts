/// <reference lib="dom" />

import type { DownloadRequest } from "../download-resolution";

type HeaderRule = {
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
	runtime: { id: string };
	declarativeNetRequest: {
		updateSessionRules(options: { removeRuleIds: number[]; addRules?: HeaderRule[] }): Promise<void>;
	};
};

const headerRuleId = 1;

export const request: DownloadRequest = (url, method, body, requestHeaders) =>
	navigator.locks.request("download-request", async () => {
		const headers = new Headers(requestHeaders);
		if (body !== undefined && !headers.has("Content-Type")) {
			headers.set("Content-Type", "application/x-www-form-urlencoded");
		}

		// Fetch leaves Origin and Referer under browser control.
		const rewrittenHeaders = ["Origin", "Referer"].flatMap((header) => {
			const value = headers.get(header);
			headers.delete(header);
			return value === null ? [] : [{ header, operation: "set" as const, value }];
		});
		const removeRuleIds = [headerRuleId];
		const rules = chrome.declarativeNetRequest;
		await rules.updateSessionRules({
			removeRuleIds,
			addRules: rewrittenHeaders.length ? [{
				id: headerRuleId,
				action: { type: "modifyHeaders", requestHeaders: rewrittenHeaders },
				condition: {
					initiatorDomains: [chrome.runtime.id],
					regexFilter: `^${url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`,
					isUrlFilterCaseSensitive: true,
					requestMethods: [method === "GET" ? "get" : "post"],
					resourceTypes: ["xmlhttprequest"],
				},
			}] : [],
		});
		try {
			const response = await fetch(url, {
				method,
				body,
				headers,
				credentials: "include",
				signal: AbortSignal.timeout(15_000),
			});
			return { status: response.status, url: response.url, body: await response.text() };
		} finally {
			if (rewrittenHeaders.length) await rules.updateSessionRules({ removeRuleIds });
		}
	});
