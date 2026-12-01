const handler = await Bun.file(new URL("./download-handler.js", import.meta.url)).text();
const responses = new Map([
	["/movie/example/", '<div id="download"><table><tbody><tr><td><form action="/first"></form></td></tr></tbody></table></div>'],
	["/first", '<form action="/second"></form>'],
	["/second", '<form id="verifying-source" action="/third"></form>'],
	["/third", `<script>${handler}</script>`],
	["/new/l/api/m", "https://fojik.com/qualities"],
	["/qualities", `<div class="entry-content">
		<blockquote><p><b>Dual Audio [Hindi &amp; ENG]</b></p></blockquote>
		<p><strong>720p</strong> <a href="/mirror-720">Mirror</a></p>
		<blockquote><p><strong>English</strong></p></blockquote>
		<p><strong>1080p</strong> <a href="/mirror-1080">Mirror</a></p>
	</div>`],
	["/mirror-1080", `<a class="btn" href="https://files.example/movie">R2 Download</a>
		<a class="btn" href="https://files.example/mirror">R2 Download</a>`],
]);

globalThis.fetch = Object.assign(async (input: Parameters<typeof fetch>[0]) => {
	const path = new URL(String(input)).pathname;
	const body = path === "/qualities" && Bun.env.CLI_FIXTURE_NO_QUALITIES === "1"
		? "<h2>Links coming soon</h2>"
		: responses.get(path);
	if (body === undefined) throw new Error("Unexpected fixture request");
	return new Response(body);
}, { preconnect: fetch.preconnect });
