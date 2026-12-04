// A small, typed-by-convention fake of the parts of the Figma Plugin API that
// this plugin actually touches. It is deterministic, has no real rendering and
// never reaches the network, so it is safe to drive plugin-core logic in plain
// Node. Mirror only what the code under test uses.

let autoId = 0;

function nextId(prefix) {
  autoId += 1;
  return `${prefix}-${autoId}`;
}

function rawChildrenOf(node) {
  return (node && (node._children ?? node.children)) || [];
}

/** Whether a fake node lives inside a fake component instance. */
export function isInsideFakeInstance(node) {
  let current = node ? node.parent : null;
  while (current && current.type !== "PAGE" && current.type !== "DOCUMENT") {
    if (current.type === "INSTANCE") return true;
    current = current.parent;
  }
  return false;
}

function isFakeInstanceScope(node) {
  return node.type === "INSTANCE" || isInsideFakeInstance(node);
}

function parentHasAutoLayout(node) {
  const parent = node.parent;
  return Boolean(
    parent &&
      (parent.type === "FRAME" ||
        parent.type === "COMPONENT" ||
        parent.type === "INSTANCE") &&
      parent.layoutMode &&
      parent.layoutMode !== "NONE"
  );
}

/**
 * Mirrors Figma: `layoutPositioning = "ABSOLUTE"` and `layoutSizing* = "FILL"`
 * are only accepted on children of auto-layout frames.
 */
function defineStrictLayoutProp(node, key, initialValue, strictValues) {
  let value = initialValue;
  Object.defineProperty(node, key, {
    get() {
      return value;
    },
    set(next) {
      if (strictValues.includes(next) && !parentHasAutoLayout(node)) {
        throw new Error(
          `in set_${key}: ${next} can only be set on children of auto-layout frames`
        );
      }
      value = next;
    },
    enumerable: true,
    configurable: true,
  });
}

function rawVisible(node) {
  return node && node._raw ? node._raw.visible !== false : node.visible !== false;
}

/**
 * Mirrors `figma.skipInvisibleInstanceChildren = true`: an invisible node
 * inside an instance (or any descendant of one) cannot be accessed at all —
 * reading or writing a property on an existing node object throws.
 */
export function isInaccessibleFakeNode(node) {
  const fig = globalThis.figma;
  if (!fig || !fig.skipInvisibleInstanceChildren) return false;
  let current = node;
  while (current && current.type !== "PAGE" && current.type !== "DOCUMENT") {
    if (!rawVisible(current) && isInsideFakeInstance(current)) return true;
    current = current.parent;
  }
  return false;
}

const GUARDED_KEYS = ["visible", "removed", "name", "width", "height"];

function defineGuardedProps(node, initial) {
  const raw = { ...initial };
  Object.defineProperty(node, "_raw", {
    value: raw,
    enumerable: false,
    configurable: true,
  });
  for (const key of GUARDED_KEYS) {
    Object.defineProperty(node, key, {
      get() {
        if (isInaccessibleFakeNode(node)) {
          throw new Error(
            `in get_${key}: The node (instance sublayer) with id "${node.id}" does not exist`
          );
        }
        return raw[key];
      },
      set(next) {
        if (isInaccessibleFakeNode(node)) {
          throw new Error(
            `in set_${key}: The node (instance sublayer) with id "${node.id}" does not exist`
          );
        }
        raw[key] = next;
      },
      enumerable: true,
      configurable: true,
    });
  }
}

function visitRawDescendants(root, visitor) {
  for (const child of rawChildrenOf(root)) {
    visitor(child);
    if (child.type !== "INSTANCE") visitRawDescendants(child, visitor);
  }
}

/**
 * Create a fake scene node. Pass overrides for any field; sensible defaults are
 * provided for the capabilities the plugin reads/writes (size, layout, plugin
 * data, children, resize, clone, remove).
 */
export function makeFakeNode(overrides = {}) {
  const node = {
    id: overrides.id ?? overrides.name ?? nextId("node"),
    type: overrides.type ?? "FRAME",
    x: overrides.x ?? 0,
    y: overrides.y ?? 0,
    locked: overrides.locked ?? false,
    layoutMode: overrides.layoutMode ?? "NONE",
    paddingLeft: overrides.paddingLeft ?? 0,
    paddingRight: overrides.paddingRight ?? 0,
    paddingTop: overrides.paddingTop ?? 0,
    paddingBottom: overrides.paddingBottom ?? 0,
    parent: overrides.parent ?? null,
    opacity: overrides.opacity ?? 1,
    blendMode: overrides.blendMode ?? "PASS_THROUGH",
    effects: overrides.effects ?? [],
    strokes: overrides.strokes ?? [],
    strokeWeight: overrides.strokeWeight ?? 1,
    strokeAlign: overrides.strokeAlign ?? "INSIDE",
    componentPropertyReferences: overrides.componentPropertyReferences ?? null,
    _pluginData: { ...(overrides.pluginData ?? {}) },
  };

  defineGuardedProps(node, {
    name: overrides.name ?? "Node",
    width: overrides.width ?? 100,
    height: overrides.height ?? 100,
    visible: overrides.visible ?? true,
    removed: false,
  });

  // Children are stored raw; the public getter mirrors
  // `figma.skipInvisibleInstanceChildren` by hiding invisible nodes that live
  // inside (or directly under) a component instance.
  let rawChildren = overrides.children ?? [];
  Object.defineProperty(node, "_children", {
    get() {
      return rawChildren;
    },
    set(next) {
      rawChildren = next;
    },
    enumerable: false,
    configurable: true,
  });
  Object.defineProperty(node, "children", {
    get() {
      const fig = globalThis.figma;
      if (fig && fig.skipInvisibleInstanceChildren && isFakeInstanceScope(node)) {
        return rawChildren.filter((child) => rawVisible(child));
      }
      return rawChildren;
    },
    set(next) {
      rawChildren = next;
    },
    enumerable: true,
    configurable: true,
  });

  if ("fills" in overrides) node.fills = overrides.fills;
  if ("cornerRadius" in overrides) node.cornerRadius = overrides.cornerRadius;
  if ("itemSpacing" in overrides) node.itemSpacing = overrides.itemSpacing;
  if ("layoutSizingHorizontal" in overrides)
    defineStrictLayoutProp(
      node,
      "layoutSizingHorizontal",
      overrides.layoutSizingHorizontal,
      ["FILL"]
    );
  if ("layoutSizingVertical" in overrides)
    defineStrictLayoutProp(
      node,
      "layoutSizingVertical",
      overrides.layoutSizingVertical,
      ["FILL"]
    );
  if ("layoutPositioning" in overrides)
    defineStrictLayoutProp(
      node,
      "layoutPositioning",
      overrides.layoutPositioning,
      ["ABSOLUTE"]
    );
  if ("layoutAlign" in overrides) node.layoutAlign = overrides.layoutAlign;
  if ("layoutGrow" in overrides) node.layoutGrow = overrides.layoutGrow;
  if ("constraints" in overrides) node.constraints = overrides.constraints;
  if ("clipsContent" in overrides) node.clipsContent = overrides.clipsContent;
  if (node.type === "TEXT") {
    // Mirrors Figma: editing text layout needs every font of the layer loaded
    // (enforced only with makeFakeFigma({ strictFonts: true })).
    node.fontName = overrides.fontName ?? { family: "Inter", style: "Regular" };
    node.characters = overrides.characters ?? node._raw.name;
    node.hasMissingFont = overrides.hasMissingFont ?? false;
    node.getRangeAllFontNames = () => [node.fontName];
    let textAutoResize = overrides.textAutoResize ?? "WIDTH_AND_HEIGHT";
    Object.defineProperty(node, "textAutoResize", {
      get() {
        return textAutoResize;
      },
      set(next) {
        const fig = globalThis.figma;
        if (fig && fig.__strictFonts && !fig.__isFontLoaded(node.fontName)) {
          throw new Error(
            `in set_textAutoResize: Cannot write to node with unloaded font "${node.fontName.family} ${node.fontName.style}"`
          );
        }
        textAutoResize = next;
      },
      enumerable: true,
      configurable: true,
    });
  } else if ("textAutoResize" in overrides) {
    node.textAutoResize = overrides.textAutoResize;
  }

  Object.defineProperty(node, "absoluteTransform", {
    get() {
      let absX = 0;
      let absY = 0;
      let current = node;
      while (current && typeof current.x === "number") {
        absX += current.x;
        absY += current.y;
        current = current.parent;
      }
      return [
        [1, 0, absX],
        [0, 1, absY],
      ];
    },
    configurable: true,
  });

  Object.defineProperty(node, "absoluteBoundingBox", {
    get() {
      const t = node.absoluteTransform;
      return { x: t[0][2], y: t[1][2], width: node.width, height: node.height };
    },
    configurable: true,
  });

  node.resize = (w, h) => {
    node.width = w;
    node.height = h;
  };
  node.resizeWithoutConstraints = (w, h) => {
    node.width = w;
    node.height = h;
  };

  node.getSharedPluginData = (namespace, key) =>
    node._pluginData[`${namespace}:${key}`] ?? "";
  node.setSharedPluginData = (namespace, key, value) => {
    node._pluginData[`${namespace}:${key}`] = value;
  };

  const detachFromParent = (child) => {
    const oldParent = child.parent;
    if (oldParent && Array.isArray(rawChildrenOf(oldParent))) {
      const next = rawChildrenOf(oldParent).filter((c) => c !== child);
      if ("_children" in oldParent) oldParent._children = next;
      else oldParent.children = next;
    }
  };
  const refuseInstanceEdit = () => {
    if (isFakeInstanceScope(node)) {
      throw new Error(
        "Cannot move node. New parent is an instance or is inside of an instance"
      );
    }
  };

  node.appendChild = (child) => {
    refuseInstanceEdit();
    detachFromParent(child);
    child.parent = node;
    rawChildren.push(child);
  };
  node.insertChild = (index, child) => {
    refuseInstanceEdit();
    detachFromParent(child);
    child.parent = node;
    rawChildren.splice(index, 0, child);
  };
  node.remove = () => {
    if (isInsideFakeInstance(node)) {
      throw new Error("Removing this node is not allowed: it is inside an instance");
    }
    node.removed = true;
    detachFromParent(node);
    node.parent = null;
  };
  node.clone = () => cloneNode(node);

  if (node.type === "INSTANCE") {
    node.componentProperties = JSON.parse(
      JSON.stringify(overrides.componentProperties ?? {})
    );
    node.setProperties = (props) => {
      for (const [key, value] of Object.entries(props)) {
        const definition = node.componentProperties[key];
        if (!definition) {
          throw new Error(
            `Could not find a component property with name: '${key}'`
          );
        }
        definition.value = value;
        if (definition.type === "BOOLEAN") {
          visitRawDescendants(node, (descendant) => {
            if (
              descendant.componentPropertyReferences &&
              descendant.componentPropertyReferences.visible === key
            ) {
              if (descendant._raw) descendant._raw.visible = value;
              else descendant.visible = value;
            }
          });
        }
      }
    };
  }

  // Apply explicit method removals (e.g. to simulate non-resizable nodes).
  if (overrides.removeResize) delete node.resize;
  if (overrides.removeResizeWithoutConstraints)
    delete node.resizeWithoutConstraints;

  return node;
}

function cloneNode(source) {
  const raw = source._raw ?? source;
  const copy = makeFakeNode({
    name: raw.name,
    type: source.type,
    width: raw.width,
    height: raw.height,
    x: source.x,
    y: source.y,
    locked: source.locked,
    visible: raw.visible,
    layoutMode: source.layoutMode,
    paddingLeft: source.paddingLeft,
    paddingRight: source.paddingRight,
    paddingTop: source.paddingTop,
    paddingBottom: source.paddingBottom,
    pluginData: { ...source._pluginData },
    opacity: source.opacity,
    blendMode: source.blendMode,
    effects: source.effects,
    strokes: source.strokes,
    componentPropertyReferences: source.componentPropertyReferences,
    componentProperties: source.componentProperties,
    ...Object.fromEntries(
      [
        "layoutSizingHorizontal",
        "layoutSizingVertical",
        "layoutPositioning",
        "layoutAlign",
        "layoutGrow",
        "constraints",
        "clipsContent",
        "cornerRadius",
        "itemSpacing",
        "textAutoResize",
        "fontName",
        "characters",
      ]
        .filter((key) => key in source)
        .map((key) => [key, source[key]])
    ),
  });
  copy._pluginData = {};
  for (const k of Object.keys(source._pluginData)) {
    copy._pluginData[k] = source._pluginData[k];
  }
  if ("fills" in source) copy.fills = source.fills;
  const copiedChildren = [];
  for (const child of rawChildrenOf(source)) {
    const childCopy = cloneNode(child);
    childCopy.parent = copy;
    copiedChildren.push(childCopy);
  }
  copy._children = copiedChildren;
  copy.parent = null;
  return copy;
}

/** Wire up a parent/children tree so every child's `.parent` points correctly. */
export function linkTree(node) {
  for (const child of rawChildrenOf(node)) {
    child.parent = node;
    linkTree(child);
  }
  return node;
}

/** Glyph paint used by the bundled SVG assets (black at 25 % paint opacity). */
export const SVG_GLYPH_FILLS = [
  { type: "SOLID", visible: true, opacity: 0.25, blendMode: "NORMAL", color: { r: 0, g: 0, b: 0 } },
];

function makeFakeSvgNode(svg, options) {
  const pathCount = (String(svg).match(/<path\b/g) || []).length;
  const width = options.svgWidth ?? 100;
  const height = options.svgHeight ?? 20;
  const vectors = [];
  for (let i = 0; i < pathCount; i += 1) {
    vectors.push(
      makeFakeNode({
        name: "Vector",
        type: "VECTOR",
        width: Math.max(1, width / Math.max(1, pathCount)),
        height: Math.max(1, height / 2),
        x: (width / Math.max(1, pathCount)) * i,
        y: height / 4,
        fills: SVG_GLYPH_FILLS.map((paint) => ({ ...paint, color: { ...paint.color } })),
        constraints: { horizontal: "MIN", vertical: "MIN" },
      })
    );
  }
  const node = makeFakeNode({
    name: "svg",
    type: "FRAME",
    width,
    height,
    fills: [],
    layoutSizingHorizontal: "FIXED",
    layoutSizingVertical: "FIXED",
    layoutPositioning: "AUTO",
    clipsContent: false,
    cornerRadius: 0,
    constraints: { horizontal: "MIN", vertical: "MIN" },
    children: vectors,
  });
  linkTree(node);
  return node;
}

/**
 * Build a fake `figma` global plus a `harness` object that records side
 * effects (posted messages, notifications, created nodes, close calls).
 */
export function makeFakeFigma(options = {}) {
  const harness = {
    postedMessages: [],
    notifications: [],
    createdNodes: [],
    closed: false,
    uiHandlers: {},
    documentHandlers: {},
    resizeCalls: [],
  };

  const page = {
    type: "PAGE",
    name: options.pageName ?? "Page 1",
    selection: options.selection ?? [],
  };

  const loadedFonts = new Set();
  const fontKey = (font) => `${font.family}::${font.style}`;
  harness.loadedFonts = loadedFonts;

  const figma = {
    currentPage: page,
    skipInvisibleInstanceChildren: options.skipInvisibleInstanceChildren ?? false,
    mixed: Symbol("mixed"),
    __strictFonts: Boolean(options.strictFonts),
    __isFontLoaded: (font) => loadedFonts.has(fontKey(font)),
    loadFontAsync: async (font) => {
      loadedFonts.add(fontKey(font));
    },
    showUI: () => {},
    notify: (message, opts) => {
      harness.notifications.push({ message, options: opts ?? null });
    },
    closePlugin: (message) => {
      harness.closed = true;
      harness.closeMessage = message ?? null;
    },
    on: (eventName, handler) => {
      harness.documentHandlers[eventName] = handler;
    },
    ui: {
      postMessage: (message) => {
        harness.postedMessages.push(message);
      },
      resize: (w, h) => {
        harness.resizeCalls.push({ width: w, height: h });
      },
      on: (eventName, handler) => {
        harness.uiHandlers[eventName] = handler;
      },
    },
    createNodeFromSvg: (svg) => {
      const node = makeFakeSvgNode(svg, options);
      node._svg = svg;
      harness.createdNodes.push(node);
      return node;
    },
  };

  if (options.failCreateNodeFromSvg) {
    figma.createNodeFromSvg = () => {
      throw new Error(options.failCreateNodeFromSvg);
    };
  }

  figma.__harness = harness;

  return { figma, harness, page };
}

/**
 * Install a fake `figma` (and empty `__html__`) on `globalThis`, run `fn`, then
 * restore the previous globals. Returns whatever `fn` returns.
 */
export async function withFakeFigma(figma, fn) {
  const prevFigma = globalThis.figma;
  const prevHtml = globalThis.__html__;
  globalThis.figma = figma;
  globalThis.__html__ = globalThis.__html__ ?? "<html></html>";
  try {
    return await fn();
  } finally {
    globalThis.figma = prevFigma;
    globalThis.__html__ = prevHtml;
  }
}
