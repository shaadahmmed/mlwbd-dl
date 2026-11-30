import { expect, test } from "bun:test";
import { resolveDownload, type DownloadRequest } from "./download-resolution";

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
		"Download option: POST https://fojik.com/movie/start",
		"Download option: HTTP 200 from https://fojik.site/forms/second/",
		"Intermediate form: looking for form",
		"Intermediate form: GET https://fojik.site/forms/second/submit",
		"Intermediate form: HTTP 200 from https://fojik.site/forms/verify/",
		"Verification form: looking for form:is(#verifying-soruce, #verifying-source)",
		"Verification form: POST https://fojik.site/forms/finish",
		"Verification form: HTTP 200 from https://fojik.site/download/",
		"Download page: reading download handler",
		"Download endpoint: POST https://fojik.site/new/l/api/m",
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
