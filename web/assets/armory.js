/* ============================================================
   WoW Forever Data (wowforeverdata.com) importer / refresher.
   Uses the Tauri fetch command when running in the app, and
   falls back to a normal fetch when previewed in a browser.
   ============================================================ */

const ARMORY = (() => {
  const siteBase = () => window.ARMORY_SITE || "https://wowforeverdata.com";
  const REGIONS = [
    { id: "us", name: "US" },
    { id: "eu", name: "EU" }
  ];
  const REALMS = ["Normal", "PvP", "Roleplay", "Roleplay PvP"];

  const SECONDARY_IDS = {
    "cooking": "cooking",
    "fishing": "fishing",
    "first aid": "first-aid"
  };

  /* Which role the primary (most invested) tree corresponds to. */
  const TREE_ROLES = {
    warrior:  { Arms: "dps", Fury: "dps", Protection: "tank" },
    paladin:  { Holy: "healer", Protection: "tank", Retribution: "dps" },
    hunter:   { "Beast Mastery": "dps", Marksmanship: "dps", Survival: "dps" },
    rogue:    { Assassination: "dps", Combat: "dps", Subtlety: "dps" },
    priest:   { Discipline: "healer", Holy: "healer", Shadow: "dps" },
    shaman:   { Elemental: "dps", Enhancement: "dps", Restoration: "healer" },
    mage:     { Arcane: "dps", Fire: "dps", Frost: "dps" },
    warlock:  { Affliction: "dps", Demonology: "dps", Destruction: "dps" },
    druid:    { Balance: "dps", "Feral Combat": "dps", Restoration: "healer" }
  };

  const normalizeSpace = s => String(s ?? "").trim().replace(/\s+/g, " ");
  const norm = s => normalizeSpace(s).toLowerCase();

  function slugify(s){
    return norm(s).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  }

  async function getText(path){
    if (typeof path !== "string" || !path.startsWith("/") || path.includes("..") || path.includes("://") || path.includes("\\")){
      throw new Error("Invalid armory request.");
    }
    const invoke = window.__TAURI__?.core?.invoke || window.__TAURI_INTERNALS__?.invoke;
    if (typeof invoke === "function"){
      return await invoke("fetch_wowforeverdata", { path });
    }
    if (typeof window.ARMORY_FETCH === "function"){
      return await window.ARMORY_FETCH(path);
    }
    const res = await fetch(siteBase() + path, { headers: { "Accept": "application/json, text/html" } });
    if (!res.ok) throw new Error(`WoW Forever Data returned HTTP ${res.status}.`);
    return await res.text();
  }

  /* ---------- search hit helpers ---------- */

  function hitRegion(hit){
    const href = String(hit?.href || "");
    const m = href.match(/[?&]region=([a-z]{2})/i);
    if (m) return m[1].toLowerCase();
    const dm = String(hit?.description || "").match(/ · ([A-Z]{2})$/);
    return dm ? dm[1].toLowerCase() : "us";
  }

  function hitRealm(hit){
    const parts = String(hit?.description || "").split(" · ");
    for (const part of parts){
      const found = REALMS.find(r => r.toLowerCase() === part.trim().toLowerCase());
      if (found) return found;
    }
    return "";
  }

  /* ---------- armory HTML parser ---------- */

  function parseCurrency(doc){
    // Currency isn't shown by the armory at the time of writing, but if the
    // page exposes a money/currency block, pick up its gold/silver/copper.
    const el = doc.querySelector("[data-currency], .char-currency, .character-currency, .currency, .money");
    if (!el) return null;
    const text = normalizeSpace(el.textContent);
    const gold = text.match(/([\d,]+)\s*g(?:old)?\b/i);
    const silver = text.match(/([\d,]+)\s*s(?:ilver)?\b/i);
    const copper = text.match(/([\d,]+)\s*c(?:opper)?\b/i);
    if (!gold && !silver && !copper) return null;
    const num = m => m ? Number(m[1].replace(/,/g, "")) || 0 : 0;
    return { gold: num(gold), silver: num(silver), copper: num(copper) };
  }

  function parseArmoryHtml(html, hit){
    const doc = new DOMParser().parseFromString(html, "text/html");
    const title = doc.title || "";
    if (/character not found/i.test(title)){
      return { notFound: true };
    }

    const name = normalizeSpace(
      doc.querySelector(".char-name")?.textContent ||
      doc.querySelector("#page-title")?.textContent ||
      hit?.name || ""
    );

    const demographic = doc.querySelector(".char-demographic");
    const className = normalizeSpace(
      demographic?.querySelector(".class")?.textContent ||
      hit?.className || ""
    );
    const level = Number((demographic?.querySelector("b")?.textContent || "").trim()) || 0;

    let raceName = "";
    if (demographic){
      const clone = demographic.cloneNode(true);
      clone.querySelectorAll(".class, .sr-only").forEach(el => el.remove());
      raceName = normalizeSpace(clone.textContent.replace(/\d+/g, ""));
    }

    const realm = normalizeSpace(
      String(doc.querySelector(".char-ruleset")?.textContent || "").replace(/\brealm\b/gi, "")
    ) || hitRealm(hit) || "";

    const professions = [];
    const profSkill = {};

    doc.querySelectorAll(".prof-block").forEach(block => {
      const primary = block.classList.contains("primary");
      const secondary = block.classList.contains("secondary");
      if (!primary && !secondary) return;

      block.querySelectorAll(".prof-row").forEach(row => {
        const pname = normalizeSpace(row.querySelector(".prof-bar-name")?.textContent || "");
        if (!pname) return;
        const skillText = row.querySelector(".prof-bar-skill")?.textContent || "";
        const skill = Number((skillText.match(/\d+/) || ["0"])[0]) || 0;
        const low = pname.toLowerCase();

        if (primary){
          const known = PROFESSIONS.find(p => p.name.toLowerCase() === low);
          const id = known ? known.id : slugify(pname);
          if (known && !professions.includes(id)) professions.push(id);
          profSkill[id] = skill;
        } else {
          const id = SECONDARY_IDS[low];
          if (id) profSkill[id] = skill;
        }
      });
    });

    const genderMatch = String(html || "").match(/\\?"gender\\?"\s*:\s*(\d+)/);
    const gender = genderMatch ? (Number(genderMatch[1]) === 1 ? "female" : "male") : null;
    const avatar = (hit && hit.avatar) ||
      doc.querySelector('img[src*="-avatar"]')?.getAttribute("src") ||
      "";

    const talents = {};
    const sections = Array.from(doc.querySelectorAll("section"));
    const talentSection = doc.querySelector("#primary-talents") ||
      sections.find(s =>
        normalizeSpace(s.querySelector("h2")?.textContent) === "Primary Talents" &&
        s.querySelector(".talent-tile"));

    if (talentSection){
      talentSection.querySelectorAll(".talent-tile").forEach(tile => {
        const treeName = normalizeSpace(tile.querySelector(".talent-name")?.textContent || "");
        if (!treeName) return;
        const alloc = {};
        tile.querySelectorAll(".talent").forEach(t => {
          const tname = normalizeSpace(t.querySelector(".name")?.textContent || "");
          const rank = Number((t.querySelector(".talent-ico b")?.textContent || "0").trim()) || 0;
          if (tname && rank > 0) alloc[tname] = rank;
        });
        if (Object.keys(alloc).length) talents[treeName] = alloc;
      });
    }

    return {
      notFound: false,
      name,
      level,
      raceName,
      className,
      realm,
      professions,
      profSkill,
      talents,
      currency: parseCurrency(doc),
      gender,
      avatar
    };
  }

  /* ---------- lookup by region + realm + name ---------- */

  async function lookup({ name, region = "us", realm = "Normal", fallbackHref = "" }){
    const fullName = normalizeSpace(name);
    if (!fullName) throw new Error("Enter the character's name.");

    let hit = null;
    let html = "";
    let usedRegion = region;
    let usedRealm = realm;

    try {
      const raw = await getText("/api/search?q=" + encodeURIComponent(fullName));
      let json;
      try { json = JSON.parse(raw); }
      catch { throw new Error("WoW Forever Data returned an unexpected search response."); }

      const hits = (Array.isArray(json.hits) ? json.hits : []).filter(h => h.kind === "character");
      const exact = hits.filter(h => norm(h.name) === norm(fullName));
      const pool = exact.length ? exact : hits;

      if (!pool.length){
        throw new Error(`No character named "${fullName}" was found. Only level 10+ characters are indexed. Check the spelling and try again.`);
      }

      const regionPool = pool.filter(h => hitRegion(h) === region);
      if (!regionPool.length){
        const found = [...new Set(pool.map(hitRegion))].map(r => r.toUpperCase()).join(", ");
        throw new Error(`No ${fullName} found on ${region.toUpperCase()}. Found on: ${found}.`);
      }

      const realmPool = regionPool.filter(h => {
        const r = hitRealm(h);
        return !realm || !r || r.toLowerCase() === realm.toLowerCase();
      });
      if (!realmPool.length){
        const realms = [...new Set(regionPool.map(hitRealm).filter(Boolean))].join(", ");
        throw new Error(`${fullName} is on ${realms || "another server"} (${region.toUpperCase()}), not ${realm}.`);
      }

      hit = realmPool[0];
      usedRegion = hitRegion(hit);
      usedRealm = hitRealm(hit) || realm;
      html = await getText(hit.href);
    } catch (err) {
      if (!fallbackHref) throw err;
      // If search is unavailable, still allow a refresh through the saved armory link.
      try { html = await getText(fallbackHref); }
      catch { throw err; }
    }

    const parsed = parseArmoryHtml(html, hit || { name: fullName });
    if (parsed.notFound){
      throw new Error(`No character named "${fullName}" was found in the armory.`);
    }
    if (!parsed.name){
      throw new Error("The armory page did not contain a readable character.");
    }

    // Cache the real headshot locally so imported characters keep their portrait offline.
    const invoke = window.__TAURI__?.core?.invoke || window.__TAURI_INTERNALS__?.invoke;
    const avatarUrl = parsed.avatar || hit?.avatar || "";
    if (avatarUrl && typeof invoke === "function"){
      try {
        const dataUrl = await invoke("fetch_avatar_data_url", { url: avatarUrl });
        if (typeof dataUrl === "string" && dataUrl.startsWith("data:")){
          parsed.avatar = dataUrl;
        }
      } catch { /* keep the remote URL and fall back to the race icon if it fails */ }
    } else if (typeof window.ARMORY_AVATAR === "function"){
      try {
        const dataUrl = await window.ARMORY_AVATAR(avatarUrl);
        if (typeof dataUrl === "string" && dataUrl.startsWith("data:")) parsed.avatar = dataUrl;
      } catch {}
    }

    return {
      hit,
      parsed,
      region: usedRegion,
      realm: parsed.realm || usedRealm,
      href: hit?.href || fallbackHref
    };
  }

  /* ---------- map parsed armory data to our character record ---------- */

  function mapCharacter(result, { existing = null, origin = "sync" } = {}){
    const p = result.parsed;
    const hit = result.hit;

    const cls = CLASSES.find(c => norm(c.name) === norm(p.className)) ||
      CLASSES.find(c => c.id === existing?.cls);
    if (!cls) throw new Error(`The armory class "${p.className}" isn't supported yet.`);

    const race = RACES.find(r => norm(r.name) === norm(p.raceName));
    if (!race) throw new Error(`The armory race "${p.raceName}" isn't supported yet.`);

    let faction = "";
    const hitFaction = norm(hit?.faction);
    if (hitFaction === "horde") faction = "horde";
    else if (hitFaction === "alliance") faction = "alliance";
    if (!faction){
      if (race.faction === "alliance" || race.faction === "horde") faction = race.faction;
      else if (existing?.faction === "alliance" || existing?.faction === "horde") faction = existing.faction;
      else faction = "alliance";
    }

    const classData = TALENT_DATA.classes[cls.id];
    const mappedTalents = {};
    let skipped = 0;

    if (classData){
      const trees = new Map(classData.trees.map(t => [norm(t.name), t]));
      Object.entries(p.talents || {}).forEach(([treeName, alloc]) => {
        const tree = trees.get(norm(treeName));
        if (!tree){
          skipped += Object.keys(alloc).length;
          return;
        }
        Object.entries(alloc).forEach(([tname, rank]) => {
          const talent = tree.talents.find(t => norm(t.name) === norm(tname));
          if (!talent){ skipped++; return; }
          const r = Math.min(talent.max, Math.max(0, Math.floor(Number(rank) || 0)));
          if (r > 0){
            if (!mappedTalents[tree.name]) mappedTalents[tree.name] = {};
            mappedTalents[tree.name][talent.name] = r;
          }
        });
      });
    }

    const roles = CLASS_ROLES[cls.id] || [];
    let role = (existing && roles.includes(existing.role)) ? existing.role : "";
    if (!role && existing && roles.includes(existing.role)){
      role = existing.role;
    }
    if (!role){
      let bestTree = "";
      let bestPoints = 0;
      Object.entries(mappedTalents).forEach(([treeName, alloc]) => {
        const pts = Object.values(alloc).reduce((a, b) => a + b, 0);
        if (pts > bestPoints){ bestPoints = pts; bestTree = treeName; }
      });
      const treeRole = TREE_ROLES[cls.id]?.[bestTree] || "";
      role = roles.includes(treeRole) ? treeRole : (roles[0] || "dps");
    }

    const validProfIds = new Set([
      ...PROFESSIONS.map(pf => pf.id),
      "cooking", "fishing", "first-aid"
    ]);
    const profSkill = {};
    Object.entries(p.profSkill || {}).forEach(([id, value]) => {
      if (!validProfIds.has(id)) return;
      profSkill[id] = Math.min(300, Math.max(0, Math.floor(Number(value) || 0)));
    });

    const professions = (p.professions || []).filter(id => PROFESSIONS.some(pf => pf.id === id));
    const now = new Date().toISOString();
    const atLevel = Math.max(1, Math.min(60, Math.floor(Number(p.level) || existing?.level || 1)));

    const fields = {
      name: p.name || existing?.name || "",
      faction,
      race: race.id,
      cls: cls.id,
      role,
      professions,
      profSkill,
      talents: mappedTalents,
      status: "created",
      level: atLevel,
      gender: p.gender || existing?.gender || "male",
      currency: p.currency || existing?.currency || null
    };

    const armory = {
      source: "wowforeverdata.com",
      origin: origin || existing?.armory?.origin || "sync",
      region: result.region || existing?.armory?.region || "us",
      realm: p.realm || result.realm || existing?.armory?.realm || "Normal",
      href: result.href || existing?.armory?.href || "",
      name: p.name || existing?.name || "",
      avatar: p.avatar || hit?.avatar || existing?.armory?.avatar || "",
      importedAt: existing?.armory?.importedAt || now,
      refreshedAt: now
    };

    const warnings = [];
    if (skipped > 0){
      warnings.push(`${skipped} armory talent${skipped === 1 ? "" : "s"} had no local match and ${skipped === 1 ? "was" : "were"} skipped.`);
    }

    return { fields, armory, warnings };
  }

  /* ---------- public API ---------- */

  async function buildCharacter({ first, last, region = "us", realm = "Normal" }){
    const f = normalizeSpace(first);
    const l = normalizeSpace(last);
    if (!f || !l) throw new Error("Enter both the character's first and last name.");
    const name = `${f} ${l}`;
    const result = await lookup({ name, region, realm });
    const mapped = mapCharacter(result, { origin: "import" });
    const now = new Date().toISOString();
    return {
      id: `chr_${Date.now()}`,
      ...mapped.fields,
      checklist: [],
      notes: "",
      crafting: { items: [], owned: {} },
      armory: mapped.armory,
      savedAt: now,
      updatedAt: now,
      warnings: mapped.warnings
    };
  }

  async function refreshCharacter(existing, { region, realm } = {}){
    const reg = region || existing?.armory?.region || "us";
    const relm = realm || existing?.armory?.realm || "Normal";
    const result = await lookup({
      name: existing.name,
      region: reg,
      realm: relm,
      fallbackHref: existing?.armory?.href || ""
    });
    const origin = existing?.armory?.origin || "sync";
    const mapped = mapCharacter(result, { existing, origin });
    return { fields: mapped.fields, armory: mapped.armory, warnings: mapped.warnings };
  }

  function linked(character){
    return !!(character && character.armory && character.armory.href);
  }

  return {
    REGIONS,
    REALMS,
    lookup,
    buildCharacter,
    refreshCharacter,
    linked
  };
})();
