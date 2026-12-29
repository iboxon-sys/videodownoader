const BULB_PALETTE = [
  '#D4A437', // warm champagne gold
  '#C8282B', // festive crimson berry
  '#23634F', // evergreen pine glass
  '#E6C66E', // soft candlelight gold
  '#C8282B',
  '#D4A437',
];

const BULB_COUNT = 22;

export function FestiveGarland() {
  const width = 1440;
  const segments = 6;
  const segWidth = width / segments;

  const wirePaths: string[] = [];
  for (let i = 0; i < segments; i++) {
    const x0 = i * segWidth;
    const xMid = x0 + segWidth / 2;
    const x1 = (i + 1) * segWidth;
    wirePaths.push(`M ${x0} 1 Q ${xMid} 14 ${x1} 1`);
  }

  const bulbs = Array.from({ length: BULB_COUNT }, (_, idx) => {
    const t = (idx + 0.5) / BULB_COUNT;
    const x = t * width;
    const localT = (t * segments) % 1;
    // Quadratic bezier Y value matching M(0,1) Q(0.5,14) (1,1)
    const y = (1 - localT) * (1 - localT) * 1 + 2 * (1 - localT) * localT * 14 + localT * localT * 1;
    const color = BULB_PALETTE[idx % BULB_PALETTE.length];
    return { x, y, color, delay: (idx % 5) * 0.9 };
  });

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute right-0 -bottom-[22px] left-0 h-[22px] overflow-hidden"
    >
      <svg
        viewBox={`0 0 ${width} 22`}
        preserveAspectRatio="none"
        className="h-full w-full"
      >
        <path
          d={wirePaths.join(' ')}
          fill="none"
          stroke="rgba(19,38,32,0.22)"
          strokeWidth="1.2"
        />
        {bulbs.map((bulb, idx) => (
          <g key={idx}>
            <line
              x1={bulb.x}
              y1={bulb.y}
              x2={bulb.x}
              y2={bulb.y + 3}
              stroke="rgba(19,38,32,0.28)"
              strokeWidth="1"
            />
            <circle
              cx={bulb.x}
              cy={bulb.y + 5.2}
              r="2.9"
              fill={bulb.color}
              className="ovf-garland-bulb"
              style={{ animationDelay: `${bulb.delay}s` }}
            />
            <circle
              cx={bulb.x}
              cy={bulb.y + 5.2}
              r="6"
              fill={bulb.color}
              opacity="0.16"
            />
          </g>
        ))}
      </svg>
    </div>
  );
}
