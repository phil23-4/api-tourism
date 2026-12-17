const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const { approvalService } = require('../services');

const list = catchAsync(async (req, res) => {
  const approvals = await approvalService.listApprovals({
    status: req.query.status,
    action: req.query.action,
    operation: req.query.operation,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.status(httpStatus.OK).json({ status: 'success', approvals });
});

const get = catchAsync(async (req, res) => {
  const approval = await approvalService.getApproval(req.params.approvalId);
  res.status(httpStatus.OK).json({ status: 'success', approval });
});

const decide = (decision) =>
  catchAsync(async (req, res) => {
    const approval = await approvalService.decideApproval({
      approvalId: req.params.approvalId,
      actor: req.user,
      decision,
      reason: req.body.reason || null,
    });
    res.status(httpStatus.OK).json({ status: 'success', approval });
  });

module.exports = { list, get, approve: decide('approve'), reject: decide('reject') };
