import * as THREE from 'three';

/**
 * Procedural high-resolution CanvasTextures so every surface has
 * crisp neon reflections, grazing-angle anisotropy, and zero external 404s.
 */

export function createHighwayTrackTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 1024;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Glossy obsidian glass deck with subtle longitudinal sheen
  const bg = ctx.createLinearGradient(0, 0, w, 0);
  bg.addColorStop(0, '#09061a');
  bg.addColorStop(0.12, '#0d0924');
  bg.addColorStop(0.5, '#110c2e');
  bg.addColorStop(0.88, '#0d0924');
  bg.addColorStop(1, '#09061a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Micro brushed metallic horizontal scanlines
  ctx.fillStyle = 'rgba(130, 160, 255, 0.03)';
  for (let y = 0; y < h; y += 8) {
    ctx.fillRect(0, y, w, 1);
  }

  // Beat grid crossbars (4 subdivisions)
  for (let i = 0; i < 4; i++) {
    const y = (i / 4) * h;
    ctx.fillStyle = i === 0 ? 'rgba(0, 240, 255, 0.36)' : 'rgba(200, 110, 255, 0.16)';
    ctx.fillRect(0, y, w, i === 0 ? 5 : 2);
  }

  // Subtle recessed 3-lane trough gradients (Purple, Electric Blue, Magenta)
  const laneColors = [
    'rgba(168, 85, 247, 0.12)',
    'rgba(0, 212, 255, 0.12)',
    'rgba(255, 43, 214, 0.12)',
  ];
  const laneW = w / 3;
  for (let l = 0; l < 3; l++) {
    const x0 = l * laneW;
    const lg = ctx.createLinearGradient(x0, 0, x0 + laneW, 0);
    lg.addColorStop(0, 'rgba(0,0,0,0.28)');
    lg.addColorStop(0.18, laneColors[l]);
    lg.addColorStop(0.5, 'rgba(255,255,255,0.035)');
    lg.addColorStop(0.82, laneColors[l]);
    lg.addColorStop(1, 'rgba(0,0,0,0.28)');
    ctx.fillStyle = lg;
    ctx.fillRect(x0, 0, laneW, h);
  }

  // Crisp luminous 3-lane dividers
  const dividerColors = [
    'rgba(168, 85, 247, 0.92)',
    'rgba(0, 212, 255, 0.85)',
    'rgba(255, 43, 214, 0.85)',
    'rgba(255, 43, 214, 0.92)',
  ];
  for (let l = 0; l <= 3; l++) {
    const x = l * laneW;
    const isEdge = l === 0 || l === 3;
    const glowW = isEdge ? 30 : 18;
    const lineG = ctx.createLinearGradient(x - glowW, 0, x + glowW, 0);
    lineG.addColorStop(0, 'rgba(0,0,0,0)');
    lineG.addColorStop(0.5, dividerColors[l]);
    lineG.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = lineG;
    ctx.fillRect(x - glowW, 0, glowW * 2, h);

    ctx.fillStyle = isEdge ? '#f5ebff' : '#dff6ff';
    ctx.fillRect(x - (isEdge ? 4.5 : 2.5), 0, isEdge ? 9 : 5, h);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 10);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createHexGridTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#04020a';
  ctx.fillRect(0, 0, size, size);

  const r = 42;
  const dx = r * 1.5;
  const dy = r * Math.sqrt(3);

  ctx.lineWidth = 3.2;
  ctx.lineJoin = 'round';

  for (let row = -1; row < size / dy + 2; row++) {
    for (let col = -1; col < size / dx + 2; col++) {
      const cx = col * dx;
      const cy = row * dy + (col % 2 !== 0 ? dy / 2 : 0);

      // Cyberpunk Purple / Electric Blue / Magenta neon hex floor
      const pick = Math.abs(row * 7 + col * 13) % 3;
      const stroke = pick === 0 ? '#A855F7' : pick === 1 ? '#00D4FF' : '#FF2BD6';

      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const ang = (Math.PI / 3) * i;
        const px = cx + (r - 2.5) * Math.cos(ang);
        const py = cy + (r - 2.5) * Math.sin(ang);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();

      // Subtle glossy fill inside each hex
      const fg = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
      fg.addColorStop(0, 'rgba(18, 12, 46, 0.92)');
      fg.addColorStop(1, 'rgba(5, 3, 18, 0.96)');
      ctx.fillStyle = fg;
      ctx.fill();

      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(9, 18);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createStarburstFlareTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;

  ctx.clearRect(0, 0, size, size);

  // Soft outer nebula halo
  const halo = ctx.createRadialGradient(c, c, 4, c, c, c);
  halo.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
  halo.addColorStop(0.12, 'rgba(190, 248, 255, 0.92)');
  halo.addColorStop(0.28, 'rgba(115, 175, 255, 0.45)');
  halo.addColorStop(0.52, 'rgba(255, 43, 214, 0.16)');
  halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, size, size);

  // Anamorphic horizontal streak
  const streak = ctx.createLinearGradient(0, c, size, c);
  streak.addColorStop(0, 'rgba(0,240,255,0)');
  streak.addColorStop(0.35, 'rgba(120,235,255,0.45)');
  streak.addColorStop(0.5, 'rgba(255,255,255,0.95)');
  streak.addColorStop(0.65, 'rgba(255,110,230,0.45)');
  streak.addColorStop(1, 'rgba(255,43,214,0)');
  ctx.fillStyle = streak;
  ctx.fillRect(0, c - 6, size, 12);

  // Vertical crisp flare
  const vStreak = ctx.createLinearGradient(c, 0, c, size);
  vStreak.addColorStop(0, 'rgba(0,240,255,0)');
  vStreak.addColorStop(0.42, 'rgba(200,245,255,0.38)');
  vStreak.addColorStop(0.5, 'rgba(255,255,255,0.85)');
  vStreak.addColorStop(0.58, 'rgba(255,120,230,0.38)');
  vStreak.addColorStop(1, 'rgba(255,43,214,0)');
  ctx.fillStyle = vStreak;
  ctx.fillRect(c - 4, 0, 8, size);

  // Crisp diagonal star spikes
  ctx.save();
  ctx.translate(c, c);
  for (let i = 0; i < 4; i++) {
    ctx.rotate(Math.PI / 4);
    const rg = ctx.createLinearGradient(-c * 0.65, 0, c * 0.65, 0);
    rg.addColorStop(0, 'rgba(255,255,255,0)');
    rg.addColorStop(0.5, 'rgba(235,248,255,0.32)');
    rg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(-c * 0.65, -2.5, c * 1.3, 5);
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createKeyBadgeTexture(label: string, hexColor: string): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  ctx.strokeStyle = hexColor;
  ctx.lineWidth = 5;
  ctx.strokeRect(18, 18, size - 36, size - 36);

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 56px Orbitron, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, size / 2, size / 2 + 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
