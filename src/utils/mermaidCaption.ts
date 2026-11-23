/** Uses the diagram's accessible title before legacy caption comments. */
export function mermaidCaption(source: string): string {
  const title = source.match(/^\s*accTitle\s*:\s*([^\r\n]+)$/m)?.[1]?.trim();
  if (title) return title;
  const comment = source.match(/^\s*%%(?!\{)\s*(.*?)\s*%%\s*$/m)?.[1]?.trim();
  return comment || 'Diagram';
}
