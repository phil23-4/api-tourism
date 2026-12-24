const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { securityPolicyService, auditService, exportService } = require('../services');

const getPolicy = catchAsync(async (req, res) => {
  const policy = await securityPolicyService.getPolicy();
  res.status(httpStatus.OK).json({
    status: 'success',
    policy: securityPolicyService.toPublicPolicy(policy),
  });
});

const updatePolicy = catchAsync(async (req, res) => {
  const before = await securityPolicyService.getPolicy();
  const policy = await securityPolicyService.updatePolicy(req.body, req.user);
  const retentionChanged =
    Boolean(req.body.audit && req.body.audit.retentionDays !== undefined) &&
    before.audit.retentionDays !== policy.audit.retentionDays;
  if (retentionChanged) {
    await auditService.applyRetentionPolicy(policy.audit.retentionDays);
  }

  const sections = {
    mfa: { action: 'security.mfa_policy_updated', value: policy.mfa },
    adminIpAllowlist: { action: 'security.ip_allowlist_updated', value: policy.adminIpAllowlist },
    session: { action: 'security.session_policy_updated', value: policy.session },
    audit: { action: 'security.audit_retention_updated', value: policy.audit },
  };
  await Promise.all(
    Object.keys(req.body)
      .filter((section) => sections[section])
      .map((section) =>
        auditService.recordAuditSafe({
          action: sections[section].action,
          resourceType: 'security_policy',
          resourceId: policy.id,
          actor: req.user,
          requestId: req.id,
          metadata: {
            changed: Object.keys(req.body),
            [section]: sections[section].value,
            version: policy.version,
          },
        })
      )
  );
  await auditService.recordAuditSafe({
    action: 'security.policy_updated',
    resourceType: 'security_policy',
    resourceId: policy.id,
    actor: req.user,
    requestId: req.id,
    metadata: { sections: Object.keys(req.body), version: policy.version },
  });

  res.status(httpStatus.OK).json({ status: 'success', policy, retentionChanged });
});

const createAuditExport = catchAsync(async (req, res) => {
  const exportJob = await exportService.createExport({
    kind: 'audit.events',
    format: req.body.format,
    filters: req.body.filters || {},
    actor: req.user,
    requestId: req.id,
    idempotencyKey: req.get('Idempotency-Key'),
  });
  await auditService.recordAuditSafe({
    action: 'security.audit_export_created',
    resourceType: 'export_job',
    resourceId: exportJob._id,
    actor: req.user,
    requestId: req.id,
    metadata: { format: exportJob.format },
  });
  res.status(httpStatus.ACCEPTED).json({ status: 'success', exportJob });
});

module.exports = { getPolicy, updatePolicy, createAuditExport };
