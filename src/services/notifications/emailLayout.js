const config = require('../../config/config');
const { escapeHtml } = require('./interpolation');

/**
 * Zim Tourism email identity. Keep the palette and type stack in one place so
 * transactional and marketing email stay consistent. Email clients support
 * neither external stylesheets nor CSS variables reliably, so every rule below
 * is inlined and the layout is built from presentation tables.
 */
const BRAND = Object.freeze({
  name: 'Zim Tourism',
  tagline: 'Discover Zimbabwe',
  primary: '#0F5A3A',
  accent: '#C8A24A',
  background: '#F5F3EE',
  surface: '#FFFFFF',
  text: '#1C2B23',
  muted: '#5F6B63',
  border: '#E1E5DF',
  callout: '#F8F6F0',
});

const FONT_STACK = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const MONO_STACK = "SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace";

const safeUrl = (value) => {
  const url = String(value || '').trim();
  return /^(https?:\/\/|mailto:)/i.test(url) ? escapeHtml(url) : '';
};

const anchor = (url, label, { underline = true } = {}) => {
  const href = safeUrl(url);
  if (!href) return escapeHtml(label);
  return `<a href="${href}" style="color:${BRAND.primary};${
    underline ? 'text-decoration:underline;' : 'text-decoration:none;'
  }">${escapeHtml(label)}</a>`;
};

/**
 * A plain paragraph. The text is escaped, so callers can pass payload values
 * directly.
 */
const paragraph = (text, { muted = false, small = false } = {}) =>
  `<p style="margin:0 0 16px;font-family:${FONT_STACK};font-size:${small ? '13px' : '16px'};line-height:1.6;color:${
    muted ? BRAND.muted : BRAND.text
  };">${escapeHtml(text)}</p>`;

/**
 * A paragraph that preserves the author's line breaks (support replies,
 * announcements, and other free-text messages).
 */
const multilineParagraph = (text, { muted = false, small = false } = {}) =>
  `<p style="margin:0 0 16px;font-family:${FONT_STACK};font-size:${small ? '13px' : '16px'};line-height:1.6;color:${
    muted ? BRAND.muted : BRAND.text
  };">${escapeHtml(String(text || '')).replace(/\r\n|\r|\n/g, '<br>')}</p>`;

/**
 * A paragraph whose content is trusted, already-escaped inline HTML (for
 * example a sentence containing an anchor built with `anchor`).
 */
const paragraphHtml = (html, { muted = false, small = false } = {}) =>
  `<p style="margin:0 0 16px;font-family:${FONT_STACK};font-size:${small ? '13px' : '16px'};line-height:1.6;color:${
    muted ? BRAND.muted : BRAND.text
  };">${html}</p>`;

const button = (url, label) => {
  const href = safeUrl(url);
  if (!href) return '';
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 20px;"><tr><td align="center" bgcolor="${
    BRAND.primary
  }" style="border-radius:6px;"><a href="${href}" target="_blank" rel="noopener" style="display:inline-block;padding:13px 26px;font-family:${FONT_STACK};font-size:15px;font-weight:600;line-height:1.2;color:#ffffff;text-decoration:none;border-radius:6px;">${escapeHtml(
    label
  )}</a></td></tr></table>`;
};

const fallbackLink = (url) => {
  const href = safeUrl(url);
  if (!href) return '';
  return `<p style="margin:0 0 16px;font-family:${FONT_STACK};font-size:13px;line-height:1.6;color:${
    BRAND.muted
  };">Or copy and paste this link into your browser:<br><a href="${href}" style="color:${
    BRAND.primary
  };text-decoration:underline;word-break:break-all;">${escapeHtml(url)}</a></p>`;
};

const details = (rows) => {
  const body = rows
    .map(
      ([label, value]) =>
        `<tr><td style="padding:8px 0;border-bottom:1px solid ${
          BRAND.border
        };font-family:${FONT_STACK};font-size:14px;line-height:1.5;color:${BRAND.muted};">${escapeHtml(
          label
        )}</td><td align="right" style="padding:8px 0;border-bottom:1px solid ${
          BRAND.border
        };font-family:${FONT_STACK};font-size:14px;font-weight:600;line-height:1.5;color:${BRAND.text};">${escapeHtml(
          value === undefined || value === null || value === '' ? '—' : value
        )}</td></tr>`
    )
    .join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 24px;border-top:1px solid ${BRAND.border};border-collapse:collapse;">${body}</table>`;
};

const callout = (label, value) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 24px;background-color:${
    BRAND.callout
  };border:1px solid ${
    BRAND.border
  };border-radius:6px;"><tr><td style="padding:16px 18px;"><div style="font-family:${FONT_STACK};font-size:11px;font-weight:700;letter-spacing:1.2px;line-height:1.4;text-transform:uppercase;color:${
    BRAND.muted
  };">${escapeHtml(
    label
  )}</div><div style="margin-top:6px;font-family:${MONO_STACK};font-size:18px;font-weight:600;line-height:1.4;color:${
    BRAND.text
  };word-break:break-all;">${escapeHtml(value || '')}</div></td></tr></table>`;

const footerLinks = (links = []) => {
  const rendered = links.filter((link) => link && safeUrl(link.href)).map((link) => anchor(link.href, link.label));
  if (!rendered.length) return '';
  return `<p style="margin:0;font-family:${FONT_STACK};font-size:12px;line-height:1.6;color:${BRAND.muted};">${rendered.join(
    ` &nbsp;·&nbsp; `
  )}</p>`;
};

/**
 * Wrap trusted, already-escaped body HTML in the branded email shell.
 * @param {{title?: string, preheader?: string, heading?: string, bodyHtml?: string, footerNote?: string, links?: Array<{href: string, label: string}>}} options
 * @returns {string}
 */
const renderEmailLayout = ({
  title = '',
  preheader = '',
  heading = '',
  bodyHtml = '',
  footerNote = 'This is an automated message from Zim Tourism. Please do not reply to this email.',
  links = [],
} = {}) => `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="x-apple-disable-message-reformatting">
  <meta name="format-detection" content="telephone=no,address=no,email=no,date=no,url=no">
  <title>${escapeHtml(title)}</title>
  <style>
    @media only screen and (max-width: 620px) {
      .email-container { width: 100% !important; max-width: 100% !important; }
      .email-pad { padding-left: 24px !important; padding-right: 24px !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;width:100%;background-color:${
  BRAND.background
};-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
  <div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${escapeHtml(
    preheader
  )}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${
    BRAND.background
  }" style="width:100%;background-color:${BRAND.background};">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" class="email-container" style="width:600px;max-width:600px;background-color:${
          BRAND.surface
        };border:1px solid ${BRAND.border};border-radius:8px;overflow:hidden;">
          <tr>
            <td bgcolor="${BRAND.primary}" style="height:4px;font-size:0;line-height:0;">&nbsp;</td>
          </tr>
          <tr>
            <td class="email-pad" style="padding:26px 40px 0;">
              <a href="${
                safeUrl(config.clientUrl) || '#'
              }" style="font-family:${FONT_STACK};font-size:15px;font-weight:700;letter-spacing:2.4px;line-height:1.4;text-transform:uppercase;color:${
  BRAND.primary
};text-decoration:none;">${escapeHtml(BRAND.name)}</a>
              <div style="margin-top:2px;font-family:${FONT_STACK};font-size:12px;letter-spacing:0.4px;line-height:1.5;color:${
  BRAND.muted
};">${escapeHtml(BRAND.tagline)}</div>
            </td>
          </tr>
          <tr>
            <td class="email-pad" style="padding:26px 40px 8px;">
              <h1 style="margin:0 0 18px;font-family:${FONT_STACK};font-size:24px;font-weight:700;line-height:1.3;color:${
  BRAND.text
};">${escapeHtml(heading)}</h1>
              ${bodyHtml}
            </td>
          </tr>
          <tr>
            <td class="email-pad" style="padding:22px 40px 30px;border-top:1px solid ${BRAND.border};">
              <p style="margin:0 0 8px;font-family:${FONT_STACK};font-size:12px;line-height:1.6;color:${
  BRAND.muted
};">${escapeHtml(footerNote)}</p>
              ${footerLinks(links)}
            </td>
          </tr>
        </table>
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" class="email-container" style="width:600px;max-width:600px;">
          <tr>
            <td style="padding:16px 12px 0;font-family:${FONT_STACK};font-size:11px;line-height:1.6;color:${
  BRAND.muted
};text-align:center;">&copy; ${new Date().getFullYear()} ${escapeHtml(BRAND.name)}. All rights reserved.</td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

const linkifyEscaped = (escapedText) =>
  escapedText.replace(/https?:\/\/[^\s<]+/g, (match) => {
    const trailingMatch = match.match(/[.,;:!?)]+$/);
    const trailing = trailingMatch ? trailingMatch[0] : '';
    const url = trailing ? match.slice(0, -trailing.length) : match;
    return `<a href="${url}" style="color:${BRAND.primary};text-decoration:underline;word-break:break-all;">${url}</a>${trailing}`;
  });

/**
 * Convert a plain-text notification into the branded HTML alternative. Used
 * when a published database template does not supply HTML, so every email
 * keeps the same identity and remains readable without the text part.
 */
const renderBrandedTextEmail = ({ subject = '', text = '', links = [] } = {}) => {
  const blocks = String(text || '')
    .trim()
    .split(/\n{2,}/)
    .filter(Boolean);
  const bodyHtml = blocks
    .map(
      (block) =>
        `<p style="margin:0 0 16px;font-family:${FONT_STACK};font-size:16px;line-height:1.6;color:${
          BRAND.text
        };">${linkifyEscaped(escapeHtml(block)).replace(/\r\n|\r|\n/g, '<br>')}</p>`
    )
    .join('');
  const preheader = String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  return renderEmailLayout({
    title: subject,
    preheader,
    heading: subject || 'Notification',
    bodyHtml,
    links,
  });
};

module.exports = {
  BRAND,
  FONT_STACK,
  safeUrl,
  anchor,
  paragraph,
  paragraphHtml,
  multilineParagraph,
  button,
  fallbackLink,
  details,
  callout,
  renderEmailLayout,
  renderBrandedTextEmail,
};
