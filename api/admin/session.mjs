// Vercel Node function: /api/admin/session (Studio login state)
import { handleAdminSession } from "../../server/api/admin/session.mjs";
import { toNodeHandler } from "../../server/vercel-adapter.mjs";

export const config = { api: { bodyParser: false } };
export default toNodeHandler(handleAdminSession);
