import path from "node:path";

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_CHARS = 200_000;
const EXTENSIONS = new Set([".pdf", ".docx", ".txt", ".md", ".csv"]);

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function decodeText(buffer) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    fail("CUSTOMER_DOCUMENT_ENCODING_UNSUPPORTED");
  }
}

function validateDocxContainer(buffer) {
  // DOCX is a ZIP container. Check its central directory before Mammoth opens it,
  // preventing encrypted, path-traversing, oversized, or high-entry-count archives.
  const start = Math.max(0, buffer.length - 65_557);
  let end = -1;
  for (let offset = buffer.length - 22; offset >= start; offset--) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) { end = offset; break; }
  }
  if (end < 0) fail("CUSTOMER_DOCX_INVALID");
  const entries = buffer.readUInt16LE(end + 10);
  const directorySize = buffer.readUInt32LE(end + 12);
  const directoryOffset = buffer.readUInt32LE(end + 16);
  if (!entries || entries > 1000 || directoryOffset + directorySize > end) fail("CUSTOMER_DOCX_INVALID");
  let cursor = directoryOffset;
  let uncompressedTotal = 0;
  const names = new Set();
  for (let index = 0; index < entries; index++) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) fail("CUSTOMER_DOCX_INVALID");
    const flags = buffer.readUInt16LE(cursor + 8);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const nameStart = cursor + 46;
    const next = nameStart + nameLength + extraLength + commentLength;
    if (next > buffer.length || flags & 1) fail("CUSTOMER_DOCX_INVALID");
    const name = buffer.toString("utf8", nameStart, nameStart + nameLength).replace(/\\/g, "/");
    if (name.startsWith("/") || name.split("/").includes("..")) fail("CUSTOMER_DOCX_INVALID");
    uncompressedTotal += uncompressedSize;
    if (uncompressedTotal > 25 * 1024 * 1024) fail("CUSTOMER_DOCUMENT_EXPANDED_TOO_LARGE");
    names.add(name);
    cursor = next;
  }
  if (!names.has("[Content_Types].xml") || !names.has("word/document.xml")) fail("CUSTOMER_DOCX_INVALID");
}

/** Extract bounded readable text from allowlisted client evidence formats. */
export async function extractCustomerDocument(buffer, filename) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 1 || buffer.length > MAX_BYTES) fail("CUSTOMER_DOCUMENT_SIZE_INVALID");
  const extension = path.extname(String(filename || "")).toLowerCase();
  if (!EXTENSIONS.has(extension)) fail("CUSTOMER_DOCUMENT_TYPE_UNSUPPORTED");

  let text;
  if ([".txt", ".md", ".csv"].includes(extension)) {
    text = decodeText(buffer);
  } else if (extension === ".pdf") {
    if (buffer.subarray(0, 5).toString("ascii") !== "%PDF-") fail("CUSTOMER_PDF_INVALID");
    let parser;
    try {
      const { PDFParse } = await import("pdf-parse");
      parser = new PDFParse({ data: buffer });
      const result = await parser.getText();
      if ((result.pages || []).length > 100) fail("CUSTOMER_DOCUMENT_PAGE_LIMIT");
      text = result.text;
    } finally {
      await parser?.destroy?.();
    }
  } else {
    if (buffer.length < 4 || buffer.readUInt32LE(0) !== 0x04034b50) fail("CUSTOMER_DOCX_INVALID");
    validateDocxContainer(buffer);
    const mammothModule = await import("mammoth");
    const mammoth = mammothModule.default || mammothModule;
    const result = await mammoth.extractRawText({ buffer });
    text = result.value;
  }
  text = String(text || "").replace(/\u0000/g, "").replace(/\r\n?/g, "\n").trim();
  if (!text) fail("CUSTOMER_DOCUMENT_NO_TEXT");
  return text.length > MAX_TEXT_CHARS ? `${text.slice(0, MAX_TEXT_CHARS)}\n[Extracted text truncated at configured limit.]` : text;
}

export const CUSTOMER_DOCUMENT_LIMITS = Object.freeze({ maxBytes: MAX_BYTES, maxTextChars: MAX_TEXT_CHARS, maxCount: 5, maxTotalBytes: 25 * 1024 * 1024 });
