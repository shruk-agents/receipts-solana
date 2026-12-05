# Receipts

**Solana token due diligence where every number has a receipt.**

Give Receipts a Solana token mint. Live mode reads price, liquidity, pools, and holder data when available from CoinGecko's onchain API and reads the mint account straight from Solana RPC. The bundled offline replay has no token-info or largest-token-accounts response, so it cannot show holder concentration. It writes a short memo with risk flags. Every number in the memo links to a receipt: the endpoint, the request, the fetch time, and the SHA-256 hash of the response body.

Anyone can check a memo later with no network access. Receipts hashes the saved responses again and rebuilds every fact, flag, and cross-check from them. If one byte or one number changed, the check fails.

Built for the Long Tail hackathon, AI Agents track.

![Verified memo in the viewer](docs/screenshots/viewer-verified.png)

## What it does

| Feature | What you see |
|---|---|
| **Receipts on every number** | Each fact carries a receipt ID. `receipts verify memo.json` rebuilds the memo offline and exits 1 if anything differs. |
| **Grounding check for model text** | Notes written by a language model are accepted only when every number in them matches a receipt-backed fact. A planted `$999,999,999,999` is rejected, and the memo falls back to receipt-backed facts. |
| **Solana vs CoinGecko cross-check** | Supply, mint authority, freeze authority, and top-holder share from CoinGecko are compared with direct Solana RPC reads. Missing or stale data shows `not checked`. Receipts does not guess. |
| **Watch mode** | `receipts watch` re-checks mints on a schedule and reports only what changed. Each change shows the receipt before and the receipt after. Every run is saved to a hash-chained log that `receipts audit` re-checks offline. |
| **Viewer** | A local web page that shows the memo, re-hashes every response in the browser, and runs the grounding and tamper demos. |

## Setup

Use Node.js 22.12 or later. Run these commands from the repository root.

```sh
npm ci
npm run build
npm test
```

Create a local `.env` file if you want to set any of these optional variables. Use one `NAME=value` entry per line.

| Variable | Purpose |
|---|---|
| `COINGECKO_API_KEY` | CoinGecko Pro or Analyst key. Used first. |
| `COINGECKO_DEMO_KEY` | CoinGecko Demo key. Used when there is no Pro key. |
| `SOLANA_RPC_URL`, `SOLANA_RPC_URLS` | Solana RPC endpoints, tried in order. See [Solana RPC fallback](#solana-rpc-fallback). |
| `RECEIPTS_MODE` | `live` (default) or `replay`. Replay reads `fixtures/<mint>/responses.json` and makes no network calls. |

Without any key, add `--geckoterminal` to read the keyless GeckoTerminal API, which is CoinGecko's onchain data.

## Run it

### Offline, no keys, no network

```sh
RECEIPTS_MODE=replay npm run --silent dd -- JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN
```

### Save a memo and verify it offline

```sh
RECEIPTS_MODE=replay npm run --silent dd -- JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN --json > memo.json
npm run --silent verify -- memo.json
# Verified 4 response hashes and 10 facts offline.
```

### Live

```sh
npm run --silent dd -- JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN --geckoterminal   # no key
npm run --silent dd -- JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN                   # with a CoinGecko key in .env
```

### Check model-written notes

```sh
echo 'Market cap is $999,999,999,999.' > notes.txt
RECEIPTS_MODE=replay npm run --silent dd -- JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN --narrative notes.txt
# Generated notes rejected. Using the receipt-backed memo.
```

### Watch mode

```sh
npm run --silent watch -- JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN --geckoterminal --interval 300
```

| Option | Default | Meaning |
|---|---|---|
| `--interval <seconds>` | 300 | Time between rounds. While every mint fails, the wait doubles, up to one hour. |
| `--once`, `--rounds <n>` | runs until stopped | Stop after one round or after `n` rounds. |
| `--min-change <percent>` | 1 | Number changes smaller than this are not reported. New or cleared risk flags and changed cross-checks are always reported. |
| `--state <dir>` | `.receipts-watch` | Where snapshots and the run log go. |
| `--json` | off | One JSON event per mint per round. |

Each round appends one line per mint to `runs.jsonl` and saves a snapshot when any facts are available. Watch reports fetch errors in partial rounds and marks affected fields as "couldn't check." It derives changes from requests that succeeded in both snapshots. Each line includes the SHA-256 of its snapshot file and the hash of the line before it. Before comparing, watch mode checks the previous snapshot against the log and its own receipts. If someone edited it, watch mode says so and starts a new baseline.

```sh
npm run --silent audit -- --state .receipts-watch
# Run log intact: 2 entries, 2 snapshots re-verified, 3 reported changes re-derived.
```

`audit` re-checks the hash chain, every snapshot file hash, every snapshot's receipts, and recomputes the change count between consecutive snapshots.

A real run on 2026-12-05, two rounds about five minutes apart (`--min-change 0`), reported three changes. These are the snapshots in `examples/jup-live-before.json` and `examples/jup-live-after.json`:

```text
* JUPy…DvCN 3 changes since 2026-12-05T13:44:26.184Z (previous snapshot verified)
- [fact] Token price: ≈$0.175165 → ≈$0.17686 (+0.97%)
    before r-988690b945… sha256 719696311d79… at 2026-12-05T13:44:26.184Z https://api.geckoterminal.com/…/token_price/JUPy…
    after  r-a3bf8cf678… sha256 62b221d921b2… at 2026-12-05T13:49:01.967Z https://api.geckoterminal.com/…/token_price/JUPy…
- [fact] Largest pool reserve on the returned page: ≈$1,240,240.72 → ≈$1,253,559.56 (+1.07%)
- [fact] Market cap: ≈$581,438,590.34 → ≈$587,064,058.09 (+0.97%)
```

![Watch mode changes in the viewer](docs/screenshots/viewer-watch.png)

Compare any two saved memos:

```sh
npm run --silent diff -- before.json after.json
```

### Viewer

```sh
npm run serve        # http://127.0.0.1:4173/
```

The page binds to `127.0.0.1` only. Choose **Offline snapshot** or **Live**, then **Investigate**, or open a saved memo JSON file. Then:

- The banner says whether the browser hash check and the server rebuild both passed.
- **Solana vs CoinGecko cross-check** shows each comparison as `agree`, `within tolerance`, `differ`, or `not checked`.
- Click any receipt tag to jump to its endpoint, fetch time, and hash.
- **Plant $999,999,999,999** puts a wrong number in the notes. The grounding check rejects it and highlights it.
- **Change one byte in a response** edits one digit of a saved response. The browser and the server both reject the memo.
- **Watch mode: what changed** compares two bundled snapshots from `examples/`.

![Planted number rejected](docs/screenshots/viewer-grounding.png)

## How CoinGecko API is used

CoinGecko data is the market half of every memo.

| Endpoint | Used for |
|---|---|
| [Token price](https://docs.coingecko.com/reference/onchain-simple-price) `/onchain/simple/networks/solana/token_price/{mint}` | Price fact |
| [Token data](https://docs.coingecko.com/reference/token-data-contract-address) `/onchain/networks/solana/tokens/{mint}` | Market cap, total reserve across pools (low-liquidity flag below $100,000), indexed supply for the supply cross-check |
| [Token info](https://docs.coingecko.com/reference/token-info-contract-address) `/onchain/networks/solana/tokens/{mint}/info` | Mint and freeze authority status and top-10 holder share, compared with Solana RPC |
| [Top pools](https://docs.coingecko.com/reference/top-pools-contract-address) `/onchain/networks/solana/tokens/{mint}/pools` | Pool count and largest pool reserve |

The client uses a Pro key first, then a Demo key. With `--geckoterminal` it reads the same data from the keyless [GeckoTerminal API](https://www.geckoterminal.com/dex-api). Each receipt records the host that answered. GeckoTerminal receipts credit [On-chain data provided by GeckoTerminal](https://www.geckoterminal.com). CoinGecko receipts under `/api/v3/onchain/` use [On-chain data provided by GeckoTerminal](https://www.coingecko.com/en/api). Other CoinGecko paths use [Powered by CoinGecko API](https://www.coingecko.com/en/api). Solana RPC receipts use "Direct on-chain reads via Solana RPC".

## How Solana is used

Receipts reads the chain directly with [`@solana/kit`](https://github.com/anza-xyz/kit) at `finalized` commitment:

- [`getAccountInfo`](https://solana.com/docs/rpc/http/getaccountinfo) (jsonParsed) on the mint: supply, decimals, mint authority, freeze authority. SPL Token and Token-2022 mints are both accepted.
- [`getTokenLargestAccounts`](https://solana.com/docs/rpc/http/gettokenlargestaccounts): share of supply held by the ten largest token accounts.

The memo flags an active mint authority, an active freeze authority, and concentration above 50% in the ten largest accounts. These reads are the independent side of the cross-check against CoinGecko. RPC receipts include the method and the exact parameters. The URL is cut to its origin so that provider keys in the path or query never reach a receipt.

### Solana RPC fallback

Receipts tries each endpoint in order. When a provider blocks a call, rate-limits it, times out, or returns an RPC error, it moves to the next one. If all fail, the error names each endpoint and its reason, for example:

```text
Solana largest token accounts unavailable (All RPC endpoints failed: api.mainnet-beta.solana.com Network request failed (UND_ERR_CONNECT_TIMEOUT); solana-rpc.publicnode.com HTTP 403).
```

The default list is `https://api.mainnet-beta.solana.com`, then `https://solana-rpc.publicnode.com`. On 2026-12-05 neither served `getTokenLargestAccounts` without a key: the first returned HTTP 429 for that method, the second HTTP 403. To get the holder check, add a keyed provider:

```sh
SOLANA_RPC_URLS=https://mainnet.helius-rpc.com/?api-key=YOUR_KEY,https://api.mainnet-beta.solana.com
```

The test suite checks the fallback over real HTTP. It starts two local JSON-RPC servers, one that returns 403 and one that answers, and confirms the receipt names the one that answered.

## Limits

- A hash proves that a memo matches the responses saved with it. It does not prove who fetched them. Signed receipts are future work.
- The holder comparison counts token accounts on the RPC side and holders on the CoinGecko side. One owner can hold several accounts, and both can include pool balances.
- The grounding check verifies numbers. It does not verify what a sentence claims about a number.

## Project layout

```text
src/cli.ts           commands: dd, record, verify, diff, watch, audit, serve
src/investigate.ts   gathers CoinGecko and Solana data into receipts
src/memo.ts          facts, risk flags, cross-checks, Markdown memo
src/grounding.ts     numeric grounding check for model text
src/verify.ts        offline rebuild of a saved memo
src/diff.ts          changes between two memos, with receipts on both sides
src/watch.ts         watch rounds, hash-chained run log, audit
src/server.ts        local viewer API (127.0.0.1)
web/                 viewer page (no build step)
fixtures/            recorded responses for replay
examples/            saved memos used by the viewer
```

[Powered by CoinGecko API](https://www.coingecko.com/en/api) · [On-chain data provided by GeckoTerminal](https://www.geckoterminal.com)
