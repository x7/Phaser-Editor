import { h, store, hexToRgb, rgba } from './ui.js';

const KEY = 'pse:prefs';

export const THEMES = {
    dark: { label: 'Dark', swatch: ['#111113', '#19191c', '#2a2a2f'] },
    midnight: { label: 'Midnight', swatch: ['#0a0c11', '#12151c', '#222736'] },
    graphite: { label: 'Graphite', swatch: ['#1e1e20', '#28282b', '#3a3a3f'] },
    light: { label: 'Light', swatch: ['#e9e9ec', '#ffffff', '#ececef'] },
};

export const ACCENTS = ['#f0a63c', '#e0574f', '#9cbb5b', '#4bb3a8', '#5f97cf', '#a58bd6', '#cf86b8', '#dcd8cf'];

export const DEFAULTS = {
    theme: 'dark',
    accent: '#f0a63c',
    fontSize: 13,
    density: 'normal',
    viewportBackground: 'grid',
    viewportColor: '#0d0d0f',
    dimOutside: true,
    gridColor: '#ffffff',
    gridOpacity: 0.07,
    gridSize: 5,
    gridOnStart: false,
    snapOnStart: false,
    wheel: 'zoom',
    zoomSpeed: 1.15,
    nudge: 10,
    pasteOffset: 10,
    autosave: 30,
    thumbnails: true,
    reopenScene: true,
    showStatusPointer: true,
    homeView: 'list',
    version: 2,
};

const OLD_DEFAULTS = { accent: ['#3b82f6', '#e8a13a'], fontSize: [12], viewportColor: ['#131417', '#0f0f0f'], viewportBackground: ['solid'], autosave: [0] };

let current = load();
const listeners = new Set();

function load() {
    const saved = { ...store.get(KEY, {}) };
    if(saved.version === DEFAULTS.version) {
        return { ...DEFAULTS, ...saved };
    }

    for(const [key, values] of Object.entries(OLD_DEFAULTS)) {
        if(values.includes(saved[key])) {
            delete saved[key];
        }
    }

    saved.version = DEFAULTS.version;
    store.set(KEY, saved);

    return { ...DEFAULTS, ...saved };
}

export function prefs() {
    return current;
}

function changed() {
    apply();
    for (const listener of listeners) {
        listener(current);
    }
}

export function setPref(key, value) {
    current = { ...current, [key]: value };
    store.set(KEY, current);
    changed();
}

export function resetPrefs() {
    current = { ...DEFAULTS, homeView: current.homeView };
    store.set(KEY, current);
    changed();
}

export function onPrefs(listener) {
    listeners.add(listener);
}

function redrawWhileShown(element, draw) {
    const listener = () => {
        if (!element.isConnected) {
            listeners.delete(listener);
            return;
        }
        draw();
    };
    listeners.add(listener);
}

export function toggleLight() {
    if (current.theme === 'light') {
        setPref('theme', current.lastDark || 'dark');
        return;
    }
    current = { ...current, lastDark: current.theme };
    setPref('theme', 'light');
}

const SUN = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4" class="line"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" class="line"/></svg>';
const MOON = '<svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" class="line"/></svg>';

export function themeToggle() {
    const button = h('button', { class: 'icon-button theme-toggle', type: 'button', onclick: toggleLight });
    const draw = () => {
        const light = current.theme === 'light';
        button.innerHTML = light ? MOON : SUN;
        button.title = light ? 'Dark mode' : 'Light mode';
    };
    draw();
    onPrefs(draw);

    return button;
}

window.addEventListener('storage', (event) => {
    if (event.key === KEY) {
        current = load();
        changed();
    }
});

function mix(hex, other, amount) {
    const a = hexToRgb(hex);
    const b = hexToRgb(other);
    const rgb = a.map((channel, idx) => Math.round(channel * (1 - amount) + b[idx] * amount));

    return '#' + rgb.map((channel) => channel.toString(16).padStart(2, '0')).join('');
}

export function contrastText(hex) {
    const [r, g, b] = hexToRgb(hex);
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

    return luminance > 0.62 ? '#111214' : '#ffffff';
}

export function apply() {
    const root = document.documentElement;
    const theme = THEMES[current.theme] ? current.theme : 'dark';
    const accent = /^#[0-9a-f]{6}$/i.test(current.accent) ? current.accent : DEFAULTS.accent;
    const light = theme === 'light';
    root.dataset.theme = theme;
    root.dataset.density = current.density;
    root.style.setProperty('--accent', accent);
    root.style.setProperty('--accent-2', mix(accent, light ? '#000000' : '#ffffff', 0.18));
    root.style.setProperty('--accent-soft', rgba(accent, light ? 0.14 : 0.2));
    root.style.setProperty('--on-accent', contrastText(accent));
    root.style.setProperty('--ui-font', current.fontSize + 'px');
    root.style.setProperty('--viewport-color', current.viewportColor);
}

export function formControls(get, set) {
    const options = (list) => list.map(([value, label]) => h('option', { value: String(value) }, label));
    const ret = {
        field(label, control, help) {
            return h('div', { class: 'pref' },
                h('div', { class: 'pref-label' }, h('div', {}, label), help ? h('div', { class: 'pref-help' }, help) : null),
                h('div', { class: 'pref-control' }, control));
        },
        select(key, list, parse = (value) => value) {
            const element = h('select', { class: 'pref-select' }, options(list));
            element.value = String(get(key));
            element.addEventListener('change', () => set(key, parse(element.value)));

            return element;
        },
        toggle(key) {
            const input = h('input', { type: 'checkbox', checked: get(key) });
            input.addEventListener('change', () => set(key, input.checked));

            return h('label', { class: 'switch' }, input, h('span', { class: 'switch-track' }));
        },
        number(key, min, max, { step = 1, fallback = min, placeholder = '', blankZero = false } = {}) {
            const shown = (value) => (blankZero && !value ? '' : value);
            const input = h('input', { class: 'pref-number', type: 'number', min, max, step, value: shown(get(key)), placeholder });
            input.addEventListener('change', () => {
                const value = input.value === '' ? fallback : Math.min(max, Math.max(min, Number(input.value)));
                input.value = shown(value);
                set(key, value);
            });

            return input;
        },
        color(key) {
            const input = h('input', { class: 'pref-color', type: 'color', value: get(key) });
            input.addEventListener('input', () => set(key, input.value));

            return input;
        },
        segmented(key, list) {
            const wrap = h('div', { class: 'pref-segmented' });
            const draw = () => wrap.replaceChildren(...list.map(([value, label]) => h('button', {
                class: get(key) === value ? 'active' : '', type: 'button',
                onclick: () => {
                    set(key, value);
                    draw();
                },
            }, label)));
            draw();

            return wrap;
        },
    };

    return ret;
}

const form = formControls((key) => current[key], setPref);

function themeOption(key, theme, redraw) {
    const pick = () => {
        setPref('theme', key);
        redraw();
    };
    return h('button', { class: 'theme-option' + (current.theme === key ? ' active' : ''), type: 'button', onclick: pick },
        h('span', { class: 'theme-sample', style: `background: ${theme.swatch[0]}` },
            h('span', { style: `background: ${theme.swatch[1]}; border-color: ${theme.swatch[2]}` }),
            h('span', { style: `background: ${theme.swatch[2]}` }),
            h('i', { style: `background: ${current.accent}` })),
        h('span', {}, theme.label));
}

function themePicker() {
    const wrap = h('div', { class: 'theme-picker' });
    const draw = () => wrap.replaceChildren(...Object.entries(THEMES).map(([key, theme]) => themeOption(key, theme, draw)));
    draw();
    redrawWhileShown(wrap, draw);

    return wrap;
}

function accentPicker() {
    const custom = h('input', { type: 'color', value: current.accent, title: 'Custom colour' });
    const wrap = h('div', { class: 'accent-picker' });
    const draw = () => {
        const accent = current.accent.toLowerCase();
        const swatches = ACCENTS.map((value) => h('button', {
            class: 'accent-swatch' + (accent === value ? ' active' : ''), type: 'button', title: value,
            style: `background: ${value}`, onclick: () => setPref('accent', value),
        }));
        wrap.replaceChildren(...swatches, h('label', { class: 'accent-swatch custom' + (ACCENTS.includes(accent) ? '' : ' active'), title: 'Custom colour' }, custom));
        custom.value = current.accent;
    };
    custom.addEventListener('input', () => setPref('accent', custom.value));
    draw();
    redrawWhileShown(wrap, draw);

    return wrap;
}

export function prefsSections() {
    const { field, select, toggle, number, color, segmented } = form;
    return [
        { id: 'appearance', title: 'Appearance', rows: [
            field('Theme', themePicker()),
            field('Accent colour', accentPicker(), 'Selection, buttons and highlights.'),
            field('Interface text', select('fontSize', [[11, 'Small (11 px)'], [12, 'Default (12 px)'], [13, 'Large (13 px)'], [14, 'Larger (14 px)']], Number)),
            field('Density', segmented('density', [['compact', 'Compact'], ['normal', 'Normal'], ['roomy', 'Roomy']]), 'Height of rows in the outline and inspector.'),
        ] },
        { id: 'viewport', title: 'Scene view', rows: [
            field('Background', segmented('viewportBackground', [['grid', 'Grid'], ['solid', 'Solid'], ['checker', 'Checker'], ['dots', 'Dots']])),
            field('Background colour', color('viewportColor')),
            field('Dim outside the scene', toggle('dimOutside'), 'Darkens everything outside the game area.'),
            field('Grid colour', color('gridColor')),
            field('Grid opacity', number('gridOpacity', 0.02, 0.6, { step: 0.01, fallback: DEFAULTS.gridOpacity })),
            field('Grid size for new scenes', number('gridSize', 1, 512, { fallback: DEFAULTS.gridSize }), 'Pixels. Each scene can change its own in the inspector.'),
            field('Show grid on open', toggle('gridOnStart')),
            field('Snap on open', toggle('snapOnStart')),
            field('Mouse wheel', select('wheel', [['zoom', 'Zooms'], ['pan', 'Pans (Ctrl + wheel zooms)']])),
            field('Zoom step', select('zoomSpeed', [[1.08, 'Fine'], [1.15, 'Normal'], [1.3, 'Fast']], Number)),
        ] },
        { id: 'editing', title: 'Editing', rows: [
            field('Shift + arrow nudge', number('nudge', 2, 200, { fallback: DEFAULTS.nudge }), 'Pixels moved by Shift + arrow keys.'),
            field('Paste / duplicate offset', number('pasteOffset', 0, 200, { fallback: DEFAULTS.pasteOffset })),
            field('Autosave', select('autosave', [[0, 'Off'], [30, 'Every 30 seconds'], [60, 'Every minute'], [300, 'Every 5 minutes']], Number)),
            field('Save scene thumbnails', toggle('thumbnails'), 'Used by the projects page.'),
            field('Reopen the last scene', toggle('reopenScene'), 'Otherwise a project opens on its start scene.'),
            field('Pointer position in status bar', toggle('showStatusPointer')),
        ] },
    ];
}

apply();

for (const slot of document.querySelectorAll('[data-theme-toggle]')) {
    slot.replaceWith(themeToggle());
}
