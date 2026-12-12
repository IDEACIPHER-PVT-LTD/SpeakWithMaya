# Local Supabase (testing only)

A full Supabase stack (Postgres, REST, Auth, Storage, Studio) running in Docker on your machine.
Use it to test the backend without touching the production database. It holds no production data.

The schema is built from the same SQL files in `src/database/` that we run by hand in production.
The CLI's own migration and seed features are turned off in `config.jsonc`; `scripts/local-db.sh` applies the files instead.

## First time

1. Install Docker (OrbStack works) and the Supabase CLI: `brew install supabase/tap/supabase`.
2. `scripts/local-db.sh start`: starts the stack. The first start downloads the images.
3. `scripts/local-db.sh reset`: builds the schema and loads `seed-local.sql`.
4. Create `.env.localdb` (git-ignored, never commit it):
   - copy `.env`;
   - delete every `SUPABASE_*` line and the payment and SMS settings (`PAYHERE_*`, `IDEAMART_*`, `MSPACE_*`, `SMSAPI_LK_*`, `R2_*`), so nothing can reach a production service;
   - append the output of `scripts/local-db.sh env`, plus
     `SUPABASE_JWKS_URL=http://127.0.0.1:54321/auth/v1/.well-known/jwks.json`.

## Every day

- `npm run start:localdb`: the backend on port 3000 against the local database. Stop the normal backend first.
- Studio, to browse tables: http://127.0.0.1:54323
- Sign in to the app with test numbers `0770000001` (Starter, 5 min) or `0770000002` (Premium). No SMS is sent.
- `scripts/local-db.sh reset`: start over from a clean database.
- `scripts/local-db.sh stop`: stops the stack. Your data stays until the next `reset`.

## Things to know

- Gemini, Firebase pushes and other outside APIs still run for real if their keys are in `.env.localdb`. A practice call still costs money.
- After you add a migration to `src/database/`, run `reset`.
