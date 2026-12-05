import { fullHex } from './shared.js';

export const $ = (selector, root = document) => root.querySelector(selector);

const PROPS = { class: 'className', html: 'innerHTML', value: 'value' };

function setAttribute(node, key, value) {
    if (key.startsWith('on')) {
        node.addEventListener(key.slice(2), value);
        return;
    }
    if (key === 'checked') {
        node.checked = Boolean(value);
        return;
    }
    if (PROPS[key]) {
        node[PROPS[key]] = value;
        return;
    }
    node.setAttribute(key, value === true ? '' : value);
}

export function h(tag, attributes = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attributes || {})) {
        if (value === undefined || value === null || value === false) {
            continue;
        }
        setAttribute(node, key, value);
    }
    for (const child of children.flat(Infinity)) {
        if (child !== null && child !== undefined && child !== false) {
            node.append(child instanceof Node ? child : document.createTextNode(child));
        }
    }

    return node;
}

const PATHS = {
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" class="line"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6.4 6.4C3.7 8.2 2 12 2 12s4 7 10 7c1.6 0 3-.4 4.3-1" class="line"/>',
    lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3" class="line"/>',
    unlock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2" class="line"/>',
    plus: '<path d="M12 5v14M5 12h14" class="line"/>',
    close: '<path d="M6 6l12 12M18 6L6 18" class="line"/>',
    play: '<path d="M7 4.5l12 7.5-12 7.5z"/>',
    code: '<path d="M9 7l-5 5 5 5M15 7l5 5-5 5" class="line"/>',
    dots: '<circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/>',
    folder: '<path d="M3 6h7l2 2h9v11H3z" class="line"/>',
    scene: '<rect x="3" y="5" width="18" height="14" rx="2" class="line"/><path d="M3 9h18" class="line"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" class="line"/>',
    grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1" class="line"/><rect x="13.5" y="3.5" width="7" height="7" rx="1" class="line"/><rect x="3.5" y="13.5" width="7" height="7" rx="1" class="line"/><rect x="13.5" y="13.5" width="7" height="7" rx="1" class="line"/>',
    template: '<rect x="3" y="3" width="18" height="18" rx="2" class="line"/><path d="M3 9h18M9 9v12" class="line"/>',
    book: '<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3H20v15H5.5A1.5 1.5 0 0 0 4 19.5zM4 19.5A1.5 1.5 0 0 0 5.5 21H20v-3" class="line"/>',
    gear: '<circle cx="12" cy="12" r="3" class="line"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" class="thin"/>',
    search: '<circle cx="11" cy="11" r="6.5" class="line"/><path d="M20 20l-4.2-4.2" class="line"/>',
    external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" class="line"/>',
    star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
};

export function icon(name, className = '') {
    const span = document.createElement('span');
    span.className = 'icon ' + className;
    span.innerHTML = `<svg viewBox="0 0 24 24">${PATHS[name] || ''}</svg>`;

    return span;
}

export const api = {
    async request(method, url, body, headers) {
        const response = await fetch(url, { method, body, headers });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
            throw new Error(data.error || response.statusText);
        }

        return data;
    },
    get(url) {
        return this.request('GET', url);
    },
    send(method, url, value) {
        return this.request(method, url, JSON.stringify(value ?? {}), { 'Content-Type': 'application/json' });
    },
    upload(url, blob) {
        return this.request('PUT', url, blob);
    },
};

export const store = {
    get(key, fallback = null) {
        try {
            const raw = localStorage.getItem(key);
            return raw === null ? fallback : JSON.parse(raw);
        } catch (error) {
            return fallback;
        }
    },
    set(key, value) {
        try {
            localStorage.setItem(key, JSON.stringify(value));
        } catch (error) {
        }
    },
};

export function plural(count, word) {
    return `${count} ${word}${count === 1 ? '' : 's'}`;
}

export function shortPath(path, max = 48) {
    return path && path.length > max ? '…' + path.slice(-(max - 1)) : path || '';
}

export function hexNumber(hex, fallback = 0xffffff) {
    return hex ? parseInt(fullHex(hex).slice(1), 16) : fallback;
}

export function hexToRgb(hex) {
    const value = hexNumber(hex);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

export function rgba(hex, alpha) {
    return `rgba(${hexToRgb(hex).join(', ')}, ${alpha})`;
}

export function relativeTime(iso) {
    if (!iso) {
        return '';
    }
    const seconds = (Date.now() - new Date(iso).getTime()) / 1000;
    if (seconds < 60) {
        return 'just now';
    }
    const units = [[60, 'minute'], [24, 'hour'], [30, 'day'], [12, 'month'], [Infinity, 'year']];
    let value = seconds / 60;
    for (const [size, unit] of units) {
        if (value < size) {
            return plural(Math.floor(value), unit) + ' ago';
        }
        value /= size;
    }

    return '';
}

export function modal({ title, body, actions = [], width = 440, onClose }) {
    const close = () => {
        overlay.remove();
        document.removeEventListener('keydown', onKey, true);
        if (onClose) {
            onClose();
        }
    };
    const primary = actions.find((action) => action.primary);
    const onKey = (event) => {
        if (event.key === 'Escape') {
            event.stopPropagation();
            close();

            return;
        }
        const submits = event.key === 'Enter' && !event.shiftKey && event.target.tagName !== 'TEXTAREA';
        if (submits && primary && !primary.disabled) {
            event.preventDefault();
            event.stopPropagation();
            primary.run(close);
        }
    };
    const footer = h('div', { class: 'modal-actions' }, actions.map((action) => h('button', {
        class: 'button' + (action.primary ? ' primary' : '') + (action.danger ? ' danger' : ''),
        onclick: () => (action.run ? action.run(close) : close()),
    }, action.label)));
    const dialog = h('div', { class: 'modal', style: `width: ${width}px`, role: 'dialog' },
        h('div', { class: 'modal-header' }, h('span', {}, title), h('button', { class: 'icon-button', onclick: close, title: 'Close' }, icon('close'))),
        h('div', { class: 'modal-body' }, body),
        actions.length ? footer : null);
    const overlay = h('div', { class: 'overlay', onmousedown: (event) => {
        if (event.target === overlay) {
            close();
        }
    } }, dialog);
    document.body.append(overlay);
    document.addEventListener('keydown', onKey, true);

    const focus = dialog.querySelector('input, select, textarea');
    if (focus) {
        setTimeout(() => {
            focus.focus();
            focus.select?.();
        }, 0);
    }

    return { close, dialog };
}

function askDialog(title, body, confirm, getValue, cancelled, danger = false) {
    return new Promise((resolve) => {
        let answered = false;
        modal({
            title, width: 400, body,
            onClose: () => {
                if (!answered) {
                    resolve(cancelled);
                }
            },
            actions: [
                { label: 'Cancel', run: (close) => close() },
                { label: confirm, primary: true, danger, run: (close) => {
                    answered = true;
                    resolve(getValue());
                    close();
                } },
            ],
        });
    });
}

export function confirmDialog(title, message, label = 'Delete', danger = true) {
    return askDialog(title, h('p', { class: 'modal-text' }, message), label, () => true, false, danger);
}

export function promptDialog(title, label, value, confirm = 'OK') {
    const input = h('input', { class: 'text-input', value, spellcheck: 'false' });
    return askDialog(title, h('label', { class: 'field-label' }, label, input), confirm, () => input.value.trim(), null);
}

let openMenu = null;

export function closeMenu() {
    if (openMenu) {
        openMenu.remove();
    }
    openMenu = null;
}

function menuItem(item, checks) {
    if (item === '-') {
        return h('div', { class: 'menu-separator' });
    }
    const run = () => {
        closeMenu();
        item.run();
    };

    return h('button', { class: 'menu-item' + (item.danger ? ' danger' : ''), disabled: item.disabled, role: 'menuitem', onclick: run },
        h('span', { class: 'menu-label' }, checks ? h('span', { class: 'menu-check' }, item.checked ? '✓' : '') : null, item.label),
        item.shortcut ? h('span', { class: 'shortcut' }, item.shortcut) : null);
}

export function contextMenu(x, y, items, className = '') {
    closeMenu();
    const checks = items.some((item) => item && item.checked !== undefined);
    const menu = h('div', { class: 'context-menu ' + className, role: 'menu' }, items.filter(Boolean).map((item) => menuItem(item, checks)));
    document.body.append(menu);
    const bounds = menu.getBoundingClientRect();
    menu.style.left = Math.min(x, window.innerWidth - bounds.width - 6) + 'px';
    menu.style.top = Math.min(y, window.innerHeight - bounds.height - 6) + 'px';
    openMenu = menu;

    return menu;
}

window.addEventListener('mousedown', (event) => {
    if (openMenu && !openMenu.contains(event.target)) {
        closeMenu();
    }
}, true);
window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
        closeMenu();
    }
});
window.addEventListener('blur', closeMenu);
