import test from "node:test";
import assert from "node:assert/strict";

import { emptySettings, parseSettings } from "../src/commands/converter/topsky/topsky-settings";

// The UK TopSkySettings.txt lines, as the vAcc writes them.
const UK_AUP = [
  "//eAUP API URL (danger area activation)",
  "HTTP_AUP_URL=https://eaup.vatsim.pt/api/v2/areas/",
  "System_UseAUP=1",
].join("\n");

test("HTTP_AUP_URL is read whole, its // kept as part of the URL", () => {
  const settings = parseSettings("TopSkySettings.txt", UK_AUP, emptySettings());

  assert.equal(settings.aupUrl, "https://eaup.vatsim.pt/api/v2/areas/");
});

test("a plugin-relative AUP path is not kept, because the server cannot fetch it", () => {
  const settings = parseSettings("TopSkySettings.txt", "HTTP_AUP_URL=.\TopSkyAUP.txt", emptySettings());

  assert.equal(settings.aupUrl, undefined);
});

test("the local settings file overrides the AUP URL, and an empty one clears it", () => {
  const shared = parseSettings("TopSkySettings.txt", UK_AUP, emptySettings());
  const moved = parseSettings("TopSkySettingsLocal.txt", "HTTP_AUP_URL=https://example.org/aup.txt", { ...shared });
  const cleared = parseSettings("TopSkySettingsLocal.txt", "HTTP_AUP_URL=", { ...shared });

  assert.equal(moved.aupUrl, "https://example.org/aup.txt");
  assert.equal(cleared.aupUrl, undefined);
});

test("an AUP URL in a login callsign section is not applied to the package", () => {
  const settings = parseSettings("TopSkySettings.txt", "[EGLL_TWR]\nHTTP_AUP_URL=https://example.org/aup.txt", emptySettings());

  assert.equal(settings.aupUrl, undefined);
});

test("the remote activation URL is not read: remote activation is not built", () => {
  const settings = parseSettings("TopSkySettings.txt", "HTTP_Areas_Remote_URL=https://lara-backend.lusep.fi/topsky/egxx.txt", emptySettings());

  assert.deepEqual(Object.keys(settings).sort(), ["areaDisplay", "colours", "coopans", "unreadableColours"]);
  assert.deepEqual(settings.areaDisplay, {});
});

test("the area label settings and Areas_AUP_UserText are kept as written for the areas stage", () => {
  const content = ["Areas_Label_Font=Arial", "Areas_Label_FontSize=9", "Areas_Label_UserText=2,1", "Areas_AUP_UserText=eAUP"].join("\n");
  const settings = parseSettings("TopSkySettings.txt", content, emptySettings());

  assert.deepEqual(settings.areaDisplay, { Areas_Label_Font: "Arial", Areas_Label_FontSize: "9", Areas_Label_UserText: "2,1", Areas_AUP_UserText: "eAUP" });
});

test("Areas_PreActiveTime is read as seconds, and a value out of TopSky's range is not", () => {
  assert.equal(parseSettings("TopSkySettings.txt", "Areas_PreActiveTime=1800", emptySettings()).areasPreActiveS, 1800);
  assert.equal(parseSettings("TopSkySettings.txt", "Areas_PreActiveTime=7200", emptySettings()).areasPreActiveS, undefined);
});
