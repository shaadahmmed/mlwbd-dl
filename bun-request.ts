import { CookieJar } from "tough-cookie";
import { isDownloadUrl } from "./download-origins";
import type { DownloadRequest } from "./download-resolution";

const redirectStatuses = new Set([301, 302, 303, 307, 308]);

export function createBunRequest(): DownloadRequest {
	const cookies = new CookieJar();

	return async (destination, method, body, requestHeaders) => {
		const signal = AbortSignal.timeout(15_000);
		let url = new URL(destination);
		for (let redirects = 0; redirects <= 20; redirects++) {
			if (!isDownloadUrl(url)) throw new Error(`unsupported request origin ${url.origin}`);

			const headers = new Headers(requestHeaders);
			const cookie = cookies.getCookieStringSync(url.href);
			if (cookie) headers.set("Cookie", cookie);
			if (body === undefined) headers.delete("Content-Type");
			else if (!headers.has("Content-Type")) {
				headers.set("Content-Type", "application/x-www-form-urlencoded");
			}

			const response = await fetch(url, { method, body, headers, signal, redirect: "manual" });
			for (const value of response.headers.getSetCookie()) {
				cookies.setCookieSync(value, url.href, { ignoreError: true });
			}

			const location = response.headers.get("Location");
			if (!location || !redirectStatuses.has(response.status)) {
				return { status: response.status, url: response.url || url.href, body: await response.text() };
			}

			await response.body?.cancel();
			url = new URL(location, url);
			if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === "POST")) {
				method = "GET";
				body = undefined;
			}
		}
		throw new Error("too many redirects");
	};
}
