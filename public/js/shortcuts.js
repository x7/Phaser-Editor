import { h } from './ui.js';

export const SHORTCUTS = [
    { group: 'Tools', rows: [
        ['V', 'Select and transform'], ['W', 'Move (axis arrows)'], ['H', 'Pan the view'], ['R', 'Rectangle'], ['E', 'Ellipse'], ['T', 'Text'],
        ['Z', 'Click zone'], ['P', 'Spawn point'], ['Esc', 'Back to select and deselect'],
    ] },
    { group: 'Selection', rows: [
        ['Click', 'Select and drag'], ['Shift+Click', 'Add or remove from the selection'],
        ['Drag empty space', 'Box select (Shift adds)'], ['Ctrl+A', 'Select all objects'],
    ] },
    { group: 'Edit', rows: [
        ['Ctrl+Z', 'Undo'], ['Ctrl+Shift+Z', 'Redo'], ['Ctrl+C / Ctrl+X / Ctrl+V', 'Copy / cut / paste'],
        ['Ctrl+D', 'Duplicate'], ['Del', 'Delete'], ['Arrows', 'Nudge 1 px (Shift: more)'],
        ['[ / ]', 'Send backward / bring forward'], ['Shift+[ / Shift+]', 'Send to back / bring to front'],
        ['Drag a field label', 'Scrub the value (Shift ×10, Alt ×0.1)'],
    ] },
    { group: 'View', rows: [
        ['Space+Drag', 'Pan with any tool (or middle mouse)'], ['Wheel / + / -', 'Zoom'], ['F', 'Fit the scene'], ['Shift+F', 'Frame the selection'],
        ['G', 'Grid'],
    ] },
    { group: 'Project', rows: [
        ['Ctrl+K', 'Command palette'], ['Ctrl+S', 'Save'], ['Ctrl+Enter', 'Play the scene'], ['Ctrl+E', 'Export the game'],
        ['Ctrl+,', 'Preferences'], ['?', 'This list'],
    ] },
];

export const HOME_SHORTCUTS = [
    ['↑ / ↓', 'Move through projects'], ['Enter', 'Open'], ['Ctrl+N', 'New project'], ['/', 'Search'],
    ['F2', 'Rename'], ['Del', 'Delete'],
];

export function shortcutTable(rows) {
    return h('div', { class: 'shortcuts' }, rows.flatMap(([keys, what]) => [
        h('div', {}, ...keys.split(' / ').flatMap((key, index) => [index ? ' / ' : '', h('kbd', {}, key)])),
        h('div', {}, what)]));
}
