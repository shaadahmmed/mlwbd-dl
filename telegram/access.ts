export type UserAccess = {
	allowed: ReadonlySet<number>;
	admins: ReadonlySet<number>;
	approve: (id: number) => Promise<void>;
	revoke: (id: number) => Promise<void>;
};

export class UserAccessError extends Error {
	constructor(operation: "approve" | "revoke", options: ErrorOptions) {
		super("Telegram access: could not " + operation + " user", options);
	}
}

export function parseUserId(text: string) {
	const id = Number(text);
	return /^\d+$/.test(text) && Number.isSafeInteger(id) && id > 0 ? id : undefined;
}
