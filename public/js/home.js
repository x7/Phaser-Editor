import { $, h, icon, api, store, plural, shortPath, relativeTime, modal, confirmDialog, promptDialog, contextMenu } from './ui.js';
import { prefs, setPref, resetPrefs, prefsSections, onPrefs } from './prefs.js';
import { drawScene } from './preview.js';
import { SHORTCUTS, HOME_SHORTCUTS, shortcutTable } from './shortcuts.js';
import { SCENE_SIZES, DEFAULT_BACKGROUND, slugify } from './shared.js';

const VIEWS = [
    { id: 'projects', label: 'Projects' },
    { id: 'templates', label: 'Templates' },
    { id: 'learn', label: 'Learn' },
    { id: 'settings', label: 'Settings' },
];
const CARD_WIDTH = 236;

let projects = [];
let templates = [];
let info = {};
let view = 'projects';
let selected = null;
let filter = '';
let sortBy = store.get('pse:sort', 'edited');
const docs = new Map();
const atlases = new Map();
let drawQueue = [];

function startScene(project) {
    return project.scenes.find((scene) => scene.start) || project.scenes[0];
}

function sizeText(scene) {
    return scene ? `${scene.width}×${scene.height}` : '';
}

function settingsText(settings = {}) {
    const tags = [
        [settings.physics === 'arcade', 'Arcade physics'],
        [settings.pixelArt, 'Pixel art'],
        [settings.format === 'module', 'ES modules'],
        [settings.scaleMode && settings.scaleMode !== 'FIT', 'Scale ' + String(settings.scaleMode).toLowerCase()],
    ];
    return tags.filter(([on]) => on).map(([, text]) => text);
}

function isGrid() {
    return prefs().homeView === 'grid';
}

function projectApi(project, path = '') {
    return '/api/projects/' + encodeURIComponent(project.slug) + path;
}

function openProject(slug, scene) {
    window.location.href = 'editor.html?project=' + encodeURIComponent(slug) + (scene ? '&scene=' + encodeURIComponent(scene) : '');
}

function sceneDoc(slug, name) {
    const key = slug + '/' + name;
    if (!docs.has(key)) {
        docs.set(key, api.get(`/api/projects/${encodeURIComponent(slug)}/scenes/${encodeURIComponent(name)}`).catch(() => ({ objects: [] })));
    }

    return docs.get(key);
}

function projectAtlases(slug) {
    if(!atlases.has(slug)) {
        atlases.set(slug, api.get(`/api/projects/${encodeURIComponent(slug)}/atlases`).catch(() => []));
    }

    return atlases.get(slug);
}

function canvasFor(scene, getDoc, base, className, getAtlases = async () => []) {
    const canvas = h('canvas', { class: className + ' drawn' });
    drawQueue.push(async () => {
        const [doc, list] = await Promise.all([getDoc(), getAtlases()]);
        drawScene(canvas, scene, doc, base, list);
    });

    return canvas;
}

function templateCanvas(scene, className) {
    return canvasFor(scene, async () => scene.doc || { objects: [] }, '', className);
}

function flushDraws() {
    const queue = drawQueue;
    drawQueue = [];
    requestAnimationFrame(() => queue.forEach((draw) => draw()));
}

function scenePreview(project, scene, className) {
    if (!scene) {
        return h('div', { class: className + ' no-thumb' });
    }
    if (scene.thumb) {
        return h('div', { class: className, style: `background-image: url("${scene.thumb}")` });
    }
    return canvasFor(scene, () => sceneDoc(project.slug, scene.name), `/projects/${encodeURIComponent(project.slug)}/`, className, () => projectAtlases(project.slug));
}

function projectPreview(project, className) {
    return scenePreview(project, startScene(project), className);
}

function visibleProjects() {
    const query = filter.trim().toLowerCase();
    const matches = (project) => project.name.toLowerCase().includes(query) || project.scenes.some((scene) => scene.name.toLowerCase().includes(query));
    const list = query ? projects.filter(matches) : projects.slice();
    const sorters = {
        name: (a, b) => a.name.localeCompare(b.name),
        created: (a, b) => (b.created || '').localeCompare(a.created || ''),
    };
    if (sorters[sortBy]) {
        list.sort(sorters[sortBy]);
    }

    return list;
}

async function load(keepSelection = true) {
    const pending = [api.get('/api/projects'), api.get('/api/info'), templates.length ? templates : api.get('/api/templates')];
    [projects, info, templates] = await Promise.all(pending);
    docs.clear();
    atlases.clear();
    if (!keepSelection || !projects.some((project) => project.slug === selected)) {
        selected = projects[0] ? projects[0].slug : null;
    }
    render();
}

function setView(next) {
    view = VIEWS.some((item) => item.id === next) ? next : 'projects';
    if (window.location.hash.slice(1) !== view) {
        history.replaceState(null, '', view === 'projects' ? location.pathname : '#' + view);
    }
    render();
}

function renderRail() {
    $('#rail').replaceChildren(...VIEWS.map((item) => h('button', { class: 'home-tab' + (view === item.id ? ' active' : ''), onclick: () => setView(item.id) },
        item.label,
        item.id === 'projects' && projects.length ? h('span', { class: 'count' }, String(projects.length)) : null)));
}

function toolbar(title, ...controls) {
    return h('div', { class: 'view-bar' }, h('h1', {}, title), h('span', { class: 'spacer' }), ...controls);
}

function layoutButton(mode, title) {
    const pick = () => {
        setPref('homeView', mode);
        renderView();
    };
    return h('button', { class: prefs().homeView === mode || (mode === 'list' && !isGrid()) ? 'active' : '', title, onclick: pick }, icon(mode));
}

function renderProjects() {
    const input = h('input', { id: 'search', value: filter, placeholder: 'Search projects', spellcheck: 'false' });
    input.addEventListener('input', () => {
        filter = input.value;
        renderProjectList();
    });
    const sort = h('select', { class: 'view-select', title: 'Sort' },
        h('option', { value: 'edited' }, 'Last edited'), h('option', { value: 'name' }, 'Name'), h('option', { value: 'created' }, 'Date created'));
    sort.value = sortBy;
    sort.addEventListener('change', () => {
        sortBy = sort.value;
        store.set('pse:sort', sortBy);
        renderProjectList();
    });

    $('#view').replaceChildren(
        toolbar('Projects',
            h('label', { class: 'view-search' }, icon('search'), input),
            sort,
            h('div', { class: 'view-toggle' }, layoutButton('list', 'List'), layoutButton('grid', 'Grid')),
            h('button', { class: 'button primary', onclick: () => newProject() }, icon('plus'), 'New project')),
        h('div', { class: 'view-body', id: 'project-list' }));
    renderProjectList();
}

function projectItem(project, className, ...children) {
    const element = h('div', {
        class: className + (project.slug === selected ? ' selected' : ''), 'data-slug': project.slug,
        onclick: () => select(project.slug), ondblclick: () => openProject(project.slug),
    }, ...children);
    element.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        select(project.slug);
        menu(project, event.clientX, event.clientY);
    });

    return element;
}

function projectRow(project) {
    return projectItem(project, 'project-row',
        h('span', { class: 'cell-name' },
            projectPreview(project, 'row-thumb'),
            h('span', { class: 'row-text' },
                h('span', { class: 'row-title' }, project.name),
                h('span', { class: 'row-sub' }, project.scenes.map((scene) => scene.name).join(', '),
                    settingsText(project.settings).map((text) => h('span', { class: 'tag' }, text))))),
        h('span', { class: 'cell' }, String(project.scenes.length)),
        h('span', { class: 'cell' }, sizeText(startScene(project))),
        h('span', { class: 'cell', title: new Date(project.modified).toLocaleString() }, relativeTime(project.modified)));
}

function projectCard(project) {
    return projectItem(project, 'project-card',
        projectPreview(project, 'card-thumb'),
        h('div', { class: 'card-info' },
            h('div', { class: 'card-name' }, project.name),
            h('div', { class: 'card-meta' }, `${plural(project.scenes.length, 'scene')} · ${sizeText(startScene(project))}`),
            h('div', { class: 'card-meta' }, relativeTime(project.modified))));
}

function projectListBody(list) {
    if (!projects.length) {
        return emptyProjects();
    }
    if (!list.length) {
        return h('div', { class: 'list-empty' }, `No project or scene matches "${filter}".`);
    }
    if (isGrid()) {
        return h('div', { class: 'project-cards' }, list.map(projectCard));
    }

    return h('div', { class: 'project-table', role: 'listbox' },
        h('div', { class: 'table-head' }, h('span', {}, 'Name'), h('span', {}, 'Scenes'), h('span', {}, 'Size'), h('span', {}, 'Edited')),
        list.map(projectRow));
}

function renderProjectList() {
    const body = $('#project-list');
    if (!body) {
        return;
    }
    body.replaceChildren(projectListBody(visibleProjects()));
    renderDetails();
    flushDraws();
}

function emptyProjects() {
    return h('div', { class: 'first-run' },
        h('h2', {}, 'No projects'),
        h('p', {}, 'Pick a starting point. Every project is a folder of scenes and images that exports as a Phaser 3 game.'),
        h('div', { class: 'first-run-picks' }, templates.slice(0, 4).map((template) => h('button', { class: 'pick', onclick: () => newProject(template.id) },
            templateCanvas(template.scenes[0], 'pick-canvas'),
            h('span', { class: 'pick-name' }, template.name)))),
        h('button', { class: 'link-button', onclick: () => setView('templates') }, 'See all templates'));
}

function select(slug) {
    if (selected === slug) {
        return;
    }
    selected = slug;
    for (const element of document.querySelectorAll('[data-slug]')) {
        element.classList.toggle('selected', element.dataset.slug === slug);
    }
    renderDetails();
    flushDraws();
    document.querySelector(`[data-slug="${CSS.escape(slug)}"]`)?.scrollIntoView({ block: 'nearest' });
}

function projectFacts(project) {
    const settings = project.settings || {};
    const facts = [
        ['Created', new Date(project.created).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })],
        ['Objects', String(project.objects || 0)],
        ['Images', String(project.assets || 0)],
        ['Renderer', ({ webgl: 'WebGL', canvas: 'Canvas' })[settings.renderer] || 'Auto'],
        ['Physics', settings.physics === 'arcade' ? `Arcade, gravity ${settings.gravityY || 0}` : 'None'],
        ['Code', settings.format === 'module' ? 'ES modules' : 'Script tags'],
        ['Exported', project.exportedAt ? relativeTime(project.exportedAt) : 'Not yet'],
    ];

    return h('dl', { class: 'facts' }, facts.flatMap(([key, value]) => [h('dt', {}, key), h('dd', {}, value)]));
}

function sceneItem(project, scene) {
    const startTag = scene.start ? h('span', { class: 'start-tag', title: 'The game starts with this scene' }, 'start') : null;
    return h('button', { class: 'scene-item', title: 'Open ' + scene.name, onclick: () => openProject(project.slug, scene.name) },
        scenePreview(project, scene, 'scene-thumb'),
        h('span', { class: 'scene-text' },
            h('span', { class: 'scene-name' }, scene.name, startTag),
            h('span', { class: 'scene-meta' }, `${sizeText(scene)} · ${plural(scene.objects || 0, 'object')}`)));
}

function moreButton(project) {
    return h('button', { class: 'icon-button bordered', title: 'More', onclick: (event) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        menu(project, bounds.right - 200, bounds.bottom + 4);
    } }, icon('dots'));
}

function renderDetails() {
    const panel = $('#details');
    const project = view === 'projects' && projects.find((item) => item.slug === selected);
    panel.hidden = !project;
    if (!project) {
        return;
    }
    const first = startScene(project);
    panel.replaceChildren(
        h('div', { class: 'details-preview' }, projectPreview(project, 'details-thumb'),
            h('span', { class: 'preview-label' }, `${first ? first.name : ''} · ${sizeText(first)}`)),
        h('div', { class: 'details-head' },
            h('div', { class: 'details-name', title: project.name }, project.name),
            h('div', { class: 'details-sub' }, 'Edited ' + relativeTime(project.modified))),
        h('div', { class: 'details-actions' },
            h('button', { class: 'button primary', onclick: () => openProject(project.slug) }, 'Open'),
            h('button', { class: 'button', onclick: () => play(project) }, icon('play'), 'Play'),
            moreButton(project)),
        h('div', { class: 'details-section' },
            h('h3', {}, 'Scenes', h('span', {}, String(project.scenes.length))),
            project.scenes.map((scene) => sceneItem(project, scene))),
        h('div', { class: 'details-section' }, h('h3', {}, 'Project'), projectFacts(project)),
        h('div', { class: 'details-section' },
            h('h3', {}, 'Folder'),
            h('div', { class: 'folder-path', title: project.folder }, project.folder),
            h('div', { class: 'folder-actions' },
                h('button', { class: 'mini-button', onclick: () => reveal(project) }, 'Show in file manager'),
                h('button', { class: 'mini-button', onclick: () => copyText(project.folder, 'Copied the path') }, 'Copy path'),
                project.exported ? h('button', { class: 'mini-button', onclick: () => reveal(project, true) }, 'Export folder') : null)));
}

function templateMeta(template) {
    const first = template.scenes[0];
    return [plural(template.scenes.length, 'scene'), template.custom ? 'any size' : `${first.width}×${first.height}`, ...settingsText(template.settings)].join(' · ');
}

function templateCard(template) {
    return h('button', { class: 'template-card', onclick: () => newProject(template.id) },
        h('div', { class: 'template-preview' },
            templateCanvas(template.scenes[0], 'template-canvas'),
            template.scenes[1] ? templateCanvas(template.scenes[1], 'template-inset') : null),
        h('div', { class: 'template-info' },
            h('div', { class: 'template-name' }, template.name),
            h('div', { class: 'template-desc' }, template.description),
            h('div', { class: 'template-meta' }, templateMeta(template))));
}

function renderTemplates() {
    $('#view').replaceChildren(
        toolbar('Templates', h('span', { class: 'view-note' }, 'Scenes, objects and settings already in place.')),
        h('div', { class: 'view-body' }, h('div', { class: 'template-grid' }, templates.map(templateCard))));
    flushDraws();
}

const STEPS = [
    ['Make a project', 'Pick a template or an empty scene. Everything lives in one folder under projects/.'],
    ['Lay out the scene', 'Draw rectangles, ellipses, text, click zones and spawn points with the tools, or drag images in from Blocks.'],
    ['Set properties', 'The inspector edits position, size, colours, text style, physics bodies and the variable each object becomes.'],
    ['Wire up interactions', 'When the mouse enters, leaves or clicks an object: show, hide, go to another scene, open a link.'],
    ['Play and export', 'Ctrl+Enter plays the scene in a new tab. Export writes a game folder you can upload to any static host.'],
    ['Write code', 'Each scene is a Phaser.Scene class. Add your own code between START-USER-CODE and END-USER-CODE; exports keep it.'],
];
const LINKS = [
    ['Phaser documentation', 'https://docs.phaser.io/'],
    ['API reference', 'https://docs.phaser.io/api-documentation/api-documentation'],
    ['Examples', 'https://phaser.io/examples'],
    ['Phaser on GitHub', 'https://github.com/phaserjs/phaser'],
];

function renderLearn() {
    const tree = `export/
  index.html          loads Phaser, the scenes and main.js
  main.js             the Phaser.Game config (Project settings)
  scenes/Level.js     one Phaser.Scene class per scene
  lib/phaser.min.js   Phaser ${info.phaser || '3'}
  assets/             your images`;
    const links = LINKS.map(([label, url]) => h('li', {}, h('a', { href: url, target: '_blank', rel: 'noopener' }, label, icon('external'))));
    $('#view').replaceChildren(
        toolbar('Learn'),
        h('div', { class: 'view-body' }, h('div', { class: 'learn' },
            h('section', { class: 'learn-steps' },
                h('h2', {}, 'Getting started'),
                h('ol', {}, STEPS.map(([title, text]) => h('li', {}, h('b', {}, title), h('span', {}, text))))),
            h('section', {},
                h('h2', {}, 'What an export contains'),
                h('pre', { class: 'code-view small' }, tree),
                h('h2', {}, 'Phaser'),
                h('ul', { class: 'link-list' }, links),
                h('h2', {}, 'On this page'),
                shortcutTable(HOME_SHORTCUTS)),
            h('section', { class: 'learn-wide' },
                h('h2', {}, 'Editor shortcuts'),
                h('div', { class: 'shortcut-groups' }, SHORTCUTS.map((group) => h('div', {}, h('h3', {}, group.group), shortcutTable(group.rows))))))));
}

async function askReset() {
    if (await confirmDialog('Reset settings', 'Put every setting back to its default?', 'Reset', false)) {
        resetPrefs();
        renderView();
    }
}

function renderSettings() {
    const sections = prefsSections();
    const jump = (id) => (event) => {
        event.preventDefault();
        document.getElementById('prefs-' + id).scrollIntoView({ block: 'start', behavior: 'smooth' });
    };
    $('#view').replaceChildren(
        toolbar('Settings', h('button', { class: 'button', onclick: askReset }, 'Reset to defaults')),
        h('div', { class: 'view-body' }, h('div', { class: 'settings-page' },
            h('nav', { class: 'settings-nav' }, sections.map((section) => h('a', { href: '#settings', onclick: jump(section.id) }, section.title))),
            h('div', { class: 'settings-body' },
                h('p', { class: 'settings-note' }, 'These are saved in this browser and apply to every project. Game settings (size, physics, scaling, code format) belong to each project: open it and choose Project › Project settings.'),
                sections.map((section) => h('section', { class: 'pref-section', id: 'prefs-' + section.id }, h('h2', {}, section.title), section.rows))))));
}

let toastTimer = null;
function toast(message) {
    let element = $('#toast');
    if (!element) {
        element = h('div', { id: 'toast', class: 'toast' });
        document.body.append(element);
    }
    element.textContent = message;
    element.classList.add('shown');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => element.classList.remove('shown'), 2400);
}

async function attempt(work, failPrefix = '') {
    try {
        return await work();
    } catch (error) {
        toast(failPrefix + error.message);
        return null;
    }
}

function copyText(text, message) {
    navigator.clipboard.writeText(text).then(() => toast(message), () => toast('Could not copy'));
}

async function reveal(project, exported = false) {
    const result = await attempt(() => api.send('POST', projectApi(project, '/reveal'), { export: exported }));
    if (result) {
        toast('Opened ' + shortPath(result.folder, 50));
    }
}

function exportGame(project) {
    return attempt(() => api.send('POST', projectApi(project, '/export')), 'Export failed: ');
}

async function play(project) {
    const tab = window.open('about:blank', '_blank');
    const result = await exportGame(project);
    if (tab && !result) {
        tab.close();
    }
    if (tab && result) {
        tab.location.href = `/projects/${encodeURIComponent(project.slug)}/export/index.html`;
    }
    load();
}

async function exportProject(project) {
    const result = await exportGame(project);
    if (result) {
        toast('Exported to ' + shortPath(result.folder, 50));
        load();
    }
}

async function rename(project) {
    const name = await promptDialog('Rename project', 'Name', project.name, 'Rename');
    if (name && name !== project.name) {
        await api.send('PUT', projectApi(project), { name });
        load();
    }
}

async function duplicate(project) {
    const result = await api.send('POST', projectApi(project, '/duplicate'), { name: project.name + ' copy' });
    selected = result.slug;
    load();
}

async function remove(project) {
    const sure = await confirmDialog('Delete project', `Delete "${project.name}"? The folder is moved to projects/.trash, so it can be recovered by hand.`);
    if (sure) {
        await api.request('DELETE', projectApi(project));
        load(false);
    }
}

function menu(project, x, y) {
    contextMenu(x, y, [
        { label: 'Open', shortcut: 'Enter', run: () => openProject(project.slug) },
        { label: 'Play', run: () => play(project) },
        { label: 'Export', run: () => exportProject(project) },
        '-',
        { label: 'Rename…', shortcut: 'F2', run: () => rename(project) },
        { label: 'Duplicate', run: () => duplicate(project) },
        { label: 'Show in file manager', run: () => reveal(project) },
        { label: 'Copy path', run: () => copyText(project.folder, 'Copied the path') },
        '-',
        { label: 'Delete…', shortcut: 'Del', danger: true, run: () => remove(project) },
    ]);
}

function sizeInputs() {
    const size = h('select', { class: 'text-input' },
        SCENE_SIZES.map(([w, hgt, label]) => h('option', { value: `${w}x${hgt}` }, `${w} × ${hgt}  ${label}`)),
        h('option', { value: 'custom' }, 'Custom…'));
    const width = h('input', { class: 'text-input', type: 'number', value: 1280, min: 16, max: 8192 });
    const height = h('input', { class: 'text-input', type: 'number', value: 720, min: 16, max: 8192 });
    const background = h('input', { class: 'text-input', type: 'color', value: DEFAULT_BACKGROUND });
    const custom = h('div', { class: 'form-row', hidden: true }, h('label', { class: 'field-label' }, 'Width', width), h('label', { class: 'field-label' }, 'Height', height));
    const element = h('div', {},
        h('div', { class: 'form-row' }, h('label', { class: 'field-label' }, 'Size', size), h('label', { class: 'field-label' }, 'Background', background)),
        custom);
    const value = () => {
        const [w, hgt] = size.value === 'custom' ? [Number(width.value) || 1280, Number(height.value) || 720] : size.value.split('x').map(Number);
        return { width: w, height: hgt, background: background.value };
    };
    const onChange = (callback) => {
        size.addEventListener('change', () => {
            custom.hidden = size.value !== 'custom';
            callback();
        });
        width.addEventListener('change', callback);
        height.addEventListener('change', callback);
        background.addEventListener('input', callback);
    };

    return { element, value, onChange };
}

function choiceAbout(choice) {
    const meta = choice.template.custom ? 'Size and colour below' : templateMeta(choice.template);

    return [choice.template.description, meta];
}

function newProject(initial = 'empty') {
    const choices = templates.map((template) => ({ id: template.id, name: template.name, template }));
    let choice = choices.find((item) => item.id === initial) || choices[0];
    const name = h('input', { class: 'text-input', placeholder: 'My game', spellcheck: 'false' });
    const sizes = sizeInputs();
    const folder = h('div', { class: 'np-folder' });
    const list = h('div', { class: 'np-list' });
    const preview = h('div', { class: 'np-preview' });
    const about = h('div', { class: 'np-about' });

    const updateFolder = () => {
        folder.textContent = shortPath((info.projectsDir || 'projects') + '/' + slugify(name.value.trim() || 'Untitled'), 70);
    };
    const drawPreview = () => {
        const scene = choice.template.custom ? sizes.value() : choice.template.scenes[0];
        preview.replaceChildren(templateCanvas(scene, 'np-canvas'));
        flushDraws();
    };
    const item = (entry) => h('button', {
        class: 'np-item' + (entry === choice ? ' active' : ''),
        onclick: () => {
            choice = entry;
            draw();
        },
        ondblclick: () => create(),
    }, icon(entry.template.custom ? 'plus' : 'template'), h('span', {}, entry.name));
    const draw = () => {
        list.replaceChildren(h('div', { class: 'np-group' }, 'Templates'), ...choices.map(item));
        const [desc, meta] = choiceAbout(choice);
        about.replaceChildren(h('div', { class: 'np-title' }, choice.name), h('div', { class: 'np-desc' }, desc), h('div', { class: 'np-meta' }, meta));
        sizes.element.hidden = !choice.template.custom;
        drawPreview();
    };
    sizes.onChange(drawPreview);
    name.addEventListener('input', updateFolder);
    updateFolder();

    let busy = false;
    const create = async () => {
        if (busy) {
            return;
        }
        busy = true;
        const body = { name: name.value.trim() || 'Untitled', template: choice.id, ...sizes.value() };
        const result = await attempt(() => api.send('POST', '/api/projects', body));
        busy = false;
        if (result) {
            openProject(result.slug);
        }
    };
    modal({
        title: 'New project', width: 820,
        body: h('div', { class: 'np' }, list, h('div', { class: 'np-main' }, preview, about,
            h('label', { class: 'field-label' }, 'Name', name), sizes.element,
            h('div', { class: 'np-folder-row' }, h('span', {}, 'Folder'), folder))),
        actions: [{ label: 'Cancel', run: (close) => close() }, { label: 'Create project', primary: true, run: create }],
    });
    draw();
}

const RENDERERS = { projects: renderProjects, templates: renderTemplates, learn: renderLearn, settings: renderSettings };

function renderView() {
    drawQueue = [];
    document.body.dataset.view = view;
    RENDERERS[view]();
    if (view !== 'projects') {
        $('#details').hidden = true;
    }
}

function render() {
    renderRail();
    renderView();
}

function moveSelection(key, list) {
    const columns = isGrid() ? Math.max(1, Math.round(($('#project-list').clientWidth || 1) / CARD_WIDTH)) : 1;
    const step = { ArrowDown: columns, ArrowUp: -columns, ArrowRight: isGrid() ? 1 : 0, ArrowLeft: isGrid() ? -1 : 0 }[key];
    const idx = list.findIndex((project) => project.slug === selected);
    const next = list[Math.max(0, Math.min(list.length - 1, idx < 0 ? 0 : idx + step))];
    if (next) {
        select(next.slug);
    }
}

function projectKey(event) {
    const list = visibleProjects();
    const project = list.find((item) => item.slug === selected);
    if (event.key.startsWith('Arrow')) {
        event.preventDefault();
        moveSelection(event.key, list);

        return;
    }
    if (event.key === '/') {
        event.preventDefault();
        $('#search').focus();

        return;
    }
    const actions = { Enter: openProject, F2: rename, Delete: remove };
    if (project && actions[event.key]) {
        event.preventDefault();
        actions[event.key](event.key === 'Enter' ? project.slug : project);
    }
}

window.addEventListener('keydown', (event) => {
    if (document.querySelector('.overlay, .context-menu')) {
        return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'n') {
        event.preventDefault();
        newProject();

        return;
    }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName);
    const intoList = event.key === 'ArrowDown' && event.target.id === 'search';
    if (typing && (event.key === 'Escape' || intoList)) {
        event.target.blur();
    }
    if (typing && !intoList) {
        return;
    }
    if (view === 'projects') {
        projectKey(event);
    }
});

window.addEventListener('hashchange', () => setView(window.location.hash.slice(1)));
onPrefs(() => {
    if (view === 'projects') {
        renderProjectList();
    }
});
view = RENDERERS[window.location.hash.slice(1)] ? window.location.hash.slice(1) : 'projects';
load().catch((error) => {
    $('#view').textContent = 'Could not load projects: ' + error.message;
});
