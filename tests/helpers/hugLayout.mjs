// Minimal vertical auto-layout for the fake Figma: frames with
// layoutMode "VERTICAL" and layoutSizingVertical "HUG" grow and shrink with
// their in-flow children, like real Figma does after an insert or a resize.
// Enough to catch disclaimers sized before a hug-height card grew around them.

function isHugColumn(node) {
  return (
    node &&
    node.layoutMode === "VERTICAL" &&
    node.layoutSizingVertical === "HUG"
  );
}

function inFlowChildren(node) {
  return (node._children ?? node.children ?? []).filter(
    (child) =>
      (child._raw ? child._raw.visible : child.visible) !== false &&
      child.layoutPositioning !== "ABSOLUTE"
  );
}

export function relayoutColumns(start) {
  let current = start;
  while (current && current.type !== "PAGE") {
    if (isHugColumn(current)) {
      const children = inFlowChildren(current);
      let y = current.paddingTop ?? 0;
      const gap = current.itemSpacing ?? 0;
      children.forEach((child, index) => {
        child.y = y;
        y += child.height + (index < children.length - 1 ? gap : 0);
      });
      current._raw.height = y + (current.paddingBottom ?? 0);
    }
    current = current.parent;
  }
}

function wrap(node) {
  if (!node || node.__hugWrapped) return;
  node.__hugWrapped = true;
  for (const method of ["resize", "resizeWithoutConstraints"]) {
    const original = node[method];
    if (typeof original !== "function") continue;
    node[method] = (w, h) => {
      original(w, h);
      relayoutColumns(node.parent);
    };
  }
  for (const method of ["appendChild", "insertChild"]) {
    const original = node[method];
    if (typeof original !== "function") continue;
    node[method] = (...args) => {
      const child = args[args.length - 1];
      const oldParent = child.parent;
      original(...args);
      wrap(child);
      relayoutColumns(node);
      if (oldParent && oldParent !== node) relayoutColumns(oldParent);
    };
  }
  const remove = node.remove;
  node.remove = () => {
    const parent = node.parent;
    remove();
    relayoutColumns(parent);
  };
  for (const child of node._children ?? node.children ?? []) wrap(child);
}

/** Enable hug relayout on a tree and on every node the fake figma creates. */
export function enableHugLayout(root, figma) {
  wrap(root);
  const create = figma.createNodeFromSvg;
  figma.createNodeFromSvg = (svg) => {
    const node = create(svg);
    wrap(node);
    return node;
  };
  relayoutColumns(root);
}
