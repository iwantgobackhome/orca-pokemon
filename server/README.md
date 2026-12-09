# Multiplayer relay

Run `npm ci`, `npm test`, and `npm run check` from this directory using Node 22. The locked dependencies are the only download needed for the tests. Vitest runs the Worker, SQLite Durable Objects, HTTP, WebSockets, and alarms in local workerd. The test configuration blocks external fetches.

`npm run dev` starts Wrangler locally. `GET /health` returns `{"ok":true,"protocol":4}`. Production authentication uses `FIREBASE_PROJECT_ID` from the Worker environment. The relay uses project `orca-pokemon-e2277`. The test environment overrides it with `demo-orca-pokemon` and blocks external requests. The test Worker supplies a local directory and runs the production battle engine. Isolated deadline tests inject a deterministic engine. A separate suite signs Firebase-shaped ID tokens with a generated RSA key and exercises the production verifier.

## Catch receipts and cutover

Protocol 4 requires a current ownership credential for both trade parties, three friend-battle members, every Hall registration member and each Hall challenger. Configure the permanent 32-byte lowercase hex secret `RECEIPT_KEY` and apply the `v2` SQLite Durable Object migration for `OWNERSHIP`. The one-off `MIGRATION_KEY` is separate. Devices send a Firebase token and `X-Device-Id` to `POST /receipts/{seeds,eggs,issue,legacy}`. Issuance accepts one or two catches per request and rejects larger batches before replay. The shared ledger makes transfers and redelivery idempotent across Rooms. Hall challengers obtain a team-bound ticket at `POST /hall/challenge` before submitting a result. Follow the v3 trade drain, save upload freeze, manifest seal and unfreeze in the [operator runbook](../docs/receipts-design.md#출시-절차).

## Client contract

The verified `POST /hall/register` and `POST /hall/result` routes write Hall of Fame entries and per-challenger receipts to Firestore. Configure the project-specific service account in the Worker secret `HALL_SERVICE_ACCOUNT`, grant it Cloud Datastore User, and deploy the Firestore rules with the relay. The client reads the public directory and private defense notices directly. See the [deployment and receipt details](../docs/multiplayer.md#전당-저장-및-배포).

The daily 15:00 UTC Cron Trigger publishes up to five challengers in one document at `hallMeta/today`. Deploy the composite ranking index in `firebase/firestore.indexes.json` before enabling ranking queries. The scheduled job also fills aggregate fields on up to 64 legacy registrations per day until migration completes.

| Transport | Operation |
| --- | --- |
| WebSocket `/lobby/{uid}` | Open first. Send `hello {token, protocol: 4, deviceId}` and wait for `session.ready {deviceId, sessionEpoch}`. Repeat hello with the assigned epoch on refresh and automatic reconnect. A stale epoch cannot take the Lobby back. |
| WebSocket `/room/{roomId}` | Open after `invite.status === "accepted"`. Send the same hello, optionally including the epoch received from the Lobby. On join the Room checks the Lobby epoch. Later frames and token refreshes use the authenticated socket. On takeover the Lobby notifies registered Rooms to close the old sockets. |
| `GET /trades/pending` | Supply `Authorization: Bearer <idToken>` and `X-Device-Id` for the active device. The response is `{trades: [...]}` with recipient-oriented committed snapshots. |
| `POST /trades/claim` | Same headers and JSON body `{"confirm":true}`. Transfers outstanding claims to this active device and returns its pending trades. |
| `GET /records/{friendUid}` | Supply a bearer token. Returns the caller's `totals.free` and `totals.fifty` with `win/lose/draw` counts, and `recent` in descending order across both rules. |

Messages use a top-level `type` field. The limit is 16,384 UTF-8 bytes per message and ten incoming messages per rolling second per socket.

| Direction | Message types and fields |
| --- | --- |
| Client → either socket | `hello` |
| Client → Lobby | `invite {to, kind, rules: {levelRule}}`, `invite.answer {roomId, accept}`. Battle rules are `free` or `fifty`. A trade can omit `rules`. |
| Client → battle Room | `team {keyStone, team: [member, member, member]}`, `battle.move {seq, move}`, `battle.replace {slot}`, `battle.auto {enabled}`, `battle.forfeit` |
| Client → trade Room | `trade.offer {offer}`, `trade.confirm {revision?}`, `trade.cancel`, `trade.applied {tradeId}`. Echo the displayed revision to reject confirmations submitted from an older offer screen. |
| Server → client | `session.ready`, `session.replaced`, `presence`, `invite`, `team.state`, `battle.start`, `battle.turn`, `battle.end`, `trade.state`, `error` |

`presence.friends` contains online trainer UIDs. Large rosters have zero-based `page` and total `pages`. Both participants get the invite's `roomId`, `from`, `to`, `kind`, `rules`, `status`, and absolute millisecond `deadline`. A new-device takeover closes the old Lobby socket with code 4001. A client receiving `session.replaced` should stop reconnecting automatically.

Team members carry an owner-bound `receipt`, `speciesId`, `level`, six `ivs`, and `friendship`, with optional `capMask`, `form`, `shiny`, and `megaStones`. In either level rule, the Room accepts one manual Mega Evolution per trainer with an unlocked key stone. The chosen `mega` travels with an attack, guard or ultimate. Each trade offer also includes `exp` and `caughtAt`. The plugin includes the local save key as `sourceUid` on trade offers. Only the owner receives it back, including on pending or claimed trades. The original ball is optional for older saves. The relay validates the origin, ownership generation, evolved species, form, shiny state and six IVs, including the trusted cap mask. The plugin checks ownership, encryption, buddy status, and last-party-member eligibility against its local save.

The battle view, events, timeout counts, opponent profile, and replacement choices use each recipient's perspective. Move `seq` is the current view sequence. The two-player engine owns move priority, guard limits, damage, and replacements. A turn warning arrives as `battle.turn {warning:true}` ten seconds before the deadline. A missed action adds a `timeout` event. Explicit auto mode and disconnected auto turns do not increase the streak. Both autos resolve at the turn deadline. A user can reconnect on the original session during grace.

Trade offers may include `megaStones`, an array of up to two distinct stone keys from that species’ evolution family (`mega`, `x`, `y`, or `z`). In the Flabébé family only Eternal Flower Floette can hold a stone. The relay preserves these stones and the individual form in each player's view, the committed receipt, and pending trades. Members without stones may omit the stone field.

On a committed trade, `offers.ally` is the outgoing snapshot and `received` contains the original incoming species, friendship 70, and `origin {trainer, tradedAt}`. The preview `evolvesTo` comes from the shared trade-evolution rules. The plugin applies the trade and evolution atomically in its save, then acknowledges `tradeId` on that Room.

## Persistence and timing

The Room holds the authoritative state. One alarm chooses the earliest invitation, registration, turn warning, turn, replacement, reconnect, match, trade, or delivery retry deadline. Incoming actions first resolve all overdue deadlines. W/L/D and pending trade notifications use a transactional SQLite outbox and idempotent per-user receipts. Pending reads consult the Room's applied flag and device ownership. Each side can acknowledge independently and repeat an acknowledgement.

The Lobby lists the caller's friends through Firestore REST and checks the exact friendship document on each invite. It keeps a sealed copy of the current ID token for that lookup across hibernation. Its decryption key lives in the socket attachment. The Lobby replaces the ciphertext on a new session and deletes it when the last socket disconnects. Battle Rooms read each trainer's profile using that trainer's token during team registration. Invalid appearance fields use the normal frontend job's first variant and the catalog's job dialogue.

The design leaves simultaneous forfeits and team registration expiry unspecified. This implementation draws simultaneous forfeits, awards a registration timeout to the only trainer who submitted, and draws if neither submitted. Only started battles count toward records. On a tied deadline, the 15-minute HP ruling precedes reconnect expiry, which precedes the turn action. The trade's two-minute budget starts at acceptance and continues across offer changes.

## Verification and dependencies

The relay, authentication and battle-deadline suites run locally. They cover every timer, rejection of invalid snapshots and credentials, both battle perspectives, trainer appearance, single-device takeover and stale epochs, idempotent history, cancellation, commitment, claim, and per-side application. The local build on Windows can print a missing generated Orca base-tsconfig warning and Miniflare temporary-directory cleanup warnings after passing.

The relay imports the engine and trade-evolution functions directly. Socket tests play a battle to knockout through a manual replacement, read its records, and check the evolved species predicted by a committed trade. Before a forked trade evolution commits, `trade.state.evolutionOptions` lists the possible species and `evolvesTo` is null. Commitment chooses the target by trade ID. Once the relay is deployed, set the plugin's relay origin to its HTTPS workers.dev URL. The panel request inventory and recovery behavior are documented in [the worker API](../docs/multiplayer-api.md).

```text
server/
  .gitignore
  README.md
  package.json
  package-lock.json
  tsconfig.json
  vitest.config.ts
  wrangler.toml
  src/
    engine-adapter.ts
    firebase.ts
    index.ts
    lobby.ts
    match.ts
    protocol.ts
    room.ts
    socket.ts
    trade.ts
    trainer.ts
    validation.ts
  test/
    auth.spec.ts
    battle.spec.ts
    fixtures.ts
    relay.spec.ts
    worker.ts
```

## Free-tier usage

Checked 2026-11-30. Local workerd tests use local storage.

- Workers Free includes 100,000 incoming requests per day and 10 ms of CPU per invocation. Presence probes scale with friend count. Large rosters and large batches of unclaimed trades can reach the per-invocation subrequest limit. [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) and [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- SQLite Durable Objects on Free include 100,000 requests and 13,000 GB-s per day. Incoming WebSocket messages count at 20 per billed request. Alarms and internal HTTP calls also count. A Room calls the Lobby to validate a joining socket. A takeover sends one revocation to each registered Room, with durable retry on failed delivery. Idle connections eligible for hibernation avoid duration charges. [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) and [WebSocket hibernation](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
- The SQLite allowance is 5 million rows read and 100,000 rows written per day with 5 GB of total storage. Each alarm scheduling write counts. Turn warnings, rescheduling, ledger transitions, pending delivery, and deduplication receipts all consume quota. Completed ledger rows and receipt identifiers accumulate over time. [Durable Objects storage pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/#sqlite-storage-backend)
- Firestore's free database includes 50,000 document reads and 20,000 writes per day, with 1 GiB stored. Each login reads the friend list and trainer profile, each invite rechecks one friendship, and battle registration reads the participating trainer's profile. [Firestore pricing](https://firebase.google.com/docs/firestore/pricing)
