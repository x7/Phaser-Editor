import { projectFileUrl } from './state.js';

const pages = new Map();

function loadPage(url) {
    if (!pages.has(url)) {
        pages.set(url, new Promise((resolve) => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = () => resolve(null);
            image.src = url;
        }));
    }

    return pages.get(url);
}

export function frameCanvas(frame, size) {
    const canvas = document.createElement('canvas');
    const ratio = Math.min(size / frame.w, size / frame.h, 4);
    canvas.width = Math.max(1, Math.round(frame.w * ratio));
    canvas.height = Math.max(1, Math.round(frame.h * ratio));
    loadPage(projectFileUrl(frame.image)).then((page) => {
        if (!page) {
            return;
        }
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = ratio < 1;
        ctx.drawImage(page, frame.x, frame.y, frame.w, frame.h, 0, 0, canvas.width, canvas.height);
    });

    return canvas;
}

export function resetFrames() {
    pages.clear();
}
