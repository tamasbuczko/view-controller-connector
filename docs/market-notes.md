# Piac és technika — jegyzet (tech-first)

> A `/comp/` karate demó **referencia / GTM bizonyíték**, nem a piac határa.
> Részletesebb elemzés: Cursor canvas `vcc-tech-market.canvas.tsx`.
> **Mesterterv:** [autopilot-master-plan.md](autopilot-master-plan.md).

## Elevator pitch

Tedd a webtermékedbe, hogy telefonok, kijelzők és kamerák percek alatt együtt dolgozzanak — szerepekkel, szabályozott üzenetekkel és élő médiával, akár internet nélkül. Ne írd újra a párosítást és a WebRTC-t.

*Embeddable Observer–View–Controller fabric — connect and control devices in your app, with catalogued messages + media, LAN/self-host first.*

## Mit keresnek a cégek (prioritás)

| # | Érdeklődés | Miért |
|---|------------|--------|
| 1 | Ne kelljen WebRTC-t újraírni | 2–3 hó infra mielőtt feature (Interaxo claim); custom WebRTC $140–300k |
| 2 | LAN / offline / sovereignty | Helyszín Wi‑Fi, kórház/gyár/GDPR; Ditto ezért kap enterprise ticketet |
| 3 | Szerep + policy (ki mit küldhet) | LiveKit room = participant; cégek fail-closed parancskatalógot akarnak |
| 4 | Parancs + média egy sessionben | Ma: Ably + LiveKit + saját pairing = 3 stack |
| 5 | Embed a saját termékbe | White-label, nem Mentimeter; API / project flat fee |
| 6 | Erőforrás / költség | P2P media ≠ peer-minute; self-host margin |

**Legélesebb job:** telefon / controller vezérelje a termék kijelzőjét és állapotát (ISV, event/venue, education, retail UX, industrial HMI).

**Erős második:** ugyanaz air-gap / gyenge hálón (ops + compliance).

**Kerülendő első SKU:** meeting CPaaS, Mentimeter-klón, Smoothcomp-klón, edge-DB (Ditto), signage MDM.

## Konkurencia (mire lőnek)

| Sáv | Példa | Lövés | VCC rés |
|-----|-------|--------|---------|
| Phone→screen SDK | **Interaxo** (legközelebb) | Hosted credit, 5 perc setup | Szerepek, katalog, N×M, LAN/self-host, media+control |
| Video CPaaS | LiveKit, Daily, Agora | Meeting / SFU / robot data | Nem role-mesh; cloud meter |
| Pub/Sub | Ably, Pusher | Chat, presence, Spaces | Nincs P2P media + eszköz-szerep |
| Edge sync | Ditto, Offline Protocol | CRDT / offline adat | Adatmesh ≠ session vezérlés + élő media UX |
| IoT remote | Nabto | Kamera OEM €/device | Firmware fókusz; nem web N×M szerepek |
| Casting OEM | DisplayNote, KShare | AirPlay/Cast receiver | Protokoll, nem app szereplogika |
| Audience app | Mentimeter, Slido, PollsLive | Kész poll/Q&A | End-user; nem embed SDK |
| Signage RDM | ScreenCloud, Scalefusion | Flotta reboot/content | IT MDM, nem interaktív control fabric |
| Zárt remote | PlayOverlay, Cuetools | 1 termékbe zárt 1:1 | Nem nyitott SDK |

## Eladási forma

- **Elsődleges:** horizontális embed platform — project / concurrent session flat (nem peer-minute)
- **Self-host / LAN first** + opcionális cloud signaling/relay
- Fizet: ISV + ügynökség + helyszín-termék; a vertical UI a hosté
- Vertical demók (sport, prezentáció, kiosk) = sales asset

## Következtetés

A legtöbb embert és céget az érdekli: **hogyan kapcsoljam össze és irányítsam az eszközeimet a saját alkalmazásomban — gyorsan, biztonságosan, gyenge hálón is.**  
A VCC ezt a szállítási + szerepréteget adja. A karate demó egy bizonyító történet, nem az SKU.

## Wedge locked — Autopilot (2026-11)

**Legnagyobb / legnehezebb fájdalom:** a helyszíni kapcsolat elhal (venue Wi‑Fi, UDP tilt, telített AP, nincs internet) — DIY WebRTC nem gyógyít magától; cloud SDK-k netet feltételeznek.

**Válasz:** **VCC Autopilot** — önjáró eszköz-szövet (párosítás, szerep, katalog, LAN-first transport, reconnect, health) minimális emberi/AI üzemeltetéssel. Host = domain logika; runtime = kapcsolat életben tartása.

Részlet: Cursor canvas `vcc-wedge-autopilot.canvas.tsx`.

**Acceptance:** 20 telefon + 2 kijelző zsúfolt teremben / hotspoton; &lt;60 mp párosítás; vezérlés+média; net kihúzva is LAN path él; senki nem nyúl a szerverhez.

## Go-to-market forma — döntés: kész szoftver (edge) első

| | Kész szoftver / self-host | Tiszta multi-tenant SaaS |
|--|---------------------------|---------------------------|
| Illeszkedés a fájdalomhoz | **Igen** — net nélkül is él | **Nem** — pont akkor hal el, amikor kell |
| ISV (beágyazza a termékébe) | Runtime + SDK a vevő helyszínére | Cloud függés = az ő SLA-juk is nálad |
| Helyszín / gyár / kórház | Elfogadják | Gyakran tiltott |
| Árazás | Site / concurrent session licence | Credit/perc — rossz fit |
| Frissítés / billing | Nehezebb | Könnyebb |

**Döntés:** elsődleges SKU = **helyszíni Autopilot runtime** (egy bináris/konténer: signaling + STUN [+ opc. TURN]) + embed SDK.  
**SaaS csak vékony:** licence / projekt kulcs / opcionális relay + telemetria, amikor van net — nem a media/control sík.

**#1 minőségi elv:** stabilitás (nincs akadozás/lassulás) + biztonság (nincs illetéktelen join, fail-closed, TLS). Feature, ami ezt sérti → nem release. Lásd mesterterv §0.1.

Indok: a célközönség a *helyszíni megbízhatóságot* veszi meg; a tiszta SaaS pontosan azt a feltételt feltételezi (stabil internet), amit a wedge tagad.

### Csomagolás / OS — döntés

| Kérdés | Döntés |
|--------|--------|
| Egy gépre letöltés vs telepítés-igényes | **Egy gépes, könnyű** — letöltés → Start (installer vagy portable). Nem multi-node / K8s. Opcionális „szolgáltatásként fut” a háttérben. |
| Windows vs Linux | **Mindkettő**, de **Windows az első** (terem laptop + mobil hotspot — a valós helyszín). Linux = NUC/appliance / ISV szerver / Docker. |

Cél UX: a rendező laptopján 2 perc alatt él a runtime; a telefonok a LAN-on csatlakoznak.
