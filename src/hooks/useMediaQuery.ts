import { useEffect, useState } from "react";

/**
 * Whether the viewport matches a media query, kept live.
 *
 * The admin home is two layouts of the same job: the phone dashboard (unchanged) and the
 * laptop workspace. This hook is how the route picks one, so the choice follows a window
 * resize instead of being frozen at the first render.
 */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(query).matches
      : false,
  );

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener("change", update);
    // Some embedded browsers fire the resize without the list's own change event; reading the
    // list on resize keeps the layout in step with the window either way.
    window.addEventListener("resize", update);
    return () => {
      list.removeEventListener("change", update);
      window.removeEventListener("resize", update);
    };
  }, [query]);

  return matches;
}
