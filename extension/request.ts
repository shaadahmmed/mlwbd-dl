/// <reference lib="dom" />

import type { DownloadRequest } from "../download-resolution";
import { browserApi } from "./browser-api";

const headerRuleId = 1;
const extensionHost = new URL(browserApi.runtime.getURL("")).hostname;

export function createRequest(signal: AbortSignal): DownloadRequest {
	return (url, method, body, requestHeaders) => navigator.locks.request("download-request", { signal }, async () => {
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
		const rules = browserApi.declarativeNetRequest;
		await rules.updateSessionRules({
			removeRuleIds,
			addRules: rewrittenHeaders.length ? [{
				id: headerRuleId,
				action: { type: "modifyHeaders", requestHeaders: rewrittenHeaders },
				condition: {
					initiatorDomains: [extensionHost],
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
				signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
			});
			return { status: response.status, url: response.url, body: await response.text() };
		} finally {
			if (rewrittenHeaders.length) await rules.updateSessionRules({ removeRuleIds });
		}
	});
}
