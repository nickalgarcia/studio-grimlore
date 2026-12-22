# Update files: the format

For whoever writes the file, usually Claude at the end of a planning chat. Nick loads it from the
campaign menu → **Update from Claude…**, sees every change as before → after, and ticks what to accept.
The reader is `src/lib/claude-update.ts`; keep this page and that file in step.

This repo is public. Don't commit real update files: they hold campaign secrets.

## Rules

- **Leave out what isn't changing.** A field that's missing or blank is never touched.
- `null` clears a field. Fields marked * can't be cleared.
- Always give `campaign.name`. A file that names no campaign, or another one, starts with nothing ticked.
- Pages are matched by exact name or alias, ignoring case. A name that matches nothing makes a new page,
  so spell names the way the app does. To change a page's spelling, edit it in the app. A page matched
  only by an alias starts unticked, in case it's someone else who goes by the same name, so use the
  page's own name.
- `aliases` are added to the ones already there, never removed. They fit `npcs`, `places`, `factions` and `threads`.
- Nothing can be deleted.
- `prep.scenes` and `prep.reminders` replace the whole list, so always send all of it.
- A scene keeps its art only if its `title` stays the same, so don't retitle scenes needlessly.
  Sending `scenes` also drops the prep's alternate opening.
- In `cast`, use full names: a name more than one person goes by is left out.
- Put spoilers in `secret`, `wants`, `knows` or `look`, which stay blurred until tapped. An NPC's
  `description` and everything about a place are visible to anyone who sees the screen.
- `houseRules` are shared by all of Nick's campaigns.

## Everything a file can hold

Only `format` and `version` are required, though without `campaign.name` nothing starts ticked.

```json
{
  "format": "previously-update",
  "version": 1,
  "note": "One or two sentences on what this update does. Shown above the preview.",
  "campaign": { "name": "Must match the open campaign, or nothing starts ticked", "description": "The premise every AI feature reads. Keep it under 2,000 characters." },
  "npcs": [{
    "name": "Mira Vale", "aliases": ["Mira"],
    "description": "*", "location": "", "faction": "The Lamplit",
    "status": "* Active | Inactive | Dead | Unknown", "importance": "* Key | Minor",
    "disposition": "Hostile | Unfriendly | Neutral | Friendly | Allied",
    "wants": "", "knows": "", "look": "", "secret": ""
  }],
  "places": [{ "name": "Harbor", "aliases": [], "description": "*" }],
  "factions": [{
    "name": "The Lamplit", "aliases": [], "description": "*", "leader": "", "homeBase": "",
    "disposition": "* same values as NPCs", "currentAgenda": "", "whatTheyKnow": ""
  }],
  "characters": [{
    "name": "Pip", "species": "", "class": "Rogue 3", "originCity": "", "backstory": "*",
    "developmentLog": "", "look": "", "maxHp": 24, "currentHp": 24, "armorClass": 14, "speed": 30,
    "passivePerception": 13, "passiveInvestigation": 11, "passiveInsight": 12
  }],
  "threads": [{
    "title": "Who lit the lamp", "aliases": [], "note": "", "status": "* live | seeded | cold",
    "whereItStands": "", "whatEachSideOffers": "", "secret": ""
  }],
  "houseRules": [{
    "title": "Brewing", "text": "* required for a new rule", "category": "* combat | magic | exploration | table",
    "replaces": "", "why": "", "sinceSession": 1, "pinned": true
  }],
  "prep": {
    "sessionTitle": "Night One",
    "reminders": ["Print the letters"],
    "scenes": [{
      "role": "open | pressure | turn | cliffhanger", "title": "The wake", "where": "The inn · Dusk",
      "beat": "What happens", "cast": ["Mira Vale", "Pip"],
      "constraint": "", "pressure": "", "wayOut": "", "secret": ""
    }]
  }
}
```

Numbers are whole numbers, not text. An NPC can name a faction created in the same file, and a scene can
cast a character created in the same file. **▶ Stage** on a Prep card carries `constraint`, `pressure`,
`wayOut` and `secret` to the Table. `where` is split at the `·` into place and time.
