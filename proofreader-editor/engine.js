/* Tajdid proofreading engine: tier-1 (deterministic) rules applied to a .docx as tracked changes. */
(function (root) {
  'use strict';
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const XMLNS = 'http://www.w3.org/XML/1998/namespace';
  const L = '\\u0621-\\u064A\\u066E-\\u06D3\\u06FA-\\u06FF';   // Arabic letters (no harakat)
  const H = '\\u064B-\\u065F\\u0670';                           // harakat
  const LH = L + H;
  const D = '0-9\\u0660-\\u0669\\u06F0-\\u06F9';               // Western, Arabic-Indic and Persian digits (digits stay as the author wrote them)
  const FN = '\uE001';   // footnote / endnote reference placeholder
  const OB = '\uFFFC';   // other opaque content placeholder
  const re = (s, f) => new RegExp(s.replace(/\{L\}/g, L).replace(/\{H\}/g, H).replace(/\{LH\}/g, LH).replace(/\{D\}/g, D), f || 'g');
  // a Gregorian year that gets «م»: 1500 or later (a Hijri year is below 1500 for now), in the body only
  const needM = (y, ctx) => { if (ctx && ctx.inNotes) return false; const t = y.replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 0x0660).replace(/[\u06F0-\u06F9]/g, d => d.charCodeAt(0) - 0x06F0);
    if (!/^\d{4}$/.test(t)) return false; const n = +t; return n >= 1500 && n <= 2100; };
  const fuzzy = s => [...s].map(c => (c === ' ' ? '\\s+' : c + '[' + H + ']*')).join('');

  // ---------------------------------------------------------------- rules
  // Each rule: id, no (guide rule number), auto (a purely mechanical fix, applied without asking unless switched to manual), name, why, scope ('all'|'notes'), word (skip inside quotes), find(text, ctx) -> edits
  // a parenthesis typed the wrong way round: an unmatched «)» after a space and right before a word, or an
  // unmatched «(» right after a word and before a space or punctuation
  // a straight-quote pair whose opening mark is glued to the word before it, or whose closing mark is glued to the word
  // after it, is mispaired (nested "…"…"…" or a stray mark shifts the pairing): rules that move marks leave it alone
  const gluedPair = (text, a, b) => /[\u0621-\u063F\u0641-\u064A\u064B-\u065F\u0670A-Za-z]/.test(text[a - 1] || '') || /[\u0621-\u063F\u0641-\u064A\u064B-\u065F\u0670A-Za-z]/.test(text[b + 1] || '');
  // قرار بشار (24/11/2026، المقال السابع): حرف العطف أو الجر الواحد الملتصق بالعلامة لا يجعلها متداخلة: و"الجندر" ← و(الجندر)؛
  //  والعلامة الختامية الملتصقة بما بعدها («"قواعد الفوضى"وروايته») تُفصل عنه بمسافة (sp-after) إذا كان طرفها الأول سليماً
  const QL = /[\u0621-\u063F\u0641-\u064A\u064B-\u065F\u0670A-Za-z]/;
  const quoteLeftOk = (text, a) => !QL.test(text[a - 1] || '') || (/[وفبلك]/.test(text[a - 1]) && !QL.test(text[a - 2] || ''));
  // a "closing" quote with a space before it and a letter after it opens the next quotation: the pairing went wrong
  // the next straight quote shortly after b has the shape of a closing mark so b opens a quotation
  //  (a word before it): ب"إعادة تأهيل العقل"، التونسية"سورة التوحيد"لأنها
  const nextCloses = (text, b) => { const n = text.indexOf('"', b + 1); return n > 0 && n - b < 80 && QL.test(text[n - 1] || ''); };
  const gluedQuote = (text, a, b) => !quoteLeftOk(text, a) || (QL.test(text[b + 1] || '') && (QL.test(text[a - 1] || '') || /[ \u00A0]/.test(text[b - 1] || '')));
  function unmatchedParens(text) {
    const st = [], bad = [];
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '(') st.push(i);
      else if (text[i] === ')') { if (st.length) st.pop(); else bad.push(i); }
    }
    return bad.concat(st);
  }
  // قرار بشار (16/11/2026، المقال الثاني): قوسان مقلوبان معاً «ابن منظور) أبو الفضل(، لسان العرب» يُقلبان معاً:
  //  «ابن منظور (أبو الفضل)»؛ كان المحرك يقلب الثاني وحده فيخرج «ابن منظور) أبو الفضل)»
  function reversedPairs(text) {
    const bad = unmatchedParens(text).sort((a, b) => a - b), out = [];
    const AR = /[\u0621-\u064A]/;
    for (let k = 0; k + 1 < bad.length; k++) {
      const i = bad[k], j = bad[k + 1];
      if (text[i] !== ')' || text[j] !== '(' || j - i > 80) continue;
      if (!AR.test(text[i - 1] || '') || !/[ \u00A0]/.test(text[i + 1] || '')) continue;   // «منظور) »
      if (!AR.test(text[j - 1] || '') || AR.test(text[j + 1] || '')) continue;               // «الفضل(،»
      if (/[()]/.test(text.slice(i + 1, j))) continue;
      out.push({ i, j }); k++;
    }
    return out;
  }
  function flippedParens(text) {
    const rev = reversedPairs(text).flatMap(r => [r.i, r.j]);
    const bad = unmatchedParens(text).filter(i => !rev.includes(i) && !doubledAfterLatin(text).some(d => d.close === i || d.close + 1 === i));
    const L = /[\u0621-\u064A]/;
    return bad.filter(i => text[i] === ')'
      ? (i === 0 || /\s/.test(text[i - 1])) && L.test(text[i + 1] || '')
      : L.test(text[i - 1] || '') && /[\s،؛:.]/.test(text[i + 1] || ' ')).sort((a, b) => a - b);
  }
  // «Motsamai Molefe))»: a foreign name typed in Arabic text often ends up with both parentheses after it
  function doubledAfterLatin(text) {
    const bad = new Set(unmatchedParens(text)), out = [];
    for (const m of text.matchAll(/(?<![A-Za-z0-9(])([A-Za-z][A-Za-z0-9 .,;'’&-]*?[A-Za-z0-9.])\)\)/g)) {
      const close = m.index + m[1].length;
      if (bad.has(close) && bad.has(close + 1)) out.push({ start: m.index, close });
    }
    return out;
  }
  // «…ذلكMagesa 1997), (Bujo 2009), (Metz 2012)).»: a Latin reference closed by an unmatched «)» lost its
  // opening parenthesis; a stray «)» doubled later in the paragraph is the one that went to the wrong place
  function openerMissing(text) {
    const bad = unmatchedParens(text).filter(i => text[i] === ')');
    const taken = new Set(doubledAfterLatin(text).flatMap(d => [d.close, d.close + 1]));
    const flipped = new Set(flippedParens(text));
    const out = [];
    for (const i of bad) {
      if (taken.has(i) || flipped.has(i)) continue;
      const m = /(^|[\s\u0621-\u064A])([A-Za-z][A-Za-z0-9 .,'’&:-]{0,60}?)$/.exec(text.slice(0, i));
      if (!m || !/[A-Za-z0-9.]$/.test(m[2])) continue;
      const start = i - m[2].length;
      // only a reference inside Arabic text: not an English line («Surah YUSUF … model)») or a Latin citation
      //  whose earlier sentence ends before it («(1910). The Monist»)
      if (!(/[\u0621-\u064A][\s\u00A0]*$/.test(text.slice(Math.max(0, start - 3), start)) || /\([A-Za-z][^()]*\)[\s\u00A0]*$/.test(text.slice(Math.max(0, start - 60), start))) || /[.?!]\s+[A-Z]/.test(m[2])) continue;
      const edits = [{ start, end: start, repl: /[\u0621-\u064A]/.test(m[1]) ? ' (' : '(' }];
      const extra = bad.find(j => j > i && text[j - 1] === ')' && !taken.has(j));
      if (extra !== undefined) edits.push({ start: extra, end: extra + 1, repl: '' });
      out.push(edits);
    }
    return out;
  }
  const simple = (rx, repl) => text => {
    const out = [];
    rx.lastIndex = 0;
    let m;
    while ((m = rx.exec(text))) {
      const r = typeof repl === 'function' ? repl(m) : m[0].replace(new RegExp(rx.source, rx.flags.replace('g', '')), repl);
      if (r !== null && r !== m[0]) out.push({ start: m.index, end: m.index + m[0].length, repl: r });
      if (m[0].length === 0) rx.lastIndex++;
    }
    return out;
  };

  const LEVANT = [['كانون الثاني', 'يناير'], ['شباط', 'فبراير'], ['آذار', 'مارس'], ['نيسان', 'أبريل'], ['أيار', 'مايو'], ['حزيران', 'يونيو'], ['تموز', 'يوليو'], ['آب', 'أغسطس'], ['أيلول', 'سبتمبر'], ['تشرين الأول', 'أكتوبر'], ['تشرين الثاني', 'نوفمبر'], ['كانون الأول', 'ديسمبر']];
  const GREG_ALIASES = { 'إبريل': 'أبريل', 'يونيه': 'يونيو', 'يوليه': 'يوليو' };
  // a paragraph written almost all in Latin letters (an English abstract)
  const latinPara = t => { const a = (t.match(/[\u0621-\u064A]/g) || []).length, l = (t.match(/[A-Za-z]/g) || []).length; return l > 9 * a; };
  // French text inside « »: accented letters, l’/d’/qu’, or a common French word
  const FRENCH = /[\u00C0-\u024F]|\b[lLdDqQjJnNsScC]u?['’]|\b(?:le|la|les|des|du|de|et|une|un|est|dans|pour|qui|que|sur|par|au|aux|en|ou|ce|cette|coll)\b/i;
  // a bibliographic reference typed in the body: op. cit, p. 12, a year
  const REFERENCE = /\b(?:op\.? ?cit|ibid|pp?\.? ?:? ?\d|[12]\d{3})\b/i;
  const FRENCH_G = new RegExp(FRENCH.source, 'gi');
  const NISBA_EXCEPT = new Set(['كرسي', 'بديهي']);
  // not a nisba ya at all: the name عليّ and أيّ (also after و، ف، ب: وعليّ، وبأيّ)
  const NISBA_NOT = new Set(['علي', 'أي']);
  // نسبة إلى كلمة من حرفين (طبّ، فنّ...): لا يكفيها شرط الجذع الثلاثي، فتُذكر هنا بأسمائها
  const NISBA_SHORT = new Set(['طبي', 'فني', 'حسي', 'كمي', 'جوي', 'بري', 'سري', 'ذري', 'خطي', 'كلي', 'ظني']);
  // the centre's dictionary (dictionary.js): preferred words and names are corrected, exceptions are never touched
  const DICT = root.TajdidDict || (typeof require === 'function' && typeof __dirname !== 'undefined' ? (() => { try { return require(require('path').join(__dirname, 'dictionary.js')); } catch (e) { return null; } })() : null) || { words: [], names: [], exceptions: [] };
  const WORDS = DICT.words.filter(w => w.from && w.to).map(w => [w.from, w.to]);
  const NAMES = DICT.names.flatMap(n => n.variants.map(v => [v, n.name])).sort((a, b) => b[0].length - a[0].length);
  const EXCEPT = (DICT.exceptions || []).map(x => x.word).filter(Boolean);
  // the dictionary's names (approved forms and variants), harakat stripped: text between quotes or brackets that is only a
  // registered name (or only one-word registered names, ستيفن بيبر) is a name, so rule 17 drops the marks instead of rule 13 changing them
  const noH = s => s.replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/\s+/g, ' ').trim();
  const NAME_FULL = new Set(DICT.names.flatMap(n => [n.name, ...n.variants]).map(noH));
  const NAME_ONE = new Set([...NAME_FULL].filter(n => !n.includes(' ')));
  // the text between the mark at i and its closing mark is a dictionary name (name-marks will drop the marks)
  const CLOSE_OF = { '(': ')', '«': '»', '“': '”"', '"': '"' };
  const markedName = (text, i) => { const c = CLOSE_OF[text[i]]; if (!c) return false;
    let j = i + 1; while (j < text.length && j - i < 60 && !c.includes(text[j])) j++;
    return j < text.length && c.includes(text[j]) && isName(text.slice(i + 1, j)); };
  const isName = s => { const t = noH(s); return !!t && (NAME_FULL.has(t) || t.split(' ').every(w => NAME_ONE.has(w))); };
  // words always written with dotted ي (Egyptian-style dotless forms seen in submitted texts)
  const SAYING = /(?:^|[\s(«])[وف]?ب?(?:قال|قالت|قالا|قالوا|يقول|تقول|يقولون|نقول|أقول|قول|قوله|قولها|قولهم|يقال|قيل)[\s\u00A0]*:?[\s\u00A0]*$/;
  const THAT = /(?:^|[\s(«])[وف]?بأن\u0651?[\s\u00A0]*$/;
  const YA_FIXED = new Map([['فى', 'في'], ['التى', 'التي'], ['الذى', 'الذي'], ['هى', 'هي'], ['اللتى', 'اللتي'], ['اللذى', 'اللذي']]);

  // كلمات تُكتب بالياء خطأً وصوابها الألف المقصورة، ولا تلتبس بغيرها (قرار بشار 16/11/2026)
  const YA_REV = new Map([['حتي', 'حتى']]);
  // همزة الوصل في أول المصادر والأفعال الخماسية والسداسية الشائعة (الإتجاه ← الاتجاه، إدعى ← ادعى). قائمة مغلقة:
  //  «إنتاج، إتقان، إتلاف، إدراك، إتباع» مصادر رباعية همزتها همزة قطع صحيحة، فلا تُصحَّح بقاعدة عامة (قرار بشار 16/11/2026)
  const WASL = ('اتجاه اتجه اتجاهات احتواء احتوى انطواء انطوى اعتلاء اعتلى ادعاء ادعى ادعاءات اتفاق اتفق اتفاقية اتفاقيات اتخاذ اتخذ ' +
    'اعتبار اعتبر اعتماد اعتمد اعتقاد اعتقد اعتراف اعترف اعتراض اعترض اعتداء اعتدال اعتناء اعتزال اكتشاف اكتشف اكتساب اكتسب اكتمال ' +
    'اجتماع اجتمع اجتهاد اجتهد اجتياح احتجاج احتكار احترام احترم احتمال احتياج احتلال احتل احتفال احتفاظ احتكام اختيار اختار اختلاف اختلف ' +
    'اختلاط اختصار اختصاص اختراع اختراق اختبار اختفاء ارتباط ارتبط ارتقاء ارتكاب ارتكب ارتفاع ارتفع ازدهار ازدياد ازدواج ازدواجية ' +
    'انتشار انتشر انتقال انتقل انتقاد انتقد انتماء انتهاء انتهى انتظار انتخاب انتخابات انتصار انتصر انتباه انتهاك انتقام انتحار انتزاع ' +
    'انفتاح انفصال انفعال انفعالات انقسام انقطاع انقلاب انهيار انحراف انحطاط انحلال انحياز انسجام انسحاب انطلاق انطلق انعكاس انعكس انعدام انعقاد ' +
    'اندماج اندفاع اندلاع اتصال اتساع اتساق اتهام اتحاد اتكال اصطلاح اصطدام اضطراب اضطهاد اضطرار اطلاع اطمئنان اغتراب اغتيال ' +
    'افتراض افترض افتراق افتقار افتتاح اقتصاد اقتراح اقترح اقتراب اقتباس اقتناع التزام التزم التباس التفات التقاء امتلاك امتداد امتناع ' +
    'امتياز امتحان امتثال ابتكار ابتعاد ابتداء ابتلاء ابتسامة ' +
    'استخدام استخدم استعمال استقلال استمرار استمر استقرار استعمار استبداد استغلال استثمار استنتاج استنباط استدلال استيعاب استجابة ' +
    'استطاعة استطاع استقامة استعداد استثناء استهلاك استفادة استحقاق استشراق استعادة استقبال استعراض استحالة استيلاء').split(' ');
  // the stem: a final ء or ة goes, since its seat changes before a suffix («احتوا» also catches «إحتوائه»); longest first
  const WASL_STEMS = [...new Set(WASL.map(w => /[ءة]$/.test(w) ? w.slice(0, -1) : w))].sort((a, b) => b.length - a.length);

  // الشدة في الأدوات الشائعة: want=true gives only the forms that are right in every case (أنّه، إلّا، إنّما، كلّ، ممّا، ثمّ...),
  //  applied automatically; want=false gives the rest (أنّ/إنّ before a word), which can be the light أنْ/إنْ
  function shaddaCommon(text, want) {
        const out = [];
        // match on the text without harakat except the tanween (so «وإن كلّ» or «أن الإنسانَ» still match), then map back;
        //  a letter that already has a shadda in the original is left alone
        const map = [], st = [];
        for (let i = 0; i < text.length; i++) if (!/[\u064E-\u065F\u0670\u0640]/.test(text[i])) { map.push(i); st.push(text[i]); }
        const plain = st.join('');
        const add = (rx, posOf, sure) => { if (!!sure !== want) return; rx.lastIndex = 0; let m; while ((m = rx.exec(plain))) {
          const k = posOf(m); if (k < 1) continue;
          const p = map[k - 1] + 1, end = k < map.length ? map[k] : text.length;
          if (/[\u0651\u0652]/.test(text.slice(p, end))) continue;          // a shadda or a sukun is already there (وإنْ في)
          // a shadda put on a neighbouring letter (إلاّ، لأّنه، مّما): do not add a second one
          let ws = p; while (ws > 0 && re('[{LH}\u0640]', '').test(text[ws - 1])) ws--;
          let ne = end + 1; while (ne < text.length && /[\u064B-\u065F\u0670]/.test(text[ne])) ne++;
          if (text.slice(ws, ne).includes('\u0651')) continue;
          if (/^[ \u00A0]+من[\u064B-\u0650]*\u0651/.test(text.slice(p))) continue;   // «إنْ منّ الله» (a verb)
          out.push({ start: p, end: p, repl: '\u0651' }); } };
        // أنّ/إنّ/لكنّ/كأنّ + attached pronoun
        add(re('(?<![{LH}])((?:[وف]?[لب]?)(?:أن|إن|كأن))(?=(?:ه|ها|هم|هما|هن|ك|كم|كما|ني|نا)(?![{LH}]))', 'g'), m => m.index + m[0].length, true);
        // أنّ/إنّ/لكنّ/كأنّ before a definite noun, also when a quote mark or a bracket comes first: بأنّ "الفضيلة..." (قرار بشار، 18/11/2026)
        add(re('(?<![{LH}])((?:[وف]?[لب]?)(?:أن|إن|كأن))(?=[ \u00A0]+["«“(]?ال)', 'g'), m => m.index + m[0].length);
        // أنّ/إنّ/كأنّ before a word that cannot follow the light أنْ/إنْ (فإنّ ما، أنّ هذا، أنّ هناك...);
        //  not لكن, which is often the light لكنْ here, and not before a later «إلا/لما» (negative إنْ: إنْ هذا إلا...)
        add(re('(?<![{LH}])((?:[وف]?[لب]?)(?:أن|إن|كأن))(?=[ \u00A0]+(?:ما|من|في|على|علي(?:ه|ها|هم|هما|هن|نا|ك|كم)|في(?:ه|ها|هم|هما|هن|نا|ك|كم)|من(?:ه|ها|هم|هما|هن|نا|ك|كم)|ل(?:ه|ها|هم|هما|هن|نا|ك|كم)|هذا|هذه|هذين|هاتين|ذلك|تلك|هؤلاء|أولئك|هناك|هنالك|كل|كلا|بعض|مثل|لكل|أكثر|أغلب|معظم|جميع)(?![{LH}])(?![^.؟!؛\n]{0,60}(?<![{LH}])(?:إلا|إلّا|لما)(?![{LH}])))', 'g'), m => m.index + m[0].length);
        // قرار بشار (24/11/2026، المقال السابع): أنّ/إنّ قبل حرف جر أو ظرف ولو سبقته علامة تنصيص أو قوس (فإنّ لديها، أنّ "في داخل العلم)،
        //  وقبل النقطتين (ترى أنّ: "بيئتنا)؛ فأنْ وإنْ الخفيفتان لا يليهما إلا فعل. ولا تُمسّ (وإنْ) بمعنى «حتى لو»: -وإن عن غير قصد-
        add(re('(?<![{LH}])((?:[ف]?[لب]?(?:أن|إن|كأن))|(?:و[لب]?(?:أن|كأن)))(?=(?:[ \u00A0]*:|[ \u00A0]+(?:["«“(][ \u00A0]*)?(?:ما|من|في|على|عن|إلى|مع|بين|عند|لدى|لدي|هنا|هناك|هنالك|ثمة|علي(?:ه|ها|هم|هما|هن|نا|ك|كم)|في(?:ه|ها|هم|هما|هن|نا|ك|كم)|من(?:ه|ها|هم|هما|هن|نا|ك|كم)|عن(?:ه|ها|هم|هما|هن|نا|ك|كم)|عند(?:ه|ها|هم|هما|هن|نا|ك|كم)|لدي(?:ه|ها|هم|هما|هن|نا|ك|كم)|ب(?:ه|ها|هم|هما|هن|نا|ك|كم)|ل(?:ه|ها|هم|هما|هن|نا|ك|كم))(?![{LH}])(?!["»”])(?![^.؟!؛\n]{0,60}(?<![{LH}])(?:إلا|إلّا|لما)(?![{LH}]))))', 'g'), m => m.index + m[0].length);
        // أنّ/إنّ/كأنّ before a word that cannot be a verb (the light أنْ/إنْ is followed by a verb): one with
        //  a tanween (إنّ عدداً) or a final ة (أنّ دراسةً)، one that starts with م and has no verb ending (فإنّ موقف; not «وإنْ مرضن») or has the shape
        //  تفعيل (فإنّ تنظيم، فإنّ تصنيفه), one ending in اء (أنّ ثراء), the shapes فُعول (أنّ شيوع) and فواعل
        //  (بأنّ فوائده), لل+noun (أنّ للإنسان), plurals in ات, and the masdar/plural shapes افتعال، انفعال،
        //  استفعال، إفعال، فِعال، فعيل، أفعال (أنّ ارتباط، أنّ أخلاقه), فوعل (إنّ جوهر); again not before a later «إلا/لما» in the clause
        add(re('(?<![{LH}])((?:[وف]?[لب]?)(?:أن|إن|كأن))(?=[ \u00A0]+(?:[وفبلك]?[{L}][{LH}]*(?:\u064B|\u064C|\u064D|ة[{H}]*)|م(?!ا)(?:[{L}]{2}[^\sتنها{H}]|[{L}]{4}(?<!هم|ها|نا|تم|وا|تن|كم)|[{L}]{5,})|ت[^\sاويت{H}][^\sاوي{H}]ي[^\sاويه{H}](?:ه|ها|هم|هما|هن|نا|ك|كم|كما)?|(?!أ[{L}]اء(?![{LH}])|است|[يتن])[{L}]{2,}اء|(?![يتنأا])[{L}][^\sا{H}]و[^\sاوي{H}](?:ه|ها|هم|هما|هن|نا|ك|كم|كما)?|(?![يتنأا])[{L}]وا[{L}]{2}(?:ه|ها|هم|هما|هن|نا|ك|كم|كما)?|(?![يتنأا])[{L}]و[^\sاوي{H}][^\sاويهك{H}]|لل[{L}]{2,}|(?![يتن])[{L}]{3,}ات|ا[^\sاوي{H}]ت[^\sاوي{H}]ا[^\sاوي{H}](?:ه|ها|هم|هما|هن|نا|ك|كم|كما)?|ان[^\sاوي{H}][^\sاوي{H}]ا[^\sاوي{H}](?:ه|ها|هم|هما|هن|نا|ك|كم|كما)?|است[^\sاوي{H}][^\sاوي{H}]ا[^\sاوي{H}](?:ه|ها|هم|هما|هن|نا|ك|كم|كما)?|إ[^\sاوي{H}][^\sاوي{H}]ا[^\sاوي{H}](?:ه|ها|هم|هما|هن|نا|ك|كم|كما)?|(?![يتنأا])[{L}][^\sاوي{H}]ا[^\sاوي{H}](?:ه|ها|هم|هما|هن|نا|ك|كم|كما)?|(?![يتنأا])[{L}][^\sاوي{H}]ي(?:[^\sاويتن{H}](?:ه|ها|هم|هما|هن|نا|ك|كم|كما)?|ت(?:ه|ها|هم|هما|هن|نا|كم))|أ[^\sاوي{H}](?![تدط])[^\sاوي{H}]ا[^\sاوي{H}](?:ه|ها|هم|هما|هن|نا|ك|كم|كما)?)(?![{LH}])(?![^.؟!؛\n]{0,60}(?<![{LH}])(?:إلا|إلّا|لما)(?![{LH}])))', 'g'), m => m.index + m[0].length);
        // إنّما، أنّما، كأنّما
        add(re('(?<![{LH}])((?:[وف]?[لب]?)(?:أن|إن|كأن))(?=ما(?![{LH}]))', 'g'), m => m.index + m[0].length, true);
        // كلّ (with prefixes and pronouns)
        add(re('(?<![{LH}])([وفبلك]?كل)(?=(?:ه|ها|هم|هما|نا|كم)?(?![{LH}]))', 'g'), m => m.index + m[0].length, true);
        // إلّا
        add(re('(?<![{LH}])([وف]?إل)(?=ا(?![{LH}]))', 'g'), m => m.index + m[0].length, true);
        // ممّا، عمّا، أمّا، إمّا، ثمّ
        add(re('(?<![{LH}])([وف]?(?:عم|إم))(?=ا(?![{LH}]))', 'g'), m => m.index + m[0].length, true);
        // أمّا: «أَمَا» (أما علمت) also exists, so it stays a suggestion
        add(re('(?<![{LH}])([وف]?أم)(?=ا(?![{LH}]))', 'g'), m => m.index + m[0].length);
        add(re('(?<![{LH}])([وف]?ثم)(?![{LH}])', 'g'), m => m.index + m[0].length, true);
        return out;
  }

  const RULES = [
    // first, so the spacing and page rules don't take the span «المرجع السابق، ص 63.» that it rewrites whole («المصدر نفسه.»)
    { id: 'ibid', auto: true, no: 29, name: '(المصدر نفسه) و(مصدر سابق)', scope: 'notes', why: 'تُكتب (المصدر نفسه) للمصدر المكرر مباشرة، و(مصدر سابق) لمصدر ورد قبل عدة هوامش، ثم فاصلة ورقم الصفحة. والهامش الذي يبدأ بـ(المرجع السابق) دون مؤلف ولا عنوان يحيل إلى الهامش الذي قبله، فهو (المصدر نفسه)، وإن كانت الصفحة نفسها حُذف رقمها: (المصدر نفسه.).',
      find: (text, ctx) => ibidSame(text, ctx).concat([
        ...simple(/نفس المصدر|نفس المرجع|المرجع نفسه|(?<![\u0621-\u064A])م(?:[ \u00A0]*\.[ \u00A0]*|[ \u00A0]+)ن(?![\u0621-\u064A])\.?/g, () => 'المصدر نفسه')(text),
        ...simple(/(?<![\u0621-\u064A])(?:مرجع سابق|المرجع السابق|المصدر السابق)(?![\u0621-\u064A])/g, () => 'مصدر سابق')(text),
        ...simple(/(?<=المصدر نفسه|نفس المصدر|المرجع نفسه|مصدر سابق|مرجع سابق)[ \u00A0]*[,،]?[ \u00A0]*(?=ص\s*[0-9\u0660-\u0669\u06F0-\u06F9])/g, () => '، ')(text)
      ].filter((e, _, all) => !ibidSame(text, ctx).some(x => x.start < e.end && x.end > e.start) && e)) },
    // قرار بشار (16/11/2026): سطر الكلمات المفتاحية تفصل بين كلماته شرطة بمسافتين: (وثيقة حقوق الإنسان 1789 - نظام الرق - النظم الإقطاعية)
    { id: 'dash-list', auto: true, no: 8, name: 'الشرطة في سطر الكلمات المفتاحية', why: 'تُفصل الكلمات المفتاحية بشرطة قصيرة بين مسافتين: وثيقة حقوق الإنسان 1789 - نظام الرق - النظم الإقطاعية.',
      find: text => {
        // a short paragraph that is only a list: three or more dashes, every piece one to five words, no sentence punctuation
        // a final full stop is allowed; the dash can also be typed as an underscore (لغة _ القرآن _ قريش), قرار بشار (16/11/2026، المقال الثاني)
        const body = text.trim().replace(/^(?:الكلمات المفتاحية|كلمات مفتاحية)[ \u00A0]*:/, '').replace(/\.$/, '');
        if (text.length > 400 || /[.،؛؟!,;]/.test(body.replace(/\.{2,}/g, ''))) return [];
        // an Arabic line only: the English abstract keeps its own style (al-Shaykh, Al-Azhar)
        if ((text.match(/[A-Za-z]/g) || []).length * 2 > (text.match(/[\u0621-\u064A]/g) || []).length) return [];
        const dashes = [];
        for (let i = 0; i < text.length; i++) {
          if (!/[-–—_]/.test(text[i])) continue;
          if (re('[{D}]').test(text[i - 1] || '') && re('[{D}]').test(text[i + 1] || '')) continue;   // a range: 1914-1918
          if (/[A-Za-z]/.test(text[i - 1] || '') && /[A-Za-z]/.test(text[i + 1] || '')) continue;    // a Latin hyphenated word
          dashes.push(i);
        }
        if (dashes.length < 3) return [];
        const cuts = [-1, ...dashes, text.length];
        for (let k = 0; k + 1 < cuts.length; k++) {
          const n = text.slice(cuts[k] + 1, cuts[k + 1]).replace(/[()]/g, '').trim().split(/\s+/).filter(Boolean).length;
          if (n < 1 || n > 5) return [];
        }
        const out = [];
        for (const i of dashes) {
          let a = i; while (a > 0 && /[ \u00A0]/.test(text[a - 1])) a--;
          let b = i + 1; while (b < text.length && /[ \u00A0]/.test(text[b])) b++;
          if (text.slice(a, b) !== ' - ') out.push({ start: a, end: b, repl: ' - ' });
        }
        return out.length ? [{ group: out }] : [];
      } },
    { id: 'title-ad', auto: true, no: 31, name: 'اللقب العلمي', why: 'يُكتب اللقب العلمي بمسافة بعد كل نقطة: أ. د.، أ. م. د.',
      find: text => {
        const out = [];
        for (const m of text.matchAll(re('(?<![{LH}])[وف]?أ\\.([ \\u00A0]*)(?:م\\.([ \\u00A0]*))?د\\.'))) {
          const group = [];
          let pos = m.index + m[0].indexOf('.') + 1;
          for (const ws of [m[1], m[2]]) {
            if (ws === undefined) continue;
            if (ws !== ' ') group.push({ start: pos, end: pos + ws.length, repl: ' ' });
            pos += ws.length + 2;
          }
          if (group.length) out.push({ group });
        }
        return out;
      } },
    // قرار بشار (16/11/2026، المقال الثاني): فاصلتان متتاليتان (لبنان، ،2015 أو الوسطية،،) فاصلة واحدة
    { id: 'comma-double', auto: true, no: 7, name: 'فاصلتان متتاليتان', why: 'لا تتكرر الفاصلة: لبنان، ،2015 ← لبنان، 2015.',
      // the space after the comma is part of the edit, so the next word is never glued to it (الداخل، ،سواء ← الداخل، سواء)
      find: simple(/،(?:[ \u00A0]*،)+[ \u00A0]*/g, m => /[ \u00A0]$/.test(m[0]) || /\S/.test(m.input[m.index + m[0].length] || '') ? '، ' : '،') },
    // قرار بشار (16/11/2026، المقال الثاني): مسافة بعد «د.» قبل الاسم (د.راقية ← د. راقية)؛ ولا تُمسّ «د.ت» و«د.ط» في المراجع
    { id: 'title-d', auto: true, no: 31, name: 'لقب الدكتور', why: 'يُفصل لقب «د.» بمسافة عن الاسم بعده: د. راقية.',
      // قرار بشار (18/11/2026): «د.» للرجل والمرأة: دة. أميرة ← د. أميرة
      find: text => [...simple(re('(?<![{LH}])د\\.(?=[{L}]{3})'), () => 'د. ')(text), ...simple(re('(?<![{LH}])دة\\.[ \\u00A0]*(?=[{L}]{3})'), () => 'د. ')(text)] },
    { id: 'sp-before', auto: true, no: 7, name: 'مسافة قبل علامة الترقيم', why: 'علامة الترقيم تلتصق بالكلمة التي قبلها.',
      // not after Latin text, URLs or ——— in bibliographies: proofreaders leave those; but an Arabic mark (؟ ، ؛) after a Latin
      //  word in the Arabic text still loses the space (قرار بشار 17/12/2026، المقال الرابع: حرية الضمير Freedom of conscience ؟)
      find: text => [...simple(/(?<![A-Za-z\/—–_=])[ \u00A0]+(?=[،؛:!؟.,;])(?!\.\.)/g, () => '')(text), ...simple(/(?<=[A-Za-z])[ \u00A0]+(?=[؟،؛])/g, () => '')(text)] },
    { id: 'sp-after', auto: true, no: 7, name: 'مسافة بعد علامة الترقيم', why: 'تُفصل علامة الترقيم بمسافة واحدة عن الكلمة التي تليها.',
      find: (text, ctx) => [
        ...simple(re('[،؛؟!:](?=[{L}«“(])'), m => m[0] + ' ')(text),
        ...simple(re('(?<=[{L}]{2}[{H}]*)\\.(?=[{L}])'), m => '. ')(text),
        // قرار بشار (16/11/2026، المقال الثاني): مسافة بعد الفاصلة قبل الرقم (ط2،1980 ← ط2، 1980)، إلا في الكسر العشري (2،5)
        ...simple(re('(?<![{D}]،?)،(?=[{D}])|(?<=[{D}])،(?=[{D}])(?![{D}](?![{D}]))(?![{D}]{3}(?![{D}]))'), () => '، ')(text),
        // قرار بشار (16/11/2026، المقال الثاني): مسافة بعد النقطتين قبل علامة التنصيص الافتتاحية (بقوله:"اللغة ← بقوله: "اللغة)
        //  وعلامة بعد النقطتين تليها مسافة ثم كلمة افتتاحية دائماً، ولو اختلّ ترتيب العلامات: ويقال:" فلان ← ويقال: "فلان
        ...simple(re(':[ \\u00A0]*"[ \\u00A0]+(?=[{L}])'), () => ': "')(text),
        ...ctx.straightPairs.filter(([a]) => text[a - 1] === ':' && !/[ \u00A0]/.test(text[a + 1])).map(([a]) => ({ start: a, end: a, repl: ' ' })),
        // قرار بشار (16/11/2026، المقال الثاني): مسافة قبل القوس الملتصق بكلمة (سيبويه(عمرو ← سيبويه (عمرو)، لا بعد حرف واحد (بـ(، ف()
        ...simple(re('(?<=[{L}]{2}[{H}]*)(?<!\u0640)\\((?=[ \\u00A0]*[{L}])'), () => ' (')(text),
        // قرار بشار (24/11/2026، المقال السابع): مسافة بين قوسين متلاصقين (Fellowship)(1984) ← (Fellowship) (1984)،
        //  وبعد علامة التنصيص الختامية الملتصقة بالكلمة («"قواعد الفوضى"وروايته» ← «"قواعد الفوضى" وروايته»)
        ...simple(new RegExp('\\)(?=\\((?![ \\u00A0' + FN + OB + ']*\\))(?!(?:[0-9]{1,3}|\\*)\\)))', 'g'), () => ') ')(text),
        ...ctx.straightPairs.filter(([a, b]) => re('[{L}]').test(text[b + 1] || '') && re('[{L}][{H}]*$').test(text.slice(Math.max(0, b - 4), b)) && re('[{L}]').test(text[a + 1] || '') && !nextCloses(text, b) && quoteLeftOk(text, a) && re('[{L}]').test(text.slice(a + 1, b)))
          .map(([, b]) => ({ start: b + 1, end: b + 1, repl: ' ' }))
      ] },
    // قرار بشار (24/11/2026، المقال السابع): لا نقطة بعد علامة الاستفهام أو التعجب (نظرية؟. ← نظرية؟)، وتبقى نقاط الحذف (؟...)؛
    //  ونقطة واحدة ثم مسافة قبل القوس الملتصق (للتغيير.(إدارة التحرير) ← للتغيير. (إدارة التحرير))؛ وفي الهوامش فقط: النقطتان
    //  في آخر الهامش أو قبل القوس نقطة واحدة (فلسفة العلم..(إدارة التحرير) ← فلسفة العلم. (إدارة التحرير))، أما في المتن فقد تكونان
    //  حذفاً نقصت نقطته، فتبقيان للذكاء الاصطناعي
    { id: 'dot-extra', auto: true, no: 7, name: 'النقطة الزائدة', why: 'لا تُكتب نقطة بعد علامة الاستفهام أو التعجب، ولا نقطتان في آخر الجملة: نظرية؟، (إدارة التحرير).',
      find: (text, ctx) => [
        ...simple(re('(?<=[؟!])\\.(?!\\.)([{L}])?'), m => m[1] ? ' ' + m[1] : '')(text),
        ...simple(re('(?<=[{L}]{2}[{H}]*|[)/A-Za-z0-9])\\.(?=\\([{L}])'), () => '. ')(text),
        ...(ctx.inNotes ? [
          ...simple(re('(?<=[{L}{D})][{H}]*)\\.\\.[ \\u00A0]*(?=\\([{L}])'), () => '. ')(text),
          ...simple(re('(?<=[{L}{D})][{H}]*)\\.\\.(?=[ \\u00A0]*$)'), () => '.')(text)] : [])
      ] },
    // قرار بشار (24/11/2026، المقال السابع): الشرطة في أول الفقرة تُفصل بمسافة عن الكلمة التي تليها: -سلكها، إبراهيم ← - سلكها، إبراهيم
    { id: 'dash-start', auto: true, no: 8, name: 'الشرطة في أول الفقرة', why: 'الشرطة في أول السطر تُفصل بمسافة عن الكلمة التي بعدها: - سلكها، إبراهيم طلبة.',
      find: simple(re('(?<=^[ \\t\\u00A0]*)[-–—](?=[{L}])'), () => '- ') },
    { id: 'semicolon', auto: true, no: 7, name: 'الفاصلة المنقوطة', why: 'تُكتب الفاصلة المنقوطة العربية (؛) في النص العربي، لا الإنجليزية (;).',
      find: text => [
        ...simple(re('(?<=[{LH}\\)"»\u00A0 ]);'), () => '؛')(text),
        // أجوبة الإدارة (17/12/2026): الفاصلة المنقوطة قبل (لأنّ) لا توضع إلا إذا جاء التعليل بعد جملة تامة،
        //  وتُترك في التركيب القصير (أحبه لأنه صادق)؛ وهذا يحتاج فهم الجملة، فصار للذكاء الاصطناعي لا للمحرك
      ] },
    { id: 'br-flip', auto: true, no: 10, name: 'قوس مقلوب', why: 'القوس المفتوح يُكتب «(» قبل الكلمة، والمغلق «)» بعدها؛ هنا كُتب القوس معكوساً.',
      find: text => [
        ...flippedParens(text).map(i => ({ start: i, end: i + 1, repl: text[i] === ')' ? '(' : ')' })),
        ...reversedPairs(text).map(({ i, j }) => { let a = i + 1; while (/[ \u00A0]/.test(text[a])) a++;
          return { group: [{ start: i, end: a, repl: ' (' }, { start: j, end: j + 1, repl: ')' }] }; }),
        ...doubledAfterLatin(text).map(d => ({ group: [{ start: d.start, end: d.start, repl: '(' }, { start: d.close, end: d.close + 1, repl: '' }] })),
        ...openerMissing(text).map(group => ({ group }))
      ] },
    // runs in findGroups before all the other rules (curlyPairs): listed here for its name, explanation and «تلقائي» switch
    { id: 'quote-curly', auto: true, no: 10, name: 'علامات التنصيص المبرومة', why: 'تُكتب علامتا التنصيص عاديتين " " لا مبرومتين “ ”، ولو كُتبتا مقلوبتين: ”الأغيار“ ← "الأغيار".',
      find: () => [] },
    // أجوبة الإدارة (17/12/2026): سنة ولادة الشخص الحي تُكتب مع شرطة ومسافة قبل القوس: (1936- )
    { id: 'year-alive', auto: true, no: 19, name: 'سنة ولادة الشخص الحي', why: 'قرار الإدارة: تُكتب سنة ولادة الشخص الحي هكذا: (1936- )، بشرطة بعدها مسافة.',
      find: simple(re('\\(([{D}]{3,4}[مه]?)[ \u00A0]*[-–—][ \u00A0]*\\)'), m => '(' + m[1] + '- )') },
    { id: 'br-inner', auto: true, no: 10, name: 'مسافة داخل الأقواس أو علامات التنصيص', why: 'تُلصق الأقواس وعلامات التنصيص بالنص من الطرفين دون مسافة.',
      find: (text, ctx) => {
        const out = [
          ...simple(/(?<=[(«])[ \u00A0]+/g, () => '')(text),
          // the living person's birth year keeps its space: (1936- ) (أجوبة الإدارة، 17/12/2026)
          ...simple(re('(?<![{D}][مه]?[ \u00A0]*[-–—])[ \u00A0]+(?=[)»])', 'g'), () => '')(text)
        ].filter(e => !flippedParens(text).includes(e.end))
          // a reversed «»» that opens a quotation («أن »ميزة العقل») keeps the space before it
          .filter(e => !(/[»]/.test(text[e.end] || '') && /[\u0621-\u064A]/.test(text[e.end + 1] || ''))); // a reversed «)» opens: the space before it stays
        // curly marks left as they are (around Latin text) go by their pairing, not their shape;
        //  a lone one standing between spaces opens a quotation the author never closed: «بقوله: ” إنّ»
        const cp = curlyAll(text), inCp = new Set(cp.flat());
        for (const m of text.matchAll(/(?<=(?:^|[ \u00A0:\-–—(])[“”])[ \u00A0]+(?=[^\s،,.؛;:!؟?)\]»“”"])/g))
          if (!inCp.has(m.index - 1)) out.push({ start: m.index, end: m.index + m[0].length, repl: '' });
        for (const [a, b] of cp) {
          let i = a + 1; while (text[i] === ' ' || text[i] === '\u00A0') i++;
          if (i > a + 1 && i < b) out.push({ start: a + 1, end: i, repl: '' });
          let j = b; while (j - 1 > a && (text[j - 1] === ' ' || text[j - 1] === '\u00A0')) j--;
          if (j < b && j > i) out.push({ start: j, end: b, repl: '' });
        }
        for (const [a, b] of ctx.straightPairs) {
          // قرار بشار (17/12/2026، المقال الرابع): العلامة الافتتاحية الملتصقة بالكلمة قبلها وبعدها مسافة، والختامية قبلها مسافة
          //  وليس بعدها حرف، اقتباسٌ وُضعت مسافتاه في الداخل: هو" أهمّ ... الدنيا ". ← هو "أهمّ ... الدنيا".
          if (QL.test(text[a - 1] || '') && / /.test(text[a + 1] || '') && QL.test(text[a + 2] || '') && / /.test(text[b - 1] || '')
              && QL.test(text[b - 2] || '') && !QL.test(text[b + 1] || '')) {
            out.push({ start: a, end: a + 2, repl: ' "' }, { start: b - 1, end: b, repl: '' });
            continue;
          }
          if (gluedPair(text, a, b)) continue;
          let i = a + 1; while (text[i] === ' ' || text[i] === '\u00A0') i++;
          if (i > a + 1 && i < b) out.push({ start: a + 1, end: i, repl: '' });
          let j = b; while (j - 1 > a && (text[j - 1] === ' ' || text[j - 1] === '\u00A0')) j--;
          if (j < b && j > i) out.push({ start: j, end: b, repl: '' });
        }
        return out;
      } },
    // قرار بشار (18/11/2026، المقال الخامس): مدّتان منفصلتان (ـ بين مسافتين) حول جملة معترضة هما شرطتاها:
    //  «النموذج الرأسي ـ على الرغم من ... الكلاسيكية ـ من» ← «النموذج الرأسي -على الرغم من ... الكلاسيكية- من».
    //  المدّة الواحدة (قد تكون فاصلة أو شرطة) وترقيم العناوين يبقيان للذكاء الاصطناعي
    { id: 'dash-tatweel', auto: true, no: 8, name: 'المدّتان حول الجملة المعترضة', why: 'تُكتب الجملة المعترضة بين شرطتين ملتصقتين بها، لا بين مدّتين (ـ): الإيمان -حسب القرآن- في اتباع النبي.',
      find: text => {
        const out = [];
        const runs = [...text.matchAll(/(?<=[ \u00A0])\u0640+(?=[ \u00A0])/g)].map(m => [m.index, m.index + m[0].length])
          .filter(([s, e]) => text.slice(0, s).trim() && text.slice(e).trim() && !re('^[ \u00A0]*([{D}]+|[{L}])[ \u00A0]*$').test(text.slice(0, s)));
        if (!runs.length || runs.length % 2) return out;              // a single (or odd) tatweel: a comma or a dash, not clear which
        if (/[ \u00A0][-–—][ \u00A0]/.test(text)) return out;          // mixed with dashes: a list of keywords (الحوار – القيم ـ الإسلام)
        if (runs.some(([s, e]) => re('[{D}][ \u00A0]*$').test(text.slice(0, s)) && re('^[ \u00A0]*[{D}]').test(text.slice(e)))) return out; // 2004 ـ 2005 is dash-num's
        for (let k = 0; k < runs.length; k += 2) {
          const [a, ae] = runs[k], [b, be] = runs[k + 1], inner = text.slice(ae, b).trim();
          if (inner.length < 2 || inner.length > 120 || /[\n.؟!:؛]/.test(inner) || inner.includes(FN) || inner.includes(OB)) continue;
          if (!re('[{L}]').test(inner) || /[A-Za-z]/.test(inner) && (inner.match(/[A-Za-z]/g).length * 2 > inner.replace(/\s/g, '').length)) continue;
          if (/[:.؛!؟][ \u00A0]*$/.test(text.slice(0, a))) continue;
          let a0 = a; while (a0 > 0 && /[ \u00A0]/.test(text[a0 - 1])) a0--;
          let a1 = ae; while (/[ \u00A0]/.test(text[a1])) a1++;
          let b0 = b; while (/[ \u00A0]/.test(text[b0 - 1])) b0--;
          let b1 = be; while (b1 < text.length && /[ \u00A0]/.test(text[b1])) b1++;
          const prev = text[a0 - 1] || '', next = text[b1] || '';
          const ra = (a0 > 0 && !/[(\[«“]/.test(prev) ? ' ' : '') + '-';
          const rb = '-' + (b1 < text.length && !/[،,.؛;:!؟?)\]»”]/.test(next) ? ' ' : '');
          out.push({ group: [{ start: a0, end: a1, repl: ra }, { start: b0, end: b1, repl: rb }] });
        }
        return out;
      } },
    { id: 'dash-pair', auto: true, no: 8, name: 'الشرطتان حول الجملة المعترضة', why: 'الشرطتان تلتصقان بالجملة المعترضة من الطرفين، وتُفصلان بمسافة عمّا قبلها وما بعدها: الإيمان -حسب القرآن- في اتباع النبي.',
      find: text => {
        const out = [];
        // dashes (- – —) with a space on at least one side and not between two digits or at the paragraph edge
        const cand = [];
        for (let i = 1; i < text.length - 1; i++) {
          if (!/[-–—]/.test(text[i])) continue;
          const sl = /[  ]/.test(text[i - 1]), sr = /[  ]/.test(text[i + 1]);
          if (!sl && !sr) continue;                                   // a hyphen inside a word
          if (re('^[ \\u00A0]*([{D}]+|[{L}])[ \\u00A0]*$').test(text.slice(0, i))) continue; // a heading number or letter: 2 – الفرد المسؤول، أ - ...
          if (re('[{D}]').test(text[i - 1] + text[i + 1])) continue;          // a range glued to a number: 1918- نهاية
          if (re('[{D}](?:[ \u00A0]*(?:هـ|م|ه))?$').test(text.slice(0, i).trimEnd()) && re('[{D}]').test(text.slice(i + 1).trimStart()[0] || '')) continue; // 1950 - 1970، 1384هـ - 1964م
          if (!text.slice(0, i).trim() || !text.slice(i + 1).trim()) continue;
          if (/[-–—]/.test(text[i - 1] + text[i + 1]) || /[-–—][  ]*$/.test(text.slice(0, i)) && /[-–—]/.test(text.slice(Math.max(0, i - 3), i))) continue;
          cand.push(i);
        }
        // قرار بشار (16/11/2026): شرطتان ملتصقتان بالكلمات من الجهتين حول عبارة من ثلاث كلمات أو أكثر هما شرطتا جملة معترضة:
        //  «القوانين-سواء بأنفسهم أو من خلال ممثلين لهم-وأن» ← «القوانين -سواء ... لهم- وأن»؛ بشرط ألا يكون في الفقرة غيرهما،
        //  حتى لا تختلط بالشرطة بين كلمتين (الاجتماعية-السياسية)
        if (!cand.length) {
          const all = [...text.matchAll(/[-–—]/g)].map(m => m.index);
          if (all.length === 2 && all.every(i => re('[{LH}]').test(text[i - 1] || '') && re('[{L}]').test(text[i + 1] || ''))) {
            const [a, b] = all, inner = text.slice(a + 1, b);
            // two nisba adjectives joined by a dash are a compound (تحليلية–تطبيقية، الأنطولوجي–الرمزي)، not an aside
            const nisba = i => re('ي[{H}]*(?:ة|ات)?[{H}]*$').test(text.slice(0, i)) && re('^[{L}]+ي[{H}]*(?:ة|ات)?[{H}]*(?![{LH}])').test(text.slice(i + 1));
            if (!all.some(nisba) && inner.trim().split(/\s+/).length >= 3 && inner.length <= 120 && !/[.؟!:؛\n]/.test(inner) && !/[A-Za-z]/.test(inner))
              out.push({ group: [{ start: a, end: a, repl: ' ' }, { start: b + 1, end: b + 1, repl: ' ' }] });
          }
          return out;
        }
        if (cand.length % 2) return out;                              // an odd count: not clear which dashes pair up
        // a list such as keywords (أ - ب - ج - د): every piece between the dashes is short
        const segs = cand.slice(0, -1).map((c, k) => text.slice(c + 1, cand[k + 1]).trim().split(/\s+/).length);
        if (cand.length >= 3 && segs.every(n => n <= 3)) return out;
        for (let k = 0; k < cand.length; k += 2) {
          const a = cand[k], b = cand[k + 1], inner = text.slice(a + 1, b).trim();
          if (inner.length < 2 || inner.length > 120 || /[\n.؟!]/.test(inner)) continue;
          if (!re('[{L}]').test(inner) || /[A-Za-z]/.test(inner) && (inner.match(/[A-Za-z]/g).length * 2 > inner.replace(/\s/g, '').length)) continue; // Latin text
          if (/[:.؛!؟]\s*$/.test(text.slice(0, a)) || /:$/.test(inner)) continue;      // a list dash after a full stop or colon
          // the dash that opens a note, after its reference mark (￼ - انظر: … القاهرة - مصر): not an aside; it stays as written
          if (!text.slice(0, a).replace(/[\uFFFC\s\u00A0]/g, '')) continue;
          if (!/\s/.test(inner) && !/[ \u00A0]/.test(text[a - 1])) continue;        // للوجود- في- العالم
          if (!/\s/.test(inner) && text.length < 300 && re('(^|[ \u00A0،(])(دار|ط[{D}]|مطبعة|منشورات|مكتبة)[ \u00A0،]').test(text)) continue; // a reference: بيروت - لبنان، ط1
          let a0 = a; while (a0 > 0 && /[  ]/.test(text[a0 - 1])) a0--;
          let a1 = a + 1; while (/[  ]/.test(text[a1])) a1++;
          let b0 = b; while (/[  ]/.test(text[b0 - 1])) b0--;
          let b1 = b + 1; while (b1 < text.length && /[  ]/.test(text[b1])) b1++;
          const prev = text[a0 - 1] || '', next = text[b1] || '';
          const ra = (a0 > 0 && !/[(\[«“]/.test(prev) ? ' ' : '') + '-';
          const rb = '-' + (b1 < text.length && !/[،,.؛;:!؟?)\]»”]/.test(next) ? ' ' : '');
          if (text.slice(a0, a1) === ra && text.slice(b0, b1) === rb) continue;
          out.push({ group: [{ start: a0, end: a1, repl: ra }, { start: b0, end: b1, repl: rb }] });
        }
        return out;
      } },
    { id: 'dash-num', auto: true, no: 8, name: 'الشرطة بين رقمين', why: 'لا مسافة قبل الشرطة ولا بعدها بين رقمين، وتُكتب الشرطة قصيرة (-): 2015-2017.',
      // قرار بشار (18/11/2026): المدّة بين رقمين مكان الشرطة خطأ: ص95ـ118 ← ص95-118
      find: simple(re('(?<=[{D}])[ \\u00A0]*(?:[-–—]|\u0640+)[ \\u00A0]*(?=[{D}])'), () => '-') },
    // قرار المركز (10 تشرين الثاني/ نوفمبر 2026): الشرطة موحّدة قصيرة (-)، فتُستبدل بها الطويلة (– أو —) الملتصقة بكلمتين
    { id: 'dash-short', auto: true, no: 8, name: 'الشرطة بين كلمتين', why: 'تُكتب الشرطة بين كلمتين قصيرة (-) دون مسافة: الاجتماعية-السياسية.',
      find: simple(re('(?<=[{L}][{H}]*)[–—](?=[{L}])'), () => '-') },
    // قرار المركز (12 تشرين الثاني/ نوفمبر 2026): الشرطة بعد رقم العنوان أو حرفه قصيرة ملتصقة به، وبعدها مسافة: 2- الفرد المسؤول، ب- أما
    { id: 'dash-head', auto: true, no: 8, name: 'الشرطة بعد رقم العنوان', why: 'تلتصق الشرطة القصيرة (-) برقم العنوان أو حرفه، وتُفصل بمسافة عمّا بعدها: 2- الفرد المسؤول.',
      find: simple(re('(?<=^[ \\u00A0]*(?:[{D}]+|[{L}]))[ \\u00A0]*[-–—][ \\u00A0]*(?=[{L}«“"(])'), () => '- ') },
    { id: 'slash', auto: true, no: 9, name: 'الشرطة المائلة', why: 'تلتصق الشرطة المائلة بالكلمة الأولى، وتُفصل بمسافة عن الثانية.',
      find: simple(re('(?<=[{L}][{H}]*)[ \\u00A0]*/[ \\u00A0]*(?=[{L}])'), () => '/ ') },
    { id: 'sp-double', auto: true, no: 7, name: 'مسافات زائدة', why: 'مسافة واحدة بين الكلمات.',
      // in a keywords line the dash rule rewrites the whole « - » (لغة _  القرآن): two edits side by side would glue the dash to the next word,
      // so only there are the spaces next to a dash left to it
      find: text => {
        // spaces between «ص» and the page number all go (rule page): «ص  2606» ← «ص2606», not «ص 2606» (المقال الرابع، 17/12/2026)
        const out = simple(/(?<=\S)[ \u00A0]{2,}(?=\S)/g, () => ' ')(text).filter(e => !(re('(?<![{LH}(])صص?[.:]?$').test(text.slice(0, e.start)) && re('^[.:]?[ \u00A0]*[{D}]').test(text.slice(e.end))));
        if (!out.length || !RULES.find(r => r.id === 'dash-list').find(text).length) return out;
        return out.filter(e => !/[-\u2013\u2014_]/.test((text[e.start - 1] || '') + (text[e.end] || '')));
      } },
    // قرار بشار (16/11/2026، المقال الثاني): مدّة زائدة في آخر الكلمة قبل علامة الترقيم (فقطـ، ← فقط،)؛ وتبقى (هـ) و(الـ، بـ، فـ) قبل الأجنبي
    { id: 'tatweel-end', auto: true, no: 7, name: 'مدّة زائدة قبل علامة الترقيم', why: 'لا تُكتب المدّة (ـ) في آخر الكلمة قبل علامة الترقيم: فقطـ، ← فقط،',
      // the tatweel before a space is usually a dash typed with the wrong key (الآخرـ إن وجد فضل لأحدهما على الآخرـ): left alone
      find: simple(/(?<=(?<![\u0621-\u063F\u0641-\u064A])[\u0621-\u063F\u0641-\u064A]{3,}[\u064B-\u0652]*)\u0640+(?=[،؛:.!؟)])/g, () => '') },
    // قرار بشار (16/11/2026): نقاط الحذف ثلاث، تلتصق بالكلمة قبلها وتُفصل بمسافة عمّا بعدها: تقهقر... وجرأة
    { id: 'ellipsis', auto: true, no: 7, name: 'نقاط الحذف', why: 'نقاط الحذف ثلاث، تلتصق بالكلمة التي قبلها وتُفصل بمسافة عن الكلمة التي بعدها: أنا أفكر... إذن أنا موجود.',
      find: text => [...simple(re('(?<=[{L}][{H}]*)[ \\u00A0]*(?<!\\.)\\.{2,3}(?!\\.)[ \\u00A0]*(?=[{L}])'), () => '... ')(text),
        // قرار بشار (16/11/2026، المقال الثاني): علامة الحذف بين قوسين ثلاث نقاط: (....) ← (...)
        ...simple(/(?<=\()[ \u00A0]*(?:\.{2}|\.{4,})[ \u00A0]*(?=\))/g, () => '...')(text)] },
    // قرار بشار (16/11/2026): واو العطف تلتصق بما بعدها: «و تراكم» ← «وتراكم»، «و (فينيليوس)» ← «و(فينيليوس)»؛
    //  ولا تُمسّ الواو في أول الفقرة (حرف ترقيم: و- ...) ولا الواو قبل حرف واحد (أ و ب)
    { id: 'waw-space', auto: true, no: 1, label: 'الإملاء', name: 'واو العطف منفصلة', why: 'واو العطف تلتصق بالكلمة التي بعدها: وتراكم، وكبار.',
      find: text => {
        const out = [];
        for (const m of text.matchAll(/و[ \u00A0]+/g)) {
          const i = m.index, j = i + m[0].length;
          if (!text.slice(0, i).trim() || !/[ \u00A0(«“"،,]/.test(text[i - 1])) continue;
          if (!re('^[(«“"]?[{L}][{H}]*[{L}]', '').test(text.slice(j))) continue;
          out.push({ start: i + 1, end: j, repl: '' });
        }
        return out;
      } },
    { id: 'dot-out', auto: true, no: 14, name: 'النقطة خارج القوس', why: 'توضع النقطة بعد القوس أو علامة التنصيص الختامية، لا قبلها.',
      find: (text, ctx) => {
        const out = [];
        const closers = new Set(ctx.straightPairs.map(p => p[1]));
        for (let i = 0; i < text.length - 1; i++) {
          if (text[i] !== '.' || text[i - 1] === '.') continue;
          const c = text[i + 1];
          // English citation style keeps ." inside: the nearest letter before the dot is Latin (… 1990–1996.” or (2012).”)
          const lastLetter = (text.slice(Math.max(0, i - 60), i).match(/[A-Za-z\u0621-\u063F\u0641-\u064A](?=[^A-Za-z\u0621-\u063F\u0641-\u064A]*$)/) || [''])[0];
          if (/[A-Za-z]/.test(lastLetter)) continue;
          // a straight quote that ends the paragraph closes a quotation even when an inner quote upsets the pairing
          const lastQuote = c === '"' && new RegExp('^"' + FN + '*[ \\u00A0]*$').test(text.slice(i + 1));
          if (c === ')' || c === '»' || c === '”' || (c === '"' && (closers.has(i + 1) || lastQuote))) {
            // قرار بشار (16/11/2026، المقال الثاني): رقم الهامش بعد العلامة يسبق النقطة: عليها."¹ ← عليها"¹.
            let k = i + 2; while (text[k] === FN) k++;
            // each move is its own group, so one move that touches a verse does not cancel the others in the paragraph
            out.push({ group: [{ start: i, end: i + 1, repl: '' }, { start: k, end: k, repl: re('[{L}]').test(text[k] || '') ? '. ' : '.' }] });
          }
        }
        return out;
      } },
    { id: 'aw-quote', auto: true, no: 18, name: 'عبارة "أو (...)"', why: 'لا تُوضع علامات التنصيص حول عبارة مثل أو (متحدة).',
      find: simple(/"(أو \([^)"]{1,60}\))"/g, m => m[1]) },
    { id: 'year-paren', auto: true, noQuote: true, no: 19, name: 'العام بين قوسين', why: 'لا توضع أرقام الأعوام بين قوسين إلا مع التاريخين الميلادي والهجري أو المدة.',
      find: (text, ctx) => simple(re('(?<=(?:عام|سنة)\\s)\\(([{D}]{3,4}\\s?[مه]?)\\)'), m => m[1] + (needM(m[1], ctx) ? 'م' : ''))(text) },
    // أجوبة الإدارة (17/12/2026): تُكتب (م) بعد السنة الميلادية: عام 1990م، وفي المدة حرف واحد في آخرها: 1990-1995م.
    //  يضيفها المحرك في المتن فقط، بعد (عام/سنة) ولسنة من 1500 فما بعد (فلا تلتبس بالهجرية)؛ ولا يضيفها في الهوامش
    //  (سنة النشر) ولا داخل الاقتباسات. وما سوى ذلك متروك للذكاء الاصطناعي
    { id: 'year-m', auto: true, noQuote: true, no: 19, name: 'حرف (م) بعد السنة الميلادية', why: 'قرار الإدارة: تُكتب (م) بعد السنة الميلادية ملتصقة بها: عام 1990م، وفي المدة مرة واحدة في آخرها: 1990-1995م. ولا تُكتب في سنة النشر في الهوامش.',
      find: (text, ctx) => ctx && ctx.inNotes ? [] : simple(re('(?<=(?:^|[^{LH}])[وف]?[بل]?(?:ال)?(?:عام|سنة|عامي|سنتي)[ \\u00A0]+)([{D}]{4})((?:[ \\u00A0]?[-–][ \\u00A0]?[{D}]{4})?)(?![{D}])(?![ \\u00A0]*(?:م|هـ|ه|ق\\.?[ \\u00A0]?م)(?![{LH}]))'),
        m => needM(m[1], ctx) ? m[1] + m[2] + 'م' : null)(text) },
    { id: 'year-mark', auto: true, noQuote: true, no: 19, name: 'حرف (م) و(هـ) بعد السنة', why: 'يلتصق حرف (م) أو (هـ) برقم السنة دون مسافة: 435م، 1427هـ.',
      find: simple(re('(?<![{D}])([{D}]{3,4})[ \\u00A0]+(?=(?:م|هـ|ه)(?![{LH}]))'), m => m[1]) },
    { id: 'ma-la', auto: true, no: 22, name: 'فصل (ما) و(لا)', word: true, why: 'تُكتب (ما زال، ما دام، لا بد، لا زال، لا سيما) مفصولة.',
      find: text => [
        ...simple(re('(?<![{LH}])([وف]?)ما(زال|زالت|زلت|زالوا|زلنا|زالا|دام|دامت|داموا)(?![{L}])'), m => m[1] + 'ما ' + m[2])(text),
        ...simple(re('(?<![{LH}])([وف]?)لا(بد|زال|زالت|سيما)(?![{L}])'), m => m[1] + 'لا ' + m[2])(text),
        // قرار بشار (16/11/2026، المقال الثاني): فماهي ← فما هي، ماقبل ← ما قبل (ولا تُمسّ «ماهية»)
        ...simple(re('(?<![{LH}])([وف]?)ما(هي|هو|قبل|بعد)(?![{LH}])'), m => m[1] + 'ما ' + m[2])(text)
      ] },
    // أجوبة الإدارة (17/12/2026): (فيما) تُكتب موصولة
    { id: 'fima', auto: true, no: 22, name: '(فيما) موصولة', word: true, why: 'قرار الإدارة: تُكتب (فيما) موصولة: فيما يتعلق، فيما بعد.',
      find: simple(re('(?<![{LH}])([وف]?)في[ \u00A0]+ما(?![{LH}])'), m => m[1] + 'فيما') },
    { id: 'ma-shadda', auto: true, no: 26, name: '(ما) بعد النكرة', word: true, why: 'تُكتب (ما) بعد النكرة دون شدة: شخصاً ما.',
      // a vocalised «مَّا» belongs to a quoted verse or fully vocalised text (وَآبَاؤُكُم مَّا أَنزَلَ): left alone
      find: simple(re('(?<=\\s)م\\u0651ا(?![{LH}])'), () => 'ما') },
    { id: 'sun-shadda', auto: true, no: 5, name: 'شدة الحرف الشمسي', word: true, why: 'لا توضع الشدة على الحرف الشمسي بعد (أل) التعريف.',
      find: text => {
        const out = [];
        const rx = re('(?<![{LH}])(?:[وف]?[بكل]?ال|[وف]?لل)([تثدذرزسشصضطظلن])([{H}]*)', 'g');
        let m;
        while ((m = rx.exec(text))) {
          if (m[1] === 'ل' && /^[\u064B-\u065F]*ه/.test(text.slice(m.index + m[0].length - m[2].length))) continue; // اللّه
          const k = m[2].indexOf('\u0651');
          if (k < 0) continue;
          // a fully vocalised word (النَّاسِ، السَّمَاوَاتِ in quoted verses and hadith) keeps its shadda; otherwise the short vowel
          //  typed with the shadda goes too (التَّوحيد ← التوحيد)
          const rest = (text.slice(m.index + m[0].length).match(re('^[{LH}]*'))[0].match(/[\u064B-\u0650\u0652]/g) || []).length;
          if (rest + (m[2].length - 1) >= 2) continue;
          const st = m.index + m[0].length - m[2].length;
          out.push({ start: st, end: st + m[2].length, repl: m[2].replace(/[\u064E-\u0652]/g, '') });
        }
        // \u0627\u0644\u0651\u0630\u064A\u060C \u0627\u0644\u0651\u062A\u064A\u060C \u0627\u0644\u0651\u0630\u064A\u0646: the lam of (\u0623\u0644) itself is the doubled sun letter, so the shadda sits right after (\u0627\u0644)
        const rel = re('(?<![{LH}])(?:[\u0648\u0641]?[\u0628\u0643]?\u0627\u0644|[\u0648\u0641]?\u0644)\u0644?([\u064E-\u0650\u0652]?\u0651[\u064E-\u0650\u0652]?)(?=(?:\u0630\u064A|\u062A\u064A|\u0630\u064A\u0646|\u0630\u0627\u0646|\u0630\u064A\u0646|\u062A\u0627\u0646|\u062A\u064A\u0646|\u0644\u0630\u064A\u0646|\u0644\u062A\u064A\u0646|\u0644\u0627\u062A\u064A|\u0644\u0627\u0626\u064A|\u0644\u0648\u0627\u062A\u064A)(?![{LH}]))', 'g');
        while ((m = rel.exec(text))) {
          const st = m.index + m[0].length - m[1].length;
          if (!out.some(e => e.start === st)) out.push({ start: st, end: st + m[1].length, repl: '' });
        }
        return out;
      } },
    { id: 'nisba-shadda', auto: true, no: 5, name: 'شدة ياء النسبة', word: true, why: 'لا توضع الشدة على ياء النسبة: عراقي، مصري، إسلامي.',
      find: text => {
        const out = [];
        const rx = re('(?<![{LH}])[{LH}]+(?![{LH}])', 'g');
        let m;
        while ((m = rx.exec(text))) {
          const w = m[0];
          const mm = w.match(/ي([\u064B-\u0650\u0652]*)\u0651([\u064B-\u0650\u0652]*)(ة[\u064B-\u0652]*|ا\u064B?)?$/);
          if (!mm) continue;
          // a fully vocalised word (الطَّبَرِيِّ، وَالذُّرِّيَّةُ، القَطْعيَّة) is left alone; in unvocalised text the short vowel
          //  typed with the shadda goes too (الإسلاميَّة ← الإسلامية) and a tanween stays (أخلاقيًّا ← أخلاقيًا)
          if ((w.slice(0, w.length - mm[0].length).match(/[\u064B-\u0652]/g) || []).length >= 2) continue;
          const bare = w.replace(/[\u064B-\u065F\u0670]/g, '');
          const core = bare.replace(/[ةا]$/, '').replace(/^[وف]?[بكل]?ال/, '').replace(/^[وف]?لل/, '');
          const stem = core.slice(0, -1);
          const short = NISBA_SHORT.has(core) || NISBA_SHORT.has(core.replace(/^[وف]?[بكل]?/, ''));
          if ((stem.length < 3 && !short) || NISBA_EXCEPT.has(core) || NISBA_NOT.has(core.replace(/^[وف]?[بكل]?/, ''))) continue;
          const from = m.index + w.length - mm[0].length + 1, to = from + mm[1].length + 1 + mm[2].length;
          const keep = (mm[1] + mm[2]).replace(/[\u064E-\u0652]/g, '');
          out.push({ start: from, end: to, repl: keep });
        }
        return out;
      } },
    { id: 'tanween', auto: true, no: 6, name: 'موضع تنوين الفتح', word: true, quotes: true, why: 'تنوين الفتح يُكتب على الألف (كتاباً)، وفي المقصورة على الحرف الذي قبلها (معنًى).',
      // a fully vocalised word (قُرْآنًا، مُتَكَلِّمًا in an unbracketed verse or a vocalised quotation) is left as written
      // قرار بشار (17/12/2026، المقال الرابع): يعمل داخل الاقتباسات الطويلة أيضاً (quotes: true)، فنقل التنوين آلي لا يغيّر الكلمة
      find: text => [
        // بعد الألف والهمزة لا تُكتب ألف التنوين: بناءً، انتهاءً، سواءً (لا: بناءا، بناءًا، بناءاً)؛ ويُترك المثنى «جاءا، شاءا»
        ...simple(re('(?<![{LH}])([{L}]+)اء[\u064B]?ا[\u064B]?(?![{LH}])'), m => m[1].replace(/^[وف]/, '').length < 2 ? null : m[1] + 'اء\u064B')(text),
        ...simple(re('\\u064Bا(?![{LH}])'), () => 'ا\u064B')(text).filter(e => {
          if (/اء$/.test(text.slice(0, e.start))) return false;
          const w = text.slice(0, e.start).match(re('[{LH}]*$'))[0];
          return (w.match(/[\u064E-\u0650\u0652]/g) || []).length < 2;
        }),
        ...simple(re('ى\\u064B(?![{LH}])'), () => '\u064Bى')(text),
        // قرار بشار (18/11/2026): «أيضاً» منوّنة دائماً (1,082 مرة من 1,090 في المقالات المدققة): أيضا ← أيضاً، وأيضا ← وأيضاً
        ...simple(re('(?<![{LH}])([وف]?أيضا)(?![{LH}])'), m => m[1] + '\u064B')(text)
      ] },
    // قاعدة «أسماء الأشهر» (21) حُذفت: قرار الإدارة (21/12/2026) أن تبقى الأشهر كما كتبها المؤلف
    { id: 'tatweel', auto: true, no: 24, name: 'الـ والباء والفاء مع الأجنبي والأقواس', why: 'تُكتب (الـ) و(بـ) و(فـ) بالمدّة للدلالة على الاتصال.',
      find: text => [
        ...simple(re('(?<![{LH}])(ال|وال|فال|بال|ب|ف|ك|ل)(?:ـ?[ \\u00A0]+|ـ(?![ \\u00A0])|(?=[A-Za-z]))(?=[A-Za-z])'), m => m[1] + 'ـ ')(text),
        ...simple(re('(?<![{LH}])([فبلك])(?=[(«“])'), m => markedName(m.input, m.index + 1) ? null : m[1] + 'ـ')(text),
        // قرار بشار (25/11/2026، المقال الثامن): الحرف المنفصل بمسافة عن القوس أو علامة التنصيص يلتصق بها بالمدّة،
        //  وكذلك الملتصق بعلامة التنصيص المستقيمة: بـ (الإيمان) ← بـ(الإيمان)، ل "علم الدلالة" ← لـ"علم الدلالة"
        //  أما إذا كان ما بين العلامتين اسم علم في القاموس فتُحذف العلامتان (القاعدة 17) ويلتصق الحرف به: لـ «روسو» ← لروسو
        ...simple(re('(?<![{LH}\u0640])([فبلك])\u0640?[ \u00A0]+(?=[(«“"][{L}])'), m => m[1] + (markedName(m.input, m.index + m[0].length) ? '' : 'ـ'))(text),
        ...simple(re('(?<![{LH}\u0640])([فبلك])(?="[{L}])'), m => markedName(m.input, m.index + m[0].length) ? m[1] : m[1] + 'ـ')(text),
        // قرار بشار (24/11/2026، المقال السابع): المدّة للكلمة الأجنبية والقوس فقط؛ قبل الكلمة العربية يلتصق الحرف بها: لـ توماس ← لتوماس
        ...simple(re('(?<![{LH}\u0640])([وف]?[بلفك])\u0640+[ \\u00A0]+(?=[{L}])'), m => m[1])(text)
      ] },
    // runs after br-flip and tatweel, which already handle a bracket or (الـ/بـ) glued to the foreign word
    // قرار بشار (24/11/2026، المقال السادس): الكلمة العربية لا تلتصق بالكلمة الأجنبية: ماكجيلMcGill ← ماكجيل McGill،
    //  Reidبأن ← Reid بأن. ويُستثنى الحرف الواحد المتصل (وVice) وأداة التعريف وحروف الجر (الـ، بـ، فـ) التي تتبع القاعدة 24
    { id: 'sp-latin', auto: true, no: 7, name: 'مسافة بين العربية والأجنبية', why: 'تُفصل الكلمة العربية بمسافة عن الكلمة الأجنبية الملتصقة بها: جامعة ماكجيل McGill.',
      find: text => {
        const out = [];
        const PREFIX = /^(?:[وف]?[بكل]?(?:ال)?|[وف]?لل)$/;
        for (const m of text.matchAll(re('(?<![{LH}\u0640])[{L}][{LH}\\u0640]*(?=[A-Za-z])')))
          if (!m[0].endsWith('\u0640') && !PREFIX.test(m[0].replace(re('[{H}]'), ''))) out.push({ start: m.index + m[0].length, end: m.index + m[0].length, repl: ' ' });
        for (const m of text.matchAll(re('[A-Za-z](?=[{L}])(?!\u0640)'))) out.push({ start: m.index + 1, end: m.index + 1, repl: ' ' });
        return out;
      } },
    { id: 'page', auto: true, no: 29, name: 'كتابة رقم الصفحة', why: 'يُكتب حرف (ص) ملاصقاً للرقم: ص22.',
      find: simple(re('(?<![{LH}(])صص?(?:[ \\u00A0]*[.:][ \\u00A0]*|[ \\u00A0]+)(?=[{D}])'), () => 'ص') },
    { id: 'abbr', auto: true, no: 29, name: 'الاختصارات في الهوامش', scope: 'notes', why: 'تُكتب الاختصارات ملاصقة للرقم: ط1، ع102، مج2، ج1.',
      // «ط: 1427هـ» is a printing year, not an edition number: left alone
      find: simple(re('(?<![{LH}(])(ط|ع|مج|ج)(?:[ \\u00A0]*[.:][ \\u00A0]*|[ \\u00A0]+)(?=[{D}])(?!(?<=ط[^{D}]*)[{D}]{3})'), m => m[1]) },
    // (ينظر) ← (انظر) في الهوامش نُقلت إلى الذكاء الاصطناعي (قرار بشار، 25/11/2026): المحرك لا يميّز الإحالة من الجملة العادية (التي يُنظر إليها).
    { id: 'fn-space', auto: true, no: 29, name: 'موضع رقم الهامش', why: 'يلتصق رقم الهامش بالكلمة التي قبله دون مسافة، ويأتي قبل النقطة.',
      find: text => {
        // «الخاصة ¹أو»: the space goes from before the mark to after it, so the next word is not glued to it
        const out = [];
        for (const m of text.matchAll(new RegExp('[ \\u00A0]+(?=' + FN + ')', 'g'))) {
          let k = m.index + m[0].length; while (text[k] === FN) k++;
          const del = { start: m.index, end: m.index + m[0].length, repl: '' };
          out.push(/[\p{L}\p{N}]/u.test(text[k] || '') ? { group: [del, { start: k, end: k, repl: ' ' }] } : del);
        }
        const rx = new RegExp('\\.(' + FN + '+)', 'g');
        let m;
        while ((m = rx.exec(text))) out.push({ group: [{ start: m.index, end: m.index + 1, repl: '' }, { start: m.index + m[0].length, end: m.index + m[0].length, repl: '.' }] });
        return out;
      } },
    { id: 'ya-dots', auto: true, no: 0, label: 'الياء المنقوطة', name: 'الياء في آخر الكلمة', word: true, why: 'تُكتب الياء منقوطة في: في، التي، الذي، هي، اللتي، اللذي. ولا يصحّح المحرك غيرها، لأنّ كلمات كثيرة آخرها ألف مقصورة فعلاً (البشرى، الذكرى).',
      find: (text, ctx) => {
        const out = [];
        const rx = re('(?<![{LH}])([وفبلك]?)([{L}]+ى)(?![{LH}])', 'g');
        let m;
        while ((m = rx.exec(text))) {
          const w = m[2], s = m.index + m[1].length;
          // قرار بشار (8/12/2026): لا تخمين في آخر الكلمة (أخطأ في «البشرى ← البشري»)، فلا تُصحَّح إلا الكلمات الست المضمونة
          const fix = YA_FIXED.get(w);
          if (fix) out.push({ start: s, end: s + w.length, repl: fix });
        }
        out.push(...simple(re('(?<![{LH}])([وف]?)(' + [...YA_REV.keys()].join('|') + ')(?![{LH}])', 'g'), m => m[1] + YA_REV.get(m[2]))(text));
        return out;
      } },
    { id: 'hamza-wasl', auto: true, no: 4, name: 'همزة الوصل في أول المصدر', word: true, why: 'مصادر الأفعال الخماسية والسداسية وأفعالها الماضية تبدأ بهمزة وصل لا تُكتب: الاتجاه، احتواء، انطواء، ادعى.',
      find: simple(re('(?<![{LH}])((?:[وف]?[بلك]?ال|[وف]?لل|[وفبلك])?)إ(' + WASL_STEMS.map(w => w.slice(1)).join('|') + ')(?=[{LH}]*(?![{LH}]))', 'g'),
        m => m[1] + 'ا' + m[2]) },
    { id: 'inna', auto: true, no: 0, label: 'قاعدة نحوية', name: 'كسر همزة (إنّ) بعد القول وحيث وإذ', word: true, why: 'تُكسر همزة (إنّ) بعد القول ومشتقاته، وبعد (حيث) و(إذ): حيث إنّ، إذ إنّ، يمكن القول إنّ.',
      find: simple(re('(?<![{LH}])((?:حيث|إذ|القول|يقال|قيل|قال|قالت|قالوا|يقول|تقول|نقول|أقول|يقولون)[ \u00A0]+)أن(?:\u0651)?(ه|ها|هم|هما|هن|نا|ني|ك|كم)?(?![{LH}])'),
        m => m[1] + 'إنّ' + (m[2] || '')) },
    { id: 'shadda-sure', auto: true, no: 4, name: 'الشدة المؤكدة في الأدوات', word: true, quotes: true, why: 'توضع الشدة حيث لا تكون الأداة إلا مشددة: أنّه، إنّها، إلّا، إنّما، كلّ، عمّا، إمّا، ثمّ.',
      find: text => [...shaddaCommon(text, true),
        // قرار بشار (16/11/2026، المقال الثاني): الشدة على الألف تنتقل إلى اللام: إلاّ ← إلّا
        ...simple(re('(?<![{LH}])([وف]?)إلا\u0651(?![{LH}])'), m => m[1] + 'إل\u0651ا')(text)] },
    { id: 'shadda-common', auto: true, no: 4, name: 'الشدة في أنّ وإنّ قبل الكلمة', word: true, quotes: true, why: 'توضع الشدة في أنّ وإنّ وكأنّ وأمّا حين تكون مشددة: أنّ الإنسان، إنّ هذا. وقد تكون أنْ وإنْ خفيفتين، فيُراجَع كل موضع.',
      find: text => shaddaCommon(text, false) },
    // قرار الإدارة (أجوبة ملف المتطلبات، 17/12/2026) وبشار (21/12/2026): هذه الكلمات تُكتب بلا شدة، فتُحذف شدتها
    //  حيث وردت ولو كتبها المؤلف أو كانت داخل اقتباس؛ ولا تُمسّ الآيات (محمية في كل القواعد). وتبقى الشدة في أنّ، إنّ، إلّا، كلّ، ثمّ، عمّا، أمّا، تمّ
    { id: 'shadda-off', auto: true, no: 4, name: 'كلمات تُكتب بلا شدة', word: true, quotes: true, why: 'قرار الإدارة: تُكتب هذه الكلمات بلا شدة: حتى، لكن ولكنه، مما، ربما، لا سيما، لا بد، يؤكد، يتطلب، يتضح، تركز، تتغير، يتم، خاصة، العام، العامة، مهمة، أهم، أهمية، قوة، الحق، أول، أولاً، مؤسسة.',
      find: text => {
        const out = [];
        const PRON = '(?:ه|ها|هم|هما|هن|نا|ك|كم|كما|ني)';
        const NOUN = new RegExp('^(?:[وف]?(?:[بكل]?ال|لل|[بكل])?)(?:حتى|مما|ربما|سيما|لابد|لكن' + PRON + '?|' +
          '(?:خاص|عام|مهم|قو|مؤسس|أهمي)(?:ة|ات|ت' + PRON + ')|عام|أهم|حق' + PRON + '?|أول|أولا)$');
        const VERB = /^(?:[وف]?[لس]?)(?:[يتنأ](?:ؤكد|تطلب|تضح|ركز|تركز|تغير)|[يت]تم)(?:ون|ان|ين|وا|ن|ه|ها|هم|هما|نا|ك|كم)?$/;
        const rx = re('(?<![{LH}])[{LH}]+(?![{LH}])', 'g');
        let m;
        while ((m = rx.exec(text))) {
          const w = m[0];
          if (!w.includes('\u0651')) continue;
          const plain = w.replace(/[\u064B-\u065F\u0670\u0640]/g, '');
          const ok = NOUN.test(plain) || VERB.test(plain) ||
            (plain.replace(/^[وف]/, '') === 'بد' && /(?:^|[^\u0621-\u064A])[وف]?لا[ \u00A0]+$/.test(text.slice(Math.max(0, m.index - 8), m.index)));
          if (!ok) continue;
          // the shadda goes with the short vowel on it (حتَّى ← حتى); a tanween stays (أوّلاً ← أولاً)
          for (let i = 0; i < w.length; i++) {
            if (w[i] !== '\u0651') continue;
            let a = i, b = i + 1;
            if (/[\u064E-\u0650]/.test(w[b] || '')) b++;
            else if (a > 0 && /[\u064E-\u0650]/.test(w[a - 1])) a--;
            out.push({ start: m.index + a, end: m.index + b, repl: '' });
            i = b - 1;
          }
        }
        return out;
      } },
    { id: 'quote-type', auto: true, no: 13, name: 'الأقواس أو علامات التنصيص', why: 'الكلمة المفردة والعبارة القصيرة (حتى أربع كلمات) توضعان بين قوسين ( )، والاقتباس والعبارة الطويلة بين علامتي التنصيص " " (القاعدتان 10 و13).',
      find: (text, ctx) => {
        const out = [];
        const pairs = ctx.straightPairs.filter(p => !gluedQuote(text, p[0], p[1]) && !(QL.test(text[p[1] + 1] || '') && nextCloses(text, p[1]))).map(p => [...p, '"']);
        curlyAll(text).forEach(([a, b]) => pairs.push([a, b, '“']));
        for (const [o, c] of [['«', '»']]) {
          const st = [];
          for (let i = 0; i < text.length; i++) { if (text[i] === o) st.push(i); else if (text[i] === c && st.length) pairs.push([st.pop(), i, o]); }
        }
        // قرار بشار (25/11/2026، المقال الثامن): علامة مبرومة في أولها ومستقيمة في آخرها زوج واحد: “السياق التداولي" ← (السياق التداولي)،
        //  وعلامتا التنصيص المفردتان حول كلمة أو عبارة قصيرة: 'التقوى' ← (التقوى)
        const usedS = new Set(ctx.straightPairs.flat()), usedC = new Set(curlyAll(text).flat());
        for (const m of text.matchAll(re('[“”](?=[{L}])[^"“”«»\\n]{1,80}?[{LH}]"(?![{L}])', 'g'))) {
          const a = m.index, b = a + m[0].length - 1;
          if (!usedC.has(a) && !usedS.has(b)) pairs.push([a, b, '“']);
        }
        for (const m of text.matchAll(re("(?<![{LH}A-Za-z'])'(?=[{L}])[^'\"\\n]{1,60}?[{LH}]'(?![{LH}A-Za-z'])", 'g')))
          if (m[0].slice(1, -1).trim().split(/\s+/).length <= 4) pairs.push([m.index, m.index + m[0].length - 1, "'"]);
        for (const [a, b, kind] of pairs) {
          const inner = text.slice(a + 1, b).trim();
          // «People of the Cave» in an English paragraph (the abstract), or an English quotation of five words or more: the centre
          //  writes " " there (decision of 18/11/2026). French keeps its « » (« Les religions arabes », coll. « Folio »), and so do
          //  titles in the footnotes («Vertu», op. cit) and a short foreign term inside Arabic text («World culture»), as the proofreaders kept them
          if (kind === '«' && !re('[{L}]').test(inner) && /[A-Za-z]/.test(inner) && !FRENCH.test(inner) && !ctx.inNotes && !REFERENCE.test(text) && (latinPara(text) || inner.split(/\s+/).length >= 5) && (text.match(FRENCH_G) || []).length < 2) { out.push({ group: [{ start: a, end: a + 1, repl: '"' }, { start: b, end: b + 1, repl: '"' }] }); continue; }
          if (!re('[{L}]').test(inner) || /[A-Za-z]{3,}/.test(inner.replace(re('[{LH}\\s]', 'g'), '').slice(0, 1) + inner.slice(0, 3))) continue;
          if (inner.includes(FN) || inner.includes(OB) || /^[(«]/.test(inner) || isName(inner)) continue;
          // أجوبة الإدارة (17/12/2026، القاعدة 13 معدّلة): الاقتباس الذي ينتهي برقم هامش يبقى بين علامتي التنصيص ولو قصر
          if (/^[ \u00A0]?[.،؛:]?[ \u00A0]?\uE001/.test(text.slice(b + 1, b + 5))) continue;
          // a quoted saying stays a quotation even when short: «قالا: "نزل القرآن بكل لسان"»، «بأنّ "القرآن يفسر بعضه بعضا"»
          const pre = text.slice(Math.max(0, a - 30), a).replace(/[\u064B-\u0650\u0652]/g, '');
          if (kind === '"' && (SAYING.test(pre) || (THAT.test(pre) && inner.split(/\s+/).length >= 3))) continue;
          // نقاط الحذف تفصل بين كلمتين: «أنا أفكر...إذن أنا موجود» خمس كلمات
          const words = inner.replace(/(?<=\S)[.…]+(?=\S)/g, ' ').split(/\s+/).length;
          const [op, cl] = words <= 4 ? ['(', ')'] : ['"', '"'];
          if ((kind === '"' || kind === "'") && op === '"') continue;
          out.push({ group: [{ start: a, end: a + 1, repl: op }, { start: b, end: b + 1, repl: cl }] });
        }
        return out;
      } },
    { id: 'name-marks', auto: true, no: 17, dict: true, name: 'لا أقواس حول الأعلام', why: 'لا يوضع اسم العلم أو المكان بين قوسين ولا بين علامتي التنصيص، وإن وُجدت في الأصل تُزال (القاعدة 17). يشمل الأعلام المسجّلة في القاموس فقط.',
      find: (text, ctx) => {
        const out = [];
        const pairs = ctx.straightPairs.map(p => [p[0], p[1]]);
        curlyAll(text).forEach(([a, b]) => pairs.push([a, b]));
        for (const [o, c] of [['(', ')'], ['«', '»']]) {
          const st = [];
          for (let i = 0; i < text.length; i++) { if (text[i] === o) st.push(i); else if (text[i] === c && st.length) pairs.push([st.pop(), i]); }
        }
        for (const [a, b] of pairs) {
          if (!isName(text.slice(a + 1, b))) continue;
          // لـ(هيوم) → لهيوم: the tatweel only joined the letter to the bracket (rule 24)
          const tat = a > 1 && text[a - 1] === '\u0640' && re('[{L}]').test(text[a - 2]);
          // a space that would be left at the start or end inside the marks goes with them
          let s0 = a + 1; while (text[s0] === ' ') s0++;
          let e0 = b; while (e0 > s0 && text[e0 - 1] === ' ') e0--;
          // a mark glued to a whole word keeps the words apart: «الوطن(سورية)» ← «الوطن سورية»، «كانط"مفهوماً» ← «كانط مفهوماً»;
          //  a one-letter prefix joins the name: «و«هوبز»» ← «وهوبز»
          const L1 = re('[{LH}]'), prefix = /[وفبلك]/.test(text[a - 1] || '') && !L1.test(text[a - 2] || '');
          const gapL = !tat && !prefix && L1.test(text[a - 1] || '') ? ' ' : '';
          const gapR = L1.test(text[b + 1] || '') ? ' ' : '';
          out.push({ group: [{ start: tat ? a - 1 : a, end: s0, repl: gapL }, { start: e0, end: b + 1, repl: gapR }] });
        }
        return out;
      } },
    { id: 'names', auto: true, no: 20, dict: true, name: 'الأعلام بصيغتها المعتمدة', word: true, why: 'يُكتب العلم بصيغة واحدة ثابتة، هي المعتمدة في قاموس المركز.',
      find: text => {
        const out = [];
        for (const [bad, good] of NAMES) out.push(...simple(re('(?<![{LH}])([وف]?[بلك]?)' + fuzzy(bad) + '(?![{LH}])'), m => m[1] + good)(text));
        return out;
      } },
    { id: 'words', auto: true, no: 0, dict: true, label: 'القاموس', name: 'الكلمات المعتمدة في المركز', word: true, why: 'قائمة طرق كتابة بعض الكلمات في إصدارات المركز.',
      find: text => {
        const out = [];
        for (const [bad, good] of WORDS) out.push(...simple(re('(?<![{LH}])([وفبكل]?(?:ال)?)' + bad), m => m[1] + good)(text));
        out.push(...simple(re('(?<![{LH}])([وفبكل]?(?:ال)?)رئيسي(ة?)(?![{LH}])'), m => m[1] + 'رئيس' + m[2])(text));
        // أجوبة الإدارة (17/12/2026): الرحمان ← الرحمن (الكلمة وحدها، فلا تُمسّ «الرحمانية»)
        out.push(...simple(re('(?<![{LH}])([وفبكل]?(?:ال)?)رحمان(?![{LH}])'), m => m[1] + 'رحمن')(text));
        // قرار بشار (24/11/2026): مائة ← مئة، ومعها المثنى والمركّب: مائتان ← مئتان، خمسمائة ← خمسمئة، بالمائة ← بالمئة
        out.push(...simple(re('(?<![{LH}])((?:[وف]?(?:[بك]?ال|لل|[بكل])?)(?:ثلاث|أربع|خمس|ست|سبع|ثمان|ثماني|تسع)?)مائ(ة|تا|تان|تين|تي)(?![{LH}])'), m => m[1] + 'مئ' + m[2])(text));
        out.push(...simple(re('ق\\.م\\.(?=\\s+[{L}])'), () => 'ق.م')(text));
        return out;
      } }
  ];

  const CAT = { punct: ['quote-curly', 'sp-latin', 'sp-before', 'sp-after', 'br-flip', 'br-inner', 'dash-list', 'dash-start', 'dot-extra', 'dash-tatweel', 'dash-pair', 'dash-num', 'dash-short', 'dash-head', 'slash', 'sp-double', 'semicolon', 'dot-out', 'aw-quote', 'fn-space', 'ellipsis', 'comma-double', 'tatweel-end'],
    spell: ['hamza-wasl', 'waw-space', 'sun-shadda', 'nisba-shadda', 'tanween', 'ma-la', 'ma-shadda', 'tatweel', 'words', 'ya-dots', 'inna', 'shadda-sure', 'shadda-common'],
    conv: ['year-paren', 'year-mark', 'title-d', 'page', 'abbr', 'ibid', 'quote-type', 'title-ad', 'name-marks', 'names'] };
  for (const [c, ids] of Object.entries(CAT)) ids.forEach(id => { const r = RULES.find(x => x.id === id); if (r) r.cat = c; });

  // ---------------------------------------------------------------- helpers
  const kids = n => { const a = []; for (let c = n.firstChild; c; c = c.nextSibling) if (c.nodeType === 1) a.push(c); return a; };
  const isW = (n, name) => n.namespaceURI === W && n.localName === name;
  const ZERO_WIDTH = new Set(['pPr', 'bookmarkStart', 'bookmarkEnd', 'proofErr', 'commentRangeStart', 'commentRangeEnd', 'permStart', 'permEnd']);

  function classifyRun(r) {
    let text = '', ok = true, note = false;
    for (const c of kids(r)) {
      if (c.namespaceURI !== W) { ok = false; continue; }
      if (c.localName === 'rPr' || c.localName === 'lastRenderedPageBreak') continue;
      if (c.localName === 't') { text += c.textContent; continue; }
      if (c.localName === 'footnoteReference' || c.localName === 'endnoteReference') note = true;
      ok = false;
    }
    if (ok) return { kind: 'text', text };
    return { kind: 'opaque', text: note ? FN : OB };
  }

  function minimalEdit(text, e) {
    const a = text.slice(e.start, e.end), b = e.repl;
    let p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++;
    let s = 0; while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
    return { start: e.start + p, end: e.end - s, repl: b.slice(p, b.length - s) };
  }

  function pairRanges(text) {
    const straight = [];
    let open = -1;
    const unbalanced = [];
    // where each unpaired mark stands: kind open (never closed), close (never opened) or lone (curly, side unknown)
    const lone = [];
    // with an odd number of marks, a mark shaped like a closing one (a word before it, a colon or comma after it) that would open a
    //  pair as the paragraph's first mark is the stray one: ـ توشيهيكو إيزوتسو": ولد … بجامعة "كيو" (otherwise every later pair is read inside out)
    const odd = (text.match(/"/g) || []).length % 2 === 1;
    let stray = -1;
    for (let i = 0; i < text.length; i++) if (text[i] === '"') {
      if (open < 0 && odd && stray < 0 && !straight.length && !/[“”«]/.test(text.slice(0, i)) && QL.test(text[i - 1] || '') && /[:،,.؛)]/.test(text[i + 1] || '')) { stray = i; unbalanced.push('"'); lone.push({ i, mark: '"', kind: 'close' }); continue; }
      if (open < 0) open = i; else { straight.push([open, i]); open = -1; }
    }
    const ranges = straight.map(p => [p[0], p[1]]);
    // the last mark left open is only a guess at which one is wrong (any earlier mark may be the stray one): sure false
    if (open >= 0) { unbalanced.push('"'); lone.push({ i: open, mark: '"', kind: 'open', sure: false }); }
    // curly marks pair by the side they stick to, since authors type them either way round (see curlyAll)
    const cp = curlyAll(text), inCp = new Set(cp.flat());
    cp.forEach(p => ranges.push(p));
    for (let i = 0; i < text.length; i++) if ((text[i] === '“' || text[i] === '”') && !inCp.has(i)) { unbalanced.push(text[i]); lone.push({ i, mark: text[i], kind: 'lone' }); }
    const pairs = [['«', '»'], ['(', ')'], ['[', ']']];
    const quran = [];
    const brackets = [];
    for (const [o, c] of pairs) {
      const st = [];
      for (let i = 0; i < text.length; i++) {
        if (text[i] === o) st.push(i);
        else if (text[i] === c) { if (st.length) { const a = st.pop(); if (o !== '(' && o !== '[') ranges.push([a, i]); else brackets.push([a, i]); } else { unbalanced.push(c); lone.push({ i, mark: c, kind: 'close' }); } }
      }
      if (st.length) { unbalanced.push(o); st.forEach(i => lone.push({ i, mark: o, kind: 'open' })); }
    }
    // Quran ornate brackets: either orientation, paired in order
    let q = -1;
    for (let i = 0; i < text.length; i++) if (text[i] === '\uFD3F' || text[i] === '\uFD3E') { if (q < 0) q = i; else { quran.push([q, i]); q = -1; } }
    if (q >= 0) { unbalanced.push('﴿'); lone.push({ i: q, mark: text[q], kind: 'open' }); }
    // Verses written before the ornate brackets were used: {…} and ((…)) hold Quran text, and so does a quotation
    // that follows «تعالى» (or «عزّ وجلّ»...) or is followed by a sura citation such as (البقرة: 5) or [النساء: 95].
    const AR = /[ء-ي]/;
    const brace = [], braced = [];
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '{') brace.push(i);
      else if (text[i] === '}' && brace.length) { const a = brace.pop(); if (AR.test(text.slice(a, i))) braced.push([a, i]); }
    }
    // in right-to-left Word text the braces are often typed the other way round: }قُلْ مَا كُنتُ بِدْعًا{
    const rbrace = [], rbraced = [];
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '}') rbrace.push(i);
      else if (text[i] === '{' && rbrace.length) { const a = rbrace.pop(); if (AR.test(text.slice(a, i))) rbraced.push([a, i]); }
    }
    // a paragraph can hold both ways round, and then the prose between two verses also looks like a pair:
    //  {…فَانْتَهُوا} (الحشر/7) التي … {مَا أَفَاءَ…}. Of two pairs that share a brace, the verse is the one glued to its braces, then the more vocalised
    const marks = ([a, b]) => { const t = text.slice(a + 1, b), l = (t.match(/[\u0621-\u064A]/g) || []).length; return l ? (t.match(/[\u064B-\u0652]/g) || []).length / l : 0; };
    const shares = (x, y) => x[0] === y[0] || x[0] === y[1] || x[1] === y[0] || x[1] === y[1];
    //  A verse sticks to its braces (}وقومك…للمتقين{), so the pair glued on more sides wins first
    const L1 = /[\u0621-\u064A\u064B-\u0652\u0670\u0671]/;
    const glue = ([a, b]) => (L1.test(text[a + 1] || '') ? 1 : 0) + (L1.test(text[b - 1] || '') ? 1 : 0);
    const better = (x, y) => glue(x) !== glue(y) ? glue(x) > glue(y) : marks(x) > marks(y);
    for (const p of braced) if (!rbraced.some(r => shares(p, r) && better(r, p))) quran.push(p);
    for (const r of rbraced) if (!braced.some(p => shares(p, r) && !better(r, p))) quran.push(r);
    const INTRO_RE = /(تعالى|تعالي|عز ?و ?جل|جل ?و ?علا|سبحانه)\s*[:：]?\s*$/;
    const INTRO = { test: t => INTRO_RE.test(t.replace(/[ً-ْٰ]/g, '')) };
    const CITE = /^\s*[،,]?\s*[\(\[]\s*(سورة\s*)?[ء-يً-ْٰٱ ]{2,30}\s*[0-9٠-٩]*\s*[:،,/-]\s*(الآية|الآيات|آية|الآيتان)?\s*[0-9٠-٩]/;
    // ((…)) is also used for ordinary quotations, so it counts as a verse only when introduced, cited or vocalised
    const vocalised = t => { const l = (t.match(/[\u0621-\u064A]/g) || []).length; return l >= 6 && (t.match(/[\u064B-\u0652]/g) || []).length >= l * 0.4; };
    for (let i = text.indexOf('(('); i >= 0; i = text.indexOf('((', i + 2)) {
      const j = text.indexOf('))', i + 2);
      if (j < 0) break;
      const body = text.slice(i + 2, j);
      if (AR.test(body) && (vocalised(body) || INTRO.test(text.slice(Math.max(0, i - 30), i)) || CITE.test(text.slice(j + 2, j + 52)))) quran.push([i, j + 1]);
      i = j;
    }
    // fully vocalised text in (…), […] or quotes is a verse (or a hadith or verse of poetry) written with its marks,
    // e.g. (الَّذِينَ آمَنُوا وَعَمِلُوا الصَّالِحَاتِ): the marks are the author's, so the engine must not touch them
    const vocalisedPhrase = t => /\S\s+\S/.test(t.trim()) && vocalised(t);
    for (const [a, b] of brackets) {
      const body = text.slice(a + 1, b);
      if (AR.test(body) && (vocalisedPhrase(body) || INTRO.test(text.slice(Math.max(0, a - 30), a)) || CITE.test(text.slice(b + 1, b + 50)))) quran.push([a, b]);
    }
    for (const [a, b] of ranges) {
      if (!AR.test(text.slice(a, b))) continue;
      if (vocalisedPhrase(text.slice(a + 1, b))) { quran.push([a, b]); continue; }
      // Uthmani Quranic marks (ۡ ۖ ۚ ...) appear only in verses copied from a mushaf
      if (INTRO.test(text.slice(Math.max(0, a - 30), a)) || CITE.test(text.slice(b + 1, b + 50)) || /[\u06D6-\u06ED]/.test(text.slice(a, b))) quran.push([a, b]);
    }
    // a stray straight quote earlier in the paragraph shifts the pairing, so also read each verse from its own marks
    for (let i = 0; i < text.length; i++) {
      if (text[i] !== '"') continue;
      if (INTRO.test(text.slice(Math.max(0, i - 30), i))) { const j = text.indexOf('"', i + 1); if (j > i && AR.test(text.slice(i, j))) quran.push([i, j]); }
      if (CITE.test(text.slice(i + 1, i + 50))) { const a = text.lastIndexOf('"', i - 1); if (a >= 0 && i - a < 600 && AR.test(text.slice(a, i))) quran.push([a, i]); }
    }
    const seen = new Set();
    return { straight, quotes: ranges, quran: quran.filter(r => !seen.has(r + '') && seen.add(r + '')).sort((x, y) => x[0] - y[0]), unbalanced, lone: lone.sort((x, y) => x.i - y.i) };
  }

  // an edit that removes all the space between a verse's brackets and the text around it («تعالى: "…"» → «تعالى:"…"»);
  // this happens when a stray straight quote shifts the pairing and the space looks like it sits inside quotes
  const WS = c => c === ' ' || c === '\u00A0';
  const gluesVerse = (text, e, ranges) => e.end > e.start && !e.repl.trim() && ranges.some(([a, b]) => {
    let k = a; while (k > 0 && WS(text[k - 1])) k--;
    let m = b + 1; while (m < text.length && WS(text[m])) m++;
    return (k < a && e.start <= k && e.end >= a) || (m > b + 1 && e.start <= b + 1 && e.end >= m);
  });
  const overlaps = (s, e, ranges) => ranges.some(([a, b]) => (e > s ? s <= b && e - 1 >= a : s > a && s <= b));

  // ---------------------------------------------------------------- paragraph processing
  function readParagraph(p) {
    if (p.getElementsByTagNameNS(W, 'ins').length || p.getElementsByTagNameNS(W, 'del').length ||
        p.getElementsByTagNameNS(W, 'moveFrom').length || p.getElementsByTagNameNS(W, 'moveTo').length) return null;
    const segs = [];
    let text = '';
    for (const c of kids(p)) {
      if (c.namespaceURI === W && ZERO_WIDTH.has(c.localName)) { segs.push({ node: c, kind: 'opaque', start: text.length, text: '' }); continue; }
      const k = isW(c, 'r') ? classifyRun(c) : { kind: 'opaque', text: OB };
      segs.push({ node: c, kind: k.kind, start: text.length, text: k.text });
      text += k.text;
    }
    if (!/[\u0600-\u06FF]/.test(text)) return null;
    return { segs, text };
  }

  // قرار بشار (18/11/2026، المقال الخامس): المركز لا يستعمل علامات التنصيص المبرومة “ ”، بل العادية " ".
  //  يكتبها بعض المؤلفين مقلوبة (”الأغيار“ بيننا)، فيُقرأ اتجاه كل علامة من موضعها لا من شكلها: تفتح إذا التصقت بما بعدها،
  //  وتغلق إذا التصقت بما قبلها. الزوج حول نص عربي يصير " "، ويبقى ما حول نص لاتيني (عناوين المراجع الأجنبية) كما هو.
  function curlyAll(text) {
    const pairs = [];
    const ws = c => !c || /\s/.test(c);
    let open = -1;
    for (let i = 0; i < text.length; i++) {
      if (text[i] !== '“' && text[i] !== '”') continue;
      const prev = text[i - 1], next = text[i + 1];
      // a stray space inside the marks (: ” الحرية، الهرم ”) still lets the side away from it decide
      const after = text.slice(i + 1).trimStart()[0];
      const canOpen = !!after && !/[،,.؛;:!؟?)\]»“”]/.test(after) && (!ws(next) || ws(prev) || /[:(\[«\-–—]/.test(prev));
      const canClose = i > 0 && !/[(\[«“”]/.test(prev) && (!ws(prev) || ws(next) || /[،,.؛;:!؟?)\]»]/.test(next));
      if (open >= 0 && canClose) { pairs.push([open, i]); open = -1; }
      else if (canOpen) open = i;
    }
    return pairs;
  }
  function curlyPairs(text) {
    return curlyAll(text).filter(([a, b]) => {
      const inner = text.slice(a + 1, b);
      const ar = (inner.match(/[\u0621-\u064A]/g) || []).length, lat = (inner.match(/[A-Za-z]/g) || []).length;
      return ar > 0 && lat * 2 <= ar + lat && !inner.includes('"');
    });
  }
  const CURLY_RULE = RULES.find(r => r.id === 'quote-curly');
  // المجلات (قرار بشار، 21/12/2026: يختار المدقق المجلة عند رفع الملف، ولكل مجلة قواعدها). أجوبة الإدارة (17/12/2026):
  //  الأرقام في أخلاق وسميراميس كلها إنجليزية، وفي قرآنيات لم تُحسم بعد فتبقى كما كتبها المؤلف
  const MAGAZINES = {
    akhlaq: { name: 'أخلاق', digits: 'western', prompt: 'الأرقام فيها كلها إنجليزية (1، 2، 3) ويحوّلها المحرك، وكلمة «الألوهية» تبقى كما كتبها المؤلف، والصلوات تُترك كما كتبها.' },
    semiramis: { name: 'سميراميس', digits: 'western', prompt: 'الأرقام فيها كلها إنجليزية (1، 2، 3) ويحوّلها المحرك، وكلمة «الألوهية» تبقى كما كتبها المؤلف، والصلوات تُترك كما كتبها.' },
    // قرار بشار مع المجلة (21/12/2026): الأرقام في قرآنيات هندية (١، ٢، ٣) موحّدة في الملف كله، والصلوات كما كتبها المؤلف
    quraniyyat: { name: 'قرآنيات', digits: 'indic', prompt: 'الأرقام فيها كلها هندية (١، ٢، ٣) ويحوّلها المحرك، إلا داخل نص أجنبي (مرجع إنجليزي) فتبقى إنجليزية. والصلوات تُترك كما كتبها المؤلف.' },
    other: { name: 'مجلة أخرى أو كتاب', prompt: '' },
  };
  const DIGIT_RULES = {
    western: { id: 'digits', no: 0, label: 'المجلة', name: 'الأرقام الإنجليزية', cat: 'mech',
      why: 'قرار الإدارة: تُكتب الأرقام كلها بالأرقام الإنجليزية (1، 2، 3) في مجلتي أخلاق وسميراميس.' },
    indic: { id: 'digits', no: 0, label: 'المجلة', name: 'الأرقام الهندية', cat: 'mech',
      why: 'قرار المجلة: تُكتب الأرقام كلها بالأرقام الهندية (١، ٢، ٣) في مجلة قرآنيات، إلا داخل النص الأجنبي.' },
  };
  const toWestern = t => t.replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0));
  const toIndic = t => t.replace(/[0-9]/g, d => String.fromCharCode(0x0660 + +d)).replace(/[\u06F0-\u06F9]/g, d => String.fromCharCode(d.charCodeAt(0) - 0x06F0 + 0x0660));
  // a number inside foreign text (an English reference: «London: Routledge, 2010») stays Western: the nearest letter
  //  before it is Latin, or there is none and the nearest one after it is Latin
  function latinAt(text, a, b) {
    let i = a - 1; while (i >= 0 && !/[A-Za-z\u0621-\u064A]/.test(text[i])) i--;
    if (i >= 0) return /[A-Za-z]/.test(text[i]);
    let j = b; while (j < text.length && !/[A-Za-z\u0621-\u064A]/.test(text[j])) j++;
    return j < text.length && /[A-Za-z]/.test(text[j]);
  }

  // Find rule groups in one paragraph's text. Each group: { rule, edits:[{start,end,repl,rule}], lo, hi, before, after }
  // قرار بشار (17/12/2026، ملاحظة المدقق على المقال الرابع): هامش يبدأ بـ(مصدر سابق/المرجع السابق) دون مؤلف ولا عنوان قبلها لا يحيل
  //  إلا إلى الهامش الذي قبله مباشرة، فهو (المصدر نفسه): «- المرجع السابق، ص212» ← «- المصدر نفسه، ص212»؛ وإن كانت الصفحة نفسها
  //  التي في الهامش السابق تُحذف: «- المرجع السابق، ص238.» بعد «...، ص238.» ← «- المصدر نفسه.». ويبقى (مصدر سابق) بعد المؤلف أو العنوان
  const pagesOf = t => { const m = t && t.match(re('(?:ص{1,2}[ \\u00A0]*[.:]?[ \\u00A0]*)?([{D}]+(?:[ \\u00A0]*[،,\\-–][ \\u00A0]*[{D}]+)*)[ \\u00A0]*\\.?[ \\u00A0]*$', 'u'));
    return m ? m[1].replace(re('[^{D}]+'), ' ').trim() : null; };
  function ibidSame(text, ctx) {
    const m = text.match(re('^([ \\u00A0\\-–.' + FN + OB + ']*)(مصدر سابق|مرجع سابق|المرجع السابق|المصدر السابق)(?![{L}])', 'u'));
    if (!m) return [];
    const start = m[1].length, end = start + m[2].length, rest = text.slice(end);
    // only a page (or nothing) may follow: «مصدر سابق، ج2، ص5» or a title after it is left alone
    if (!re('^[ \\u00A0]*(?:[،,:][ \\u00A0]*)?(?:ص{1,2}[ \\u00A0]*[.:]?[ \\u00A0]*)?[{D}\\s،,\\-–]*\\.?[ \\u00A0]*$', 'u').test(rest)) return [];
    const here = pagesOf(rest), prev = ctx && ctx.prevNote ? pagesOf(ctx.prevNote) : null;
    if (here && prev && here === prev) {
      let e = text.length; while (e > end && /[ \u00A0]/.test(text[e - 1])) e--;
      return [{ start, end: e, repl: 'المصدر نفسه.' }];
    }
    const sep = rest.match(re('^[ \\u00A0]*[،,:]?[ \\u00A0]*(?=ص|[{D}])', 'u'));
    return [{ start, end: end + (sep ? sep[0].length : 0), repl: 'المصدر نفسه' + (sep ? '، ' : '') }];
  }

  function findGroups(text0, ctx) {
    const curly = curlyPairs(text0);
    let text = text0;
    if (curly.length) { const t = text0.split(''); curly.forEach(([a, b]) => { t[a] = '"'; t[b] = '"'; }); text = t.join(''); }
    const pr = pairRanges(text);
    const warnings = [];
    if (pr.unbalanced.length) warnings.push({ where: ctx.where, kind: 'unbalanced', marks: [...new Set(pr.unbalanced)].join(' '), at: pr.lone, snippet: snippet(text, 0, 0) });
    // spelling rules leave quotations alone, but a short quoted term (up to four words, which rule 13 puts in
    // parentheses) is the author's own wording and gets them
    pr.longQuotes = pr.quotes.filter(([a, b]) => text.slice(a + 1, b).trim().split(/\s+/).length > 4);
    const rctx = { straightPairs: pr.straight, lexicon: ctx.lexicon, inNotes: !!ctx.inNotes, prevNote: ctx.prevNote || null };
    // dictionary exceptions: whole words the engine must leave as written
    const exRanges = [];
    for (const w of EXCEPT) for (const m of text.matchAll(re('(?<![{LH}])[وف]?[بلك]?(?:ال)?' + fuzzy(w) + '(?![{LH}])'))) exRanges.push([m.index, m.index + m[0].length - 1]);
    const accepted = [], groups = [];
    const digitMode = (MAGAZINES[(ctx.opts || {}).magazine] || {}).digits || null;
    const convD = (t, a, b) => digitMode === 'western' ? toWestern(t) : digitMode === 'indic' && !latinAt(text0, a, b) ? toIndic(t) : t;
    const DIGITS_RX = digitMode === 'western' ? /[\u0660-\u0669\u06F0-\u06F9]+/g : /[0-9\u06F0-\u06F9]+/g;
    // a zero-width insertion glued to the edge of another edit inside the same word (e.g. shadda-common adding «ّ» right after
    //  the «أن» that inna already turns into «إنّ») would apply twice: «إنّّها». A letter/haraka insertion touching
    //  another edit on its word side counts as overlapping.
    // (re() always adds the g flag, so build fresh regexes: a cached one keeps lastIndex between test() calls)
    const WO = { test: x => re('^[{LH}\u0640]+$').test(x) }, WC = { test: x => re('[{LH}\u0640]').test(x) };
    const glued = (k, ins, a) => a.end > a.start && WO.test(ins) && ((k === a.end && WC.test(text[k - 1] || '')) || (k === a.start && WC.test(text[k] || '')));
    const busy = (s, e, ins) => accepted.some(a => (e > s ? s < a.end && e > a.start : false) || (e === s && a.start === s && a.end === s) || (e === s && s > a.start && s < a.end) || (e > s && a.end === a.start && a.start > s && a.start < e)
      || (e === s && glued(s, ins, a)) || (e > s && a.end === a.start && glued(a.start, a.repl, { start: s, end: e })));
    for (const rule of RULES) {
      if (rule.scope === 'notes' && !ctx.inNotes) continue;
      if (rule.translatedOff && (ctx.opts || {}).translated) continue;
      if (rule.optional && !ctx.opts[rule.optional]) continue;
      let found;
      try { found = rule.find(text, rctx); } catch (err) { continue; }
      for (const f of found) {
        const group = (f.group || [f]).map(e => minimalEdit(text, e)).filter(e => e.end > e.start || e.repl);
        if (!group.length) continue;
        let ok = true;
        for (const e of group) {
          const del = text.slice(e.start, e.end);
          if (del.includes(OB) || del.includes(FN)) ok = false;
          if (overlaps(e.start, e.end, pr.quran) || gluesVerse(text, e, pr.quran)) ok = false;
          if (exRanges.length && overlaps(e.start, e.end, exRanges)) ok = false;
          if (rule.word && !rule.quotes && overlaps(e.start, e.end, pr.longQuotes)) ok = false;   // shadda-common also works in quotes: proofreaders add it there too
          // قرار بشار (18/11/2026): كتابة السنة لا تُغيَّر داخل الاقتباس الطويل (541 هـ، عام (1996) تبقى كما نُقلت)
          if (rule.noQuote && overlaps(e.start, e.end, pr.longQuotes)) ok = false;
          if (busy(e.start, e.end, e.repl)) ok = false;
        }
        if (!ok) continue;
        if (digitMode) group.forEach(e => { e.repl = convD(e.repl, e.start, e.end); });
        const ruleTag = { id: rule.id, no: rule.no, label: rule.label, name: rule.name, why: rule.why, cat: rule.cat };
        group.forEach(e => accepted.push(Object.assign(e, { rule: ruleTag })));
        push(ruleTag, group);
      }
    }
    // the curly marks that no other edit already rewrote become straight quotes
    const cTag = { id: CURLY_RULE.id, no: CURLY_RULE.no, name: CURLY_RULE.name, why: CURLY_RULE.why, cat: CURLY_RULE.cat };
    for (const pair of curly) {
      const group = pair.filter(p => !accepted.some(a => a.start <= p && a.end > p) && !overlaps(p, p + 1, pr.quran))
        .map(p => ({ start: p, end: p + 1, repl: '"', rule: cTag }));
      if (group.length) push(cTag, group);
    }
    // the digits no other edit already rewrote take the magazine's form (outside verses; Indic not inside foreign text)
    if (digitMode) {
      const R = DIGIT_RULES[digitMode];
      const dTag = { id: R.id, no: R.no, label: R.label, name: R.name, why: R.why, cat: R.cat };
      const group = [];
      for (const m of text.matchAll(DIGITS_RX)) {
        const a = m.index, b = a + m[0].length;
        if (accepted.some(e => e.start < b && e.end > a) || overlaps(a, b, pr.quran)) continue;
        const r = convD(m[0], a, b);
        if (r !== m[0]) group.push({ start: a, end: b, repl: r, rule: dTag });
      }
      if (group.length) push(dTag, group);
    }
    return { groups, warnings, quran: pr.quran };
    function push(ruleTag, group) {
      const lo = Math.min(...group.map(e => e.start)), hi = Math.max(...group.map(e => e.end));
      const after = applyEdits(text0, group);
      groups.push({ rule: ruleTag, edits: group, lo, hi,
        before: snippet(text0, lo, hi), after: snippet(after, lo, hi + group.reduce((n, e) => n + e.repl.length - (e.end - e.start), 0)) });
    }
  }

  function processParagraph(p, ctx) {
    const rp = readParagraph(p);
    if (!rp) return;
    const { groups, warnings } = findGroups(rp.text, ctx);
    if (ctx.inNotes) ctx.prevNote = rp.text;
    ctx.warnings.push(...warnings);
    groups.forEach(g => ctx.changes.push({ where: ctx.where, rule: g.rule, before: g.before, after: g.after }));
    const edits = groups.flatMap(g => g.edits);
    if (edits.length) rebuild(p, rp.segs, rp.text, edits, ctx); else markNeutralRuns(p, rp.segs, rp.text);
  }

  // Character diff (trimmed common prefix/suffix, then LCS on the middle) -> edits on `a`
  function diffEdits(a, b, rule) {
    let p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++;
    let s = 0; while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
    const A = a.slice(p, a.length - s), B = b.slice(p, b.length - s);
    if (!A.length && !B.length) return [];
    if (A.length * B.length > 4e6) return [{ start: p, end: p + A.length, repl: B, rule }];
    const n = A.length, m = B.length, D = new Uint16Array((n + 1) * (m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
      D[i * (m + 1) + j] = A[i] === B[j] ? D[(i + 1) * (m + 1) + j + 1] + 1 : Math.max(D[(i + 1) * (m + 1) + j], D[i * (m + 1) + j + 1]);
    const out = []; let i = 0, j = 0, cur = null;
    const flush = () => { if (cur) { out.push(cur); cur = null; } };
    while (i < n || j < m) {
      if (i < n && j < m && A[i] === B[j]) { flush(); i++; j++; }
      else if (j < m && (i === n || D[i * (m + 1) + j + 1] >= D[(i + 1) * (m + 1) + j])) { if (!cur) cur = { start: p + i, end: p + i, repl: '', rule }; cur.repl += B[j]; j++; }
      else { if (!cur) cur = { start: p + i, end: p + i, repl: '', rule }; cur.end = p + i + 1; i++; }
    }
    flush();
    return out;
  }

  const PARTS = [['word/document.xml', 'المتن', false], ['word/footnotes.xml', 'الهوامش', true], ['word/endnotes.xml', 'الحواشي الختامية', true]];
  // Walk every proofreadable paragraph of a docx in a stable order; fn(p, key, where, inNotes)
  async function walk(zip, xml, fn) {
    const docs = [];
    for (const [path, where, inNotes] of PARTS) {
      const f = zip.file(path);
      if (!f) continue;
      const doc = xml.parse(await f.async('string'));
      docs.push([path, doc]);
      const ps = Array.from(doc.getElementsByTagNameNS(W, 'p'));
      let k = 0;
      for (const p of ps) {
        let anc = p.parentNode, skip = false;
        while (anc && anc.nodeType === 1) { if (isW(anc, 'ins') || isW(anc, 'del') || (anc.getAttributeNS && /separator|continuation/i.test(anc.getAttributeNS(W, 'type') || ''))) skip = true; anc = anc.parentNode; }
        if (skip) continue;
        fn(p, path + '#' + (k++), where, inNotes);
      }
    }
    return docs;
  }

  // Read a docx for the editor: every Arabic paragraph with its rule groups
  async function loadDocx(JSZip, buf, opts, xml) {
    const zip = await JSZip.loadAsync(buf);
    const raw = [];
    await walk(zip, xml, (p, key, where, inNotes) => {
      const rp = readParagraph(p);
      if (rp) raw.push({ key, where, inNotes, text: rp.text });
    });
    const lexicon = buildLexicon(raw.map(r => r.text));
    let prevNote = null;
    raw.forEach(r => { if (r.inNotes) { r.prevNote = prevNote; prevNote = r.text; } });
    const paras = raw.map(r => {
      const g = findGroups(r.text, { opts, where: r.where, inNotes: r.inNotes, lexicon, prevNote: r.prevNote });
      return Object.assign(r, { groups: g.groups, warnings: g.warnings, quran: g.quran });
    });
    return { paras, lexicon };
  }

  // Word counts for the whole document (harakat removed), used by rules that look for the document's own spelling
  function buildLexicon(texts) {
    const lex = new Map();
    for (const t of texts) for (const w of t.replace(/[\u064B-\u065F\u0670\u0640]/g, '').split(/[^\u0621-\u064A]+/)) if (w) lex.set(w, (lex.get(w) || 0) + 1);
    return lex;
  }

  // Write the editor's decisions back: decide(key, text) -> edits on the original text (or null for none)
  async function exportDocx(JSZip, buf, decide, opts, xml) {
    const zip = await JSZip.loadAsync(buf);
    const ctx = { opts, nextId: 880000, date: new Date().toISOString().replace(/\.\d+Z$/, 'Z') };
    // edits that carry a `note` (text) get a Word comment, unless this is the clean copy
    if (!opts.clean && opts.comments !== false) ctx.comments = await commentsPart(zip, xml);
    let changed = 0;
    const docs = await walk(zip, xml, (p, key) => {
      const rp = readParagraph(p);
      if (!rp) return;
      const edits = decide(key, rp.text);
      if (!edits || !edits.length) { markNeutralRuns(p, rp.segs, rp.text); return; }
      let n = p.parentNode;
      while (n && n.nodeType === 1 && !isW(n, 'footnote') && !isW(n, 'endnote')) n = n.parentNode;
      ctx.inNote = n && n.nodeType === 1 ? n.localName + ':' + n.getAttributeNS(W, 'id') : null;
      rebuild(p, rp.segs, rp.text, edits, ctx); changed++;
    });
    if (ctx.comments && ctx.comments.notes.size) {
      const body = docs.find(d => d[0] === 'word/document.xml');
      if (body) for (const ref of [...Array.from(body[1].getElementsByTagNameNS(W, 'footnoteReference')), ...Array.from(body[1].getElementsByTagNameNS(W, 'endnoteReference'))]) {
        const k = ref.localName.replace('Reference', '') + ':' + ref.getAttributeNS(W, 'id');
        const list = ctx.comments.notes.get(k);
        const r = ref.parentNode, p = r && r.parentNode;
        if (!list || !p || !isW(r, 'r')) continue;
        ctx.comments.notes.delete(k);
        const count = new Map(); list.forEach(t => count.set(t, (count.get(t) || 0) + 1));
        const txt = 'تصحيحات في هذا الهامش:\n' + [...count].map(([t, c]) => '• ' + t.replace('\n', ' — ') + (c > 1 ? ' (' + c + ' مرات)' : '')).join('\n');
        const doc = body[1], el = nm => doc.createElementNS(W, 'w:' + nm), id = String(ctx.comments.next++);
        const a = el('commentRangeStart'), b = el('commentRangeEnd'), cr = el('r'), rf = el('commentReference');
        a.setAttributeNS(W, 'w:id', id); b.setAttributeNS(W, 'w:id', id); rf.setAttributeNS(W, 'w:id', id); cr.appendChild(rf);
        p.insertBefore(a, r); p.insertBefore(b, r.nextSibling); p.insertBefore(cr, b.nextSibling);
        ctx.comments.list.push([id, txt]);
      }
    }
    for (const [path, doc] of docs) zip.file(path, xml.serialize(doc));
    if (ctx.comments) await writeComments(zip, xml, ctx.comments, ctx.date);
    if (!opts.clean && changed) await trackRevisions(zip, xml);
    return zip.generateAsync({ type: opts.outType || 'uint8array', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  }

  function applyEdits(text, edits) {
    let out = text;
    [...edits].sort((a, b) => b.start - a.start || b.end - a.end).forEach(e => { out = out.slice(0, e.start) + e.repl + out.slice(e.end); });
    return out;
  }
  function snippet(text, lo, hi) {
    const a = Math.max(0, lo - 28), b = Math.min(text.length, hi + 28);
    return { pre: (a > 0 ? '…' : '') + text.slice(a, lo), mid: text.slice(lo, hi), post: text.slice(hi, b) + (b < text.length ? '…' : '') };
  }

  // ملاحظة بشار (25/11/2026، المقال الثامن): علامة الترقيم أو القوس أو المسافة بين كلام عربي تُكتب في مقطع يميني (w:rtl)، وإلا
  //  عرضها وورد في الجهة الخطأ أو قلب القوس: «(أسرار اللسان العربي.²⁸(» و«النزول :يعتمد». علامة التنصيص (") في مقطع يساري
  //  لا يظهر فيها الخلل لأنها متناظرة، فإذا صارت قوساً أو نُقلت النقطة بعدها ظهر. وكثير من المؤلفين يكتبون (: ") بلوحة إنجليزية
  const STRONG_CH = /[A-Za-z\u00C0-\u024F\u0621-\u064A\u0671-\u06D3]/, LATIN_CH = /[A-Za-z\u00C0-\u024F]/;
  const NEUTRAL_RUN = /^[\s"'“”«»()\[\]{}.,،؛;:!?؟\-–—…\/*]+$/;
  const strongNear = (text, from, step) => { for (let k = from; k >= 0 && k < text.length; k += step) if (STRONG_CH.test(text[k])) return text[k]; return ''; };
  // Arabic before the piece, and Arabic or nothing after it (an inserted piece only needs Arabic before it)
  const arabicSides = (text, i, j, both) => { const b = strongNear(text, i - 1, -1), f = strongNear(text, j, 1);
    if (!b && !both) return !!f && !LATIN_CH.test(f);
    return !!b && !LATIN_CH.test(b) && (!both || !LATIN_CH.test(f)); };
  const RPR_AFTER_RTL = ['cs', 'em', 'lang', 'eastAsianLayout', 'specVanish', 'oMath'];
  const isRtl = rPr => { const t = rPr && kids(rPr).find(c => isW(c, 'rtl')); return !!t && !/^(0|false|off)$/.test(t.getAttributeNS(W, 'val') || ''); };
  function putRtl(doc, r) {
    const old = kids(r).find(c => isW(c, 'rtl'));
    if (old) { old.removeAttributeNS(W, 'val'); return r; }
    const before = kids(r).find(c => c.namespaceURI !== W || RPR_AFTER_RTL.some(n => isW(c, n)));
    r.insertBefore(doc.createElementNS(W, 'w:rtl'), before || null);
    return r;
  }
  // rPr for a piece of text: a copy marked right-to-left when the piece is punctuation (or, if inserted, anything not Latin) in Arabic
  function withRtl(doc, rPr, str, text, i, j, neutralOnly) {
    if (isRtl(rPr) || LATIN_CH.test(str) || (neutralOnly && !NEUTRAL_RUN.test(str)) || !arabicSides(text, i, j, neutralOnly)) return rPr;
    return putRtl(doc, rPr ? rPr.cloneNode(true) : doc.createElementNS(W, 'w:rPr'));
  }
  // the same for a paragraph the engine does not rewrite: mark its punctuation-only runs in place
  function markNeutralRuns(p, segs, text) {
    const doc = p.ownerDocument;
    for (const s of segs) {
      if (s.kind !== 'text' || !s.text.length || !NEUTRAL_RUN.test(s.text)) continue;
      const rPr = kids(s.node).find(c => isW(c, 'rPr'));
      if (isRtl(rPr) || !arabicSides(text, s.start, s.start + s.text.length, true)) continue;
      if (rPr) putRtl(doc, rPr); else s.node.insertBefore(putRtl(doc, doc.createElementNS(W, 'w:rPr')), s.node.firstChild);
    }
  }

  // قرار بشار (8/12/2026): كل التعديلات والتعليقات في وورد باسم «الذكاء الاصطناعي»
  const REVISION_AUTHOR = 'الذكاء الاصطناعي';
  // قرار بشار (8/12/2026): في نسخة تتبّع التغييرات تُشطب الكلمة القديمة كاملةً وتأتي الجديدة كاملةً بجانبها (~~اعزائي~~ أعزائي)،
  //  لا الحرف المتغيّر وحده، فالمدقق لا يعرف كيف كانت الكلمة وكيف صارت، والشدّة المضافة وحدها لا تكاد تُرى. الكلمة هنا كل ما بين
  //  مسافتين، بما يلتصق بها من علامات ترقيم وأقواس. تعديل المسافات وحدها (حذف مسافة زائدة أو إضافة مسافة) يبقى كما هو،
  //  إلا إذا وقع داخل كلمة فيها تعديل آخر فيُضمّ إليه. والكلمة لا تمتد عبر رقم هامش أو حقل أو صورة
  function wholeWords(segs, text, edits) {
    if (!edits.length) return edits;
    const plain = new Array(text.length).fill(false);
    for (const s of segs) if (s.kind === 'text') for (let k = s.start; k < s.start + s.text.length; k++) plain[k] = true;
    const ws = c => /\s/.test(c);
    const wsOnly = e => !/\S/.test(e.repl + text.slice(e.start, e.end));
    const items = edits.map(e => {
      if (wsOnly(e)) return { lo: e.start, hi: e.end, list: [e], ws: true };
      let lo = e.start, hi = e.end;
      while (lo > 0 && plain[lo - 1] && !ws(text[lo - 1])) lo--;
      while (hi < text.length && plain[hi] && !ws(text[hi])) hi++;
      return { lo, hi, list: [e], ws: false };
    }).sort((a, b) => a.lo - b.lo || a.hi - b.hi);
    const out = [];
    for (const it of items) {
      const cur = out[out.length - 1];
      if (cur && (it.lo < cur.hi || (it.lo === cur.hi && it.hi === it.lo && !it.ws && !cur.ws && cur.lo === cur.hi))) {
        cur.hi = Math.max(cur.hi, it.hi); cur.list.push(...it.list); cur.ws = cur.ws && it.ws;
      } else out.push(it);
    }
    return out.map(c => {
      if (c.list.length === 1 && (c.ws || (c.lo === c.list[0].start && c.hi === c.list[0].end))) return c.list[0];
      const shifted = c.list.map(e => Object.assign({}, e, { start: e.start - c.lo, end: e.end - c.lo }));
      const repl = applyEdits(text.slice(c.lo, c.hi), shifted);
      const main = c.list.find(e => !wsOnly(e)) || c.list[0];
      const notes = [...new Set(c.list.flatMap(e => e.notes || [e.note]).filter(Boolean))];
      return Object.assign({}, main, { start: c.lo, end: c.hi, repl, notes });
    });
  }
  // ---------------------------------------------------------------- XML rebuild
  function rebuild(p, segs, text, edits, ctx) {
    const doc = p.ownerDocument;
    // قرار بشار (16/11/2026): حذف مسافة زائدة بين كلمة أجنبية وكلمة عربية يحذف المسافة التي في المقطع الأجنبي (اليساري)، وتبقى
    //  التي في المقطع العربي؛ فمسافة باقية في مقطع يساري تظهر في وورد في الجهة الخطأ، فتبدو «USAID» ملتصقة بالكلمة بعدها
    const segAt = i => segs.find(s => s.kind === 'text' && s.start <= i && i < s.start + s.text.length);
    const rtl = s => { const r = s && kids(s.node).find(c => isW(c, 'rPr')); const t = r && kids(r).find(c => isW(c, 'rtl'));
      return !!t && !/^(0|false|off)$/.test(t.getAttributeNS(W, 'val') || ''); };
    edits = edits.map(e => {
      if (e.repl || e.end - e.start !== 1 || text[e.start] !== ' ' || !rtl(segAt(e.start))) return e;
      for (const k of [e.start - 1, e.end]) {
        const s = segAt(k);
        if (text[k] === ' ' && s && !rtl(s) && !edits.some(x => x !== e && x.start <= k && k <= x.end)) return Object.assign({}, e, { start: k, end: k + 1 });
      }
      return e;
    });
    // a comment-only edit (commentOnly: a style suggestion, قرار بشار 17/12/2026) changes no text: it only marks where its comment goes
    const cmAt = new Array(text.length).fill(null);
    for (const e of edits) if (e.commentOnly && e.note && !ctx.opts.clean) for (let i = e.start; i < e.end; i++) cmAt[i] = e;
    edits = edits.filter(e => !e.commentOnly);
    if (!ctx.opts.clean) edits = wholeWords(segs, text, edits);
    const delAt = new Array(text.length).fill(null);
    const insAt = new Map();
    for (const e of edits) {
      for (let i = e.start; i < e.end; i++) delAt[i] = e;
      if (e.repl) { if (!insAt.has(e.start)) insAt.set(e.start, []); insAt.get(e.start).push(e); }
    }
    const textSegs = segs.filter(s => s.kind === 'text' && s.text.length);
    // who emits each insertion: the text run containing the position, else the text run ending there, else standalone
    const owner = new Map();
    for (const pos of insAt.keys()) {
      let o = textSegs.find(s => s.start <= pos && pos < s.start + s.text.length);
      if (!o) o = [...textSegs].reverse().find(s => s.start + s.text.length === pos);
      // a space inserted where an Arabic run meets a foreign one belongs to the Arabic run, or Word shows it on the wrong side
      if (o && o.start === pos && !rtl(o) && insAt.get(pos).every(e => !e.repl.trim())) {
        const prev = [...textSegs].reverse().find(s => s.start + s.text.length === pos);
        if (prev && rtl(prev)) o = prev;
      }
      owner.set(pos, o || null);
    }
    const el = name => doc.createElementNS(W, 'w:' + name);
    const mark = (kind, rule) => {
      const m = el(kind);
      m.setAttributeNS(W, 'w:id', String(ctx.nextId++));
      // قرار بشار (8/12/2026): مؤلف واحد (REVISION_AUTHOR) لكل التعديلات، فيعرضها وورد بلون واحد (الأحمر عادةً). اسم القاعدة وشرحها في التعليق
      m.setAttributeNS(W, 'w:author', REVISION_AUTHOR);
      m.setAttributeNS(W, 'w:date', ctx.date);
      return m;
    };
    const run = (rPr, str, tag) => {
      const r = el('r');
      if (rPr) r.appendChild(rPr.cloneNode(true));
      const t = el(tag);
      t.setAttributeNS(XMLNS, 'xml:space', 'preserve');
      t.appendChild(doc.createTextNode(str));
      r.appendChild(t);
      return r;
    };
    const rtlPr = (rPr, e) => withRtl(doc, rPr, e.repl, text, e.start, e.start + e.repl.length, false);
    const insNodes = (rPr, list) => list.map(e => {
      const pr = rtlPr(rPr, e);
      if (ctx.opts.clean) return run(pr, e.repl, 't');
      const m = mark('ins', e.rule); m.appendChild(run(pr, e.repl, 't')); note(e, m); return m;
    });
    // nodes of each commented correction, so the comment can span them once the paragraph is rebuilt
    const noted = new Map();
    const note = (e, n) => { if (!ctx.comments) return;
      for (const k of e.notes || [e.note]) if (k) { if (!noted.has(k)) noted.set(k, []); noted.get(k).push(n); } };
    const rPrOf = seg => seg && kids(seg.node).find(c => isW(c, 'rPr'));
    // ملاحظة بشار (25/12/2026): الكلمة المقسومة في وورد على أكثر من مقطع (يتمسك|ون) كانت تظهر ~~يتمسك~~يتمسّكون~~ون~~، فالكلمة الجديدة
    //  تُكتب الآن بعد آخر قطعة محذوفة من القديمة: ~~يتمسك~~~~ون~~يتمسّكون (والحذف قبل الإدراج كما يكتبه وورد)
    const inText = new Array(text.length).fill(false);
    for (const s of segs) if (s.kind === 'text') for (let k = s.start; k < s.start + s.text.length; k++) inText[k] = true;
    const lastPiece = new Map();
    const lastEnd = e => { if (!lastPiece.has(e)) { let k = e.end; while (k > e.start && !inText[k - 1]) k--; lastPiece.set(e, k); } return lastPiece.get(e); };
    const later = new Map();
    let prevText = null;
    for (const seg of segs) {
      if (seg.kind !== 'text' || !seg.text.length) {
        if (seg.text.length && insAt.has(seg.start) && owner.get(seg.start) === null) {
          insNodes(rPrOf(prevText), insAt.get(seg.start)).forEach(n => p.insertBefore(n, seg.node));
          owner.delete(seg.start);
        }
        continue;
      }
      prevText = seg;
      const rPr = rPrOf(seg);
      const nodes = [];
      const end = seg.start + seg.text.length;
      const mine = pos => insAt.has(pos) && owner.get(pos) === seg;
      let i = seg.start;
      while (i < end) {
        const de = delAt[i];
        // a replacement is written as Word writes it, deletion first and then insertion
        // (the other order makes LibreOffice hang on some right-to-left paragraphs)
        const here = mine(i) ? insAt.get(i) : [];
        const after = here.filter(e => e === de);
        nodes.push(...insNodes(rPr, here.filter(e => e !== de)));
        let j = i + 1;
        while (j < end && delAt[j] === de && !mine(j) && (de !== null || cmAt[j] === cmAt[i])) j++;
        const str = text.slice(i, j);
        if (de === null) { const r = run(withRtl(doc, rPr, str, text, i, j, true), str, 't'); if (cmAt[i]) note(cmAt[i], r); nodes.push(r); }
        else if (!ctx.opts.clean) { const m = mark('del', de.rule); m.appendChild(run(rPr, str, 'delText')); note(de, m); nodes.push(m); }
        let now = after;
        if (after.length && !ctx.opts.clean && j < lastEnd(de)) { later.set(de, after); now = []; }
        else if (de && later.has(de) && j >= lastEnd(de)) { now = later.get(de); later.delete(de); }
        if (now.length) nodes.push(...insNodes(rPr, now));
        i = j;
      }
      if (mine(end)) nodes.push(...insNodes(rPr, insAt.get(end)));
      nodes.forEach(n => p.insertBefore(n, seg.node));
      p.removeChild(seg.node);
    }
    // never expected: an insertion still waiting for the end of its deletion is not lost
    for (const list of later.values()) { if (typeof process !== 'undefined' && process.env && process.env.TAJDID_STRICT) throw new Error('pending insertion'); insNodes(rPrOf(prevText), list).forEach(n => p.appendChild(n)); }
    const tail = text.length;
    if (insAt.has(tail) && owner.get(tail) === null) insNodes(rPrOf(prevText), insAt.get(tail)).forEach(n => p.appendChild(n));
    // one Word comment per correction, spanning its insertions and deletions
    // in a footnote the explanations are collected and shown on the note's reference mark in the text instead
    // (LibreOffice cannot open a file with comments inside footnotes)
    if (noted.size && ctx.inNote) {
      const k = ctx.inNote;
      if (!ctx.comments.notes.has(k)) ctx.comments.notes.set(k, []);
      ctx.comments.notes.get(k).push(...noted.keys());
    } else if (noted.size) {
      const order = new Map(Array.from(p.childNodes).map((n, i) => [n, i]));
      for (const [txt, nodes] of noted) {
        nodes.sort((a, b) => order.get(a) - order.get(b));
        const id = String(ctx.comments.next++);
        const a = el('commentRangeStart'); a.setAttributeNS(W, 'w:id', id);
        const b = el('commentRangeEnd'); b.setAttributeNS(W, 'w:id', id);
        const r = el('r'), ref = el('commentReference'); ref.setAttributeNS(W, 'w:id', id); r.appendChild(ref);
        const last = nodes[nodes.length - 1];
        p.insertBefore(a, nodes[0]);
        p.insertBefore(b, last.nextSibling); p.insertBefore(r, b.nextSibling);
        ctx.comments.list.push([id, txt]);
      }
    }
  }

  // Word comments part: create or extend word/comments.xml and register it
  const COMMENTS_CT = 'application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml';
  const COMMENTS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments';
  async function commentsPart(zip, xml) {
    const relsF = zip.file('word/_rels/document.xml.rels');
    const rels = relsF ? xml.parse(await relsF.async('string')) : null;
    let target = 'comments.xml';
    if (rels) for (const r of Array.from(rels.documentElement.childNodes)) if (r.nodeType === 1 && r.getAttribute('Type') === COMMENTS_REL) target = r.getAttribute('Target').replace(/^\/?word\//, '');
    const path = 'word/' + target;
    const f = zip.file(path);
    const doc = f ? xml.parse(await f.async('string')) : xml.parse('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="' + W + '"/>');
    let max = 0;
    for (const c of Array.from(doc.getElementsByTagNameNS(W, 'comment'))) max = Math.max(max, +c.getAttributeNS(W, 'id') || 0);
    return { path, doc, rels, existed: !!f, next: max + 1, list: [], notes: new Map() };
  }
  async function writeComments(zip, xml, cm, date) {
    if (!cm.list.length) return;
    const doc = cm.doc, el = n => doc.createElementNS(W, 'w:' + n);
    for (const [id, txt] of cm.list) {
      const c = el('comment');
      c.setAttributeNS(W, 'w:id', id); c.setAttributeNS(W, 'w:author', REVISION_AUTHOR); c.setAttributeNS(W, 'w:date', date); c.setAttributeNS(W, 'w:initials', 'ذ');
      txt.split('\n').forEach(line => {
        const p = el('p'), pPr = el('pPr'), r = el('r'), rPr = el('rPr'), t = el('t');
        pPr.appendChild(el('bidi')); p.appendChild(pPr);
        rPr.appendChild(el('rtl')); r.appendChild(rPr);
        t.setAttributeNS(XMLNS, 'xml:space', 'preserve'); t.appendChild(doc.createTextNode(line)); r.appendChild(t); p.appendChild(r);
        c.appendChild(p);
      });
      doc.documentElement.appendChild(c);
    }
    zip.file(cm.path, xml.serialize(doc), { createFolders: false }); // folder entries make LibreOffice refuse the file
    if (cm.existed) return;
    if (cm.rels) {
      const ids = new Set(Array.from(cm.rels.getElementsByTagName('Relationship')).map(r => r.getAttribute('Id')));
      let n = 1; while (ids.has('rIdTajdidC' + n)) n++;
      const r = cm.rels.createElementNS(cm.rels.documentElement.namespaceURI, 'Relationship');
      r.setAttribute('Id', 'rIdTajdidC' + n); r.setAttribute('Type', COMMENTS_REL); r.setAttribute('Target', cm.path.slice(5));
      cm.rels.documentElement.appendChild(r);
      zip.file('word/_rels/document.xml.rels', xml.serialize(cm.rels));
    }
    const ctF = zip.file('[Content_Types].xml');
    if (ctF) {
      const ct = xml.parse(await ctF.async('string'));
      const has = Array.from(ct.getElementsByTagName('Override')).some(o => o.getAttribute('PartName') === '/' + cm.path);
      if (!has) {
        const o = ct.createElementNS(ct.documentElement.namespaceURI, 'Override');
        o.setAttribute('PartName', '/' + cm.path); o.setAttribute('ContentType', COMMENTS_CT);
        ct.documentElement.appendChild(o);
        zip.file('[Content_Types].xml', xml.serialize(ct));
      }
    }
  }

  // Switch on "Track Changes" in the exported file, so the proofreader's further edits in Word are tracked too.
  // CT_Settings is an ordered sequence: trackRevisions goes right after the last of these if present.
  const SETTINGS_BEFORE = ['writeProtection', 'view', 'zoom', 'removePersonalInformation', 'removeDateAndTime', 'doNotDisplayPageBoundaries',
    'displayBackgroundShape', 'printPostScriptOverText', 'printFractionalCharacterWidth', 'printFormsData', 'embedTrueTypeFonts', 'embedSystemFonts',
    'saveSubsetFonts', 'saveFormsData', 'mirrorMargins', 'alignBordersAndEdges', 'bordersDoNotSurroundHeader', 'bordersDoNotSurroundFooter',
    'gutterAtTop', 'hideSpellingErrors', 'hideGrammaticalErrors', 'activeWritingStyle', 'proofState', 'formsDesign', 'attachedTemplate', 'linkStyles',
    'stylePaneFormatFilter', 'stylePaneSortMethod', 'documentType', 'mailMerge', 'revisionView'];
  async function trackRevisions(zip, xml) {
    const f = zip.file('word/settings.xml');
    if (!f) return;
    const doc = xml.parse(await f.async('string')), root = doc.documentElement;
    if (doc.getElementsByTagNameNS(W, 'trackRevisions').length) return;
    let after = null;
    for (const c of kids(root)) if (c.namespaceURI === W && SETTINGS_BEFORE.includes(c.localName)) after = c;
    const t = doc.createElementNS(W, 'w:trackRevisions');
    root.insertBefore(t, after ? after.nextSibling : root.firstChild);
    zip.file('word/settings.xml', xml.serialize(doc));
  }

  // ---------------------------------------------------------------- docx entry
  async function processDocx(JSZip, buf, opts, xml) {
    const zip = await JSZip.loadAsync(buf);
    const ctx = { opts, changes: [], warnings: [], nextId: 880000, date: new Date().toISOString().replace(/\.\d+Z$/, 'Z') };
    const parts = [['word/document.xml', 'المتن', false], ['word/footnotes.xml', 'الهوامش', true], ['word/endnotes.xml', 'الحواشي الختامية', true]];
    let paragraphs = 0;
    for (const [path, where, inNotes] of parts) {
      const f = zip.file(path);
      if (!f) continue;
      const doc = xml.parse(await f.async('string'));
      ctx.where = where; ctx.inNotes = inNotes;
      const ps = Array.from(doc.getElementsByTagNameNS(W, 'p'));
      for (const p of ps) {
        // skip separator footnotes and paragraphs nested inside revisions
        let anc = p.parentNode, skip = false;
        while (anc && anc.nodeType === 1) { if (isW(anc, 'ins') || isW(anc, 'del') || (anc.getAttributeNS && /separator|continuation/i.test(anc.getAttributeNS(W, 'type') || ''))) skip = true; anc = anc.parentNode; }
        if (skip) continue;
        paragraphs++;
        processParagraph(p, ctx);
      }
      zip.file(path, xml.serialize(doc));
    }
    const out = await zip.generateAsync({ type: opts.outType || 'uint8array', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    return { data: out, changes: ctx.changes, warnings: ctx.warnings, paragraphs };
  }

  const api = { DICT, MAGAZINES, processDocx, loadDocx, exportDocx, findGroups, buildLexicon, diffEdits, applyEdits, RULES, FN, OB, _processParagraph: processParagraph };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.TajdidEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
