
import type { RequestHandler } from "express";
import { fromNodeHeaders } from "better-auth/node";

import type { auth } from "../auth.js";
import { RequestLimiter } from "./rate-limit.js";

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

// Every router creates its own handler. They share one limit per person.
const limiters = new WeakMap<typeof auth, RequestLimiter>();

function limiterFor(authInstance: typeof auth): RequestLimiter {
  const limiter =
    limiters.get(authInstance) ?? new RequestLimiter();

  limiters.set(authInstance, limiter);

  return limiter;
}

export function createRequireAuth(
  authInstance: typeof auth
): RequestHandler {
  const limiter = limiterFor(authInstance);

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

      // Counted per person and not per address, which an office can share.
      const secondsToWait = limiter.secondsToWait(session.user.id);

      if (secondsToWait > 0) {
        res
          .status(429)
          .set("Retry-After", String(secondsToWait))
          .json({
            error: "too_many_requests"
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
