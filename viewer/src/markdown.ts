// Node bodies are markdown written by people and models. Node text is data, so the HTML is sanitized
// before it reaches the page, and links open in a new tab.
import DOMPurify from 'dompurify';
import { marked } from 'marked';

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A' && node.getAttribute('href')) {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

export function renderMarkdown(text: string) {
  const html = marked.parse(text, { async: false, gfm: true }) as string;
  return DOMPurify.sanitize(html, { FORBID_TAGS: ['style', 'form', 'input', 'img'] });
}

const URL_RE = /^https?:\/\/\S+$/;
export const isUrl = (value: string) => URL_RE.test(value);
