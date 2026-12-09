<div align="center">

# Homebridge Carrier Infinity


[![verified by homebridge](https://img.shields.io/badge/homebridge-verified-blueviolet)](https://github.com/homebridge/homebridge/wiki/Verified-Plugins)
[![npm version](https://img.shields.io/npm/v/homebridge-carrier-infinity?logoColor=white)](https://www.npmjs.com/package/homebridge-carrier-infinity)
[![npm downloads](https://img.shields.io/npm/dt/homebridge-carrier-infinity)](https://www.npmjs.com/package/homebridge-carrier-infinity)
[![License](https://img.shields.io/github/license/grivkees/homebridge-carrier-infinity)](https://github.com/grivkees/homebridge-carrier-infinity/blob/master/LICENSE)

**Homebridge plugin for Carrier Infinity / Bryant Evolution / ICP Brands Ion thermostats.**
</div>

> **Fork note (zackkatz/homebridge-carrier-infinity).** This fork is upstream 1.11.4 plus:
> - Fahrenheit/Celsius detection from the system status (upstream PR #644, fixes #645).
> - Token refresh through Carrier's `fetchAccessToken` mutation instead of Okta, so it no longer falls back to a full password login every 30 minutes (#641). Refresh errors log only the message (upstream PR #643).
> - Temperature limits converted from °F for Celsius systems (upstream PR #640, fixes #639 and #633).
> - Humidity fixed to the owner's manual: Away/Vacation cooling humidity codes (55/60/65%/None), Home always dehumidifies, and HomeKit no longer writes `humid` or over-cool.
> - **Ventilator (air exchanger) control** (`showVentilatorControl`): a fan with off and the six manual fresh-air speeds, shown only when the system has a ventilator.
> - **Automatic ventilation from Airthings CO2** (`ventilatorAuto`): the Smart Fresh Air switch sets the ventilator speed from the highest Airthings CO2 reading.
> - axios 1.22.
>
> Install from a release tarball: `npm install <path>/homebridge-carrier-infinity-1.12.0-zackkatz.18.tgz`.

# Supported Systems

This is a standalone plugin for Homebridge that talks directly to the Infinity/Evolution/Ion api. It should support these similar systems:
* [Carrier Infinity](https://www.myinfinitytouch.carrier.com/Account/Register)</a>
* [Bryant Evolution](https://www.myevolutionconnex.bryant.com/Account/Register)</a>
* [ICP Brands Ion](https://www.ioncomfort.com/Account/Register) (including Airquest, Arcoaire, Comfortmaker, Day&Night, Heil, Keeprite, Tempstar)

# Getting Started

1. Install Homebridge ([wiki: new to homebridge](https://github.com/grivkees/homebridge-carrier-infinity/wiki/New-To-Homebridge))
2. Search for and install "Homebridge Carrier Infinity" from the plugin screen of [Homebridge Config UI X](https://github.com/oznu/homebridge-config-ui-x#plugin-screen)
3. Open the plugin settings and follow the confguration instructions shown ([wiki: configuration](https://github.com/grivkees/homebridge-carrier-infinity/wiki/Configuration))
4. Restart Homebridge for settings to take effect

# Notes

* It may take 1-2 minutes from the time you make a change via HomeKit until your thermostat sees the change. This is an unavoidable result of how the thermostats poll for updates.
* This plugin *does not* require Infinitude/Infinitive.

# Development

[![GitHub Workflow Status (branch)](https://img.shields.io/github/actions/workflow/status/grivkees/homebridge-carrier-infinity/build.yml?branch=master&logo=github-actions&logoColor=white)](https://github.com/grivkees/homebridge-carrier-infinity/actions/workflows/build.yml)
[![npm (tag)](https://img.shields.io/npm/v/homebridge-carrier-infinity/next)](https://www.npmjs.com/package/homebridge-carrier-infinity/v/next)


## Ventilator (air exchanger)

Set `showVentilatorControl` to `true` to add a fan for the ventilator (ERV/HRV). It appears only if the system reports one (`cfgvent` on). The fan's speed slider snaps to the six MANUAL fresh-air settings from the Evolution Connex / Infinity owner's manual. The Home app shows a fan slider as a percent, so each speed sits on a 10% grid in rough order of airflow (an estimate, not a measurement): the four Low settings at the bottom, Medium and High at the top. A position between speeds snaps to the nearest one; 0% is off.

| Slider | Setting | Meaning |
|---|---|---|
| 10% | Low 25%, `low25` | low speed 15 minutes of each hour |
| 20% | Low 50%, `low50` | low speed 30 minutes of each hour |
| 30% | Low 75%, `low75` | low speed 45 minutes of each hour |
| 40% | Low 100%, `low100` | low speed all the time |
| 70% | Medium, `med` | |
| 100% | High, `high` | |

Older systems have only three speeds (Low, Medium, High). The plugin detects which set a system uses from its saved settings (`low25`…`low100` mean six; plain `low` means three; anything else is treated as three, which every system accepts) (three speeds are 40, 70 and 100%). Force it with `ventilatorSpeeds`: `"six"` or `"three"` (default `"auto"`). On a three-speed system, Auto `steps` use `low`, `med`, `high` (defaults: 400 low, 600 med, 800 high).

Changes apply to the comfort profile of the current activity (Home for home/wake/sleep/manual, Away, or Vacation), for both heating and cooling, and take 1–2 minutes to reach the system. A profile in AUTO fresh-air mode shows its maximum speed (Low = 40%, Medium = 70%, High = 100%); choosing a speed switches it to MANUAL. `ventilatorName` renames the fan (default "Ventilator").

When the thermostat is in Auto and actively cooling, the fan displays the cooling profile. The fan remembers previous heating and cooling speeds separately. When enabling Auto Low from Off in both seasons, the plugin confirms the cooling maximum first, then applies the heating maximum.

### Automatic ventilation from Airthings CO2

The fan's **Auto** mode uses Bryant's or Carrier's own fresh-air control. Add `ventilatorAuto` with an Airthings API client (client credentials, scope `read:device:current_values`, created at [dashboard.airthings.com](https://dashboard.airthings.com/integrations/api-integration)) to add a **Smart Fresh Air** switch alongside the fan:

```json
"ventilatorAuto": {
  "airthingsClientId": "...",
  "airthingsClientSecret": "...",
  "steps": [
    { "from": 0, "speed": "off" },
    { "from": 400, "speed": "low25" },
    { "from": 500, "speed": "low50" },
    { "from": 600, "speed": "low75" },
    { "from": 700, "speed": "low100" },
    { "from": 800, "speed": "med" },
    { "from": 900, "speed": "high" }
  ]
}
```

These are also the defaults when `steps` is left out. Every 5 minutes (`intervalMinutes`) the automation reads CO2 from every Airthings sensor and sets the speed from the highest reading. It speeds up at once and slows down only after `confirmations` (2) readings in a row at least `deadband` (50) ppm below the current step. Readings older than `maxAgeMinutes` (30) are ignored. Choosing a speed or selecting Auto on the fan turns Smart Fresh Air off. Turning the switch off directly leaves the last ventilation setting in effect.

Set `recordHomeTelemetry` to `true` to record local equipment and ventilation observations in `home-telemetry.ndjson` in the Homebridge storage directory. The configured heat source and equipment running state are separate fields.

## Comfort activity switches (Touch-n-Go)

With `showZoneComfortActivityControls`, each zone gets a "Comfort Activity" accessory with five switches:
- **Wake, Away, Home, Sleep**: the switch for the zone's current activity is on. Turning one on holds the zone at that activity; the hold ends as set in `holdBehavior` (by default at the next scheduled activity). Turning the current one off removes the hold and returns to the schedule. Turning off a switch that isn't current is refused.
- **Manual Hold**: on while any hold is active, including a temperature change from HomeKit or the thermostat. Turning it on holds the current activity; turning it off returns to the schedule.

A hold set to end at the next activity skips schedule periods that are switched off.

## Humidity (corrected to the owner's manual)

With `showHumidifierDehumidifier`:
- **Humidifier**: on/off and target (5–45%) per comfort profile (`humidifier`, `rhtg`).
- **Dehumidify target**: Home is 46–58% in 2% steps; Away and Vacation are 55, 60 or 65%, or None (codes 12/13/14/15). The Home profile always dehumidifies when cooling; turning the dehumidifier off applies to Away and Vacation only (sets None).
- Over-cool and the `humid` setting are left unchanged by HomeKit.
- `humidifierOnly`: the tile controls only the humidifier (on/off and its target). Dehumidifying is done by the air conditioner, so the Auto/Dehumidifier modes and the dehumidify slider are left out. The slider runs 0–100% in 5% steps, because the Home app shows the target as a share of the slider's range and only a 0–100 range shows the real number. Above 45% snaps back to 45%, Bryant's top; 0% turns the humidifier off.

## Outdoor sensor name

With `showOutdoorTemperatureSensor`, `outdoorTemperatureName` renames the outdoor sensor (default "Outdoor Temperature"), for example when a weather station already uses that name. The new name is also sent to the Home app for a sensor that is already paired.
