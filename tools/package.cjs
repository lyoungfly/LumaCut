'use strict';

// Offline Windows packaging. Keep the application unpacked so FFmpeg and
// Whisper can open their native executables, DLLs and models by file path.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const runtime = path.join(root, 'node_modules', 'electron', 'dist');
const pkg = require('../package.json');
const target = process.argv[2] === '--qa' ? path.join(root, 'qa', 'package') : path.join(root, 'dist');

// Electron 38.8.6 win32-x64 uses RT_GROUP_ICON 1, language 1033. Only the
// newly staged EXE is updated. The original npm installation stays intact.
function applyIcon(stage) {
  const command = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class AppIcon {
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern IntPtr BeginUpdateResource(string file, bool removeExisting);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool UpdateResource(IntPtr handle, IntPtr type, IntPtr id, ushort lang, byte[] data, uint length);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool EndUpdateResource(IntPtr handle, bool discard);
  static void Write(IntPtr h, int type, int id, byte[] data) {
    if (!UpdateResource(h, (IntPtr)type, (IntPtr)id, 1033, data, (uint)data.Length))
      throw new Win32Exception(Marshal.GetLastWin32Error());
  }
  public static void Stamp(string dir) {
    byte[] ico = File.ReadAllBytes(Path.Combine(dir, @"resources\app\ui\icon.ico"));
    int count = BitConverter.ToUInt16(ico, 4);
    if (BitConverter.ToUInt32(ico, 0) != 65536 || count < 1 || count > 64)
      throw new InvalidDataException("Invalid Windows icon");
    byte[] group = new byte[6 + 14*count];
    Array.Copy(ico, group, 6);
    IntPtr handle = BeginUpdateResource(Path.Combine(dir, "LumaCut.exe"), false);
    if (handle == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error());
    bool discard = true;
    try {
      for (int i=0; i<count; i++) {
        int k = 6 + 16*i;
        int len = BitConverter.ToInt32(ico, k+8);
        int offset = BitConverter.ToInt32(ico, k+12);
        if (len < 1 || len > ico.Length || offset < 0 || offset > ico.Length-len)
          throw new InvalidDataException("Invalid icon image");
        byte[] image = new byte[len];
        Array.Copy(ico, offset, image, 0, len);
        Write(handle, 3, i+1, image);
        Array.Copy(ico, k, group, 6+14*i, 12);
        group[6+14*i+12] = (byte)(i+1);
      }
      Write(handle, 14, 1, group);
      discard = false;
    } finally {
      if (!EndUpdateResource(handle, discard)) throw new Win32Exception(Marshal.GetLastWin32Error());
    }
  }
}
'@
[AppIcon]::Stamp($env:LUMACUT_STAGING_DIR)
`;
  const ps = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  execFileSync(ps, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command], {
    cwd: stage, windowsHide: true, env: { ...process.env, LUMACUT_STAGING_DIR: stage }
  });
}

function pack() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('请在 Windows x64 上运行打包脚本');
  if (process.argv.slice(2).some(arg => arg !== '--qa')) throw new Error('用法 npm run package [-- --qa]');
  const version = fs.readFileSync(path.join(runtime, 'version'), 'utf8').trim();
  if (version !== pkg.devDependencies.electron || version !== require('../node_modules/electron/package.json').version)
    throw new Error('Electron 运行库与本地项目版本不一致');

  fs.mkdirSync(target, { recursive: true });
  let destination = path.join(target, 'LumaCut-AI');
  for (let n = 2; fs.existsSync(destination); n++) destination = path.join(target, 'LumaCut-AI-' + n);
  const stage = fs.mkdtempSync(path.join(target, '.lumacut-stage-'));
  try {
    const appDir = path.join(stage, 'resources', 'app');
    const copyOptions = {
      recursive: true, force: false, errorOnExist: true,
      filter(source) {
        if (source === path.join(runtime, 'resources', 'default_app.asar')) return false;
        if (fs.lstatSync(source).isSymbolicLink()) throw new Error('不支持打包符号链接 ' + source);
        return true;
      }
    };
    // Includes Electron LICENSE, Chromium notices and all locale files.
    for (const file of fs.readdirSync(runtime)) {
      const name = file === 'electron.exe' ? 'LumaCut.exe' : file;
      fs.cpSync(path.join(runtime, file), path.join(stage, name), copyOptions);
    }
    fs.mkdirSync(appDir);
    for (const file of ['src', 'ui', 'bin', 'demo', 'docs', 'package.json', 'README.md']) {
      const source = path.join(root, file);
      if (file === 'README.md' && !fs.existsSync(source)) continue;
      fs.cpSync(source, path.join(appDir, file), copyOptions);
    }
    for (const file of [pkg.main, 'ui/index.html', 'ui/director.js','src/director-llm.cjs','src/vision.cjs','ui/icon.ico', 'ui/LICENSE-lucide.txt',
      'bin/ffmpeg.exe', 'bin/ffprobe.exe', 'bin/LICENSE', 'ui/rec-click.exe',
      'bin/ai/llama-completion.exe','bin/ai/qwen2.5-1.5b-instruct-q4_k_m.gguf','bin/asr/ggml-small-q5_1.bin']) {
      if (!fs.statSync(path.join(appDir, file)).size) throw new Error('缺少打包文件 ' + file);
    }
    if (!require('../src/vision.cjs').available(appDir)) throw Error('本机视觉组件未安装完整');
    applyIcon(stage);
    fs.renameSync(stage, destination);
    console.log('LumaCut ' + pkg.version + ' · Electron ' + version + ' · Windows x64');
    console.log(path.join(destination, 'LumaCut.exe'));
  } catch (error) {
    if (path.dirname(stage) === target && path.basename(stage).startsWith('.lumacut-stage-'))
      fs.rmSync(stage, { recursive: true, force: true, maxRetries: 3 });
    throw error;
  }
}

pack();
