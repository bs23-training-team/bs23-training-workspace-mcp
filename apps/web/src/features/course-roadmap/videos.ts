// `module.videos` is a JSON column with two shapes: the new object
// ({ videoId, videoUrl, title, channel, views, likes }) and the older plain URL string.
// The UI needs the same shape either way, so both are normalised here.

import type { RawVideo, RawVideos, Video } from "./types";

/** The YouTube id out of a watch?v=..., a youtu.be/... link or a bare id. */
function extractVideoId(url: string): string {
  const value = url.trim();
  if (!value) return "";

  // A bare id (11 characters, no slash and no dot).
  if (/^[\w-]{11}$/.test(value)) return value;

  try {
    const parsed = new URL(value.startsWith("http") ? value : `https://${value}`);
    if (parsed.hostname === "youtu.be") return parsed.pathname.slice(1).split("/")[0] ?? "";
    const v = parsed.searchParams.get("v");
    if (v) return v;
    // /embed/ID and /shorts/ID
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts[0] === "embed" || parts[0] === "shorts" || parts[0] === "live" || parts[0] === "v") {
      return parts[1] ?? "";
    }
    return "";
  } catch {
    return "";
  }
}

/** The thumbnail for a YouTube id. */
export function thumbnailFor(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

/** Turns one entry of `module.videos` into a video the UI can show. */
function normalizeVideo(raw: RawVideo | string): Video | null {
  if (typeof raw === "string") {
    const videoId = extractVideoId(raw);
    if (!videoId) return null;
    return {
      videoId,
      videoUrl: raw.startsWith("http") ? raw : `https://www.youtube.com/watch?v=${videoId}`,
      title: "Watch on YouTube",
      channel: "",
      views: 0,
    };
  }

  const videoId = raw.videoId ?? (raw.videoUrl ? extractVideoId(raw.videoUrl) : "");
  if (!videoId) return null;

  return {
    videoId,
    videoUrl: raw.videoUrl ?? `https://www.youtube.com/watch?v=${videoId}`,
    title: raw.title?.trim() || "Watch on YouTube",
    channel: raw.channel?.trim() ?? "",
    views: typeof raw.views === "number" ? raw.views : 0,
  };
}

/** Turns the whole `module.videos` array into videos, dropping the entries we cannot read. */
export function normalizeVideos(raw: RawVideos): Video[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(normalizeVideo).filter((v): v is Video => v !== null);
}

/** 1_234_567 -> "1.2M views". */
export function formatViews(views: number): string {
  if (!views || views < 0) return "";
  if (views < 1000) return `${views} views`;
  if (views < 1_000_000) return `${(views / 1000).toFixed(views < 10_000 ? 1 : 0)}K views`;
  return `${(views / 1_000_000).toFixed(views < 10_000_000 ? 1 : 0)}M views`;
}
