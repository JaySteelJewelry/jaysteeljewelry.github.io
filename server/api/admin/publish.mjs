/**
 * POST /api/admin/publish — body: { content, collection, events, approved, latest } (the full drafts).
 * Validates, renders, and writes the changed files to the repo (one atomic commit) or local tree.
 */
import { json, methodNotAllowed, readJson } from "../../http.mjs";
import { adminGuard } from "./common.mjs";
import { publishSite } from "../../admin/publish.mjs";

export async function handleAdminPublish(req, env = process.env) {
  if (req.method !== "POST") return methodNotAllowed(req.method, ["POST"]);
  const guard = adminGuard(req, env);
  if (guard.error) return guard.error;

  const { body, error } = await readJson(req, 2_000_000);
  if (error) return error;
  const drafts = body && typeof body === "object" && !Array.isArray(body) && body.drafts ? body.drafts : body;

  const result = await publishSite({ store: guard.store, drafts });
  if (!result.ok) return json({ error: result.error, errors: result.errors || [] }, result.status || 400);
  return json({
    ok: true,
    mode: result.mode,
    changed: result.changed,
    removed: result.removed || [],
    message: result.message,
    commit: result.commit || null,
    url: result.url || null,
  });
}

export default handleAdminPublish;
