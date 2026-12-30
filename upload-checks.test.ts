import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { uploadCards, type SavedUpload } from "./extension/upload-history";

function event<Args extends unknown[]>() {
	let handler: (...args: Args) => unknown;
	return {
		addListener(listener: typeof handler) { handler = listener; },
		fire(...args: Args) { return handler(...args); },
	};
}

const onInstalled = event();
const onStartup = event();
const onMessage = event<[unknown, unknown, (ok: boolean) => void]>();
const onAlarm = event<[{ name: string }]>();
const onClicked = event<[string]>();
const onChanged = event<[Record<string, { newValue: unknown }>, string]>();
const alarm = { name: "check-uploads" };
const notify = mock(async (id: string, _options: { title: string; message: string }) => id);
const openTab = mock(async (_options: { url: string }) => {});
const schedule = mock((_name: string, _options: { periodInMinutes: number }) => {});
const clear = mock(async (_name: string) => true);
let stored: Record<string, unknown>;
const local = {
	async get(defaults: object) { return structuredClone({ ...defaults, ...stored }); },
	async set(values: object) { Object.assign(stored, values); },
	async remove(keys: string[]) { for (const key of keys) delete stored[key]; },
};
Object.assign(globalThis, { chrome: {
	runtime: { onInstalled, onStartup, onMessage, getURL: (path: string) => "chrome-extension://id/" + path },
	alarms: { onAlarm, create: schedule, clear },
	storage: { local, onChanged },
	notifications: { onClicked, create: notify },
	tabs: { create: openTab },
} });
const { registerUploadChecks } = await import("./extension/upload-checks");
Reflect.deleteProperty(globalThis, "chrome");
registerUploadChecks();

function row(id: number, quality = "720p", href = "/movie/example/") {
	return `<tr id="${id}"><td>Download</td><td>server</td>
		<td><a href="${href}">One &amp; Two</a></td><td>12</td>
		<td><strong class="quality">${quality}</strong></td><td>Dual Audio</td><td>1 day</td></tr>`;
}

function titleRow(id: number) {
	return row(id, "720p", `/movie/title-${id}/`).replace("One &amp; Two", `Title ${id}`);
}

function profile(...rows: string[]) {
	return `<div id="links"><table><tbody id="item_links">${rows.join("")}</tbody></table></div>`;
}

function pagedProfile(...rows: string[]) {
	return `<div id="links"><table><tbody id="item_links">${rows.join("")}</tbody></table>
		<a class="load_list_links_profile" data-page="1" data-user="846">Load more</a></div>`;
}

function change(key: string, newValue: unknown) {
	stored[key] = newValue;
	return onChanged.fire({ [key]: { newValue } }, "local");
}

function sendMessage(message: unknown) {
	return new Promise<boolean>(resolve => {
		expect(onMessage.fire(message, {}, resolve)).toBe(true);
	});
}

beforeEach(() => {
	stored = {};
	mock.clearAllMocks();
});

afterEach(() => mock.restore());

test("install sets a silent baseline, then startup checks every new upload across pages once", async () => {
	const request = spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(profile(row(41), ...[40, 39, 38, 37].map(titleRow))))
		.mockResolvedValueOnce(new Response(pagedProfile(row(44, "1080p"), row(43))))
		.mockResolvedValueOnce(new Response(row(43) + row(41)))
		.mockResolvedValueOnce(new Response(profile(row(44).replace("1 day", "2 days").replace(">12<", ">25<"))));
	await onInstalled.fire();
	expect(schedule).toHaveBeenCalledWith(alarm.name, { periodInMinutes: 10 });
	expect(request).toHaveBeenCalledTimes(1);
	expect(request).toHaveBeenCalledWith("https://fojik.com/mlwbd/mlwbdcool/", expect.objectContaining({
		method: "GET", credentials: "omit", cache: "no-store",
	}));
	expect(notify).not.toHaveBeenCalled();

	await Promise.all([onStartup.fire(), onAlarm.fire(alarm)]);
	expect(request.mock.calls[2]?.[0]).toBe("https://fojik.com/wp-admin/admin-ajax.php");
	expect(request.mock.calls[2]?.[1]?.body?.toString()).toBe("page=1&user=846&action=next_page_link_profile");
	expect(notify.mock.calls.map(([, options]) => options.title)).toEqual([
		"New upload · 720p · Dual Audio", "New upload · 1080p · Dual Audio",
	]);
	expect(notify.mock.calls[0]![1].message).toBe("One & Two");
	expect(notify.mock.calls[0]![0]).not.toBe(notify.mock.calls[1]![0]);
	await onClicked.fire(notify.mock.calls[0]![0]);
	expect(openTab).toHaveBeenCalledWith({ url: "https://fojik.com/movie/example/" });
});

test("interval changes reschedule checks, opting out cancels them and re-enabling starts silently", async () => {
	const request = spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(profile(row(5))))
		.mockResolvedValueOnce(new Response(profile(row(6), row(5))));
	await onStartup.fire();
	await change("uploadInterval", 3);
	expect(schedule).toHaveBeenLastCalledWith(alarm.name, { periodInMinutes: 3 });
	await onAlarm.fire({ name: "downloads:42" });
	await change("checkUploads", false);
	expect(clear).toHaveBeenCalledWith(alarm.name);
	await onAlarm.fire(alarm);
	await onStartup.fire();
	expect(request).toHaveBeenCalledTimes(1);
	await change("checkUploads", true);
	expect(request).toHaveBeenCalledTimes(2);
	expect(notify).not.toHaveBeenCalled();
});

test("opting out stops an active upload check", async () => {
	const started = Promise.withResolvers<AbortSignal>();
	spyOn(globalThis, "fetch").mockImplementationOnce((async (_, options) => {
		const signal = options!.signal!;
		started.resolve(signal);
		return new Promise<Response>((_, reject) => {
			signal.addEventListener("abort", () => reject(signal.reason));
		});
	}) as typeof fetch);
	const checking = onStartup.fire();
	const signal = await started.promise;
	await change("checkUploads", false);
	await checking;
	expect(signal.aborted).toBe(true);
	expect(stored.uploadCheckFailed).toBeUndefined();
	expect(clear).toHaveBeenCalledWith(alarm.name);
});

test("muting notifications keeps checking without replaying muted uploads", async () => {
	const request = spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(profile(row(6))))
		.mockResolvedValueOnce(new Response(profile(row(7), row(6))))
		.mockResolvedValueOnce(new Response(profile(row(8, "480p", "https://untrusted.example/movie/example/"), row(7))));
	await onInstalled.fire();
	await change("notifyUploads", false);
	await onAlarm.fire(alarm);
	expect(notify).not.toHaveBeenCalled();
	await change("notifyUploads", true);
	await onAlarm.fire(alarm);
	expect(request).toHaveBeenCalledTimes(3);
	expect(notify).toHaveBeenCalledTimes(1);
	await onClicked.fire(notify.mock.calls[0]![0]);
	expect(openTab).toHaveBeenCalledWith({ url: "https://fojik.com/mlwbd/mlwbdcool/#links" });
});

test("failed or unrecognized responses preserve the last successful check for retry", async () => {
	spyOn(console, "error").mockImplementation(() => {});
	spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(profile(row(10))))
		.mockResolvedValueOnce(new Response(pagedProfile(row(11))))
		.mockResolvedValueOnce(new Response("", { status: 503 }))
		.mockResolvedValueOnce(new Response("<html>unavailable</html>"))
		.mockResolvedValueOnce(new Response(profile(row(11), row(10))));
	await onInstalled.fire();
	await onAlarm.fire(alarm);
	await onAlarm.fire(alarm);
	expect(stored.uploadCheckFailed).toBe(true);
	expect(notify).not.toHaveBeenCalled();
	await onAlarm.fire(alarm);
	expect(notify).toHaveBeenCalledTimes(1);
	expect(stored.uploadCheckFailed).toBe(false);
});

test("retrying a partially delivered batch skips notifications already sent", async () => {
	spyOn(console, "error").mockImplementation(() => {});
	const batch = profile(row(14), row(13), row(10));
	spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(profile(row(10))))
		.mockResolvedValueOnce(new Response(batch)).mockResolvedValueOnce(new Response(batch));
	notify.mockResolvedValueOnce("ok").mockRejectedValueOnce(new Error("temporarily unavailable"));
	await onInstalled.fire();
	await onAlarm.fire(alarm);
	expect(stored.uploadCheckFailed).toBe(true);
	await onAlarm.fire(alarm);
	expect(notify.mock.calls.map(([id]) => id.split(":")[1])).toEqual(["13", "14", "14"]);
	expect(stored.uploadCheckFailed).toBe(false);
});

test("Latest keeps the five newest distinct uploads across dates without alerting on install", async () => {
	const now = new Date(2026, 3, 1, 0, 15).getTime();
	spyOn(Date, "now").mockReturnValue(now);
	const page = pagedProfile(titleRow(40).replace("1 day", "Just now"), titleRow(39).replace("1 day", "10 mins"),
		titleRow(39), titleRow(38), titleRow(37), titleRow(36).replace("1 day", "2 weeks"), titleRow(35));
	const request = spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(page));
	await onInstalled.fire();
	expect(request).toHaveBeenCalledTimes(1);
	expect(stored.uploadHistory).toMatchObject([
		{ id: 40, unseen: false, addedAt: now },
		{ id: 39, unseen: false, addedAt: now - 600_000, quality: "720p", language: "Dual Audio" },
		{ id: 38, unseen: false }, { id: 37, unseen: false }, { id: 36, unseen: false },
	]);
	expect(notify).not.toHaveBeenCalled();
});

test("Re-check keeps older unseen uploads beyond the latest five until marked seen", async () => {
	const page = profile(...[48, 47, 46, 45, 44, 43, 42].map(titleRow));
	spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(new Response(profile(titleRow(42))))
		.mockResolvedValueOnce(new Response(page))
		.mockResolvedValueOnce(new Response(page));
	await onInstalled.fire();
	await change("notifyUploads", false);
	await sendMessage("check-uploads");
	expect(stored.uploadHistory).toMatchObject([48, 47, 46, 45, 44, 43].map(id => ({ id, unseen: true })));
	await sendMessage({ markUploadsSeen: [48, 47, 46, 45, 44] });
	await sendMessage("check-uploads");
	const latest = [48, 47, 46, 45, 44].map(id => ({ id, unseen: false }));
	expect(stored.uploadHistory).toMatchObject([...latest, { id: 43, unseen: true }]);
	await sendMessage({ markUploadsSeen: [43] });
	expect(stored.uploadHistory).toMatchObject(latest);
	expect(schedule).toHaveBeenCalledTimes(1);
	expect(notify).not.toHaveBeenCalled();
});

test("a manual check works while automatic checks are off and retains results on failure", async () => {
	spyOn(console, "error").mockImplementation(() => {});
	spyOn(globalThis, "fetch")
		.mockResolvedValueOnce(new Response(profile(row(5).replace("1 day", "Just now"), row(4))))
		.mockResolvedValueOnce(new Response("offline", { status: 503 }));
	await change("checkUploads", false);
	await sendMessage("check-uploads");
	expect(stored.uploadHistory).toMatchObject([{ id: 5, unseen: false }, { id: 4, unseen: false }]);
	await sendMessage("check-uploads");
	expect(stored.uploadCheckFailed).toBe(true);
	expect(stored.uploadHistory).toMatchObject([{ id: 5, unseen: false }, { id: 4, unseen: false }]);
	expect(schedule).not.toHaveBeenCalled();
	expect(notify).not.toHaveBeenCalled();
});

test("opening a notification marks only its upload seen", async () => {
	spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(profile(row(10))))
		.mockResolvedValueOnce(new Response(profile(row(11).replace("1 day", "Just now"), row(10))));
	await onInstalled.fire();
	await onAlarm.fire(alarm);
	expect(stored.uploadHistory).toMatchObject([{ id: 11, unseen: true }, { id: 10, unseen: false }]);
	await onClicked.fire(notify.mock.calls[0]![0]);
	expect(stored.uploadHistory).toMatchObject([{ id: 11, unseen: false }, { id: 10, unseen: false }]);
});

test("Latest fills five titles and collects distinct quality badges across a page boundary", async () => {
	const first = pagedProfile(...[60, 59, 58, 57].map(titleRow), row(56, "1080p"));
	const next = row(55, "720p HEVC") + row(54, "720P  hevc") + row(53, "480p") + titleRow(52);
	const request = spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(first))
		.mockResolvedValueOnce(new Response(next)).mockResolvedValueOnce(new Response(first));
	await onInstalled.fire();
	await onAlarm.fire(alarm);
	expect(request).toHaveBeenCalledTimes(3);
	const cards = uploadCards(stored.uploadHistory as SavedUpload[]);
	expect(cards.map(card => card.title)).toEqual(["Title 60", "Title 59", "Title 58", "Title 57", "One & Two"]);
	expect(cards[4]).toMatchObject({ qualities: ["1080p", "720p HEVC", "480p"], language: "Dual Audio", unseenIds: [] });
	expect(notify).not.toHaveBeenCalled();
});

test("a new quality brings one title back to Unseen and marking the card seen covers its uploads", async () => {
	const cards = () => uploadCards(stored.uploadHistory as SavedUpload[]);
	spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(profile(titleRow(21), row(20, "480p"))))
		.mockResolvedValueOnce(new Response(profile(row(23, "1080p"), row(22), titleRow(21), row(20, "480p"))))
		.mockResolvedValueOnce(new Response(profile(row(24, "4K"), row(23, "1080p"))));
	await onInstalled.fire();
	await change("notifyUploads", false);
	await sendMessage("check-uploads");
	expect(cards()).toHaveLength(2);
	expect(cards()[0]).toMatchObject({ title: "One & Two", qualities: ["1080p", "720p", "480p"], unseenIds: [23, 22] });
	await sendMessage({ markUploadsSeen: cards()[0]!.unseenIds });
	expect(cards()[0]!.unseenIds).toEqual([]);
	await onAlarm.fire(alarm);
	expect(cards()[0]).toMatchObject({ qualities: ["4K", "1080p", "720p", "480p"], unseenIds: [24] });
});

test("title cards keep seasons distinct and preserve the full release for hover", async () => {
	const page = profile(
		row(4, "1080p").replace("One &amp; Two", "Series (2026) Season 1 480p, 720p &amp; 1080p | GDrive"),
		row(3, "720p HEVC").replace("One &amp; Two", "Series (2026) Season 1 720p HEVC | GDrive"),
		row(2, "480p").replace("One &amp; Two", "Series (2026) Season 1 480p | GDrive"),
		row(1, "1080p").replace("One &amp; Two", "Series (2026) Season 2 1080p | GDrive"),
	);
	spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(page));
	await onInstalled.fire();
	expect(uploadCards(stored.uploadHistory as SavedUpload[])).toMatchObject([
		{ title: "Series (2026) · Season 1", release: "Series (2026) Season 1 480p, 720p & 1080p | GDrive", qualities: ["1080p", "720p HEVC", "480p"] },
		{ title: "Series (2026) · Season 2", qualities: ["1080p"] },
	]);
});

test("Latest counts names before applying the five-title limit, regardless of release labels", async () => {
	const page = profile(
		row(9, "1080p").replace("One &amp; Two", "Example (2026) Dual Audio WEB-DL 1080p | GDrive"),
		row(8, "720p").replace("One &amp; Two", "Example [2026] Hindi BluRay 720p | Other"),
		row(7).replace("One &amp; Two", "Example (2023) English"),
		...[6, 5, 4, 3].map(titleRow),
	);
	spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(page));
	await onInstalled.fire();
	const cards = uploadCards(stored.uploadHistory as SavedUpload[]);
	expect(cards.map(card => card.title)).toEqual(["Example (2026)", "Example (2023)", "Title 6", "Title 5", "Title 4"]);
	expect(cards[0]!.qualities).toEqual(["1080p", "720p"]);
});
