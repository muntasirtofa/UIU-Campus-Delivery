import { cn } from '@/lib/utils'

/*
 * The sky behind the campus. Everything follows the theme class on <html>, so switching theme swings the sun down one
 * side while the moon climbs the other. Colours, the arc and the drift live in index.css under "Sky".
 */
const rand = (seed: number) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
const STARS = (() => { const r = rand(77); return Array.from({ length: 130 }, (_, i) => ({ x: r() * 100, y: r() ** 1.35 * 78, s: .5 + r() ** 3 * 1.5, o: .35 + r() * .65, g: i % 4 })) })()
const CRATERS = [[34, 30, 11], [62, 24, 6], [68, 56, 13], [36, 64, 8], [50, 82, 5], [22, 48, 4], [52, 44, 4]]
const PUFFS = ['M6 46a16 16 0 0 1 17-17 27 27 0 0 1 51-8 20 20 0 0 1 33 9 15 15 0 0 1 27 7 9.5 9.5 0 0 1 2 19H16A10 10 0 0 1 6 46Z', 'M4 50a11 11 0 0 1 14-11 19 19 0 0 1 35-10 25 25 0 0 1 46-2 17 17 0 0 1 27 12 10 10 0 0 1 9 17H14A9 9 0 0 1 4 50Z']
const CLOUDS = [{ x: 50, y: 9, w: 250, d: 150, p: 0 }, { x: 66, y: 20, w: 320, d: 120, p: 1 }, { x: 34, y: 17, w: 150, d: 190, p: 1 }, { x: 10, y: 7, w: 190, d: 170, p: 0 }, { x: 78, y: 5, w: 180, d: 210, p: 0 }, { x: 24, y: 25, w: 110, d: 230, p: 0 }]

export function Sky({ className }: { className?: string }) {
  return (
    <div className={cn('sky', className)} aria-hidden>
      <div className="sky-night">
        {[0, 1, 2, 3].map(g => <svg key={g} className="sky-stars" style={{ animationDelay: `${-g * 1.7}s`, animationDuration: `${4.5 + g * 1.3}s` }}>{STARS.filter(s => s.g === g).map((s, i) => <circle key={i} cx={`${s.x}%`} cy={`${s.y}%`} r={s.s} opacity={s.o} />)}</svg>)}
        <i className="sky-shooting" /><i className="sky-shooting" style={{ animationDelay: '11s', top: '6%', left: '42%' }} />
      </div>
      <div className="sky-orbit">
        <div className="sky-sun"><svg viewBox="-100 -100 200 200" className="sky-rays">{Array.from({ length: 24 }, (_, i) => <path key={i} d={i % 2 ? 'M-1.5 -60 0 -84 1.5 -60Z' : 'M-2.2 -60 0 -97 2.2 -60Z'} transform={`rotate(${i * 15})`} />)}</svg><b /></div>
        <div className="sky-moon"><svg viewBox="0 0 100 100"><defs><radialGradient id="moon" cx=".36" cy=".32" r=".8"><stop offset="0" stopColor="#fffdf0" /><stop offset=".62" stopColor="#e9e6cf" /><stop offset="1" stopColor="#b4c2b4" /></radialGradient></defs><circle cx="50" cy="50" r="50" fill="url(#moon)" />{CRATERS.map(([x, y, r]) => <g key={`${x}-${y}`}><circle cx={x} cy={y} r={r} fill="#c9cbb4" /><circle cx={x + r * .14} cy={y + r * .16} r={r * .84} fill="#d8d8c2" /></g>)}</svg></div>
      </div>
      {CLOUDS.map((c, i) => <svg key={i} className="sky-cloud" viewBox="0 0 142 58" style={{ left: `${c.x}%`, top: `${c.y}%`, width: c.w, animationDuration: `${c.d}s`, animationDelay: `${-c.d * (.2 + i * .17)}s` }}><path d={PUFFS[c.p]} /></svg>)}
    </div>
  )
}

/** A loose V of birds crossing the page. */
const V = [[0, 0], [-26, 13], [-30, -12], [-54, 27], [-57, -22], [-80, 38], [-88, -35], [-112, 50]]
export const Flock = ({ className, delay = 0, seconds = 34 }: { className?: string; delay?: number; seconds?: number }) => (
  <svg className={cn('flock', className)} viewBox="-130 -50 150 120" style={{ animationDuration: `${seconds}s`, animationDelay: `${delay}s` }} aria-hidden>
    {V.map(([x, y], i) => <g key={i} transform={`translate(${x} ${y}) scale(${1 - i * .035})`}><path style={{ animationDelay: `${-i * .13}s`, animationDuration: `${.62 + (i % 3) * .07}s` }} d="M0 1C-3-5-9-8-16-5-10-5-5-2-1 3L0 4 1 3C5-2 10-5 16-5 9-8 3-5 0 1Z" /></g>)}
  </svg>
)

/** The campus from the south as cut paper: towers, the dome and its minaret, and the trees along the canal. */
const tree = (x: number, r: number, y = 262) => `M${x - r} ${y}a${r} ${r * 1.15} 0 0 1 ${2 * r} 0V300H${x - r}Z`
const FAR = 'M0 300V214h70v-26h54v26h66v-44h72v30h58v-22h84v36h60v-52h46v52h74v-30h92v30h60v-18h70v-40h58v40h72v-26h96v44h60v-30h70v22h78v-44h64v44h60v-20h76v20h60V300Z'
const MID = 'M560 300V96h16V84h50v12h20V70h64v26h10v36h34V96h14V62h26V46h34v16h22v34h16v36h34V88h12V70h66v18h18v12h52V300Z'
const WINDOWS = (() => { const r = rand(19), out: { x: number; y: number; on: boolean }[] = []; for (const [x0, n] of [[572, 6], [656, 5], [764, 7], [872, 5], [958, 5]]) for (let i = 0; i < n; i++) for (let y = 112; y < 250; y += 15) out.push({ x: x0 + i * 12.5, y, on: r() < .55 }); return out })()
const FRONT = `M0 300V268${'H1440V300Z'}${[24, 92, 150, 236, 318, 372, 460, 522].map((x, i) => tree(x, 26 + (i * 13) % 20)).join('')}${[1040, 1100, 1178, 1392, 1436].map((x, i) => tree(x, 24 + (i * 17) % 18)).join('')}M1214 300V214h20v-8h8c0-34 22-46 41-60 19 14 41 26 41 60h8v8h20V300ZM1372 300V96h-4v-7h5V68l6.500-22 6.500 22v21h5v7h-4V300Z`
export const Skyline = ({ className }: { className?: string }) => (
  <svg className={cn('skyline', className)} viewBox="0 0 1440 300" preserveAspectRatio="xMaxYMax slice" aria-hidden>
    <path className="far" d={FAR} /><path className="mid" d={MID} />
    <g>{WINDOWS.map((w, i) => <rect key={i} x={w.x} y={w.y} width="7" height="8" className={w.on ? 'lit' : 'dim'} style={{ transitionDelay: `${.5 + ((i * 37) % 100) / 80}s` }} />)}</g>
    <rect className="sign" x="772" y="70" width="70" height="26" rx="2" /><text x="807" y="90.500" textAnchor="middle" className="sign-text">UIU</text>
    <path className="front" d={FRONT} />
  </svg>
)
