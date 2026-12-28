/**
 * Cloudflare Worker entrypoint serving Static Assets (`public/`),
 * the Edge API (`/api/*`), and the daily scheduled inventory alert cron.
 */
import { handleApiRequest, runScheduledAlertEmails } from './apiRouter.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      return handleApiRequest(request, env, ctx);
    }
    return env.ASSETS.fetch(request);
  },

  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(runScheduledAlertEmails(env));
  },
};
