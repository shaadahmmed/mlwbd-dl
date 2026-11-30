import { createBunRequest } from "./bun-request";
import { resolveDownload } from "./download-resolution";

if (import.meta.main) {
	const movieUrl = Bun.argv[2];
	if (!movieUrl) {
		console.error("Usage: bun run script.ts <movie-url>");
		process.exitCode = 1;
	} else {
		try {
			const body = await resolveDownload(movieUrl, createBunRequest(), console.error);
			process.stdout.write(body);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			console.error(`Could not resolve Fojik download: ${message}`);
			process.exitCode = 1;
		}
	}
}
