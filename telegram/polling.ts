import { Database } from "bun:sqlite";
import { open } from "node:fs/promises";
import { TelegramError } from "./api";
import type { TelegramCall, Update } from "./bot";

type Job = { chat: number; update: Update };
type Checkpoint = { offset: number; received_at: number };
const capacity = 100;
const parallelChats = 4;
// Telegram can restart its update ID sequence after a week of inactivity.
const offsetLifetime = 6 * 24 * 60 * 60_000;

function privateChatId(update: Update) {
	const chat = (update.callback_query ? update.callback_query.message : update.message)?.chat;
	return chat?.type === "private" ? chat.id : undefined;
}

export async function pollTelegram(
	path: string,
	call: TelegramCall,
	handle: (update: Update) => Promise<void>,
	{ signal, report = (_message: string) => {} }: { signal?: AbortSignal; report?: (message: string) => void } = {},
) {
	await (await open(path, "a", 0o600)).close();
	const database = new Database(path, { strict: true });
	const active = new Map<number, Promise<void>>();
	let stopping = false;
	try {
		database.exec(
			"PRAGMA secure_delete = ON;" +
			"CREATE TABLE IF NOT EXISTS inbox (id INTEGER PRIMARY KEY, chat INTEGER NOT NULL, payload TEXT NOT NULL);" +
			"CREATE TABLE IF NOT EXISTS checkpoint (id INTEGER PRIMARY KEY CHECK (id = 1), offset INTEGER NOT NULL, received_at INTEGER NOT NULL);",
		);
		const load = database.query<{ chat: number; payload: string }, []>("SELECT chat, payload FROM inbox ORDER BY id");
		const queue: Job[] = load.all().map(({ chat, payload }) => ({ chat, update: JSON.parse(payload) as Update }));
		const insert = database.query("INSERT INTO inbox (id, chat, payload) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING");
		const claim = database.query("DELETE FROM inbox WHERE id = ?");
		let checkpoint = database.query<Checkpoint, []>("SELECT offset, received_at FROM checkpoint WHERE id = 1").get();
		const save = database.query("INSERT OR REPLACE INTO checkpoint (id, offset, received_at) VALUES (1, ?, ?)");
		const enqueue = database.transaction((updates: Update[], offset: number | undefined) => {
			const received = updates.filter(update => offset === undefined || update.update_id >= offset)
				.sort((first, second) => first.update_id - second.update_id);
			const jobs: Job[] = [];
			for (const update of received) {
				const chat = privateChatId(update);
				if (chat !== undefined && insert.run(update.update_id, chat, JSON.stringify(update)).changes) {
					jobs.push({ chat, update });
				}
			}
			const last = received.at(-1);
			if (last) {
				checkpoint = { offset: last.update_id + 1, received_at: Date.now() };
				save.run(checkpoint.offset, checkpoint.received_at);
			}
			return jobs;
		});

		let storageFailure: Error | undefined;
		function startReady() {
			while (!stopping && !signal?.aborted && !storageFailure && active.size < parallelChats) {
				const index = queue.findIndex(({ chat }) => !active.has(chat));
				if (index === -1) break;
				const { chat, update } = queue.splice(index, 1)[0]!;
				try {
					// Claim before replying. Telegram offers no idempotency key for message sends.
					if (!claim.run(update.update_id).changes) continue;
				} catch (cause) {
					storageFailure = new Error("Could not save Telegram update progress.", { cause });
					break;
				}
				const work = Promise.resolve().then(() => handle(update))
					.catch(() => report("Telegram: could not handle update " + update.update_id))
					.then(() => {
						active.delete(chat);
						startReady();
					});
				active.set(chat, work);
			}
		}

		startReady();
		while (!signal?.aborted) {
			if (storageFailure) throw storageFailure;
			const limit = capacity - queue.length - active.size;
			if (limit <= 0) {
				await Promise.race(active.values());
				continue;
			}
			const offset = checkpoint && Date.now() - checkpoint.received_at < offsetLifetime
				? checkpoint.offset : undefined;
			let updates: Update[];
			try {
				updates = await call("getUpdates", {
					offset, limit, timeout: 25, allowed_updates: ["message", "callback_query"],
				}) as Update[];
			} catch (error) {
				if (error instanceof TelegramError) {
					if (error.status === 409) throw new Error("Telegram polling is already active or a webhook was registered.");
					if (error.status === 401 || error.status === 403) throw error;
				}
				report(error instanceof TelegramError ? error.message : "Telegram polling failed.");
				await Bun.sleep(error instanceof TelegramError && error.retryAfter > 0 ? error.retryAfter * 1000 : 2000);
				continue;
			}
			queue.push(...enqueue(updates, offset));
			startReady();
		}
		if (storageFailure) throw storageFailure;
	} finally {
		stopping = true;
		await Promise.allSettled(active.values());
		database.close();
	}
}
