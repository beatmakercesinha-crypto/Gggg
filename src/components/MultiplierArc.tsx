interface MultiplierArcProps {
  multiplier: number;
  progress: number; // 0..10
  combo: number;
  dropActive: boolean;
}

/**
 * Curved neon right-flank multiplier arc gauge inspired by arcade rhythm HUDs.
 * Uses pure SVG + tabular-nums with zero backdrop-filter over WebGL.
 */
export function MultiplierArc({ multiplier, progress, combo, dropActive }: MultiplierArcProps) {
  const pct = Math.max(0, Math.min(1, progress / 10));
  const arcRadius = 66;
  const cx = 86;
  const cy = 92;
  // Sweep right-hand arc from -70 deg to +70 deg
  const totalAngle = (140 * Math.PI) / 180;
  const arcLength = arcRadius * totalAngle;
  const dashOffset = arcLength * (1 - pct);

  const startX = cx + arcRadius * Math.cos((-70 * Math.PI) / 180);
  const startY = cy + arcRadius * Math.sin((-70 * Math.PI) / 180);
  const endX = cx + arcRadius * Math.cos((70 * Math.PI) / 180);
  const endY = cy + arcRadius * Math.sin((70 * Math.PI) / 180);
  const arcPath = `M ${startX.toFixed(1)} ${startY.toFixed(1)} A ${arcRadius} ${arcRadius} 0 0 1 ${endX.toFixed(1)} ${endY.toFixed(1)}`;

  const strokeColor = dropActive ? '#00F0FF' : multiplier >= 6 ? '#FFD12A' : '#FF2BD6';

  return (
    <div className="relative w-[138px] h-[184px] flex flex-col items-end justify-center select-none pointer-events-none">
      <svg
        viewBox="0 0 165 184"
        className="w-full h-full overflow-visible"
        aria-label={`Multiplier ${multiplier}x, combo ${combo}`}
      >
        <defs>
          <linearGradient id="arcFillGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor={dropActive ? '#00F0FF' : '#FF2BD6'} stopOpacity="0.28" />
            <stop offset="100%" stopColor={dropActive ? '#FF2BD6' : '#6C2BD9'} stopOpacity="0.06" />
          </linearGradient>
        </defs>

        {/* Wedge backing shape echoing reference #1 */}
        <path
          d={`M 60 22 L ${startX.toFixed(1)} ${startY.toFixed(1)} A ${arcRadius} ${arcRadius} 0 0 1 ${endX.toFixed(1)} ${endY.toFixed(1)} L 60 162 Z`}
          fill="url(#arcFillGrad)"
        />

        {/* Track */}
        <path
          d={arcPath}
          fill="none"
          stroke="rgba(255,255,255,0.18)"
          strokeWidth="8"
          strokeLinecap="round"
        />

        {/* Progress Arc */}
        <path
          d={arcPath}
          fill="none"
          stroke={strokeColor}
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={arcLength}
          strokeDashoffset={dashOffset}
          style={{ transition: 'stroke-dashoffset 120ms ease-out, stroke 200ms ease' }}
        />

        {/* Multiplier readout */}
        <text
          x="104"
          y="78"
          textAnchor="middle"
          fill="#FFE84D"
          fontFamily="Orbitron, sans-serif"
          fontWeight="900"
          fontSize="30"
          className="tabular-nums"
        >
          {multiplier}x
        </text>
        <text
          x="104"
          y="94"
          textAnchor="middle"
          fill="#F4E8FF"
          fontFamily="Rajdhani, sans-serif"
          fontWeight="700"
          fontSize="11"
          letterSpacing="1.6"
        >
          MULTIPLIER
        </text>

        {/* Combo progress fraction */}
        <text
          x="104"
          y="122"
          textAnchor="middle"
          fill={dropActive ? '#00F0FF' : '#FFFFFF'}
          fontFamily="Orbitron, sans-serif"
          fontWeight="800"
          fontSize="20"
          className="tabular-nums"
        >
          {combo}
        </text>
        <text
          x="104"
          y="137"
          textAnchor="middle"
          fill="#D4C2F8"
          fontFamily="Rajdhani, sans-serif"
          fontWeight="700"
          fontSize="11"
          letterSpacing="1.6"
        >
          COMBO ({progress}/10)
        </text>
      </svg>
    </div>
  );
}
