import type { ReactNode } from "react"
import type { Country } from "./types"

type Bands = { across?: boolean; of: string[]; wide?: number[] }
/** Flags drawn small. Only what can be told apart at this size. */
const flag = (inside: ReactNode) => <svg aria-hidden width="20" height="15" viewBox="0 0 20 15" className="block overflow-hidden rounded-[3px]">{inside}<rect x=".5" y=".5" width="19" height="14" rx="2.5" fill="none" stroke="rgb(0 0 0/.14)" /></svg>
const bands = ({ across, of, wide = of.map(() => 1) }: Bands) => { const all = wide.reduce((a, b) => a + b, 0); let at = 0; return of.map((c, i) => { const from = at / all, by = wide[i] / all; at += wide[i]; return across ? <rect key={i} y={from * 15} width="20" height={by * 15 + 0.2} fill={c} /> : <rect key={i} x={from * 20} width={by * 20 + 0.2} height="15" fill={c} /> }) }
const cross = (ground: string, wide: string, thin?: string) => <><path fill={ground} d="M0 0h20v15H0z" /><path stroke={wide} strokeWidth={thin ? 4.2 : 3} d="M7.2 0v15M0 7.5h20" />{thin && <path stroke={thin} strokeWidth="2" d="M7.2 0v15M0 7.5h20" />}</>
const JACK = <><path fill="#1f3a86" d="M0 0h20v15H0z" /><path stroke="#fff" strokeWidth="3" d="m0 0 20 15M20 0 0 15" /><path stroke="#cf2b37" strokeWidth="1.2" d="m0 0 20 15M20 0 0 15" /><path stroke="#fff" strokeWidth="5" d="M10 0v15M0 7.5h20" /><path stroke="#cf2b37" strokeWidth="3" d="M10 0v15M0 7.5h20" /></>
const STARS = <>{bands({ across: true, of: ["#b9303e", "#fff", "#b9303e", "#fff", "#b9303e", "#fff", "#b9303e"] })}<path fill="#2f3f74" d="M0 0h9v8.6H0z" />{[0, 1, 2, 3, 4, 5, 6, 7].map((i) => <circle key={i} cx={1.7 + (i % 4) * 1.9} cy={2.5 + (i > 3 ? 3.4 : 0)} r=".6" fill="#fff" />)}</>

const list: [string, string, string, string, ReactNode][] = [
  ["at", "Austria", "43", "### ### ####", bands({ across: true, of: ["#d63a43", "#fff", "#d63a43"] })],
  ["be", "Belgium", "32", "### ## ## ##", bands({ of: ["#222", "#f7d448", "#dc3f4b"] })],
  ["dk", "Denmark", "45", "## ## ## ##", cross("#c93545", "#fff")],
  ["fi", "Finland", "358", "## ### ####", cross("#fff", "#28519a")],
  ["fr", "France", "33", "# ## ## ## ##", bands({ of: ["#28469a", "#fff", "#de3b43"] })],
  ["de", "Germany", "49", "### ########", bands({ across: true, of: ["#222", "#d6333a", "#f2c53d"] })],
  ["in", "India", "91", "##### #####", <>{bands({ across: true, of: ["#f39a45", "#fff", "#2f8b46"] })}<circle cx="10" cy="7.5" r="1.7" fill="none" stroke="#26357f" strokeWidth=".8" /></>],
  ["ie", "Ireland", "353", "## ### ####", bands({ of: ["#2f9a62", "#fff", "#f08a44"] })],
  ["it", "Italy", "39", "### ### ####", bands({ of: ["#2f9152", "#fff", "#cf3a41"] })],
  ["jp", "Japan", "81", "## #### ####", <><path fill="#fff" d="M0 0h20v15H0z" /><circle cx="10" cy="7.5" r="4.2" fill="#c8303f" /></>],
  ["nl", "Netherlands", "31", "# ## ## ## ##", bands({ across: true, of: ["#b5303b", "#fff", "#2b4b8f"] })],
  ["ng", "Nigeria", "234", "### ### ####", bands({ of: ["#2a8a57", "#fff", "#2a8a57"] })],
  ["no", "Norway", "47", "### ## ###", cross("#c53241", "#fff", "#24386f")],
  ["pl", "Poland", "48", "### ### ###", bands({ across: true, of: ["#fff", "#d63548"] })],
  ["se", "Sweden", "46", "## ### ## ##", cross("#2a66a3", "#f6cd45")],
  ["ch", "Switzerland", "41", "## ### ## ##", <><path fill="#d5333c" d="M0 0h20v15H0z" /><path stroke="#fff" strokeWidth="2.8" d="M10 3v9M5.5 7.5h9" /></>],
  ["ua", "Ukraine", "380", "## ### ## ##", bands({ across: true, of: ["#3a77c2", "#f6d64a"] })],
  ["gb", "United Kingdom", "44", "#### ######", JACK],
  ["us", "United States", "1", "### ### ####", STARS],
]
/** A few to begin with. Give your own list to PhoneField for where your people are. */
export const COUNTRIES: Country[] = list.map(([id, name, code, groups, drawn]) => ({ id, name, code, groups, flag: flag(drawn) }))
