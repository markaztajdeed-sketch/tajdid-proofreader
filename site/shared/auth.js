// اتصال موقع أدوات مركز تجديد بـ Supabase، مشترك بين كل الصفحات.
// المفتاح هنا هو المفتاح العام (publishable) ومكانه الطبيعي في المتصفح؛ الحماية في سياسات الجداول وفي الخادم.
(function () {
  const URL = 'https://bvjsujdemossaykpjukp.supabase.co';
  const KEY = 'sb_publishable_RtI21a2ZOCMJhMagxBkWEQ_FwTTk8Me';
  const sb = window.supabase.createClient(URL, KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });

  // الأدوات الموجودة في الموقع: عنوان كل أداة نسبةً إلى جذر الموقع
  const TOOLS = {
    proofreader: { name: 'التدقيق اللغوي', desc: 'ارفع ملف وورد واستلمه مدقّقاً مع تعقّب التغييرات.', href: 'proofreader/index.html' },
  };

  // جلب حساب المستخدم الحالي؛ null إن لم يكن داخلاً أو لم يكن له حساب فعّال
  async function current() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return null;
    const { data: profile } = await sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle();
    if (!profile || profile.disabled) return { session, profile: null };
    return { session, profile };
  }

  // استدعاء خادم الإدارة
  async function adminCall(action, payload = {}) {
    const { data: { session } } = await sb.auth.getSession();
    const r = await fetch(URL + '/functions/v1/admin-users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: KEY, ...(session ? { Authorization: 'Bearer ' + session.access_token } : {}) },
      body: JSON.stringify({ action, ...payload }),
    });
    let j = {}; try { j = await r.json(); } catch (e) {}
    if (!r.ok) throw new Error(j.error || ('خطأ ' + r.status));
    return j;
  }

  // لصفحات الأدوات: يتأكد أن المستخدم داخل ومسموح له بهذه الأداة، وإلا يعيده إلى صفحة الدخول
  async function requireTool(tool, root = '../index.html') {
    const c = await current();
    if (!c || !c.profile || !(c.profile.tools || []).includes(tool)) { location.replace(root); return new Promise(() => {}); }
    return c;
  }

  // إعدادات أداة مشتركة بين الجميع (جدول tool_settings): يقرؤها من له الأداة، ويكتبها المسؤول وحده
  async function getSettings(tool) {
    const { data, error } = await sb.from('tool_settings').select('key,value').eq('tool', tool);
    if (error) throw new Error('تعذّر تحميل إعدادات الأداة: ' + error.message);
    const o = {}; (data || []).forEach((r) => { o[r.key] = r.value; });
    return o;
  }
  async function setSetting(tool, key, value) {
    const { error } = await sb.from('tool_settings').upsert({ tool, key, value, updated_at: new Date().toISOString() });
    if (error) throw new Error('تعذّر حفظ الإعداد على الخادم: ' + error.message);
  }
  // تحميل ملفات js بالترتيب (بعد جلب الإعدادات، لأن المحرك يقرأ القاموس عند تحميله)
  function loadScripts(srcs) {
    return srcs.reduce((p, src) => p.then(() => new Promise((res, rej) => {
      const el = document.createElement('script'); el.src = src; el.onload = res;
      el.onerror = () => rej(new Error('تعذّر تحميل ' + src)); document.head.appendChild(el);
    })), Promise.resolve());
  }
  // ما أضافه المسؤول إلى القاموس يُضمّ إلى القاموس قبل أن يقرأه المحرك
  function mergeDict(D, adds) {
    if (!D || !adds) return;
    for (const k of ['words', 'names', 'terms', 'exceptions']) (adds[k] || []).forEach((x) => { (D[k] = D[k] || []).push(x); });
  }

  window.Tajdid = { sb, URL, KEY, TOOLS, current, adminCall, requireTool, getSettings, setSetting, loadScripts, mergeDict };
})();
