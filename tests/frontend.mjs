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
