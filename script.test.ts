import { expect, test } from "bun:test";

test("numbers grouped downloads, retries invalid choices, and writes plain URLs to stdout", () => {
	const cli = Bun.spawnSync(
		[process.execPath, "run", "--preload", "./fixtures/cli-responses.ts", "script.ts", "https://fojik.com/movie/example/"],
		{ cwd: import.meta.dir, stdin: Buffer.from("invalid\n0\n3\n2\n"), timeout: 5_000 },
	);

	expect(cli.stderr.toString()).toBe([
		"Finding available downloads…",
		"Available downloads from https://fojik.com/qualities",
		"  Dual Audio [Hindi & ENG]",
		"    1. 720p",
		"  English",
		"    2. 1080p",
		...Array(3).fill("Choose a download by number:\nEnter one of the listed numbers."),
		"Choose a download by number:",
		"Resolving download links…",
		"",
	].join("\n"));
	expect(cli.exitCode).toBe(0);
	expect(cli.stdout.toString()).toBe("https://files.example/movie\nhttps://files.example/mirror\n");
});
