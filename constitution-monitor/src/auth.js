import crypto from 'crypto';

/**
 * Constant-time string comparison using fixed-length SHA-256 digests so
 * neither content nor length is leaked via timing side channels.
 */
export function timingSafeKeyEqual(a, b) {
  const digestA = crypto.createHash('sha256').update(String(a), 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(String(b), 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

/**
 * Extract admin API key from request headers (`Authorization: Bearer <key>` or `x-api-key`).
 * Query-string secrets (`?key=...`) are deliberately not accepted to prevent
 * credential leakage in server logs, browser history, and Referer headers.
 */
export function extractApiKeyFromHeaders(headers = {}) {
  const authHeader = headers.authorization ?? headers.Authorization;
  if (typeof authHeader === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match && match[1].trim()) {
      return match[1].trim();
    }
  }

  const xApiKey = headers['x-api-key'] ?? headers['X-API-Key'];
  if (typeof xApiKey === 'string' && xApiKey.trim()) {
    return xApiKey.trim();
  }

  return null;
}

/**
 * Verify admin API key authentication. Fails closed when `expectedKey` is unset.
 */
export function verifyAdminAuth(req, expectedKey = process.env.MONITOR_API_KEY) {
  const configuredKey = typeof expectedKey === 'string' ? expectedKey.trim() : '';
  if (!configuredKey) {
    return {
      ok: false,
      status: 503,
      error: 'Admin endpoint disabled: MONITOR_API_KEY is not configured',
    };
  }

  const providedKey = extractApiKeyFromHeaders(req?.headers);
  if (!providedKey || !timingSafeKeyEqual(providedKey, configuredKey)) {
    return {
      ok: false,
      status: 401,
      error: 'Unauthorized',
    };
  }

  return { ok: true, status: 200 };
}

/**
 * Express middleware enforcing fail-closed admin API key authentication.
 */
export function requireAdminAuth(req, res, next) {
  const result = verifyAdminAuth(req, process.env.MONITOR_API_KEY);
  if (!result.ok) {
    return res.status(result.status).json({ error: result.error });
  }
  return next();
}
