const sidebarToggle = document.getElementById("sidebar-toggle");
const sidebar = document.querySelector(".sidebar");
sidebarToggle.addEventListener("click", () => {
  sidebar.classList.toggle("open");
});

// Default data for initial display
let data = [
  {
    id: "1",
    data: {
      "first name": "John",
      "last name": "Doe",
      birthday: "1980",
      gender: "M",
    },
    rels: { spouses: ["2"], children: ["3"] },
  },
  {
    id: "2",
    data: {
      "first name": "Jane",
      "last name": "Doe",
      birthday: "1982",
      gender: "F",
    },
    rels: { spouses: ["1"], children: ["3"] },
  },
  {
    id: "3",
    data: {
      "first name": "Bob",
      "last name": "Doe",
      birthday: "2005",
      gender: "M",
    },
    rels: { parents: ["1", "2"] },
  },
];

let f3Chart = f3.createChart("#FamilyChart", data);
f3Chart
  .setCardHtml()
  .setCardDisplay([["first name", "last name"], ["birthday"]]);
f3Chart.updateTree({ initial: true });



let lastGedcomParsed = null;
let lastMediaJson = null;
let lastMapped = null;
let lastRootId = null;

function getDisplayName(p) {
  return (
    (p.data["first name"] || p.data.name || "") +
    (p.data["last name"] ? " " + p.data["last name"] : "")
  ).trim() || p.id;
}

function updateRootDropdown(mapped, selectedId) {
  const select = document.getElementById("root-person-select");
  select.innerHTML = "";
  mapped.forEach((p) => {
    const opt = document.createElement("option");
    opt.value = p.id;
    opt.textContent = getDisplayName(p);
    select.appendChild(opt);
  });
  select.value = selectedId || mapped[0]?.id || "";
}

function filterRootDropdown() {
  const search = document.getElementById("root-person-search").value.toLowerCase();
  const select = document.getElementById("root-person-select");
  Array.from(select.options).forEach((opt) => {
    opt.style.display = opt.textContent.toLowerCase().includes(search) ? "" : "none";
  });
}


// Collect all ancestors (parents, grandparents, etc.) of rootId in media.json format
function collectAncestorsMediaJson(mediaJson, rootId) {
  const idMap = {};
  mediaJson.people.forEach(p => { idMap[p.id] = p; });
  // Build parent-child relationships from relationships array
  const parentMap = {};
  mediaJson.relationships.forEach(rel => {
    if (rel.type === "parent_child" && rel.parentId && rel.childId) {
      if (!parentMap[rel.childId]) parentMap[rel.childId] = [];
      parentMap[rel.childId].push(rel.parentId);
    }
  });
  const result = new Set();
  function visit(id) {
    if (!id || result.has(id)) return;
    result.add(id);
    const parents = parentMap[id] || [];
    parents.forEach(visit);
  }
  visit(rootId);
  return mediaJson.people.filter(p => result.has(p.id));
}

function renderGedcomChartFromMediaJson(mediaJson, showAll, rootId, mode = "single") {
  let debugRootId = rootId;
  // Helper: build rels for f3 from mediaJson relationships
  function buildRelsMap(people, relationships) {
    const relsMap = {};
    people.forEach(p => {
      relsMap[p.id] = { parents: [], children: [], spouses: [] };
    });
    relationships.forEach(rel => {
      if (rel.type === "parent_child" && rel.parentId && rel.childId) {
        if (relsMap[rel.childId]) relsMap[rel.childId].parents.push(rel.parentId);
        if (relsMap[rel.parentId]) relsMap[rel.parentId].children.push(rel.childId);
      }
      if (rel.type === "partner" && rel.person1Id && rel.person2Id) {
        if (relsMap[rel.person1Id]) relsMap[rel.person1Id].spouses.push(rel.person2Id);
        if (relsMap[rel.person2Id]) relsMap[rel.person2Id].spouses.push(rel.person1Id);
      }
    });
    // Ensure all rels are arrays of valid IDs
    const validIds = new Set(people.map(p => p.id));
    Object.keys(relsMap).forEach(id => {
      ["parents", "children", "spouses"].forEach(key => {
        relsMap[id][key] = (relsMap[id][key] || []).filter(relId => validIds.has(relId));
      });
    });
    return relsMap;
  }

  // If showAll is false, show root and all ancestors
  if (!showAll) {
    const root = rootId || mediaJson.people[0]?.id;
    debugRootId = root;
    const ancestors = collectAncestorsMediaJson(mediaJson, root);
    const relsMap = buildRelsMap(ancestors, mediaJson.relationships);
    let mapped = ancestors.map((p) => ({
      id: p.id,
      data: {
        "first name": p.names?.[0]?.given || "",
        "last name": p.names?.[0]?.surname || "",
        birthday: p.birth?.date?.start || "",
        gender: p.gender === "male" ? "M" : (p.gender === "female" ? "F" : "U"),
      },
      rels: relsMap[p.id] || { parents: [], children: [], spouses: [] },
    }));
    // Debug log
    console.log('[ancestor mode] mapped:', mapped);
    mapped.forEach(p => {
      if (!Array.isArray(p.rels.parents) || !Array.isArray(p.rels.children)) {
        console.warn('[ancestor mode] rels not arrays for', p.id, p.rels);
      }
    });
    lastMapped = mapped;
    updateRootDropdown(mapped, debugRootId || mapped[0]?.id);
    lastRootId = debugRootId || mapped[0]?.id;
    document.getElementById("root-person-select").value = lastRootId;
    const chartContainer = document.getElementById("FamilyChart");
    chartContainer.innerHTML = "";
    f3Chart = f3.createChart("#FamilyChart", mapped);
    f3Chart
      .setCardHtml()
      .setCardDisplay([["first name", "last name"], ["birthday"]]);
    f3Chart.updateTree({ initial: true });
    return;
  } else {
    // Show everyone: traverse the entire relationship graph from the first person
    const relsMap = buildRelsMap(mediaJson.people, mediaJson.relationships);
    // Build a graph of connections (parent_child and partner)
    const graph = {};
    mediaJson.people.forEach(p => { graph[p.id] = new Set(); });
    mediaJson.relationships.forEach(rel => {
      if (rel.type === "parent_child" && rel.parentId && rel.childId) {
        graph[rel.parentId]?.add(rel.childId);
        graph[rel.childId]?.add(rel.parentId);
      }
      if (rel.type === "partner" && rel.person1Id && rel.person2Id) {
        graph[rel.person1Id]?.add(rel.person2Id);
        graph[rel.person2Id]?.add(rel.person1Id);
      }
    });
    // Traverse all connected people from the first person
    const visited = new Set();
    function visitAll(id) {
      if (!id || visited.has(id)) return;
      visited.add(id);
      (graph[id] || []).forEach(visitAll);
    }
    const startId = mediaJson.people[0]?.id;
    visitAll(startId);
    // If any people are not reachable, add them too (disconnected components)
    mediaJson.people.forEach(p => visited.add(p.id));
    let mapped = mediaJson.people.filter(p => visited.has(p.id)).map((p) => ({
      id: p.id,
      data: {
        "first name": p.names?.[0]?.given || "",
        "last name": p.names?.[0]?.surname || "",
        birthday: p.birth?.date?.start || "",
        gender: p.gender === "male" ? "M" : (p.gender === "female" ? "F" : "U"),
      },
      rels: relsMap[p.id] || { parents: [], children: [], spouses: [] },
    }));
    // Debug log
    console.log('[show all mode] mapped:', mapped);
    mapped.forEach(p => {
      if (!Array.isArray(p.rels.parents) || !Array.isArray(p.rels.children)) {
        console.warn('[show all mode] rels not arrays for', p.id, p.rels);
      }
    });
    // Forest mode: show all people in a single chart
    lastMapped = mapped;
    updateRootDropdown(mapped, mapped[0]?.id);
    lastRootId = mapped[0]?.id;
    document.getElementById("root-person-select").value = lastRootId;
    const chartContainer = document.getElementById("FamilyChart");
    chartContainer.innerHTML = "";
    f3Chart = f3.createChart("#FamilyChart", mapped);
    f3Chart.setCardHtml().setCardDisplay([["first name", "last name"], ["birthday"]]);
    f3Chart.updateTree({ initial: true });
    return;
  }
}


// --- GEDCOM to new media.json structure converter ---
function gedcomToMediaJsonStructure(parsedGedcom) {
  // Minimal mapping for demo; extend as needed for full fidelity
  const today = new Date().toISOString().slice(0, 10);
  // --- Build mapping from GEDCOM ID to new person ID ---
  const gedcomIdToPersonId = {};
  parsedGedcom.forEach((p, idx) => {
    gedcomIdToPersonId[p.id] = `person_${idx + 1}`;
  });
  // --- Relationships ---
  // For demo: parent-child and spouse relationships
  const relationships = [];
  parsedGedcom.forEach((p, idx) => {
    const thisPersonId = gedcomIdToPersonId[p.id];
    // Parents
    (p.rels.parents || []).forEach(parentGedcomId => {
      const parentPersonId = gedcomIdToPersonId[parentGedcomId];
      if (parentPersonId) {
        relationships.push({
          id: `rel_${relationships.length + 1}`,
          type: "parent_child",
          subtype: "biological",
          parentId: parentPersonId,
          childId: thisPersonId,
          startDate: null,
          endDate: null,
          certainty: "confirmed",
          sourceIds: []
        });
      }
    });
    // Spouses
    (p.rels.spouses || []).forEach(spouseGedcomId => {
      const spousePersonId = gedcomIdToPersonId[spouseGedcomId];
      if (spousePersonId && spousePersonId > thisPersonId) { // avoid duplicates
        relationships.push({
          id: `rel_${relationships.length + 1}`,
          type: "partner",
          subtype: "marriage",
          person1Id: thisPersonId,
          person2Id: spousePersonId,
          startDate: null,
          endDate: null,
          status: "unknown",
          childrenIds: [],
          sourceIds: [],
          certainty: "unknown",
          notes: []
        });
      }
    });
  });

  // --- Places ---
  // For demo: collect unique placeText from people
  const placeMap = {};
  parsedGedcom.forEach((p, idx) => {
    if (p.data.place) {
      placeMap[p.data.place] = {
        id: `place_${Object.keys(placeMap).length + 1}`,
        name: p.data.place,
        fullName: p.data.place,
        type: "unknown",
        country: "",
        region: "",
        latitude: null,
        longitude: null,
        historicNames: []
      };
    }
  });
  const places = Object.values(placeMap);

  // --- Sources ---
  // For demo: placeholder source for each person
  const sources = parsedGedcom.map((p, idx) => ({
    id: `source_${idx + 1}`,
    type: "unknown",
    title: `Source for ${p.data["first name"] || p.data.name || p.id}`,
    citation: "",
    repositoryId: null,
    url: null,
    quality: "unknown",
    notes: ""
  }));

  // --- Repositories ---
  // For demo: one placeholder repository
  const repositories = [
    {
      id: "repo_001",
      name: "Imported Repository",
      type: "archive",
      location: "",
      url: null
    }
  ];

  // --- Enums ---
  const enums = {
    personNameTypes: ["birth", "married", "also_known_as", "nickname", "legal", "religious", "custom"],
    genderTypes: ["male", "female", "non_binary", "unknown", "other"],
    eventTypes: ["birth", "death", "burial", "occupation", "residence", "custom"],
    relationshipTypes: ["parent_child", "partner", "sibling", "custom"],
    relationshipSubtypes: ["biological", "marriage", "custom"],
    datePrecision: ["day", "month", "year", "range", "unknown"],
    dateQualifiers: ["exact", "about", "estimated", "calculated", "before", "after", "between", "from", "to", "beginning", "middle", "end", "unknown"]
  };

  return {
    schemaVersion: "1.0.0",
    tree: {
      id: "tree_001",
      title: "Imported GEDCOM Tree",
      sourceFormat: "GEDCOM",
      sourceGedcomVersion: "5.5.1",
      createdAt: today,
      updatedAt: today
    },
    dateFormat: {
      storage: "ISO-8601 date strings",
      formats: ["YYYY", "YYYY-MM", "YYYY-MM-DD"],
      rangeFields: ["start", "end"],
      qualifiers: ["exact", "about", "estimated", "calculated", "before", "after", "between", "from", "to", "beginning", "middle", "end", "unknown"]
    },
    people: parsedGedcom.map((p, idx) => {
      // GEDCOM names are often in the format: "John /Doe/"
      let given = "", surname = "", rawName = p.data.name || "";
      if (rawName.includes("/")) {
        // e.g. "John /Doe/" or "John /Doe/ Jr."
        const parts = rawName.split("/");
        given = parts[0].trim();
        surname = (parts[1] || "").trim();
      } else {
        given = p.data["first name"] || rawName;
        surname = p.data["last name"] || "";
      }
      return {
        id: `person_${idx + 1}`,
        gedcomId: p.id,
        names: [
          {
            type: "birth",
            given,
            middle: "",
            surname,
            prefix: null,
            suffix: null,
            nickname: null,
            fromDate: null,
            toDate: null
          }
        ],
        gender: p.data.gender === "M" ? "male" : (p.data.gender === "F" ? "female" : "unknown"),
        isLiving: false,
        birth: {
          date: { start: p.data.birthday || null, end: p.data.birthday || null, precision: "day", qualifier: "exact", original: p.data.birthday || null },
          placeId: null,
          placeText: null,
          sourceIds: []
        },
        death: null,
        burial: null,
        livingPlaces: [],
        events: [],
        images: [],
        notes: [],
        sourceIds: [sources[idx]?.id],
        customFields: {}
      };
    }),
    relationships,
    places,
    sources,
    repositories,
    enums
  };
}


// --- Convert media.json to family-chart JSON format ---
function mediaJsonToFamilyChartJson(mediaJson) {
  // Map people to nodes
  const nodes = mediaJson.people.map(p => {
      const id = p.id;
      const first = p.names?.[0]?.given || "";
      const last = p.names?.[0]?.surname || "";
      const label = (first + " " + last).trim() || id;
      const data = {
        "first name": first,
        "last name": last,
        label,
        birthday: p.birth?.date?.start || "",
        gender: p.gender === "male" ? "M" : (p.gender === "female" ? "F" : "U"),
        avatar: p.images?.[0]?.url || ""
      };
    return { id, data, rels: { parents: [], children: [], spouses: [] } };
  });
  // Build id map
  const idMap = {};
  nodes.forEach(n => { idMap[n.id] = n; });
  // Fill rels from relationships, always ensure arrays
  mediaJson.relationships.forEach(rel => {
    if (rel.type === "parent_child" && rel.parentId && rel.childId) {
      console.log(rel);
      if (!idMap[rel.childId]) {
        console.warn('[familyChartJson] Missing childId in people:', rel.childId, rel);
        return;
      }
      if (!idMap[rel.parentId]) {
        console.warn('[familyChartJson] Missing parentId in people:', rel.parentId, rel);
        return;
      }
      if (!idMap[rel.childId].rels.parents) idMap[rel.childId].rels.parents = [];
      if (!idMap[rel.parentId].rels.children) idMap[rel.parentId].rels.children = [];
      idMap[rel.childId].rels.parents.push(rel.parentId);
      idMap[rel.parentId].rels.children.push(rel.childId);
    }
    if (rel.type === "partner" && rel.person1Id && rel.person2Id) {
      if (!idMap[rel.person1Id]) {
        console.warn('[familyChartJson] Missing person1Id in people:', rel.person1Id, rel);
        return;
      }
      if (!idMap[rel.person2Id]) {
        console.warn('[familyChartJson] Missing person2Id in people:', rel.person2Id, rel);
        return;
      }
      if (!idMap[rel.person1Id].rels.spouses) idMap[rel.person1Id].rels.spouses = [];
      if (!idMap[rel.person2Id].rels.spouses) idMap[rel.person2Id].rels.spouses = [];
      idMap[rel.person1Id].rels.spouses.push(rel.person2Id);
      idMap[rel.person2Id].rels.spouses.push(rel.person1Id);
    }
  });
  // Remove duplicates and ensure arrays for all rels
  const validIds = new Set(nodes.map(n => n.id));
  nodes.forEach(n => {
    ["parents", "children", "spouses"].forEach(key => {
      if (!Array.isArray(n.rels[key])) n.rels[key] = [];
      // Remove duplicates, falsy, and invalid references
      n.rels[key] = Array.from(new Set(n.rels[key].filter(x => !!x && validIds.has(x))));
    });
  });
  return nodes;
}

// --- Updated GEDCOM import logic ---

document.getElementById("gedcom-upload").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const text = await file.text();
  const { parseGedcom } = await import("./src/utils/gedcom.ts");
  const parsed = parseGedcom(text);
  lastGedcomParsed = parsed;
  // Convert to media.json structure
  const mediaJsonStruct = gedcomToMediaJsonStructure(parsed);
  lastMediaJson = mediaJsonStruct;
  // Save media.json to localStorage
  localStorage.setItem('mediaJson', JSON.stringify(mediaJsonStruct));
  // Convert to family-chart JSON format
  const familyChartJson = mediaJsonToFamilyChartJson(mediaJsonStruct);
  localStorage.setItem('familyChartJson', JSON.stringify(familyChartJson));

  // Default: show everyone in one big tree
  const showAll = true;
  renderGedcomChartFromMediaJson(mediaJsonStruct, showAll, null);
});

// --- Bigtree demo create function ---
function createBigTree(data) {
  const f3Chart = f3.createChart('#FamilyChart', data)
    .setTransitionTime(1000)
    .setCardXSpacing(250)
    .setCardYSpacing(150);

  f3Chart.setCardHtml()
    .setCardDisplay([["label"]])
    .setCardDim({h:70});

  f3Chart.updateMainId('Q43274'); // Charles III
  f3Chart.updateTree({initial: true});

  // Random person button
  d3.select(document.querySelector("#FamilyChart"))
    .append("button")
    .text("Random Person")
    .attr("style", "position: absolute; top: 10px; right: 10px; z-index: 1000;")
    .on("click", () => {
      const random_person = data[Math.floor(Math.random() * data.length)];
      const person_id = random_person["id"];
      f3Chart.updateMainId(person_id);
      f3Chart.updateTree({initial: false});
    });

  // Search dropdown
  const all_select_options = [];
  data.forEach(d => {
    if (all_select_options.find(d0 => d0.value === d["id"])) return;
    all_select_options.push({label: `${d.data["label"]}`, value: d["id"]});
  });
  const search_cont = d3.select(document.querySelector("#FamilyChart")).append("div")
    .attr("style", "position: absolute; top: 10px; left: 10px; width: 150px; z-index: 1000;")
    .on("focusout", () => {
      setTimeout(() => {
        if (!search_cont.node().contains(document.activeElement)) {
          updateDropdown([]);
        }
      }, 200);
    });
  const search_input = search_cont.append("input")
    .attr("style", "width: 100%;")
    .attr("type", "text")
    .attr("placeholder", "Search")
    .on("focus", activateDropdown)
    .on("input", activateDropdown);

  const dropdown = search_cont.append("div").attr("style", "overflow-y: auto; max-height: 300px; background-color: #000;")
    .attr("tabindex", "0")
    .on("wheel", (e) => {
      e.stopPropagation();
    });

  function activateDropdown() {
    const search_input_value = search_input.property("value");
    const filtered_options = all_select_options.filter(d => d.label.toLowerCase().includes(search_input_value.toLowerCase()));
    updateDropdown(filtered_options);
  }

  function updateDropdown(filtered_options) {
    dropdown.selectAll("div").data(filtered_options).join("div")
      .attr("style", "padding: 5px;cursor: pointer;border-bottom: .5px solid currentColor;")
      .on("click", (e, d) => {
        f3Chart.updateMainId(d.value);
        f3Chart.updateTree({initial: true});
      })
      .text(d => d.label);
  }
}

// --- Render with family-chart ---
function create(data) {
  const cont = document.querySelector("#FamilyChart");
  cont.innerHTML = "";
  const store = f3.createStore({
    data,
    node_separation: 250,
    level_separation: 150,
    ancestry_depth: 1,
    progeny_depth: 1
  });
  const svg = f3.createSvg(cont);
  const Card = f3.elements.CardSvg({
    svg,
    card_dim: {w:220,h:70,text_x:75,text_y:15,img_w:60,img_h:60,img_x:5,img_y:5},
    card_display: [d => `${d.data["first name"]} ${d.data["last name"]}`],
    mini_tree: true,
    link_break: false,
    onCardClick: (e, d) => {
      store.updateMainId(d.data.id);
      store.updateTree({});
    }
  });
  store.setOnUpdate(props => f3.view(store.getTree(), svg, Card, props || {}));
  store.updateTree({initial: true});
}


document.getElementById("root-person-select").addEventListener("change", (e) => {
  if (lastMediaJson && lastMapped) {
    lastRootId = e.target.value;
    renderGedcomChartFromMediaJson(lastMediaJson, true, lastRootId);
  }
});

document.getElementById("root-person-search").addEventListener("input", filterRootDropdown);
// Export as media.json logic
document.getElementById("export-media-json").addEventListener("click", () => {
  // Use lastGedcomParsed for export if available
  let exportStruct = null;
  if (lastGedcomParsed) {
    exportStruct = gedcomToMediaJsonStructure(lastGedcomParsed);
  } else if (lastMapped) {
    // fallback: wrap lastMapped as people array, fill other fields minimally
    const today = new Date().toISOString().slice(0, 10);
    exportStruct = {
      schemaVersion: "1.0.0",
      tree: {
        id: "tree_001",
        title: "Exported Tree",
        sourceFormat: "manual",
        sourceGedcomVersion: "",
        createdAt: today,
        updatedAt: today
      },
      dateFormat: {
        storage: "ISO-8601 date strings",
        formats: ["YYYY", "YYYY-MM", "YYYY-MM-DD"],
        rangeFields: ["start", "end"],
        qualifiers: ["exact", "about", "estimated", "calculated", "before", "after", "between", "from", "to", "beginning", "middle", "end", "unknown"]
      },
      people: lastMapped.map((p, idx) => ({
        id: p.id,
        gedcomId: p.id,
        names: [
          {
            type: "birth",
            given: p.data["first name"] || p.data.name || "",
            middle: "",
            surname: p.data["last name"] || "",
            prefix: null,
            suffix: null,
            nickname: null,
            fromDate: null,
            toDate: null
          }
        ],
        gender: p.data.gender === "M" ? "male" : (p.data.gender === "F" ? "female" : "unknown"),
        isLiving: false,
        birth: {
          date: { start: p.data.birthday || null, end: p.data.birthday || null, precision: "day", qualifier: "exact", original: p.data.birthday || null },
          placeId: null,
          placeText: null,
          sourceIds: []
        },
        death: null,
        burial: null,
        livingPlaces: [],
        events: [],
        images: [],
        notes: [],
        sourceIds: [],
        customFields: {}
      })),
      relationships: [],
      places: [],
      sources: [],
      repositories: [
        {
          id: "repo_001",
          name: "Exported Repository",
          type: "archive",
          location: "",
          url: null
        }
      ],
      enums: {
        personNameTypes: ["birth", "married", "also_known_as", "nickname", "legal", "religious", "custom"],
        genderTypes: ["male", "female", "non_binary", "unknown", "other"],
        eventTypes: ["birth", "death", "burial", "occupation", "residence", "custom"],
        relationshipTypes: ["parent_child", "partner", "sibling", "custom"],
        relationshipSubtypes: ["biological", "marriage", "custom"],
        datePrecision: ["day", "month", "year", "range", "unknown"],
        dateQualifiers: ["exact", "about", "estimated", "calculated", "before", "after", "between", "from", "to", "beginning", "middle", "end", "unknown"]
      }
    };
  } else {
    alert("No data loaded to export.");
    return;
  }

  const exportJson = JSON.stringify(exportStruct, null, 2);
  const blob = new Blob([exportJson], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "media.json";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 100);
});
