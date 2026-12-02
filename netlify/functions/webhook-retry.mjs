// Netlify scheduled function: retry pending webhook deliveries every 15 minutes.
// Netlify invokes the function itself, so there is no request to authenticate and no CRON_SECRET:
// the pump runs in-process with the function's own environment.
import { retryDueWebhooks } from "../../server/webhooks.mjs";

export const config = { schedule: "*/15 * * * *" };

export default async () => {
  const result = await retryDueWebhooks();
  if (!result.ok) console.warn("webhook retry pump:", result.reason);
  return new Response(JSON.stringify(result), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
};
