# Changelog

Notable changes to Harper's Office, newest first. Versions follow [Semantic Versioning](https://semver.org/).
Releases before 1.3.0 are not recorded here.

## [1.5.3] - 2026-12-17

### Fixed
- A partner no longer stays "working" after a reply just because a monitor is still watching for events (e.g. comments on
  an artifact). Claude Code itself shows such a session as idle. Background shells and agents still count as work.
- A session moved to the background no longer leaves a second partner behind that stays "working" forever; only the
  background session is shown. Spare sessions that Claude Code starts in advance are hidden too.

## [1.5.2] - 2026-12-17

### Fixed
- A partner no longer stays "working" after its background shells have ended without waking Claude. A small watcher checks
  on them every 30 seconds and sets the partner idle about a minute after the last one ends.
- Background tasks that `Stop` lists as already finished no longer count as work.
- A subagent helper no longer comes back when its last tool event arrives after it has finished.

### Added
- `last-background.log` notes the types and statuses of the background tasks in the latest `Stop`, for troubleshooting.

## [1.5.1] - 2026-12-17

### Added
- The map legend shows a colour ramp and value range for the active digital-twin layer (e.g. 24 – 40 °C, NDVI −0.1 – 0.9).
  The values are illustrative, not real observations, and are marked 示意.

### Changed
- Buildings in the digital twin are coloured with the same ramp as the legend instead of shades of one colour.
- On the Flood layer, depth increases away from the flood edge instead of being simply wet or dry.

### Known issues
- The translucent water on the Flood layer covers the buildings, so differences in depth are hard to see.

## [1.5.0] - 2026-12-17

### Added
- **City Loop monorail**: two trains ring the campus and stop at City South, Funpark, Fuji View and Lakeside.
- Pedestrians leave the city: they cross the outer road on green, climb to the platform, ride the train, visit the Fuji
  viewing deck, the funpark or the lake, and come home again. Some hike the greenbelt path instead.
- This changelog.

### Changed
- 54 pedestrians instead of 36, but only about 20–25 of them are in the city streets at a time.
- Cars follow a smooth curve through turns instead of sliding sideways into the new lane.

### Fixed
- Cars no longer drive through each other. A vehicle now reserves its way through a junction, follows a car ahead that is
  turning off another way, and starts on a lane of its own.
- Cars stop only for people who are really in their way through a turn, not for people standing beside them.
- A pedestrian held up in the road by a car now walks on after a few seconds instead of creeping one step at a time.

### Known issues
- A pedestrian and a car can still overlap briefly now and then. It happens much less often than in 1.4.1, but a single
  overlap can be deeper.

## [1.4.1] - 2026-12-17

### Changed
- Lab keywords match whole words (camelCase is split), so `rain` no longer matches `train`.
- `.claude/office-lab` accepts a lab's key, number, room name or creature name.
- "Reset to defaults" re-seats sessions. New default keywords for the Heat, Flood and Crowd labs.

### Fixed
- Moving into a subfolder no longer renames a session or drops its lab pin.

## [1.4.0] - 2026-12-17

### Added
- The roster, name tag and card show how long the last stretch of work took.
- Fuji viewing deck in the greenbelt, and a reshaped Mt Fuji.

### Fixed
- Sessions stay "working" while background tasks run, and context compaction no longer resets the status.

## [1.3.0] - 2026-12-08

### Changed
- New GIS and satellite logo, and two satellites orbiting above the digital twin.
