const { db, Timestamp } = require('../firebase-admin');

/**
 * Writes an immutable audit log entry under businesses/{businessId}/auditLogs.
 * Fails silently with a console warning if logging itself errors so business
 * operations are never blocked, unless attached directly inside a transaction.
 */
function buildAuditEntry({
  action,
  resourceType,
  resourceId = null,
  actor = {},
  details = {},
  ip = null,
}) {
  return {
    action,
    resourceType,
    resourceId,
    actorUid: actor.uid || 'system',
    actorEmail: actor.email || '',
    actorName: actor.name || '',
    actorRole: actor.role || 'System',
    details,
    ip: ip ? String(ip).slice(0, 64) : null,
    createdAt: Timestamp.now(),
  };
}

async function logAuditEvent(businessId, params) {
  if (!businessId) return;
  try {
    const entry = buildAuditEntry(params);
    await db
      .collection('businesses')
      .doc(businessId)
      .collection('auditLogs')
      .add(entry);
  } catch (err) {
    console.warn('[AuditLog] Failed to write audit log:', err.message);
  }
}

module.exports = { buildAuditEntry, logAuditEvent };
