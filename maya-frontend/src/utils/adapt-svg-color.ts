/**
 * Adapt custom SVG colors dynamically:
 * Replaces currentColor, stroke and fill colors with the level's selected accent color.
 */
export function adaptSvgColor(rawSvg: string, color: string): string {
  if (!rawSvg || !rawSvg.trim()) return '';
  let svg = rawSvg.trim();

  // If only a <path ...> was pasted without an <svg> wrapper, wrap it
  if (!svg.startsWith('<svg')) {
    return `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${svg}</svg>`;
  }

  // Replace currentColor
  svg = svg.replace(/currentColor/gi, color);

  // Check if stroke or fill is used
  const hasStroke = /stroke=["'](?!none|transparent)[^"']+["']/i.test(svg);
  const hasFill = /fill=["'](?!none|transparent)[^"']+["']/i.test(svg);

  if (hasStroke) {
    svg = svg.replace(/stroke=["'](?!none|transparent)[^"']+["']/gi, `stroke="${color}"`);
  }
  if (hasFill) {
    svg = svg.replace(/fill=["'](?!none|transparent)[^"']+["']/gi, `fill="${color}"`);
  }
  if (!hasFill && !hasStroke) {
    svg = svg.replace('<svg', `<svg stroke="${color}" fill="none"`);
  }

  return svg;
}
