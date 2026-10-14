import fs from "fs";

// Sections the packaged nse no longer carries: the navaid lists (local route parser removed),
// procedure (the server sends it) and mapItemsIndex (the item tables are in the layer files).
// Scrubbed on every write because updateNSE merges into pre-existing nse.json files.
const RETIRED_SECTIONS = ["vor", "ndb", "fix", "airport", "runway", "procedure", "mapItemsIndex"];

// Rewrites nse.json without the retired sections, and only when it holds one.
export function scrubRetiredNseSections(datasetsPath: string) {
  const nsePath = `${datasetsPath}/nse.json`;
  if (!fs.existsSync(nsePath)) return;
  const nseJson = JSON.parse(fs.readFileSync(nsePath, "utf-8"));
  if (!RETIRED_SECTIONS.some((section) => section in nseJson)) return;
  RETIRED_SECTIONS.forEach((section) => delete nseJson[section]);
  fs.writeFileSync(nsePath, JSON.stringify(nseJson));
}

export function updateNSE(datasetsPath: string, key: string, newData: any) {
  try {
    const nsePath = `${datasetsPath}/nse.json`;
    if (!fs.existsSync(nsePath)) {
      fs.writeFileSync(nsePath, JSON.stringify({}));
      console.log(`Created new NSE file at ${nsePath}`);
    }
    const nseData = fs.readFileSync(nsePath, "utf-8");
    const nseJson = JSON.parse(nseData);
    nseJson[key] = newData;
    RETIRED_SECTIONS.forEach((section) => delete nseJson[section]);
    fs.writeFileSync(nsePath, JSON.stringify(nseJson));
  } catch (e) {
    throw e;
  }
}
