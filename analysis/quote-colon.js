// قاعدة 13 (quote-type): العبارة القصيرة بين علامتي تنصيص بعد نقطتين أو قبل رقم هامش، هل يجعلها المدققون قوسين أم يبقونها تنصيصاً؟
// Usage: node analysis/quote-colon.js <engine.js> <out.json> <workdir with pairs.json>...
const fs = require('fs'), path = require('path');
const [enginePath, outPath, ...wds] = process.argv.slice(2);
const E = require(path.resolve(enginePath));
const FN = E.FN, OB = E.OB;
const res = {}, ex = {};
const bump = (k, v) => { res[k] = res[k] || {}; res[k][v] = (res[k][v] || 0) + 1; };
const strip = s => s.replace(/[\u064B-\u0652\u0670\u0640]/g, '').replace(/\s+/g, ' ').trim();
for (const wd of wds) {
  const data = JSON.parse(fs.readFileSync(path.join(wd, 'pairs.json'), 'utf8'));
  for (const r of data) {
    const lex = E.buildLexicon(r.paras.map(p => p.a));
    for (const p of r.paras) {
      if (!p.a || !p.b) continue;
      let g; try { g = E.findGroups(p.a, { opts: { translated: false }, where: p.part === 'notes' ? 'n' : 'b', inNotes: p.part === 'notes', lexicon: lex }); } catch (e) { continue; }
      for (const gr of g.groups) {
        // only the short phrases rule 13 turns into parentheses (not «» ↔ "" mark changes)
        if (gr.rule.id !== 'quote-type' || !gr.edits.some(e => e.repl.includes('('))) continue;
        const lo = Math.min(...gr.edits.map(e => e.start)), hi = Math.max(...gr.edits.map(e => e.end));
        const inner = p.a.slice(lo + 1, hi - 1);
        const before = p.a.slice(Math.max(0, lo - 3), lo), after = p.a.slice(hi, hi + 3);
        const ctx = /:[ \u00A0]*$/.test(before) ? 'colon' : new RegExp('^[ \\u00A0]*[(]?[0-9]*[)]?' + FN).test(after) || after.includes(FN) ? 'fn' : 'other';
        // in the proofread text: is the inner text inside () or inside quotes?
        const b = strip(p.b), w = strip(inner);
        let v = 'unclear';
        if (w.length >= 2) {
          const i = b.indexOf(w);
          if (i >= 0) {
            const l = b.slice(Math.max(0, i - 2), i), rr = b.slice(i + w.length, i + w.length + 2);
            if (/\($/.test(l) && /^\)/.test(rr)) v = 'parens';
            else if (/["«“”]$/.test(l) || /^["»”“]/.test(rr)) v = 'quotes';
            else v = 'none';
          }
        }
        const key = (r.guide || '?') + '|' + ctx;
        bump(key, v);
        if (ctx !== 'other') { ex[key] = ex[key] || []; if (ex[key].length < 80) ex[key].push(v + ' | ' + r.name.slice(0, 30) + ' | ' + p.a.slice(Math.max(0, lo - 30), hi + 15)); }
      }
    }
  }
}
fs.writeFileSync(outPath, JSON.stringify({ counts: res, examples: ex }, null, 1));
console.log(JSON.stringify(res, null, 1));
