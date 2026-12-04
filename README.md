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
> - Dehumidifier state honors `rclgovercool` when `humid` is off.
> - **Ventilator (air exchanger) control** (`showVentilatorControl`): a fan with off and four speeds, shown only when the system has a ventilator.
> - **Automatic ventilation from Airthings CO2** (`ventilatorAuto`): an Auto switch that sets the ventilator speed from the highest Airthings CO2 reading.
> - axios 1.22.
>
> Install from a release tarball: `npm install <path>/homebridge-carrier-infinity-1.12.0-zackkatz.1.tgz`.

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

Set `showVentilatorControl` to `true` to add a fan for the ventilator. It appears only if the system reports one (`cfgvent` on).

| Home app | Carrier/Bryant speed |
|---|---|
| 25% | Low (50% of the time), `low50` |
| 50% | Low, `low100` |
| 75% | Medium, `med` |
| 100% | High, `high` |

Changes apply to the comfort profile of the current activity (Home for home/wake/sleep/manual, Away, or Vacation), for both heating and cooling, and take 1–2 minutes to reach the system. `ventilatorName` renames the fan (default "Ventilator").

### Automatic ventilation from Airthings CO2

Add `ventilatorAuto` with an Airthings API client (client credentials, scope `read:device:current_values`, created at [dashboard.airthings.com](https://dashboard.airthings.com/integrations/api-integration)) to get a "Ventilator Auto" switch:

```json
"ventilatorAuto": {
  "airthingsClientId": "...",
  "airthingsClientSecret": "...",
  "steps": [
    { "from": 0, "level": 0 },
    { "from": 400, "level": 25 },
    { "from": 600, "level": 50 },
    { "from": 750, "level": 75 },
    { "from": 900, "level": 100 }
  ]
}
```

Every 5 minutes (`intervalMinutes`) it reads CO2 from every Airthings sensor and sets the speed from the highest reading (`level` 0 = off). It speeds up at once and slows down only after `confirmations` (2) readings in a row at least `deadband` (50) ppm below the current step. Readings older than `maxAgeMinutes` (30) are ignored. Any manual ventilator change, in HomeKit or the Carrier/Bryant app, turns Auto off.
