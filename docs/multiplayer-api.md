# Multiplayer panel requests

The worker owns credentials, sockets, reconnect timers, and signed saves. The panel calls these methods through Orca's worker request API. Listen for `game.changed` and read the current state again. The TypeScript input and output map is `MultiplayerRequests` in [the worker handlers](../src/host/multiplayer.ts). The relay frame types are in [the shared protocol](../src/multiplayer/protocol.ts).

An empty payload can be omitted or sent as `null`. Commands without a result return JSON `null`. A socket command returns after the worker sends it. Read the next Room frame or `account.status.error` for the server's decision. Deadlines are absolute Unix milliseconds on the relay clock.

| Request | Payload | Result or effect |
| --- | --- | --- |
| `account.signUp`, `account.signIn` | `{email, password}` | Trainer UID. Signup sends the verification email. |
| `account.signOut` | Empty | Closes sockets and switches the save system to local storage. |
| `account.verify` | Empty | Sends another verification email. |
| `account.refresh` | Empty | Refreshes the verification claim after the user follows the email link. Returns the UID. |
| `account.status` | Empty | `{uid, verified, online, replaced, error, levelRule}`. An error includes its code and optional Room context. |
| `multiplayer.connect` | Empty | Opens the Lobby on the active installation. |
| `sync.status` | Empty | Save status, including `progressPaused`, `canReclaim` and the existing conflict choices when applicable. |
| `sync.reclaim` | Empty | “이 PC에서 계속”. Claims the current account on this installation and reads the latest cloud save. A protected local change requires a choice through `sync.resolve`. |
| `profile.get`, `profile.create` | Empty / `{name}` | Own trainer profile. Get returns `null` before registration. |
| `profile.update` | `{look, lines, name?}` | Sets `look {job, variant}` and `lines {greeting, victory, defeat}`. An optional name updates the trainer's display name in the same write. |
| `friends.lookup`, `friends.request` | `{code}` | Target UID. Only the request method sends a friend request. |
| `friends.incoming` | Empty | Pending friend requests, including the sender UID. |
| `friends.accept`, `friends.decline` | `{from}` | Answers that sender's pending request. |
| `friends.list`, `friends.presence` | Empty | Friendship rows / online friend UIDs. |
| `multiplayer.invites` | Empty | Outstanding invitations with participants, kind, level rule and expiry. |
| `multiplayer.rooms` | Empty | `{battle: string[], trade: string[]}` with cached Room IDs. |
| `battle.invite` | `{to, levelRule?}` | Sends a battle invite. The signed save remembers `free` or `fifty` for the next invite. |
| `battle.answer`, `trade.answer` | `{roomId, accept}` | Accepts or declines the invitation. Acceptance opens the Room. |
| `battle.team` | `{roomId, uids}` | Three distinct owned Pokémon IDs. The worker sends their battle snapshots. |
| `battle.move` | `{roomId, seq, move}` | Uses the displayed sequence. Moves are `{type: "attack", moveType}`, `{type: "switch", slot}`, `{type: "guard"}`, or `{type: "ultimate"}`. |
| `battle.replace` | `{roomId, slot}` | Chooses a zero-based replacement slot. |
| `battle.auto` | `{roomId, enabled}` | Toggles automatic decisions for this trainer. |
| `battle.forfeit` | `{roomId}` | Forfeits the battle. |
| `battle.current` | `{roomId}` | Latest team, start, turn, or end frame, or `null`. Team selection includes the opponent and level rule. Start and turn include the local active slot, roster HP, deadline and replacement choices. The worker preserves up to 48 log lines, including timeouts, across frame updates and the end result. |
| `trade.invite` | `{to}` | Invites a friend to trade. |
| `trade.offer` | `{roomId, uid}` | Offers the identified eligible local Pokémon. |
| `trade.confirm` | `{roomId, revision}` | Confirms the displayed offer revision. |
| `trade.cancel`, `trade.current` | `{roomId}` | Cancels an open exchange / returns the latest trade frame or `null`. |
| `trade.pending` | Empty | Retries delivery for this device and returns the discovered `{roomId, tradeId}` pairs. |
| `trade.claim` | `{confirm: true}` | After explicit user confirmation, transfers outstanding claims to this active device and starts recovery. |
| `records.get` | `{friendUid}` | Win/loss/draw totals for each rule and the most recent ten games with that friend. |

Before confirmation a trade frame lists all eligible species IDs in `evolutionOptions`. A fork has `evolvesTo: null` until commit. The committed frame and local save choose the same sorted target using the trade ID, including Huntail or Gorebyss for Clamperl.

Invites carry the sender's display name in `fromName`. Trade frames identify the opposite trainer in `peer {uid, name}`. The friend directory supplies UIDs, so the panel uses a trainer's UID until it learns their name through an invitation or Room. During a local Room reconnect, `battle.current.reconnectDeadline.ally` includes the transport's reconnect deadline.

## Recovery

Each startup, sign-in or explicit reclaim reads and writes the owner's `sessions/{uid}` once, then reads the cloud save. A backup checks ownership in its save transaction. The old installation can keep recording until its next upload attempt or a relay replacement notice. At that point Orca activity, timers, and player actions pause. Unuploaded progress opens the existing save picker and remains protected across restarts. Reclaiming fetches the latest choices before either copy can be replaced. Signed-out play uses local storage.

A verified account with a trainer profile connects after save startup. On Lobby authentication the worker fetches pending trades. It joins each Room to obtain the current ledger and check device ownership. The original owner can identify the exact outgoing Pokémon through `offers.ally.sourceUid`. A legacy offer lacking this field requires a unique matching snapshot. A missing or ambiguous outgoing Pokémon, conflicting save owner, unresolved save choice, or failed local write leaves the trade pending.

The signed write removes the outgoing Pokémon, inserts the received Pokémon, applies any evolution, and records the trade ID. The worker attempts the priority cloud upload before sending `trade.applied`. A connection loss between those operations is recoverable through the same path. The signed local trade remains durable if the cloud is offline. After correcting a save conflict or an unavailable outgoing Pokémon, call `trade.pending` to retry.

Configure the public Firebase settings and relay origin in [config.ts](../src/multiplayer/config.ts). Use the same project ID in the [relay configuration](../server/wrangler.toml) and deploy the [Firestore rules](../firebase/firestore.rules). The [relay contract](../server/README.md) describes the socket and HTTP messages.
