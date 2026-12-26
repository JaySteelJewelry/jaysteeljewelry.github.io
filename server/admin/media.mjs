/**
 * Studio uploads: poster/reel for a collection piece, or the latest post image. The browser sends
 * base64 JSON (the host function body cap is ~4.5 MB); the server checks the size and magic bytes
 * before committing, so a mislabelled or oversized file never reaches the repo.
 */
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,47}$/;

function isJpeg(b) {
  return b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
}
function isPng(b) {
  return b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a;
}
function isWebp(b) {
  return b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP";
}
function isMp4(b) {
  return b.length > 12 && b.toString("latin1", 4, 8) === "ftyp";
}

const MB = 1000 * 1000;

/** kind -> { dir, max bytes, sniff(buffer) -> extension | "" , url(slug, ext) } */
export const UPLOAD_KINDS = {
  "piece-reel": {
    dir: "media/reels/web",
    max: 2.5 * MB,
    sniff: (b) => (isMp4(b) ? "mp4" : ""),
    url: (slug) => `/media/reels/web/${slug}.mp4`,
  },
  "piece-poster": {
    dir: "media/reels/web",
    max: 2.5 * MB,
    sniff: (b) => (isJpeg(b) ? "jpg" : ""),
    url: (slug) => `/media/reels/web/${slug}.jpg`,
  },
  "latest-image": {
    dir: "assets/latest",
    max: 2.5 * MB,
    sniff: (b) => (isJpeg(b) ? "jpg" : isPng(b) ? "png" : isWebp(b) ? "webp" : ""),
    url: (slug, ext) => `/assets/latest/${slug}.${ext}`,
  },
};

/** @returns {{error:string}|{path:string,url:string,buffer:Buffer,bytes:number}} */
export function parseUpload(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "invalid_upload" };
  const kind = UPLOAD_KINDS[body.kind];
  if (!kind) return { error: "unknown_kind" };
  if (typeof body.slug !== "string" || !SLUG_RE.test(body.slug)) return { error: "invalid_slug" };
  const data = body.data;
  if (typeof data !== "string" || data.length < 4 || data.length > 3_600_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return { error: "invalid_data" };
  const buffer = Buffer.from(data, "base64");
  if (!buffer.length) return { error: "invalid_data" };
  if (buffer.length > kind.max) return { error: "file_too_large" };
  const ext = kind.sniff(buffer);
  if (!ext) return { error: "unsupported_file" };
  const url = kind.url(body.slug, ext);
  return { path: url.slice(1), url, buffer, bytes: buffer.length };
}
