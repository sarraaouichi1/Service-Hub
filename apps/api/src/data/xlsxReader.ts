import { inflateRawSync } from "node:zlib";

/**
 * Reads the cell values of a workbook's first sheet from an .xlsx or .xlsm
 * file. In-house, like the writer in packages/shared/src/xlsx.ts: the import
 * needs values and nothing else, so a dependency that also evaluates formulas
 * or styles would be all risk and no use.
 *
 * Only the parts that hold values are opened — the workbook, its
 * relationships, the shared strings, the first sheet, and that sheet's
 * check-box properties. Macros (vbaProject.bin) are never read,
 * let alone run. Every part is size-capped before and after decompression, so
 * a small file that inflates to gigabytes (a zip bomb) is refused.
 *
 * Formula cells give their cached result, which is what Excel last showed.
 */

export class WorkbookError extends Error {}

const MAX_PART = 8 * 1024 * 1024;

interface Entry { name: string; method: number; compressedSize: number; size: number; offset: number }

function entries(zip: Buffer): Map<string, Entry> {
  // End of central directory: the last 22+ bytes, signature 0x06054b50.
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65535); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new WorkbookError("The file isn't a readable Excel workbook (.xlsx or .xlsm).");
  const count = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  const found = new Map<string, Entry>();
  for (let n = 0; n < count; n++) {
    if (p + 46 > zip.length || zip.readUInt32LE(p) !== 0x02014b50) throw new WorkbookError("The workbook is damaged and can't be read.");
    const method = zip.readUInt16LE(p + 10);
    const compressedSize = zip.readUInt32LE(p + 20);
    const size = zip.readUInt32LE(p + 24);
    const nameLength = zip.readUInt16LE(p + 28);
    const extraLength = zip.readUInt16LE(p + 30);
    const commentLength = zip.readUInt16LE(p + 32);
    const offset = zip.readUInt32LE(p + 42);
    const name = zip.toString("utf8", p + 46, p + 46 + nameLength);
    found.set(name, { name, method, compressedSize, size, offset });
    p += 46 + nameLength + extraLength + commentLength;
  }
  return found;
}

function readPart(zip: Buffer, entry: Entry): string {
  if (entry.size > MAX_PART || entry.compressedSize > MAX_PART) throw new WorkbookError("The workbook is too large to import.");
  const local = entry.offset;
  if (local + 30 > zip.length || zip.readUInt32LE(local) !== 0x04034b50) throw new WorkbookError("The workbook is damaged and can't be read.");
  const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
  const data = zip.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return data.toString("utf8");
  if (entry.method === 8) {
    try {
      return inflateRawSync(data, { maxOutputLength: MAX_PART }).toString("utf8");
    } catch {
      throw new WorkbookError("The workbook is too large or damaged to import.");
    }
  }
  throw new WorkbookError("The workbook uses a compression the import doesn't read. Save it again from Excel.");
}

const decode = (s: string) => s
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
  .replace(/&amp;/g, "&");

/** The text of an <si> or <is> element: plain <t>, or rich text runs <r><t>…</t></r> joined. Phonetic hints are skipped. */
const richText = (xml: string) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decode(m[1]!)).join("");

export interface Workbook {
  /** The first sheet's name, as Excel shows it. */
  sheet: string;
  cells: Map<string, string>;
  /**
   * The sheet's check boxes (form controls), top to bottom. The connect
   * sheet's YES/NO boxes have no linked cell, so their ticks are only here.
   */
  checkboxes: { row: number; checked: boolean }[];
}

/**
 * Form-control check boxes: each <control> in the sheet points, through the
 * sheet's relationships, at a ctrlProp part whose `checked` says whether it is
 * ticked. Their anchors are only approximate (Excel lets them drift), so they
 * are returned in on-screen order with the row they start on.
 */
function checkboxes(sheet: string, sheetPath: string, part: (name: string) => string | null): Workbook["checkboxes"] {
  const relsPath = sheetPath.replace(/([^/]+)$/, "_rels/$1.rels");
  const rels = part(relsPath) ?? "";
  const found: { top: number; row: number; checked: boolean }[] = [];
  for (const m of sheet.matchAll(/<control\b([^>]*)>([\s\S]*?)<\/control>/g)) {
    const id = /\br:id="([^"]+)"/.exec(m[1]!)?.[1];
    const from = /<from>([\s\S]*?)<\/from>/.exec(m[2]!)?.[1] ?? "";
    const row = Number(/<xdr:row>(\d+)<\/xdr:row>/.exec(from)?.[1] ?? NaN);
    const rowOff = Number(/<xdr:rowOff>(\d+)<\/xdr:rowOff>/.exec(from)?.[1] ?? 0);
    const target = id && (new RegExp(`<Relationship\\b[^>]*\\bId="${id}"[^>]*\\bTarget="([^"]+)"`).exec(rels)?.[1]
      ?? new RegExp(`<Relationship\\b[^>]*\\bTarget="([^"]+)"[^>]*\\bId="${id}"`).exec(rels)?.[1]);
    if (!target || !Number.isFinite(row)) continue;
    const propPath = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\.\//, "")}`;
    const prop = part(propPath) ?? "";
    if (!/objectType="CheckBox"/i.test(prop)) continue;
    found.push({ top: row * 1e8 + rowOff, row: row + 1, checked: /\bchecked="Checked"/i.test(prop) });
  }
  return found.sort((a, b) => a.top - b.top).map(({ row, checked }) => ({ row, checked }));
}

export function readWorkbook(file: Buffer): Workbook {
  if (file.length < 4 || file.readUInt32LE(0) !== 0x04034b50) {
    // Old binary .xls files start with an OLE header instead.
    const ole = file.length >= 8 && file.readUInt32LE(0) === 0xe011cfd0;
    throw new WorkbookError(ole
      ? "This is an old-format .xls file. Open it in Excel and save it as .xlsx or .xlsm, then import that."
      : "The file isn't an Excel workbook (.xlsx or .xlsm).");
  }
  const parts = entries(file);
  const part = (name: string) => { const e = parts.get(name); return e ? readPart(file, e) : null; };

  const workbook = part("xl/workbook.xml");
  if (!workbook) throw new WorkbookError("The file isn't an Excel workbook (.xlsx or .xlsm).");
  const firstSheet = /<sheet\b[^>]*>/.exec(workbook)?.[0];
  const relId = firstSheet && /\br:id="([^"]+)"/.exec(firstSheet)?.[1];
  if (!firstSheet || !relId) throw new WorkbookError("The workbook has no sheets.");
  const sheetName = /\bname="([^"]*)"/.exec(firstSheet)?.[1] ?? "";
  const rels = part("xl/_rels/workbook.xml.rels") ?? "";
  const target = new RegExp(`<Relationship\\b[^>]*\\bId="${relId}"[^>]*\\bTarget="([^"]+)"`).exec(rels)?.[1]
    ?? new RegExp(`<Relationship\\b[^>]*\\bTarget="([^"]+)"[^>]*\\bId="${relId}"`).exec(rels)?.[1]
    ?? "worksheets/sheet1.xml";
  const sheetPath = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
  const sheet = part(sheetPath);
  if (!sheet) throw new WorkbookError("The workbook's first sheet couldn't be read.");

  const shared = [...(part("xl/sharedStrings.xml") ?? "").matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => richText(m[1]!));

  const cells = new Map<string, string>();
  for (const m of sheet.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const attrs = m[1]!, body = m[2] ?? "";
    const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
    if (!ref) continue;
    const type = /\bt="([^"]+)"/.exec(attrs)?.[1] ?? "n";
    let value: string;
    if (type === "inlineStr") value = richText(/<is>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? "");
    else {
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      if (v === undefined) continue;
      if (type === "s") value = shared[Number(v)] ?? "";
      else if (type === "b") value = v === "1" ? "TRUE" : "FALSE";
      else value = decode(v);
    }
    if (value !== "") cells.set(ref, value);
  }
  return { sheet: decode(sheetName), cells, checkboxes: checkboxes(sheet, sheetPath, part) };
}
