/**
 * Returns a path inside this app, or "/" for anything else.
 *
 * The value comes from the address bar, so without this check a crafted link
 * could send people to another site after they sign in.
 */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/")) return "/";

  try {
    const url = new URL(value, window.location.origin);
    const path = url.pathname + url.search + url.hash;

    return url.origin === window.location.origin &&
      !path.startsWith("//") &&
      !url.pathname.startsWith("/sign-in")
      ? path
      : "/";
  } catch {
    return "/";
  }
}
