const { className, codeName, DEFAULT_SETTINGS, DEFAULT_BACKGROUND, SLICE_KEYS, hasOwnSize, textShadow, textPadding, BLEND_NAMES, blendMode, cornerAlpha, BODY_MOTION, PADDING_KEYS, fullHex, isTinted, sceneKey, SCENE_ACTIONS } = require('./public/js/shared.js');

const USER_BLOCKS = {
    head: [null, '/* START OF COMPILED CODE */'],
    constructor: ['/* START-USER-CTR-CODE */', '/* END-USER-CTR-CODE */'],
    body: ['/* START-USER-CODE */', '/* END-USER-CODE */'],
    tail: ['/* END OF COMPILED CODE */', null],
};

const DEFAULT_BLOCKS = {
    head: '\n// You can write more code here\n\n',
    constructor: '\n\t\t// Write your code here.\n\t\t',
    body: `

	// Write your code here

	preload() {
		this.editorPreload();
	}

	create() {
		this.editorCreate();
	}

	`,
    tail: '\n\n// You can write more code here\n',
};

function projectSettings(project) {
    return { ...DEFAULT_SETTINGS, ...((project && project.settings) || {}) };
}

function reindent(code, settings) {
    if (settings.indent === 'tab') {
        return code;
    }
    const unit = ' '.repeat(Number(settings.indent) || 4);

    return code.replace(/^\t+/gm, (tabs) => unit.repeat(tabs.length));
}

function identifier(name, used) {
    const result = codeName(name);
    let unique = result;
    for (let index = 2; used.has(unique); index++) {
        unique = result + '_' + index;
    }
    used.add(unique);

    return unique;
}

function js(value) {
    return JSON.stringify(value);
}

function num(value) {
    // 6 places keeps imported scales exact without printing float noise like 0.30000000000000004
    return String(Math.round(Number(value) * 1e6) / 1e6);
}

function hexColor(value) {
    return '0x' + fullHex(value || '#ffffff').slice(1).padStart(6, '0');
}

function extractUserBlocks(source) {
    const blocks = { ...DEFAULT_BLOCKS };
    if (!source) {
        return blocks;
    }
    for (const [key, [start, end]] of Object.entries(USER_BLOCKS)) {
        const from = start === null ? 0 : source.indexOf(start);
        if (from < 0) {
            continue;
        }
        const begin = start === null ? 0 : from + start.length;
        const until = end === null ? source.length : source.indexOf(end, begin);
        if (until < 0) {
            continue;
        }
        blocks[key] = source.slice(begin, until);
    }

    return blocks;
}

const TEXT_STYLE_NUMBERS = ['fixedWidth', 'fixedHeight', 'maxLines', 'resolution'];

const TEXT_SPACING = [
    ['lineSpacing', 'setLineSpacing'],
    ['letterSpacing', 'setLetterSpacing'],
];

const PHASER_TYPES = {
    image: 'Phaser.GameObjects.Image', text: 'Phaser.GameObjects.Text', zone: 'Phaser.GameObjects.Zone',
    rectangle: 'Phaser.GameObjects.Rectangle', ellipse: 'Phaser.GameObjects.Ellipse', point: '{ x: number, y: number }',
    tile: 'Phaser.GameObjects.TileSprite', slice: 'Phaser.GameObjects.NineSlice',
};

function phaserType(object) {
    if(object.slice) {
        return PHASER_TYPES.slice;
    }

    return PHASER_TYPES[object.tile ? 'tile' : object.type];
}

function atlasLoad(url, info) {
    if (info && info.kind === 'atlas') {
        return [`this.load.atlas(${js(url)}, ${js(info.images[0])}, ${js(url)});`];
    }

    return [
        `if(!this.textures.exists(${js(url)})) {`,
        `\tthis.load.multiatlas(${js(url)}, ${js(url)}, "assets/");`,
        '}',
    ];
}

function preloadLines(doc, atlases) {
    const images = doc.objects.filter((object) => object.type === 'image');
    const single = new Set(images.filter((object) => !object.frame).map((object) => object.asset));
    const packed = new Set(images.filter((object) => object.frame).map((object) => object.asset));
    const ret = [
        ...[...single].map((asset) => `this.load.image(${js(asset)}, ${js(asset)});`),
        ...[...packed].flatMap((url) => atlasLoad(url, atlases[url])),
    ];

    return ret.length ? ret : ['// nothing to load'];
}

function cameraLines(scene) {
    return [
        `// ${scene.width}×${scene.height} scene, scaled to fit the game`,
        'const camera = this.cameras.main;',
        `camera.setBackgroundColor(${js(scene.background || DEFAULT_BACKGROUND)});`,
        `camera.setZoom(Math.min(camera.width / ${scene.width}, camera.height / ${scene.height}));`,
        `camera.centerOn(${num(scene.width / 2)}, ${num(scene.height / 2)});`,
    ];
}

function textStyle(object) {
    const style = [`fontFamily: ${js(object.font || 'Arial')}`, `fontSize: ${js((object.fontSize || 20) + 'px')}`, `color: ${js(object.color || '#ffffff')}`];
    if (object.fontStyle) {
        style.push(`fontStyle: ${js(object.fontStyle)}`);
    }
    if (object.strokeThickness) {
        style.push(`stroke: ${js(object.stroke || '#000000')}`, `strokeThickness: ${num(object.strokeThickness)}`);
    }
    if (object.align && object.align !== 'left') {
        style.push(`align: ${js(object.align)}`);
    }
    if (object.wrapWidth) {
        style.push(`wordWrap: { width: ${num(object.wrapWidth)} }`);
    }
    if(object.backgroundColor) {
        style.push(`backgroundColor: ${js(object.backgroundColor)}`);
    }

    for(const key of TEXT_STYLE_NUMBERS.filter((item) => object[item])) {
        style.push(`${key}: ${num(object[key])}`);
    }

    if(PADDING_KEYS.some((key) => object[key])) {
        const parts = Object.entries(textPadding(object)).map(([key, value]) => `${key}: ${num(value)}`);
        style.push(`padding: { ${parts.join(', ')} }`);
    }

    const shadow = textShadow(object);
    if(shadow) {
        const parts = Object.entries(shadow).map(([key, value]) => `${key}: ${typeof value === 'number' ? num(value) : js(value)}`);
        style.push(`shadow: { ${parts.join(', ')} }`);
    }

    return style.join(', ');
}

// a tile sprite repeats its texture over width x height, Phaser Editor's TileSprite
function tileLines(object, v, pos, frame) {
    const ret = [`const ${v} = this.add.tileSprite(${pos}, ${num(object.width)}, ${num(object.height)}, ${js(object.asset)}${frame});`];
    if(object.tilePositionX || object.tilePositionY) {
        ret.push(`${v}.setTilePosition(${num(object.tilePositionX || 0)}, ${num(object.tilePositionY || 0)});`);
    }

    if((object.tileScaleX ?? 1) !== 1 || (object.tileScaleY ?? 1) !== 1) {
        ret.push(`${v}.setTileScale(${num(object.tileScaleX ?? 1)}, ${num(object.tileScaleY ?? 1)});`);
    }

    return ret;
}

function sliceLines(object, v, pos, frame) {
    const margins = SLICE_KEYS.map((key) => num(object[key] || 0)).join(', ');

    return [`const ${v} = this.add.nineslice(${pos}, ${js(object.asset)}, ${frame ? js(object.frame) : 'undefined'}, ${num(object.width)}, ${num(object.height)}, ${margins});`];
}

function imageLines(object, v, pos, frame) {
    if(object.slice) {
        return sliceLines(object, v, pos, frame);
    }

    if(object.tile) {
        return tileLines(object, v, pos, frame);
    }

    return [`const ${v} = this.add.image(${pos}, ${js(object.asset)}${frame});`];
}

function spacingLines(object, v) {
    return TEXT_SPACING.filter(([key]) => object[key]).map(([key, method]) => `${v}.${method}(${num(object[key])});`);
}

function createLines(object, v) {
    const pos = `${num(object.x)}, ${num(object.y)}`;
    if (object.type === 'text') {
        return [
            `const ${v} = this.add.text(${pos}, ${js(object.text || '')}, { ${textStyle(object)} });`,
            `${v}.setOrigin(${num(object.originX ?? 0.5)}, ${num(object.originY ?? 0.5)});`,
            ...spacingLines(object, v),
        ];
    }
    if (object.type === 'zone') {
        return [`const ${v} = this.add.zone(${pos}, ${num(object.width)}, ${num(object.height)});`];
    }
    if (object.type === 'rectangle' || object.type === 'ellipse') {
        const ret = [`const ${v} = this.add.${object.type}(${pos}, ${num(object.width)}, ${num(object.height)}, ${hexColor(object.fill)}, ${num(object.fillAlpha ?? 1)});`];
        if (object.strokeWidth) {
            ret.push(`${v}.setStrokeStyle(${num(object.strokeWidth)}, ${hexColor(object.stroke)}, ${num(object.strokeAlpha ?? 1)});`);
        }

        return ret;
    }
    const frame = object.frame ? ', ' + js(object.frame) : '';
    const ret = imageLines(object, v, pos, frame);
    if ((object.originX ?? 0.5) !== 0.5 || (object.originY ?? 0.5) !== 0.5) {
        ret.push(`${v}.setOrigin(${num(object.originX ?? 0.5)}, ${num(object.originY ?? 0.5)});`);
    }
    if(object.flipX && !object.slice) {
        ret.push(`${v}.flipX = true;`);
    }
    if(object.flipY && !object.slice) {
        ret.push(`${v}.flipY = true;`);
    }

    return [...ret, ...tintLines(object, v)];
}

function tintLines(object, v) {
    if(object.tintFill) {
        return [
            `${v}.setTint(${hexColor(object.tint)});`,
            '// fill tint: tintFill is Phaser 3, tintMode (Phaser.TintModes.FILL) is Phaser 4',
            `${v}.tintFill = true;`,
            `${v}.tintMode = 1;`,
        ];
    }

    if(isTinted(object)) {
        return [`${v}.setTint(${hexColor(object.tint)});`];
    }

    return [];
}

function scrollLines(object, v) {
    const sx = object.scrollFactorX ?? 1;
    const sy = object.scrollFactorY ?? 1;
    if(sx === 1 && sy === 1) {
        return [];
    }

    return [
        `${v}.setScrollFactor(${num(sx)}, ${num(sy)});`,
        `${v}.setPosition(${v}.x - camera.scrollX * ${num(1 - sx)}, ${v}.y - camera.scrollY * ${num(1 - sy)});`,
    ];
}

function displayLines(object, v) {
    const ret = [];
    const scalable = object.type === 'image' || object.type === 'text';
    if (scalable && (object.scaleX !== 1 || object.scaleY !== 1)) {
        ret.push(`${v}.setScale(${num(object.scaleX)}, ${num(object.scaleY)});`);
    }
    if (object.angle) {
        ret.push(`${v}.angle = ${num(object.angle)};`);
    }
    ret.push(...scrollLines(object, v));

    if (object.type !== 'zone' && (object.alpha ?? 1) !== 1) {
        ret.push(`${v}.alpha = ${num(object.alpha)};`);
    }
    const corners = cornerAlpha(object);
    if(corners) {
        ret.push(`${v}.setAlpha(${corners.map(num).join(', ')});`);
    }

    if(object.type !== 'zone' && blendMode(object)) {
        ret.push(`${v}.blendMode = Phaser.BlendModes.${BLEND_NAMES[blendMode(object)]};`);
    }

    if (object.visible === false) {
        ret.push(`${v}.visible = false;`);
    }

    return ret;
}

// numbers and true/false keep their type, anything else is a string
function dataValue(text) {
    const value = String(text ?? '').trim();
    if(value === 'true' || value === 'false') {
        return value;
    }

    if(value !== '' && Number.isFinite(Number(value))) {
        return String(Number(value));
    }

    return js(String(text ?? ''));
}

function dataLines(object, v) {
    const entries = (object.data || []).filter((entry) => String(entry.key || '').trim());
    if(!entries.length) {
        return [];
    }

    const pairs = entries.map((entry) => `${js(entry.key.trim())}: ${dataValue(entry.value)}`);

    return [`${v}.setData({ ${pairs.join(', ')} });`];
}

function bodySizeLines(object, v) {
    const ret = [];
    if(object.bodyOffsetX || object.bodyOffsetY) {
        ret.push(`${v}.body.setOffset(${num(object.bodyOffsetX || 0)}, ${num(object.bodyOffsetY || 0)});`);
    }

    if(object.bodyCircle) {
        ret.push(`${v}.body.setCircle(${object.bodyRadius ? num(object.bodyRadius) : `${v}.width / 2`});`);
        return ret;
    }

    if(object.bodyWidth || object.bodyHeight) {
        const width = object.bodyWidth ? num(object.bodyWidth) : `${v}.width`;
        const height = object.bodyHeight ? num(object.bodyHeight) : `${v}.height`;
        ret.push(`${v}.body.setSize(${width}, ${height}, false);`);
    }

    return ret;
}

function bodyLines(object, v) {
    const isStatic = object.body === 'static';
    const ret = [`this.physics.add.existing(${v}, ${isStatic});`, ...bodySizeLines(object, v)];
    if (isStatic) {
        return ret;
    }
    if (object.worldBounds) {
        ret.push(`${v}.body.setCollideWorldBounds(true);`);
    }
    if (object.bounce) {
        ret.push(`${v}.body.setBounce(${num(object.bounce)});`);
    }
    if (object.noGravity) {
        ret.push(`${v}.body.setAllowGravity(false);`);
    }

    if(object.immovable) {
        ret.push(`${v}.body.setImmovable(true);`);
    }

    if(object.notPushable) {
        ret.push(`${v}.body.pushable = false;`);
    }

    if(object.mass && object.mass !== 1) {
        ret.push(`${v}.body.setMass(${num(object.mass)});`);
    }

    for(const { setter, keys } of BODY_MOTION.filter((item) => item.keys.some((key) => object[key]))) {
        ret.push(`${v}.body.${setter}(${keys.map((key) => num(object[key] || 0)).join(', ')});`);
    }

    return ret;
}

function colliderLines(dynamicBodies, staticBodies) {
    const ret = [];
    if (dynamicBodies.length && staticBodies.length) {
        ret.push('', '// physics: moving bodies land on the static ones');
        ret.push(`this.physics.add.collider([${dynamicBodies.join(', ')}], [${staticBodies.join(', ')}]);`);
    }
    dynamicBodies.forEach((a, idx) => {
        for (const b of dynamicBodies.slice(idx + 1)) {
            ret.push(`this.physics.add.collider(${a}, ${b});`);
        }
    });

    return ret;
}

function interactionLines(doc, project, vars) {
    const rules = doc.interactions || [];
    const ret = rules.length ? ['', '// interactions'] : [];
    const interactive = new Set();
    const sceneNames = new Map(project.scenes.map((item) => [item.name, sceneKey(item)]));
    for (const rule of rules) {
        const source = vars.get(rule.source.ref);
        const object = doc.objects.find((item) => item.id === rule.source.ref);
        if (!source || !object || object.type === 'point') {
            continue;
        }
        if (!interactive.has(source)) {
            interactive.add(source);
            ret.push(`${source}.setInteractive(${object.type === 'image' && !hasOwnSize(object) ? '{ useHandCursor: true, pixelPerfect: true }' : '{ useHandCursor: true }'});`);
        }
        const target = rule.target && rule.target.kind !== 'self' ? vars.get(rule.target.ref) : source;
        const action = target ? compileAction(rule, target, sceneNames) : null;
        if (action) {
            ret.push(`${source}.on(${js(rule.event)}, () => ${action});`);
        }
    }

    return ret;
}

// object lists become array fields, like this.coins = [coin, coin_2]
function listFields(doc, vars, used) {
    const types = new Map(doc.objects.map((object) => [object.id, object.type === 'point' ? null : phaserType(object)]));

    return (doc.lists || []).map((list) => {
        const members = (list.objects || []).filter((id) => vars.has(id) && types.get(id));
        const kinds = new Set(members.map((id) => types.get(id)));
        const type = kinds.size === 1 ? [...kinds][0] : 'Phaser.GameObjects.GameObject';

        return { name: identifier(list.name, used), type: `Array<${type}>`, scope: list.scope || 'class', members: members.map((id) => vars.get(id)) };
    });
}

function userBlocks(doc, previous, settings) {
    const blocks = extractUserBlocks(previous);
    if (previous) {
        return blocks;
    }
    Object.assign(blocks, doc.starterCode || {});
    for (const key of Object.keys(blocks)) {
        blocks[key] = reindent(blocks[key], settings);
    }

    return blocks;
}

function compileScene(project, scene, doc, previous, atlases = {}) {
    const cls = className(scene.name);
    const settings = projectSettings(project);
    const blocks = userBlocks(doc, previous, settings);
    const used = new Set();
    const fields = [];
    const assignFields = [];
    const vars = new Map(doc.objects.map((object) => [object.id, identifier(object.name, used)]));
    const create = cameraLines(scene);

    const points = [];
    const staticBodies = [];
    const dynamicBodies = [];
    const physics = settings.physics === 'arcade';
    for (const object of doc.objects) {
        const v = vars.get(object.id);
        if (object.type === 'point') {
            points.push(`${js(object.name)}: { x: ${num(object.x)}, y: ${num(object.y)} }`);
            continue;
        }
        create.push('', `// ${object.name}`, ...createLines(object, v), ...displayLines(object, v), ...dataLines(object, v));
        if (physics && object.body && object.body !== 'none') {
            create.push(...bodyLines(object, v));
            (object.body === 'static' ? staticBodies : dynamicBodies).push(v);
        }
        if (object.scope === 'class' || object.scope === 'public') {
            fields.push([v, phaserType(object)]);
            assignFields.push(`this.${v} = ${v};`);
        }
    }
    create.push(...interactionLines(doc, project, vars));
    create.push(...colliderLines(dynamicBodies, staticBodies));
    if (points.length) {
        create.push('', '// spawn points', `this.points = { ${points.join(', ')} };`);
        fields.push(['points', 'Object<string, { x: number, y: number }>']);
    }

    const lists = listFields(doc, vars, used);
    if(lists.length) {
        create.push('', '// lists', ...lists.map((list) => `const ${list.name} = [${list.members.join(', ')}];`));
    }

    for(const list of lists.filter((item) => item.scope !== 'local')) {
        fields.push([list.name, list.type]);
        assignFields.push(`this.${list.name} = ${list.name};`);
    }
    create.push('', ...assignFields, '', 'this.events.emit("scene-awake");');

    const indent = (lines, tabs) => lines.map((line) => (line ? '\t'.repeat(tabs) + line : '')).join('\n');
    const fieldLines = fields.map(([name, type]) => `\t/** @type {${type}} */\n\t${name};`).join('\n');

    const kept = [];
    const keep = (text) => {
        kept.push(text);
        return '\u0000' + (kept.length - 1) + '\u0000';
    };
    const code = `${keep(blocks.head)}/* START OF COMPILED CODE */

${settings.format === 'module' ? 'export default ' : ''}class ${cls} extends Phaser.Scene {
	constructor() {
		super(${js(sceneKey(scene))});

		/* START-USER-CTR-CODE */${keep(blocks.constructor)}/* END-USER-CTR-CODE */
	}

	/** Loads the images and atlases this scene uses. */
	editorPreload() {
${indent(preloadLines(doc, atlases), 2)}
	}

	/** Builds the scene as laid out in Phaser Scene Editor. */
	editorCreate() {
${indent(create, 2)}
	}

${fieldLines}

	/* START-USER-CODE */${keep(blocks.body)}/* END-USER-CODE */
}

/* END OF COMPILED CODE */${keep(blocks.tail)}`;

    return reindent(code, settings).replace(/\u0000(\d+)\u0000/g, (match, idx) => kept[Number(idx)]);
}

function sceneAction(rule, sceneNames) {
    if(!sceneNames.has(rule.value)) {
        return null;
    }

    return `this.scene.${SCENE_ACTIONS[rule.action]}(${js(sceneNames.get(rule.value))})`;
}

function compileAction(rule, target, sceneNames) {
    const value = rule.value;
    if(SCENE_ACTIONS[rule.action]) {
        return sceneAction(rule, sceneNames);
    }

    switch (rule.action) {
        case 'show': return `{ ${target}.visible = true; }`;
        case 'hide': return `{ ${target}.visible = false; }`;
        case 'toggle': return `{ ${target}.visible = !${target}.visible; }`;
        case 'close': return 'this.scene.stop()';
        case 'url': return value ? `window.open(${js(value)}, "_blank")` : null;
        case 'log': return `console.log(${js(value ?? '')})`;
        default: return null;
    }
}

function pick(value, allowed) {
    return allowed.includes(value) ? value : allowed[0];
}

function gameConfig(settings, size) {
    const renderer = { auto: 'Phaser.AUTO', webgl: 'Phaser.WEBGL', canvas: 'Phaser.CANVAS' }[settings.renderer] || 'Phaser.AUTO';
    const fps = Number(settings.fps);
    const config = [
        `type: ${renderer},`,
        `width: ${settings.width || size.width},`,
        `height: ${settings.height || size.height},`,
        `backgroundColor: ${js(settings.backgroundColor || '#000000')},`,
        'parent: "game-container",',
    ];
    if (settings.pixelArt) {
        config.push('pixelArt: true,');
    }
    if (!settings.pixelArt && settings.antialias === false) {
        config.push('antialias: false,');
    }
    if (!settings.pixelArt && settings.roundPixels) {
        config.push('roundPixels: true,');
    }
    if (settings.disableContextMenu) {
        config.push('disableContextMenu: true,');
    }
    if (fps && fps !== 60) {
        config.push(`fps: { target: ${fps}, forceSetTimeOut: ${fps < 60} },`);
    }
    const scaleMode = pick(settings.scaleMode, ['FIT', 'ENVELOP', 'RESIZE', 'NONE']);
    const autoCenter = pick(settings.autoCenter, ['CENTER_BOTH', 'CENTER_HORIZONTALLY', 'CENTER_VERTICALLY', 'NO_CENTER']);
    config.push('scale: {', `\tmode: Phaser.Scale.${scaleMode},`, `\tautoCenter: Phaser.Scale.${autoCenter}`, '},');
    if (settings.physics === 'arcade') {
        config.push('physics: {', '\tdefault: "arcade",', '\tarcade: {',
            `\t\tgravity: { x: ${num(settings.gravityX || 0)}, y: ${num(settings.gravityY || 0)} },`,
            `\t\tdebug: ${Boolean(settings.physicsDebug)}`, '\t}', '},');
    }
    config.push('scene: scenes');

    return config;
}

function compileMain(project, scenes, size) {
    const settings = projectSettings(project);
    const order = [...scenes].sort((a, b) => (b.name === project.startScene) - (a.name === project.startScene));
    const classes = order.map((scene) => className(scene.name));
    const config = gameConfig(settings, size);
    const module = settings.format === 'module';
    const code = `// Generated by Phaser Scene Editor - recreated on every export.
// Change these values in the editor: Project > Project settings.
${module ? '\n' + classes.map((cls) => `import ${cls} from "./scenes/${cls}.js";`).join('\n') + '\n' : ''}
window.addEventListener("load", function () {
	// ?scene=Name starts the game from that scene (the editor's Play button uses it).
	const first = new URLSearchParams(window.location.search).get("scene");
	const scenes = [${classes.join(', ')}];
	scenes.sort((a, b) => (b.name === first) - (a.name === first));

	const game = new Phaser.Game({
${config.map((line) => '\t\t' + line).join('\n')}
	});

	window.game = game;
});
`;

    return reindent(code, settings);
}

function compileIndex(project, scenes) {
    const settings = projectSettings(project);
    const module = settings.format === 'module';
    const scripts = module ? '' : scenes.map((scene) => `<script src="scenes/${className(scene.name)}.js"></script>`).join('\n') + '\n';
    const page = /^#[0-9a-f]{6}$/i.test(settings.pageBackground || '') ? settings.pageBackground : '#000000';

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:,">
<title>${project.name.replace(/[<>&"]/g, '')}</title>
<style>
	html, body { margin: 0; height: 100%; background: ${page}; overflow: hidden; }
	#game-container { width: 100vw; height: 100vh; }
</style>
</head>
<body>
<div id="game-container"></div>
<script src="lib/phaser.min.js"></script>
${scripts}<script ${module ? 'type="module" ' : ''}src="main.js"></script>
</body>
</html>
`;
}

module.exports = { compileScene, compileMain, compileIndex, className, extractUserBlocks, DEFAULT_SETTINGS, projectSettings };
