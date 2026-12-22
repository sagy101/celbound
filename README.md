![Celbound. A cat in a red scarf holds an open book above the rooftops.](./docs/media/banner.svg)

# Celbound

**Know your next episode. Find where to watch it.**

Celbound is a self-hosted anime watchlist for one viewer. Keep your place across streaming services and the sites you add. Open the episode on your service, then check it off in Celbound.

[**See how it works**](#what-can-i-watch-tonight) · [**Host it yourself**](./docs/self-host.md#quick-start)

<a name="your-week-in-anime"></a><a name="from-your-first-pick-to-the-next-episode"></a>

## What can I watch tonight?

You’ve seen six episodes of _Rooftop Post_. Tap the show in **Up Next**, then **Where to watch**. Your saved site has a match for episode 7, _The Wind Letter_.

<p align="center">
  <a href="./docs/media/up-next.png"><img src="./docs/media/up-next.png" width="46%" alt="Up Next shows episode 7 of Rooftop Post ready to watch and episode 8 due Thursday."></a>
  <a href="./docs/media/where-to-watch.png"><img src="./docs/media/where-to-watch.png" width="46%" alt="Where to watch offers an S01E07 link on a saved site alongside regional subscription listings."></a>
</p>

After the credits, tap the checkmark. Open Celbound on your laptop and you’ll see the same progress. **Calendar** has episode 8 penciled in for Thursday.

| The question                          | Where to look                                                                                             |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Which of my subscriptions carries it? | Choose your country and services. Regional listings put your subscriptions first.                         |
| What if I watch somewhere else?       | Add a site in **My shortcuts**. Celbound looks for a verified episode link, then a series page or search. |
| Did I already watch this one?         | The episode guide shows your checkmarks. You control progress, with **Undo** for slips.                   |

<a name="my-shortcuts"></a>

Automatic lookup is on by default for saved sites. Opening **Where to watch** can send them title and episode details before you tap. [Switch to manual lookup](./docs/using-celbound.md#my-shortcuts) in Settings. Playback and access depend on your service. Celbound never signs in to your streaming accounts.

<a name="scores-and-content-labels"></a>

## Find your next favorite

Browse illustrated categories, flip through manga-style covers and see why a series made your list. Discover can suggest a seasonal premiere or an older show you missed. Discover uses AniList and the anime ID map. Your server ranks picks locally by default.

<p align="center">
  <a href="./docs/media/discover.gif"><img src="./docs/media/discover.png" width="400" alt="Open a short animation of choosing Adventure in Discover and opening an anime recommendation."></a>
</p>

[Watch the Discover demo](./docs/media/discover.gif) · [Take the illustrated tour](./docs/using-celbound.md)

<a name="try-discover-with-fictional-data"></a>

The tour uses fictional shows and services. You can also [try Discover offline](./docs/recommendation-research.md#try-discover-with-fictional-data) with sample data.

<a name="choose-where-to-run-it"></a><a name="quick-start"></a><a name="unpack-the-source"></a><a name="prepare-your-shell"></a><a name="start-a-new-library"></a><a name="connect-the-catalog"></a>

## Host it yourself

Your phone and desktop share one server with a persistent SQLite library. To add shows, bring a TMDB read token and allow access to the anime ID map. For phone access, use a host with HTTPS.

<a name="provider-costs"></a><a name="variables-and-secrets"></a>

| Setup                                                | Monthly cost in USD · December 2026                                                                                                                                                                               |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Docker Compose](./docs/compose.md) on your computer | No hosting bill if you already have the equipment. Power and internet still apply.                                                                                                                                |
| [Railway](./docs/railway.md)                         | [Hobby starts at $5](https://docs.railway.com/pricing) with $5 of usage included.                                                                                                                                 |
| Optional extras                                      | [R2 backups](https://developers.cloudflare.com/r2/pricing/) can fit the free allowance. [Claude](https://platform.claude.com/docs/en/about-claude/pricing) bills by usage. Ordinary episode matching needs no AI. |

For Railway, we recommend [manual setup](./docs/railway.md#manual-install). The [guided installer](./docs/railway.md#guided-install) is in **alpha**.

[Clean install](./docs/self-host.md#quick-start) · [Variables and secrets](./docs/self-host.md#variables-and-secrets) · [Cost examples](./docs/self-host.md#provider-costs)

<a name="how-it-works"></a><a name="privacy"></a><a name="backups-and-recovery"></a>

## Your library, your choices

Research starts off. If you opt in, the records live in your library and can travel with backups and exports. Feedback and research summaries stay local by default. Sending a report requires a configured private inbox and your confirmation each time. Catalogs, artwork and link lookups can still contact outside services.

[Check for updates](./docs/using-celbound.md#updates) · [Preview a local report](./docs/using-celbound.md#local-reports)

[Architecture](./docs/architecture.md) · [Privacy](./docs/architecture.md#privacy) · [Research controls](./docs/recommendation-research.md) · [Backup and recovery](./docs/self-host.md#backups-and-recovery)

## License and notices

Celbound is available under the [PolyForm Noncommercial License 1.0.0](./LICENSE). You can host it for personal use, modify it for permitted purposes and share copies under the license terms. Pass the terms and required notices along when you distribute a copy. The license also covers specific organizations. Read the full terms before using Celbound for an organization.

The Celbound illustrations, interface and fictional examples belong to this project. Third-party material retains its own terms. Provider names and logos identify their services. This product uses the TMDB API but is not endorsed or certified by TMDB. You supply your own credentials and are responsible for having permission to use each service. No account access, anime catalog or streaming rights are included.

Read the [third-party notices](./THIRD-PARTY-NOTICES.md) and keep the accompanying `licenses/` directory and `SHA256SUMS` together. Code, fonts, artwork, data and marks have separate terms.

Inside the container, open `/usr/share/doc/celbound/THIRD-PARTY-NOTICES.md`. The same directory contains `licenses/` and `SHA256SUMS`.

### Motion Lab photo credits

- [Earthrise · AS08-14-2383](https://images.nasa.gov/details/as08-14-2383) · NASA / William Anders, Apollo 8, 24 December 1968.
- [The Blue Marble · AS17-148-22727](https://images.nasa.gov/details/as17-148-22727) · NASA / Apollo 17 crew, 7 December 1972.
