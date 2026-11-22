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
