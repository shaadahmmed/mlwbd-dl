export const profileUrl = "https://fojik.com/mlwbd/mlwbdcool/";
export const latestTitleLimit = 5;

export type Upload = {
	id: number;
	title: string;
	quality: string;
	language: string;
	movieUrl?: string;
	addedAt?: number;
};
export type SavedUpload = Upload & { unseen: boolean };
export type UploadCard = Omit<Upload, "id" | "quality"> & { release: string; qualities: string[]; unseenIds: number[] };

function cardTitle({ title, quality }: Upload) {
	const name = /^(.+?)\s*(?:\((\d{4})\)|\[(\d{4})\])/.exec(title);
	if (name) {
		const season = /\b(?:Seasons?\s+\d+(?:\s*[-–&]\s*\d+)?|S\d{1,2}(?:E\d+)?)\b/i.exec(title.slice(name[0].length));
		return `${name[1]} (${name[2] ?? name[3]})${season ? " · " + season[0] : ""}`;
	}
	if (!quality) return title;
	// Fojik often repeats the resolutions just before the provider or at the end.
	return title.replace(/\s+\d{3,4}p(?:\s+HEVC)?(?:\s*[,&/]\s*\d{3,4}p(?:\s+HEVC)?)*(?=\s*(?:\||$))/i, "");
}

export function uploadsByTitle<T extends Upload>(rows: Iterable<T>) {
	return Map.groupBy(rows, upload => cardTitle(upload).toLowerCase());
}

export function trimUploadHistory(history: SavedUpload[]) {
	return [...uploadsByTitle(history).values()]
		.filter((group, index) => index < latestTitleLimit || group.some(upload => upload.unseen))
		.flat();
}

export function uploadCards(history: SavedUpload[]): UploadCard[] {
	return [...uploadsByTitle(history).values()].map(group => {
		const newest = group[0]!;
		const qualities = new Map<string, string>();
		for (const { quality } of group) {
			if (quality && !qualities.has(quality.toLowerCase())) qualities.set(quality.toLowerCase(), quality);
		}
		return {
			title: cardTitle(newest),
			release: newest.title,
			addedAt: newest.addedAt,
			movieUrl: group.find(upload => upload.movieUrl)?.movieUrl,
			qualities: [...qualities.values()],
			language: [...new Set(group.map(upload => upload.language).filter(Boolean))].join(", "),
			unseenIds: group.filter(upload => upload.unseen).map(upload => upload.id),
		};
	});
}

export function mergeUploads(previous: SavedUpload[], rows: Upload[], since: number) {
	const history = new Map(previous.map(upload => [upload.id, upload]));
	for (const row of rows) {
		const saved = history.get(row.id);
		history.set(row.id, {
			...row,
			// Fojik rounds the age more as time passes.
			addedAt: saved?.addedAt ?? row.addedAt,
			unseen: saved?.unseen ?? (since > 0 && row.id > since),
		});
	}
	return trimUploadHistory([...history.values()].sort((a, b) => b.id - a.id));
}
