import type { DisclaimerAsset } from "../generatedDisclaimerAssets";
import { getCopy } from "../core/copy";
import type { Bounds } from "../core/types";
import {
  isKnownDisclaimerNode,
  PLUGIN_DATA_ASSET_KEY,
  PLUGIN_DATA_NAMESPACE,
  PLUGIN_DATA_PRESET_KEY,
  resolveValidAreaFrameDepth,
} from "./disclaimerDetection";
import {
  copyDisclaimerAppearance,
  prepareSvgNodeForDeformation,
  resizeSvgNodeToFrame,
} from "./disclaimerSvg";
import {
  copyLayoutChildSettings,
  setAbsolutePositioningIfParentHasAutoLayout,
  setLayoutSizingFixed,
  shouldPreserveManualPosition,
} from "./layout";
import {
  PLUGIN_DATA_AREA_FRAME_DEPTH_KEY,
  PLUGIN_DATA_AREA_HOST_PROPERTY_KEY,
  PLUGIN_DATA_GENERATED_KEY,
} from "./pluginData";
import {
  canInsertChildren,
  isResizable,
  type BannerFrame,
  type ResizableNode,
} from "./nodeGuards";
import { visitDescendants } from "./traversal";

export function markDisclaimerNode(
  node: BaseNode,
  assetGroupKey: string,
  presetKey: string
): void {
  node.setSharedPluginData(PLUGIN_DATA_NAMESPACE, PLUGIN_DATA_ASSET_KEY, assetGroupKey);
  node.setSharedPluginData(
    PLUGIN_DATA_NAMESPACE,
    PLUGIN_DATA_PRESET_KEY,
    presetKey
  );
}

export function removeKnownDisclaimers(bannerFrame: BannerFrame): void {
  const nodesToRemove: SceneNode[] = [];

  visitDescendants(bannerFrame, (node) => {
    if (isKnownDisclaimerNode(node)) {
      nodesToRemove.push(node);
    }
  });

  // The list is collected in pre-order (parents before children). Remove in
  // reverse so nested matches go first: removing a parent also removes its
  // descendants, and calling `.remove()` on an already-removed child throws.
  for (let i = nodesToRemove.length - 1; i >= 0; i -= 1) {
    const node = nodesToRemove[i];
    if (!node.removed) {
      node.remove();
    }
  }
}

export function createDisclaimerNode(
  assetGroupKey: string,
  variant: DisclaimerAsset,
  presetKey: string
): ResizableNode {
  const node = figma.createNodeFromSvg(variant.svg);
  node.name = "Дисклеймер — " + assetGroupKey;

  if (!isResizable(node)) {
    node.remove();
    throw new Error(getCopy("plugin.errors.disclaimerNotResizable"));
  }

  markDisclaimerNode(node, assetGroupKey, presetKey);
  node.setSharedPluginData(PLUGIN_DATA_NAMESPACE, PLUGIN_DATA_GENERATED_KEY, "1");
  setLayoutSizingFixed(node, "proportional");
  prepareSvgNodeForDeformation(node);

  return node;
}

/**
 * Place a disclaimer as an absolutely positioned overlay inside `parent`:
 * append (or insert at `insertIndex`), switch to absolute positioning when the
 * parent has auto-layout, stretch the SVG to `frame`, move it there and pin it
 * to the bottom so it follows the area it sits on.
 */
export function placeDisclaimerOverlay(params: {
  parent: BannerFrame;
  node: ResizableNode;
  frame: Bounds;
  insertIndex?: number;
}): void {
  const { parent, node, frame, insertIndex } = params;

  setLayoutSizingFixed(node, "proportional");
  if (insertIndex === undefined) {
    parent.appendChild(node);
  } else {
    parent.insertChild(insertIndex, node);
  }
  setAbsolutePositioningIfParentHasAutoLayout(node, parent);
  resizeSvgNodeToFrame(node, frame.width, frame.height);
  node.x = frame.x;
  node.y = frame.y;

  if ("constraints" in node) {
    (node as SceneNode & { constraints: Constraints }).constraints = {
      horizontal: "STRETCH",
      vertical: "MAX",
    };
  }
}

function hasOwnCoordinateSpace(node: BaseNode): node is BannerFrame {
  return (
    node.type === "FRAME" || node.type === "COMPONENT" || node.type === "INSTANCE"
  );
}

/**
 * Whether a regenerated layer should keep the old bottom edge instead of the
 * top one: bottom-pinned (vertical constraint MAX, as on every plugin overlay)
 * and either an overlay still sitting on the instance whose built-in
 * disclaimer it replaced (its bottom is that disclaimer's baseline) or a layer
 * in the lower half of its frame. A pinned layer that a designer moved to the
 * top keeps its top edge.
 */
function shouldKeepBottomEdge(
  node: SceneNode,
  parent: BaseNode,
  isInstanceOverlay: boolean
): boolean {
  const pinnedToBottom =
    "constraints" in node &&
    (node as SceneNode & { constraints: Constraints }).constraints.vertical ===
      "MAX";
  if (!pinnedToBottom) return false;
  if (isInstanceOverlay || !hasOwnCoordinateSpace(parent)) return true;
  return node.y + node.height / 2 >= parent.height / 2;
}

export function replaceGeneratedDisclaimerNode(params: {
  node: ResizableNode;
  assetGroupKey: string;
  variant: DisclaimerAsset;
  presetKey: string;
  newWidth: number;
  newHeight: number;
}): ResizableNode {
  const { node, assetGroupKey, variant, presetKey, newWidth, newHeight } = params;
  const parent = node.parent;

  if (!canInsertChildren(parent)) {
    // A silent fallback here would look like a successful resize while the
    // stretched old SVG variant stays in place. Fail loudly instead.
    throw new Error(getCopy("plugin.errors.disclaimerChangeFailed"));
  }

  const index = parent.children.indexOf(node);
  // Only a still-valid remembered area frame is carried over; a stale marker
  // (moved/pasted overlay) is dropped with the old layer.
  const areaFrameDepth = resolveValidAreaFrameDepth(node);
  const keepBottomEdge = shouldKeepBottomEdge(
    node,
    parent,
    Boolean(areaFrameDepth)
  );
  const oldBottom = node.y + node.height;
  const replacement = createDisclaimerNode(assetGroupKey, variant, presetKey);

  try {
    // Insert first: absolute positioning and FILL sizing are only accepted
    // on children of auto-layout frames, not on a node still on the page.
    parent.insertChild(index >= 0 ? index : parent.children.length, replacement);
    copyLayoutChildSettings(node, replacement);
    copyDisclaimerAppearance(node, replacement);
    if (areaFrameDepth) {
      replacement.setSharedPluginData(
        PLUGIN_DATA_NAMESPACE,
        PLUGIN_DATA_AREA_FRAME_DEPTH_KEY,
        String(areaFrameDepth.depth)
      );
      if (areaFrameDepth.hostProperty) {
        replacement.setSharedPluginData(
          PLUGIN_DATA_NAMESPACE,
          PLUGIN_DATA_AREA_HOST_PROPERTY_KEY,
          areaFrameDepth.hostProperty
        );
      }
    }
    resizeSvgNodeToFrame(replacement, newWidth, newHeight);
    if (shouldPreserveManualPosition(parent, replacement)) {
      replacement.x = node.x;
      let y = node.y;
      if (keepBottomEdge) {
        // Bottom-pinned overlays (e.g. over an image) grow upwards, but never
        // past the top of their frame.
        y = oldBottom - replacement.height;
        if (hasOwnCoordinateSpace(parent)) {
          y = Math.max(Math.min(0, node.y), y);
        }
      }
      replacement.y = y;
    }
    node.remove();
  } catch (err) {
    replacement.remove();
    throw err;
  }

  return replacement;
}
