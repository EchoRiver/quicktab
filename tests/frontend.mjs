import assert from "node:assert/strict";
import { test, after } from "node:test";
import { createServer } from "vite";

// Use Vite's own TypeScript pipeline and keep the suite independent of a desktop shell.
const vite = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());
const { renamePlan, initialRules } = await vite.ssrLoadModule("/src/renamePlan.ts");
const { useStore } = await vite.ssrLoadModule("/src/store.ts");
const { record, useActivity } = await vite.ssrLoadModule("/src/activity.ts");
const { api } = await vite.ssrLoadModule("/src/api.ts");
const saved = new Map();
api.saveAppJson = async (key, data) => saved.set(key, data);
api.loadAppJson = async key => saved.get(key) ?? null;
globalThis.window = { setTimeout: () => 0, clearTimeout: () => {} };

test("rename preview preserves extensions, handles dotfiles and checks conflicts", () => {
  const files = ["a.jpg","b.jpg",".env","folder.v1","old.jpg"]
    .map((name,i) => ({name,isDir:i===3,path:name}));
  const plan = patch => renamePlan(files.slice(0,4),files,{...initialRules,...patch});
  assert.deepEqual(plan({prefix:"图_",numbered:true,start:8}).map(x=>x.newName),
    ["图_a008.jpg","图_b009.jpg","图_.env010","图_folder.v1011"]);
  assert.equal(plan({base:"same"})[1].error,"名称重复");
  assert.equal(plan({base:"OLD"})[0].error,"名称已占用");
  assert.equal(plan({base:"CON"})[0].error,"名称无效");
  assert.equal(plan({find:"a",replacement:"$1"})[0].newName,"$1.jpg");
});

test("pinned tabs survive close, close left/right and close others in both panes", () => {
  for (const side of ["left","right"]) {
    const state = useStore.getState;
    const tabs = () => state()[side + "Tabs"];
    const first=tabs()[0].id;
    state().toggleTabPin(first,side);
    state().addTab("D:\\middle",side);
    state().addTab("D:\\end",side);
    const mid=tabs()[1].id, last=tabs()[2].id;
    state().toggleTabPin(last,side);
    state().closeTab(first,side);
    state().closeLeftTabs(mid,side);
    state().closeRightTabs(mid,side);
    state().closeOtherTabs(mid,side);
    assert.equal(tabs().length,3);
    state().closeOtherTabs(first,side);
    assert.deepEqual(tabs().map(t=>t.id),[first,last]);
    state().toggleTabPin(last,side);
    state().closeTab(last,side);
    assert.equal(tabs().length,1);
  }
});

test("favorite labels, grouping and updated workspace settings survive hydration", async () => {
  const state=useStore.getState;
  state().toggleFavorite("D:\\media");
  state().editFavorite("D:\\media","素材","工作");
  state().saveWorkspace("old");
  const id=state().workspaces[0].id;
  state().toggleSplit();
  state().setActivePane("right");
  state().updateSettings({viewMode:"grid"});
  state().setSplitRatio(0.65);
  state().saveWorkspace("layout",id);
  state().renameWorkspace(id,"design");
  state().updateSettings({viewMode:"list"});
  useStore.setState({workspaces:[],favorites:[],activePane:"left",splitEnabled:false});
  await state().hydrate("C:\\");
  assert.equal(state().favorites[0].group,"工作");
  assert.equal(state().favorites[0].label,"素材");
  assert.equal(state().workspaces.length,1);
  assert.equal(state().workspaces[0].name,"design");
  state().applyWorkspace(state().workspaces[0]);
  assert.equal(state().activePane,"right");
  assert.equal(state().splitRatio,0.65);
  assert.equal(state().settings.viewMode,"grid");
  assert.ok(state().leftTabs[0].pinned);
});

test("rename all ungrouped favorites, reject collisions and restore after reload", async () => {
  const state = useStore.getState;
  useStore.setState({ favorites: [
    {path:"C:\\project", label:"project"},
    {path:"C:\\downloads", label:"下载", group:""},
    {path:"C:\\media", label:"图片", group:"素材"},
  ] });
  await state().renameFavoriteGroup("", " 开发 ");
  await assert.rejects(state().renameFavoriteGroup("开发", "素材"));
  await assert.rejects(state().renameFavoriteGroup("开发", " "));
  await state().renameFavoriteGroup("开发", "项目");
  useStore.setState({favorites:[]});
  await state().hydrate("C:\\");
  assert.deepEqual(state().favorites.map(f => [f.label, f.group]),
    [["project","项目"],["下载","项目"],["图片","素材"]]);
});

test("activity caps history and reports partial/cancelled/rejected tasks", async () => {
  for(let i=0;i<105;i++) await record("新建",String(i),Promise.resolve("x"));
  await record("移动","test",Promise.resolve({succeeded:["x"],skipped:["y"],errors:["busy"],cancelled:true}));
  await assert.rejects(record("复制","failed",Promise.reject(new Error("locked"))));
  const {history}=useActivity.getState();
  assert.equal(history.length,100);
  assert.equal(history[0].failures,1);
  assert.equal(history[1].skipped,1);
  assert.equal(history[1].succeeded,1);
  assert.ok(history[1].cancelled);
});

test("dragging favorites defaults to flat, moves between groups without duplicates and preserves labels", async () => {
  const state=useStore.getState;
  useStore.setState({favorites:[]});
  state().addFavorites(["D:\\project","d:\\project\\"]);
  assert.equal(state().favorites.length,1);
  assert.equal(state().favorites[0].group,"");
  await state().renameFavoriteGroup(null,"开发组");
  assert.ok(state().settings.favoriteGroups.includes("开发组"));
  state().editFavorite("D:\\project","自定义名称","");
  state().addFavorites(["D:\\project"],"开发组");
  assert.equal(state().favorites.length,1);
  assert.equal(state().favorites[0].group,"开发组");
  state().addFavorites(["D:\\project"],"");
  assert.equal(state().favorites[0].group,"");
  assert.equal(state().favorites[0].label,"自定义名称");
  state().addFavorites(["D:\\project"],"开发组");
  state().removeFavoriteGroup("开发组");
  assert.equal(state().favorites[0].group,"");
  assert.ok(!state().settings.favoriteGroups.includes("开发组"));
});

test("folder colors and toolbar pins are independent", async () => {
  const state=useStore.getState;
  const path="d:\\project";
  const item=()=>state().pinnedFolders[path];
  state().setFolderColor(path,"#3B82F6");
  assert.equal(item().pinTopBar,false);
  assert.equal(item().pinInDir,false);
  state().pinFolder(path,item().color,true,false);
  state().setFolderColor(path,"");
  assert.ok(item().pinTopBar);
  state().setFolderColor(path,"#EC4899");
  state().unpinFolder(path,"top");
  await state().hydrate("D:\\");
  assert.equal(item().color,"#EC4899");
  assert.equal(item().pinTopBar,false);
  state().setFolderColor(path,"");
  assert.equal(item(),undefined);
});

test("toggling split keeps the right pane directory and history", () => {
  const st = useStore.getState;
  useStore.setState({ splitEnabled: false, activePane: "left" });
  st().navigate("D:/keep-right", "right");
  st().navigate("D:/keep-right/deep", "right");
  const expected = st().getActiveTab("right").path;
  st().toggleSplit();
  assert.equal(st().splitEnabled, true);
  assert.equal(st().getActiveTab("right").path, expected);
  st().toggleSplit();
  st().toggleSplit();
  assert.equal(st().getActiveTab("right").path, expected);
  useStore.setState({ splitEnabled: false, activePane: "left" });
});

test("undo stack supports delete entries and record keeps failed paths and retry meta", async () => {
  const st = useStore.getState;
  st().pushUndo({ kind: "delete", paths: ["D:////a.txt", "D:////b.txt"] });
  assert.deepEqual(st().popUndo(), { kind: "delete", paths: ["D:////a.txt", "D:////b.txt"] });
  await record("复制", "D:////dest", Promise.resolve({
    succeeded: ["D:////x"], skipped: [], errors: ["D:////y：locked"], failedPaths: ["D:////y"],
    merged: ["D:////dir"], cancelled: false, createdPaths: ["D:////dest////x"],
  }), { kind: "transfer", sources: ["D:////x", "D:////y"], destDir: "D:////dest", isMove: false, conflict: "overwrite" });
  const item = useActivity.getState().history[0];
  assert.deepEqual(item.failedPaths, ["D:////y"]);
  assert.equal(item.merged, 1);
  assert.equal(item.meta.conflict, "overwrite");
  assert.equal(item.meta.destDir, "D:////dest");
});

test("renamePlan supports regex replacement and reports invalid patterns", () => {
  const files = ["IMG_001.jpg", "IMG_002.jpg"].map((name, i) => ({ name, isDir: false, path: name }));
  const regexPlan = renamePlan(files, files, { ...initialRules, find: "^IMG_(\\d+)$", replacement: "photo_$1", regex: true });
  assert.deepEqual(regexPlan.map((r) => r.newName), ["photo_001.jpg", "photo_002.jpg"]);
  const bad = renamePlan(files, files, { ...initialRules, find: "(", replacement: "x", regex: true });
  assert.equal(bad[0].error, "正则表达式无效");
});

test("per-directory view memory restores sort order and view mode", () => {
  const st = useStore.getState;
  useStore.setState({ settings: { ...st().settings, dirView: {}, viewMode: "list" } });
  st().navigate("D:/memdir", "left");
  st().setSort("size", "left");
  st().updateSettings({ viewMode: "grid" });
  st().navigate("D:/other-place", "left");
  st().navigate("D:/memdir", "left");
  assert.equal(st().getActiveTab("left").sortBy, "size");
  assert.equal(st().settings.viewMode, "grid");
  useStore.setState({ settings: { ...st().settings, dirView: {}, viewMode: "list" } });
});

test("sync browse mirrors navigation into the other pane", () => {
  const st = useStore.getState;
  useStore.setState({ splitEnabled: true, activePane: "left" });
  st().updateSettings({ syncBrowse: true });
  st().navigate("D:/mirror-target", "left");
  assert.ok(st().getActiveTab("right").path.replace(/\\/g, "/").toLowerCase().endsWith("mirror-target"));
  st().updateSettings({ syncBrowse: false });
  useStore.setState({ splitEnabled: false, activePane: "left" });
});

test("drive root navigates up to This PC and preserves history", () => {
  const st = useStore.getState;
  st().navigate("D:\\", "left");
  st().goUp("left");
  assert.equal(st().getActiveTab("left").path, "此电脑");
  st().goBack("left");
  assert.equal(st().getActiveTab("left").path, "D:\\");
  st().goForward("left");
  assert.equal(st().getActiveTab("left").path, "此电脑");
});
