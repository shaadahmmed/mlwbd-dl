import { expect, test } from "bun:test";
import type { ListedDownload } from "./download-listing";
import { resolveDownload, resolveDownloadLinks, resolveDownloadListing, type DownloadRequest } from "./download-resolution";

const movieUrl = "https://fojik.com/movies/a-film/";
const moviePage = `
	<div id="download"><section><table><tbody>
		<tr><td><form action="../start" method="POST">
			<input type="hidden" name="file" value="one &amp; two">
			<input type="hidden" name="file" value="a+b">
			<input type="hidden" name="empty" value="">
			<input type="hidden" value="unnamed">
			<input name="display" value="visible">
		</form></td></tr>
		<tr><td><form action="/other-option"></form></td></tr>
	</tbody></table></section></div>`;
const downloadScript = await Bun.file(new URL("./fixtures/download-handler.js", import.meta.url)).text();
const finalBody = "  https://fojik.site/result?one=two\n";

function fixture(responses: Awaited<ReturnType<DownloadRequest>>[]) {
	const requests: Parameters<DownloadRequest>[] = [];
	const request: DownloadRequest = async (...args) => {
		const response = responses[requests.length];
		requests.push(args);
		if (!response) throw new Error("Unexpected fixture request");
		return response;
	};
	return { request, requests };
}

function flow(script = downloadScript, body = finalBody) {
	return [
		{ status: 200, url: "https://fojik.com/movie/a-film/", body: moviePage },
		{
			status: 200,
			url: "https://fojik.site/forms/second/",
			body: `<form action="submit"><input name="q" value="a/b"><input name="empty"></form>`,
		},
		{
			status: 200,
			url: "https://fojik.site/forms/verify/",
			body: `<form action="/decoy"></form>
				<form id="verifying-soruce" action="../finish" method="post">
					<input name="confirm" value="1"><input name="confirm" value="2">
				</form>`,
		},
		{ status: 200, url: "https://fojik.site/download/", body: `<script>${script}</script>` },
		{ status: 200, url: "https://fojik.site/new/l/api/m", body },
	];
}

const qualityList = {
	status: 200,
	url: "https://fojik.site/packs/a-film/",
	body: `<main><div class="entry-content">
		<ul><li><strong>720p</strong> <a href="/mirror">Mirror</a></li></ul>
		<section><p><strong>1080p <a href="/other">Mirror</a></strong></p>
		<p><strong>1080p : <a href="https://en.technews24.site/go2.php?file=1"><span>GDS</span> Link</a> | <a href="/other">Mirror</a></strong></p></section>
		<p><strong>2160p</strong> <a href="javascript:void(0)">GDS</a></p>
		</div></main><p><strong>Contact us <a href="/contact">Email</a></strong></p>`,
};

test.each([
	{
		name: "returns all matching R2 download links",
		buttons: `<a class="btn btn-primary" href="https://files.example/first">R2 Direct Download</a>
			<a class="btn" href="second"><span>R2</span><span>Download</span></a>`,
		result: { urls: ["https://files.example/first", "https://boabd.com/downloads/fixture/second"] },
	},
	{
		name: "reports when R2 download links are unavailable",
		buttons: "",
		result: { urls: [], warning: "R2 download is not available" },
	},
])("$name for the chosen GDS quality", async ({ buttons, result }) => {
	const finalUrl = "https://boabd.com/file/fixture?token=file-token";
	const logs: string[] = [];
	const steps: string[] = [];
	const { request, requests } = fixture([
		...flow(), qualityList,
		{
			status: 200,
			url: "https://freethemesy.shop/gds/",
			body: `<form id="verifying-source" action="https://sharelink-3.shop/dld2.php" method="post">
				<input type="hidden" name="FU5" value="fixture+==">
			</form>`,
		},
		{
			status: 200,
			url: "https://sharelink-3.shop/dld2.php?id=1",
			body: `<form id="verifying-soruce" action="./finish" method="get">
				<input name="confirm" value="fixture &amp; token"><input name="confirm">
			</form>`,
		},
		{
			status: 200,
			url: "https://sharelink-3.shop/dld2/?ticket=fixture-ticket",
			body: `<script>
				async function postData(url = '', data = {}) {
					return (await fetch(url, {
						method: 'POST',
						headers: {
							'Content-Type': 'application/json',
							'Accept': 'application/json',
							'X-Requested-With': 'XMLHttpRequest'
						},
						body: JSON.stringify(data)
					})).text();
				}
				function generateDownloadLink(e) {
					e.preventDefault();
					var dbutn = document.querySelector('.butt');
					var sss = 'current+token=';
					var vurl = atob('L2wvYXBpL20');
					var vdata = { s: sss, v: 'current-version' };
					dbutn.classList.add('button--loading');
					postData(vurl, vdata).then((data) => { location.href = data; });
				}
			</script>`,
		},
		{ status: 200, url: "https://sharelink-3.shop/l/api/m", body: `\n${finalUrl}\n` },
		{
			status: 200,
			url: "https://boabd.com/downloads/fixture/",
			body: `${buttons}
				<a class="btn" href="/mirror">Mirror Download</a>
				<a class="btn" href="/status">R2 Status</a>
				<a class="btn-primary" href="/decoy">R2 Download</a>
				<a class="btn" href="javascript:void(0)">R2 Download</a>`,
		},
	]);

	const resolved = await resolveDownloadLinks(movieUrl, request, async (entries, sourceUrl) => {
		expect(entries.map(({ label }) => label)).toEqual(["720p", "1080p"]);
		expect(sourceUrl).toBe(qualityList.url);
		expect(requests).toHaveLength(6);
		const selected = entries[1]!;
		if (selected.kind !== "download") throw new Error("Expected a download");
		expect(selected.links.map(({ provider }) => provider)).toEqual(["Mirror", "GDS Link"]);
		return selected;
	}, (line, step) => {
		logs.push(line);
		if (step) {
			expect(requests).toHaveLength(steps.length);
			steps.push(step);
		}
	});

	expect(resolved).toEqual(result);
	expect(steps).toEqual([
		"Movie page", "Download option", "Intermediate form", "Verification form", "Download endpoint",
		"Download listing", "GDS link", "GDS verification form", "GDS confirmation form",
		"GDS download endpoint", "R2 download page",
	]);
	expect(requests.slice(5)).toEqual([
		["https://fojik.site/result?one=two", "GET"],
		["https://en.technews24.site/go2.php?file=1", "GET"],
		[
			"https://sharelink-3.shop/dld2.php", "POST", "FU5=fixture%2B%3D%3D",
			{ Referer: "https://en.technews24.site/" },
		],
		[
			"https://sharelink-3.shop/finish?confirm=fixture+%26+token&confirm=", "GET", undefined,
			{ Referer: "https://sharelink-3.shop/dld2.php?id=1" },
		],
		[
			"https://sharelink-3.shop/l/api/m", "POST", '{"s":"current+token=","v":"current-version"}',
			{
				"X-Requested-With": "XMLHttpRequest",
				"Content-Type": "application/json",
				Accept: "application/json",
				Referer: "https://sharelink-3.shop/dld2/?ticket=fixture-ticket",
			},
		],
		[finalUrl, "POST", "clouddownload=", { Referer: finalUrl }],
	]);
	expect(logs).toContain("Download listing: found 2 available downloads");
	expect(logs).toContain('Download selection: chose "1080p"');
	expect(logs).toContain('GDS verification form: submitting fields ["FU5"]');
	expect(logs).toContain('GDS verification form request headers: {"Referer":"https://en.technews24.site/"}');
	expect(logs).toContain('GDS confirmation form request headers: {"Referer":"https://sharelink-3.shop/dld2.php?[redacted]"}');
	expect(logs).toContain("GDS download page: parsed the JSON download handler");
	expect(logs).toContain("GDS download endpoint: POST https://sharelink-3.shop/l/api/m");
	expect(logs).toContain('GDS download endpoint request headers: {"X-Requested-With":"XMLHttpRequest","Content-Type":"application/json","Accept":"application/json","Referer":"https://sharelink-3.shop/dld2/?[redacted]"}');
	expect(logs).toContain("GDS download endpoint: validated HTTP(S) link on https://boabd.com");
	expect(logs.join("\n")).not.toMatch(/id=1|current\+token|fixture%2B%3D%3D|file-token/);
});

test("keeps the manual URL when a selected link without GDS rejects the R2 POST", async () => {
	const mirrorUrl = "https://fojik.site/mirror";
	const { request, requests } = fixture([
		...flow(), qualityList, { status: 405, url: mirrorUrl, body: "<p>Mirror</p>" },
	]);

	expect(await resolveDownloadLinks(movieUrl, request, async ([selected]) => {
		if (selected?.kind !== "download") throw new Error("Expected a download");
		return selected;
	})).toEqual({
		urls: [mirrorUrl],
		warning: "R2 download is not available\nNo GDS link for 720p. Use this link manually.",
	});
	expect(requests.slice(6)).toEqual([[mirrorUrl, "POST", "clouddownload=", { Referer: mirrorUrl }]]);
});

test.each([
	{
		name: "seasons with the same episode labels",
		html: `<blockquote><h2>Season 1</h2></blockquote>
			<ul><li><strong>Epi 1 [361MB]</strong> <a href="/season-1">Mirror</a></li></ul>
			<blockquote><h2>Season 2</h2></blockquote>
			<ul><li><strong>Epi 1 [361MB]</strong> <a href="/selected">Mirror</a></li></ul>`,
		paths: ["Season 1 / Epi 1 [361MB]", "Season 2 / Epi 1 [361MB]"],
	},
	{
		name: "batch and single episode sections",
		html: `<blockquote><h2>Zip Batch</h2></blockquote>
			<ul><li><strong>4K HDR Epi 1-4 [4.78GB] : <a href="/batch">Mirror</a></strong></li></ul>
			<blockquote><h2>Single Episodes</h2></blockquote>
			<em>Epi 1</em>
			<ul><li><strong>4K HDR [1.53GB]</strong> <a href="/episode-1">Mirror</a></li></ul>
			<em>Epi 2</em>
			<p><strong>Note: 4K requires HDR support. <a href="/vlc">VLC Player</a></strong></p>
			<ul><li><strong>4K HDR [1.53GB]</strong> <a href="/selected">Mirror</a></li></ul>`,
		paths: ["Zip Batch / 4K HDR Epi 1-4 [4.78GB]", "Single Episodes / Epi 1 / 4K HDR [1.53GB]",
			"Single Episodes / Epi 2 / 4K HDR [1.53GB]"],
	},
	{
		name: "legacy seasons with quality headings",
		html: `<blockquote><h3>Season 1</h3></blockquote>
			<span><em><strong>480p</strong></em></span>
			<ul><li><strong>Epi 1-10 All [1.82GB] : <a href="/batch">GDrive</a> | UTB |</strong></li>
			<li><strong>Single Ep :</strong> <a href="/low">MEGA</a></li></ul>
			<em><strong>720p HEVC</strong></em>
			<ul><li><strong>Single Ep :</strong> <a href="/selected">MEGA</a></li></ul>`,
		paths: ["Season 1 / 480p / Epi 1-10 All [1.82GB]", "Season 1 / 480p / Single Ep",
			"Season 1 / 720p HEVC / Single Ep"],
	},
])("resolves the selected download from $name", async ({ html, paths }) => {
	const url = "https://fojik.site/selected";
	const { request, requests } = fixture([
		...flow(),
		{
			...qualityList,
			body: `<main><div class="entry-content">${html}
				<p><strong style="color: red; display: none !important">508MB HEVC 720p :
					<a href="/hidden">GDS</a></strong></p>
			</div></main>`,
		},
		{ status: 405, url, body: "" },
	]);

	const result = await resolveDownloadLinks(movieUrl, request, async (entries) => {
		const listed = entries.flatMap(function withPath(entry): { path: string; download: ListedDownload }[] {
			if (entry.kind === "download") return [{ path: entry.label, download: entry }];
			return entry.entries.flatMap(withPath).map(({ path, download }) => ({
				path: `${entry.label} / ${path}`,
				download,
			}));
		});
		expect(listed.map(({ path }) => path)).toEqual([...paths]);
		expect(requests).toHaveLength(6);
		return listed.at(-1)!.download;
	});
	expect(result).toMatchObject({ urls: [url] });
	expect(requests.slice(6)).toEqual([[url, "POST", "clouddownload=", { Referer: url }]]);
});

test("pairs separate quality labels and provider rows in the Avengers layout", async () => {
	const { request, requests } = fixture([
		...flow(), {
			...qualityList,
			body: `<main><div class="entry-content">
				<blockquote><strong>Dual Audio</strong></blockquote>
				<p><strong>430MB 480p�</strong></p><hr>
				<p><strong><a href="/low">GDrive</a> | <a>UTB</a> | <a href="/low-gds">GDS</a></strong></p>
				<p><strong>1.5GB 720p</strong></p><hr>
				<p><strong><a href="/selected">GDrive</a> | <a href="/mirror">MEGA</a></strong></p>
				<p><strong><a href="/subtitles">ENG Sub</a></strong></p>
				<p><strong style="display: none">1080p : <a href="/decoy">GDS</a></strong></p>
				</div></main>`,
		},
		{ status: 200, url: "https://fojik.site/selected", body: '<a class="btn" href="/file">R2 Download</a>' },
	]);

	const result = await resolveDownloadLinks(movieUrl, request, async ([version], sourceUrl) => {
		expect(sourceUrl).toBe(qualityList.url);
		if (version?.kind !== "version") throw new Error("Expected a version");
		expect(version.label).toBe("Dual Audio");
		expect(version.entries.map(({ label }) => label)).toEqual(["430MB 480p", "1.5GB 720p"]);
		expect(version.entries[0]).toMatchObject({ links: [
			{ url: "https://fojik.site/low", isGds: false },
			{ url: "https://fojik.site/low-gds", isGds: true },
		] });
		const selected = version.entries[1];
		if (selected?.kind !== "download") throw new Error("Expected a download");
		return selected;
	});
	expect(result).toEqual({ urls: ["https://fojik.site/file"] });
	expect(requests.slice(6)).toEqual([
		["https://fojik.site/selected", "POST", "clouddownload=", { Referer: "https://fojik.site/selected" }],
	]);
});

test("follows the batch and episode headings on the Loki landing page", async () => {
	const batch = new URL("batch", qualityList.url).href;
	const episodes = new URL("episodes", qualityList.url).href;
	const selectedUrl = "https://fojik.site/episodes/one";
	const { request, requests } = fixture([
		...flow(), {
			...qualityList,
			body: `<main><div class="entry-content">
				<h2><a href="batch">Zip Batch</a></h2><h2>OR</h2>
				<h2><a href="episodes">Single Episodes</a></h2>
				<h2 hidden><a href="hidden">Zip Batch</a></h2>
				<h2><a href="https://example.com/outside">Zip Batch</a></h2>
				<h2><a href="#top">Single Episodes</a></h2>
				</div></main>`,
		}, {
			status: 200, url: batch,
			body: '<blockquote>Dual Audio</blockquote><p><strong>720p <a href="batch-file">GDrive</a></strong></p>',
		}, {
			status: 200, url: "https://fojik.site/episodes/",
			body: `<h2><a href="${batch}">Zip Batch Files : Here</a></h2>
				<blockquote>Epi 1</blockquote><li><strong>720p <a href="one">GDrive</a></strong></li>`,
		}, {
			status: 200, url: selectedUrl, body: '<a class="btn" href="/file">R2 Download</a>',
		},
	]);

	const result = await resolveDownloadLinks(movieUrl, request, async ([batches, singles], sourceUrl) => {
		expect(sourceUrl).toBe(qualityList.url);
		expect(batches).toMatchObject({ kind: "batch", label: "Zip Batch", entries: [
			{ kind: "version", label: "Dual Audio", entries: [{ kind: "download", label: "720p" }] },
		] });
		expect(singles).toMatchObject({ kind: "episodes", label: "Single Episodes", entries: [
			{ kind: "episode", label: "Epi 1" },
		] });
		if (singles?.kind !== "episodes") throw new Error("Expected single episodes");
		const [episode] = singles.entries;
		if (episode?.kind !== "episode") throw new Error("Expected an episode");
		const [selected] = episode.entries;
		if (selected?.kind !== "download") throw new Error("Expected a download");
		return selected;
	});
	expect(result).toEqual({ urls: ["https://fojik.site/file"] });
	expect(requests.slice(6)).toEqual([
		[batch, "GET"], [episodes, "GET"],
		[selectedUrl, "POST", "clouddownload=", { Referer: selectedUrl }],
	]);
});

test.each([true, false])("handles a failed linked section when the other section has choices: %s", async (hasChoices) => {
	const batch = new URL("batch", qualityList.url).href;
	const episodes = new URL("episodes", qualityList.url).href;
	const { request, requests } = fixture([
		...flow(), {
			...qualityList,
			body: `<h2><a href="batch">Zip Batch</a></h2><h2><a href="batch#top">Zip Batch</a></h2>
				<h2><a href="episodes">Single Episodes</a></h2>`,
		},
		{ status: 503, url: batch, body: "" },
		{
			status: 200, url: episodes,
			body: hasChoices ? '<p><strong>720p <a href="/one">GDrive</a></strong></p>'
				: '<h2><a href="batch">Zip Batch</a></h2>',
		},
	]);

	const result = await resolveDownloadListing(movieUrl, request);
	if (hasChoices) {
		expect(result).toMatchObject({
			sourceUrl: qualityList.url,
			entries: [{ kind: "episodes", label: "Single Episodes" }],
			choices: [{ kind: "download", label: "720p" }],
		});
	} else {
		expect(result).toMatchObject({ qualityPageUrl: qualityList.url });
	}
	expect(requests.slice(6)).toEqual([[batch, "GET"], [episodes, "GET"]]);
});

test("returns the effective quality page when its layout has no usable choices", async () => {
	const { request, requests } = fixture([
		...flow(),
		{ ...qualityList, body: '<div class="entry-content"><h2>1080p</h2><a href="#pending">GDS</a></div>' },
	]);

	expect(await resolveDownloadLinks(movieUrl, request, async () => {
		throw new Error("Unexpected quality prompt");
	})).toMatchObject({
		qualityPageUrl: qualityList.url,
		warning: expect.stringContaining("Could not find download qualities automatically"),
	});
	expect(requests).toHaveLength(6);
});

test("rejects a non-link from the first download endpoint before asking for quality", async () => {
	const { request, requests } = fixture(flow(downloadScript, "<html>Try again</html>"));

	await expect(resolveDownloadLinks(movieUrl, request, async () => {
		throw new Error("Unexpected quality prompt");
	})).rejects.toThrow("Download endpoint: expected a plain-text HTTP(S) link");
	expect(requests).toHaveLength(5);
});

test("resolves the first download option and returns the final body verbatim", async () => {
	const { request, requests } = fixture(flow());
	const logs: string[] = [];

	expect(await resolveDownload(movieUrl, request, (line) => logs.push(line))).toBe(finalBody);
	expect(requests).toEqual([
		[movieUrl, "GET"],
		["https://fojik.com/movie/start", "POST", "file=one+%26+two&file=a%2Bb&empty="],
		["https://fojik.site/forms/second/submit?q=a%2Fb&empty=", "GET"],
		["https://fojik.site/forms/finish", "POST", "confirm=1&confirm=2"],
		[
			"https://fojik.site/new/l/api/m",
			"POST",
			"s=fixture-token&v=6b0d7514c18d0",
			{ "X-Requested-With": "XMLHttpRequest" },
		],
	]);
	expect(logs).toEqual([
		"Movie page: GET https://fojik.com/movies/a-film/",
		"Movie page: HTTP 200 from https://fojik.com/movie/a-film/",
		"Download option: looking for div#download tbody:first tr:first form",
		'Download option: submitting fields ["file","file","empty"]',
		"Download option: POST https://fojik.com/movie/start",
		"Download option: HTTP 200 from https://fojik.site/forms/second/",
		"Intermediate form: looking for form",
		'Intermediate form: submitting fields ["q","empty"]',
		"Intermediate form: GET https://fojik.site/forms/second/submit",
		"Intermediate form: HTTP 200 from https://fojik.site/forms/verify/",
		"Verification form: looking for form:is(#verifying-soruce, #verifying-source)",
		'Verification form: submitting fields ["confirm","confirm"]',
		"Verification form: POST https://fojik.site/forms/finish",
		"Verification form: HTTP 200 from https://fojik.site/download/",
		"Download page: reading download handler",
		"Download endpoint: POST https://fojik.site/new/l/api/m",
		'Download endpoint request headers: {"X-Requested-With":"XMLHttpRequest"}',
		"Download endpoint request body: s=fixture-token&v=6b0d7514c18d0",
		"Download endpoint: HTTP 200 from https://fojik.site/new/l/api/m",
		`Download endpoint response body: ${JSON.stringify(finalBody)}`,
	]);
});

test("submits the verification form with the corrected ID to freethemesy.shop", async () => {
	const responses = flow();
	responses[2]!.body = `<div class="topnav">
		<form id="verifying-source" action="https://freethemesy.shop/dld2.php" method="post">
			<input type="hidden" name="FU2" value="fixture + token">
			<button type="submit">Continue to Destination</button>
		</form>
	</div>`;
	responses[3]!.url = "https://freethemesy.shop/dld2.php";
	responses[4]!.url = "https://freethemesy.shop/new/l/api/m";
	const { request, requests } = fixture(responses);

	expect(await resolveDownload(movieUrl, request)).toBe(finalBody);
	expect(requests[3]).toEqual(["https://freethemesy.shop/dld2.php", "POST", "FU2=fixture+%2B+token"]);
	expect(requests[4]?.[0]).toBe("https://freethemesy.shop/new/l/api/m");
});

test.each([
	"not a URL",
	"http://fojik.com/movies/a-film/",
	"https://fojik.com.evil.test/movies/a-film/",
	"https://fojik.com:8443/movies/a-film/",
	"https://name:password@fojik.com/movies/a-film/",
	"https://fojik.site/other/a-film/",
	"https://fojik.site/movies/",
	"https://fojik.site/movies/a-film/more/",
])("rejects an unsupported movie URL without sending a request: %s", async (url) => {
	const { request, requests } = fixture([]);

	await expect(resolveDownload(url, request)).rejects.toThrow("Movie page: unsupported Fojik movie URL");
	expect(requests).toEqual([]);
});

test("stops when an intermediate form targets an unsupported origin", async () => {
	const responses = flow();
	responses[1]!.body = `<form action="https://other.example/submit" method="POST">
		<input name="token" value="fixture">
	</form>`;
	const { request, requests } = fixture(responses);

	await expect(resolveDownload(movieUrl, request)).rejects.toThrow("Intermediate form: unsupported request URL");
	expect(requests).toHaveLength(2);
});

test("rejects a final response from an unsupported origin", async () => {
	const responses = flow();
	responses[4]!.url = "https://other.example/result";
	const { request } = fixture(responses);

	await expect(resolveDownload(movieUrl, request)).rejects.toThrow("Download endpoint: unsupported response URL");
});

test("returns the body of an unsuccessful response from the download endpoint", async () => {
	const responses = flow();
	responses[4]!.status = 503;
	const { request } = fixture(responses);

	expect(await resolveDownload(movieUrl, request)).toBe(finalBody);
});

test("uses the current download handler values and preserves an empty final response", async () => {
	const script = downloadScript
		.replace("fixture-token", "fresh +&")
		.replace("6b0d7514c18d0", "updated value")
		.replace("L25ldy9sL2FwaS9t", btoa("/result?source=fixture"));
	const { request, requests } = fixture(flow(script, ""));
	const url = "https://fojik.site/movie/a-film";
	const logs: string[] = [];

	expect(await resolveDownload(url, request, (line) => logs.push(line))).toBe("");
	expect(requests[0]).toEqual([url, "GET"]);
	expect(requests[4]).toEqual([
		"https://fojik.site/result?source=fixture",
		"POST",
		"s=fresh+%2B%26&v=updated+value",
		{ "X-Requested-With": "XMLHttpRequest" },
	]);
	expect(logs).toContain("Download endpoint: POST https://fojik.site/result?source=fixture");
	expect(logs).toContain("Download endpoint request body: s=fresh+%2B%26&v=updated+value");
	expect(logs).toContain('Download endpoint response body: ""');
});

test("reads a traditional click callback with quoted AJAX keys", async () => {
	const script = downloadScript
		.replace('"click", (_0x55adc3) =>', '"click", function(_0x55adc3)')
		.replace(/\b(url|type|data|s|v):/g, '"$1":')
		.replaceAll('"', "'")
		.replace("6b0d7514c18d0", "fixture-version");
	const responses = flow("const timerMarkup = `<svg></svg>`;\n" + script);
	responses[3]!.url = "https://freethemesy.shop/dld2.php";
	responses[3]!.body = '<script src="https://cdn.example.test/jquery.js"></script>' + responses[3]!.body;
	responses[4]!.url = "https://freethemesy.shop/new/l/api/m";
	const { request, requests } = fixture(responses);

	expect(await resolveDownload(movieUrl, request)).toBe(finalBody);
	expect(requests[4]).toEqual([
		"https://freethemesy.shop/new/l/api/m",
		"POST",
		"s=fixture-token&v=fixture-version",
		{ "X-Requested-With": "XMLHttpRequest" },
	]);
});

test("reads the session and request from the download click handler's script", async () => {
	const responses = flow();
	responses[3]!.body = `
		<script type="application/json">"var sss = 'unrelated-data';"</script>
		<script>var sss = "unrelated-script";</script>
		<script>
			// var sss = "stale-comment";
			const example = \`var sss = "stale-example";\`;
			function unused() {
				return {
					url: atob(_0x8c3504(0x14d)),
					type: _0x8c3504(0x155),
					data: { s: sss, v: _0x8c3504(0x155) },
				};
			}
			${downloadScript}
		</script>`;
	const { request, requests } = fixture(responses);

	await resolveDownload(movieUrl, request);

	expect(requests[4]).toEqual([
		"https://fojik.site/new/l/api/m",
		"POST",
		"s=fixture-token&v=6b0d7514c18d0",
		{ "X-Requested-With": "XMLHttpRequest" },
	]);
});

test("uses a standalone session declaration when the handler script has none", async () => {
	const handler = downloadScript.replace(/^var sss\s*=\s*"fixture-token";/, "");
	const responses = flow();
	responses[3]!.body = `
		<script type="application/json">"var sss = 'unrelated-data';"</script>
		<script>function unrelated() { var sss = "unused"; }</script>
		<script type="text/javascript">/* session */ var sss = 'page-token';</script>
		<script>${handler}</script>`;
	const { request, requests } = fixture(responses);

	await resolveDownload(movieUrl, request);

	expect(requests[4]?.[2]).toBe("s=page-token&v=6b0d7514c18d0");
});

test("logs when it decodes a download request without a usable session", async () => {
	const script = downloadScript.replace(/^var sss\s*=\s*"fixture-token";/, "");
	const { request, requests } = fixture(flow(script));
	const logs: string[] = [];

	await expect(resolveDownload(movieUrl, request, (line) => logs.push(line))).rejects.toThrow(
		"Download page: download script was not recognized",
	);
	expect(logs.at(-1)).toBe(
		"Download page: inline scripts=1, matching click handlers=1, decoded request targets=1, usable sessions=0",
	);
	expect(requests).toHaveLength(4);
});

test.each([
	{ index: 0, status: 503, body: "Unavailable", error: "Movie page: HTTP 503" },
	{ index: 0, status: 200, body: "<div id=download></div>", error: "Download option: form was not found" },
	{ index: 1, status: 200, body: "<p>Unexpected intermediate page</p>", error: "Intermediate form: form was not found" },
	{ index: 2, status: 200, body: "<form></form>", error: "Verification form: form was not found" },
	{ index: 3, status: 200, body: "<script>throw Error('Do not execute');</script>", error: "Download page: download script was not recognized" },
])("reports $error without advancing past that page", async ({ index, status, body, error }) => {
	const responses = flow();
	responses[index] = { ...responses[index]!, status, body };
	const { request, requests } = fixture(responses);

	await expect(resolveDownload(movieUrl, request)).rejects.toThrow(error);
	expect(requests).toHaveLength(index + 1);
});
