import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AudioCache } from "../platform";

export async function fileAudioCache(directory: string): Promise<AudioCache> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const pathFor = (key: string) => join(directory, `${createHash("sha256").update(key).digest("hex")}.mp3`);

  return {
    async get(key) {
      try {
        const bytes = await readFile(pathFor(key));
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
    async put(key, value) {
      const path = pathFor(key);
      const temporary = `${path}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, new Uint8Array(value), { flag: "wx", mode: 0o600 });
        // 同目录原子替换；并发读取不会看到半个 MP3。
        await rename(temporary, path);
      } finally {
        await rm(temporary, { force: true });
      }
    },
  };
}
