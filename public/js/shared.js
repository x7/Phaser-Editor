export const SCENE_SIZES = [
    [1280, 720, 'HD landscape'], [1920, 1080, 'Full HD'], [960, 540, 'Small landscape'], [800, 600, '4:3'],
    [720, 1280, 'Portrait'], [1080, 1920, 'Portrait Full HD'], [640, 360, 'Retro'], [320, 180, 'Pixel'],
];

// a scene class is a global in script mode, class Image would replace the browser's Image that Phaser loads with
const GLOBAL_NAMES = new Set(['Phaser', 'Image', 'Audio', 'Video', 'Text', 'Map', 'Set', 'Array', 'Object', 'Function',
    'Error', 'TypeError', 'Date', 'Math', 'JSON', 'Number', 'String', 'Boolean', 'Symbol', 'Promise', 'RegExp', 'Proxy',
    'Reflect', 'Event', 'Node', 'Element', 'Document', 'Window', 'Option', 'Blob', 'File', 'URL', 'Worker', 'FontFace',
    'ArrayBuffer', 'DOMParser', 'XMLSerializer', 'XMLHttpRequest', 'Request', 'Response', 'Headers', 'Storage', 'Screen',
    'History', 'Location', 'Selection', 'Range', 'Animation', 'Touch', 'Gamepad', 'Notification', 'NaN', 'Infinity']);

export function className(name) {
    const words = String(name).replace(/[^A-Za-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
    const ret = words.map((word) => word[0].toUpperCase() + word.slice(1)).join('') || 'Scene';
    if(GLOBAL_NAMES.has(ret)) {
        return ret + 'Scene';
    }

    return /^\d/.test(ret) ? 'Scene' + ret : ret;
}

export const SCENE_ACTIONS = { scene: 'start', launch: 'launch' };

export function sceneKey(scene) {
    return scene.key || className(scene.name);
}

export function keyOwner(scenes, key, except) {
    return scenes.find((scene) => scene.name !== except && sceneKey(scene) === key) || null;
}

// js keywords plus everything Phaser.Scene already uses, a this.time or this.events field would replace the scene's own
const RESERVED = new Set(['points', 'this', 'class', 'const', 'let', 'var', 'new', 'function', 'return', 'scene',
    'default', 'delete', 'in', 'of', 'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break', 'continue', 'try',
    'catch', 'finally', 'throw', 'typeof', 'instanceof', 'void', 'with', 'yield', 'await', 'import', 'export', 'super',
    'extends', 'static', 'enum', 'null', 'true', 'false', 'undefined', 'NaN', 'Infinity', 'window', 'document', 'Phaser', 'Math', 'console',
    'sys', 'game', 'anims', 'cache', 'registry', 'sound', 'textures', 'events', 'cameras', 'add', 'make', 'children',
    'lights', 'data', 'input', 'load', 'time', 'tweens', 'physics', 'matter', 'scale', 'plugins', 'renderer',
    'constructor', 'init', 'preload', 'create', 'update', 'editorPreload', 'editorCreate', 'camera', 'arguments', 'eval',
    'implements', 'interface', 'package', 'private', 'protected', 'public']);

// the variable / field name an object gets in the generated code
export function codeName(name) {
    let ret = String(name).replace(/[^\w$]/g, '_');
    if(!/^[A-Za-z_$]/.test(ret)) {
        ret = '_' + ret;
    }

    return RESERVED.has(ret) ? ret + '_' : ret;
}

export function slugify(name) {
    return String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'project';
}

export function fullHex(value) {
    const text = String(value).trim().replace(/^#?/, '#').toLowerCase();
    if(/^#[0-9a-f]{8}$/.test(text)) {
        return text.slice(0, 7);
    }

    if(!/^#[0-9a-f]{3}$/.test(text)) {
        return text;
    }

    return '#' + [...text.slice(1)].map((digit) => digit + digit).join('');
}

export function isTinted(object) {
    return Boolean(object.tint) && fullHex(object.tint) !== '#ffffff';
}

export const DEFAULT_BACKGROUND = '#1e2229';

export const SLICE_KEYS = ['leftWidth', 'rightWidth', 'topHeight', 'bottomHeight'];

export function hasOwnSize(object) {
    return Boolean(object.tile || object.slice);
}

export function isThreeSlice(object) {
    return Boolean(object.slice && !object.topHeight && !object.bottomHeight);
}

export function imageKind(object) {
    if(object.slice) {
        return 'Nine slice';
    }

    if(object.tile) {
        return 'Tile sprite';
    }

    return null;
}

export const PADDING_KEYS = ['paddingLeft', 'paddingTop', 'paddingRight', 'paddingBottom'];

export function textPadding(object) {
    const [left, top, right, bottom] = PADDING_KEYS.map((key) => object[key] || 0);

    return { left, top, right, bottom };
}

export const BLEND_NAMES = ['NORMAL', 'ADD', 'MULTIPLY', 'SCREEN', 'OVERLAY', 'DARKEN', 'LIGHTEN', 'COLOR_DODGE', 'COLOR_BURN', 'HARD_LIGHT',
    'SOFT_LIGHT', 'DIFFERENCE', 'EXCLUSION', 'HUE', 'SATURATION', 'COLOR', 'LUMINOSITY', 'ERASE', 'SOURCE_IN', 'SOURCE_OUT', 'SOURCE_ATOP',
    'DESTINATION_OVER', 'DESTINATION_IN', 'DESTINATION_OUT', 'DESTINATION_ATOP', 'LIGHTER', 'COPY', 'XOR'];

export const BODY_MOTION = [
    { label: 'Velocity', setter: 'setVelocity', keys: ['bodyVelocityX', 'bodyVelocityY'], paths: ['velocity.x', 'velocity.y'] },
    { label: 'Acceleration', setter: 'setAcceleration', keys: ['bodyAccelerationX', 'bodyAccelerationY'], paths: ['acceleration.x', 'acceleration.y'] },
    { label: 'Drag', setter: 'setDrag', keys: ['bodyDragX', 'bodyDragY'], paths: ['drag.x', 'drag.y'], min: 0 },
    { label: 'Body gravity', setter: 'setGravity', keys: ['bodyGravityX', 'bodyGravityY'], paths: ['gravity.x', 'gravity.y'] },
    { label: 'Spin', setter: 'setAngularVelocity', keys: ['bodyAngularVelocity'], paths: ['angularVelocity'], axes: ['°/s'] },
    { label: 'Spin accel', setter: 'setAngularAcceleration', keys: ['bodyAngularAcceleration'], paths: ['angularAcceleration'], axes: ['°/s²'] },
    { label: 'Spin drag', setter: 'setAngularDrag', keys: ['bodyAngularDrag'], paths: ['angularDrag'], axes: ['°/s²'], min: 0 },
];

export const CORNER_ALPHA_KEYS = ['alphaTopLeft', 'alphaTopRight', 'alphaBottomLeft', 'alphaBottomRight'];

export function hasCornerAlpha(object) {
    return object.type === 'text' || (object.type === 'image' && !object.slice);
}

export function cornerAlpha(object) {
    if(!hasCornerAlpha(object) || CORNER_ALPHA_KEYS.every((key) => object[key] === undefined)) {
        return null;
    }

    return CORNER_ALPHA_KEYS.map((key) => object[key] ?? object.alpha ?? 1);
}

export function blendMode(object) {
    const idx = BLEND_NAMES.indexOf(object.blendMode);

    return idx > 0 ? idx : 0;
}

export function textShadow(object) {
    if(!object.shadowFill && !object.shadowStroke) {
        return null;
    }

    return {
        offsetX: object.shadowX || 0,
        offsetY: object.shadowY || 0,
        color: object.shadowColor || '#000000',
        blur: object.shadowBlur || 0,
        stroke: Boolean(object.shadowStroke),
        fill: Boolean(object.shadowFill),
    };
}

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
