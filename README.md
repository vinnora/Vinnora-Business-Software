# Vinnora

A five-element CRM for Indian businesses: **Sales** (Fire), **Service** (Water), **Marketing** (Air), **Manufacturing** (Earth) and **Commerce** (Sky), on one metadata-driven platform with GST built in.

## Run locally

```bash
npm install
npm run dev
```

With no `DATABASE_URL`, an embedded Postgres (PGlite) is created in `./data/`. Set `DATABASE_URL` (any Postgres) and `AUTH_SECRET` for production. Migrations in `./drizzle` run automatically; after changing `src/lib/db/schema.ts`, run `npx drizzle-kit generate`.
