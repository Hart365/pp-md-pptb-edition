import type { ParsedSolution } from '../types/solution';
import { missingDependenciesNotice, MISSING_DEPENDENCIES_NOTE } from './missingDependencies';
import { heading, headingAnchor, mdEscape } from './markdownFormatting';
import { appendBackToTopLinks } from './documentSplitter';
import {
  analyzeDependencies, dependencyKey, describeDependencyLocations, describeEnvironmentSolution, describeRequired,
  environmentProviders, isSourceContainer, solutionNameOf, type DependencyResolution, type DependencyStatus,
} from './dependencyAnalysis';
import { analyzeInstallation, type InstallationAnalysis } from './installationAnalysis';
import { installationDiagramSection } from './installationDiagrams';

export { analyzeInstallation, type InstallationAnalysis } from './installationAnalysis';

const table = (headers: string[], rows: string[][]) => [
  `| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`,
  ...[...new Set(rows.map((row) => `| ${row.map(mdEscape).join(' | ')} |`))],
];

const missingComponentHeaders = ['Solution', 'Missing Dependency', 'Dependency Type', 'Dependency Solution'];

function missingComponentRows(resolutions: DependencyResolution[]): string[][] {
  return resolutions.filter((resolution) => resolution.status === 'missing').map((resolution) => {
    const dependency = resolution.dependency;
    const candidates = environmentProviders(dependency).map((provider) => describeEnvironmentSolution(provider));
    const owner = resolution.owner
      ? `Declared owner: ${resolution.owner}${isSourceContainer(solutionNameOf(resolution.owner)) ? ' (source layer, not an installation package)' : ''}`
      : '';
    const source = candidates.length ? `Source candidates: ${candidates.join('; ')}${dependency.environmentSolutions?.status === 'partial' ? ' (search incomplete)' : ''}`
      : `Source search: ${describeDependencyLocations(dependency)}`;
    return [resolution.consumer, describeRequired(dependency).slice(dependency.requiredType.length + 2),
      dependency.requiredType, [owner, source].filter(Boolean).join('; ')];
  });
}

export interface InstallationGuideOptions {
  includeDiagrams?: boolean;
}

export function renderInstallationMarkdown(plan: InstallationAnalysis, options: InstallationGuideOptions = {}): string {
  const {
    analysis, selected, prerequisites, blockers, installable, missingRows, environmentTable,
    templateRows, notes, circularRows, selectedDependencyRows, blockingSelectedCount, resolvedRows,
    includedRows, platformRows, searchRows, locationRows, count, searchCount, stepOf, stepLabel,
  } = plan;
  const missingComponents = missingComponentRows(analysis.resolutions);
  const name = (solution: ParsedSolution) => solution.metadata.uniqueName;
  const intro = [heading(1, 'Solution Installation Guide'), '',
    'This guide analyses selected solution ZIPs and collected Dataverse solution metadata. Each declared import prerequisite is checked against its declaring solution, other selected solutions, the standard Dataverse platform and Microsoft-supplied solutions. In connected mode, Found in searches all visible source-environment solutions, including unselected managed and unmanaged solutions, by required component ID and type and by available parent-table inclusion behaviour. Only selected solutions have their prerequisites checked. This is not a target-environment check and does not automatically add found solutions to the installation order.', ''];
  const body = [
    heading(2, 'Summary'), '',
    ...table(['Measure', 'Count'], [
      ['Selected solutions', String(selected.length)], ['Ready to install (numbered steps)', String(installable.length)],
      ['Blocked solutions', String(blockers.size)], ['Declared import prerequisites', String(analysis.resolutions.length)],
      ['Included in the declaring solution', String(count('included'))], ['Provided by another selected solution', String(count('selected'))],
      ['Selected-solution dependencies resolved by installation order', String(selectedDependencyRows.length - blockingSelectedCount)],
      ['Selected-solution dependencies that are blockers', String(blockingSelectedCount)],
      ['Standard platform components', String(count('platform'))], ['Target environment prerequisites to verify', String(environmentTable.length)],
      ['Blocking issues', String(missingRows.length)],
    ]), '',
    heading(2, 'Installation Order'), '',
    !selected.length ? 'No solutions were selected; there is no installation order to calculate.'
      : blockers.size ? '**Action required: blocked solutions are not installation steps. Resolve the blockers below and regenerate this guide.**'
        : 'No missing dependencies were found. Import the solutions in this order, waiting for each import to finish before starting the next.', '',
    ...(installable.length ? table(['Order', 'Solution', 'Version', 'Install After', 'Status'], installable.map((solution, index) => [
      String(index + 1), name(solution), solution.metadata.version,
      [...(prerequisites.get(solution)?.keys() ?? [])].sort((left, right) => (stepOf(left) ?? 0) - (stepOf(right) ?? 0) || name(left).localeCompare(name(right)))
        .map((provider) => `${name(provider)} (${stepLabel(provider).toLowerCase()})`).join(', ') || 'No selected prerequisites', 'Ready',
    ])) : selected.length ? ['No solution can be installed until the issues below are resolved.'] : []), '',
    heading(2, 'Dependency Readiness Layers'), '',
    'Layers describe selected prerequisite readiness, not permission to import in parallel. Follow the numbered installation order and wait for each import to finish.', '',
    ...(installable.length ? table(['Layer', 'Solution', 'Version', 'Installation Step', 'Install After', 'Status'], installable.map((solution) => [
      String(plan.readiness.get(solution)), name(solution), solution.metadata.version, String(stepOf(solution)),
      [...(prerequisites.get(solution)?.keys() ?? [])].map((provider) => `${name(provider)} (${stepLabel(provider).toLowerCase()})`).join(', ') || 'No selected prerequisites',
      'Ready',
    ])) : ['No selected solution currently has a safe numbered installation step.']), '',
    ...(blockers.size ? [heading(2, 'Blocked Solutions'), '', ...table(['Solution', 'Reason'],
      selected.filter((solution) => blockers.has(solution)).map((solution) => [name(solution), blockers.get(solution)!.join(' ')])), ''] : []),
    ...(circularRows.length ? [heading(2, 'Circular Dependencies'), '',
      'These selected-solution edges form dependency cycles; no sequential import order can satisfy them. Rows identify components where supplied; declared solution-level prerequisites have no component identity. Move shared tables/columns into an earlier base solution, split dependent customisations into a later solution, or remove the cyclic references, then regenerate. Solutions that only depend on a cycle are shown separately as waiting for a blocked prerequisite.', '',
      ...table(['Solution', 'Depends On', 'Dependent Component', 'Required Component', 'Schema / Logical Name', 'Component ID', 'Evidence'], circularRows), ''] : []),
    ...(missingComponents.length ? [heading(2, 'Components to Add'), '',
      'The following components are missing from the selected solutions. Add each component to an appropriate solution and export it, or install a compatible prerequisite solution first. Declared owners and source candidates are leads to verify, not proof of package contents or target availability.', '',
      ...table(missingComponentHeaders, missingComponents), ''] : []),
    heading(2, 'Missing Dependencies and Import Blockers'), '',
    ...(missingRows.length ? [
      'These entries block a safe installation order and require action before importing the affected solution. Missing components may need to be included in a selected ZIP or installed in the target environment.', '',
      'Found in reports direct solution-component membership and parent tables explicitly including all subcomponents in the connected source environment under the current user’s permissions. It is not proof of package contents or target availability. Active and Default are source containers, not installation packages. ZIP-only input is not searched; unavailable searches are not reported as empty results.', '',
      ...table(['Dependent Solution', 'Dependent Component', 'Required Component', 'Table', 'Column', 'Schema / Logical Name', 'Component ID', 'Expected Owner', 'Found in', 'Action'], missingRows),
    ] : [selected.length
      ? 'No missing dependencies. Every declared prerequisite is included in its own solution, provided by another selected solution, or is a standard/environment component.'
      : 'No prerequisites were evaluated because no solutions were selected.']), '',
    ...(locationRows.length ? [heading(2, 'Where Missing Items Were Found'), '',
      'Each missing item, grouped by the source-environment solution that contains it. Add or install these solutions to resolve the blockers. An item can appear under several solutions.', '',
      ...table(['Source-Environment Solution', 'Type', 'Needed By', 'Missing Items', 'Required Components'], locationRows), ''] : []),
    ...(environmentTable.length ? [heading(2, 'Target Environment Prerequisites'), '',
      'Supplied by Microsoft or installed applications rather than the selected ZIPs. They are not missing from your selection, but they must exist in the target environment.', '',
      ...table(['Owner / Application', 'Required Components', 'Needed By', 'Action'], environmentTable), ''] : []),
    ...(resolvedRows.length ? [heading(2, 'Dependencies Provided by Selected Solutions'), '',
      `Components required by one selected solution and supplied by another. ${selectedDependencyRows.length - blockingSelectedCount} of ${selectedDependencyRows.length} solution-to-solution dependencies are resolved by the [Installation Order](${headingAnchor('Installation Order')}) in this guide: the providing solution has an earlier numbered step, so no further action is needed beyond importing in order.${blockingSelectedCount ? ` **${blockingSelectedCount} ${blockingSelectedCount === 1 ? 'is a blocker' : 'are blockers'}** because the providing solution is blocked or the dependency is circular; blockers are listed first.` : ' None are blockers.'}`, '',
      ...table(['Status', 'Solution', 'Solution Step', 'Depends On', 'Provider Step', 'Required Components', 'Evidence'], resolvedRows), ''] : []),
    ...(includedRows.length ? [heading(2, 'Dependencies Included in the Same Solution'), '',
      'Declared prerequisites that are defined in the declaring solution source data itself. No action is needed.', '',
      ...table(['Solution', 'Count', 'Components'], includedRows), ''] : []),
    ...(platformRows.length ? [heading(2, 'Standard Platform Components'), '',
      'Standard Dataverse tables, columns and choices that exist in every environment. No action is needed.', '',
      ...table(['Solution', 'Components'], platformRows), ''] : []),
    ...(searchRows.length ? [heading(2, 'Source Environment Dependency Search'), '',
      'The following audit lists every declared prerequisite of the selected solutions, including resolved and environment prerequisites, so source locations are not hidden by classification. Searches span all accessible solutions, not just the selection or the solution browser filter. Counts are prerequisite records, not unique components or solutions.', '',
      ...table(['Search outcome', 'Prerequisite records'], [
        ['Complete', String(searchCount('complete'))], ['Partial (parent-table search incomplete)', String(searchCount('partial'))],
        ['Unavailable or incomplete', String(searchCount('unavailable'))],
        ['Component identity not searchable', String(searchCount('unsupported'))], ['Not searched (offline)', String(searchCount('unsearched'))],
      ]), '',
      'An empty complete result means no matching membership was visible, not that the component is absent from the environment. Table-based matches require a known table parent and explicit Include Subcomponents behaviour (0); selected-subcomponent tables (1) and shells (2) do not provide implicit matches. Direct membership takes precedence. Partial results retain known matches but may omit providers when a parent table cannot be resolved. Partial or unavailable searches require review of Diagnostics and a new collection run. Select/export a suitable found solution and regenerate; source discovery alone never clears an import blocker.', '',
      ...table(['Selected Solution', 'Dependent Component', 'Dependent Component ID', 'Required Component', 'Required Component ID', 'Classification', 'Found in'], searchRows), ''] : []),
    ...(templateRows.length ? [heading(2, 'Inferred Email Template References'), '',
      'Derived from email template metadata and placeholders, not the MissingDependencies manifest. Selected providers influence the order; unresolved references are verification items, not missing dependencies.', '',
      ...table(['Solution', 'Email Template', 'Referenced Component', 'Resolution'], templateRows), ''] : []),
    ...(notes.size ? [heading(2, 'Verification Notes'), '', ...[...notes].sort().map((note) => `- ${mdEscape(note)}`), ''] : []),
    ...(options.includeDiagrams ? installationDiagramSection(plan) : []),
    heading(2, 'How Dependencies Were Evaluated'), '',
    '1. **Included in the same solution:** the component ID, schema name or key is defined in the declaring ZIP, or the typed connected solution inventory includes the component. Table shells do not establish ownership of their columns.',
    '2. **Provided by a selected solution:** the manifest names a selected solution as owner, another selected solution defines the component, or (connected mode) the source-environment search finds the component in a selected solution, directly or through a table that includes all subcomponents. That solution is placed earlier in the order. The dependency is resolved by the installation order unless the providing solution is blocked or the two solutions depend on each other, in which case it is reported as a blocker.',
    '3. **Standard platform component:** owned by System/Basic, or a standard table, column or choice name without a customization prefix.',
    '4. **Target environment prerequisite:** owned by a Microsoft managed solution or installed application package, or an unmanaged customization of a standard form/view.',
    '5. **Missing:** anything else, including components owned by unselected custom solutions or unmanaged custom components from the source environment that are not in any selected solution.', '',
    heading(2, 'Installation Checklist'), '',
    '1. Resolve every Missing Dependency: investigate Found in candidates, select/export the appropriate prerequisite solution and regenerate, or verify its compatible installation in the target environment first.',
    '2. Confirm the Target Environment Prerequisites are installed and compatible.',
    '3. Back up the target environment and confirm publisher, managed/unmanaged import mode and solution versions.',
    '4. Import each numbered solution in order, waiting for each import to complete successfully.',
    '5. Configure connection references and environment variables, publish customizations, enable flows and verify apps and integrations.', '',
  ];
  const tocEntries = body.filter((line) => line.startsWith('## ')).map((line) => line.slice(3).trim());
  const toc = [heading(2, 'Table of Contents'), '',
    ...tocEntries.map((title) => `- [${title}](${headingAnchor(title)})`), ''];
  return appendBackToTopLinks([...intro, ...toc, ...body].join('\n'));
}

export function generateInstallationMarkdown(solutions: ParsedSolution[], options: InstallationGuideOptions = {}): string {
  return renderInstallationMarkdown(analyzeInstallation(solutions), options);
}

export interface DependencyReportOptions {
  dependencyContext?: ParsedSolution[];
  headingLevel?: number;
}

export function resolveSolutionDependencies(solution: ParsedSolution, context: ParsedSolution[] = []): DependencyResolution[] {
  const scope = new Set((solution.dependencySolutionUniqueNames ?? [solution.metadata.uniqueName]).map(dependencyKey));
  const available = new Set(context.map((candidate) => dependencyKey(candidate.metadata.uniqueName)));
  const covered = context.length > 0 && [...scope].every((name) => available.has(name));
  const analysis = analyzeDependencies(covered ? context : [solution, ...context]);
  return analysis.resolutions.filter((resolution) => scope.has(dependencyKey(resolution.consumer)));
}

export function generateDependencyReportMarkdown(
  solution: ParsedSolution,
  options: DependencyReportOptions = {},
): string {
  const { dependencyContext = [], headingLevel = 1 } = options;
  const resolutions = resolveSolutionDependencies(solution, dependencyContext);
  const notice = missingDependenciesNotice(solution);
  const title = headingLevel === 1 ? `${solution.metadata.displayName || solution.metadata.uniqueName}: Import Dependencies` : 'Import Dependencies';
  const of = (status: DependencyStatus) => resolutions.filter((resolution) => resolution.status === status);
  const rows = (status: DependencyStatus) => of(status).map((resolution) => [
    resolution.consumer, resolution.dependency.dependentName, resolution.dependency.dependentType,
    describeRequired(resolution.dependency).replace(/^[^:]+: /, ''), resolution.dependency.requiredType,
    resolution.providers.map((provider) => provider.metadata.uniqueName).join(', ') || resolution.owner || '–', resolution.reason,
  ]);
  const headers = ['Solution', 'Dependent Item', 'Item Type', 'Required Component', 'Required Type', 'Owner / Provider', 'Detail'];
  const section = (status: DependencyStatus, sectionTitle: string, intro?: string) => of(status).length
    ? [heading(headingLevel + 1, sectionTitle), '', ...(intro ? [intro, ''] : []), ...table(headers, rows(status)), ''] : [];
  return [heading(headingLevel, title), '', MISSING_DEPENDENCIES_NOTE, '',
    ...(notice ? ['Dependency information is unavailable or incomplete.', ''] : []),
    ...(resolutions.length ? [
      `${resolutions.length} declared prerequisites: ${of('missing').length} missing, ${of('environment').length} target environment prerequisites, ${of('platform').length} standard platform components, ${of('selected').length} provided by selected solutions, ${of('included').length} included in the same solution.`, '',
      heading(headingLevel + 1, 'Missing Dependencies'), '',
      ...(of('missing').length ? [
        'Add these components to an appropriate solution and export it, or install a compatible prerequisite solution first. Declared owners and source candidates must be verified; source membership does not prove package contents or target availability.', '',
        ...table(missingComponentHeaders, missingComponentRows(resolutions)), '',
        ...table(headers, rows('missing')),
      ]
        : ['No missing dependencies. Every declared prerequisite is included, provided by a selected solution, or a standard/environment component.']), '',
      ...section('environment', 'Target Environment Prerequisites', 'Not missing from the selection, but must exist in the target environment.'),
      ...section('selected', 'Provided by Selected Solutions'),
      ...section('included', 'Included in the Same Solution'),
      ...section('platform', 'Standard Platform Components'),
    ] : notice ? [] : ['No import prerequisites are declared in the solution ZIP.', '']),
  ].join('\n');
}
