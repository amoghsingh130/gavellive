# GavelLive app

The Next.js application. Start with the [main README](../README.md) for what it
does and how to run it.

| Command | Does |
|---|---|
| `npm run dev` | Start the app on http://localhost:3000 |
| `npm run db:push` | Create the tables |
| `npm run seed` | **Delete all data** and load the demo lots |
| `npm test` | Run the tests (needs `TEST_DATABASE_URL`) |
| `npm run loadtest` | Fire 300 bids at a running server and check the results |
| `npm run lint` / `npm run typecheck` | Static checks |

Configuration is documented in [`.env.example`](.env.example). Set `DATABASE_URL`
for PostgreSQL, or the `DSQL_*` and AWS variables for Aurora DSQL.

## Assets

All images used in this project are royalty-free demo assets, including product
images sourced from Unsplash.
