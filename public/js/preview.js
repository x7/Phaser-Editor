import { rgba } from './ui.js';
import { DEFAULT_BACKGROUND, isThreeSlice, textShadow, textPadding, cornerAlpha } from './shared.js';

const COMPOSITE = { ADD: 'lighter', MULTIPLY: 'multiply', SCREEN: 'screen', ERASE: 'destination-out' };

const images = new Map();

function loadImage(url) {
    if (!images.has(url)) {
        images.set(url, new Promise((resolve) => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = () => resolve(null);
            image.src = url;
        }));
    }
    return images.get(url);
}

function sourceKey(object) {
    return object.frame ? object.asset + '#' + object.frame : object.asset;
}

function cropFrame(page, frame) {
    const canvas = document.createElement('canvas');
    canvas.width = frame.sw ?? frame.w;
    canvas.height = frame.sh ?? frame.h;
    canvas.getContext('2d').drawImage(page, frame.x, frame.y, frame.w, frame.h, frame.ox || 0, frame.oy || 0, frame.w, frame.h);

    return canvas;
}

async function loadSource(key, base, atlases) {
    const [asset, name] = key.split(/#(.*)/s);
    if(!name) {
        return loadImage(base + asset);
    }

    const atlas = atlases.find((item) => item.url === asset);
    const frame = atlas && atlas.frames.find((item) => item.name === name);
    if(!frame) {
        return null;
    }

    const page = await loadImage(base + frame.image);

    return page && cropFrame(page, frame);
}

function fontFor(object, size) {
    const family = object.font || 'Arial';
    const generic = /(sans-serif|serif|monospace)\s*$/.test(family);

    return `${object.fontStyle || ''} ${size}px ${generic ? family : family + ', sans-serif'}`;
}

function drawShape(ctx, object) {
    const w = object.width || 0;
    const h = object.height || 0;
    ctx.beginPath();
    if (object.type === 'rectangle') {
        ctx.rect(-w / 2, -h / 2, w, h);
    }
    if (object.type === 'ellipse') {
        ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
    }
    ctx.fillStyle = rgba(object.fill || '#ffffff', object.fillAlpha ?? 1);
    ctx.fill();
    if (object.strokeWidth) {
        ctx.lineWidth = object.strokeWidth;
        ctx.strokeStyle = rgba(object.stroke || '#ffffff', object.strokeAlpha ?? 1);
        ctx.stroke();
    }
}

function setShadow(ctx, shadow, part) {
    ctx.shadowColor = 'transparent';
    if(!shadow || !shadow[part]) {
        return;
    }

    const m = ctx.getTransform();
    ctx.shadowColor = shadow.color;
    ctx.shadowOffsetX = m.a * shadow.offsetX + m.c * shadow.offsetY;
    ctx.shadowOffsetY = m.b * shadow.offsetX + m.d * shadow.offsetY;
    ctx.shadowBlur = shadow.blur * Math.hypot(m.a, m.b);
}

function drawText(ctx, object) {
    ctx.scale(object.scaleX ?? 1, object.scaleY ?? 1);
    const size = object.fontSize || 20;
    const lines = String(object.text || '').split('\n').slice(0, object.maxLines || undefined);
    ctx.font = fontFor(object, size);
    ctx.letterSpacing = (object.letterSpacing || 0) + 'px';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    const lineHeight = size * 1.18 + (object.lineSpacing || 0);
    const widths = lines.map((line) => ctx.measureText(line).width);
    const pad = textPadding(object);
    const blockWidth = object.fixedWidth || Math.max(...widths) + pad.left + pad.right;
    const blockHeight = object.fixedHeight || lineHeight * lines.length + pad.top + pad.bottom;
    const boxLeft = -blockWidth * (object.originX ?? 0.5);
    const boxTop = -blockHeight * (object.originY ?? 0.5);
    if(object.fixedWidth || object.fixedHeight) {
        ctx.beginPath();
        ctx.rect(boxLeft, boxTop, blockWidth, blockHeight);
        ctx.clip();
    }

    if(object.backgroundColor) {
        ctx.fillStyle = object.backgroundColor;
        ctx.fillRect(boxLeft, boxTop, blockWidth, blockHeight);
    }

    const left = boxLeft + pad.left;
    const top = boxTop + pad.top;
    const innerWidth = blockWidth - pad.left - pad.right;

    const align = object.align || 'left';
    const shadow = textShadow(object);
    lines.forEach((line, idx) => {
        const slack = innerWidth - widths[idx];
        const x = left + (align === 'center' ? slack / 2 : align === 'right' ? slack : 0);
        const y = top + lineHeight * (idx + 0.5);
        if (object.strokeThickness) {
            setShadow(ctx, shadow, 'stroke');
            ctx.lineWidth = object.strokeThickness;
            ctx.strokeStyle = object.stroke || '#000000';
            ctx.strokeText(line, x, y);
        }
        setShadow(ctx, shadow, 'fill');
        ctx.fillStyle = object.color || '#ffffff';
        ctx.fillText(line, x, y);
    });
}

function drawImage(ctx, object, image) {
    ctx.scale((object.scaleX ?? 1) * (object.flipX ? -1 : 1), (object.scaleY ?? 1) * (object.flipY ? -1 : 1));
    if (!image) {
        ctx.fillStyle = 'rgba(150, 150, 165, 0.35)';
        ctx.fillRect(-20, -20, 40, 40);

        return;
    }
    if(object.tile) {
        drawTiles(ctx, object, image);
        return;
    }

    if(object.slice) {
        drawSlices(ctx, object, image);
        return;
    }

    ctx.drawImage(image, -image.width * (object.originX ?? 0.5), -image.height * (object.originY ?? 0.5));
}

function drawTiles(ctx, object, image) {
    const pattern = ctx.createPattern(image, 'repeat');
    const tsx = object.tileScaleX ?? 1;
    const tsy = object.tileScaleY ?? 1;
    pattern.setTransform(new DOMMatrix().scale(tsx, tsy).translate(-(object.tilePositionX || 0), -(object.tilePositionY || 0)));
    ctx.translate(-object.width * (object.originX ?? 0.5), -object.height * (object.originY ?? 0.5));
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, object.width, object.height);
}

function sliceSpans(size, start, end, full) {
    const middle = Math.max(0, full - start - end);

    return [[0, start, 0, start], [start, middle, start, Math.max(0, size - start - end)], [start + middle, end, size - end, end]];
}

function drawSlices(ctx, object, image) {
    const cols = sliceSpans(object.width, object.leftWidth || 0, object.rightWidth || 0, image.width);
    const three = isThreeSlice(object);
    const height = three ? image.height : object.height;
    const rows = three ? [[0, image.height, 0, height]] : sliceSpans(height, object.topHeight || 0, object.bottomHeight || 0, image.height);
    ctx.translate(-object.width * (object.originX ?? 0.5), -height * (object.originY ?? 0.5));
    const pieces = rows.flatMap(([sy, sh, dy, dh]) => cols.map(([sx, sw, dx, dw]) => [sx, sy, sw, sh, dx, dy, dw, dh]));
    for(const piece of pieces.filter((item) => item[2] > 0 && item[3] > 0 && item[6] > 0 && item[7] > 0)) {
        ctx.drawImage(image, ...piece);
    }
}

function drawObject(ctx, object, loaded) {
    ctx.save();
    ctx.translate(object.x || 0, object.y || 0);
    ctx.rotate(((object.angle || 0) * Math.PI) / 180);
    const corners = cornerAlpha(object);
    ctx.globalAlpha = corners ? corners.reduce((sum, value) => sum + value, 0) / 4 : object.alpha ?? 1;
    ctx.globalCompositeOperation = COMPOSITE[object.blendMode] || 'source-over';
    const painters = {
        rectangle: () => drawShape(ctx, object),
        ellipse: () => drawShape(ctx, object),
        text: () => drawText(ctx, object),
        image: () => drawImage(ctx, object, loaded.get(sourceKey(object))),
    };
    painters[object.type]?.();
    ctx.restore();
}

function drawSizeLabel(ctx, width, height, outWidth, outHeight) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.font = `${Math.max(10, Math.round(outHeight / 14))}px ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.fillText(`${width} × ${height}`, outWidth / 2, outHeight / 2);
    ctx.textAlign = 'start';
}

export function drawScene(canvas, scene, doc, assetBase = '', atlases = []) {
    const width = scene.width || 1280;
    const height = scene.height || 720;
    const box = canvas.getBoundingClientRect();
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const outWidth = Math.max(1, Math.round((box.width || 320) * ratio));
    const outHeight = Math.max(1, Math.round((box.height || 180) * ratio));
    canvas.width = outWidth;
    canvas.height = outHeight;

    const ctx = canvas.getContext('2d');
    const scale = Math.min(outWidth / width, outHeight / height);
    const objects = ((doc && doc.objects) || []).filter((object) => object.visible !== false);
    const loaded = new Map();

    const paint = () => {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, outWidth, outHeight);
        ctx.setTransform(scale, 0, 0, scale, (outWidth - width * scale) / 2, (outHeight - height * scale) / 2);
        ctx.fillStyle = scene.background || DEFAULT_BACKGROUND;
        ctx.fillRect(0, 0, width, height);
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, width, height);
        ctx.clip();
        for (const object of objects) {
            drawObject(ctx, object, loaded);
        }
        ctx.restore();
        if (!objects.length) {
            drawSizeLabel(ctx, width, height, outWidth, outHeight);
        }
    };

    const images = objects.filter((object) => object.type === 'image' && object.asset);
    const keys = [...new Set(images.map(sourceKey))];
    const pending = keys.map((key) => loadSource(key, assetBase, atlases).then((image) => loaded.set(key, image)));
    paint();
    if (pending.length) {
        Promise.all(pending).then(paint);
    }

    return canvas;
}
