import { calcActualPercent, calcHeightForTargetArea } from "../core/geometry";
import { setLayoutSizingFixed } from "../figma/layout";
import type { BannerFrame, ResizableNode } from "../figma/nodeGuards";

/** Fit passes: a hug-height card grows with its disclaimer, so it converges over a few. */
const MAX_FIT_PASSES = 8;
/** Largest deviation (percentage points) still reported as meeting the norm. */
export const TARGET_TOLERANCE_PERCENT = 0.05;

export function isOnTarget(actualPercent: number, targetPercent: number): boolean {
  return Math.abs(actualPercent - targetPercent) <= TARGET_TOLERANCE_PERCENT;
}

function parentHasAutoLayout(node: SceneNode): boolean {
  const parent = node.parent;
  return Boolean(
    parent &&
      (parent.type === "FRAME" ||
        parent.type === "COMPONENT" ||
        parent.type === "INSTANCE") &&
      (parent as FrameNode).layoutMode !== "NONE"
  );
}

/** Bottom-pinned and outside the auto-layout flow (an overlay on an image). */
function keepsBottomEdge(node: SceneNode): boolean {
  const pinnedToBottom =
    "constraints" in node &&
    (node as SceneNode & { constraints: Constraints }).constraints.vertical ===
      "MAX";
  const outOfFlow =
    !parentHasAutoLayout(node) ||
    ("layoutPositioning" in node &&
      (node as SceneNode & { layoutPositioning: string }).layoutPositioning ===
        "ABSOLUTE");
  return pinnedToBottom && outOfFlow;
}

/**
 * Resize the disclaimer's height (keeping its width) until it takes
 * `targetPercent` of the banner. Repeats while the banner itself changes with
 * the disclaimer — e.g. a hug-height product card that grows by the height of
 * a disclaimer added to its text block — and keeps the bottom edge of overlays
 * pinned to an image. Returns the share it ended up with.
 */
export function fitToTargetShare(params: {
  node: ResizableNode;
  bannerFrame: BannerFrame;
  targetPercent: number;
  resize: (node: ResizableNode, width: number, height: number) => void;
}): number {
  const { node, bannerFrame, targetPercent, resize } = params;
  const share = (): number =>
    calcActualPercent(node.width * node.height, bannerFrame.width, bannerFrame.height);

  for (let pass = 0; pass < MAX_FIT_PASSES; pass += 1) {
    if (share() === targetPercent) break;

    setLayoutSizingFixed(node, "height");
    const { newWidth, newHeight } = calcHeightForTargetArea(
      node.width,
      bannerFrame.width,
      bannerFrame.height,
      targetPercent
    );
    const keepBottom = keepsBottomEdge(node);
    const bottom = node.y + node.height;
    resize(node, newWidth, newHeight);
    if (keepBottom) node.y = bottom - node.height;
  }

  return share();
}
