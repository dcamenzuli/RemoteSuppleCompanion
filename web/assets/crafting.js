/* ============================================================
   Recipe lookup for the crafting calculator.
   Data: warcraftforever.com public game-data API (WoW Forever).
   Uses the Tauri proxy command in the app, with a direct fetch
   fallback for browsers (the API sends CORS headers).
   ============================================================ */

const CRAFTING = (() => {
  const SITE = "https://warcraftforever.com";
  let datasetPromise = null;

  async function getJson(path){
    if (!path.startsWith("/api/data/v1/") || path.includes("..") || path.includes("://")){
      throw new Error("Invalid recipe request.");
    }

    const invoke = window.__TAURI__?.core?.invoke || window.__TAURI_INTERNALS__?.invoke;
    let text;

    if (typeof invoke === "function"){
      text = await invoke("fetch_warcraftforever", { path });
    } else if (typeof window.CRAFTING_FETCH === "function"){
      text = await window.CRAFTING_FETCH(path);
    } else {
      const res = await fetch(SITE + path, { headers: { "Accept": "application/json" } });
      if (!res.ok) throw new Error(`Recipe database returned HTTP ${res.status}.`);
      text = await res.text();
    }

    try { return JSON.parse(text); }
    catch { throw new Error("The recipe database returned an unexpected response."); }
  }

  function dataset(){
    if (!datasetPromise){
      datasetPromise = getJson("/api/data/v1/manifest")
        .then(manifest => {
          const channel = manifest.channels?.[manifest.defaultChannel] ||
            Object.values(manifest.channels || {})[0];
          const ds = channel?.datasets?.recipes;
          if (!ds) throw new Error("Recipe dataset is not available.");
          return ds;
        })
        .catch(err => {
          datasetPromise = null;
          throw err;
        });
    }
    return datasetPromise;
  }

  async function search(name){
    const ds = await dataset();
    const query = encodeURIComponent(String(name || "").trim());
    const json = await getJson(`/api/data/v1/${encodeURIComponent(ds)}/enUS/recipes?query=${query}&limit=20`);
    const recipes = (Array.isArray(json.data) ? json.data : [])
      .filter(r => r && r.name && Array.isArray(r.reagents));
    return { dataset: ds, recipes };
  }

  async function resolve(recipe){
    const ds = await dataset();
    const ids = [...new Set((recipe.reagents || [])
      .map(r => r[0])
      .filter(id => Number.isInteger(id) && id > 0))];

    const names = new Map();
    if (ids.length){
      const json = await getJson(`/api/data/v1/${encodeURIComponent(ds)}/enUS/items?ids=${ids.join(",")}`);
      (json.data || []).forEach(item => {
        if (item && item.id != null) names.set(item.id, item.name || `Item ${item.id}`);
      });
    }

    const reagents = [];
    (recipe.reagents || []).forEach(([id, qty]) => {
      const amount = Math.max(1, Math.floor(Number(qty) || 1));
      const existing = reagents.find(r => r.id === id);
      if (existing) existing.qty += amount;
      else reagents.push({ id, name: names.get(id) || `Item ${id}`, qty: amount });
    });

    return {
      ...recipe,
      reagents,
      productCount: Number(recipe.product?.count) || 1
    };
  }

  return { search, resolve };
})();
