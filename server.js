#!/usr/bin/env node
const fs = require('fs');
const http = require('http');
const path = require('path');
const { execFile } = require('child_process');
const { compileScene, compileMain, compileIndex, className, DEFAULT_SETTINGS } = require('./compiler');
const { listTemplates, buildTemplate } = require('./templates');
const { listAtlases } = require('./atlases');
const { isPhaserEditorScene, convertPhaserScene } = require('./phaser-import');
const { slugify, emptyScene, DEFAULT_BACKGROUND, sceneKey, keyOwner } = require('./public/js/shared.js');

const PUBLIC_DIR = path.join(__dirname, 'public');
const PROJECTS_DIR = path.join(__dirname, 'projects');
const TRASH_DIR = path.join(PROJECTS_DIR, '.trash');
const MAX_BODY = 30 * 1024 * 1024;
const SIZE_LIMIT = 8192;
const IMAGE_FILE = /\.(png|jpe?g|gif|webp)$/i;
const ASSET_FILE = /\.(png|jpe?g|gif|webp|json)$/i;
const SCENE_NAME = /^[A-Za-z_$][\w$]*$/;
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);
const TYPES = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8',
};

function readOptions() {
    const argv = process.argv.slice(2);
    const portIdx = argv.indexOf('--port');

    return { port: portIdx >= 0 ? Number(argv[portIdx + 1]) : 8090, open: argv.includes('--open') };
}

const options = readOptions();
const APP_VERSION = readJson(path.join(__dirname, 'package.json'), {}).version || '';
const PHASER_VERSION = readPhaserVersion();
const SCENE_META = { app: 'Phaser Scene Editor', version: APP_VERSION, url: 'https://github.com/x7/Phaser-Editor', contentType: 'phaser-scene-editor.scene' };
fs.mkdirSync(PROJECTS_DIR, { recursive: true });

function readPhaserVersion() {
    const file = path.join(PUBLIC_DIR, 'vendor', 'phaser.min.js');
    if (!fs.existsSync(file)) {
        return '';
    }
    const match = fs.readFileSync(file, 'utf8').match(/VERSION:"(\d+\.\d+\.\d+)"/);

    return match ? match[1] : '';
}

function httpError(status, message) {
    const error = new Error(message);
    error.status = status;

    return error;
}

function fromEditor(request) {
    const host = request.headers.host || '';
    const origin = request.headers.origin;
    if(!LOCAL_HOSTS.has(host.replace(/:\d+$/, ''))) {
        return false;
    }

    return !origin || origin === 'http://' + host;
}

function inside(directory, relative) {
    const file = path.resolve(directory, relative);
    if (file !== directory && !file.startsWith(directory + path.sep)) {
        throw httpError(403, 'path outside the folder');
    }

    return file;
}

function readJson(file, fallback) {
    if (!fs.existsSync(file)) {
        if (fallback !== undefined) {
            return fallback;
        }
        throw httpError(404, 'missing ' + path.basename(file));
    }
    return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function readIfExists(file) {
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

function writeFile(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
}

function writeJson(file, value) {
    writeFile(file, JSON.stringify(value, null, 1));
}

function copyIfChanged(from, to) {
    const source = fs.statSync(from);
    if (fs.existsSync(to)) {
        const target = fs.statSync(to);
        if (target.size === source.size && target.mtimeMs >= source.mtimeMs) {
            return;
        }
    }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
}

function renameIfExists(from, to) {
    if (fs.existsSync(from)) {
        fs.renameSync(from, to);
    }
}

function listFiles(directory, pattern) {
    return fs.existsSync(directory) ? fs.readdirSync(directory).filter((file) => pattern.test(file)).sort() : [];
}

function listImages(directory) {
    return listFiles(directory, IMAGE_FILE);
}

function atlasMap(directory) {
    return Object.fromEntries(listAtlases(path.join(directory, 'assets')).map((atlas) => [atlas.url, atlas]));
}

function looseImages(directory) {
    const pages = new Set(listAtlases(path.join(directory, 'assets')).flatMap((atlas) => atlas.images));

    return listImages(path.join(directory, 'assets')).map((file) => ({ name: file, url: 'assets/' + file })).filter((asset) => !pages.has(asset.url));
}

function uniqueName(base, taken, sep = '') {
    let name = base;
    for (let idx = 2; taken(name); idx++) {
        name = base + sep + idx;
    }

    return name;
}

function uniqueSlug(name) {
    return uniqueName(slugify(name), (slug) => fs.existsSync(path.join(PROJECTS_DIR, slug)), '-');
}

function checkSceneName(name) {
    if (!SCENE_NAME.test(name || '')) {
        throw httpError(400, 'bad scene name');
    }
    return name;
}

function projectDirectory(slug) {
    const directory = inside(PROJECTS_DIR, slug);
    if (slug.startsWith('.') || !fs.existsSync(path.join(directory, 'project.json'))) {
        throw httpError(404, 'no project ' + slug);
    }

    return directory;
}

function saveProject(file, project) {
    project.modified = new Date().toISOString();
    writeJson(file, project);

    return project;
}

function sceneFile(directory, name) {
    return path.join(directory, 'scenes', name + '.scene');
}

function writeScene(file, doc) {
    writeJson(file, { ...doc, meta: SCENE_META });
}

// older projects saved scenes as .json
function upgradeOldScenes(folder) {
    for(const file of listFiles(folder, /\.json$/)) {
        const target = path.join(folder, file.replace(/\.json$/, '.scene'));
        if(!fs.existsSync(target)) {
            fs.renameSync(path.join(folder, file), target);
        }
    }
}

function readHead(file, len = 400) {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(len);
    const read = fs.readSync(fd, buf, 0, len, 0);
    fs.closeSync(fd);

    return buf.toString('utf8', 0, read);
}

function importPhaserScene(directory, file, assets) {
    const full = path.join(directory, 'scenes', file);
    let source;
    try {
        source = JSON.parse(fs.readFileSync(full, 'utf8'));
    } catch {
        return null;
    }

    const { doc, skipped } = convertPhaserScene(source, assets);
    fs.copyFileSync(full, full + '.original');
    writeScene(full, doc);
    if(Object.keys(skipped).length) {
        console.log(`imported ${file}, skipped`, skipped);
    }

    return file.slice(0, -'.scene'.length);
}

function originalScenes(directory) {
    return listFiles(path.join(directory, 'scenes'), /\.scene\.original$/).map((file) => file.slice(0, -'.scene.original'.length));
}

function reimportScene({ parts, ctx }) {
    const name = checkSceneName(parts[4]);
    const file = sceneFile(ctx.directory, name) + '.original';
    if(!fs.existsSync(file)) {
        throw httpError(404, 'no Phaser Editor original for ' + name);
    }

    const assets = { atlases: listAtlases(path.join(ctx.directory, 'assets')), images: looseImages(ctx.directory) };

    return convertPhaserScene(JSON.parse(fs.readFileSync(file, 'utf8')), assets).doc;
}

// .scene files saved by Phaser Editor are converted to ours, the original stays next to it as .scene.original
function importPhaserScenes(directory) {
    const folder = path.join(directory, 'scenes');
    const files = listFiles(folder, /\.scene$/).filter((file) => isPhaserEditorScene(readHead(path.join(folder, file))));
    if(!files.length) {
        return [];
    }

    const assets = { atlases: listAtlases(path.join(directory, 'assets')), images: looseImages(directory) };

    return files.map((file) => importPhaserScene(directory, file, assets)).filter(Boolean);
}

function metaOnDisk(directory, name) {
    return sceneMetaFrom(name, sceneTemplate(readSceneDoc(directory, name)));
}

// picks up .scene files that were added, deleted or imported by hand
function syncScenes(directory, project, found = []) {
    const folder = path.join(directory, 'scenes');
    upgradeOldScenes(folder);
    const imported = importPhaserScenes(directory);
    found.push(...imported);
    const names = listFiles(folder, /\.scene$/).map((file) => file.slice(0, -'.scene'.length)).filter((name) => SCENE_NAME.test(name));
    const known = new Set(project.scenes.map((scene) => scene.name));
    const kept = project.scenes.filter((scene) => names.includes(scene.name)).map((scene) => (imported.includes(scene.name) ? metaOnDisk(directory, scene.name) : scene));
    const added = names.filter((name) => !known.has(name)).map((name) => metaOnDisk(directory, name));
    if(kept.length === project.scenes.length && !added.length && !imported.length) {
        return project;
    }

    project.scenes = [...kept, ...added];
    if(!project.scenes.length) {
        writeScene(sceneFile(directory, 'Level'), emptyScene());
        project.scenes.push(sceneMetaFrom('Level', sceneTemplate({})));
    }

    if(!project.scenes.some((scene) => scene.name === project.startScene)) {
        project.startScene = project.scenes[0].name;
    }

    writeJson(path.join(directory, 'project.json'), project);

    return project;
}

// a broken file shouldn't take the whole project down
function readSceneDoc(directory, name) {
    try {
        return readJson(sceneFile(directory, name), emptyScene());
    } catch {
        return emptyScene();
    }
}

function readProject(directory, found) {
    return syncScenes(directory, readJson(path.join(directory, 'project.json')), found);
}

function thumbUrl(slug, directory, name) {
    const file = path.join(directory, 'thumbs', name + '.png');
    if (!fs.existsSync(file)) {
        return null;
    }

    return `/projects/${encodeURIComponent(slug)}/thumbs/${encodeURIComponent(name)}.png?${Math.round(fs.statSync(file).mtimeMs)}`;
}

function projectSummary(slug) {
    const directory = path.join(PROJECTS_DIR, slug);
    const project = readProject(directory);
    const scenes = project.scenes.map((scene) => {
        const doc = readSceneDoc(directory, scene.name);
        return { ...scene, thumb: thumbUrl(slug, directory, scene.name), start: scene.name === project.startScene, objects: (doc.objects || []).length };
    });
    const first = scenes.find((scene) => scene.start) || scenes[0];
    const exportFile = path.join(directory, 'export', 'index.html');
    const exportedAt = fs.existsSync(exportFile) ? fs.statSync(exportFile).mtime.toISOString() : null;

    return {
        slug, name: project.name, modified: project.modified, created: project.created, settings: project.settings || {},
        scenes,
        objects: scenes.reduce((sum, scene) => sum + scene.objects, 0),
        assets: listImages(path.join(directory, 'assets')).length,
        thumb: first ? first.thumb : null,
        exported: Boolean(exportedAt), exportedAt, folder: directory,
    };
}

function listProjects() {
    return fs.readdirSync(PROJECTS_DIR, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && fs.existsSync(path.join(PROJECTS_DIR, entry.name, 'project.json')))
        .map((entry) => projectSummary(entry.name))
        .sort((a, b) => (b.modified || '').localeCompare(a.modified || ''));
}

function sceneTemplate(body) {
    const size = (value, fallback) => Math.max(16, Math.min(SIZE_LIMIT, Math.round(Number(value) || fallback)));
    const background = /^#[0-9a-f]{6}$/i.test(body.background || '') ? body.background : DEFAULT_BACKGROUND;
    const key = typeof body.key === 'string' ? body.key.trim() : '';

    return { width: size(body.width, 1280), height: size(body.height, 720), background, key: key || undefined };
}

function sceneMetaFrom(name, scene) {
    return { name, width: scene.width, height: scene.height, background: scene.background, key: scene.key };
}

function sceneNameFor(project, base = 'Level') {
    const names = new Set(project.scenes.flatMap((scene) => [scene.name, sceneKey(scene)]));

    return uniqueName(base, (name) => names.has(name));
}

function createProject(name, body) {
    const slug = uniqueSlug(name);
    const directory = path.join(PROJECTS_DIR, slug);
    const now = new Date().toISOString();
    const project = { name: String(name).trim() || 'Untitled', created: now, modified: now, scenes: [], startScene: null, settings: {} };

    const built = buildTemplate(body.template || 'empty', sceneTemplate(body));
    project.settings = { ...(built.settings || {}) };
    project.startScene = built.start || null;
    for (const scene of built.scenes) {
        project.scenes.push(sceneMetaFrom(scene.name, sceneTemplate(scene)));
        writeScene(sceneFile(directory, scene.name), scene.doc || emptyScene());
    }
    project.startScene = project.startScene || project.scenes[0].name;
    fs.mkdirSync(path.join(directory, 'assets'), { recursive: true });
    writeJson(path.join(directory, 'project.json'), project);

    return slug;
}

function cleanValue(value, fallback) {
    if (value === undefined) {
        return undefined;
    }
    if (typeof fallback === 'boolean') {
        return Boolean(value);
    }
    if (typeof fallback === 'number') {
        return Number.isFinite(Number(value)) ? Number(value) : undefined;
    }

    return typeof value === 'string' ? value : undefined;
}

function cleanSettings(settings) {
    const ret = {};
    for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
        const value = settings ? settings[key] : undefined;
        const clean = cleanValue(value, fallback);
        if (clean !== undefined) {
            ret[key] = clean;
        }
    }

    return ret;
}

function sceneFiles(directory, name) {
    return [
        sceneFile(directory, name),
        path.join(directory, 'thumbs', name + '.png'),
        path.join(directory, 'export', 'scenes', className(name) + '.js'),
        sceneFile(directory, name) + '.original',
    ];
}

function applySceneChanges(directory, project, incoming) {
    const before = new Set(project.scenes.map((scene) => scene.name));
    const renamed = incoming.filter((scene) => scene.previousName && scene.previousName !== scene.name && before.has(scene.previousName));
    for(const scene of renamed) {
        const to = sceneFiles(directory, scene.name);
        sceneFiles(directory, scene.previousName).forEach((from, idx) => renameIfExists(from, to[idx]));
    }

    const keep = new Set(incoming.flatMap((scene) => [scene.name, scene.previousName]));
    for (const name of [...before].filter((item) => !keep.has(item))) {
        const [scene, thumb, code, original] = sceneFiles(directory, name);
        renameIfExists(scene, scene + '.deleted');
        renameIfExists(original, original + '.deleted');
        renameIfExists(code, code + '.removed');
        fs.rmSync(thumb, { force: true });
    }
    project.scenes = incoming.map((scene) => sceneMetaFrom(scene.name, sceneTemplate(scene)));
}

const EXPORT_README = [
    'A complete Phaser 3 game. Serve this folder with any web server, e.g.',
    '  python3 -m http.server   (then open http://localhost:8000)',
    '',
    'scenes/*.js  one Phaser.Scene class per scene. Your own code goes between',
    '             START-USER-CODE / END-USER-CODE (and the CTR block); it is kept',
    '             when you export again. Everything else is regenerated.',
    'main.js      the Phaser.Game config (regenerated on every export).',
    'lib/         phaser.min.js',
    'assets/      your images and texture atlases.',
    '',
];

// a scene like Image compiles to ImageScene.js, the user code from the old Image.js comes along
function previousCode(directory, name) {
    const folder = path.join(directory, 'export', 'scenes');

    return readIfExists(path.join(folder, className(name) + '.js')) || readIfExists(path.join(folder, name + '.js'));
}

function exportProject(slug) {
    const directory = projectDirectory(slug);
    const project = readJson(path.join(directory, 'project.json'));
    const out = path.join(directory, 'export');
    fs.mkdirSync(path.join(out, 'scenes'), { recursive: true });

    const atlases = atlasMap(directory);
    for (const scene of project.scenes) {
        const doc = readJson(sceneFile(directory, scene.name), emptyScene());
        const file = path.join(out, 'scenes', className(scene.name) + '.js');
        fs.writeFileSync(file, compileScene(project, scene, doc, previousCode(directory, scene.name), atlases));
    }
    const first = project.scenes.find((scene) => scene.name === project.startScene) || project.scenes[0];
    const size = first ? { width: first.width, height: first.height } : { width: 1280, height: 720 };

    for (const file of listFiles(path.join(directory, 'assets'), ASSET_FILE)) {
        copyIfChanged(path.join(directory, 'assets', file), path.join(out, 'assets', file));
    }
    copyIfChanged(path.join(PUBLIC_DIR, 'vendor', 'phaser.min.js'), path.join(out, 'lib', 'phaser.min.js'));
    fs.writeFileSync(path.join(out, 'main.js'), compileMain(project, project.scenes, size));
    fs.writeFileSync(path.join(out, 'index.html'), compileIndex(project, project.scenes));
    fs.writeFileSync(path.join(out, 'README.txt'), [`${project.name} - exported by Phaser Scene Editor`, '', ...EXPORT_README].join('\n'));

    const keep = new Set(project.scenes.map((scene) => className(scene.name) + '.js'));
    for (const file of fs.readdirSync(path.join(out, 'scenes')).filter((name) => name.endsWith('.js') && !keep.has(name))) {
        fs.renameSync(path.join(out, 'scenes', file), path.join(out, 'scenes', file + '.removed'));
    }

    return { folder: out, scenes: project.scenes.map((scene) => 'scenes/' + className(scene.name) + '.js') };
}

function readBody(request) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let len = 0;
        request.on('data', (chunk) => {
            len += chunk.length;
            if (len > MAX_BODY) {
                reject(httpError(413, 'too large'));
                request.destroy();

                return;
            }
            chunks.push(chunk);
        });
        request.on('end', () => resolve(Buffer.concat(chunks)));
        request.on('error', reject);
    });
}

async function readJsonBody(request) {
    const text = (await readBody(request)).toString('utf8') || '{}';
    try {
        return JSON.parse(text);
    } catch (error) {
        throw httpError(400, 'invalid JSON');
    }
}

function sendJson(response, value, status = 200) {
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(value));
}

function sendFile(response, file) {
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
        throw httpError(404, 'not found');
    }
    response.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(response);
}

function openWithSystem(target) {
    const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
    execFile(opener, [target], () => {});
}

const GLOBAL_ROUTES = {
    'GET info': () => ({ version: APP_VERSION, phaser: PHASER_VERSION, projectsDir: PROJECTS_DIR, projects: listProjects().length }),
    'GET templates': () => listTemplates(),
    'GET projects': () => listProjects(),
    'POST projects': async ({ request }) => {
        const body = await readJsonBody(request);
        return { slug: createProject(body.name || 'Untitled', body) };
    },
};

async function updateProject({ request, ctx }) {
    const body = await readJsonBody(request);
    const project = readJson(ctx.projectFile);
    for (const key of ['name', 'startScene'].filter((item) => body[item] !== undefined)) {
        project[key] = body[key];
    }
    if (body.settings !== undefined) {
        project.settings = cleanSettings(body.settings);
    }
    if (Array.isArray(body.scenes)) {
        applySceneChanges(ctx.directory, project, body.scenes);
    }

    return projectResponse(ctx, saveProject(ctx.projectFile, project));
}

function projectResponse(ctx, project) {
    return { slug: ctx.slug, ...project, originals: originalScenes(ctx.directory) };
}

async function duplicateProject({ request, ctx }) {
    const project = readJson(ctx.projectFile);
    const body = await readJsonBody(request);
    const name = body.name || project.name + ' copy';
    const copySlug = uniqueSlug(name);
    const skip = ['lib', 'assets'].map((folder) => path.join(ctx.directory, 'export', folder));
    const wanted = (from) => !skip.some((folder) => from === folder || from.startsWith(folder + path.sep));
    fs.cpSync(ctx.directory, path.join(PROJECTS_DIR, copySlug), { recursive: true, filter: wanted });

    const copyFile = path.join(PROJECTS_DIR, copySlug, 'project.json');
    const copy = readJson(copyFile);
    copy.name = name;
    copy.created = new Date().toISOString();
    saveProject(copyFile, copy);

    return { slug: copySlug };
}

function copyScene(directory, project, from) {
    const source = project.scenes.find((scene) => scene.name === from);
    if(!source) {
        throw httpError(404, 'no such scene');
    }

    const name = sceneNameFor(project, from + 'Copy');
    const doc = readJson(sceneFile(directory, from), emptyScene());
    const [sceneTo, thumbTo, codeTo] = sceneFiles(directory, name);
    const meta = sceneMetaFrom(name, { ...source, key: undefined });
    writeScene(sceneTo, { ...doc, ...meta, key: undefined, name: undefined });

    const thumb = sceneFiles(directory, from)[1];
    if(fs.existsSync(thumb)) {
        fs.copyFileSync(thumb, thumbTo);
    }

    const previous = previousCode(directory, from);
    if(previous) {
        const withCopy = { ...project, scenes: [...project.scenes, meta] };
        fs.writeFileSync(codeTo, compileScene(withCopy, meta, doc, previous, atlasMap(directory)));
    }

    return meta;
}

async function addScene({ request, ctx }) {
    const body = await readJsonBody(request);
    const project = readJson(ctx.projectFile);
    if(body.copyOf) {
        const copy = copyScene(ctx.directory, project, String(body.copyOf));
        project.scenes.push(copy);
        saveProject(ctx.projectFile, project);

        return copy;
    }

    const template = sceneTemplate(body);
    const sceneName = body.name ? className(body.name) : sceneNameFor(project);
    if (project.scenes.some((scene) => scene.name === sceneName)) {
        throw httpError(409, 'a scene named ' + sceneName + ' already exists');
    }

    const owner = keyOwner(project.scenes, sceneName);
    if(owner) {
        throw httpError(409, owner.name + ' already uses the key ' + sceneName);
    }
    const meta = sceneMetaFrom(sceneName, template);
    project.scenes.push(meta);
    saveProject(ctx.projectFile, project);
    writeScene(sceneFile(ctx.directory, sceneName), emptyScene());

    return meta;
}

async function sceneCode({ request, ctx }) {
    const body = await readJsonBody(request);
    const project = readJson(ctx.projectFile);
    const scene = project.scenes.find((item) => item.name === body.scene);
    if (!scene) {
        throw httpError(404, 'no such scene');
    }
    const doc = body.doc || readJson(sceneFile(ctx.directory, scene.name), emptyScene());
    const previous = previousCode(ctx.directory, scene.name);

    return { file: 'scenes/' + className(scene.name) + '.js', code: compileScene(project, scene, doc, previous, atlasMap(ctx.directory)) };
}

async function uploadAsset({ request, url, ctx }) {
    const name = path.basename(url.searchParams.get('name') || '').replace(/[^\w.\- ]+/g, '_');
    if (!ASSET_FILE.test(name)) {
        throw httpError(400, 'only png, jpg, gif and webp images, and atlas .json files');
    }
    writeFile(path.join(ctx.directory, 'assets', name), await readBody(request));

    return { name, url: 'assets/' + name };
}

const EDITABLE = /\.(js|html|css|json|txt|md)$/i;
const NOT_CODE = new Set(['lib', 'assets']);

function walk(root, rel = '') {
    if(!fs.existsSync(path.join(root, rel))) {
        return [];
    }

    return fs.readdirSync(path.join(root, rel), { withFileTypes: true }).flatMap((entry) => {
        const file = rel ? rel + '/' + entry.name : entry.name;
        if(entry.isDirectory()) {
            return NOT_CODE.has(file) || entry.name.startsWith('.') ? [] : walk(root, file);
        }

        return [file];
    });
}

// files in folders first, like scenes/, then the ones at the top
function codeOrder(a, b) {
    const depth = b.split('/').length - a.split('/').length;

    return depth || a.localeCompare(b);
}

function codeFiles(directory) {
    const out = path.join(directory, 'export');
    const files = walk(out).filter((file) => EDITABLE.test(file)).sort(codeOrder);

    return files.map((file) => ({ path: file, modified: fs.statSync(path.join(out, file)).mtime.toISOString() }));
}

function fileStamps(folder) {
    return listFiles(folder, /^[^.]/).map((file) => [file, Math.round(fs.statSync(path.join(folder, file)).mtimeMs)]);
}

function watchProject({ ctx }) {
    const imported = [];
    const project = readProject(ctx.directory, imported);

    return {
        scenes: project.scenes,
        startScene: project.startScene,
        imported,
        originals: originalScenes(ctx.directory),
        assets: fileStamps(path.join(ctx.directory, 'assets')),
        code: codeFiles(ctx.directory),
    };
}

async function writeCodeFile({ request, parts, ctx }) {
    const rel = parts.slice(4).join('/');
    const file = inside(path.join(ctx.directory, 'export'), rel);
    if (!EDITABLE.test(rel) || !fs.existsSync(file)) {
        throw httpError(404, 'no editable file export/' + rel);
    }
    fs.writeFileSync(file, await readBody(request));

    return { saved: true, modified: fs.statSync(file).mtime.toISOString() };
}

async function reveal({ request, ctx }) {
    const body = await readJsonBody(request);
    const exportDir = path.join(ctx.directory, 'export');
    const folder = body.export && fs.existsSync(exportDir) ? exportDir : ctx.directory;
    openWithSystem(folder);

    return { folder };
}

const PROJECT_ROUTES = {
    'GET ': ({ ctx }) => projectResponse(ctx, readProject(ctx.directory)),
    'GET watch': watchProject,
    'PUT ': updateProject,
    'DELETE ': ({ ctx }) => {
        fs.mkdirSync(TRASH_DIR, { recursive: true });
        fs.renameSync(ctx.directory, path.join(TRASH_DIR, ctx.slug + '-' + Date.now()));

        return { deleted: true, recoverable: true };
    },
    'POST duplicate': duplicateProject,
    'POST scenes': addScene,
    'POST reimport/:name': reimportScene,
    'GET scenes/:name': ({ parts, ctx }) => readJson(sceneFile(ctx.directory, checkSceneName(parts[4])), emptyScene()),
    'PUT scenes/:name': async ({ request, parts, ctx }) => {
        const name = checkSceneName(parts[4]);
        const project = readJson(ctx.projectFile);
        const meta = project.scenes.find((scene) => scene.name === name) || {};
        // size and colour go in the file too, so a .scene copied into another project keeps them
        writeScene(sceneFile(ctx.directory, name), { ...(await readJsonBody(request)), width: meta.width, height: meta.height, background: meta.background, key: meta.key });
        saveProject(ctx.projectFile, project);

        return { saved: true };
    },
    'PUT thumbs/:name': async ({ request, parts, ctx }) => {
        writeFile(path.join(ctx.directory, 'thumbs', checkSceneName(parts[4]) + '.png'), await readBody(request));
        return { saved: true };
    },
    'GET assets': ({ ctx }) => looseImages(ctx.directory),
    'GET atlases': ({ ctx }) => listAtlases(path.join(ctx.directory, 'assets')),
    'POST assets': uploadAsset,
    'POST export': ({ ctx }) => exportProject(ctx.slug),
    'POST reveal': reveal,
    'POST code': sceneCode,
    'GET code': ({ ctx }) => codeFiles(ctx.directory),
    'PUT code/:name': writeCodeFile,
};

function routeKey(method, parts) {
    const action = parts[1] || '';
    return `${method} ${action}${parts.length > 2 ? '/:name' : ''}`;
}

async function handleApi(request, response, parts, url) {
    const args = { request, url, parts };
    const globalKey = `${request.method} ${parts.slice(1).join('/')}`;
    if (GLOBAL_ROUTES[globalKey]) {
        return sendJson(response, await GLOBAL_ROUTES[globalKey](args));
    }
    if (parts[1] !== 'projects') {
        throw httpError(404, 'unknown api call');
    }

    const slug = parts[2];
    const directory = projectDirectory(slug);
    args.ctx = { slug, directory, projectFile: path.join(directory, 'project.json') };
    const handler = PROJECT_ROUTES[routeKey(request.method, parts.slice(2))];
    if (!handler) {
        throw httpError(404, 'unknown api call');
    }

    return sendJson(response, await handler(args));
}

async function handle(request, response) {
    if(!fromEditor(request)) {
        throw httpError(403, 'only the editor can use this server');
    }

    const url = new URL(request.url, 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);

    if (parts[0] === 'api') {
        return handleApi(request, response, parts, url);
    }
    if (parts[0] === 'projects' && parts.length >= 2) {
        return sendFile(response, inside(projectDirectory(parts[1]), parts.slice(2).join('/') || 'export/index.html'));
    }
    if (url.pathname === '/' || url.pathname === '/index.html') {
        return sendFile(response, path.join(PUBLIC_DIR, 'index.html'));
    }

    return sendFile(response, inside(PUBLIC_DIR, parts.join('/')));
}

const server = http.createServer((request, response) => {
    handle(request, response).catch((error) => {
        if (response.headersSent) {
            response.end();
            return;
        }
        sendJson(response, { error: error.message }, error.status || 500);
    });
});

server.listen(options.port, '127.0.0.1', () => {
    const address = 'http://127.0.0.1:' + options.port + '/';
    console.log('Phaser Scene Editor running at ' + address);
    console.log('projects: ' + listProjects().length);
    if (options.open) {
        openWithSystem(address);
    }
});
