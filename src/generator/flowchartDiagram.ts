export interface FlowchartNode {
  key: string;
  label: string;
  group?: string;
}

export interface FlowchartEdge {
  from: string;
  to: string;
  label: string;
  contextual?: boolean;
  emphasized?: boolean;
}

const MAX_NODES_PER_DIAGRAM = 24;
const MAX_EDGES_PER_DIAGRAM = 36;
const MAX_DIAGRAMS_PER_VIEW = 8;

/** Labels are data, never Mermaid identifiers or syntax. Full values remain in the accompanying tables. */
export function flowchartLabel(value: string): string {
  return Array.from(value, (character) => {
    const code = character.codePointAt(0)!;
    return code < 32 || (code >= 127 && code <= 159) || code === 0x2028 || code === 0x2029 ? ' ' : character;
  }).join('')
    .replace(/&/g, ' and ')
    .replace(/["`]/g, "'")
    .replace(/[<>[\]{}|\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface DiagramPart {
  nodes: FlowchartNode[];
  edges: FlowchartEdge[];
}

/**
 * Splits weakly connected components into bounded diagrams. Nodes may repeat
 * across parts so every displayed edge retains both endpoints.
 */
export function renderBoundedFlowcharts(
  title: string,
  description: string,
  nodes: FlowchartNode[],
  edges: FlowchartEdge[],
  maxParts = MAX_DIAGRAMS_PER_VIEW,
): string[] {
  if (!nodes.length) return [];
  if (!Number.isInteger(maxParts) || maxParts < 1) throw new Error(`Invalid diagram limit for ${title}.`);
  const nodeByKey = new Map(nodes.map((node) => [node.key, node]));
  if (nodeByKey.size !== nodes.length) throw new Error(`Duplicate node identity in ${title}.`);
  const adjacent = new Map(nodes.map((node) => [node.key, new Set<string>()]));
  edges.forEach((edge) => {
    if (!nodeByKey.has(edge.from) || !nodeByKey.has(edge.to)) {
      throw new Error(`Missing edge endpoint in ${title}.`);
    }
    adjacent.get(edge.from)!.add(edge.to);
    adjacent.get(edge.to)!.add(edge.from);
  });

  const visited = new Set<string>();
  const components: string[][] = [];
  const isolated: string[] = [];
  nodes.forEach((node) => {
    if (visited.has(node.key)) return;
    if (!adjacent.get(node.key)!.size) {
      visited.add(node.key);
      isolated.push(node.key);
      return;
    }
    const component: string[] = [];
    const queue = [node.key];
    visited.add(node.key);
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const current = queue[cursor];
      component.push(current);
      for (const neighbor of adjacent.get(current)!) {
        if (!visited.has(neighbor)) {
          visited.add(neighbor);
          queue.push(neighbor);
        }
      }
    }
    components.push(component);
  });

  const parts: DiagramPart[] = [];
  components.forEach((component) => {
    const keys = new Set(component);
    const componentEdges = edges.filter((edge) => keys.has(edge.from) && keys.has(edge.to));
    let partKeys = new Set<string>();
    let partEdges: FlowchartEdge[] = [];
    const finish = () => {
      if (partKeys.size) parts.push({
        nodes: nodes.filter((node) => partKeys.has(node.key)),
        edges: partEdges,
      });
      partKeys = new Set();
      partEdges = [];
    };
    componentEdges.forEach((edge) => {
      const newKeys = new Set([...partKeys, edge.from, edge.to]);
      if (partEdges.length >= MAX_EDGES_PER_DIAGRAM || newKeys.size > MAX_NODES_PER_DIAGRAM) finish();
      partKeys.add(edge.from);
      partKeys.add(edge.to);
      partEdges.push(edge);
    });
    finish();
  });
  for (let index = 0; index < isolated.length; index += MAX_NODES_PER_DIAGRAM) {
    parts.push({ nodes: isolated.slice(index, index + MAX_NODES_PER_DIAGRAM).map((key) => nodeByKey.get(key)!), edges: [] });
  }

  const result: string[] = [];
  parts.slice(0, maxParts).forEach((part, partIndex) => {
    const ids = new Map(part.nodes.map((node, index) => [node.key, `n${index + 1}`]));
    const lines = [
      'flowchart LR',
      `  accTitle: ${flowchartLabel(title)}${parts.length > 1 ? ` - part ${partIndex + 1}` : ''}`,
      `  accDescr: ${flowchartLabel(description)}`,
    ];
    const groups = new Map<string, FlowchartNode[]>();
    part.nodes.forEach((node) => {
      if (node.group) groups.set(node.group, [...(groups.get(node.group) ?? []), node]);
      else lines.push(`  ${ids.get(node.key)}["${flowchartLabel(node.label)}"]`);
    });
    [...groups.entries()].forEach(([group, members], index) => {
      lines.push(`  subgraph group${index + 1}["${flowchartLabel(group)}"]`);
      members.forEach((node) => lines.push(`    ${ids.get(node.key)}["${flowchartLabel(node.label)}"]`));
      lines.push('  end');
    });
    part.edges.forEach((edge) => {
      const arrow = edge.contextual ? '-.->' : edge.emphasized ? '==>' : '-->';
      lines.push(`  ${ids.get(edge.from)} ${arrow}|"${flowchartLabel(edge.label)}"| ${ids.get(edge.to)}`);
    });
    if (parts.length > 1) result.push(`**${title}: part ${partIndex + 1} of ${parts.length}.**`, '');
    result.push('```mermaid', ...lines, '```', '');
  });
  if (parts.length > 1) {
    result.push('Some nodes can appear in more than one part so each displayed connection retains its endpoints.', '');
  }
  if (parts.length > maxParts) {
    result.push(`Showing ${maxParts} of ${parts.length} diagram parts for readability. The accompanying tables contain the complete data.`, '');
  }
  return result;
}
