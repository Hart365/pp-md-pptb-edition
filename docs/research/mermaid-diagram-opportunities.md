# Mermaid library and diagram opportunities

Research date: 6 November 2026.

## Implementation status

The unreleased implementation shares installation analysis between the guide, four diagram views and structured individual/batch Excel workbooks. It also adds scoped component-inventory and static-reference views. Readiness starts at layer 0 and does not change the existing sequential import order. Mermaid fences are excluded from Excel; no diagram images are embedded.

Graphs use conservative readability limits of 24 nodes and 36 edges per part, with at most eight parts per view (cycle views share that budget). Connected components are split where needed and any omitted parts are disclosed; the tables retain the complete evidence. These limits are implementation safeguards, not a claim that the values are optimal for every environment.

## Executive recommendation

Prioritize four **flowchart-based Installation Guide views**:

1. Selected solution dependencies, with the existing numbered installation steps.
2. Dependency-readiness layers, explicitly **not parallel-import authorization**.
3. Focused circular-dependency diagrams separating cycle members from solutions waiting on them.
4. Direct blocker/component-evidence diagrams with source candidates clearly separated from actual selected providers.

Keep the existing installation and evidence tables authoritative in every format. Derive diagrams and tables from one installation-analysis model, not independently from differently interpreted metadata.

For general solution documentation, improve the existing ERDs and navigation/dependency flowcharts first. Then add inventory charts, static integration/reference maps and component hierarchies where the collected data actually supports them. Process sequences, state transitions and architecture/actor models need more evidence than component inventories.

This work creates a user-local skill and reference library and upgrades the application renderer to **Mermaid 12.3.0**. The matrix below remains a research assessment; implementation status is summarised above.

## 1. Local library and sources

The personal skill is installed under `~\.copilot\skills\mermaid`. Its `SKILL.md` directly routes to each bundled syntax page. It includes:

- All **32 Diagram Syntax pages** linked from the official website, including the all-examples page.
- Two additional upstream syntax pages: **Agentflow** and **Railroad**.
- Seven supporting configuration references, three local syntax-page images and the upstream MIT licence.
- A provenance/checksum manifest, offline integrity/link validation, explicit refresh tooling, a runtime-registration probe, and nine original illustrative templates.

The complete 46-file upstream snapshot is pinned to commit `a0fd6b8cee272d47d39c0b6bfdf6d2283efa9a49`. That source reports package version 12.3.0. Website navigation and development-source coverage are recorded separately; this is not a claim that the website or released npm package was built from exactly that commit.

This is an offline syntax/reference library, not a local recreation of VitePress or Mermaid Live. External articles, generated API/schema pages, interactive website controls and unbundled icon integrations are not silently included. The skill is outside the repository and is not shipped with the application.

Primary official references:

- [Diagram Syntax index](https://mermaid.js.org/intro/syntax-reference.html).
- [Pinned syntax sources](https://github.com/mermaid-js/mermaid/tree/a0fd6b8cee272d47d39c0b6bfdf6d2283efa9a49/packages/mermaid/src/docs/syntax).
- [Upstream MIT licence](https://github.com/mermaid-js/mermaid/blob/a0fd6b8cee272d47d39c0b6bfdf6d2283efa9a49/LICENSE).
- [Mermaid 12.3.0 release notes](https://github.com/mermaid-js/mermaid/releases/tag/mermaid%4012.3.0).
- [Configuration](https://mermaid.js.org/config/configuration.html), [theming](https://mermaid.js.org/config/theming.html), [accessibility](https://mermaid.js.org/config/accessibility.html).

## 2. Current application baseline

| Surface | Evidence and consequence |
|---|---|
| Current runtime | [Dependency declaration](../../package.json) and lockfile now resolve Mermaid 12.3.0. Development/CI requires Node.js 22.12+. |
| Existing generated diagrams | [Site-map flowcharts](../../src/generator/markdownGenerator.ts#L93), [compact/detailed/focused ERDs](../../src/generator/markdownGenerator.ts#L720), and [dependency/layering flowcharts](../../src/generator/markdownGenerator.ts#L2144). The dependency-report graph is not the Installation Guide's authoritative import-order model. |
| Shared rendering | [MermaidDiagram](../../src/components/ui/MermaidDiagram.tsx) shares strict configuration, a serialized render queue and bounded 100-entry SVG cache. Export rendering uses the same helper. |
| Mermaid 12 migration | Explicit root-level `htmlLabels: false`, `look: classic` and `layout: dagre` preserve SVG text labels and established layout/style choices. Existing user-selectable themes remain available. Diagram-specific HTML-label settings alone are insufficient in version 12. |
| Theme interaction | Generated blocks avoid a neutral-theme directive so the selected Mermaid theme applies. The shared renderer retains each diagram's resolved theme background in the viewer, HTML and PDF images. |
| Document complexity | [Viewer complexity detection](../../src/App.tsx#L456) recognizes six or more Mermaid diagrams. Prefer a small overview plus focused diagrams rather than an unbounded collection. |
| Dependency classification | [analyzeDependencies](../../src/generator/dependencyAnalysis.ts#L255) exposes selected solutions, classification, providers, reasons and notes. Statuses distinguish included, selected, platform, environment and missing. |
| Installation planning | [installationAnalysis](../../src/generator/installationAnalysis.ts) computes shared prerequisites, evidence, blockers and sequential steps; [installationGraph](../../src/generator/installationGraph.ts) adds cycle groups and readiness layers without changing that order. |
| Source findings | [Source-environment membership types](../../src/types/solution.ts#L732) and the guide explicitly distinguish source membership from target availability and installation-package proof. |
| Export paths | [HTML/SVG/rasterization](../../src/api/documentRendering.tsx), [PDF](../../src/api/pdfExporter.ts), and [Excel](../../src/api/excelExporter.ts) have different diagram capabilities; see section 7. |

### Version-specific observations

The initial 11.17.2 runtime recognized 30 of the 33 probed diagram-family keywords. With 12.3.0 it recognizes **32 of 33**: Use case and Agentflow are newly recognized; ZenUML still needs a separately registered integration.

This is **type detection**, not a full syntax/render test for every diagram family. Feature badges within an existing diagram page still matter, and development documentation can contain features beyond a particular published build.

Mermaid 12.3.0 also adds BPMN-style flowchart shapes and step-edge numbering/animation. These are not evidence of BPMN execution semantics, installation progress or import timing. Prefer static step labels initially. Any animated walkthrough should be opt-in, respect reduced motion, and have a static/export equivalent.

## 3. Diagram-by-diagram fit

All families below have full local syntax references. The all-examples page is a catalogue, not a separate notation.

**Priority:** P0 = installation priority; P1 = useful with current verified metadata; P2 = conditional extension; Manual = human-supplied semantics/data needed; Low = weak fit for generated solution documentation.

| Family / official syntax | Best application here | Priority and evidence boundary |
|---|---|---|
| [Flowchart](https://mermaid.js.org/syntax/flowchart.html) | Installation dependencies, readiness, cycles, blockers, navigation and static references. | **P0.** Reuse typed dependency evidence; explain arrow meaning. |
| [ER](https://mermaid.js.org/syntax/entityRelationshipDiagram.html) | Existing table relationships, attributes, focused table neighborhoods. | **P1.** Improve coverage legends and focus/splitting; do not infer control flow from lookups. |
| [XY](https://mermaid.js.org/syntax/xyChart.html) | Component counts by type/solution; dependency or blocker counts. | **P1.** Define units, deduplication and collection scope; unknown is not zero. |
| [Pie / donut](https://mermaid.js.org/syntax/pie.html) | Small component-category breakdown or classified-prerequisite proportions. | **P1.** Only meaningful non-negative disjoint totals; add a data table and avoid many slices. |
| [Mindmap](https://mermaid.js.org/syntax/mindmap.html) | Solution -> component category -> component overview. | **P1.** Hierarchy only; cap detail and do not imply runtime call order. |
| [Tree view](https://mermaid.js.org/syntax/treeView.html) | ZIP paths or a known component hierarchy. | **P1/P2.** Label physical paths versus logical grouping; beta syntax needs export tests. |
| [Block](https://mermaid.js.org/syntax/block.html) | Compact grouped solution/component overview with controlled layout. | **P2.** Useful when manual placement improves readability; flowcharts are simpler otherwise. |
| [Architecture](https://mermaid.js.org/syntax/architecture.html) | Known application/service/connector relationships with explicit boundaries. | **P2.** Package membership does not establish a deployment architecture. Prefer bundled icons or icon-free flowcharts. |
| [C4](https://mermaid.js.org/syntax/c4.html) | Curated context/container/component documentation. | **Manual/P2.** Need actual systems, actors, responsibilities and boundaries; support is experimental. |
| [Sequence](https://mermaid.js.org/syntax/sequenceDiagram.html) | A known process/API interaction or plugin execution contract. | **P2.** Require verified ordered definitions or an authored contract; an integration inventory is insufficient. |
| [State](https://mermaid.js.org/syntax/stateDiagram.html) | Actual business-process transitions and approval lifecycles. | **P2.** A status choice list alone does not establish allowed transitions. |
| [Swimlanes](https://mermaid.js.org/syntax/swimlanes.html) | Responsibility and handoff views of a documented process. | **P2.** Actors and ownership must be known, not guessed from role names. |
| [Event modeling](https://mermaid.js.org/syntax/eventmodeling.html) | Domain commands, events and read models for known automation. | **P2/Manual.** Requires real event semantics; do not manufacture a timeline from metadata lists. |
| [Requirement](https://mermaid.js.org/syntax/requirementDiagram.html) | Traceability from installation prerequisite/check to supporting component evidence. | **P2.** Do not mark requirements verified without checks; distinguish declaration from verification. |
| [Kanban](https://mermaid.js.org/syntax/kanban.html) | Group selected solutions into Ready, Blocked and Verify target prerequisites. | **P2.** A readiness board is not observed deployment progress or a record of installation. |
| [Treemap](https://mermaid.js.org/syntax/treemap.html) | Weighted component inventory by solution/category. | **P2.** Shared components can double-count; explain whether area represents unique components or memberships. |
| [Venn](https://mermaid.js.org/syntax/venn.html) | Shared typed component memberships across a few selected solutions. | **P2.** Membership is not ownership; preserve table-shell/subcomponent evidence and limit the set count. |
| [Sankey](https://mermaid.js.org/syntax/sankey.html) | Optional quantified provider -> consumer prerequisite totals. | **P2/Low.** Weights must have a defined counting rule; never label counts as runtime traffic or conserved flow without evidence. |
| [Timeline](https://mermaid.js.org/syntax/timeline.html) | Explicit release/deployment events or clearly named dependency stages. | **Manual/P2.** Versions alone are not timestamps. Flowchart readiness groups communicate installation constraints better. |
| [Gantt](https://mermaid.js.org/syntax/gantt.html) | A separately supplied deployment schedule. | **Manual.** No reliable import durations, maintenance windows or calendar are collected. |
| [GitGraph](https://mermaid.js.org/syntax/gitgraph.html) | Actual source-controlled release history supplied separately. | **Manual.** Solution version numbers are not commits, branches or merges. |
| [User journey](https://mermaid.js.org/syntax/userJourney.html) | Authored user-facing process explanation. | **Manual.** Actor experience/satisfaction scores cannot be derived from solution metadata. |
| [Quadrant](https://mermaid.js.org/syntax/quadrantChart.html) | Curated remediation priority with explicit scoring. | **Manual.** No arbitrary risk, effort or criticality coordinates. |
| [Radar](https://mermaid.js.org/syntax/radar.html) | Comparable measured completeness or agreed capability metrics. | **Manual/P2.** Define scales; raw component counts across unlike axes do not establish quality. |
| [Class](https://mermaid.js.org/syntax/classDiagram.html) | Actual source-code/API types or documented custom API contracts. | **P2/Low.** ER is better for Dataverse tables; plugin assembly inventory does not expose an entire class model. |
| [Use case](https://mermaid.js.org/syntax/usecase.html) | Authored actors, application goals and system boundaries. | **Manual.** Available in 12; app/role names do not prove actor/use-case relationships. |
| [Agentflow](https://github.com/mermaid-js/mermaid/blob/a0fd6b8cee272d47d39c0b6bfdf6d2283efa9a49/packages/mermaid/src/docs/syntax/agentflow.md) | Known agent, tool, task and contract orchestration. | **P2/Manual.** Available in 12; agent inventory alone is insufficient to reconstruct orchestration. |
| [Ishikawa](https://mermaid.js.org/syntax/ishikawa.html) | Human-reviewed import-failure cause analysis. | **Manual.** A diagnostic message is evidence, not automatically a proven root cause. |
| [Cynefin](https://mermaid.js.org/syntax/cynefin.html) | Facilitated planning/complexity workshop. | **Manual/Low.** Requires human sense-making classifications. |
| [Wardley](https://mermaid.js.org/syntax/wardley.html) | Strategic platform/value-chain planning. | **Manual/Low.** Evolution and visibility coordinates are not collected. |
| [Packet](https://mermaid.js.org/syntax/packet.html) | External binary protocol documentation supplied separately. | **Low.** No natural fit to current Dataverse solution metadata. |
| [Railroad](https://github.com/mermaid-js/mermaid/blob/a0fd6b8cee272d47d39c0b6bfdf6d2283efa9a49/packages/mermaid/src/docs/syntax/railroad.md) | Developer documentation of a real configuration/grammar language. | **Low.** Not an installation dependency notation. |
| [ZenUML](https://mermaid.js.org/syntax/zenuml.html) | Alternate authored sequence notation. | **Low.** Requires a separate integration; built-in sequence diagrams avoid another loader/dependency. |

Additional high-value candidates include metadata-backed role/profile-to-table access-reference maps and global-choice-to-column usage maps. These must show only recorded privileges/references, not effective user access, inferred ownership or uncollected people data.

## 4. Installation Guide views

### 4.1 Selected dependency overview

Use selected solution identities as nodes. Draw **provider -> consumer**, meaning "provider must be available before consumer". Preserve current numbered steps for installable nodes and explicit "Blocked" labels for blocked nodes.

Differentiate three selected-edge origins in text as well as line style:

- Declared solution prerequisite.
- Declared component prerequisite supplied by a selected solution.
- Inferred reference, not a declared import dependency.

The existing guide already uses certain inferred email-template references in its order analysis. Do not silently drop or promote those relationships during a diagram refactor. Preserve current behaviour and label their provenance.

Aggregate repeated component prerequisites between the same solution pair only for the overview. The detailed table must retain all typed component identities and evidence. Define whether an edge count means unique required components, declaring dependency records or something else.

```mermaid
flowchart LR
  accTitle: Illustrative provider-first installation order
  accDescr: Arrows point from prerequisite provider to consumer. These fictional step numbers are sequential imports, not elapsed times.
  base["Step 1: SharedBase - Ready"]
  sales["Step 2: Sales - Ready"]
  app["Step 3: SalesApp - Ready"]
  base -->|"declared solution prerequisite"| sales
  sales -->|"selected provider: form"| app
```

External target prerequisites should be a separate "Verify in target" group, not fabricated numbered steps. A source-found candidate is not an available target provider.

### 4.2 Dependency-readiness layers

After propagating blockers, operate on the **installable DAG**. A node with no selected prerequisites is in layer 0. Otherwise its layer is `1 + max(prerequisite layers)`.

Solutions can share a layer when neither depends on the other. That does **not** prove concurrent Dataverse imports are supported or safe. Keep the existing sequential order as the deployment instruction, using layers as an explanatory view.

Useful accompanying columns: Solution, Existing step, Readiness layer, Install after, Status. A longest dependency-chain count is a structural measure, not a time estimate.

### 4.3 Cycle-focused evidence

Compute strongly connected components (SCCs) over the selected prerequisite graph, using Tarjan or Kosaraju if extracting a reusable analysis module. For that graph, SCC computation is `O(V + E)`.

- A cyclic component's members are actual cycle members.
- A solution outside the SCC can be blocked because it depends on that SCC without itself being circular.
- An independent branch can remain installable.
- An in-solution component classified as included is not an artificial circular import.

Show one focused diagram per relevant SCC, plus directly affected downstream consumers when useful. Retain the component/solution-level evidence and remediation notes in a table.

```mermaid
flowchart LR
  accTitle: Illustrative cycle and downstream impact
  accDescr: Tables and Processes form a cycle. Reporting waits on that cycle but is not a cycle member.
  subgraph cycle1["Cycle 1: blocked members"]
    tables["Tables - Cycle member"]
    processes["Processes - Cycle member"]
  end
  reporting["Reporting - Waiting on cycle 1"]
  tables -->|"supplies table required by Processes"| processes
  processes -->|"supplies column required by Tables"| tables
  processes -->|"supplies process required by Reporting"| reporting
```

For large cyclic graphs, condense SCCs into an overview DAG and provide separate component-level detail. Never hide a cycle-breaking edge just to obtain a tidy picture.

Moving common definitions to an earlier base solution is a possible remediation pattern, not an automatically safe modification or a guarantee of resolution.

### 4.4 Blocker and source-candidate evidence

Explain the direct blocker near its consumer: missing selected prerequisite, unavailable/incomplete manifest, insufficient version, duplicate/ambiguous variant or blocked provider. Distinguish direct causes from propagated consequences.

```mermaid
flowchart LR
  accTitle: Illustrative missing prerequisite evidence
  accDescr: Sales is blocked. Legacy is only a source candidate; finding it does not prove target readiness.
  missing["Missing selected prerequisite: sample_account.sample_code"]
  consumer["Sales - Blocked"]
  subgraph candidates["Source candidates: investigate or export"]
    legacy["Legacy 1.0 - Source-only membership"]
  end
  missing -->|"declared component prerequisite"| consumer
  legacy -. "membership only; not selected-provider proof" .-> missing
```

Preserve complete/partial/unavailable/unsearched lookup distinctions. Active/Default are source containers, not automatically installation packages. Table-shell membership does not prove children are included. An unselected source candidate must not silently enter the order.

## 5. Implementation shape

The current installation function's local `prerequisites`, `prerequisiteEdges`, `blockers`, cycle computations and `installable` ordering are the best starting point. `analyzeDependencies()` alone is not the complete installation plan: it does not expose all solution-level/version/inferred-order/blocker work performed by the guide.

Recommended extraction, **without changing semantics**:

1. A pure installation-analysis module returns stable solution IDs, dependency evidence, typed edge origin, direct and propagated blocker reasons, existing order, SCCs and optional readiness layers.
2. The current Markdown tables consume that model and retain their existing content/order.
3. A separate Mermaid serializer consumes the same model for overview/focus diagrams.
4. Spreadsheet rows consume the same data model when adding richer Excel views.

Suggested model fields:

| Entity | Important fields |
|---|---|
| Solution node | Stable identity incorporating unique name, version and managed state; display label; selected status; installation status; step; optional readiness layer. |
| Prerequisite edge | Provider/consumer IDs; origin; required component type/ID/schema/table; dependency classification; evidence. |
| Blocker | Stable reason category; affected consumer; direct versus propagated origin; supporting edge/collection context. |
| Cycle | SCC ID; member IDs; essential internal edges; downstream affected consumers. |
| Source candidate | Source identity and membership evidence; search completeness; explicit non-target/non-selected status. |

Use generated Mermaid IDs, not user/component names as raw syntax. Normalize identities using existing helpers, quote labels for the actual grammar, and retain deterministic ordering. Do not collect extra data solely to decorate a diagram.

Keep the installation-guide opt-in and existing diagram/settings policy explicit. Adding diagrams must not force generation of unrelated sections, suppress the textual guide or change dependency classification.

## 6. Size, readability and accessibility

- Start with one overview; generate cycle/blocker focus views only when those cases exist.
- Split by connected component or focus solution before rendering an enormous graph. Make aggregations/omissions explicit and retain the full evidence table.
- Benchmark real fixtures before selecting hard node/edge budgets; no universal safe limit was established here.
- Include visible captions, arrow-direction legends, `accTitle`/`accDescr` where supported, and textual status labels.
- Keep order and evidence in semantic tables/lists. Colour alone must not distinguish ready/blocked/circular states.
- Verify WCAG 2.2 AA contrast across themes and forced colours; check keyboard zoom/fullscreen/source controls, readable label sizing and reflow around diagram containers.
- A PDF image has no equivalent SVG accessibility tree. Keep readable adjacent tables.
- Do not add animated steps by default. Reduced-motion handling and static exports are essential.

The browser checks below verify SVG structure and metadata, not manual screen-reader, keyboard or contrast conformance.

## 7. Export implications

| Output | Recommended contract |
|---|---|
| Markdown | Standard Mermaid fences plus complete textual tables. Document that third-party consumers may use a different Mermaid version. |
| In-app viewer | Reuse the shared render queue/cache, strict security, SVG text labels and selected theme. Preserve captions and source/error fallback. |
| HTML | Reuse shared rendering and inline SVG; do not add remote Mermaid/icon dependencies. |
| PDF | Render/rasterize locally and keep diagrams small enough to remain readable. The raster helper limits dimensions to 4000px; use tables for full-fidelity content and accessibility. |
| Excel | Preserve installation rows and component evidence. Add normalized Nodes, Edges, Cycles and Readiness tables if useful. Diagram images are a separate capability decision. |

**Excel implementation:** the installation-workbook exporter skips Mermaid fences and retains guide tables. It also writes normalized installation nodes, dependency edges, cycle membership, readiness, blockers, dependency evidence, target prerequisites and source membership from the shared analysis. SVG/PNG embedding is not implemented.

The 12.3.0 migration already fixes root-level SVG text-label configuration. It also ensures exceptions inside an asynchronous image-load callback reject rasterization and reach the documented source fallback rather than leaving PDF generation unresolved.

## 8. Suggested delivery order and acceptance cases

1. Extract/test the installation model without changing existing Markdown behaviour.
2. Add selected dependency overview and SCC-focused diagrams behind the existing diagram policy or an explicit new guide-diagram option.
3. Add readiness layers and direct blocker views, with sequential-import wording.
4. Wire Markdown, viewer, HTML, PDF and Excel coherently; test all formats.
5. Add optional inventory/reference/hierarchy views only where data collection is sufficient.
6. Treat authored process/architecture/strategy diagrams as a separate feature, not automatic metadata inference.

Required fixtures should cover: no solutions; one independent solution; a linear chain; independent branches; a diamond; several disconnected components; unavailable manifests; duplicate/version variants; insufficient selected version; external Microsoft prerequisites; one cycle; two disjoint cycles; a non-cycle dependent waiting on a cycle; an independently ready branch; ambiguous provider candidates; declared versus inferred edges; partial source search; table shells versus include-all-subcomponent evidence; long/quoted/non-ASCII labels; and graph-budget overflow.

Assertions should include unchanged sequential ordering, correct provider -> consumer display direction, no false cycle membership, correct blocker propagation, consistent edge/table evidence, deterministic IDs, strict configuration, theme consistency, and explicit handling of Mermaid fences in XLSX.

## 9. Validation performed

| Check | Result |
|---|---|
| Local library integrity | Passed: 46 hashed upstream files and all 32 website pages. |
| Skill validation | Passed: frontmatter, authored local links, 34 syntax-page routes and nine original examples. |
| Application dependency | `npm ls mermaid --depth=0`: resolved **12.3.0**. |
| Type-check | `npm run type-check`: passed. |
| Focused regression tests | `npx vitest run src/components/ui/MermaidDiagram.test.ts src/api/documentRendering.test.ts src/generator/markdownGenerator.test.ts src/api/pdfExporter.test.ts src/api/excelExporter.test.ts`: **59 passed**. |
| Browser rendering | All nine original examples rendered through the app's shared renderer in neutral and dark themes: **18 successful SVGs**, no `foreignObject` labels. |
| HTML/PDF browser smoke | Nine inline HTML SVGs, nine successful PNG rasterizations, and a generated PDF with `%PDF-` header. |
| Production startup | Built application loaded successfully with its classic script and same-origin assets; the welcome heading and file input were present. |
| SVG accessibility metadata | The eight examples containing `accTitle`/`accDescr` retained both in rendered SVG; the XY example has a visible chart title but requires an accompanying accessible summary/table. |
| Distribution | `npm run build` and `npm run validate:dist`: passed; `npm run validate:offline`: passed. |

The browser smoke imported application rendering/export modules in a controlled local Vite test context. The development bootstrap's React-refresh setup needed test-harness initialization because the app's classic-script transformation is designed for the PPTB production bundle. No production CSP was weakened. This was not a connected Dataverse test or a complete manual viewer/accessibility test.

### Implementation follow-up

- The focused installation, dependency, Markdown, Excel, HTML, PDF, Mermaid and caption regression suite passed **113 tests** across eight files. Lint, the production build, offline manifest validation and distribution validation also passed.
- Production UI testing with two synthetic solution ZIPs verified individual and full-ZIP installation workbooks. All eight structured evidence worksheets matched, and neither workbook contained Mermaid source fences.
- With companion diagrams enabled, the main guide retained its readiness table and the Markdown ZIP included a separate installation-diagram document. Turning diagrams off retained the guide's text tables.
- Nine generated installation and inventory/reference/ERD diagrams rendered in both neutral and dark themes, including a target prerequisite, cycle/downstream impact and quoted Unicode labels. Their HTML captions, PNG rasterization and PDF output were checked. The production UI also exported a dark-theme guide to HTML and PDF with the diagrams present.
- The renderer now preserves each resolved Mermaid theme's background. Sampled neutral and dark flowchart text and lines exceeded their respective 4.5:1 and 3:1 contrast thresholds, and PNG pixel checks confirmed the background survived rasterization. `npm run test:contrast` also passed for the application's light and dark theme tokens.
- A keyboard Enter check operated a diagram's zoom control and retained visible focus. Forced-colour and reduced-motion media emulation preserved the tested controls and captions. These samples do not establish WCAG conformance; full keyboard, screen-reader, forced-colour and Power Platform ToolBox host testing remain necessary.

The follow-up production bundle is approximately **8.17 MB** before gzip (**2.42 MB** gzip). The build emits the single-chunk size warning; the existing PPTB-compatible single-bundle architecture remains unchanged. Recheck size and startup behaviour when adding diagram families or layout/icon integrations.

The broad diagram-family matrix is a suitability assessment. Only the nine original examples received full browser-render/export smoke coverage; keyword registration does not establish complete support for every advanced syntax feature.
