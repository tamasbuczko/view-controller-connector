# VCC Autopilot — one-pager

**A kapcsolat, ami a teremben is bírja. Stabilan. Zártan.**

## Mi ez?

Helyszíni, egygépes runtime + embed SDK: telefonok, kijelzők és kamerák a **te** webtermékedben — szerepekkel (Observer / View / Controller), fail-closed parancskatalógussal és élő WebRTC médiával. Internet nélkül is, laptop hotspoton.

## Kinek

- **ISV / termékcsapat** — ne írd újra a párosítást és a WebRTC-t  
- **Event / AV / ügynökség** — a terem Wi‑Fije meghal; a te hálód nem  
- **Air-gap / compliance** — a media és a vezérlés a gépeteken marad  

## Mit nem

Nem meeting SFU (LiveKit). Nem poll-app (Mentimeter). Nem edge adatbázis (Ditto).

## Hogyan működik

1. Autopilot Start a Windows laptopon (signaling + STUN + HTTPS)  
2. Eszközök a laptop LAN-ján / hotspotján  
3. QR vagy session kód → szerep join  
4. Parancsok DataChannelön, kép P2P-n — a felhő nem kell  

## #1 elv

**Stabilitás + biztonság:** nincs akadozás a kapuk szerint; join csak kóddal/tokennel; TLS; illetéktelen üzenet/join elutasítva.

## Ár (irány)

| SKU | Ár |
|-----|-----|
| Site | €490–1,490 / év |
| Event weekend | €99–299 |
| ISV embed | €5,000–25,000 / év |
| Enterprise | Quote |

## CTA

Windows runtime → 15 perces PoC → embed spike.

Részlet: [autopilot-master-plan.md](autopilot-master-plan.md) · EN: [autopilot-one-pager.en.md](autopilot-one-pager.en.md)
