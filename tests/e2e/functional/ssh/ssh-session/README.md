# SSH Session: Numeric Bounds

The spec needs WAVE alone, no service. The specs that open sessions, with their README, are in
`integration/ssh/ssh-session/`.

## v-plugin-ssh-bounds-functional.spec.ts (`fixture-bounds.json`, `fixture-bounds-stored.json`)

SSH numeric bounds (SSH-9, PING-17) on the field and when the block runs. No
server is written and no session connects; every Test the spec makes is deleted
in `afterAll`.

- **BND-1 (built through the UI):** an empty Test; SSH Session Open, Session Exec,
  Session Script and Tunnel Open dropped from the palette, their required rows
  filled in their sheets. Each literal outside its bound shows its message under
  the field as it is typed, the input is marked invalid, Save is disabled under
  `Save is disabled: the settings have errors`, the typed value is kept verbatim
  and no other row is flagged: Port 0 and 65536 (`Port must be between 1 and
  65535`), Connect Timeout 0 (`Connect Timeout must be at least 1`), Keep-Alive
  Interval -1 (`Keep-Alive Interval must be at least 0`), Keep-Alive Max Count 0
  (`Keep-Alive Max Count must be at least 1`), Session Exec and Session Script
  Timeout 0 (`Timeout must be at least 1`), Local Port -1 and 65536 (`Local Port
  must be between 0 and 65535`), Remote Port 0 and 65536 (`Remote Port must be
  between 1 and 65535`).
- **BND-2:** the edges are accepted with no message (Port 1 and 65535, Keep-Alive
  Interval 0, Local Port 0 and 65535, Remote Port 1 and 65535); the four sheets
  save and the Test reads back with the values as typed.
- **BND-3 (`fixture-bounds-stored.json`):** `POST /tests` refuses a Connect Timeout 0
  with `SETTING_BELOW_MINIMUM` "Setting 'connect_timeout' of block 'ssh-session-open' must
  be at least 1, got 0"; stored past the save (admin import), it paints the canvas
  alert badge with exactly `Connect Timeout must be at least 1` in its
  tooltip; the sheet's Save and the unsaved-changes question's Save stay shut and
  the stored Test keeps its old values until the value is back inside the bound;
  then the sheet saves, the badge clears and the Test reads back fixed.
- **BND-4 (`fixture-bounds.json`):** the out-of-range values as expressions (the
  form does not check them, so the canvas flags nothing), each block in its own
  Try/Catch; the run passes and each Try/Catch holds its backend text exactly:
  `Parameter 'port' must be between 1 and 65535` (Port 70000), `Connect timeout
  must be at least 1`, `Keep-alive interval must be 0 or more` (-1), `Keep-alive
  max count must be at least 1`, `Timeout must be at least 1` (Session Exec and
  Session Script), `Parameter 'local_port' must be between 0 and 65535` (70000),
  `Parameter 'remote_port' must be between 1 and 65535` (0). Session Exec, Script
  and Tunnel Open name a session that does not exist, so the bound text (not
  `not found or already closed`) proves the refusal comes before any session is
  touched; no console line reads `Connecting to ...`.
