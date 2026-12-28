/**
 * Cloudflare Pages Functions catch-all for `/api/*`.
 * Allows deploying `public/` + `functions/` directly as a Cloudflare Pages project
 * with full 100% edge backend support.
 */
import { handleApiRequest } from '../../cloudflare/apiRouter.js';

export function onRequest(context) {
  return handleApiRequest(context.request, context.env, context);
}
