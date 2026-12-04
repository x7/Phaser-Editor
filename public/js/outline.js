import { $, h, icon, contextMenu } from './ui.js';
import { editor, TYPE_LETTERS, rulesFor, projectFileUrl } from './state.js';
import { selectionIncludes, isHidden } from './viewport.js';
import { frameCanvas } from './frames.js';
import { imageKind } from './shared.js';

let signature = '';
let dragging = null;

function ruleCount(kind, ref) {
    return rulesFor(kind, ref).length;
}

function ruleBadge(count) {
    return count ? h('span', { class: 'badge', title: count + ' interaction(s)' }, String(count)) : null;
}

function flag(name, on, title, run, extraClass = '') {
    const button = h('button', { class: 'flag ' + extraClass + (on ? ' on' : ''), title });
    button.append(icon(name));
    button.addEventListener('click', (event) => {
        event.stopPropagation();
        run();
    });

    return button;
}

const TYPE_NAMES = { image: 'image', text: 'text', rectangle: 'rect', ellipse: 'ellipse', zone: 'zone', point: 'point' };

function imagePic(object) {
    const atlas = editor.atlasByUrl(object.asset);
    const frame = atlas && atlas.frames.find((item) => item.name === object.frame);
    if(frame) {
        return frameCanvas(frame, 64);
    }

    return object.asset ? h('img', { src: projectFileUrl(object.asset), alt: '', draggable: 'false' }) : null;
}

const PICS = {
    image: imagePic,
    rectangle: (object) => h('span', { class: 'pic-shape', style: `background: ${object.fill}` }),
    ellipse: (object) => h('span', { class: 'pic-shape round', style: `background: ${object.fill}` }),
    text: (object) => h('span', { class: 'pic-text', style: `color: ${object.color}` }, 'Aa'),
};

function objectPic(object) {
    const make = PICS[object.type];
    const pic = make ? make(object) : null;

    return h('span', { class: 'row-pic ' + object.type }, pic || h('span', { class: 'glyph ' + object.type }, TYPE_LETTERS[object.type]));
}

// what changes the thumbnail, so the outline knows to redraw it
function picKey(object) {
    return [object.asset, object.frame, object.fill, object.color, isHidden(object)].join(',');
}

function guides(depth) {
    return h('span', { class: 'guides' }, Array.from({ length: depth }, () => h('span', { class: 'guide' })));
}

function startRename(row, object) {
    const name = row.querySelector('.name');
    const input = h('input', { class: 'rename', value: object.name, spellcheck: 'false' });
    name.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (save) => {
        if (done) {
            return;
        }
        done = true;
        if (!save || !editor.renameObject(object, input.value)) {
            renderOutline(true);
        }
    };
    input.addEventListener('keydown', (event) => {
        event.stopPropagation();
        if (event.key === 'Enter') {
            finish(true);
        }
        if (event.key === 'Escape') {
            finish(false);
        }
    });
    input.addEventListener('blur', () => finish(true));
}

function bindReorder(row, object) {
    const clear = () => row.classList.remove('drop-before', 'drop-after');
    row.addEventListener('dragstart', (event) => {
        dragging = object.id;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', object.name);
    });
    row.addEventListener('dragover', (event) => {
        if (!dragging || dragging === object.id) {
            return;
        }
        event.preventDefault();
        const bounds = row.getBoundingClientRect();
        const above = event.clientY < bounds.top + bounds.height / 2;
        row.classList.toggle('drop-before', above);
        row.classList.toggle('drop-after', !above);
    });
    row.addEventListener('dragleave', clear);
    row.addEventListener('drop', (event) => {
        event.preventDefault();
        const above = row.classList.contains('drop-before');
        clear();
        if (!dragging || dragging === object.id) {
            return;
        }
        const list = editor.doc.objects;
        const next = list[list.findIndex((item) => item.id === object.id) + 1];
        const beforeId = above ? (next ? next.id : null) : object.id;
        if (beforeId !== dragging) {
            editor.moveObject(dragging, beforeId);
        }
        dragging = null;
    });
    row.addEventListener('dragend', () => {
        dragging = null;
    });
}

function objectRow(object) {
    const target = { kind: 'object', id: object.id };
    const hidden = object.visible === false;
    const faded = isHidden(object);
    const row = h('div', {
        class: 'row object-row' + (selectionIncludes(editor.selection, target) ? ' selected' : '') + (faded ? ' dim' : ''),
        draggable: 'true',
        onclick: (event) => (event.shiftKey || event.ctrlKey ? editor.toggleObjectSelection(object.id) : editor.select(target)),
        ondblclick: () => startRename(row, object),
    },
    guides(1), h('span', { class: 'twisty' }),
    objectPic(object),
    h('span', { class: 'name' }, object.name),
    h('span', { class: 'kind' }, imageKind(object)?.toLowerCase() || TYPE_NAMES[object.type]),
    ruleBadge(ruleCount('object', object.id)),
    h('span', { class: 'flags' },
        flag(object.locked ? 'lock' : 'unlock', object.locked, object.locked ? 'Unlock' : 'Lock (can\'t be clicked in the scene)', () => editor.toggleObjectFlag(object.id, 'locked')),
        flag(hidden ? 'eyeOff' : 'eye', hidden, hidden ? 'Show' : 'Hide', () => editor.toggleObjectFlag(object.id, 'visible'), 'off-eye')));
    row.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        if (!selectionIncludes(editor.selection, target)) {
            editor.select(target);
        }
        contextMenu(event.clientX, event.clientY, [{ label: 'Rename', shortcut: 'Dbl-click', run: () => startRename(row, object) }, '-', ...editor.objectMenuItems()]);
    });
    bindReorder(row, object);

    return row;
}

export function renderOutline(force) {
    const container = $('#outline');
    if (!editor.doc || !editor.viewport || !editor.viewport.area) {
        return;
    }
    const filter = $('#outline-filter').value.trim().toLowerCase();
    const doc = editor.doc;
    const rows = [{ key: '#scene', build: () => h('div', { class: 'row scene-row' + (editor.selection ? '' : ' selected'), onclick: () => editor.select(null) },
        h('span', { class: 'twisty' }), h('span', { class: 'row-pic scene' }, h('span', { class: 'glyph scene' }, 'S')), h('span', { class: 'name' }, editor.active)) }];

    const objects = doc.objects.slice().reverse().filter((object) => !filter || object.name.toLowerCase().includes(filter));
    for (const object of objects) {
        rows.push({ key: 'o:' + object.id + ':' + object.name + object.locked + object.visible + ruleCount('object', object.id) + picKey(object), build: () => objectRow(object) });
    }

    const next = rows.map((row) => row.key).join('|') + '#' + JSON.stringify(editor.selection) + '#' + editor.active;
    if ((!force && next === signature) || container.querySelector('.rename')) {
        return;
    }
    signature = next;
    const fragment = document.createDocumentFragment();
    fragment.append(...rows.map((row) => row.build()));
    const scroll = container.scrollTop;
    container.replaceChildren(fragment);
    container.scrollTop = scroll;
    const selected = container.querySelector('.row.selected');
    if (selected && force) {
        selected.scrollIntoView({ block: 'nearest' });
    }
}
