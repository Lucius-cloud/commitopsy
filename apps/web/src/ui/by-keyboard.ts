/** Whoever works by keyboard gets the finished state at once. */
export const byKeyboard = () =>
  document.activeElement?.matches(":focus-visible") ?? false;
