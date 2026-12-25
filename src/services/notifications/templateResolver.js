const httpStatus = require('http-status');
const { NotificationTemplate } = require('../../models');
const ApiError = require('../../utils/ApiError');
const { getTemplateRenderer } = require('./templateRegistry');
const { interpolate } = require('./interpolation');
const { renderBrandedTextEmail } = require('./emailLayout');

/**
 * Every email delivery carries HTML. Templates that supply their own HTML are
 * kept as authored; text-only database overrides fall back to the branded
 * layout so the sender identity does not silently drop to unstyled text.
 */
const emailHtml = ({ channel, subject, text, html }) => {
  if (channel !== 'email') return html || null;
  return html || renderBrandedTextEmail({ subject: subject || '', text });
};

const findPublished = (key, channel, locale) =>
  NotificationTemplate.findOne({ key, channel, locale, status: 'published' })
    .sort({ version: -1 })
    .select('subject text html version')
    .lean();

/**
 * Resolve a notification template from the published database version first,
 * then from code-registered defaults. Only an explicit template key is used;
 * template content is never evaluated as code.
 * @param {{templateKey: string, channel: string, locale?: string, payload?: Object}} options
 * @returns {Promise<{subject: string|null, text: string, html: string|null, source: string, version: number|null}>}
 */
const resolveTemplate = async ({ templateKey, channel, locale = 'en', payload = {} }) => {
  const safeLocale = locale || 'en';
  let template = await findPublished(templateKey, channel, safeLocale);
  if (!template && safeLocale !== 'en') template = await findPublished(templateKey, channel, 'en');

  if (template) {
    if (channel === 'email' && !template.subject) {
      throw new ApiError(
        httpStatus.INTERNAL_SERVER_ERROR,
        `Published email template ${templateKey} has no subject`,
        true,
        '',
        'NOTIFICATION_TEMPLATE_INVALID'
      );
    }
    const subject = template.subject ? interpolate(template.subject, payload) : null;
    const text = interpolate(template.text, payload);
    return {
      subject,
      text,
      html: emailHtml({
        channel,
        subject,
        text,
        html: template.html ? interpolate(template.html, payload, { htmlEscape: true }) : null,
      }),
      source: 'database',
      version: template.version,
    };
  }

  const renderer = getTemplateRenderer(templateKey);
  if (!renderer) {
    throw new ApiError(
      httpStatus.INTERNAL_SERVER_ERROR,
      `Notification template not found: ${templateKey}`,
      true,
      '',
      'NOTIFICATION_TEMPLATE_NOT_FOUND'
    );
  }
  const rendered = renderer({ channel, payload, locale: safeLocale, templateKey, type: templateKey });
  const subject = rendered.subject || null;
  const text = rendered.text || '';
  return {
    subject,
    text,
    html: emailHtml({ channel, subject, text, html: rendered.html || null }),
    source: 'code',
    version: null,
  };
};

module.exports = { resolveTemplate, emailHtml };
