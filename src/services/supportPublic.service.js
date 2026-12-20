const crypto = require('crypto');
const httpStatus = require('http-status');
const config = require('../config/config');
const { SupportMessage, SupportTicket } = require('../models');
const ApiError = require('../utils/ApiError');
const { createOpaqueToken, hashOpaqueToken } = require('../utils/opaqueToken');
const auditService = require('./audit.service');
const notificationService = require('./notification.service');
const logger = require('../config/logger');

const ACCESS_TOKEN_DAYS = 30;
const MAX_PUBLIC_TICKETS_PER_HOUR = 10;

const ticketNotFound = () =>
  new ApiError(httpStatus.NOT_FOUND, 'Support ticket not found', true, '', 'SUPPORT_TICKET_NOT_FOUND');

const publicMessageView = (message) => ({
  id: String(message._id),
  direction: message.direction,
  channel: message.channel,
  authorName: message.authorName || null,
  subject: message.subject || null,
  body: message.body,
  createdAt: message.createdAt,
});

const publicTicketView = async (ticket) => {
  const messages = await SupportMessage.find({ ticket: ticket._id, visibility: 'customer' }).sort({
    createdAt: 1,
    _id: 1,
  });
  return {
    id: String(ticket._id),
    reference: ticket.reference,
    subject: ticket.subject,
    category: ticket.category,
    status: ticket.status,
    requester: {
      name: ticket.requester ? ticket.requester.name || null : null,
    },
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
    lastMessageAt: ticket.lastMessageAt,
    messages: messages.map(publicMessageView),
  };
};

const makeReference = (now = new Date()) =>
  `SUP-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;

const resolveRequesterTicket = async ({ ticketId, token = null, user = null }) => {
  const now = new Date();
  let ticket = null;
  if (token) {
    ticket = await SupportTicket.findOne({
      _id: ticketId,
      accessTokenHash: hashOpaqueToken(token),
      accessTokenExpiresAt: { $gt: now },
      accessTokenRevokedAt: null,
    });
  }
  if (!ticket && user) ticket = await SupportTicket.findOne({ _id: ticketId, user: user._id });
  if (!ticket) throw ticketNotFound();
  return ticket;
};

const createPublicTicket = async ({ payload, user = null, requestId = null }) => {
  const email = user
    ? user.email
    : String(payload.email || '')
        .trim()
        .toLowerCase();
  if (!email) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'An email address is required', true, '', 'SUPPORT_EMAIL_REQUIRED');
  }
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  if (
    (await SupportTicket.countDocuments({ 'requester.email': email, createdAt: { $gte: oneHourAgo } })) >=
    MAX_PUBLIC_TICKETS_PER_HOUR
  ) {
    throw new ApiError(httpStatus.TOO_MANY_REQUESTS, 'Too many support requests', true, '', 'SUPPORT_RATE_LIMITED');
  }

  const now = new Date();
  const accessToken = user ? null : createOpaqueToken();
  const expiresAt = accessToken ? new Date(now.getTime() + ACCESS_TOKEN_DAYS * 24 * 60 * 60 * 1000) : null;
  let ticket;
  let message;
  try {
    ticket = await SupportTicket.create({
      reference: makeReference(now),
      source: 'contact',
      subject: payload.subject,
      category: payload.category || 'other',
      status: 'new',
      priority: 'normal',
      requester: {
        name: payload.name || (user && user.username) || null,
        email,
        phone: payload.phone || null,
      },
      user: user ? user._id : null,
      lastMessageAt: now,
      lastInboundAt: now,
      ...(accessToken
        ? {
            accessTokenHash: hashOpaqueToken(accessToken),
            accessTokenIssuedAt: now,
            accessTokenExpiresAt: expiresAt,
          }
        : {}),
    });
    message = await SupportMessage.create({
      ticket: ticket._id,
      direction: 'inbound',
      channel: 'website',
      visibility: 'customer',
      author: user ? user._id : null,
      authorName: user ? user.username || null : payload.name || null,
      from: email,
      subject: ticket.subject,
      body: payload.message,
    });
  } catch (error) {
    if (ticket) await SupportTicket.deleteOne({ _id: ticket._id }).catch(() => {});
    throw error;
  }

  await auditService.recordAuditSafe({
    action: 'support.ticket_created',
    resourceType: 'support_ticket',
    resourceId: ticket._id,
    actor: user,
    requestId,
    metadata: { reference: ticket.reference, category: ticket.category, source: ticket.source, messageId: message._id },
  });

  try {
    const notification = await notificationService.enqueueGenericNotification({
      type: 'support.ticket_received',
      channel: 'email',
      recipient: email,
      template: 'support.ticket_received',
      payload: {
        customerName: ticket.requester.name || 'traveller',
        ticketReference: ticket.reference,
        subject: 'We received your support request',
        ...(accessToken
          ? { accessUrl: `${config.clientUrl}/support/tickets/${ticket._id}#token=${encodeURIComponent(accessToken)}` }
          : {}),
      },
      dedupeKey: `support:${ticket._id}:received`,
      user: user ? user._id : null,
      respectPreferences: false,
    });
    message.notification = notification._id;
    await message.save();
  } catch (error) {
    logger.warn(`Unable to queue support acknowledgement for ${ticket._id}: ${error.message}`);
  }

  return {
    ticket: await publicTicketView(ticket),
    ...(accessToken ? { accessToken, accessTokenExpiresAt: expiresAt } : {}),
  };
};

const getPublicTicket = async ({ ticketId, token = null, user = null }) => {
  const ticket = await resolveRequesterTicket({ ticketId, token, user });
  return { ticket: await publicTicketView(ticket) };
};

const replyToPublicTicket = async ({ ticketId, token = null, user = null, body, requestId = null }) => {
  const ticket = await resolveRequesterTicket({ ticketId, token, user });
  if (ticket.status === 'closed') {
    throw new ApiError(httpStatus.CONFLICT, 'This support ticket is closed', true, '', 'SUPPORT_TICKET_CLOSED');
  }
  const now = new Date();
  const previousStatus = ticket.status;
  const message = await SupportMessage.create({
    ticket: ticket._id,
    direction: 'inbound',
    channel: 'website',
    visibility: 'customer',
    author: user ? user._id : null,
    authorName: user ? user.username || null : ticket.requester.name || null,
    from: ticket.requester.email,
    subject: `Re: ${ticket.subject}`,
    body,
  });
  const nextStatus = ['new', 'pending', 'resolved'].includes(previousStatus) ? 'open' : previousStatus;
  await SupportTicket.updateOne(
    { _id: ticket._id },
    { $set: { status: nextStatus, lastMessageAt: now, lastInboundAt: now, resolvedAt: null } }
  );
  if (nextStatus !== previousStatus) {
    await auditService.recordAuditSafe({
      action: 'support.ticket_status_changed',
      resourceType: 'support_ticket',
      resourceId: ticket._id,
      actor: user,
      requestId,
      metadata: { from: previousStatus, to: nextStatus, reason: 'requester_reply' },
    });
  }
  const updated = await SupportTicket.findById(ticket._id);
  return { ticket: await publicTicketView(updated), message: publicMessageView(message) };
};

module.exports = {
  createPublicTicket,
  getPublicTicket,
  replyToPublicTicket,
  _internal: { publicTicketView, resolveRequesterTicket },
};
