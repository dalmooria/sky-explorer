# stars.v1.json: source and licence

- Original: HYG database v4.4 (Hipparcos-Yale-Gliese), by David Nash (astronexus), file `data/hyg/CURRENT/hyg_v44.csv.gz`.
- Location: https://codeberg.org/astronexus/hyg/src/commit/53e3df311869e813ace5f1ad2ec4ce909f13256c/data/hyg/CURRENT/hyg_v44.csv.gz (commit `53e3df311869e813ace5f1ad2ec4ce909f13256c`).
- Licence of the original: Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0), http://creativecommons.org/licenses/by-sa/4.0/. The repository's `LICENSE` states: "This work is licensed under a Creative Commons Attribution-ShareAlike 4.0 International License."
- Origin of the original data: HYG combines the ESA Hipparcos catalogue, the Yale Bright Star Catalog and the Gliese catalogue of nearby stars. The ESA Hipparcos/Tycho data carry a non-commercial condition of their own; the HYG repository's licence file does not mention it. Check the ESA terms before any commercial use.
- Changes made: kept only stars of magnitude 6.5 or brighter and stars used by the constellation lines (none were added, all line stars are within 6.5); removed the Sun; kept 8 columns (id, hip, ra, dec, mag, ci, pmra, pmdec; ra in hours, dec in degrees, proper motion in mas/yr); rounded values (coordinates to 4 decimals, magnitude to 2, colour index to 3, proper motion to 2); empty hip and ci became null and empty proper motion became 0; added a map of HYG id to proper name.
- This file (`stars.v1.json`) is also released under CC BY-SA 4.0.
