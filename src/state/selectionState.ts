import { round2 } from "../core/geometry";
import { formatCopy, getCopy } from "../core/copy";
import { DISCLAIMER_PRESETS, detectPresetKeyForDisclaimer } from "../core/presets";
import {
  findBannerFrame,
  isTopLevelFrame,
  nodeHasAutoLayout,
} from "../figma/bannerDetection";
import {
  bannerHasDisclaimerCandidates,
  buildBannerDisclaimerIndex,
  countBannerLikeChildren,
  findDetectedDisclaimer,
  hasHeuristicDisclaimerName,
  isCreativePickedOnBoard,
  predictAddMissingAreaFrame,
  hasOnlyHiddenPluginDisclaimers,
  looksLikeDisclaimerLayer,
  isKnownDisclaimerNode,
  findContainingDisclaimerForSelection,
  findDetectedDisclaimerForBannerSelection,
  isProbableBannerSelectionFrame,
  resolveDisclaimerAreaBannerFrame,
  PLUGIN_DATA_ASSET_KEY,
  PLUGIN_DATA_NAMESPACE,
  PLUGIN_DATA_PRESET_KEY,
  type BannerDisclaimerIndex,
} from "../figma/disclaimerDetection";
import {
  canReplaceInstanceDisclaimer,
  findReplacementOverlayForInstance,
} from "../figma/instanceDisclaimer";
import {
  findOutermostInstanceAncestor,
  isAttached,
  isFrameLike,
  isInsideInstance,
  isNodeReadable,
  isResizable,
  isVisibleOnPage,
} from "../figma/nodeGuards";
import type { BannerFrame, ResizableNode } from "../figma/nodeGuards";
import type { PluginState } from "../ui/messages";

export const BANNER_DISCLAIMER_DETECTION_ERROR = getCopy(
  "plugin.errors.bannerDisclaimerDetection"
);

function buildDetectionInfoState(): PluginState {
  return {
    type: "invalid",
    error: BANNER_DISCLAIMER_DETECTION_ERROR,
    feedbackTone: "info",
    presets: DISCLAIMER_PRESETS,
  };
}

function buildInstanceOverrideState(): PluginState {
  return {
    type: "invalid",
    error: getCopy("plugin.errors.instanceOverride"),
    presets: DISCLAIMER_PRESETS,
  };
}

function buildHiddenLayerState(): PluginState {
  return {
    type: "invalid",
    error: getCopy("plugin.errors.hiddenLayer"),
    presets: DISCLAIMER_PRESETS,
  };
}

function buildAddMissingState(bannerFrame: BannerFrame): PluginState {
  // Adding a node inside a component instance always fails in Figma; refuse
  // upfront with a clear message instead of a raw override error on apply.
  if (bannerFrame.type === "INSTANCE" || isInsideInstance(bannerFrame)) {
    // The instance's built-in disclaimer was already replaced by an overlay
    // next to it: point there instead of suggesting to detach the instance.
    const instance =
      findOutermostInstanceAncestor(bannerFrame) ||
      (bannerFrame.type === "INSTANCE" ? bannerFrame : null);
    if (instance && findReplacementOverlayForInstance(instance)) {
      return {
        type: "invalid",
        error: getCopy("plugin.errors.instanceDisclaimerReplaced"),
        feedbackTone: "info",
        presets: DISCLAIMER_PRESETS,
      };
    }
    return buildInstanceOverrideState();
  }

  // Name the frame the new disclaimer will actually be measured against
  // (e.g. the whole card around a selected image block).
  const basis = predictAddMissingAreaFrame(bannerFrame);

  return {
    type: "ready",
    info: {
      mode: "add-missing",
      disclaimerName: null,
      disclaimerWidth: null,
      disclaimerHeight: null,
      bannerName: basis.name,
      bannerWidth: round2(basis.width),
      bannerHeight: round2(basis.height),
      currentPercent: null,
      detectedPresetKey: null,
      isText: false,
      hasAutoLayout: nodeHasAutoLayout(bannerFrame),
      replacesInstanceDisclaimer: false,
      detectionSource: null,
    },
    presets: DISCLAIMER_PRESETS,
  };
}

/**
 * For a frame the user selected as a banner, decide between offering to add a
 * disclaimer (none present) and asking to pick one manually (present but
 * ambiguous / not auto-resolvable).
 */
function buildBannerWithoutResolvedDisclaimerState(
  bannerFrame: BannerFrame,
  index: BannerDisclaimerIndex
): PluginState {
  // A holder/board with several banners: one disclaimer for all of them would
  // be sized against the holder and land on one banner only.
  if (countBannerLikeChildren(bannerFrame) >= 2) {
    return {
      type: "invalid",
      error: getCopy("plugin.errors.selectOneBanner"),
      feedbackTone: "info",
      presets: DISCLAIMER_PRESETS,
    };
  }

  // Only switched-off disclaimers: neither add a second one on top nor guess
  // another layer — ask the designer to switch the right one on.
  if (hasOnlyHiddenPluginDisclaimers(index)) {
    return {
      type: "invalid",
      error: getCopy("plugin.errors.onlyHiddenDisclaimers"),
      feedbackTone: "info",
      presets: DISCLAIMER_PRESETS,
    };
  }

  return bannerHasDisclaimerCandidates(bannerFrame, index)
    ? buildDetectionInfoState()
    : buildAddMissingState(bannerFrame);
}

/**
 * How the disclaimer was found: marked by the plugin (its data or one of its
 * own layer names), matched only by a disclaimer-like layer name, or picked
 * by hand.
 */
function detectionSourceOf(
  node: SceneNode
): "plugin" | "name" | "manual" {
  if (
    node.getSharedPluginData(PLUGIN_DATA_NAMESPACE, PLUGIN_DATA_ASSET_KEY) ||
    node.name.startsWith("Дисклеймер — ") ||
    node.name.startsWith("Disclaimer — ")
  ) {
    return "plugin";
  }
  return hasHeuristicDisclaimerName(node) || isKnownDisclaimerNode(node)
    ? "name"
    : "manual";
}

function buildResizeState(
  disclaimerNode: ResizableNode,
  bannerFrame: BannerFrame
): PluginState {
  // Instance internals cannot be resized in place. A plugin-made SVG built
  // into a component is replaced by an overlay on apply; anything else (or a
  // layer the component already switched off) is explained before the click.
  let replacesInstanceDisclaimer = false;
  if (isInsideInstance(disclaimerNode)) {
    if (
      !isVisibleOnPage(disclaimerNode) &&
      disclaimerNode.type !== "TEXT" &&
      isKnownDisclaimerNode(disclaimerNode)
    ) {
      return buildHiddenLayerState();
    }
    if (!canReplaceInstanceDisclaimer(disclaimerNode, bannerFrame)) {
      return buildInstanceOverrideState();
    }
    replacesInstanceDisclaimer = true;
  }

  const disclaimerArea = disclaimerNode.width * disclaimerNode.height;
  const bannerArea = bannerFrame.width * bannerFrame.height;
  const currentPercent = round2((disclaimerArea / bannerArea) * 100);

  const detectedPresetKey = detectPresetKeyForDisclaimer({
    storedPresetKey: disclaimerNode.getSharedPluginData(
      PLUGIN_DATA_NAMESPACE,
      PLUGIN_DATA_PRESET_KEY
    ),
    storedAssetKey: disclaimerNode.getSharedPluginData(
      PLUGIN_DATA_NAMESPACE,
      PLUGIN_DATA_ASSET_KEY
    ),
    nodeName: disclaimerNode.name,
    currentPercent,
  });

  return {
    type: "ready",
    info: {
      mode: "resize-existing",
      disclaimerName: disclaimerNode.name,
      disclaimerWidth: round2(disclaimerNode.width),
      disclaimerHeight: round2(disclaimerNode.height),
      bannerName: bannerFrame.name,
      bannerWidth: round2(bannerFrame.width),
      bannerHeight: round2(bannerFrame.height),
      currentPercent,
      detectedPresetKey,
      isText: disclaimerNode.type === "TEXT",
      hasAutoLayout: nodeHasAutoLayout(disclaimerNode),
      replacesInstanceDisclaimer,
      detectionSource: detectionSourceOf(disclaimerNode),
    },
    presets: DISCLAIMER_PRESETS,
  };
}

function readSelectionId(node: SceneNode): string | null {
  try {
    return node.id;
  } catch {
    return null;
  }
}

export function buildState(selection: readonly SceneNode[]): PluginState {
  const state = buildStateForSelection(selection);
  state.selectionId = selection.length === 1 ? readSelectionId(selection[0]) : null;
  return state;
}

function buildStateForSelection(
  selection: readonly SceneNode[]
): PluginState {
  if (selection.length !== 1) {
    return {
      type: selection.length === 0 ? "no-selection" : "invalid",
      error:
        selection.length === 0
          ? getCopy("plugin.errors.selectOneLayer")
          : getCopy("plugin.errors.selectOnlyOneLayer"),
      presets: DISCLAIMER_PRESETS,
    };
  }

  const sceneNode = selection[0];

  // A layer hidden inside a component instance cannot be inspected at all
  // (Figma throws on any property access while invisible instance children
  // are skipped), so classify it before touching its properties.
  if (!isNodeReadable(sceneNode)) {
    return buildHiddenLayerState();
  }

  // A stale selection can reference a node the user already deleted.
  if (!isAttached(sceneNode)) {
    return {
      type: "invalid",
      error: getCopy("plugin.errors.selectionChanged"),
      presets: DISCLAIMER_PRESETS,
    };
  }

  // Hidden layers (or layers under a hidden parent, e.g. a glyph of a
  // switched-off disclaimer type) are never resized.
  if (!isVisibleOnPage(sceneNode)) {
    return buildHiddenLayerState();
  }

  if (isTopLevelFrame(sceneNode)) {
    if (sceneNode.locked) {
      return {
        type: "invalid",
        error: getCopy("plugin.errors.bannerLocked"),
        presets: DISCLAIMER_PRESETS,
      };
    }

    if (sceneNode.width <= 0 || sceneNode.height <= 0) {
      return {
        type: "invalid",
        error: formatCopy("plugin.errors.bannerSizeZero", {
          width: sceneNode.width,
          height: sceneNode.height,
        }),
        presets: DISCLAIMER_PRESETS,
      };
    }

    const selectionIndex = buildBannerDisclaimerIndex(sceneNode);
    const detectedDisclaimer = findDetectedDisclaimerForBannerSelection(
      sceneNode,
      null,
      selectionIndex
    );

    if (!detectedDisclaimer) {
      return buildBannerWithoutResolvedDisclaimerState(sceneNode, selectionIndex);
    }

    return buildResizeState(
      detectedDisclaimer,
      resolveDisclaimerAreaBannerFrame(
        detectedDisclaimer,
        sceneNode,
        selectionIndex
      )
    );
  }

  if (!isResizable(sceneNode)) {
    return {
      type: "invalid",
      error: getCopy("plugin.errors.layerNotResizable"),
      presets: DISCLAIMER_PRESETS,
    };
  }

  if (sceneNode.locked) {
    return {
      type: "invalid",
      error: getCopy("plugin.errors.layerLocked"),
      presets: DISCLAIMER_PRESETS,
    };
  }

  if (sceneNode.width <= 0 || sceneNode.height <= 0) {
    return {
      type: "invalid",
      error: formatCopy("plugin.errors.disclaimerSizeZero", {
        width: sceneNode.width,
        height: sceneNode.height,
      }),
      presets: DISCLAIMER_PRESETS,
    };
  }

  const containingBannerFrame = isFrameLike(sceneNode)
    ? findBannerFrame(sceneNode)
    : null;

  if (isFrameLike(sceneNode)) {
    const selectionIndex = buildBannerDisclaimerIndex(sceneNode);
    const detectedDisclaimer = findDetectedDisclaimerForBannerSelection(
      sceneNode,
      containingBannerFrame,
      selectionIndex
    );

    if (detectedDisclaimer) {
      const fallbackBannerFrame = containingBannerFrame || sceneNode;
      const bannerFrame = resolveDisclaimerAreaBannerFrame(
        detectedDisclaimer,
        fallbackBannerFrame,
        selectionIndex
      );
      if (bannerFrame.width <= 0 || bannerFrame.height <= 0) {
        return {
          type: "invalid",
          error: formatCopy("plugin.errors.bannerSizeZero", {
            width: bannerFrame.width,
            height: bannerFrame.height,
          }),
          presets: DISCLAIMER_PRESETS,
        };
      }
      return buildResizeState(detectedDisclaimer, bannerFrame);
    }

    if (
      isProbableBannerSelectionFrame(
        sceneNode,
        containingBannerFrame,
        selectionIndex
      )
    ) {
      return buildBannerWithoutResolvedDisclaimerState(sceneNode, selectionIndex);
    }

    // A whole creative picked on a board (a size in its name, or its own
    // background with headline/body/button) is a banner, even when it is
    // small against the board: resize its disclaimer or offer to add one —
    // never resize the creative itself as a disclaimer.
    if (isCreativePickedOnBoard(sceneNode)) {
      const inner = findDetectedDisclaimer(sceneNode, selectionIndex);
      if (inner) {
        return buildResizeState(
          inner,
          resolveDisclaimerAreaBannerFrame(
            inner,
            containingBannerFrame || sceneNode,
            selectionIndex
          )
        );
      }
      return buildBannerWithoutResolvedDisclaimerState(sceneNode, selectionIndex);
    }
  }

  const fallbackBannerFrame =
    containingBannerFrame || findBannerFrame(sceneNode);
  const fallbackIndex = fallbackBannerFrame
    ? buildBannerDisclaimerIndex(fallbackBannerFrame)
    : null;

  if (fallbackBannerFrame && fallbackIndex) {
    const containingDisclaimer = findContainingDisclaimerForSelection(
      sceneNode,
      fallbackBannerFrame,
      fallbackIndex
    );

    if (containingDisclaimer) {
      return buildResizeState(
        containingDisclaimer,
        resolveDisclaimerAreaBannerFrame(
          containingDisclaimer,
          fallbackBannerFrame,
          fallbackIndex
        )
      );
    }
  }

  if (!fallbackBannerFrame) {
    return {
      type: "invalid",
      error: getCopy("plugin.errors.selectDisclaimerOrBanner"),
      presets: DISCLAIMER_PRESETS,
    };
  }

  const bannerFrame = resolveDisclaimerAreaBannerFrame(
    sceneNode,
    fallbackBannerFrame,
    fallbackIndex || undefined
  );

  if (bannerFrame.width <= 0 || bannerFrame.height <= 0) {
    return {
      type: "invalid",
      error: formatCopy("plugin.errors.bannerSizeZero", {
        width: bannerFrame.width,
        height: bannerFrame.height,
      }),
      presets: DISCLAIMER_PRESETS,
    };
  }

  // A hand-picked layer the plugin does not recognize must at least look like
  // a disclaimer: never a photo, logo or a whole nested banner.
  if (!looksLikeDisclaimerLayer(sceneNode, bannerFrame)) {
    return {
      type: "invalid",
      error: getCopy("plugin.errors.notADisclaimer"),
      presets: DISCLAIMER_PRESETS,
    };
  }

  return buildResizeState(sceneNode, bannerFrame);
}
