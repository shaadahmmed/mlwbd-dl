import { createInterface } from "node:readline";
import { createBunRequest } from "./bun-request";
import type { DownloadEntry, ListedDownload } from "./download-listing";
import { resolveDownloadLinks } from "./download-resolution";

const usage = `Usage: bun run script.ts [movie-url]

Paste a Fojik movie page URL when prompted, or pass it as an argument.
Example: bun run script.ts https://fojik.com/movie/movie-name/

Choose a download by number to get its links.`;

async function chooseDownload(entries: readonly DownloadEntry[], sourceUrl: string, lines: AsyncIterator<string>) {
	console.error(`Available downloads from ${sourceUrl}`);
	const choices: ListedDownload[] = [];
	function printEntries(entries: readonly DownloadEntry[], indent: string) {
		for (const entry of entries) {
			if (entry.kind === "download") {
				choices.push(entry);
				console.error(`${indent}${choices.length}. ${entry.label}`);
			} else {
				console.error(`${indent}${entry.label}`);
				printEntries(entry.entries, `${indent}  `);
			}
		}
	}
	printEntries(entries, "  ");

	while (true) {
		if (process.stdin.isTTY && process.stderr.isTTY) {
			process.stderr.write("Choose a download by number: ");
		} else {
			console.error("Choose a download by number:");
		}
		const { value, done } = await lines.next();
		if (done) throw new Error("No download selected.");

		const answer = value.trim();
		const selected = /^\d+$/.test(answer) ? choices[Number(answer) - 1] : undefined;
		if (selected) return selected;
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

			console.error("Finding available downloads…");
			const result = await resolveDownloadLinks(movieUrl, createBunRequest(), async (entries, sourceUrl) => {
				const selected = await chooseDownload(entries, sourceUrl, lines);
				input.close();
				console.error("Resolving download links…");
				return selected;
			});
			if (result.warning) console.error(result.warning);
			const qualityPage = "qualityPageUrl" in result;
			const urls = qualityPage ? [result.qualityPageUrl] : result.urls;
			for (const [index, url] of urls.entries()) {
				if (process.stdout.isTTY) {
					if (index > 0) console.log();
					const label = qualityPage ? "Quality page" : index === 0 ? "Main download link" : "Alternate download link";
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
