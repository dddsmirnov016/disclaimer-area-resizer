import { linkTree, makeFakeNode } from "./fakeFigma.mjs";

// Mirrors the "Product Snippet Old" cards from the Figma file (page
// «Чистовик»): a card frame with an image block whose library `Meta` instance
// carries one built-in, plugin-made SVG disclaimer per type. Only one of them
// is visible; boolean component properties toggle them.

export const NS = "disclaimerAreaResizer";

export const ASSETS = {
  medicine:
    "Есть противопоказания. Посоветуйтесь с врачом . Возможен вред здоровью и бесплодие.",
  bad: "Не является лекарством",
  credit:
    "Изучите все условия кредита (займа) на сайте в соответствующем разделе. Оценивайте свои финансовые возможности и риски",
  bankruptcy:
    "Банкротство влечёт негативные последствия, в том числе ограничения на получение кредита и повторное банкротство в течение пяти лет",
};

export const PRESETS = {
  medicine: "medicine_video_7",
  bad: "bad_static_10",
  credit: "finance_credit_5",
  bankruptcy: "finance_custom_10",
};

export const PROPERTY_KEYS = {
  medicine: `Show Дисклеймер — ${ASSETS.medicine}#2106:33`,
  bad: `${ASSETS.bad}#2106:0`,
  credit: ` ${ASSETS.credit}#2106:22`,
  bankruptcy: `${ASSETS.bankruptcy}#2106:44`,
};

/** Bound-variable background used by the library disclaimer frames. */
export const BUILT_IN_FILLS = [
  {
    type: "SOLID",
    visible: true,
    opacity: 0.4,
    blendMode: "NORMAL",
    color: { r: 0, g: 0, b: 0 },
    boundVariables: { color: { type: "VARIABLE_ALIAS", id: "VariableID:1:2" } },
  },
];

/** Light glyph paint (#F2F2F2) shown at 50 % layer opacity. */
export const BUILT_IN_GLYPH_FILLS = [
  {
    type: "SOLID",
    visible: true,
    opacity: 1,
    blendMode: "NORMAL",
    color: { r: 0.949, g: 0.949, b: 0.949 },
  },
];
export const BUILT_IN_GLYPH_OPACITY = 0.5;

const CARD_WIDTH = 175.5;
const CARD_HEIGHT = 287.5;

function builtInDisclaimer(type, visible, detached) {
  const glyphs = [0, 1, 2].map((i) =>
    makeFakeNode({
      id: `I2087:72336;glyph-${type}-${i}`,
      name: "Vector",
      type: "VECTOR",
      width: 4,
      height: 7,
      x: 8 + i * 6,
      y: 4,
      opacity: BUILT_IN_GLYPH_OPACITY,
      fills: BUILT_IN_GLYPH_FILLS.map((paint) => ({ ...paint })),
      constraints: { horizontal: "SCALE", vertical: "SCALE" },
    })
  );

  return makeFakeNode({
    id: `I2087:72336;builtin-${type}`,
    name: `Дисклеймер — ${ASSETS[type]}`,
    type: "FRAME",
    width: visible ? 167.5 : 199,
    height: 42,
    x: 0,
    y: visible ? 125.5 : 238,
    visible,
    layoutSizingHorizontal: visible ? "FILL" : "FIXED",
    layoutSizingVertical: "FIXED",
    layoutPositioning: "AUTO",
    clipsContent: true,
    cornerRadius: 0,
    fills: BUILT_IN_FILLS.map((paint) => ({ ...paint })),
    componentPropertyReferences: detached ? null : { visible: PROPERTY_KEYS[type] },
    pluginData: {
      [`${NS}:assetKey`]: ASSETS[type],
      [`${NS}:presetKey`]: PRESETS[type],
    },
    children: glyphs,
  });
}

function text(name, width, height, x, y) {
  return makeFakeNode({ name, type: "TEXT", width, height, x, y });
}

/**
 * Build one snippet card. `visibleType` picks which built-in disclaimer the
 * instance shows. With `cardIsInstance`, the whole card is a component
 * instance (nothing outside instances can host an overlay). With
 * `metaDetached`, the `Meta` instance was detached: it is a plain frame whose
 * four disclaimers (three hidden) keep the plugin data but no property links.
 */
export function productSnippetWithInstanceDisclaimer(options = {}) {
  const visibleType = options.visibleType ?? "medicine";
  const detached = Boolean(options.metaDetached);
  const builtIns = {
    bankruptcy: builtInDisclaimer("bankruptcy", visibleType === "bankruptcy", detached),
    medicine: builtInDisclaimer("medicine", visibleType === "medicine", detached),
    credit: builtInDisclaimer("credit", visibleType === "credit", detached),
    bad: builtInDisclaimer("bad", visibleType === "bad", detached),
  };

  const componentProperties = {
    [`${ASSETS.medicine}#2106:11`]: { type: "BOOLEAN", value: true },
    State: { type: "VARIANT", value: "ADS · Disclaimer" },
  };
  for (const type of Object.keys(PROPERTY_KEYS)) {
    componentProperties[PROPERTY_KEYS[type]] = {
      type: "BOOLEAN",
      value: type === visibleType,
    };
  }

  const meta = makeFakeNode({
    id: "2087:72336",
    name: "Meta",
    type: detached ? "FRAME" : "INSTANCE",
    width: 167.5,
    height: 167.5,
    x: 4,
    y: 4,
    layoutMode: "VERTICAL",
    layoutPositioning: "ABSOLUTE",
    fills: [{ type: "SOLID", visible: true, opacity: 0, color: { r: 0, g: 0, b: 0 } }],
    componentProperties,
    children: [
      builtIns.bankruptcy,
      builtIns.medicine,
      builtIns.credit,
      builtIns.bad,
    ],
  });

  const img = makeFakeNode({
    id: "2087:72333",
    name: "Img",
    type: "RECTANGLE",
    width: 167.5,
    height: 167.5,
    layoutPositioning: "ABSOLUTE",
    fills: [{ type: "IMAGE" }],
  });
  const thumb = makeFakeNode({
    id: "2087:72328",
    name: "Thumb",
    type: "FRAME",
    width: 167.5,
    height: 167.5,
    x: 4,
    y: 4,
    layoutMode: "VERTICAL",
    fills: [{ type: "SOLID", color: { r: 1, g: 1, b: 1 } }],
    children: [img],
  });
  const top = makeFakeNode({
    id: "2087:72327",
    name: "Top",
    type: "FRAME",
    width: CARD_WIDTH,
    height: 171.5,
    layoutMode: "HORIZONTAL",
    paddingTop: 4,
    paddingLeft: 4,
    paddingRight: 4,
    children: [thumb],
  });
  const wrapper = makeFakeNode({
    id: "2087:72326",
    name: "Дисклеймер",
    type: "FRAME",
    width: CARD_WIDTH,
    height: 171.5,
    layoutMode: "HORIZONTAL",
    layoutSizingHorizontal: "HUG",
    layoutSizingVertical: "HUG",
    fills: [],
    children: [top, meta],
  });

  const title = text("Мультиварка текст трнкейтится после второй", 151.5, 36, 0, 0);
  const price = text("100 000 ₽", 63, 20, 0, 38);
  const store = text("Store", 151.5, 18, 0, 60);
  const info = makeFakeNode({
    name: "Info",
    type: "FRAME",
    width: 151.5,
    height: 78,
    x: 12,
    y: 8,
    layoutMode: "VERTICAL",
    children: [title, price, store],
  });
  const bottom = makeFakeNode({
    id: "2087:72337",
    name: "Bottom",
    type: "FRAME",
    width: CARD_WIDTH,
    height: 116,
    x: 0,
    y: 171.5,
    layoutMode: "VERTICAL",
    children: [info],
  });

  const card = makeFakeNode({
    id: "2087:72325",
    name: "Product Snippet Old",
    type: options.cardIsInstance ? "INSTANCE" : "FRAME",
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    x: 264,
    y: 107,
    layoutMode: "VERTICAL",
    fills: [{ type: "SOLID", color: { r: 1, g: 1, b: 1 } }],
    componentProperties: {},
    children: [wrapper, bottom],
  });
  const section = makeFakeNode({
    id: "365:234304",
    name: ":::",
    type: "SECTION",
    width: 4125,
    height: 2760,
    x: 3000,
    y: 600,
    children: [card],
  });
  const page = makeFakeNode({
    name: "Чистовик",
    type: "PAGE",
    x: undefined,
    y: undefined,
    children: [section],
  });
  linkTree(page);

  return {
    page,
    section,
    card,
    wrapper,
    top,
    thumb,
    img,
    meta,
    builtIns,
    builtIn: builtIns[visibleType],
    glyph: builtIns[visibleType]._children[0],
    bottom,
    texts: [title, price, store],
  };
}

/** Area of `node` as a percent of `frame`. */
export function percentOf(node, frame) {
  return ((node.width * node.height) / (frame.width * frame.height)) * 100;
}

/** Bottom edge of `node` in its parent's coordinates. */
export function bottomOf(node) {
  return node.y + node.height;
}
