import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { DocumentError, looksLikePdf, prepareDocument } from "./documentService";

const pdf = (body = "1 0 obj << >> endobj") => Buffer.from(`%PDF-1.7\n${body}\n${"x".repeat(80)}\ntrailer << >>\n%%EOF\n`);
const png = (w = 40, h = 30) => sharp({ create: { width: w, height: h, channels: 3, background: "#123456" } }).png().toBuffer();

describe("prepareDocument", () => {
  it("keeps a PDF byte for byte; re-encodes images to WebP; random keys", async () => {
    const p = await prepareDocument("license", pdf());
    expect(p.contentType).toBe("application/pdf");
    expect(p.data.equals(pdf())).toBe(true);
    expect(p.key).toMatch(/^agent-docs\/[0-9a-f]{32}\.bin$/);
    expect(p.sha256).toMatch(/^[0-9a-f]{64}$/);

    const img = await prepareDocument("commercial_registration", await png());
    expect(img.contentType).toBe("image/webp");
    expect((await sharp(img.data).metadata()).format).toBe("webp");
    expect(img.key).not.toBe(p.key);
  });

  it("shrinks a logo to 512 px", async () => {
    const logo = await prepareDocument("logo", await png(2000, 1000));
    const meta = await sharp(logo.data).metadata();
    expect(Math.max(meta.width!, meta.height!)).toBe(512);
  });

  it("refuses a PDF logo, broken PDFs, other formats, empty and oversized files", async () => {
    const code = async (kind: Parameters<typeof prepareDocument>[0], data: Buffer) => {
      try {
        await prepareDocument(kind, data);
        return "ok";
      } catch (e) {
        return e instanceof DocumentError ? e.code : "other";
      }
    };
    expect(await code("logo", pdf())).toBe("document_unsupported");
    expect(await code("license", Buffer.from("%PDF-1.7 truncated without trailer"))).toBe("document_invalid");
    expect(await code("license", Buffer.from("GIF89a" + "x".repeat(100)))).toBe("document_invalid");
    expect(await code("license", await sharp({ create: { width: 10, height: 10, channels: 3, background: "#000" } }).gif().toBuffer())).toBe("document_unsupported");
    expect(await code("other", Buffer.alloc(0))).toBe("document_invalid");
    expect(await code("other", Buffer.alloc(10 * 1024 * 1024 + 1))).toBe("document_too_large");
  });

  it("looksLikePdf needs the header and the trailer marker", () => {
    expect(looksLikePdf(pdf())).toBe(true);
    expect(looksLikePdf(Buffer.from(`%PDF-1.4 ${"x".repeat(100)}`))).toBe(false);
    expect(looksLikePdf(Buffer.from(`<html>%PDF-1.4 ${"x".repeat(100)} %%EOF`))).toBe(false);
  });
});
