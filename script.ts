import axios from "axios";
import * as cheerio from "cheerio";
import { createBunRequest } from "./bun-request";
import { resolveDownload } from "./download-resolution";

async function main(movieUrl: string | undefined) {
	if (movieUrl !== undefined) {
		const body = await resolveDownload(movieUrl, createBunRequest());
		process.stdout.write(body);
		return;
	}

	const { data } = await axios.get<string>("https://fojik.com", {
		timeout: 15_000,
	});
	console.log(JSON.stringify(parseMovies(data), null, 2));
}

export function parseMovies(html: string) {
	const $ = cheerio.load(html);
	const listing = $(
		"#contenedor > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(5)",
	);
	if (!listing.length) throw new Error("Movie listing section was not found");

	return listing
		.children("article")
		.map((_, article) => {
			const item = $(article);
			const titleLink = item.find(".data > h3 > a").first();

			return {
				id: item.attr("id") ?? null,
				title: titleLink.text().trim() || null,
				url: titleLink.attr("href") ?? null,
				posterUrl: item.find(".poster > img").first().attr("src") ?? null,
				quality: item.find(".poster .quality").first().text().trim() || null,
				rating: item.find(".poster .rating").first().text().trim() || null,
				date: item.find(".data > span").first().text().trim() || null,
			};
		})
		.get();
}

if (import.meta.main) {
	const movieUrl = Bun.argv[2];
	main(movieUrl).catch((error: unknown) => {
		const message = error instanceof Error ? error.message : String(error);
		const action = movieUrl === undefined ? "load Fojik movies" : "resolve Fojik download";
		console.error(`Could not ${action}: ${message}`);
		process.exitCode = 1;
	});
}
