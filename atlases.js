const fs = require('fs');
const path = require('path');

function frameEntry(name, entry) {
    const trim = entry.trimmed && entry.spriteSourceSize && entry.sourceSize;
    if(!trim) {
        return { name, ...entry.frame };
    }

    return { name, ...entry.frame, ox: entry.spriteSourceSize.x, oy: entry.spriteSourceSize.y, sw: entry.sourceSize.w, sh: entry.sourceSize.h };
}

function frameList(frames) {
    if (Array.isArray(frames)) {
        return frames.map((entry) => frameEntry(String(entry.filename), entry));
    }

    return Object.entries(frames || {}).map(([name, entry]) => frameEntry(name, entry));
}

function pagesOf(data) {
    if (Array.isArray(data.textures)) {
        return { kind: 'multiatlas', pages: data.textures.map((page) => ({ image: page.image, frames: frameList(page.frames) })) };
    }
    if (data.frames && data.meta && data.meta.image) {
        return { kind: 'atlas', pages: [{ image: data.meta.image, frames: frameList(data.frames) }] };
    }

    return null;
}

function readAtlas(directory, file) {
    let data = null;
    try {
        data = JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8'));
    } catch (error) {
        return null;
    }
    const found = data && pagesOf(data);
    if (!found) {
        return null;
    }
    const pages = found.pages.map((page) => ({ ...page, url: 'assets/' + path.basename(page.image) }));
    const frames = pages.flatMap((page) => page.frames.map((frame) => ({ ...frame, image: page.url })));

    return {
        name: file,
        url: 'assets/' + file,
        kind: found.kind,
        images: pages.map((page) => page.url),
        missing: pages.map((page) => page.url).filter((url) => !fs.existsSync(path.join(directory, path.basename(url)))),
        frames,
    };
}

function listAtlases(directory) {
    if (!fs.existsSync(directory)) {
        return [];
    }

    return fs.readdirSync(directory).filter((file) => /\.json$/i.test(file)).sort().map((file) => readAtlas(directory, file)).filter(Boolean);
}

module.exports = { listAtlases };
