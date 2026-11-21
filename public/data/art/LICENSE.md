# Constellation illustrations: source and licence

- Original: the files in `western/illustrations/` of https://github.com/Stellarium/stellarium-skycultures (Stellarium sky cultures), commit `2d80ce70984c14bba7da2d31a0f9b27e292861c9`.
- What the source says (`western/description.md`, quoted):
  - "Illustrations by Johan Meuris."
  - "Illustrations: Free Art License"
  - "Text and data: CC BY-SA"
- Files at the root of the repository at that commit (listed through the GitHub API on 2026-11-22): `.gitignore`, `LICENSE-AGPL-3.0.txt`, `README.md`, `common_names.tab`, `common_names_refs.tab`, `translate_po.py`, `update_po.py`, `utils.py`. In `western/`: `description.md`, `illustrations`, `index.json`, `po`.
- No file in that list states a version of the Free Art License.
- The 76 illustration files in this folder are copies of the originals, byte for byte. Nothing was edited, cropped, recoloured or recompressed (SHA-256 of each original: `tools/constellation-art-hashes.json`).
- 9 of the 85 illustrations are not included. 7 were left out under this criterion (Korean): 사람이나 사람 모습의 가슴, 엉덩이, 성기가 옷이나 다른 것에 가려지지 않고 드러나 있으면 뺀다. 남자의 맨 가슴도 센다. 애매하면 뺀다. 2 were left out for other reasons recorded in the review file (`tools/constellation-art-review.json`), pending a decision by the project owner.
- The alignment data (`../constellation-art.v1.json`) uses the picture positions of the three anchor stars from the source `index.json` and the J2000 positions of those stars from HYG v4.4 (CC BY-SA 4.0).
