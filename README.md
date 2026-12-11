# NEON COAST – Port Solana

Ein Open-World-Action-Spiel im Browser: eine sonnige Küstenmetropole mit Tag-/Nacht-Zyklus aus echten HDR-Himmeln,
Fahrphysik, KI-Verkehr mit Ampeln, Fußgängern mit Ragdoll-Physik, Polizei-Verfolgungen, Straßenrennen mit Online-Bestenliste
und Cloud-Spielständen. Gebaut mit **three.js** (WebGL2) und der Physik-Engine **Rapier** und gehostet auf **Cloudflare Pages + D1**.

![Port Solana – Sonnenuntergang am Ocean Drive, Strand, Skyline bei Nacht, Downtown](docs/screenshots.jpg)

> Inspiriert vom Genre der Open-World-Crime-Spiele. Welt, Stadt, Namen und Figuren sind eigenständig, es ist keine Kopie eines bestehenden Spiels.

## Features

| Bereich | Umsetzung |
|---|---|
| **Grafik** | PBR-Materialien (Poly-Haven-Texturen in 2K), HDR-Pipeline mit ACES-Tonemapping, kaskadierte Schatten (CSM, bis 4096²), GTAO Ambient Occlusion, Bloom, Farbkorrektur, Höhennebel mit Sonnenstreuung, Ozean mit Gerstner-Wellen und Brandung, Nässe-Pfützen bei Regen |
| **Auflösung** | Native Auflösung bis 4K-Displays, optional **4K-Supersampling (3840×2160)** und 150 % Render-Scale, Presets Niedrig bis Ultra |
| **Himmel / Licht** | 7 echte HDR-Himmel (Morgengrauen bis Mondnacht), die überblendet und so rotiert werden, dass die Sonne einen konsistenten Bogen läuft; Umgebungslicht (IBL) wird live daraus berechnet |
| **Stadt** | Prozedurales Port Solana: Downtown-Wolkenkratzer mit Glasfassaden, Art-Deco-Hotels mit Neon am Ocean Drive, Wohnviertel, Parks, Hafen, Strand, Bucht-Promenade, über 1000 animierte Palmen, Straßenlaternen, Ampeln, Stadtmobiliar |
| **Menschen** | Rigged Charaktere mit eigenem Animations-Retargeting (Idle, Gehen, Rennen, Gesten, Sitzen), Kleidungs- und Hautvariationen, laufen auf Gehwegen, warten an Ampeln, flüchten vor Gefahr, Ragdoll bei Unfällen |
| **Physik** | Rapier-Raycast-Fahrwerk mit Federung, Reifenhaftung, Automatikgetriebe und Drehmomentkurve, Luftwiderstand, Abtrieb, Handbremsen-Drift, Bordsteine, Sprungrampen, Schaden; Character-Controller mit Autostep; Ragdolls aus 11 Körpern mit Gelenken |
| **Fahrzeuge** | 8 Typen: Sportwagen, Elektro-Concept, Limousine, Taxi, Polizei, SUV, Pickup, Van |
| **Gameplay** | Autos klauen, Fahndungslevel (1–5 Sterne) mit Polizei-KI, Festnahme/Wasted, 3 Straßenrennen, Kurierjobs mit GPS, 25 Sammelobjekte, Geld, Stunt-Sprünge, Lackiererei, prozedurales Radio (3 Sender) |
| **Konten** | Registrierung & Anmeldung (Benutzername + Passwort, PBKDF2-Hash, Sitzungen, Sperre nach Fehlversuchen) |
| **Multiplayer** | 3 Server (**Neon 1 · Neon 2 · Neon 3**, je bis 64 Spieler) als Cloudflare Durable Objects mit WebSockets: andere Spieler live zu Fuß und im Auto mit ihrem Skin, Namensschilder, Minikarte, Chat (`T`), Abschussmeldungen |
| **Kampf** | Faustschläge und Pistole (Zielen über die Schulter, Mündungsfeuer, Leuchtspur, Nachladen); Treffer bei Passanten (Ragdoll, Fahndung) und Spielern – Schaden, Reichweite und Schussrate prüft der Server |
| **Spielstand pro Server** | Geld, Position, das Auto, in dem man sitzt, Gesundheit und Waffe werden je Server gespeichert (alle 20 s, beim Verlassen und beim Schließen des Tabs) und beim Wiederbeitreten hergestellt |
| **Datenbank** | Cloudflare D1: Konten, Sitzungen, Cloud-Spielstände, Bestenliste, Statistiken; lokaler Fallback offline |

## Steuerung

`WASD` laufen und fahren · `Maus` Kamera · `Shift` sprinten · `Leertaste` springen und Handbremse · `F` ein- und aussteigen ·
`1`/`2`/`Q` Faust/Pistole/Wechseln · `Linke Maus` schlagen/schießen · `Rechte Maus` zielen · `R` nachladen · `T` Chat ·
`H` hupen · `L` Licht · `N` Radio · `V` Kamera · `X` zurückschauen · `R` Auto aufrichten · `E` Mission starten · `M` Karte · `Esc` Pause.
Gamepads werden unterstützt.

## Lokal starten

```bash
npm install
npm run dev          # http://localhost:5173 (ohne API: Spielstände lokal)
npm run build        # Produktions-Build nach ./dist
```

API, Datenbank und Multiplayer lokal (Cloudflare-Laufzeit):

```bash
npm run build
npx wrangler d1 migrations apply neon-coast-db --local
(cd worker && npx wrangler dev --port 8787)   # Multiplayer-Server (Durable Object)
npx wrangler pages dev dist                   # http://localhost:8788 inkl. /api
node tools/mp-test.mjs                        # Backend-Test: Konten + 2 Multiplayer-Clients
node tools/server-test.mjs                    # Server Neon 1–3, Kampf-Prüfung, Spielstände je Server
node tools/e2e-servers.mjs                    # 2 Browser: beitreten, schießen, Abschuss, wieder beitreten
```

## Deployment über GitHub → Cloudflare

Der Workflow `.github/workflows/deploy.yml` baut bei jedem Push. Damit er auch deployt, brauchst du **zwei GitHub-Secrets**
(Repository → *Settings → Secrets and variables → Actions → New repository secret*):

| Secret | Woher |
|---|---|
| `CLOUDFLARE_API_TOKEN` | Cloudflare Dashboard → *My Profile → API Tokens → Create Token*. Berechtigungen: **Account · Cloudflare Pages · Edit**, **Account · D1 · Edit** und für den Multiplayer **Account · Workers Scripts · Edit** |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare Dashboard → rechte Seitenleiste auf der Übersichtsseite (*Account ID*) |

Danach erledigt der Workflow alles automatisch:
1. legt die D1-Datenbank `neon-coast-db` an (falls nicht vorhanden) und trägt ihre ID ein,
2. spielt die Migrationen aus `migrations/` ein,
3. veröffentlicht den Multiplayer-Server (Worker `neon-coast-mp` mit Durable Object, Ordner `worker/`),
4. legt das Pages-Projekt `neon-coast` an,
5. deployt das Spiel. Der Default-Branch geht in die Produktion, andere Branches werden Preview-Deployments.

Die URL erscheint im Workflow-Log, z. B. `https://neon-coast.pages.dev`.

## API (Pages Functions)

| Methode | Pfad | Zweck |
|---|---|---|
| GET | `/api/health` | Status und Datenbank-Check |
| POST | `/api/auth/register` · `/api/auth/login` · `/api/auth/logout` | Konto anlegen, anmelden, abmelden (Sitzungstoken, 30 Tage) |
| GET | `/api/auth/me` | angemeldeter Spieler |
| GET (WebSocket) | `/api/mp?server=neon1` | Multiplayer-Raum des Servers (Durable Object `GameRoom`, einer je Server) |
| GET | `/api/online` | Spieler online je Server und gesamt |
| GET/PUT | `/api/save/:id[?server=neon1]` | Spielstand laden/speichern – Einzelspieler oder je Server; `?server=all` = Übersicht |
| GET/POST | `/api/leaderboard` | Bestzeiten je Rennen (Plausibilitätsprüfung) |
| GET | `/api/stats` | globale Zahlen |
| POST | `/api/events` | Gameplay-Telemetrie (Whitelist) |
| POST | `/api/admin/ban` · `/api/admin/unban` | nur Admins: Konto bannen (Dauer, Grund – wirft es sofort von allen Servern) / entbannen |
| GET | `/api/admin/bans` | nur Admins: gebannte Konten |

Passwörter werden mit PBKDF2-SHA256 und Salt gehasht, Sitzungstokens nur als SHA-256-Hash gespeichert.

Admin-Konten werden nur auf dem Server festgelegt (`ADMINS` in `functions/api/_lib.js`; `FIRST_ACCOUNT_ADMINS` gilt nur für das erste Konto, das es mit dem Namen gibt – dessen ID wird in `admin_pins` festgehalten). Der Besitzer (`OWNER`, Dinnerboneagg) kann im Admin-Panel (Reiter **Admins**) Spielern Admin-Rechte geben und wegnehmen – auch den fest eingetragenen; das steht in `admin_roles`, gilt sofort (der Raum aktualisiert die Verbindung) und nur er darf das. Jeder Admin-Befehl im Multiplayer-Raum (Teleport, Geld geben/abziehen, Heilen/Töten/Einfrieren/Hochschleudern, Kicken, Multiplikatoren, Durchsagen, Events wie Geldregen, Meteoriten, Feuerwerk, Disco) wird dort erneut auf das Admin-Recht geprüft.

## Projektstruktur

```
src/core       Engine (Renderer, Post-FX, Schatten), Input, Kamera, Einstellungen, Atmosphäre/Nebel
src/world      Himmel/Tageszeit, Stadtlayout, Gebäude-Shader, Boden/Straßen, Ozean, Palmen, Requisiten, Culling
src/entities   Charaktere + Retargeting, Spieler, Fahrzeuge (Physik + Modelle), Verkehr, Fußgänger, Ragdoll, Polizei
src/gameplay   Missionen, Rennen, Jobs, Sammelobjekte
src/audio      synthetisierter Sound und Radio
src/ui         HUD, Minimap, Menüs
functions/api  Cloudflare Pages Functions (D1)
migrations     D1-Schema
tools          Asset-Pipeline (Poly-Haven-Download, HDRI-Verarbeitung, Modell-Optimierung) und Test-Skripte
```

## Ehrliche Einordnung

Die Grafik nutzt viele Techniken moderner Spiele, läuft aber im Browser auf WebGL2 und wurde von einer einzelnen KI in einer
Sitzung gebaut. Mit einem AAA-Titel, an dem Hunderte Menschen jahrelang arbeiten, kann sie nicht mithalten. Das gilt besonders
für die Figuren: Es sind frei verfügbare, stilisierte Modelle und keine fotorealistischen Scans.

Assets und Lizenzen findest du in [CREDITS.md](CREDITS.md).
