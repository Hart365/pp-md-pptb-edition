import { describe, expect, it } from 'vitest';
import { mermaidCaption } from './mermaidCaption';

describe('Mermaid captions', () => {
  it('uses the accessible title when present', () => {
    expect(mermaidCaption('flowchart LR\n  accTitle: Dependency readiness layers\n  a --> b'))
      .toBe('Dependency readiness layers');
  });

  it('uses legacy captions rather than interpreting theme directives as titles', () => {
    expect(mermaidCaption("%%{ init: { 'theme': 'neutral' } }%%\n%% Entity Relationship Diagram %%\nerDiagram"))
      .toBe('Entity Relationship Diagram');
    expect(mermaidCaption("%%{ init: { 'theme': 'neutral' } }%%\nflowchart LR"))
      .toBe('Diagram');
  });
});
