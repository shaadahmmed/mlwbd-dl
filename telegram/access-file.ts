import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { UserAccessError, type UserAccess } from "./access";

function isIdList(value: unknown): value is number[] {
	return Array.isArray(value) && value.every(id => Number.isSafeInteger(id) && id > 0);
}

async function readAccess(path: string) {
	const saved: unknown = await readFile(path, "utf8").then(
		text => JSON.parse(text),
		(error: NodeJS.ErrnoException) => {
			if (error.code === "ENOENT") return [];
			throw error;
		},
	);
	if (isIdList(saved)) return { added: saved, revoked: [] };
	if (saved && typeof saved === "object" && "added" in saved && "revoked" in saved
		&& isIdList(saved.added) && isIdList(saved.revoked)) {
		return { added: saved.added, revoked: saved.revoked };
	}
	throw new Error("Invalid Telegram approval file.");
}

export async function loadUserAccess(path: string, configuredUsers: readonly number[], admins: ReadonlySet<number>): Promise<UserAccess> {
	const saved = await readAccess(path);
	const configured = new Set(configuredUsers);
	let added = new Set(saved.added);
	let revoked = new Set(saved.revoked);
	const allowed = new Set([...configured, ...added].filter(id => !revoked.has(id) || admins.has(id)));
	let writes = Promise.resolve();

	function change(id: number, approve: boolean) {
		const write = writes.then(async () => {
			if (allowed.has(id) === approve || admins.has(id)) return;
			const nextAdded = new Set(added);
			const nextRevoked = new Set(revoked);
			if (approve) {
				if (!configured.has(id)) nextAdded.add(id);
				nextRevoked.delete(id);
			} else {
				nextAdded.delete(id);
				if (configured.has(id)) nextRevoked.add(id);
			}

			const temporary = path + "." + crypto.randomUUID() + ".tmp";
			try {
				await writeFile(temporary, JSON.stringify({ added: [...nextAdded], revoked: [...nextRevoked] }), {
					flag: "wx", mode: 0o600,
				});
				await rename(temporary, path);
			} catch (cause) {
				throw new UserAccessError(approve ? "approve" : "revoke", { cause });
			} finally {
				await rm(temporary, { force: true }).catch(() => {});
			}
			added = nextAdded;
			revoked = nextRevoked;
			if (approve) allowed.add(id);
			else allowed.delete(id);
		});
		writes = write.catch(() => {});
		return write;
	}

	return { allowed, admins, approve: id => change(id, true), revoke: id => change(id, false) };
}
