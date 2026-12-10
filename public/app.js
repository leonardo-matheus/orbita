'use strict';

const byId = (id) => document.getElementById(id);
const categories = {
    home: ['Início', 'Início'],
    all: ['Tudo', 'Todos os itens'],
    movie: ['Filme', 'Filmes'],
    series: ['Série', 'Séries'],
    game: ['Jogo', 'Jogos'],
    other: ['Outros', 'Outros'],
};
const statuses = {
    downloaded: ['Disponível', 'ready'],
    waiting_files_selection: ['Selecionar arquivos', 'pending'],
    magnet_conversion: ['Lendo magnet', 'active'],
    queued: ['Na fila', 'active'],
    downloading: ['Baixando', 'active'],
    compressing: ['Compactando', 'active'],
    uploading: ['Processando', 'active'],
    magnet_error: ['Magnet inválido', 'error'],
    error: ['Erro', 'error'],
    virus: ['Arquivo bloqueado', 'error'],
    dead: ['Sem fontes', 'error'],
};
const statusFor = (item) => statuses[item.status] ?? ['Desconhecido', 'unknown'];
const state = { session: null, items: [], category: 'home', view: 'catalog', page: 1, synced: false, busy: false, epoch: 0 };
const dialog = byId('dialog');
const dialogContent = byId('dialog-content');
let toastTimer;
let dialogVersion = 0;

function element(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = value;
    return node;
}

function action(label, callback, style = 'neutral') {
    const button = element('button', 'button ' + style, label);
    button.type = 'button';
    button.addEventListener('click', callback);
    return button;
}

function showMessage(id, message) {
    byId(id).textContent = message;
    byId(id).hidden = !message;
}

async function api(action, { id, body } = {}) {
    const params = new URLSearchParams({ action });
    if (id) params.set('id', id);
    const headers = {};
    const request = { headers, cache: 'no-store' };
    if (body !== undefined) {
        request.method = 'POST';
        headers['X-CSRF-Token'] = state.session.csrf;
        if (body instanceof FormData) {
            request.body = body;
        } else {
            headers['Content-Type'] = 'application/json';
            request.body = JSON.stringify(body);
        }
    }
    const epoch = state.epoch;
    const response = await fetch('api.php?' + params, request);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        if (response.status === 401 && action !== 'login' && epoch === state.epoch) {
            showSession({ authenticated: false, configured: true, csrf: '' });
            try {
                showSession(await api('session'));
                showMessage('login-error', 'Sua sessão expirou. Entre novamente.');
            } catch {
                showMessage('login-error', 'Falha ao renovar a sessão. Recarregue a página.');
            }
        }
        throw Object.assign(new Error(data.error ?? 'Não foi possível acessar o painel.'), { status: response.status });
    }
    return data;
}

function showSession(session) {
    state.session = session;
    state.epoch++;
    byId('app').hidden = !session.authenticated;
    byId('login').hidden = session.authenticated;
    byId('boot').hidden = true;
    if (session.authenticated) {
        byId('username').textContent = session.user;
        byId('initial').textContent = session.user.slice(0, 1).toUpperCase();
        void sync();
    } else {
        if (dialog.open) dialog.close();
        showMessage('toast', '');
        state.items = [];
        state.synced = false;
        state.busy = false;
        byId('refresh').disabled = false;
        setView('catalog');
        setCategory('home');
        render();
        showMessage('login-error', session.configured ? '' : 'Configure o acesso no servidor para continuar.');
        byId('login-form').querySelector('button').disabled = !session.configured;
    }
}

function normalize(value) {
    return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-BR');
}

function formatSize(bytes) {
    if (bytes <= 0) return '—';
    const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
    const unit = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return new Intl.NumberFormat('pt-BR', { maximumFractionDigits: unit ? 1 : 0 })
        .format(bytes / 1024 ** unit) + ' ' + units[unit];
}

function setCategory(category) {
    state.category = category;
    state.page = 1;
    for (const button of document.querySelectorAll('.nav-item')) {
        const selected = button.dataset.category === category;
        button.classList.toggle('active', selected);
        if (selected) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
    }
    byId('breadcrumb-category').textContent = ['home', 'all'].includes(category) ? categories[category][0] : categories[category][1];
}

function setView(view) {
    state.view = view;
    state.page = 1;
    for (const button of byId('view-switch').querySelectorAll('button')) {
        button.setAttribute('aria-pressed', button.dataset.view === view);
    }
}

function empty(title, description) {
    const wrapper = element('div', 'empty');
    const decoration = element('span', 'tile stat-total');
    decoration.append(element('span', 'icon folder'));
    decoration.setAttribute('aria-hidden', 'true');
    wrapper.append(decoration, element('h3', '', title), element('p', '', description));
    return wrapper;
}

function itemActions(item, group) {
    const actions = element('div', 'row-actions');
    actions.append(action('Editar', () => openEdit(item)), action(
        group === 'ready' ? 'Baixar' : group === 'pending' ? 'Selecionar' : 'Detalhes',
        () => openDetails(item.id, item.title)
    ));
    return actions;
}

function progressBar(item) {
    const bar = element('progress', 'progress');
    bar.setAttribute('aria-label', 'Progresso do torrent');
    bar.max = 100;
    bar.value = item.progress;
    return bar;
}

function card(item) {
    const category = categories[item.category] ?? categories.other;
    const [status, group] = statusFor(item);
    const itemText = element('div', 'row-text');
    const title = element('h3', '', item.title || 'Torrent sem título');
    itemText.append(title, element('small', '', [category[0], formatSize(item.bytes), ...item.tags].join(' · ')));
    const itemStatus = element('div', 'card-status');
    itemStatus.append(element('span', 'status-badge ' + group, group === 'active' && item.progress
        ? status + ' ' + Math.round(item.progress) + '%' : status));
    if (group === 'active' && item.progress > 0) {
        itemStatus.append(progressBar(item));
    }
    const card = element('article', 'library-card');
    const footer = element('div', 'card-footer');
    footer.append(itemStatus, itemActions(item, group));
    card.append(itemText, footer);
    return card;
}

function transfer(item) {
    const [status, group] = statusFor(item);
    const title = element('div', 'row-text transfer-title');
    title.append(element('h3', '', item.title || 'Torrent sem título'));
    title.append(element('small', '', [categories[item.category][0], formatSize(item.bytes), ...item.tags].join(' · ')));
    const stateColumn = element('div', 'transfer-state');
    stateColumn.append(element('span', 'status-badge ' + group, status));
    const progress = element('div', 'transfer-progress');
    progress.append(element('span', '', Math.round(item.progress) + '%'));
    if (item.speed > 0) progress.append(element('small', '', formatSize(item.speed) + '/s'));
    progress.append(progressBar(item));
    const row = element('article', 'transfer-row');
    row.append(title, stateColumn, progress, itemActions(item, group));
    return row;
}

function shelves(rows, counts) {
    const collections = element('div', 'card-grid collection-grid');
    for (const category of ['movie', 'series', 'game', 'other']) {
        const tile = action('', () => {
            setCategory(category);
            render();
            byId('search').focus();
        }, 'collection-tile cover ' + category);
        const count = counts[category];
        const text = element('span', 'collection-text');
        text.append(element('strong', '', categories[category][1]),
            element('small', '', count.toLocaleString('pt-BR') + (count === 1 ? ' item' : ' itens')));
        tile.append(text);
        collections.append(tile);
    }
    const section = element('section', 'shelf');
    section.setAttribute('aria-labelledby', 'shelf-title');
    const title = element('h2', '', byId('sort').selectedOptions[0].textContent);
    title.id = 'shelf-title';
    const grid = element('div', 'card-grid');
    grid.append(...rows.slice(0, 8).map(card));
    section.append(title, grid);
    return [collections, section];
}

function render() {
    const status = byId('status-filter').value;
    const term = normalize(byId('search').value.trim());
    const fullLibrary = ['home', 'all'].includes(state.category);
    const rows = state.items.filter((item) => (fullLibrary || item.category === state.category)
        && (status === 'all' || statusFor(item)[1] === status)
        && (!term || normalize([item.title, item.filename, ...item.tags].join(' ')).includes(term)));
    const sorters = {
        recent: (a, b) => b.added.localeCompare(a.added),
        name: (a, b) => a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base', numeric: true }),
        size: (a, b) => b.bytes - a.bytes,
        progress: (a, b) => b.progress - a.progress,
    };
    rows.sort(sorters[byId('sort').value]);
    const counts = { all: state.items.length, movie: 0, series: 0, game: 0, other: 0 };
    for (const item of state.items) {
        counts[item.category]++;
    }
    for (const button of document.querySelectorAll('.nav-item')) {
        const count = counts[button.dataset.category];
        button.querySelector('.nav-count').textContent = state.synced && count !== undefined ? count.toLocaleString('pt-BR') : '';
    }
    byId('result-count').textContent = state.synced ? rows.length.toLocaleString('pt-BR') + (rows.length === 1 ? ' item' : ' itens') : '';
    const library = byId('library');
    const grouped = state.view === 'catalog' && state.category === 'home' && status === 'all' && !term;
    byId('collection-title').textContent = grouped ? 'Coleções' : fullLibrary
        ? (state.view === 'transfers' ? 'Torrents' : 'Todos os itens') : categories[state.category][1];
    library.className = grouped ? 'shelves' : state.view === 'transfers' ? 'transfers' : 'card-grid';
    const pages = Math.max(1, Math.ceil(rows.length / 20));
    state.page = Math.min(state.page, pages);
    byId('pagination').hidden = grouped || pages <= 1;
    byId('page-label').textContent = 'Página ' + state.page + ' de ' + pages;
    byId('previous').disabled = state.page === 1;
    byId('next').disabled = state.page === pages;
    if (!rows.length) {
        const content = !state.synced
            ? state.busy
                ? empty('Sincronizando biblioteca', 'Buscando seus torrents no Real-Debrid.')
                : empty('Biblioteca indisponível', 'Use Sincronizar para carregar os torrents da sua conta.')
            : state.items.length
                ? empty('Nenhum resultado', 'Ajuste os filtros ou procure por outro título.')
                : empty('Sua biblioteca está vazia', 'Adicione um link magnet ou envie um arquivo .torrent.');
        library.replaceChildren(content);
        return;
    }
    if (grouped) {
        library.replaceChildren(...shelves(rows, counts));
    } else {
        const page = rows.slice((state.page - 1) * 20, state.page * 20);
        library.replaceChildren(...page.map(state.view === 'transfers' ? transfer : card));
    }
}

async function sync({ quiet = false, afterCurrent = false } = {}) {
    if (!state.session?.authenticated) return;
    if (state.busy) {
        if (afterCurrent) state.syncAgain = true;
        return;
    }
    const epoch = state.epoch;
    state.busy = true;
    byId('refresh').disabled = true;
    if (!state.synced) render();
    try {
        const { items } = await api('list');
        if (epoch !== state.epoch) return;
        state.items = items;
        state.synced = true;
        byId('connection-dot').className = 'online';
        byId('connection-status').textContent = 'Conectado';
        showMessage('feedback', '');
    } catch (error) {
        if (epoch !== state.epoch) return;
        byId('connection-dot').className = 'offline';
        byId('connection-status').textContent = 'Falha ao sincronizar';
        if (!quiet || !state.synced) showMessage('feedback', error.message);
    } finally {
        if (epoch === state.epoch) {
            state.busy = false;
            byId('refresh').disabled = false;
            render();
            if (state.syncAgain) {
                state.syncAgain = false;
                void sync();
            }
        }
    }
}

function showToast(message) {
    clearTimeout(toastTimer);
    showMessage('toast', message);
    toastTimer = setTimeout(() => showMessage('toast', ''), 4200);
}

function openDialog(title, content) {
    dialogVersion++;
    byId('dialog-title').textContent = title;
    dialogContent.replaceChildren(content);
    showMessage('dialog-error', '');
    if (!dialog.open) dialog.showModal();
    return dialogVersion;
}

async function runDialog(button, work) {
    const version = dialogVersion;
    button.disabled = true;
    showMessage('dialog-error', '');
    try {
        await work(() => dialog.open && version === dialogVersion);
    } catch (error) {
        if (dialog.open && version === dialogVersion) showMessage('dialog-error', error.message);
    } finally {
        button.disabled = false;
    }
}

function downloadAnchor(download) {
    const link = element('a', 'button primary', download.filename || 'Abrir download');
    link.href = download.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
}

function openAdd() {
    const panel = element('div');
    panel.append(byId('add-template').content.cloneNode(true));
    const restore = () => openDialog('Adicionar', panel);
    restore();
    const forms = panel.querySelectorAll('[data-source]');
    const switches = panel.querySelectorAll('[data-mode]');
    const queueTemplate = panel.querySelector('.queue');
    queueTemplate.remove();
    const hosters = panel.querySelector('.hoster-directory');
    hosters.addEventListener('toggle', async () => {
        if (!hosters.open || hosters.dataset.loaded) return;
        const list = hosters.querySelector('p');
        hosters.dataset.loaded = 'true';
        list.textContent = 'Consultando serviços…';
        try {
            const { domains } = await api('hosters');
            list.textContent = domains.length ? domains.join(' · ') : 'Nenhum serviço retornado pelo Real-Debrid.';
        } catch (error) {
            delete hosters.dataset.loaded;
            list.textContent = error.message;
        }
    });
    for (const button of switches) {
        button.addEventListener('click', () => {
            for (const option of switches) option.setAttribute('aria-pressed', option === button);
            for (const form of forms) form.hidden = form.dataset.source !== button.dataset.mode;
            showMessage('dialog-error', '');
        });
    }
    for (const form of forms) {
        const queue = queueTemplate.cloneNode(true);
        const summary = queue.querySelector('.queue-summary');
        const results = queue.querySelector('.queue-list');
        const stop = queue.querySelector('.stop-queue');
        form.append(queue);
        let running = false;
        let stopped = false;
        stop.addEventListener('click', () => {
            stopped = true;
            stop.disabled = true;
        });

        form.addEventListener('submit', (event) => {
            event.preventDefault();
            if (running) return;
            const source = form.dataset.source;
            const input = source === 'upload' ? form.elements.torrent : form.elements.links;
            const entries = source === 'upload' ? Array.from(input.files)
                : [...new Set(input.value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))];
            const password = form.elements.password?.value;
            void runDialog(event.submitter, async (current) => {
                if (!entries.length) throw new Error('Adicione pelo menos um item.');
                running = true;
                stopped = false;
                input.disabled = true;
                for (const button of switches) button.disabled = true;
                if (form.elements.password) form.elements.password.disabled = true;
                queue.hidden = false;
                stop.hidden = entries.length === 1;
                stop.disabled = false;
                const rows = entries.map((entry, index) => {
                    const label = source === 'upload' ? entry.name
                        : (source === 'magnet' ? 'Magnet ' : 'Link ') + (index + 1);
                    const row = element('li', 'queue-item');
                    const status = element('small', 'queue-status', 'Na fila');
                    const actions = element('div', 'queue-actions');
                    row.append(element('strong', '', label), status, actions);
                    return { row, status, actions, done: false };
                });
                let completed = 0;
                let successful = 0;
                let singleTorrent;
                results.replaceChildren(...rows.map(({ row }) => row));
                try {
                    for (const [index, entry] of entries.entries()) {
                        if (!current() || stopped) break;
                        const row = rows[index];
                        summary.textContent = completed + ' de ' + entries.length + ' processados';
                        row.status.textContent = 'Processando…';
                        try {
                            let body;
                            if (source === 'upload') {
                                body = new FormData();
                                body.append('torrent', entry);
                            } else {
                                body = source === 'magnet' ? { magnet: entry } : { link: entry, password };
                            }
                            const result = await api(source, { body });
                            if (source === 'unrestrict') {
                                row.actions.append(...result.downloads.map(downloadAnchor));
                                row.status.textContent = 'Disponível';
                            } else {
                                const details = action('Arquivos', () => openDetails(result.id, '', restore));
                                details.disabled = true;
                                row.actions.append(details);
                                row.status.textContent = 'Adicionado';
                                singleTorrent = result.id;
                            }
                            row.done = true;
                            successful++;
                        } catch (error) {
                            row.status.textContent = error.message;
                            row.status.classList.add('queue-error');
                            if (error.status === 429) stopped = true;
                        }
                        completed++;
                    }
                } finally {
                    if (source !== 'unrestrict' && successful) void sync({ afterCurrent: true });
                    const remaining = entries.filter((_, index) => !rows[index].done);
                    if (source === 'upload') {
                        const files = new DataTransfer();
                        for (const file of remaining) files.items.add(file);
                        input.files = files.files;
                    } else {
                        input.value = remaining.join('\n');
                    }
                    if (form.elements.password) {
                        form.elements.password.value = '';
                        form.elements.password.disabled = false;
                    }
                    input.disabled = false;
                    for (const button of switches) button.disabled = false;
                    for (const button of results.querySelectorAll('button')) button.disabled = false;
                    for (const row of rows.slice(completed)) row.status.textContent = 'Envio pendente';
                    stop.hidden = true;
                    summary.textContent = successful + ' de ' + entries.length + ' concluídos'
                        + (completed < entries.length ? ' · fila interrompida' : '');
                    running = false;
                }
                if (current() && entries.length === 1 && singleTorrent) {
                    await openDetails(singleTorrent, 'Torrent adicionado', restore);
                }
            });
        });
    }
}

function openEdit(item) {
    openDialog('Editar item', byId('edit-template').content.cloneNode(true));
    const form = byId('edit-form');
    form.elements.title.value = item.customTitle;
    form.elements.title.placeholder = item.filename;
    form.elements.category.value = item.manualCategory;
    form.elements.category.options[0].textContent = 'Automática · ' + categories[item.autoCategory][0];
    form.elements.tags.value = item.tags.join(', ');
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        void runDialog(event.submitter, async (current) => {
            const result = await api('edit', { id: item.id, body: Object.fromEntries(new FormData(form)) });
            const target = state.items.find((entry) => entry.id === item.id);
            if (target) {
                target.customTitle = result.title;
                target.title = result.title || target.filename;
                target.manualCategory = result.category;
                target.category = result.category || target.autoCategory;
                target.tags = result.tags;
                render();
            }
            if (current()) dialog.close();
            if (state.session?.authenticated) showToast('Alterações salvas.');
            if (state.busy) void sync({ afterCurrent: true });
        });
    });
}

async function openDetails(id, title, back) {
    const version = openDialog(title || 'Detalhes do torrent', element('p', 'detail-meta', 'Carregando informações…'));
    const current = () => dialog.open && version === dialogVersion;
    try {
        const { item, files, links } = await api('details', { id });
        if (!current()) return;
        byId('dialog-title').textContent = title || item.title;
        const [status, group] = statusFor(item);
        const summary = element('p', 'detail-meta', [status, formatSize(item.bytes), item.speed > 0 ? formatSize(item.speed) + '/s' : ''].filter(Boolean).join(' · '));
        dialogContent.replaceChildren(summary);
        const fileList = element('ul', 'detail-list');
        const selection = group === 'pending';
        for (const file of files) {
            const li = element('li');
            if (selection) {
                const label = element('label');
                const checkbox = element('input');
                checkbox.type = 'checkbox';
                checkbox.value = file.id;
                checkbox.checked = true;
                label.append(checkbox, document.createTextNode(file.path));
                li.append(label);
            } else {
                li.append(element('span', '', file.path));
            }
            li.append(element('small', '', formatSize(file.bytes)));
            fileList.append(li);
        }
        if (files.length) dialogContent.append(fileList);
        const actions = element('div', 'detail-actions');
        if (selection) {
            const begin = action(files.length ? 'Iniciar selecionados' : 'Iniciar todos os arquivos', (event) => {
                void runDialog(event.currentTarget, async (isCurrent) => {
                    const checked = [...fileList.querySelectorAll('input:checked')].map((box) => Number(box.value));
                    if (files.length && !checked.length) throw new Error('Selecione pelo menos um arquivo.');
                    await api('select', { id, body: { files: files.length && checked.length !== files.length ? checked : 'all' } });
                    void sync({ afterCurrent: true });
                    if (isCurrent()) await openDetails(id, item.title, back);
                });
            }, 'primary');
            actions.append(begin);
        }
        if (group === 'ready') {
            if (links) {
                const list = element('ul', 'detail-list');
                for (let index = 0; index < links; index++) {
                    const line = element('li');
                    line.append(action(links === 1 ? 'Gerar link de download' : 'Gerar link ' + (index + 1), (event) => {
                        const button = event.currentTarget;
                        void runDialog(button, async (isCurrent) => {
                            const data = await api('download', { id, body: { index } });
                            if (!isCurrent()) return;
                            const link = downloadAnchor(data);
                            button.replaceWith(link);
                            link.focus();
                        });
                    }));
                    list.append(line);
                }
                dialogContent.append(list);
            } else {
                dialogContent.append(element('p', 'detail-meta', 'O Real-Debrid ainda não retornou links para este torrent.'));
            }
        }
        actions.append(action('Atualizar detalhes', () => { void openDetails(id, title, back); }));
        if (back) actions.append(action('Voltar ao envio', back));
        dialogContent.append(actions);
    } catch (error) {
        if (current()) {
            dialogContent.replaceChildren(action('Tentar novamente', () => { void openDetails(id, title, back); }));
            if (back) dialogContent.append(action('Voltar ao envio', back));
            showMessage('dialog-error', error.message);
        }
    }
}

byId('login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = event.submitter;
    button.disabled = true;
    showMessage('login-error', '');
    try {
        const session = await api('login', { body: Object.fromEntries(new FormData(event.currentTarget)) });
        byId('login-form').elements.password.value = '';
        showSession(session);
    } catch (error) {
        showMessage('login-error', error.message);
    } finally {
        button.disabled = false;
    }
});
byId('logout').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
        showSession(await api('logout', { body: {} }));
    } catch (error) {
        if (state.session?.authenticated) showMessage('feedback', error.message);
    } finally {
        button.disabled = false;
    }
});
byId('navigation').addEventListener('click', (event) => {
    const button = event.target.closest('[data-category]');
    if (button) {
        setCategory(button.dataset.category);
        render();
    }
});
byId('view-switch').addEventListener('click', (event) => {
    const button = event.target.closest('[data-view]');
    if (button) {
        setView(button.dataset.view);
        render();
    }
});
for (const id of ['search', 'status-filter', 'sort']) {
    byId(id).addEventListener(id === 'search' ? 'input' : 'change', () => {
        state.page = 1;
        render();
    });
}
byId('previous').addEventListener('click', () => { state.page--; render(); });
byId('next').addEventListener('click', () => { state.page++; render(); });
byId('refresh').addEventListener('click', () => { void sync(); });
byId('add').addEventListener('click', openAdd);
byId('close-dialog').addEventListener('click', () => dialog.close());
setInterval(() => {
    if (!document.hidden && state.items.some((item) => ['active', 'pending'].includes(statusFor(item)[1]))) void sync({ quiet: true });
}, 30000);
api('session').then(showSession).catch(() => {
    byId('boot').textContent = 'Não foi possível acessar o servidor. Recarregue a página.';
});
