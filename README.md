# TraceTray

TraceTray uses machine learning to give site owners real behavioural insight while staying privacy-friendly and lightweight: no cookies, nothing stored on visitors' devices, a tracker of about 5 KB, and two lines to install.

A small tracker records how visitors move, scroll, pause and click. The server groups visits that behave alike, checks each group against the page's goal, and shows what the visits that reached it did differently, so site owners can see what to change and why.

**Live site:** https://tracetray.com

## Features

- cursor movement, clicks, taps, pauses, scrolling, page depth, and page tracking
- no cookies and nothing stored on visitors' devices: the server groups a visit's pages with an ID
  hashed from a daily random salt, the site key, IP, browser and preferred languages; the IP isn't stored and old salts are deleted
- separate desktop and mobile session analysis
- page groups: addresses that share a pattern (`/products/:product`) count as one page, IDs are grouped
  automatically, patterns with many pages are suggested, and each group lists its individual pages with
  daily visit and click counts (full search on Pro)
- client-side route tracking for React, Vue, Angular, Next.js, and other SPA routers
- visitor journeys and recent sessions
- visitor types named from a fixed set of archetypes by comparing each group with its page's average,
  so names stay the same between refreshes; "Ask about this" hands any group to the Ask tab
- Ask: plain-English questions answered by Claude, which looks up the site's own pages, traffic, clicks,
  journeys and analysis history through read-only tools scoped to that website
- cursor attention, mobile reading attention, and interaction summaries
- a chart of how visitors move down each page over time, with the goal and before and after comparisons
- one choice of dates and device that follows you around the page views and is kept in the address
- goals, before and after comparisons, and funnels on Ultra
- weekly emails and alerts when visitor groups shift, CSV export on Pro and up, and an Android app in `mobile/`
- multiple website keys per account
- website rename and removal
- tracker keys that only work on their own website
- Clerk authentication with Google sign-in
- light and dark dashboard themes
- Privacy Policy and Terms of Service pages

## Website keys

Each website uses its own TraceTray key.

When a website has a saved address, only that domain can claim its key. Without one, the key binds to the first
root domain that sends valid tracking data. It then works across all pages and subdomains on that website.

On shared hosts such as `myshopify.com` and `github.io`, each customer's subdomain counts as its own website.

These share one key:

```text
example.com
www.example.com
shop.example.com
example.com/about
```

A different root domain needs another key.

Do not reuse one key across unrelated websites.

In production, Free and Starter support one website, Pro up to five and Ultra up to ten; Enterprise is set per account.

Removing a website deletes its visits, analyses, reports, daily counts, page pictures and site key. Removing the last website resets it to `My website` and generates a new key.

## Tracker setup

Add the tracker to each page you want to track:

```html
<script>
  window.TraceTray = { endpoint: "https://tracetray.com/collect", key: "YOUR_SITE_KEY" };
</script>
<script src="https://tracetray.com/client/tracker.js" defer></script>
```

Use the same key on every page and subdomain of one website.

Client-side route changes are detected automatically. History API navigation, browser back and forward actions, and route-style hashes such as `#/settings` start separate page sessions without reloading the tracker.

## Refresh limits

### Refresh this page

- first 10 refreshes each UTC day run immediately
- later refreshes are limited to once every 10 minutes

### Refresh all pages

- limited to once per hour

These limits are enforced by the server.

## Project structure

```text
tracetray/
├── analysis/
│   ├── extractFeatures.js
│   └── featureModules/
├── client/
│   └── tracker.js
├── data/
│   ├── features/
│   └── output/
├── deploy/
│   └── nginx.conf
├── dev/
│   ├── demo/
│   └── scale/
├── docker/
├── ml/
│   └── analyze.py
├── mobile/
├── packages/
│   └── shared/
├── scripts/
│   ├── build-tracker.js
│   └── deploy.sh
├── server/
│   ├── public/
│   ├── package.json
│   └── server.js
└── web/
```

## Checks

```bash
npm ci --prefix server
npm ci --prefix analysis
npm run smoke --prefix server
npm test --prefix server
```

GitHub Actions runs the tests, builds the web and Android bundles and runs the ML checks on pushes to main and
pull requests. The regression tests use local fixtures and child processes and don't call paid APIs. Each extraction or clustering process has a five-minute timeout, and
failed extraction stops the analysis before any old dataset can be reused.

Tests that need a database (`server/tests/*.db.test.js`) are skipped unless `TEST_MONGODB_URI` points at a throwaway
MongoDB. Each creates its own database and drops it afterwards.

## Requirements

- Node.js
- npm
- Python 3
- MongoDB
- PM2 for production deployment
- Nginx for production deployment
- Clerk account
- Anthropic API key for Ask (optional)

## Local demo

The quickest way to see the dashboard is the demo. It runs in Docker, so you don't need an account or any keys.

```bash
npm run demo
```

Then open `http://localhost:5173/app/` to use the dashboard as the seeded Morrowpine store. Starting takes a
minute or two because the store is rebuilt each time, and dashboard edits reload as you save.

The demo is for local use and isn't part of production builds. It doesn't read `.env` or reach the internet,
which also means Ask, email, billing and alerts don't work in it. It shares port 5173 with the normal dev stack,
so stop that first. When you're done, `npm run demo:stop` removes the demo.

## Large local dataset

For testing how the dashboard holds up on a busy site. It has about 10 million visits over six months: a large
store, a few smaller sites, some nearly empty ones and 2,000 other accounts sharing the database.

```bash
npm run scale:build
npm run scale
docker compose -f dev/scale/compose.yml exec server node ../dev/scale/measure.cjs
```

The build takes a while and needs a few tens of gigabytes of Docker disk. Set `SCALE=0.01` before it for a quick
small one. It finishes by analysing each site's busiest pages, so their visitor groups are there when you open them.
The dashboard is at `http://localhost:5174/app/`, and the measure script times dashboard requests, analyses,
background queries and the collector, then removes the visits it sent. `npm run scale:stop` keeps the data;
`npm run scale:remove` deletes it.

## Local setup with Docker

Docker runs MongoDB, the server with the Python analysis, and the React dashboard.

1. Copy `.env.docker.example` to `.env.docker` and fill in the Clerk development instance keys
   (`pk_test_…` and `sk_test_…`). Live keys only work on tracetray.com.
2. Start everything:

   ```bash
   docker compose up
   ```

3. Open `http://localhost:5173/app/` and sign in. The first sign-in creates your account.
4. Take the demo store's page pictures, then add three months of demo visits to that account's first website:

   ```bash
   docker compose exec server node scripts/shoot-demo.js
   docker compose exec server node scripts/seed-demo.js
   ```

The dashboard reloads as you edit. After changing server code, run `docker compose restart server`
(on Windows, file changes don't reach the container as events).

MongoDB is on port `27018` on the host, so it doesn't clash with a local install, and all ports bind to
localhost.
The repository's own `.env` is never mounted into the containers.

## Local setup without Docker

Install dependencies and build the dashboard, from the project root:

```bash
npm ci
npm ci --prefix server
npm ci --prefix analysis
pip install -r ml/requirements.txt
npm run build:web
cd server
```

Create the project environment file:

```bash
cp ../.env.example ../.env
```

Set the required values in `.env`. The server also needs `STRIPE_SECRET_KEY` to start, and a test mode key is fine
locally.

Start MongoDB, then run:

```bash
npm start
```

The server uses port `5000` unless `PORT` is set. Refresh runs `python3` with the packages in
`ml/requirements.txt`. On Windows, where there's no `python3` command, set `TRACETRAY_PYTHON` to the
full path of `python.exe`.

## Environment variables

`.env.example` has the common ones. Email, page pictures and the Python path have their own settings too.

Main variables:

```text
PORT
MONGODB_URI
CLERK_PUBLISHABLE_KEY
CLERK_SECRET_KEY
ANTHROPIC_API_KEY
```

`ASK_MODEL` and `ASK_EFFORT` tune the Ask tab (defaults: `claude-haiku-5-5`, `medium`). Each plan has a monthly
question allowance, and each person can ask up to 100 questions a day.

`RAW_EVENT_RETENTION_DAYS` deletes raw cursor events (keeping session summaries) from sessions older than that many
days. `SESSION_RETENTION_DAYS` deletes whole sessions after that many days and keeps the daily counts. Both are
off when empty, and values under 7 days for raw events or 90 for visits are ignored. The production example sets 90 and 396, which is what the privacy policy describes.

## Analysis and dashboard speed

Analysis looks at up to the last 90 days of a page. Only two run at once and the rest wait their turn. On Pro and up,
the busiest pages are also analyzed again every Sunday.

Busy screens add up saved daily totals instead of reading every visit. Today is counted when a screen is opened, and
if that was slow the count is reused for a few minutes.

## Authentication

TraceTray uses Clerk for authentication.

The sign-in page mounts Clerk's prebuilt sign-in component. Available providers are controlled in the active Clerk instance. Production provider connections must be configured in the Clerk production dashboard.

## Data handling

TraceTray does not record keystrokes or session video, and doesn't read form fields or editable areas. Emails and recognizable tokens in labels, IDs and addresses, and long numbers in labels, are masked in the browser and again on the server (`server/src/lib/privacy.js`). A name or short code that a site puts in a button label or address can still be recorded.

Tracked data may include:

- cursor coordinates
- click and tap positions
- scrolling and page depth
- cursor and reading pauses
- page and referrer URLs
- session timing
- device category
- short labels of clicked links and buttons
- which form was sent (its ID, name and address, not what was typed)

Website owners are responsible for providing any notice or consent required for their visitors.

See:

```text
https://tracetray.com/privacy.html
https://tracetray.com/terms.html
```

## Deployment

The deployment script builds the dashboard and tracker, uploads the code and your local `.env`, installs the packages,
restarts PM2 and updates Nginx. There's also a manual Deploy API workflow on GitHub for code-only releases.

`client/tracker.js` is the readable source and is what local development serves. Deploys and the production
Docker image minify it with `npm run build:tracker` and ship that copy at the same address, so it's never
committed and sites don't change their snippet.

From the project root:

```bash
bash scripts/deploy.sh
```

After the first deploy with page groups, or after restoring a backup, rebuild the grouped pages and daily
counts once on the server:

```bash
cd /var/www/tracetray/server && node scripts/rebuild-page-days.js
```

The production server expects TraceTray at:

```text
/var/www/tracetray
```

## Validation

Before deployment:

```bash
bash -n scripts/deploy.sh
node --check server/server.js
node --check client/tracker.js
node --check analysis/extractFeatures.js
python3 -m py_compile ml/analyze.py
```

## Status

TraceTray runs with a Free plan that new accounts start on, Starter, Pro and Ultra with a 30-day trial, and Enterprise set by hand. Plan limits and features live in `server/src/lib/plans.js`. Local development uses the same rules, so give a local account a plan to test with.
