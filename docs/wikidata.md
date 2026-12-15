# Optional direct series links

## Setup

Leave `WIKIDATA_CONTACT_URL` unset or empty to skip the series identifier lookup. Regional guides and provider-specific Google searches remain available when the catalog and episode data support them.

To enable links, configure the server with a dedicated public HTTPS contact page for this project and restart it. Use a DNS domain and a plain path such as `https://support.example.org/series/contact`. Replace the example with a page you control. Use up to 256 characters, ASCII letters, digits, dots and hyphens in the host and letters, digits, slashes, periods, underscores, tildes or hyphens in the path. Omit credentials, IP addresses, ports, query strings, fragments and relative path segments.

The server includes the URL in its public User-Agent when requesting a series record from Wikidata. Never use your private instance address, a personal profile, a token or a private support link. The server does not visit the contact page or verify its ownership.

## Diagnostics

If the app says “Series links unavailable,” check the setting for invalid characters or a non-HTTPS address. Invalid configuration stops the lookup before either identifier request. The server error names only the setting. A failed catalog or Wikidata request can also cause that message. Leave the setting empty to disable the lookup.

A missing direct link can be normal. The server requires a TMDB series identity that matches the Wikidata record and one unambiguous identifier for a supported service. A direct link does not guarantee episode availability. Check the regional guide.
