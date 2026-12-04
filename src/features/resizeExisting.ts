import { calcActualPercent, calcHeightForTargetArea } from "../core/geometry";
import { formatCopy, getCopy } from "../core/copy";
import { pickBestAssetVariant } from "../core/presets";
import type { ResizeOutcome } from "../core/types";
import { ASSET_GROUP_KEYS, DISCLAIMER_PRESETS } from "../core/presets";
import {
  hasComponentPropertyBindings,
  inferDisclaimerAssetKey,
  isPluginGeneratedDisclaimer,
  PLUGIN_DATA_ASSET_KEY,
  PLUGIN_DATA_NAMESPACE,
} from "../figma/disclaimerDetection";
import {
  markDisclaimerNode,
  replaceGeneratedDisclaimerNode,
} from "../figma/disclaimerMutation";
import { isFlatArtwork, resizeSvgNodeToFrame } from "../figma/disclaimerSvg";
import { setLayoutSizingFixed } from "../figma/layout";
import { isInsideInstance } from "../figma/nodeGuards";
import type { BannerFrame, ResizableNode } from "../figma/nodeGuards";
import { fitToTargetShare } from "./fitToTarget";
import { replaceInstanceDisclaimer } from "./replaceInstanceDisclaimer";

/**
 * Resize a disclaimer layer. Plugin SVGs and pure vector artwork are deformed
 * (children scale with the frame); a designer's own layer (live text in a
 * frame, a raster image, an instance) is resized as is, keeping its
 * children's constraints and clipping untouched.
 */
export function resizeDisclaimerLayer(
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

  if (isPluginGeneratedDisclaimer(node) || isFlatArtwork(node)) {
    resizeSvgNodeToFrame(node, newWidth, newHeight);
    return;
  }

  if (typeof node.resize !== "function") {
    throw new Error(getCopy("plugin.errors.disclaimerChangeFailed"));
  }
  node.resize(newWidth, newHeight);
}

function presetLabelForAsset(assetGroupKey: string): string {
  const preset = Object.values(DISCLAIMER_PRESETS).find(
    (candidate) => candidate.assetKey === assetGroupKey
  );
  return preset ? preset.label : assetGroupKey;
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

  const shouldRefreshGeneratedSvg =
    node.type !== "TEXT" && isPluginGeneratedDisclaimer(node);

  // Only a plugin SVG can change its artwork (it is regenerated). Any other
  // disclaimer keeps its own text, so it must not be labelled with a type its
  // wording contradicts (live text «Не является лекарством» as «Медицина»).
  // Without readable wording (an image, outlined text) the designer decides.
  if (!shouldRefreshGeneratedSvg) {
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

    const impliedAssetKey = inferDisclaimerAssetKey(node);
    if (impliedAssetKey && impliedAssetKey !== assetGroupKey) {
      throw new Error(
        formatCopy("plugin.errors.disclaimerTextTypeMismatch", {
          presetLabel: presetLabelForAsset(impliedAssetKey),
        })
      );
    }
  }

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
    resizeDisclaimerLayer(node, newWidth, newHeight);
    markDisclaimerNode(node, assetGroupKey, presetKey);
  }

  // A hug-sized banner changes with its disclaimer: keep fitting until the
  // share settles on the target.
  fitToTargetShare({
    node: resizedNode,
    bannerFrame,
    targetPercent,
    resize: resizeDisclaimerLayer,
  });

  return {
    node: resizedNode,
    actualPercent: calcActualPercent(
      resizedNode.width * resizedNode.height,
      bannerFrame.width,
      bannerFrame.height
    ),
  };
}
