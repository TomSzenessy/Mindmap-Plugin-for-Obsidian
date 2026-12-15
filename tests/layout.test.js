"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { BranchColors, LayoutEngine } = require("../lib/layout.js");

function tree(id, children = [], height = 60) {
  const result = {
    canvasNode: { id, x: 0, y: 0, width: 300, height },
    children
  };
  for (const child of children) child.parent = result;
  return result;
}

test("compacts vertical contours without collapsing the visual gutter", () => {
  const engine = new LayoutEngine({ verticalGap: 20 });
  assert.equal(engine.compactVerticalGap(), 14);
  assert.equal(
    new LayoutEngine({ verticalGap: 4 }).compactVerticalGap(),
    8
  );
});

test("uses side space to round out tall shallow maps", () => {
  const engine = new LayoutEngine({
    horizontalGap: 80,
    verticalGap: 20,
    nodeWidth: 300
  });
  const tallBranches = Array.from(
    { length: 8 },
    (_, index) => tree(`branch-${index}`, [], 90)
  );
  const adaptive = engine.getAdaptiveHorizontalGap(tallBranches);
  assert.ok(adaptive > 80);
  assert.ok(adaptive <= 100);
});

test("keeps similarly sized branches close to their parent", () => {
  const engine = new LayoutEngine({
    nodeWidth: 200,
    horizontalGap: 80,
    verticalGap: 20
  });
  const branch = (left, right) => ({
    positions: new Map(),
    contour: new Map(),
    rectangles: [{ left, right, top: 0, bottom: 200 }]
  });
  const packed = engine.packRootSubtrees(
    [branch(300, 500), branch(300, 500), branch(300, 500)],
    "right"
  );
  assert.equal(packed.xOffsets.length, 3);
  assert.equal(new Set(packed.xOffsets).size, 1);
  assert.equal(Math.max(...packed.yOffsets), 428);
});

test("keeps packed subtree cards collision-free", () => {
  const engine = new LayoutEngine({
    nodeWidth: 160,
    horizontalGap: 60,
    verticalGap: 20
  });
  const branch = (left, top) => ({
    positions: new Map(),
    contour: new Map(),
    rectangles: [{ left, right: left + 160, top, bottom: top + 60 }]
  });
  const packed = engine.packRootSubtrees(
    [branch(220, 0), branch(220, 0), branch(220, 0)],
    "right",
    { left: 0, right: 160, top: 0, bottom: 60 }
  );
  for (let index = 0; index < packed.combinedRectangles.length; index++) {
    const current = packed.combinedRectangles[index];
    for (let other = index + 1; other < packed.combinedRectangles.length; other++) {
      const candidate = packed.combinedRectangles[other];
      assert.ok(
        current.right <= candidate.left ||
        candidate.right <= current.left ||
        current.bottom <= candidate.top ||
        candidate.bottom <= current.top
      );
    }
  }
});

test("lets non-overlapping outward bands reuse the same vertical level", () => {
  const engine = new LayoutEngine({
    nodeWidth: 160,
    horizontalGap: 60,
    verticalGap: 20
  });
  const branch = (height) => ({
    positions: new Map(),
    contour: new Map(),
    rectangles: [{ left: 220, right: 380, top: 0, bottom: height }]
  });
  const packed = engine.packRootSubtrees(
    [branch(260), branch(260), branch(260), branch(260)],
    "right"
  );
  const byColumn = new Map();
  for (let index = 0; index < packed.xOffsets.length; index++) {
    const x = packed.xOffsets[index];
    if (!byColumn.has(x)) byColumn.set(x, []);
    byColumn.get(x).push(packed.yOffsets[index]);
  }
  assert.ok(byColumn.size > 1);
  const firstOffsets = Array.from(byColumn.values()).map((values) => values[0]);
  assert.ok(new Set(firstOffsets).size < firstOffsets.length);
});

test("spreads a large sibling set across variable visual depths", () => {
  const engine = new LayoutEngine({
    nodeWidth: 160,
    horizontalGap: 60,
    verticalGap: 20
  });
  const branches = Array.from({ length: 12 }, () => ({
    positions: new Map(),
    contour: new Map(),
    rectangles: [{ left: 220, right: 380, top: 0, bottom: 60 }]
  }));
  const packed = engine.packRootSubtrees(branches, "right");
  assert.ok(new Set(packed.xOffsets).size >= 3);
  assert.ok(Math.max(...packed.yOffsets) < 11 * 74);
});

test("settles a bulky middle subtree outward to reduce height", () => {
  const engine = new LayoutEngine({
    nodeWidth: 160,
    nodeHeight: 60,
    horizontalGap: 60,
    verticalGap: 20,
    animate: false
  });
  const leaf = (id) => tree(id, [], 60);
  const bulky = tree(
    "bulky",
    Array.from({ length: 9 }, (_, index) => leaf(`leaf-${index}`))
  );
  const root = tree("root", [leaf("before"), bulky, leaf("after")]);
  const positions = new Map();
  engine.layoutSubtree(root, 0, 0, 0, "right", positions);
  const before = positions.get("before");
  const bulkyPosition = positions.get("bulky");
  assert.ok(bulkyPosition.x >= before.x);
  const ys = Array.from(positions.values()).map((position) => position.y);
  assert.ok(Math.max(...ys) - Math.min(...ys) < 9 * 80);
});

test("stacks many leaf children in one vertical column in sibling order", () => {
  const engine = new LayoutEngine({
    nodeWidth: 180,
    nodeHeight: 60,
    horizontalGap: 80,
    verticalGap: 20,
    animate: false
  });
  const leaves = Array.from({ length: 9 }, (_, index) => tree(`leaf-${index}`));
  const root = tree("root", leaves);
  const positions = new Map();
  engine.layoutSubtree(root, 0, 0, 0, "left", positions, {}, true);
  const placed = leaves.map((leaf) => positions.get(leaf.canvasNode.id));
  const rightEdges = placed.map((position, index) =>
    position.x + (leaves[index].canvasNode.width || 180)
  );
  assert.equal(new Set(rightEdges).size, 1);
  for (let index = 1; index < placed.length; index++) {
    const previousBottom = placed[index - 1].y + (leaves[index - 1].canvasNode.height || 60);
    assert.ok(placed[index].y >= previousBottom);
  }
});

test("pulls complete subtrees inward like collision-limited springs", () => {
  const engine = new LayoutEngine({
    horizontalGap: 80,
    verticalGap: 20,
    animate: false
  });
  const leaf = tree("leaf");
  const first = tree("first", [leaf]);
  const second = tree("second");
  const root = tree("root", [first, second]);
  first.direction = "right";
  second.direction = "right";
  leaf.direction = "right";
  const nodes = [root, first, second, leaf].map((item) => item.canvasNode);
  const canvas = {
    nodes: new Map(nodes.map((node) => [node.id, node])),
    getData: () => ({
      nodes: nodes.map((node) => ({ id: node.id, type: "text" }))
    })
  };
  const positions = new Map([
    ["root", { x: 0, y: 0 }],
    ["first", { x: 600, y: 0 }],
    ["second", { x: 600, y: 200 }],
    ["leaf", { x: 1000, y: 0 }]
  ]);

  engine.compactHorizontalSprings(canvas, [root], positions);

  assert.equal(positions.get("first").x, 344);
  assert.equal(positions.get("second").x, 344);
  assert.equal(positions.get("leaf").x, 688);
  assert.equal(positions.get("first").y, 0);
  assert.equal(positions.get("leaf").y, 0);
});

test("keeps sibling topics in the same column even when a branch has 4 or more children", () => {
  const engine = new LayoutEngine({
    nodeWidth: 200,
    nodeHeight: 60,
    horizontalGap: 80,
    verticalGap: 20,
    animate: false
  });
  const leaf = (id) => tree(id, [], 60);
  const branchWithChildren = tree("child-1", [leaf("grandchild-1"), leaf("grandchild-2")]);
  const root = tree("root", [
    branchWithChildren,
    leaf("child-2"),
    leaf("child-3"),
    leaf("child-4"),
    leaf("child-5")
  ]);
  const positions = new Map();
  engine.layoutSubtree(root, 0, 0, 0, "right", positions);
  const child1X = positions.get("child-1").x;
  assert.equal(positions.get("child-2").x, child1X);
  assert.equal(positions.get("child-3").x, child1X);
  assert.equal(positions.get("child-4").x, child1X);
  assert.equal(positions.get("child-5").x, child1X);
  assert.ok(positions.get("grandchild-1").x > child1X);
  assert.ok(positions.get("grandchild-2").x > child1X);
});


test("balances root sides into height-balanced contiguous circular split preserving branch order", () => {
  const engine = new LayoutEngine({ verticalGap: 20 });
  const branches = [
    tree("tall-a", [], 400),
    tree("tall-b", [], 380),
    tree("short-a", [], 60),
    tree("short-b", [], 60)
  ];
  branches.forEach((b, i) => { b.canvasNode.y = i * 50; });
  const root = tree("root", branches);
  const { rightChildren, leftChildren } = engine.balanceRootChildren(root);
  assert.deepEqual(rightChildren.map((c) => c.canvasNode.id), ["tall-a"]);
  assert.deepEqual(leftChildren.map((c) => c.canvasNode.id), ["tall-b", "short-a", "short-b"]);
});

test("preserves root branch sides when an edit-triggered relayout requests it", () => {
	const engine = new LayoutEngine({ verticalGap: 20, animate: false });
	const makeNode = (id, x, height) => ({
		id,
		x,
		y: 0,
		width: 200,
		height,
		moveTo({ x: nextX, y }) {
			this.x = nextX;
			this.y = y;
		},
		nodeEl: { addClass() {}, removeClass() {} }
	});
	const root = makeNode("root", 500, 60);
	const left = makeNode("left", 0, 400);
	const right = makeNode("right", 800, 60);
	const edges = new Map([
		["left", { id: "left", from: { node: root, side: "left" }, to: { node: left, side: "right" } }],
		["right", { id: "right", from: { node: root, side: "right" }, to: { node: right, side: "left" } }]
	]);
	const canvas = {
		nodes: new Map([[root.id, root], [left.id, left], [right.id, right]]),
		edges,
		getData: () => ({ nodes: [root, left, right].map((node) => ({ id: node.id, type: "text" })) }),
		requestSave() {},
		requestFrame() {}
	};
	engine.layoutChildren(canvas, "root", null, { preserveRootSides: true });
	assert.ok(left.x + left.width / 2 < root.x + root.width / 2);
	assert.ok(right.x + right.width / 2 >= root.x + root.width / 2);
});

test("rebalances the surrounding root branches while keeping a dragged branch on its dropped side", () => {
  const engine = new LayoutEngine({ verticalGap: 20 });
  const branches = [
    tree("right-a", [], 220),
    tree("right-b", [], 180),
    tree("right-c", [], 60),
    tree("moved-left", [], 60)
  ];
  const root = tree("root", branches);
  root.canvasNode.x = 500;
  root.canvasNode.width = 200;
  branches[0].canvasNode.x = 800;
  branches[1].canvasNode.x = 800;
  branches[2].canvasNode.x = 800;
  branches[3].canvasNode.x = 200;

  const { rightChildren, leftChildren } = engine.balanceRootChildren(
    root,
    false,
    { nodeId: "moved-left", direction: "left" }
  );

  assert.ok(leftChildren.includes(branches[3]));
  assert.ok(leftChildren.some((branch) => branch !== branches[3]));
  assert.deepEqual(rightChildren.map((c) => c.canvasNode.id), ["right-a"]);
  assert.deepEqual(leftChildren.map((c) => c.canvasNode.id), ["right-b", "right-c", "moved-left"]);
});

test("treats collapsed branches as single nodes when reflowing and balancing root sides", () => {
  const engine = new LayoutEngine({ verticalGap: 20, horizontalGap: 80, animate: false });
  const makeNode = (id, x, y, unknownData = {}) => ({
    id,
    x,
    y,
    width: 200,
    height: 60,
    unknownData,
    moveTo({ x: nx, y: ny }) { this.x = nx; this.y = ny; },
    nodeEl: { addClass() {}, removeClass() {} }
  });
  const root = makeNode("root", 0, 0);
  const b1 = makeNode("b1", 300, 0);
  const b2 = makeNode("b2", 300, 100, { collapsed: true });
  const b3 = makeNode("b3", -300, 0, { collapsed: true });
  const b4 = makeNode("b4", -300, 100, { collapsed: true });
  const nodes = [root, b1, b2, b3, b4];
  const edges = [
    ["e1", root, b1],
    ["e2", root, b2],
    ["e3", root, b3],
    ["e4", root, b4]
  ];
  // Give b1 6 visible children (tall expanded branch) and give b2 6 hidden
  // collapsed children (must count as a single 60px node, NOT 6 children).
  for (let i = 0; i < 6; i++) {
    const c1 = makeNode(`b1-c${i}`, 600, i * 80);
    const c2 = makeNode(`b2-c${i}`, 600, i * 80);
    nodes.push(c1, c2);
    edges.push([`e-b1-${i}`, b1, c1], [`e-b2-${i}`, b2, c2]);
  }
  const edgeMap = new Map(edges.map(([id, from, to]) => [id, { id, from: { node: from, side: "right" }, to: { node: to, side: "left" } }]));
  const canvas = {
    nodes: new Map(nodes.map((n) => [n.id, n])),
    edges: edgeMap,
    data: { nodes: nodes.map((n) => ({ id: n.id, type: "text", unknownData: n.unknownData })) },
    requestSave() {},
    requestFrame() {}
  };

  engine.layout(canvas, { persist: false, animate: false });

  // Expanded b1 stays alone on the right while the 3 collapsed single-node
  // branches (b2, b3, b4) balance it on the left.
  assert.ok(b1.x > root.x, "expanded b1 should stay on right");
  assert.ok(b2.x < root.x, "collapsed b2 should refloat to left to balance expanded b1");
  assert.ok(b3.x < root.x, "collapsed b3 should stay on left");
  assert.ok(b4.x < root.x, "collapsed b4 should stay on left");
});

test("keeps collapsed subtree colors synchronized through the structural forest", () => {
  const makeNode = (id, unknownData = {}) => ({
    id,
    x: 0,
    y: 0,
    width: 200,
    height: 60,
    unknownData,
    color: "stale",
    setColor(color) {
      this.color = color;
    }
  });
  const root = makeNode("root", { collapsed: true });
  const child = makeNode("child");
  const branchEdge = {
    from: { node: root },
    to: { node: child },
    color: "stale",
    setColor(color) {
      this.color = color;
    }
  };
  const canvas = {
    nodes: new Map([
      [root.id, root],
      [child.id, child]
    ]),
    edges: new Map([["branch", branchEdge]]),
    getData: () => ({
      nodes: [root, child].map((node) => ({ id: node.id, type: "text" }))
    }),
    requestSave() {},
    requestFrame() {}
  };
  const canvasApi = {
    getConnectedEdges(activeCanvas, node) {
      return Array.from(activeCanvas.edges.values()).filter(
        (edge) => edge.from.node === node || edge.to.node === node
      );
    }
  };

  new BranchColors(canvasApi).applyColors(canvas);

  assert.equal(child.color, "1");
  assert.equal(branchEdge.color, "1");
});

test("lays out a 12,000-topic chain without overflowing the stack", () => {
  const depth = 12000;
  const nodes = Array.from({ length: depth + 1 }, (_, id) => ({
    id: String(id),
    x: 0,
    y: 0,
    width: 200,
    height: 60,
    moveTo({ x, y }) {
      this.x = x;
      this.y = y;
    }
  }));
  const edges = nodes.slice(0, -1).map((node, id) => ({
    id,
    from: { node, side: "right" },
    to: { node: nodes[id + 1], side: "left" }
  }));
  const canvas = {
    nodes: new Map(nodes.map((node) => [node.id, node])),
    edges: new Map(edges.map((edge) => [edge.id, edge])),
    getData: () => ({
      nodes: nodes.map((node) => ({ id: node.id, type: "text" }))
    }),
    requestSave() {},
    requestFrame() {}
  };

  assert.doesNotThrow(() => {
    new LayoutEngine({ animate: false }).layout(canvas, { persist: false });
  });
  assert.ok(nodes[depth].x > 0);
});

test("builds and indexes the group forest once for multiple topic roots", () => {
  const makeNode = (id, type = "text") => ({
    id,
    x: type === "group" ? 0 : id === "first" ? 50 : 250,
    y: type === "group" ? 0 : 50,
    width: type === "group" ? 400 : 100,
    height: type === "group" ? 200 : 60,
    moveTo({ x, y }) {
      this.x = x;
      this.y = y;
    },
    moveAndResize({ x, y, width, height }) {
      this.x = x;
      this.y = y;
      this.width = width;
      this.height = height;
    },
    nodeEl: { addClass() {}, removeClass() {} }
  });
  const group = makeNode("group", "group");
  const first = makeNode("first");
  const second = makeNode("second");
  const nodes = [group, first, second];
  let reads = 0;
  const canvas = {
    nodes: new Map(nodes.map((node) => [node.id, node])),
    edges: new Map(),
    getData() {
      reads++;
      return {
        nodes: nodes.map((node) => ({
          id: node.id,
          type: node.id === "group" ? "group" : "text"
        }))
      };
    },
    requestSave() {},
    requestFrame() {}
  };

  new LayoutEngine({ animate: false }).layoutForest(canvas, group.id);

  assert.equal(reads, 1);
});

test("forwards persistent and animated layout options through one transaction", () => {
  const makeNode = (id, x) => ({
    id,
    x,
    y: 0,
    width: 200,
    height: 60,
    moveTo({ x: nextX, y }) {
      this.x = nextX;
      this.y = y;
    },
    nodeEl: {
      addedAnimating: 0,
      removedAnimating: 0,
      addClass(className) {
        if (className === "mindmap-animating") this.addedAnimating++;
      },
      removeClass(className) {
        if (className === "mindmap-animating") this.removedAnimating++;
      }
    }
  });
  const root = makeNode("root", 500);
  const child = makeNode("child", 800);
  const floating = makeNode("floating", 1200);
  const nodes = [root, child, floating];
  let saves = 0;
  const canvas = {
    nodes: new Map(nodes.map((node) => [node.id, node])),
    edges: new Map([
      ["branch", { from: { node: root, side: "right" }, to: { node: child, side: "left" } }]
    ]),
    getData: () => ({
      nodes: nodes.map((node) => ({ id: node.id, type: "text" }))
    }),
    requestSave() { saves++; },
    requestFrame() {}
  };

  new LayoutEngine().layout(canvas, { persist: false, animate: false });

  assert.equal(saves, 0);
  for (const node of nodes) {
    assert.equal(node.nodeEl.addedAnimating, 0);
    assert.ok(node.nodeEl.removedAnimating > 0);
  }
});

test("cascades each root branch outward after one branch crosses the root", () => {
  const makeNode = (id, x, y = 0) => ({
    id,
    x,
    y,
    width: 180,
    height: 60,
    moveTo(position) {
      this.x = position.x;
      this.y = position.y;
    }
  });
  const root = makeNode("root", 0);
  const moved = makeNode("moved", -260);
  const movedLeaf = makeNode("moved-leaf", 0);
  const other = makeNode("other", 260);
  const otherLeaf = makeNode("other-leaf", 0);
  const nodes = [root, moved, movedLeaf, other, otherLeaf];
  const connect = (id, parent, child) => ({
    id,
    from: { node: parent, side: "right" },
    to: { node: child, side: "left" }
  });
  const edges = [
    connect("root-moved", root, moved),
    connect("moved-leaf", moved, movedLeaf),
    connect("root-other", root, other),
    connect("other-leaf", other, otherLeaf)
  ];
  const canvas = {
    nodes: new Map(nodes.map((node) => [node.id, node])),
    edges: new Map(edges.map((edge) => [edge.id, edge])),
    getData: () => ({
      nodes: nodes.map((node) => ({ id: node.id, type: "text" })),
      edges: edges.map((edge) => ({
        id: edge.id,
        fromNode: edge.from.node.id,
        toNode: edge.to.node.id
      }))
    }),
    requestFrame() {},
    requestSave() {}
  };
  const engine = new LayoutEngine({ horizontalGap: 80, verticalGap: 20, animate: false });

  engine.layout(canvas, {
    branchDirectionOverride: { nodeId: moved.id, direction: "left" }
  });

  assert.ok(moved.x < root.x);
  assert.ok(movedLeaf.x < moved.x);
  assert.ok(other.x > root.x);
  assert.ok(otherLeaf.x > other.x);
});

test("refloats root sides to maintain balance when a branch is dragged to the opposite side", () => {
  const engine = new LayoutEngine({ verticalGap: 20 });
  const root = tree("root", []);
  root.canvasNode.x = 100;
  root.canvasNode.width = 100;

  const leftA = tree("left-a", []);
  leftA.canvasNode.x = -200;
  leftA.canvasNode.y = 0;
  const leftB = tree("left-b", []);
  leftB.canvasNode.x = -200;
  leftB.canvasNode.y = 50;

  const rightA = tree("right-a", []);
  rightA.canvasNode.x = 400;
  rightA.canvasNode.y = 0;
  const rightB = tree("right-b", []);
  rightB.canvasNode.x = 400;
  rightB.canvasNode.y = 50;

  root.children = [leftA, leftB, rightA, rightB];

  const { rightChildren, leftChildren } = engine.balanceRootChildren(
    root,
    true,
    { nodeId: "right-b", direction: "left" }
  );

  assert.equal(rightChildren.length, 2);
  assert.equal(leftChildren.length, 2);
  // right-b is kept on left side; left-a (top left) refloated to right
  assert.equal(leftChildren.map((c) => c.canvasNode.id).sort().join(","), "left-b,right-b");
  assert.equal(rightChildren.map((c) => c.canvasNode.id).sort().join(","), "left-a,right-a");
});

test("invokes edge.render when updating edge sides and applying positions", () => {
  let renderedCount = 0;
  const root = { id: "root", x: 0, y: 0, width: 100, height: 40, moveTo() {} };
  const child = { id: "child", x: 200, y: 0, width: 100, height: 40, moveTo() {} };
  const edge = {
    id: "edge-1",
    from: { node: root, side: "left" },
    to: { node: child, side: "right" },
    render() { renderedCount++; }
  };
  const canvas = {
    nodes: new Map([[root.id, root], [child.id, child]]),
    edges: new Map([[edge.id, edge]]),
    getData: () => ({ nodes: [root, child], edges: [edge] }),
    requestFrame() {},
    requestSave() {}
  };
  const engine = new LayoutEngine({ animate: false });
  engine.updateEdgeSides(canvas);
  assert.ok(renderedCount > 0, "edge.render should be called on updateEdgeSides");
  const beforeCount = renderedCount;
  engine.applyPositions(canvas, new Map([[child.id, { x: 300, y: 0 }]]), { animate: false });
  assert.ok(renderedCount > beforeCount, "edge.render should be called on applyPositions");
});

test("spreads subbranches equally to both sides without changing their order", () => {
  const engine = new LayoutEngine();
  const root = { canvasNode: { id: "root", x: 0, y: 0, width: 200, height: 60 }, children: [] };
  const childNodes = ["a", "b", "c", "d"].map((id, index) => ({
    canvasNode: { id, x: 300, y: index * 50, width: 200, height: 60 },
    children: [],
    parent: root
  }));
  root.children = childNodes;

  const { rightChildren, leftChildren } = engine.balanceRootChildren(root, false, null, { spreadEqually: true });
  assert.equal(rightChildren.length, 2);
  assert.equal(leftChildren.length, 2);
  assert.deepEqual(rightChildren.map((c) => c.canvasNode.id), ["a", "b"]);
  assert.deepEqual(leftChildren.map((c) => c.canvasNode.id), ["c", "d"]);
});

test("spreads odd number of subbranches equally (ceil on right, floor on left) preserving order", () => {
  const engine = new LayoutEngine();
  const root = { canvasNode: { id: "5", x: 0, y: 0, width: 200, height: 60 }, children: [] };
  const childNodes = ["v", "c", "d"].map((id, index) => ({
    canvasNode: { id, x: 300, y: index * 50, width: 200, height: 60 },
    children: [],
    parent: root
  }));
  root.children = childNodes;

  const { rightChildren, leftChildren } = engine.balanceRootChildren(root, false, null, { spreadEqually: true });
  assert.equal(rightChildren.length, 2);
  assert.equal(leftChildren.length, 1);
  assert.deepEqual(rightChildren.map((c) => c.canvasNode.id), ["v", "c"]);
  assert.deepEqual(leftChildren.map((c) => c.canvasNode.id), ["d"]);
});

test("automatically spreads one-sided branches equally in nested mind maps", () => {
  const makeNode = (id, x, y) => ({
    id,
    x,
    y,
    width: 200,
    height: 60,
    moveTo({ x: nextX, y: nextY }) {
      this.x = nextX;
      this.y = nextY;
    },
    nodeEl: { addClass() {}, removeClass() {} }
  });
  const root = makeNode("2", 0, 0);
  const a = makeNode("a", 300, -60);
  const b = makeNode("b", 300, 20);
  const c = makeNode("c", 300, 100);
  const d = makeNode("d", 300, 180);
  const edges = new Map([
    ["e-a", { id: "e-a", from: { node: root, side: "right" }, to: { node: a, side: "left" }, fromSide: "right", toSide: "left" }],
    ["e-b", { id: "e-b", from: { node: root, side: "right" }, to: { node: b, side: "left" }, fromSide: "right", toSide: "left" }],
    ["e-c", { id: "e-c", from: { node: root, side: "right" }, to: { node: c, side: "left" }, fromSide: "right", toSide: "left" }],
    ["e-d", { id: "e-d", from: { node: root, side: "right" }, to: { node: d, side: "left" }, fromSide: "right", toSide: "left" }]
  ]);
  const canvas = {
    nodes: new Map([["2", root], ["a", a], ["b", b], ["c", c], ["d", d]]),
    edges,
    getData: () => ({
      mindmap: true,
      mindmapParent: { canvas: "Parent.canvas", nodeId: "card-1" },
      nodes: [root, a, b, c, d].map((n) => ({ id: n.id, x: n.x, y: n.y, width: n.width, height: n.height })),
      edges: Array.from(edges.values()).map((e) => ({ id: e.id, fromNode: e.from.node.id, toNode: e.to.node.id, fromSide: e.fromSide, toSide: e.toSide }))
    }),
    requestSave() {},
    requestFrame() {}
  };
  const engine = new LayoutEngine({ animate: false });
  engine.layout(canvas);

  // First half (a, b) should remain on the right (x > 0)
  assert.ok(a.x > root.x, "a should be on right");
  assert.ok(b.x > root.x, "b should be on right");
  assert.ok(a.y < b.y, "a should be above b");

  // Second half (c, d) should float to the left (x < 0)
  assert.ok(c.x < root.x, "c should be on left");
  assert.ok(d.x < root.x, "d should be on left");
  assert.ok(c.y < d.y, "c should be above d");

  // Edges should update side directions accordingly
  assert.equal(edges.get("e-a").from.side, "right");
  assert.equal(edges.get("e-a").to.side, "left");
  assert.equal(edges.get("e-c").from.side, "left");
  assert.equal(edges.get("e-c").to.side, "right");
});

test("refloats 8 children all stacked on left into 4 on right and 4 on left preserving circular order", () => {
  const engine = new LayoutEngine({ verticalGap: 20 });
  const root = tree("root", []);
  root.canvasNode.x = 500;
  root.canvasNode.width = 200;

  // 8 nodes stacked on the left, top to bottom: g, e, c, a, b, d, f, h
  const ids = ["g", "e", "c", "a", "b", "d", "f", "h"];
  const children = ids.map((id, index) => {
    const node = tree(id, []);
    node.canvasNode.x = 100; // on left
    node.canvasNode.y = index * 50;
    return node;
  });
  root.children = children;

  const { rightChildren, leftChildren } = engine.balanceRootChildren(root, true);
  assert.equal(rightChildren.length, 4);
  assert.equal(leftChildren.length, 4);
  // Top 4 from left move to right: g, e, c, a
  assert.deepEqual(rightChildren.map((c) => c.canvasNode.id), ["g", "e", "c", "a"]);
  // Bottom 4 stay on left: b, d, f, h
  assert.deepEqual(leftChildren.map((c) => c.canvasNode.id), ["b", "d", "f", "h"]);
});

test("transfers bottom right to top left when right is too large", () => {
  const engine = new LayoutEngine({ verticalGap: 20 });
  const root = tree("root", []);
  root.canvasNode.x = 500;
  root.canvasNode.width = 200;

  // 4 on right, 0 on left
  const ids = ["r1", "r2", "r3", "r4"];
  const children = ids.map((id, index) => {
    const node = tree(id, []);
    node.canvasNode.x = 800; // on right
    node.canvasNode.y = index * 50;
    return node;
  });
  root.children = children;

  const { rightChildren, leftChildren } = engine.balanceRootChildren(root);
  assert.equal(rightChildren.length, 2);
  assert.equal(leftChildren.length, 2);
  assert.deepEqual(rightChildren.map((c) => c.canvasNode.id), ["r1", "r2"]);
  assert.deepEqual(leftChildren.map((c) => c.canvasNode.id), ["r3", "r4"]);
});

test("sequential addition from main node maintains circular ring order (top right -> bottom right -> top left -> bottom left)", () => {
  const engine = new LayoutEngine({ verticalGap: 20 });
  const root = tree("root", []);
  root.canvasNode.x = 500;
  root.canvasNode.width = 200;

  // Simulate adding nodes sequentially:
  // Node 1: added on right
  const n1 = tree("1", []); n1.canvasNode.x = 800; n1.canvasNode.y = 0;
  root.children = [n1];
  let res = engine.balanceRootChildren(root);
  assert.deepEqual(res.rightChildren.map((c) => c.canvasNode.id), ["1"]);
  assert.deepEqual(res.leftChildren.map((c) => c.canvasNode.id), []);

  // Node 2: added on left
  const n2 = tree("2", []); n2.canvasNode.x = 200; n2.canvasNode.y = 0;
  root.children = [n1, n2];
  res = engine.balanceRootChildren(root);
  assert.deepEqual(res.rightChildren.map((c) => c.canvasNode.id), ["1"]);
  assert.deepEqual(res.leftChildren.map((c) => c.canvasNode.id), ["2"]);

  // Node 3: added at bottom of left
  const n3 = tree("3", []); n3.canvasNode.x = 200; n3.canvasNode.y = 50;
  root.children = [n1, n2, n3];
  res = engine.balanceRootChildren(root);
  // Left was too big ([2, 3]), so top left (2) moved to bottom right
  assert.deepEqual(res.rightChildren.map((c) => c.canvasNode.id), ["1", "2"]);
  assert.deepEqual(res.leftChildren.map((c) => c.canvasNode.id), ["3"]);

  // Node 4: added at bottom of left
  const n4 = tree("4", []); n4.canvasNode.x = 200; n4.canvasNode.y = 100;
  root.children = [n1, n2, n3, n4];
  res = engine.balanceRootChildren(root);
  assert.deepEqual(res.rightChildren.map((c) => c.canvasNode.id), ["1", "2"]);
  assert.deepEqual(res.leftChildren.map((c) => c.canvasNode.id), ["3", "4"]);

  // Node 5: added at bottom of left
  const n5 = tree("5", []); n5.canvasNode.x = 200; n5.canvasNode.y = 150;
  root.children = [n1, n2, n3, n4, n5];
  res = engine.balanceRootChildren(root);
  // Left was too big ([3, 4, 5]), so top left (3) moved to bottom right
  assert.deepEqual(res.rightChildren.map((c) => c.canvasNode.id), ["1", "2", "3"]);
  assert.deepEqual(res.leftChildren.map((c) => c.canvasNode.id), ["4", "5"]);
});

test("single-child chains mixed with multi-child siblings never overlap on left or right", () => {
  const nodes = new Map();
  const edges = new Map();
  const addNode = (id, width, height, x = 0, y = 0) => {
    const node = {
      id,
      x,
      y,
      width,
      height,
      unknownData: {},
      moveTo(pos) {
        this.x = pos.x;
        this.y = pos.y;
      }
    };
    nodes.set(id, node);
    return node;
  };
  let edgeSeq = 0;
  const connect = (fromId, toId) => {
    const id = `e${++edgeSeq}`;
    edges.set(id, {
      id,
      from: { node: nodes.get(fromId), side: "right" },
      to: { node: nodes.get(toId), side: "left" },
      render() {}
    });
  };

  // Reproduces the exact left-side mixed 1-child chain + multi-child sibling topology
  // with wide, tall leaf cards that previously collided when 1-child skylines were omitted.
  addNode("root", 220, 72, 0, 0);
  addNode("right-anchor", 180, 72, 300, 0);
  connect("root", "right-anchor");

  addNode("left-branch", 200, 72, -300, 0);
  connect("root", "left-branch");

  const specs = [
    ["ident", 140, 60, [["ident-child", 380, 96]]],
    ["auth1", 180, 60, [
      ["auth1-a", 280, 96],
      ["auth1-b", 150, 60, [["auth1-b1", 190, 60]]],
      ["auth1-c", 140, 60, [["auth1-c1", 140, 60]]],
      ["auth1-d", 160, 72]
    ]],
    ["auth2", 180, 60, [["auth2-child", 360, 96]]],
    ["autor", 160, 60, [["autor-child", 380, 96]]],
    ["pw", 170, 72, [
      ["pw-1", 110, 60, [["pw-1a", 380, 72]]],
      ["pw-2", 160, 72, [["pw-2a", 410, 96]]],
      ["pw-3", 140, 72, [["pw-3a", 400, 72]]],
      ["pw-4", 130, 60, [["pw-4a", 340, 96]]]
    ]],
    ["bio", 170, 72, [["bio-1", 170, 60], ["bio-2", 140, 60], ["bio-3", 120, 60]]]
  ];

  const attach = (parentId, list) => {
    for (let i = 0; i < list.length; i++) {
      const [id, w, h, children] = list[i];
      addNode(id, w, h, -600, i * 80);
      connect(parentId, id);
      if (children) attach(id, children);
    }
  };
  attach("left-branch", specs);

  const canvas = {
    nodes,
    edges,
    getData: () => ({ nodes: [], edges: [] }),
    requestFrame() {},
    requestSave() {}
  };

  const engine = new LayoutEngine({ animate: false });
  engine.layout(canvas, { preserveRootSides: true });

  const list = Array.from(nodes.values());
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      assert.ok(
        !(ox > 0 && oy > 0),
        `Expected zero overlap between ${a.id} and ${b.id}, got ox=${ox}, oy=${oy}`
      );
    }
  }
});

test("randomized multi-depth radial tree with variable card sizes produces zero overlaps", () => {
  let seed = 133742;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const nodes = new Map();
  const edges = new Map();
  const addNode = (id, width, height, x, y) => {
    const node = {
      id,
      x,
      y,
      width,
      height,
      unknownData: {},
      moveTo(pos) {
        this.x = pos.x;
        this.y = pos.y;
      }
    };
    nodes.set(id, node);
    return node;
  };
  let edgeSeq = 0;
  const connect = (fromId, toId) => {
    const id = `e${++edgeSeq}`;
    edges.set(id, {
      id,
      from: { node: nodes.get(fromId), side: "right" },
      to: { node: nodes.get(toId), side: "left" },
      render() {}
    });
  };

  addNode("root", 240, 80, 0, 0);
  const frontier = [{ id: "root", depth: 0 }];
  let nextId = 1;
  while (nextId < 200 && frontier.length > 0) {
    const parent = frontier.shift();
    const count = parent.depth === 0
      ? 10
      : rand() < 0.55
        ? 1
        : 2 + Math.floor(rand() * 3);
    for (let i = 0; i < count && nextId < 200; i++) {
      const id = `n${nextId++}`;
      const w = 100 + Math.floor(rand() * 320);
      const h = 56 + Math.floor(rand() * 88);
      const x = parent.depth === 0 ? (i < 5 ? 320 : -320) : (rand() < 0.5 ? 600 : -600);
      addNode(id, w, h, x, i * 60);
      connect(parent.id, id);
      if (parent.depth < 5) frontier.push({ id, depth: parent.depth + 1 });
    }
  }

  const canvas = {
    nodes,
    edges,
    getData: () => ({ nodes: [], edges: [] }),
    requestFrame() {},
    requestSave() {}
  };

  const engine = new LayoutEngine({ animate: false });
  engine.layout(canvas);

  const list = Array.from(nodes.values());
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      assert.ok(
        !(ox > 0 && oy > 0),
        `Expected zero overlap between ${a.id} and ${b.id}, got ox=${ox}, oy=${oy}`
      );
    }
  }
});



