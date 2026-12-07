import { describe, expect, it } from 'vitest';
import { bodyShape, describeShape, isSectioned } from '../../src/core/sections.js';

describe('bodyShape', () => {
  it('counts headings and all-bold lines as section titles, and bullets and numbers as items', () => {
    const body = [
      '# Title',
      'Intro text with **bold words** inside.',
      '**Next steps:**',
      '- one',
      '* two',
      '1. three',
      '2) four',
      '### Deeper',
      '-not a bullet',
    ].join('\n');
    expect(bodyShape(body)).toEqual({ chars: body.length, sections: 3, items: 4 });
  });

  it('ignores whatever is inside code fences', () => {
    expect(bodyShape('```\n# comment\n- item\n```\n## Real')).toMatchObject({ sections: 1, items: 0 });
  });

  it('treats an empty body as empty', () => {
    expect(bodyShape(null)).toEqual({ chars: 0, sections: 0, items: 0 });
  });
});

describe('isSectioned and describeShape', () => {
  const limits = { min_chars: 100, min_sections: 3, min_items: 10 };
  it('needs the size and either enough sections or enough items', () => {
    expect(isSectioned({ chars: 100, sections: 3, items: 0 }, limits)).toBe(true);
    expect(isSectioned({ chars: 100, sections: 0, items: 10 }, limits)).toBe(true);
    expect(isSectioned({ chars: 99, sections: 9, items: 99 }, limits)).toBe(false);
    expect(isSectioned({ chars: 500, sections: 2, items: 9 }, limits)).toBe(false);
  });

  it('names only the parts it found', () => {
    expect(describeShape({ chars: 3457, sections: 6, items: 23 })).toBe(
      '6 section titles and 23 list items in 3,457 characters',
    );
    expect(describeShape({ chars: 1500, sections: 0, items: 1 })).toBe('1 list item in 1,500 characters');
  });
});
