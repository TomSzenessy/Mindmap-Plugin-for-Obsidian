"use strict";

const {
  ATTACHMENT_DISTANCE,
  collectSubtreeIds,
  createMindMapEdge,
  getConnectionSides,
  reparentSubtree,
  snapshotEdgePayload
} = typeof TreeDrag !== "undefined" ? TreeDrag : require("./tree-drag.js");

const PRIMARY_BUTTON = 0;
const CANVAS_OWNED_CONTROL =
  ".canvas-node-connection-point, .canvas-node-resizer, .canvas-node-resizers, .canvas-node-resize-handle, [class*='resizer']";
const CANVAS_OWNED_CLASSES = [
  "canvas-node-connection-point",
  "canvas-node-resizer",
  "canvas-node-resizers",
  "canvas-node-resize-handle"
];

function isCanvasOwnedControl(target) {
  if (!target) return false;
  if (target.closest?.(CANVAS_OWNED_CONTROL)) return true;
  const candidates = [];
  if (typeof target.composedPath === "function") {
    try {
      candidates.push(...target.composedPath());
    } catch (_) {}
  }
  let current = target;
  while (current) {
    candidates.push(current);
    current = current.parentElement;
  }
  return candidates.some((element) => {
    if (element?.matches?.(CANVAS_OWNED_CONTROL)) return true;
    return CANVAS_OWNED_CLASSES.some((name) => element?.classList?.contains?.(name));
  });
}

function setCanvasEdgeHidden(edge, hidden) {
  if (!edge) return;
  for (const element of [
    edge.lineGroupEl,
    edge.lineEndGroupEl,
    edge.el,
    edge.edgeEl
  ]) {
    if (!element) continue;
    if (element.style) {
      if (typeof element.style.setProperty === "function") {
        if (hidden) {
          element.style.setProperty("display", "none", "important");
          element.style.setProperty("visibility", "hidden", "important");
          element.style.setProperty("opacity", "0", "important");
        } else {
          element.style.removeProperty("display");
          element.style.removeProperty("visibility");
          element.style.removeProperty("opacity");
        }
      } else {
        element.style.display = hidden ? "none" : "";
        element.style.visibility = hidden ? "hidden" : "";
        element.style.opacity = hidden ? "0" : "";
      }
    }
    if (hidden) {
      element.addClass?.("tomindmap-edge-hidden");
      element.classList?.add?.("tomindmap-edge-hidden");
    } else {
      element.removeClass?.("tomindmap-edge-hidden");
      element.classList?.remove?.("tomindmap-edge-hidden");
    }
  }
}

/**
 * The one predicate for a card gesture this plugin owns.
 *
 * Returns the topic card the gesture started on, or null when the gesture
 * belongs to Canvas or to another adapter: a secondary button, a connection
 * point or resizer, a group, empty space, or a Canvas whose mind-map mode is
 * off. Only claimed gestures may mutate the map.
 */
function isPrimaryCardGesture(event, context = {}) {
  if (!event || context.isEnabled?.() === false) {
    return null;
  }

  if (event.button !== PRIMARY_BUTTON) {
    return null;
  }

  if (isCanvasOwnedControl(event.target)) {
    return null;
  }

  const node = context.findNode?.(event) || null;

  if (!node || node.isEditing || event.target?.closest?.(".cm-editor, .canvas-node-content-editing") || context.isGroupNode?.(node)) {
    return null;
  }

  return node;
}

function createDragAttachmentController(
  canvas,
  canvasApi,
  getForest,
  getRootNode,
  options = {}
) {
  let activeDraggedNode = null;
  let originalLinks = [];
  let originalEdgeObjects = [];
  let originalEdgesHidden = false;
  let originalParent = null;
  let sessionForest = [];
  let dragIndex = { descendantIds: new Set(), maps: [] };
  let previewEdge = null;
  let previewParent = null;
  let state = "idle";
  let finished = false;
  let settledResult = null;
  let beginTopology = "";

  function incomingEdges(node) {
    return (canvasApi.getIncomingEdges?.(canvas, node) || [])
      .filter((edge) => edge !== previewEdge && !edge?.__mindMapPreview);
  }

  function hashString32(str, seed) {
    let h = seed | 0;
    for (let i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    }
    return h >>> 0;
  }

  function permanentTopologySignature() {
    let nodeCount = 0;
    let nXor = 0;
    let nSum = 0;
    for (const key of canvas?.nodes?.keys?.() || []) {
      const s = String(key);
      nodeCount++;
      const h1 = hashString32(s, 0x811c9dc5);
      const h2 = hashString32(s, 0x9e3779b1);
      nXor = (nXor ^ h1) >>> 0;
      nSum = (nSum + h2) >>> 0;
    }
    let edgeCount = 0;
    let eXor = 0;
    let eSum = 0;
    for (const edge of canvas?.edges?.values?.() || []) {
      if (!edge || edge.__mindMapPreview) continue;
      const s = `${edge.from?.node?.id || ""}>${edge.to?.node?.id || ""}`;
      edgeCount++;
      const h1 = hashString32(s, 0x811c9dc5);
      const h2 = hashString32(s, 0x9e3779b1);
      eXor = (eXor ^ h1) >>> 0;
      eSum = (eSum + h2) >>> 0;
    }
    return `${nodeCount}:${nXor}:${nSum}|${edgeCount}:${eXor}:${eSum}`;
  }

  function hideOriginalEdgesOnce() {
    if (originalEdgesHidden) return;
    originalEdgesHidden = true;
    for (let i = 0; i < originalEdgeObjects.length; i++) {
      setCanvasEdgeHidden(originalEdgeObjects[i], true);
    }
  }

  function removePreview() {
    previewParent?.nodeEl?.removeClass?.("tomindmap-reparent-target");
    if (previewEdge && canvasApi.removeEdge)
      canvasApi.removeEdge(canvas, previewEdge);
    previewEdge = null;
    previewParent = null;
  }

  function resetState() {
    if (originalEdgesHidden) {
      for (let i = 0; i < originalEdgeObjects.length; i++) {
        setCanvasEdgeHidden(originalEdgeObjects[i], false);
      }
      originalEdgesHidden = false;
    }
    activeDraggedNode = null;
    originalLinks = [];
    originalEdgeObjects = [];
    originalParent = null;
    sessionForest = [];
    dragIndex = { descendantIds: new Set(), maps: [] };
    previewEdge = null;
    previewParent = null;
    beginTopology = "";
    state = "idle";
  }

  function begin(draggedNode, options = {}) {
    if (activeDraggedNode)
      cancel();
    activeDraggedNode = draggedNode || null;
    sessionForest = draggedNode ? getForest?.() || [] : [];
    /*
     * The branch link is snapshotted once, in full, and every later frame
     * reuses it: preview, commit, and rollback all re-point the same authored
     * object instead of rebuilding a default arrow.
     */
    const moving = options?.movingNodes && options.movingNodes.length > 0
      ? options.movingNodes
      : (draggedNode ? [draggedNode] : []);
    const seenEdges = new Set();
    originalEdgeObjects = [];
    for (const mNode of moving) {
      if (!mNode) continue;
      for (const edge of incomingEdges(mNode)) {
        if (!seenEdges.has(edge)) {
          seenEdges.add(edge);
          originalEdgeObjects.push(edge);
        }
      }
    }
    originalLinks = draggedNode ? incomingEdges(draggedNode).map(snapshotEdgePayload) : [];
    originalParent =
      canvas.nodes?.get?.(originalLinks[0]?.fromNodeId) || null;
    beginTopology = permanentTopologySignature();
    dragIndex = buildDragIndex(sessionForest, draggedNode, options?.excludedIds);
    state = draggedNode ? "original" : "idle";
    finished = false;
    settledResult = null;
    originalEdgesHidden = false;
    hideOriginalEdgesOnce();
    return originalParent;
  }

  /**
   * The drop-zone padding in canvas units, read once per frame so a settings
   * change applies to the next drag frame.
   */
  function dropZonePadding() {
    const padding = Number(options.getPadding?.());
    return Number.isFinite(padding) && padding >= 0
      ? padding
      : ATTACHMENT_DISTANCE;
  }

  /**
   * The per-drag index: the dragged topic's subtree, and the attachable cards
   * of every map in one fixed preorder. Each card also records its nearest
   * attachable ancestor and its depth, so a frame can measure every branch
   * rectangle in one pass. All of it is built once when the gesture starts,
   * so an animation frame only measures cards.
   */
  function buildDragIndex(forest, draggedNode, excludedIds = null) {
    const descendantIds = collectSubtreeIds(forest, draggedNode?.id);
    if (excludedIds) {
      for (const id of excludedIds) {
        descendantIds.add(id);
      }
    }
    const maps = [];
    for (const root of forest) {
      const cards = [];
      const parents = [];
      const depths = [];
      let rootIndex = -1;
      const stack = root ? [{ tree: root, parent: -1 }] : [];
      while (stack.length > 0) {
        const { tree, parent } = stack.pop();
        if (!tree) continue;
        const card = tree.canvasNode;
        let own = parent;
        if (
          card &&
          card.id !== draggedNode?.id &&
          !descendantIds.has(card.id)
        ) {
          own = cards.length;
          if (card === root.canvasNode) rootIndex = own;
          cards.push(card);
          parents.push(parent);
          depths.push(parent >= 0 ? depths[parent] + 1 : 0);
        }
        const children = tree.children || [];
        for (let index = children.length - 1; index >= 0; index--)
          stack.push({ tree: children[index], parent: own });
      }
      const count = cards.length;
      const left = new Float64Array(count);
      const right = new Float64Array(count);
      const top = new Float64Array(count);
      const bottom = new Float64Array(count);
      const branchTop = new Float64Array(count);
      const branchBottom = new Float64Array(count);
      let mapLeft = Infinity;
      let mapTop = Infinity;
      let mapRight = -Infinity;
      let mapBottom = -Infinity;
      for (let index = 0; index < count; index++) {
        const node = cards[index];
        const l = node.x;
        const t = node.y;
        const r = l + node.width;
        const b = t + node.height;
        left[index] = l;
        top[index] = t;
        right[index] = r;
        bottom[index] = b;
        branchTop[index] = t;
        branchBottom[index] = b;
      }
      for (let index = count - 1; index >= 0; index--) {
        if (left[index] < mapLeft) mapLeft = left[index];
        if (right[index] > mapRight) mapRight = right[index];
        if (branchTop[index] < mapTop) mapTop = branchTop[index];
        if (branchBottom[index] > mapBottom) mapBottom = branchBottom[index];
        const parent = parents[index];
        if (parent < 0) continue;
        if (branchTop[index] < branchTop[parent])
          branchTop[parent] = branchTop[index];
        if (branchBottom[index] > branchBottom[parent])
          branchBottom[parent] = branchBottom[index];
      }
      const rootCenterX = rootIndex >= 0
        ? (left[rootIndex] + right[rootIndex]) / 2
        : (mapLeft + mapRight) / 2;
      const isLeftSide = new Uint8Array(count);
      for (let index = 0; index < count; index++) {
        isLeftSide[index] = (left[index] + right[index]) / 2 < rootCenterX ? 1 : 0;
      }
      maps.push({
        root: root.canvasNode,
        cards,
        parents,
        depths,
        rootIndex,
        left,
        right,
        top,
        bottom,
        branchTop,
        branchBottom,
        isLeftSide,
        mapLeft,
        mapTop,
        mapRight,
        mapBottom
      });
    }
    return { descendantIds, maps };
  }

  /**
   * Measure one map for the current frame using the static geometry
   * precomputed in `begin()`, performing zero TypedArray allocations per frame.
   */
  function measureMap(map, draggedNode, padding) {
    const {
      cards, depths, rootIndex,
      left, right, top, bottom,
      branchTop, branchBottom, isLeftSide
    } = map;
    const count = cards.length;
    if (count === 0)
      return null;
    const draggedLeft = draggedNode.x;
    const draggedTop = draggedNode.y;
    const draggedRight = draggedLeft + draggedNode.width;
    const draggedBottom = draggedTop + draggedNode.height;
    const centerX = draggedLeft + draggedNode.width / 2;
    const centerY = draggedTop + draggedNode.height / 2;
    const mapLeft = map.mapLeft - padding;
    const mapTop = map.mapTop - padding;
    const mapRight = map.mapRight + padding;
    const mapBottom = map.mapBottom + padding;
    const inside =
      centerX >= mapLeft && centerX <= mapRight &&
      centerY >= mapTop && centerY <= mapBottom;
    if (!inside)
      return null;

    let minDistSq = Infinity;
    let onCard = -1;
    let zone = -1;
    let zoneDistSq = Infinity;
    for (let index = 0; index < count; index++) {
      const l = left[index];
      const r = right[index];
      const t = top[index];
      const b = bottom[index];
      const dx = l > draggedRight ? l - draggedRight : (draggedLeft > r ? draggedLeft - r : 0);
      const dy = t > draggedBottom ? t - draggedBottom : (draggedTop > b ? draggedTop - b : 0);
      const distSq = dx * dx + dy * dy;
      if (distSq < minDistSq) minDistSq = distSq;
      if (centerX >= l && centerX <= r && centerY >= t && centerY <= b)
        onCard = index;
      if (index === rootIndex) continue;
      if (
        (isLeftSide[index]
          ? draggedRight > l
          : draggedLeft < r) ||
        centerY < branchTop[index] - padding ||
        centerY > branchBottom[index] + padding
      )
        continue;
      if (zone < 0) {
        zone = index;
        zoneDistSq = distSq;
      } else {
        const dist = Math.sqrt(distSq);
        const bestDist = Math.sqrt(zoneDistSq);
        if (
          dist < bestDist - 0.0001 ||
          (Math.abs(dist - bestDist) <= 0.0001 && depths[index] > depths[zone])
        ) {
          zone = index;
          zoneDistSq = distSq;
        }
      }
    }
    return {
      root: map.root,
      nodes: cards,
      nodeDistance: Math.sqrt(minDistSq),
      inside: true,
      onCard,
      zone
    };
  }

  function chooseAttachmentMap(draggedNode) {
    const padding = dropZonePadding();
    let best = null;
    for (let i = 0; i < dragIndex.maps.length; i++) {
      const candidate = measureMap(dragIndex.maps[i], draggedNode, padding);
      if (!candidate) continue;
      if (
        !best ||
        candidate.nodeDistance < best.nodeDistance ||
        (candidate.nodeDistance === best.nodeDistance && candidate.nodes.length > best.nodes.length)
      ) {
        best = candidate;
      }
    }
    return best;
  }

  /**
   * The prospective parent, from most to least specific: the topic the
   * dragged card's center is on; the closest topic among the branch zones it
   * is in; otherwise the map's main topic.
   */
  function chooseTarget(attachmentMap) {
    if (!attachmentMap)
      return null;
    if (attachmentMap.onCard >= 0)
      return attachmentMap.nodes[attachmentMap.onCard];
    if (attachmentMap.zone >= 0)
      return attachmentMap.nodes[attachmentMap.zone];
    return attachmentMap.root;
  }

  function updatePreview(draggedNode) {
    if (!draggedNode) {
      cancel();
      return { state: "idle", target: null };
    }
    if (activeDraggedNode?.id !== draggedNode.id)
      begin(draggedNode);

    const attachmentMap = chooseAttachmentMap(draggedNode);
    const targetNode = chooseTarget(attachmentMap);
    const mainRootNode = targetNode
      ? (attachmentMap?.root || getRootNode?.(targetNode) || targetNode)
      : null;
    if (!targetNode) {
      removePreview();
      state = "detached";
      return { state, target: null };
    }

    if (previewEdge && previewParent?.id === targetNode.id) {
      const desired = getConnectionSides(draggedNode, mainRootNode);
      const sideHeld =
        previewEdge.from?.side === desired.fromSide &&
        previewEdge.to?.side === desired.toSide;
      if (sideHeld) {
        hideOriginalEdgesOnce();
        return {
          state: "preview",
          target: targetNode,
          incomingSide: previewEdge.to?.side || null
        };
      }
    }

    removePreview();
    let edge = null;
    try {
      edge = createMindMapEdge(
        canvas,
        canvasApi,
        targetNode,
        draggedNode,
        mainRootNode,
        {
          preview: true,
          carry: originalLinks[0] || null,
          color: targetNode.color
        }
      );
    } catch (_) {
      edge = null;
    }
    if (!edge) {
      state = "original";
      return { state, target: originalParent };
    }

    previewParent = targetNode;
    previewParent?.nodeEl?.addClass?.("tomindmap-reparent-target");
    previewEdge = edge;
    hideOriginalEdgesOnce();
    state = "preview";
    return { state, target: targetNode, incomingSide: edge.to?.side || null };
  }

  /**
   * Close the session exactly once. Every later terminal signal answers with
   * the same result instead of touching the map again.
   */
  function settle(result) {
    resetState();
    finished = true;
    settledResult = result;
    return result;
  }

  function finish(reason, draggedNode) {
    if (finished) {
      return settledResult;
    }

    if (reason !== "commit") {
      removePreview();
      return settle({ changed: false, state: "cancelled", target: null, reason });
    }

    if (!draggedNode || activeDraggedNode?.id !== draggedNode.id) {
      removePreview();
      return settle({ changed: false, state: "idle", target: null, reason });
    }

    const draggedStillLive = canvas.nodes?.get?.(draggedNode.id) === draggedNode;
    const targetStillLive = !previewParent
      || canvas.nodes?.get?.(previewParent.id) === previewParent;
    if (
      !draggedStillLive
      || !targetStillLive
      || permanentTopologySignature() !== beginTopology
    ) {
      removePreview();
      return settle({
        changed: false,
        state: "original",
        target: originalParent,
        reason: `${reason}:stale-topology`
      });
    }

    if (state === "preview" && previewParent) {
      const targetNode = previewParent;
      const incomingSide = previewEdge?.to?.side || null;
      removePreview();
      const currentForest =
        canvasApi.getGraphQuery?.(canvas)?.forest || getForest?.() || sessionForest;
      let attached = false;
      try {
        attached = reparentSubtree(
          canvas,
          canvasApi,
          draggedNode,
          targetNode,
          "child",
          currentForest,
          getRootNode?.(targetNode) || targetNode,
          { carry: originalLinks[0] || null }
        );
      } catch (_) {
        attached = false;
      }
      if (!attached) {
        return settle({
          changed: false,
          state: "original",
          target: originalParent,
          reason
        });
      }
      const wasAlreadySingleParent =
        originalLinks.length === 1 &&
        originalLinks[0]?.fromNodeId === targetNode.id;
      const sideChanged = Boolean(
        originalLinks[0]?.toSide &&
        incomingSide &&
        originalLinks[0].toSide !== incomingSide
      );
      return settle({
        changed: !wasAlreadySingleParent || sideChanged,
        state: "attached",
        target: targetNode,
        incomingSide,
        reason
      });
    }

    if (state === "detached") {
      removePreview();
      for (const edge of incomingEdges(draggedNode))
        canvasApi.removeEdge?.(canvas, edge);
      return settle({
        changed: originalLinks.length > 0,
        state: "detached",
        target: null,
        reason
      });
    }

    /*
     * A meaningful drag that ends near the old parent keeps exactly one
     * incoming parent link, repairing malformed multi-parent branches too.
     */
    const keepEdge = originalEdgeObjects[0] || null;
    let removed = 0;
    for (const edge of incomingEdges(draggedNode)) {
      if (edge === keepEdge) continue;
      canvasApi.removeEdge?.(canvas, edge);
      removed += 1;
    }
    return settle({
      changed: removed > 0,
      state: "original",
      target: originalParent,
      reason
    });
  }

  /*
   * `commit` and `cancel` stay as the two named terminal paths; both are the
   * one `finish` policy, so a second terminal signal from a lost capture,
   * blur, mode change, or teardown can never replay or undo the first.
   */
  function commit(draggedNode) {
    return finish("commit", draggedNode);
  }

  function cancel() {
    return finish("cancel");
  }

  return {
    begin,
    updatePreview,
    finish,
    commit,
    cancel
  };
}

module.exports = {
  createDragAttachmentController,
  isPrimaryCardGesture
};
