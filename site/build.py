# ينسخ المحرك والدليل والقاموس وتعليمات الذكاء الاصطناعي من proofreader-editor إلى صفحة التدقيق في الموقع.
# شغّله بعد أي تعديل على هذه الملفات: python site/build.py
import json, os, shutil
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = os.path.join(root, 'proofreader-editor')
lib = os.path.join(root, 'site', 'proofreader', 'lib')
os.makedirs(lib, exist_ok=True)
for f in ('engine.js', 'guide.js', 'dictionary.js'):
    shutil.copyfile(os.path.join(src, f), os.path.join(lib, f))
prompt = open(os.path.join(src, 'ai-prompt.txt'), encoding='utf-8').read()
open(os.path.join(lib, 'prompt.js'), 'w', encoding='utf-8').write('// يُولَّد من proofreader-editor/ai-prompt.txt بـ site/build.py\nwindow.TajdidPrompt = ' + json.dumps(prompt, ensure_ascii=False) + ';\n')
print('ok')

# إدارة التدقيق (للمسؤول): المحرر نفسه بنسخة الموقع. الحساب من الموقع، والقاموس وأزرار القواعد على الخادم.
import re, subprocess, sys
subprocess.run([sys.executable, os.path.join(src, 'build.py')], check=True)
ed = open(os.path.join(src, 'tajdid-editor.html'), encoding='utf-8').read()
# السكربتات المضمّنة لا تعمل إلا بعد التحقق من الحساب وجلب الإعدادات
ed = re.sub(r'<script>(?=\s)', '<script type="text/x-tajdid">', ed)
loader = '''<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js"></script>
<script src="../../shared/auth.js"></script>
<script>
(async function () {
  const T = window.Tajdid, home = '../../index.html';
  try {
    const c = await T.current();
    if (!c || !c.profile || c.profile.role !== 'admin') { location.replace(home); return; }
    const S = await T.getSettings('proofreader');
    // المحرر يقرأ إعداداته من مخزن المتصفح: نملؤه بما على الخادم، والخادم هو المرجع
    for (const k of ['off', 'auto', 'dictAdds', 'proposals']) {
      try { if (k in S) localStorage.setItem('tajdid-' + k, JSON.stringify(S[k])); else localStorage.removeItem('tajdid-' + k); } catch (e) {}
    }
    const p = c.profile;
    window.TAJDID_SITE = { me: { id: p.id, name: p.name || p.email, email: p.email, role: 'admin' }, save: (k, v) => T.setSetting('proofreader', k, v) };
    if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r));
    for (const s of document.querySelectorAll('script[type="text/x-tajdid"]')) { const n = document.createElement('script'); n.textContent = s.textContent; s.replaceWith(n); }
  } catch (e) {
    document.body.innerHTML = '<p style="padding:24px;font:16px sans-serif" dir="rtl">تعذّر فتح إدارة التدقيق: ' + String(e && e.message || e).replace(/</g, '&lt;') + '</p>';
  }
})();
</script>
'''
assert ed.startswith('<meta charset="utf-8">')
ed = '<!doctype html>\n<html lang="ar">\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<link rel="icon" href="../../shared/logo.png">\n' + loader + ed[len('<meta charset="utf-8">'):].replace('<title>محرر تجديد</title>', '<title>إدارة التدقيق</title>', 1)
os.makedirs(os.path.join(root, 'site', 'proofreader', 'admin'), exist_ok=True)
open(os.path.join(root, 'site', 'proofreader', 'admin', 'index.html'), 'w', encoding='utf-8').write(ed)
print('admin ok')
