# VCC Autopilot — megvalósítási + marketing mesterterv

**Státusz:** locked irány (2026-11)  
**Kapcsolódó:** [market-notes.md](market-notes.md) · [architecture.md](architecture.md) · [competition-week1.md](competition-week1.md) · [security.md](security.md) · [api-surface.md](api-surface.md)

Canvas összefoglalók (Cursor): `vcc-wedge-autopilot` · `vcc-sell-message` · `vcc-revenue-estimate` · `vcc-tech-market`

---

## 0. Egy oldalas döntés

| Döntés | Érték |
|--------|--------|
| **#1 prioritás** | **Stabilitás + biztonság** — minden más (UX csillogás, feature, marketing) mögötte |
| Termék | **VCC Autopilot** — helyszíni, önjáró eszköz-szövet |
| Fájdalom | A multi-device kapcsolat a helyszínen elhal |
| Forma | Kész szoftver (edge), egy gépes letöltés |
| OS | **Windows első**, Linux/Docker második |
| SaaS | Csak vékony (licence / opc. relay) — nem media sík |
| Vevő | ISV (fő bevétel) + venue/ügynökség (PoC + volume) |
| Üzenet | „A kapcsolat, ami a teremben is bírja.” (+ megbízhatóan és zártan) |
| Nem vagyunk | LiveKit-klón, Mentimeter, Ditto, Sportdata |

**Acceptance (kész termék):** 20 telefon + 2 kijelző; &lt;60 mp párosítás; vezérlés + élő media; net kihúzva LAN path él; **nincs akadozás a §0.1 SLO szerint**; **nincs illetéktelen join**; senki nem nyúl a szerverhez.

---

## 0.1 Stabilitás + biztonság — nem alku (P0^)

> Ha egy feature lassít, akadozik, vagy gyengíti a belépés/üzenet védelmét → **nem megy be** a release-be. A demó is csak akkor mehet ki, ha a §0.1 kapuk zöldek.

### Stabilitás — mit jelent

| Követelmény | Cél (v1) | Mérés |
|-------------|----------|--------|
| Nincs „akadozó” vezérlés | Catalog üzenet View-ra **p95 &lt; 100 ms** LAN-on (DataChannel) | Automatikus latency probe a demó sessionben |
| Nincs tartós media stutter | Cam → View: **p95 frame gap &lt; 200 ms** 5 perces futáson; nincs &gt;2 s black | Health: `track.muted` / framesDecoded stall |
| Nincs lassuló session | 30 perc folyamatos futás után CPU/mem a runtime gépen **stabil** (nem kúszik el) | Tray metrika + log |
| Reconnect | Peer Wi‑Fi toggle: **≤15 s** helyreállás, emberi gesztus nélkül (≥80%) | A2 teszt |
| Graceful degrade | Ha media gyenge: **üzenetek tovább mennek**; státusz piros, nem csendes halál | Health UI |
| Skála-határ | Dokumentált max peer/cam; túllépésnél **elutasít** join, nem omlik össze | Config `maxPeers` |

**Tilos:** háttér analytics, nehéz CDN font, demó közben netfüggő asset — minden ami jittert okoz.

### Biztonság — mit jelent

Alap: [security.md](security.md). Autopilot **plusz**:

| Követelmény | Cél (v1) |
|-------------|----------|
| Illetéktelen kapcsolódás | Join **csak** érvényes `sessionCode` / `pairToken` + szerep; nincs publikus session lista |
| Session guessing | Kód elegendő entrópia; rate limit a join-on; brute-force → ideiglenes lock |
| Üzenet hamisítás | Szerver/`peerId` auth; fail-closed catalog; Controller csak engedélyezett View-kra |
| MitM a LAN-on | **HTTPS/WSS** kötelező Autopilot módban (self-signed wizard elfogadható, de TLS kell) |
| Idegen peer a QR után | 1-1/1-n: token invalidate párosítás után; opcionális Observer approve (Enterprise) |
| Media lopás | Subscribe csak session tagon; track nem megy signalingon |
| Supply chain | Release: dependency CVE scan; signed Windows artifact (cél v1) |
| Log / diagnosztika | Nincs nyers token/kód a logban; diagnosztika zip maszkolt |
| Fizikai helyszín | Tray: „aktív peerek” lista + **Kick** (disconnectPolicy szerint) |

**Tilos eladni / demózni:** nyitott join kód nélkül; HTTP-only cam a produkciós Autopilot pathon; „mindenki láthatja a session listát”.

### Kapu minden fázis végén

Minden A-lépés exithez hozzáadódik:

1. **Stability gate:** a fázis demóján nincs manuálisan észlelhető akadozás 5 percig; latency/health zöld vagy dokumentált known-limit.  
2. **Security gate:** [security.md](security.md) checklist + Autopilot tábla fenti sorai, amik az adott fázisra vonatkoznak — PASS.  
3. **Red team mini:** 5 perc „rosszindulatú” próba (rossz kód, régi QR, catalogon kívüli üzenet) → mind elutasítva.

Ha bármelyik piros → fázis **nem DONE**.

---

## 1. Jelenlegi alap (mi van kész)

A v0.1 mag ([implementation-plan.md](implementation-plan.md) S0–S12) **DONE**:

- Observer / View / Controller, QR/kód, N×M, group  
- Fail-closed catalog, DataChannel üzenetek  
- WebRTC P2P media  
- LAN / Windows hotspot path (helyi STUN + `iceHostFilter`)  
- Referencia demó: scoreboard, óra, multi-cam REC/replay, `/comp/`  

**Hiány a kereskedelmi Autopilothoz:** egykattintásos runtime csomag, auto-heal/health, installer UX, licence, bridge (IP cam / IoT), sales demó csomag, docs/landing.

---

## 2. Megvalósítási terv (fázisok)

Minden fázis: **deliverable + exit + teszt**. Zöld nélkül nincs következő.

### A0 — Termékkeret (1 hét)

| Deliverable | Exit |
|-------------|------|
| Brand név döntés (munkanév: VCC Autopilot) | Repo `docs/autopilot-master-plan.md` elfogadva |
| SKU lista (Site / ISV / Enterprise) | Ársáv rögzítve (lásd §4) |
| Success metrics | Acceptance + 3 PoC KPI |

**Teszt:** egy oldalas one-pager (belső) kész; minden stakeholder ugyanazt a fájdalmat tudja mondani.

---

### A1 — Autopilot Runtime v0.1 Windows (3–4 hét) — P0

**Cél:** egy gépen `Start` → signaling + STUN + HTTPS gateway él — **stabilan és zártan**.

| Deliverable | Részlet |
|-------------|---------|
| Egybináris / portable zip | Node signaling + LAN STUN + lokális HTTPS reverse (8443) |
| Tray / konzol UI | Start/Stop, LAN IP, session kód, QR, health (zöld/sárga/piros), peer lista |
| Cert UX | Első indítás: self-signed generálás + „telefonon fogadd el” wizard; **HTTP cam path tiltva** Autopilot módban |
| Hotspot checklist | Beépített tippek: Windows hotspot, `iceHostFilter`, tűzfal portok |
| Config | `autopilot.json`: portok, ICE, catalog, `maxPeers`, log szint |
| Security baseline | Origin bind localhost/LAN; session list OFF; join rate limit; maszkolt log |

**Exit:** hotspot PoC + §0.1 security/stability gate PASS.

**Teszt forgatókönyv A1**

1. Telepítés / kicsomagolás → Start.  
2. Laptop hotspot ON; telefonok a hotspoton.  
3. Observer session; View + Controller QR.  
4. Score üzenet View-ra; 1 cam stream View-ra — 5 perc akadozás nélkül.  
5. Internet / Ethernet kihúzva (csak hotspot) — session él.  
6. Rossz session kód 20× → rate limit / elutasítás; catalogon kívüli `name` → reject.  
7. **PASS** ha 1–6 igaz; logban ICE fail esetén érthető hiba, token nélkül.

---

### A2 — Connection Autopilot (auto-heal) (3–4 hét) — P0

| Deliverable | Részlet |
|-------------|---------|
| Transport policy | LAN host → srflx (helyi STUN) → opc. TURN |  
| Reconnect | Peer drop → exponential backoff, session resume; **nem** nyit újra kód nélkül |
| Health probe | ICE state, track muted/black, DataChannel bufferedAmount, üzenet RTT |
| Auto remediate | Újra-offer, NIC/filter újraértékelés; stutter → minőség/bitrate backpressure ahol lehet |
| Diagnosztika export | Egy gomb: anonymizált zip (ICE, szerepek, időbélyeg) — tokenek nélkül |
| Kick | Observer/tray: illetéktelennek tűnő peer eltávolítása |

**Exit:** Wi‑Fi toggle ≤15 s; fekete cam látszik; §0.1 latency/stutter kapu PASS; idegen join továbbra is lehetetlen.

**Teszt A2:** 10× disconnect/reconnect; 8/10 auto; közben folyamatos score üzenetek nem vesznek el tartósan; rossz pairToken reject.

---

### A3 — Embed SDK + docs csomag (2–3 hét) — P0

| Deliverable | Részlet |
|-------------|---------|
| `@vcc/core` npm + versioned release | Semver, changelog |
| Quickstart | 50 sor: Observer create + View join + Controller send |
| Catalog cookbook | 5 példa üzenet (score, clock, cue, sensor, media.control) |
| Host minták | Vanilla JS + egy PHP + egy React stub |
| Licence hook | Offline licence fájl ellenőrzés (Site key) — soft fail demó módban |

**Exit:** külső dev 1 nap alatt beágyazza a quickstartet Autopilot runtime ellen.

**Teszt A3:** „cold” fejlesztő checklist (vagy te friss clone-on időre mérve) &lt; 4 óra first message + first video.

---

### A4 — Sales / Showcase demó app (2–3 hét) — P0 marketinghez is

**Státusz:** scaffold elindítva — `apps/showcase/` (static HU+EN, D1–D3, Autopilot `/showcase/`).

Nem a karate SKU — **három függönyös showcase** egy runtime-on:

| Demó | Eszközök | Üzenet |
|------|----------|--------|
| **D1 Control** | 1 TV View + 2 telefon Controller | Telefon vezérli a nagy képernyőt |
| **D2 Media** | 1 laptop View + 2–4 telefon cam | Élő kép LAN-on, net nélkül |
| **D3 Mixed** | Scoreboard + óra + 1 cam + 1 controller | Parancs + media egy session |

UI: kiosk mód, angol + magyar, „Demo reset” gomb.

**Exit:** 5 perces élő bemutató script (§5) végigjátszható hideg közönség előtt.

---

### A5 — Linux / Docker parity (2 hét) — P1

- Ugyanaz a runtime Docker Compose-szal (signaling + stun + caddy/nginx TLS)  
- NUC / Intel stick appliance dokumentáció  
- Windows feature-parity checklist zöld  

**Exit:** Linux NUC-on A1 teszt PASS.

---

### A6 — Bridge v0.1 — IP cam + „generic sensor” (3–4 hét) — P1

**Státusz:** RTSP **Path B** működik — ffmpeg HLS → loopback Controller (`publishMedia`) → Autopilot; fail-closed join + 127.0.0.1 token. MQTT: subscribe + **host ingest listen** → showcase `sensor-relay` → `session.send` (View). Path A: stub + design (`docs/a6-path-a.md`); native track adapter hátra.

| Bridge | Bemenet | Kimenet |
|--------|---------|---------|
| `vcc-bridge-rtsp` | RTSP URL | WebRTC publish mint Controller/camera (HLS bridge page) |
| `vcc-bridge-mqtt` vagy HTTP | szenzor JSON | catalog `sensor.updated` |

**Exit:** 1 IP cam látszik a View-n a telefon cam mellett; 1 MQTT hőmérséklet megjelenik katalog üzenetként.

---

### A7 — TURN opcionális csomag + Enterprise (2–3 hét) — P2

- Coturn (vagy embedded) TURN/TLS :443 a runtime mellett, ki/be kapcsolható  
- Air-gap licence (offline)  
- Audit log (ki mikor joinolt)  

**Exit:** szimulált „UDP tiltott” hálón (firewall rule) media megy TURN-ön.

---

### A8 — Polish + v1.0 release (2 hét)

- Installer (MSI/exe), auto-update csatorna (opcionális)  
- Telemetria opt-in (csak ha van net)  
- Security review ([security.md](security.md))  
- Acceptance teljes checklist (§0)  
- Tag: `autopilot-v1.0.0`  

---

### Ütemterv (összesen ~4–5 hónap full-time, vagy 6–8 hónap part-time)

```text
Hónap 1:     A0 + A1
Hónap 2:     A2 + A3 kezdet
Hónap 3:     A3 + A4 (első fizetős PoC-ok)
Hónap 4:     A5 + A6
Hónap 5:     A7 + A8 → v1.0
```

Párhuzamosan: marketing §3 folyamatosan A4-től.

---

### Technikai stack (rögzítve)

| Réteg | Tech |
|-------|------|
| SDK | TypeScript `@vcc/core` |
| Signaling | Node WSS (meglévő `@vcc/signaling`) |
| Media/control | WebRTC P2P + DataChannel |
| LAN ICE | Helyi STUN; opc. TURN TLS |
| Edge UI | Tray + beépített admin HTML |
| TLS | Helyi CA / self-signed wizard |
| Csomag Win | Portable zip → később Inno/MSI |
| Csomag Linux | Docker Compose |
| Bridge | Node vagy Rust kis agent (RTSP→WebRTC) |

**Nem az első v1-ben:** SFU multi-hundred cam, natív iOS/Android SDK, CRDT DB, Mentimeter UI, K8s.

---

### Helyszíni eszközlista (ajánlott PoC kit)

| Darab | Szerep |
|-------|--------|
| 1× Windows laptop | Autopilot runtime + Observer/desk |
| 1× HDMI TV / projektor | View (vagy laptop 2. kijelző) |
| 2–4× okostelefon | Controller + cam |
| Állványok | Stabil cam |
| Opcionális: TV stick / NUC | Buta TV-hez View |
| Opcionális: dedikált AP | 10+ eszköz |
| Opcionális: USB cam/mic | Laptop peer-en |
| Később: IP cam + bridge | Profi sarok |

---

## 3. Marketingterv

### 3.1 Pozíció

- **Kategória:** Edge device-control fabric (nem video CPaaS)  
- **Ígéret:** Helyszíni multi-device kapcsolat, ami magától életben marad  
- **Proof:** Élő PoC hotspoton, net kihúzva  

### 3.2 Üzenetek

| Felület | Szöveg |
|---------|--------|
| Headline | A kapcsolat, ami a teremben is bírja. |
| Sub | Telefonok, kijelzők, kamerák a termékedben — egy laptopon, internet nélkül is. Stabilan. Zártan. |
| Elevator | A realtime SDK-k a felhőt feltételezik. A teremben a Wi‑Fi meghal. Az Autopilot helyszíni runtime: szerepek, fail-closed parancsok, élő kép — akadozás és illetéktelen join nélkül. Te a domain logikát írod. |
| CTA | Töltsd le Windowsra · 15 perces PoC |
| Biztonság hangnem | Soha „hackable fun demo” — mindig kód, TLS, peer lista |

Részletes ellenvetés-kezelés: canvas `vcc-sell-message`.

### 3.3 Célközönség & csatorna

| Szegmens | Hol éred el | Ajánlat |
|----------|-------------|---------|
| ISV / termék CTO | LinkedIn, dev meetup, cold PoC | 2 hetes embed spike + Site key |
| Event / AV ügynökség | Iparági FB/LinkedIn, személyes demó | Event hétvége licence |
| Oktatás / terem | Iskola IT, edtech meetup | Site éves |
| Enterprise | Meleg ajánlás air-gap case után | Quote |

**Kerülendő early:** mass Google Ads „WebRTC SDK” (drága, LiveKit viszi); Mentimeter kulcsszavak.

### 3.4 Funnel (egyszerű)

```text
Tartalom / személyes → Landing → Runtime letöltés (demó mód)
    → 15 perc guided PoC → Calendly technical PoC
    → 2 hét embed / helyszíni teszt → Fizető Site vagy ISV
```

KPI-k (első 6 hónap):

| Metrika | Cél |
|---------|-----|
| Qualified PoC / hó | 4 |
| Fizető Site | 15 |
| Fizető ISV | 2–3 |
| Éves run-rate | €40–80k (év 1 cél) |

### 3.5 Árazás (nyilvános hangnem)

| SKU | Ár | Megjegyzés |
|-----|-----|------------|
| Site | €490–1,490 / év | 1 runtime gép |
| Event weekend | €99–299 | Egyszeri |
| ISV embed | €5,000–25,000 / év | Termékenként |
| Enterprise | Quote (€25k+) | Air-gap, TURN, audit |

### 3.6 Marketing anyagok (deliverable lista)

| # | Anyag | Mikor |
|---|--------|-------|
| M1 | One-pager PDF (HU + EN) | A0 végén |
| M2 | Landing page (1 scroll) | A1 után |
| M3 | 90 mp termékvideó (kézzel felvett PoC) | A4 után |
| M4 | 5 perces demó script (§5) | A4 |
| M5 | Case outline: „hotspot, net nélkül” | A2 után |
| M6 | Dev docs quickstart | A3 |
| M7 | LinkedIn / blog: „Miért hal el a WebRTC a teremben” | Havonta 1 |
| M8 | Slide deck (8 dia) befektető/partner | A4 |

### 3.7 Brand / hangnem

- Sobor, technikai, magabiztos — nem „AI magic”, nem neon SaaS  
- Demó mindig **élő eszközökkel**, soha csak slide  
- Roadmap őszintén: bridge / TURN = coming; mag = now  

---

## 4. Bemutató- és demózási terv

### 4.1 5 perces élő demó (standard)

**Kellék:** 1 laptop (Autopilot), 1 TV HDMI, 2 telefon, hotspot.

| Idő | Lépés | Mit mondasz |
|-----|-------|-------------|
| 0:00 | „Ez a termék nem a felhőben él.” | Laptop mutasd |
| 0:20 | Start Autopilot — zöld health | LAN IP látszik |
| 0:40 | Hotspot; telefonok csatlakoznak | |
| 1:10 | QR → telefon Controller | Gomb → TV változik (D1) |
| 2:00 | Második telefon cam → TV/laptop kép | D2 |
| 3:00 | **Ethernet/net kihúzása** vagy airplane a routernek | „Nincs internet — mégis él” |
| 3:45 | Controller tovább megy; cam él | |
| 4:15 | Szándékos Wi‑Fi toggle telefonon → auto vissza | A2 |
| 4:45 | „Ti a saját UI-tokat építitek ide.” | Catalog / embed egy mondat |
| 5:00 | CTA: PoC nálatok / letöltés | |

**Tiltott:** hosszú architektúra dia a demó előtt; élő netfüggő CDN font/analytics.

### 4.2 15 perces technical PoC (ISV)

1. 5 perc demó (§4.1)  
2. 5 perc: catalog + `session.send` a saját HTML-jükben  
3. 5 perc: kérdés — licence, Windows service, bridge roadmap  

### 4.3 30–45 perces workshop / meetup

- 10 perc probléma (venue Wi‑Fi fail stories)  
- 10 perc élő demó  
- 10 perc architektúra (1 ábra: Host → Core → Autopilot → peers)  
- 10 perc Q&A + kitűzött PoC időpontok  

### 4.4 Videó forgatókönyv (90 mp)

1. Fekete: „A demó otthon ment. A teremben meghalt.”  
2. Cut: Autopilot Start  
3. Telefon QR, TV reagál  
4. Cam be  
5. Kábel kihúzás / „No Internet” badge  
6. Minden megy tovább  
7. End card: download + URL  

### 4.5 Kiállítási / vásári stand

- Loop: 90 mp videó + élő mini-demó óránként  
- 1 TV + 2 telefon rögzítve  
- QR: demó mód letöltés  
- Névjegy = Calendly PoC  

### 4.6 Demó kockázatkezelés

| Kockázat | Mitral |
|----------|--------|
| Venue Wi‑Fi rossz | **Saját hotspot** mindig — ne a ter concierge Wi‑Fi |
| Cert warning telefonon | Előre betanított 10 mp „Advanced → Proceed” |
| Firewall | Port lista a tray-en; admin jog Windows első indításkor |
| Cam permission | HTTPS; előtte egyszer engedélyezve |
| Backup | Második telefon tether csak emergency (üzenetben ne ígérjük) |

---

## 5. Szervezés / automatizálás (min human)

| Terület | Autopilot elv |
|---------|----------------|
| Runtime | Self-heal, diagnosztika zip — nincs élő operátor |
| Build | CI: Windows artifact + Docker image minden tagre |
| Licence | Offline fájl; online aktiválás opcionális |
| Support L1 | Doc + diagnosztika; L2 csak fizető ISV |
| Marketing | Demó script + videó ismételhető; személyes PoC a bottleneck (szándékos) |

AI szerepe: **max** log/diagnosztika összefoglaló a fejlesztőnek — nem élő session-agent.

---

## 6. Kockázatok

| Kockázat | Hatás | Mitigáció |
|----------|-------|-----------|
| „Miért ne OSS LiveKit?” | Sales | Szerep+katalog+LAN autopilot differencia; PoC mérce |
| Windows cert / SmartScreen | Adoption | Signed installer (költség); portable + doc |
| P2P cam skála &gt;6 | Limit | Doc limit; SFU később |
| Hosszú ISV sales | Cash | Site/event licence párhuzamosan |
| Scope creep (poll UI, bracket) | Idő | Wedge lock — visszautasít |

---

## 7. Azonnali következő lépések (most)

1. ~~**A0 lezárás:** brand + one-pager~~ → `docs/autopilot-one-pager.md`  
2. **A1:** runtime kész + `pnpm autopilot:pack` → `dist/autopilot-portable.zip`; MSI/signed hátra  
3. **A2:** resume smoke `pnpm test:resume` PASS; ICE heal + health + bitrate backpressure bent; élő Wi‑Fi 10× hátra  
4. **A3:** quickstart + examples + licence soft-fail bent (`docs/quickstart.md`, `examples/`)  
5. **A4 scaffold:** `apps/showcase` + gateway `/showcase/`  
6. **A5 scaffold:** `apps/autopilot/docker/` Compose  
7. **A6:** RTSP Path B kód + `docker-compose.rtsp.yml` (ffmpeg a image-ben); élő Docker E2E ezen a gépen blokkolva (nincs Docker/WSL); következő: compose futtatás + publishMedia browser exit, Path A, MQTT
8. **M1 EN** one-pager fordítás + fizikai demó kit

---

## 8. Definition of Done — Autopilot v1.0

- [ ] A1–A4 + A8 exit tesztek PASS  
- [ ] **§0.1 Stability + Security kapuk PASS** (SLO + red team mini)  
- [ ] Acceptance: 20 telefon / 2 kijelző / net down / &lt;60 mp / nincs illetéktelen join  
- [ ] Windows letöltés nyilvános (demó vagy fizető)  
- [ ] Quickstart doc + 1 külső embed siker  
- [ ] 5 perces demó script 3× sikeres hideg közönség előtt (**akadozás nélkül**)  
- [ ] Legal: EULA + licence szöveg  
- [ ] Security checklist ([security.md](security.md)) + Autopilot tábla  
- [ ] Dependency CVE scan a release tagen  
