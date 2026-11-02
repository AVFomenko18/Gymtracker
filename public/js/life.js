(() => {
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const root=document.createElement('section');
 document.querySelector('.page').prepend(root);
 let state,tab='day',busy=false;
 const titles=['Искатель','Следопыт','Хранитель ритма','Мастер привычек','Легенда'];
 async function load(){try{state=await api.get('/api/game');render();}catch(e){root.innerHTML=`<div class="life-notice">${esc(e.message)} <button id="life-retry">Повторить</button></div>`;document.getElementById('life-retry').onclick=load;}}
 function render(){
 if(!state)return;
 const p=state.profile,level=Math.floor(p.xp/250)+1, avatar=['🧑‍🚀','🧙','🦸','🐉','👑'][Math.min(4,Math.floor((level-1)/5))];
 root.innerHTML=`<div class="life-panel life-hero"><div class="life-kicker">LIFE QUEST · ЛИЧНЫЙ СЕЗОН</div><h1>Маленькие действия.<br>Большая история.</h1><div class="life-hero-row"><div class="life-avatar">${avatar}</div><div style="flex:1"><div class="life-kicker">${titles[Math.min(4,Math.floor((level-1)/5))]}</div><h2>Уровень ${level}</h2><div class="life-bar"><i style="width:${p.xp%250/2.5}%"></i></div><div class="life-sub">${p.xp%250} / 250 XP до следующего уровня</div></div></div><div class="life-stats"><div><strong>◈ ${p.coins}</strong><span>монет в кошельке</span></div><div><strong>${p.completed}</strong><span>заданий выполнено</span></div></div><div class="life-sub">За выполненное задание: +25 XP и +${p.points} монет</div></div>
 <div class="life-tabs">${[['day','Мой день'],['body','Прогресс'],['shop','Награды']].map(([id,label])=>`<button class="${tab===id?'active':''}" data-tab="${id}">${label}</button>`).join('')}</div><div id="life-content"></div>`;
 root.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;render();});
 document.querySelector('.nav-grid').style.display=tab==='day'?'':'none';
 document.getElementById('calendar').style.display=tab==='day'?'':'none';
 document.getElementById('habits').style.display=tab==='day'?'':'none';
 const el=document.getElementById('life-content');
 if(tab==='day')el.innerHTML=`<div class="life-notice">Зелёная отметка: +25 XP и +${p.points} монет. Красная: −${p.penalty} монет. Пустая отметка не учитывается. Сезон начинается ${new Date(p.started_on).toLocaleDateString('ru-RU')}; прошлые записи сохранены.</div>${p.missed?'<div class="life-panel"><h2 class="life-title">Вернуться в ритм</h2><p class="life-sub">Пропуск — повод скорректировать план. Выберите маленький следующий шаг или назначьте новый день. Штраф снимается при исправлении красной отметки. Баланс может уйти в минус; следующие задания помогут его восстановить.</p></div>':''}`;
 if(tab==='shop')shop(el);
 if(tab==='body')body(el);
 }
 async function action(fn){if(busy)return;busy=true;try{await fn();await load();}catch(e){alert(e.message);}finally{busy=false;}}
 function shop(el){el.innerHTML=`<div class="life-panel"><h2 class="life-title">Награда за ваш ритм</h2><p class="life-sub">Соберите свой магазин: кино, новая книга, бургер, свободный вечер. Покупка списывает монеты и остаётся в истории.</p>${state.rewards.map(r=>`<div class="life-row"><div><strong>${esc(r.name)}</strong><small>◈ ${r.cost}</small></div><div><button class="life-button" data-buy="${r.id}" ${state.profile.coins<r.cost?'disabled':''}>Получить</button> <button class="btn-icon" aria-label="Удалить награду" data-delete="${r.id}">×</button></div></div>`).join('')||'<div class="life-notice">Первая награда ждёт вашего названия.</div>'}<form class="life-form" id="reward-form"><input name="title" placeholder="Название награды" maxlength="100" required><input name="cost" type="number" min="1" max="100000" step="1" placeholder="Стоимость в монетах" required><button class="life-button">Добавить награду</button></form></div><div class="life-panel"><h2 class="life-title">Полученные награды</h2>${state.purchases.map(r=>`<div class="life-row"><strong>${esc(r.name)}</strong><small>−${r.cost} ◈ · ${new Date(r.created_at).toLocaleDateString('ru-RU')}</small></div>`).join('')||'<p class="life-sub">Здесь появится история покупок.</p>'}</div>`;
 el.querySelector('form').onsubmit=e=>{e.preventDefault();const f=e.target;action(()=>api.post('/api/game/rewards',{name:f.elements.title.value,cost:Number(f.elements.cost.value)}));};
 el.querySelectorAll('[data-buy]').forEach(b=>b.onclick=()=>{if(confirm('Получить награду и списать монеты?'))action(()=>api.post(`/api/game/rewards/${b.dataset.buy}/buy`,{}));});
 el.querySelectorAll('[data-delete]').forEach(b=>b.onclick=()=>{if(confirm('Удалить награду из магазина?'))action(()=>api.delete(`/api/game/rewards/${b.dataset.delete}`));});
 }
 function body(el){const rows=state.measurements.filter(m=>Number(m.weight_kg)>0),first=rows[0],last=rows.at(-1),target=state.profile.target_weight;
 let chart='';if(rows.length>1){const values=rows.map(r=>Number(r.weight_kg)),min=Math.min(...values)-1,max=Math.max(...values)+1;chart=`<svg class="life-chart" viewBox="0 0 400 140" role="img" aria-label="История веса: от ${values[0]} до ${values.at(-1)} кг"><polyline fill="none" stroke="currentColor" stroke-width="3" points="${values.map((v,i)=>`${10+i/(values.length-1)*380},${125-(v-min)/(max-min)*110}`).join(' ')}"/></svg><p class="life-sub">${esc(first.date)} — ${esc(last.date)} · ${min+1}–${max-1} кг</p>`;}
 el.innerHTML=`<div class="life-panel"><div class="life-kicker">ТЕЛО · ДЛИННАЯ ДИСТАНЦИЯ</div><h2 class="life-title" style="margin-top:10px">Ваш прогресс</h2><div class="life-stats"><div><strong>${last?Number(last.weight_kg):'—'}</strong><span>текущий вес, кг</span></div><div><strong>${first&&last?(Number(last.weight_kg)-Number(first.weight_kg)).toFixed(1):'—'}</strong><span>изменение от старта</span></div><div><strong>${target||'—'}</strong><span>цель, кг</span></div></div>${chart}<a class="btn-primary" style="text-align:center;text-decoration:none;margin-top:20px" href="/measurements.html">Добавить замер</a><p class="life-sub">Вес и объёмы — наблюдение за динамикой. Опыт начисляется за действия, а не за цифру на весах.</p></div><div class="life-panel"><h2 class="life-title">Настроить игру</h2><form id="game-settings" class="life-form"><label>Монет за выполненное задание (1–100)<input name="points" type="number" min="1" max="100" step="1" value="${state.profile.points}" required></label><label>Целевой вес, кг (необязательно)<input name="target" type="number" min="1" max="500" step="0.1" value="${target||''}"></label><div class="life-sub">Изменение монет пересчитывает все задания вашего сезона. Опыт: 25 XP за задание; уровень: каждые 250 XP.</div><button class="life-button">Сохранить настройки</button></form></div>`;
 // Compare weekly averages only when both weeks have at least three dated samples.
 const todayKey=new Date().toLocaleDateString('en-CA');
 const byDay=new Map(rows.filter(r=>r.date<=todayKey).map(r=>[r.date,Number(r.weight_kg)]));
 const recent=[],previous=[];
 for(let i=0;i<14;i++){
 const d=new Date();d.setDate(d.getDate()-i);
 const key=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
 if(byDay.has(key))(i<7?recent:previous).push(byDay.get(key));
 }
 const trend=document.createElement('div');trend.className='life-notice';
 if(recent.length>=3&&previous.length>=3){
 const mean=a=>a.reduce((s,n)=>s+n,0)/a.length;
 const delta=mean(recent)-mean(previous);
 trend.textContent=`Средний вес за неделю: ${mean(recent).toFixed(1)} кг; предыдущая: ${mean(previous).toFixed(1)} кг. `+
 (delta>=0?'Средний вес не снижается. Время пересмотреть план питания, активность и восстановление. Приложение не назначает увеличение нагрузки автоматически.':'Средний вес снизился. Продолжайте наблюдать за динамикой.');
 }else trend.textContent='Для сравнения двух недель нужны замеры хотя бы за три разных дня в каждой неделе. Один замер не запускает штраф или дополнительную тренировку.';
 el.prepend(trend);
 const penaltyLabel=document.createElement('label');
 penaltyLabel.innerHTML=`Штраф за красную отметку (0–100 монет)<input name="penalty" type="number" min="0" max="100" step="1" value="${state.profile.penalty}" required>`;
 el.querySelector('form').prepend(penaltyLabel);
 el.querySelector('form').onsubmit=e=>{e.preventDefault();const f=e.target;action(()=>api.put('/api/game/profile',{points:Number(f.elements.points.value),penalty:Number(f.elements.penalty.value),target_weight:f.elements.target.value?Number(f.elements.target.value):null}));};
 }
 window.addEventListener('habits-updated',load);
 load();
})();
