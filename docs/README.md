# Roborock Dashboard documentation

For what the integration is and how to install it, see the
[project README](../README.md).

- [Entities](entities.md): the entities, their attributes, the event types,
  when the timeline is read, robot support and the options.
- [Automations](automations.md): example automations for finished cleans and
  the clean timeline, a dashboard card for the last clean, and automations for
  [wet-dry vacuums](automations.md#wet-dry-vacuums): dried, no self-clean, an error.
- [Dashboard card](card.md): how to add it, what it shows, how it is registered,
  and which vacuum controls it offers. Also
  what it shows of [wet-dry vacuums](card.md#wet-dry-vacuums) and what can be changed on them and their dock,
  among it their own [settings](card.md#settings-of-the-vacuum), and their [recorded cleans](card.md#recorded-cleans).
- [Obstacle photos](photos.md): what is saved and when, where the pictures are
  (the card's Photos tab and the Media panel), favorites and delete, who can see
  them and how long they stay.
- [Troubleshooting](troubleshooting.md): debug logging, log messages, common
  checks and how to report a problem.
- [Websocket API](websocket.md): the commands that serve the live clean, the
  clean history and the saved photos to the card, those that add a photo to
  favorites, remove it from them or delete it, the one for the photo of an
  obstacle on the map, the one that reads the map of a past clean, those
  that control the vacuum and read its settings and rooms, and the five for
  wet-dry vacuums.

To work on the project, see [CONTRIBUTING.md](../CONTRIBUTING.md).

## Removing the integration

1. Go to Settings > Devices & services > Roborock Dashboard.
2. Open the menu (three dots) of its entry and choose Delete.

This deletes what the integration keeps for every vacuum: the clean history,
the saved obstacle photos (favorites too), the kept maps of past cleans with
their layers, the figures kept per clean, and the sessions of the wet-dry vacuums:
when each cleaned, washed its brush and dried, with its settings and battery, no
ids or names (they are kept from the first start). Your
vacuums, the core Roborock integration and its entities stay as they are.

A few things stay behind:

- The `roborock_dashboard` folder in your Home Assistant configuration, if the
  integration made one, with the `photos`, `maps` and `layers` folders in it,
  empty (a setup with photo saving off may have no `photos`). You can delete it.
- A folder of a vacuum that could not be deleted (for example after a disk
  error) stays with its files; the debug log says so.
- A copy of any file of the integration that Home Assistant could not read, if
  there is one: its name ends in `.corrupt` and a time. It can be the history,
  the photo index, the map index, the figures per clean or the sessions of a
  wet-dry vacuum (see
  [Clean history](entities.md#clean-history)).
- The copies in backups made before you deleted the integration.
- The dashboard resource of the card. See
  [How it is registered](card.md#how-it-is-registered) for how to delete it.

The card stops working on your dashboards: remove it from them. To remove the
files of the integration too, remove Roborock Dashboard in the Marketplace
(HACS) and, if you like, its custom repository.
