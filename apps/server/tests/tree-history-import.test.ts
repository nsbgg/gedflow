import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addManualPerson, createManualPerson } from "../../web/src/utils/create-person";
import { emptyPersonDraft } from "../../web/src/utils/person-draft";
import { createGedflowJson, parseGedflowJson } from "../../web/src/utils/gedflow-json";
import { removePersonFromTree } from "../../web/src/utils/delete-person";

const directory = mkdtempSync(join(tmpdir(), "gedflow-history-import-test-"));
process.env.DATABASE_URL = `file:${join(directory, "test.db").replaceAll("\\", "/")}`;
process.env.BETTER_AUTH_SECRET = "test-only-secret-never-used-outside-tests-123456";
process.env.BETTER_AUTH_URL = "http://localhost:3000";
process.env.CORS_ORIGIN = "http://localhost:3001";
process.env.NODE_ENV = "test";

const { db } = await import("@gedflow/db");
const { user } = await import("@gedflow/db/schema/auth");
const { appRouter } = await import("@gedflow/api/routers/index");
const clientDb = (db as any).$client;
const caller = appRouter.createCaller({ auth: null, session: { user: { id: "alice" } } } as any);
const document = (name: string) => ({
  format: "gedflow" as const,
  version: 3 as const,
  tree: { title: "Import test" },
  people: [{ id: "p1", gender: "U" as const, names: [{ type: "birth", value: name }], notes: [], events: [], residences: [], media: [], rawData: {} }],
  relationships: [],
  images: [],
});

beforeAll(async () => {
  for (const file of ["0000_jazzy_the_twelve.sql", "0001_session_layout_cache.sql", "0002_mcp_tokens_and_tree_revision.sql", "0003_tree_history.sql", "0004_history_objects.sql", "0005_username_auth.sql", "0006_peaceful_betty_brant.sql", "0007_blue_chronomancer.sql", "0008_broken_the_hand.sql"]) {
    await clientDb.executeMultiple(readFileSync(new URL(`../../../packages/db/src/migrations/${file}`, import.meta.url), "utf8"));
  }
  await clientDb.execute("PRAGMA foreign_keys=ON");
  await db.insert(user).values({ id: "alice", name: "Alice", email: "alice@example.test" });
});

afterAll(async () => {
  clientDb.close();
  try { rmSync(directory, { recursive: true, force: true }); }
  catch (error) {
    if (!["EBUSY", "EPERM"].includes((error as NodeJS.ErrnoException).code || "")) throw error;
  }
});

describe("GedFlow history import", () => {
  test("deletes people and normalized records, supports an empty account tree, and restores from history", async () => {
    const root = createManualPerson("Deletion root", "U");
    root.data.images = [{ id: "deletion-portrait", src: "test:image", name: "Portrait" }];
    const initial = createGedflowJson([root]);
    const tree = await caller.tree.create({ title: "Deletion test", data: initial });
    const removed = removePersonFromTree([root], root.id, root.id);
    await expect(caller.tree.update({ id: tree.id, expectedRevision: 1, operation: "delete_person", data: createGedflowJson(removed.data) })).rejects.toThrow("changed");
    expect(parseGedflowJson((await caller.tree.get({ id: tree.id }))!.data)).toHaveLength(1);
    await caller.tree.update({ id: tree.id, expectedRevision: 0, operation: "delete_person", data: createGedflowJson(removed.data) });
    const empty = await caller.tree.get({ id: tree.id });
    expect(empty!.title).toBe("Deletion test");
    expect(parseGedflowJson(empty!.data)).toEqual([]);
    const rows = await clientDb.execute({ sql: "SELECT id FROM genealogy_person WHERE tree_id = ?", args: [tree.id] });
    expect(rows.rows).toHaveLength(0);
    const history = await caller.tree.historyDetail({ treeId: tree.id, revision: 1 });
    expect(history.operation).toBe("delete_person");
    expect(history.differences).toContainEqual(expect.objectContaining({ entity: "people", id: root.id, after: null }));
    await caller.tree.historyApply({ treeId: tree.id, revision: 1, mode: "undo", expectedRevision: 1, requestId: "undo-person-deletion" });
    const restored = parseGedflowJson((await caller.tree.get({ id: tree.id }))!.data);
    expect(restored[0]!.id).toBe(root.id);
    expect(restored[0]!.data.images).toHaveLength(1);
  });

  test("saves full person details and a new relationship together with one revision", async () => {
    const selected = createManualPerson("Selected example", "U");
    const initial = createGedflowJson([selected]);
    const tree = await caller.tree.create({ title: "Full details", data: initial });
    const { person, data } = addManualPerson([selected], { ...emptyPersonDraft(), name: "New parent", gender: "NB",
      birthday: "01.02.1900", birthPlace: "Berlin", deceased: true, lifeStatus: "deceased", deathDate: "03.04.1980", notes: "Example note",
      images: [{ id: "test-image", src: "data:image/png;base64,example", name: "Portrait" }], primaryImageId: "test-image",
    }, { personId: selected.id, type: "parent", startDate: "01.01.1920" });
    const document = createGedflowJson(data);
    await expect(caller.tree.update({ id: tree.id, expectedRevision: 1, operation: "create_person", data: document })).rejects.toThrow("changed");
    const unchanged = await caller.tree.get({ id: tree.id });
    expect(parseGedflowJson(unchanged!.data)).toHaveLength(1);
    expect(unchanged!.revision).toBe(0);
    await caller.tree.update({ id: tree.id, expectedRevision: 0, operation: "create_person", data: document });
    const saved = await caller.tree.get({ id: tree.id });
    const restored = parseGedflowJson(saved!.data);
    const parent = restored.find(item => item.id === person.id)!;
    expect(parent.data).toMatchObject({ birthday: "01.02.1900", birthPlace: "Berlin", living: false,
      deathDate: "03.04.1980", notes: ["Example note"], gender: "NB", avatar: "data:image/png;base64,example" });
    expect(parent.rels.children).toEqual([selected.id]);
    expect(restored.find(item => item.id === selected.id)!.rels.parents).toEqual([person.id]);
    expect(saved!.revision).toBe(1);
    expect((await caller.tree.history({ treeId: tree.id })).entries.map(entry => entry.operation)).toEqual(["create_person", "create_tree"]);
  });

  test("adds independent people through the web save route and records the operation", async () => {
    const initial = document("Root example");
    const tree = await caller.tree.create({ title: "Root example's family tree", data: initial });
    const added = { ...initial.people[0]!, id: "independent", names: [{ type: "birth", value: "New example" }] };
    await caller.tree.update({ id: tree.id, expectedRevision: 0, operation: "create_person", data: { ...initial, people: [...initial.people, added] } });
    const saved = await caller.tree.get({ id: tree.id });
    expect(saved!.title).toBe("Root example's family tree");
    expect((saved!.data as typeof initial).people.map(person => person.id)).toEqual(["p1", "independent"]);
    const history = await caller.tree.historyDetail({ treeId: tree.id, revision: 1 });
    expect(history.operation).toBe("create_person");
    expect(history.differences).toContainEqual(expect.objectContaining({ entity: "people", id: "independent", before: null }));
  });

  test("persists additional genders in documents, normalized rows, person edits, and history", async () => {
    const initial = document("Example person");
    const tree = await caller.tree.create({ title: "Gender options", sourceFormat: "native", data: {
      ...initial, people: initial.people.map(person => ({ ...person, gender: "NB" as const })),
    } });
    const genderInStorage = async () => (await clientDb.execute({
      sql: "select gender from genealogy_person where tree_id=? order by id", args: [tree.id],
    })).rows.map((row: { gender: unknown }) => row.gender);
    expect(await genderInStorage()).toEqual(["NB"]);
    const saved = await caller.tree.get({ id: tree.id });
    expect((saved!.data as { people: Array<{ gender: string }> }).people[0]!.gender).toBe("NB");
    await caller.tree.updatePerson({ treeId: tree.id, personId: "p1", gender: "O", expectedRevision: 0, requestId: "gender-other" });
    expect(await genderInStorage()).toEqual(["O"]);
    const revision = await caller.tree.historyDetail({ treeId: tree.id, revision: 1 });
    expect(revision.differences).toContainEqual(expect.objectContaining({ field: "gender", before: "NB", after: "O" }));
    const added = await caller.tree.createPerson({ treeId: tree.id, name: "Another example", gender: "NB", expectedRevision: 1, requestId: "gender-nonbinary" });
    expect(added.person.gender).toBe("NB");
    expect((await genderInStorage()).sort()).toEqual(["NB", "O"]);
  });

  test("round-trips revisions, snapshots, and details through the tree API", async () => {
    const source = await caller.tree.create({ title: "Source tree", sourceFormat: "native", data: document("Before") as any });
    await caller.tree.update({ id: source.id, expectedRevision: 0, title: "Source tree renamed", data: document("After") as any });
    const archive = await caller.tree.historyExport({ treeId: source.id });
    expect(archive.entries).toHaveLength(2);

    const target = await caller.tree.create({ title: "Imported tree", sourceFormat: "native", data: document("After") as any });
    await caller.tree.historyImport({ treeId: target.id, archive });

    const history = await caller.tree.history({ treeId: target.id });
    expect(history.entries.map(entry => entry.operation)).toEqual(["update_tree", "create_tree", "create_tree"]);
    expect(history.currentRevision).toBe(2);
    const importedRevision = await caller.tree.historyDetail({ treeId: target.id, revision: 2 });
    expect(importedRevision.differences).toContainEqual(expect.objectContaining({
      entity: "people", label: "After", field: "names",
      before: [{ type: "birth", value: "Before" }], after: [{ type: "birth", value: "After" }],
    }));
  });
});
