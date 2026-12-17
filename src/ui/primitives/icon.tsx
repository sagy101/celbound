const paths = {
  upNext: "M4 4h16v16H4z M10 8l5 4-5 4z",
  library: "M4 4v16 M9 4v16 M13 5l4-1 4 15-4 1z",
  discover: "M12 2l2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6z",
  calendar: "M3 6h18v15H3z M7 3v6 M17 3v6 M3 11h18",
  settings:
    "M10.4 2h3.2l.5 2.6 1.7.7L18 3.9l2.2 2.2-1.5 2.2.7 1.7 2.6.4v3.2l-2.6.5-.7 1.7 1.5 2.2-2.2 2.2-2.2-1.5-1.7.7-.5 2.6h-3.2l-.5-2.6-1.7-.7L6 20.2 3.8 18l1.5-2.2-.7-1.7-2.6-.5v-3.2l2.6-.4.7-1.7L3.8 6.1 6 3.9l2.2 1.4 1.7-.7z M15.4 12a3.4 3.4 0 1 1-6.8 0 3.4 3.4 0 0 1 6.8 0",
  search: "M16 16l5 5 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0",
  posters: "M3 3h7v8H3z M14 3h7v8h-7z M3 15h7v6H3z M14 15h7v6h-7z",
  spines: "M3 4h18v6H3z M3 14h18v6H3z M8 5v4 M8 15v4",
  book: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
  addVolume: "M18 9V3H5q-2 0-2 2v14q0 2 2 2h6 M3 17q0-2 2-2h5 M7 3v12 M17 12v10 M12 17h10",
  retry: "M4 4v6h6 M4 10a8.5 8.5 0 1 1 .5 6",
  close: "M5 5l14 14 M5 19 19 5",
  add: "M12 4v16 M4 12h16",
  trailer: "M3 9h18v12H3z M3 9 2 5l18-3 1 4z M7 4.2l3 3.4 M13 3.2l3 3.4 M10 12l5 3-5 3z",
  screen: "M2 5h20v13H2z M8 21h8 M12 18v3 M9 2l3 3 3-3",
  dismiss: "M5 12h14 M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0",
  audio: "M3 9h4l5-5v16l-5-5H3z M16 8q4 4 0 8 M19 5q7 7 0 14",
  subtitles: "M2 5h20v14H2z M6 10h2m4 0h6 M6 14h6m4 0h2",
  play: "M6 4l13 8-13 8z",
  check: "m4 12 5 5L20 6",
  next: "m9 5 7 7-7 7",
  previous: "m15 5-7 7 7 7",
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      pointerEvents="none"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
