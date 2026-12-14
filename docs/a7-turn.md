# A7 — Optional TURN (Coturn) pack

Enterprise / “UDP blocked” networks need TURN relay. Autopilot ships **STUN-only** by default; TURN is opt-in beside the runtime.

## Goal

- Coturn (or embedded) next to Autopilot, toggle via env / compose profile
- ICE servers list includes `turn:` / `turns:` with shared secret or long-term credentials
- Exit: media works when UDP is firewalled (TCP/TLS TURN)

## Suggested Compose overlay

`apps/autopilot/docker/docker-compose.turn.yml` (scaffold):

```yaml
services:
  coturn:
    image: coturn/coturn:4.6
    network_mode: host   # or publish 3478/tcp+udp, 5349/tcp
    environment:
      DETECT_EXTERNAL_IP: "yes"
    command:
      - -n
      - --log-file=stdout
      - --fingerprint
      - --lt-cred-mech
      - --user=${VCC_TURN_USER:-vcc}:${VCC_TURN_PASS:?set VCC_TURN_PASS}
      - --realm=${VCC_TURN_REALM:-vcc.local}
      - --listening-port=3478
      - --tls-listening-port=5349
      # Mount Autopilot certs for TURNS when ready
  autopilot:
    environment:
      VCC_TURN_URLS: turn:${VCC_LAN_IP}:3478
      VCC_TURN_USERNAME: ${VCC_TURN_USER:-vcc}
      VCC_TURN_CREDENTIAL: ${VCC_TURN_PASS}
```

Wire `VCC_TURN_*` into Autopilot → showcase `buildVccConfig` / host config `iceServers` (not implemented until pack lands).

## Client ICE

```js
iceServers: [
  { urls: `stun:${lan}:3478` },
  {
    urls: `turn:${lan}:3478`,
    username: turnUser,
    credential: turnPass,
  },
]
```

Prefer `turns:` :443 on hostile networks once TLS certs are shared with Coturn.

## PASS

| Check | Pass |
|-------|------|
| Toggle | Compose without turn profile = STUN-only (today) |
| Relay | With UDP drop rule, video/data still connects via TURN |
| Secrets | Turn password not logged; not in diagnostics zip plaintext |

## Related

- Air-gap licence + audit log remain A7/A8 siblings (see master plan)
