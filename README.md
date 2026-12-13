# Camera Popup voor LG webOS

Een kleine overlay-app voor een geroote LG webOS-tv. Die laat rechtsboven het live camerabeeld zien uit [go2rtc](https://github.com/AlexxIT/go2rtc), bovenop wat je op dat moment kijkt. Home Assistant start, wijzigt en sluit de popup.

- App-id: `nl.jijzietdezenaam.camerapopup`
- Beeld: go2rtc via WebSocket/MSE (H.264, en H.265 als de tv dat kan); als dat niet lukt, MJPEG
- Meerdere camera's naast elkaar; het formaat past zich aan het beeld aan (staand of liggend)
- Sluit met de Terug-toets, bij een lege camera-lijst of na `maxSeconds` (standaard 600)

## Installeren via Homebrew Channel

1. Open Homebrew Channel → **Settings** → **Extra repositories** en voeg deze URL toe:
   `https://raw.githubusercontent.com/jijzietdezenaam/modbus-camera-popup/main/repo/apps.json`
2. Ga terug naar de lijst met apps, kies **Camera Popup** en kies **Install**.
3. Testen: start "Camera Popup" vanuit het app-menu. Dan zie je 20 seconden alle camera's uit `config.js`.

## go2rtc

Zet de streamnamen in `/config/go2rtc.yaml`. Gebruik de Medium-RTSPS-link uit UniFi Protect. Bij `rtspx://` hoort geen `?enableSrtp`:

```yaml
streams:
  voordeur: rtspx://10.10.x.1:7441/XXXXXXXXXXXXXXXX
  voortuin: rtspx://10.10.x.1:7441/YYYYYYYYYYYYYYYY
```

Controleer daarna `http://10.10.2.72:1984`: beide streams moeten daar te zien zijn.

## Aansturen vanuit Home Assistant

```yaml
# Openen of bijwerken
action: webostv.command
data:
  entity_id: media_player.lg_webos_smart_tv
  command: system.launcher/launch
  payload:
    id: nl.jijzietdezenaam.camerapopup
    params:
      cams: [voordeur, voortuin]

# Sluiten
action: webostv.command
data:
  entity_id: media_player.lg_webos_smart_tv
  command: system.launcher/close
  payload:
    id: nl.jijzietdezenaam.camerapopup
```

Optionele `params`: `go2rtc` (URL), `tileHeight` (0–1, standaard 0.34), `maxSeconds`, `fallbackAfter`, `debug`.

## Bouwen

```sh
python3 tools/build.py   # maakt dist/*.ipk, dist/manifest.json en repo/apps.json
```

Verhoog na elke wijziging `version` in `app/appinfo.json`, bouw opnieuw en commit `dist/` en `repo/`. Homebrew Channel ziet de update dan vanzelf.

## Release maken

Verhoog `version` in `app/appinfo.json`, draai `python3 tools/build.py`, commit en push. Zet daarna een tag die bij de versie past:

```sh
git tag v1.0.1 && git push origin v1.0.1
```

De GitHub Action **Release** bouwt dan de .ipk opnieuw (de build is reproduceerbaar, dus het bestand is identiek) en hangt de .ipk en `manifest.json` aan een GitHub-release. Homebrew Channel leest zelf `repo/apps.json` en `dist/` uit `main`.
