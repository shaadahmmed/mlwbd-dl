import { downloadOrigins } from "../download-origins";

const browser = Bun.argv[2] ?? "chrome";
if (browser !== "chrome" && browser !== "firefox") {
	throw new Error(`Unsupported browser: ${browser}`);
}
const outdir = `dist/${browser}`;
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
	version: "1.0.0",
	permissions: ["activeTab", "alarms", "declarativeNetRequestWithHostAccess", "storage"],
	host_permissions: downloadOrigins.map((origin) => `${origin}/*`),
	content_security_policy: {
		extension_pages: `script-src 'self'; object-src 'self'; connect-src ${downloadOrigins.join(" ")};`,
	},
	icons,
	action: {
		default_popup: "popup.html",
		default_icon: { 16: icons[16], 32: icons[32] },
	},
	...(browser === "firefox" ? {
		background: { scripts: ["background.js"] },
		browser_specific_settings: {
			gecko: { id: "fojik-downloads@shaadahmmed", strict_min_version: "140.0" },
		},
	} : {
		background: { service_worker: "background.js" },
	}),
};

await Bun.build({ entrypoints: ["extention/popup.ts", "extention/background.ts"], target: "browser", outdir });
await Promise.all([
	Bun.write(`${outdir}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`),
	Bun.write(`${outdir}/popup.html`, Bun.file("extention/popup.html")),
	Bun.write(`${outdir}/popup.css`, Bun.file("extention/popup.css")),
	...Object.values(icons).map((path) => Bun.write(`${outdir}/${path}`, Bun.file(`assets/${path}`))),
]);
