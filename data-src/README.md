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

## Constellation illustrations and alignment data (`tools/build-constellation-art.mjs`)

Re-download and rebuild:

    node tools/build-constellation-art.mjs --fetch

Run it without `--fetch` to rebuild from the files already in this folder. The script checks every original against the SHA-256 values in `tools/constellation-art-hashes.json` (85 files) and refuses any file that differs. `--hash` rewrites that file from the files in this folder. Needs `stellarium-western-index.json` (constellation lines above) and `hyg_v44.csv.gz` (star catalog above).

Source, pinned:

- Stellarium `stellarium-skycultures`, repository https://github.com/Stellarium/stellarium-skycultures, commit `2d80ce70984c14bba7da2d31a0f9b27e292861c9` (same commit as the constellation lines)
  - https://raw.githubusercontent.com/Stellarium/stellarium-skycultures/2d80ce70984c14bba7da2d31a0f9b27e292861c9/western/illustrations/<name> -> `stellarium-illustrations/<name>` (85 `.webp` files; the names come from `image.file` in `stellarium-western-index.json`, original spelling kept, for example `horlogium.webp`)
  - Authorship and licence, from `western/description.md` (quoted): "Illustrations by Johan Meuris." / "Text and data: CC BY-SA" / "Illustrations: Free Art License". No file states a version of the Free Art License.
  - Files at the repository root at that commit (GitHub API, checked 2026-11-22): `.gitignore`, `LICENSE-AGPL-3.0.txt`, `README.md`, `common_names.tab`, `common_names_refs.tab`, `translate_po.py`, `update_po.py`, `utils.py`. In `western/`: `description.md`, `illustrations`, `index.json`, `po`.
- Alignment: `image.size` and `image.anchors` (`pos`, `hip`) of each constellation in `stellarium-western-index.json`; star positions (`ra` in hours times 15, `dec` in degrees, J2000) from `hyg_v44.csv.gz`.
- Which pictures ship is decided by `tools/constellation-art-review.json` (see `docs/constellation-art-review.md`). Excluded pictures are never copied into `public/data/art/` and their names are not written to the output.
- Outputs: `public/data/art/*.webp` (byte-identical copies; the folder is emptied first, so it holds exactly the listed files and `LICENSE.md`), `public/data/art/LICENSE.md`, `public/data/constellation-art.v1.json`.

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

## Observation targets (`tools/build-targets.mjs`)

Re-download and rebuild:

    node tools/build-targets.mjs --fetch

Run it without `--fetch` to rebuild from the files already in this folder (it also needs `hyg_v44.csv.gz` from the star catalog above). The script refuses any file whose sha256 differs from the pinned value.

Sources, pinned:

- OpenNGC, repository https://github.com/mattiaverga/OpenNGC, commit `be3cd6c5498806a2fbb2f7e0452ef802dbb02be0` (default-branch HEAD on 2026-11-21, committed 2026-10-18)
  - https://raw.githubusercontent.com/mattiaverga/OpenNGC/be3cd6c5498806a2fbb2f7e0452ef802dbb02be0/database_files/NGC.csv -> `openngc-NGC.csv` (about 3.9 MB), sha256 `54abea0b57b0a103831bfc7a8e3a99a23acfbf4bb581fcf3d8af539cbb826c84`
  - https://raw.githubusercontent.com/mattiaverga/OpenNGC/be3cd6c5498806a2fbb2f7e0452ef802dbb02be0/database_files/addendum.csv -> `openngc-addendum.csv`, sha256 `c93f983dda6780b76b7b2e9271a856a892627710148a982ee98101a54c642fdd`
  - Licence: CC BY-SA 4.0. Repository `README.md` (read 2026-11-21): "OpenNGC is released under CC-BY-SA-4.0 license, which allows the use for a wider range of cases." `.reuse/dep5`: `Files: *`, `License: CC-BY-SA-4.0`; the licence text is in `LICENSES/CC-BY-SA-4.0.txt` (the repository has no root `LICENSE` file). Share-alike applies to `src/targets/targets.generated.json`, which is released under the same terms. The README asks users of the underlying data to acknowledge NED, HyperLEDA and SIMBAD; ATTRIBUTION.md names them.
  - Semicolon-separated, header row. Columns used: `Name`, `Type`, `RA` (hh:mm:ss.s), `Dec` (+dd:mm:ss.s), `MajAx`, `MinAx`, `PosAng`, `B-Mag`, `V-Mag`. Empty cells stay `null` in the output.
- Washington Double Star Catalog summary file, https://www.astro.gsu.edu/wds/ (U.S. Naval Observatory product, served by Georgia State University). There is no commit to pin; the copy fetched on 2026-11-21 is pinned by sha256.
  - https://www.astro.gsu.edu/wds/Webtextfiles/wdsweb_summ2.txt -> `wdsweb_summ2.txt` (about 20 MB, not committed), sha256 `937e5ffaba92e4bcee791b92c6b321f698dc7d048a5e44c96ce9684470aa544f`
  - https://www.astro.gsu.edu/wds/Webtextfiles/wdsweb_format.txt -> `wdsweb_format.txt`, sha256 `2a68bcc1ffea255c446e5d2806ca5f0360d57a37cb505e17fa531028cb6894b4`
  - `wdstext.html` (usage notes, read 2026-11-21) was also saved here for reference. It has no licence text; it asks: "If the WDS and associated databases were helpful for your research work, the following acknowledgement would be appreciated: 'This research has made use of the Washington Double Star Catalog maintained at the U.S. Naval Observatory.'" That sentence is repeated in ATTRIBUTION.md.
  - The file is rewritten by the maintainers, so a later `--fetch` will fail the sha256 check; to move to a newer copy, update the pinned hashes in the script and review the output diff.
  - Fixed-width lines (columns in `wdsweb_format.txt`). Position angles are for the mean date of the observation (not precessed to J2000).
- HYG v4.4: the file from the star catalog above (not downloaded again; `--fetch` does not touch it).

Each OpenNGC / WDS request sends the same generic User-Agent as the other tools.

## Moon surface grid (`tools/build-moon-map.mjs`)

Re-download and rebuild:

    node tools/build-moon-map.mjs --fetch

Source, pinned:

- NASA Scientific Visualization Studio, "CGI Moon Kit", https://svs.gsfc.nasa.gov/4720 (page last updated 2026-01-09, read 2026-11-21)
  - https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/lroc_color_poles_1k.jpg -> `lroc_color_poles_1k.jpg` (1024 x 512, 135.8 KB, not committed), sha256 `b246064f217f8d479df78c49c7c8595a8f5fbda008a72fd539978d2e121e0109` (the script refuses any other file). It is the smallest colour map on the page (the page's 2025 colour map starts at 2k). Equirectangular, "centered on 0 degrees longitude".
  - Terms: SVS help page (https://svs.gsfc.nasa.gov/help/, read 2026-11-21): "All of our content is in the public domain (unless otherwise noted), meaning that it is free to download, use, and redistribute for whatever purposes you see fit." Page 4720 notes nothing else. Credit line on the page: "Please give credit for this item to: NASA's Scientific Visualization Studio". Recorded in ATTRIBUTION.md.
- The script decodes the JPEG with `jpeg-js` (dev dependency, already in package.json for earlier phases).
- Output `src/observe/moon-map.v1.json`: 180 x 90 cells of 2 degrees; column 0 starts at longitude -180, row 0 at latitude +90; values 0-255 as hex text, one row per string.

## Horizons reference values, phase 3 (`tools/fetch-horizons-phase3.mjs`)

    node tools/fetch-horizons-phase3.mjs               # fetch 32 responses, save raw, parse
    node tools/fetch-horizons-phase3.mjs --parse-only  # re-parse tests/fixtures/raw/phase3/

Same endpoint, places and instants as `tools/fetch-horizons.mjs`; nothing is kept in this folder (raw responses go to `tests/fixtures/raw/phase3/`).

## Saturn ring dimensions

No download: the five numbers were read from https://nssdc.gsfc.nasa.gov/planetary/factsheet/satringfact.html on 2026-11-21 (page sha256 `95d44c887d4fa6f235ec0ba0cce2352c6c542243c05cf66e20cdf86ceeddd957`) and written into `src/observe/reference-data.ts`.
