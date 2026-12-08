import { deflateRawSync } from "node:zlib";
import { crc32 } from "@service-hub/shared";

/**
 * A minimal .xlsx/.xlsm for the import tests: one sheet with the given cells,
 * strings through the shared-strings table as Excel writes them, parts
 * deflated (or stored). Lets the tests exercise the reader without shipping
 * S&B's templates in the repository.
 */
export function makeWorkbook(
  cells: Record<string, string | number | boolean>,
  options: {
    stored?: boolean; extraParts?: Record<string, Buffer>; declaredSize?: number;
    /** Form-control check boxes with no linked cell, as the connect sheet has: zero-based anchor row, its offset, ticked. */
    checkboxes?: { row: number; rowOff?: number; checked: boolean }[];
  } = {},
): Buffer {
  const strings: string[] = [];
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const rows = new Map<number, string[]>();
  for (const [ref, value] of Object.entries(cells)) {
    const row = Number(/\d+/.exec(ref)![0]);
    let xml: string;
    if (typeof value === "number") xml = `<c r="${ref}"><v>${value}</v></c>`;
    else if (typeof value === "boolean") xml = `<c r="${ref}" t="b"><v>${value ? 1 : 0}</v></c>`;
    else { strings.push(value); xml = `<c r="${ref}" t="s"><v>${strings.length - 1}</v></c>`; }
    rows.set(row, [...(rows.get(row) ?? []), xml]);
  }
  // Excel's own shape: each control inside mc:AlternateContent, anchored with xdr: coordinates.
  const boxes = options.checkboxes ?? [];
  const controls = boxes.length ? `<controls>${boxes.map((b, i) =>
    `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="x14"><control shapeId="${1052 + i}" r:id="rIdC${i}" name="Check Box ${i}"><controlPr locked="0"><anchor moveWithCells="1"><from><xdr:col>1</xdr:col><xdr:colOff>933450</xdr:colOff><xdr:row>${b.row}</xdr:row><xdr:rowOff>${b.rowOff ?? 0}</xdr:rowOff></from><to><xdr:col>2</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${b.row + 1}</xdr:row><xdr:rowOff>0</xdr:rowOff></to></anchor></controlPr></control></mc:Choice></mc:AlternateContent>`).join("")}</controls>` : "";
  const sheetXml = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"><sheetData>${
    [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([r, c]) => `<row r="${r}">${c.join("")}</row>`).join("")
  }</sheetData>${controls}</worksheet>`;
  const controlParts: Record<string, Buffer> = boxes.length ? {
    "xl/worksheets/_rels/sheet1.xml.rels": Buffer.from(`<?xml version="1.0"?><Relationships>${boxes.map((_, i) =>
      `<Relationship Id="rIdC${i}" Type="http://schemas.microsoft.com/office/2006/relationships/ctrlProp" Target="../ctrlProps/ctrlProp${i + 1}.xml"/>`).join("")}</Relationships>`),
    ...Object.fromEntries(boxes.map((b, i) => [`xl/ctrlProps/ctrlProp${i + 1}.xml`,
      Buffer.from(`<?xml version="1.0"?><formControlPr xmlns="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" objectType="CheckBox"${b.checked ? ' checked="Checked"' : ""} lockText="1" noThreeD="1"/>`)])),
  } : {};
  const parts: Record<string, Buffer> = {
    "[Content_Types].xml": Buffer.from(`<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`),
    "xl/workbook.xml": Buffer.from(`<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="new tenant" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": Buffer.from(`<?xml version="1.0"?><Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
    "xl/sharedStrings.xml": Buffer.from(`<?xml version="1.0"?><sst>${strings.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join("")}</sst>`),
    "xl/worksheets/sheet1.xml": Buffer.from(sheetXml),
    ...controlParts,
    ...options.extraParts,
  };

  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of Object.entries(parts)) {
    const body = options.stored ? data : deflateRawSync(data);
    const nameBytes = Buffer.from(name);
    const crc = crc32(new Uint8Array(data));
    const size = options.declaredSize ?? data.length;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(options.stored ? 0 : 8, 8);
    header.writeUInt32LE(crc, 14); header.writeUInt32LE(body.length, 18); header.writeUInt32LE(size, 22); header.writeUInt16LE(nameBytes.length, 26);
    local.push(header, nameBytes, body);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(options.stored ? 0 : 8, 10);
    dir.writeUInt32LE(crc, 16); dir.writeUInt32LE(body.length, 20); dir.writeUInt32LE(size, 24); dir.writeUInt16LE(nameBytes.length, 28);
    dir.writeUInt32LE(offset, 42);
    central.push(dir, nameBytes);
    offset += header.length + nameBytes.length + body.length;
  }
  const centralBytes = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(parts).length, 8); end.writeUInt16LE(Object.keys(parts).length, 10);
  end.writeUInt32LE(centralBytes.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, centralBytes, end]);
}
