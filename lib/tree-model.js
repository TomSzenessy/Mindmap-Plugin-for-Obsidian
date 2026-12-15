"use strict";

function validCanvasNodeId(value) {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function isGroupRecord(record) {
  if (!record || typeof record !== "object")
    return false;
  if (record.type === "group" || record.label !== undefined || record.unknownData?.type === "group")
    return true;
  if (
    record.type !== undefined ||
    record.unknownData?.type !== undefined ||
    typeof record.text === "string" ||
    record.file !== undefined ||
    record.url !== undefined
  )
    return false;
  if (typeof record.getData === "function") {
    try {
      const data = record.getData();
      return Boolean(data && typeof data === "object" && (data.type === "group" || data.label !== undefined));
    } catch (_) {
      return false;
    }
  }
  return false;
}

function getGroupIds(canvas) {
  const ids = new Set();
  const rawNodes = Array.isArray(canvas?.data?.nodes) ? canvas.data.nodes : null;
  if (rawNodes) {
    for (const record of rawNodes) {
      const id = validCanvasNodeId(record?.id);
      if (id && isGroupRecord(record))
        ids.add(id);
    }
  } else {
    let data = null;
    try {
      data = typeof canvas?.getData === "function" ? canvas.getData() : null;
    } catch (_) {
      data = null;
    }
    if (data && typeof data === "object" && Array.isArray(data.nodes)) {
      for (const record of data.nodes) {
        const id = validCanvasNodeId(record?.id);
        if (id && isGroupRecord(record))
          ids.add(id);
      }
    }
  }
  if (typeof canvas?.nodes?.values === "function") {
    for (const node of canvas.nodes.values()) {
      const id = validCanvasNodeId(node?.id);
      if (id && isGroupRecord(node))
        ids.add(id);
    }
  }
  return ids;
}

function walk(root, callback) {
  if (!root)
    return null;
  const stack = [root];
  const visited = new Set();
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || visited.has(node))
      continue;
    visited.add(node);
    const result = callback(node);
    if (result !== undefined)
      return result;
    for (let index = node.children.length - 1; index >= 0; index--)
      stack.push(node.children[index]);
  }
  return null;
}

/**
 * Convert the free-form Canvas graph into a deterministic forest.
 *
 * Mind maps require one parent per topic and cannot contain directed cycles.
 * Canvas itself permits both, so malformed surplus edges are ignored in their
 * stable insertion order instead of making layout recurse forever.
 */
function isCollapsedCanvasNodeHidden(node) {
  const element = node?.nodeEl;
  if (element) {
    if (element.hasClass?.("tomindmap-collapsed-hidden") || element.classList?.contains?.("tomindmap-collapsed-hidden"))
      return true;
    const shell = element.closest?.(".canvas-node");
    if (shell && shell !== element && (shell.hasClass?.("tomindmap-collapsed-hidden") || shell.classList?.contains?.("tomindmap-collapsed-hidden")))
      return true;
    return false;
  }
  const container = node?.containerEl;
  if (!container) return false;
  if (container.hasClass?.("tomindmap-collapsed-hidden") || container.classList?.contains?.("tomindmap-collapsed-hidden"))
    return true;
  const shell = container.closest?.(".canvas-node");
  return Boolean(shell && shell !== container && (shell.hasClass?.("tomindmap-collapsed-hidden") || shell.classList?.contains?.("tomindmap-collapsed-hidden")));
}

function buildRawCollapsedMap(canvas) {
  const rawNodes = Array.isArray(canvas?.data?.nodes) ? canvas.data.nodes : null;
  if (!rawNodes || rawNodes.length === 0) return null;
  let map = null;
  for (const raw of rawNodes) {
    if (!raw || typeof raw.id !== "string") continue;
    const val = raw.unknownData?.collapsed !== undefined ? raw.unknownData.collapsed : raw.collapsed;
    if (typeof val === "boolean") {
      if (!map) map = new Map();
      map.set(raw.id, val);
    }
  }
  return map;
}

function isPersistedCollapsedNode(node, rawCollapsedMap = null) {
  if (!node) return false;
  const unknown = node.unknownData;
  if (unknown && typeof unknown === "object") {
    if (unknown.collapsed !== undefined)
      return unknown.collapsed === true;
    if (node.collapsed !== undefined)
      return node.collapsed === true;
    if (rawCollapsedMap && rawCollapsedMap.has(node.id))
      return rawCollapsedMap.get(node.id) === true;
    return false;
  }
  if (node.collapsed !== undefined)
    return node.collapsed === true;
  if (rawCollapsedMap && rawCollapsedMap.has(node.id))
    return rawCollapsedMap.get(node.id) === true;
  if (typeof node.getData === "function") {
    try {
      const data = node.getData();
      if (data && typeof data === "object" && data.collapsed !== undefined)
        return data.collapsed === true;
    } catch (_) {}
  }
  return false;
}

function compareNodeOrder(left, right) {
  const dy = (Number(left.canvasNode.y) || 0) - (Number(right.canvasNode.y) || 0);
  if (dy !== 0) return dy;
  const dx = (Number(left.canvasNode.x) || 0) - (Number(right.canvasNode.x) || 0);
  if (dx !== 0) return dx;
  const aId = String(left.canvasNode.id);
  const bId = String(right.canvasNode.id);
  return aId < bId ? -1 : (aId > bId ? 1 : 0);
}

function buildForest(canvas, options = {}) {
  const includeHidden = options.includeHidden !== false;
  const groupIds = options.groupIds || getGroupIds(canvas);
  const nodeMap = new Map();
  for (const canvasNode of canvas?.nodes?.values?.() || []) {
    const id = validCanvasNodeId(canvasNode?.id);
    if (!id || groupIds.has(id))
      continue;
    nodeMap.set(id, {
      id: canvasNode.id,
      canvasNode,
      parent: null,
      children: [],
      depth: 0,
      siblingIndex: 0,
      direction: null
    });
  }
  if (nodeMap.size === 0)
    return [];

  const componentParents = new Map();
  const findComponent = (id) => {
    let root = id;
    let next = componentParents.get(root);
    while (next !== undefined && next !== root) {
      root = next;
      next = componentParents.get(root);
    }
    while (id !== root) {
      const parent = componentParents.get(id);
      componentParents.set(id, root);
      id = parent;
    }
    return root;
  };
  const joinComponents = (left, right) => {
    const leftRoot = findComponent(left);
    const rightRoot = findComponent(right);
    if (leftRoot === rightRoot)
      return false;
    componentParents.set(rightRoot, leftRoot);
    return true;
  };

  const edgeSource = typeof canvas?.edges?.values === "function"
    ? canvas.edges.values()
    : Array.isArray(canvas?.edges)
      ? canvas.edges
      : Array.isArray(canvas?.data?.edges)
        ? canvas.data.edges
        : Array.isArray(canvas?.getData?.()?.edges)
          ? canvas.getData().edges
          : [];
  for (const edge of edgeSource) {
    if (!edge || edge.__mindMapPreview)
      continue;
    const fromId = validCanvasNodeId(typeof edge.from === "string" ? edge.from : (edge.from?.node?.id || edge.from?.id || edge.fromNode));
    const toId = validCanvasNodeId(typeof edge.to === "string" ? edge.to : (edge.to?.node?.id || edge.to?.id || edge.toNode));
    let parent = nodeMap.get(fromId);
    let child = nodeMap.get(toId);
    if (!parent || !child || parent === child)
      continue;
    if (edge.fromEnd === "arrow" && edge.toEnd !== "arrow") {
      const temp = parent;
      parent = child;
      child = temp;
    }
    if (child.parent)
      continue;
    if (!joinComponents(parent.id, child.id))
      continue;
    child.parent = parent;
    parent.children.push(child);
  }

  let roots = [];
  for (const node of nodeMap.values()) {
    if (!node.parent) roots.push(node);
  }

  // Prune collapsed subtrees BEFORE sorting, depth/direction propagation, and
  // root sizing so hidden branches cost O(1) instead of being traversed.
  if (!includeHidden) {
    const rawCollapsedMap = buildRawCollapsedMap(canvas);
    const visibleRoots = [];
    for (const root of roots) {
      if (isCollapsedCanvasNodeHidden(root.canvasNode)) continue;
      visibleRoots.push(root);
      const stack = [root];
      while (stack.length > 0) {
        const node = stack.pop();
        if (node.children.length === 0) continue;
        if (isPersistedCollapsedNode(node.canvasNode, rawCollapsedMap)) {
          for (const child of node.children) child.parent = null;
          node.children = [];
          continue;
        }
        let filtered = null;
        for (let i = 0; i < node.children.length; i++) {
          const child = node.children[i];
          if (isCollapsedCanvasNodeHidden(child.canvasNode)) {
            if (!filtered) filtered = node.children.slice(0, i);
            child.parent = null;
          } else if (filtered) {
            filtered.push(child);
          }
        }
        if (filtered) node.children = filtered;
        for (let i = node.children.length - 1; i >= 0; i--)
          stack.push(node.children[i]);
      }
    }
    roots = visibleRoots;
  }

  const reachableCounts = new Map();
  for (const root of roots) {
    let count = 0;
    const rootCenter = (Number(root.canvasNode.x) || 0) + (Number(root.canvasNode.width) || 0) / 2;
    const stack = [{ node: root, depth: 0, direction: null }];
    while (stack.length > 0) {
      const current = stack.pop();
      const node = current.node;
      node.depth = current.depth;
      node.direction = current.direction;
      count += 1;
      const children = node.children;
      if (children.length > 1) children.sort(compareNodeOrder);
      for (let i = children.length - 1; i >= 0; i--) {
        const child = children[i];
        child.siblingIndex = i;
        let childDir = current.direction;
        if (current.depth === 0) {
          const childCenter = (Number(child.canvasNode.x) || 0) + (Number(child.canvasNode.width) || 0) / 2;
          childDir = childCenter >= rootCenter ? "right" : "left";
        }
        stack.push({ node: child, depth: current.depth + 1, direction: childDir });
      }
    }
    reachableCounts.set(root, count);
  }
  if (roots.length > 1) {
    roots.sort((left, right) =>
      reachableCounts.get(right) - reachableCounts.get(left) || compareNodeOrder(left, right)
    );
  }
  return roots;
}

function findTreeForNode(forest, nodeId) {
  for (const root of forest) {
    const found = findTreeNode(root, nodeId);
    if (found)
      return found;
  }
  return null;
}

function countReachable(root) {
  let count = 0;
  walk(root, () => {
    count++;
  });
  return count;
}

function setDepths(root, depth) {
  const stack = [{ node: root, depth }];
  const visited = new Set();
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current.node || visited.has(current.node))
      continue;
    visited.add(current.node);
    current.node.depth = current.depth;
    for (let index = current.node.children.length - 1; index >= 0; index--) {
      stack.push({ node: current.node.children[index], depth: current.depth + 1 });
    }
  }
}

function findTreeNode(root, nodeId) {
  return walk(root, (node) => node.canvasNode.id === nodeId ? node : undefined);
}

function getDescendants(root) {
  const result = [];
  const stack = [...root.children].reverse();
  const visited = new Set([root]);
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || visited.has(node))
      continue;
    visited.add(node);
    result.push(node);
    for (let index = node.children.length - 1; index >= 0; index--)
      stack.push(node.children[index]);
  }
  return result;
}

function assignDirections(root) {
  const rootCenter = (Number(root.canvasNode.x) || 0) + (Number(root.canvasNode.width) || 0) / 2;
  for (const child of root.children) {
    const childCenter = (Number(child.canvasNode.x) || 0) + (Number(child.canvasNode.width) || 0) / 2;
    child.direction = childCenter >= rootCenter ? "right" : "left";
    propagateDirection(child, child.direction);
  }
}

function propagateDirection(root, direction) {
  const stack = [];
  for (let index = root.children.length - 1; index >= 0; index--)
    stack.push(root.children[index]);
  const visited = new Set([root]);
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || visited.has(node))
      continue;
    visited.add(node);
    node.direction = direction;
    for (let index = node.children.length - 1; index >= 0; index--)
      stack.push(node.children[index]);
  }
}

function countChildrenPerSide(root) {
  let left = 0;
  let right = 0;
  for (const child of root.children) {
    if (child.direction === "left")
      left++;
    else
      right++;
  }
  return { left, right };
}

/**
 * Tree-axis traversal target for spatial navigation.
 * - "left" / "right" walk the branch axis: travelling along the branch's own
 *   side descends to the nearest child, travelling back toward the centre
 *   ascends to the parent. A central topic picks its child on that side.
 * - "up" / "down" walk visual siblings on the same root side in Y order.
 * Returns null at tree edges so the flat navigator can decide about wrapping.
 */
function findTreeTraversalTarget(forest, nodeId, direction) {
  const node = findTreeForNode(forest, nodeId);
  if (!node)
    return null;
  if (direction === "up" || direction === "down") {
    if (!node.parent)
      return null;
    const siblings = node.parent.children.filter(
      (sibling) => sibling.direction === node.direction
    );
    const index = siblings.indexOf(node);
    if (index < 0)
      return null;
    const target2 = direction === "down" ? siblings[index + 1] : siblings[index - 1];
    return target2 || null;
  }
  if (direction !== "left" && direction !== "right")
    return null;
  if (!node.parent) {
    const candidates = node.children.filter(
      (child) => child.direction === direction
    );
    return nearestInY(candidates, node);
  }
  if (direction === node.direction)
    return nearestInY(node.children, node);
  return node.parent;
}

function nearestInY(candidates, anchor) {
  if (candidates.length === 0)
    return null;
  const anchorCenter = (Number(anchor.canvasNode.y) || 0) + (Number(anchor.canvasNode.height) || 0) / 2;
  let best = null;
  let bestDistance = Infinity;
  for (const candidate of candidates) {
    const center = (Number(candidate.canvasNode.y) || 0) + (Number(candidate.canvasNode.height) || 0) / 2;
    const distance = Math.abs(center - anchorCenter);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

module.exports = {
  buildForest,
  getGroupIds,
  findTreeForNode,
  countReachable,
  setDepths,
  findTreeNode,
  getDescendants,
  assignDirections,
  propagateDirection,
  countChildrenPerSide,
  findTreeTraversalTarget
};
