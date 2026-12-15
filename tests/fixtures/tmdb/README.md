# Fictional TMDB responses

These hand-authored examples exercise the response fields Celbound reads. The titles, descriptions, identifiers, artwork paths, network and streaming services are invented. The guide URL uses the host and route required by the regional link validator. Tests handle requests locally.

| File           | Purpose                                                                                |
| -------------- | -------------------------------------------------------------------------------------- |
| search.json    | A search hit for Mallow & Finch with an ampersand in its name                          |
| show.json      | The Clockwork Fen, with an original title, specials and eight regular seasons          |
| season.json    | All ten episodes of its first season, with distinct stills and varied runtimes         |
| providers.json | US offers for the same series, with one service in both subscription and free listings |

The catalog integration test adds an ambiguous search match and shortens seasons to exercise progress boundaries, metadata corrections and watch history.
