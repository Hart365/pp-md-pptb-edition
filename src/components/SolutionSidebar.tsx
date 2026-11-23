/**
 * @file SolutionSidebar.tsx
 * @description Navigation sidebar listing parsed solutions.  When multiple
 * ZIP files have been processed, this sidebar lets the user switch between
 * their generated documentation tabs.
 *
 * WCAG compliance:
 *  - 1.3.1 Info & Relationships: Uses <nav> with aria-label.
 *  - 2.1.1 Keyboard: All items keyboard-navigable.
 *  - 4.1.2 Name, Role, Value: aria-current="page" on the active item.
 *  - 1.4.3 Contrast: Active/hover states use tokens meeting 4.5:1.
 */

import styles from './SolutionSidebar.module.css';
import type { ParsedSolution } from '../types/solution';

export interface SolutionSidebarProps {
  /** All successfully parsed solutions */
  solutions: ParsedSolution[];
  /** Index of the currently visible solution */
  activeIndex: number;
  /** Optional index of the combined "All Selected Solutions" document */
  combinedIndex?: number;
  /** Whether the combined result has a separate diagrams document. */
  diagramsAvailable?: boolean;
  /** Whether the companion diagrams document is active. */
  diagramsActive?: boolean;
  /** Result indexes for standalone diagnostic/dependency reports. */
  reportIndexes?: number[];
  /** Result indexes that have a separate diagnostics document. */
  diagnosticsIndexes?: number[];
  /** Result index whose diagnostics document is being viewed, or -1. */
  diagnosticsActiveIndex?: number;
  /** Callback when the companion diagrams document is selected. */
  onSelectDiagrams?: () => void;
  /** Callback when a diagnostics document is selected. */
  onSelectDiagnostics?: (index: number) => void;
  /** Callback when the user selects a solution */
  onSelect: (index: number) => void;
  /** Callback to clear all solutions and return to the drop zone */
  onReset: () => void;
}

/**
 * Sidebar listing each parsed solution for navigation.
 */
export function SolutionSidebar({
  solutions,
  activeIndex,
  combinedIndex = -1,
  diagramsAvailable = false,
  diagramsActive = false,
  reportIndexes = [],
  diagnosticsIndexes = [],
  diagnosticsActiveIndex = -1,
  onSelectDiagrams,
  onSelectDiagnostics,
  onSelect,
  onReset,
}: SolutionSidebarProps) {
  if (solutions.length === 0) return null;
  const reportIndexSet = new Set(reportIndexes);
  const diagnostics = onSelectDiagnostics ? diagnosticsIndexes.filter((index) => solutions[index]) : [];
  const isMainActive = (index: number) => activeIndex === index && diagnosticsActiveIndex !== index
    && !(diagramsActive && index === combinedIndex);
  const diagnosticsLabel = (index: number) => index === combinedIndex
    ? 'All Selected Solutions'
    : solutions[index].metadata.displayName || solutions[index].metadata.uniqueName || 'Report';

  return (
    <nav
      className={styles.sidebar}
      aria-label="Solution navigation"
    >
      {/* Header */}
      <div className={styles.sidebarHeader}>
        <span className={styles.sidebarTitle} aria-hidden="true">📦</span>
        <span className={styles.sidebarTitleText}>Solutions</span>
        <button
          type="button"
          className={styles.resetBtn}
          onClick={onReset}
          aria-label="Clear all solutions and start over"
          title="Start over"
        >
          ✕
        </button>
      </div>

      {/* Consolidated document (2+ solutions) */}
      {combinedIndex >= 0 && solutions[combinedIndex] && (
        <div className={styles.combinedLinkPanel} aria-label="Consolidated documentation">
          <p className={styles.combinedTitle}>Consolidated</p>
          <button
            type="button"
            className={[styles.item, styles.combinedItem, isMainActive(combinedIndex) ? styles.active : ''].filter(Boolean).join(' ')}
            onClick={() => onSelect(combinedIndex)}
            aria-current={isMainActive(combinedIndex) ? 'page' : undefined}
            aria-label="View combined documentation for all selected solutions"
          >
            <span className={styles.solIcon} aria-hidden="true">🧩</span>
            <span className={styles.solName}>All Selected Solutions</span>
          </button>
          {diagramsAvailable && onSelectDiagrams && (
            <button
              type="button"
              className={[styles.item, styles.combinedItem, diagramsActive ? styles.active : ''].filter(Boolean).join(' ')}
              onClick={onSelectDiagrams}
              aria-current={diagramsActive ? 'page' : undefined}
              aria-label="View diagrams for all selected solutions"
            >
              <span className={styles.solIcon} aria-hidden="true">📊</span>
              <span className={styles.solName}>Diagrams</span>
            </button>
          )}
        </div>
      )}

      {(reportIndexes.some((index) => solutions[index]) || diagnostics.length > 0) && (
        <div className={styles.combinedLinkPanel} aria-label="Diagnostics and Dependencies">
          <p className={styles.combinedTitle}>Diagnostics and Dependencies</p>
          {reportIndexes.filter((index) => solutions[index]).map((index) => (
            <button
              key={`report-${index}`}
              type="button"
              className={[styles.item, styles.combinedItem, isMainActive(index) ? styles.active : ''].filter(Boolean).join(' ')}
              onClick={() => onSelect(index)}
              aria-current={isMainActive(index) ? 'page' : undefined}
              aria-label={`View ${solutions[index].metadata.displayName || 'diagnostic or dependency report'}`}
            >
              <span className={styles.solIcon} aria-hidden="true">📋</span>
              <span className={styles.solName}>{solutions[index].metadata.displayName || 'Report'}</span>
            </button>
          ))}
          {diagnostics.map((index) => (
            <button
              key={`diagnostics-${index}`}
              type="button"
              className={[styles.item, styles.combinedItem, diagnosticsActiveIndex === index ? styles.active : ''].filter(Boolean).join(' ')}
              onClick={() => onSelectDiagnostics?.(index)}
              aria-current={diagnosticsActiveIndex === index ? 'page' : undefined}
              aria-label={`View diagnostics for ${diagnosticsLabel(index)}`}
            >
              <span className={styles.solIcon} aria-hidden="true">🩺</span>
              <span className={styles.solName}>Diagnostics: {diagnosticsLabel(index)}</span>
            </button>
          ))}
        </div>
      )}

      {/* Solution list */}
      <ul className={styles.list} role="list">
        {solutions.map((sol, idx) => {
          if (idx === combinedIndex || reportIndexSet.has(idx)) return null;

          const isActive  = isMainActive(idx);
          const itemClass = [styles.item, isActive ? styles.active : ''].filter(Boolean).join(' ');

          return (
            <li key={`${sol.metadata.uniqueName}-${idx}`} className={styles.listItem}>
              <button
                type="button"
                className={itemClass}
                onClick={() => onSelect(idx)}
                aria-current={isActive ? 'page' : undefined}
                aria-label={`View documentation for ${sol.metadata.displayName}`}
              >
                <span className={styles.solIcon} aria-hidden="true">
                  {sol.metadata.isManaged ? '🔒' : '📄'}
                </span>
                <span className={styles.solName}>
                  {sol.metadata.displayName || sol.metadata.uniqueName}
                </span>
                <span className={styles.solVersion} aria-label={`Version ${sol.metadata.version}`}>
                  v{sol.metadata.version}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {/* Summary counts */}
      {solutions[activeIndex] && !reportIndexSet.has(activeIndex) && (
        <div className={styles.summaryPanel} aria-label="Active solution component counts">
          <p className={styles.summaryTitle}>Components</p>
          <dl className={styles.summaryList}>
            {[
              { label: 'Tables',      count: solutions[activeIndex].entities.length },
              { label: 'Processes',   count: solutions[activeIndex].processes.length },
              { label: 'Apps',        count: solutions[activeIndex].apps.length },
              { label: 'Web Res.',    count: solutions[activeIndex].webResources.length },
              { label: 'Plugins',     count: solutions[activeIndex].pluginAssemblies.length },
              { label: 'Roles',       count: solutions[activeIndex].securityRoles.length },
              { label: 'Env. Vars.',  count: solutions[activeIndex].environmentVariables.length },
            ]
              .filter((s) => s.count > 0)
              .map(({ label, count }) => (
                <div key={label} className={styles.summaryRow}>
                  <dt className={styles.summaryLabel}>{label}</dt>
                  <dd className={styles.summaryCount}>{count}</dd>
                </div>
              ))}
          </dl>
        </div>
      )}
    </nav>
  );
}
