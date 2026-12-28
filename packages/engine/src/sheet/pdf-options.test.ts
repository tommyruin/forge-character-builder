import fontkit from "@pdf-lib/fontkit";
import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFRawStream, TextAlignment, decodePDFRawStream } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it, vi } from "vitest";
import { localTemplateBundle } from "../testing/sheet-bundle.js";
import { descriptionCardRuns } from "./card-layout.js";
import type { CharacterSheetModel } from "./model.js";
import { templateFontSize, writeCharacterSheetPdfWithTemplateBundle } from "./pdf.js";
import { DEFAULT_SHEET_FONTS } from "./template-contract.js";

const model: CharacterSheetModel = {
  characterId: "Mira", mode: "full", pageCount: 9,
  pages: [
    { page: 1, templateKind: "details", sections: [] },
    { page: 2, templateKind: "background", sections: [] },
    { page: 3, templateKind: "equipment", sections: [] },
    { page: 4, templateKind: "companion", sections: [] },
    { page: 5, templateKind: "companion", sections: [] },
    ...[6, 7].map((page) => ({
      page, templateKind: "spell-list" as const, sections: [], spellcasting: [{
        name: "Weaver", ability: "Wit", attackBonus: "+7", saveDc: "15", prepareCount: "3",
        resource: { mode: "slots" as const, canUseSpellPoints: false },
        sections: [{ level: 1, slots: 3, spells: [{ name: `Glimmer ${page}`, prepared: page === 6, alwaysPrepared: false }] }],
      }],
    })),
    { page: 8, templateKind: "item-cards", sections: [{
      title: "Cards", rows: [], positionedRuns: descriptionCardRuns(Array.from({ length: 10 }, (_, i) => ({
        kind: "generic", title: `Pebble ${i}`, subtitle: "Stone", metadata: [], body: "Glows briefly.", footer: "",
      }))),
    }] },
    { page: 9, templateKind: "generic", sections: [] },
  ],
  formValues: {
    details_character_name: "Mira", details_str_score: "17", details_str_save_proficiency: "true",
    details_attack1_description: "Distant echo. ".repeat(80), background_story: "One\nTwo",
    "equipment_page_gear_count.0": "12", companion_name: "Nilo", "mount.5.companion_name": "Pax",
  },
};

describe("PDF paper and fields", () => {
  it.each(["2014", "2024", "2024-hybrid"] as const)("fits every %s page and field to A4", async (set) => {
    const bundle = localTemplateBundle(set, undefined, { readable: true, split: true });
    const sample = { ...model, formValues: { ...model.formValues, details_character_name: "Łíra Řěka" } };
    const a4 = await PDFDocument.load(await writeCharacterSheetPdfWithTemplateBundle(sample, bundle, { paper: "a4", editableFields: true }));
    expect(a4.getPageCount()).toBeGreaterThan(model.pageCount + 1);
    for (const page of a4.getPages()) expect(page.getSize()).toEqual({ width: 595.28, height: 841.89 });
    const form = a4.getForm();
    const fields = form.getFields();
    expect(new Set(fields.map((field) => field.getName())).size).toBe(fields.length);
    expect(form.getTextField("details_character_name").getText()).toBe("Łíra Řěka");
    expect(form.getTextField("details_str_score").getText()).toBe("17");
    expect(form.getTextField("background_story").getText()).toBe("One\nTwo");
    expect(form.getTextField("background_story").isMultiline()).toBe(true);
    expect(form.getTextField("equipment_page_gear_count.0").getAlignment()).toBe(TextAlignment.Right);
    expect(form.getCheckBox("details_str_save_proficiency").isChecked()).toBe(true);
    expect(form.getCheckBox("details_exhaustion_1").isChecked()).toBe(false);
    expect(form.getFieldMaybe("details_features")).toBeUndefined();
    expect(form.getFieldMaybe("companion_stats")).toBeUndefined();
    const companions = fields.filter((field) => field.getName().endsWith("companion_name"));
    expect(companions.map((field) => form.getTextField(field.getName()).getText())).toEqual(["Nilo", "Pax"]);

    const spells = fields.filter((field) => field.getName().endsWith("section_0_spell_0"));
    expect(spells.map((field) => form.getTextField(field.getName()).getText())).toEqual(["Glimmer 6", "Glimmer 7"]);
    const prepared = fields.filter((field) => field.getName().endsWith("spell_0_prepared"));
    expect(prepared.map((field) => form.getCheckBox(field.getName()).isChecked())).toEqual([true, false]);
    expect(fields.filter((field) => field.getName().includes("_slot_"))).toHaveLength(6);
    const cards = fields.filter((field) => field.getName().includes("card_0_title"));
    expect(cards.map((field) => form.getTextField(field.getName()).getText())).toEqual(["Pebble 0", "Pebble 9"]);

    const source = (await PDFDocument.load(bundle.details)).getForm();
    const scale = 595.28 / 612;
    for (const name of ["details_character_name", "details_str_score", "details_exhaustion_1"]) {
      const original = source.getField(name);
      const field = form.getField(name);
      const before = original.acroField.getWidgets()[0]!.getRectangle();
      const widget = field.acroField.getWidgets()[0]!;
      const after = widget.getRectangle();
      // Apple's viewers read the size and alignment from the widget itself.
      expect(widget.dict).toBe(field.acroField.dict);
      expect(widget.P()).toEqual(a4.getPage(0).ref);
      expect(after.x).toBeCloseTo(before.x * scale, 5);
      expect(after.y).toBeCloseTo(before.y * scale + (841.89 - 792 * scale) / 2, 5);
      expect(after.width).toBeCloseTo(before.width * scale, 5);
      expect(after.height).toBeCloseTo(before.height * scale, 5);
      expect(widget.dict.has(PDFName.of("AP"))).toBe(true);
    }
    const score = form.getTextField("details_str_score");
    expect(score.getAlignment()).toBe(TextAlignment.Center);
    const size = templateFontSize(source.getTextField("details_str_score").acroField.getDefaultAppearance())!;
    expect(templateFontSize(score.acroField.getDefaultAppearance())).toBeCloseTo(size * scale, 4);
  });

  it("draws values in the sheet's own faces, embedded whole so that any letter can be typed", async () => {
    const sample = { ...model, formValues: { ...model.formValues, details_attack1_range: "25 ft" } };
    const render = async (fonts = DEFAULT_SHEET_FONTS) => (await PDFDocument.load(
      await writeCharacterSheetPdfWithTemplateBundle(sample, localTemplateBundle("2014", fonts), { editableFields: true }),
    )).getForm();
    const faceOf = (form: Awaited<ReturnType<typeof render>>, name: string) => {
      const [, face] = /^\/(\S+) /.exec(form.getTextField(name).acroField.getDefaultAppearance()!)!;
      return form.acroForm.dict.lookup(PDFName.of("DR"), PDFDict).lookup(PDFName.of("Font"), PDFDict).lookup(PDFName.of(face!), PDFDict);
    };
    const plain = await render();
    expect(faceOf(plain, "details_character_name").lookup(PDFName.of("BaseFont"))).toBe(PDFName.of("Helvetica"));
    expect(faceOf(plain, "details_str_score").lookup(PDFName.of("BaseFont"))).toBe(PDFName.of("Helvetica-Bold"));

    const form = await render({ ...DEFAULT_SHEET_FONTS, body: "alegreyaSans" });
    const descendant = faceOf(form, "details_attack1_range").lookup(PDFName.of("DescendantFonts"), PDFArray).lookup(0, PDFDict);
    const file = descendant.lookup(PDFName.of("FontDescriptor"), PDFDict).lookup(PDFName.of("FontFile2")) as PDFRawStream;
    const face = fontkit.create(decodePDFRawStream(file).decode());
    for (const letter of "ÁçðĐğĦŁňŐřȘẞÞźỆ") expect(face.hasGlyphForCodePoint(letter.codePointAt(0)!), letter).toBe(true);
    const range = form.getTextField("details_attack1_range").acroField.getWidgets()[0]!;
    const appearance = range.dict.lookup(PDFName.of("AP"), PDFDict).lookup(PDFName.of("N")) as PDFRawStream;
    const glyphs = [..."25 ft"].map((letter) => face.glyphForCodePoint(letter.codePointAt(0)!).id.toString(16).padStart(4, "0")).join("");
    expect(new TextDecoder().decode(decodePDFRawStream(appearance).decode()).toLowerCase()).toContain(`<${glyphs}>`);
  });

  it("keeps an edit made in a viewer, blank fields included", async () => {
    const bytes = await writeCharacterSheetPdfWithTemplateBundle(model, localTemplateBundle(), { editableFields: true });
    const viewer = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
    const first = await viewer.getPage(1);
    expect(first.getViewport({ scale: 1 })).toMatchObject({ width: 612, height: 792 });
    const annotations = await first.getAnnotations();
    expect(annotations).toContainEqual(expect.objectContaining({
      fieldName: "details_hp_current", fieldType: "Tx", readOnly: false, hasAppearance: true,
    }));
    expect(annotations).toContainEqual(expect.objectContaining({
      fieldName: "details_character_name", fieldValue: "Mira", readOnly: false, hasAppearance: true,
    }));
    const text = (await first.getTextContent()).items.map((item) => "str" in item ? item.str : "").join(" ");
    expect(text).not.toContain("Mira");

    // Letters the printed name has no glyph for, and a tick the player removes.
    const change = (name: string, value: string | boolean) => {
      const widget = annotations.find((item) => item.fieldName === name);
      viewer.annotationStorage.setValue(widget.id, { value });
    };
    change("details_character_name", "Łíra Řěka");
    change("details_hp_current", "23");
    change("details_str_save_proficiency", false);
    const saved = (await PDFDocument.load(await viewer.saveDocument())).getForm();
    expect(saved.getTextField("details_character_name").getText()).toBe("Łíra Řěka");
    expect(saved.getTextField("details_hp_current").getText()).toBe("23");
    expect(saved.getCheckBox("details_str_save_proficiency").isChecked()).toBe(false);
  });

  it("centres flattened art and extends the plain page tint across A4", async () => {
    const render = (paper: "a4" | "letter") => writeCharacterSheetPdfWithTemplateBundle(model, localTemplateBundle(), { paper });
    const letter = await getDocument({ data: new Uint8Array(await render("letter")), verbosity: 0 }).promise;
    const bytes = await render("a4");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getForm().getFields()).toHaveLength(0);
    const a4 = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
    expect(a4.numPages).toBe(letter.numPages);
    const scale = 595.28 / 612;
    for (let index = 1; index <= letter.numPages; index += 1) {
      const firstText = async (pdf: typeof a4) => (await (await pdf.getPage(index)).getTextContent()).items
        .find((item) => "str" in item && item.str.length > 0);
      const before = await firstText(letter);
      const after = await firstText(a4);
      if (!before || !after || !("str" in before) || !("str" in after)) throw new Error(`Missing text on page ${index}`);
      expect(after.str).toBe(before.str);
      expect(after.transform[4]).toBeCloseTo(before.transform[4] * scale, 3);
      expect(after.transform[5]).toBeCloseTo(before.transform[5] * scale + (841.89 - 792 * scale) / 2, 3);
      expect(after.height).toBeCloseTo(before.height * scale, 3);
    }
    const plain = await writeCharacterSheetPdfWithTemplateBundle(model, null, { paper: "a4" });
    expect(new TextDecoder().decode(plain)).toContain("0.97 0.96 0.93 rg\n0 0 595.28 841.89 re\nf");
    for (const page of (await PDFDocument.load(plain)).getPages()) expect(page.getSize()).toEqual({ width: 595.28, height: 841.89 });
  });

  it("writes the same flat Letter file whether the defaults are stated or not", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-01T00:00:00Z") });
    try {
      const bytes = await writeCharacterSheetPdfWithTemplateBundle(model, localTemplateBundle());
      const explicit = await writeCharacterSheetPdfWithTemplateBundle(model, localTemplateBundle(), { paper: "letter", editableFields: false });
      expect(new Uint8Array(explicit)).toEqual(new Uint8Array(bytes));
      const doc = await PDFDocument.load(bytes);
      expect(doc.getForm().getFields()).toHaveLength(0);
      for (const page of doc.getPages()) expect(page.getSize()).toEqual({ width: 612, height: 792 });
    } finally {
      vi.useRealTimers();
    }
  });
});
