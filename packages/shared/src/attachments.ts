/**
 * Files that go with a request, by what they are for. Each kind accepts only
 * the file types that make sense for it; the server checks the extension and,
 * for images and PDFs, the file's own signature, and decides the content type
 * itself — whatever the browser claims.
 *
 * A PSP key file is a credential: `restricted` kinds are downloadable only by
 * whoever uploaded them and whoever deploys, and each download is recorded in
 * the request's history.
 */
export const ATTACHMENT_KINDS = [
  { id: "logo", label: "Logo", hint: "PNG, JPEG or GIF; at least 150 px high for smart web pay", extensions: ["png", "jpg", "jpeg", "gif", "webp"], restricted: false },
  { id: "key-file", label: "PSP key file", hint: "The key or certificate file the PSP provided — handled as a credential", extensions: ["pem", "key", "p12", "pfx", "crt", "cer", "jks"], restricted: true },
  { id: "contract", label: "Contract or order", hint: "PDF", extensions: ["pdf"], restricted: false },
  // smart select shows both to end consumers ("as PDF-file").
  { id: "terms", label: "Terms and conditions", hint: "PDF, shown to end consumers (smart select)", extensions: ["pdf"], restricted: false },
  { id: "privacy", label: "Privacy policy", hint: "PDF, shown to end consumers (smart select)", extensions: ["pdf"], restricted: false },
  { id: "other", label: "Other document", hint: "PDF, image, text, Excel or Word", extensions: ["pdf", "png", "jpg", "jpeg", "webp", "txt", "csv", "xlsx", "xlsm", "docx"], restricted: false },
] as const;

export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number]["id"];
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS = 15;

export const attachmentKind = (id: string) => ATTACHMENT_KINDS.find((k) => k.id === id);
export const fileExtension = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";

/** An attachment as the API lists it. The bytes come only from its download link. */
export interface AttachmentInfo {
  id: number;
  kind: AttachmentKind;
  name: string;
  contentType: string;
  size: number;
  restricted: boolean;
  uploadedByName: string;
  createdAt: string;
  /** May the caller download it (restricted ones: uploader and deployers only). */
  canDownload: boolean;
  /** May the caller remove it. */
  canDelete: boolean;
}
