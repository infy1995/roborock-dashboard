<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/infy1995/roborock-dashboard/main/custom_components/roborock_dashboard/brand/dark_logo%402x.png"><img alt="Roborock Dashboard" src="https://raw.githubusercontent.com/infy1995/roborock-dashboard/main/custom_components/roborock_dashboard/brand/logo%402x.png" width="420"></picture></p>

# Roborock Dashboard

An unofficial Home Assistant integration and dashboard card for Roborock
vacuums. It builds on the core Roborock integration and adds the clean history
and the live clean timeline as entities, plus a card with **Now**, **History**
and **Photos** views, optional saved obstacle photos and kept maps of past
cleans. The card can also control the vacuum, but only when you tap. There is no
account or connection of its own.

## What you get

- **Entities** for every vacuum: events for a finished clean and for each step of
  a live clean, and sensors for the latest step.
- **The card**: the current or last clean with its timeline, map, dock and
  totals; past cleans with their details and maps; start, pause and dock
  controls, cleaning settings, and room or zone cleaning chosen on the map.
- **Obstacle photos** saved from the robot's camera, with favorites and delete.

## Requirements

- Home Assistant 2026.12.0 or newer, with the core Roborock integration set up.
- A vacuum that uses the Roborock V1 protocol. The live timeline needs support
  from the robot; it is verified on a Roborock Saros 10R.

## Installation

1. In the Marketplace built into Home Assistant, add a custom repository:
   `https://github.com/infy1995/roborock-dashboard`, category **Integration**.
2. Download and set up **Roborock Dashboard**.

A first download needs no restart; after an update Home Assistant may ask for
one. Inclusion in the default HACS catalog is not planned yet.

[![Open your Home Assistant instance and open a repository inside the Marketplace.](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=infy1995&repository=roborock-dashboard&category=integration)

## Setup

Go to **Settings > Devices & services > Add integration** and choose
**Roborock Dashboard**. Retention, obstacle photos and kept maps are set in
**Configure** (defaults: 30 past cleans, photos for 7 days, maps of past cleans
kept).

The integration registers the card. Add **Roborock Dashboard** from the card
picker, or use YAML; `controls: false` hides all vacuum controls:

```yaml
type: custom:roborock-dashboard-card
entity: vacuum.my_vacuum
controls: false  # optional
```

## Privacy

The integration reads core's data and, over core's own connection, asks the robot
for the live timeline and the records. Clean history and, if enabled, obstacle
photos and maps of past cleans are kept in Home Assistant and its backups. Photos
are camera pictures of your home. No token or credential is stored, and no
service of its own is contacted. It changes something on a vacuum only on a
signed-in user's request.

## Documentation

- [Documentation index](https://github.com/infy1995/roborock-dashboard/blob/main/docs/README.md)
- [Entities and options](https://github.com/infy1995/roborock-dashboard/blob/main/docs/entities.md)
- [Automations](https://github.com/infy1995/roborock-dashboard/blob/main/docs/automations.md)
- [Dashboard card](https://github.com/infy1995/roborock-dashboard/blob/main/docs/card.md)
- [Obstacle photos](https://github.com/infy1995/roborock-dashboard/blob/main/docs/photos.md)
- [Troubleshooting](https://github.com/infy1995/roborock-dashboard/blob/main/docs/troubleshooting.md)
- [Websocket API](https://github.com/infy1995/roborock-dashboard/blob/main/docs/websocket.md)

## Support

Open an issue at <https://github.com/infy1995/roborock-dashboard/issues>; see
[how to report a problem](https://github.com/infy1995/roborock-dashboard/blob/main/docs/troubleshooting.md#reporting-a-problem).
For security reports see
[SECURITY.md](https://github.com/infy1995/roborock-dashboard/blob/main/SECURITY.md).

## Built on

- The [Roborock integration](https://github.com/home-assistant/core/tree/dev/homeassistant/components/roborock)
  of Home Assistant core (Apache-2.0).
- [python-roborock](https://github.com/Python-roborock/python-roborock) (Apache-2.0).

## License and disclaimer

MIT, see [LICENSE](https://github.com/infy1995/roborock-dashboard/blob/main/LICENSE).
The one Apache-2.0 part, `tests/parsing/test_clean_modes_library.py`, is adapted from
python-roborock, see [LICENSES/Apache-2.0.txt](https://github.com/infy1995/roborock-dashboard/blob/main/LICENSES/Apache-2.0.txt).
This project is unofficial and is not affiliated with, endorsed by, or sponsored by Roborock.
This project is developed with the help of AI, under the author's supervision.
