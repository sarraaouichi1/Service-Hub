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
  options: { stored?: boolean; extraParts?: Record<string, Buffer>; declaredSize?: number } = {},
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
  const sheetXml = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${
    [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([r, c]) => `<row r="${r}">${c.join("")}</row>`).join("")
  }</sheetData></worksheet>`;
  const parts: Record<string, Buffer> = {
    "[Content_Types].xml": Buffer.from(`<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`),
    "xl/workbook.xml": Buffer.from(`<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="new tenant" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": Buffer.from(`<?xml version="1.0"?><Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
    "xl/sharedStrings.xml": Buffer.from(`<?xml version="1.0"?><sst>${strings.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join("")}</sst>`),
    "xl/worksheets/sheet1.xml": Buffer.from(sheetXml),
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
