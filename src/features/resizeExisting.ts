import { calcActualPercent, calcHeightForTargetArea } from "../core/geometry";
import { getCopy } from "../core/copy";
import { pickBestAssetVariant } from "../core/presets";
import type { ResizeOutcome } from "../core/types";
import { ASSET_GROUP_KEYS } from "../core/presets";
import {
  hasComponentPropertyBindings,
  isPluginGeneratedDisclaimer,
  PLUGIN_DATA_ASSET_KEY,
  PLUGIN_DATA_NAMESPACE,
} from "../figma/disclaimerDetection";
import {
  markDisclaimerNode,
  replaceGeneratedDisclaimerNode,
} from "../figma/disclaimerMutation";
import { resizeSvgNodeToFrame } from "../figma/disclaimerSvg";
import { setLayoutSizingFixed } from "../figma/layout";
import { isInsideInstance } from "../figma/nodeGuards";
import type { BannerFrame, ResizableNode } from "../figma/nodeGuards";
import { replaceInstanceDisclaimer } from "./replaceInstanceDisclaimer";

const MAX_AUTO_LAYOUT_CORRECTIONS = 8;

function resizeNode(
  node: ResizableNode,
  newWidth: number,
  newHeight: number
): void {
  if (node.type === "TEXT") {
    if (typeof node.resizeWithoutConstraints !== "function") {
      throw new Error(getCopy("plugin.errors.textDisclaimerChangeFailed"));
    }
    node.resizeWithoutConstraints(newWidth, newHeight);
    return;
  }

  resizeSvgNodeToFrame(node, newWidth, newHeight);
}

export function resizeExistingDisclaimer(params: {
  node: ResizableNode;
  bannerFrame: BannerFrame;
  targetPercent: number;
  assetGroupKey: string;
  presetKey: string;
}): ResizeOutcome<ResizableNode> {
  const { node, bannerFrame, targetPercent, assetGroupKey, presetKey } = params;

  // A disclaimer built into a component instance is never edited in place
  // (not even unlocked/re-laid out): it is switched off and replaced by a
  // plugin overlay, or refused with the instance message when that is not
  // possible. Its own lock comes from the library and cannot be lifted here.
  if (isInsideInstance(node)) {
    return replaceInstanceDisclaimer({
      node,
      bannerFrame,
      targetPercent,
      assetGroupKey,
      presetKey,
    });
  }

  if (node.locked) {
    throw new Error(getCopy("plugin.errors.layerLocked"));
  }

  // A disclaimer bound to a component property (e.g. inside the main
  // component) cannot be regenerated, so its artwork cannot change type here;
  // re-marking it would leave the old text labelled as another type.
  if (node.type !== "TEXT" && hasComponentPropertyBindings(node)) {
    const storedAssetKey = node.getSharedPluginData(
      PLUGIN_DATA_NAMESPACE,
      PLUGIN_DATA_ASSET_KEY
    );
    if (
      ASSET_GROUP_KEYS.includes(storedAssetKey) &&
      storedAssetKey !== assetGroupKey
    ) {
      throw new Error(getCopy("plugin.errors.boundDisclaimerTypeChange"));
    }
  }

  const shouldRefreshGeneratedSvg =
    node.type !== "TEXT" && isPluginGeneratedDisclaimer(node, assetGroupKey);

  if (node.type === "TEXT") {
    const textNode = node as TextNode;
    if (textNode.textAutoResize !== "NONE") {
      textNode.textAutoResize = "NONE";
    }
  }

  setLayoutSizingFixed(node, "height");

  const { newWidth, newHeight } = calcHeightForTargetArea(
    node.width,
    bannerFrame.width,
    bannerFrame.height,
    targetPercent
  );

  const resizedNode = shouldRefreshGeneratedSvg
    ? replaceGeneratedDisclaimerNode({
        node,
        assetGroupKey,
        variant: pickBestAssetVariant(assetGroupKey, newWidth, newHeight),
        presetKey,
        newWidth,
        newHeight,
      })
    : node;

  if (!shouldRefreshGeneratedSvg) {
    resizeNode(node, newWidth, newHeight);
    markDisclaimerNode(node, assetGroupKey, presetKey);
  }

  for (let attempt = 0; attempt < MAX_AUTO_LAYOUT_CORRECTIONS; attempt += 1) {
    const actualPercent = calcActualPercent(
      resizedNode.width * resizedNode.height,
      bannerFrame.width,
      bannerFrame.height
    );
    if (actualPercent === targetPercent) {
      break;
    }

    const corrected = calcHeightForTargetArea(
      resizedNode.width,
      bannerFrame.width,
      bannerFrame.height,
      targetPercent
    );
    resizeNode(resizedNode, corrected.newWidth, corrected.newHeight);
  }

  return {
    node: resizedNode,
    actualPercent: calcActualPercent(
      resizedNode.width * resizedNode.height,
      bannerFrame.width,
      bannerFrame.height
    ),
  };
}
