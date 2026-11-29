import { $, h, icon, api, plural } from './ui.js';
import { editor, projectFileUrl } from './state.js';
import { frameCanvas } from './frames.js';
import { loadMonaco, languageFor, EDITOR_OPTIONS } from './monaco.js';

export const docs = { open: [], active: null };

export function highlight(code) {
    const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const pattern = /(\/\*[\s\S]*?\*\/|\/\/[^\n]*)|("(?:\\.|[^"\\])*")|\b(class|extends|constructor|super|const|let|new|this|return|true|false|null)\b|\b(\d+(?:\.\d+)?)\b|\b([A-Za-z_$][\w$]*)(?=\()/g;
    let result = '';
    let last = 0;
    for (const match of code.matchAll(pattern)) {
        result += escape(code.slice(last, match.index));
        const [text, comment, string, keyword, number, call] = match;
        const kind = comment ? 'c' : string ? 's' : keyword ? 'k' : number ? 'n' : call ? 'f' : '';
        result += `<span class="${kind}">${escape(text)}</span>`;
        last = match.index + text.length;
    }

    return result + escape(code.slice(last));
}

export const DOC_ICONS = { code: 'code', image: 'scene', atlas: 'template' };

export function openDoc(kind, path, title) {
    const id = kind + ':' + path;
    if (!docs.open.some((doc) => doc.id === id)) {
        docs.open.push({ id, kind, path, title });
    }
    showDoc(id);
}

export function showDoc(id) {
    if (docs.active === id && current) {
        editor.renderTabs();
        return;
    }
    docs.active = id;
    refreshView();
}

export function showScene() {
    docs.active = null;
    refreshView();
}

export function closeDoc(id) {
    const closing = docs.open.find((doc) => doc.id === id);
    if (closing && closing.kind === 'code') {
        disposeModel(closing.path);
    }
    docs.open = docs.open.filter((doc) => doc.id !== id);
    if (docs.active === id) {
        docs.active = null;
    }
    refreshView();
}

export function refreshDocs() {
    const exists = {
        code: (path) => (editor.codeFiles || []).some((file) => file.path === path),
        image: (path) => editor.assets.some((asset) => asset.url === path),
        atlas: (path) => editor.atlases.some((atlas) => atlas.url === path),
    };
    for (const doc of docs.open.filter((item) => item.kind === 'code' && !exists.code(item.path))) {
        disposeModel(doc.path);
    }
    docs.open = docs.open.filter((doc) => exists[doc.kind](doc.path));
    if (!docs.open.some((doc) => doc.id === docs.active)) {
        docs.active = null;
    }
    const keep = current && current.docId === docs.active;
    if (keep) {
        editor.renderTabs();
        return;
    }
    refreshView();
}

function refreshView() {
    editor.renderTabs();
    renderDoc();
}

function docBar(doc, ...extra) {
    return h('div', { class: 'doc-bar' }, icon(DOC_ICONS[doc.kind]), h('span', { class: 'doc-path' }, doc.kind === 'code' ? 'export/' + doc.path : doc.path), h('span', { class: 'spacer' }), ...extra);
}

function revealButton() {
    return h('button', { class: 'mini-button', onclick: () => api.send('POST', '/api/projects/' + encodeURIComponent(editor.project.slug) + '/reveal', { export: true }).then((result) => editor.setStatus('Opened ' + result.folder)) }, 'Show folder');
}

const NOTES = {
    'main.js': 'Rebuilt from Project settings on every save',
    'index.html': 'Rebuilt from Project settings on every save',
};

const writes = new Map();
let pollTimer = null;

function codeUrl(path) {
    return '/api/projects/' + encodeURIComponent(editor.project.slug) + '/code/' + path.split('/').map(encodeURIComponent).join('/');
}

async function readFile(path) {
    const res = await fetch(projectFileUrl('export/' + path), { cache: 'no-store' });

    return res.ok ? res.text() : null;
}

function queueWrite(doc, text, setState) {
    const pending = writes.get(doc.path);
    if (pending) {
        clearTimeout(pending.timer);
    }
    setState('saving…');
    const job = { text, setState };
    job.timer = setTimeout(() => flushOne(doc.path), 400);
    writes.set(doc.path, job);
}

async function flushOne(path) {
    const job = writes.get(path);
    if (!job) {
        return;
    }
    clearTimeout(job.timer);
    writes.delete(path);
    try {
        await api.request('PUT', codeUrl(path), job.text, { 'Content-Type': 'text/plain; charset=utf-8' });
        job.setState('saved');
    } catch (error) {
        job.setState('not saved');
        editor.setStatus('Could not write export/' + path + ': ' + error.message, 'error');
    }
}

export function flushWrites() {
    return Promise.all([...writes.keys()].map(flushOne));
}

function insertAtCursor(area, text) {
    area.setRangeText(text, area.selectionStart, area.selectionEnd, 'end');
    area.dispatchEvent(new Event('input'));
}

const viewStates = new Map();
let current = null;
let warned = false;

function plainEditor(holder, doc, code, setState) {
    const area = h('textarea', { class: 'code-input', spellcheck: 'false', wrap: 'off', autocapitalize: 'off', autocomplete: 'off' });
    const layer = h('pre', { class: 'code-view code-layer', 'aria-hidden': 'true' });
    const paint = () => {
        layer.innerHTML = highlight(area.value) + '\n';
        layer.scrollTop = area.scrollTop;
        layer.scrollLeft = area.scrollLeft;
    };
    area.value = code;
    paint();
    area.addEventListener('input', () => {
        paint();
        queueWrite(doc, area.value, setState);
    });
    area.addEventListener('scroll', () => {
        layer.scrollTop = area.scrollTop;
        layer.scrollLeft = area.scrollLeft;
    });
    area.addEventListener('keydown', (event) => {
        if (event.key === 'Tab') {
            event.preventDefault();
            insertAtCursor(area, '\t');
            return;
        }
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
            event.preventDefault();
            flushOne(doc.path);
        }
    });
    holder.append(layer, area);

    return {
        getValue: () => area.value,
        replaceValue(text) {
            const { selectionStart, selectionEnd, scrollTop } = area;
            area.value = text;
            area.setSelectionRange(Math.min(selectionStart, text.length), Math.min(selectionEnd, text.length));
            area.scrollTop = scrollTop;
            paint();
        },
        dispose() {},
    };
}

function modelUri(monaco, path) {
    return monaco.Uri.parse('file:///export/' + path);
}

async function monacoEditor(holder, doc, code, setState) {
    const monaco = await loadMonaco();
    const uri = modelUri(monaco, doc.path);
    const model = monaco.editor.getModel(uri) || monaco.editor.createModel(code, languageFor(doc.path), uri);
    let syncing = false;
    const replaceValue = (text) => {
        syncing = true;
        model.pushEditOperations([], [{ range: model.getFullModelRange(), text }], () => null);
        syncing = false;
    };
    if (!writes.has(doc.path) && model.getValue() !== code) {
        replaceValue(code);
    }
    const ed = monaco.editor.create(holder, { ...EDITOR_OPTIONS, model });
    if (viewStates.has(doc.path)) {
        ed.restoreViewState(viewStates.get(doc.path));
    }
    ed.onDidChangeModelContent(() => {
        if (!syncing) {
            queueWrite(doc, model.getValue(), setState);
        }
    });
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => flushOne(doc.path));
    ed.focus();

    return {
        getValue: () => model.getValue(),
        replaceValue,
        dispose() {
            viewStates.set(doc.path, ed.saveViewState());
            ed.dispose();
        },
    };
}

async function makeEditor(holder, doc, code, setState) {
    try {
        return await monacoEditor(holder, doc, code, setState);
    } catch (error) {
        if (!warned) {
            warned = true;
            editor.setStatus('The full code editor needs internet to load, using the basic one', 'error');
        }
        holder.replaceChildren();

        return plainEditor(holder, doc, code, setState);
    }
}

export function disposeModel(path) {
    viewStates.delete(path);
    const monaco = window.monaco;
    const model = monaco && monaco.editor.getModel(modelUri(monaco, path));
    if (model) {
        model.dispose();
    }
}

function dropEditor() {
    clearInterval(pollTimer);
    if (current) {
        current.dispose();
        current = null;
    }
}

function watchFile(doc, active) {
    pollTimer = setInterval(async () => {
        if (current !== active || writes.has(doc.path)) {
            return;
        }
        const text = await readFile(doc.path);
        if (text === null || current !== active || writes.has(doc.path) || text === active.getValue()) {
            return;
        }
        active.replaceValue(text);
    }, 1200);
}

async function renderCode(view, doc) {
    const code = await readFile(doc.path);
    if (docs.active !== doc.id) {
        return;
    }
    if (code === null) {
        view.replaceChildren(docBar(doc), h('p', { class: 'note', style: 'padding: 16px' }, 'Could not read export/' + doc.path));
        return;
    }
    const state = h('span', { class: 'doc-note' }, 'saved');
    const setState = (text) => {
        state.textContent = text;
    };
    const note = NOTES[doc.path] || (doc.path.startsWith('scenes/') ? 'Only code inside the USER-CODE blocks survives a scene save' : '');
    const copy = h('button', { class: 'mini-button', onclick: () => navigator.clipboard.writeText(current ? current.getValue() : code).then(() => editor.setStatus('Copied ' + doc.path, 'ok')) }, 'Copy');
    const holder = h('div', { class: 'code-edit' }, h('div', { class: 'code-loading' }, 'Loading editor…'));
    view.replaceChildren(docBar(doc, h('span', { class: 'doc-note' }, note), state, copy, revealButton()), holder);
    const made = await makeEditor(holder, doc, code, setState);
    holder.querySelector('.code-loading')?.remove();
    if (docs.active !== doc.id || !holder.isConnected) {
        made.dispose();
        return;
    }
    dropEditor();
    current = made;
    current.docId = doc.id;
    watchFile(doc, made);
}

function renderImage(view, doc) {
    const size = h('span', { class: 'doc-note' });
    const image = h('img', { src: projectFileUrl(doc.path) + '?' + Date.now(), alt: '' });
    image.onload = () => {
        size.textContent = `${image.naturalWidth}×${image.naturalHeight}`;
    };
    view.replaceChildren(docBar(doc, size), h('div', { class: 'doc-stage' }, image));
}

function renderAtlas(view, doc) {
    const atlas = editor.atlases.find((item) => item.url === doc.path);
    const frames = atlas.frames.map((frame) => h('div', { class: 'block', title: frame.name }, h('div', { class: 'thumb' }, frameCanvas(frame, 96)), h('div', { class: 'label' }, frame.name)));
    view.replaceChildren(
        docBar(doc, h('span', { class: 'doc-note' }, `${plural(atlas.frames.length, 'frame')} · ${atlas.images.map((url) => url.replace('assets/', '')).join(', ')}`)),
        h('div', { class: 'doc-frames blocks' }, frames));
}

const RENDERERS = { code: renderCode, image: renderImage, atlas: renderAtlas };

function renderDoc() {
    const view = $('#doc-view');
    const doc = docs.open.find((item) => item.id === docs.active);
    dropEditor();
    view.hidden = !doc;
    if (doc) {
        RENDERERS[doc.kind](view, doc);
    }
}
