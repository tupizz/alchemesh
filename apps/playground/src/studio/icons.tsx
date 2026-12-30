import type { SVGProps } from "react";

/** One set: 16 px, 1.5 px strokes, recoloured by the text colour. */
const Icon = ({ children, ...props }: SVGProps<SVGSVGElement>) => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
    {children}
  </svg>
);

export const Projects = () => (
  <Icon>
    <path d="M1.75 12V4c0-.55.45-1 1-1h3.1l1.6 1.75h5.8c.55 0 1 .45 1 1V12c0 .55-.45 1-1 1H2.75c-.55 0-1-.45-1-1Z" />
  </Icon>
);
export const Code = () => (
  <Icon>
    <path d="M5.25 4.5 1.75 8l3.5 3.5M10.75 4.5l3.5 3.5-3.5 3.5M9.25 3l-2.5 10" />
  </Icon>
);
export const Image = () => (
  <Icon>
    <rect x="2" y="2.75" width="12" height="10.5" rx="1.25" />
    <circle cx="5.6" cy="6.1" r="1.1" />
    <path d="m2.5 11.5 3.4-3 2.3 2 2.6-2.9 3 3.2" />
  </Icon>
);
export const Plus = () => (
  <Icon>
    <path d="M8 3v10M3 8h10" />
  </Icon>
);
export const File = () => (
  <Icon>
    <path d="M9.25 1.75h-5c-.55 0-1 .45-1 1v10.5c0 .55.45 1 1 1h7.5c.55 0 1-.45 1-1v-8ZM9.25 1.75v3.5h3.5M8 12V7.75M6 9.5l2-2 2 2" />
  </Icon>
);
export const Duplicate = () => (
  <Icon>
    <rect x="5.75" y="5.75" width="7.5" height="7.5" rx="1.25" />
    <path d="M10.25 3.75v-.5c0-.3-.2-.5-.5-.5h-6.5c-.3 0-.5.2-.5.5v6.5c0 .3.2.5.5.5h.5" />
  </Icon>
);
export const Trash = () => (
  <Icon>
    <path d="M2.75 4.25h10.5M6 4V2.75h4V4M4 4.5l.6 8.25h6.8L12 4.5M6.75 7v3.25M9.25 7v3.25" />
  </Icon>
);
export const Eye = () => (
  <Icon>
    <path d="M1.5 8S4 3.75 8 3.75 14.5 8 14.5 8 12 12.25 8 12.25 1.5 8 1.5 8Z" />
    <circle cx="8" cy="8" r="1.9" />
  </Icon>
);
export const EyeOff = () => (
  <Icon>
    <path d="M2 6.5c1.4 1.7 3.4 2.9 6 2.9s4.6-1.2 6-2.9M3.7 8.5 2.6 10.2M6.5 9.3l-.4 2M9.5 9.3l.4 2M12.3 8.5l1.1 1.7" />
  </Icon>
);
export const Part = () => (
  <Icon>
    <path d="M8 1.75 13.5 4.9v6.2L8 14.25 2.5 11.1V4.9L8 1.75ZM2.75 5 8 8l5.25-3M8 8v6" />
  </Icon>
);
export const Chevron = () => (
  <Icon>
    <path d="m6.25 4.5 3.5 3.5-3.5 3.5" />
  </Icon>
);
export const Send = () => (
  <Icon>
    <path d="M8 13V3.25M3.75 7.25 8 3l4.25 4.25" />
  </Icon>
);
export const Stop = () => (
  <Icon>
    <rect x="4.25" y="4.25" width="7.5" height="7.5" rx="1.25" fill="currentColor" stroke="none" />
  </Icon>
);
export const Play = () => (
  <Icon>
    <path d="M5.5 3.7v8.6c0 .4.4.6.7.4l6.7-4.3c.3-.2.3-.6 0-.8L6.2 3.3c-.3-.2-.7 0-.7.4Z" fill="currentColor" stroke="none" />
  </Icon>
);
export const Invite = () => (
  <Icon>
    <circle cx="6.25" cy="5.25" r="2.5" />
    <path d="M1.75 13c.3-2.5 2-4 4.5-4s4.2 1.5 4.5 4M12.75 5v4M10.75 7h4" />
  </Icon>
);
export const Key = () => (
  <Icon>
    <circle cx="5.25" cy="10.75" r="2.75" />
    <path d="m7.25 8.75 5.5-5.5M10.5 5.5l2 2" />
  </Icon>
);
export const Check = () => (
  <Icon>
    <path d="m3.5 8.5 3 3 6-7" />
  </Icon>
);
export const Broken = () => (
  <Icon>
    <path d="M8 2.5 14.25 13.25H1.75ZM8 6.5v3M8 11.4v.01" />
  </Icon>
);
export const Cross = () => (
  <Icon>
    <path d="m4.25 4.25 7.5 7.5M11.75 4.25l-7.5 7.5" />
  </Icon>
);
export const Frame = () => (
  <Icon>
    <path d="M2.75 5.5V3.75a1 1 0 0 1 1-1H5.5M10.5 2.75h1.75a1 1 0 0 1 1 1V5.5M13.25 10.5v1.75a1 1 0 0 1-1 1H10.5M5.5 13.25H3.75a1 1 0 0 1-1-1V10.5" />
    <rect x="5.75" y="5.75" width="4.5" height="4.5" rx=".75" />
  </Icon>
);
export const Perspective = () => (
  <Icon>
    <path d="M1.75 12.5 5 4h6l3.25 8.5ZM8 4v8.5M3.4 8.25h9.2" />
  </Icon>
);
export const Wire = () => (
  <Icon>
    <circle cx="8" cy="8" r="5.75" />
    <path d="M2.25 8h11.5M8 2.25c-3.3 3.2-3.3 8.3 0 11.5M8 2.25c3.3 3.2 3.3 8.3 0 11.5" />
  </Icon>
);
export const Solid = () => (
  <Icon>
    <circle cx="8" cy="8" r="6.25" fill="currentColor" stroke="none" />
  </Icon>
);
export const Material = () => (
  <Icon>
    <circle cx="8" cy="8" r="5.75" />
    <path d="M8 2.25a5.75 5.75 0 0 1 0 11.5Z" fill="currentColor" stroke="none" />
  </Icon>
);
export const GitHub = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <path d="M8 .7a7.5 7.5 0 0 0-2.37 14.62c.38.07.51-.16.51-.36v-1.26c-2.09.45-2.53-1-2.53-1-.34-.87-.83-1.1-.83-1.1-.68-.47.05-.46.05-.46.75.05 1.15.77 1.15.77.67 1.15 1.75.82 2.18.62.07-.48.26-.82.48-1-1.67-.19-3.42-.83-3.42-3.71 0-.82.29-1.49.77-2.01-.08-.19-.33-.96.07-1.99 0 0 .63-.2 2.06.77a7.2 7.2 0 0 1 3.76 0c1.43-.97 2.06-.77 2.06-.77.4 1.03.15 1.8.07 1.99.48.52.77 1.19.77 2.01 0 2.89-1.76 3.52-3.43 3.71.27.23.51.69.51 1.39v2.06c0 .2.13.44.51.36A7.5 7.5 0 0 0 8 .7Z" />
  </svg>
);
export const Search = () => (
  <Icon>
    <circle cx="7" cy="7" r="4.25" />
    <path d="m10.25 10.25 3.25 3.25" />
  </Icon>
);
export const Pause = () => (
  <Icon>
    <path d="M5.75 3.5v9M10.25 3.500v9" strokeWidth="2.25" />
  </Icon>
);
export const Undo = () => (
  <Icon>
    <path d="M5.75 3 2.75 6l3 3M3 6h6.25a3.75 3.75 0 0 1 0 7.5H6" />
  </Icon>
);
export const Redo = () => (
  <Icon>
    <path d="m10.25 3 3 3-3 3M13 6H6.75a3.75 3.75 0 0 0 0 7.5H10" />
  </Icon>
);
export const Talk = () => (
  <Icon>
    <path d="M2.75 3.25h10.5v7.5H7.5L4.75 13.250v-2.5h-2zM5.5 6h5M5.5 8.250h3" />
  </Icon>
);
export const Download = () => (
  <Icon>
    <path d="M8 2.5v7.25M4.75 6.75 8 10l3.25-3.25M2.75 13.25h10.5" />
  </Icon>
);
export const Link = () => (
  <Icon>
    <path d="M6.75 9.25a2.75 2.75 0 0 0 3.9 0l2.3-2.3a2.75 2.75 0 0 0-3.9-3.9l-.8.8M9.25 6.75a2.75 2.75 0 0 0-3.9 0l-2.3 2.3a2.75 2.75 0 0 0 3.9 3.9l.8-.8" />
  </Icon>
);
export const Move = () => (
  <Icon>
    <path d="M8 1.75v12.5M1.75 8h12.5M6.25 3.5 8 1.75 9.75 3.5M6.25 12.5 8 14.25l1.75-1.75M3.5 6.25 1.75 8 3.5 9.75M12.5 6.25 14.25 8 12.5 9.75" />
  </Icon>
);
export const Rotate = () => (
  <Icon>
    <path d="M13.25 8A5.25 5.25 0 1 1 11.5 4.1M11.75 1.75v2.75H9" />
  </Icon>
);
export const Pose = () => (
  <Icon>
    <circle cx="8" cy="3" r="1.5" />
    <path d="M2 5.5 8 7l6-1.5M8 7v3.25M4.75 14.25 8 10.25l3.25 4" />
  </Icon>
);
export const Scale = () => (
  <Icon>
    <rect x="2.25" y="8.25" width="5.5" height="5.5" rx=".75" />
    <path d="M9 7l4.5-4.5M10 2.25h3.750V6" />
  </Icon>
);
export const Camera = () => (
  <Icon>
    <rect x="1.75" y="4.25" width="8.5" height="7.5" rx="1.25" />
    <path d="m10.25 7 4-2.25v6.5l-4-2.25" />
  </Icon>
);
/** The keys of a motion, one under the other. */
export const Keyframes = () => (
  <Icon>
    <path d="m5 1.75 2.75 2.75L5 7.25 2.25 4.5ZM11 8.75l2.75 2.75L11 14.25 8.25 11.5ZM10 4.5h4M2 11.5h4" />
  </Icon>
);
/** A value that goes from one key up to the next. */
export const Curve = () => (
  <Icon>
    <path d="M4.5 12C9 12 7 4 11.5 4M4.5 12a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0ZM14.5 4a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Z" />
  </Icon>
);
/** The way from a key to the next one. */
export const Glide = ({ d }: { d: string }) => (
  <Icon>
    <path d={d} />
  </Icon>
);
export const AddKey = () => (
  <Icon>
    <path d="M6.5 3.5 11 8l-4.5 4.5L2 8ZM12.5 1.75v4M10.5 3.75h4" />
  </Icon>
);
export const DropKey = () => (
  <Icon>
    <path d="M6.5 3.5 11 8l-4.5 4.5L2 8ZM10.5 3.75h4" />
  </Icon>
);
export const ToStart = () => (
  <Icon fill="currentColor">
    <path d="M12 4 6 8l6 4Z" />
    <path d="M3.5 3.75v8.5" />
  </Icon>
);
export const ToEnd = () => (
  <Icon fill="currentColor">
    <path d="m4 4 6 4-6 4Z" />
    <path d="M12.5 3.75v8.5" />
  </Icon>
);
export const PreviousKey = () => (
  <Icon fill="currentColor" strokeWidth="1">
    <path d="M7.5 4 1.75 8l5.75 4ZM12 5.5 14.5 8 12 10.5 9.5 8Z" />
  </Icon>
);
export const NextKey = () => (
  <Icon fill="currentColor" strokeWidth="1">
    <path d="m8.5 4 5.75 4-5.75 4ZM4 5.5 6.5 8 4 10.5 1.5 8Z" />
  </Icon>
);
