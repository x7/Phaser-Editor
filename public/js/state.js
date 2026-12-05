export const editor = {
    project: null,
    assets: [],
    atlases: [],
    scenes: new Map(),
    active: null,
    doc: null,
    area: null,
    selection: null,
    tool: 'select',
    showGrid: false,
    snap: false,
    expanded: new Set(['#objects']),
    collapsedSections: new Set(),
    viewport: null,
};

export const TYPE_NAMES = { image: 'Image', text: 'Text', rectangle: 'Rectangle', ellipse: 'Ellipse', zone: 'Zone', point: 'Spawn point' };
export const TYPE_LETTERS = { image: 'I', text: 'T', rectangle: 'R', ellipse: 'E', zone: 'Z', point: 'P' };
export const EVENTS = { pointerover: 'Mouse enters', pointerout: 'Mouse leaves', pointerdown: 'Mouse down', pointerup: 'Click' };
export const ACTIONS = {
    show: { label: 'Show', target: 'any' },
    hide: { label: 'Hide', target: 'any' },
    toggle: { label: 'Toggle visible', target: 'any' },
    scene: { label: 'Go to scene', value: 'Scene' },
    launch: { label: 'Open scene on top', value: 'Scene' },
    close: { label: 'Close this scene' },
    url: { label: 'Open link', value: 'https://…' },
    log: { label: 'Log message', value: 'Message' },
};

export function round(value, places = 2) {
    const factor = 10 ** places;
    return Math.round(value * factor) / factor;
}

export function rulesFor(kind, ref) {
    return editor.doc.interactions.filter((rule) => rule.source.kind === kind && rule.source.ref === ref);
}

export function projectFileUrl(path = '') {
    return '/projects/' + encodeURIComponent(editor.project.slug) + '/' + path;
}
