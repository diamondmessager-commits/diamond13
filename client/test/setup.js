import { vi } from 'vitest';
Element.prototype.scrollIntoView = vi.fn();
window.matchMedia = window.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
URL.createObjectURL = URL.createObjectURL || (() => 'blob:test'); URL.revokeObjectURL = URL.revokeObjectURL || (() => {});
window.confirm = () => true;
HTMLMediaElement.prototype.play = () => Promise.resolve(); HTMLMediaElement.prototype.pause = () => {};
