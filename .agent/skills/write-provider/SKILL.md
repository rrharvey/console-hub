---
name: write-provider
description: Create, repair or review a Console Hub provider plugin (a folder with manifest.json and extract.js that reads an AI vendor console's credit balance). Use this whenever someone wants to add a new console or vendor to Console Hub, a balance stopped updating, shows "not found" or a wrong number, a vendor changed their billing page or API, someone asks to capture a console's responses, make a fixture, run test-provider, or review a provider someone else wrote before allowing it.
---

# Write a Console Hub provider

`PLUGINS.md` at the repo root is the reference: manifest fields, the `extract.js`
contract, helpers, sandbox limits, the fixture format. Read it first. `samples/` has
ten sample providers; `samples/openai` and `samples/tavily` are the clearest models.

## How a provider works (enough to reason about it)

The app loads the manifest's `page` in a hidden window with the user's console login,
records the JSON that matches `captures`, and passes it by name to the function in
`extract.js` named after the metric `key`. A capture is either `{ "keys": [...] }`, which
hands the function the first object holding all those keys in any response on `domains`,
or a URL regex, which hands it the whole body of the latest response at a matching URL. The function returns
`{ value, detail? }`, or `null` to keep waiting. It runs in a QuickJS sandbox: plain
JavaScript only, no network, DOM, `Intl` or timers.

## Workflow

Run from the repo root. These use the dev build's console logins, so the person should
sign in to the console in `npm run dev` first and then quit it.

1. **Find the endpoint**: `npm run capture -- https://<console>/<billing page>`.
   A window opens; the person may need to sign in there. It writes
   `captures/<host>-<time>.json`. Look for the response holding the balance by its URL
   and shape. Describe what you find (URL, field names, types), not the values.
2. **Write the provider** in a new folder: copy a sample, then set `id`, `name`, `url`,
   `domains` (as narrow as works), the metric's `page` and `captures`. Write the
   function. Prefer the vendor's internal JSON API over anything in the page's HTML;
   it survives redesigns. Prefer a keys capture: pick key names that together only fit
   the object holding the balance (one distinctive name like `balanceCents`, or two or
   three that appear together). Consoles move data between URLs, and from API calls into
   server-rendered pages, far more often than they rename fields; a keys capture
   survives both. Use a URL capture only when the object has no distinctive keys.
3. **Capture with the provider**: `npm run capture -- <folder>`. It waits until the
   function reads a balance, and says what it read.
4. **Make a fixture**: `npm run fixture -- captures/<file>.json <folder> <name>`. Then edit
   it: change every number to a made-up one, update `expect` to match, and read the whole
   file. Add cases for what varies: another currency, a missing optional capture, a
   response with no balance (`"expect": null`).
5. **Test**: `npm run test-provider -- <folder>`. If the provider is in `samples/`, also
   `npm test` and `npm run check-js`.
6. **Try it**: in the app, **+** > choose the folder > **Allow**.

## Repairing a provider that stopped working

Vendors change their consoles without notice, so this is the most common job. Work
through it end to end; the person only needs to sign in if asked and review the result.

1. **Get the reason.** Ask for the tooltip on the dimmed balance (or read it from what
   they pasted). It says which part broke:
   - "No response on the page held what this provider reads": nothing matched
     `captures`. The data moved to a URL a URL capture doesn't match, or its keys were
     renamed.
   - "no balance came out of it": a capture matched, but `extract.js` returned null. The
     fields it reads changed.
   - "Provider error: …": the function threw; the message says where.
   - "sign in": not a provider problem. They should open that console and sign in.
2. **Capture the page as it is now**: `npm run capture -- <provider folder>`. A window
   opens on their screen; they may need to sign in there. It waits up to a minute for a
   balance and writes `captures/<id>-<time>.json` either way. If the `page` itself now
   redirects or 404s, capture the console's new billing page by URL instead.
3. **Find where the balance went.** Search the capture with a script that prints paths
   and key names, never values, for:
   - the keys the provider uses now. If they're still there under another URL or
     wrapper, a keys capture is the fix.
   - the balance the console shows. Ask the person for the figure on the page if you
     need it; it's the most reliable way to find a renamed field. Search for it in the
     forms it might take (`58.5`, `5850` cents, `58500000` micros, `"58.50"`).
   - If the balance isn't in any JSON response, check whether the page is now
     server-rendered (`self.__next_f` rows are recorded at the page's URL) or fetches it
     only after a click, and see the PLUGINS.md notes on such pages.
   - If the capture tool reads a balance but the app says "not found", the page may show
     a cached balance without fetching it (the app's hidden pages share the visible
     console's storage). Run the app with `CONSOLEHUB_DUMP_DIR=<folder>` (README) and
     check the dump's `requests` for the endpoint. If it's missing, set `page` to the
     endpoint itself; a page that is JSON is recorded.
4. **Fix it**, smallest change first: turn a URL capture into a keys capture if the
   object kept its keys; update `keys` or the function for renamed fields; change `page`
   only if the old one is gone. Keep reading the old shape only when it costs a line or
   two. A response shape the console no longer serves needn't be kept.
5. **Pin it with a fixture**: `npm run fixture -- captures/<file>.json <folder>
   <what-changed>` (e.g. `credits-in-page`), then make every number up, update `expect`,
   and read the whole file. Keep the older fixtures unless their shape can no longer
   match a capture at all; remove those and say why in the commit.
6. **Test**: `npm run test-provider -- <folder>`; for a sample also `npm test` and
   `npm run check-js`.
7. **Clean up and hand over.** Delete the capture. Before committing, grep the staged
   diff for anything real you saw (below). The commit message says what the console
   changed (URLs, field names), never values. Tell the person to add the provider again
   in the app (**+** > the folder > **Allow**): approval covers the exact files, so their
   installed copy keeps running the old version until they do.

## Account data: the rules, and why

A capture is a full recording of a signed-in console: names, emails, org and project
IDs, API key prefixes, session tokens, real balances. Fixtures and samples get committed
and shared with the team. Real account data has leaked into this repo's history before,
which is why these rules exist.

- Never commit, attach, paste or print a capture. `captures/` is gitignored; keep them
  there and delete them when done. When describing what's in one, give URLs and field
  names, not values.
- Fixtures use made-up numbers. `npm run fixture` strips identifying strings and keeps
  only the fields the function reads, but it keeps numbers on purpose; you replace them.
- Before committing, search the staged diff for anything real you saw while working:
  org/project IDs, emails, the actual balances. For example:
  `git diff --cached | grep -nE '<id fragment>|<email>|<real balance>'`.
- Don't send capture contents to any outside service.

## Reviewing someone else's provider

Before the person allows it, check:

- `domains` and `page` are what the provider needs, and no broader. The page loads with
  their login.
- `captures` only match the responses `extract.js` uses.
- `extract.js` only reads captures and returns text. The sandbox blocks network access, but
  odd code is still a reason to ask.
- `author` says who it's from. It's unverified, so trust comes from how they got it.
- `npm run test-provider -- <folder>` passes.
