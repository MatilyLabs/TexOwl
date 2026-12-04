import React from 'react';

/**
 * Theme-aware TexOwl lockup. The wordmark stays one ink color while the
 * owl's eyes and beak use the application's semantic accent colors.
 */
export default function TexOwlLogo({ className = '', title = 'TexOwl' }) {
  return (
    <svg
      className={className}
      viewBox="0 0 1240 320"
      role="img"
      aria-label={title}
      preserveAspectRatio="xMinYMid meet"
    >
      <title>{title}</title>
      <g transform="translate(10 16) scale(.5625)">
        <path
          fill="currentColor"
          d="M182 52h-25c-44 0-68 27-68 74v48c0 32-12 47-42 56l-17 5v42l17 5c30 9 42 24 42 56v48c0 47 24 74 68 74h25v-50h-15c-18 0-27-10-27-31v-50c0-35-14-59-43-73 29-14 43-38 43-73v-50c0-21 9-31 27-31h15V52Z"
        />
        <path
          fill="currentColor"
          d="M458 52h25c44 0 68 27 68 74v48c0 32 12 47 42 56l17 5v42l-17 5c-30 9-42 24-42 56v48c0 47-24 74-68 74h-25v-50h15c18 0 27-10 27-31v-50c0-35 14-59 43-73-29-14-43-38-43-73v-50c0-21-9-31-27-31h-15V52Z"
        />
        <circle cx="247" cy="232" r="37" fill="none" stroke="rgb(var(--accent))" strokeWidth="14" />
        <circle cx="393" cy="232" r="37" fill="none" stroke="rgb(var(--accent))" strokeWidth="14" />
        <circle cx="247" cy="232" r="11" fill="currentColor" />
        <circle cx="393" cy="232" r="11" fill="currentColor" />
        <path d="M320 279h32l-32 57-32-57h32Z" fill="rgb(var(--warn))" />
      </g>
      <text
        x="403"
        y="223"
        fill="currentColor"
        fontFamily="Times New Roman, Times, serif"
        fontSize="210"
        fontWeight="400"
        letterSpacing="-5"
      >
        TeXOwl
      </text>
    </svg>
  );
}
