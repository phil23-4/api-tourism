const mongoose = require('mongoose');
const httpStatus = require('http-status');
const config = require('../config/config');
const { SupportMessage, SupportTicket } = require('../models');
const ApiError = require('../utils/ApiError');
const notificationService = require('./notification.service');
const auditService = require('./audit.service');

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

module.exports = { replyToTicket };
