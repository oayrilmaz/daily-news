# PTD Today private timeline and discussion service

This is a separate Worker and D1 database. It is not the PASSKOD Worker or the COSMOS Life Worker. The frontend uses the existing COSMOS session; every private request is authenticated against its existing `/api/me` endpoint. No passwords, tokens, private questions or activity are committed to Git. The answer remains in COSMOS and is retrieved from the existing private discovery endpoint when opened. History is opt-in, and clearing it pauses recording. Deleting history does not delete original questions, likes or comments. Account-wide deletion of this separate store must be handled by the operator until the account deletion workflow is integrated.

## One-time activation (owner only)

1. After the PTD Today PR is merged, update the local `daily-news` checkout to the latest main (preserve any unfinished work). Open a terminal in its `engagement` folder. Or extract the supplied backend ZIP into a separate non-repository folder. Do not copy these files into PASSKOD.
2. Install/use Node.js 22+ and Wrangler. Run `npx wrangler login` and authenticate to the Cloudflare account that owns PTD Today. Check `npx wrangler whoami`.
3. Check `npx wrangler d1 list`. If `ptdtoday-article-engagement` already exists, use its existing ID. Otherwise run `npx wrangler d1 create ptdtoday-article-engagement` and use the returned ID. Do not create a second database or reuse PASSKOD/COSMOS Life databases.
4. Copy `wrangler.toml.example` to `wrangler.toml` and replace `REPLACE_WITH_NEW_D1_DATABASE_ID` with that exact ID. Verify Worker name `ptdtoday-article-engagement`, binding `DB`, and the account's workers.dev subdomain `ptdtoday`. Keep the local config outside Git if desired; never commit tokens or secrets.
5. Apply the additive schema: `npx wrangler d1 execute ptdtoday-article-engagement --remote --file schema.sql --config wrangler.toml`. This creates missing tables without dropping existing ones.
6. Deploy only this Worker: `npx wrangler deploy --config wrangler.toml`. The expected URL is `https://ptdtoday-article-engagement.ptdtoday.workers.dev`. If the account/subdomain differs, stop and update the frontend endpoint deliberately. Do not deploy to `passkod-web` or `ptdtoday-cosmos-life`.
7. For comment moderation, configure `MODERATOR_USER_IDS` with the actual COSMOS account ID(s), not usernames. Do not guess. Without a moderator, new submissions are paused. Likes and history do not require this setting.

## Activate private history separately

Leave HISTORY_ENABLED unset until the separate Worker and database are ready. To enable history, add the text variable HISTORY_ENABLED with the value true on the dedicated Worker. Verify /v1/ready from the PTD Today origin. It checks the schema and returns a service label with no account data. The site hides the history controls and sends no history credentials if this check fails. Each reader must still opt in. Discussion remains separately disabled in assets/ptd-engagement-config.js until the moderation setup is tested.

## Acceptance after deployment

Sign in to PTD Today, open MY TIMELINE, enable private history, open an article/video, and check that the activity appears. On a second device with the same account it should appear. A different account must not see it. Pause, remove and clear must work. Open a newly asked COSMOS question to confirm the existing private answer endpoint returns it. Once discussion is enabled, verify likes, comments and moderation. If the Worker is unavailable, the UI shows an error; it does not fake persistence. This release was tested locally using mocked auth/API responses and SQLite, not against a live Cloudflare account.

## Costs and retention

No OpenAI calls are made by the history service or YouTube workflow. Cloudflare and YouTube API usage are subject to account quotas and billing. The service keeps history until users delete it; rate-limit records contain only hashed actor, hour and count. Use the operator account deletion process for associated rows in the separate D1 database. Do not log request bodies or bearer tokens.

## Deploying the discussion service from the Cloudflare editor

The reviewed, single-module version in `dashboard.txt` is built with `node engagement/dashboard.mjs`. Changes to either Worker source need a rebuild. Tests compare the exact result and execute it against SQLite. Bind only the dedicated database as DB and apply schema.sql before activation. Connect the COSMOS_AUTH service binding to ptdtoday-cosmos-life. Each signed request uses this binding for GET /api/me with the existing session. Do not bind any COSMOS database or proxy other URLs. If identity cannot be verified, signed actions fail closed. Add approved moderator account IDs via Worker settings. The Worker rejects comment submissions while this list is empty.

The public site checks GET /v1/discussion-ready from its own origin without authentication before requesting article activity. It expects ptd-discussion-v1. This check is independent of private history settings. The separate PTD view counter receives only a public item identifier. No account credentials go to the counter.
