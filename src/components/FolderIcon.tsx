import React from "react";

interface FolderIconProps {
  size?: number;
  color?: string;
  muted?: boolean;
  className?: string;
}

/**
 * Classic Windows-style standing yellow folder icon (matches Explorer habit).
 * Supports custom pin colors while keeping the same clean bordered flat look.
 */
export const FolderIcon: React.FC<FolderIconProps> = ({
  size = 18,
  color,
  muted = false,
  className = "shrink-0",
}) => {
  const stroke = muted
    ? "currentColor"
    : color || "var(--tf-folder)";
  const backFill = muted
    ? "none"
    : color
      ? `color-mix(in srgb, ${color} 32%, transparent)`
      : "var(--tf-folder-tab)";
  const frontFill = muted
    ? "none"
    : color
      ? `color-mix(in srgb, ${color} 18%, transparent)`
      : "var(--tf-folder-fill)";

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      style={{ opacity: muted ? 0.65 : 1 }}
    >
      {/* Back standing folder body + top tab */}
      <path
        d="M3.5 5.2C3.5 4.26 4.26 3.5 5.2 3.5H9.2L11 5.6H18.8C19.74 5.6 20.5 6.36 20.5 7.3V18.8C20.5 19.74 19.74 20.5 18.8 20.5H5.2C4.26 20.5 3.5 19.74 3.5 18.8V5.2Z"
        fill={backFill}
        stroke={stroke}
        strokeWidth="1.45"
        strokeLinejoin="round"
      />
      {/* Front flat flap (classic subtle vertical Explorer crease) */}
      <rect
        x="3.5"
        y="7.4"
        width="17"
        height="13.1"
        rx="1.2"
        fill={frontFill}
        stroke={stroke}
        strokeWidth="1.45"
      />
    </svg>
  );
};
