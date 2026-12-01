import { readFile, rename, rm, writeFile } from "node:fs/promises";

export type UserAccess = {
	allowed: ReadonlySet<number>;
	admins: ReadonlySet<number>;
	approve: (id: number) => Promise<void>;
};

export function parseUserId(text: string) {
	const id = Number(text);
	return /^\d+$/.test(text) && Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

export async function loadUserAccess(path: string, configuredUsers: readonly number[], admins: ReadonlySet<number>): Promise<UserAccess> {
	const saved: unknown = await readFile(path, "utf8").then(
		text => JSON.parse(text),
		(error: NodeJS.ErrnoException) => {
			if (error.code === "ENOENT") return [];
			throw error;
		},
	);
	if (!Array.isArray(saved) || saved.some(id => !Number.isSafeInteger(id) || id <= 0)) {
		throw new Error("Invalid Telegram approval file.");
	}
	const added = new Set<number>(saved);
	const allowed = new Set([...configuredUsers, ...added]);
	return {
		allowed,
		admins,
		async approve(id) {
			if (allowed.has(id)) return;
			const temporary = `${path}.${crypto.randomUUID()}.tmp`;
			try {
				await writeFile(temporary, JSON.stringify([...added, id]), { flag: "wx", mode: 0o600 });
				await rename(temporary, path);
			} finally {
				await rm(temporary, { force: true }).catch(() => {});
			}
			added.add(id);
			allowed.add(id);
		},
	};
}
