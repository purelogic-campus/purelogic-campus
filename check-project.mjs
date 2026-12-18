// check-project.mjs - Leichtgewichtiger Konsistenz-, Syntax- & Cache-Check für PURE LOGIC (Punkt 68)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT_DIR = process.cwd();
const errors = [];
const warnings = [];

function rel(filePath) {
  return path.relative(ROOT_DIR, filePath).replace(/\\/g, '/');
}

function collectFiles(dirPath, filterFn) {
  const result = [];
  if (!fs.existsSync(dirPath)) return result;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'supabase') continue;
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) result.push(...collectFiles(full, filterFn));
    else if (filterFn(full)) result.push(full);
  }
  return result;
}

function stripCommentsAndStrings(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

function checkSyntaxAndMarkers(jsFiles) {
  for (const filePath of jsFiles) {
    const r = rel(filePath);
    const content = fs.readFileSync(filePath, 'utf8');

    if (/---\s*START OF FILE/i.test(content) || /^```/m.test(content)) {
      errors.push(`[Marker] Unerwarteter Copy-Paste-Marker in ${r}`);
    }

    const isCommonJsOrWorker = r === 'sw.js' || r === 'setup-test-accounts.js';
    try {
      if (isCommonJsOrWorker) {
        execFileSync(process.execPath, ['--check', filePath], { stdio: 'pipe' });
      } else {
        execFileSync(process.execPath, ['--input-type=module', '--check'], { input: content, stdio: 'pipe' });
      }
    } catch (err) {
      const stderr = String(err?.stderr || err?.message || '').trim().split('\n').slice(0, 3).join(' | ');
      errors.push(`[Syntax] ${r}: ${stderr}`);
    }
  }
}

function parseExports(filePath) {
  const content = stripCommentsAndStrings(fs.readFileSync(filePath, 'utf8'));
  const exported = new Set();

  const declRegex = /\bexport\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g;
  let m;
  while ((m = declRegex.exec(content)) !== null) exported.add(m[1]);

  const listRegex = /\bexport\s*\{([^}]+)\}(?:\s*from\s*['"][^'"]+['"])?/g;
  while ((m = listRegex.exec(content)) !== null) {
    m[1].split(',').forEach((part) => {
      const cleaned = part.trim();
      if (!cleaned) return;
      const asMatch = cleaned.match(/\bas\s+([A-Za-z_$][\w$]*)$/);
      exported.add(asMatch ? asMatch[1] : cleaned.split(/\s+/)[0]);
    });
  }

  if (/\bexport\s+default\b/.test(content)) exported.add('default');
  return exported;
}

function checkImportsAndQueryStrings(jsFiles, htmlContent) {
  const exportCache = new Map();
  const getExports = (fp) => {
    if (!exportCache.has(fp)) exportCache.set(fp, parseExports(fp));
    return exportCache.get(fp);
  };

  // Prüfe <script type="module" src="..."> in index.html auf ?v=-Query-Strings
  const htmlScriptRegex = /<script\b[^>]*type=["']module["'][^>]*src=["']([^"']+)["'][^>]*>/gi;
  let hm;
  while ((hm = htmlScriptRegex.exec(htmlContent)) !== null) {
    const src = hm[1];
    if (/\?/.test(src)) {
      errors.push(`[Modul-URL] index.html lädt Modul mit Query-String (${src}) -> Gefahr doppelter Instanzen!`);
    }
    const cleanTarget = path.resolve(ROOT_DIR, src.split('?')[0]);
    if (!fs.existsSync(cleanTarget)) errors.push(`[Fehlt] index.html referenziert fehlende Datei: ${src}`);
  }

  // Prüfe alle ES-Imports in JS-Dateien + Inline-Module in index.html
  const targets = jsFiles
    .filter((f) => rel(f) !== 'sw.js' && rel(f) !== 'setup-test-accounts.js')
    .map((f) => ({ filePath: f, label: rel(f), code: fs.readFileSync(f, 'utf8') }));

  const inlineModRegex = /<script\b[^>]*type=["']module["'](?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  while ((hm = inlineModRegex.exec(htmlContent)) !== null) {
    targets.push({ filePath: path.join(ROOT_DIR, 'index.html'), label: 'index.html (inline)', code: hm[1] });
  }

  const importRegex = /\bimport\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"]\s*;?/g;
  const sideEffectImportRegex = /\bimport\s+['"]([^'"]+)['"]\s*;?/g;

  for (const target of targets) {
    const cleanCode = stripCommentsAndStrings(target.code);
    let im;
    while ((im = importRegex.exec(cleanCode)) !== null) {
      const clause = im[1].trim();
      const spec = im[2].trim();
      if (/^https?:\/\//i.test(spec)) continue;
      if (/\?/.test(spec)) errors.push(`[Modul-URL] ${target.label} importiert mit Query-String: ${spec}`);

      const resolved = path.resolve(path.dirname(target.filePath), spec.split('?')[0]);
      if (!fs.existsSync(resolved)) {
        errors.push(`[Import] ${target.label}: Zieldatei nicht gefunden -> ${spec}`);
        continue;
      }

      const braceMatch = clause.match(/\{([\s\S]*?)\}/);
      if (braceMatch) {
        const targetExports = getExports(resolved);
        braceMatch[1].split(',').forEach((rawItem) => {
          const item = rawItem.trim();
          if (!item) return;
          const importedName = item.split(/\s+as\s+/)[0].trim();
          if (importedName && !targetExports.has(importedName)) {
            errors.push(`[Export fehlt] ${target.label} importiert '${importedName}' aus '${spec}', Export fehlt dort!`);
          }
        });
      }
    }

    while ((im = sideEffectImportRegex.exec(cleanCode)) !== null) {
      const spec = im[1].trim();
      if (/^https?:\/\//i.test(spec)) continue;
      const resolved = path.resolve(path.dirname(target.filePath), spec.split('?')[0]);
      if (!fs.existsSync(resolved)) errors.push(`[Import] ${target.label}: Zieldatei nicht gefunden -> ${spec}`);
    }
  }
}

function checkServiceWorkerCache(allProjectFiles) {
  const swPath = path.join(ROOT_DIR, 'sw.js');
  if (!fs.existsSync(swPath)) {
    errors.push('[SW] sw.js fehlt im Root-Verzeichnis.');
    return;
  }

  const swContent = fs.readFileSync(swPath, 'utf8');
  const cacheNameMatch = swContent.match(/const\s+CACHE_NAME\s*=\s*['"]([^'"]+)['"]/);
  if (!cacheNameMatch) errors.push('[SW] CACHE_NAME konnte in sw.js nicht gelesen werden.');

  const assetsBlockMatch = swContent.match(/const\s+STATIC_ASSETS\s*=\s*\[([\s\S]*?)\];/);
  if (!assetsBlockMatch) {
    errors.push('[SW] STATIC_ASSETS Array nicht in sw.js gefunden.');
    return;
  }

  const cachedPaths = new Set();
  const strRegex = /['"]([^'"]+)['"]/g;
  let sm;
  while ((sm = strRegex.exec(assetsBlockMatch[1])) !== null) {
    const rawEntry = sm[1];
    const noQuery = rawEntry.split('?')[0];
    if (noQuery.endsWith('.js') && /\?/.test(rawEntry)) {
      errors.push(`[SW] JS-Asset in STATIC_ASSETS hat Query-String: ${rawEntry}`);
    }
    const norm = noQuery.replace(/^\.\//, '');
    if (norm === '' || norm === './') continue;
    cachedPaths.add(norm);

    const diskPath = path.join(ROOT_DIR, norm);
    if (!fs.existsSync(diskPath)) {
      errors.push(`[SW] Asset in STATIC_ASSETS existiert nicht auf Disk: ${rawEntry}`);
    }
  }

  const expectedAssets = allProjectFiles
    .map(rel)
    .filter((r) => (
      r === 'index.html'
      || r === 'style.css'
      || r === 'manifest.json'
      || /^js\/.*\.js$/.test(r)
      || /^icons\/.*\.(svg|png)$/.test(r)
    ));

  for (const expected of expectedAssets) {
    if (!cachedPaths.has(expected)) {
      warnings.push(`[SW] Datei fehlt in sw.js STATIC_ASSETS: ./${expected}`);
    }
  }
}

function checkDomIdsAndHandlers(htmlContent, jsFiles) {
  const requiredIds = [
    'auth-gate', 'main-app', 'score', 'logout-btn', 'header-profile-btn', 'header-admin-tab-btn',
    'register-modal', 'tab-reels', 'tab-feed', 'tab-live', 'tab-points', 'tab-profile', 'tab-admin',
    'reels-list', 'live-streams-list', 'content-report-modal', 'profile-privacy-settings-box'
  ];
  for (const id of requiredIds) {
    const idRe = new RegExp(`id=["']${id}["']`);
    if (!idRe.test(htmlContent)) errors.push(`[DOM-ID] Zentrale ID fehlt in index.html: #${id}`);
  }

  const combinedCode = htmlContent + '\n' + jsFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  const definedGlobals = new Set();

  const winRe = /\bwindow\.([A-Za-z_$][\w$]*)\s*=/g;
  let wm;
  while ((wm = winRe.exec(combinedCode)) !== null) definedGlobals.add(wm[1]);

  const inlineFnRe = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let im;
  while ((im = inlineFnRe.exec(htmlContent)) !== null) {
    if (/\btype=["']module["']/i.test(im[0])) continue;
    const fnRe = /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g;
    let fm;
    while ((fm = fnRe.exec(im[1])) !== null) definedGlobals.add(fm[1]);
  }

  const ignored = new Set(['if', 'else', 'for', 'while', 'switch', 'return', 'alert', 'confirm', 'prompt', 'console', 'Math', 'Number', 'String', 'Boolean', 'Array', 'Object', 'Date', 'JSON', 'encodeURIComponent', 'decodeURIComponent', 'parseInt', 'parseFloat', 'isNaN', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'event', 'this', 'window', 'document', 'localStorage', 'sessionStorage']);
  const attrRe = /\bon(?:click|change|input|keydown|submit)\s*=\s*"([^"]*)"/gi;
  let am;
  while ((am = attrRe.exec(htmlContent)) !== null) {
    const callRe = /(?:window\.)?([A-Za-z_$][\w$]*)\s*\(/g;
    let cm;
    while ((cm = callRe.exec(am[1])) !== null) {
      const fnName = cm[1];
      if (ignored.has(fnName)) continue;
      if (/^(?:classList|preventDefault|stopPropagation|focus|click|remove|add|toggle|includes|trim|split|join)\b/.test(fnName)) continue;
      const before = am[1].slice(0, cm.index);
      if (/\.\s*$/.test(before) && !/window\.\s*$/.test(before)) continue;
      if (!definedGlobals.has(fnName)) {
        warnings.push(`[Handler] Event-Handler '${fnName}()' aus index.html hat keine sichtbare window.${fnName}-Zuweisung.`);
      }
    }
  }
}

function main() {
  const htmlPath = path.join(ROOT_DIR, 'index.html');
  if (!fs.existsSync(htmlPath)) {
    console.error('❌ index.html nicht im aktuellen Verzeichnis gefunden.');
    process.exit(1);
  }

  const htmlContent = fs.readFileSync(htmlPath, 'utf8');
  const allProjectFiles = collectFiles(ROOT_DIR, () => true);
  const jsFiles = allProjectFiles.filter((f) => f.endsWith('.js'));

  checkSyntaxAndMarkers(jsFiles);
  checkImportsAndQueryStrings(jsFiles, htmlContent);
  checkServiceWorkerCache(allProjectFiles);
  checkDomIdsAndHandlers(htmlContent, jsFiles);

  console.log(`\n🔍 PURE LOGIC Konsistenz-Check (${jsFiles.length} JS-Dateien geprüft)`);
  if (warnings.length > 0) {
    console.log(`\n⚠️  Hinweise (${warnings.length}):`);
    warnings.forEach((w) => console.log(`   - ${w}`));
  }
  if (errors.length > 0) {
    console.log(`\n❌ Fehler (${errors.length}):`);
    errors.forEach((e) => console.log(`   - ${e}`));
    process.exit(1);
  }
  console.log('\n✅ Alle Syntax-, Import/Export-, DOM-ID- und Service-Worker-Checks bestanden!\n');
}

main();