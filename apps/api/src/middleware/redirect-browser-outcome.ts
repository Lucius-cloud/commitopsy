import type { RequestHandler } from "express";

/** Frontend page that explains the result of connecting GitHub. */
export const GITHUB_CONNECTION_RESULT_PATH = "/github/connection";

const OUTCOME_CODE = /^[a-z0-9_]{1,64}$/;

/**
 * GitHub sends people to the connection callbacks by navigating their
 * browser, so a JSON body would leave them on a page of raw data.
 *
 * For those navigations, a JSON outcome becomes a redirect to the frontend
 * that carries only a stable result code. API clients still receive JSON.
 *
 * This runs before authentication so that an expired session is also
 * redirected. The target is a fixed same-origin path.
 */
export const redirectBrowserOutcome: RequestHandler = (
  req,
  res,
  next
) => {
  res.vary("Accept");

  // JSON is listed first, so it wins unless HTML is explicitly preferred.
  if (req.accepts(["json", "html"]) !== "html") {
    next();
    return;
  }

  res.json = (body: unknown) => {
    const { error, status, repositorySync } =
      (body ?? {}) as Record<string, unknown>;

    const params = new URLSearchParams();
    const code = error ?? status;

    params.set(
      error === undefined ? "status" : "error",
      typeof code === "string" && OUTCOME_CODE.test(code)
        ? code
        : "github_connection_failed"
    );

    if (
      (repositorySync as { status?: unknown } | undefined)
        ?.status === "pending"
    ) {
      params.set("sync", "pending");
    }

    res.redirect(
      303,
      `${GITHUB_CONNECTION_RESULT_PATH}?${params.toString()}`
    );

    return res;
  };

  next();
};
