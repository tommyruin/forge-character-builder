import {
  AnnotationFlags, PDFName, PDFWidgetAnnotation, beginMarkedContent, beginText, drawEllipse, endMarkedContent,
  endText, rgb, setFillingColor, setFontAndSize, setTextMatrix, showText,
  type PDFDict, type PDFDocument, type PDFField, type PDFFont, type PDFPage, type TextAlignment,
} from "pdf-lib";
import { CHECK_DOT_RATIO } from "./pips.js";

interface Rect { x: number; y: number; width: number; height: number }
interface Line { text: string; x: number; y: number }

/** Widgets live in page coordinates, outside the transform applied to the artwork. */
export function sheetForm(output: PDFDocument, ink: readonly [number, number, number], scale: number, inset: number) {
  const form = output.getForm();
  const { context } = output;
  // A viewer draws an edited value with a font from the form's resources.
  const fonts: PDFDict = context.obj({});
  const resources = context.register(context.obj({ Font: fonts }));
  form.acroForm.dict.set(PDFName.of("DR"), resources);
  const fontNames = new Map<PDFFont, string>();
  const fontName = (font: PDFFont) => {
    let name = fontNames.get(font);
    if (name === undefined) {
      name = `F${fontNames.size + 1}`;
      fontNames.set(font, name);
      fonts.set(PDFName.of(name), font.ref);
    }
    return name;
  };
  const colour = rgb(...ink);
  // The viewer fits the same two appearances to every marker on the sheet.
  const empty = context.register(context.formXObject([], { BBox: [0, 0, 1, 1] }));
  const dot = context.register(context.formXObject(drawEllipse({
    x: 0.5, y: 0.5, xScale: CHECK_DOT_RATIO, yScale: CHECK_DOT_RATIO, color: colour, borderWidth: 0, borderColor: undefined,
  }), { BBox: [0, 0, 1, 1] }));
  /**
   * Makes the field its own widget. Apple's viewers draw values themselves and
   * take the size and alignment from the widget, not from a parent field.
   */
  const place = (page: PDFPage, field: PDFField, { x, y, width, height }: Rect) => {
    const { dict } = field.acroField;
    dict.delete(PDFName.of("Kids"));
    dict.set(PDFName.of("Type"), PDFName.of("Annot"));
    dict.set(PDFName.of("Subtype"), PDFName.of("Widget"));
    const widget = PDFWidgetAnnotation.fromDict(dict);
    widget.setP(page.ref);
    widget.setFlag(AnnotationFlags.Print);
    widget.setRectangle({ x: x * scale, y: y * scale + inset, width: width * scale, height: height * scale });
    widget.getOrCreateBorderStyle().setWidth(0);
    page.node.addAnnot(field.ref);
    return widget;
  };
  const names = new Set<string>();
  const unique = (name: string) => {
    if (names.has(name)) return `page${output.getPageCount()}.${name}`;
    names.add(name);
    return name;
  };
  return {
    ink,
    check(page: PDFPage, name: string, rect: Rect, checked: boolean) {
      const box = form.createCheckBox(unique(name));
      place(page, box, rect).setNormalAppearance(context.obj({ Yes: dot, Off: empty }));
      if (checked) box.check();
      else box.uncheck();
    },
    /** `lines` are the value as the sheet prints it, which can be shorter. */
    text(
      page: PDFPage, name: string, rect: Rect, value: string, font: PDFFont, size: number, align: TextAlignment,
      multiline: boolean, lines: Line[],
    ) {
      const field = form.createTextField(unique(name));
      const widget = place(page, field, rect);
      field.setAlignment(align);
      if (multiline) field.enableMultiline();
      field.setText(value);
      field.acroField.setDefaultAppearance(`/${fontName(font)} ${size * scale} Tf ${ink.join(" ")} rg`);
      if (lines.length === 0) return widget.setNormalAppearance(empty);
      // Its bounding box scales with the widget on A4.
      widget.setNormalAppearance(context.register(context.formXObject([
        beginMarkedContent("Tx"), beginText(), setFillingColor(colour), setFontAndSize(fontName(font), size),
        ...lines.flatMap(({ text, x, y }) => [
          setTextMatrix(1, 0, 0, 1, x - rect.x, y - rect.y), showText(font.encodeText(text)),
        ]),
        endText(), endMarkedContent(),
      ], { BBox: [0, 0, rect.width, rect.height], Resources: resources })));
    },
  };
}

export type SheetForm = ReturnType<typeof sheetForm>;
