import { useEffect, useState, type RefObject } from "react";

/** True once an element has come into view, and from then on. */
export function useArrival(
  target: RefObject<HTMLElement | null>,
  { threshold = 0, rootMargin = "0px" }: IntersectionObserverInit = {}
) {
  const [arrived, setArrived] = useState(!("IntersectionObserver" in window));

  useEffect(() => {
    if (arrived || !target.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setArrived(true);
      },
      { threshold, rootMargin }
    );
    observer.observe(target.current);
    return () => observer.disconnect();
  }, [arrived, target, threshold, rootMargin]);

  return arrived;
}
