# Campus Connect frontend

The buyer marketplace and Seller Hub. Every method in `shared/api.js` is a request to `/api/cc`.
There is no sample data: what you see comes from Sharetribe and Postgres.

## Run it

From the repo root, with a `.env` that has Sharetribe and Postgres credentials:

```bash
yarn run dev-cc-migrate
yarn run dev-cc-seed
yarn run dev-cc
```

Then open `http://localhost:4000` for the buyer marketplace or `http://localhost:4000/sell`
for the Seller Hub.

`dev-cc-seed` loads the school services, apartment buildings, real estate agents and campus
employer jobs listed in `server/cc/db/seed/directory.json`. It only adds entries that are not in
the database yet. To change one that is already there, edit the file and run
`yarn run dev-cc-seed --replace`.

## Architecture

```
api.js  →  store.js (data cache + UI state)  →  views  →  actions  →  app.js shell
```

- **`shared/api.js`** — the only place that knows where data comes from. Every method is async
  and returns plain JSON copies. Listing stats, analytics and seller reviews have no server
  behind them yet, so they come back empty.
- **`shared/store.js`** — `data` (API cache) and `state` (UI). Views read `data`; writes go
  through `api` then `load`/`refresh`.
- **`shared/ui.js`** — registries (`VIEWS`, `ACTIONS`, `FORMS`, `NAV_PARENTS`,
  `NOTIFICATION_TARGETS`) plus toasts, modals and booking UI.
- **`shared/app.js`** — shell: render, header chrome, click/submit routing, page start.
- **`buyer/`** — marketplace views and actions (`/` via `index.html`).
- **`seller/`** — Seller Hub views and actions (`/sell` via `seller.html`). Reuses buyer
  views for “preview as buyer”.
