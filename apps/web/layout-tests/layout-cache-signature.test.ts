import { describe, expect, test } from "bun:test";
import { createLayoutCacheKey, getLayoutCacheDataInput, loadCachedLayout, saveCachedLayout, stableSerializeLayoutInput } from "../src/auth/layout-cache-api";

describe("layout cache data signatures", () => {
  test("restored positioning does not reuse layouts cached by the previous engine", async () => {
    const key = await createLayoutCacheKey('guest:positioning-rollback', [], { show_all_people: true });
    const previousKey = { ...key, engineVersion: 'family-layout-v1' };
    const layout = { nodes: [], links: [], dim: { width: 10, height: 10, x_off: 0, y_off: 0 }, main_id: 'root', is_horizontal: false } as any;
    const originalWarn = console.warn;
    console.warn = () => {};
    try {
      await saveCachedLayout(previousKey, layout, { backend: false });
      expect(await loadCachedLayout(previousKey)).toEqual(layout);
      expect(await loadCachedLayout(key)).toBeNull();
    } finally {
      console.warn = originalWarn;
    }
  });
  test("ignore object property insertion order from normalization", () => {
    expect(stableSerializeLayoutInput({ id: "person", data: { label: "Ada", gender: "F" } }))
      .toBe(stableSerializeLayoutInput({ data: { gender: "F", label: "Ada" }, id: "person" }));
  });
  test("preserve array order and relationship changes", () => {
    expect(stableSerializeLayoutInput(["a", "b"])).not.toBe(stableSerializeLayoutInput(["b", "a"]));
    expect(stableSerializeLayoutInput({ rels: { parents: ["p1"] } })).not.toBe(stableSerializeLayoutInput({ rels: { parents: ["p2"] } }));
  });
  test("normalize cache identity to the same family model across layout normalization", () => {
    const imported = [{
      id: "child", data: { label: "Child", gender: "F", relations: [{ type: "birth", familyId: "fam1", personIds: ["parent", "child"] }] },
      rels: { parents: ["parent"], spouses: [], children: [] },
    }, {
      id: "parent", data: { label: "Parent", gender: "M", relations: [{ type: "birth", familyId: "fam1", personIds: ["parent", "child"] }] },
      rels: { parents: [], spouses: [], children: ["child"] },
    }];
    const normalized = imported.map((person) => ({ ...person, data: { ...person.data, _layoutCacheDecoration: true } }));
    expect(stableSerializeLayoutInput(getLayoutCacheDataInput(imported)))
      .toBe(stableSerializeLayoutInput(getLayoutCacheDataInput(normalized)));
  });
  test("exclude temporary add-person cards from the show-all solver signature", () => {
    const people = [{
      id: "root", data: { label: "Root", gender: "M", relations: [] },
      rels: { parents: [], spouses: [], children: [] },
    }, {
      id: "temporary-child", to_add: true, _new_rel_data: true,
      data: { label: "Add child", gender: "F", relations: [] },
      rels: { parents: ["root"], spouses: [], children: [] },
    }];
    const allPeopleSettings = { show_all_people: true };
    expect(stableSerializeLayoutInput(getLayoutCacheDataInput(people, allPeopleSettings)))
      .toBe(stableSerializeLayoutInput(getLayoutCacheDataInput(people.slice(0, 1), allPeopleSettings)));
    expect(stableSerializeLayoutInput(getLayoutCacheDataInput(people)))
      .not.toBe(stableSerializeLayoutInput(getLayoutCacheDataInput(people.slice(0, 1))));
  });
  test("keeps family grouping in the quality identity even when parent IDs are unchanged",()=>{
    const people=[{id:'parent',data:{relations:[{type:'birth',familyId:'original',personIds:['parent','child']}]},rels:{parents:[],spouses:[],children:['child']}},
      {id:'child',data:{relations:[{type:'birth',familyId:'original',personIds:['parent','child']}]},rels:{parents:['parent'],spouses:[],children:[]}}];
    const changed=structuredClone(people);
    changed.forEach(person=>{person.data.relations[0]!.familyId='changed';});
    expect(stableSerializeLayoutInput(getLayoutCacheDataInput(people,{show_all_people:true})))
      .not.toBe(stableSerializeLayoutInput(getLayoutCacheDataInput(changed,{show_all_people:true})));
  });
  test("keep cached layouts available in the current session when IndexedDB is unavailable", async () => {
    const key = {
      sessionId: "test-session", treeKey: "guest:current", dataSignature: "data", settingsSignature: "settings", engineVersion: "test",
    } as Parameters<typeof saveCachedLayout>[0];
    const layout = { nodes: [], links: [], dim: { width: 10, height: 10, x_off: 0, y_off: 0 }, main_id: "root", is_horizontal: false } as any;
    const originalWarn = console.warn;
    console.warn = () => {};
    try {
      await saveCachedLayout(key, layout, { backend: false });
      expect(await loadCachedLayout(key)).toBe(layout);
    } finally {
      console.warn = originalWarn;
    }
  });
});
