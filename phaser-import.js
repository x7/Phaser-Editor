'use strict';

const path = require('path');
const { emptyScene, DEFAULT_BACKGROUND, PADDING_KEYS, BLEND_NAMES, CORNER_ALPHA_KEYS, BODY_MOTION } = require('./public/js/shared.js');

const SCOPES = { CLASS: 'class', PUBLIC: 'public' };
const IMAGE_TYPES = new Set(['Image', 'Sprite', 'ArcadeImage', 'ArcadeSprite', 'TileSprite', 'NineSlice', 'ThreeSlice']);
const ARCADE_TYPES = new Set(['ArcadeImage', 'ArcadeSprite']);
const TEXT_TYPES = new Set(['Text', 'BitmapText']);
const GROUP_TYPES = new Set(['Container', 'Layer']);
const BITMAP_ALIGN = ['left', 'center', 'right'];
const FONT_UNITS = { px: 1, em: 10, '%': 0.1, rem: 16, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 };

// Phaser Editor files start with {"id": ..., "sceneType": ...}, ours with {"version": ...}
function isPhaserEditorScene(head) {
    return /"sceneType"\s*:/.test(head) && /"displayList"\s*:|"id"\s*:/.test(head);
}

function stem(file) {
    return path.basename(file).replace(/\.[^.]+$/, '');
}

function textureAsset(texture, assets) {
    if(!texture || !texture.key) {
        return null;
    }

    const hasFrame = (atlas) => atlas.frames.some((frame) => frame.name === texture.frame);
    const named = assets.atlases.filter((atlas) => stem(atlas.url) === texture.key);
    const atlas = named.find(hasFrame) || assets.atlases.find(hasFrame) || named[0];
    if(atlas) {
        return { asset: atlas.url, frame: texture.frame };
    }

    const image = assets.images.find((item) => stem(item.url) === texture.key);
    if(image) {
        return { asset: image.url };
    }

    // a key with no frame can still be a frame of some atlas, e.g. "walking_trigger" -> "walking_trigger.png"
    for(const item of assets.atlases) {
        const frame = item.frames.find((entry) => entry.name === texture.key || stem(entry.name) === texture.key);
        if(frame) {
            return { asset: item.url, frame: frame.name };
        }
    }

    return { asset: 'assets/' + texture.key + '.png' };
}

function rotate(x, y, angle) {
    const rad = angle * Math.PI / 180;

    return { x: x * Math.cos(rad) - y * Math.sin(rad), y: x * Math.sin(rad) + y * Math.cos(rad) };
}

function toParent(offset, x, y) {
    return rotate(x * offset.scaleX, y * offset.scaleY, offset.angle);
}

function common(object, offset) {
    const pos = toParent(offset, object.x ?? 0, object.y ?? 0);

    return {
        name: object.label || object.type,
        x: offset.x + pos.x,
        y: offset.y + pos.y,
        angle: (object.angle ?? 0) + offset.angle,
        alpha: (object.alpha ?? 1) * offset.alpha,
        visible: (object.visible ?? true) && offset.visible,
        scope: SCOPES[object.scope] || 'local',
        scrollFactorX: object.scrollFactorX ?? 1,
        scrollFactorY: object.scrollFactorY ?? 1,
        blendMode: object.blendMode > 0 ? BLEND_NAMES[object.blendMode] : undefined,
        scaleX: 1,
        scaleY: 1,
    };
}

function imageObject(object, offset, assets) {
    const texture = textureAsset(object.texture, assets);
    if(!texture) {
        return null;
    }

    const ret = {
        ...common(object, offset),
        type: 'image',
        ...texture,
        originX: object.originX ?? 0.5,
        originY: object.originY ?? 0.5,
        scaleX: object.scaleX ?? 1,
        scaleY: object.scaleY ?? 1,
        flipX: Boolean(object.flipX),
        flipY: Boolean(object.flipY),
        tint: typeof object.tintTopLeft === 'string' ? object.tintTopLeft : '#ffffff',
        ...cornerProps(object, offset),
    };
    if(object.tintMode === 1 || object.tintFill === true) {
        ret.tintFill = true;
    }

    if(ARCADE_TYPES.has(object.type)) {
        Object.assign(ret, bodyProps(object));
    }

    if(object.type === 'TileSprite') {
        Object.assign(ret, tileProps(object));
    }

    if(object.type === 'NineSlice' || object.type === 'ThreeSlice') {
        Object.assign(ret, sliceProps(object));
    }

    return ret;
}

function bodyValue(object, key) {
    const value = object['body.' + key] ?? key.split('.').reduce((item, part) => item?.[part], object.body);

    return typeof value === 'number' ? value : 0;
}

function bodyFlag(object, key) {
    return object['body.' + key] ?? object.body?.[key];
}

function bodyProps(object) {
    const mass = bodyValue(object, 'mass');
    const circle = bodyFlag(object, 'geometry') === 0;

    return {
        body: 'dynamic',
        immovable: bodyFlag(object, 'immovable') === true || undefined,
        notPushable: bodyFlag(object, 'pushable') === false || undefined,
        mass: mass > 0 && mass !== 1 ? mass : undefined,
        bodyCircle: circle || undefined,
        bodyRadius: circle ? bodyFlag(object, 'radius') ?? 64 : undefined,
        bodyWidth: bodyValue(object, 'width'),
        bodyHeight: bodyValue(object, 'height'),
        bodyOffsetX: bodyValue(object, 'offset.x'),
        bodyOffsetY: bodyValue(object, 'offset.y'),
        ...Object.fromEntries(BODY_MOTION.flatMap(({ keys, paths }) => keys.map((key, idx) => [key, bodyValue(object, paths[idx])]))),
    };
}

function textAlign(align) {
    if(typeof align === 'number') {
        return BITMAP_ALIGN[align] || 'left';
    }

    return align || 'left';
}

function sliceProps(object) {
    const three = object.type === 'ThreeSlice';

    return {
        slice: true,
        flipX: false,
        flipY: false,
        width: object.width ?? 64,
        height: object.height ?? 64,
        leftWidth: object.leftWidth ?? 10,
        rightWidth: object.rightWidth ?? 10,
        topHeight: three ? 0 : object.topHeight ?? 10,
        bottomHeight: three ? 0 : object.bottomHeight ?? 10,
    };
}

function tileProps(object) {
    return {
        tile: true,
        width: object.width ?? 64,
        height: object.height ?? 64,
        tilePositionX: object.tilePositionX ?? 0,
        tilePositionY: object.tilePositionY ?? 0,
        tileScaleX: object.tileScaleX ?? 1,
        tileScaleY: object.tileScaleY ?? 1,
    };
}

// our shapes have no scale or origin, so both get baked into size and position
function shapeObject(object, offset) {
    const width = (object.width ?? 128) * (object.scaleX ?? 1);
    const height = (object.height ?? 128) * (object.scaleY ?? 1);
    const ret = {
        ...common(object, offset),
        width: Math.abs(width),
        height: Math.abs(height),
    };
    // the shift to the centre turns with the shape
    const turned = rotate((0.5 - (object.originX ?? 0.5)) * width, (0.5 - (object.originY ?? 0.5)) * height, object.angle ?? 0);
    const shift = toParent(offset, turned.x, turned.y);
    ret.x += shift.x;
    ret.y += shift.y;

    return {
        ...ret,
        type: object.type === 'Ellipse' ? 'ellipse' : 'rectangle',
        fill: object.fillColor || '#ffffff',
        fillAlpha: object.isFilled ? object.fillAlpha ?? 1 : 0,
        stroke: object.strokeColor || '#ffffff',
        strokeAlpha: object.strokeAlpha ?? 1,
        strokeWidth: object.isStroked ? object.lineWidth ?? 1 : 0,
    };
}

function cornerProps(object, offset) {
    const keys = CORNER_ALPHA_KEYS.filter((key) => typeof object[key] === 'number');

    return Object.fromEntries(keys.map((key) => [key, object[key] * offset.alpha]));
}

function shadowProps(object) {
    if(!object['shadow.fill'] && !object['shadow.stroke']) {
        return {};
    }

    return {
        shadowX: object['shadow.offsetX'] || 0,
        shadowY: object['shadow.offsetY'] || 0,
        shadowColor: object['shadow.color'] || '#000000',
        shadowBlur: object['shadow.blur'] || 0,
        shadowStroke: Boolean(object['shadow.stroke']),
        shadowFill: Boolean(object['shadow.fill']),
    };
}

function fontPixels(size, fallback) {
    const match = /^\s*([\d.]+)\s*([a-z%]*)\s*$/i.exec(String(size ?? ''));
    if(!match) {
        return fallback;
    }

    const px = parseFloat(match[1]) * (FONT_UNITS[match[2].toLowerCase() || 'px'] ?? 1);

    return Math.round(px * 100) / 100 || fallback;
}

function textObject(object, offset) {
    const bitmap = object.type === 'BitmapText';

    return {
        ...common(object, offset),
        type: 'text',
        text: object.text || '',
        font: bitmap ? object.font || 'Arial' : object.fontFamily || 'Courier',
        fontSize: fontPixels(object.fontSize, bitmap ? 32 : 16),
        color: (bitmap ? object.tintTopLeft : object.color) || '#ffffff',
        stroke: object.stroke || '#ffffff',
        strokeThickness: object.strokeThickness || 0,
        ...shadowProps(object),
        ...cornerProps(object, offset),
        align: textAlign(object.align),
        lineSpacing: object.lineSpacing || 0,
        letterSpacing: object.letterSpacing || 0,
        wrapWidth: object.wordWrapWidth || 0,
        fixedWidth: object.fixedWidth || 0,
        fixedHeight: object.fixedHeight || 0,
        maxLines: object.maxLines || 0,
        resolution: object.resolution || 0,
        ...Object.fromEntries(PADDING_KEYS.map((key) => [key, object[key] || 0])),
        ...(object.fontStyle ? { fontStyle: object.fontStyle } : {}),
        ...(object.backgroundColor && !bitmap ? { backgroundColor: object.backgroundColor } : {}),
        originX: object.originX ?? 0,
        originY: object.originY ?? 0,
        scaleX: object.scaleX ?? 1,
        scaleY: object.scaleY ?? 1,
    };
}

function convertObject(object, offset, assets) {
    if(IMAGE_TYPES.has(object.type)) {
        return imageObject(object, offset, assets);
    }

    if(TEXT_TYPES.has(object.type)) {
        return textObject(object, offset);
    }

    if(object.type === 'Rectangle' || object.type === 'Ellipse') {
        return shapeObject(object, offset);
    }

    return null;
}

function childOffset(parent, group) {
    const pos = toParent(parent, group.x ?? 0, group.y ?? 0);

    return {
        x: parent.x + pos.x,
        y: parent.y + pos.y,
        angle: parent.angle + (group.angle ?? 0),
        scaleX: parent.scaleX * (group.scaleX ?? 1),
        scaleY: parent.scaleY * (group.scaleY ?? 1),
        alpha: parent.alpha * (group.alpha ?? 1),
        visible: parent.visible && (group.visible ?? true),
    };
}

function scaleByParent(object, offset) {
    if(object.type === 'rectangle' || object.type === 'ellipse') {
        return { ...object, width: object.width * Math.abs(offset.scaleX), height: object.height * Math.abs(offset.scaleY) };
    }

    return { ...object, scaleX: object.scaleX * offset.scaleX, scaleY: object.scaleY * offset.scaleY };
}

const ROOT = { x: 0, y: 0, angle: 0, scaleX: 1, scaleY: 1, alpha: 1, visible: true };

function collect(list, offset, assets, out) {
    for(const object of list || []) {
        if(GROUP_TYPES.has(object.type)) {
            collect(object.list, childOffset(offset, object), assets, out);
            continue;
        }

        const converted = convertObject(object, offset, assets);
        if(!converted) {
            out.skipped[object.type || 'prefab'] = (out.skipped[object.type || 'prefab'] || 0) + 1;
            continue;
        }

        out.objects.push(scaleByParent(converted, offset));
    }
}

function convertPhaserScene(source, assets) {
    const out = { objects: [], skipped: {} };
    collect(source.displayList, ROOT, assets, out);
    const objects = out.objects.map((object, idx) => ({ id: 'o' + (idx + 1), ...object }));
    const settings = source.settings || {};

    return {
        doc: {
            ...emptyScene(),
            nextId: objects.length + 1,
            objects,
            width: settings.borderWidth || 800,
            height: settings.borderHeight || 600,
            background: DEFAULT_BACKGROUND,
            key: typeof settings.sceneKey === 'string' && settings.sceneKey.trim() ? settings.sceneKey.trim() : undefined,
        },
        skipped: out.skipped,
    };
}

module.exports = { isPhaserEditorScene, convertPhaserScene };
