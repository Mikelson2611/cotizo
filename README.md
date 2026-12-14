# Cotizo: quotes for PVC, ceiling, paint and plumbing jobs

Cotizo turns measurements into a **material list and a priced quote** for small maintenance and
finishing businesses (PVC and drywall ceilings, painting, PVC plumbing). It is an
[open agentic website](https://github.com/cognizant-ai-labs/agentic-web): a static site with a
published agent network (JSON), a browser runtime and a chat assistant that runs **in the visitor's
browser with the visitor's own AI key**. The site pays for no model calls and has no server.

It was built for a real user: a small maintenance business that quotes ceiling, PVC,
painting and plumbing jobs by hand. The page is fully usable **without** the assistant; the assistant
fills the same forms through the same functions.

## Why it makes money for the contractor

A small contractor loses jobs by answering late: the customer asked three people and the first one with a
number wins. Cotizo makes the contractor **reachable by customers' AI assistants**. An assistant (on a
store, a classifieds site, a customer's own agent) calls `request_quote` with the job type, measurements and
area. The customer types their own contact in a window on Cotizo. The request arrives with the **material
list already computed**, so the contractor only adds prices and sends the quote back in one click. The
quote itself is the same checked arithmetic the contractor uses every day, so replying takes minutes, not an evening.

This is a lead channel, not a revenue claim: Cotizo has no sales numbers and none are invented here.

## How a request really reaches the contractor (no server, so no magic)

Cotizo is a static site. There is no database and no server of ours. So:

1. The customer's assistant calls `request_quote`. A window opens on Cotizo in the **customer's** browser,
   showing the job, the materials and a form for their name and WhatsApp or e-mail. The assistant never sees
   those details and never passes them.
2. On "Save my request" the request is stored **in that browser's localStorage only**. At this point the contractor
   does **not** have it, and the assistant is told so (`delivery.status: "not_sent_yet"`).
3. The window then offers a **WhatsApp** and an **e-mail** button (a `wa.me` / `mailto:` link built from the
   contractor's published `storefront.json`) with a readable summary and a link ending in `#lead=<code>`. The
   **customer** presses it. Only then does the result say `customer_opened_whatsapp` / `..._email`. Cotizo can
   never confirm that the contractor read it, so it never says "delivered".
4. The contractor opens that link (or pastes it into "Add request"). It is decoded, **re-validated from scratch**
   and shown in the **Solicitudes** inbox. Then **Price and send**: the request becomes a quote draft (client, job,
   notes), the contractor fills the missing prices (nothing is ever priced for them), presses the button again
   and gets "Send by WhatsApp / e-mail" links to the customer with the finished quote. The contractor presses them.

If `storefront.json` has no WhatsApp or e-mail, the window says so and the customer copies the text and
sends it themselves. A real deployment that wants automatic delivery needs a server (an inbox endpoint,
e-mail service or a webhook); that is a deliberate non-goal of this free static build.

**Privacy.** The caller gets back only its own reference, the material quantities and the delivery state: never
the customer's contact, never another request, never prices, quotes or the contractor's inbox. `storefront.json`
is public and holds only name, WhatsApp, e-mail, area and offered job types. `acceptsRequestsFrom` in it
defaults to `["*"]` (any customer assistant) because the write only opens a window that the customer confirms
and stores nothing server-side; the contractor can replace it with exact origins to restrict callers.

## What it does

- **Material take-off** from measurements, with the arithmetic shown for every line ("12 m2 + 10% waste
  / (0.25 m x 6 m panel = 1.5 m2) = 9 panels"). Job types: PVC ceiling, drywall ceiling, painting
  (openings, coats, primer, quarter-gallon rounding), PVC plumbing (runs by diameter, fittings).
- **Your prices, never invented.** The price book starts empty. A quote with a missing price is shown as
  *incomplete* and cannot be saved. Money is kept in integer cents.
- **Assumptions you control.** Panel size, waste %, spacing, coverage per liter, etc. are starting rules of
  thumb. Change them to match what your store sells; every job recalculates.
- **Quote**: labor and extra lines, margin %, optional ITBIS 18%, validity, notes, Spanish or English.
  Print / save as PDF, copy as plain text, open in WhatsApp (with the text filled in), numbered saved
  quotes (COT-0001...), JSON backup and import.
- **Everything stays in your browser** (localStorage). No account, no server, no analytics.

## The agent network

Network name `cotizo`, front agent `quote_assistant`, one specialist `materials_estimator`.

| Action (tool `website_<name>`) | Effect | What it wraps |
| --- | --- | --- |
| get_state | read | quote, price book, assumptions, saved numbers, version |
| estimate_materials | read | pure take-off (specialist only), changes nothing |
| add_job | write | add one job to the visible quote (removable on the page) |
| remove_entry | write | remove a job or an extra line |
| set_price | write | the visitor's price for one item (only amounts the visitor stated) |
| set_assumption | write | change a calculation assumption, recalculates jobs |
| add_extra | write | labor / extra line |
| set_details | write | client, title, currency, language, margin, tax, validity, notes |
| get_quote_text | read | quote as plain text (the visitor copies it; nothing is sent) |
| open_request | write | put an incoming request (Solicitudes) into the quote as a draft; sends nothing |
| save_quote | **irreversible** | numbered save; the browser asks the visitor first; refuses stale versions, empty quotes, missing client or missing prices |

The assistant is told to take facts only from tool results, never to invent prices or sizes, and to say what
the site cannot do (send messages, make PDFs itself, know store prices).

### Other agent sites can call it

`bridge/bridge-actions.js` shares two **pure reads** and one **write** (`request_quote`, above) with other sites. The reads: `get_state` (job types and default assumptions) and
`estimate_materials`. A hardware-store or contractor-marketplace agent can ask "how much plafón for 4 x 3 m?"
and get an auditable answer. The bridge cannot see the visitor's quote, prices, clients or saved quotes (a test
checks this). `request_quote` is bridge-only (this page's own assistant does not have it). Network URL: `<site>/cotizo` (folder with `agent-manifest.json`, then the network name).

## Reusable piece

`js/estimator.js` is a zero-dependency ES module (no DOM, storage or network) with the take-off formulas,
usable in any other project, a Node script or another agent site.

## Run it

```shell
node skills/agentify-website/scripts/serve_site.mjs <this folder> --port 8080
```

(`serve_site.mjs` is in the [agentic-web](https://github.com/cognizant-ai-labs/agentic-web) repo; or any static server works for
the page itself, but only that script sends the CORS headers other sites need.) Open the page, expand
**AI model settings** and add your own key (Otari, OpenRouter, OpenAI, ...). Afterwards use **Delete setup** and
close the tab. Default model: `alibaba/qwen3.8-flash` on hosted Otari.

## Tests

```shell
node skills/agentify-website/scripts/build_network.mjs cotizo.hocon --manifest agent-manifest.json --check
node --test "tests/*.test.mjs"
```

The tests use the real runtime with a scripted model (no LLM is called) and check the take-off against numbers
worked out by hand, money in cents, every refusal, the confirmation flow, the dialog text, that the bridge
leaks nothing, and the request flow (validation, forged or damaged codes, hand-off links, the inbox, one-click
pricing, what the calling assistant gets back). The full cross-origin flow (a caller page on another origin,
the confirmation window, the inbox in another browser profile) was also driven end to end in headless Chrome
with a throwaway caller page; that script is not part of the repository.

## Privacy

Messages you type in the chat, and the quote data the assistant reads, go to the LLM provider you choose.
The network file and its instructions are public. No keys or personal data are in any published file.

## Hosting notes

Static hosting. Public files (`agent-manifest.json`, `cotizo.network.json`, `links.json`, `agent-mcp.json`, `.well-known/*`) need
`Access-Control-Allow-Origin: *` (GitHub Pages sends it). `_headers` is included for Netlify / Cloudflare Pages, which can
also send the CSP for `runtime/sandbox-worker.js`; GitHub Pages cannot add custom headers.

## Limits (honest list)

- The runtime is the patched copy of nsdeploy's runtime from the challenge repo, unchanged.
- `write` actions run without a dialog (the patched runtime only confirms irreversible ones). Every write here is
  undoable on the page.
- Default assumptions are rules of thumb, not product specs. Check them against your supplier.
- No live store prices or stock, no accounting, no sending of messages by the site itself (the customer or contractor
  presses the WhatsApp / e-mail buttons), no server-side storage: a request reaches the contractor only through
  that hand-off.
- The runtime lives as long as the page; no background work.

## License

Apache-2.0 (the runtime keeps its own LICENSE in `runtime/`).
