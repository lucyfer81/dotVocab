import { Hono } from "hono";
import { kid } from "./kid";
import { admin } from "./admin";
import { tts } from "./tts";
import type { Env } from "./platform";

type RewriteManifest = (page: Response, href: string) => Response | Promise<Response>;

export function createApp(rewriteManifest: RewriteManifest) {
  const app = new Hono<{ Bindings: Env }>();

  app.get("/api/health", (c) => c.json({ ok: true }));
  app.route("/api", kid);
  app.route("/api/admin", admin);
  app.route("/api", tts);

  // API 空间内的未知路径/方法统一 JSON 404，避免落到 SPA。
  app.all("/api/*", (c) => c.json({ error: "not_found" }, 404));

  for (const slug of ["xct", "lcl"]) {
    app.get(`/${slug}`, async (c) => {
      const pageUrl = new URL("/", c.req.url);
      const page = await c.env.ASSETS.fetch(new Request(pageUrl));
      if (!page.ok) return page;

      const response = await rewriteManifest(page, `/manifest-${slug}.json`);
      response.headers.delete("ETag");
      return response;
    });
  }

  app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));
  return app;
}
