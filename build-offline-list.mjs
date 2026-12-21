// يولّد قائمة ملفات العمل دون إنترنت داخل sw.js — شغّله بعد إضافة أو حذف ملفات: node build-offline-list.mjs
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
const walk = d => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(d + '/' + e.name) : [d + '/' + e.name]);
const list = ['./', './index.html', './manifest.webmanifest', ...['css', 'js', 'fonts', 'icons', 'vendor'].flatMap(d => walk('./' + d))].filter(f => !/LICENSE/.test(f));
const s = readFileSync('sw.js', 'utf8');
writeFileSync('sw.js', s.replace(/const FILES = \[[^\]]*\];/, 'const FILES = ' + JSON.stringify(list) + ';'));
console.log(list.length, 'ملف');
