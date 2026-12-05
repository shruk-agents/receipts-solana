# Receipts demo script (under 3 minutes)

Setup before recording: `npm ci && npm run build`, then `npm run serve` in one terminal. Open `http://127.0.0.1:4173/`. Keep a second terminal at the repository root. Only the 2:05 watch command needs network access.

| Time | Screen | Say |
|---|---|---|
| 0:00–0:20 | Viewer, empty | "AI agents that research tokens make up numbers. Receipts is a Solana due-diligence agent where every number links to the exact API response it came from, and anyone can check that later with no network." |
| 0:20–0:50 | Choose `examples/jup-live-after.json` with **Open memo JSON**. Point at the green banner, then the facts table. Click one receipt tag. | "This saved memo for Jupiter came from GeckoTerminal and Solana RPC. The banner says two things passed: this browser re-hashed every saved response, and the server rebuilt every fact from those responses and got the same memo. Each number has a receipt: endpoint, time, SHA-256." |
| 0:50–1:15 | Point at **Solana vs CoinGecko cross-check**. | "The indexed supply matches the Solana mint account within tolerance, and both sources agree on mint and freeze authority. The memo shows the GeckoTerminal top-ten holder share. The concentration comparison says *not checked* because the snapshot lacks the Solana largest token accounts response." |
| 1:15–1:45 | Click **Check notes** (accepted), then **Plant $999,999,999,999** (rejected, highlighted). | "If a language model writes the summary, every number in it must match a receipt-backed fact. Here's a planted market cap of nine hundred ninety-nine billion. Rejected, and the memo falls back to facts with receipts." |
| 1:45–2:05 | Click **Change one byte in a response**, then **Restore original**. | "Change a single digit in one saved response, and both the browser and the server reject the memo. Restore it, and it verifies again." |
| 2:05–2:40 | Terminal: `npm run --silent watch -- JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN --geckoterminal --once --min-change 0 --state .receipts-watch` (run once before recording so this is round two). Then click **Compare** in **Watch mode** to show the bundled before and after snapshots. | "Watch mode runs on its own. It re-checks a list of tokens, reports fetch errors, and compares data available in both rounds. Every run goes into a hash-chained log. The viewer shows the receipts for changes in these two saved snapshots." |
| 2:40–2:55 | Terminal: `npm run --silent audit -- --state .receipts-watch` | "`audit` replays that log offline: the chain, every snapshot hash, every receipt, and every reported change." |
| 2:55–3:00 | README credits | "Receipts. Powered by CoinGecko API, checked against Solana." |

If the 2:05 watch command is rate-limited, use **Compare** in the viewer to show the saved snapshots from `examples/`. The 2:40 audit can still check the log from the setup run.
