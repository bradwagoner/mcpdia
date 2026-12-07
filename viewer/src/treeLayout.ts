// Layout for the Tree view: a family tree that grows down and to the right from the top left.
// Each node's children sit below it, indented. Closed children pack into a compact grid next to the
// parent; open ones (a box with its own children under it) come after, below and to the right, so
// opening a node shuffles it down and right while its closed siblings stay close to the parent.
// Lines run from a spine down the parent's left side through the gaps between rows, so they never
// cross a box. Pure: no DOM, no graph. Positions are in pixels at zoom 1.

export const TREE = {
  boxWidth: 200,
  boxHeight: 28,
  gapX: 12, // between boxes in a row
  blockGap: 28, // between open subtrees in a row
  gapY: 20, // between rows; the lines run through it
  indent: 24, // children sit this far right of their parent
  spine: 12, // where the line leaves the parent, from its left edge
  maxColumns: 6, // closed siblings wrap past this many per row
};
export type TreeSizes = typeof TREE;

export interface TreeInput {
  roots: string[];
  /** The children shown under a node, in order. Empty when it is closed. */
  kids(id: string): string[];
  /** 1 for full size; smaller for nodes in the background. */
  scale(id: string): number;
  /** Rows wrap past this width. */
  maxWidth: number;
}

export type TreeBox = { id: string; parent: string | null; x: number; y: number; w: number; h: number };
// A line from a parent down its spine, along the gap above the child's row, then down to the child.
export type TreeLink = { parent: string; child: string; x1: number; y1: number; yMid: number; x2: number; y2: number };
export type TreeLayout = { boxes: TreeBox[]; links: TreeLink[]; width: number; height: number };

type Block = { width: number; height: number; boxes: TreeBox[]; links: TreeLink[] };

export function layoutTree(input: TreeInput, sizes: Partial<TreeSizes> = {}): TreeLayout {
  const s = { ...TREE, ...sizes };
  const seen = new Set<string>(); // a cycle in the data stops at the second visit

  const shift = (b: Block, dx: number, dy: number): Block => ({
    ...b,
    boxes: b.boxes.map((x) => ({ ...x, x: x.x + dx, y: x.y + dy })),
    links: b.links.map((l) => ({
      ...l,
      x1: l.x1 + dx,
      y1: l.y1 + dy,
      yMid: l.yMid + dy,
      x2: l.x2 + dx,
      y2: l.y2 + dy,
    })),
  });

  // One node and everything open under it. Its box is at the block's top left.
  const nodeBlock = (id: string, parent: string | null, avail: number): Block => {
    seen.add(id);
    const scale = input.scale(id);
    const box: TreeBox = { id, parent, x: 0, y: 0, w: s.boxWidth * scale, h: s.boxHeight * scale };
    const kids = input.kids(id).filter((k) => !seen.has(k));
    if (!kids.length) return { width: box.w, height: box.h, boxes: [box], links: [] };
    const top = box.h + s.gapY;
    const g = group(kids, id, Math.max(s.boxWidth, avail - s.indent));
    const links = g.items.map((item): TreeLink => ({
      parent: id,
      child: item.id,
      x1: s.spine,
      y1: box.h,
      yMid: top + item.y - s.gapY / 2,
      x2: s.indent + item.x + s.spine,
      y2: top + item.y,
    }));
    const inner = shift(g, s.indent, top);
    return {
      width: Math.max(box.w, s.indent + g.width),
      height: top + g.height,
      boxes: [box, ...inner.boxes],
      links: [...links, ...inner.links],
    };
  };

  // Siblings: closed ones in a grid first, then open subtrees packed into rows.
  const group = (ids: string[], parent: string | null, avail: number) => {
    const blocks = ids.map((id) => ({ id, block: nodeBlock(id, parent, avail) }));
    const closed = blocks.filter((b) => b.block.boxes.length === 1);
    const open = blocks.filter((b) => b.block.boxes.length > 1);
    const items: { id: string; x: number; y: number; block: Block }[] = [];
    let width = 0;
    let height = 0;

    if (closed.length) {
      const cellW = Math.max(...closed.map((b) => b.block.width));
      const cellH = Math.max(...closed.map((b) => b.block.height));
      const fit = Math.max(1, Math.floor((avail + s.gapX) / (cellW + s.gapX)));
      const cols = Math.min(closed.length, fit, s.maxColumns, Math.ceil(Math.sqrt(closed.length * 2)));
      closed.forEach((b, i) => {
        const x = (i % cols) * (cellW + s.gapX);
        const y = Math.floor(i / cols) * (cellH + s.gapY);
        items.push({ id: b.id, x, y, block: b.block });
        width = Math.max(width, x + b.block.width);
        height = Math.max(height, y + b.block.height);
      });
    }

    let x = 0;
    let rowY = closed.length ? height + s.gapY : 0;
    let rowH = 0;
    for (const b of open) {
      if (x > 0 && x + b.block.width > avail) {
        rowY += rowH + s.gapY;
        x = 0;
        rowH = 0;
      }
      items.push({ id: b.id, x, y: rowY, block: b.block });
      width = Math.max(width, x + b.block.width);
      height = Math.max(height, rowY + b.block.height);
      rowH = Math.max(rowH, b.block.height);
      x += b.block.width + s.blockGap;
    }

    const placed = items.map((item) => shift(item.block, item.x, item.y));
    return {
      items,
      width,
      height,
      boxes: placed.flatMap((b) => b.boxes),
      links: placed.flatMap((b) => b.links),
    };
  };

  const top = group(input.roots, null, input.maxWidth);
  return { boxes: top.boxes, links: top.links, width: top.width, height: top.height };
}
