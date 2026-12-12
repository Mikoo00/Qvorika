import type { ReactNode } from 'react';

const marks: Record<string, ReactNode> = {
  bolt: <path d="m13 2-9 12h7l-1 8 10-12h-7z" />,
  plus: <path d="M12 5v14M5 12h14" />,
  check: <path d="m5 12 4 4L19 6" />,
  circle: <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="2" /></>,
  order: <path d="M9 5h11M9 12h8M9 19h5M4 5h.01M4 12h.01M4 19h.01" />,
  match: <><circle cx="5" cy="5" r="2" /><circle cx="5" cy="19" r="2" /><circle cx="19" cy="5" r="2" /><circle cx="19" cy="19" r="2" />
    <path d="m7 7 10 10M7 17l3-3m4-4 3-3" /></>,
  bar: <path d="M4 3v17h17M9 15v-3m5 3V8m5 7V5" />,
  link: <path d="M10 13a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2m2 6a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l2-2" />,
  box: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 8h6m-6 4h6m-6 4h3" /></>,
  install: <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />,
  moon: <path d="M20 15.5A8.5 8.5 0 0 1 8.5 4a8.5 8.5 0 1 0 11.5 11.5Z" />,
  account: <><circle cx="12" cy="8" r="3.2" /><path d="M5 20v-1a7 5 0 0 1 14 0v1" /></>,
  down: <path d="m6 9 6 6 6-6" />,
  logout: <path d="M10 4H5v16h5m5-12 4 4-4 4m4-4H9" />,
};

export default function Glyph({ name, size = 20 }: { name: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{marks[name]}</svg>;
}
