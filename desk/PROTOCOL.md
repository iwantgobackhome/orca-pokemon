# 포케데스크 USB protocol v3

The CH340 carries an 8N1 UART at 921600 baud. All multibyte integers are little-endian. The host sends snapshots or diffs. The device owns animation, touch hit testing, rendering and sprite residency.

| Offset | Bytes | Field |
|---|---:|---|
| 0 | 4 | ASCII `DBY1` |
| 4 | 1 | Packet type |
| 5 | 2 | Sequence number, wraps at 65535 |
| 7 | 4 | Payload byte length N |
| 11 | N | UTF-8 JSON or binary as specified below |
| 11+N | 4 | IEEE CRC-32 of type through the end of the payload, identical to Node `zlib.crc32` |

Optional `encrypted: true` and a nonzero unsigned `seed` on `lead`, `party` and `workers` select a local block mosaic and horizontal row shifts. Normal members omit both keys. Older firmware can show the supplied scrambled name and ignores the extra keys. Opposing fighters keep their original artwork and name.

The firmware caps incoming payloads at 180000 bytes and discards an unfinished frame after 1.2 seconds without bytes. A frame with an invalid checksum has no effect. The bridge scans for the next magic marker after invalid lengths, corrupt frames and boot log text.

| Type | Direction | Payload and behavior |
|---|---|---|
| 1 HELLO | Both | Host sends `{protocol:3,session,mode,port}`. Session is a fresh UUID per exclusive port open or board boot. Mode is `live`, `mock`, `read-only` or `maintenance`. The board reports its own `protocol` and `firmwareVersion` (e.g. `v0.9.0 (abc1234)`) with `device:"orca-desk"`, session and mode. A boot announcement has an empty session. A new session clears the previous view, pending gestures, throw and any PWM override. |
| 2 FULL | PC → board | `{session,v,base,view}` replaces the snapshot. Session and mode are established by HELLO. |
| 3 PATCH | PC → board | Same envelope. Replace the supplied top-level fields when the session and base revision match. Revisions are uint16. |
| 4 NEED | Board → PC | Little-endian uint16 key and uint8 motion row (0–8) of a missing visible sprite. Retried after 500 ms. |
| 5 ART | PC → board | One atomically validated, cacheable sprite. |
| 6 THROW | Board → PC | `{session,mode,origin,id,ball,timing}`. Firmware derives `origin` from the gesture input path (`gt911` or `injected`). The managed live bridge requires the current session, live mode and GT911. It logs rejected packets and the encounter, ball and result of an accepted physical throw. |
| 7 RESULT | PC → board | `{session,id,result}` and the original sequence. |
| 8 SHOT | PC → board | Capture the current physical LCD framebuffer. |
| 9 PIXELS | Board → PC | Same sequence. uint16 width and height followed by little-endian uint16 pairs of run length and RGB565 color. SHOT sends 480 × 480 and FRAME_STEP sends 240 × 240. |
| 10 STATS / 11 METRICS | Both | Returns device uptime and completed display refreshes, page, mode, gesture state, visible count, missing art, revision, GT911 ID, motion rows, free PSRAM, clock format, current LEDC duty and display sleep state. |
| 12 MOCK_TAP | PC → board | `{session,x,y,phase}` in logical pixels. Phase is `tap`, `down`, `move` or `up`. The parser accepts these only in the current mock session. A drag suppresses tap actions. |
| 13 CLOCK | PC → board | `{local}` is Unix seconds plus the PC's current UTC offset. The board ticks between syncs and while offline. |
| 14 | — | Retired. The firmware ignores this command. |
| 15 FRAME_STEP | PC → board | Mock session only. `{session,dt,reset,resume}` holds the scene clock, optionally restarts its entrance, advances 0–8000 ms, flushes LVGL or the page slide, then returns PIXELS from the physical display. With `resume:true` it returns to real time. Touch sampling, heartbeat and transport timeouts use uptime. |
| 16 BACKLIGHT | PC → board | Maintenance session only. `{session,duty,hz?}` displays and applies an 8-bit raw duty (1–255). Supported rates in Hz are 160 (default), 1000, 2000, 5000 and 20000. `{session,restore:true}` ends maintenance, removes the test card and reapplies the scheduled brightness, including a timed screen-off. |
| 17 BACKLIGHT_ACK | Board → PC | Same sequence, `{ok,active,hz,pwm}`. The board reads the latched LEDC duty (full on is reported as 255) and timer frequency. These are electrical settings. Visibility is observed on the panel. |
| 18 FOCUS | Board → PC | `{session,mode:"live",origin:"gt911",id}`. A physical workshop tap sends the anonymous ID of a worker marked `focusable:true` and makes that friend hop. The bridge accepts the current live session and a fresh visible worker, at most once per second. It rechecks the agent in Orca before focusing its terminal. Unknown, stale and non-terminal targets are ignored and logged. |

Maintenance neither polls the game nor accepts gestures or updates to the game view. Its temporary override never enters the saved settings. After seven seconds without a calibration step or handshake the board releases maintenance and restores its schedule, even when the host disappears. STATS exposes `pwmFloor`, `pwmHz` and `sweep` alongside the existing fields.

## View and recovery

The bridge exposes the board's HELLO values in `desk.device`. Older v3 boards have a null firmware version. On a protocol mismatch the bridge logs “포케데스크 펌웨어를 업데이트하세요”, reports the versions with `connected:false`, and waits for a compatible HELLO. The numeric `version` in METRICS and `desk.device` is the snapshot revision.

The worker's `desk.snapshot` supplies the compact live view, six party members, the day's research and the diary fields documented in [SNAPSHOT.md](SNAPSHOT.md). Wild encounters and agent activity suggest pages. Pages, touch hit testing, two-minute manual navigation, pending-event banners and snapping belong to the device. The age of each worker comes from its absolute `changedAt`. A completed worker celebrates for 75 seconds alongside an active peer, rests for 15 seconds and departs. When the last active session finishes there is a five-second farewell and three-second rest. The workshop can still be opened manually while quiet.

A development tool requests maintenance first. The managed worker closes its port before the CLI can open it with an exclusive OS lock. Each opener negotiates its own session. Standalone live photography only calls `desk.snapshot`. Mock capture uses in-memory game data exclusively. The motion capture script writes numbered device PNGs and their simulated frame interval for the GIF assembler. Ball indices 0–4 are monster, great, ultra, quick and master. A physical Master Ball still requires the second confirmation.

Each successful worker poll produces a revision, including an empty PATCH as a heartbeat. After 6.5 seconds without an accepted revision, the board sleeps. Art and diagnostic commands do not keep it awake. The host sends a fresh FULL after reconnect, on resynchronization and every 15 seconds. A throw result is matched by both sequence and encounter ID. The board normally preserves the throw scene while newer views arrive and then applies the most recent view. An incoming battle takes priority.

### Battle and seasonal overlays

The bridge projects the worker’s battle view, seasonal state and committed PC throws into v3 FULL/PATCH fields. A PATCH replaces the whole supplied object. An omitted PATCH field keeps its previous value and an explicit `null` clears it. The HELLO version, envelope, CRC and underlying `scene` hint are unchanged. Earlier v3 firmware ignores the extra fields. Current firmware also accepts snapshots from an earlier v3 bridge.

| Wire field | Contents |
|---|---|
| `lastThrow` | `null` or `{id,wild,ball,result}`. The bridge maps panel and automatic throws to their encounter ID, ball index (0–4) and committed result (`caught`, `missed` or `fled`). A desk-originated throw uses THROW/RESULT and maps to `null` here. |
| `ambush` | `null` or `{id,agent,leftMs,idle}`. A tier-aware host also supplies `tier` (low/mid/high), `tierLabel` (말단 요원/요원/간부), `prize` (60/150/300P) and `tollCap` (50/100/150P). The alert shows the remaining time and the agent’s resident idle frame. Acceptance takes place in the panel. |
| `coordinates` | Remaining boosted wild encounters, 0–5. |
| `battle.tier`, `battle.tierLabel`, `battle.prize` | Optional anonymous battle fields. The invitation rank and victory prize (60/150/300P by tier) follow the opponent into battle. Settled wins use the recorded payout. Firmware 0.11.0 displays a positive prize alongside the stolen coordinates. With an absent or zero prize it displays only the coordinates. |
| `battle` | `null` or an object with `id`, `seq`, `mode` (trainer/gym/elite/champion/legend/anonymous/friend), `title`, `opponentName`, `opponentClass`, `ally`, `foe`, `allyRemaining`, `foeRemaining`, `gauge`, `lastLine`, `phase` (intro/turn/won/lost/draw) and `auto`. Remaining counts include the current fighter and range from 0 to 3. Gauge ranges from 0 to 100. |
| `battle.timer` | 친구 배틀의 선택 단계에만 보내는 `{remainingSeconds,limitSeconds}`. 브리지는 서버 마감까지 남은 시간을 0~상한(행동 30초, 교체 15초)으로 제한해 밀리초 정밀도의 초 단위 수로 보낸다. 장비는 로컬 경과 시간으로 남은 초를 올림 표시하고 10초부터 경고색을 쓴다. 같은 `seq`에서 시간이 바뀌어도 연출은 이어진다. |
| `battle.ally`, `battle.foe` | `{art,name,lv,hp,maxHp}` with optional `hostage:true` on captured foes. The bridge maps `speciesId` and `shiny` to role 7 for allies and role 2 for opponents, and `level` to `lv` (1–100). HP ranges from 0 to `maxHp` (1–65535). The device requests these sprites via NEED/ART. Types stay on the host. |
| `battle.turn` | Optional `{seq,events}`. The sequence equals the enclosing battle sequence. Events are in engine order. The bridge projects up to 16 events per turn, or 24 for anonymous encounters. If the turn would exceed the limit, the host combines EXP and level-up captions for each grant and omits surplus EXP captions to make room for ability captions and evolution stages. For a mismatched sequence or larger array, the bridge sends the authoritative battle state alone. |
| `battle.trainer` | Optional `{idle,throw,result,challengeLine,resultLine}`. Frame indices follow ascending byte offsets in the bundled RGB565A8 atlas. Jobs and league trainers occupy 0–254, weekly legends 255–284, masked agent variants 285–293, and the hidden final trainer 294–296. The bridge resolves the job/variant, league or legend ID from the snapshot. Captions are bounded to 96 Unicode code points. Firmware reads trainer pixels from flash and uses the two-ball intro when its atlas lacks the requested frames. |
| `turn.events[]` | Every event has `kind` and a one-line `line` (96 Unicode code points). Attacks and ultimates include `side` (ally/foe), `moveType`, actual HP `damage`, `effectiveness` and `critical`. Immune hits have zero damage and effectiveness. A switch carries `side` and an `incoming` fighter in the wire format above. When a level-up evolves the active ally, the host sends a `switch` for each stage with the evolved fighter and evolution caption. A reserve’s evolution sends a caption-only `evolve` and keeps the active sprite. Guard carries `side` and, when available, the guarding fighter’s HP after recovery in `hp`. Its caption includes the actual positive heal as `HP +N`. Current firmware plays the shield and syncs both HP bars from the enclosing battle snapshot when the turn finishes. Endure, faint, won and lost carry `side`. An ability activation sends a caption-only `ability` event, including HP recovered when applicable. An Arceus type change sends a caption-only `shift` event before the attack. Hesitation, coin flips, theft, rescue and coordinates use caption-only kinds `hesitate`, `coin`, `stolen`, `rescued` and `coordinates`. A terminal anonymous battle also carries `battle.outcome` for reconnects. |
| Display text | Fighter names, opponent name/class and title fit within 40 Unicode code points each. The last log entry fits within 96. The bridge folds whitespace to a single space and adds an ellipsis when it truncates. The device scrolls a log line that exceeds the display width. |
| `season` | `null` or `{season:"spring"\|"summer"\|"autumn"\|"winter",eventId:string\|null}`. The window and clock have distinct decorations for `christmas`, `new-year`, `seollal`, `cherry-blossom`, `summer-sea`, `chilseok`, `halloween` and `chuseok`. A null or unknown event ID uses the season's ornament. |

A new `lastThrow.id` can play against the previous view's matching wild encounter even when the next view clears `wild`. Repeated IDs do not trigger another roll. While playing, the device defers the newest view until the animation ends. A battle interrupts the throw and switches to the trainer introduction.

친구의 모습은 기존 직업 아틀라스의 프레임 번호로 보내며, `timeout`은 일반 이벤트의 `line`으로 읽는다. USB v3를 그대로 쓴다. 이전 v3 장비도 이름·그림·자막을 표시하고 선택 필드인 `timer`를 건너뛴다. 이전 장비에서 무승부는 마지막 자막으로 확인할 수 있다. 예전 브리지가 보내는 배틀에는 시간 막대가 나타나지 않는다.

With `season.eventId: "christmas"`, the window and clock show continuous snowfall in a lodge lit for the supplied `time`. Send the usual `weather` and companion `line`. The firmware uses the synchronized local date to add more snow and brighten the star on December 24 and 25.

Use a distinct ID for each match and increase `seq` on each change, including the terminal phase. A connected display receives the terminal snapshot even if the player dismisses the result between polls. On connection the bridge requests `desk.snapshot` with `{"latest":true}` to start at the current state. An initial view mid-match or a gap in the sequence immediately paints the supplied fighters and HP. A contiguous turn plays once over 2–3.75 seconds. A newer turn starts from the previous turn's authoritative endpoint. Repeated FULLs, unrelated patches and heartbeats preserve the playhead.

A battle wakes the display and consumes gestures. The result stays up for 3.5 seconds after the final animation. Clearing a finished battle during playback or the hold preserves that result. A new match can take over immediately. The bridge keeps outgoing and arriving sprite keys available through the transition. After the hold, or when an unfinished battle clears, the previous page resumes. In a battle, METRICS includes `battleSeq`, `turnMs`, `allyHp` and `foeHp`. The HP counters follow the visible bars.

## Sprite format

The key is `0x8000 | speciesId | (shiny ? 2048 : 0) | (role << 12)`. Bit 15 versions the pixel art and prevents reuse of earlier cached art. Roles 0–3 are the lead, a workshop worker, a wild encounter and the larger single-worker portrait. Roles 4 and 5 are the far and near clock lanes. Role 6 is the party portrait. Role 7 is the battle ally. It serves six pre-oriented rear cells on row 0 and uses the companion idle row when rear art is missing. Row data and the 16-bit key are opaque to v3 firmware, so older devices accept role 7 and older bridges can still send role 2 for both fighters. The bridge serves keys in the current view and the briefly retained battle result. Roles 0–6 request individual rows from the 8 × 9 companion atlas. PMD slot durations are read from `scripts/buddy_pmd.py`. The shipped shiny idle strip supplies exact resting colours and the colour correspondences used to adapt the movement rows. The encoder recovers the source pixel grid, trims each pose and aligns its feet. A single integer magnification and integer centre-sampling stride fit each row to its role’s height band under the width limit. Magnification happens first so small features survive enlargement. The small set of rendered companion strips receives a shared 24-colour palette and a hard silhouette. The offline Snorlax comes from the same pipeline and resides in flash.

| Field | Type | Meaning |
|---|---|---|
| Key, width, height, frame count, row flags | u16, u8, u8, u8, u8 | Up to 8 aligned frames, at most 80 × 80 each. Bits 0–3 identify the motion row. Bit 7 flags at most two distinct poses or a row consisting entirely of idle poses. |
| For each frame | u16 | Display duration in milliseconds |
| Runs within this frame | u8, u16, u8 | Repeat count from 1 to 255, RGB565 color, A8 opacity |

A frame ends after exactly width × height pixels. Truncated or overlong art is discarded. The device expands each frame to LVGL's RGB565 plane followed by its A8 plane in PSRAM. Thirty-two LRU slots retain individual rows, pinning both requested and currently displayed art. Worst-case decoded pixels occupy 4.69 MiB; actual rows are trimmed to the union of visible poses. Scene backgrounds and the offline sleeping sprite live in flash.

A screenshot reads the hardware's 480 × 480 RGB framebuffer while LVGL is paused. The bridge expands the RGB565 runs and writes an opaque PNG. Frame-rate measurements use differences between two device counters before issuing a screenshot.

Settings reside in the ESP NVS namespace `desk-buddy`. Mock sessions use a temporary options copy. Local clock sync controls overnight dimming. The normal backlight uses 160 Hz on GPIO38 with 8-bit duty and a calibrated floor of 32. A sleeping panel consumes its first touch to wake. A new wild encounter, input wait or battle also wakes it.

### 배틀 폼 그림

USB v3의 `form` 이벤트는 `side`, `line`, `incoming`을 보낸다. 펌웨어 0.14.0은 교체 횟수를 바꾸지 않고 해당 쪽 그림·HP를 갱신한다. 시작 시 `openingForms`에는 변한 쪽의 자막만 담는다. ART 키의 하위 11비트에는 기본 도감 번호 또는 배틀 폼 Pokémon ID에서 8500을 뺀 값을 담는다. 아군은 역할 7, 상대는 역할 2를 사용한다. 이로치 PMD 변형이 없으면 기본 종의 이로치 키를 보낸다.

메가진화도 같은 `form` 이벤트와 키 공간을 쓴다. 변신 이벤트의 `incoming.art`와 재연결 시의 `ally.art`·`foe.art`는 동일한 메가폼 ID·방향·색을 가리킨다. 지역 모습도 같은 키 규칙을 쓰며, 브리지가 일반·이로치와 앞·뒤 방향에 해당하는 지역 그림이 있는지 확인한다. 해당 그림이 없으면 기본 종을 표시한다. 펌웨어 0.15.0은 메가폼의 ART가 도착할 때까지 선택 필드 `baseArt`의 캐시된 그림을 쓴다. PC에 해당 메가폼 파일이 없으면 브리지는 기본 종의 방향·색으로 변환해 요청받은 메가폼 키로 회신한다.
