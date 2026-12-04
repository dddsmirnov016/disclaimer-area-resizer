import type { AddTarget } from "../core/types";
import { formatCopy, getCopy } from "../core/copy";
import { getPrimaryPresetEntriesByAsset } from "../core/presets";
import { removeKnownDisclaimers } from "../figma/disclaimerMutation";
import { setAbsolutePositioningIfParentHasAutoLayout } from "../figma/layout";
import { resolveDisclaimerAreaBannerFrame } from "../figma/disclaimerDetection";
import { canInsertChildren, type BannerFrame } from "../figma/nodeGuards";
import { addDisclaimerToBody, addDisclaimerToImage } from "./addMissing";
import { fitToTargetShare, isOnTarget } from "./fitToTarget";
import { resizeDisclaimerLayer } from "./resizeExisting";

export const DUPLICATE_VARIANT_GAP = 32;

export function cloneBannerFrame(bannerFrame: BannerFrame): BannerFrame {
  return bannerFrame.clone();
}

export function createAllDisclaimerVariants(params: {
  bannerFrame: BannerFrame;
  addTarget: AddTarget;
}): { nodes: BannerFrame[]; count: number; offTargetCount: number } {
  const { bannerFrame, addTarget } = params;
  const parent = bannerFrame.parent;

  if (!canInsertChildren(parent)) {
    throw new Error(getCopy("plugin.errors.bannerNotDuplicatable"));
  }

  const entries = getPrimaryPresetEntriesByAsset();

  if (entries.length === 0) {
    throw new Error(getCopy("plugin.errors.noVariantsToCreate"));
  }

  const createdNodes: BannerFrame[] = [];
  let offTargetCount = 0;

  try {
    entries.forEach((entry, index) => {
      const duplicate = cloneBannerFrame(bannerFrame);
      createdNodes.push(duplicate);

      if (duplicate.parent !== parent) {
        parent.appendChild(duplicate);
      }

      duplicate.name = `${bannerFrame.name} — ${entry.asset.label}`;
      setAbsolutePositioningIfParentHasAutoLayout(duplicate, parent);
      duplicate.x =
        bannerFrame.x +
        (bannerFrame.width + DUPLICATE_VARIANT_GAP) * (index + 1);
      duplicate.y = bannerFrame.y;
      removeKnownDisclaimers(duplicate);

      const targetPercent = entry.preset.percent;
      if (targetPercent === null) {
        throw new Error(
          formatCopy("plugin.errors.presetPercentMissing", {
            presetLabel: entry.preset.label,
          })
        );
      }

      const added =
        addTarget === "image"
          ? addDisclaimerToImage({
              bannerFrame: duplicate,
              assetGroupKey: entry.asset.key,
              presetKey: entry.presetKey,
              targetPercent,
            })
          : addDisclaimerToBody({
              bannerFrame: duplicate,
              assetGroupKey: entry.asset.key,
              presetKey: entry.presetKey,
              targetPercent,
            });

      // Measure each variant like the panel does and fit it against the final
      // size (a hug-height duplicate grows with its disclaimer).
      const actualPercent = fitToTargetShare({
        node: added.node,
        bannerFrame: resolveDisclaimerAreaBannerFrame(added.node, duplicate),
        targetPercent,
        resize: resizeDisclaimerLayer,
      });
      if (!isOnTarget(actualPercent, targetPercent)) {
        offTargetCount += 1;
      }
    });
  } catch (err) {
    for (const node of createdNodes) {
      node.remove();
    }
    throw err;
  }

  return { nodes: createdNodes, count: createdNodes.length, offTargetCount };
}
