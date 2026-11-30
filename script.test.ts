import { expect, test } from "bun:test";

test("retries invalid quality choices and prints plain links when stdout is piped", () => {
	const cli = Bun.spawnSync(
		[process.execPath, "run", "--preload", "./fixtures/cli-responses.ts", "script.ts", "https://fojik.com/movie/example/"],
		{ cwd: import.meta.dir, stdin: Buffer.from("invalid\n0\n3\n2\n"), timeout: 5_000 },
	);

	expect(cli.stderr.toString()).toBe([
		"Finding download qualities…",
		"Available qualities from https://fojik.com/qualities",
		"  1. 720p",
		"  2. 1080p",
		...Array(3).fill("Choose a quality by number:\nEnter one of the listed numbers."),
		"Choose a quality by number:",
		"Resolving download links…",
		"",
	].join("\n"));
	expect(cli.exitCode).toBe(0);
	expect(cli.stdout.toString()).toBe("https://files.example/movie\nhttps://files.example/mirror\n");
});
