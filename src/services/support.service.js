const mongoose = require('mongoose');
const httpStatus = require('http-status');
const config = require('../config/config');
const { SupportMessage, SupportTicket, User } = require('../models');
const ApiError = require('../utils/ApiError');
const notificationService = require('./notification.service');
const auditService = require('./audit.service');
const roleService = require('./role.service');

const STATUS_TRANSITIONS = {
  new: ['open', 'pending', 'resolved', 'closed'],
  open: ['pending', 'resolved', 'closed'],
  pending: ['open', 'resolved', 'closed'],
  resolved: ['open', 'pending', 'closed'],
  closed: [],
};

const updateTicketWorkflow = async ({ ticketId, updates = {}, actor, requestId = null }) => {
  const ticket = await SupportTicket.findById(ticketId);
  if (!ticket) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Support ticket not found', true, '', 'SUPPORT_TICKET_NOT_FOUND');
  }
  if (updates.expectedStatus !== undefined && updates.expectedStatus !== ticket.status) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Support ticket status changed; reload and retry',
      true,
      '',
      'SUPPORT_TICKET_STALE'
    );
  }

  const now = new Date();
  const set = {};
  const previous = {
    status: ticket.status,
    assignee: ticket.assignee ? String(ticket.assignee) : null,
    priority: ticket.priority,
  };
  if (updates.assigneeId !== undefined) {
    if (updates.assigneeId === null) {
      set.assignee = null;
    } else {
      const assignee = await User.findById(updates.assigneeId).select('username email role +active');
      if (!assignee) {
        throw new ApiError(httpStatus.NOT_FOUND, 'Support assignee not found', true, '', 'SUPPORT_ASSIGNEE_NOT_FOUND');
      }
      if (assignee.active === false || !(await roleService.userHasPermissions(assignee, ['support.read']))) {
        throw new ApiError(
          httpStatus.BAD_REQUEST,
          'Support assignee must be an active user with support read access',
          true,
          '',
          'SUPPORT_ASSIGNEE_INVALID'
        );
      }
      set.assignee = assignee._id;
    }
  }
  if (updates.priority !== undefined) set.priority = updates.priority;
  if (updates.status !== undefined && updates.status !== ticket.status) {
    if (!(STATUS_TRANSITIONS[ticket.status] || []).includes(updates.status)) {
      throw new ApiError(
        httpStatus.CONFLICT,
        `Cannot change support ticket from ${ticket.status} to ${updates.status}`,
        true,
        '',
        'SUPPORT_STATUS_TRANSITION_INVALID'
      );
    }
    set.status = updates.status;
    if (updates.status === 'resolved') set.resolvedAt = now;
    if (updates.status === 'closed') set.closedAt = now;
    if (['open', 'pending'].includes(updates.status)) {
      set.resolvedAt = null;
      set.closedAt = null;
    }
  }
  if (!Object.keys(set).length) return ticket;

  const updated = await SupportTicket.findOneAndUpdate(
    { _id: ticket._id, status: ticket.status },
    { $set: set },
    { returnDocument: 'after' }
  );
  if (!updated) {
    throw new ApiError(
      httpStatus.CONFLICT,
      'Support ticket changed while updating; reload and retry',
      true,
      '',
      'SUPPORT_TICKET_STALE'
    );
  }

  if (set.status !== undefined) {
    await auditService.recordAuditSafe({
      action: 'support.ticket_status_changed',
      resourceType: 'support_ticket',
      resourceId: ticket._id,
      actor,
      requestId,
      metadata: { from: previous.status, to: set.status },
    });
  }
  if (set.assignee !== undefined) {
    await auditService.recordAuditSafe({
      action: 'support.ticket_assigned',
      resourceType: 'support_ticket',
      resourceId: ticket._id,
      actor,
      requestId,
      metadata: { from: previous.assignee, to: set.assignee ? String(set.assignee) : null },
    });
  }
  if (set.priority !== undefined && set.priority !== previous.priority) {
    await auditService.recordAuditSafe({
      action: 'support.ticket_priority_changed',
      resourceType: 'support_ticket',
      resourceId: ticket._id,
      actor,
      requestId,
      metadata: { from: previous.priority, to: set.priority },
    });
  }
  return updated;
};

const replyToTicket = async ({ ticketId, actor, body, subject = null, requestId = null }) => {
  const ticket = await SupportTicket.findById(ticketId);
  if (!ticket) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Support ticket not found', true, '', 'SUPPORT_TICKET_NOT_FOUND');
  }
  if (ticket.status === 'closed') {
    throw new ApiError(httpStatus.CONFLICT, 'Cannot reply to a closed ticket', true, '', 'SUPPORT_TICKET_CLOSED');
  }
  const recipient = ticket.requester && ticket.requester.email;
  if (!recipient) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      'The ticket has no requester email address',
      true,
      '',
      'SUPPORT_RECIPIENT_EMAIL_REQUIRED'
    );
  }
  const now = new Date();
  const messageSubject = subject || `Re: ${ticket.subject}`;
  const messageId = new mongoose.Types.ObjectId();
  const message = await SupportMessage.create({
    _id: messageId,
    ticket: ticket._id,
    direction: 'outbound',
    channel: 'email',
    visibility: 'customer',
    author: actor ? actor._id || actor.id : null,
    authorName: actor ? actor.username || actor.email || null : null,
    from: config.email.from || null,
    to: recipient,
    subject: messageSubject,
    body,
  });

  let notification;
  try {
    notification = await notificationService.enqueueGenericNotification({
      type: 'support.reply',
      channel: 'email',
      recipient,
      template: 'support.reply',
      payload: {
        customerName: ticket.requester.name || 'traveller',
        subject: messageSubject,
        message: body,
      },
      dedupeKey: `support:${ticket._id}:reply:${messageId}`,
      user: ticket.user,
      booking: ticket.booking,
      respectPreferences: false,
    });
  } catch (error) {
    await message.deleteOne().catch(() => {});
    throw error;
  }

  message.notification = notification._id;
  await message.save();
  const previousStatus = ticket.status;
  ticket.status = 'pending';
  ticket.lastMessageAt = now;
  ticket.firstResponseAt = ticket.firstResponseAt || now;
  ticket.resolvedAt = null;
  await ticket.save();

  await auditService.recordAuditSafe({
    action: 'support.reply_sent',
    resourceType: 'support_ticket',
    resourceId: ticket._id,
    actor,
    requestId,
    metadata: {
      messageId: String(message._id),
      notificationId: String(notification._id),
      previousStatus,
      status: ticket.status,
    },
  });
  if (previousStatus !== ticket.status) {
    await auditService.recordAuditSafe({
      action: 'support.ticket_status_changed',
      resourceType: 'support_ticket',
      resourceId: ticket._id,
      actor,
      requestId,
      metadata: { from: previousStatus, to: ticket.status, reason: 'support_reply' },
    });
  }
  return { ticket, message, notification };
};

module.exports = { replyToTicket, updateTicketWorkflow, STATUS_TRANSITIONS };
