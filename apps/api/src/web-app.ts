import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import express, { Router } from "express";

/** Where the web workspace puts its build. */
export const webBuildFolder = resolve(import.meta.dirname, "../../web/dist");

/**
 * Serves the built web app from the API's own origin, so session cookies stay
 * first-party. Mount it after every API route.
 */
export function createWebAppRouter(folder: string): Router {
  const page = join(folder, "index.html");

  if (!existsSync(page)) {
    throw new Error("The web app is not built. Run: npm run build");
  }

  const router = Router();

  // Build output has a content hash in each file name.
  router.use(
    "/assets",
    express.static(join(folder, "assets"), {
      immutable: true,
      maxAge: "1y",
      index: false
    })
  );
  router.use(express.static(folder, { index: false }));

  // The web app does its own routing, so every page address gets its document.
  // The API, health checks and missing files keep their JSON 404.
  router.get("/{*path}", (req, res, next) => {
    if (
      /^\/(api|health|assets)(\/|$)/i.test(req.path) ||
      !req.accepts("html")
    ) {
      next();
      return;
    }

    res.set("Cache-Control", "no-cache").sendFile(page);
  });

  return router;
}
