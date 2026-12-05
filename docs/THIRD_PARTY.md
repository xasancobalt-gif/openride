# Third-party components & data

| Component | Licence | Use |
| --- | --- | --- |
| React, React DOM | MIT | UI runtime |
| React Router | MIT | Client routing |
| Vite, esbuild, TypeScript, Tailwind CSS, PostCSS, Autoprefixer | MIT | Build tooling |
| Express | MIT | HTTP server |
| Zod | MIT | Runtime validation |
| better-sqlite3 | MIT | Embedded database driver |
| Leaflet | BSD-2-Clause | Map interactions, projection, markers |
| **Inter** (self-hosted `public/fonts/InterVariable.woff2`) | SIL Open Font License 1.1 | Typeface. Licence text in `public/fonts/LICENSE.txt` |
| Playwright (dev only) | Apache-2.0 | Browser test suite |
| **OpenStreetMap data** (`public/basemap.json`, `public/places.json`) | ODbL 1.0 | Street geometry and place labels. © OpenStreetMap contributors |
| Tile layer (optional, at runtime) | OSMF tile usage policy | Raster tiles from `tile.openstreetmap.org` when the user enables them |

## Attribution requirements

- **OpenStreetMap / ODbL** — the map must always display “© OpenStreetMap contributors”. `MapView`
  does this through Leaflet's attribution control plus the legend row; do not remove it. If you
  redistribute a modified extract, keep the ODbL notice and make the derivative available under ODbL.
- **Inter / OFL** — if you subset or modify the font, keep the licence file and do not use the reserved
  font name for modified versions.
- **Leaflet / BSD-2** — keep the copyright notice; the bundled build retains it.

## Regenerating map data

`node scripts/build-basemap.mjs --bbox "south,west,north,east"` fetches from the Overpass API
(public, rate-limited, no key), simplifies the geometry and rewrites `public/basemap.json` +
`public/places.json`. Attributions are embedded in the JSON payload (`attribution` field) and shown in
the UI.

## Not used, on purpose

No Google Maps, Mapbox, Stripe/Razorpay, Firebase, Supabase, Sentry, Google Analytics or social SDKs —
each would add a key, a cost, a privacy surface and a third-party request that the default deployment
does not need.
