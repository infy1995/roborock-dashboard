# Security policy

## Supported versions

Only the latest release receives fixes.

## What this project handles

The project holds no credentials of its own. It reads data (such as the live
clean timeline) through the core Roborock integration, and sends only read
requests to the devices: it never changes anything on a vacuum. The only changes
it makes are to what Home Assistant saved: any signed-in user can add saved
obstacle photos to favorites, remove them from favorites and delete them. Any
signed-in user can also make it ask a vacuum for the photo of an obstacle on its
map; without the option to save photos, that picture is held in memory only.

## Reporting a vulnerability

Private vulnerability reporting is not enabled for this repository. Please
open a regular issue titled "Security" with minimal detail. Do not include
exploit specifics, tokens, account data or maps. The maintainer will follow up
in the issue.
