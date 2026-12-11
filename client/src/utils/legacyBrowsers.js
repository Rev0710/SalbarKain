// Small fill-ins for older iPhones, iPads and Macs (Safari 14–15.3), so the
// app and the certificate PDF work there too. Newer browsers skip all of this.
function at(index) {
  const length = this.length >>> 0;
  let i = Math.trunc(Number(index)) || 0;
  if (i < 0) i += length;
  return i < 0 || i >= length ? undefined : this[i];
}
const lists = [Array, String, typeof Int8Array === 'undefined' ? null : Object.getPrototypeOf(Int8Array)].filter(Boolean);
for (const type of lists) {
  if (!type.prototype.at) Object.defineProperty(type.prototype, 'at', { value: at, writable: true, configurable: true });
}
if (!Object.hasOwn) Object.defineProperty(Object, 'hasOwn', { value: (object, key) => Object.prototype.hasOwnProperty.call(object, key), writable: true, configurable: true });
if (typeof globalThis.structuredClone !== 'function') globalThis.structuredClone = value => JSON.parse(JSON.stringify(value));
