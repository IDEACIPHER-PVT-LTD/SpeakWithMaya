import React from 'react';
import { Path } from 'react-native-svg';

export interface PathSegment {
  type: 'line' | 'arc';
  len: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  cx?: number;
  cy?: number;
  r?: number;
  a1?: number;
  a2?: number;
}

export function buildDesktopPathSegments(
  targetIdx: number,
  col1X: number,
  col2X: number,
  desktopYStart: number,
  desktopRowStep: number,
  xRight: number,
  xLeft: number,
  R: number
): { segments: PathSegment[]; totalLen: number } {
  return { segments: [], totalLen: 0 };
}

export function buildMobilePathSegments(
  targetIdx: number,
  mobileIconLeftX: number,
  mobileIconRightX: number,
  mobileYTrack1: number,
  mobileTierHeight: number,
  mobileR: number
): { segments: PathSegment[]; totalLen: number } {
  return { segments: [], totalLen: 0 };
}

export interface RoadmapGlowParticlesProps {
  svgPath: string;
  totalLen?: number;
  segments?: PathSegment[];
}

/**
 * Stationary Ambient Glow for Completed Roadmap Path.
 * Rendered as pure static SVG layers (no requestAnimationFrame / setState loop) so the
 * full-height roadmap SVG is rasterized once instead of re-rendering 60-120 times per second.
 */
export const RoadmapGlowParticles: React.FC<RoadmapGlowParticlesProps> = React.memo(({
  svgPath,
}) => {
  if (!svgPath) return null;

  return (
    <>
      {/* 1. Broad outer ambient glow aura */}
      <Path
        d={svgPath}
        stroke="rgba(96, 165, 250, 0.28)"
        strokeWidth="18"
        fill="none"
        strokeLinecap="round"
        opacity={0.55}
      />

      {/* 2. Mid vibrant radiant halo */}
      <Path
        d={svgPath}
        stroke="rgba(59, 130, 246, 0.40)"
        strokeWidth="13"
        fill="none"
        strokeLinecap="round"
        opacity={0.7}
      />
    </>
  );
});
