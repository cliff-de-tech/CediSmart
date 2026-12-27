import React from 'react';
import Svg, { Circle, ClipPath, Defs, Ellipse, G, LinearGradient, Path, Pattern, RadialGradient, Rect, Stop } from 'react-native-svg';

// Purpose-built character artwork: the coin face is drawn once, with no cutout
// holes. Limbs extend under the rim, and eyes and mouth have transparent layers.
export const vectorJoints = [
  { left: [246, 552], right: [754, 552] },
  { left: [246, 552], right: [754, 552] },
  { left: [246, 552], right: [754, 552] },
] as const;

function GreenPaint() {
  return <Defs>
    <LinearGradient id="emerald" x1="0%" y1="0%" x2="90%" y2="100%">
      <Stop offset="0" stopColor="#2d925d"/><Stop offset=".36" stopColor="#176b42"/><Stop offset=".76" stopColor="#0b452a"/><Stop offset="1" stopColor="#07351f"/>
    </LinearGradient>
    <LinearGradient id="greenShine" x1="0%" y1="0%" x2="100%" y2="100%">
      <Stop offset="0" stopColor="#91d8a2"/><Stop offset=".35" stopColor="#4fae72"/><Stop offset="1" stopColor="#105031"/>
    </LinearGradient>
  </Defs>;
}

function OpenHand({ x, y, mirror = false, tilt = 0 }: { x: number; y: number; mirror?: boolean; tilt?: number }) {
  return <G transform={`translate(${x} ${y}) rotate(${tilt}) scale(${mirror ? -1 : 1} 1)`}>
    <Path d="M-28 24 C-47 13 -47 -14 -25 -26 L-12 -30 Q5 -45 7 -68 Q10 -80 24 -76 Q37 -72 32 -55 L27 -40 L63 -52 Q78 -55 83 -43 Q87 -30 69 -24 L40 -13 L81 -21 Q96 -22 96 -9 Q95 4 80 7 L43 14 L77 15 Q91 16 89 29 Q86 39 72 39 L39 40 L60 47 Q72 53 66 63 Q60 73 46 68 L-3 56 Q-23 50 -28 24 Z"
      fill="url(#emerald)" stroke="#0b432a" strokeWidth="4" strokeLinejoin="round"/>
    <Path d="M-10 -17 Q12 -25 31 -18 M17 18 Q36 22 43 14 M18 37 Q32 41 39 40" stroke="#177246" strokeWidth="5" strokeLinecap="round" fill="none" opacity=".8"/>
    <Path d="M-21 -19 Q-11 -25 3 -22" stroke="#6bbd83" strokeWidth="4" opacity=".65" strokeLinecap="round" fill="none"/>
  </G>;
}
function BentHand({ x, y, tilt = 0 }: { x: number; y: number; tilt?: number }) {
  return <G transform={`translate(${x} ${y}) rotate(${tilt})`}>
    <Path d="M-29 15 C-43 -8 -34 -36 -14 -42 Q8 -55 30 -43 Q48 -34 45 -15 L42 4 Q57 13 49 30 Q41 47 22 44 L-5 42 Q-22 38 -29 15 Z"
      stroke="#0b432a" strokeWidth="5" fill="url(#emerald)" />
    <Path d="M-12 -35 Q7 -24 16 -17 M9 -42 Q27 -32 31 -18 M31 1 Q44 4 44 18" stroke="#176b42" strokeWidth="5" fill="none" strokeLinecap="round"/>
    <Path d="M-20 -27 Q-12 -35 0 -34" stroke="#66b67e" strokeWidth="4" strokeLinecap="round" fill="none" opacity=".65"/>
  </G>;
}

export function VectorArm({ index, side, size }: { index: number; side: 'left' | 'right'; size: number }) {
  const right = side === 'right';
  const isKwame = index === 1, isEsi = index === 2;
  const d = right
    ? isEsi ? 'M754 552 C875 578 925 483 880 372' : isKwame ? 'M754 552 C850 568 889 465 852 360' : 'M754 552 C807 559 844 537 873 498'
    : isKwame ? 'M246 552 C141 563 122 620 169 678' : 'M246 552 C192 561 154 538 125 500';
  return <Svg width={size} height={size} viewBox="0 0 1000 1000">
    <GreenPaint/>
    <Path d={d} stroke="#093b25" strokeWidth="65" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
    <Path d={d} stroke="url(#emerald)" strokeWidth="57" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
    <Path d={d} stroke="#50a46c" strokeWidth="13" strokeLinecap="round" fill="none" opacity=".23"/>
    {right ? isKwame || isEsi ? <BentHand x={isEsi ? 880 : 852} y={isEsi ? 372 : 360} tilt={24}/> : <OpenHand x={873} y={498} tilt={-20}/>
      : isKwame ? <BentHand x={169} y={678} tilt={-28}/> : <OpenHand x={125} y={500} mirror tilt={20}/>}
  </Svg>;
}

function CediSign({ x = 510, y = 666, scale = 1 }: { x?: number; y?: number; scale?: number }) {
  const c = 'M38 -40 C-15 -85 -73 -36 -70 20 C-65 77 -10 93 38 52 M-12 -77 L-12 86';
  return <G transform={`translate(${x} ${y}) scale(${scale})`}>
    <Path d={c} transform="translate(4 7)" fill="none" stroke="#ae6708" strokeWidth="20" strokeLinecap="round" strokeLinejoin="round"/>
    <Path d={c} fill="none" stroke="url(#sign)" strokeWidth="17" strokeLinecap="round" strokeLinejoin="round"/>
    <Path d="M-55 -14 Q-48 -45 -17 -53" fill="none" stroke="#fff0a3" strokeWidth="3" strokeLinecap="round" opacity=".9"/>
  </G>;
}
function Boots() {
  return <G>
    <Path d="M357 743 Q389 719 421 742 L433 812 Q482 830 478 872 Q478 899 423 902 L350 902 Q315 898 316 875 Q313 844 347 821 Z" fill="url(#emerald)" stroke="#093b25" strokeWidth="5"/>
    <Path d="M584 742 Q617 718 649 743 L660 820 Q698 832 698 873 Q699 902 647 902 L564 902 Q530 897 531 874 Q530 840 574 818 Z" fill="url(#emerald)" stroke="#093b25" strokeWidth="5"/>
    <Path d="M329 874 Q394 891 471 874 M544 874 Q611 892 688 874" stroke="#072f20" strokeWidth="7" strokeLinecap="round" fill="none"/>
    <Path d="M348 844 Q379 824 422 841 M578 842 Q619 825 652 844" stroke="#4c9c64" strokeWidth="8" strokeLinecap="round" fill="none" opacity=".55"/>
  </G>;
}
function KenteWrap() {
  return <G>
    <Defs><Pattern id="kente" width="74" height="67" patternUnits="userSpaceOnUse" patternTransform="rotate(-12)">
      <Rect width="74" height="67" fill="#07532d"/>
      <Path d="M0 0 H37 V21 H56 V42 H74 V67 H37 V47 H18 V21 H0 Z" fill="#f4ba28"/>
      <Path d="M37 0 V13 H55 V32 H74 M0 50 H17 V67" fill="none" stroke="#0a3d25" strokeWidth="5"/>
    </Pattern>
    <ClipPath id="wrapClip"><Path d="M218 269 Q274 123 449 141 Q598 113 753 232 L772 294 Q622 219 481 227 Q326 225 239 319 Z"/></ClipPath></Defs>
    <Path d="M218 278 Q274 126 449 145 Q598 117 753 236 L772 307 Q623 233 481 236 Q326 233 236 329 Z"
      fill="#0a4126" opacity=".52"/>
    <Path d="M218 269 Q274 123 449 141 Q598 113 753 232 L772 294 Q622 219 481 227 Q326 225 239 319 Z"
      fill="url(#kente)" stroke="#07512e" strokeWidth="4"/>
    <Path d="M231 285 Q345 176 482 177 Q631 166 744 243" clipPath="url(#wrapClip)" stroke="#fff298" strokeWidth="12" opacity=".18" fill="none"/>
    <Path d="M654 222 Q609 172 614 103 Q620 56 665 56 Q729 65 728 147 Q724 189 697 222 Z"
      fill="url(#kente)" stroke="#06472b" strokeWidth="6"/>
    <Path d="M690 227 Q749 151 813 174 Q866 192 867 236 Q836 273 786 276 Q737 270 690 251 Z"
      fill="url(#kente)" stroke="#06472b" strokeWidth="6"/>
    <Ellipse cx="694" cy="228" rx="35" ry="38" fill="url(#kente)" stroke="#06472b" strokeWidth="5"/>
    <Path d="M648 75 Q638 111 658 166 M815 189 Q781 188 743 223" stroke="#fff193" strokeWidth="9" fill="none" strokeLinecap="round" opacity=".3"/>
  </G>;
}
function Headphones() {
  return <G>
    <Path d="M204 402 Q203 104 505 101 Q810 104 808 402" fill="none" stroke="#0b432a" strokeWidth="67" strokeLinecap="round"/>
    <Path d="M204 402 Q203 116 505 113 Q810 116 808 402" fill="none" stroke="url(#emerald)" strokeWidth="49" strokeLinecap="round"/>
    <Path d="M255 240 Q339 133 505 133 Q667 133 751 237" fill="none" stroke="#8ed39b" strokeWidth="9" opacity=".53" strokeLinecap="round"/>
    <G transform="rotate(-6 207 417)">
      <Rect x="156" y="322" width="90" height="211" rx="42" fill="#105130" stroke="#0a4125" strokeWidth="5"/>
      <Ellipse cx="198" cy="426" rx="70" ry="113" fill="url(#greenShine)" stroke="#145e38" strokeWidth="5"/>
      <Ellipse cx="185" cy="423" rx="45" ry="84" fill="#8acb93" opacity=".53"/>
      <Path d="M171 355 Q149 401 166 463" stroke="#d4f2cd" strokeWidth="9" fill="none" opacity=".48" strokeLinecap="round"/>
    </G>
    <G transform="rotate(6 805 417)">
      <Rect x="766" y="322" width="90" height="211" rx="42" fill="#105130" stroke="#0a4125" strokeWidth="5"/>
      <Ellipse cx="813" cy="426" rx="67" ry="113" fill="url(#greenShine)" stroke="#145e38" strokeWidth="5"/>
      <Ellipse cx="822" cy="423" rx="41" ry="84" fill="#8acb93" opacity=".53"/>
      <Path d="M833 355 Q855 401 838 463" stroke="#d4f2cd" strokeWidth="8" fill="none" opacity=".48" strokeLinecap="round"/>
    </G>
  </G>;
}

export function VectorCoinBody({ index, size }: { index: number; size: number }) {
  const kwame = index === 1;
  return <Svg width={size} height={size} viewBox="0 0 1000 1000">
    <GreenPaint/>
    <Defs>
      <LinearGradient id="side" x1="0%" y1="0%" x2="100%" y2="100%">
        <Stop offset="0" stopColor="#ffe083"/><Stop offset=".22" stopColor="#db9622"/><Stop offset=".6" stopColor="#ecad39"/><Stop offset="1" stopColor="#9d570b"/>
      </LinearGradient>
      <LinearGradient id="rim" x1="0%" y1="0%" x2="100%" y2="100%">
        <Stop offset="0" stopColor="#fff1a3"/><Stop offset=".2" stopColor="#fce075"/><Stop offset=".43" stopColor="#e3a01a"/><Stop offset=".6" stopColor="#ffdc58"/><Stop offset="1" stopColor="#ad6409"/>
      </LinearGradient>
      <RadialGradient id="faceGold" cx="42%" cy="25%" rx="78%" ry="84%" fx="42%" fy="18%">
        <Stop offset="0" stopColor="#ffe995"/><Stop offset=".24" stopColor="#ffdb61"/><Stop offset=".66" stopColor="#f9bf34"/><Stop offset="1" stopColor="#e9a01c"/>
      </RadialGradient>
      <LinearGradient id="sign" x1="0%" y1="0%" x2="90%" y2="100%">
        <Stop offset="0" stopColor="#fff0a3"/><Stop offset=".42" stopColor="#f6cf50"/><Stop offset="1" stopColor="#ce8416"/>
      </LinearGradient>
      <LinearGradient id="collar" x1="0%" y1="0%" x2="100%" y2="100%"><Stop stopColor="#fffdf0"/><Stop offset="1" stopColor="#d9dcc6"/></LinearGradient>
      <LinearGradient id="tie" x1="0%" y1="0%" x2="100%" y2="100%"><Stop stopColor="#2f9859"/><Stop offset="1" stopColor="#0b4b2e"/></LinearGradient>
    </Defs>
    <Boots/>
    <Ellipse cx="465" cy="469" rx="306" ry="334" fill="url(#side)" stroke="#ad6e11" strokeWidth="5"/>
    {/* parallel engraved ridges on the coin's visible edge */}
    {Array.from({ length: 20 }, (_, i) => {
      const angle = (120 + (i * 6.3)) * Math.PI / 180;
      const x = 465 + 305 * Math.cos(angle), y = 469 + 333 * Math.sin(angle);
      return <Path key={i} d={`M${x.toFixed(1)} ${y.toFixed(1)} l38 -5`} stroke="#9e620d" strokeWidth="5" opacity=".56" strokeLinecap="round"/>;
    })}
    <Ellipse cx="505" cy="469" rx="307" ry="331" fill="url(#rim)" stroke="#d68b12" strokeWidth="5"/>
    <Ellipse cx="505" cy="469" rx="287" ry="310" fill="url(#faceGold)" stroke="#bd7d13" strokeWidth="5"/>
    <Ellipse cx="505" cy="469" rx="279" ry="302" fill="none" stroke="#ffe78c" strokeWidth="5"/>
    <Path d="M254 357 Q297 195 457 165 M250 430 Q244 519 272 582" fill="none" stroke="#fff3bb" strokeWidth="9" opacity=".52" strokeLinecap="round"/>
    <Path d="M357 734 Q508 805 660 728" fill="none" stroke="#ac6611" strokeWidth="5" opacity=".22" strokeLinecap="round"/>
    {kwame ? <>
      <Path d="M348 595 Q423 620 504 618 Q578 618 656 594 L610 690 L540 637 L505 657 L470 637 L399 690 Z"
        fill="url(#collar)" stroke="#b98022" strokeWidth="4" strokeLinejoin="round"/>
      <Path d="M484 624 L526 624 L543 655 L529 680 L562 760 L505 801 L449 760 L480 680 L465 655 Z"
        fill="url(#tie)" stroke="#0b4c2d" strokeWidth="4" strokeLinejoin="round"/>
      <CediSign y={731} scale={.5}/>
    </> : <CediSign y={666} scale={.78}/>}
    {index === 0 && <KenteWrap/>}
    {index === 2 && <Headphones/>}
  </Svg>;
}

export function VectorEyes({ index, size, thinking = false, closed = false }: { index: number; size: number; thinking?: boolean; closed?: boolean }) {
  const kwame = index === 1;
  const y = kwame ? 394 : 419;
  return <Svg width={size} height={size} viewBox="0 0 1000 1000">
    <Defs><RadialGradient id="pupil" cx="36%" cy="24%" rx="73%" ry="73%">
      <Stop stopColor="#49432e"/><Stop offset=".45" stopColor="#24201a"/><Stop offset="1" stopColor="#100e0c"/>
    </RadialGradient><LinearGradient id="glasses" x1="0%" y1="0%" x2="100%" y2="100%"><Stop stopColor="#45423c"/><Stop offset=".48" stopColor="#171812"/><Stop offset="1" stopColor="#32332d"/></LinearGradient></Defs>
    {[404,606].map((x,i) => <G key={i}>
      <Path d={thinking ? `M${x-39} ${y-91+(i===0?8:0)} Q${x} ${y-133+(i===0?13:0)} ${x+39} ${y-91}` : `M${x-39} ${y-84} Q${x} ${y-120} ${x+39} ${y-84}`}
        stroke="#503112" strokeWidth="13" strokeLinecap="round" fill="none"/>
      {!kwame && <Path d={i===0 ? `M${x-35} ${y-22} q-27 -5 -34 -26 M${x-37} ${y-9} q-29 0 -34 -13` : `M${x+35} ${y-22} q27 -5 34 -26 M${x+37} ${y-9} q29 0 34 -13`}
        stroke="#3b2714" strokeWidth="9" strokeLinecap="round" fill="none"/>}
      {closed
        ? <Path d={`M${x-39} ${y+4} Q${x} ${y+44} ${x+39} ${y+4}`} stroke="#3b2714" strokeWidth="14" strokeLinecap="round" fill="none"/>
        : <G transform={thinking ? 'translate(9 -12)' : undefined}>
          <Ellipse cx={x} cy={y} rx={43} ry={kwame ? 58 : 65} fill="url(#pupil)" stroke="#4c2d10" strokeWidth="3"/>
          <Ellipse cx={x+13} cy={y-26} rx="15" ry="19" fill="#fffdf0"/>
          <Ellipse cx={x-11} cy={y+38} rx="8" ry="5" fill="#8a7050" opacity=".42"/>
        </G>}
    </G>)}
    {kwame && <G fill="none" stroke="url(#glasses)" strokeWidth="18" strokeLinejoin="round" strokeLinecap="round">
      <Rect x="329" y="322" width="156" height="145" rx="30"/>
      <Rect x="525" y="322" width="156" height="145" rx="30"/>
      <Path d="M485 370 Q505 348 525 370 M329 349 L292 338 M681 349 L718 338"/>
      <Path d="M355 332 H456 M550 332 H651" stroke="#77776b" strokeWidth="4" opacity=".6"/>
    </G>}
  </Svg>;
}

export function VectorMouth({ size, index, opening, motion }: { size: number; index: number; opening: number; motion: string }) {
  const x = 505, y = index === 1 ? 529 : 548;
  const width = (index === 1 ? 64 : 59) * (.58 + opening * .42);
  const h = 52 * opening;
  const closed = motion !== 'speaking' || opening < .07;
  return <Svg width={size} height={size} viewBox="0 0 1000 1000">
    <Defs><LinearGradient id="mouth" x1="0%" y1="0%" x2="0%" y2="100%"><Stop stopColor="#341308"/><Stop offset="1" stopColor="#6b241a"/></LinearGradient>
      <RadialGradient id="tongue" cx="45%" cy="20%" rx="75%" ry="82%"><Stop stopColor="#ff9c87"/><Stop offset="1" stopColor="#df5d50"/></RadialGradient>
    </Defs>
    {closed
      ? <Path d={`M${x-42} ${y-4} Q${x} ${y+(motion==='thinking'?10:motion==='muted'?4:29)} ${x+42} ${y-4}`} fill="none" stroke="#5a3214" strokeWidth="12" strokeLinecap="round"/>
      : <G>
        <Path d={`M${x-width} ${y-h*.25} Q${x} ${y-h*.85} ${x+width} ${y-h*.25}
          Q${x+width*.9} ${y+h} ${x} ${y+h} Q${x-width*.9} ${y+h} ${x-width} ${y-h*.25} Z`}
          fill="url(#mouth)" stroke="#68330b" strokeWidth="3"/>
        {opening > .35 && <Ellipse cx={x+4} cy={y+h*.57} rx={width*.51} ry={h*.33} fill="url(#tongue)"/>}
        {opening > .7 && <Path d={`M${x-width*.56} ${y-h*.29} Q${x} ${y-h*.47} ${x+width*.56} ${y-h*.29}`} stroke="#fff7d9" strokeWidth="6" opacity=".88" fill="none" strokeLinecap="round"/>}
      </G>}
  </Svg>;
}
