// Reads a program's header to say what it is, so people get a real reason instead of "it does not run".
const NOTE = 'Look for a DOS version of the game, or play it on a Windows computer.';

/** { kind: 'dos'|'win16'|'win32'|'win64'|'winarm'|'unknown', installer: string|null } */
export function analyzeExe(bytes) {
  const out = { kind: 'unknown', installer: null };
  if (!bytes || bytes.length < 0x40 || bytes[0] !== 0x4d || bytes[1] !== 0x5a) return out;
  out.kind = 'dos';
  const off = (bytes[0x3c] | (bytes[0x3d] << 8) | (bytes[0x3e] << 16) | (bytes[0x3f] << 24)) >>> 0;
  if (off && off + 6 <= bytes.length) {
    const a = bytes[off], b = bytes[off + 1];
    if (a === 0x4e && b === 0x45) out.kind = 'win16';
    else if (a === 0x50 && b === 0x45 && !bytes[off + 2] && !bytes[off + 3]) {
      const machine = bytes[off + 4] | (bytes[off + 5] << 8);
      out.kind = machine === 0x8664 ? 'win64' : machine === 0xaa64 ? 'winarm' : 'win32';
    }
  }
  if (out.kind !== 'dos') {
    const text = new TextDecoder('latin1').decode(bytes.subarray(0, 1 << 16));
    out.installer = /Inno Setup/.test(text) ? 'Inno Setup' : /Nullsoft|NSIS/.test(text) ? 'Nullsoft' : /InstallShield/.test(text) ? 'InstallShield' : null;
  }
  return out;
}

const NAMES = { win16: '16-bit Windows', win32: '32-bit Windows', win64: '64-bit Windows', winarm: 'Windows on ARM' };

export function windowsReason(info) {
  return `This is a ${NAMES[info.kind] || 'Windows'} ${info.installer ? `installer (${info.installer})` : 'program'}. KritZaar's virtual PC runs DOS, not Windows, so it cannot start it. ${NOTE}`;
}
