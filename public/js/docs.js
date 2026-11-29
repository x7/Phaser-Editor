import { $, h, icon, api, plural } from './ui.js';
import { editor, projectFileUrl } from './state.js';
import { frameCanvas } from './frames.js';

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
    docs.active = id;
    refreshView();
}

export function showScene() {
    docs.active = null;
    refreshView();
}

export function closeDoc(id) {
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
    docs.open = docs.open.filter((doc) => exists[doc.kind](doc.path));
    if (!docs.open.some((doc) => doc.id === docs.active)) {
        docs.active = null;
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

async function renderCode(view, doc) {
    const res = await fetch(projectFileUrl('export/' + doc.path), { cache: 'no-store' });
    const code = res.ok ? await res.text() : '// could not read export/' + doc.path;
    if (docs.active !== doc.id) {
        return;
    }
    const stale = editor.anyDirty() && doc.path.startsWith('scenes/');
    const copy = h('button', { class: 'mini-button', onclick: () => navigator.clipboard.writeText(code).then(() => editor.setStatus('Copied ' + doc.path, 'ok')) }, 'Copy');
    view.replaceChildren(
        docBar(doc, stale ? h('span', { class: 'doc-note' }, 'unsaved changes not in here yet, Ctrl+S updates it') : null, copy, revealButton()),
        h('pre', { class: 'code-view doc-code', html: highlight(code) }));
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
    view.hidden = !doc;
    if (doc) {
        RENDERERS[doc.kind](view, doc);
    }
}
