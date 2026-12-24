// Kept outside the bundle so it can run before the first paint without an
// inline script. src/ui/theme.ts uses the same key and attribute.
(function () {
  var saved = null;

  try {
    saved = localStorage.getItem("commitopsy-theme");
  } catch (_) {
    // Storage can be blocked. The system theme is used instead.
  }

  var dark =
    saved === "dark" ||
    (saved !== "light" &&
      matchMedia("(prefers-color-scheme: dark)").matches);

  document.documentElement.dataset.theme = dark ? "dark" : "light";
})();
