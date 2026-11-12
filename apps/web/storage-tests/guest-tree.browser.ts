import type { Data } from "../src/types/data";
import { deleteGuestTree, loadGuestTree, saveGuestTree, touchGuestTree } from "../src/storage/guest-tree";

// Run in an isolated browser context: this exercises real IndexedDB transactions.
export async function checkConcurrentGuestActivity() {
  const people = (gender: "NB" | "O"): Data => [{
    id: "storage-test-person",
    data: { name: "Example person", gender },
    rels: { parents: [], spouses: [], children: [] },
  }];
  try {
    for (let attempt = 0; attempt < 10; attempt++) {
      await saveGuestTree(people("NB"), "storage-test-person");
      await Promise.all([
        saveGuestTree(people("O"), "storage-test-person", undefined, "update_person"),
        touchGuestTree(),
      ]);
      const saved = await loadGuestTree();
      if (saved?.data[0]?.data.gender !== "O" || saved.history?.at(-1)?.after[0]?.data.gender !== "O") {
        throw new Error("Activity refresh overwrote the latest person edit or history");
      }
    }
  } finally {
    await deleteGuestTree();
  }
}
