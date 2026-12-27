import type { ComponentType, ReactNode } from "react";

export type DrawingIconProps = { size?: number };
export type DrawingIcon = ComponentType<DrawingIconProps>;

function IconFrame({ size = 19, children }: DrawingIconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const TrendLineIcon: DrawingIcon = ({ size }) => (
  <IconFrame size={size}>
    <path d="M4.63 13.84 15.37 6.16" />
    <circle cx="3" cy="15" r="2" />
    <circle cx="17" cy="5" r="2" />
  </IconFrame>
);

export const RayIcon: DrawingIcon = ({ size }) => (
  <IconFrame size={size}>
    <path d="M4.3 15.7 7.7 12.3M10.3 9.7 18 2" />
    <circle cx="3" cy="17" r="1.85" />
    <circle cx="9" cy="11" r="1.85" />
  </IconFrame>
);

export const HorizontalLineIcon: DrawingIcon = ({ size }) => (
  <IconFrame size={size}>
    <path d="M2 10h6m4 0h6" />
    <circle cx="10" cy="10" r="2" />
  </IconFrame>
);

export const VerticalLineIcon: DrawingIcon = ({ size }) => (
  <IconFrame size={size}>
    <path d="M10 2v6m0 4v6" />
    <circle cx="10" cy="10" r="2" />
  </IconFrame>
);

export const RectangleIcon: DrawingIcon = ({ size }) => (
  <IconFrame size={size}>
    <rect x="2" y="4.5" width="16" height="11" rx=".4" />
  </IconFrame>
);

export const RotatedRectangleIcon: DrawingIcon = ({ size }) => (
  <IconFrame size={size}>
    <rect x="2" y="6" width="16" height="8" transform="rotate(-28 10 10)" rx=".3" />
  </IconFrame>
);

export const ArrowIcon: DrawingIcon = ({ size }) => (
  <IconFrame size={size}>
    <path d="M3 17 14 6" />
    <path d="M17.5 2.5 15 11 9 5Z" fill="currentColor" stroke="none" />
  </IconFrame>
);

export const ParallelChannelIcon: DrawingIcon = ({ size }) => (
  <IconFrame size={size}>
    <path d="M2.5 16 17.5 9.5M2.5 10.5 17.5 4" />
  </IconFrame>
);

export const FibonacciIcon: DrawingIcon = ({ size }) => (
  <IconFrame size={size}>
    <path d="M3 4h14M3 8h14M3 12h14M3 16h14" />
    <path d="m4 16 5-12" strokeWidth="1.2" />
    <circle cx="4" cy="16" r="1" fill="currentColor" stroke="none" />
  </IconFrame>
);

export const PriceLabelIcon: DrawingIcon = ({ size }) => (
  <IconFrame size={size}>
    <path d="M3 15V4a1 1 0 0 1 1-1h13a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H8l-3.6 3.6" />
    <circle cx="3" cy="17" r="2" />
  </IconFrame>
);

export const PriceNoteIcon: DrawingIcon = ({ size }) => (
  <IconFrame size={size}>
    <rect x="2.5" y="1.5" width="15" height="11" rx="1" />
    <path d="M10 12.5V15" />
    <circle cx="10" cy="17" r="2" />
    <path
      d="M12.1 4.9C11 4 7.9 4 7.9 5.7c0 1.8 4.2.9 4.2 2.7 0 1.6-3 1.8-4.3.7M10 3.5v7"
      strokeWidth="1.2"
    />
  </IconFrame>
);

export const LongRiskRewardIcon: DrawingIcon = ({ size }) => (
  <IconFrame size={size}>
    <rect x="1.5" y="3" width="9" height="14" rx="1" />
    <path d="M1.5 12h9" />
    <path d="M2 4h8v8H2Z" stroke="none" fill="currentColor" fillOpacity=".32" />
    <path d="M15.5 16V4m-3 3 3-3 3 3" />
  </IconFrame>
);

export const ShortRiskRewardIcon: DrawingIcon = ({ size }) => (
  <IconFrame size={size}>
    <rect x="1.5" y="3" width="9" height="14" rx="1" />
    <path d="M1.5 8h9" />
    <path d="M2 8h8v8H2Z" stroke="none" fill="currentColor" fillOpacity=".32" />
    <path d="M15.5 4v12m-3-3 3 3 3-3" />
  </IconFrame>
);

export const PlanPriceIcon: DrawingIcon = ({ size }) => (
  <IconFrame size={size}>
    <path d="M2 6V3h3m10 0h3v3M2 14v3h3m10 0h3v-3" />
    <path d="M5 8h10M5 12h7" />
  </IconFrame>
);
