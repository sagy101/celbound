import type { ReactElement } from "react";
import type { Theme } from "./themes";
import "./theme-art.css";

const ink = "var(--ink)";
const paper = "var(--paper)";
const tint = "var(--theme-tint)";

const glints = (
  <path
    fill={paper}
    d="M43 12q0 12 8 12-8 1-8 13-1-12-9-13 8 0 9-12M134 32q0 8 6 8-6 0-6 8 0-8-6-8 6 0 6-8M145 9q0 12 8 12-8 0-8 12 0-12-9-12 9 0 9-12M56 4l2 5-2 4-2-4Z"
  />
);

const speed = (
  <path d="M0 0h37l26 20L22 1l31 18L4 4l52 22L0 14v4l40 11L0 22v11l48 3L0 35v1l30 4L0 42v6l59-3L0 51v4l48-5L0 60v15l60-22L4 77l43-12L0 84h47l25-23-34 20 21-16ZM180 0h-37l-20 17 31-16-32 22 48-22-29 15 39-12v4l-36 16 36-10v6l-59 12 59-8v4l-41 6 41-3v6l-49 3 49 1v7l-42-3 42 6v9l-61-11 61 15v8l-34-10 34 14v8h-33l-32-24 39 21-25-19 40 17-30-17 41 12Z" />
);

const peaks = (
  <>
    <path fill={paper} d="M0 48 29 34 51 56 71 44 97 65 133 36 149 39 180 8V84H0Z" />
    <path d="M0 58 29 34 16 53 28 47 24 56 39 48 50 59 72 44 47 77 66 63 74 67 87 61 118 74 156 33 143 56 180 15V84H0ZM96 66 133 36 123 54 136 48 105 73Z" />
  </>
);

const cat = (
  <>
    <path d="M65 42Q58 12 64 7l20 15q9-4 24 0l18-16q3 21-1 34 8 12-1 25l6 19H58l8-18q-12-12-1-24Z" />
    <path fill={tint} d="m68 17 10 10-8 4ZM121 16l-11 11 10 4Z" />
    <path fill={paper} d="M94 42q4 12 30 14c-5 18-54 21-60 1q22-1 30-15Z" />
    <path d="M90 53h9q-4 10-9 0ZM54 46l17 4-21-1Zm-4 11 24-3-24 6Zm89-12-20 6 23-3Zm-1 13-19-4 22 8Z" />
  </>
);

// The central 120 units hold the subject. The outer ink bleeds past narrower bindings.
const panels: Record<Theme, ReactElement> = {
  "For You": (
    <>
      {speed}
      {glints}
      <g transform="rotate(-7 90 42)">
        {cat}
        <path
          fill={paper}
          d="m79 30 2 7 8 1-7 5 2 8-6-5-7 4 3-8-6-5h8Zm31 0 2 7 8 1-7 5 2 8-6-5-7 4 3-8-6-5h8Z"
        />
        <path fill="none" stroke={ink} strokeWidth="2" d="M86 59q5 6 9-2 2 8 8 2" />
        <path
          fill="var(--vermilion)"
          stroke={ink}
          strokeWidth="2"
          d="M65 65q20 9 60-1l-4 9q-24 11-56 0-18 18-52 9l14-4-4-8q16 9 42-5Z"
        />
      </g>
    </>
  ),
  Isekai: (
    <>
      {peaks}
      <path
        fill={paper}
        d="m33 0 40 36L63 0h54l-11 30 42-30-28 36 49-13-53 27 16 7-24 1 42 26H20l59-28-51-25 30 5Z"
      />
      <path d="M57 72V15L87 3l35 13v54h-4V19L88 8 61 18v52l25-4V11L64 19v51ZM89 65V44h5V33l5-12 5 12v8h5V31l6 9v25Z" />
      <path fill={paper} d="M99 32h2v6h-2zm11 11h2v5h-2zM66 33l17-6v1l-17 8Zm12 17v-5h3v5Z" />
      <path d="M46 84 63 68h55l19 16-81-1 73-2-4-3-74 2 61-5H59l5-3h55l-2-2H64Z" />
      <path d="M72 84 89 64l20 20Z" />
      <g stroke={paper} strokeWidth="1.4">
        <path d="M84 67q4-6 3-11l4-4h5l3 5 4 9-5-1v8h-4l-1-6-2 6h-4l1-8Z" />
        <circle cx="93" cy="49" r="4" />
      </g>
      {glints}
    </>
  ),
  Adventure: (
    <>
      <circle cx="79" cy="31" r="30" fill={paper} />
      {peaks}
      <path d="M10 17q31 7 46 6l-22 1ZM135 27l45-17v5Zm-7 7 40-8-19 6Z" />
      <g transform="rotate(-10 90 40)" stroke={ink}>
        <path
          fill={tint}
          strokeWidth="2"
          d="M67 35 37 21l6 18-5 17 27-10Zm-7 2C63 6 128 3 144 35 132 60 75 67 60 37Z"
        />
        <path fill={paper} d="M62 34q32-40 80 1c-22-11-50-10-80-1Z" />
        <path d="M62 38q38 15 81-2-34 34-81 2ZM45 39l20-3-1 4ZM85 59h30l-8 7H91Z" />
        <path d="M64 36h76M81 19q-15 16-1 31l12 12M115 15q17 10 6 35l-15 12M99 52v10" fill="none" />
      </g>
      <path d="M20 6q7 2 9 6l11-6q-8 1-11 4ZM126 8l8-4 9 2-8-4Z" />
    </>
  ),
  Fantasy: (
    <>
      <circle cx="108" cy="47" r="40" fill={paper} />
      <path d="M69 28Q60 9 35 5l29 3 20 14L120 1l-13 15 45-16-17 18 27-5-29 20 29 3-28 9 16 12-21-4q0 18 35 31H96Q86 71 98 48L73 63 50 60 38 47l27-13-16-11Z" />
      <path
        fill={tint}
        d="M40 48 69 35 55 26l34 9 29-13-14 13 36-12-26 19 9 2-13 12 11-4-13 12 14-4-10 11 14-4-9 9 15 2-8 6h-23q-13-21 7-43L69 60 51 56Z"
      />
      <path d="M46 46h9l-7 5ZM72 36l22 2-22 7-8-1 9-1Zm-17 19 18-4 23-10-27 14-6-1-4 1-3-1Zm34-8-6 13-2-9ZM78 28 62 10 88 26Zm29-9 18-10-12 14Z" />
      <path fill={paper} d="m74 38 9 1-7 3ZM61 56l6-1-3 8Z" />
      {glints}
    </>
  ),
  Mystery: (
    <>
      <path d="M0 62h20V45h5V21h7V8h2v13h7v20h8v10h16v23h65V39h10V23h5v-7h1v7h9v26h10v-8h15v43H0Z" />
      <path fill={tint} d="M30 29h5v4h-5Zm0 9h5v4h-5Zm8 9h4v4h-4Zm108-16h4v4h-4Zm0 8h4v4h-4Z" />
      <path stroke={ink} strokeWidth="14" d="m110 56 38 31" />
      <circle cx="86" cy="36" r="34" />
      <circle cx="86" cy="36" r="29" fill={paper} />
      <path d="M60 33Q87 9 114 33L97 47q-14 9-36-9l26 11 22-15Q89 20 60 33Z" />
      <circle cx="85" cy="35" r="13" />
      <circle cx="85" cy="35" r="10" fill={tint} />
      <circle cx="85" cy="35" r="6" />
      <path fill={paper} d="m57 37 37-31-7 12-28 25Zm7 11 40-34-37 37Zm52 14 22 16-20-18Z" />
    </>
  ),
  Romance: (
    <>
      <path d="M0 13q46 48 153-4Q51 68 0 24Zm0 51q88 11 180-37v6Q89 77 0 66Z" fill={paper} />
      <g transform="rotate(-14 90 42)" stroke={ink} strokeWidth="2">
        <path d="M48 21h89v54H48Z" />
        <path fill={paper} d="M45 16h87v54H45Zm0 54 44-34 43 34" />
        <path fill={paper} d="m45 16 44 36 43-36Z" />
        <path fill="var(--vermilion)" d="M89 35C74 20 62 39 89 57c27-18 14-37 0-22Z" />
      </g>
      <path d="M28 55q2-13 15-11l-4 2 2 3Zm19-40q-9-8-14-5l4 3-2 2Zm97 32q15 1 11 12l-2-3h-4Zm-4 27q3-12 13-10l-4 2 3 3Z" />
      {glints}
    </>
  ),
  Sports: (
    <>
      {speed}
      <g transform="rotate(-9 90 42)">
        <path d="M5 49h112v17l-89 4 36-6-51-2 69-6Z" />
        <circle cx="100" cy="42" r="34" fill={paper} stroke={ink} strokeWidth="3" />
        <path d="m91 42 12-13 15 7-1 17-17 3ZM72 22l15-7 8-6q-11 0-23 13Zm1 0-6 16 1 11 10 7 6-16ZM68 52q11 26 39 24l-17-10-9-2-4-9Zm41-43-6 9 16 6 10-1Z" />
        <path
          d="m103 15 1 17m13 6 12-13m-15 24 10 12-13 8-11-14M78 40l17 4m-4 23 10-13M77 54l-2 12M87 14l18 2"
          stroke={ink}
          strokeWidth="2"
          fill="none"
        />
      </g>
    </>
  ),
  "Sci-Fi": (
    <>
      <path d="M0 0h180v84H0Z" />
      <circle cx="109" cy="39" r="34" fill={tint} />
      <path fill={paper} d="M77 44c-1-29 30-48 57-26-35-13-47 4-57 26Z" />
      <path d="M77 53q55-3 61-28 1 31-61 28Zm9 10q54-21 54-26-3 30-54 26Z" />
      <path
        fill={paper}
        stroke={ink}
        strokeWidth="2"
        d="M78 31c-129 69 73 4 65-5l-5-2q8-8 21-3C195 35-37 118 78 31Z"
      />
      <path
        fill={tint}
        d="M0 71q2-4 25-8l97 14-73-5 89 12H0ZM7 43l64-29-52 26ZM20 30 67 6 51 16Zm121 40 36-16-22 13Z"
      />
      {glints}
    </>
  ),
  "Slice of Life": (
    <>
      <circle cx="104" cy="41" r="31" fill={paper} />
      <path d="M0 54h23l11 11 34 2 9-11 17 6h26V41h10v13l21-5 29 14v21H0Z" />
      <path fill={tint} d="M12 65h12v4H12Zm108-6h7v6h-7Zm16 0h5v6h-5Zm-85 9h17v5H51Z" />
      <path d="M42 0h5v84h-5zM27 12h35v3H27Zm0 8h35v3H27ZM0 70h180v14H0Z" />
      <path
        stroke={ink}
        fill="none"
        d="M0 5Q22 17 39 13 110 44 180 0M0 29 31 21q74 21 149-9M0 14q30 8 54 7 68 39 126 10"
      />
      <path
        stroke={paper}
        strokeWidth="1"
        d="M78 70q1-14 11-22l-1-14 9 6 9-6-1 15q9 11 5 21ZM106 65c13 11 18-3 13-6-5-3-4-12 2-9 16 13 2 28-14 23Z"
      />
    </>
  ),
  Supernatural: (
    <>
      <circle cx="90" cy="46" r="42" />
      <path d="M40 20Q23 37 36 48q8 8 7-10c25 36-34 38-12 5q-7-12 9-23Zm102-14q-6 24 11 35l2-9c24 45-39 39-14-5q0 13 5 14-18-24-4-35Z" />
      <path fill={paper} d="M90 78Q49 61 60 36L54 7l25 14h22l25-14-6 29q9 24-30 42Z" />
      <path d="M61 17 74 27l-9 8Zm58 0-13 10 9 8ZM67 39q14-2 18 14-15-2-18-14Zm46 0q-14-2-18 14 15-2 18-14ZM85 62q5-4 10 0l-5 5Z" />
      <path
        fill="var(--vermilion)"
        d="m90 24 4 9-4 11-4-11ZM68 51l12 5-10 2 12 1-4 5Zm44 0-12 5 10 2-12 1 4 5Z"
      />
      {glints}
    </>
  ),
  Action: (
    <>
      {speed}
      <path d="m0 70 68-17 93-53h19v8L88 61 13 84H0ZM42 0l40 26 23-11-12-15ZM90 84l28-29 43 29Z" />
      <g transform="rotate(-32 90 42)">
        <path fill={paper} stroke={ink} strokeWidth="2" d="M63 37q77 4 128-7-2 17-128 20Z" />
        <path d="M65 39q72 5 120-6-29 10-120 13ZM-5 36h71v15H-5Z" />
        <path
          fill="none"
          stroke={paper}
          d="M5 40h54M6 46h49"
          strokeDasharray="5 4"
          strokeWidth="3"
        />
        <ellipse cx="65" cy="43" rx="6" ry="19" stroke={paper} />
        <path
          fill={paper}
          d="m114 43-14-20 14 11L121 0l2 35 16-11-12 18 10 15-16-8-6 28-3-30-21 10Z"
        />
      </g>
    </>
  ),
  Comedy: (
    <>
      {speed}
      <path
        fill={paper}
        d="m15 32 36-2L40 7l39 11 5-18 16 17 35-15-3 22 37 4-24 14 19 23-38-3 4 22H56l5-19-36 11 19-26Z"
      />
      <g transform="rotate(10 90 42)">
        {cat}
        <path stroke={paper} strokeWidth="4" d="m71 35 13 8-14 2m48-11-13 8 14 2" fill="none" />
        <path d="M81 57q14 3 27-1c-5 32-26 21-27 1Z" />
        <path fill="var(--pink)" d="M87 69q5-8 15-3-7 12-15 3Z" />
      </g>
      <path d="m31 30 7-4 3 14-4 2Zm7 14 4-2 2 5-5 1Zm101-16 7 2-7 13-3-3Zm-4 15 4 2-4 4-3-3Z" />
    </>
  ),
  Drama: (
    <>
      <path fill={paper} d="M29 46Q69 2 135 44 85 90 29 46Z" />
      <circle cx="83" cy="41" r="26" fill={tint} stroke={ink} strokeWidth="3" />
      <ellipse cx="83" cy="37" rx="16" ry="21" />
      <path d="M0 56Q63-8 124 30L180 0H0ZM20 12q59-24 103 22L98 22 74 17ZM28 48Q61 3 132 40l17-9-10 12 17-3-20 9Q78 6 28 48ZM40 53q43 27 90 1-43 33-90-1Z" />
      <path fill={paper} d="M115 79q-7-4 4-18 9 18-4 18Z" stroke={ink} />
      <circle cx="73" cy="35" r="7" fill={paper} />
      <path
        fill={paper}
        d="m56 42 7 2-5 1-2 7-2-7-6-1 6-1 2-7Zm38 4q0 8 7 8-7 1-7 11 0-10-8-11 8-1 8-8ZM12 59 35 6 14 59Zm119-6 19-43-16 43Zm19 21 20-43-17 43Z"
      />
    </>
  ),
  Ecchi: (
    <>
      <path d="M0 9q19 22 39 21Q14 36 0 24Zm180-6q-10 21-40 23 34 2 40-9ZM0 58q36 0 47 15L0 65Zm180-4q-27 4-50 23l50-17Z" />
      <g transform="rotate(-9 90 42)">
        <path
          fill={paper}
          stroke={ink}
          strokeWidth="3"
          d="M90 73 30 43l8-13 11-8 12-8 14-5 15-2 15 2 14 5 12 8 11 8 8 13Z"
        />
        <path
          fill={tint}
          d="M90 73 38 30l11-8Zm0 0L61 14l14-5Zm0 0V7l15 2Zm0 0 29-59 12 8Zm0 0 52-43 8 13Z"
        />
        <path fill={ink} d="M65 61q24-32 50 0L93 82h-6Z" />
        <path fill="none" stroke={ink} strokeWidth="3" d="m27 42 69 35m57-35L84 77" />
        <path fill="none" stroke={paper} d="M73 54 90 73 81 50m9-1v24l9-23m8 4L90 73" />
        <circle cx="90" cy="74" r="2" fill={paper} />
        <path
          fill="var(--vermilion)"
          stroke={ink}
          strokeWidth="2"
          d="M90 26C78 11 60 28 90 44 120 28 102 11 90 26Z"
        />
        <path
          fill="none"
          stroke="var(--vermilion)"
          strokeWidth="2"
          d="m58 35-6 5m11-4-6 6m11-4-6 6m56-9-6 5m11-4-6 6m11-4-6 6"
        />
      </g>
      {glints}
    </>
  ),
};

export function ThemeArt({ theme }: { theme: Theme }) {
  return (
    <svg
      className="theme-art"
      viewBox="0 0 180 84"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      <g key={theme}>{panels[theme]}</g>
    </svg>
  );
}
