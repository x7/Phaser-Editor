import { prefs, onPrefs } from './prefs.js';

const BASE = 'https://cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min';
const PHASER_TYPES = (version) => `https://cdn.jsdelivr.net/npm/phaser@${version}/types/`;
const LANGUAGES = { js: 'javascript', html: 'html', css: 'css', json: 'json', md: 'markdown', txt: 'plaintext' };

let loading = null;

function loadScript(src) {
    return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = src;
        script.onload = resolve;
        script.onerror = () => reject(new Error('could not load ' + src));
        document.head.append(script);
    });
}

function timeout(promise, ms) {
    return Promise.race([promise, new Promise((resolve, reject) => setTimeout(() => reject(new Error('timed out')), ms))]);
}

function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function hex(color) {
    if (color.startsWith('#')) {
        return color.length === 4 ? '#' + [...color.slice(1)].map((char) => char + char).join('') : color.slice(0, 7);
    }
    const parts = color.match(/\d+/g) || [0, 0, 0];

    return '#' + parts.slice(0, 3).map((part) => Number(part).toString(16).padStart(2, '0')).join('');
}

function applyTheme(monaco) {
    const light = prefs().theme === 'light';
    monaco.editor.defineTheme('pse', {
        base: light ? 'vs' : 'vs-dark',
        inherit: true,
        rules: [],
        colors: {
            'editor.background': hex(cssVar('--code-bg')),
            'editorGutter.background': hex(cssVar('--code-bg')),
            'editorLineNumber.foreground': hex(cssVar('--faint')),
            'editorLineNumber.activeForeground': hex(cssVar('--accent')),
            'editorCursor.foreground': hex(cssVar('--accent')),
            'editor.lineHighlightBackground': light ? '#00000008' : '#ffffff08',
            'editorWhitespace.foreground': light ? '#0000001f' : '#ffffff1c',
            'editorIndentGuide.background1': light ? '#00000014' : '#ffffff12',
            'editorIndentGuide.activeBackground1': light ? '#00000033' : '#ffffff33',
            'minimap.background': hex(cssVar('--code-bg')),
            'editorWidget.background': hex(cssVar('--pane-2')),
            'editorSuggestWidget.background': hex(cssVar('--pane-2')),
            'editorSuggestWidget.selectedBackground': light ? '#0000000f' : '#ffffff14',
            'editorSuggestWidget.highlightForeground': hex(cssVar('--accent')),
        },
    });
    monaco.editor.setTheme('pse');
}

async function addPhaserTypes(monaco) {
    const info = await fetch('/api/info').then((res) => res.json()).catch(() => ({}));
    const base = PHASER_TYPES(info.phaser || '3.90.0');
    const [phaser, matter] = await Promise.all(['phaser.d.ts', 'matter.d.ts'].map((file) => fetch(base + file).then((res) => (res.ok ? res.text() : ''))));
    const js = monaco.languages.typescript.javascriptDefaults;
    js.addExtraLib(matter, 'file:///types/matter.d.ts');
    js.addExtraLib(phaser, 'file:///types/phaser.d.ts');
}

function setupJavaScript(monaco) {
    const js = monaco.languages.typescript.javascriptDefaults;
    js.setCompilerOptions({
        target: monaco.languages.typescript.ScriptTarget.ES2020,
        allowNonTsExtensions: true,
        allowJs: true,
        checkJs: false,
        lib: ['es2020', 'dom'],
    });
    js.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false });
    js.setEagerModelSync(true);
    addPhaserTypes(monaco).catch(() => {});
}

export function loadMonaco() {
    if (!loading) {
        loading = (async () => {
            window.MonacoEnvironment = {
                getWorkerUrl: () => 'data:text/javascript;charset=utf-8,' + encodeURIComponent(`self.MonacoEnvironment={baseUrl:'${BASE}/'};importScripts('${BASE}/vs/base/worker/workerMain.js');`),
            };
            await loadScript(BASE + '/vs/loader.js');
            window.require.config({ paths: { vs: BASE + '/vs' } });
            const monaco = await new Promise((resolve, reject) => window.require(['vs/editor/editor.main'], () => resolve(window.monaco), reject));
            setupJavaScript(monaco);
            applyTheme(monaco);
            onPrefs(() => applyTheme(monaco));

            return monaco;
        })();
        loading.catch(() => {
            loading = null;
        });
    }

    return timeout(loading, 20000);
}

export function languageFor(path) {
    return LANGUAGES[(path.match(/\.(\w+)$/) || [])[1]] || 'plaintext';
}

export const EDITOR_OPTIONS = {
    automaticLayout: true,
    fontFamily: '"IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace',
    fontSize: 13,
    lineHeight: 21,
    tabSize: 4,
    insertSpaces: false,
    detectIndentation: true,
    renderWhitespace: 'none',
    renderLineHighlight: 'all',
    guides: { indentation: false, bracketPairs: false, highlightActiveIndentation: false },
    bracketPairColorization: { enabled: true },
    minimap: { enabled: true, renderCharacters: false, scale: 1 },
    scrollBeyondLastLine: false,
    smoothScrolling: true,
    cursorBlinking: 'smooth',
    fixedOverflowWidgets: true,
    padding: { top: 12, bottom: 12 },
    suggest: { showStatusBar: true, preview: true },
    quickSuggestions: { other: true, comments: false, strings: false },
    parameterHints: { enabled: true },
    stickyScroll: { enabled: true },
};
