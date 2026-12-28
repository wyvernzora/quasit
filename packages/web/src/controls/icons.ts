/** The console design's icons, each the inside of a 16 by 16 symbol drawn in strokes of the current colour. */
export const icons = {
  ok: '<circle cx="8" cy="8" r="6.25"></circle><path d="M5.2 8.3l1.9 1.9 3.8-4.2"></path>',
  failed:
    '<rect x="1.75" y="1.75" width="12.5" height="12.5" rx="2.5"></rect><path d="M5.5 5.5l5 5M10.5 5.5l-5 5"></path>',
  running:
    '<path d="M8 1.75a6.25 6.25 0 1 1-6.25 6.25"></path><circle cx="8" cy="8" r="1.7" fill="currentColor"></circle>',
  stopped:
    '<circle cx="8" cy="8" r="6.25"></circle><rect x="5.6" y="5.6" width="4.8" height="4.8" rx=".6" fill="currentColor"></rect>',
  refused: '<circle cx="8" cy="8" r="6.25"></circle><path d="M4.8 8h6.4"></path>',
  broken: '<path d="M8 1.8l6.6 11.7H1.4z"></path><path d="M8 6.2v3.3M8 11.6v.1"></path>',
  off: '<circle cx="8" cy="8" r="6.25"></circle><path d="M3.6 12.4l8.8-8.8"></path>',
  live: '<circle cx="8" cy="8" r="6.25"></circle><circle cx="8" cy="8" r="2.6" fill="currentColor"></circle>',
  pinned: '<path d="M6 1.8h4M7 1.8v4.4L4.4 9.2h7.2L9 6.2V1.8M8 9.2v5"></path>',
  mocked:
    '<rect x="2" y="2" width="12" height="12" rx="2.5" stroke-dasharray="2.2 1.8"></rect><path d="M5.3 8h5.4"></path>',
  now: '<path d="M9.2 1.5 3.6 9h4.2l-1 5.5L12.4 7H8.2z"></path>',
  draft:
    '<circle cx="4.5" cy="3.5" r="1.6"></circle><circle cx="4.5" cy="12.5" r="1.6"></circle><circle cx="11.5" cy="5.5" r="1.6"></circle><path d="M4.5 5.1v5.8M11.5 7.1c0 2.6-7 1.6-7 3.8"></path>',
  cap3: '<circle cx="8" cy="8" r="5.5" fill="currentColor"></circle>',
  cap2: '<circle cx="8" cy="8" r="5.5"></circle><path d="M8 2.5a5.5 5.5 0 0 1 0 11z" fill="currentColor"></path>',
  cap1: '<circle cx="8" cy="8" r="5.5"></circle>',
  task: '<path d="M5.5 2.5c-1.6 0-2 .7-2 2v1.6c0 .9-.5 1.4-1.4 1.9.9.5 1.4 1 1.4 1.9v1.6c0 1.3.4 2 2 2M10.5 2.5c1.6 0 2 .7 2 2v1.6c0 .9.5 1.4 1.4 1.9-.9.5-1.4 1-1.4 1.9v1.6c0 1.3-.4 2-2 2"></path>',
  model:
    '<rect x="3.5" y="3.5" width="9" height="9" rx="1.5"></rect><path d="M6 1.5v2M10 1.5v2M6 12.5v2M10 12.5v2M1.5 6h2M1.5 10h2M12.5 6h2M12.5 10h2M6.3 6.3h3.4v3.4H6.3z"></path>',
  conn: '<path d="M6 1.8v3M10 1.8v3M4.2 4.8h7.6v2.6a3.8 3.8 0 0 1-7.6 0zM8 11.2v3"></path>',
  cube: '<path d="M8 1.8l5.6 3.1v6.2L8 14.2l-5.6-3.1V4.9zM2.4 4.9 8 8l5.6-3.1M8 8v6.2"></path>',
  clock: '<circle cx="8" cy="8" r="6.25"></circle><path d="M8 4.5V8l2.4 1.6"></path>',
  write: '<path d="M2.5 13.5l.9-3.3 7.5-7.5 2.4 2.4-7.5 7.5zM9.4 4.2l2.4 2.4"></path>',
  read: '<path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z"></path><circle cx="8" cy="8" r="2"></circle>',
  person: '<circle cx="8" cy="5.2" r="2.7"></circle><path d="M2.8 14c.6-2.8 2.7-4.2 5.2-4.2s4.6 1.4 5.2 4.2"></path>',
  plus: '<path d="M8 3v10M3 8h10"></path>',
  play: '<path d="M4.5 2.8v10.4L13 8z"></path>',
  info: '<circle cx="8" cy="8" r="6.25"></circle><path d="M8 7.2v4M8 4.8v.1"></path>',
  x: '<path d="M4 4l8 8M12 4l-8 8"></path>',
  ask: '<path d="M2.5 3.5h11v7.5H7.2L4.2 13.5V11H2.5z"></path><path d="M5.5 6.4h5M5.5 8.4h3"></path>',
  chev: '<path d="M4 6l4 4 4-4"></path>',
  none: "",
  bell: '<path d="M4 11.5V7a4 4 0 0 1 8 0v4.5l1.2 1.3H2.8z"></path><path d="M6.6 14.2a1.5 1.5 0 0 0 2.8 0"></path>',
  edit: '<path d="M10.6 2.6l2.8 2.8-7.9 7.9-3.4.6.6-3.4z"></path><path d="M9.2 4l2.8 2.8"></path>',
  check: '<path d="M3.5 8.4l3 3 6-6.6"></path>',
  folder:
    '<path d="M1.8 4.2c0-.8.6-1.4 1.4-1.4h3l1.5 1.6h5.1c.8 0 1.4.6 1.4 1.4v6.2c0 .8-.6 1.4-1.4 1.4H3.2c-.8 0-1.4-.6-1.4-1.4z"></path>',
  dash: '<rect x="2" y="2" width="5" height="5" rx="1"></rect><rect x="9" y="2" width="5" height="5" rx="1"></rect><rect x="2" y="9" width="5" height="5" rx="1"></rect><rect x="9" y="9" width="5" height="5" rx="1"></rect>',
  wf: '<circle cx="8" cy="8" r="6.25"></circle><path d="M8 4.5V8l2.4 1.6"></path>',
  runs: '<path d="M2.5 4h1M2.5 8h1M2.5 12h1M6 4h7.5M6 8h7.5M6 12h7.5"></path>',
  fold: '<rect x="1.75" y="2.25" width="12.5" height="11.5" rx="2"></rect><path d="M5.75 2.25v11.5M10.75 6l-2 2 2 2"></path>',
  gear: '<circle cx="8" cy="8" r="2.2"></circle><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4"></path>',
} as const;

export type IconName = keyof typeof icons;
