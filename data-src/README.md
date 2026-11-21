# data-src

Downloaded source files for the data build tools. Everything here except this README is git-ignored.

## Constellation lines and Korean names (`tools/build-constellations.mjs`)

Re-download and rebuild:

    node tools/build-constellations.mjs --fetch

Sources, pinned:

- Stellarium `stellarium-skycultures`, commit `2d80ce70984c14bba7da2d31a0f9b27e292861c9`
  - https://raw.githubusercontent.com/Stellarium/stellarium-skycultures/2d80ce70984c14bba7da2d31a0f9b27e292861c9/western/index.json  -> `stellarium-western-index.json`
  - https://raw.githubusercontent.com/Stellarium/stellarium-skycultures/2d80ce70984c14bba7da2d31a0f9b27e292861c9/western/description.md -> `stellarium-western-description.md` (licence: "Text and data: CC BY-SA")
- Korean Wikipedia, page "국제천문연맹 지정 별자리" (the 88 IAU constellations), revision 40397389 (CC BY-SA 4.0)
  - https://ko.wikipedia.org/w/index.php?title=%EA%B5%AD%EC%A0%9C%EC%B2%9C%EB%AC%B8%EC%97%B0%EB%A7%B9_%EC%A7%80%EC%A0%95_%EB%B3%84%EC%9E%90%EB%A6%AC&oldid=40397389
  - fetched through the MediaWiki API (`action=parse&oldid=40397389&prop=wikitext|revid`) -> `ko-constellations.json`

Wikimedia asks automated clients to send a descriptive User-Agent; the script sends a generic one.
To move to a newer Stellarium commit or Wikipedia revision, change the pinned constants in the script, re-run with `--fetch`, and review the diff.

## Star catalog (`tools/build-stars.mjs`)

Re-download and rebuild:

    node tools/build-stars.mjs --fetch

Source, pinned:

- HYG database v4.4, repository https://codeberg.org/astronexus/hyg (the old GitHub repository astronexus/HYG-Database is archived and has no v4.4), commit `53e3df311869e813ace5f1ad2ec4ce909f13256c`
  - https://codeberg.org/astronexus/hyg/media/commit/53e3df311869e813ace5f1ad2ec4ce909f13256c/data/hyg/CURRENT/hyg_v44.csv.gz -> `hyg_v44.csv.gz`
  - The file is stored with Git LFS, so use the `/media/` URL (`/raw/` returns only the pointer file).
  - sha256 `00b349893b9a53106dd488d8371e8d2fa586043e500bb3cdb8bff3931682197d` (the script refuses any other file).
  - Licence: CC BY-SA 4.0 (repository `LICENSE`).

The script reads `public/data/constellations.v1.json`, so run `build-constellations.mjs` first.

## Cities (`tools/build-places.mjs`)

Re-download and rebuild:

    node tools/build-places.mjs --fetch

Source, pinned:

- Natural Earth vector data, repository https://github.com/nvkelso/natural-earth-vector, commit `ca96624a56bd078437bca8184e78163e5039ad19` (master HEAD on 2026-11-21)
  - https://raw.githubusercontent.com/nvkelso/natural-earth-vector/ca96624a56bd078437bca8184e78163e5039ad19/geojson/ne_10m_populated_places.geojson -> `ne_10m_populated_places.geojson` (about 19 MB, not committed)
  - sha256 `9b8e3de09048ef00dfc70357dbb9fa324493f214b5e0ae4daf1aa79a8d10116b` (the script refuses any other file).
  - Licence: public domain. Terms of use read on 2026-11-21 (https://www.naturalearthdata.com/about/terms-of-use/): "All versions of Natural Earth raster + vector map data found on this website are in the public domain. You may use the maps in any manner, including modifying the content and design, electronic dissemination, and offset printing." and "No permission is needed to use Natural Earth. Crediting the authors is unnecessary."
- Properties used: `NAME`, `LATITUDE`, `LONGITUDE`, `POP_MAX` (the larger `POP_MAX` wins when a name appears twice). The `TIMEZONE` field is not used; IANA names are written in the script.

## World map land grid (`tools/build-world-map.mjs`)

Re-download and rebuild:

    node tools/build-world-map.mjs --fetch

Source, pinned (same repository and commit as the cities):

- https://raw.githubusercontent.com/nvkelso/natural-earth-vector/ca96624a56bd078437bca8184e78163e5039ad19/geojson/ne_110m_land.geojson -> `ne_110m_land.geojson` (not committed)
  - sha256 `9e0729ee253ca7d7a5c4ae9395fb1902264c5377c52e224d13dd85010e2835d9` (the script refuses any other file).
  - Licence: public domain, same terms of use as above (checked 2026-11-21).
- Output `src/map/land-mask.v1.json`: a 180 x 90 grid of 2 degree cells; a cell is land when its centre is inside a land polygon (even-odd rule).
