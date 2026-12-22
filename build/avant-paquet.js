// electron-builder : sur Mac, prend le ffmpeg de l'architecture construite (Apple Silicon ou Intel).
// npm install ne télécharge que celui de la machine qui construit.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ARCH = { 1: 'x64', 3: 'arm64' }; // énumération Arch d'electron-builder

exports.default = async (context) => {
  if (context.electronPlatformName !== 'darwin') return;
  const arch = ARCH[context.arch];
  if (!arch) throw new Error('Architecture Mac inconnue : ' + context.arch);
  const dir = path.join(context.packager.projectDir, 'node_modules', 'ffmpeg-static');
  const bin = path.join(dir, 'ffmpeg');
  fs.rmSync(bin, { force: true });
  execFileSync(process.execPath, ['install.js'], { cwd: dir, stdio: 'inherit', env: { ...process.env, npm_config_platform: 'darwin', npm_config_arch: arch } });
  const got = execFileSync('lipo', ['-archs', bin], { encoding: 'utf8' }).trim();
  if (!got.split(' ').includes(arch === 'x64' ? 'x86_64' : arch)) throw new Error('ffmpeg est en ' + got + ', attendu ' + arch);
};
