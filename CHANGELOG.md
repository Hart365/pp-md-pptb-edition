# Changelog

This file records release highlights. For complete details, use the repository history and release information.

## 1.3.2 - 2026-12-14

- Use the All-in-One Solution Documentation Generator name throughout the tool and package metadata while retaining the existing repository, npm and asset identifiers.
- Improve light- and dark-theme colour contrast across muted text, hover states, links, scrollbars and code boundaries.

## 1.3.0 - 2026-12-11

- Update vulnerable dependencies, including DOMPurify and the validator's tar dependency.
- Set the marketplace display name to PP-MD Solution Documentation Generator.
- Include missing-component action tables in the dependency report and installation guide.
- Reject malformed font definitions during Excel workbook packaging.

## 1.2.4 - 2026-12-05

- Replace deprecated Power Platform ToolBox connection fields and retain compatibility with ToolBox 1.2.8.
- Set the ToolBox display name to PP-MD while preserving the existing GitHub repository and npm package identifiers.
- Remove the in-tool update check and its GitHub API connection requirement.
- Omit diagram-only sections from the main document when diagrams are placed in a companion document.

## 1.2.3 - 2026-11-23

- Show a visible processing indicator and real generation/calculation stages after solution collection reaches 100%, with announced status updates.
- Remove redundant Managed/Unmanaged suffixes where export tables already contain a dedicated type column. Refine the installation dashboard with linked next actions, initial import steps, prerequisite impact, appropriate bar/column charts and explicit series, category and axis labels.
- Merge installation-workbook contents into Overview, add linked contents and a Back to Contents control on every guide worksheet, remove Markdown Back to Top text, and apply shared styling, wrapped text and saved frozen panes.
- Export non-empty solution and guide datasets as uniquely named `table_` Excel Tables with column headers and independent filters. Add an installation Dashboard with summary figures and native, labelled charts backed by visible tables and descriptive alternatives; retain explicit target-verification caveats and accessibility verification limits.
- Continue document generation in an explicitly reported local compatibility mode when the host cannot run Web Workers, retaining collected Dataverse models and local ZIP bytes instead of failing after collection reaches 100%.
- Parse local solution ZIPs and generate individual documents in bounded, embedded Web Workers. Keep shared enrichment and installation analysis consistent, cancel superseded settings updates, and preserve complete evidence across worker boundaries for Excel exports.
- Collect up to two Dataverse solutions concurrently, sharing a six-request limit across collectors. Retain per-solution progress, errors, cancellation and deterministic result ordering before generating combined documents.
- Fix Excel export failures for oversized installation-guide and solution text: preserve complete values in linked, numbered continuation parts within Excel's per-cell text limit.
- Share installation dependency analysis across the guide, bounded provider-first, readiness, cycle and blocker diagrams, and individual and batch Excel workbooks. Add structured node, edge, cycle, readiness, blocker, target and source-evidence worksheets without embedding diagrams or Mermaid source.
- Add scoped component-inventory charts and explicit static reference diagrams with accompanying tables; improve ERD evidence labels and diagram captions without inferring primary keys or runtime execution.
- Upgrade Mermaid to 12.3.0, preserve classic/Dagre rendering with SVG text labels and theme backgrounds, prevent canvas failures from hanging diagram exports, and require Node.js 22.12+ for development and CI builds.
- Add an optional provider-first Solution Installation Guide for the full selected solution set, including blockers, environment prerequisites and verification notes.
- Classify declared import dependencies against selected ZIPs, component identities, standard platform components, Microsoft-managed solutions and application packages.
- Add import-dependency status and detail columns to Excel table worksheets; keep raw collection errors in Diagnostics.
- Add manifest root-component, solution-dependency and malformed-entry parsing, plus connected Dataverse component-ID matching.
- Identify missing tables/columns by logical/schema name, display label and component ID; show source-environment solution memberships in the installation guide's **Found in** column with explicit lookup status.
- Search every accessible source-environment solution (including parent tables that include all subcomponents) for the selected solutions' missing items; items found in a selected solution now set the install order, and the guide adds a **Where Missing Items Were Found** section naming the solution to add for each missing item.
- Fix missing dependencies being flagged when they belong to a selected solution: forms, views and other subcomponents of tables included with all subcomponents now match by parent table name when Dataverse omits the parent ID, system forms match across component types 24/60, and a single unresolvable parent table no longer aborts the environment-wide search.
- Document entity relationships (component type 10) in connected mode instead of reporting each as "could not be documented": relationships between two documented tables stay in those tables' Relationships sections, and others (for example, to system tables) are listed in an **Entity Relationships** table under Additional Solution Components.
- Fix diagnostics: each solution's report no longer includes other selected solutions' warnings, and a component collection failure is listed once rather than also as a parse warning.
- Document Display Strings (type 22) and Saved Query Visualisations (type 59) from their Dataverse records instead of reporting them as unsupported components.
- Fix the source-environment parent-table lookup, which passed table logical names as metadata IDs and failed with "Error in query syntax"; GUID-only columns and relationships now match the selected solutions' include-all-subcomponents tables by metadata ID, and missing relationships, plugin-step columns and solution-aware components (for example, environment variables) are labelled with their names and tables.
- Fix relationship dependency metadata queries that used the unsupported `$top` option and omitted subtype-specific related tables. Search both ends of one-to-many and many-to-many relationships for include-all-table providers, and report partial searches explicitly while retaining known matches when parent-table resolution or membership queries fail.
- Retrieve connection-reference logical and display names separately, rather than reporting the display label as a schema name in missing-dependency rows.
- Add a linked Table of Contents and Back to Top links to the Solution Installation Guide, show prerequisite step numbers in the installation order, and mark each selected-solution dependency as resolved by the installation order or as a blocker (blocked provider or circular dependency).
- Open each solution's diagnostics directly from the sidebar's **Diagnostics and Dependencies** panel, without downloading them.
- Explain circular dependencies with consumer/provider component evidence, retain complete connected component IDs and distinguish table shells from full definitions when ordering selected solutions.
- Persist the opt-in guide setting in saved documentation configurations and include generated reports in Markdown, HTML, PDF and batch exports.

## 1.2.2 - 2026-10-28

- Add an Accessibility commitment covering the WCAG 2.2 AA target, known limitations, verification gaps, and ways to report barriers.
- Add GitHub Issue forms for Accessibility barriers, bugs, and improvement ideas, plus a Pull Request template and a concise Code of Conduct.
- Expand contributor guidance with practical Accessibility checks and link the community documents from the README.
- Add interface screenshots and include them alongside the community documents in the npm package.
- Refresh locked development and bundled library dependencies.

## 1.2.1 - 2026-10-26

- Replace regex-based build HTML rewriting with quote-aware, comment-aware tag and attribute parsing to address two High Code Scanning alerts.
- Handle whitespace in script closing tags while preserving PPTB's classic-script loading and local-resource attribute requirements.
- Add regression tests for script relocation, comments, and attribute handling.

## 1.2.0 - 2026-10-23

- Standardise documentation and displayed Dataverse/environment parameter labels on UK English, preserving technical identifiers and source values.
- Alphabetise every Environment Appendix grouping consistently in Markdown and Excel.
- Count enabled environment users through direct security roles or non-default teams, report application users separately, and distinguish unavailable tenant-directory totals.
- Validate distinct inventory totals, avoid false zero/lower-bound results, and add confirmed custom and unclassified counts using publisher namespaces.

- Collect solution-scoped global option-set definitions, including Boolean choices, descriptions, colours, and numeric option values.
- Document site maps, selected columns, image configurations, and metadata-resolved extended solution component records.
- Collect selected email-template metadata without retrieving template body content.
- Correct shared component-type labels and retain explicit details for collection failures.
- Preserve component details and global choices in consolidated, category, and Excel exports.
- Correct environment-variable current-value detection for Web API and SDK lookups; show unknown on failed checks without retrieving live values.
- Add the **Solution only + environment appendix** collection policy. The Environment Appendix (identity, settings, Power Platform settings, languages, currencies, inventory counts, installed solutions and packages, publishers, business units) appears only in the All Selected Solutions document and a matching Excel **Environment** worksheet. People data is counts only.
- Add cancellation for ZIP parsing and Dataverse collection.
- Batch plug-in step and image retrieval to remove per-assembly queries.
- Bound the Mermaid SVG cache with a least-recently-used limit.
- Split the Dataverse collector and Markdown generator into focused modules with stable re-exports.
- Record the single-bundle size as accepted for PPTB compatibility (bundle splitting not required).

## 1.1.9

- Corrected per-table metadata source labels.
- Expanded table-property collection and ZIP parsing.
- Added optional per-solution missing import-dependency reporting using ZIP manifest data or Dataverse `RetrieveMissingDependencies`.
- Added dependency detail to Excel output and compact table-property sections to table worksheets.

## 1.1.8

- Bundled libraries into the distribution and moved them to development dependencies; the npm package does not declare runtime dependencies.
- Recorded PPTB installation and icon-rendering reports as host-version-dependent issues.

## 1.1.7

- Added the consolidated multi-solution document and companion diagrams.
- Added a PPTB-compatible classic bundle, GitHub-flavoured Markdown, and per-table Excel worksheets with navigation.
- Added batch HTML, PDF, and Excel exports and background Mermaid rendering.

## Earlier releases

Earlier release details are available in the repository history.
