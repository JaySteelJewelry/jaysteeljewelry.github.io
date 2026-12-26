// Vercel Node function: /api/admin/publish (validate, render, commit)
import { handleAdminPublish } from "../../server/api/admin/publish.mjs";
import { toNodeHandler } from "../../server/vercel-adapter.mjs";

export const config = { api: { bodyParser: false } };
export default toNodeHandler(handleAdminPublish);
