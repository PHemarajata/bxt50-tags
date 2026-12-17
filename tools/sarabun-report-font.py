# Makes ds/fonts/Sarabun-Report-Regular.ttf and -Bold.ttf for the office daily report PDF (office/pdf.js).
# Input: Sarabun-Regular.ttf and Sarabun-Bold.ttf from Google Fonts (github.com/google/fonts, ofl/sarabun,
# SIL Open Font License 1.1, no reserved font name). Needs fontTools (pip install fonttools).
# Why: Sarabun draws sara am (U+0E33) by splitting it into nikhahit + sara aa. The PDF library then has a glyph
# (the split-off sara aa) that stands for no letter, and PDF readers copy or search that text wrongly.
# Change: sara am stays one glyph. Where a tone mark comes before it (น้ำ, ค่ำ), tone + sara am become one glyph
# drawn the same way the split did (the font's own tone-over-nikhahit glyph plus sara aa), so every glyph in the
# PDF maps back to its letters.
# Usage: python3 tools/sarabun-report-font.py Sarabun-Regular.ttf ds/fonts/Sarabun-Report-Regular.ttf
import sys
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables._g_l_y_f import Glyph, GlyphComponent
src, out = sys.argv[1], sys.argv[2]
f = TTFont(src)
gsub = f['GSUB'].table
lookups = gsub.LookupList.Lookup
def subtables(i):
    l = lookups[i]
    return [st.ExtSubTable if l.LookupType == 7 else st for st in l.SubTable]
# The split rule and the tone + nikhahit ligature rule.
split = [i for i, l in enumerate(lookups) if any(getattr(t, 'LookupType', l.LookupType) == 2 and t.mapping.get('uni0E33') == ['uni0E4D', 'uni0E32'] for t in subtables(i))]
assert len(split) == 1, split
lig = [i for i, l in enumerate(lookups) if any(getattr(t, 'LookupType', l.LookupType) == 4 and 'uni0E48' in t.ligatures for t in subtables(i))]
assert len(lig) == 1, lig
# 1. Stop the split: take the split lookup out of every feature (the lookup itself stays, unused).
for fr in gsub.FeatureList.FeatureRecord:
    fr.Feature.LookupListIndex = [i for i in fr.Feature.LookupListIndex if i != split[0]]
    fr.Feature.LookupCount = len(fr.Feature.LookupListIndex)
# 2. Tone + sara am as one glyph: the font's tone-over-nikhahit glyph and sara aa, as one composite glyph.
glyf, hmtx = f['glyf'], f['hmtx']
order = f.getGlyphOrder()
lt = [t for t in subtables(lig[0]) if 'uni0E48' in t.ligatures][0]
new = []
for tone in ('uni0E48', 'uni0E49', 'uni0E4A', 'uni0E4B'):
    stack = 'uni0E4D' + tone[3:]
    name = tone + '_uni0E33'
    assert stack in order and name not in order
    g = Glyph(); g.numberOfContours = -1; g.components = []
    for part in (stack, 'uni0E32'):
        c = GlyphComponent(); c.glyphName = part; c.x = 0; c.y = 0; c.flags = 0x4 if part == 'uni0E32' else 0
        g.components.append(c)
    new.append((name, g))
    lt.ligatures[tone].append(type(lt.ligatures[tone][0])())
    lt.ligatures[tone][-1].Component = ['uni0E33']; lt.ligatures[tone][-1].LigGlyph = name; lt.ligatures[tone][-1].CompCount = 2
f.setGlyphOrder(order + [n for n, _ in new])
glyf.glyphOrder = f.getGlyphOrder()
for name, g in new:
    glyf[name] = g; hmtx[name] = hmtx['uni0E33']
    g.recalcBounds(glyf)
f['maxp'].numGlyphs = len(f.getGlyphOrder())
if 'GDEF' in f and f['GDEF'].table.GlyphClassDef:
    for name, _ in new: f['GDEF'].table.GlyphClassDef.classDefs[name] = 2  # ligature
f.save(out)
