/**
 * Best-effort parsing of a PostScript font name ("OpenSans-SemiBoldItalic", "ArialMT")
 * into a CSS family / weight / style. This is a heuristic used until a real font file is
 * matched (via fontkit / Google Fonts metadata) in a later phase.
 */
export interface ParsedFontName {
  family: string;
  weight: number;
  style: 'normal' | 'italic';
}

const WEIGHTS: [RegExp, number][] = [
  [/(hairline|thin)/i, 100],
  [/(extra|ultra)[-\s]?light/i, 200],
  [/light/i, 300],
  [/(semi|demi)[-\s]?bold/i, 600],
  [/(extra|ultra)[-\s]?bold/i, 800],
  [/(black|heavy)/i, 900],
  [/bold/i, 700],
  [/medium/i, 500],
  [/(regular|normal|book|roman)/i, 400],
];

const KNOWN_FAMILIES: Record<string, string> = {
  ArialMT: 'Arial',
  'Arial-BoldMT': 'Arial',
  'Arial-ItalicMT': 'Arial',
  'Arial-BoldItalicMT': 'Arial',
  TimesNewRomanPSMT: 'Times New Roman',
  'TimesNewRomanPS-BoldMT': 'Times New Roman',
  'CourierNewPSMT': 'Courier New',
  MyriadPro: 'Myriad Pro',
  'MyriadPro-Regular': 'Myriad Pro',
  AdobeInvisFont: 'sans-serif',
};

export function parsePostScriptName(postScriptName: string): ParsedFontName {
  const known = KNOWN_FAMILIES[postScriptName];
  const [rawFamily = postScriptName, rawStyle = ''] = postScriptName.split('-');
  const style: 'normal' | 'italic' = /(italic|oblique|it$)/i.test(rawStyle) ? 'italic' : 'normal';
  let weight = 400;
  for (const [re, w] of WEIGHTS) {
    if (re.test(rawStyle)) {
      weight = w;
      break;
    }
  }
  const family =
    known ??
    rawFamily
      .replace(/(MT|PS|Std|Pro)$/g, (m) => (m === 'Pro' || m === 'Std' ? ` ${m}` : ''))
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .trim();
  return { family, weight, style };
}
