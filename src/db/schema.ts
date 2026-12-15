import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const kv = sqliteTable("kv", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const shows = sqliteTable("show", {
  tmdbId: integer("tmdb_id").primaryKey(),
  name: text("name").notNull(),
  originalName: text("original_name").notNull(),
  overview: text("overview").notNull(),
  posterPath: text("poster_path"),
  backdropPath: text("backdrop_path"),
  tmdbStatus: text("tmdb_status").notNull(),
  firstAirDate: text("first_air_date"),
  genres: text("genres", { mode: "json" }).$type<string[]>().notNull(),
  networks: text("networks", { mode: "json" }).$type<string[]>().notNull(),
  manualStatus: text("manual_status", { enum: ["paused", "dropped"] }),
  addedAt: text("added_at").notNull(),
  lastActivityAt: text("last_activity_at").notNull(),
  refreshedAt: text("refreshed_at").notNull(),
});

export const episodes = sqliteTable(
  "episode",
  {
    tmdbId: integer("tmdb_id").primaryKey(),
    showId: integer("show_id")
      .notNull()
      .references(() => shows.tmdbId, { onDelete: "cascade" }),
    seasonNumber: integer("season_number").notNull(),
    episodeNumber: integer("episode_number").notNull(),
    name: text("name").notNull(),
    airDate: text("air_date"),
    runtime: integer("runtime"),
    stillPath: text("still_path"),
    // A withdrawn TMDB episode can reappear with the same id and its original watch history.
    active: integer("active", { mode: "boolean" }).notNull().default(true),
  },
  (table) => [
    index("episode_show_order").on(
      table.showId,
      table.active,
      table.seasonNumber,
      table.episodeNumber,
    ),
  ],
);

export const watchStates = sqliteTable("watch_state", {
  episodeId: integer("episode_id")
    .primaryKey()
    .references(() => episodes.tmdbId, { onDelete: "cascade" }),
  watched: integer("watched", { mode: "boolean" }).notNull(),
  changedAt: text("changed_at").notNull(),
  source: text("source", { enum: ["manual", "crunchyroll", "import"] }).notNull(),
});
