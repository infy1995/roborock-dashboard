<p align="center"><img alt="" src="https://raw.githubusercontent.com/infy1995/roborock-dashboard/main/custom_components/roborock_dashboard/brand/icon%402x.png" width="96"></p>

# Roborock Dashboard

**See what your Roborock is doing right now, what it did before, and control it from the same card.**

A Home Assistant custom integration and dashboard card for your Roborock vacuums, built on the core Roborock
integration. It adds the clean history and the live clean timeline as entities, plus a card with **Now**, **Schedule**,
**History**, **Photos** and **Settings** views. The same card shows wet-dry vacuums too, in views of their own, with
the buttons of their dock, their suction and water, their history and their settings. There is no account or connection of its own.

<table align="center"><tr>
<td valign="top"><img alt="The Now view in the wide layout during a clean: chosen rooms on the map, the controls, the buttons of the clean, the timeline and the cleans before" src="docs/images/card-now-wide-dark.png" width="640"></td>
<td valign="top"><img alt="The same view on a phone" src="docs/images/card-now-phone-dark.png" width="200"></td>
</tr><tr>
<td valign="top"><img alt="The Settings view, the group Floors: driving and mops, thorough cleaning and avoiding obstacles" src="docs/images/card-settings-wide-dark.png" width="640"><br><img alt="Choosing the rooms of the next clean on the map" src="docs/images/card-rooms-wide-dark.png" width="640"></td>
<td valign="top"><img alt="The Settings view on a phone, the group Carpets" src="docs/images/card-settings-phone-dark.png" width="200"></td>
</tr><tr>
<td valign="top"><img alt="A wet-dry vacuum on its dock: the clean settings, the buttons of the dock, the parts and the last clean" src="docs/images/card-wet-dry-wide-dark.png" width="640"><br><img alt="The Settings view of a wet-dry vacuum, the cleaning solution open" src="docs/images/card-wet-dry-settings-wide-dark.png" width="640"></td>
<td valign="top"><img alt="A wet-dry vacuum during a self-clean, on a phone" src="docs/images/card-wet-dry-phone-dark.png" width="200"></td>
</tr></table>

<p align="center"><em>A clean, the settings, choosing rooms and a wet-dry vacuum, on a wide screen and on a phone. Made-up demo data.</em></p>

## What you get

- **A live clean.** The map, drawn sharp at every zoom, the progress, the timeline of every step, the dock and whether a
  part is due. The map can also show when each room was cleaned, no-go zones and walls.
- **Advice and upkeep.** What to do about many errors and the water tanks, which parts are due soon, how to clean them
  and a reset of their counters.
- **Every past clean.** Its area, time, steps, map and obstacles, the totals and statistics, from when each room was
  last cleaned to when to replace the parts. Patrols are listed apart, with their map and photos.
- **Obstacle photos.** If your robot takes them and you turn saving on, they are kept in Home Assistant by kind and
  day, with favorites and delete. A tap on an obstacle of the map shows its photo, also with saving off.
- **Control from the card.** On supported robots: start, pause and send the vacuum to the dock, change suction, water,
  route and passes, clean the whole home, rooms or drawn zones, set the order and, in Customize, the settings of the
  rooms, which the card can suggest. It also sets schedules, finds the robot and runs the app's routines.
- **Settings of the dock, carpets, floors, vacuum and camera.** On supported robots, from mop washing to quiet hours and
  obstacle photos, with a choice of who may change them. The dock can also clean its tray and drain the vacuum's tank.
- **Changes during a clean.** On supported robots: skip a room, add an area, empty the bin, wash the mop, go on cleaning.
- **Entities for automations.** Events for a finished clean and for each step of
  a live clean, a sensor for the latest step and, off at first, three dock settings. For a wet-dry vacuum, also off at
  first, an event when it has dried and a sensor that tells when no self-clean followed the last clean.
- **Wet-dry vacuums.** What the vacuum does, every recorded clean with statistics, the schedule set in the app, parts
  and errors. The card can run a self-clean and a drying, reset the counters of the parts and change the dock program,
  the suction, the water and, in its **Settings** tab, what the vacuum does by itself, its light and its sound.

## Safe to try

The integration changes something on a vacuum only when a signed-in user taps a control, or when one of its three dock
settings is changed through its entity, also by an automation, and only what its allowlist holds. By itself, on a timer,
a reload or a retry, it changes nothing. It uses core's connection, so there is no second login and no credential of its
own. History, photos and maps stay in your Home Assistant. To only watch, set `controls: false`, which hides all controls.

## Get started

1. In the Marketplace built into Home Assistant, add a custom repository:
   `https://github.com/infy1995/roborock-dashboard`, category **Integration**.
2. Download **Roborock Dashboard**, then go to **Settings > Devices & services > Add integration** and choose it. A
   first download needs no restart; after an update Home Assistant may ask for one.
3. Add the card from the card picker and choose your vacuum, or add it in YAML. A wet-dry vacuum is given by
   `device`, the id of its device, instead of `entity`.

```yaml
type: custom:roborock-dashboard-card
entity: vacuum.my_vacuum
controls: false  # optional: hides all controls of the vacuum
```

[![Open your Home Assistant instance and open a repository inside the Marketplace.](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=infy1995&repository=roborock-dashboard&category=integration)

Retention, obstacle photos and kept maps are set in **Configure** on the integration (defaults: 30 past cleans,
photos not saved, maps kept, saved photos for 7 days). Cleans of a wet-dry vacuum stay until you remove the integration
(at most [10,000 records](https://github.com/infy1995/roborock-dashboard/blob/main/docs/card.md#what-is-recorded)).

## Requirements

- Home Assistant 2026.12 or newer.
- The core Roborock integration, set up.
- For a robot in the card and for its entities, a vacuum that uses the Roborock V1 protocol. The live timeline needs support
  from the robot; it is verified on a Roborock Saros 10R only.
- For a wet-dry vacuum in the card, a Roborock wet-dry vacuum (A01 protocol, "Dyad"); only the F25 Ultra was tried
  on a real one, and not every control.

## Privacy

The integration reads core's data and, over core's own connection, asks the robot for what core does not have, such as the
live timeline and the records. Clean history and, if enabled, obstacle photos (camera pictures of your home) and maps of
past cleans and patrols (with the robot's route, where it mopped and where it found dirt) are kept in Home Assistant and
its backups. So are a row of figures per clean and, from the first start, each clean, self-clean and drying of a wet-dry
vacuum: its times, settings and battery. The photos of a patrol are shown when you ask
for them and not kept. No token or credential is stored, and no service of its own is contacted.

## Documentation

- [Documentation index](https://github.com/infy1995/roborock-dashboard/blob/main/docs/README.md)
- [Entities and options](https://github.com/infy1995/roborock-dashboard/blob/main/docs/entities.md)
- [Automations](https://github.com/infy1995/roborock-dashboard/blob/main/docs/automations.md)
- [Dashboard card](https://github.com/infy1995/roborock-dashboard/blob/main/docs/card.md)
- [Obstacle photos](https://github.com/infy1995/roborock-dashboard/blob/main/docs/photos.md)
- [Troubleshooting](https://github.com/infy1995/roborock-dashboard/blob/main/docs/troubleshooting.md)
- [Websocket API](https://github.com/infy1995/roborock-dashboard/blob/main/docs/websocket.md)

## Support

Open an issue at <https://github.com/infy1995/roborock-dashboard/issues>; see [how to report a problem](https://github.com/infy1995/roborock-dashboard/blob/main/docs/troubleshooting.md#reporting-a-problem).
For security reports see [SECURITY.md](https://github.com/infy1995/roborock-dashboard/blob/main/SECURITY.md).

## Built on

- The [Roborock integration](https://github.com/home-assistant/core/tree/dev/homeassistant/components/roborock) of Home Assistant core (Apache-2.0).
- [python-roborock](https://github.com/Python-roborock/python-roborock) (Apache-2.0).

## License and disclaimer

MIT, see [LICENSE](https://github.com/infy1995/roborock-dashboard/blob/main/LICENSE).
The one Apache-2.0 part, `tests/parsing/test_clean_modes_library.py`, is adapted from
python-roborock, see [LICENSES/Apache-2.0.txt](https://github.com/infy1995/roborock-dashboard/blob/main/LICENSES/Apache-2.0.txt).
This project is unofficial and is not affiliated with, endorsed by, or sponsored by Roborock.
This project is developed with the help of AI, under the author's supervision.
