// Icons ported from prototype v6 (same paths and sizes).
import type { ReactElement } from "react"

const svg = (body: ReactElement, s = 16, cls?: string) => (
  <svg className={cls} width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{body}</svg>
)

export const I = {
  side: svg(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></>, 16),
  plus: svg(<><path d="M12 5v14M5 12h14" /></>, 14),
  search: svg(<><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>, 14),
  eye: svg(<><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>, 16),
  eyeOff: svg(<><path d="M10.7 5.1A10.4 10.4 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-2.2 3.2M6.6 6.6C3.7 8.4 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6M2 2l20 20M9.9 9.9a3 3 0 0 0 4.2 4.2" /></>, 16),
  sun: svg(<><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>, 16),
  moon: svg(<><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></>, 16),
  more: svg(<><circle cx="5" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="19" cy="12" r="1.2" /></>, 16),
  send: svg(<><path d="M12 19V5M5 12l7-7 7 7" /></>, 16),
  stop: <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect width="12" height="12" rx="2" fill="currentColor" /></svg>,
  chev: svg(<><path d="m9 6 6 6-6 6" /></>, 14),
  down: svg(<><path d="m6 9 6 6 6-6" /></>, 12),
  folder: svg(<><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></>, 14),
  term: svg(<><path d="m5 8 4 4-4 4M12 17h7" /></>, 14),
  check: svg(<><path d="M20 6 9 17l-5-5" /></>, 14),
  x: svg(<><path d="M18 6 6 18M6 6l12 12" /></>, 14),
  spin: svg(<path d="M21 12a9 9 0 1 1-6.2-8.6" />, 14, "spin"),
  splitR: svg(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 4v16" /></>, 14),
  splitD: svg(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 12h18" /></>, 14),
  pen: svg(<><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></>, 14),
  chat: svg(<><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></>, 14),
  warn: svg(<><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01" /></>, 14),
  swap: svg(<><path d="M17 3l4 4-4 4M21 7H9M7 21l-4-4 4-4M3 17h12" /></>, 14),
  cpu: svg(<><rect x="5" y="5" width="14" height="14" rx="2" /><path d="M9 1v4M15 1v4M9 19v4M15 19v4M1 9h4M1 15h4M19 9h4M19 15h4" /></>, 13),
  bolt: svg(<><path d="M13 2 3 14h9l-1 8 10-12h-9z" /></>, 14),
  test: svg(<><path d="M9 3h6M10 3v6L4 19a2 2 0 0 0 1.7 3h12.6a2 2 0 0 0 1.7-3L14 9V3" /></>, 16),
  review: svg(<><path d="M9 11l3 3 8-8" /><path d="M20 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></>, 16),
  git: svg(<><circle cx="6" cy="6" r="2.5" /><circle cx="6" cy="18" r="2.5" /><circle cx="18" cy="8" r="2.5" /><path d="M6 8.5v7M18 10.5c0 4-6 3-11 6" /></>, 16),
  doc: svg(<><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6M8 13h8M8 17h5" /></>, 16),
  pin: svg(<><path d="M12 17v5M9 3h6l-1 6 4 4H6l4-4z" /></>, 13),
  auto: svg(<><path d="M21 12a9 9 0 0 1-15.5 6.3M3 12a9 9 0 0 1 15.5-6.3M21 3v6h-6M3 21v-6h6" /></>, 13),
  chevD: svg(<><path d="m6 9 6 6 6-6" /></>, 12),
  one: svg(<><rect x="3" y="4" width="18" height="16" rx="2" /></>, 14),
  gauge: svg(<><path d="M3 20h18M6 16v-4M10 16V8M14 16v-6M18 16V5" /></>, 16),
  branch: svg(<><circle cx="6" cy="5" r="2" /><circle cx="6" cy="19" r="2" /><circle cx="18" cy="7" r="2" /><path d="M6 7v10M18 9c0 5-12 3-12 8" /></>, 11),
  off: svg(<><path d="M2 2l20 20M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5.2-2.7M19 13a10 10 0 0 0-2-1.6M12 20h.01" /></>, 13),
  bc: svg(<><path d="M3 11l18-8-8 18-2-8z" /></>, 14),
}
