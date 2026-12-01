const fojikOrigins = ["https://fojik.com", "https://fojik.site"];

export const downloadOrigins = [
	...fojikOrigins,
	"https://en.technews24.me",
	"https://en.technews24.site",
	"https://search.technews24.site",
	"https://technews24.site",
	"https://sharelink-1.shop",
	"https://sharelink-3.shop",
	"https://freethemesy.shop",
	"https://boabd.com",
];

export function isDownloadUrl(url: URL) {
	return !url.username && !url.password && downloadOrigins.includes(url.origin);
}

export function isFojikUrl(url: URL) {
	return isDownloadUrl(url) && fojikOrigins.includes(url.origin);
}

export function parseMovieUrl(input: string) {
	const url = URL.parse(input);
	if (!url || !isFojikUrl(url)) return null;
	if (!/^\/movies?\/[^/]+\/?$/.test(url.pathname)) return null;
	url.hash = "";
	return url;
}
