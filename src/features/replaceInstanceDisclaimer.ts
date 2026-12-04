import {
  calcActualPercent,
  calcHeightForTargetArea,
  calcReplacementOverlayFrame,
} from "../core/geometry";
import { getCopy } from "../core/copy";
import { pickBestAssetVariant } from "../core/presets";
import type { ResizeOutcome } from "../core/types";
import {
  createDisclaimerNode,
  placeDisclaimerOverlay,
} from "../figma/disclaimerMutation";
import {
  copyDisclaimerAppearance,
  resizeSvgNodeToFrame,
} from "../figma/disclaimerSvg";
import {
  canReplaceInstanceDisclaimer,
  hideInstanceDisclaimer,
  resolveInstanceDisclaimerHost,
} from "../figma/instanceDisclaimer";
import type { BannerFrame, ResizableNode } from "../figma/nodeGuards";
import {
  PLUGIN_DATA_AREA_FRAME_DEPTH_KEY,
  PLUGIN_DATA_AREA_HOST_PROPERTY_KEY,
  PLUGIN_DATA_NAMESPACE,
} from "../figma/pluginData";
import {
  getAbsoluteBounds,
  getRelativeBoundsFromAbsolute,
} from "../figma/traversal";

/** Parent hops from `node` up to `ancestor` (0 when they are the same node). */
function countHops(node: BaseNode, ancestor: BaseNode): number {
  let hops = 0;
  let current: BaseNode | null = node;

  while (current && current !== ancestor) {
    hops += 1;
    current = current.parent;
  }

  return hops;
}

/**
 * Replace a disclaimer built into a component instance (which cannot be
 * regenerated in place) with a plugin overlay: the chosen type's best-fitting
 * SVG variant, placed right above the instance with the built-in layer's x,
 * width and bottom edge, sized to `targetPercent` of `bannerFrame`, styled
 * like the built-in layer. The built-in layer is switched off last, so any
 * failure leaves the card exactly as it was.
 */
export function replaceInstanceDisclaimer(params: {
  node: ResizableNode;
  bannerFrame: BannerFrame;
  targetPercent: number;
  assetGroupKey: string;
  presetKey: string;
}): ResizeOutcome<ResizableNode> {
  const { node, bannerFrame, targetPercent, assetGroupKey, presetKey } = params;
  const host = canReplaceInstanceDisclaimer(node, bannerFrame)
    ? resolveInstanceDisclaimerHost(node)
    : null;

  if (!host) {
    throw new Error(getCopy("plugin.errors.instanceOverride"));
  }

  const { hostInstance, insertParent } = host;
  const sourceBounds = getRelativeBoundsFromAbsolute(
    getAbsoluteBounds(node),
    insertParent
  );
  const frame = calcReplacementOverlayFrame(
    bannerFrame.width,
    bannerFrame.height,
    targetPercent,
    sourceBounds
  );
  const variant = pickBestAssetVariant(assetGroupKey, frame.width, frame.height);
  const areaFrameDepth = countHops(insertParent, bannerFrame) + 1;
  const areaWidthBefore = bannerFrame.width;
  const areaHeightBefore = bannerFrame.height;
  const overlay = createDisclaimerNode(assetGroupKey, variant, presetKey);
  let hostProperty: string | null = null;

  try {
    placeDisclaimerOverlay({
      parent: insertParent,
      node: overlay,
      frame,
      insertIndex: insertParent.children.indexOf(hostInstance) + 1,
    });
    copyDisclaimerAppearance(node, overlay);
    overlay.setSharedPluginData(
      PLUGIN_DATA_NAMESPACE,
      PLUGIN_DATA_AREA_FRAME_DEPTH_KEY,
      String(areaFrameDepth)
    );
    // Last step: once the built-in layer is off, nothing may fail and roll
    // the overlay back (that would leave the card without a disclaimer).
    hostProperty = hideInstanceDisclaimer(node);
  } catch {
    if (!overlay.removed) {
      overlay.remove();
    }
    throw new Error(getCopy("plugin.errors.instanceDisclaimerReplaceFailed"));
  }

  if (hostProperty) {
    try {
      overlay.setSharedPluginData(
        PLUGIN_DATA_NAMESPACE,
        PLUGIN_DATA_AREA_HOST_PROPERTY_KEY,
        hostProperty
      );
    } catch {
      // Without it the overlay is still matched to its host by position.
    }
  }

  // Switching an in-flow built-in off can shrink a hug-sized card; re-fit the
  // overlay once so it still hits the target share, keeping its bottom edge.
  if (
    bannerFrame.width !== areaWidthBefore ||
    bannerFrame.height !== areaHeightBefore
  ) {
    try {
      const bottom = overlay.y + overlay.height;
      const corrected = calcHeightForTargetArea(
        overlay.width,
        bannerFrame.width,
        bannerFrame.height,
        targetPercent
      );
      resizeSvgNodeToFrame(overlay, corrected.newWidth, corrected.newHeight);
      overlay.y = bottom - corrected.newHeight;
    } catch {
      // Best effort: the overlay is in place; the reported percent tells the truth.
    }
  }

  return {
    node: overlay,
    actualPercent: calcActualPercent(
      overlay.width * overlay.height,
      bannerFrame.width,
      bannerFrame.height
    ),
  };
}
