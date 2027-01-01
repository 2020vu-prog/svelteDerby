# Organization

Create an organization that can own events and role assignments, or update an existing one.

- **Organization ID**: permanent, and part of every event's ID. Use letters, numbers, colons, dashes and underscores, such as `IL:CHI2`.
- **Name**: shown when selecting events. It can be changed later.

## Power User

A new organization needs a power user, who can then add events and other users. Enter the email address that person logs in with, and the name to display for them.

To change users later, open **Org Users** from the admin menu while one of the organization's events is selected.

## Defaults for New Events

New events start with these options. Changing them here does not affect existing events.

- **PA Channel**: the Zello channel for announcements, entered as `zello:channelName`. Leave it empty if there is none.
- **LowCarLane1**: puts the lower car number in lane 1 when a pending race is added.
- **Limit Pending 1 Race At a Time**: a car can only be in one pending race. When off, a car can be in several, but the same two cars can't be paired twice.
- **Required checks**: boxes staff must tick on the Add Blocks screen before a race can be added, such as "Wheel pins checked" or "Helmets on". Enter one per line, or leave it empty for none.
- **Days Until Archived**: how long after it is created an event stays open. It becomes read-only an hour before that. New organizations start at 14 days.

All but the number of days can be changed on each event.
