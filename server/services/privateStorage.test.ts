import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { assertSeparateDirs, EncryptedDiskStorage } from "./privateStorage";
import { InvalidStorageKeyError } from "./storageService";

const root = mkdtempSync(path.join(tmpdir(), "aqar-private-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const key = randomBytes(32);

describe("EncryptedDiskStorage", () => {
  const storage = new EncryptedDiskStorage(root, () => key);

  it("stores encrypted bytes and reads them back", async () => {
    const data = Buffer.from("%PDF-1.7 office licence DLS-4471 %%EOF");
    await storage.put("agent-docs/abc123.bin", data);
    const onDisk = readFileSync(path.join(root, "agent-docs", "abc123.bin"));
    expect(onDisk.includes(Buffer.from("DLS-4471"))).toBe(false);
    expect((await storage.get("agent-docs/abc123.bin")).equals(data)).toBe(true);
  });

  it("never overwrites, refuses unsafe keys, and removes files", async () => {
    await storage.put("agent-docs/once.bin", Buffer.from("a"));
    await expect(storage.put("agent-docs/once.bin", Buffer.from("b"))).rejects.toThrow();
    for (const bad of ["../x.bin", "agent-docs/../../x.bin", "/abs.bin", "Agent/X.bin"]) {
      await expect(storage.put(bad, Buffer.from("x"))).rejects.toBeInstanceOf(InvalidStorageKeyError);
    }
    await storage.remove("agent-docs/once.bin");
    expect(readdirSync(path.join(root, "agent-docs"))).not.toContain("once.bin");
    await storage.remove("../nothing.bin"); // ignored
  });

  it("a different key cannot read the files", async () => {
    await storage.put("agent-docs/k.bin", Buffer.from("x"));
    await expect(new EncryptedDiskStorage(root, () => randomBytes(32)).get("agent-docs/k.bin")).rejects.toThrow();
  });
});

describe("assertSeparateDirs", () => {
  it("refuses a private folder inside the public one, the same folder, or the reverse", () => {
    expect(() => assertSeparateDirs("./uploads", "./private-uploads")).not.toThrow();
    expect(() => assertSeparateDirs("./uploads", "./uploads/private")).toThrow();
    expect(() => assertSeparateDirs("./uploads", "./uploads")).toThrow();
    expect(() => assertSeparateDirs("./data/uploads", "./data")).toThrow();
  });
});
