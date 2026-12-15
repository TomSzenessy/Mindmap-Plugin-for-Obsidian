"use strict";

const { buildForest, findTreeForNode, countChildrenPerSide, getGroupIds } = require("./tree-model.js");

var NodeOperations = class {
  constructor(canvasApi, config) {
    this.canvasApi = canvasApi;
    this.config = config;
  }
  edgeTransferOptions(edge, includeId = true) {
    return {
      ...(includeId && edge?.id ? { id: edge.id } : {}),
      ...(edge?.label !== undefined ? { label: edge.label } : {}),
      ...(edge?.lineType !== undefined ? { lineType: edge.lineType } : {}),
      ...(edge?.curve !== undefined ? { curve: edge.curve } : {}),
      ...(edge?.curvature !== undefined ? { curvature: edge.curvature } : {}),
      fromEnd: edge?.from?.end || "none",
      toEnd: edge?.to?.end || "arrow"
    };
  }

  /**
   * Add a child node to the selected node.
   * If parent is root, places on the side with fewer children (ties go right).
   * If parent is non-root, inherits direction from its branch.
   * Returns the new node so the caller can start editing it.
   */
  addChild(canvas, parentNode) {
    const query = this.canvasApi.getGraphQuery?.(canvas);
    const parentTreeNode = query ? query.treeNodeOf(parentNode) : findTreeForNode(buildForest(canvas), parentNode.id);
    const isRoot = parentTreeNode && !parentTreeNode.parent;
    const existingChildren = parentTreeNode
      ? parentTreeNode.children.map((child) => child.canvasNode)
      : this.canvasApi.getChildNodes(canvas, parentNode);
    let direction;
    if (isRoot && parentTreeNode) {
      direction = existingChildren.length === 0 ? "right" : "left";
    } else {
      direction = this.detectDirection(canvas, parentNode);
    }
    let x;
    if (direction === "right") {
      x = parentNode.x + parentNode.width + this.config.horizontalGap;
    } else {
      x = parentNode.x - this.config.nodeWidth - this.config.horizontalGap;
    }
    let y;
    if (existingChildren.length > 0) {
      const sameSideChildren = existingChildren.filter((c) => {
        const childCx = c.x + c.width / 2;
        const parentCx = parentNode.x + parentNode.width / 2;
        return direction === "right" ? childCx > parentCx : childCx < parentCx;
      }).sort((a, b) => a.y - b.y || a.x - b.x);
      if (sameSideChildren.length > 0) {
        const lastChild = sameSideChildren[sameSideChildren.length - 1];
        y = lastChild.y + lastChild.height + this.config.verticalGap;
      } else {
        y = parentNode.y + (parentNode.height - this.config.nodeHeight) / 2;
      }
    } else {
      y = parentNode.y + (parentNode.height - this.config.nodeHeight) / 2;
    }
    const position = this.findAvailablePosition(
      canvas,
      x,
      y,
      this.config.nodeWidth,
      this.config.nodeHeight,
      "down"
    );
    if (!position)
      throw new Error("No free position is available for the new topic");
    ({ x, y } = position);
    const newNode = this.canvasApi.createTextNode(
      canvas,
      x,
      y,
      "",
      this.config.nodeWidth,
      this.config.nodeHeight
    );
    if (!newNode) return null;
    if (parentNode.color)
      newNode.setColor(parentNode.color);
    let edge = null;
    try {
      edge = direction === "right"
        ? this.canvasApi.createEdge(canvas, parentNode, newNode, "right", "left", parentNode.color || void 0)
        : this.canvasApi.createEdge(canvas, parentNode, newNode, "left", "right", parentNode.color || void 0);
    } catch (_) {
      edge = null;
    }
    if (!edge) {
      this.canvasApi.removeNode(canvas, newNode);
      return null;
    }
    canvas.requestSave();
    return newNode;
  }
  /**
   * Add a sibling node below the selected node (same parent).
   * Inherits the branch direction from the current node.
   * Returns the new node.
   */
  addSibling(canvas, currentNode, before = false) {
    const parent = this.canvasApi.getParentNode(canvas, currentNode);
    if (!parent) {
      return this.addChild(canvas, currentNode);
    }
    const currentDirection = this.detectDirection(canvas, currentNode);
    const isParentRoot = !this.canvasApi.getParentNode(canvas, parent);
    let direction = currentDirection;
    if (isParentRoot) {
      const query = this.canvasApi.getGraphQuery?.(canvas);
      const parentTree = query ? query.treeNodeOf(parent) : findTreeForNode(buildForest(canvas), parent.id);
      if (parentTree) {
        const counts = countChildrenPerSide(parentTree);
        direction = counts.left < counts.right ? "left" : "right";
      }
    }
    const parentCenter = parent.x + parent.width / 2;
    const sameSideSiblings = this.canvasApi.getChildNodes(canvas, parent).filter((sibling) => {
      const siblingCenter = sibling.x + sibling.width / 2;
      return direction === "left" ? siblingCenter < parentCenter : siblingCenter >= parentCenter;
    }).sort((a, b) => a.y - b.y || a.x - b.x || String(a.id).localeCompare(String(b.id)));

    let x;
    let y;
    if (direction === currentDirection) {
      x = currentNode.x;
      const currentIndex = sameSideSiblings.findIndex((sibling) => sibling.id === currentNode.id);
      const adjacent = before ? sameSideSiblings[currentIndex - 1] : sameSideSiblings[currentIndex + 1];
      if (adjacent && typeof this.config.isAutoAdjust === "function" && this.config.isAutoAdjust(canvas)) {
        // The layout engine derives sibling chronology from Y. A midpoint is an
        // order hint that places the new topic next to the current one before the
        // synchronous re-layout removes the temporary overlap.
        y = (currentNode.y + adjacent.y) / 2;
      } else {
        y = before ? currentNode.y - this.config.nodeHeight - this.config.verticalGap : currentNode.y + currentNode.height + this.config.verticalGap;
        const position = this.findAvailablePosition(
          canvas,
          x,
          y,
          this.config.nodeWidth,
          this.config.nodeHeight,
          before ? "up" : "down"
        );
        if (!position)
          throw new Error("No free position is available for the new topic");
        x = position.x;
        y = position.y;
      }
    } else {
      x = direction === "right"
        ? parent.x + parent.width + this.config.horizontalGap
        : parent.x - this.config.nodeWidth - this.config.horizontalGap;
      if (sameSideSiblings.length > 0) {
        const target = before ? sameSideSiblings[0] : sameSideSiblings[sameSideSiblings.length - 1];
        y = before
          ? target.y - this.config.nodeHeight - this.config.verticalGap
          : target.y + target.height + this.config.verticalGap;
      } else {
        y = parent.y + (parent.height - this.config.nodeHeight) / 2;
      }
      const position = this.findAvailablePosition(
        canvas,
        x,
        y,
        this.config.nodeWidth,
        this.config.nodeHeight,
        before ? "up" : "down"
      );
      if (!position)
        throw new Error("No free position is available for the new topic");
      x = position.x;
      y = position.y;
    }
    const newNode = this.canvasApi.createTextNode(
      canvas,
      x,
      y,
      "",
      this.config.nodeWidth,
      this.config.nodeHeight
    );
    if (!newNode) return null;
    if (currentNode.color || parent.color)
      newNode.setColor(currentNode.color || parent.color);
    let edge = null;
    try {
      edge = direction === "right"
        ? this.canvasApi.createEdge(canvas, parent, newNode, "right", "left", parent.color || currentNode.color || void 0)
        : this.canvasApi.createEdge(canvas, parent, newNode, "left", "right", parent.color || currentNode.color || void 0);
    } catch (_) {
      edge = null;
    }
    if (!edge) {
      this.canvasApi.removeNode(canvas, newNode);
      return null;
    }
    canvas.requestSave();
    return newNode;
  }
  /**
   * Insert a new topic between the current topic and its parent.
   * For a central topic this creates a new root immediately to its left.
   */
  addParent(canvas, currentNode) {
    const parent = this.canvasApi.getParentNode(canvas, currentNode);
    const direction = parent ? this.detectDirection(canvas, currentNode) : "right";
    let x = parent ? (parent.x + parent.width / 2 + currentNode.x + currentNode.width / 2) / 2 - this.config.nodeWidth / 2 : currentNode.x - this.config.nodeWidth - this.config.horizontalGap;
    let y = currentNode.y + (currentNode.height - this.config.nodeHeight) / 2;
    const position = this.findAvailablePosition(
      canvas,
      x,
      y,
      this.config.nodeWidth,
      this.config.nodeHeight,
      "nearest"
    );
    if (!position)
      throw new Error("No free position is available for the new topic");
    ({ x, y } = position);
    const newNode = this.canvasApi.createTextNode(
      canvas,
      x,
      y,
      "",
      this.config.nodeWidth,
      this.config.nodeHeight
    );
    if (!newNode) return null;
    if (currentNode.color)
      newNode.setColor(currentNode.color);
    if (parent) {
      const edge = this.canvasApi.getParentEdge(canvas, currentNode);
      if (!edge) {
        this.canvasApi.removeNode(canvas, newNode);
        return null;
      }
      const fromSide = edge.from.side || "right";
      const toSide = edge.to.side || "left";
      const color = edge.color || currentNode.color || void 0;
      let firstEdge = null;
      let secondEdge = null;
      try {
        firstEdge = this.canvasApi.createEdge(
          canvas,
          parent,
          newNode,
          fromSide,
          toSide,
          color,
          this.edgeTransferOptions(edge, false)
        );
        if (!firstEdge) throw new Error("Canvas could not create the first replacement edge");
        secondEdge = this.canvasApi.replaceEdge
          ? this.canvasApi.replaceEdge(
              canvas,
              edge,
              newNode,
              currentNode,
              fromSide,
              toSide,
              color,
              this.edgeTransferOptions(edge, true)
            )
          : this.canvasApi.createEdge(
              canvas,
              newNode,
              currentNode,
              fromSide,
              toSide,
              color,
              this.edgeTransferOptions(edge, true)
            );
        if (!secondEdge) throw new Error("Canvas could not create the second replacement edge");
        if (!this.canvasApi.replaceEdge) {
          for (const incoming of this.canvasApi.getIncomingEdges?.(canvas, currentNode) || []) {
            if (incoming !== secondEdge) this.canvasApi.removeEdge?.(canvas, incoming);
          }
        }
      } catch (_) {
        if (firstEdge) this.canvasApi.removeEdge?.(canvas, firstEdge);
        this.canvasApi.removeNode(canvas, newNode);
        return null;
      }
    } else {
      const edge = this.canvasApi.createEdge(
        canvas,
        newNode,
        currentNode,
        "right",
        "left",
        currentNode.color || void 0
      );
      if (!edge) {
        this.canvasApi.removeNode(canvas, newNode);
        return null;
      }
    }
    canvas.requestSave();
    return newNode;
  }
  /**
   * Find a collision-free slot for a newly created topic without moving any
   * existing topic. Search stays on the intended branch column.
   */
  findAvailablePosition(canvas, x, y, width, height, preference = "down") {
    const groupIds = this.canvasApi?.getGraphQuery?.(canvas)?.groupIds || getGroupIds(canvas);
    const padding = Math.max(8, this.config.verticalGap / 2);
    const step = height + this.config.verticalGap;
    // Only cards overlapping this column horizontally and currently visible can collide.
    const columnNodes = [];
    for (const node of canvas.nodes.values()) {
      if (groupIds.has(node.id)) continue;
      if (node.nodeEl?.hasClass?.("tomindmap-collapsed-hidden") || node.nodeEl?.classList?.contains?.("tomindmap-collapsed-hidden"))
        continue;
      if (x + width + padding <= node.x || x >= node.x + node.width + padding)
        continue;
      columnNodes.push(node);
    }
    const isFree = (candidateY) => {
      for (let i = 0; i < columnNodes.length; i++) {
        const node = columnNodes[i];
        if (!(candidateY + height + padding <= node.y || candidateY >= node.y + node.height + padding))
          return false;
      }
      return true;
    };
    if (isFree(y))
      return { x, y };
    for (let index = 1; index <= 200; index++) {
      const offsets = preference === "up" ? [-index] : preference === "down" ? [index] : [index, -index];
      for (const offset of offsets) {
        const candidateY = y + offset * step;
        if (isFree(candidateY))
          return { x, y: candidateY };
      }
    }
    return null;
  }
  /**
   * Delete a topic and its complete branch, returning its parent for focus.
   * Central topics are valid targets too; deleting one removes that complete tree.
   */
  deleteSubtree(canvas, currentNode) {
    const parent = this.canvasApi.getParentNode(canvas, currentNode);
    const descendants = this.canvasApi.getDescendantNodes(canvas, currentNode);
    if (typeof this.canvasApi.removeNodes === "function") {
      const batch = [];
      for (let i = descendants.length - 1; i >= 0; i--) batch.push(descendants[i]);
      batch.push(currentNode);
      this.canvasApi.removeNodes(canvas, batch);
    } else {
      for (let i = descendants.length - 1; i >= 0; i--) {
        this.canvasApi.removeNode(canvas, descendants[i]);
      }
      this.canvasApi.removeNode(canvas, currentNode);
    }
    canvas.requestSave();
    return parent;
  }
  /**
   * Delete the current node and return the best node to focus.
   * Children of the deleted node get reconnected to the parent
   * with edge sides matching their branch direction. When deleting a root,
   * its children become independent roots and the top-left child gets focus.
   */
  deleteAndFocusParent(canvas, currentNode) {
    const parent = this.canvasApi.getParentNode(canvas, currentNode);
    const orphans = this.canvasApi.getChildNodes(canvas, currentNode);
    if (parent) {
      const completed = [];
      for (const orphan of orphans) {
        const original = this.canvasApi.getParentEdge(canvas, orphan);
        if (!original) return currentNode;
        const fromSide = original.from?.side || "right";
        const toSide = original.to?.side || "left";
        const color = original.color || void 0;
        let replacement = null;
        try {
          replacement = this.canvasApi.replaceEdge
            ? this.canvasApi.replaceEdge(
                canvas,
                original,
                parent,
                orphan,
                fromSide,
                toSide,
                color,
                this.edgeTransferOptions(original, true)
              )
            : this.canvasApi.createEdge(
                canvas,
                parent,
                orphan,
                fromSide,
                toSide,
                color,
                this.edgeTransferOptions(original, false)
              );
          if (!replacement) throw new Error("Canvas could not reconnect the topic branch");
          completed.push({ orphan, original, replacement });
        } catch (_) {
          for (const item of completed.reverse()) {
            if (this.canvasApi.replaceEdge) {
              this.canvasApi.replaceEdge(
                canvas,
                item.replacement,
                currentNode,
                item.orphan,
                item.original.from?.side || "right",
                item.original.to?.side || "left",
                item.original.color || void 0,
                this.edgeTransferOptions(item.original, true)
              );
            } else {
              this.canvasApi.removeEdge(canvas, item.replacement);
            }
          }
          return currentNode;
        }
      }
      for (const item of completed) {
        for (const edge of this.canvasApi.getIncomingEdges(canvas, item.orphan)) {
          if (edge !== item.replacement) this.canvasApi.removeEdge(canvas, edge);
        }
      }
    }
    this.canvasApi.removeNode(canvas, currentNode);
    canvas.requestSave();
    if (parent)
      return parent;
    return [...orphans].sort((a, b) => a.y - b.y || a.x - b.x || String(a.id).localeCompare(String(b.id)))[0] || null;
  }
  /**
   * Flip a branch to the other side of its parent.
   * Mirrors the node and all descendants horizontally around the parent's center X.
   * Returns the parent node (for caller to trigger restack/layout).
   */
  flipBranch(canvas, node) {
    const parent = this.canvasApi.getParentNode(canvas, node);
    if (!parent)
      return null;
    const parentCx = parent.x + parent.width / 2;
    const allNodes = [node, ...this.canvasApi.getDescendantNodes(canvas, node)];
    for (const n of allNodes) {
      const newX = 2 * parentCx - n.x - n.width;
      n.moveTo({ x: newX, y: n.y });
    }
    return parent;
  }
  /**
   * Detect the branch direction of a node based on actual positions.
   * If node has children, uses their position. Otherwise, uses parent position.
   */
  detectDirection(canvas, node) {
    const nodeCx = node.x + node.width / 2;
    const existingChildren = this.canvasApi.getChildNodes(canvas, node);
    if (existingChildren.length > 0) {
      const firstChildCx = existingChildren[0].x + existingChildren[0].width / 2;
      return firstChildCx < nodeCx ? "left" : "right";
    }
    const parent = this.canvasApi.getParentNode(canvas, node);
    if (parent) {
      const parentCx = parent.x + parent.width / 2;
      return nodeCx < parentCx ? "left" : "right";
    }
    return "right";
  }
};

module.exports = { NodeOperations };
