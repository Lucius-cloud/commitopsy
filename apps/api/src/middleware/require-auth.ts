
import type { RequestHandler } from "express";
import { fromNodeHeaders } from "better-auth/node";

import type { auth } from "../auth.js";

export type AuthenticatedSession = NonNullable<
  Awaited<ReturnType<typeof auth.api.getSession>>
>;

// Make the verified session available to subsequent Express handlers.
declare global {
  namespace Express {
    interface Request {
      authSession?: AuthenticatedSession;
    }
  }
}

export function createRequireAuth(
  authInstance: typeof auth
): RequestHandler {
  return async (req, res, next) => {
    try {
      const session = await authInstance.api.getSession({
        headers: fromNodeHeaders(req.headers)
      });

      // Missing, expired or invalid sessions cannot access protected routes.
      if (!session) {
        res.status(401).json({
          error: "unauthorized"
        });
        return;
      }

      // Attach only the session verified by Better Auth.
      req.authSession = session;

      next();
    } catch (error) {
      // Let Express handle unexpected infrastructure or database failures.
      next(error);
    }
  };
}
