/* ============================================================
   STARLEAP · 站点脚本
   1) 本地数据库（IndexedDB，失败回退 localStorage）
   2) 任务看板 / 联系表单 / 订阅
   3) 数据台抽屉、更新日志、滚动与动效
   ============================================================ */
(() => {
  'use strict';

  /* ---------------- 本地数据库 ---------------- */
  const DB_NAME = 'starleap';
  const DB_VERSION = 1;
  const STORES = ['messages', 'subs', 'tasks'];
  let idb = null;
  let useFallback = false;

  const lsKey = (s) => `starleap:${s}`;
  const lsGet = (s) => { try { return JSON.parse(localStorage.getItem(lsKey(s)) || '[]'); } catch { return []; } };
  const lsSet = (s, v) => { try { localStorage.setItem(lsKey(s), JSON.stringify(v)); } catch {} };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  function openDB() {
    return new Promise((resolve) => {
      if (!('indexedDB' in window)) { useFallback = true; return resolve(null); }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        STORES.forEach((name) => {
          if (!db.objectStoreNames.contains(name)) {
            const st = db.createObjectStore(name, { keyPath: 'id' });
            if (name === 'messages') st.createIndex('ts', 'ts');
          }
        });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { useFallback = true; resolve(null); };
    });
  }

  const DB = {
    async add(store, obj) {
      obj.id = obj.id || uid();
      if (useFallback || !idb) { const a = lsGet(store); a.push(obj); lsSet(store, a); return obj; }
      return new Promise((res, rej) => {
        const tx = idb.transaction(store, 'readwrite');
        tx.objectStore(store).put(obj);
        tx.oncomplete = () => res(obj);
        tx.onerror = () => rej(tx.error);
      });
    },
    async put(store, obj) { return DB.add(store, obj); },
    async all(store) {
      if (useFallback || !idb) return lsGet(store);
      return new Promise((res) => {
        const tx = idb.transaction(store, 'readonly');
        const r = tx.objectStore(store).getAll();
        r.onsuccess = () => res(r.result || []);
        r.onerror = () => res([]);
      });
    },
    async clear(store) {
      if (useFallback || !idb) { lsSet(store, []); return; }
      return new Promise((res) => {
        const tx = idb.transaction(store, 'readwrite');
        tx.objectStore(store).clear();
        tx.oncomplete = () => res();
        tx.onerror = () => res();
      });
    },
    async remove(store, id) {
      if (useFallback || !idb) { lsSet(store, lsGet(store).filter((x) => x.id !== id)); return; }
      return new Promise((res) => {
        const tx = idb.transaction(store, 'readwrite');
        tx.objectStore(store).delete(id);
        tx.oncomplete = () => res();
        tx.onerror = () => res();
      });
    },
  };

  /* ---------------- 工具 ---------------- */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const fmt = (ts) => {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let toastTimer;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  /* ---------------- 任务看板 ---------------- */
  const seedTasks = [
    { title: '把这个 C++ 项目移植到 Rust，并在 Wine 里跑通回归测试', done: false, ts: Date.now() - 3600e3 },
    { title: '为 NovaLM 5.3 MY 整理一份上下文长度测试报告', done: false, ts: Date.now() - 7200e3 },
    { title: '检查沙箱销毁后的残留句柄', done: true, ts: Date.now() - 86400e3 },
  ];

  async function renderBoard() {
    const list = $('#boardList');
    const tasks = (await DB.all('tasks')).sort((a, b) => b.ts - a.ts);
    $('#boardStat').textContent = `${tasks.filter((t) => t.done).length} / ${tasks.length}`;
    if (!tasks.length) {
      list.innerHTML = '<li class="empty">还没有任务。在下面输入一条，保存到本地数据库。</li>';
      return;
    }
    list.innerHTML = tasks.map((t) => `
      <li class="${t.done ? 'done' : ''}" data-id="${t.id}">
        <button class="box" type="button" aria-label="切换完成状态" data-toggle="${t.id}"></button>
        <span>${esc(t.title)}</span>
      </li>`).join('');
  }

  async function toggleTask(id) {
    const tasks = await DB.all('tasks');
    const t = tasks.find((x) => x.id === id);
    if (!t) return;
    t.done = !t.done;
    await DB.put('tasks', t);
    renderBoard();
    refreshCounts();
  }

  /* ---------------- 更新日志 ---------------- */
  const UPDATES = [
    { date: '2026-11-22', title: 'Nova Next 支持并行 3 个沙箱', text: 'WorkflowRunner 调度策略调整，任务结束前统一回收产出。' },
    { date: '2026-10-08', title: 'NovaLM 5.3 MY 上线', text: '旗舰模型换代，长上下文与工具调用稳定性提升。' },
    { date: '2026-08-19', title: 'MemoryCompiler 规则抽取重构', text: '记忆上限维持 24 条、1600 字符，召回策略改为按需。' },
    { date: '2026-06-02', title: 'Wine 兼容层状态标注', text: '对不完整的兼容状态明确提示，避免误认为完整虚拟机。' },
  ];
  function renderUpdates() {
    $('#logList').innerHTML = UPDATES.map((u) => `
      <li><time>${u.date}</time><div><b>${esc(u.title)}</b><p>${esc(u.text)}</p></div></li>`).join('');
  }

  /* ---------------- 数据台 ---------------- */
  let currentTab = 'messages';
  const TAB_LABEL = { messages: '留言', subs: '订阅', tasks: '任务' };

  async function refreshCounts() {
    const [m, s, t] = await Promise.all([DB.all('messages'), DB.all('subs'), DB.all('tasks')]);
    const set = (id, n) => { const el = $(id); if (!el) return; el.textContent = n; el.hidden = n === 0; };
    set('#mCount', m.length); set('#sCount', s.length); set('#tCount', t.length);
    set('#navCount', m.length); set('#fabCount', m.length);
    $('#boardStat').textContent = `${t.filter((x) => x.done).length} / ${t.length}`;
  }

  async function renderDrawer() {
    const body = $('#drawerBody');
    const rows = (await DB.all(currentTab)).sort((a, b) => (b.ts || 0) - (a.ts || 0));
    if (!rows.length) {
      body.innerHTML = `<p class="empty-rec">${TAB_LABEL[currentTab]}表还是空的</p>`;
      return;
    }
    body.innerHTML = rows.map((r) => {
      if (currentTab === 'messages') {
        return `<div class="rec"><b>${esc(r.name)}</b><p>${esc(r.contact)}<br>${esc(r.text)}</p><time>${fmt(r.ts)}</time></div>`;
      }
      if (currentTab === 'subs') {
        return `<div class="rec"><b>${esc(r.email)}</b><time>${fmt(r.ts)}</time></div>`;
      }
      return `<div class="rec"><b>${r.done ? '✓ ' : '· '}${esc(r.title)}</b><time>${fmt(r.ts)}</time></div>`;
    }).join('');
  }

  function openDrawer() {
    $('#drawer').classList.add('open');
    $('#drawer').setAttribute('aria-hidden', 'false');
    $('#scrim').hidden = false;
    $('#fab').setAttribute('aria-expanded', 'true');
    renderDrawer();
  }
  function closeDrawer() {
    $('#drawer').classList.remove('open');
    $('#drawer').setAttribute('aria-hidden', 'true');
    $('#scrim').hidden = true;
    $('#fab').setAttribute('aria-expanded', 'false');
  }

  async function exportData() {
    const data = {};
    for (const s of STORES) data[s] = await DB.all(s);
    const blob = new Blob([JSON.stringify({ exported_at: new Date().toISOString(), data }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `starleap-localdb-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast('已导出 JSON');
  }

  /* ---------------- 初始化 ---------------- */
  async function init() {
    idb = await openDB();

    // 首次访问写入示例任务
    const existing = await DB.all('tasks');
    if (!existing.length) for (const t of seedTasks) await DB.add('tasks', t);

    renderUpdates();
    await renderBoard();
    await refreshCounts();

    // 任务看板
    $('#boardForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = $('#boardInput');
      const title = input.value.trim();
      if (!title) return;
      await DB.add('tasks', { title, done: false, ts: Date.now() });
      input.value = '';
      await renderBoard();
      await refreshCounts();
      toast('任务已保存到本地数据库');
    });
    $('#boardList').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-toggle]');
      if (btn) toggleTask(btn.dataset.toggle);
    });

    // 联系表单：本地留档 + 发送到官方邮箱
    const MAILBOX = ['v20110211', 'outlook.com'].join('@');
    const formStatus = $('#formStatus');
    const setStatus = (msg, isError) => {
      formStatus.textContent = msg;
      formStatus.classList.toggle('error', !!isError);
    };

    async function sendToMailbox(payload) {
      const res = await fetch(`https://formsubmit.co/ajax/${MAILBOX}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          ...payload,
          _subject: 'STARLEAP 官网留言',
          _template: 'table',
          _captcha: 'false',
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    }

    $('#contactForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      if ($('#cHoney').value) return; // 机器人
      const name = $('#cName').value.trim();
      const contact = $('#cContact').value.trim();
      const text = $('#cMessage').value.trim();
      if (!name || !contact || !text) return;

      const btn = e.target.querySelector('button[type="submit"]');
      btn.disabled = true;
      setStatus('正在发送…');

      await DB.add('messages', { name, contact, text, ts: Date.now() });
      await refreshCounts();
      if ($('#drawer').classList.contains('open')) renderDrawer();

      try {
        const out = await sendToMailbox({ 称呼: name, 联系方式: contact, 内容: text });
        if (out && out.success === 'false') throw new Error(out.message || '发送失败');
        e.target.reset();
        setStatus('已发送，我们会尽快回复你。');
        toast('留言已发送');
      } catch (err) {
        setStatus('发送失败，已保存在本机。也可以直接发邮件到 v20110211@outlook.com。', true);
        toast('发送失败，已本地保存');
      } finally {
        btn.disabled = false;
      }
    });

    // 订阅
    const subForm = $('#subForm');
    if (subForm) {
      subForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = $('#subEmail').value.trim();
        if (!email) return;
        await DB.add('subs', { email, ts: Date.now() });
        subForm.reset();
        await refreshCounts();
        toast('已订阅更新');
      });
    }

    // 数据台
    $('#fab').addEventListener('click', openDrawer);
    $('[data-console]').addEventListener('click', openDrawer);
    $('#drawerClose').addEventListener('click', closeDrawer);
    $('#scrim').addEventListener('click', closeDrawer);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });

    $$('.tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        currentTab = tab.dataset.tab;
        $$('.tab').forEach((t) => {
          const on = t === tab;
          t.classList.toggle('active', on);
          t.setAttribute('aria-selected', String(on));
        });
        renderDrawer();
      });
    });

    $('#exportBtn').addEventListener('click', exportData);
    $('#clearBtn').addEventListener('click', async () => {
      if (!confirm(`清空「${TAB_LABEL[currentTab]}」表？此操作不可撤销。`)) return;
      await DB.clear(currentTab);
      await renderDrawer();
      await refreshCounts();
      if (currentTab === 'tasks') renderBoard();
      toast('已清空');
    });

    // 定价档位
    $$('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        $$('.seg-btn').forEach((b) => b.setAttribute('aria-pressed', 'false'));
        btn.setAttribute('aria-pressed', 'true');
        $('#nextPrice').innerHTML = `$${btn.dataset.price}<span>/ 月</span>`;
      });
    });

    // 导航滚动状态 + 阅读进度 + 章节高亮
    const nav = $('#nav');
    const progress = $('#progress');
    const sections = $$('main section[id]').filter((s) => $(`.nav-links a[href="#${s.id}"]`));
    const links = $$('.nav-links a');
    const onScroll = () => {
      nav.classList.toggle('scrolled', window.scrollY > 8);
      const max = document.documentElement.scrollHeight - window.innerHeight;
      progress.style.width = `${max > 0 ? (window.scrollY / max) * 100 : 0}%`;
      let current = '';
      sections.forEach((sec) => {
        if (sec.getBoundingClientRect().top <= 140) current = sec.id;
      });
      links.forEach((a) => a.classList.toggle('active', a.getAttribute('href') === `#${current}`));
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });

    // 入场动效
    const targets = $$('.sec-head, .card, .model, .cap-list li, .flow li, .modules article, .gates li, .price, .log li, .board, .form');
    targets.forEach((el) => el.classList.add('reveal'));
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => {
        entries.forEach((en) => {
          if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); }
        });
      }, { threshold: 0.12, rootMargin: '0px 0px -40px' });
      targets.forEach((el) => io.observe(el));
    } else {
      targets.forEach((el) => el.classList.add('in'));
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
