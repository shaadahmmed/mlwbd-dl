import { downloadOrigins } from "../download-origins";

const outdir = "dist/chrome";
const manifest = {
	manifest_version: 3,
	name: "Fojik downloads",
	version: "1.0.0",
	permissions: ["activeTab", "alarms", "declarativeNetRequestWithHostAccess", "storage"],
	host_permissions: downloadOrigins.map((origin) => `${origin}/*`),
	content_security_policy: {
		extension_pages: `script-src 'self'; object-src 'self'; connect-src ${downloadOrigins.join(" ")};`,
	},
	action: { default_popup: "popup.html" },
	background: { service_worker: "background.js" },
};

await Bun.build({ entrypoints: ["chrome/popup.ts", "chrome/background.ts"], target: "browser", outdir });
await Promise.all([
	Bun.write(`${outdir}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`),
	Bun.write(`${outdir}/popup.html`, Bun.file("chrome/popup.html")),
	Bun.write(`${outdir}/popup.css`, Bun.file("chrome/popup.css")),
]);
