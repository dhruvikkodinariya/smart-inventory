/**
 * Input validation & sanitization helpers for database-bound payloads.
 * Throws structured 400 errors so invalid/malicious data never reaches Firestore.
 */

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

function assertValidDocId(id, label = 'ID') {
  if (typeof id !== 'string') throw badRequest(`Invalid ${label}`);
  const trimmed = id.trim();
  if (!trimmed || trimmed.length > 128 || trimmed.includes('/') || trimmed === '.' || trimmed === '..') {
    throw badRequest(`Invalid ${label}`);
  }
  return trimmed;
}

function sanitizeText(val, fieldName, { required = true, minLen = 1, maxLen = 160 } = {}) {
  if (val === undefined || val === null || val === '') {
    if (required) throw badRequest(`${fieldName} is required.`);
    return '';
  }
  if (typeof val !== 'string') throw badRequest(`${fieldName} must be text.`);
  // Strip ASCII control characters and angle brackets to neutralize stored XSS
  const cleaned = val
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[<>]/g, '')
    .trim();
  if (required && cleaned.length < minLen) {
    throw badRequest(`${fieldName} must be at least ${minLen} character(s).`);
  }
  if (cleaned.length > maxLen) {
    throw badRequest(`${fieldName} cannot exceed ${maxLen} characters.`);
  }
  return cleaned;
}

function parseNumber(val, fieldName, { required = true, min = 0, max = 1e9, integer = false } = {}) {
  if (val === undefined || val === null || val === '') {
    if (required) throw badRequest(`${fieldName} is required.`);
    return undefined;
  }
  const num = Number(val);
  if (!Number.isFinite(num)) {
    throw badRequest(`${fieldName} must be a valid number.`);
  }
  if (integer && !Number.isInteger(num)) {
    throw badRequest(`${fieldName} must be a whole number.`);
  }
  if (num < min || num > max) {
    throw badRequest(`${fieldName} must be between ${min} and ${max}.`);
  }
  return num;
}

function parseOptionalDate(val, fieldName = 'date') {
  if (!val) return null;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) {
    throw badRequest(`Invalid ${fieldName}.`);
  }
  return d;
}

function sanitizeImageUrl(val, fieldName = 'Product image') {
  if (val === undefined || val === null || val === '') return '';
  if (typeof val !== 'string') throw badRequest(`${fieldName} must be a valid image URL or data URI.`);
  const trimmed = val.trim();
  if (!trimmed) return '';

  if (/^https:\/\//i.test(trimmed)) {
    if (trimmed.length > 1000) throw badRequest(`${fieldName} URL is too long.`);
    return trimmed;
  }
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    // Keep images compact (< ~350 KB) so Firestore document size stays well below 1 MB
    if (trimmed.length > 360 * 1024) {
      throw badRequest(`${fieldName} is too large. Please choose a smaller image (under 350 KB).`);
    }
    return trimmed;
  }
  throw badRequest(`${fieldName} must be an HTTPS image URL or PNG/JPEG/WEBP/GIF data image.`);
}

module.exports = {
  badRequest,
  assertValidDocId,
  sanitizeText,
  parseNumber,
  parseOptionalDate,
  sanitizeImageUrl,
};
