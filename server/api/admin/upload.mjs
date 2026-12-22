/**
 * POST /api/admin/upload — body: { kind, slug, data } where data is base64.
 * Kinds: piece-reel (mp4), piece-poster (jpg), latest-image (jpg/png/webp). Max 2.5 MB decoded.
 * Commits the media file on its own; the following publish updates the JSON that points at it.
 */
import { json, methodNotAllowed, readJson } from "../../http.mjs";
import { adminGuard } from "./common.mjs";
import { parseUpload } from "../../admin/media.mjs";

export async function handleAdminUpload(req, env = process.env) {
  if (req.method !== "POST") return methodNotAllowed(req.method, ["POST"]);
  const guard = adminGuard(req, env);
  if (guard.error) return guard.error;

  const { body, error } = await readJson(req, 3_600_000);
  if (error) return error;
  const upload = parseUpload(body);
  if (upload.error) {
    return json({ error: upload.error }, upload.error === "file_too_large" ? 413 : 400);
  }

  let res;
  try {
    res = await guard.store.writeFiles({ [upload.path]: upload.buffer }, `Upload ${upload.url} from Studio`);
  } catch (e) {
    if (e.code === "publish_conflict") return json({ error: "publish_conflict" }, 409);
    return json({ error: "upload_failed" }, 502);
  }
  return json({ ok: true, path: upload.url, bytes: upload.bytes, commit: res.commit || null, url: res.url || null });
}

export default handleAdminUpload;
