/**
 * Small, dependency-free Markdown renderer for admin-authored legal content.
 *
 * Input is always HTML-escaped first, then a conservative subset of Markdown
 * (headings, paragraphs, lists, blockquotes, rules, code fences and inline
 * bold/italic/code/links) is rendered. Raw HTML never passes through and link
 * targets are restricted to http(s) and mailto.
 */
const escapeHtml = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const SAFE_LINK_SCHEME = /^(https?:\/\/|mailto:)/i;
const LINK_PATTERN = /\[([^\]\n]+)\]\(([^)\s]+)\)/g;
const BOLD_PATTERN = /\*\*([^*]+)\*\*/g;
const ITALIC_PATTERN = /\*([^*\n]+)\*/g;

const formatInline = (escapedLine) => {
  let result = escapedLine.replace(LINK_PATTERN, (match, label, href) => {
    if (!SAFE_LINK_SCHEME.test(href)) return match;
    return `<a href="${href}" rel="noopener noreferrer">${label}</a>`;
  });
  result = result.replace(BOLD_PATTERN, '<strong>$1</strong>');
  result = result.replace(ITALIC_PATTERN, '<em>$1</em>');
  return result;
};

const renderInlineLine = (rawLine) => {
  const parts = rawLine.split(/(`[^`]*`)/g);
  return parts
    .map((part) => {
      if (part.length >= 2 && part.startsWith('`') && part.endsWith('`')) {
        return `<code>${escapeHtml(part.slice(1, -1))}</code>`;
      }
      return formatInline(escapeHtml(part));
    })
    .join('');
};

const renderInline = (text) =>
  String(text)
    .split('\n')
    .map((line) => renderInlineLine(line))
    .join('<br>');

const isBlockStart = (line) =>
  /^(#{1,6})\s+/.test(line) ||
  /^\s*```/.test(line) ||
  /^\s*>/.test(line) ||
  /^\s*([-*+])\s+/.test(line) ||
  /^\s*\d+\.\s+/.test(line) ||
  /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line);

const renderLegalMarkdown = (markdown) => {
  if (markdown === null || markdown === undefined) return '';
  const lines = String(markdown).replace(/\r\n?/g, '\n').split('\n');
  const output = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (line.trim() === '') {
      index += 1;
      // eslint-disable-next-line no-continue
      continue;
    }

    if (/^\s*```/.test(line)) {
      const code = [];
      index += 1;
      while (index < lines.length && !/^\s*```/.test(lines[index])) {
        code.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      output.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
      // eslint-disable-next-line no-continue
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      output.push(`<h${level}>${renderInline(heading[2].trim())}</h${level}>`);
      index += 1;
      // eslint-disable-next-line no-continue
      continue;
    }

    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      output.push('<hr>');
      index += 1;
      // eslint-disable-next-line no-continue
      continue;
    }

    if (/^\s*>/.test(line)) {
      const quoteLines = [];
      while (index < lines.length && /^\s*>/.test(lines[index])) {
        quoteLines.push(lines[index].replace(/^\s*>\s?/, ''));
        index += 1;
      }
      output.push(`<blockquote>${renderLegalMarkdown(quoteLines.join('\n'))}</blockquote>`);
      // eslint-disable-next-line no-continue
      continue;
    }

    if (/^\s*([-*+])\s+/.test(line)) {
      const items = [];
      while (index < lines.length && /^\s*([-*+])\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*[-*+]\s+/, ''));
        index += 1;
      }
      output.push(`<ul>${items.map((item) => `<li>${renderInline(item)}</li>`).join('')}</ul>`);
      // eslint-disable-next-line no-continue
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (index < lines.length && /^\s*\d+\.\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*\d+\.\s+/, ''));
        index += 1;
      }
      output.push(`<ol>${items.map((item) => `<li>${renderInline(item)}</li>`).join('')}</ol>`);
      // eslint-disable-next-line no-continue
      continue;
    }

    const paragraph = [];
    while (index < lines.length && lines[index].trim() !== '' && (paragraph.length === 0 || !isBlockStart(lines[index]))) {
      paragraph.push(lines[index].trim());
      index += 1;
    }
    output.push(`<p>${renderInline(paragraph.join('\n'))}</p>`);
  }

  return output.join('\n');
};

module.exports = { escapeHtml, renderLegalMarkdown };
