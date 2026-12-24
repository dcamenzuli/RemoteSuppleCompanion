/* ============================================================
   DATA LAYER: single source of truth.
   Add a race, class or racial and the UI re-renders itself.
   ============================================================ */

const FACTIONS = [
  { id:"alliance", name:"Alliance", color:"var(--alliance-lit)", note:"Human · Dwarf · Night Elf · Gnome" },
  { id:"horde",    name:"Horde",    color:"var(--horde-lit)",    note:"Orc · Undead · Tauren · Troll" },
  { id:"skyborne", name:"Skyborne", color:"var(--skyborne-lit)", note:"Chooses a faction at creation" }
];

const CLASSES = [
  { id:"warrior", name:"Warrior", color:"var(--w-warrior)" },
  { id:"paladin", name:"Paladin", color:"var(--w-paladin)" },
  { id:"hunter",  name:"Hunter",  color:"var(--w-hunter)"  },
  { id:"rogue",   name:"Rogue",   color:"var(--w-rogue)"   },
  { id:"priest",  name:"Priest",  color:"var(--w-priest)"  },
  { id:"shaman",  name:"Shaman",  color:"var(--w-shaman)"  },
  { id:"mage",    name:"Mage",    color:"var(--w-mage)"    },
  { id:"warlock", name:"Warlock", color:"var(--w-warlock)" },
  { id:"druid",   name:"Druid",   color:"var(--w-druid)"   }
];

const RACES = [
  /* ------------------------- ALLIANCE ------------------------- */
  {
    id:"human", name:"Human", faction:"alliance",
    desc:"Begins among the rebuilt walls of Stormwind, in an Alliance that must stand against new dangers. Adaptable, ambitious, and hard to keep down.",
    classes:[
      { id:"warrior" }, { id:"paladin" }, { id:"hunter" },
      { id:"rogue" }, { id:"priest" }, { id:"mage" }, { id:"warlock" }
    ],
    racials:[
      { name:"Will to Survive", type:"Active",  desc:"Removes all stun effects." },
      { name:"Perception",      type:"Active",  desc:"Greatly improves stealth detection for 20 seconds." },
      { name:"Ruthless",        type:"Passive", desc:"Increases spell and ability critical strike chance by 1%, regardless of weapon type." },
      { name:"The Human Spirit",type:"Passive", desc:"Increases Spirit by 10%." }
    ]
  },
  {
    id:"dwarf", name:"Dwarf", faction:"alliance",
    desc:"From the halls of Ironforge: a hardy warrior culture shaped by clan tradition, craftsmanship and the search for the origins of their people.",
    classes:[
      { id:"warrior" }, { id:"paladin" }, { id:"hunter" },
      { id:"rogue" }, { id:"priest" }, { id:"shaman" }
    ],
    racials:[
      { name:"Stoneform",          type:"Active",  desc:"Removes Bleeds, Poisons and Diseases, grants 8 seconds of immunity and reduces Physical damage taken by 10%." },
      { name:"Find Treasure",      type:"Active",  desc:"Tracks nearby treasure chests and grants a chance of finding extra valuables in them." },
      { name:"Artisan's Precision",type:"Passive", desc:"Increases hit chance with spells and attacks by 1%." },
      { name:"Big Game Hunter",    type:"Passive", desc:"Increases damage dealt to Beasts by 5%." }
    ]
  },
  {
    id:"night-elf", name:"Night Elf", faction:"alliance",
    desc:"An ancient people of Kalimdor bound to Elune, the forests and the scars left by the Legion. Quiet resolve, martial skill and lunar magic.",
    classes:[
      { id:"warrior" }, { id:"hunter" }, { id:"rogue" }, { id:"priest" }, { id:"druid" }
    ],
    racials:[
      { name:"Elune's Light", type:"Active",  desc:"Increases critical strike chance by 10% for 15 seconds." },
      { name:"Shadowmeld",    type:"Active",  desc:"Stealth while stationary. In combat, discourages enemies from attacking you and increases the cooldown from 10 seconds to 2 minutes." },
      { name:"Quickness",     type:"Passive", desc:"Increases dodge chance by 1% and movement speed by 2%. The movement bonus stacks with other movement-speed effects." },
      { name:"Wisp Spirit",   type:"Passive", desc:"Increases movement speed while dead by 75%." }
    ]
  },
  {
    id:"gnome", name:"Gnome", faction:"alliance",
    desc:"The inventive spirit of Gnomeregan, carried into a world that logic cannot always explain. Small stature, precise magic, questionable machines.",
    classes:[
      { id:"warrior" }, { id:"rogue" }, { id:"priest" }, { id:"mage" }, { id:"warlock" }
    ],
    racials:[
      { name:"Escape Artist",             type:"Active",  desc:"Removes movement impairments and grants immunity to them for 3 seconds." },
      { name:"Eureka!",                   type:"Active",  desc:"For 8 seconds, reduces Mana, Rage or Energy costs by 10% and increases damage or healing by 10%. No charges; also benefits Power Word: Shield. Periodic effects do not benefit." },
      { name:"Expansive Mind",            type:"Passive", desc:"Increases maximum Mana, Rage or Energy by 5%." },
      { name:"Engineering Specialization",type:"Passive", desc:"Reduces engineering device failures and backfires by 20%." }
    ]
  },

  /* --------------------------- HORDE -------------------------- */
  {
    id:"orc", name:"Orc", faction:"horde",
    desc:"A story of corruption, liberation and a new homeland in Durotar. Honour, strength and loyalty to clan and Horde, with shamanism at the centre.",
    classes:[
      { id:"warrior" }, { id:"hunter" }, { id:"rogue" },
      { id:"shaman" }, { id:"mage" }, { id:"warlock" }
    ],
    racials:[
      { name:"Blood Fury",    type:"Active",  desc:"Increases attack power and spell power by 10% for 15 seconds. Cooldown: 2 minutes." },
      { name:"Shatter Curse", type:"Active",  desc:"Dispels Curses and Banes and reduces magic damage taken by 5% for 8 seconds. Does not grant Curse immunity." },
      { name:"Command",       type:"Passive", desc:"Increases damage dealt by Hunter and Warlock pets by 5%." },
      { name:"Hardiness",     type:"Passive", desc:"Reduces the duration of stun effects by 20%." }
    ]
  },
  {
    id:"undead", name:"Undead", faction:"horde",
    desc:"The Forsaken: former people of Lordaeron who regained their free will and now endure among the ruins of their previous lives.",
    classes:[
      { id:"warrior" }, { id:"paladin" }, { id:"rogue" },
      { id:"priest" }, { id:"mage" }, { id:"warlock" }
    ],
    racials:[
      { name:"Will of the Forsaken",   type:"Active",  desc:"Removes Charm, Fear and Sleep effects without granting immunity afterward. Cooldown: 2 minutes." },
      { name:"Cannibalize",            type:"Active",  desc:"Restores 7% of total Health and Mana every 2 seconds for 10 seconds while consuming a nearby Humanoid or Undead corpse." },
      { name:"Underwater Breathing",   type:"Passive", desc:"Allows you to remain underwater 300% longer." },
      { name:"Touch of the Grave",     type:"Passive", desc:"Damaging spells and attacks can drain Health. Proc chance: 30% for casters, 20% for Paladins, Rogues and Warriors; internal cooldown 15 seconds." }
    ]
  },
  {
    id:"tauren", name:"Tauren", faction:"horde",
    desc:"Raised on the plains of Mulgore in the traditions of the tribes. Immense strength paired with patience, community and respect for balance.",
    classes:[
      { id:"warrior" }, { id:"hunter" }, { id:"shaman" }, { id:"druid" }
    ],
    racials:[
      { name:"War Stomp",     type:"Active",  desc:"Stuns up to 5 nearby enemies for 2 seconds. Cooldown: 90 seconds." },
      { name:"Cultivation",   type:"Active",  desc:"Grows extra herbs harvestable without Herbalism. Required level equals the herb's gathering skill divided by 5; herbs above skill 300 require level 60. Cooldown: 15 minutes." },
      { name:"Plainsrunning", type:"Passive", desc:"Movement speed rises by 2% per 5 seconds moving, up to 60%. Damage or standing still reduces the effect. Does not increase mounted speed." },
      { name:"Endurance",     type:"Passive", desc:"Increases total Health by 5%." }
    ]
  },
  {
    id:"troll", name:"Troll", faction:"horde",
    desc:"Darkspear survivors of exile, island wars and the loss of their homeland. Agility, fierce resilience and living bonds with the loa.",
    classes:[
      { id:"warrior" }, { id:"hunter" }, { id:"rogue" }, { id:"priest" },
      { id:"shaman" }, { id:"mage" }, { id:"warlock" }
    ],
    racials:[
      { name:"Berserking",         type:"Active",  desc:"Increases spell casting and attack speed by 10% for 15 seconds." },
      { name:"Rapid Regeneration", type:"Active",  desc:"Channels for 6 seconds, restoring 50% maximum Health in total. Movement, actions or damage interrupt it." },
      { name:"Beast Slaying",      type:"Passive", desc:"Increases damage dealt to Beasts by 5%." },
      { name:"Regeneration",       type:"Passive", desc:"Increases Health regeneration by 20%. In addition, 20% of normal Health regeneration continues during combat." }
    ]
  },

  /* ------------------------- SKYBORNE ------------------------- */
  {
    id:"skyborne", name:"Skyborne", faction:"skyborne",
    desc:"Your story begins on Zephras, an isle once anchored by wind spirits. With the pylons failing and factions circling, you choose Alliance or Horde at character creation.",
    classes:[
      { id:"warrior" }, { id:"hunter" }, { id:"rogue" },
      { id:"druid" }, { id:"shaman", only:"Horde" }, { id:"mage", only:"Alliance" }
    ],
    racials:[
      { name:"Walk on Air",      type:"Active",  desc:"Allows a downward glide through the air for 10 seconds. Cooldown: 90 seconds." },
      { name:"Read Ley Line",    type:"Active · Alliance", desc:"Increases Health and Mana regeneration by 50% for 15 seconds. Using it at a leyline grants Attuned for 1 hour, raising the bonus to 100%. Removed on entering a raid." },
      { name:"Skysight",         type:"Active · Horde",    desc:"Increases movement speed by 15% for 15 seconds. Using it at an elemental convergence grants Charged for 1 hour, raising the bonus to 30%. Removed on entering a raid." },
      { name:"Wind Blessed",     type:"Passive", desc:"Increases melee, ranged and spell haste by 2%." },
      { name:"Elemental Insight",type:"Passive", desc:"Increases damage dealt to Elementals by 5%." }
    ]
  }
];

/* ============================================================
   PLANNER DOMAIN DATA
   ============================================================ */

/* Roles a class can fill. Used to filter the planner's Role field. */
const CLASS_ROLES = {
  warrior: ["dps", "tank"],
  paladin: ["dps", "tank", "healer"],
  hunter:  ["dps"],
  rogue:   ["dps"],
  priest:  ["dps", "healer"],
  shaman:  ["dps", "healer"],
  mage:    ["dps"],
  warlock: ["dps"],
  druid:   ["dps", "tank", "healer"]
};

const ROLES = [
  { id:"dps",    name:"DPS",    desc:"Damage dealer" },
  { id:"tank",   name:"Tank",   desc:"Soaks damage" },
  { id:"healer", name:"Healer", desc:"Keeps the group alive" }
];

/* Primary professions.
   PROVISIONAL: standard set, pending the confirmed list from the
   reference table. Add/remove entries here and the planner follows. */
const PROFESSIONS = [
  { id:"alchemy",        name:"Alchemy",        kind:"Crafting" },
  { id:"blacksmithing",  name:"Blacksmithing",  kind:"Crafting" },
  { id:"enchanting",     name:"Enchanting",     kind:"Crafting" },
  { id:"engineering",    name:"Engineering",    kind:"Crafting" },
  { id:"leatherworking", name:"Leatherworking", kind:"Crafting" },
  { id:"tailoring",      name:"Tailoring",      kind:"Crafting" },
  { id:"herbalism",      name:"Herbalism",      kind:"Gathering" },
  { id:"mining",         name:"Mining",         kind:"Gathering" },
  { id:"skinning",       name:"Skinning",       kind:"Gathering" }
];

/* Recommended profession pairs per class (leveling picks).
   Source: Wowhead, "WoW: Forever Profession Pairings by Class"
   (Drakanthos, updated 2026/10/20), leveling column.
   Endgame swaps are intentionally not modelled yet. */
const PROFESSION_RECOMMENDATIONS = {
  warrior: ["blacksmithing", "mining"],
  paladin: ["blacksmithing", "mining"],
  hunter:  ["leatherworking", "skinning"],
  shaman:  ["leatherworking", "skinning"],
  rogue:   ["leatherworking", "skinning"],
  druid:   ["leatherworking", "skinning"],
  mage:    ["tailoring", "enchanting"],
  priest:  ["tailoring", "enchanting"],
  warlock: ["tailoring", "enchanting"]
};

/* ============================================================
   ICONS: id-based paths, so adding a race/class/profession
   only needs a file with the matching slug.
   ============================================================ */

const ICON_BASE = "assets/icons";

const raceIcon    = id => `${ICON_BASE}/races/${id}.webp`;
const racePortrait = (id, gender) => `${ICON_BASE}/races/${gender === "female" ? "female" : "male"}/${id}.webp`;
const characterHeadshot = chr => (chr && chr.armory && chr.armory.avatar) ? chr.armory.avatar : racePortrait(chr?.race, chr?.gender);
const GENDERS = [
  { id: "male", name: "Male" },
  { id: "female", name: "Female" }
];
const classIcon   = id => `${ICON_BASE}/classes/${id}.jpg`;
const profIcon    = id => `${ICON_BASE}/professions/${id}.jpg`;
const factionIcon = id => (id === "skyborne" ? null : `${ICON_BASE}/factions/${id}.png`);

/* ============================================================
   CHARACTER STORE
   Shared by the planner and the landing page. Characters live
   in localStorage under one key so both pages see the same list.
   ============================================================ */

const CHARACTERS_KEY = "wowforever.characters.v1";

/* Talent points: 1 at level 10, then 1 per level up to 60.
   Level 9 -> 0 · Level 10 -> 1 · Level 20 -> 11 · Level 60 -> 51. */
function talentPointsForLevel(level){
  const lvl = Math.min(60, Math.max(1, Math.floor(Number(level) || 0)));
  return lvl >= 10 ? lvl - 9 : 0;
}

