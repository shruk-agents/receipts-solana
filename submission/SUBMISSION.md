# Superteam Earn submission: Receipts

Paste each section into the matching field. Upload `receipts-demo.mp4` (same folder, 2:22, 1080p, captioned, no voiceover) to YouTube or Loom as unlisted and paste that link into the video field.

---

## Project title

Receipts: Solana token due diligence where every number has a receipt

## One-line pitch

An AI due-diligence agent for Solana tokens that attaches a SHA-256 receipt to every number, so anyone can check the memo later, offline, and catch a made-up or altered figure.

## Description (about 150 words)

AI agents that research tokens often state numbers nobody can trace. Receipts fixes that for Solana. Give it a token mint and it pulls market data from the CoinGecko onchain API (or keyless GeckoTerminal) and reads the mint account straight from Solana RPC. It writes a short memo with risk flags, and every number links to a receipt: the endpoint, the request, the fetch time, and the SHA-256 hash of the response body.

Anyone can check a memo later with no network. Receipts re-hashes the saved responses and rebuilds every fact from them, so a changed byte or a changed number fails the check. Text written by a language model is accepted only when every number in it matches a receipt-backed fact. A planted $999,999,999,999 market cap is rejected.

CoinGecko figures are cross-checked against direct Solana reads. Watch mode re-checks tokens on a schedule, reports only what changed, and keeps a hash-chained log that `audit` replays offline.

## Key features

- **A receipt on every number.** Each fact carries the endpoint, request parameters, fetch time and SHA-256 of the response. `receipts verify memo.json` rebuilds the memo offline and fails if anything differs.
- **Grounding check for model-written text.** Notes are accepted only if every number matches a receipt-backed fact. Unmatched numbers are rejected and highlighted, and the memo falls back to receipt-backed facts.
- **Solana vs CoinGecko cross-check.** Supply, mint authority, freeze authority and top-10 holder share from CoinGecko are compared with direct Solana RPC reads. Missing data shows `not checked` instead of a guess.
- **Tamper detection.** Change one digit in one saved response and both the browser (Web Crypto SHA-256) and the server reject the memo.
- **Watch mode with an audit log.** `receipts watch` re-checks a list of mints, reports fetch errors and changes, and shows the receipt before and after each change. Every run is appended to a hash-chained log; `receipts audit` re-verifies the chain, every snapshot and every reported change offline.
- **Solana RPC fallback.** Endpoints are tried in order when a provider blocks, rate-limits or times out, and every failure is named. Provider keys in RPC URLs never reach a receipt.
- **Local viewer.** A web page that shows the memo, re-hashes every response in the browser, and runs the grounding, tamper and watch-mode demos. Works fully offline with bundled snapshots.

## Repository

https://github.com/shruk-agents/receipts-solana

## Track

AI Agents

## Tech used

- TypeScript on Node.js 22 (no framework)
- [`@solana/kit`](https://github.com/anza-xyz/kit) for Solana JSON-RPC reads at `finalized` commitment
- CoinGecko onchain API (Pro or Demo key) and the keyless GeckoTerminal API
- SHA-256 via Node `crypto` and the browser's Web Crypto API
- Exact decimal arithmetic with `BigInt`, so displayed values never drift from the raw responses
- Plain HTML, CSS and JavaScript viewer served from `127.0.0.1`, no build step
- Vitest test suite (57 tests), including RPC fallback tested against local JSON-RPC servers

## CoinGecko endpoints used

| Endpoint | Used for |
|---|---|
| `/onchain/simple/networks/solana/token_price/{mint}` | Token price |
| `/onchain/networks/solana/tokens/{mint}` | Market cap, total reserve across pools (low-liquidity flag), indexed supply for the supply cross-check |
| `/onchain/networks/solana/tokens/{mint}/info` | Mint and freeze authority status, top-10 holder share (compared with Solana RPC) |
| `/onchain/networks/solana/tokens/{mint}/pools` | Pool count and largest pool reserve |

A Pro key is tried first, then a Demo key. Without a key, `--geckoterminal` reads the same data from `https://api.geckoterminal.com/api/v2/...`. Each receipt records which host answered, and the memo carries the matching attribution ("Powered by CoinGecko API" or "On-chain data provided by GeckoTerminal").

## Solana endpoints used

| RPC method | Used for |
|---|---|
| `getAccountInfo` (`jsonParsed`) on the mint | Supply, decimals, mint authority, freeze authority. SPL Token and Token-2022 mints. |
| `getTokenLargestAccounts` | Share of supply held by the ten largest token accounts |

The memo flags an active mint authority, an active freeze authority, and more than 50% of supply in the ten largest accounts. Default endpoints are `https://api.mainnet-beta.solana.com` then `https://solana-rpc.publicnode.com`; add a keyed provider through `SOLANA_RPC_URLS` to get the holder check, since public endpoints refuse `getTokenLargestAccounts`.

## Try it in two minutes (no keys, no network)

```sh
git clone https://github.com/shruk-agents/receipts-solana && cd receipts-solana
npm ci && npm run build
RECEIPTS_MODE=replay npm run --silent dd -- JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN
npm run serve   # open http://127.0.0.1:4173/
```

## Limits

A hash proves a memo matches the responses saved with it, not who fetched them; signed receipts are future work. The grounding check verifies numbers, not what a sentence claims about them.
