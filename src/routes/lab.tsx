import { createFileRoute, lazyRouteComponent, notFound } from "@tanstack/react-router";
export const Route = createFileRoute("/lab")({
  beforeLoad: () => {
    if (!import.meta.env.DEV) notFound({ throw: true });
  },
  component: import.meta.env.DEV
    ? lazyRouteComponent(() => import("../features/motion-lab/MotionLab"), "MotionLab")
    : () => null,
});
