# Élő versenyteszt — technológia + demó host

kiai.hu összekötés: **később** ([competition-source.md](competition-source.md)). Most: fixture + VCC.

## Alkalmazás-flow

1. Nyisd: **`/comp/`** — tatami lista (tesztadat).
2. Válassz tatamit → **desk** (`/comp/tatami.php?id=t1`).
3. **Session indítás (n-n)** — Observer a deskben; kód megjelenik.
4. Nyisd a deep linkeket (új ablak / telefon):
   - Scoreboard TV
   - Video ref laptop
   - Score controller telefon
   - Camera controller telefonok (vagy QR a video-refen)
5. **Következő indítása** / Start egy küzdelemre — nevek a scoreboardon (host poll).
6. Pontozás telefonon → TV frissül; desk queue score sync.
7. Score controller **Óra**: 90/60 mp, **Start / Stop / Reset** → scoreboard visszaszámlál (`match.clock`). **Start** automatikusan elindítja a video-ref REC-et, ha még nem fut.
8. Video-ref: kamera kép + óra Start → REC; **Visszajátszás** = REC szünet, **Élő nézet** = folytatás; **Meccs vége · archív**.
9. **Következő meccs** a score telefonon → host `next` + 0–0 + óra reset.

## Szereposztás

| Eszköz | Szerep | URL |
|--------|--------|-----|
| Operátor laptop | Desk + Observer + Video-ref (2. ablak) | `/comp/tatami.php`, `/view-video.php?code=&tatami=` |
| TV / 2. kijelző | Scoreboard View | `/view-scoreboard.php?code=&tatami=` |
| Pontozó telefon | Score Controller | `/controller-score.php?code=&tatami=` |
| 2–4× kamera | Camera Controller | `/controller-camera.php?code=` vagy View QR |

**Observer ≠ megjelenítő.** A desk indítja a sessiont; a kép a video-ref View-n van.

## Hálózat

| Setup | OK? |
|-------|-----|
| Laptop **hotspot** — minden eszköz rajta | Igen (internet nem kell) |
| Terem **Wi‑Fi / LAN** ugyanaz a subnet | Igen |
| Csak **mobilnet** külön APN-nel | Nem (TURN nélkül) |
| Kevert Wi‑Fi + mobilnet | Nem |

Indítás a laptopon:

```bash
pnpm certs:lan          # egyszer
pnpm dev:lan-signaling
pnpm --filter @vcc/demo-php run start:lan
pnpm dev:lan-gateway
pnpm dev:lan-stun       # kötelező hotspoton (lásd lent)
```

Telefon / TV: **https://\<LAN-IP\>:8443/comp/** — cert elfogadása.

`VCC_LAN_IP` állítsd a hotspot / LAN IP-re (hotspot tipikusan `192.168.137.1`).

### Miért lett jó a kamera (hotspot fekete kép)

1. **Helyi STUN** (`pnpm dev:lan-stun` → `stun:192.168.137.1:3478`) — a Chrome a host ICE-t mDNS `*.local` mögé rejti; hotspoton ez nem oldódik fel. A LAN STUN **srflx** candidatot ad valós `192.168.137.x` címmel.
2. **`iceHostFilter: "192.168.137."`** (`config.php` a page hostból) — a laptop Wi‑Fi IP-jét (`192.168.2.x`) és a `*.local` host candidatot eldobja, csak a hotspot alhálózat megy át.
3. **Video-ref a laptopon**, kamera a telefonon — Windows hotspot gyakran tiltja a telefon↔telefon P2P-t; telefon→AP (laptop) OK.
4. Tűzfal: TCP 8080/8443/8787 + UDP 3478 (STUN) + WebRTC UDP.

## Fixture reset

`/comp/` → **Fixture reset**, vagy `POST /comp/api/bout-action.php` `{ "action": "reset-seed" }`.

Runtime: `apps/demo-php/data/` (gitignore). Seed: `apps/demo-php/fixtures/competition.seed.json`.

## Mit nem csinálunk most

- kiai.hu HTTP
- TURN / SFU / cloud clip
- Teljes WKF óra/senshu motor
