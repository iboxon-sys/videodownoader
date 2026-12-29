interface SnowfallProps {
  enabled: boolean;
}

const SNOWFLAKES: Array<{
  left: string;
  size: number;
  duration: number;
  delay: number;
  opacity: number;
  drift: number;
}> = [
  { left: '4%', size: 5, duration: 15, delay: -2, opacity: 0.55, drift: 18 },
  { left: '9%', size: 3.5, duration: 19, delay: -9, opacity: 0.42, drift: -16 },
  { left: '14%', size: 6, duration: 17, delay: -5, opacity: 0.48, drift: 22 },
  { left: '19%', size: 4, duration: 22, delay: -12, opacity: 0.38, drift: -14 },
  { left: '25%', size: 5, duration: 16, delay: -7, opacity: 0.5, drift: 16 },
  { left: '31%', size: 3, duration: 24, delay: -3, opacity: 0.35, drift: -20 },
  { left: '37%', size: 6.5, duration: 18, delay: -14, opacity: 0.45, drift: 24 },
  { left: '43%', size: 4, duration: 21, delay: -1, opacity: 0.4, drift: -12 },
  { left: '49%', size: 5, duration: 15.5, delay: -8, opacity: 0.46, drift: 15 },
  { left: '54%', size: 3.5, duration: 23, delay: -15, opacity: 0.34, drift: -18 },
  { left: '60%', size: 6, duration: 17.5, delay: -4, opacity: 0.5, drift: 20 },
  { left: '65%', size: 4, duration: 20, delay: -11, opacity: 0.4, drift: -16 },
  { left: '71%', size: 5.5, duration: 16.5, delay: -6, opacity: 0.48, drift: 18 },
  { left: '76%', size: 3.5, duration: 22.5, delay: -13, opacity: 0.36, drift: -14 },
  { left: '82%', size: 6, duration: 18.5, delay: -10, opacity: 0.46, drift: 22 },
  { left: '87%', size: 4.5, duration: 20.5, delay: -2.5, opacity: 0.42, drift: -18 },
  { left: '92%', size: 5, duration: 16, delay: -7.5, opacity: 0.5, drift: 14 },
  { left: '96%', size: 3.5, duration: 21.5, delay: -16, opacity: 0.36, drift: -12 },
  { left: '12%', size: 4, duration: 25, delay: -18, opacity: 0.32, drift: 12 },
  { left: '46%', size: 4.5, duration: 24, delay: -19, opacity: 0.32, drift: -14 },
  { left: '68%', size: 3.5, duration: 23, delay: -17, opacity: 0.34, drift: 16 },
  { left: '84%', size: 4, duration: 26, delay: -20, opacity: 0.3, drift: -15 },
];

export function Snowfall({ enabled }: SnowfallProps) {
  if (!enabled) return null;

  return (
    <div
      aria-hidden="true"
      data-testid="snowfall-layer"
      className="ovf-snowfall pointer-events-none fixed inset-0 z-10 overflow-hidden"
    >
      {SNOWFLAKES.map((flake, idx) => (
        <span
          key={idx}
          className="ovf-snowflake absolute -top-4 rounded-full bg-white shadow-[0_0_6px_rgba(19,38,32,0.18)] ring-1 ring-[#D7E3DF]/70"
          style={{
            left: flake.left,
            width: `${flake.size}px`,
            height: `${flake.size}px`,
            opacity: flake.opacity,
            animationDuration: `${flake.duration}s`,
            animationDelay: `${flake.delay}s`,
            ['--ovf-drift' as string]: `${flake.drift}px`,
          }}
        />
      ))}
    </div>
  );
}
