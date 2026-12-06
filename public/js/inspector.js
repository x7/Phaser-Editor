import { $, h, plural, contextMenu } from './ui.js';
import { editor, TYPE_NAMES, TYPE_LETTERS, EVENTS, ACTIONS, round, rulesFor, projectFileUrl } from './state.js';
import { SHAPE_TYPES } from './viewport.js';
import { frameCanvas } from './frames.js';
import { codeName, className, hasOwnSize, imageKind, isThreeSlice, textShadow, fullHex, isTinted, SCENE_ACTIONS, PADDING_KEYS, hasCornerAlpha, cornerAlpha, CORNER_ALPHA_KEYS, BODY_MOTION } from './shared.js';

const FONTS = ['Arial', 'Arial Black', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Georgia, serif', 'Times New Roman', 'Courier New', 'monospace', 'Impact', 'Comic Sans MS', 'system-ui', 'sans-serif', 'serif'];
const BLEND_OPTIONS = { NORMAL: 'Normal', ADD: 'Add', MULTIPLY: 'Multiply', SCREEN: 'Screen', ERASE: 'Erase' };
const BODY_TYPES = ['image', 'rectangle', 'ellipse', 'zone', 'text'];
const BODY_NOTES = {
    none: 'No body: physics ignores this object.',
    static: 'Static: never moves; dynamic bodies land on it.',
    dynamic: 'Dynamic: falls with gravity and collides with static bodies.',
};
const ALIGNS = [['left', '⇤', 'Align left'], ['center', '↔', 'Align centres horizontally'], ['right', '⇥', 'Align right'],
    ['top', '⤒', 'Align top'], ['middle', '↕', 'Align centres vertically'], ['bottom', '⤓', 'Align bottom']];

const DISTRIBUTES = [['x', '⋯', 'Distribute horizontally, equal gaps (3 or more objects)'], ['y', '⋮', 'Distribute vertically, equal gaps (3 or more objects)']];

const SCOPES = { local: 'Local', class: 'Class', public: 'Public' };

function projectFonts() {
    const fonts = new Set();
    for(const { doc } of editor.scenes.values()) {
        for(const object of doc.objects) {
            if(object.type === 'text' && object.font) {
                fonts.add(object.font);
            }
        }
    }

    return [...fonts].filter((font) => !FONTS.includes(font)).sort();
}

function fontItem(font, current, set) {
    return { label: h('span', { style: `font-family: ${font}` }, font), checked: font === current, run: () => set(font) };
}

function fontMenuItems(current, set) {
    const used = projectFonts().map((font) => fontItem(font, current, set));
    const common = FONTS.map((font) => fontItem(font, current, set));
    if(!used.length) {
        return common;
    }

    return [...used, '-', ...common];
}

function miniButton(label, run, extra = {}) {
    return h('button', { class: 'mini-button' + (extra.danger ? ' danger' : ''), onclick: run, title: extra.title }, label);
}

export const inspector = {
    bindings: [],

    render() {
        const panel = $('#inspector');
        this.bindings = [];
        panel.replaceChildren();
        if (!editor.doc) {
            return;
        }
        this.renderSelection(panel, editor.selection);
        this.refreshValues();
    },

    renderSelection(panel, selection) {
        if (!selection) {
            this.renderScene(panel);
            return;
        }
        if (selection.kind === 'objects') {
            this.renderMany(panel, editor.selectedObjects());
            return;
        }
        if (editor.selectedObject()) {
            this.renderObject(panel, editor.selectedObject());
        }
    },

    refreshValues() {
        const bindings = this.bindings.filter((binding) => document.activeElement !== binding.input && !binding.input.dataset.scrubbing);
        for (const binding of bindings) {
            const value = binding.get();
            if (binding.input.type === 'checkbox') {
                binding.input.checked = Boolean(value);
                continue;
            }
            const text = value === undefined || value === null ? '' : typeof value === 'number' ? String(round(value, binding.places ?? 2)) : String(value);
            if (binding.input.value !== text) {
                binding.input.value = text;
            }
        }
    },

    section(title, body, extra) {
        const collapsed = editor.collapsedSections.has(title);
        const toggle = () => {
            const now = section.classList.toggle('collapsed');
            editor.collapsedSections[now ? 'add' : 'delete'](title);
            section.querySelector('.twisty').textContent = now ? '▸' : '▾';
        };
        const section = h('div', { class: 'section' + (collapsed ? ' collapsed' : '') },
            h('div', { class: 'section-header', onclick: toggle },
                h('span', { class: 'twisty' }, collapsed ? '▸' : '▾'), title,
                extra ? h('span', { class: 'extra', onclick: (event) => event.stopPropagation() }, extra) : null),
            h('div', { class: 'section-body' }, body));

        return section;
    },

    scrubber(label, { get, set, live, step, places, title, axis, clamp, input }) {
        label.addEventListener('pointerdown', (event) => {
            event.preventDefault();
            label.setPointerCapture(event.pointerId);
            const startX = event.clientX;
            const startValue = Number(get()) || 0;
            const before = editor.snapshot();
            let last = null;
            const move = (moveEvent) => {
                const factor = moveEvent.shiftKey ? 10 : moveEvent.altKey ? 0.1 : 1;
                const value = clamp(round(startValue + (moveEvent.clientX - startX) * step * factor, places));
                if(live) {
                    live(value);
                    return;
                }

                // no live preview (scene size, grid): show the number now, apply once on release
                last = value;
                input.dataset.scrubbing = '1';
                input.value = String(value);
            };
            const up = () => {
                label.removeEventListener('pointermove', move);
                label.removeEventListener('pointerup', up);
                delete input.dataset.scrubbing;
                if(live) {
                    editor.endChange(before, 'Change ' + (title || axis || 'value'));
                    return;
                }

                if(last !== null && last !== startValue) {
                    set(last);
                }
            };
            label.addEventListener('pointermove', move);
            label.addEventListener('pointerup', up);
        });
    },

    number(opts) {
        const { axis, get, set, step = 1, places = 2, min, max, title } = opts;
        const input = h('input', { type: 'text', inputmode: 'decimal', spellcheck: 'false', title });
        const clamp = (value) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, value));
        this.bindings.push({ input, get, places });
        input.addEventListener('change', () => {
            const value = parseFloat(input.value);
            if (!Number.isFinite(value)) {
                this.refreshValues();
                return;
            }
            set(clamp(value));
        });
        input.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                input.blur();
            }
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault();
                const delta = (event.key === 'ArrowUp' ? 1 : -1) * step * (event.shiftKey ? 10 : 1);
                set(clamp(round((parseFloat(input.value) || 0) + delta, places)));
            }
        });
        const label = h('span', { class: 'axis' + (axis === 'X' ? ' x' : axis === 'Y' ? ' y' : ''), title: 'Drag to change' }, axis || '');
        this.scrubber(label, { ...opts, step, places, clamp, input });

        return h('div', { class: 'input' }, label, input);
    },

    numberPair(label, keys, fields, opts = {}) {
        const axes = opts.axes || ['X', 'Y'];
        return this.prop(label, ...keys.map((key, idx) => this.number({ axis: axes[idx], title: key, ...fields(key), ...opts })));
    },

    text({ get, set, placeholder, readonly }) {
        const input = h('input', { type: 'text', spellcheck: 'false', placeholder, readonly });
        this.bindings.push({ input, get });
        input.addEventListener('change', () => set(input.value));
        input.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                input.blur();
            }
        });

        return h('div', { class: 'input' + (readonly ? ' readonly' : '') }, input);
    },

    fontInput(get, set) {
        const field = this.text({ get, set });
        const arrow = h('button', { class: 'font-arrow', title: 'Pick a font' }, '▾');
        arrow.addEventListener('click', () => {
            const bounds = field.getBoundingClientRect();
            const menu = contextMenu(bounds.left, bounds.bottom + 2, fontMenuItems(get(), set), 'font-menu');
            menu.style.minWidth = bounds.width + 'px';
        });
        field.append(arrow);

        return field;
    },

    readonly(get) {
        return this.text({ get, set: () => {}, readonly: true });
    },

    select(options, value, onChange) {
        const select = h('select', {}, Object.entries(options).map(([key, label]) => h('option', { value: key }, label)));
        select.value = value;
        select.addEventListener('change', () => onChange(select.value));

        return h('div', { class: 'input' }, select);
    },

    color(value, onChange) {
        const start = fullHex(value || '#ffffff');
        const input = h('input', { type: 'color', value: start });
        const hex = h('input', { class: 'hex', value: start, spellcheck: 'false', maxlength: 7 });
        input.addEventListener('input', () => {
            hex.value = input.value;
        });
        input.addEventListener('change', () => onChange(input.value));
        hex.addEventListener('change', () => {
            const full = fullHex(hex.value);
            if (!/^#[0-9a-f]{6}$/.test(full)) {
                hex.value = input.value;
                return;
            }
            input.value = full;
            onChange(full);
        });

        return h('div', { class: 'input color-input' }, input, hex);
    },

    checkbox(label, get, onChange) {
        const input = h('input', { type: 'checkbox' });
        this.bindings.push({ input, get });
        input.addEventListener('change', () => onChange(input.checked));

        return h('label', { class: 'check' }, input, label);
    },

    segmented(options, value, onChange) {
        return h('div', { class: 'segmented' }, Object.entries(options).map(([key, label]) =>
            h('button', { class: key === value ? 'active' : '', onclick: () => onChange(key) }, label)));
    },

    prop(label, ...controls) {
        const list = controls.filter(Boolean);
        return h('div', { class: 'prop' }, h('label', { title: label }, label), list.length > 1 ? h('div', { class: 'pair' }, list) : list[0]);
    },

    card(glyphClass, letter, title, subtitle) {
        return h('div', { class: 'card' }, h('span', { class: 'glyph ' + glyphClass }, letter),
            h('div', {}, h('div', { class: 'title' }, title), h('div', { class: 'subtitle' }, subtitle)));
    },

    alpha(get, set, live) {
        const range = h('input', { type: 'range', min: 0, max: 1, step: 0.01 });
        this.bindings.push({ input: range, get, places: 2 });
        let before = null;
        range.addEventListener('input', () => {
            before = before || editor.snapshot();
            live(Number(range.value));
        });
        range.addEventListener('change', () => {
            const snap = before;
            before = null;
            if (snap) {
                editor.endChange(snap, 'Alpha');
                return;
            }
            set(Number(range.value));
        });

        return h('div', { class: 'slider-row' }, range, this.number({ axis: 'α', get, set, live, step: 0.01, places: 2, min: 0, max: 1, title: 'alpha' }));
    },

    blankSceneProps(meta) {
        const sizeField = (key) => ({ get: () => meta[key], set: (value) => editor.setSceneProps({ [key]: Math.round(value) }), min: 16 });
        return [
            this.numberPair('Size', ['width', 'height'], sizeField, { axes: ['W', 'H'] }),
            this.prop('Background', this.color(meta.background, (value) => editor.setSceneProps({ background: value }))),
        ];
    },

    async renameSceneTo(value) {
        if (!await editor.applySceneName(editor.active, value)) {
            this.refreshValues();
        }
    },

    sceneProps(meta) {
        const props = [
            this.prop('Class', this.text({ get: () => editor.active, set: (value) => this.renameSceneTo(value), placeholder: 'Scene class name' })),
            this.prop('Key', this.text({ get: () => meta.key || '', set: (value) => editor.setSceneKey(value), placeholder: className(editor.active) })),
        ];
        props.push(...this.blankSceneProps(meta));
        const isStart = editor.project.startScene === editor.active;
        props.push(this.prop('Start', isStart
            ? this.readonly(() => 'The game starts in this scene')
            : miniButton('Start the game here', () => editor.setStartScene(editor.active))));

        return props;
    },

    projectFacts() {
        const settings = editor.project.settings || {};
        return [
            settings.physics === 'arcade' ? `Arcade physics, gravity ${settings.gravityX || 0}, ${settings.gravityY || 0}` : 'No physics',
            settings.pixelArt ? 'Pixel art' : null,
            `Scale ${(settings.scaleMode || 'FIT').toLowerCase()}`,
            settings.format === 'module' ? 'ES modules' : 'Script tags',
        ].filter(Boolean).join(' · ');
    },

    renderScene(panel) {
        const doc = editor.doc;
        const meta = editor.sceneMeta(editor.active);
        const data = editor.area;
        panel.append(this.card('scene', 'S', editor.active, `Scene · ${data.width}×${data.height}`));
        panel.append(this.section('Scene', this.sceneProps(meta)));

        const editorProps = [this.prop('Grid size', this.number({ axis: 'px', get: () => doc.settings.gridSize || 5, set: (value) => editor.setSetting('gridSize', Math.max(1, Math.round(value)), 'Grid size'), min: 1, title: 'grid size' }))];
        panel.append(this.section('Editor', editorProps));
        panel.append(this.section('Project', h('div', { class: 'hint' },
            h('div', {}, this.projectFacts()),
            h('div', { class: 'row-buttons' }, miniButton('Project settings…', () => editor.showProjectSettings())))));

        panel.append(this.sceneListsSection(doc));

        const counts = [plural(doc.objects.length, 'object'), plural(doc.interactions.length, 'interaction')];
        panel.append(this.section('Contents', h('div', { class: 'hint' },
            h('div', {}, counts.filter(Boolean).join(' · ')),
            h('div', { class: 'row-buttons' }, miniButton('View generated code', () => editor.viewCode())))));
    },

    alignSection(title, count = 1) {
        const grid = h('div', { class: 'align-grid' }, ALIGNS.map(([mode, glyph, tip]) =>
            h('button', { title: tip, onclick: () => editor.align(mode) }, glyph)));
        if(count < 3) {
            return this.section(title, grid);
        }

        const spread = h('div', { class: 'align-grid distribute' }, DISTRIBUTES.map(([axis, glyph, tip]) =>
            h('button', { title: tip, onclick: () => editor.distribute(axis) }, glyph)));

        return this.section(title, [grid, spread]);
    },

    sceneListsSection(doc) {
        const rows = doc.lists.map((list) => {
            const count = list.objects.filter((id) => editor.objectById(id)).length;
            const scope = list.scope || 'class';
            const rename = (value) => {
                if(!editor.renameList(list.id, value)) {
                    this.refreshValues();
                }
            };
            const inCode = scope === 'local' ? `${codeName(list.name)} (local)` : `this.${codeName(list.name)}`;

            return h('div', { class: 'rule' },
                h('button', { class: 'remove', title: 'Delete the list (keeps the objects)', onclick: () => editor.deleteList(list.id) }, '×'),
                this.prop('Name', this.text({ get: () => list.name, set: rename })),
                this.prop('Scope', this.segmented(SCOPES, scope, (value) => editor.setListScope(list.id, value))),
                this.prop('Code', this.readonly(() => inCode)),
                this.prop('Has', h('div', { class: 'pair list-pair' }, h('span', { class: 'note' }, plural(count, 'object')),
                    miniButton('Select', () => editor.selectList(list.id), { title: 'Select everything in ' + list.name }))));
        });
        const empty = h('p', { class: 'note' }, 'Lists group objects into an array field, like ', h('code', {}, 'this.coins'), '. Select objects and add them from the inspector.');

        return this.section('Lists', rows.length ? rows : empty, miniButton('+ New', () => editor.newList([])));
    },

    // which lists the selected objects are in, ticking one adds or removes all of them
    objectListsSection(objects) {
        const ids = objects.filter((object) => object.type !== 'point').map((object) => object.id);
        if(!ids.length) {
            return null;
        }

        const lists = editor.doc.lists;
        const checks = lists.map((list) => this.checkbox(list.name, () => ids.every((id) => list.objects.includes(id)),
            (value) => editor.setListMembers(list.id, ids, value)));
        const body = checks.length ? h('div', { class: 'checks', style: 'flex-direction: column; gap: 4px' }, checks) : h('p', { class: 'note' }, 'Not in any list yet.');

        return this.section('Lists', body, miniButton('+ New', () => editor.newList(ids)));
    },

    renderMany(panel, objects) {
        panel.append(this.card('scene', String(objects.length), `${objects.length} objects`, objects.map((object) => object.name).join(', ')));
        panel.append(this.alignSection('Align', editor.selectedIds().length));
        const lists = this.objectListsSection(objects);
        if(lists) {
            panel.append(lists);
        }

        panel.append(this.section('Arrange', h('div', { class: 'row-buttons' },
            miniButton('Duplicate', () => editor.duplicateSelection()),
            miniButton('To front', () => editor.reorderSelection('front')),
            miniButton('To back', () => editor.reorderSelection('back')),
            miniButton('Lock', () => editor.setFlagOnSelection('locked', true)),
            miniButton('Delete', () => editor.deleteSelection(), { danger: true }))));
        panel.append(h('p', { class: 'note', style: 'padding: 8px 12px' }, 'Drag any of them in the scene to move them together, or use the arrow keys.'));
    },

    objectFields(object) {
        const set = (key, label) => (value) => editor.change(label || 'Change ' + key, () => {
            object[key] = value;
        });
        const get = (key, fallback) => () => object[key] ?? fallback;
        const live = (key) => (value) => editor.setObjectsValuesLive(new Map([[object.id, { [key]: value }]]));
        const field = (key, label, fallback) => ({ get: get(key, fallback), set: set(key, label), live: live(key) });

        return { set, get, live, field };
    },

    variableSection(object, { get }) {
        const isField = object.scope === 'class' || object.scope === 'public';
        const inCode = () => (object.type === 'point' ? `this.points.${object.name}` : isField ? `this.${codeName(object.name)}` : `${codeName(object.name)} (local)`);
        const rename = (value) => {
            if (!editor.renameObject(object, value)) {
                this.refreshValues();
            }
        };
        const scope = this.segmented(SCOPES, object.scope || 'local', (value) => editor.change('Scope', () => {
            object.scope = value;
        }));

        return this.section('Variable', [
            this.prop('Name', this.text({ get: get('name'), set: rename })),
            object.type === 'point' ? null : this.prop('Scope', scope),
            this.prop('In code', this.readonly(inCode)),
        ]);
    },

    transformSection(object, { field }) {
        const scaled = object.type === 'image' || object.type === 'text';
        const rows = [this.numberPair('Position', ['x', 'y'], (key) => field(key, 'Move'))];
        if (scaled) {
            rows.push(this.numberPair('Scale', ['scaleX', 'scaleY'], (key) => field(key, 'Scale', 1), { step: 0.01, places: 3 }));
        }
        if(SHAPE_TYPES.includes(object.type) || hasOwnSize(object)) {
            const keys = isThreeSlice(object) ? ['width'] : ['width', 'height'];
            rows.push(this.numberPair('Size', keys, (key) => field(key, 'Resize'), { axes: ['W', 'H'], min: 1 }));
        }
        if (object.type !== 'point') {
            rows.push(this.prop('Angle', this.number({ axis: '°', title: 'angle', ...field('angle', 'Rotate', 0) })));
        }
        if (scaled) {
            rows.push(this.numberPair('Origin', ['originX', 'originY'], (key) => field(key, 'Origin', 0.5), { step: 0.01, places: 3 }));
            rows.push(this.prop('Set origin', this.originGrid(object)));
        }

        if(object.type !== 'point') {
            rows.push(this.numberPair('Scroll', ['scrollFactorX', 'scrollFactorY'], (key) => field(key, 'Scroll factor', 1), { step: 0.01, places: 3 }));
        }

        return this.section('Transform', rows);
    },

    originGrid(object) {
        const spots = [0, 0.5, 1].flatMap((oy) => [0, 0.5, 1].map((ox) => [ox, oy]));

        return h('div', { class: 'origin-grid' }, spots.map(([ox, oy]) => {
            const on = (object.originX ?? 0.5) === ox && (object.originY ?? 0.5) === oy;
            const tip = `Origin ${ox}, ${oy} without moving the object`;

            return h('button', { class: on ? 'on' : '', title: tip, onclick: () => editor.setOriginKeepPlace(ox, oy) });
        }));
    },

    blendOptions(object) {
        const ret = { ...BLEND_OPTIONS };
        if(object.blendMode && !ret[object.blendMode]) {
            ret[object.blendMode] = object.blendMode.toLowerCase().replace(/_/g, ' ') + ' (canvas only)';
        }

        return ret;
    },

    cornerAlphaRows(object, { field }) {
        if(!hasCornerAlpha(object)) {
            return [];
        }

        const pair = (keys) => keys.map((key, idx) => this.number({ axis: idx ? 'R' : 'L', title: key, step: 0.01, places: 2, min: 0, max: 1, ...field(key, 'Corner alpha', object.alpha ?? 1) }));
        const reset = () => editor.change('Reset corner alpha', () => CORNER_ALPHA_KEYS.forEach((key) => delete object[key]));

        return [
            this.prop('Alpha top', ...pair(['alphaTopLeft', 'alphaTopRight']), cornerAlpha(object) ? miniButton('Reset', reset) : null),
            this.prop('Alpha bottom', ...pair(['alphaBottomLeft', 'alphaBottomRight'])),
        ];
    },

    visibilitySection(object, fields) {
        const { set, get, live } = fields;
        const rows = [this.prop('Visible', this.checkbox('Visible', () => object.visible !== false, (value) => set('visible', value ? 'Show' : 'Hide')(value)))];
        if (object.type !== 'zone' && object.type !== 'point') {
            rows.push(this.prop('Alpha', this.alpha(get('alpha', 1), set('alpha', 'Alpha'), live('alpha'))));
            rows.push(...this.cornerAlphaRows(object, fields));
            rows.push(this.prop('Blend', this.select(this.blendOptions(object), object.blendMode || 'NORMAL', (value) => set('blendMode', 'Blend mode')(value === 'NORMAL' ? undefined : value))));
        }
        rows.push(this.prop('Editor', this.checkbox('Locked (not clickable in the scene)', () => object.locked, (value) => set('locked', value ? 'Lock' : 'Unlock')(value))));

        return this.section('Visibility', rows);
    },

    textureSources(object) {
        const options = Object.fromEntries([
            ...editor.assets.map((asset) => [asset.url, asset.name]),
            ...editor.atlases.map((atlas) => [atlas.url, atlas.name + ' (atlas)']),
        ]);
        options[object.asset] = options[object.asset] || object.asset;

        return options;
    },

    setTexture(object, asset, frame) {
        editor.change(frame ? 'Change frame' : 'Change texture', () => {
            object.asset = asset;
            object.frame = frame;
            if (!frame) {
                delete object.frame;
            }
        });
    },

    texturePreview(object, atlas) {
        const frame = atlas && atlas.frames.find((item) => item.name === object.frame);
        const picture = frame ? frameCanvas(frame, 200) : h('img', { src: projectFileUrl(object.asset), style: 'max-width: 280px; max-height: 100px' });

        return h('div', { class: 'block', style: 'width: 100%; margin-top: 8px; cursor: default' }, h('div', { class: 'thumb', style: 'aspect-ratio: auto; height: 120px' }, picture));
    },

    // turning it on starts the tile sprite or nine slice at the size the image has now
    setImageKind(object, kind, value) {
        const view = editor.viewport.views.get(object.id);
        editor.change(value ? 'Make ' + (kind === 'tile' ? 'tile sprite' : 'nine slice') : 'Make image', () => {
            delete object.tile;
            delete object.slice;
            if(!value) {
                return;
            }

            object[kind] = true;
            object.width = object.width || Math.round(view && !view.pending ? view.width : 64);
            object.height = object.height || Math.round(view && !view.pending ? view.height : 64);
            if(kind === 'slice' && object.leftWidth === undefined) {
                Object.assign(object, { leftWidth: 10, rightWidth: 10, topHeight: 10, bottomHeight: 10 });
            }
        });
    },

    textureSection(object, fields) {
        const { set } = fields;
        const atlas = /\.json$/i.test(object.asset) ? editor.atlasByUrl(object.asset) : null;
        const pickSource = (value) => {
            const next = editor.atlasByUrl(value);
            this.setTexture(object, value, next && next.frames[0] ? next.frames[0].name : undefined);
        };
        const rows = [this.prop('Texture', this.select(this.textureSources(object), object.asset, pickSource))];
        if (atlas) {
            const frames = Object.fromEntries(atlas.frames.map((frame) => [frame.name, frame.name]));
            frames[object.frame] = frames[object.frame] || object.frame + ' (missing)';
            rows.push(this.prop('Frame', this.select(frames, object.frame, (value) => this.setTexture(object, object.asset, value))));
        }
        const tinted = isTinted(object);
        rows.push(this.prop('Repeat', this.checkbox('Tile sprite (repeats to fill its size)', () => object.tile, (value) => this.setImageKind(object, 'tile', value))));
        if(object.tile) {
            rows.push(this.numberPair('Tile offset', ['tilePositionX', 'tilePositionY'], (key) => fields.field(key, 'Tile offset', 0)));
            rows.push(this.numberPair('Tile scale', ['tileScaleX', 'tileScaleY'], (key) => fields.field(key, 'Tile scale', 1), { step: 0.01, places: 3 }));
        }

        rows.push(this.prop('Slice', this.checkbox('Nine slice (corners keep their size)', () => object.slice, (value) => this.setImageKind(object, 'slice', value))));
        if(object.slice) {
            rows.push(this.numberPair('Left / right', ['leftWidth', 'rightWidth'], (key) => fields.field(key, 'Slice', 0), { axes: ['L', 'R'], min: 0 }));
            rows.push(this.numberPair('Top / bottom', ['topHeight', 'bottomHeight'], (key) => fields.field(key, 'Slice', 0), { axes: ['T', 'B'], min: 0 }));
        }

        if(!object.slice) {
            rows.push(this.prop('Flip', h('div', { class: 'checks' },
                this.checkbox('X', () => object.flipX, set('flipX', 'Flip')),
                this.checkbox('Y', () => object.flipY, set('flipY', 'Flip')))));
        }

        return this.section('Texture', [
            ...rows,
            this.prop('Tint', this.color(object.tint, set('tint', 'Tint')), tinted ? miniButton('Clear', () => set('tint', 'Clear tint')('#ffffff')) : null),
            this.prop('Tint fill', this.checkbox('Solid colour (setTintFill)', () => object.tintFill, (value) => set('tintFill', 'Tint fill')(value || undefined))),
            this.texturePreview(object, atlas),
        ]);
    },

    setShadow(object, part, value) {
        editor.change('Text shadow', () => {
            object[part] = value || undefined;
            if(value && object.shadowX === undefined && object.shadowY === undefined) {
                Object.assign(object, { shadowX: 3, shadowY: 3, shadowColor: '#000000' });
            }
        });
    },

    shadowRows(object, { set, field }) {
        const rows = [this.prop('Shadow', h('div', { class: 'checks' },
            this.checkbox('Fill', () => object.shadowFill, (value) => this.setShadow(object, 'shadowFill', value)),
            this.checkbox('Outline', () => object.shadowStroke, (value) => this.setShadow(object, 'shadowStroke', value))))];
        if(!textShadow(object)) {
            return rows;
        }

        rows.push(this.numberPair('Shadow offset', ['shadowX', 'shadowY'], (key) => field(key, 'Shadow offset', 0)));
        rows.push(this.prop('Shadow blur', this.number({ axis: 'px', min: 0, title: 'shadow blur', ...field('shadowBlur', 'Shadow blur', 0) }),
            this.color(object.shadowColor || '#000000', set('shadowColor', 'Shadow color'))));

        return rows;
    },

    textSection(object, { set, get, field }) {
        const textarea = h('textarea', { rows: 2, spellcheck: 'false', style: 'width: 100%; resize: vertical; padding: 5px 6px; border: 1px solid var(--line-soft); border-radius: 4px; background: var(--field); outline: none' });
        this.bindings.push({ input: textarea, get: get('text', '') });
        textarea.addEventListener('change', () => set('text', 'Edit text')(textarea.value));
        const wrap = field('wrapWidth', 'Word wrap', 0);

        return this.section('Text', [
            this.prop('Text', textarea),
            this.prop('Style', this.segmented({ '': 'Regular', bold: 'Bold', italic: 'Italic', 'bold italic': 'Both' }, object.fontStyle || '', (value) => set('fontStyle', 'Font style')(value || undefined))),
            this.prop('Font', this.fontInput(get('font', 'Arial'), set('font', 'Font'))),
            this.prop('Size', this.number({ axis: 'px', min: 4, title: 'font size', ...field('fontSize', 'Font size', 20) }), this.color(object.color, set('color', 'Text color'))),
            this.prop('Outline', this.number({ axis: 'px', min: 0, title: 'outline', ...field('strokeThickness', 'Outline', 0) }), this.color(object.stroke || '#000000', set('stroke', 'Outline color'))),
            this.prop('Background', this.checkbox('Fill', () => Boolean(object.backgroundColor), (value) => set('backgroundColor', 'Text background')(value ? '#000000' : undefined)),
                object.backgroundColor ? this.color(object.backgroundColor, set('backgroundColor', 'Text background')) : null),
            this.prop('Align', this.segmented({ left: 'Left', center: 'Center', right: 'Right' }, object.align || 'left', set('align', 'Align text'))),
            this.prop('Wrap', this.number({ axis: 'W', min: 0, title: 'wrap width (0 = off)', ...wrap, set: (value) => wrap.set(value || 0) })),
            this.numberPair('Fixed size', ['fixedWidth', 'fixedHeight'], (key) => field(key, 'Fixed size', 0), { axes: ['W', 'H'], min: 0 }),
            this.numberPair('Padding', PADDING_KEYS, (key) => field(key, 'Padding', 0), { axes: ['L', 'T', 'R', 'B'] }),
            this.prop('Max lines', this.number({ axis: '≡', min: 0, title: 'max lines (0 = no limit)', ...field('maxLines', 'Max lines', 0) })),
            this.prop('Resolution', this.number({ axis: '×', min: 0, title: 'resolution (0 = game default)', ...field('resolution', 'Resolution', 0) })),
            this.prop('Line spacing', this.number({ axis: 'px', title: 'extra space between lines', ...field('lineSpacing', 'Line spacing', 0) })),
            this.prop('Letter spacing', this.number({ axis: 'px', title: 'extra space between letters', ...field('letterSpacing', 'Letter spacing', 0) })),
            ...this.shadowRows(object, { set, field }),
        ]);
    },

    shapeSection(object, { set, field }) {
        return this.section('Shape', [
            this.prop('Fill', this.color(object.fill, set('fill', 'Fill')),
                this.number({ axis: 'α', step: 0.01, min: 0, max: 1, title: 'fill alpha', ...field('fillAlpha', 'Fill alpha', 1) })),
            this.prop('Stroke', this.color(object.stroke, set('stroke', 'Stroke')),
                this.number({ axis: 'px', min: 0, title: 'stroke width', ...field('strokeWidth', 'Stroke width', 0) }),
                this.number({ axis: 'α', step: 0.01, min: 0, max: 1, title: 'stroke alpha', ...field('strokeAlpha', 'Stroke alpha', 1) })),
        ]);
    },

    physicsSection(object, { set, get, field }) {
        if ((editor.project.settings || {}).physics !== 'arcade') {
            return this.section('Physics', h('div', { class: 'hint' },
                h('div', {}, 'Arcade physics is off for this project.'),
                h('div', { class: 'row-buttons' }, miniButton('Turn on Arcade physics', () => editor.setProjectSettings({ physics: 'arcade' })))));
        }
        const body = object.body || 'none';
        const setOrClear = (key, label) => (value) => set(key, label)(value && value !== 'none' ? value : undefined);
        const rows = [this.prop('Body', this.segmented({ none: 'None', dynamic: 'Dynamic', static: 'Static' }, body, setOrClear('body', 'Physics body')))];
        if(body !== 'none') {
            rows.push(this.prop('Shape', this.segmented({ box: 'Box', circle: 'Circle' }, object.bodyCircle ? 'circle' : 'box', (value) => set('bodyCircle', 'Body shape')(value === 'circle' || undefined))));
            rows.push(object.bodyCircle
                ? this.prop('Radius', this.number({ axis: 'R', title: 'radius, 0 uses half the width', min: 0, ...field('bodyRadius', 'Body radius', 0) }))
                : this.numberPair('Body size', ['bodyWidth', 'bodyHeight'], (key) => field(key, 'Body size', 0), { axes: ['W', 'H'], min: 0 }));
            rows.push(this.numberPair('Body offset', ['bodyOffsetX', 'bodyOffsetY'], (key) => field(key, 'Body offset', 0)));
        }

        if (body === 'dynamic') {
            rows.push(this.prop('Bounce', this.number({ axis: '↥', get: get('bounce', 0), set: set('bounce', 'Bounce'), step: 0.05, places: 2, min: 0, max: 1, title: 'bounce (0 to 1)' })));
            rows.push(this.prop('Options', h('div', { class: 'checks', style: 'flex-direction: column; gap: 4px' },
                this.checkbox('Collide with the world edges', () => object.worldBounds, setOrClear('worldBounds', 'World bounds')),
                this.checkbox('Ignore gravity', () => object.noGravity, setOrClear('noGravity', 'Gravity')),
                this.checkbox('Immovable', () => object.immovable, setOrClear('immovable', 'Immovable')),
                this.checkbox('Can be pushed', () => !object.notPushable, (value) => setOrClear('notPushable', 'Pushable')(!value)))));
            rows.push(this.prop('Mass', this.number({ get: get('mass', 1), set: set('mass', 'Mass'), step: 0.1, places: 2, min: 0.01, title: 'mass, used when bodies push each other' })));
            for(const { label, keys, axes, min } of BODY_MOTION) {
                rows.push(this.numberPair(label, keys, (key) => field(key, label, 0), { axes, min }));
            }
        }
        rows.push(h('p', { class: 'note' }, BODY_NOTES[body]));

        return this.section('Physics', rows);
    },

    // key / value pairs the game reads back with object.getData('hp')
    dataSection(object) {
        const entries = object.data || [];
        const add = () => editor.change('Add data', () => {
            const keys = new Set(entries.map((entry) => entry.key));
            let idx = 1;
            while(keys.has('key' + idx)) {
                idx++;
            }

            object.data = [...entries, { key: 'key' + idx, value: '0' }];
        });
        const remove = (idx) => editor.change('Remove data', () => {
            object.data = entries.filter((entry, pos) => pos !== idx);
        });
        const setKey = (entry) => (value) => {
            const key = value.trim();
            if(!key || entries.some((item) => item.key === key)) {
                this.refreshValues();
                return;
            }

            editor.change('Rename data', () => {
                entry.key = key;
            });
        };
        const setValue = (entry) => (value) => editor.change('Change data', () => {
            entry.value = value;
        });

        const rows = entries.map((entry, idx) => h('div', { class: 'data-row' },
            this.text({ get: () => entry.key, set: setKey(entry), placeholder: 'key' }),
            this.text({ get: () => entry.value, set: setValue(entry), placeholder: 'value' }),
            h('button', { class: 'remove', title: 'Remove', onclick: () => remove(idx) }, '×')));
        const owner = (object.scope === 'class' || object.scope === 'public' ? 'this.' : '') + codeName(object.name);
        const note = h('p', { class: 'note' }, 'Read in code with ', h('code', {}, `${owner}.getData('key')`), '. Numbers and true/false keep their type.');

        return this.section('Data', [...rows, note], miniButton('+ Add', add));
    },

    renderObject(panel, object) {
        const fields = this.objectFields(object);
        const assetName = object.asset ? ' · ' + (object.frame || object.asset.replace('assets/', '')) : '';
        panel.append(this.card(object.type, TYPE_LETTERS[object.type], object.name, (imageKind(object) || TYPE_NAMES[object.type]) + assetName));
        panel.append(this.variableSection(object, fields));
        panel.append(this.transformSection(object, fields));
        panel.append(this.visibilitySection(object, fields));
        if (object.type === 'image') {
            panel.append(this.textureSection(object, fields));
        }
        if (object.type === 'text') {
            panel.append(this.textSection(object, fields));
        }
        if (object.type === 'rectangle' || object.type === 'ellipse') {
            panel.append(this.shapeSection(object, fields));
        }
        if (BODY_TYPES.includes(object.type)) {
            panel.append(this.physicsSection(object, fields));
        }
        if (object.type === 'point') {
            panel.append(this.section('Spawn point', h('p', { class: 'note' }, 'In the generated scene: ', h('code', {}, `this.points.${object.name}`), ' → ', h('code', {}, '{ x, y }'), '.')));
        }
        if (object.type !== 'point') {
            panel.append(this.objectListsSection([object]));
            panel.append(this.dataSection(object));
            panel.append(this.interactions({ kind: 'object', ref: object.id }));
        }

        panel.append(this.alignSection('Align to scene'));
        panel.append(this.section('Arrange', h('div', { class: 'row-buttons' },
            miniButton('Forward', () => editor.reorderSelection('forward'), { title: ']' }),
            miniButton('Backward', () => editor.reorderSelection('backward'), { title: '[' }),
            miniButton('Duplicate', () => editor.duplicateSelection(), { title: 'Ctrl+D' }),
            miniButton('Delete', () => editor.deleteSelection(), { title: 'Delete', danger: true }))));
    },

    addInteraction(source) {
        editor.change('Add interaction', (doc) => {
            doc.interactions.push({
                id: 'r' + doc.nextId++, source, event: 'pointerup', action: 'log', target: null,
                value: 'clicked ' + ((editor.objectById(source.ref) || {}).name || ''),
            });
        });
        editor.collapsedSections.delete('Interactions');
        this.render();
    },

    interactions(source) {
        const rules = rulesFor(source.kind, source.ref);
        const body = rules.length ? rules.map((rule) => this.ruleCard(rule)) : [h('p', { class: 'note' }, 'Nothing happens when this is clicked or hovered yet.')];

        return this.section('Interactions', body, miniButton('+ Add', () => this.addInteraction(source)));
    },

    targetOptions(action) {
        const options = { self: 'This one' };
        if (action.target === 'any') {
            for (const object of editor.doc.objects.filter((item) => item.type !== 'point')) {
                options['object:' + object.id] = object.name + ' (object)';
            }
        }

        return options;
    },

    changeAction(item, value) {
        item.action = value;
        const action = ACTIONS[value];
        item.target = action.target ? item.target || { kind: 'self' } : null;
        if (!action.value) {
            delete item.value;
        }
        if (SCENE_ACTIONS[value] && !item.value) {
            item.value = (editor.project.scenes.find((scene) => scene.name !== editor.active) || editor.project.scenes[0]).name;
        }
    },

    targetProp(rule, action, update) {
        const options = this.targetOptions(action);
        const value = !rule.target || rule.target.kind === 'self' ? 'self' : rule.target.kind + ':' + rule.target.ref;
        options[value] = options[value] || value.replace(/^\w+:/, '');

        return this.prop('On', this.select(options, value, (selected) => update('Change target', (item) => {
            const [kind, ...ref] = selected.split(':');
            item.target = kind === 'self' ? { kind: 'self' } : { kind, ref: ref.join(':') };
        })));
    },

    valueProp(rule, action, update) {
        if (!SCENE_ACTIONS[rule.action]) {
            const setValue = (value) => update('Change value', (item) => {
                item.value = value;
            });
            return this.prop(rule.action === 'url' ? 'To' : 'With', this.text({ get: () => rule.value ?? '', placeholder: action.value, set: setValue }));
        }
        const options = Object.fromEntries(editor.project.scenes.map((scene) => [scene.name, scene.name]));
        if (rule.value && !options[rule.value]) {
            options[rule.value] = rule.value + ' (missing)';
        }

        return this.prop('To', this.select(options, rule.value || '', (value) => update('Change scene', (item) => {
            item.value = value;
        })));
    },

    ruleCard(rule) {
        const update = (label, mutate) => editor.change(label, (doc) => mutate(doc.interactions.find((item) => item.id === rule.id)));
        const action = ACTIONS[rule.action] || ACTIONS.log;
        const actionLabels = Object.fromEntries(Object.entries(ACTIONS).map(([key, value]) => [key, value.label]));
        const remove = () => editor.change('Remove interaction', (doc) => {
            doc.interactions = doc.interactions.filter((item) => item.id !== rule.id);
        });

        return h('div', { class: 'rule' },
            h('button', { class: 'remove', title: 'Remove', onclick: remove }, '×'),
            this.prop('When', this.select(EVENTS, rule.event, (value) => update('Change event', (item) => {
                item.event = value;
            }))),
            this.prop('Do', this.select(actionLabels, rule.action, (value) => update('Change action', (item) => this.changeAction(item, value)))),
            action.target ? this.targetProp(rule, action, update) : null,
            action.value ? this.valueProp(rule, action, update) : null);
    },
};
