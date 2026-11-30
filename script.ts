import { createInterface } from "node:readline";
import { createBunRequest } from "./bun-request";
import { resolveDownloadLinks } from "./download-resolution";

async function chooseQuality(qualities: readonly string[]) {
	for (const [index, quality] of qualities.entries()) {
		console.error(`${index + 1}. ${quality}`);
	}
	process.stderr.write("Choose a quality by number: ");
	const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
	try {
		for await (const line of input) {
			if (/^\d+$/.test(line.trim())) return Number(line.trim()) - 1;
			break;
		}
		throw new Error("Quality selection: choose a listed quality");
	} finally {
		input.close();
	}
}

if (import.meta.main) {
	const movieUrl = Bun.argv[2];
	if (!movieUrl) {
		console.error("Usage: bun run script.ts <movie-url>");
		process.exitCode = 1;
	} else {
		try {
			const { urls, warning } = await resolveDownloadLinks(movieUrl, createBunRequest(), chooseQuality, console.error);
			if (warning) console.error(warning);
			for (const url of urls) console.log(url);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			console.error(`Could not resolve Fojik download: ${message}`);
			process.exitCode = 1;
		}
	}
}
