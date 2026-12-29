import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function baseProps(size: number, props: IconProps) {
  const { size: _s, ...rest } = props;
  return {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.75,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const,
    ...rest,
  };
}

export function FlowLogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="9" fill="#18181b" />
      <path
        d="M9 19.5C11.2 15 13.8 12.5 16.5 12.5C19.2 12.5 20.5 16.8 23 12.5"
        stroke="#2dd4bf"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="9" cy="19.5" r="1.9" fill="#ffffff" />
      <circle cx="23" cy="12.5" r="1.9" fill="#2dd4bf" />
    </svg>
  );
}

export function IconChat(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 20, props)}>
      <path d="M21 12a8 8 0 0 1-8 8H7l-4 2 1.2-3.6A8 8 0 1 1 21 12Z" />
    </svg>
  );
}

export function IconCards(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 20, props)}>
      <rect x="4" y="6" width="16" height="14" rx="2.5" />
      <path d="M8 6V4.8A1.8 1.8 0 0 1 9.8 3h8.4A1.8 1.8 0 0 1 20 4.8V14" />
      <path d="M8.5 11.5h7M8.5 15h4.5" />
    </svg>
  );
}

export function IconToday(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 20, props)}>
      <rect x="3.5" y="4.5" width="17" height="16" rx="2.5" />
      <path d="M8 2.8v3.2M16 2.8v3.2M3.5 9.5h17" />
      <path d="m9.2 14.8 1.8 1.8 3.8-3.8" />
    </svg>
  );
}

export function IconMoon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 20, props)}>
      <path d="M20.2 14.6A8.5 8.5 0 1 1 9.4 3.8a6.8 6.8 0 0 0 10.8 10.8Z" />
    </svg>
  );
}

export function IconSliders(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 16, props)}>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9M4 12h4M12 12h8" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="10" cy="12" r="2" />
      <circle cx="9" cy="17" r="2" />
    </svg>
  );
}

export function IconMonitor(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 16, props)}>
      <rect x="3" y="4" width="18" height="12.5" rx="2" />
      <path d="M8.5 20h7M12 16.5V20" />
    </svg>
  );
}

export function IconSpark(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 19, props)}>
      <path d="M12 3.2 13.9 8.9 19.6 10.8 13.9 12.7 12 18.4 10.1 12.7 4.4 10.8 10.1 8.9 12 3.2Z" />
      <path d="M18.5 16.5v3M17 18h3" />
    </svg>
  );
}

export function IconMic(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 19, props)}>
      <rect x="9" y="3.5" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" />
    </svg>
  );
}

export function IconKeyboard(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 19, props)}>
      <rect x="2.5" y="5.5" width="19" height="13" rx="2.5" />
      <path d="M6.5 9.5h.01M10.2 9.5h.01M13.8 9.5h.01M17.5 9.5h.01M6.5 13h.01M10.2 13h.01M13.8 13h.01M17.5 13h.01M8 15.8h8" />
    </svg>
  );
}

export function IconPlus(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 20, props)}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function IconArrowUp(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 18, { ...props, strokeWidth: 2.2 })}>
      <path d="M12 19V5M6.2 10.8 12 5l5.8 5.8" />
    </svg>
  );
}

export function IconCamera(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 17, props)}>
      <path d="M4 8.5A2 2 0 0 1 6 6.5h2l1.4-2h5.2l1.4 2h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-9Z" />
      <circle cx="12" cy="12.5" r="3.2" />
    </svg>
  );
}

export function IconImage(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 17, props)}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <circle cx="9" cy="9.5" r="1.5" />
      <path d="m20.5 15.5-4.8-4.5a1.5 1.5 0 0 0-2.1 0L7 17.5" />
    </svg>
  );
}

export function IconFile(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 16, props)}>
      <path d="M14 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5l-5-5Z" />
      <path d="M14 3.5v5h5M8.5 13h7M8.5 16.5h4.5" />
    </svg>
  );
}

export function IconDownload(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 14, props)}>
      <path d="M12 4v11m0 0-4-4m4 4 4-4M5 19h14" />
    </svg>
  );
}
