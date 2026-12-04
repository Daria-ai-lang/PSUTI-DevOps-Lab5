(() => {
  const state = {
    events: [],
    selectedEvent: null,
    lastRunResults: [],
    lastCreatedReservationIds: [],
    activeFilter: 'all',
    history: [],
    isRunning: false,
  };

  const el = {
    healthBadge: document.getElementById('healthBadge'),
    healthText: document.getElementById('healthText'),
    globalAlert: document.getElementById('globalAlert'),
    eventSelect: document.getElementById('eventSelect'),
    refreshEventsBtn: document.getElementById('refreshEventsBtn'),
    eventInfo: document.getElementById('eventInfo'),
    infoTitle: document.getElementById('infoTitle'),
    infoDetails: document.getElementById('infoDetails'),
    infoPrice: document.getElementById('infoPrice'),
    statQuota: document.getElementById('statQuota'),
    statSold: document.getElementById('statSold'),
    statAvailable: document.getElementById('statAvailable'),
    statOccupancy: document.getElementById('statOccupancy'),
    occupancyBar: document.getElementById('occupancyBar'),
    targetRemainingInput: document.getElementById('targetRemainingInput'),
    setRemainingBtn: document.getElementById('setRemainingBtn'),
    newEventQuotaInput: document.getElementById('newEventQuotaInput'),
    createTestEventBtn: document.getElementById('createTestEventBtn'),
    concurrencyInput: document.getElementById('concurrencyInput'),
    quantityInput: document.getElementById('quantityInput'),
    idempotencyMode: document.getElementById('idempotencyMode'),
    runTestBtn: document.getElementById('runTestBtn'),
    rollbackLastBtn: document.getElementById('rollbackLastBtn'),
    resultsSection: document.getElementById('resultsSection'),
    runDurationBadge: document.getElementById('runDurationBadge'),
    quotaVerdict: document.getElementById('quotaVerdict'),
    kpiTotal: document.getElementById('kpiTotal'),
    kpiSuccess: document.getElementById('kpiSuccess'),
    kpiSuccessTickets: document.getElementById('kpiSuccessTickets'),
    kpiRejected: document.getElementById('kpiRejected'),
    kpiRejectedHint: document.getElementById('kpiRejectedHint'),
    kpiQuotaState: document.getElementById('kpiQuotaState'),
    kpiRemainingDelta: document.getElementById('kpiRemainingDelta'),
    invariantChecksBody: document.getElementById('invariantChecksBody'),
    requestsTableBody: document.getElementById('requestsTableBody'),
    countAll: document.getElementById('countAll'),
    countSuccess: document.getElementById('countSuccess'),
    countRejected: document.getElementById('countRejected'),
    historySection: document.getElementById('historySection'),
    historyTableBody: document.getElementById('historyTableBody'),
    clearHistoryBtn: document.getElementById('clearHistoryBtn'),
  };

  function generateUUID() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    const bytes = new Uint8Array(16);
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < 16; i += 1) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showAlert(message, type = 'info') {
    if (!message) {
      el.globalAlert.classList.add('hidden');
      return;
    }
    el.globalAlert.textContent = message;
    el.globalAlert.className = `alert alert-${type}`;
  }

  function formatDateTime(isoString) {
    try {
      return new Intl.DateTimeFormat('ru-RU', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(isoString));
    } catch {
      return isoString;
    }
  }

  async function apiFetch(url, options = {}) {
    const response = await fetch(url, options);
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    return { response, data };
  }

  async function checkHealth() {
    try {
      const { response } = await apiFetch('/health/ready');
      if (response.ok) {
        el.healthBadge.className = 'health-badge health-ok';
        el.healthText.textContent = 'Бэкенд готов (PostgreSQL + PostGIS)';
        return true;
      }
      el.healthBadge.className = 'health-badge health-error';
      el.healthText.textContent = `Бэкенд запускается (HTTP ${response.status})`;
      return false;
    } catch {
      el.healthBadge.className = 'health-badge health-error';
      el.healthText.textContent = 'Нет связи с бэкендом';
      return false;
    }
  }

  async function fetchAllPublishedEvents() {
    const all = [];
    let page = 1;
    const pageSize = 100;

    while (true) {
      const { response, data } = await apiFetch(
        `/api/v1/events?status=published&page=${page}&page_size=${pageSize}&include=venue,artist`
      );
      if (!response.ok) {
        const msg = data?.error?.message || `HTTP ${response.status}`;
        throw new Error(`Не удалось загрузить мероприятия: ${msg}`);
      }
      all.push(...(data.data || []));
      if (!data.meta || page * pageSize >= data.meta.total) {
        break;
      }
      page += 1;
    }

    // Сортируем так, чтобы мероприятия с малым ненулевым остатком были вверху списка
    all.sort((a, b) => {
      const aZero = a.available_tickets === 0 ? 1 : 0;
      const bZero = b.available_tickets === 0 ? 1 : 0;
      if (aZero !== bZero) return aZero - bZero;
      if (a.available_tickets !== b.available_tickets) {
        return a.available_tickets - b.available_tickets;
      }
      return a.title.localeCompare(b.title, 'ru');
    });

    return all;
  }

  async function fetchEventById(eventId) {
    const { response, data } = await apiFetch(
      `/api/v1/events/${encodeURIComponent(eventId)}?include=venue,artist`
    );
    if (!response.ok) {
      throw new Error(data?.error?.message || `Ошибка получения события (HTTP ${response.status})`);
    }
    return data;
  }

  async function fetchConfirmedReservationsTotal(eventId) {
    let page = 1;
    const pageSize = 100;
    let totalTickets = 0;
    let totalCount = 0;

    while (true) {
      const { response, data } = await apiFetch(
        `/api/v1/reservations?event_id=${encodeURIComponent(eventId)}&status=confirmed&page=${page}&page_size=${pageSize}`
      );
      if (!response.ok) {
        throw new Error(data?.error?.message || `Ошибка загрузки бронирований (HTTP ${response.status})`);
      }
      const items = data.data || [];
      for (const item of items) {
        totalTickets += Number(item.quantity || 0);
      }
      totalCount = data.meta?.total ?? totalCount + items.length;
      if (!data.meta || page * pageSize >= data.meta.total) {
        break;
      }
      page += 1;
    }

    return { totalTickets, totalCount };
  }

  function renderEventSelect(preserveId = null) {
    const currentId = preserveId || el.eventSelect.value;
    el.eventSelect.innerHTML = '';

    if (state.events.length === 0) {
      el.eventSelect.innerHTML = '<option value="">Нет опубликованных мероприятий</option>';
      el.eventSelect.disabled = true;
      el.runTestBtn.disabled = true;
      el.eventInfo.classList.add('hidden');
      return;
    }

    for (const ev of state.events) {
      const option = document.createElement('option');
      option.value = ev.id;
      const statusMark = ev.available_tickets === 0
        ? 'РАСПРОДАНО'
        : ev.available_tickets <= 5
          ? `ПОСЛЕДНИЕ ${ev.available_tickets}`
          : `свободно ${ev.available_tickets}`;
      option.textContent = `${ev.title} — ${statusMark} (продано ${ev.sold_tickets} из ${ev.ticket_quota})`;
      el.eventSelect.appendChild(option);
    }

    const exists = state.events.some((ev) => ev.id === currentId);
    el.eventSelect.value = exists ? currentId : state.events[0].id;
    el.eventSelect.disabled = false;
    el.runTestBtn.disabled = state.isRunning;

    const selected = state.events.find((ev) => ev.id === el.eventSelect.value);
    renderSelectedEvent(selected);
  }

  function renderSelectedEvent(ev) {
    state.selectedEvent = ev || null;
    if (!ev) {
      el.eventInfo.classList.add('hidden');
      return;
    }

    el.eventInfo.classList.remove('hidden');
    el.infoTitle.textContent = ev.title;

    const venueName = ev.venue ? `${ev.venue.name} (вместимость: ${ev.venue.capacity})` : 'Площадка не указана';
    const artistName = ev.artist ? ev.artist.name : 'Исполнитель не указан';
    el.infoDetails.textContent = `${artistName} • ${venueName} • ${formatDateTime(ev.starts_at)}`;
    el.infoPrice.textContent = ev.price_rub === 0 ? 'Бесплатно' : `${ev.price_rub.toLocaleString('ru-RU')} ₽`;

    el.statQuota.textContent = ev.ticket_quota;
    el.statSold.textContent = ev.sold_tickets;
    el.statAvailable.textContent = ev.available_tickets;
    const pct = Number(ev.occupancy_percent ?? 0).toFixed(1);
    el.statOccupancy.textContent = `${pct}%`;

    const clampedPct = Math.max(0, Math.min(100, Number(ev.occupancy_percent ?? 0)));
    el.occupancyBar.style.width = `${clampedPct}%`;
    el.occupancyBar.className = 'progress-fill';
    if (ev.available_tickets === 0) {
      el.occupancyBar.classList.add('full');
    } else if (ev.available_tickets <= 5) {
      el.occupancyBar.classList.add('low');
    }
  }

  async function loadEvents(preserveId = null) {
    showAlert('');
    el.refreshEventsBtn.disabled = true;
    try {
      const ready = await checkHealth();
      if (!ready) {
        showAlert('Бэкенд ещё инициализирует базу данных. Подождите пару секунд и нажмите «Обновить список».', 'info');
      }
      state.events = await fetchAllPublishedEvents();
      renderEventSelect(preserveId);
    } catch (err) {
      showAlert(err.message, 'error');
      el.eventSelect.innerHTML = '<option value="">Ошибка загрузки</option>';
      el.eventSelect.disabled = true;
      el.runTestBtn.disabled = true;
    } finally {
      el.refreshEventsBtn.disabled = false;
    }
  }

  async function setTargetRemainingTickets() {
    if (!state.selectedEvent) return;
    const target = Number.parseInt(el.targetRemainingInput.value, 10);
    if (!Number.isInteger(target) || target < 1 || target > 50) {
      showAlert('Укажите желаемый остаток билетов от 1 до 50.', 'error');
      return;
    }

    el.setRemainingBtn.disabled = true;
    showAlert('');
    try {
      const fresh = await fetchEventById(state.selectedEvent.id);
      const newQuota = fresh.sold_tickets + target;
      const maxCapacity = fresh.venue?.capacity;
      if (maxCapacity && newQuota > maxCapacity) {
        throw new Error(`Новая квота (${newQuota}) превышает вместимость площадки (${maxCapacity}).`);
      }

      const { response, data } = await apiFetch(`/api/v1/events/${encodeURIComponent(fresh.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticket_quota: newQuota }),
      });

      if (!response.ok) {
        throw new Error(data?.error?.message || `Ошибка обновления квоты (HTTP ${response.status})`);
      }

      await loadEvents(fresh.id);
      showAlert(
        `Квота события «${fresh.title}» обновлена до ${newQuota}. Сейчас свободно ровно ${target} билет(ов).`,
        'success'
      );
    } catch (err) {
      showAlert(err.message, 'error');
    } finally {
      el.setRemainingBtn.disabled = false;
    }
  }

  async function createTestEvent() {
    const quota = Number.parseInt(el.newEventQuotaInput.value, 10);
    if (!Number.isInteger(quota) || quota < 1 || quota > 50) {
      showAlert('Укажите квоту для тестового события от 1 до 50.', 'error');
      return;
    }

    el.createTestEventBtn.disabled = true;
    showAlert('');
    try {
      const [artistsRes, venuesRes] = await Promise.all([
        apiFetch('/api/v1/artists?page=1&page_size=10'),
        apiFetch('/api/v1/venues?page=1&page_size=10'),
      ]);

      const artist = artistsRes.data?.data?.[0];
      const venue = (venuesRes.data?.data || []).find((v) => v.capacity >= quota);
      if (!artist || !venue) {
        throw new Error('В базе нет подходящего исполнителя или площадки для создания события.');
      }

      const now = new Date();
      const start = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
      const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);
      const stamp = new Intl.DateTimeFormat('ru-RU', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).format(now);

      const payload = {
        title: `Тест гонки бронирований (${stamp})`,
        description: 'Тестовое мероприятие для проверки одновременного бронирования последних билетов (Вариант 19)',
        artist_id: artist.id,
        venue_id: venue.id,
        genre_code: 'concert',
        starts_at: start.toISOString(),
        ends_at: end.toISOString(),
        price_rub: 1000,
        age_rating: 12,
        ticket_quota: quota,
        status: 'published',
        tags: ['concurrency-test', 'lab5'],
      };

      const { response, data } = await apiFetch('/api/v1/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        throw new Error(data?.error?.message || `Ошибка создания события (HTTP ${response.status})`);
      }

      await loadEvents(data.id);
      showAlert(`Создано тестовое событие «${data.title}» с квотой ${quota} билет(ов).`, 'success');
    } catch (err) {
      showAlert(err.message, 'error');
    } finally {
      el.createTestEventBtn.disabled = false;
    }
  }

  async function sendReservationRequest(index, eventId, quantity, idempotencyKey) {
    const startedAt = performance.now();
    try {
      const response = await fetch('/api/v1/reservations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify({
          event_id: eventId,
          quantity,
        }),
      });
      const elapsedMs = Math.round(performance.now() - startedAt);
      let data = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }

      const success = response.status === 201;
      return {
        index,
        idempotencyKey,
        quantity,
        httpStatus: response.status,
        success,
        reservationId: success ? data?.id : null,
        code: success ? 'CONFIRMED' : (data?.error?.code || 'HTTP_ERROR'),
        message: success
          ? `Бронь создана (${data?.total_price_rub ?? 0} ₽)`
          : (data?.error?.message || `Запрос отклонён (HTTP ${response.status})`),
        elapsedMs,
      };
    } catch (err) {
      const elapsedMs = Math.round(performance.now() - startedAt);
      return {
        index,
        idempotencyKey,
        quantity,
        httpStatus: 'ERR',
        success: false,
        reservationId: null,
        code: 'NETWORK_ERROR',
        message: err?.message || 'Сетевая ошибка',
        elapsedMs,
      };
    }
  }

  function renderRequestsTable() {
    const filtered = state.lastRunResults.filter((item) => {
      if (state.activeFilter === 'success') return item.success;
      if (state.activeFilter === 'rejected') return !item.success;
      return true;
    });

    if (filtered.length === 0) {
      el.requestsTableBody.innerHTML = '<tr><td colspan="8">Нет запросов по выбранному фильтру.</td></tr>';
      return;
    }

    el.requestsTableBody.innerHTML = filtered
      .map((r) => {
        const rowClass = r.success ? 'row-success' : 'row-rejected';
        const pillClass = r.success ? 'pill-success' : 'pill-fail';
        const statusLabel = r.success ? 'Успешно' : 'Отклонён';
        const shortKey = `${r.idempotencyKey.slice(0, 8)}…`;
        const codeOrId = r.success && r.reservationId
          ? `<span class="mono" title="${escapeHtml(r.reservationId)}">${escapeHtml(r.reservationId.slice(0, 8))}…</span>`
          : `<span class="mono">${escapeHtml(r.code)}</span>`;

        return `
          <tr class="${rowClass}">
            <td><strong>#${r.index}</strong></td>
            <td class="mono" title="${escapeHtml(r.idempotencyKey)}">${escapeHtml(shortKey)}</td>
            <td>${r.quantity}</td>
            <td><strong>${escapeHtml(r.httpStatus)}</strong></td>
            <td><span class="pill ${pillClass}">${statusLabel}</span></td>
            <td>${codeOrId}</td>
            <td>${escapeHtml(r.message)}</td>
            <td>${r.elapsedMs} мс</td>
          </tr>
        `;
      })
      .join('');
  }

  function renderHistory() {
    if (state.history.length === 0) {
      el.historySection.classList.add('hidden');
      return;
    }
    el.historySection.classList.remove('hidden');
    el.historyTableBody.innerHTML = state.history
      .map((item) => {
        const badge = item.allPassed
          ? '<span class="pill pill-success">Соблюдена</span>'
          : '<span class="pill pill-fail">Нарушена</span>';
        return `
          <tr>
            <td>${escapeHtml(item.time)}</td>
            <td>${escapeHtml(item.eventTitle)}</td>
            <td>${item.totalRequests} × ${item.quantity}</td>
            <td><strong>${item.successCount}</strong></td>
            <td><strong>${item.rejectedCount}</strong></td>
            <td>${item.availBefore} → ${item.availAfter}</td>
            <td>${item.soldAfter} / ${item.quota}</td>
            <td>${badge}</td>
          </tr>
        `;
      })
      .join('');
  }

  async function runConcurrencyTest() {
    if (state.isRunning || !state.selectedEvent) return;

    const concurrency = Number.parseInt(el.concurrencyInput.value, 10);
    const quantity = Number.parseInt(el.quantityInput.value, 10);
    const mode = el.idempotencyMode.value;

    if (!Number.isInteger(concurrency) || concurrency < 2 || concurrency > 50) {
      showAlert('Количество одновременных запросов должно быть от 2 до 50.', 'error');
      return;
    }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
      showAlert('Количество билетов в одном запросе должно быть от 1 до 10.', 'error');
      return;
    }

    state.isRunning = true;
    el.runTestBtn.disabled = true;
    el.runTestBtn.textContent = `Отправка ${concurrency} одновременных запросов...`;
    showAlert('');

    try {
      const eventId = state.selectedEvent.id;
      const before = await fetchEventById(eventId);

      const sharedKey = mode === 'shared' ? generateUUID() : null;
      const batchStart = performance.now();

      const tasks = Array.from({ length: concurrency }, (_, i) => {
        const key = sharedKey || generateUUID();
        return sendReservationRequest(i + 1, eventId, quantity, key);
      });

      const results = await Promise.all(tasks);
      const totalBatchMs = Math.round(performance.now() - batchStart);

      const [after, confirmedSummary] = await Promise.all([
        fetchEventById(eventId),
        fetchConfirmedReservationsTotal(eventId),
      ]);

      const successItems = results.filter((r) => r.success);
      const rejectedItems = results.filter((r) => !r.success);

      // Уникальные ID созданных броней (учитывает и режим повторного Idempotency-Key)
      const uniqueReservationMap = new Map();
      for (const item of successItems) {
        if (item.reservationId) {
          uniqueReservationMap.set(item.reservationId, item.quantity);
        }
      }
      const uniqueCreatedIds = Array.from(uniqueReservationMap.keys());
      const uniqueBookedTickets = Array.from(uniqueReservationMap.values()).reduce((acc, q) => acc + q, 0);
      const soldDelta = after.sold_tickets - before.sold_tickets;

      // Инварианты проверки квоты
      const checks = [
        {
          name: 'Квота не превышена (sold_tickets ≤ ticket_quota)',
          details: `Продано: ${after.sold_tickets}, Квота: ${after.ticket_quota}`,
          passed: after.sold_tickets <= after.ticket_quota,
        },
        {
          name: 'Точный учёт успешных бронирований (Δ sold = сумма уникальных броней)',
          details: `Прирост в БД: +${soldDelta} бил., уникальных успешных броней: ${uniqueCreatedIds.length} (+${uniqueBookedTickets} бил.)`,
          passed: soldDelta === uniqueBookedTickets,
        },
        {
          name: 'Отсутствие отрицательного остатка и баланс квоты',
          details: `Свободно: ${after.available_tickets}, Продано + Свободно = ${after.sold_tickets + after.available_tickets} (квота ${after.ticket_quota})`,
          passed: after.available_tickets >= 0 && after.sold_tickets + after.available_tickets === after.ticket_quota,
        },
        {
          name: 'Сверка с таблицей подтверждённых бронирований (/api/v1/reservations)',
          details: `Сумма по записям бронирований: ${confirmedSummary.totalTickets} бил. (${confirmedSummary.totalCount} броней), в событии: ${after.sold_tickets} бил.`,
          passed: confirmedSummary.totalTickets === after.sold_tickets,
        },
      ];

      const allPassed = checks.every((c) => c.passed);

      // Обновляем состояние
      state.lastRunResults = results;
      state.lastCreatedReservationIds = uniqueCreatedIds;
      state.activeFilter = 'all';

      // Обновляем UI результатов
      el.resultsSection.classList.remove('hidden');
      el.runDurationBadge.textContent = `Общее время пачки: ${totalBatchMs} мс`;

      if (allPassed) {
        el.quotaVerdict.className = 'verdict-banner verdict-pass';
        el.quotaVerdict.textContent =
          `✅ КВОТА СОБЛЮДЕНА: продано ${after.sold_tickets} из ${after.ticket_quota} билетов (перепродажа не допущена). ` +
          `Успешно: ${successItems.length}, отклонено: ${rejectedItems.length}.`;
      } else {
        el.quotaVerdict.className = 'verdict-banner verdict-fail';
        el.quotaVerdict.textContent =
          `❌ ОБНАРУЖЕНО НАРУШЕНИЕ ИНВАРИАНТОВ КВОТЫ! Проверьте таблицу проверок ниже.`;
      }

      el.kpiTotal.textContent = results.length;
      el.kpiSuccess.textContent = successItems.length;
      el.kpiSuccessTickets.textContent =
        mode === 'shared' && successItems.length > 1
          ? `${uniqueBookedTickets} бил. (идемпотентный повтор)`
          : `${uniqueBookedTickets} билет(ов) забронировано`;
      el.kpiRejected.textContent = rejectedItems.length;

      const insufficientCount = rejectedItems.filter((r) => r.code === 'INSUFFICIENT_TICKETS').length;
      el.kpiRejectedHint.textContent =
        insufficientCount > 0
          ? `из них ${insufficientCount} — INSUFFICIENT_TICKETS`
          : rejectedItems.length === 0
            ? 'билетов хватило на всех'
            : 'отклонено сервером';

      el.kpiQuotaState.textContent = `${after.sold_tickets} / ${after.ticket_quota}`;
      el.kpiRemainingDelta.textContent = `Остаток: ${before.available_tickets} → ${after.available_tickets}`;

      el.invariantChecksBody.innerHTML = checks
        .map((c) => `
          <tr>
            <td><strong>${escapeHtml(c.name)}</strong></td>
            <td>${escapeHtml(c.details)}</td>
            <td>
              <span class="pill ${c.passed ? 'pill-success' : 'pill-fail'}">
                ${c.passed ? 'ПРОЙДЕНО' : 'ОШИБКА'}
              </span>
            </td>
          </tr>
        `)
        .join('');

      el.countAll.textContent = results.length;
      el.countSuccess.textContent = successItems.length;
      el.countRejected.textContent = rejectedItems.length;

      document.querySelectorAll('.filter-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.filter === 'all');
      });
      renderRequestsTable();

      if (uniqueCreatedIds.length > 0) {
        el.rollbackLastBtn.classList.remove('hidden');
        el.rollbackLastBtn.textContent = `Отменить брони последнего запуска (${uniqueCreatedIds.length})`;
      } else {
        el.rollbackLastBtn.classList.add('hidden');
      }

      state.history.unshift({
        time: new Intl.DateTimeFormat('ru-RU', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }).format(new Date()),
        eventTitle: after.title,
        totalRequests: concurrency,
        quantity,
        successCount: successItems.length,
        rejectedCount: rejectedItems.length,
        availBefore: before.available_tickets,
        availAfter: after.available_tickets,
        soldAfter: after.sold_tickets,
        quota: after.ticket_quota,
        allPassed,
      });
      renderHistory();

      // Обновляем список событий и карточку текущего события
      await loadEvents(eventId);
    } catch (err) {
      showAlert(`Ошибка выполнения теста: ${err.message}`, 'error');
    } finally {
      state.isRunning = false;
      el.runTestBtn.disabled = !state.selectedEvent;
      el.runTestBtn.textContent = 'Запустить одновременное бронирование';
    }
  }

  async function rollbackLastReservations() {
    if (state.lastCreatedReservationIds.length === 0) return;

    el.rollbackLastBtn.disabled = true;
    showAlert('');
    try {
      const ids = [...state.lastCreatedReservationIds];
      const results = await Promise.all(
        ids.map((id) =>
          apiFetch(`/api/v1/reservations/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'cancelled' }),
          })
        )
      );
      const cancelled = results.filter((r) => r.response.ok).length;
      state.lastCreatedReservationIds = [];
      el.rollbackLastBtn.classList.add('hidden');
      await loadEvents(state.selectedEvent?.id);
      showAlert(`Отменено бронирований: ${cancelled}. Билеты возвращены в свободную продажу.`, 'success');
    } catch (err) {
      showAlert(`Ошибка отмены бронирований: ${err.message}`, 'error');
    } finally {
      el.rollbackLastBtn.disabled = false;
    }
  }

  // Привязка обработчиков
  el.eventSelect.addEventListener('change', () => {
    const selected = state.events.find((ev) => ev.id === el.eventSelect.value);
    renderSelectedEvent(selected);
  });

  el.refreshEventsBtn.addEventListener('click', () => {
    loadEvents(state.selectedEvent?.id);
  });

  el.setRemainingBtn.addEventListener('click', setTargetRemainingTickets);
  el.createTestEventBtn.addEventListener('click', createTestEvent);
  el.runTestBtn.addEventListener('click', runConcurrencyTest);
  el.rollbackLastBtn.addEventListener('click', rollbackLastReservations);

  document.querySelectorAll('.filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeFilter = btn.dataset.filter;
      document.querySelectorAll('.filter-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      renderRequestsTable();
    });
  });

  el.clearHistoryBtn.addEventListener('click', () => {
    state.history = [];
    renderHistory();
  });

  // Инициализация
  loadEvents();
})();
