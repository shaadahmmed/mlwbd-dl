import { downloadOrigins } from "../download-origins";
import { version } from "../package.json";

const browser = Bun.argv[2] ?? "chrome";
if (browser !== "chrome" && browser !== "firefox") {
	throw new Error(`Unsupported browser: ${browser}`);
}
const outdir = `dist/${browser}`;
const connectOrigins = browser === "chrome" ? [...downloadOrigins, "https://api.github.com"] : downloadOrigins;
const icons = {
	16: "icons/icon-16.png",
	32: "icons/icon-32.png",
	48: "icons/icon-48.png",
	64: "icons/icon-64.png",
	128: "icons/icon-128.png",
};
const manifest = {
	manifest_version: 3,
	name: "Fojik downloads",
	version,
	description: "Find available download links for the Fojik movie or series page in your current tab.",
	permissions: ["activeTab", "alarms", "declarativeNetRequestWithHostAccess", "notifications", "scripting", "storage"],
	host_permissions: downloadOrigins.map((origin) => `${origin}/*`),
	content_security_policy: {
		extension_pages: `script-src 'self'; object-src 'self'; connect-src ${connectOrigins.join(" ")};`,
	},
	icons,
	action: {
		default_popup: "popup.html",
		default_icon: { 16: icons[16], 32: icons[32] },
	},
	options_ui: { page: "settings.html", open_in_tab: true },
	...(browser === "firefox" ? {
		background: { scripts: ["background.js"] },
		browser_specific_settings: {
			gecko: {
				id: "fojik-downloads@shaadahmmed",
				strict_min_version: "140.0",
				data_collection_permissions: { required: ["browsingActivity", "websiteContent"] },
			},
			gecko_android: { strict_min_version: "142.0" },
		},
	} : {
		background: { service_worker: "background.js" },
	}),
};

const { metafile } = await Bun.build({
	entrypoints: ["extension/popup.ts", "extension/background.ts", "extension/settings.ts"],
	target: "browser",
	outdir,
	metafile: true,
});
if (!metafile) throw new Error("Extension build did not report its bundled dependencies");

const dependencies = new Set<string>();
for (const output of Object.values(metafile.outputs)) {
	for (const input of Object.keys(output.inputs)) {
		const path = input.match(/^.*\bnode_modules\/(?:@[^/]+\/)?[^/]+/)?.[0];
		if (path) dependencies.add(path);
	}
}
const notices = await Promise.all([...dependencies].sort().map(async (path) => {
	const { name, version, repository } = await Bun.file(`${path}/package.json`).json();
	// boolbase 1.0.0 omits the license file from its npm tarball.
	const license = name === "boolbase" && version === "1.0.0"
		? Bun.file("extension/boolbase-LICENSE")
		: Bun.file(`${path}/LICENSE`);
	const source = (typeof repository === "string" ? repository : repository.url)
		.replace(/^git\+/, "").replace(/^git:\/\//, "https://");
	return `${name}@${version}\n${source}\n\n${(await license.text()).trim()}`;
}));
await Promise.all([
	Bun.write(`${outdir}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`),
	Bun.write(`${outdir}/THIRD-PARTY-NOTICES.txt`, `${notices.join("\n\n---\n\n")}\n`),
	...["popup.html", "settings.html"].map((path) => Bun.write(`${outdir}/${path}`, Bun.file(`extension/${path}`))),
	Bun.write(`${outdir}/popup.css`, Bun.file("extension/popup.css")),
	...Object.values(icons).map((path) => Bun.write(`${outdir}/${path}`, Bun.file(`assets/${path}`))),
]);
