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
