import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { decryptBuffer, encryptBuffer } from "./cryptoService";
import { InvalidStorageKeyError, STORAGE_KEY } from "./storageService";

/**
 * Private files (SPEC §13): agent documents now; payment proofs, deal evidence and due-diligence
 * records later. Never served by a URL: callers read them through an authorized, audited
 * endpoint. Everything is encrypted at rest (AES-256-GCM, `ENCRYPTION_KEY`), so a copy of the
 * folder (e.g. a backup) reveals nothing without the key. Keys are server-generated.
 */
export interface PrivateStorage {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  /** Unknown keys are ignored. */
  remove(key: string): Promise<void>;
}

/** On the VPS disk under PRIVATE_UPLOAD_DIR (outside UPLOAD_DIR; neither Express nor Caddy serves it). */
export class EncryptedDiskStorage implements PrivateStorage {
  private readonly root: string;

  constructor(
    rootDir: string,
    private readonly key: () => Buffer,
  ) {
    this.root = path.resolve(rootDir);
  }

  private fileFor(key: string): string {
    if (!STORAGE_KEY.test(key)) throw new InvalidStorageKeyError();
    const file = path.resolve(this.root, key);
    if (!file.startsWith(this.root + path.sep)) throw new InvalidStorageKeyError();
    return file;
  }

  async put(key: string, data: Buffer): Promise<void> {
    const file = this.fileFor(key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, encryptBuffer(data, this.key()), { flag: "wx" }); // never overwrite
  }

  async get(key: string): Promise<Buffer> {
    return decryptBuffer(await readFile(this.fileFor(key)), this.key());
  }

  async remove(key: string): Promise<void> {
    if (!STORAGE_KEY.test(key)) return;
    await rm(this.fileFor(key), { force: true });
  }
}

/** The private folder must not be inside the public one (or the other way round): checked at startup. */
export function assertSeparateDirs(publicDir: string, privateDir: string): void {
  const pub = path.resolve(publicDir) + path.sep;
  const priv = path.resolve(privateDir) + path.sep;
  if (pub === priv || priv.startsWith(pub) || pub.startsWith(priv)) {
    throw new Error("PRIVATE_UPLOAD_DIR must be outside UPLOAD_DIR (private files are never served).");
  }
}
