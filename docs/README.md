# View–Controller Connector (VCC) — dokumentáció

## Embed (A3) — gyors útvonal

1. **[quickstart.md](quickstart.md)** — Observer + View + Controller (~50 sor)  
2. **[catalog-cookbook.md](catalog-cookbook.md)** — 5 catalog üzenet  
3. **[embed-api.md](embed-api.md)** — PHP / host bekötés ([a3-release.md](a3-release.md))  
4. Minták: [`../examples/vanilla`](../examples/vanilla) · [`../examples/php`](../examples/php) · [`../examples/react`](../examples/react)

## Olvasási sorrend (tervezés lezárásához)

1. **[decisions.md](decisions.md)** — megállapodások + miértek  
2. **[api-surface.md](api-surface.md)** — zárolt publikus API (ez alapján épül)  
3. **[api-comparison.md](api-comparison.md)** — LiveKit / PeerJS tanulságok  
4. **[architecture.md](architecture.md)** + **[signaling-protocol.md](signaling-protocol.md)**  
5. **[demo-ux.md](demo-ux.md)** — demó vizuális UX/UI  
6. **[mvp.md](mvp.md)** — mit jelent a „kész modul”  
7. **[implementation-plan.md](implementation-plan.md)** — **S0–S12 sorrend + lépésenkénti tesztek**  

## Teljes lista

| Dokumentum | Tartalom |
|------------|----------|
| [decisions.md](decisions.md) | ADR megállapodások |
| [vision.md](vision.md) | Cél, pozicionálás |
| [api-comparison.md](api-comparison.md) | Modern API összevetés |
| [api-surface.md](api-surface.md) | **Zárolt** TypeScript szerződés |
| [implementation-plan.md](implementation-plan.md) | **Megvalósítási sorrend + tesztek** |
| [signaling-protocol.md](signaling-protocol.md) | WS wire protocol |
| [architecture.md](architecture.md) | Rétegek, P2P, adapterek |
| [roles.md](roles.md) | Observer / View / Controller |
| [use-cases.md](use-cases.md) | Flow + karate |
| [pairing.md](pairing.md) | Kód, QR, ConnectionMode |
| [message-protocol.md](message-protocol.md) | Üzenetek, routing, delivery |
| [quickstart.md](quickstart.md) | **Embed gyorsindítás** (A3) |
| [catalog-cookbook.md](catalog-cookbook.md) | Catalog receptek (A3) |
| [embed-api.md](embed-api.md) | PHP / host bekötés |
| [demo-ux.md](demo-ux.md) | **Demó UX/UI terv** |
| [mvp.md](mvp.md) | Scope + acceptance |
| [market-notes.md](market-notes.md) | Piac / wedge / GTM döntések |
| [autopilot-master-plan.md](autopilot-master-plan.md) | **Autopilot mesterterv** — megvalósítás + marketing + demó |
| [autopilot-one-pager.md](autopilot-one-pager.md) | One-pager (A0) |
| [../apps/autopilot/README.md](../apps/autopilot/README.md) | Autopilot runtime indítás (A1) |
| [competition-week1.md](competition-week1.md) | **Élő versenyteszt** + `/comp/` demó runbook |
| [competition-source.md](competition-source.md) | Fixture / későbbi kiai.hu adapter szerződés |
| [security.md](security.md) | **Security first**, titkok, runtime elvek |
| [open-questions.md](open-questions.md) | Nem blokkoló nyitottak |

## Állapot

- Tervezés + API: kész  
- Megvalósítási terv + tesztek: [`implementation-plan.md`](implementation-plan.md)  
- Kód: **S0–S12 DONE** → v0.1 mag „kész” ([acceptance-v0.1.md](acceptance-v0.1.md))  
