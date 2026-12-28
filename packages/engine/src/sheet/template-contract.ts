/**
 * The sheet template contract: which PDF files make up a template set, and
 * the geometry the writer draws against. `scripts/build-sheet-templates.mjs`
 * generates every set from this description, so the writer and the artwork
 * cannot drift apart.
 *
 * Template files are served from `<base>/sheets/<set>/`. Every page template
 * is a single 612x792 page whose AcroForm fields are named for the sheet
 * model's form values. The writer fills them by name, optionally keeps them
 * editable and draws flowing text into the rich-text fields' rectangles.
 */

export const SHEET_TEMPLATE_SETS = ["2014", "2024", "2024-hybrid"] as const;
export type SheetTemplateSet = (typeof SHEET_TEMPLATE_SETS)[number];
export const DEFAULT_SHEET_TEMPLATE_SET: SheetTemplateSet = "2014";

export function isSheetTemplateSet(value: unknown): value is SheetTemplateSet {
  return (SHEET_TEMPLATE_SETS as readonly unknown[]).includes(value);
}

/**
 * The empty marker a set's death saves print as: a circle on every set, white
 * and ruled in the accent colour, a ticked one carrying a dot in the text
 * colour. A 2014 page's other checkboxes (proficiency, expertise and the
 * advantage marks) stay rounded squares, a 2024 page's are circles too; the
 * exhaustion track is squares on every set. scripts/build-sheet-templates.mjs
 * draws them (its `track` and `marker`), and the writer draws the sheet's
 * resource pips to match the death saves.
 */
export type SheetMarker = "circle" | "square";
export const SHEET_TEMPLATE_MARKERS: Readonly<Record<SheetTemplateSet, SheetMarker>> = {
  "2014": "circle",
  "2024": "circle",
  "2024-hybrid": "circle",
};

/**
 * Optional layout switches for the character page. Each set has its own page
 * (`details.pdf`), whose switches are the set's defaults; a layout that turns
 * any implemented switch away from its default prints a variant of that page
 * instead. Variants differ only in the character page: every other file in a
 * set is shared.
 *
 * A variant is named for the switches that differ from the set's own page, in
 * the fixed order of `SHEET_LAYOUT_FLAGS`, joined by `.`: `<flag>` for one
 * turned on, `un<flag>` for one turned off — `details~split.pdf`,
 * `details~top.split.pdf`, or `details~unsplit.pdf` for the Hybrid page,
 * which splits its features by default (and `details~untop.pdf` for a 2024
 * page, whose top row is compact by default). Each set's own page keeps its name
 * and its bytes, so the default layout prints exactly what it always has. The
 * set's `labels.json` carries every variant's text under its file name.
 *
 *  - `top`: a compact top row, on by default on the 2024 pages. There armor
 *    class shares a box with the armor, shield and stealth marks and the
 *    resistances, beside hit points and hit dice (maximum and spent); the
 *    vitals beneath are smaller, speed lists each movement mode, the death
 *    saves join them and the identity is separate species, class, level,
 *    background and XP fields. Off, the 2024 pages print the classic header:
 *    armor beside the armor class shield, and a row of large vitals with the
 *    hit dice and death saves. On the 2014 page initiative sits beside the
 *    proficiency bonus and the hit dice split into maximum and spent.
 *  - `split`: class features, subclass features and feats apart. On the
 *    2024 pages they stay in one box, the writer heading each group.
 *  - `readable`: a more readable body. On the 2024 pages the small captions
 *    are larger and the free-text attack note prints at 7pt. On the 2014 page the small captions are larger, the skills
 *    spread over room the saving throws give up, the middle boxes have more
 *    top padding and there are six attack rows.
 */
export const SHEET_LAYOUT_FLAGS = ["top", "split", "readable"] as const;
export type SheetLayoutFlag = (typeof SHEET_LAYOUT_FLAGS)[number];
/** A layout with every switch decided. */
export type SheetLayout = Record<SheetLayoutFlag, boolean>;
/** A layout as asked for: a switch on, off, or null or absent for the set's default. */
export type SheetLayoutRequest = Partial<Record<SheetLayoutFlag, boolean | null>>;

/** Each set's own page, as switches. */
export const SHEET_LAYOUT_DEFAULTS: Readonly<Record<SheetTemplateSet, Readonly<SheetLayout>>> = {
  "2014": { top: false, split: false, readable: false },
  "2024": { top: true, split: false, readable: false },
  "2024-hybrid": { top: true, split: true, readable: false },
};

/**
 * The switches with variant pages, in the order they shipped. A switch outside
 * this list prints the set's own page whatever it is set to, so no variant is
 * ever a copy of another. The order only decides the order variants are
 * generated in, which keeps each set's labels.json growing at its end; file
 * names always follow `SHEET_LAYOUT_FLAGS`.
 */
export const SHEET_IMPLEMENTED_LAYOUT_FLAGS: readonly SheetLayoutFlag[] = ["split", "top", "readable"];

/** Separates a variant's switches from the character page's base name. */
const LAYOUT_VARIANT_SEPARATOR = "~";

/** The layout `request` asks for on `set`: each switch given as a boolean, else the set's default. */
export function resolveSheetLayout(set: SheetTemplateSet, request: unknown): SheetLayout {
  const input = typeof request === "object" && request !== null ? (request as Record<string, unknown>) : {};
  const defaults = SHEET_LAYOUT_DEFAULTS[set] ?? SHEET_LAYOUT_DEFAULTS[DEFAULT_SHEET_TEMPLATE_SET];
  const pick = (flag: SheetLayoutFlag): boolean => {
    const value = input[flag];
    return typeof value === "boolean" ? value : defaults[flag];
  };
  return { top: pick("top"), split: pick("split"), readable: pick("readable") };
}

/**
 * The character page file that prints `layout` on `set`: the set's own page
 * when no implemented switch differs from its default, else the variant named
 * for the switches that do. `implemented` is the list of switches with
 * variants; tests pass every switch to check the naming.
 */
export function sheetDetailsFile(
  set: SheetTemplateSet,
  layout: Partial<SheetLayout>,
  implemented: readonly SheetLayoutFlag[] = SHEET_IMPLEMENTED_LAYOUT_FLAGS,
): string {
  const defaults = SHEET_LAYOUT_DEFAULTS[set] ?? SHEET_LAYOUT_DEFAULTS[DEFAULT_SHEET_TEMPLATE_SET];
  const tokens = SHEET_LAYOUT_FLAGS
    .filter((flag) => implemented.includes(flag) && typeof layout[flag] === "boolean" && layout[flag] !== defaults[flag])
    .map((flag) => (layout[flag] ? flag : `un${flag}`));
  const base = SHEET_TEMPLATE_CONTRACT.files.details;
  if (tokens.length === 0) return base;
  return base.replace(/\.pdf$/, `${LAYOUT_VARIANT_SEPARATOR}${tokens.join(".")}.pdf`);
}

/**
 * Every variant page `set` ships: one per combination of implemented switches
 * away from its defaults, in shipping order — every combination of the
 * earlier switches before any that adds a later one.
 */
export function sheetLayoutVariants(set: SheetTemplateSet): Array<{ file: string; layout: SheetLayout }> {
  const defaults = SHEET_LAYOUT_DEFAULTS[set];
  const variants: Array<{ file: string; layout: SheetLayout }> = [];
  const flags = SHEET_IMPLEMENTED_LAYOUT_FLAGS.filter((flag) => SHEET_LAYOUT_FLAGS.includes(flag));
  for (let mask = 1; mask < 1 << flags.length; mask += 1) {
    const layout: SheetLayout = { ...defaults };
    flags.forEach((flag, index) => {
      if (mask & (1 << index)) layout[flag] = !defaults[flag];
    });
    variants.push({ file: sheetDetailsFile(set, layout), layout });
  }
  return variants;
}

/** A stable identity for a resolved layout, for cache keys. */
export function sheetLayoutKey(layout: SheetLayout): string {
  return SHEET_LAYOUT_FLAGS.map((flag) => (layout[flag] ? flag : `no-${flag}`)).join("/");
}

/**
 * Sheet colours. The templates are generated in the default colours; the
 * writer recolours their content streams to any other named choice before
 * filling them, so one template set serves every scheme. Every colour is
 * available to every part; each part's default value is unique on the page,
 * so nothing else in the artwork may share it.
 */
export const SHEET_PALETTE = {
  crimson: { label: "Crimson", rgb: [0.47, 0.13, 0.11] },
  ember: { label: "Ember", rgb: [0.62, 0.32, 0.08] },
  gold: { label: "Gold", rgb: [0.64, 0.5, 0.24] },
  bronze: { label: "Bronze", rgb: [0.55, 0.36, 0.2] },
  sepia: { label: "Sepia", rgb: [0.32, 0.22, 0.12] },
  ink: { label: "Ink", rgb: [0.17, 0.13, 0.11] },
  forest: { label: "Forest", rgb: [0.14, 0.36, 0.22] },
  sage: { label: "Sage", rgb: [0.45, 0.55, 0.4] },
  ocean: { label: "Ocean", rgb: [0.12, 0.3, 0.47] },
  navy: { label: "Navy", rgb: [0.1, 0.14, 0.3] },
  royal: { label: "Royal", rgb: [0.34, 0.17, 0.46] },
  silver: { label: "Silver", rgb: [0.58, 0.6, 0.64] },
  slate: { label: "Slate", rgb: [0.22, 0.24, 0.28] },
  charcoal: { label: "Charcoal", rgb: [0.3, 0.3, 0.32] },
  black: { label: "Black", rgb: [0.05, 0.05, 0.05] },
} as const;
export type SheetColourName = keyof typeof SHEET_PALETTE;
export const SHEET_COLOUR_NAMES = Object.keys(SHEET_PALETTE) as SheetColourName[];
export const SHEET_COLOUR_PARTS = ["accent", "lines", "text"] as const;
export type SheetColourPart = (typeof SHEET_COLOUR_PARTS)[number];

/** A full colour choice: one palette name per part. */
export type SheetColours = Record<SheetColourPart, SheetColourName>;

/** Preset combinations; the first is the default and the templates' own colours. */
export const SHEET_THEMES = {
  crimson: { label: "Crimson & Gold", accent: "crimson", lines: "gold", text: "ink" },
  forest: { label: "Forest & Brass", accent: "forest", lines: "gold", text: "ink" },
  ocean: { label: "Ocean & Silver", accent: "ocean", lines: "silver", text: "navy" },
  royal: { label: "Royal & Gold", accent: "royal", lines: "gold", text: "ink" },
  ember: { label: "Ember & Bronze", accent: "ember", lines: "bronze", text: "sepia" },
  slate: { label: "Slate & Steel", accent: "slate", lines: "silver", text: "black" },
  monochrome: { label: "Print (black & white)", accent: "black", lines: "charcoal", text: "black" },
} as const satisfies Record<string, SheetColours & { label: string }>;
export type SheetThemeName = keyof typeof SHEET_THEMES;
export const SHEET_THEME_NAMES = Object.keys(SHEET_THEMES) as SheetThemeName[];
export const DEFAULT_SHEET_THEME: SheetThemeName = "crimson";
export const DEFAULT_SHEET_COLOURS: SheetColours = {
  accent: SHEET_THEMES[DEFAULT_SHEET_THEME].accent,
  lines: SHEET_THEMES[DEFAULT_SHEET_THEME].lines,
  text: SHEET_THEMES[DEFAULT_SHEET_THEME].text,
};

/**
 * The colours the artwork uses beside the three recoloured parts: the hairline
 * rule inside frames, the parchment fill and its warmer cream, the plate
 * shadow and the grey panel. `scripts/build-sheet-templates.mjs` draws with
 * these, so they are as much a part of the templates as the geometry above.
 */
export const SHEET_FIXED_COLOURS = {
  rule: [0.76, 0.68, 0.58],
  fill: [0.992, 0.985, 0.965],
  cream: [0.985, 0.955, 0.89],
  shadow: [0.45, 0.42, 0.38],
  panelGrey: [0.935, 0.921, 0.897],
} as const satisfies Record<string, readonly [number, number, number]>;
export type SheetFixedColourName = keyof typeof SHEET_FIXED_COLOURS;
export const SHEET_FIXED_COLOUR_NAMES = Object.keys(SHEET_FIXED_COLOURS) as SheetFixedColourName[];

/**
 * What the fixed colours become on the print theme: white paper instead of
 * parchment and greys instead of the warm tints, so a page costs no colour ink
 * and every fill stays distinct in greyscale.
 */
export const SHEET_PRINT_COLOURS = {
  rule: [0.55, 0.55, 0.55],
  fill: [1, 1, 1],
  cream: [1, 1, 1],
  shadow: [0.35, 0.35, 0.35],
  panelGrey: [0.9, 0.9, 0.9],
} as const satisfies Record<SheetFixedColourName, readonly [number, number, number]>;

export function isSheetColourName(value: unknown): value is SheetColourName {
  return typeof value === "string" && Object.hasOwn(SHEET_PALETTE, value);
}

/** The colours named by `value`, each part falling back to the default when unknown. */
export function resolveSheetColours(value: unknown): SheetColours {
  const input = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  return {
    accent: isSheetColourName(input.accent) ? input.accent : DEFAULT_SHEET_COLOURS.accent,
    lines: isSheetColourName(input.lines) ? input.lines : DEFAULT_SHEET_COLOURS.lines,
    text: isSheetColourName(input.text) ? input.text : DEFAULT_SHEET_COLOURS.text,
  };
}

/** The theme whose three parts match `colours`, if any. */
export function sheetThemeOf(colours: SheetColours): SheetThemeName | null {
  const match = SHEET_THEME_NAMES.find((name) => {
    const theme = SHEET_THEMES[name];
    return theme.accent === colours.accent && theme.lines === colours.lines && theme.text === colours.text;
  });
  return match ?? null;
}

/**
 * Whether `colours` is the print theme, which drops the artwork's parchment
 * and warm greys as well as recolouring the three named parts.
 */
export function isPrintTheme(colours: SheetColours): boolean {
  return sheetThemeOf(colours) === "monochrome";
}

/** A stable identity for `colours`, for cache keys. */
export function sheetColoursKey(colours: SheetColours): string {
  return `${colours.accent}/${colours.lines}/${colours.text}`;
}

/**
 * Sheet typefaces. The templates carry no text of their own: every title,
 * caption and value is drawn by the writer in the faces chosen here, so the
 * choice is free at render time. Files are served from `<base>/sheets/fonts/`;
 * a face without files is one of the PDF standard fonts.
 */
export const SHEET_FONT_ROLES = ["titles", "captions", "body", "numbers"] as const;
export type SheetFontRole = (typeof SHEET_FONT_ROLES)[number];
export interface SheetFontFace {
  label: string;
  /** Roles the face suits; the settings panel offers it for these only. */
  roles: readonly SheetFontRole[];
  /** Font files by style; `caption` is the weight used for small captions. Absent for standard fonts. */
  files?: { regular: string; bold?: string; italic?: string; boldItalic?: string; caption?: string };
  /** PDF standard font names by style, for a face with no files. */
  standard?: { regular: string; bold: string; italic: string; boldItalic: string };
}
export const SHEET_FONT_FACES = {
  cinzelDecorative: { label: "Cinzel Decorative", roles: ["titles", "numbers"], files: { regular: "CinzelDecorative-Bold.ttf" } },
  cinzel: { label: "Cinzel", roles: ["titles", "captions", "numbers"], files: { regular: "Cinzel.ttf" } },
  medievalSharp: { label: "MedievalSharp", roles: ["titles", "numbers"], files: { regular: "MedievalSharp.ttf" } },
  uncialAntiqua: { label: "Uncial Antiqua", roles: ["titles", "numbers"], files: { regular: "UncialAntiqua.ttf" } },
  pirataOne: { label: "Pirata One", roles: ["titles", "numbers"], files: { regular: "PirataOne.ttf" } },
  almendra: { label: "Almendra", roles: ["titles", "captions"], files: { regular: "Almendra-Bold.ttf" } },
  spectral: {
    label: "Spectral",
    roles: ["titles", "captions", "body", "numbers"],
    files: { regular: "Spectral-Regular.ttf", bold: "Spectral-Bold.ttf", italic: "Spectral-Italic.ttf", boldItalic: "Spectral-BoldItalic.ttf", caption: "Spectral-SemiBold.ttf" },
  },
  alegreyaSans: {
    label: "Alegreya Sans",
    roles: ["titles", "captions", "body", "numbers"],
    files: { regular: "AlegreyaSans-Regular.ttf", bold: "AlegreyaSans-Bold.ttf", italic: "AlegreyaSans-Italic.ttf", boldItalic: "AlegreyaSans-BoldItalic.ttf", caption: "AlegreyaSans-Bold.ttf" },
  },
  helvetica: {
    label: "Helvetica",
    roles: ["titles", "captions", "body", "numbers"],
    standard: { regular: "Helvetica", bold: "Helvetica-Bold", italic: "Helvetica-Oblique", boldItalic: "Helvetica-BoldOblique" },
  },
} as const satisfies Record<string, SheetFontFace>;
export type SheetFontFaceName = keyof typeof SHEET_FONT_FACES;
export const SHEET_FONT_FACE_NAMES = Object.keys(SHEET_FONT_FACES) as SheetFontFaceName[];
export type SheetFonts = Record<SheetFontRole, SheetFontFaceName>;
export const DEFAULT_SHEET_FONTS: SheetFonts = { titles: "cinzelDecorative", captions: "spectral", body: "helvetica", numbers: "helvetica" };

export function isSheetFontFaceName(value: unknown): value is SheetFontFaceName {
  return typeof value === "string" && Object.hasOwn(SHEET_FONT_FACES, value);
}

/** The faces named by `value`, each role falling back to the default when unknown or unsuited. */
export function resolveSheetFonts(value: unknown): SheetFonts {
  const input = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const pick = (role: SheetFontRole): SheetFontFaceName => {
    const candidate = input[role];
    return isSheetFontFaceName(candidate) && (SHEET_FONT_FACES[candidate].roles as readonly SheetFontRole[]).includes(role)
      ? candidate
      : DEFAULT_SHEET_FONTS[role];
  };
  return { titles: pick("titles"), captions: pick("captions"), body: pick("body"), numbers: pick("numbers") };
}

/** A stable identity for `fonts`, for cache keys. */
export function sheetFontsKey(fonts: SheetFonts): string {
  return `${fonts.titles}/${fonts.captions}/${fonts.body}/${fonts.numbers}`;
}

/**
 * The text a template set draws through the writer: one entry per template
 * file. Positions are page points from the file's lower-left corner; a
 * fragment's labels follow the fragment wherever the writer places it.
 */
export interface SheetLabel {
  text: string;
  x: number;
  /** The baseline. */
  y: number;
  size: number;
  font: "titles" | "captions" | "notes";
  color: "accent" | "lines" | "text" | "cream";
  align?: "left" | "center" | "right";
  /** The box width `align` centres or right-aligns within. */
  width?: number;
}
export interface SheetRibbon {
  text: string;
  cx: number;
  cy: number;
  size: number;
  height: number;
  pad: number;
}
export type SheetTemplateLabels = Record<string, { labels: SheetLabel[]; ribbons: SheetRibbon[] }>;

export const SHEET_TEMPLATE_CONTRACT = {
  directory: "sheets",
  /** Font files, under the directory. */
  fontsDirectory: "fonts",
  /** The set's text, generated beside its templates. */
  labelsFile: "labels.json",
  pageWidth: 612,
  pageHeight: 792,
  files: {
    details: "details.pdf",
    background: "background.pdf",
    companion: "companion.pdf",
    equipment: "equipment.pdf",
    spellcastingHeader: "spellcasting-header.pdf",
    spellcastingSectionCenter: "spellcasting-row.pdf",
    spellcastingSectionBottom: "spellcasting-row-end.pdf",
    spellCard: "spell-card.pdf",
    genericCard: "item-card.pdf",
  },
  /** One level band per spell level, cantrips first. */
  spellcastingSectionTops: Array.from({ length: 10 }, (_, level) => `spellcasting-level-${level}.pdf`),
  /** The caster header strip: a class banner and four stat boxes on one line beneath the title. */
  spellHeader: {
    height: 76,
    bannerCenter: 150,
    bannerMiddle: 34,
    statCenters: [317, 392, 468, 543],
    statMiddle: 34,
    statLabels: ["SPELLCASTING ABILITY", "SPELL ATTACK BONUS", "SPELL SAVE DC", "PREPARED"],
  },
  /** Spell level sections: a 24pt level band, 12pt rows, and a 12pt closing strip. */
  spellList: {
    topHeight: 24,
    rowHeight: 12,
    endHeight: 12,
    /** Text x for the three spell columns; the first band holds the level label instead of column 0. */
    columns: [58, 248, 437],
    /** Cell edges: the first cell ends at labelCellRight; the next two start 2pt after the previous cell. */
    labelCellRight: 228,
    cellRights: [228, 417, 582],
    slotTextX: 82,
    /**
     * A slot level's band splits: the level label stays on the accent band up
     * to slotBoxLeft, and the slot label and circles sit on white from there
     * to labelCellRight inside a text-ink border slotBoxBorder thick, so a
     * pencil mark in a hollow circle prints on paper, not on ink. The widest
     * label ("4 SPELL SLOTS") and four circles at a 9pt pitch end near x 160.
     */
    slotBoxLeft: 72,
    slotBoxBorder: 1.5,
    textBaseline: 3.5,
    /** Each cell's prepared bubble, from its column's text x and baseline; the writer fills it for a ready spell. */
    preparedMark: { dx: -11.6, dy: 1.7, radius: 2.8 },
  },
  /** Description cards: a 3x3 grid of 180x240 cards. */
  cards: {
    width: 180,
    height: 240,
    columns: 3,
    originX: 26,
    gutter: 9,
    rowTops: [766, 517, 268],
    titleDrop: 13.5,
    subtitleDrop: 26,
    spell: {
      metadataTop: 39,
      metadataStep: 11,
      metadataValueInset: 53.5,
      labels: ["CASTING TIME", "RANGE", "DURATION", "COMPONENTS"],
      bodyTop: 83,
    },
    generic: { bodyTop: 38 },
    bodyBottom: 225,
    footerDrop: 233.5,
    footerInset: 6,
  },
  /** A thin rule's end caps: a diamond of this radius at each end, the line inset by its width. */
  ornament: { thickness: 0.4, capRadius: 1.5 },
  /**
   * The masthead's brand badge. The templates draw a die mark there; a host
   * may supply its own logo, which the writer paints over it.
   *
   * `rule` is the ornamented rule under the title. It is drawn across the
   * badge's box, so the writer repaints the slice its knockout takes out.
   */
  masthead: {
    badgeCenterX: 48,
    badgeCenterY: 748,
    badgeSize: 34,
    /** The die mark's outer stroke, as a fraction of `badgeSize`; the mark is inset by it so it stays inside the box. */
    badgeStroke: 0.07,
    field: "sheet_brand_image",
    rule: { x1: 30, x2: 586, y: 734 },
  },
  /** The equipment page's notes column; item descriptions flow inside it. */
  equipmentNotes: { x: 410, y: 192, width: 172, height: 570 },
  /**
   * A section titled on a plate (the 2024 sets' boxes): its field sits this
   * far inside the frame, the top clearing the title and its ornamented rule.
   */
  platePad: { top: 16, side: 4, bottom: 4 },
  /**
   * A section captioned inside its lower edge (the 2014 boxes): its field sits
   * this far inside the frame, the foot clearing the caption.
   */
  captionPad: { top: 4, side: 4, bottom: 13 },
  /**
   * The 2024 and Hybrid pages' right column: the Species Traits frame from
   * `top` over the features frame down to `bottom`, `gap` apart. The template
   * prints Species Traits `speciesHeight` tall, 75% of the tester's mock-ups;
   * the writer treats the two boxes as one region and moves the boundary to
   * suit the text, so a short species gives its room to the features and a
   * long one borrows theirs.
   *
   * `gap` is per set so the Hybrid features line up with the skills beside
   * them: its Saving Throws box ends at y 518 and Skills starts 6pt below.
   * `speciesAlign` is that line: a Species Traits foot landing within `within`
   * points of `y` snaps to it, when both boxes still fit, so the Species and
   * Saving Throws feet and the Features and Skills heads each share a line.
   */
  traitsColumn: {
    top: 642,
    bottom: 193,
    gap: { "2024": 8, "2024-hybrid": 6 },
    speciesHeight: { "2024": 85, "2024-hybrid": 72 },
    speciesAlign: { "2024-hybrid": { y: 518, within: 4 } },
  },
  /**
   * The Resources box the writer draws under the features frame when the sheet
   * prints a Resources paragraph: `gap` from the features frame's raised foot,
   * as tall as its wrapped text up to `maxLines` (`narrowMaxLines` on the 2014
   * page's narrower column, which has the height to spare). Text past that
   * continues on a continuation page.
   */
  resourcesBox: { gap: 8, maxLines: 3, narrowMaxLines: 6 },
} as const;
