# VCC Autopilot — one-pager (EN)

**The connection that holds up in the room. Stable. Closed.**

## What it is

On-site, one-machine runtime + embed SDK: phones, displays, and cameras inside **your** web product — with roles (Observer / View / Controller), a fail-closed command catalog, and live WebRTC media. Works without internet, including laptop hotspot.

## Who

- **ISV / product teams** — stop re-writing pairing and WebRTC  
- **Event / AV / agencies** — venue Wi‑Fi dies; your mesh does not  
- **Air-gap / compliance** — media and control stay on your machines  

## What it is not

Not a meeting SFU (LiveKit). Not a poll app (Mentimeter). Not an edge database (Ditto).

## How it works

1. Start Autopilot on a Windows laptop (signaling + STUN + HTTPS)  
2. Devices join the laptop LAN / hotspot  
3. QR or session code → role join  
4. Commands on DataChannel, video P2P — cloud optional  

## #1 principle

**Stability + security:** no stutter past the gates; join only with code/token; TLS; unauthorized messages/joins rejected.

## Pricing (indicative)

| SKU | Price |
|-----|-------|
| Site | €490–1,490 / year |
| Event weekend | €99–299 |
| ISV embed | €5,000–25,000 / year |
| Enterprise | Quote |

## CTA

Windows runtime → 15-minute PoC → embed spike.

Details: [autopilot-master-plan.md](autopilot-master-plan.md) · HU: [autopilot-one-pager.md](autopilot-one-pager.md)
