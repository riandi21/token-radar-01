# Token Radar

A token launch radar for the [token-radar-01](https://make.fun) bounty: it reads a sealed snapshot of
DefiLlama's protocol universe, works out which protocols still record no token, ranks them by what a
token launch would plausibly be worth, and writes a static dashboard that shows the ranked board, a
detail view for every protocol, and the concrete steps to farm each one.

## How it works

- `main.ts` (Node 22, standard library only) reads `/input/snapshot.json` (or `--input <file|dir>`),
  scores every rankable pre-token protocol, and writes to the output directory (`/output`, or
  `$MAKEFUN_OUTPUT_DIR`):
  - `board.json` — the ranked board (one row per protocol, with its implied value, confidence, farm
    urgency and an 8-step farm plan),
  - `data.js` — the dashboard's dataset,
  - `dashboard/` and `screenshots/` — this repository's static page and its three screenshots,
  - `dossier.json` — built with `buildDossier` from the kit's `vendor/makefun-board.ts` (vendored
    byte-for-byte).

## The model (`lib/model.ts`, version `comparables-2`)

The implied value of a protocol that records no token is built only from the snapshot's own figures:

1. Every token-bearing protocol in the snapshot gives a market-cap-to-TVL multiple.
2. The **median multiple per category** (≥ 3 comparables) is the category's going valuation; thinner
   categories fall back to the snapshot-wide median.
3. A protocol's base value is `TVL × its category's median multiple`, adjusted by:
   - **momentum**: `1 + clamp(change_7d, -50%, +150%) / 100 × 0.25`,
   - **breadth**: `1 + min(chains, 12) × 0.02`,
   - **freshness**: ×1.15 if listed < 90 days, ×1.10 < 180, ×1.05 < 365, ×0.90 older than 730 days.
4. `implied = max(1, round(base × momentum × breadth × freshness))`, clamped at $100T.

Every row also carries a **confidence** (0–100: comparable count, listed date, data completeness) and a
**farm urgency** (0–100: momentum, freshness, TVL size, chain breadth, watchlist membership). The board
covers the whole watchlist (all 40 slugs) plus **every other rankable pre-token protocol** in the
snapshot, above and below the $50M floor — the early rows the radar exists to find.

Assumptions and caveats (also stated in the dashboard's "About the model" section):

- Implied value estimates what a token launch **would be worth** at the category's going valuation —
  not a prediction that a token comes, or when.
- "Records no token" ≠ "will never have one": the snapshot's record is the limitation, not the protocol's.
- Wrapped, staked or bridged products of tokens that already trade, versioned pools and CEXs are
  excluded, following the field guide's own rule.
- Farm plans are generated from each protocol's own category, chains, TVL and age; nothing is
  special-cased by name, so the same program scores any future snapshot.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
```

Then open `out/dashboard/index.html` in a browser (it reads the `data.js` written beside it — the page
is fully static, no network). Deep links work too: `index.html?detail=<slug>` opens a protocol,
`?cat=RWA&chain=Solana&q=…` pre-filters the board.

## Screenshots

`screenshots/1-board.png` (the board), `screenshots/2-detail.png` (a protocol detail view),
`screenshots/3-filtered.png` (a filtered view) — rendered from this dashboard's own files in headless
Chromium at 1440×900.

## License

MIT — see [LICENSE](./LICENSE).
