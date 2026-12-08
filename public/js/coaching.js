(() => {
  const byId = id => document.getElementById(id);
  const directory = byId('directory');
  const clientView = byId('client-view');
  const content = byId('client-content');
  const search = byId('client-search');
  const status = byId('page-status');
  const tabs = [
    ['assessments', 'Анкеты здоровья'], ['workouts', 'Тренировки'],
    ['measurements', 'Замеры'], ['meals', 'Питание']
  ];
  const measurements = {
    weight_kg: 'Вес', body_fat_pct: 'Жир', chest_cm: 'Грудь', waist_cm: 'Талия',
    abdomen_sides_cm: 'Живот и бока', hips_cm: 'Бёдра', biceps_cm: 'Бицепс', thigh_cm: 'Бедро'
  };
  let trainees = [];
  let clients = [];
  let selected = null;
  let activeTab = 'assessments';
  let requestVersion = 0;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function dateLabel(date) {
    return new Date(date + 'T12:00:00').toLocaleDateString('ru-RU', { dateStyle: 'long' });
  }

  function draftUrl(traineeId) {
    const params = new URLSearchParams({ draft: crypto.randomUUID() });
    if (traineeId) params.set('trainee', traineeId);
    return '/assessment.html?' + params;
  }

  function renderDirectory() {
    const query = search.value.trim().toLocaleLowerCase('ru');
    const matches = clients.filter(client =>
      (client.name + ' ' + (client.username || '')).toLocaleLowerCase('ru').includes(query));
    const nodes = matches.map(client => {
      const button = element('button', '', 'client-button');
      button.type = 'button';
      const name = element('span', client.name);
      name.append(element('small', client.username ? '@' + client.username : 'Клиент без подключённого аккаунта'));
      button.append(name, element('span', '›'));
      button.onclick = () => openClient(client);
      return button;
    });
    byId('client-list').replaceChildren(...nodes);
    if (!nodes.length) byId('client-list').append(element('p', query
      ? 'Подопечные не найдены.' : 'Клиенты появятся после отправки или создания анкеты.', 'coach-muted'));
  }

  async function loadDirectory() {
    const [registered, records, screenings] = await Promise.all([
      api.get('/api/coaching/trainees'), api.get('/api/assessments'),
      api.get('/api/health-questionnaires/received')
    ]);
    if (!registered || !records || !screenings) return;
    trainees = registered.filter(trainee => trainee.connected);
    const linked = new Map(registered.map(trainee => [String(trainee.id), { ...trainee, records: [] }]));
    for (const screening of screenings) {
      const id = String(screening.id);
      if (!linked.has(id)) linked.set(id, { ...screening, records: [] });
      linked.get(id).screening = screening;
    }
    const manual = new Map();
    for (const record of records) {
      const trainee = linked.get(String(record.trainee_id));
      if (trainee) {
        trainee.records.push(record);
        continue;
      }
      if (!manual.has(record.client_name)) manual.set(record.client_name, { name: record.client_name, records: [] });
      manual.get(record.client_name).records.push(record);
    }
    clients = [...linked.values(), ...manual.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    renderDirectory();
  }

  function closeClient() {
    requestVersion++;
    selected = null;
    clientView.hidden = true;
    directory.hidden = false;
    window.scrollTo(0, 0);
  }

  function openClient(client) {
    selected = client;
    directory.hidden = true;
    clientView.hidden = false;
    byId('client-name').textContent = client.name;
    byId('client-type').textContent = client.username ? '@' + client.username : 'Клиент без подключённого аккаунта';
    const buttons = (client.connected ? tabs : tabs.slice(0, 2)).map(([key, label]) => {
      const button = element('button', label, 'btn-primary');
      button.type = 'button';
      button.dataset.panel = key;
      button.onclick = () => openPanel(key);
      return button;
    });
    byId('client-tabs').replaceChildren(...buttons);
    openPanel('assessments');
    window.scrollTo(0, 0);
  }

  function assessmentLinkForm(record) {
    const form = element('form', '', 'link-form');
    const label = element('label', 'Аккаунт подопечного', 'coach-muted');
    const select = element('select');
    select.add(new Option('Без привязки', ''));
    for (const trainee of trainees) select.add(new Option(trainee.name + ' · @' + trainee.username, trainee.id));
    select.value = trainees.some(t => String(t.id) === String(record.trainee_id)) ? String(record.trainee_id) : '';
    label.append(select);
    const save = element('button', 'Сохранить привязку', 'btn-outline');
    form.append(label, save);
    form.onsubmit = async event => {
      event.preventDefault();
      const origin = selected;
      const targetId = select.value;
      save.disabled = true;
      select.disabled = true;
      try {
        await api.put('/api/assessments/' + encodeURIComponent(record.id) + '/trainee', { trainee_id: targetId || null });
        await loadDirectory();
        if (selected !== origin || activeTab !== 'assessments') return;
        const next = clients.find(client => targetId
          ? String(client.id) === targetId : !client.id && client.name === record.client_name);
        if (next) openClient(next);
        else closeClient();
      } catch (error) {
        form.append(element('p', error.message, 'coach-muted'));
      } finally {
        save.disabled = false;
        select.disabled = false;
      }
    };
    return form;
  }

  function accountSearchForm(record) {
    const form = element('form', '', 'link-form');
    const label = element('label', 'Логин или имя зарегистрированного сегодня', 'coach-muted');
    const query = element('input', '', 'input-field');
    query.required = true;
    query.maxLength = 100;
    query.autocomplete = 'off';
    query.autocapitalize = 'none';
    label.append(query);
    const searchButton = element('button', 'Найти аккаунт', 'btn-outline');
    const result = element('div', '', 'link-form');
    const message = element('p', '', 'coach-muted');
    message.setAttribute('role', 'status');
    form.append(label, searchButton, result, message);
    query.oninput = () => { result.replaceChildren(); message.textContent = ''; };
    const endpoint = '/api/assessments/' + encodeURIComponent(record.id);
    form.onsubmit = async event => {
      event.preventDefault();
      const term = query.value.trim();
      if (!term || searchButton.disabled) return;
      result.replaceChildren();
      searchButton.disabled = query.disabled = true;
      message.textContent = 'Ищем аккаунт…';
      try {
        const accounts = await api.get(endpoint + '/trainee-candidates?q=' + encodeURIComponent(term));
        if (!accounts) return;
        message.textContent = accounts.length ? '' : 'Аккаунт не найден. Проверьте точный логин.';
        if (!accounts.length) return;
        const select = element('select');
        const candidates = element('label', 'Выберите аккаунт', 'coach-muted');
        candidates.append(select);
        select.add(new Option('Выберите по имени и логину', ''));
        for (const account of accounts) {
          const date = account.registered_date ? ' · ' + dateLabel(account.registered_date) : '';
          select.add(new Option(account.name + ' · @' + account.username + date, account.id));
        }
        const link = element('button', 'Привязать анкету и оценку', 'btn-primary');
        link.type = 'button';
        link.disabled = true;
        select.onchange = () => { link.disabled = !select.value; };
        link.onclick = async () => {
          const account = accounts.find(entry => String(entry.id) === select.value);
          if (!account) return;
          const origin = selected;
          link.disabled = select.disabled = query.disabled = searchButton.disabled = true;
          try {
            if (!await api.put(endpoint + '/trainee', { trainee_id: account.id, username: account.username })) return;
            await loadDirectory();
            if (selected !== origin || activeTab !== 'assessments') return;
            const client = clients.find(entry => String(entry.id) === String(account.id));
            if (client) openClient(client);
          } catch (error) {
            message.textContent = error.message;
          } finally {
            link.disabled = select.disabled = query.disabled = searchButton.disabled = false;
          }
        };
        result.append(candidates, link);
      } catch (error) {
        message.textContent = error.message;
      } finally {
        searchButton.disabled = query.disabled = false;
      }
    };
    return form;
  }

  function renderAssessments(client) {
    if (client.screening) {
      const card = element('article', '', 'card');
      const row = element('div', '', 'record-row');
      const link = element('a', 'Анкета от ' + dateLabel(client.screening.date));
      link.href = '/assessment.html?health=' + encodeURIComponent(client.screening.id);
      row.append(link, element('span', 'Заполнил клиент', 'coach-muted'));
      card.append(row);
      content.append(card);
    }
    if (client.connected) {
      const create = element('a', '+ Новая анкета', 'btn-primary');
      create.href = draftUrl(client.id);
      content.append(create);
    }
    if (!client.records.length && !client.screening) content.append(element('p', 'Анкет пока нет.', 'coach-muted'));
    for (const record of client.records) {
      const card = element('article', '', 'card');
      const row = element('div', '', 'record-row');
      const link = element('a', 'Анкета от ' + dateLabel(record.test_date));
      link.href = '/assessment.html?open=' + encodeURIComponent(record.id);
      row.append(link);
      if (record.total_score !== null) row.append(element('strong', record.total_score + ' балл.'));
      card.append(row);
      if (!record.trainee_id || trainees.some(trainee => String(trainee.id) === String(record.trainee_id))) {
        const details = element('details');
        details.append(element('summary', 'Привязка к аккаунту', 'coach-muted'),
          record.trainee_id ? assessmentLinkForm(record) : accountSearchForm(record));
        card.append(details);
      }
      const remove = element('button', 'Удалить оценку', 'btn-danger');
      remove.type = 'button';
      remove.style.fontSize = '14px';
      remove.onclick = async () => {
        if (!confirm('Удалить эту запись оценки? Отменить нельзя.')) return;
        remove.disabled = true;
        try {
          if (!await api.delete('/api/assessments/' + encodeURIComponent(record.id))) return;
          await loadDirectory();
          if (selected !== client || activeTab !== 'assessments') return;
          const updated = clients.find(entry => client.id
            ? entry.id === client.id : !entry.id && entry.name === client.name);
          if (updated) openClient(updated);
          else closeClient();
        } catch (error) {
          alert(error.message);
        } finally { remove.disabled = false; }
      };
      card.append(remove);
      content.append(card);
    }
  }

  function addRow(card, label, value) {
    const row = element('div', '', 'record-row');
    row.append(element('span', label), element('strong', value));
    card.append(row);
  }

  function renderRecords(key, rows) {
    const empty = { workouts: 'Тренировок пока нет.', measurements: 'Замеров пока нет.', meals: 'Записей о питании пока нет.' };
    if (!rows.length) content.append(element('p', empty[key], 'coach-muted'));
    const limits = { workouts: 90, measurements: 100, meals: 200 };
    if (rows.length === limits[key]) content.append(element('p', 'Показаны последние записи: ' + rows.length, 'coach-muted'));
    let mealDate;
    let card;
    for (const entry of rows) {
      const day = key === 'meals' ? new Date(entry.eaten_at).toLocaleDateString('ru-RU', { dateStyle: 'long' }) : dateLabel(entry.date);
      if (key !== 'meals' || day !== mealDate) {
        mealDate = day;
        card = element('article', '', 'card');
        card.append(element('h3', day));
        content.append(card);
      }
      if (key === 'workouts') {
        if (!entry.sets.length) card.append(element('p', 'Нет записанных подходов', 'coach-muted'));
        for (const set of entry.sets) addRow(card, set.name, Number(set.weight) + ' кг × ' + set.reps);
      }
      if (key === 'measurements') {
        for (const [field, label] of Object.entries(measurements)) {
          if (entry[field] === null || entry[field] === undefined) continue;
          const unit = field === 'weight_kg' ? 'кг' : field === 'body_fat_pct' ? '%' : 'см';
          addRow(card, label, Number(entry[field]).toLocaleString('ru-RU') + ' ' + unit);
        }
      }
      if (key === 'meals') {
        addRow(card, entry.name, Number(entry.calories) + ' ккал');
        card.append(element('p', `Б ${Number(entry.protein)} г · Ж ${Number(entry.fat)} г · У ${Number(entry.carbs)} г`, 'coach-muted'));
      }
    }
  }

  function assignmentEndpoint(target) {
    return '/api/coaching/trainees/' + encodeURIComponent(target) + '/assignments';
  }

  function workoutUrl(target, id) {
    const params = new URLSearchParams({ trainee: target });
    if (id) params.set('id', id);
    return '/workout.html?' + params;
  }

  async function openPanel(key) {
    const version = ++requestVersion;
    const client = selected;
    activeTab = key;
    for (const button of byId('client-tabs').children) {
      button.setAttribute('aria-pressed', String(button.dataset.panel === key));
    }
    content.replaceChildren();
    if (key === 'assessments') return renderAssessments(client);
    if (key !== 'workouts' && !client.share_details) {
      content.append(element('p', 'Подопечный может открыть доступ к замерам и питанию в своём профиле.', 'coach-muted'));
      return;
    }
    content.append(element('p', 'Загрузка…', 'coach-muted'));
    try {
      const endpoint = '/api/coaching/trainees/' + encodeURIComponent(client.id);
      if (key === 'workouts') {
        const manualTargets = client.records.map(record => 'assessment:' + record.id);
        const target = client.id || manualTargets[0];
        const [assignedPlans, manualPlans, history] = await Promise.all([
          client.id ? api.get(assignmentEndpoint(client.id)) : [],
          Promise.all(manualTargets.map(async target => {
            const plans = await api.get(assignmentEndpoint(target));
            return (plans || []).map(plan => ({ ...plan, target }));
          })),
          client.connected ? api.get(endpoint + '/workouts') : []
        ]);
        if (version !== requestVersion || !assignedPlans || !history) return;
        content.replaceChildren();
        const create = element('a', '+ Новая тренировка', 'btn-primary');
        create.href = workoutUrl(target);
        content.append(create);
        const plans = [
          ...assignedPlans.map(plan => ({ ...plan, target: client.id })),
          ...manualPlans.flat()
        ].sort((a, b) => b.date.localeCompare(a.date));
        if (plans.length) {
          content.append(element('h3', 'Тренировки от тренера'));
          for (const plan of plans) {
            const card = element('article', '', 'card');
            card.append(element('h3', plan.title), element('p', dateLabel(plan.date) + ' · ' + plan.exercise_count + ' упр.', 'coach-muted'));
            if (String(plan.target).startsWith('assessment:')) {
              card.append(element('p', 'Видна только тренеру', 'coach-muted'));
            }
            const edit = element('a', 'Редактировать', 'btn-outline');
            edit.href = workoutUrl(plan.target, plan.id);
            card.append(edit);
            content.append(card);
          }
        } else {
          content.append(element('p', 'Тренировок пока нет.', 'coach-muted'));
        }
        if (client.connected) {
          content.append(element('h3', 'История подопечного'));
          renderRecords('workouts', history);
        }
        return;
      }
      const data = await api.get(endpoint + (key === 'workouts' ? '/workouts' : '/details'));
      if (version !== requestVersion || !data) return;
      content.replaceChildren();
      renderRecords(key, key === 'workouts' ? data : data[key]);
    } catch (error) {
      if (version === requestVersion) content.replaceChildren(element('p', error.message, 'coach-muted'));
    }
  }

  byId('coach-back').onclick = () => {
    if (selected) closeClient();
    else location.href = '/profile.html';
  };
  byId('new-client').onclick = event => {
    event.preventDefault();
    location.href = draftUrl();
  };
  search.oninput = renderDirectory;
  async function init() {
    const profile = await api.get('/api/me');
    if (!profile) return;
    if (profile.role !== 'coach') {
      location.replace('/profile.html');
      return;
    }
    await loadDirectory();
    status.hidden = true;
    directory.hidden = false;
    const traineeId = new URLSearchParams(location.search).get('trainee');
    const client = traineeId && clients.find(entry => String(entry.id) === traineeId ||
      entry.records.some(record => 'assessment:' + record.id === traineeId));
    if (client) {
      openClient(client);
      openPanel('workouts');
    }
  }
  init().catch(error => { status.textContent = error.message; });
})();
