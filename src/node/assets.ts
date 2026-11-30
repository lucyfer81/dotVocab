import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { getMimeType } from "hono/utils/mime";
import type { Assets } from "../platform";

// public/ 目前只有这两个 HTML 页面，路由与 Workers Assets 的 clean URL 一致。
const redirects = new Map([
  ["/index.html", "/"], ["/index", "/"], ["/index/", "/"],
  ["/admin.html", "/admin"], ["/admin/", "/admin"],
]);

export async function fileAssets(directory: string): Promise<Assets> {
  const root = await realpath(directory);

  async function load(pathname: string) {
    try {
      const path = await realpath(join(root, pathname));
      // 不向 public/ 之外的路径（包括软链接）提供文件。
      const local = relative(root, path);
      if (!local || local === ".." || local.startsWith(`..${sep}`) || local.split(sep).some(part => part.startsWith("."))) {
        return null;
      }
      return await readFile(path);
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code === "ENOENT" || code === "ENOTDIR" || code === "EISDIR") return null;
      throw error;
    }
  }

  return {
    async fetch(request) {
      if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
      const url = new URL(request.url);
      let pathname: string;
      try {
        pathname = decodeURIComponent(url.pathname);
      } catch {
        return new Response(null, { status: 400 });
      }
      if (pathname.includes("\0") || pathname.includes("\\") || pathname.startsWith("//")) {
        return new Response(null, { status: 400 });
      }
      const redirect = redirects.get(pathname);
      if (redirect) return new Response(null, { status: 307, headers: { Location: redirect + url.search } });

      let filename = pathname === "/" ? "/index.html" : pathname === "/admin" ? "/admin.html" : pathname;
      let bytes = await load(filename);
      if (bytes === null) {
        filename = "/index.html";
        bytes = await load(filename);
      }
      if (bytes === null) return new Response(null, { status: 404 });

      const etag = `"${createHash("sha256").update(bytes).digest("hex")}"`;
      const headers = new Headers({
        "Content-Type": getMimeType(filename) ?? "application/octet-stream",
        "Cache-Control": "public, max-age=0, must-revalidate",
        ETag: etag,
      });
      const matches = request.headers.get("If-None-Match")?.split(",")
        .some(tag => tag.trim() === "*" || tag.trim().replace(/^W\//, "") === etag);
      if (matches) return new Response(null, { status: 304, headers });
      return new Response(request.method === "HEAD" ? null : bytes, { headers });
    },
  };
}

export async function rewriteManifest(page: Response, href: string) {
  // index.html 的 manifest link 由本项目维护。
  const html = (await page.text()).replace(
    /(<link rel="manifest" href=")[^"]+"/,
    `$1${href}"`,
  );
  const headers = new Headers(page.headers);
  headers.delete("Content-Length");
  return new Response(html, { status: page.status, headers });
}
