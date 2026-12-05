import { $, h, icon, api, store, plural, relativeTime, modal, confirmDialog, promptDialog, contextMenu, closeMenu } from './ui.js';
import { Viewport, isTyping, sameSelection, unionBounds } from './viewport.js';
import { editor, TYPE_NAMES, round, projectFileUrl } from './state.js';
import { renderOutline } from './outline.js';
import { inspector } from './inspector.js';
import { prefs, onPrefs, prefsSections, resetPrefs, setPref, formControls, THEMES } from './prefs.js';
import { SHORTCUTS, shortcutTable } from './shortcuts.js';
import { SCENE_SIZES, DEFAULT_SETTINGS, DEFAULT_BACKGROUND, className, emptyScene, keyOwner, SCENE_ACTIONS } from './shared.js';
import { frameCanvas, resetFrames } from './frames.js';
import { docs, highlight, openDoc, showScene, closeDoc, refreshDocs, flushWrites, DOC_ICONS } from './docs.js';

const HISTORY_LIMIT = 300;
const CLIPBOARD_KEY = 'pse:clipboard';

const projectUrl = () => '/api/projects/' + encodeURIComponent(editor.project.slug);

function normalizeDoc(doc) {
    const ret = { ...emptyScene(), ...doc };
    ret.settings = { gridSize: prefs().gridSize || 5, ...(doc.settings || {}) };

    return ret;
}

function newSceneState(doc) {
    return { doc, undo: [], redo: [], version: 0, savedVersion: 0, selection: null, camera: null };
}

function textureKey(object) {
    if(object.type !== 'image' || !object.asset) {
        return null;
    }

    return object.asset + '#' + (object.frame || '');
}

function sceneUrl(name) {
    return projectUrl() + '/scenes/' + encodeURIComponent(name);
}

function flagLabel(key, value) {
    if (key === 'locked') {
        return value ? 'Lock' : 'Unlock';
    }
    return value ? 'Show' : 'Hide';
}

Object.assign(editor, {
    async init() {
        const slug = new URLSearchParams(window.location.search).get('project');
        if (!slug) {
            window.location.href = '/';
            return;
        }
        this.showGrid = Boolean(prefs().gridOnStart);
        this.snap = Boolean(prefs().snapOnStart);
        this.viewport = new Viewport($('#viewport'), this);
        bindToolbar();
        bindMenus();
        applyEditorPrefs();
        onPrefs(applyEditorPrefs);
        bindKeyboard();
        bindBlocks();
        const project = await api.get('/api/projects/' + encodeURIComponent(slug));
        this.project = project;
        document.title = project.name + ' - Phaser Scene Editor';
        $('#project-name .project-name').textContent = project.name;
        await Promise.all(project.scenes.map(async (scene) => {
            this.scenes.set(scene.name, newSceneState(normalizeDoc(await api.get(sceneUrl(scene.name)))));
        }));
        await this.loadAssets();
        await this.loadCodeFiles();
        const asked = new URLSearchParams(window.location.search).get('scene');
        const last = asked || (prefs().reopenScene ? store.get('pse:scene:' + slug) : null);
        const first = project.scenes.find((scene) => scene.name === last) || project.scenes.find((scene) => scene.name === project.startScene) || project.scenes[0];
        renderTabs();
        if (first) {
            await this.openScene(first.name);
        }
        setInterval(() => renderOutline(false), 700);
        setInterval(() => inspector.refreshValues(), 250);
        this.disk = await api.get(projectUrl() + '/watch');
        setInterval(() => this.checkDisk(), 1500);
    },

    // anything here that changes the scene list bumps this, so a disk check that raced it gets ignored
    async projectCall(method, url, body) {
        this.projectEdits = (this.projectEdits || 0) + 1;
        try {
            return await api.send(method, url, body);
        } finally {
            this.projectEdits++;
        }
    },

    async checkDisk() {
        if(document.hidden || this.checkingDisk) {
            return;
        }

        this.checkingDisk = true;
        const edits = this.projectEdits;
        const disk = await api.get(projectUrl() + '/watch').catch(() => null);
        this.checkingDisk = false;
        if(!disk) {
            return;
        }

        const before = this.disk;
        this.disk = disk;
        if(JSON.stringify(disk.code) !== JSON.stringify(before.code)) {
            this.codeFiles = disk.code;
            refreshDocs();
        }

        if(JSON.stringify(disk.assets) !== JSON.stringify(before.assets)) {
            await this.assetsChangedOnDisk(before.assets, disk.assets);
        }

        if(edits === this.projectEdits) {
            await this.scenesChangedOnDisk(disk);
        }
    },

    // an imported Phaser Editor scene comes back with a new size, its doc needs reading again
    metaChangedOnDisk(scene) {
        const mine = this.sceneMeta(scene.name);
        if(!mine || this.isDirty(scene.name)) {
            return false;
        }

        return JSON.stringify(mine) !== JSON.stringify(scene);
    },

    async assetsChangedOnDisk(before, after) {
        const now = new Map(after);
        const touched = before.filter(([file, stamp]) => now.get(file) !== stamp).map(([file]) => 'assets/' + file);
        if(touched.length) {
            this.forgetReplaced(touched);
        }

        await this.loadAssets();
        this.viewport.syncObjects(this.doc);
    },

    async scenesChangedOnDisk(disk) {
        const names = disk.scenes.map((scene) => scene.name);
        const added = names.filter((name) => !this.scenes.has(name));
        const removed = [...this.scenes.keys()].filter((name) => !names.includes(name));
        this.project.originals = disk.originals;
        const fresh = disk.imported.filter((name) => this.scenes.has(name) && !this.isDirty(name));
        const reloaded = [...new Set([...fresh, ...disk.scenes.filter((scene) => this.metaChangedOnDisk(scene)).map((scene) => scene.name)])];
        const blocked = disk.imported.filter((name) => this.scenes.has(name) && this.isDirty(name));
        if(blocked.length) {
            this.setStatus(`${blocked.join(', ')} has unsaved changes, use Reimport from Phaser Editor to load the new file`, 'error');
        }

        if(!added.length && !removed.length && !reloaded.length && disk.startScene === this.project.startScene) {
            return;
        }

        await Promise.all([...added, ...reloaded].map(async (name) => {
            this.scenes.set(name, newSceneState(normalizeDoc(await api.get(sceneUrl(name)))));
        }));
        for(const name of removed) {
            this.scenes.delete(name);
        }

        this.project.scenes = disk.scenes;
        this.project.startScene = disk.startScene;
        if(removed.includes(this.active)) {
            await this.openScene(names[0]);
        }

        if(reloaded.includes(this.active)) {
            await this.openScene(this.active);
        }

        renderTabs();
        const list = (items) => items.join(', ');
        const notes = [added.length ? 'Found ' + list(added) : '', removed.length ? list(removed) + ' deleted on disk' : ''];
        this.setStatus(notes.filter(Boolean).join(' · '));
    },

    sceneMeta(name) {
        return this.project.scenes.find((scene) => scene.name === name);
    },

    restoreCamera(saved) {
        if (!saved) {
            this.viewport.fit();
            return;
        }
        const camera = this.viewport.camera;
        camera.setZoom(saved.zoom);
        camera.scrollX = saved.scrollX;
        camera.scrollY = saved.scrollY;
        this.viewport.afterCameraChange();
    },

    async openScene(name) {
        const meta = this.sceneMeta(name);
        if (!meta) {
            return;
        }
        const previous = this.active && this.scenes.get(this.active);
        if (previous && this.viewport.camera) {
            previous.selection = this.selection;
            previous.camera = { zoom: this.viewport.camera.zoom, scrollX: this.viewport.camera.scrollX, scrollY: this.viewport.camera.scrollY };
        }
        const state = this.scenes.get(name);
        $('#empty-state').textContent = 'Loading ' + name + '…';
        $('#empty-state').hidden = false;
        this.active = name;
        this.doc = state.doc;
        this.area = { width: meta.width, height: meta.height, background: meta.background };
        this.selection = state.selection;
        store.set('pse:scene:' + this.project.slug, name);
        await this.viewport.loadScene(this.area, state.doc);
        this.restoreCamera(state.camera);
        $('#empty-state').hidden = true;
        $('#status-size').textContent = `${meta.width}×${meta.height}`;
        renderTabs();
        this.refresh();
    },

    activeState() {
        return this.scenes.get(this.active);
    },

    sizeOption(choice, size, pick) {
        const [w, hgt, label] = size;
        const box = `display: block; width: ${Math.round(56 * Math.min(1, w / hgt))}px; height: ${Math.round(56 * Math.min(1, hgt / w))}px; border: 1.5px solid var(--muted); border-radius: 2px`;

        return h('button', { class: 'size-option' + (choice.width === w && choice.height === hgt ? ' selected' : ''), onclick: pick },
            h('div', { class: 'thumb' }, h('span', { style: box })),
            h('div', { class: 'label' }, `${w} × ${hgt}`, h('span', {}, label)));
    },

    async createScene(body) {
        const scene = await this.projectCall('POST', projectUrl() + '/scenes', body);
        this.project.scenes.push(scene);
        this.scenes.set(scene.name, newSceneState(normalizeDoc(await api.get(sceneUrl(scene.name)))));
        await this.openScene(scene.name);
    },

    hasOriginal(name) {
        return (this.project.originals || []).includes(name);
    },

    async reimportScene(name) {
        const question = `Reimport ${name} from its Phaser Editor original? Changes made here since the import are replaced, Undo brings them back.`;
        if(!(await confirmDialog('Reimport scene', question, 'Reimport'))) {
            return;
        }

        const fresh = await api.send('POST', projectUrl() + '/reimport/' + encodeURIComponent(name));
        if(this.active !== name) {
            await this.openScene(name);
        }

        this.change('Reimport ' + name, (doc) => {
            Object.assign(doc, { objects: fresh.objects, interactions: fresh.interactions, lists: fresh.lists, nextId: fresh.nextId });
        });
        this.select(null);
        this.setStatus(name + ' reimported from Phaser Editor', 'ok');
    },

    async duplicateScene(name) {
        await this.saveAll(true);
        await this.createScene({ copyOf: name });
        renderTabs();
        this.setStatus('Duplicated ' + name + ' as ' + this.active, 'ok');
    },

    addScene() {
        const current = this.sceneMeta(this.active) || {};
        let choice = { width: current.width || 1280, height: current.height || 720 };
        const name = h('input', { class: 'text-input', placeholder: 'Level2', spellcheck: 'false' });
        const width = h('input', { class: 'text-input', value: String(choice.width || 1280), inputmode: 'numeric' });
        const height = h('input', { class: 'text-input', value: String(choice.height || 720), inputmode: 'numeric' });
        const background = h('input', { class: 'text-input', type: 'color', value: current.background || DEFAULT_BACKGROUND });
        const picker = h('div', { class: 'size-picker' });
        const draw = () => picker.replaceChildren(
            ...SCENE_SIZES.map((size) => this.sizeOption(choice, size, () => {
                choice = { width: size[0], height: size[1] };
                width.value = size[0];
                height.value = size[1];
                draw();
            })));
        draw();
        for (const input of [width, height]) {
            input.addEventListener('input', () => {
                choice = { width: Number(width.value), height: Number(height.value) };
                draw();
            });
        }
        const custom = h('div', { class: 'form-row three' },
            h('label', { class: 'field-label' }, 'Width', width), h('label', { class: 'field-label' }, 'Height', height), h('label', { class: 'field-label' }, 'Background', background));
        const create = async (close) => {
            const size = { width: Number(width.value), height: Number(height.value), background: background.value };
            try {
                await this.createScene({ ...size, name: name.value.trim() || undefined });
                close();
            } catch (error) {
                this.setStatus(error.message, 'error');
            }
        };
        modal({
            title: 'New scene', width: 640,
            body: [h('label', { class: 'field-label' }, 'Scene name (becomes the class name)', name),
                h('div', { class: 'field-label', style: 'margin-top: 16px' }, 'Size', picker), custom],
            actions: [{ label: 'Cancel', run: (close) => close() }, { label: 'Create scene', primary: true, run: create }],
        });
    },

    async setSceneProps(values) {
        const meta = this.sceneMeta(this.active);
        if (!meta) {
            return;
        }
        const scenes = this.project.scenes.map((scene) => (scene.name === meta.name ? { ...scene, ...values } : scene));
        Object.assign(this.project, await this.projectCall('PUT', projectUrl(), { scenes }));
        const updated = this.sceneMeta(this.active);
        Object.assign(this.area, { width: updated.width, height: updated.height, background: updated.background });
        this.viewport.drawArea();
        $('#status-size').textContent = `${updated.width}×${updated.height}`;
        inspector.render();
    },

    async setSceneKey(value) {
        const meta = this.sceneMeta(this.active);
        const key = String(value).trim();
        const wanted = key || className(meta.name);
        const clash = keyOwner(this.project.scenes, wanted, meta.name);
        if(clash) {
            this.setStatus(`${clash.name} already uses the key ${wanted}`, 'error');
            inspector.render();
            return;
        }

        await this.setSceneProps({ key: key || undefined });
    },

    async renameScene(name) {
        const answer = await promptDialog('Rename scene', 'Scene name (class name)', name, 'Rename');
        if (answer) {
            await this.applySceneName(name, answer);
        }
    },

    async applySceneName(name, wanted) {
        const next = className(wanted || '');
        if (!String(wanted || '').trim() || next === name) {
            return false;
        }
        if (this.sceneMeta(next)) {
            this.setStatus('A scene named ' + next + ' already exists', 'error');
            return false;
        }

        const owner = !this.sceneMeta(name).key && keyOwner(this.project.scenes, next, name);
        if(owner) {
            this.setStatus(`${owner.name} already uses the key ${next}`, 'error');
            return false;
        }
        await this.saveAll(true);
        const scenes = this.project.scenes.map((scene) => (scene.name === name ? { ...scene, name: next, previousName: name } : scene));
        const project = await this.projectCall('PUT', projectUrl(), { scenes, startScene: this.project.startScene === name ? next : this.project.startScene });
        Object.assign(this.project, project);
        const state = this.scenes.get(name);
        this.scenes.delete(name);
        this.scenes.set(next, state);
        if (this.active === name) {
            this.active = next;
        }
        await this.retargetSceneRules(name, next);
        renderTabs();
        this.refresh();

        return true;
    },

    async retargetSceneRules(from, to) {
        for (const [sceneName, other] of this.scenes) {
            const rules = other.doc.interactions.filter((rule) => SCENE_ACTIONS[rule.action] && rule.value === from);
            if (!rules.length) {
                continue;
            }
            rules.forEach((rule) => {
                rule.value = to;
            });
            other.version++;
            await api.send('PUT', sceneUrl(sceneName), other.doc);
            other.savedVersion = other.version;
        }
    },

    async deleteScene(name) {
        if (this.project.scenes.length === 1) {
            return this.setStatus('A project needs at least one scene', 'error');
        }
        if (!(await confirmDialog('Delete scene', `Delete the scene "${name}"? Its file is kept on disk as ${name}.scene.deleted.`))) {
            return;
        }
        const scenes = this.project.scenes.filter((scene) => scene.name !== name);
        const startScene = this.project.startScene === name ? scenes[0].name : this.project.startScene;
        Object.assign(this.project, await this.projectCall('PUT', projectUrl(), { scenes, startScene }));
        this.scenes.delete(name);
        if (this.active === name) {
            await this.openScene(this.project.scenes[0].name);
        }
        renderTabs();
    },

    async setStartScene(name) {
        Object.assign(this.project, await this.projectCall('PUT', projectUrl(), { startScene: name }));
        renderTabs();
        inspector.render();
        this.setStatus(name + ' is now the first scene the game starts with', 'ok');
    },

    async setProjectSettings(values) {
        const settings = { ...(this.project.settings || {}), ...values };
        Object.assign(this.project, await this.projectCall('PUT', projectUrl(), { settings }));
        inspector.render();
        this.setStatus('Project settings saved - they apply when you play or export', 'ok');
    },

    async renameProject() {
        const name = await promptDialog('Rename project', 'Project name', this.project.name, 'Rename');
        if (!name) {
            return;
        }
        Object.assign(this.project, await this.projectCall('PUT', projectUrl(), { name }));
        $('#project-name .project-name').textContent = this.project.name;
        document.title = this.project.name + ' - Phaser Scene Editor';
    },

    snapshot() {
        return JSON.stringify(this.doc);
    },

    change(label, mutate, options = {}) {
        const before = this.snapshot();
        mutate(this.doc);
        this.endChange(before, label, options);
    },

    endChange(before, label, options = {}) {
        if (before === this.snapshot()) {
            return;
        }
        const state = this.activeState();
        state.undo.push({ data: before, label });
        if (state.undo.length > HISTORY_LIMIT) {
            state.undo.shift();
        }
        state.redo = [];
        state.version++;
        this.afterChange();
    },

    afterChange() {
        this.viewport.syncObjects(this.doc);
        this.cleanSelection();
        this.refresh();
    },

    undo() {
        this.travel('undo', 'redo', 'Undo');
    },
    redo() {
        this.travel('redo', 'undo', 'Redo');
    },

    travel(fromKey, toKey, word) {
        const state = this.activeState();
        const step = state[fromKey].pop();
        if (!step) {
            return;
        }
        state[toKey].push({ data: this.snapshot(), label: step.label });
        state.doc = this.doc = normalizeDoc(JSON.parse(step.data));
        state.version++;
        this.afterChange();
        this.setStatus(word + ': ' + step.label);
    },

    isDirty(name = this.active) {
        const state = this.scenes.get(name);
        return Boolean(state) && state.version !== state.savedVersion;
    },

    anyDirty() {
        return [...this.scenes.keys()].some((name) => this.isDirty(name));
    },

    setObjectsValuesLive(values) {
        for (const [id, changes] of values) {
            const object = this.objectById(id);
            if (object) {
                Object.assign(object, changes);
            }
        }
        this.viewport.syncObjects(this.doc);
        this.liveRefresh();
    },

    liveRefresh() {
        this.activeState().version++;
        inspector.refreshValues();
        updateSaveState();
    },

    objectById(id) {
        return this.doc ? this.doc.objects.find((object) => object.id === id) || null : null;
    },

    selectedIds() {
        const selection = this.selection;
        if (!selection) {
            return [];
        }
        if (selection.kind === 'object') {
            return [selection.id];
        }
        if (selection.kind === 'objects') {
            return selection.ids.slice();
        }

        return [];
    },

    selectedObjects() {
        return this.selectedIds().map((id) => this.objectById(id)).filter(Boolean);
    },

    selectedObject() {
        return this.selection && this.selection.kind === 'object' ? this.objectById(this.selection.id) : null;
    },

    takenNames(except) {
        const items = [...this.doc.objects, ...this.doc.lists].filter((item) => item !== except);

        return new Set(items.map((item) => item.name));
    },

    uniqueName(base, taken = this.takenNames()) {
        const clean = String(base).replace(/[^\w$]/g, '_').replace(/^(\d)/, '_$1') || 'object';
        if (!taken.has(clean)) {
            return clean;
        }
        const stem = clean.replace(/\d+$/, '');
        let idx = 2;
        while (taken.has(stem + idx)) {
            idx++;
        }

        return stem + idx;
    },

    renameObject(object, name) {
        const value = name.trim();
        if (!value || value === object.name) {
            return false;
        }
        this.change('Rename', () => {
            object.name = this.uniqueName(value, this.takenNames(object));
        });

        return true;
    },

    defaults(type) {
        const base = { scaleX: 1, scaleY: 1, angle: 0, alpha: 1, visible: true, scope: 'local' };
        if (type === 'zone') {
            return { ...base, width: 80, height: 60 };
        }
        if (type === 'rectangle') {
            return { ...base, width: 80, height: 60, fill: '#5f97cf', fillAlpha: 1, stroke: '#ffffff', strokeWidth: 0 };
        }
        if (type === 'ellipse') {
            return { ...base, width: 70, height: 70, fill: '#cf86b8', fillAlpha: 1, stroke: '#ffffff', strokeWidth: 0 };
        }
        if (type === 'text') {
            return { ...base, text: 'Text', font: 'Arial', fontSize: 20, color: '#ffffff', stroke: '#000000', strokeThickness: 3, align: 'center', originX: 0.5, originY: 0.5 };
        }
        if (type === 'image') {
            return { ...base, originX: 0.5, originY: 0.5, flipX: false, flipY: false, tint: '#ffffff' };
        }

        return base;
    },

    createObject(type, x, y, extra = {}) {
        const id = 'o' + this.doc.nextId;
        const names = { image: 'image', zone: 'zone', point: 'spawn', text: 'label', rectangle: 'rectangle', ellipse: 'ellipse' };
        const object = { id, type, name: this.uniqueName(names[type]), x, y, ...this.defaults(type), ...extra };
        this.change('Add ' + TYPE_NAMES[type].toLowerCase(), (doc) => {
            doc.nextId++;
            doc.objects.push(object);
        });
        this.expanded.add('#objects');
        this.select({ kind: 'object', id });
        this.setTool('select');
        if (type === 'text') {
            requestAnimationFrame(() => this.viewport.editText(this.objectById(id)));
        }

        return object;
    },

    addImage(asset, x, y, frame) {
        const name = (frame || asset).replace(/^assets\//, '').replace(/\.\w+$/, '').split('/').pop();
        this.createObject('image', Math.round(x), Math.round(y), { asset, ...(frame ? { frame } : {}), name: this.uniqueName(name || 'image') });
    },

    async loadAssets() {
        [this.assets, this.atlases] = await Promise.all([api.get(projectUrl() + '/assets'), api.get(projectUrl() + '/atlases')]);
        resetFrames();
        renderBlocks();
        refreshDocs();
    },

    forgetReplaced(urls) {
        const atlases = this.atlases.filter((atlas) => urls.includes(atlas.url) || atlas.images.some((image) => urls.includes(image)));
        for (const url of [...urls, ...atlases.map((atlas) => atlas.url)]) {
            this.viewport.forgetTexture(url);
        }
        this.viewport.syncObjects(this.doc);
    },

    atlasByUrl(url) {
        return this.atlases.find((atlas) => atlas.url === url) || null;
    },

    deleteSelection() {
        const objects = this.selectedObjects();
        if (!objects.length) {
            return;
        }
        const ids = new Set(objects.map((object) => object.id));
        this.change(objects.length === 1 ? 'Delete ' + objects[0].name : `Delete ${objects.length} objects`, (doc) => {
            doc.objects = doc.objects.filter((item) => !ids.has(item.id));
            for(const list of doc.lists) {
                list.objects = list.objects.filter((id) => !ids.has(id));
            }

            doc.interactions = doc.interactions.filter((rule) =>
                !(rule.source.kind === 'object' && ids.has(rule.source.ref)) &&
                !(rule.target && rule.target.kind === 'object' && ids.has(rule.target.ref)));
        });
        this.select(null);
    },

    insertCopies(objects, label, offset = prefs().pasteOffset ?? 10) {
        if (!objects.length) {
            return;
        }
        const taken = this.takenNames();
        const ids = [];
        this.change(label, (doc) => {
            for (const source of objects) {
                const copy = JSON.parse(JSON.stringify(source));
                copy.id = 'o' + doc.nextId++;
                copy.name = this.uniqueName(source.name, taken);
                taken.add(copy.name);
                copy.x = round(copy.x + offset);
                copy.y = round(copy.y + offset);
                doc.objects.push(copy);
                ids.push(copy.id);
            }
        });
        this.selectObjects(ids);
    },

    duplicateSelection() {
        this.insertCopies(this.selectedObjects(), 'Duplicate');
    },

    copySelection() {
        const objects = this.selectedObjects();
        if (!objects.length) {
            return;
        }
        store.set(CLIPBOARD_KEY, { project: this.project.slug, objects });
        this.clipboard = objects.map((object) => ({ ...object }));
        this.setStatus('Copied ' + plural(objects.length, 'object'));
    },

    cutSelection() {
        this.copySelection();
        this.deleteSelection();
    },

    paste(at) {
        const stored = store.get(CLIPBOARD_KEY);
        const objects = stored && stored.project === this.project.slug ? stored.objects : this.clipboard;
        if (!objects || !objects.length) {
            return;
        }
        if (!at) {
            this.insertCopies(objects, 'Paste');
            return;
        }
        const centerX = objects.reduce((sum, object) => sum + object.x, 0) / objects.length;
        const centerY = objects.reduce((sum, object) => sum + object.y, 0) / objects.length;
        const moved = objects.map((object) => ({ ...object, x: round(object.x - centerX + at.x), y: round(object.y - centerY + at.y) }));
        this.insertCopies(moved, 'Paste', 0);
    },

    reorderSelection(where) {
        const ids = new Set(this.selectedIds());
        if (!ids.size) {
            return;
        }
        const labels = { forward: 'Bring forward', backward: 'Send backward', front: 'Bring to front', back: 'Send to back' };
        this.change(labels[where], (doc) => {
            const list = doc.objects;
            if (where === 'front' || where === 'back') {
                const picked = list.filter((object) => ids.has(object.id));
                const rest = list.filter((object) => !ids.has(object.id));
                doc.objects = where === 'front' ? rest.concat(picked) : picked.concat(rest);

                return;
            }
            const step = where === 'forward' ? 1 : -1;
            const order = step > 0 ? [...list.keys()].reverse() : [...list.keys()];
            for (const idx of order) {
                const target = idx + step;
                const canSwap = ids.has(list[idx].id) && target >= 0 && target < list.length && !ids.has(list[target].id);
                if (canSwap) {
                    [list[idx], list[target]] = [list[target], list[idx]];
                }
            }
        });
    },

    moveObject(id, beforeId) {
        this.change('Reorder', (doc) => {
            const index = doc.objects.findIndex((object) => object.id === id);
            const [object] = doc.objects.splice(index, 1);
            const target = beforeId ? doc.objects.findIndex((item) => item.id === beforeId) : doc.objects.length;
            doc.objects.splice(target < 0 ? doc.objects.length : target, 0, object);
        });
    },

    toggleObjectFlag(id, key) {
        const object = this.objectById(id);
        if (!object) {
            return;
        }
        const value = key === 'visible' ? object.visible === false : !object[key];
        this.change(flagLabel(key, value) + ' ' + object.name, () => {
            object[key] = value;
        });
    },

    setFlagOnSelection(key, value) {
        const objects = this.selectedObjects();
        if (!objects.length) {
            return;
        }
        this.change(flagLabel(key, value), () => {
            for (const object of objects) {
                object[key] = value;
            }
        });
    },

    nudgeSelection(dx, dy) {
        const objects = this.selectedObjects().filter((object) => !object.locked);
        if (!objects.length) {
            return;
        }
        this.change('Move', () => {
            for (const object of objects) {
                object.x = round(object.x + dx);
                object.y = round(object.y + dy);
            }
        });
    },

    align(mode) {
        const objects = this.selectedObjects();
        if(!objects.length) {
            return;
        }

        const boxes = objects.map((object) => ({ object, box: this.viewport.worldBounds({ kind: 'object', id: object.id }) })).filter((item) => item.box);
        // a single object lines up with the scene edges instead
        const all = objects.length === 1 ? { minX: 0, minY: 0, maxX: this.area.width, maxY: this.area.height } : unionBounds(boxes.map((item) => item.box));
        const shifts = {
            left: (box) => [all.minX - box.minX, 0],
            right: (box) => [all.maxX - box.maxX, 0],
            center: (box) => [(all.minX + all.maxX) / 2 - (box.minX + box.maxX) / 2, 0],
            top: (box) => [0, all.minY - box.minY],
            bottom: (box) => [0, all.maxY - box.maxY],
            middle: (box) => [0, (all.minY + all.maxY) / 2 - (box.minY + box.maxY) / 2],
        };
        this.change('Align ' + mode, () => {
            for (const { object, box } of boxes.filter((item) => !item.object.locked)) {
                const [dx, dy] = shifts[mode](box);
                object.x = round(object.x + dx);
                object.y = round(object.y + dy);
            }
        });
    },

    setOriginKeepPlace(ox, oy) {
        const moves = this.selectedObjects().filter((object) => object.type === 'image' || object.type === 'text')
            .map((object) => ({ object, view: this.viewport.views.get(object.id) })).filter((item) => item.view && !item.view.pending);
        if(!moves.length) {
            return;
        }

        this.change('Set origin', () => {
            for(const { object, view } of moves) {
                const dx = (ox - (object.originX ?? 0.5)) * view.width * (object.scaleX ?? 1);
                const dy = (oy - (object.originY ?? 0.5)) * view.height * (object.scaleY ?? 1);
                const rad = (object.angle || 0) * Math.PI / 180;
                object.x = round(object.x + dx * Math.cos(rad) - dy * Math.sin(rad));
                object.y = round(object.y + dx * Math.sin(rad) + dy * Math.cos(rad));
                Object.assign(object, { originX: ox, originY: oy });
            }
        });
    },

    distribute(axis) {
        const boxes = this.selectedObjects().filter((object) => !object.locked)
            .map((object) => ({ object, box: this.viewport.worldBounds({ kind: 'object', id: object.id }) })).filter((item) => item.box);
        if(boxes.length < 3) {
            return;
        }

        const [min, max] = axis === 'x' ? ['minX', 'maxX'] : ['minY', 'maxY'];
        boxes.sort((a, b) => (a.box[min] + a.box[max]) - (b.box[min] + b.box[max]));
        const sizes = boxes.reduce((sum, item) => sum + item.box[max] - item.box[min], 0);
        const gap = (boxes[boxes.length - 1].box[max] - boxes[0].box[min] - sizes) / (boxes.length - 1);
        let pos = boxes[0].box[min];
        this.change(axis === 'x' ? 'Distribute horizontally' : 'Distribute vertically', () => {
            for(const { object, box } of boxes) {
                object[axis] = round(object[axis] + pos - box[min]);
                pos += box[max] - box[min] + gap;
            }
        });
    },

    setSetting(key, value, label) {
        this.change(label || 'Scene setting', (doc) => {
            doc.settings[key] = value;
        });
    },

    listById(id) {
        return this.doc.lists.find((list) => list.id === id) || null;
    },

    async newList(ids) {
        const answer = await promptDialog('New list', 'List name (becomes this.name in code)', this.uniqueName('list'), 'Create');
        if(!answer) {
            return;
        }

        this.change('New list', (doc) => {
            doc.lists.push({ id: 'l' + doc.nextId++, name: this.uniqueName(answer), objects: ids.slice() });
        });
    },

    setListMembers(listId, ids, add) {
        const list = this.listById(listId);
        if(!list) {
            return;
        }

        this.change(add ? 'Add to ' + list.name : 'Remove from ' + list.name, () => {
            const rest = list.objects.filter((id) => !ids.includes(id));
            list.objects = add ? [...rest, ...ids] : rest;
        });
    },

    renameList(listId, name) {
        const list = this.listById(listId);
        const value = String(name).trim();
        if(!list || !value || value === list.name) {
            return false;
        }

        this.change('Rename list', () => {
            list.name = this.uniqueName(value, this.takenNames(list));
        });

        return true;
    },

    setListScope(listId, scope) {
        const list = this.listById(listId);
        if(!list) {
            return;
        }

        this.change('List scope', () => {
            list.scope = scope;
        });
    },

    deleteList(listId) {
        const list = this.listById(listId);
        if(!list) {
            return;
        }

        this.change('Delete list ' + list.name, (doc) => {
            doc.lists = doc.lists.filter((item) => item.id !== listId);
        });
    },

    selectList(listId) {
        const list = this.listById(listId);
        if(list) {
            this.selectObjects(list.objects.filter((id) => this.objectById(id)));
        }
    },

    select(selection) {
        if (sameSelection(selection, this.selection) && (selection || !this.selection)) {
            return;
        }
        this.selection = selection;
        renderOutline(true);
        inspector.render();
        updateStatusSelection();
    },

    selectObjects(ids, additive = false) {
        const all = additive ? [...new Set([...this.selectedIds(), ...ids])] : ids;
        if (!all.length) {
            this.select(additive ? this.selection : null);
            return;
        }
        this.select(all.length === 1 ? { kind: 'object', id: all[0] } : { kind: 'objects', ids: all });
    },

    toggleObjectSelection(id) {
        const ids = this.selectedIds();
        this.selectObjects(ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]);
    },

    selectWhere(test) {
        this.selectObjects(this.doc.objects.filter((object) => !object.locked && test(object)).map((object) => object.id));
    },

    selectAll() {
        this.selectWhere(() => true);
    },

    selectSameTexture() {
        const keys = new Set(this.selectedObjects().map(textureKey).filter(Boolean));
        if(!keys.size) {
            return;
        }

        this.selectWhere((object) => keys.has(textureKey(object)));
        this.setStatus('Selected ' + plural(this.selectedIds().length, 'object') + ' with the same texture');
    },

    cleanSelection() {
        const ids = this.selectedIds().filter((id) => this.objectById(id));
        if (this.selection && ids.length !== this.selectedIds().length) {
            this.selectObjects(ids);
        }
    },

    setTool(tool) {
        this.tool = tool;
        for (const button of document.querySelectorAll('#tools button')) {
            button.classList.toggle('active', button.dataset.tool === tool);
        }
        const cursors = { select: '', translate: '', pan: 'grab' };
        this.viewport.element.style.cursor = cursors[tool] ?? 'crosshair';
    },

    async saveAll(silent = false) {
        const dirty = [...this.scenes].filter(([name]) => this.isDirty(name));
        try {
            await flushWrites();
            for (const [name, state] of dirty) {
                const version = state.version;
                await api.send('PUT', sceneUrl(name), state.doc);
                state.savedVersion = version;
            }
            const thumb = prefs().thumbnails ? await this.viewport.captureThumbnail(480) : null;
            if (thumb) {
                await api.upload(projectUrl() + '/thumbs/' + encodeURIComponent(this.active), thumb).catch(() => {});
            }
            const built = await api.send('POST', projectUrl() + '/export');
            await this.loadCodeFiles();
            renderTabs();
            updateSaveState();
            if (!silent) {
                this.setStatus(`Saved · ${built.scenes.join(', ')} updated`, 'ok');
            }

            return built;
        } catch (error) {
            this.setStatus('Save failed: ' + error.message, 'error');
            return null;
        }
    },

    async exportGame(silent = false) {
        const result = await this.saveAll(true);
        if (result && !silent) {
            this.setStatus('Exported a Phaser 3 game to ' + result.folder, 'ok');
        }

        return result;
    },

    async play() {
        const tab = window.open('about:blank', '_blank');
        const result = await this.exportGame(true);
        const url = `/projects/${encodeURIComponent(this.project.slug)}/export/index.html?scene=${encodeURIComponent(className(this.active))}`;
        if (!result) {
            tab?.close();
            return;
        }
        if (tab) {
            tab.location.href = url;
            return;
        }
        window.open(url, '_blank');
    },

    showCode(title, code, note) {
        const pre = h('pre', { class: 'code-view', html: highlight(code) });
        modal({
            title, width: 860,
            body: [note ? h('p', { class: 'note', style: 'margin: 0 0 10px' }, note) : null, pre],
            actions: [
                { label: 'Show folder', run: () => api.send('POST', projectUrl() + '/reveal', { export: true }).then((result) => this.setStatus('Opened ' + result.folder)) },
                { label: 'Copy', run: () => navigator.clipboard.writeText(code).then(() => this.setStatus('Copied the code', 'ok')) },
                { label: 'Close', primary: true, run: (close) => close() },
            ],
        });
    },

    async viewCode() {
        try {
            const result = await api.send('POST', projectUrl() + '/code', { scene: this.active, doc: this.doc });
            this.showCode(result.file + ' - with unsaved changes', result.code, 'What this scene compiles to right now. Saving writes it to export/' + result.file + '; your code between START-USER-CODE and END-USER-CODE is kept.');
        } catch (error) {
            this.setStatus('Could not compile: ' + error.message, 'error');
        }
    },

    async loadCodeFiles() {
        this.codeFiles = await api.get(projectUrl() + '/code').catch(() => []);
        refreshDocs();
    },

    async uploadFiles(files, dropPoint) {
        let last = null;
        const replaced = [];
        for (const file of files) {
            if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type) && !/\.json$/i.test(file.name)) {
                this.setStatus(file.name + ' is not an image (png, jpg, gif, webp) or an atlas .json', 'error');
                continue;
            }
            try {
                last = await api.request('POST', projectUrl() + '/assets?name=' + encodeURIComponent(file.name), file);
                replaced.push(last.url);
            } catch (error) {
                this.setStatus('Upload failed: ' + error.message, 'error');
            }
        }
        await this.loadAssets();
        this.forgetReplaced(replaced);
        if (last && dropPoint && !/\.json$/i.test(last.url)) {
            this.addImage(last.url, dropPoint.x, dropPoint.y);
            return;
        }
        if (last) {
            this.setStatus('Added - drag a block into the scene to place it', 'ok');
        }
    },

    refresh() {
        renderOutline(true);
        inspector.render();
        updateSaveState();
        updateStatusSelection();
    },

    onPointer(point) {
        if (!prefs().showStatusPointer) {
            return;
        }
        $('#status-pointer').textContent = `x ${Math.round(point.x)}  y ${Math.round(point.y)}`;
    },

    onZoom(zoom) {
        $('#zoom-label').textContent = Math.round(zoom * 100) + '%';
    },

    setStatus(message, kind = '') {
        const element = $('#status-message');
        element.textContent = message;
        element.className = kind;
        clearTimeout(this.statusTimer);
        this.statusTimer = setTimeout(() => {
            element.textContent = '';
        }, 6000);
    },

    objectMenuItems() {
        const objects = this.selectedObjects();
        const locked = objects.length && objects.every((object) => object.locked);
        const hidden = objects.length && objects.every((object) => object.visible === false);

        return [
            { label: 'Cut', shortcut: 'Ctrl+X', run: () => this.cutSelection() },
            { label: 'Copy', shortcut: 'Ctrl+C', run: () => this.copySelection() },
            { label: 'Duplicate', shortcut: 'Ctrl+D', run: () => this.duplicateSelection() },
            { label: 'Select same texture', disabled: !objects.some(textureKey), run: () => this.selectSameTexture() },
            '-',
            { label: 'Bring to front', shortcut: 'Shift+]', run: () => this.reorderSelection('front') },
            { label: 'Bring forward', shortcut: ']', run: () => this.reorderSelection('forward') },
            { label: 'Send backward', shortcut: '[', run: () => this.reorderSelection('backward') },
            { label: 'Send to back', shortcut: 'Shift+[', run: () => this.reorderSelection('back') },
            '-',
            { label: locked ? 'Unlock' : 'Lock', run: () => this.setFlagOnSelection('locked', !locked) },
            { label: hidden ? 'Show' : 'Hide', run: () => this.setFlagOnSelection('visible', hidden) },
            '-',
            { label: 'Delete', shortcut: 'Del', danger: true, run: () => this.deleteSelection() },
        ];
    },

    showViewportMenu(x, y, world) {
        contextMenu(x, y, this.viewportMenuItems(world));
    },

    viewportMenuItems(world) {
        if (this.selection) {
            return this.objectMenuItems();
        }
        const addHere = (type, label) => ({ label: `Add ${label} here`, run: () => this.createObject(type, round(world.x), round(world.y)) });

        return [
            { label: 'Paste here', shortcut: 'Ctrl+V', run: () => this.paste(world) },
            '-',
            addHere('text', 'text'),
            addHere('rectangle', 'rectangle'),
            addHere('zone', 'zone'),
            addHere('point', 'spawn point'),
            '-',
            { label: 'Fit scene', shortcut: 'F', run: () => this.viewport.fit() },
        ];
    },
});

function sceneMenu(scene) {
    return [
        { label: 'Open', run: () => editor.openScene(scene.name) },
        { label: 'Rename…', run: () => editor.renameScene(scene.name) },
        { label: 'Duplicate', run: () => editor.duplicateScene(scene.name) },
        { label: 'Reimport from Phaser Editor…', disabled: !editor.hasOriginal(scene.name), run: () => editor.reimportScene(scene.name) },
        { label: 'Start the game here', disabled: editor.project.startScene === scene.name, run: () => editor.setStartScene(scene.name) },
        '-',
        { label: 'Delete…', danger: true, disabled: editor.project.scenes.length === 1, run: () => editor.deleteScene(scene.name) },
    ];
}

function sceneItem(scene, className, ...children) {
    const item = h('div', {
        class: className + (scene.name === editor.active && !docs.active ? ' active' : ''),
        title: `${scene.name} - ${scene.width}×${scene.height}`,
        onclick: () => {
            showScene();
            if (scene.name !== editor.active) {
                editor.openScene(scene.name);
            }
        },
    }, ...children);
    item.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        contextMenu(event.clientX, event.clientY, sceneMenu(scene));
    });
    item.addEventListener('dblclick', () => editor.renameScene(scene.name));

    return item;
}

function docTab(doc) {
    const close = h('button', { class: 'tab-close', title: 'Close', onclick: (event) => {
        event.stopPropagation();
        closeDoc(doc.id);
    } }, icon('close'));
    const tab = h('div', { class: 'tab doc-tab' + (docs.active === doc.id ? ' active' : ''), title: doc.path, onclick: () => openDoc(doc.kind, doc.path, doc.title) },
        icon(DOC_ICONS[doc.kind]), h('span', {}, doc.title), close);
    tab.addEventListener('auxclick', (event) => {
        if (event.button === 1) {
            closeDoc(doc.id);
        }
    });

    return tab;
}

function renderTabs() {
    const scenes = editor.project.scenes.map((scene) => sceneItem(scene, 'tab',
        scene.name === editor.project.startScene ? icon('star', 'start-star') : icon('scene'),
        h('span', {}, scene.name),
        h('span', { class: 'dot' + (editor.isDirty(scene.name) ? ' dirty' : '') })));
    $('#tabs').replaceChildren(...scenes, ...(docs.open.length ? [h('span', { class: 'tab-sep' })] : []), ...docs.open.map(docTab));
    renderFiles();
}

function fileRow(kind, path, title, ...children) {
    return h('div', { class: 'file' + (docs.active === kind + ':' + path ? ' active' : ''), title: path + ' - click to open', onclick: () => openDoc(kind, path, title) }, ...children);
}

function renderFiles() {
    const scenes = editor.project.scenes.map((scene) => sceneItem(scene, 'file',
        icon('scene'),
        h('span', { class: 'file-name' }, scene.name, h('span', { class: 'ext' }, '.scene')),
        scene.name === editor.project.startScene ? h('span', { class: 'file-tag', title: 'The game starts here' }, 'start') : null,
        h('span', { class: 'file-meta' }, `${scene.width}×${scene.height}`)));
    const base = projectFileUrl();
    const images = editor.assets.map((asset) => fileRow('image', asset.url, asset.name,
        h('span', { class: 'file-thumb' }, h('img', { src: base + asset.url, alt: '' })),
        h('span', { class: 'file-name' }, asset.name)));
    const atlases = editor.atlases.map((atlas) => fileRow('atlas', atlas.url, atlas.name,
        icon('template'),
        h('span', { class: 'file-name' }, atlas.name),
        h('span', { class: 'file-meta' }, atlas.missing.length ? 'page missing' : plural(atlas.frames.length, 'frame'))));
    const assets = [...images, ...atlases];
    const code = (editor.codeFiles || []).map((file) => fileRow('code', file.path, file.path.split('/').pop(),
        icon('code'),
        h('span', { class: 'file-name' }, file.path.replace(/\.\w+$/, ''), h('span', { class: 'ext' }, file.path.match(/\.\w+$/)[0])),
        h('span', { class: 'file-meta' }, relativeTime(file.modified))));
    $('#files').replaceChildren(
        h('div', { class: 'file-group' }, 'scenes'), ...scenes,
        h('div', { class: 'file-group' }, 'assets'), ...(assets.length ? assets : [h('div', { class: 'file quiet' }, 'no images yet')]),
        h('div', { class: 'file-group' }, 'code'), ...(code.length ? code : [h('div', { class: 'file quiet' }, 'save to generate')]));
}

function block(thumb, label, asset, frame) {
    const item = h('div', { class: 'block', draggable: 'true', title: label + ' - drag into the scene, or double-click' },
        h('div', { class: 'thumb' }, thumb), h('div', { class: 'label' }, label));
    item.addEventListener('dragstart', (event) => {
        event.dataTransfer.setData('text/asset', asset);
        event.dataTransfer.setData('text/frame', frame || '');
        event.dataTransfer.effectAllowed = 'copy';
    });
    item.addEventListener('dblclick', () => editor.addImage(asset, editor.area.width / 2, editor.area.height / 2, frame));

    return item;
}

function atlasBlocks(atlas) {
    const missing = atlas.missing.length > 0;
    const head = h('div', { class: 'block-group', title: missing ? 'Missing ' + atlas.missing.join(', ') : atlas.url },
        h('span', {}, atlas.name), h('span', { class: missing ? 'warn' : '' }, missing ? 'page missing' : plural(atlas.frames.length, 'frame')));

    return [head, ...atlas.frames.map((frame) => block(frameCanvas(frame, 64), frame.name, atlas.url, frame.name))];
}

function renderBlocks() {
    const list = $('#asset-list');
    const base = projectFileUrl();
    const images = editor.assets.map((asset) => block(h('img', { src: base + asset.url, alt: '' }), asset.name, asset.url));
    const atlases = editor.atlases.flatMap(atlasBlocks);
    const empty = h('div', { class: 'empty' }, 'Drop images, or an atlas .json with its .png, here.');
    list.replaceChildren(...(images.length || atlases.length ? [...images, ...atlases] : [empty]));
    renderFiles();
}

function bindBlocks() {
    const input = $('#file-input');
    $('#upload').addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
        if (input.files.length) {
            editor.uploadFiles([...input.files]);
        }
        input.value = '';
    });
    const list = $('#asset-list');
    list.addEventListener('dragover', (event) => {
        if (!event.dataTransfer.types.includes('Files')) {
            return;
        }
        event.preventDefault();
        list.classList.add('drop-target');
    });
    list.addEventListener('dragleave', () => list.classList.remove('drop-target'));
    list.addEventListener('drop', (event) => {
        event.preventDefault();
        list.classList.remove('drop-target');
        if (event.dataTransfer.files.length) {
            editor.uploadFiles([...event.dataTransfer.files]);
        }
    });
}

function updateSaveState() {
    const dirty = editor.anyDirty();
    $('#save-state').textContent = dirty ? 'unsaved' : 'saved';
    $('#save-state').classList.toggle('dirty', dirty);
    const state = editor.activeState();
    $('#undo').disabled = !state || !state.undo.length;
    $('#redo').disabled = !state || !state.redo.length;
    const activeTab = document.querySelector('.tab.active .dot');
    if (activeTab) {
        activeTab.classList.toggle('dirty', editor.isDirty());
    }
}

function updateStatusSelection() {
    const selection = editor.selection;
    let text = '';
    if (selection && selection.kind === 'object') {
        text = 'Selected: ' + ((editor.selectedObject() || {}).name || '');
    }
    if (selection && selection.kind === 'objects') {
        text = `Selected: ${selection.ids.length} objects`;
    }
    $('#status-selection').textContent = text;
}

function toggleView(id) {
    $(id).click();
}

function addAtCentre(type) {
    editor.createObject(type, Math.round(editor.area.width / 2), Math.round(editor.area.height / 2));
}

function menuCommands() {
    const selected = editor.selectedObjects().length > 0;
    const state = editor.activeState();

    return {
        File: [
            { label: 'New scene…', run: () => editor.addScene() },
            { label: 'Save', shortcut: 'Ctrl+S', run: () => editor.saveAll() },
            '-',
            { label: 'Play scene', shortcut: 'Ctrl+Enter', run: () => editor.play() },
            { label: 'Export game', shortcut: 'Ctrl+E', run: () => editor.exportGame() },
            { label: 'Show export folder', run: () => api.send('POST', projectUrl() + '/reveal', { export: true }).then((result) => editor.setStatus('Opened ' + result.folder)) },
            { label: 'Show project folder', run: () => api.send('POST', projectUrl() + '/reveal', {}).then((result) => editor.setStatus('Opened ' + result.folder)) },
            '-',
            { label: 'Rename project…', run: () => editor.renameProject() },
            { label: 'Project settings…', run: () => showProjectSettings() },
            { label: 'Preferences…', shortcut: 'Ctrl+,', run: () => showPreferences() },
            '-',
            { label: 'All projects', run: () => {
                window.location.href = '/';
            } },
        ],
        Edit: [
            { label: 'Undo' + (state && state.undo.length ? ' ' + state.undo[state.undo.length - 1].label.toLowerCase() : ''), shortcut: 'Ctrl+Z', disabled: !state || !state.undo.length, run: () => editor.undo() },
            { label: 'Redo' + (state && state.redo.length ? ' ' + state.redo[state.redo.length - 1].label.toLowerCase() : ''), shortcut: 'Ctrl+Shift+Z', disabled: !state || !state.redo.length, run: () => editor.redo() },
            '-',
            { label: 'Cut', shortcut: 'Ctrl+X', disabled: !selected, run: () => editor.cutSelection() },
            { label: 'Copy', shortcut: 'Ctrl+C', disabled: !selected, run: () => editor.copySelection() },
            { label: 'Paste', shortcut: 'Ctrl+V', run: () => editor.paste() },
            { label: 'Duplicate', shortcut: 'Ctrl+D', disabled: !selected, run: () => editor.duplicateSelection() },
            { label: 'Delete', shortcut: 'Del', disabled: !editor.selection, run: () => editor.deleteSelection() },
            '-',
            { label: 'Select all', shortcut: 'Ctrl+A', run: () => editor.selectAll() },
            { label: 'Select same texture', disabled: !editor.selectedObjects().some(textureKey), run: () => editor.selectSameTexture() },
            { label: 'Select none', shortcut: 'Esc', disabled: !editor.selection, run: () => editor.select(null) },
            '-',
            { label: 'Bring to front', shortcut: 'Shift+]', disabled: !selected, run: () => editor.reorderSelection('front') },
            { label: 'Send to back', shortcut: 'Shift+[', disabled: !selected, run: () => editor.reorderSelection('back') },
        ],
        View: [
            { label: 'Fit scene', shortcut: 'F', run: () => editor.viewport.fit() },
            { label: 'Frame selection', shortcut: 'Shift+F', disabled: !editor.selection, run: () => editor.viewport.frameSelection() },
            { label: 'Zoom in', shortcut: '+', run: () => editor.viewport.zoomBy(1.25) },
            { label: 'Zoom out', shortcut: '-', run: () => editor.viewport.zoomBy(1 / 1.25) },
            { label: 'Actual size', run: () => editor.viewport.zoomBy(1 / editor.viewport.camera.zoom) },
            '-',
            { label: 'Grid', shortcut: 'G', checked: editor.showGrid, run: () => toggleView('#grid-toggle') },
            { label: 'Snap to grid', checked: editor.snap, run: () => toggleView('#snap') },
            { label: 'Dim outside the scene', checked: Boolean(prefs().dimOutside), run: () => setPref('dimOutside', !prefs().dimOutside) },
            '-',
            ...Object.entries(THEMES).map(([key, theme]) => ({ label: theme.label + ' theme', checked: prefs().theme === key, run: () => setPref('theme', key) })),
        ],
        Scene: [
            { label: 'Add rectangle', shortcut: 'R', run: () => addAtCentre('rectangle') },
            { label: 'Add ellipse', shortcut: 'E', run: () => addAtCentre('ellipse') },
            { label: 'Add text', shortcut: 'T', run: () => addAtCentre('text') },
            { label: 'Add click zone', shortcut: 'Z', run: () => addAtCentre('zone') },
            { label: 'Add spawn point', shortcut: 'P', run: () => addAtCentre('point') },
            { label: 'Add images or atlas…', run: () => $('#file-input').click() },
            '-',
            { label: 'Rename scene…', run: () => editor.renameScene(editor.active) },
            { label: 'Duplicate scene', run: () => editor.duplicateScene(editor.active) },
            { label: 'Reimport from Phaser Editor…', disabled: !editor.hasOriginal(editor.active), run: () => editor.reimportScene(editor.active) },
            { label: 'Start the game here', disabled: editor.project.startScene === editor.active, run: () => editor.setStartScene(editor.active) },
            { label: 'View generated code', run: () => editor.viewCode() },
            '-',
            { label: 'Delete scene…', danger: true, disabled: editor.project.scenes.length === 1, run: () => editor.deleteScene(editor.active) },
        ],
        Help: [
            { label: 'Find a command', shortcut: 'Ctrl+K', run: () => openPalette() },
            { label: 'Keyboard shortcuts', shortcut: '?', run: showShortcuts },
            '-',
            { label: 'Phaser documentation', run: () => window.open('https://docs.phaser.io/', '_blank') },
            { label: 'Phaser API reference', run: () => window.open('https://docs.phaser.io/api-documentation/api-documentation', '_blank') },
            { label: 'Phaser examples', run: () => window.open('https://phaser.io/examples', '_blank') },
        ],
    };
}

let openMenuName = null;

function showMenu(name) {
    const button = document.querySelector(`#menus [data-menu="${name}"]`);
    const bounds = button.getBoundingClientRect();
    openMenuName = name;
    for (const other of document.querySelectorAll('#menus .menu-button')) {
        other.classList.toggle('open', other === button);
    }
    const menu = contextMenu(bounds.left, bounds.bottom + 2, menuCommands()[name], 'from-bar');
    const observer = new MutationObserver(() => {
        if (menu.isConnected) {
            return;
        }
        observer.disconnect();
        button.classList.remove('open');
        setTimeout(() => {
            if (!document.querySelector('.context-menu.from-bar')) {
                openMenuName = null;
            }
        }, 0);
    });
    observer.observe(document.body, { childList: true });
}

function bindMenus() {
    const bar = $('#menus');
    bar.replaceChildren(...['File', 'Edit', 'View', 'Scene', 'Help'].map((name) => {
        const button = h('button', { class: 'menu-button', 'data-menu': name }, name);
        button.addEventListener('mousedown', (event) => {
            event.preventDefault();
            event.stopPropagation();
            if (openMenuName === name && document.querySelector('.context-menu.from-bar')) {
                closeMenu();
                return;
            }
            showMenu(name);
        });
        button.addEventListener('mouseenter', () => {
            if (openMenuName && openMenuName !== name && document.querySelector('.context-menu.from-bar')) {
                showMenu(name);
            }
        });

        return button;
    }));
}

function paletteEntries() {
    const entries = [];
    for (const [group, items] of Object.entries(menuCommands())) {
        const real = items.filter((item) => item && item !== '-');
        entries.push(...real.map((item) => ({ ...item, group, label: item.label.replace(/…$/, '') })));
    }
    const otherScenes = editor.project.scenes.filter((scene) => scene.name !== editor.active);
    entries.push(...otherScenes.map((scene) => ({ group: 'Scene', label: 'Open scene ' + scene.name, run: () => editor.openScene(scene.name) })));
    const objects = editor.doc ? editor.doc.objects : [];
    entries.push(...objects.map((object) => ({ group: 'Object', label: object.name, detail: TYPE_NAMES[object.type], run: () => {
        editor.select({ kind: 'object', id: object.id });
        editor.viewport.frameSelection();
    } })));
    entries.push(...prefsSections().map((section) => ({ group: 'Settings', label: 'Preferences: ' + section.title, run: () => showPreferences(section.id) })));

    return entries;
}

function markWords(label, words) {
    if (!words.length) {
        return [label];
    }
    const pattern = new RegExp('(' + words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'ig');

    return label.split(pattern).map((part, idx) => (idx % 2 ? h('b', {}, part) : part));
}

function paletteItem(entry, words, active, events) {
    return h('button', { class: 'palette-item' + (active ? ' active' : ''), disabled: entry.disabled, ...events },
        h('span', { class: 'group' }, entry.group),
        h('span', { class: 'label' }, ...markWords(entry.label, words), entry.detail ? h('span', { class: 'shortcut' }, '  ' + entry.detail) : null),
        entry.shortcut ? h('span', { class: 'shortcut' }, entry.shortcut) : null);
}

function openPalette() {
    if (document.querySelector('.palette')) {
        return;
    }
    const all = paletteEntries();
    const input = h('input', { placeholder: 'Type a command, scene or object name', spellcheck: 'false' });
    const list = h('div', { class: 'palette-list', role: 'listbox' });
    let shown = [];
    let active = 0;

    const close = () => {
        overlay.remove();
        document.removeEventListener('keydown', onKey, true);
    };
    const run = (entry) => {
        if (entry && !entry.disabled) {
            close();
            entry.run();
        }
    };
    const draw = () => {
        const words = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        shown = all.filter((entry) => words.every((word) => (entry.group + ' ' + entry.label + ' ' + (entry.detail || '')).toLowerCase().includes(word))).slice(0, 80);
        active = Math.min(active, Math.max(0, shown.length - 1));
        const items = shown.map((entry, idx) => paletteItem(entry, words, idx === active, {
            onmousemove: () => moveTo(idx),
            onclick: () => run(entry),
        }));
        list.replaceChildren(...(items.length ? items : [h('div', { class: 'palette-empty' }, 'Nothing matches.')]));
        list.children[active]?.scrollIntoView?.({ block: 'nearest' });
    };
    const moveTo = (idx) => {
        if (idx !== active) {
            active = Math.max(0, Math.min(shown.length - 1, idx));
            draw();
        }
    };
    const keys = {
        Escape: close,
        ArrowDown: () => moveTo(active + 1),
        ArrowUp: () => moveTo(active - 1),
        Enter: () => run(shown[active]),
    };
    const onKey = (event) => {
        if (keys[event.key]) {
            event.preventDefault();
            event.stopPropagation();
            keys[event.key]();
        }
    };
    input.addEventListener('input', () => {
        active = 0;
        draw();
    });
    const overlay = h('div', { class: 'overlay palette-overlay', onmousedown: (event) => {
        if (event.target === overlay) {
            close();
        }
    } }, h('div', { class: 'palette', role: 'dialog' }, h('label', { class: 'palette-input' }, icon('search'), input), list));
    document.body.append(overlay);
    document.addEventListener('keydown', onKey, true);
    draw();
    input.focus();
}

function splitDialog(title, sections, first, actions) {
    const nav = h('div', { class: 'dialog-nav' });
    const pane = h('div', { class: 'dialog-pane' });
    const show = (id) => {
        const section = sections.find((item) => item.id === id) || sections[0];
        for (const button of nav.children) {
            button.classList.toggle('active', button.dataset.id === section.id);
        }
        pane.replaceChildren(h('section', { class: 'pref-section' }, h('h2', {}, section.title), section.rows));
    };
    nav.append(...sections.map((section) => h('button', { 'data-id': section.id, onclick: () => show(section.id) }, section.title)));
    show(first);

    return modal({ title, width: 760, body: h('div', { class: 'dialog-split' }, nav, pane), actions });
}

function showPreferences(first) {
    const reset = async (close) => {
        close();
        if (await confirmDialog('Reset preferences', 'Put every preference back to its default?', 'Reset', false)) {
            resetPrefs();
        }
        showPreferences(first);
    };
    splitDialog('Preferences', prefsSections(), first, [
        { label: 'Reset to defaults', run: reset },
        { label: 'Done', primary: true, run: (close) => close() },
    ]);
}

function projectSettingsSections(values, startSize) {
    const { field, select, toggle, number, color } = formControls((key) => values[key], (key, value) => {
        values[key] = value;
    });
    const pair = (...inputs) => h('div', { class: 'field-pair' }, ...inputs);

    return [
        { id: 'game', title: 'Game', rows: [
            field('Game size', pair(number('width', 0, 8192, { placeholder: 'auto', fallback: 0, blankZero: true }), number('height', 0, 8192, { placeholder: 'auto', fallback: 0, blankZero: true })), `Empty: the start scene's size (${startSize}).`),
            field('Renderer', select('renderer', [['auto', 'Auto (WebGL, else Canvas)'], ['webgl', 'WebGL'], ['canvas', 'Canvas']])),
            field('Background colour', color('backgroundColor'), 'Behind every scene.'),
            field('Page colour', color('pageBackground'), 'Around the game on the page.'),
            field('Target FPS', number('fps', 1, 240, { placeholder: '60', fallback: 60 })),
            field('Block the right-click menu', toggle('disableContextMenu')),
        ] },
        { id: 'scale', title: 'Scaling', rows: [
            field('Scale mode', select('scaleMode', [['FIT', 'Fit - letterbox, keep ratio'], ['ENVELOP', 'Envelop - fill, crop edges'], ['RESIZE', 'Resize - canvas follows the window'], ['NONE', 'None - fixed size']])),
            field('Centre', select('autoCenter', [['CENTER_BOTH', 'Both ways'], ['CENTER_HORIZONTALLY', 'Horizontally'], ['CENTER_VERTICALLY', 'Vertically'], ['NO_CENTER', 'No centring']])),
            field('Pixel art', toggle('pixelArt'), 'Crisp, unsmoothed scaling for low-resolution art.'),
            field('Antialias', toggle('antialias'), 'Ignored when Pixel art is on.'),
            field('Round pixels', toggle('roundPixels'), 'Draw at whole-pixel positions.'),
        ] },
        { id: 'physics', title: 'Physics', rows: [
            field('Physics', select('physics', [['none', 'None'], ['arcade', 'Arcade physics']]), 'Arcade lets objects have bodies (inspector › Physics).'),
            field('Gravity', pair(number('gravityX', -10000, 10000, { placeholder: 'x 0', fallback: 0, blankZero: true }), number('gravityY', -10000, 10000, { placeholder: 'y 0', fallback: 0, blankZero: true })), 'Pixels per second², x and y. Try y 900.'),
            field('Draw debug bodies', toggle('physicsDebug')),
        ] },
        { id: 'code', title: 'Code', rows: [
            field('Script format', select('format', [['script', 'Script tags (global classes)'], ['module', 'ES modules (import / export)']]), 'ES modules need a web server; Play already uses one.'),
            field('Indentation', select('indent', [['tab', 'Tabs'], ['2', '2 spaces'], ['4', '4 spaces']]), 'For generated code. Your own code is left alone.'),
        ] },
    ];
}

function showProjectSettings(first) {
    const values = { ...DEFAULT_SETTINGS, ...(editor.project.settings || {}) };
    const start = editor.sceneMeta(editor.project.startScene) || editor.project.scenes[0];
    const startSize = start ? `${start.width}×${start.height}` : 'the start scene';
    const save = async (close) => {
        const changed = Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== DEFAULT_SETTINGS[key]));
        Object.assign(editor.project, await editor.projectCall('PUT', projectUrl(), { settings: changed }));
        close();
        inspector.render();
        editor.setStatus('Project settings saved - they apply when you play or export', 'ok');
    };
    splitDialog('Project settings - ' + editor.project.name, projectSettingsSections(values, startSize), first, [
        { label: 'Cancel', run: (close) => close() },
        { label: 'Save', primary: true, run: save },
    ]);
}

function showShortcuts() {
    modal({
        title: 'Keyboard shortcuts', width: 760,
        body: h('div', { class: 'shortcut-groups' }, SHORTCUTS.map((group) => h('div', {}, h('h3', {}, group.group), shortcutTable(group.rows)))),
        actions: [{ label: 'Close', primary: true, run: (close) => close() }],
    });
}

let autosaveTimer = null;
function autosave() {
    if (editor.anyDirty() && !editor.viewport.drag && !document.querySelector('.overlay')) {
        editor.saveAll(true).then((built) => built && editor.setStatus('Autosaved · code updated'));
    }
}

function applyEditorPrefs() {
    const settings = prefs();
    const viewport = $('#viewport');
    viewport.classList.toggle('bg-checker', settings.viewportBackground === 'checker');
    viewport.classList.toggle('bg-dots', settings.viewportBackground === 'dots');
    $('#status-pointer').hidden = !settings.showStatusPointer;
    clearInterval(autosaveTimer);
    if (settings.autosave > 0) {
        autosaveTimer = setInterval(autosave, settings.autosave * 1000);
    }
}

function bindToggle(selector, key, after) {
    const button = $(selector);
    button.classList.toggle('active', Boolean(editor[key]));
    button.addEventListener('click', () => {
        editor[key] = !editor[key];
        button.classList.toggle('active', editor[key]);
        after?.();
    });
}

function bindToolbar() {
    for (const button of document.querySelectorAll('#tools button')) {
        button.addEventListener('click', () => editor.setTool(button.dataset.tool));
    }
    editor.setTool('select');
    const clicks = {
        '#palette-button': () => openPalette(),
        '#project-settings': () => showProjectSettings(),
        '#project-name': () => editor.renameProject(),
        '#add-scene': () => editor.addScene(),
        '#undo': () => editor.undo(),
        '#redo': () => editor.redo(),
        '#zoom-in': () => editor.viewport.zoomBy(1.25),
        '#zoom-out': () => editor.viewport.zoomBy(1 / 1.25),
        '#zoom-label': () => editor.viewport.fit(),
        '#save': () => editor.saveAll(),
        '#export': () => editor.exportGame(),
        '#play': () => editor.play(),
        '#view-code': () => editor.viewCode(),
    };
    for (const [selector, run] of Object.entries(clicks)) {
        $(selector).addEventListener('click', run);
    }
    bindToggle('#grid-toggle', 'showGrid');
    bindToggle('#snap', 'snap');
    $('#outline-filter').addEventListener('input', () => renderOutline(true));
    window.addEventListener('beforeunload', (event) => {
        if (editor.anyDirty()) {
            event.preventDefault();
        }
    });
}

function escape() {
    editor.select(null);
    editor.setTool('select');
}

const SCENE_FREE_KEYS = new Set(['s', 'enter', 'k', 'p', 'e', ',']);
const TOOL_KEYS = { v: 'select', w: 'translate', h: 'pan', r: 'rectangle', e: 'ellipse', t: 'text', z: 'zone', p: 'point' };

function commandKey(event, key) {
    const actions = {
        s: () => editor.saveAll(), z: () => (event.shiftKey ? editor.redo() : editor.undo()), y: () => editor.redo(),
        d: () => editor.duplicateSelection(), c: () => editor.copySelection(), x: () => editor.cutSelection(),
        v: () => editor.paste(), a: () => editor.selectAll(), enter: () => editor.play(),
        k: () => openPalette(), p: () => openPalette(), e: () => editor.exportGame(), ',': () => showPreferences(),
    };
    // with a code or image tab in front, the scene is hidden: don't edit it behind the user's back
    if(docs.active && !SCENE_FREE_KEYS.has(key)) {
        return;
    }

    if (actions[key]) {
        event.preventDefault();
        actions[key]();
    }
}

function plainKey(event) {
    if (docs.active && event.key !== '?') {
        return;
    }
    const step = event.shiftKey ? prefs().nudge || 10 : 1;
    const actions = {
        g: () => toggleView('#grid-toggle'),
        f: () => (event.shiftKey ? editor.viewport.frameSelection() : editor.viewport.fit()),
        '+': () => editor.viewport.zoomBy(1.25), '=': () => editor.viewport.zoomBy(1.25),
        '-': () => editor.viewport.zoomBy(1 / 1.25), '_': () => editor.viewport.zoomBy(1 / 1.25),
        '?': showShortcuts,
        escape,
        delete: () => editor.deleteSelection(), backspace: () => editor.deleteSelection(),
        '[': () => editor.reorderSelection('backward'), '{': () => editor.reorderSelection('back'),
        ']': () => editor.reorderSelection('forward'), '}': () => editor.reorderSelection('front'),
        arrowleft: () => editor.nudgeSelection(-step, 0), arrowright: () => editor.nudgeSelection(step, 0),
        arrowup: () => editor.nudgeSelection(0, -step), arrowdown: () => editor.nudgeSelection(0, step),
    };
    const run = actions[event.key.toLowerCase()];
    if (run) {
        event.preventDefault();
        run();
    }
}

function bindKeyboard() {
    window.addEventListener('keydown', (event) => {
        if (isTyping(event) || document.querySelector('.overlay')) {
            return;
        }
        const key = event.key.toLowerCase();
        if (event.ctrlKey || event.metaKey) {
            commandKey(event, key);
            return;
        }
        if (TOOL_KEYS[key] && !event.altKey && !docs.active) {
            event.preventDefault();
            editor.setTool(TOOL_KEYS[key]);

            return;
        }
        plainKey(event);
    });
}


editor.renderTabs = renderTabs;
editor.showProjectSettings = showProjectSettings;
editor.updateSaveState = updateSaveState;
window.editor = editor;
editor.init().catch((error) => {
    console.error(error);
    $('#empty-state').textContent = 'Could not open the project: ' + error.message;
});
