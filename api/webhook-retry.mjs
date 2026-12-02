// Vercel Node function: GET/POST /api/webhook-retry -> the scheduled webhook retry pump.
// Vercel Cron calls it, sending `Authorization: Bearer $CRON_SECRET` once that variable is set.
import { handleWebhookRetry } from "../server/api/webhook-retry.mjs";
import { toNodeHandler } from "../server/vercel-adapter.mjs";

export const config = { api: { bodyParser: false } };
export default toNodeHandler(handleWebhookRetry);
