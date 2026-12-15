"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const Module = require("node:module");

// `obsidian` is provided by the Obsidian runtime, not npm, so unit tests that
// load a runtime module must answer its import with a minimal stub.
const obsidianStub = { Platform: { isMacOS: true } };
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "obsidian") return obsidianStub;
  return originalLoad.call(this, request, parent, isMain);
};
const { KeyboardHandler } = require("../lib/keyboard-navigation.js");
Module._load = originalLoad;

function editingHarness() {
  const node = { id: "topic", isEditing: true };
  const canvas = {
    nodes: new Map([[node.id, node]]),
    getData: () => ({ nodes: [{ id: node.id, type: "text" }] })
  };
  const canvasApi = {
    getActiveCanvas: () => canvas,
    getSelectedNode: () => node
  };
  const handler = new KeyboardHandler(
    { app: {} },
    canvasApi,
    {},
    {},
    {},
    () => false,
    () => true
  );
  return { canvas, handler, node };
}

test("all mutating commands are unavailable on an ordinary Canvas", () => {
  const commands = [];
  const node = { id: "ordinary", isEditing: false };
  const canvas = {
    nodes: new Map([[node.id, node]]),
    wrapperEl: { contains: () => true }
  };
  const canvasApi = {
    getActiveCanvas: () => canvas,
    getSelectedNode: () => node
  };
  const handler = new KeyboardHandler(
    {
      app: {},
      manifest: { id: "tomindmap" },
      addCommand: (command) => commands.push(command),
      registerDomEvent: () => {}
    },
    canvasApi,
    {},
    {},
    {},
    () => false,
    () => false
  );
  const previousDocument = global.document;
  global.document = {};
  try {
    handler.register();
  } finally {
    if (previousDocument === undefined) delete global.document;
    else global.document = previousDocument;
  }
  const guarded = new Set([
    "mindmap-edit-node",
    "mindmap-save-node",
    "mindmap-add-child",
    "mindmap-add-sibling",
    "mindmap-add-sibling-before",
    "mindmap-add-parent",
    "mindmap-delete-branch",
    "mindmap-delete-node"
  ]);

  for (const command of commands) {
    if (guarded.has(command.id)) {
      assert.equal(command.checkCallback(true), false, command.id);
    }
  }
});

test("navigates only through visible topics and restores collapsed descendants after expansion", () => {
  const makeNode = (id, x, unknownData = {}) => ({
    id,
    x,
    y: 0,
    width: 100,
    height: 40,
    unknownData
  });
  const root = makeNode("root", 0, { collapsed: true });
  const hidden = makeNode("hidden", 120);
  const visible = makeNode("visible", 360);
  const nodes = [root, hidden, visible];
  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  const canvas = {
    nodes: nodeMap,
    edges: new Map([
      ["root-hidden", { from: { node: root }, to: { node: hidden } }]
    ]),
    getData: () => ({
      nodes: nodes.map((node) => ({ id: node.id, type: "text" }))
    })
  };
  const handler = new KeyboardHandler(
    {
      settings: {
        navigationCrossAxisBuffer: 0,
        wrapArrowNavigation: false
      }
    },
    {},
    {},
    {},
    {},
    () => true,
    () => {}
  );

  assert.equal(handler.findSpatialTarget(canvas, root, "right")?.id, "visible");
  root.unknownData.collapsed = false;
  assert.equal(handler.findSpatialTarget(canvas, root, "right")?.id, "hidden");
});

test("captures Shift+Enter while a topic card is being edited", () => {
  const { canvas, handler } = editingHarness();
  const event = {
    key: "Enter",
    shiftKey: true,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    target: { closest: () => true }
  };

  assert.equal(handler.shouldCaptureNavigationShortcut(canvas, event), true);
});

test("leaves customizable modifier shortcuts for Obsidian commands", () => {
  const { canvas, handler, node } = editingHarness();
  node.isEditing = false;
  const event = {
    key: "C",
    shiftKey: true,
    ctrlKey: false,
    metaKey: true,
    altKey: false,
    target: { closest: () => false }
  };
  assert.equal(handler.shouldCaptureNavigationShortcut(canvas, event), false);
  let prevented = false;
  event.preventDefault = () => { prevented = true; };
  event.stopImmediatePropagation = () => {};
  handler.handleKeydown(canvas, event);
  assert.equal(prevented, false);
  event.key = "ArrowUp";
  event.shiftKey = false;
  event.altKey = true;
  assert.equal(handler.shouldCaptureNavigationShortcut(canvas, event), true);
});

test("inserts a newline for Shift+Enter without leaving edit mode", () => {
  const { canvas, handler, node } = editingHarness();
  const calls = [];
  handler.insertEditorText = (candidate, text) => calls.push([candidate, text]);
  handler.finishEditing = () => calls.push(["finish"]);
  const event = {
    key: "Enter",
    shiftKey: true,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    defaultPrevented: false,
    isComposing: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopImmediatePropagation() {}
  };

  handler.handleKeydown(canvas, event);

  assert.deepEqual(calls, [[node, "\n"]]);
  assert.equal(event.defaultPrevented, true);
});

test("does not reselect a blank new card removed after editing", () => {
  const { canvas, handler, node } = editingHarness();
  const calls = [];
  node.blur = () => {
    node.isEditing = false;
    calls.push("blur");
  };
  handler.canvasApi.selectForNavigation = () => calls.push("select");
  handler.onAfterFinishEditing = () => {
    calls.push("finalize");
    return true;
  };

  handler.finishEditing(canvas, node);

  assert.deepEqual(calls, ["blur", "finalize"]);
});

test("finishEditing succeeds when node.blur is undefined and calls onAfterFinishEditing", () => {
  const { canvas, handler, node } = editingHarness();
  let finalized = false;
  handler.onAfterFinishEditing = () => {
    finalized = true;
    return false;
  };
  handler.finishEditing(canvas, node);
  assert.equal(finalized, true);
});

test("finishEditing synchronizes text from editor view to node", () => {
  const { canvas, handler, node } = editingHarness();
  node.text = "";
  node.setText = (val) => { node.text = val; };
  handler.getEditorView = () => ({
    state: { doc: { toString: () => "New Topic Title" } },
    contentDOM: { blur: () => {} }
  });
  handler.finishEditing(canvas, node);
  assert.equal(node.text, "New Topic Title");
});

test("Tab while editing commits text and reports the edited topic for resizing", () => {
  const { canvas, handler, node } = editingHarness();
  const calls = [];
  const child = { id: "child", setText: () => {} };
  node.text = "";
  node.setText = (value) => {
    node.text = value;
    calls.push("commit");
  };
  handler.getEditorView = () => ({
    state: {
      doc: { toString: () => "A much longer topic title" },
      selection: { main: { from: 0, to: 0 } }
    }
  });
  handler.nodeOps = { addChild: () => child };
  handler.finishMutation = () => calls.push("layout");
  handler.canvasApi.selectAndEdit = (_canvas, target) => calls.push(`edit:${target.id}`);
  handler.onBeforeLeaveNode = () => calls.push("leave");
  handler.onLeaveEditedNode = (target, edited) => {
    assert.equal(target, canvas);
    calls.push(`resize:${edited.id}`);
  };

  handler.addChild(canvas, node);

  assert.equal(node.text, "A much longer topic title");
  assert.deepEqual(calls, ["commit", "leave", "layout", "edit:child", "resize:topic"]);
});

test("Tab on a selected topic that is not being edited does not request a resize", () => {
  const { canvas, handler, node } = editingHarness();
  node.isEditing = false;
  let resized = false;
  handler.nodeOps = { addChild: () => ({ id: "child" }) };
  handler.finishMutation = () => {};
  handler.canvasApi.selectAndEdit = () => {};
  handler.onLeaveEditedNode = () => {
    resized = true;
  };

  handler.addChild(canvas, node);

  assert.equal(resized, false);
});

test("start editing can be taken over, e.g. by the link editor for link cards", () => {
  const { canvas, handler, node } = editingHarness();
  let started = false;
  node.startEditing = () => { started = true; };
  canvas.nodes.set(node.id, node);
  const opened = [];
  handler.onStartEditing = (target, topic) => {
    opened.push(topic.id);
    return true;
  };

  handler.startEditing(canvas, node, "x");

  assert.deepEqual(opened, ["topic"]);
  assert.equal(started, false);
});

test("Tab followed by immediate typing buffers all keystrokes in order and keeps cursor at end", () => {
  const parent = { id: "parent", isEditing: false };
  const child = {
    id: "child",
    text: "",
    isEditing: false,
    startEditing() { this.isEditing = true; },
    setText(v) { this.text = v; }
  };
  const canvas = {
    nodes: new Map([[parent.id, parent], [child.id, child]]),
    data: { mindmap: true, nodes: [{ id: "parent", type: "text" }, { id: "child", type: "text" }] }
  };
  let selected = parent;
  let editorView = null;
  const canvasApi = {
    getActiveCanvas: () => canvas,
    getSelectedNode: () => selected,
    selectAndEdit(_canvas, target) {
      selected = target;
      target.startEditing();
    }
  };
  const handler = new KeyboardHandler(
    { app: {} },
    canvasApi,
    { addChild: () => child },
    {},
    {},
    () => false,
    () => true
  );
  handler.finishMutation = () => {};
  handler.getEditorView = () => editorView;

  // 1. Hit Tab to create child topic while CM6 has not mounted yet.
  handler.addChild(canvas, parent);
  assert.equal(selected, child);
  assert.equal(child.isEditing, true);

  // 2. Type "hel" before CM6 finishes mounting.
  const keyEvent = (key) => ({
    key,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    defaultPrevented: false,
    isComposing: false,
    target: { closest: () => null },
    preventDefault() { this.defaultPrevented = true; },
    stopImmediatePropagation() {}
  });
  for (const ch of ["h", "e", "l"]) {
    const ev = keyEvent(ch);
    handler.handleKeydown(canvas, ev);
    assert.equal(ev.defaultPrevented, true, `should buffer '${ch}' while editor mounts`);
  }

  // 3. Simulate CM6 mounting with "lo" already arriving natively before flush.
  let doc = "lo";
  let anchor = 2;
  let head = 2;
  let focused = false;
  editorView = {
    state: {
      get doc() { return { length: doc.length, toString: () => doc }; },
      get selection() { return { main: { from: anchor, to: head, anchor, head } }; }
    },
    dispatch({ changes, selection }) {
      if (changes) {
        doc = doc.slice(0, changes.from) + changes.insert + doc.slice(changes.to);
      }
      if (selection) {
        anchor = selection.anchor;
        head = selection.head ?? selection.anchor;
      }
    },
    focus() { focused = true; }
  };

  handler.flushPendingEditInput();

  assert.equal(doc, "hello");
  assert.equal(anchor, 5);
  assert.equal(head, 5);
  assert.equal(focused, true);
  handler.clearPendingEditInput();
});

test("insertEditorTextWhenReady advances selection past inserted text in one transaction", () => {
  const { handler, node } = editingHarness();
  let doc = "";
  let anchor = 0;
  let dispatchCount = 0;
  handler.getEditorView = () => ({
    state: {
      get doc() { return { length: doc.length, toString: () => doc }; }
    },
    dispatch({ changes, selection }) {
      dispatchCount++;
      assert.ok(changes, "transaction must carry changes");
      assert.ok(selection, "transaction must carry explicit selection");
      doc = doc.slice(0, changes.from) + changes.insert + doc.slice(changes.to);
      anchor = selection.anchor;
    },
    focus() {}
  });

  handler.insertEditorTextWhenReady(node, "a");

  assert.equal(dispatchCount, 1);
  assert.equal(doc, "a");
  assert.equal(anchor, 1);
});
