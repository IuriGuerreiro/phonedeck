import type { SVGProps } from "react";

/** Optical small-size TapFleet mark: two staggered Android silhouettes with a tap dot. */
export function TapFleetLogo(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path
        d="M15.5 5V4a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2H7.5"
        strokeLinecap="butt"
        opacity={0.45}
      />
      <rect x={8.5} y={6} width={12} height={16} rx={2.2} />
      <circle cx={14.5} cy={14} r={2.1} fill="currentColor" stroke="none" />
    </svg>
  );
}
