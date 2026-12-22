import type { ReactNode } from "react";
import { trackViewportZoom } from "./viewport-zoom";
import { revealAfterFonts } from "./focus-visible";
import { Icon } from "./primitives/icon";
import { destinations } from "./destinations";
function issueLine(date: string) {
  const day = new Date(date + "T12:00:00Z");
  const label = day.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  const thursday = new Date(day);
  thursday.setUTCDate(day.getUTCDate() + 3 - ((day.getUTCDay() + 6) % 7));
  const jan1 = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  const week = Math.ceil((thursday.getTime() - jan1) / 86400000 / 7);
  return `Issue ${String(week).padStart(2, "0")} · ${label}`;
}
export function Shell({
  path,
  date,
  children,
  shortcuts,
  openSettings,
  settingsBadge,
}: {
  path: string;
  date: string;
  children: ReactNode;
  shortcuts?: ReactNode;
  openSettings?: () => void;
  settingsBadge?: ReactNode;
}) {
  if (path === "/login") return <>{children}</>;
  const chapter = destinations.find((item) => item.href === path);
  const title =
    chapter?.label ??
    (path.startsWith("/show/")
      ? "Show"
      : path === "/search"
        ? "Search"
        : path === "/settings"
          ? "Settings"
          : "Celbound");
  return (
    <div
      ref={trackViewportZoom}
      className="press"
      onKeyDownCapture={(event) => {
        // A command can move focus to another episode, title or destination.
        // Only a fresh press should activate the new target. Leave text editing alone.
        if (
          event.key === "Enter" &&
          event.repeat &&
          event.target instanceof Element &&
          event.target.closest("button,a[href]")
        )
          event.preventDefault();
      }}
    >
      <a className="skip" href="#content">
        Skip to content
      </a>
      <aside className="mast">
        <a href="/" className="wordmark" aria-label="Celbound home">
          Cel<span>bound</span>
        </a>
        <nav aria-label="Primary">
          {destinations.map(({ label, href, icon, stock, key }) => (
            <a
              key={href}
              href={href}
              aria-current={path === href ? "page" : undefined}
              data-stock={stock}
              title={label + " · G then " + key}
            >
              <kbd aria-hidden="true">G {key}</kbd>
              <Icon name={icon} />
              <span>{label}</span>
              {path === href && <i className="chapter-bookmark" aria-hidden="true" />}
            </a>
          ))}
        </nav>
        {shortcuts}
      </aside>
      <div className="issue">
        <header className="appbar">
          {chapter && (
            <span
              aria-hidden="true"
              className="chapter-print"
              data-stock={chapter.stock}
              key={chapter.href}
            />
          )}
          <div>
            <h1 key={title} tabIndex={-1}>
              {title}
            </h1>
            <span className="issue-line">{issueLine(date)}</span>
          </div>
          {openSettings && (
            <button
              type="button"
              className="search-link settings-gear"
              aria-label="Settings"
              aria-describedby={settingsBadge ? "update-bookmark" : undefined}
              title="Settings"
              aria-haspopup="dialog"
              onClick={openSettings}
            >
              <Icon name="settings" />
              {settingsBadge}
            </button>
          )}
          <a className="search-link" aria-label="Search" href="/search">
            <Icon name="search" />
            <span>Search</span>
            <kbd aria-hidden="true">/</kbd>
          </a>
        </header>
        <main
          id="content"
          tabIndex={-1}
          onFocus={({ target }) => {
            if (target.matches(".issue-empty .paper-button:focus-visible"))
              revealAfterFonts(target);
          }}
        >
          {children}
        </main>
      </div>
    </div>
  );
}
