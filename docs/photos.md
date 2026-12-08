# Obstacle photos

Some Roborock vacuums take a photo of the obstacles and pets they meet. Roborock
Dashboard can keep those photos in your Home Assistant and show them in its
dashboard card and in the Media panel. They are camera pictures of your home, so
this is off until you turn it on.

## Turning it on

1. In the Roborock app, switch obstacle photos on for the vacuum. Without that
   the robot has no photos to give.
2. In Home Assistant, choose Configure on the integration (Settings > Devices &
   services > Roborock Dashboard) and turn on
   [Save obstacle photos](entities.md#options).

## What is saved, and when

- Only the photos of the obstacles that the vacuum's current map shows, as in
  the Roborock app. Nothing from past cleans, and the photos of another floor
  only once that floor is the current map.
- A photo that was not saved before the map lost it (with the next clean) cannot
  be had later, so saving has to be on beforehand.
- One photo at a time, with the updates of the core Roborock integration and
  after the timeline and the clean history, also while the vacuum cleans.
- The full picture of the robot's camera is saved.

The pictures are read through the core Roborock integration over the Roborock
cloud. If something is missing, see
[Troubleshooting](troubleshooting.md#common-checks).

## Where to see them

### In the dashboard card

The [dashboard card](card.md#photos) has a "Photos" tab with the saved photos of
its vacuum, by day, with filters. There you can open a photo, add it to your
favorites and delete it. While no photo is saved, the tab is there only if
photos can come: the vacuum supports them, "Save obstacle photos" is on, and
obstacle photos are not known to be off in the Roborock app. To know that, the
integration asks the robot about this setting while saving is on, no photo is
saved and none is to be fetched, at most every 10 minutes and only with the
updates of the core Roborock integration.

### In the Media panel

Open Media in the sidebar and choose Roborock Dashboard. There is a folder for
each vacuum that has saved photos, and in it one folder for each day, newest
first. A photo is named after the obstacle and the time, such as
"Plastic bag · 86%, 21:17". The percentage is how sure the robot was of what it
saw; it is left out when the robot gave none, and for the unnamed obstacle types
(codes 18 and 42).
The day and the time are when Home Assistant saved the photo, which can be later
than when the robot took it.

Roborock Dashboard is listed in Media also while the option is off, empty while
no photo is saved, and the integration turns on Home Assistant's media sources, so Media appears in
the sidebar even in a setup without `default_config:`.

A "Favorites" folder appears when a photo is a favorite. Photos are added to
favorites and deleted in the card; the Media panel only shows them.

## Favorites and delete

The card marks a favorite with a star.

- A favorite does not expire and does not count towards the limit of
  [how long they stay](#how-long-they-stay).
- Removing a photo from favorites when it is older than "Keep photos for", or
  has 500 or more newer photos outside favorites, deletes it: not at once, but
  with the next deletion of old photos, which usually comes with the next update
  of the core Roborock integration. The card asks before it removes such a photo
  from favorites, and also when "Keep photos for" ends within the next day, so
  that a clock of your device that is a little behind cannot skip the question.
- Deleting a photo removes its file from Home Assistant for good. The card asks
  first. A deleted photo is not saved again while it is among the last 2000
  deleted ones, and backups made before keep their copy.
- Both change only what Home Assistant saved. Nothing is sent to the vacuum.
- If the change cannot be written to the list of photos, nothing changes and the
  card says so.

## Who can see them

Every user who can sign in to your Home Assistant, not only administrators, can
see the photos, add them to favorites and delete them.

Without signing in, a picture is served only through a link that Home Assistant
signed for it. The links made to show or play a photo, in the card, in Media or
on a media player, stop working after 24 hours and when Home Assistant restarts.
A link that no longer works, or that was never signed, is answered with "not
found" (404). It is not counted as a failed login, so it brings no notification
and bans no address.

## Where the files are

- The pictures: `<config>/roborock_dashboard/photos/`, one folder for each
  vacuum, named by a hash of its id.
- The list of them: `<config>/.storage/roborock_dashboard.photos.<hash>`.

Both are part of Home Assistant's backups. So a backup holds pictures of your
home.

## How long they stay

- A photo is deleted after the days set in
  [Keep photos for](entities.md#options): 7 unless you change it, from 1 to 90.
- At most 500 photos outside favorites are kept for each vacuum; the oldest go
  first. Favorites do not expire and do not count.
- Old photos are deleted with the updates of the core Roborock integration. For a
  vacuum that stays offline that is only once it answers again, or when Home
  Assistant restarts or the integration reloads.
- The last 2000 deleted photos of a vacuum are remembered and not saved again.
- Turning "Save obstacle photos" off asks for no more photos. The saved ones
  stay in the card and the Media panel until they expire.
- The photos of a vacuum that is no longer in Home Assistant are not shown in
  the card or the Media panel. They expire like the others, but the expired ones are deleted
  only when Home Assistant restarts or the integration reloads.
- Removing the integration deletes all of them, favorites too. Backups made
  before keep their copies.
