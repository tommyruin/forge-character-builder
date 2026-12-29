# Changelog

All notable changes to Forge Character Builder are recorded here. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the
project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [2.10.0] - 2026-12-29

### Added

- Choose Letter or A4 paper for character sheets.
- Keep a sheet's fields editable, to type in the PDF and tick its boxes during
  play.
- The Equipment tab offers all 14 sample poisons from the 2024 free rules,
  with the price and delivery type of each.
- Review a character, its copy name and bundled files before importing it. Confirm homebrew pack replacements explicitly.
- Inspect the file list and counts by rule type before installing or replacing a source.
- See which file supplies each conflicting rule, how many copies match and how many library entries an import replaces.
- See the next required Build section and open the checklist on a phone.
- Use a standard die, custom expression or recent roll in Play.
- Open the active character directly in Play with the #play link.

- Jump between numbered sheet pages and see the latest roll while scrolling on a phone.
- See remaining hit dice and spell slots in Play, plus tracked uses and optional section totals in Manage.

- Choose a rules version when creating a character and search saved characters.
- Browse the library by edition, with live counts for spells, items and feats.
- Assign the standard array or roll 3d6 as well as 4d6, with score swaps and totals.
- Print companion pages for all eight 2014 mounts and the seven available 2024 mounts on the full sheet.
- Inventory search includes original names, storage and notes. Totals include stack quantities.
- Adjust ability scores with buttons that respect the point-buy budget.
- Shillelagh can be added to the attack table from the Manage tab's
  suggestions: a club or quarterstaff attack with the spellcasting ability
  and the spell's die (d8, or d8 to 2d6 by level in the 2024 rules).
- The Senses box lists senses a feature grants in its text, such as
  "Devil's Sight 120 ft. (check features)" or a trait's tremorsense.
- Spells a feature lets the character cast at will without a slot, such as
  Armor of Shadows' Mage Armor, are marked "At will, no slot".
- Play offers "At will (no slot)" for those spells, which spends no slot
  and no use.
- A Play tab for using the character at the table: roll attacks, damage,
  saves, checks, skills and initiative, with advantage and disadvantage, and
  keep a roll log.
- Play tracks hit points, temporary hit points, spell slots, hit dice,
  conditions, exhaustion, death saves and concentration, and takes short and
  long rests.
- Using something in Play is one step with Undo: a healing potion rolls its
  dice, restores the hit points and leaves the inventory; a spell spends its
  slot and rolls higher when cast with a higher one; a feature spends a use.
- Play follows how spells work at the table: a spell that lasts is cast once
  and then rolled freely, a higher slot adds its dice, darts or rays, a save
  that halves shows the halved amount, rituals and slotless casts spend no
  slot, spell points can be spent, and a mark such as Hex adds its dice to
  weapon damage. Damage while concentrating asks for a Constitution save.
- A self-hosted builder can offer content from its own server: a
  `server-content/catalog.json` beside the builder adds a "From this server"
  choice to the import controls, where each entry installs (and later
  updates) as an ordinary web source. An entry lists its files, or one ZIP,
  and installing reads them from the server itself, never from addresses
  written inside index files. `scripts/make-server-catalog.mjs` writes the
  catalogue for a folder, one entry per content folder; see `docs/content.md`. The build ships
  an empty catalogue, so nothing changes until an operator replaces it. Web
  imports now also accept plain HTTP from the builder's own address; every
  other location still needs HTTPS.
- "Storage & sync" has a "Backup on this device" section, shown with or
  without Google Drive: download every character, homebrew draft and setting
  (and, by default, imported content) as one `.zip`, and restore it on any
  device. Restoring only adds characters, homebrew and content: nothing on
  the device is deleted, a different character with a name already in use
  comes in under a new name, and the backup's settings replace the current
  ones. The format is in `docs/contract.md` ("Library backup").

- 2024 characters can choose every standard and rare language, the Blessed
  Warrior and Druidic Warrior fighting styles, and musket and pistol
  proficiencies.
- 2024 characters can find, equip and attune the magic items of the free rules.
  Their bonuses, extra damage, resistances and senses reach the character and
  the printed sheet.
- The 2024 familiars show their traits and actions. Find Steed, Summon Dragon,
  Giant Insect, Animate Objects and Phantom Steed show their stat blocks.
- The result of an import lists what is wrong with the files first, grouped,
  and counts the built-in entries it replaced in one line.
- The content build and `npm run audit:books` stop at the wording of a book that
  neither System Reference Document has.

### Changed

- The built-in rules text is that of the System Reference Documents throughout.
  What only the books have comes with imported content: their wording and name
  lists, the Underdark as favored terrain and land circle, the pteranodon
  companion and seven of the ranger's humanoid enemies. A character that has one
  of these keeps it, and shows it again once the content is imported.
- Randomize has a longer list of names for species that bring none.
- Browse species, classes and backgrounds with themed emblems. Imported variants share artwork with the most specific matching family. Choices without a clear match use the category symbol. Long lists and phone screens use compact rows.
- Search by name, detail or source. When every visible option comes from one book, its name appears once above the choices.
- Character cards show an initial until you add a portrait.
- Homebrew opens with the actions available before choosing a pack. The editor and its save status appear once a pack is open.

- Active selections, list rows and editable fields are easier to distinguish.
  Build groups multiple creation actions under Add and tracks required choices.
- Equipment and spell choices show live counts and fold extra filters away.
  Equipment search covers every page and retains its place across Inventory visits.
  On phones the base weapon or armor picker opens in a dialog.
- Compare draft scores across entry methods in Build. An exact standard array
  reopens with swap controls, including when originally entered by hand.
- API: `ContentElementsQueryDto` declares every field the engine reads (type,
  source, search, paging, ruleset and the equipment scope) and no longer
  accepts other keys; the request on the wire is unchanged. `skip`/`take` are
  the paging fields; `offset`/`limit` remain as aliases.
- A spell's attack row also quotes dice its description adds to the damage,
  such as Sorcerous Burst's extra d8s and their limit.
- The theme menu marks the chosen theme with a plain tick.
- Icons are one hand-drawn set, panels and buttons are flat, and labels use
  sentence case throughout.
- An empty character list, homebrew editor or spell list shows a room on a
  dungeon map that says what to do first. A host shell can colour it with the
  optional `--dmf-ink-*` tokens; see `docs/host-shell.md`.
- A host shell directory now also supplies `theme.js`, a JSX-free module
  exporting `AVAILABLE_THEMES` and `DEFAULT_THEME`. The build writes its list
  into the page's pre-boot theme script (which no longer hard-codes dark,
  light and retro) and uses its default for `VITE_FCB_DEFAULT_THEME`; a shell
  without it fails the build.
- The top bar's theme and Tools menus read optional host tokens for their
  border, radius, item height, font, focus ring and checked text, so a host
  shell's menus can match its own site; the theme menu's "Reduce effects"
  switch is a smaller pill.
- The 2024 Hybrid character page gives more room to Species Traits,
  Features and Weapons: the ability, saving throw and skill columns are
  narrower, and the ATK / DC column is wider. Saving Throw Notes sits just
  under Charisma with room to write, and Exhaustion's marks share its
  label's line.
- Spell attack rows read "+6 vs AC", like weapons, without the ability.
- The client is type-checked against the engine contract
  (`npm run client:type-check`, run in CI), so a misspelt or forgotten
  query field fails the build.
- The sheet no longer ends the features text with a Resources list by
  default: each tracker's uses close the text of the feature that spends
  them, and a pool several features share closes the first of them.
- Sheet settings choose where resources print with two separate switches:
  "Show uses next to each feature" and "Print a Resources box". The box is
  its own section under Features on every layout and lists every tracker,
  including an item's and those kept by hand. `generateSheet` takes an
  optional `resourceTrackersList`; `resourceTrackersInline: false` prints the
  box without the uses next to features.
- Printed sheets always start fresh: every use prints open, whatever the
  character has spent, and a pool of more than six prints as a blank count
  with its most ("Sorcery Points ____ / 8"), to fill in at the table. The
  Resources tab keeps what has been spent. The "Print resource trackers
  empty" switch is gone, and `generateSheet`'s `resourceTrackersEmpty` is
  deprecated and ignored.
- The 2024 and Hybrid character pages run to the foot of the page, which
  gives Features more room, and Hybrid's Senses have a second line. On
  Hybrid, Features lines up with Skills.
- Features too long for the character page even at its smallest size
  break between whole features, at 7pt or larger, and the rest continues;
  only a very long feature is still cut. When the Resources box alone would
  push Features onto a continuation page, its trackers print as the last
  line of Features instead.
- On Hybrid, Features lines up with Skills whenever that costs Features no
  room, not only when the two were nearly level.
- Exhaustion prints as numbered squares, 1 to 5 and a skull, on every layout,
  so it reads differently from the circles of usable resources.
- The character page's attack table prints ranges in a short form so they
  fit the Range cell: "60 feet" is "60 ft", "20/60 feet" is "20/60 ft",
  "150/600; Arrow" is "150/600" and "Self (10-foot Emanation)" is
  "Self (10 ft)". The attacks list and the spell cards keep the range as
  written.

### Fixed

- Switching rules keeps eligible skills, subclasses and spells from the
  first class and lists choices you need to make again.
- Taking a level back clears choices that now require a higher level and
  keeps proficiencies another class still grants.
- You can take back a spellcaster's first multiclass level after reopening
  the character, including older saves missing the shared spell slots.
- Homebrew classes can start without first-level features and use their
  class hit die for average hit points when multiclassing.
- A multiclass character keeps every class when it switches between the 2014
  and 2024 rules: each one moves with its levels, hit points, features and the
  choices the other rules also have. A class the other rules do not have stays
  as it is, and the list of changes says so.
- A multiclass character that lost a class to an earlier rules switch gets it
  back on opening, or is told which class the library does not have.
- Taking a level back works right after a rules switch.
- With the 2024 rules, a second class started before character level 4 offers
  Ability Score Improvement and the other general feats at its level 4.
- A saved character gains what its features, subclass and feats have come to
  grant when it is opened, such as proficiency with weapons added since. The
  file changes only once the character does.
- Take back every level of a reopened character, also when the subclass was
  chosen after the levels or comes from the other rules version.
- A multiclass character gets a subclass's features and spells at the levels of
  that class, whatever order the choices are made in. A saved character loses
  the ones that came too early at its next change.
- An option that asks for a level, such as a 2014 invocation, counts the levels
  in its own class.
- Spell scrolls use the spell, book, rules and price of the character's
  edition, including scrolls saved earlier.
- Where several imported books print a spell, its saved scroll shows the newest
  printing, and a playtest version only when no book has the spell.
- The 2014 Hammer of Thunderbolts adds 4 to Strength set by a belt or
  gauntlets, and the hammer of either edition stops at 30.
- The 2014 Armor of Vulnerability asks which damage type it resists, and
  unarmed strikes in Demon Armor deal slashing damage.
- The sheet's resistances and immunities include the lasting ones that species
  traits, class features and items give in their text alone, such as Fey
  Ancestry, Purity of Body and the Ring of Free Action.
- Fiendish Resilience asks which damage type you resist.
- A homebrew copy of a book entry holds everything the original gives, so a
  copy with an id of its own loses nothing.
- Imported magic weapons roll the extra damage their text gives on every hit.
- Play rolls the right dice for spells that grow every two slot levels, such as
  Flame Blade and Spiritual Weapon.
- A 2014 ranger who favors humanoids chooses two kinds at levels 1, 6 and 14. A
  saved character gets the choices when it is next opened.
- An item keeps its attunement, and its attunement slot, when it is taken off or
  another takes its place. Its magic works again once it is back in use.
- Magic armor and shields that are worn but not attuned protect like ordinary
  ones and count as worn. Only their magic waits for attunement.
- Unarmored Defense stops where its text says: in armor, and for a monk also
  behind a shield.
- A character package that cannot be opened leaves the library and the homebrew
  drafts as they were, and says so.
- A calculated attack counts everything that raises its ability, such as
  species, feats and items. The editor shows the total the sheet will have.
- A weapon or unarmed strike whose ability is set back to automatic follows the
  character again.
- A new unarmed strike keeps the name, range and description it is given.
- An attack can be edited while its weapon or spell is missing from the library.
- Choices that ask for a ritual spell, or for a creature's type, size or
  challenge, offer everything that fits: Pact of the Tome, Book of Ancient
  Secrets, Pact of the Chain and Find Familiar, and Ritual Caster and Ranger's
  Companion from imported content.
- Unearthed Arcana subclasses such as the Knight, Sharpshooter, Monster Hunter,
  Protection Domain and Oath of Treachery give their features. A character that
  has one gains them when it is next opened.
- Characters keep their "Additional ..." items and thieves' tools expertise
  after content is imported.
- The Mariner fighting style adds its Armor Class and speeds.
- Spells picked for the Arcana Domain are always prepared.
- About a hundred spells roll their damage, half damage, healing and
  higher-slot dice in Play, including Meteor Swarm, Regenerate and Prayer of
  Healing. Homemade spells can deal half damage on a successful save.
- More features track their uses, such as those that come back after a short or
  long rest.
- Quipper, seahorse and reef shark companions have their swimming speed.
- A homebrew pack that changes a book's entry loads without an error message.
- A homebrew feature that depends on a switch still follows it after a reload.
- Printed sheets keep every page for characters saved with older item ids.
- The 2014 Frost Brand, Sun Blade, Luck Blade, Dwarven Thrower, Demon Armor, Rod
  of Alertness and Staffs of Fire and Frost give every lasting benefit in their
  text.
- Adamantine and Mithral Armor offer every armor they can be made from, so they
  can be worn.
- A Foundry export lists the extra damage of a magic weapon with its own type.
- The arrow of a dropdown stays inside its box.
- Spelling mistakes in the built-in rules text are corrected.
- The 2024 Criminal's first equipment choice holds 16 GP, and the giant wasp
  companion has no swimming speed.
- A character that uses content this library does not have says which choices and
  items need it, until the content is imported, something else is picked or the
  list is dismissed for good. The choice itself still asks for another pick and
  does not count as made.
- The findings of an import show on every visit, not only on the first.
- The chosen theme stays when the builder opens in another tab.
- Tap the (i) beside a sheet page, colour or typeface to read what it changes.
- Returning to Characters immediately after editing now shows the latest autosaved details on the card.

- Build counts every required slot, keeps uncommitted ability scores across tabs and ignores late option lists.
- Reading or choosing an option keeps the desktop checklist and next action in the side panel. Opening a language slot preserves the surrounding card and header.
- Navigation tabs fill the bar. Source groups, optional rules, features and equipment use simpler lists with fewer inset borders.
- Switching between 3d6 and 4d6 keeps each set of rolls and assignments.
- Creating a character with a deleted name starts with fresh Play data.
- Rules and Play shortcuts work in an open builder. Long filenames wrap on phones and unchanged sources keep their cached files.
- Recasting keeps concentration visible. Undo respects later changes to hit points and resources.
- Characters without a hit point maximum no longer show death saves.
- Keyboard users can move between dialog actions without tabbing into the underlying page.

- Applying a name or appearance suggestion saves only the previewed fields. Other edits stay available when switching tabs.
- Resting in Manage also updates Play. The workspace shows current HP and roll buttons account for exhaustion.
- Sheet controls stay clear of the page. Zooming and regenerating keep the reader's place.

- Creating a character protects an existing character of the same name.
- A pending autosave cannot recreate a character after deletion.
- Exact names appear before generated adjustment records in library searches.

- A Cleric's or Druid's prepared spells are kept when any other choice
  changes; they were cleared.
- A spell a 2024 feat or species already covers shows "Prepared through
  Magic Initiate" in place of its Prepare switch.
- Edits are saved when the page is hidden or closed, so reloading straight
  after a change no longer loses it. The character list shows a change at
  once, including one made through a custom entry.
- Undo always steps back over the last edit; while the builder was busy (for
  example drawing the sheet preview) it could restore the edited character.
- "Keep this source" in the duplicate review removes the other copies; it
  removed nothing but reported them removed. When another tab or a Drive
  sync has already removed them, it says so.
- The content library's result panel shows the latest action's result. Keep,
  Keep all and Use existing copy no longer leave an earlier import's result,
  and its warnings, in front of their own note.
- The Characters list re-reads characters each time it is shown, so a new
  character, or an edited one's level, class and portrait, appears without a
  reload.
- Undo no longer removes the portrait. Setting or removing the character's
  portrait, done on the Characters list, is not an undo step, and Undo keeps
  the current portrait.
- Undo keeps one copy of a portrait that its steps share, so a character
  with a large portrait no longer holds up to 50 copies in memory.
- The Magic tab offers Remove only on the caster row that holds a DM-granted
  spell, not on every caster that knows the same spell, and removing a grant
  never removes a feature's entry for that spell. A granted spell's attack
  uses the bonus of the caster that holds it.
- The 2024 Potion of Healing and Spell Scrolls count as magic items on the
  sheet, as their own text says.
- The system's reduced-motion setting and "Reduce effects" stop every
  animation in the builder, not only a listed few.
- The feat and spell pickers no longer show results from an earlier search
  that answered late.
- Removing some of a weapon stack keeps its attack row, and stowing an
  equipped weapon onto a matching stack no longer leaves an attack row
  behind.
- Gear whose rules start with a capital ("As a Bonus Action") counts as
  useful gear: the Hooded Lantern, Tinderbox and Potion of Healing.
- Lucky, Violent Attraction, Patient Defense, Step of the Wind and Bardic
  Inspiration (2024) print as one paragraph per level.
- Saving Throw Notes reads an advantage listed after other benefits in the
  same sentence, such as Path of the Seeker's.
- Opening or importing a character shows its progress and any load error
  instead of a fixed "Preparing character data" message.
- The inventory page's lb column shows each row's total weight, so 20 arrows
  print "1" instead of "1/20" cut short onto an extra page.
- Riding animals and vehicles you own print in Mounts & Vehicles, not among
  adventuring gear.
- The species box names the lineage: "Elf (Wood Elf)", "Tiefling (Infernal
  Legacy)".
- A species spell is labelled with the trait that grants it, "[Elven Lineage
  (Wood Elf)]" or "[Fiendish Legacy (Infernal)]", instead of its ability
  ("[Wisdom]"), on the sheet and in the Magic tab.
- A spell a 2024 feat or species already lets the character cast with their
  slots, such as Magic Initiate's, can't be prepared a second time; the
  Magic tab shows where it is known from, and the spell browser marks it
  Known.
- A weapon attack's custom attack bonus and damage are kept when saved
  instead of returning to the calculated values.
- A Bedroll, Blanket or cold-weather clothing no longer counts as useful
  gear, so its description stays out of the inventory notes.
- A Range or ATK / DC cell cut short on the character page keeps its
  ellipsis and never adds a "Character (continued)" page. An attack row's
  weapon or damage cut short no longer adds one either when a spell's card
  in the export prints it; a weapon row, or a spell without its card, still
  prints those two in full on the continuation page.
- Saving Throw Notes lists what the character has Advantage on, read from
  its printed features and traits ("Adv: Charmed, Frightened, Concentration").
  The box was always blank.
- Innate Sorcery's last sentence runs on from the one before it instead of
  printing as a separate indented paragraph, as do Rage of the Gods' and
  Telekinetic Bulwark's.
- Sorcery Points, Focus Points and Ki are tracked: in the Resources tab, the
  Resources box and beside Font of Magic, Monk's Focus and Ki. Dice pools
  such as Combat Superiority's and Psionic Power's are tracked too.
- A feature whose uses change at a higher level (Bardic Inspiration at 5,
  Warding Flare at 6, Action Surge at 17, Wild Shape at 20) prints the uses
  for the character's level.
- A tracker whose label names its unit no longer repeats it: "Sorcery
  Points ____ / 8", not "Sorcery Points ____ / 8 points".
- On the standard 2014 and 2024 character pages, the features box printed a
  subclass's features before the class's own (an Aberrant Sorcerer's
  Telepathic Speech before Spellcasting), pushing the class features onto
  the continuation page. It now lists class features, then subclass
  features, then feats, as the split layouts do.
- The 2024 Ability Score Improvement feat choices (Sorcerer level 4 and
  the like) offered only Origin feats.
- The speed box on the 2024 and Hybrid pages kept its swim line and the
  walking speed too close to the border and divider.
- Attack notes that don't fit now continue on the features' continuation
  page when there is room, instead of always taking a page of their own.
- On the 2014 page, long species traits shrink to fit like Features
  before they continue on another page.
- The companion page prints a primal companion's AC and hit dice as
  numbers (8d8 for a level 8 Ranger) instead of cut-off rules text, and
  leaves current hit points blank to fill in.
- The 2024 riding and draught animals in Mounts & Vehicles have their
  stat blocks as descriptions; they were blank.
- The Type, Rarity, Proficiency and maximum price filters in the equipment
  browser narrow the list again.
- Spell filters no longer stay on out of sight: a new spell choice starts
  unfiltered, and a filter you have set keeps its control so you can clear it.
- Land vehicles, feed and other Mounts & Vehicles items without a
  description show their type, cost and weight instead of an empty panel.
- On the 2014 and Hybrid pages, a skill's ability (such as "(Cha)" after
  Intimidation) no longer runs into the skill name in the Spectral font.
- Companions start from their own stat block. A Primal Companion's or Steel
  Defender's proficiency bonus is its owner's (+3 at level 8), and the skill
  and save proficiencies built on it follow. A companion's initiative uses
  its own Dexterity (Beast of the Land +2, not +0).
- The Eberron Homunculus Servant uses its creator's proficiency bonus
  instead of that bonus plus 2, and the UA Ancient and Primeval Companions
  use their owner's bonus instead of a flat +2.
- The companion page fills its Senses, Skills & Defences box; it was always
  empty. Text that doesn't fit continues on a later page.
- Companion senses show passive Perception from the companion's statistics,
  so a Ranger 8's Beast of the Land reads 15, not the stat block's 12.

## [2.9.0] - 2026-11-11

### Added

- The item browser has a Sort by control: by name, or by source and then name.
- A source linked from GitHub shows "Update available" when its repository has
  changed, and Refresh pulls the new version.
- The theme menu has a Reduce effects switch. It stops the animated background
  and other motion, and the setting is shared with the rest of DM Forge.
- Limited uses print as circles at the end of their feature on the sheet, for
  example "[Uses: ○ ○]". Shared pools stay in the Resources list, and Sheet
  settings can turn this off.

### Changed

- Spell slot circles on the sheet sit in a white box with a thick border beside
  the spell level, so pencil and e-ink marks show when printed.
- Content lists are in name order instead of the order files were loaded.

### Fixed

- A homebrew list choice is a required pick again unless "The player may leave
  it unpicked" is ticked.
- The Artificer's Replicate Magic Item infusion offers its Dungeon Master's
  Guide items in 2024 mode.
- Google Drive sync works again for libraries with homebrew collections, and
  the collections arrive on your other devices.

## [2.8.0] - 2026-10-28

### Added

- Each resource on the Resources page has a Track switch. A resource you
  don't track moves to "Not tracked", stays off the sheet and out of rests,
  and keeps its count for when you track it again. The choice is saved with
  the character.
- Manage > Additional features says which categories make an uploaded Item
  or Magic Item show there, and points to Custom feature for a feature made
  without XML. The Homebrew Editor's raw-type step shows the same list for
  an Item or Magic Item.
- Uploads and Pack health warn about a Magic Item that says it is a weapon or
  armour but has no base weapon or armour, so it can't be wielded or worn.
  Pack health opens the element to fix it.
- The upload screen can convert a pack's Background Feature that nothing
  attaches into a feature, as Pack health already could.

### Changed

- Resource trackers print as circles on the sheet, filled for each use spent
  on the Resources page (or a count left past six), drawn like the death
  saves. Sheet settings can turn the Resources line off, or print it empty to
  fill in at the table.
- Death saves and the exhaustion track are circles on every sheet set; the
  2014 sheet's were rounded squares.
- The Homebrew Editor no longer offers Background Feature as a new element or
  grant type, since one can only reach a character through a background.
  Existing ones still load and edit, and typing the type as raw XML warns
  first.
- The New element card for a new kind of weapon is "Weapon type"; magic
  weapons stay under "Magic weapon or armor".
- Warnings and errors (the boot screen's error and warning text, a stale
  sheet preview, a homebrew error dot) use the warning colour instead of the
  gold used for selected states.
- `setItemStorage` refuses a container the character doesn't have, and
  `equipItem` refuses a location the item can't use (a ring or shield in the
  main hand, a non-versatile weapon in both hands). Saved characters load
  as before.

### Fixed

- A level 1 character can start a second class: "Start a new multiclass…" is
  available as soon as the first class's ability-score prerequisite is met,
  instead of only from level 2, so a 1/1 character can be built.
- Personality trait, ideal, bond and flaw picks are optional again, so the
  Background section's dot clears once the required picks are made.
- A supernatural gift added in Manage > Additional features tracks its
  limited uses on Resources and the printed sheet.
- A stowed item prints once on the equipment page, with its container's
  cargo, instead of in the gear table as well. Containers past the first two
  print in the character's order, and an empty one is named too.
- A weapon or armour that grants a bundle with its own grants or choices
  applies them while it is in use, and is named as their source.
- The tool proficiency umbrellas (artisan's tools, musical instruments,
  gaming sets) no longer carry grants that could never resolve. No
  character changes.

## [2.7.0] - 2026-10-26

### Added

- A host shell can supply `links.tools`, its own navigation: the top bar shows
  a "Tools" button that opens the entries, with separate apps after a divider
  and marked ↗, and the builder itself shown as the current page. A host can
  also supply `links.makeToken`, which adds "Make a token" to each character's
  Export menu. Hosts without them look as before.

### Changed

- The top bar takes the host's header height and background, and centres the
  brand like the host's own header. The section tabs are 14 px sentence-case
  tiles; the active one is a gold tile rather than an underline.
- The theme control names the theme in use ("Theme: Retro") and opens a menu
  of the themes, instead of naming the next one.
- The support link is a quiet icon with no outline or glow, named by its
  title.
- Drive sync and autosave show their state with a badge glyph (a tick, slash,
  "!" or spinner) as well as colour. Autosave off and unsaved changes use the
  warning colour, so they no longer look selected.
- On the characters page, "Create & Open" and "Open" are flat primary
  buttons, other buttons are outlined, and all use the 8 px control radius
  with no glow. Page headings are 28 px in sentence case on every theme, and
  the footer text is 12 px.

## [2.6.2] - 2026-10-21

### Fixed

- The inventory menu item has one style rule, and the engine worker's size
  budget allows for the custom-content engine.

## [2.6.1] - 2026-10-21

### Fixed

- The two engine tests that digest the whole content library allow the same
  time as the snapshot tests, so the coverage run in CI no longer times out.

## [2.6.0] - 2026-10-21

### Added

- A pack's features and items are tracked on the Resources page: each limited
  use keeps its own name, unit, shared pool and switch link, and an item's
  charges count while it is carried, the same as an entry made on the
  character.
- You can edit an entry made on the open character from the Homebrew page, in
  the same form as on Build, Equipment or Magic. The character's page picks up
  the change.
- An entry from a character, or an element from a pack, can be added to any
  pack or to a new pack (a name and an author). It keeps its id, and the
  elements it refers to (an item's granted feature, a subclass's class) are
  listed to bring along or leave out.
- Share pack saves a pack as one XML file. Other tools load its elements as
  they are; the builder also finds the pack inside it, so Homebrew > Import
  pack, or Content > Manage files, opens it as an editable pack with the same
  ids. Adding a newer copy of a pack you already have updates it in place after
  a confirm that names what is added and removed, and characters that use it
  reload.
- A `.dnd5e-pkg` carries the packs the character uses, drafts included, and
  opening it on another device restores them as editable packs. Packages from
  earlier versions still open.
- Pack health has Find a source for a grant or addition whose target is not in
  the library: it opens Content > Manage files and names the id to import.
- Starting an element as XML, and opening Manage files, sit under More pack
  tools in the Homebrew editor; Import pack and Download XML are in the pack
  bar. Any element, including a change to a book element, can still be edited
  as XML.

- Text a box can't hold continues on a plain "(continued)" page under the box's
  own name, re-wrapped at full width, instead of on a reprint of the character
  page. Background, companion and equipment boxes continue the same way.
- An "All item cards" button in Sheet options.
- The engine supports custom features made on a character: boons, curses,
  feats, species traits and class features with ability, save, skill, armor
  class, speed and attack bonuses, spells, proficiencies, languages, player
  choices and sheet text. They are stored in the character file, travel with
  exports and packages, and can be edited, removed or copied into a homebrew
  collection with the same id.
- Any feature can be granted to a character, not only feats and ability score
  improvements, and the grants list says which entries are custom.
- A change to a custom choice's name, level or count can be checked first: the
  engine says which picks would be lost.
- Build has a [+] Custom button in every section. It opens a form where you name
  a feature, say where it shows (Species, Class, Feats or Other), write its text
  and add effects: ability scores, bonuses, spells, proficiencies, languages,
  player picks, limited uses and "only while active". The entry is listed with a
  Custom badge and Edit and Remove buttons, and the form can also copy it to My
  homebrew. Saving an edit warns first if it would clear picks already made.

- You can make your own items: a magic weapon on a real base (with a bonus,
  extra damage dice, a different attack ability, die, range or properties), a
  magic armor or shield, a worn item, or a simple item. A weapon's attack row shows
  its extra damage ("1d8+3 slashing + 1d6 cold"). While worn or wielded (and
  attuned, if it asks) an item can add bonuses and grant resistances, spells and
  features; take it off or end the attunement and they go. Custom items are
  stored in the character file, travel with exports, and can be edited,
  removed or copied into a homebrew collection.
- Any item in the inventory can be renamed and given notes. The new name shows
  in the inventory, the attack row, the equipment list, the item cards and the
  armor box on the sheet, with the item's own name beside it on the equipment
  list; the item keeps its rules.
- Equipment has a Custom item button in the catalog and a quick Add custom gear
  line in the inventory; custom items carry a Custom badge, and Edit, Rename and
  Notes buttons.
- A spell a feature or item gave you is listed under that feature in the Magic
  tab's Source column, with a Custom badge when you made it.
- You can make your own spells. Magic's Add a spell says "X isn't in your
  library. Create it?" when a search finds nothing, and opens a form for the
  spell's level, school, casting time, range, duration, components, text, class
  lists, and what it rolls: a ranged or melee spell attack or a saving throw
  (with half damage on a success), damage dice and types, healing, and growth by
  character level or by slot. The spell's attack bonus, save DC and damage come
  from those fields, so they never depend on how its text is worded, and the
  form shows the attack row for the caster you pick. A custom spell is stored in
  the character file, is known to the caster you chose (or appears among its
  class lists' pickers when you tick a class), can be edited and deleted from
  Magic, and can be copied into a homebrew collection with the same id.
- Any spell can be given your own name and a note on one character. The Magic
  tab leads with the name and keeps the real one beside it; the sheet's spell
  list prints the name, the spell cards print it with the real name in
  parentheses and close with the note, and the spell's attack row says "Moonlit
  Ward (Barkskin)". The spell keeps its rules.
- A spell that a homebrew pack grants but never defines is listed on the Magic
  tab, and on Content warnings, with Create spell. Making the spell under the
  missing id resolves the grant; from Content warnings it is written into the
  pack that granted it.

- Manage has a Resources page. It lists every limited use the character has:
  book features that state a count and a rest (Rage, Bardic Inspiration, Wild
  Shape, Second Wind), custom features and items, the free cast of a spell a
  custom feature grants, and trackers you add by hand (a minutes budget on a
  pair of boots). A few uses are pips to tap; many are a counter with - and +.
  Short rest and Long rest buttons refill what recharges on them, and a long
  rest also refills Dawn and Day trackers. Spent counts are saved in the
  character file and undoable.
- Custom features and items can carry real limited uses: a number or a value that
  follows the character (proficiency bonus, an ability modifier with a minimum,
  a level), counted in uses, charges, minutes or points, recharging on a short
  rest, long rest, dawn, day, never or a dice roll. Several features can share
  one pool, and an item's charges are tracked while you carry it. The sheet's
  usage line is written from them, and the sheet closes its features text with
  a Resources line of boxes to tick off.
- "Only while active" is a real switch. Custom bonuses gated by one apply only
  while it is on, from a Switches row on the Resources page; turning one on can
  spend a use of a linked tracker. The form suggests the switches your other
  entries already use.
- Custom features can have scale values: a die or a count that grows by level
  (1d6 at level 1, 2d6 at level 5). A bonus or a limited use can follow a
  count, and the sheet text prints either with {{scale:name}}.

- Homebrew collections are now packs. A pack has a name, text, abbreviation,
  author, release date, playtest flag and rules version, and the packs list
  includes the open character's own pack beside My homebrew and your other
  packs. Packs saved before this open as they were, with nothing lost.
- New element is a template picker: boon or blessing, curse or injury,
  transformation, feature, feat, spell, weapon, armor or shield, magic weapon
  or armor, wondrous or worn item, gear, language, proficiency, sense or damage
  type, deity, optional rule, alignment and weapon property. Advanced covers
  changing a book element, adding to one, reflavouring one, and a custom type
  written as XML.
- A pack can hold a class, a subclass, a species, a subspecies, a background and
  a companion, each with a form. A class has a hit die, a level table (features,
  player picks and value columns such as a die that grows, by level), starting
  proficiencies with a "choose N skills from these" pick, ability score
  improvement levels, a subclass pick, a multiclass entry with requirements, and
  spellcasting: ability, prepared, known or spellbook, Full, Half, Third, Pact or
  a custom slot table, the prepared formula and cantrips and spells known by
  level. A subclass joins a class of the pack or of the library and can prepare
  spells from a class level, add spells to the class list or cast on its own. A
  species sets size, speeds, senses, languages, ability increases, a subspecies
  pick, names, height and weight, and traits that arrive at a level; a subspecies
  or variant joins a species. A background lists its proficiencies, languages,
  equipment, its own feature, personality, ideal, bond and flaw lists, and for
  2024 an ability choice and origin feat. A companion has a full stat block with
  traits, actions and reactions; a feature's player pick can offer it.
- Changing a choice inside a class, species or background that characters have
  already picked under shows which picks would be cleared.
- A pack element is edited with the same blocks as a character's custom
  feature: ability scores, bonuses, grants (which can be tied to a switch),
  player picks, requirements, tags, sheet text, limited uses and scale values.
  Spells and items use their own forms. An element made with the earlier editor
  opens as its XML with a notice.
- Pack health lists grants to things that are not in your library, ids defined
  twice, Background Features nothing can attach, additions to elements that are
  not loaded and requirements the builder cannot read, each with the element
  that carries it. A missing spell can be created from the card, and an
  unattachable Background Feature can be converted to a feature.
- Editing a choice in a pack element that characters have picked under shows
  which picks would be cleared, and Update builder asks before clearing them.
- A pack can hold languages, proficiencies, senses, deities, optional rules,
  alignments, weapon properties, new base weapons and armor, additions to book
  elements and replacements of them.
- A grant in a custom feature can be gated on a switch, like a bonus.
- The custom feature form's "Only while active" switch covers spell and other
  grants, not only bonuses, and the plain-words summary names it.
- A value can be an ability modifier with a minimum ("Intelligence modifier,
  minimum 1"); a reference value takes an optional `min` in the draft.
- A choice among weapon proficiencies can be narrowed to melee, ranged,
  one-handed or two-handed weapons, a category or a property, from menus.
- The feature form asks for the action type (Bonus Action and so on) as soon as
  the feature has limited uses or a switch.
- A pack element that has not been updated into the builder yet can be picked
  for a grant, with a note that it waits for Update builder.
- Add a spell warns when the character already has the spell.

### Changed

- An item with no rules of its own is called a "Simple item" everywhere: the
  custom item choice, the Homebrew template and the quick add line above the
  inventory.

- Custom content reads the same everywhere. The terms are: Bonus to another
  stat, Uses per rest, Grows with level, Player choice, Spell and Other feature
  for a feature's effects, and Bonus to a stat, Damage resistance and Charges for
  an item's; Add feature, Add item, Add spell, Add tracker and Save changes for
  dialog buttons, Keep it to back out of a Delete or Remove; Custom feature,
  Custom item and Custom spell for the dialogs; Rename / notes with the fields
  Name, Notes and On the sheet; Short rest and Long rest; Copy to a pack for
  packs.
- The app says Species instead of Race: the Build section, Shows under, trait
  and requirement labels, the notices about removed choices and the randomize
  help.
- Manage coins is one slim row that shows what the character carries. It opens
  to five small amounts on one line (two on a phone) and an Apply button, and
  Enter in any amount applies too.
- Every show-more section in the custom-content and Homebrew screens (More
  options, More effects, Advanced, More pack tools) opens the same way, with
  one chevron; More effects sits in its own row below the common effects.
- The effect chips on a custom feature or item explain themselves in an (i) tip
  with an example, and the less common ones sit behind More effects.
- A custom item's resistance is a damage-type picker with Resistance, Immunity
  and Vulnerability; the base weapon or armor is a search grouped by book.
- Ability maximums read "Raise the maximum of <ability>", and a limit starts at
  20.
- Dialogs keep their Add and Save buttons in view while the form scrolls.
- Adding or saving a custom feature, item, spell or tracker confirms with a
  toast, and so does Share pack and copying to a pack.
- The Homebrew pack bar keeps its buttons on one line and wraps as a row; the
  XML tools are a closed "More pack tools" section in the editor.
- Manage > Additional features has Custom feature, and Build's button says what
  it adds.
- The 2024 and Hybrid character pages are redesigned: one Armor Class box holds
  armor, AC sources, resistances and the Shield and Stealth ticks; ability
  blocks put the modifier in a circle with the score beside it; Encounter Notes
  is gone; Species Traits is shorter; Weapons has five rows and features get
  the rest. The compact top row is the default on these sheets.
- On the Hybrid page, Senses joins "Proficiencies, Training, Languages &
  Senses" and Conditions & Exhaustion moves to the bottom left.
- On the 2024 and Hybrid pages, Species Traits and the features box share
  their column: a short species gives its room to the features, and a long one
  (Aasimar, Hexblood) shrinks a little, then borrows space, before anything
  continues on another page.
- Senses such as Darkvision print once, with their range, in the senses
  field, and no longer appear among the class features.
- The 2014 page prints five attack rows and no Actions box. The compact top
  row stacks Proficiency Bonus and Initiative, and the readable body keeps the
  classic ability shields with larger numbers and roomier Armor Class and Hit
  Points boxes.
- Split feature boxes print one box with Class Features, Subclass Features and
  Feats headings.
- Sheet text never prints below 5.5pt: a value that doesn't fit ends in "…" and
  prints in full on a continuation page. Every text box starts its first line
  the same distance below its top.
- Prepared and known spells fill their circle on the spell pages, for casters
  that prepare spells and those that don't. Cantrips are never marked.
- Tool and gear notes in the inventory column say what the item does (ability,
  use, DC, save, damage) and leave out its weight.
- Familiar & Companion moves from Magic to Build, background personality picks
  sit in Background, and an open spell choice flags the Magic tab. Manage's
  sheet tab is called Sheet options.
- Levelling up several levels at once offers each new spell choice only spells
  of the level it was gained at. Swapping a spell still reaches your current
  level.

### Fixed

- A spell granted only while a switch is on no longer shows as available on
  Resources while the switch is off.
- Removing a custom feat asks first when it would clear picks, and says what it
  did.
- An empty spell grant asks "Choose a spell" on the spell field, and Add stays
  off until the form is complete.
- The stat pills stay grouped at the right at every width.
- Inventory cards are compact on a narrow screen: name, summary and one row of
  quantity, storage and equipped, with the sheet choices in a More menu.
- The custom feature, item and spell dialogs say what their Add button is
  waiting for.
- The base weapon and armor search works from the keyboard: the arrow keys move
  through every entry, Enter picks one and Escape closes the list. A carried
  item says plainly why its base stays.
- The (i) tips on effects are read out with their button, stay open while the
  pointer is on them, and close on a tap elsewhere or a scroll.
- Confirmation toasts are read out, can be dismissed and wait while the pointer
  rests on them; the Share pack message stays until it is dismissed.
- The inventory's More panel works with Tab and Escape and closes when the list
  scrolls. Rename / notes has its own icon, narrow cards keep full-size buttons,
  and an item that can't be equipped no longer shows an empty Equipped line.
- Dialog buttons stay on one line: a long pack name in a button is shortened
  instead of widening the dialog, and a field reached with Tab is never hidden
  behind the button row.
- A custom item's damage block is named for what it grants, such as Damage
  immunity.
- Pack health lists what keeps an element from loading (an unnamed choice, an
  empty filter) in plain words, instead of saying no problems were found, and
  Load into builder names the same problems.
- Narrow the list opens an empty filter builder instead of adding a blank "Has
  the tag" filter.
- Copy to a pack refuses an unfinished element and says which one and what it
  is missing.
- Validation messages read plainly everywhere: an empty grant says which thing
  to choose, and no message talks about elements or names a place in the draft.
- The New element dialog says what a template does in plain words, asks for a
  book entry to reflavour, and the spell and item templates are a step of the
  same dialog with Back on the left.
- Generated labels use the right article: "Find another feature", "an item".
- A switch named after its feature follows the feature's name until you type a
  switch name of your own, and renaming a switch renames the use it spends.
- The builder's own rules no longer show "Internal" as their source in searches,
  the Content library and the spell, feat, equipment and rule lists; the source
  filters call them Built in.
- The inventory description shows a renamed item under its own name, and a
  custom item's own text instead of "No description available".
- On a phone, an equipped item's card keeps its storage menu full width and
  shows where it is worn on its own line.

- Opening another feature in a class's table no longer keeps the first
  feature's "Only while active" switch.
- A rename made just before the Homebrew editor is left (another element, a
  closed tab, a page unload) is saved.
- An item's feature grant is named "Other feature" in its Kind menu, not "Feat".
- A new custom spell starts with no components ticked.
- A homebrew pack's languages, proficiencies, feats and ability score
  improvements now appear in Manage's Additional items; before, only the
  builder's own books had them.
- A rule gated on a level and an element is removed when the element is
  removed.
- A new base weapon and a new base armor no longer share an id with the magic
  item templates, so a magic item is no longer read as the wrong kind.
- Add a spell now adds the spell to the caster you pick. Before, every spell
  landed in Additional Spells whatever the dialog said; it now appears among
  that caster's spells, ready without preparing, and casts with that caster's
  attack bonus and save DC. The dialog offers your class casters.
- A spell name with an ampersand or a quote no longer breaks the saved character
  file, and prints as written on the spell cards.
- Fields in the custom feature form no longer show what you type in the bold
  capitals of their captions.
- The library search in the custom feature form shows results only after you
  type, as option rows with the source in muted text, and works with the arrow
  keys and Enter.
- The buttons in Build's section header sit together on the right.
- A spell added to a custom feature is cast with your spellcasting ability, and
  the form asks for one if you have none.
- Passive Perception on the sheet and in VTT exports includes features that
  raise the passive score.
- A multiclass caster lists each class's spells only up to that class's own
  spell level, prints the shared slots once and points the other classes to
  them. Feat spellcasting gets no slot circles, and a Druid 5 can't prepare
  4th-level spells.
- A Warlock's spell pages list lower-level spells as well as the pact level.
- 2014 Magic Initiate and other feat spellcasting use the ability the feat
  states and keep their free cast.
- Spell card details no longer drop words, usage notes in the spell list use
  the space beside a short name, and card text lays out in the chosen body
  font.
- A long card continues in a slot of its own instead of printing over a later
  card.
- A magic weapon or armor offers each edition's base item, such as both
  Shields for a Sentinel Shield, and keeps the one chosen. An attack matches
  its own item when two share a name.
- Gear, magic items and containers past the equipment tables' rows print in
  the notes column instead of being left off.
- Background feature text and Roll20 exports keep their paragraph and list
  breaks.
- Save and skill numbers sit centred between their lines, and 2024 range,
  speed and armor cells no longer clip.
- Companion Trait choices sit with their companion.
- Stat values written as +2 work, a fraction rounds down, and a stat's maximum
  caps the value it refers to.
- Homebrew armor and shields set Armor Class, with the right dexterity cap for
  light, medium and heavy armor.
- A homebrew weapon adds your proficiency bonus when you are proficient with
  its category, and can be versatile.
- A homebrew magic weapon or armor can be laid over a base weapon or armor and
  equipped to a hand or the body.
- A weapon or armor that offers a choice or grants a sense or spell applies it
  while equipped (and attuned, when required).
- A ring or charm that grants a feat, language, proficiency, spell or ability
  score increase can be added and worn like any other item.
- A homebrew feat can require ability scores, levels or other elements, and
  pickers only offer it to characters who meet them.
- A homebrew feat can be tagged Origin, General, Fighting Style or Epic Boon so
  the matching picker offers it.
- A homebrew racial trait, feat or subclass feature written without sheet text
  prints its name and description on the character sheet.
- The Add ability score improvement dialog applies its grant.
- A grant or choice default that points at content you haven't loaded is listed
  under Content warnings with the feature that needs it.
- Saving a homebrew collection again replaces its stored file, its warnings
  show, and deleting it removes it; copies left by earlier saves are cleaned up.

## [2.5.0] - 2026-10-08

### Added

- A 2024 Hybrid character sheet: the 2024 page with 2014-style ability, save
  and skill columns and separate Class Features, Subclass Features and Feats
  boxes.
- Optional sheet layouts in Sheet settings: split feature boxes, a compact top
  row (AC, Hit Points, Hit Dice with Max and Spent, and Death Saves side by
  side, with a shield tick box) and a readable body with larger captions and
  more room for features. The 2014 readable layout prints six attack rows.
- Each inventory item has Card and Sheet notes buttons, with bulk "magic &
  useful only" and "none" actions. An optional setting prints magic items in
  full and short tool and gear notes in the inventory column.
- The equipment list shows price, type and rarity, bolds items you are
  proficient with, and filters by type, rarity, proficiency and maximum price.
- Martial Arts adds an Unarmed Strike to a monk's attacks, including when it
  comes from a DM grant.
- Initiative advantage from features and items such as Feral Instinct,
  Remarkable Athlete, Assassinate and a Sentinel Shield ticks the sheet's
  advantage circle and shows ADV in the app.

### Changed

- Spells from feats such as Magic Initiate print in the class spell list,
  labelled with the feat and any free casts.
- The sheet notes attacks per Attack action only when there is more than one.
- Helvetica and Alegreya Sans can be chosen for sheet titles.
- Hit Points, Armor Class, Initiative, Proficiency and Speed show as a compact
  row on phones.

### Fixed

- Class-level requirements are checked, so 2024 invocations such as Eldritch
  Spear and Agonizing Blast print their values and apply their rules.
- A feature that is replaced by another, such as the base Wild Shape for a
  Circle of the Moon druid, is no longer printed beside its replacement.
  Feature text follows the level in that class.
- The 2024 Shield and other mundane armor are added as themselves. A magic item
  that still needs its base item grants nothing until it has one.
- The attack editor won't add a second Unarmed Strike, and its tabs wrap on
  phones.
- Unpacked pack armor is worn and its shield held when those slots are free.
- Co-written official books are listed with the other official books in
  Sources. Turning a book off removes choices and spells from it and lists them.
- A 2024 Bard can swap an earlier spell for one of any level they can cast.
- Magic items without a listed price show "Not listed".
- A trait that raises Intelligence or Wisdom by 2 also raises its maximum by 2.

## [2.4.0] - 2026-09-25

### Added

- The inventory Qty column has minus and plus controls: a stack's amount
  changes in place, up to 999, and carried weight follows for stackable items.
- Adding an item that is already carried as an identical stackable stack grows
  that stack instead of adding a row. Items that are equipped, attuned,
  attunable, adorned or stowed keep their own rows.
- Part of a stack can be stowed: assigning a container on a multi-item stack
  asks how many units to move, and returning part of a stowed stack works the
  same way, joining an identical carried stack when one exists.

### Fixed

- Spell choices browse by school: a caster whose spell list is limited to
  certain schools lists its spells again, and its cantrip choices browse every
  school.
- Same-named choices that one feature authors with different filters no longer
  merge: a free pick beside school-restricted picks, picks of different spell
  levels, and options that differ between the 2014 and 2024 rules each keep
  their own list. Saved choices are kept; a choice whose rule can no longer be
  identified keeps its pick but offers nothing new.
- Goggles of Night grant 60 feet of darkvision, not 120, and add 60 feet to
  darkvision a character already has. Other features that grant darkvision the
  same way give their stated range as well.
- Statistics that several features set as a base value now take the highest
  one, and keep every other bonus to that statistic. A feature that grants 60
  feet of darkvision, or 30 more to darkvision already there, takes a dwarf's
  60 feet to 90; counts with a "minimum of 1" floor such as 2024 Sear Undead
  follow the ability modifier; and a DC that can come from either of two
  statistics no longer comes out 0.
- Walking and other movement speeds take the higher of the character's own
  speed and one a feature or item sets: the 2024 Wood Elf walks 35 feet, not
  65, and Boots of Striding and Springing give a dwarf 30 feet, not 55.
- The 2014 Bard's Bardic Inspiration die is d6/d8/d10/d12 by level instead of
  the sum of those dice, and a feature count that grows by level keeps growing
  instead of dropping back to 1.
- Ability scores rise above 20 in the shipped content: a level-20 barbarian's
  Primal Champion takes Strength 20 to 24 (maximum 25). The engine now works out
  the raised maximum itself instead of relying on an internal grant only the
  full corpus carries.
- A bonus that says "to a maximum of X" stops at its own X even when another
  feature allows a higher maximum, so two bonuses capped at different
  maximums each stop at their own. Raises that say "as does your maximum"
  still stack.
- The local `full` and `reviewed-test` content profiles load the engine's system
  elements again, so characters built against the corpus have their speed and
  item grants (such as Goggles of Night).
- Delete on a stack removes the whole record. It previously removed a single
  unit without saying so.
- Equipment's catalog and description panes scroll to the bottom again while a
  magic weapon's or armor's base is being chosen; the base picker no longer
  pushes them past the bottom of the window.
- The Equipment base picker appears only when a magic weapon or armor offers a
  base choice; single-base items add straight to the inventory.
- Content from disabled sources is hidden in the Equipment catalogue, Additional
  features, Optional rules and the DM add-spell/add-feat lists, matching the
  Build choices.
- A source is disabled together with its content even when its entries spell the
  source name differently (straight vs typographic apostrophes, capitalisation,
  repeated spaces).
- Source choices save on imported characters whose file predates the source
  settings region.
- The base picker keeps its Add button in reach on short windows; it no longer
  gives up height to the description pane beside it.
- Build's Ability Scores total shows a score above 20 once a feature raises the
  maximum, matching the sheet, and previews an edited score against that
  maximum instead of a fixed 20.
- A bonus with no maximum of its own, such as an Ability Score Improvement,
  still stops at 20 when Primal Champion or an epic boon raises the cap:
  Strength 20 with an Ability Score Improvement and Primal Champion is 24, not
  25.
- The Sources panel counts a book's rules even when its entries spell the book's
  name differently, instead of reporting "No rules loaded".
- The 2014 Bard can use Bardic Inspiration at least once per long rest whatever
  the Charisma modifier.
- Attacks past the sheet's four attack rows lead the attack notes under them
  ("More attacks: …"), continuing onto an attack-note page when long, instead
  of being left off.
- A spell level with slots but no spells chosen keeps its band and slot circles
  on the spell page, and a single slot reads "1 SPELL SLOT".

## [2.3.0] - 2026-09-16

### Added

- Spells a feature grants outright now reach the spell pages: Divine Smite,
  Find Steed, and every oath, patron and subclass list.
- Spells from a feat or a species get their own block on the spell page, headed
  by the feature that granted them and marked with any free cast.
- A 2024 weapon names its mastery property under the attack, once the character
  has chosen that weapon's mastery.
- A weapon you own but have not equipped can be added to the attacks box, from
  its Equipment row or the attack editor's "Owned weapon" mode.
- Manage → Attacks suggests attack-roll spells the character knows that have no
  row yet, one click each.
- Each level of the Level History takes its class average in one click. The
  Average Hit Points optional rule still fixes every level at once.
- Level Up & XP takes a target level: "Go to level N" advances the main class
  straight there, leaving the intervening choices on the Build tab.
- Manage → Optional rules can save a rules version as the default for new
  characters, beside the existing default for sources.
- The sheet layout follows the open character's rules version until you choose a
  layout yourself, and Manage → Sheet offers "Match ruleset" when they disagree.
- Manage → Sheet can leave pages out: the appearance and portrait page, the
  notes page, the spell cards and the item cards. The rest renumber without a
  gap.
- An item in use passes on everything it grants. A magic weapon's or armor's
  own resistances, languages, proficiencies, senses, spells and choices reach
  the sheet, the spell pages and the Build tab once the item is equipped and,
  where it asks for it, attuned — Dragon Scale Mail's resistance, Elven Chain's
  proficiency, a Ring of Resistance's resistance, a Belt of Dwarvenkind's
  Dwarvish — and leave again with the item.
- Equipment offers **Wear** for a slotless item such as a cloak, an amulet or
  goggles, and **Remove** to take it off. A worn item uses the compatible `.dnd5e`
  format, so the file still opens in other builders.
- Manage → **Additional features** is its own sub-tab: supernatural gifts,
  extra features and the other adjustments browse like the Equipment catalog,
  with a category strip, a search box, Add and Remove on each card, and the
  description pane beside them. A gift an attuned item brings shows "Granted
  by" that item and can still be taken on in its own right.

### Changed

- Features on the details and companion pages are separated by a gap sized to
  the type rather than the breath between one feature's own paragraphs, so where
  one ends and the next begins is legible.
- The Monochrome sheet theme is now "Print (black & white)" and drops the
  parchment fills and warm greys along with the colour, so a printed sheet costs
  no colour ink.
- Cached sheets are redrawn once after this upgrade, so they pick up the
  per-page edition label.
- Manage → Sheet shows which sheet layout is live. The 2014/2024 choice is a
  segmented toggle now, and the chosen set carries the same tint the workspace
  tabs and spell level pills use, instead of two identical buttons.
- A slotless item that needs no attunement applies its benefits once it is
  worn, not while it is merely carried. Goggles of Night in a pack no longer
  grant darkvision; click Wear.

### Fixed

- Clearing or changing a weapon mastery removes its label from attacks and
  character sheets, while keeping custom attack notes.
- Spells handed out through the DM-grant surface now appear for a character who
  casts nothing otherwise. They gather into an "Additional Spells" block, always
  ready and still removable.
- A 2024 weapon's NOTES cell no longer clips its second line or shrinks the text
  to fit. The column is wider and each cell takes the row's full pitch, so the
  longest property list prints at full size, level with the rest of the row.
- Every sheet page carries the rules version it was laid out for. The 2024
  character page and both equipment pages had no label at all.
- A level-gated grant on a feature registered at an earlier level now registers
  when that level arrives: Draconic Sorcery's Fear at sorcerer 5, the Oath of
  Devotion's 5th-level spells, the Fiend patron's Fireball.
- Subclass features above the level the subclass was chosen at now register at
  all: a Champion gains Remarkable Athlete at fighter 7, a Draconic Sorcerer
  gains Elemental Affinity at sorcerer 6.
- A host logo painted over the sheet's brand badge no longer punches a white
  block through the masthead. Covering the template's die mark took the header
  rule's left end and the name plate's top corner with it; the mark now stays
  inside its own badge box, and the slice of rule the knockout crosses is
  painted back.
- Unequipping one of two identical items — a pair of longswords, two rings
  granting the same resistance — no longer strips the other's benefits with it.
- Stowing an attuned item in a container now takes its benefits away; they
  return when the item is taken out and put to use again.
- A DM can grant a feat that an item already provides, and removing either copy
  leaves the other in place.
- The sheet's Resistances box now prints what the character has: resistances,
  immunities and vulnerabilities from items, species and features, grouped as
  "Resistances: Acid, Fire" and "Immunities: Poison". Hand-written text in an imported
  `.dnd5e` file keeps its place after them.
- A multi-line sheet box keeps its line breaks. Backstory paragraphs, the
  additional-features notes and the magic item sidebars printed as one run of
  text; each now starts where the writer broke the line.
- Choosing Brass, Gold or Red Draconic Ancestry for a 2024 Dragonborn no longer
  fails with "engine method 'setSelection' failed". The three fire ancestries
  each grant fire resistance, and settling the choice deleted that resistance
  twice, corrupting the character.
- Changing or re-picking a Draconic Ancestry keeps exactly one matching
  resistance in the tree and sum, including changes between fire ancestries.
  Re-picking also repairs missing resistance in older saves; untouched imports
  retain their original bytes.
- A spell choice accepts any level the class has slots for at its current level,
  not only the level it had when the choice was gained. It applies to known and prepared
  spell lists in both rules versions, including the 2024 Bard's first four
  picks and the Eldritch Knight's and Arcane Trickster's choices; Wizard
  spellbook choices, including Savant, retain their acquisition-level limits
  regardless of the select's name. The editor does not enforce per-level
  replacement counts; Sorcerers still replace only one spell per class level. The
  Magic tab's spell browser offers the same levels, and losing a level takes
  back a spell that is now too high and asks for a new pick. Secondary
  multiclass casters use their own class level. Old Bard checksums retain their
  filled wrappers through import, editing and deleveling.
- Converting the latest level to another class removes the original level's
  features, preventing a later class delevel from finding orphaned features.
- Spells a feature lets the caster cast without a slot print their free cast
  beside the name on the spell pages ("Divine Smite 1/LR", a Magic Initiate
  spell), and the Magic tab shows it for class spells too. A feat's spell block
  no longer prints "0 SPELL SLOTS". Grasping Tentacles and the selected Lunar
  phase receive their allowances; Mantle of Majesty distinguishes an activation
  from a single Command, and Fateful Naming labels its shared pool. Long names
  shorten at the minimum font size so their markers stay inside both sheet sets.
- Add attack → Known spell includes supported spells
  a subclass or feature grants (the Draconic Sorcerer's Chromatic Orb), DM-granted
  spells, 2024 "attack roll" wording (Sorcerous Burst), and damaging saving-throw
  spells such as Mind Sliver, Sacred Flame and Fireball, which show "DC 13 INT"
  and are labelled Save DC. Manage → Attacks suggests them the same way.
  DCs and attack modifiers include the Magic tab's caster-specific item bonuses.
  Selected subclass spell grants observe their own class-level gates. Saves
  unrelated to the damage and complex conditional effects are excluded from
  automatic save rows; the editor points to Manual for those effects.
- The content-library digest equality test has a 15-second timeout for full
  corpus canonicalization under coverage; its assertions are unchanged.

## [2.2.0] - 2026-08-28

### Changed

- Character sheets generate about twice as fast. A sheet redrawn after an edit
  takes 42ms of writer time where it took 100ms, and the whole cycle from asking
  for the sheet to seeing every page lands in 165ms where it took 250ms. A
  spell-heavy sheet is also 40% smaller to download.

## [2.1.1] - 2026-08-28

### Fixed

- On the 2024 set, the inventory, companion and appearance pages printed each
  panel's title over its own contents. Those pages now label a panel inside its
  lower edge, as the 2014 set does.
- Numbers are sized by the template that drew the box around them, instead of a
  fixed table in the writer that left the companion sheet, hit dice, hit points
  and the 2024 vitals row rendering at 8pt whatever their box.
- Values sit optically centred in their box for any chosen typeface. They are
  drawn rather than filled through the form, because a form field centres a line
  on the font's ascender — which dropped a tall-ascender face onto the rule
  beneath it. Sheets are also markedly smaller, having lost an appearance stream
  per field.
- The ability score's box is derived from the shield it sits in, so the
  character and companion pages centre their scores alike.

## [2.1.0] - 2026-08-27

### Added

- A host logo slot for the generated sheets: a shell may supply `sheet.logo`,
  which the writer paints over the masthead's die badge.

### Changed

- The 2014 sheets follow the printed idiom more closely: a masthead carrying
  the brand badge, the character's name and the identity grid; chamfered
  panels; captions printed inside each panel's lower edge instead of on
  hanging ribbons; hit dice and death saves as their own panels beneath the
  hit points; and a companion page that fills the sheet.

## [2.0.0] - 2026-08-27

### Changed

- The project's own code is now under the MIT licence instead of AGPL-3.0.
  The bundled System Reference Document content and the third-party fonts,
  ornaments and libraries are unaffected and keep their own licences.

## [1.2.0] - 2026-08-27

### Changed

- Browser persistence names are the builder's own by default — the IndexedDB
  database `fcb-local`, the localStorage keys `fcb-autosave`,
  `fcb-active-character` and `fcb-split-view`, and the package token
  `fcb-character-package` — and a host shell may supply the names its users
  already hold through `shell.storage` (see `docs/host-shell.md`).
- Snapshot identities are `fcb-fast-start-library` and `fcb-character-load`
  at parser version 9; cached snapshots rebuild once.

## [1.1.2] - 2026-08-27

### Fixed

- The corpus coverage gate reads the system elements from `content/system`.

## [1.1.1] - 2026-08-27

### Changed

- The engine's system elements ship from `content/system` alongside the rest
  of the bundled content; `third-party/` now holds only the reviewed SRD maps,
  their provenance and the optional development corpus.
- The client's corpus-backed tests skip without the corpus, and CI fetches the
  corpus only when its cache misses.

## [1.1.0] - 2026-08-27

### Added

- Original character sheet templates for the 2014 and 2024 rules, generated
  by `scripts/build-sheet-templates.mjs`. The 2014 set keeps the classic sheet
  arrangement; the 2024 set groups each ability's saving throw and skills
  beneath its score.
- Sheet settings under Manage → Sheet: the layout (2014 or 2024), the colours
  of the frames, lines and text (with preset themes) and the typefaces for
  titles, captions, body text and numbers. Templates are recoloured and their
  text drawn at render time, so one template set serves every choice.
- A host shell seam (`@shell`, `FCB_HOST_SHELL_DIR`) and an asset overlay
  (`FCB_ASSET_OVERLAY_DIR`) so a host site can brand the client without
  forking it.
- A publication audit (`npm run audit:public`) that checks the tree for
  terms, file names, digests and secrets that must not ship.
- The test suite runs without the content corpus; `npm run test:corpus`
  demands it.

### Changed

- Bundled content lives under `content/{core,srd-5.1,srd-5.2.1}`. The core
  rules baseline is authored in this repository and the System Reference
  Document 5.1 subset is generated from the public corpus, like the 5.2.1
  subset already was.
- The client mounts at `/` by default; `PUBLIC_BASE_PATH` sets another base.
- Packages are `@forge-cb/api` and `@forge-cb/engine`; the client's class
  prefix is `fcb-`. Persisted identifiers (storage names, file-format tokens)
  are unchanged.
- Snapshot identities, the parser revision and the engine version have one
  definition each, in `@forge-cb/api`.

### Removed

- The vendored sheet PDFs, help documents and third-party core data files
  the client previously shipped.
