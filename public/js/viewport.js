import { prefs, onPrefs } from './prefs.js';
import { hexNumber } from './ui.js';
import { SLICE_KEYS, hasOwnSize, imageKind, isThreeSlice, textShadow, textPadding, isTinted, blendMode, cornerAlpha } from './shared.js';
import { projectFileUrl } from './state.js';
import { DEFAULT_BACKGROUND } from './shared.js';

const OBJECT_DEPTH = 10;
const OVERLAY_DEPTH = 1e6;
const HANDLE = 10;
const HALO = 0x000000;
// redraw at least this often even when nothing seems to change, just in case
const IDLE_REDRAW_MS = 1000;
const ROTATE_OFFSET = 26;
const ARROW_LENGTH = 70;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 16;
const COLOR = { select: 0xf0a63c, hover: 0xffffff, origin: 0x4bb3a8, zone: 0x5f97cf, point: 0xd4677d, x: 0xe06c5f, y: 0x7fb85a, free: 0xe8c547, marquee: 0xf0a63c };
const NO_SHADOW = { offsetX: 0, offsetY: 0, color: '#000000', blur: 0, stroke: false, fill: false };

function syncAccent(settings) {
    if (/^#[0-9a-f]{6}$/i.test(settings.accent || '')) {
        COLOR.select = COLOR.marquee = hexNumber(settings.accent);
    }
}
syncAccent(prefs());
onPrefs(syncAccent);
export const TRANSFORM_KEYS = ['x', 'y', 'scaleX', 'scaleY', 'angle', 'alpha'];
export const SHAPE_TYPES = ['zone', 'rectangle', 'ellipse'];

function loadFiles(scene, queue) {
    return new Promise((resolve, reject) => {
        queue(scene.load);
        scene.load.once('complete', resolve);
        scene.load.once('loaderror', (file) => reject(new Error('could not load ' + file.src)));
        scene.load.start();
    });
}

function apply(matrix, x, y) {
    return { x: matrix[0] * x + matrix[2] * y + matrix[4], y: matrix[1] * x + matrix[3] * y + matrix[5] };
}

function invert(matrix) {
    const determinant = matrix[0] * matrix[3] - matrix[1] * matrix[2];
    if (Math.abs(determinant) < 1e-12) {
        return null;
    }
    const inverse = 1 / determinant;

    return [
        matrix[3] * inverse, -matrix[1] * inverse, -matrix[2] * inverse, matrix[0] * inverse,
        (matrix[2] * matrix[5] - matrix[3] * matrix[4]) * inverse,
        (matrix[1] * matrix[4] - matrix[0] * matrix[5]) * inverse,
    ];
}

function lockAxis(dx, dy) {
    return Math.abs(dx) > Math.abs(dy) ? [dx, 0] : [0, dy];
}

function emptyBounds() {
    return { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
}

function grow(bounds, x, y) {
    bounds.minX = Math.min(bounds.minX, x);
    bounds.minY = Math.min(bounds.minY, y);
    bounds.maxX = Math.max(bounds.maxX, x);
    bounds.maxY = Math.max(bounds.maxY, y);

    return bounds;
}

function gridStep(min) {
    const base = 10 ** Math.floor(Math.log10(Math.max(min, 1e-3)));
    const nice = [1, 2, 5, 10].map((mult) => mult * base);

    return nice.find((value) => value >= min) || base * 10;
}

export function unionBounds(list) {
    return list.reduce((all, box) => grow(grow(all, box.minX, box.minY), box.maxX, box.maxY), emptyBounds());
}

function vectors(points) {
    return points.map((point) => new Phaser.Math.Vector2(point.x, point.y));
}

export function isTyping(event) {
    const target = event.target;
    return target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
}

export function sameSelection(a, b) {
    if (!a || !b || a.kind !== b.kind) {
        return false;
    }
    if (a.kind === 'objects') {
        return a.ids.length === b.ids.length && a.ids.every((id) => b.ids.includes(id));
    }

    return a.id === b.id;
}

// hidden, or so transparent the game never shows it (cpps style 0.001 alpha triggers)
// strokes twice, a dark halo under the colour, so lines stay readable on busy art
function haloStroke(graphics, width, color, zoom, draw) {
    graphics.lineStyle(width + 3 / zoom, HALO, 0.65);
    draw();
    graphics.lineStyle(width, color, 1);
    draw();
}

export function isHidden(object) {
    return object.visible === false || (object.alpha ?? 1) <= 0.01;
}

export function selectionIncludes(selection, target) {
    if (!selection || !target) {
        return false;
    }
    if (selection.kind === 'objects' && target.kind === 'object') {
        return selection.ids.includes(target.id);
    }

    return sameSelection(selection, target);
}

// everything about a game object that changes how it looks
function viewKey(view) {
    return [
        view.type, view.x, view.y, view.scaleX, view.scaleY, view.rotation, view.alpha, view.visible, view.depth,
        view.originX, view.originY, view.flipX, view.flipY, view.tintTopLeft, view.tintFill, view.width, view.height,
        view.tilePositionX, view.tilePositionY, view.tileScaleX, view.tileScaleY,
        view.leftWidth, view.rightWidth, view.topHeight, view.bottomHeight,
        view.texture && view.texture.key, view.frame && view.frame.name,
        view.fillColor, view.fillAlpha, view.strokeColor, view.strokeAlpha, view.lineWidth, view.isFilled, view.isStroked,
        view.text, view.style && JSON.stringify(view.style.toJSON()),
        view.commandBuffer && view.commandBuffer.join(' '),
    ].join(',');
}

function imageShape(object) {
    if(!object.slice) {
        return imageKind(object);
    }

    return 'slice:' + SLICE_KEYS.map((key) => object[key] || 0).join(',');
}

function addViews(list, parts) {
    for(const view of list) {
        parts.push(viewKey(view));
        if(view.list) {
            addViews(view.list, parts);
        }
    }
}

export class Viewport {
    constructor(element, editor) {
        this.element = element;
        this.editor = editor;
        this.area = null;
        this.views = new Map();
        this.drag = null;
        this.hover = null;
        this.pendingPointer = null;
        this.spaceHeld = false;
        this.capturing = false;
        this.textureVersion = 0;
        this.ready = new Promise((resolve) => {
            this.resolveReady = resolve;
        });
        const viewport = this;

        class EditorScene extends Phaser.Scene {
            constructor() {
                super('editor');
            }
            create() {
                viewport.onCreate(this);
            }
            update() {
                viewport.onUpdate();
            }
        }

        this.game = new Phaser.Game({
            type: Phaser.WEBGL,
            parent: element,
            transparent: true,
            banner: false,
            disableContextMenu: true,
            scale: { mode: Phaser.Scale.RESIZE, width: element.clientWidth, height: element.clientHeight },
            render: { antialias: true, powerPreference: 'default' },
            scene: EditorScene,
        });
        this.bindDomEvents();
        this.renderOnlyChanges();
    }

    // phaser redraws every frame by default, which kept the gpu busy on a scene nobody was touching.
    // skip the draw when nothing visible changed since the last one, the canvas keeps the old frame
    renderOnlyChanges() {
        const game = this.game;
        const renderer = game.renderer;
        let lastKey = '';
        let lastDraw = 0;
        let draw = true;
        game.events.on('poststep', (time) => {
            const key = this.scene ? this.frameKey() : '';
            draw = !this.scene || this.capturing || key !== lastKey || time - lastDraw > IDLE_REDRAW_MS;
            if(draw) {
                lastKey = key;
                lastDraw = time;
            }
        });
        for(const name of ['preRender', 'postRender']) {
            const original = renderer[name].bind(renderer);
            renderer[name] = (...args) => (draw ? original(...args) : undefined);
        }

        const render = game.scene.render.bind(game.scene);
        game.scene.render = (...args) => (draw ? render(...args) : undefined);
        game.textures.on('addtexture', () => this.textureVersion++);
        game.textures.on('removetexture', () => this.textureVersion++);
        game.scale.on('resize', () => this.textureVersion++);
    }

    frameKey() {
        const cam = this.camera;
        const parts = [cam.scrollX, cam.scrollY, cam.zoom, cam.width, cam.height, this.textureVersion];
        addViews(this.scene.children.list, parts);

        return parts.join(',');
    }

    onCreate(scene) {
        this.scene = scene;
        this.camera = scene.cameras.main;
        this.backdrop = scene.add.graphics().setDepth(-2);
        this.areaFill = scene.add.graphics().setDepth(-1);
        this.overlay = scene.add.graphics().setDepth(OVERLAY_DEPTH);
        this.areaLabel = scene.add.text(0, 0, '', { fontFamily: '"IBM Plex Sans", system-ui, sans-serif', fontSize: '12px', fontStyle: '500' })
            .setOrigin(0, 1).setDepth(OVERLAY_DEPTH).setResolution(2);
        scene.scale.on('resize', (size) => this.camera.setSize(size.width, size.height));
        const input = scene.input;
        input.mouse.disableContextMenu();
        input.on('pointerdown', (pointer) => this.onPointerDown(pointer));
        input.on('pointermove', (pointer) => this.onPointerMove(pointer));
        input.on('pointerup', (pointer) => this.onPointerUp(pointer));
        input.on('pointerupoutside', (pointer) => this.onPointerUp(pointer));
        input.on('wheel', (pointer, objects, deltaX, deltaY) => this.onWheel(pointer, deltaX, deltaY));
        input.on('gameout', () => {
            this.hover = null;
            this.pendingPointer = null;
        });
        this.resolveReady();
    }

    onWheel(pointer, deltaX, deltaY) {
        const settings = prefs();
        const event = pointer.event || {};
        if (settings.wheel !== 'pan' || event.ctrlKey || event.metaKey) {
            const step = settings.zoomSpeed || 1.15;
            this.zoomAt(pointer.x, pointer.y, deltaY < 0 ? step : 1 / step);

            return;
        }
        const sideways = event.shiftKey && !deltaX;
        this.camera.scrollX += (sideways ? deltaY : deltaX) / this.camera.zoom;
        this.camera.scrollY += (sideways ? 0 : deltaY) / this.camera.zoom;
        this.afterCameraChange();
    }

    onUpdate() {
        if (this.pendingPointer && !this.drag) {
            this.updateHover(this.pendingPointer);
            this.pendingPointer = null;
        }
        this.drawOverlay();
    }

    bindDomEvents() {
        const element = this.element;
        element.addEventListener('dragover', (event) => {
            if (!event.dataTransfer.types.includes('text/asset') && !event.dataTransfer.types.includes('Files')) {
                return;
            }
            event.preventDefault();
            element.classList.add('drop-target');
        });
        element.addEventListener('dragleave', () => element.classList.remove('drop-target'));
        element.addEventListener('drop', (event) => {
            event.preventDefault();
            element.classList.remove('drop-target');
            const point = this.clientToWorld(event.clientX, event.clientY);
            const asset = event.dataTransfer.getData('text/asset');
            if (asset) {
                this.editor.addImage(asset, point.x, point.y, event.dataTransfer.getData('text/frame') || undefined);
                return;
            }
            if (event.dataTransfer.files.length) {
                this.editor.uploadFiles([...event.dataTransfer.files], point);
            }
        });
        element.addEventListener('wheel', (event) => {
            if (event.ctrlKey || event.metaKey) {
                event.preventDefault();
            }
        }, { passive: false });
        window.addEventListener('keydown', (event) => {
            if (event.code === 'Space' && !isTyping(event)) {
                this.spaceHeld = true;
            }
        });
        window.addEventListener('keyup', (event) => {
            if (event.code === 'Space') {
                this.spaceHeld = false;
            }
        });
    }

    clientToWorld(clientX, clientY) {
        const canvas = this.element.querySelector('canvas').getBoundingClientRect();
        return this.toWorld(clientX - canvas.left, clientY - canvas.top);
    }

    async loadScene(area, doc) {
        await this.ready;
        this.clear();
        this.area = area;
        this.drawArea();
        this.syncObjects(doc);
    }

    drawArea() {
        this.areaFill.clear();
        if (this.area.background.toLowerCase() === DEFAULT_BACKGROUND) {
            return;
        }
        this.areaFill.fillStyle(Phaser.Display.Color.HexStringToColor(this.area.background).color, 1);
        this.areaFill.fillRect(0, 0, this.area.width, this.area.height);
    }

    clear() {
        for (const view of this.views.values()) {
            view.destroy();
        }
        this.views.clear();
        this.hover = null;
        this.drag = null;
        if (this.areaFill) {
            this.areaFill.clear();
        }
    }

    assetKey(asset) {
        return 'asset:' + this.editor.project.slug + ':' + asset;
    }

    syncObjects(doc) {
        if (!this.scene || !this.area) {
            return;
        }
        const alive = new Set();
        doc.objects.forEach((object, index) => {
            alive.add(object.id);
            let view = this.views.get(object.id);
            const textureReady = object.type !== 'image' || this.textureReady(object);
            const changed = !view || view.objectType !== object.type || view.asset !== object.asset || view.frameName !== object.frame;
            if(changed || view.pending === textureReady || view.shape !== imageShape(object)) {
                if (view) {
                    view.destroy();
                }
                view = this.createView(object);
                this.views.set(object.id, view);
            }
            this.updateView(view, object, index);
        });
        for (const [id, view] of this.views) {
            if (!alive.has(id)) {
                view.destroy();
                this.views.delete(id);
            }
        }
    }

    forgetTexture(asset) {
        const key = this.assetKey(asset);
        for (const [id, view] of this.views) {
            if (view.asset === asset) {
                view.destroy();
                this.views.delete(id);
            }
        }
        if (this.loading) {
            this.loading.delete(key);
        }
        if (this.scene.textures.exists(key)) {
            this.scene.textures.remove(key);
        }
    }

    textureReady(object) {
        const key = this.assetKey(object.asset);
        const textures = this.scene.textures;

        return textures.exists(key) && (!object.frame || textures.get(key).has(object.frame));
    }

    loadTexture(asset) {
        const key = this.assetKey(asset);
        this.loading = this.loading || new Map();
        if (this.loading.has(key)) {
            return this.loading.get(key);
        }
        const atlas = /\.json$/i.test(asset) ? this.editor.atlasByUrl(asset) : null;
        const queue = (load) => {
            if (!atlas) {
                load.image(key, projectFileUrl(asset));
                return;
            }
            if (atlas.kind === 'atlas') {
                load.atlas(key, projectFileUrl(atlas.images[0]), projectFileUrl(asset));
                return;
            }
            load.multiatlas(key, projectFileUrl(asset), projectFileUrl('assets/'));
        };
        const ret = loadFiles(this.scene, queue);
        this.loading.set(key, ret);
        ret.catch(() => this.loading.delete(key));

        return ret;
    }

    imageView(object) {
        const scene = this.scene;
        const key = this.assetKey(object.asset);
        if (this.textureReady(object)) {
            const view = this.textureView(object, key);
            view.pending = false;

            return view;
        }
        const sized = hasOwnSize(object);
        const view = scene.add.rectangle(0, 0, sized ? object.width : 40, sized ? object.height : 40, 0x888899, 0.35);
        view.pending = true;
        if (scene.textures.exists(key)) {
            return view;
        }
        this.loadTexture(object.asset)
            .then(() => this.syncObjects(this.editor.doc))
            .catch((error) => this.editor.setStatus(error.message, 'error'));

        return view;
    }

    textureView(object, key) {
        const add = this.scene.add;
        if(object.slice) {
            return add.nineslice(0, 0, key, object.frame, object.width, object.height, ...SLICE_KEYS.map((name) => object[name] || 0));
        }

        if(object.tile) {
            return add.tileSprite(0, 0, object.width, object.height, key, object.frame);
        }

        return add.image(0, 0, key, object.frame);
    }

    pointView() {
        const scene = this.scene;
        const marker = scene.add.graphics();
        marker.fillStyle(COLOR.point, 1).fillCircle(0, 0, 4);
        marker.lineStyle(1.5, COLOR.point, 1).strokeCircle(0, 0, 9);
        marker.lineBetween(-14, 0, -6, 0).lineBetween(6, 0, 14, 0).lineBetween(0, -14, 0, -6).lineBetween(0, 6, 0, 14);
        const label = scene.add.text(12, -22, '', { fontFamily: 'system-ui, sans-serif', fontSize: '11px', color: '#e8a0b0' });
        const view = scene.add.container(0, 0, [marker, label]);
        view.label = label;

        return view;
    }

    createView(object) {
        const add = this.scene.add;
        const makers = {
            image: () => this.imageView(object),
            text: () => add.text(0, 0, '', { fontFamily: 'Arial' }),
            zone: () => add.rectangle(0, 0, object.width, object.height, COLOR.zone, 0.16),
            rectangle: () => add.rectangle(0, 0, object.width, object.height, 0xffffff, 1),
            ellipse: () => add.ellipse(0, 0, object.width, object.height, 0xffffff, 1),
            point: () => this.pointView(),
        };
        const view = makers[object.type]();
        view.objectType = object.type;
        view.shape = imageShape(object);
        view.asset = object.asset;
        view.frameName = object.frame;

        return view;
    }

    updateView(view, object, index) {
        view.setPosition(object.x, object.y);
        view.setDepth(OBJECT_DEPTH + index);
        view.setAngle(object.angle || 0);
        view.setVisible(!isHidden(object) && this.editingId !== object.id);
        if (object.type === 'point') {
            view.label.setText(object.name);
            view.setScale(1 / this.camera.zoom);

            return;
        }
        if (SHAPE_TYPES.includes(object.type)) {
            this.updateShape(view, object);
            return;
        }
        if (object.type === 'text') {
            view.setText(object.text || ' ');
            view.setStyle({
                fontFamily: object.font || 'Arial', fontSize: (object.fontSize || 20) + 'px', fontStyle: object.fontStyle || '', color: object.color || '#ffffff',
                stroke: object.stroke || '#000000', strokeThickness: object.strokeThickness || 0, align: object.align || 'left',
                shadow: textShadow(object) || NO_SHADOW, maxLines: object.maxLines || 0, resolution: object.resolution || 1,
            });
            view.setWordWrapWidth(object.wrapWidth || null);
            view.setLineSpacing(object.lineSpacing || 0);
            view.setLetterSpacing(object.letterSpacing || 0);
            view.setFixedSize(object.fixedWidth || 0, object.fixedHeight || 0);
            view.setPadding(textPadding(object));
            view.setBackgroundColor(object.backgroundColor || null);
        }
        if (view.setOrigin && !view.pending) {
            view.setOrigin(object.originX ?? 0.5, object.originY ?? 0.5);
        }
        if (object.tile && !view.pending) {
            this.updateTiles(view, object);
        }
        if(object.slice && !view.pending && (view.width !== object.width || view.height !== object.height)) {
            view.setSize(object.width, object.height);
        }

        if (object.type === 'image' && !view.pending) {
            if(!object.slice) {
                view.setFlip(Boolean(object.flipX), Boolean(object.flipY));
            }

            const tinted = isTinted(object);
            view.setTint(tinted ? hexNumber(object.tint) : 0xffffff);
            if(object.tintFill) {
                view.setTintFill(hexNumber(object.tint));
            }
        }
        view.setScale(object.scaleX ?? 1, object.scaleY ?? 1);
        view.setAlpha(...(cornerAlpha(object) || [object.alpha ?? 1]));
        view.setBlendMode(blendMode(object));
    }

    updateTiles(view, object) {
        if(view.width !== object.width || view.height !== object.height) {
            view.setSize(object.width, object.height);
        }

        view.setTilePosition(object.tilePositionX || 0, object.tilePositionY || 0);
        view.setTileScale(object.tileScaleX ?? 1, object.tileScaleY ?? 1);
    }

    updateShape(view, object) {
        view.setSize(object.width, object.height);
        view.geom?.setSize?.(object.width, object.height);
        view.updateData?.();
        view.setDisplayOrigin(object.width / 2, object.height / 2);
        if (object.type === 'zone') {
            view.setFillStyle(COLOR.zone, 0.16);
            view.setStrokeStyle(1.5 / this.camera.zoom, COLOR.zone, 0.9);

            return;
        }
        view.setFillStyle(hexNumber(object.fill), object.fillAlpha ?? 1);
        view.isStroked = false;
        if (object.strokeWidth) {
            view.setStrokeStyle(object.strokeWidth, hexNumber(object.stroke, 0), object.strokeAlpha ?? 1);
        }
        view.setAlpha(object.alpha ?? 1);
        view.setBlendMode(blendMode(object));
    }

    objectBounds(object) {
        if (object.type === 'point') {
            const size = 14 / this.camera.zoom;
            return { minX: -size, minY: -size, maxX: size, maxY: size };
        }
        if (SHAPE_TYPES.includes(object.type)) {
            return { minX: -object.width / 2, minY: -object.height / 2, maxX: object.width / 2, maxY: object.height / 2 };
        }
        const view = this.views.get(object.id);
        const width = hasOwnSize(object) ? object.width : view ? view.width : 40;
        const height = hasOwnSize(object) && !isThreeSlice(object) ? object.height : view ? view.height : 40;
        const originX = view && view.pending ? 0.5 : object.originX ?? 0.5;
        const originY = view && view.pending ? 0.5 : object.originY ?? 0.5;

        return { minX: -originX * width, minY: -originY * height, maxX: (1 - originX) * width, maxY: (1 - originY) * height };
    }

    objectMatrix(object) {
        const radians = (object.angle || 0) * Math.PI / 180;
        const scaled = object.type === 'image' || object.type === 'text';
        const scaleX = scaled ? object.scaleX ?? 1 : 1;
        const scaleY = scaled ? object.scaleY ?? 1 : 1;

        return [scaleX * Math.cos(radians), scaleX * Math.sin(radians), -scaleY * Math.sin(radians), scaleY * Math.cos(radians), object.x, object.y];
    }

    hitsObject(object, x, y) {
        const inverse = invert(this.objectMatrix(object));
        if (object.locked || isHidden(object) || !inverse) {
            return false;
        }
        const local = apply(inverse, x, y);
        const bounds = this.objectBounds(object);

        return local.x >= bounds.minX && local.x <= bounds.maxX && local.y >= bounds.minY && local.y <= bounds.maxY;
    }

    objectAt(x, y) {
        return this.editor.doc.objects.slice().reverse().find((object) => this.hitsObject(object, x, y)) || null;
    }

    objectShape(id) {
        const object = this.editor.objectById(id);
        return object ? { matrix: this.objectMatrix(object), bounds: this.objectBounds(object) } : null;
    }

    frameOf(target) {
        if (!target || !this.area) {
            return null;
        }
        const shape = this.objectShape(target.id);
        if (!shape) {
            return null;
        }
        const { matrix, bounds } = shape;
        const localCorners = [[bounds.minX, bounds.minY], [bounds.maxX, bounds.minY], [bounds.maxX, bounds.maxY], [bounds.minX, bounds.maxY]];
        const corners = localCorners.map(([x, y]) => apply(matrix, x, y));
        const top = apply(matrix, (bounds.minX + bounds.maxX) / 2, bounds.minY);
        const center = apply(matrix, (bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2);
        const len = Math.hypot(top.x - center.x, top.y - center.y);
        const [dirX, dirY] = len < 1e-6 ? [0, -1] : [(top.x - center.x) / len, (top.y - center.y) / len];
        const reach = ROTATE_OFFSET / this.camera.zoom;
        const rotate = { x: top.x + dirX * reach, y: top.y + dirY * reach };

        return { matrix, bounds, localCorners, corners, top, rotate, origin: { x: matrix[4], y: matrix[5] } };
    }

    worldBounds(target) {
        const frame = this.frameOf(target);
        if (!frame) {
            return null;
        }

        return frame.corners.reduce((bounds, point) => grow(bounds, point.x, point.y), emptyBounds());
    }

    arrowAt(origin, x, y, reach) {
        const len = ARROW_LENGTH / this.camera.zoom;
        const nearX = Math.abs(x - origin.x) <= reach;
        const nearY = Math.abs(y - origin.y) <= reach;
        if (nearX && nearY) {
            return { kind: 'move' };
        }
        if (nearY && x > origin.x && x <= origin.x + len + reach) {
            return { kind: 'move', axis: 'x' };
        }
        if (nearX && y > origin.y && y <= origin.y + len + reach) {
            return { kind: 'move', axis: 'y' };
        }

        return null;
    }

    handleAt(selection, x, y) {
        if (!selection || selection.kind === 'objects') {
            return null;
        }
        const frame = this.frameOf(selection);
        if (!frame) {
            return null;
        }
        const zoom = this.camera.zoom;
        const reach = (HANDLE + 3) / zoom;
        if (this.editor.tool === 'translate') {
            return this.arrowAt(frame.origin, x, y, reach);
        }
        const object = this.editor.objectById(selection.id);
        if (object && (object.type === 'point' || object.locked)) {
            return null;
        }
        if (Math.hypot(frame.rotate.x - x, frame.rotate.y - y) <= reach) {
            return { kind: 'rotate' };
        }
        const corner = frame.corners.findIndex((point) => Math.abs(point.x - x) <= reach && Math.abs(point.y - y) <= reach);

        return corner >= 0 ? { kind: 'scale', corner } : null;
    }

    targetAt(x, y) {
        const object = this.objectAt(x, y);

        return object ? { kind: 'object', id: object.id } : null;
    }

    toWorld(screenX, screenY) {
        const camera = this.camera;
        return {
            x: camera.scrollX + camera.width / 2 + (screenX - camera.width / 2) / camera.zoom,
            y: camera.scrollY + camera.height / 2 + (screenY - camera.height / 2) / camera.zoom,
        };
    }

    toScreen(worldX, worldY) {
        const camera = this.camera;
        return {
            x: (worldX - camera.scrollX - camera.width / 2) * camera.zoom + camera.width / 2,
            y: (worldY - camera.scrollY - camera.height / 2) * camera.zoom + camera.height / 2,
        };
    }

    zoomAt(screenX, screenY, factor) {
        const camera = this.camera;
        const anchor = this.toWorld(screenX, screenY);
        const zoom = Phaser.Math.Clamp(camera.zoom * factor, MIN_ZOOM, MAX_ZOOM);
        camera.setZoom(zoom);
        camera.scrollX = anchor.x - camera.width / 2 - (screenX - camera.width / 2) / zoom;
        camera.scrollY = anchor.y - camera.height / 2 - (screenY - camera.height / 2) / zoom;
        this.afterCameraChange();
    }

    zoomBy(factor) {
        this.zoomAt(this.camera.width / 2, this.camera.height / 2, factor);
    }

    fit() {
        if (!this.area || !this.camera) {
            return;
        }
        const camera = this.camera;
        const zoom = Math.min((camera.width - 80) / this.area.width, (camera.height - 100) / this.area.height);
        camera.setZoom(Phaser.Math.Clamp(zoom, MIN_ZOOM, MAX_ZOOM));
        camera.scrollX = this.area.width / 2 - camera.width / 2;
        camera.scrollY = this.area.height / 2 - camera.height / 2 + 12 / camera.zoom;
        this.afterCameraChange();
    }

    frameSelection() {
        const selection = this.editor.selection;
        const targets = selection && selection.kind === 'objects' ? selection.ids.map((id) => ({ kind: 'object', id })) : selection ? [selection] : [];
        const bounds = targets.map((target) => this.worldBounds(target)).filter(Boolean);
        if (!bounds.length) {
            return this.fit();
        }
        const { minX, minY, maxX, maxY } = unionBounds(bounds);
        const camera = this.camera;
        const zoom = Phaser.Math.Clamp(Math.min((camera.width - 160) / Math.max(maxX - minX, 20), (camera.height - 160) / Math.max(maxY - minY, 20)), MIN_ZOOM, 4);
        camera.setZoom(zoom);
        camera.scrollX = (minX + maxX) / 2 - camera.width / 2;
        camera.scrollY = (minY + maxY) / 2 - camera.height / 2;
        this.afterCameraChange();
    }

    afterCameraChange() {
        this.editor.onZoom(this.camera.zoom);
        if (this.editor.doc) {
            this.syncObjects(this.editor.doc);
        }
    }

    captureThumbnail(width = 480) {
        return new Promise((resolve) => {
            if (!this.area || document.hidden) {
                return resolve(null);
            }
            const timeout = setTimeout(() => {
                this.capturing = false;
                resolve(null);
            }, 1500);
            const done = resolve;
            resolve = (value) => {
                clearTimeout(timeout);
                done(value);
            };
            const topLeft = this.toScreen(0, 0);
            const bottomRight = this.toScreen(this.area.width, this.area.height);
            const x = Math.max(0, Math.floor(topLeft.x));
            const y = Math.max(0, Math.floor(topLeft.y));
            const right = Math.min(this.camera.width, Math.ceil(bottomRight.x));
            const bottom = Math.min(this.camera.height, Math.ceil(bottomRight.y));
            if (right - x < 10 || bottom - y < 10) {
                return resolve(null);
            }
            this.capturing = true;
            this.game.renderer.snapshotArea(x, y, right - x, bottom - y, (image) => {
                this.capturing = false;
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = Math.round(width * (bottom - y) / (right - x));
                const context = canvas.getContext('2d');
                context.imageSmoothingQuality = 'high';
                context.drawImage(image, 0, 0, canvas.width, canvas.height);
                canvas.toBlob(resolve, 'image/png');
            });
        });
    }

    editText(object) {
        if (!object || this.textBox) {
            return;
        }
        const editor = this.editor;
        const before = editor.snapshot();
        const zoom = this.camera.zoom;
        const scale = zoom * (object.scaleY ?? 1);
        const box = document.createElement('textarea');
        box.className = 'text-edit';
        box.spellcheck = false;
        box.rows = 1;
        box.cols = 1;
        box.value = object.text || '';
        Object.assign(box.style, {
            font: `${object.fontStyle || ''} ${(object.fontSize || 20) * scale}px ${object.font || 'Arial'}`,
            color: object.color || '#ffffff',
            textAlign: object.align || 'left',
            letterSpacing: (object.letterSpacing || 0) * scale + 'px',
            transform: `translate(${-(object.originX ?? 0.5) * 100}%, ${-(object.originY ?? 0.5) * 100}%) rotate(${object.angle || 0}deg)`,
            transformOrigin: `${(object.originX ?? 0.5) * 100}% ${(object.originY ?? 0.5) * 100}%`,
        });
        const place = () => {
            const at = this.toScreen(object.x, object.y);
            box.style.left = at.x + 'px';
            box.style.top = at.y + 'px';
            box.style.width = '0px';
            box.style.height = '0px';
            box.style.width = Math.max(24, box.scrollWidth + 4) + 'px';
            box.style.height = box.scrollHeight + 'px';
        };
        const original = object.text || 'Text';
        this.editingId = object.id;
        this.syncObjects(editor.doc);
        this.textBox = box;
        let done = false;
        const finish = () => {
            if (done) {
                return;
            }
            done = true;
            this.textBox = null;
            this.editingId = null;
            box.remove();
            editor.setObjectsValuesLive(new Map([[object.id, { text: box.value.length ? box.value : original }]]));
            editor.endChange(before, 'Edit text');
            this.syncObjects(editor.doc);
        };
        box.addEventListener('input', () => {
            editor.setObjectsValuesLive(new Map([[object.id, { text: box.value }]]));
            place();
        });
        box.addEventListener('keydown', (event) => {
            event.stopPropagation();
            if (event.key === 'Escape' || (event.key === 'Enter' && !event.shiftKey)) {
                event.preventDefault();
                finish();
            }
        });
        box.addEventListener('blur', finish);
        this.element.append(box);
        place();
        box.focus();
        box.select();
    }

    startPan(pointer) {
        this.drag = { kind: 'pan', startX: pointer.x, startY: pointer.y, scrollX: this.camera.scrollX, scrollY: this.camera.scrollY };
        this.element.style.cursor = 'grabbing';
    }

    onPointerDown(pointer) {
        if (this.textBox) {
            this.textBox.blur();
            return;
        }
        const world = this.toWorld(pointer.x, pointer.y);
        const editor = this.editor;
        const panning = this.spaceHeld || this.editor.tool === 'pan';
        if (pointer.middleButtonDown() || (panning && pointer.leftButtonDown())) {
            this.startPan(pointer);
            return;
        }
        if (!this.area) {
            return;
        }
        if (pointer.rightButtonDown()) {
            const target = this.targetAt(world.x, world.y);
            if (target && !selectionIncludes(editor.selection, target)) {
                editor.select(target);
            }
            if (!target) {
                editor.select(null);
            }
            editor.showViewportMenu(pointer.event.clientX, pointer.event.clientY, world);

            return;
        }
        const tool = editor.tool;
        if (SHAPE_TYPES.includes(tool)) {
            this.drag = { kind: 'create', type: tool, startX: world.x, startY: world.y, x: world.x, y: world.y };
            return;
        }
        if (tool === 'point' || tool === 'text') {
            editor.createObject(tool, this.snap(world.x), this.snap(world.y));
            return;
        }

        const shift = pointer.event.shiftKey;
        if (!shift && editor.selection && editor.selection.kind !== 'objects') {
            const handle = this.handleAt(editor.selection, world.x, world.y);
            if (handle) {
                this.startTransform(editor.selection, handle, world);
                return;
            }
        }
        const object = this.objectAt(world.x, world.y);
        if (shift && object) {
            editor.toggleObjectSelection(object.id);
            return;
        }
        if (shift) {
            this.drag = { kind: 'marquee', startX: world.x, startY: world.y, x: world.x, y: world.y, additive: true };
            return;
        }
        if (object && object.type === 'text' && pointer.event.detail >= 2) {
            this.editText(object);
            return;
        }
        if (object) {
            this.pressObject(object, world);
            return;
        }
        if (editor.tool === 'translate') {
            this.startPan(pointer);
            return;
        }
        editor.select(null);
        this.drag = { kind: 'marquee', startX: world.x, startY: world.y, x: world.x, y: world.y, additive: false };
    }

    pressObject(object, world) {
        const selection = this.editor.selection;
        if (selection && selection.kind === 'objects' && selection.ids.includes(object.id)) {
            this.startGroupMove(selection.ids, world);
            return;
        }
        const target = { kind: 'object', id: object.id };
        this.editor.select(target);
        this.startTransform(target, { kind: 'move' }, world);
    }

    transformStart(selection) {
        const object = this.editor.objectById(selection.id);

        return !object || object.locked ? null : { start: { ...object } };
    }

    startTransform(selection, handle, world) {
        const from = this.transformStart(selection);
        if (!from) {
            return;
        }
        const frame = this.frameOf(selection);
        this.drag = {
            kind: handle.kind, axis: handle.axis, corner: handle.corner, selection,
            before: this.editor.snapshot(), startWorld: world, frame, moved: false,
            frameInverse: frame ? invert(frame.matrix) : undefined,
            ...from,
        };
    }

    startGroupMove(ids, world) {
        const starts = new Map();
        for (const id of ids) {
            const object = this.editor.objectById(id);
            if (object && !object.locked) {
                starts.set(id, { x: object.x, y: object.y });
            }
        }
        this.drag = { kind: 'group', starts, startWorld: world, before: this.editor.snapshot(), moved: false };
    }

    onPointerMove(pointer) {
        const world = this.toWorld(pointer.x, pointer.y);
        this.editor.onPointer(world);
        const drag = this.drag;
        if (!drag) {
            this.pendingPointer = world;
            return;
        }
        if (drag.kind === 'pan') {
            this.camera.scrollX = drag.scrollX - (pointer.x - drag.startX) / this.camera.zoom;
            this.camera.scrollY = drag.scrollY - (pointer.y - drag.startY) / this.camera.zoom;

            return;
        }
        if (drag.kind === 'create' || drag.kind === 'marquee') {
            drag.x = world.x;
            drag.y = world.y;

            return;
        }
        if (!pointer.isDown) {
            return;
        }
        if (drag.kind === 'group') {
            let dx = world.x - drag.startWorld.x;
            let dy = world.y - drag.startWorld.y;
            if (pointer.event.shiftKey) {
                [dx, dy] = lockAxis(dx, dy);
            }
            const values = new Map();
            for (const [id, start] of drag.starts) {
                values.set(id, { x: this.snap(start.x + dx, pointer.event), y: this.snap(start.y + dy, pointer.event) });
            }
            drag.moved = true;
            this.editor.setObjectsValuesLive(values);

            return;
        }
        const values = this.transformFor(drag, world, pointer.event);
        if (!values) {
            return;
        }
        drag.moved = true;
        this.editor.setObjectsValuesLive(new Map([[drag.selection.id, values]]));
    }

    transformFor(drag, world, event) {
        const start = drag.start;
        if (drag.kind === 'move') {
            let dx = world.x - drag.startWorld.x;
            let dy = world.y - drag.startWorld.y;
            if (drag.axis === 'x') {
                dy = 0;
            }
            if (drag.axis === 'y') {
                dx = 0;
            }
            if (event.shiftKey && !drag.axis) {
                [dx, dy] = lockAxis(dx, dy);
            }
            if (Math.hypot(dx, dy) < 0.01 && !drag.moved) {
                return null;
            }

            return { x: this.snap(start.x + dx, event), y: this.snap(start.y + dy, event) };
        }
        if (drag.kind === 'rotate') {
            const origin = drag.frame.origin;
            const before = Math.atan2(drag.startWorld.y - origin.y, drag.startWorld.x - origin.x);
            const now = Math.atan2(world.y - origin.y, world.x - origin.x);
            let angle = (start.angle || 0) + (now - before) * 180 / Math.PI;
            if (event.shiftKey) {
                angle = Math.round(angle / 15) * 15;
            }

            return { angle: Math.round(Phaser.Math.Angle.WrapDegrees(angle) * 100) / 100 };
        }
        if (drag.kind === 'scale') {
            const local = apply(drag.frameInverse, world.x, world.y);
            const corner = drag.frame.localCorners[drag.corner];
            const anchor = drag.frame.localCorners[(drag.corner + 2) % 4];
            let factorX = Math.abs(corner[0] - anchor[0]) > 0.01 ? (local.x - anchor[0]) / (corner[0] - anchor[0]) : 1;
            let factorY = Math.abs(corner[1] - anchor[1]) > 0.01 ? (local.y - anchor[1]) / (corner[1] - anchor[1]) : 1;
            const sized = SHAPE_TYPES.includes(start.type) || hasOwnSize(start);
            if (event.shiftKey || start.type === 'text') {
                const factor = Math.max(Math.abs(factorX), Math.abs(factorY));
                factorX = Math.sign(factorX || 1) * factor;
                factorY = Math.sign(factorY || 1) * factor;
            }
            if (sized) {
                factorX = Math.abs(factorX);
                factorY = isThreeSlice(start) ? 1 : Math.abs(factorY);
            }
            const linear = this.objectMatrix(start);
            const keepX = anchor[0] * (1 - factorX);
            const keepY = anchor[1] * (1 - factorY);
            const x = Math.round((start.x + linear[0] * keepX + linear[2] * keepY) * 100) / 100;
            const y = Math.round((start.y + linear[1] * keepX + linear[3] * keepY) * 100) / 100;
            if (sized) {
                return { x, y, width: Math.max(2, Math.round(start.width * factorX)), height: Math.max(2, Math.round(start.height * factorY)) };
            }
            const round = (value) => Math.round(value * 1000) / 1000 || 0.001;

            return { x, y, scaleX: round((start.scaleX ?? 1) * factorX), scaleY: round((start.scaleY ?? 1) * factorY) };
        }

        return null;
    }

    onPointerUp() {
        const drag = this.drag;
        this.drag = null;
        this.element.style.cursor = '';
        if (!drag) {
            return;
        }
        if (drag.kind === 'create') {
            let width = Math.abs(drag.x - drag.startX);
            let height = Math.abs(drag.y - drag.startY);
            let centerX = (drag.x + drag.startX) / 2;
            let centerY = (drag.y + drag.startY) / 2;
            if (width < 6 && height < 6) {
                width = 80;
                height = 60;
                centerX = drag.startX;
                centerY = drag.startY;
            }
            this.editor.createObject(drag.type, this.snap(centerX), this.snap(centerY),
                { width: Math.max(4, Math.round(width)), height: Math.max(4, Math.round(height)) });

            return;
        }
        if (drag.kind === 'marquee') {
            const minX = Math.min(drag.startX, drag.x);
            const maxX = Math.max(drag.startX, drag.x);
            const minY = Math.min(drag.startY, drag.y);
            const maxY = Math.max(drag.startY, drag.y);
            if (maxX - minX < 3 / this.camera.zoom && maxY - minY < 3 / this.camera.zoom) {
                return;
            }
            const ids = this.editor.doc.objects.filter((object) => {
                if (object.locked || isHidden(object)) {
                    return false;
                }
                const bounds = this.worldBounds({ kind: 'object', id: object.id });

                return bounds && bounds.maxX >= minX && bounds.minX <= maxX && bounds.maxY >= minY && bounds.minY <= maxY;
            }).map((object) => object.id);
            this.editor.selectObjects(ids, drag.additive);

            return;
        }
        if (drag.before && drag.moved) {
            this.editor.endChange(drag.before, { move: 'Move', group: 'Move', scale: 'Scale', rotate: 'Rotate' }[drag.kind] || 'Transform');
        }
    }

    snap(value, event) {
        const size = this.editor.doc.settings.gridSize || 5;
        const snapping = this.editor.snap !== Boolean(event && event.ctrlKey);

        return snapping ? Math.round(value / size) * size : Math.round(value * 10) / 10;
    }

    updateHover(world) {
        const editor = this.editor;
        if (editor.tool === 'pan') {
            this.hover = null;
            this.element.style.cursor = 'grab';

            return;
        }
        if (!this.area || (editor.tool !== 'select' && editor.tool !== 'translate')) {
            this.hover = null;
            this.element.style.cursor = 'crosshair';

            return;
        }
        const handle = editor.selection && this.handleAt(editor.selection, world.x, world.y);
        if (handle) {
            this.hover = null;
            this.element.style.cursor = handle.kind === 'rotate' ? 'grab' : handle.kind === 'scale' ? 'nwse-resize'
                : handle.axis === 'x' ? 'ew-resize' : handle.axis === 'y' ? 'ns-resize' : 'move';

            return;
        }
        this.hover = this.targetAt(world.x, world.y);
        this.element.style.cursor = this.hover ? (selectionIncludes(editor.selection, this.hover) ? 'move' : 'pointer') : (this.spaceHeld || editor.tool === 'translate' ? 'grab' : '');
    }

    drawBackdrop() {
        const graphics = this.backdrop;
        graphics.clear();
        if (this.capturing && this.area) {
            graphics.fillStyle(Phaser.Display.Color.HexStringToColor(this.area.background).color, 1).fillRect(0, 0, this.area.width, this.area.height);
            return;
        }
        if (prefs().viewportBackground !== 'grid' || this.capturing) {
            return;
        }
        const zoom = this.camera.zoom;
        const step = gridStep(14 / zoom);
        const view = this.camera.worldView;
        const left = Math.floor(view.x / step) * step;
        const top = Math.floor(view.y / step) * step;
        for (let x = left; x <= view.right; x += step) {
            this.gridLine(graphics, x, true, view, step);
        }
        for (let y = top; y <= view.bottom; y += step) {
            this.gridLine(graphics, y, false, view, step);
        }
    }

    gridLine(graphics, pos, vertical, view, step) {
        const major = Math.round(pos / step) % 5 === 0;
        const axis = Math.abs(pos) < step / 2;
        const alpha = axis ? 0.3 : major ? 0.12 : 0.055;
        graphics.lineStyle(1 / this.camera.zoom, 0xffffff, alpha);
        if (vertical) {
            graphics.lineBetween(pos, view.y, pos, view.bottom);
            return;
        }
        graphics.lineBetween(view.x, pos, view.right, pos);
    }

    drawOverlay() {
        const graphics = this.overlay;
        if (!graphics) {
            return;
        }
        graphics.clear();
        this.drawBackdrop();
        this.areaLabel.setVisible(Boolean(this.area) && !this.capturing);
        if (!this.area || this.capturing) {
            return;
        }
        const zoom = this.camera.zoom;
        const data = this.area;
        const settings = this.editor.doc ? this.editor.doc.settings : {};

        const look = prefs();
        if (look.dimOutside) {
            this.drawDimOutside(graphics, data);
        }
        if (this.editor.showGrid) {
            const size = settings.gridSize || 5;
            const step = size * Math.max(1, Math.ceil(6 / (size * zoom)));
            graphics.lineStyle(1 / zoom, hexNumber(look.gridColor), look.gridOpacity ?? 0.07);
            for (let x = 0; x <= data.width; x += step) {
                graphics.lineBetween(x, 0, x, data.height);
            }
            for (let y = 0; y <= data.height; y += step) {
                graphics.lineBetween(0, y, data.width, y);
            }
        }
        this.drawAreaFrame(graphics, data);

        const selection = this.editor.selection;
        if (this.hover && !selectionIncludes(selection, this.hover)) {
            const frame = this.frameOf(this.hover);
            if (frame) {
                const corners = vectors(frame.corners);
                haloStroke(graphics, 1.5 / zoom, COLOR.hover, zoom, () => graphics.strokePoints(corners, true));
            }
        }
        const many = selection && selection.kind === 'objects';
        for (const id of many ? selection.ids : []) {
            this.drawBox({ kind: 'object', id });
        }
        if (selection && !many && !this.editingId) {
            this.drawGizmo(selection);
        }

        const drag = this.drag;
        if (drag && (drag.kind === 'create' || drag.kind === 'marquee')) {
            const x = Math.min(drag.x, drag.startX);
            const y = Math.min(drag.y, drag.startY);
            const width = Math.abs(drag.x - drag.startX);
            const height = Math.abs(drag.y - drag.startY);
            const tint = drag.kind === 'marquee' ? COLOR.marquee : drag.type === 'zone' ? COLOR.zone : 0xa58bd6;
            graphics.fillStyle(tint, 0.12).fillRect(x, y, width, height);
            graphics.lineStyle(1 / zoom, tint, 1).strokeRect(x, y, width, height);
        }
    }

    drawAreaFrame(graphics, data) {
        const zoom = this.camera.zoom;
        const active = !this.editor.selection;
        const color = active ? COLOR.select : 0xffffff;
        graphics.lineStyle((active ? 2 : 1) / zoom, color, active ? 1 : 0.45).strokeRect(0, 0, data.width, data.height);
        this.areaLabel.setText(`${this.editor.active}  ${data.width}×${data.height}`);
        this.areaLabel.setColor(active ? '#' + color.toString(16).padStart(6, '0') : 'rgba(255, 255, 255, 0.6)');
        this.areaLabel.setScale(1 / zoom);
        this.areaLabel.setPosition(0, -6 / zoom);
    }

    drawDimOutside(graphics, data) {
        const view = this.camera.worldView;
        const left = view.x - 2;
        const top = view.y - 2;
        const right = view.right + 2;
        const bottom = view.bottom + 2;
        const midTop = Math.max(top, 0);
        const midHeight = Math.min(bottom, data.height) - midTop;
        graphics.fillStyle(0x000000, 0.38);
        const strips = [
            [top < 0, left, top, right - left, -top],
            [bottom > data.height, left, data.height, right - left, bottom - data.height],
            [left < 0, left, midTop, -left, midHeight],
            [right > data.width, data.width, midTop, right - data.width, midHeight],
        ];
        for (const [, x, y, w, hgt] of strips.filter(([on]) => on)) {
            graphics.fillRect(x, y, w, hgt);
        }
    }

    drawBox(target) {
        const frame = this.frameOf(target);
        if (!frame) {
            return null;
        }
        const points = vectors(frame.corners);
        this.overlay.fillStyle(COLOR.select, 0.08).fillPoints(points, true);
        haloStroke(this.overlay, 2.5 / this.camera.zoom, COLOR.select, this.camera.zoom, () => this.overlay.strokePoints(points, true));

        return frame;
    }

    drawArrows(origin) {
        const graphics = this.overlay;
        const zoom = this.camera.zoom;
        const len = ARROW_LENGTH / zoom;
        const head = 9 / zoom;
        const width = 3 / zoom;
        const tipX = [origin.x + len + head, origin.y, origin.x + len, origin.y - head / 1.8, origin.x + len, origin.y + head / 1.8];
        const tipY = [origin.x, origin.y + len + head, origin.x - head / 1.8, origin.y + len, origin.x + head / 1.8, origin.y + len];
        const square = 11 / zoom;
        haloStroke(graphics, width, COLOR.x, zoom, () => graphics.lineBetween(origin.x, origin.y, origin.x + len, origin.y).strokeTriangle(...tipX));
        graphics.fillStyle(COLOR.x, 1).fillTriangle(...tipX);
        haloStroke(graphics, width, COLOR.y, zoom, () => graphics.lineBetween(origin.x, origin.y, origin.x, origin.y + len).strokeTriangle(...tipY));
        graphics.fillStyle(COLOR.y, 1).fillTriangle(...tipY);
        graphics.lineStyle(3 / zoom, HALO, 0.55).strokeRect(origin.x - square / 2, origin.y - square / 2, square, square);
        graphics.fillStyle(COLOR.free, 1).fillRect(origin.x - square / 2, origin.y - square / 2, square, square);
    }

    drawGizmo(selection) {
        const graphics = this.overlay;
        const frame = this.drawBox(selection);
        if (!frame) {
            return;
        }
        const zoom = this.camera.zoom;
        const line = 2 / zoom;
        const object = this.editor.objectById(selection.id);

        const size = 5 / zoom;
        const { x, y } = frame.origin;
        haloStroke(graphics, line, COLOR.origin, zoom, () => {
            graphics.strokeCircle(x, y, size);
            graphics.lineBetween(x - size * 1.8, y, x + size * 1.8, y);
            graphics.lineBetween(x, y - size * 1.8, x, y + size * 1.8);
        });

        if (object && object.locked) {
            return;
        }
        if (this.editor.tool === 'translate') {
            this.drawArrows(frame.origin);
            return;
        }
        if (object && object.type === 'point') {
            return;
        }
        const handle = HANDLE / zoom;
        const knob = handle / 1.5;
        haloStroke(graphics, line, COLOR.select, zoom, () => graphics.lineBetween(frame.top.x, frame.top.y, frame.rotate.x, frame.rotate.y));
        // white handles with an accent edge and a dark halo, readable on light and dark art alike
        const drawHandles = () => {
            for(const corner of frame.corners) {
                graphics.strokeRect(corner.x - handle / 2, corner.y - handle / 2, handle, handle);
            }

            graphics.strokeCircle(frame.rotate.x, frame.rotate.y, knob);
        };
        graphics.lineStyle(line + 3 / zoom, HALO, 0.65);
        drawHandles();
        graphics.fillStyle(0xffffff, 1);
        for(const corner of frame.corners) {
            graphics.fillRect(corner.x - handle / 2, corner.y - handle / 2, handle, handle);
        }

        graphics.fillCircle(frame.rotate.x, frame.rotate.y, knob);
        graphics.lineStyle(line, COLOR.select, 1);
        drawHandles();
    }
}
