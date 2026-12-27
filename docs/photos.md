# Obstacle photos

Some Roborock vacuums take a photo of the obstacles and pets they meet. Roborock
Dashboard can keep those photos in your Home Assistant and show them in its
dashboard card and in the Media panel. They are camera pictures of your home, so
keeping them is off until you turn it on. Without that, a photo is asked for
only when you [select its obstacle on the map](#a-photo-from-the-map), and is
not saved.

## Turning it on

1. Switch obstacle photos on for the vacuum: in the Roborock app, where you also agree
   to them, or later under Camera in the card's [Settings](card.md#settings). Without that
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
- One photo at a time, right after the timeline of the running clean and before
  the clean history and the maps of past cleans, also while the vacuum cleans.
  Once a photo arrived, the next one is asked at once, so that they are saved
  before the next clean takes them away; after a request the robot did not
  answer, the next waits for an update from the core Roborock integration. A
  photo you [select on the map](#a-photo-from-the-map) does not wait for an
  update; while photos are being saved one after another, a selection may be
  answered with "busy". A new photo is saved shortly anyway, unless it is
  waiting to be asked again because the robot did not answer for it in time. A
  photo you deleted is not saved again: select it once more after that to see it.
- The full picture of the robot's camera is saved.

The pictures are read through the core Roborock integration over the Roborock
cloud. If something is missing, see
[Troubleshooting](troubleshooting.md#common-checks).

## A photo from the map

The card shows the [obstacles on the map](card.md#obstacles-on-the-map), and
selecting one shows its photo.

- A saved photo shows at once.
- Otherwise the integration asks the robot for that one photo, whether saving is
  on or off, also while the vacuum cleans. It asks nothing else for it.
- With "Save obstacle photos" on, the photo is then saved like any other.
- With it off, the photo is shown and not saved: Home Assistant serves it from
  memory for about a minute (at most 4 for each vacuum) and writes it to no
  file. After that minute it is dropped from memory the next time memory is
  used for an unsaved photo (an obstacle without a saved photo is selected, the
  picture of an unsaved photo is requested, or another photo is put there), or
  at a reload or restart; not by a timer.
- A photo you deleted before is shown the same way and not saved again. So is
  one that cannot be written.
- The robot is asked one thing at a time. While it is busy with something else,
  the card says so and nothing is queued: try again.
- A photo the robot does not answer for in time is asked again later: select it
  again, and with "Save obstacle photos" on the integration also asks for it by
  itself (see below). A photo the robot says it does not have is not asked again
  until Home Assistant restarts, nor one it answered with an error 3 times.

## When the robot does not answer

Sometimes the robot's cloud connection stops answering for a while. When three
photo or map requests of a vacuum in a row get no answer, the integration pauses
that vacuum's photo and map requests for 5 minutes, and then sends one request
to try. If the robot answers, everything goes on as before; if not, the next
pause is longer: 10, then 20, then 30 minutes at most, each time with one try.
A new map of the vacuum in Home Assistant shows that the connection works again
and ends a pause at once, once until the robot answers again; a new map that
comes while the try is under way counts only if the try gets no answer. Other
vacuums are not held back.

- During a pause, selecting an obstacle, or opening a past clean (or a tap under its
  map's line), may be that one try. Otherwise the card says that the vacuum is busy: try again later.
- With "Save obstacle photos" on, a photo that did not come is asked again
  after 5, 10, 20 and then every 30 minutes, as long as the obstacle is on the
  current map. The robot keeps the photos of its newest clean only, so they come
  back by themselves as long as no new clean has started. With it off, only
  selecting the obstacle asks again.
- A reload of the integration keeps the pause; a restart of Home Assistant
  starts afresh.

The log lines are in
[Troubleshooting](troubleshooting.md#log-messages-to-look-for) (`paused for`).

## Where to see them

### In the dashboard card

The [dashboard card](card.md#photos) has a "Photos" tab with the saved photos of
its vacuum, by day, with filters. There you can open a photo, add it to your
favorites and delete it. The same [photo viewer](card.md#the-photo-viewer) opens
from a pin on the map of "Now" or of a past clean, where a saved photo can be
added to favorites and deleted too; a photo of "Now" that is shown but not saved
says so there, and a pin of a past clean without a saved photo says "No photo". While no photo is saved, the tab is there only if
photos can come: the vacuum supports them, "Save obstacle photos" is on, and
obstacle photos are not known to be [off on the vacuum](#turning-the-photos-off-on-the-vacuum). To know that, the
integration reads this setting from the status that the core Roborock integration
already has, with each of its updates. Only if that status lacks it does the
integration ask the robot, while saving is on, no photo is saved and none is to
be fetched, at most every 10 minutes.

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
- Deleting a photo removes its file from Home Assistant for good. Only an
  administrator can, unless you [choose otherwise](#who-can-see-and-delete-them).
  The card asks first. A deleted photo is not saved again while it is among the last 2000
  deleted ones, and backups made before keep their copy.
- Both change only what Home Assistant saved. Nothing is sent to the vacuum.
- If the change cannot be written to the list of photos, nothing changes and the
  card says so.

## Turning the photos off on the vacuum

"Save obstacle photos" decides only whether Home Assistant keeps photos. Whether the
vacuum takes them at all is a setting of the vacuum itself: "Obstacle photos" and "Pet photos",
under Camera in the card's [Settings](card.md#settings) and in the Roborock app.

- Turned off there, no new photos come, and the Photos tab says "Obstacle photos are off on the
  vacuum, so no new ones come." The saved ones stay until they expire.
- Turning Recognition off turns both off, and turning it on again does not bring them back.
- They can be turned on in the card only if you agreed to the photos in the Roborock app before.
  On some models, and on a vacuum that somebody shared with you, only the app can turn them on.
- By default only administrators can change them, see the [option](entities.md#options) "Who can
  change the settings of the camera".

## Who can see and delete them

Every user who can sign in to your Home Assistant, not only administrators, can
see the photos, add them to favorites, and select an obstacle on the map, which
asks the robot for its photo.

Only administrators can delete a photo, as it cannot be brought back. To let every
user do it, set the [option](entities.md#options) "Who can change the settings of the
camera" to "All users". For anybody else the card dims "Delete" and says "Only a Home Assistant
administrator can delete photos.", and the integration refuses it, also when it does
not come from the card. Removing a photo from favorites is refused the same way when
it would be deleted because of that (it is older than "Keep photos for", or has 500
or more newer photos outside favorites); any other favorite they can remove. The
deletion of old photos by itself does not depend on who uses the card.

Without signing in, a picture is served only through a link that Home Assistant
signed for it. The links made to show or play a photo, in the card, in Media or
on a media player, stop working after 24 hours and when Home Assistant restarts;
that of a photo held only in memory works only as long as it is served, about a
minute.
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
  first. Favorites do not expire and do not count. A photo removed from favorites
  counts again, so at the limit the oldest photos outside favorites are deleted.
- Old photos are deleted with the updates of the core Roborock integration. For a
  vacuum that stays offline that is only once it answers again, or when Home
  Assistant restarts or the integration reloads.
- The last 2000 deleted photos of a vacuum are remembered and not saved again.
- Turning "Save obstacle photos" off ends the saving: a photo is then asked for
  only when you [select it on the map](#a-photo-from-the-map). The saved ones
  stay in the card and the Media panel until they expire.
- The photos of a vacuum that is no longer in Home Assistant are not shown in
  the card or the Media panel. They expire like the others, but the expired ones are deleted
  only when Home Assistant restarts or the integration reloads.
- Removing the integration deletes all of them, favorites too. Backups made
  before keep their copies.
