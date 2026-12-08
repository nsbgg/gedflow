# Relationships and additional person details

Open a person and choose **Relationen** to add, edit or remove a relationship.
The compact Parents, Partners and Children lists remain available, with extra
groups for guardians and other connections when needed. Use the visible Add
relationship form starts with the opened person and offers built-in and custom
types in one selector. Choose the second person; for parent/child or guardian
connections, **Swap roles** reverses their roles while keeping the opened person
first. Optional dates stay in place when roles change.
The pencil edits a complete fact; the remove button beside a
person removes only that connection and preserves the other family connections.
Each fact has a stable ID. A person can participate in several separate facts,
including several facts involving the same other person. Editing one fact does
not replace the other facts. Parent and guardian roles are explicit; selecting
participants does not infer a biological relationship from their position.
Changing only a relationship subtype preserves its shared family layout unit.
Changing participants still separates the edited unit so removed connections
cannot reappear through imported family metadata.

Built-in choices cover biological, adoptive, foster and step-parent relationships,
guardianship, partnership, marriage, separation and divorce. Start and end dates
accept original date text. Missing participants, duplicate roles and directed
parent/guardian cycles are rejected. Imported incomplete family records remain
available without being converted into newly asserted facts.

## Custom types

Use **Graph settings → Custom relationship types** in the editor or the account
tree details. Give the type a name and a connection kind: partnership, parent and
child, guardian and child, or another connection. Its stable `custom:` ID is the
stored subtype; the display name can change without rewriting every relationship.
An in-use type cannot be removed or have its connection kind changed. Remove or
change its relationships first. Custom definitions belong to the tree, including
when they are unused or when the tree contains no people.

When creating or editing a type, choose **Relation path → Custom design**
to choose a color and a width from 1 to 6 pixels. Six illustrated line patterns
are available: solid, dashed, dotted, long dash, dash-dot and dash-dot-dot.
The preview stays visible in Default mode and updates as you adjust the controls.
The reset icon beside Line color restores the standard relation gray #696969; the icon beside Line width
restores 2 px. Each reset leaves the other settings and selected pattern unchanged.
Switching between Default and Custom design retains your unsaved custom choices.
Save the type to apply its design to existing and new connections. Choose Default to restore the normal
graph appearance. These settings are included in JSON and GEDCOM exports.
Shared family trunks remain neutral when their child connections have different
designs; individual branches retain their own design. If several custom facts
share the exact same path, the first custom type in stable ID order determines
its design. Selection highlighting changes the color and increases the width while
retaining each connection's line pattern and end caps. Pattern spacing scales with
the highlighted width so dots and dashes remain distinct. Clearing the selection
restores the original color, width and spacing.

GedFlow JSON stores definitions in `tree.relationshipTypes`; relationships keep
their canonical category and subtype. GEDCOM writes standard family records and
the following extensions to preserve facts unsupported by GEDCOM 5.5.1:

- `_GEDFLOW_RELATIONSHIP_TYPE` header records preserve type definitions.
- `_GEDFLOW_RELATIONSHIPS` and `_GEDFLOW_RELATIONSHIP` header records preserve
  stable fact IDs, roles, subtypes and dates.
- `_GEDFLOW_LINK` person records preserve link labels alongside standard `WWW`.

Other genealogy programs may ignore these extensions. GedFlow restores them;
JSON remains the preferred format for carrying every GedFlow-specific detail.
When adding another tree, conflicting custom type IDs are remapped rather than
changing the meaning of either tree's existing facts.

## Person details

The editor and Add person dialog support additional typed names, occupations,
education and qualifications, other events, residences and labelled links.
Birth/death data retain their existing fields. Events and residences keep their
original dates and places. Editing an entry retains its imported annotations.
All these values survive GedFlow JSON and GEDCOM export/import. Only absolute
HTTP(S) URLs can be saved as clickable links; imported unsafe URLs are never
rendered as executable links.
