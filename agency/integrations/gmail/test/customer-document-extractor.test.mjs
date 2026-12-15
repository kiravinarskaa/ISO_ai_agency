import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { extractCustomerDocument } from "../customer-document-extractor.mjs";

test("customer text attachments become readable text evidence", async () => {
  const text = await extractCustomerDocument(Buffer.from("Systems: Microsoft 365\nLocations: Tashkent", "utf8"), "scope.txt");
  assert.match(text, /Microsoft 365/);
  assert.match(text, /Tashkent/);
});

test("customer document extractor rejects unsupported and disguised files", async () => {
  await assert.rejects(extractCustomerDocument(Buffer.from("binary"), "run.exe"), /CUSTOMER_DOCUMENT_TYPE_UNSUPPORTED/);
  await assert.rejects(extractCustomerDocument(Buffer.from("not a PDF"), "scope.pdf"), /CUSTOMER_PDF_INVALID/);
});

test("customer PDF text is extracted without executing or following document content", async () => {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    "<< /Length 58 >>\nstream\nBT /F1 18 Tf 20 80 Td (Client scope: Microsoft 365) Tj ET\nendstream",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  const text = await extractCustomerDocument(Buffer.from(pdf), "scope.pdf");
  assert.match(text, /Client scope: Microsoft 365/);
});

test("customer DOCX text is extracted from a real Word package", async t => {
  const require = createRequire(import.meta.url);
  const mammothEntry = require.resolve("mammoth");
  const fixture = path.resolve(path.dirname(mammothEntry), "..", "test", "test-data", "single-paragraph.docx");
  if (!fs.existsSync(fixture)) return t.skip("Mammoth package does not include its fixture files");
  const text = await extractCustomerDocument(fs.readFileSync(fixture), "scope.docx");
  assert.match(text, /Walking on imported air/);
});
