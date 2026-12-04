export type BannerFrame = FrameNode | ComponentNode | InstanceNode;
export type AutoLayoutFrame = BannerFrame;
export type ResizableNode = SceneNode & {
  width: number;
  height: number;
  resize?: (w: number, h: number) => void;
  resizeWithoutConstraints?: (w: number, h: number) => void;
};
export type NodeWithSize = SceneNode & { width: number; height: number };
export type NodeWithChildren = BaseNode & { children: readonly SceneNode[] };
export type NodeWithMutableChildren = NodeWithChildren & {
  appendChild: (child: SceneNode) => void;
  insertChild: (index: number, child: SceneNode) => void;
};

export function isResizable(node: SceneNode): node is ResizableNode {
  return (
    "width" in node &&
    "height" in node &&
    (("resize" in node &&
      typeof (node as unknown as { resize: unknown }).resize === "function") ||
      ("resizeWithoutConstraints" in node &&
        typeof (node as unknown as { resizeWithoutConstraints: unknown })
          .resizeWithoutConstraints === "function"))
  );
}

export function isFrameLike(node: SceneNode): node is BannerFrame {
  return (
    node.type === "FRAME" ||
    node.type === "COMPONENT" ||
    node.type === "INSTANCE"
  );
}

export function hasChildren(node: BaseNode): node is NodeWithChildren {
  return "children" in node;
}

export function canInsertChildren(
  node: BaseNode | null
): node is NodeWithMutableChildren {
  return Boolean(node && "children" in node && "insertChild" in node);
}

export function isLocked(node: SceneNode): boolean {
  return node.locked === true;
}

export function hasNonZeroSize(node: NodeWithSize): boolean {
  return node.width > 0 && node.height > 0;
}

/**
 * Whether the node still belongs to the document. A stale selection reference
 * can point at a node the user already deleted; mutating it would throw a raw
 * Figma error instead of a friendly message.
 */
export function isAttached(node: SceneNode): boolean {
  return !node.removed;
}

/**
 * Whether the node lives inside a component instance. Instance internals
 * cannot be re-parented or regenerated, so features either refuse them upfront
 * with a clear message or, for plugin-made SVG disclaimers, hide the built-in
 * layer through the instance property and place an overlay next to the
 * instance (see `features/replaceInstanceDisclaimer.ts`).
 */
export function isInsideInstance(node: SceneNode): boolean {
  let current: BaseNode | null = node.parent;

  while (current && current.type !== "PAGE" && current.type !== "DOCUMENT") {
    if (current.type === "INSTANCE") {
      return true;
    }
    current = current.parent;
  }

  return false;
}

/**
 * The outermost component instance that contains the node (the instance whose
 * parent is a regular, editable container), or `null` outside instances.
 */
export function findOutermostInstanceAncestor(node: BaseNode): InstanceNode | null {
  let result: InstanceNode | null = null;
  let current: BaseNode | null = node.parent;

  while (current && current.type !== "PAGE" && current.type !== "DOCUMENT") {
    if (current.type === "INSTANCE") {
      result = current as InstanceNode;
    }
    current = current.parent;
  }

  return result;
}

/** Whether the node and every ancestor up to the page are visible. */
export function isVisibleOnPage(node: SceneNode): boolean {
  let current: BaseNode | null = node;

  while (current && current.type !== "PAGE" && current.type !== "DOCUMENT") {
    if ("visible" in current && (current as SceneNode).visible === false) {
      return false;
    }
    current = current.parent;
  }

  return true;
}

/**
 * Whether the node's properties can be read. With
 * `figma.skipInvisibleInstanceChildren` enabled, a layer hidden inside a
 * component instance (e.g. picked in the Layers panel) throws on any property
 * access, so the selection must be classified before it is inspected.
 */
export function isNodeReadable(node: SceneNode): boolean {
  try {
    return typeof node.visible === "boolean" || node.visible === undefined;
  } catch {
    return false;
  }
}
