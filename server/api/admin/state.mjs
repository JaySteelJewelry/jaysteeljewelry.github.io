/** GET /api/admin/state — the editable data documents Studio loads on open. */
import { json, methodNotAllowed } from "../../http.mjs";
import { adminGuard } from "./common.mjs";
import { loadDrafts } from "../../admin/publish.mjs";

export async function handleAdminState(req, env = process.env) {
  if (req.method !== "GET") return methodNotAllowed(req.method, ["GET"]);
  const guard = adminGuard(req, env);
  if (guard.error) return guard.error;
  const store = guard.store;

  let drafts;
  try {
    drafts = await loadDrafts(store);
  } catch {
    return json({ error: "state_unavailable" }, 502);
  }
  // loadDrafts gives { latest: null } for a missing file, undefined for unreadable JSON and an object otherwise.
  if (!drafts.content || !drafts.collection || !drafts.events || !drafts.approved || !drafts.latest || typeof drafts.latest !== "object") {
    return json({ error: "state_unreadable" }, 500);
  }

  return json({
    mode: store.mode,
    label: store.label,
    repo: store.repo || null,
    branch: store.branch || null,
    content: drafts.content,
    collection: drafts.collection,
    events: drafts.events,
    approved: drafts.approved,
    latest: drafts.latest,
  });
}

export default handleAdminState;
