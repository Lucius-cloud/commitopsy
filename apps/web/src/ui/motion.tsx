import { LazyMotion, MotionConfig } from "motion/react";
import type { ReactNode } from "react";

const features = () =>
  import("./motion-features").then(({ default: loaded }) => loaded);

/**
 * For what has to be stopped halfway or follow the scrollbar. Everything else
 * moves with CSS. Without motion, things are simply where they end up.
 */
export const Moving = ({ children }: { children: ReactNode }) => (
  <LazyMotion features={features} strict>
    <MotionConfig reducedMotion="user">{children}</MotionConfig>
  </LazyMotion>
);
