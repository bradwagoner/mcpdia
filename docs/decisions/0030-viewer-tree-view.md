# 0030: Viewer: a Tree view you open in place

- Status: Accepted (2026-12-07)
- Date: 2026-12-02
- Builds on: ADR 0029 (one renderer and a UI stack)

## Context
The graph view gathers a family around whatever you select: ancestors above, siblings beside, descendants below. In a well-filled graph it gets cramped. Every grandchild lands in one shared row whatever node it sits under, and the tree is rebuilt from scratch on each click, so you can't keep the path you came down or several branches open at once.

The common way to read the hierarchy is: click into a node, open a few of its siblings to compare, and still see the way you came. Sometimes you also want two unrelated branches side by side.

## Decision
- **A third view, Tree**, next to Graph and Outline, and the one the viewer opens on. It shows the `part_of` / `comments_on` / `candidate_for` hierarchy as a family tree that grows down and to the right from the top left. The Graph view stays as it is, one click away.
- **Opening is in place.** At the start every top-level node is a closed box. Clicking one opens it: its children appear below it, indented, linked by lines. Closed siblings stay packed in a grid next to their parent; open ones move after them, below and to the right. Clicking the selected open node closes it.
- **Open nodes have an age, and space is a budget.** When the tree no longer fits the screen (left of the reading pane) at 80% zoom, the oldest open node closes, then the next oldest. The selection, kept nodes and the paths down to them never close on their own. If that isn't enough, the path's ancestors narrow to the branch you are on, top level first, and a "+N more" box stands in for the rest. Narrowing is worked out fresh on every change, so siblings come back once there is room.
- **Older branches fade and shrink** (three steps), so the branch you are on reads first. This is the "breadcrumb that shrinks out of focus", made of the tree itself.
- **Shift+click keeps a node.** A kept node stays open until you let it go. Kept nodes are listed in a tray at the top left, each with an ×, and a plain click never clears them. The tray lights up while Shift is held.
- **No duplicates.** A node with several parents is drawn once, under the open parent opened most recently. A "+1" marker names the others.
- **Links outside the hierarchy** (references, related_to, ...) show as dashed curves from the selected or hovered node to the boxes on screen.
- **Plain HTML and SVG, not Sigma.** Boxes are buttons and lines are SVG paths, so moving, resizing, fading and the reshuffle when a node opens are CSS transitions. ADR 0029's single renderer was about not drawing the same graph view twice in two libraries. The Outline view is DOM too. Only open branches render, so even a large graph puts a few hundred boxes on screen at most.
- **Code:** `treeLayout.ts` places boxes (pure, no DOM), `tree.ts` holds the rules (ages, kept, budget), `ui/Tree.tsx` draws and handles pan and zoom.

## Alternatives considered
- **Fix the graph view's family layout instead.** Grouping each child with its own children helps, but the view still rebuilds per click and can't hold several branches open.
- **Nested boxes** (each open node a frame around its children). Opening one pushed the top-level siblings far to the right, away from their parent.
- **A second Sigma instance.** Elbow lines, crisp text boxes and smooth reflow are each custom WebGL work there, and CSS does them for free.
- **Count nodes for the budget.** Area is what actually runs out, and the layout already knows every box's size, so a node with 33 children correctly costs more than one with 3.
- **Show a multi-parent node under every parent.** It duplicates boxes, and opening both copies gets confusing.

## Consequences
- A third view to keep in step with filters, search and live updates. Type filters and live updates apply; search doesn't narrow the tree yet.
- Open and kept nodes aren't remembered across reloads yet.
- Planned: open more generations automatically while there is room (the budget already decides what gives way), and fold the Graph and Tree views together if the Tree view wins.
