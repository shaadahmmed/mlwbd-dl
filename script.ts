import { createInterface } from "node:readline";
import { createBunRequest } from "./bun-request";
import { resolveDownloadLinks } from "./download-resolution";

const usage = `Usage: bun run script.ts [movie-url]

Paste a Fojik movie page URL when prompted, or pass it as an argument.
Example: bun run script.ts https://fojik.com/movie/movie-name/

Choose a quality by number to get its download links.`;

async function chooseQuality(qualities: readonly string[], sourceUrl: string, lines: AsyncIterator<string>) {
	console.error(`Available qualities from ${sourceUrl}`);
	for (const [index, quality] of qualities.entries()) {
		console.error(`  ${index + 1}. ${quality}`);
	}

	while (true) {
		if (process.stdin.isTTY && process.stderr.isTTY) {
			process.stderr.write("Choose a quality by number: ");
		} else {
			console.error("Choose a quality by number:");
		}
		const { value, done } = await lines.next();
		if (done) throw new Error("No quality selected.");

		const answer = value.trim();
		const number = Number(answer);
		if (/^\d+$/.test(answer) && number >= 1 && number <= qualities.length) {
			return number - 1;
		}
		console.error("Enter one of the listed numbers.");
	}
}

if (import.meta.main) {
	let movieUrl = Bun.argv[2];
	if (movieUrl === "--help" || movieUrl === "-h") {
		console.log(usage);
	} else if (!movieUrl && !process.stdin.isTTY) {
		console.error(usage);
		process.exitCode = 1;
	} else {
		const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
		const lines = input[Symbol.asyncIterator]();
		try {
			if (!movieUrl) {
				process.stderr.write("Paste a Fojik movie page URL: ");
				const { value, done } = await lines.next();
				movieUrl = done ? "" : value.trim();
				if (!movieUrl) throw new Error("Enter a Fojik movie page URL.");
			}

			console.error("Finding download qualities…");
			const { urls, warning } = await resolveDownloadLinks(movieUrl, createBunRequest(), async (qualities, sourceUrl) => {
				const selected = await chooseQuality(qualities, sourceUrl, lines);
				input.close();
				console.error("Resolving download links…");
				return selected;
			});
			if (warning) console.error(warning);
			for (const [index, url] of urls.entries()) {
				if (process.stdout.isTTY) {
					if (index > 0) console.log();
					const label = index === 0 ? "Main download link" : "Alternate download link";
					console.log(`${label}: ${url}`);
				} else {
					console.log(url);
				}
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			console.error(`Could not resolve download. ${message}`);
			process.exitCode = 1;
		} finally {
			input.close();
		}
	}
}
