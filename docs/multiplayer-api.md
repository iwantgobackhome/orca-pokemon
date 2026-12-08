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
| `hall.entry`, `hall.recent` | `{uid}` / Optional `{uid, registeredAt}` cursor and optional `limit` (1–8) | Public entry or null / up to eight registrations in descending registration order. |
| `hall.today` | Empty | Today's published entries in selection order. The `similar` flag compares the strongest trio in each roster, using eligible members on the viewer's side and allowing one Mega boost per trio. |
| `hall.ranking` | Empty or `{rankScore, wins, registeredAt, uid}` | Up to eight entries with at least five defenses. Pass the last entry's four ordering fields for the next page. |
| `hall.register` | `{clears}` | Registers the verified account's 3–6 league members as recorded after the champion battle. Existing three-member entries remain eligible. |
| `hall.challenge` | `{uid, version, uids?}` | Starts a local battle with three distinct eligible party UIDs in selection order, lead first. Omitting `uids` selects the first three eligible members. The seeded defense picks its three from the registration using the challenger's full eligible party. The battle snapshot exposes the chosen `defenders` in lead order. The challenger uses current levels and the defender uses registered levels. |
| `hall.notices`, `hall.seen` | Empty / `{seq}` | Up to 20 unread defense results in sequence / acknowledges through that sequence. |
| `sync.status` | Empty | Save status, including `offline: true` during offline play, `progressPaused`, `canReclaim` and the existing conflict choices when applicable. |
| `sync.reclaim` | Empty | “이 PC에서 계속”. Claims the current account on this installation and reads the latest cloud save. A protected local change requires a choice through `sync.resolve`. |
| `profile.get` | Empty or `{uid}` | Own profile or the named trainer's public profile. Returns `null` for a missing profile. A verified account can read a known UID. |
| `profile.create` | `{name}` | Registers the caller's profile. |
| `profile.update` | `{look, lines, name?}` | Sets `look {job, variant}` and `lines {greeting, victory, defeat}`. An optional name updates the trainer's display name in the same write. |
| `friends.lookup`, `friends.request` | `{code}` | Target UID. The panel looks up the public profile and shows the trainer's name before the user confirms the request. |
| `friends.incoming` | Empty | Pending friend requests, including the sender UID, display `name` and portrait `look`. |
| `friends.accept`, `friends.decline` | `{from}` | Answers that sender's pending request. |
| `friends.list`, `friends.presence` | Empty | Friendship rows with `uid`, `since`, `name` and `look` / online friend UIDs. Missing profiles use “알 수 없는 트레이너” and a null look. |
| `multiplayer.invites` | Empty | Outstanding invitations with participants, kind, level rule and expiry. |
| `multiplayer.rooms` | Empty | `{battle: string[], trade: string[]}` with cached Room IDs. |
| `battle.invite` | `{to, levelRule?}` | Sends a battle invite. The signed save remembers `free` or `fifty` for the next invite. |
| `battle.answer`, `trade.answer` | `{roomId, accept}` | Accepts or declines the invitation. Acceptance opens the Room. |
| `battle.team` | `{roomId, uids}` | Three distinct owned Pokémon IDs. The worker projects the signed save into a protocol 3 team frame with a required boolean `keyStone` and each member’s optional `megaStones`. The opponent sees the roster with its unspent stones omitted. |
| `battle.move` | `{roomId, seq, move}` | Uses the displayed sequence. Attack, guard and ultimate may include `mega` (`mega`, `x`, `y`, or `z`). Switch takes only a slot. The Room validates choices against the registered team and applies both evolutions before move order. |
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
| `records.get` | `{friendUid}` | Win/loss/draw totals and the latest ten matches. A match with an evolution includes `megas: [{side, fighter}]` in the caller’s perspective. The fighter contains the species, appearance, stone, artwork ID when needed, types and ability. Older records can omit this field. |

Protocol 3 carries regional form names in team and trade snapshots so both peers resolve the same stats, abilities and evolutions. Protocol 3 is required on both Lobby and Room sockets. An older hello receives `protocol_mismatch` and closes with code 1008. A turn with a Mega choice carries the usual `battle.move` sequence. Both recipients receive a separate `mega` event for each evolution, with a perspective-relative side and the new fighter in `incoming`. A reconnect receives the current forms and the remaining options. The Room never attaches a Mega choice to an automatic or timed-out move.

Before confirmation a trade frame lists all eligible species IDs in `evolutionOptions`. A fork has `evolvesTo: null` until commit. The committed frame and local save choose the same sorted target using the trade ID, including Huntail or Gorebyss for Clamperl.

Invites carry the sender's display name in `fromName`. Trade frames identify the opposite trainer in `peer {uid, name}`. The friend directory supplies UIDs, so the panel uses a trainer's UID until it learns their name through an invitation or Room. During a local Room reconnect, `battle.current.reconnectDeadline.ally` includes the transport's reconnect deadline.

## Recovery

Each startup, sign-in or explicit reclaim reads and writes the owner's `sessions/{uid}` once, then reads the cloud save. Unverified accounts save locally with `sync.status.status === 'connecting'` and the message “이메일 인증을 마치면 클라우드 동기화가 시작돼요.” Both `account.refresh` and manual `sync.now` can refresh the pending credential. Verification also takes effect on automatic token rotation. A backup reads the session, then atomically commits the save and a same-epoch session timestamp with preconditions on both document versions. The old installation can keep recording until its next upload attempt or a relay replacement notice. At that point Orca activity, timers, and player actions pause. Unuploaded progress opens the existing save picker and remains protected across restarts. Reclaiming fetches the latest choices before either copy can be replaced. Signed-out play uses local storage.

When the network is unavailable, `sync.status` returns `status: "offline"`, `offline: true`, and `message: "오프라인으로 진행 중"`. Single-player activity continues in the signed local save. A dirty 30-minute, close, or trade flush or a manual sync retries the connection. The worker claims an empty session or renews this device before reconciling the saved cloud revision. Another active device triggers the displacement picker. Divergent revisions on the same device also open the picker.

While offline, `account.status` can be read without a network call. It returns the last known UID and verification status when available, `online: false`, and `error: {code: "OFFLINE", roomId: null}`. Multiplayer requests report “오프라인에서는 멀티플레이를 이용할 수 없어요.” The existing sign-in, sign-up, and sign-out actions remain available.

A verified account with a trainer profile connects after save startup. On Lobby authentication the worker fetches pending trades. It joins each Room to obtain the current ledger and check device ownership. The original owner can identify the exact outgoing Pokémon through `offers.ally.sourceUid`. A legacy offer lacking this field requires a unique matching snapshot. A missing or ambiguous outgoing Pokémon, conflicting save owner, unresolved save choice, or failed local write leaves the trade pending.

The signed write removes the outgoing Pokémon, inserts the received Pokémon, applies any evolution, and records the trade ID. The worker attempts the priority cloud upload before sending `trade.applied`. A connection loss between those operations is recoverable through the same path. The signed local trade remains durable if the cloud is offline. After correcting a save conflict or an unavailable outgoing Pokémon, call `trade.pending` to retry.

The plugin, relay, and Firebase CLI use `orca-pokemon-e2277`. From `firebase/`, `firebase deploy --only firestore:rules,firestore:indexes` deploys the rules and ranking index. The relay publishes daily challengers at 15:00 UTC. See the [relay contract](../server/README.md) and [deployment notes](multiplayer.md#전당-저장-및-배포).
