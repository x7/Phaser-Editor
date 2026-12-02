export const SCENE_SIZES = [
    [1280, 720, 'HD landscape'], [1920, 1080, 'Full HD'], [960, 540, 'Small landscape'], [800, 600, '4:3'],
    [720, 1280, 'Portrait'], [1080, 1920, 'Portrait Full HD'], [640, 360, 'Retro'], [320, 180, 'Pixel'],
];

export function className(name) {
    const words = String(name).replace(/[^A-Za-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
    const ret = words.map((word) => word[0].toUpperCase() + word.slice(1)).join('') || 'Scene';

    return /^\d/.test(ret) ? 'Scene' + ret : ret;
}

export function slugify(name) {
    return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'project';
}

export const DEFAULT_BACKGROUND = '#1e2229';

export function emptyScene() {
    return { version: 2, nextId: 1, objects: [], interactions: [], lists: [], settings: {} };
}

export const DEFAULT_SETTINGS = {
    renderer: 'auto',
    width: 0,
    height: 0,
    backgroundColor: '#000000',
    pageBackground: '#000000',
    pixelArt: false,
    antialias: true,
    roundPixels: false,
    fps: 60,
    scaleMode: 'FIT',
    autoCenter: 'CENTER_BOTH',
    physics: 'none',
    gravityX: 0,
    gravityY: 0,
    physicsDebug: false,
    disableContextMenu: false,
    format: 'script',
    indent: 'tab',
};
