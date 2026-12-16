<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/infy1995/roborock-dashboard/main/custom_components/roborock_dashboard/brand/dark_logo%402x.png"><img alt="Roborock Dashboard" src="https://raw.githubusercontent.com/infy1995/roborock-dashboard/main/custom_components/roborock_dashboard/brand/logo%402x.png" width="420"></picture></p>

# Roborock Dashboard

Home Assistant custom integration and dashboard card for your Roborock vacuums,
built on the core Roborock integration. It needs no extra cloud account or
credentials. When you tap, the card starts, pauses and resumes a clean, sends it to
the dock and runs the dock's actions through core's own services.

## What you get

This is an early version. For every vacuum:

- **Clean finished** event entity: fires once for every newly recorded clean.
- **Clean timeline** event entity: fires for every step the robot reports.
- **Last clean event** sensor: the type of the latest step.
- **Live timeline events** sensor: diagnostic count of the steps (disabled by default).

Also included is a dashboard card that shows the current clean with its steps
and the map with the obstacles the vacuum saw, or the last clean while the
vacuum does not clean, the history of past cleans with their details, their map
as the vacuum drew it then, when it was kept, and, if the robot reports them,
their steps, and the saved obstacle photos, each opened in a photo viewer. More
features arrive in later versions.

## Requirements

- Home Assistant 2026.12 or newer.
- The core Roborock integration, already set up.
- A vacuum that uses the Roborock V1 protocol.
- The live timeline needs a robot with the "clean timeline" feature; it is
  verified on a Roborock Saros 10R only.

## Installation

1. In the Marketplace built into Home Assistant (the successor of HACS), add a
   custom repository: `https://github.com/infy1995/roborock-dashboard`,
   category Integration.
2. Download Roborock Dashboard.

A first download needs no restart: continue with Setup below. After an update,
Home Assistant shows a repair that asks for a restart.

As a shortcut for step 1, use this button; it needs
[My Home Assistant](https://my.home-assistant.io/) to be configured.

[![Open your Home Assistant instance and open a repository inside the Marketplace.](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=infy1995&repository=roborock-dashboard&category=integration)

Inclusion in the default HACS catalog is not planned yet.

## Setup

Go to Settings > Devices & services > Add integration and choose Roborock
Dashboard. The options (Configure on the integration) are described in
[Entities](https://github.com/infy1995/roborock-dashboard/blob/main/docs/entities.md#options).

## Adding the card

The integration registers the card for you. Add "Roborock Dashboard" to a
dashboard from the card picker and choose your vacuum (if it is not listed yet,
reload the page in your browser), or add it as a manual card:

```yaml
type: custom:roborock-dashboard-card
entity: vacuum.my_vacuum
```

## Privacy

The integration reads the data the core Roborock integration holds for your
vacuums and asks the robot for its live clean timeline and its records of past
cleans over core's connection. It keeps those records in your Home Assistant,
stores no tokens or credentials, contacts no service of its own and passes your
data to nobody. Only if you turn it on, it also keeps the
[obstacle photos](https://github.com/infy1995/roborock-dashboard/blob/main/docs/photos.md),
camera pictures of your home, in your Home Assistant and its backups. Without
that, a photo is asked for only when you select an obstacle on the card's map,
shown and not saved. Unless you turn off the option "Keep maps of past cleans",
it also keeps the floor plan of each finished clean, with its path and obstacle
pins, in your Home Assistant and its backups.

## Documentation

- [Documentation index](https://github.com/infy1995/roborock-dashboard/blob/main/docs/README.md):
  all pages, and [how to remove the integration](https://github.com/infy1995/roborock-dashboard/blob/main/docs/README.md#removing-the-integration).
- [Entities](https://github.com/infy1995/roborock-dashboard/blob/main/docs/entities.md):
  attributes, event types, refresh behavior, robot support and options.
- [Automations](https://github.com/infy1995/roborock-dashboard/blob/main/docs/automations.md):
  examples for finished cleans and the clean timeline.
- [Dashboard card](https://github.com/infy1995/roborock-dashboard/blob/main/docs/card.md):
  what it shows today and what is planned.
- [Obstacle photos](https://github.com/infy1995/roborock-dashboard/blob/main/docs/photos.md):
  keeping the photos the vacuum takes and seeing them in the card and the Media
  panel.
- [Troubleshooting](https://github.com/infy1995/roborock-dashboard/blob/main/docs/troubleshooting.md):
  debug logging, log messages and common checks.
- [Websocket API](https://github.com/infy1995/roborock-dashboard/blob/main/docs/websocket.md):
  the live clean, clean history and photo commands for the card, and the map of
  a past clean.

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
