import { expect, test } from "bun:test";
import { parseMovies } from "./script";

test("extracts only direct articles in the requested listing section", () => {
	const html = `
		<main id="contenedor">
			<div><article id="earlier-listing"></article></div>
			<header></header>
			<div><div>
				<div></div><span></span><div></div><div></div><div></div>
				<div>
					<article id="post-118584" class="item movies">
						<div class="poster">
							<img src="https://fojik.com/wp-content/uploads/poster.jpg">
							<div class="rating"><span class="icon-star2"></span> </div>
							<div class="mepo"><span class="quality">PRE-HDRip</span></div>
						</div>
						<div class="data">
							<h3><a href="https://fojik.com/movie/gunmaaster-g9-2026/">Gunmaaster G9 (2026) Hindi PRE-HD 480p, 720p &amp; 1080p | GDRive</a></h3>
							<span>Nov. 27, 2026</span>
						</div>
					</article>
					<div><article id="nested-article"></article></div>
				</div>
			</div></div>
		</main>`;

	expect(parseMovies(html)).toEqual([
		{
			id: "post-118584",
			title: "Gunmaaster G9 (2026) Hindi PRE-HD 480p, 720p & 1080p | GDRive",
			url: "https://fojik.com/movie/gunmaaster-g9-2026/",
			posterUrl: "https://fojik.com/wp-content/uploads/poster.jpg",
			quality: "PRE-HDRip",
			rating: null,
			date: "Nov. 27, 2026",
		},
	]);
});
