# Vinnora

Business software for Indian companies: six apps on one metadata-driven platform with GST built in. **Vinnora CRM** (sales, service, helpdesk, live chat, appointments and projects), **Finance**, **Operations** (supply chain), **Marketing**, **People** (HR) and **Fleet** (lorries and buses: trips, diesel, services, tyres and renewals), each in its own element theme, sharing one set of customers, products and employees.

## Run locally

```bash
npm install
npm run dev
```

With no `DATABASE_URL`, an embedded Postgres (PGlite) is created in `./data/`. A production server needs `DATABASE_URL` (any Postgres), `AUTH_SECRET`, `FIELD_ENCRYPTION_KEY`, `APP_URL` and `CRON_SECRET`, and won't start without them. A server that already has data but never had `FIELD_ENCRYPTION_KEY` used `AUTH_SECRET` in its place: set it to that same value, or saved encrypted fields can't be read. `ALLOW_EMBEDDED_DB=1` lets a production build run without `DATABASE_URL`, for trying it on your own computer. Run the tests with `npm test`. Releasing, backups, restoring and monitoring: [docs/operations.md](docs/operations.md). Migrations in `./drizzle` run automatically; after changing `src/lib/db/schema.ts`, run `npx drizzle-kit generate`.

Set `ANTHROPIC_API_KEY` to read scanned, uploaded and emailed vendor bills with AI (Finance → Scan Bills). Without it, only bills with machine-readable data inside (a GST e-invoice QR code or Factur-X / UBL invoice XML) are read automatically. The same key reads expense receipts (People → Expense Review); employees can also email receipts to an alias that an inbound email service posts to the address shown there to finance users.

Set `RESEND_API_KEY` and `EMAIL_FROM` to email invoices, quotations and orders from their record page (with view and pay links). Invoices also export as GST e-invoice JSON (INV-01) and UBL / Peppol XML from the invoice page.
