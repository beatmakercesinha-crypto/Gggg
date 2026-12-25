export function BeatzoneLogo() {
  return (
    <svg
      viewBox="0 0 420 124"
      className="w-full max-w-[340px] h-auto select-none drop-shadow-[0_0_24px_rgba(0,240,255,0.45)]"
      aria-label="Beatzone Rhythm"
    >
      <defs>
        <linearGradient id="bzMainGrad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#00F0FF" />
          <stop offset="48%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#FF2BD6" />
        </linearGradient>
        <linearGradient id="bzAccentGrad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#FF2BD6" />
          <stop offset="50%" stopColor="#FFD12A" />
          <stop offset="100%" stopColor="#00F0FF" />
        </linearGradient>
      </defs>

      {/* Subtle geometric neon horizon bars */}
      <line x1="28" y1="22" x2="132" y2="22" stroke="#00F0FF" strokeWidth="2.5" strokeLinecap="round" opacity="0.85" />
      <line x1="288" y1="22" x2="392" y2="22" stroke="#FF2BD6" strokeWidth="2.5" strokeLinecap="round" opacity="0.85" />
      <polygon points="210,8 220,22 210,27 200,22" fill="#00F0FF" />

      {/* Main Title Wordmark */}
      <text
        x="210"
        y="74"
        textAnchor="middle"
        fill="url(#bzMainGrad)"
        fontFamily="Orbitron, sans-serif"
        fontWeight="900"
        fontSize="48"
        letterSpacing="4"
      >
        BEATZONE
      </text>

      {/* Accent divider track */}
      <rect x="74" y="85" width="272" height="3" rx="1.5" fill="url(#bzAccentGrad)" />

      {/* Subtitle */}
      <text
        x="210"
        y="112"
        textAnchor="middle"
        fill="#E9F7FF"
        fontFamily="Orbitron, sans-serif"
        fontWeight="700"
        fontSize="16"
        letterSpacing="11"
        opacity="0.95"
      >
        RHYTHM
      </text>
    </svg>
  );
}
