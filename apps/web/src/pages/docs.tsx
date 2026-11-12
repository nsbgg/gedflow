import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { SiteFooter, SiteHeader } from "../components/site-chrome";

const pages = [
  ["Overview", "/docs"],
  ["File format", "/docs/format"],
  ["Editor", "/docs/editor"],
  ["History", "/docs/history"],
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
    <h2>Restore an earlier version</h2><p>Choose a revision and review its changes before confirming a restore. Restoring creates a new state from that revision so the intervening edits remain represented in the history.</p>
    <h2>Carry history between files</h2><p>When exporting a GedFlow file, turn on <strong>Save version history</strong> to include revisions and their before/after tree snapshots. This option is off by default. Importing a file with a valid history archive restores those revisions alongside the tree. GEDCOM does not support GedFlow revision history.</p>
    <h2>Guest and account data</h2><p>Guest trees and their history are stored in the browser. Signed-in accounts can keep trees with the account.</p>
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

export function SelfHostingDocsPage() {
  return <DocsLayout title="Host GedFlow on your infrastructure." intro="The public source repository contains the web app, API server, and database packages. You can run your own instance and manage its hosting and data store.">
    <h2>Get the source</h2>
    <p>Clone the <a href="https://github.com/nsbgg/gedflow" target="_blank" rel="noreferrer">GedFlow repository</a> and follow its README for the supported Bun setup and database commands.</p>
    <pre className="docs-code"><code>{`git clone https://github.com/nsbgg/gedflow.git
cd gedflow
bun install`}</code></pre>
    <h2>Configure your deployment</h2>
    <p>Deploy the web app and API server, configure the API database and authentication URL, then set the web app’s <code>VITE_SERVER_URL</code> to the public API origin. Use HTTPS for public deployments and keep database and authentication secrets on the server.</p>
    <p>Apply the database schema or migrations before opening the instance to users. The repository README documents local development setup; deployment providers may require their own build and process configuration.</p>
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
    <p>GedFlow is open source and self-hostable. Review the repository’s license and notices when deploying or modifying the software.</p>
  </DocsLayout>;
}
