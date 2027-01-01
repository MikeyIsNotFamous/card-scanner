# Card Scanner
Home Screen web app: point the camera at a binder page, see live prices, keep the cards in binders.

- `app/` the web app (no build step). Everything the user saves stays on the phone.
- `pipeline/` fetches the card catalog and prices, trains the recognition and condition models, builds `app/data`.
- `.github/workflows/publish.yml` refreshes prices and newly released cards daily, then publishes `app/`.

Test locally: `python -m http.server 8765 --directory app`, then open `http://localhost:8765/?video=_test/clip.mp4` to use a video in place of the camera.

Prices: TCGplayer market prices through tcgcsv.com. Pokémon card pictures belong to their owners and are loaded from TCGplayer, not stored here.

Condition and slabs
- `app/js/label.js` reads slab labels on the phone with PaddleOCR's PP-OCRv5 mobile text models (Apache 2.0, converted by PaddlePaddle).
- `app/js/condition.js` runs the guided front and back check. Its model was trained with `pipeline/train_condition.py` on scans of PSA-graded cards from the public Hugging Face dataset `jyesr/pokemon-tcg-grading`, which states no license. The images are not stored or published here. Settle that before any commercial use.
- `pipeline/check_condition.py` scores it on cards it never saw and picks the cut-offs, which lean near mint on purpose. It is an estimate, not a grade.

Scanning and photos
- `app/js/worker.js` finds and names cards, both in live video and in one still photo (`still`). Cards it is unsure about are shown as "?" and never counted until confirmed.
- BREAK and LEGEND cards are printed sideways. The matcher stores them a quarter turned, and the finder takes a second, turned look when it needs one. The published finder blends 60% of the original weights with 40% of a run continued with sideways cards (`train_detect.py ... continue`), which kept accuracy on ordinary cards.
- `app/js/scan.js` restarts recognition by itself if it crashes or stops answering.

Look-alikes (stamped and plain, reprint and original, 1st Edition)
- The first match names the card. `worker.js` then compares one sharper view (`detail.onnx`) with that card's look-alikes, only in the spots where their pictures differ (`twins.bin`). The price never waits for it: a close call is looked at again in the next frames and corrected. If the files are missing or incomplete, scanning carries on without the check.
- `first.onnx` looks for the 1st Edition mark in the three places western cards print it. Japanese marks are too small for live video, so that stays a manual choice.
- Rebuild: `train_detail.py`, then `twins.py <raw> <pictures> app/models`; `train_first.py` for the mark. Each file's header has the details. `update_index.py` adds new cards to their groups every day. `detail.onnx` and `twins.bin` belong together: rebuild the second whenever the first changes.
- Both were trained partly on the same PSA scans as the condition model, so the same licence note applies.

Server (`server/`, Cloudflare Worker): encrypted live shares, sold prices from PokeInvest (`PRICE_KEY`), PSA cert records (`PSA_KEY`, 100 lookups a day on the free account). Keys are Cloudflare secrets, never in this repository.
