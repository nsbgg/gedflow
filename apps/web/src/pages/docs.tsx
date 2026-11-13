import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { SiteFooter, SiteHeader } from "../components/site-chrome";

const pages = [
  ["Overview", "/docs"],
  ["File format", "/docs/format"],
  ["Editor", "/docs/editor"],
  ["History", "/docs/history"],
  ["Accounts & security", "/docs/accounts"],
  ["Sharing", "/docs/sharing"],
  ["MCP integration", "/docs/mcp"],
  ["Self-hosting", "/docs/self-hosting"],
] as const;

export function DocsLayout({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <main className="gedflow-docs">
      <SiteHeader />
      <div className="docs-layout">
        <aside className="docs-nav" aria-label="Documentation pages">
          <span className="docs-kicker">Documentation</span>
          {pages.map(([label, to]) => <Link key={to} to={to}>{label}</Link>)}
        </aside>
        <article className="docs-article">
          <span className="docs-kicker">GedFlow · Guide</span>
          <h1>{title}</h1>
          <p className="docs-intro">{intro}</p>
          {children}
        </article>
      </div>
      <SiteFooter />
    </main>
  );
}

export function DocsHomePage() {
  return <DocsLayout title="Build a family tree that stays yours." intro="Learn how GedFlow stores family records, how to work with the editor, and how revisions help you review changes.">
    <div className="docs-card-grid">
      <Link to="/docs/format"><span>01 / DATA</span><strong>GedFlow file format</strong><small>Version 3 · .gedflow.json</small></Link>
      <Link to="/docs/editor"><span>02 / EDITING</span><strong>Working in the editor</strong><small>People, relationships, and imports</small></Link>
      <Link to="/docs/history"><span>03 / HISTORY</span><strong>Revisions and restore</strong><small>Review a change and return to an earlier state</small></Link>
      <Link to="/docs/mcp"><span>04 / INTEGRATIONS</span><strong>Connect an MCP client</strong><small>Private access to your saved family trees</small></Link>
      <Link to="/docs/self-hosting"><span>05 / DEPLOYMENT</span><strong>Self-host GedFlow</strong><small>Run the web app and API on your infrastructure</small></Link>
      <Link to="/docs/accounts"><span>06 / ACCOUNT</span><strong>Accounts and security</strong><small>Sign-in, recovery, passkeys and your data</small></Link>
      <Link to="/docs/sharing"><span>07 / COLLABORATION</span><strong>Share a private tree</strong><small>Invitations, roles and live editing</small></Link>
    </div>
    <p>GedFlow is a visual family-tree editor. You can explore a graph, edit people and relationships, and save or export your family data.</p>
    <Link className="docs-primary-link" to="/editor">Open the editor <span aria-hidden="true">↗</span></Link>
  </DocsLayout>;
}

export function FormatDocsPage() {
  return <DocsLayout title="The .gedflow.json format" intro="A portable, readable JSON format for GedFlow family trees. Current format version: 3.">
    <h2>Document structure</h2>
    <p>A file contains a format identifier, a version number, short product metadata, people, relationships, and image references. It may also include the saved graph layout and an archive of the tree’s revision history.</p>
    <pre className="docs-code"><code>{`{
  "format": "gedflow",
  "version": 3,
  "about": {
    "application": "GedFlow",
    "format": "GedFlow JSON",
    "description": "An open JSON format for family trees, including people, relationships, and image references.",
    "website": "https://example.com/gedflow/"
  },
  "tree": { "title": "My family tree" },
  "people": [],
  "relationships": [],
  "images": [],
  "layout": { "…": "saved positions and connection paths" },
  "history": { "version": 1, "entries": [ "…" ] }
}`}</code></pre>
    <h2>Top-level fields</h2>
    <div className="docs-table-wrap"><table className="docs-field-table"><thead><tr><th>Field</th><th>Type / requirement</th><th>Description</th></tr></thead><tbody>
      <tr><th scope="row"><code>format</code></th><td>Required · string</td><td>Identifies this document as a GedFlow file. Fixed value <code>gedflow</code>.</td></tr>
      <tr><th scope="row"><code>version</code></th><td>Required · number</td><td>Format version. Current exports use <code>3</code>.</td></tr>
      <tr><th scope="row"><code>about</code></th><td>Required · object</td><td>Metadata: <code>application</code> and <code>format</code> are fixed labels; <code>description</code> is non-empty text and <code>website</code> is a URL.</td></tr>
      <tr><th scope="row"><code>tree</code></th><td>Object</td><td>Tree metadata. Documented field: <code>title</code>. Extra fields may not survive a round trip.</td></tr>
      <tr><th scope="row"><code>people</code></th><td>Required · array</td><td>Person records. See the person field reference below.</td></tr>
      <tr><th scope="row"><code>relationships</code></th><td>Required · array</td><td>Relationship records connecting people.</td></tr>
      <tr><th scope="row"><code>images</code></th><td>Array · defaults to []</td><td>Image records, including embedded data URLs or external references.</td></tr>
      <tr><th scope="row"><code>layout</code></th><td>Optional · object</td><td>Saved graph positions, visible people, layout direction, and connection paths. Restored on import when the layout matches the tree.</td></tr>
      <tr><th scope="row"><code>history</code></th><td>Optional · object</td><td>Version 1 revision archive with revision metadata and before/after tree snapshots. Restored on import when included and valid.</td></tr>
    </tbody></table></div>
    <pre className="docs-code docs-schema"><code>{`{
  "format": "gedflow",                    // required; fixed value
  "version": 3,                            // required; current export version
  "about": {                               // required metadata
    "application": "GedFlow",             // fixed value
    "format": "GedFlow JSON",             // fixed value
    "description": "<non-empty string>",
    "website": "<URL>"
  },
  "tree": {
    "title": "<non-empty string>"         // documented tree field
  },
  "people": [ /* one or more person records; see below */ ],
  "relationships": [ /* zero or more relationship records */ ],
  "images": [ /* optional on input; defaults to [] */ ],
  "layout": { /* optional saved positions and connection paths */ },
  "history": { /* optional revision archive with before/after snapshots */ }
}`}</code></pre>
    <p>Extra fields on <code>tree</code> are not guaranteed to survive import and export.</p>

    <h2>Person fields</h2>
    <p>Each person requires the core fields shown here. IDs must be unique within the document.</p>
    <div className="docs-table-wrap"><table className="docs-field-table"><thead><tr><th>Field</th><th>Type / requirement</th><th>Description</th></tr></thead><tbody>
      <tr><th scope="row"><code>id</code></th><td>Required · string</td><td>Unique person identifier used by relationships and image references.</td></tr>
      <tr><th scope="row"><code>externalId</code></th><td>Optional · string</td><td>Identifier from another system.</td></tr>
      <tr><th scope="row"><code>gender</code></th><td>Required · M | F | NB | O | U</td><td>GedFlow gender value: male, female, non-binary, other, or unknown/unspecified.</td></tr>
      <tr><th scope="row"><code>isLiving</code></th><td>Optional · boolean</td><td>Whether the person is living.</td></tr>
      <tr><th scope="row"><code>names</code></th><td>Required · array</td><td>Name records: required string <code>value</code> and <code>type</code>; optional string <code>original</code>.</td></tr>
      <tr><th scope="row"><code>notes</code></th><td>Required · string[]</td><td>Free-form notes.</td></tr>
      <tr><th scope="row"><code>events</code></th><td>Required · array</td><td>Event objects require string <code>type</code>. Other fields are open-ended; common examples: <code>date</code>, <code>place</code>, <code>notes</code>, and <code>sources</code>.</td></tr>
      <tr><th scope="row"><code>residences</code>, <code>media</code></th><td>Required · arrays</td><td>Open-ended records for residence and media details.</td></tr>
      <tr><th scope="row"><code>rawData</code></th><td>Required · object</td><td>Imported or custom fields retained as source data.</td></tr>
    </tbody></table></div>
    <h3>Simpsons tree example: Bart Simpson</h3>
    <p>This compact record shows how a person entry and a birth event fit together. Other event keys can hold dates, places, notes, and sources.</p>
    <pre className="docs-code docs-schema"><code>{`{
  "id": "Bart_Simpson",
  "gender": "M",
  "names": [{ "value": "Bart Simpson", "type": "birth" }],
  "notes": [],
  "events": [{ "type": "birth", "date": "1 APR" }],
  "residences": [],
  "media": [],
  "rawData": {}
}`}</code></pre>
    <pre className="docs-code docs-schema"><code>{`{
  "id": "<unique person ID>",
  "externalId": "<string>",             // optional; another system's ID
  "gender": "<M | F | NB | O | U>",      // required; NB = non-binary, O = other
  "isLiving": true,                       // optional boolean
  "names": [                              // required array
    {
      "value": "<display name>",         // string
      "type": "birth",                   // string, for example birth
      "original": "<source-form name>"    // optional string
    }
  ],
  "notes": ["<string>"],                  // required array of strings
  "events": [                             // required array
    {
      "type": "<string>",                // required; other keys are open-ended
      "date": "<date>",
      "place": "<place>",
      "notes": ["<string>"],
      "sources": ["<source>"]
    }
  ],
  "residences": [{ "...": "<open-ended data>" }],
  "media": [{ "...": "<open-ended data>" }],
  "rawData": { "...": "<imported/custom fields>" }
}`}</code></pre>
    <p><code>events</code>, <code>residences</code>, <code>media</code>, and <code>rawData</code> retain source-specific details. Event examples above are common conventions; only <code>type</code> is required by the event shape.</p>
    <h3>Gender in GEDCOM exports</h3>
    <p>GedFlow preserves all five gender options in its JSON files. When exporting GEDCOM 5.5.1, Non-binary and Other use <code>SEX U</code> plus the GedFlow extension <code>_GEDFLOW_GENDER NB</code> or <code>_GEDFLOW_GENDER O</code>. GedFlow restores that extension on import, regardless of its position relative to <code>SEX</code>. Other genealogy applications may not recognize the extension. These identity values are separate from GEDCOM 7’s <code>SEX X</code> value for intersex people. See the <a href="https://gedcom.io/changelog/" target="_blank" rel="noreferrer">FamilySearch GEDCOM guidance</a>.</p>

    <h2>Relationship fields</h2>
    <p>Each relationship requires the fields below. IDs in <code>personIds</code> and <code>childIds</code> must refer to people in the same document.</p>
    <div className="docs-table-wrap"><table className="docs-field-table"><thead><tr><th>Field</th><th>Type / requirement</th><th>Description</th></tr></thead><tbody>
      <tr><th scope="row"><code>id</code></th><td>Required · string</td><td>Unique relationship identifier.</td></tr>
      <tr><th scope="row"><code>type</code></th><td>Required · enum</td><td><code>partner</code>, <code>parent_child</code>, <code>guardian</code>, or <code>other</code>.</td></tr>
      <tr><th scope="row"><code>personIds</code>, <code>childIds</code></th><td>Required · string[]</td><td>Participant/parent IDs and child IDs. Each ID must reference a person in this document.</td></tr>
      <tr><th scope="row"><code>subtype</code>, <code>startDate</code>, <code>endDate</code></th><td>Optional · strings</td><td>Additional relationship detail and date bounds.</td></tr>
      <tr><th scope="row"><code>events</code></th><td>Required · array</td><td>Open-ended relationship event data.</td></tr>
      <tr><th scope="row"><code>source</code></th><td>Required · enum</td><td><code>gedcom</code>, <code>json</code>, <code>inferred</code>, or <code>user</code>.</td></tr>
      <tr><th scope="row"><code>customData</code></th><td>Optional · object</td><td>Additional application-specific data.</td></tr>
    </tbody></table></div>
    <pre className="docs-code docs-schema"><code>{`{
  "id": "<relationship ID>",
  "type": "<partner | parent_child | guardian | other>",
  "personIds": ["<person ID>"],          // participants or parents
  "childIds": ["<person ID>"],            // children; empty when not applicable
  "subtype": "<string>",                 // optional detail
  "startDate": "<date>",                 // optional
  "endDate": "<date>",                   // optional
  "events": [ /* open-ended event data */ ],
  "source": "<gedcom | json | inferred | user>",
  "customData": { "...": "<additional data>" } // optional
}`}</code></pre>

    <h2>Image fields</h2>
    <div className="docs-table-wrap"><table className="docs-field-table"><thead><tr><th>Field</th><th>Type / requirement</th><th>Description</th></tr></thead><tbody>
      <tr><th scope="row"><code>id</code></th><td>Required · string</td><td>Unique image identifier.</td></tr>
      <tr><th scope="row"><code>personId</code></th><td>Optional · string</td><td>Person associated with this image.</td></tr>
      <tr><th scope="row"><code>src</code></th><td>Required · string</td><td>Image URL, relative path, or data URL.</td></tr>
      <tr><th scope="row"><code>name</code>, <code>mimeType</code></th><td>Optional · strings</td><td>Human-readable image name and media type, such as <code>image/jpeg</code>.</td></tr>
    </tbody></table></div>
    <pre className="docs-code docs-schema"><code>{`{
  "id": "<non-empty image ID>",
  "personId": "<person ID>",            // optional
  "src": "<URL, relative path, or data URL>",
  "name": "<human-readable name>",       // optional
  "mimeType": "image/jpeg"               // optional
}`}</code></pre>
    <p>Uploaded images use data URLs and can be stored in the same file. External URLs and relative paths remain references; the referenced files must still be available.</p>
    <h2>Import and export</h2>
    <p>When adding a file to an existing tree, incoming identities are separated from existing records and the combined graph is arranged again. Only opening the file as another tree restores its saved layout and history. Additional imports keep the current tree history instead. See <Link to="/docs/editor">Working in the editor</Link> for the import choices.</p>
    <p>The editor can import GEDCOM and GedFlow JSON files, including older GedFlow versions 1 and 2. Exports use version 3. In the GedFlow export dialog, choose whether to include saved positioning (including connection paths), revision history, or both. Positioning is enabled by default for trees with 200 or more people; history is off by default. Importing a GedFlow file automatically restores any included, compatible positioning and valid revision history. GEDCOM files do not carry these GedFlow-specific extras.</p>
  </DocsLayout>;
}

export function EditorDocsPage() {
  return <DocsLayout title="Edit a tree in context." intro="The graph is the working surface: select a person to view details, then edit their information or relationships in the side panel.">
    <h2>Start with a family file</h2><p>Open <Link to="/editor">the editor</Link> and import a GEDCOM or GedFlow file from the File tab. Opening a GedFlow file as another tree restores included positioning and revision history automatically. You can also explore the example tree.</p>
    <h3>Add another family tree</h3><p>If a tree is already open, choose Add to current tree to import additional people as separate family groups. Existing people, the root person, tree name, and current version history are kept. Incoming person, family, and image IDs are given separate identities, so reused GEDCOM IDs cannot overwrite existing records. Importing the same file again adds another copy; people are not merged automatically.</p>
    <p>The combined graph is arranged again and saved in the current guest or account tree. Select a person and use the Relations tab to connect them to someone from the imported group. Undo this change in version history removes the additional import. Saved positions and history from the second file are not applied to the combined tree. Choose Open as another tree when you want those extras restored instead; for guests, this replaces the tree stored in this browser. Canceling the choice leaves the current tree unchanged.</p>
    <h2>People and relationships</h2><p>Use the plus button at the bottom right to add a person. Its Add person label appears on hover or keyboard focus, and the button moves left when the person editor is open. The dialog offers the same fields as the editor: name, gender, birth date and place (including a map picker), deceased status, death date and place, notes, and images with a chosen card image. Only the name is required.</p>
    <p>If someone is selected when you press Add person, choose whether the new person is their partner, parent, or child, or choose No relationship. The labels name the selected person to make the direction clear. Optional relationship start and end dates are available. The person, their details, and the chosen relationship are saved together; canceling adds nothing.</p>
    <p>The first person becomes the root and names a manually created tree. Further people keep that tree name. After saving, the editor opens for further changes. The view shows all people so the new person is visible. New tree on your account page starts with an empty tree; canceling the dialog leaves it empty until you add someone or import a file.</p>
    <p>Person details are saved as you edit. The Relations tab lets you add or remove parent, partner, and child links. The graph updates to reflect the changed family structure.</p>
    <h3>Delete a person</h3><p>Choose Delete person at the bottom of the person editor and confirm the named person. This removes them, their images, and their relationships from the current tree. Other people remain, including any family branches that become disconnected. The all-people view shows those remaining branches. A new root is selected if needed; deleting the last person leaves an empty tree where you can add someone again.</p>
    <p>The deletion is recorded in version history. Use Undo this change or restore an earlier revision to recover the person, their details, images, and relationships. Canceling the confirmation or a failed save leaves the tree unchanged.</p>
    <p>The Gender field offers Unknown, Female, Male, Non-binary, and Other. Non-binary and Other use purple cards. The chosen value is saved with the person and preserved in GedFlow files; GEDCOM exports use a GedFlow extension for the additional options.</p>
    <h2>Living and deceased people</h2><p>Use the switch in the Death section of the person editor to mark a person as deceased, even without any dates. Off means living and hides the death fields; on means deceased and shows optional death date and place fields. Existing death information is retained when you turn the switch off. People already identified as deceased start with the switch on. People born more than 130 years ago are also displayed as deceased, even when marked Living. Otherwise, explicit status takes precedence over events. For a birth year without a day and month, the age rule uses the end of that year. Missing or unrecognized dates do not trigger the age rule. The explicit status is preserved in GedFlow files; the age rule affects the display without rewriting records.</p>
    <p>In the View settings, enable Dim deceased people to show their cards at reduced opacity. Selected and hovered cards stay fully visible. This preference is off by default and is remembered in this browser; toggling it does not recalculate positions or connection paths.</p>
    <h2>Save a portable copy</h2><p>Use Export GedFlow to save a GedFlow document. Its options let you include saved positioning (with connection paths), revision history, or both. Positioning is enabled by default for trees with 200 or more people; history is off by default. Use Export GEDCOM when you need to exchange family data with genealogy software.</p>
  </DocsLayout>;
}

export function HistoryDocsPage() {
  return <DocsLayout title="Every important edit leaves a trail." intro="Tree history records person and relationship changes so you can review what changed and restore an earlier version.">
    <h2>Review revisions</h2><p>Open the History tab in the left sidebar to inspect recent changes and their basic details. The full history view includes the available revision details.</p>
    <h2>Undo a change or restore a version</h2><p>Choose a revision and review the preview before applying it. Undo this change reverses the selected change while preserving unrelated later edits; a conflicting later edit prevents the undo. Restore this version replaces the current tree with the selected snapshot, including replacing later edits. Both actions create a new revision and keep earlier history available.</p>
    <h2>Carry history between files</h2><p>When exporting a GedFlow file, turn on <strong>Save version history</strong> to include revisions and their before/after tree snapshots. This option is off by default. Importing a file with a valid history archive restores those revisions alongside the tree. GEDCOM does not support GedFlow revision history.</p>
    <h2>Guest and account data</h2><p>Guest trees and their history are stored in the browser. Signed-in accounts can keep trees with the account.</p>
    <p>Owners and invited editors can inspect account tree history and apply authorized changes. Viewers cannot access full history. After a concurrent edit invalidates a preview, inspect the latest revision and request a new preview before retrying. See <Link to="/docs/sharing">Sharing and permissions</Link>.</p>
  </DocsLayout>;
}

export function McpDocsPage() {
  return <DocsLayout title="Connect GedFlow to an MCP client." intro="Use GedFlow tools from Executor MCP or another client that supports Streamable HTTP. Each connection gets its own private token.">
    <h2>Create a connection token</h2>
    <ol className="docs-steps">
      <li>Sign in and open <strong>Account → MCP connections</strong>.</li>
      <li>Name the connection and choose <strong>Read only</strong> or <strong>Read and edit</strong>.</li>
      <li>Set an expiry date or choose <strong>No expiration date</strong>, then create the token.</li>
      <li>Copy the token when it appears. It is shown only once.</li>
    </ol>
    <h2>Configure your MCP client</h2>
    <p>Add a <strong>Streamable HTTP</strong> server using the endpoint shown in the MCP connections panel. Set this request header in the client:</p>
    <pre className="docs-code"><code>{`Authorization: Bearer <your-token>`}</code></pre>
    <p>The endpoint is based on the GedFlow API server, so copy the full URL from your account rather than guessing its host. Use HTTPS for remote connections.</p>
    <h2>What the connection can do</h2>
    <p>Tokens can list and inspect your saved trees, search and read people, and create or update people and relationships. Editing tools require a token with <strong>Read and edit</strong> access. Guest trees must first be saved to your account.</p>
    <h2>Manage access safely</h2>
    <p>Create a separate token for each client. You can review expiry and last-use details or revoke a token at any time from <strong>Account → MCP connections</strong>. Revocation takes effect immediately. Keep tokens in the MCP client’s secret storage; do not put them in URLs or source files.</p>
    <p>For self-hosted instances, the MCP endpoint is <code>/mcp</code> on the configured API server. The public repository includes the server and deployment configuration.</p>
    <p><a href="https://github.com/nsbgg/gedflow" target="_blank" rel="noreferrer">View the source repository</a></p>
  </DocsLayout>;
}

export function AccountsDocsPage() {
  return <DocsLayout title="Your account, your family records." intro="Save private trees, protect your sign-in and manage the data attached to your account.">
    <h2>Create an account and save a tree</h2>
    <p>Open Account from the editor or visit the account page, choose Create an account and complete the form. Sign in using your email or username and password. Guest trees remain separate browser data; save a tree to your account explicitly to keep it there. Clearing browser storage can remove guest trees, so export a portable copy when you need a backup.</p>
    <h2>Email verification and recovery</h2>
    <p>When your instance has email delivery enabled, use Account to resend verification and Forgot password to request a reset link. Verification may be required before sign-in, depending on the instance settings. Sharing invitations always require the recipient to verify their email. Reset links expire after one hour and work once; a successful reset revokes existing sessions. A changed email address becomes active only after confirmation.</p>
    <h2>Passwords, authenticators and passkeys</h2>
    <p>Under Account → Security, change your password with your current password. A successful change signs out other sessions. To enable two-factor authentication, confirm your password, scan the QR code with an authenticator app and enter its six-digit code. Save the recovery codes securely: each works once. Replacing recovery codes invalidates the old set.</p>
    <p>Add a named passkey from Security to use a device PIN, biometrics or security key. Passkey sign-in is available on the account page and editor popup; it replaces the password and authenticator-code sign-in sequence. It requires a supported authenticator and HTTPS or localhost. A passkey registered on localhost does not work on a different production hostname.</p>
    <h2>Export or delete your account</h2>
    <p>Account → Your data offers Export account after password confirmation. The download contains owned trees, history and account metadata, but excludes passwords, secret tokens and authenticator credentials. Shared trees owned by others and browser guest trees are excluded. Keep the archive private. It cannot be imported as a tree or restored as an account; use Export GedFlow in the editor for an importable single-tree file.</p>
    <p>Delete account requires your current password and the confirmation text DELETE. It permanently removes the account and its owned trees, sessions and credentials. Other owners’ trees and browser guest data remain. There is no undo; downloaded files and separately retained backups are not erased.</p>
    <p>For collaboration, see <Link to="/docs/sharing">Sharing</Link>. Instance operators can configure delivery and authentication in <Link to="/docs/self-hosting">Self-hosting</Link>.</p>
  </DocsLayout>;
}

export function SharingDocsPage() {
  return <DocsLayout title="Invite people to a private tree." intro="Owners control invitations and access. Each role determines which records a collaborator can read or change.">
    <h2>Invite and accept</h2>
    <ol className="docs-steps">
      <li>Open Account → tree details → Sharing as the owner.</li>
      <li>Enter the recipient’s email address, choose Viewer or Editor and create an invitation.</li>
      <li>Copy and send the link yourself. GedFlow does not send an invitation email automatically.</li>
      <li>The recipient signs in with that email, verifies it, opens the link and explicitly accepts. After two-factor sign-in, reopen the invitation link.</li>
    </ol>
    <p>Links expire after seven days and work once. A replacement invitation invalidates the previous pending link for the address. Knowing a link alone does not grant access.</p>
    <h2>Choose the right role</h2>
    <div className="docs-table-wrap"><table className="docs-field-table"><thead><tr><th>Role</th><th>Access</th></tr></thead><tbody>
      <tr><th scope="row">Owner</th><td>All records, editing, history, sharing controls and whole-tree deletion.</td></tr>
      <tr><th scope="row">Editor</th><td>All records, including living people, editing, history and downloadable copies. Cannot manage sharing or delete the whole tree.</td></tr>
      <tr><th scope="row">Viewer</th><td>Read-only graph of deceased people. Living people and unknown life status are omitted, as are photos, notes, custom metadata and full history. Relationships to hidden people are omitted too.</td></tr>
    </tbody></table></div>
    <p>Choose Viewer unless full access is intended. Editors are trusted collaborators who can keep downloaded copies. Viewer privacy filtering happens on the server, including tree downloads.</p>
    <h2>Edit together</h2>
    <p>Connected collaborators receive revision and presence updates. Selecting a person reserves them for editing; other collaborators can inspect that person but cannot change them while reserved. Disconnecting releases a reservation, and missed heartbeats expire it after 30 seconds. Editing is disabled while offline.</p>
    <p>Overlapping edits may produce a conflict instead of overwriting someone else’s work. Keep your local draft, inspect the current records and retry against the latest version. Editors can review changes in <Link to="/docs/history">History</Link>.</p>
    <h2>Change or remove access</h2>
    <p>The owner can change roles, revoke pending invitations or remove accepted access in Sharing. Changes are checked on subsequent requests and connected clients refresh their authorized view. Previously visible or downloaded data cannot be recalled. The owner cannot transfer ownership through these controls.</p>
    <p>Live collaboration currently requires one API process. See <Link to="/docs/self-hosting">Self-hosting</Link> for streaming proxy and deployment requirements.</p>
  </DocsLayout>;
}

export function SelfHostingDocsPage() {
  return <DocsLayout title="Host GedFlow on your infrastructure." intro="The public source repository contains the web app, API server, and database packages. You can run your own instance and manage its hosting and data store.">
    <h2>Get the source</h2>
    <p>Clone the <a href="https://github.com/nsbgg/gedflow" target="_blank" rel="noreferrer">GedFlow repository</a> and follow its README for the supported Bun setup and database commands.</p>
    <pre className="docs-code"><code>{`git clone https://github.com/nsbgg/gedflow.git
cd gedflow
bun install`}</code></pre>
    <h2>First local start</h2>
    <p>Use Bun 1.3.11. Before starting, copy <code>apps/server/.env.example</code> to <code>apps/server/.env</code> and <code>apps/web/.env.example</code> to <code>apps/web/.env</code>. Replace <code>BETTER_AUTH_SECRET</code> with a unique random secret of at least 32 characters. Keep environment files and runtime databases out of Git.</p>
    <p>The development defaults are web <code>http://localhost:3001</code> and API <code>http://localhost:3000</code>. Run <code>bun run dev</code> from the repository root. The backend creates the schema for a missing or empty local file database before accepting requests. A separate database server is unnecessary for the default <code>file:</code> connection.</p>
    <h2>Configure your deployment</h2>
    <p>Deploy the web app and API server, configure the API database and authentication URL, then set the web app’s <code>VITE_SERVER_URL</code> to the public API origin. Use HTTPS for public deployments and keep database and authentication secrets on the server.</p>
    <p>Set <code>BETTER_AUTH_URL</code> to the public API origin and <code>CORS_ORIGIN</code> to the exact web origin. Keep <code>BETTER_AUTH_SECRET</code> stable and private. <code>VITE_SERVER_URL</code> is public and embedded at build time; rebuild the web app when changing it.</p>
    <h2>Build, migrate and serve</h2>
    <p>Stop API writes and back up existing data before running <code>bun run db:migrate</code>. Existing databases and remote connections are not automatically upgraded. A schema-only <code>db:push</code> does not perform migration data backfills. If the installation previously used schema push, reconcile its schema and migration journal on a backup first.</p>
    <p>Run <code>bun run check-types</code> and <code>bun run build</code> from the repository root. Start the built API with <code>bun run start</code> from <code>apps/server</code> under a process manager. Keep its workspace dependencies and migration assets available. Serve <code>apps/web/dist</code> with a static server and an <code>index.html</code> fallback for routes such as <code>/editor</code> and <code>/docs/sharing</code>. The API port defaults to 3000 and can be set with <code>PORT</code>.</p>
    <p>Use a consistent working directory and an absolute local database URL in deployments so API and migration commands target the same file. Deploy one API process: presence and editing reservations are held in memory. Forward <code>/collaboration/*</code> with proxy buffering disabled and a long read timeout. Layout worker threads do not count as separate API processes.</p>
    <h2>Account email delivery</h2>
    <p>Choose SMTP or an HTTP delivery endpoint to send verification emails, password resets, and confirmed email changes. Credentials belong in the API server environment.</p>
    <h3>SMTP with Plesk</h3>
    <p>Use the outgoing mail server shown in Plesk, your complete email address as the username, and your mailbox password.</p>
    <pre className="docs-code"><code>{`GEDFLOW_EMAIL_FROM=accounts@example.com
GEDFLOW_SMTP_HOST=mail.example.com
GEDFLOW_SMTP_PORT=587
GEDFLOW_SMTP_SECURITY=starttls
GEDFLOW_SMTP_USER=accounts@example.com
GEDFLOW_SMTP_PASSWORD="replace-with-your-mailbox-password"`}</code></pre>
    <p>Replace the example hostname and credentials with your mailbox settings. Port 587 uses STARTTLS and must be enabled in Plesk. For port 465, set security to <code>tls</code>. Use a hostname with a valid TLS certificate and leave <code>GEDFLOW_EMAIL_ENDPOINT</code> unset.</p>
    <h3>HTTP delivery endpoint</h3>
    <p>For HTTP delivery, leave all <code>GEDFLOW_SMTP_*</code> variables unset and configure <code>GEDFLOW_EMAIL_ENDPOINT</code> and <code>GEDFLOW_EMAIL_FROM</code>. <code>GEDFLOW_EMAIL_API_KEY</code> optionally supplies a bearer credential. The endpoint accepts a JSON POST with <code>from</code>, <code>to</code>, <code>subject</code>, <code>text</code>, and <code>html</code>; any 2xx response means accepted. Production endpoints must use HTTPS.</p>
    <p>Set <code>GEDFLOW_EMAIL_REQUIRE_VERIFICATION=true</code> only after delivery works to require verification before sign-in. It defaults to false so existing accounts remain accessible. Without email configuration, normal sign-in still works and email-dependent actions are unavailable. Restart the API after changing these settings.</p>
    <p>Users can resend verification from Account and request password-reset links through Forgot password. Links expire after one hour. Reset links work once, and resetting a password revokes existing sessions. Changing an email address keeps the old address active until the new one is confirmed. The repository guide <code>docs/email.md</code> describes the endpoint contract and deployment checks.</p>
    <h2>Account security</h2>
    <p>Account security includes password changes, authenticator-based two-factor authentication with recovery codes, and passkeys. Apply the new authentication migrations before starting the updated API. Passkeys use the web origin configured in <code>CORS_ORIGIN</code> and require HTTPS or localhost. Keep <code>BETTER_AUTH_SECRET</code> stable because it protects authenticator secrets and recovery codes. The repository guide <code>docs/account-security.md</code> covers setup and deployment.</p>
    <h2>Use MCP on your instance</h2>
    <p>Each instance exposes MCP at <code>/mcp</code> on its API server. Create account-scoped tokens in <strong>Account → MCP connections</strong>. See the <Link to="/docs/mcp">MCP connection guide</Link> for client setup and token permissions.</p>
    <h2>Backups and release checks</h2>
    <p>Stop the API before copying a local SQLite database and preserve any associated WAL/SHM files consistently, or use SQLite backup tooling. For hosted databases, use provider snapshots. Keep encrypted backups and the stable authentication secret outside Git and the web root. Test restoration in an isolated environment with outbound email disabled. An account archive is not a database backup.</p>
    <p>Before release, run <code>bun run test:backend</code>, <code>bun run test:layout</code>, <code>bun run test:storage</code> and <code>bun test apps/web/domain-tests</code>, plus the build and type checks. Backend integration tests need the provided runner to isolate their databases. Optional skipped tests do not verify their features.</p>
    <p>Then check sign-up/sign-in, a synthetic tree import/export, edits, history, invitations, Viewer privacy and access revocation. Verify email and browser passkeys separately. For authentication failures, check API reachability, origins, cookies and verification settings; for deep-link 404s, check the SPA fallback; for collaboration disconnects, check streaming and process count.</p>
    <p>GedFlow is open source and self-hostable. Review the repository’s license and notices when deploying or modifying the software.</p>
  </DocsLayout>;
}
