# JPL Horizons reference values

`horizons.v1.json` holds reference positions used to check the app's sky
calculations. The values come from NASA/JPL Horizons and were never typed in
by hand.

- Source: JPL Horizons API (`https://ssd.jpl.nasa.gov/api/horizons.api`), NASA/JPL Solar System Dynamics.
- Fetched: 2026-11-20.
- Terms: Horizons output is a U.S. government work product. Please follow the Horizons usage guidance and avoid unnecessary or automated repeated requests.

## Request

One request per place and body: 4 places x 7 bodies = 28 requests, each with six times, giving 168 rows.

- Observer: `CENTER=coord@399`, `COORD_TYPE=GEODETIC`, `SITE_COORD=lon,lat,alt_km` (east longitude positive).
- Places (lon, lat, alt km): seoul 126.98, 37.57, 0.05; quito -78.47, -0.18, 2.85; sydney 151.21, -33.87, 0.05; tromso 18.96, 69.65, 0.05.
- Bodies: sun 10, moon 301, mercury 199, venus 299, mars 499, jupiter 599, saturn 699.
- Times (UTC, as Julian days in `TLIST`): 2026-11-20T12:00, 2026-06-21T00:00, 2026-12-21T12:00, 2027-03-10T18:00, 1900-06-15T12:00, 2100-06-15T12:00.
- `QUANTITIES=4,9,10,13` (azimuth and elevation, magnitude, illumination, angular diameter), `APPARENT=AIRLESS` (no refraction), `ANG_FORMAT=DEG`, `CSV_FORMAT=YES`.

Horizons returns rows in time order, not request order, so each row's `utc` is taken from the returned date column.

## Files

- `raw/<place>-<body>.txt`: the original API responses.
- `horizons.v1.json`: `fetched` (the fetch date), `source` (the service and the request parameters, written by the tool from the same values it sends), and the parsed rows (`azDeg` north 0 and east 90, `altDeg`, `mag`, `illumPct`, `diamArcsec`).

## Re-parsing and re-fetching

Re-parse the saved responses (no network):

    node tools/fetch-horizons.mjs --parse-only

Fetch fresh responses (28 requests, at least one second apart, then parse):

    node tools/fetch-horizons.mjs

Run the fetch by hand and only when the reference values really need to change. Do not call it from tests, CI or any scheduled job. The app and the tests only read the saved files. After a fetch, update the date in this file.

# Horizon-crossing reference times

`horizons-riseset.v1.json` holds the instants at which the Sun, the Moon,
Jupiter and Saturn cross elevation 0° (centre of the body, no refraction),
used to check the app's "below the horizon" boundary (design section 13:
rise and set within ±2 minutes).

- Source: JPL Horizons file API (`https://ssd.jpl.nasa.gov/api/horizons_file.api`), NASA/JPL Solar System Dynamics.
- Fetched: 2026-11-22. 32 requests (4 places x 4 bodies x 2 dates).
- Documentation read on 2026-11-22: https://ssd-api.jpl.nasa.gov/doc/horizons.html , https://ssd-api.jpl.nasa.gov/doc/horizons_file.html , https://ssd.jpl.nasa.gov/horizons/manual.html (Version 4.98e). The sentences relied on are quoted in the fixture's `source.documentation`.

## Why not Horizons' rise/set option

The rise/transit/set option (`R_T_S_ONLY`, or a `TVH`/`GEO`/`RAD` mode in
`STEP_SIZE`) does not answer the app's question for the Sun and the Moon. The
manual says: "Both Moon and Sun rise/set are based on when the refracted upper
limb of the object reaches the specified elevation." The app uses the centre
without refraction (`bodyState` in `src/astro/bodies.ts`, `altDeg < 0` in
`src/astro/observability.ts`). So the reference is Horizons' own airless
elevation (`QUANTITIES=4`, `APPARENT=AIRLESS`, like `horizons.v1.json`),
sampled every minute. The `RAD` option would also have had only ±1 minute
resolution.

## Request

- Same places and observer settings as `horizons.v1.json`. Bodies: sun 10, moon 301, jupiter 599, saturn 699. Dates: 2026-01-15, 2026-07-15.
- The day runs from local mean midnight (00:00 UTC minus east longitude / 15 h, to the minute) for 24 hours.
- Times (`TLIST`, calendar UT, `TIME_TYPE=UT`, `TLIST_TYPE=CAL`): every hour of the day, and every minute within 10 minutes of each crossing. The windows were placed with astronomy-engine; that only chooses where to sample.
- The file API is used because the GET API answered HTTP 502 to the long `TLIST` URLs (about 2,000 characters). The API documentation says: "If URL-length limits are encountered when specifying long TLISTS, the file-based Horizons API provides an alternate input method".

## Method

A crossing is two samples one minute apart whose elevations have opposite
signs. The reference time is the linear interpolation of elevation 0 between
them, computed by the tool and stored as `refUtc`, with the two samples as
`before` and `after`. The number of crossings must equal the number of sign
changes between the hourly samples, so a crossing Horizons has but the windows
missed stops the tool. A day without a crossing is stored as `kind: "none"`
with the midnight and noon elevations.

## Files and re-running

- `raw/riseset/<place>-<body>-<date>.txt`: the original API responses.
- Re-parse with no network: `node tools/fetch-horizons-riseset.mjs --parse-only`
- Fetch again (32 requests, at least one second apart): `node tools/fetch-horizons-riseset.mjs`. Run it by hand only. The tests never call it.
