import { readdir, stat } from "node:fs/promises";
import path from "node:path";

/**
 * Upload quota (staging, docs/deploy/staging.md): the total size of UPLOAD_DIR + PRIVATE_UPLOAD_DIR may not
 * pass UPLOAD_QUOTA_MB. Uploads keep their normal rules (type, 10 MB each); this adds the total. The usage is
 * measured from disk (cached for a minute, plus what this process wrote since) and a warning is logged when
 * it crosses 80 %.
 */

export class StorageQuotaError extends Error {
  constructor() {
    super("storage_quota_exceeded");
  }
}

export const QUOTA_WARNING_RATIO = 0.8;
const MEASURE_EVERY_MS = 60_000;

async function dirSize(dir: string): Promise<number> {
  let total = 0;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return 0; // not created yet
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) total += await dirSize(p);
    else if (e.isFile()) total += (await stat(p)).size;
  }
  return total;
}

export class UploadQuota {
  private used: number | null = null;
  private measuredAt = 0;
  private warned = false;

  constructor(
    private readonly dirs: string[],
    readonly limitBytes: number,
    private readonly warn: (message: string) => void = (m) => console.warn(m),
    private readonly now: () => number = Date.now,
  ) {}

  async usage(): Promise<number> {
    if (this.used === null || this.now() - this.measuredAt > MEASURE_EVERY_MS) {
      let total = 0;
      for (const d of this.dirs) total += await dirSize(path.resolve(d));
      this.used = total;
      this.measuredAt = this.now();
      this.checkWarning();
    }
    return this.used;
  }

  /** Throws StorageQuotaError when `bytes` more would pass the limit; otherwise counts them. */
  async reserve(bytes: number): Promise<void> {
    const used = await this.usage();
    if (used + bytes > this.limitBytes) throw new StorageQuotaError();
    this.used = used + bytes;
    this.checkWarning();
  }

  private checkWarning() {
    const ratio = (this.used ?? 0) / this.limitBytes;
    if (ratio >= QUOTA_WARNING_RATIO && !this.warned) {
      this.warned = true;
      this.warn(`WARNING: uploads use ${Math.round(ratio * 100)} % of the ${Math.round(this.limitBytes / 1048576)} MB quota (UPLOAD_QUOTA_MB).`);
    }
    if (ratio < QUOTA_WARNING_RATIO) this.warned = false;
  }
}

/** The same storage, with every `put` counted against the quota first. */
export function withQuota<T extends { put(key: string, data: Buffer, ...rest: never[]): Promise<unknown> }>(storage: T, quota: UploadQuota): T {
  return new Proxy(storage, {
    get(target, prop, receiver) {
      if (prop === "put") {
        return async (key: string, data: Buffer, ...rest: unknown[]) => {
          await quota.reserve(data.length);
          return (target.put as (...a: unknown[]) => Promise<unknown>).call(target, key, data, ...rest);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
