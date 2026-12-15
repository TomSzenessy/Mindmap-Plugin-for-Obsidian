"use strict";

const { buildForest, getGroupIds, getDescendants, findTreeForNode, propagateDirection } = require("./tree-model.js");

function getCenter(node) {
  return {
    cx: node.x + node.width / 2,
    cy: node.y + node.height / 2
  };
}
function computeEdgeSides(fromNode, toNode) {
  const fromCenter = getCenter(fromNode);
  const toCenter = getCenter(toNode);
  const dx = toCenter.cx - fromCenter.cx;
  if (dx >= 0) {
    return { fromSide: "right", toSide: "left" };
  } else {
    return { fromSide: "left", toSide: "right" };
  }
}
function isHiddenElement(element) {
  if (!element) return false;
  if (element.hasClass?.("tomindmap-collapsed-hidden") || element.classList?.contains?.("tomindmap-collapsed-hidden"))
    return true;
  return element.style?.display === "none";
}
function isHiddenNode(node) {
  if (!node) return false;
  if (isHiddenElement(node.nodeEl) || isHiddenElement(node.containerEl)) return true;
  const shell = node.nodeEl?.closest?.(".canvas-node");
  return Boolean(shell && shell !== node.nodeEl && isHiddenElement(shell));
}
function isHiddenEdge(edge) {
  if (!edge) return false;
  return isHiddenElement(edge.lineGroupEl) || isHiddenElement(edge.el) || isHiddenElement(edge.edgeEl);
}
function buildEdgeIndex(canvas) {
  const byFrom = new Map();
  for (const edge of canvas?.edges?.values?.() || []) {
    if (!edge || edge.__mindMapPreview) continue;
    const fromId = edge.from?.node?.id;
    const toId = edge.to?.node?.id;
    if (!fromId || !toId) continue;
    let map = byFrom.get(fromId);
    if (!map) {
      map = new Map();
      byFrom.set(fromId, map);
    }
    if (!map.has(toId)) map.set(toId, edge);
  }
  return byFrom;
}
function updateAllEdgeSides(canvas, persist = true, options = {}) {
  const forceRender = options.forceRender === true;
  let changed = false;
  for (const edge of canvas.edges.values()) {
    if (edge.__mindMapPreview)
      continue;
    if (isHiddenEdge(edge))
      continue;
    const fromNode = edge?.from?.node;
    const toNode = edge?.to?.node;
    if (!fromNode || !toNode)
      continue;
    const { fromSide, toSide } = computeEdgeSides(fromNode, toNode);
    const sideChanged = edge.from.side !== fromSide || edge.to.side !== toSide;
    if (sideChanged) {
      edge.from.side = fromSide;
      edge.to.side = toSide;
      changed = true;
    }
    if (sideChanged || forceRender)
      edge.render?.();
  }
  if (changed) {
    canvas.requestFrame();
    if (persist)
      canvas.requestSave();
  }
}
function registerDragEndHandler(canvas, enabled = () => true) {
  var _a, _b;
  let lastMoveUpdate = 0;
  const THROTTLE_MS = 40;
  const moveHandler = (e) => {
    if (!enabled())
      return;
    if (e.buttons === 0)
      return;
    const now = Date.now();
    if (now - lastMoveUpdate < THROTTLE_MS)
      return;
    lastMoveUpdate = now;
    updateAllEdgeSides(canvas);
  };
  const upHandler = () => {
    if (!enabled())
      return;
    updateAllEdgeSides(canvas);
  };
  (_a = canvas.wrapperEl) == null ? void 0 : _a.addEventListener("pointermove", moveHandler);
  (_b = canvas.wrapperEl) == null ? void 0 : _b.addEventListener("pointerup", upHandler);
  return () => {
    var _a2, _b2;
    (_a2 = canvas.wrapperEl) == null ? void 0 : _a2.removeEventListener("pointermove", moveHandler);
    (_b2 = canvas.wrapperEl) == null ? void 0 : _b2.removeEventListener("pointerup", upHandler);
  };
}

/**
 * 1D piecewise-constant skyline over X for exact O(S) collision packing.
 *
 * A skyline is `{ segs: [{ x0, x1, y }, ...], dy }` where `segs` are strictly
 * ordered, non-overlapping X intervals and `dy` is a lazy vertical offset so
 * shifting an entire subtree's skyline is O(1).
 *
 * `mode === "max"` tracks the bottom envelope (maximum Y per X interval).
 * `mode === "min"` tracks the top envelope (minimum Y per X interval).
 */
function mergeTwoSkylines(a, b, mode) {
  const aSegs = a.segs;
  const bSegs = b.segs;
  const aDy = a.dy;
  const bDy = b.dy;
  if (aSegs.length === 0) return { segs: bSegs.slice(), dy: bDy };
  if (bSegs.length === 0) return { segs: aSegs.slice(), dy: aDy };
  const isMax = mode === "max";
  const next = [];
  const pushSeg = (x0, x1, y) => {
    if (!(x0 < x1)) return;
    const prev = next.length > 0 ? next[next.length - 1] : null;
    if (prev && prev.x1 === x0 && prev.y === y) {
      prev.x1 = x1;
    } else {
      next.push({ x0, x1, y });
    }
  };
  let i = 0;
  let j = 0;
  let x = Math.min(aSegs[0].x0, bSegs[0].x0);
  while (i < aSegs.length || j < bSegs.length) {
    while (i < aSegs.length && aSegs[i].x1 <= x) i++;
    while (j < bSegs.length && bSegs[j].x1 <= x) j++;
    const sa = i < aSegs.length ? aSegs[i] : null;
    const sb = j < bSegs.length ? bSegs[j] : null;
    if (!sa && !sb) break;
    const inA = sa !== null && sa.x0 <= x;
    const inB = sb !== null && sb.x0 <= x;
    if (!inA && !inB) {
      x = sa && sb ? Math.min(sa.x0, sb.x0) : (sa ? sa.x0 : sb.x0);
      continue;
    }
    let nextX = Infinity;
    if (sa) nextX = Math.min(nextX, inA ? sa.x1 : sa.x0);
    if (sb) nextX = Math.min(nextX, inB ? sb.x1 : sb.x0);
    let y;
    if (inA && inB) {
      const ya = sa.y + aDy;
      const yb = sb.y + bDy;
      y = isMax ? (ya >= yb ? ya : yb) : (ya <= yb ? ya : yb);
    } else if (inA) {
      y = sa.y + aDy;
    } else {
      y = sb.y + bDy;
    }
    pushSeg(x, nextX, y);
    x = nextX;
  }
  return { segs: next, dy: 0 };
}

function expandSkylineX(sky, expandX) {
  if (!expandX || sky.segs.length === 0) return sky;
  // Expand every segment by +-expandX and resolve overlaps in O(S) using a
  // monotonic merge (source segments are already sorted by x0).
  const out = [];
  const dy = sky.dy;
  for (let i = 0; i < sky.segs.length; i++) {
    const seg = sky.segs[i];
    const x0 = seg.x0 - expandX;
    const x1 = seg.x1 + expandX;
    const y = seg.y + dy;
    if (out.length === 0 || out[out.length - 1].x1 <= x0) {
      out.push({ x0, x1, y });
    } else {
      // Overlap with tail segments — merge via small local splice/merge.
      let cut = out.length;
      while (cut > 0 && out[cut - 1].x1 > x0) cut--;
      const tail = out.splice(cut);
      const merged = mergeTwoSkylines({ segs: tail, dy: 0 }, { segs: [{ x0, x1, y }], dy: 0 }, "max");
      for (let m = 0; m < merged.segs.length; m++) out.push(merged.segs[m]);
    }
  }
  return { segs: out, dy: 0 };
}

function insertSingleSegment(sky, x0, x1, y, mode) {
  const segs = sky.segs;
  const relY = y - sky.dy;
  if (segs.length === 0) {
    segs.push({ x0, x1, y: relY });
    return sky;
  }
  // Fast O(1) append/prepend when strictly outside existing X range (true for
  // single-child chains in either left or right branch direction).
  if (x0 >= segs[segs.length - 1].x1) {
    const last = segs[segs.length - 1];
    if (last.x1 === x0 && last.y === relY) last.x1 = x1;
    else segs.push({ x0, x1, y: relY });
    return sky;
  }
  if (x1 <= segs[0].x0) {
    // Store in sorted order; for left-growing chains keep a reverse-friendly merge
    // only when overlapping, or unshift only when tiny; for deep left chains,
    // use mergeTwoSkylines only if overlapping.
    if (segs.length <= 32) {
      const first = segs[0];
      if (first.x0 === x1 && first.y === relY) first.x0 = x0;
      else segs.unshift({ x0, x1, y: relY });
      return sky;
    }
  }
  return mergeTwoSkylines(sky, { segs: [{ x0, x1, y }], dy: 0 }, mode);
}

/**
 * Compute the minimum vertical shift >= 0 so that `topSkyline` clears
 * `bottomSkyline` (already expanded horizontally by xClearance) with at
 * least `gap` vertical gutter. Runs in O(|bottomSkyline| + |topSkyline|).
 */
function computeSkylineShift(bottomSkyline, topSkyline, dx, gap) {
  const bSegs = bottomSkyline.segs;
  const tSegs = topSkyline.segs;
  const bDy = bottomSkyline.dy;
  const tDy = topSkyline.dy;
  let shift = 0;
  let i = 0;
  let j = 0;
  while (i < bSegs.length && j < tSegs.length) {
    const b = bSegs[i];
    const t = tSegs[j];
    const t0 = t.x0 + dx;
    const t1 = t.x1 + dx;
    if (b.x1 <= t0) {
      i++;
    } else if (t1 <= b.x0) {
      j++;
    } else {
      const needed = (b.y + bDy) + gap - (t.y + tDy);
      if (needed > shift) shift = needed;
      if (b.x1 < t1) i++;
      else j++;
    }
  }
  return shift;
}

// src/mindmap/layout-engine.ts
var DEFAULT_CONFIG = {
  horizontalGap: 80,
  verticalGap: 20,
  nodeWidth: 300,
  nodeHeight: 60,
  animate: true
};
var LayoutEngine = class {
  constructor(config) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this._animationTimers = new WeakMap();
  }
  /**
   * Recalculate and apply layout to all trees in the canvas.
   * Each root's children are partitioned into left/right groups and
   * laid out independently, centered around their own root.
   */
  updateEdgeSides(canvas, options = {}) {
    updateAllEdgeSides(canvas, options.persist !== false, options);
  }
  withHeightCache(callback) {
    const previous = this._heightCache;
    this._heightCache = new Map();
    try {
      return callback();
    } finally {
      this._heightCache = previous;
    }
  }

  layout(canvas, options = {}) {
    return this.withHeightCache(() => this.layoutWithHeightCache(canvas, options));
  }

  layoutWithHeightCache(canvas, options = {}) {
    const groupIds = options.groupIds || getGroupIds(canvas);
    const forest = options.forest || buildForest(canvas, { includeHidden: false, groupIds });
    if (forest.length === 0)
      return;
    const edgeIndex = buildEdgeIndex(canvas);
    const nestedDirections = new Map();
    for (const root of forest) {
      const stack = [];
      for (let index = root.children.length - 1; index >= 0; index--)
        stack.push(root.children[index]);
      while (stack.length > 0) {
        const node = stack.pop();
        if (node.parent?.parent) {
          const nodeCenter = node.canvasNode.x + node.canvasNode.width / 2;
          const parentCenter = node.parent.canvasNode.x + node.parent.canvasNode.width / 2;
          nestedDirections.set(node.canvasNode.id, nodeCenter >= parentCenter ? "right" : "left");
        }
        for (let index = node.children.length - 1; index >= 0; index--)
          stack.push(node.children[index]);
      }
    }
    const isNestedMap = Boolean(
      canvas?.data?.mindmapParent ?? (typeof canvas?.getData === "function" && !canvas.data ? canvas.getData()?.mindmapParent : false)
    );
    const positions = /* @__PURE__ */ new Map();
    const visibleIds = new Set();
    for (const root of forest) {
      const rootX = root.canvasNode.x;
      const rootY = root.canvasNode.y;
      positions.set(root.canvasNode.id, { x: rootX, y: rootY });
      visibleIds.add(root.canvasNode.id);
      const preserveSides = Boolean(options.preserveRootSides);
      const balanceOptions = { ...options, isNestedMap, nestedDirections };
      const { rightChildren, leftChildren } = this.balanceRootChildren(
        root,
        preserveSides,
        options.branchDirectionOverride,
        balanceOptions
      );
      // A complete mind-map reflow is radial: once a top-level branch has a
      // side, every descendant must continue outward on that same side. Keeping
      // old nested directions here lets translated subtrees fold back through
      // the root and overlap branches already packed on the opposite side.
      const forceRootBranchIds = new Set(
        [...rightChildren, ...leftChildren].map((child) => child.canvasNode.id)
      );
      const layoutOptions = { ...balanceOptions, forceRootBranchIds };
      this.layoutGroup(root, rightChildren, "right", rootX, rootY, positions, layoutOptions);
      this.layoutGroup(root, leftChildren, "left", rootX, rootY, positions, layoutOptions);
      for (const child of rightChildren) {
        this.enforceSubtreeDirection(canvas, child, "right", edgeIndex, false);
      }
      for (const child of leftChildren) {
        this.enforceSubtreeDirection(canvas, child, "left", edgeIndex, false);
      }
    }
    for (const id of positions.keys()) visibleIds.add(id);
    this.applyPositions(canvas, positions, options);
    if (options.persist !== false && options.displaceFloating !== false)
      this.displaceFloatingNodes(canvas, { ...options, groupIds, visibleIds });
    updateAllEdgeSides(canvas, options.persist !== false);
    const override = options.branchDirectionOverride;
    if (override?.nodeId && override.direction) {
      const branch = findTreeForNode(forest, override.nodeId);
      if (branch)
        this.enforceSubtreeDirection(canvas, branch, override.direction, edgeIndex, true);
    }
  }
  /**
   * Partially re-layout only the children of a specific parent node
   * (and their subtrees). The parent stays in place; everything
   * outside this parent's subtree is untouched.
   */
  layoutChildren(canvas, parentNodeId, directionOverride = null, options = {}) {
    return this.withHeightCache(() => {
      const forest = options.forest || buildForest(canvas, { includeHidden: false });
      if (forest.length === 0)
        return;
      const parentTreeNode = findTreeForNode(forest, parentNodeId);
      this.layoutTreeNodeChildren(canvas, parentTreeNode, directionOverride, {
        ...options,
        forest
      });
    });
  }
  /** Layout one already-resolved topic from the shared visible forest. */
  layoutTreeNodeChildren(canvas, parentTreeNode, directionOverride = null, options = {}) {
    if (!parentTreeNode || parentTreeNode.children.length === 0)
      return;
    const edgeIndex = options.edgeIndex || buildEdgeIndex(canvas);
    const positions = /* @__PURE__ */ new Map();
    if (!parentTreeNode.parent || options.treatAsRoot) {
      const rootX = parentTreeNode.canvasNode.x;
      const rootY = parentTreeNode.canvasNode.y;
      if (directionOverride) {
        propagateDirection(parentTreeNode, directionOverride);
        this.layoutGroup(parentTreeNode, parentTreeNode.children, directionOverride, rootX, rootY, positions, options);
      } else {
        const preserveSides = Boolean(options.preserveRootSides);
        const { rightChildren, leftChildren } = this.balanceRootChildren(
          parentTreeNode,
          preserveSides,
          options.branchDirectionOverride,
          options
        );
        this.layoutGroup(parentTreeNode, rightChildren, "right", rootX, rootY, positions, options);
        this.layoutGroup(parentTreeNode, leftChildren, "left", rootX, rootY, positions, options);
        for (const child of rightChildren) {
          this.enforceSubtreeDirection(canvas, child, "right", edgeIndex, false);
        }
        for (const child of leftChildren) {
          this.enforceSubtreeDirection(canvas, child, "left", edgeIndex, false);
        }
      }
    } else {
      const px = parentTreeNode.canvasNode.x;
      const py = parentTreeNode.canvasNode.y;
      const direction = directionOverride || parentTreeNode.direction || (parentTreeNode.canvasNode.x >= parentTreeNode.parent.canvasNode.x ? "right" : "left");
      propagateDirection(parentTreeNode, direction);
      this.layoutGroup(parentTreeNode, parentTreeNode.children, direction, px, py, positions);
      if (direction)
        this.enforceSubtreeDirection(canvas, parentTreeNode, direction, edgeIndex, false);
    }
    if (options.collectIntoPositions) {
      for (const [id, pos] of positions) options.collectIntoPositions.set(id, pos);
      return;
    }
    this.applyPositions(canvas, positions, options);
    updateAllEdgeSides(canvas, options.persist !== false);
    if (directionOverride)
      this.enforceSubtreeDirection(canvas, parentTreeNode, directionOverride, edgeIndex, true);
  }
  /**
   * Attached branches have one non-negotiable orientation: their outgoing
   * edges leave opposite the branch root's incoming arrow. Apply this after
   * geometry-based edge updates so coordinates cannot contradict topology.
   */
  enforceSubtreeDirection(canvas, root, direction, edgeIndex = null, renderEdges = true) {
    const index = edgeIndex || buildEdgeIndex(canvas);
    const fromSide = direction === "left" ? "left" : "right";
    const toSide = fromSide === "left" ? "right" : "left";
    const stack = [root];
    let changed = false;
    while (stack.length > 0) {
      const parent = stack.pop();
      const children = parent.children;
      if (!children || children.length === 0) continue;
      const outgoing = index.get(parent.canvasNode.id);
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        const edge = outgoing?.get(child.canvasNode.id);
        if (edge) {
          if (edge.from.side !== fromSide || edge.to.side !== toSide) {
            edge.from.side = fromSide;
            edge.to.side = toSide;
            changed = true;
            if (renderEdges) edge.render?.();
          }
        }
        stack.push(child);
      }
    }
    if (changed && renderEdges)
      canvas.requestFrame();
  }
  /**
   * Preserve circular branch order (Top Right -> Bottom Right -> Top Left -> Bottom Left)
   * and balance root sides by visible subtree height.
   *
   * Collapsed branches have no visible children in the layout forest, so their
   * weight is strictly their single card height; expanded branches carry their
   * full stacked height. When all branches have equal height, the split matches
   * ceil(n / 2) on the right and floor(n / 2) on the left.
   */
  balanceRootChildren(root, preserveExistingSides = false, branchDirectionOverride = null, options = {}) {
    const heightCache = this._heightCache || new Map();
    const gap = this.compactVerticalGap();
    const rootCx = root.canvasNode.x + root.canvasNode.width / 2;
    const byPosition = (a, b) => {
      const dy = a.canvasNode.y - b.canvasNode.y;
      if (dy !== 0) return dy;
      const dx = a.canvasNode.x - b.canvasNode.x;
      if (dx !== 0) return dx;
      const aId = String(a.canvasNode.id);
      const bId = String(b.canvasNode.id);
      return aId < bId ? -1 : (aId > bId ? 1 : 0);
    };

    const pinnedChild = branchDirectionOverride?.nodeId
      ? root.children.find((child) => child.canvasNode.id === branchDirectionOverride.nodeId)
      : null;
    const pinnedDirection = pinnedChild && (branchDirectionOverride.direction === "left" || branchDirectionOverride.direction === "right")
      ? branchDirectionOverride.direction
      : null;

    const sideOf = (child) => {
      if (child === pinnedChild && pinnedDirection) {
        return pinnedDirection;
      }
      return (child.canvasNode.x + child.canvasNode.width / 2 >= rootCx) ? "right" : "left";
    };

    const right = root.children.filter((child) => sideOf(child) === "right").sort(byPosition);
    const left = root.children.filter((child) => sideOf(child) === "left").sort(byPosition);

    const ordered = [...right, ...left];
    root.children = ordered;
    const n = ordered.length;
    if (n === 0)
      return { rightChildren: [], leftChildren: [] };

    const heights = new Float64Array(n);
    const prefix = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) {
      heights[i] = this.measureSubtreeHeight(ordered[i], heightCache);
      prefix[i + 1] = prefix[i] + heights[i];
    }

    const idealCount = Math.ceil(n / 2);
    let split = idealCount;
    if (n >= 2 && !options.spreadEqually) {
      let bestDiff = Infinity;
      let bestCountDelta = Infinity;
      for (let k = 1; k < n; k++) {
        const rightH = prefix[k] + (k - 1) * gap;
        const leftH = (prefix[n] - prefix[k]) + (n - k - 1) * gap;
        const diff = Math.abs(rightH - leftH);
        const countDelta = Math.abs(k - idealCount);
        if (
          diff < bestDiff - 0.5 ||
          (Math.abs(diff - bestDiff) <= 0.5 &&
            (countDelta < bestCountDelta || (countDelta === bestCountDelta && k > split)))
        ) {
          bestDiff = diff;
          bestCountDelta = countDelta;
          split = k;
        }
      }
    }

    let rightChildren = ordered.slice(0, split);
    let leftChildren = ordered.slice(split);

    if (pinnedChild && pinnedDirection) {
      const heightOf = (list) => {
        if (list.length === 0) return 0;
        let sum = (list.length - 1) * gap;
        for (let i = 0; i < list.length; i++)
          sum += this.measureSubtreeHeight(list[i], heightCache);
        return sum;
      };
      if (pinnedDirection === "left" && !leftChildren.includes(pinnedChild)) {
        rightChildren = rightChildren.filter((c) => c !== pinnedChild);
        leftChildren.push(pinnedChild);
        leftChildren.sort(byPosition);
        // Refloat from top-left to bottom-right while it improves balance (or right is empty).
        while (leftChildren.length > 1) {
          const donorIndex = leftChildren.findIndex((c) => c !== pinnedChild);
          if (donorIndex < 0) break;
          const donor = leftChildren[donorIndex];
          const donorH = this.measureSubtreeHeight(donor, heightCache);
          const curDiff = Math.abs(heightOf(rightChildren) - heightOf(leftChildren));
          const nextRightH = rightChildren.length === 0 ? donorH : heightOf(rightChildren) + gap + donorH;
          const nextLeftH = leftChildren.length <= 1 ? 0 : heightOf(leftChildren) - gap - donorH;
          const nextDiff = Math.abs(nextRightH - nextLeftH);
          if (rightChildren.length === 0 || nextDiff < curDiff - 0.5 || (Math.abs(nextDiff - curDiff) <= 0.5 && rightChildren.length < leftChildren.length)) {
            leftChildren.splice(donorIndex, 1);
            rightChildren.push(donor);
          } else {
            break;
          }
        }
      } else if (pinnedDirection === "right" && !rightChildren.includes(pinnedChild)) {
        leftChildren = leftChildren.filter((c) => c !== pinnedChild);
        rightChildren.push(pinnedChild);
        rightChildren.sort(byPosition);
        while (rightChildren.length > 1) {
          let donorIndex = -1;
          for (let i = rightChildren.length - 1; i >= 0; i--) {
            if (rightChildren[i] !== pinnedChild) {
              donorIndex = i;
              break;
            }
          }
          if (donorIndex < 0) break;
          const donor = rightChildren[donorIndex];
          const donorH = this.measureSubtreeHeight(donor, heightCache);
          const curDiff = Math.abs(heightOf(rightChildren) - heightOf(leftChildren));
          const nextRightH = rightChildren.length <= 1 ? 0 : heightOf(rightChildren) - gap - donorH;
          const nextLeftH = leftChildren.length === 0 ? donorH : heightOf(leftChildren) + gap + donorH;
          const nextDiff = Math.abs(nextRightH - nextLeftH);
          if (leftChildren.length === 0 || nextDiff < curDiff - 0.5 || (Math.abs(nextDiff - curDiff) <= 0.5 && leftChildren.length < rightChildren.length)) {
            rightChildren.splice(donorIndex, 1);
            leftChildren.unshift(donor);
          } else {
            break;
          }
        }
      }
    }

    for (const child of rightChildren) {
      child.direction = "right";
      propagateDirection(child, "right");
    }
    for (const child of leftChildren) {
      child.direction = "left";
      propagateDirection(child, "left");
    }
    return { rightChildren, leftChildren };
  }
  measureSubtreeHeight(node, heights = this._heightCache || new Map()) {
    if (!node) return this.config.nodeHeight;
    if (heights.has(node)) return heights.get(node);
    const stack = [{ node, expanded: false }];
    const visiting = new Set();
    while (stack.length > 0) {
      const current = stack.pop();
      if (!current || heights.has(current.node)) continue;
      if (!current.expanded) {
        if (visiting.has(current.node)) continue;
        visiting.add(current.node);
        stack.push({ node: current.node, expanded: true });
        for (let index = current.node.children.length - 1; index >= 0; index--)
          stack.push({ node: current.node.children[index], expanded: false });
        continue;
      }
      const ownHeight = current.node.canvasNode.height || this.config.nodeHeight;
      let childHeight = 0;
      for (let index = 0; index < current.node.children.length; index++) {
        if (index > 0) childHeight += this.config.verticalGap;
        childHeight += heights.get(current.node.children[index]) || 0;
      }
      heights.set(current.node, Math.max(ownHeight, childHeight));
      visiting.delete(current.node);
    }
    return heights.get(node) || this.config.nodeHeight;
  }
  /**
   * Layout a group of same-side children, vertically centered around root.
   * Uses skyline-based contour packing for O(N) compact spacing.
   */
  layoutGroup(root, children, direction, rootX, rootY, positions, options = {}) {
    if (children.length === 0)
      return;
    const rootH = root.canvasNode.height || this.config.nodeHeight;
    const rootW = root.canvasNode.width || this.config.nodeWidth;
    const rootCenterY = rootY + rootH / 2;
    const compact = this.compactVerticalGap();
    const xClearance = Math.max(8, this.config.verticalGap);
    const subtrees = [];
    for (const child of children) {
      const childDirection = options.branchDirectionOverride?.nodeId === child.canvasNode.id
        ? options.branchDirectionOverride.direction
        : direction;
      const forceChildDirection = options.branchDirectionOverride?.nodeId === child.canvasNode.id
        || options.forceRootBranchIds?.has(child.canvasNode.id);
      const childW = child.canvasNode.width || this.config.nodeWidth;
      const childX = childDirection === "right" ? rootX + rootW + this.config.horizontalGap : rootX - childW - this.config.horizontalGap;
      const tempPositions = /* @__PURE__ */ new Map();
      const layout = this.layoutSubtree(
        child,
        childX,
        0,
        0,
        childDirection,
        tempPositions,
        options,
        forceChildDirection,
        { collectRectangles: false, needSkyline: children.length > 1 }
      );
      subtrees.push({
        positions: tempPositions,
        topSkyline: layout.topSkyline,
        bottomSkyline: layout.bottomSkyline,
        minY: layout.minY,
        maxY: layout.maxY
      });
    }
    let bottomSkyline = { segs: [], dy: 0 };
    const yOffsets = new Float64Array(subtrees.length);
    let blockTop = Number.POSITIVE_INFINITY;
    let blockBottom = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < subtrees.length; i++) {
      const sub = subtrees[i];
      const shift = i === 0 ? 0 : computeSkylineShift(bottomSkyline, sub.topSkyline, 0, compact);
      yOffsets[i] = shift;
      if (subtrees.length > 1 && i < subtrees.length - 1) {
        const expanded = expandSkylineX({ segs: sub.bottomSkyline.segs, dy: sub.bottomSkyline.dy + shift }, xClearance);
        bottomSkyline = i === 0 ? expanded : mergeTwoSkylines(bottomSkyline, expanded, "max");
      }
      if (sub.minY + shift < blockTop) blockTop = sub.minY + shift;
      if (sub.maxY + shift > blockBottom) blockBottom = sub.maxY + shift;
    }
    const globalShift = rootCenterY - (blockTop + blockBottom) / 2;
    for (let i = 0; i < subtrees.length; i++) {
      const yShift = yOffsets[i] + globalShift;
      for (const [id, pos] of subtrees[i].positions) {
        positions.set(id, { x: pos.x, y: pos.y + yShift });
      }
    }
  }
  /**
   * Lay out a node and all its descendants with one iterative postorder skyline
   * pass and one final O(N) offset-propagation pass — eliminating O(N^2)
   * all-pairs rectangle checks and repeated subtree shifts.
   */
  layoutSubtree(node, nodeX, nodeY, depth, direction, positions, options = {}, forcedDirection = false, internal = {}) {
    const entries = [];
    const pending = [{
      node,
      depth,
      direction,
      forcedDirection,
      originX: nodeX,
      originY: nodeY,
      parent: null
    }];
    while (pending.length > 0) {
      const current = pending.pop();
      const nodeW = current.node.canvasNode.width || this.config.nodeWidth;
      const nodeH = current.node.canvasNode.height || this.config.nodeHeight;
      const entry = {
        node: current.node,
        depth: current.depth,
        direction: current.direction,
        children: [],
        originX: current.originX,
        originY: current.originY,
        width: nodeW,
        height: nodeH,
        shiftX: 0,
        shiftY: 0,
        minY: current.originY,
        maxY: current.originY + nodeH,
        topSkyline: null,
        bottomSkyline: null
      };
      if (current.parent)
        current.parent.children.push(entry);
      entries.push(entry);
      for (let index = current.node.children.length - 1; index >= 0; index--) {
        const child = current.node.children[index];
        const isDirectionOverride = options.branchDirectionOverride?.nodeId === child.canvasNode.id;
        const childDirection = current.forcedDirection
          ? current.direction
          : isDirectionOverride
            ? options.branchDirectionOverride.direction
            : options.nestedDirections?.get(child.canvasNode.id) || current.direction;
        const childW = child.canvasNode.width || this.config.nodeWidth;
        const childX = childDirection === "right"
          ? current.originX + nodeW + this.config.horizontalGap
          : current.originX - childW - this.config.horizontalGap;
        pending.push({
          node: child,
          depth: current.depth + 1,
          direction: childDirection,
          forcedDirection: current.forcedDirection || isDirectionOverride,
          originX: childX,
          originY: 0,
          parent: entry
        });
      }
    }

    const compact = this.compactVerticalGap();
    const xClearance = Math.max(8, this.config.verticalGap);
    const needTopBottomSkyline = internal.needSkyline !== false;
    const buildEntrySkylines = (root) => {
      if (root.topSkyline) return;
      if (root.children.length === 0) {
        root.topSkyline = {
          segs: [{ x0: root.originX, x1: root.originX + root.width, y: root.originY }],
          dy: 0
        };
        root.bottomSkyline = {
          segs: [{ x0: root.originX, x1: root.originX + root.width, y: root.originY + root.height }],
          dy: 0
        };
        return;
      }
      // root.topSkyline === null guarantees every node in this subtree has <= 1 child
      // (a single-child chain whose skyline construction was deferred). Walk the chain
      // once, sort by x0, and coalesce into exact top/bottom skylines.
      const chainRects = [];
      let cur = root;
      let accX = 0;
      let accY = 0;
      while (cur) {
        const x0 = cur.originX + accX;
        const x1 = x0 + cur.width;
        const y0 = cur.originY + accY;
        const y1 = y0 + cur.height;
        chainRects.push({ x0, x1, y0, y1 });
        const next = cur.children.length > 0 ? cur.children[0] : null;
        if (next) {
          accX += next.shiftX;
          accY += next.shiftY;
        }
        cur = next;
      }
      chainRects.sort((a, b) => a.x0 - b.x0);
      let tSky = { segs: [], dy: 0 };
      let bSky = { segs: [], dy: 0 };
      for (let i = 0; i < chainRects.length; i++) {
        const rect = chainRects[i];
        tSky = insertSingleSegment(tSky, rect.x0, rect.x1, rect.y0, "min");
        bSky = insertSingleSegment(bSky, rect.x0, rect.x1, rect.y1, "max");
      }
      root.topSkyline = tSky;
      root.bottomSkyline = bSky;
    };
    for (let index = entries.length - 1; index >= 0; index--) {
      const entry = entries[index];
      const children = entry.children;
      if (children.length === 0)
        continue;
      if (children.length === 1) {
        const child = children[0];
        const centerShift = entry.originY + entry.height / 2 - (child.minY + child.maxY) / 2;
        child.shiftY += centerShift;
        entry.minY = Math.min(entry.minY, child.minY + centerShift);
        entry.maxY = Math.max(entry.maxY, child.maxY + centerShift);
        if (child.topSkyline) {
          child.topSkyline.dy += centerShift;
          child.bottomSkyline.dy += centerShift;
          entry.topSkyline = insertSingleSegment(child.topSkyline, entry.originX, entry.originX + entry.width, entry.originY, "min");
          entry.bottomSkyline = insertSingleSegment(child.bottomSkyline, entry.originX, entry.originX + entry.width, entry.originY + entry.height, "max");
          child.topSkyline = null;
          child.bottomSkyline = null;
        }
        continue;
      }
      const yOffsets = new Float64Array(children.length);
      let combinedBottom = { segs: [], dy: 0 };
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        buildEntrySkylines(child);
        const shift = i === 0 ? 0 : computeSkylineShift(combinedBottom, child.topSkyline, 0, compact);
        yOffsets[i] = shift;
        const expanded = expandSkylineX({ segs: child.bottomSkyline.segs, dy: child.bottomSkyline.dy + shift }, xClearance);
        combinedBottom = i === 0 ? expanded : mergeTwoSkylines(combinedBottom, expanded, "max");
      }
      let blockTop = Infinity;
      let blockBottom = -Infinity;
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        const top = child.minY + yOffsets[i];
        const bottom = child.maxY + yOffsets[i];
        if (top < blockTop) blockTop = top;
        if (bottom > blockBottom) blockBottom = bottom;
      }
      const centerShift = entry.originY + entry.height / 2 - (blockTop + blockBottom) / 2;
      let topSky = { segs: [{ x0: entry.originX, x1: entry.originX + entry.width, y: entry.originY }], dy: 0 };
      let bottomSky = { segs: [{ x0: entry.originX, x1: entry.originX + entry.width, y: entry.originY + entry.height }], dy: 0 };
      let minY = entry.minY;
      let maxY = entry.maxY;
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        const dy = yOffsets[i] + centerShift;
        child.shiftY += dy;
        const cMinY = child.minY + dy;
        const cMaxY = child.maxY + dy;
        if (cMinY < minY) minY = cMinY;
        if (cMaxY > maxY) maxY = cMaxY;
        child.topSkyline.dy += dy;
        child.bottomSkyline.dy += dy;
        topSky = mergeTwoSkylines(topSky, child.topSkyline, "min");
        bottomSky = mergeTwoSkylines(bottomSky, child.bottomSkyline, "max");
        child.topSkyline = null;
        child.bottomSkyline = null;
      }
      entry.topSkyline = topSky;
      entry.bottomSkyline = bottomSky;
      entry.minY = minY;
      entry.maxY = maxY;
    }

    // Single O(N) preorder pass to materialize final coordinates.
    const rootEntry = entries[0];
    if (needTopBottomSkyline && !rootEntry.topSkyline) {
      buildEntrySkylines(rootEntry);
    }
    const wantRects = internal.collectRectangles !== false;
    const contour = wantRects ? /* @__PURE__ */ new Map() : null;
    const rectangles = wantRects ? [] : null;
    const stack = [{ entry: rootEntry, accX: rootEntry.shiftX, accY: rootEntry.shiftY }];
    while (stack.length > 0) {
      const { entry, accX, accY } = stack.pop();
      const x = entry.originX + accX;
      const y = entry.originY + accY;
      positions.set(entry.node.canvasNode.id, { x, y });
      if (wantRects) {
        const extent = contour.get(entry.depth);
        if (extent) {
          if (y < extent.top) extent.top = y;
          if (y + entry.height > extent.bottom) extent.bottom = y + entry.height;
        } else {
          contour.set(entry.depth, { top: y, bottom: y + entry.height });
        }
        rectangles.push({ left: x, right: x + entry.width, top: y, bottom: y + entry.height });
      }
      for (let i = entry.children.length - 1; i >= 0; i--) {
        const child = entry.children[i];
        stack.push({ entry: child, accX: accX + child.shiftX, accY: accY + child.shiftY });
      }
    }
    return {
      contour,
      rectangles,
      topSkyline: rootEntry.topSkyline,
      bottomSkyline: rootEntry.bottomSkyline,
      minY: rootEntry.minY,
      maxY: rootEntry.maxY
    };
  }
  /**
   * Compacted vertical gutter used between stacked cards: 70% of the
   * configured gap — tight enough that a folded band reads as one column,
   * never tighter than 8px so card edges stay visually distinct.
   */
  compactVerticalGap() {
    return Math.max(8, Math.round(this.config.verticalGap * 0.7));
  }
  /**
   * Horizontal gap scaled to the map's silhouette. A tall shallow map (a big
   * stack of branches, few levels deep) has free side space, so the gap grows
   * up to 125% of the configured value to round the map out; a map that is
   * wider than tall tightens to 55% so deep chains stay compact.
   */
  getAdaptiveHorizontalGap(branches) {
    const list = branches || [];
    const heightCache = this._heightCache || new Map();
    let height = 0;
    let maxDepth = 1;
    for (let index = 0; index < list.length; index++) {
      height += this.measureSubtreeHeight(list[index], heightCache);
      if (index > 0)
        height += this.compactVerticalGap();
      let depth = 0;
      const stack = [{ node: list[index], level: 1 }];
      while (stack.length > 0) {
        const current = stack.pop();
        if (current.level > depth)
          depth = current.level;
        for (const child of current.node.children)
          stack.push({ node: child, level: current.level + 1 });
      }
      if (depth > maxDepth)
        maxDepth = depth;
    }
    const width = maxDepth * (this.config.nodeWidth || 300);
    const tallness = width > 0 ? height / width : 1;
    const factor = Math.min(1.25, Math.max(0.55, 0.55 * Math.max(1, tallness)));
    return Math.round(this.config.horizontalGap * factor);
  }
  /**
   * Pack subtrees into outward bands using an O(S) X-skyline for exact
   * collision-free stacking.
   */
  foldPack(subtrees, signs, seedRect = null, options = {}) {
    const compact = options.gap ?? this.compactVerticalGap();
    const folding = options.fold !== false;
    const xClearance = Math.max(8, this.config.verticalGap);
    const foldExtent = (this.config.nodeHeight || 60) * 12;
    const MAX_PER_BAND = folding ? 3 : Infinity;
    const combinedRectangles = seedRect ? [{ ...seedRect }] : [];
    const combinedContour = /* @__PURE__ */ new Map();
    if (subtrees.length === 0)
      return { xOffsets: [], yOffsets: [], combinedContour, combinedRectangles };
    const extents = subtrees.map((sub) => {
      const rectangles = sub.rectangles || [];
      let top = Infinity, bottom = -Infinity, left = Infinity, right = -Infinity;
      for (const rectangle of rectangles) {
        if (rectangle.top < top) top = rectangle.top;
        if (rectangle.bottom > bottom) bottom = rectangle.bottom;
        if (rectangle.left < left) left = rectangle.left;
        if (rectangle.right > right) right = rectangle.right;
      }
      return { top, bottom, height: bottom - top, width: right - left };
    });
    let maximumExtent = 0;
    for (const extent of extents) maximumExtent = Math.max(maximumExtent, extent.width);
    const pitch = maximumExtent + this.config.horizontalGap;
    const xOffsets = [];
    const bands = /* @__PURE__ */ new Map();
    for (let i = 0; i < subtrees.length; i++) {
      const sign = signs[i] >= 0 ? 1 : -1;
      let band = bands.get(sign);
      if (!band) {
        band = { index: 0, count: 0, extent: 0 };
        bands.set(sign, band);
      }
      const height = extents[i].height;
      if (band.count >= MAX_PER_BAND || folding && band.count > 0 && band.extent + compact + height > foldExtent) {
        band.index++;
        band.count = 0;
        band.extent = 0;
      }
      band.extent = band.count === 0 ? height : band.extent + compact + height;
      band.count++;
      xOffsets.push(sign * band.index * pitch || 0);
    }
    let bottomSkyline = seedRect
      ? { segs: [{ x0: seedRect.left - xClearance, x1: seedRect.right + xClearance, y: seedRect.bottom }], dy: 0 }
      : { segs: [], dy: 0 };
    const yOffsets = [];
    for (let i = 0; i < subtrees.length; i++) {
      const sub = subtrees[i];
      const dx = xOffsets[i];
      const rects = sub.rectangles || [];
      let topSky = { segs: [], dy: 0 };
      for (let r = 0; r < rects.length; r++) {
        const rect = rects[r];
        topSky = insertSingleSegment(topSky, rect.left + dx, rect.right + dx, rect.top, "min");
      }
      const shift = computeSkylineShift(bottomSkyline, topSky, 0, compact);
      yOffsets.push(shift);
      for (const [d, ext] of sub.contour || []) {
        const moved = { top: ext.top + shift, bottom: ext.bottom + shift };
        const existing = combinedContour.get(d);
        if (existing) {
          if (moved.top < existing.top)
            existing.top = moved.top;
          if (moved.bottom > existing.bottom)
            existing.bottom = moved.bottom;
        } else {
          combinedContour.set(d, { ...moved });
        }
      }
      let subBottom = { segs: [], dy: 0 };
      for (let r = 0; r < rects.length; r++) {
        const rect = rects[r];
        const left = rect.left + dx;
        const right = rect.right + dx;
        const top = rect.top + shift;
        const bottom = rect.bottom + shift;
        subBottom = insertSingleSegment(subBottom, left - xClearance, right + xClearance, bottom, "max");
        combinedRectangles.push({ left, right, top, bottom });
      }
      bottomSkyline = bottomSkyline.segs.length === 0 ? subBottom : mergeTwoSkylines(bottomSkyline, subBottom, "max");
    }
    return { xOffsets, yOffsets, combinedContour, combinedRectangles };
  }
  /**
   * Stack subtrees vertically at the FULL configured gap, never folding:
   * neighboring cards keep their complete visual gutter.
   */
  packSubtrees(subtrees) {
    return this.foldPack(subtrees, subtrees.map(() => 1), null, {
      gap: this.config.verticalGap,
      fold: false
    });
  }
  /**
   * Pack complete root subtrees on one side of a map (public entry point for
   * tooling; the engine itself folds through layoutGroup/layoutSubtree).
   */
  packRootSubtrees(subtrees, side, parentRect = null) {
    const sign = side === "left" ? -1 : 1;
    return this.foldPack(subtrees, subtrees.map(() => sign), parentRect);
  }
  /**
   * Pull every complete subtree inward toward its parent like a spring whose
   * rest length is the adaptive horizontal gap.
   */
  compactHorizontalSprings(canvas, roots, positions) {
    const gap = this.getAdaptiveHorizontalGap(roots);
    const queue = [];
    for (let index = (roots || []).length - 1; index >= 0; index--)
      queue.push(roots[index]);
    let head = 0;
    while (head < queue.length) {
      const node = queue[head++];
      const parentPos = positions.get(node.canvasNode.id);
      for (const child of node.children) {
        const childPos = positions.get(child.canvasNode.id);
        if (parentPos && childPos) {
          const direction = child.direction || "right";
          const parentW = node.canvasNode.width;
          const childW = child.canvasNode.width;
          const target = direction === "left"
            ? parentPos.x - childW - gap
            : parentPos.x + parentW + gap;
          const pull = direction === "left" ? target - childPos.x : childPos.x - target;
          if (pull > 0) {
            const delta = direction === "left" ? pull : -pull;
            const stack = [child];
            while (stack.length > 0) {
              const moved = stack.pop();
              const movedPos = positions.get(moved.canvasNode.id);
              if (movedPos)
                positions.set(moved.canvasNode.id, { x: movedPos.x + delta, y: movedPos.y });
              for (let index = moved.children.length - 1; index >= 0; index--)
                 stack.push(moved.children[index]);
            }
          }
        }
        queue.push(child);
      }
    }
    return positions;
  }
  /**
   * Arrange multiple trees within a group using flow-based packing.
   * Lays out each tree internally first, then packs them into rows
   * targeting a roughly square overall shape.
   */
  layoutForest(canvas, groupId) {
    const group = canvas.nodes.get(groupId);
    if (!group)
      return;
    const groupIds = getGroupIds(canvas);
    const forest = buildForest(canvas, { includeHidden: false, groupIds });
    if (forest.length === 0)
      return;
    const edgeIndex = buildEdgeIndex(canvas);
    const roots = forest.filter((root) => {
      const cx = root.canvasNode.x + root.canvasNode.width / 2;
      const cy = root.canvasNode.y + root.canvasNode.height / 2;
      return cx >= group.x && cx <= group.x + group.width && cy >= group.y && cy <= group.y + group.height;
    });
    const internalPositions = new Map();
    for (const root of roots) {
      this.layoutTreeNodeChildren(canvas, root, null, {
        edgeIndex,
        collectIntoPositions: internalPositions
      });
    }
    if (internalPositions.size > 0) {
      this.applyPositions(canvas, internalPositions, { animate: false, persist: false });
    }
    if (roots.length <= 1) {
      updateAllEdgeSides(canvas);
      canvas.requestSave();
      return;
    }
    const treeBboxes = roots.map((root) => ({
      root,
      bbox: this.getTreeBbox(root, canvas)
    }));
    treeBboxes.sort((a, b) => {
      const dy = a.root.canvasNode.y - b.root.canvasNode.y;
      if (Math.abs(dy) > 50)
        return dy;
      return a.root.canvasNode.x - b.root.canvasNode.x;
    });
    const gap = this.config.horizontalGap * 1.5;
    const vGap = this.config.verticalGap * 3;
    const treeSizes = treeBboxes.map((t) => ({
      w: t.bbox.maxX - t.bbox.minX,
      h: t.bbox.maxY - t.bbox.minY
    }));
    const treesPerRow = Math.ceil(Math.sqrt(roots.length));
    const avgWidth = treeSizes.reduce((sum, s) => sum + s.w, 0) / treeSizes.length;
    const targetWidth = treesPerRow * (avgWidth + gap);
    const rows = [];
    let currentRow = [];
    let currentRowWidth = 0;
    for (let i = 0; i < treeBboxes.length; i++) {
      const treeW = treeSizes[i].w + (currentRow.length > 0 ? gap : 0);
      if (currentRow.length > 0 && currentRowWidth + treeW > targetWidth) {
        rows.push(currentRow);
        currentRow = [i];
        currentRowWidth = treeSizes[i].w;
      } else {
        currentRow.push(i);
        currentRowWidth += treeW;
      }
    }
    if (currentRow.length > 0)
      rows.push(currentRow);
    const PADDING = 20;
    const originX = group.x + PADDING;
    const originY = group.y + PADDING;
    let cursorY = originY;
    const positions = /* @__PURE__ */ new Map();
    for (const row of rows) {
      let rowHeight = 0;
      for (const index of row) rowHeight = Math.max(rowHeight, treeSizes[index].h);
      let cursorX = originX;
      for (const i of row) {
        const t = treeBboxes[i];
        const dx = cursorX - t.bbox.minX;
        const dy = cursorY - t.bbox.minY;
        const allNodes = [t.root, ...getDescendants(t.root)];
        for (const treeNode of allNodes) {
          const n = treeNode.canvasNode;
          positions.set(n.id, { x: n.x + dx, y: n.y + dy });
        }
        cursorX += treeSizes[i].w + gap;
      }
      cursorY += rowHeight + vGap;
    }
    this.applyPositions(canvas, positions);
    updateAllEdgeSides(canvas);
    let gMinX = Infinity, gMinY = Infinity, gMaxX = -Infinity, gMaxY = -Infinity;
    for (const [nodeId, pos] of positions) {
      const node = canvas.nodes.get(nodeId);
      if (!node)
        continue;
      gMinX = Math.min(gMinX, pos.x);
      gMinY = Math.min(gMinY, pos.y);
      gMaxX = Math.max(gMaxX, pos.x + node.width);
      gMaxY = Math.max(gMaxY, pos.y + node.height);
    }
    group.moveAndResize({
      x: gMinX - PADDING,
      y: gMinY - PADDING,
      width: gMaxX - gMinX + PADDING * 2,
      height: gMaxY - gMinY + PADDING * 2
    });
    canvas.requestSave();
  }
  getTreeBbox(root, canvas) {
    const allNodes = [root, ...getDescendants(root)];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const treeNode of allNodes) {
      const n = treeNode.canvasNode;
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + n.width);
      maxY = Math.max(maxY, n.y + n.height);
    }
    return { minX, minY, maxX, maxY };
  }
  /**
   * Apply calculated positions to canvas nodes, touching only nodes that
   * actually moved and only visible edges connected to moved nodes.
   */
  applyPositions(canvas, positions, options = {}) {
    const animate = options.animate ?? this.config.animate;
    const persist = options.persist !== false;
    const movedIds = new Set();
    const animatedNodes = [];
    for (const [nodeId, pos] of positions) {
      const node = canvas.nodes.get(nodeId);
      if (!node)
        continue;
      const dx = Math.abs((Number(node.x) || 0) - pos.x);
      const dy = Math.abs((Number(node.y) || 0) - pos.y);
      if (!animate) {
        node.nodeEl?.removeClass?.("mindmap-animating");
      }
      if (dx <= 0.01 && dy <= 0.01)
        continue;
      if (animate) {
        node.nodeEl?.addClass?.("mindmap-animating");
        animatedNodes.push(node);
      }
      node.moveTo({ x: pos.x, y: pos.y });
      movedIds.add(nodeId);
    }
    const renderedEdges = [];
    if (movedIds.size > 0) {
      for (const edge of canvas.edges.values()) {
        if (edge.__mindMapPreview || isHiddenEdge(edge)) continue;
        const fromId = edge.from?.node?.id;
        const toId = edge.to?.node?.id;
        if (movedIds.has(fromId) || movedIds.has(toId)) {
          edge.render?.();
          renderedEdges.push(edge);
        }
      }
      if (persist)
        canvas.requestSave();
      canvas.requestFrame();
    }
    if (animate && animatedNodes.length > 0) {
      const prev = this._animationTimers.get(canvas);
      const pendingNodes = prev ? prev.nodes : new Set();
      const pendingEdges = prev ? prev.edges : new Set();
      if (prev) clearTimeout(prev.timer);
      for (let i = 0; i < animatedNodes.length; i++) pendingNodes.add(animatedNodes[i]);
      for (let i = 0; i < renderedEdges.length; i++) pendingEdges.add(renderedEdges[i]);
      const state = { timer: null, nodes: pendingNodes, edges: pendingEdges };
      state.timer = setTimeout(() => {
        if (this._animationTimers.get(canvas) === state)
          this._animationTimers.delete(canvas);
        for (const animatedNode of state.nodes) {
          animatedNode.nodeEl?.removeClass?.("mindmap-animating");
        }
        for (const edge of state.edges) {
          if (!isHiddenEdge(edge)) edge.render?.();
        }
      }, 350);
      this._animationTimers.set(canvas, state);
    }
  }
  /**
   * A floating topic is a card that participates in no edge: neither a map
   * topic nor the child of one. Hidden collapsed descendants are ignored so
   * collapsed branches act as single obstacles.
   */
  collectFloatingNodes(canvas, groupIds = getGroupIds(canvas), visibleIds = null) {
    const connected = /* @__PURE__ */ new Set();
    for (const edge of canvas.edges.values()) {
      if (edge?.__mindMapPreview)
        continue;
      const fromId = edge.from?.node?.id;
      const toId = edge.to?.node?.id;
      if (fromId)
        connected.add(fromId);
      if (toId)
        connected.add(toId);
    }
    const floating = [];
    const anchored = [];
    for (const node of canvas.nodes.values()) {
      if (!node || groupIds.has(node.id) || node.unknownData?.type === "group")
        continue;
      if (connected.has(node.id)) {
        if (visibleIds && !visibleIds.has(node.id)) continue;
        if (!visibleIds && isHiddenNode(node)) continue;
        anchored.push(node);
      } else {
        floating.push(node);
      }
    }
    return { floating, anchored };
  }
  /**
   * Nudge floating topics out of the way of a laid-out map without moving the
   * map itself.
   */
  resolveFloatingOverlaps(nodes, obstacles, padding = 8, options = {}) {
    const maxPasses = options.maxPasses ?? 30;
    const damping = options.damping ?? 0.6;
    const positions = /* @__PURE__ */ new Map();
    for (const node of nodes)
      positions.set(node.id, { x: Number(node.x) || 0, y: Number(node.y) || 0 });
    const rectOf = (node, position) => {
      const left = Number(position?.x) || 0;
      const top = Number(position?.y) || 0;
      return {
        left,
        top,
        right: left + Math.max(1, Number(node.width) || 1),
        bottom: top + Math.max(1, Number(node.height) || 1)
      };
    };
    for (let pass = 0; pass < maxPasses; pass++) {
      let moved = false;
      for (const node of nodes) {
        const position = positions.get(node.id);
        const rect = rectOf(node, position);
        let dx = 0;
        let dy = 0;
        const resolve = (other) => {
          const overlapX = Math.min(rect.right, other.right) - Math.max(rect.left, other.left) + padding;
          if (overlapX <= 0) return;
          const overlapY = Math.min(rect.bottom, other.bottom) - Math.max(rect.top, other.top) + padding;
          if (overlapY <= 0) return;
          const centerX = (rect.left + rect.right) / 2;
          const centerY = (rect.top + rect.bottom) / 2;
          const otherCenterX = (other.left + other.right) / 2;
          const otherCenterY = (other.top + other.bottom) / 2;
          if (overlapX <= overlapY)
            dx += (centerX < otherCenterX ? -1 : 1) * overlapX;
          else
            dy += (centerY < otherCenterY ? -1 : 1) * overlapY;
        };
        for (let i = 0; i < obstacles.length; i++)
          resolve(obstacles[i]);
        for (let i = 0; i < nodes.length; i++) {
          const other = nodes[i];
          if (other.id === node.id)
            continue;
          resolve(rectOf(other, positions.get(other.id)));
        }
        if (dx === 0 && dy === 0)
          continue;
        positions.set(node.id, {
          x: position.x + dx * damping,
          y: position.y + dy * damping
        });
        moved = true;
      }
      if (!moved)
        break;
    }
    return positions;
  }
  /**
   * Move every floating topic clear of the connected mind map(s) on a Canvas.
   */
  displaceFloatingNodes(canvas, options = {}) {
    if (!canvas?.nodes || !canvas?.edges)
      return [];
    const { floating, anchored } = this.collectFloatingNodes(
      canvas,
      options.groupIds || getGroupIds(canvas),
      options.visibleIds || null
    );
    if (floating.length === 0 || anchored.length === 0)
      return [];
    const padding = Math.max(
      8,
      Number(options.floatingPadding) || this.config.verticalGap || 0
    );
    const obstacles = anchored.map((node) => ({
      left: Number(node.x) || 0,
      top: Number(node.y) || 0,
      right: (Number(node.x) || 0) + Math.max(1, Number(node.width) || 1),
      bottom: (Number(node.y) || 0) + Math.max(1, Number(node.height) || 1)
    }));
    const settled = this.resolveFloatingOverlaps(floating, obstacles, padding, options);
    const movedIds = [];
    for (const node of floating) {
      const next = settled.get(node.id);
      if (!next)
        continue;
      const dx = next.x - (Number(node.x) || 0);
      const dy = next.y - (Number(node.y) || 0);
      if (Math.abs(dx) <= 0.5 && Math.abs(dy) <= 0.5)
        continue;
      node.moveTo?.({ x: next.x, y: next.y });
      movedIds.push(node.id);
    }
    if (movedIds.length > 0) {
      canvas.requestFrame?.();
      if (options.persist !== false)
        canvas.requestSave?.();
    }
    return movedIds;
  }
};

// src/mindmap/branch-colors.ts
var DEFAULT_PALETTE = ["1", "2", "3", "4", "5", "6"];
var BranchColors = class {
  constructor(canvasApi, palette) {
    this.canvasApi = canvasApi;
    this.palette = palette != null ? palette : DEFAULT_PALETTE;
  }
  /**
   * Apply auto-coloring to all branches in O(N + E), touching only nodes and
   * edges whose color actually changed.
   */
  applyColors(canvas) {
    // Colors persist with the saved hierarchy, including a collapsed subtree.
    const query = this.canvasApi?.getGraphQuery?.(canvas);
    const forest = query?.forest || buildForest(canvas);
    if (forest.length === 0)
      return;
    const incomingEdgeByNodeId = new Map();
    for (const edge of canvas?.edges?.values?.() || []) {
      if (!edge || edge.__mindMapPreview) continue;
      const toId = edge.to?.node?.id;
      if (toId && !incomingEdgeByNodeId.has(toId))
        incomingEdgeByNodeId.set(toId, edge);
    }
    let changed = false;
    for (const root of forest) {
      for (let index = 0; index < root.children.length; index++) {
        const child = root.children[index];
        const color = this.palette[index % this.palette.length];
        if (this.colorBranch(canvas, child, color, incomingEdgeByNodeId))
          changed = true;
      }
    }
    if (changed) {
      canvas.requestSave();
      canvas.requestFrame();
    }
  }
  /**
   * Color a single branch (node + all descendants + edges).
   */
  colorBranch(canvas, node, color, incomingEdgeByNodeId = null) {
    let changed = false;
    const stack = [node];
    while (stack.length > 0) {
      const current = stack.pop();
      const cn = current.canvasNode;
      if (cn.color !== color) {
        cn.setColor(color);
        changed = true;
      }
      const incomingEdge = incomingEdgeByNodeId
        ? incomingEdgeByNodeId.get(cn.id)
        : this.findIncomingEdge(canvas, cn);
      if (incomingEdge && incomingEdge.color !== color) {
        incomingEdge.setColor(color);
        changed = true;
      }
      for (let index = current.children.length - 1; index >= 0; index--)
        stack.push(current.children[index]);
    }
    return changed;
  }
  /**
   * Find the edge pointing TO this node.
   */
  findIncomingEdge(canvas, node) {
    var _a;
    const edges = this.canvasApi.getConnectedEdges(canvas, node);
    return (_a = edges.find((e) => e.to.node.id === node.id)) != null ? _a : null;
  }
};

module.exports = { LayoutEngine, BranchColors, computeEdgeSides, registerDragEndHandler, updateAllEdgeSides };
