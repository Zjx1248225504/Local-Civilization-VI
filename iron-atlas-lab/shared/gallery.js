/* 风格选型台：页面内“选择备忘”，仅用于当前页面对比，不写存储。 */
(() => {
  'use strict';
  const names = { A: '鎏金参谋', B: '午夜作战室', C: '黄铜制图桌', D: '铁幕公报' };
  const picks = new Set();
  const bar = document.getElementById('pickbar');
  const summary = document.getElementById('pickSummary');
  const clear = document.getElementById('pickClear');

  function sync() {
    document.querySelectorAll('[data-pick]').forEach(btn => {
      const on = picks.has(btn.dataset.pick);
      btn.setAttribute('aria-pressed', String(on));
      btn.closest('.style-card').classList.toggle('is-picked', on);
    });
    if (!picks.size) {
      bar.hidden = true;
      summary.textContent = '';
      return;
    }
    const list = [...picks].sort();
    summary.textContent = list.map(k => `${k} ${names[k]}`).join('  +  ');
    bar.hidden = false;
  }

  document.querySelectorAll('[data-pick]').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.pick;
      if (picks.has(key)) picks.delete(key); else picks.add(key);
      sync();
    });
  });
  clear.addEventListener('click', () => { picks.clear(); sync(); });
})();
