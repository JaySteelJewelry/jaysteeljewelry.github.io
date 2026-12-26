// Vercel Node function: /api/admin/state (Studio content documents)
import { handleAdminState } from "../../server/api/admin/state.mjs";
import { toNodeHandler } from "../../server/vercel-adapter.mjs";

export const config = { api: { bodyParser: false } };
export default toNodeHandler(handleAdminState);
