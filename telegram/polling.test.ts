import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Update } from "./bot";
import { pollTelegram } from "./polling";

function message(update_id: number, id: number): Update {
	return { update_id, message: { chat: { id, type: "private" }, from: { id }, text: "/start" } };
}

test("polling accepts new updates while another chat is busy and preserves order within a chat", async () => {
	const dir = await mkdtemp(join(tmpdir(), "fojik-inbox-"));
	try {
		const stop = new AbortController();
		const release = Promise.withResolvers<void>();
		const otherChatFinished = Promise.withResolvers<void>();
		const allFinished = Promise.withResolvers<void>();
		const handled: number[] = [];
		const running = pollTelegram(join(dir, "inbox.sqlite"), async (_, body) => {
			if (body?.offset === undefined) return [message(10, 1), message(11, 1)];
			if (body.offset === 12) return [message(12, 2)];
			await otherChatFinished.promise;
			expect(handled).toEqual([12]);
			release.resolve();
			await allFinished.promise;
			return [];
		}, async update => {
			if (update.update_id === 10) await release.promise;
			handled.push(update.update_id);
			if (update.update_id === 12) otherChatFinished.resolve();
			if (update.update_id === 11) {
				stop.abort();
				allFinished.resolve();
			}
		}, { signal: stop.signal });
		await running;
		expect(handled).toEqual([12, 10, 11]);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test("restart resumes unstarted updates and ignores Telegram replays of claimed work", async () => {
	const dir = await mkdtemp(join(tmpdir(), "fojik-inbox-"));
	try {
		const path = join(dir, "inbox.sqlite");
		const received = [message(10, 1), message(11, 1)];
		const firstStop = new AbortController();
		const started = Promise.withResolvers<void>();
		const handled: number[] = [];
		await pollTelegram(path, async (_, body) => {
			if (body?.offset === undefined) return received;
			await started.promise;
			expect(body.offset).toBe(12);
			firstStop.abort();
			return [];
		}, async update => {
			handled.push(update.update_id);
			started.resolve();
			await new Promise<void>(resolve => firstStop.signal.addEventListener("abort", () => resolve(), { once: true }));
		}, { signal: firstStop.signal });
		expect(handled).toEqual([10]);

		const secondStop = new AbortController();
		const resumed = Promise.withResolvers<void>();
		let requests = 0;
		await pollTelegram(path, async (_, body) => {
			expect(body?.offset).toBe(12);
			if (++requests === 1) return received;
			await resumed.promise;
			secondStop.abort();
			return [];
		}, async update => {
			handled.push(update.update_id);
			resumed.resolve();
		}, { signal: secondStop.signal });
		expect(handled).toEqual([10, 11]);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
