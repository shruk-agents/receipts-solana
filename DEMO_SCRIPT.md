# Receipts demo script (under 3 minutes)

Setup before recording: `npm ci && npm run build`, then `npm run serve` in one terminal. Open `http://127.0.0.1:4173/`. Keep a second terminal at the repository root. Every step below works offline except step 5.

| Time | Screen | Say |
|---|---|---|
| 0:00–0:20 | Viewer, empty | "AI agents that research tokens make up numbers. Receipts is a Solana due-diligence agent where every number links to the exact API response it came from, and anyone can check that later with no network." |
| 0:20–0:50 | Click **Investigate** (Offline snapshot, JUP mint). Point at the green banner, then the facts table. Click one receipt tag. | "This memo for Jupiter came from CoinGecko's onchain API and Solana RPC. The banner says two things passed: this browser re-hashed every saved response, and the server rebuilt every fact from those responses and got the same memo. Each number has a receipt: endpoint, time, SHA-256." |
| 0:50–1:15 | Point at **Solana vs CoinGecko cross-check**. | "Receipts doesn't trust one source. Supply from CoinGecko is checked against the mint account read straight from Solana. Mint and freeze authority and top-holder share are compared too. When data is missing, it says *not checked*. It never guesses." |
| 1:15–1:45 | Click **Check notes** (accepted), then **Plant $999,999,999,999** (rejected, highlighted). | "If a language model writes the summary, every number in it must match a receipt-backed fact. Here's a planted market cap of nine hundred ninety-nine billion. Rejected, and the memo falls back to facts with receipts." |
| 1:45–2:05 | Click **Change one byte in a response**, then **Restore original**. | "Change a single digit in one saved response, and both the browser and the server reject the memo. Restore it, and it verifies again." |
| 2:05–2:40 | Terminal: `npm run --silent watch -- JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN --geckoterminal --once --min-change 0 --state demo-watch` (run once before recording so this is round two). Then in the viewer, **Compare** in **Watch mode**. | "Watch mode runs on its own. It re-checks a list of tokens and reports only what changed, each change with the receipt before and the receipt after. Every run goes into a hash-chained log." |
| 2:40–2:55 | Terminal: `npm run --silent audit -- --state demo-watch` | "`audit` replays that log offline: the chain, every snapshot hash, every receipt, and every reported change." |
| 2:55–3:00 | README credits | "Receipts. Powered by CoinGecko API, checked against Solana." |

Fallback if the live call in step 6 is rate-limited: skip the terminal command and use the viewer **Compare** panel, which reads saved snapshots from `examples/`.
