import type { SectionedBodiesSettings } from './settings.js';

/**
 * How a body is laid out (ADR 0028): its section titles and list items. A body with many
 * of either is often several nodes kept in one. Plain paragraphs don't count: a story told
 * in paragraphs is still one thing.
 */
export interface BodyShape {
  chars: number;
  /** `#` headings, and lines that are all bold (`**Next steps**`), used as headings. */
  sections: number;
  /** Bullet and numbered list items. */
  items: number;
}

const HEADING = /^#{1,6}\s+\S/;
const BOLD_LINE = /^\*\*[^*]{2,80}\*\*:?$/;
const ITEM = /^([-*+]|\d+[.)])\s+\S/;
const FENCE = /^(```|~~~)/;

export function bodyShape(body: string | null): BodyShape {
  const text = body ?? '';
  let sections = 0;
  let items = 0;
  let inCode = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (FENCE.test(line)) inCode = !inCode;
    if (inCode || !line) continue;
    if (HEADING.test(line) || BOLD_LINE.test(line)) sections++;
    else if (ITEM.test(line)) items++;
  }
  return { chars: text.length, sections, items };
}

/** Big enough, with enough section titles or list items, to be worth a look. */
export function isSectioned(shape: BodyShape, limits: SectionedBodiesSettings): boolean {
  return shape.chars >= limits.min_chars && (shape.sections >= limits.min_sections || shape.items >= limits.min_items);
}

/** `6 section titles and 23 list items in 3,457 characters`, leaving out a part that is zero. */
export function describeShape(shape: BodyShape): string {
  const parts = [
    shape.sections && `${shape.sections} section title${shape.sections === 1 ? '' : 's'}`,
    shape.items && `${shape.items} list item${shape.items === 1 ? '' : 's'}`,
  ].filter(Boolean);
  return `${parts.join(' and ')} in ${shape.chars.toLocaleString('en-US')} characters`;
}
