# A4 — 5 perces demó script (M4 · D1→D3)

**Hideg közönség** rehearsal script for showcase exit. Timed flow across **D1 Control**, **D2 Media**, **D3 Mixed** on Autopilot gateway **`/showcase/`**. Aligns with [autopilot-master-plan.md](./autopilot-master-plan.md) §4.1 (M4) and ROADMAP **A4** exit.

**Kellék / Kit:** 1 laptop (Autopilot), 1 TV (HDMI), 2 phones, optional portable hotspot (phones on same LAN as laptop).

**Előkészítés / Prep** (before guests arrive):

```powershell
pnpm --filter @vcc/core build
pnpm --filter @vcc/ui build
pnpm --filter @vcc/showcase run build:assets
pnpm autopilot
```

Accept `https://<LAN>:8443` cert on laptop + phones once. Replace `<LAN>` below (Autopilot status IP).

| Szerep / Role | URL |
|----------------|-----|
| Hub | `https://<LAN>:8443/showcase/` |
| D1 Observer (asztal) | `https://<LAN>:8443/showcase/d1/observer.html` |
| D1 TV View | `https://<LAN>:8443/showcase/d1/view.html?code=<SESSION>` |
| D1 Controller (×2) | `https://<LAN>:8443/showcase/d1/controller.html` |
| D2 Observer | `https://<LAN>:8443/showcase/d2/observer.html` |
| D2 View / Cam | `.../d2/view.html?code=<SESSION>` · `.../d2/controller.html` |
| D3 Observer | `https://<LAN>:8443/showcase/d3/observer.html` |
| D3 View | `.../d3/view.html?code=<SESSION>` |
| D3 Score / Cam | `.../d3/controller-score.html` · `.../d3/controller-camera.html` |

WSS is same-origin via gateway. Override only if needed: `?wss=wss://<LAN>:8443` on any page.

Optional IP cam segment (A6): keep [a6-browser-exit.md](./a6-browser-exit.md) bridge running; D3 View shows phone + RTSP tiles together.

---

## Forgatókönyv / Script (5:00)

| Idő | Hol / Where | Lépés (HU) | Step (EN) · Mit mondasz / Say |
|-----|-------------|------------|-------------------------------|
| **0:00** | Laptop | „Ez a termék nem a felhőben él — egy gép, egy hálózat.” | “The product runs on **your** LAN, not in a cloud dependency.” |
| **0:15** | `https://<LAN>:8443/` | Autopilot zöld / health OK — mutasd a LAN IP-t. | Show gateway health and LAN IP. |
| **0:30** | D1 Observer | **Aktiválás** → session kód megjelenik a oldalsávban. | **Activate** session; code appears in rail. |
| **0:45** | D1 View (TV) | Nyisd meg `d1/view.html?code=<SESSION>` (kiosk fullscreen). | TV joins View with session code. |
| **1:00** | D1 Observer panel | **QR (Controller)** — 1. telefon beolvas, Controller csatlakozik. | Phone scans Controller QR; joins session. |
| **1:20** | D1 Controller | Nyomj 2–3 **vezérlő gombot** — TV azonnal reagál. | Press control buttons — display updates (**p95 catalog**). |
| **1:40** | D1 | 2. telefon: másik Controller URL vagy ugyanaz — másik peer, ugyanaz a View. | Second phone as Controller; same View, two peers. |
| **2:00** | D2 | Ugyanazon session: `d2/view.html?code=...` a TV-n (vagy maradj D1 View). 2. telefon **kamera** engedély → élő kép a kijelzőn. | **D2 Media:** enable camera on phone; live video on View. |
| **2:30** | D3 | `d3/view.html?code=...` — vegyes layout (score + cam). | Switch to **D3 Mixed** layout on display. |
| **2:45** | D3 `controller-score.html` | **Óra Start** + pontszám gombok → tábla és cue a View-n. | Score controller: clock start + points → board updates. |
| **3:15** | D3 `controller-camera.html` | Második telefon (vagy ugyanaz) kamera → második tile a View-n. | Camera controller publishes second video tile. |
| **3:45** | Opcionális | Ethernet / router kihúzás vagy hotspot only — catalog + cam él marad. | Optional: pull WAN — LAN session still works. |
| **4:15** | Telefon | **Wi‑Fi toggle** egy Controlleren → auto reconnect (A2). | Toggle Wi‑Fi once; Controller resumes without re-pair. |
| **4:35** | D3 Observer | **Demo reset · Új session** — tiszta állapot 10 mp alatt. | **Demo reset** on Observer — clean slate for next group. |
| **4:50** | Laptop | „Saját UI: catalog + embed — 15 perces PoC következő lépés.” | One line on catalog / embed; CTA. |
| **5:00** | — | Köszönjük / következő meeting. | Stop; no architecture deep-dive. |

**Tiltott / Avoid:** long slides before live; CDN fonts; analytics; explaining Path A/B during the five minutes.

---

## Gyors nyitó lap / Booth cheat sheet

1. Laptop: `pnpm autopilot` + D1 Observer **Activate**.
2. TV: D1 View `?code=`.
3. Phone A: QR → D1 Controller → buttons.
4. Phone B: D2/D3 camera + D3 score.
5. End: Observer **Demo reset**.

Reset behavior: Observer **Demo reset** → new session; View/Controller **Demo reset** → leave + reload.

---

## Exit criteria (A4)

| Check | Pass |
|-------|------|
| Rehearsals | Script completed **3×** without manual recovery |
| Time | ≤ **5:00** wall clock |
| Stability | No audience-visible stutter >2 s; catalog buttons feel instant on LAN |
| Reset | **Demo reset** leaves a fresh session for the next visitor |

After exit: note gateway hardening / kiosk polish in [ROADMAP.md](../ROADMAP.md) A4 if anything still rough.

## See also

- Showcase URLs: [apps/showcase/README.md](../apps/showcase/README.md)
- IP cam in same session: [a6-browser-exit.md](./a6-browser-exit.md)
- Stability soak: [a2-stutter-soak.md](./a2-stutter-soak.md)