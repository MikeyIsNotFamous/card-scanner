# Card Scanner
Home Screen web app: point the camera at a binder page, see live prices, keep the cards in binders.

- `app/` the web app (no build step). Everything the user saves stays on the phone.
- `pipeline/` fetches the card catalog and prices, trains the two recognition models, builds `app/data`.
- `.github/workflows/publish.yml` refreshes prices and newly released cards daily, then publishes `app/`.

Test locally: `python -m http.server 8765 --directory app`, then open `http://localhost:8765/?video=_test/clip.mp4` to use a video in place of the camera.

Prices: TCGplayer market prices through tcgcsv.com. Pokémon card pictures belong to their owners and are loaded from TCGplayer, not stored here.
