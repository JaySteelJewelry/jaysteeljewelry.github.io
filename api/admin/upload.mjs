// Vercel Node function: /api/admin/upload (poster, reel, latest post image)
import { handleAdminUpload } from "../../server/api/admin/upload.mjs";
import { toNodeHandler } from "../../server/vercel-adapter.mjs";

export const config = { api: { bodyParser: false } };
export default toNodeHandler(handleAdminUpload);
