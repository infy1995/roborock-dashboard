<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/infy1995/roborock-dashboard/main/custom_components/roborock_dashboard/brand/dark_logo%402x.png"><img alt="Roborock Dashboard" src="https://raw.githubusercontent.com/infy1995/roborock-dashboard/main/custom_components/roborock_dashboard/brand/logo%402x.png" width="420"></picture></p>

# Roborock Dashboard

An unofficial Home Assistant integration and dashboard card for Roborock
vacuums. It reads through the core Roborock integration and adds clean history,
live timeline entities, a detailed card and optional saved obstacle photos.

## What you get

For every vacuum:

- **Clean finished** event: fires once for a newly recorded clean.
- **Clean timeline** event: fires for every reported step of a live clean.
- **Last clean event** sensor: the latest timeline step.
- **Live timeline events** diagnostic sensor: the number of timeline steps.
  Disabled by default.

The dashboard card has three views:

- **Now**: the current or last clean, timeline, map, dock parts and totals.
- **History**: past cleans, their details and timelines, and kept maps.
- **Photos**: saved obstacle photos, favorites and photo kinds.

On supported robots, the card can also:

- start, pause and resume cleaning, return the vacuum to the dock and control
  dock actions;
- choose rooms or draw zones on the map;
- choose the cleaning mode, suction, mop water, route and passes;
- show room names and selected rooms on the current map.

Every card write goes through Home Assistant or the core Roborock integration
only after a tap. Set `controls: false` in card YAML to hide all vacuum controls.

## Requirements

- Home Assistant 2026.12.0 or newer.
- The core Roborock integration, already set up.
- A vacuum that uses the Roborock V1 protocol.
- Live timeline support must be reported by the robot; it is verified on a
  Roborock Saros 10R.

## Installation

1. In the Marketplace built into Home Assistant, add a custom repository:
   `https://github.com/infy1995/roborock-dashboard`, category **Integration**.
2. Download and set up **Roborock Dashboard**.

After an update, Home Assistant may ask for a restart. A first download needs no
restart.

[![Open your Home Assistant instance and open a repository inside the Marketplace.](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=infy1995&repository=roborock-dashboard&category=integration)

Inclusion in the default HACS catalog is not planned yet.

## Setup

Go to **Settings > Devices & services > Add integration** and choose
**Roborock Dashboard**. Configure retention, obstacle photos and kept maps in
**Configure** on the integration.

Defaults: keep 30 past cleans, keep photos for 7 days, and keep past-clean maps
on. Retention ranges are 10-1000 cleans and 1-90 days.

## Add the card

The integration registers the card automatically. Add **Roborock Dashboard**
from the card picker and select the vacuum, or use:

```yaml
type: custom:roborock-dashboard-card
entity: vacuum.my_vacuum
```

To hide all card controls:

```yaml
type: custom:roborock-dashboard-card
entity: vacuum.my_vacuum
controls: false
```

## Privacy and storage

The integration reads data held by core, asks core for live and past clean data,
and makes no second cloud connection. It stores clean history, and, only if
enabled, obstacle photos and maps of past cleans in Home Assistant storage.
There is no account or credential of its own, and no data is sent to its own
service.

An obstacle photo is not saved unless saving is enabled. A photo opened from a
map can still be shown temporarily when saving is off. Only signed-in users can
use saved-photo and photo-deletion operations.

## Documentation

- [Documentation index](https://github.com/infy1995/roborock-dashboard/blob/main/docs/README.md)
- [Entities and options](https://github.com/infy1995/roborock-dashboard/blob/main/docs/entities.md)
- [Automations](https://github.com/infy1995/roborock-dashboard/blob/main/docs/automations.md)
- [Dashboard card](https://github.com/infy1995/roborock-dashboard/blob/main/docs/card.md)
- [Obstacle photos](https://github.com/infy1995/roborock-dashboard/blob/main/docs/photos.md)
- [Troubleshooting](https://github.com/infy1995/roborock-dashboard/blob/main/docs/troubleshooting.md)
- [Websocket API](https://github.com/infy1995/roborock-dashboard/blob/main/docs/websocket.md)

## Support and license

Open an issue at <https://github.com/infy1995/roborock-dashboard/issues>. Security
reports follow [SECURITY.md](https://github.com/infy1995/roborock-dashboard/blob/main/SECURITY.md).

The project is MIT licensed. It is unofficial and is not affiliated with,
endorsed by or sponsored by Roborock.
